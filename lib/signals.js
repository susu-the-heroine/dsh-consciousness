/**
 * T-P2-05 · 成功信号拆分与记忆数学（A1/A4 / 认知 M1–M5）
 * =====================================================
 * 把过去混成一个 `recallCount` 的东西拆成五个能分别统计的信号：
 *   exposure  = 被注入/展示（pick-log 里 core/rel/recent/pair 的卡；不算评估检索）
 *   hit       = 系统检索命中（memory_search review=true；只算访问热度，不再当“记住”）
 *   used      = 被答复引用（来源条 source-bar 的 ids；来源条开时才有）
 *   confirmed = 用户确认 / 证据核对（memory_confirm；也走独立回忆，会涨稳定度）
 *   lapse     = 否定/答错/无据/被纠正（memory_doubt / factKey 改口；失败分支见 reinforce.lapsePoint）
 *
 * 三个硬口径：
 *   1) `review=true` 只是访问热度（hit），不动 strength / recallCount / arousal；
 *      只有 confirmed 才进“记忆证据”（growStability / recallCount）。
 *   2) `recallCount` 不再混 refresh：每日 tick 的 refresh 写 `refreshCount`/`lastRefreshAt`；
 *      旧 `recallCount`（检索命中 + refresh 混在一起）第一次碰到时迁到 `legacyRecallCount`，
 *      `recallCount` 只留 confirmed 次数（`C2_SIGNAL_SPLIT=0` 可关迁移，保留旧值）。
 *   3) 四时钟分开：复核 SLA（内部，不进用户提醒）/ 承诺 due / 旧卡自然重遇 / 身份更新；
 *      用户侧每会话 ≤1、同卡冷却 7 天，由 `roundClocks()` 的闸统一管。
 *
 * 只读默认：本模块不主动写 live；写事件只在调用方显式给 root/sea 时发生。
 * 不引新依赖；不调模型；不存正文（signals.jsonl 只有 id/信号/原因/时间）。
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { resolveRoot, layoutFor, readJson, writeJsonAtomic, homeFromEnv, isSafeSeaName } from './fusion-root.js'
import { canActivelyMention, isActiveSensitive } from './mention-gate.js'
import { promiseTriggers, promiseTriggerLines } from './promise-trigger.js'

export const DAY = 24 * 3600 * 1000
export const SIGNAL_SCHEMA = 2
export const SIGNALS = Object.freeze(['exposure', 'hit', 'used', 'confirmed', 'lapse'])
export const SIGNAL_FIELD = Object.freeze({
  exposure: 'exposureCount', hit: 'hitCount', used: 'usedCount', confirmed: 'confirmedCount', lapse: 'lapseCount',
})
export const SIGNAL_AT = Object.freeze({
  exposure: 'lastExposureAt', hit: 'lastHitAt', used: 'lastUsedAt', confirmed: 'lastConfirmedAt', lapse: 'lastLapseAt',
})
export const LAPSE_REASONS = Object.freeze(['doubt', 'wrong', 'no-evidence', 'corrected'])
export const CLOCK_COOLDOWN_MS = 7 * DAY
export const CLOCKS = Object.freeze(['reviewSla', 'promiseDue', 'oldCardReencounter', 'identityUpdate'])
export const CLOCK_SURFACE = Object.freeze({ reviewSla: 'internal', promiseDue: 'user', oldCardReencounter: 'user', identityUpdate: 'ask-user' })
export const EVAL_REVIEW = false
/** 默认 tick（pure 纯衰减）：strength 每日 ×0.97；回退口径 current 的旧期望仍记在这里供对照。 */
export const TICK_EXPECTED_DAILY_FACTOR = 0.97
export const TICK_EXPECTED_DAILY_FACTOR_CURRENT = 0.97 * ((1 - 0.08) + 0.08 * 1.6)

const clamp01 = (x) => Math.max(0, Math.min(1, Number(x) || 0))
const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0)
const ms = (v) => {
  if (v == null || v === '') return 0
  if (typeof v === 'number') return Number.isFinite(v) ? (v > 0 && v < 1e11 ? v * 1000 : v) : 0
  const t = Date.parse(String(v))
  return Number.isFinite(t) ? t : 0
}
const iso = (t) => new Date(Number(t) || Date.now()).toISOString()
function safeSea(sea) { const s = String(sea == null || sea === '' ? 'main' : sea); return isSafeSeaName(s) ? s : 'main' }
function rootOf(opts = {}) { return opts.root || resolveRoot(opts.env || process.env) }

/* ========================================================================== *
 * 一、五信号计数（卡字段）与旧 recallCount 拆分
 * ========================================================================== */

export function emptySignalCounts() {
  return { exposure: 0, hit: 0, used: 0, confirmed: 0, lapse: 0 }
}

/** 旧卡上还没拆过的 recallCount 是“检索命中 + 8% refresh”的混合数；拆过的看 legacyRecallCount。 */
export function legacyRecallOf(p) {
  if (!p || typeof p !== 'object') return 0
  if (Number(p.signalSchema) >= SIGNAL_SCHEMA) return n(p.legacyRecallCount)
  return n(p.recallCount)
}

export function countersOf(p) {
  const out = emptySignalCounts()
  for (const k of SIGNALS) out[k] = n(p && p[SIGNAL_FIELD[k]])
  out.recallCount = n(p && p.recallCount)
  out.legacyRecallCount = legacyRecallOf(p)
  out.schema = n(p && p.signalSchema)
  return out
}

/**
 * 旧卡拆分：`recallCount`（混合）→ `legacyRecallCount`；`recallCount` 只留 confirmed 次数。
 * 幂等；`C2_SIGNAL_SPLIT=0` 时不迁（回退口径：保留旧值，新计数照记，只是仍混着）。
 * @returns {{id:number, legacy:number, recallAfter:number}|null} 没拆/已拆返回 null
 */
export function splitLegacyRecall(p, { now = Date.now() } = {}) {
  if (!p || typeof p !== 'object') return null
  if (Number(p.signalSchema) >= SIGNAL_SCHEMA) return null
  if (String(process.env.C2_SIGNAL_SPLIT || '') === '0') return null
  const legacy = n(p.recallCount)
  p.legacyRecallCount = legacy
  p.exposureCount = n(p.exposureCount)
  p.hitCount = n(p.hitCount)
  p.usedCount = n(p.usedCount)
  p.confirmedCount = n(p.confirmedCount)
  p.lapseCount = n(p.lapseCount)
  p.recallCount = p.confirmedCount
  p.signalSchema = SIGNAL_SCHEMA
  p.signalSplitAt = Number(now) || Date.now()
  return { id: n(p.id), legacy, recallAfter: p.recallCount }
}

/** 批量拆分（只读干跑默认；tick 里传 dryRun:false 才写）。 */
export function splitLegacyCounters(points, { now = Date.now(), dryRun = true } = {}) {
  const list = Array.isArray(points) ? points : []
  const out = { cards: list.length, already: 0, split: 0, skippedEnv: false, legacyTotal: 0, legacyMax: 0, legacyGt40: 0, recallBeforeGt1: 0, recallAfterGt1: 0 }
  if (String(process.env.C2_SIGNAL_SPLIT || '') === '0') out.skippedEnv = true
  for (const p of list) {
    if (!p || typeof p !== 'object') continue
    const wasSplit = Number(p.signalSchema) >= SIGNAL_SCHEMA
    const before = wasSplit ? n(p.legacyRecallCount) : n(p.recallCount)
    if (wasSplit) out.already++
    out.legacyTotal += before
    if (before > out.legacyMax) out.legacyMax = before
    if (before > 40) out.legacyGt40++
    if (wasSplit ? n(p.recallCount) > 1 : before > 1) out.recallBeforeGt1++
    if (!wasSplit && !dryRun) {
      const r = splitLegacyRecall(p, { now })
      if (r) out.split++
    } else if (!wasSplit && out.skippedEnv) {
      // 不迁：recall 仍按旧值算
      if (before > 1) out.recallBeforeGt1 = out.recallBeforeGt1
    }
    const after = wasSplit ? n(p.recallCount) : (out.skippedEnv ? before : n(p.confirmedCount))
    if (after > 1) out.recallAfterGt1++
  }
  return out
}

/** 记录一条信号到卡上（纯内存；不写盘、不写正文）。返回 {signal, count}。 */
export function recordCardSignal(p, signal, { at = Date.now(), count = 1, reason = '' } = {}) {
  const sig = String(signal || '')
  if (!p || typeof p !== 'object' || !SIGNALS.includes(sig)) return null
  const t = Number(at) || Date.now()
  splitLegacyRecall(p, { now: t })
  const c = Math.max(1, Math.floor(Number(count) || 1))
  p[SIGNAL_FIELD[sig]] = n(p[SIGNAL_FIELD[sig]]) + c
  p[SIGNAL_AT[sig]] = Math.max(n(p[SIGNAL_AT[sig]]), t)
  if (sig === 'confirmed') p.recallCount = n(p.confirmedCount)
  if (sig === 'lapse' && reason) p.lapseReason = String(reason).slice(0, 40)
  return { signal: sig, count: p[SIGNAL_FIELD[sig]] }
}

/** 记事件行到 `<root>/seas/<sea>/signals.jsonl`（只在显式给 sea 时落；不存正文）。 */
export function signalEventsPath(root, sea = 'main') {
  return join(layoutFor(rootOf({ root }), safeSea(sea)).evidence, 'signals.jsonl')
}

export function appendSignalEvent({ root, sea = 'main', at = Date.now(), id = 0, signal = '', count = 1, reason = '', via = '' } = {}) {
  if (!root || !SIGNALS.includes(String(signal))) return null
  const s = safeSea(sea)
  try {
    const p = signalEventsPath(root, s)
    mkdirSync(dirname(p), { recursive: true })
    try { if (existsSync(p) && statSync(p).size > 8 * 1024 * 1024) renameSync(p, p + '.1') } catch {}
    const row = { t: Number(at) || Date.now(), sea: s, id: n(id), sig: String(signal), n: Math.max(1, Number(count) || 1) }
    if (reason) row.reason = String(reason).slice(0, 40)
    if (via) row.via = String(via).slice(0, 24)
    appendFileSync(p, JSON.stringify(row) + '\n', 'utf8')
    return row
  } catch { return null }
}

export function readSignalEvents(root, sea = 'main', { limit = 0 } = {}) {
  try {
    const p = signalEventsPath(root, sea)
    if (!existsSync(p)) return []
    const rows = readFileSync(p, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
    const lim = Math.floor(Number(limit) || 0)
    return lim > 0 ? rows.slice(-lim) : rows
  } catch { return [] }
}

/**
 * 记一条信号：卡字段 +（给了 sea 且 persist!==false 时）事件行。
 * 不给 sea 时只记卡字段（避免在不知道海的地方写错 events 文件）。
 */
export function recordSignal(p, signal, opts = {}) {
  const r = recordCardSignal(p, signal, opts)
  if (!r) return null
  if (opts && opts.sea && opts.persist !== false) {
    try {
      appendSignalEvent({
        root: opts.root || resolveRoot(opts.env || process.env), sea: opts.sea, at: opts.at,
        id: p && p.id, signal, count: 1, reason: opts.reason || '', via: opts.via || '',
      })
    } catch {}
  }
  return r
}

/**
 * 卡片信号 + 事件日志合并统计（只读）。
 * @returns {{totals:object, cardsWith:object, cards:number, events:number, byCard:Record<string,object>}}
 */
export function signalStats({ points = [], root = null, sea = 'main', includeEvents = true } = {}) {
  const list = Array.isArray(points) ? points : []
  const totals = emptySignalCounts()
  const cardsWith = emptySignalCounts()
  const byCard = {}
  for (const p of list) {
    if (!p || typeof p !== 'object') continue
    const id = n(p.id)
    for (const k of SIGNALS) {
      const v = n(p[SIGNAL_FIELD[k]])
      if (!v) continue
      totals[k] += v
      cardsWith[k]++
      if (id) {
        if (!byCard[id]) byCard[id] = emptySignalCounts()
        byCard[id][k] += v
      }
    }
  }
  let events = 0
  if (includeEvents && root) {
    const rows = readSignalEvents(root, sea)
    events = rows.length
    for (const r of rows) {
      if (!r || !SIGNALS.includes(String(r.sig))) continue
      const c = Math.max(1, Number(r.n) || 1)
      totals[r.sig] += c
      if (r.id) {
        const id = n(r.id)
        if (!byCard[id]) byCard[id] = emptySignalCounts()
        byCard[id][r.sig] += c
      }
    }
  }
  return { totals, cardsWith, cards: list.length, events, byCard }
}

/* ========================================================================== *
 * 二、从已有日志回补信号（不碰 inject.js / tools.js）
 *   exposure ← pick-log（只算注入行，src!=='tool'；评估检索不算曝光）
 *   used     ← audit source-bar 行 ids
 *   confirmed← audit memory-confirm / memory-confirm-sentence
 *   lapse    ← audit memory-doubt / memory-doubt-sentence
 * ========================================================================== */

const PICK_LOG_GLOBAL = 'consciousness-pick-log.jsonl'
const AUDIT_BASES = ['consciousness-audit.log', 'consciousness-audit.log.1', 'consciousness-audit.log.2', 'consciousness-audit.log.3', 'consciousness-audit.log.4', 'consciousness-audit.log.5']
const MAX_EVENT_ROWS = 20000

function readJsonlFile(p) {
  try {
    if (!existsSync(p)) return []
    const raw = readFileSync(p, 'utf8')
    const out = []
    const lines = raw.split(/\r?\n/)
    for (const l of lines) {
      if (!l) continue
      try { out.push(JSON.parse(l)) } catch {}
    }
    return out
  } catch { return [] }
}

/** 读 pick-log（全局 + 本海私有）；只保留本海注入行（排除 memory_search 写的 src:'tool' 评估行）。 */
export function readInjectionPickRows({ home = homeFromEnv(), sea = 'main' } = {}) {
  const s = safeSea(sea)
  const h = String(home || homeFromEnv())
  const files = [join(h, '.dsh', PICK_LOG_GLOBAL), join(h, '.dsh', 'consciousness', 'seas', s, 'pick-log.jsonl')]
  const rows = []
  for (const f of files) {
    for (const r of readJsonlFile(f)) {
      if (!r || typeof r !== 'object') continue
      if (r.sea && String(r.sea) !== s) continue
      if (String(r.src || '') === 'tool') continue
      rows.push(r)
    }
  }
  rows.sort((a, b) => n(a.at) - n(b.at))
  return rows
}

function idsOfPickRow(r) {
  const out = []
  const seen = new Set()
  for (const key of ['core', 'rel', 'recent', 'pair']) {
    for (const x of (Array.isArray(r && r[key]) ? r[key] : [])) {
      const id = n(x && typeof x === 'object' ? x.id : x)
      if (!id || seen.has(id)) continue
      seen.add(id)
      out.push(id)
    }
  }
  return out
}

/** 曝光：同一行里一张卡只算一次；返回 {byId, byIdAt, rows, events, maxAt}。 */
export function exposureFromPickLog({ home = homeFromEnv(), sea = 'main', rows = null, since = 0 } = {}) {
  const all = Array.isArray(rows) ? rows : readInjectionPickRows({ home, sea })
  const byId = {}
  const byIdAt = {}
  let events = 0
  let maxAt = n(since)
  for (const r of all) {
    const at = n(r && r.at)
    if (!at || at <= n(since)) continue
    if (at > maxAt) maxAt = at
    for (const id of idsOfPickRow(r)) {
      byId[id] = (byId[id] || 0) + 1
      byIdAt[id] = Math.max(byIdAt[id] || 0, at)
      events++
    }
  }
  return { byId, byIdAt, rows: all.length, events, maxAt }
}

/** 读 audit 日志（含轮转；旧的在前）。只保留本海。 */
export function readAuditRows({ home = homeFromEnv(), sea = 'main', since = 0 } = {}) {
  const s = safeSea(sea)
  const h = String(home || homeFromEnv())
  const files = AUDIT_BASES.map((b) => join(h, '.dsh', b)).filter((f) => existsSync(f))
  // 轮转文件 .4/.3/.2/.1 比主文件旧：按编号倒序读，再读主文件
  const ordered = files.slice().sort((a, b) => {
    const rank = (p) => { const m = p.match(/\.(\d+)$/); return m ? Number(m[1]) : 0 }
    return rank(b) - rank(a)
  })
  const rows = []
  for (const f of ordered) {
    for (const r of readJsonlFile(f)) {
      if (!r || typeof r !== 'object') continue
      if (r.sea && String(r.sea) !== s) continue
      const t = n(r.t)
      if (t && t <= n(since)) continue
      rows.push(r)
    }
  }
  rows.sort((a, b) => n(a.t) - n(b.t))
  if (rows.length > MAX_EVENT_ROWS) return rows.slice(-MAX_EVENT_ROWS)
  return rows
}

/**
 * 日志回补汇总：exposure / used / confirmed / lapse 各自 byId + 最后时间。
 * 只读，不改卡。
 */
export function logDerivedSignals({ root = null, sea = 'main', home = homeFromEnv(), since = 0 } = {}) {
  const s = safeSea(sea)
  const h = String(home || homeFromEnv())
  const pickRows = readInjectionPickRows({ home: h, sea: s }).filter((r) => n(r.at) > n(since))
  const exp = exposureFromPickLog({ home: h, sea: s, rows: pickRows, since })
  const audit = readAuditRows({ home: h, sea: s, since })
  const used = {}, usedAt = {}, confirmed = {}, confirmedAt = {}, lapse = {}, lapseAt = {}
  let usedRows = 0, confirmRows = 0, lapseRows = 0
  for (const r of audit) {
    const k = String(r.k || '')
    const t = n(r.t)
    if (k === 'source-bar') {
      let any = false
      for (const x of (Array.isArray(r.ids) ? r.ids : [])) {
        const id = n(x)
        if (!id) continue
        used[id] = (used[id] || 0) + 1
        usedAt[id] = Math.max(usedAt[id] || 0, t)
        any = true
      }
      if (any) usedRows++
    } else if (k === 'memory-confirm' || k === 'memory-confirm-sentence') {
      const id = n(r.id)
      if (!id) continue
      confirmed[id] = (confirmed[id] || 0) + 1
      confirmedAt[id] = Math.max(confirmedAt[id] || 0, t)
      confirmRows++
    } else if (k === 'memory-doubt' || k === 'memory-doubt-sentence') {
      const id = n(r.id)
      if (!id) continue
      lapse[id] = (lapse[id] || 0) + 1
      lapseAt[id] = Math.max(lapseAt[id] || 0, t)
      lapseRows++
    }
  }
  return {
    exposure: { byId: exp.byId, byIdAt: exp.byIdAt, rows: pickRows.length, events: exp.events, maxAt: exp.maxAt },
    used: { byId: used, byIdAt: usedAt, rows: usedRows },
    confirmed: { byId: confirmed, byIdAt: confirmedAt, rows: confirmRows },
    lapse: { byId: lapse, byIdAt: lapseAt, rows: lapseRows },
    auditRows: audit.length,
  }
}

function importStatePath(root, sea = 'main') {
  return join(rootOf({ root }), 'state', 'signals', safeSea(sea) + '-import.json')
}
export function readImportState(root, sea = 'main') {
  try { return readJson(importStatePath(root, sea), {}) || {} } catch { return {} }
}
export function saveImportState(root, sea, state) {
  try { writeJsonAtomic(importStatePath(root, sea), state) } catch {}
}

/**
 * 把日志里还没回补的信号写进卡字段（不改 strength、不改正文）。
 * 幂等：按每类日志的 maxAt 记 state；dryRun 不改卡/不写 state。
 * 返回 {applied, planned, state, dryRun}。
 */
export function importEventsFromLogs({
  root = null, sea = 'main', home = homeFromEnv(), points = [], now = Date.now(),
  dryRun = false, signals = null, audit = true, pick = true, saveState = true,
} = {}) {
  const r = root || resolveRoot()
  const s = safeSea(sea)
  const list = Array.isArray(points) ? points : []
  const byId = new Map()
  for (const p of list) { const id = n(p && p.id); if (id) byId.set(id, p) }
  const st = readImportState(r, s)
  const want = Array.isArray(signals) && signals.length ? new Set(signals) : new Set(['exposure', 'used', 'confirmed', 'lapse'])
  const apply = new Map() // "id|sig" -> {count, at}
  const bump = (id, sig, count, at) => {
    if (!id || !count || !byId.has(id)) return
    const key = id + '|' + sig
    const cur = apply.get(key) || { count: 0, at: 0 }
    cur.count += count
    cur.at = Math.max(cur.at || 0, n(at))
    apply.set(key, cur)
  }
  const planned = { exposure: 0, used: 0, confirmed: 0, lapse: 0 }
  let pickMaxAt = n(st.lastPickLogAt)
  let auditMaxAt = n(st.lastAuditAt)
  if (pick && want.has('exposure')) {
    const rows = readInjectionPickRows({ home, sea: s }).filter((row) => n(row.at) > n(st.lastPickLogAt))
    const exp = exposureFromPickLog({ home, sea: s, rows, since: n(st.lastPickLogAt) })
    for (const [id, c] of Object.entries(exp.byId)) { bump(n(id), 'exposure', c, exp.byIdAt[id]); planned.exposure += c }
    pickMaxAt = Math.max(pickMaxAt, exp.maxAt)
  }
  if (audit) {
    const rows = readAuditRows({ home, sea: s, since: n(st.lastAuditAt) })
    const sets = { used: {}, usedAt: {}, confirmed: {}, confirmedAt: {}, lapse: {}, lapseAt: {} }
    for (const row of rows) {
      const k = String(row.k || '')
      const t = n(row.t)
      if (t > auditMaxAt) auditMaxAt = t
      if (k === 'source-bar' && want.has('used')) {
        for (const x of (Array.isArray(row.ids) ? row.ids : [])) {
          const id = n(x); if (!id) continue
          sets.used[id] = (sets.used[id] || 0) + 1
          sets.usedAt[id] = Math.max(sets.usedAt[id] || 0, t)
        }
      } else if (k === 'memory-confirm' || k === 'memory-confirm-sentence') {
        if (!want.has('confirmed')) continue
        const id = n(row.id); if (!id) continue
        sets.confirmed[id] = (sets.confirmed[id] || 0) + 1
        sets.confirmedAt[id] = Math.max(sets.confirmedAt[id] || 0, t)
      } else if (k === 'memory-doubt' || k === 'memory-doubt-sentence') {
        if (!want.has('lapse')) continue
        const id = n(row.id); if (!id) continue
        sets.lapse[id] = (sets.lapse[id] || 0) + 1
        sets.lapseAt[id] = Math.max(sets.lapseAt[id] || 0, t)
      }
    }
    for (const sig of ['used', 'confirmed', 'lapse']) {
      if (!want.has(sig)) continue
      for (const [id, c] of Object.entries(sets[sig])) { bump(n(id), sig, c, sets[sig + 'At'][id]); planned[sig] += c }
    }
  }
  const applied = { exposure: 0, used: 0, confirmed: 0, lapse: 0, cards: 0 }
  if (!dryRun) {
    for (const [key, v] of apply) {
      const [ids, sig] = key.split('|')
      const p = byId.get(n(ids))
      if (!p) continue
      const r0 = recordCardSignal(p, sig, { at: v.at || n(now), count: v.count, reason: sig === 'lapse' ? 'doubt' : '' })
      if (r0) { applied[sig] += v.count; applied.cards++ }
    }
    const next = { ...st, v: 1, sea: s, lastPickLogAt: pickMaxAt, lastAuditAt: auditMaxAt, updatedAt: iso(now) }
    if (saveState) saveImportState(r, s, next)
    return { applied, planned, state: next, dryRun: false, cards: list.length }
  }
  return {
    applied: { exposure: 0, used: 0, confirmed: 0, lapse: 0, cards: 0 },
    planned,
    wouldApply: Object.fromEntries([...apply.entries()].slice(0, 20).map(([k, v]) => [k, v])),
    state: { ...st, lastPickLogAt: pickMaxAt, lastAuditAt: auditMaxAt },
    dryRun: true,
    cards: list.length,
  }
}

/* ========================================================================== *
 * 三、四时钟（分开算；用户侧每会话 ≤1、同卡冷却 7 天）
 * ========================================================================== */

const STOP2 = new Set(['那个', '这个', '什么', '怎么', '我们', '咱们', '时候', '事情', '东西', '一下', '可以', '不是', '就是', '还是', '然后', '现在', '真的', '没有', '一个', '之后', '之前', '已经', '以后', '今天', '明天', '昨天'])
function bigrams(s) {
  const t = String(s == null ? '' : s).toLowerCase().replace(/[^\u4e00-\u9fa5a-z0-9]/g, ' ')
  const out = new Set()
  for (const run of t.split(/\s+/)) {
    if (/^[a-z0-9]+$/.test(run) && run.length >= 2) out.add(run)
    for (let i = 0; i + 2 <= run.length; i++) {
      const g = run.slice(i, i + 2)
      if (!STOP2.has(g)) out.add(g)
    }
  }
  return out
}
function contextHit(p, query) {
  const q = String(query || '').trim()
  if (!q) return { hit: true, why: 'no-query' }
  const ents = (Array.isArray(p.entities) ? p.entities : []).map((x) => String(x || '').trim()).filter((x) => x.length >= 2)
  for (const e of ents) if (q.includes(e)) return { hit: true, why: 'entity' }
  const qg = bigrams(q)
  if (!qg.size) return { hit: true, why: 'short-query' }
  const pg = bigrams([p.title, p.alias, ...(Array.isArray(p.entities) ? p.entities : []), String(p.text || '').slice(0, 240)].map((x) => (Array.isArray(x) ? x.join(' ') : x)).join(' '))
  let shared = 0
  for (const g of qg) if (pg.has(g)) shared++
  if (shared >= 1) return { hit: true, why: 'bigram:' + shared }
  return { hit: false, why: 'no-context' }
}

/** 复核 SLA（内部钟）：冲突/待复核 7d、未结/边界/规矩 30d、弱证据关系 45d、旧值 60d。不进用户提醒。 */
export const REVIEW_SLA_DAYS = Object.freeze({ conflict: 7, needsReview: 7, open: 30, rule: 30, boundary: 30, relation: 45, oldValue: 60 })

function reviewSlaOf(p, now) {
  if (!p || typeof p !== 'object') return null
  if (p.dead || p.archived || p.quarantined) return null
  const born = n(p.born || p.addedAt || p.createdAt)
  const nrAt = n(p.needsReview && typeof p.needsReview === 'object' ? p.needsReview.at : (p.needsReview ? (p.reviewedAt || born) : 0))
  if (p.needsReview) return { kind: 'needsReview', days: 7, base: nrAt || born, why: '待复核挂了 7 天' }
  if (Array.isArray(p.conflictWith) && p.conflictWith.length) return { kind: 'conflict', days: 7, base: born, why: '冲突未解 7 天' }
  if (p.validUntil || p.supersededBy) return { kind: 'oldValue', days: 60, base: n(p.validUntil) || born, why: '旧值留档 60 天' }
  // 边界/钉住永不自动退：只有钉住的才进 30 天复核（不把所有规矩卡都算到期，否则天天上百条告警）
  if (p.pinned === true || p.pinnedWhy) return { kind: 'boundary', days: 30, base: Math.max(born, n(p.reviewedAt)), why: '钉住/边界 30 天复核（永不自动退）' }
  if (p.open === true) return { kind: 'open', days: 30, base: born, why: '未结 30 天复核' }
  const isRel = p.kind === 'self' || p.kind === 'setting'
  const weak = !(p.evidenceRef && p.evidenceRef.file) || n(p.confidence) < 0.8
  if (isRel && weak) return { kind: 'relation', days: 45, base: born, why: '关系/自述证据弱，45 天复核' }
  return null
}

/**
 * 钟 1 · 复核 SLA（只给内部/面板；`surface:'internal'`，不参与用户侧提醒）。
 * 这是信任维护，不是 FSRS 复习；到期不自动退、不自动关。
 */
export function reviewSlaClock({ points = [], now = Date.now(), includeScheduled = false } = {}) {
  const t = Number(now) || Date.now()
  const items = []
  for (const p of (Array.isArray(points) ? points : [])) {
    const s = reviewSlaOf(p, t)
    if (!s || !s.base) continue
    const due = s.base + s.days * DAY
    const state = due <= t ? 'overdue' : (due - t <= 7 * DAY ? 'due_soon' : 'scheduled')
    if (!includeScheduled && state === 'scheduled') continue
    items.push({
      clock: 'reviewSla', id: n(p.id), kind: s.kind, slaDays: s.days, base: s.base, due, state,
      reason: s.why, surface: 'internal', userFacing: false,
    })
  }
  items.sort((a, b) => a.due - b.due || a.id - b.id)
  return {
    items,
    total: items.length,
    overdue: items.filter((x) => x.state === 'overdue').length,
    dueSoon: items.filter((x) => x.state === 'due_soon').length,
    surface: 'internal',
    note: '只进内部/面板复核视图；不进用户日提醒、不自动退不自动关',
  }
}

/**
 * 钟 2 · 承诺 due（C17 既有语义复用：due±1 / overdue / context / stale）。
 * due/overdue 不做卡冷却（前瞻记忆以不漏为先）；context/stale 走 7 天卡冷却；每会话 ≤1。
 */
export function promiseDueClock({ points = [], query = '', now = Date.now() } = {}) {
  const t = Number(now) || Date.now()
  let r = { triggers: [], openN: 0, dueN: 0 }
  try { r = promiseTriggers({ points: Array.isArray(points) ? points : [], query: String(query || ''), now: t }) } catch {}
  const items = (r.triggers || []).map((x) => {
    const kinds = Array.isArray(x.kinds) ? x.kinds : []
    const urgent = kinds.includes('overdue') || kinds.includes('due')
    return {
      clock: 'promiseDue', id: n(x.id), kinds, due: x.due || null, who: x.who || '',
      title: String(x.title || '').slice(0, 40), matched: x.matched || [],
      urgent, priority: kinds.includes('overdue') ? 0 : kinds.includes('due') ? 1 : kinds.includes('context') ? 2 : 3,
      surface: 'user', userFacing: true, exemptCardCooldown: urgent,
    }
  }).sort((a, b) => a.priority - b.priority || a.id - b.id)
  return {
    items, total: items.length, openN: r.openN || 0, dueN: r.dueN || 0,
    surface: 'user', maxPerSession: 1,
    note: 'due/overdue 不因卡冷却漏掉；context/stale 7 天冷却；只提醒不催；每会话 ≤1',
  }
}

/**
 * 钟 3 · 旧卡自然重遇：只在聊到相关语境时、距上次 ≥7 天、高价值/有原话、且过主动提及闸。
 * 不设 due、不主动考、可拒；每会话 ≤1；同卡冷却 7 天。
 */
export function oldCardReencounterClock({ points = [], now = Date.now(), query = '', muted = null, minImp = 0.8 } = {}) {
  const t = Number(now) || Date.now()
  const items = []
  for (const p of (Array.isArray(points) ? points : [])) {
    if (!p || typeof p !== 'object' || p.dead || p.archived || p.quarantined) continue
    // 别的钟的卡不混进来：承诺/规矩/身份/旧值/待复核/未结
    if (p.kind === 'promise' || p.promiseWhat || p.promiseStatus || p.rule === true || p.kind === 'taboo' || p.kind === 'setting' || p.kind === 'self' || p.layer === 'core') continue
    if (p.needsReview || p.validUntil || p.supersededBy || p.open === true) continue
    if (p.kind === 'rule') continue
    const last = Math.max(n(p.lastSeen), n(p.activeMentionAt), n(p.lastReencounterAt))
    const born = n(p.born || p.addedAt)
    // 只算“以前见过、现在重逢”：从没被看过的卡不算重遇（也避免空 lastSeen 的夹具/新卡误触）。
    if (!last || (t - last) < CLOCK_COOLDOWN_MS) continue
    // 复用 H257 主动提及闸（敏感项/停提/7 天冷却/死卡归档）
    let ok = true
    try { ok = canActivelyMention(p, { now: t, muted }) } catch { ok = false }
    if (!ok) continue
    const ctx = contextHit(p, query)
    if (!ctx.hit) continue
    const imp = clamp01(p.imp)
    const hasQuote = !!(p.evidenceRef && p.evidenceRef.file)
    if (!(imp >= Number(minImp) || (hasQuote && imp >= 0.5))) continue
    const days = last ? Math.floor((t - last) / DAY) : Math.floor(Math.max(0, (t - born) / DAY))
    const score = imp * 0.6 + (hasQuote ? 0.2 : 0) + Math.min(0.2, days / 200)
    items.push({
      clock: 'oldCardReencounter', id: n(p.id), title: String(p.title || '').slice(0, 40), imp,
      days, hasQuote, matched: ctx.why, score: Math.round(score * 1000) / 1000,
      surface: 'user', userFacing: true, cooldownMs: CLOCK_COOLDOWN_MS,
      offer: '我这儿还记着一条…要听吗？',
    })
  }
  items.sort((a, b) => b.score - a.score || a.id - b.id)
  return {
    items: items.slice(0, 12), total: items.length, candidates: items.length,
    surface: 'user', maxPerSession: 1, cooldownMs: CLOCK_COOLDOWN_MS,
    note: '不设 due、不主动考；自然重遇才候选；同卡 7 天冷却；每会话 ≤1；可拒',
  }
}

function readIdentityLedger(root, sea, since) {
  const s = safeSea(sea)
  const r = root || resolveRoot()
  const p = s === 'main' ? join(r, 'ledger', 'conservation.jsonl') : join(r, 'seas', s, 'ledger', 'conservation.jsonl')
  const out = []
  for (const row of readJsonlFile(p)) {
    if (!row || String(row.kind || '') !== 'id') continue
    const t = ms(row.at)
    if (!t || t < since) continue
    const code = String(row.code || '')
    if (!/identity-(?:proposal-approved|user-authorized|unregistered-change)|selfwriter|self-write|personawriter|distill/i.test(code)) continue
    out.push({ at: t, code, verdict: row.verdict || 'ok' })
  }
  return out
}

function readIdentityHistory(root, sea, since) {
  const s = safeSea(sea)
  const r = root || resolveRoot()
  const dir = layoutFor(r, s).identity
  const out = []
  for (const f of ['identity.jsonl', 'self.jsonl']) {
    for (const row of readJsonlFile(join(dir, f))) {
      if (!row || typeof row !== 'object') continue
      if (!Array.isArray(row.basis) || !row.basis.length) continue // 只认带依据的显式身份写入，不把自动改写当“身份更新”
      const t = ms(row.at != null ? row.at : (row.t != null ? row.t : row.updatedAt))
      if (!t || t < since) continue
      out.push({ at: t, file: f, basis: Array.isArray(row.basis) ? row.basis.length : 0 })
    }
  }
  return out
}

/**
 * 钟 4 · 身份/self 更新：事件驱动（改口/新证据/冲突/身份写入），不排期、不考。
 * 只确认口径（“我记的是…还作数吗”），不把“考你：你喜欢什么”当身份更新。每会话 ≤1、同卡 7 天冷却。
 */
export function identityUpdateClock({ points = [], root = null, sea = 'main', now = Date.now(), lookbackDays = 14 } = {}) {
  const t = Number(now) || Date.now()
  const since = t - Math.max(1, Number(lookbackDays) || 14) * DAY
  const items = []
  const seen = new Set()
  const push = (it) => {
    const key = (it.id || 'ledger') + '|' + it.reason
    if (seen.has(key)) return
    seen.add(key)
    items.push(it)
  }
  for (const p of (Array.isArray(points) ? points : [])) {
    if (!p || typeof p !== 'object' || p.dead || p.archived) continue
    const isSelf = p.kind === 'self'
    const isProtected = p.kind === 'setting' || p.layer === 'core' || p.rule === true || p.kind === 'taboo'
    if (!isSelf && !isProtected) continue
    const nrAt = n(p.needsReview && typeof p.needsReview === 'object' ? p.needsReview.at : 0)
    // 自述卡：selfAt/identityUpdateAt/改口/待复核都算；其余保护卡只认显式改口/待复核/身份更新，不把“确认过”当身份变更。
    const at = isSelf
      ? Math.max(n(p.selfAt), n(p.identityUpdateAt), n(p.supersededAt), n(p.lastChangedAt), n(p.updatedAt), nrAt, n(p.validUntil))
      : Math.max(n(p.identityUpdateAt), n(p.supersededAt), n(p.lastChangedAt), nrAt, n(p.validUntil))
    if (!at || at < since) continue
    let reason = 'id-changed'
    if (p.needsReview) reason = 'id-conflict'
    else if (p.supersededBy || p.validUntil) reason = 'id-superseded'
    push({
      clock: 'identityUpdate', id: n(p.id), kind: String(p.kind || 'identity'), at, reason,
      title: String(p.title || '').slice(0, 40), surface: 'ask-user', userFacing: true,
      question: '我记的是这条，还作数吗？', cooldownMs: CLOCK_COOLDOWN_MS,
    })
  }
  for (const r of readIdentityLedger(root, sea, since)) {
    push({ clock: 'identityUpdate', id: 0, cooldownId: -1, kind: 'identity', at: r.at, reason: r.code || 'identity-ledger', title: '', surface: 'ask-user', userFacing: true, question: '身份档更新了，这条还作数吗？', cooldownMs: CLOCK_COOLDOWN_MS })
  }
  for (const h of readIdentityHistory(root, sea, since)) {
    push({ clock: 'identityUpdate', id: 0, cooldownId: -2, kind: h.file, at: h.at, reason: 'identity-write:' + h.file, title: '', surface: 'ask-user', userFacing: true, question: '身份/自述更新了，这条还作数吗？', cooldownMs: CLOCK_COOLDOWN_MS })
  }
  items.sort((a, b) => b.at - a.at)
  return {
    items: items.slice(0, 12), total: items.length,
    surface: 'ask-user', maxPerSession: 1, cooldownMs: CLOCK_COOLDOWN_MS,
    note: '事件驱动，不排期、不考；只确认口径；同卡 7 天冷却；每会话 ≤1',
  }
}

/* ---------------------------- 时钟闸（会话/冷却） ---------------------------- */

export function clockStatePath(root, sea = 'main') {
  return join(layoutFor(rootOf({ root }), safeSea(sea)).evidence, 'clock-state.json')
}
export function readClockState(root, sea = 'main') {
  try {
    const j = readJson(clockStatePath(root, sea), null)
    if (!j || typeof j !== 'object') return { v: 1, clocks: {} }
    if (!j.clocks || typeof j.clocks !== 'object') j.clocks = {}
    return j
  } catch { return { v: 1, clocks: {} } }
}
export function writeClockState(root, sea, state) {
  try { writeJsonAtomic(clockStatePath(root, sea), state); return true } catch { return false }
}

/**
 * 能不能在用户侧冒出来：每会话 ≤1（同一 clock + 全局用户侧各 1）+ 同卡冷却 7 天。
 * `reviewSla` 永远拒绝用户侧（internal-only）。
 * @returns {{allow:boolean, reason:string, remainingMs?:number}}
 */
export function canSurfaceClock(clock, { state = null, sessionId = '', cardId = 0, now = Date.now(), cooldownMs = CLOCK_COOLDOWN_MS, exemptCardCooldown = false, maxPerSession = 1 } = {}) {
  const t = Number(now) || Date.now()
  const c = String(clock || '')
  if (!CLOCKS.includes(c)) return { allow: false, reason: 'unknown-clock' }
  if (c === 'reviewSla') return { allow: false, reason: 'internal-only' }
  const st = state && typeof state === 'object' ? state : { v: 1, clocks: {} }
  const ck = (st.clocks && st.clocks[c]) || {}
  const sid = String(sessionId || '')
  if (sid && sid !== 'anon') {
    const used = Number(ck.sessions && ck.sessions[sid] && ck.sessions[sid].n) || 0
    if (used >= Math.max(1, Number(maxPerSession) || 1)) return { allow: false, reason: 'per-session-limit' }
    const userUsed = Number(st.clocks && st.clocks._user && st.clocks._user.sessions && st.clocks._user.sessions[sid] && st.clocks._user.sessions[sid].n) || 0
    if (userUsed >= 1) return { allow: false, reason: 'overall-session-limit' }
  }
  const cid = n(cardId)
  if (cid && !exemptCardCooldown) {
    const last = n(ck.cards && ck.cards[cid])
    if (last && t - last < Number(cooldownMs || CLOCK_COOLDOWN_MS)) {
      return { allow: false, reason: 'card-cooldown', remainingMs: Number(cooldownMs || CLOCK_COOLDOWN_MS) - (t - last) }
    }
  }
  return { allow: true, reason: 'ok' }
}

/** 落一次“这次真冒出来了”：写会话计数 + 卡冷却（reviewSla 不落）。 */
export function markClockSurfaced(clock, { state = null, sessionId = '', cardId = 0, now = Date.now(), root = null, sea = 'main', save = true } = {}) {
  const c = String(clock || '')
  if (!CLOCKS.includes(c) || c === 'reviewSla') return { ok: false, reason: 'internal-only' }
  const t = Number(now) || Date.now()
  const st = state && typeof state === 'object' ? state : { v: 1, clocks: {} }
  if (!st.clocks || typeof st.clocks !== 'object') st.clocks = {}
  if (!st.clocks[c]) st.clocks[c] = { sessions: {}, cards: {} }
  const ck = st.clocks[c]
  if (!ck.sessions) ck.sessions = {}
  if (!ck.cards) ck.cards = {}
  const sid = String(sessionId || 'anon')
  ck.sessions[sid] = { at: t, n: (Number(ck.sessions[sid] && ck.sessions[sid].n) || 0) + 1, id: n(cardId) }
  if (n(cardId)) ck.cards[n(cardId)] = t
  // 全局用户侧会话计数（四钟合计每会话 ≤1）
  if (!st.clocks._user) st.clocks._user = { sessions: {} }
  if (!st.clocks._user.sessions) st.clocks._user.sessions = {}
  st.clocks._user.sessions[sid] = { at: t, n: (Number(st.clocks._user.sessions[sid] && st.clocks._user.sessions[sid].n) || 0) + 1, clock: c, id: n(cardId) }
  if (save && root) writeClockState(root, sea, st)
  return { ok: true, state: st }
}

/**
 * 四时钟一次算完并过闸。
 * 返回每个钟各自 items/gated/picked（互不串），`surfaces` 是用户侧最终允许冒出的（默认每会话合计 ≤1）。
 * 顺序：承诺 due/overdue（可靠性优先）→ 旧卡自然重遇 → 身份确认 → 承诺 context/stale。
 * `reviewSla` 只进 `reviewSla`，永不进 `surfaces`。
 */
export function roundClocks({
  points = [], root = null, sea = 'main', now = Date.now(), query = '', sessionId = '', muted = null,
  state = null, save = false, maxUserFacingPerSession = 1, lookbackDays = 14,
} = {}) {
  const t = Number(now) || Date.now()
  const r = root || resolveRoot()
  const s = safeSea(sea)
  const st = state || readClockState(r, s)
  const reviewSla = reviewSlaClock({ points, now: t })
  const promiseDue = promiseDueClock({ points, query, now: t })
  const oldCardReencounter = oldCardReencounterClock({ points, now: t, query, muted })
  const identityUpdate = identityUpdateClock({ points, root: r, sea: s, now: t, lookbackDays })
  const buckets = { reviewSla, promiseDue, oldCardReencounter, identityUpdate }
  const surfaces = []
  // 先给每个钟独立过闸（不带全局会话上限），让每钟自己也能答复“为什么没冒”
  const gates = {}
  for (const c of ['promiseDue', 'oldCardReencounter', 'identityUpdate']) {
    const res = []
    for (const it of (buckets[c].items || [])) {
      const g = canSurfaceClock(c, {
        state: st, sessionId, cardId: it.cooldownId || it.id, now: t,
        cooldownMs: buckets[c].cooldownMs || CLOCK_COOLDOWN_MS,
        exemptCardCooldown: it.exemptCardCooldown === true,
      })
      res.push({ ...it, gate: g })
    }
    gates[c] = res
    buckets[c].gated = res
    buckets[c].picked = null
  }
  // 用户侧合计 ≤ maxUserFacingPerSession；优先级：urgent promise → oldCard → identity → context promise
  const order = [
    ...gates.promiseDue.filter((x) => x.urgent),
    ...gates.oldCardReencounter,
    ...gates.identityUpdate,
    ...gates.promiseDue.filter((x) => !x.urgent),
  ]
  for (const it of order) {
    if (surfaces.length >= Math.max(0, Math.min(4, Number(maxUserFacingPerSession) || 0))) break
    if (!it.gate || !it.gate.allow) continue
    const sidKey = String(sessionId || 'anon')
    if (surfaces.length && sidKey !== 'anon') continue
    const chosen = { ...it, gate: { allow: true, reason: 'ok' } }
    surfaces.push(chosen)
    buckets[it.clock].picked = chosen
  }
  if (save) {
    for (const it of surfaces) {
      markClockSurfaced(it.clock, { state: st, sessionId, cardId: it.cooldownId || it.id, now: t, root: r, sea: s, save: false })
    }
    if (surfaces.length) writeClockState(r, s, st)
  }
  return {
    at: t, sea: s, sessionId: String(sessionId || ''), state: st,
    reviewSla, promiseDue, oldCardReencounter, identityUpdate,
    surfaces,
    counts: {
      reviewSla: (buckets.reviewSla.items || []).length,
      promiseDue: (buckets.promiseDue.items || []).length,
      oldCardReencounter: (buckets.oldCardReencounter.items || []).length,
      identityUpdate: (buckets.identityUpdate.items || []).length,
      userSurfaces: surfaces.length,
    },
    note: '四钟分开统计；reviewSla 只内部；用户侧每会话合计 ≤1、同卡 7 天冷却',
  }
}

/**
 * 用户侧时钟块的行文本（inject 用；只有 surfaces 非空才调用，没到点时钟时输出 0 改动）。
 * 不注入 reviewSla（内部钟）；promise 复用 C17 行格式；旧卡/身份只给“可拒绝/只确认”的轻提示。
 */
export function clockSurfaceLines(s, { now = Date.now() } = {}) {
  if (!s || typeof s !== 'object' || !s.clock) return []
  const c = String(s.clock)
  if (c === 'registry' || c === 'reviewSla') return []
  if (c === 'promiseDue') {
    try {
      return promiseTriggerLines({ triggers: [{ id: s.id, kinds: s.kinds || [], due: s.due || null, who: s.who || '', title: s.title || '', matched: s.matched || [] }] }, { max: 1 })
    } catch { return [] }
  }
  if (c === 'oldCardReencounter') {
    const days = Number(s.days) || 0
    const when = days > 0 ? '约 ' + days + ' 天没提' : '很久没提'
    return [
      '【旧事回声·可选】',
      '· #' + Number(s.id || 0) + '（' + when + '）' + String(s.title || '').slice(0, 40),
      '（这是自然重遇才递的：顺口问一句「我这儿还记着一条…要听吗」；他不想听就跳过，别追着问、别考他。）',
    ]
  }
  if (c === 'identityUpdate') {
    const t = s.title ? '· #' + Number(s.id || 0) + ' ' + String(s.title).slice(0, 36) : '· 身份档 / 自述刚有更新'
    return [
      '【身份口径·只确认】',
      t,
      '（只确认「我记的是这条，还作数吗」；不考他、不替他翻篇；他说变了就按新的记。）',
    ]
  }
  return []
}

/* ========================================================================== *
 * 四、评估 review:false 口径 + 汇总报告
 * ========================================================================== */

/** 评估/回放一律 review:false；旧脚本里漏传 review 的，用这个包一层。 */
export function evalSearchArgs(args = {}) {
  return { ...(args && typeof args === 'object' ? args : {}), review: EVAL_REVIEW }
}

/** 本次检索是不是评估口径（review 明确 false）。 */
export function isEvalReview(args) {
  return !!(args && args.review === false)
}

/**
 * 只读汇总：旧/新计数、旧 recallCount 拆分预览、日志回补、四时钟。
 * 默认不写任何文件（读 live 也安全）。
 */
export function signalsReport({ points = [], root = null, sea = 'main', home = homeFromEnv(), now = Date.now(), query = '', sessionId = '', includeLogs = true, includeClocks = true } = {}) {
  const t = Number(now) || Date.now()
  const r = root || resolveRoot()
  const s = safeSea(sea)
  const list = Array.isArray(points) ? points : []
  const stats = signalStats({ points: list, root: r, sea: s, includeEvents: true })
  const split = splitLegacyCounters(list, { now: t, dryRun: true })
  const legacy = {
    cards: split.cards, alreadySplit: split.already, wouldSplit: split.cards - split.already,
    legacyTotal: split.legacyTotal, legacyMax: split.legacyMax, legacyGt40: split.legacyGt40,
    recallGt1Before: split.recallBeforeGt1, recallGt1After: split.recallAfterGt1,
  }
  const logs = includeLogs ? logDerivedSignals({ root: r, sea: s, home, since: 0 }) : null
  let clocks = null
  if (includeClocks) {
    const rc = roundClocks({ points: list, root: r, sea: s, now: t, query, sessionId, save: false })
    clocks = {
      reviewSla: { total: rc.reviewSla.total, overdue: rc.reviewSla.overdue, dueSoon: rc.reviewSla.dueSoon, surface: 'internal', sample: rc.reviewSla.items.slice(0, 5).map((x) => ({ id: x.id, kind: x.kind, state: x.state })) },
      promiseDue: { total: rc.promiseDue.total, openN: rc.promiseDue.openN, dueN: rc.promiseDue.dueN, urgent: rc.promiseDue.items.filter((x) => x.urgent).length, surface: 'user' },
      oldCardReencounter: { total: rc.oldCardReencounter.total, surface: 'user' },
      identityUpdate: { total: rc.identityUpdate.total, surface: 'ask-user' },
      surfaces: rc.surfaces.map((x) => ({ clock: x.clock, id: x.id, reason: x.reason || x.matched || '' })),
      policy: { perSessionTotal: 1, cardCooldownDays: 7, reviewSlaUserFacing: false },
    }
  }
  return {
    generatedAt: iso(t),
    sea: s,
    cards: list.length,
    signals: stats.totals,
    cardsWith: stats.cardsWith,
    events: stats.events,
    legacyRecall: legacy,
    logDerived: logs ? {
      exposure: { total: Object.values(logs.exposure.byId).reduce((a, b) => a + b, 0), cards: Object.keys(logs.exposure.byId).length, rows: logs.exposure.rows },
      used: { total: Object.values(logs.used.byId).reduce((a, b) => a + b, 0), cards: Object.keys(logs.used.byId).length, rows: logs.used.rows },
      confirmed: { total: Object.values(logs.confirmed.byId).reduce((a, b) => a + b, 0), cards: Object.keys(logs.confirmed.byId).length, rows: logs.confirmed.rows },
      lapse: { total: Object.values(logs.lapse.byId).reduce((a, b) => a + b, 0), cards: Object.keys(logs.lapse.byId).length, rows: logs.lapse.rows },
      auditRows: logs.auditRows,
    } : null,
    clocks,
    math: {
      tickExpectedDailyFactor: +TICK_EXPECTED_DAILY_FACTOR.toFixed(5),
      tickExpectedDailyFactorCurrent: +TICK_EXPECTED_DAILY_FACTOR_CURRENT.toFixed(5),
      tickModeDefault: String(process.env.C2_TICK_MODE || 'pure').toLowerCase() === 'current' ? 'current' : 'pure',
      tickDecay: 0.97, refreshFactor: 1.6, refreshProb: 0.08,
      reviewHitTouchesStrength: false,
      refreshTouchesRecallCount: false,
      lapseDefault: String(process.env.C2_SIGNAL_LAPSE || 'shadow'),
      splitEnabled: String(process.env.C2_SIGNAL_SPLIT || '') !== '0',
      fsrsScheduler: false,
      note: 'FSRS 仍不启用；只借 S/D/R 状态与失败分支；review=true 只记 hit；refresh 只记 refreshCount；默认 tick=纯衰减 0.97/日（C2_TICK_MODE=current 回退 1.01656/日旧口径）',
    },
  }
}
