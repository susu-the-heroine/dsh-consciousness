#!/usr/bin/env node
/** 图健康度：高重要孤岛要能被数出来；补边只接重要孤岛，不硬凑环。 */
import assert from 'node:assert/strict'
import { analyzeGraph, planLinks } from '../lib/graph-health.js'

const pts = [
  { id: 1, imp: 0.9, title: '核心一', text: '他答应把大肥鱼本地部署，算力成了第一件事。', entities: ['大肥鱼'], evidenceRef: { file: 'x.jsonl', line: 1 } },
  { id: 2, imp: 0.8, title: '核心二', text: '他答应成了以后把大肥鱼本地部署，算力优先。', entities: ['大肥鱼'], evidenceRef: { file: 'x.jsonl', line: 2 } },
  { id: 3, imp: 0.9, title: '孤岛', text: '路演邀约 12-29，8 分钟展示，BP 周五前交。', entities: ['路演'] },
  { id: 4, imp: 0.2, title: '小事', text: '今天吃了碗牛肉面，顺手记一下。', entities: ['面'] },
  { id: 5, imp: 0.9, title: '归档', text: '旧事归档了', archived: true },
]
const edges = [{ a: 1, b: 2, w: 0.3, type: 'related' }]
const a = analyzeGraph(pts, edges, { top: 5 })
assert.equal(a.active, 4)
assert.equal(a.archived, 1)
assert.equal(a.isolated, 2, '孤立数不对')
assert.equal(a.isolatedHighImp, 1, '高重要孤岛数不对：' + a.isolatedHighImp)
assert.equal(a.components, 3)
assert.equal(a.largestComponent, 2)
assert.equal(a.nodesIn2Core, 0, '两点一条边不该有环')
assert.equal(a.cycleRank, 0)
assert.equal(a.withEvidence, 2, '证据回边计数不对')
assert.equal(a.highImpNoEvidence, 1, '高重要无证据数不对：' + a.highImpNoEvidence)
assert.equal(a.supersedeTotal, 0)
assert.equal(a.conflictTotal, 0)

const plan = planLinks(pts, edges, { minImp: 0.6 })
assert.deepEqual(plan.targets.map((x) => x.id).sort((x, y) => x - y), [3], '只该补 3（4 重要度 0.2 不该动）')
assert.ok(plan.newEdges.length > 0, '没补出边')
assert.ok(plan.added.every((x) => x.edges.length >= 1), '补边目标里有人没连上')
const after = analyzeGraph(pts, [...edges, ...plan.newEdges], { top: 5 })
// 叶子 4 不是补边目标，但 linkEdges 可能把它当邻居连上；只要求不主动把它当孤岛补。
assert.equal(after.isolated, 0, '补完还有孤立：' + after.isolated)
assert.equal(after.isolatedHighImp, 0, '补完还有高重要孤立：' + after.isolatedHighImp)
assert.ok(after.largestComponent === 4, '最大连通分量没变：' + after.largestComponent)
console.log('PASS 图健康：4 活跃/1 归档、孤立 2、高重要孤岛 1；只把重要孤岛当补边目标（0.2 的叶子不主动补）；补完高重要孤岛 0、最大分量 2→4')
