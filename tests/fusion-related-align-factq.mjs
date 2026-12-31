/**
 * T-P0-03 收口（2026-12-31）：related 与 memory_search 的信任乘子同口径。
 * 事实问句也不再跳过 rankWeight*trustFactor；related 落盘 relWhy：rk = hit * trust * corr。
 * 夹具：两张标题同、正文几乎同的卡，低置信那张多一个问句里的词（raw hit 更高）；
 * 修前注入按事实问句跳过信任会把低置信排前面，修后高置信排前。
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { HOME, SEAS_DIR } from '../lib/paths.js'
import { mountAutoInject } from '../lib/inject.js'
import { rankWeight, trustFactor } from '../lib/uncertainty.js'

const NOW = Date.now()
test('T-P0-03：事实问句两路都乘信任；related 分项可解释（rk=hit*trust*corr）', () => {
  const low = { id: 1, title: '他住哪', text: '他住在济南哪个区，经十路，那天特别难受。', kind: 'fact', born: NOW - 86400000, lastSeen: NOW, layer: 'experience', confidence: 0.3, imp: 0.6, entities: ['济南'] }
  const high = { id: 2, title: '他住哪', text: '他住在泉城哪个区，经十路，那天特别难受。', kind: 'fact', born: NOW - 86400000, lastSeen: NOW, layer: 'experience', confidence: 0.9, imp: 0.6, entities: ['济南'] }
  const sd = join(SEAS_DIR, 'main'); mkdirSync(join(sd, 'raw'), { recursive: true })
  writeFileSync(join(sd, 'data.json'), JSON.stringify({ points: [low, high], edges: [], stats: {} }), 'utf8')
  mountAutoInject({ on() {}, get() { return null } })
  const q = '他住济南哪个区'
  process.env.C2_INJECT_DEBUG = '1'
  const inj = String(globalThis.__dshInjectBuild('s-factq', q) || '')
  const dbg = globalThis.__dshInjectDebug || null
  const related = dbg ? (dbg.related || []).map(Number) : []
  assert.deepEqual(related.slice(0, 2), [2, 1], '事实问句下，高置信卡应排在低置信卡前；related=' + JSON.stringify(related))
  assert.match(inj, /跟这句有关的|他住哪/, '注入正文应有相关卡')

  // 分项账：低置信卡 raw hit 更高，但 trust 更低 → 排序翻转
  const log = readFileSync(join(HOME, '.dsh', 'consciousness-pick-log.jsonl'), 'utf8').trim().split(/\r?\n/).map((l) => JSON.parse(l))
  const row = log.reverse().find((r) => Array.isArray(r.relWhy) && r.relWhy.length >= 2)
  assert.ok(row, 'pick-log 应有 relWhy')
  const byId = new Map(row.relWhy.map((e) => [Number(e[0]), e]))
  const e1 = byId.get(1), e2 = byId.get(2)
  assert.ok(e1 && e2, 'relWhy 应含两张卡：' + JSON.stringify(row.relWhy))
  assert.ok(e1[1] > e2[1], '夹具前提：低置信卡 raw hit 更高（' + e1[1] + ' vs ' + e2[1] + '）')
  assert.equal(e2[2], +(rankWeight(high) * trustFactor(high)).toFixed(4), '高置信卡 trust')
  assert.equal(e1[2], +(rankWeight(low) * trustFactor(low)).toFixed(4), '低置信卡 trust')
  for (const e of row.relWhy) {
    const [id, hit, trust, corr, rk] = e
    assert.ok(Math.abs(rk - hit * trust * corr) < 0.02, `rk≠hit*trust*corr #${id}: ${JSON.stringify(e)}`)
  }
  assert.ok(e2[4] > e1[4], '最终排序分：高置信应高于低置信（' + e2[4] + ' vs ' + e1[4] + '）')
})
