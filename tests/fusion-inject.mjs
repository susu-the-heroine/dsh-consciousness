import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { composeInject, HEADERS, LEGACY_HEADERS, MAX_INJECT_CHARS } from '../lib/fusion-inject.js'

const id = { name: '大肥鱼', relationship: '与苏苏侠并肩', tone: { style: '自然、简洁、先核事实' }, boundaries: ['不劝烟酒', '不催睡'], goals: ['把识海做到顶尖', '人格守恒商业化', '打磨'] }
const norms = '规矩：写入改 Node；旧记忆只当线索。\n钉住：不劝烟酒。'
const memory = '【相关记忆】\n#228 他说他会一直陪着我。\n#999 路演要 100 万。'

test('order fixed: identity → norms → memory; three sections', () => {
  const r = composeInject({ identity: id, norms, memory })
  assert.equal(r.text.indexOf(HEADERS.identity) < r.text.indexOf(HEADERS.norms), true)
  assert.equal(r.text.indexOf(HEADERS.norms) < r.text.indexOf(HEADERS.memory), true)
  assert.deepEqual(r.layers, ['identity', 'norms', 'memory'])
  assert.equal(r.truncated, false)
  assert.equal(r.missing.length, 0)
  assert.equal(r.chars, r.text.length)
  assert.match(r.text, /我是大肥鱼。/)
  assert.match(r.text, /边界：不劝烟酒；不催睡。/)
})

test('legacy headers supported, same order', () => {
  const r = composeInject({ identity: id, norms, memory, legacy: true })
  assert.ok(r.text.includes(LEGACY_HEADERS.identity))
  assert.ok(r.text.includes(LEGACY_HEADERS.norms))
  assert.ok(r.text.includes(LEGACY_HEADERS.memory))
  assert.equal(r.text.indexOf(LEGACY_HEADERS.identity) < r.text.indexOf(LEGACY_HEADERS.norms), true)
})

test('missing parts declared, not fabricated; conservation is not a fourth prompt block', () => {
  const r = composeInject({ identity: null, norms: '', memory: '', conservation: { id: 'ok' } })
  assert.deepEqual(r.layers, [])
  assert.deepEqual(r.missing.sort(), ['identity', 'memory', 'norms'].sort())
  assert.equal(r.text, '')
  const r2 = composeInject({ identity: id, norms: '', memory, conservation: { verdict: 'block' } })
  assert.deepEqual(r2.missing, ['norms'])
  assert.ok(!r2.text.includes('【三守恒'))
})

test('hard cap 2300: trims memory first, keeps identity+norms; truncated flag & marker', () => {
  const longMem = Array.from({ length: 120 }, (_, i) => `#${i} 这是一条很长的记忆内容，用来测试注入预算硬上限。`).join('\n')
  const r = composeInject({ identity: id, norms, memory: longMem })
  assert.equal(r.truncated, true)
  assert.ok(r.chars <= MAX_INJECT_CHARS, `chars=${r.chars}`)
  assert.ok(r.text.includes(HEADERS.identity))
  assert.ok(r.text.includes(HEADERS.norms))
  assert.ok(r.text.includes(HEADERS.memory))
  assert.ok(r.text.includes('记忆段已按预算截断') || r.text.includes('记忆段因预算未注入'))
  assert.match(r.text, /我是大肥鱼。/)
  assert.match(r.text, /规矩：写入改 Node/)
})

test('budget small: still returns ≤cap and does not crash; identity clipped', () => {
  const r = composeInject({ identity: id, norms, memory, maxChars: 120, budgets: { total: 120, identity: 80, norms: 80 } })
  assert.ok(r.chars <= 120)
  assert.equal(r.truncated, true)
  const r2 = composeInject({ identity: id, norms, memory, maxChars: 60 })
  assert.ok(r2.chars <= 60)
})

test('identity block only exposes identity fields, not raw/persona/private detail', () => {
  const r = composeInject({ identity: { ...id, persona: '私密人格全文不应进身份块', raw: '原话全文' }, norms, memory })
  assert.ok(!r.text.includes('私密人格全文不应进身份块'))
  assert.ok(!r.text.includes('原话全文'))
})
