#!/usr/bin/env node
/**
 * T-P2-07 · 零训练词法检索（BM25 / keywords / alias 口径 / RRF）单测
 * ================================================================
 * 跑法：node --test tests/t2-07-bm25-lex.mjs
 *
 * 覆盖：
 *   1) 分词：中文二字组 + 单字 + 英文/数字整词（与 E1 探针 core.mjs 同口径）
 *   2) 问句脚手架剥离：E2 keywordsQuery 规则；空结果退回原句
 *   3) BM25：排序/IDF/TF 长度归一化；alias external / strip / inline 三种口径
 *   4) RRF 混合：BM25 名次为主，当前名次低权兜底；默认不翻 BM25 头部
 *   5) 索引缓存按版本键失效；配置默认值（默认关、只影响 ≤1000 卡）
 *   6) E1 纯 BM25 回归（若夹具在）：strip raw top1=256/320；external+keywords=268/320
 *      —— E1 = PerLTQA 派生 memory dev v1（CC BY-NC 4.0，candidate 未冻结），只作内部 dev。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  bm25Tokens, keywordsQuery, bm25ModeOf, bm25Config, buildBm25Index,
  rankBm25Index, getBm25IndexCached, clearBm25Cache, rrfHybridOrder, BM25_K1, BM25_B,
} from '../lib/bm25-lex.js'

const E1_FIXTURE = fileURLToPath(new URL('../experiments/t2-08-probes/results/fixtures/e1-fixtures.json', import.meta.url))

test('分词：中文二字组 + 单字 + 英文/数字整词', () => {
  const t = bm25Tokens('彭杰的国籍是什么？')
  for (const g of ['彭杰', '杰的', '的国', '国籍', '籍是', '是什', '什么']) assert.ok(t.includes(g), `缺二字组 ${g}`)
  assert.ok(!t.includes('彭'), '正常中文串不吐单字')
  assert.deepEqual(bm25Tokens('猫'), ['猫'], '单字保留（与 E1 探针一致）')
  const e = bm25Tokens('RVC 65 轮 a')
  assert.ok(e.includes('rvc') && e.includes('65') && e.includes('轮'))
  assert.ok(!e.includes('a'), '单字母不进；数字/>=2 字母进')
  assert.deepEqual(bm25Tokens('ABC123，x'), ['abc123'], 'ASCII 字母数字连写算一个词；单字母不进')
  assert.deepEqual(bm25Tokens(''), [], '空串回空数组')
})

test('keywordsQuery：去问句脚手架，保留实词；空结果退回原句', () => {
  assert.equal(keywordsQuery('彭杰的国籍是什么？'), '彭杰 国籍')
  assert.equal(keywordsQuery('彭杰的雇主是谁？'), '彭杰 雇主')
  assert.equal(keywordsQuery('黄鑫的成就是什么？'), '黄鑫 成就')
  assert.equal(keywordsQuery('王小明的种族背景是什么？'), '王小明 种族背景')
  assert.equal(keywordsQuery('郑勇的性别是什么？'), '郑勇 性别')
  assert.equal(keywordsQuery('为什么彭杰在周末决定教导彭明制作意大利面？'), '彭杰在周末决定教导彭明制作意大利面')
  assert.equal(keywordsQuery('什么'), '什么', '全剥空退回原句（同 E2）')
  assert.equal(keywordsQuery(''), '')
})

test('BM25 常量与配置默认值：默认关（E1 未冻结）、可显式 on、alias 外置', () => {
  assert.equal(BM25_K1, 1.2)
  assert.equal(BM25_B, 0.75)
assert.equal(bm25ModeOf({}), 'off', '不设 C2_BM25_HYBRID = 默认关（E1 复核未冻结）')
assert.equal(bm25ModeOf({ C2_BM25_HYBRID: '0' }), 'off')
assert.equal(bm25ModeOf({ C2_BM25_HYBRID: 'off' }), 'off')
  assert.equal(bm25ModeOf({ C2_BM25_HYBRID: 'shadow' }), 'shadow')
  assert.equal(bm25ModeOf({ C2_BM25_HYBRID: 'on' }), 'on')
  const c = bm25Config({})
assert.equal(c.mode, 'off')
  assert.equal(c.maxPts, 2000, '2026-12-31：默认门放宽到 2000（>1000 自动走大库保守档）')
  assert.equal(c.largeAt, 1000)
  assert.equal(c.largeSafe, true)
  assert.equal(c.largeBmDepth, 5)
  assert.equal(c.largeW, 1.0)
  assert.equal(c.largeGuard, true)
  assert.equal(c.aliasMode, 'external')
  assert.equal(c.aliasWeight, 0.1)
  assert.equal(c.keywords, true)
  assert.equal(c.rrfK, 20)
  assert.equal(c.wCurrent, 0.03)
  assert.equal(c.addK, 0)
  assert.equal(c.curDepth, 20)
  const c2 = bm25Config({ C2_BM25_HYBRID: 'on', C2_BM25_MAXPTS: '2000', C2_BM25_ALIAS: 'strip', C2_BM25_KEYWORDS: '0', C2_BM25_W: '0', C2_BM25_ADD_K: '20' })
  assert.equal(c2.maxPts, 2000)
  assert.equal(c2.aliasMode, 'strip')
  assert.equal(c2.keywords, false)
  assert.equal(c2.wCurrent, 0)
  assert.equal(c2.addK, 20)
})

test('BM25 排序：标题命中优先；分数正；同分按 id 升序', () => {
  const pts = [
    { id: 1, title: '国籍', text: '中国' },
    { id: 2, title: '对话·旅行', text: '他去了很多国家，聊了国籍和签证' },
    { id: 3, title: '其他', text: '无关内容' },
  ]
  const idx = buildBm25Index(pts, { aliasMode: 'strip' })
  const r = rankBm25Index(idx, '彭杰的国籍是什么？', { k: 10 })
  assert.deepEqual(r.order.slice(0, 2), [1, 2], '标题精确命中排第一，正文命中第二')
  assert.ok(r.scores.get(1) > 0 && r.scores.get(2) > 0)
  assert.ok(!r.scores.has(3), '无词命中不进分')
  assert.equal(r.order.length, 2)
  assert.ok(r.order.every((id) => Number.isFinite(id)))
  // 同分按 id 升序
  const same = buildBm25Index([
    { id: 9, title: '猫', text: '' }, { id: 4, title: '猫', text: '' },
  ], { aliasMode: 'strip' })
  assert.deepEqual(rankBm25Index(same, '猫', { k: 10 }).order, [4, 9])
})

test('alias 三口径：external 不外置进正文、单独低权场；strip 不认别名；inline 拼正文', () => {
  const pts = [
    { id: 1, title: '籍贯', text: '杭州' },
    { id: 2, title: '对话·家', text: '他聊起小时候的事', alias: '籍贯' },
  ]
  const strip = buildBm25Index(pts, { aliasMode: 'strip' })
  const ext = buildBm25Index(pts, { aliasMode: 'external' })
  const inline = buildBm25Index(pts, { aliasMode: 'inline' })

  assert.deepEqual(rankBm25Index(strip, '籍贯', { k: 10 }).order, [1], 'strip：别名不进索引')
  assert.ok(rankBm25Index(ext, '籍贯', { k: 10, aliasWeight: 0.1 }).scores.get(2) > 0, 'external：别名单独计分')
  assert.ok(rankBm25Index(inline, '籍贯', { k: 10 }).scores.get(2) > 0, 'inline：别名拼进正文')

  // external 的正文长度与 strip 相同（alias 不稀释 title/text）；别名场另存
  assert.equal(ext.docs[1].dl, strip.docs[1].dl, 'external 主文档长度不受 alias 影响')
  assert.ok(ext.docs[1].atf && ext.docs[1].atf.has('籍贯'), 'external 别名场记录')
  assert.ok(!strip.docs[1].atf, 'strip 无别名场')
  // 低权：external 对 doc2 的分数显著低于 inline（别名只占低权）
  const se = rankBm25Index(ext, '籍贯', { k: 10, aliasWeight: 0.1 }).scores.get(2) || 0
  const si = rankBm25Index(inline, '籍贯', { k: 10 }).scores.get(2) || 0
  assert.ok(se > 0 && se < si, `external 别名权重低：ext=${se.toFixed(3)} inline=${si.toFixed(3)}`)
  // 权重可调
  const se2 = rankBm25Index(ext, '籍贯', { k: 10, aliasWeight: 0.5 }).scores.get(2) || 0
  assert.ok(se2 > se, 'aliasWeight 生效')
})

test('BM25 索引缓存：同版本复用、换版本/换 alias 口径重建', () => {
  clearBm25Cache()
  const pts = [{ id: 1, title: '甲', text: '乙' }]
  const a = getBm25IndexCached('v1', pts, { aliasMode: 'strip' })
  const b = getBm25IndexCached('v1', pts, { aliasMode: 'strip' })
  assert.equal(a, b, '同版本同口径复用')
  const c = getBm25IndexCached('v2', pts, { aliasMode: 'strip' })
  assert.notEqual(a, c, '版本变了重建')
  const d = getBm25IndexCached('v2', pts, { aliasMode: 'inline' })
  assert.notEqual(c, d, '口径变了重建')
  clearBm25Cache()
  const e = getBm25IndexCached('v2', pts, { aliasMode: 'strip' })
  assert.notEqual(c, e, '清缓存后重建')
})

test('RRF：BM25 名次为主；当前名次低权兜底；不引入 current 外 id', () => {
  const cur = [1, 2, 3, 4, 5]
  const bm = [4, 2, 1, 3, 6].map((id) => ({ id, score: 5 - id }))
  const r = rrfHybridOrder({ currentIds: cur, bmRanked: bm, k: 20, wCurrent: 0.03, curDepth: 5, bmDepth: 5 })
  assert.deepEqual(r.order, [4, 2, 1, 3, 5], 'wCur=0.03 时 BM25 头部不被当前 #1 翻掉')
  assert.ok(!r.order.includes(6), 'BM25 里有、current 里没有的卡不直接端出（需先在闸前并入）')
  assert.ok(r.changed)
  assert.deepEqual(r.after, [4, 2, 1, 3, 5])
  // 当前名次权重太大、且 BM25 #1 不在当前前 curDepth 名时会翻掉它（默认 0.03 不会；仅验证机制）
  const cur2 = [1, 2, 3, 4]
  const bm2 = [{ id: 4, score: 9 }, { id: 1, score: 8 }, { id: 2, score: 7 }, { id: 3, score: 6 }]
  const r2a = rrfHybridOrder({ currentIds: cur2, bmRanked: bm2, k: 20, wCurrent: 0.03, curDepth: 2, bmDepth: 4 })
  assert.equal(r2a.order[0], 4, 'wCur=0.03：BM25 #1 保持第一')
  const r2b = rrfHybridOrder({ currentIds: cur2, bmRanked: bm2, k: 20, wCurrent: 0.15, curDepth: 2, bmDepth: 4 })
  assert.equal(r2b.order[0], 1, 'wCur=0.15：当前 #1 会翻掉 BM25 #1（故默认取 0.03）')
  // 当前权重 0：完全按 BM25 排
  const r0 = rrfHybridOrder({ currentIds: cur, bmRanked: bm, k: 20, wCurrent: 0, curDepth: 5, bmDepth: 5 })
  assert.deepEqual(r0.order, [4, 2, 1, 3, 5])
  // current 里不在 BM25 的卡按原序跟在后面
  const r3 = rrfHybridOrder({ currentIds: [7, 4, 1], bmRanked: [{ id: 4, score: 2 }], k: 20, wCurrent: 0, curDepth: 3, bmDepth: 3 })
  assert.deepEqual(r3.order, [4, 7, 1])
})

test('E1 纯 BM25 回归（candidate；仅内部 dev）：与 E1 探针基线同口径', (t) => {
  if (!existsSync(E1_FIXTURE)) { t.skip('缺 E1 夹具（experiments/t2-08-probes/results/fixtures/e1-fixtures.json）'); return }
  const fx = JSON.parse(readFileSync(E1_FIXTURE, 'utf8'))
  const bySea = {}
  for (const p of fx.persons) bySea[p.sea] = p.cards.map((c) => ({ id: c.num, title: c.title, text: c.text, alias: c.alias }))
  const idx = {}
  for (const p of fx.persons) idx[p.sea] = buildBm25Index(bySea[p.sea], { aliasMode: 'strip' })
  let top1Raw = 0
  for (const q of fx.questions) {
    const ids = rankBm25Index(idx[q.sea], q.q_official, { k: 10 }).order
    if (q.goldNums.some((g) => ids[0] === Number(g))) top1Raw++
  }
  assert.equal(top1Raw, 256, 'E1 strip/raw top1 应复现 E1 探针的 256/320（80.0%）')

  const idxExt = {}
  for (const p of fx.persons) idxExt[p.sea] = buildBm25Index(bySea[p.sea], { aliasMode: 'external' })
  let top1Kw = 0
  for (const q of fx.questions) {
    const ids = rankBm25Index(idxExt[q.sea], keywordsQuery(q.q_official), { k: 10, aliasWeight: 0.1 }).order
    if (q.goldNums.some((g) => ids[0] === Number(g))) top1Kw++
  }
  assert.equal(top1Kw, 268, 'E1 external+keywords top1 应为 268/320（83.8%）')
})
