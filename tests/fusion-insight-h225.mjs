/** H225（R-P1-10）：认识层——propose/support/counter/confirm/retire/reopen；有证据+falsifier 才能确认；注入标「我推的、非原话」≤2 条。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { sedimentTool, addTool } from '../lib/tools.js'
import { usageTag } from '../lib/usage.js'
import { activeInsights, insightLine, isInsight } from '../lib/insight.js'
import { mountAutoInject } from '../lib/inject.js'
import { SEAS_DIR } from '../lib/paths.js'

const idOf = (r) => Number(String(r && r.log || '').match(/#(\d+)/)[1])
const mainPoints = () => JSON.parse(readFileSync(join(SEAS_DIR, 'main', 'data.json'), 'utf8')).points

test('H225：propose → 我推的；usage 标认识；有证据+falsifier 才可 confirm', async () => {
  const e1 = idOf(await addTool.execute({ title: '火锅爱吃辣', text: '他说吃火锅要特辣。', kind: 'fact' }, {}))
  const e2 = idOf(await addTool.execute({ title: '冒菜也加辣', text: '冒菜他也要加辣。', kind: 'fact' }, {}))
  const p = await sedimentTool.execute({ action: 'propose', claim: '他口味偏辣，清淡的吃不惯', evidenceIds: [e1, e2], falsifier: '哪天他主动点清汤还说好吃，这条就不成立', scope: '吃饭' }, {})
  assert.equal(p.ok, true, p.log)
  assert.match(p.log, /我推的，不是原话/)
  const pid = idOf(p)
  const card = mainPoints().find((x) => Number(x.id) === pid)
  assert.equal(card.kind, 'insight'); assert.equal(card.layer, 'sediment'); assert.equal(card.status, 'proposed')
  assert.equal(card.evidenceIds.length, 2); assert.ok(card.falsifier)
  assert.equal(usageTag(card, { evidenceWho: 'user' }), '〔认识·我推的·非原话〕', '认识不能被标成有原话')
  // 没有 falsifier 不给确认
  const p2 = await sedimentTool.execute({ action: 'propose', claim: '他夜里精神好', evidenceIds: [e1] }, {})
  const pid2 = idOf(p2)
  const c0 = await sedimentTool.execute({ action: 'confirm', id: pid2 }, {})
  assert.equal(c0.ok, false, '没写 falsifier 也确认了')
  // 没有证据不给确认
  await sedimentTool.execute({ action: 'propose', claim: '他喜欢安静', falsifier: '他主动约热闹局' }, {})
  const all = mainPoints()
  const noEv = all.find((x) => x.claim === '他喜欢安静')
  const cNo = await sedimentTool.execute({ action: 'confirm', id: noEv.id }, {})
  assert.equal(cNo.ok, false, '没证据也确认了')
  // 有证据 + falsifier → confirmed
  const c1 = await sedimentTool.execute({ action: 'confirm', id: pid }, {})
  assert.equal(c1.ok, true, c1.log)
  const after = mainPoints().find((x) => Number(x.id) === pid)
  assert.equal(after.status, 'confirmed'); assert.equal(after.confidence, 0.85)
  assert.ok(after.revisions.some((r) => r.action === 'confirm'))
})

test('H225：support 加证据、counter 挂反例、retire/reopen、list 只读不写', async () => {
  const e = idOf(await addTool.execute({ title: '新证据', text: '他又点了麻辣锅。', kind: 'fact' }, {}))
  let all = mainPoints()
  const ins = all.find((x) => x.kind === 'insight' && x.status === 'confirmed')
  const before = JSON.stringify(all.find((x) => Number(x.id) === Number(ins.id)))
  const list = await sedimentTool.execute({ action: 'list' }, {})
  assert.equal(list.ok, true); assert.match(list.log, /已经沉淀的认识/)
  assert.equal(JSON.stringify(mainPoints().find((x) => Number(x.id) === Number(ins.id))), before, 'list 改了数据')
  const s = await sedimentTool.execute({ action: 'support', id: ins.id, evidenceIds: [e] }, {})
  assert.equal(s.ok, true, s.log)
  const c = await sedimentTool.execute({ action: 'counter', id: ins.id, counterIds: [e] }, {})
  assert.equal(c.ok, true, c.log)
  const r = await sedimentTool.execute({ action: 'retire', id: ins.id, note: '有反例，先收回' }, {})
  assert.equal(r.ok, true, r.log)
  const rp = await sedimentTool.execute({ action: 'reopen', id: ins.id }, {})
  assert.equal(rp.ok, true, rp.log)
  const fin = mainPoints().find((x) => Number(x.id) === Number(ins.id))
  assert.ok(fin.evidenceIds.includes(e) && fin.counterIds.includes(e))
  assert.ok(fin.revisions.map((x) => x.action).join(',').includes('retire') && fin.revisions.map((x) => x.action).join(',').includes('reopen'))
})

test('H225：注入只带活的认识 ≤2 条，标「我推的、非原话」；收回的、第 3 条不进', async () => {
  // 前一条测试留了 3 条认识；把其中 2 条设 confirmed，另造 1 条；activeInsights 取前 2
  const ins = activeInsights(mainPoints(), 2)
  assert.equal(ins.length, 2, '应只取 2 条')
  assert.ok(ins.every((p) => isInsight(p) && p.status !== 'retired'))
  const line = insightLine(ins[0]); assert.match(line, /我推的：/); assert.match(line, /怎么算错/)
  // 用真实注入跑一次
  mkdirSync(join(SEAS_DIR, 'main', 'raw'), { recursive: true })
  mountAutoInject({ on() {}, get() { return null } })
  const out = String(globalThis.__dshInjectBuild('test', '他吃辣吗') || '')
  assert.match(out, /【我大概看出来的】/)
  assert.match(out, /我推的，不是你的原话/)
  assert.match(out, /我推的：/)
})
