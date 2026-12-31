/** H237（T-P0-04 收尾）：修复账 20 轮回归——open/verified/disputed 来回切换 20 轮，账不重复、不丢、不误判。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { deriveRepairLedger } from '../lib/repair-ledger.js'

const NOW = Date.UTC(2026, 11, 30, 0, 0, 0)
const mkPair = (oldId, newId, status, closedBy = null) => [
  { id: oldId, title: '旧说法' + oldId, text: '旧。', kind: 'fact', supersededBy: newId, born: NOW - 100000, confidence: 0.85 },
  {
    id: newId, title: '新说法' + newId, text: '新。', kind: 'fact', born: NOW, confidence: 0.85,
    changeKind: 'change', repair: { status, oldIds: [oldId], basis: '他说改了', openedAt: NOW, closedBy },
  },
]

test('H237：修复账 20 轮来回——状态跟得住、条目不去重丢、不串对', () => {
  const pts = [
    ...mkPair(1, 2, 'open'),
    ...mkPair(3, 4, 'verified', 'user'),
    ...mkPair(5, 6, 'disputed'),
    { id: 7, title: '无关卡', text: '无关。', kind: 'fact' },
  ]
  const seq = ['open', 'verified', 'disputed', 'open', 'verified']
  for (let round = 0; round < 20; round++) {
    const st = seq[round % seq.length]
    const p = pts.find((x) => x.id === 2)
    p.repair.status = st
    p.repair.closedBy = st === 'verified' ? 'user' : null
    // 每次重算都从同一份数据来：不重复累积、不乱认
    const r1 = deriveRepairLedger(pts)
    const r2 = deriveRepairLedger(pts)
    assert.equal(JSON.stringify(r1.entries), JSON.stringify(r2.entries), '第 ' + round + ' 轮两次结果不一致（账不稳定）')
    const e12 = r1.entries.find((e) => e.oldId === 1 && e.newId === 2)
    assert.ok(e12, '第 ' + round + ' 轮 #1→#2 丢了')
    assert.equal(e12.state, st, '第 ' + round + ' 轮状态没跟上：' + e12.state)
    assert.equal(r1.entries.filter((e) => e.oldId === 1).length, 1, '第 ' + round + ' 轮 #1 出现多条账')
    assert.equal(r1.entries.find((e) => e.oldId === 3).state, 'verified')
    assert.equal(r1.entries.find((e) => e.oldId === 5).state, 'disputed')
    assert.equal(r1.entries.some((e) => e.oldId === 7), false, '无关卡被算进修复账')
    // 旧卡 supersededBy 不动
    assert.equal(pts.find((x) => x.id === 1).supersededBy, 2)
  }
  // 最终全关：open 数 0（#1→#2 最后是 verified）
  const fin = deriveRepairLedger(pts)
  assert.equal(fin.entries.filter((e) => e.state === 'open').length, 0, '最终还有未结：' + JSON.stringify(fin.entries))
  assert.equal(fin.entries.filter((e) => e.state === 'verified').length, 2, 'verified 应 2 条')
  assert.equal(fin.entries.filter((e) => e.state === 'disputed').length, 1, 'disputed 应 1 条')
  assert.equal(fin.entries.length, 3)
})
