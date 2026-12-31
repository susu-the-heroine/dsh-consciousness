#!/usr/bin/env node
/** 长多句卡（>120 字）按断言判改口：把 100 对/留出集都垫上中性长背景再跑。 */
import assert from 'node:assert/strict'
import { benchmark } from './fixtures/contradiction-100.mjs'
import { holdout } from './fixtures/contradiction-holdout.mjs'
import { conflictBetween } from '../lib/contradict.js'

const p1 = '今天下午在楼下坐了一阵，随后把房间整理了一遍，晚上去超市买了水果和零食，回来把冰箱放满。'
  + '第二天早上开窗透气，把桌上的东西摆好，下楼拿了快递，回来煮了碗面当早饭。'
  + '下午出门走了走，回来把衣服晾上，顺手把客厅扫了一遍。'
const pad = p1 + p1
const long = (c) => ({ ...c, a: { ...c.a, text: c.a.text + pad }, b: { ...c.b, text: c.b.text + pad } })

function measure(data) {
  let tp = 0, fp = 0, fn = 0, tn = 0
  const misses = [], fps = []
  for (const c0 of data) {
    const c = long(c0)
    assert.ok(c.a.text.length > 120 && c.b.text.length > 120, '垫完还不够长：' + c.id)
    const hit = !!conflictBetween(c.b, c.a).conflict
    if (c.label === 1) { if (hit) tp++; else { fn++; misses.push(c.id) } }
    else { if (hit) { fp++; fps.push(c.id) } else tn++ }
  }
  return { tp, fp, fn, tn, misses, fps }
}

const dev = measure(benchmark)
assert.equal(dev.tp, 50, '长卡改口漏了：' + dev.misses.join(','))
assert.equal(dev.fp, 0, '长卡误报：' + dev.fps.join(','))
assert.equal(dev.tn, 50)

const hold = measure(holdout)
assert.equal(hold.fp, 0, '留出集长卡误报：' + hold.fps.join(','))
assert.equal(hold.tp, 8, '留出集长卡改口数变了')

// 只是看见/遇到话题，不等于自己做了
const obs = conflictBetween(
  { text: '下午出门走了走，路边看见几只猫在晒太阳，站那儿看了一阵。' + pad },
  { text: '我不养猫。' + pad },
)
assert.equal(obs.conflict, false, '看见猫被当成养猫')

console.log(`PASS 长卡断言级：开发集 TP=${dev.tp}/50，FP=${dev.fp}；留出集 TP=${hold.tp}/10，FP=${hold.fp}；观察句不误标`)
