/** H198（P0-02）：改口只降到命中范围，旧卡数字没被新卡覆盖时不得整卡 supersede（#970 的 216 元/11 笔/7 人还能答）。 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { partialSupersedeReason } from '../lib/writer-js.js'
import { usageTag as tag } from '../lib/usage.js'
const old970 = { kind: 'fact', title: '爱发电首日 216 元 11 笔', text: '2026-12-10 晚，爱发电当天收入 216 元、11 笔，平均每笔 19.6 元——说明 20 元档卖得动。同时赏金猎人群刚建，7 个人。' }
const new971 = { kind: 'fact', title: '更正：216 元是群公告带来的，不是公开流量', text: '接上一条更正：2026-12-10 的 216 元 11 笔，来源是他在群里转发公告带来的……不能说是公开流量。' }
test('H198：#970→#971 数字 7 人/19.6 没被覆盖 → 判 partial，不整卡盖', () => {
  const r = partialSupersedeReason(old970, new971)
  assert.ok(r, '应判 partial')
  assert.match(r, /7|19\.6/)
})
test('H198：新卡覆盖旧卡全部数字 → 允许整卡 supersede', () => {
  const n = { kind: 'fact', title: '更正', text: '216 元、11 笔、7 个人、平均 19.6 元，20 元档样本只来自熟人圈；来源是群公告。' }
  assert.equal(partialSupersedeReason(old970, n), '')
})
test('H198：单数字价格更新（100→120）不挡，照常 supersede', () => {
  assert.equal(partialSupersedeReason({ kind: 'fact', title: '价格 100 元', text: '现在价格 100 元' }, { kind: 'fact', title: '价格 120 元', text: '价格改成 120 元' }), '')
})
test('H198：promise/taboo/rule/setting 不走这个数字闸', () => {
  const p = { kind: 'promise', title: '录四段素材', text: '录 4 段 A/B/C/D 素材' }
  assert.equal(partialSupersedeReason(p, { kind: 'fact', title: '改拍识海', text: '不录 GMod 了，改拍识海' }), '')
})
test('H198：来源更正但数字仍真 → 标「来源更正·数字仍真」，不再笼统「有冲突」', () => {
  const t = tag({ kind: 'fact', category: ['事实'], confidence: 0.85, ...old970, partialStaleBy: 971, conflictWith: [{ id: 971, why: '来源/结论更正，数字仍真' }] })
  assert.match(t, /来源更正·数字仍真/, '没标来源更正：' + t)
})
