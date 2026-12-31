// H146（C12a 来源条）：pick-log + 卡元信息 → 一行来源；面板「不对」一键标存疑。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
const root = mkdtempSync(join(tmpdir(), 'h146-src-'))
const dsh = join(root, '.dsh'); const dataRoot = join(dsh, 'consciousness'); const seaDir = join(dataRoot, 'seas', 'main'); mkdirSync(seaDir, { recursive: true })
writeFileSync(join(seaDir, 'data.json'), JSON.stringify({ schema: 1, points: [
  { id: 12, title: '签约工作室', text: '签了合同。', kind: 'fact', eventDate: '2026-12-10', recordedAt: Date.UTC(2026, 11, 9), born: Date.UTC(2026, 11, 9), imp: 0.8 },
  { id: 34, title: '旧说法·不上 int4', text: '之前说不做 int4。', kind: 'fact', born: Date.UTC(2026, 10, 1), supersededBy: 56, imp: 0.6 },
  { id: 56, title: '新说法·上 int4', text: '改口了，做 int4。', kind: 'fact', born: Date.UTC(2026, 11, 20), imp: 0.7 },
] }, null, 1), 'utf8')
writeFileSync(join(dsh, 'consciousness-pick-log.jsonl'), JSON.stringify({ at: 1798550000000, sea: 'main', q: '上次签约和 int4 是怎么定的？', core: [12], rel: [34], recent: [], pair: [], ap: 'answer', apWhy: 'test' }) + '\n', 'utf8')
const { panelSourceBar, panelCardAction } = await import('../lib/fusion-panel.js')
const { buildSourceBar, readLastPick } = await import('../lib/source-bar.js')

test('H146 来源条：用了哪几条/为什么/事件日/记于/旧值', async () => {
  const r = await panelSourceBar(dataRoot, { sea: 'main', home: root })
  assert.equal(r.ok, true)
  assert.equal(r.used, 2)
  assert.match(r.text, /本轮用了 2 条/)
  assert.match(r.text, /#12 签约工作室（核心；事件日 2026-12-10；记于 2026-12-09）/)
  assert.match(r.text, /#34 旧说法·不上 int4（相关；记于 2026-11-01；旧值→#56）/)
  assert.equal(r.sources.length, 2)
  assert.equal(r.sources[1].oldValue, true)
  assert.equal(r.sources[1].supersededBy, 56)
})

test('H146 来源条：未用记忆给明确空态；"不对"一键标存疑不删卡', async () => {
  const empty = buildSourceBar({ pick: null, points: [] })
  assert.match(empty.text, /本轮未用记忆/)
  const w = await panelCardAction(dataRoot, { sea: 'main', id: 34, action: 'wrong', note: '这条旧说法不对' })
  assert.equal(w.ok, true)
  assert.equal(w.action, 'wrong')
  assert.match(w.message, /存疑|不对/)
  assert.equal(w.receipt.card, 'marked:needsReview')
  const r2 = await panelSourceBar(dataRoot, { sea: 'main', home: root })
  assert.equal(r2.ok, true)
})

test('H224 来源条带 hasQuote（原话按钮只在有证据指针时出）', () => {
  const bar = buildSourceBar({
    pick: { ids: [1, 2], why: { 1: '核心' } },
    points: [
      { id: 1, title: '有原话的卡', evidenceRef: { file: 'a.jsonl', line: 3 }, born: Date.UTC(2026, 11, 1) },
      { id: 2, title: '没绑原话的卡', born: Date.UTC(2026, 11, 1) },
    ],
  })
  assert.equal(bar.sources[0].hasQuote, true)
  assert.equal(bar.sources[1].hasQuote, false)
})
