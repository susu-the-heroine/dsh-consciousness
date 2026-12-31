/** H283（R-P1-03 复核补丁）：有句子被标存疑时，bestAssertionFor 不回退 null（否则注入会拿整卡正文把 doubted 句带出去）。 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { buildAssertions, bestAssertionFor, assertionsOf } from '../lib/assertions.js'

const mk = () => { const c = { id: 1, text: '第一句是假的。第二句是真的。第三句也在。' }; c.assertions = buildAssertions(c.text); return c }
test('H283：全 doubted 给提示句不泄漏；部分 doubted + 问句不沾边时只列 active 句', () => {
  const a = mk(); for (const x of a.assertions) x.state = 'doubted'
  assert.equal(assertionsOf(a).length, 0)
  const r = bestAssertionFor(a, '随便问问')
  assert.ok(r && !/第一句是假的|第二句是真的|第三句/.test(String(r.text)), '全 doubted 还泄漏原文：' + JSON.stringify(r))
  assert.match(String(r.text), /存疑/)
  const b = mk(); b.assertions[0].state = 'doubted'
  const r2 = bestAssertionFor(b, '完全无关的话')
  assert.ok(r2 && !String(r2.text).includes('第一句是假的'), '部分 doubted 仍泄漏被怀疑句：' + JSON.stringify(r2))
  assert.match(String(r2.text), /第二句是真的/)
  const r3 = bestAssertionFor(b, '第二句是真的吗')
  assert.equal(r3 && r3.text, '第二句是真的')
})
