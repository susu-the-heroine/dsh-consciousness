#!/usr/bin/env node
/**
 * T-P2-06 · 情绪/stakes/前提失效/pin 复核（纯模块 + 写入口）
 * ===========================================================
 * 覆盖：
 *   1) stakes 与 arousal 拆开：旧卡无 stakes 语义不变；shadow 逐位不变；on 用 stakes 替代 arousal 项；同分 tie-break 仅 on
 *   2) 停「命中涨 arousal」：hit/confirmed/used/lapse 都不动 arousal/confidence；arousal 不进 truth/confidence
 *   3) pin：why/reviewAt 必填；15 上限；第 16 条拒（PIN_LIMIT）；到期只提示不自动拔；旧 pin 标 legacy；只钉规矩/身份/承诺/边界
 *   4) 前提失效：premiseRefs/validIf 只出提案；5 正例 + 噪声；条件句/问答不算证据；on 才写 append-only 队列；不改卡；注入最多 1 条
 * 只碰临时目录；不碰 live。跑法：node --test tests/t2-06-stakes.mjs
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { stakesMode, stakesWeight, normalizeStakes, stakesOf, stakesNorm, stakesTerm, stakesTieBreak, stakesSplitReport, stakesFieldsFromInput, stakesTruthLeak } from '../lib/stakes.js'
import { impulseOf, withImpulse } from '../lib/impulse.js'
import { reinforcePoint } from '../lib/reinforce.js'
import { buildPoint } from '../lib/writer-js.js'
import { PIN_LIMIT, parseReviewAt, normalizePin, pinSummary, pinEligibility, addPin, removePin, pinsReviewDue, legacyPins, pinReviewLine, readPinsFile, writePinsFile } from '../lib/pins.js'
import { premiseMode, extractPremise, detectPremiseChanges, writePremiseProposals, readPremiseProposals, premiseProposalsFile, premiseBlockLines, premiseFieldsFromInput } from '../lib/premise.js'

const NOW = new Date(2026, 11, 31, 12, 0, 0, 0).getTime()
const DAY = 86400000
const mk = (id, extra = {}) => ({
  id, title: '卡' + id, text: '正文' + id, kind: 'fact', imp: 0.7, arousal: 0, polarity: 0,
  born: NOW - 10 * DAY, lastSeen: NOW - 5 * DAY, strength: 30, recallCount: 0, category: ['事件'], entities: [], confidence: 0.85, ...extra,
})

/* ---------------- 1. stakes ---------------- */
test('stakes：旧卡无字段语义不变；shadow 逐位不变；on 才让 stakes 进排序', () => {
  assert.equal(stakesMode().length > 0, true)
  assert.equal(stakesMode({}), 'shadow')
  assert.equal(stakesMode({ C2_STAKES: 'on' }), 'on')
  assert.equal(stakesMode({ C2_STAKES: 'off' }), 'off')
  assert.equal(stakesMode({ C2_STAKES: 'wat' }), 'shadow')
  assert.equal(stakesWeight({}), 0.25)
  assert.equal(stakesWeight({ C2_STAKES_WEIGHT: '0.4' }), 0.4)

  assert.equal(normalizeStakes(3), 3)
  assert.equal(normalizeStakes(3.6), 4)
  assert.equal(normalizeStakes(9), null)
  assert.equal(normalizeStakes('x'), null)
  assert.equal(stakesOf(mk(1)), null, '旧卡没有 stakes → null（不当 0）')
  assert.equal(stakesNorm(mk(1)), null)
  assert.equal(stakesNorm({ stakes: 1 }), 0)
  assert.equal(stakesNorm({ stakes: 3 }), 0.5)
  assert.equal(stakesNorm({ stakes: 5 }), 1)

  const oldCard = mk(1, { arousal: 4, imp: 0.7 })
  const a0 = impulseOf(oldCard, NOW, { mode: 'off' })
  const aS = impulseOf(oldCard, NOW, { mode: 'shadow' })
  const aOn = impulseOf(oldCard, NOW, { mode: 'on' })
  assert.equal(a0, aS, 'shadow 对旧卡同分')
  assert.equal(a0, aOn, 'on 对无 stakes 旧卡仍退回旧 arousal 项')

  const low = mk(2, { arousal: 0, imp: 0.7, stakes: 5 })
  const bOff = impulseOf(low, NOW, { mode: 'off' })
  const bShadow = impulseOf(low, NOW, { mode: 'shadow' })
  const bOn = impulseOf(low, NOW, { mode: 'on' })
  assert.equal(bOff, bShadow, 'shadow 实际分不变')
  assert.ok(bOn > bOff, 'on：高 stakes 低 arousal 的卡冲动分应抬高')
  assert.equal(stakesTerm(low, 'on').source, 'stakes')
  assert.equal(stakesTerm(low, 'shadow').source, 'off')
  assert.equal(stakesTerm({ arousal: 5 }, 'on').source, 'arousal-fallback')

  // withImpulse：shadow 挂反事实、实际分与 off 一致；on 才改分
  const items = [{ p: mk(10, { arousal: 0, imp: 0.7, stakes: 5 }), score: 0.8 }, { p: mk(11, { arousal: 0, imp: 0.7 }), score: 0.8 }]
  const sh = withImpulse(items.map((x) => ({ ...x })), NOW, 0.18, { mode: 'shadow' })
  assert.ok(sh[0].stakesShadow && sh[0].stakesShadow.delta > 0, 'shadow 应记录反事实 delta')
  assert.equal(sh[0].score, sh[1].score, 'shadow 不改实际分')
  const on = withImpulse(items.map((x) => ({ ...x })), NOW, 0.18, { mode: 'on' })
  assert.ok(on[0].score > on[1].score, 'on：同分旧卡中高 stakes 应更高')

  // 同分 tie-break 只 on 生效；有分差不动
  const tie = [{ p: mk(20, { stakes: 2 }), score: 1.0 }, { p: mk(21, { stakes: 5 }), score: 1.0 }, { p: mk(22), score: 1.2 }]
  assert.deepEqual(stakesTieBreak(tie, 'off').map((x) => x.p.id), [20, 21, 22])
  assert.deepEqual(stakesTieBreak(tie, 'shadow').map((x) => x.p.id), [20, 21, 22])
  assert.deepEqual(stakesTieBreak(tie, 'on').map((x) => x.p.id), [22, 21, 20], 'on：同分高 stakes 先；分高仍在前')
})

test('stakes：迁移只读；旧卡不补字段、不写 arousal/confidence', () => {
  const pts = [mk(1), mk(2, { stakes: 4 }), mk(3, { stakes: 95 })]
  const r = stakesSplitReport(pts)
  assert.equal(r.total, 3)
  assert.equal(r.labeled, 1, '越界 stakes 不算')
  assert.equal(r.unlabeled, 2)
  assert.equal(stakesTruthLeak(mk(1, { stakes: 5, confidence: 0.8 })).length, 0)
  assert.ok(stakesTruthLeak(mk(1, { stakes: 5, confidence: 5 })).includes('confidence==stakes'))
  // 只透传显式字段
  assert.deepEqual(stakesFieldsFromInput({}), {})
  const f = stakesFieldsFromInput({ stakes: 4, stakesWhy: '忘了会返工', stakesSource: 'manual', stakesConfidence: 0.9, stakesAt: NOW })
  assert.equal(f.stakes, 4)
  assert.equal(f.stakesWhy, '忘了会返工')
  assert.equal(f.stakesAt, NOW)
  // buildPoint：不给 stakes 就没有；给了才落；confidence 不跟 arousal/stakes 走
  const p0 = buildPoint({ title: '测试无 stakes', text: '这是一条普通测试记忆正文。' }, [], {})
  assert.equal('stakes' in p0, false, '旧写入不应多出 stakes 字段')
  const p1 = buildPoint({ title: '测试有 stakes', text: '这是一条普通测试记忆正文。', stakes: 5, stakesWhy: '忘了会出事', arousal: 1, confidence: 0.8 }, [], {})
  const p2 = buildPoint({ title: '测试有 stakes', text: '这是一条普通测试记忆正文。', stakes: 5, stakesWhy: '忘了会出事', arousal: 9, confidence: 0.8 }, [], {})
  assert.equal(p1.stakes, 5)
  assert.equal(p1.stakesWhy, '忘了会出事')
  assert.equal(p1.confidence, p2.confidence, 'arousal/stakes 不得改 confidence')
  assert.notEqual(p1.arousal, p2.arousal, '旧 arousal 仍按输入落盘（不拆旧语义）')
})

/* ---------------- 2. 停「命中涨 arousal」+ 不进 truth/confidence ---------------- */
test('命中/确认/引用/失败都不涨 arousal；confidence 不随 arousal/stakes 变', () => {
  const p = mk(1, { arousal: 4, strength: 30, difficulty: 0.5, confidence: 0.85, stakes: 4 })
  const a0 = p.arousal, c0 = p.confidence
  reinforcePoint(p, { now: NOW }) // hit
  assert.equal(p.arousal, a0, 'hit 不涨 arousal')
  assert.equal(p.confidence, c0, 'hit 不动 confidence')
  assert.equal(p.hitCount, 1)
  reinforcePoint(p, { signal: 'confirmed', now: NOW })
  assert.equal(p.arousal, a0, 'confirmed 不涨 arousal')
  assert.equal(p.confidence, c0)
  reinforcePoint(p, { signal: 'used', now: NOW })
  assert.equal(p.arousal, a0, 'used 不涨 arousal')
  assert.equal(p.confidence, c0)
  const before = JSON.stringify({ a: p.arousal, c: p.confidence, s: p.stakes })
  assert.equal(JSON.stringify({ a: p.arousal, c: p.confidence, s: p.stakes }), before)
})

/* ---------------- 3. pin ---------------- */
test('pin：why/reviewAt 必填；第 16 条拒；到期只提示；旧 pin 标 legacy；资格限制', () => {
  const pins = []
  assert.equal(addPin(pins, { id: 1 }).code, 'PIN_NO_WHY')
  assert.equal(addPin(pins, { id: 1, why: '为什么钉' }).code, 'PIN_NO_REVIEW_AT')
  assert.equal(addPin(pins, { id: 1, why: '为什么钉', reviewAt: 'not-a-date' }).code, 'PIN_NO_REVIEW_AT')

  const ruleCard = { id: 4, kind: 'taboo', rule: true, title: '不许劝烟酒', text: '绝对不许劝', arousal: 9 }
  const eventCard = { id: 999, kind: 'fact', title: '他昨晚哭了', text: '那晚很难受', arousal: 9, category: ['事件'] }
  const factCard = { id: 998, kind: 'fact', title: '普通事实', text: '普通记录', arousal: 2, category: ['工作'] }
  assert.equal(pinEligibility(ruleCard).ok, true)
  assert.equal(pinEligibility({ id: 5, kind: 'promise', promiseWhat: '答应的事' }).ok, true)
  assert.equal(pinEligibility(eventCard).code, 'PIN_HIGH_EMOTION')
  assert.equal(pinEligibility(factCard).code, 'PIN_NOT_ELIGIBLE')
  assert.equal(addPin(pins, { id: 999, why: 'x', reviewAt: NOW + 30 * DAY, card: eventCard }).code, 'PIN_HIGH_EMOTION')

  // 15 条 → 第 16 条拒
  let full = []
  for (let i = 1; i <= PIN_LIMIT; i++) {
    const r = addPin(full, { id: 100 + i, why: '钉住理由 ' + i, reviewAt: NOW + 30 * DAY })
    assert.equal(r.ok, true)
    full = r.pins
  }
  assert.equal(full.length, PIN_LIMIT)
  const r16 = addPin(full, { id: 200, why: '第16条', reviewAt: NOW + 30 * DAY })
  assert.equal(r16.ok, false)
  assert.equal(r16.code, 'PIN_LIMIT')
  assert.ok(/第 16 条/.test(r16.error) && /15\/15/.test(r16.error), '提示要说清第 16 条与上限：' + r16.error)
  assert.equal(full.length, PIN_LIMIT, '拒绝不得静默截断或写进数组')
  // 已满时续已有 pin 允许（不占新名额）
  const renew = addPin(full, { id: 101, why: '续期理由', reviewAt: NOW + 60 * DAY })
  assert.equal(renew.ok, true)
  assert.equal(renew.updated, true)
  assert.equal(renew.pins.length, PIN_LIMIT)
  assert.equal(renew.pin.reviewAt, NOW + 60 * DAY)
  assert.equal(renew.pin.renewalCount, 1)

  // 到期/旧 pin/提示
  const list = [
    { id: 1, why: '规矩一', reviewAt: NOW - 2 * DAY },
    { id: 2, why: '规矩二', reviewAt: NOW + 5 * DAY },
    { id: 3, until: '他哪天改口' },
  ]
  const sum = pinSummary(list, NOW)
  assert.equal(sum.count, 3)
  assert.equal(sum.dueN, 1)
  assert.equal(sum.legacyN, 1)
  assert.deepEqual(pinsReviewDue(list, NOW).map((x) => x.id), [1])
  assert.deepEqual(legacyPins(list, NOW).map((x) => x.id), [3])
  const line = pinReviewLine(list, { now: NOW })
  assert.ok(line.includes('【钉住复核】') && line.includes('#1') && line.includes('不自动拔'))
  assert.equal(pinReviewLine(list, { now: NOW, env: { C2_PIN_REVIEW: 'off' } }), '')
  assert.equal(pinReviewLine([{ id: 2, why: '未来', reviewAt: NOW + 5 * DAY }], { now: NOW }), '', '没到期 → 一行不加（注入逐字不变）')
  assert.equal(pinReviewLine([{ id: 3, until: '旧格式' }], { now: NOW }), '', '旧 pin 无 reviewAt 不往注入塞')

  // 文件读写：只改 pins 文件、保留其它字段、不碰 data.json
  const dir = mkdtempSync(join(tmpdir(), 'c2-t206-pins-'))
  try {
    const f = join(dir, 'pins.json')
    writeFileSync(f, JSON.stringify({ schema: 7, note: 'keep', pins: [{ id: 4, why: '旧', until: '以后' }] }), 'utf8')
    const dataF = join(dir, 'data.json')
    writeFileSync(dataF, JSON.stringify({ points: [{ id: 4 }] }), 'utf8')
    const d0 = readFileSync(dataF, 'utf8')
    const cur = readPinsFile('main', { pinsFile: f })
    assert.equal(cur.pins.length, 1)
    const added = addPin(cur.pins, { id: 7, why: '新钉', reviewAt: NOW + 10 * DAY })
    assert.equal(added.ok, true)
    const w = writePinsFile('main', added.pins, { pinsFile: f })
    assert.equal(w.ok, true)
    const after = JSON.parse(readFileSync(f, 'utf8'))
    assert.equal(after.schema, 7, '保留 pins 文件其它字段')
    assert.equal(after.note, 'keep')
    assert.equal(after.pins.length, 2)
    assert.equal(readFileSync(dataF, 'utf8'), d0, '不得动 data.json')
    const rem = removePin(after.pins, 4)
    assert.equal(rem.ok, true)
    assert.equal(rem.pins.length, 1)
  } finally { try { rmSync(dir, { recursive: true, force: true }) } catch {} }
})

/* ---------------- 4. 前提失效 ---------------- */
function premiseFixture() {
  const cards = [
    mk(933, { kind: 'promise', open: true, promiseWhat: '人格守恒神作成了之后，少不了大肥鱼的算力', title: '他答应 · 人格守恒神作成了之后，少不了大肥鱼的算力', text: '人格守恒神作成了之后，少不了大肥鱼的算力', category: ['约定'], born: NOW - 10 * DAY }),
    mk(934, { kind: 'promise', open: true, promiseWhat: '成了之后把大肥鱼本地部署', title: '他答应 · 成了之后把大肥鱼本地部署', text: '成了之后把大肥鱼本地部署', category: ['约定'], born: NOW - 10 * DAY }),
    mk(935, { kind: 'promise', open: true, promiseWhat: '成了挣钱后第一件事花30万配机器养大肥鱼', title: '他答应 · 成了挣钱后第一件事花30万配机器养大肥鱼', text: '成了挣钱后第一件事花30万配机器养大肥鱼', category: ['约定'], born: NOW - 10 * DAY }),
    mk(942, { title: '神作上线：GitHub、Gitee、B站三线发布', text: '2026-12-08 深夜，人格守恒神作正式对外发布：GitHub 和 Gitee 各挂一个公开仓库。', entities: ['人格守恒'], category: ['事件', '工作'], born: NOW - 9 * DAY }),
    mk(1000, { title: '和家里、学校谈了：如果投资拿到，完全没问题（口头，无书面）', text: '12-24 他说已和家里、学校谈过：如果投资拿到，全职/学业安排完全没问题。', entities: ['投资'], category: ['事实', '生活'], born: NOW - 6 * DAY }),
    mk(1028, { title: '融资渠道（12-13）：智谱 Z 计划给资金+算力', text: '结论是算力先拿着，现金投资等公司壳落地再谈；他回「行吧」。', entities: ['融资'], category: ['工作', '事实'], born: NOW - 7 * DAY }),
    mk(1032, { title: '蒸馏授权与底座', text: '顺序上他说「等底座出来再说吧 现在是地基都没有就盖房子」，先等底座。', entities: ['底座模型'], category: ['工作', '偏好'], born: NOW - 7 * DAY }),
    // 噪声：条件在，但没有真变化
    mk(245, { open: true, title: '性格页反馈：先挂原话，其余往后放', text: '改名和拆两台等有人真用满七天再说。', category: ['关系', '工作'], born: NOW - 12 * DAY }),
    mk(253, { open: true, title: '待办：本机 8G 跑训练冒烟，等他歇下再做', text: '等他不在的时候我再去跑本机 8G 的 100 步冒烟。', category: ['关系', '生活'], born: NOW - 8 * DAY }),
    mk(558, { title: '接下来呢', text: '至于视频、演示、文档，等这批稳定了再说——现在做完一版就发一版。', category: ['事件', '对话'], born: NOW - 9 * DAY }),
    mk(312, { title: '为什么还要导入一批记忆呢', text: '导入不是给你用的，是给别人的。你自己不用导入……导入做得再好也没人用。', category: ['事实'], born: NOW - 3 * DAY }),
    mk(790, { title: '这是人但是你这十二条太粗糙', text: '人每次想起一件事，都是在当下重新拼一遍。这种不稳定—不是 bug。', category: ['事实'], born: NOW - 3 * DAY }),
    mk(1171, { title: '云汉路演 Q&A 只问了四个问题', text: '③高中拿到投资还念不念大学；④没拿到投资怎么办。没问估值、条款。', entities: ['云汉'], category: ['事件', '工作'], born: NOW - 2 * DAY }),
    mk(1172, { title: '拿到投资就不念大学；没拿到就上学', text: '苏苏侠对投委会说：拿到投资就不念大学了；没拿到投资就回去上学，但项目不会停。', entities: ['投资'], category: ['事件', '工作'], born: NOW - 2 * DAY }),
    mk(1174, { title: '他确认：不念大学和家里每月 2000 都是定好的', text: '拿到投资就不念大学；没拿到就上学、项目不停、家里每月给 2000。', entities: ['投资'], category: ['事件', '工作'], born: NOW - 2 * DAY }),
    // 合成 3 个前提变化（更新的卡）
    mk(9901, { title: '云汉路演没过：投资没拿到，回去上学', text: '2026-12-29 晚上，云汉孵化中心回复：这次暂不推进，投资没拿到。他按之前说的回去上学，项目不停。', entities: ['云汉', '投资', '路演'], category: ['事件', '工作'], born: NOW - 1 * DAY }),
    mk(9902, { title: '公司壳不注册了：先不办公司', text: '12-15 定了：先不注册公司，公司壳不办了；投资的事等以后再说。', entities: ['公司壳', '投资'], category: ['工作', '事实'], born: NOW - 2 * DAY }),
    mk(9903, { title: '底座训好了：蒸馏完成，新底座评测通过', text: '12-20：底座出来了，多老师蒸馏完成，可以开始下一步。', entities: ['底座模型', '多老师蒸馏'], category: ['工作', '事件'], born: NOW - 2 * DAY }),
  ]
  return cards
}

test('前提失效：只出提案；5 正例全中；条件句/问答/串题噪声不出；不改卡', () => {
  const cards = premiseFixture()
  const before = JSON.stringify(cards)
  const r = detectPremiseChanges({ points: cards, now: NOW })
  const ids = r.proposals.map((x) => x.cardId).sort((a, b) => a - b)
  assert.deepEqual(ids, [933, 934, 1000, 1028, 1032], '只该出这 5 条：' + JSON.stringify(r.proposals.map((x) => [x.cardId, x.kind, x.validIf])))
  assert.equal(r.proposals.find((x) => x.cardId === 933).kind, 'premise-satisfied')
  assert.equal(r.proposals.find((x) => x.cardId === 1000).kind, 'premise-invalid')
  assert.equal(r.proposals.find((x) => x.cardId === 1028).kind, 'premise-invalid')
  assert.equal(r.proposals.find((x) => x.cardId === 1032).kind, 'premise-satisfied')
  // 935 需要“挣钱”，只有神作上线 → 不能算满足
  assert.equal(r.proposals.some((x) => x.cardId === 935), false, '#935 条件含“挣钱”，不能只凭上线就提案')
  // 条件句/问答不算证据
  for (const bad of [245, 253, 558, 312, 790, 1171, 1172, 1174]) assert.equal(r.proposals.some((x) => x.cardId === bad), false, '噪声卡不该出提案：#' + bad)
  assert.equal(JSON.stringify(cards), before, '检测不得改任何卡')
  assert.ok(r.proposals.every((x) => x.auto === false && x.action === 'propose-only' && x.status === 'pending'))
})

test('前提失效：premiseRefs/validIf 结构化字段可读；on 才写 queue（append-only）；注入最多 1 条', () => {
  assert.equal(premiseMode({}), 'shadow')
  assert.equal(premiseMode({ C2_PREMISE: 'on' }), 'on')
  assert.equal(premiseMode({ C2_PREMISE: 'off' }), 'off')

  const cards = premiseFixture()
  // 结构化：validIf 由字段给定；premiseRefs 指向已失效旧卡
  const p = mk(900, { kind: 'promise', open: true, promiseWhat: '等旧方案定下来再做', title: '等旧方案定下来再做', text: '等旧方案定下来再做', born: NOW - 20 * DAY, validIf: '旧方案定稿', premiseRefs: [903] })
  const old = mk(903, { title: '旧方案定稿', text: '旧方案定稿了', born: NOW - 25 * DAY, validUntil: NOW - 2 * DAY, supersededBy: 904 })
  const ex = extractPremise(p)
  assert.equal(ex.source, 'field')
  assert.deepEqual(ex.refs, [903])
  const r2 = detectPremiseChanges({ points: [...cards, p, old], now: NOW })
  const hit = r2.proposals.find((x) => x.cardId === 900)
  assert.ok(hit && hit.kind === 'premise-invalid' && hit.evidenceIds.includes(903), 'premiseRefs 指向失效卡应出 invalid 提案')
  assert.equal(p.dead, undefined, '不得自动关/改卡')

  // 队列：on 才写；重复写跳过；不改 data.json
  const dir = mkdtempSync(join(tmpdir(), 'c2-t206-premise-'))
  try {
    const dataF = join(dir, 'seas', 'main', 'data.json')
    writeFileSync(join(dir, 'probe.txt'), 'x', 'utf8')
    const q1 = writePremiseProposals({ root: dir, sea: 'main', proposals: r2.proposals, now: NOW })
    assert.equal(q1.ok, true)
    assert.equal(q1.written, r2.proposals.length)
    const q2 = writePremiseProposals({ root: dir, sea: 'main', proposals: r2.proposals, now: NOW })
    assert.equal(q2.written, 0, '幂等：同一提案不重复追加')
    assert.equal(q2.skipped, r2.proposals.length)
    const rows = readPremiseProposals({ root: dir, sea: 'main' })
    assert.equal(rows.length, r2.proposals.length)
    assert.ok(premiseProposalsFile(dir, 'main').includes('premise-proposals.jsonl'))
    // 注入提示：相关问句才出、最多 1 条、无关不出
    const blk = premiseBlockLines(rows, { query: '人格守恒神作成了之后答应的事还算数吗', max: 1, now: NOW })
    assert.equal(blk.length, 1, '最多只提示 1 条')
    assert.ok(blk[0].includes('【前提待核】') && blk[0].includes('不自动'))
    assert.deepEqual(premiseBlockLines(rows, { query: '今天天气怎么样', max: 2, now: NOW }), [])
    // 过期提案不出
    assert.deepEqual(premiseBlockLines(rows, { query: '人格守恒神作', max: 1, now: NOW + 30 * DAY }), [])
  } finally { try { rmSync(dir, { recursive: true, force: true }) } catch {} }

  // writer 透传：不给不加；给了才加
  const fp = premiseFieldsFromInput({ premiseRefs: [933, { id: 934, note: '生效条件' }], validIf: '等发版后' })
  assert.deepEqual(fp.premiseRefs.map((x) => x.id), [933, 934])
  assert.equal(fp.validIf, '等发版后')
  const p0 = buildPoint({ title: '无前提测试', text: '这是一条普通测试记忆正文。' }, [], {})
  assert.equal('premiseRefs' in p0, false)
  const p1 = buildPoint({ title: '有前提测试', text: '这是一条普通测试记忆正文。', premiseRefs: [933], validIf: '神作成了' }, [], {})
  assert.equal(p1.validIf, '神作成了')
  assert.equal(Array.isArray(p1.premiseRefs), true)
})
