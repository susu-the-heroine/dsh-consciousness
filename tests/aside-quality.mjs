#!/usr/bin/env node
/** 顺带想起：不取边表第一条；优先权重/共享实体，避开短命令与高频长 hub。 */
import assert from 'node:assert/strict'
import { asideFor } from '../lib/tools.js'

const pts = [
  { id: 1, title: '目标卡', text: '这是一条足够长的目标卡正文，用来和邻居发生关系。', entities: ['融资'], born: 1 },
  { id: 2, title: '行', text: '行', entities: [], born: 1 },
  { id: 3, title: '长吐槽枢纽', text: '这是一条很长很长的吐槽枢纽卡，很多目标都连到它上面，但它其实是个大杂烩。', entities: [], born: 1 },
  { id: 4, title: '融资条款', text: '融资条款口径：100 万 / 15%，期权池 5%，创始人 80%，这是一条正常的主题卡。', entities: ['融资'], born: 1 },
  { id: 5, title: '无关普通卡', text: '这条也够长，但和融资没有关系，只是一条普通卡。', entities: ['别的'], born: 1 },
]
const edges = [
  { a: 1, b: 2, w: 0.22, type: 'related' },     // 短命令，先 append
  { a: 1, b: 3, w: 0.22, type: 'related' },     // 长 hub
  { a: 1, b: 4, w: 0.15, type: 'same_entity' }, // 正常主题 + 共享实体 → 应选它
  { a: 1, b: 5, w: 0.18, type: 'related' },
]
// 让 3 号成为高频 hub
for (let i = 100; i < 120; i++) edges.push({ a: i, b: 3, w: 0.1, type: 'related' })

const data = { points: pts, edges }
const out = asideFor(1, data, [1])
assert.match(out, /融资条款/, '没优先选共享实体/正常卡：' + out)
assert.doesNotMatch(out, /长吐槽枢纽|顺带想起另一件：行/, '选了短命令/hub：' + out)

const onlyBad = asideFor(1, { points: pts, edges: edges.slice(0, 2) }, [1])
assert.equal(onlyBad, '', '只有短命令/hub 时不该硬提：' + onlyBad)
console.log('PASS 顺带想起：优先共享实体/正常卡，避开短命令与高频 hub；全是坏邻居时宁可不提')
