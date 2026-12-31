#!/usr/bin/env node
/**
 * T-P2-04 / R-P2-07 · 故事线 / 章节 / 人物变化账 · 新测试
 * =====================================================
 * 覆盖：
 *   1) changesOf 只走链/factKey（next/qualifies/两说/语义相似都不算）；锚 100%；不编原因。
 *   2) 故事线 ≤40、按事件日/记于（不按估 born）、自然月章节（非 30 天）、无自动救赎弧。
 *   3) 认识按 learnedAt 落位 + span；意义只标「他说/我猜」；旧看法标「当时」；无锚/动机当事实/无锚总述不进。
 *   4) 两本时间（事在/记于）与 raw/卡锚；只读不改输入、不自动晋升。
 *   5) 「我们怎么变的」10 种问法 ≥80% 有锚（本测试 10/10，100%）。
 *   6) memory_story 工具端到端（沙箱临时 HOME）：默认/问句/full 三种入口；不写库。
 *
 * 隔离：纯函数用内存 fixture；工具用子进程 + 临时 HOME + 临时 CONSCIOUSNESS_HOME。
 * 不读 live、不写 live。
 *
 * 用法：node tests/fusion-story-tp204.mjs
 */
import './helpers/test-isolation.mjs'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import {
  buildStoryline, changesOf, answerStoryQuestion, looksLikeStoryQuestion,
  auditStoryline, CHAIN_BASES, STORY_MAX,
} from '../lib/storyline.js'
import { childEnv } from './helpers/test-isolation.mjs'

const SELF = fileURLToPath(import.meta.url)
const CHILD_FLAG = 'STORY_TP204_CHILD'
const ms = (y, m, d, h = 12) => new Date(y, m - 1, d, h).getTime()

/* ------------------------------------------------------------------ *
 * fixture：合成卡（不含 live 内容）
 * ------------------------------------------------------------------ */
export function makeFixture() {
  const raw = (file, line, quote) => ({ file, line, quote })
  const card = (id, title, extra = {}) => ({
    id, title, titleFull: title, text: title, kind: 'fact', layer: 'experience',
    born: ms(2026, 12, 1), bornEstimated: false, lastSeen: ms(2026, 12, 1),
    recallCount: 0, strength: 40, arousal: 2, polarity: 0, imp: 0.5,
    category: ['事件'], entities: ['测试'], evidenceRef: null, confidence: 0.85,
    origin: 'user', writer: 'story-test', ...extra,
  })
  const pts = []

  // 旧→新链 1：改口 + factKey + 字段/边双链
  pts.push(card(1001, '旧口径 A', {
    eventDate: '2026-11-01', learnedAt: ms(2026, 11, 5), factKey: 'slot.a',
    supersededBy: 1002, evidenceSource: 'user',
    evidenceRef: raw('raw-test.jsonl', 1, '旧口径 A 原话'),
  }))
  pts.push(card(1002, '新口径 A', {
    eventDate: '2026-11-10', learnedAt: ms(2026, 11, 10), layer: 'core', imp: 0.8,
    factKey: 'slot.a', changeKind: 'change', supersedes: [1001],
    evidenceSource: 'user', evidenceRef: raw('raw-test.jsonl', 2, '新口径 A 原话'),
  }))
  // 旧→新链 2：约定改约/作罢（不是失信）
  pts.push(card(1003, '答应录四段素材', {
    kind: 'promise', layer: 'relation', eventDate: '2026-11-02',
    promiseStatus: 'forget', open: false, supersededBy: 1004, validUntil: '2026-11-12',
  }))
  pts.push(card(1004, '改拍识海，旧路作废', {
    eventDate: '2026-11-12', learnedAt: ms(2026, 11, 13), layer: 'core', imp: 0.85,
    evidenceSource: 'user', evidenceRef: raw('raw-test.jsonl', 12, '咱不录gmod了咱录识海'),
  }))
  // 旧→新链 3：只有同 factKey、没有 supersede 边（fallback）
  pts.push(card(1005, '旧值 B', { eventDate: '2026-12-01', factKey: 'slot.b' }))
  pts.push(card(1006, '新值 B', { eventDate: '2026-12-05', factKey: 'slot.b', layer: 'core', imp: 0.7 }))
  // 旧→新链 4：更正（同日）
  pts.push(card(1007, '旧说法 C', { eventDate: '2026-12-10', supersededBy: 1008, validUntil: '2026-12-10' }))
  pts.push(card(1008, '更正：新说法 C', {
    eventDate: '2026-12-10', layer: 'core', imp: 0.8, changeKind: 'correct',
    evidenceSource: 'user', evidenceRef: raw('raw-test.jsonl', 20, '不是 我说错了'),
  }))
  // 两说未决（无链、无 factKey）→ 不算旧→新
  const c1 = card(1009, '两说甲：那是测试', { eventDate: '2026-12-11', conflictWith: [{ id: 1010, why: '两边原话都有' }] })
  const c2 = card(1010, '两说乙：那是真火', { eventDate: '2026-12-11', conflictWith: [{ id: 1009, why: '两边原话都有' }] })
  pts.push(c1, c2)
  // next 边：同一实体下一阶段，但不是旧→新
  pts.push(card(1011, '阶段一', { eventDate: '2026-12-12' }))
  pts.push(card(1012, '阶段二', { eventDate: '2026-12-13' }))
  // qualifies 边：补充/限定，不是旧→新
  pts.push(card(1013, '补充说明', { eventDate: '2026-12-14' }))
  pts.push(card(1014, '限定边界', { eventDate: '2026-12-14' }))
  // 归档/删除的旧链端：不该出现在故事线/变化里
  pts.push(card(1015, '归档的旧端', { eventDate: '2026-11-04', supersededBy: 1002, archived: true, archivedAt: ms(2026, 12, 1) }))
  pts.push(card(1016, '删除的旧端', { eventDate: '2026-11-04', supersededBy: 1002, dead: true, deadAt: ms(2026, 12, 1) }))
  // 语义相似但没有链/factKey：不算旧→新
  pts.push(card(1017, '聊项目先看数字', { eventDate: '2026-12-15', entities: ['项目'] }))
  pts.push(card(1018, '聊项目先问进度', { eventDate: '2026-12-15', entities: ['项目'] }))

  // 核心/里程碑：金里程碑（一个时间不明、一个事在 11-05 记于 12-16）
  pts.push(card(1030, '金里程碑：时间没记准', {
    kind: 'feeling', layer: 'core', gold: true, born: ms(2026, 10, 3), bornEstimated: true,
    eventDate: undefined, imp: 0.9,
  }))
  pts.push(card(1031, '金里程碑：事在 11-05，记于 12-16', {
    kind: 'feeling', layer: 'core', gold: true,
    eventDate: '2026-11-05', learnedAt: ms(2026, 12, 16), born: ms(2026, 9, 1), bornEstimated: true,
    imp: 0.9,
  }))
  // 十月单条：应进时间线但不硬凑章节
  pts.push(card(1032, '十月的单条事件（不成章）', {
    layer: 'core', eventDate: '2026-10-15', imp: 1, arousal: 6, polarity: 1, recallCount: 80,
  }))
  // 估 born 与事件日相反：不能按估 born 排
  pts.push(card(1033, '十二月核心：born 是估的（10-01），事在 12-20', {
    layer: 'core', eventDate: '2026-12-20', born: ms(2026, 10, 1), bornEstimated: true,
    imp: 1, arousal: 10, polarity: 1, recallCount: 120,
  }))
  // 没有事件日的核心：默认不塞进主线（更不按估 born 排）
  pts.push(card(1034, '没有事件日的核心（估 born 10-02）', {
    layer: 'core', born: ms(2026, 10, 2), bornEstimated: true, imp: 0.99,
  }))
  // 两月核心：保证章节 ≥2 且有足够候选（full 模式可到 40 上限）
  const coreDates = [
    ['2026-11-06', 0.90], ['2026-11-09', 0.85], ['2026-11-16', 0.95], ['2026-11-23', 0.80],
    ['2026-11-28', 0.75], ['2026-12-03', 0.90], ['2026-12-07', 0.85], ['2026-12-14', 0.80],
    ['2026-12-22', 0.95], ['2026-12-28', 0.80],
  ]
  let id = 1040
  for (const [date, imp] of coreDates) {
    pts.push(card(id++, '核心里程碑 ' + date, { layer: 'core', eventDate: date, imp, arousal: 3, recallCount: 20 }))
  }
  // 再加 30 条核心，撑 full 模式到 40 上限
  for (let i = 0; i < 30; i++) {
    const d = new Date(2026, 10, 3 + (i * 2) % 56)
    const ymd = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
    pts.push(card(id++, '填充核心 ' + ymd, {
      layer: 'core', eventDate: ymd, imp: 0.55 + (i % 5) * 0.05, arousal: 1 + (i % 4), recallCount: i,
    }))
  }

  // 认识：
  // 2001 active（我猜）+ revision 旧看法
  pts.push({
    id: 2001, kind: 'insight', layer: 'sediment', status: 'confirmed',
    title: '我推的 · 他在意的是真押上心的事', titleFull: '我猜他在意的是真押上心的事，不跟人比嘴上输赢',
    text: '我猜他在意的是真押上心的事，不跟人比嘴上输赢', claim: '我猜他在意的是真押上心的事，不跟人比嘴上输赢',
    evidenceIds: [1001, 1002], counterIds: [1009],
    falsifier: '如果他说只是习惯先压低预期，那这条就收窄', scope: '聊他在意的项目时',
    schemaKey: 'he|输赢', proof: 'test', learnedAt: ms(2026, 12, 6), born: ms(2026, 12, 6),
    revisions: [
      { v: 1, at: ms(2026, 12, 6), from: '他输得起。', to: '我猜他在意的是真押上心的事', evidenceIds: [1001] },
      { v: 2, at: ms(2026, 12, 6), action: 'confirm' },
    ],
    confidence: 0.7, alternatives: ['也可能只是习惯先压低预期'], writer: 'insight', origin: 'inferred',
  })
  // 2002 proposed 候选：不进故事线/意义
  pts.push({
    id: 2002, kind: 'insight', layer: 'sediment', status: 'proposed',
    title: '我推的 · 候选不该进故事', text: '候选不该进故事', claim: '候选不该进故事',
    evidenceIds: [1001], learnedAt: ms(2026, 12, 7), born: ms(2026, 12, 7), writer: 'insight',
  })
  // 2003 active + hisWords：显式原话 + 逐字可印证 → 标「他说」
  pts.push({
    id: 2003, kind: 'insight', layer: 'sediment', status: 'confirmed',
    title: '他说不录 GMod 了', titleFull: '他说不录 GMod 了', text: '他说不录 GMod 了', claim: '他说不录 GMod 了',
    evidenceIds: [1004], counterIds: [], falsifier: '如果他又说要录', scope: '2026-11',
    schemaKey: 'he|gmod', learnedAt: ms(2026, 11, 13), born: ms(2026, 11, 13),
    hisWords: true, rawQuote: '咱不录gmod了咱录识海',
    revisions: [{ v: 1, at: ms(2026, 11, 13), action: 'confirm' }],
    confidence: 0.8, writer: 'insight', origin: 'inferred',
  })
  // 2004 active 但自动救赎弧：不许进意义
  pts.push({
    id: 2004, kind: 'insight', layer: 'sediment', status: 'confirmed',
    title: '我推的 · 他的救赎', text: '他失业后做抖音是为了梦想，这是他的救赎', claim: '他失业后做抖音是为了梦想，这是他的救赎',
    evidenceIds: [1001], learnedAt: ms(2026, 12, 8), born: ms(2026, 12, 8), writer: 'insight',
  })
  // 2005 active：带软化词的动机（有锚 + 我猜）→ 可留，但不进图式
  pts.push({
    id: 2005, kind: 'insight', layer: 'sediment', status: 'supported',
    title: '我推的 · 他可能不想做这个项目', text: '我猜他其实不想做这个项目',
    claim: '我猜他其实不想做这个项目', evidenceIds: [1001],
    falsifier: '如果他说还想做', scope: '聊这个项目时', schemaKey: 'he|项目',
    learnedAt: ms(2026, 12, 9), born: ms(2026, 12, 9), writer: 'insight',
  })
  // 2006 active 但绝对量词：投影层就不收
  pts.push({
    id: 2006, kind: 'insight', layer: 'sediment', status: 'confirmed',
    title: '我推的 · 他永远先看数字', text: '他永远先看数字再谈', claim: '他永远先看数字再谈',
    evidenceIds: [1001], learnedAt: ms(2026, 12, 9), born: ms(2026, 12, 9), writer: 'insight',
  })
  // 2007 retired 旧看法（同 schemaKey → 进 oldViews）
  pts.push({
    id: 2007, kind: 'insight', layer: 'sediment', status: 'retired',
    title: '我推的 · 他打娱乐局不痛', text: '他打娱乐局不痛，因为他输得起。', claim: '他打娱乐局不痛，因为他输得起。',
    evidenceIds: [1001], learnedAt: ms(2026, 12, 1), born: ms(2026, 12, 1), retiredAt: ms(2026, 12, 5),
    schemaKey: 'he|输赢', revisions: [{ v: 1, at: ms(2026, 12, 1), action: 'propose' }, { v: 2, at: ms(2026, 12, 5), action: 'retire' }],
    writer: 'insight',
  })
  // 2008 active 但无锚：不进
  pts.push({
    id: 2008, kind: 'insight', layer: 'sediment', status: 'confirmed',
    title: '我推的 · 无锚', text: '这条没有证据锚', claim: '这条没有证据锚',
    evidenceIds: [999999], learnedAt: ms(2026, 12, 9), born: ms(2026, 12, 9), writer: 'insight',
  })

  return {
    points: pts,
    edges: [
      { a: 1001, b: 1002, type: 'supersede', w: 0.9 },
      { a: 1003, b: 1004, type: 'supersede', w: 0.9 },
      { a: 1007, b: 1008, type: 'supersede', w: 0.9 },
      { a: 1004, b: 1003, type: 'abandons', w: 0.9 },
      { a: 1011, b: 1012, type: 'next', w: 0.8 },
      { a: 1013, b: 1014, type: 'qualifies', w: 0.8 },
      { a: 1017, b: 1018, type: 'related', w: 0.8 },
    ],
    relations: [],
  }
}

/* ------------------------------------------------------------------ *
 * 纯函数测试
 * ------------------------------------------------------------------ */
const results = []
function check(name, fn) {
  try {
    fn()
    results.push({ name, ok: true })
    console.log('PASS ' + name)
  } catch (e) {
    results.push({ name, ok: false, error: (e && e.stack) || String(e) })
    console.log('FAIL ' + name + '\n  ' + String((e && e.message) || e))
  }
}

function runPure() {
  const fixture = makeFixture()
  const snapshot = JSON.stringify(fixture)
  const story = buildStoryline(fixture, { now: ms(2026, 12, 31) })

  check('chg1 · changesOf 只走链/factKey，含 4 条显式链 + 1 条 factKey', () => {
    const r = changesOf(fixture, { now: ms(2026, 12, 31) })
    const pairs = r.changes.map((c) => c.oldId + '>' + c.newId).sort()
    assert.deepEqual(pairs, ['1001>1002', '1003>1004', '1005>1006', '1007>1008'].sort())
    assert.ok(r.changes.every((c) => c.bases.every((b) => CHAIN_BASES.includes(b))), '出现非链/factKey 依据')
    assert.ok(r.changes.every((c) => c.anchors.length > 0), '有变化没锚')
    assert.equal(r.changes.find((c) => c.oldId === 1005).basis, 'factKey')
    assert.equal(r.stats.anchorRate, 1)
    assert.ok(!r.changes.some((c) => c.oldId === 1011 || c.oldId === 1013 || c.oldId === 1017), 'next/qualifies/相似被算成旧→新')
    assert.ok(!r.changes.some((c) => c.oldId === 1009 || c.oldId === 1010 || c.oldId === 1015 || c.oldId === 1016), '两说/归档/删除被算成旧→新')
    const unspec = r.changes.find((c) => c.oldId === 1005)
    assert.equal(unspec.changeKind, 'unspecified')
    assert.match(unspec.why, /没记到原因/)
    assert.ok(unspec.motivation == null, '不该编动机')
    assert.deepEqual(r.unresolved.map((u) => u.a + '-' + u.b), ['1009-1010'])
    assert.ok(r.stats.basisCount.factKey >= 1, 'factKey 依据没记上')
  })

  check('story1 · ≤40、按事件日/记于、不按估 born、自然月章节、不是 30 天年表', () => {
    assert.ok(story.events.length <= STORY_MAX, '主线超过 40：' + story.events.length)
    assert.ok(story.changes.length >= 3, '旧→新不足 3：' + story.changes.length)
    assert.equal(story.changes.length, 4)
    assert.equal(story.events.filter((e) => e.change).length, 4)
    assert.ok(story.audit.ok, '审计未过：' + JSON.stringify(story.audit.failed))
    assert.equal(story.audit.unanchored, 0)
    assert.equal(story.audit.anchorRate, 1)
    // 排序：有位置的升序；时间不明在后
    let last = -1
    let undatedSeen = false
    for (const e of story.events) {
      if (!e.positionAt) { undatedSeen = true; continue }
      assert.ok(!undatedSeen, '时间不明的条目被排进了有日期的中间')
      assert.ok(e.positionAt >= last, '事件倒序：' + e.key)
      last = e.positionAt
    }
    // 估的 born 不参与排序：1033 事在 12-20（born 估 10-01）必须在 12 月，不在十月/开头
    const e1033 = story.events.find((e) => e.id === 1033)
    assert.ok(e1033, '高重要度核心 1033 没进主线')
    assert.equal(e1033.eventDate, '2026-12-20')
    assert.equal(e1033.timeBasis, 'event')
    assert.ok(e1033.positionAt >= ms(2026, 12, 20) - 86400000, '1033 被估 born 拉走了')
    // 1034：没有事件日、估 born 10-02 → 不该被塞进主线
    assert.ok(!story.events.some((e) => e.id === 1034), '无事件日的估 born 核心被塞进主线')
    // 1030：金里程碑时间不明 → 在末尾（时间不明），不在开头
    const e1030 = story.events.find((e) => e.id === 1030)
    assert.ok(e1030 && !e1030.positionAt && e1030.undated)
    assert.equal(story.events[story.events.length - 1].positionAt || 0, 0, '时间不明的没在最后')
    // 1031：事在 11-05、记于 12-16 → 位置 11-05
    const e1031 = story.events.find((e) => e.id === 1031)
    assert.ok(e1031)
    assert.equal(e1031.eventDate, '2026-11-05')
    assert.equal(e1031.learnedDate, '2026-12-16')
    assert.match(e1031.timeLabel, /事在 2026-11-05/)
    assert.match(e1031.timeLabel, /记于 2026-12-16/)
    // 两本时间：旧 1001 在变化里显示 当时（11-01）/ 现在（11-10），且 learnedAt 被保留
    const ch1 = story.changes.find((c) => c.oldId === 1001)
    assert.match(ch1.oldLabel, /当时（2026-11-01）/)
    assert.match(ch1.newLabel, /现在（2026-11-10）/)
    assert.equal(ch1.oldLearned, '2026-11-05')
    // 章节：自然月，无 30 天；每章 ≥2；不重叠
    assert.deepEqual(story.chapters.map((c) => c.label), ['2026 年 11 月', '2026 年 12 月'])
    assert.equal(story.chapters.length, 2)
    for (const c of story.chapters) {
      assert.ok(c.count >= 2, '章节事件不足 2：' + c.label)
      assert.ok(!/30\s*天|最近\s*30|天前/.test(c.label), '还是 30 天年表：' + c.label)
      assert.match(c.label, /^\d{4} 年 \d{1,2} 月$/)
    }
    const seen = new Set()
    for (const c of story.chapters) for (const k of c.eventKeys) {
      assert.ok(!seen.has(k), '事件跨章重叠：' + k)
      seen.add(k)
    }
    // 十月只有一条：不成章，进 loose
    assert.ok(story.loose.some((e) => e.id === 1032), '十月单条没进 loose（不硬凑章节）')
    assert.ok(!story.chapters.some((c) => c.chapterId === '2026-10'))
  })

  check('story2 · 每条有锚；raw/卡 id 都在；旧→新带当时/现在', () => {
    for (const e of story.events) {
      assert.ok((e.anchors || []).length > 0, '事件无锚：' + e.key)
      assert.match(e.anchorLabel || '', /#\d+/)
    }
    for (const c of story.changes) {
      assert.ok(c.anchors.includes(c.oldId) && c.anchors.includes(c.newId), '变化缺旧/新锚：' + c.key)
      assert.ok(c.anchorCount > 0)
    }
    // raw 指针：1004 有 user 原话；1001 有 raw
    const e1004 = story.events.find((e) => e.id === 1004 && e.change)
    assert.ok(e1004 && e1004.rawRefs.some((r) => r.file === 'raw-test.jsonl' && r.line === 12))
    assert.match(story.text, /旧→新/)
    assert.match(story.text, /当时（2026-11-01）/)
    assert.match(story.text, /#1001/)
    assert.match(story.text, /#1002/)
  })

  check('story3 · 收认识（按 learnedAt + span）；意义只标他说/我猜；旧看法标当时', () => {
    assert.equal(story.meanings.length, 3, '意义条数不对：' + story.meanings.map((m) => m.insightId).join(','))
    const m201 = story.meanings.find((m) => m.insightId === 2001)
    const m203 = story.meanings.find((m) => m.insightId === 2003)
    const m205 = story.meanings.find((m) => m.insightId === 2005)
    assert.ok(m201 && m203 && m205)
    assert.equal(m201.by, '我猜')
    assert.equal(m203.by, '他说')
    assert.equal(m203.text, '咱不录gmod了咱录识海')
    assert.equal(m205.by, '我猜')
    assert.equal(m205.hedgedMotive, true, '带软化词的动机没标 hedged')
    assert.ok(story.meanings.every((m) => m.by === '他说' || m.by === '我猜'))
    assert.ok(story.meanings.every((m) => (m.anchors || []).length > 0))
    assert.ok(m201.evidenceIds.includes(1001) && m201.evidenceIds.includes(1002))
    assert.ok(m201.span && m201.span.from && m201.span.to, '认识没带 span')
    assert.match(m201.spanLabel, /事在范围/)
    // proposed、自动弧、绝对量词、无锚 都不进
    assert.ok(!story.meanings.some((m) => m.insightId === 2002), 'proposed 进了意义')
    assert.ok(!story.meanings.some((m) => m.insightId === 2004), '自动救赎弧进了意义')
    assert.ok(!story.meanings.some((m) => m.insightId === 2006), '绝对量词进了意义')
    assert.ok(!story.meanings.some((m) => m.insightId === 2008), '无锚进了意义')
    assert.ok(story.skipped.some((s) => s.insightId === 2004 && s.reason === 'auto-arc'), '自动弧没被记下跳过原因')
    // 认识进主线：按 learnedAt 落位，带 span
    const e2001 = story.events.find((e) => e.key === 'insight:2001')
    const e2003 = story.events.find((e) => e.key === 'insight:2003')
    assert.ok(e2001 && e2003)
    assert.equal(e2001.timeBasis, 'learned')
    assert.equal(e2001.learnedDate, '2026-12-06')
    assert.equal(e2003.learnedDate, '2026-11-13')
    assert.ok(e2001.span && e2001.span.from && e2001.span.to)
    assert.equal(e2001.by, '我猜')
    assert.equal(e2003.by, '他说')
    // 旧看法：revision 旧句 + retired 认识；都带「当时」和锚
    assert.equal(story.oldViews.length, 2, '旧看法条数不对：' + story.oldViews.map((o) => o.text).join(' | '))
    for (const o of story.oldViews) {
      assert.match(o.whenLabel, /^当时（/)
      assert.ok((o.anchors || []).length > 0)
      assert.ok(o.by === '他说' || o.by === '我猜')
    }
    assert.ok(story.oldViews.some((o) => o.text === '他输得起'), '旧看法少了 revision 旧句：' + story.oldViews.map((o) => o.text).join(' | '))
    assert.ok(story.oldViews.some((o) => /娱乐局/.test(o.text)))
    assert.match(story.text, /旧看法（当时）】2 条/)
    assert.match(story.text, /\[我猜\]/)
    assert.match(story.text, /\[他说\]/)
    assert.match(story.text, /当时（2026-12-06）/)
  })

  check('story4 · 无自动救赎弧/懂你/无锚总述/动机当事实；审计不是摆设', () => {
    assert.ok(story.audit.checks.noAutoArc.ok)
    assert.ok(story.audit.checks.noCliche.ok)
    assert.ok(story.audit.checks.noUnanchoredAlways.ok)
    assert.ok(story.audit.checks.noMotiveAsFact.ok)
    assert.ok(story.audit.checks.chaptersMin2.ok)
    assert.ok(story.audit.checks.chaptersNoOverlap.ok)
    assert.ok(story.audit.checks.not30DayEras.ok)
    assert.ok(story.audit.checks.changesOnlyChainOrFactKey.ok)
    assert.ok(story.audit.checks.noAutoInject.ok)
    assert.ok(story.audit.checks.anchorsResolve.ok, '锚点解析失败：' + JSON.stringify(story.audit.checks.anchorsResolve))
    assert.equal(story.audit.counts.unresolvedAnchors, 0)
    assert.ok(!/救赎/.test(story.text) && !/懂你/.test(story.text), '生成文字出现救赎/懂你')
    // 篡改审计：把无锚塞进一个事件，审计应失败
    const bad = { ...story, events: [{ ...story.events[0], anchors: [], rawRefs: [], anchorCount: 0 }] }
    const a = auditStoryline(bad)
    assert.equal(a.ok, false)
    assert.ok(a.failed.some((x) => x.startsWith('anchorsEveryItem')))
    // 篡改：把旧看法 whenLabel 改成「现在」→ 审计失败
    const bad2 = { ...story, oldViews: [{ ...story.oldViews[0], whenLabel: '现在' }] }
    const a2 = auditStoryline(bad2)
    assert.equal(a2.ok, false)
    assert.ok(a2.failed.some((x) => x.startsWith('oldViewsThen')))
    // 篡改：锚 id 指向不存在的卡 → anchorsResolve 失败
    const bad3 = { ...story, events: [{ ...story.events[0], anchors: [999999], rawRefs: [], anchorCount: 1 }] }
    const a3 = auditStoryline(bad3, { data: fixture })
    assert.equal(a3.ok, false)
    assert.ok(a3.failed.some((x) => x.startsWith('anchorsResolve')), '不存在的锚没被抓到')
  })

  check('story5 · full 模式 ≤40；只读不改输入、不自动晋升', () => {
    const full = buildStoryline(fixture, { mode: 'full', now: ms(2026, 12, 31) })
    assert.ok(full.events.length <= 40, 'full 超过 40：' + full.events.length)
    assert.ok(full.events.length >= story.events.length, 'full 反而更少')
    assert.equal(full.events.filter((e) => e.change).length, 4)
    assert.ok(full.audit.ok, 'full 审计未过：' + JSON.stringify(full.audit.failed))
    assert.equal(JSON.stringify(fixture), snapshot, 'buildStoryline 改了输入 data')
    assert.ok(fixture.points.filter((p) => p.kind === 'insight').every((p) => ['confirmed', 'supported', 'retired', 'proposed'].includes(p.status)), '认识状态被改')
  })

  check('story6 · 空库/无变化：诚实说没记到，不硬凑', () => {
    const empty = buildStoryline({ points: [], edges: [] }, { now: ms(2026, 12, 31) })
    assert.equal(empty.events.length, 0)
    assert.equal(empty.changes.length, 0)
    assert.ok(empty.audit.ok, JSON.stringify(empty.audit.failed))
    assert.match(empty.text, /还没有能串成线的记录/)
    const plain = { points: [fixture.points.find((p) => p.id === 1040)], edges: [] }
    const s = buildStoryline(plain, { now: ms(2026, 12, 31) })
    assert.equal(s.changes.length, 0)
    assert.match(s.text, /没记到旧→新变化/)
    assert.ok(s.audit.ok, JSON.stringify(s.audit.failed))
  })

  check('ask1 · 「我们怎么变的」10 种问法 ≥80% 有锚（本测试 10/10，100%）', () => {
    const qs = [
      '我们怎么变的？',
      '咱俩这一路是怎么变过来的',
      '我们之间最大的变化是什么',
      '你以前怎么看我的，现在呢',
      '我们是怎么走到现在的',
      '比起以前，我们哪里变了',
      '这一路我们怎么变成现在这样的',
      '我们之间发生过哪些变化',
      '你以前和现在对我看法变了吗',
      '你还记得我们怎么变过来的吗',
    ]
    let hit = 0
    for (const q of qs) {
      assert.ok(looksLikeStoryQuestion(q), '问句没识别：' + q)
      const r = answerStoryQuestion(q, fixture, { now: ms(2026, 12, 31) })
      assert.ok(r.hit, '问句没命中：' + q)
      hit++
      assert.equal(r.anchorRate, 1, '问句有锚率不是 100%：' + q)
      assert.ok(r.changes.every((c) => c.anchors.length > 0))
      assert.ok(r.changes.every((c) => r.text.includes('#' + c.oldId) && r.text.includes('#' + c.newId)), '答案锚没进文本：' + q)
      assert.match(r.text, /有锚 4\/4（100%）/)
    }
    assert.ok(hit / qs.length >= 0.8)
    const r = answerStoryQuestion('今天天气怎么样', fixture)
    assert.equal(r.hit, false)
    assert.equal(r.changes.length, 0)
  })
}

/* ------------------------------------------------------------------ *
 * 工具端到端（子进程 + 临时 HOME / 临时 root）
 * ------------------------------------------------------------------ */
async function runToolChild() {
  const root = process.env.CONSCIOUSNESS_HOME
  const home = process.env.USERPROFILE
  assert.ok(root && home, '缺临时 HOME/root')
  const { ensureLayout, ensureSea, layoutFor, writeJsonAtomic } = await import('../lib/fusion-root.js')
  ensureLayout(root)
  ensureSea(root, 'main')
  const fixture = makeFixture()
  const dataFile = join(layoutFor(root, 'main').evidence, 'data.json')
  writeJsonAtomic(dataFile, fixture)
  const before = readFileSync(dataFile, 'utf8')
  const { storyTool, searchTool } = await import('../lib/tools.js')
  const exec = { sid: 'story-tp204-child' }
  const d = await storyTool.execute({}, exec)
  const q = await storyTool.execute({ query: '我们怎么变的？' }, exec)
  const full = await storyTool.execute({ mode: 'full' }, exec)
  const s = await searchTool.execute({ query: '我们怎么变的？', review: false }, exec)
  const after = readFileSync(dataFile, 'utf8')
  console.log('__RESULT__' + JSON.stringify({
    d: { ok: d && d.ok, log: d && d.log },
    q: { ok: q && q.ok, log: q && q.log },
    full: { ok: full && full.ok, log: full && full.log },
    s: { ok: s && s.ok, log: s && s.log, ap: s && s.ap, apWhy: s && s.apWhy },
    unchanged: before === after,
  }))
}

async function runToolTest() {
  const base = mkdtempSync(join(tmpdir(), 'story-tp204-'))
  try {
    const home = join(base, 'home')
    const root = join(home, 'newroot')
    const { mkdirSync } = await import('node:fs')
    mkdirSync(join(home, 'tmp'), { recursive: true })
    const env = childEnv({
      home, root,
      extra: {
        [CHILD_FLAG]: '1',
        C2_NO_MONITOR: '1', C2_NO_WARM: '1', C2_NO_VECTOR_BACKFILL: '1',
        C2_NO_REFUSAL_LOG: '1', C2_NO_EMBED: '1', C2_KERNEL: 'off',
        C2_FUSION_PANEL: '0', DSH_AUTO_WRITE: '0', DSH_AUTO_EXTRACT: '0',
        DSH_SQLITE_MIRROR: '0', DSH_WRITER: 'js', C2_BACKUP_PRUNE: '0',
      },
    })
    const r = spawnSync(process.execPath, [SELF], {
      env, encoding: 'utf8', timeout: 180000, windowsHide: true,
    })
    const line = String(r.stdout || '').split(/\r?\n/).filter((x) => x.startsWith('__RESULT__')).pop()
    let res = null
    try { res = JSON.parse(String(line || '').slice('__RESULT__'.length)) } catch {}
    assert.ok(r.status === 0 && res, '子进程失败：' + String(r.stderr || r.stdout || '').slice(-2000))
    assert.ok(res.unchanged, 'memory_story 改了 data.json')
    assert.ok(res.d.ok && res.q.ok && res.full.ok && res.s.ok)
    // 默认输出：新章节、旧→新、旧看法、意义、锚
    assert.match(res.d.log, /旧→新 4 条/)
    assert.match(res.d.log, /章节/)
    assert.match(res.d.log, /旧看法（当时）】2 条/)
    assert.match(res.d.log, /\[我猜\]/)
    assert.match(res.d.log, /\[他说\]/)
    assert.match(res.d.log, /锚 \d+%/)
    assert.ok(!/最近 30 天|天前/.test(res.d.log), '工具输出还是 30 天年表')
    // 问句入口：只回有锚变化
    assert.match(res.q.log, /【我们怎么变的】/)
    assert.match(res.q.log, /有锚 4\/4（100%）/)
    assert.match(res.q.log, /#1001/)
    assert.match(res.q.log, /#1002/)
    // full：≤40 且比默认多/至少不少
    const fullLine = (res.full.log.match(/主线 (\d+)\/40 条/) || [])[1]
    const defLine = (res.d.log.match(/主线 (\d+)\/40 条/) || [])[1]
    assert.ok(Number(fullLine) <= 40 && Number(fullLine) >= Number(defLine), 'full 主线数不对：' + fullLine + ' vs ' + defLine)
    assert.match(res.full.log, /主线 \d+\/40 条/)
    // 被问「我们怎么变的」：memory_search 也直接给有锚故事线答案（只读、非自动注入）
    assert.match(res.s.log, /【我们怎么变的】/)
    assert.match(res.s.log, /有锚 4\/4（100%）/)
    assert.match(res.s.log, /#1001/)
    assert.equal(res.s.apWhy, 'story-changes')
  } finally {
    try { rmSync(base, { recursive: true, force: true }) } catch {}
  }
}

/* ------------------------------------------------------------------ *
 * 入口
 * ------------------------------------------------------------------ */
if (process.env[CHILD_FLAG] === '1') {
  await runToolChild()
  process.exit(0)
} else {
  runPure()
  try {
    await runToolTest()
    results.push({ name: 'tool · memory_story 默认/问句/full + memory_search 问句入口；不写库', ok: true })
    console.log('PASS tool · memory_story 默认/问句/full + memory_search 问句入口；不写库')
  } catch (e) {
    results.push({ name: 'tool · memory_story 默认/问句/full + memory_search 问句入口；不写库', ok: false, error: (e && e.stack) || String(e) })
    console.log('FAIL tool · memory_story/memory_search 入口\n  ' + String((e && e.message) || e))
  }
  const failed = results.filter((r) => !r.ok)
  console.log('\n' + (failed.length ? 'FAIL' : 'PASS') + ' 故事线 T-P2-04/R-P2-07：' + (results.length - failed.length) + '/' + results.length)
  if (failed.length) {
    for (const f of failed) console.log('--- ' + f.name + ' ---\n' + f.error)
    process.exitCode = 1
  }
}
