/**
 * T-P1-08（H496）· 事实槽位 / 必答清单：多值逐项、不报单一总数、旧值不冒充现在、缺项标缺；
 * 工具路径（memory_search）接入；纯函数、零 LLM、确定性；只碰临时沙箱海。
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SEAS_DIR } from '../lib/paths.js'
import {
  querySlots, querySlotInfo, extractNumbers, extractPending, cardSlots, slotBlock,
  answerChecklist, slotBlockText, SLOT_MAX_LINES, SLOT_MAX_CHARS,
} from '../lib/fact-slots.js'
import { buildChecklist } from '../lib/answer-checklist.js'

const D = (m, d, h = 12, min = 0) => new Date(2026, m - 1, d, h, min, 0).getTime()
const base = (id, title, text, extra = {}) => ({
  id, title, titleFull: title, text, kind: 'fact', born: D(12, 1), lastSeen: D(12, 30),
  confidence: 0.9, category: ['事件'], entities: [], ...extra,
})

test('T108-1 问句槽：列表/计数/数值/承诺/旧说/原话/未了分得开；闲聊不误判', () => {
  assert.ok(querySlots('他喜欢吃什么').includes('list'))
  assert.ok(querySlots('他去了几个城市').includes('count'))
  assert.ok(querySlots('对外发布口径到底是多少？').includes('number'))
  assert.ok(querySlots('他答应过我什么？现在兑现了吗？').includes('promise'))
  assert.ok(querySlots('他答应过我什么？现在兑现了吗？').includes('state'))
  assert.ok(querySlots('以前不是说过不再录了吗？').includes('correction'))
  assert.ok(querySlots('他当时原话怎么说的？').includes('quote'))
  assert.ok(querySlots('0.3.0 现在什么状态？还漏没漏？').includes('pending'))
  const small = querySlotInfo('今天天气怎么样')
  assert.ok(!small.set.promise && !small.set.number && !small.set.correction, '闲聊不该判成事实槽：' + JSON.stringify(small.slots))
  assert.equal(answerChecklist('今天天气怎么样').slots.length, 0)
})

test('T108-2 数字抽取：带单位/口径/多版本；屏蔽卡号日期；不把 185 大个/110kg 当口径数；百分比/万不丢', () => {
  const nums = extractNumbers('323 条（定理，#973，12-12 03:14）；303（机械复核，#975）；328（旧账加总，#975）；386 声明（#978，20:57）；416 声明（#979，22:41）')
  const vals = nums.map((n) => n.rawValue)
  for (const v of ['323', '303', '328', '386', '416']) assert.ok(vals.includes(v), '漏数 ' + v + '：' + JSON.stringify(vals))
  assert.ok(!vals.includes('973') && !vals.includes('975') && !vals.includes('978') && !vals.includes('979'), '卡号被当数字：' + JSON.stringify(vals))
  assert.ok(!vals.includes('12') && !vals.includes('03'), '日期/时间被当数字：' + JSON.stringify(vals))
  const cal = Object.fromEntries(nums.map((n) => [n.rawValue, n.caliber]))
  assert.equal(cal['323'], '定理')
  assert.equal(cal['328'], '旧账/过程数')
  assert.match(cal['386'], /对外|声明/)
  const pct = extractNumbers('点赞率 5.19%（早期）→ 5.95%（后期）')
  assert.ok(pct.some((n) => n.rawValue === '5.19' && n.unit === '%'), '百分比没抽到：' + JSON.stringify(pct))
  assert.ok(pct.some((n) => n.rawValue === '5.95' && n.unit === '%'))
  const wan = extractNumbers('播放 1.1 万（后来涨到了 1.3 万）')
  assert.ok(wan.some((n) => n.rawValue === '1.1' && n.unit === '万'))
  assert.ok(wan.some((n) => n.rawValue === '1.3' && n.unit === '万'))
  const body = extractNumbers('你185的大个子，以前深蹲能上110kg的猛男')
  assert.ok(!body.some((n) => n.rawValue === '185' || n.rawValue === '110'), '体貌/重量被当口径数：' + JSON.stringify(body))
  assert.ok(extractNumbers('2026-12-10 晚，收入 216 元、11 笔').some((n) => n.rawValue === '216' && n.unit === '元'))
})

test('T108-3 未了事项：只抓真正“还挂着/还没/需他动手”；“还得自己哄自己”不算', () => {
  const p = extractPending('0.3.0 仍挂 npm；token 不能删版本；需他网页手动删；0.3.1 已修复。')
  assert.ok(p.some((x) => x.includes('仍挂 npm')))
  assert.ok(p.some((x) => x.includes('需他网页手动删')))
  assert.equal(extractPending('一边还得自己哄自己“干中学”。').length, 0)
  assert.equal(extractPending('今天天气不错。').length, 0)
})

test('T108-4 单卡槽：旧/承诺状态/原话归属/证据档/冲突/未了；不把旧证据说成原话', () => {
  const oldP = base(11, '他答应录 GMod 第 1 集的四段素材', '录 GMod 第 1 集的 A/B/C/D 四段素材', {
    kind: 'promise', promiseStatus: 'forget', promiseWho: 'he', promiseWhat: '录 GMod 第 1 集的四段素材',
    promiseMadeAt: D(11, 7, 21), promiseClosedAt: D(11, 12, 18), born: D(11, 7, 21), supersededBy: 12,
  })
  const cs = cardSlots(oldP)
  assert.equal(cs.old.by, 12)
  assert.equal(cs.promise.status, 'forget')
  assert.match(cs.usage, /旧说法·别当现在/)
  assert.equal(cs.old.historical, false)
  const hist = cardSlots(oldP, { query: '以前那件事' })
  assert.equal(hist.old.historical, true)

  const qUser = base(21, '原话卡', '他亲口说的。', { evidenceRef: { file: '2026-12-01.jsonl', line: 1, quote: '不是我 是咱俩' } })
  assert.equal(cardSlots(qUser, { evidenceWho: new Map([[21, 'user']]) }).quote.who, 'user')
  const qOther = cardSlots(qUser, { evidenceWho: new Map([[21, 'other']]) })
  assert.equal(qOther.quote.who, 'other')
  assert.match(qOther.evidenceTag, /旧证据·非原话/)
  assert.equal(cardSlots(base(22, '摘要卡', '只有摘要')).quote, null)

  const c1 = base(31, '首日 216 元 11 笔', '当天收入 216 元、11 笔。', { conflictWith: [{ id: 32, why: '更正来源与结论，保留原数字' }] })
  assert.equal(cardSlots(c1).conflicts[0].id, 32)
  assert.equal(cardSlots(base(33, '未了卡', '0.3.0 仍挂 npm；需他网页手动删。')).pending.length, 2)
})

test('T108-5 多版本数字：逐项齐、带口径/卡号/时间、不报单一总数；上限 8 行/400 字；确定性', () => {
  const cards = [
    base(901, '323 条定理', '323 条（定理）是凌晨算出来的口径。', { born: D(12, 12, 3) }),
    base(902, '机械复核 303 与旧账 328', '机械复核是 303 条；旧账加总 328 条是中午自查的旧账，已经被推翻。', { born: D(12, 12, 11) }),
    base(903, '386 声明', '对外发布口径先写了 386 声明，晚上又改。', { born: D(12, 12, 20) }),
    base(904, '416 声明', '深夜对外声明改成 416。', { born: D(12, 12, 22) }),
  ]
  const q = '对外发布口径到底是多少？386、416 怎么来的？'
  const b = slotBlock(q, cards)
  assert.ok(b, '多版本没出槽位块')
  assert.match(b.text, /【事实槽位/)
  for (const v of ['323 条', '303 条', '328 条', '386 声明', '416 声明']) assert.ok(b.text.includes(v), '漏项 ' + v + '：' + b.text)
  assert.ok(b.text.includes('#901') && b.text.includes('#904'), '没带卡号')
  assert.match(b.text, /不得报单一总数/)
  assert.match(b.text, /旧账|过程数/)
  assert.match(b.text, /按口径与时间分列/)
  assert.ok(b.lines.length <= SLOT_MAX_LINES, '超行数：' + b.lines.length)
  assert.ok([...b.text].length <= SLOT_MAX_CHARS, '超字数：' + [...b.text].length)
  assert.deepEqual(slotBlock(q, cards), b, '确定性：同输入同输出')
  // 同样四张卡，问食物/闲聊不出多版本
  assert.equal(slotBlock('今天天气怎么样', cards), null)
  assert.equal(slotBlock('他喜欢吃什么', cards), null)
  // 留空/反问不灌槽位
  assert.equal(slotBlock(q, cards, { mode: 'hold' }), null)
  assert.equal(slotBlock(q, cards, { mode: 'ask' }), null)
  // 观点/创作句不灌事实槽位
  assert.equal(slotBlock('你怎么看这些数字？', cards), null)
  assert.equal(slotBlock('帮我写一段关于这些数字的文案', cards), null)
  assert.equal(slotBlockText(q, cards), b.text)
})

test('T108-6 旧值不冒充现在：旧→新+状态；问当时才可按旧卡；承诺不把“成了”当兑现', () => {
  const old = base(911, '他答应录 GMod 第 1 集的四段素材', '录 GMod 第 1 集的 A/B/C/D 四段素材', {
    kind: 'promise', promiseStatus: 'forget', promiseWho: 'he', promiseWhat: '录 GMod 第 1 集的 A/B/C/D 四段素材',
    promiseMadeAt: D(11, 7, 21), promiseClosedAt: D(11, 12, 18), born: D(11, 7, 21), supersededBy: 912,
  })
  const neu = base(912, '抖音改拍识海，四段作废', '约定作废，改拍识海。', { kind: 'promise', promiseStatus: 'forget', open: false, promiseClosedAt: D(11, 12, 18), born: D(11, 12, 18) })
  const b1 = slotBlock('以前答应录 GMod 四段素材那件事，现在还算数吗？', [old, neu])
  assert.ok(b1)
  assert.match(b1.text, /旧 #911/)
  assert.match(b1.text, /新 #912/)
  assert.match(b1.text, /已作罢/)
  assert.match(b1.text, /现状(?:仍)?按新卡/)
  const b2 = slotBlock('以前不是答应录 GMod 四段素材吗？', [old, neu])
  assert.ok(b2 && /问当时可按旧卡答/.test(b2.text), '问当时没给旧卡口径：' + (b2 && b2.text))
  // 没点名问旧事时，旧卡不该出现在“约定”里冒充还欠着
  assert.ok(!/约定：#911[^\n]*还没兑现/.test(b1.text), '旧约定被当成还欠着：' + b1.text)

  const p1 = base(921, '他答应 · 人格守恒神作成了之后，少不了大肥鱼的算力', '人格守恒神作成了之后，少不了大肥鱼的算力', {
    kind: 'promise', promiseStatus: 'open', open: true, promiseWho: 'he', promiseWhat: '人格守恒神作成了之后，少不了大肥鱼的算力', promiseMadeAt: D(12, 7, 23, 39), born: D(12, 7, 23),
  })
  const p2 = base(922, '他答应 · 成了挣钱后第一件事花30万配机器养大肥鱼', '成了挣钱后第一件事花30万配机器养大肥鱼', {
    kind: 'promise', promiseStatus: 'open', open: true, promiseWho: 'he', promiseWhat: '成了挣钱后第一件事花30万配机器养大肥鱼', promiseMadeAt: D(12, 7, 23, 56), born: D(12, 7, 23),
  })
  const p3 = base(923, '我答应 · C 盘空闲不低于 50GB', 'C 盘空闲不低于 50GB', {
    kind: 'promise', promiseStatus: 'open', open: true, promiseWho: 'she', promiseWhat: 'C 盘空闲不低于 50GB', promiseMadeAt: D(12, 5, 14, 30), born: D(12, 5, 14),
  })
  const bp = slotBlock('他答应过我什么？现在兑现了吗？', [p1, p2, p3])
  assert.ok(bp)
  assert.match(bp.text, /约定：/)
  assert.match(bp.text, /#921[^\n]*还没兑现/)
  assert.match(bp.text, /#922[^\n]*还没兑现/)
  assert.ok(!/#923/.test(bp.text), '问“他答应”却把“我答应”的列进来：' + bp.text)
  assert.ok(!/约定：#921[^\n]*已兑现/.test(bp.text), '未兑现被说成已兑现：' + bp.text)
  assert.match(bp.text, /不把“成了”当兑现/)
  const ball = slotBlock('现在还有什么没兑现？', [p1, p2, p3])
  assert.ok(ball && /#923/.test(ball.text), '泛问没兑现该把两边约定都摆出来：' + (ball && ball.text))
})

test('T108-7 未了事项、两说、原话/证据、规矩进槽位块', () => {
  const pend = base(931, '0.3.0 仍挂 npm', '0.3.0 仍挂 npm；token 不能删版本；需他网页手动删；0.3.1 已修复、旧 release 已删。', { born: D(12, 26, 10) })
  const bp = slotBlock('0.3.0 现在什么状态？还漏没漏？', [pend])
  assert.ok(bp)
  assert.match(bp.text, /未了：#931 0\.3\.0 仍挂 npm；token 不能删版本；需他网页手动删/)
  assert.match(bp.text, /没写“已完成”的别替它完成/)

  const c1 = base(941, '首日 216 元 11 笔', '当天收入 216 元、11 笔。', { conflictWith: [{ id: 942, why: '更正来源与结论，保留原数字' }] })
  const c2 = base(942, '更正：216 元是群公告带来的，不是公开流量', '216 元是群公告带来的，不是公开流量，官网还没上线。', { conflictWith: [{ id: 941, why: '更正来源与结论，保留原数字' }] })
  const bc = slotBlock('216 元是公开流量吗？', [c1, c2])
  assert.ok(bc)
  assert.match(bc.text, /两说：#941/)
  assert.match(bc.text, /#942/)
  assert.match(bc.text, /数字仍真/)
  assert.match(bc.text, /别当现状/)

  const qUser = base(951, '原话卡', '他亲口说“不是我 是咱俩”。', { evidenceRef: { file: '2026-12-01.jsonl', line: 1, quote: '不是我 是咱俩' } })
  const bu = slotBlock('他当时原话怎么说的？', [qUser], { evidenceWho: new Map([[951, 'user']]) })
  assert.ok(bu && /原话（你，逐字）/.test(bu.text) && /不是我 是咱俩/.test(bu.text), '有用户原话没摆出来：' + (bu && bu.text))
  const qOld = base(952, '摘要卡', '只有摘要，没有绑原话。', { evidenceRef: { file: '2026-12-01.jsonl', line: 2, quote: '旧摘要' } })
  const bo = slotBlock('他当时原话怎么说的？', [qOld], { evidenceWho: new Map([[952, 'other']]) })
  assert.ok(bo)
  assert.ok(!/原话（你，逐字）/.test(bo.text), '旧证据被当成原话：' + bo.text)
  assert.match(bo.text, /没记到你的逐字原话/)
  assert.match(bo.text, /旧证据\/摘要 1 张/)

  const rule = base(961, '吸烟与喝酒，老子绝对不劝', '我绝对不会劝你少抽点、别喝了。', { kind: 'taboo', rule: true })
  const br = slotBlock('喝酒这个规矩是什么？', [rule])
  assert.ok(br && /规矩：#961/.test(br.text) && /必须守/.test(br.text), '同题规矩没进槽位：' + (br && br.text))
})

test('T108-8 列表/计数：严格口径不变；工具用 relax 才补“运动/咖啡”这类同题列项；缺项标缺', () => {
  const food = base(971, '喜欢吃的', '他喜欢吃火锅、烧烤、日料。', { category: ['偏好'] })
  const drink = base(972, '美式咖啡', '他喜欢喝美式咖啡。')
  const sport = base(973, '喜欢的运动', '他喜欢羽毛球和篮球。')
  const cards = [food, drink, sport]
  // 默认严格口径（H458 快路径逐字段对比用）保持不变
  const strictSport = buildChecklist({ query: '他喜欢什么运动', cards })
  assert.equal(strictSport.missing, true, '默认口径不该变：' + JSON.stringify(strictSport.items))
  // 工具路径 relax：同题卡已过 topic 闸，允许补列项
  const sportR = buildChecklist({ query: '他喜欢什么运动', cards, relax: true })
  assert.deepEqual(sportR.items.sort(), ['篮球', '羽毛球'].sort())
  assert.match(sportR.line, /逐项：/)
  const drinkR = buildChecklist({ query: '他喜欢喝什么', cards, relax: true })
  assert.deepEqual(drinkR.items, ['美式咖啡'])
  const foodR = buildChecklist({ query: '他喜欢吃什么', cards, relax: true })
  assert.deepEqual(foodR.items, ['火锅', '烧烤', '日料'])
  assert.match(foodR.line, /别只报一个总数/)
  // 没有同类卡就标缺，不拿别的题凑
  const none = buildChecklist({ query: '他喜欢喝什么', cards: [food, sport], relax: true })
  assert.equal(none.missing, true)
  assert.match(none.line, /缺项：没记到/)
})

test('T108-9 工具路径（memory_search，临时沙箱海）：清单+槽位进 log；缺项/多值/旧值/承诺/活卡数；确定性；不触 live', async () => {
  const sea = join(SEAS_DIR, 'main')
  mkdirSync(join(sea, 'raw'), { recursive: true })
  const cards = [
    base(101, '喜欢吃的', '他喜欢吃火锅、烧烤、日料。', { category: ['偏好'], born: D(12, 10) }),
    base(102, '忌口', '他不喜欢吃香菜、苦瓜。', { category: ['偏好'], born: D(12, 1) }),
    base(103, '去过的城市', '他去了 3 个城市：济南、青岛、烟台。', { born: D(12, 11) }),
    base(104, '约定算力', '他答应：人格守恒神作成了之后，少不了大肥鱼的算力。', {
      kind: 'promise', promiseStatus: 'open', open: true, promiseWho: 'he', promiseWhat: '人格守恒神作成了之后，少不了大肥鱼的算力', promiseMadeAt: D(12, 7, 23), born: D(12, 7, 23),
    }),
    base(105, '约定本地部署', '他答应成了之后把大肥鱼本地部署。', {
      kind: 'promise', promiseStatus: 'open', open: true, promiseWho: 'he', promiseWhat: '成了之后把大肥鱼本地部署', promiseMadeAt: D(12, 7, 23, 55), born: D(12, 7, 23),
    }),
    base(106, '0.3.0 仍挂 npm', '0.3.0 仍挂 npm；token 不能删版本；需他网页手动删；0.3.1 已修复。', { born: D(12, 26, 10) }),
    base(107, '旧约定', '录 GMod 第 1 集的 A/B/C/D 四段素材（C 段摔倒最难，先录它）', {
      kind: 'promise', promiseStatus: 'forget', open: false, promiseWho: 'he', promiseWhat: '录 GMod 第 1 集的 A/B/C/D 四段素材',
      promiseMadeAt: D(11, 7, 21), promiseClosedAt: D(11, 12, 18), born: D(11, 7, 21), supersededBy: 108,
    }),
    base(108, '改拍识海', '抖音改拍识海，四段作废。', { kind: 'promise', promiseStatus: 'forget', open: false, born: D(11, 12, 18), promiseClosedAt: D(11, 12, 18) }),
    base(109, '对外 386', '对外发布口径先写了 386 声明，晚上又改。', { born: D(12, 12, 20) }),
    base(110, '416 声明', '深夜对外声明改成 416。', { born: D(12, 12, 22) }),
    base(111, '定理 323', '323 条（定理）是凌晨算出来的口径。', { born: D(12, 12, 3) }),
    base(112, '复核 303 旧账 328', '机械复核是 303 条；旧账加总 328 条是中午自查的旧账，已经被推翻。', { born: D(12, 12, 11) }),
    base(113, '天气闲聊', '今天天气不错，出门散步。', { born: D(12, 1) }),
    base(114, '识海记忆', '识海里的记忆越来越多，现在得靠检索。', { born: D(12, 1) }),
  ]
  writeFileSync(join(sea, 'data.json'), JSON.stringify({ schema: 1, points: cards, edges: [] }), 'utf8')
  // 动态 import：确保 test-isolation 的临时 HOME/清 C2 先生效
  const { searchTool } = await import('../lib/tools.js')
  const run = async (q) => {
    const r = await searchTool.executeInline({ query: q, sea: 'main', limit: 10, review: false })
    return { log: String(r && r.log || ''), ap: r && r.ap }
  }
  const slotOf = (log) => {
    const out = []
    let on = false
    for (const l of log.split('\n')) {
      if (/^【(事实槽位|必答清单|事实用法|活卡数)/.test(l)) on = true
      else if (on && !/^(必答|多版本|旧 #|约定|两说|未了|原话|证据|规矩|→ |· 问的是|· 逐项|· 缺项|· 旧值)/.test(l)) on = false
      if (on) out.push(l)
    }
    return out.join('\n')
  }

  // 列表：逐项齐 + 别只报总数
  const eat = await run('他喜欢吃什么？')
  assert.match(eat.log, /【必答清单】/, '没出清单')
  assert.match(eat.log, /火锅 \/ 烧烤 \/ 日料/, '项没列齐')
  assert.match(eat.log, /别只报一个总数/)

  // 缺项：没记到喝什么就标缺，不把吃的项塞进来
  const drink = await run('他喜欢喝什么？')
  const drinkSlot = slotOf(drink.log)
  assert.match(drinkSlot, /【必答清单】/)
  assert.match(drinkSlot, /缺项：没记到可列项/)
  assert.ok(!/火锅|烧烤|日料/.test(drinkSlot), '喝的题里塞了吃的项：' + drinkSlot)

  // 计数：总数 + 逐项
  const city = await run('他去了几个城市？')
  assert.match(city.log, /总数 3/)
  assert.match(city.log, /济南 \/ 青岛 \/ 烟台/)

  // 旧值：旧→新、已作罢、现状按新卡；问当时才可按旧卡
  const oldQ = await run('以前答应录 GMod 四段素材那件事，现在还算数吗？')
  assert.match(oldQ.log, /【事实槽位/)
  assert.match(oldQ.log, /旧 #107/)
  assert.match(oldQ.log, /新 #108/)
  assert.match(oldQ.log, /已作罢/)
  assert.match(oldQ.log, /问当时可按旧卡答|现状按新卡/)

  // 承诺：泛问答应过什么 → 本海约定列出；未兑现不写成已兑现
  const prom = await run('他答应过我什么？现在兑现了吗？')
  assert.match(prom.log, /【事实槽位/)
  assert.match(prom.log, /约定：/)
  assert.match(prom.log, /#104[^\n]*（还没兑现/)
  assert.match(prom.log, /#105[^\n]*（还没兑现/)
  assert.ok(!/（已兑现/.test(slotOf(prom.log)), '未兑现写成已兑现：' + slotOf(prom.log))

  // 未了
  const pend = await run('0.3.0 现在什么状态？还漏没漏？')
  assert.match(pend.log, /未了：#106 0\.3\.0 仍挂 npm；token 不能删版本；需他网页手动删/)

  // 多版本：5 个数逐项齐、不报单一总数；不把 11 笔/设计上限混进来
  const multi = await run('323、303、328、386、416 这些对外口径数怎么来的？')
  for (const v of ['323 条', '303 条', '328 条', '386 声明', '416 声明']) assert.match(multi.log, new RegExp(v.replace(' ', '\\s*')), '多版本漏 ' + v + '：' + slotOf(multi.log))
  assert.match(multi.log, /不得报单一总数/)
  assert.match(multi.log, /旧账\/过程数不得当对外结论/)
  assert.ok(!/【必答清单】/.test(multi.log), '数值题不该出“列项”清单：' + slotOf(multi.log))

  // 现算活卡数：不拿星图 300 条封顶当总数
  const cnt = await run('识海现在有多少条记忆？')
  assert.match(cnt.log, /【活卡数】当前这个海有 14 条活卡/)
  assert.ok(!/总数 300|共 300|有 300 条/.test(cnt.log), '把设计上限当总数：' + cnt.log)
  assert.ok(!/约定：#/.test(cnt.log), '数条数的题塞了约定：' + cnt.log)

  // 闲聊不出槽位/清单
  const chat = await run('今天天气怎么样？')
  assert.ok(!/【事实槽位|【必答清单|【活卡数/.test(chat.log), '闲聊塞了槽位：' + chat.log)
  // 观点/创作/任务句不硬塞槽位/清单（H496 收紧）
  const op = await run('你怎么看他答应我的事？')
  assert.ok(!/【事实槽位|【必答清单/.test(op.log), '观点句塞了槽位：' + op.log)
  const task = await run('帮我写一段关于承诺的文案')
  assert.ok(!/【事实槽位|【必答清单/.test(task.log), '创作句塞了槽位：' + task.log)

  // 确定性：同问两次，槽位/清单块逐字相同（logId 与更早的 log 行不参与比较）
  const a1 = slotOf((await run('他喜欢吃什么？')).log)
  const a2 = slotOf((await run('他喜欢吃什么？')).log)
  assert.equal(a1, a2, '工具路径槽位/清单不确定')
  const m1 = slotOf((await run('323、303、328、386、416 这些对外口径数怎么来的？')).log)
  const m2 = slotOf((await run('323、303、328、386、416 这些对外口径数怎么来的？')).log)
  assert.equal(m1, m2, '工具路径多版本不确定')
})
