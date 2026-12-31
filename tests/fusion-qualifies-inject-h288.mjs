/** H288（R-P1-08 收尾）：显式 qualifies + relationScope 进注入「限定关系」——按新卡窄范围答，不把旧卡当全称。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SEAS_DIR } from '../lib/paths.js'
import { mountAutoInject } from '../lib/inject.js'

const NOW = Date.now()
test('H288：有 qualifies 的卡在注入里列「限定关系」+范围；没有就不出块', () => {
  const sd = join(SEAS_DIR, 'main'); mkdirSync(join(sd, 'raw'), { recursive: true })
  const base = { kind: 'fact', layer: 'experience', confidence: 0.85, born: NOW - 86400000, lastSeen: NOW }
  writeFileSync(join(sd, 'data.json'), JSON.stringify({ points: [
    { ...base, id: 1, title: '三守恒定理', text: '三守恒定理是 4 条。' },
    { ...base, id: 2, title: '更正条数', text: '更正：三守恒定理是 3 条。', qualifies: [1], relationScope: '只限三守恒定理的条数' },
  ], edges: [], stats: {} }), 'utf8')
  mountAutoInject({ on() {}, get() { return null } })
  const inj = String(globalThis.__dshInjectBuild('s288', '三守恒定理是几条') || '')
  assert.match(inj, /【限定关系】/, '注入没出限定关系块：' + inj.slice(-500))
  assert.match(inj, /#2 把 #1 限定在：只限三守恒定理的条数/, '限定关系没写对：' + inj.slice(-500))
  // 没有 qualifies 的卡片：不出块
  writeFileSync(join(sd, 'data.json'), JSON.stringify({ points: [{ ...base, id: 3, title: '普通卡', text: '他喜欢喝美式。' }], edges: [], stats: {} }), 'utf8')
  const inj2 = String(globalThis.__dshInjectBuild('s288b', '他喜欢喝什么') || '')
  assert.ok(!inj2.includes('【限定关系】'), '没有 qualifies 也出了块')
})
