/** H294（答法口径）：问句点名了卡的完整标题（≥4 字）时，不拿近重复另一张卡把它拖成两说；点名卡按证据直答/软说。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { HOME, SEAS_DIR } from '../lib/paths.js'
import { searchTool } from '../lib/tools.js'

const NOW = Date.now()
const base = { kind: 'fact', tag: '〔实〕', era: 'dsh', imp: 0.7, src: 'node', x: 0, y: 0, z: 0, born: NOW - 86400000, lastSeen: NOW - 3600000, recallCount: 0, strength: 30, arousal: 3, polarity: 0, category: ['事件'], entities: [] }
const p = (id, title, text, extra = {}) => ({ ...base, id, title, titleFull: title, text, ...extra })
test('H294：点名全标题的近重复对 → 不判 two，按证据直答；没点名仍走两说', async () => {
  const dsh = join(HOME, '.dsh'); const sea = join(SEAS_DIR, 'main'); mkdirSync(join(sea, 'raw'), { recursive: true })
  const points = [
    p(60, '原话证据卡甲', '原话证据卡甲：他亲口说的原话。', { confidence: 0.9, evidenceRef: { file: '2026-12-26.jsonl', line: 1 } }),
    p(61, '原话证据卡乙', '原话证据卡乙：他亲口说的原话。', { confidence: 0.9, evidenceRef: { file: '2026-12-26.jsonl', line: 2 } }),
    p(70, '两种说法搬家周一', '关于那次搬家，两种说法说是周一。', { confidence: 0.85, conflictWith: [{ id: 71, why: '同一件事两个日期' }] }),
    p(71, '两种说法搬家周二', '关于那次搬家，两种说法说是周二。', { confidence: 0.85, conflictWith: [{ id: 70, why: '同一件事两个日期' }] }),
  ]
  writeFileSync(join(sea, 'data.json'), JSON.stringify({ points, edges: [], stats: { points: points.length, edges: 0, kinds: {} } }), 'utf8')
  writeFileSync(join(sea, 'raw', '2026-12-26.jsonl'), [
    JSON.stringify({ at: NOW - 5000, who: 'user', text: '原话证据卡甲：他亲口说的原话。', prev: '', hash: 'x' }),
    JSON.stringify({ at: NOW - 4000, who: 'memory', text: '原话证据卡乙：他亲口说的原话。', prev: 'x', hash: 'y' }),
  ].join('\n') + '\n', 'utf8')
  writeFileSync(join(dsh, 'consciousness-tuning.json'), JSON.stringify({ divMax: 1, weakHit: 0, weakCov: 0 }), 'utf8')
  const q = (query, limit = 3) => searchTool.executeInline({ query, sea: 'main', limit, review: false })
  const rNamed = await q('原话证据卡甲 原话')
  assert.equal(rNamed.ap, 'direct', '点名全标题还判两说：' + JSON.stringify({ ap: rNamed.ap, why: rNamed.apWhy }))
  assert.doesNotMatch(String(rNamed.log || ''), /【答法/, '点名卡不该软说')
  const rNamedOther = await q('原话证据卡乙 原话')
  assert.equal(rNamedOther.ap, 'hedge', '点名 memory 回写卡应软说，不该两说：' + JSON.stringify({ ap: rNamedOther.ap, why: rNamedOther.apWhy }))
  assert.equal(rNamedOther.apWhy, 'no-quote')
  const rPair = await q('两种说法搬家')
  assert.equal(rPair.ap, 'two', '未决冲突对仍应两说：' + JSON.stringify({ ap: rPair.ap, why: rPair.apWhy }))
})
