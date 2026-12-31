/**
 * 存储层
 * ======
 *
 * 识海的读写全在这儿：读、写、备份、meta。
 *
 * 原先这些散在 index.js 里，和路由、工具、检索搅在一起。
 * 拆出来之后，"怎么写盘"和"怎么检索"彻底分开了。
 *
 * 写入用 tmp + rename：先写临时文件再原子替换，
 * 中途断电不会留下半个 JSON。
 */
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  linkSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
  openSync,
  writeSync,
  closeSync,
  fsyncSync,
} from 'node:fs'
import { replaceAll as mirrorReplaceAll } from './sqlite-mirror.js'
import { mirrorSoon } from './mirror-sync.js'
import { join, dirname } from 'node:path'
import { createRequire } from 'node:module'
import { flagDuplicates } from './dup.js'
import { audit } from './log.js'
import { BACKUP_DIR, SEAS_DIR } from './paths.js'
import { CURRENT_SCHEMA, detectVersion, stampVersion } from './versioning.js'
import { renameRetry } from './rename-retry.js'
import { noteOp } from './monitor.js'
import { pruneBackupDir } from './backup-retention.js'
import { lockWaitMs } from './lock-params.js'

/**
 * 库名合法吗。2026-11-19：以前这里零校验，库名带 ../ 就能把读写支到数据目录外面去。
 * 规则很窄——只挡真正的路径穿越，中文名、空格、点结尾这些照旧放行。
 */
export function isSeaName(sea) {
  const s = String(sea == null ? '' : sea)
  if (!s || s.length > 64) return false
  if (/[\\/:*?"<>|\x00-\x1f]/.test(s)) return false
  if (s === '.' || s === '..') return false
  // 2026-11-20（Windows 专属）：名字末尾是点或空格时，系统会把它悄悄当成没有——
  // 「main.」和「main」落到同一个目录。允许它就等于允许两个名字写一个库。
  if (s.endsWith('.') || s.endsWith(' ')) return false
  return true
}

// H446（R-P2-03）：给真实写海入口记整条 write p95；外部读到的导出绑定仍指向这层包装。
{
  const _baseWriteSea = writeSea
  writeSea = function (sea, data, opt = {}) {
    const _t0 = Date.now()
    try { return _baseWriteSea(sea, data, opt) } finally { try { noteOp('write', Date.now() - _t0) } catch {} }
  }
}

/** 一个识海的 data.json 路径。库名不合法直接抛，别把路径拼到别处去 */
export const seaPath = (sea) => {
  if (!isSeaName(sea)) {
    const e = new Error('bad sea name: ' + String(sea).slice(0, 40))
    e.code = 'EBADSEA'
    throw e
  }
  return join(SEAS_DIR, sea, 'data.json')
}

/** 给路由用：库名不合法就返回空串，调用方当「没有这个海」处理 */
export function seaDataPath(sea) {
  try { return seaPath(sea) } catch { return '' }
}

/**
 * 合并第一步：开关。`C2_STORE_NEW=1` 时读写改走 `store-js.js`，默认仍走这里的老逻辑。
 *
 * 为什么先加开关而不是直接换：两套写库差在「缓存、镜像、备份命名、锁」这些边角上，
 * 直接换等于拿别人的库试错。开关打开后跑全回归，红哪条就是缺哪块——补完再谈切默认。
 * 现在**默认关**，所以这次改动对任何人都不改变行为（2026-12-04）。
 */
const _USE_STORE_JS = process.env.C2_STORE_NEW === '1'
let _sj = null
/** 同步拿到 store-js（Node 22 支持 require(esm)；拿不到就退回老逻辑，绝不抛） */
function _newStore() {
  if (_sj) return _sj
  try {
    const req = createRequire(import.meta.url)
    _sj = req('./store-js.js')
  } catch {
    _sj = false
  }
  return _sj || null
}

/** 读一个识海。读不到返回 null，不抛 */
export function readSea(sea) {
  if (_USE_STORE_JS) {
    const S = _newStore()
    if (S) { try { return S.readSea(sea) } catch {} }
  }
  let p = ''
  try { p = seaPath(sea) } catch {
    try { audit('read-sea-badname', { sea: String(sea).slice(0, 40) }) } catch {}
    return null
  }
  if (!existsSync(p)) return null
  try {
    const data = JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, ''))
    // 号太新拒读：这是将来版本写的数据，老代码拿它去改只会改坏。2026-11-15 收口版本号时加。
    // 2026-11-20：老版本的拼音缓存（_py）被写进过库文件——它是坏缓存（对子集合存成了空对象），
    // 读进来一用就抛。读的时候统一剔掉，下次写盘自然就干净了。
    try {
      if (data && Array.isArray(data.points)) for (const _p of data.points) if (_p && '_py' in _p) delete _p._py
    } catch {}
    // 2026-11-22：风格/自我不是普通记忆，读的时候就剔掉，别让页面和注入看见。
    // 早先 134 条 style 是死数据（存错地方的历史包袱），下次写盘自然就清干净了。
    try {
      if (data && Array.isArray(data.points)) data.points = data.points.filter((x) => x && x.kind !== 'style' && x.kind !== 'self')
    } catch {}
    const v = detectVersion(data)
    if (v > CURRENT_SCHEMA) {
      try { audit('read-sea-version-too-new', { sea, v, current: CURRENT_SCHEMA }) } catch {}
      return null
    }
    return data
  } catch {
    return null
  }
}

/**
 * 只读版 readSea：按「路径 + 修改时间 + 大小」缓存解析结果。
 *
 * 2026-11-28：检索延迟的元凶在这——CPU 采样里 `readFileSync ← readSea ← 搜索入口`
 * 占了 2671ms/12.7s，三千条库每条查询要重新解析整库两次（入口取 d0 一次、取 data 一次），
 * 一次约 12ms。而排序本身（fuse）只要 0.3ms。也就是说慢在读库，不是算不过来。
 *
 * 只给「只读的地方」用（搜索入口）。写路径继续用 readSea——那边会就地改 points、
 * 加完再 writeSea，共用一个缓存对象会把改动留在内存里，坏了数据。
 * 返回值当只读用：要改就自己 {...data, points: [...]} 造新的。
 */
// 2026-12-31（T-P2-01 规模门禁）：写后写透缓存，别每次写完整库都让下一问重解析 40MB。
//
// 原来是「写成功 → _seaCache.delete(sea)」：下一问 readSeaCached 必须重新 readFile+parse
// （50k 实测 230–280ms）。现在写成功后（仍在写锁内）把刚写下去的数据对象按新的
// mtime+size 挂回缓存；只有对不上 stat/含 _py/含 style/self 这些读时会被过滤的字段时才退回删除。
// 一致性边界：
//   - 别的进程改了 data.json → mtime/size 变，readSeaCached 照旧未命中并重解析（不读旧值）；
//   - 写失败/写完 stat 对不上 → 删除缓存，绝不把没落盘的对象当已落盘；
//   - 读 Sea 的过滤规则（剔 _py、剔 style/self）在 _cacheSafe 里先核一遍，缓存对象与
//     readSea 解析出来的口径一致；
//   - 写透只给「刚写完的数据就是盘上那份」；调用方承诺不在 writeSea 返回后再改这份 data
//     （检索写回、memory_add、memory_update 等都满足；改数据走下一次写）。
const _seaCache = new Map()   // sea -> { mtimeMs, size, data, exact }
const _seaCacheStat = { hits: 0, misses: 0, parses: 0, writes: 0, evictions: 0 }

/** 测试/诊断用：看 readSeaCached 命中/重解析次数（不读不写记忆内容） */
export function seaCacheStats(reset = false) {
  const snap = { ..._seaCacheStat, entries: _seaCache.size }
  if (reset) { _seaCacheStat.hits = 0; _seaCacheStat.misses = 0; _seaCacheStat.parses = 0; _seaCacheStat.writes = 0; _seaCacheStat.evictions = 0 }
  return snap
}

export function invalidateSeaCache(sea) {
  try { _seaCache.delete(sea) } catch {}
}

export function seaCacheEntryInfo(sea) {
  try {
    const h = _seaCache.get(sea)
    if (!h) return null
    return { mtimeMs: h.mtimeMs, size: h.size, points: Array.isArray(h.data && h.data.points) ? h.data.points.length : -1, exact: !!h.exact }
  } catch { return null }
}

/** 写下去的 data 能不能直接当 readSea 的解析结果用（读时会剔 _py/style/self） */
function _cacheSafe(data) {
  try {
    if (!data || typeof data !== 'object' || !Array.isArray(data.points)) return false
    for (const p of data.points) {
      if (!p || typeof p !== 'object') return false
      if ('_py' in p) return false
      if (p.kind === 'style' || p.kind === 'self') return false
    }
    return true
  } catch { return false }
}

/**
 * 写成功（rename 之后、放锁之前）调：按写入后 stat 写透缓存。
 * 返回 true=已写透；false=退回删除缓存（下次读会重解析，宁慢不脏）。
 */
export function rememberSeaCache(sea, data, st, opt = {}) {
  try {
    if (!st || !Number.isFinite(st.mtimeMs) || !Number.isFinite(st.size)) { _seaCache.delete(sea); return false }
    // 2026-12-31（T-P2-01 挤压）：增量序列化已经逐卡核过同一套规则（_cacheSafe），
    // 传了 cacheSafe:true 就不必再扫一遍 50k 张卡；false 照旧不写透；没传走老扫描。
    if (opt && opt.cacheSafe === false) { _seaCache.delete(sea); return false }
    if (!(opt && opt.cacheSafe === true) && !_cacheSafe(data)) { _seaCache.delete(sea); return false }
    if (_seaCache.size >= 8 && !_seaCache.has(sea)) { _seaCache.clear(); _seaCacheStat.evictions++ }
    _seaCache.set(sea, { mtimeMs: st.mtimeMs, size: st.size, data, exact: true })
    _seaCacheStat.writes++
    return true
  } catch { try { _seaCache.delete(sea) } catch {} ; return false }
}

// ============================================================================
// T-P2-01（2026-12-31 挤压）：整库写回的增量序列化 —— 只改「怎么拼字节」，不改输出/语义
// ============================================================================
// 50k 默认检索 review=true 每问要整库写回：原来 JSON.stringify(40MB)≈87ms
// + writeSync(fd, string) 在主线程做 UTF-8 编码≈20ms + 写盘≈25ms，合计≈150ms。
// 这里把同一份 JSON 字节改成逐卡缓存拼装：
//   · 每张卡上一次序列化出来的 UTF-8 Buffer + 结构化快照，按海、按位置留着；
//   · 写之前逐位对快照：一致 → 直接复用旧 Buffer（0 stringify、0 重编码）；
//     不一致 → 只重序列化这一张卡并换新快照（50k 默认检索每问只动 ~20 张）；
//   · 顶层非 points 字段（edges/meta/…）同样按快照复用；
//   · 拼出的字节与 JSON.stringify(data) 逐字节相同（tests/tp201-fast-write.mjs 覆盖）；
//   · 仍然是一次完整 tmp → fsync → rename 的整库写：没有软状态、没有异步丢写、不改文件格式。
// 保守边界（宁慢不脏）：
//   · 卡里/顶层出现 toJSON、Date/Map/Set/自定义原型、function/symbol/bigint → 这一项每次重新序列化；
//   · 顶层有 toJSON、data 不是普通对象、points 不是数组、点数超上限、C2_WRITE_INCR=0 → 整库回退老路；
//   · 快照只决定「能不能复用上次的字节」，从不决定「写不写」；写盘/fsync/rename/备份/锁全部照旧。
// 开关：C2_WRITE_INCR=0 整库回退；C2_WRITE_INCR_MAX_POINTS（默认 120000）超了回退。
const _SER_OFF = () => String(process.env.C2_WRITE_INCR || '') === '0'
const _serMaxPoints = () => {
  const n = Number(process.env.C2_WRITE_INCR_MAX_POINTS || 120000)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 120000
}
const _SER_MAX_SEAS = 2
const _SER_UNSAFE = { u: 1 }
const _SER_B_OPEN = Buffer.from('{', 'utf8')
const _SER_B_CLOSE = Buffer.from('}', 'utf8')
const _SER_B_COMMA = Buffer.from(',', 'utf8')
const _SER_B_ARR_OPEN = Buffer.from('[', 'utf8')
const _SER_B_ARR_CLOSE = Buffer.from(']', 'utf8')
const _SER_B_POINTS_KEY = Buffer.from('"points":', 'utf8')
const _serStates = new Map() // sea -> { pts: [{ snap, buf }], top: Map<key,{snap,buf}>, keyBufs: Map, at }
const _serStat = { incr: 0, fallback: 0, cold: 0, warm: 0, reused: 0, dirty: 0, unsafe: 0, bytes: 0, writes: 0 }

/** 测试/诊断：增量写序列化统计（不含记忆内容） */
export function fastWriteStats(reset = false) {
  const snap = { ..._serStat, seas: _serStates.size }
  if (reset) { for (const k of Object.keys(_serStat)) _serStat[k] = 0 }
  return snap
}

/** 测试/诊断：丢弃某海（不传=全部）的增量序列化状态 */
export function clearFastWriteState(sea) {
  try { if (sea == null) _serStates.clear(); else _serStates.delete(String(sea)) } catch {}
}

// 快照：plain 对象/数组做结构拷贝（字符串/数字叶子复用原引用，比较时 O(1)）；
// 认不出的值（toJSON、非 plain 原型、function/symbol/bigint、循环引用）统一标 UNSAFE → 每次都重序列化。
function _serSnap(v) {
  if (v === null) return null
  const ty = typeof v
  if (ty === 'string' || ty === 'number' || ty === 'boolean' || ty === 'undefined') return v
  if (ty !== 'object') return _SER_UNSAFE
  if (Array.isArray(v)) {
    if (typeof v.toJSON === 'function') return _SER_UNSAFE
    const n = v.length
    const a = new Array(n + 1)
    a[0] = 1
    for (let i = 0; i < n; i++) {
      const s = _serSnap(v[i])
      if (s === _SER_UNSAFE) return _SER_UNSAFE
      a[i + 1] = s
    }
    return a
  }
  const proto = Object.getPrototypeOf(v)
  if (proto !== Object.prototype && proto !== null) return _SER_UNSAFE
  if (typeof v.toJSON === 'function') return _SER_UNSAFE
  const keys = Object.keys(v)
  const a = new Array(keys.length * 2 + 1)
  a[0] = 2
  for (let i = 0; i < keys.length; i++) {
    const s = _serSnap(v[keys[i]])
    if (s === _SER_UNSAFE) return _SER_UNSAFE
    a[i * 2 + 1] = keys[i]
    a[i * 2 + 2] = s
  }
  return a
}

function _serSame(v, s) {
  if (s === _SER_UNSAFE) return false
  if (s === null || typeof s !== 'object') return v === s
  if (v === null || typeof v !== 'object') return false
  if (s[0] === 1) {
    if (!Array.isArray(v)) return false
    const n = v.length
    if (n !== s.length - 1) return false
    if (typeof v.toJSON === 'function') return false
    for (let i = 0; i < n; i++) if (!_serSame(v[i], s[i + 1])) return false
    return true
  }
  if (Array.isArray(v)) return false
  const proto = Object.getPrototypeOf(v)
  if (proto !== Object.prototype && proto !== null) return false
  if (typeof v.toJSON === 'function') return false
  const keys = Object.keys(v)
  const kl = keys.length
  if (kl * 2 + 1 !== s.length) return false
  for (let i = 0; i < kl; i++) {
    if (keys[i] !== s[i * 2 + 1]) return false
    if (!_serSame(v[keys[i]], s[i * 2 + 2])) return false
  }
  return true
}

/**
 * 增量拼出与 JSON.stringify(data) 逐字节相同的 UTF-8 Buffer。
 * 返回 null = 这次走老路（调用方 JSON.stringify + writeSync(string)）；
 * 返回 { buf, cacheSafe, dirty, topDirty, reused, cold, bytes } = 可直接 writeSync(fd, buf)。
 */
export function serializeSeaWrite(sea, data) {
  _serStat.writes++
  try {
    if (_SER_OFF()) { _serStat.fallback++; return null }
    if (!data || typeof data !== 'object' || Array.isArray(data)) { _serStat.fallback++; return null }
    if (typeof data.toJSON === 'function') { _serStat.fallback++; return null }
    const pts = data.points
    if (!Array.isArray(pts)) { _serStat.fallback++; return null }
    const n = pts.length
    if (n > _serMaxPoints()) {
      _serStat.fallback++
      try { _serStates.delete(String(sea)) } catch {}
      return null
    }
    const keys = Object.keys(data)
    if (keys.indexOf('points') < 0) { _serStat.fallback++; return null }
    const sk = String(sea)
    let state = _serStates.get(sk)
    const cold = !state
    if (cold) {
      if (_serStates.size >= _SER_MAX_SEAS) {
        let oldK = null
        let oldAt = Infinity
        for (const [k, s] of _serStates) if (s.at < oldAt) { oldAt = s.at; oldK = k }
        if (oldK !== null) _serStates.delete(oldK)
      }
      state = { pts: [], top: new Map(), keyBufs: new Map(), at: 0 }
    }
    const oldPts = state.pts
    const nextPts = new Array(n)
    let dirty = 0
    let safe = true
    for (let i = 0; i < n; i++) {
      const p = pts[i]
      // 与 readSea 的过滤口径一致（_cacheSafe）：有 _py 或 style/self 就不写透缓存
      if (p && typeof p === 'object') {
        if ('_py' in p) safe = false
        if (p.kind === 'style' || p.kind === 'self') safe = false
      } else safe = false
      const e = i < oldPts.length ? oldPts[i] : null
      if (e && _serSame(p, e.snap)) { nextPts[i] = e; _serStat.reused++; continue }
      dirty++
      const s = JSON.stringify(p)
      const buf = Buffer.from(s === undefined ? 'null' : s, 'utf8')
      const snap = _serSnap(p)
      if (snap === _SER_UNSAFE) _serStat.unsafe++
      nextPts[i] = { snap, buf }
    }
    // 顶层字段按原 key 顺序拼；points 段用逐卡 Buffer + 逗号。
    const parts = [_SER_B_OPEN]
    let first = true
    let topDirty = 0
    for (const k of keys) {
      if (k === 'points') {
        if (!first) parts.push(_SER_B_COMMA)
        first = false
        parts.push(_SER_B_POINTS_KEY, _SER_B_ARR_OPEN)
        for (let i = 0; i < n; i++) { if (i) parts.push(_SER_B_COMMA); parts.push(nextPts[i].buf) }
        parts.push(_SER_B_ARR_CLOSE)
        continue
      }
      const v = data[k]
      if (v === undefined || typeof v === 'function' || typeof v === 'symbol') continue // JSON.stringify 会跳过
      let tb = null
      const te = state.top.get(k)
      if (te && _serSame(v, te.snap)) tb = te.buf
      else {
        const s = JSON.stringify(v)
        if (s === undefined) continue
        const snap = _serSnap(v)
        tb = Buffer.from(s, 'utf8')
        state.top.set(k, { snap, buf: tb })
        topDirty++
      }
      if (!first) parts.push(_SER_B_COMMA)
      first = false
      let kb = state.keyBufs.get(k)
      if (!kb) { kb = Buffer.from(JSON.stringify(k) + ':', 'utf8'); state.keyBufs.set(k, kb) }
      parts.push(kb, tb)
    }
    parts.push(_SER_B_CLOSE)
    const buf = Buffer.concat(parts)
    state.pts = nextPts
    state.at = Date.now()
    _serStates.set(sk, state)
    _serStat.incr++
    _serStat.cold += cold ? 1 : 0
    _serStat.warm += cold ? 0 : 1
    _serStat.dirty += dirty
    _serStat.bytes += buf.length
    return { buf, cacheSafe: safe, dirty, topDirty, reused: n - dirty, cold, bytes: buf.length }
  } catch (e) {
    // 拼装出错就回退老路（JSON.stringify 会给出同样的结果或同样的错），别让序列化成为新的失败点
    _serStat.fallback++
    try { _serStates.delete(String(sea)) } catch {}
    return null
  }
}

/**
 * 写前「盘上现在有多少条」的已知值：
 *   - 调用方在持锁读库后显式传 prevCount（write-js 走这条，最准）；
 *   - 否则看 meta.json 的 count：writeSea 是「先写 data 再写 meta」，meta.mtime ≥ data.mtime
 *     时才信；meta 缺失/过期返回 -1，调用方退回读盘解析（旧行为，保安全）。
 */
export function knownSeaCount(sea, realPath, opt = {}) {
  try {
    const pc = opt && opt.prevCount
    if (pc != null && Number.isFinite(Number(pc)) && Number(pc) >= 0) return Math.floor(Number(pc))
  } catch {}
  try {
    const metaPath = join(dirname(realPath), 'meta.json')
    const ms = statSync(metaPath)
    const ds = statSync(realPath)
    if (ms.mtimeMs + 5 < ds.mtimeMs) return -1
    const meta = JSON.parse(readFileSync(metaPath, 'utf8').replace(/^\uFEFF/, '')) || {}
    const n = Number(meta.count)
    if (Number.isFinite(n) && n >= 0) return Math.floor(n)
  } catch {}
  return -1
}

export function readSeaCached(sea) {
  let p = ''
  try { p = seaPath(sea) } catch { _seaCacheStat.misses++; return readSea(sea) }
  let st = null
  try { st = statSync(p) } catch { _seaCacheStat.misses++; return readSea(sea) }
  const hit = _seaCache.get(sea)
  if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) { _seaCacheStat.hits++; return hit.data }
  _seaCacheStat.misses++
  _seaCacheStat.parses++
  const data = readSea(sea)
  if (data) {
    if (_seaCache.size >= 8 && !_seaCache.has(sea)) { _seaCache.clear(); _seaCacheStat.evictions++ }
    _seaCache.set(sea, { mtimeMs: st.mtimeMs, size: st.size, data, exact: false })
  }
  return data
}

/**
 * H458（R-P2-01）：只读快路径的数据版本号 = 路径 + mtime + size。
 * 注入层的大库缓存（alive 列表、归一化文本、postings、we/修复账派生）都用它判失效：
 * 写库换了 data.json 就会变；同版本就复用，不重新扫 50k 张卡。
 */
export function seaDataVersion(sea) {
  try {
    const p = seaPath(sea)
    const st = statSync(p)
    return p + '|' + st.mtimeMs + '|' + st.size
  } catch { return '' }
}

/** 写完库之后调一次，别让搜索读到旧缓存（writeSea 内部也会调） */
// 镜像（防抖）：写库很频繁（每次被想起都可能改强度），两秒内的多次写合成一次全量镜像。
// 失败只吞掉——JSON 才是权威，绝不因为镜像拖垮写入。

// 2026-11-19（清单 P25/P33 的伴生问题）：抢锁失败时原来是"空转等"——CPU 满转还抢不到别的活。
// 锁必须是同步的（调用点全是同步函数），所以用 Atomics.wait 真睡，既不烧 CPU，
// 语义也没变：到点就返回，超时照样报错。不支持时退回空转。
const _sleepBuf = new Int32Array(new SharedArrayBuffer(4))
function blockSleep(ms) {
  const t = Math.max(0, Math.floor(ms))
  if (!t) return
  try {
    Atomics.wait(_sleepBuf, 0, 0, t)
  } catch {
    const end = Date.now() + t
    while (Date.now() < end) { /* 极老运行时才走这里 */ }
  }
}
// 2026-11-21：镜像的去抖定时器带 unref，进程一退它就没了——JSON 写成了、镜像没跟上，
// 沙箱那行漂移就是这么来的（两边的探针文本不一样）。加一个退出前冲洗。
// 2026-11-21：兜底——不管哪条路忘了放锁，只要这把锁是自己的、又超过三秒没在写，就当残留清掉。
// 为什么不再靠「逐条改放锁」：同一件事散在两层六个文件里，改了三轮还有第四个没走到。
// 这个看守不改变任何写逻辑，只在「没人正在写」的时候收拾自己的残锁；别人的锁一律不碰。
let _writing = 0
const _heldLocks = new Set()
// 2026-12-04：给锁加归属令牌。store-js 那边早就有 tok 校验，这边一直只按 pid 判断——
// 同一进程里两层都在写时，谁先把锁放了，另一层手里的锁就可能被误删。
const _myLockTok = new Map()
let _janitorOn = false
function _lockJanitor() {
  if (_writing > 0) return
  try {
    let seas = []
    try { seas = readdirSync(SEAS_DIR, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name) } catch { seas = [] }
    for (const sea of seas) {
      const lp = join(SEAS_DIR, sea, 'data.json.lock')
      if (!existsSync(lp)) continue
      let age = 0
      try { age = Date.now() - statSync(lp).mtimeMs } catch { continue }
      if (age < 3000) continue
      if (_heldLocks.has(lp)) continue // 正在被攥着（比如整段改写的中间），别收
      // 读不出内容就当不是自己的：宁可多等六十秒，也不替别人拆锁。
      let pid = -1
      try { pid = Number(JSON.parse(readFileSync(lp, 'utf8').replace(/^\uFEFF/, '')).pid) || 0 } catch { pid = -1 }
      if (pid !== process.pid) continue
      try {
        unlinkSync(lp)
        try { audit('write-lock-janitor', { sea, ageMs: Math.round(age), pid }) } catch {}
      } catch {}
    }
  } catch {}
}
function _startJanitor() {
  if (_janitorOn) return
  _janitorOn = true
  try {
    const t = setInterval(_lockJanitor, 15000)
    if (t && typeof t.unref === 'function') t.unref()
  } catch {}
}

/** 写一个识海。原子写：tmp + rename */
/** 放锁：多试两下，失败要出声。
 *  2026-11-21：审计里一百八十条「自己的锁过期」、十四条等锁超时、十四条被拒，
 *  可一次「写失败」都没有——说明写是成的，锁却没删掉。删锁原来是一声不吭的 catch。
 */
function _releaseWriteLock(lockPath, sea) {
  try { _heldLocks.delete(lockPath) } catch {}
  // 2026-11-21：三次二十毫秒在 Windows 上不够——杀毒/索引器会短暂占住文件。
  // 改成十次、间隔 20→200 毫秒（合计约一秒），跟 store-js 那边一个规格。
  for (let k = 0; k < 10; k++) {
    try {
      if (!existsSync(lockPath)) { _myLockTok.delete(lockPath); return true }
      // 认一下这把锁是不是自己立的：不是就别拆。
      let _mine = true
      try {
        const _lk = JSON.parse(readFileSync(lockPath, 'utf8').replace(/^\uFEFF/, ''))
        const _tok = _myLockTok.get(lockPath)
        if (_lk && Number(_lk.pid) && Number(_lk.pid) !== process.pid) _mine = false
        else if (_lk && _lk.tok) {
          // 2026-12-05：本进程里写库是借了 lock.js 的锁（__C2_LOCKED__）进来的，
          // _myLockTok 里没有这把锁的 token——原来只在 `_tok` 存在时才比，于是当成自己的删了。
          // 锁一提前消失，另一个进程就能进来把这次写盖掉。没 token 或对不上就不是我的。
          if (!_tok || String(_lk.tok) !== String(_tok)) _mine = false
        }
      } catch { /* 读不出来就不拦，跟原来的行为一致 */ }
      if (!_mine) {
        _myLockTok.delete(lockPath)
        try { audit('write-lock-not-mine', { sea }) } catch {}
        return false
      }
      unlinkSync(lockPath)
      _myLockTok.delete(lockPath)
      globalThis.__C2_WRITING__ = Math.max(0, Number(globalThis.__C2_WRITING__ || 0) - 1)
      // 2026-11-21：诊断用——每次放锁成功也记一行，跟「锁过期」对齐就能看出是谁留的。
      try { audit('write-lock-released', { sea }) } catch {}
      return true
    } catch (e) {
      if (k === 9) {
        try { audit('write-lock-release-failed', { sea, err: String((e && e.code) || e) }) } catch {}
        return false
      }
      blockSleep(20 + k * 20)
    }
  }
  return true
}

export function writeSea(sea, data, opt = {}) {
  // 合并开关：打开时写走 store-js（它自带锁、拒缩水、镜像）。
  // 默认关；打开只为「量差距」，不是给人用的。
  if (_USE_STORE_JS) {
    const S = _newStore()
    if (S) {
      try {
        return S.writeSea(sea, data, opt && opt.lock, opt)
      } catch (e) {
        return { ok: false, err: String((e && e.message) || e) }
      }
    }
  }
  // 2026-11-20：Windows 里 Main 和 main 是同一个目录，写进去会互相覆盖。
  // 同级目录里只要有只差大小写的名字，就不许写——宁可报错，也别悄悄并库。
  try {
    const _sid = String(sea || '').trim()
    const _clash = readdirSync(SEAS_DIR).find((n) => n.toLowerCase() === _sid.toLowerCase())
    if (_clash && _clash !== _sid) throw new Error('海名跟已有的只差大小写：' + _clash)
  } catch (e) {
    if (String((e && e.message) || '').indexOf('只差大小写') >= 0) throw e
  }
  stampVersion(data)
  // 写入查重：只查还没查过的点，挂标记不删不合并（2026-11-18 夜）
  try {
    if (!opt.noDup && data && Array.isArray(data.points)) flagDuplicates(data.points, 0.8, { max: 300 })
  } catch {}
  let p = ''
  try { p = seaPath(sea) } catch {
    try { audit('write-sea-badname', { sea: String(sea).slice(0, 40) }) } catch {}
    return false
  }
  // 2026-11-20：镜像原来排在抢锁和缩水闸之前——写被拒了，镜像照样按这份没落盘的数据重排，
  // 两份就不一样了。挪到 rename 成功之后（跟 store-js 那边对齐）。
  const tmp = p + '.tmp'
  // 尽力而为的写锁：不阻塞、不死等。拿到就独写；拿不到最多等 3 秒
  // （一次写入＝备份＋临时文件＋fsync＋rename，实测十几毫秒，3 秒是两个数量级余量），
  // 还是拿不到就照写并记一笔审计——宁可留痕，也不能让用户等着。2026-11-15 从 0.8 秒调到 3 秒。
  // 2026-11-14 夜审计说"这份 writeSea 没有锁"，这是最小代价的补法：
  // 真正串行化需要把两条写库实现合并，那件事留白天做。
  const lockPath = join(dirname(p), 'data.json.lock')
  let held = false
  _startJanitor()
  _writing++
  // 调用方已经持锁（mutateSea）就别再抢一次：同一把锁重入必然等到超时，
  // 然后「照写」把别人的写吞掉——2026-11-18 压测从两百掉到一百八十四就是这么来的。
  try {
    if (opt.noLock) throw { code: 'SKIP_LOCK' }
    mkdirSync(dirname(p), { recursive: true })
    // 2026-11-21 二十点一刻：本进程已用另一套锁（lock.js）拿着这一把，就当已持有。
    if (globalThis.__C2_LOCKED__ && globalThis.__C2_LOCKED__.has(lockPath)) { held = true; _heldLocks.add(lockPath) }
    // 2026-12-31（T-P2-01）：等待预算与 store-js 收成一处（lib/lock-params.js）：
    // 默认 8 秒，C2_LOCK_WAIT_MS 可覆盖；8 并发 × 5 笔 10k 写不再因为 3 秒不够而显式拒写。
    // 超时仍按原语义拒写并返回 false，绝不硬写/静默丢。
    const _waitIters = Math.max(1, Math.ceil(lockWaitMs() / 50))
        for (let i = 0; i < _waitIters && !held; i++) {
      try {
        // 跟 store-js.js 用同一套手法：先写唯一临时文件，再硬链接到锁名。
        // 直接用 'wx' 写内容有一个瞬间文件是空的，另一条路的过期判定会把空文件当"过期锁"删掉，
        // 于是两个进程同时持锁——2026-11-12 那边压测就栽在这。今晚把这条也对齐。
        const lk = join(dirname(p), `.lock-${process.pid}-${Date.now()}-${i}`)
        const _tok = process.pid + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8)
        writeFileSync(lk, JSON.stringify({ at: Date.now(), pid: process.pid, tok: _tok }), 'utf8')
        try { linkSync(lk, lockPath); globalThis.__C2_WRITING__ = Number(globalThis.__C2_WRITING__ || 0) + 1 } finally { try { unlinkSync(lk) } catch {} }
        held = true
        _heldLocks.add(lockPath)
        _myLockTok.set(lockPath, _tok)
      } catch (e) {
        // 锁太老（>60 秒）就当是上次进程崩了留下的，清掉重试一次
        try {
          if (Date.now() - statSync(lockPath).mtimeMs > 60000) {
            unlinkSync(lockPath)
            continue
          }
        } catch {}
        // 锁的主人已经不在（进程崩了）：立刻清掉重试，别让每一次写入都白等 3 秒。
        // 判据是锁文件里的 pid 还活着没有；读到坏内容就当它在，别乱动。
        try {
          const _h = JSON.parse(readFileSync(lockPath, 'utf8').replace(/^\uFEFF/, ''))
          const _pid = Number(_h && _h.pid) || 0
          let _alive = true
          if (_pid > 0) {
            try { process.kill(_pid, 0) } catch (e2) { if (e2 && e2.code === 'ESRCH') _alive = false }
          }
          if (_pid > 0 && !_alive) {
            try { audit('write-lock-holder-dead', { sea, pid: _pid }) } catch {}
            unlinkSync(lockPath)
            continue
          }
          // 2026-11-19：锁是自己上次留下的（同 pid），当残留清掉。
          // 以前这里"照写"把这条遮住了；现在没锁就不写，所以得先把自锁收干净，
          // 否则一次中途失败会让这个进程后面所有的写都写不进去。
          if (_pid === process.pid) {
            // 2026-11-21：只记 sea 分不清「刚写的没放」和「上次崩留下的陈锁」。
            // 补上锁里的 pid 和这把锁放了多久：年龄大于几秒就是陈锁，几十毫秒就是当场没放。
            let _age = -1
            try { _age = Date.now() - statSync(lockPath).mtimeMs } catch {}
            // 2026-11-21 十五点五十六：重启后第一条锁过期，锁龄只有 13 毫秒、pid 就是自己。
            // 不是崩留下的——是同一进程里一层写还没撒手、另一层又来抢，把自己的锁当成了残锁。
            // 手里还攥着就绝不拆：让它排队，等不到就认输，不插队。
            // 2026-11-21 十六点十：只看登记表不够——另一层（store-js）抢锁时不往这张表里登记，
            // 于是同一秒里它立的锁，这边照样当残锁拆。改成看锁龄：两秒以内一律当「有人正在写」，
            // 排队等；两秒以上才当陈锁清掉（崩掉的锁不会只放十几毫秒）。
            // 2026-11-21 十八点五五：十八点十七分那两次过期，age 分别是 2008 和 2029 毫秒——
            // 刚好被我那条「两秒」卡在门外。那不是残锁，是另一个进程正在慢写（备份/大批量）。
            // 改成：锁里那个进程还活着、且没超过 TTL（60 秒），就一直排队等；只有死了或超 TTL 才算残锁。
            let _alive = false
            try { if (_pid) { process.kill(_pid, 0); _alive = true } } catch (e) { _alive = !(e && e.code === 'ESRCH') }
            // 自己名下、又没登记在案：多半是这台进程里上一次写没收尾的残锁，两秒后照旧收。
            // 别的进程还活着：等到 TTL（60 秒）之前都不抢，哪怕它写得慢（备份那类能写好几秒）。
            const _own = _pid && _pid === process.pid
            // 2026-11-21 十九点五二：重启后 22 秒又漏一次，age=2010ms、pid 是咱自己、还活着。
            // 说明「自己名下、没登记」这条分支还是会拆自己——因为同进程里另一层正拿着锁。
            // 补一条：只要本进程里有任何一层在写（__C2_WRITING__ > 0），就不许按年龄拆，等 TTL。
            const _sibling = Number(globalThis.__C2_WRITING__ || 0) > 0
            // 2026-11-21 二十点整：两次重启都在二十秒内又拆一次自己——查到最后是 lib/lock.js 那条路也在拿同一把锁，
            // 可它不认这边的标记。别再猜「自己名下就能收」了：只要锁里那个进程还活着、且没超 TTL，就一律排队等。
            // 真残锁（进程死了）照旧清。等待预算默认三秒，等不到就老实报忙。
            if (_heldLocks.has(lockPath) || _age < 2000 || (_sibling && _age < 60000) || (!_own && _alive && _age < 60000)) {
              try { audit('write-lock-reentrant-wait', { sea, ageMs: Math.round(_age) }) } catch {}
              blockSleep(50)
              continue
            }
            try { audit('write-lock-self-stale', { sea, pid: _pid, ageMs: Math.round(_age), holderAlive: !!_alive }) } catch {}
            _releaseWriteLock(lockPath, sea)
            continue
          }
        } catch {}
        // 2026-11-21 十九点五五：最多只等三秒（60×50ms）不够——慢写三秒的实测里
        // 这一笔等到了 3083 毫秒，刚好撞在收尾上，直接认输没写进去。
        // 改成等满一个 TTL（60 秒）：60×50 不够就 1200 次，撞上就记超时。
        if (i === _waitIters - 1) { try { audit('write-lock-timeout', { sea }) } catch {} }
        if (i < _waitIters - 1) {
          blockSleep(50)
        }
      }
    }
  } catch (e0) { if (!e0 || e0.code !== 'SKIP_LOCK') { try { audit('write-lock-err', { sea }) } catch {} } }

  // 2026-11-19：拿不到锁就不许写。原来这里写着"照写并记一笔审计"——
  // 故障注入一验：锁被别人攥着，它照样把库写了，条数多一条。
  // 并发丢条就是从这儿来的。现在没锁直接认输，交调用方处理。
  if (!held && !opt.noLock) {
    try { audit('write-sea-lock-refused', { sea }) } catch {}
    _writing--
    return false
  }

  // 2026-11-20：缩水拦截原来在抢锁之前读旧库，读与写之间有缝，两路同时写时会算错。
  // 锁已经攥在手里，这里用锁内的新鲜读数再判一次。
  //
  // 2026-12-31（T-P2-01）：普通写不再为了这道闸把 50k 整库重解析一遍（实测 ~110–230ms）。
  // 只有「拿不准前值」或「真疑似缩水」时才读盘解析：
  //   - 调用方持锁读库后传了 prevCount（write-js），或 meta.json 的 count 不比 data.json 旧 → 信它；
  //   - 已知前值明显够多、这次没少到一半 → 直接放行（不解析）；
  //   - 疑似缩水（前值 ≥20 且 nowN*2 < prevN）→ 读盘取准数再判，真缩水照旧拒写；
  //   - 小写入（nowN ≤ 2）→ 照旧解析，保住「坏库写 1 条就覆盖」那道保护。
  try {
    const _nowN2 = Array.isArray(data && data.points) ? data.points.length : 0
    if (!(opt && (opt.restore || opt.allowShrink)) && existsSync(p)) {
      let _prevN2 = -1
      let _known = false
      if (_nowN2 > 2) {
        _prevN2 = knownSeaCount(sea, p, opt)
        _known = _prevN2 >= 0
      }
      // 拿不准前值、小写入、或已知前值达到缩水线 → 读盘解析确认（旧行为）
      if (!_known || (_prevN2 >= 20 && _nowN2 * 2 < _prevN2)) {
        try {
          const _prev2 = JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, ''))
          _prevN2 = Array.isArray(_prev2 && _prev2.points) ? _prev2.points.length : 0
          _known = true
        } catch { _known = false }
      }
      if (_known && _prevN2 >= 20 && _nowN2 * 2 < _prevN2) {
        try { audit('write-sea-shrink-blocked-locked', { sea, prevN: _prevN2, nowN: _nowN2 }) } catch {}
        if (held) _releaseWriteLock(lockPath, sea)
        return false
      }
    }
  } catch {}

  // 写之前先留一份：这份 writeSea 没有锁，调用方也不一定记得备份。
  // 有了这一手，最坏情况也只是丢最后几分钟，不是丢整个库。（2026-11-14 审计后补）
  // 2026-11-21：备份失败原来一声不响，接着照写——「写前先留一份」这句保证
  // 就等于没有。实测把备份目录的位置占成一个文件，备份没成、旧的照样被盖掉、审计零条。
  // 这里只留一条审计，不拦写：这台机器上备份目录坏掉时，拦下来等于连新记忆都存不进去。
  let _bk = null
  // C8（H140）：搜索强化路径默认每轮都写整库——允许调用方传 backup:false 把备份交给节流器，避免每次搜索备一份。
  if (opt && opt.backup === false) { _bk = { ok: true, skipped: true } }
  else { try { _bk = backupSea(sea) } catch (e) { _bk = { ok: false, err: String((e && e.message) || e) } } }
  if (_bk && _bk.ok === false) {
    try { audit('backup-before-write-failed', { sea, err: String(_bk.err || '没备成').slice(0, 120) }) } catch {}
  }
  try {
    // 目录不存在就自己建。之前不建，写失败还静默返回 false——
    // 五套新识海第一次全挂在这，查了半天。
    mkdirSync(dirname(p), { recursive: true })
    // 真刷盘：writeFileSync 只保证数据进了系统缓存，断电/强杀时 rename 之后
    // 盘上可能是半截 JSON。这条主路之前没有 fsync（另一份实现才有）。（2026-11-14）
    // 2026-12-31（T-P2-01 挤压）：先试增量拼装（逐卡 Buffer 缓存，字节与 JSON.stringify(data) 完全相同）；
    // 拼不出来（含 toJSON/非普通对象/超上限/C2_WRITE_INCR=0）就回退原来的整库 JSON.stringify。
    // 写盘仍是同一个 tmp → write → fsync → close → rename，没有软状态、不跳过落盘。
    const _ser = serializeSeaWrite(sea, data)
    let _written = -1
    const fd = openSync(tmp, 'w')
    try {
      _written = writeSync(fd, _ser ? _ser.buf : JSON.stringify(data))
      try { fsyncSync(fd) } catch { /* 少数文件系统不支持，不能因此写不进去 */ }
    } finally {
      closeSync(fd)
    }
    renameRetry(tmp, p)   // Windows 上目标被占用会 EPERM，等几十毫秒重试
    // 落盘了：写透缓存（持锁内 stat 核对，别让搜索读到写之前的旧对象，也别让下一问重解析 40MB）。
    // 如果 stat 对不上刚写的字节数（例如外面有人同时动过），退回删除缓存，下次读重解析。
    try {
      const _st = statSync(p)
      if (_st && _st.size === _written) rememberSeaCache(sea, data, { mtimeMs: _st.mtimeMs, size: _st.size }, _ser ? { cacheSafe: _ser.cacheSafe } : undefined)
      else _seaCache.delete(sea)
    } catch { try { _seaCache.delete(sea) } catch {} }
    // 2026-12-04 审计：另一份 writeSea（store-js）写完会更新 meta.json 的 count/mtime，这一份不更。
    // 于是 meta 常年比库旧，列识海那支只能退回「每片海解析整份 data.json」——23 片海 91ms，
    // 而且谁也不知道哪个数才是准的。补上，两条写路对同一份东西的交代要一样。
    try {
      const metaPath = join(dirname(p), 'meta.json')
      let meta = {}
      if (existsSync(metaPath)) {
        try { meta = JSON.parse(readFileSync(metaPath, 'utf8').replace(/^\uFEFF/, '')) || {} } catch { meta = {} }
      }
      meta.count = Array.isArray(data && data.points) ? data.points.length : 0
      const _d = new Date()
      const _p2 = (n) => String(n).padStart(2, '0')
      meta.mtime = _d.getFullYear() + '-' + _p2(_d.getMonth() + 1) + '-' + _p2(_d.getDate())
        + ' ' + _p2(_d.getHours()) + ':' + _p2(_d.getMinutes())
      writeFileSync(metaPath, JSON.stringify(meta, null, 2), 'utf8')
    } catch {}
    if (held) _releaseWriteLock(lockPath, sea)
    mirrorSoon(sea, data)
    return true
  } catch (e) {
    try { audit('write-sea-fail', { sea, err: String((e && e.message) || e).slice(0, 80) }) } catch {}
    // 2026-11-21 下午：写失败这条路原来不走放锁——锁留在盘上，TTL 六十秒，
    // 接着每一次写都得等到过期、或者干脆被拒（write-sea-lock-refused），
    // 表现就是「插件像死了，重启一下又好了」。审计里那一串 write-lock-self-stale
    // 每四分钟一条，就是这笔账。失败也必须放锁。
    if (held) _releaseWriteLock(lockPath, sea)
  } finally { _writing-- }
}

/** 备份一份。保留 30 天，超期的自动删 */
/**
 * 事务式改写：锁住 → 读最新 → 改 → 写 → 解锁。
 *
 * 为什么要有：writeSea 只锁「写」那一下，两个进程各自 readSea 再 writeSea，
 * 中间读到的都是旧快照，后写的会把先写的吞掉（2026-11-18 四进程压测实测丢 3/4）。
 * 要做跨进程安全，必须把「读—改—写」整段放进同一把锁。
 * fn 收到当前数据，返回新数据；返回 null 表示不改。
 */
export function mutateSea(sea, fn) {
  let p = ''
  try { p = seaPath(sea) } catch {
    try { audit('mutate-sea-badname', { sea: String(sea).slice(0, 40) }) } catch {}
    return null
  }
  const dir = dirname(p)
  const lp = join(dir, 'data.json.lock')
  mkdirSync(dir, { recursive: true })
  let held = false
  for (let i = 0; i < 600 && !held; i++) {
    try {
      const lk = join(dir, `.lock-${process.pid}-${Date.now()}-${i}`)
      // 2026-12-04 审计：mutateSea 立的锁原来不带 tok——放锁时只按 pid 判归属，
      // 同一进程里另一层（几百毫秒后）立的同名锁就可能被这一层拆掉。跟另一个入口对齐。
      const _tok = process.pid + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8)
      writeFileSync(lk, JSON.stringify({ at: Date.now(), pid: process.pid, tok: _tok }), 'utf8')
      try { linkSync(lk, lp) } finally { try { unlinkSync(lk) } catch {} }
      held = true
      _heldLocks.add(lp)
      _myLockTok.set(lp, _tok)
      try { globalThis.__C2_WRITING__ = Number(globalThis.__C2_WRITING__ || 0) + 1 } catch {}
    } catch {
      try {
        if (Date.now() - statSync(lp).mtimeMs > 60000) { unlinkSync(lp); continue }
      } catch {}
      blockSleep(20)
    }
  }
  if (!held) {
    try { audit('mutate-lock-timeout', { sea }) } catch {}
    return false
  }
  try {
    // 2026-11-20：readSea 读不动的（版本比本进程新、JSON 坏了）不能当「空库」——
    // 当空库再写回去，等于把人家整个库抹了。文件在、读不出来，就认输。
    const _exists = existsSync(p)
    const _cur = readSea(sea)
    if (!_cur && _exists) {
      try { audit('mutate-sea-unreadable-refused', { sea }) } catch {}
      return false
    }
    const cur = _cur || { version: 3, points: [], edges: [] }
    const next = fn(cur)
    if (!next) return false
    return writeSea(sea, next, { noLock: true })
  } finally {
    // 2026-11-21：mutateSea 原来放锁也是一声不吭、还不重试——同 writeSea 那个坑。
    if (held) _releaseWriteLock(lp, sea)
  }
}
export function backupSea(sea) {
  // 2026-12-05：收口默认照旧，但留一个总开关——`C2_BACKUP_PRUNE=0` 就一份都不删。
  // 今晚他的历史快照被新规则清掉 12 GB（没人点头），先把「能关」这条补上，默认行为不动。
  const _pruneOn = String(process.env.C2_BACKUP_PRUNE || '1') !== '0'
  let _pr = null
  try {
    const src = join(SEAS_DIR, sea, 'data.json')
    if (!existsSync(src)) return
    const dir = join(BACKUP_DIR, sea)
    mkdirSync(dir, { recursive: true })
    const d = new Date()
    const pad = (n) => String(n).padStart(2, '0')
    const name =
      d.getFullYear() +
      pad(d.getMonth() + 1) +
      pad(d.getDate()) +
      '-' +
      pad(d.getHours()) +
      pad(d.getMinutes()) +
      pad(d.getSeconds()) +
      '.json'
    // 2026-11-20：跟另一份实现同一个坑——文件名精确到秒，同一秒里备两次，后一份盖前一份。
    // 连着改两下，要回滚的那一步正好没了。撞名就加序号。
    let dst = join(dir, name)
    for (let i = 2; existsSync(dst) && i < 100; i++) {
      dst = join(dir, name.replace(/\.json$/, '-' + i + '.json'))
    }
    copyFileSync(src, dst)
    // 向量与账本一起备：回滚时光还原记忆本体，向量对不上还得重建一遍（2026-11-18 夜）
    try {
      // 2026-12-04：撞名加后缀时，向量也要跟着那个后缀走——原来用不带后缀的 name 拼向量名，
      // 同一秒的第 2 份备份会把第 1 份的向量盖掉。用真正落盘的文件名。
      const base = dst.split(/[\\/]/).pop().replace(/\.json$/, '')
      const seaDir = join(SEAS_DIR, sea)
      for (const [suffix, tag] of [['vectors.json', '.vectors.json'], ['vectors.bin', '.vectors.bin'], ['vectors.idx.json', '.vectors.idx.json']]) {
        const p = join(seaDir, suffix)
        if (!existsSync(p)) continue
        // 2026-12-05：`vectors.bin` 是**可重建的缓存**，他那份旧模型缓存 256 MB，
        // 每次备份都整份拷 → 备份目录 13 GB 里 7.9 GB 是这玩意儿。超大的一律不拷。
        try {
          const _max = Number(process.env.C2_BACKUP_VEC_MAX || 64 * 1048576)
          if (statSync(p).size > _max) continue
        } catch {}
        // 2026-11-21：向量复制失败原来一声不响——备份里只有记忆没有向量，
        // 回滚时光把记忆放回去、向量对不上还得重建。失败要说。
        try { copyFileSync(p, join(dir, base + tag)) } catch (e) {
          try { audit('backup-vectors-copy-failed', { sea, file: suffix, err: String((e && e.code) || e).slice(0, 60) }) } catch {}
        }
      }
    } catch {}
    // 备份收口（2026-12-31 · T-P2-01 / R-P2-02）：
    //   · 份数/天数：最新 1 份 + 近 keepDays 天每天头份 + 最后 keepRecent 份；
    //   · 字节上限：默认 4,000,000,000 B/海（C2_BACKUP_MAX_BYTES 可调；0=关），按整组从最旧回删，
    //     最新一份永不删；副档（vectors.*）与主备份同生共死；
    //   · 真的超了（最新一份自己就 >上限）→ 审计 backup-over-cap，别假装达标；
    //   · C2_BACKUP_PRUNE=0 时一份都不删（保留 12-05 那个总开关）。
    // 原来按 mtime 的 30 天清扫已删：备份是 copyFileSync 出来的，mtime 永远是「刚拷的」，
    // 那条清扫从来没删过任何一份；年龄一律看文件名里的时间戳。
    try {
      if (!_pruneOn) throw 0
      _pr = pruneBackupDir(dir)
      if (_pr.removedFiles) {
        try { audit('backup-pruned', { sea, removed: _pr.removedFiles, kept: _pr.keptGroups, bytes: _pr.afterBytes, maxBytes: _pr.maxBytes }) } catch {}
      }
      if (_pr.overCap) {
        try { audit('backup-over-cap', { sea, bytes: _pr.afterBytes, maxBytes: _pr.maxBytes, latest: _pr.latest }) } catch {}
      }
    } catch {}
  } catch (e) {
    // 2026-11-21：备份失败原来只写一句注释就吞掉，调用方根本不知道
    // 「写前先留一份」这条保证已经失效。改成把失败交回去，让人能看见。
    return { ok: false, err: String((e && e.message) || e).slice(0, 120) }
  }
  return { ok: true, ...(_pr ? { prune: _pr } : {}) }
}

/** 读 meta。没有就 null */
export function readMeta(sea) {
  try {
    const p = join(SEAS_DIR, sea, 'meta.json')
    if (!existsSync(p)) return null
    return JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, ''))
  } catch {
    return null
  }
}

/** 写 meta */
export function writeMeta(sea, meta) {
  try {
    writeFileSync(join(SEAS_DIR, sea, 'meta.json'), JSON.stringify(meta, null, 2), 'utf8')
    return true
  } catch {
    return false
  }
}

/**
 * 识海不存在就建一个。
 * 子智能体实测：写一个没建过的识海，工具直接拒，还留下一个空目录壳。
 * 她本来就该能自己开新的——第一次往里写就是那个意思。
 */
export function ensureSea(id, name) {
  const sid = String(id || '').trim() || 'main'
  // 2026-11-20：这条口原来不验名字——传个带 ../ 的进来，目录就建到数据目录外面去了。
  // 别处都有这道闸，就这儿漏了。名字不合法就明说没建，别硬拼路径。
  if (!isSeaName(sid) || typeof sid !== 'string') {
    try { audit('ensure-sea-badname', { id: String(id).slice(0, 40) }) } catch {}
    return false
  }
  const dir = join(SEAS_DIR, sid)
  const file = join(dir, 'data.json')
  if (existsSync(file)) return false
  // 2026-11-20：Windows 上 Main 和 main 是同一个目录——建海前先看有没有只差大小写的同名海，
  // 有就直接报错，别悄悄并进别人的库。
  try {
    const _sibs = readdirSync(SEAS_DIR)
    const _clash = _sibs.find((n) => n.toLowerCase() === sid.toLowerCase())
    if (_clash && _clash !== sid) throw new Error('海名跟已有的只差大小写：' + _clash)
  } catch (e) {
    if (String(e && e.message || '').indexOf('只差大小写') >= 0) throw e
  }
  mkdirSync(dir, { recursive: true })
  const empty = {
    version: 1,
    points: [],
    edges: [],
    stats: { points: 0, edges: 0, kinds: { fact: 0, taboo: 0, feeling: 0 } },
    generatedAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
  }
  writeFileSync(file, JSON.stringify(empty), 'utf8')
  // 2026-11-21：新建海之后写「海名」失败原来一声不响——面板上那个海只剩编号，
  // 人以为名字没生效。注意 writeMeta 自己不抛，失败是「返回 false」。
  try {
    if (writeMeta(sid, { name: String(name || sid), createdAt: Date.now() }) !== true) {
      try { audit('sea-meta-write-failed', { sea: sid, why: 'writeMeta 返回 false' }) } catch {}
    }
  } catch (e) {
    try { audit('sea-meta-write-failed', { sea: sid, err: String((e && e.code) || e).slice(0, 60) }) } catch {}
  }
  return true
}
