/** H258（R-P1-22 尾）：问「还要多久」但卡上没有到期/起止日期 → 不硬算，hold；有日期才放行。 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { answerPolicy } from '../lib/ask-policy.js'

const base = { id: 1, title: '项目进度', text: '项目还在做，没写日期。', kind: 'fact', confidence: 0.85, born: Date.now() - 86400000 }
const mk = (p) => ({ p, score: 0.9 })
test('H258：无起止日期的「还要多久/还剩几天」0 硬算；有 due 或日期就不拦', () => {
  for (const q of ['他还要多久才能好', '那个项目还剩几天', '还要等多久啊', '还有几个月结束']) {
    const r = answerPolicy({ query: q, candidates: [mk(base)] })
    assert.equal(r.mode, 'hold', q + ' 应 hold，实得 ' + JSON.stringify(r))
    assert.equal(r.reason, 'duration-unknown', q + ' 原因不对：' + r.reason)
    assert.match(String(r.note || ''), /没记到起止日期|别硬算/)
  }
  // 有 due 的承诺卡：不按 duration-unknown 拦
  const due = { ...base, id: 2, kind: 'promise', promiseDue: Date.now() + 5 * 86400000, promiseWhat: '配机器' }
  const r2 = answerPolicy({ query: '还要多久才能配机器', candidates: [mk(due)] })
  assert.notEqual(r2.reason, 'duration-unknown', '有 due 还被 duration 拦：' + JSON.stringify(r2))
  // 正文里写了「还有 10 天」：不拦
  const dated = { ...base, id: 3, title: '倒计时', text: '活动还有 10 天开始，预计月底结束。' }
  const r3 = answerPolicy({ query: '那个活动还剩几天', candidates: [mk(dated)] })
  assert.notEqual(r3.reason, 'duration-unknown', '有日期还被 duration 拦：' + JSON.stringify(r3))
})
