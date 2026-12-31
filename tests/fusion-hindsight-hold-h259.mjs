/** H259（R-P1-22 尾）：「当时就知道/事先预料到」——卡里没记当时就知道，就 hold，不把后知后觉说成当时知道。 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { answerPolicy } from '../lib/ask-policy.js'

const card = (id, title, text) => ({ p: { id, title, text, kind: 'fact', confidence: 0.85, born: Date.now() - 86400000 }, score: 0.9 })
test('H259：4 个「当时不可能知道」例 hold；卡里有当时就知道的记录才放行；普通问句不受影响', () => {
  const hindsight = card(1, '项目后来失败了', '项目做了一年，后来资金链断了，团队散了。')
  for (const q of ['他当时知道会失败吗', '他事先预料到会这样吗', '他一开始就看出来了吗', '那会儿他明白这事会崩吗']) {
    const r = answerPolicy({ query: q, candidates: [hindsight] })
    assert.equal(r.mode, 'hold', q + ' 应 hold，实得 ' + JSON.stringify(r))
    assert.equal(r.reason, 'hindsight-unknown', q + ' 原因不对：' + r.reason)
    assert.match(String(r.note || ''), /没记他当时就知道|别把后来/)
  }
  // 卡里明确记了当时就知道：放行，不按 hindsight 拦
  const knew = card(2, '他当场预警', '他当时就知道这事会崩，还提醒过大家。')
  for (const q of ['他当时知道会失败吗', '他事先预料到会这样吗']) {
    const r = answerPolicy({ query: q, candidates: [knew] })
    assert.notEqual(r.reason, 'hindsight-unknown', q + ' 有当时记录还被拦：' + JSON.stringify(r))
  }
  // 普通问句不受影响
  const r3 = answerPolicy({ query: '项目怎么失败的', candidates: [hindsight] })
  assert.notEqual(r3.reason, 'hindsight-unknown')
})
