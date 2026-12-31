#!/usr/bin/env node
/**
 * 给高重要孤岛补边（人工可控）：
 *   node scripts/link-isolated.mjs --sea main --min-imp 0.6            # dry-run
 *   node scripts/link-isolated.mjs --sea main --min-imp 0.6 --apply --yes
 * 写前备份、锁内复核、原子写；只补活跃且 0 度、imp≥阈值的卡，叶子不硬接。
 */
import { copyFileSync } from 'node:fs'
import { join } from 'node:path'
import { readSea, writeSea, lockSea, unlockSea, seaDir } from '../lib/store-js.js'
import { analyzeGraph, planLinks } from '../lib/graph-health.js'

const arg = (name, dft = '') => {
  const i = process.argv.indexOf(name)
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : dft
}
const has = (name) => process.argv.includes(name)
const sea = arg('--sea', 'main')
const minImp = Number(arg('--min-imp', '0.6'))
const APPLY = has('--apply')
const YES = has('--yes')

function build(data) {
  const p = planLinks(data.points || [], data.edges || [], { minImp })
  return { ...data, edges: [...(data.edges || []), ...p.newEdges] }
}

const data0 = readSea(sea)
if (!data0) { console.error('读不到海：' + sea); process.exit(2) }
const before = analyzeGraph(data0.points || [], data0.edges || [])
const p = planLinks(data0.points || [], data0.edges || [], { minImp })
console.log(JSON.stringify({
  mode: APPLY ? 'apply' : 'dry-run', sea, minImp,
  before: { isolated: before.isolated, isolatedHighImp: before.isolatedHighImp, largest: before.largestComponent },
  targets: p.targets.length, newEdges: p.newEdges.length,
  sample: p.added.slice(0, 6),
}, null, 1))
if (!APPLY) process.exit(0)
if (!YES) { console.error('要真写必须带 --apply --yes'); process.exit(2) }

const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const backup = join(seaDir(sea), 'data.json.link-' + stamp + '.bak')
copyFileSync(join(seaDir(sea), 'data.json'), backup)
const lock = lockSea(sea)
try {
  const data = readSea(sea)
  if (!data) throw new Error('锁内读不到海')
  const after = build(data)
  const r = writeSea(sea, after, lock)
  if (!r || !r.ok) throw new Error('writeSea 失败：' + ((r && r.err) || ''))
  const chk = analyzeGraph(after.points || [], after.edges || [])
  console.log(JSON.stringify({ ok: true, backup, isolatedBefore: before.isolated, isolatedAfter: chk.isolated, highImpBefore: before.isolatedHighImp, highImpAfter: chk.isolatedHighImp, edges: after.edges.length }, null, 2))
} catch (e) {
  try { unlockSea(lock) } catch {}
  console.error('补边失败：' + (e && e.message ? e.message : e))
  process.exit(1)
}
