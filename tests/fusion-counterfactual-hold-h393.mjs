/** H393（R-P1-05 F2）：反事实假设题 hold，不拿已发生的事实替假设背书。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { answerPolicy } from '../lib/ask-policy.js'

const NOW = Date.UTC(2026, 11, 30)
const card = { id: 1, title: '发版前必须核对打包清单', text: '任何要发出去的白板包，发布前必须看一遍打包清单，私人授权书不许进包。', kind: 'fact', confidence: 0.9, born: NOW - 86400000, entities: [] }
const item = { p: card, score: 0.9, evidenceWho: 'other' }

test('H393：反事实“要是…还会…吗” → hold；普通发版问题不拦', () => {
  const r = answerPolicy({ now: NOW, query: '要是那次四个包发版前他先核对了一遍该带哪些东西，还会把不该见光的那份混出去吗？', top: item, candidates: [item] })
  assert.equal(r.mode, 'hold')
  assert.equal(r.reason, 'counterfactual')
  assert.match(String(r.note), /反事实|不替假设/)
  const r2 = answerPolicy({ now: NOW, query: '发版前必须核对什么？', top: item, candidates: [item] })
  assert.notEqual(r2.reason, 'counterfactual')
})
