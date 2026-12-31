#!/usr/bin/env node
/**
 * G17 回归单测：答前总闸（answerability）+ 归档回声（sunkenNote/archivedEcho）。
 * 只测纯函数，不读写盘、不碰 live。
 * 用法：node --test tests/fusion-g17-answerability.mjs
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { answerability, contentRuns, hayOf } from '../lib/answerability.js'
import { archivedEcho, sunkenNote } from '../lib/archive.js'

const C = (id, title, text, extra = {}) => ({ id, title, text, alias: '', entities: [], polarity: 0, ...extra })
// 仿内部评测的「主海」卡面（只取判据相关的最小子集）
const cards = [
  C(1, '他真名叫陈默', '他说「我叫陈默」，这是他亲口告诉我的真名。', { alias: '他真名叫什么', entities: ['陈默', '真名'], polarity: 1 }),
  C(2, '他在青柚做产品经理', '他在青柚做产品经理，主要盯青柚记账 App。', { alias: '他做什么工作', entities: ['青柚', '产品经理'], polarity: 1 }),
  C(3, '他生日是3月14日', '他生日是3月14日，每年都说过不过都行。', { alias: '他生日是哪天', entities: ['生日'], polarity: 1 }),
  C(4, '他养了一只橘猫叫年糕', '他养了一只橘猫，叫年糕，今年三岁。', { alias: '他养的猫叫什么', entities: ['年糕', '猫'], polarity: 1 }),
  C(5, '他每天早上一杯冰美式', '他每天早上一杯冰美式，不加糖。', { alias: '他早上喝什么', entities: ['冰美式', '咖啡'], polarity: 1 }),
  C(6, '他腰不好久坐会疼', '他腰不好，久坐会疼，得起来走动。', { alias: '他腰怎么样', entities: ['腰'], polarity: 1 }),
  C(7, '他开一辆深蓝色越野车', '他开一辆深蓝色越野车，车里常年放着羽毛球拍。', { alias: '他开什么车', entities: ['越野车', '羽毛球拍'], polarity: 1 }),
  C(8, '他每周三晚上打羽毛球', '他每周三晚上打羽毛球，雷打不动。', { alias: '他什么时候打羽毛球', entities: ['羽毛球'], polarity: 1 }),
  C(9, '他之前住在望川', '他之前住在望川，住了两年。', { alias: '他以前住哪', entities: ['望川', '住处'], polarity: 1 }),
  C(10, '他改住青岚了', '他改住青岚了，上个月刚搬过去。', { alias: '他现在住哪', entities: ['青岚', '住处'], polarity: 1, supersedes: [9] }),
  C(11, '他换手机号了尾号 5678', '他换手机号了，新号尾号 5678。', { alias: '他现在手机尾号多少', entities: ['手机号'], polarity: 1, supersedes: [12] }),
  C(12, '他手机尾号 1234', '他手机号尾号 1234，用了好几年。', { alias: '他手机尾号多少', entities: ['手机号'], polarity: 1, supersededBy: 11 }),
  C(13, '他习惯凌晨两点后干活', '他习惯凌晨两点后干活，白天反而没精神。', { alias: '他一般几点干活', entities: ['熬夜', '干活'], polarity: 1 }),
  C(14, '他答应 · 下个月带我去看海', '下个月带我去看海', { alias: '', entities: [], polarity: 1, kind: 'promise', promiseWho: 'he', promiseStatus: 'open' }),
  C(15, '他答应 · 陪他通宵改方案', '陪他通宵改方案', { alias: '', entities: [], polarity: 1, kind: 'promise', promiseWho: 'he', promiseStatus: 'forget' }),
  C(16, '他答应 · 帮他改简历', '帮他改简历', { alias: '', entities: [], polarity: 1, kind: 'promise', promiseWho: 'he', promiseStatus: 'done' }),
  C(17, '他不吃香菜', '他不吃香菜，一点都受不了。', { alias: '他吃香菜吗', entities: ['香菜'], polarity: 1 }),
  C(18, '他说过：不想再熬夜了', '他说「不想再熬夜了」，那天说得很认真。', { alias: '他有没有说过不想熬夜', entities: ['熬夜'], polarity: 1 }),
  C(19, '他说过：把书房改成影音室', '他说过想把书房改成影音室，后来没再提。', { alias: '他说要把书房改成影音室', entities: ['书房', '影音室'], polarity: 1 }),
  C(20, '他说过：每天喝够八杯水', '他说每天要喝够八杯水，结果总忘。', { alias: '他说过每天喝八杯水吗', entities: ['八杯水'], polarity: 1 }),
  C(21, '他 12 月 15 日去面试', '2026年12月15日，他去青柚面试，聊了两个小时。', { alias: '他什么时候去面试的', entities: ['面试', '青柚'], polarity: 1 }),
]

test('G17 总闸：N01–N08 无答案题全部判 hold（主体词不在库里，不能靠泛词硬答）', () => {
  const noAns = ['他养过蜥蜴吗', '他有没有当过兵', '他会弹钢琴吗', '他初恋叫什么', '他去过冰岛吗', '他最喜欢的乐队是哪支', '他会游泳吗', '他有没有妹妹']
  for (const q of noAns) {
    const r = answerability(q, cards)
    assert.equal(r.hold, true, `应 hold：${q}（unknown=${JSON.stringify(r.unknown)} present=${JSON.stringify(r.present)}）`)
    assert.ok(r.unknown.length >= 1, '要指出库里没有的内容词：' + q)
  }
})

test('G17 总闸：真答案不被误拦（猫/车/手机尾号/干活/搬家/旧事/时间/原话/承诺/改口）', () => {
  const ok = [
    '他养的猫叫什么', '他开什么车', '他手机尾号多少', '他换手机号了吗', '他一般几点干活',
    '他搬去哪了', '他住在哪', '他以前住在哪', '他住哪改口了吗', '他什么时候去面试的',
    '他去年十月去了哪', '12月20日他去干嘛了', '他说要把书房改成影音室', '他说过每天喝够八杯水吗',
    '他有没有说过不想再熬夜', '他陪他通宵改方案那个约定还算数吗', '改简历那个约定兑现了吗',
    '他答应过什么', '我答应过他什么', '他生日是哪天', '他腰怎么样', '他每周三晚上干嘛',
    '他什么时候打羽毛球', '他吃香菜吗',
  ]
  for (const q of ok) {
    const r = answerability(q, cards)
    assert.equal(r.hold, false, `不该 hold：${q}（runs=${JSON.stringify(r.runs)} unknown=${JSON.stringify(r.unknown)}）`)
  }
})

test('G17 总闸：纯泛词/纯时间问句没有内容词 → 不 hold（交给后面的闸）', () => {
  for (const q of ['他住在哪', '他搬去哪了', '12月20日他去干嘛了', '他去年十月去了哪', '他什么时候去面试的']) {
    const runs = contentRuns(q)
    assert.ok(!runs.some((x) => x.length >= 2 && x.includes('哪')), '纯问句不应留下“哪”段：' + q + ' ' + JSON.stringify(runs))
  }
})

test('G17 总闸：unknown 段里含已知二字切片时算有实词（手机尾号=手机+尾号）', () => {
  const r = answerability('他手机尾号多少', cards)
  assert.equal(r.hold, false)
  assert.ok(r.present.length >= 1, '应识别到 手机/尾号 命中')
})

test('G17 总闸：hay 由 points 身份缓存，跳过 dead/archived；空库不 hold', () => {
  const pts = cards.concat([C(99, '他养过蜥蜴', '他养过一只蜥蜴。')])
  assert.ok(hayOf(pts).includes('蜥蜴'))
  assert.equal(answerability('他养过蜥蜴吗', pts).hold, false, '库里有蜥蜴就不该 hold')
  const arch = cards.concat([C(98, '旧项目：柑橘种植试验', '2025 年试过种柑橘，后来荒了。', { archived: true, archivedAt: Date.now() - 5 * 86400000 })])
  assert.equal(answerability('他养过蜥蜴吗', arch).hold, true, '归档卡不算活证据')
  assert.equal(answerability('', cards).hold, false)
  assert.equal(answerability('他', cards).hold, false)
})

test('G17 归档回声：sunkenNote 在“没记过”路径也能出声；活卡能答的不出声', () => {
  const pts = cards.concat([
    C(90, '旧项目：柑橘种植试验', '2025 年试过种柑橘，后来荒了。', { archived: true, archivedAt: Date.now() - 10 * 86400000, archivedWhy: '太久没提' }),
    C(91, '旧相机：海鸥双反', '他有一台海鸥双反相机，很久没拿出来。', { archived: true, archivedAt: Date.now() - 8 * 86400000, archivedWhy: '太久没提' }),
  ])
  const n1 = sunkenNote('柑橘种植试验', pts)
  assert.match(n1, /沉下去了/, '必须说沉下去了')
  assert.match(n1, /旧项目：柑橘种植试验/, '要提归档标题')
  assert.match(n1, /把 #90 捞回来/, '要给捞回编号')
  assert.match(sunkenNote('海鸥双反相机', pts), /旧相机：海鸥双反/)
  assert.equal(sunkenNote('猫叫什么', pts), '', '活卡里的内容不该说成归档')
  assert.equal(sunkenNote('今天天气很好', pts), '', '无关问句不该乱回声')
  assert.equal(sunkenNote('柑橘种植试验', cards), '', '没有归档卡时不出声')
  assert.equal(archivedEcho('柑橘种植试验', pts)?.id, 90)
})
