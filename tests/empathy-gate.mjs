#!/usr/bin/env node
/** 共情层闸：别把「我回来了/要到钱了/自己干活吧/咱今天之前的识海」当成 tender 日子。 */
import assert from 'node:assert/strict'
import { empathyOf } from '../lib/empathy.js'

const calm = { emoKey: 'calm', intensity: 0 }
for (const s of [
  '那我先不管你了 你自己干活吧',
  '我回来了 要到钱了 我手里有60',
  '你觉得咱们拿到钱的机会大吗',
  '哦对了 你还记得咱今天之前的识海',
]) {
  const r = empathyOf(calm, s)
  assert.notEqual(r.emoKey, 'tender', '日子假阳性：' + s + ' → ' + r.emoKey)
}
for (const s of ['今天加班到十点 还没吃饭', '今天路上堵死了 累了一天']) {
  const r = empathyOf(calm, s)
  assert.equal(r.emoKey, 'tender', '真日子没共情：' + s + ' → ' + r.emoKey)
}
// 他说难受 → tender 0.48；tender 现在在词表里，能活过 61 秒。
const sadR = empathyOf({ emoKey: 'sad', intensity: 0.6 }, '我想哭')
assert.equal(sadR.emoKey, 'tender')
assert.ok(sadR.intensity >= 0.4)
console.log('PASS 共情闸：四句假日子不 tender；真加班/堵车才 tender；想哭 → tender')
