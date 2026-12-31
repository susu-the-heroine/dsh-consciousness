/** H202（T-P0-06）：核心层准入收严——词面命中不再直接升 core；短命令/元消息/低置信留经历层；规矩/承诺/禁区/设定仍 core。 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { buildPoint } from '../lib/writer-js.js'
test('H202：长句 + 永远 + 高置信 → core', () => {
  const p = buildPoint({ title: '不吃香菜', text: '我永远不吃香菜，这是从小的习惯，闻到就难受。', kind: 'fact', confidence: 0.85, imp: 0.8 }, [], {})
  assert.equal(p.layer, 'core')
})
test('H202：短命令/词面"永远" → 不升 core', () => {
  const p = buildPoint({ title: '记住', text: '永远记住', kind: 'fact', confidence: 0.9, imp: 0.8 }, [], {})
  assert.equal(p.layer, 'experience')
})
test('H202：低置信（0.4）→ 不升 core', () => {
  const p = buildPoint({ title: '可能是这样', text: '他永远都是嘴上说没事，其实心里挺在意的。', kind: 'fact', confidence: 0.4, imp: 0.8 }, [], {})
  assert.equal(p.layer, 'experience')
})
test('H202：元消息 → 不升 core', () => {
  const p = buildPoint({ title: 'goal_round', text: 'goal_round Continue working toward the objective', kind: 'fact', confidence: 0.9, imp: 0.8 }, [], {})
  assert.equal(p.layer, 'experience')
})
test('H202：规矩/禁区/设定类型仍直接 core（边界不降级）', () => {
  const t = buildPoint({ title: '禁区', text: '不许提睡觉。', kind: 'taboo', confidence: 0.9, imp: 0.9 }, [], {})
  assert.equal(t.layer, 'core')
  const st = buildPoint({ title: '称呼', text: '他叫苏苏侠。', kind: 'setting', confidence: 0.9, imp: 0.9 }, [], {})
  assert.equal(st.layer, 'core')
})
