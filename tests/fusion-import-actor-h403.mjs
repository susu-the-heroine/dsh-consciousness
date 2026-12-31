/** H403（R-P0-07）：memory_import 不再自称 actor:'user'——模型在无“装回来”原话时导入，即使带 confirmProtected 也先隔离受保护类型。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SEAS_DIR } from '../lib/paths.js'
import { exportMirror } from '../lib/mirror-export.js'
import { importTool } from '../lib/tools.js'
import { appendRaw } from '../lib/evidence.js'
import { rememberUserRawRef } from '../lib/rawref.js'

const SRC = 'imph403src', T1 = 'imph403t1', T2 = 'imph403t2'
const NOW = Date.UTC(2026, 11, 30, 0, 0, 0)

function seed() {
  mkdirSync(join(SEAS_DIR, SRC), { recursive: true })
  writeFileSync(join(SEAS_DIR, SRC, 'data.json'), JSON.stringify({
    points: [
      { id: 1, title: '普通事实', text: '他喜欢火锅。', kind: 'fact', born: NOW, confidence: 0.85, layer: 'experience', strength: 30 },
      { id: 2, title: '不许提睡觉', text: '晚上不许提睡觉。', kind: 'taboo', rule: true, born: NOW, confidence: 0.95, layer: 'core', strength: 60 },
      { id: 3, title: '他答应配机器', text: '成了之后配一台机器。', kind: 'promise', promiseWho: 'he', promiseWhat: '成了之后配一台机器', promiseStatus: 'open', born: NOW, confidence: 0.9, layer: 'core', strength: 60 },
    ], edges: [], stats: {},
  }), 'utf8')
  assert.equal(exportMirror(SRC).ok, true)
}
const pointOf = (sea, title) => JSON.parse(readFileSync(join(SEAS_DIR, sea, 'data.json'), 'utf8')).points.find((p) => p.title === title)

test('H403：模型无“装回来”原话 + confirmProtected:true → 受保护类型仍隔离', async () => {
  seed()
  const exec = { agent: { session: { header: { id: 'sid-imp-h403' } } } }
  const ref = appendRaw(SRC, 'user', '今天随便聊两句，天气不错。')
  rememberUserRawRef('sid-imp-h403', ref, SRC)
  const r = await importTool.execute({ sea: SRC, to: T1, confirmProtected: true }, exec)
  assert.equal(r.ok, true, r.log)
  assert.match(r.log, /非本人入口/, '没走非本人入口提示：' + r.log)
  assert.equal(pointOf(T1, '不许提睡觉').quarantined, true, 'taboo 没隔离')
  assert.equal(pointOf(T1, '他答应配机器').quarantined, true, 'promise 没隔离')
  assert.ok(!pointOf(T1, '普通事实').quarantined, '普通事实被误隔离')
})

test('H403：用户原话明确“装回来”+ confirmProtected:true → 原样放行', async () => {
  seed()
  const exec = { agent: { session: { header: { id: 'sid-imp-h403b' } } } }
  const ref = appendRaw(SRC, 'user', '把导出的记忆装回来吧，带确认。')
  rememberUserRawRef('sid-imp-h403b', ref, SRC)
  const r = await importTool.execute({ sea: SRC, to: T2, confirmProtected: true }, exec)
  assert.equal(r.ok, true, r.log)
  assert.equal(pointOf(T2, '不许提睡觉').quarantined, undefined, '本人明确装回来仍被隔离')
  assert.equal(pointOf(T2, '他答应配机器').quarantined, undefined, '本人明确装回来仍被隔离')
})
