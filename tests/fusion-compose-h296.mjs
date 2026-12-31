/** H296（R-P1-05 第一刀）：组合题识别（计数/比较/排序/条件/核验）+ 证据包——数字、列项、已排除「除了X」、缺件明说；非组合题不塞。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SEAS_DIR } from '../lib/paths.js'
import { composeIntent, composePlan } from '../lib/compose.js'
import { mountAutoInject } from '../lib/inject.js'

const NOW = Date.now()
const cards = [
  { id: 1, title: '盲评进度', text: '盲评做了 3 轮，共 18 题。', kind: 'fact', layer: 'experience', confidence: 0.85, born: NOW - 86400000, lastSeen: NOW },
  { id: 2, title: 'GMod 第1集', text: 'GMod 第1集要录 4 段：A、B、C、D。', kind: 'fact', layer: 'experience', confidence: 0.85, born: NOW - 86400000, lastSeen: NOW },
  { id: 3, title: '视频A', text: '视频A 播放 12000。', kind: 'fact', layer: 'experience', confidence: 0.85, born: NOW - 86400000, lastSeen: NOW },
  { id: 4, title: '视频B', text: '视频B 播放 9000。', kind: 'fact', layer: 'experience', confidence: 0.85, born: NOW - 86400000, lastSeen: NOW },
  { id: 5, title: '视频C', text: '视频C 播放 3000。', kind: 'fact', layer: 'experience', confidence: 0.85, born: NOW - 86400000, lastSeen: NOW },
]
test('H296：计数/比较证据包；除了X排除；缺件明说；非组合题不塞', () => {
  assert.equal(composeIntent('盲评做了几轮').kind, 'count')
  assert.equal(composeIntent('GMod 第1集要录几段').kind, 'count')
  assert.equal(composeIntent('除了视频A第二高').kind, 'compare')
  assert.equal(composeIntent('先录A再录B的顺序').kind, 'order')
  assert.equal(composeIntent('如果明天下雨会怎样').kind, 'conditional')
  assert.equal(composeIntent('他今天心情怎么样'), null)

  const c = composePlan({ query: '盲评做了几轮', cards })
  assert.ok(c.facts.some((f) => f.value === '3 轮'), '没抽到 3 轮：' + JSON.stringify(c.facts))
  assert.match(c.line, /3 轮/); assert.match(c.line, /别拿一张卡的数当总数/)
  const g = composePlan({ query: 'GMod 第1集要录几段', cards })
  assert.ok(g.facts.some((f) => f.value === '4 段'), '没抽到 4 段：' + JSON.stringify(g.facts))
  const cmp = composePlan({ query: '除了视频A第二高', cards: cards.filter((x) => x.title.startsWith('视频')) })
  assert.equal(cmp.intent.kind, 'compare'); assert.equal(cmp.excluded, 1, '没排除视频A')
  assert.ok(!cmp.facts.some((f) => f.title.includes('视频A')), '排除项还在：' + JSON.stringify(cmp.facts))
  assert.ok(cmp.facts.some((f) => f.value === '9000') && cmp.facts.some((f) => f.value === '3000'), '剩下两张没进：' + JSON.stringify(cmp.facts))
  assert.match(cmp.line, /已排除「视频A」/); assert.match(cmp.line, /排序依据写清/)
  const miss = composePlan({ query: '他去了几个城市', cards: [{ id: 9, title: '城市', text: '去了几个城市。', kind: 'fact', born: NOW }] })
  assert.equal(miss.missing, true); assert.match(miss.line, /缺|没找到|别硬/)

  // 注入接线
  const sd = join(SEAS_DIR, 'main'); mkdirSync(join(sd, 'raw'), { recursive: true })
  writeFileSync(join(sd, 'data.json'), JSON.stringify({ points: cards, edges: [], stats: {} }), 'utf8')
  mountAutoInject({ on() {}, get() { return null } })
  const inj = String(globalThis.__dshInjectBuild('s296', '盲评做了几轮') || '')
  assert.match(inj, /【组合题·计数】/, '注入没带组合题计数：' + inj.slice(-500))
  assert.match(inj, /3 轮/)
  const inj2 = String(globalThis.__dshInjectBuild('s296b', '今天心情怎么样') || '')
  assert.ok(!inj2.includes('【组合题'), '非组合题塞了组合题块')
})
