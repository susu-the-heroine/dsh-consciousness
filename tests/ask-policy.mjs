#!/usr/bin/env node
/**
 * 五态答法纯单测：answerPolicy / gapOfferFor / lockPair。
 *
 * 纯函数测试：不读盘、不落盘、不调模型、不碰真库、不进网络。
 * 跑：node tests/ask-policy.mjs
 */
import assert from 'node:assert/strict'
import { answerPolicy, gapOfferFor, lockPair, DEFAULTS, SLOT_DEFAULT_ASK } from '../lib/ask-policy.js'
import { pickDiverse } from '../lib/diversity.js'

const DAY = 24 * 60 * 60 * 1000
const NOW = Date.UTC(2026, 11, 26, 8, 0, 0) // 2026-12-26 16:00（+08）

const results = []
function t(name, fn) {
  try {
    fn()
    results.push({ name, ok: true })
    console.log('PASS ' + name)
  } catch (e) {
    results.push({ name, ok: false, e })
    console.log('FAIL ' + name + ' :: ' + (e && e.message ? e.message : e))
  }
}

/** 一张真库形状的卡（只留本策略用到的字段） */
function card(id, extra = {}) {
  return {
    id,
    title: '卡片' + id,
    text: '正文' + id,
    confidence: 0.85,
    born: 0,
    entities: [],
    conflictWith: [],
    ...extra,
  }
}

/** 检索结果 item：{p, score, hit, rel, why}（memory_search / inject 两种形状都认） */
function it(id, extra = {}, layer = {}) {
  return { p: card(id, extra), ...layer }
}

/** 默认带固定 now，测试里可覆盖 */
function ask(args) {
  return answerPolicy({ now: NOW, ...args })
}

function idsOf(pair) {
  return (pair || []).map((x) => x.id)
}

/** 常见问句：不带时间/谁/哪/什么，不容易误触缺槽 */
const Q = '手机那事'

/* ================================================================== */
/* 1. 直答与基础                                                       */
/* ================================================================== */

t('direct：单条高置信、无任何信号 → 直答，不附 ask/pair/note', () => {
  const p = card(1, { title: '手机落在出租车上了' })
  const r = ask({ query: Q, top: p, candidates: [p] })
  assert.equal(r.mode, 'direct')
  assert.equal(r.reason, 'direct')
  assert.equal(r.ask, undefined)
  assert.equal(r.pair, undefined)
  assert.equal(r.note, undefined)
  // T-P0-07：三态元记忆随结果带 meta（remembered/vague/none/need-slot/two-say）——旧断言只列 mode/reason
  assert.deepEqual(Object.keys(r).sort(), ['meta', 'mode', 'reason'])
  assert.ok(r.meta && typeof r.meta.state === 'string', 'meta.state 缺失')
})

t('direct：单条低检索分不自动软说/留空（弱信号要调用方传 opts.weak）', () => {
  const p = it(1, { title: '手机落在出租车上了' }, { score: 0.3, hit: 1 })
  const r = ask({ query: Q, top: p, candidates: [p] })
  assert.equal(r.mode, 'direct')
})

t('阈值边界：0.39 留空 / 0.40 软说 / 0.69 软说 / 0.70 直答', () => {
  const mk = (c) => card(1, { confidence: c, title: '手机落在出租车上了' })
  assert.equal(ask({ query: Q, top: mk(0.39) }).mode, 'hold')
  assert.equal(ask({ query: Q, top: mk(0.39) }).reason, 'low-conf')
  const mid1 = ask({ query: Q, top: mk(0.4) })
  assert.equal(mid1.mode, 'hedge')
  assert.equal(mid1.reason, 'mid-conf')
  assert.equal(ask({ query: Q, top: mk(0.69) }).reason, 'mid-conf')
  assert.equal(ask({ query: Q, top: mk(0.7) }).mode, 'direct')
})

t('无候选：无参数、空数组、null → hold / no-candidates', () => {
  for (const args of [{}, { candidates: [] }, { candidates: null }, { top: null, candidates: [] }]) {
    const r = ask({ query: Q, ...args })
    assert.equal(r.mode, 'hold', JSON.stringify(args))
    assert.equal(r.reason, 'no-candidates')
    assert.ok(r.note && r.note.includes('别补细节'), '留空要提醒别补细节')
    assert.equal(r.ask, undefined)
    assert.equal(r.pair, undefined)
  }
})

t('输入形态：纯 point、{p} item、top 不传自动取 candidates[0]', () => {
  const point = card(1, { title: '手机落在出租车上了' })
  assert.equal(ask({ query: Q, top: point }).mode, 'direct')
  assert.equal(ask({ query: Q, top: { p: point } }).mode, 'direct')
  assert.equal(ask({ query: Q, candidates: [point] }).mode, 'direct')
  // 同题近分对：top 不传时按 candidates 顺序取
  const i1 = it(1, { title: '手机落在出租车上' }, { score: 1.2 })
  const i2 = it(2, { title: '手机落在出租车上' }, { score: 1.05 })
  const r = ask({ query: Q, candidates: [i1, i2] })
  assert.equal(r.mode, 'two')
  assert.deepEqual(idsOf(r.pair), [1, 2])
})

t('输入形态：top 不在 candidates 最前 → 提到最前（top 永远是锚）', () => {
  const oldC = card(1, { title: '旧说法', supersededBy: 2 })
  const newC = card(2, { title: '新说法' })
  // candidates 里旧卡在前；但 top 显式给新卡 → 按新卡锚定（角色 new）
  const r = ask({ query: '现在怎么说的？', top: newC, candidates: [oldC, newC] })
  assert.equal(r.mode, 'direct')
  assert.equal(r.reason, 'direct-superseded')
  assert.ok(r.note.includes('旧说法是 #1'), '应把 top 当新卡')
})

t('输入形态：top 只传 point、candidates 是带分 item → 仍能把分数补回来', () => {
  const p1 = card(1, { title: '手机落在出租车上' })
  const p2 = card(2, { title: '手机落在出租车上' })
  const r = ask({ query: Q, top: p1, candidates: [{ p: p1, score: 1.2 }, { p: p2, score: 1.05 }] })
  assert.equal(r.mode, 'two')
  assert.deepEqual(idsOf(r.pair), [1, 2])
  assert.equal(r.pair[0].score, 1.2)
  assert.equal(r.pair[1].score, 1.05)
})

t('重复候选去重：不会把同一条配成一对', () => {
  const i1 = it(1, { title: '手机落在出租车上了' }, { score: 1.2 })
  const dup = it(1, { title: '手机落在出租车上了' }, { score: 1.19 })
  const i2 = it(2, { title: '手机落在出租车上了' }, { score: 1.05 })
  const r = ask({ query: Q, top: i1, candidates: [i1, dup, i2] })
  assert.equal(r.mode, 'two')
  assert.deepEqual(idsOf(r.pair), [1, 2])
})

t('纯函数：不改入参、不改候选对象、同一输入结果确定', () => {
  const p1 = card(1, { title: '手机落在出租车上', conflictWith: [{ id: 2 }] })
  const p2 = card(2, { title: '手机还在家里' })
  const input = {
    query: '我手机现在在哪',
    top: { p: p1, score: 1.2 },
    candidates: [{ p: p1, score: 1.2 }, { p: p2, score: 1.1 }],
    ambig: { kind: 'none', text: '' },
    opts: { offerLog: [{ at: NOW - 3 * DAY, id: 1, slot: 'when' }] },
    now: NOW,
  }
  const before = JSON.stringify(input)
  const r1 = answerPolicy(input)
  const r2 = answerPolicy(input)
  assert.equal(JSON.stringify(input), before, '入参被改了')
  assert.equal(JSON.stringify(r1), JSON.stringify(r2), '同一输入两次结果不一样')
  assert.equal(r1.mode, 'two')
})

t('不传 now 也能跑（缺槽冷却用 Date.now()，其余判定不受影响）', () => {
  const p = card(1, { title: '手机落在出租车上了' })
  const r = answerPolicy({ query: Q, top: p })
  assert.equal(r.mode, 'direct')
})

/* ================================================================== */
/* 2. hedge：软说                                                      */
/* ================================================================== */

t('hedge：待复核 → needs-review', () => {
  const r = ask({ query: Q, top: card(1, { needsReview: true }) })
  assert.equal(r.mode, 'hedge')
  assert.equal(r.reason, 'needs-review')
  assert.ok(r.note.includes('待复核'))
  assert.equal(r.ask, undefined)
  assert.equal(r.pair, undefined)
})

t('hedge：内容半信（0.4–0.7）→ mid-conf', () => {
  const r = ask({ query: Q, top: card(1, { confidence: 0.55 }) })
  assert.equal(r.mode, 'hedge')
  assert.equal(r.reason, 'mid-conf')
  assert.ok(r.note.includes('半信'))
})

t('hedge：问时间 + bornEstimated（无 when gap）→ time-estimated，不反问', () => {
  const p = card(1, { title: '那次打赌', bornEstimated: true, born: NOW - 2 * DAY })
  const r = ask({ query: '那次打赌是哪天？', top: p, candidates: [p] })
  assert.equal(r.mode, 'hedge')
  assert.equal(r.reason, 'time-estimated')
  assert.equal(r.ask, undefined)
  assert.ok(r.note.includes('时间估的'))
  assert.ok(r.note.includes('别报确切日子'))
})

t('hedge：问时间 + timeConfidence<0.5 → time-estimated（不靠 bornEstimated）', () => {
  const p = card(1, { title: '那次打赌', timeConfidence: 0.4, born: NOW - 2 * DAY })
  const r = ask({ query: '那次打赌是哪天？', top: p })
  assert.equal(r.mode, 'hedge')
  assert.equal(r.reason, 'time-estimated')
})

t('问时间但时间置信正常（0.6、非估）→ 不软说', () => {
  const p = card(1, { title: '那次打赌', timeConfidence: 0.6, born: NOW - 2 * DAY })
  const r = ask({ query: '那次打赌是哪天？', top: p })
  assert.equal(r.mode, 'direct')
})

t('result 问句不触发时间软说（「后来怎么处理的」不算问日期）', () => {
  const p = card(1, { title: '手机丢了', bornEstimated: true, born: NOW - 2 * DAY })
  const r = ask({ query: '我手机丢了之后怎么处理的？', top: p })
  assert.equal(r.mode, 'direct')
  assert.equal(r.ask, undefined)
})

t('hedge：弱检索 opts.weak=true → weak（默认文案）', () => {
  const r = ask({ query: Q, top: card(1), opts: { weak: true } })
  assert.equal(r.mode, 'hedge')
  assert.equal(r.reason, 'weak')
  assert.equal(r.note, '这条我对得不准，你自己再核一眼。')
})

t('hedge：weak 传字符串 / weakNote / uncNote → 沿用原文案，去外层括号', () => {
  const r1 = ask({ query: Q, top: card(1), opts: { weak: '\n（这条我对得不准，你自己再核一眼。）' } })
  assert.equal(r1.mode, 'hedge')
  assert.equal(r1.reason, 'weak')
  assert.equal(r1.note, '这条我对得不准，你自己再核一眼。')
  const r2 = ask({ query: Q, top: card(1), opts: { weakNote: '\n（这条我对得不准，你自己再核一眼。）' } })
  assert.equal(r2.reason, 'weak')
  assert.equal(r2.note, '这条我对得不准，你自己再核一眼。')
  const r3 = ask({ query: Q, top: card(1), opts: { uncNote: '（这条我没太大把握，你再确认一下。）' } })
  assert.equal(r3.reason, 'weak')
  assert.equal(r3.note, '这条我没太大把握，你再确认一下。')
})

t('hedge：问原话但没绑到用户原话 → no-quote；evidenceWho=user 才直接答', () => {
  const p = card(1, { title: '手机丢了' })
  const q = '手机丢了那事哪句原话？'
  const r1 = ask({ query: q, top: p })
  assert.equal(r1.mode, 'hedge')
  assert.equal(r1.reason, 'no-quote')
  assert.ok(r1.note.includes('不一定是原话'))
  const r2 = ask({ query: q, top: p, opts: { evidenceWho: 'user' } })
  assert.equal(r2.mode, 'direct')
  const r3 = ask({ query: q, top: p, opts: { evidenceWho: 'other' } })
  assert.equal(r3.mode, 'hedge')
  assert.equal(r3.reason, 'no-quote')
})

t('hedge 组合：待复核 + 半信 + 时间估 + 弱 → reason 取第一个，note 全带上', () => {
  const p = card(1, { title: '打赌', needsReview: true, confidence: 0.55, bornEstimated: true, born: NOW - 2 * DAY })
  const r = ask({ query: '那次打赌是哪天？', top: p, opts: { weak: true } })
  assert.equal(r.mode, 'hedge')
  assert.equal(r.reason, 'needs-review')
  assert.ok(r.note.includes('待复核'))
  assert.ok(r.note.includes('半信'))
  assert.ok(r.note.includes('时间估的'))
  assert.ok(r.note.includes('对得不准'))
})

t('hedge 组合：待复核 + 原话问句 → note 同时带待复核与原话提醒', () => {
  const p = card(1, { needsReview: true, title: '手机丢了' })
  const r = ask({ query: '手机丢了那事哪句原话？', top: p })
  assert.equal(r.mode, 'hedge')
  assert.equal(r.reason, 'needs-review')
  assert.ok(r.note.includes('待复核'))
  assert.ok(r.note.includes('不一定是原话'))
})

/* ================================================================== */
/* 3. ask：缺槽反问、冷却、次数                                         */
/* ================================================================== */

t('ask：when gap + hint → 只问这一句', () => {
  const p = card(1, { title: '即梦2.5打赌', gaps: [{ slot: 'when', hint: '那次打赌大概是哪天？' }] })
  const r = ask({ query: '打赌那事是哪天？', top: p, candidates: [p] })
  assert.equal(r.mode, 'ask')
  assert.equal(r.reason, 'gap-ask')
  assert.equal(r.ask, '那次打赌大概是哪天？')
  assert.equal(r.note, undefined)
  assert.equal(r.pair, undefined)
})

t('ask：when gap 没给 hint → 用默认句「大概哪天？」', () => {
  const p = card(1, { gaps: [{ slot: 'when' }] })
  const r = ask({ query: '那事是哪天？', top: p })
  assert.equal(r.mode, 'ask')
  assert.equal(r.ask, '大概哪天？')
})

t('ask：who / which / what / where 四种槽都能命中', () => {
  const cases = [
    ['who', '这是谁说的？', '谁跟你说的？'],
    ['which', '你说的是哪部？', '你说的是哪部手机？'],
    ['what', '后来买的是什么？', '具体是怎么一回事？'],
    ['where', '那东西在哪儿？', '在哪儿丢的？'],
  ]
  for (const [slot, q, hint] of cases) {
    const p = card(1, { gaps: [{ slot, hint }] })
    const r = ask({ query: q, top: p })
    assert.equal(r.mode, 'ask', slot)
    assert.equal(r.reason, 'gap-ask', slot)
    assert.equal(r.ask, hint, slot)
  }
})

t('ask：没问到那个槽就不问（result 问句 + when gap → 直答）', () => {
  const p = card(1, { title: '手机丢了', gaps: [{ slot: 'when', hint: '大概哪天？' }], bornEstimated: true, born: NOW - 2 * DAY })
  const r = ask({ query: '我手机丢了之后怎么处理的？', top: p })
  assert.equal(r.mode, 'direct')
  assert.equal(r.ask, undefined)
})

t('ask：问时间 + 估日期 + when gap → 问（不是 hedge）', () => {
  const p = card(1, { title: '打赌', bornEstimated: true, born: NOW - 2 * DAY, gaps: [{ slot: 'when', hint: '那次大概是哪天？' }] })
  const r = ask({ query: '打赌那事是哪天？', top: p })
  assert.equal(r.mode, 'ask')
  assert.equal(r.reason, 'gap-ask')
  assert.equal(r.ask, '那次大概是哪天？')
})

t('ask：低置信但缺槽可问 → 先问（问在留空之前）', () => {
  const p = card(1, { confidence: 0.25, gaps: [{ slot: 'when', hint: '大概哪天？' }] })
  const r = ask({ query: '那事是哪天？', top: p })
  assert.equal(r.mode, 'ask')
  assert.equal(r.ask, '大概哪天？')
})

t('ask：缺槽先于两说（有冲突但缺槽可问 → 先问一句）', () => {
  const a = card(1, { gaps: [{ slot: 'when', hint: '大概哪天？' }], gap: undefined, bornEstimated: true, conflictWith: [{ id: 2 }] })
  const b = card(2, { title: '另一种说法' })
  const r = ask({ query: '那事是哪天？', top: a, candidates: [a, b] })
  assert.equal(r.mode, 'ask')
  assert.equal(r.reason, 'gap-ask')
})

t('ask：歧义先于缺槽（ambig ask + when gap → ambig-ask）', () => {
  const p = card(1, { gaps: [{ slot: 'when', hint: '大概哪天？' }] })
  const r = ask({
    query: '那事是哪天？',
    top: p,
    ambig: { kind: 'ask', text: '你说的是哪部手机？' },
  })
  assert.equal(r.mode, 'ask')
  assert.equal(r.reason, 'ambig-ask')
  assert.equal(r.ask, '你说的是哪部手机？')
})

t('ask：歧义先于零命中（ambig ask + 无候选 → 仍问）', () => {
  const r = ask({ query: '我手机丢了那事是哪天？', ambig: { kind: 'ask', text: '问哪件？' } })
  assert.equal(r.mode, 'ask')
  assert.equal(r.reason, 'ambig-ask')
  assert.equal(r.ask, '问哪件？')
})

t('open 不算缺槽：open + 估日期问时间 → hedge，不是 ask；open 普通问句 → 直答', () => {
  const p1 = card(1, { open: true, bornEstimated: true, born: NOW - 2 * DAY })
  const r1 = ask({ query: '那事是哪天？', top: p1 })
  assert.equal(r1.mode, 'hedge')
  assert.equal(r1.reason, 'time-estimated')
  assert.equal(r1.ask, undefined)
  const p2 = card(2, { open: true })
  const r2 = ask({ query: Q, top: p2 })
  assert.equal(r2.mode, 'direct')
})

t('gapOfferFor：各槽默认句、hint 优先、返回只有 {slot, question}', () => {
  const queries = {
    when: '那事是哪天？',
    who: '这是谁说的？',
    which: '你说的是哪个？',
    what: '这具体是什么？',
    where: '在哪儿？',
  }
  for (const slot of Object.keys(SLOT_DEFAULT_ASK)) {
    const p = card(1, { gaps: [{ slot }] })
    const r = gapOfferFor(p, queries[slot], '', null, NOW)
    assert.deepEqual(r, { slot, question: SLOT_DEFAULT_ASK[slot] }, slot)
    assert.deepEqual(Object.keys(r).sort(), ['question', 'slot'], '别多带字段')
  }
  const hintP = card(2, { gaps: [{ slot: 'when', hint: '那次打赌大概是哪天？' }] })
  assert.deepEqual(gapOfferFor(hintP, '那事是哪天？', 'time', null, NOW), { slot: 'when', question: '那次打赌大概是哪天？' })
})

t('gapOfferFor：7 天内冷却 → null；满 7 天整 → 可再问；超过 7 天 → 可再问', () => {
  const p = card(1, { gaps: [{ slot: 'when', hint: '大概哪天？' }] })
  const q = '那事是哪天？'
  assert.equal(gapOfferFor(p, q, 'time', [{ at: NOW - 3 * DAY, id: 1, slot: 'when' }], NOW), null)
  assert.equal(gapOfferFor(p, q, 'time', [{ at: NOW - 6 * DAY - 23 * 3600 * 1000, id: 1, slot: 'when' }], NOW), null)
  assert.ok(gapOfferFor(p, q, 'time', [{ at: NOW - 7 * DAY, id: 1, slot: 'when' }], NOW), '刚好满 7 天应放行')
  assert.ok(gapOfferFor(p, q, 'time', [{ at: NOW - 8 * DAY, id: 1, slot: 'when' }], NOW))
})

t('gapOfferFor：同卡同槽最多 2 次；2 次后不再 offer；askMaxOffers 覆盖需走 answerPolicy', () => {
  const p = card(1, { gaps: [{ slot: 'which', hint: '哪部手机？' }] })
  const q = '你说的是哪部？'
  const two = [{ at: NOW - 30 * DAY, id: 1, slot: 'which' }, { at: NOW - 20 * DAY, id: 1, slot: 'which' }]
  assert.equal(gapOfferFor(p, q, '', two, NOW), null)
  // 只给 1 次旧记录 → 还能问第 2 次
  assert.ok(gapOfferFor(p, q, '', [{ at: NOW - 20 * DAY, id: 1, slot: 'which' }], NOW))
  // 1 次旧 + 1 次新 → 新记录在冷却里
  assert.equal(gapOfferFor(p, q, '', [{ at: NOW - 20 * DAY, id: 1, slot: 'which' }, { at: NOW - 2 * DAY, id: 1, slot: 'which' }], NOW), null)
})

t('gapOfferFor：不同槽 / 不同卡 / 无 id / 非数组 offerLog 不互相挡', () => {
  const p = card(1, { gaps: [{ slot: 'when', hint: '大概哪天？' }, { slot: 'which', hint: '哪部？' }] })
  const q = '那事是哪天？'
  assert.ok(gapOfferFor(p, q, 'time', [{ at: NOW - DAY, id: 1, slot: 'which' }], NOW), '不同槽不该挡')
  assert.ok(gapOfferFor(p, q, 'time', [{ at: NOW - DAY, id: 2, slot: 'when' }], NOW), '不同卡不该挡')
  for (const bad of [null, undefined, 'x', 42, {}]) {
    assert.ok(gapOfferFor(p, q, 'time', bad, NOW), '非数组应视为空')
  }
  const noId = card(undefined, { gaps: [{ slot: 'when' }] })
  assert.ok(gapOfferFor(noId, q, 'time', [{ at: NOW - DAY, id: 1, slot: 'when' }], NOW), '无 id 无法冷却，放行')
})

t('gapOfferFor：answered / cleared / resolved / answeredAt → 槽算答过了，不再问', () => {
  const p = card(1, { gaps: [{ slot: 'when', hint: '大概哪天？' }] })
  const q = '那事是哪天？'
  const base = { at: NOW - 30 * DAY, id: 1, slot: 'when' }
  for (const extra of [{ answered: true }, { cleared: true }, { resolved: true }, { answeredAt: NOW - 2 * DAY }]) {
    assert.equal(gapOfferFor(p, q, 'time', [{ ...base, ...extra }], NOW), null, JSON.stringify(extra))
  }
})

t('gapOfferFor：字符串 gaps、{p} 包装、字符串 id 都认', () => {
  const p = card(1, { gaps: ['when'] })
  assert.deepEqual(gapOfferFor({ p }, '那事是哪天？', 'time', null, NOW), { slot: 'when', question: '大概哪天？' })
  assert.equal(gapOfferFor(p, '那事是哪天？', 'time', [{ at: NOW - DAY, id: 1, slot: 'when' }], NOW), null)
  assert.equal(gapOfferFor(p, '那事是哪天？', 'time', [{ at: NOW - DAY, id: '1', slot: 'when' }], NOW), null)
  assert.deepEqual(gapOfferFor(p, '那事是哪天？', undefined, null, NOW), { slot: 'when', question: '大概哪天？' }, 'askType 不传自动判')
})

t('answerPolicy 缺槽冷却：不反问 → hedge / gap-cooldown；note 说清缺哪个槽', () => {
  const p = card(1, { title: '手机', gaps: [{ slot: 'which', hint: '哪部手机？' }] })
  const r = ask({
    query: '你说的是哪部？',
    top: p,
    opts: { offerLog: [{ at: NOW - 3 * DAY, id: 1, slot: 'which' }] },
  })
  assert.equal(r.mode, 'hedge')
  assert.equal(r.reason, 'gap-cooldown')
  assert.equal(r.ask, undefined)
  assert.ok(r.note.includes('缺「哪个」'))
  assert.ok(r.note.includes('之前问过'))
})

t('answerPolicy 到次数：不反问 → hedge / gap-limit；opts.askMaxOffers 可放宽', () => {
  const p = card(1, { title: '手机', gaps: [{ slot: 'which', hint: '哪部手机？' }] })
  const offers = [{ at: NOW - 30 * DAY, id: 1, slot: 'which' }, { at: NOW - 20 * DAY, id: 1, slot: 'which' }]
  const r = ask({ query: '你说的是哪部？', top: p, opts: { offerLog: offers } })
  assert.equal(r.mode, 'hedge')
  assert.equal(r.reason, 'gap-limit')
  assert.ok(r.note.includes('已经问满次数'))
  assert.equal(r.ask, undefined)
  const r2 = ask({ query: '你说的是哪部？', top: p, opts: { offerLog: offers, askMaxOffers: 3 } })
  assert.equal(r2.mode, 'ask')
  assert.equal(r2.ask, '哪部手机？')
})

t('answerPolicy 冷却 + 问时间估日期：仍不反问，reason=time-estimated，note 两条都带', () => {
  const p = card(1, { title: '打赌', bornEstimated: true, born: NOW - 2 * DAY, gaps: [{ slot: 'when', hint: '哪天的？' }] })
  const r = ask({
    query: '那次打赌是哪天？',
    top: p,
    opts: { offerLog: [{ at: NOW - 2 * DAY, id: 1, slot: 'when' }] },
  })
  assert.equal(r.mode, 'hedge')
  assert.equal(r.reason, 'time-estimated')
  assert.equal(r.ask, undefined)
  assert.ok(r.note.includes('时间估的'))
  assert.ok(r.note.includes('缺「哪天」'))
})

t('answerPolicy 低置信 + 冷却：留空，note 带缺槽说明', () => {
  const p = card(1, { confidence: 0.25, gaps: [{ slot: 'which', hint: '哪部？' }] })
  const r = ask({
    query: '你说的是哪部？',
    top: p,
    opts: { offerLog: [{ at: NOW - 2 * DAY, id: 1, slot: 'which' }] },
  })
  assert.equal(r.mode, 'hold')
  assert.equal(r.reason, 'low-conf')
  assert.ok(r.note.includes('存疑'))
  assert.ok(r.note.includes('缺「哪个」'))
})

t('纠错轮：不问缺槽；高置信 → direct', () => {
  const p = card(1, { title: '手机', gaps: [{ slot: 'which', hint: '哪部手机？' }] })
  const r = ask({ query: '你说的是哪部？', top: p, opts: { correcting: true } })
  assert.equal(r.mode, 'direct')
  assert.equal(r.ask, undefined)
})

t('纠错轮：低置信 + 缺槽 → 留空，且不再提缺槽追问', () => {
  const p = card(1, { confidence: 0.25, gaps: [{ slot: 'which', hint: '哪部手机？' }] })
  const r = ask({ query: '你说的是哪部？', top: p, opts: { correcting: true } })
  assert.equal(r.mode, 'hold')
  assert.equal(r.reason, 'low-conf')
  assert.equal(r.note, '这条我自己也存疑，不敢当答案。')
})

/* ================================================================== */
/* 4. two：未决冲突、同题近分对、pair lock 材料                          */
/* ================================================================== */

t('two：未决冲突 → two-conflict；pair 两条、top 在前、note 写清', () => {
  const a = card(1, { title: '手机借出去了', conflictWith: [{ id: 2, why: '说反了' }] })
  const b = card(2, { title: '手机还在家里' })
  const r = ask({ query: '手机现在在哪', top: a, candidates: [a, b] })
  assert.equal(r.mode, 'two')
  assert.equal(r.reason, 'two-conflict')
  assert.equal(r.ask, undefined)
  assert.deepEqual(idsOf(r.pair), [1, 2])
  assert.equal(r.pair[0].title, '手机借出去了')
  assert.equal(r.pair[1].title, '手机还在家里')
  assert.ok(r.note.includes('两种说法'))
  assert.ok(r.note.includes('#1') && r.note.includes('#2'))
  assert.ok(r.note.includes('别替用户定'))
})

t('two：更正对 → 仍摆两条，但提示给更正后说法倾向', () => {
  const a = card(1, { title: '他骂我一顿，是为了测这条线', conflictWith: [{ id: 2, why: '说反了' }] })
  const b = card(2, { title: '更正：那不是测试，他是真火' })
  const r = ask({ query: '他骂我是专门测试还是真火', top: a, candidates: [a, b] })
  assert.equal(r.mode, 'two')
  assert.equal(r.reason, 'two-conflict')
  assert.ok(r.note.includes('更正'))
  assert.ok(r.note.includes('给倾向'))
  assert.ok(!r.note.includes('别替用户定'))
})

t('two：冲突对在第三位 → pair 把它锁进来（pair[0] 仍是 top1）', () => {
  const a = card(1, { conflictWith: [{ id: 3 }] })
  const b = card(2)
  const c = card(3, { title: '对不上的那条' })
  const d = card(4)
  const r = ask({ query: Q, top: a, candidates: [a, b, c, d] })
  assert.equal(r.mode, 'two')
  assert.equal(r.reason, 'two-conflict')
  assert.deepEqual(idsOf(r.pair), [1, 3])
  assert.ok(r.note.includes('#3'))
})

t('two：单边冲突（对方指着 top1）也认', () => {
  const a = card(1)
  const b = card(2, { conflictWith: [{ id: 1 }] })
  const r = ask({ query: Q, top: a, candidates: [a, b] })
  assert.equal(r.mode, 'two')
  assert.equal(r.reason, 'two-conflict')
  assert.deepEqual(idsOf(r.pair), [1, 2])
})

t('two：已解决的冲突不算未决冲突（resolved:true → 不 two）', () => {
  const a = card(1, { conflictWith: [{ id: 2, resolved: true }] })
  const b = card(2)
  const r = ask({ query: Q, top: a, candidates: [a, b] })
  assert.equal(r.mode, 'direct')
  assert.equal(r.reason, 'direct')
})

t('two：冲突对不在候选里 → 不硬两说，降 hedge / conflict-unpaired', () => {
  const a = card(1, { conflictWith: [{ id: 9 }] })
  const b = card(2)
  const r = ask({ query: Q, top: a, candidates: [a, b] })
  assert.equal(r.mode, 'hedge')
  assert.equal(r.reason, 'conflict-unpaired')
  assert.ok(r.note.includes('#9'))
  assert.ok(r.note.includes('别把它当定论'))
  assert.equal(r.pair, undefined)
})

t('two：高分同题接近对（分差 0.125）→ two-near-pair', () => {
  const i1 = it(1, { title: '手机落在出租车上' }, { score: 1.2, hit: 5 })
  const i2 = it(2, { title: '手机落在出租车上' }, { score: 1.05, hit: 4 })
  const r = ask({ query: Q, top: i1, candidates: [i1, i2] })
  assert.equal(r.mode, 'two')
  assert.equal(r.reason, 'two-near-pair')
  assert.deepEqual(idsOf(r.pair), [1, 2])
  assert.ok(r.note.includes('两条都像（同题）'))
  assert.ok(r.note.includes('别硬选一边'))
})

t('two：同题两条 0.85 分（0.85 / 0.80）→ two（pairMinScore 边界）', () => {
  const i1 = it(1, { title: '手机落在出租车上' }, { score: 0.85, rel: 0.88 })
  const i2 = it(2, { title: '手机落在出租车上' }, { score: 0.8, rel: 0.8 })
  const r = ask({ query: Q, top: i1, candidates: [i1, i2] })
  assert.equal(r.mode, 'two')
  assert.equal(r.reason, 'two-near-pair')
})

t('two：分差 0.25 > 0.2 → 不 two（不同分差放行）', () => {
  const i1 = it(1, { title: '手机落在出租车上' }, { score: 2.0 })
  const i2 = it(2, { title: '手机落在出租车上' }, { score: 1.5 })
  const r = ask({ query: Q, top: i1, candidates: [i1, i2] })
  assert.equal(r.mode, 'direct')
})

t('two：pairMargin 可由 opts 覆盖（0.05 不 two / 0.15 two）', () => {
  const i1 = it(1, { title: '手机落在出租车上' }, { score: 1.2 })
  const i2 = it(2, { title: '手机落在出租车上' }, { score: 1.05 })
  assert.equal(ask({ query: Q, top: i1, candidates: [i1, i2], opts: { pairMargin: 0.05 } }).mode, 'direct')
  assert.equal(ask({ query: Q, top: i1, candidates: [i1, i2], opts: { pairMargin: 0.15 } }).mode, 'two')
})

t('two：低分同题不算「高分」→ 不 two（opts.weak 时降为 hedge / weak）', () => {
  const i1 = it(1, { title: '手机落在出租车上' }, { score: 0.6 })
  const i2 = it(2, { title: '手机落在出租车上' }, { score: 0.55 })
  assert.equal(ask({ query: Q, top: i1, candidates: [i1, i2] }).mode, 'direct')
  const r = ask({ query: Q, top: i1, candidates: [i1, i2], opts: { weak: true } })
  assert.equal(r.mode, 'hedge')
  assert.equal(r.reason, 'weak')
})

t('two：第二条不信任（conf 0.5）→ 不 two', () => {
  const i1 = it(1, { title: '手机落在出租车上' }, { score: 1.2 })
  const i2 = it(2, { title: '手机落在出租车上', confidence: 0.5 }, { score: 1.1 })
  const r = ask({ query: Q, top: i1, candidates: [i1, i2] })
  assert.equal(r.mode, 'direct')
})

t('two：不同题却分差小 → 不 two（不能只靠分差）', () => {
  const i1 = it(1, { title: '周末去爬山' }, { score: 1.2 })
  const i2 = it(2, { title: '手机落在出租车上' }, { score: 1.16 })
  const r = ask({ query: Q, top: i1, candidates: [i1, i2] })
  assert.equal(r.mode, 'direct')
})

t('two：同 factKey 近分 → two-near-pair（note 标同一个事实键）', () => {
  const i1 = it(1, { title: '手机甲', factKey: 'phone.where' }, { score: 1.2 })
  const i2 = it(2, { title: '手机乙', factKey: 'phone.where' }, { score: 1.1 })
  const r = ask({ query: Q, top: i1, candidates: [i1, i2] })
  assert.equal(r.mode, 'two')
  assert.equal(r.reason, 'two-near-pair')
  assert.ok(r.note.includes('同一个事实键'))
})

t('two：同实体有稀有度门槛（无 df 要 ≥2；有 df 要稀有；高频词不 two）', () => {
  const mk = (e1, e2, layer1, layer2) => {
    const a = it(1, { title: '手机甲', entities: e1 }, layer1 || { score: 1.2 })
    const b = it(2, { title: '手机乙', entities: e2 }, layer2 || { score: 1.1 })
    return ask({ query: Q, top: a, candidates: [a, b] })
  }
  // 1 个共同实体、没传词频 → 不 two
  assert.equal(mk(['手机'], ['手机']).mode, 'direct')
  // 2 个共同实体、没传词频 → two
  const rTwo = mk(['手机', '出租车'], ['手机', '出租车'])
  assert.equal(rTwo.mode, 'two')
  assert.ok(rTwo.note.includes('（同实体）'), '没传词频不点名高频实体')
  // 传了词频：1 个稀有共同实体就够
  const a = it(1, { title: '手机甲', entities: ['手机'] }, { score: 1.2 })
  const b = it(2, { title: '手机乙', entities: ['手机'] }, { score: 1.1 })
  const rRare = ask({ query: Q, top: a, candidates: [a, b], opts: { entityDf: (e) => (e === '手机' ? 3 : 50) } })
  assert.equal(rRare.mode, 'two')
  assert.equal(rRare.reason, 'two-near-pair')
  assert.ok(rRare.note.includes('同实体：手机'), '传了词频要报稀有实体名')
  // 高频共同实体（df 59）不算
  const rHot = ask({ query: Q, top: a, candidates: [a, b], opts: { entityDf: new Map([['手机', 59]]) } })
  assert.equal(rHot.mode, 'direct')
  // 2 个共同实体但词频都高 → 传了 df 就不再退回「数量」口径
  const a2 = it(1, { title: '手机甲', entities: ['手机', '出租车'] }, { score: 1.2 })
  const b2 = it(2, { title: '手机乙', entities: ['手机', '出租车'] }, { score: 1.1 })
  const rHot2 = ask({ query: Q, top: a2, candidates: [a2, b2], opts: { entityDf: { 手机: 80, 出租车: 90 } } })
  assert.equal(rHot2.mode, 'direct')
})

t('two：已解决的冲突边仍算「同题接近对」里的相关线索', () => {
  const i1 = it(1, { title: '手机落在出租车上', conflictWith: [{ id: 2, resolved: true }] }, { score: 1.2 })
  const i2 = it(2, { title: '手机落在出租车上' }, { score: 1.05 })
  const r = ask({ query: Q, top: i1, candidates: [i1, i2] })
  assert.equal(r.mode, 'two')
  assert.equal(r.reason, 'two-near-pair')
  assert.ok(r.note.includes('有冲突边'))
})

t('two：pairEntity=false 整条关掉同实体线索（宁可少 two）', () => {
  const a = it(1, { title: '手机甲', entities: ['手机', '出租车'] }, { score: 1.2 })
  const b = it(2, { title: '手机乙', entities: ['手机', '出租车'] }, { score: 1.1 })
  assert.equal(ask({ query: Q, top: a, candidates: [a, b] }).mode, 'two')
  assert.equal(ask({ query: Q, top: a, candidates: [a, b], opts: { pairEntity: false } }).mode, 'direct')
  // 同题/同 factKey 不归 pairEntity 管
  const c = it(3, { title: '手机落在出租车上' }, { score: 1.2 })
  const d = it(4, { title: '手机落在出租车上' }, { score: 1.1 })
  assert.equal(ask({ query: Q, top: c, candidates: [c, d], opts: { pairEntity: false } }).mode, 'two')
})

t('two：没有检索分就没法判「接近」→ 不 two', () => {
  const i1 = it(1, { title: '手机落在出租车上' })
  const i2 = it(2, { title: '手机落在出租车上' })
  const r = ask({ query: Q, top: i1, candidates: [i1, i2] })
  assert.equal(r.mode, 'direct')
})

t('two：confHigh 覆盖 0.9 → 0.85 的卡不算高信任，降为 hedge / mid-conf', () => {
  const i1 = it(1, { title: '手机落在出租车上' }, { score: 1.2 })
  const i2 = it(2, { title: '手机落在出租车上' }, { score: 1.05 })
  const r = ask({ query: Q, top: i1, candidates: [i1, i2], opts: { confHigh: 0.9 } })
  assert.equal(r.mode, 'hedge')
  assert.equal(r.reason, 'mid-conf')
})

t('顺序：冲突/近分对在低置信、弱检索之前（报告 2.3）', () => {
  const a = card(1, { confidence: 0.25, conflictWith: [{ id: 2 }] })
  const b = card(2)
  assert.equal(ask({ query: Q, top: a, candidates: [a, b] }).mode, 'two')
  const i1 = it(1, { title: '手机落在出租车上' }, { score: 1.2 })
  const i2 = it(2, { title: '手机落在出租车上' }, { score: 1.05 })
  const r = ask({ query: Q, top: i1, candidates: [i1, i2], opts: { weak: true } })
  assert.equal(r.mode, 'two')
  assert.equal(r.reason, 'two-near-pair')
})

t('two：rel / hit 兜底当分差（searchlog 的 rel 形状、注入的 hit 形状）', () => {
  const r1 = ask({
    query: Q,
    top: { p: card(1, { title: '手机落在出租车上' }), rel: 0.88 },
    candidates: [{ p: card(1, { title: '手机落在出租车上' }), rel: 0.88 }, { p: card(2, { title: '手机落在出租车上' }), rel: 0.8 }],
  })
  assert.equal(r1.mode, 'two')
  const r2 = ask({
    query: Q,
    top: { p: card(1, { title: '手机落在出租车上' }), hit: 2.4 },
    candidates: [{ p: card(1, { title: '手机落在出租车上' }), hit: 2.4 }, { p: card(2, { title: '手机落在出租车上' }), hit: 2.2 }],
  })
  assert.equal(r2.mode, 'two')
})

/* ================================================================== */
/* 5. 旧说法 / 改口                                                     */
/* ================================================================== */

const OLD_BORN = Date.UTC(2026, 10, 2)
const NEW_BORN = Date.UTC(2026, 11, 20)
function oldCard(extra = {}) {
  return card(1, { title: '手机借出去了', supersededBy: 2, born: OLD_BORN, ...extra })
}
function newCard(extra = {}) {
  return card(2, { title: '手机还在家里', born: NEW_BORN, ...extra })
}

t('旧说法：top1 是旧卡 + 问「当时」→ direct + 旧说法说明，不锁 pair', () => {
  const r = ask({ query: '当时手机是怎么说的？', top: oldCard(), candidates: [oldCard(), newCard()] })
  assert.equal(r.mode, 'direct')
  assert.equal(r.reason, 'direct-superseded')
  assert.equal(r.pair, undefined)
  assert.ok(r.note.includes('问的是当时'))
  assert.ok(r.note.includes('#2'))
  assert.ok(r.note.includes('手机还在家里'))
})

t('旧说法：top1 是旧卡 + 问「现在」→ direct + 提醒别拿旧的当现在', () => {
  const r = ask({ query: '现在手机是怎么说的？', top: oldCard(), candidates: [oldCard(), newCard()] })
  assert.equal(r.mode, 'direct')
  assert.equal(r.reason, 'direct-superseded')
  assert.ok(r.note.includes('旧说法'))
  assert.ok(r.note.includes('别拿旧的当现在'))
  assert.ok(r.note.includes('#2'))
})

t('旧说法：top1 是旧卡 + 新卡没翻到 + 问「现在」→ direct 并说明新的没翻到', () => {
  const r = ask({ query: '现在手机是怎么说的？', top: oldCard(), candidates: [oldCard()] })
  assert.equal(r.mode, 'direct')
  assert.equal(r.reason, 'direct-superseded')
  assert.ok(r.note.includes('#2'))
  assert.ok(r.note.includes('新的那条没翻到'))
})

t('改口：intent 判断不出来 + 旧卡顶头 → two-superseded（pair 两条）', () => {
  const r = ask({ query: '手机那事是怎么说的？', top: oldCard(), candidates: [oldCard(), newCard()] })
  assert.equal(r.mode, 'two')
  assert.equal(r.reason, 'two-superseded')
  assert.deepEqual(idsOf(r.pair), [1, 2])
  assert.ok(r.note.includes('以前是 #1'))
  assert.ok(r.note.includes('后来改成 #2'))
  assert.ok(r.note.includes('别把旧的当现在'))
})

t('改口：intent 判断不出来 + 新卡没翻到 → hedge / superseded-unpaired', () => {
  const r = ask({ query: '手机那事是怎么说的？', top: oldCard(), candidates: [oldCard()] })
  assert.equal(r.mode, 'hedge')
  assert.equal(r.reason, 'superseded-unpaired')
  assert.equal(r.pair, undefined)
  assert.ok(r.note.includes('新的那条没翻到'))
})

t('改口：top1 是新卡、旧卡在第 2、问「现在」→ direct + 旧说法说明', () => {
  const r = ask({ query: '现在手机是怎么说的？', top: newCard(), candidates: [newCard(), oldCard()] })
  assert.equal(r.mode, 'direct')
  assert.equal(r.reason, 'direct-superseded')
  assert.equal(r.pair, undefined)
  assert.ok(r.note.includes('改过口之后的说法'))
  assert.ok(r.note.includes('旧说法是 #1'))
  assert.ok(!r.note.includes('手机借出去了'), '当前态 note 不带旧标题')
})

t('改口：top1 是新卡、旧卡在第 2、intent 不明 → 默认当前 direct（旧说法在 note）', () => {
  const r = ask({ query: '手机那事是怎么说的？', top: newCard(), candidates: [newCard(), oldCard()] })
  assert.equal(r.mode, 'direct')
  assert.equal(r.reason, 'direct-superseded')
  assert.equal(r.pair, undefined)
  assert.ok(r.note.includes('改过口之后的说法'))
  assert.ok(r.note.includes('旧说法是 #1'))
})

t('改口：top1 是新卡、旧卡在第 2、问「当时」→ two + pair lock（把旧卡带进上下文）', () => {
  const r = ask({ query: '当时手机是怎么说的？', top: newCard(), candidates: [newCard(), oldCard()] })
  assert.equal(r.mode, 'two')
  assert.equal(r.reason, 'two-superseded')
  assert.deepEqual(idsOf(r.pair), [2, 1])
  assert.ok(r.note.includes('问的是当时'))
  assert.ok(r.note.includes('旧说法是 #1'))
  assert.ok(r.note.includes('按当时那条说'))
})

t('改口：top1 是新卡（supersedes 指旧卡）、旧卡没翻到 + 问「当时」→ hedge / superseded-unpaired', () => {
  const p = card(2, { title: '手机还在家里', supersedes: 1, born: NEW_BORN })
  const r = ask({ query: '当时手机是怎么说的？', top: p, candidates: [p] })
  assert.equal(r.mode, 'hedge')
  assert.equal(r.reason, 'superseded-unpaired')
  assert.ok(r.note.includes('当时那版没翻到'))
})

t('改口：top1 是新卡（supersedes 指旧卡）、旧卡没翻到 + 问「现在」→ direct + 说明之前的没翻到', () => {
  const p = card(2, { title: '手机还在家里', supersedes: 1, born: NEW_BORN })
  const r = ask({ query: '现在手机是怎么说的？', top: p, candidates: [p] })
  assert.equal(r.mode, 'direct')
  assert.equal(r.reason, 'direct-superseded')
  assert.ok(r.note.includes('之前的说法没翻到'))
})

t('改口：按报告 2.3 顺序，intent 明确先于低置信/待复核（direct + 旧说法说明）', () => {
  const low = ask({ query: '当时手机是怎么说的？', top: oldCard({ confidence: 0.25 }), candidates: [oldCard({ confidence: 0.25 }), newCard()] })
  assert.equal(low.mode, 'direct')
  assert.equal(low.reason, 'direct-superseded')
  const nr = ask({ query: '现在手机是怎么说的？', top: oldCard({ needsReview: true }), candidates: [oldCard({ needsReview: true }), newCard()] })
  assert.equal(nr.mode, 'direct')
  assert.equal(nr.reason, 'direct-superseded')
})

t('改口 + ambig guess：direct-superseded 的 note 并进「先答 A 另报 B」', () => {
  const ambig = { kind: 'guess', text: '（我按「手机还在家里」答的。还有一件「手机借出去了」——要是问那件，说一声。）' }
  const r = ask({
    query: '现在手机是怎么说的？',
    top: oldCard(),
    candidates: [oldCard(), newCard()],
    ambig,
  })
  assert.equal(r.mode, 'direct')
  assert.equal(r.reason, 'direct-superseded')
  assert.ok(r.note.includes('旧说法'))
  assert.ok(r.note.includes('我按「手机还在家里」答的'))
})

t('改口 intent 自动判：不传 intent，问句含「当时」→ direct-superseded；「现在」「当时」都有 → two', () => {
  const r1 = ask({ query: '当时手机是怎么说的？', top: oldCard(), candidates: [oldCard(), newCard()] })
  assert.equal(r1.mode, 'direct')
  assert.equal(r1.reason, 'direct-superseded')
  const r2 = ask({ query: '现在和当时手机分别是怎么说的？', top: oldCard(), candidates: [oldCard(), newCard()] })
  assert.equal(r2.mode, 'two')
  assert.equal(r2.reason, 'two-superseded')
})

/* ================================================================== */
/* 6. ambig：歧义反问 / 先答 A 另报 B                                   */
/* ================================================================== */

t('ambig ask：两件一样新 → 只问这一句，且优先于冲突', () => {
  const a = card(1, { conflictWith: [{ id: 2 }] })
  const b = card(2)
  const ambig = { kind: 'ask', text: '你说的这个，手机名下 2 件都对得上：A、B。\n问哪件？' }
  const r = ask({ query: '我手机丢了那事', top: a, candidates: [a, b], ambig })
  assert.equal(r.mode, 'ask')
  assert.equal(r.reason, 'ambig-ask')
  assert.equal(r.ask, ambig.text)
  assert.equal(r.pair, undefined)
})

t('ambig guess：先答 A 另报 B → hedge / ambig-guess，原说明进了 note', () => {
  const ambig = { kind: 'guess', text: '（我按「新手机」答的。手机那儿还有一件「旧手机」——要是问那件，说一声。）' }
  const r = ask({ query: '我手机丢了那事', top: card(2, { title: '新手机' }), candidates: [card(2, { title: '新手机' })], ambig })
  assert.equal(r.mode, 'hedge')
  assert.equal(r.reason, 'ambig-guess')
  assert.equal(r.note, ambig.text)
  assert.equal(r.ask, undefined)
})

t('ambig guess + 待复核 → hedge / needs-review，说明里两样都带', () => {
  const ambig = { kind: 'guess', text: '（我按「新手机」答的。还有一件「旧手机」。）' }
  const p = card(2, { title: '新手机', needsReview: true })
  const r = ask({ query: '手机那事', top: p, candidates: [p], ambig })
  assert.equal(r.mode, 'hedge')
  assert.equal(r.reason, 'needs-review')
  assert.ok(r.note.includes('待复核'))
  assert.ok(r.note.includes('我按「新手机」答的'))
})

t('ambig guess + 低置信 → 留空（不按 A 答）', () => {
  const ambig = { kind: 'guess', text: '（我按「新手机」答的。还有一件「旧手机」。）' }
  const p = card(2, { title: '新手机', confidence: 0.25 })
  const r = ask({ query: '手机那事', top: p, candidates: [p], ambig })
  assert.equal(r.mode, 'hold')
  assert.equal(r.reason, 'low-conf')
})

t('ambig guess + 冲突 → two 优先，note 不混歧义说明', () => {
  const ambig = { kind: 'guess', text: '（我按「新手机」答的。还有一件「旧手机」。）' }
  const a = card(1, { title: '借出去了', conflictWith: [{ id: 2 }] })
  const b = card(2, { title: '还在家里' })
  const r = ask({ query: '手机那事', top: a, candidates: [a, b], ambig })
  assert.equal(r.mode, 'two')
  assert.equal(r.reason, 'two-conflict')
  assert.ok(!r.note.includes('我按'))
})

/* ================================================================== */
/* 7. 硬闸 / hold                                                       */
/* ================================================================== */

t('硬闸：notRecorded / knownNoDetail → hold，沿用原文案（note 不写）', () => {
  for (const gate of ['notRecorded', { kind: 'knownNoDetail' }]) {
    const r = ask({ query: Q, top: card(1), candidates: [card(1)], opts: { gate } })
    assert.equal(r.mode, 'hold')
    assert.ok(String(r.reason).startsWith('gate:'))
    assert.equal(r.note, undefined)
    assert.equal(r.ask, undefined)
    assert.equal(r.pair, undefined)
  }
  assert.equal(ask({ query: Q, opts: { gate: 'notRecorded' } }).reason, 'gate:notRecorded')
})

t('硬闸：confirm 问句 → ask，把原话术带回来；无原文案也返回 ask', () => {
  const r1 = ask({ query: Q, opts: { gate: { kind: 'confirm', question: '你说的是不是《手机》？' } }, candidates: [] })
  assert.equal(r1.mode, 'ask')
  assert.equal(r1.reason, 'gate:confirm')
  assert.equal(r1.ask, '你说的是不是《手机》？')
  assert.equal(r1.note, undefined)
  const r2 = ask({ query: Q, opts: { gate: { kind: 'confirm' } }, candidates: [] })
  assert.equal(r2.mode, 'ask')
  assert.equal(r2.ask, undefined)
})

t('硬闸：未知 kind 一律 fail closed → hold', () => {
  const r = ask({ query: Q, top: card(1), opts: { gate: { kind: 'weird' } } })
  assert.equal(r.mode, 'hold')
  assert.equal(r.reason, 'gate:weird')
})

t('hold：低置信优先于待复核、时间估、歧义猜测', () => {
  const p = card(1, { confidence: 0.25, needsReview: true, bornEstimated: true, born: NOW - 2 * DAY })
  const r = ask({ query: '那事是哪天？', top: p })
  assert.equal(r.mode, 'hold')
  assert.equal(r.reason, 'low-conf')
  assert.equal(r.ask, undefined)
  const r2 = ask({ query: '那事是哪天？', top: p, ambig: { kind: 'guess', text: '（按 A 答的。）' } })
  assert.equal(r2.mode, 'hold')
  assert.equal(r2.reason, 'low-conf')
})

t('顺序：未配对冲突在低置信之前（冲突警告优先）', () => {
  const a = card(1, { confidence: 0.25, conflictWith: [{ id: 9 }] })
  const r = ask({ query: Q, top: a, candidates: [a] })
  assert.equal(r.mode, 'hedge')
  assert.equal(r.reason, 'conflict-unpaired')
})

t('只有一条 top + 未配对冲突 → hedge / conflict-unpaired（不是零候选）', () => {
  const r = ask({ query: Q, top: card(1, { conflictWith: [{ id: 9 }] }) })
  assert.equal(r.mode, 'hedge')
  assert.equal(r.reason, 'conflict-unpaired')
  assert.equal(ask({ query: Q }).reason, 'no-candidates')
})

/* ================================================================== */
/* 8. pair lock（lockPair）                                             */
/* ================================================================== */

t('pair lock：pickDiverse(limit=1) 丢掉第二条后，lockPair 仍给出两条', () => {
  const i1 = it(1, { title: '手机落在出租车上' }, { score: 1.2, hit: 5 })
  const i2 = it(2, { title: '手机落在出租车上' }, { score: 1.05, hit: 4 })
  const picked = pickDiverse([i1, i2], 1, 3, 0.6)
  assert.equal(picked.length, 1, '前置：pickDiverse 本来只留 1 条')
  const pol = ask({ query: Q, top: i1, candidates: [i1, i2] })
  assert.equal(pol.mode, 'two')
  const locked = lockPair(picked, pol.pair, 1, [i1, i2])
  assert.deepEqual(locked.map((x) => x.p.id), [1, 2], 'limit=1 时 two 仍给 2 条')
  assert.ok(locked.every((x) => x && x.p && x.p.id), '补回的是原 item（带 p）')
})

t('pair lock：pair 已在列表里不重复；顺序保持', () => {
  const i1 = it(1, { title: '手机落在出租车上' }, { score: 1.2 })
  const i2 = it(2, { title: '手机落在出租车上' }, { score: 1.05 })
  const out = lockPair([i1, i2], idsOf(ask({ query: Q, top: i1, candidates: [i1, i2] }).pair).map((id) => ({ id })), 2, [i1, i2])
  assert.deepEqual(out.map((x) => x.p.id), [1, 2])
})

t('pair lock：尾巴非 pair 让位；补回的是 pool 里的原 item', () => {
  const c1 = it(1, { title: '甲' }, { score: 3 })
  const c2 = it(2, { title: '乙' }, { score: 2 })
  const c3 = it(3, { title: '丙' }, { score: 1 })
  const c4 = it(4, { title: '丁' }, { score: 0.5 })
  const out = lockPair([c1, c2, c3], [{ id: 1 }, { id: 4 }], 3, [c1, c2, c3, c4])
  assert.deepEqual(out.map((x) => x.p.id), [1, 2, 4])
  assert.equal(out[2], c4, '应补回 pool 里的原 item')
})

t('pair lock：空列表 + pool → 按 pair 顺序补回；不传 pool 放原 pair 元素', () => {
  const c1 = it(1), c2 = it(2)
  const out = lockPair([], [{ id: 2 }, { id: 1 }], 1, [c1, c2])
  assert.deepEqual(out.map((x) => x.p.id), [2, 1], '按 pair 顺序')
  const raw = lockPair([], [{ id: 7, title: '七' }], 1)
  assert.deepEqual(raw, [{ id: 7, title: '七' }])
})

t('pair lock：不改入参；空 pair 返回原样拷贝', () => {
  const c1 = it(1), c2 = it(2)
  const list = [c1]
  const pool = [c1, c2]
  const before = JSON.stringify([list, pool])
  lockPair(list, [{ id: 1 }, { id: 2 }], 1, pool)
  assert.equal(JSON.stringify([list, pool]), before, '入参被改了')
  const out = lockPair(list, [], 2)
  assert.notEqual(out, list)
  assert.deepEqual(out, list)
})

/* ================================================================== */
/* 9. 默认值与接口面                                                    */
/* ================================================================== */

t('DEFAULTS 与报告口径一致，且不依赖 tuning.js', () => {
  assert.equal(DEFAULTS.confMid, 0.4)
  assert.equal(DEFAULTS.confHigh, 0.7)
  assert.equal(DEFAULTS.timeConfMin, 0.5)
  assert.equal(DEFAULTS.pairMargin, 0.2)
  assert.equal(DEFAULTS.pairMinScore, 0.7)
  assert.equal(DEFAULTS.pairTitleSim, 0.6)
  assert.equal(DEFAULTS.askCooldownMs, 7 * DAY)
  assert.equal(DEFAULTS.askMaxOffers, 2)
  assert.deepEqual(Object.keys(SLOT_DEFAULT_ASK).sort(), ['what', 'when', 'where', 'which', 'who'])
})

t('接口面：只返回允许的字段；ask 只在 ask 态、pair 只在 two 态', () => {
  const cases = [
    ask({ query: Q, top: card(1) }),
    ask({ query: '那事是哪天？', top: card(1, { gaps: [{ slot: 'when' }] }) }),
    ask({ query: Q, top: card(1, { needsReview: true }) }),
    ask({ query: Q, top: card(1, { conflictWith: [{ id: 2 }] }), candidates: [card(1, { conflictWith: [{ id: 2 }] }), card(2)] }),
    ask({ query: Q }),
  ]
  for (const r of cases) {
    assert.ok(['direct', 'hedge', 'two', 'ask', 'hold'].includes(r.mode))
    for (const k of Object.keys(r)) assert.ok(['mode', 'reason', 'ask', 'pair', 'note', 'meta'].includes(k), '多了字段 ' + k)
    if (r.mode === 'ask') assert.ok(r.ask === undefined || typeof r.ask === 'string')
    if (r.mode !== 'ask') assert.equal(r.ask, undefined, '非 ask 不该带 ask')
    if (r.mode === 'two') assert.equal(r.pair.length, 2, 'two 必须给两条')
    else assert.equal(r.pair, undefined, '非 two 不该带 pair')
  }
})

/* ================================================================== */
/* 汇总                                                                 */
/* ================================================================== */

const failed = results.filter((r) => !r.ok)
console.log('\n' + (failed.length ? 'FAIL' : 'PASS') + ' ask-policy 单测：' + (results.length - failed.length) + '/' + results.length + ' 组通过')
if (failed.length) {
  for (const f of failed) console.error('\n--- ' + f.name + ' ---\n' + (f.e && f.e.stack ? f.e.stack : String(f.e)))
  process.exitCode = 1
}
