/** H291（T-P1-14）：卡级 quarantined 有写入方——面板隔离落 quarantineBy:'panel'；放回清干净。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { HOME } from '../lib/paths.js'
import { panelCardAction } from '../lib/fusion-panel.js'

const ROOT = join(HOME, '.dsh', 'consciousness')
test('H291：隔离写 quarantineBy=panel；放回删除全部隔离字段', async () => {
  const sea = join(ROOT, 'seas', 'main'); mkdirSync(join(sea, 'raw'), { recursive: true })
  const dp = join(sea, 'data.json')
  writeFileSync(dp, JSON.stringify({ points: [{ id: 1, title: '卡', text: '正文。', kind: 'fact', born: Date.now(), lastSeen: Date.now() }], edges: [] }), 'utf8')
  const q = await panelCardAction(ROOT, { sea: 'main', id: 1, action: 'quarantine', why: '测试隔离' })
  assert.equal(q.ok, true, JSON.stringify(q))
  let p = JSON.parse(readFileSync(dp, 'utf8')).points[0]
  assert.equal(p.quarantined, true); assert.equal(p.quarantineBy, 'panel'); assert.equal(p.quarantineWhy, '测试隔离')
  const r = await panelCardAction(ROOT, { sea: 'main', id: 1, action: 'release' })
  assert.equal(r.ok, true, JSON.stringify(r))
  p = JSON.parse(readFileSync(dp, 'utf8')).points[0]
  assert.ok(!p.quarantined && !p.quarantineAt && !p.quarantineWhy && !p.quarantineBy, '放回没清干净：' + JSON.stringify(p))
})
