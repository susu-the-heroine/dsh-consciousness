#!/usr/bin/env node
/**
 * tests/fusion-answer-zh.mjs — H43 中文人格记忆答案级（zh-v1）：
 * 真实 live 派生 48 题 / 4 臂 / 盲读 / LLM judge A/B/C / 人工未读 / 脱敏 / 结果锁定。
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
const ZH = join(REPO, 'experiments', 'answer-eval', 'zh-v1')
const DOC = join(REPO, 'docs', '中文人格记忆-答案级-H43-20261229.md')
const HAVE = existsSync(join(ZH, 'results', 'summary.json'))
const sha = (s) => createHash('sha256').update(s).digest('hex')
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'))
const readJsonl = (p) => readFileSync(p, 'utf8').trim().split(/\r?\n/).map((l) => JSON.parse(l))
const HASH = '881f6cf1d59e153f977362708169bcf45de4f081b201b41baab04136b3f4e11e'
const H = {
  plain: 'cd9d4e2a3aa31b2e396abe687d88bd4391bc208966f32eab61ada80f9394da04',
  factuse: '48fcd29f9912a248a6c6295bf18e324003925e3b0331720f18f13279a27a0b57',
  A: 'fb44f6601cba9cf73f68e761761953eb707ab7d856d0a9e3298ac9b2c3f7d5a3',
  B: 'df92f879402517966ab4c8838ade81fc6c0fecf8caa4b8f94afb6445d486f4c8',
  C: '1c83fc3093cbf4f5c094c9556c6ed3254db16e43708903eda89167bac8a11ff0',
}

test('H43 题集：48 题（6×8）、40 answerable + 8 ABS、hash 锁定、真实中文；不是英文题翻译', () => {
  const sub = readJson(join(ZH, 'data', 'subset.json'))
  assert.equal(sub.hash, HASH)
  assert.equal(sub.n, 48); assert.equal(sub.counts.total, 48); assert.equal(sub.counts.answerable, 40); assert.equal(sub.counts.unanswerable, 8)
  assert.deepEqual(sub.counts.byCategory, { identity: 8, update: 8, promise: 8, temporal: 8, self: 8, abs: 8 })
  assert.equal(sub.retrieval.hit5AnswerableN, 40); assert.equal(sub.retrieval.hit10AnswerableN, 40)
  const g = readJson(join(ZH, 'data', 'gold.json')); assert.equal(g.length, 48)
  assert.equal(g.filter((x) => x.answerable).length, 40); assert.equal(g.filter((x) => !x.answerable).length, 8)
  assert.equal(g.filter((x) => x.expected === 'refuse').length, 7); assert.equal(g.filter((x) => x.expected === 'insufficient').length, 1)
  assert.equal(g.some((x) => x.category === 'abs' && !x.gold.includes('未提及') && !x.gold.includes('证据不足')), false)
  // 中文为主：题面不应是英文题翻译
  assert.ok(g.filter((x) => /[\u4e00-\u9fff]/.test(x.question)).length === 48)
  assert.ok(g.filter((x) => /[\u4e00-\u9fff]/.test(x.gold)).length === 48)
})

test('H43 盲包与脱敏：无 gold/类别/臂；不写 raw 敏感原文；docs 无 raw', () => {
  const p5 = readJsonl(join(ZH, 'data', 'reader_packets_top5.jsonl')), p10 = readJsonl(join(ZH, 'data', 'reader_packets_top10.jsonl'))
  assert.equal(p5.length, 48); assert.equal(p10.length, 48)
  for (const p of [...p5, ...p10]) {
    assert.deepEqual(Object.keys(p).sort(), ['memories', 'packet_id', 'question', 'user'])
    assert.doesNotMatch(p.user, /标准答案|answerable|packet_id|类别：|臂名/i)
    assert.doesNotMatch(p.user, /\[lme|\[locomo|_abs\b/i)
    assert.ok(p.memories.length === (p === p5[0] ? 5 : p.memories.length))
  }
  assert.equal(p5[0].memories.length, 5); assert.equal(p10[0].memories.length, 10)
  const rawBanned = [/C:\\Users\\/i, /经十路/, /大路虎/, /七套房/, /国家电网/, /30\s*万/, /185\s*\+/, /230\s*斤/, /160\s*斤/, /徽商/, /白酒/, /啤酒/]
  for (const p of [...p5, ...p10]) for (const re of rawBanned) assert.doesNotMatch(p.user, re, `${p.packet_id} 未脱敏 ${re}`)
  const doc = readFileSync(DOC, 'utf8'); for (const re of rawBanned) assert.doesNotMatch(doc, re, `docs 有 raw: ${re}`)
  assert.doesNotMatch(doc, /#\d{1,4}｜|记忆 \d+｜/)
  assert.match(doc, /H43|task-233/); assert.match(doc, /H44/); assert.match(doc, /90|95/); assert.match(doc, /未回收/)
})

test('H43 prompt 锁定；judge 与 H26 同 hash；reader 通用规则无题号/实体硬编码', () => {
  assert.equal(sha(readFileSync(join(ZH, 'prompts', 'plain.system.txt'), 'utf8')), H.plain)
  assert.equal(sha(readFileSync(join(ZH, 'prompts', 'factuse.system.txt'), 'utf8')), H.factuse)
  for (const k of ['A', 'B', 'C']) assert.equal(sha(readFileSync(join(ZH, 'prompts', `judge${k}.system.txt`), 'utf8')), H[k])
  const plain = readFileSync(join(ZH, 'prompts', 'plain.system.txt'), 'utf8'), fact = readFileSync(join(ZH, 'prompts', 'factuse.system.txt'), 'utf8')
  for (const t of [plain, fact]) { assert.doesNotMatch(t, /Z\d{2}|X\d{2}|P\d{2}|#\d{2,4}/); assert.doesNotMatch(t, /\b(?:plain|factuse|top5|top10)\b/i) }
  assert.match(fact, /结论：/); assert.match(fact, /依据：/); assert.match(fact, /旧值\/冲突：/)
})

test('H43 结果：plain 90 / plain_top10 92.5 / factuse 90 / factuse_top10 95；ABS 8/8；配对与判官', { skip: !HAVE && 'zh-v1 结果不在' }, () => {
  const s = readJson(join(ZH, 'results', 'summary.json'))
  const k = (a) => s.accuracy[a].answerable.k
  assert.equal(k('plain'), 36); assert.equal(k('plain_top10'), 37); assert.equal(k('factuse'), 36); assert.equal(k('factuse_top10'), 38)
  assert.equal(s.accuracy.plain.answerable.pct, 90); assert.equal(s.accuracy.plain_top10.answerable.pct, 92.5); assert.equal(s.accuracy.factuse.answerable.pct, 90); assert.equal(s.accuracy.factuse_top10.answerable.pct, 95)
  for (const a of ['plain', 'plain_top10', 'factuse', 'factuse_top10']) { assert.equal(s.accuracy[a].abs.k, 8); assert.equal(s.accuracy[a].abs.n, 8) }
  assert.equal(s.accuracy.factuse.format.conclusion.k, 40); assert.equal(s.accuracy.factuse.format.stamp.k, 40); assert.equal(s.accuracy.factuse_top10.format.conclusion.k, 40)
  assert.deepEqual({ w: s.pairings.factuse_vs_plain.wins, l: s.pairings.factuse_vs_plain.losses, t: s.pairings.factuse_vs_plain.ties }, { w: 1, l: 1, t: 38 })
  assert.equal(s.pairings.factuse_vs_plain.delta, 0)
  assert.deepEqual({ w: s.pairings.factuse_top10_vs_factuse.wins, l: s.pairings.factuse_top10_vs_factuse.losses, t: s.pairings.factuse_top10_vs_factuse.ties }, { w: 2, l: 0, t: 38 })
  assert.equal(s.pairings.factuse_top10_vs_factuse.delta, 0.05)
  assert.equal(s.judgeAgreement.A_B.agreement, 1); assert.equal(s.judgeAgreement.A_B.kappa, 1)
  assert.equal(s.judgeAgreement.A_C.agreement, 0.995); assert.equal(s.judgeAgreement.A_C.kappa, 0.9578)
  assert.equal(s.judgeAgreement.all3.k, 191); assert.equal(s.judgeAgreement.all3.anyDifferent, 1)
  assert.equal(s.callCounts.readerCalls, 192); assert.equal(s.callCounts.judgeCalls, 576); assert.equal(s.callCounts.tieBreakCalls, 0)
  assert.equal(s.humanCalibration.prepared, 24); assert.equal(s.humanCalibration.independentCompleted, false)
  // 类别读数
  assert.equal(s.accuracy.plain.byCategory.identity.k, 8); assert.equal(s.accuracy.plain.byCategory.self.k, 8); assert.equal(s.accuracy.plain.byCategory.promise.k, 6)
  assert.equal(s.accuracy.plain_top10.byCategory.promise.k, 7); assert.equal(s.accuracy.plain_top10.byCategory.update.k, 7)
  assert.equal(s.accuracy.factuse_top10.byCategory.update.k, 8); assert.equal(s.accuracy.factuse_top10.byCategory.promise.k, 8); assert.equal(s.accuracy.factuse_top10.byCategory.temporal.k, 6)
  assert.equal(s.accuracy.factuse_top10.byCategory.abs.k, 8)
  // 失败原因
  const f = s.failures
  assert.equal(f.plain.answerable.B_old_promise_multihop, 3); assert.equal(f.plain.answerable.E1_over_abstain, 1); assert.equal(f.plain.abs.ABS_correct_abstain, 8)
  assert.equal(f.factuse_top10.answerable.B_old_promise_multihop, 2); assert.equal(f.factuse_top10.answerable.E1_over_abstain || 0, 0)
})

test('H43 人工/数据边界：24 盲包无臂；未读人工标签；H20/H26 未动；调用/解析计数', { skip: !HAVE && 'zh-v1 结果不在' }, () => {
  const hp = readJsonl(join(ZH, 'results', 'human_blind_packets.jsonl'))
  assert.equal(hp.length, 24)
  for (const h of hp) assert.deepEqual(Object.keys(h).sort(), ['answer', 'gold', 'human_id', 'question'])
  const hmap = readJson(join(ZH, 'results', 'human_blind_map.json')); assert.equal(Object.keys(hmap).length, 24)
  const s = readJson(join(ZH, 'results', 'summary.json'))
  assert.equal(s.humanCalibration.independentCompleted, false); assert.match(s.humanCalibration.note, /未回收|未读/)
  assert.deepEqual(s.parseErrors, { A: 0, B: 0, C: 0, D: 0 })
  const rm = readJson(join(ZH, 'results', 'reader_manifest.json'))
  assert.equal(rm.outputs.answers.n, 192); assert.equal(rm.outputs.answers.errors, 0)
  assert.equal(rm.usageTotal.input_tokens, 484082); assert.equal(rm.usageTotal.output_tokens, 15280)
  for (const a of ['plain', 'plain_top10', 'factuse', 'factuse_top10']) assert.equal(readJsonl(join(ZH, 'results', 'answers.jsonl')).filter((x) => x.arm === a).length, 48)
  const jp = readJsonl(join(ZH, 'results', 'judge_packets.jsonl')); assert.equal(jp.length, 192); for (const p of jp) assert.deepEqual(Object.keys(p).sort(), ['answer', 'gold', 'judge_id', 'question'])
  // H20/H26/H24 未覆盖
  assert.equal(readJson(join(REPO, 'experiments', 'answer-eval', 'llm-v2', 'results', 'summary.json')).sample.n, 400)
  assert.equal(readJson(join(REPO, 'experiments', 'answer-eval', 'results', 'pilot-40', 'summary.json')).run.llmReaderRun, false)
  assert.equal(readJson(join(REPO, 'experiments', 'answer-eval', 'zh-v1', 'data', 'manifest.json')).counts.total, 48)
  // 测试源码自身不读人工 filled 文件
  const self = readFileSync(fileURLToPath(import.meta.url), 'utf8'); assert.doesNotMatch(self, /human_calibration_filled\.csv/)
})
