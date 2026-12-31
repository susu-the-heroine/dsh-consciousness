import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { recordInjectShadow, readShadow, shadowSummary, shadowPath } from '../lib/fusion-shadow.js'

const temp = () => mkdtempSync(join(tmpdir(), 'fusion-shadow-'))

test('shadow row: counts/layers/hash/preview, no full text, append-only', () => {
  const root = temp()
  try {
    const out = '【识胎·身份】\n我是大肥鱼。\n\n【识胎·规范】\n规矩：不劝烟酒。\n\n【识海·记忆】\n#228 他说他会一直陪着我。' + 'x'.repeat(600)
    const r = recordInjectShadow({ root, sid: 's1', query: '他说他会一直陪着我，这一句特别长'.repeat(5), out, core: [{ id: 228 }, { id: 52 }], related: [{ id: 999 }], cap: { truncated: false, used: out.length }, mode: 'shadow' })
    assert.equal(r.chars, out.length)
    assert.ok(r.hash.length >= 8)
    assert.equal(r.qPreview.length, 80)
    assert.deepEqual(r.layers, ['identity_or_persona', 'norms', 'memory'])
    assert.deepEqual(r.coreIds, [228, 52])
    assert.equal(JSON.stringify(r).includes(out), false)
    const rows = readShadow(root)
    assert.equal(rows.length, 1)
    assert.equal(rows[0].sid, 's1')
    const s = shadowSummary(root)
    assert.equal(s.count, 1)
    assert.equal(s.chars.max, out.length)
    assert.ok(s.note.includes('不写 live'))
    assert.match(shadowPath(root).replace(/\\/g, '/'), /ops\/shadow-inject\.jsonl$/)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('shadow summary handles empty and percentiles', () => {
  const root = temp()
  try {
    const s0 = shadowSummary(root)
    assert.equal(s0.count, 0)
    for (const n of [10, 20, 30, 40, 50]) recordInjectShadow({ root, out: 'x'.repeat(n) })
    const s = shadowSummary(root)
    assert.equal(s.count, 5)
    assert.equal(s.chars.min, 10)
    assert.equal(s.chars.max, 50)
    assert.ok(s.chars.p50 >= 20 && s.chars.p50 <= 40)
  } finally { rmSync(root, { recursive: true, force: true }) }
})
