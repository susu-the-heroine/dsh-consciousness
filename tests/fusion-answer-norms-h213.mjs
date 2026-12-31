/** H213（T-P0-07）：答法口径——三态元记忆字段（meta.state）+ 注入答法规矩（原话四分/不冒充亲历/不替原谅/不复述问句）。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { answerPolicy } from '../lib/ask-policy.js'
import { mountAutoInject } from '../lib/inject.js'
import { SEAS_DIR, HOME } from '../lib/paths.js'

const NOW = Date.UTC(2026, 11, 30, 0, 0, 0)
const base = { born: 0, entities: [], conflictWith: [], kind: 'fact', title: '他骂我是为了测这条线', text: '他骂我一顿，是为了测这条线。' }
const ask = (o) => answerPolicy({ now: NOW, ...o })

test('H213：meta.state 三态独立成字段——remembered/vague/none/need-slot', () => {
  const e0 = { p: { ...base, id: 1, confidence: 0.85, evidenceRef: { file: 'x.jsonl', line: 1, quote: 'q' } }, score: 0.9, evidenceWho: 'user' }
  const r1 = ask({ query: '他骂我是不是测这条线', top: e0, candidates: [e0], evidenceWho: 'user' })
  assert.equal(r1.meta.state, 'remembered', JSON.stringify(r1))
  const vague = { p: { ...base, id: 2, confidence: 0.6 }, score: 0.9, evidenceWho: 'other' }
  const r2 = ask({ query: '他骂我是不是测这条线', top: vague, candidates: [vague], evidenceWho: 'other' })
  assert.equal(r2.mode, 'hedge'); assert.equal(r2.meta.state, 'vague')
  const low = { p: { ...base, id: 3, confidence: 0.3 }, score: 0.9, evidenceWho: 'other' }
  const r3 = ask({ query: '他骂我是不是测这条线', top: low, candidates: [low], evidenceWho: 'other' })
  assert.equal(r3.mode, 'hold'); assert.equal(r3.meta.state, 'vague')
  const r4 = ask({ query: '他骂我是不是测这条线', top: null, candidates: [] })
  assert.equal(r4.mode, 'hold'); assert.equal(r4.meta.state, 'none')
  const gap = { p: { ...base, id: 4, confidence: 0.85, gaps: [{ slot: 'when' }] }, score: 0.9, evidenceWho: 'other' }
  const r5 = ask({ query: '吃火锅是哪天？', top: gap, candidates: [gap], evidenceWho: 'other' })
  assert.equal(r5.mode, 'ask'); assert.equal(r5.meta.state, 'need-slot')
})

test('H213：注入脚注含答法规矩；pick-log 的 meta.state 落盘', () => {
  const seaDir = join(SEAS_DIR, 'main')
  mkdirSync(join(seaDir, 'raw'), { recursive: true })
  const card = { id: 1, title: '他骂我是为了测这条线', titleFull: '他骂我是为了测这条线', text: '他骂我一顿，是为了测这条线。', kind: 'fact', tag: '〔实〕', era: 'dsh', imp: 0.8, src: 'n1', x: 0, y: 0, z: 0, born: NOW - 86400000, lastSeen: NOW - 3600000, recallCount: 0, strength: 30, arousal: 3, polarity: 0, category: ['事件'], evidenceRef: null, confidence: 0.85 }
  writeFileSync(join(seaDir, 'data.json'), JSON.stringify({ points: [card], edges: [], stats: { points: 1, edges: 0, kinds: {} } }), 'utf8')
  mountAutoInject({ on() {}, get() { return null } })
  const out = globalThis.__dshInjectBuild('test', '他骂我是为了测这条线吗')
  assert.match(out, /答法：记得就说记得/, '答法规矩没进脚注')
  assert.match(out, /别把摘要说成你亲历过/)
  assert.match(out, /引号里只放逐字原话/)
  assert.match(out, /别替用户翻篇\/原谅/)
  assert.match(out, /别复述问句当回答/)
  const log = readFileSync(join(HOME, '.dsh', 'consciousness-pick-log.jsonl'), 'utf8').trim().split(/\r?\n/).map((l) => JSON.parse(l))
  const row = log[log.length - 1]
  assert.ok(row.meta && row.meta.state, 'pick-log 没落 meta.state：' + JSON.stringify(row.meta))
  assert.ok(['remembered', 'vague', 'none', 'need-slot', 'two-say'].includes(row.meta.state))
})
