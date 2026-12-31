#!/usr/bin/env node
/** 缺口/形状闸不误伤：隐喻「那条线」不拒；真没记过的物件仍拒。 */
import assert from 'node:assert/strict'
import { askedObjects, gapRefusal } from '../lib/gap.js'

const pts = [
  { id: 1, title: 'Tightness.lean 三条紧定理过内核', text: '12-12 三守恒后来又补了 Tightness.lean。', alias: '' },
  { id: 2, title: '怎么比那五家插件', text: '15 项里我们赢 5 项，综合第三。', alias: '五家插件对比' },
  { id: 3, title: '那台旧钢琴', text: '旧钢琴还在客厅。', alias: '' },
]
const textOf = (p) => String(p.title || '') + String(p.text || '') + String(p.alias || '')

assert.deepEqual(askedObjects('三守恒那条线又补了什么？'), ['线'], '隐喻线被切成别的对象了')
assert.equal(gapRefusal('三守恒那条线又补了什么？', pts, textOf), '', '隐喻「线」不该被当缺失物件拒答')
assert.match(gapRefusal('那台老式打字机放哪儿了？', pts, textOf), /没记过/, '真缺的物件必须继续拒')
assert.match(gapRefusal('那艘船后来咋样了？', pts, textOf), /没记过/, '单字强量词物件仍要拒')
console.log('PASS 缺口闸：隐喻「线」不误拒；真缺物件（打字机/船）仍拒')
