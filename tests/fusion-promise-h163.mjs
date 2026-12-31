// H163（C17a 承诺触发）：到期±1天/过期/相关语境/久未兑现；forget/done 不算；没交集的寒暄不触发。
import test from 'node:test'
import assert from 'node:assert/strict'
const P = await import('../lib/promise-trigger.js')
const now = Date.UTC(2026, 11, 29, 12, 0, 0)
const pts = [
  { id: 1, kind: 'promise', title: '明天交稿', promiseWhat: '明天把稿子交了', promiseWho: 'he', promiseStatus: 'open', promiseDue: now + 12 * 3600_000, born: now - 3600_000 },
  { id: 2, kind: 'promise', title: '修电脑', promiseWhat: '把电脑修好', promiseWho: 'she', promiseStatus: 'open', promiseDue: now - 2 * 3600_000, born: now - 3600_000 },
  { id: 3, kind: 'promise', title: '本地部署大肥鱼', promiseWhat: '成了之后把大肥鱼本地部署，配算力', promiseWho: 'he', promiseStatus: 'open', born: now - 2 * 86400_000, entities: ['大肥鱼'] },
  { id: 4, kind: 'promise', title: '录 GMod', promiseWhat: '录 GMod 四段素材', promiseWho: 'he', promiseStatus: 'forget', born: now - 30 * 86400_000 },
  { id: 5, kind: 'promise', title: '已兑现', promiseWhat: '已经做完', promiseWho: 'she', promiseStatus: 'done', born: now - 30 * 86400_000 },
  { id: 6, kind: 'promise', title: '买书', promiseWhat: '买那本递归论', promiseWho: 'he', promiseStatus: 'open', born: now - 20 * 86400_000 },
  { id: 7, title: '普通卡', text: '不是承诺', kind: 'fact', born: now },
]
test('H163 承诺触发：due/overdue/context/stale；forget/done 不触发', () => {
  assert.equal(P.openPromises(pts).length, 4, 'open 4 张（forget/done 不算）')
  const all = P.promiseTriggers({ points: pts, query: '本地部署和算力什么时候搞', now })
  assert.equal(all.openN, 4); assert.equal(all.dueN, 2, '有 due 的 2 张')
  const by = Object.fromEntries(all.triggers.map((t) => [t.id, t]))
  assert.deepEqual(by[1].kinds, ['due'])
  assert.deepEqual(by[2].kinds, ['overdue'])
  assert.ok(by[3].kinds.includes('context'), '问句提到本地部署/算力 → 语境触发')
  assert.ok(by[3].matched.length >= 2)
  assert.equal(by[6], undefined, '久未兑现不单独触发（E9 教训）')
  assert.equal(by[4], undefined); assert.equal(by[5], undefined)
  const q6 = P.promiseTriggers({ points: pts, query: '递归论那本买书的事', now })
  assert.deepEqual(q6.triggers.find((t) => t.id === 6)?.kinds, ['context', 'stale'], '聊到了才带 stale')
  const idle = P.promiseTriggers({ points: pts, query: '今天天气真不错啊', now })
  assert.equal(idle.triggers.some((t) => t.kinds.includes('context')), false, '没有交集不按语境触发')
  assert.equal(idle.triggers.some((t) => t.id === 3), false, 'id3 无交集且不 due/stale → 不触发')
  assert.equal(idle.triggers.some((t) => t.id === 6), false, 'id6 不单独触发')
  assert.deepEqual(idle.triggers.map((t) => t.id).sort(), [1, 2], '只留 due/overdue')
})
test('H163 due 解析：ms/秒/ISO 都认；无 due 不误报', () => {
  assert.equal(P.dueOf({ promiseDue: now }), now)
  assert.equal(P.dueOf({ promiseDue: Math.floor(now / 1000) }), Math.floor(now / 1000) * 1000)
  assert.equal(P.dueOf({ promiseDue: '2026-12-30T00:00:00Z' }), Date.UTC(2026, 11, 30, 0, 0, 0))
  assert.equal(P.dueOf({ promiseWhat: '没日期' }), 0)
})
test('H163 注入行：触发才出块、默认每轮 ≤1 条（T-P2-05）、带标题/谁答应/命中词、不催', () => {
  const all = P.promiseTriggers({ points: pts, query: '本地部署和算力什么时候搞', now })
  // T-P2-05：用户侧每会话 ≤1；旧“最多 2 条”只在显式 allowMulti 时保留（内部回放用）
  assert.equal(P.promiseTriggerLines(all, { max: 2 }).length, 3, '默认应只出 1 条（头+1+尾）')
  const lines = P.promiseTriggerLines(all, { max: 2, allowMulti: true })
  assert.equal(lines[0], '【承诺提醒】')
  assert.equal(lines.length, 4, '头 + 2 条 + 尾')
  assert.match(lines[1], /^· #\d+（/)
  assert.match(lines[1], /快到期/)
  assert.match(lines[2], /过期了/)
  assert.match(lines[3], /不催/)
  const ctx = P.promiseTriggerLines(P.promiseTriggers({ points: pts.filter((p) => p.id === 3), query: '本地部署和算力什么时候搞', now }))
  assert.equal(ctx.length, 3)
  assert.match(ctx[1], /相关/)
  assert.match(ctx[1], /语境：/)
  assert.match(ctx[1], /本地部署/)
  assert.deepEqual(P.promiseTriggerLines({ triggers: [] }), [], '没触发就不出块')
})
test('H179 alias 字符串参与匹配；标题自带"他答应 ·"不双前缀', () => {
  const p = [{ id: 11, kind: 'promise', title: '大肥鱼的事', promiseWhat: '成了之后做那件事', promiseWho: 'he', promiseStatus: 'open', alias: '本地部署大肥鱼', born: now - 86400_000 }]
  const r = P.promiseTriggers({ points: p, query: '本地部署大肥鱼', now })
  assert.equal(r.triggers.length, 1, 'alias 字符串应参与语境匹配')
  assert.ok(r.triggers[0].kinds.includes('context'))
  const p2 = [{ id: 12, kind: 'promise', title: '他答应 · 明天交稿', promiseWhat: '明天交稿', promiseWho: 'he', promiseStatus: 'open', promiseDue: now + 3600_000, born: now }]
  const l = P.promiseTriggerLines(P.promiseTriggers({ points: p2, query: '今天天气', now }))
  assert.equal(l.length, 3); assert.equal(l[1].includes('他答应：他答应'), false, '不双前缀')
  assert.match(l[1], /他答应 · 明天交稿/)
})
