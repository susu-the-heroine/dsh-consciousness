// H149（C13a 原文句 sidecar）：回填（只收 user 原话、逐字校验、幂等）+ 答案层 on/off。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
const root = mkdtempSync(join(tmpdir(), 'h149-quote-'))
const seaDir = join(root, 'seas', 'main'); mkdirSync(join(seaDir, 'raw'), { recursive: true })
const T = Date.UTC(2026, 11, 1)
const RAW_USER = '我上周三把旧相机送去修了，师傅说快门坏了要换。'
const RAW_MEM = 'memory 行不算原话，不能当他的原话。'
writeFileSync(join(seaDir, 'raw', '2026-12-01.jsonl'), JSON.stringify({ at: T, who: 'user', text: RAW_USER }) + '\n' + JSON.stringify({ at: T + 1, who: 'memory', text: RAW_MEM }) + '\n', 'utf8')
const mk = (id, title, text, ev) => ({ id, title, text, born: T, entities: [], evidenceRef: ev })
const cards = [
  mk(1, '旧相机', '旧相机有点问题，后来处理了。', { file: '2026-12-01.jsonl', line: 1, quote: '我上周三把旧相机送去修了' }),
  mk(2, '摘要卡', '这是一条摘要来的记忆，没有任何原话指针。', { file: '2026-12-01.jsonl', line: 2, quote: 'memory 行不算原话' }),
  mk(3, '坏指针', '指针对不上原文的记录。', { file: '2026-12-01.jsonl', line: 1, quote: '这句话不在原文里' }),
]
writeFileSync(join(seaDir, 'data.json'), JSON.stringify({ schema: 1, points: cards, edges: [] }, null, 1), 'utf8')
const Q = await import('../lib/quote-sidecar.js')
const { buildAnswerPrefix } = await import('../lib/answer-path.js')

test('H149 回填：只收 user 原话 + 逐字校验；坏指针/ memory 行不收；幂等', () => {
  const dry = Q.backfillQuotes({ root, sea: 'main', dryRun: true })
  assert.equal(dry.eligible, 3)
  assert.equal(dry.withQuotes, 1, '只有卡片 1 能回填')
  assert.equal(dry.added, 1)
  assert.equal(JSON.parse(readFileSync(join(seaDir, 'data.json'), 'utf8')).points[0].quotes, undefined, 'dry-run 不写')
  const ap = Q.backfillQuotes({ root, sea: 'main', dryRun: false })
  assert.equal(ap.added, 1)
  const d = JSON.parse(readFileSync(join(seaDir, 'data.json'), 'utf8'))
  const q = d.points[0].quotes[0]
  assert.equal(q.text, '我上周三把旧相机送去修了')
  assert.equal(q.role, 'user')
  assert.equal(q.rawFile, '2026-12-01.jsonl')
  assert.equal(q.rawLine, 1)
  assert.match(q.rowHash, /^[0-9a-f]{64}$/)
  assert.equal(RAW_USER.slice(q.start, q.start + q.length), q.text, 'start/length 能回链原文')
  assert.equal(d.points[1].quotes, undefined, 'memory 行不能冒充原话')
  assert.equal(d.points[2].quotes, undefined, '非逐字子串一律拒收')
  assert.ok(ap.backup, '写前留备份')
  const again = Q.backfillQuotes({ root, sea: 'main', dryRun: false })
  assert.equal(again.added, 0); assert.equal(again.already, 1)
})

test('H149 答案层：C2_QUOTE_SIDECAR=on 才吃原话句；off 零改动', () => {
  const d = JSON.parse(readFileSync(join(seaDir, 'data.json'), 'utf8'))
  const qCards = d.points
  delete process.env.C2_QUOTE_SIDECAR
  const off = buildAnswerPrefix({ query: '旧相机送去修了吗？', probes: ['送去修'], cards: qCards, topCards: [qCards[1], qCards[2]], today: '2026-12-02' })
  assert.ok(!off.text.includes('我上周三把旧相机送去修了'), 'off 不应出现 quotes 句')
  process.env.C2_QUOTE_SIDECAR = 'on'
  const on = buildAnswerPrefix({ query: '旧相机送去修了吗？', probes: ['送去修'], cards: qCards, topCards: [qCards[1], qCards[2]], today: '2026-12-02' })
  assert.ok(on.text.includes('我上周三把旧相机送去修了'), 'on 应引原文句')
  assert.ok(on.audit.picked.some((p) => p.s === 1), '应从卡 1 选到原话句')
  delete process.env.C2_QUOTE_SIDECAR
})
