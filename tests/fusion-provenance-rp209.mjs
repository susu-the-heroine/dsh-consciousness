/**
 * R-P2-09：证据本体与修正分级（纯函数单测）
 * - E0–E5 证据档（who=memory 不算独立支持；126 自证全 E5）
 * - 新卡证据档可计算 + 断言级证据项 + 独立支持计数
 * - 击败因子 F1–F7、动作 L0–L7、八道门 G0–G7、beliefEval
 * - 整卡 supersede 仅全卡实质断言 stale；多句卡只 partial
 * - 自动改口层恒 shadow（即使 env=auto），writes=0
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { buildPoint } from '../lib/writer-js.js'
import { markSupersededInData } from '../lib/supersede.js'
import {
  ACTIONS, AUTO_REVISE_ENABLED, DEFEAT_FACTOR_IDS, GATE_IDS,
  beliefEval, beliefMode, cardSupersedeGate, countIndependentSupport, defeatFactors,
  evidenceItemOf, evidenceItemsOf, evidenceTierOf, normalizeClaim, objectRelation,
  planBeliefRevision, reviseGates, substantiveAssertionsOf,
} from '../lib/provenance.js'

const T1 = Date.UTC(2026, 11, 20, 10, 0, 0)
const T2 = Date.UTC(2026, 11, 21, 10, 0, 0)
const rawOfMap = (map) => (ref) => (ref && map[Number(ref.line)]) || null

test('E0–E5 证据档：E0 逐字/复述、E1 转述、E2 助手、E3 系统、E4 外部、E5 自证/摘要/推断', () => {
  const rawUser = { who: 'user', text: '我不吃辣了。', at: T2 }
  const rawMem = { who: 'memory', text: '旧回写。', at: T1 }
  const rawMe = { who: 'me', text: '她说过。', at: T1 }
  const rawSys = { who: 'system', text: '系统要求。', at: T1 }

  const self = { id: 1, text: '旧回写。', evidenceRef: { file: 'a.jsonl', line: 1, quote: '旧回写', self: true, attribution: 'memory' }, evidenceSource: 'memory', provenance: 'memory', sourceClass: 'memory' }
  assert.equal(evidenceTierOf(self, { raw: rawMem }).tierKind, 'E5-echo')
  assert.equal(evidenceTierOf(self).tierKind, 'E5-echo', '不读 raw 也算 E5')
  assert.equal(evidenceTierOf(self, { raw: rawMem }).independentSupport, 0)
  assert.equal(evidenceTierOf(self, { raw: rawMem }).countsAsUserFactSupport, false)

  const e0 = { id: 2, text: '我不吃辣了。', evidenceRef: { file: 'a.jsonl', line: 2, quote: '我不吃辣了', attribution: 'user' }, evidenceSource: 'user', provenance: 'quote', sourceClass: 'user' }
  assert.equal(evidenceTierOf(e0, { raw: rawUser }).tierKind, 'E0-verbatim')
  assert.equal(evidenceTierOf(e0, { raw: rawUser }).independentSupport, 1)
  // raw 里有空格差异：去空白后命中 → 复述（非逐字）
  const para = { ...e0, evidenceRef: { ...e0.evidenceRef, quote: '我不吃 辣了' } }
  assert.equal(evidenceTierOf(para, { raw: rawUser }).tierKind, 'E0-paraphrase')
  assert.equal(evidenceTierOf(para, { raw: rawUser }).independentSupport, 0.5)
  const broken = { ...e0, evidenceRef: { ...e0.evidenceRef, quote: '完全不在原话里' } }
  assert.equal(evidenceTierOf(broken, { raw: rawUser }).tierKind, 'broken')
  assert.equal(evidenceTierOf(broken, { raw: rawUser }).broken, true, 'quote 对不上不冒充原话')
  assert.equal(evidenceTierOf(e0, { raw: null }).tierKind, 'broken', 'raw 读不到 → broken，不升 E0')

  const relay = { id: 3, text: '群里说他不吃辣。', sourceClass: 'external_event', evidenceRef: { file: 'a.jsonl', line: 2, quote: '我不吃辣了', attribution: 'relay' } }
  assert.equal(evidenceTierOf(relay, { raw: { ...rawUser, attribution: 'relay' } }).tierKind, 'E1-relay')

  const e2 = { id: 4, text: '她说过。', evidenceRef: { file: 'a.jsonl', line: 3, quote: '她说过' } }
  assert.equal(evidenceTierOf(e2, { raw: rawMe }).tierKind, 'E2-assistant')

  const e3 = { id: 5, text: '系统要求。', evidenceRef: { file: 'a.jsonl', line: 4, quote: '系统要求' } }
  assert.equal(evidenceTierOf(e3, { raw: rawSys }).tierKind, 'E3-system')

  const e4 = { id: 6, text: '别的 AI 说他会换城市。', sourceClass: 'other_ai', provenance: 'external' }
  assert.equal(evidenceTierOf(e4).tierKind, 'E4-external')

  const auto = { id: 7, text: '他可能想换城市。', writer: 'auto-extract', provenance: 'inferred', sourceClass: 'inference', evidenceRef: { file: 'a.jsonl', line: 2, quote: '我不吃辣了' } }
  assert.equal(evidenceTierOf(auto, { raw: rawUser }).tierKind, 'E5-inference', '自动抽取即使有 user 原话也是 E5')
  assert.equal(evidenceTierOf(auto, { raw: rawUser }).independentSupport, 0)

  const summary = { id: 8, text: '没有原话的摘要。', provenance: 'memory', sourceClass: 'memory' }
  assert.equal(evidenceTierOf(summary).tierKind, 'E5-summary')
})

test('126 条自证全 E5（读时推导；含沉底/活卡）', () => {
  const cards = Array.from({ length: 126 }, (_, i) => ({
    id: i + 1, text: '第 ' + (i + 1) + ' 条旧回写。',
    evidenceRef: { file: '2026-12-30.jsonl', line: i + 1, quote: '第 ' + (i + 1) + ' 条', self: true, attribution: 'memory' },
    evidenceSource: 'memory', provenance: 'memory', sourceClass: 'memory',
    ...(i < 5 ? { dead: true } : {}),
  }))
  const tiers = cards.map((c) => evidenceTierOf(c).tierKind)
  assert.equal(tiers.filter((t) => t === 'E5-echo').length, 126)
  assert.equal(cards.map((c) => evidenceTierOf(c).tier).filter((t) => t === 'E5').length, 126)
})

test('新卡证据档可计算：主模型 E0、自动 E5、无原话 E5；断言级证据项 + 独立支持', () => {
  const main = buildPoint({
    title: '不吃辣了', text: '我不吃辣了。以后点菜别放辣。', kind: 'fact', confidence: 0.9,
    evidenceRef: { file: '2026-12-30.jsonl', line: 2, quote: '我不吃辣了', attribution: 'user' },
    evidenceSource: 'user',
  }, [], { writer: 'main' })
  assert.equal(main.evidenceTier, 'E0')
  assert.equal(main.evidenceTierKind, 'E0-verbatim')
  assert.ok(Array.isArray(main.assertions) && main.assertions.length === 2)
  for (const a of main.assertions) {
    assert.ok(Array.isArray(a.evidence) && a.evidence.length === 1, '新卡断言缺 evidence[]')
    assert.equal(a.evidence[0].tier, 'E0')
    assert.equal(a.evidence[0].support, 'supports')
    assert.equal(a.evidence[0].independentSupport, 1)
  }
  const items = evidenceItemsOf(main, { raw: { who: 'user', text: '我不吃辣了。以后点菜别放辣。', at: T2 } })
  assert.equal(items.length, 2)
  const sup = countIndependentSupport(main, { raw: { who: 'user', text: '我不吃辣了。以后点菜别放辣。', at: T2 } })
  assert.equal(sup.hard, 1, '同一 raw 行两句只算 1 个硬支持')
  assert.equal(sup.eligibleForUserFact, true)

  const auto = buildPoint({
    title: '可能想换城市', text: '他可能想换城市住。', kind: 'fact', confidence: 0.55, hedge: true,
    evidenceRef: { file: '2026-12-30.jsonl', line: 2, quote: '我不吃辣了' }, evidenceSource: 'user',
  }, [], { writer: 'auto-extract' })
  assert.equal(auto.evidenceTier, 'E5')
  assert.equal(auto.evidenceTierKind, 'E5-inference')
  assert.equal(countIndependentSupport(auto).hard, 0, '自动抽取不算独立支持')

  const noRef = buildPoint({ title: '摘要', text: '只有一句摘要。', kind: 'fact', confidence: 0.8 }, [], { writer: 'main' })
  assert.equal(noRef.evidenceTier, 'E5')
  assert.equal(noRef.evidenceTierKind, 'E5-summary')
  assert.equal(countIndependentSupport(noRef).hard, 0)

  // 同 evId 重复不增加 witness；E5 互抄不增加支持
  const one = evidenceItemOf(main, { raw: { who: 'user', text: '我不吃辣了。以后点菜别放辣。', at: T2 } })
  assert.equal(countIndependentSupport([one, { ...one }]).hard, 1)
  const echo = evidenceItemOf({ id: 9, text: 'x', evidenceRef: { file: 'a.jsonl', line: 1, quote: 'x', self: true }, evidenceSource: 'memory', provenance: 'memory', sourceClass: 'memory' }, { raw: { who: 'memory', text: 'x', at: T1 } })
  assert.equal(countIndependentSupport([echo, { ...echo, aid: 'a2' }]).hard, 0)
})

test('击败因子 F1–F7：E5 不能击败 E0；一次事件只 qualifies；时间不可判不击败', () => {
  const oldHabit = { id: 10, kind: 'fact', title: '不吃辣', text: '我不吃辣，一点辣都受不了。', born: T1, factKey: 'he.spicy', evidenceRef: { file: 'a.jsonl', line: 2, quote: '我不吃辣', attribution: 'user' }, provenance: 'quote', sourceClass: 'user', evidenceSource: 'user' }
  const rawMap = { 2: { who: 'user', text: '我不吃辣，一点辣都受不了。', at: T1 }, 3: { who: 'user', text: '我现在吃辣了。', at: T2 }, 4: { who: 'user', text: '昨天吃了爆辣火锅，辣得直冒汗。', at: T2 }, 5: { who: 'memory', text: '他好像吃辣了。', at: T2 } }
  const rawOf = rawOfMap(rawMap)

  const newE5 = { id: 11, kind: 'fact', text: '他好像吃辣了。', born: T2, factKey: 'he.spicy', evidenceRef: { file: 'a.jsonl', line: 5, quote: '他好像吃辣了', self: true }, evidenceSource: 'memory', provenance: 'memory', sourceClass: 'memory' }
  const e5 = beliefEval(newE5, oldHabit, { rawOf, oldCard: oldHabit, newCard: newE5, now: T2 + 1, tension: true })
  assert.equal(e5.action, 'L2', 'E5 只能候选')
  assert.equal(e5.wouldDo, 'L2')
  const f5 = defeatFactors(normalizeClaim(newE5, { rawOf }), normalizeClaim(oldHabit, { rawOf }), { oldCard: oldHabit, newCard: newE5 })
  assert.equal(f5.length, 7)
  assert.deepEqual(f5.map((f) => f.id), [...DEFEAT_FACTOR_IDS])
  assert.equal(f5.find((f) => f.id === 'F7').winner, 'old', 'E5 零独立支持')

  const newEvent = { id: 12, kind: 'fact', text: '昨天吃了爆辣火锅，辣得直冒汗。', born: T2, evidenceRef: { file: 'a.jsonl', line: 4, quote: '昨天吃了爆辣火锅', attribution: 'user' }, provenance: 'quote', sourceClass: 'user', evidenceSource: 'user' }
  const evEvent = beliefEval(newEvent, oldHabit, { rawOf, oldCard: oldHabit, newCard: newEvent, now: T2 + 1 })
  assert.equal(evEvent.action, 'L3')
  assert.equal(evEvent.relation, 'qualifies')
  assert.equal(evEvent.cardLevel, false)

  // 时间不可判（旧 born 是估的、无 raw.at）+ 新句无时间标记 → 只候选
  const oldUnknown = { id: 13, kind: 'fact', text: '我不吃辣。', born: T1, bornEstimated: true, factKey: 'he.spicy', evidenceRef: { file: 'a.jsonl', line: 2, quote: '我不吃辣', attribution: 'user' }, provenance: 'quote', sourceClass: 'user', evidenceSource: 'user' }
  const newNoMark = { id: 14, kind: 'fact', text: '我搬到青岛了。', born: T2, evidenceRef: { file: 'a.jsonl', line: 6, quote: '我搬到青岛了', attribution: 'user' }, provenance: 'quote', sourceClass: 'user', evidenceSource: 'user' }
  const rawOf2 = rawOfMap({ 2: { who: 'user', text: '我不吃辣。' }, 6: { who: 'user', text: '我搬到青岛了。', at: T2 } })
  const evTime = beliefEval(newNoMark, oldUnknown, { rawOf: rawOf2, oldCard: oldUnknown, newCard: newNoMark, now: T2 + 1 })
  assert.equal(evTime.action, 'L2')
  assert.ok(evTime.blockedGates.includes('G2'), '时间不可判要挡 G2：' + JSON.stringify(evTime.blockedGates))
})

test('L0–L7 与八道门：全过只到 shadow 候选；缺哪门列哪门', () => {
  assert.equal(typeof ACTIONS.L0, 'object')
  assert.equal(ACTIONS.L6.auto, false)
  assert.equal(AUTO_REVISE_ENABLED, false, 'R-P2-09：自动 REVISE 恒关')

  const oldC = { id: 20, kind: 'fact', title: '旧体重', text: '我体重 230 斤。', born: T1, factKey: 'he.weight', evidenceRef: { file: 'a.jsonl', line: 2, quote: '我体重 230 斤', attribution: 'user' }, provenance: 'quote', sourceClass: 'user', evidenceSource: 'user' }
  const newC = { id: 21, kind: 'fact', title: '新体重', text: '我现在体重 160 斤了。', born: T2, factKey: 'he.weight', evidenceRef: { file: 'a.jsonl', line: 3, quote: '我现在体重 160 斤了', attribution: 'user' }, provenance: 'quote', sourceClass: 'user', evidenceSource: 'user' }
  const rawOf = rawOfMap({ 2: { who: 'user', text: '我体重 230 斤。', at: T1 }, 3: { who: 'user', text: '我现在体重 160 斤了。', at: T2 } })
  const ev = beliefEval(newC, oldC, { rawOf, oldCard: oldC, newCard: newC, now: T2 + 1 })
  assert.equal(ev.gates.length, 8)
  assert.deepEqual(ev.gates.map((g) => g.id), [...GATE_IDS])
  assert.equal(ev.gates.every((g) => g.ok), true, '好例八门应全过：' + ev.gates.filter((g) => !g.ok).map((g) => g.id + ':' + g.why).join(';'))
  assert.equal(ev.action, 'L2', '门全过，但自动层关 → 只候选')
  assert.equal(ev.wouldDo, 'L5')
  assert.equal(ev.blockedGates.length, 0)

  // dedupe → L0
  const dup = beliefEval({ ...newC, text: '我体重 230 斤。' }, oldC, { rawOf, oldCard: oldC, newCard: newC, now: T2 + 1 })
  assert.equal(dup.action, 'L0')
  // undercut → L4
  const uc = beliefEval({ ...newC, support: 'undercuts' }, oldC, { rawOf, oldCard: oldC, newCard: newC, now: T2 + 1 })
  assert.equal(uc.action, 'L4')

  // 缺门：计划不算改口（G1）
  const planC = { ...newC, text: '我准备戒烟了。', evidenceRef: { ...newC.evidenceRef, quote: '我准备戒烟了' } }
  const rawPlan = rawOfMap({ 2: { who: 'user', text: '我体重 230 斤。', at: T1 }, 3: { who: 'user', text: '我准备戒烟了。', at: T2 } })
  const evPlan = beliefEval(planC, oldC, { rawOf: rawPlan, oldCard: oldC, newCard: planC, now: T2 + 1 })
  assert.equal(evPlan.action, 'L2')
  // 计划在 beliefEval 里先走隐式候选；直接看门：G1 必须挡
  const gPlan = reviseGates(
    { newEv: normalizeClaim(planC, { rawOf: rawPlan }), oldClaim: normalizeClaim(oldC, { rawOf: rawPlan }) },
    { oldCard: oldC, newCard: planC, now: T2 + 1 },
  )
  assert.ok(gPlan.failed.includes('G1'), '计划应挡 G1：' + JSON.stringify(gPlan.failed))
  // 缺门：自动抽取（G0/G5）
  const autoNew = { ...newC, writer: 'auto-extract', provenance: 'inferred', sourceClass: 'inference' }
  const evAuto = beliefEval(autoNew, oldC, { rawOf, oldCard: oldC, newCard: autoNew, now: T2 + 1 })
  assert.equal(evAuto.action, 'L2', '自动抽取只能候选')
  const gAuto = reviseGates(
    { newEv: normalizeClaim(autoNew, { rawOf }), oldClaim: normalizeClaim(oldC, { rawOf }) },
    { oldCard: oldC, newCard: autoNew, now: T2 + 1 },
  )
  assert.ok(gAuto.failed.includes('G0'), '自动抽取应挡 G0')
  assert.ok(gAuto.failed.includes('G5'), '自动抽取应挡 G5')
  // 缺门：旧规矩（G4）
  const oldRule = { ...oldC, kind: 'taboo', rule: true, title: '不劝烟酒', text: '不许劝烟酒。', factKey: 'rule.smoke' }
  const newRule = { ...newC, factKey: 'rule.smoke', title: '可以劝烟', text: '现在可以劝烟了。', evidenceRef: { ...newC.evidenceRef, quote: '现在可以劝烟了' } }
  const rawRule = rawOfMap({ 2: { who: 'user', text: '不许劝烟酒。', at: T1 }, 3: { who: 'user', text: '现在可以劝烟了。', at: T2 } })
  const evRule = beliefEval(newRule, oldRule, { rawOf: rawRule, oldCard: oldRule, newCard: newRule, now: T2 + 1 })
  assert.ok(evRule.blockedGates.includes('G4'), '旧规矩应挡 G4：' + JSON.stringify(evRule.blockedGates))

  // G7 可单独关掉
  const g7 = reviseGates(
    { newEv: normalizeClaim(newC, { rawOf }), oldClaim: normalizeClaim(oldC, { rawOf }) },
    { oldCard: oldC, newCard: newC, now: T2 + 1, rollbackReady: false },
  )
  assert.ok(g7.failed.includes('G7'))
  assert.equal(g7.pass, false)

  // G6：多句旧卡没有命中句定位 → 挡
  const multi = { id: 30, kind: 'fact', title: '住处与习惯', text: '他住在济南。他每天抽两包烟。', born: T1, evidenceRef: { file: 'a.jsonl', line: 4, quote: '他住在济南', attribution: 'user' }, provenance: 'quote', sourceClass: 'user', evidenceSource: 'user' }
  const newMulti = { id: 31, kind: 'fact', text: '他搬到青岛了。', born: T2, factKey: 'he.city', evidenceRef: { file: 'a.jsonl', line: 5, quote: '他搬到青岛了', attribution: 'user' }, provenance: 'quote', sourceClass: 'user', evidenceSource: 'user' }
  const rawMulti = rawOfMap({ 4: { who: 'user', text: '他住在济南。他每天抽两包烟。', at: T1 }, 5: { who: 'user', text: '他搬到青岛了。', at: T2 } })
  const evMulti = beliefEval(newMulti, multi, { rawOf: rawMulti, oldCard: multi, newCard: newMulti, now: T2 + 1 })
  assert.equal(evMulti.action, 'L2')
  assert.ok(evMulti.blockedGates.includes('G6'), '多句旧卡未定位命中句应挡 G6：' + JSON.stringify(evMulti.blockedGates))
})

test('整卡 supersede 闸：全卡实质断言 stale 才写；多句卡只 partial、不写 supersededBy/validUntil', () => {
  const oldMulti = { id: 40, kind: 'fact', title: '价格与赠品', text: '价格 100 元。附赠教程。', born: T1 }
  const newPrice = { id: 41, kind: 'fact', title: '新价格', text: '价格改成 120 元。', born: T2 }
  const g1 = cardSupersedeGate(oldMulti, newPrice, { mode: 'manual', now: T2 })
  assert.equal(g1.allow, false)
  assert.equal(g1.reason, 'not-all-stale')
  assert.equal(g1.partial, true)
  assert.equal(g1.action, 'L5')

  const data1 = {
    points: [
      { ...oldMulti, assertions: undefined },
      { ...newPrice },
    ],
  }
  const r1 = markSupersededInData(data1, 41, [40], T2)
  assert.deepEqual(r1.changed, [])
  assert.equal(data1.points[0].supersededBy, undefined, '多句卡不能整卡写 supersededBy')
  assert.equal(data1.points[0].validUntil, undefined)
  assert.equal(data1.points[0].partialStaleBy, 41)
  assert.ok(data1.points[0].needsReview, '应挂 needsReview')
  assert.equal(r1.mutated, true)

  // 单句旧卡（该断言全旧）→ 允许整卡盖
  const oldSingle = { id: 42, kind: 'fact', title: '旧价格', text: '价格 100 元。', born: T1 }
  const newSingle = { id: 43, kind: 'fact', title: '新价格', text: '价格改成 120 元。', born: T2 }
  const g2 = cardSupersedeGate(oldSingle, newSingle, { mode: 'manual', now: T2 })
  assert.equal(g2.allow, true)
  assert.equal(g2.action, 'L6')
  const data2 = { points: [{ ...oldSingle }, { ...newSingle }] }
  const r2 = markSupersededInData(data2, 43, [42], T2)
  assert.deepEqual(r2.changed, [42])
  assert.equal(data2.points[0].supersededBy, 43)
  assert.equal(data2.points[0].validUntil, T2)
  assert.deepEqual(data2.points[1].supersedes, [42])

  // 旧卡断言已经全 stale → 允许
  const allStale = { ...oldMulti, assertions: [{ aid: 'a1', text: '价格 100 元', state: 'stale' }, { aid: 'a2', text: '附赠教程', state: 'stale' }] }
  assert.equal(cardSupersedeGate(allStale, newPrice, { mode: 'manual', now: T2 }).allow, true)

  // 多句卡 + auto（即使全旧）→ 自动整卡级关闭
  assert.equal(cardSupersedeGate(allStale, newPrice, { mode: 'auto', now: T2 }).allow, false)
  assert.equal(cardSupersedeGate(oldMulti, newPrice, { mode: 'auto', now: T2 }).allow, false)
  // 保护类型 + auto → 不碰
  const oldTaboo = { id: 44, kind: 'taboo', rule: true, text: '不许提睡觉。', born: T1 }
  assert.equal(cardSupersedeGate(oldTaboo, { id: 45, text: '可以提了。', born: T2 }, { mode: 'auto', now: T2 }).allow, false)
  // 旧卡数字没被覆盖（#970 形）→ 不整卡盖，也不标 stale
  const old970 = { id: 46, kind: 'fact', title: '爱发电首日 216 元 11 笔', text: '当天收入 216 元、11 笔，平均 19.6 元，7 个人。', born: T1, assertions: [{ aid: 'a1', text: '当天收入 216 元、11 笔，平均 19.6 元，7 个人', state: 'active' }] }
  const new971 = { id: 47, kind: 'fact', title: '更正来源', text: '216 元 11 笔是群公告带来的。', born: T2 }
  const g970 = cardSupersedeGate(old970, new971, { mode: 'manual', now: T2 })
  assert.equal(g970.allow, false)
  assert.equal(g970.reason, 'partial-numbers')
  assert.deepEqual(g970.staleAids, [], '数字仍真：不标断言 stale')

  // 多句卡 + 新卡覆盖全部句子（人工显式）→ 允许
  const oldMulti2 = { id: 48, kind: 'fact', text: '他搬到青岛。开始学车。', born: T1 }
  const newCover = { id: 49, kind: 'fact', text: '他现在搬到青岛住，也开始学车了。', born: T2 }
  assert.equal(cardSupersedeGate(oldMulti2, newCover, { mode: 'manual', now: T2 }).allow, true)
})

test('自动改口层恒 shadow：env=auto 也降级；planBeliefRevision writes=0；不改输入', () => {
  const bm = beliefMode({ DSH_BELIEF_MODE: 'auto' })
  assert.equal(bm.requested, 'auto')
  assert.equal(bm.mode, 'shadow')
  assert.equal(bm.autoReviseEnabled, false)
  assert.equal(bm.downgradedFromAuto, true)
  assert.equal(beliefMode({ DSH_BELIEF_MODE: 'off' }).mode, 'off')

  const oldC = { id: 50, kind: 'fact', title: '旧体重', text: '我体重 230 斤。', born: T1, factKey: 'he.weight', evidenceRef: { file: 'a.jsonl', line: 2, quote: '我体重 230 斤', attribution: 'user' }, provenance: 'quote', sourceClass: 'user', evidenceSource: 'user' }
  const newC = { id: 51, kind: 'fact', title: '新体重', text: '我现在体重 160 斤了。', born: T2, factKey: 'he.weight', evidenceRef: { file: 'a.jsonl', line: 3, quote: '我现在体重 160 斤了', attribution: 'user' }, provenance: 'quote', sourceClass: 'user', evidenceSource: 'user' }
  const rawOf = rawOfMap({ 2: { who: 'user', text: '我体重 230 斤。', at: T1 }, 3: { who: 'user', text: '我现在体重 160 斤了。', at: T2 } })
  const before = JSON.stringify([oldC, newC])
  const plan = planBeliefRevision({ newCard: newC, oldCards: [oldC], now: T2 + 1, rawOf, env: { DSH_BELIEF_MODE: 'auto' } })
  assert.equal(plan.mode, 'shadow')
  assert.equal(plan.requestedMode, 'auto')
  assert.equal(plan.autoReviseEnabled, false)
  assert.equal(plan.writes, 0)
  assert.equal(plan.candidates.length, 1)
  assert.equal(plan.candidates[0].wouldDo, 'L5')
  assert.equal(plan.candidates[0].action, 'L2')
  assert.equal(plan.audit.k, 'belief-shadow')
  assert.equal(plan.audit.writes, 0)
  assert.equal(JSON.stringify([oldC, newC]), before, 'shadow 不得改输入卡')

  // off：不产生 audit（秒关回退）
  const offPlan = planBeliefRevision({ newCard: newC, oldCards: [oldC], now: T2 + 1, rawOf, env: { DSH_BELIEF_MODE: 'off' } })
  assert.equal(offPlan.mode, 'off')
  assert.equal(offPlan.audit, null)
  assert.equal(offPlan.writes, 0)
  assert.deepEqual(offPlan.candidates, [])
})
