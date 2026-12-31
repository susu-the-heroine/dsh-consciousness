/** H297（R-P1-05 复核补丁）：组合题按同题缩卡——别把“圆桌第二轮”当盲评轮次、别把作废旧计划当现在；「除了X」找不到 X 就不出块。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SEAS_DIR } from '../lib/paths.js'
import { composePlan } from '../lib/compose.js'
import { mountAutoInject } from '../lib/inject.js'

const NOW = Date.now()
const base = { kind: 'fact', layer: 'experience', confidence: 0.85, born: NOW - 86400000, lastSeen: NOW }
const cards = [
  { ...base, id: 1144, title: '圆桌最终裁决', text: '圆桌第二轮 03-arch 后 lead 裁决。' },
  { ...base, id: 212, title: '抖音改拍识海，已经四期了，GMod 那条路作废', text: '不录 GMod 了，改拍识海本身；旧账里 GMod 四段素材早作废。' },
  { ...base, id: 4, title: '视频B', text: '视频B 播放 9000。' },
  { ...base, id: 5, title: '视频C', text: '视频C 播放 3000。' },
]
test('H297：圆桌第二轮不冒充盲评轮次；作废四段标旧计划；除了X找不到就不排不注入', () => {
  const a = composePlan({ query: '盲评做了几轮', cards })
  assert.equal(a.facts.length, 0, '把圆桌第二轮当盲评轮次：' + JSON.stringify(a.facts))
  assert.equal(a.cards.length, 0, '同题卡没收紧：' + JSON.stringify(a.cards))
  const g = composePlan({ query: 'GMod 第1集要录几段', cards })
  const f = g.facts.find((x) => x.value === '四 段')
  assert.ok(f && f.stale === true, '作废计划没标 stale：' + JSON.stringify(g.facts))
  assert.match(g.line, /旧计划\/作废/)
  const c = composePlan({ query: '除了视频A第二高', cards })
  assert.equal(c.blocked, true); assert.equal(c.excluded, 0)
  assert.match(c.line, /没找到「视频A」这张卡/)
  // 注入：盲评无同题卡 → 不塞；除了X找不到 → 不塞
  const sd = join(SEAS_DIR, 'main'); mkdirSync(join(sd, 'raw'), { recursive: true })
  writeFileSync(join(sd, 'data.json'), JSON.stringify({ points: cards, edges: [], stats: {} }), 'utf8')
  mountAutoInject({ on() {}, get() { return null } })
  const inj = String(globalThis.__dshInjectBuild('s297', '盲评做了几轮') || '')
  assert.ok(!inj.includes('【组合题'), '无同题卡还塞组合题：' + inj.slice(-400))
  const inj2 = String(globalThis.__dshInjectBuild('s297b', '除了视频A第二高') || '')
  assert.ok(!inj2.includes('【组合题'), '除了X找不到还塞组合题：' + inj2.slice(-400))
})
