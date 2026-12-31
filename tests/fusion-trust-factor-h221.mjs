/** H221（R-P1-02）：信任分档统一——确认 1.15 / 正常 1.00 / 半信 0.85 / 怀疑 0.55；待复核 ×0.75；排序最后一步乘；rel 不混。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { trustFactor, rankWeight, confirm, doubt } from '../lib/uncertainty.js'
import { usageTag } from '../lib/usage.js'

const T = 1700000000000
test('H221：五档边界', () => {
  assert.equal(trustFactor({ confidence: 0.85 }), 1.0)
  assert.equal(trustFactor({ confidence: 0.95, verifiedAt: T }), 1.15)
  assert.equal(trustFactor({ confidence: 0.91 }), 1.15, '≥0.91 算确认档')
  assert.equal(trustFactor({ confidence: 0.6 }), 1.0)
  assert.equal(trustFactor({ confidence: 0.59 }), 0.85, '0.4–0.6 半信档')
  assert.equal(trustFactor({ confidence: 0.4 }), 0.85)
  assert.equal(trustFactor({ confidence: 0.39 }), 0.55, '<0.4 怀疑档')
  assert.equal(trustFactor({ confidence: 0.25 }), 0.55)
})
test('H221：待复核 ×0.75；doubted 压到怀疑档', () => {
  assert.equal(trustFactor({ confidence: 0.85, needsReview: true }), 0.75)
  assert.equal(trustFactor({ confidence: 0.95, verifiedAt: T, needsReview: true }), 0.8625)
  assert.equal(trustFactor({ confidence: 0.5, needsReview: true }), 0.6375)
  assert.equal(trustFactor({ confidence: 0.8, doubted: true }), 0.55, 'doubted 的卡不能还在正常档')
})
test('H221：确认/怀疑改变 top1 方向（同分卡，只差信任档）', () => {
  const a = { id: 1, confidence: 0.85, verifiedAt: T }
  const b = { id: 2, confidence: 0.85 }
  const sA = rankWeight(a) * trustFactor(a), sB = rankWeight(b) * trustFactor(b)
  assert.ok(sA > sB, '确认卡应排在正常卡前')
  const c = { id: 3, confidence: 0.25 }
  assert.ok(sB > rankWeight(c) * trustFactor(c), '怀疑卡应排在正常卡后')
  // 独立算：rel 分不参与信任乘——同一 rel 下信任档只乘最后一步
  const rel = 0.9
  assert.ok(rel * rankWeight(a) * trustFactor(a) > rel * rankWeight(c) * trustFactor(c))
})
test('H221：verifiedAt 只在 confirm 写；doubt 不写；搜索行带 ·待复核', () => {
  const p = { id: 1, confidence: 0.85, verifiedAt: 0, needsReview: true }
  doubt(p, T)
  assert.equal(p.verifiedAt, 0, 'doubt 写了 verifiedAt')
  confirm(p, T + 10)
  assert.equal(p.verifiedAt, T + 10, 'confirm 没写 verifiedAt')
  assert.equal(usageTag({ id: 1, confidence: 0.85, needsReview: true }), '〔摘要·未绑原话·待复核〕')
  assert.equal(trustFactor({ confidence: 0.85, needsReview: true }), 0.75)
})
