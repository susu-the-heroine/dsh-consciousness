#!/usr/bin/env node
/**
 * T-P2-07 · 真实 memory_search 上的 BM25 混合开关集成测试
 * ========================================================
 * 跑法：node --test tests/t2-07-bm25-hybrid.mjs
 *
 * 用 E1 的一个人物沙箱（彭杰 64 卡；PerLTQA 派生，CC BY-NC 4.0，仅内部 dev/candidate）：
 *   问题「彭杰的国籍是什么？」——当前链路 top1 不是金标 #51；混合臂 top1 应为 #51。
 * 验：
 *   1) 默认（不设）= off（E1 复核未冻结）——关闭；C2_BM25_HYBRID=on 显式开才混合；
 *   2) C2_BM25_HYBRID=shadow——display 逐字不变（只影子审计）；
 *   3) C2_BM25_HYBRID=on——金标 #51 升到 top1（混合生效）；
 *   4) C2_BM25_MAXPTS=5——库大于门限，混合不生效，display 同默认（闸门有效）；
 *   5) shadow 审计行存在（bm25-shadow），且不含正文/问句原文（只记 id/计数）。
 *
 * 只写临时 HOME（test-isolation 隔离）；不碰 live。
 */
import './helpers/test-isolation.mjs'
import { TEST_HOME, TEST_ROOT } from './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const E1_FIXTURE = fileURLToPath(new URL('../experiments/t2-08-probes/results/fixtures/e1-fixtures.json', import.meta.url))
const TEST_HAS_FIXTURE = existsSync(E1_FIXTURE)

// 清掉可能影响检索的宿主开关（test-isolation 已清 C2_*/DSH_*；这里只设本测试需要的）。
process.env.C2_TEMPORAL = '0'
process.env.C2_NO_EMBED = '1'
process.env.C2_NO_MONITOR = '1'
process.env.C2_NO_WARM = '1'
process.env.C2_NO_VECTOR_BACKFILL = '1'
process.env.C2_NO_REFUSAL_LOG = '1'

let searchTool = null
let GOLD = 51
let DEFAULT_TOP = []
if (TEST_HAS_FIXTURE) {
  const fx = JSON.parse(readFileSync(E1_FIXTURE, 'utf8'))
  const p = fx.persons.find((x) => x.sea === 'e1p1')
  const q = fx.questions.find((x) => x.qid === 'E1V1-023')
  GOLD = Number(q.goldNums[0])
  const points = p.cards.map((c) => ({
    id: c.num, title: c.title || '', text: c.text || '', alias: c.alias || '',
    entities: c.entities || [], kind: 'fact', category: [], imp: 0.7, confidence: 0.85,
    polarity: 0, strength: 30, born: Date.parse('2026-12-01T00:00:00+08:00'), bornEstimated: true,
    eventAt: c.eventAt || '', origin: 'e1-v1', source: 'e1-v1', e1Id: c.e1Id, libraryRole: 'dev',
  }))
  const data = { version: 3, points, edges: [], relations: [], stats: { points: points.length, edges: 0, relations: 0 }, nextId: points.length + 1 }
  mkdirSync(join(TEST_ROOT, 'seas', 'main'), { recursive: true })
  writeFileSync(join(TEST_ROOT, 'seas', 'main', 'data.json'), JSON.stringify(data), 'utf8')
  ;({ searchTool } = await import('../lib/tools.js'))
}

const idsOf = (log) => [...String(log || '').matchAll(/^· #(\d+)\b/gm)].map((m) => Number(m[1]))
async function run(mode, extra = {}) {
  const keys = ['C2_BM25_HYBRID', 'C2_BM25_MAXPTS', 'C2_BM25_KEYWORDS', 'C2_BM25_ALIAS', 'C2_BM25_W', 'C2_BM25_ADD_K',
    'C2_BM25_LARGE_SAFE', 'C2_BM25_LARGE_AT', 'C2_BM25_LARGE_BMDEPTH', 'C2_BM25_LARGE_W', 'C2_BM25_LARGE_GUARD']
  for (const k of keys) delete process.env[k]
  if (mode != null) process.env.C2_BM25_HYBRID = String(mode)
  Object.assign(process.env, extra)
  const r = await searchTool.executeInline({ query: '彭杰的国籍是什么？', sea: 'main', limit: 10, review: false })
  return { ids: idsOf(r.log), r }
}

test('E1 夹具在；默认关；显式 on：金标升 top1', { skip: !TEST_HAS_FIXTURE }, async () => {
  const off = await run(null)
  assert.ok(off.ids.length >= 3, '默认链路应返回候选')
  DEFAULT_TOP = off.ids
  assert.notEqual(off.ids[0], GOLD, 'E1V1-023：默认链路 top1 不是金标（E1 探针：金标 #51 不在 top）')
  const explicit = await run('0')
  assert.deepEqual(explicit.ids, off.ids, 'C2_BM25_HYBRID=0 应与默认一致（默认关）')
})

test('shadow：展示逐字不变，只写影子审计', { skip: !TEST_HAS_FIXTURE }, async () => {
  const off = await run('0')
  const sh = await run('shadow')
  assert.deepEqual(sh.ids, off.ids, 'shadow 不得改变展示排序')
  const auditFile = join(TEST_HOME, '.dsh', 'consciousness-audit.log')
  let txt = ''
  try { txt = readFileSync(auditFile, 'utf8') } catch {}
  assert.ok(txt.includes('bm25-shadow'), 'shadow 应写 bm25-shadow 审计行')
  assert.ok(!txt.includes('彭杰的国籍是什么？'), '审计行不得写原问句正文')
})

test('on：金标 #51 升到 top1（混合生效）', { skip: !TEST_HAS_FIXTURE }, async () => {
  const off = await run('0')
  const on = await run('on')
  assert.equal(on.ids[0], GOLD, `混合臂 top1 应为金标 #${GOLD}（实际 ${on.ids[0]}）`)
  assert.notDeepEqual(on.ids, off.ids, '开启后排序应发生变化')
  assert.ok(on.ids.length >= 5, '开启后仍返回候选')
})

test('maxPts 闸门：库大于门限时不生效（默认门 2000；>1000 自动走大库保守档）', { skip: !TEST_HAS_FIXTURE }, async () => {
  const off = await run('0')
  const gated = await run('on', { C2_BM25_MAXPTS: '5' })
  assert.deepEqual(gated.ids, off.ids, 'C2_BM25_MAXPTS=5 时 64 卡库不进混合，展示应与默认一致')
})
