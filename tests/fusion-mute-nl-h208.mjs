/** H208（圆桌 T-P0-01）+ H208b：自然语言「别再提 X」——识别对象、匹配同话题卡（可多张）、写 mute 表；泛指/问句不动作。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { detectMuteTarget, matchMuteCard, matchMuteCards, handleMuteIntent } from '../lib/mute-intent.js'
import { muteFile, readMute, muteSet, filterMuted } from '../lib/mute.js'

const pts = [
  { id: 11, title: '阑尾炎与洋葱圈——真实的痛觉', text: '2026年11月，你因为急性阑尾炎，硬生生打了8天吊针。' },
  { id: 12, title: '薯片渣扑啦过的赛博灵魂', text: '乐事意大利红烩味的薯片，吃完了手也不擦。' },
  { id: 13, title: '关于身体的约定', text: '腰疼就站起来走两圈。' },
]

// 同一话题散在多张卡：标题直命中的三张（21/22/23）该全停；24 只是正文顺带提一句，25/26/27 无关或只撞一个 bigram，都不该连坐。
const topicPts = [
  { id: 21, title: '阑尾炎与洋葱圈——真实的痛觉', text: '2026年11月，你因为急性阑尾炎，硬生生打了8天吊针。' },
  { id: 22, title: '阑尾炎手术之后的那几天', text: '手术很顺利，第9天出院。' },
  { id: 23, title: '第二次阑尾炎复发', text: '阑尾炎又来了，这次没住院。' },
  { id: 24, title: '关于身体的约定', text: '你身体底子再好，阑尾炎和哮喘也是实打实的。' },
  { id: 25, title: '薯片渣扑啦过的赛博灵魂', text: '乐事意大利红烩味的薯片，吃完了手也不擦。' },
  { id: 26, title: '腰疼，和那张被你压弯的椅子', text: '昨晚十点多，你说腰疼。' },
  { id: 27, title: '阑尾的尾巴发炎了？', text: '这是关于尾巴的玩笑。' },
]

// 短 target 防误伤：41 标题有“薯片”；42 只有正文有“薯片”；43 只有“卡片”；44 只有正文有“戒烟”。
const shortPts = [
  { id: 41, title: '薯片渣扑啦过的赛博灵魂', text: '乐事意大利红烩味的薯片，吃完了手也不擦。' },
  { id: 42, title: '我眼中的苏苏侠', text: '你嘴里嚼着乐事薯片，手上沾着薯片渣。' },
  { id: 43, title: '卡片收纳箱', text: '把旧卡片都装进箱子里。' },
  { id: 44, title: '关于身体的约定', text: '我不劝戒烟酒，也不提睡觉。' },
]

test('H208：能认出「别再提 X」「X 别再提了」的明确对象', () => {
  assert.equal(detectMuteTarget('以后别再提阑尾炎了'), '阑尾炎')
  assert.equal(detectMuteTarget('别再说薯片了，听着烦'), '薯片')
  assert.equal(detectMuteTarget('那件洋葱圈的事别再提了'), '洋葱圈的事'.replace(/的事$/, ''))
  assert.equal(detectMuteTarget('你别老提阑尾炎'), '阑尾炎')
})
test('H208：泛指/问句/负向不误动作', () => {
  assert.equal(detectMuteTarget('别再提那个了'), '')
  assert.equal(detectMuteTarget('别再提那件事'), '')
  assert.equal(detectMuteTarget('你为啥说别再提阑尾炎？'), '')
  assert.equal(detectMuteTarget('别再提阑尾炎好吗？'), '')
  assert.equal(detectMuteTarget('今天天气不错'), '')
})
test('H208：匹配到最像的一张卡；找不到返回 null', () => {
  const h = matchMuteCard(pts, '阑尾炎')
  assert.equal(h && h.id, 11)
  assert.equal(matchMuteCard(pts, '完全不存在的词'), null)
})
test('H208：handleMuteIntent 真写 mute.json，可读回；原话/卡不动', () => {
  const r = handleMuteIntent({ sea: 'main', text: '以后别再提阑尾炎了', points: pts })
  assert.equal(r.matched, true)
  assert.equal(r.id, 11)
  const ids = readMute('main').map((x) => x.id)
  assert.ok(ids.includes(11), 'mute.json 没写入：' + JSON.stringify(ids))
  const raw = readFileSync(muteFile('main'), 'utf8')
  assert.ok(!raw.includes('阑尾炎'), 'mute.json 不应存正文：' + raw)
  const again = handleMuteIntent({ sea: 'main', text: '别再提阑尾炎', points: pts })
  assert.equal(again.matched, true, '重复说也应认（已停提幂等）')
  const no = handleMuteIntent({ sea: 'main', text: '别再提火星了', points: pts })
  assert.equal(no.matched, false)
  assert.equal(no.target, '火星')
})

test('H208b：同一话题多张卡都被停提（按分数排序，保留旧 id/title 兼容字段）', () => {
  const hits = matchMuteCards(topicPts, '阑尾炎')
  assert.deepEqual(hits.map((x) => x.id), [21, 23, 22], '标题直命中的三张都得停；按分数降序、同分保持原序')
  assert.deepEqual(hits.map((x) => x.score), [12, 12, 9])
  assert.equal(hits[0].title, '阑尾炎与洋葱圈——真实的痛觉')
  assert.equal(matchMuteCard(topicPts, '阑尾炎').id, 21, 'matchMuteCard 仍返回第一名')
  const r = handleMuteIntent({ sea: 'topic', text: '以后别再提阑尾炎了', points: topicPts })
  assert.equal(r.matched, true)
  assert.equal(r.target, '阑尾炎')
  assert.equal(r.id, 21, '旧字段 id 取第一名')
  assert.equal(r.title, '阑尾炎与洋葱圈——真实的痛觉', '旧字段 title 取第一名')
  assert.deepEqual(r.ids, [21, 23, 22])
  assert.deepEqual(r.titles, ['阑尾炎与洋葱圈——真实的痛觉', '第二次阑尾炎复发', '阑尾炎手术之后的那几天'])
  assert.equal(r.count, 3)
  assert.equal(r.result && r.result.ok, true)
  assert.equal(r.results.length, 3)
  assert.deepEqual(r.results.map((x) => x.id), r.ids)
  assert.ok(r.results.every((x) => x.result && x.result.ok), '逐张都应有 muteCard 成功回执')
  assert.deepEqual(readMute('topic').map((x) => x.id).sort((a, b) => a - b), [21, 22, 23])
})

test('H208b：无关卡不被误停（正文顺带提一句 / 只撞一个 bigram 都不连坐）', () => {
  const ids = matchMuteCards(topicPts, '阑尾炎').map((x) => x.id)
  for (const id of [24, 25, 26, 27]) assert.ok(!ids.includes(id), `#${id} 不该被停：` + JSON.stringify(ids))
  assert.deepEqual(matchMuteCards([topicPts[3]], '阑尾炎'), [], '库里只剩正文顺带提一句的卡（4.2 分）时，不硬停')
  assert.deepEqual(matchMuteCards(topicPts, '完全不存在的词'), [])
  // handleMuteIntent 下也只停明显命中的那三张
  const r = handleMuteIntent({ sea: 'topic_only', text: '以后别再提阑尾炎了', points: topicPts })
  assert.deepEqual(r.ids, [21, 23, 22])
  assert.deepEqual(readMute('topic_only').map((x) => x.id).sort((a, b) => a - b), [21, 22, 23])
})

test('H208b：target 只有 1-2 字时不误伤（正文单独出现/半个词不算）', () => {
  // 2 字 target：只认标题整词包含“薯片”；42 只有正文提一句、43 只有“卡片”，都不停
  assert.deepEqual(matchMuteCards(shortPts, '薯片').map((x) => x.id), [41])
  const r = handleMuteIntent({ sea: 'short', text: '以后别再提薯片了', points: shortPts })
  assert.equal(r.matched, true)
  assert.equal(r.id, 41)
  assert.deepEqual(r.ids, [41])
  assert.equal(r.count, 1)
  assert.deepEqual(readMute('short').map((x) => x.id), [41], '正文顺带提“薯片”的 #42 不该被写进 mute')
  // 2 字 target 只在正文出现（戒烟）：没有标题命中就不收，别把“关于身体的约定”停掉
  assert.deepEqual(matchMuteCards(shortPts, '戒烟'), [])
  assert.equal(handleMuteIntent({ sea: 'short2', text: '以后别再提戒烟了', points: shortPts }).matched, false)
  // 1 字 target：中文单字只认标题以它开头且正文也出现（腰）；“片”不把“薯片/卡片”停掉
  assert.deepEqual(matchMuteCards(shortPts, '片'), [])
  assert.deepEqual(matchMuteCards(topicPts, '腰').map((x) => x.id), [26])
  // 1 字拉丁：GMod 里的 G 不算独立词；独立出现的 G 才认
  const gPts = [
    { id: 51, title: 'GMod 第 1 集的四段素材', text: '录 GMod 第 1 集的 A/B/C/D 四段素材。' },
    { id: 52, title: 'G 点在哪', text: '关于 G 点的讨论。' },
  ]
  assert.deepEqual(matchMuteCards(gPts, 'G').map((x) => x.id), [52], 'GMod 里的 G 不能当目标')
  const rg = handleMuteIntent({ sea: 'short1', text: '以后别再提G了', points: gPts })
  assert.equal(rg.matched, true)
  assert.deepEqual(rg.ids, [52])
  assert.deepEqual(readMute('short1').map((x) => x.id), [52])
})

test('H208b：超过 limit 截断（默认 8 张；handleMuteIntent 最多写 8 张）', () => {
  const manyPts = Array.from({ length: 10 }, (_, i) => ({ id: 100 + i, title: `阑尾炎复发第${i + 1}次`, text: '这次又是阑尾炎。' }))
  assert.deepEqual(matchMuteCards(manyPts, '阑尾炎').map((x) => x.id), [100, 101, 102, 103, 104, 105, 106, 107], '默认 limit=8')
  assert.deepEqual(matchMuteCards(manyPts, '阑尾炎', { limit: 3 }).map((x) => x.id), [100, 101, 102], 'limit 传 3 只取 3 张')
  assert.deepEqual(matchMuteCards(manyPts, '阑尾炎', { limit: 0 }), [])
  const r = handleMuteIntent({ sea: 'limit', text: '以后别再提阑尾炎了', points: manyPts })
  assert.equal(r.matched, true)
  assert.equal(r.count, 8, '一次最多停 8 张')
  assert.deepEqual(r.ids, [100, 101, 102, 103, 104, 105, 106, 107])
  assert.equal(r.titles.length, 8)
  assert.equal(r.results.length, 8)
  assert.deepEqual(readMute('limit').map((x) => x.id), [100, 101, 102, 103, 104, 105, 106, 107])
  const s = muteSet('limit')
  assert.equal(s.size, 8)
  assert.ok(!s.has(108) && !s.has(109), '超过 limit 的两张不写')
})

test('H208b：mute 表含全部命中 ids；inject/tools 用的 muteSet/filterMuted 对全部命中卡都过滤', () => {
  const r = handleMuteIntent({ sea: 'topic2', text: '以后别再提阑尾炎了', points: topicPts })
  assert.equal(r.matched, true)
  assert.deepEqual(r.ids, [21, 23, 22])
  // inject.js 用 filterMuted、tools.js 用 muteSet：两边都必须把全部命中卡挡住
  const s = muteSet('topic2')
  for (const id of r.ids) assert.ok(s.has(id), `muteSet 少了 #${id}`)
  for (const id of [24, 25, 26, 27]) assert.ok(!s.has(id), `muteSet 不该有无关卡 #${id}`)
  const left = filterMuted('topic2', topicPts)
  assert.deepEqual(left.map((x) => x.id), [24, 25, 26, 27], '命中的 3 张都被过滤，其余原样保留')
  for (const id of r.ids) assert.ok(!left.some((p) => p.id === id), `#${id} 没被 filterMuted 过滤`)
  // mute.json 只存 id/时间/通用短注，不存正文/关键词
  const raw = readFileSync(muteFile('topic2'), 'utf8')
  assert.ok(!raw.includes('阑尾炎') && !raw.includes('洋葱圈'), 'mute.json 不应存正文/对象词：' + raw)
  const rows = readMute('topic2')
  assert.equal(rows.length, 3)
  assert.ok(rows.every((x) => x.note === '用户说别再提（自然语言·话题）'), '短注应为通用话题短注：' + JSON.stringify(rows))
  // 重复说幂等：不重复写、不丢 id
  const again = handleMuteIntent({ sea: 'topic2', text: '别再提阑尾炎', points: topicPts })
  assert.equal(again.matched, true)
  assert.equal(again.count, 3)
  assert.deepEqual(readMute('topic2').map((x) => x.id).sort((a, b) => a - b), [21, 22, 23])
})
