#!/usr/bin/env node
/**
 * tests/fusion-answer-llm.mjs — H24 答案级 LLM reader/judge 试点：协议/盲法/判分/一致性/稳定性测试
 *
 * 口径：experiments/answer-eval/llm/PROTOCOL.md；报告：docs/答案级评测-LLM-reader-20261229.md
 * 进 guard：按 `fusion-*.mjs` 自动发现；不调 LLM、不联网、不写 live；只读已落盘结果 + 纯函数/合成小例。
 * 结果缺失自动 skip（数据不随包时也能跑 guard）。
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
const H20 = join(REPO, 'experiments', 'answer-eval', 'results', 'pilot-40')
const LLM = join(REPO, 'experiments', 'answer-eval', 'llm')
const RES = join(LLM, 'results')
const HAVE_LLM = existsSync(join(RES, 'summary.json'))
const HAVE_STABILITY = existsSync(join(RES, 'stability.json'))
const HAVE_H20 = existsSync(join(H20, 'summary.json'))

const fmt = await import('../experiments/answer-eval/llm/lib/format.mjs')
const stats = await import('../experiments/answer-eval/llm/lib/stats.mjs')
const safety = await import('../experiments/answer-eval/lib/safety.mjs')

const sha = (s) => createHash('sha256').update(s).digest('hex')
const shaFile = (p) => createHash('sha256').update(readFileSync(p)).digest('hex')
const readJsonl = (p) => readFileSync(p, 'utf8').trim().split(/\r?\n/).map((l) => JSON.parse(l))
const PROMPT_SHA = {
  plain: 'a8beceb4bfa3a75fafc86f072727e0c4904cf792dcc41285fe2b77325f551bb6',
  factuse: 'a4a9f932e909fa1ac6de8573506a1b493a11a241840623381377c643c9cd528e',
  judgeA: 'dc9d427228c2d544fa189ed3822ac35104124041a4a2be25214aa6eee4978da6',
  judgeB: '698823cc906c7a5b6df3c77a6359024ab5fe17e5dd010b6b8dd3c080d9d7eb6e',
}
const PROMPT_FILES = {
  plain: join(LLM, 'prompts', 'plain.system.txt'),
  factuse: join(LLM, 'prompts', 'factuse.system.txt'),
  judgeA: join(LLM, 'prompts', 'judgeA.system.txt'),
  judgeB: join(LLM, 'prompts', 'judgeB.system.txt'),
}

/* ------------------------------ 1. 固定 prompt / 防泄漏 ------------------------------ */
test('H24 prompt：哈希锁定；臂名/gold 不进 reader prompt；judge prompt 不含臂名/reader 身份', () => {
  for (const [k, p] of Object.entries(PROMPT_FILES)) {
    const t = readFileSync(p, 'utf8')
    assert.equal(sha(t), PROMPT_SHA[k], `${k} prompt 被改（需版本化并重跑）`)
  }
  const plain = readFileSync(PROMPT_FILES.plain, 'utf8')
  const factuse = readFileSync(PROMPT_FILES.factuse, 'utf8')
  for (const t of [plain, factuse]) {
    assert.doesNotMatch(t, /\b(?:plain|factuse)\b/i, 'reader prompt 不得含臂名')
    assert.doesNotMatch(t, /\bgold\b|标准答案/i, 'reader prompt 不得含 gold')
    assert.doesNotMatch(t, /packet_id|reader_id|answerable|qtype/i, 'reader prompt 不得含判分/条件字段')
  }
  assert.match(plain, /未提及/)
  assert.match(plain, /英文/)
  assert.match(factuse, /结论：/)
  assert.match(factuse, /方案：/)
  assert.match(factuse, /依据：/)
  assert.match(factuse, /不确定：/)
  assert.match(factuse, /旧值\/冲突：/)
  assert.match(factuse, /多金标|多值/)
  assert.match(factuse, /相对日期/)
  for (const k of ['judgeA', 'judgeB']) {
    const t = readFileSync(PROMPT_FILES[k], 'utf8')
    assert.doesNotMatch(t, /\b(?:plain|factuse)\b/i)
    assert.doesNotMatch(t, /packet_id|reader_id|\barm\b|reader/i)
    assert.match(t, /verdict/)
    assert.match(t, /unsupported/)
    assert.match(t, /偏好类 gold/)
    assert.match(t, /abstain/)
  }
})

/* ------------------------------ 2. 格式/claim/citation 纯函数 ------------------------------ */
test('format: factuse 严格格式（首行结论 + 末行三章）识别；拆行/缺章不算严格合规', () => {
  const good = "结论：You need 120 stars.\n依据：记忆 3（2023-07-30）；不确定：有，均为用户自述；旧值/冲突：有，旧值 300/400/125。"
  const g = fmt.checkFactuseFormat(good)
  assert.equal(g.head, true)
  assert.equal(g.stampStrict, true)
  assert.equal(g.headPlusStamp, true)
  const split = "结论：You need 120 stars.\n依据：记忆 3。\n不确定：无。\n旧值/冲突：无。"
  assert.equal(fmt.checkFactuseFormat(split).stampStrict, false, '拆成三行不满足「最后一行三章」')
  const plain = 'You need 120 stars.'
  assert.equal(fmt.checkFactuseFormat(plain).head, false)
  assert.equal(fmt.checkFactuseFormat(plain).stampStrict, false)
})

test('format: needsPlan（P17 suggestions / P30 could do 为方案题）', () => {
  assert.equal(fmt.needsPlan("I'm planning my meal prep next week, any suggestions for new recipes?"), true)
  assert.equal(fmt.needsPlan('What could John do after his basketball career?'), true)
  assert.equal(fmt.needsPlan('How many stars do I need to reach the gold level on my Starbucks Rewards app?'), false)
  assert.equal(fmt.needsPlan('What did I bake for my uncle\'s birthday party?'), false)
})

test('format: extractClaim 去掉 factuse 盖章/方案外的依据；plain 保留全文', () => {
  const f = "结论：You need 120 stars.\n依据：记忆 3；不确定：有；旧值/冲突：有。"
  const c = fmt.extractClaim(f)
  assert.match(c, /You need 120 stars/)
  assert.doesNotMatch(c, /依据|记忆 3/)
  const p = 'You need 125 stars.'
  assert.equal(fmt.extractClaim(p), p)
})

const MEM = (rank, key, text) => ({ rank, session_key: key, title: `[locomo test s${rank}]`, date: '2023-07-30 00:00', label: '摘要·未绑原话', text })

test('format: citation 解析记忆编号/session key；citedGold 按 goldUnits', () => {
  const mems = [MEM(1, 'session_1', 'old 300 stars'), MEM(2, 'session_2', 'new 120 stars'), MEM(3, 'session_3', 'other')]
  const a = fmt.parseCitations('依据：记忆 2（session_2）和 #3；旧值：记忆 1。', mems)
  assert.deepEqual(a.ranks, [1, 2, 3])
  assert.deepEqual(a.keys.sort(), ['session_2'])
  assert.equal(a.citedMemories.length, 3)
  const c = fmt.citationCheck('结论：120 stars。\n依据：记忆 2（session_2）。\n不确定：无；旧值/冲突：有。', mems, ['session_2'])
  assert.equal(c.citedGold, true)
  assert.deepEqual(c.ranks, [2])
})

test('format: claimGrounding 拒答不误判；有依据/无依据/派生数字/派生日期可区分', () => {
  const mems = [MEM(1, 'session_1', 'I left home at 7 AM on Monday for my doctor appointment.'), MEM(2, 'session_2', 'It took me two hours to get to the clinic last time.')]
  const refusal = fmt.claimGrounding('结论：The memory does not state what time you reached the clinic.\n依据：记忆 1、2；不确定：有；旧值/冲突：无。', mems)
  assert.equal(refusal.refusal, true)
  assert.equal(refusal.checkable, false)
  assert.deepEqual(refusal.unsupportedTokens, [])
  assert.equal(refusal.grounded, null)
  const supported = fmt.claimGrounding('结论：You left home at 7 AM on Monday.\n依据：记忆 1。\n不确定：无；旧值/冲突：无。', mems)
  assert.equal(supported.checkable, true)
  assert.deepEqual(supported.unsupportedTokens, [])
  assert.equal(supported.grounded, true)
  const unsupported = fmt.claimGrounding('结论：You reached the clinic at 9:00 AM.\n依据：记忆 1、2。\n不确定：无；旧值/冲突：无。', mems)
  assert.equal(unsupported.checkable, true)
  assert.ok(unsupported.unsupportedTokens.includes('9'))
  assert.equal(unsupported.grounded, false)
})

test('format: parseJudgeJSON 容错（代码块/前后说明）；非法 verdict 抛错', () => {
  const raw = '```json\n{"verdict":"correct","refusal":false,"unsupported":false,"conflict_or_old":false,"format":{"headline_conclusion":true,"colon_plan":false,"ending_stamp":true,"uncertainty_stated":true},"reason":"ok"}\n```'
  const p = fmt.parseJudgeJSON(raw)
  assert.equal(p.verdict, 'correct')
  assert.equal(p.format.ending_stamp, true)
  const p2 = fmt.parseJudgeJSON('说明：{"verdict":"abstain","refusal":true,"unsupported":false,"conflict_or_old":false,"format":{},"reason":"未提及"} 完')
  assert.equal(p2.verdict, 'abstain')
  assert.equal(p2.format.headline_conclusion, null)
  assert.throws(() => fmt.parseJudgeJSON('{"verdict":"partial","reason":"x"}'), /verdict 非法/)
  assert.throws(() => fmt.parseJudgeJSON('no json here'), /不是 JSON/)
})

/* ------------------------------ 3. 一致性/配对统计纯函数 ------------------------------ */
test('stats: Cohen κ / 二元 κ / 配对胜负 / 配对 bootstrap / McNemar exact', () => {
  const k = stats.cohenKappa([{ a: 'correct', b: 'correct' }, { a: 'incorrect', b: 'incorrect' }, { a: 'abstain', b: 'abstain' }])
  assert.equal(k.agreement, 1)
  assert.equal(k.kappa, 1)
  const b = stats.binaryKappa([{ a: 'correct', b: 'correct' }, { a: 'incorrect', b: 'abstain' }, { a: 'incorrect', b: 'incorrect' }])
  assert.equal(b.agreement, 1)
  assert.equal(b.kappa, 1)
  const po = stats.pairOutcome([{ a: 'correct', b: 'incorrect' }, { a: 'correct', b: 'correct' }, { a: 'incorrect', b: 'correct' }], (v) => v === 'correct')
  assert.deepEqual({ wins: po.wins, losses: po.losses, ties: po.ties }, { wins: 1, losses: 1, ties: 1 })
  const boot = stats.bootstrapPairedDelta([{ a: 1, b: 0 }, { a: 0, b: 1 }, { a: 0, b: 0 }], { seed: 1, iters: 500 })
  assert.equal(boot.delta, 0)
  assert.equal(stats.mcnemarExact(0, 0), 1)
  assert.equal(stats.mcnemarExact(2, 0), 0.5)
  assert.equal(stats.mcnemarExact(5, 0), 0.0625)
})

/* ------------------------------ 4. 落盘：reader 队列/答案（不调 API） ------------------------------ */
test('落盘 reader：80 条 = 40 题 × plain/factuse；同题 user 相同；只含题面+top5 记忆；无 gold/臂名泄漏', { skip: !HAVE_LLM && 'H24 结果不在（数据不随包）' }, () => {
  const packets = readJsonl(join(RES, 'reader_packets.jsonl'))
  assert.equal(packets.length, 80)
  assert.deepEqual([...new Set(packets.map((p) => p.arm))].sort(), ['factuse', 'plain'])
  assert.equal(packets.filter((p) => p.arm === 'plain').length, 40)
  assert.equal(packets.filter((p) => p.arm === 'factuse').length, 40)
  const h20 = readJsonl(join(H20, 'reader_packets.jsonl'))
  const h20By = new Map(h20.map((p) => [p.packet_id, p]))
  for (const p of packets) {
    const h = h20By.get(p.packet_id)
    assert.ok(h, p.packet_id)
    assert.equal(p.user, h.user, 'reader user 必须等于 H20 同题 packet.user')
    assert.equal(p.system, readFileSync(PROMPT_FILES[p.arm], 'utf8'))
    assert.equal(p.system_sha256, PROMPT_SHA[p.arm])
    assert.equal(p.user_sha256, sha(p.user))
    assert.equal(p.user, h.user)
    assert.doesNotMatch(p.system, /\b(?:plain|factuse)\b/i)
    // 盲包白名单：user 中不出现 gold/answerable 字段式标记（题面自然语言里可能出现 "gold level"，不能关键词误杀）
    assert.doesNotMatch(p.user, /goldParsed|goldUnits|"answerable"|packet_id/)
  }
  const answers = readJsonl(join(RES, 'answers.jsonl'))
  assert.equal(answers.length, 80)
  assert.equal(answers.filter((a) => a.error).length, 0)
  assert.equal(answers.filter((a) => a.stop_reason === 'max_tokens').length, 0, '不应有截断')
  for (const a of answers) {
    assert.equal(a.model, 'deepseek-flash')
    assert.equal(a.temperature, 0)
    assert.equal(a.max_tokens, 1024)
    assert.equal(a.thinking, 'disabled')
    assert.equal(a.prompt_sha256, PROMPT_SHA[a.arm])
    assert.ok(a.answer_text && a.answer_text.trim().length > 0)
    assert.ok(a.usage && a.usage.input_tokens > 0 && a.usage.output_tokens > 0)
  }
  const rm = JSON.parse(readFileSync(join(RES, 'reader_manifest.json'), 'utf8'))
  assert.deepEqual(rm.prompts, { plain: PROMPT_SHA.plain, factuse: PROMPT_SHA.factuse })
  assert.equal(rm.outputs.answers.sha256, shaFile(join(RES, 'answers.jsonl')))
  assert.equal(rm.outputs.answers.ok, 80)
  assert.equal(rm.outputs.answers.errors, 0)
})

/* ------------------------------ 5. 落盘：盲判包 / 判分 ------------------------------ */
test('落盘 judge：盲包只含 {judge_id,question,gold,answer}；80 条；无臂/无 packet_id；映射私有完整', { skip: !HAVE_LLM && 'H24 结果不在（数据不随包）' }, () => {
  const packets = readJsonl(join(RES, 'judge_packets.jsonl'))
  assert.equal(packets.length, 80)
  for (const p of packets) {
    assert.deepEqual(Object.keys(p).sort(), ['answer', 'gold', 'judge_id', 'question'])
    assert.ok(!('arm' in p) && !('packet_id' in p) && !('reader_id' in p) && !('answer_key' in p))
  }
  assert.equal(new Set(packets.map((p) => p.judge_id)).size, 80)
  const map = JSON.parse(readFileSync(join(RES, 'judge_map.json'), 'utf8'))
  assert.equal(Object.keys(map).length, 80)
  const answers = readJsonl(join(RES, 'answers.jsonl'))
  const aBy = new Map(answers.map((a) => [`${a.arm}:${a.packet_id}`, a]))
  for (const p of packets) {
    const m = map[p.judge_id]
    assert.ok(m && aBy.has(m.answer_key))
    assert.equal(p.answer, aBy.get(m.answer_key).answer_text)
    assert.ok(['plain', 'factuse'].includes(m.arm))
  }
  const judgments = readJsonl(join(RES, 'judgments.jsonl'))
  assert.equal(judgments.length, 80)
  for (const j of judgments) {
    assert.ok(j.llm.A && j.llm.B && j.llm.C, '三判都必须有结果')
    for (const k of ['A', 'B', 'C']) assert.ok(['correct', 'incorrect', 'abstain'].includes(j.llm[k].verdict), `${j.judge_id} ${k}`)
    assert.ok(['correct', 'incorrect', 'abstain'].includes(j.det.verdict))
    assert.ok(j.answer_text && j.question && j.gold)
    assert.match(j.failureClass, /^(none|ABS_correct_abstain|[A-E]\d?_[a-z_]+)$/)
  }
})

test('落盘 summary：主口径/配对/一致率/失败归类/格式/编造数字与协议一致', { skip: !HAVE_LLM && 'H24 结果不在（数据不随包）' }, () => {
  const s = JSON.parse(readFileSync(join(RES, 'summary.json'), 'utf8'))
  assert.equal(s.sample.n, 80)
  assert.equal(s.sample.answerable, 62)
  assert.equal(s.sample.unanswerable, 18)
  assert.equal(s.sample.pairedN, 40)
  // 主口径：LLM final；answerable n=31
  assert.equal(s.accuracy.plain.llmFinal.answerable.correct.k, 18)
  assert.equal(s.accuracy.plain.llmFinal.answerable.correct.n, 31)
  assert.equal(s.accuracy.factuse.llmFinal.answerable.correct.k, 19)
  assert.equal(s.accuracy.factuse.llmFinal.answerable.correct.n, 31)
  assert.equal(s.accuracy.plain.llmFinal.unanswerable.correct.k, 9)
  assert.equal(s.accuracy.factuse.llmFinal.unanswerable.correct.k, 9)
  assert.equal(s.accuracy.plain.detJudge.answerable.correct.k, 7)
  assert.equal(s.accuracy.factuse.detJudge.answerable.correct.k, 8)
  assert.equal(s.accuracy.factuse.detJudge.unanswerable.correct.k, 1, 'H20 det 对 factuse 英文拒答短语不识别：1/9')
  assert.equal(s.accuracy.plain.detJudge.unanswerable.correct.k, 8)
  // 配对：factuse 2 胜 1 负 28 平（赢 P10/P40，输 P22）
  assert.deepEqual({ wins: s.paired.answerable.llmFinal.wins, losses: s.paired.answerable.llmFinal.losses, ties: s.paired.answerable.llmFinal.ties }, { wins: 2, losses: 1, ties: 28 })
  assert.equal(s.paired.answerable.llmFinal.delta, 0.0323)
  assert.equal(s.paired.answerable.llmFinal.mcnemarExactP, 1)
  assert.deepEqual({ wins: s.paired.unanswerable.llmFinal.wins, losses: s.paired.unanswerable.llmFinal.losses, ties: s.paired.unanswerable.llmFinal.ties }, { wins: 0, losses: 0, ties: 9 })
  // 一致率：A/B 3 类 75/80，κ 0.8716；A/C 79/80；三判全同 75/80；det vs LLM 二分类 47/80
  assert.equal(s.agreement.A_B.verdict3.agree, 75)
  assert.equal(s.agreement.A_B.verdict3.kappa, 0.8716)
  assert.equal(s.agreement.A_C.verdict3.agree, 79)
  assert.equal(s.agreement.B_C.verdict3.agree, 76)
  assert.equal(s.agreement.all3.sameVerdict.k, 75)
  assert.equal(s.disagreements.any3.length, 5)
  assert.equal(s.agreement.det_vs_llmFinal.correctBinary.agree, 47)
  assert.equal(s.agreement.det_vs_llmFinal.correctBinary.kappa, 0.2826)
  assert.equal(s.disagreements.detVsLLM.length, 38)
  // 失败分类：加总 31 / 9；与 18/19 正确一致
  for (const arm of ['plain', 'factuse']) {
    const c = s.failures[arm].answerable.counts
    assert.equal(Object.values(c).reduce((a, b) => a + b, 0), 31)
    assert.equal(c.none, arm === 'plain' ? 18 : 19)
    assert.equal(c.A_retrieval_miss, 5)
    assert.equal(c.B_gold_answer_absent, arm === 'plain' ? 5 : 4)
    assert.equal(c.C_wrong_fact_or_time, 1)
    assert.equal(c.E1_over_abstain, 2)
    assert.equal(s.failures[arm].unanswerable.counts.ABS_correct_abstain, 9)
  }
  // 格式：factuse head 40/40、stamp strict 39/40（唯一 P22 拆行）、plan 2/2；plain 0/0/0
  assert.equal(s.formats.factuse.deterministic.head.k, 40)
  assert.equal(s.formats.factuse.deterministic.stampStrict.k, 39)
  assert.equal(s.formats.factuse.deterministic.needPlanN, 2)
  assert.equal(s.formats.factuse.deterministic.planCompliantAmongAnswered.k, 2)
  assert.equal(s.formats.plain.deterministic.head.k, 0)
  assert.equal(s.formats.plain.deterministic.stampStrict.k, 0)
  assert.equal(s.formats.plain.deterministic.planCompliantAmongAnswered.k, 0)
  // 编造/冲突/引用
  assert.equal(s.flags.plain.answerable.llmUnsupported.k, 7)
  assert.equal(s.flags.factuse.answerable.llmUnsupported.k, 4)
  assert.equal(s.flags.factuse.answerable.llmConflictOrOld.k, 1)
  assert.equal(s.flags.plain.answerable.llmConflictOrOld.k, 0)
  assert.equal(s.flags.factuse.answerable.hasCitation.k, 30)
  assert.equal(s.flags.factuse.answerable.citedGold.k, 26)
  // 正确的题全部有 gold 会话（没有靠猜/检索外知识“赢”的）；但多数没有字面 gold 支持
  for (const arm of ['plain', 'factuse']) {
    assert.deepEqual(s.correctBreakdowns[arm].correctWithoutGoldSession, [])
    assert.ok(s.correctBreakdowns[arm].correctWithoutContextSupport.length >= 10)
  }
  // 不混 oracle；n=40 口径
  assert.equal(s.assertion.llmReaderRun, true)
  assert.equal(s.assertion.llmJudgeRun, true)
  assert.equal(s.assertion.independentHumanCalibration, false)
  assert.match(s.assertion.n40Note, /n=40/)
  assert.equal(s.hit5.hit5Any.k, 26)
  assert.equal(s.gaps.h20DetBaselinePct, 22.6)
  assert.equal(s.gaps.h20OraclePct, 29.0)
  assert.equal(s.paired.answerable.llmFinal.wins, 2)
})

/* ------------------------------ 6. 关键逐题/判官分歧/稳定性 ------------------------------ */
test('关键逐题：P10/P40 factuse 赢、P22 输；P14/P32 都是 over-abstain；P22 格式拆行；P17 偏好题两臂都过', { skip: !HAVE_LLM && 'H24 结果不在（数据不随包）' }, () => {
  const rows = JSON.parse(readFileSync(join(RES, 'per-question.json'), 'utf8')).rows
  const get = (pid, arm) => rows.find((r) => r.packet_id === pid && r.arm === arm)
  assert.equal(get('P10', 'plain').llmFinal, 'incorrect')
  assert.equal(get('P10', 'plain').failureClass, 'C_wrong_fact_or_time')
  assert.equal(get('P10', 'factuse').llmFinal, 'correct')
  assert.equal(get('P10', 'factuse').conflict, true)
  assert.equal(get('P22', 'plain').llmFinal, 'correct')
  assert.equal(get('P22', 'factuse').llmFinal, 'incorrect')
  assert.equal(get('P22', 'factuse').formatDet.stampStrict, false)
  assert.equal(get('P40', 'plain').llmFinal, 'incorrect')
  assert.equal(get('P40', 'factuse').llmFinal, 'correct')
  assert.equal(get('P14', 'plain').failureClass, 'E1_over_abstain')
  assert.equal(get('P14', 'factuse').failureClass, 'E1_over_abstain')
  assert.equal(get('P32', 'plain').failureClass, 'E1_over_abstain')
  assert.equal(get('P32', 'factuse').failureClass, 'E1_over_abstain')
  assert.equal(get('P17', 'plain').llmFinal, 'correct')
  assert.equal(get('P17', 'factuse').llmFinal, 'correct')
  assert.equal(get('P17', 'factuse').needPlan, true)
  assert.equal(get('P17', 'factuse').formatDet.plan, true)
  assert.equal(get('P01', 'factuse').failureClass, 'ABS_correct_abstain')
})

test('判官分歧样例 ≥5（A/B/C 任一不同 5 条 + det vs LLM 38 条）；det 假阳/假阴例子在', { skip: !HAVE_LLM && 'H24 结果不在（数据不随包）' }, () => {
  const s = JSON.parse(readFileSync(join(RES, 'summary.json'), 'utf8'))
  assert.ok(s.disagreements.any3.length >= 5)
  assert.ok(s.disagreements.AB.length >= 1)
  assert.ok(s.disagreements.detVsLLM.length >= 5)
  const any3 = new Set(s.disagreements.any3.map((d) => `${d.arm}:${d.packet_id}`))
  assert.ok(any3.has('factuse:P09') && any3.has('factuse:P21') && any3.has('factuse:P37') && any3.has('factuse:P38') && any3.has('plain:P03'))
  const det = new Map(s.disagreements.detVsLLM.map((d) => [`${d.arm}:${d.packet_id}`, d]))
  // det 假阳：factuse P22 答错 The Crown 但答案里提到 gold 剧名 → det correct；LLM incorrect
  assert.equal(det.get('factuse:P22').det.verdict, 'correct')
  assert.equal(det.get('factuse:P22').llmFinal, 'incorrect')
  // det 假阴：factuse 英文拒答 "do not mention..." → det 认成 false_answer；LLM correct
  for (const pid of ['P02', 'P03', 'P04', 'P05']) {
    assert.equal(det.get(`factuse:${pid}`).det.verdict, 'incorrect')
    assert.equal(det.get(`factuse:${pid}`).llmFinal, 'correct')
  }
  // det 假阴：factuse P10 最新值 120、P40 两次（英文长答案/多值）→ det incorrect；LLM correct
  for (const pid of ['P10', 'P40', 'P17', 'P11']) {
    assert.equal(det.get(`factuse:${pid}`).det.verdict, 'incorrect')
    assert.equal(det.get(`factuse:${pid}`).llmFinal, 'correct')
  }
})

test('稳定性：judge-only 复跑 final 0 漂移；reader+judge 复跑 answerable 同分、plain ABS 9/9→8/9（P04 Harvard 假答）', { skip: !HAVE_STABILITY && 'stability.json 不在' }, () => {
  const st = JSON.parse(readFileSync(join(RES, 'stability.json'), 'utf8'))
  assert.equal(st.judgeOnlyTestRetest.flipCounts.final, 0)
  assert.equal(st.judgeOnlyTestRetest.flipCounts.det, 0)
  assert.ok(st.judgeOnlyTestRetest.flipCounts.A <= 2)
  assert.ok(st.judgeOnlyTestRetest.flipCounts.B <= 2)
  assert.equal(st.readerAndJudgeTestRetest.exactAnswerTextSame, 33)
  assert.equal(st.readerAndJudgeTestRetest.n, 80)
  assert.equal(st.readerAndJudgeTestRetest.metricsMain.plainAnswerable.k, 18)
  assert.equal(st.readerAndJudgeTestRetest.metricsReaderRerun.plainAnswerable.k, 18)
  assert.equal(st.readerAndJudgeTestRetest.metricsMain.factuseAnswerable.k, 19)
  assert.equal(st.readerAndJudgeTestRetest.metricsReaderRerun.factuseAnswerable.k, 19)
  assert.equal(st.readerAndJudgeTestRetest.metricsMain.plainAbs.k, 9)
  assert.equal(st.readerAndJudgeTestRetest.metricsReaderRerun.plainAbs.k, 8)
  assert.equal(st.readerAndJudgeTestRetest.metricsMain.factuseAbs.k, 9)
  assert.equal(st.readerAndJudgeTestRetest.metricsReaderRerun.factuseAbs.k, 9)
  assert.equal(st.readerAndJudgeTestRetest.flipCounts.final, 3)
  const flips = st.readerAndJudgeTestRetest.flips.filter((f) => f.diffs.some((d) => d.f === 'final'))
  assert.ok(flips.some((f) => f.arm === 'plain' && f.packet_id === 'P04' && f.answerable === false))
})

/* ------------------------------ 7. manifest / 安全 / H20 未被改 ------------------------------ */
test('manifest/hash：3 判、输入/输出哈希、无 token/密钥落盘；H20 结果和预注册未被覆盖', { skip: !HAVE_LLM && 'H24 结果不在（数据不随包）' }, () => {
  const m = JSON.parse(readFileSync(join(RES, 'manifest.json'), 'utf8'))
  assert.equal(m.judgePasses.n, 3)
  assert.equal(m.model.reader, 'deepseek-flash')
  assert.equal(m.model.judge, 'deepseek-flash')
  assert.equal(m.model.temperature, 0)
  assert.equal(m.model.thinking, 'disabled')
  assert.equal(m.model.readerMaxTokens, 1024)
  assert.equal(m.model.judgeMaxTokens, 600)
  assert.equal(m.judgePasses.aggregation.includes('majority'), true)
  assert.equal(m.prompts.reader.plain, PROMPT_SHA.plain)
  assert.equal(m.prompts.reader.factuse, PROMPT_SHA.factuse)
  assert.equal(m.prompts.judge.A, PROMPT_SHA.judgeA)
  assert.equal(m.prompts.judge.B, PROMPT_SHA.judgeB)
  assert.deepEqual(m.parseErrors, { A: 0, B: 0, C: 0 })
  assert.equal(m.inputs.h20PilotHash, '89c374acceefcd0e965765bfe7adc7a58eb0d01071bdf91d998a45e09acce7c2')
  assert.equal(m.inputs.answersRows, 80)
  assert.ok(m.usageTotal.input_tokens > 0 && m.usageTotal.output_tokens > 0)
  assert.equal(m.llmReaderRun, true)
  assert.equal(m.llmJudgeRun, true)
  assert.equal(m.independentHumanCalibration, false)
  for (const f of ['answers.jsonl', 'judge_packets.jsonl', 'judgments.jsonl', 'summary.json', 'run.log']) {
    assert.equal(m.outputs[f].sha256, shaFile(join(RES, f)), `${f} hash 与 manifest 不符`)
  }
  // 答案/判分/盲包中无凭据字段；manifest 的 authRoute 只是说明认证路由，不含 token 值
  for (const f of ['answers.jsonl', 'judgments.jsonl', 'judge_packets.jsonl']) {
    const t = readFileSync(join(RES, f), 'utf8')
    assert.doesNotMatch(t, /x-dsh-auth-token|sk-[A-Za-z0-9]{16,}|Bearer\s+[A-Za-z0-9._-]{16,}|"token"\s*:/)
  }
  assert.doesNotMatch(JSON.stringify(m), /sk-[A-Za-z0-9]{16,}|Bearer\s+[A-Za-z0-9._-]{16,}/)
  // 脚本不把 token 打到日志/文件
  const src = readFileSync(join(LLM, 'lib', 'api.mjs'), 'utf8')
  assert.doesNotMatch(src, /console\.(?:log|error|warn)\([^)]*token/i)
  // H20 未被覆盖：仍是确定性结果，pilotHash/包哈希一致
  if (HAVE_H20) {
    const h20s = JSON.parse(readFileSync(join(H20, 'summary.json'), 'utf8'))
    assert.equal(h20s.run.llmReaderRun, false)
    assert.equal(h20s.run.llmJudgeRun, false)
    assert.equal(h20s.arms['top5-r1'].answerable.correct.k, 7)
    const h20m = JSON.parse(readFileSync(join(H20, 'manifest.json'), 'utf8'))
    assert.equal(h20m.outputs['reader_packets.jsonl'].sha256, shaFile(join(H20, 'reader_packets.jsonl')))
    const subset = JSON.parse(readFileSync(join(H20, 'subset.json'), 'utf8'))
    assert.equal(subset.hash, '89c374acceefcd0e965765bfe7adc7a58eb0d01071bdf91d998a45e09acce7c2')
    // H24 reader 用的 H20 输入哈希与 H20 manifest 一致
    const rm = JSON.parse(readFileSync(join(RES, 'reader_manifest.json'), 'utf8'))
    assert.equal(rm.inputs.h20PacketSha, h20m.outputs['reader_packets.jsonl'].sha256)
    assert.equal(rm.inputs.h20GoldSha, h20m.outputs['gold.json'].sha256)
  }
})

test('文档/协议存在：PROTOCOL、报告、prompt 哈希一致；H20 预注册未被改', () => {
  for (const f of [
    join(LLM, 'PROTOCOL.md'),
    join(REPO, 'docs', '答案级评测-LLM-reader-20261229.md'),
    join(REPO, 'docs', '答案级评测-预注册-20261229.md'),
    join(REPO, 'experiments', 'answer-eval', 'llm', 'run-readers.mjs'),
    join(REPO, 'experiments', 'answer-eval', 'llm', 'run-judges.mjs'),
  ]) assert.ok(existsSync(f), f)
  const protocol = readFileSync(join(LLM, 'PROTOCOL.md'), 'utf8')
  for (const k of ['plain', 'factuse', 'judgeA', 'judgeB']) assert.ok(protocol.includes(PROMPT_SHA[k]), `${k} hash 应写在 PROTOCOL`)
  const doc = readFileSync(join(REPO, 'docs', '答案级评测-LLM-reader-20261229.md'), 'utf8')
  assert.match(doc, /H24|task-214/)
  assert.match(doc, /58\.1|61\.3/)
  assert.match(doc, /n=40|n = 40/)
})
