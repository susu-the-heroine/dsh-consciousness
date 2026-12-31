/** H304（答法/检索）：问「两种说法/矛盾/哪个对」时，带未决冲突的卡抬到前面，两条都摆、别让“旧说法/新说法”那对把冲突卡挤掉。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SEAS_DIR, HOME } from '../lib/paths.js'
import { searchTool } from '../lib/tools.js'

const NOW = Date.now()
const base = { kind: 'fact', tag: '〔实〕', era: 'dsh', imp: 0.7, src: 'node', x: 0, y: 0, z: 0, born: NOW - 86400000, lastSeen: NOW - 3600000, recallCount: 0, strength: 30, arousal: 3, polarity: 0, category: ['事件'], entities: [] }
const p = (id, title, text, extra = {}) => ({ ...base, id, title, titleFull: title, text, confidence: 0.9, ...extra })
test('H304：两种说法题把 conflictWith 两条抬前，走 two-conflict；旧/新说法不挤掉冲突卡', async () => {
  const sea = join(SEAS_DIR, 'main'); mkdirSync(join(sea, 'raw'), { recursive: true })
  const cards = [
    p(20, '旧说法住哪搬家', '旧说法住哪搬家：以前住济南。', { supersededBy: 21 }),
    p(21, '新说法住哪搬家', '新说法住哪搬家：现在住青岛。', { supersedes: 20 }),
    p(40, '两种说法搬家周一', '关于那次搬家，两种说法说是周一。', { confidence: 0.85, conflictWith: [{ id: 41, why: '同一件事两个日期' }] }),
    p(41, '两种说法搬家周二', '关于那次搬家，两种说法说是周二。', { confidence: 0.85, conflictWith: [{ id: 40, why: '同一件事两个日期' }] }),
  ]
  writeFileSync(join(sea, 'data.json'), JSON.stringify({ points: cards, edges: [], stats: { points: 4, edges: 0, kinds: {} } }), 'utf8')
  writeFileSync(join(HOME, '.dsh', 'consciousness-tuning.json'), JSON.stringify({ divMax: 1, weakHit: 0, weakCov: 0 }), 'utf8')
  const r = await searchTool.executeInline({ query: '两种说法搬家', sea: 'main', limit: 2, review: false })
  assert.equal(r.ap, 'two', '没走两说：' + JSON.stringify({ ap: r.ap, why: r.apWhy }))
  assert.equal(r.apWhy, 'two-conflict')
  const log = String(r.log || '')
  assert.ok(log.includes('#40 两种说法搬家周一') && log.includes('#41 两种说法搬家周二'), '两条冲突卡没都进：' + log.slice(0, 400))
  assert.match(log, /【答法·两种说法】/)
})
