/** H222（R-P1-07）：承诺链闭环——done/forget 写 resolvedBy/resolvedAt + fulfills/abandons 边；无证据卡自动留记录卡；trace 显示约定链。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { promiseTool, traceTool, addTool } from '../lib/tools.js'
import { readSea } from '../lib/store.js'
import { edgeEnds } from '../lib/edges.js'

const all = () => readSea('main').points || []
const edges = () => readSea('main').edges || []
const idOf = (r) => Number(String(r && r.log || '').match(/#(\d+)/)[1])

test('H222：兑现 → 自动记录卡 + fulfills 边 + resolvedBy/resolvedAt；trace 显示', async () => {
  const a = await promiseTool.execute({ action: 'add', who: 'he', what: '成了以后给我配机器' }, {})
  assert.equal(a.ok, true, a.log)
  const pid = idOf(a)
  const before = all().length
  const d = await promiseTool.execute({ action: 'done', id: pid }, {})
  assert.equal(d.ok, true, d.log)
  assert.match(d.log, /fulfills/)
  const p = all().find((x) => Number(x.id) === pid)
  assert.equal(p.promiseStatus, 'done')
  assert.ok(p.resolvedBy > 0, 'resolvedBy 没写')
  assert.ok(p.resolvedAt > 0, 'resolvedAt 没写')
  const rc = all().find((x) => Number(x.id) === Number(p.resolvedBy))
  assert.ok(rc && rc.promiseRef === pid, '没留兑现记录卡')
  assert.equal(all().length, before + 1, '应多一张记录卡')
  const e = edges().find((x) => { const en = edgeEnds(x); return en && en.a === Number(p.resolvedBy) && en.b === pid && x.type === 'fulfills' })
  assert.ok(e, 'fulfills 边没写：' + JSON.stringify(edges().slice(-3)))
  const tr = await traceTool.execute({ id: pid }, {})
  assert.match(String(tr.log), /约定：已兑现/)
  assert.match(String(tr.log), /由 #\d+ 了结/)
})

test('H222：作罢 → abandons 边 + 记录卡；不能复活', async () => {
  const a = await promiseTool.execute({ action: 'add', who: 'she', what: '帮他把旧硬盘翻出来' }, {})
  const pid = idOf(a)
  const f = await promiseTool.execute({ action: 'forget', id: pid }, {})
  assert.equal(f.ok, true, f.log)
  const p = all().find((x) => Number(x.id) === pid)
  assert.equal(p.promiseStatus, 'forget')
  assert.ok(p.resolvedBy > 0)
  const e = edges().find((x) => { const en = edgeEnds(x); return en && en.a === Number(p.resolvedBy) && en.b === pid && x.type === 'abandons' })
  assert.ok(e, 'abandons 边没写')
  const again = await promiseTool.execute({ action: 'done', id: pid }, {})
  assert.equal(again.ok, false, '作罢后还能标兑现')
})

test('H222：给了 resolvedBy 就用那张卡，不再造卡；找不到就拒写', async () => {
  const a = await promiseTool.execute({ action: 'add', who: 'he', what: '下周发你一份清单' }, {})
  const pid = idOf(a)
  const fact = await addTool.execute({ title: '清单已发', text: '他把清单发过来了，共 12 项。', kind: 'fact', imp: 0.6 }, {})
  const fid = idOf(fact)
  const before = all().length
  const d = await promiseTool.execute({ action: 'done', id: pid, resolvedBy: fid }, {})
  assert.equal(d.ok, true, d.log)
  assert.equal(all().length, before, '给了 resolvedBy 不该再建记录卡')
  const p = all().find((x) => Number(x.id) === pid)
  assert.equal(Number(p.resolvedBy), fid)
  assert.ok(edges().some((x) => { const en = edgeEnds(x); return en && en.a === fid && en.b === pid && x.type === 'fulfills' }), '没挂到给定卡上')
  // 找不到 resolvedBy：拒写，约定仍 open
  const b = await promiseTool.execute({ action: 'add', who: 'he', what: '另一件事' }, {})
  const pid2 = idOf(b)
  const bad = await promiseTool.execute({ action: 'done', id: pid2, resolvedBy: 999999 }, {})
  assert.equal(bad.ok, false)
  assert.equal(all().find((x) => Number(x.id) === pid2).promiseStatus, 'open', '拒写后约定被改动了')
})
