#!/usr/bin/env node
/**
 * 按检索评测回滚「补边」里接到短命令/长 hub 的噪声边（175 条），保留普通卡与目标互连。
 * 默认 dry-run；--apply --yes 才写；写前备份；不改 points。
 *   node scripts/prune-noisy-links.mjs
 *   node scripts/prune-noisy-links.mjs --apply --yes
 */
import { readFileSync, writeFileSync, copyFileSync, readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { seaDir } from '../lib/store-js.js'
import { edgeEnds } from '../lib/edges.js'

const arg = (name, dft = '') => {
  const i = process.argv.indexOf(name)
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : dft
}
const sea = arg('--sea', 'main')
const apply = process.argv.includes('--apply') && process.argv.includes('--yes')
const dir = seaDir(sea)
const mainPath = join(dir, 'data.json')
let backupPath = arg('--backup', '')
if (!backupPath) {
  const baks = readdirSync(dir).filter((f) => /^data\.json\.link-.*\.bak$/.test(f)).sort()
  if (!baks.length) { console.error('没有 link 备份，不能判定新增边'); process.exit(2) }
  backupPath = join(dir, baks[baks.length - 1])
}
const main = JSON.parse(readFileSync(mainPath, 'utf8'))
const bak = JSON.parse(readFileSync(backupPath, 'utf8'))
const keyOf = (e) => { const en = edgeEnds(e); return en ? Math.min(en.a, en.b) + '-' + Math.max(en.a, en.b) : null }
const bakPair = new Set((bak.edges || []).map(keyOf).filter(Boolean))
const added = (main.edges || []).filter((e) => { const k = keyOf(e); return k && !bakPair.has(k) })
const aliveBak = (bak.points || []).filter((p) => p && !p.dead && !p.archived)
const iso = new Set(aliveBak.map((p) => Number(p.id)))
const degBak = new Map()
for (const e of bak.edges || []) { const en = edgeEnds(e); if (!en) continue; degBak.set(en.a, (degBak.get(en.a) || 0) + 1); degBak.set(en.b, (degBak.get(en.b) || 0) + 1) }
for (const p of aliveBak) if ((degBak.get(Number(p.id)) || 0) > 0) iso.delete(Number(p.id))
const byId = new Map((main.points || []).map((p) => [Number(p.id), p]))
const inc = new Map()
for (const e of added) { const en = edgeEnds(e); if (!en) continue; for (const x of [en.a, en.b]) inc.set(x, (inc.get(x) || 0) + 1) }
const meta = (id) => {
  const p = byId.get(Number(id)) || (bak.points || []).find((x) => Number(x.id) === Number(id))
  if (!p) return null
  const len = [...String(p.text || '')].length
  const tl = [...String(p.title || '')].length
  const deg = degBak.get(Number(id)) || 0
  const i2 = inc.get(Number(id)) || 0
  return {
    command: len < 60 && (tl <= 10 || deg >= 20),
    longHub: len >= 60 && (deg >= 20 || i2 >= 5),
    regular: !(len < 60 && (tl <= 10 || deg >= 20)) && !(len >= 60 && (deg >= 20 || i2 >= 5)),
  }
}
const kept = [], removed = []
const seenKeep = new Set()
for (const e of added) {
  const en = edgeEnds(e); if (!en) { removed.push({ e, why: 'bad' }); continue }
  const aT = iso.has(en.a), bT = iso.has(en.b)
  let keep = false; let why = ''
  if (aT && bT) { keep = true; why = 'target-target' }
  else {
    const nb = aT ? en.b : (bT ? en.a : null)
    const m = nb ? meta(nb) : null
    if (m && m.command) { keep = false; why = 'command' }
    else if (m && m.longHub) { keep = false; why = 'longHub' }
    else { keep = true; why = 'regular' }
  }
  const k = keyOf(e)
  if (keep && k && seenKeep.has(k)) { keep = false; why = 'duplicate' }
  if (keep) {
    if (k) seenKeep.add(k)
    // 给保留的新边补来源，方便以后回滚/审计
    e.origin = String(e.type) === 'temporal' ? 'backfill-time' : 'link-repair-keep'
    kept.push(e)
  } else removed.push({ e, why })
}
const removedPairs = new Set(removed.map((x) => keyOf(x.e)))
const newEdges = (main.edges || []).filter((e) => {
  const k = keyOf(e)
  if (!k || bakPair.has(k)) return true
  return !removedPairs.has(k)
})
const counts = removed.reduce((o, x) => { o[x.why] = (o[x.why] || 0) + 1; return o }, {})
console.log(JSON.stringify({
  mode: apply ? 'apply' : 'dry-run', backupPath,
  added: added.length, kept: kept.length, removed: removed.length, removedBy: counts,
  edgesBefore: (main.edges || []).length, edgesAfter: newEdges.length,
}, null, 1))
if (!apply) process.exit(0)
const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const backup = join(dir, 'data.json.prune-' + stamp + '.bak')
copyFileSync(mainPath, backup)
main.edges = newEdges
writeFileSync(mainPath, JSON.stringify(main, null, 2), 'utf8')
console.log(JSON.stringify({ ok: true, backup, edges: newEdges.length, keptOrigins: kept.reduce((o, e) => { o[e.origin] = (o[e.origin] || 0) + 1; return o }, {}) }, null, 1))
