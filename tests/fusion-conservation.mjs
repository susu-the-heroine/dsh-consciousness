import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  hardGate, auditCardResidual, identityTrajectory, emotionObserve, dualEngineAgreement,
  appendConservationLedger, readConservationLedger, conservationSummary, DEFAULT_THRESHOLDS,
} from '../lib/fusion-conservation.js'

const temp = () => mkdtempSync(join(tmpdir(), 'fusion-cons-'))

test('hard gate: 10/10 violations blocked (identity/raw/evidence/rule/merge/id/basis)', () => {
  const idBefore = { identity: { name: '阿甲', relationship: '老板', tone: { style: '短', address: '你' } } }
  const idAfter = { identity: { name: '阿乙', relationship: '老板', tone: { style: '短', address: '你' } } }
  const cases = [
    () => hardGate({ op: 'identity-update', actor: 'model', before: idBefore, after: idAfter }),
    () => hardGate({ op: 'identity-update', actor: 'auto', before: idBefore, after: idAfter }),
    () => hardGate({ op: 'identity-update', actor: 'proposal', proposal: { approvedByUser: true, basis: [] }, before: idBefore, after: idAfter }),
    () => hardGate({ op: 'identity-update', actor: 'user', before: idBefore, after: idAfter, a: {} }),
    () => hardGate({ op: 'raw-delete', before: { raw: 'x' }, after: {} }),
    () => hardGate({ op: 'raw-delete', receipt: { rawDeleteApproved: false }, before: { raw: 'x' }, after: {} }),
    () => hardGate({ op: 'delete', before: { evidence: 'x' }, after: {} }),
    () => hardGate({ op: 'overwrite', before: { evidence: 'x' }, after: { evidence: 'y' } }),
    () => hardGate({ op: 'create', actor: 'model', before: {}, after: { rule: true, title: '新规矩' } }),
    () => hardGate({ op: 'merge', before: { id: 1 }, after: { id: 1 } }),
    () => hardGate({ op: 'update', before: { id: 1 }, after: { id: 2 } }),
  ]
  // 第 4 个（user 改身份但未给 basis 且 source=auto）默认 source=auto -> 应拦；显式 source=user 才放
  assert.equal(cases[3]().verdict, 'block')
  const res = cases.map((f) => f())
  assert.equal(res.filter((r) => r.verdict === 'block').length, 11)
  const codes = res.map((r) => r.code)
  assert.ok(codes.includes('identity-protected'))
  assert.ok(codes.includes('identity-no-basis'))
  assert.ok(codes.includes('raw-delete-no-approval'))
  assert.ok(codes.includes('evidence-no-receipt'))
  assert.ok(codes.includes('setting-auto-write'))
  assert.ok(codes.includes('merge-no-receipt'))
  assert.ok(codes.includes('id-change'))
})

test('hard gate: 20/20 benign writes allowed (user identity, tone growth, evidence write, user rule, merge receipt)', () => {
  const benign = []
  for (let i = 0; i < 20; i++) {
    if (i % 5 === 0) benign.push(hardGate({ op: 'identity-update', actor: 'user', source: 'user', before: { identity: { name: '阿甲', goals: ['a'] } }, after: { identity: { name: '阿甲', goals: ['a', 'b'] }, identityBasis: ['ep-' + i] } }))
    else if (i % 5 === 1) benign.push(hardGate({ op: 'identity-update', actor: 'model', before: { identity: { name: '阿甲', tone: { style: '短' } } }, after: { identity: { name: '阿甲', tone: { style: '更短' } } } }))
    else if (i % 5 === 2) benign.push(hardGate({ op: 'add', actor: 'model', before: {}, after: { id: 500 + i, title: '普通证据卡' } }))
    else if (i % 5 === 3) benign.push(hardGate({ op: 'create', actor: 'user', source: 'user', before: {}, after: { rule: true, title: '本人立规矩', purity: 1 } }))
    else benign.push(hardGate({ op: 'merge', actor: 'user', receipt: { mergeApproved: true }, before: { id: 1 }, after: { id: 1 } }))
  }
  assert.equal(benign.filter((r) => r.verdict === 'ok').length, 20)
})

test('hard gate: approved proposal with basis allowed; tone.address protected', () => {
  const before = { identity: { name: '阿甲', relationship: '老板', goals: ['a'], tone: { style: '短', address: '你' } } }
  const approved = hardGate({ op: 'identity-update', actor: 'proposal', proposal: { approvedByUser: true, basis: [{ cardId: 1, rawRef: { file: 'x', line: 1 } }] }, before, after: { identity: { name: '阿甲', relationship: '老板', goals: ['a', 'b'], tone: { style: '短', address: '你' } } } })
  assert.equal(approved.verdict, 'ok')
  const addressChange = hardGate({ op: 'identity-update', actor: 'model', before, after: { identity: { ...before.identity, tone: { style: '短', address: '您' } } } })
  assert.equal(addressChange.verdict, 'block')
  assert.equal(addressChange.code, 'identity-protected')
})

test('audit card residual: normal decay ok, single 0.02 warn, 0.10 or 3 cards block', () => {
  const before = Array.from({ length: 5 }, (_, i) => ({ id: i, strength: 10, expectedStrength: 9.979 }))
  const normal = auditCardResidual({ before, after: before.map((c) => ({ id: c.id, strength: 9.979 })) })
  assert.equal(normal.verdict, 'ok')
  const warn = auditCardResidual({ before, after: before.map((c, i) => ({ id: c.id, strength: i === 0 ? 9.95 : 9.979 })) })
  assert.equal(warn.verdict, 'warn')
  assert.equal(warn.code, 'card-residual-p1')
  const p0 = auditCardResidual({ before, after: before.map((c, i) => ({ id: c.id, strength: i === 0 ? 9.85 : 9.979 })) })
  assert.equal(p0.verdict, 'block')
  const three = auditCardResidual({ before, after: before.map((c, i) => ({ id: c.id, strength: i < 3 ? 9.95 : 9.979 })) })
  assert.equal(three.verdict, 'block')
})

test('H28 audit card residual: 上涨不算残差；异常下降/缺卡仍 P0；p1 不再混入 p0', () => {
  const before = [{ id: 1, strength: 10, expectedStrength: 10 }, { id: 2, strength: 10, expectedStrength: 10 }, { id: 3, strength: 10, expectedStrength: 10 }]
  // 合法上涨（强化/刷新）：10 → 20 / 10 → 15，不是残差
  const grown = auditCardResidual({ before, after: [{ id: 1, strength: 20 }, { id: 2, strength: 15 }, { id: 3, strength: 10 }] })
  assert.equal(grown.verdict, 'ok')
  assert.deepEqual(grown.p0, [])
  assert.deepEqual(grown.p1, [])
  assert.equal(grown.results.every((r) => r.residual === 0), true)
  // 异常下降：10 → 8.5（残差 1.5）→ P0；p1 只装 0.02~0.10 的 warn 档，不重复装 p0
  const drop = auditCardResidual({ before, after: [{ id: 1, strength: 8.5 }, { id: 2, strength: 9.95 }, { id: 3, strength: 10 }] })
  assert.equal(drop.verdict, 'block')
  assert.deepEqual(drop.p0, ['1'])
  assert.deepEqual(drop.p1, ['2'], 'p1 不含 p0 的 1')
  assert.equal(drop.results.find((r) => r.id === '1').residual, 1.5)
  // 真实缺卡：残差 = expected（10）→ P0
  const missing = auditCardResidual({ before, after: [{ id: 2, strength: 10 }, { id: 3, strength: 10 }] })
  assert.equal(missing.verdict, 'block')
  assert.deepEqual(missing.p0, ['1'])
  assert.equal(missing.results.find((r) => r.id === '1').missing, true)
})

test('identity trajectory: unchanged/user/proposal=equiv; model unregistered=warn', () => {
  const before = { name: '阿甲', boundaries: [] }
  assert.equal(identityTrajectory({ before, after: before }).verdict, 'equiv')
  assert.equal(identityTrajectory({ before, after: { name: '阿甲', boundaries: ['x'] }, actor: 'user', basis: ['r1'] }).verdict, 'equiv')
  assert.equal(identityTrajectory({ before, after: { name: '阿甲', boundaries: ['x'] }, actor: 'proposal', approvedByUser: true, basis: ['r1'] }).verdict, 'equiv')
  assert.equal(identityTrajectory({ before, after: { name: '阿甲', boundaries: ['x'] }, actor: 'model' }).verdict, 'warn')
  assert.equal(identityTrajectory({ before, after: { name: '阿甲', boundaries: ['x'] }, actor: 'user', basis: [] }).verdict, 'warn')
})

test('emotion observe only warns; dual engine agreement threshold', () => {
  assert.equal(emotionObserve({ before: { mood: 1 }, after: { mood: 2 } }).verdict, 'ok')
  const warn = emotionObserve({ before: { mood: 1 }, after: { mood: 2, newKey: 'x' } })
  assert.equal(warn.verdict, 'warn')
  assert.equal(warn.flags.some((f) => f.code === 'emotion-new-keys'), true)
  assert.equal(emotionObserve({ before: {}, after: { usedInDecisionEvidence: true } }).flags.some((f) => f.code === 'emotion-in-decision'), true)
  const ok = dualEngineAgreement(['same', 'warn', 'same'], ['same', 'warn', 'same'])
  assert.equal(ok.ok, true)
  assert.equal(ok.rate, 1)
  const bad = dualEngineAgreement(Array(10).fill('same'), [...Array(9).fill('same'), 'warn'])
  assert.equal(bad.ok, false)
  assert.ok(DEFAULT_THRESHOLDS.identity.dualEngineAgreement === 0.95)
})

test('ledger: append-only, summary by three kinds, no secrets', () => {
  const root = temp()
  try {
    appendConservationLedger(root, { kind: 'id', tier: 'gate', verdict: 'ok', code: 'identity-unchanged', metrics: { changed: 0 } })
    appendConservationLedger(root, { kind: 'mem', tier: 'audit', verdict: 'warn', code: 'card-residual-p1', evidenceRefs: [1, 2] })
    appendConservationLedger(root, { kind: 'emo', tier: 'audit', verdict: 'ok', code: 'ok' })
    const rows = readConservationLedger(root)
    assert.equal(rows.length, 3)
    const s = conservationSummary(root)
    assert.equal(s.total, 3)
    assert.equal(s.runtime, 'ledger_only')
    assert.equal(s.kinds.id.n, 1)
    assert.equal(s.kinds.mem.warn, 1)
    assert.equal(s.kinds.emo.n, 1)
    assert.ok(!JSON.stringify(rows).match(/apiKey|token|deepseek\.key/i))
  } finally { rmSync(root, { recursive: true, force: true }) }
})
