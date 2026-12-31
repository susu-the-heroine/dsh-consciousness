/** H410（T-P0-05）：memory_promise 写 due/condition；promiseTriggers 认到期/条件；C2_PROMISE=on 时旧无条件块让位。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { promiseTool } from '../lib/tools.js'
import { readSea } from '../lib/store.js'
import { promiseTriggers } from '../lib/promise-trigger.js'

test('H410：memory_promise 收 dueAt/condition 并落 promiseDue/promiseCondition', async () => {
  const r = await promiseTool.execute({ action: 'add', who: 'he', what: '发版后配机器', dueAt: '2026-12-31', condition: '等发版后' }, {})
  assert.equal(r.ok, true, r.log)
  const c = (readSea('main').points || []).find((p) => p.kind === 'promise' && p.promiseWhat === '发版后配机器')
  assert.ok(c, '约定卡没落盘')
  assert.equal(c.promiseCondition, '等发版后')
  assert.ok(Number(c.promiseDue) > 0, 'promiseDue 没落盘')
  const t = promiseTriggers({ points: readSea('main').points || [], query: '发版的事怎么样了', now: Number(c.promiseDue) })
  assert.ok(t.triggers.some((x) => Number(x.id) === Number(c.id)), '到期/语境没触发：' + JSON.stringify(t.triggers))
})
test('H410：C2_PROMISE=on 时旧无条件承诺块的闸在', () => {
  const src = readFileSync(new URL('../lib/inject.js', import.meta.url), 'utf8')
  assert.match(src, /_pmNow !== 'on'/, 'inject 里没有 C2_PROMISE=on 跳过旧块的闸')
})
