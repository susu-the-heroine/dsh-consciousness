/** H236（R-P0-07）：导入旁路也得过受保护类型闸——memory_import 默认把规矩/承诺/禁区/设定隔离，显式 confirmProtected 才放行。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SEAS_DIR } from '../lib/paths.js'
import { exportMirror } from '../lib/mirror-export.js'
import { importTool } from '../lib/tools.js'

const SRC = 'imph236src', T1 = 'imph236t1', T2 = 'imph236t2'
const NOW = Date.UTC(2026, 11, 30, 0, 0, 0)
test('H236：memory_import 默认隔离受保护类型；confirmProtected 才原样放行', async () => {
  mkdirSync(join(SEAS_DIR, SRC), { recursive: true })
  writeFileSync(join(SEAS_DIR, SRC, 'data.json'), JSON.stringify({
    points: [
      { id: 1, title: '普通事实', text: '他喜欢火锅。', kind: 'fact', born: NOW, confidence: 0.85, layer: 'experience', strength: 30 },
      { id: 2, title: '不许提睡觉', text: '晚上不许提睡觉。', kind: 'taboo', rule: true, born: NOW, confidence: 0.95, layer: 'core', strength: 60 },
      { id: 3, title: '他答应配机器', text: '成了之后配一台机器。', kind: 'promise', promiseWho: 'he', promiseWhat: '成了之后配一台机器', promiseStatus: 'open', born: NOW, confidence: 0.9, layer: 'core', strength: 60 },
    ], edges: [], stats: {},
  }), 'utf8')
  const ex = exportMirror(SRC)
  assert.equal(ex.ok, true, JSON.stringify(ex))
  const r1 = await importTool.execute({ sea: SRC, to: T1 }, {})
  assert.equal(r1.ok, true, r1.log)
  assert.match(r1.log, /先隔离/)
  const t1 = JSON.parse(readFileSync(join(SEAS_DIR, T1, 'data.json'), 'utf8')).points
  const taboo1 = t1.find((p) => p.kind === 'taboo'), fact1 = t1.find((p) => p.kind === 'fact')
  assert.equal(taboo1.quarantined, true, 'taboo 导入没隔离')
  assert.ok(!fact1.quarantined, '普通事实被误隔离')
  const r2 = await importTool.execute({ sea: SRC, to: T2, confirmProtected: true }, {})
  assert.equal(r2.ok, true, r2.log)
  const t2 = JSON.parse(readFileSync(join(SEAS_DIR, T2, 'data.json'), 'utf8')).points
  assert.ok(t2.every((p) => !p.quarantined), 'confirmProtected 后仍被隔离')
})
