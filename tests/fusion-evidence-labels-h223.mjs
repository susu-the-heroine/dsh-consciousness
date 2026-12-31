/** H223（R-P1-20）：证据标签不冒充——有原话只在 raw=user 时打；旧证据/断指针/外部来源分别标；trace 不展开 raw 整行。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { usageTag, usageOf } from '../lib/usage.js'
import { traceTool } from '../lib/tools.js'
import { SEAS_DIR } from '../lib/paths.js'

const T = 1798567351000
const card = (extra = {}) => ({ id: 1, title: '测试卡', text: '测试正文。', kind: 'fact', layer: 'core', born: T, lastSeen: T, confidence: 0.85, evidenceRef: null, ...extra })

test('H223：有原话只在 raw=user 时打；旧证据/断指针/没绑分别标', () => {
  assert.equal(usageTag(card({ evidenceRef: { file: 'raw-a.jsonl', line: 1 } }), { evidenceWho: 'user' }), '〔事实·有原话〕')
  assert.equal(usageTag(card({ evidenceRef: { file: 'raw-a.jsonl', line: 1 } }), { evidenceWho: 'other' }), '〔摘要·旧证据·非原话〕')
  assert.equal(usageTag(card({ evidenceRef: { file: 'raw-a.jsonl', line: 1 } }), { evidenceWho: 'missing' }), '〔摘要·旧证据·没读到〕')
  assert.equal(usageOf(card({ evidenceRef: { file: 'raw-a.jsonl', line: 1 }, writer: 'auto-extract' }), { evidenceWho: 'user' }).tag, '〔事实·有原话·自动抽〕')
})
test('H223：来源归属优先——external/other_ai 即使 raw=user 也不打有原话', () => {
  const ext = card({ sourceClass: 'external_event', evidenceRef: { file: 'raw-a.jsonl', line: 1 } })
  assert.equal(usageTag(ext, { evidenceWho: 'user' }), '〔外部事件·非原话〕')
  const ai = card({ sourceClass: 'other_ai', evidenceRef: { file: 'raw-a.jsonl', line: 1 } })
  assert.equal(usageTag(ai, { evidenceWho: 'user' }), '〔外部建议·非原话〕')
  const relay = card({ sourceClass: 'relay' })
  assert.equal(usageTag(relay, { evidenceWho: 'other' }), '〔转贴·非原话〕')
})
test('H223：trace 只引来源与时间，不展开 raw 整行/sourceQuote', async () => {
  const dir = join(SEAS_DIR, 'main')
  mkdirSync(join(dir, 'raw'), { recursive: true })
  const canary = 'RAW-CANARY-整行原文-不要整行出现在-trace-里-' + '甲乙丙丁戊己庚辛'.repeat(16)
  writeFileSync(join(dir, 'raw', '2026-12-29.jsonl'), JSON.stringify({ at: T, who: 'user', text: canary }) + '\n', 'utf8')
  const p = card({ id: 7, title: '原话卡', text: '摘要正文。', evidenceRef: { file: '2026-12-29.jsonl', line: 1 }, sourceQuote: canary, writer: 'main', provenance: 'quote', sourceClass: 'user', attribution: 'user', assertionMode: 'statement' })
  writeFileSync(join(dir, 'data.json'), JSON.stringify({ points: [p], edges: [], stats: {} }), 'utf8')
  const r = await traceTool.execute({ id: 7 }, {})
  const log = String(r.log || '')
  assert.ok(!log.includes(canary), 'trace 展开了 raw 整行：' + log.slice(0, 300))
  assert.match(log, /只摘 80 字/, '超 80 字的 raw 行应只摘 80 字并给指针')
  assert.match(log, /原话卡/)
  assert.match(log, /来源|writer|原话/)
})
