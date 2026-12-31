#!/usr/bin/env node
/**
 * 只读审计：raw 里有多少自动消息 / 重复 me / 重复 user，清掉会影响哪些证据指针。
 * 默认看今天的 main；不写任何文件。
 *
 * 用法：node scripts/audit-raw-noise.mjs [--sea main] [--file 2026-12-26.jsonl]
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SEAS_DIR } from '../lib/paths.js'
import { planRawNoise } from '../lib/raw-noise.js'

const args = process.argv.slice(2)
const opt = (name, def) => {
  const i = args.indexOf('--' + name)
  return i >= 0 && args[i + 1] ? args[i + 1] : def
}
const sea = opt('sea', 'main')
const day = opt('file', new Date().toISOString().slice(0, 10) + '.jsonl')
const dir = join(SEAS_DIR, sea, 'raw')
const file = join(dir, day)

let data = null
try { data = JSON.parse(readFileSync(join(SEAS_DIR, sea, 'data.json'), 'utf8')) } catch {}
const refs = new Set()
for (const p of (data && data.points) || []) {
  const er = p && p.evidenceRef
  if (er && er.file === day && Number(er.line) > 0) refs.add(Number(er.line))
}

let lines = []
try { lines = readFileSync(file, 'utf8').split('\n').filter((x) => x.trim()) } catch {}
const parsed = lines.map((s) => { try { return JSON.parse(s) } catch { return null } })
const plan = planRawNoise(parsed, refs)
const recs = plan.map((p, i) => {
  const j = parsed[i]
  return { ...p, who: j ? String(j.who || '?') : '?', at: j ? j.at : 0, text: j ? String(j.text || '').trim().slice(0, 100) : lines[i].slice(0, 80), protected: refs.has(p.line) }
})
const counts = {}
for (const r of recs) counts[r.kind] = (counts[r.kind] || 0) + 1
const removable = recs.filter((r) => (r.kind === 'auto' || r.kind === 'duplicate') && !r.protected)
const protectedNoise = recs.filter((r) => (r.kind === 'auto' || r.kind === 'duplicate') && r.protected)
const byWho = {}
for (const r of recs) {
  const k = r.who + ':' + r.kind
  byWho[k] = (byWho[k] || 0) + 1
}
console.log(JSON.stringify({
  sea, file: day, lines: lines.length,
  memoryRefsIntoThisFile: refs.size,
  counts, byWho,
  removable: removable.length,
  protectedNoise: protectedNoise.length,
  keepEstimate: lines.length - removable.length,
  sampleRemovable: removable.slice(0, 8).map((r) => ({ line: r.line, who: r.who, kind: r.kind, text: r.text })),
  protectedNoiseSample: protectedNoise.slice(0, 5).map((r) => ({ line: r.line, who: r.who, kind: r.kind, text: r.text })),
}, null, 2))
