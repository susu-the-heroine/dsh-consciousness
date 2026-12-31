#!/usr/bin/env node
/** 断言级改口：长多句卡不再整张放过，拆句后同一话题相反表述才标。 */
import assert from 'node:assert/strict'
import { conflictBetween } from '../lib/contradict.js'

const pad = '这些是大段背景：昨天去超市转了两圈，又去楼下坐了会儿，还跟朋友聊了很久，最后回家收拾东西，洗完澡已经很晚了。'
  + '第二天又去了一趟超市，买了水果和零食，回来把冰箱塞得满满的，还顺手把客厅收拾了一遍。'
const oldCard = {
  id: 1, title: '吃辣和出差', born: 1000,
  text: pad + '我不吃辣，一点辣都受不了，连微辣都不行。' + '下周三要去北京出差，顺便见个朋友，顺便把材料带过去。',
}
const newCard = {
  id: 2, title: '吃辣和出差', born: 2000,
  text: pad + '我现在天天吃辣，顿顿都要爆辣火锅。' + '下周三要去北京出差，顺便见个朋友，顺便把材料带过去。',
}
assert.ok(oldCard.text.length > 120 && newCard.text.length > 120, '测试卡不够长')

const r = conflictBetween(newCard, oldCard)
assert.equal(r.conflict, true, '长多句卡的改口没抓到')
assert.equal(r.strong, true)
assert.match(r.why, /断言级/)
assert.match(r.why, /我不吃辣/)
assert.match(r.why, /天天吃辣/)
assert.equal(r.matched.newer, '我现在天天吃辣，顿顿都要爆辣火锅')
assert.equal(r.matched.older, '我不吃辣，一点辣都受不了，连微辣都不行')

// 长卡但立场没变：不该标
const same = conflictBetween(
  { id: 3, title: '吃辣', born: 3000, text: pad + '我还是不吃辣，一点辣都受不了。' + '下周三要去北京出差。' },
  oldCard,
)
assert.equal(same.conflict, false, '立场没变也误标')

// 长卡里主语不同：不该标
const other = conflictBetween(
  { id: 4, title: '朋友吃辣', born: 4000, text: pad + '我朋友现在天天吃辣，顿顿爆辣火锅。' + '下周三他去北京出差。' },
  oldCard,
)
assert.equal(other.conflict, false, '不同主语的断言被误标')

// 短卡回归：原来能判的还判
const short = conflictBetween(
  { id: 5, title: '戒烟', born: 5000, text: '我决定戒烟了，以后一根都不抽。' },
  { id: 6, title: '抽烟', born: 100, text: '我每天抽两包烟。' },
)
assert.equal(short.conflict, true, '短卡回归失败')

// 文档/日志卡：断言太多，整张不按断言判，别把文章里的句子当改口
const many = Array.from({ length: 30 }, (_, i) => '文档第' + i + '条写的是背景说明').join('。') + '。'
const doc = conflictBetween(
  { id: 7, title: '文档', born: 7000, text: '我每天抽烟。' + many },
  { id: 8, title: '文档', born: 6000, text: '我不抽烟。' + many },
)
assert.equal(doc.conflict, false, '超碎文档被当成改口')

console.log('PASS 断言级改口：长卡抓改口、带命中句、立场/主语不变不误标、短卡回归')
