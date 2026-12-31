/** H260（R-P1-22 尾）：先后/顺序题里混进估日期/没日期的卡 → 不做严格先后，软说；都有确切日期才放行。 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { answerPolicy } from '../lib/ask-policy.js'

const NOW = Date.now()
const card = (id, title, text, extra = {}) => ({ p: { id, title, text, kind: 'fact', confidence: 0.85, born: NOW - id * 86400000, ...extra }, score: 0.9 })
test('H260：估日期/无日期卡不参与先后强排序 → hedge；都有真日期不拦；非排序题不拦', () => {
  const a = card(1, '先发生的事', '那天他去了济南。')
  const bEst = card(2, '估日期的事', '后来他搬到济南了。', { bornEstimated: true })
  const bNo = card(3, '没日期的事', '他后来搬到济南了。', { born: 0 })
  for (const q of ['这两件事谁先谁后', '按顺序说说先后', '哪个先发生的', '哪句在前']) {
    const r = answerPolicy({ query: q, candidates: [a, bEst] })
    assert.equal(r.mode, 'hedge', q + ' 应 hedge，实得 ' + JSON.stringify(r))
    assert.equal(r.reason, 'order-estimated', q + ' 原因不对：' + r.reason)
    assert.match(String(r.note || ''), /估的|没日期|严格先后/)
    const r2 = answerPolicy({ query: q, candidates: [a, bNo] })
    assert.equal(r2.reason, 'order-estimated', q + ' 无日期也没拦：' + JSON.stringify(r2))
  }
  // 两张都有确切日期：不按 order-estimated 拦
  const c = card(4, '后来的事', '他后来又去了济南。')
  const r3 = answerPolicy({ query: '这两件事谁先谁后', candidates: [a, c] })
  assert.notEqual(r3.reason, 'order-estimated', '都有真日期还被拦：' + JSON.stringify(r3))
  // 普通问句不拦
  const r4 = answerPolicy({ query: '他后来搬哪了', candidates: [a, bEst] })
  assert.notEqual(r4.reason, 'order-estimated')
})
