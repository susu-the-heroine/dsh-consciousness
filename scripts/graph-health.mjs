#!/usr/bin/env node
/** 识海图体检（只读）：节点/边/连通分量/高重要孤岛/2-core/边类型；可带 --links 出补边方案，不写盘。 */
import { readSea } from '../lib/store-js.js'
import { analyzeGraph, planLinks } from '../lib/graph-health.js'

const arg = (name, dft = '') => {
  const i = process.argv.indexOf(name)
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : dft
}
const sea = arg('--sea', 'main')
const minImp = Number(arg('--min-imp', '0.6'))
const data = readSea(sea) || {}
const a = analyzeGraph(data.points || [], data.edges || [], { top: Number(arg('--top', '20')) })
console.log(JSON.stringify(a, null, 1))
if (process.argv.includes('--links')) {
  const p = planLinks(data.points || [], data.edges || [], { minImp })
  console.log('=== 补边方案（dry-run，不写盘）===')
  console.log(JSON.stringify({ targets: p.targets.length, edges: p.newEdges.length, added: p.added }, null, 1))
}
