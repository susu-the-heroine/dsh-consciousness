/**
 * H143（C11a）· 「别再提/停提」表：每海一份 `seas/<sea>/mute.json`（只存 id/时间/短注，不存正文）。
 * 语义（三态分开，别混）：
 *   - mute（停提）：不再被注入/自动想起/检索；原话、卡片、raw 全保留；可撤（unmute）。
 *   - archive（归档）：仍在库里、能搜到，但不进注入。
 *   - delete（面板删）：只沉底 data.json；≠ 真删（raw/备份/向量未动，真删走离线 CLI）。
 * 纯本地、零 LLM；写入原子替换；读失败当空表（不阻断主流程）。
 */
import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { SEAS_DIR } from './paths.js'

const safeSea = (sea) => { const s = String(sea == null || sea === '' ? 'main' : sea); return /^[\w\u4e00-\u9fff.-]{1,40}$/.test(s) ? s : 'main' }
export function muteFile(sea) { return join(SEAS_DIR, safeSea(sea), 'mute.json') }
export function readMute(sea) {
  try {
    const p = muteFile(sea)
    if (!existsSync(p)) return []
    const j = JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, '') || '{}')
    const arr = Array.isArray(j) ? j : (Array.isArray(j.ids) ? j.ids : [])
    return arr.map((x) => (typeof x === 'object' && x ? { id: Number(x.id), at: Number(x.at) || 0, note: String(x.note || '').slice(0, 80) } : { id: Number(x), at: 0, note: '' })).filter((x) => Number.isFinite(x.id) && x.id > 0)
  } catch { return [] }
}
export function muteSet(sea) { return new Set(readMute(sea).map((x) => x.id)) }
export function isMuted(sea, id) { return muteSet(sea).has(Number(id)) }
export function filterMuted(sea, pts) {
  const arr = Array.isArray(pts) ? pts : []
  try { const s = muteSet(sea); if (!s.size) return arr; return arr.filter((p) => !p || !s.has(Number(p.id))) } catch { return arr }
}
export function muteCard(sea, id, { note = '' } = {}) {
  try {
    const n = Number(id); if (!Number.isFinite(n) || n <= 0) return { ok: false, error: 'id 不对' }
    const cur = readMute(sea); if (cur.some((x) => x.id === n)) return { ok: true, already: true, ids: cur.map((x) => x.id), file: muteFile(sea) }
    cur.push({ id: n, at: Date.now(), note: String(note || '').slice(0, 80) })
    const p = muteFile(sea); mkdirSync(join(p, '..'), { recursive: true })
    const tmp = p + '.tmp'
    writeFileSync(tmp, JSON.stringify({ ids: cur }, null, 1), 'utf8')
    try { renameSync(tmp, p) } catch { writeFileSync(p, JSON.stringify({ ids: cur }, null, 1), 'utf8') }
    return { ok: true, ids: cur.map((x) => x.id), file: p }
  } catch (e) { return { ok: false, error: String((e && e.message) || e) } }
}
export function unmuteCard(sea, id) {
  try {
    const n = Number(id); const cur = readMute(sea); const next = cur.filter((x) => x.id !== n)
    const p = muteFile(sea); mkdirSync(join(p, '..'), { recursive: true })
    const tmp = p + '.tmp'; writeFileSync(tmp, JSON.stringify({ ids: next }, null, 1), 'utf8')
    try { renameSync(tmp, p) } catch { writeFileSync(p, JSON.stringify({ ids: next }, null, 1), 'utf8') }
    return { ok: true, removed: cur.length - next.length, ids: next.map((x) => x.id), file: p }
  } catch (e) { return { ok: false, error: String((e && e.message) || e) } }
}
