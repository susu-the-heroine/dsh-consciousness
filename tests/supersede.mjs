#!/usr/bin/env node
/** 显式改口链：supersedes 只给旧卡挂链，不删旧卡；跳过自己/已死/已链。 */
import assert from 'node:assert/strict'
import { markSupersededInData } from '../lib/supersede.js'

const data = { points: [
  { id: 982, title: '旧融资口径', text: '旧条款', factKey: 'project.funding_terms' },
  { id: 1049, title: '新融资口径', text: '新条款', factKey: 'project.funding_terms' },
  { id: 4, title: '规矩', text: '规矩', rule: true },
  { id: 5, title: '死卡', text: '死卡', dead: true },
  { id: 6, title: '已链旧卡', text: '已链', supersededBy: 777 },
] }
const r = markSupersededInData(data, 1049, [982, 1049, 5, 6, 999], 123456)
assert.deepEqual(r.changed, [982, 6])
assert.equal(data.points.find((p) => p.id === 982).supersededBy, 1049)
assert.equal(data.points.find((p) => p.id === 982).supersededAt, 123456)
assert.equal(data.points.find((p) => p.id === 982).prevSupersededBy, null)
assert.equal(data.points.find((p) => p.id === 6).supersededBy, 1049)
assert.equal(data.points.find((p) => p.id === 6).prevSupersededBy, 777)
assert.equal(data.points.find((p) => p.id === 4).supersededBy, undefined)
assert.equal(data.points.find((p) => p.id === 5).supersededBy, undefined)
assert.ok(r.skipped.some((x) => x.id === 5 && x.why === 'dead-or-archived'))
assert.deepEqual(markSupersededInData(data, 0, [982]).changed, [])
assert.deepEqual(markSupersededInData(null, 1, [982]).changed, [])
console.log('PASS 显式改口链：supersededBy 挂链、不删旧卡、跳过死/已链/自己')
