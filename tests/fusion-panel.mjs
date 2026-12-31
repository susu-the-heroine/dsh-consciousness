import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ensureLayout, layout, writeJsonAtomic } from '../lib/fusion-root.js'
import { appendConservationLedger } from '../lib/fusion-conservation.js'
import { upsertTurn, closeTurn } from '../lib/fusion-turn.js'
import {
  panelState, panelCard, panelCards, panelEpisodes, panelRawExcerpt, panelIdentity, panelAutobiography, panelConservation, panelTurn, buildAutobiography, evidenceCounts,
} from '../lib/fusion-panel.js'

const temp = () => mkdtempSync(join(tmpdir(), 'fusion-panel-'))
function seed(root) {
  const l = ensureLayout(root)
  const pts = [
    { id: 1, title: '卡1', text: '正文1', strength: 9.8, evidenceRef: { file: '2026-12-27.jsonl', line: 1 }, rule: true, recallCount: 3 },
    { id: 2, title: '卡2', text: '正文2', strength: 8.1, auto: true, needsReview: true, supersededBy: 3 },
    { id: 3, title: '卡3', text: '正文3', kind: 'promise', promiseWhat: '一起做', promiseStatus: 'open' },
    { id: 4, title: '旧卡', text: '正文4', dead: true },
  ]
  writeJsonAtomic(join(l.evidence, 'data.json'), { points: pts, edges: [{ from: 1, to: 2 }, { from: 2, to: 3 }], meta: { secret: '不应出现在状态接口' } })
  writeJsonAtomic(join(l.identity, 'identity.json'), { version: 4, name: '阿甲', relationship: '', address: '真名字太严肃了', tone: { style: '短', address: '真名字太严肃了' }, boundaries: [], goals: ['g1'], updatedAt: '2026-12-27T00:00:00Z' })
  writeJsonAtomic(join(l.identity, 'persona.json'), { text: '人格档……被提醒“谈妥了' })
  writeJsonAtomic(join(l.state, 'pins.json'), { pins: [1, 2, 3, 4, 5] })
  writeFileSync(join(l.identity, 'identity.jsonl'), JSON.stringify({ version: 1, at: '2026-12-01T00:00:00Z', basis: [1], diff: { name: '阿甲' } }) + '\n')
  writeFileSync(join(l.identity, 'self.jsonl'), JSON.stringify({ id: 's1', text: '现行自述', selfAt: '2026-12-02T00:00:00Z' }) + '\n')
  writeFileSync(join(l.identity, 'narrative.jsonl'), [JSON.stringify({ at: '2026-12-02T00:00:00Z', text: '叙事一' }), JSON.stringify({ at: '2026-12-03T00:00:00Z', text: '叙事二' })].join('\n') + '\n')
  writeFileSync(join(l.identity, 'episodes.jsonl'), JSON.stringify({ epId: 'e1', role: 'user', rawRef: { file: 'x', line: 1 } }) + '\n')
  writeFileSync(join(l.raw, '2026-12-27.jsonl'), [
    JSON.stringify({ at: '2026-12-27T14:45:00Z', who: 'user', text: '原话第一行：这是用户说的话。', hash: 'h1' }),
    JSON.stringify({ at: '2026-12-27T14:45:02Z', who: 'me', text: '原话第二行：这是识胎回的话。', hash: 'h2' }),
  ].join('\n') + '\n')
}

test('panel state: real counts, asOf, dirty flags, runtime not_connected; no hardcoded values/secret raw', () => {
  const root = temp()
  try {
    seed(root)
    const s = panelState(root, { now: new Date('2026-12-27T15:00:00Z') })
    assert.equal(s.asOf, '2026-12-27T15:00:00.000Z')
    assert.equal(s.counts.total, 4)
    assert.equal(s.counts.alive, 3)
    assert.equal(s.counts.edges, 2)
    assert.equal(s.counts.rules, 1)
    assert.equal(s.counts.promises, 1)
    assert.equal(s.counts.promisesOpen, 1)
    assert.equal(s.counts.pins, 5)
    assert.equal(s.counts.needsReview, 1)
    assert.equal(s.counts.superseded, 1)
    assert.equal(s.counts.evidenceBound, 1)
    assert.equal(s.counts.auto, 1)
    assert.equal(s.dirty.addressWrong, true)
    assert.equal(s.dirty.relationshipEmpty, true)
    assert.equal(s.dirty.boundariesEmpty, true)
    assert.equal(s.dirty.personaTruncated, true)
    assert.equal(s.conservation.runtime, 'not_connected')
    assert.equal(s.identity.version, 4)
    assert.equal(s.turn, null)
    assert.ok(!JSON.stringify(s).includes('不应出现在状态接口'))
    assert.ok(!JSON.stringify(s).includes('正文1'))
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('autobiography: nonzero from real self+narrative; labels; pagination', () => {
  const root = temp()
  try {
    seed(root)
    const a = buildAutobiography(root)
    assert.equal(a.label, '自动拼接版')
    assert.equal(a.manualLabel, '人工精选版：未写')
    assert.ok(a.chars > 0)
    assert.ok(a.text.includes('现行自述'))
    assert.ok(a.text.includes('叙事一'))
    const p1 = panelAutobiography(root, { offset: 0, limit: 10 })
    const p2 = panelAutobiography(root, { offset: 10, limit: 10 })
    assert.equal(p1.totalChars, a.chars)
    assert.ok(p1.chunk.length <= 10)
    assert.notEqual(p1.chunk, p2.chunk)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('card + identity + turn + ledger endpoints', () => {
  const root = temp()
  try {
    seed(root)
    const c = panelCard(root, 1)
    assert.equal(c.found, true)
    assert.equal(c.card.title, '卡1')
    assert.equal(c.card.rule, true)
    assert.equal(panelCard(root, 999).found, false)
    const id = panelIdentity(root)
    assert.equal(id.identity.name, '阿甲')
    assert.equal(id.dirty.addressWrong, true)
    assert.equal(id.autobiography.chars > 0, true)
    assert.equal(id.history.length, 1)
    assert.equal(id.history[0].basis.includes(1), true)

    const t = upsertTurn(root, { turnId: 't1', state: 'open', startedAt: '2026-12-27T14:00:00Z', rawRef: { file: 'x', line: 1 }, qChars: 5, identity: null, norms: null, conservation: { refs: [], verdicts: [] }, retrieval: null, inject: null, model: null, reply: null, writes: [], degraded: [], missing: [], truncated: false })
    assert.equal(t.ok, true)
    closeTurn(root, 't1', { closedAt: '2026-12-27T14:01:00Z', reply: { rawRef: { file: 'x', line: 2 }, chars: 10, hash: 'h' } })
    const pt = panelTurn(root)
    assert.equal(pt.found, true)
    assert.equal(pt.turn.turnId, 't1')
    assert.equal(pt.turn.hasQ, true)
    assert.ok(!JSON.stringify(pt).includes('整句原文'))

    appendConservationLedger(root, { kind: 'id', tier: 'gate', verdict: 'ok', code: 'identity-unchanged' })
    const cons = panelConservation(root)
    assert.equal(cons.runtime, 'ledger_only')
    assert.equal(cons.summary.total, 1)
    assert.ok(cons.notes.some((n) => n.includes('单底座')))
    const s2 = panelState(root)
    assert.equal(s2.conservation.runtime, 'ledger_only')
    assert.equal(s2.turn.turnId, 't1')
    assert.equal(panelCard(root, 2).card.needsReview, true)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('cards/episodes/raw excerpt: previews only, rawRef resolves, traversal rejected', () => {
  const root = temp()
  try {
    seed(root)
    const cards = panelCards(root, { limit: 2 })
    assert.equal(cards.total, 4)
    assert.equal(cards.cards.length, 2)
    assert.ok(cards.cards[0].strength >= cards.cards[1].strength)
    assert.ok(cards.cards.every((c) => String(c.preview || '').length <= 120))
    const eps = panelEpisodes(root, { limit: 10 })
    assert.equal(eps.total, 1)
    assert.equal(eps.episodes[0].role, 'user')
    const ex = panelRawExcerpt(root, { file: '2026-12-27.jsonl', line: 2 })
    assert.equal(ex.found, true)
    assert.equal(ex.who, 'me')
    assert.ok(ex.excerpt.includes('识胎回的话'))
    assert.equal(panelRawExcerpt(root, { file: '../secret.jsonl', line: 1 }).found, false)
    assert.equal(panelRawExcerpt(root, { file: '2026-12-27.jsonl', line: 99 }).found, false)
  } finally { rmSync(root, { recursive: true, force: true }) }
})
