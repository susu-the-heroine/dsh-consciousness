/**
 * 可回放证据链 trace（T-P2-03 / C19）
 * ===================================
 * 一句话：**一轮 = 一条 trace；turnId 就是 traceId**，六账各挂 `tr`，按 trace 能回放。
 *
 * 开关（C2_TRACE，默认 off）：
 *   off    零改动：不建上下文、不写 trace、不改任何账本/工具返回。
 *   shadow 只追加 `<root>/seas/<sea>/ops/trace/<day>.jsonl`；**不改** audit/search/pick/inject/turn/write-ops/
 *          conservation 原有行的字段与内容，也不改注入；六账按各自已有键（logId/opId/id/at+hash/turnId）
 *          与 trace span 的 `ref` 对齐。
 *   on     额外把 `tr` 写进六账行 + 工具返回（memory_search 的 traceId）；注入内容仍不变。
 *
 * trace 行（append-only，带哈希链）：
 *   { v, tr, sea, sp, t, d, _seq, _prev, _hash }
 *   - `_hash = sha256(stable({...row 去 _hash}))`，`_prev` 是上一行 `_hash`（文件内一条链）。
 *   - 每条 trace 累计字节 ≤ 8KB；超了先写一条 `trace.cap` 标记再丢后续 span（不静默：标记里带 dropped）。
 *   - 任何字符串字段 >40 字一律截到 40（哈希/时间/海名/tr 例外）；不落正文、不落查询原文、
 *     不落标题；正文类一律只落 hash/长度/id。
 *   - 尾行半截（kill-9）可恢复：读时记 `badTail`，写前截到最后完整换行。
 *
 * span 种类与挂链键（`ref` 就是「回放时去哪儿找原始账」）：
 *   turn.open / turn.close  → ops/turns（turnId = tr）
 *   search                  → consciousness-search-log.jsonl（id = logId）
 *   inject                  → ops/shadow-inject.jsonl（at + hash）
 *   write                   → state/write-ops/<sea>.jsonl（opId）
 *   cons                    → ledger/conservation.jsonl（id）
 *   audit                   → consciousness-audit.log（on: tr；shadow: k+t）
 *   trace.open              → 无 turn 的工具/后台 trace（找不到 turn 不算断链）
 *
 * 为什么 turnId 要等于 traceId：
 *   `recordTurnOpen` 在注入最开头（activeSeaFor 解析海时）先领一个 trace id；开轮时复用它当 turnId。
 *   这样注入阶段先落下的 audit（inject/answer-v2-shadow/…）和 shadow-inject 都落在同一条 trace 上，
 *   不会一轮拆成两条 trace。只有 off 时才继续走原来的 newTurnId。
 *
 * 回放边界（不猜）：
 *   - 只认 trace + 原始账 + data.json 的 dataHash（≤512KB 算内容 sha16；更大的只记 stat 版本）。
 *   - 数据已变且没给冻结快照 → `status:'not-replayable', reason:'data-changed'`，不硬说能回放。
 *   - 原始账行被 TTL/轮转删掉 → `not-replayable: *-missing`，不猜。
 *   - trace 链被改/删 → `status:'broken'`，problem 指出第几行。
 *
 * 并发边界：同进程单写者（与 audit-chain 一样用 sync append + 进程内尾缓存）；跨进程同时写同一海
 *   trace 时，后写者可能 `_prev` 接不上——本轮 T-P2-03 不承诺跨进程并发写 trace（要跨进程需停写窗口/
 *   文件锁，见文档「不做」）。读端（verify/replay/join）永远以文件为准。
 */
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, statSync, truncateSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { resolveRoot, isSafeSeaName } from './fusion-root.js'
import { HOME } from './paths.js'

export const TRACE_VERSION = 1
export const TRACE_MODES = Object.freeze(['off', 'shadow', 'on'])
export const MAX_TRACE_BYTES = 8192
export const MAX_BODY_CHARS = 40
export const MAX_LINE_BYTES = 2048
/** 给 trace.cap 标记预留的空间：正常 span 用到 8192-400 就收手，保证被截时能留下说明行。 */
const CAP_MARKER_RESERVE = 400
/** 这些账本键在 trace 里是对齐键；其余字符串一律压到 ≤40 字。 */
export const LEDGER_KEYS = Object.freeze(['audit', 'search', 'turns', 'shadow-inject', 'write-ops', 'conservation'])
export const HINT_TTL_MS = 10 * 60_000

const sha256 = (s) => createHash('sha256').update(String(s || '')).digest('hex')
const sha16 = (s) => sha256(s).slice(0, 16)
const safeSea = (v) => {
  const s = String(v == null || v === '' ? 'main' : v)
  return isSafeSeaName(s) ? s : 'main'
}
const rootOf = (root) => resolve(String(root || resolveRoot()))

/** C2_TRACE=off|shadow|on；默认 off。老的 C2_TRACE=1 调试打印口径不当作 trace（仍由各处 === '1' 处理）。 */
export function traceMode(env = process.env) {
  const raw = String(env && env.C2_TRACE != null ? env.C2_TRACE : '').trim().toLowerCase()
  return raw === 'on' ? 'on' : raw === 'shadow' ? 'shadow' : 'off'
}
export function traceOn(env = process.env) { return traceMode(env) === 'on' }
export function traceEnabled(env = process.env) { return traceMode(env) !== 'off' }

export function localDay(t = Date.now()) {
  const d = t instanceof Date ? t : new Date(t)
  const z = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`
}

/** 与 fusion-turn 的 newTurnId 同格式；trace.js 不 import fusion-turn，避免循环。 */
export function newTraceId(now = new Date()) {
  const d = now instanceof Date ? now : new Date(now)
  const z = (n) => String(n).padStart(2, '0')
  const rnd = Math.random().toString(36).slice(2, 6)
  return `${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}-${rnd}`
}

const h = (s) => createHash('sha256').update(String(s || '')).digest('hex')
const hashOf = (s) => h(s).slice(0, 16)
function stable(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v)
  if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']'
  const keys = Object.keys(v).sort()
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}'
}

/* ============================================================
 * 一、当前 trace 上下文（进程内）
 * ============================================================ */

const _active = { tr: '', sid: '', root: '', sea: 'main', opened: false, at: 0, dh: '' }
const _pending = new Map() // sid -> { tr, sid, root, sea, at }

function setActive(rec) {
  _active.tr = String(rec.tr || '')
  _active.sid = String(rec.sid || '')
  _active.root = String(rec.root || '')
  _active.sea = safeSea(rec.sea)
  _active.opened = !!rec.opened
  _active.at = Number(rec.at) || Date.now()
  _active.dh = String(rec.dh || '')
}
function snapshotActive() {
  return { tr: _active.tr, sid: _active.sid, root: _active.root, sea: _active.sea, opened: _active.opened, at: _active.at, dh: _active.dh }
}

/** 当前 trace（只读快照；没有就是 tr:''）。 */
export function activeTrace() { return snapshotActive() }
export function traceCurrentId() { return _active.tr || '' }
export function traceCurrentRoot() { return _active.root || '' }

/** 测试/CLI 显式设上下文；正常路径不调。 */
export function setActiveTrace({ tr = '', sid = '', root = '', sea = 'main', opened = false, at = Date.now(), dh = '' } = {}) {
  setActive({ tr, sid, root, sea, opened, at, dh })
  return snapshotActive()
}
export function resetTraceContext() {
  _pending.clear()
  setActive({ tr: '', sid: '', root: '', sea: 'main', opened: false, at: 0, dh: '' })
}

/**
 * 注入开头（activeSeaFor 解析完海）先领 trace id：同一个 sid、同一轮内多次调会复用；
 * 开轮（recordTurnOpen）会 consume 它当 turnId；还没开轮的审计/注入账都挂在它下面。
 * off 时零动作返回 ''。
 */
export function traceHintForSid(sid, { root = '', sea = 'main' } = {}) {
  try {
    if (!traceEnabled()) return ''
    const s = String(sid || '').trim()
    if (!s) return ''
    const now = Date.now()
    const r = root ? rootOf(root) : ''
    const se = safeSea(sea)
    const p = _pending.get(s)
    if (p && now - p.at < HINT_TTL_MS && (!r || !p.root || p.root === r)) {
      setActive({ ...p, root: r || p.root || _active.root || '', sea: se })
      return p.tr
    }
    // 同一轮已经开过（开轮后再一次注入/工具步），复用已开的 trace。
    if (_active.tr && _active.sid === s && _active.opened && now - _active.at < HINT_TTL_MS && (!r || !_active.root || _active.root === r)) {
      return _active.tr
    }
    const rec = { tr: newTraceId(new Date(now)), sid: s, root: r, sea: se, at: now }
    _pending.set(s, rec)
    setActive({ ...rec, opened: false })
    return rec.tr
  } catch { return '' }
}

/**
 * 开轮时取 turnId：优先复用注入开头领的 hint；否则新建（保证 turnId=traceId）。
 * off 返回 ''，调用方继续走原 newTurnId。
 */
export function traceConsumeHint(sid, { root = '', sea = 'main' } = {}) {
  try {
    if (!traceEnabled()) return ''
    const s = String(sid || '').trim()
    const now = Date.now()
    const r = root ? rootOf(root) : ''
    const se = safeSea(sea)
    if (s) {
      const p = _pending.get(s)
      if (p && now - p.at < HINT_TTL_MS) {
        _pending.delete(s)
        setActive({ ...p, root: r || p.root || '', sea: se, opened: true, at: now })
        return p.tr
      }
      if (_active.tr && _active.sid === s && !_active.opened && now - _active.at < HINT_TTL_MS) {
        setActive({ ...snapshotActive(), root: r || _active.root || '', sea: se, opened: true, at: now })
        return _active.tr
      }
    }
    const tr = newTraceId(new Date(now))
    setActive({ tr, sid: s, root: r, sea: se, opened: true, at: now, dh: '' })
    return tr
  } catch { return '' }
}

/** 结束/清理当前 trace；只有 tr 或 sid 对上才清，避免关旧轮把新轮上下文清掉。 */
export function traceClear({ tr = '', sid = '' } = {}) {
  try {
    const s = String(sid || '')
    const t = String(tr || '')
    if (s && _pending.has(s)) {
      const p = _pending.get(s)
      if (!t || p.tr === t) _pending.delete(s)
    }
    const hit = (t && _active.tr === t) || (!t && s && _active.sid === s)
    if (hit) setActive({ tr: '', sid: '', root: '', sea: 'main', opened: false, at: 0, dh: '' })
  } catch {}
}

/**
 * 没有开轮上下文时（工具直调 / 后台写）拿一个可用 trace；已有同 root+sea 的新鲜上下文就复用。
 * 只在 trace 开启时调用；off 返回 null。
 */
export function traceEnsureActive({ root = '', sea = 'main', src = 'tool' } = {}) {
  try {
    if (!traceEnabled()) return null
    const r = root ? rootOf(root) : (_active.root || rootOf(''))
    const s = safeSea(sea)
    const now = Date.now()
    if (_active.tr && _active.root === r && _active.sea === s && now - _active.at < HINT_TTL_MS) return snapshotActive()
    const tr = newTraceId(new Date(now))
    const dh = dataIdentity(r, s)
    const rec = { tr, sid: '', root: r, sea: s, opened: false, at: now, dh }
    setActive(rec)
    appendSpan({ root: r, sea: s, tr, sp: 'trace.open', t: now, d: { src: String(src || 'tool'), dh } })
    return snapshotActive()
  } catch { return null }
}

/* ============================================================
 * 二、data 版本（回放：数据变了不猜）
 * ============================================================ */

export function dataPathFor(root, sea = 'main') {
  return join(rootOf(root), 'seas', safeSea(sea), 'data.json')
}

/** ≤512KB 算内容 sha16；更大的只记 stat 版本（避免每轮读 50k data.json 托慢检索）。 */
const _dataIdCache = new Map() // path -> { size, mtimeMs, id }
export function dataIdentity(root, sea = 'main') {
  try {
    const p = dataPathFor(root, sea)
    if (!existsSync(p)) return ''
    const st = statSync(p)
    const cur = _dataIdCache.get(p)
    if (cur && cur.size === st.size && cur.mtimeMs === st.mtimeMs) return cur.id
    const id = st.size <= 512 * 1024 ? 'sha:' + hashOf(readFileSync(p, 'utf8')) : 'stat:' + st.size + ':' + Math.round(st.mtimeMs)
    _dataIdCache.set(p, { size: st.size, mtimeMs: st.mtimeMs, id })
    return id
  } catch { return '' }
}

/* ============================================================
 * 三、trace 文件、哈希链、8KB 上限
 * ============================================================ */

export function traceDirFor(root, sea = 'main') {
  return join(rootOf(root), 'seas', safeSea(sea), 'ops', 'trace')
}
export function traceFileFor(root, sea = 'main', t = Date.now()) {
  return join(traceDirFor(root, sea), localDay(t) + '.jsonl')
}

const _fileState = new Map() // file -> { size, mtimeMs, seq, hash, bytes: Map<tr, bytes> }
const _capped = new Set()    // `${file}|${tr}`
const _dropped = new Map()   // `${file}|${tr}` -> n

function bytesOf(s) { return Buffer.byteLength(String(s), 'utf8') }

function clipStr(s, key = '') {
  const str = String(s == null ? '' : s)
  if (str.length <= MAX_BODY_CHARS) return str
  if (key === 'tr' || key === 'sea' || key === 'dh' || key === '_hash' || key === '_prev') return str.slice(0, 64)
  if (/^[0-9a-f]{8,64}$/i.test(str)) return str
  if (/^\d{4}-\d\d-\d\dT[\d:.+\-Z]+$/.test(str)) return str.slice(0, 32)
  return str.slice(0, MAX_BODY_CHARS)
}

/** 把 payload 压到「短、可序列化、无正文」：数组 ≤20、对象 ≤24 键、深度 ≤3、字符串 >40 截断。 */
export function scrubPayload(v, depth = 0, key = '') {
  try {
    if (v == null) return v
    if (typeof v === 'string') return clipStr(v, key)
    if (typeof v === 'number') {
      if (!Number.isFinite(v)) return null
      return Number.isInteger(v) ? v : Math.round(v * 1000) / 1000
    }
    if (typeof v === 'boolean') return v
    if (Array.isArray(v)) return v.slice(0, 20).map((x) => scrubPayload(x, depth + 1, key))
    if (typeof v === 'object') {
      if (depth >= 3) return '[obj]'
      const out = {}
      for (const [k, val] of Object.entries(v).slice(0, 24)) out[k] = scrubPayload(val, depth + 1, k)
      return out
    }
    return clipStr(String(v), key)
  } catch { return null }
}

function readFileRowsRaw(file) {
  try { return readFileSync(file, 'utf8') } catch { return null }
}

/** 尾行半截→截到最后完整换行（写前自动；也可手动 recoverTraceTail）。 */
export function recoverTraceTail(file) {
  try {
    if (!existsSync(file)) return { ok: true, removed: 0 }
    const st = statSync(file)
    if (!st.size) return { ok: true, removed: 0 }
    // 只读最后一字节：正常追加的 trace 文件一定以 \n 结尾，不用把整份文件读进来（10k 基准下 O(n²) 的坑）。
    let last = 0
    const fd0 = openSync(file, 'r')
    try { const b = Buffer.alloc(1); readSync(fd0, b, 0, 1, st.size - 1); last = b[0] } finally { closeSync(fd0) }
    if (last === 0x0a) return { ok: true, removed: 0 }
    // 末行半截：从尾往前按 8KB 块找最后一个完整换行，不整份读。
    let newLen = 0
    const CH = 8192
    let pos = st.size
    const fd = openSync(file, 'r')
    try {
      while (pos > 0) {
        const len = Math.min(CH, pos)
        const start = pos - len
        const buf = Buffer.alloc(len)
        readSync(fd, buf, 0, len, start)
        const idx = buf.lastIndexOf(0x0a)
        if (idx >= 0) { newLen = start + idx + 1; break }
        pos = start
      }
    } finally { closeSync(fd) }
    truncateSync(file, newLen)
    return { ok: true, removed: st.size - newLen, newSize: newLen }
  } catch (e) { return { ok: false, removed: 0, error: String((e && e.message) || e) } }
}

function updateStateFromFile(file) {
  let st
  try { const s = statSync(file); st = { size: s.size, mtimeMs: s.mtimeMs, seq: 0, hash: '', bytes: new Map(), endsNewline: true } } catch { st = { size: 0, mtimeMs: 0, seq: 0, hash: '', bytes: new Map(), endsNewline: true } }
  const raw = readFileRowsRaw(file)
  if (raw) {
    st.endsNewline = raw.length === 0 || raw.endsWith('\n')
    const parts = raw.split('\n')
    for (let i = 0; i < parts.length; i++) {
      const ln = parts[i]
      if (!ln.trim()) continue
      try {
        const rec = JSON.parse(ln)
        if (!rec || typeof rec !== 'object') continue
        const tr = String(rec.tr || '')
        if (tr) st.bytes.set(tr, (st.bytes.get(tr) || 0) + bytesOf(ln) + 1)
        if (Number.isFinite(Number(rec._seq))) st.seq = Number(rec._seq)
        if (rec._hash) st.hash = String(rec._hash)
      } catch { /* 半截尾行/坏行：不接链，写前 recoverTraceTail 会截掉 */ }
    }
  }
  _fileState.set(file, st)
  return st
}

function stateFor(file) {
  try {
    const s = statSync(file)
    const cur = _fileState.get(file)
    if (cur && cur.size === s.size && cur.mtimeMs === s.mtimeMs) return cur
  } catch {
    const cur = _fileState.get(file)
    if (cur && cur.size === 0) return cur
  }
  return updateStateFromFile(file)
}

function touchState(file, st) {
  try {
    const s = statSync(file)
    st.size = s.size
    st.mtimeMs = s.mtimeMs
  } catch {}
  _fileState.set(file, st)
}

/**
 * 追加一个 span。off 直接返回 {ok:false,mode:'off'}（零 IO）；
 * 返回 {ok, tr, sp, bytes, dropped?, capped?, file}。永不抛。
 */
export function appendSpan({ root = '', sea = 'main', tr = '', sp = 'span', t = Date.now(), d = {} } = {}) {
  try {
    if (!traceEnabled()) return { ok: false, mode: 'off' }
    const trv = String(tr || '').trim()
    if (!trv) return { ok: false, error: 'no-tr' }
    const r = root ? rootOf(root) : (_active.root || rootOf(''))
    const s = safeSea(sea)
    const tt = Number(t) || Date.now()
    const file = traceFileFor(r, s, tt)
    mkdirSync(dirname(file), { recursive: true })
    // 写前先修半截尾行，避免新行接在半行后面；正常追加的文件 endsNewline=true，直接跳过（不读盘）。
    let st = stateFor(file)
    if (st.endsNewline === false) {
      recoverTraceTail(file)
      _fileState.delete(file)
      st = stateFor(file)
    }
    const key = file + '|' + trv
    const cur = Number(st.bytes.get(trv) || 0)
    let dropped = Number(_dropped.get(key) || 0)
    const body = { v: TRACE_VERSION, tr: trv, sea: s, sp: String(sp || 'span').slice(0, 24), t: tt, d: scrubPayload(d) }
    const makeLine = (b) => {
      const b2 = { ...b, _seq: st.seq + 1, _prev: st.hash || '' }
      const hh = sha256(stable(b2))
      const row = { ...b2, _hash: hh }
      return { row, text: JSON.stringify(row) }
    }
    const put = (made) => {
      appendFileSync(file, made.text + '\n', 'utf8')
      st.seq = made.row._seq
      st.hash = made.row._hash
      const b = bytesOf(made.text) + 1
      st.bytes.set(trv, Number(st.bytes.get(trv) || 0) + b)
      st.endsNewline = true
      touchState(file, st)
      return b
    }
    if (_capped.has(key)) {
      _dropped.set(key, dropped + 1)
      return { ok: false, dropped: true, capped: true, why: 'trace-over-cap', bytes: cur }
    }
    const made = makeLine(body)
    const lineBytes = bytesOf(made.text) + 1
    if (cur + lineBytes > MAX_TRACE_BYTES - CAP_MARKER_RESERVE) {
      // 先试写一条 trace.cap 标记，说明被截了；标记也占 8KB 预算。
      const mk = makeLine({
        v: TRACE_VERSION, tr: trv, sea: s, sp: 'trace.cap', t: tt,
        d: { cap: MAX_TRACE_BYTES, dropped: dropped + 1, why: 'trace-over-cap' },
      })
      const mkBytes = bytesOf(mk.text) + 1
      if (cur + mkBytes <= MAX_TRACE_BYTES) {
        put(mk)
        _capped.add(key)
        _dropped.set(key, dropped + 1)
        return { ok: false, dropped: true, capped: true, bytes: cur + mkBytes, file }
      }
      _capped.add(key)
      _dropped.set(key, dropped + 1)
      return { ok: false, dropped: true, capped: true, why: 'trace-over-cap', bytes: cur, file }
    }
    const b = put(made)
    return { ok: true, tr: trv, sp: body.sp, bytes: cur + b, lineBytes: b, file }
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e).slice(0, 120) }
  }
}

/* ============================================================
 * 四、读、校验链、汇总
 * ============================================================ */

export function traceFiles(root, { sea = '', day = '' } = {}) {
  const r = rootOf(root)
  const out = []
  try {
    const seasDir = join(r, 'seas')
    for (const s of readdirSync(seasDir)) {
      if (!isSafeSeaName(s)) continue
      if (sea && s !== String(sea)) continue
      const dir = join(seasDir, s, 'ops', 'trace')
      if (!existsSync(dir)) continue
      for (const f of readdirSync(dir)) {
        if (!f.endsWith('.jsonl')) continue
        if (day && f !== String(day) + '.jsonl') continue
        out.push({ sea: s, file: join(dir, f), day: f.replace(/\.jsonl$/, '') })
      }
    }
  } catch {}
  out.sort((a, b) => (a.sea + a.day).localeCompare(b.sea + b.day))
  return out
}

/** 读一个 trace 文件：忽略半截尾行（记 badTail），中间坏行记 badLines。 */
export function readTraceFile(file) {
  let raw
  try { raw = readFileSync(file, 'utf8') } catch { return { exists: false, rows: [], badTail: 0, badLines: [] } }
  const rows = []
  const badLines = []
  let badTail = 0
  const parts = raw.split('\n')
  for (let i = 0; i < parts.length; i++) {
    const ln = parts[i]
    if (!ln.trim()) continue
    try {
      const rec = JSON.parse(ln)
      if (rec && typeof rec === 'object') rows.push(rec)
      else badLines.push({ line: i + 1, why: 'not-object' })
    } catch {
      const isLast = i === parts.length - 1 || (i === parts.length - 2 && parts[parts.length - 1] === '')
      if (isLast) badTail++
      else badLines.push({ line: i + 1, why: 'bad_json' })
    }
  }
  return { exists: true, rows, badTail, badLines }
}

/** 校验文件内哈希链：_seq 连续、_prev 接上一行、_hash 重算一致。尾行半截只记 badTail，不算链断。 */
export function verifyTraceFile(file) {
  const r = readTraceFile(file)
  const problems = []
  let prev = ''
  let seq = 0
  for (let i = 0; i < r.rows.length; i++) {
    const row = r.rows[i]
    const line = i + 1
    if (!row.tr) problems.push({ line, reason: 'missing_tr' })
    const wantSeq = seq + 1
    if (Number(row._seq) !== wantSeq) problems.push({ line, reason: 'seq_mismatch', want: wantSeq, got: row._seq })
    if (String(row._prev || '') !== prev) problems.push({ line, reason: 'prev_mismatch', want: prev.slice(0, 12), got: String(row._prev || '').slice(0, 12) })
    const body = { ...row }
    delete body._hash
    const want = sha256(stable(body))
    if (String(row._hash || '') !== want) problems.push({ line, reason: 'hash_mismatch', got: String(row._hash || '').slice(0, 12), want: want.slice(0, 12) })
    prev = String(row._hash || '')
    seq = Number(row._seq) || wantSeq
  }
  for (const b of r.badLines) problems.push({ line: b.line, reason: b.why || 'bad_json' })
  return { file, ok: problems.length === 0, rows: r.rows, badTail: r.badTail, badLines: r.badLines, problems, seq, lastHash: prev }
}

/** 校验一个海/全仓的 trace 链。 */
export function verifyTraces({ root = '', sea = '', day = '' } = {}) {
  const files = traceFiles(root, { sea, day })
  const problems = []
  let rows = 0
  let badTail = 0
  const perFile = []
  for (const f of files) {
    const v = verifyTraceFile(f.file)
    rows += v.rows.length
    badTail += v.badTail
    for (const p of v.problems) problems.push({ ...p, file: f.file, sea: f.sea, day: f.day })
    perFile.push({ file: f.file, sea: f.sea, day: f.day, rows: v.rows.length, ok: v.ok, badTail: v.badTail, problems: v.problems.length })
  }
  return { ok: problems.length === 0, files: perFile, rows, badTail, problems }
}

function ledgerOfSpan(sp) {
  if (sp === 'turn.open' || sp === 'turn.close') return 'turns'
  if (sp === 'search') return 'search'
  if (sp === 'inject') return 'shadow-inject'
  if (sp === 'write') return 'write-ops'
  if (sp === 'cons') return 'conservation'
  if (sp === 'audit') return 'audit'
  return ''
}

/** 建 trace 索引：tr -> { tr, sea, rows, bytes, ledgers:Set, capped } */
export function traceIndex({ root = '', sea = '' } = {}) {
  const idx = new Map()
  const files = traceFiles(root, { sea })
  let badTail = 0
  for (const f of files) {
    const r = readTraceFile(f.file)
    badTail += r.badTail
    for (const row of r.rows) {
      const tr = String(row.tr || '')
      if (!tr) continue
      let e = idx.get(tr)
      if (!e) {
        e = { tr, sea: row.sea || f.sea, rows: [], bytes: 0, ledgers: new Set(), capped: false }
        idx.set(tr, e)
      }
      e.rows.push(row)
      e.bytes += bytesOf(JSON.stringify(row)) + 1
      const l = ledgerOfSpan(row.sp)
      if (l) e.ledgers.add(l)
      if (row.sp === 'trace.cap') e.capped = true
    }
  }
  return { index: idx, files, badTail }
}

/** 找一条 trace 的全部行（跨海/跨日扫描；可指定 sea 缩小）。 */
export function collectTrace({ root = '', tr = '', sea = '' } = {}) {
  const trv = String(tr || '')
  const rows = []
  const problems = []
  let foundSea = ''
  let bytes = 0
  const files = traceFiles(root, { sea })
  for (const f of files) {
    const v = verifyTraceFile(f.file)
    const hit = v.rows.filter((x) => String(x.tr || '') === trv)
    if (!hit.length) continue
    if (!foundSea) foundSea = hit[0].sea || f.sea
    for (const p of v.problems) problems.push({ ...p, file: f.file, sea: f.sea, day: f.day })
    for (const row of hit) {
      rows.push(row)
      bytes += bytesOf(JSON.stringify(row)) + 1
    }
  }
  rows.sort((a, b) => Number(a.t || 0) - Number(b.t || 0) || Number(a._seq || 0) - Number(b._seq || 0))
  return { tr: trv, sea: foundSea || sea, rows, bytes, problems, found: rows.length > 0 }
}

/* ============================================================
 * 五、业务写入点薄封装（供六账调用）
 * ============================================================ */

function activeOrEnsure({ root = '', sea = 'main', src = 'trace', turnId = '' } = {}) {
  const r = root ? rootOf(root) : (_active.root || rootOf(''))
  const s = safeSea(sea)
  if (turnId && _active.tr === String(turnId) && _active.root === r) return snapshotActive()
  return traceEnsureActive({ root: r, sea: s, src })
}

/** 开轮 anchor：记录 turnId=traceId、rawRef、prev、data 版本。调用方保证 turn 行已写入。 */
export function traceTurnOpen({ tr, root = '', sea = 'main', sid = '', rawRef = null, qChars = 0, prevTurnId = null, startedAt = Date.now() } = {}) {
  try {
    if (!traceEnabled()) return { ok: false, mode: 'off' }
    const trv = String(tr || '').trim()
    if (!trv) return { ok: false, error: 'no-tr' }
    const r = root ? rootOf(root) : rootOf('')
    const s = safeSea(sea)
    const now = Date.now()
    const rec = { tr: trv, sid: String(sid || ''), root: r, sea: s, opened: true, at: now, dh: '' }
    _pending.delete(String(sid || ''))
    setActive(rec)
    const dh = dataIdentity(r, s)
    rec.dh = dh
    setActive(rec)
    const t = Number.isFinite(Date.parse(startedAt)) ? Date.parse(startedAt) : now
    appendSpan({
      root: r, sea: s, tr: trv, sp: 'turn.open', t,
      d: {
        qChars: Number(qChars) || 0,
        raw: rawRef && rawRef.file ? { f: basename(String(rawRef.file)), l: Number(rawRef.line) || 0 } : null,
        prev: prevTurnId || null,
        sid: sid ? sha16(String(sid)) : '',
        dh,
      },
    })
    return { ok: true, tr: trv, dh, sea: s, root: r }
  } catch (e) { return { ok: false, error: String((e && e.message) || e) } }
}

/** 关轮 span；关完清上下文。 */
export function traceTurnClose({ tr, root = '', sea = 'main', sid = '', closedAt = new Date(), reply = null, conservation = null, missing = [], alarms = [] } = {}) {
  try {
    if (!traceEnabled()) return { ok: false, mode: 'off' }
    const trv = String(tr || '').trim()
    if (!trv) return { ok: false, error: 'no-tr' }
    const r = root ? rootOf(root) : (_active.root || rootOf(''))
    const s = safeSea(sea)
    const t = Number.isFinite(Date.parse(closedAt)) ? Date.parse(closedAt) : Date.now()
    const rr = reply && (reply.rawRef || reply)
    const refFile = rr && rr.file ? basename(String(rr.file)) : (rr && rr.f ? String(rr.f) : '')
    const refLine = rr ? Number(rr.line ?? rr.l ?? 0) : 0
    appendSpan({
      root: r, sea: s, tr: trv, sp: 'turn.close', t,
      d: {
        reply: rr ? { f: refFile, l: refLine, chars: Number(reply.chars ?? reply.chars ?? 0) || 0, hash: String(reply.hash || '') } : null,
        cons: conservation ? { refs: (conservation.refs || []).length, v: (conservation.verdicts || []).length } : null,
        missing: Array.isArray(missing) ? missing.slice(0, 8) : [],
        alarms: Array.isArray(alarms) ? alarms.length : 0,
      },
    })
    traceClear({ tr: trv, sid })
    return { ok: true, tr: trv }
  } catch (e) { return { ok: false, error: String((e && e.message) || e) } }
}

/** 注入影子账 span：ref = (at, hash)，不改影账行（on 时由调用方在行上挂 tr）。 */
export function traceInjectSpan({ root = '', sea = 'main', tr = '', sid = '', row = null, mode = 'shadow' } = {}) {
  try {
    if (!traceEnabled()) return { ok: false, mode: 'off' }
    const r = root ? rootOf(root) : (_active.root || rootOf(''))
    const s = safeSea(sea)
    const ctx = activeOrEnsure({ root: r, sea: s, src: 'inject', turnId: tr })
    const t = Date.parse((row && row.at) || '') || Date.now()
    return appendSpan({
      root: r, sea: s, tr: tr || (ctx && ctx.tr) || '', sp: 'inject', t,
      d: {
        at: String((row && row.at) || ''),
        hash: String((row && row.hash) || ''),
        chars: Number((row && row.chars) || 0) || 0,
        layers: Array.isArray(row && row.layers) ? row.layers : [],
        core: Array.isArray(row && row.coreIds) ? row.coreIds.slice(0, 12) : [],
        rel: Array.isArray(row && row.relatedIds) ? row.relatedIds.slice(0, 16) : [],
        mode: String(mode || (row && row.mode) || 'shadow'),
      },
    })
  } catch (e) { return { ok: false, error: String((e && e.message) || e) } }
}

/** 检索 span：ref = searchlog 的 id；pick = 由 top(ids/scores)+ap+pair 重算的决策哈希（回放时用原账重算对）。 */
export function traceSearchSpan({ root = '', sea = 'main', tr = '', id = '', top = [], ap = '', pair = [], qh = '', qLen = 0, src = 'tool', note = '', dh = '' } = {}) {
  try {
    if (!traceEnabled()) return { ok: false, mode: 'off' }
    const r = root ? rootOf(root) : (_active.root || rootOf(''))
    const s = safeSea(sea)
    const ctx = activeOrEnsure({ root: r, sea: s, src: 'search', turnId: tr })
    const trv = tr || (ctx && ctx.tr) || ''
    const ids = (Array.isArray(top) ? top : []).slice(0, 8).map((x) => Number(x && x.id)).filter((n) => Number.isFinite(n))
    const scores = (Array.isArray(top) ? top : []).slice(0, 8).map((x) => Number(x && x.s))
    const pairIds = (Array.isArray(pair) ? pair : []).map((x) => Number(x && typeof x === 'object' ? x.id : x)).filter((n) => Number.isFinite(n))
    const pick = pickHashOf({ ids, scores, ap: String(ap || ''), pair: pairIds })
    return appendSpan({
      root: r, sea: s, tr: trv, sp: 'search', t: Date.now(),
      d: { id: String(id || ''), ids, scores, ap: String(ap || ''), pair: pairIds, pick, qh: String(qh || ''), qLen: Number(qLen) || 0, src: String(src || 'tool'), note: String(note || ''), dh: String(dh || (ctx && ctx.dh) || '') },
    })
  } catch (e) { return { ok: false, error: String((e && e.message) || e) } }
}

/** 回放/自检用的决策哈希：与原 searchlog 行里的 top/ap/pair 同口径。 */
export function pickHashOf({ ids = [], scores = [], ap = '', pair = [] } = {}) {
  return hashOf(JSON.stringify([ids, scores, String(ap || ''), Array.isArray(pair) ? pair : []]))
}

/** write-ops span：ref = opId。 */
export function traceWriteOpSpan({ root = '', sea = 'main', tr = '', rec = null } = {}) {
  try {
    if (!traceEnabled()) return { ok: false, mode: 'off' }
    const r = root ? rootOf(root) : (_active.root || rootOf(''))
    const s = safeSea(sea)
    const ctx = activeOrEnsure({ root: r, sea: s, src: 'write-ops', turnId: tr })
    const row = rec || {}
    return appendSpan({
      root: r, sea: s, tr: tr || (ctx && ctx.tr) || '', sp: 'write', t: Number(row.ts) || Date.now(),
      d: {
        opId: String(row.opId || ''), action: String(row.action || ''), subtype: String(row.subtype || ''),
        newId: row.newId == null ? null : Number(row.newId),
        targets: Array.isArray(row.targetIds) ? row.targetIds.slice(0, 12) : [],
        hash: String(row.hash || ''), source: String(row.source || ''),
      },
    })
  } catch (e) { return { ok: false, error: String((e && e.message) || e) } }
}

/** conservation span：ref = 行 id。 */
export function traceConsSpan({ root = '', sea = 'main', tr = '', row = null, turnId = '' } = {}) {
  try {
    if (!traceEnabled()) return { ok: false, mode: 'off' }
    const r = root ? rootOf(root) : (_active.root || rootOf(''))
    const s = safeSea(sea)
    const ctx = activeOrEnsure({ root: r, sea: s, src: 'conservation', turnId: tr || turnId })
    const rr = row || {}
    return appendSpan({
      root: r, sea: s, tr: tr || (ctx && ctx.tr) || '', sp: 'cons', t: Date.parse(rr.at || '') || Date.now(),
      d: {
        id: String(rr.id || ''), kind: String(rr.kind || ''), tier: String(rr.tier || ''),
        verdict: String(rr.verdict || ''), code: String(rr.code || ''),
        refs: Array.isArray(rr.evidenceRefs) ? rr.evidenceRefs.slice(0, 8).map((x) => (x && typeof x === 'object' ? x.id ?? x : x)) : [],
        metrics: rr.metrics && typeof rr.metrics === 'object' ? Object.keys(rr.metrics).slice(0, 8) : [],
      },
    })
  } catch (e) { return { ok: false, error: String((e && e.message) || e) } }
}

/** audit span：ref = (k, t)；on 时原账行另有 tr。 */
export function traceAuditSpan({ root = '', sea = 'main', tr = '', kind = '', t = 0, detail = null } = {}) {
  try {
    if (!traceEnabled()) return { ok: false, mode: 'off' }
    const ctx = tr ? { tr, root: _active.root || rootOf(root), sea: _active.sea || safeSea(sea) } : snapshotActive()
    const trv = String(tr || ctx.tr || '').trim()
    if (!trv) return { ok: false, error: 'no-active-trace' }
    const r = ctx.root || rootOf(root)
    const s = safeSea(ctx.sea || sea)
    return appendSpan({
      root: r, sea: s, tr: trv, sp: 'audit', t: Number(t) || Date.now(),
      d: { k: String(kind || '').slice(0, 40), th: detail == null ? '' : hashOf(stable(detail)) },
    })
  } catch (e) { return { ok: false, error: String((e && e.message) || e) } }
}

/**
 * on 模式下、没有活动 trace 的审计（boot/timer/面板）也给它一条单 span trace，
 * 这样「全量六账行都能 join」在 live 也成立（不会因为启动/定时审计没 tr 把全量 join 拉下来）。
 * shadow 不调这个——shadow 不改原账，后台审计保持无 tr。
 */
export function traceStandaloneAuditTr({ kind = '' } = {}) {
  try {
    if (!traceOn()) return ''
    const r = _active.root || rootOf('')
    const s = safeSea(_active.sea || 'main')
    const tr = newTraceId()
    appendSpan({ root: r, sea: s, tr, sp: 'trace.open', t: Date.now(), d: { src: 'audit', k: String(kind || '').slice(0, 40) } })
    return tr
  } catch { return '' }
}

/* ============================================================
 * 六、回放器（只认 trace + 原始账 + data 版本；不猜）
 * ============================================================ */

function readJsonl(file) {
  const out = []
  try {
    for (const ln of readFileSync(file, 'utf8').split(/\r?\n/)) {
      if (!ln.trim()) continue
      try { const j = JSON.parse(ln); if (j && typeof j === 'object') out.push(j) } catch {}
    }
  } catch {}
  return out
}

function turnDirs(root, sea) {
  const r = rootOf(root)
  if (sea) return [sea === 'main' ? join(r, 'ops', 'turns') : join(r, 'seas', safeSea(sea), 'ops', 'turns')]
  const out = [join(r, 'ops', 'turns')]
  try {
    for (const s of readdirSync(join(r, 'seas'))) {
      if (!isSafeSeaName(s)) continue
      const d = join(r, 'seas', s, 'ops', 'turns')
      if (existsSync(d)) out.push(d)
    }
  } catch {}
  return out
}
function findTurnRow(root, tr, sea) {
  for (const dir of turnDirs(root, sea)) {
    try {
      for (const f of readdirSync(dir)) {
        if (!f.endsWith('.jsonl')) continue
        for (const row of readJsonl(join(dir, f))) {
          if (String(row.turnId || '') === String(tr)) return row
        }
      }
    } catch {}
  }
  return null
}
function shadowInjectFile(root, sea) {
  const r = rootOf(root)
  return sea === 'main' ? join(r, 'ops', 'shadow-inject.jsonl') : join(r, 'seas', safeSea(sea), 'ops', 'shadow-inject.jsonl')
}
function writeOpsFile(root, sea) {
  return join(rootOf(root), 'state', 'write-ops', safeSea(sea) + '.jsonl')
}
function consFile(root, sea) {
  const r = rootOf(root)
  return sea === 'main' ? join(r, 'ledger', 'conservation.jsonl') : join(r, 'seas', safeSea(sea), 'ledger', 'conservation.jsonl')
}
function searchLogPathOf(p) {
  return p || join(HOME, '.dsh', 'consciousness-search-log.jsonl')
}
function auditLogPaths(p) {
  const base = p || join(HOME, '.dsh', 'consciousness-audit.log')
  const out = []
  for (const suffix of ['', '.1', '.2', '.3', '.4']) {
    const f = base + suffix
    if (existsSync(f)) out.push(f)
  }
  return out
}

function checkDataVersion({ root, sea, anchor, snapshotPath }) {
  const traceDh = String((anchor && anchor.d && anchor.d.dh) || '')
  const curDh = dataIdentity(root, sea)
  if (!traceDh) return { ok: true, mode: 'none', traceDh: '', currentDh: curDh, notReplayable: [] }
  if (curDh === traceDh) return { ok: true, mode: 'unchanged', traceDh, currentDh: curDh, notReplayable: [] }
  if (snapshotPath && existsSync(snapshotPath)) {
    const snapDh = 'sha:' + hashOf(readFileSync(snapshotPath, 'utf8'))
    if (snapDh === traceDh) return { ok: true, mode: 'snapshot', traceDh, currentDh: curDh, snapshotDh: snapDh, notReplayable: [] }
    return { ok: false, mode: 'snapshot-mismatch', traceDh, currentDh: curDh, snapshotDh: snapDh, notReplayable: ['data-snapshot-mismatch'] }
  }
  return { ok: false, mode: 'changed', traceDh, currentDh: curDh, notReplayable: ['data-changed'] }
}

/**
 * 回放一条 trace。返回 { ok, status, tr, sea, spans, matched, problems, notReplayable, data, capped }。
 *  - status: replayable | not-replayable | broken
 *  - problems: trace 被改/决策对不上（硬错）；notReplayable: 原账被删/数据变了/缺快照（不猜）。
 */
export function replayTrace({ root = '', tr = '', sea = '', snapshotPath = '', searchLogPath = '', auditLog = '' } = {}) {
  const trv = String(tr || '')
  const collected = collectTrace({ root, tr: trv, sea })
  const problems = []
  const notReplayable = []
  const checks = []
  let matched = 0
  const addCheck = (name, ok, extra = {}) => {
    checks.push({ name, ok: !!ok, ...extra })
    if (ok) matched++
  }
  if (!collected.found) {
    return { ok: false, status: 'not-replayable', tr: trv, sea: sea || collected.sea || '', spans: 0, matched: 0, problems: [], notReplayable: ['trace-missing'], checks, data: null, capped: false }
  }
  for (const p of collected.problems) problems.push({ kind: 'chain', ...p })
  addCheck('trace-chain', collected.problems.length === 0, { problems: collected.problems.length })
  const rows = collected.rows
  const traceSea = collected.sea || sea || 'main'
  const rootResolved = root ? rootOf(root) : rootOf('')
  const anchor = rows.find((x) => x.sp === 'turn.open' || x.sp === 'trace.open') || rows[0] || null
  const capped = rows.some((x) => x.sp === 'trace.cap')
  const data = checkDataVersion({ root: rootResolved, sea: traceSea, anchor, snapshotPath })
  addCheck('data-version', data.ok, { mode: data.mode, traceDh: data.traceDh, currentDh: data.currentDh })
  for (const x of data.notReplayable) notReplayable.push(x)

  const turnRow = findTurnRow(rootResolved, trv, traceSea)
  const searchRows = readJsonl(searchLogPathOf(searchLogPath))
  const searchById = new Map()
  for (const r of searchRows) if (r && r.k === 's' && r.id) searchById.set(String(r.id), r)
  const auditRows = []
  for (const f of auditLogPaths(auditLog)) auditRows.push(...readJsonl(f))
  const injectRows = readJsonl(shadowInjectFile(rootResolved, traceSea))
  const writeRows = readJsonl(writeOpsFile(rootResolved, traceSea))
  const consRows = readJsonl(consFile(rootResolved, traceSea))
  const writeById = new Map(writeRows.filter((x) => x && x.opId).map((x) => [String(x.opId), x]))
  const consById = new Map(consRows.filter((x) => x && x.id).map((x) => [String(x.id), x]))

  for (const row of rows) {
    const sp = String(row.sp || '')
    const d = row.d && typeof row.d === 'object' ? row.d : {}
    if (sp === 'turn.open') {
      if (!turnRow) {
        notReplayable.push('turn-missing')
        addCheck('turn-row', false, { tr: trv })
      } else {
        const ok = String(turnRow.turnId || '') === trv
        addCheck('turn-row', ok, { turnId: turnRow.turnId, state: turnRow.state })
        if (!ok) problems.push({ kind: 'turn-id-mismatch', trace: trv, turn: turnRow.turnId })
      }
    } else if (sp === 'turn.close') {
      if (!turnRow) {
        notReplayable.push('turn-missing')
        addCheck('turn-close', false)
      } else {
        const wantHash = String((d.reply && d.reply.hash) || '')
        const gotHash = String((turnRow.reply && turnRow.reply.hash) || turnRow.replyHash || '')
        const ok = (!wantHash && !gotHash) || (wantHash && gotHash && wantHash === gotHash)
        addCheck('turn-close', ok, { state: turnRow.state, hash: gotHash.slice(0, 12) })
        if (!ok) problems.push({ kind: 'turn-reply-hash-mismatch', want: wantHash.slice(0, 12), got: gotHash.slice(0, 12) })
      }
    } else if (sp === 'search') {
      const srow = searchById.get(String(d.id || ''))
      if (!srow) {
        notReplayable.push('search-row-missing:' + String(d.id || ''))
        addCheck('search-row', false, { id: d.id })
      } else {
        const top = Array.isArray(srow.top) ? srow.top : []
        const ids = top.map((x) => Number(x && x.id)).filter((n) => Number.isFinite(n))
        const scores = top.map((x) => Number(x && x.s))
        const pair = Array.isArray(srow.pair) ? srow.pair.map(Number).filter((n) => Number.isFinite(n)) : []
        const pick = pickHashOf({ ids, scores, ap: String(srow.ap || ''), pair })
        const wantPick = String(d.pick || '')
        const idsOk = JSON.stringify(ids) === JSON.stringify((d.ids || []).map(Number))
        const ok = pick === wantPick && idsOk
        addCheck('search-replay', ok, { id: d.id, idsOk, pick: pick === wantPick })
        if (!ok) problems.push({ kind: 'search-decision-mismatch', id: d.id, idsOk, wantPick: wantPick.slice(0, 12), gotPick: pick.slice(0, 12) })
      }
    } else if (sp === 'inject') {
      const hit = injectRows.find((x) => String(x.at || '') === String(d.at || '') && (!d.hash || String(x.hash || '') === String(d.hash || '')))
      if (!hit) {
        notReplayable.push('shadow-inject-row-missing')
        addCheck('inject-row', false)
      } else {
        const ok = Number(hit.chars || 0) === Number(d.chars || 0) && (!d.hash || String(hit.hash || '') === String(d.hash || ''))
        addCheck('inject-row', ok, { chars: hit.chars, hash: String(hit.hash || '').slice(0, 12) })
        if (!ok) problems.push({ kind: 'inject-row-mismatch' })
      }
    } else if (sp === 'write') {
      const wrow = writeById.get(String(d.opId || ''))
      if (!wrow) {
        notReplayable.push('write-op-missing:' + String(d.opId || ''))
        addCheck('write-op', false)
      } else {
        const ok = String(wrow.action || '') === String(d.action || '') && String(wrow.hash || '') === String(d.hash || '') && String(wrow.subtype || '') === String(d.subtype || '')
        addCheck('write-op', ok, { opId: wrow.opId, action: wrow.action })
        if (!ok) problems.push({ kind: 'write-op-mismatch', opId: d.opId })
      }
    } else if (sp === 'cons') {
      const crow = consById.get(String(d.id || ''))
      if (!crow) {
        notReplayable.push('conservation-row-missing:' + String(d.id || ''))
        addCheck('cons-row', false)
      } else {
        const ok = String(crow.code || '') === String(d.code || '') && String(crow.verdict || '') === String(d.verdict || '') && String(crow.kind || '') === String(d.kind || '')
        addCheck('cons-row', ok, { id: d.id, code: crow.code })
        if (!ok) problems.push({ kind: 'conservation-row-mismatch', id: d.id })
      }
    } else if (sp === 'audit') {
      const k = String(d.k || '')
      const tt = Number(row.t || 0)
      let hit = null
      if (row.tr) hit = auditRows.find((x) => String(x.k || '') === k && String(x.tr || '') === trv)
      if (!hit) hit = auditRows.find((x) => String(x.k || '') === k && Number(x.t || 0) === tt)
      if (!hit) {
        notReplayable.push('audit-row-missing:' + k)
        addCheck('audit-row', false, { k })
      } else {
        const ok = String(hit.k || '') === k
        addCheck('audit-row', ok, { k })
        if (!ok) problems.push({ kind: 'audit-row-mismatch', k })
      }
    }
  }
  addCheck('spans-present', rows.length > 0, { spans: rows.length })
  const status = problems.length ? 'broken' : (notReplayable.length ? 'not-replayable' : 'replayable')
  return {
    ok: status === 'replayable',
    status, tr: trv, sea: traceSea, spans: rows.length, matched, problems, notReplayable: [...new Set(notReplayable)],
    checks, data, capped, bytes: collected.bytes,
  }
}

/* ============================================================
 * 七、join 统计（六账 → trace）
 * ============================================================ */

function inWindow(t, since, until) {
  const n = Number(t)
  if (!Number.isFinite(n)) return false
  if (since != null && n < Number(since)) return false
  if (until != null && n > Number(until)) return false
  return true
}
function isoMs(s) { const n = Date.parse(s || ''); return Number.isFinite(n) ? n : NaN }

/**
 * 六账 join 统计。
 * 入参：root、sea、since/until（毫秒时间窗，审计/search 按 t，turns/shadow-inject/cons 按 ISO 时间，
 * write-ops 按 ts）、auditKinds（只看这些 kind；默认全部）。
 * 返回：total（窗内六账行数）、withTr、joined（tr 能在 trace 索引里找到）、spanJoined（trace 里有对应账本 span）、
 *       joinRate=joined/total、tracedRate=withTr/total、spanJoinRate=spanJoined/withTr，以及 byLedger 明细。
 * 注：窗内的启动/定时/面板审计（不在轮内）没有 tr，如实计入 total → joinRate 会掉；
 *     要量「关键路径覆盖」看 tracedRate / 只筛轮内时间窗。
 */
export function joinStats({ root = '', sea = 'main', since = 0, until = Infinity, auditKinds = null, searchLogPath = '', auditLog = '' } = {}) {
  const r = rootOf(root)
  const s = safeSea(sea)
  const { index } = traceIndex({ root: r, sea: s })
  // T-P2-03：shadow 轮账行不带显式 tr，但 trace span 里有可对齐的引用：
  // turns 用 turnId=traceId；audit 按 k+t；inject 按 at+hash；search 按 id；write 按 opId；cons 按 id。
  // 只认 trace 索引里真实存在的 span；窗口默认从最早 trace 起，避免把 trace 之前的历史行算成"未带 tr"。
  const shadowRef = { audit: new Map(), inject: new Map(), search: new Map(), write: new Map(), cons: new Map() }
  let traceStart = 0
  for (const e of index.values()) {
    for (const row of e.rows) {
      const t = Number(row.t || 0)
      if (t && (!traceStart || t < traceStart)) traceStart = t
      const d = row.d || {}
      if (row.sp === 'audit') shadowRef.audit.set(`${d.k}|${t}`, e.tr)
      else if (row.sp === 'inject') shadowRef.inject.set(`${d.at}|${d.hash}`, e.tr)
      else if (row.sp === 'search') shadowRef.search.set(String(d.id || ''), e.tr)
      else if (row.sp === 'write') shadowRef.write.set(String(d.opId || ''), e.tr)
      else if (row.sp === 'cons') shadowRef.cons.set(String(d.id || ''), e.tr)
    }
  }
  if (!since && traceStart) since = traceStart - 1000
  const byLedger = {}
  const ensure = (l) => (byLedger[l] || (byLedger[l] = { total: 0, withTr: 0, joined: 0, spanJoined: 0, missingTrace: 0 }))
  let total = 0, withTr = 0, joined = 0, spanJoined = 0
  const push = (ledger, tr) => {
    const b = ensure(ledger)
    b.total++
    total++
    const t = String(tr || '').trim()
    if (t) {
      b.withTr++
      withTr++
      const e = index.get(t)
      if (e) {
        b.joined++
        joined++
        if (e.ledgers.has(ledger)) { b.spanJoined++; spanJoined++ }
      } else b.missingTrace++
    }
  }

  // 1) ops/turns
  for (const dir of turnDirs(r, s)) {
    try {
      for (const f of readdirSync(dir)) {
        if (!f.endsWith('.jsonl')) continue
        for (const row of readJsonl(join(dir, f))) {
          const t = isoMs(row.startedAt) || Number(row.t || 0)
          if (!inWindow(t, since, until)) continue
          // shadow：turn 行 turnId 就是 traceId，只在 trace 索引存在时才认（旧轮 trace 之前不冒充）。
          push('turns', row.tr || (index.has(String(row.turnId || '')) ? row.turnId : ''))
        }
      }
    } catch {}
  }
  // 2) audit（on: tr；shadow: 按 k+t 对 trace audit span）
  for (const f of auditLogPaths(auditLog)) {
    for (const row of readJsonl(f)) {
      if (!inWindow(Number(row.t || 0), since, until)) continue
      if (Array.isArray(auditKinds) && !auditKinds.includes(String(row.k || ''))) continue
      push('audit', row.tr || shadowRef.audit.get(`${row.k}|${row.t}`) || '')
    }
  }
  // 3) search
  for (const row of readJsonl(searchLogPathOf(searchLogPath))) {
    if (!row || row.k !== 's') continue
    if (!inWindow(Number(row.t || 0), since, until)) continue
    push('search', row.tr || shadowRef.search.get(String(row.id || row.logId || '')) || '')
  }
  // 4) shadow-inject
  for (const row of readJsonl(shadowInjectFile(r, s))) {
    if (!inWindow(isoMs(row.at), since, until)) continue
    push('shadow-inject', row.tr || shadowRef.inject.get(`${row.at}|${row.hash}`) || '')
  }
  // 5) write-ops
  for (const row of readJsonl(writeOpsFile(r, s))) {
    if (!inWindow(Number(row.ts || 0), since, until)) continue
    push('write-ops', row.tr || shadowRef.write.get(String(row.opId || '')) || '')
  }
  // 6) conservation
  for (const row of readJsonl(consFile(r, s))) {
    if (!inWindow(isoMs(row.at), since, until)) continue
    push('conservation', row.tr || shadowRef.cons.get(String(row.id || '')) || '')
  }

  return {
    sea: s, root: r, since, until,
    traces: index.size,
    total, withTr, joined, spanJoined,
    missingTr: total - withTr,
    joinRate: total ? joined / total : 1,
    tracedRate: total ? withTr / total : 1,
    spanJoinRate: withTr ? spanJoined / withTr : 1,
    byLedger,
  }
}

/* ============================================================
 * 八、尺寸 / 正文长度自检
 * ============================================================ */

const LONG_OK_KEYS = new Set(['tr', 'sea', 'dh', '_hash', '_prev'])

/** 扫 trace：每条 trace 字节数、最大字符串（allowed keys 之外 ≤40）、超 8KB 条数。 */
export function traceSizeStats({ root = '', sea = '', day = '' } = {}) {
  const files = traceFiles(root, { sea, day })
  const perTrace = new Map()
  let rows = 0
  let maxStr = 0
  let maxStrAt = null
  const over40 = []
  for (const f of files) {
    const r = readTraceFile(f.file)
    for (const row of r.rows) {
      rows++
      const tr = String(row.tr || '')
      perTrace.set(tr, (perTrace.get(tr) || 0) + bytesOf(JSON.stringify(row)) + 1)
      const walk = (v, path) => {
        if (typeof v === 'string') {
          if (LONG_OK_KEYS.has(path)) return
          if (/^[0-9a-f]{8,64}$/i.test(v)) return
          if (/^\d{4}-\d\d-\d\dT[\d:.+\-Z]+$/.test(v)) return
          const n = [...v].length
          if (n > maxStr) { maxStr = n; maxStrAt = { tr, sp: row.sp, path } }
          if (n > MAX_BODY_CHARS) over40.push({ tr, sp: row.sp, path, len: n })
        } else if (Array.isArray(v)) v.forEach((x, i) => walk(x, path + '[' + i + ']'))
        else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, k)
      }
      walk(row.d, '')
    }
  }
  const sizes = [...perTrace.values()]
  const sorted = [...sizes].sort((a, b) => a - b)
  const pct = (p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : 0)
  return {
    traces: perTrace.size,
    rows,
    bytes: { max: sizes.length ? Math.max(...sizes) : 0, p50: pct(0.5), p95: pct(0.95), min: sizes.length ? Math.min(...sizes) : 0 },
    overCap: sizes.filter((n) => n > MAX_TRACE_BYTES).length,
    maxStr,
    maxStrAt,
    over40,
    cap: MAX_TRACE_BYTES,
    bodyCap: MAX_BODY_CHARS,
  }
}

/** 给测试/报告用的常量与账本清单（写进 docs）。 */
export const TRACE_LEDGERS = Object.freeze([
  { key: 'audit', label: '审计', file: '~/.dsh/consciousness-audit.log', writer: 'lib/log.js audit()', ref: 'on: tr；shadow: k+t' },
  { key: 'search', label: '检索', file: '~/.dsh/consciousness-search-log.jsonl', writer: 'lib/searchlog.js logSearch()', ref: 'id=logId' },
  { key: 'turns', label: '轮账', file: 'ops/turns/<day>.jsonl（非 main: seas/<sea>/ops/turns）', writer: 'lib/fusion-turn.js upsertTurn()', ref: 'turnId=tr' },
  { key: 'shadow-inject', label: '注入影子', file: 'ops/shadow-inject.jsonl（非 main: seas/<sea>/ops/）', writer: 'lib/fusion-shadow.js recordInjectShadow()', ref: 'at+hash' },
  { key: 'write-ops', label: '写时操作', file: 'state/write-ops/<sea>.jsonl', writer: 'lib/write-ops.js appendOp()', ref: 'opId' },
  { key: 'conservation', label: '三守恒', file: 'ledger/conservation.jsonl（非 main: seas/<sea>/ledger/）', writer: 'lib/fusion-conservation.js appendConservationLedger()', ref: 'id' },
])
