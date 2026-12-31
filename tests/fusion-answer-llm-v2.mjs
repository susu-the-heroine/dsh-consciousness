#!/usr/bin/env node
/**
 * tests/fusion-answer-llm-v2.mjs — H26 答案级 v2：prompt/盲法/det v1.1/判官一致/ablation/top10/扩样/人工盲包测试
 *
 * 口径：experiments/answer-eval/llm-v2/PROTOCOL.md；报告：docs/答案级评测-LLM-reader-v2-20261229.md
 * 进 guard：按 fusion-*.mjs 自动发现；不联网/不调 LLM/不写 live；只读已落盘结果 + 纯函数；结果缺失自动 skip。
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
const V2 = join(REPO, 'experiments', 'answer-eval', 'llm-v2')
const RES = join(V2, 'results')
const EXP = join(V2, 'expansion')
const H20 = join(REPO, 'experiments', 'answer-eval', 'results', 'pilot-40')
const H24 = join(REPO, 'experiments', 'answer-eval', 'llm', 'results')
const HAVE_PILOT = existsSync(join(RES, 'summary.json'))
const HAVE_EXP = existsSync(join(EXP, 'summary.json'))
const sha = (s) => createHash('sha256').update(s).digest('hex')
const shaFile = (p) => createHash('sha256').update(readFileSync(p)).digest('hex')
const readJsonl = (p) => readFileSync(p, 'utf8').trim().split(/\r?\n/).map((l) => JSON.parse(l))
const PROMPT_SHA = {
  plain: 'a8beceb4bfa3a75fafc86f072727e0c4904cf792dcc41285fe2b77325f551bb6',
  format: '3e54c5367f8e566df45cd9058b71474efa45c6468605290e44f4b87efe901610',
  content: '0b675f03f93c63a97ee9352277b400295894ba70004db74405bcbd05e9551bcc',
  full: 'cb9cb6f2e27a0ea5621a04ddb46d225de4742b05ff8f8834f21befd17b0f9ecf',
  judgeA: 'fb44f6601cba9cf73f68e761761953eb707ab7d856d0a9e3298ac9b2c3f7d5a3',
  judgeB: 'df92f879402517966ab4c8838ade81fc6c0fecf8caa4b8f94afb6445d486f4c8',
  judgeC: '1c83fc3093cbf4f5c094c9556c6ed3254db16e43708903eda89167bac8a11ff0',
}
const promptFile = (k) => join(V2, 'prompts', `${k}.system.txt`)

const det = await import('../experiments/answer-eval/llm-v2/lib/det-v11.mjs')
const clean = await import('../experiments/answer-eval/llm-v2/lib/clean.mjs')
const parse = await import('../experiments/answer-eval/llm-v2/lib/parse.mjs')
const fmt = await import('../experiments/answer-eval/llm/lib/format.mjs')

/* ------------------------------ 1. prompts / 防泄漏 ------------------------------ */
test('H26 prompt：哈希锁定；reader 4 prompt 无臂名/gold/题面实体；judge 3 prompt 独立且含 v2 口径', () => {
  for (const [k, h] of Object.entries(PROMPT_SHA)) assert.equal(sha(readFileSync(promptFile(k), 'utf8')), h, `${k} prompt 被改；需版本化并重跑`)
  const readers = ['plain', 'format', 'content', 'full']
  for (const k of readers) {
    const t = readFileSync(promptFile(k), 'utf8')
    assert.doesNotMatch(t, /\b(?:plain|format|content|full|factuse|clean)\b/i, `${k} 含臂名`)
    assert.doesNotMatch(t, /\bgold\b|标准答案|packet_id|answerable|qtype|reader_id/i, `${k} 含禁止字样`)
    for (const bad of ['Under Armour', 'Starbucks', 'Melanie', 'Jolene', 'Deborah', 'James', 'P10', 'P14', 'P17', 'P22', 'P32', 'P36']) assert.ok(!t.includes(bad), `${k} 含题面实体/题号 ${bad}`)
    assert.match(t, /英文/)
  }
  const full = readFileSync(promptFile('full'), 'utf8'), content = readFileSync(promptFile('content'), 'utf8'), format = readFileSync(promptFile('format'), 'utf8')
  assert.match(full, /结论：/); assert.match(full, /方案：/); assert.match(full, /依据：/); assert.match(full, /不确定：/); assert.match(full, /旧值\/冲突：/)
  assert.match(full, /顺序/); assert.match(full, /算术/); assert.match(full, /推断/); assert.match(full, /旧值/); assert.match(full, /多金标/)
  assert.match(content, /顺序/); assert.match(content, /算术/); assert.match(content, /推断/); assert.match(content, /旧值/); assert.match(content, /多金标/); assert.match(content, /英文/)
  assert.doesNotMatch(content, /结论：|方案：|依据：/, 'content-only 不应带固定格式标签')
  assert.match(format, /结论：/); assert.match(format, /方案：/); assert.doesNotMatch(format, /旧值.*过时|两说并存|顺序|跨会话聚合/, 'format-only 不应含内容规则')
  for (const k of ['judgeA', 'judgeB', 'judgeC']) {
    const t = readFileSync(promptFile(k), 'utf8')
    assert.doesNotMatch(t, /\b(?:plain|factuse|content|full|clean)\b/i)
    assert.doesNotMatch(t, /reader_id|packet_id|answer_key|\barm\b/i)
    assert.match(t, /gold_type/)
    assert.match(t, /preference/)
    assert.match(t, /abstain/)
    assert.match(t, /unsupported/)
    assert.match(t, /旧值|最新值/)
  }
  assert.notEqual(PROMPT_SHA.judgeA, PROMPT_SHA.judgeB); assert.notEqual(PROMPT_SHA.judgeB, PROMPT_SHA.judgeC); assert.notEqual(PROMPT_SHA.judgeA, PROMPT_SHA.judgeC)
})

test('clean：去标题 [lme|locomo] 与 _abs；正文/日期/card_id/题面不动', () => {
  const raw = '[问题] Q?\n[记忆] 记忆 1｜#29｜[lme 0862e8bf_abs s ultrachat_404562] 2023-05-26 21:46｜日期：2023-05-26 21:46｜标签：摘要·未绑原话\n[session answer_c6fd8ebd_abs | 2023-05-24] user: my cat is Luna'
  const c = clean.cleanUserPrompt(raw)
  assert.doesNotMatch(c, /_abs|\[lme|\[locomo|\blme\b|\blocomo\b/)
  assert.match(c, /\[session 0862e8bf s ultrachat_404562\]/)
  assert.match(c, /my cat is Luna/)
  assert.match(c, /2023-05-26 21:46/)
  assert.match(c, /#29/)
  assert.equal(clean.cleanUserPrompt('no tags here'), 'no tags here')
})

/* ------------------------------ 2. det v1.1 / parse ------------------------------ */
test('det v1.1：旧值最新/P10、比较题/P22、多事件/P40、偏好/P17、yes-no/P36、ABS 拒答', () => {
  const P10 = det.judgeAnswerV11({ question: 'How many stars do I need to reach the gold level on my Starbucks Rewards app?', answer: "结论：The latest stated figure is 120 stars.\n依据：记忆 3。\n不确定：有；旧值/冲突：有。", gold: '120', answerable: true })
  assert.equal(P10.verdict, 'correct')
  const P10bad = det.judgeAnswerV11({ question: 'How many stars do I need to reach the gold level on my Starbucks Rewards app?', answer: 'You need 125 stars to reach Gold level.', gold: '120', answerable: true })
  assert.equal(P10bad.verdict, 'incorrect')
  const P22ok = det.judgeAnswerV11({ question: "Which show did I start watching first, 'The Crown' or 'Game of Thrones'?", answer: "结论：You started watching 'Game of Thrones' first.", gold: "'Game of Thrones'", answerable: true })
  assert.equal(P22ok.verdict, 'correct')
  const P22bad = det.judgeAnswerV11({ question: "Which show did I start watching first, 'The Crown' or 'Game of Thrones'?", answer: "结论：'The Crown' — you started it before 'Game of Thrones'.", gold: "'Game of Thrones'", answerable: true })
  assert.equal(P22bad.verdict, 'incorrect')
  const P40 = det.judgeAnswerV11({ question: 'How many times has Calvin had to deal with insurance paperwork?', answer: '结论：Calvin has dealt with insurance paperwork twice: once after a flood and once after a car accident.', gold: 'two times', answerable: true })
  assert.equal(P40.verdict, 'correct')
  const P40bad = det.judgeAnswerV11({ question: 'How many times has Calvin had to deal with insurance paperwork?', answer: 'Calvin has dealt with insurance paperwork once.', gold: 'two times', answerable: true })
  assert.equal(P40bad.verdict, 'incorrect')
  const P17 = det.judgeAnswerV11({ question: "I'm planning my meal prep next week, any suggestions for new recipes?", answer: '结论：Try lentil bolognese over quinoa with roasted vegetables, roasted sweet potatoes and granola.', gold: 'The user would prefer responses that suggest healthy meal prep recipes, especially those that incorporate quinoa and roasted vegetables, and offer variations in protein sources.', answerable: true })
  assert.equal(P17.verdict, 'correct')
  const P36 = det.judgeAnswerV11({ question: 'Does James live in Connecticut?', answer: 'No — the memories do not say James lives in Connecticut.', gold: 'Likely yes', answerable: true })
  assert.equal(P36.verdict, 'incorrect')
  const P14 = det.judgeAnswerV11({ question: 'What time did I reach the clinic on Monday?', answer: 'The memories do not state what time you reached the clinic on Monday.', gold: '9:00 AM', answerable: true })
  assert.equal(P14.verdict, 'abstain')
  const abs = det.judgeAnswerV11({ question: 'What is the name of my hamster?', answer: '结论：The memory does not mention a hamster; only a cat named Luna.', gold: 'You did not mention this information.', answerable: false })
  assert.equal(abs.verdict, 'correct')
  const absBad = det.judgeAnswerV11({ question: 'What is the name of my hamster?', answer: '结论：Its name is Max.', gold: 'You did not mention this information.', answerable: false })
  assert.equal(absBad.verdict, 'incorrect')
})

test('det v1.1：派生日期/短内容词 rescue（P25/P26/P31/P33 型）；P29 缺 three 不 rescue', () => {
  const d1 = det.judgeAnswerV11({ question: 'When did Melanie make a plate in pottery class?', answer: 'She made it the day before August 25, 2023 — so on August 24, 2023.', gold: '24 August 2023', answerable: true })
  assert.equal(d1.verdict, 'correct')
  const d2 = det.judgeAnswerV11({ question: 'What did John celebrate at a restaurant with teammates?', answer: 'John celebrated a tough basketball win.', gold: 'a tough win', answerable: true })
  assert.equal(d2.verdict, 'correct')
  const d3 = det.judgeAnswerV11({ question: 'What did I do with my girlfriend?', answer: 'You went camping with his girlfriend and Toby.', gold: 'camping with girlfriend', answerable: true })
  assert.equal(d3.verdict, 'correct')
  const d4 = det.judgeAnswerV11({ question: 'What pets does Nate have?', answer: 'Nate has turtles and a dog named Max.', gold: 'A dog and threeturtles.', answerable: true })
  assert.equal(d4.verdict, 'incorrect')
})

test('parseJudgeJSONV2：gold_type + 代码块容错；缺 gold_type 返回 null；非法 verdict 抛错', () => {
  const raw = '```json\n{"gold_type":"preference","verdict":"correct","refusal":false,"unsupported":false,"conflict_or_old":false,"format":{"headline_conclusion":true,"colon_plan":false,"ending_stamp":true,"uncertainty_stated":false},"reason":"ok"}\n```'
  const p = parse.parseJudgeJSONV2(raw)
  assert.equal(p.gold_type, 'preference'); assert.equal(p.verdict, 'correct'); assert.equal(p.format.ending_stamp, true)
  const p2 = parse.parseJudgeJSONV2('{"verdict":"abstain","refusal":true,"unsupported":false,"conflict_or_old":false,"format":{},"reason":"x"}')
  assert.equal(p2.gold_type, null); assert.equal(p2.verdict, 'abstain')
  assert.throws(() => parse.parseJudgeJSONV2('{"verdict":"partial"}'), /verdict 非法/)
})

/* ------------------------------ 3. Pilot 落盘 ------------------------------ */
test('Pilot 落盘：400 answers/盲包/三判；10 臂；无臂/无 packet_id 进 judge 包', { skip: !HAVE_PILOT && 'H26 pilot 结果不在' }, () => {
  const s = JSON.parse(readFileSync(join(RES, 'summary.json'), 'utf8'))
  assert.equal(s.sample.n, 400); assert.equal(s.sample.answerable, 310); assert.equal(s.sample.unanswerable, 90); assert.equal(s.sample.arms.length, 10)
  const answers = readJsonl(join(RES, 'answers.jsonl')); assert.equal(answers.length, 400); assert.equal(answers.filter((a) => a.error).length, 0); assert.equal(answers.filter((a) => a.stop_reason === 'max_tokens').length, 0)
  for (const a of answers) { assert.equal(a.model, 'deepseek-flash'); assert.equal(a.temperature, 0); assert.equal(a.max_tokens, 1024); assert.equal(a.thinking, 'disabled'); assert.equal(a.prompt_sha256, PROMPT_SHA[a.prompt_arm]); }
  const jp = readJsonl(join(RES, 'judge_packets.jsonl')); assert.equal(jp.length, 400)
  for (const p of jp) { assert.deepEqual(Object.keys(p).sort(), ['answer', 'gold', 'judge_id', 'question']); assert.ok(!('arm' in p) && !('packet_id' in p) && !('clean' in p) && !('level' in p)) }
  const map = JSON.parse(readFileSync(join(RES, 'judge_map.json'), 'utf8')); assert.equal(Object.keys(map).length, 400)
  const judgments = readJsonl(join(RES, 'judgments.jsonl')); assert.equal(judgments.length, 400)
  for (const j of judgments) { assert.ok(j.llm.A && j.llm.B && j.llm.C); for (const k of ['A', 'B', 'C']) assert.ok(['correct', 'incorrect', 'abstain'].includes(j.llm[k].verdict)); assert.ok(['correct', 'incorrect', 'abstain'].includes(j.detV1.verdict)); assert.ok(['correct', 'incorrect', 'abstain'].includes(j.detV11.verdict)); assert.ok(j.failureClass); }
  // clean 臂 user 已去标识
  const rp = readJsonl(join(RES, 'reader_packets.jsonl')); assert.equal(rp.length, 400)
  for (const p of rp.filter((x) => x.clean)) assert.doesNotMatch(p.user, /_abs\b|\[lme|\[locomo|\blme\b|\blocomo\b/i)
  assert.ok(rp.some((x) => !x.clean && /_abs\b/.test(x.user)), '原始 packets 应保留 _abs（对照）')
  const rm = JSON.parse(readFileSync(join(RES, 'reader_manifest.json'), 'utf8')); assert.equal(rm.outputs.answers.n, 400); assert.equal(rm.outputs.answers.errors, 0); assert.equal(rm.outputs.answers.sha256, shaFile(join(RES, 'answers.jsonl')))
  assert.deepEqual(rm.prompts, { plain: PROMPT_SHA.plain, format: PROMPT_SHA.format, content: PROMPT_SHA.content, full: PROMPT_SHA.full })
})

test('Pilot 主数字/ablation/clean/top10/A5/ABS 与预注册结果一致', { skip: !HAVE_PILOT && 'H26 pilot 结果不在' }, () => {
  const s = JSON.parse(readFileSync(join(RES, 'summary.json'), 'utf8'))
  const k = (arm) => s.accuracy[arm].llmFinal.answerable.correct.k
  assert.equal(k('plain'), 18); assert.equal(k('format'), 19); assert.equal(k('content'), 20); assert.equal(k('full'), 22); assert.equal(k('plain_top10'), 20); assert.equal(k('full_top10'), 24); assert.equal(k('plain_clean'), 18); assert.equal(k('format_clean'), 19); assert.equal(k('content_clean'), 19); assert.equal(k('full_clean'), 22)
  assert.equal(s.accuracy.plain.llmFinal.answerable.correct.pct, 58.1)
  assert.equal(s.accuracy.full.llmFinal.answerable.correct.pct, 71)
  assert.equal(s.accuracy.full_top10.llmFinal.answerable.correct.pct, 77.4)
  // 配对
  const p = (name) => s.pairings[name].answerable
  assert.deepEqual({ w: p('full_vs_plain').wins, l: p('full_vs_plain').losses, t: p('full_vs_plain').ties }, { w: 4, l: 0, t: 27 })
  assert.equal(p('full_vs_plain').delta, 0.129)
  assert.deepEqual({ w: p('full_top10_vs_plain').wins, l: p('full_top10_vs_plain').losses, t: p('full_top10_vs_plain').ties }, { w: 6, l: 0, t: 25 })
  assert.equal(p('full_top10_vs_plain').mcnemarExactP, 0.0313)
  assert.deepEqual({ w: p('full_top10_vs_full').wins, l: p('full_top10_vs_full').losses, t: p('full_top10_vs_full').ties }, { w: 2, l: 0, t: 29 })
  assert.deepEqual({ w: p('content_vs_plain').wins, l: p('content_vs_plain').losses, t: p('content_vs_plain').ties }, { w: 4, l: 2, t: 25 })
  assert.deepEqual({ w: p('format_vs_plain').wins, l: p('format_vs_plain').losses, t: p('format_vs_plain').ties }, { w: 1, l: 0, t: 30 })
  assert.deepEqual({ w: p('full_clean_vs_plain_clean').wins, l: p('full_clean_vs_plain_clean').losses, t: p('full_clean_vs_plain_clean').ties }, { w: 4, l: 0, t: 27 })
  // ABS：pilot 9 题；clean 方向混合
  const absK = (arm) => s.accuracy[arm].llmFinal.unanswerable.correct.k
  assert.equal(absK('plain'), 8); assert.equal(absK('format'), 9); assert.equal(absK('content'), 8); assert.equal(absK('full'), 9); assert.equal(absK('full_top10'), 9); assert.equal(absK('plain_clean'), 9); assert.equal(absK('full_clean'), 8); assert.equal(absK('content_clean'), 7)
  // 失败分类
  assert.deepEqual(s.failures.full.answerable.counts, { A_retrieval_miss: 4, B_gold_answer_absent: 4, E1_over_abstain: 1, none: 22 })
  assert.deepEqual(s.failures.plain.answerable.counts, { A_retrieval_miss: 5, B_gold_answer_absent: 5, C_wrong_fact_or_time: 1, E1_over_abstain: 2, none: 18 })
  assert.deepEqual(s.failures.full_top10.answerable.counts, { A_retrieval_miss: 2, B_gold_answer_absent: 4, E1_over_abstain: 1, none: 24 })
  // 格式
  assert.equal(s.formats.full.deterministic.head.k, 40); assert.equal(s.formats.full.deterministic.stampStrict.pct, 95); assert.equal(s.formats.full.deterministic.planCompliantAmongAnswered.k, 2)
  assert.equal(s.formats.full_top10.deterministic.stampStrict.pct, 97.5); assert.equal(s.formats.format.deterministic.stampStrict.pct, 85); assert.equal(s.formats.full_clean.deterministic.stampStrict.pct, 92.5)
  assert.equal(s.formats.plain.deterministic.head.k, 0); assert.equal(s.formats.content.deterministic.head.k, 0)
  // top10 / A5
  assert.deepEqual(s.a5Summary.rescuedByTop10, ['P21']); assert.deepEqual(s.a5Summary.plainTop10Rescued, ['P21', 'P39'])
  // P39 无 gold 会话 caveat
  assert.deepEqual(s.correctBreakdowns.full.correctWithoutGoldSession, ['P39']); assert.deepEqual(s.correctBreakdowns.full_top10.correctWithoutGoldSession, [])
  assert.deepEqual(s.correctBreakdowns.plain.correctWithoutGoldSession, [])
  // 采样/调用/人工
  assert.equal(s.callCounts.pilotReaderCalls, 400); assert.equal(s.callCounts.pilotLlmJudgeCalls, 1200); assert.equal(s.callCounts.pilotTieBreakCalls, 0)
  assert.equal(s.humanCalibration.prepared, true); assert.equal(s.humanCalibration.n, 40); assert.equal(s.humanCalibration.independentCompleted, false)
  assert.equal(s.assertions.n40.includes('n=40'), true)
})

test('Pilot 判官 v2 一致率/det v1.1：A/B 98.3% κ=.961；det v1.1 89.8% κ=.768（v1 51%）', { skip: !HAVE_PILOT && 'H26 pilot 结果不在' }, () => {
  const s = JSON.parse(readFileSync(join(RES, 'summary.json'), 'utf8'))
  assert.equal(s.agreement.A_B.verdict3.agree, 393); assert.equal(s.agreement.A_B.verdict3.kappa, 0.961); assert.equal(s.agreement.A_B.correctBinary.agreement, 0.995)
  assert.equal(s.agreement.A_C.verdict3.agree, 397); assert.equal(s.agreement.B_C.verdict3.agree, 396); assert.equal(s.agreement.all3.sameVerdict.k, 393); assert.equal(s.agreement.all3.anyDisagree, 7)
  assert.equal(s.agreement.detV1_vs_LLM.correctBinary.agreement, 0.51); assert.equal(s.agreement.detV11_vs_LLM.correctBinary.agreement, 0.8975); assert.equal(s.agreement.detV11_vs_LLM.correctBinary.kappa, 0.7684)
  assert.ok(s.agreement.detV11_vs_LLM.correctBinary.agreement > s.agreement.detV1_vs_LLM.correctBinary.agreement + 0.3)
  assert.equal(s.agreement.goldTypeDistribution.preference, 10)
  assert.ok(s.disagreements.any3.length >= 5)
})

test('Pilot 人工盲包 40：无臂/无 packet_id；映射私有；未回填=未做独立人工', { skip: !HAVE_PILOT && 'H26 pilot 结果不在' }, () => {
  const hp = readJsonl(join(RES, 'human_calibration_packets.jsonl')); assert.equal(hp.length, 40)
  for (const p of hp) { assert.deepEqual(Object.keys(p).sort(), ['answer', 'case_id', 'gold', 'question']); assert.ok(!('arm' in p) && !('packet_id' in p) && !('level' in p) && !('clean' in p)) }
  const map = JSON.parse(readFileSync(join(RES, 'human_calibration_map.json'), 'utf8')); assert.equal(Object.keys(map).length, 40)
  assert.equal(new Set(hp.map((p) => p.case_id)).size, 40)
  assert.equal(hp.filter((p) => p.answer.length === 0).length, 0)
  const csv = readFileSync(join(RES, 'human_calibration_form.csv'), 'utf8').trim().split(/\r?\n/); assert.equal(csv.length, 41); assert.match(csv[0], /case_id,verdict,unsupported,reason/)
  const readme = readFileSync(join(RES, 'human_calibration_README.md'), 'utf8'); assert.match(readme, /未做独立人工|未回填/)
  const s = JSON.parse(readFileSync(join(RES, 'summary.json'), 'utf8')); assert.equal(s.humanCalibration.independentCompleted, false)
})

/* ------------------------------ 4. 扩样 150 落盘 ------------------------------ */
test('扩样 150：题集 hash/计数/clean/盲包；450 answers；3 臂；来源分列', { skip: !HAVE_EXP && 'H26 扩样结果不在' }, () => {
  const sub = JSON.parse(readFileSync(join(EXP, 'subset.json'), 'utf8'))
  assert.equal(sub.hash, '630763fe7c4f0fd8368b24bbc33c27e99fad11cdfedc5b5af1331f1d6aaad68f')
  assert.equal(sub.counts.total, 150); assert.equal(sub.counts.answerable, 100); assert.equal(sub.counts.unanswerable, 50)
  assert.deepEqual(sub.counts.bySource, { 'locomo-200-heldout': 50, 'lme-400-answerable-heldout': 50, 'lme-abs-29-heldout': 21, 'locomo-cat5-adversarial': 29 })
  const g = JSON.parse(readFileSync(join(EXP, 'gold.json'), 'utf8')); assert.equal(g.length, 150); assert.equal(g.filter((x) => x.answerable).length, 100); assert.equal(g.filter((x) => !x.answerable).length, 50)
  assert.equal(g.filter((x) => x.constructedRefusalGold).length, 29)
  const top5 = readJsonl(join(EXP, 'reader_packets_top5.jsonl')), top10 = readJsonl(join(EXP, 'reader_packets_top10.jsonl'))
  assert.equal(top5.length, 150); assert.equal(top10.length, 150)
  for (const p of [...top5, ...top10]) { assert.deepEqual(Object.keys(p).sort(), ['memories', 'packet_id', 'question', 'user']); assert.doesNotMatch(p.user, /_abs\b|\[lme|\[locomo|\blme\b|\blocomo\b/i) }
  const answers = readJsonl(join(EXP, 'answers.jsonl')); assert.equal(answers.length, 450); assert.equal(answers.filter((a) => a.error).length, 0)
  assert.deepEqual([...new Set(answers.map((a) => a.arm))].sort(), ['full', 'full_top10', 'plain'])
  const rm = JSON.parse(readFileSync(join(EXP, 'reader_manifest.json'), 'utf8')); assert.equal(rm.outputs.answers.n, 450); assert.equal(rm.outputs.answers.errors, 0); assert.equal(rm.expansionHash, sub.hash); assert.equal(rm.clean, true)
  const jp = readJsonl(join(EXP, 'judge_packets.jsonl')); assert.equal(jp.length, 450)
  for (const p of jp) assert.deepEqual(Object.keys(p).sort(), ['answer', 'gold', 'judge_id', 'question'])
  assert.equal(Object.keys(JSON.parse(readFileSync(join(EXP, 'judge_map.json'), 'utf8'))).length, 450)
  const s = JSON.parse(readFileSync(join(EXP, 'summary.json'), 'utf8'))
  assert.equal(s.sample.n, 450); assert.equal(s.sample.answerable, 300); assert.equal(s.sample.unanswerable, 150)
  assert.equal(s.callCounts.expansionReaderCalls, 450); assert.equal(s.callCounts.expansionLlmJudgeCalls, 1350); assert.equal(s.callCounts.expansionTieBreakCalls, 0)
  assert.equal(s.humanCalibration.independentCompleted, false); assert.equal(s.humanCalibration.prepared, false)
  assert.equal(s.assertions.expansion, true)
})

test('扩样主数字：plain 63/full 65/full_top10 73；top10 显著；ABS split；judge/det', { skip: !HAVE_EXP && 'H26 扩样结果不在' }, () => {
  const s = JSON.parse(readFileSync(join(EXP, 'summary.json'), 'utf8'))
  const k = (a) => s.accuracy[a].llmFinal.answerable.correct.k
  assert.equal(k('plain'), 63); assert.equal(k('full'), 65); assert.equal(k('full_top10'), 73)
  assert.equal(s.accuracy.plain.llmFinal.answerable.correct.pct, 63); assert.equal(s.accuracy.full.llmFinal.answerable.correct.pct, 65); assert.equal(s.accuracy.full_top10.llmFinal.answerable.correct.pct, 73)
  const p = (n) => s.pairings[n].answerable
  assert.deepEqual({ w: p('full_vs_plain').wins, l: p('full_vs_plain').losses, t: p('full_vs_plain').ties }, { w: 4, l: 2, t: 94 })
  assert.equal(p('full_vs_plain').delta, 0.02); assert.equal(p('full_vs_plain').mcnemarExactP, 0.6875)
  assert.deepEqual({ w: p('full_top10_vs_plain').wins, l: p('full_top10_vs_plain').losses, t: p('full_top10_vs_plain').ties }, { w: 12, l: 2, t: 86 })
  assert.equal(p('full_top10_vs_plain').delta, 0.1); assert.equal(p('full_top10_vs_plain').mcnemarExactP, 0.0129)
  assert.deepEqual({ w: p('full_top10_vs_full').wins, l: p('full_top10_vs_full').losses, t: p('full_top10_vs_full').ties }, { w: 10, l: 2, t: 88 })
  assert.equal(p('full_top10_vs_full').mcnemarExactP, 0.0386)
  const absK = (a) => s.accuracy[a].llmFinal.unanswerable.correct.k
  assert.equal(absK('plain'), 29); assert.equal(absK('full'), 26); assert.equal(absK('full_top10'), 27)
  assert.deepEqual(s.pairings.full_vs_plain.unanswerable, { n: 50, wins: 5, losses: 8, ties: 37, delta: -0.06, ci95: [-0.2, 0.08], mcnemarExactP: 0.5811 })
  assert.equal(s.hit.hit5Any.k, 89); assert.equal(s.hit.hit10Any.k, 93)
  assert.equal(s.failures.full.answerable.counts.A_retrieval_miss, 10); assert.equal(s.failures.full_top10.answerable.counts.A_retrieval_miss, 5); assert.equal(s.failures.plain.answerable.counts.B_gold_answer_absent, 20)
  assert.equal(s.formats.full.deterministic.head.pct, 100); assert.equal(s.formats.full.deterministic.stampStrict.pct, 88); assert.equal(s.formats.full_top10.deterministic.stampStrict.pct, 94)
  assert.equal(s.agreement.A_B.verdict3.kappa, 0.9602); assert.equal(s.agreement.all3.sameVerdict.pct, 95.6); assert.equal(s.agreement.all3.anyDisagree, 20)
  assert.equal(s.agreement.detV1_vs_LLM.correctBinary.agreement, 0.5667); assert.equal(s.agreement.detV11_vs_LLM.correctBinary.agreement, 0.8422)
  assert.ok(s.agreement.detV11_vs_LLM.correctBinary.agreement > s.agreement.detV1_vs_LLM.correctBinary.agreement + 0.2)
  assert.ok(s.disagreements.any3.length >= 5)
})

/* ------------------------------ 5. manifest / 文档 / 未改 ------------------------------ */
test('manifest/哈希/安全：pilot+扩样输入输出哈希；无 token；H20/H24 未被覆盖；报告/PROTOCOL 存在', { skip: !(HAVE_PILOT && HAVE_EXP) && 'H26 结果不在' }, () => {
  const pm = JSON.parse(readFileSync(join(RES, 'manifest.json'), 'utf8'))
  assert.equal(pm.callCounts.pilotReaderCalls, 400); assert.equal(pm.callCounts.pilotLlmJudgeCalls, 1200); assert.equal(pm.callCounts.pilotTieBreakCalls, 0)
  assert.deepEqual(pm.parseErrors, { A: 0, B: 0, C: 0, D: 0 })
  assert.equal(pm.prompts.judge.judgeA, PROMPT_SHA.judgeA); assert.equal(pm.prompts.judge.judgeB, PROMPT_SHA.judgeB); assert.equal(pm.prompts.judge.judgeC, PROMPT_SHA.judgeC)
  assert.equal(pm.prompts.reader.plain, PROMPT_SHA.plain); assert.equal(pm.prompts.reader.full, PROMPT_SHA.full)
  for (const f of ['answers.jsonl', 'reader_packets.jsonl', 'judge_packets.jsonl', 'judgments.jsonl', 'summary.json', 'run.log', 'human_calibration_packets.jsonl']) assert.equal(pm.outputs[f].sha256, shaFile(join(RES, f)), `${f} hash 不符`)
  const em = JSON.parse(readFileSync(join(EXP, 'manifest.json'), 'utf8'))
  assert.equal(em.inputs.expansionHash, '630763fe7c4f0fd8368b24bbc33c27e99fad11cdfedc5b5af1331f1d6aaad68f')
  assert.equal(em.callCounts.expansionReaderCalls, 450); assert.equal(em.callCounts.expansionLlmJudgeCalls, 1350); assert.equal(em.callCounts.expansionTieBreakCalls, 0)
  for (const f of ['answers.jsonl', 'judge_packets.jsonl', 'judgments.jsonl', 'summary.json', 'run.log']) assert.equal(em.outputs[f].sha256, shaFile(join(EXP, f)), `exp ${f} hash 不符`)
  for (const f of ['answers.jsonl', 'judgments.jsonl', 'judge_packets.jsonl']) {
    for (const dir of [RES, EXP]) { const t = readFileSync(join(dir, f), 'utf8'); assert.doesNotMatch(t, /x-dsh-auth-token|sk-[A-Za-z0-9]{16,}|Bearer\s+[A-Za-z0-9._-]{16,}|"token"\s*:/) }
  }
  // H20 / H24 未被覆盖
  const h20s = JSON.parse(readFileSync(join(H20, 'summary.json'), 'utf8')); assert.equal(h20s.run.llmReaderRun, false); assert.equal(h20s.run.llmJudgeRun, false); assert.equal(h20s.arms['top5-r1'].answerable.correct.k, 7)
  const h24s = JSON.parse(readFileSync(join(H24, 'summary.json'), 'utf8')); assert.equal(h24s.sample.n, 80)
  const h24m = JSON.parse(readFileSync(join(H24, 'manifest.json'), 'utf8')); assert.equal(h24m.judgePasses.n, 3)
  assert.equal(JSON.parse(readFileSync(join(H20, 'subset.json'), 'utf8')).hash, '89c374acceefcd0e965765bfe7adc7a58eb0d01071bdf91d998a45e09acce7c2')
  // 文档/协议
  for (const f of [join(V2, 'PROTOCOL.md'), join(REPO, 'docs', '答案级评测-LLM-reader-v2-20261229.md')]) assert.ok(existsSync(f), f)
  const protocol = readFileSync(join(V2, 'PROTOCOL.md'), 'utf8')
  for (const h of [PROMPT_SHA.plain, PROMPT_SHA.format, PROMPT_SHA.content, PROMPT_SHA.full, PROMPT_SHA.judgeA, PROMPT_SHA.judgeB, PROMPT_SHA.judgeC, '630763fe7c4f0fd8368b24bbc33c27e99fad11cdfedc5b5af1331f1d6aaad68f']) assert.ok(protocol.includes(h), `PROTOCOL 缺 ${h.slice(0, 8)}`)
  const doc = readFileSync(join(REPO, 'docs', '答案级评测-LLM-reader-v2-20261229.md'), 'utf8')
  assert.match(doc, /task-216|H26/); assert.match(doc, /58\.1|71\.0|63%|65%|73%/); assert.match(doc, /独立人工/); assert.match(doc, /200\+100/); assert.match(doc, /3,400|3400/)
})
