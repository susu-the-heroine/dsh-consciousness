/**
 * H76 · 纯事件卡影子（零 LLM/零写库/零评测）
 * 覆盖：确定性抽取（日期/计数/多值/归属/角色/旧新/歧义/拒答）；schema 校验；block ≤3 卡/≤120 token；
 *       默认 off 逐字不变；shadow 只审计/出卡；on 才拼 slot=evidence_cards；预算回退；冲突不覆盖记忆。
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { TEST_HOME, tempRoot, childEnv } from './helpers/test-isolation.mjs'
import {
  EVENT_SLOT, buildEventCardsBlock, eventCardsAudit, eventCardsMaxCards, eventCardsMaxTokens,
  eventCardsMode, extractEventCards, insertEventCardsSlot, validateEventCard,
} from '../lib/event-cards.js'

const SELF = join(process.cwd(), 'tests', 'helpers', 'h76-child.mjs')
const D = (y, m, d) => new Date(y, m - 1, d, 10).getTime()
const mk = (id, title, text, extra = {}) => ({
  id, title, titleFull: title, text, kind: 'fact', born: D(2026, 11, 1), addedAt: D(2026, 11, 3),
  entities: ['林舟'], origin: 'user', category: ['事件'], ...extra,
})
const norm = (s) => String(s || '').replace(/logId=[^；\s]+/g, 'logId=<id>').replace(/（[^）]{0,10}前）/g, '（<t>前）')

function runChild(kind) {
  const root = tempRoot('event-cards-h76-' + kind)
  const r = spawnSync(process.execPath, ['--no-warnings', SELF], {
    env: childEnv({ home: TEST_HOME, root, extra: { H76_CASE: kind, C2_NO_EMBED: '1', C2_FUSE_MINPTS: '10' } }),
    encoding: 'utf8', timeout: 120000, windowsHide: true,
  })
  const line = String(r.stdout || '').split(/\r?\n/).filter((x) => x.startsWith('__H76__')).pop()
  assert.ok(line, 'child 无输出：' + String(r.stderr || '').slice(-800))
  return JSON.parse(line.slice(7))
}

test('H76-1 确定性抽取：日期/计数/多值/归属/角色/旧新/歧义/拒答 + schema 校验', () => {
  const ex = (p, q = '') => {
    const r = extractEventCards({ query: q, cards: [p], maxCards: 1 })
    const c = r.cards[0]
    assert.ok(c, '应抽出卡')
    assert.equal(c.schema_version, 'event-card-v0.1')
    assert.equal(c.inject.slot, EVENT_SLOT)
    assert.equal(c.inject.never_override_memories, true)
    assert.equal(c.inject.enabled, false)
    assert.equal(c.inject.max_tokens >= 16 && c.inject.max_tokens <= 200, true)
    assert.equal(c.evidence.length >= 1, true)
    for (const e of c.evidence) assert.match(e.turn, /^D\d+:\d+/, 'evidence turn 必须 D<id>:<n>')
    const v = validateEventCard(c)
    assert.equal(v.ok, true, JSON.stringify(v.errors))
    return c
  }
  const date = ex(mk(1, '签约', '2023-05-21 林舟和球队签约；2023-12-06 说 just under a year。', { born: D(2023, 5, 21) }), '林舟哪天签约？')
  assert.equal(date.type, 'conflict'); assert.equal(date.status, 'conflict')
  assert.equal(date.time.event_date, '2023-05-21'); assert.equal(date.ambiguity.conflicts.length >= 1, true)
  const count = ex(mk(2, '养猫', '林舟一共养过 3 只猫：团子、煤球、年糕。'), '林舟养过几只猫？')
  assert.equal(count.type, 'count'); assert.equal(count.count.total, 3); assert.equal(count.count.items.length, 3); assert.equal(count.count.explicit_only, true)
  assert.equal(count.status, 'supported')
  const list = ex(mk(3, '食物', '林舟喜欢的食物：火锅、烧烤、日料。'), '林舟喜欢吃什么？')
  assert.equal(list.type, 'list'); assert.deepEqual(list.object.values, ['火锅', '烧烤', '日料'])
  const role = ex(mk(4, '工作', '林舟在收容所当志愿者，具体职业没提。'), '林舟的职业是什么？')
  assert.equal(role.type, 'role'); assert.equal(role.object.value, '志愿者'); assert.equal(role.status, 'partial')
  const oldnew = ex(mk(5, '住址', '林舟以前住济南，现在住青岛。'), '林舟住哪？')
  assert.equal(oldnew.old_new.old, '住济南'); assert.equal(oldnew.old_new.new, '住青岛'); assert.equal(oldnew.old_new.status, 'conflict'); assert.equal(oldnew.status, 'conflict')
  const updated = ex(mk(6, '搬迁', '林舟以前住济南，现在住青岛。', { oldValue: '济南', newValue: '青岛', validFrom: D(2026, 10, 1) }), '林舟住哪？')
  assert.equal(updated.old_new.status, 'updated'); assert.equal(updated.status, 'supported')
  const attr = ex(mk(7, '说法', '苏苏侠说林舟喜欢猫。', { speaker: '苏苏侠' }), '谁说的？')
  assert.equal(attr.attribution.speaker, '苏苏侠'); assert.equal(attr.attribution.about, '林舟'); assert.equal(attr.type, 'attribute')
  const amb = ex(mk(8, '次数', '林舟大概去了 2 次北京。'), '林舟去了几次北京？')
  assert.equal(amb.status, 'ambiguous'); assert.equal(amb.ambiguity.level, 'low')
  const gap = ex(mk(9, '妹妹', '林舟有没有妹妹，没提过。'), '林舟有没有妹妹？')
  assert.equal(gap.type, 'gap'); assert.equal(gap.status, 'missing'); assert.equal(gap.refusal.should_abstain, true)
  // 空输入 → 不硬编：无卡 + refusal
  const empty = extractEventCards({ query: '问什么', cards: [] })
  assert.equal(empty.cards.length, 0); assert.equal(empty.refusal.should_abstain, true)
})

test('H76-2 block：≤3 卡/≤120 token、证据卡槽位、冲突两说并列不覆盖；开关默认 off', () => {
  assert.equal(eventCardsMode({}), ''); assert.equal(eventCardsMode({ C2_EVENT_CARDS: 'off' }), '')
  assert.equal(eventCardsMode({ C2_EVENT_CARDS: 'shadow' }), 'shadow'); assert.equal(eventCardsMode({ C2_EVENT_CARDS: 'on' }), 'on')
  assert.equal(eventCardsMaxCards({}), 3); assert.equal(eventCardsMaxTokens({}), 120)
  const many = Array.from({ length: 5 }, (_, i) => mk(20 + i, '短' + i, '林舟是志愿者。'))
  const r = extractEventCards({ query: '林舟是做什么的？', cards: many })
  const b = buildEventCardsBlock({ cards: r.cards })
  assert.ok(b.cards.length >= 1 && b.cards.length <= 3)
  assert.ok(b.tokens <= 120, '总 token ≤120，实际 ' + b.tokens)
  assert.equal(b.slot, EVENT_SLOT); assert.equal(b.never_override_memories, true); assert.equal(b.fallback, null)
  assert.match(b.text, /^【证据卡 · evidence_cards】/)
  assert.match(b.text, /never_override_memories=true/)
  assert.match(b.text, /不覆盖记忆\/答案/)
  // 预算收紧
  const small = buildEventCardsBlock({ cards: r.cards, maxTokens: 40 })
  assert.ok(small.tokens <= 40 || small.fallback === 'budget')
  assert.equal(buildEventCardsBlock({ cards: [] }).fallback, 'no-cards')
  // 冲突卡：两说并列，不覆盖；槽位插在 [问题] 后、记忆前（原记忆行一字不动）
  const conflict = extractEventCards({ query: '林舟住哪？', cards: [mk(2, '住址', '林舟以前住济南，现在住青岛。')] })
  const cb = buildEventCardsBlock({ cards: conflict.cards })
  assert.match(cb.text, /冲突/); assert.match(cb.text, /不覆盖/)
  const log = '说起「林舟住哪？」，我这儿记着 1 件：\n· #2 林舟住址\n  林舟以前住济南，现在住青岛。'
  const out = insertEventCardsSlot(log, cb.text)
  const firstNL = out.indexOf('\n')
  assert.ok(out.indexOf('【证据卡 · evidence_cards】') > firstNL, '卡应在问题行之后')
  assert.ok(out.indexOf('【证据卡') < out.indexOf('· #2 林舟住址'), '卡应在记忆之前')
  assert.ok(out.includes('林舟以前住济南，现在住青岛。'), '原记忆不得被覆盖/改写')
})

test('H76-3 tools：默认 off 无字段/log 不变；shadow 只出卡/不改 log；on 才拼；预算回退；冲突不覆盖', () => {
  const o = runChild('tools')
  const m = o.modes
  assert.equal(m.off.ev, null, '默认 off 不应有 event_cards 字段')
  assert.doesNotMatch(m.off.log, /【证据卡/)
  assert.equal(norm(m.shadow.log), norm(m.off.log), 'shadow 只审计：log 不变（除 logId）')
  assert.equal(m.shadow.ev.mode, 'shadow'); assert.ok(m.shadow.ev.cards.length >= 1)
  assert.doesNotMatch(m.shadow.log, /【证据卡/)
  assert.match(m.on.log, /【证据卡 · evidence_cards】/, 'on 才拼证据卡')
  assert.match(m.on.log, /EC-1-1/); assert.match(m.on.log, /pet_count/); assert.match(m.on.log, /3 只/)
  assert.equal(m.on.ev.mode, 'on'); assert.equal(m.on.ev.slot, EVENT_SLOT); assert.equal(m.on.ev.never_override_memories, true)
  assert.ok(m.on.ev.cards.length <= 3); assert.ok(m.on.ev.tokens <= 120)
  assert.ok(m.on.log.includes('林舟一共养过 3 只猫：团子、煤球、年糕。'), '原记忆必须原样保留（不覆盖）')
  assert.equal(norm(m.budget.log), norm(m.off.log), '预算不足回退：log 与 off 一致')
  // 冲突：两说并列 + 原记忆仍在；shadow 不改 log
  assert.equal(norm(o.conflict.shadow.log), norm(o.conflict.off.log), '冲突查询 shadow 不改 log')
  assert.match(o.conflict.on.log, /冲突/); assert.match(o.conflict.on.log, /不覆盖/)
  assert.ok(o.conflict.on.log.includes('林舟以前住济南，现在住青岛。'), '冲突卡不得覆盖原记忆')
  assert.equal(o.conflict.on.ev.cards[0].status, 'conflict')
})

test('H76-4 inject：默认 off 逐字不变；shadow 只审计；on 才拼 evidence_cards；预算回退=off；冲突不覆盖', () => {
  const o = runChild('inject')
  const m = o.modes
  assert.equal(m.off.log, m.shadow.log, 'inject off=shadow 逐字一致')
  assert.doesNotMatch(m.off.log, /【证据卡/)
  assert.match(m.on.log, /【证据卡 · evidence_cards】/, 'on 才拼')
  assert.ok(m.on.log.indexOf('【证据卡') < m.on.log.indexOf('【跟这句有关的】'), 'evidence_cards 应在记忆前')
  assert.ok(m.on.log.includes('林舟一共养过 3 只猫：团子、煤球、年糕。'), '原记忆保留')
  assert.equal(m.budget.log, m.off.log, '预算不足回退=off')
  assert.equal(o.conflict.off.log, o.conflict.shadow.log, '冲突查询 shadow 不改上下文')
  assert.match(o.conflict.on.log, /冲突/); assert.match(o.conflict.on.log, /不覆盖/)
  assert.ok(o.conflict.on.log.includes('林舟以前住济南，现在住青岛。'), '冲突卡不得覆盖原记忆')
})
