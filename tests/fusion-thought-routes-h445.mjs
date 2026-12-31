/** H445（R-P2-10）：题面两路——同一线索 >=2 次 →「快长成了」（主张/范围/falsifier/证据）；单次 →「有一句还没写下来」。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SEAS_DIR } from '../lib/paths.js'
import { readHeart, writeHeart } from '../lib/mood.js'
import { mountAutoInject } from '../lib/inject.js'
import { thoughtsPath } from '../lib/thinkauto.js'

const NOW = Date.now()
function setup(records) {
  const sd = join(SEAS_DIR, 'main'); mkdirSync(join(sd, 'raw'), { recursive: true })
  writeFileSync(join(sd, 'data.json'), JSON.stringify({ points: [
    { id: 1, title: '他在学做菜', text: '他在学做菜，周末练了三次。', kind: 'fact', born: NOW - 86400000, lastSeen: NOW, layer: 'experience', confidence: 0.85 },
  ], edges: [], stats: {} }), 'utf8')
  const h = readHeart('main') || {}
  h.thoughts = [{ id: 1, title: '他在学做菜', days: 1, at: NOW - 60000, tier: 'warm', e: 80 }]
  h.lastThought = { id: 1, title: '他在学做菜', at: NOW - 60000 }
  writeHeart(h, { sea: 'main' })
  const p = thoughtsPath('main')
  writeFileSync(p, JSON.stringify({ at: NOW, items: records }), 'utf8')
}

test('H445：同线索两次 → 快长成了；单次 → 有一句还没写下来', () => {
  const rec = (at) => ({ at, prompt: '写一句', seedId: 1, seedTitle: '他在学做菜', offered: 0, written: 0 })
  setup([rec(NOW - 1000), rec(NOW - 2000)])
  mountAutoInject({ on() {}, get() { return null } })
  const a = String(globalThis.__dshInjectBuild('s445a', '今天怎么样') || '')
  assert.ok(a.includes('【快长成了】'), '同线索两次没走快长成了：' + a.slice(0, 250))
  assert.ok(a.includes('· 主张'), '缺主张')
  assert.ok(a.includes('· 怎么算错（falsifier）'), '缺 falsifier')
  assert.ok(a.includes('· 证据（卡 id）'), '缺证据')
  setup([rec(NOW - 1000)])
  mountAutoInject({ on() {}, get() { return null } })
  const b = String(globalThis.__dshInjectBuild('s445b', '今天怎么样') || '')
  assert.ok(b.includes('【有一句还没写下来】'), '单次没走念头题面：' + b.slice(0, 250))
  assert.ok(!b.includes('【快长成了】'), '单次不该走快长成了')
})
