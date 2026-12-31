/** H277（R-P1-04）：答案缺口对齐——why 题原因卡从 top5 进前 3/选原因句；缺 need 不改；模式 off/shadow/on。 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { needOf, rerankForNeed, reasonSentenceOf, modeOf } from '../lib/answer-need.js'
import { buildAssertions, bestAssertionFor } from '../lib/assertions.js'

const C = (id, title, text) => ({ p: { id, title, text }, score: 0.9 })
test('H277：why 重排进前三、选原因句；普通题/无原因不出手；模式判定', () => {
  assert.equal(needOf('项目为什么失败了').kind, 'why')
  assert.equal(needOf('谁负责这事').kind, 'who')
  assert.equal(needOf('哪天出发').kind, 'when')
  assert.equal(needOf('做了几轮').kind, 'count')
  assert.equal(needOf('他怎么看').kind, 'attitude')
  assert.equal(needOf('今天天气不错'), null)
  assert.equal(modeOf({}), 'off'); assert.equal(modeOf({ C2_ANSWER_UTILITY: 'shadow' }), 'shadow'); assert.equal(modeOf({ C2_ANSWER_UTILITY: 'on' }), 'on')

  const cands = [C(1, '流水账', '项目做了一年。'), C(2, '过程', '大家都很累。'), C(3, '杂事', '办公室搬了。'), C(4, '复盘', '项目黄了。因为资金链断了。'), C(5, '别的', '换了个方向。')]
  const rr = rerankForNeed(cands, { kind: 'why' })
  assert.equal(rr.fills, 1); assert.equal(rr.movedId, 4)
  assert.equal(rr.cands[2].p.id, 4, '原因卡没进前三：' + rr.cands.map((x) => x.p.id).join(','))
  assert.equal(rr.cands.length, cands.length, '增/减了卡数')
  assert.deepEqual(rr.cands.map((x) => x.p.id).sort(), [1, 2, 3, 4, 5])
  // 已有原因卡在前三：不动
  const rr2 = rerankForNeed([C(9, '原因', '因为下暴雨。'), C(1, 'a', 'x'), C(2, 'b', 'y')], { kind: 'why' })
  assert.equal(rr2.fills, 0); assert.equal(rr2.cands[0].p.id, 9)
  // 没有原因卡：missing
  const rr3 = rerankForNeed([C(1, 'a', 'x'), C(2, 'b', 'y')], { kind: 'why' })
  assert.equal(rr3.missing, true); assert.equal(rr3.fills, 0)
  // 非 why：不动
  assert.equal(rerankForNeed(cands, { kind: 'who' }).fills, 0)
  assert.equal(rerankForNeed(cands, null).fills, 0)

  // 多句卡选原因句
  assert.equal(reasonSentenceOf('项目做了一年。因为资金链断了。团队散了。'), '因为资金链断了')
  const card = { id: 20, text: '项目做了一年。因为资金链断了。团队散了。' }
  card.assertions = buildAssertions(card.text)
  const picked = bestAssertionFor(card, '项目为什么停了', { need: { kind: 'why' } })
  assert.ok(picked && picked.text === '因为资金链断了', '没选原因句：' + JSON.stringify(picked))
})
