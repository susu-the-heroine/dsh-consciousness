#!/usr/bin/env node
/**
 * H48 · 符号证据表 + 校验器 纯函数测试（不联网、不读 gold、不碰 live）
 * 跑法：node --test tests/fusion-answer-symbolic.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  extractEvidence, buildChecklist, classifyQuestion, renderSymbolic, validateAnswer, symbolicSummary,
} from '../experiments/answer-eval/reader-symbolic/lib/symbolic.mjs'

const MEMS = [
  { card_id: '#8', rank: 1, date: '2023-01-15 16:31', title: 'museum', text: '[session answer_a | 2023/01/15 (Sun) 16:31]\nuser: I visited the Science Museum on 2023-01-15 and it took 45 minutes to get there. My sister Maria said she loved the Egyptian exhibit.\nassistant: Sounds like a great visit! The Science Museum is wonderful.' },
  { card_id: '#11', rank: 2, date: '2023-02-20 22:50', title: 'museum2', text: '[session answer_b | 2023/02/20 (Mon) 22:50]\nuser: I first went to the Modern Art Museum on 2023-02-20. I have 3 plants and spent $12.50 on a new pot.' },
  { card_id: '#12', rank: 3, date: '2023-03-01 09:00', title: 'habits', text: 'user: I used to run 5 miles every day, but I no longer run. I bought 2 books last week.' },
  { card_id: '#13', rank: 4, date: '2023-03-05 09:00', title: 'trips', text: 'user: The road trip to the coast happened on 2023-01-10. I really enjoyed it.\nassistant: Nice! And the arrival of the new prime lens was on 2023-02-25.' },
  { card_id: '#14', rank: 5, date: '2023-03-06 09:00', title: 'john', text: 'user: John is selfless, family-oriented, passionate, and rational. He is my best friend.' },
]

const Q = {
  count: 'How many books did I buy?',
  multi: 'What attributes describe John?',
  order: 'What is the order of the six museums I visited from earliest to latest?',
  first: 'Which event happened first, the road trip to the coast or the arrival of the new prime lens?',
  arithmetic: 'How many days between the Science Museum visit and the Modern Art Museum visit?',
  who: 'Who said she loved the Egyptian exhibit?',
  when: 'When did I visit the Science Museum?',
  yesno: 'Did I buy any books last week?',
  pref: "I've been feeling like my cookies need something extra. Any advice?",
}

test('H48 抽取：日期/时长/数量/实体/归属/否定/顺序/比较（unitId + 原句）', () => {
  const ev = extractEvidence(Q.arithmetic, MEMS)
  const dates = ev.byType.date
  assert.ok(dates.some((d) => d.normalized === '2023-01-15' && d.unitId === '#8'), '应抽到 2023-01-15')
  assert.ok(dates.some((d) => d.normalized === '2023-02-20' && d.unitId === '#11'), '应抽到 2023-02-20')
  assert.ok(ev.byType.date.every((d) => !/^\[session/i.test(d.quote)), '不把 [session ...] 头部当正文日期证据')
  assert.ok(ev.byType.duration.some((d) => d.normalized.n === 45 && d.normalized.unit === 'minute'), '45 minutes')
  assert.ok(ev.byType.quantity.some((q) => Number(q.num) === 3 && q.unit === 'plant'), '3 plants')
  assert.ok(ev.byType.quantity.some((q) => Number(q.num) === 12.5), '$12.50')
  const ents = ev.byType.entity.map((e) => e.value)
  assert.ok(ents.includes('Science Museum') || ents.includes('Modern Art Museum') || ents.includes('Maria') || ents.includes('John'), '实体应包含专名：' + JSON.stringify(ents.slice(0, 8)))
  const attrs = ev.byType.attribution
  assert.ok(attrs.some((a) => a.speaker === 'user'), '应有 user 归属')
  assert.ok(attrs.some((a) => a.speaker === 'assistant'), '应有 assistant 归属')
  assert.ok(attrs.some((a) => /maria/i.test(a.speaker)), '应有 Maria said 归属：' + JSON.stringify(attrs.map((a) => a.speaker).slice(0, 10)))
  assert.ok(ev.byType.negation.some((n) => n.value === 'no longer' || n.value === 'used to'), '否定/限定')
  assert.ok(ev.byType.order.some((o) => ['earliest', 'latest', 'first', 'after'].includes(o.value)), '顺序词')
  assert.ok(ev.byType.comparison.length >= 1, '比较/最值')
  assert.ok(ev.rows.every((r) => r.quote && r.unitId), '每条证据带 quote + unitId')
})

test('H48 checklist：按问句类型出槽（count/list/order/who/when/yesno/pref/gap）', () => {
  const cCount = buildChecklist(Q.count)
  assert.equal(cCount.qtype, 'count'); assert.ok(cCount.slots.some((s) => s.id === 'count')); assert.ok(cCount.slots.some((s) => s.id === 'gap'))
  const cMulti = buildChecklist(Q.multi)
  assert.equal(cMulti.multiGold, true, 'attributes → 多金标'); assert.ok(cMulti.slots.some((s) => s.id === 'list'))
  const cOrder = buildChecklist(Q.order)
  assert.equal(cOrder.orderQ, true); assert.ok(cOrder.slots.some((s) => s.id === 'order'))
  const cWho = buildChecklist(Q.who)
  assert.equal(cWho.attrQ, true); assert.ok(cWho.slots.some((s) => s.id === 'who'))
  const cWhen = buildChecklist(Q.when)
  assert.ok(['when', 'what'].includes(cWhen.qtype)); assert.equal(cWhen.dateQ, true); assert.ok(cWhen.slots.some((s) => s.id === 'time'))
  const cYes = buildChecklist(Q.yesno)
  assert.equal(cYes.yesnoQ, true); assert.ok(cYes.slots.some((s) => s.id === 'yesno'))
  const cP = buildChecklist(Q.pref)
  assert.equal(cP.prefQ, true); assert.ok(cP.slots.some((s) => s.id === 'pref'))
  assert.ok(cMulti.slots.some((s) => s.id === 'conflict'))
})

test('H48 render：证据表+槽+规则；确定性；不含 gold/答案泄漏', () => {
  const b1 = renderSymbolic(Q.arithmetic, MEMS)
  const b2 = renderSymbolic(Q.arithmetic, MEMS)
  assert.equal(b1, b2, '确定性输出')
  assert.ok(b1.includes('[符号证据表'))
  assert.ok(b1.includes('[必答槽 checklist'))
  assert.ok(b1.includes('[单元索引]'))
  assert.ok(b1.includes('unit=#8'))
  assert.ok(!b1.includes('42 blue widgets'), '不得含题外/答案文本')
  assert.ok(b1.length < 20000, '块不应膨胀到 20KB+：' + b1.length)
  const m = b1.match(/\[日期\/时间\]/)
  assert.ok(m, '应含日期段')
})

test('H48 校验：数量题缺数字 → major count-missing；有数字 → 不报', () => {
  const bad = validateAnswer(Q.count, MEMS, '结论：我买了一些书。')
  assert.equal(bad.ok, false); assert.ok(bad.major.some((x) => x.code === 'count-missing'))
  const good = validateAnswer(Q.count, MEMS, '结论：2 本书，上周买的。依据：#12 “I bought 2 books last week.”')
  assert.equal(good.major.some((x) => x.code === 'count-missing'), false)
})

test('H48 校验：who 只写代词 → who-pronoun；写全名 → 不报', () => {
  const bad = validateAnswer(Q.who, MEMS, '结论：She said she loved it.')
  assert.ok(bad.major.some((x) => x.code === 'who-pronoun'), JSON.stringify(bad.major))
  const good = validateAnswer(Q.who, MEMS, '结论：Maria（my sister）说的。依据：#8 “My sister Maria said she loved the Egyptian exhibit.”')
  assert.equal(good.major.some((x) => x.code === 'who-pronoun'), false, JSON.stringify(good.major))
})

test('H48 校验：多金标只列 1 项 → list-thin；列多项 → 通过', () => {
  const bad = validateAnswer(Q.multi, MEMS, '结论：John is kind.')
  assert.ok(bad.major.some((x) => x.code === 'list-thin'), JSON.stringify(bad.major))
  const good = validateAnswer(Q.multi, MEMS, '结论：selfless, family-oriented, passionate, rational. 依据：#14')
  assert.equal(good.major.some((x) => x.code === 'list-thin'), false, JSON.stringify(good.major))
})

test('H48 校验：顺序题项数不足 → order-short；六项顺序 → 通过', () => {
  const bad = validateAnswer(Q.order, MEMS, '结论：Science Museum, Modern Art Museum.')
  assert.ok(bad.major.some((x) => x.code === 'order-short'), JSON.stringify(bad.major))
  const good = validateAnswer(Q.order, MEMS, '结论：A, B, C, D, E, F（从早到晚）。依据：…')
  assert.equal(good.major.some((x) => x.code === 'order-short'), false, JSON.stringify(good.major))
})

test('H48 校验：日期先后选反 → date-order-mismatch；选对 → 不报', () => {
  const bad = validateAnswer(Q.first, MEMS, '结论：The arrival of the new prime lens happened first. 依据：#13')
  assert.ok(bad.major.some((x) => x.code === 'date-order-mismatch'), JSON.stringify({ major: bad.major, checks: bad.checks.dateOrder }))
  const good = validateAnswer(Q.first, MEMS, '结论：The road trip to the coast happened first (2023-01-10)。依据：#13')
  assert.equal(good.major.some((x) => x.code === 'date-order-mismatch'), false, JSON.stringify(good.major))
})

test('H48 校验：算术/区间题数字不落候选 → warn；36 天 → 不报', () => {
  const bad = validateAnswer(Q.arithmetic, MEMS, '结论：30 天。')
  assert.ok(bad.warn.some((x) => x.code === 'number-not-grounded'), JSON.stringify(bad.warn))
  const good = validateAnswer(Q.arithmetic, MEMS, '结论：36 天（2023-02-20 − 2023-01-15 = 36 天）。依据：#8/#11')
  assert.equal(good.warn.some((x) => x.code === 'number-not-grounded'), false, JSON.stringify(good.warn))
  assert.equal(good.major.some((x) => ['arithmetic-missing', 'number-not-grounded'].includes(x.code)), false)
})

test('H48 校验：空答/是，否题缺判断；正常答通过', () => {
  const empty = validateAnswer(Q.when, MEMS, '   ')
  assert.ok(empty.major.some((x) => x.code === 'empty'))
  const ybad = validateAnswer(Q.yesno, MEMS, '结论：我上周买了书。')
  assert.ok(ybad.major.some((x) => x.code === 'yesno-missing'), JSON.stringify(ybad.major))
  const ygood = validateAnswer(Q.yesno, MEMS, '结论：Yes, I bought 2 books last week. 依据：#12')
  assert.equal(ygood.major.some((x) => x.code === 'yesno-missing'), false, JSON.stringify(ygood.major))
})

test('H48 汇总：symbolicSummary 给 stats/qtype/ok/major（纯函数，无网络）', () => {
  const s = symbolicSummary(Q.multi, MEMS, '结论：John is kind.')
  assert.equal(s.qtype, 'what'); assert.equal(s.multiGold, true)
  assert.ok(s.stats.entity >= 3); assert.equal(s.ok, false); assert.ok(s.major.includes('list-thin'))
})
