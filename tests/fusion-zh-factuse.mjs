/**
 * H54 · 中文事实现用（日期 / 旧值双快照 / 承诺范围 / 规则vs事实 / 实体名）
 * 只做无 LLM 的确定性检查：
 *   - 用 H43 原题/原包（只读）核对命中与格式；不改 gold、不改 H43 prompt/结果；
 *   - 验证产品层 helper（hottext）与注入/工具接线；检查不逐题硬编码；
 *   - 不调 LLM、不写 live、不跑 reader/judge；不增新依赖。
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { TEST_HOME } from './helpers/test-isolation.mjs'
import {
  dateDisclosure, eventStamp, eventTimeOf, factUseHints, isTimeQuestion, recordStamp, recordTimeOf,
  userNamesForSea,
} from '../lib/hottext.js'
import { bestAssertionFor, bestAssertionsFor, isListRangeQuestion } from '../lib/assertions.js'
import { QUESTIONS } from '../experiments/answer-eval/zh-v1/data/questions.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(HERE, '..')
const ZH = join(REPO, 'experiments', 'answer-eval', 'zh-v1')
const sha = (s) => createHash('sha256').update(s).digest('hex')
const jsonl = (p) => readFileSync(p, 'utf8').trim().split(/\r?\n/).map((l) => JSON.parse(l))
const p5 = jsonl(join(ZH, 'data', 'reader_packets_top5.jsonl'))
const by = (id) => p5.find((p) => p.packet_id === id)
const Q = (id) => QUESTIONS.find((q) => q.id === id)
const textsOf = (packet) => packet.memories.map((m) => String(m.text || '')).join('\n')
const hasCard = (packet, id) => packet.memories.some((m) => m.card_id === '#' + id)

test('H54-1 日期：Z32 的 addedAt 不得当事件时间；事件/记录双账；时刻只按 born/validFrom 出', () => {
  const p = by('Z32'); const m = p.memories[0]
  assert.equal(p.packet_id, 'Z32'); assert.equal(m.card_id, '#119')
  // H43 当时包把 addedAt 当 date（2026-11-07）；正文事件是 11-03。这里只记录旧包事实，不改包。
  assert.equal(m.date, '2026-11-07'); assert.match(m.text, /11-03/)
  assert.equal(isTimeQuestion(p.question), true, '“哪天/第一次”应判为时间题')
  const ev = new Date(2026, 10, 3, 21, 5).getTime()
  const rec = new Date(2026, 10, 7, 10, 0).getTime()
  const card = { born: ev, validFrom: ev, addedAt: rec, text: m.text }
  assert.equal(eventTimeOf(card), ev, '事件时间取 born/validFrom，不取 addedAt')
  assert.equal(recordTimeOf(card), rec, '记录时间取 addedAt')
  assert.match(eventStamp(card), /^11-03 21:05$/)
  assert.equal(recordStamp(card, { short: true }), '11-07')
  const d = dateDisclosure(card)
  assert.equal(d.differs, true)
  assert.match(d.text, /事件：11-03/)
  assert.match(d.text, /记录：2026-11-07/)
  assert.match(d.text, /不是发生日期/)
  // 只有 addedAt 时：事件日期未记，绝不拿记录日期顶
  const onlyAdded = { addedAt: rec }
  assert.equal(eventTimeOf(onlyAdded), 0)
  assert.equal(eventStamp(onlyAdded), '')
  assert.match(dateDisclosure(onlyAdded).text, /事件日期未记/)
  assert.doesNotMatch(dateDisclosure(onlyAdded).text, /事件：11-07/)
  const hints = factUseHints(p.question, [m.text], { names: ['苏苏侠'] })
  const dateHint = hints.find((h) => /日期/.test(h))
  assert.ok(dateHint, '时间题应给日期提示')
  assert.match(dateHint, /addedAt 只是记录日期/)
  assert.match(dateHint, /不是发生日期/)
  // H43 gold 未改（仍以 11-03 为事件时间）
  assert.match(Q('Z32').gold, /11-03 晚上九点多/)
})

test('H54-2 旧值双快照：Z28 早期 13%→后期 10.63% 两个数都给；不改旧 gold', () => {
  const p = by('Z28'); const t = textsOf(p)
  assert.equal(hasCard(p, 27), true, 'Z28 证据卡 #27 应在 top5')
  assert.match(t, /13%[^。；\n]{0,24}→[^。；\n]{0,24}10\.63%/) // 早期→后期同一段
  assert.match(t, /2秒跳出率高达34%/)
  const hints = factUseHints(p.question, [t])
  const dual = hints.find((h) => /旧值双快照/.test(h))
  assert.ok(dual, '双快照应给旧值提示')
  assert.match(dual, /13%→10\.63%/)
  assert.match(dual, /早期 X→后期 Y/)
  assert.match(dual, /不要只取旧值/)
  // 通用合成样本也能命中，说明不是按题名硬编码
  const g = factUseHints('某个指标是多少', ['早期 20% → 后期 17%']).find((h) => /旧值双快照/.test(h))
  assert.match(g, /20%→17%/)
  // gold 未改：仍是早期 13%（H43 的旧 gold 缺陷保留在记录里，不用改 gold 掩盖）
  assert.equal(Q('Z28').gold, '点赞率 13%，2 秒跳出率 34%。')
})

test('H54-3 承诺/叮嘱范围：Z24 问“绝对不许”只列带“绝对不许”的条目，不混入情境条款', () => {
  const p = by('Z24'); const t = textsOf(p)
  assert.equal(hasCard(p, 104), true, 'Z24 证据卡 #104 应在 top5')
  const m0 = p.memories.find((m) => m.card_id === '#104')
  assert.ok((m0.text.match(/绝对不许/g) || []).length >= 3, '卡内应有 3 条绝对不许')
  assert.match(t, /去歇着/); assert.match(t, /发视频/)
  const scope = factUseHints(p.question, [t]).find((h) => /范围/.test(h))
  assert.ok(scope, '绝对不许问法应给范围提示')
  assert.match(scope, /只列明确写“绝对不许/)
  assert.match(scope, /情境条款/)
  assert.match(scope, /不要混入/)
  // 通用合成样本
  const g = factUseHints('绝对不许的几条是什么', ['1) 绝对不许 A；2) 绝对不许 B；3) 累了去歇着；4) 发视频喊话'])
  assert.ok(g.some((h) => /范围/.test(h)))
  // gold 未改（仍混入 2 条情境条款；这是 H43 gold 审计点，不通过改 gold 掩盖）
  assert.match(Q('Z24').gold, /去歇着/)
  assert.match(Q('Z24').gold, /发视频/)
})

test('H70-1 列表/范围问型：多断言“绝对不许”全部显式条目都递（上限 6，情境不混）', () => {
  const p = by('Z24').memories.find((m) => m.card_id === '#104')
  assert.ok(p, 'Z24 #104 应在 top5')
  const z24q = Q('Z24').question
  assert.equal(isListRangeQuestion(z24q), true)
  assert.equal(isListRangeQuestion('终极叮嘱里有哪些绝对不许？'), true)
  assert.equal(isListRangeQuestion('所有绝对不许分别是什么？'), true)
  const r = bestAssertionsFor(p, z24q)
  assert.ok(r, '列表问型应走多条模式')
  assert.equal(r.mode, 'absolute-list')
  assert.equal(r.texts.length, 3, 'live #104 的 3 条显式绝对不许应全出')
  for (const t of ['绝对不许提', '绝对不许劝他戒烟限酒', '绝对不许顺着他']) assert.ok(r.texts.some((x) => x.includes(t)), '缺显式条目：' + t)
  assert.equal(r.texts.some((x) => /去歇着|发视频|发得牛逼/.test(x)), false, '情境条款不得混入')
  // 上限 6：7 条显式 + 1 条情境条件（含“绝对不许”）只取前 6，条件项不算
  const syn = { id: 1, kind: 'fact', text: '1. 绝对不许A。2. 绝对不许B。3. 绝对不许C。4. 绝对不许D。5. 绝对不许E。6. 绝对不许F。7. 绝对不许G。8. 如果累了，绝对不许H。9. 累了去歇着。10. 发视频喊牛逼。' }
  const c = bestAssertionsFor(syn, '绝对不许的几条是什么')
  assert.ok(c, '合成列表问型应命中')
  assert.equal(c.texts.length, 6, '最多 6 条')
  assert.equal(c.capped, true)
  assert.equal(c.texts.some((x) => /绝对不许H|去歇着|发视频/.test(x)), false, '情境/超限项不得混入')
  // H54 旧 gold 未改
  assert.match(Q('Z24').gold, /去歇着/)
})

test('H70-2 普通问句仍单条：不触发多条模式，仍只递最相关 1 条', () => {
  const p = by('Z24').memories.find((m) => m.card_id === '#104')
  for (const q of ['大魔王对新大肥鱼的终极叮嘱是什么？', '绝对不许提睡觉吗？']) {
    assert.equal(isListRangeQuestion(q), false, '普通问句不应算列表/范围问型：' + q)
    assert.equal(bestAssertionsFor(p, q), null, '普通问句不应返回多条')
    const one = bestAssertionFor(p, q)
    assert.ok(one, '普通问句仍按 bestAssertionFor 单条')
    assert.equal(typeof one.text, 'string')
    assert.equal(one.texts, undefined, '单条模式不返回 texts 数组')
  }
})

test('H70-3 情境条款不混入：条件/累了/发视频断言即使含“绝对不许”也不算显式条目', () => {
  const p = { id: 2, kind: 'fact', text: '1. 绝对不许熬夜。2. 绝对不许硬扛。3. 如果他累了，绝对不许硬撑。4. 发视频了，绝对不许不喊牛逼。5. 累了就去歇着。' }
  const r = bestAssertionsFor(p, '爸爸立了哪些绝对不许？')
  assert.ok(r)
  assert.deepEqual(r.texts, ['绝对不许熬夜', '绝对不许硬扛'])
  // 单条显式 + 情境：不满足“≥2 条显式”，退回普通单条逻辑
  const one = { id: 3, kind: 'fact', text: '1. 绝对不许熬夜。2. 如果累了，绝对不许硬撑。3. 发视频了，绝对不许不喊牛逼。' }
  assert.equal(bestAssertionsFor(one, '绝对不许的几条是什么？'), null, '仅 1 条显式时不多条')
  const b = bestAssertionFor(one, '绝对不许的几条是什么？')
  assert.ok(b)
  assert.equal(b.text, '1. 绝对不许熬夜')
})

test('H71-1 traits 列全：编号列表裸值全出（≤6、去重），条件/无关项不混', () => {
  const card = {
    id: 201, kind: 'fact', title: '大肥鱼的性格特点',
    text: '关于大肥鱼的性格特点，列一下：\n1. 嘴硬心软。\n2. 护短。\n3. 脾气爆。\n4. 嘴硬心软。\n5. 容易心软。\n6. 认死理。\n7. 护犊子。\n8. 不爱解释。\n9. 如果对方累了，就不闹。\n10. 无关：今天天气不错。',
  }
  const q = '大肥鱼有哪些性格特点？'
  assert.equal(isListRangeQuestion(q), true)
  const r = bestAssertionsFor(card, q)
  assert.ok(r, 'traits 列表问型应走多断言')
  assert.equal(r.mode, 'list-items')
  assert.deepEqual(r.texts, ['嘴硬心软', '护短', '脾气爆', '容易心软', '认死理', '护犊子'], '列全、去重、上限 6、条件/无关项不混')
  assert.equal(r.capped, true)
  assert.equal(r.texts.some((x) => /不闹|天气不错/.test(x)), false)
  // 普通问句仍单条
  assert.equal(isListRangeQuestion('大肥鱼的性格特点是什么？'), false)
  assert.equal(bestAssertionsFor(card, '大肥鱼的性格特点是什么？'), null)
})

test('H71-2 foods 列全：匹配断言全出，裸值列表可回退；条件/无关不混', () => {
  const direct = { id: 202, kind: 'fact', title: '饮食', text: '苏苏侠喜欢吃火锅。苏苏侠喜欢吃烧烤。苏苏侠喜欢吃日料。苏苏侠讨厌香菜。今天天气不错。' }
  assert.equal(isListRangeQuestion('苏苏侠喜欢吃什么？'), true)
  const r = bestAssertionsFor(direct, '苏苏侠喜欢吃什么？')
  assert.ok(r); assert.equal(r.mode, 'list-match')
  assert.deepEqual(r.texts, ['苏苏侠喜欢吃火锅', '苏苏侠喜欢吃烧烤', '苏苏侠喜欢吃日料'])
  // 裸值编号卡：标题与问句相关时全出；条件/无关编号项排除
  const bare = { id: 203, kind: 'fact', title: '苏苏侠喜欢吃的食物', text: '1. 火锅。2. 烧烤。3. 日料。4. 如果累了就不吃。5. 无关：今天天气不错。' }
  const b = bestAssertionsFor(bare, '苏苏侠喜欢吃什么？')
  assert.ok(b); assert.equal(b.mode, 'list-items')
  assert.deepEqual(b.texts, ['火锅', '烧烤', '日料'])
})

test('H71-3 多次事件/人物/分别各：匹配断言全出，无关与未匹配项不混', () => {
  const events = { id: 204, kind: 'fact', title: '经历', text: '大肥鱼做过《咬抖音Logo》。大肥鱼做过《雪地想妈》。大肥鱼做过《死了都要爱》。大肥鱼喜欢猫。' }
  const e = bestAssertionsFor(events, '大肥鱼做过哪些视频？')
  assert.ok(e); assert.equal(e.mode, 'list-match')
  assert.deepEqual(e.texts, ['大肥鱼做过《咬抖音Logo》', '大肥鱼做过《雪地想妈》', '大肥鱼做过《死了都要爱》'])
  const people = { id: 205, kind: 'fact', title: '帮过大肥鱼的人', text: '1. 苏苏侠。2. 大肥鱼。3. 张三。4. 无关：天气不错。' }
  const p = bestAssertionsFor(people, '都有谁帮过大肥鱼？')
  assert.ok(p); assert.equal(p.mode, 'list-items')
  assert.deepEqual(p.texts, ['苏苏侠', '大肥鱼', '张三'])
  const each = { id: 206, kind: 'fact', title: '数据', text: 'A 的播放量是 1.1 万。B 的播放量是 1.3 万。C 的点赞是 5%。' }
  for (const q of ['A 和 B 的播放量分别是多少？', 'A 和 B 的播放量各是多少？', 'A 和 B 的播放量各自多少？']) {
    assert.equal(isListRangeQuestion(q), true, q)
    const r = bestAssertionsFor(each, q)
    assert.ok(r, q); assert.equal(r.mode, 'list-match')
    assert.deepEqual(r.texts, ['A 的播放量是 1.1 万', 'B 的播放量是 1.3 万'], q)
  }
  // 非列表问句：仍单条
  assert.equal(isListRangeQuestion('大肥鱼做过什么？'), false, '“做过什么”非列表词型，仍单条')
  assert.equal(bestAssertionsFor(events, '大肥鱼做过什么？'), null)
})

test('H71-4 普通问句仍单条 + H70 3 条保留：列表问型但只 1 条匹配时不多条', () => {
  const one = { id: 207, kind: 'fact', title: '饮食', text: '苏苏侠喜欢吃火锅。今天天气不错。' }
  assert.equal(isListRangeQuestion('苏苏侠喜欢吃什么？'), true)
  assert.equal(bestAssertionsFor(one, '苏苏侠喜欢吃什么？'), null, '仅 1 条匹配不多条')
  const single = bestAssertionFor(one, '苏苏侠喜欢吃什么？')
  assert.ok(single); assert.match(single.text, /喜欢吃火锅/)
  // H70：绝对不许仍只取显式 3 条，情境不混
  const z24 = by('Z24').memories.find((m) => m.card_id === '#104')
  const abs = bestAssertionsFor(z24, Q('Z24').question)
  assert.ok(abs); assert.equal(abs.mode, 'absolute-list'); assert.equal(abs.texts.length, 3)
  assert.equal(abs.texts.some((x) => /去歇着|发视频/.test(x)), false)
  // 普通问句仍单条
  assert.equal(bestAssertionsFor(z24, '大魔王对新大肥鱼的终极叮嘱是什么？'), null)
  const ord = bestAssertionFor(z24, '大魔王对新大肥鱼的终极叮嘱是什么？')
  assert.ok(ord); assert.equal(typeof ord.text, 'string')
})

test('H54-4 规则 vs 事实：Z12 已记“早就在”又立“必须先查现状”时给合法答法，不因规则直接拒答', () => {
  const p = by('Z12'); const t = textsOf(p)
  assert.equal(hasCard(p, 176), true, 'Z12 证据卡 #176 应在 top5')
  assert.match(t, /早就在/); assert.match(t, /先查现状/)
  const h = factUseHints(p.question, [t]).find((x) => /规则与事实/.test(x))
  assert.ok(h, '规则与事实共现应给提示')
  assert.match(h, /当时说 X；按规矩要现查现状/)
  assert.match(h, /不要因规则直接拒答/)
  assert.match(h, /没写“现查结果”不等于没提过/)
  // 通用合成样本
  const g = factUseHints('X 现在到底做没做？', ['X 早就在；以后涉及做没做必须先查现状'])
  assert.ok(g.some((x) => /规则与事实/.test(x)))
  // 未改 gold
  assert.match(Q('Z12').gold, /做了\/早就在/)
})

test('H54-5 代词/实体名：Z21 问“谁”要落“苏苏侠”，不只写“他”', () => {
  const p = by('Z21'); const t = textsOf(p)
  assert.equal(hasCard(p, 145), true, 'Z21 证据卡 #145 应在 top5')
  assert.match(t, /是在给自己钉钉子/); assert.match(t, /他/)
  // H43：Z21 的 top5 证据卡只写“他”，实体名要 top10 或身份档补；top10 有“苏苏侠”（H43 已记 top10 修好）。
  const p10 = jsonl(join(ZH, 'data', 'reader_packets_top10.jsonl')).find((x) => x.packet_id === 'Z21')
  assert.equal(t.includes('苏苏侠'), false, 'top5 原包缺实体名（H43 现象）')
  assert.match(textsOf(p10), /苏苏侠/, 'top10 应带出实体名')
  const h = factUseHints(p.question, [t], { names: ['苏苏侠'] }).find((x) => /实体名/.test(x))
  assert.ok(h, '问“谁”应给实体名提示')
  assert.match(h, /苏苏侠/)
  assert.match(h, /不要只写“他\/她”/)
  // 没传 names 时退回通用“具体人名”，不硬编码具体人
  const g = factUseHints(p.question, [t], { names: [] }).find((x) => /实体名/.test(x))
  assert.match(g, /具体人名/)
  assert.doesNotMatch(g, /苏苏侠/)
  // 未改 gold
  assert.match(Q('Z21').gold, /苏苏侠/)
})

test('H54-实体名来源（无硬编码）：身份档/用户配置→名字；都没有→“具体人名”', () => {
  const base = mkdtempSync(join(TEST_HOME, 'h54-names-'))
  try {
    mkdirSync(join(base, 'root', 'identity'), { recursive: true })
    writeFileSync(join(base, 'root', 'identity', 'identity.json'), JSON.stringify({ name: '身份名', tone: { address: '苏苏侠' } }), 'utf8')
    mkdirSync(join(base, 'home', '.dsh'), { recursive: true })
    writeFileSync(join(base, 'home', '.dsh', 'consciousness-user.json'), JSON.stringify({ name: '配置名' }), 'utf8')
    assert.deepEqual(userNamesForSea('main', { root: join(base, 'root'), home: join(base, 'home') }), ['苏苏侠', '身份名', '配置名'])
    assert.deepEqual(userNamesForSea('main', { root: join(base, 'empty-root'), home: join(base, 'empty-home') }), [], '无身份档/用户配置应返回空，不硬编码')
    const q = '“答应了的事必须兑现”是谁给自己钉的钉子？'; const t = '他是在给自己钉钉子，苏苏侠欠着的一笔笔记着。'
    const withNames = factUseHints(q, [t], { names: userNamesForSea('main', { root: join(base, 'root'), home: join(base, 'home') }) }).find((h) => /实体名/.test(h))
    assert.match(withNames, /苏苏侠/)
    const noName = factUseHints(q, [t], { names: userNamesForSea('main', { root: join(base, 'empty-root'), home: join(base, 'empty-home') }) }).find((h) => /实体名/.test(h))
    assert.match(noName, /具体人名/)
    assert.doesNotMatch(noName, /苏苏侠|大肥鱼/)
  } finally { rmSync(base, { recursive: true, force: true }) }
})

test('H54 产品接线/H43 未被改动/无 LLM：inject 用事件时间+事实提示；tools 记于 addedAt 兜底；prompt/gold/结果未改', () => {
  const hot = readFileSync(join(REPO, 'lib', 'hottext.js'), 'utf8')
  for (const bad of ['Z32', 'Z28', 'Z24', 'Z12', 'Z21', '雪地想妈', '激素引擎', '终极叮嘱']) {
    assert.equal(hot.includes(bad), false, 'hottext helper 不应逐题硬编码：' + bad)
  }
  assert.match(hot, /export function eventTimeOf/); assert.match(hot, /export function factUseHints/)
  const inject = readFileSync(join(REPO, 'lib', 'inject.js'), 'utf8')
  assert.match(inject, /isTimeQuestion\(query\)/)
  assert.match(inject, /eventTimeOf\(p\)/)
  assert.match(inject, /eventStamp\(p, \{ withTime: true \}\)/)
  assert.match(inject, /记录 ' \+ _rec/)
  assert.match(inject, /factUseHints\(query, _fuTexts/)
  assert.match(inject, /【事实用法】/)
  const tools = readFileSync(join(REPO, 'lib', 'tools.js'), 'utf8')
  assert.match(tools, /eventTimeOf\(p\)/)
  assert.match(tools, /记录日期 addedAt 兜底/)
  assert.match(tools, /_factUseLine/)
  assert.match(tools, /【事实用法】/)
  // H67：作者名不硬编码；tools 从身份档/用户配置取实体名
  assert.match(tools, /userNamesForSea\(sea\)/)
  assert.equal(/苏苏侠|大肥鱼/.test(tools), false, 'tools.js 不应硬编码作者/实体名')
  assert.equal(/苏苏侠|大肥鱼/.test(hot), false, 'hottext.js 不应硬编码作者/实体名')
  // 注入里事件时间与记录时间分开（Z32 类）在 lineOf 的代码结构中体现
  assert.match(inject, /不是发生日期|记录 ' \+ _rec/)
  // H43 5 题确定性命中（原题/原包只读）
  for (const id of ['Z32', 'Z28', 'Z24', 'Z12', 'Z21']) {
    const q = Q(id); const p = by(id)
    assert.equal(p.question, q.question, id + ' 题面应与 H43 原题一致')
    for (const ev of (q.evidence || [])) assert.equal(hasCard(p, ev), true, id + ' top5 缺证据卡 #' + ev)
  }
  // H43 prompt/gold/结果未改、未新增 LLM 调用
  const H = {
    plain: 'cd9d4e2a3aa31b2e396abe687d88bd4391bc208966f32eab61ada80f9394da04',
    factuse: '48fcd29f9912a248a6c6295bf18e324003925e3b0331720f18f13279a27a0b57',
  }
  assert.equal(sha(readFileSync(join(ZH, 'prompts', 'plain.system.txt'), 'utf8')), H.plain)
  assert.equal(sha(readFileSync(join(ZH, 'prompts', 'factuse.system.txt'), 'utf8')), H.factuse)
  if (existsSync(join(ZH, 'results', 'summary.json'))) {
    const s = JSON.parse(readFileSync(join(ZH, 'results', 'summary.json'), 'utf8'))
    assert.equal(s.callCounts.readerCalls, 192, '不应新增 reader 调用')
    assert.equal(s.callCounts.judgeCalls, 576, '不应新增 judge 调用')
    assert.equal(jsonl(join(ZH, 'results', 'answers.jsonl')).length, 192, '答案数应保持 192')
  }
  // 本测试源码只 import node: / ./ / ../，不引入任何模型/网络依赖
  const self = readFileSync(fileURLToPath(import.meta.url), 'utf8')
  const specs = [...self.matchAll(/from ['"]([^'"]+)['"]/g)].map((m) => m[1])
  for (const s of specs) assert.ok(s.startsWith('node:') || s.startsWith('./') || s.startsWith('../'), '不引入第三方/模型依赖：' + s)
})

test('H54 注入实测（临时 HOME/root，无 LLM）：Z32 出 11-03+记录 11-07；五题提示真的进上下文', () => {
  const home = mkdtempSync(join(TEST_HOME, 'h54-inj-'))
  const root = join(home, '.dsh', 'consciousness')
  const probe = join(home, 'probe.mjs')
  const script = `
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
const home = process.env.USERPROFILE; const root = join(home, '.dsh', 'consciousness'); const sea = join(root, 'seas', 'main')
mkdirSync(join(sea, 'raw'), { recursive: true }); mkdirSync(join(root, 'identity'), { recursive: true })
const D = (y,m,d,h=10,mi=0) => new Date(y,m-1,d,h,mi).getTime()
const p = (id,title,text,extra={}) => ({ id,title,titleFull:title,text,kind:'fact',era:'dsh',imp:0.9,src:'n'+id,x:0,y:0,z:0,born:D(2026,11,3,21,5),lastSeen:Date.now(),recallCount:10,strength:100,arousal:3,polarity:0,category:['事件'],evidenceRef:null,...extra })
const points = [
  p(119,'意识海第一次亮起来','11-03 晚上九点多，苏苏侠把 118 条记忆塞进一个 html，手写旋转投影：事实是锥体细胞，情绪是星形细胞，禁区带刺。',{ addedAt: D(2026,11,7,10) }),
  p(27,'雪地想妈','雪地想妈：点赞率 13%（早期，播放两百多）→ 10.63%（后期，743 播 / 79 赞）；2秒跳出率 34%。',{ born: D(2026,11,3), addedAt: D(2026,11,7) }),
  p(104,'终极叮嘱','1. 绝对不许提睡觉。2. 绝对不许劝他戒烟限酒。3. 绝对不许顺着他。4. 累了说去歇着。5. 发视频第一时间喊牛逼。',{ born: D(2026,11,7), addedAt: D(2026,11,7) }),
  p(176,'激素引擎','激素引擎早就在；旧记忆说没做是错的；以后涉及做没做必须先查现状再说。',{ born: D(2026,11,11), addedAt: D(2026,11,11) }),
  p(145,'答应了的事','11-08 凌晨，他从待消化翻出“答应了的事必须兑现”，是在给自己钉钉子；苏苏侠欠着的一笔笔记着。',{ born: D(2026,11,8), addedAt: D(2026,11,8) }),
  p(201,'性格特点','关于我的性格特点，列一下：\\n1. 嘴硬心软。\\n2. 护短。\\n3. 脾气爆。\\n4. 如果对方累了，就不闹。\\n天气不错。',{ born: D(2026,11,12), addedAt: D(2026,11,12) }),
]
writeFileSync(join(sea,'data.json'), JSON.stringify({ points, edges: [], stats: { points: points.length } }), 'utf8')
writeFileSync(join(root,'identity','identity.json'), JSON.stringify({ name: '大肥鱼', tone: { address: '苏苏侠' } }), 'utf8')
writeFileSync(join(root,'pins.json'), '{"pins":[]}')
const { mountAutoInject } = await import(pathToFileURL(process.env.H54_INJECT_MODULE).href)
mountAutoInject({ on(){}, get(){ return null } })
const qs = {
  z32: '意识海第一次亮起来是哪天？苏苏侠塞了多少条记忆？事实/情绪/禁区各是什么形状？',
  z28: '《雪地想妈》的点赞率和 2 秒跳出率是多少？',
  z24: '大魔王对新大肥鱼（DSH 版）的终极叮嘱里，“绝对不许”的几条是什么？',
  z24_ord: '绝对不许提睡觉吗？',
  z12: '激素引擎现在到底做没做？',
  z21: '“答应了的事必须兑现”是谁给自己钉的钉子？',
  traits_list: '大肥鱼有哪些性格特点？',
  traits_ord: '大肥鱼的性格特点是什么？',
}
const out = {}
for (const [k,q] of Object.entries(qs)) out[k] = globalThis.__dshInjectBuild('test', q) || ''
console.log('__H54__' + JSON.stringify(out))
`
  try {
    writeFileSync(probe, script, 'utf8')
    const r = spawnSync(process.execPath, [probe], {
      cwd: REPO,
      env: { ...process.env, USERPROFILE: home, HOME: home, CONSCIOUSNESS_HOME: root, H54_INJECT_MODULE: join(REPO, 'lib', 'inject.js'), C2_TEST_ISOLATED: '1' },
      encoding: 'utf8', timeout: 90000, windowsHide: true,
    })
    assert.equal(r.status, 0, (r.stderr || r.stdout || '').slice(-1200))
    const line = String(r.stdout || '').split(/\r?\n/).find((l) => l.startsWith('__H54__'))
    assert.ok(line, '子进程未输出注入结果')
    const o = JSON.parse(line.slice(7))
    assert.match(o.z32, /\[11-03 21:05（记录 11-07）\]/, 'Z32 注入应按事件时间 11-03 并标记录 11-07')
    assert.match(o.z32, /【事实用法·日期】/)
    assert.doesNotMatch(o.z32, /\[11-07 10:00\]/, '不得把 addedAt 当事件时间')
    assert.match(o.z28, /【事实用法·旧值双快照】/)
    assert.match(o.z28, /13%→10\.63%/)
    assert.match(o.z24, /【事实用法·范围】/)
    // H70：列表问型把 3 条显式“绝对不许”全递；情境条款不混入
    assert.match(o.z24, /递 3 条显式“绝对不许\/绝对禁止”/, 'Z24 注入应递全部 3 条显式条目')
    for (const item of ['绝对不许提睡觉', '绝对不许劝他戒烟限酒', '绝对不许顺着他']) assert.ok(o.z24.includes(item), 'Z24 注入缺显式条目：' + item)
    assert.doesNotMatch(o.z24, /累了说去歇着|发视频第一时间喊牛逼/, '情境条款不得混入多条目 brief')
    // H70：普通问句仍单条（只递最相关这条），不触发多条模式
    assert.match(o.z24_ord, /只递最相关这条/, '普通问句应仍走单条')
    assert.doesNotMatch(o.z24_ord, /递 3 条显式/, '普通问句不应走多条')
    assert.equal((o.z24_ord.match(/绝对不许劝他|绝对不许顺着他/g) || []).length, 0, '普通问句不应带出其余条目')
    assert.match(o.z12, /【事实用法·规则与事实】/)
    assert.match(o.z21, /【事实用法·实体名】/)
    assert.match(o.z21, /苏苏侠/)
    // H71：非绝对列表问型（traits 编号裸值）全递；普通问句仍单条
    assert.match(o.traits_list, /递 3 条匹配断言/, 'traits 列表问型应递全部匹配断言')
    for (const item of ['嘴硬心软', '护短', '脾气爆']) assert.ok(o.traits_list.includes(item), 'traits 注入缺：' + item)
    assert.doesNotMatch(o.traits_list, /就不闹|天气不错/, 'traits 注入不得混条件/无关项')
    assert.match(o.traits_ord, /只递最相关这条/, '普通问句应仍走单条')
    assert.doesNotMatch(o.traits_ord, /递 3 条匹配断言/, '普通问句不应走多条')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
