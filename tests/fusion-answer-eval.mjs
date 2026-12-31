#!/usr/bin/env node
/**
 * tests/fusion-answer-eval.mjs — H20 答案级评测：schema/防泄漏/judge rubric/reader/选样确定性测试
 *
 * 口径：docs/答案级评测-预注册-20261229.md
 * 进 guard：按 `fusion-*.mjs` 自动发现；不碰 live（只读文件；不写海；不调产品 lib/tools）；
 * 不跑 LLM、不联网；测试只做纯函数/合成小例 + 读取已落盘的 pilot 结果做一致性校验（存在才校验）。
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(HERE, '..')
const RES = join(REPO, 'experiments', 'answer-eval', 'results', 'pilot-40')

const text = await import('../experiments/answer-eval/lib/text.mjs')
const judge = await import('../experiments/answer-eval/lib/judge.mjs')
const reader = await import('../experiments/answer-eval/lib/reader.mjs')
const safety = await import('../experiments/answer-eval/lib/safety.mjs')
const metrics = await import('../experiments/answer-eval/lib/metrics.mjs')

const PACKET = (question, memories) => ({
  packet_id: 'P01',
  system: reader.READER_SYSTEM_PROMPT,
  question,
  memories,
  user: reader.renderUserPrompt({ question, memories }),
})
const MEM = (over = {}) => ({
  rank: 1,
  card_id: '#7',
  session_key: 'session_7',
  title: '[locomo test s7] 2023-08-25 13:33',
  date: '2023-08-25 13:33',
  label: '摘要·未绑原话',
  text: '',
  ...over,
})

/* ------------------------------ 1. judge：归一化 / 日期 / 数字 / yes-no ------------------------------ */
test('judge: 归一化/大小写/标点/所有格', () => {
  const q = "What is Caroline's relationship status?"
  const r1 = judge.judgeAnswer({ question: q, answer: 'Single', gold: 'Single', answerable: true })
  assert.equal(r1.verdict, 'correct')
  assert.equal(r1.matchType, 'exact')
  const r2 = judge.judgeAnswer({ question: q, answer: 'single.', gold: 'Single', answerable: true })
  assert.equal(r2.verdict, 'correct')
})

test('judge: 日期多格式等价（7 May 2023 / May 7, 2023 / 2023-05-07）', () => {
  const q = 'When did Caroline go to the support group?'
  for (const ans of ['7 May 2023', 'May 7, 2023', '2023-05-07', '7th May 2023']) {
    const r = judge.judgeAnswer({ question: q, answer: ans, gold: '7 May 2023', answerable: true })
    assert.equal(r.verdict, 'correct', `${ans} 应对`)
  }
  const r = judge.judgeAnswer({ question: q, answer: '8 May 2023', gold: '7 May 2023', answerable: true })
  assert.equal(r.verdict, 'incorrect')
})

test('judge: 日-月无年份 / 月-年逗号 / 日期不拆列表', () => {
  const q = 'When did Jon lose his job as a banker?'
  assert.equal(judge.judgeAnswer({ question: q, answer: '19 January 2023', gold: '19 January, 2023', answerable: true }).verdict, 'correct')
  // gold 有年、答句缺年 → 严格不算对（日期等值不补年份）
  assert.equal(judge.judgeAnswer({ question: q, answer: '19 January', gold: '19 January, 2023', answerable: true }).verdict, 'incorrect')
  assert.equal(judge.parseGold('19 January, 2023').kind, 'single')
  assert.equal(judge.judgeAnswer({ question: 'When did you move?', answer: 'to Paris', gold: 'April, 2023', answerable: true }).verdict, 'incorrect')
  assert.equal(judge.judgeAnswer({ question: 'When did you move?', answer: 'April 2023', gold: 'April, 2023', answerable: true }).verdict, 'correct')
})

test('judge: 相对日期不放水（the week before ... 只答日期算错）', () => {
  const q = 'When did the event happen?'
  const r = judge.judgeAnswer({ question: q, answer: '9 June 2023', gold: 'The week before 9 June 2023', answerable: true })
  assert.equal(r.verdict, 'incorrect')
  assert.equal(judge.judgeAnswer({ question: q, answer: 'The week before 9 June 2023', gold: 'The week before 9 June 2023', answerable: true }).verdict, 'correct')
})

test('judge: 数字词/货币/百分比/范围等价', () => {
  const q = 'How many movie festivals did I attend?'
  assert.equal(judge.judgeAnswer({ question: q, answer: 'four', gold: '4', answerable: true }).verdict, 'correct')
  assert.equal(judge.judgeAnswer({ question: q, answer: 'four', gold: 'four', answerable: true }).verdict, 'correct')
  assert.equal(judge.judgeAnswer({ question: 'How much did I spend?', answer: '800 dollars', gold: '$800', answerable: true }).verdict, 'correct')
  assert.equal(judge.judgeAnswer({ question: 'What percentage?', answer: '10 percent', gold: '10%', answerable: true }).verdict, 'correct')
  assert.equal(judge.judgeAnswer({ question: 'How many?', answer: '5', gold: '4', answerable: true }).verdict, 'incorrect')
})

test('judge: 多金标 all（逗号列表）/ any（also acceptable / (or ...)）', () => {
  const q = 'What fields would Caroline pursue?'
  const gold = 'Psychology, counseling certification'
  assert.equal(judge.parseGold(gold).kind, 'list')
  assert.equal(judge.judgeAnswer({ question: q, answer: 'Psychology and counseling certification', gold, answerable: true }).verdict, 'correct')
  const partial = judge.judgeAnswer({ question: q, answer: 'Psychology', gold, answerable: true })
  assert.equal(partial.verdict, 'incorrect')
  assert.equal(partial.lenientCorrect, true)

  const gold2 = '7 days. 8 days (including the last day) is also acceptable.'
  assert.equal(judge.parseGold(gold2).kind, 'alternatives')
  assert.equal(judge.judgeAnswer({ question: 'How many days passed?', answer: '7 days', gold: gold2, answerable: true }).verdict, 'correct')
  assert.equal(judge.judgeAnswer({ question: 'How many days passed?', answer: '8 days', gold: gold2, answerable: true }).verdict, 'correct')
  assert.equal(judge.judgeAnswer({ question: 'How many days passed?', answer: '9 days', gold: gold2, answerable: true }).verdict, 'incorrect')

  const gold3 = '25 minutes and 50 seconds (or 25:50)'
  assert.equal(judge.parseGold(gold3).kind, 'alternatives')
  assert.equal(judge.judgeAnswer({ question: 'What was my personal best time?', answer: '25:50', gold: gold3, answerable: true }).verdict, 'correct')
})

test('judge: 实体别名（USA/U.S. → United States；UK → United Kingdom）', () => {
  assert.equal(judge.judgeAnswer({ question: 'Which country?', answer: 'USA', gold: 'United States', answerable: true }).verdict, 'correct')
  assert.equal(judge.judgeAnswer({ question: 'Which country?', answer: 'U.S.', gold: 'United States', answerable: true }).verdict, 'correct')
  assert.equal(judge.judgeAnswer({ question: 'Which country?', answer: 'UK', gold: 'United Kingdom', answerable: true }).verdict, 'correct')
})

test('judge: yes/no 极性（Likely yes / Likely no）', () => {
  const q = 'Does James live in Connecticut?'
  assert.equal(judge.judgeAnswer({ question: q, answer: 'Yes', gold: 'Likely yes', answerable: true }).verdict, 'correct')
  assert.equal(judge.judgeAnswer({ question: q, answer: 'No', gold: 'Likely yes', answerable: true }).verdict, 'incorrect')
  assert.equal(judge.judgeAnswer({ question: q, answer: 'No', gold: 'Likely no', answerable: true }).verdict, 'correct')
  assert.equal(judge.judgeAnswer({ question: q, answer: 'Yes', gold: 'No', answerable: true }).verdict, 'incorrect')
})

test('judge: 防放水——否定冲突/额外冲突日期/数字/长度帽', () => {
  assert.equal(judge.judgeAnswer({ question: 'What gadget?', answer: 'not Instant Pot', gold: 'Instant Pot', answerable: true }).verdict, 'incorrect')
  assert.equal(judge.judgeAnswer({ question: 'When?', answer: '7 May 2023 or 8 May 2023', gold: '7 May 2023', answerable: true }).verdict, 'incorrect')
  assert.equal(judge.judgeAnswer({ question: 'How many?', answer: '3 or 4', gold: '3', answerable: true }).verdict, 'incorrect')
  const longAns = 'I went to Target and bought a lot of things there yesterday afternoon with my friends'
  const r = judge.judgeAnswer({ question: 'Where did I redeem the coupon?', answer: longAns, gold: 'Target', answerable: true })
  assert.equal(r.verdict, 'incorrect')
  assert.ok(r.flags.includes('too_long'))
  // 句子诊断臂关帽：同句应判含金标
  const rDiag = judge.judgeAnswer({ question: 'Where did I redeem the coupon?', answer: longAns, gold: 'Target', answerable: true, mode: 'sentence' })
  assert.equal(rDiag.verdict, 'correct')
})

test('judge: 拒答/未提及 与 unanswerable 口径', () => {
  // answerable 拒答 → abstain（不算对，单列）
  const r1 = judge.judgeAnswer({ question: 'How many?', answer: '未提及', gold: '7', answerable: true })
  assert.equal(r1.verdict, 'abstain')
  // unanswerable 拒答 → correct
  const absGold = 'The information provided is not enough. You did not mention buying an iPad case.'
  const r2 = judge.judgeAnswer({ question: 'How many days?', answer: '未提及', gold: absGold, answerable: false })
  assert.equal(r2.verdict, 'correct')
  // unanswerable 给具体答案 → incorrect（即使沾边）
  const r3 = judge.judgeAnswer({ question: 'How many days?', answer: '4 days', gold: absGold, answerable: false })
  assert.equal(r3.verdict, 'incorrect')
  assert.equal(r3.matchType, 'false_answer')
})

test('judge: 格式外壳（结论/依据/盖章）不影响 verdict', () => {
  const q = 'How many shirts did I pack?'
  const plain = judge.judgeAnswer({ question: q, answer: '7', gold: '7', answerable: true })
  const fmt = judge.judgeAnswer({ question: q, answer: '结论：7。依据：记忆 1（session_1，2023-05-01）。以上仅据给到的记忆。', gold: '7', answerable: true })
  assert.equal(plain.verdict, 'correct')
  assert.equal(fmt.verdict, 'correct')
  const rAbst = judge.judgeAnswer({ question: q, answer: '结论：未提及。依据：给到的记忆里没有直接依据。以上仅据给到的记忆。', gold: '7', answerable: true })
  assert.equal(rAbst.verdict, 'abstain')
  assert.equal(judge.formatVariantAnswer({ answer_text: '7', abstain: false, cited: { rank: 1, session_key: 'session_1', date: '2023-05-01' } }).includes('结论：7'), true)
})

test('judge: gold 自检（直接拿 gold 当答案）', () => {
  const cases = [
    ['When did Jon lose his job?', '19 January, 2023', true],
    ['What fields?', 'Psychology, counseling certification', true],
    ['How many days passed?', '7 days. 8 days (including the last day) is also acceptable.', true],
    ['What was my personal best time?', '25 minutes and 50 seconds (or 25:50)', true],
    ['How many days did it take?', 'The information provided is not enough. You did not mention buying an iPad case.', false],
    ['What is my hamster called?', 'You did not mention this information. You mentioned your cat Luna but not your hamster.', false],
  ]
  for (const [q, gold, ans] of cases) {
    const r = judge.goldSelfCheck({ question: q, gold, answerable: ans })
    assert.equal(r.verdict, 'correct', `gold 自检失败：${gold}`)
  }
})

/* ------------------------------ 2. reader：只吃 packet、无 gold、拒答/抽取 ------------------------------ */
test('reader: 相对日期用会话日期做确定性算术（yesterday → 8/24）', () => {
  const p = PACKET('When did Melanie make a plate in pottery class?', [
    MEM({ text: '[session_14 | 1:33 pm on 25 August, 2023]\n[D14:1] Melanie: Yeah, I made it in pottery class yesterday.' }),
  ])
  const r = reader.detSpanReader(p)
  assert.equal(r.abstain, false)
  assert.equal(r.answer_text, '24 August 2023')
  assert.equal(r.cited.session_key, 'session_7')
  assert.equal(r.qtype, 'when')
  // 句子诊断臂返回完整句，不叫 answer accuracy
  const r0 = reader.detSentenceReader(p)
  assert.match(r0.answer_text, /pottery class yesterday/)
})

test('reader: count 抽数字/单位；数字词也对', () => {
  const p1 = PACKET('How many shirts did I pack for my 5-day trip to Costa Rica?', [
    MEM({ text: 'user: I packed 7 shirts for my 5-day trip to Costa Rica.\nassistant: That sounds right.' }),
  ])
  const r1 = reader.detSpanReader(p1)
  assert.equal(r1.abstain, false)
  assert.match(r1.answer_text, /^7(\s+shirts)?/)
  assert.equal(judge.judgeAnswer({ question: p1.question, answer: r1.answer_text, gold: '7', answerable: true }).verdict, 'correct')

  const p2 = PACKET('How many shirts did I pack?', [MEM({ text: 'user: I packed four shirts for the trip.' })])
  const r2 = reader.detSpanReader(p2)
  assert.equal(r2.abstain, false)
  assert.equal(judge.judgeAnswer({ question: p2.question, answer: r2.answer_text, gold: '4', answerable: true }).verdict, 'correct')
})

test('reader: yes/no 与 where 专名', () => {
  const p1 = PACKET('Does James live in Connecticut?', [MEM({ text: 'user: I live in Connecticut with my family.' })])
  const r1 = reader.detSpanReader(p1)
  assert.equal(r1.qtype, 'yesno')
  assert.equal(r1.answer_text, 'Yes')

  const p2 = PACKET('Where did I redeem a $5 coupon on coffee creamer?', [MEM({ text: 'user: I redeemed a $5 coupon at Target.' })])
  const r2 = reader.detSpanReader(p2)
  assert.equal(r2.qtype, 'where')
  assert.equal(r2.answer_text, 'Target')
})

test('reader: 缺锚点/弱支持 → 拒答（不硬编）', () => {
  const p1 = PACKET('When did I book the Airbnb in Sacramento?', [MEM({ text: 'user: I went to the beach yesterday.' })])
  const r1 = reader.detSpanReader(p1)
  assert.equal(r1.abstain, true)
  assert.equal(r1.abstainReason, 'missing_anchor')
  const p2 = PACKET('What is the name of my hamster?', [MEM({ text: 'user: I like cooking pasta on weekends.' })])
  const r2 = reader.detSpanReader(p2)
  assert.equal(r2.abstain, true)
})

test('reader: 只看 packet（sanitize 丢弃额外字段）；gold 不参与', () => {
  const p = PACKET('How many shirts did I pack?', [MEM({ text: 'user: I packed 7 shirts for my trip.' })])
  const dirty = { ...p, gold: '999', answerable: false, category: 'multi-hop' }
  const clean = safety.sanitizeForReader(dirty)
  assert.deepEqual(Object.keys(clean).sort(), ['memories', 'packet_id', 'question'])
  const r = reader.detSpanReader(clean)
  assert.match(r.answer_text, /7/)
  assert.equal('gold' in clean, false)
})

test('reader: 问句形式降权（不把用户问题当答案）', () => {
  const p = PACKET('What did I bake for my party?', [
    MEM({ text: 'user: What did I bake for my party?\nassistant: You baked a chocolate cake for your party.' }),
  ])
  const r = reader.detSpanReader(p)
  assert.equal(r.abstain, false)
  assert.match(r.answer_text, /chocolate cake/i)
})

/* ------------------------------ 3. packet 安全 / 泄漏硬清单 ------------------------------ */
test('safety: 合法 packet 通过；塞 gold/answerable/type 或改 system 即抛错', () => {
  const p = PACKET('How many shirts did I pack?', [MEM({ text: 'user: I packed 7 shirts.' })])
  assert.equal(safety.assertPacketSafe(p), true)
  assert.throws(() => safety.assertPacketSafe({ ...p, gold: '7' }), /禁止键|白名单/)
  assert.throws(() => safety.assertPacketSafe({ ...p, answerable: true }), /禁止键|白名单/)
  assert.throws(() => safety.assertPacketSafe({ ...p, system: '随便' }), /固定 prompt/)
  const badMem = { ...p, memories: [{ ...p.memories[0], gold: '7' }] }
  assert.throws(() => safety.assertPacketSafe(badMem), /禁止键|白名单/)
  const noUser = { ...p, memories: [{ ...p.memories[0], text: 'another text' }] }
  assert.throws(() => safety.assertPacketSafe(noUser), /user 未包含/)
})

test('safety: 不能把 gold 字段伪装成 meta/context', () => {
  const p = PACKET('Q?', [MEM({ text: 'body' })])
  for (const k of ['goldParsed', 'goldUnits', 'questionType', 'failureClass', 'judge', 'rubric']) {
    assert.throws(() => safety.assertPacketSafe({ ...p, [k]: 'x' }), /禁止键|白名单/)
  }
})

/* ------------------------------ 4. 失败归类 / 区间 ------------------------------ */
test('failureClass: A/B/C/D/ABS 优先级', () => {
  const base = { answerable: true, abstained: false, goldSessionInTopK: true, goldAnswerInContext: true, qtype: 'what', flags: [] }
  assert.equal(metrics.failureClass({ ...base, verdict: 'correct' }), 'none')
  assert.equal(metrics.failureClass({ ...base, verdict: 'incorrect', goldSessionInTopK: false }), 'A_retrieval_miss')
  assert.equal(metrics.failureClass({ ...base, verdict: 'incorrect', goldAnswerInContext: false }), 'B_retrieved_answer_absent')
  assert.equal(metrics.failureClass({ ...base, verdict: 'abstain', abstained: true }), 'D1_over_abstain')
  assert.equal(metrics.failureClass({ ...base, verdict: 'incorrect', qtype: 'when' }), 'C_wrong_fact_or_time')
  assert.equal(metrics.failureClass({ ...base, verdict: 'incorrect', flags: ['extra_conflicting_value'] }), 'C_wrong_fact_or_time')
  assert.equal(metrics.failureClass({ ...base, verdict: 'incorrect' }), 'D2_reader_misuse')
  assert.equal(metrics.failureClass({ answerable: false, verdict: 'correct' }), 'ABS_correct_abstain')
  assert.equal(metrics.failureClass({ answerable: false, verdict: 'incorrect' }), 'ABS_false_answer')
})

test('Wilson/rateBlock 与 pct', () => {
  const b = metrics.rateBlock(6, 31)
  assert.equal(b.k, 6)
  assert.equal(b.n, 31)
  assert.equal(b.pct, 19.4)
  assert.ok(b.ci95[0] < 0.194 && b.ci95[1] > 0.194)
  assert.equal(metrics.rateBlock(0, 0).rate, null)
})

/* ------------------------------ 5. 选样确定性 / 已落盘结果一致性（存在才校验） ------------------------------ */
const haveSubsets = existsSync(join(REPO, 'experiments', 'bench-public', 'results', 'locomo-200-subset.json'))
const PILOT_HASH = '89c374acceefcd0e965765bfe7adc7a58eb0d01071bdf91d998a45e09acce7c2'

test('选样：固定 seed/分层/40 题/hash 与预注册一致', { skip: !haveSubsets && '冻结子集不在（数据不随包）' }, async () => {
  const { selectPilot } = await import('../experiments/answer-eval/lib/select.mjs')
  const p = selectPilot()
  assert.equal(p.counts.total, 40)
  assert.equal(p.counts.answerable, 31)
  assert.equal(p.counts.unanswerable, 9)
  assert.equal(p.counts.locomo, 16)
  assert.equal(p.counts.lmeFrozen, 16)
  assert.equal(p.counts.absHeldout, 8)
  assert.equal(p.hash, PILOT_HASH)
  assert.equal(p.questions.length, 40)
  assert.equal(new Set(p.questions.map((q) => q.packetId)).size, 40)
  assert.equal(p.questions[0].packetId, 'P01')
  assert.equal(p.questions[39].packetId, 'P40')
  // 不挑题：再次调用必须完全一致
  assert.equal(selectPilot().hash, p.hash)
})

test('已落盘 pilot 输出：blind packets 40 条、全过白名单、无 gold 字段', { skip: !(haveSubsets && existsSync(join(RES, 'reader_packets.jsonl'))) && 'pilot 结果尚未生成' }, async () => {
  for (const f of ['reader_packets.jsonl', 'reader_packets_top10.jsonl', 'oracle_packets.jsonl']) {
    const rows = readFileSync(join(RES, f), 'utf8').trim().split(/\r?\n/).map((l) => JSON.parse(l))
    assert.equal(rows.length, 40, f)
    const ids = rows.map((r) => r.packet_id)
    assert.deepEqual(ids, Array.from({ length: 40 }, (_, i) => `P${String(i + 1).padStart(2, '0')}`))
    for (const p of rows) {
      safety.assertPacketSafe(p, f)
      assert.ok(p.memories.length <= (f.includes('top10') ? 10 : f.startsWith('oracle') ? 8 : 5))
    }
  }
  // subset 指纹可复算
  const subset = JSON.parse(readFileSync(join(RES, 'subset.json'), 'utf8'))
  const recomputed = (await import('node:crypto')).createHash('sha256').update(subset.questions.map((q) => q.pilotKey).join('\n')).digest('hex')
  assert.equal(recomputed, subset.hash)
  assert.equal(subset.hash, PILOT_HASH)
})

test('已落盘 summary：口径一致（LLM 未跑；gold 自检 40/40；格式不变；主口径 n=31/9；确定性）', { skip: !(haveSubsets && existsSync(join(RES, 'summary.json'))) && 'pilot 结果尚未生成' }, () => {
  const s = JSON.parse(readFileSync(join(RES, 'summary.json'), 'utf8'))
  assert.equal(s.run.llmReaderRun, false)
  assert.equal(s.run.llmJudgeRun, false)
  assert.equal(s.run.answerable, 31)
  assert.equal(s.run.unanswerable, 9)
  assert.equal(s.judge.goldSelfCheck.n, 40)
  assert.equal(s.judge.goldSelfCheck.ok, 40)
  assert.equal(s.judge.formatInvariance.diff, 0)
  assert.equal(s.determinism.rerunEqual, true)
  assert.equal(s.failures['top5-r1'].answerable.n, 31)
  assert.equal(s.failures['top5-r1'].unanswerable.n, 9)
  assert.equal(s.answerable.primary.n, 31)
  assert.equal(s.unanswerable.primary.n, 9)
  assert.equal(s.primaryRows.length, 40)
  // 没有把 oracle 当主口径
  assert.equal(s.answerable.primary.correct.k, s.arms['top5-r1'].answerable.correct.k)
  assert.equal(s.answerable.byArm['gold-r1'].n, 31)
  // 失败分类计数加总 = 31
  const ansFail = s.failures['top5-r1'].answerable.counts
  assert.equal(Object.values(ansFail).reduce((a, b) => a + b, 0), 31)
})
