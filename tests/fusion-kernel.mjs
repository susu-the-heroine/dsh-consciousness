import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createFusionKernel, kernelMode, conservationMode } from '../lib/fusion-kernel.js'
import { ensureLayout, layout, writeJsonAtomic, acquireWriteLock, releaseWriteLock } from '../lib/fusion-root.js'

const temp = () => mkdtempSync(join(tmpdir(), 'fusion-kernel-'))
function seed(root) {
  const l = ensureLayout(root)
  writeJsonAtomic(join(l.identity, 'identity.json'), { version: 3, name: '阿甲', relationship: '老板', tone: { style: '短、硬', address: '你' }, boundaries: ['不劝烟酒'], goals: ['g1'], updatedAt: '2026-12-01T00:00:00Z', updatedBy: 'user' })
  writeJsonAtomic(join(l.identity, 'persona.json'), { text: '人格档', updatedAt: '2026-12-01T00:00:00Z' })
  writeJsonAtomic(join(l.identity, 'identity.jsonl'), { version: 1 })
  writeFileSync(join(l.identity, 'self.jsonl'), JSON.stringify({ id: 's1', text: '现行自述', selfAt: '2026-12-02T00:00:00Z' }) + '\n')
}

test('mode flags: default on/enforce (2026-12-28 全修); explicit off/shadow still works; invalid falls back to on', () => {
  assert.equal(kernelMode({}), 'on')
  assert.equal(kernelMode({ C2_KERNEL: 'on' }), 'on')
  assert.equal(kernelMode({ C2_KERNEL: 'off' }), 'off')
  assert.equal(kernelMode({ C2_KERNEL: 'shadow' }), 'shadow')
  assert.equal(kernelMode({ C2_KERNEL: 'weird' }), 'on')
  assert.equal(conservationMode({}), 'enforce')
  assert.equal(conservationMode({ C2_KERNEL: 'shadow' }), 'shadow')
  assert.equal(conservationMode({ C2_KERNEL: 'off' }), 'shadow')
  assert.equal(conservationMode({ CONSERVATION_MODE: 'enforce' }), 'enforce')
  assert.equal(conservationMode({ CONSERVATION_MODE: 'shadow' }), 'shadow')
  assert.equal(conservationMode({ CONSERVATION_MODE: 'x' }), 'enforce')
})

test('kernel status: no daemon/provider/key; identity read; lock free', () => {
  const root = temp()
  try {
    seed(root)
    const k = createFusionKernel({ root, env: { C2_KERNEL: 'shadow' } })
    const s = k.status()
    assert.equal(s.flags.daemon, false)
    assert.equal(s.flags.provider, false)
    assert.equal(s.flags.keyRequired, false)
    assert.equal(s.flags.hostModel, true)
    assert.equal(s.identity.name, '阿甲')
    assert.equal(s.identity.version, 3)
    assert.equal(s.identity.self, 1)
    assert.equal(s.identity.activeSelf, 's1')
    assert.equal(s.mode, 'shadow')
    assert.equal(s.conservationMode, 'shadow')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('turn loop: start→compose→finish; ledger records verdicts; missing honest', () => {
  const root = temp()
  try {
    seed(root)
    const k = createFusionKernel({ root, env: { C2_KERNEL: 'on' } })
    const t = k.startTurn({ rawRef: { file: '2026-12-27.jsonl', line: 9 }, qChars: 12 })
    assert.equal(t.ok, true)
    const c = k.composeInject({ norms: '规矩：不劝烟酒。', memory: '#228 他说他会一直陪着我。' })
    assert.equal(c.layers.length, 3)
    assert.ok(c.chars > 0)
    assert.equal(c.identityVersion, 3)
    const f = k.finishTurn(t.turnId, {
      closedAt: '2026-12-27T14:50:00.000Z',
      reply: { rawRef: { file: '2026-12-27.jsonl', line: 10 }, chars: 30, hash: 'h' },
      inject: { chars: c.chars, layers: c.layers, buildMs: 12, truncated: c.truncated },
      conservation: { refs: [], verdicts: [{ kind: 'id', tier: 'gate', verdict: 'ok', code: 'identity-unchanged' }] },
      writes: [], degraded: [], missing: ['conservation.runtime'],
    })
    assert.equal(f.ok, true)
    const latest = k.latestTurn({ closedOnly: true })
    assert.equal(latest.turnId, t.turnId)
    assert.equal(latest.state, 'closed')
    assert.deepEqual(latest.missing, ['conservation.runtime'])
    const led = k.ledger()
    assert.equal(led.total, 1)
    assert.equal(led.kinds.id.n, 1)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('readonly when another holder holds write lock', () => {
  const root = temp()
  try {
    seed(root)
    const other = acquireWriteLock(root, { pid: process.ppid, clientId: 'other' })
    assert.equal(other.ok, true)
    const k = createFusionKernel({ root })
    const t = k.startTurn({ rawRef: { file: 'x', line: 1 }, qChars: 1 })
    assert.equal(t.ok, false)
    assert.equal(t.error, 'readonly')
    releaseWriteLock(root, { pid: process.ppid })
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('proposal + gate via kernel: model blocked, user proposal approved', () => {
  const root = temp()
  try {
    seed(root)
    const k = createFusionKernel({ root, env: { C2_KERNEL: 'on' } })
    const p = k.propose({ diff: { goals: ['g1', 'g2'] }, basis: [{ cardId: 1, rawRef: { file: 'x', line: 1 } }], turnId: 't1' })
    assert.equal(p.ok, true)
    assert.equal(k.propose({ diff: { goals: ['g1', 'g3'] }, basis: [{ cardId: 1 }], turnId: 't1' }).ok, false)
    const badGate = k.gate({ op: 'identity-update', actor: 'model', before: { identity: { name: '阿甲', goals: ['g1'] } }, after: { identity: { name: '阿乙', goals: ['g1'] } } })
    assert.equal(badGate.verdict, 'block')
    const a = k.approveProposal(p.proposal.id, { approvedBy: 'user' })
    assert.equal(a.ok, true)
    assert.equal(a.version, 4)
    assert.deepEqual(k.identity().identity.goals, ['g1', 'g2'])
    assert.equal(k.ledger().kinds.id.block >= 1, true)
  } finally { rmSync(root, { recursive: true, force: true }) }
})
