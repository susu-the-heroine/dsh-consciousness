/**
 * H86 · state+verify shadow 垂直切片测试（零 LLM/零 live 写/不接 tools/inject）
 * 覆盖：X089 冲突 state（D1:3 5/21 vs D21:4 12/6 just under a year）；H55/H80/H72 标错、H83 放行；
 *       H57 5/5 负控不误报；旧值/日期/冲突/归属/出处 确定性；无题号/答案硬编码；默认路径未接。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildPersonState, stateSummary, viewOf, isDateQuestion } from '../lib/person-state.js'
import { verifyAnswer, extractAnswerDate, extractConclusion } from '../lib/read-verify.js'

const HERE = dirname(fileURLToPath(import.meta.url)); const ROOT = resolve(HERE, '..')
const j = (p) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'))
const ms = (ymd) => Date.parse(String(ymd) + 'T12:00:00+08:00')

function x089Evidence() {
  const pack = readFileSync(join(ROOT, 'experiments/answer-eval/reader-v2/h80/data/event-packets.jsonl'), 'utf8').trim().split(/\r?\n/).map(JSON.parse).find((p) => p.packet_id === 'X089')
  const ev = []
  const blocks = pack.user.split(/(?=\[session conv-\S+ s\d+\])/).filter((x) => /^\[session conv/.test(x.trim()))
  for (const b of blocks) {
    const h = b.match(/\[session (conv-[^\s]+) s(\d+)\]\s+(\d{4}-\d{2}-\d{2})/); if (!h) continue
    for (const t of b.matchAll(/\[D(\d+):(\d+)\]\s*([^:\n]+):\s*([^\n]+)/g)) {
      const date = h[3], id = 'D' + t[1] + ':' + t[2]
      ev.push({ id, session: h[1] + ' s' + h[2], speaker: t[3].trim(), text: t[4].trim(), quote: t[4].trim(), eventDate: date, recordDate: date, born: ms(date), addedAt: ms(date) })
    }
  }
  return { pack, ev }
}
function x089State() { const { pack, ev } = x089Evidence(); return { pack, ev, state: buildPersonState({ question: pack.question, evidence: ev }) } }
function h57State(packet) {
  const ev = packet.memories.map((m) => ({ id: String(m.card_id || '').replace(/^#/, ''), session: 'card:' + m.card_id, text: m.text, quote: m.text, eventDate: m.date_event || null, recordDate: m.date_record || null, born: m.date_event ? ms(m.date_event) : 0, addedAt: m.date_record ? ms(m.date_record) : 0 }))
  return buildPersonState({ question: packet.question, evidence: ev })
}
const x089Answer = (dir, key = 'answer_text') => j('experiments/answer-eval/reader-v2/' + dir + '/results/per-question.json').find((r) => r.packet_id === 'X089')[key]

test('H86-1 X089 state：L0→claims 冲突（D1:3 5/21 签约 vs D21:4 12/6 just under a year），字段/视图/来源齐', () => {
  const { state, ev } = x089State()
  assert.equal(state.schema, 'person-state-v0'); assert.equal(state.subject, 'John'); assert.equal(state.predicate, 'career_start')
  assert.equal(state.dateQuestion, true); assert.equal(state.readOnly, true); assert.equal(state.derivedAt, 'read-time')
  assert.equal(state.claims.length, 2, '只应出 2 条 career_start claims（不把 Tim 问题/无关轮当 claim）')
  assert.ok(ev.length > 100, 'L0 来自 top10 turns，不是手写 2 条')
  const exp = state.claims.find((c) => c.kind === 'event'), rel = state.claims.find((c) => c.kind === 'relative')
  assert.ok(exp && rel)
  assert.equal(exp.value, '2023-05-21'); assert.equal(exp.validFrom, '2023-05-21'); assert.equal(exp.validTo, null); assert.equal(exp.learnedAt, '2023-05-21')
  assert.equal(exp.status, 'conflict'); assert.equal(exp.support, 'explicit'); assert.deepEqual(exp.sourceRefs.map((r) => r.id), ['D1:3'])
  assert.match(exp.quote, /signed with a new team/i)
  assert.equal(rel.anchor, '2023-12-06'); assert.equal(rel.relative, 'just under a year'); assert.equal(rel.learnedAt, '2023-12-06'); assert.equal(rel.value, '2022-12-06'); assert.equal(rel.status, 'conflict')
  assert.equal(rel.support, 'derived'); assert.equal(rel.precision, 'approx'); assert.deepEqual(rel.sourceRefs.map((r) => r.id), ['D21:4'])
  assert.match(rel.quote, /just under a year/i); assert.match(rel.window[0], /^2022-/)
  for (const c of state.claims) for (const k of ['subject', 'predicate', 'value', 'validFrom', 'validTo', 'learnedAt', 'status', 'sourceRefs', 'quote']) assert.ok(k in c, 'claim 缺 ' + k)
  assert.equal(state.views.current.length, 0); assert.equal(state.views.history.length, 0); assert.equal(state.views.conflict.length, 2)
  assert.equal(state.conflicts.length, 1)
  assert.match(state.conflicts[0].summary, /D1:3 2023-05-21/); assert.match(state.conflicts[0].summary, /D21:4 2023-12-06/); assert.match(state.conflicts[0].summary, /just under a year/); assert.match(state.conflicts[0].summary, /2022-12-06/)
  const sum = stateSummary(state); assert.equal(sum.claims, 2); assert.deepEqual(sum.source_ids.sort(), ['D1:3', 'D21:4'])
})

test('H86-2 X089 verifier：H55/H80/H72 标错，H83 的 2023-05-22 放行；date/conflict/support/attribution 各就位', () => {
  const { state, pack } = x089State()
  const arms = [
    ['h55', 'answer_text', 'incorrect'], ['h80', 'answer_text', 'incorrect'], ['h72', 'strong_answer', 'incorrect'], ['h83', 'answer_text', 'correct'],
  ]
  const res = {}
  for (const [dir, key, expected] of arms) {
    const v = verifyAnswer({ state, answer: x089Answer(dir, key), question: pack.question })
    res[dir] = v
    assert.equal(v.verdict, expected, dir + ' 期望 ' + expected + '，实际 ' + v.verdict + ' flags=' + JSON.stringify(v.flags))
  }
  // H83：主日期 2023-05-22（对 5/21 容差 1 天）；显式先于 approx；引用 D1:3/D21:4 命中；support 过
  assert.equal(res.h83.main_date.date, '2023-05-22')
  assert.equal(res.h83.checks.find((c) => c.name === 'date').status, 'pass')
  assert.equal(res.h83.checks.find((c) => c.name === 'conflict').status, 'pass')
  assert.equal(res.h83.checks.find((c) => c.name === 'attribution').status, 'pass')
  assert.equal(res.h83.checks.find((c) => c.name === 'support').status, 'pass')
  // H55/H80/H72：取派生/approx 侧（Jan 2023 / late 2022），date+conflict fail；不是“没日期”
  for (const dir of ['h55', 'h80', 'h72']) {
    assert.equal(res[dir].checks.find((c) => c.name === 'date').status, 'fail')
    assert.equal(res[dir].checks.find((c) => c.name === 'conflict').status, 'fail')
    assert.ok(res[dir].main_date && ['2023-01-15', '2022-11-15'].includes(res[dir].main_date.date), dir + ' main=' + (res[dir].main_date && res[dir].main_date.date))
    assert.equal(res[dir].checks.find((c) => c.name === 'support').status, 'pass')
  }
  // 对照：若在结论里同时明确给 5/22（即使正文提到 approx）仍放行；若引用未知来源则 attribution fail
  const both = verifyAnswer({ state, answer: '依据：D21:4 说 just under a year；D1:3 签约。\n\n结论：John 于 2023 年 5 月 22 日签约，开始职业生涯；另一说法称已打将近一年。' })
  assert.equal(both.verdict, 'correct')
  const badCite = verifyAnswer({ state, answer: '依据：D9:9。\n\n结论：John 于 2023 年 5 月 22 日签约。' })
  assert.equal(badCite.verdict, 'incorrect'); assert.equal(badCite.checks.find((c) => c.name === 'attribution').status, 'fail')
  const noSupport = verifyAnswer({ state, answer: '结论：John 于 2023 年 5 月 22 日签约。' })
  assert.equal(noSupport.verdict, 'incorrect'); assert.equal(noSupport.checks.find((c) => c.name === 'support').status, 'fail')
})

test('H86-3 H57 负控：5/5 失败点不误报（Z32/Z28 对，Z24/Z12/Z21 不适用）；5/5 对照不误报', () => {
  const H = j('experiments/answer-eval/zh-v1/shadow-h57/results/per-question.json'); const PK = j('experiments/answer-eval/zh-v1/shadow-h57/data/packets.json'); const pm = new Map(PK.map((p) => [p.packet_id, p]))
  const rows = H.map((r) => { const s = h57State(pm.get(r.packet_id)); return { id: r.packet_id, role: r.role, ...verifyAnswer({ state: s, answer: r.answer_text }) } })
  const fp = rows.filter((r) => r.role === 'fail_point'), ctrl = rows.filter((r) => r.role === 'control')
  assert.equal(fp.length, 5); assert.equal(ctrl.length, 5)
  assert.equal(fp.filter((r) => r.verdict === 'incorrect').length, 0, 'H57 失败点不得误报：' + JSON.stringify(fp.map((r) => [r.id, r.verdict, r.flags])))
  assert.equal(ctrl.filter((r) => r.verdict === 'incorrect').length, 0, 'H57 对照不得误报：' + JSON.stringify(ctrl.map((r) => [r.id, r.verdict, r.flags])))
  // 关键点：Z32 用事件日 11-03（非记录日 11-07）；Z28 旧值 13% → 现值 10.63% 两值都在
  assert.equal(rows.find((r) => r.id === 'Z32').main_date.date, '2026-11-03')
  assert.equal(rows.find((r) => r.id === 'Z32').verdict, 'correct')
  assert.equal(rows.find((r) => r.id === 'Z28').verdict, 'correct')
  assert.equal(rows.find((r) => r.id === 'Z28').checks.find((c) => c.name === 'old_new').status, 'pass')
  // 5/5 失败点 + 5/5 对照全部 not incorrect
  assert.equal(rows.filter((r) => r.verdict === 'incorrect').length, 0)
})

test('H86-4 确定性 date/old-new/old-state/归属/出处 + 合成边界（不靠题号）', () => {
  // 日期：事件日 vs 记录日（复用 H54 eventTimeOf/recordTimeOf）
  const dstate = buildPersonState({ question: '意识海第一次亮起来是哪天？', evidence: [{ id: '119', text: '11-03 晚上九点多第一次亮起来。记录写于 11-07。', born: ms('2026-11-03'), addedAt: ms('2026-11-07') }] })
  assert.equal(dstate.claims.length, 1); assert.equal(dstate.claims[0].value, '2026-11-03'); assert.equal(dstate.claims[0].learnedAt, '2026-11-07')
  assert.equal(verifyAnswer({ state: dstate, answer: '依据：记录写于 11-07。\n\n结论：2026-11-03 第一次亮起来。' }).verdict, 'correct')
  const recOnly = verifyAnswer({ state: dstate, answer: '依据：记录写于 11-07。\n\n结论：2026-11-07 第一次亮起来。' })
  assert.equal(recOnly.verdict, 'incorrect'); assert.equal(recOnly.checks.find((c) => c.name === 'date').status, 'fail')

  // 数值双快照：只旧值 → 错；含新值（或两值）→ 对
  const mstate = buildPersonState({ question: '《雪地想妈》的点赞率是多少？', evidence: [{ id: '27', text: '点赞率 13%、2秒跳出率 34%。', eventDate: '2026-11-02', recordDate: '2026-11-07' }, { id: '118', text: '点赞率 13%（早期，播放两百多）→ 10.63%（后期，743 播 / 79 赞）。', eventDate: '2026-11-03', recordDate: '2026-11-07' }] })
  assert.ok(mstate.claims.some((c) => c.kind === 'old' && c.value === '13%'))
  assert.ok(mstate.claims.some((c) => c.kind === 'new' && c.value === '10.63%'))
  assert.equal(verifyAnswer({ state: mstate, answer: '依据：口径表。\n\n结论：早期 13%，后期 10.63%。' }).verdict, 'correct')
  assert.equal(verifyAnswer({ state: mstate, answer: '依据：口径表。\n\n结论：10.63%。' }).verdict, 'correct')
  const oldOnly = verifyAnswer({ state: mstate, answer: '依据：口径表。\n\n结论：13%。' })
  assert.equal(oldOnly.verdict, 'incorrect'); assert.equal(oldOnly.checks.find((c) => c.name === 'old_new').status, 'fail')

  // 复用 old-state：旧卡 supersededBy → old/new claims；历史问句 current 视图展开旧值
  const evo = [
    { id: '10', title: '旧城市：济南', text: '住在济南', born: ms('2026-11-01'), addedAt: ms('2026-11-01'), supersededBy: 11, factKey: 'city' },
    { id: '11', title: '城市：青岛', text: '现在住青岛', born: ms('2026-11-10'), addedAt: ms('2026-11-10'), factKey: 'city' },
  ]
  const sOld = buildPersonState({ question: '现在住哪？', evidence: evo })
  assert.ok(sOld.claims.some((c) => c.kind === 'old' && c.status === 'old')); assert.ok(sOld.claims.some((c) => c.kind === 'new' && c.status === 'current'))
  assert.equal(sOld.claims.find((c) => c.kind === 'old').suppressedBy != null, true)
  assert.equal(viewOf(sOld, 'current').some((c) => c.kind === 'old'), false)
  const sHist = buildPersonState({ question: '以前住哪？', evidence: evo })
  assert.equal(sHist.historicalQuery, true); assert.equal(viewOf(sHist, 'current').some((c) => c.kind === 'old'), true)
  assert.equal(isDateQuestion('当时是哪天？'), true); assert.equal(isDateQuestion('原计划录几段？哪段先录？后来为什么作废？'), false)
  assert.equal(extractConclusion('依据：x。\n\n结论：2023 年 5 月 22 日。').includes('2023 年 5 月 22 日'), true)
  assert.equal(extractAnswerDate('结论：John 于 2023 年 5 月 22 日签约；他在 2023 年 12 月 7 日称已打将近一年；据此推算约为 2026 年初。').main.date, '2023-05-22')
})

test('H86-5 停损/边界自检：无题号/答案硬编码、不复用 event/deep、不接 tools/inject、无写/无 LLM、默认路径未改', () => {
  const base = join(ROOT, 'lib')
  const ps = readFileSync(join(base, 'person-state.js'), 'utf8'); const rv = readFileSync(join(base, 'read-verify.js'), 'utf8')
  // 复用声明：H54/old-state/assertions
  assert.match(ps, /from '\.\/hottext\.js'/); assert.match(ps, /from '\.\/assertions\.js'/); assert.match(ps, /from '\.\/old-state\.js'/)
  const imports = (ps + rv).split('\n').filter((l) => /^\s*import\s/.test(l)).join('\n')
  assert.doesNotMatch(imports, /event-cards|deep-evidence|deep-context|from '\.\/tools|from '\.\/inject/)
  // 停损：不得按题号/答案/具体日期硬编码
  for (const bad of ['X089', 'H55', 'H80', 'H72', 'H83', 'H57', 'Z32', 'Z28', 'John', 'D1:3', 'D21:4', '2023-05-21', '2023-12-06', 'Minnesota']) {
    assert.equal((ps + rv).includes(bad), false, 'lib 不应含题号/答案硬编码：' + bad)
  }
  // 纯函数/只读：无 fs/网络/LLM/子进程；read-verify 无 tool/inject
  assert.doesNotMatch(ps + rv, /node:fs|node:http|node:https|\bfetch\s*\(|axios|openai|anthropic|child_process|writeFile|appendFile/)
  // 默认路径：tools/inject 未接入
  const tools = readFileSync(join(base, 'tools.js'), 'utf8'); const inject = readFileSync(join(base, 'inject.js'), 'utf8')
  assert.equal(/person-state|read-verify/.test(tools + inject), false, '不得接 tools/inject')
  assert.match(tools, /event-cards/); // H76 既有仍在；H86 未改
  // H57 负控计数达标；stop-loss 汇总
  const replayPath = join(ROOT, 'experiments', 'state-verify-h86', 'replay-result.json')
  if (existsSync(replayPath)) {
    const r = JSON.parse(readFileSync(replayPath, 'utf8'))
    assert.equal(r.x089.expected_match, true)
    assert.equal(r.x089.answers.find((a) => a.arm === 'H83').verdict, 'correct')
    for (const arm of ['H55', 'H80', 'H72']) assert.equal(r.x089.answers.find((a) => a.arm === arm).verdict, 'incorrect')
    assert.equal(r.h57.h57_5_5_no_fp, true); assert.equal(r.h57.all_no_false_positive, true)
    assert.equal(r.stop_loss.hardcoded_question_or_answer, false); assert.equal(r.stop_loss.cannot_separate_h55_vs_h83, false); assert.equal(r.stop_loss.state_needs_manual_edit, false)
    assert.equal(r.llm_calls, 0); assert.equal(r.live_writes, 0); assert.equal(r.read_only, true)
  }
})
