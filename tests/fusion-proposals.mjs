import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  createProposal, approveProposal, rejectProposal, expireProposals, listProposals, PROPOSAL_TTL_MS,
} from '../lib/fusion-proposals.js'
import { ensureLayout, layout, readJson, readJsonl, writeJsonAtomic } from '../lib/fusion-root.js'

const temp = () => mkdtempSync(join(tmpdir(), 'fusion-prop-'))
function seed(root) {
  const l = ensureLayout(root)
  writeJsonAtomic(join(l.identity, 'identity.json'), { version: 3, name: '阿甲', relationship: '老板', boundaries: [], goals: ['g1'], projects: [], updatedAt: '2026-12-01T00:00:00Z', updatedBy: 'user' })
}
const basis = [{ cardId: 228, rawRef: { file: '2026-12-27.jsonl', line: 10 } }]

test('create: requires basis/diff; rejects non-core field; max 1 per turn', () => {
  const root = temp()
  try {
    seed(root)
    assert.equal(createProposal(root, { diff: { name: '阿乙' }, basis: [] }).ok, false)
    assert.equal(createProposal(root, { diff: {}, basis }).ok, false)
    // 2026-12-28 全修：tone.style 可走人工批提案；tone 里其它字段仍拒绝
    assert.equal(createProposal(root, { diff: { tone: { style: 'x' } }, basis }).ok, true)
    assert.equal(createProposal(root, { diff: { tone: { bannedWords: ['x'] } }, basis }).ok, false)
    assert.equal(createProposal(root, { target: 'goals', diff: { name: 'x' }, basis }).ok, false)
    const a = createProposal(root, { diff: { goals: ['g1', 'g2'] }, basis, turnId: 't1' })
    assert.equal(a.ok, true)
    assert.equal(a.proposal.status, 'pending')
    const b = createProposal(root, { diff: { goals: ['g1', 'g3'] }, basis, turnId: 't1' })
    assert.equal(b.ok, false)
    assert.match(b.errors.join(';'), /max per turn/)
    assert.equal(listProposals(root).length, 2) // goals 提案 + 上面的 tone.style 合法提案
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('approve: only user; writes identity version+1 + history; no auto effect before approval', () => {
  const root = temp()
  try {
    seed(root)
    const p = createProposal(root, { diff: { boundaries: ['不劝烟酒'], goals: ['g1', 'g2'] }, basis }).proposal
    assert.equal(readJson(join(layout(root).identity, 'identity.json')).version, 3)
    assert.equal(approveProposal(root, p.id, { approvedBy: 'model' }).ok, false)
    assert.equal(readJson(join(layout(root).identity, 'identity.json')).version, 3)
    const r = approveProposal(root, p.id, { approvedBy: 'user' })
    assert.equal(r.ok, true)
    assert.equal(r.version, 4)
    const id = readJson(join(layout(root).identity, 'identity.json'))
    assert.deepEqual(id.boundaries, ['不劝烟酒'])
    assert.equal(id.updatedBy, 'approved-proposal')
    assert.equal(id.proposalId, p.id)
    const rows = readJsonl(join(layout(root).identity, 'identity.jsonl'))
    assert.equal(rows.length, 1)
    assert.equal(rows[0].version, 4)
    assert.equal(rows[0].by, 'approved-proposal')
    assert.deepEqual(rows[0].basis, basis)
    assert.equal(listProposals(root, { status: 'approved' }).length, 1)
    // 二次批准失败
    assert.equal(approveProposal(root, p.id, { approvedBy: 'user' }).ok, false)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('reject and expire: only user rejects; expired cannot approve', () => {
  const root = temp()
  try {
    seed(root)
    const p = createProposal(root, { diff: { name: '阿乙' }, basis }).proposal
    assert.equal(rejectProposal(root, p.id, { by: 'model' }).ok, false)
    const r = rejectProposal(root, p.id, { by: 'user', reason: '证据不够' })
    assert.equal(r.ok, true)
    assert.equal(approveProposal(root, p.id, { approvedBy: 'user' }).ok, false)

    const old = createProposal(root, { diff: { name: '阿丙' }, basis, at: new Date('2026-12-01T00:00:00Z') }).proposal
    const exp = expireProposals(root, Date.parse('2026-12-10T00:00:00Z'))
    assert.ok(exp.changed >= 1)
    assert.equal(listProposals(root).find((x) => x.id === old.id).status, 'expired')
    assert.equal(approveProposal(root, old.id, { approvedBy: 'user', at: new Date('2026-12-10T00:00:00Z') }).ok, false)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('TTL is 7 days', () => assert.equal(PROPOSAL_TTL_MS, 7 * 24 * 3600 * 1000))
