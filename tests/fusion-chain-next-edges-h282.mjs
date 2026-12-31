/** H282（R-P1-09）：保守 next 语义边——同实体、事件日差 1–7 天、早→晚；不同实体/同天/超 7 天不连；不猜因果。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { addTool } from '../lib/tools.js'
import { readSea } from '../lib/store.js'

const write = (title, born, entity) => addTool.execute({ title, text: title + ' 的正文。', kind: 'fact', born, entity, sea: 'main' }, {})
test('H282：next 边只连同实体且 1–7 天内的事件；方向早→晚；不连因果', async () => {
  const a = await write('济南的第一天', '2026-12-01', ['济南'])
  const b = await write('济南的第三天', '2026-12-03', ['济南'])
  assert.equal(a.ok, true, a.log); assert.equal(b.ok, true, b.log)
  let d = readSea('main')
  let nx = (d.edges || []).filter((e) => e.type === 'next')
  assert.equal(nx.length, 1, 'next 边数不对：' + JSON.stringify(nx))
  assert.equal(nx[0].origin, 'auto-next'); assert.equal(nx[0].from, 1); assert.equal(nx[0].to, 2)
  // 不同实体：不连
  await write('青岛的第四天', '2026-12-04', ['青岛'])
  d = readSea('main'); nx = (d.edges || []).filter((e) => e.type === 'next')
  assert.equal(nx.length, 1, '不同实体连了：' + JSON.stringify(nx))
  // 同实体但同一天：不连（时间先后不明）
  await write('济南的第三天另一件', '2026-12-03', ['济南'])
  d = readSea('main'); nx = (d.edges || []).filter((e) => e.type === 'next')
  assert.ok(!nx.some((e) => (e.from === 2 && e.to === 4) || (e.from === 4 && e.to === 2)), '同天连了：' + JSON.stringify(nx))
  assert.equal(nx.length, 2, '第三天的那张应连到第一天（差 2 天）：' + JSON.stringify(nx))
  // 同实体但 30 天后：不连
  await write('济南一个月后', '2027-01-05', ['济南'])
  d = readSea('main'); nx = (d.edges || []).filter((e) => e.type === 'next')
  assert.equal(nx.length, 2, '超 7 天连了：' + JSON.stringify(nx))
  // 不自动猜因果
  assert.equal((d.edges || []).filter((e) => e.type === 'causes').length, 0)
})
