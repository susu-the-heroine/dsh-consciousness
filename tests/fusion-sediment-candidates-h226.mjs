/** H226（R-P1-11）：沉淀候选重写——独立 episode（同 raw 只算一次）、真日期、原话证据、反例/存疑、falsifier 闸；旧库无真日期要说为什么。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { findSedimentCandidates } from '../lib/analysis.js'
import { sedimentTool } from '../lib/tools.js'

const DAY = 86400000
const T0 = Date.UTC(2026, 11, 20)
const card = (id, extra = {}) => ({ id, title: '卡' + id, text: '正文', kind: 'fact', entities: ['火锅'], category: ['偏好'], layer: 'experience', confidence: 0.85, born: T0 + id * DAY, evidenceRef: { file: 'raw.jsonl', line: id }, writer: 'main', ...extra })
const find = (pts, key = '火锅|偏好') => findSedimentCandidates({ points: pts }).find((x) => x.key === key)

test('H226：3 个独立场景 + 3 个真日期 + ≥2 原话证据 + 无反例 → 只剩 falsifier 一条，可写认识', () => {
  const pts = [card(1), card(2), card(3), card(4)]
  const c = find(pts)
  assert.ok(c, '应出候选')
  assert.equal(c.episodes, 4); assert.equal(c.days, 4); assert.equal(c.quoted, 4)
  assert.equal(c.promotable, true, '应可写认识：' + JSON.stringify(c.gateMissing))
  assert.deepEqual(c.evidenceIds, [1, 2, 3, 4])
  assert.equal(c.gateMissing.length, 1); assert.match(c.gateMissing[0], /falsifier/)
  assert.match(c.why, /4 个独立场景、4 个真日期/)
})
test('H226：同一 raw / 同一场说三遍只算 1 个 episode，不够格', () => {
  const pts = [card(1, { rawRef: 'same-raw' }), card(2, { rawRef: 'same-raw', evidenceRef: { file: 'raw.jsonl', line: 9 } }), card(3, { rawRef: 'same-raw', evidenceRef: { file: 'raw.jsonl', line: 10 } })]
  const c = find(pts)
  assert.equal(c.episodes, 1, '同 raw 应只算一次')
  assert.equal(c.promotable, false)
  assert.ok(c.gateMissing.some((x) => /独立场景/.test(x)))
})
test('H226：估日期（bornEstimated）不算不同日子；全估 → 明说为什么没有真日期', () => {
  const est = [card(1, { bornEstimated: true }), card(2, { bornEstimated: true }), card(3, { bornEstimated: true })]
  const c = find(est)
  assert.equal(c.days, 0)
  assert.equal(c.promotable, false)
  assert.ok(c.gateMissing.some((x) => /没有真日期/.test(x)), JSON.stringify(c.gateMissing))
  assert.match(c.why, /估日期|无日期/)
})
test('H226：导入批整条排除（writer=import）；不够 3 条就不出候选', () => {
  const pts = [card(1), card(2), card(3), card(4, { writer: 'import' }), card(5, { writer: 'import' })]
  const c = find(pts)
  assert.equal(c.count, 3, '导入卡不该算进候选')
  assert.match(c.why, /导入批 2 条/)
  assert.equal(find([card(1), card(2), card(3, { writer: 'import' })]), undefined, '导入批后不足 3 条应不出候选')
})
test('H226：原话证据不足、有反例/待复核都不晋升', () => {
  const fewQ = [card(1, { evidenceRef: null }), card(2, { evidenceRef: null }), card(3)]
  const c1 = find(fewQ)
  assert.equal(c1.promotable, false)
  assert.ok(c1.gateMissing.some((x) => /原话证据/.test(x)))
  const counter = [card(1), card(2), card(3, { needsReview: true })]
  const c2 = find(counter)
  assert.equal(c2.promotable, false)
  assert.ok(c2.gateMissing.some((x) => /反例或待复核/.test(x)))
})
test('H226：memory_sediment list 打出为什么/证据/独立场景', async () => {
  const r = await sedimentTool.execute({ action: 'list' }, {})
  assert.equal(r.ok, true)
  // 沙箱海此时无候选；只验不报错、不写
  assert.match(r.log, /暂时没有该沉淀的|已经沉淀的认识|该沉淀成认识的/)
})
