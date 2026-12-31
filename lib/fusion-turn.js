/**
 * 识海更新 · 统一 turn 账（每海独立）
 * main：ops/turns/YYYY-MM-DD.jsonl（旧路径兼容）
 * 非 main：seas/<sea>/ops/turns/YYYY-MM-DD.jsonl（每海独立，互不串）
 * 一行一轮、≤2048 字节、不存问答全文；只存 rawRef/chars/hash/preview≤80。
 * 崩溃恢复：open 超时→abandoned，不猜 reply；同 turnId 重试覆盖同一行。
 * 2026-12-28 全修：readTurns/latestTurn 默认 main 兼容旧调用；新增 sea 参数与 readAllTurns/findTurn。
 */
import { existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { layout, ensureLayout, appendJsonl, isSafeSeaName } from './fusion-root.js'
import { traceOn } from './trace.js'

export const MAX_TURN_BYTES = 2048
export const MAX_PREVIEW = 80
export const STATES = Object.freeze(['open', 'closed', 'aborted', 'abandoned'])
export const ALLOWED_TOP_KEYS = new Set([
  'turnId', 'prevTurnId', 'state', 'startedAt', 'closedAt', 'asOf', 'rawRef', 'qChars',
  'identity', 'norms', 'conservation', 'retrieval', 'inject', 'model', 'reply', 'writes', 'degraded', 'missing', 'truncated', 'sea', 'alarms', 'tr',
])
const FORBIDDEN_KEYS = new Set(['q', 'query', 'text', 'prompt', 'answer', 'replyText', 'injectText', 'messages'])

export function localDay(d = new Date()) {
  const z = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`
}

export function newTurnId(now = new Date()) {
  const z = (n) => String(n).padStart(2, '0')
  const rnd = Math.random().toString(36).slice(2, 6)
  return `${now.getFullYear()}${z(now.getMonth() + 1)}${z(now.getDate())}-${z(now.getHours())}${z(now.getMinutes())}-${rnd}`
}

const seaName = (sea) => {
  const s = String(sea == null || sea === '' ? 'main' : sea)
  return isSafeSeaName(s) ? s : 'main'
}

/** main：layout.turns；非 main：seas/<sea>/ops/turns。 */
export function turnsDir(root, sea = 'main') {
  const s = seaName(sea)
  if (s === 'main') return layout(root).turns
  return join(root, 'seas', s, 'ops', 'turns')
}
export function turnFileFor(root, at = new Date(), sea = 'main') {
  const d = at instanceof Date ? at : new Date(at)
  return join(turnsDir(root, sea), localDay(d) + '.jsonl')
}

function byteLen(obj) { return Buffer.byteLength(JSON.stringify(obj), 'utf8') }
function checkForbidden(obj, path = '') {
  if (!obj || typeof obj !== 'object') return null
  if (Array.isArray(obj)) { for (let i = 0; i < obj.length; i++) { const r = checkForbidden(obj[i], path + '[' + i + ']'); if (r) return r } return null }
  for (const [k, v] of Object.entries(obj)) {
    if (FORBIDDEN_KEYS.has(k)) return path ? path + '.' + k : k
    const r = checkForbidden(v, path ? path + '.' + k : k)
    if (r) return r
  }
  return null
}
function clipPreview(obj) {
  const walk = (o) => {
    if (!o || typeof o !== 'object') return
    for (const [k, v] of Object.entries(o)) {
      if (k === 'preview' && typeof v === 'string' && v.length > MAX_PREVIEW) o[k] = v.slice(0, MAX_PREVIEW)
      else if (v && typeof v === 'object') walk(v)
    }
  }
  walk(obj)
  return obj
}
function normalize(input = {}) {
  const t = { ...input }
  t.missing = Array.isArray(t.missing) ? t.missing : []
  t.degraded = Array.isArray(t.degraded) ? t.degraded : []
  t.writes = Array.isArray(t.writes) ? t.writes : []
  t.alarms = Array.isArray(t.alarms) ? t.alarms : []
  t.truncated = !!t.truncated
  delete t._raw
  return clipPreview(t)
}

export function validateTurn(turn, { closing = false } = {}) {
  const t = normalize(turn)
  const errors = []
  if (!t.turnId) errors.push('missing turnId')
  if (!STATES.includes(t.state)) errors.push('bad state')
  if (!t.startedAt) errors.push('missing startedAt')
  const bad = checkForbidden(t)
  if (bad) errors.push('forbidden full-text key: ' + bad)
  if (closing) {
    if (!t.closedAt) errors.push('missing closedAt')
    if (!t.reply || !t.reply.rawRef) errors.push('missing reply.rawRef')
  }
  let bytes = byteLen(t)
  if (bytes > MAX_TURN_BYTES) {
    // 先丢 preview；再丢 inject 明细以外仍超就报错，不截断事实字段
    const stripPreview = (o) => { if (!o || typeof o !== 'object') return; if (Array.isArray(o)) return o.forEach(stripPreview); for (const [k, v] of Object.entries(o)) { if (k === 'preview') delete o[k]; else stripPreview(v) } }
    stripPreview(t)
    bytes = byteLen(t)
    if (bytes > MAX_TURN_BYTES) errors.push(`turn too large: ${bytes} > ${MAX_TURN_BYTES}`)
  }
  return { ok: errors.length === 0, errors, turn: t, bytes }
}

function readDirRows(dir, day) {
  if (!existsSync(dir)) return []
  const files = (day ? [join(dir, day + '.jsonl')] : readdirSync(dir).filter((f) => f.endsWith('.jsonl')).sort().map((f) => join(dir, f))).filter((f) => existsSync(f))
  const rows = []
  for (const f of files) {
    for (const line of readFileSync(f, 'utf8').split(/\r?\n/)) {
      if (!line.trim()) continue
      try { rows.push(JSON.parse(line)) } catch {}
    }
  }
  return rows
}

/** 读某个海的 turn 行；默认 main（兼容旧调用 readTurns(root)/readTurns(root, day)）。 */
export function readTurns(root, day, sea = 'main') {
  return readDirRows(turnsDir(root, sea), day)
}
export function readTurnsForSea(root, sea = 'main', day) { return readTurns(root, day, sea) }

/** 所有海（main + seas/<海>/ops/turns）的 turn 行；用于跨海查找/审计/面板汇总。 */
export function listTurnSeas(root) {
  const out = ['main']
  try {
    for (const n of readdirSync(join(root, 'seas'))) {
      if (isSafeSeaName(n) && existsSync(join(root, 'seas', n, 'ops', 'turns'))) out.push(n)
    }
  } catch {}
  return out
}
export function readAllTurns(root, { day } = {}) {
  const rows = []
  for (const s of listTurnSeas(root)) {
    for (const r of readTurns(root, day, s)) rows.push({ ...r, sea: r.sea || s })
  }
  rows.sort((a, b) => String(a.startedAt || '').localeCompare(String(b.startedAt || '')))
  return rows
}

export function writeTurns(root, day, rows, sea = 'main') {
  const dir = turnsDir(root, sea)
  try { mkdirSync(dir, { recursive: true }) } catch {}
  const p = join(dir, day + '.jsonl')
  writeFileSync(p, rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : ''), 'utf8')
  return p
}

/** 插入或按 turnId 覆盖（重试不产生两行）。按 sea 落各自 turn 目录。 */
export function upsertTurn(root, input, { closing = false, sea } = {}) {
  // T-P2-03：trace on 时轮账显式挂 tr（=turnId；turnId=traceId）。加进去超 2048B 就退回不加，不因 trace 撑爆转。
  let _in = input
  if (traceOn() && input && typeof input === 'object' && !input.tr && input.turnId) _in = { ...input, tr: input.turnId }
  let v = validateTurn(_in, { closing })
  if (!v.ok && _in !== input) v = validateTurn(input, { closing })
  if (!v.ok) return { ok: false, errors: v.errors, bytes: v.bytes }
  const t = v.turn
  const s = seaName(sea || t.sea || 'main')
  t.sea = s
  // H28 附带修（2026-12-29 00:20 跨日测试抓到）：turnId/文件读都用本地日（localDay），这里却用 startedAt 的 UTC 日期；
  // 本地 00:00–08:00（UTC 前一日）会把新 turn 写进昨天文件，turnFileFor/readTurnsForSea(day) 找不到。统一成交互本地日。
  const day = localDay(new Date(t.startedAt || Date.now()))
  const rows = readTurns(root, day, s)
  const idx = rows.findIndex((r) => r.turnId === t.turnId)
  if (idx >= 0) rows[idx] = t
  else rows.push(t)
  writeTurns(root, day, rows, s)
  return { ok: true, turn: t, bytes: v.bytes, replaced: idx >= 0, file: join(turnsDir(root, s), day + '.jsonl') }
}

/** 跨海找一轮（turnId 唯一）；返回 {turn, sea} 或 null。 */
export function findTurn(root, turnId) {
  if (!turnId) return null
  for (const s of listTurnSeas(root)) {
    const r = readTurns(root, undefined, s).find((t) => t.turnId === turnId)
    if (r) return { turn: r, sea: s }
  }
  return null
}

export function closeTurn(root, turnId, patch = {}) {
  const found = findTurn(root, turnId)
  if (!found) return { ok: false, errors: ['turn not found'] }
  const s = seaName(patch.sea || found.sea || found.turn.sea || 'main')
  const next = { ...found.turn, ...patch, turnId, sea: s, state: patch.state || 'closed', closedAt: patch.closedAt || new Date().toISOString() }
  return upsertTurn(root, next, { closing: next.state === 'closed', sea: s })
}

export function findOpenTurn(root, { sea } = {}) {
  const rows = sea ? readTurns(root, undefined, sea) : readAllTurns(root)
  const open = rows.filter((r) => r.state === 'open')
  return open.length ? open[open.length - 1] : null
}

export function abandonStaleOpen(root, { now = Date.now(), ttlMs = 120_000, sea } = {}) {
  const seas = sea ? [seaName(sea)] : listTurnSeas(root)
  const changed = []
  for (const s of seas) {
    const all = readTurns(root, undefined, s)
    let any = false
    for (const r of all) {
      if (r.state !== 'open') continue
      const started = Date.parse(r.startedAt || '')
      if (!Number.isFinite(started) || now - started < ttlMs) continue
      r.state = 'abandoned'
      r.closedAt = new Date(now).toISOString()
      r.missing = [...new Set([...(r.missing || []), 'reply', 'closed'])]
      changed.push(r); any = true
    }
    if (any) {
      const byDay = new Map()
    for (const r of all) { const day = localDay(new Date(r.startedAt || Date.now())); if (!byDay.has(day)) byDay.set(day, []); byDay.get(day).push(r) }
      for (const [day, rows] of byDay) writeTurns(root, day, rows, s)
    }
  }
  return { ok: true, changed: changed.length, turns: changed }
}

/** 默认读 main（兼容旧调用）；kernel/面板传 sea 读对应海。 */
export function latestTurn(root, { closedOnly = false, sea = 'main' } = {}) {
  const all = readTurns(root, undefined, sea)
  const rows = closedOnly ? all.filter((r) => r.state === 'closed') : all
  return rows.length ? rows[rows.length - 1] : null
}

export function appendDegraded(root, row, sea = 'main') {
  const p = join(turnsDir(root, sea), 'degraded.jsonl')
  try { ensureLayout(root) } catch {}
  appendJsonl(p, row)
  return p
}
