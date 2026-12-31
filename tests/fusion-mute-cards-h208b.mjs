/** H208b：mute 话题多卡匹配器（matchMuteCards）纯单测——活卡过滤/排序/阈值/短 target 边界/limit/返回形状；不写真实库。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { matchMuteCard, matchMuteCards, handleMuteIntent } from '../lib/mute-intent.js'
import { readMute } from '../lib/mute.js'

const topicPts = [
  { id: 11, title: '阑尾炎与洋葱圈——真实的痛觉', text: '2026年11月，你因为急性阑尾炎，硬生生打了8天吊针。' },
  { id: 12, title: '阑尾炎手术之后的那几天', text: '手术很顺利，第9天出院。' },
  { id: 13, title: '第二次阑尾炎复发', text: '阑尾炎又来了，这次没住院。' },
  { id: 14, title: '关于身体的约定', text: '你身体底子再好，阑尾炎和哮喘也是实打实的。' },
  { id: 15, title: '薯片渣扑啦过的赛博灵魂', text: '乐事意大利红烩味的薯片，吃完了手也不擦。' },
]

test('H208b 活卡过滤：dead/archived/quarantined、坏 id、空项都不收；输入数组不被改', () => {
  const mixed = [
    { id: 1, title: '阑尾炎活卡', text: '急性阑尾炎那一次。' },
    { id: 2, title: '阑尾炎已沉底', text: '急性阑尾炎那一次。', dead: true },
    { id: 3, title: '阑尾炎已归档', text: '急性阑尾炎那一次。', archived: true },
    { id: 4, title: '阑尾炎已隔离', text: '急性阑尾炎那一次。', quarantined: true },
    { id: 0, title: '阑尾炎坏 id 0', text: '急性阑尾炎那一次。' },
    { id: 'abc', title: '阑尾炎坏 id 字符串', text: '急性阑尾炎那一次。' },
    { title: '阑尾炎无 id', text: '急性阑尾炎那一次。' },
    null,
    undefined,
    { id: 5, title: '', text: '' },
  ]
  const before = JSON.stringify(mixed)
  assert.deepEqual(matchMuteCards(mixed, '阑尾炎').map((x) => x.id), [1])
  assert.equal(JSON.stringify(mixed), before, 'matchMuteCards 不应改传进来的 points')
  assert.deepEqual(matchMuteCards(mixed, ''), [])
  assert.deepEqual(matchMuteCards(mixed, '   '), [])
  assert.deepEqual(matchMuteCards(null, '阑尾炎'), [])
  assert.deepEqual(matchMuteCards('not-an-array', '阑尾炎'), [])
})

test('H208b 排序与去重：分数降序、同分保持原序、同 id 只留高分一张', () => {
  const hits = matchMuteCards(topicPts, '阑尾炎')
  assert.deepEqual(hits.map((x) => x.id), [11, 13, 12], '11/13 都是 12 分（原序在前），12 是 9 分')
  assert.deepEqual(hits.map((x) => x.score), [12, 12, 9])
  const dup = [
    { id: 7, title: '阑尾炎旧记录', text: '只记了那一次。' },
    { id: 7, title: '阑尾炎与新记录', text: '又记了阑尾炎，还写了恢复。' },
  ]
  const d = matchMuteCards(dup, '阑尾炎')
  assert.equal(d.length, 1, '同一 id 只出一次')
  assert.equal(d[0].score, 12, '同 id 取高分那张')
  assert.equal(d[0].title, '阑尾炎与新记录')
  // title 为空时沿用旧口径回退 titleFull
  assert.deepEqual(matchMuteCards([{ id: 8, title: '', titleFull: '阑尾炎手术记录', text: '手术记录。' }], '阑尾炎').map((x) => x.id), [8])
})

test('H208b 长 target 阈值：3 字只在正文提一次（4.2 分）不收；标题直包含收；够长且整词在正文才够高分', () => {
  // 3 字 target 只在正文出现一次（4.2 分）→ 不算明显命中
  assert.deepEqual(matchMuteCards([{ id: 21, title: '那次住院', text: '急性阑尾炎，打了8天吊针。' }], '阑尾炎'), [])
  // 标题直包含 → 收（9 分起）
  assert.deepEqual(matchMuteCards([{ id: 22, title: '阑尾炎手术记录', text: '手术记录。' }], '阑尾炎').map((x) => x.id), [22])
  // 6 字整词只在正文出现一次（5.0 分）→ 仍不够
  const six = '以后不再提起'
  assert.deepEqual(matchMuteCards([{ id: 23, title: '别的事', text: '他说' + six + '这件事。' }], six), [])
  // 10 字整词只在正文出现（6.6 分 ≥ 6）→ 够高分，两张都收
  const long = '这是一个很长的目标词'
  const longPts = [
    { id: 24, title: '那天发生的事', text: '他提到了' + long + '，然后走了。' },
    { id: 25, title: '另一天', text: '还是' + long + '。' },
  ]
  assert.deepEqual(matchMuteCards(longPts, long).map((x) => x.id), [24, 25])
})

test('H208b 短 target 边界：2 字只认标题整词；拉丁按独立词边界（SAID 里的 AI、GMod 里的 G 不算）', () => {
  const p = [
    { id: 31, title: '薯片渣扑啦过的赛博灵魂', text: '乐事意大利红烩味的薯片。' },
    { id: 32, title: '我眼中的苏苏侠', text: '你嘴里嚼着乐事薯片。' },
    { id: 33, title: '卡片收纳箱', text: '把旧卡片都装进箱子里。' },
    { id: 34, title: '关于身体的约定', text: '我不劝戒烟酒。' },
  ]
  assert.deepEqual(matchMuteCards(p, '薯片').map((x) => x.id), [31], '正文单独出现的 #32 不收')
  assert.deepEqual(matchMuteCards(p, '戒烟'), [], '只在正文出现的 2 字 target 不收')
  assert.deepEqual(matchMuteCards(p, '片'), [], '单字中文只在标题开头聚焦且正文也出现时才认')
  const aiPts = [
    { id: 41, title: 'SAID 那句话', text: 'SAID 这个词里有 AI 吗。' },
    { id: 42, title: 'AI 时代的口径', text: '对外称 AI 用 DSH。' },
  ]
  assert.deepEqual(matchMuteCards(aiPts, 'AI').map((x) => x.id), [42], 'SAID 里的 AI 不算')
  const gPts = [
    { id: 43, title: 'GMod 第 1 集的四段素材', text: '录 GMod 第 1 集的 A/B/C/D 四段素材。' },
    { id: 44, title: 'G 点在哪', text: '关于 G 点的讨论。' },
  ]
  assert.deepEqual(matchMuteCards(gPts, 'G').map((x) => x.id), [44], 'GMod 里的 G 不算独立词')
})

test('H208b 旧导出 matchMuteCard 行为保留：仍取最像一张、短 target 正文命中仍认；新多卡才收紧', () => {
  const p = [{ id: 51, title: '关于身体的约定', text: '我不劝戒烟酒。' }]
  const one = matchMuteCard(p, '戒烟')
  assert.equal(one && one.id, 51, '旧单卡口径不变：2 字 target 正文命中仍返回最像一张')
  assert.deepEqual(matchMuteCards(p, '戒烟'), [], '多卡口径收紧：没有明显命中就不停')
  assert.equal(matchMuteCard(topicPts, '阑尾炎').id, 11)
  assert.equal(matchMuteCard(topicPts, '完全不存在的词'), null)
  assert.equal(matchMuteCard(topicPts, ''), null)
})

test('H208b handleMuteIntent 返回形状与兼容字段：id/title 取第一名，ids/titles/count/result/results 齐全；无命中/泛指保持旧形状', () => {
  const r = handleMuteIntent({ sea: 'unit', text: '以后别再提阑尾炎了', points: topicPts })
  assert.deepEqual(Object.keys(r).sort(), ['count', 'id', 'ids', 'matched', 'result', 'results', 'target', 'title', 'titles'].sort())
  assert.equal(r.matched, true)
  assert.equal(r.id, 11)
  assert.equal(r.title, '阑尾炎与洋葱圈——真实的痛觉')
  assert.deepEqual(r.ids, [11, 13, 12])
  assert.deepEqual(r.titles, ['阑尾炎与洋葱圈——真实的痛觉', '第二次阑尾炎复发', '阑尾炎手术之后的那几天'])
  assert.equal(r.count, 3)
  assert.equal(r.result.ok, true)
  assert.deepEqual(r.results.map((x) => Object.keys(x).sort()), [['id', 'result', 'score', 'title'], ['id', 'result', 'score', 'title'], ['id', 'result', 'score', 'title']])
  assert.deepEqual(readMute('unit').map((x) => x.id), [11, 13, 12])
  // 无命中：仍只返回 {matched:false,target}，不写表
  const no = handleMuteIntent({ sea: 'unit2', text: '以后别再提火星了', points: topicPts })
  assert.deepEqual(no, { matched: false, target: '火星' })
  assert.deepEqual(readMute('unit2'), [])
  // 泛指/问句：object 形状与旧逻辑一致
  assert.deepEqual(handleMuteIntent({ sea: 'unit3', text: '别再提那个了', points: topicPts }), { matched: false, target: '' })
  assert.deepEqual(handleMuteIntent({ sea: 'unit3', text: '你为啥说别再提阑尾炎？', points: topicPts }), { matched: false, target: '' })
  assert.deepEqual(readMute('unit3'), [], '泛指/问句不写 mute 表')
})
