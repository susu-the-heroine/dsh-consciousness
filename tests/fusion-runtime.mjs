import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, readFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ensureLayout, layout, writeJsonAtomic } from '../lib/fusion-root.js'
import { readTurns } from '../lib/fusion-turn.js'
import { recordTurnOpen, recordTurnClose } from '../lib/fusion-runtime.js'

function seed(root) {
  const l = ensureLayout(root)
  writeJsonAtomic(join(l.identity, 'identity.json'), { version: 1, name: '测试鱼', relationship: '', boundaries: [], goals: [], updatedAt: '2026-12-27T00:00:00Z' })
  writeJsonAtomic(join(l.identity, 'persona.json'), { text: '人格' })
  writeFileSync(join(l.identity, 'self.jsonl'), '')
  writeFileSync(join(l.identity, 'narrative.jsonl'), '')
  writeJsonAtomic(join(l.evidence, 'data.json'), { points: [{ id: 1, title: '规矩', text: '规矩正文', rule: true }], edges: [] })
}

test('runtime: 注入开轮 → 回复关轮；只存 rawRef/字数/hash/≤80 预览；不存全文；≤2048 字节', () => {
  const root = mkdtempSync(join(tmpdir(), 'fusion-runtime-'))
  try {
    seed(root)
    const q = '开头唯一一句问话' + '中间填充'.repeat(20) + '尾部独有字串XYZ'
    const out = '【识胎·规范】规则\n【识海 · 记忆上下文】记忆'
    const tid = recordTurnOpen({ root, sid: 's1', query: q, out, core: [{ id: 1 }], related: [], cap: { truncated: false }, mode: 'shadow', rawRef: { file: '2026-12-27.jsonl', line: 10 } })
    assert.ok(tid)
    let rows = readTurns(root)
    assert.equal(rows.length, 1)
    assert.equal(rows[0].state, 'open')
    assert.equal(rows[0].qChars, q.length)
    assert.ok(rows[0].inject.layers.includes('norms') && rows[0].inject.layers.includes('memory'))
    assert.ok(String(rows[0].qPreview || '').length <= 80, '问句预览 ≤80')
    assert.equal(JSON.stringify(rows[0]).includes('尾部独有字串XYZ'), false, 'turn 不应存问句全文')
    assert.ok(rows[0].missing.includes('reply'))
    const reply = '回复正文'.repeat(30)
    const cid = recordTurnClose({ root, sid: 's1', reply, replyRef: { file: '2026-12-27.jsonl', line: 11 } })
    assert.equal(cid, tid)
    rows = readTurns(root)
    assert.equal(rows.length, 1)
    assert.equal(rows[0].state, 'closed')
    assert.equal(rows[0].reply.rawRef.line, 11)
    assert.equal(rows[0].reply.chars, reply.length)
    assert.equal(rows[0].reply.hash.length, 16)
    assert.equal(JSON.stringify(rows).includes(reply.slice(0, 40)), false, 'turn 不应存回复全文')
    assert.ok(Buffer.byteLength(JSON.stringify(rows[0])) <= 2048)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('runtime: 没有 rawRef 不硬关；C2 关闭/空 mode 不记；openBySid 清理', () => {
  const root = mkdtempSync(join(tmpdir(), 'fusion-runtime2-'))
  try {
    seed(root)
    assert.equal(recordTurnOpen({ root, sid: 'x', query: 'q', out: '', mode: 'off' }), null)
    const tid = recordTurnOpen({ root, sid: 'x', query: 'q', out: '', mode: 'shadow' })
    assert.ok(tid)
    assert.equal(recordTurnClose({ root, sid: 'x', reply: 'r', replyRef: null }), null)
    assert.equal(readTurns(root)[0].state, 'open')
    const cid = recordTurnClose({ root, sid: 'x', reply: 'r', replyRef: { file: '2026-12-27.jsonl', line: 2 } })
    assert.equal(cid, tid)
    assert.equal(readTurns(root)[0].state, 'closed')
  } finally { rmSync(root, { recursive: true, force: true }) }
})
