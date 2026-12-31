/** H255（T-P1-03 尾）：「不用旧记忆」和「本窗不记」分开——前者这窗不翻旧账但照样能记；后者停写但还能用旧记忆。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SEAS_DIR } from '../lib/paths.js'
import { detectNorecordIntent, setNoOld, isNoOld, clearNoOld, setNoRecord, isNoRecord } from '../lib/record-gate.js'
import { mountAutoInject } from '../lib/inject.js'

const NOW = Date.now()
test('H255：两条意图分得清；不用旧记忆时注入不翻旧账，解除后照常', () => {
  assert.equal(detectNorecordIntent('这窗先不用旧记忆'), 'old')
  assert.equal(detectNorecordIntent('本窗先别记'), 'on')
  assert.equal(detectNorecordIntent('可以用旧记忆了'), 'off')
  assert.equal(detectNorecordIntent('恢复记忆'), 'off')
  const sd = join(SEAS_DIR, 'main'); mkdirSync(join(sd, 'raw'), { recursive: true })
  writeFileSync(join(sd, 'data.json'), JSON.stringify({ points: [
    { id: 1, title: '旧事卡', text: '他去年在济南住过。', kind: 'fact', born: NOW - 86400000, lastSeen: NOW, layer: 'core', confidence: 0.85, entities: ['济南'] },
    { id: 2, title: '旧事二', text: '他以前爱喝美式。', kind: 'fact', born: NOW - 86400000 * 2, lastSeen: NOW, layer: 'experience', confidence: 0.8 },
  ], edges: [], stats: {} }), 'utf8')
  mountAutoInject({ on() {}, get() { return null } })
  const sid = 's255'
  // 先设「不用旧记忆」：注入只给一句说明，不引旧卡
  setNoOld({ sea: 'main', sid, minutes: 10 })
  assert.equal(isNoOld({ sea: 'main', sid }), true)
  assert.equal(isNoRecord({ sea: 'main', sid }), false, '不用旧记忆不该当成停写')
  const inj = String(globalThis.__dshInjectBuild(sid, '他以前住哪') || '')
  assert.match(inj, /【这一窗：先不用旧记忆】/)
  assert.ok(!inj.includes('旧事卡') && !inj.includes('济南'), '不用旧记忆时还翻了旧账：' + inj.slice(0, 200))
  // 解除后照常注入
  clearNoOld({ sea: 'main', sid })
  const inj2 = String(globalThis.__dshInjectBuild(sid, '他以前住哪') || '')
  assert.ok(inj2.length > 30 && !inj2.includes('【这一窗：先不用旧记忆】'), '解除后没恢复注入')
  // 停写不挡用旧记忆
  setNoRecord({ sea: 'main', sid, minutes: 10 })
  assert.equal(isNoRecord({ sea: 'main', sid }), true)
  assert.equal(isNoOld({ sea: 'main', sid }), false, '本窗不记不该当成不用旧记忆')
  const inj3 = String(globalThis.__dshInjectBuild(sid, '他以前住哪') || '')
  assert.ok(inj3.length > 30 && !inj3.includes('【这一窗：先不用旧记忆】'), '停写时旧记忆仍应可读')
})
