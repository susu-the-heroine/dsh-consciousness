/** H276（R-P1-08）：corrects/qualifies 只由显式参数写入且必须带 relationScope；旧卡不删；注入读 corrects（抬新压旧）已有。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { addTool } from '../lib/tools.js'
import { readSea } from '../lib/store.js'
import { correctsOf, qualifiesOf } from '../lib/correction.js'

const REPO = dirname(dirname(fileURLToPath(import.meta.url)))
test('H276：写 corrects/qualifies 必须带 scope；落卡带关系；旧卡不删；缺 scope 拒写', async () => {
  const old = await addTool.execute({ title: '旧说法', text: '以前说三守恒是 4 条。', kind: 'fact', sea: 'main' }, {})
  assert.equal(old.ok, true, old.log)
  const oldId = Number((old.log.match(/#(\d+)/) || [])[1])
  // 缺 relationScope：拒写
  const bad = await addTool.execute({ title: '更正但没范围', text: '其实不是。', kind: 'fact', sea: 'main', corrects: [oldId] }, {})
  assert.equal(bad.ok, false, '没带 scope 竟然写了'); assert.match(bad.log, /relationScope/)
  // 带 scope：写成；旧卡还在
  const r = await addTool.execute({ title: '更正：三守恒是 3 条', text: '三守恒定理是 3 条，不是 4 条。', kind: 'fact', sea: 'main', corrects: [oldId], qualifies: [oldId], relationScope: '只限三守恒定理的条数' }, {})
  assert.equal(r.ok, true, r.log)
  const id = Number((r.log.match(/#(\d+)/) || [])[1])
  const pts = (readSea('main') || {}).points || []
  const nw = pts.find((p) => Number(p.id) === id); const ol = pts.find((p) => Number(p.id) === oldId)
  assert.ok(nw && ol, '新卡或旧卡不见了')
  assert.deepEqual(nw.corrects, [oldId]); assert.deepEqual(nw.qualifies, [oldId]); assert.equal(nw.relationScope, '只限三守恒定理的条数')
  assert.deepEqual(correctsOf(nw), [oldId]); assert.deepEqual(qualifiesOf(nw), [oldId])
  assert.ok(!ol.dead, '旧卡被删了')
  // 注入侧读 corrects 的接线还在（抬新压旧）
  const src = readFileSync(join(REPO, 'lib', 'inject.js'), 'utf8')
  assert.match(src, /correctsOf\(q\)/, '注入没读 corrects')
  assert.match(src, /_corrTargets/, '注入没压旧卡')
})
