#!/usr/bin/env node
/** C16a · 事件日只读审计：live main 有多少卡有 eventDate 字段、文本能提候选、候选与记录日差多少天。只读。 */
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
const { eventDateOfCard } = await import('../lib/event-date.js')
const home = process.env.USERPROFILE || process.env.HOME || homedir()
const data = JSON.parse(readFileSync(join(home, '.dsh', 'consciousness', 'seas', 'main', 'data.json'), 'utf8'))
const now = Date.now()
const dayOf = (ms) => new Date(Number(ms) + 8 * 3600_000).toISOString().slice(0, 10)
const alive = (data.points || []).filter((p) => p && !p.dead)
const out = { generatedAt: new Date().toISOString(), alive: alive.length, eventDateField: alive.filter((p) => p.eventDate || p.event_date).length, cand: { explicit: 0, 'explicit-md': 0, relative: 0, field: 0 }, scheduled: 0, suspicious: 0, none: 0, drift: { same: 0, diff1: 0, diff2to7: 0, gt7: 0 }, samples: [], relativeSamples: [] }
for (const p of alive) {
  const c = eventDateOfCard(p, { now })
  if (!c) { out.none++; continue }
  if (c.scheduled) { out.scheduled++; continue }
  if (c.suspicious) { out.suspicious++; continue }
  out.cand[c.kind] = (out.cand[c.kind] || 0) + 1
  const bornDay = p.born ? dayOf(p.born) : ''
  if (bornDay && c.kind !== 'field') {
    const dd = Math.round((Date.parse(c.date + 'T00:00:00Z') - Date.parse(bornDay + 'T00:00:00Z')) / 86400000)
    if (dd === 0) out.drift.same++; else if (Math.abs(dd) === 1) out.drift.diff1++; else if (Math.abs(dd) <= 7) out.drift.diff2to7++; else out.drift.gt7++
    if (c.kind !== 'relative' && Math.abs(dd) > 0 && out.samples.length < 10) out.samples.push({ id: Number(p.id), born: bornDay, eventDate: c.date, diffDays: dd, kind: c.kind, raw: c.raw, conf: c.confidence })
    if (c.kind === 'relative' && out.relativeSamples.length < 6) out.relativeSamples.push({ id: Number(p.id), born: bornDay, raw: c.raw, eventDate: c.date })
  }
}
console.log(JSON.stringify(out, null, 1))
