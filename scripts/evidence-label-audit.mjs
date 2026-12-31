#!/usr/bin/env node
/**
 * H223（R-P1-20）· 证据标签只读体检：
 *   node scripts/evidence-label-audit.mjs [--sea=main]
 * 统计：活卡 / 标「有原话」/ 假有原话（raw 行不是真人）/ 外部来源卡 / 旧证据卡 / 指针断（没读到）。
 * 只读 data.json + raw，不改任何东西。
 */
import fs from 'node:fs'
import path from 'node:path'
import { usageTag } from '../lib/usage.js'
import { rawTrustOf } from '../lib/raw-trust.js'
import { SEAS_DIR } from '../lib/paths.js'

const sea = (process.argv.find((a) => a.startsWith('--sea=')) || '--sea=main').split('=')[1]
const root = path.join(SEAS_DIR, sea)
const d = JSON.parse(fs.readFileSync(path.join(root, 'data.json'), 'utf8'))
const rawDir = path.join(root, 'raw')
const files = fs.existsSync(rawDir) ? fs.readdirSync(rawDir).filter((f) => f.endsWith('.jsonl')) : []
const byFile = new Map()
for (const f of files) byFile.set(f, fs.readFileSync(path.join(rawDir, f), 'utf8').split(/\r?\n/).filter(Boolean))
const findRaw = (ref) => {
  if (!ref || !ref.file) return null
  const base = String(ref.file).split(/[\\/]/).pop()
  let rows = byFile.get(base)
  if (!rows) for (const [k, v] of byFile) if (k.endsWith(base) || base.endsWith(k)) { rows = v; break }
  if (!rows) return null
  const ln = Number(ref.line)
  if (ln > 0 && ln <= rows.length) { try { return JSON.parse(rows[ln - 1]) } catch { return null } }
  return null
}
const out = { sea, alive: 0, hasQuoteLabel: 0, falseQuote: 0, ext: 0, extQuote: 0, missingRaw: 0, oldEvidence: 0, bad: [] }
for (const p of d.points || []) {
  if (p.dead || p.archived) continue
  out.alive++
  let who = 'missing'
  if (p.evidenceRef && p.evidenceRef.file) {
    const r = findRaw(p.evidenceRef)
    if (!r) { who = 'missing'; out.missingRaw++ } else { who = rawTrustOf(r); if (who !== 'user') out.oldEvidence++ }
  }
  const tag = usageTag(p, { evidenceWho: who })
  if (tag.includes('有原话')) { out.hasQuoteLabel++; if (who !== 'user') { out.falseQuote++; out.bad.push({ id: p.id, tag, who }) } }
  const sc = String(p.sourceClass || '')
  if (/^(external_event|relay|other_ai|assistant_report|material|file)$/i.test(sc)) { out.ext++; if (tag.includes('有原话')) { out.extQuote++; out.bad.push({ id: p.id, tag, sc }) } }
}
out.bad = out.bad.slice(0, 20)
console.log(JSON.stringify(out, null, 1))
