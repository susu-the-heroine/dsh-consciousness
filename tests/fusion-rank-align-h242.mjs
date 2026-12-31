/** H242（T-P0-03 尾）：注入 related 与 memory_search 信任权重并轨——都只乘一次 rankWeight*trustFactor，事实问句都不乘；同一张高置信卡两边都排前面。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SEAS_DIR } from '../lib/paths.js'
import { mountAutoInject } from '../lib/inject.js'
import { searchTool } from '../lib/tools.js'

const NOW = Date.now()
test('H242：高置信卡在注入 related 与 memory_search 都排前；两路信任只乘一次', async () => {
  const pts = [
    { id: 1, title: '他住哪甲', text: '他住济南经十路，那天特别难受。', kind: 'fact', born: NOW - 86400000, lastSeen: NOW, layer: 'experience', confidence: 0.5, imp: 0.6, entities: ['济南'] },
    { id: 2, title: '他住哪乙', text: '他住济南经十路，那天特别难受。', kind: 'fact', born: NOW - 86400000, lastSeen: NOW, layer: 'experience', confidence: 0.9, imp: 0.6, entities: ['济南'] },
  ]
  const sd = join(SEAS_DIR, 'main'); mkdirSync(join(sd, 'raw'), { recursive: true })
  writeFileSync(join(sd, 'data.json'), JSON.stringify({ points: pts, edges: [], stats: {} }), 'utf8')
  mountAutoInject({ on() {}, get() { return null } })
  const q = '那天我是不是特别难受'
  const inj = String(globalThis.__dshInjectBuild('s242', q) || '')
  const rel = (inj.match(/【跟这句有关的】([\s\S]*?)（这些只是最像/) || ['', ''])[1]
  const oi = [...rel.matchAll(/他住哪([甲乙])/g)].map((m) => (m[1] === '甲' ? 1 : 2))
  assert.ok(oi.length >= 1, '注入 related 没出卡')
  assert.equal(oi[0], 2, '注入 related 没把高置信卡排前：' + JSON.stringify(oi))
  const sr = await searchTool.execute({ query: q, sea: 'main', limit: 5 }, {})
  const st = [...String(sr.log || '').matchAll(/他住哪([甲乙])/g)].map((m) => (m[1] === '甲' ? 1 : 2))
  assert.ok(st.length >= 2, 'memory_search 结果不齐：' + JSON.stringify(st))
  assert.equal(st[0], 2, 'memory_search 没把高置信卡排前：' + JSON.stringify(st))
})
