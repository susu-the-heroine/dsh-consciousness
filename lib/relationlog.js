/**
 * 关系历史
 * ========
 *
 * 关系状态机每次现算，算出来就扔——于是"关系是怎么变过来的"没有痕迹。
 * 这一层只做一件事：**每天存一格**，让"咱们"这两个字有曲线。
 *
 * 2026-12-28：按海存（注入层 P0「全局共享」收口）。
 *   main → ~/.dsh/consciousness-relation.json（旧全局，行为不变）
 *   非 main → <root>/seas/<sea>/relation.json（没有就是空账，绝不回退去读 main 的）
 *
 * 传 sea 的写法（三种都认）：
 *   readHistory('alpha', { root }) / readHistory({ sea: 'alpha', root })
 *   recordToday(stat, now, 'alpha', { root }) / recordToday(stat, now, { sea: 'alpha', root })
 *   recentHistory(14, { sea: 'alpha', root })
 * 不传 sea、也没给 sid/env 海标记 → main 旧全局（旧调用不变）。
 */
import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { relationScore, stageOf, trustOf, STAGES } from './relation.js'
import { HOME } from './paths.js'
import { localDay } from './day.js'
import { renameRetry } from './rename-retry.js'   // Windows 上目标被占用会 EPERM
import { isSafeSeaName, resolveRoot } from './fusion-root.js'
import { activeSeaFor } from './fusion-heart.js'

const MAIN_SEA = 'main'

/** main 的旧全局文件（旧调用 readHistory()/recordToday(stat, now) 走这里）。 */
function mainFile() {
  return join(HOME, '.dsh', 'consciousness-relation.json')
}

export const KEEP_DAYS = 400

function rootOf(o) {
  try {
    if (o && o.root != null && o.root !== '') return String(o.root)
    const env = (o && o.env && typeof o.env === 'object') ? o.env : process.env
    return resolveRoot(env)
  } catch {
    return ''
  }
}

/** 解析这次操作哪个海：显式 sea > opts/input 里的 sea > sid/env 上下文（activeSeaFor）> main。 */
function resolveCtx(seaOrOpts, opts) {
  let o = (opts && typeof opts === 'object') ? opts : (typeof opts === 'string' && opts ? { root: opts } : {})
  let s = seaOrOpts
  if (s && typeof s === 'object') { o = { ...s, ...o }; s = o.sea }
  if ((s == null || String(s).trim() === '') && o.sea != null) s = o.sea
  const explicit = s != null && String(s).trim() !== ''
  let name = explicit ? String(s).trim() : ''
  if (!name) {
    const hasCtx = o.sid != null || o.windowId != null || o.sessionId != null || o.seaForSession
      || (o.env && (o.env.C2_CURRENT_SEA || o.env.DSH_SEA || o.env.DSH_SESSION_ID || o.env.C2_SESSION_ID))
    if (hasCtx) {
      try {
        name = activeSeaFor({
          root: o.root,
          sid: o.sid || o.windowId || o.sessionId,
          env: o.env,
          seaForSession: o.seaForSession,
        }) || ''
      } catch { name = '' }
    }
  }
  if (!name) name = MAIN_SEA
  return { sea: name, explicit, valid: isSafeSeaName(name), root: rootOf(o), opts: o }
}

/**
 * 某片海的关系历史文件路径。
 *   relationPath()              → main 旧全局文件（旧行为）
 *   relationPath('alpha', { root }) → <root>/seas/alpha/relation.json
 *   relationPath({ sea, root }) → 按上下文解析
 * 非法海名返回 ''（不抛、不读写）。
 */
export function relationPath(sea, opts) {
  const c = resolveCtx(sea, opts)
  if (!c.valid) return ''
  if (c.sea === MAIN_SEA) return mainFile()
  if (!c.root) return ''
  return join(c.root, 'seas', c.sea, 'relation.json')
}

function blank() {
  return { version: 1, days: {} }
}

function readAt(p) {
  try {
    if (!p || !existsSync(p)) return blank()
    const raw = JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, ''))
    if (!raw || !raw.days) return blank()
    return { ...blank(), ...raw }
  } catch {
    return blank()
  }
}

function writeAt(p, h) {
  try {
    if (!p) return false
    mkdirSync(dirname(p), { recursive: true })
    const tmp = p + '.tmp'
    writeFileSync(tmp, JSON.stringify(h), 'utf8')
    renameRetry(tmp, p)
    return true
  } catch {
    return false
  }
}

/** 读某片海的关系历史（不传 sea → main 旧全局）。 */
export function readHistory(sea, opts) {
  return readAt(relationPath(sea, opts))
}

// 2026-12-04：这个本地日期拼法和 day.js 的 localDay 是同一件事，收成一处（那边还处理了空值）。
function dayKey(ts) {
  return localDay(Number(ts) || Date.now())
}

/**
 * 存今天这一格（同一天重复调用只覆盖，不会写多条）。
 * 第三参可以是海名，也可以是 { sea, root }；不传 → main 旧全局（旧行为不变）。
 */
export function recordToday(stat, now, sea, opts) {
  const t = Number(now) || Date.now()
  // 2026-11-20：下面直接取 stat.events——stat 没传（第一次跑、或者读不出数据）时直接抛。
  // 另外三个函数都能吃空，就这一行不能。先兜成空对象。
  const s = stat || {}
  const p = relationPath(sea, opts)
  if (!p) return false
  const h = readAt(p)
  const day = dayKey(t)
  h.days[day] = {
    score: relationScore(s),
    stage: stageOf(s),
    trust: trustOf(s),
    events: Number(s.events) || 0,
    kept: Number(s.kept) || 0,
    broken: Number(s.broken) || 0,
    at: t,
  }
  const keys = Object.keys(h.days).sort()
  if (keys.length > KEEP_DAYS) for (const k of keys.slice(0, keys.length - KEEP_DAYS)) delete h.days[k]
  return writeAt(p, h)
}

/** 最近 n 天，按日期正序（不传 sea → main 旧全局）。 */
export function recentHistory(n, sea, opts) {
  const h = readAt(relationPath(sea, opts))
  const keys = Object.keys(h.days).sort()
  return keys.slice(-Math.max(1, Number(n) || 14)).map((k) => ({ day: k, ...h.days[k] }))
}

/** 一句话：这段关系是怎么走到今天的 */
export function describeHistory(days) {
  if (!days || days.length < 2) return ''
  const first = days[0]
  const last = days[days.length - 1]
  if (first.stage === last.stage) {
    const delta = Number(last.score || 0) - Number(first.score || 0)
    if (delta > 1) return '还是' + last.stage + '，但比前几天近了一点'
    if (delta < -1) return '还是' + last.stage + '，但比前几天远了一点'
    return ''
  }
  const i0 = STAGES.indexOf(first.stage)
  const i1 = STAGES.indexOf(last.stage)
  return i1 > i0
    ? '从' + first.stage + '走到了' + last.stage
    : '从' + first.stage + '退回了' + last.stage
}
