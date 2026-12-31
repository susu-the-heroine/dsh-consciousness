#!/usr/bin/env node
/**
 * H19 回归：rerankLog 标题+正文整块移动
 *
 * H8 实测：rerank-sent.js 只换标题行、不换正文行 → LME 20.8% / LoCoMo 10.7% 展示错位。
 * 本测覆盖：
 *   1) 重排后每个 `· #id` 的标题会话 == 紧随正文会话（多行正文也一起搬）；
 *   2) 尾部答法/记录号不参与候选、不被搬走；
 *   3) 未换序时返回原串（不重写日志）。
 *
 * 隔离：临时 HOME + 临时 CONSCIOUSNESS_HOME；SENT_JSON 指向临时向量文件。
 * 用法：node tests/fusion-h19-rerank.mjs
 */
import './helpers/test-isolation.mjs'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { TEST_HOME, tempRoot } from './helpers/test-isolation.mjs'

const root = tempRoot('h19-rerank')
const seaDir = join(root, 'seas', 'main')
mkdirSync(seaDir, { recursive: true })
const sentFile = join(root, 'sent.json')
const longText = 'This is a deliberately long document body used only to satisfy the sentence-rerank minimum average length gate. '.repeat(8)
const points = [1, 2, 3].map((id) => ({
  id,
  title: `[lme q1 s ${id === 1 ? 'A' : id === 2 ? 'B' : 'C'}] 2023-05-0${id} 12:00`,
  text: longText,
  born: Date.now() - id * 60000,
  confidence: 0.9,
  evidenceRef: null,
}))
writeFileSync(join(seaDir, 'data.json'), JSON.stringify({ points, edges: [] }), 'utf8')

const prev = {}
const env = {
  CONSCIOUSNESS_HOME: root,
  SENT_JSON: sentFile,
  C2_NO_MONITOR: '1',
  C2_NO_WARM: '1',
  C2_NO_VECTOR_BACKFILL: '1',
  C2_NO_REFUSAL_LOG: '1',
  DSH_AUTO_WRITE: '0',
  DSH_AUTO_EXTRACT: '0',
}
for (const k of Object.keys(env)) { prev[k] = process.env[k]; process.env[k] = env[k] }
const savedFlags = {}
const setFlag = (k, v) => { if (!(k in savedFlags)) savedFlags[k] = process.env[k]; if (v == null) delete process.env[k]; else process.env[k] = v }
after(() => {
  for (const k of Object.keys(env)) { if (prev[k] === undefined) delete process.env[k]; else process.env[k] = prev[k] }
  for (const k of Object.keys(savedFlags)) { if (savedFlags[k] === undefined) delete process.env[k]; else process.env[k] = savedFlags[k] }
})

const { embedLocal } = await import('../lib/embed-onnx.js')
const { rerankLog } = await import('../lib/rerank-sent.js')

const QUERY = 'How long did I wait for the decision on my application?'
const qv = await embedLocal(QUERY)
const D = qv.length
const b64 = (arr) => Buffer.from(Int8Array.from(arr, (x) => Math.max(-127, Math.min(127, Math.round(x * 127))))).toString('base64')
const zero = Array(D).fill(0)
// 只让 #2 与查询同向，强制 #2 排到第一；#1/#3 为零向量，顺序稳定。
writeFileSync(sentFile, JSON.stringify({ 1: [b64(zero)], 2: [b64(qv)], 3: [b64(zero)] }), 'utf8')

const LOG_LINES = [
  '识海里跟「How long did I wait for the decision on my application?」最像的 3 条：',
  '· #1 [lme q1 s A] 2023-05-01 12:00 〔摘要·未绑原话〕',
  '  [session A | 2023/05/01 (Mon) 12:00] user: session A body line',
  '· #2 [lme q1 s B] 2023-05-02 12:00 〔摘要·未绑原话〕',
  '  [session B | 2023/05/02 (Tue) 12:00] user: session B first body line',
  '  session B second body line',
  '· #3 [lme q1 s C] 2023-05-03 12:00 〔摘要·未绑原话〕',
  '  [session C | 2023/05/03 (Wed) 12:00] user: session C body line',
  '【答法·两种说法】#1 和 #2 很像，两条都摆出来。',
  '（检索记录号 my-h19-test——想说我找得对不对，用 memory_judge 标它）',
]
const ORIGINAL = LOG_LINES.join('\n')

function blocksOf(text) {
  const lines = String(text).split('\n')
  const out = []
  for (let i = 0; i < lines.length; i++) {
    const hm = lines[i].match(/^·\s*#(\d+)\s+\[lme\s+\S+\s+s\s+(\S+)\]/)
    if (!hm) continue
    let j = i + 1
    while (j < lines.length && !/^·\s*#\d+/.test(lines[j]) && /^\s/.test(lines[j])) j++
    const body = lines.slice(i + 1, j).join('\n')
    const bm = body.match(/\[session\s+(\S+)\s*\|/)
    out.push({ id: Number(hm[1]), session: hm[2], bodySession: bm ? bm[1] : '', bodyLines: j - i - 1 })
    i = j - 1
  }
  return out
}

test('H19 rerankLog：重排后标题与正文整块移动，会话一致，尾部不搬', async () => {
  assert.deepEqual(blocksOf(ORIGINAL).map((b) => [b.id, b.session, b.bodySession, b.bodyLines]), [
    [1, 'A', 'A', 1],
    [2, 'B', 'B', 2],
    [3, 'C', 'C', 1],
  ], '初始日志本身应标题/正文一致，且 #2 是双行正文')

  setFlag('SENT_RERANK_W', '0.65')
  setFlag('SENT_RERANK_K', '6')
  setFlag('SENT_RERANK_MINLEN', '400')
  const out = await rerankLog('main', QUERY, ORIGINAL)
  assert.notEqual(out, ORIGINAL, '应发生换序')
  const bs = blocksOf(out)
  assert.deepEqual(bs.map((b) => b.id), [2, 1, 3], '按句向量应把 #2 换到第一')
  for (const b of bs) {
    assert.equal(b.session, b.bodySession, `#${b.id} 标题会话应等于正文会话`)
  }
  const b2 = bs.find((b) => b.id === 2)
  assert.equal(b2.bodyLines, 2, '#2 的双行正文要一起移动，不能只搬一行')
  assert.ok(out.includes('  session B second body line\n'), '#2 第二行正文应仍在 #2 块内')
  assert.ok(out.endsWith('【答法·两种说法】#1 和 #2 很像，两条都摆出来。\n（检索记录号 my-h19-test——想说我找得对不对，用 memory_judge 标它）'), '答法/记录号应原样留在尾部')
  assert.ok(out.startsWith('识海里跟「How long did I wait for the decision on my application?」最像的 3 条：\n'), '日志头应原样保留')
})

test('H19 rerankLog：未换序时返回原串', async () => {
  setFlag('SENT_RERANK_W', '0') // 只按原顺序 base 分，不换序
  setFlag('SENT_RERANK_K', '6')
  setFlag('SENT_RERANK_MINLEN', '400')
  const out = await rerankLog('main', QUERY, ORIGINAL)
  assert.equal(out, ORIGINAL, '无换序应逐字返回原日志')
  setFlag('SENT_RERANK_W', null); setFlag('SENT_RERANK_K', null); setFlag('SENT_RERANK_MINLEN', null)
})
