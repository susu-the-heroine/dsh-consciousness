#!/usr/bin/env node
/**
 * tests/fusion-answer-llm-v3.mjs — H33 答案级 v3：ABS 门/新留出/停损/人工未读测试
 * 口径：experiments/answer-eval/llm-v3/PROTOCOL.md；报告：docs/答案级评测-LLM-reader-v3-20261229.md
 * 不联网/不调 LLM/不读人工标签/不写 live；结果缺失自动 skip。
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(HERE, '..')
const V3 = join(REPO, 'experiments', 'answer-eval', 'llm-v3')
const HELD = join(V3, 'heldout')
const H26 = join(REPO, 'experiments', 'answer-eval', 'llm-v2')
const HAVE_HELD = existsSync(join(HELD, 'summary.json'))
const HAVE_DEV3 = existsSync(join(V3, 'dev3', 'summary.json'))
const sha = (s) => createHash('sha256').update(s).digest('hex')
const shaFile = (p) => createHash('sha256').update(readFileSync(p)).digest('hex')
const readJsonl = (p) => readFileSync(p, 'utf8').trim().split(/\r?\n/).map((l) => JSON.parse(l))
const V3_SHA = '9ca4c0e52a0144588b69eed92d7b557f59608d5920df14926dff6bd4aa5c454d'
const PLAIN_SHA = 'a8beceb4bfa3a75fafc86f072727e0c4904cf792dcc41285fe2b77325f551bb6'
const HELD_HASH = 'bea8b73775f1d91ed828b1ec5099b6dd6ad81bb817ecdf02e9f070de477d8687'

test('H33 prompt v3：哈希锁定；通用规则、无臂名/gold/题面实体；judge 与 H26 同 hash', () => {
  const t = readFileSync(join(V3, 'prompts', 'full_v3.system.txt'), 'utf8')
  assert.equal(sha(t), V3_SHA)
  assert.doesNotMatch(t, /\b(?:plain|full|factuse|clean)\b/i)
  assert.doesNotMatch(t, /\bgold\b|标准答案|packet_id|answerable|qtype|reader_id/i)
  for (const bad of ['Under Armour', 'Starbucks', 'Melanie', 'Jolene', 'Deborah', 'James', 'P10', 'P14', 'P17', 'P22', 'P32', 'P36', 'X061', 'X122']) assert.ok(!t.includes(bad), bad)
  assert.match(t, /缺失|缺.*必要|未提及/); assert.match(t, /Yes\/No/); assert.match(t, /不允许|不得/); assert.match(t, /结论：/)
  assert.equal(sha(readFileSync(join(V3, 'prompts', 'judgeA.system.txt'), 'utf8')), sha(readFileSync(join(H26, 'prompts', 'judgeA.system.txt'), 'utf8')))
  assert.equal(sha(readFileSync(join(V3, 'prompts', 'judgeB.system.txt'), 'utf8')), sha(readFileSync(join(H26, 'prompts', 'judgeB.system.txt'), 'utf8')))
  assert.equal(sha(readFileSync(join(V3, 'prompts', 'judgeC.system.txt'), 'utf8')), sha(readFileSync(join(H26, 'prompts', 'judgeC.system.txt'), 'utf8')))
  assert.equal(sha(readFileSync(join(H26, 'prompts', 'plain.system.txt'), 'utf8')), PLAIN_SHA)
})

test('H33 新留出：hash/计数/排除 pilot+expansion/全 clean/ABS 全 cat5', () => {
  const sub = JSON.parse(readFileSync(join(HELD, 'subset.json'), 'utf8'))
  assert.equal(sub.hash, HELD_HASH)
  assert.equal(sub.counts.total, 150); assert.equal(sub.counts.answerable, 100); assert.equal(sub.counts.unanswerable, 50)
  assert.deepEqual(sub.counts.bySource, { 'locomo-200-heldout': 50, 'lme-400-answerable-heldout': 50, 'locomo-cat5-adversarial': 50 })
  assert.equal(sub.questions.some((q) => q.source === 'lme-abs-29-heldout'), false)
  const g = JSON.parse(readFileSync(join(HELD, 'gold.json'), 'utf8')); assert.equal(g.length, 150); assert.equal(g.filter((x) => x.answerable).length, 100); assert.equal(g.filter((x) => x.constructedRefusalGold).length, 50)
  const pilot = JSON.parse(readFileSync(join(REPO, 'experiments', 'answer-eval', 'results', 'pilot-40', 'subset.json'), 'utf8'))
  const exp = JSON.parse(readFileSync(join(H26, 'expansion', 'subset.json'), 'utf8'))
  const excluded = new Set([...pilot.questions.map((q) => q.key), ...exp.questions.map((q) => q.key)])
  assert.ok(sub.questions.every((q) => !excluded.has(q.key)), '新留出必须排除 pilot+expansion')
  const top5 = readJsonl(join(HELD, 'reader_packets_top5.jsonl')), top10 = readJsonl(join(HELD, 'reader_packets_top10.jsonl'))
  assert.equal(top5.length, 150); assert.equal(top10.length, 150)
  for (const p of [...top5, ...top10]) { assert.deepEqual(Object.keys(p).sort(), ['memories', 'packet_id', 'question', 'user']); assert.doesNotMatch(p.user, /_abs\b|\[lme|\[locomo|\blme\b|\blocomo\b/i) }
})

test('dev 三轮：dev1 52/46（ABS 修过头）、dev2 57/43、dev3 60/33（冻结版）；dev 不是确认', { skip: !(HAVE_DEV3 && existsSync(join(V3, 'dev', 'summary.json')) && existsSync(join(V3, 'dev2', 'summary.json'))) && 'dev 结果不全' }, () => {
  const d1 = JSON.parse(readFileSync(join(V3, 'dev', 'summary.json'), 'utf8'))
  const d2 = JSON.parse(readFileSync(join(V3, 'dev2', 'summary.json'), 'utf8'))
  const d3 = JSON.parse(readFileSync(join(V3, 'dev3', 'summary.json'), 'utf8'))
  const k = (s) => [s.accuracy.full_v3.llmFinal.answerable.correct.k, s.accuracy.full_v3.llmFinal.unanswerable.correct.k]
  assert.deepEqual(k(d1), [52, 46]); assert.deepEqual(k(d2), [57, 43]); assert.deepEqual(k(d3), [60, 33])
  assert.ok(d3.agreement.A_B.verdict3.agreement > 0.95)
})

test('新留出主结果：plain 69 / full_v3 70 / top10 73；ABS 33/32/33；top10−full +3pp 不显著', { skip: !HAVE_HELD && 'H33 heldout 结果不在' }, () => {
  const s = JSON.parse(readFileSync(join(HELD, 'summary.json'), 'utf8'))
  const k = (a) => s.accuracy[a].llmFinal.answerable.correct.k
  assert.equal(k('plain'), 69); assert.equal(k('full_v3'), 70); assert.equal(k('full_top10_v3'), 73)
  assert.equal(s.accuracy.plain.llmFinal.answerable.correct.pct, 69); assert.equal(s.accuracy.full_v3.llmFinal.answerable.correct.pct, 70); assert.equal(s.accuracy.full_top10_v3.llmFinal.answerable.correct.pct, 73)
  const absK = (a) => s.accuracy[a].llmFinal.unanswerable.correct.k
  assert.equal(absK('plain'), 33); assert.equal(absK('full_v3'), 32); assert.equal(absK('full_top10_v3'), 33)
  const p = (n) => s.pairings[n].answerable
  assert.deepEqual({ w: p('full_v3_vs_plain').wins, l: p('full_v3_vs_plain').losses, t: p('full_v3_vs_plain').ties }, { w: 5, l: 4, t: 91 })
  assert.equal(p('full_v3_vs_plain').delta, 0.01); assert.equal(p('full_v3_vs_plain').mcnemarExactP, 1)
  assert.deepEqual({ w: p('full_top10_v3_vs_full_v3').wins, l: p('full_top10_v3_vs_full_v3').losses, t: p('full_top10_v3_vs_full_v3').ties }, { w: 5, l: 2, t: 93 })
  assert.equal(p('full_top10_v3_vs_full_v3').delta, 0.03); assert.equal(p('full_top10_v3_vs_full_v3').mcnemarExactP, 0.4531)
  assert.deepEqual({ w: p('full_top10_v3_vs_plain').wins, l: p('full_top10_v3_vs_plain').losses, t: p('full_top10_v3_vs_plain').ties }, { w: 7, l: 3, t: 90 })
  assert.equal(s.hit.hit5Any.k, 91); assert.equal(s.hit.hit10Any.k, 95)
  assert.equal(s.failures.full_v3.answerable.counts.none, 70); assert.equal(s.failures.full_v3.unanswerable.counts.E2_unsupported_or_false, 18)
  assert.equal(s.failures.full_top10_v3.answerable.counts.A_retrieval_miss, 3)
  assert.equal(s.formats.full_v3.deterministic.head.pct, 100); assert.equal(s.formats.full_top10_v3.deterministic.head.pct, 100)
  assert.equal(s.agreement.A_B.verdict3.agreement, 0.971); assert.equal(s.agreement.A_B.verdict3.kappa, 0.9378)
  assert.ok(s.agreement.detV11_vs_LLM.correctBinary.agreement > 0.8)
  assert.equal(s.callCounts.heldoutReaderCalls, 450); assert.equal(s.callCounts.heldoutLlmJudgeCalls, 1351); assert.equal(s.callCounts.heldoutTieBreakCalls, 1)
  assert.equal(s.humanCalibration.independentCompleted, false)
})

test('停损/H6：ABS 假答 17–18/50（34–36%）≫1/15；top10−full +3pp；人工未回收 → H6 不进', { skip: !HAVE_HELD && 'H33 heldout 结果不在' }, () => {
  const s = JSON.parse(readFileSync(join(HELD, 'summary.json'), 'utf8'))
  const absFalse = (a) => s.accuracy[a].llmFinal.unanswerable.false.k
  assert.deepEqual({ plain: absFalse('plain'), full_v3: absFalse('full_v3'), top10: absFalse('full_top10_v3') }, { plain: 17, full_v3: 18, top10: 17 })
  assert.ok(absFalse('full_v3') / 50 > 1 / 15, 'ABS 假答率应远高于 1/15')
  assert.ok(s.pairings.full_top10_v3_vs_full_v3.answerable.delta >= 0.02)
  assert.equal(s.humanCalibration.independentCompleted, false)
  const doc = readFileSync(join(REPO, 'docs', '答案级评测-LLM-reader-v3-20261229.md'), 'utf8')
  assert.match(doc, /H6 不进|不进 H6/); assert.match(doc, /1\/15/); assert.match(doc, /用户盲评中|未回收/); assert.match(doc, /3,601|3601/)
  // 不读人工标签；确认不存在人工标签被写进结果
  for (const f of ['answers.jsonl', 'judgments.jsonl', 'summary.json']) {
    const t = readFileSync(join(HELD, f), 'utf8'); assert.doesNotMatch(t, /human_calibration_filled|humanVerdict/)
  }
})

test('H33 manifest/哈希；H26/H20 未被覆盖；报告/PROTOCOL 存在；测试不读人工标签', { skip: !HAVE_HELD && 'H33 heldout 结果不在' }, () => {
  const m = JSON.parse(readFileSync(join(HELD, 'manifest.json'), 'utf8'))
  assert.equal(m.inputs.heldoutHash, HELD_HASH)
  assert.equal(m.callCounts.heldoutReaderCalls, 450); assert.equal(m.callCounts.heldoutLlmJudgeCalls, 1351)
  assert.equal(m.prompts.reader.plain, PLAIN_SHA)
  for (const f of ['answers.jsonl', 'judge_packets.jsonl', 'judgments.jsonl', 'summary.json', 'run.log']) assert.equal(m.outputs[f].sha256, shaFile(join(HELD, f)), f)
  const rp = readJsonl(join(HELD, 'reader_packets_top5.jsonl')); assert.equal(rp.length, 150)
  const jp = readJsonl(join(HELD, 'judge_packets.jsonl')); assert.equal(jp.length, 450); for (const p of jp) assert.deepEqual(Object.keys(p).sort(), ['answer', 'gold', 'judge_id', 'question'])
  // H26/H20 未覆盖
  const h26 = JSON.parse(readFileSync(join(H26, 'results', 'summary.json'), 'utf8')); assert.equal(h26.sample.n, 400)
  const h20 = JSON.parse(readFileSync(join(REPO, 'experiments', 'answer-eval', 'results', 'pilot-40', 'summary.json'), 'utf8')); assert.equal(h20.run.llmReaderRun, false)
  for (const f of [join(V3, 'PROTOCOL.md'), join(REPO, 'docs', '答案级评测-LLM-reader-v3-20261229.md')]) assert.ok(existsSync(f), f)
  const protocol = readFileSync(join(V3, 'PROTOCOL.md'), 'utf8')
  for (const h of [V3_SHA, HELD_HASH]) assert.ok(protocol.includes(h), `PROTOCOL 缺 ${h.slice(0, 8)}`)
  const doc = readFileSync(join(REPO, 'docs', '答案级评测-LLM-reader-v3-20261229.md'), 'utf8')
  assert.match(doc, /task-223|H33/); assert.match(doc, /69|70|73/); assert.match(doc, /3,601|3601/); assert.match(doc, /H6 不进|不进 H6/)
  // 测试源码自身不读人工 filled 文件
  const self = readFileSync(fileURLToPath(import.meta.url), 'utf8')
  assert.doesNotMatch(self, /human_calibration_filled\.csv/)
})
