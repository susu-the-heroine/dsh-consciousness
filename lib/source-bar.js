/**
 * H146（C12a）· 记忆来源条：把「这一轮用了哪几条、为什么、事件日/记于、是不是旧值」摊成一行。
 * 数据来自 pick-log（core/rel/recent/pair）+ data.json（卡片元信息）；只读、不落正文。
 * 默认仅面板/调试可读；聊天内展示走 C2_SOURCE_BAR（下一步接 reply / routes）。
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const fmtDay = (v) => {
  if (v == null || v === '') return ''
  const n = Number(v)
  const d = Number.isFinite(n) && n > 100000000000 ? new Date(n) : (Number.isFinite(n) && n > 1000000000 ? new Date(n * 1000) : null)
  if (d) { const z = (x) => String(x).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}` }
  return String(v).slice(0, 10)
}
function readJsonLines(p) { try { return readFileSync(p, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean) } catch { return [] } }

export function readLastPick({ home, sea = 'main' } = {}) {
  const s = String(sea || 'main'); const dsh = join(String(home || ''), '.dsh')
  const global = readJsonLines(join(dsh, 'consciousness-pick-log.jsonl')).filter((r) => !r.sea || r.sea === s)
  let last = global[global.length - 1] || null
  if (!last) {
    const per = readJsonLines(join(dsh, 'consciousness', 'seas', s, 'pick-log.jsonl'))
    last = per[per.length - 1] || null
  }
  if (!last) return null
  const ids = []; const why = new Map()
  const add = (arr, tag) => { for (const id of (Array.isArray(arr) ? arr : [])) { const n = Number(id && typeof id === 'object' ? id.id : id); if (!Number.isFinite(n) || n <= 0) continue; if (!why.has(n)) why.set(n, tag); if (!ids.includes(n)) ids.push(n) } }
  add(last.core, '核心'); add(last.rel, '相关'); add(last.recent, '最近想起'); add(last.pair, '配对口')
  return { at: Number(last.at) || 0, sea: s, q: String(last.q || last.qh || '').slice(0, 80), ids, why: Object.fromEntries(why), ap: last.ap || '', apWhy: last.apWhy || '' }
}

export function buildSourceBar({ pick, points = [], max = 4 } = {}) {
  if (!pick || !pick.ids || !pick.ids.length) return { text: '〔记忆来源：本轮未用记忆〕', sources: [] }
  const byId = new Map((points || []).map((p) => [Number(p.id), p]))
  const sources = []
  for (const id of pick.ids) {
    if (sources.length >= max) break
    const p = byId.get(Number(id)); if (!p) continue
    const old = !!(p.supersededBy || p.dead === true && p.deadAt)
    sources.push({
      id: Number(id), title: String(p.title || '').slice(0, 30), why: pick.why?.[id] || '',
      eventDate: fmtDay(p.eventDate || p.event_date || p.date || ''), recorded: fmtDay(p.recordedAt || p.born || ''),
      oldValue: old, supersededBy: p.supersededBy ? Number(p.supersededBy) : null, flagged: p.needsReview === true || p.doubted === true,
      hasQuote: !!(p.evidenceRef && p.evidenceRef.file),
    })
  }
  const seg = sources.map((s) => {
    const bits = []
    if (s.why) bits.push(s.why)
    if (s.eventDate) bits.push('事件日 ' + s.eventDate)
    if (s.recorded) bits.push('记于 ' + s.recorded)
    if (s.oldValue) bits.push('旧值' + (s.supersededBy ? '→#' + s.supersededBy : '（已接替）'))
    if (s.flagged) bits.push('已标不对')
    return '#' + s.id + (s.title ? ' ' + s.title : '') + (bits.length ? '（' + bits.join('；') + '）' : '')
  }).join(' · ')
  return { text: '〔记忆来源：本轮用了 ' + pick.ids.length + ' 条' + (seg ? '：' + seg : '') + '〕', sources }
}
