/**
 * 向量索引的账本与队列
 * ====================
 *
 * 2026-11-18 加。用户反馈：老条目一次只补两条，两百多条要上百次搜索才追平。
 * 病根不在补得慢，在「没有账」——谁有向量、谁是陈旧、谁在排队，全靠解析
 * 整块 vectors.json 才知道。两千条就是每次开窗口都全量读一遍。
 *
 * 这里只干三件事：
 *   1. 记一本小账：id → 文本指纹，外加模型名和维度
 *   2. 记一条队列：刚写进去还没算向量的，落盘、重启接着跑
 *   3. 算健康度：覆盖率、陈旧率、队列长度、检索 p95
 */
import { existsSync, readFileSync, writeFileSync, renameSync, statSync, appendFileSync, openSync, closeSync, readSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { SEAS_DIR } from './paths.js'

// 2026-11-26 深夜换掉：这个 ID 是「向量账本要不要作废」的唯一依据。
// 名字还叫 bge 的时候，系统以为向量还是 bge 算的，不会重算；
// 可实际出向量的早就是自研 model_shihai.onnx（512 维）。
// 两边不在一个语义空间，拿旧账本比新向量等于乱比。
// 换名 = 所有用户的旧向量作废、自动重算一次（三万条约 392 秒，一次而已）。
// 别改这个字符串：它是向量仓库的版本号，改一个字整库判定作废、要重算。
// 名字里带 bge 是历史遗留，跟现在跑哪个模型无关。
// 指纹收在 lib/model-tag.js 一处，别在这儿自己拼字符串。
import { fileId, MODEL_DIM } from './model-tag.js'
import { renameRetry } from './rename-retry.js'   // Windows 上目标被占用会 EPERM
export const MODEL_ID = fileId()
export { MODEL_DIM }


const idxPath = (sea) => join(SEAS_DIR, sea, 'vectors.idx.json')
const queuePath = (sea) => join(SEAS_DIR, sea, 'vectors.queue.json')
const tagPath = (sea) => join(SEAS_DIR, sea, 'vectors.tag.json')
const int8BinPath = (sea) => join(SEAS_DIR, sea, 'vectors.i8.bin')
const int8IdxPath = (sea) => join(SEAS_DIR, sea, 'vectors.i8.idx.json')
const int8aBinPath = (sea) => join(SEAS_DIR, sea, 'vectors.i8a.bin')
const int8aIdxPath = (sea) => join(SEAS_DIR, sea, 'vectors.i8a.idx.json')

const emptyIdx = () => ({ v: 1, model: MODEL_ID, dim: MODEL_DIM, at: 0, ids: {} })

/* ==========================================================
 * 模型标签小文件（2026-12-31 T-P2-02）
 * ==========================================================
 * 以前 bag-512 / dual-512 这个标签只存在 vectors.json 每条向量的 m 字段里，
 * 读标签得解析整份 50k vectors.json（245MB）。现在退场 vectors.json，
 * 标签单独落一个几十字节的小文件；idx 里也冗余存一份 tag，坏一个还能认。
 * 只认两个值：bag-512 / dual-512（见 model-tag.vecTag）。
 */
export function readTag(sea) {
  try {
    if (!existsSync(tagPath(sea))) return null
    const o = JSON.parse(readFileSync(tagPath(sea), 'utf8'))
    if (!o || typeof o !== 'object') return null
    const m = String(o.m || '')
    if (m !== 'bag-512' && m !== 'dual-512') return null
    return o
  } catch { return null }
}

export function writeTag(sea, tag, extra = {}) {
  try {
    const m = String(tag || '')
    if (m !== 'bag-512' && m !== 'dual-512') return false
    const o = { v: 1, m, model: MODEL_ID, dim: MODEL_DIM, at: Date.now(), ...(extra || {}), m }
    const tmp = tagPath(sea) + '.tmp'
    writeFileSync(tmp, JSON.stringify(o), 'utf8')
    renameRetry(tmp, tagPath(sea))
    return true
  } catch { return false }
}

export function tagBytes(sea) {
  try { return existsSync(tagPath(sea)) ? statSync(tagPath(sea)).size : 0 } catch { return 0 }
}

/** 存储指纹：缓存失效用（idx/bin/tag/int8 任一变化都算变） */
export function storageSig(sea) {
  const st = (p) => { try { const s = statSync(p); return s.mtimeMs + ':' + s.size } catch { return '-' } }
  return [
    st(idxPath(sea)),
    st(join(SEAS_DIR, sea, 'vectors.bin')),
    st(tagPath(sea)),
    st(int8BinPath(sea)),
    st(int8IdxPath(sea)),
    st(int8aBinPath(sea)),
    st(int8aIdxPath(sea)),
  ].join('|')
}

/** 清账重来：bin 缺失/截断时用。默认只清账本；emptyBin=true 连 bin 也清空。 */
export function resetIdx(sea, opt = {}) {
  try {
    const idx = emptyIdx()
    if (opt && opt.tag) idx.tag = String(opt.tag)
    if (opt && opt.emptyBin) {
      const bp = join(SEAS_DIR, sea, 'vectors.bin')
      try { writeFileSync(bp, Buffer.alloc(0)) } catch {}
    }
    writeIdx(sea, idx)
    return true
  } catch { return false }
}

/**
 * 一条记忆用来算向量的那段文本。
 * 2026-11-20：这段原来在 vectors.js 里还抄了一份——两边的注释都写着「只此一处」，
 * 实际两份。今天刚因为两套指纹打架吃过亏，干脆收成一处：那边改成调这个。
 */
export function textOf(p) {
  const alias = String((p && p.alias) || '').trim()
  const base = String((p && p.title) || '') + '。' + String((p && p.text) || '')
  // 2026-11-28：试过 400 → 512（想多带点长段落尾部的词），实测反而略差：
  // top3 95.0 → 94.5、MRR 93.0 → 92.8、nDCG 89.2 → 89.1。留 400。
  return (alias ? alias + '。' + base : base).slice(0, 400)
}

/** 一条记忆的文本指纹——只有这一处算，别两边各一套 */
export function fpOf(p) {
  return createHash('sha256').update(textOf(p)).digest('hex').slice(0, 16)
}

export function readIdx(sea) {
  try {
    if (!existsSync(idxPath(sea))) return emptyIdx()
    const o = JSON.parse(readFileSync(idxPath(sea), 'utf8'))
    if (!o || typeof o !== 'object' || !o.ids) return emptyIdx()
    if (o.model !== MODEL_ID || Number(o.dim) !== MODEL_DIM) {
      // 换模型/维度：整本作废。返回空账，让上层按「全缺」重建，
      // 旧文件不动，等重建覆盖——不静默删人东西。
      return { ...emptyIdx(), staleModel: String(o.model || ''), staleDim: Number(o.dim) || 0 }
    }
    // 二进制块校验：大小或哈希对不上 = 块坏了 → 整本作废，等重建（不删文件）
    if (process.env.C2_VERIFY_BLOB === '1' && o.blob) {
      try {
        const bp = join(SEAS_DIR, sea, 'vectors.bin')
        if (existsSync(bp)) {
          const buf = readFileSync(bp)
          const h = createHash('sha1').update(buf).digest('hex')
          if (Number(o.blob.n) !== buf.length || String(o.blob.h) !== h) {
            return { ...emptyIdx(), staleBlob: true }
          }
        }
      } catch {}
    }
    return o
  } catch {
    return emptyIdx()
  }
}

function writeIdx(sea, idx) {
  idx.at = Date.now()
  // 2026-12-04：块校验从 vecstore 并进来——一本账只留一个写入口，校验也得跟着来。
  // 2026-12-04 第二次审计：上一手**每次都把整个 vectors.bin 读进来算 sha1**。
  // 他那片海 30 MB，于是每写一条记忆（一次 append / 一次 record）就多 30 MB 读 + sha1。
  // 而校验只在 C2_VERIFY_BLOB=1 时才跑（readIdx 那边同一个开关）。关着的时候只记长度，够用。
  try {
    const bp = join(SEAS_DIR, sea, 'vectors.bin')
    if (existsSync(bp)) {
      const n = statSync(bp).size
      if (String(process.env.C2_VERIFY_BLOB || '') === '1') {
        const buf = readFileSync(bp)
        idx.blob = { n, h: createHash('sha1').update(buf).digest('hex') }
      } else {
        idx.blob = { n }
      }
    }
  } catch {}
  const tmp = idxPath(sea) + '.tmp'
  writeFileSync(tmp, JSON.stringify(idx), 'utf8')
  renameRetry(tmp, idxPath(sea))
}

export function record(sea, id, fp) {
  const idx = readIdx(sea)
  const cur = idx.ids[String(id)]
  idx.ids[String(id)] = { h: String(fp || ''), ...(cur && cur.off !== undefined ? { off: cur.off, len: cur.len } : {}) }
  writeIdx(sea, idx)
}

/** 一条账目里的指纹：兼容老格式（纯字符串） */
export function hOf(entry) {
  if (!entry) return undefined
  return typeof entry === 'string' ? entry : entry.h
}

export function recordMany(sea, pairs) {
  if (!pairs || !pairs.length) return 0
  const idx = readIdx(sea)
  for (const it of pairs) {
    if (!it || !it.id) continue
    const cur = idx.ids[String(it.id)]
    idx.ids[String(it.id)] = {
      h: String(it.h || ''),
      ...(it.off !== undefined ? { off: it.off, len: it.len } : (cur && cur.off !== undefined ? { off: cur.off, len: cur.len } : {})),
    }
  }
  writeIdx(sea, idx)
  return pairs.length
}

/* ---------- 队列 ---------- */

export function queueRead(sea) {
  try {
    if (!existsSync(queuePath(sea))) return []
    const o = JSON.parse(readFileSync(queuePath(sea), 'utf8'))
    return Array.isArray(o && o.ids) ? o.ids.map(Number).filter((x) => x > 0) : []
  } catch {
    return []
  }
}

function queueWrite(sea, ids) {
  const uniq = Array.from(new Set(ids.map(Number).filter((x) => x > 0)))
  const tmp = queuePath(sea) + '.tmp'
  writeFileSync(tmp, JSON.stringify({ at: Date.now(), ids: uniq }), 'utf8')
  renameRetry(tmp, queuePath(sea))
  return uniq
}

export function queueAdd(sea, ids) {
  return queueWrite(sea, queueRead(sea).concat(ids || []))
}

export function queueDrop(sea, ids) {
  const drop = new Set((ids || []).map(Number))
  return queueWrite(sea, queueRead(sea).filter((x) => !drop.has(x)))
}

/* ---------- 体检 ---------- */

export function reconcile(sea, data) {
  const idx = readIdx(sea)
  const pts = ((data && data.points) || []).filter((p) => p && !p.dead && !p.archived)
  let stale = 0
  let missing = 0
  for (const p of pts) {
    const e = idx.ids[String(p.id)]
    if (e === undefined) missing++
    else if (hOf(e) !== fpOf(p)) stale++
    // 2026-12-31 T-P2-02：bin+idx 权威后，账本里有 h 但没有 off/len 的条目等于没落盘，
    // 不能再算 fresh（否则补向量会永远跳过它）。老格式 h-only 条目会因此触发一次重算。
    else if (!(e && typeof e === 'object' && e.off !== undefined && Number(e.len) > 0)) missing++
  }
  const total = pts.length
  const fresh = Math.max(0, total - missing - stale)
  return {
    model: idx.model,
    dim: idx.dim,
    tag: String(idx.tag || ''),
    total,
    fresh,
    stale,
    missing,
    queued: queueRead(sea).length,
    coverage: total ? fresh / total : 1,
    stale_rate: total ? stale / total : 0,
    rebuilt: !!idx.staleModel,
    bin_bytes: binBytes(sea),
  }
}

/* ---------- 检索延迟（p95） ---------- */

const _lat = []
export function noteLatency(ms) {
  const n = Number(ms)
  if (!Number.isFinite(n) || n < 0) return
  _lat.push(n)
  if (_lat.length > 200) _lat.shift()
}
export function latencyP95() {
  if (!_lat.length) return 0
  const a = [..._lat].sort((x, y) => x - y)
  return a[Math.min(a.length - 1, Math.floor(a.length * 0.95))]
}

export function bytesOf(sea) {
  try {
    let n = 0
    for (const f of ['vectors.bin', 'vectors.idx.json', 'vectors.queue.json', 'vectors.tag.json']) {
      const p = join(SEAS_DIR, sea, f)
      if (existsSync(p)) n += statSync(p).size
    }
    return n
  } catch {
    return 0
  }
}


/* ==========================================================
 * 紧凑存储：向量写成一段 Float32 二进制
 * 为什么：两千条 512 维，JSON 文本要解析几十万个数字；
 * 二进制直接按偏移读，少一道解析。整块读也好，单条读也好。
 * ========================================================== */

const binPath = (sea) => join(SEAS_DIR, sea, 'vectors.bin')

/** 往一段 bin 末尾追加、并把偏移记进账本。appendVectors 与 writeShadow 共用这一份。
 *  2026-12-04：这两条路原来各写一遍（连「文件被清过就从真实尾续写」那个补丁都抄了两份）。 */
function _appendToBin(binPath, idx, entries) {
  let end = 0
  for (const e of Object.values(idx.ids)) if (e && e.off !== undefined) end = Math.max(end, e.off + e.len)
  const real = existsSync(binPath) ? statSync(binPath).size : 0
  if (real < end) end = real          // 文件被清理过：从实际尾部续写
  if (real > end) end = real
  const parts = []
  let cursor = end
  let n = 0
  for (const it of entries) {
    if (!it || !it.id || !it.v || !it.v.length) continue
    const f = Float32Array.from(it.v)
    const buf = Buffer.from(f.buffer, 0, f.byteLength)
    parts.push(buf)
    idx.ids[String(it.id)] = { h: String(it.h || ''), off: cursor, len: buf.length }
    cursor += buf.length
    n++
  }
  if (!n) return 0
  if (!existsSync(binPath)) writeFileSync(binPath, Buffer.alloc(0))
  appendFileSync(binPath, Buffer.concat(parts))
  return n
}

export function appendVectors(sea, entries, opt = {}) {
  if (!entries || !entries.length) return 0
  const idx = readIdx(sea)
  // 2026-12-31 T-P2-02：标签跟 bin+idx 一起落小文件；idx 里也冗余一份。
  // 传了 opt.tag 才改标签（老数据/迁移路径由上层决定）；不传保持原样。
  const wantTag = opt && (opt.tag === 'bag-512' || opt.tag === 'dual-512') ? opt.tag : ''
  if (wantTag) idx.tag = wantTag
  const n = _appendToBin(binPath(sea), idx, entries)
  if (!n) return 0
  writeIdx(sea, idx)
  if (wantTag) { try { writeTag(sea, wantTag, opt && opt.tagExtra ? opt.tagExtra : {}) } catch {} }
  // 2026-12-05：这里是**只追加不回收**——同一个 id 每重算一次向量，老的那段就成垃圾。
  // 实测他主海：248 条 id，`vectors.bin` 268 MB（应有 ~0.5 MB），等于五百多倍的垃圾。
  // 垃圾占比大到离谱时顺手压一次（阈值故意宽，别每条都压）。
  try { maybeCompactBin(sea) } catch {}
  return n
}

/**
 * 压实：把 bin 里还有账的向量重新拼一份，垃圾全丢掉。
 * 只在垃圾明显过多时由 appendVectors 触发；也可以手动调。
 * 返回 { before, after, saved }；不需要压就返回 null。
 */
export function compactBin(sea, force = false) {
  const idx = readIdx(sea)
  const p = binPath(sea)
  if (!existsSync(p)) return null
  const ids = Object.entries(idx.ids || {}).filter(([, e]) => e && e.off !== undefined && e.len)
  // 换过模型时 readIdx 会整本作废（ids 空、staleModel 有值）。这时候 bin 里是**旧模型的缓存**，
  // 不是垃圾——绝不能「压实成空」。要清它得显式走清理，不在这儿顺手干。
  if (!ids.length && existsSync(p) && statSync(p).size > 0) return null
  let need = 0
  for (const [, e] of ids) need += e.len
  const before = statSync(p).size
  // 容差 2 倍 + 1 MB：没必要为一点碎片重写整份
  if (!force && before <= need * 2 + 1048576) return null
  const src = readFileSync(p)
  const chunks = []
  let off = 0
  for (const [id, e] of ids) {
    if (e.off + e.len > src.length) continue
    chunks.push(src.subarray(e.off, e.off + e.len))
    idx.ids[id] = { ...e, off }
    off += e.len
  }
  const buf = Buffer.concat(chunks)
  const tmp = p + '.tmp'
  writeFileSync(tmp, buf)
  // Windows 上目标可能被读着，用带重试的改名（和写库同一个坑）
  try { renameRetry(tmp, p) } catch { try { writeFileSync(p, buf) } catch {} }
  idx.blob = { n: buf.length }
  try { idx.blob.h = createHash('sha1').update(buf).digest('hex') } catch {}
  writeIdx(sea, idx)
  return { before, after: buf.length, saved: before - buf.length }
}

/** 垃圾超过「应有一倍 + 32 MB」才压——小库不用管，大库不至于爆 */
function maybeCompactBin(sea) {
  const p = binPath(sea)
  if (!existsSync(p)) return
  const idx = readIdx(sea)
  let need = 0
  for (const e of Object.values(idx.ids || {})) if (e && e.len) need += e.len
  if (!need) return  // 账本空（换模型作废 / 还没建）时不碰 bin
  const size = statSync(p).size
  const gap = Number(process.env.C2_COMPACT_MIN_BYTES || 32 * 1048576)
  if (size > need * 2 + Math.max(65536, gap)) compactBin(sea)
}

export function loadAllVectors(sea) {
  const map = new Map()
  try {
    const idx = readIdx(sea)
    const p = binPath(sea)
    if (!existsSync(p)) return map
    const buf = readFileSync(p)
    for (const [id, e] of Object.entries(idx.ids)) {
      if (!e || e.off === undefined) continue
      if (e.off + e.len > buf.length) continue
      const f = new Float32Array(buf.buffer, buf.byteOffset + e.off, e.len / 4)
      map.set(Number(id), Float32Array.from(f))
    }
  } catch {}
  return map
}

export function readVector(sea, id) {
  let fd = -1
  try {
    const idx = readIdx(sea)
    const e = idx.ids[String(id)]
    if (!e || e.off === undefined) return null
    const p = binPath(sea)
    if (!existsSync(p)) return null
    // 2026-11-20：先核对文件真有这么长。文件被清过、账本偏移还留着旧值时，
    // 原来会读出一整段零——长度对得上、内容全是 0，相似度恒为零，悄悄失效。
    const _size = statSync(p).size
    if (e.off + e.len > _size) return null
    const buf = Buffer.alloc(e.len)
    fd = openSync(p, 'r')
    const _got = readSync(fd, buf, 0, e.len, e.off)
    if (_got !== e.len) return null
    return Float32Array.from(new Float32Array(buf.buffer, buf.byteOffset, e.len / 4))
  } catch {
    return null
  } finally {
    if (fd >= 0) { try { closeSync(fd) } catch {} }
  }
}

export function binBytes(sea) {
  try {
    const p = binPath(sea)
    return existsSync(p) ? statSync(p).size : 0
  } catch { return 0 }
}

/* ==========================================================
 * 2026-12-04：把 vecstore 那边的东西并过来
 * 为什么：同一本账原来有两个写入口（vecidx / vecstore），
 * 各写各的字段、各算各的指纹（sha256 字符串 vs sha1 数字），
 * 今晚一个偏移 bug 要修两遍。这里收成一个入口，vecstore 只剩薄壳。
 * ========================================================== */

/** 批量落盘：先 append bin，再原子换 idx（数据先写，账本后写只会多垃圾，不会丢） */
export function putMany(sea, entries, opt = {}) {
  const n = appendVectors(sea, entries, opt)
  if (n) { try { writeShadow(sea, entries) } catch {} }
  return n
}

/** 读一条（vecstore 的老名字） */
export const readVec = readVector

/** 只读指定的几条——检索候选只有几十条，没必要整库搬进内存 */
export function loadSome(sea, ids) {
  const out = new Map()
  for (const id of ids || []) {
    const v = readVector(sea, id)
    if (v) out.set(Number(id), v)
  }
  return out
}

/* ---------- 影子槽：换模型过渡用，配了 C2_VEC_SHADOW 才写 ---------- */

export const shadowId = () => String(process.env.C2_VEC_SHADOW || '').trim()
const shadowBin = (sea) => join(SEAS_DIR, sea, 'vectors.' + shadowId() + '.bin')
const shadowIdxPath = (sea) => join(SEAS_DIR, sea, 'vectors.' + shadowId() + '.idx.json')

function emptyShadowIdx(sea) {
  return { v: 2, model: shadowId(), dim: MODEL_DIM, ids: {} }
}

function readShadowIdx(sea) {
  try {
    const p = shadowIdxPath(sea)
    if (!existsSync(p)) return emptyShadowIdx(sea)
    const o = JSON.parse(readFileSync(p, 'utf8'))
    return o && o.ids ? o : emptyShadowIdx(sea)
  } catch {
    return emptyShadowIdx(sea)
  }
}

export function writeShadow(sea, entries) {
  const id = shadowId()
  if (!id || !entries || !entries.length) return 0
  try {
    const idx = readShadowIdx(sea)
    const n = _appendToBin(shadowBin(sea), idx, entries)
    if (!n) return 0
    idx.model = id
    idx.dim = MODEL_DIM
    idx.n = Object.keys(idx.ids).length
    idx.at = Date.now()
    const tmp = shadowIdxPath(sea) + '.tmp'
    writeFileSync(tmp, JSON.stringify(idx), 'utf8')
    renameRetry(tmp, shadowIdxPath(sea))
    return n
  } catch { return 0 }
}

export function shadowStats(sea) {
  const id = shadowId()
  if (!id) return { on: false }
  try {
    const idx = readShadowIdx(sea)
    return { on: true, model: id, n: Object.keys(idx.ids).length }
  } catch { return { on: true, model: id, n: 0 } }
}

/* ==========================================================
 * int8 影子（2026-12-31 T-P2-02）
 * ==========================================================
 * 只做影子测量，不切默认：
 *   - 默认检索只读 vectors.bin（float32），不读这里的文件；
 *   - 显式 C2_VEC_INT8=1 时 loadVectors 才读影子并反量化（A/B 用）；
 *   - 每条 = float32 scale（4B）+ 512×int8（512B）= 516B，约 float32 的 25.2%。
 * 量化：per-vector max-abs 对称量化；scale = max|v|/127。
 */
export const INT8_STRIDE = MODEL_DIM + 4

export function writeInt8Shadow(sea, entries, opt = {}) {
  try {
    const idx = { v: 1, dim: MODEL_DIM, stride: INT8_STRIDE, tag: String(opt.tag || ''), model: MODEL_ID, at: Date.now(), ids: {} }
    const uniq = new Map()
    for (const it of entries || []) {
      if (!it || !it.v || !it.v.length) continue
      uniq.set(Number(it.id), it) // 同 id 后写赢
    }
    const parts = []
    let off = 0
    for (const [id, it] of uniq) {
      const v = it.v
      if (v.length !== MODEL_DIM) continue
      let mx = 0
      for (let i = 0; i < MODEL_DIM; i++) { const a = Math.abs(Number(v[i]) || 0); if (a > mx) mx = a }
      const scale = mx > 0 ? mx / 127 : 0
      const buf = Buffer.alloc(INT8_STRIDE)
      buf.writeFloatLE(scale, 0)
      for (let i = 0; i < MODEL_DIM; i++) {
        let q = scale > 0 ? Math.round((Number(v[i]) || 0) / scale) : 0
        if (q > 127) q = 127
        if (q < -127) q = -127
        buf[4 + i] = q & 0xff
      }
      parts.push(buf)
      idx.ids[String(id)] = { off, len: INT8_STRIDE }
      off += INT8_STRIDE
    }
    if (!parts.length) return null
    const bin = Buffer.concat(parts)
    const tb = int8BinPath(sea) + '.tmp'
    writeFileSync(tb, bin)
    renameRetry(tb, int8BinPath(sea))
    const ti = int8IdxPath(sea) + '.tmp'
    writeFileSync(ti, JSON.stringify(idx), 'utf8')
    renameRetry(ti, int8IdxPath(sea))
    return { entries: parts.length, bytes: bin.length, stride: INT8_STRIDE, tag: idx.tag }
  } catch { return null }
}

export function loadInt8Vectors(sea) {
  const map = new Map()
  try {
    if (!existsSync(int8BinPath(sea)) || !existsSync(int8IdxPath(sea))) return map
    const idx = JSON.parse(readFileSync(int8IdxPath(sea), 'utf8'))
    const buf = readFileSync(int8BinPath(sea))
    for (const [id, e] of Object.entries((idx && idx.ids) || {})) {
      const off = Number(e && e.off)
      const len = Number(e && e.len)
      if (!Number.isFinite(off) || !Number.isFinite(len) || len !== INT8_STRIDE || off + len > buf.length) continue
      const scale = buf.readFloatLE(off)
      const f = new Float32Array(MODEL_DIM)
      for (let i = 0; i < MODEL_DIM; i++) {
        let q = buf[off + 4 + i]
        if (q > 127) q -= 256
        f[i] = q * scale
      }
      map.set(Number(id), f)
    }
  } catch {}
  return map
}

export function int8ShadowStats(sea) {
  try {
    if (!existsSync(int8BinPath(sea))) return { exists: false }
    const st = statSync(int8BinPath(sea))
    let n = 0
    let tag = ''
    try { const ix = JSON.parse(readFileSync(int8IdxPath(sea), 'utf8')); n = Object.keys((ix && ix.ids) || {}).length; tag = String((ix && ix.tag) || '') } catch {}
    const fb = binBytes(sea)
    return { exists: true, entries: n, bytes: st.size, stride: INT8_STRIDE, ratio: fb ? Number((st.size / fb).toFixed(4)) : null, tag }
  } catch { return { exists: false } }
}

/** 从现有 float32 bin 构建 int8 影子（离线/实验用；不切默认读路）。 */
export function buildInt8Shadow(sea, opt = {}) {
  try {
    const map = loadAllVectors(sea)
    if (!map.size) return null
    const entries = []
    for (const [id, v] of map) entries.push({ id, v })
    let tag = String((opt && opt.tag) || '')
    if (!tag) { try { tag = String((readTag(sea) || {}).m || readIdx(sea).tag || '') } catch {} }
    return writeInt8Shadow(sea, entries, { tag })
  } catch { return null }
}

/* ==========================================================
 * int8 非对称影子（2026-12-31 R-P2-05 量化改进 A/B）
 * ==========================================================
 * 跟对称影子一样只做影子测量，不切默认：
 *   - 仅 C2_VEC_INT8=1 且 C2_VEC_INT8_ASYM=1 时 loadVectors 才读；
 *   - 每条 = float32 scale(4B) + float32 offset(4B) + 512×uint8(512B) = 520B；
 *   - 量化：per-vector min-max，q = round((v-min)/(max-min)*255)。
 * 单独文件 vectors.i8a.*，不覆盖对称影子（两套可同 root 对比）。
 */
export const INT8A_STRIDE = MODEL_DIM + 8

export function writeInt8AsymShadow(sea, entries, opt = {}) {
  try {
    const idx = { v: 2, kind: 'asym', dim: MODEL_DIM, stride: INT8A_STRIDE, tag: String(opt.tag || ''), model: MODEL_ID, at: Date.now(), ids: {} }
    const uniq = new Map()
    for (const it of entries || []) {
      if (!it || !it.v || !it.v.length) continue
      uniq.set(Number(it.id), it)
    }
    const parts = []
    let off = 0
    for (const [id, it] of uniq) {
      const v = it.v
      if (v.length !== MODEL_DIM) continue
      let mn = Infinity
      let mx = -Infinity
      for (let i = 0; i < MODEL_DIM; i++) { const x = Number(v[i]) || 0; if (x < mn) mn = x; if (x > mx) mx = x }
      if (!Number.isFinite(mn) || !Number.isFinite(mx)) { mn = 0; mx = 0 }
      const scale = mx > mn ? (mx - mn) / 255 : 0
      const buf = Buffer.alloc(INT8A_STRIDE)
      buf.writeFloatLE(scale, 0)
      buf.writeFloatLE(mn, 4)
      for (let i = 0; i < MODEL_DIM; i++) {
        let q = scale > 0 ? Math.round(((Number(v[i]) || 0) - mn) / scale) : 0
        if (q > 255) q = 255
        if (q < 0) q = 0
        buf[8 + i] = q
      }
      parts.push(buf)
      idx.ids[String(id)] = { off, len: INT8A_STRIDE }
      off += INT8A_STRIDE
    }
    if (!parts.length) return null
    const bin = Buffer.concat(parts)
    const tb = int8aBinPath(sea) + '.tmp'
    writeFileSync(tb, bin)
    renameRetry(tb, int8aBinPath(sea))
    const ti = int8aIdxPath(sea) + '.tmp'
    writeFileSync(ti, JSON.stringify(idx), 'utf8')
    renameRetry(ti, int8aIdxPath(sea))
    return { entries: parts.length, bytes: bin.length, stride: INT8A_STRIDE, tag: idx.tag, kind: 'asym' }
  } catch { return null }
}

export function loadInt8AsymVectors(sea) {
  const map = new Map()
  try {
    if (!existsSync(int8aBinPath(sea)) || !existsSync(int8aIdxPath(sea))) return map
    const idx = JSON.parse(readFileSync(int8aIdxPath(sea), 'utf8'))
    const buf = readFileSync(int8aBinPath(sea))
    for (const [id, e] of Object.entries((idx && idx.ids) || {})) {
      const off = Number(e && e.off)
      const len = Number(e && e.len)
      if (!Number.isFinite(off) || !Number.isFinite(len) || len !== INT8A_STRIDE || off + len > buf.length) continue
      const scale = buf.readFloatLE(off)
      const mn = buf.readFloatLE(off + 4)
      const f = new Float32Array(MODEL_DIM)
      for (let i = 0; i < MODEL_DIM; i++) f[i] = buf[off + 8 + i] * scale + mn
      map.set(Number(id), f)
    }
  } catch {}
  return map
}

export function int8AsymStats(sea) {
  try {
    if (!existsSync(int8aBinPath(sea))) return { exists: false }
    const st = statSync(int8aBinPath(sea))
    let n = 0
    let tag = ''
    try { const ix = JSON.parse(readFileSync(int8aIdxPath(sea), 'utf8')); n = Object.keys((ix && ix.ids) || {}).length; tag = String((ix && ix.tag) || '') } catch {}
    const fb = binBytes(sea)
    return { exists: true, entries: n, bytes: st.size, stride: INT8A_STRIDE, ratio: fb ? Number((st.size / fb).toFixed(4)) : null, tag, kind: 'asym' }
  } catch { return { exists: false } }
}

/** 从现有 float32 bin 构建 int8 非对称影子（实验用；不切默认读路）。 */
export function buildInt8AsymShadow(sea, opt = {}) {
  try {
    const map = loadAllVectors(sea)
    if (!map.size) return null
    const entries = []
    for (const [id, v] of map) entries.push({ id, v })
    let tag = String((opt && opt.tag) || '')
    if (!tag) { try { tag = String((readTag(sea) || {}).m || readIdx(sea).tag || '') } catch {} }
    return writeInt8AsymShadow(sea, entries, { tag })
  } catch { return null }
}
