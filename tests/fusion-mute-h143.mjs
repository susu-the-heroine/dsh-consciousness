// H143（C11a 停提）：mute.json 读写 + 注入/检索过滤 + 面板 mute/unmute/删文案。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
const root = mkdtempSync(join(tmpdir(), 'h143-mute-'))
process.env.CONSCIOUSNESS_HOME = root
const seaDir = join(root, 'seas', 'main'); mkdirSync(seaDir, { recursive: true })
writeFileSync(join(seaDir, 'data.json'), JSON.stringify({ schema: 1, points: [
  { id: 1, title: '旧相机', text: '买了一台旧相机，镜头有点问题。', born: Date.UTC(2024, 4, 20), dead: false, archived: false, kind: 'fact', imp: 0.5 },
  { id: 2, title: '签约', text: '签了工作室合同。', born: Date.UTC(2024, 4, 21), dead: false, archived: false, kind: 'fact', imp: 0.5 },
] }, null, 1), 'utf8')
const mute = await import('../lib/mute.js')
const { panelCardAction } = await import('../lib/fusion-panel.js')
const pts = [{ id: 1 }, { id: 2 }]

test('H143 停提表：mute → 过滤；unmute → 恢复', () => {
  const r = mute.muteCard('main', 1, { note: '别再提旧相机' })
  assert.equal(r.ok, true)
  assert.deepEqual(mute.readMute('main').map((x) => x.id), [1])
  assert.equal(mute.isMuted('main', 1), true)
  assert.deepEqual(mute.filterMuted('main', pts).map((x) => x.id), [2])
  const u = mute.unmuteCard('main', 1)
  assert.equal(u.ok, true)
  assert.deepEqual(mute.filterMuted('main', pts).map((x) => x.id), [1, 2])
})

test('H143 面板：mute/unmute 接线；删文案说清 ≠ 真删', async () => {
  const m = await panelCardAction(root, { sea: 'main', id: 2, action: 'mute', note: '面板停提' })
  assert.equal(m.ok, true)
  assert.match(m.message, /已停提 #2/)
  assert.match(m.receipt.note, /不是删除/)
  assert.equal(mute.isMuted('main', 2), true)
  const um = await panelCardAction(root, { sea: 'main', id: 2, action: 'unmute' })
  assert.equal(um.ok, true)
  assert.equal(mute.isMuted('main', 2), false)
  const del = await panelCardAction(root, { sea: 'main', id: 2, action: 'delete' })
  assert.equal(del.ok, true)
  assert.match(del.message, /≠真删/)
  assert.equal(del.receipt.trueDelete, false)
})
