import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  MAX_TURN_BYTES, MAX_PREVIEW, newTurnId, upsertTurn, closeTurn, readTurns, latestTurn,
  abandonStaleOpen, turnFileFor, validateTurn,
} from '../lib/fusion-turn.js'

const temp = () => mkdtempSync(join(tmpdir(), 'fusion-turn-'))
const base = (over = {}) => ({
  turnId: newTurnId(new Date('2026-12-27T14:45:00Z')),
  state: 'open',
  startedAt: '2026-12-27T14:45:00.000Z',
  prevTurnId: null,
  rawRef: { file: '2026-12-27.jsonl', line: 123 },
  qChars: 42,
  identity: { version: 9, selfId: 's215', personaHash: 'abc', selfHash: 'def' },
  norms: { rules: 10, pins: 5, boundary: 0, version: 'v1' },
  conservation: { refs: [], verdicts: [] },
  retrieval: { hitIds: [228, 52], why: { 228: ['他说', '说他', '他会'] }, ap: 'direct', chars: 211 },
  inject: { chars: 2279, layers: ['identity', 'norms', 'memory'], buildMs: 123, truncated: false },
  model: { via: 'host', name: 'default' },
  reply: { rawRef: { file: '2026-12-27.jsonl', line: 124 }, chars: 320, hash: 'h' },
  writes: [{ kind: 'proposal', id: 'p1', ok: true, receipt: 'r1' }],
  ...over,
})

test('open→close: same turnId replaces line; one line per turn; latest closed', () => {
  const root = temp()
  try {
    const t = base()
    const a = upsertTurn(root, t)
    assert.equal(a.ok, true)
    assert.equal(a.replaced, false)
    const closed = closeTurn(root, t.turnId, { closedAt: '2026-12-27T14:46:00.000Z', missing: ['conservation.runtime'] })
    assert.equal(closed.ok, true)
    const rows = readTurns(root)
    assert.equal(rows.length, 1)
    assert.equal(rows[0].state, 'closed')
    assert.equal(rows[0].missing.includes('conservation.runtime'), true)
    const latest = latestTurn(root, { closedOnly: true })
    assert.equal(latest.turnId, t.turnId)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('rejects full-text keys (q/query/text/answer/prompt) and missing reply.rawRef on close', () => {
  const root = temp()
  try {
    const bad = validateTurn(base({ q: '整句原话不该落盘' }))
    assert.equal(bad.ok, false)
    assert.match(bad.errors.join(';'), /forbidden full-text key: q/)
    const bad2 = validateTurn(base({ inject: { text: '完整注入全文' } }))
    assert.equal(bad2.ok, false)
    const badClose = validateTurn(base({ state: 'closed', closedAt: '2026-12-27T14:46:00Z', reply: {} }), { closing: true })
    assert.equal(badClose.ok, false)
    assert.match(badClose.errors.join(';'), /reply\.rawRef/)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('preview clipped ≤80; oversize turn strips preview, then hard-fails >2048', () => {
  const root = temp()
  try {
    const longPreview = 'x'.repeat(200)
    const t = base({ retrieval: { ...base().retrieval, preview: longPreview } })
    const v = validateTurn(t)
    assert.equal(v.ok, true)
    assert.equal(v.turn.retrieval.preview.length, MAX_PREVIEW)

    const big = base({ writes: Array.from({ length: 40 }, (_, i) => ({ kind: 'evidence', id: 'x' + i, ok: true, receipt: 'r'.repeat(40) })) })
    const vr = upsertTurn(root, big)
    assert.equal(vr.ok, false)
    assert.match(vr.errors.join(';'), /turn too large/)
    assert.ok(vr.bytes > MAX_TURN_BYTES)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('abandon stale open turns; fresh open untouched; abandoned has no reply guess', () => {
  const root = temp()
  try {
    const old = base({ turnId: 't-old', startedAt: '2026-12-27T14:00:00.000Z' })
    const fresh = base({ turnId: 't-fresh', startedAt: '2026-12-27T14:44:00.000Z' })
    upsertTurn(root, old)
    upsertTurn(root, fresh)
    const r = abandonStaleOpen(root, { now: Date.parse('2026-12-27T14:45:00.000Z'), ttlMs: 120_000 })
    assert.equal(r.changed, 1)
    const rows = readTurns(root)
    const o = rows.find((x) => x.turnId === 't-old')
    const f = rows.find((x) => x.turnId === 't-fresh')
    assert.equal(o.state, 'abandoned')
    assert.ok(o.missing.includes('reply'))
    assert.equal(o.reply?.rawRef?.line, 124) // 不猜：原字段未动，但 state=abandoned
    assert.equal(f.state, 'open')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('turn file is per local day', () => {
  const root = temp()
  try {
    const f = turnFileFor(root, new Date('2026-12-27T14:45:00Z'))
    assert.match(f.replace(/\\/g, '/'), /ops\/turns\/\d{4}-\d{2}-\d{2}\.jsonl$/)
  } finally { rmSync(root, { recursive: true, force: true }) }
})
