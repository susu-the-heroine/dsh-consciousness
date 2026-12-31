// H172（C16a 事件日提取）：显式/缺年/相对日；只提候选不覆盖 born。
import test from 'node:test'
import assert from 'node:assert/strict'
const E = await import('../lib/event-date.js')
const NOW = Date.UTC(2026, 11, 29, 16, 0, 0) // UTC+8 = 2026-12-30 00:00
test('H172 显式日期：YYYY-MM-DD / 中文 / 缺年（M月D日）', () => {
  assert.equal(E.extractEventDate('2026-11-13 凌晨，dsh.so 通知插件发布了', { now: NOW }).date, '2026-11-13')
  assert.equal(E.extractEventDate('2026年11月13日晚上做的', { now: NOW }).date, '2026-11-13')
  assert.equal(E.extractEventDate('2026/12/03 晚上签名', { now: NOW }).date, '2026-12-03')
  const md = E.extractEventDate('11月13日 晚上', { now: NOW })
  assert.equal(md.date, '2026-11-13'); assert.equal(md.kind, 'explicit-md')
  assert.equal(E.extractEventDate('12月29日有什么安排', { now: NOW }).date, '2026-12-29')
  // 缺年且比"现在"晚 2 天以上 → 视为去年（例：11-02 说"12月20日"）
  assert.equal(E.extractEventDate('12月20日', { now: Date.UTC(2026, 10, 1, 16, 0, 0) }).date, '2025-12-20')
})
test('H172 相对日：今天/昨天/前天/明天按 UTC+8 算；没有日期返回 null', () => {
  assert.equal(E.extractEventDate('今天真累', { now: NOW }).date, '2026-12-30')
  assert.equal(E.extractEventDate('昨天花了 150', { now: NOW }).date, '2026-12-29')
  assert.equal(E.extractEventDate('前天晚上', { now: NOW }).date, '2026-12-28')
  assert.equal(E.extractEventDate('明天路演', { now: NOW }).date, '2026-12-31')
  assert.equal(E.extractEventDate('大前天', { now: NOW }).date, '2026-12-27')
  assert.equal(E.extractEventDate('没有什么日期', { now: NOW }), null)
  assert.equal(E.extractEventDate('', { now: NOW }), null)
})
test('H172 卡级：已有 eventDate 字段优先；否则从标题+正文提', () => {
  assert.deepEqual(E.eventDateOfCard({ eventDate: '2026-12-01', title: 'x' }), { date: '2026-12-01', kind: 'field', raw: 'eventDate', confidence: 1 })
  const c = E.eventDateOfCard({ title: '修相机', text: '2026-12-03 把旧相机送去修了。' }, { now: NOW })
  assert.equal(c.date, '2026-12-03'); assert.equal(c.kind, 'explicit')
  // 相对日必须锚在 born：11-02 记的"今天"不能算成审计日 12-30
  const rel = E.eventDateOfCard({ title: '今天真累', text: '今天跑了三公里。', born: Date.UTC(2026, 10, 1, 16, 0, 0) }, { now: NOW })
  assert.equal(rel.date, '2026-11-02')
})
test('H172s 计划/未来日：明天/后天、显式日期晚于记录日+1 天 → scheduled，不当"事在"', () => {
  assert.equal(E.extractEventDate('明天路演', { now: NOW }).scheduled, true)
  assert.equal(E.extractEventDate('后天再说', { now: NOW }).scheduled, true)
  assert.equal(E.extractEventDate('昨天喝酒了', { now: NOW }).scheduled, false)
  assert.equal(E.extractEventDate('2026-12-10 签了合同', { now: NOW }).scheduled, false, '过去显式事件日')
  // 记录时 11-02，正文写 12-20 计划 → 未来 >1 天 → scheduled
  const plan = E.eventDateOfCard({ title: '路演计划', text: '2026-12-20 计划路演。', born: Date.UTC(2026, 10, 1, 16, 0, 0) }, { now: NOW })
  assert.equal(plan.date, '2026-12-20'); assert.equal(plan.scheduled, true)
  const yst = E.eventDateOfCard({ title: '昨天', text: '昨天去了医院。', born: Date.UTC(2026, 10, 1, 16, 0, 0) }, { now: NOW })
  assert.equal(yst.date, '2026-11-01'); assert.equal(yst.scheduled, false)
  // 生日/很早年份 → suspicious，不当事件日
  const bd = E.eventDateOfCard({ title: '生日', text: '他生日是 2008-12-25。', born: Date.UTC(2026, 11, 26, 16, 0, 0) }, { now: NOW })
  assert.equal(bd.date, '2008-12-25'); assert.equal(bd.suspicious, true)
  assert.equal(E.extractEventDate('2026-12-10 签了合同', { now: NOW }).suspicious, false)
})
test('H179 边界：无效日历日不认；年末缺年 1月2日→明年且计划日；显式+1 不误判计划', () => {
  assert.equal(E.extractEventDate('2026-02-30 开会', { now: NOW }), null, '2月30日非法')
  assert.equal(E.extractEventDate('2月29日 生日', { now: NOW }), null, '2026 非闰年 2月29日非法')
  const ny = E.extractEventDate('1月2日 路演', { now: NOW })
  assert.equal(ny.date, '2027-01-02'); assert.equal(ny.scheduled, true, '年末说 1月2日 → 明年计划')
  const plus1 = E.extractEventDate('2026-12-31 凌晨三点发布', { now: NOW })
  assert.equal(plus1.date, '2026-12-31'); assert.equal(plus1.scheduled, false, '显式 +1 可能是跨零点真事，不一律当计划')
})
