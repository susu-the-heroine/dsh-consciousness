#!/usr/bin/env node
/**
 * H27（英文 BM25 小重排：专名覆盖 + 推断问句证据词 + -ion/-ment/-ness/-ity 词干）回归单测：
 *   1) 词干：rejected/rejection/reject 归并；
 *   2) _enRerank：专名覆盖、推断问句证据词、零分卡扩候选、非推断问句不乱扩；
 *   3) 开关：C2_EN_RERANK=0 / 评测旁路 H27_EN_RERANK=0 回退（返回 null）；
 *   4) searchCards：纯英文路径不炸、≤limit、有结果；H27 默认开/回退都能跑。
 * 用法：node --test tests/fusion-h27-en-rerank.mjs
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'

const { _enRerank, _enStem2, _enStem } = await import('../lib/fusion-search.js')
const { searchCards } = await import('../lib/fusion-search.js')
// 2/3 条测纯函数行为，先显式开 flag；4/5 条自己测默认关与回退。
process.env.C2_EN_RERANK = '1'

const stem = (w) => _enStem2(_enStem(w))

test('词干：rejected / rejection / reject 归并；-ment/-ness/-ity 归并', () => {
  assert.equal(stem('rejected'), 'reject')
  assert.equal(stem('rejection'), 'reject')
  assert.equal(stem('reject'), 'reject')
  assert.equal(stem('recommendation'), 'recommendat')
  assert.equal(stem('recommendment'), 'recommend')
  assert.equal(stem('happiness'), 'happi')
  assert.equal(stem('ability'), 'abil')
})

const P = (id, title, text) => ({ id, title, text, entities: [], strength: 30, lastSeen: 1, dead: false, archived: false })
const pts = [
  P(1, '[s1] 2023-05-01', 'Caroline: I love theme parks and prefer roller coasters over national parks.'),
  P(2, '[s2] 2023-05-08', 'Melanie: I went camping at the national park with friends.'),
  P(3, '[s3] 2023-05-15', 'Melanie: I really enjoy classical music, especially Vivaldi.'),
  P(4, '[s4] 2023-05-22', 'Caroline: My necklace was a gift from my grandmother.'),
]
const pool = pts
const br = (scores) => new Map(Object.entries(scores).map(([k, v]) => [Number(k), v]))

test('_enRerank：专名覆盖 + 推断问句证据词，能把零分卡扩进候选', () => {
  // 推断问句：Would Melanie likely enjoy Vivaldi? → 名字 Melanie；证据词 enjoy/love…
  const r = _enRerank(pts, pool, 'Would Melanie likely enjoy Vivaldi?', br({ 1: 0.4, 2: 1.0, 3: 0.5, 4: 0.1 }))
  assert.ok(r && r.order.length >= 2, '应返回重排结果')
  assert.ok(r.order.includes(2), ' Melanie 卡应在')
  assert.ok(r.meta.names >= 1, '识别到专名')
  assert.equal(r.meta.infer, true, '推断问句')
  // 3 号卡（Melanie + enjoy）有专名+证据词加成，应排在无专名/无证据词卡之前
  assert.ok(r.order.indexOf(3) < r.order.indexOf(4), 'Melanie+enjoy 卡应排在无关卡前')
  // 专名卡（1 号 Caroline 不在问句里）仍可按 BM25 基础分保留
  assert.ok(r.order.includes(1))
})

test('_enRerank：非推断问句不乱加证据词；零分且无专名/证据词的卡不进候选', () => {
  const r = _enRerank(pts, pool, 'What is the necklace made of?', br({ 4: 1.0, 1: 0.2 }))
  assert.ok(r, '应返回重排结果')
  assert.equal(r.meta.infer, false, '非推断问句不做证据词扩展')
  // 2/3 号卡：base=0、无专名（necklace 不是大写专名）、无证据词 → 不应被扩进来
  assert.ok(!r.order.includes(2), '零分无关卡不应进候选')
  assert.ok(!r.order.includes(3), '零分无关卡不应进候选')
  assert.equal(r.order[0], 4, 'BM25 最高分卡保持第一')
})

test('开关：默认关（返回 null）；C2_EN_RERANK=1 产品开；H27_EN_RERANK=1/0 评测旁路', () => {
  const prevA = process.env.C2_EN_RERANK, prevB = process.env.H27_EN_RERANK
  try {
    delete process.env.C2_EN_RERANK; delete process.env.H27_EN_RERANK
    assert.equal(_enRerank(pts, pool, 'Would Melanie likely enjoy Vivaldi?', br({ 2: 1 })), null, '默认关（LME 门未过，flag opt-in）')
    process.env.C2_EN_RERANK = '1'
    assert.ok(_enRerank(pts, pool, 'Would Melanie likely enjoy Vivaldi?', br({ 2: 1 })), 'C2_EN_RERANK=1 开')
    process.env.C2_EN_RERANK = '0'
    assert.equal(_enRerank(pts, pool, 'Would Melanie likely enjoy Vivaldi?', br({ 2: 1 })), null, 'C2_EN_RERANK=0 回退')
    delete process.env.C2_EN_RERANK
    process.env.H27_EN_RERANK = '1'
    assert.ok(_enRerank(pts, pool, 'Would Melanie likely enjoy Vivaldi?', br({ 2: 1 })), 'H27_EN_RERANK=1（评测旁路）开')
    process.env.H27_EN_RERANK = '0'
    assert.equal(_enRerank(pts, pool, 'Would Melanie likely enjoy Vivaldi?', br({ 2: 1 })), null, 'H27_EN_RERANK=0（评测旁路）回退')
  } finally {
    if (prevA == null) delete process.env.C2_EN_RERANK; else process.env.C2_EN_RERANK = prevA
    if (prevB == null) delete process.env.H27_EN_RERANK; else process.env.H27_EN_RERANK = prevB
  }
})

test('searchCards 纯英文路径：默认关/flag 开都能跑，≤limit、结果稳定', () => {
  const prev = process.env.C2_EN_RERANK
  try {
    delete process.env.C2_EN_RERANK
    const off = searchCards(pts, 'Would Melanie likely enjoy Vivaldi?', { limit: 4 })
    assert.ok(off && Array.isArray(off.results) && off.results.length >= 1 && off.results.length <= 4, '默认关：有结果且≤limit')
    assert.equal(off.bm25 && off.bm25.mode, 'en-bm25-union', '纯英文走 en-bm25-union')
    assert.equal(off.bm25.rerank, undefined, '默认关无 rerank 标记')
    const offIds = off.results.map((x) => Number(x.id))
    assert.ok(offIds.every((id) => [1, 2, 3, 4].includes(id)), '默认关只返回本海卡')
    process.env.C2_EN_RERANK = '1'
    const on = searchCards(pts, 'Would Melanie likely enjoy Vivaldi?', { limit: 4 })
    assert.ok(on && on.results.length >= 1 && on.results.length <= 4, 'flag 开：有结果且≤limit')
    assert.equal(on.bm25.rerank, 'en-rerank-v1', 'flag 开有小重排标记')
    const onIds = on.results.map((x) => Number(x.id))
    assert.ok(onIds.every((id) => [1, 2, 3, 4].includes(id)), 'flag 开只返回本海卡')
  } finally {
    if (prev == null) delete process.env.C2_EN_RERANK; else process.env.C2_EN_RERANK = prev
  }
})
