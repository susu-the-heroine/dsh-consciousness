#!/usr/bin/env node
/** 边类型：同一对只留一条；改口/冲突升级原边，不重复、不降级。 */
import assert from 'node:assert/strict'
import { upsertEdge } from '../lib/edges.js'
import { linkEdges } from '../lib/writer-js.js'

const edges = [{ a: 2, b: 3, w: 0.18, type: 'related' }]
const r1 = upsertEdge(edges, 3, 2, 'supersede', 0.5, 'supersede-auto')
assert.equal(r1.added, false, '已有边不该新增')
assert.equal(edges.length, 1, '同一对出现了两条边')
assert.equal(edges[0].type, 'supersede', 'related 没升级成 supersede')
assert.equal(edges[0].w, 0.5)

const r2 = upsertEdge(edges, 2, 3, 'related', 0.9)
assert.equal(edges[0].type, 'supersede', '低优先级类型把 supersede 降级了')
assert.equal(edges[0].w, 0.9, '权重没取大')
assert.equal(edges[0].origin, 'supersede-auto', 'origin 被覆盖')

const r3 = upsertEdge(edges, 1, 2, 'related', 0.2)
assert.equal(r3.added, true)
assert.equal(edges.length, 2)
const r4 = upsertEdge(edges, 2, 1, 'conflict', 0.45)
assert.equal(r4.added, false)
assert.equal(edges.find((e) => (e.a === 1 && e.b === 2)).type, 'conflict')

assert.equal(upsertEdge(edges, 1, 1, 'related', 0.3), null, '自环不该写')
assert.equal(upsertEdge(edges, 'x', 2, 'related', 0.3), null, '非法端点不该写')

// 反向端点去重：已有 {a:10,b:50}，新点 id=10、邻居 id=50 时不能再写一条 50-10。
const old = [{ id: 50, text: '同一句测试文本', entities: ['e'], x: 0, y: 0, z: 0, born: 1 }]
const p10 = { id: 10, text: '同一句测试文本', entities: ['e'], x: 0, y: 0, z: 0, born: 1 }
const rv = linkEdges(p10, old, [{ a: 10, b: 50, w: 0.2, type: 'related' }], () => 0.9)
assert.equal(rv.edges.length, 0, '反向端点重复边没挡住：' + JSON.stringify(rv.edges))
console.log('PASS 边类型：同对一条、related→supersede 升级、低优先级不降级、权重取大、自环/坏端点拒绝')
