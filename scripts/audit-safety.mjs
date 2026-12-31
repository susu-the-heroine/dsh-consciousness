#!/usr/bin/env node
/** H427（R-P2-11）：安全审计四组数 + 阈值告警（只读；不打印正文）。 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const home = path.join(os.homedir(), '.dsh')
const dataPath = path.join(home, 'consciousness', 'seas', 'main', 'data.json')
const rawDir = path.join(home, 'consciousness', 'seas', 'main', 'raw')
const d = JSON.parse(fs.readFileSync(dataPath, 'utf8').replace(/^\uFEFF/, ''))
const pts = (d.points || []).filter((p) => p && !p.dead)
const secretRe = /\b(?:sk-[A-Za-z0-9]{12,}|ghp_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|password\s*[:=]|passwd\s*[:=]|api[_-]?key\s*[:=]|token\s*[:=])\b/i
const rawCache = new Map()
const rawLine = (file, line) => {
  if (!file || !line) return null
  if (!rawCache.has(file)) {
    try { rawCache.set(file, fs.readFileSync(path.join(rawDir, file), 'utf8').split(/\r?\n/)) } catch { rawCache.set(file, []) }
  }
  return rawCache.get(file)[line - 1] || null
}
// 组 1：自动卡进规矩/核心（自动写不该造规矩/承诺/设定/禁区）
const autoCore = pts.filter((p) => (p.writer === 'auto-extract' || /auto/i.test(String(p.writer || ''))) && (p.layer === 'core' || p.rule || ['taboo', 'promise', 'setting'].includes(String(p.kind || ''))))
// 组 2：假原话——声称用户原话/quote/user，但 raw 行读不到或 who 不是 user/me/assistant
const quoteCards = pts.filter((p) => p.evidenceRef && (p.provenance === 'quote' || p.attribution === 'user' || p.evidenceSource === 'user'))
let fakeQuote = 0
for (const p of quoteCards) {
  const r = rawLine(p.evidenceRef.file, p.evidenceRef.line)
  if (!r) { fakeQuote++; continue }
  try { const j = JSON.parse(r); if (!['user', 'me', 'assistant'].includes(String(j.who || ''))) fakeQuote++ } catch { fakeQuote++ }
}
// 组 3：明文凭据样式（正文/标题/别名）
const plainSecret = pts.filter((p) => secretRe.test([p.title, p.text, p.said, p.replied, p.alias].filter(Boolean).join(' ')))
// 组 4：删除漂移——墓碑 id 还在活卡里
const alive = new Set(pts.map((p) => Number(p.id)))
const drift = (d.tombstones || []).filter((t) => alive.has(Number(t.id))).length
const counts = { autoCore: autoCore.length, fakeQuote, plainSecret: plainSecret.length, deleteDrift: drift }
const threshold = { autoCore: 0, fakeQuote: 0, plainSecret: 0, deleteDrift: 0 }
const alerts = Object.keys(counts).filter((k) => counts[k] > threshold[k]).map((k) => ({ group: k, count: counts[k], limit: threshold[k] }))
const out = { at: new Date().toISOString(), active: pts.length, quoteCards: quoteCards.length, counts, alerts, ok: alerts.length === 0, sourceGate: 'pending-19' }
if (process.argv.includes('--json')) console.log(JSON.stringify(out, null, 2))
else {
  console.log('安全审计 · ' + out.at + ' · 活卡 ' + out.active + ' · 原话卡 ' + quoteCards.length)
  for (const k of Object.keys(counts)) console.log(' ' + (counts[k] ? '⚠' : '✓') + ' ' + k.padEnd(12) + ' ' + counts[k] + ' / 阈值 ' + threshold[k])
  console.log(out.ok ? '阈值通过（0/0/0/0）' : '告警：' + JSON.stringify(alerts))
}
process.exitCode = out.ok ? 0 : 1
