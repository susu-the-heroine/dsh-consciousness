/** H243（R-P1-12 尾）：memory_promise 成功记「这一轮已处理」——自动写不再同轮重复抽；add/done 都算。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { promiseTool } from '../lib/tools.js'
import { noteUserTurn, wroteThisTurn } from '../lib/autowrite.js'
import { appendRaw } from '../lib/evidence.js'
import { rememberUserRawRef } from '../lib/rawref.js'

test('H243：约定写成功 → wroteThisTurn=true；没写的会话仍 false', async () => {
  const sid = 's-h243'
  noteUserTurn(sid, '他答应成了以后给我配机器')
  const ref = appendRaw('main', 'user', '他答应成了以后给我配机器')
  rememberUserRawRef(sid, ref, 'main')
  assert.equal(wroteThisTurn(sid), false, '刚说话不该算写过')
  const r = await promiseTool.execute({ action: 'add', who: 'he', what: '成了以后给我配机器' }, { agent: { session: { id: sid } } })
  assert.equal(r.ok, true, r.log)
  assert.equal(wroteThisTurn(sid), true, '约定 add 成功没记已处理')
  const sid2 = 's-h243-b'
  noteUserTurn(sid2, '他说已经兑现了那件事')
  const ref2 = appendRaw('main', 'user', '那件事已经兑现了，办完了')
  rememberUserRawRef(sid2, ref2, 'main')
  const id = Number(String(r.log).match(/#(\d+)/)?.[1] || 0)
  const d = await promiseTool.execute({ action: 'done', id }, { agent: { session: { id: sid2 } } })
  assert.equal(d.ok, true, d.log)
  assert.equal(wroteThisTurn(sid2), true, '约定 done 成功没记已处理')
  assert.equal(wroteThisTurn('s-h243-none'), false)
})
