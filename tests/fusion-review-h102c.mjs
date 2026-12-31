/**
 * H102-r3 · H85 v0.9（补丁）：修 U5 复测6 混档提示回归 —— all→snapshot（或页面删 snapshot→CLI 删 all）时通知按 all 档，
 * 不再谎称“overlay 与 exports 仍保留”；纯 snapshot 档仍如实提示保留；已删/410/重启恢复不回归。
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
const LEAKS = ['r-1088', '融资条款', '本名的重量', 'r-141-142']

function tempBase() {
  const b = mkdtempSync(join(tmpdir(), 'h102c-base-'))
  mkdirSync(join(b, 'snapshot'), { recursive: true }); mkdirSync(join(b, 'var'), { recursive: true }); mkdirSync(join(b, 'exports'), { recursive: true })
  cpSync(join(H85, 'snapshot'), join(b, 'snapshot'), { recursive: true })
  cpSync(OVERLAY0, join(b, 'var', 'review-ledger.jsonl'))
  cpSync(join(H85, 'exports'), join(b, 'exports'), { recursive: true })
  return b
}
const runCli = (args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', timeout: 30000, windowsHide: true })
function receiptAt(b, level) {
  const idx = readFileSync(join(b, 'receipts', 'index.jsonl'), 'utf8').trim().split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l))
  const row = [...idx].reverse().find((r) => r.level === level)
  return row ? JSON.parse(readFileSync(join(b, 'receipts', row.id + '.json'), 'utf8')) : null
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

test('H102c-1 混档 CLI all→重建→CLI snapshot→重建（零请求）：通知按 all 档、不谎称 overlay/exports 保留；重启载入 S2', async () => {
  const b = tempBase()
  let s = await startServer(b)
  try {
    assert.equal((await fetch(s.base + '/review-export.json')).status, 200)
    let r = runCli(['--base', b, '--level', 'all', '--confirm', 'DELETE-ALL', '--ack-irreversible', '--operator', 'U5']); assert.equal(r.status, 0, r.stderr)
    const rAll = receiptAt(b, 'all'); assert.equal(rAll.remaining.overlay, false); assert.equal(rAll.remaining.exports, false)
    writeNewSnap(b, 'H102c-S1')
    r = runCli(['--base', b, '--level', 'snapshot', '--confirm', 'DELETE-SNAPSHOT', '--ack-irreversible', '--operator', 'U5']); assert.equal(r.status, 0, r.stderr)
    const rSnap = receiptAt(b, 'snapshot'); assert.notEqual(rSnap.id, rAll.id)
    writeNewSnap(b, 'H102c-S2')
    const ex = await fetch(s.base + '/review-export.json'); assert.equal(ex.status, 410); assert.equal((await ex.text()).includes('H102c-S2'), false)
    const home = await fetch(s.base + '/'); assert.equal(home.status, 200); const ht = await home.text()
    assert.match(ht, /本机副本已删/); assert.match(ht, /all 档/); assert.match(ht, /不可恢复/)
    assert.equal(ht.includes('overlay 与 exports 仍保留'), false, '不该谎称 overlay/exports 仍保留')
    assert.equal(ht.includes('不适用“overlay 不可恢复”'), false, '不该按 snapshot 档说“不适用不可恢复”')
    assert.match(ht, new RegExp('/receipt/' + rAll.id), '通知应链到 all 档回执')
    assert.equal(ht.includes('H102c-S2') || ht.includes('H102c-S1'), false); for (const k of LEAKS) assert.equal(ht.includes(k), false, '/ 泄漏 ' + k)
    for (const id of [rAll.id, rSnap.id]) { const rp = await fetch(s.base + '/receipt/' + id); assert.equal(rp.status, 200, 'receipt ' + id) }
    await s.close(); s = await startServer(b)
    const h2 = await (await fetch(s.base + '/')).text(); assert.match(h2, /H102c-S2/); assert.equal((h2.match(/<article class="row/g) || []).length, 20)
  } finally { await s.close(); rmSync(b, { recursive: true, force: true }) }
})

test('H102c-2 页面删 snapshot→CLI 删 all：通知升级 all；纯 snapshot 档仍如实提示保留', async () => {
  const b = tempBase()
  let s = await startServer(b)
  try {
    const form = (path, data) => fetch(s.base + path, { method: 'POST', redirect: 'manual', headers: { Origin: s.base, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(data).toString() })
    const c = await form('/delete/confirm', { level: 'snapshot', operator: 'U5' }); const nonce = ((await c.text()).match(/name="nonce" value="([^"]+)"/) || [])[1]
    const exec = await form('/delete/execute', { level: 'snapshot', nonce, ack: '1', confirm_text: 'DELETE-SNAPSHOT', operator: 'U5' }); assert.equal(exec.status, 200)
    const rPage = receiptAt(b, 'snapshot')
    writeNewSnap(b, 'H102c-S1b')
    const r = runCli(['--base', b, '--level', 'all', '--confirm', 'DELETE-ALL', '--ack-irreversible', '--operator', 'U5']); assert.equal(r.status, 0, r.stderr)
    const rAll = receiptAt(b, 'all'); assert.notEqual(rAll.id, rPage.id)
    writeNewSnap(b, 'H102c-S2b')
    const ht = await (await fetch(s.base + '/')).text()
    assert.match(ht, /all 档/); assert.equal(ht.includes('overlay 与 exports 仍保留'), false); assert.match(ht, new RegExp('/receipt/' + rAll.id))
    assert.equal((await fetch(s.base + '/review-export.json')).status, 410)
    await s.close(); s = await startServer(b)
    assert.match(await (await fetch(s.base + '/')).text(), /H102c-S2b/)
  } finally { await s.close(); rmSync(b, { recursive: true, force: true }) }
  // 纯 snapshot 档：如实说保留
  const b2 = tempBase()
  s = await startServer(b2)
  try {
    const r = runCli(['--base', b2, '--level', 'snapshot', '--confirm', 'DELETE-SNAPSHOT', '--ack-irreversible', '--operator', 'U5']); assert.equal(r.status, 0, r.stderr)
    const ht = await (await fetch(s.base + '/')).text()
    assert.match(ht, /snapshot 档/); assert.match(ht, /overlay 与 exports 仍保留/); assert.match(ht, /不适用“overlay 不可恢复”/)
    assert.equal((await fetch(s.base + '/review-export.json')).status, 410)
    writeNewSnap(b2, 'H102c-重建') // 快照删后要重建再重启（启动时必须能读到 snapshot）
    await s.close(); s = await startServer(b2)
    const rj = await (await fetch(s.base + '/review-export.json')).json(); assert.equal(rj.rows.length, 20); assert.equal(rj.overlay_events.length, 2)
    assert.match(await (await fetch(s.base + '/')).text(), /H102c-重建/)
  } finally { await s.close(); rmSync(b2, { recursive: true, force: true }) }
  // 文档同步
  const v10 = readFileSync(join(ROOT, 'docs', '记忆账本v10-H102-20261229.md'), 'utf8')
  for (const k of ['r3', '混档', 'all 档', 'H102c 2/2']) assert.ok(v10.includes(k), 'v10 缺 ' + k)
})
