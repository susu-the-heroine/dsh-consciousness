/**
 * H102 · H85 v0.9：修 U5 复测4 P2 —— 连续两轮“删→重建”且中间零取数时，服务不重启会把最新重建件 200 端出。
 * H102-1：两轮删→重建（中间不取数、不重启）→ 首次取数仍 410；重启后载入最新重建件（S2）。
 * H102-2：CLI 删后补 POST /api/action 410、/delete 200、/receipt（H102）；页面删 snapshot + 重建不重启仍已删、重启后 overlay 重放 2 条。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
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
  const b = mkdtempSync(join(tmpdir(), 'h102-base-'))
  mkdirSync(join(b, 'snapshot'), { recursive: true }); mkdirSync(join(b, 'var'), { recursive: true }); mkdirSync(join(b, 'exports'), { recursive: true })
  cpSync(join(H85, 'snapshot'), join(b, 'snapshot'), { recursive: true })
  cpSync(OVERLAY0, join(b, 'var', 'review-ledger.jsonl'))
  cpSync(join(H85, 'exports'), join(b, 'exports'), { recursive: true })
  return b
}
const runCli = (args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', timeout: 30000, windowsHide: true })
const latestReceiptOf = (b) => {
  const idx = readFileSync(join(b, 'receipts', 'index.jsonl'), 'utf8').trim().split(/\r?\n/).filter(Boolean)
  const last = JSON.parse(idx[idx.length - 1])
  return JSON.parse(readFileSync(join(b, 'receipts', last.id + '.json'), 'utf8'))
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

test('H102-1 两轮删→重建（中间零请求）仍 410；不端新快照；重启后载入 S2', async () => {
  const b = tempBase()
  let s = await startServer(b)
  try {
    assert.equal((await fetch(s.base + '/review-export.json')).status, 200)
    // 第 1 轮：CLI 删 all（R1 删 S0）→ 重建 S1（不取数）
    let r = runCli(['--base', b, '--level', 'all', '--confirm', 'DELETE-ALL', '--ack-irreversible', '--operator', 'U5']); assert.equal(r.status, 0, r.stderr)
    const r1 = latestReceiptOf(b)
    writeNewSnap(b, 'H102-S1')
    assert.equal(existsSync(join(b, 'snapshot', 'review-snapshot.json')), true)
    // 第 2 轮：再 CLI 删 all（R2 删 S1）→ 再重建 S2（仍不取数、不重启）
    r = runCli(['--base', b, '--level', 'all', '--confirm', 'DELETE-ALL', '--ack-irreversible', '--operator', 'U5']); assert.equal(r.status, 0, r.stderr)
    const r2 = latestReceiptOf(b); assert.notEqual(r2.id, r1.id)
    assert.equal(r2.targets.some((t) => t.path === 'snapshot/review-snapshot.json'), true)
    writeNewSnap(b, 'H102-S2')
    assert.equal(existsSync(join(b, 'snapshot', 'review-snapshot.json')), true)
    // 首次取数：启动时载入的 S0 已被 R1 删过 → 必须仍是已删态；不能 200 端出 S2，也不回 S0
    const ex = await fetch(s.base + '/review-export.json'); assert.equal(ex.status, 410)
    const et = await ex.text(); assert.match(et, /已删除：数据端点已下线/); assert.match(et, /内存 snapshot 已清空/); assert.match(et, /重启 serve/)
    assert.equal(et.includes('H102-S2'), false); assert.equal(et.includes('H102-S1'), false); for (const k of LEAKS) assert.equal(et.includes(k), false, '410 泄漏 ' + k)
    const home = await fetch(s.base + '/'); assert.equal(home.status, 200); const ht = await home.text()
    assert.match(ht, /本机副本已删/); assert.equal((ht.match(/<article class="row/g) || []).length, 0)
    assert.equal(ht.includes('H102-S2'), false); assert.equal(ht.includes('H102-S1'), false); for (const k of LEAKS) assert.equal(ht.includes(k), false, '/ 泄漏 ' + k)
    const post = await fetch(s.base + '/api/action', { method: 'POST', redirect: 'manual', headers: { Origin: s.base, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ row_id: 'r-153', action: 'confirm', base_version: 1 }).toString() })
    assert.equal(post.status, 410)
    // 重启才载入 S2（不是 S1/旧 S0）
    await s.close(); s = await startServer(b)
    const h2 = await (await fetch(s.base + '/')).text(); assert.equal((h2.match(/<article class="row/g) || []).length, 20)
    assert.match(h2, /H102-S2/); assert.equal(h2.includes('H102-S1'), false); assert.equal(h2.includes('本机副本已删'), false)
    const e2 = await fetch(s.base + '/review-export.json'); assert.equal(e2.status, 200); const j2 = await e2.json(); assert.equal(j2.rows.length, 20); assert.match(JSON.stringify(j2), /H102-S2/)
  } finally { await s.close(); rmSync(b, { recursive: true, force: true }) }
})

test('H102-2 CLI 删后 POST 410、/delete 与 /receipt（H102）；页面删 snapshot 后重建不重启仍已删、重启 overlay 重放 2 条', async () => {
  const b = tempBase()
  let s = await startServer(b)
  try {
    const r = runCli(['--base', b, '--level', 'all', '--confirm', 'DELETE-ALL', '--ack-irreversible', '--operator', 'U5']); assert.equal(r.status, 0, r.stderr)
    const rc = latestReceiptOf(b)
    const post = await fetch(s.base + '/api/action', { method: 'POST', redirect: 'manual', headers: { Origin: s.base, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ row_id: 'r-153', action: 'confirm', base_version: 1 }).toString() })
    assert.equal(post.status, 410)
    const del = await fetch(s.base + '/delete'); assert.equal(del.status, 200); const dt = await del.text()
    assert.match(dt, /真删本机副本/); assert.match(dt, /H85 v0\.9 \/ H102/); assert.match(dt, /真删本机副本 · H102/)
    const rp = await fetch(s.base + '/receipt/' + rc.id); assert.equal(rp.status, 200); const rt = await rp.text()
    assert.match(rt, /真删回执（H102）/); assert.match(rt, /重启 serve/); assert.match(rt, /操作者 U5/); assert.match(rt, /来源 cli/)
    const home = await fetch(s.base + '/'); assert.equal(home.status, 200); const ht = await home.text(); assert.match(ht, /本机副本已删/); assert.match(ht, new RegExp('/receipt/' + rc.id))
  } finally { await s.close(); rmSync(b, { recursive: true, force: true }) }
  // 页面删 snapshot + 重建不重启 → 仍已删；重启后恢复并被 overlay 重放（2 条）
  const b2 = tempBase()
  s = await startServer(b2)
  try {
    const form = (path, data) => fetch(s.base + path, { method: 'POST', redirect: 'manual', headers: { Origin: s.base, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(data).toString() })
    const c = await form('/delete/confirm', { level: 'snapshot', operator: 'U5' }); const nonce = ((await c.text()).match(/name="nonce" value="([^"]+)"/) || [])[1]
    const exec = await form('/delete/execute', { level: 'snapshot', nonce, ack: '1', confirm_text: 'DELETE-SNAPSHOT', operator: 'U5' }); assert.equal(exec.status, 200)
    assert.equal(existsSync(join(b2, 'var', 'review-ledger.jsonl')), true); assert.equal(existsSync(join(b2, 'exports', 'review-export.json')), true)
    writeNewSnap(b2, 'H102-页删重建')
    assert.equal((await fetch(s.base + '/review-export.json')).status, 410)
    const ht = await (await fetch(s.base + '/')).text(); assert.match(ht, /本机副本已删/); assert.match(ht, /snapshot 档/); assert.equal(ht.includes('H102-页删重建'), false)
    await s.close(); s = await startServer(b2)
    const home = await fetch(s.base + '/'); assert.equal(home.status, 200); const h = await home.text(); assert.match(h, /H102-页删重建/)
    const rj = await (await fetch(s.base + '/review-export.json')).json(); assert.equal(rj.overlay_events.length, 2)
  } finally { await s.close(); rmSync(b2, { recursive: true, force: true }) }
  // 文档/版本同步
  const v10 = readFileSync(join(ROOT, 'docs', '记忆账本v10-H102-20261229.md'), 'utf8'); for (const k of ['v0.9', 'H102', 'P2', '两轮', '回执', 'H102 2/2']) assert.ok(v10.includes(k), 'v10 缺 ' + k)
  const v09 = readFileSync(join(ROOT, 'docs', '记忆账本v09-H101-20261229.md'), 'utf8'); assert.match(v09, /U5 复测4/); assert.match(v09, /H102/)
  const v0 = readFileSync(join(ROOT, 'docs', '记忆账本v0-H85-20261229.md'), 'utf8'); assert.match(v0, /v0\.9/); assert.match(v0, /真删入口 v0\.6\+（H99\/H100\/H101\/H102）/)
  const ext = readFileSync(join(ROOT, 'docs', '记忆账本外部试用人-H85-20261229.md'), 'utf8'); assert.match(ext, /v0\.9/); assert.match(ext, /H99–H102/)
  assert.match(readFileSync(join(H85, 'exports', 'review-export.md'), 'utf8'), /# 记忆账本导出（H85 v0\.9 \/ H102）/); assert.match(readFileSync(join(H85, 'review.html'), 'utf8'), /H85 v0\.9/)
  assert.equal(readFileSync(SNAP0, 'utf8').includes('H102-'), false); assert.equal(readFileSync(OVERLAY0, 'utf8').includes('H102-'), false)
})
