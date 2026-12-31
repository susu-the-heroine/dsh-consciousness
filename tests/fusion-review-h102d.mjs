/**
 * H102-r4 · H85 v0.9（补丁）：修 U5 复测7 P2 —— all 删→重启→删 snapshot（或本来就无 exports）时，
 * snapshot 通知仍称「overlay 与 exports 仍保留」；按回执 remaining 如实写。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createReviewServer } from '../experiments/review-ledger-h85/serve.mjs'

const HERE = dirname(fileURLToPath(import.meta.url)); const ROOT = resolve(HERE, '..')
const H85 = join(ROOT, 'experiments', 'review-ledger-h85')
const CLI = join(H85, 'delete-local.mjs')
const SNAP0 = join(H85, 'snapshot', 'review-snapshot.json')
const OVERLAY0 = join(H85, 'var', 'review-ledger.jsonl')

function tempBase(withExports = true) {
  const b = mkdtempSync(join(tmpdir(), 'h102d-base-'))
  mkdirSync(join(b, 'snapshot'), { recursive: true }); mkdirSync(join(b, 'var'), { recursive: true })
  cpSync(join(H85, 'snapshot'), join(b, 'snapshot'), { recursive: true })
  cpSync(OVERLAY0, join(b, 'var', 'review-ledger.jsonl'))
  if (withExports) { mkdirSync(join(b, 'exports'), { recursive: true }); cpSync(join(H85, 'exports'), join(b, 'exports'), { recursive: true }) }
  return b
}
const runCli = (args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', timeout: 30000, windowsHide: true })
function lastReceipt(b) {
  const idx = readFileSync(join(b, 'receipts', 'index.jsonl'), 'utf8').trim().split(/\r?\n/).filter(Boolean)
  const row = JSON.parse(idx[idx.length - 1])
  return JSON.parse(readFileSync(join(b, 'receipts', row.id + '.json'), 'utf8'))
}
function writeNewSnap(b, marker) {
  const s = JSON.parse(readFileSync(SNAP0, 'utf8'))
  s.rows[0].title = s.rows[0].title + '｜' + marker
  mkdirSync(join(b, 'snapshot'), { recursive: true })
  writeFileSync(join(b, 'snapshot', 'review-snapshot.json'), JSON.stringify(s, null, 2) + '\n', 'utf8')
}
async function startServer(b) {
  const app = createReviewServer({ snapshotPath: join(b, 'snapshot', 'review-snapshot.json'), overlayPath: join(b, 'var', 'review-ledger.jsonl'), baseDir: b })
  await new Promise((res) => app.server.listen(0, '127.0.0.1', res))
  return { app, base: 'http://127.0.0.1:' + app.server.address().port, close: () => new Promise((res) => app.server.close(res)) }
}
const ACCURATE = (ht) => {
  assert.match(ht, /snapshot 档/)
  assert.equal(ht.includes('overlay 与 exports 仍保留'), false, '不该称仍保留')
  assert.equal(ht.includes('不适用“overlay 不可恢复”'), false, '不该说不适用不可恢复')
}

test('H102d-1 all→重启→删 snapshot（E1/E2）：通知按实际 remaining 写，不谎称保留', async () => {
  const b = tempBase()
  let s = await startServer(b)
  try {
    let r = runCli(['--base', b, '--level', 'all', '--confirm', 'DELETE-ALL', '--ack-irreversible', '--operator', 'U5']); assert.equal(r.status, 0, r.stderr)
    writeNewSnap(b, 'H102d-S1')
    await s.close(); s = await startServer(b) // 重启：overlay 空 0B、exports 无
    r = runCli(['--base', b, '--level', 'snapshot', '--confirm', 'DELETE-SNAPSHOT', '--ack-irreversible', '--operator', 'U5']); assert.equal(r.status, 0, r.stderr)
    const rc = lastReceipt(b); assert.equal(rc.level, 'snapshot'); assert.equal(rc.remaining.exports, false)
    const ht = await (await fetch(s.base + '/')).text(); ACCURATE(ht)
    assert.match(ht, /exports 已不在/); assert.match(ht, new RegExp('/receipt/' + rc.id))
    assert.equal((await fetch(s.base + '/review-export.json')).status, 410)
  } finally { await s.close(); rmSync(b, { recursive: true, force: true }) }
  // E2：页面删 snapshot 同结果（同样无 exports）
  const b2 = tempBase()
  s = await startServer(b2)
  try {
    let r = runCli(['--base', b2, '--level', 'all', '--confirm', 'DELETE-ALL', '--ack-irreversible', '--operator', 'U5']); assert.equal(r.status, 0, r.stderr)
    writeNewSnap(b2, 'H102d-S1b'); await s.close(); s = await startServer(b2)
    const form = (path, data) => fetch(s.base + path, { method: 'POST', redirect: 'manual', headers: { Origin: s.base, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(data).toString() })
    const c = await form('/delete/confirm', { level: 'snapshot', operator: 'U5' }); const nonce = ((await c.text()).match(/name="nonce" value="([^"]+)"/) || [])[1]
    const exec = await form('/delete/execute', { level: 'snapshot', nonce, ack: '1', confirm_text: 'DELETE-SNAPSHOT', operator: 'U5' }); assert.equal(exec.status, 200)
    const ht = await (await fetch(s.base + '/')).text(); ACCURATE(ht); assert.match(ht, /exports 已不在/)
  } finally { await s.close(); rmSync(b2, { recursive: true, force: true }) }
})

test('H102d-2 起始无 exports（E3）且/或旧 all 回执在启动前：删 snapshot 也如实；正常 snapshot（两件都在）仍称保留', async () => {
  // E3：起始 base 只有 snapshot + overlay，无 exports；删除前无回执
  const b = tempBase(false)
  const s = await startServer(b)
  try {
    const r = runCli(['--base', b, '--level', 'snapshot', '--confirm', 'DELETE-SNAPSHOT', '--ack-irreversible', '--operator', 'U5']); assert.equal(r.status, 0, r.stderr)
    const rc = lastReceipt(b); assert.equal(rc.remaining.exports, false)
    const ht = await (await fetch(s.base + '/')).text(); ACCURATE(ht); assert.match(ht, /exports 已不在/)
  } finally { await s.close(); rmSync(b, { recursive: true, force: true }) }
  // 正常 snapshot 档（overlay+exports 都在）：仍如实说保留
  const b2 = tempBase(true)
  const s2 = await startServer(b2)
  try {
    const r = runCli(['--base', b2, '--level', 'snapshot', '--confirm', 'DELETE-SNAPSHOT', '--ack-irreversible', '--operator', 'U5']); assert.equal(r.status, 0, r.stderr)
    const ht = await (await fetch(s2.base + '/')).text()
    assert.match(ht, /snapshot 档/); assert.match(ht, /overlay 与 exports 仍保留/); assert.match(ht, /不适用“overlay 不可恢复”/)
  } finally { await s2.close(); rmSync(b2, { recursive: true, force: true }) }
  // 文档同步
  const v10 = readFileSync(join(ROOT, 'docs', '记忆账本v10-H102-20261229.md'), 'utf8'); for (const k of ['r4', 'remaining', 'H102d 2/2', 'exports 已不在']) assert.ok(v10.includes(k), 'v10 缺 ' + k)
})
