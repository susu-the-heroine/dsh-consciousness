/** H247（R-P1-14 尾）：claimGuard 标签进注入与搜索——计划/口头/草案卡明说还没落地；正常卡不带。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SEAS_DIR } from '../lib/paths.js'
import { claimLabel } from '../lib/claim-guard.js'
import { mountAutoInject } from '../lib/inject.js'
import { searchTool } from '../lib/tools.js'

const NOW = Date.now()
test('H247：claimGuard 标签进注入 related 与 memory_search；没标的不乱贴', async () => {
  assert.equal(claimLabel({ claimGuard: 'money' }), '〔口头/未到账，别当已到账〕')
  assert.equal(claimLabel({}), '')
  const sd = join(SEAS_DIR, 'main'); mkdirSync(join(sd, 'raw'), { recursive: true })
  writeFileSync(join(sd, 'data.json'), JSON.stringify({ points: [
    { id: 1, title: '融资进展', text: '融资要到钱了，下周就能动。', kind: 'fact', born: NOW - 3600000, lastSeen: NOW, layer: 'experience', confidence: 0.55, imp: 0.7, entities: [], claimGuard: 'money', claimStrength: 'unconfirmed', hedge: true },
    { id: 2, title: '项目落地', text: '融资款已到账，回执收到了。', kind: 'fact', born: NOW - 3600000, lastSeen: NOW, layer: 'experience', confidence: 0.65, imp: 0.7, entities: [] },
  ], edges: [], stats: {} }), 'utf8')
  mountAutoInject({ on() {}, get() { return null } })
  const inj = String(globalThis.__dshInjectBuild('s247', '融资进展怎么样了') || '')
  assert.match(inj, /〔口头\/未到账，别当已到账〕/, '注入 related 没贴 claimGuard 标签')
  const sr = await searchTool.execute({ query: '融资进展怎么样了', sea: 'main', limit: 5 }, {})
  const log = String(sr.log || '')
  assert.match(log, /〔口头\/未到账，别当已到账〕/, 'memory_search 没贴 claimGuard 标签')
  // 正常卡（项目落地）不应被贴"未到账/计划"类标签
  const normalLabeled = /项目落地[^\n]*〔(?:口头|目标|谈过|草案|口头说签)/.test(log)
  assert.equal(normalLabeled, false, '正常完成卡被误贴标签')
})
