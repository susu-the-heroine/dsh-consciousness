// H144（C11b 本窗不记）：意图识别 + 窗口级闸 + memory_add 硬闸。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
const root = mkdtempSync(join(tmpdir(), 'h144-norecord-'))
process.env.CONSCIOUSNESS_HOME = root
const rg = await import('../lib/record-gate.js')
const { addTool } = await import('../lib/tools.js')

test('H144 意图识别：本窗先别记 on；可以记了 off；普通话 null', () => {
  assert.equal(rg.detectNorecordIntent('这个窗口先别记了'), 'on')
  assert.equal(rg.detectNorecordIntent('本窗不记，先聊会儿'), 'on')
  assert.equal(rg.detectNorecordIntent('可以记了'), 'off')
  assert.equal(rg.detectNorecordIntent('恢复记忆'), 'off')
  assert.equal(rg.detectNorecordIntent('今天天气不错'), null)
})

test('H144 窗口级闸：设/查/到期/解', () => {
  const set = rg.setNoRecord({ sea: 'main', sid: 's-test', minutes: 30 })
  assert.equal(set.ok, true)
  assert.equal(rg.isNoRecord({ sea: 'main', sid: 's-test' }), true)
  assert.equal(rg.isNoRecord({ sea: 'main', sid: 'other' }), false)
  assert.equal(rg.isNoRecordSea('main'), true)
  assert.equal(rg.isNoRecordSea('promo-demo'), false)
  assert.equal(rg.isNoRecord({ sea: 'main', sid: 's-test', now: Date.now() + 31 * 60000 }), false, '到期自动失效')
  const c = rg.clearNoRecord({ sea: 'main', sid: 's-test' })
  assert.equal(c.ok, true)
  assert.equal(rg.isNoRecord({ sea: 'main', sid: 's-test' }), false)
})

test('H144 memory_add 硬闸：本窗不记时拒绝；解除后放行', async () => {
  rg.setNoRecord({ sea: 'main', sid: 's-test', minutes: 30 })
  const r = await addTool.execute({ title: '测试条目', text: '本窗不记期间这条不许进库，测试用。', sea: 'main' }, {})
  assert.equal(r.ok, false)
  assert.equal(r.gate, 'norecord')
  assert.match(r.log, /本窗不记/)
  rg.clearNoRecord({ sea: 'main', sid: 's-test' })
  const r2 = await addTool.execute({ title: '解除后条目', text: '解除之后这条可以进来，测试用。', sea: 'main' }, {})
  assert.equal(r2.ok, true)
})
