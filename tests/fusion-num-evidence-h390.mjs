/** H390（T-P1-07）：题内多数字 + 题内实体 → 补“数字和实体都对得上”的证据卡；无数字/无实体不补。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SEAS_DIR } from '../lib/paths.js'
import { mountAutoInject } from '../lib/inject.js'

const NOW = Date.now()
test('H390：数字+实体证据不重复补已在上下文的卡；普通题不补', () => {
  const sd = join(SEAS_DIR, 'main'); mkdirSync(join(sd, 'raw'), { recursive: true })
  const base = { kind: 'fact', layer: 'experience', confidence: 0.85, born: NOW - 86400000, lastSeen: NOW, recallCount: 0 }
  const mk = (id, title, text, entities) => ({ ...base, id, title, titleFull: title, text, entities, category: ['事实'] })
  writeFileSync(join(sd, 'data.json'), JSON.stringify({ points: [
    mk(1, '三守恒的条数口径', '323 条定理是三守恒的早期口径。', ['三守恒']),
    mk(2, '三守恒的账本', '386 这个数来自三守恒的账本核对。', ['三守恒']),
    mk(3, '别的项目的数字', '386 是别的项目的编号。', ['别的项目']),
  ], edges: [], stats: {} }), 'utf8')
  mountAutoInject({ on() {}, get() { return null } })
  const inj = String(globalThis.__dshInjectBuild('s390', '三守恒的条数出现过 323、386 两个数，到底按哪个口径说？') || '')
  assert.match(inj, /三守恒的条数口径/, '已有卡片没进上下文')
  assert.match(inj, /三守恒的账本/, '已有卡片没进上下文')
  assert.ok(!inj.includes('【数字证据'), '已在上下文里的卡不该再重复补证据块')
  const inj2 = String(globalThis.__dshInjectBuild('s390', '今天天气怎么样') || '')
  assert.ok(!inj2.includes('【数字证据'), '普通题补了数字证据')
})
