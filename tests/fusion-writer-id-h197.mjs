/** H197（P0-09）：新写 id 必须越过 data.nextId 与 tombstones，D2 删最大 id 后不复用旧 id。 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { buildPoint } from '../lib/writer-js.js'
const mk = (id) => ({ id, title: '旧卡' + id, text: '旧正文' + id, kind: 'fact', born: Date.now() - 1000 })
test('H197：普通写入 = max(id)+1', () => {
  const p = buildPoint({ title: '新卡', text: '新正文' }, [mk(5), mk(3)], {})
  assert.equal(p.id, 6)
})
test('H197：D2 删掉最大 id 后，nextId 推着新写不复用旧 id', () => {
  // 删掉 #6 后：points max=5，forget-execute 写 nextId=7
  const p = buildPoint({ title: '新卡', text: '新正文' }, [mk(5), mk(3)], { nextId: 7, tombstones: [{ id: 6 }] })
  assert.equal(p.id, 7, '不能回到 6')
})
test('H197：tombstones 单独也挡住复用（即使 nextId 缺失）', () => {
  const p = buildPoint({ title: '新卡', text: '新正文' }, [mk(5)], { tombstones: [{ id: 12 }] })
  assert.equal(p.id, 13)
})
test('H197：nextId 比 points 大时取 nextId（删过更大的）', () => {
  const p = buildPoint({ title: '新卡', text: '新正文' }, [mk(2)], { nextId: 20 })
  assert.equal(p.id, 20)
})
