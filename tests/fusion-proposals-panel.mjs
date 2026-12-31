import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ensureLayout, layout, writeJsonAtomic, readJson } from '../lib/fusion-root.js'
import { panelProposals, panelCreateProposal, panelApproveProposal, panelRejectProposal, panelConservation } from '../lib/fusion-panel.js'

const temp = () => mkdtempSync(join(tmpdir(), 'fusion-proppanel-'))
function seed(root) {
  const l = ensureLayout(root)
  writeJsonAtomic(join(l.identity, 'identity.json'), { version: 3, name: '阿甲', relationship: '老板', boundaries: [], goals: ['g1'], updatedAt: '2026-12-01T00:00:00Z', updatedBy: 'user' })
  writeJsonAtomic(join(l.identity, 'persona.json'), { text: '人格' })
  writeFileSync(join(l.identity, 'self.jsonl'), JSON.stringify({ id: 's1', text: '自述', selfAt: '2026-12-27T00:00:00Z' }) + '\n')
  writeFileSync(join(l.identity, 'narrative.jsonl'), '')
  writeJsonAtomic(join(l.evidence, 'data.json'), { points: [{ id: 1, title: '证据', text: '证据正文' }], edges: [] })
  // 2026-12-28：basis 校验要求 rawRef 文件+行真实存在（对齐 C 三守恒 basis 可解析）。
  writeFileSync(join(l.raw, '2026-12-27.jsonl'), JSON.stringify({ at: 1, who: 'user', text: '证据原话' }) + '\n')
}
const basis = [{ cardId: 1, rawRef: { file: '2026-12-27.jsonl', line: 1 } }]

test('panel proposals: create → pending → approve (user) → identity v4 + ledger; reject path; model cannot approve', () => {
  const root = temp()
  try {
    seed(root)
    const c = panelCreateProposal(root, { target: 'identity', diff: { boundaries: ['不劝烟酒'] }, basis, turnId: 't1' })
    assert.equal(c.ok, true)
    let list = panelProposals(root)
    assert.equal(list.pending.length, 1)
    assert.equal(list.pending[0].id, c.proposal.id)
    // 模型/非本人不能批
    const bad = panelApproveProposal(root, c.proposal.id, { approvedBy: 'model' })
    assert.equal(bad.ok, false)
    assert.equal(readJson(join(layout(root).identity, 'identity.json')).version, 3)
    const ok = panelApproveProposal(root, c.proposal.id, { approvedBy: 'user', note: '本人补边界' })
    assert.equal(ok.ok, true)
    assert.equal(ok.version, 4)
    const id = readJson(join(layout(root).identity, 'identity.json'))
    assert.deepEqual(id.boundaries, ['不劝烟酒'])
    assert.equal(id.updatedBy, 'approved-proposal')
    list = panelProposals(root)
    assert.equal(list.pending.length, 0)
    assert.equal(list.recent.some((r) => r.id === c.proposal.id && r.status === 'approved'), true)
    const cons = panelConservation(root)
    assert.equal(cons.runtime, 'ledger_only')
    assert.ok(cons.recent.some((r) => r.code === 'identity-proposal-approved'))

    const c2 = panelCreateProposal(root, { target: 'identity', diff: { name: '阿乙' }, basis }).proposal
    const rej = panelRejectProposal(root, c2.id, { by: 'user', reason: '证据不够' })
    assert.equal(rej.ok, true)
    assert.equal(panelProposals(root).pending.length, 0)
    assert.equal(readJson(join(layout(root).identity, 'identity.json')).name, '阿甲')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('panel proposals: create requires basis; one per turn', () => {
  const root = temp()
  try {
    seed(root)
    assert.equal(panelCreateProposal(root, { diff: { goals: ['g2'] }, basis: [] }).ok, false)
    assert.equal(panelCreateProposal(root, { diff: { goals: ['g2'] }, basis, turnId: 't1' }).ok, true)
    assert.equal(panelCreateProposal(root, { diff: { goals: ['g3'] }, basis, turnId: 't1' }).ok, false)
  } finally { rmSync(root, { recursive: true, force: true }) }
})
