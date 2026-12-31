/**
 * 向量
 * ====
 *
 * 本地自研 onnx，512 维。进程内算（lib/embed-onnx.js），不再有 Python/bge 兜底。
 *
 * 两条原则：
 *   · 服务不在就降级——只用字面检索，不报错、不卡住
 *   · 降级要留痕——不能悄悄退回字面，得让人知道这一轮没向量
 *
 * 风险文档：「向量服务进程异常崩溃无重启机制」→ 这里是降级而不是崩。
 */
import { existsSync, readFileSync, writeFileSync, renameSync, statSync, openSync, readSync, closeSync } from 'node:fs'
import { withLock } from './statefile.js'
import { join } from 'node:path'
import { SEAS_DIR, HOME } from './paths.js'
import * as PRIO from './priority.js'
import { audit } from './log.js'
import { gramsOf } from './text.js'
import * as VX from './vecidx.js'
import { vecTag } from './model-tag.js'
import { edgeEnds } from './edges.js'
import { renameRetry } from './rename-retry.js'   // Windows 上目标被占用会 EPERM
// 2026-12-05：跟 mirror-export 共用的同一份指纹，别再各抄一份
import { textHash } from './hash.js'
// 2026-12-31 T-P2-02：50k 冷建后台/离线（不挡首问）+ 建库状态
import * as VB from './vector-build.js'
export { textHash }

/** 向量缓存：sea -> { at, map: Map(id -> Float32Array) } */
const _VEC = new Map()

/* ==========================================================
 * 模型标签（2026-12-31 T-P2-02）
 * ==========================================================
 * vectors.json 退场后，bag-512 / dual-512 只从两处认：
 *   · vectors.tag.json（小文件，几十字节）
 *   · vectors.idx.json 的 tag 字段（冗余）
 * 老库两处都没有时，才一次性嗅一下旧 vectors.json（4KB 头；再不行才全量），
 * 嗅到就落 tag 文件，之后不再读 vectors.json。
 */
const _TAG_KNOWN = new Map()

function _explicitQueryTag() {
  const q = String(process.env.C2_EMBED_QUERY || '').trim()
  if (!q) return ''
  return q === 'dual' ? 'dual-512' : 'bag-512'
}

function _noteTag(sea, tag) {
  const k = String(sea || '')
  if (!k) return
  if (tag !== 'dual-512' && tag !== 'bag-512') return
  _TAG_KNOWN.set(k, tag)
  if (tag === 'dual-512') _DUAL_SEAS.add(k)
  else _DUAL_SEAS.delete(k)
}

function _legacyTagFromJson(sea) {
  const p = join(SEAS_DIR, sea, 'vectors.json')
  if (!existsSync(p)) return ''
  try {
    // 先读头 4KB 找 `"m":"dual-512"`；50k vectors.json 全量 parse 要 ~1.5s，能省就省
    let tag = ''
    try {
      const fd = openSync(p, 'r')
      try {
        const buf = Buffer.alloc(4096)
        const got = readSync(fd, buf, 0, 4096, 0)
        tag = (buf.subarray(0, got).toString('utf8').match(/"m"\s*:\s*"([^"]+)"/) || [])[1] || ''
      } finally { try { closeSync(fd) } catch {} }
    } catch {}
    if (tag === 'dual-512' || tag === 'bag-512') return tag
    // 头 4KB 没命中（老格式/空向量）：全量数票
    const raw = JSON.parse(readFileSync(p, 'utf8'))
    let d = 0
    let b = 0
    for (const [, o] of Object.entries(raw || {})) {
      if (!o || !Array.isArray(o.v) || !o.v.length) continue
      if (String(o.m || '') === 'dual-512') d++
      else if (String(o.m || '') === 'bag-512') b++
    }
    if (d > 0 && d >= b) return 'dual-512'
    if (b > 0) return 'bag-512'
    return ''
  } catch { return '' }
}

/** 当前库的向量路（不解析大 JSON；只在标签完全未知时才嗅旧文件）。 */
function _tagOfSea(sea) {
  const exp = _explicitQueryTag()
  if (exp) return exp
  const k = String(sea || '')
  if (!k) return 'bag-512'
  if (_DUAL_SEAS.has(k)) return 'dual-512'
  const known = _TAG_KNOWN.get(k)
  if (known) return known
  let tag = ''
  try { tag = String((VX.readTag(k) || {}).m || '') } catch {}
  if (!tag) { try { tag = String(VX.readIdx(k).tag || '') } catch {} }
  if (!tag) { tag = _legacyTagFromJson(k) }
  if (tag === 'dual-512' || tag === 'bag-512') {
    _noteTag(k, tag)
    if (!exp && tag !== String((VX.readTag(k) || {}).m || '')) { try { VX.writeTag(k, tag, { source: 'detect' }) } catch {} }
    return tag
  }
  return 'bag-512'
}

/** 给 loadVectors / 健康度用：确保标签已探测并落盘。 */
function _detectAndPersistTag(sea) {
  const exp = _explicitQueryTag()
  if (exp) return exp
  let tag = ''
  try { tag = String((VX.readTag(sea) || {}).m || '') } catch {}
  if (!tag) { try { tag = String(VX.readIdx(sea).tag || '') } catch {} }
  if (!tag) tag = _legacyTagFromJson(sea)
  if (tag === 'dual-512' || tag === 'bag-512') {
    _noteTag(sea, tag)
    let cur = ''
    try { cur = String((VX.readTag(sea) || {}).m || '') } catch {}
    if (cur !== tag) { try { VX.writeTag(sea, tag, { source: 'detect' }) } catch {} }
    return tag
  }
  return ''
}

/**
 * 老库一次性迁移：vectors.json → bin+idx+tag。
 * 只在还没有 bin 时做；不删 vectors.json（留着当只读备份）。
 * 标签不符或维度不对的条目跳过，交给补向量重算。
 */
export function migrateLegacyVectors(sea, data = null) {
  try {
    if (VX.binBytes(sea) > 0) return { migrated: 0, tag: '', skipped: 0, already: true }
    const vp = join(SEAS_DIR, sea, 'vectors.json')
    if (!existsSync(vp)) return { migrated: 0, tag: '', skipped: 0 }
    let raw = null
    try { raw = JSON.parse(readFileSync(vp, 'utf8')) } catch { return { migrated: 0, tag: '', skipped: 0, error: 'parse' } }
    let tag = _explicitQueryTag()
    if (!tag) { try { tag = String((VX.readTag(sea) || {}).m || '') } catch {} }
    if (!tag) { try { tag = String(VX.readIdx(sea).tag || '') } catch {} }
    if (!tag) {
      let d = 0
      let b = 0
      for (const [, o] of Object.entries(raw || {})) {
        if (!o || !Array.isArray(o.v) || !o.v.length) continue
        if (String(o.m || '') === 'dual-512') d++
        else if (String(o.m || '') === 'bag-512') b++
      }
      tag = (d > 0 && d >= b) ? 'dual-512' : (b > 0 ? 'bag-512' : _tagOfSea(sea))
    }
    _noteTag(sea, tag)
    // bin 不在但账本还留着旧偏移：先清账，免得新 bin 按旧偏移读出垃圾
    needResetIdx(sea, tag, false)
    const entries = []
    let skipped = 0
    let noDim = 0
    for (const [id, o] of Object.entries(raw || {})) {
      if (!o || !Array.isArray(o.v) || !o.v.length) continue
      const m = String(o.m || '')
      if (m && m !== tag) { skipped++; continue }
      if (o.v.length !== VX.MODEL_DIM) { noDim++; continue }
      entries.push({ id: Number(id), h: o.h ? String(o.h) : '', v: o.v })
    }
    if (!entries.length) return { migrated: 0, tag, skipped, noDim }
    VX.appendVectors(sea, entries, { tag })
    try { VX.writeTag(sea, tag, { source: 'migrate-json', migrated: entries.length }) } catch {}
    try { audit('vector-migrate-json', { sea, migrated: entries.length, skipped, noDim, tag }) } catch {}
    return { migrated: entries.length, tag, skipped, noDim }
  } catch (e) {
    try { audit('vector-migrate-err', { sea, err: String((e && e.message) || e).slice(0, 80) }) } catch {}
    return { migrated: 0, tag: '', skipped: 0, error: 'exception' }
  }
}

/** 账本有偏移、bin 却缺失/截断 → 清账（必要时连 bin 一起清空），避免错位读出垃圾。 */
function needResetIdx(sea, tag = '', emptyBin = false) {
  try {
    const idx = VX.readIdx(sea)
    const entries = Object.entries(idx.ids || {})
    const hasOff = entries.some(([, e]) => e && e.off !== undefined)
    let maxEnd = 0
    for (const [, e] of entries) if (e && e.off !== undefined) maxEnd = Math.max(maxEnd, Number(e.off) + Number(e.len || 0))
    const bytes = VX.binBytes(sea)
    if (!hasOff) return false
    if (bytes >= maxEnd && bytes > 0) return false
    VX.resetIdx(sea, { tag: tag || idx.tag || '', emptyBin: emptyBin || (bytes > 0 && bytes < maxEnd) })
    return true
  } catch { return false }
}

/** 读一个识海的全部向量。60 秒缓存 */

/** 一条记忆用来算向量的那段文本。改这段等于改口径，指纹会变，旧向量自动算陈旧 */
export function embedTextOf(p) {
  // 2026-11-12：把别名拼进来。别名是「别人会怎么问」，比标题更像查询，
  // 实测头名从 44% 提到 49%（五十七条评测集，同一批记忆）。
  // 2026-11-20：算法收进 vecidx.textOf——之前这里和指纹那边各抄了一份，容易漂。
  return VX.textOf(p)
}

/** 文本指纹：用来判断「向量是不是还在描述当前这段文本」 */
export function shortTextOf(p) {
  // 短文本：标题 + 别名。短问句跟短标题更可比——实测十四道"目标没进候选"的，
  // 换成这一路之后十道能进前十（2026-11-12）。
  return [String((p && p.title) || ''), String((p && p.alias) || '')].filter(Boolean).join('。').slice(0, 120)
}

/**
 * 句向量 sidecar：句级召回用（文档按句切分，取最像那句）
 *
 * 为什么要落盘：2026-11-27 试过在查询期算，200 条查询每条重算两万句向量，
 * 一小时没跑完。所以只在同步向量时算一次，写 sent.json，检索只读。
 *
 * 格式：{ "<id>": ["<int8 base64>", ...] }，每句 512 字节，取余弦前先除 127。
 */
let _EMBED_LOCAL_P = null

export function sentVecPath(sea) {
  return join(SEAS_DIR, sea, 'sent.json')
}

export function loadSentVecs(sea) {
  const p = sentVecPath(sea)
  if (!existsSync(p)) return null
  try {
    const raw = JSON.parse(readFileSync(p, 'utf8'))
    const out = new Map()
    for (const [k, arr] of Object.entries(raw || {})) {
      if (!Array.isArray(arr) || !arr.length) continue
      const vs = []
      for (const b64 of arr) {
        const buf = Buffer.from(String(b64), 'base64')
        const q = new Int8Array(buf.buffer, buf.byteOffset, buf.length)
        const f = new Float32Array(q.length)
        for (let i = 0; i < q.length; i++) f[i] = q[i] / 127
        vs.push(f)
      }
      if (vs.length) out.set(Number(k), vs)
    }
    return out.size ? out : null
  } catch {
    return null
  }
}

export function sentencesOf(p) {
  const s = String((p && p.text) || '')
  return s
    .split(/[。！？!?；;\n]+/)
    .map((x) => x.trim())
    .filter((x) => x.length >= 4)
    .slice(0, Number(process.env.SENT_MAXN || 6))
}


/**
 * 向量层体检。
 *
 * 光看「向量数 == 记忆数」不算健康——文本改过、向量没重算，数量照样相等。
 * 所以按指纹比：存的 h 和当前文本算出来的 h 不一样，就是 stale。
 */
export function vectorStats(sea, data) {
  const pts = ((data && data.points) || []).filter((x) => !x.dead && !x.archived)
  // 2026-12-31 T-P2-02：体检只看账本（不再读 vectors.json）。老库先迁一次。
  if (VX.binBytes(sea) === 0) { try { migrateLegacyVectors(sea, data) } catch {} }
  let r = null
  try { r = VX.reconcile(sea, data || { points: [] }) } catch { r = null }
  let vectorCount = 0
  try { vectorCount = Object.keys(VX.readIdx(sea).ids || {}).length } catch {}
  const missing = r ? r.missing : pts.length
  const stale = r ? r.stale : 0
  const ok = r ? r.fresh : 0
  let tag = ''
  try { tag = String((VX.readTag(sea) || {}).m || '') || String((r && r.tag) || '') } catch {}
  const health = embedHealth()
  const total = pts.length
  const coverage = total ? Number((ok / total).toFixed(4)) : 0
  let status = 'healthy'
  if (health.down) status = 'unhealthy'
  else if (missing > 0 || stale > 0) status = 'degraded'
  return {
    sea,
    memory_count: total,
    vector_count: vectorCount,
    ready_count: ok,
    missing_vector_count: missing,
    stale_vector_count: stale,
    coverage,
    status,
    retrieval_mode: health.down ? 'lexical_only' : 'hybrid',
    last_success_at: health.lastOkAt || null,
    embed_down: !!health.down,
    tag,
    bin_bytes: VX.binBytes(sea),
  }
}

/** 当前这套向量的「模型指纹」：写库和查询必须同一个，不然对不上。收口在 model-tag.js。 */
function embedTag(batch) {
  return vecTag(!!batch)
}

/**
 * 把「还没向量化的记忆」补上向量。
 *
 * 之前向量是手动跑脚本算的，结果就是：新写的记忆永远是语义盲区——
 * 字面查不到它，向量也没它。这条补上「写入即向量化」。
 *
 * limit 控制一次最多补几条，防止启动时卡住。
 * 返回补了几条。
 */
/**
 * 给一条记忆单独算向量并写进去（写完立刻调）。
 * 为什么要有这个：新条目没向量时，只有字面完全对上才找得到，
 * 换个说法就查不到刚写的东西——2026-11-12 端到端测试踩到。
 */
export async function ensureVectorFor(sea, point) {
  try {
    if (!point || point.dead || point.archived) return false
    const text = embedTextOf(point)
    if (!text.trim()) return false
    // 先定库的路（bag/dual），查询和存库走同一条；C2_VEC_INT8 只影响读路
    let tag = ''
    try { tag = _tagOfSea(sea) } catch { tag = 'bag-512' }
    const v = await embedQuery(text, sea)
    // 算不出来就排队，别把这条丢了。重启后接着补——2026-11-18 加
    if (!v || !v.length) { try { VX.queueAdd(sea, [point.id]) } catch {} ; return false }
    try { const t2 = _tagOfSea(sea); if (t2) tag = t2 } catch {}
    // 2026-12-31：只写 bin+idx+tag，不再写 vectors.json（50k 时一次写 245MB→现在追加 2KB + 3MB 账）
    const h = VX.fpOf(point)
    const wrote = VX.appendVectors(sea, [{ id: point.id, h, v }], { tag })
    if (!wrote) return false
    try { VX.writeTag(sea, tag, { source: 'ensure' }) } catch {}
    try { _VEC.delete(sea) } catch {}
    try {
      VX.queueDrop(sea, [point.id])
    } catch {}
    return true
  } catch { return false }
}

// 2026-11-19 夜（P61）：向量索引是「读一份 → 追加 → 写回去」，两个进程同时来会互相盖。
// 用一把全局锁把它串起来：宁可慢一拍，不许把新算的向量写丢。
export async function syncVectors(sea, data, limit) {
  // 2026-12-31 T-P2-02：50k 冷建不挡首问。
  // 大库（≥C2_VEC_BG_MIN，默认 20000）+ 冷库 + 交互式小批量（limit ≤ 100）→ 拉后台离线
  // 子进程（scripts/vector-build.mjs），本轮直接返回 0，首问走字面；状态见 vectors.build.json
  // 与 vectorHealth().build。回退：C2_VEC_BG=0 恢复旧的同步行为。
  // bench/T2 的批量 sync（limit=5000）不走这里；10k（<20000）也不走这里。
  try {
    const bg = await VB.maybeBackgroundBuild(sea, data, limit, { source: 'sync' })
    if (bg && (bg.started || bg.running)) return 0
  } catch {}
  const _n = await withLock(join(HOME, '.dsh', 'vectors.lock'), () => _syncVectors(sea, data, limit), { waitMs: 5000 })
  // 向量已有缓存时 _syncVectors 会提前返回，句向量侧车得在这儿单独建一次
  try { await syncSentSidecar(sea, data) } catch {}
  // 2026-11-30：第二路向量侧车（两个自研模型做名次合并用）。没开 C2_DUAL2 就是空跑。
  try { const m2 = await import(new URL('./vectors2.js', import.meta.url).href); await m2.syncVec2(sea, data, limit) } catch {}
  // 2026-12-02：多模型（八路）侧车。没配 C2_FUSE_MODELS 就是空跑。
  try { const m3 = await import(new URL('./vectors3.js', import.meta.url).href); await m3.syncVec3(sea, data, limit) } catch {}
  return _n
}

async function _syncVectors(sea, data, limit) {
  try {
    if (String(process.env.C2_NO_EMBED || '') === '1') return 0
    const max = Math.max(1, Number(limit) || 1)
    const _all = ((data && data.points) || []).filter((p) => p && !p.dead && !p.archived)
    if (!_all.length) return 0

    // 0) 老库一次性迁移：bin 还没有、vectors.json 在 → 迁进 bin+idx+tag（不写回 JSON）
    if (VX.binBytes(sea) === 0) { try { migrateLegacyVectors(sea, data) } catch {} }
    // 0.5) 账本有偏移但 bin 缺失/截断 → 清账重来（否则旧偏移会从新 bin 里读出错位字节）
    try { needResetIdx(sea, '', true) } catch {}

    // 1) 找缺：只认 idx 账本 + bin 里真有这段字节；vectors.json 不参与判定
    const _idxNow = (() => { try { return VX.readIdx(sea) } catch { return { ids: {} } } })()
    const _binBytes = VX.binBytes(sea)
    const _q = (() => { try { return VX.queueRead(sea) } catch { return [] } })()
    const _byId = new Map(_all.map((p) => [Number(p.id), p]))
    const _ordered = []
    for (const id of _q) { const p = _byId.get(Number(id)); if (p && !_ordered.includes(p)) _ordered.push(p) }
    const _rest = _all.filter((p) => !_ordered.includes(p)).sort((a, b) => (Number(b.id) || 0) - (Number(a.id) || 0))
    const missing = []
    for (const p of _ordered.concat(_rest)) {
      const key = String(p.id)
      const cur = _idxNow.ids[key]
      const h = VX.fpOf(p)
      const curH = VX.hOf(cur)
      // 缺 / 陈旧（文本改过）/ 账本有但 bin 里没有这段字节 → 都要补
      const offOk = !!(cur && cur.off !== undefined && Number(cur.len) > 0 && _binBytes > 0 && Number(cur.off) + Number(cur.len) <= _binBytes)
      const need = !cur || String(curH || '') !== String(h) || !offOk
      if (!need) continue
      missing.push(p)
      if (missing.length >= max) break
    }
    if (!missing.length) return 0

    let done = 0
    const jobs = []
    for (const p of missing) {
      const t = embedTextOf(p)
      if (t.trim()) jobs.push({ p, t })
    }
    // 2026-12-04：默认逐条（词袋），因为查询默认也走词袋（见 embedQuery）。
    // 两边必须是同一条路：混着用实测余弦只有 -0.06。
    // 2026-12-27：外来库（无极性、无实体的文档库）默认走双塔建库；个人记忆库仍走词袋。
    // C2_EMBED_BATCH 显式设置时优先。
    // 2026-12-31 修标签 bug：标签只按「这一批实际走的路」写；批量失败退回词袋就写 bag-512，
    // 不再出现「回退成词袋却标成 dual-512」。双塔库批量失败不混写词袋，留给下一轮。
    let _foreignSea = false
    try {
      const _ps = ((data && data.points) || []).slice(0, 300)
      let _pol = 0, _ent = 0
      for (const _p of _ps) {
        if (!_p) continue
        if (Number(_p.polarity) !== 0) _pol++
        if (Array.isArray(_p.entities) && _p.entities.length) _ent++
      }
      _foreignSea = _ps.length > 0 && _pol === 0 && _ent === 0
    } catch {}
    let libTag = ''
    try { libTag = String((VX.readTag(sea) || {}).m || '') || String(VX.readIdx(sea).tag || '') } catch {}
    if (!libTag) { try { libTag = _detectAndPersistTag(sea) || '' } catch {} }
    let B = Math.max(1, Math.min(32, Number(process.env.C2_EMBED_BATCH) || (_foreignSea ? 32 : 1)))
    if (_explicitQueryTag() === 'dual-512' && B < 2) B = 2
    // 已有双塔库：即使 C2_EMBED_BATCH 被显式设成 1，也继续按双塔补，避免混写
    if (libTag === 'dual-512') B = Math.max(2, Math.min(32, Number(process.env.C2_EMBED_BATCH) || 32))
    const allowBatch = libTag !== 'bag-512' && B > 1
    let batcher = null
    if (allowBatch) {
      try {
        // 2026-12-04 审计：原来带 ?v=Date.now()，等于每次同步都重新实例化一遍 ONNX 模块。
        // Node 本来就按 URL 缓存模块，去掉时间戳即可。
        const m = await import(new URL('./embed-onnx.js', import.meta.url).href)
        if (m && typeof m.embedBatch === 'function') batcher = m.embedBatch
      } catch { batcher = null }
    }
    let usedTag = libTag
    const entries = []
    for (let i = 0; i < jobs.length; i += B) {
      const chunk = jobs.slice(i, i + B)
      let vecs = null
      let viaDual = false
      if (batcher && B > 1 && usedTag !== 'bag-512') {
        try {
          vecs = await PRIO.low(() => batcher(chunk.map((j) => j.t)))
          viaDual = !!(vecs && vecs.length)
        } catch { vecs = null; viaDual = false }
      }
      if (!viaDual) {
        if (usedTag === 'dual-512') break          // 双塔库批量失败：不混写词袋，下一轮再补
        // 批量不可用就逐条（词袋）；查询那边默认也走同一个词袋模型（见 embedQuery）
        vecs = []
        for (const j of chunk) vecs.push(await localEmbed(j.t))
        if (usedTag === '' && vecs.some((v) => v && v.length)) usedTag = 'bag-512'
      } else if (usedTag === '') {
        usedTag = 'dual-512'
      }
      let got = 0
      for (let k = 0; k < chunk.length; k++) {
        const v = vecs[k]
        if (!v || !v.length || v.length !== VX.MODEL_DIM) continue
        const p = chunk[k].p
        entries.push({ id: p.id, h: VX.fpOf(p), v })
        done++
        got++
      }
      if (!got) break                   // 这一批一条都没成，服务大概不在，下次再来
    }
    if (!done) return 0

    // 2026-12-31：只落 bin+idx+tag。数据先写（appendVectors 自己记 off/len），账本/标签随后；
    // 不再整份重写 vectors.json（50k 时那是 245MB / 一次）。
    const finalTag = usedTag || libTag || 'bag-512'
    try {
      const n = VX.appendVectors(sea, entries, { tag: finalTag })
      if (!n) return 0
      VX.writeTag(sea, finalTag, { source: 'sync', count: n })
      VX.queueDrop(sea, missing.map((p) => p.id))
    } catch (e) {
      try { audit('vector-write-err', { err: String((e && e.message) || e).slice(0, 80) }) } catch {}
      return 0
    }
    // 让缓存失效，下一次检索就能用上新向量
    try { _VEC.delete(sea) } catch {}
    try { _noteTag(sea, finalTag) } catch {}
    try { audit('vector-sync', { sea, added: done, tag: finalTag, bin_bytes: VX.binBytes(sea) }) } catch {}
    return done
  } catch (e) {
    try { audit('vector-sync-err', { err: String((e && e.message) || e).slice(0, 80) }) } catch {}
    return 0
  }
}

/** 清缓存：测试和迁移要能强制重读 */

// 句向量侧车（索引期一次，检索只读）。只在文档库上建：平均少于 400 字的不建。
export async function syncSentSidecar(sea, data) {
  if (String(process.env.SENT_IDX || '1') === '0') return 0
  try {
    const pts = ((data && data.points) || []).filter((p) => p && !p.dead && !p.archived)
    if (!pts.length) return 0
    // 2026-12-31 T-P2-02：sent 侧车 >5000 直接跳过（10k/50k 建了也没人用，白烧几百秒 + 上百 MB）。
    // 与 rerank-sent 的 SENT_RERANK_MAXDOCS 默认 5000 对齐；SENT_MAXDOCS 可显式覆盖。
    const _maxDocs = Number(process.env.SENT_MAXDOCS || process.env.SENT_RERANK_MAXDOCS || 5000) || 5000
    if (pts.length > _maxDocs) {
      try { audit('sent-skip', { sea, n: pts.length, max: _maxDocs }) } catch {}
      return 0
    }
    let avg = 0
    for (const p of pts) avg += String(p.text || '').length
    avg = avg / pts.length
    if (avg < Number(process.env.SENT_RERANK_MINLEN || 400)) return 0
    const sp = join(SEAS_DIR, sea, 'sent.json')
    let raw = {}
    try { raw = JSON.parse(readFileSync(sp, 'utf8')) || {} } catch { raw = {} }
    const m = await import(new URL('./embed-onnx.js', import.meta.url).href)
    const emb = m.embedLocal
    let n = 0
    for (const p of pts) {
      const k = String(p.id)
      if (Array.isArray(raw[k]) && raw[k].length) continue
      const ss = sentencesOf(p)
      if (!ss.length) continue
      const arr = []
      for (const sx of ss) {
        let v = null
        try { v = await emb(sx) } catch { v = null }
        if (!v) continue
        let norm = 0
        for (let i2 = 0; i2 < v.length; i2++) norm += v[i2] * v[i2]
        norm = Math.sqrt(norm) || 1
        const q = new Int8Array(v.length)
        for (let i2 = 0; i2 < v.length; i2++) q[i2] = Math.max(-127, Math.min(127, Math.round((v[i2] / norm) * 127)))
        arr.push(Buffer.from(q.buffer).toString('base64'))
      }
      if (!arr.length) continue
      raw[k] = arr
      n++
    }
    if (n) {
      const tmp = sp + '.tmp'
      writeFileSync(tmp, JSON.stringify(raw), 'utf8')
      renameRetry(tmp, sp)
      try { audit('sent-sidecar', { sea, docs: n }) } catch {}
    }
    return n
  } catch {
    return 0
  }
}
export function clearVectorCache(sea) {
  try { _VEC.delete(sea) } catch {}
}

export function loadVectors(sea) {
  const _t0 = Date.now()
  const p = join(SEAS_DIR, sea, 'vectors.json')
  // 2026-12-31 T-P2-02：bin+idx 权威，vectors.json 退场（只在首次迁移时读一次）。
  // 缓存签名看 idx / bin / tag / int8 影子的 mtime+size；任一变就重读，不会读到旧缓存。
  const _i8 = String(process.env.C2_VEC_INT8 || '') === '1'
  const _i8a = _i8 && String(process.env.C2_VEC_INT8_ASYM || '') === '1'
  const _vecSig = () => { try { return VX.storageSig(sea) + '|i8=' + (_i8 ? '1' : '0') + '|i8a=' + (_i8a ? '1' : '0') } catch { return '' } }
  const _sig = _vecSig()
  const cached = _VEC.get(sea)
  // 2026-12-04 审计：原来这儿先算一个 _hit 布尔量，然后**同一个判断又写一遍**，
  // 而 _hit 从头到尾没人读——死变量 + 重复条件。并成一句。
  if (cached && cached.map && cached.sig === _sig) return cached.map
  if (cached && cached.map && cached.sig === undefined && _t0 - cached.at < 60000) return cached.map
  let map = new Map()
  let tag = ''
  try {
    // 一、有二进制就从二进制读：不解析数字，快。标签只读小文件 / idx.tag（老库嗅一次旧 JSON 头）。
    if (VX.binBytes(sea) > 0) {
      tag = _detectAndPersistTag(sea) || _tagOfSea(sea)
      if (tag) _noteTag(sea, tag)
      // 影子测量：C2_VEC_INT8=1 才读 int8 影子（反量化成 float 后走同一套检索）；默认不读
      if (_i8) { try { map = _i8a ? VX.loadInt8AsymVectors(sea) : VX.loadInt8Vectors(sea) } catch { map = new Map() } }
      if (!map.size) map = VX.loadAllVectors(sea)
    }
    // 二、还没有二进制但老库有 JSON：一次性迁移成 bin+idx+tag，再读 bin（不再写回 JSON）
    if (!map.size) {
      const mig = migrateLegacyVectors(sea, null)
      if (mig && mig.tag) { tag = mig.tag; _noteTag(sea, tag) }
      if (VX.binBytes(sea) > 0) {
        if (_i8) { try { map = _i8a ? VX.loadInt8AsymVectors(sea) : VX.loadInt8Vectors(sea) } catch { map = new Map() } }
        if (!map.size) map = VX.loadAllVectors(sea)
      }
    }
    // 三、迁移不成（维度/标签不匹配的非 512 老数据）：退回只读 JSON，至少能用
    if (!map.size && existsSync(p)) {
      const raw = JSON.parse(readFileSync(p, 'utf8'))
      const tagNow = tag || _detectAndPersistTag(sea) || 'bag-512'
      for (const [id, obj] of Object.entries(raw || {})) {
        if (!obj || !Array.isArray(obj.v) || !obj.v.length) continue
        const m = String(obj.m || '')
        if (m && m !== tagNow) continue
        map.set(Number(id), Float32Array.from(obj.v))
      }
    }
  } catch {}
  _VEC.set(sea, { at: Date.now(), map, sig: _vecSig() })
  // 2026-11-27：同上，向量缓存也没淘汰。五万条一份约 100 MB，多开几个识海只涨不落。
  // 只留最近 4 个识海。
  try {
    if (_VEC.size > 4) {
      let oldK = null
      let oldAt = Infinity
      for (const [k, v] of _VEC) {
        if (k === sea) continue
        const at = Number(v && v.at) || 0
        if (at < oldAt) { oldAt = at; oldK = k }
      }
      if (oldK !== null) _VEC.delete(oldK)
    }
  } catch {}
  try { noteVectorLatency(Date.now() - _t0) } catch {}
  return map
}

let _embedDownLogged = 0
/* 连续失败计数：语义层挂了要有人知道，不能悄悄退回字面 */
let _embedFails = 0
let _embedOKAt = 0

/** 语义层现在好不好使。给别处判断用，也给检索输出用。 */
export function embedHealth() {
  const fresh = _embedOKAt && Date.now() - _embedOKAt < 10 * 60 * 1000
  return {
    down: _embedFails >= 2 && !fresh,
    fails: _embedFails,
    lastOkAt: _embedOKAt,
  }
}

/** 把一句话算成向量。服务不在返回 null，不抛 */
// 2026-11-12：本地推理优先，进程内算，不依赖 Python / HTTP。
// 本地不可用（模型文件缺、wasm 起不来）再退回 HTTP 服务，都没有就返回空，检索少这一层。
let _localEmbed = null
let _localTried = false
async function localEmbed(text) {
  if (!_localTried) {
    _localTried = true
    try {
      const m = await import(new URL('./embed-onnx.js', import.meta.url).href)
      _localEmbed = m
    } catch { _localEmbed = null }
  }
  if (!_localEmbed) return null
  try { return await _localEmbed.embedLocal(text) } catch { return null }
}

/** 前台查询：插到补库前面（2026-11-18） */
const _QEMO = new Map()   // 同一问句十分钟内不重复算（2026-11-18 夜）
const _DUAL_SEAS = new Set()   // 2026-12-27：自动识别为双塔向量的库，查询也走双塔
export function embedQuery(text, sea) {
  // 查询走哪条路：显式 C2_EMBED_QUERY 优先；否则按该库向量的实际模型（loadVectors 识别）。
  const _dual = String(process.env.C2_EMBED_QUERY || '').trim()
    ? String(process.env.C2_EMBED_QUERY) === 'dual'
    : (sea ? _tagOfSea(sea) === 'dual-512' : false)
  const _k = (_dual ? 'dual:' : 'bag:') + String(text || '')
  const _h = _QEMO.get(_k)
  if (_h && Date.now() - _h.at < 600000 && _h.v && _h.v.length) return Promise.resolve(_h.v)
  const _save = (v) => {
    try {
      if (v && v.length) {
        _QEMO.set(_k, { at: Date.now(), v })
        if (_QEMO.size > 128) _QEMO.delete(_QEMO.keys().next().value)
      }
    } catch {}
    return v
  }
  // 2026-12-04：查询默认跟补库同一条路（词袋，embedLocal）——
  // 实测双塔的输出几乎共线：四条毫不相干的记忆两两余弦 0.72–0.79，查询撞谁都 0.6 以上，
  // 排序根本拉不开。词袋反而分得开（同义对 0.669、不相干 0.538）。
  // 想用双塔：C2_EMBED_QUERY=dual。
  if (!_dual) {
    return Promise.resolve(_embedOne(text)).then(_save).catch(() => null)
  }
  // 2026-12-04 审计：原来这条链上 `_save` 被调了两次（前面存一次，后面 .then 又存一次），
  // 而且第一处直接把「可能是 Promise 的 PRIO.high(...)」塞进 _save，缓存里存进去的是个 Promise。
  // 现在一条链：算出真向量再存，一次。
  return import('./qbatch.js')
    .then((QB) => QB.embedMerged(text))
    .catch(() => null)
    .then(async (v) => {
      if (v && v.length) return v
      return await PRIO.high(() => _embedOne(text))
    })
    .then((v) => _save(v))
    .catch(() => null)
}

async function _embedOne(text) {
  // 2026-12-03：原来这里会 POST 到 127.0.0.1:8931（那个 Python 服务跑的是 bge，还会联网下模型）。
  // 现在只剩进程内这一条，拿不到就返回 null，检索少语义层，不再偷偷连 bge。
  const local = await localEmbed(text)
  if (local && local.length) return local
  _embedFails++
  return null
}

/** 余弦相似度。长度不一致返回 0（降级，不抛） */
// 2026-12-04：这份原来在 vectors.js 与 embed-js.js 各有一份、逐字相同。
// 收到 lib/cos.js 一份，这里只转出，调用方不用改。
export { cosine } from './cos.js'

/* 检索索引：每条记忆的分词 + 全局 IDF，算一次缓存住。
 * 记忆变了（新增/删除）才重算。
 * 不缓存的话 1000 条要 321ms，缓存后 20ms 以内。 */
const _INDEX = new Map()   // sea -> { n, at, grams, df, N, idf }

/** 建索引。一万条以上只存 bigram，省一半内存 */
export function getIndex(sea, data) {
  const _pts = (data && data.points) || []
  const n = _pts.length
  // 2026-12-28（F1）：缩库后的候选子集（tools.js 会带 `_idxKey`）每次现建——60~160 条只要几毫秒，
  // 缓存反而会跟别的子集/别的查询串味；完整库走内容签名 + 120s TTL，别每 30 秒重建一次 50k 索引。
  const _narrow = !!(data && data._idxKey)
  const _first = _pts[0] ? String(_pts[0].id) + ':' + String(String(_pts[0].title || '').length) : ''
  const _last = _pts[n - 1] ? String(_pts[n - 1].id) + ':' + String(String(_pts[n - 1].title || '').length) : ''
  const _ck = sea + '|' + n + '|' + _first + '|' + _last
  if (!_narrow) {
    const cached = _INDEX.get(_ck)
    if (cached && cached.n === n && Date.now() - cached.at < 120000) {
      return cached
    }
  }
  // 超过五千条就只存 bigram（不存 3-gram 和单字），省一半内存——注释原来写「一万条」，
  // 跟下面这个 5000 对不上（2026-12-04 审计）。
  // 代价：长查询精度略降，但一万条本来就不是 high 档该干的事
  const bigOnly = _pts.length > 5000
  const grams = new Map()
  const df = new Map()
  const entMap = new Map()   // 实体 -> [id]
  for (const p of data.points) {
    if (p.dead) continue
    // 别名并进标题那一路：别名是他以后会用的大白话问法，
    // 强度该跟标题同级——不并进去，那条记忆就只能被"原话"问到。
    // 2026-11-11 深夜。
    const _ali = String(p.alias || '').trim()
    const t = gramsOf(String(p.title || '') + (_ali ? ' ' + _ali : ''), { single: false, bigOnly })
    const b = gramsOf(String(p.text || ''), { single: false, bigOnly })
    grams.set(p.id, { t, b })
    // 不建临时 Set：直接两遍扫，省一份数组（一万条时省几十兆）
    for (const w of t) df.set(w, (df.get(w) || 0) + 1)
    for (const w of b) {
      if (t.has(w)) continue   // t 里已经有了，不重复计数
      df.set(w, (df.get(w) || 0) + 1)
    }
    for (const e of (p.entities || [])) {
      if (!entMap.has(e)) entMap.set(e, [])
      entMap.get(e).push(p.id)
    }
  }
  // 倒排表：gram -> 命中的 id。字面打分只扫相关条，不再全库比（2026-11-18 夜）
  const post = new Map()
  for (const [id, g] of grams) {
    for (const w of g.t) { const a = post.get(w); if (a) a.push(id); else post.set(w, [id]) }
    for (const w of g.b) { const a = post.get(w); if (a) a.push(id); else post.set(w, [id]) }
  }
  const N = n
  const idf = (w) => Math.log(1 + N / (df.get(w) || 1))
  const idx = { n, at: Date.now(), grams, df, N, idf, entMap, post }
  if (!_narrow) _INDEX.set(_ck, idx)
  // 2026-11-27：这个缓存原来没有淘汰——每开一个识海就永久留一份整库 gram 索引。
  // 五万条那份是几百万个小对象（每篇 t/b 两组 Set）。多开几个识海，内存只涨不落。
  // 他报过「重启后卡、内存 21 GB」，这是其中一个可疑源。
  // 只留最近 4 个识海，淘汰最久没用的那个。
  try {
    if (!_narrow && _INDEX.size > 4) {
      let oldK = null
      let oldAt = Infinity
      for (const [k, v] of _INDEX) {
        if (k === _ck) continue
        const at = Number(v && v.at) || 0
        if (at < oldAt) { oldAt = at; oldK = k }
      }
      if (oldK !== null) _INDEX.delete(oldK)
    }
  } catch {}
  return idx
}

/**
 * 图游走：从命中的几条出发，沿边往外扩。
 * 这是 HippoRAG 的思路（Personalized PageRank），衰减系数 0.85。
 * 好处：问「那次吵架」，能带出「那天之前他在憋什么」——字面完全不像，但有边连着。
 */
export function expandByGraph(seedIds, data, steps = 3, damp = 0.85) {
  const adj = new Map()
  for (const e of (data.edges || [])) {
    // 端点取法收在 edges.js（原来是三个文件各抄一份「from/to 还是 a/b」）
    const en = edgeEnds(e)
    if (!en) continue
    const { a, b, w } = en
    if (!adj.has(a)) adj.set(a, [])
    if (!adj.has(b)) adj.set(b, [])
    adj.get(a).push({ to: b, w })
    adj.get(b).push({ to: a, w })
  }
  const score = new Map()
  const queue = []
  for (const id of seedIds) {
    score.set(id, 1)
    queue.push({ id, w: 1, d: 0 })
  }
  while (queue.length) {
    const cur = queue.shift()
    if (cur.d >= steps) continue
    for (const nb of (adj.get(cur.id) || [])) {
      const nw = cur.w * damp * nb.w
      if (nw < 0.02) continue
      if (nw > (score.get(nb.to) || 0)) {
        score.set(nb.to, nw)
        queue.push({ id: nb.to, w: nw, d: cur.d + 1 })
      }
    }
  }
  return score
}


/**
 * 模式补全（CA3）
 * ==============
 *
 * 海马体 CA3 那套：给一半线索，它把整段模式补出来。
 * 不是「从一个点往外扩散」，是「几个点同时亮的时候，找它们共同指向的那个东西」。
 *
 * 具体做法：
 *   拿命中的前几条当种子，数每个节点被几个种子连着。
 *   被 2 个以上种子连着的，就是「共同指向」——它多半是这段记忆的中心，
 *   但因为字面不像、向量也不近，单看任何一条都轮不到它。
 *
 * 和 expandByGraph 的区别：
 *   expandByGraph 是「走」——能到这儿的都算，越远越轻。
 *   completePattern 是「凑」——必须被多条同时指到，一条连的不算。
 *
 * 为什么要这个：问「那次吵架」，字面能翻出「他骂我」和「后来和好」，
 * 但真正那段「我们为什么吵」是两条的共同邻居，两条都不像它，它却最该出现。
 */
export function completePattern(seedIds, data, minSeeds = 2) {
  const seeds = new Set((seedIds || []).map(Number))
  if (seeds.size < 2) return new Map()

  const adj = new Map()
  for (const e of (data.edges || [])) {
    // 端点取法收在 edges.js（这段判断原来在本文件里也抄了两遍）
    const en = edgeEnds(e)
    if (!en) continue
    const { a, b, w } = en
    if (!adj.has(a)) adj.set(a, [])
    if (!adj.has(b)) adj.set(b, [])
    adj.get(a).push({ to: b, w })
    adj.get(b).push({ to: a, w })
  }

  // 每个节点被哪些种子连着
  const touch = new Map()   // id -> { n: 几个种子, sum: 权重和 }
  for (const sid of seeds) {
    const seen = new Set()
    for (const nb of (adj.get(sid) || [])) {
      if (seeds.has(nb.to)) continue          // 种子之间互连不算
      if (seen.has(nb.to)) continue           // 同一条边不重复算
      seen.add(nb.to)
      const cur = touch.get(nb.to) || { n: 0, sum: 0 }
      cur.n += 1
      cur.sum += nb.w
      touch.set(nb.to, cur)
    }
  }

  const out = new Map()
  for (const [id, v] of touch) {
    if (v.n < minSeeds) continue
    // 被越多条同时指到越可信；平均权重也参与
    out.set(id, (v.n / seeds.size) * (v.sum / v.n))
  }
  return out
}


/* ==========================================================
 * 2026-11-18 加的对外面：缺口、批量补齐、健康度
 * 用户反馈：老条目一次只补两条，两百多条要上百次搜索才追平。
 * ========================================================== */

/** 还差多少条：读小账本，不解析整块向量 */
export function vectorGap(sea, data) {
  try {
    // 老库：先把 vectors.json 迁进 bin+idx，否则账本会报「全缺」
    if (VX.binBytes(sea) === 0) { try { migrateLegacyVectors(sea, data) } catch {} }
    const r = VX.reconcile(sea, data)
    return { total: r.total, have: r.fresh, need: r.missing + r.stale }
  } catch {
    return { total: 0, have: 0, need: 0 }
  }
}

/**
 * 一次补到底（有预算）。队列优先，补完返回还剩多少。
 * 时间到就停，剩下的下一轮继续，不把请求拖长。
 */
export async function backfillVectors(sea, data, opt = {}) {
  const batch = Math.max(1, Number(opt.batch) || 20)
  const budget = Math.max(1000, Number(opt.budgetMs) || 20000)
  const t0 = Date.now()
  let filled = 0
  let rounds = 0
  for (;;) {
    if (Date.now() - t0 > budget) break
    const before = vectorGap(sea, data).need
    const q = (() => { try { return VX.queueRead(sea).length } catch { return 0 } })()
    if (!before && !q) break
    const n = await syncVectors(sea, data, Math.min(batch, Math.max(1, before + q)))
    rounds++
    if (!n) break
    filled += n
    if (typeof opt.onProgress === 'function') {
      try { opt.onProgress({ filled, remaining: vectorGap(sea, data).need }) } catch {}
    }
  }
  const left = vectorGap(sea, data).need
  try { audit('vector-backfill', { sea, filled, left, rounds, ms: Date.now() - t0 }) } catch {}
  return { filled, remaining: left, rounds, ms: Date.now() - t0 }
}

/** 健康度：覆盖率 / 陈旧率 / 队列 / p95 —— 摆到台面上，不让人猜 */
export function vectorHealth(sea, data) {
  if (VX.binBytes(sea) === 0) { try { migrateLegacyVectors(sea, data) } catch {} }
  const r = VX.reconcile(sea, data)
  const h = embedHealth()
  let tag = ''
  try { tag = String((VX.readTag(sea) || {}).m || '') || String(r.tag || '') } catch {}
  let i8 = { exists: false }
  try { i8 = VX.int8ShadowStats(sea) } catch {}
  let legacyBytes = 0
  try { const st = statSync(join(SEAS_DIR, sea, 'vectors.json')); legacyBytes = st.size } catch {}
  let build = null
  try { build = VB.vectorBuildStatus(sea, data) } catch { build = null }
  return {
    sea,
    model: r.model,
    dim: r.dim,
    tag,
    total: r.total,
    fresh: r.fresh,
    stale: r.stale,
    missing: r.missing,
    queued: r.queued,
    coverage: Number((r.coverage * 100).toFixed(2)),
    stale_rate: Number((r.stale_rate * 100).toFixed(2)),
    p95_ms: Number(VX.latencyP95().toFixed(1)),
    bin_bytes: VX.binBytes(sea),
    bytes: VX.bytesOf(sea),
    legacy_vectors_json_bytes: legacyBytes,
    int8_shadow: i8,
    build,
    rebuilt_from_other_model: r.rebuilt,
    embed_down: !!h.down,
    retrieval_mode: h.down ? 'lexical_only' : 'hybrid',
  }
}

export function noteVectorLatency(ms) { try { VX.noteLatency(ms) } catch {} }

/** 50k 冷建状态（页面/CLI 用；不触发建库）。 */
export function vectorBuildStatus(sea, data) { try { return VB.vectorBuildStatus(sea, data) } catch { return null } }
