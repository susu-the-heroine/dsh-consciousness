/**
 * R-P2-08 · 图式/叙事只读投影（schema=if-then 条件行为，narrative=有锚意义）
 * =========================================================================
 * 验收原文：从 active 认识派生，不写事实/动机；每条带证据 id；无锚 0；贴标签率 ≤5%；只读、不进注入。
 * 本测试只碰临时 HOME/沙箱（test-isolation 先求值），不读写 live。
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  ACTIVE_INSIGHT_STATUSES, LABEL_WORDS, ABSOLUTE_WORDS, SCHEMA_LABEL, NARRATIVE_LABEL,
  buildProjections, schemaOf, narrativeOf, auditProjection, formatProjection, formatSchema, formatNarrative,
  conditionOf, findTypeLabels, findAbsolutes, findMotiveClaims, labelHitsOf, hasHedge,
  isActiveInsight, activeInsightPoints, insightStatusOf,
} from '../lib/projection.js'
import { KINDS } from '../lib/kinds.js'
import { addTool, sedimentTool } from '../lib/tools.js'
import { mountAutoInject } from '../lib/inject.js'
import { SEAS_DIR } from '../lib/paths.js'

const sha = (s) => createHash('sha256').update(String(s)).digest('hex')
const NOW = Date.UTC(2026, 11, 31, 2, 0, 0)
const T = NOW - 5 * 86400000
const clone = (x) => JSON.parse(JSON.stringify(x))
const idOf = (r) => {
  const m = String((r && r.log) || '').match(/#(\d+)/)
  return m ? Number(m[1]) : 0
}

/* ------------------------------------------------------------------ *
 * 纯 fixture：反脸谱 / 锚 / 状态机 / oldViews 全走一遍
 * ------------------------------------------------------------------ */
function fixture() {
  const cards = [
    { id: 1, kind: 'fact', title: '聊项目先看进度', text: '他说聊项目先看进度。', born: T },
    { id: 2, kind: 'fact', title: '问数字', text: '他聊项目会问数字。', born: T + 1000 },
    { id: 3, kind: 'fact', title: '娱乐局输得起', text: '娱乐局他说做不成也不痛。', born: T + 2000 },
    { id: 4, kind: 'fact', title: '朋友改约', text: '朋友临时改约，他说没事。', born: T + 3000 },
    { id: 5, kind: 'fact', title: '真押上心', text: '他说真押上心的事才在意。', born: T + 4000 },
    { id: 6, kind: 'fact', title: '嘴上输得起', text: '他说自己嘴上输得起。', born: T + 5000 },
    { id: 7, kind: 'fact', title: '先给结论', text: '他聊方案先给结论。', born: T + 6000 },
    { id: 8, kind: 'fact', title: '追问参考', text: '他会追问参考和数字。', born: T + 7000 },
  ]
  const ins = (id, claim, extra = {}) => ({
    id, kind: 'insight', layer: 'sediment', title: claim, titleFull: claim, text: claim, claim,
    status: 'confirmed', evidenceIds: [], counterIds: [], falsifier: '反例出现就收回', scope: '',
    born: T, revisions: [], hedge: true, attribution: 'inferred', provenance: 'inference',
    entities: [], category: ['认识'], ...extra,
  })
  const points = [
    ...cards,
    ins(101, '当聊到他在意的项目时，他更可能先问进度和数字，再谈感觉', {
      schemaKey: 'he|项目|进度vs感觉', evidenceIds: [1, 2], counterIds: [3],
      basis: { counterSearchedAt: T + 9000 }, scope: '聊他在意的项目时；2026-11 起',
      revisions: [{ at: T + 9000, action: 'confirm' }],
    }),
    ins(102, '当聊到他在意的项目时，他更可能追问参考和数字', {
      schemaKey: 'he|项目|进度vs感觉', evidenceIds: [8], status: 'supported',
    }),
    ins(103, '在朋友临时改约这件事上，他更可能说没事，不追问', { evidenceIds: [4], scope: '朋友临时改约时' }),
    ins(104, '我猜他在意的是真押上心的事，不跟人比嘴上输赢', { evidenceIds: [2, 5], scope: '聊他在意的项目时' }),
    ins(105, '他就是控制狂', { evidenceIds: [1], scope: '任何时候' }),
    ins(106, '他永远先看数字再谈', { evidenceIds: [2] }),
    ins(107, '他其实不想做这个项目', { evidenceIds: [1] }),
    ins(108, '他晚上更有精神', { evidenceIds: [2], status: 'proposed' }),
    ins(109, '他嘴上输得起', {
      evidenceIds: [6], status: 'retired', schemaKey: 'he|项目|进度vs感觉',
      revisions: [{ at: T + 9500, action: 'retire' }],
    }),
    ins(110, '他开会更可能先问时间', { evidenceIds: [999] }),
    ins(111, '他开会更可能先列清单', { evidenceIds: [101] }),
    ins(112, '他更可能先给结论再解释', {
      evidenceIds: [7], status: 'supported', scope: '聊方案时',
      revisions: [{ v: 1, from: '他一上来就讲细节', to: '他更可能先给结论再解释', at: T + 8000, evidenceIds: [7] }],
    }),
  ]
  return { points }
}

test('R-P2-08：从 active 认识派生图式/意义；每条带证据；标签/动机/无锚跳过；无锚 0、贴标签率 0', () => {
  const data = fixture()
  const before = JSON.stringify(data)
  const all = buildProjections(data, { now: NOW })
  assert.equal(JSON.stringify(data), before, '投影不得改输入 data')
  assert.equal(all.audit.ok, true, JSON.stringify(all.audit))
  assert.equal(all.audit.unanchored, 0, '无锚项必须为 0')
  assert.equal(all.audit.labelRate, 0, '贴标签率必须为 0（≤5%）')
  assert.equal(all.audit.motiveAsFact, 0, '不得把动机当事实')
  assert.equal(all.audit.items.schema, 3)
  assert.equal(all.audit.items.meanings, 5)
  assert.equal(all.audit.items.oldViews, 2)
  assert.equal(all.audit.total, 10)
  assert.equal(all.audit.readOnly, true)
  assert.equal(all.audit.autoInject, false)
  assert.equal(all.audit.autoPromote, false)

  // 图式：只从 supported/confirmed 认识来；proposed(108) 不参与。
  const schema = all.schema
  assert.equal(schema.projection, 'schema')
  assert.ok(!schema.items.some((x) => x.insightIds.includes(108)), 'proposed 认识不应投影成图式')
  const active = schema.items.find((x) => x.key === 'he|项目|进度vs感觉')
  assert.ok(active, '同 schemaKey 的两条认识应合成一条图式')
  assert.equal(active.status, 'active')
  assert.deepEqual(active.insightIds, [101, 102])
  assert.deepEqual(active.evidenceIds, [1, 2, 8], '图式要带两条认识的证据 id 并集')
  assert.deepEqual(active.counterIds, [3])
  assert.equal(active.supports, 2)
  assert.equal(active.evidenceAddsUp, true)
  assert.equal(active.exceptionsCount, 1)
  assert.equal(active.exceptions[0].counterId, 3)
  assert.equal(active.exceptions[0].via, 'counter')
  assert.match(active.exceptions[0].text, /娱乐局/)
  assert.match(active.when, /聊到他在意的项目时/)
  assert.match(active.expect, /先问进度和数字/)
  assert.match(active.expect, /追问参考和数字/)
  assert.equal(active.notEvidence, true)
  assert.equal(active.attribution, 'inference')
  assert.equal(active.autoInject, false)
  assert.equal(active.autoPromote, false)
  assert.equal(active.counterSearchedAt, T + 9000)
  assert.equal(active.lastConfirmedAt, T + 9000)
  assert.match(active.note, /例外优先于支持/)
  // 单条 active 认识 → 只能 candidate；没写反例搜索 → 不标 active。
  const single = schema.items.find((x) => x.insightIds.includes(112))
  assert.equal(single.status, 'candidate')
  assert.match(single.note, /未找到反例 ≠ 没有反例/)
  assert.match(single.note, /只有 1 条 active 认识/)
  // 反脸谱：类型词、绝对量词、把动机当事实、无锚，全都整条跳过。
  const skipOf = (id) => schema.skipped.find((x) => x.insightId === id)
  assert.equal(skipOf(105)?.reason, 'label', '他就是控制狂 → 不投影')
  assert.equal(skipOf(106)?.reason, 'label', '他永远… → 不投影')
  assert.equal(skipOf(107)?.reason, 'motive', '他其实不想… → 不投影')
  assert.equal(skipOf(104)?.reason, 'motive', '图式不收动机读法')
  assert.equal(skipOf(110)?.reason, 'unanchored', '证据卡不存在 → 无锚跳过')
  assert.equal(skipOf(111)?.reason, 'unanchored', '拿认识当证据 → 不算锚')
  assert.equal(schema.stats.notActiveInsightPoints, 2, 'proposed + retired 都不算 active')

  // 叙事：有锚意义；hedged 动机读法可以留，但标「我推的」；retired 旧看法保留。
  const narr = all.narrative
  assert.equal(narr.projection, 'narrative')
  assert.deepEqual(narr.meanings.map((m) => m.insightId), [102, 103, 104, 112, 101])
  for (const m of narr.meanings) {
    assert.ok(m.evidenceIds.length > 0, '每条意义必须带证据 id：' + m.insightId)
    assert.ok(m.anchors.length > 0, '每条意义必须有锚：' + m.insightId)
    for (const eid of m.evidenceIds) assert.ok(m.anchors.includes(eid), 'anchors 要含全部证据 id')
    assert.equal(m.notEvidence, true)
    assert.equal(m.attribution, 'inference')
    assert.equal(m.kind, 'her-reading')
    assert.equal(m.autoInject, false)
    assert.equal(m.hedged, true)
  }
  const hedged = narr.meanings.find((m) => m.insightId === 104)
  assert.equal(hedged.hedgedMotive, true, '我猜…的动机读法要标 hedgedMotive')
  assert.ok(hedged.motiveWords.length > 0)
  assert.ok(!narr.meanings.some((m) => m.insightId === 105 || m.insightId === 106 || m.insightId === 107), '标签/绝对值/未软化动机不进意义层')
  assert.ok(!narr.meanings.some((m) => m.insightId === 108), 'proposed 不进意义层')
  // 旧看法从 revisions[].from 与 retired 认识来，带锚、不删。
  const oldByRev = narr.oldViews.find((o) => o.source === 'revision-from')
  assert.ok(oldByRev)
  assert.equal(oldByRev.insightId, 112)
  assert.equal(oldByRev.text, '他一上来就讲细节')
  assert.deepEqual(oldByRev.evidenceIds, [7])
  assert.equal(oldByRev.replacedBy, '他更可能先给结论再解释')
  const oldByRetired = narr.oldViews.find((o) => o.source === 'retired-insight')
  assert.ok(oldByRetired)
  assert.equal(oldByRetired.insightId, 109)
  assert.equal(oldByRetired.text, '他嘴上输得起')
  assert.deepEqual(oldByRetired.evidenceIds, [6])
  assert.match(oldByRetired.replacedBy, /#101/)

  // 贴标签率复算：输出里出现的断言字段不应再含类型词/绝对量词/未软化动机。
  for (const it of schema.items) {
    for (const txt of [it.when, it.expect, ...(it.expects || []).map((e) => e.text)]) {
      assert.deepEqual(findTypeLabels(txt), [], '图式含类型词：' + txt)
      assert.deepEqual(findAbsolutes(txt), [], '图式含绝对量词：' + txt)
    }
  }
  for (const m of narr.meanings) {
    assert.deepEqual(findTypeLabels(m.text), [], '意义含类型词：' + m.text)
    assert.deepEqual(findAbsolutes(m.text), [], '意义含绝对量词：' + m.text)
    assert.equal(labelHitsOf(m.text).motiveAsFact.length, 0, '意义不得把动机当事实：' + m.text)
  }
  for (const o of narr.oldViews) {
    assert.deepEqual(findTypeLabels(o.text), [], '旧看法含类型词：' + o.text)
    assert.deepEqual(findAbsolutes(o.text), [], '旧看法含绝对量词：' + o.text)
  }

  // 人话版：写清「图式/她的看法」「我推的」「证据 #」，不是事实清单。
  const text = formatProjection(all)
  assert.match(text, /图式（if-then 条件行为/)
  assert.match(text, /她的看法，不是事实清单/)
  assert.match(text, /我推的：/)
  assert.match(text, /证据 #1、#2/)
  assert.match(text, /认识 #101、#102/)
  assert.match(text, /贴标签率 0%/)
  assert.match(text, /PASS/)

  // 确定性：同一输入两次结果逐字一致。
  const again = buildProjections(clone(data), { now: NOW })
  assert.deepEqual(again.schema.items, all.schema.items)
  assert.deepEqual(again.narrative.meanings, all.narrative.meanings)
  assert.deepEqual(again.audit, all.audit)
})

/* ------------------------------------------------------------------ *
 * 状态机：active 的四道条件、例外优先、证据独立性
 * ------------------------------------------------------------------ */
function activeCase(override = {}) {
  const base = fixture()
  const p = base.points
  const byId = (id) => p.find((x) => x.id === id)
  if (override.onlyOne) {
    p.splice(p.indexOf(byId(102)), 1)
    byId(101).counterIds = [] // 只有 1 条认识、也没有例外 → 只能 candidate
  }
  if (override.noSearch) {
    delete byId(101).basis
    byId(101).revisions = [{ at: T + 9000, action: 'confirm' }]
    byId(101).counterIds = []
  }
  if (override.twoCounters) {
    byId(101).counterIds = [3, 4]
    byId(101).basis = { counterSearchedAt: T + 9000 }
  }
  if (override.sameEvidence) {
    byId(101).evidenceIds = [1]
    byId(102).evidenceIds = [1]
  }
  if (override.noFalsifier) delete byId(102).falsifier
  return base
}

test('R-P2-08：active 四道条件——≥2 条认识、证据不全重合、有反例搜索、每条有 falsifier；例外优先', () => {
  // 同一组（含认识 101）的那条图式；排除 103/112 的候选干扰。
  const pick = (s) => s.items.find((x) => x.insightIds.includes(101))
  const ok = schemaOf(activeCase(), { now: NOW })
  assert.equal(pick(ok).status, 'active')

  const noSearch = schemaOf(activeCase({ noSearch: true }), { now: NOW })
  assert.equal(pick(noSearch).status, 'candidate', '没有反例搜索记录不能标 active')
  assert.match(pick(noSearch).note, /反例搜索/)

  const twoCounters = schemaOf(activeCase({ twoCounters: true }), { now: NOW })
  assert.equal(pick(twoCounters).status, 'contested', '例外 ≥ 支持 → 两说/候选')
  assert.equal(pick(twoCounters).exceptionsCount, 2)
  assert.match(pick(twoCounters).note, /例外 ≥ 支持/)

  const sameEvidence = schemaOf(activeCase({ sameEvidence: true }), { now: NOW })
  assert.equal(pick(sameEvidence).evidenceAddsUp, false)
  assert.equal(pick(sameEvidence).status, 'candidate', '证据全重合不能算独立支撑')
  assert.match(pick(sameEvidence).note, /独立性不足/)

  const noFalsifier = schemaOf(activeCase({ noFalsifier: true }), { now: NOW })
  assert.equal(pick(noFalsifier).status, 'candidate', '有认识没写怎么算错 → 不标 active')
  assert.match(pick(noFalsifier).note, /falsifier/)

  const onlyOne = schemaOf(activeCase({ onlyOne: true }), { now: NOW })
  assert.equal(pick(onlyOne).status, 'candidate')
  assert.match(pick(onlyOne).note, /只有 1 条 active 认识/)
})

test('R-P2-08：研究稿嵌套 evidence[]/counter[] 也能读；同一张反例卡不重复列', () => {
  const data = clone(fixture())
  const p101 = data.points.find((p) => p.id === 101)
  delete p101.evidenceIds
  delete p101.counterIds
  p101.insight = {
    claim: p101.claim,
    status: 'confirmed',
    scope: p101.scope,
    falsifier: p101.falsifier,
    schemaKey: p101.schemaKey,
    evidence: [{ pointId: 1, kind: 'summary' }, { pointId: 2, kind: 'quote', quote: '他聊项目会问数字' }],
    counter: [{ pointId: 3, quote: '娱乐局他说做不成也不痛', note: '只收窄到没押身家的事', strength: 'weak', by: 'model' }],
    basis: { counterSearchedAt: T + 9000 },
  }
  const s = schemaOf(data, { now: NOW })
  const group = s.items.find((x) => x.insightIds.includes(101))
  assert.ok(group)
  assert.deepEqual(group.evidenceIds, [1, 2, 8], '嵌套 evidence[].pointId 要当证据')
  assert.deepEqual(group.counterIds, [3])
  assert.equal(group.exceptions.length, 1, '同一张反例卡不重复列（嵌套写法优先）')
  const ex = group.exceptions[0]
  assert.equal(ex.via, 'nested-counter')
  assert.equal(ex.counterId, 3)
  assert.equal(ex.strength, 'weak')
  assert.equal(ex.by, 'model')
  assert.match(ex.text, /娱乐局/)
  assert.match(ex.note, /只收窄/)
  assert.equal(group.status, 'active', JSON.stringify(group.note))
})

test('R-P2-08：写不出 when 的不是图式（但意义层可留）；嵌套研究稿字段也能读', () => {
  const cards = [
    { id: 1, kind: 'fact', title: '偏好辣', text: '他说吃火锅要特辣。', born: T },
    { id: 2, kind: 'fact', title: '改约', text: '朋友临时改约，他说先确认新时间。', born: T + 10 },
  ]
  const points = [
    ...cards,
    { id: 301, kind: 'insight', claim: '他口味偏辣，清淡的吃不惯', status: 'confirmed', evidenceIds: [1], falsifier: '他主动点清汤还说好吃', scope: '' },
    // 研究稿 §3.2 的嵌套形状：p.insight.{claim,evidence,counter,basis,status}
    {
      id: 302, kind: 'insight', layer: 'sediment', born: T + 20,
      insight: {
        claim: '当临时改约时，他更可能先确认新时间', scope: '临时改约', form: 'claim', about: 'he',
        status: 'active', falsifier: '若他直接答应却不确认时间，这条收回',
        evidence: [{ pointId: 2, kind: 'summary', quote: '朋友临时改约，他说先确认新时间' }],
        counter: [], basis: { counterSearchedAt: T + 30 },
        schemaKey: 'he|改约|先确认',
      },
    },
  ]
  const all = buildProjections({ points }, { now: NOW })
  assert.equal(all.schema.items.length, 1, '只有 302 写得出 when+expect')
  const it = all.schema.items[0]
  assert.equal(it.insightIds[0], 302)
  assert.deepEqual(it.evidenceIds, [2], '嵌套 evidence[].pointId 也要当证据')
  assert.match(it.when, /临时改约时/)
  assert.match(it.expect, /先确认新时间/)
  assert.equal(it.status, 'candidate', '单条认识不够 active')
  assert.equal(all.audit.unanchored, 0)
  assert.deepEqual(all.narrative.meanings.map((m) => m.insightId).sort(), [301, 302], '写不出 when 的 active 认识，意义层仍可留')
  assert.ok(all.narrative.meanings.every((m) => m.evidenceIds.length > 0 && m.anchors.length > 0))
  // 302 的嵌套 counter 是空数组；301 没有条件 —— schema 侧应记 missing-when。
  assert.equal(all.schema.skipped.find((x) => x.insightId === 301)?.reason, 'missing-when')
})

/* ------------------------------------------------------------------ *
 * 沙箱端到端：真走 addTool + sedimentTool；只读、不进注入、不落新 kind、不自动晋升
 * ------------------------------------------------------------------ */
const mainPoints = () => JSON.parse(readFileSync(join(SEAS_DIR, 'main', 'data.json'), 'utf8')).points
const mainFile = () => join(SEAS_DIR, 'main', 'data.json')

test('R-P2-08：沙箱端到端——真 sediment 流程 → 只读投影；不进注入；不落新 kind；不自动晋升', async () => {
  const add = async (title, text) => idOf(await addTool.execute({ title, text, kind: 'fact' }, {}))
  const e1 = await add('聊项目先看进度', '他说聊项目先看进度。')
  const e2 = await add('追问参考和数字', '他聊项目会追问参考和数字。')
  const e3 = await add('娱乐局不痛', '娱乐局他说做不成也不痛。')
  const e4 = await add('嘴上输得起', '他说自己嘴上输得起。')
  assert.ok(e1 && e2 && e3 && e4, '沙箱卡要落库')

  // 两条认识：同 scope → 同一条图式；各挂不同证据卡。
  const p1 = idOf(await sedimentTool.execute({ action: 'propose', claim: '他聊项目时更可能先问进度', evidenceIds: [e1], falsifier: '若他连续不问进度，这条收回', scope: '聊项目时' }, {}))
  const p2 = idOf(await sedimentTool.execute({ action: 'propose', claim: '他聊项目时更可能追问参考和数字', evidenceIds: [e2], falsifier: '若他不再追问参考，这条收回', scope: '聊项目时' }, {}))
  assert.ok(p1 && p2)
  assert.equal((await sedimentTool.execute({ action: 'confirm', id: p1 }, {})).ok, true)
  assert.equal((await sedimentTool.execute({ action: 'confirm', id: p2 }, {})).ok, true)
  assert.equal((await sedimentTool.execute({ action: 'counter', id: p1, counterIds: [e3], note: '娱乐局不算' }, {})).ok, true)

  // 标签认识：确认成 active 也应被投影拒掉。
  const pBad = idOf(await sedimentTool.execute({ action: 'propose', claim: '他就是控制狂', evidenceIds: [e1], falsifier: '若他从不控制别人，这条收回', scope: '任何时候' }, {}))
  assert.equal((await sedimentTool.execute({ action: 'confirm', id: pBad }, {})).ok, true)

  // 旧看法：先确认、再收回；同 scope → 进 oldViews。
  const pOld = idOf(await sedimentTool.execute({ action: 'propose', claim: '他嘴上输得起', evidenceIds: [e4], falsifier: '若他不再说输得起，这条收回', scope: '聊项目时' }, {}))
  assert.equal((await sedimentTool.execute({ action: 'confirm', id: pOld }, {})).ok, true)
  assert.equal((await sedimentTool.execute({ action: 'retire', id: pOld, note: '旧说法，收窄成上面两条' }, {})).ok, true)

  const beforeRaw = readFileSync(mainFile(), 'utf8')
  const beforeSha = sha(beforeRaw)
  const beforePts = JSON.parse(beforeRaw).points
  const insBefore = beforePts.filter((p) => p.kind === 'insight').map((p) => ({ id: p.id, status: p.status }))
  assert.ok(insBefore.some((x) => x.id === pBad && x.status === 'confirmed'), '标签认识确实 active')
  assert.ok(insBefore.some((x) => x.id === pOld && x.status === 'retired'), '旧认识确实 retired')

  const data = JSON.parse(beforeRaw)
  const all = buildProjections(data, { now: Date.now() })

  // 只读：data.json 逐字节不变；输入对象不变；认识状态不被自动晋升/改写。
  assert.equal(sha(readFileSync(mainFile(), 'utf8')), beforeSha, '投影不得写 data.json')
  const insAfter = mainPoints().filter((p) => p.kind === 'insight').map((p) => ({ id: p.id, status: p.status }))
  assert.deepEqual(insAfter, insBefore, '投影不得自动晋升/确认/收回任何认识')

  // 图式：一条 active，证据/反例/认识 id 齐。
  assert.equal(all.schema.items.length, 1, '只有「聊项目时」这一组 fig 式')
  const it = all.schema.items[0]
  assert.equal(it.status, 'active', JSON.stringify(it.note))
  assert.deepEqual(it.insightIds, [p1, p2])
  assert.deepEqual(it.evidenceIds, [e1, e2].sort((a, b) => a - b))
  assert.deepEqual(it.counterIds, [e3])
  assert.equal(it.exceptions[0].counterId, e3)
  assert.equal(it.notEvidence, true)
  // 标签认识：从图式与意义层都跳过。
  assert.ok(all.schema.skipped.some((x) => x.insightId === pBad && x.reason === 'label'))
  assert.ok(all.narrative.skipped.some((x) => x.insightId === pBad && x.reason === 'label'))
  // 意义层：2 条；旧看法：retired 进来、带锚。
  assert.deepEqual(all.narrative.meanings.map((m) => m.insightId).sort((a, b) => a - b), [p1, p2].sort((a, b) => a - b))
  for (const m of all.narrative.meanings) {
    assert.ok(m.evidenceIds.length > 0 && m.anchors.length > 0)
    assert.equal(m.notEvidence, true)
  }
  const old = all.narrative.oldViews.find((o) => o.insightId === pOld)
  assert.ok(old, 'retired 认识应作为旧看法保留')
  assert.equal(old.text, '他嘴上输得起')
  assert.deepEqual(old.evidenceIds, [e4])
  assert.equal(old.anchors.length > 0, true)

  // 审计：每条带证据 id；无锚 0；贴标签率 0；动机当事实 0。
  assert.equal(all.audit.ok, true, JSON.stringify(all.audit))
  assert.equal(all.audit.unanchored, 0)
  assert.equal(all.audit.missingAnchors, 0)
  assert.equal(all.audit.total, 4, '1 图式 + 2 意义 + 1 旧看法')
  assert.equal(all.audit.labels, 0)
  assert.equal(all.audit.labelRatePct, 0)
  assert.equal(all.audit.motiveAsFact, 0)
  for (const item of [...all.schema.items, ...all.narrative.meanings, ...all.narrative.oldViews]) {
    assert.ok(item.evidenceIds && item.evidenceIds.length > 0, '每条都要带证据 id')
  }

  // 格式：人话版写清「我推的 / 她的看法 / 证据 #」。
  const text = formatProjection(all)
  assert.match(text, /我推的：他聊项目时更可能先问进度/)
  assert.match(text, /证据 #/)
  assert.match(text, /我原来这么看：他嘴上输得起/)
  assert.match(text, /贴标签率 0%/)
  assert.match(text, /PASS/)
  assert.ok(!/他就是控制狂/.test(text), '标签认识的正文不应进投影')

  // 不落新 kind & 不改 KINDS。
  assert.equal(KINDS.schema, undefined, '不得新增 KINDS.schema')
  assert.equal(KINDS.narrative, undefined, '不得新增 KINDS.narrative')
  assert.ok(!mainPoints().some((p) => ['schema', 'narrative', 'schema-projection', 'narrative-projection'].includes(String(p.kind))), 'data.points 不得出现 schema/narrative 新 kind')
  for (const item of [...all.schema.items, ...all.narrative.meanings, ...all.narrative.oldViews]) {
    assert.ok(!['schema', 'narrative'].includes(String(item.kind)), '投影对象不落成 memory kind')
  }

  // 不进注入：静态不引用 + 真注入输出里没有投影块。
  const injectSrc = readFileSync(new URL('../lib/inject.js', import.meta.url), 'utf8')
  assert.ok(!/projection\.js/.test(injectSrc), 'inject.js 不得引用 projection.js')
  assert.ok(!/\bschemaOf\b|\bnarrativeOf\b|\bbuildProjections\b/.test(injectSrc), 'inject.js 不得调用投影函数')
  mkdirSync(join(SEAS_DIR, 'main', 'raw'), { recursive: true })
  mountAutoInject({ on() {}, get() { return null } })
  const injected = String(globalThis.__dshInjectBuild('test', '他聊项目时一般会怎样') || '')
  assert.ok(!injected.includes(SCHEMA_LABEL), '图式投影不得自动进注入')
  assert.ok(!injected.includes(NARRATIVE_LABEL), '叙事投影不得自动进注入')
  assert.ok(!/图式（if-then|她的看法，不是事实清单/.test(injected), '注入里不得出现投影块')
  assert.match(injected, /【我大概看出来的】/, '现有认识注入块保持原样')

  // 说明里写清只读口径。
  assert.match(formatSchema(all.schema), /不落库、不注入、不当证据/)
  assert.match(formatNarrative(all.narrative), /不是证据、不进注入、不落库/)
  void ACTIVE_INSIGHT_STATUSES
})

test('R-P2-08：空库/无认识 → 0/0 且审计 PASS；审计能抓出被篡改的标签/无锚（不是橡皮图章）', () => {
  for (const data of [{ points: [] }, { points: [{ id: 1, kind: 'fact', title: '一张普通卡', text: '普通正文', born: T }] }]) {
    const all = buildProjections(data, { now: NOW })
    assert.equal(all.schema.items.length, 0)
    assert.equal(all.narrative.meanings.length, 0)
    assert.equal(all.narrative.oldViews.length, 0)
    assert.equal(all.audit.ok, true)
    assert.equal(all.audit.total, 0)
    assert.equal(all.audit.labelRatePct, 0)
    assert.match(all.audit.note, /分母为 0/)
    assert.match(formatSchema(all.schema), /现在没有可投影的 active 认识/)
    assert.match(formatNarrative(all.narrative), /现在没有可投影的 active 认识/)
    assert.doesNotThrow(() => formatProjection(all))
  }

  const data = fixture()
  const good = buildProjections(data, { now: NOW })
  assert.equal(good.audit.ok, true)

  // 1) 塞一条贴标签的断言进 expect → 贴标签率 1/3 > 5%，审计必须失败。
  const badLabel = clone(good)
  badLabel.schema.items[0].expect = '他就是控制狂'
  const a1 = auditProjection(badLabel, { points: data.points, now: NOW })
  assert.equal(a1.ok, false, '贴标签审计必须是真检查')
  assert.ok(a1.labels >= 1)
  assert.ok(a1.labelRatePct > 5, '1/3 应超过 5%：' + a1.labelRatePct)

  // 2) 抽掉一条的 evidenceIds/anchors → 无锚 > 0，审计失败。
  const badAnchor = clone(good)
  badAnchor.narrative.meanings[0].evidenceIds = []
  badAnchor.narrative.meanings[0].anchors = []
  const a2 = auditProjection(badAnchor, { points: data.points, now: NOW })
  assert.equal(a2.ok, false)
  assert.ok(a2.unanchored >= 1)

  // 3) 锚到不存在的卡 → missingAnchors > 0，审计失败。
  const badUnresolved = clone(good)
  badUnresolved.narrative.meanings[0].evidenceIds = [99999]
  badUnresolved.narrative.meanings[0].anchors = [99999]
  const a3 = auditProjection(badUnresolved, { points: data.points, now: NOW })
  assert.equal(a3.ok, false)
  assert.ok(a3.missingAnchors >= 1)

  // 4) 塞一条未软化的动机当事实 → motiveAsFact > 0，审计失败。
  const badMotive = clone(good)
  badMotive.narrative.meanings[0].text = '他其实不想做这个项目'
  const a4 = auditProjection(badMotive, { points: data.points, now: NOW })
  assert.equal(a4.ok, false)
  assert.ok(a4.motiveAsFact >= 1)
})

test('R-P2-08：反脸谱检测器本身——定语不算动机、软化才算；when 拆法可解释', () => {
  assert.ok(findTypeLabels('他就是控制狂').length > 0)
  assert.ok(findTypeLabels('他是个控制狂').length > 0)
  assert.ok(findTypeLabels('他更可能先问进度和数字').length === 0)
  assert.ok(findAbsolutes('他永远先看数字再谈').length > 0)
  assert.ok(findAbsolutes('他更可能先问进度和数字').length === 0)
  assert.ok(findMotiveClaims('他其实不想做这个项目').length > 0)
  assert.ok(findMotiveClaims('他想了想说').length === 0, '「想了想」不是动机')
  assert.ok(findMotiveClaims('他在意的项目上，他更可能先问进度').length === 0, '「他在意的项目」是定语，不算把动机当事实')
  assert.ok(findMotiveClaims('他在意的是真押上心的事').length > 0)
  assert.equal(labelHitsOf('我猜他在意的是真押上心的事').motiveAsFact.length, 0, '带「我猜」是软化读法')
  assert.equal(hasHedge('我猜他在意的是真押上心的事'), true)
  assert.equal(labelHitsOf('他其实不想做这个项目').motiveAsFact.length > 0, true)
  assert.ok(LABEL_WORDS.includes('控制狂') && ABSOLUTE_WORDS.includes('永远'))

  // 条件拆法：claim 里的「当…时/在…上」优先；其次 scope；再其次实体；都没有 → null。
  const c1 = conditionOf({ claim: '当聊到他在意的项目时，他更可能先问进度和数字', scope: '聊项目时' })
  assert.equal(c1.whenSource, 'claim')
  assert.match(c1.when, /聊到他在意的项目时/)
  assert.equal(c1.expect, '他更可能先问进度和数字')
  const c2 = conditionOf({ claim: '在朋友临时改约这件事上，他更可能说没事', scope: '改约' })
  assert.equal(c2.whenSource, 'claim')
  assert.match(c2.expect, /^他更可能说没事/)
  const c3 = conditionOf({ claim: '他更可能先看数字', scope: '吃饭' })
  assert.equal(c3.whenSource, 'scope')
  assert.equal(c3.when, '在「吃饭」这件事上')
  const c4 = conditionOf({ claim: '他口味偏辣，清淡的吃不惯', scope: '' })
  assert.equal(c4, null)
  const c5 = conditionOf({ claim: '他先问进度', when: '聊方案时', expect: '先给结论' })
  assert.equal(c5.whenSource, 'structured')
  assert.equal(c5.when, '聊方案时')
  assert.equal(c5.expect, '先给结论')

  // active 判定：proposed 不算，supported/confirmed 算；dead/needsReview 不算。
  assert.equal(isActiveInsight({ id: 1, kind: 'insight', status: 'proposed' }), false)
  assert.equal(isActiveInsight({ id: 1, kind: 'insight', status: 'supported' }), true)
  assert.equal(isActiveInsight({ id: 1, kind: 'insight', status: 'confirmed' }), true)
  assert.equal(isActiveInsight({ id: 1, kind: 'insight', status: 'confirmed', needsReview: true }), false)
  assert.equal(isActiveInsight({ id: 1, kind: 'insight', status: 'confirmed', dead: true }), false)
  assert.equal(insightStatusOf({ kind: 'insight', insight: { status: 'active' } }), 'active')
  assert.equal(activeInsightPoints({ points: [{ id: 1, kind: 'insight', status: 'confirmed' }, { id: 2, kind: 'insight', status: 'proposed' }] }).length, 1)
})
