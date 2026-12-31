/**
 * H81 · 事件卡生成器 v1（零 LLM/零评测）
 * 覆盖：X089 跨 top10 session 合并冲突（5/21 签约 + 12/6 just under a year）；ambiguity/list 噪声压；
 *       冲突/日期/计数优先与 ≤3 卡/≤120 token；默认 off/短卡路径不变（H76 回归由 guard 保证）。
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  EVENT_SLOT, buildEventCardsBlock, cardRank, eventCardsMode, extractEventCards, isSessionMemory, validateEventCard,
} from '../lib/event-cards.js'

const REPO = process.cwd()
const H80 = join(REPO, 'experiments', 'answer-eval', 'reader-v2', 'h80', 'data', 'event-packets.jsonl')

/** 复刻 H80 build：top10 session → memoryCards（含 session 日期/说话人/全文；无 D 标记） */
function x089Cards() {
  const pkt = readFileSync(H80, 'utf8').trim().split(/\r?\n/).map(JSON.parse).find((p) => p.packet_id === 'X089')
  assert.ok(pkt, '缺 H80 X089 包')
  const ms = (s) => { const m = String(s).match(/(\d{4})-(\d{2})-(\d{2})/); return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 10).getTime() : 0 }
  const blocks = pkt.user.split(/(?=\[session conv-\S+ s\d+\])/).filter((x) => /^\[session conv/.test(x.trim()))
  const cards = blocks.map((b) => {
    const h = b.match(/\[session (conv-[^\s]+) s(\d+)\] (\d{4}-\d{2}-\d{2})/)
    const n = Number(h[2])
    const turns = [...b.matchAll(/\[D(\d+):(\d+)\]\s*([^:\n]+):\s*([^\n]+)/g)].map((m) => ({ speaker: m[3].trim(), text: m[4].trim() }))
    return { id: n, title: 'session ' + n + ' (' + h[1] + ')', text: turns.map((t) => t.speaker + ': ' + t.text).join(' '), born: ms(h[3]), entities: [...new Set(turns.map((t) => t.speaker))], origin: 'user' }
  })
  return { pkt, cards }
}

function x089Result() {
  const { pkt, cards } = x089Cards()
  const ex = extractEventCards({ query: pkt.question, cards, maxCards: 3 })
  return { pkt, cards, ex, block: buildEventCardsBlock({ cards: ex.cards }) }
}

test('H81-1 X089 必出冲突卡：5/21 签约 + 12/6 just under a year（跨 top10 卡合并）', () => {
  const { ex, block } = x089Result()
  const c = ex.cards.find((x) => x.type === 'conflict' && x.predicate === 'career_start')
  assert.ok(c, 'X089 应出 career_start 冲突卡，实际：' + JSON.stringify(ex.cards.map((x) => [x.type, x.predicate, x.status])))
  assert.equal(c.card_id, 'EC-1-3-C')
  assert.equal(c.status, 'conflict'); assert.equal(c.subject.name, 'John')
  assert.equal(c.time.event_date, '2023-05-21'); assert.equal(c.time.session_date, '2023-12-06'); assert.equal(c.time.relative, 'just under a year')
  assert.deepEqual(c.evidence.map((e) => e.turn), ['D1:3', 'D21:4'], 'evidence 必须是 5/21 签约（D1:3）+ 12/6 近似年（D21:4）')
  assert.ok(c.evidence.some((e) => e.session === 'card#1' && /signed with a new team/i.test(e.quote)))
  assert.ok(c.evidence.some((e) => e.session === 'card#21' && /just under a year/i.test(e.quote)))
  assert.ok(c.ambiguity.conflicts[0].includes('5/21') && c.ambiguity.conflicts[0].includes('12/6'))
  assert.match(c.inject.text, /5\/21（2023-05-21）签约/); assert.match(c.inject.text, /12\/6（2023-12-06）说 just under a year/)
  assert.match(c.inject.text, /不覆盖记忆\/答案/); assert.equal(c.inject.priority, 'high')
  assert.equal(validateEventCard(c).ok, true, JSON.stringify(validateEventCard(c).errors))
  // 噪声压：X089 不再出 list/ambiguous 垃圾卡
  assert.equal(ex.cards.some((x) => x.type === 'list'), false, 'X089 不应出整段 session list 卡')
  assert.equal(ex.cards.some((x) => x.status === 'ambiguous'), false)
  // block：冲突卡优先且含两日期；≤3 卡/≤120 token
  assert.ok(block.cards.length >= 1 && block.cards.length <= 3)
  assert.ok(block.tokens <= 120, 'tokens=' + block.tokens)
  assert.match(block.text, /【证据卡 · evidence_cards】/)
  assert.match(block.text, /5\/21（2023-05-21）签约/); assert.match(block.text, /12\/6（2023-12-06）说 just under a year/)
  assert.match(block.text, /\[conflict\] EC-1-3-C/); assert.match(block.text, /不覆盖记忆\/答案/)
  const otherAt = block.text.indexOf('EC-7-4')
  assert.ok(block.text.indexOf('EC-1-3-C') >= 0 && (otherAt < 0 || block.text.indexOf('EC-1-3-C') < otherAt), '冲突卡应排在其它卡前')
})

test('H81-2 跨卡合并：两个 session 卡的日期/事件合并成一张冲突卡；同卡多事件不拆多卡', () => {
  const s1 = {
    id: 1, title: 'session 1', born: new Date(2023, 4, 21, 10).getTime(), entities: ['Tim', 'John'],
    turns: [{ turn: 'D1:1', speaker: 'John', text: 'Hey Tim!' }, { turn: 'D1:2', speaker: 'Tim', text: 'How is the team?' }, { turn: 'D1:3', speaker: 'John', text: 'I just signed with a new team - excited for the season!' }],
  }
  const s21 = {
    id: 21, title: 'session 21', born: new Date(2023, 11, 6, 10).getTime(), entities: ['Tim', 'John'],
    turns: [{ turn: 'D21:1', speaker: 'Tim', text: 'Hey John!' }, { turn: 'D21:2', speaker: 'John', text: 'Hey Tim!' }, { turn: 'D21:3', speaker: 'Tim', text: 'How long have you been playing professionally?' }, { turn: 'D21:4', speaker: 'John', text: 'I have been playing professionally for just under a year now.' }],
  }
  assert.equal(isSessionMemory(s1), true); assert.equal(isSessionMemory(s21), true)
  const r = extractEventCards({ query: 'When did John start playing professionally?', cards: [s1, s21], maxCards: 3 })
  const conflicts = r.cards.filter((c) => c.type === 'conflict')
  assert.equal(conflicts.length, 1, '应合并成 1 张冲突卡')
  const c = conflicts[0]
  assert.equal(c.time.event_date, '2023-05-21'); assert.equal(c.time.session_date, '2023-12-06')
  assert.deepEqual(c.evidence.map((e) => e.turn), ['D1:3', 'D21:4'])
  assert.equal(r.cards[0].type, 'conflict', '冲突卡应排第一')
  assert.equal(r.cards.some((x) => x.type === 'list'), false)
  assert.equal(validateEventCard(c).ok, true)
})

test('H81-3 ambiguity/list 噪声压：整段 session 对话不再变 ambiguous list；短显式 list 仍保留（H76 不破）', () => {
  const { cards } = x089Cards()
  // 从 X089 top10 里取最长的 session 7，用无关开放问句（旧版会抽出多值 list 垃圾）
  const long = cards.find((c) => c.id === 7)
  const r = extractEventCards({ query: 'What did they talk about in the sessions?', cards: [long], maxCards: 3 })
  assert.ok(r.cards.length >= 1, '兜底应出卡')
  assert.equal(r.cards.some((c) => c.type === 'list'), false, '整段 session 不应变 list 卡')
  assert.equal(r.cards.some((c) => c.status === 'ambiguous' && c.type === 'list'), false)
  const b = buildEventCardsBlock({ cards: r.cards })
  assert.doesNotMatch(b.text, /多值 /, '不应把整段 session 的任意句列成多值')
  assert.ok(b.tokens <= 120)
  // H76 短卡显式 list 仍保留（不回归）
  const short = { id: 3, title: '食物', text: '林舟喜欢的食物：火锅、烧烤、日料。', entities: ['林舟'], born: Date.UTC(2026, 10, 1), origin: 'user' }
  const sr = extractEventCards({ query: '林舟喜欢吃什么？', cards: [short], maxCards: 1 })
  assert.equal(sr.cards[0].type, 'list'); assert.deepEqual(sr.cards[0].object.values, ['火锅', '烧烤', '日料'])
})

test('H81-4 优先级/预算/默认：冲突/日期/计数优先于 ambiguous list；默认 off 与 H76 顺序不变', () => {
  assert.equal(eventCardsMode({}), ''); assert.equal(eventCardsMode({ C2_EVENT_CARDS: 'off' }), '')
  const base = { status: 'supported', subject: { name: 'X', about: '', speaker: '' }, predicate: 'p', object: { kind: 'none' }, evidence: [{ turn: 'D1:1', session: 'card#1', quote: 'q' }], inject: { text: 'x', slot: EVENT_SLOT, priority: 'normal', max_tokens: 40, never_override_memories: true } }
  const listAmb = { ...base, card_id: 'EC-L', type: 'list', status: 'ambiguous', object: { kind: 'list', values: ['a', 'b'] }, inject: { ...base.inject, text: '多值 a / b' } }
  const role = { ...base, card_id: 'EC-R', type: 'role', inject: { ...base.inject, text: 'role 志愿者' } }
  const count = { ...base, card_id: 'EC-N', type: 'count', count: { total: 3, unit: '只', items: [] }, inject: { ...base.inject, text: '计数 3 只' } }
  const conflict = { ...base, card_id: 'EC-C', type: 'conflict', status: 'conflict', inject: { ...base.inject, text: '冲突 5/21 vs 12/6' } }
  assert.ok(cardRank(conflict) > cardRank(count) && cardRank(count) > cardRank(role) && cardRank(role) > cardRank(listAmb))
  const shuf = [listAmb, role, count, conflict]
  const b = buildEventCardsBlock({ cards: shuf, prioritize: true })
  assert.equal(b.cards[0].card_id, 'EC-C', '冲突优先')
  assert.ok(b.cards.length <= 3); assert.ok(b.tokens <= 120)
  assert.equal(b.text.indexOf('EC-C') < b.text.indexOf('EC-N'), true)
  // 默认（无 prioritize）保持 H76 传入顺序不变
  const b2 = buildEventCardsBlock({ cards: shuf })
  assert.equal(b2.cards[0].card_id, 'EC-L', '未开 prioritize 时保持原顺序（H76 默认不变）')
  // 预算收紧：不能拿 list 占满；仅冲突能进或回退
  const tight = buildEventCardsBlock({ cards: shuf, prioritize: true, maxTokens: 70 })
  assert.ok(tight.tokens <= 70 || tight.fallback === 'budget')
  if (tight.cards.length) assert.equal(tight.cards[0].card_id, 'EC-C')
  // 默认 off：不设 C2_EVENT_CARDS 时无卡/无改动（H76 child 测试已在 guard 中覆盖）
  assert.equal(eventCardsMode({ C2_EVENT_CARDS: 'shadow' }), 'shadow'); assert.equal(eventCardsMode({ C2_EVENT_CARDS: 'on' }), 'on')
})
