/** H210（R-P0-03）：缺槽反问闭环——memory_add 收 born/missing/missingAsk → gaps；7 天冷却/2 次上限；答后 memory_date/memory_confirm 清坑。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { addTool, dateTool, searchTool } from '../lib/tools.js'
import { readSea } from '../lib/store.js'
import { confirmTool } from '../lib/tools-uncertain.js'
import { gapOfferFor } from '../lib/ask-policy.js'

const cardOf = (title) => (readSea('main').points || []).find((p) => p.title === title)
const DAY = 86400000

test('H210：memory_add 收 missing/missingAsk → 落 gaps；问 when 只 offer 一句；冷却/上限/已答都不再问', async () => {
  const r = await addTool.execute({ title: '吃火锅', text: '上周去吃了火锅，味道不错。', kind: 'fact', imp: 0.6, missing: ['when'], missingAsk: '哪天去吃的火锅？' }, {})
  assert.equal(r.ok, true, r.log)
  const c = cardOf('吃火锅')
  assert.ok(c && Array.isArray(c.gaps) && c.gaps.length === 1, 'gaps 没落盘：' + JSON.stringify(c && c.gaps))
  assert.equal(c.gaps[0].slot, 'when')
  assert.equal(c.gaps[0].hint, '哪天去吃的火锅？')
  const now = Date.now()
  const offer = gapOfferFor(c, '吃火锅是哪天？', '', [], now)
  assert.ok(offer && offer.slot === 'when', '第一次问没 offer：' + JSON.stringify(offer))
  assert.equal(offer.question, '哪天去吃的火锅？')
  const inCool = gapOfferFor(c, '吃火锅是哪天？', '', [{ at: now - 2 * DAY, id: c.id, slot: 'when' }], now)
  assert.equal(inCool, null, '7 天内冷却没生效')
  const atLimit = gapOfferFor(c, '吃火锅是哪天？', '', [{ at: now - 9 * DAY, id: c.id, slot: 'when' }, { at: now - 8 * DAY, id: c.id, slot: 'when' }], now)
  assert.equal(atLimit, null, '2 次上限没生效')
  const answered = gapOfferFor(c, '吃火锅是哪天？', '', [{ at: now - 9 * DAY, id: c.id, slot: 'when', answered: true }], now)
  assert.equal(answered, null, '已答还继续问')
  const other = gapOfferFor(c, '那本书是谁送的？', '', [], now)
  assert.equal(other, null, '问别的槽不该拿 when 来问')
})

test('H210：答日期后 memory_date 清 when 坑（只清 when，不清别的）', async () => {
  const r = await addTool.execute({ title: '吃火锅答日期', text: '上周和朋友去吃了火锅，回来路上还买了奶茶。', kind: 'fact', imp: 0.6, missing: ['when', 'where'] }, {})
  assert.equal(r.ok, true, r.log)
  const c = cardOf('吃火锅答日期')
  assert.equal(c.gaps.length, 2)
  const dr = await dateTool.execute({ id: c.id, when: '11-03' }, {})
  assert.equal(dr.ok, true, dr.log)
  assert.match(dr.log, /清了缺槽 when/)
  const c2 = cardOf('吃火锅答日期')
  assert.equal(c2.bornEstimated, false, 'born 没标成非估')
  assert.deepEqual(c2.gaps.map((g) => g.slot), ['where'], '只应清 when：' + JSON.stringify(c2.gaps))
  assert.equal(gapOfferFor(c2, '吃火锅是哪天？', '', [], Date.now()), null, '清坑后还 offer when')
})

test('H210：memory_confirm 清全部 gaps；memory_add 给 born 时不再缺 when', async () => {
  const r = await addTool.execute({ title: '有人送书', text: '有人送了本书，没说是谁。', kind: 'fact', imp: 0.6, missing: ['who'] }, {})
  assert.equal(r.ok, true)
  const c = cardOf('有人送书')
  assert.equal(c.gaps[0].slot, 'who')
  const cr = await confirmTool.execute({ id: c.id }, {})
  assert.equal(cr.ok, true, cr.log)
  const c2 = cardOf('有人送书')
  assert.ok(!c2.gaps || c2.gaps.length === 0, 'confirm 后 gaps 没清：' + JSON.stringify(c2.gaps))
  const r3 = await addTool.execute({ title: '带日期火锅', text: '11 月 3 号和朋友去吃了火锅。', kind: 'fact', imp: 0.6, born: '2026-11-03', missing: ['when'] }, {})
  assert.equal(r3.ok, true)
  const c3 = cardOf('带日期火锅')
  assert.ok(!c3.bornEstimated, '给了 born 不应是估的')
  assert.ok(Number(c3.born) > 0, 'born 没落盘')
  assert.ok(!c3.gaps || c3.gaps.length === 0, '给了 born 还留着 when 坑：' + JSON.stringify(c3.gaps))
})
test('H210：memory_search 端到端——缺槽先问一句；答完不再问', async () => {
  const r = await addTool.execute({ title: '看海', text: '那次去看海，风很大，心情挺好。', kind: 'fact', imp: 0.8, alias: '看海是哪天', missing: ['when'], missingAsk: '哪天去看的海？' }, {})
  assert.equal(r.ok, true, r.log)
  const s1 = await searchTool.execute({ query: '看海是哪天？' }, {})
  assert.equal(s1.ap, 'ask', '缺槽时 memory_search 应走 ask：' + s1.ap + ' / ' + String(s1.log || '').slice(-120))
  assert.match(String(s1.log || ''), /先问一句|哪天去看的海/)
  const c = cardOf('看海')
  const d = await dateTool.execute({ id: c.id, when: '2026-11-05' }, {})
  assert.equal(d.ok, true, d.log)
  const s2 = await searchTool.execute({ query: '看海是哪天？' }, {})
  assert.notEqual(s2.ap, 'ask', '答完日期还继续问：' + s2.ap)
})
