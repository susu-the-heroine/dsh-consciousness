// H160（C14a 对话状态）：9 类 cue 识别 + 状态落盘/TTL + 承接材料（不硬猜）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
const D = await import('../lib/dialog-state.js')
const home = mkdtempSync(join(tmpdir(), 'h160-dialog-'))
// 2026-12-30 02:00 实测：写死 T 会被 6 小时 TTL 追尾（到点后 searchQueryOf 用 Date.now() 判过期）；改成"1 小时前"永久稳定
const T = Date.now() - 3600_000

test('H160 9 类 cue 都能认出来；无状态不硬接；换题不接', () => {
  const cases = [['后来呢？', 'followup'], ['就那次吧', 'backref'], ['它叫什么来着', 'pronoun'], ['第二个呢', 'ordinal'], ['为什么啊', 'why'], ['多久了', 'howmuch'], ['是不是真的', 'confirm'], ['换个话题吧', 'switch'], ['继续吧', 'continue']]
  for (const [q, k] of cases) assert.equal(D.cueOf(q)?.kind, k, q)
  assert.equal(D.cueOf('今天天气不错'), null)
  assert.equal(D.resolveFollowUp({ query: '后来呢？', state: D.freshState('s'), now: T }).matched, false, '无状态不接')
  const st = D.recordTurn({ home, sid: 's1', query: 'GMod 是哪年发布的？', focus: [{ id: 201, title: 'GMod 测试版' }, { id: 1, title: '工作台' }], ap: 'direct', now: T })
  assert.equal(st.lastQuery, 'GMod 是哪年发布的？')
  assert.equal(st.focus.length, 2)
  const sw = D.resolveFollowUp({ query: '换个话题吧', state: st, now: T + 1000 })
  assert.equal(sw.matched, false); assert.equal(sw.reason, 'switch')
})

test('H160 承接：给上一轮问句+在聊卡；augmentedQuery 带标题；hint 明说别当新题', () => {
  const st = D.recordTurn({ home, sid: 's2', query: '旧相机送去修了吗？', focus: [{ id: 7, title: '旧相机' }, { id: 8, title: '修相机' }, { id: 9, title: '快门' }], now: T })
  const fu = D.resolveFollowUp({ query: '那后来呢？', state: st, now: T + 60_000 })
  assert.equal(fu.matched, true); assert.equal(fu.kind, 'followup')
  assert.equal(fu.carry.query, '旧相机送去修了吗？')
  assert.deepEqual(fu.carry.lastIds, [7, 8, 9])
  assert.match(fu.augmentedQuery, /^那后来呢？ 旧相机 修相机 快门$/)
  assert.match(fu.hint, /承接上一轮/)
  assert.match(fu.hint, /#7 旧相机/)
  const lines = D.followUpLines(fu)
  assert.equal(lines[0], '【承接上一轮】')
  assert.match(lines[1], /上一轮问的是/)
  assert.match(lines[2], /别当新题/)
  assert.deepEqual(D.followUpLines({ matched: false }), [], '没接上就不写注入块')
  // 下一轮带 cue 的记录 → 把上一轮 focus 写进 resolvedEvents
  const st2 = D.recordTurn({ home, sid: 's2', query: '那后来呢？', focus: [{ id: 9, title: '快门' }], now: T + 70_000 })
  assert.equal(st2.resolvedEvents.length, 1)
  assert.deepEqual(st2.resolvedEvents[0].ids, [7, 8, 9])
  assert.equal(st2.focusStack.length, 2)
})

test('H160 TTL：过期当没有；按 sid 隔离', () => {
  const st = D.recordTurn({ home, sid: 's3', query: '问一句', focus: [{ id: 1, title: 'A' }], now: T })
  assert.equal(D.readDialog({ home, sid: 's3', now: T + 1000 }).lastQuery, '问一句')
  assert.equal(D.readDialog({ home, sid: 's3', now: T + 7 * 3600_000 }).lastQuery, '', '7 小时后过期')
  assert.equal(D.readDialog({ home, sid: 'other', now: T }).lastQuery, '', '别的窗口没有')
  assert.equal(D.resolveFollowUp({ query: '后来呢', state: st, now: T + 7 * 3600_000 }).matched, false, '状态过期不接')
})

test('H162 检索 query：on+cue 才拼承接；off/shadow/未命中/换题=原 query', () => {
  const st = D.recordTurn({ home, sid: 's4', query: '旧相机送去修了吗？', focus: [{ id: 7, title: '旧相机' }, { id: 8, title: '修相机' }], now: T })
  const on = D.searchQueryOf({ query: '那后来呢？', state: st, mode: 'on' })
  assert.match(on, /^那后来呢？ 旧相机 修相机$/)
  assert.equal(D.searchQueryOf({ query: '那后来呢？', state: st, mode: 'off' }), '那后来呢？')
  assert.equal(D.searchQueryOf({ query: '那后来呢？', state: st, mode: 'shadow' }), '那后来呢？')
  assert.equal(D.searchQueryOf({ query: '换个话题吧', state: st, mode: 'on' }), '换个话题吧', '换题不拼')
  assert.equal(D.searchQueryOf({ query: 'GMod 是哪年？', state: st, mode: 'on' }), 'GMod 是哪年？', '没 cue 不拼')
  assert.equal(D.searchQueryOf({ query: '后来呢？', state: D.freshState('x'), mode: 'on' }), '后来呢？', '无状态不拼')
})
