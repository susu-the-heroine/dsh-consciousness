// H150（C13b）：memory_add 写入侧自动挂 quotes（C2_QUOTE_SIDECAR=store），只挂 user 原话、逐字校验。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
const home = mkdtempSync(join(tmpdir(), 'h150-qw-'))
process.env.CONSCIOUSNESS_HOME = home
process.env.C2_QUOTE_SIDECAR = 'store'
const rawDir = join(process.env.CONSCIOUSNESS_HOME, 'seas', 'main', 'raw'); mkdirSync(rawDir, { recursive: true })
const Q = '我上周三把旧相机送去修了'
writeFileSync(join(rawDir, '2026-12-01.jsonl'), JSON.stringify({ at: Date.UTC(2026, 11, 1), who: 'user', text: Q + '，师傅说快门坏了。' }) + '\n', 'utf8')
const { addTool } = await import('../lib/tools.js')
const dataPath = join(process.env.CONSCIOUSNESS_HOME, 'seas', 'main', 'data.json')

test('H150 写入侧：C2_QUOTE_SIDECAR=store 时新卡自动挂逐字 quotes；无指针不挂', async () => {
  const r = await addTool.execute({ title: '修相机', text: '旧相机送去修了，快门坏了要换。', kind: 'fact', sea: 'main', evidence: { file: '2026-12-01.jsonl', line: 1, quote: Q } }, {})
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 200))
  const d = JSON.parse(readFileSync(dataPath, 'utf8'))
  const p = d.points.find((x) => x.title === '修相机')
  assert.ok(p, '卡应写入')
  assert.equal(p.quotes.length, 1)
  assert.equal(p.quotes[0].text, Q)
  assert.equal(p.quotes[0].role, 'user')
  assert.match(p.quotes[0].rowHash, /^[0-9a-f]{64}$/)
  // 不带 evidence 的写入不挂 quotes
  const r2 = await addTool.execute({ title: '无指针', text: '这条没有原话指针，只有摘要正文。', kind: 'fact', sea: 'main' }, {})
  assert.equal(r2.ok, true)
  const d2 = JSON.parse(readFileSync(dataPath, 'utf8'))
  const p2 = d2.points.find((x) => x.title === '无指针')
  assert.equal(p2.quotes, undefined, '没有原话指针就不挂 quotes')
  delete process.env.C2_QUOTE_SIDECAR
})
