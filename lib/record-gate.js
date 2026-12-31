/**
 * H144（C11b）· 「本窗不记」硬闸：窗口级临时暂停记忆写入（默认 30 分钟，可被"可以记了"解除）。
 * 覆盖：raw 流水、自动抽取、主模型 memory_add（除非显式 force）、自动写者、轮次收尾。
 * 不覆盖：用户显式在面板/CLI 里做的事（那是用户本人动作）；不删已有数据。
 * 状态：`~/.dsh/consciousness/norecord.json`，只存 sea/sid/到期时间/短注，不存正文。
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { HOME } from './paths.js'

const FILE = () => join(HOME, '.dsh', 'consciousness', 'norecord.json')
const safeSea = (sea) => { const s = String(sea == null || sea === '' ? 'main' : sea); return /^[\w\u4e00-\u9fff.-]{1,40}$/.test(s) ? s : 'main' }
const keyOf = (sea, sid) => safeSea(sea) + '|' + String(sid == null || sid === '' ? '*' : sid)
function readAll() {
  try {
    const p = FILE(); if (!existsSync(p)) return { entries: [] }
    const j = JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, '') || '{}')
    return { entries: Array.isArray(j.entries) ? j.entries.filter((e) => e && e.key && Number(e.until) > 0) : [] }
  } catch { return { entries: [] } }
}
function writeAll(st) {
  try {
    const p = FILE(); mkdirSync(dirname(p), { recursive: true })
    const tmp = p + '.tmp'; writeFileSync(tmp, JSON.stringify(st, null, 1), 'utf8')
    try { renameSync(tmp, p) } catch { writeFileSync(p, JSON.stringify(st, null, 1), 'utf8') }
    return true
  } catch { return false }
}
const nowOf = (now) => (Number.isFinite(Number(now)) ? Number(now) : Date.now())

export function detectNorecordIntent(text) {
  const s = String(text || '').trim()
  if (!s) return null
  // 解除优先（"可以记了/恢复记忆" 不能被 "别记" 规则吃掉）
  if (/(?:可以|能|恢复|正常|开始)记(?:忆|了|吧)|恢复记忆|不用暂停|记忆恢复|可以用旧记忆|恢复旧记忆|能用旧记忆/.test(s)) return 'off'
  // H255（T-P1-03）：「不用旧记忆」——这一窗只按当前对话答，不翻旧账；不等于别记（记仍可写）
  if (/(?:本窗|这窗|这个窗口|这轮|现在).{0,8}(?:先|暂时)?(?:不用|别用|别翻|不带)(?:旧|以前|过去)(?:的)?记忆|不用旧记忆|别用旧记忆|别翻旧记忆/.test(s)) return 'old'
  if (/(?:本窗|这个窗口|这窗|当前窗口).{0,8}(?:先|暂时|都)?(?:别记|不记)|(?:先|暂时)别记(?:了|吧)?|暂停记忆|记忆先暂停/.test(s)) return 'on'
  return null
}
export function setNoRecord({ sea = 'main', sid = '', minutes, note = '' } = {}) {
  const m = Number.isFinite(Number(minutes)) && Number(minutes) > 0 ? Number(minutes) : Math.max(1, Number(process.env.C2_NORECORD_MIN) || 30)
  const st = readAll(); const key = keyOf(sea, sid); const now = Date.now(); const until = now + m * 60000
  st.entries = st.entries.filter((e) => e.key !== key && Number(e.until) > now)
  st.entries.push({ key, sea: safeSea(sea), sid: String(sid || ''), at: now, until, mode: 'norecord', note: String(note || '').slice(0, 80) })
  writeAll(st)
  return { ok: true, key, until, minutes: m, note: String(note || '') }
}
export function clearNoRecord({ sea = 'main', sid = '' } = {}) {
  const st = readAll(); const key = keyOf(sea, sid); const before = st.entries.length
  st.entries = st.entries.filter((e) => e.key !== key || e.mode === 'no-old')
  writeAll(st)
  return { ok: true, removed: before - st.entries.length }
}
export function isNoRecord({ sea = 'main', sid = '', now } = {}) {
  const t = nowOf(now); const s = safeSea(sea)
  const st = readAll()
  return st.entries.some((e) => e.mode !== 'no-old' && (e.sea === s) && (e.key === keyOf(sea, sid) || e.key === keyOf(sea, '*') || !sid) && Number(e.until) > t)
}
export function isNoRecordSea(sea = 'main', now) {
  const t = nowOf(now); const s = safeSea(sea)
  return readAll().entries.some((e) => e.mode !== 'no-old' && e.sea === s && Number(e.until) > t)
}
export function norecordState(sea = 'main', now) {
  const t = nowOf(now); const s = safeSea(sea)
  const e = readAll().entries.filter((x) => x.mode !== 'no-old' && x.sea === s && Number(x.until) > t).sort((a, b) => Number(b.until) - Number(a.until))[0]
  if (!e) return { active: false, leftMin: 0 }
  return { active: true, leftMin: Math.max(1, Math.ceil((Number(e.until) - t) / 60000)), until: Number(e.until), sid: e.sid }
}

/** H255：这一窗先不用旧记忆（仍可记；写和用分开） */
export function setNoOld({ sea = 'main', sid = '', minutes, note = '' } = {}) {
  const m = Number.isFinite(Number(minutes)) && Number(minutes) > 0 ? Number(minutes) : Math.max(1, Number(process.env.C2_NOOLD_MIN) || 30)
  const st = readAll(); const key = keyOf(sea, sid); const now = Date.now(); const until = now + m * 60000
  st.entries = st.entries.filter((e) => e.key !== key && Number(e.until) > now)
  st.entries.push({ key, sea: safeSea(sea), sid: String(sid || ''), at: now, until, mode: 'no-old', note: String(note || '').slice(0, 80) })
  writeAll(st)
  return { ok: true, key, until, minutes: m }
}
export function clearNoOld({ sea = 'main', sid = '' } = {}) {
  const st = readAll(); const key = keyOf(sea, sid); const before = st.entries.length
  st.entries = st.entries.filter((e) => e.key !== key || e.mode !== 'no-old')
  writeAll(st)
  return { ok: true, removed: before - st.entries.length }
}
export function isNoOld({ sea = 'main', sid = '', now } = {}) {
  const t = nowOf(now); const s = safeSea(sea)
  const st = readAll()
  return st.entries.some((e) => e.mode === 'no-old' && (e.sea === s) && (e.key === keyOf(sea, sid) || e.key === keyOf(sea, '*') || !sid) && Number(e.until) > t)
}
