/** H228（R-P1-17）：面板待办清单（待复核/隔离/修复账未结/认识/沉淀候选/自动卡）+ 面板隔离/放回/确认动作。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { HOME } from '../lib/paths.js'
const dataRoot = join(HOME, '.dsh', 'consciousness'); const seaDir = join(dataRoot, 'seas', 'main')
mkdirSync(seaDir, { recursive: true })
const T = Date.UTC(2026, 11, 28, 12, 0, 0)
const pts = [
  { id: 1, title: '被标不对的卡', text: '这条被标不对。', kind: 'fact', born: T, confidence: 0.85, needsReview: true, doubted: true, doubtAt: T, doubtWhy: '来源条：这条不对' },
  { id: 2, title: '隔离着的卡', text: '这条先隔离。', kind: 'fact', born: T, confidence: 0.85, quarantined: true, quarantineAt: T, quarantineWhy: '未核实' },
  { id: 3, title: '正常卡', text: '普通一条。', kind: 'fact', born: T, confidence: 0.85 },
  { id: 4, title: '我推的 · 他口味偏辣', text: '他口味偏辣。', kind: 'insight', layer: 'sediment', claim: '他口味偏辣', status: 'supported', evidenceIds: [3], falsifier: '主动点清汤还说好吃', born: T, confidence: 0.65 },
  { id: 5, title: '自动抽的卡', text: '自动抽出来的一条。', kind: 'fact', born: T, confidence: 0.6, writer: 'auto-extract' },
  { id: 6, title: '旧说法', text: '旧说法。', kind: 'fact', born: T, supersededBy: 7 },
  { id: 7, title: '改口后的新说法', text: '新说法。', kind: 'fact', born: T + 1000, changeKind: 'change', repair: { status: 'open', oldIds: [6], basis: '他说改了' } },
]
writeFileSync(join(seaDir, 'data.json'), JSON.stringify({ points: pts, edges: [], stats: {} }), 'utf8')
const { reviewList, panelCardAction } = await import('../lib/fusion-panel.js')

test('H228：面板待办清单——待复核/隔离/认识/沉淀候选/自动卡/修复账未结都列出来', async () => {
  writeFileSync(join(seaDir, 'mute.json'), JSON.stringify({ ids: [{ id: 4, at: T, note: '' }] }), 'utf8')
  const r = await reviewList(dataRoot, { sea: 'main' })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(r.needsReview.length, 1); assert.equal(r.needsReview[0].id, 1); assert.match(r.needsReview[0].why, /这条不对/)
  assert.equal(r.quarantined.length, 1); assert.equal(r.quarantined[0].id, 2)
  assert.equal(r.insights.length, 1); assert.equal(r.insights[0].claim, '他口味偏辣')
  assert.equal(r.autoPending, 1)
  assert.equal(r.autoCards.length, 1); assert.equal(r.autoCards[0].id, 5)
  assert.ok(r.repairOpen.some((e) => e.oldId === 6 && e.newId === 7), '修复账未结没列：' + JSON.stringify(r.repairOpen))
  assert.deepEqual(r.muted, [4]); assert.equal(r.insights[0].muted, true, '停提状态没带出来')
})

test('H228：面板隔离/放回/确认——不删卡，清单跟着变', async () => {
  const q = await panelCardAction(dataRoot, { sea: 'main', id: 3, action: 'quarantine', why: '面板测试隔离' })
  assert.equal(q.ok, true, JSON.stringify(q))
  let data = JSON.parse(readFileSync(join(seaDir, 'data.json'), 'utf8'))
  assert.equal(data.points.find((x) => x.id === 3).quarantined, true, '隔离没落盘')
  let r = await reviewList(dataRoot, { sea: 'main' })
  assert.ok(r.quarantined.some((x) => x.id === 3), '清单里没有新隔离的')
  const rel = await panelCardAction(dataRoot, { sea: 'main', id: 3, action: 'release' })
  assert.equal(rel.ok, true)
  data = JSON.parse(readFileSync(join(seaDir, 'data.json'), 'utf8'))
  assert.ok(!data.points.find((x) => x.id === 3).quarantined, '放回没清标记')
  r = await reviewList(dataRoot, { sea: 'main' })
  assert.ok(!r.quarantined.some((x) => x.id === 3))
  // 确认：清 needsReview + doubted、写 verifiedAt；修复账 #6→#7 关账
  const c = await panelCardAction(dataRoot, { sea: 'main', id: 1, action: 'confirm' })
  assert.equal(c.ok, true, JSON.stringify(c))
  data = JSON.parse(readFileSync(join(seaDir, 'data.json'), 'utf8'))
  const p1 = data.points.find((x) => x.id === 1)
  assert.ok(!p1.needsReview && !p1.doubted, '确认没清待复核/怀疑')
  assert.ok(p1.verifiedAt > 0, '确认没写 verifiedAt')
  r = await reviewList(dataRoot, { sea: 'main' })
  assert.equal(r.needsReview.length, 0, '确认后还在待复核：' + JSON.stringify(r.needsReview))
  const cr = await panelCardAction(dataRoot, { sea: 'main', id: 7, action: 'confirm' })
  assert.equal(cr.ok, true, JSON.stringify(cr))
  r = await reviewList(dataRoot, { sea: 'main' })
  assert.equal(r.repairOpen.length, 0, '确认修复后修复账还挂着：' + JSON.stringify(r.repairOpen))
})
