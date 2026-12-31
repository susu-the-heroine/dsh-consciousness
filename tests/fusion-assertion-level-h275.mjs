/** H275（R-P1-03）：断言级——新卡写 assertions[]（span/hash/state，引号内不断句）；按句 doubt 只标目标句、兄弟句仍可选；旧卡懒拆不迁移。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { buildAssertions, assertionsOf, bestAssertionFor, markAssertion } from '../lib/assertions.js'
import { addTool } from '../lib/tools.js'
import { doubtTool, confirmTool } from '../lib/tools-uncertain.js'
import { readSea } from '../lib/store.js'

test('H275：引号感知拆句+span 合法；新卡写 assertions；按句 doubt 只标目标句；兄弟句可选；旧卡懒拆', async () => {
  // 1) 引号内句号不断句；span 指向原文
  const t = '他今天说「我下周去济南。别等我」。然后他笑了。晚上吃了火锅。'
  const as = buildAssertions(t)
  assert.equal(as.length, 3, '拆句数不对：' + JSON.stringify(as.map((x) => x.text)))
  assert.equal(as[0].text, '他今天说「我下周去济南。别等我」')
  for (const a of as) {
    assert.equal(t.slice(a.span[0], a.span[1]), a.text, 'span 对不上原文：' + a.text)
    assert.ok(a.aid && a.hash && a.state === 'active')
  }
  assert.equal(new Set(as.map((a) => a.aid)).size, 3)

  // 2) 新卡写 assertions
  const r = await addTool.execute({ title: '断言测试卡', text: '第一句是假设。第二句是真的。', kind: 'fact', sea: 'main' }, {})
  assert.equal(r.ok, true, r.log)
  const id = Number((r.log.match(/#(\d+)/) || [])[1])
  let card = (readSea('main').points || []).find((p) => Number(p.id) === id)
  assert.ok(card && Array.isArray(card.assertions) && card.assertions.length === 2, '新卡没写 assertions：' + JSON.stringify(card && card.assertions))
  assert.equal(card.assertions[0].text, '第一句是假设')
  assert.equal(card.assertions[1].text, '第二句是真的')
  const confBefore = card.confidence
  // 3) 按句怀疑第一句：只标这一句，整卡置信度不降
  const d = await doubtTool.execute({ id, aid: card.assertions[0].aid, why: '第一句是瞎猜', sea: 'main' }, {})
  assert.equal(d.ok, true, d.log)
  card = (readSea('main').points || []).find((p) => Number(p.id) === id)
  assert.equal(card.assertions[0].state, 'doubted'); assert.equal(card.assertions[1].state, 'active')
  assert.equal(card.confidence, confBefore, '按句怀疑不该降整卡置信度')
  // 4) 兄弟句仍可被选；被怀疑句不再参与
  const active = assertionsOf(card)
  assert.equal(active.length, 1); assert.equal(active[0].text, '第二句是真的')
  const pick = bestAssertionFor(card, '第二句是真的吗')
  assert.ok(pick && pick.text === '第二句是真的', '兄弟句没选上：' + JSON.stringify(pick))
  const pick2 = bestAssertionFor(card, '第一句是假设吗')
  assert.ok(!pick2 || !String(pick2.text).includes('第一句'), '被怀疑句还被选：' + JSON.stringify(pick2))
  // 5) 按句确认恢复
  const c = await confirmTool.execute({ id, aid: card.assertions[0].aid, sea: 'main' }, {})
  assert.equal(c.ok, true, c.log)
  card = (readSea('main').points || []).find((p) => Number(p.id) === id)
  assert.equal(card.assertions[0].state, 'confirmed')
  // 6) 旧卡没有 assertions：读时懒拆；markAssertion 也懒物化，不写盘迁移
  const old = { id: 99, text: '旧卡第一句。旧卡第二句。' }
  assert.equal(assertionsOf(old).length, 2)
  const mk = markAssertion(old, buildAssertions(old.text)[0].aid, 'doubted')
  assert.equal(mk.ok, true); assert.equal(old.assertions[0].state, 'doubted')
})
