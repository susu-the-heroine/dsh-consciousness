// H171（C18c 修复账）：错记/改口/失信/未分类 + open/verified + 两说未决；旧错保留、不改旧卡。
import test from 'node:test'
import assert from 'node:assert/strict'
const R = await import('../lib/repair-ledger.js')
const T = Date.UTC(2026, 11, 20)
const pts = [
  { id: 1, title: '旧说法：不融资', supersededBy: 2, kind: 'fact', born: T },
  { id: 2, title: '更正：不是不融资', changeKind: 'correct', kind: 'fact', verifiedAt: T + 1000 },
  { id: 3, title: '融资 100 万 15%', supersededBy: 4, kind: 'fact' },
  { id: 4, title: '融资条款新口径：100 万 10%', changeKind: 'change', kind: 'fact' },
  { id: 5, title: '他答应录四段', supersededBy: 6, kind: 'promise', promiseStatus: 'forget' },
  { id: 6, title: '改约：先录两段', kind: 'promise' },
  { id: 51, title: '我答应明天交稿', supersededBy: 52, kind: 'promise', promiseStatus: 'open' },
  { id: 52, title: '交稿延期了', kind: 'promise' },
  { id: 7, title: '只有链没标', supersededBy: 8, kind: 'fact' },
  { id: 8, title: '新卡也没标', kind: 'fact' },
  { id: 9, title: 'A 说', conflictWith: [{ id: 10, why: '两说' }], kind: 'fact' },
  { id: 10, title: 'B 说', conflictWith: [{ id: 9, why: '两说' }], kind: 'fact' },
  { id: 11, title: '新卡缺了', supersededBy: 99, kind: 'fact' },
  { id: 12, title: '死卡不算', supersededBy: 8, kind: 'fact', dead: true },
]
test('H171 分类：correct→错记、change→改口、promise→失信、没标→未分类；缺新卡标出', () => {
  assert.equal(R.classifyChange(pts[0], pts[1]).kind, 'misremember')
  assert.equal(R.classifyChange(pts[2], pts[3]).kind, 'changed-mind')
  assert.equal(R.classifyChange(pts[4], pts[5]).kind, 'promise-changed', '作罢/改约不是失信')
  assert.equal(R.classifyChange(pts[6], pts[7]).kind, 'broken-promise', '还 open 被接替算失信')
  assert.equal(R.classifyChange(pts[8], pts[9]).kind, 'unspecified')
})
test('H171 汇总：链数/状态/两说去重/缺新卡；旧卡正文不改', () => {
  const r = R.deriveRepairLedger(pts)
  assert.equal(r.n, 6, '6 条旧→新链（#12 死卡不算）')
  assert.deepEqual(r.by, { misremember: 1, 'changed-mind': 1, 'broken-promise': 1, 'promise-changed': 1, 'promise-done': 0, unspecified: 2 })
  assert.equal(r.verified, 1, '#2 有 verifiedAt')
  assert.equal(r.open, 5)
  assert.equal(r.conflicts.length, 1, '9×10 去重成一条')
  assert.deepEqual([r.conflicts[0].a, r.conflicts[0].b], [9, 10])
  assert.equal(r.entries.find((e) => e.oldId === 11).missingNew, true)
  assert.equal(pts[0].title, '旧说法：不融资', '只读，不改旧卡')
})
