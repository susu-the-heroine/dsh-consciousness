#!/usr/bin/env node
/** C18d ·「我们」证据闸只读审计（独立审查后收紧版）：核 raw who=user 且逐字、只认原话里的"我们"。
 * 用法：node scripts/audit-we-evidence.mjs [--json]；只读 live，不改库。 */
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
const { deriveWeEvents } = await import('../lib/we-evidence.js')
const { statsFrom } = await import('../lib/relation.js')
const home = process.env.USERPROFILE || process.env.HOME || homedir()
const seaDir = join(home, '.dsh', 'consciousness', 'seas', 'main')
const data = JSON.parse(readFileSync(join(seaDir, 'data.json'), 'utf8'))
const pts = data.points || []
// 只为有 evidenceRef/quotes 的卡建 rawIndex（who + 逐字）
const rawIndex = {}
const need = new Set()
for (const p of pts) {
  if (!p) continue
  if (p.evidenceRef && p.evidenceRef.file) need.add(String(p.evidenceRef.file))
  for (const q of (Array.isArray(p.quotes) ? p.quotes : [])) if (q && q.rawFile) need.add(String(q.rawFile))
}
for (const f of need) {
  const fp = join(seaDir, 'raw', f)
  if (!existsSync(fp)) continue
  const map = {}
  const lines = readFileSync(fp, 'utf8').split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i]) continue
    try { const r = JSON.parse(lines[i]); map[i + 1] = { who: String(r.who || ''), text: String(r.text || '') } } catch {}
  }
  rawIndex[f] = map
}
const w = deriveWeEvents(pts, { rawIndex })
const wAll = deriveWeEvents(pts, { rawIndex, includeArchived: true })
const rel = statsFrom(data, Date.now())
const alivePts = pts.filter((p) => p && !p.dead && !p.archived)
const aliveEvents = alivePts.filter((p) => { const k = String(p.kind || ''); return k !== 'promise' && k !== 'taboo' }).length
const memoryRefRows = w.rows.filter((r) => /memory|assistant|unknown/.test(r.why || '') || /evidenceRef 指向/.test(r.why || ''))
const out = {
  generatedAt: new Date().toISOString(), rawFiles: Object.keys(rawIndex).length, rawLines: Object.values(rawIndex).reduce((n, m) => n + Object.keys(m).length, 0),
  total: pts.length, alive: alivePts.length, archived: pts.filter((p) => p && !p.dead && p.archived).length, dead: pts.filter((p) => p && p.dead).length,
  we: {
    n: w.n, by: w.by, canWe: w.canWe, canWeIds: w.rows.filter((r) => r.canSay.ok).map((r) => r.id),
    weInQuoteRows: w.rows.filter((r) => r.weInQuote).length, weInCardOnly: w.rows.filter((r) => r.weInCard && !r.weInQuote).length,
    inlineRescued: w.inlineRescued, inlineRescuedIds: w.rows.filter((r) => r.inline).map((r) => r.id).slice(0, 20),
    memoryRef: memoryRefRows.length,
    A: w.rows.filter((r) => r.level === 'A').map((r) => ({ id: r.id, title: r.title, why: r.why })),
    aliveOnly: { n: w.n, by: w.by, canWe: w.canWe },
    inclArchived: { n: wAll.n, by: wAll.by, canWe: wAll.canWe },
  },
  relation: { events: rel.events, kept: rel.kept, broken: rel.broken, days: rel.days, aliveEvents, note: 'statsFrom.events=非 promise/taboo 且 !dead（含 archived）；aliveEvents 另算' },
  overcount: { diff: rel.events - w.canWe, ratio: +((rel.events - w.canWe) / rel.events).toFixed(3), aliveDiff: aliveEvents - w.canWe, aliveRatio: +((aliveEvents - w.canWe) / aliveEvents).toFixed(3) },
  verdict: 'canWe 只认 A/B+（须 raw who=user 且逐字；原话里说了"我们" + 我的 herDid/after）——此数才是"能说我们"的严格数；B 只能说"你说过"，C 标"我推的/待核"',
}
if (process.argv.includes('--json')) process.stdout.write(JSON.stringify(out, null, 1) + '\n')
else {
  console.log(JSON.stringify(out, null, 1))
}
