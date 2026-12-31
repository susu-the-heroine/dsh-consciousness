import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ensureLayout, layout, writeJsonAtomic } from '../lib/fusion-root.js'
import { readTurns } from '../lib/fusion-turn.js'
import { readConservationLedger } from '../lib/fusion-conservation.js'
import { recordTurnOpen } from '../lib/fusion-runtime.js'
import { preWriteCheck, recordMemoryWrite, guardIdentityWrite } from '../lib/fusion-writegate.js'

function seed(root) {
  const l = ensureLayout(root)
  writeJsonAtomic(join(l.identity, 'identity.json'), { version: 1, name: '测试鱼', relationship: '', boundaries: [], goals: [] })
  writeJsonAtomic(join(l.identity, 'persona.json'), { text: '' })
  writeFileSync(join(l.identity, 'self.jsonl'), '')
  writeFileSync(join(l.identity, 'narrative.jsonl'), '')
  writeJsonAtomic(join(l.evidence, 'data.json'), { points: [], edges: [] })
}

test('writegate: shadow 记台账不拦；enforce 拦自动规矩；回执挂到 open turn.writes', () => {
  const root = mkdtempSync(join(tmpdir(), 'fusion-wg-'))
  try {
    seed(root)
    const tid = recordTurnOpen({ root, sid: 's', query: '记一条', out: '', mode: 'shadow' })
    assert.ok(tid)
    const env = { C2_KERNEL: 'shadow', CONSERVATION_MODE: 'shadow' }
    assert.equal(preWriteCheck({ args: { title: '普通' }, env, root }).ok, true)
    const warn = preWriteCheck({ args: { rule: true }, env, root })
    assert.equal(warn.ok, true)
    assert.equal(warn.wouldBlock, true)
    assert.equal(warn.verdict, 'warn')
    const enf = preWriteCheck({ args: { rule: true }, env: { C2_KERNEL: 'on', CONSERVATION_MODE: 'enforce' }, root })
    assert.equal(enf.ok, false)
    assert.equal(enf.code, 'setting-auto-write')
    const r = recordMemoryWrite({ root, cardId: 123, kind: 'fact', receipt: '#123', title: '测试标题', env })
    assert.equal(r.turnId, tid)
    assert.equal(r.writes, true)
    const t = readTurns(root)[0]
    assert.equal(t.writes.length, 1)
    assert.equal(t.writes[0].id, 123)
    assert.equal(t.writes[0].receipt, '#123')
    const led = readConservationLedger(root)
    assert.ok(led.some((x) => x.code === 'memory-add'))
    assert.ok(led.some((x) => x.code === 'setting-auto-write' && x.verdict === 'warn'))
    assert.equal(JSON.stringify(t).includes('测试标题'), false)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('writegate: off 不生效；身份核心字段模型改不了、人/人批可改', () => {
  const root = mkdtempSync(join(tmpdir(), 'fusion-wg2-'))
  try {
    seed(root)
    assert.equal(preWriteCheck({ args: { rule: true }, env: { C2_KERNEL: 'off' }, root }).skipped, true)
    assert.equal(recordMemoryWrite({ root, cardId: 1, env: { C2_KERNEL: 'off' } }), null)
    const before = { name: '甲', relationship: '老板', boundaries: [], goals: ['g1'] }
    assert.equal(guardIdentityWrite({ before, after: { ...before, name: '乙' }, actor: 'model' }).ok, false)
    assert.equal(guardIdentityWrite({ before, after: { ...before, name: '乙' }, actor: 'user' }).ok, true)
    assert.equal(guardIdentityWrite({ before, after: { ...before, name: '乙' }, actor: 'model', approvedByUser: true }).ok, true)
    assert.equal(guardIdentityWrite({ before, after: { ...before }, actor: 'model' }).ok, true)
  } finally { rmSync(root, { recursive: true, force: true }) }
})
