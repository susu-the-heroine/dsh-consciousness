/** H262（R-P1-17/R-P1-21）：面板真删计划——只跑 dry-run，给 manifestId/阻断/命令/6 项未覆盖；不改数据根。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { HOME } from '../lib/paths.js'
import { forgetPlan, panelCardAction } from '../lib/fusion-panel.js'

const ROOT = join(HOME, '.dsh', 'consciousness')
const NOW = Date.now()
test('H262：真删计划只读——manifestId/confirm 命令/6 项未覆盖/阻断都出；data.json 不变', async () => {
  const sea = join(ROOT, 'seas', 'main'); mkdirSync(join(sea, 'raw'), { recursive: true })
  writeFileSync(join(sea, 'data.json'), JSON.stringify({ schema: 1, points: [
    { id: 7, title: '要真删的卡', text: '这条以后要真删。', kind: 'fact', born: NOW, lastSeen: NOW, confidence: 0.85 },
    { id: 8, title: '留着的卡', text: '这条留着。', kind: 'fact', born: NOW, lastSeen: NOW, confidence: 0.85 },
  ], edges: [] }), 'utf8')
  const before = readFileSync(join(sea, 'data.json'), 'utf8')
  const fp = await forgetPlan(ROOT, { sea: 'main', id: 7 })
  assert.equal(fp.ok, true, JSON.stringify(fp))
  assert.equal(fp.dryRun, true)
  assert.match(fp.manifestId, /^fm-/)
  assert.match(fp.command, /--apply --confirm "FORGET fm-/)
  assert.equal(fp.hostUncovered.length, 6, 'host 未覆盖不是 6 项：' + JSON.stringify(fp.hostUncovered))
  assert.ok(Array.isArray(fp.blockers), 'blockers 不是数组')
  assert.match(String(fp.note), /这不是删|不是删|计划/)
  // 数据根没动
  assert.equal(readFileSync(join(sea, 'data.json'), 'utf8'), before, '真删计划改了 data.json')
  // 经面板动作口也能出计划
  const pa = await panelCardAction(ROOT, { sea: 'main', id: 7, action: 'forget-plan' })
  assert.equal(pa.ok, true, JSON.stringify(pa)); assert.match(pa.manifestId, /^fm-/)
})
