/** T-P2-11：抽取回执持久台账——自动写成功后 auto-receipts-<sea>.jsonl 追加；失败后 auto-fails-<sea>.jsonl 追加；
 *  原单槽 auto-receipt-<sea>.json / auto-fail-<sea>.json 行为不变。临时 HOME，不碰 live。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const self = fileURLToPath(import.meta.url)

async function child() {
  const { runAutoExtract, writeAutoReceipt, writeAutoFail } = await import('../lib/autoextract.js')
  const { rememberUserRawRef } = await import('../lib/rawref.js')
  const { HOME } = await import('../lib/paths.js')
  const st = join(HOME, '.dsh', 'consciousness-state')
  const jl = (f) => { try { return readFileSync(join(st, f), 'utf8').trim().split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l)) } catch { return [] } }

  const okLlm = (text) => ({ stream() { return (async function* () { yield { type: 'text-delta', text }; yield { type: 'finish', reason: { kind: 'stop' } } })() } })
  const mkCtx = (llm) => ({ get(n) { if (n === 'llm') return llm; if (n === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'fake', model: 'fake' }) }; return null } })
  const agent = { session: { header: { id: 'sid-rl' } } }
  rememberUserRawRef('sid-rl', { file: '2026-12-26.jsonl', line: 5, quote: '我决定以后每天六点起床跑步。' }, 'main')
  const r = await runAutoExtract({ ctx: mkCtx(okLlm('[{"title":"晨跑","text":"他决定以后每天六点起床跑步。","kind":"fact","category":["偏好"]}]')), agent, sid: 'sid-rl', sea: 'main', userText: '我决定以后每天六点起床跑步。', reply: '好。' })
  assert.ok(r.written >= 1, '自动写没成功: ' + JSON.stringify(r))
  const slot = JSON.parse(readFileSync(join(st, 'auto-receipt-main.json'), 'utf8'))
  assert.equal(slot.cards.length, 1)
  const log1 = jl('auto-receipts-main.jsonl')
  assert.equal(log1.length, 1, '成功写卡后持久回执台账应有 1 条')
  assert.equal(log1[0].cards[0].id, slot.cards[0].id)
  assert.match(log1[0].cards[0].title, /晨跑/)

  // 失败回执：finish=error → auto-fail 单槽 + auto-fails JSONL
  const badLlm = { stream() { return (async function* () { yield { type: 'text-delta', text: '半截' }; yield { type: 'finish', reason: { kind: 'error' } } })() } }
  rememberUserRawRef('sid-rl2', { file: '2026-12-27.jsonl', line: 6, quote: '我决定以后每天七点起床跑步。' }, 'main')
  const r2 = await runAutoExtract({ ctx: mkCtx(badLlm), agent, sid: 'sid-rl2', sea: 'main', userText: '我决定以后每天七点起床跑步。', reply: '好。' })
  assert.equal(r2.written, 0)
  const failSlot = JSON.parse(readFileSync(join(st, 'auto-fail-main.json'), 'utf8'))
  assert.match(String(failSlot.why), /finish-error/)
  const fails = jl('auto-fails-main.jsonl')
  assert.ok(fails.length >= 1, '失败台账没写')
  assert.match(String(fails[fails.length - 1].why), /finish-error/)

  // 直接调用：单槽后写覆盖、JSONL 追加；空 cards 不落台账
  writeAutoReceipt('main', [{ ok: true, id: 9001, title: '甲' }])
  writeAutoReceipt('main', [{ ok: true, id: 9002, title: '乙' }])
  writeAutoReceipt('main', [])
  const slot2 = JSON.parse(readFileSync(join(st, 'auto-receipt-main.json'), 'utf8'))
  assert.deepEqual(slot2.cards.map((c) => c.id), [9002], '单槽应保留最后一次')
  const log2 = jl('auto-receipts-main.jsonl')
  assert.equal(log2.length, 3, '两次成功 + 一次空调用后应为 3 条：' + log2.length)
  assert.deepEqual(log2.map((x) => x.cards[0].id), [slot.cards[0].id, 9001, 9002])
  writeAutoFail('main', 'manual-why')
  const fails2 = jl('auto-fails-main.jsonl')
  assert.equal(fails2[fails2.length - 1].why, 'manual-why')
  assert.ok(existsSync(join(st, 'auto-receipt-main.json')))
  console.log(JSON.stringify({ ok: true, written: r.written, receiptLog: log2.length, failLog: fails2.length }))
}

test('T-P2-11：自动写成功/失败回执持久化（JSONL）+ 原单槽兼容', () => {
  if (process.env.TP2_11_RECEIPT_CHILD === '1') return child()
  const home = mkdtempSync(join(tmpdir(), 'tp2-11-receipt-'))
  try {
    const r = spawnSync(process.execPath, [self, '--test'], {
      env: { ...process.env, TP2_11_RECEIPT_CHILD: '1', USERPROFILE: home, HOME: home, C2_NO_REFUSAL_LOG: '1' },
      encoding: 'utf8', timeout: 60000,
    })
    assert.equal(r.status, 0, 'child 失败: ' + String(r.stderr || r.stdout || '').slice(0, 2000))
  } finally { rmSync(home, { recursive: true, force: true }) }
})
