/** H285（独立复核 #3）：规则/设定/承诺类卡与超 2400 字卡，按句 doubt 后也不得回退整卡正文把 doubted 句带出去。 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { buildAssertions, bestAssertionFor, markAssertion } from '../lib/assertions.js'

const mkc = (extra = {}) => { const c = { id: 1, text: '第一句设定。第二句设定。', kind: 'setting', ...extra }; c.assertions = buildAssertions(c.text); return c }
test('H285：setting/rule 卡按句 doubt 不回退整卡；>2400 字卡按句 doubt 不回退整卡', () => {
  for (const kind of ['setting', 'fact']) {
    const c = mkc({ kind, rule: kind === 'setting' })
    markAssertion(c, c.assertions[0].aid, 'doubted')
    const r = bestAssertionFor(c, '完全无关的问题')
    assert.ok(r && !String(r.text).includes('第一句设定'), kind + ' 卡把 doubted 句带出来了：' + JSON.stringify(r))
    assert.match(String(r.text), /第二句设定|存疑/)
  }
  // 超 2400 字卡：writer 存了 assertions，doubt 一句后不能回退整卡
  const longText = Array.from({ length: 60 }, (_, i) => '第' + (i + 1) + '句是正文内容，用来把这张卡拉长到超过两千四百字。').join('')
  const c = { id: 2, text: longText, kind: 'fact', assertions: buildAssertions(longText) }
  assert.ok(c.assertions.length >= 2 && c.assertions.length <= 24, '长卡 assertions 数：' + c.assertions.length)
  markAssertion(c, c.assertions[0].aid, 'doubted')
  const r = bestAssertionFor(c, '完全无关的问题')
  assert.ok(r && !String(r.text).includes('第1句是正文内容'), '长卡把 doubted 句带出来了：' + String(r.text).slice(0, 80))
  assert.ok(String(r.text).length < 400, '长卡回退成了整卡正文：' + String(r.text).length)
})
