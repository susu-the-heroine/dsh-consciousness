/** H209（R-P0-10）：来源标记——新卡带 writer/provenance/sourceClass/attribution/assertionMode/sourceQuote/hedge；raw 带 source.kind；读侧按来源打标。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildPoint } from '../lib/writer-js.js'
import { appendRaw } from '../lib/evidence.js'
import { usageOf } from '../lib/usage.js'
import { join } from 'node:path'
import { SEAS_DIR } from '../lib/paths.js'

test('H209：主模型新卡（有用户原话）带全七项来源字段', () => {
  const p = buildPoint({
    title: '不吃辣', text: '我不吃辣，一点辣都受不了。', kind: 'fact', confidence: 0.85,
    evidenceRef: { file: '2026-12-30.jsonl', line: 3, quote: '我不吃辣', attribution: 'user' },
    evidenceSource: 'user',
  }, [], { writer: 'main' })
  assert.equal(p.writer, 'main')
  assert.equal(p.provenance, 'quote')
  assert.equal(p.sourceClass, 'user')
  assert.equal(p.attribution, 'user')
  assert.equal(p.assertionMode, 'statement')
  assert.equal(p.sourceQuote, '我不吃辣')
  assert.equal(p.hedge, false)
})
test('H209：自动抽卡与主模型卡分得开（inferred/inference/automated + hedge）', () => {
  const p = buildPoint({
    title: '他可能想换城市', text: '他可能想换城市住。', kind: 'fact', confidence: 0.55, hedge: true,
    evidenceRef: { file: '2026-12-30.jsonl', line: 9, quote: '可能想换个城市住' },
    evidenceSource: 'user',
  }, [], { writer: 'auto-extract' })
  assert.equal(p.writer, 'auto-extract')
  assert.equal(p.provenance, 'inferred')
  assert.equal(p.sourceClass, 'inference')
  assert.equal(p.attribution, 'automated')
  assert.equal(p.assertionMode, 'hypothesis')
  assert.equal(p.hedge, true)
  assert.equal(p.sourceQuote, '可能想换个城市住')
})
test('H209：读侧标签按来源打标（自动抽 / 导入 / 主模型不加戏）', () => {
  const base = { id: 1, kind: 'fact', text: 'x', evidenceRef: { file: 'a.jsonl', line: 1, quote: 'q' }, confidence: 0.85 }
  const main = usageOf({ ...base, writer: 'main' }, { evidenceWho: 'user' })
  assert.ok(!main.tag.includes('自动抽'), main.tag)
  const auto = usageOf({ ...base, writer: 'auto-extract' }, { evidenceWho: 'user' })
  assert.match(auto.tag, /自动抽/, auto.tag)
  const imp = usageOf({ ...base, writer: 'import' }, { evidenceWho: 'user' })
  assert.match(imp.tag, /导入/, imp.tag)
})
test('H209：raw 新行带 source.kind（与 attribution 一致），旧 hash 链字段仍完整', () => {
  const ref = appendRaw('main', 'user', '我决定以后每天六点起床跑步。')
  assert.ok(ref && ref.file, 'appendRaw 失败')
  const file = join(SEAS_DIR, 'main', 'raw', ref.file)
  const rows = readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l))
  const row = rows[rows.length - 1]
  assert.equal(row.source && row.source.kind, 'user')
  assert.equal(row.attribution, 'user')
  assert.ok(row.prev !== undefined && row.hash, 'raw 链字段被破坏')
  assert.equal(ref.sourceKind, 'user')
})
