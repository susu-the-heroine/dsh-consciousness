/**
 * H102-r2 · H85 v0.9（补丁）：修 U5 复测5 残余 P2 —— 外部重建(不取数)→CLI 删→重建→首取数 200 最新件。
 * 口径：本次启动后只要有一张删过本 base 快照的回执 → 保持已删到重启；纯外部刷新（无回执）仍重载。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
  const b = mkdtempSync(join(tmpdir(), 'h102b-base-'))
  mkdirSync(join(b, 'snapshot'), { recursive: true }); mkdirSync(join(b, 'var'), { recursive: true }); mkdirSync(join(b, 'exports'), { recursive: true })
  cpSync(join(H85, 'snapshot'), join(b, 'snapshot'), { recursive: true })
  cpSync(OVERLAY0, join(b, 'var', 'review-ledger.jsonl'))
  cpSync(join(H85, 'exports'), join(b, 'exports'), { recursive: true })
  return b
}
const runCli = (args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', timeout: 30000, windowsHide: true })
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

test('H102b-1 残余 P2：外部重建(不取数)→CLI 删→重建→首取数仍 410；重启载入 S2', async () => {
  const b = tempBase()
  let s = await startServer(b) // 载入 S0
  try {
    assert.equal((await fetch(s.base + '/review-export.json')).status, 200)
    writeNewSnap(b, 'H102b-S1') // 外部写入 S1，不取数、无回执
    const r = runCli(['--base', b, '--level', 'all', '--confirm', 'DELETE-ALL', '--ack-irreversible', '--operator', 'U5']); assert.equal(r.status, 0, r.stderr)
    writeNewSnap(b, 'H102b-S2') // 再重建 S2
    // 本次启动后有过一张删过快照的回执 → 必须已删态；不能 200 端出 S2，也不能端出 S1/S0
    const ex = await fetch(s.base + '/review-export.json'); assert.equal(ex.status, 410)
    const et = await ex.text(); assert.match(et, /已删除：数据端点已下线/); assert.match(et, /内存 snapshot 已清空/)
    for (const m of ['H102b-S2', 'H102b-S1']) assert.equal(et.includes(m), false, '410 泄漏 ' + m)
    for (const k of LEAKS) assert.equal(et.includes(k), false, '410 泄漏 ' + k)
    const home = await fetch(s.base + '/'); assert.equal(home.status, 200); const ht = await home.text()
    assert.match(ht, /本机副本已删/); assert.equal((ht.match(/<article class="row/g) || []).length, 0); assert.equal(ht.includes('H102b-S2'), false)
    const post = await fetch(s.base + '/api/action', { method: 'POST', redirect: 'manual', headers: { Origin: s.base, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ row_id: 'r-153', action: 'confirm', base_version: 1 }).toString() })
    assert.equal(post.status, 410)
    // 重启后才载入 S2
    await s.close(); s = await startServer(b)
    const h = await (await fetch(s.base + '/')).text(); assert.match(h, /H102b-S2/); assert.equal(h.includes('H102b-S1'), false)
    const e2 = await fetch(s.base + '/review-export.json'); assert.equal(e2.status, 200); const j = await e2.json(); assert.equal(j.rows.length, 20)
  } finally { await s.close(); rmSync(b, { recursive: true, force: true }) }
})

test('H102b-2 纯外部刷新（无回执）仍重载，不被过度拦死', async () => {
  const b = tempBase()
  // 启动前先留一张旧回执（删的是 S0）——旧回执不应拦启动后的外部刷新
  const r = runCli(['--base', b, '--level', 'snapshot', '--confirm', 'DELETE-SNAPSHOT', '--ack-irreversible', '--operator', 'U5']); assert.equal(r.status, 0, r.stderr)
  writeNewSnap(b, 'H102b-启动载入')
  const s = await startServer(b) // 载入 S1（S0 的旧回执在启动前）
  try {
    assert.match(await (await fetch(s.base + '/')).text(), /H102b-启动载入/)
    writeNewSnap(b, 'H102b-外部刷新')
    const ex = await fetch(s.base + '/review-export.json'); assert.equal(ex.status, 200); assert.match(await ex.text(), /H102b-外部刷新/)
    const home = await fetch(s.base + '/'); assert.equal(home.status, 200); assert.match(await home.text(), /H102b-外部刷新/)
  } finally { await s.close(); rmSync(b, { recursive: true, force: true }) }
})
