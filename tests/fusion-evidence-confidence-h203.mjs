/** H203（R-P0-04）：置信与证据分开——doubt 不改 source/不写 verifiedAt；confirm 清 doubtWhy/gaps；有 E0 原话不按低置信软说。 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { confirm, doubt } from '../lib/uncertainty.js'
import { answerPolicy } from '../lib/ask-policy.js'
const NOW = Date.UTC(2026, 11, 30, 0, 0, 0)
test('H203：doubt 不改 source、不写 verifiedAt；confirm 写 verifiedAt 并清 doubtWhy/gaps', () => {
  const p = { id: 1, confidence: 0.85, source: 'he', verifiedAt: 0, doubtWhy: '旧怀疑', gaps: [{ slot: 'time' }] }
  doubt(p, NOW + 10)
  assert.equal(p.confidence, 0.25)
  assert.equal(p.source, 'he', 'source 不能被 doubt 改成 guess')
  assert.equal(p.verifiedAt, 0, 'doubt 不能写 verifiedAt')
  assert.equal(p.doubted, true)
  confirm(p, NOW + 20)
  assert.equal(p.confidence, 0.95)
  assert.equal(p.verifiedAt, NOW + 20)
  assert.equal(p.doubtWhy, undefined, 'confirm 清 doubtWhy')
  assert.deepEqual(p.gaps, [], 'confirm 清 gaps')
})
const base = { born: 0, entities: [], conflictWith: [] }
test('H203：同一张低置信卡，无 E0 原话 → hold；有 E0 原话 → 不 hold、不半信软说', () => {
  const q = '他骂我是不是测这条线'
  const low = { ...base, id: 2, title: '他骂我是为了测这条线', text: '他骂我一顿，是为了测这条线。', confidence: 0.3 }
  const itemNo = { p: { ...low }, score: 0.9, evidenceWho: 'other' }
  const rNo = answerPolicy({ query: q, top: itemNo, candidates: [itemNo], now: NOW, evidenceWho: 'other' })
  assert.equal(rNo.mode, 'hold', '无原话低置信应 hold')
  const itemE0 = { p: { ...low }, score: 0.9, evidenceWho: 'user' }
  const rE0 = answerPolicy({ query: q, top: itemE0, candidates: [itemE0], now: NOW, evidenceWho: 'user' })
  assert.notEqual(rE0.mode, 'hold', '有 E0 原话不应 hold')
  assert.ok(!/半信|存疑/.test(String(rE0.note || '')), '有 E0 原话不按低置信软说：' + rE0.note)
})
test('H203：0.6 中置信无原话 → 半信；有 E0 原话 → 不出半信', () => {
  const q = '他骂我是不是测这条线'
  const mid = { ...base, id: 3, title: '他骂我是为了测这条线', text: '他骂我一顿，是为了测这条线。', confidence: 0.6 }
  const itemNo = { p: { ...mid }, score: 0.9, evidenceWho: 'other' }
  const rNo = answerPolicy({ query: q, top: itemNo, candidates: [itemNo], now: NOW, evidenceWho: 'other' })
  assert.match(String(rNo.note || ''), /半信/, '无原话应半信')
  const itemE0 = { p: { ...mid }, score: 0.9, evidenceWho: 'user' }
  const rE0 = answerPolicy({ query: q, top: itemE0, candidates: [itemE0], now: NOW, evidenceWho: 'user' })
  assert.ok(!/半信/.test(String(rE0.note || '')), '有原话不出半信：' + rE0.note)
})
