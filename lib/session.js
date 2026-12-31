/**
 * 会话绑定
 * ========
 *
 * 一个窗口绑一个识海。**但一个识海可以被多个窗口认领。**
 *
 * 2026-11-08 改的方向：以前是「海里记窗口」——meta.json 里一个 session 字段，
 * 只能写一个窗口，第二个窗口来认领就把第一个顶掉。
 * 现在反过来：「窗口记海」，存在一张单独的绑定表里，一个海可以出现在多行。
 *
 * 老数据不清：meta.session 还留着（页面显示"这个海归哪个窗口"用），
 * 但判断归属时以绑定表为准；绑定表里没有的，才回退去看 meta.session。
 *
 * T-P1-12（2026-12-31）：
 *   - 新窗口默认海策略（main / last-used / workspace，默认 main）见 ./sea-policy.js；
 *   - 绑定超过 staleDays（默认 30 天）只标 stale、不静默删；解绑走 unbindSession / 面板；
 *   - 查窗口归属用 sessionsOf(sea)，查解析详情用 windowSeaInfo(sid)。
 */
import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync, statSync } from 'node:fs'
import { writeJsonAtomic } from './json-file.js'
import { withLock } from './statefile.js'
import { join, dirname } from 'node:path'
import { SEAS_DIR, NEW_ROOT, USING_NEW_ROOT } from './paths.js'
import { readMeta, writeMeta } from './store.js'
import { audit } from './log.js'
import { resolveDefaultSea, recordLastUsed, windowResolution } from './sea-policy.js'

// 2026-12-28 统一切新根：绑定表路径每次现算，不在模块加载时钉死。
// 启动自迁移完成后 refreshActiveRoot() 会把 USING_NEW_ROOT / NEW_ROOT / SEAS_DIR 刷到新根，
// 这里要跟着变：新根 state/bindings.json（与 fusion-bindings 同源）；回退旧根时仍是旧 ~/.dsh/consciousness-bindings.json。
function bindingsFile() {
  return USING_NEW_ROOT ? join(NEW_ROOT, 'state', 'bindings.json') : join(dirname(SEAS_DIR), 'consciousness-bindings.json')
}

let _cache = null
let _cacheAt = 0
let _cacheMtime = 0
let _cachePath = ''

function readBindings() {
  try {
    const BINDINGS = bindingsFile()
    const mt = existsSync(BINDINGS) ? statSync(BINDINGS).mtimeMs : 0
    if (_cache && _cachePath === BINDINGS && mt === _cacheMtime && Date.now() - _cacheAt < 5000) return _cache
    if (!existsSync(BINDINGS)) {
      _cache = { v: 1, bySid: {} }
    } else {
      const o = JSON.parse(readFileSync(BINDINGS, 'utf8'))
      _cache = o && o.bySid ? { v: 1, bySid: o.bySid } : { v: 1, bySid: {} }
    }
    _cacheAt = Date.now()
    _cacheMtime = mt
    _cachePath = BINDINGS
  } catch {
    _cache = { v: 1, bySid: {} }
    _cacheAt = Date.now()
    _cachePath = ''
  }
  return _cache
}

// T-P1-12（2026-12-31）：绑定不再自动按天剪掉——超过 30 天只标 stale（见 sea-policy.staleInfo），
// 仍解析到原海，不会静默回 main；要换海/清记录走 unbindSession / 面板解绑。
// 旧行为「90 天静默删除」已停用（两个写入入口同时改）。

function writeBindings(obj) {
  const BINDINGS = bindingsFile()
  try {
    mkdirSync(dirname(BINDINGS), { recursive: true })
    // 2026-11-20：写盘结果原来不看，失败也把新表塞进缓存——这之后「这个窗口绑了那个海」
    // 一直成立，直到进程重启才露馅。现在写不进去就不认、也不污染缓存。
    const ok = writeJsonAtomic(BINDINGS, obj) === true
    if (!ok) {
      _cache = null
      _cacheMtime = 0
      _cachePath = ''
      return false
    }
    _cache = obj
    _cacheAt = Date.now()
    _cachePath = BINDINGS
    // 2026-11-21：读不到修改时间就沿用上一次的，等于赌「文件没被改」。
    // 读不到就把缓存标记作废，下次老老实实重读。
    try { _cacheMtime = statSync(BINDINGS).mtimeMs } catch {
      _cacheMtime = 0
      try { audit('bindings-mtime-unreadable', { file: String(BINDINGS).slice(-70) }) } catch {}
    }
    return true
  } catch {
    _cache = null
    _cacheMtime = 0
    _cachePath = ''
    return false
  }
}

/** 兼容老数据：老版本只把窗口写在 meta.session 里 */
function legacySeaOf(sid) {
  try {
    for (const name of readdirSync(SEAS_DIR)) {
      const m = readMeta(name)
      if (m && String(m.session || '') === String(sid)) return name
    }
  } catch {}
  return ''
}

/** 哪个识海已经认了这个窗口（没认过返回空） */
export function seaForSession(sid) {
  if (!sid) return ''
  const b = readBindings()
  const hit = b.bySid[String(sid)]
  if (hit && hit.sea) return String(hit.sea)
  const legacy = legacySeaOf(sid)
  if (legacy) return legacy
  // T-P1-12：新窗口默认海策略（只在新根生效；默认 mode=main 时 walk 不到这里，保持旧行为）。
  // 解析到非 main 海时立刻钉进绑定表：面板可见、可解绑；以后换策略也不会悄悄把老窗口带走。
  if (USING_NEW_ROOT && NEW_ROOT) {
    try {
      const r = resolveDefaultSea({ root: NEW_ROOT, sid, env: process.env })
      if (r && r.sea && r.sea !== 'main') {
        try { bindSession(r.sea, sid) } catch {}
        try {
          audit('window-default-sea', {
            sid: String(sid).slice(0, 24), sea: r.sea, source: r.source,
            workspace: r.workspace || '', reason: r.reason || '',
          })
        } catch {}
        return r.sea
      }
      // 策略本可接手但被受众/workspace 规则挡回 main：落一条审计，事后查得到不是静默回 main。
      if (r && r.sea === 'main' && r.reason && !['mode-main', 'no-last-used', 'no-workspace-map', 'no-workspace', 'mapped-sea-missing'].includes(r.reason)) {
        try { audit('window-default-main', { sid: String(sid).slice(0, 24), reason: r.reason, workspace: r.workspace || '' }) } catch {}
      }
    } catch {}
  }
  return ''
}

/** 认领：把一个窗口钉到某个识海。一个海可以有很多窗口。 */
// 2026-11-19 夜（P132）：绑定表是读改写，两个窗口同时绑定会互相盖掉一条。
// 套锁；锁里先清掉读缓存，不然拿到的是旧快照，锁也白套。
export function bindSession(sea, sid) {
  if (!sid || !sea) return false
  return withLock(bindingsFile(), () => _bindSession(sea, sid), { waitMs: 2000 })
}

function _bindSession(sea, sid) {
  _cache = null
  _cacheMtime = 0
  const b = readBindings()
  const key = String(sid)
  const cur = b.bySid[key]
  if (cur && cur.sea === String(sea)) {
    // T-P1-12：同一海重绑也刷新 at（否则 30 天后一直挂着 stale）；60 秒内重复调用不重复写盘。
    if (Number(cur.at || 0) && Date.now() - Number(cur.at) < 60000) return true
    b.bySid[key] = { sea: String(sea), at: Date.now() }
    if (!writeBindings(b)) return false
    if (USING_NEW_ROOT && NEW_ROOT) {
      try { recordLastUsed(NEW_ROOT, { sea: String(sea), sid: key, env: process.env }) } catch {}
    }
    return true
  }
  b.bySid[key] = { sea: String(sea), at: Date.now() }
  // 2026-11-20：绑定表没写进去，就别再往海标注里写「归这个窗口」——
  // 那会变成两处说法互相打脸：表里没有、标注里有。先存住表，再补标注。
  const ok = writeBindings(b)
  if (!ok) return false
  // T-P1-12：记下「上次用过的海」给 last-used 策略用；失败不影响绑定本身。
  if (USING_NEW_ROOT && NEW_ROOT) {
    try { recordLastUsed(NEW_ROOT, { sea: String(sea), sid: key, env: process.env }) } catch {}
  }
  // meta.session 只用来在页面上显示"最近一个认领的窗口"，不再参与判断。
  // 第二个窗口来的时候不覆盖它——覆盖会让页面上的归属看着乱。
  try {
    const m = readMeta(sea)
    if (m && !m.session) {
      m.session = key
      writeMeta(sea, m)
    }
  } catch {}
  return true
}

/** 这个窗口该用哪个海（没有就用 main） */
export function seaOfSession(sid) {
  if (!sid) return 'main'
  return seaForSession(sid) || 'main'
}

/**
 * 这个海被哪些窗口认领了（给页面显示用）。
 * 2026-12-04 审计时这里只有一句「想加」的注释、函数不存在；T-P1-12（2026-12-31）补齐：
 * 与 fusion-bindings 的 bindWindow/unbindWindow 共用同一张绑定表、同一把锁。
 */
export function sessionsOf(sea) {
  const s = String(sea || '')
  if (!s) return []
  try {
    const b = readBindings()
    return Object.entries(b.bySid || {})
      .filter(([, v]) => v && String(v.sea || '') === s)
      .map(([sid, v]) => ({ sid, at: Number(v.at) || null }))
      .sort((a, b2) => Number(b2.at || 0) - Number(a.at || 0))
  } catch { return [] }
}

/**
 * 解绑一个窗口（窗口删了 / 搬家 / 绑错了用）。只删绑定，不动这个海的记忆/胎。
 * 返回 { ok, sid, removed }；与 fusion-bindings.unbindWindow 等价（同一张表）。
 */
export function unbindSession(sid) {
  const s = String(sid || '').trim()
  if (!s) return { ok: false, error: '缺窗口 id' }
  return withLock(bindingsFile(), () => {
    _cache = null
    _cacheMtime = 0
    const b = readBindings()
    if (!b.bySid[s]) return { ok: true, sid: s, removed: false }
    delete b.bySid[s]
    if (!writeBindings(b)) return { ok: false, error: '绑定表写入失败' }
    try { audit('unbind-session', { sid: s.slice(0, 24) }) } catch {}
    return { ok: true, sid: s, removed: true }
  }, { waitMs: 2000 })
}

/**
 * 当前窗口绑定/解析情况（给 /consciousness/health 与面板用；不写盘）。
 * 返回 { sid, bound, sea, source, workspace, reason, stale, staleDays, ... }。
 */
export function windowSeaInfo(sid, { env = process.env } = {}) {
  try {
    if (USING_NEW_ROOT && NEW_ROOT) return windowResolution(NEW_ROOT, sid, { env })
  } catch {}
  return { sid: String(sid || '').slice(0, 80), bound: '', sea: seaOfSession(sid) || 'main', source: 'legacy', workspace: '', reason: 'legacy-root', stale: false, ageDays: null, staleDays: 30 }
}
