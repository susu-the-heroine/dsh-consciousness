/** H211（T-P0-04）：改口/修复闭环写侧——changeKind + repair{status,oldIds,basis,closedBy}；confirm 关账、doubt 重开；修复账读侧派生。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { addTool } from '../lib/tools.js'
import { confirmTool, doubtTool } from '../lib/tools-uncertain.js'
import { readSea } from '../lib/store.js'
import { deriveRepairLedger } from '../lib/repair-ledger.js'

const card = (id) => (readSea('main').points || []).find((p) => Number(p.id) === Number(id))

test('H211：改口新卡落 changeKind + repair{open}；旧卡挂 supersededBy；修复账认作错记/未结', async () => {
  const old = await addTool.execute({ title: '那顿骂是测试', text: '他骂我一顿，是为了测这条线，不是真生气。', kind: 'fact', imp: 0.7 }, {})
  assert.equal(old.ok, true, old.log)
  const oldId = Number(String(old.log).match(/#(\d+)/)[1])
  const nw = await addTool.execute({
    title: '更正：那是真火', text: '他骂我不是测试，是真火了。', kind: 'fact', imp: 0.75,
    supersedes: [oldId], changeKind: 'correct', repairBasis: '他说那是真火不是测试',
  }, {})
  assert.equal(nw.ok, true, nw.log)
  const newId = Number(String(nw.log).match(/#(\d+)/)[1])
  const n = card(newId), o = card(oldId)
  assert.equal(n.changeKind, 'correct')
  assert.ok(n.repair && n.repair.status === 'open', 'repair 没落盘：' + JSON.stringify(n.repair))
  assert.deepEqual(n.repair.oldIds, [oldId])
  assert.equal(n.repair.basis, '他说那是真火不是测试')
  assert.equal(n.repair.closedBy, null)
  assert.equal(Number(o.supersededBy), newId, '旧卡没挂 supersededBy')
  const led = deriveRepairLedger(readSea('main').points)
  const e = led.entries.find((x) => x.oldId === oldId && x.newId === newId)
  assert.ok(e, '修复账没这条链')
  assert.equal(e.kind, 'misremember')
  assert.equal(e.state, 'open')
  assert.equal(e.repairStatus, 'open')
  assert.equal(e.basis, '他说那是真火不是测试')
  assert.equal(led.open >= 1, true)
})

test('H211：confirm 关账（verified/closedBy=user）；doubt 重开（disputed）', async () => {
  const pts = readSea('main').points
  const e0 = deriveRepairLedger(pts).entries.find((x) => x.repairStatus === 'open' && x.changeKind === 'correct')
  assert.ok(e0, '没有待确认的修复链')
  const cf = await confirmTool.execute({ id: e0.newId }, {})
  assert.equal(cf.ok, true, cf.log)
  const n = card(e0.newId)
  assert.equal(n.repair.status, 'verified')
  assert.equal(n.repair.closedBy, 'user')
  assert.ok(n.repair.closedAt > 0)
  let led = deriveRepairLedger(readSea('main').points)
  let e = led.entries.find((x) => x.oldId === e0.oldId && x.newId === e0.newId)
  assert.equal(e.state, 'verified')
  assert.equal(e.closedBy, 'user')
  const db = await doubtTool.execute({ id: e0.newId, why: '好像又不对' }, {})
  assert.equal(db.ok, true, db.log)
  const n2 = card(e0.newId)
  assert.equal(n2.repair.status, 'disputed')
  assert.equal(n2.repair.closedBy, null)
  led = deriveRepairLedger(readSea('main').points)
  e = led.entries.find((x) => x.oldId === e0.oldId && x.newId === e0.newId)
  assert.equal(e.state, 'disputed')
})

test('H211：没有 repair 字段的旧链仍按 verifiedAt 旧口径（不破坏旧账）', () => {
  const T = 1700000000000
  const pts = [
    { id: 1, title: '旧说', text: '旧', supersededBy: 2 },
    { id: 2, title: '更正', text: '更正', changeKind: 'correct', verifiedAt: T },
    { id: 3, title: '另一旧说', text: '旧', supersededBy: 4 },
    { id: 4, title: '改口', text: '新口径', changeKind: 'change' },
  ]
  const r = deriveRepairLedger(pts)
  const a = r.entries.find((x) => x.oldId === 1)
  const b = r.entries.find((x) => x.oldId === 3)
  assert.equal(a.state, 'verified')
  assert.equal(b.state, 'open')
  assert.equal(r.verified, 1)
  assert.equal(r.open, 1)
})
