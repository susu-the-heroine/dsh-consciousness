/** H212（T-P0-03）：自动召回兜底——related 不够就再查一次（字面放宽补 1–2 张）；注入尾部给「不够就 memory_search」提示。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fallbackRecall, mountAutoInject } from '../lib/inject.js'
import { SEAS_DIR } from '../lib/paths.js'

const P = (id, title, text, extra = {}) => ({
  id, title, titleFull: title, text, kind: 'fact', tag: '〔实〕', era: 'dsh', imp: 0.7,
  src: 'n' + id, x: 0, y: 0, z: 0, born: Date.now() - 86400000, lastSeen: Date.now() - 3600000,
  recallCount: 0, strength: 30, arousal: 3, polarity: 0, category: ['事件'], evidenceRef: null, ...extra,
})
const pts = [
  P(1, '楼下牛肉面', '楼下那家牛肉面馆周三休息，老板姓陈。', { alias: '牛肉面老板哪天休息' }),
  P(2, '陈老板的车', '陈老板开一辆旧面包车，后备箱总有面。'),
  P(3, '面馆菜单', '牛肉面 12 块，加蛋 2 块，周三不营业。'),
]

test('H212：fallbackRecall 按字面放宽找到最像的卡；已出现的不再补；无关问句不补', () => {
  const r = fallbackRecall(pts, '陈老板哪天休息', [])
  assert.ok(r.length >= 1 && r.length <= 2, '应补 1–2 张：' + JSON.stringify(r.map((x) => x.p.id)))
  assert.ok(r.some((x) => x.p.id === 1), '没补到牛肉面那张：' + JSON.stringify(r.map((x) => x.p.id)))
  const r2 = fallbackRecall(pts, '陈老板哪天休息', [1])
  assert.ok(!r2.some((x) => x.p.id === 1), '已有结果不该重复补')
  assert.deepEqual(fallbackRecall(pts, '今天天气怎么样', []), [], '无关问句不该硬补')
  assert.deepEqual(fallbackRecall([], '陈老板哪天休息', []), [])
})

test('H212：注入里 related 出现时带尾部提示「不够就 memory_search」', () => {
  const seaDir = join(SEAS_DIR, 'main')
  mkdirSync(join(seaDir, 'raw'), { recursive: true })
  writeFileSync(join(seaDir, 'data.json'), JSON.stringify({ points: pts, edges: [], stats: { points: pts.length, edges: 0, kinds: {} } }), 'utf8')
  mountAutoInject({ on() {}, get() { return null } })
  assert.equal(typeof globalThis.__dshInjectBuild, 'function', '注入钩子没挂上')
  const out = globalThis.__dshInjectBuild('test', '牛肉面老板哪天休息')
  assert.match(out, /牛肉面/, '相关卡没进注入：' + out.slice(-400))
  assert.match(out, /最像的几张.*memory_search/, '尾部召回兜底提示没出现')
})
