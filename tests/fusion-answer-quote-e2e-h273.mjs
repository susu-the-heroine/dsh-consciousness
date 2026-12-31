/** H273（T-P0-07）：答案层端到端吃原话 sidecar——C2_QUOTE_SIDECAR=on + 有 probes 时，top10 引用逐字原话；off 时不用原话。 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { buildAnswerPrefix } from '../lib/answer-path.js'

const NOW = Date.now()
const card = {
  id: 1, title: '预算决定', text: '预算讨论', born: NOW - 86400000, lastSeen: NOW, confidence: 0.85,
  quotes: [{ text: '我决定把预算砍到五十万，先做第一集。', role: 'user', rawFile: 'raw/2026-12-29.jsonl', rawLine: 1 }],
  evidenceRef: { file: 'raw/2026-12-29.jsonl', line: 1 }, evidenceSource: 'user',
}
const run = (q) => buildAnswerPrefix({ query: q, probes: ['预算砍到', '五十万', '第一集'], cards: [card], topCards: [card] })

test('H273：答案层端到端——sidecar on 引用逐字原话；off 不引；picked 是原话句', () => {
  const saved = { q: process.env.C2_QUOTE_SIDECAR, v: process.env.C2_ANSWER_V2 }
  try {
    process.env.C2_QUOTE_SIDECAR = 'on'; process.env.C2_ANSWER_V2 = 'on'
    const r = run('预算砍到多少')
    const txt = String(r.text || '')
    assert.match(txt, /我决定把预算砍到五十万，先做第一集。/, '答案层没吃到原话：' + txt.slice(0, 240))
    assert.ok(Array.isArray(r.audit.picked) && r.audit.picked.some((p) => String(p.text).includes('五十万')), 'picked 没选原话：' + JSON.stringify(r.audit.picked))
    assert.ok(r.audit.picked.some((p) => String(p.date || '').includes('2026-12-29')), '原话事件日没进台账')
    process.env.C2_QUOTE_SIDECAR = 'off'
    const r2 = run('预算砍到多少')
    assert.ok(!String(r2.text || '').includes('五十万'), 'sidecar off 还把原话带进来：' + String(r2.text || '').slice(0, 200))
  } finally {
    if (saved.q === undefined) delete process.env.C2_QUOTE_SIDECAR; else process.env.C2_QUOTE_SIDECAR = saved.q
    if (saved.v === undefined) delete process.env.C2_ANSWER_V2; else process.env.C2_ANSWER_V2 = saved.v
  }
})
