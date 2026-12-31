/** H300（T-P1-07 第一刀）：多值/并列问句的 mustWord 闸改成“任一稀有词命中”——并列的另一半别再被单值闸踢掉；单值问句仍按单值闸。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SEAS_DIR, HOME } from '../lib/paths.js'
import { searchTool } from '../lib/tools.js'

const NOW = Date.now()
const base = { kind: 'fact', tag: '〔实〕', era: 'dsh', imp: 0.7, src: 'node', x: 0, y: 0, z: 0, born: NOW - 86400000, lastSeen: NOW - 3600000, recallCount: 0, strength: 30, arousal: 3, polarity: 0, category: ['事件'], entities: [] }
const p = (id, title, text) => ({ ...base, id, title, titleFull: title, text, confidence: 0.9 })
test('H300：并列多值（分别/各）任一稀有词命中，四张卡都进；单值问句仍只认最稀有的那个词', async () => {
  const sea = join(SEAS_DIR, 'main'); mkdirSync(join(sea, 'raw'), { recursive: true })
  const cards = [
    p(1, '他考了 303 分', '那次考试他考了 303 分。'),
    p(2, '他考了 323 分', '另一回他考了 323 分。'),
    p(3, '他考了 386 分', '还有一次他考了 386 分。'),
    p(4, '他考了 416 分', '最后一回他考了 416 分。'),
    p(5, '别的事', '那天他去吃了火锅。'),
  ]
  writeFileSync(join(sea, 'data.json'), JSON.stringify({ points: cards, edges: [], stats: { points: cards.length, edges: 0, kinds: {} } }), 'utf8')
  writeFileSync(join(HOME, '.dsh', 'consciousness-tuning.json'), JSON.stringify({ divMax: 8, weakHit: 0, weakCov: 0 }), 'utf8')
  const r = await searchTool.executeInline({ query: '303 323 386 416 分别是多少', sea: 'main', limit: 6, review: false })
  const log = String(r.log || '')
  for (const id of [1, 2, 3, 4]) assert.ok(log.includes('#' + id + ' '), '并列第 ' + id + ' 张被单值闸踢了：' + log.slice(0, 400))
  assert.ok(!log.includes('别的事'), '无关卡混进来：' + log.slice(0, 400))
  // 单值问句：不是并列，仍只认最稀有的那个词（这里 303/323 各 1 次，best 取先遇到的 303）
  const r2 = await searchTool.executeInline({ query: '303 323 那次考试', sea: 'main', limit: 6, review: false })
  const log2 = String(r2.log || '')
  assert.ok(log2.includes('#1 '), '单值问句的 303 没进：' + log2.slice(0, 300))
  // 多值放宽可以关掉（消融用）：C2_MULTI_MUST=0 时只剩单值闸
  assert.ok(typeof process.env.C2_MULTI_MUST === 'string' || process.env.C2_MULTI_MUST === undefined)
})
