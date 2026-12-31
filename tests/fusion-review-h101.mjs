/**
 * H101 · H85 v0.8：修 U5 复测3 P1 —— CLI 删后运行中服务未清内存 / 重建不重启回旧内存。
 * H101-1：CLI 删 all（运行中）→ 410、不泄漏；重建新快照不重启 → 仍已删、不回旧内存；重启后载入新快照。
 * H101-2：CLI 删 + 请求前重建（服务没观察到文件缺失）→ 仍 410；页面删 snapshot + 重建不重启 → 仍已删；文档/版本同步。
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
  const b = mkdtempSync(join(tmpdir(), 'h101-base-'))
  mkdirSync(join(b, 'snapshot'), { recursive: true }); mkdirSync(join(b, 'var'), { recursive: true }); mkdirSync(join(b, 'exports'), { recursive: true })
  cpSync(join(H85, 'snapshot'), join(b, 'snapshot'), { recursive: true })
  cpSync(OVERLAY0, join(b, 'var', 'review-ledger.jsonl'))
  cpSync(join(H85, 'exports'), join(b, 'exports'), { recursive: true })
  return b
}
const runCli = (args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', timeout: 30000, windowsHide: true })
const latestReceiptOf = (b) => { const dir = join(b, 'receipts'); const ids = readdirSync(dir).filter((f) => f.endsWith('.json') && f.startsWith('H99-')); return JSON.parse(readFileSync(join(dir, ids[ids.length - 1]), 'utf8')) }
/** 在副本里写一份“重建”的新快照：改一行标题当标记，供断言旧内存/新内存。 */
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

test('H101-1 CLI 删 all 后清内存/已删态；重建不重启不回旧内存；重启后载入新快照', async () => {
  const b = tempBase()
  let s = await startServer(b)
  try {
    assert.equal((await fetch(s.base + '/review-export.json')).status, 200)
    const r = runCli(['--base', b, '--level', 'all', '--confirm', 'DELETE-ALL', '--ack-irreversible', '--operator', 'U5'])
    assert.equal(r.status, 0, r.stderr)
    // CLI 运行中删：立即 410、无旧数据；提示如实说内存已清空（页面删与 CLI 删都进入已删态）
    const ex = await fetch(s.base + '/review-export.json'); assert.equal(ex.status, 410)
    const et = await ex.text(); assert.match(et, /已删除：数据端点已下线/); assert.match(et, /内存 snapshot 已清空/); assert.match(et, /页面删与 CLI 删/); assert.match(et, /重启 serve/); for (const k of LEAKS) assert.equal(et.includes(k), false, '410 泄漏 ' + k)
    for (const p of ['/export.json', '/review-export.md', '/export.md']) { const rr = await fetch(s.base + p); assert.equal(rr.status, 410, p); const rt = await rr.text(); for (const k of LEAKS) assert.equal(rt.includes(k), false, p + ' 泄漏 ' + k) }
    const home = await fetch(s.base + '/'); assert.equal(home.status, 200); const ht = await home.text()
    assert.match(ht, /本机副本已删/); assert.match(ht, /内存 snapshot 已清空/); assert.match(ht, /页面删与 CLI 删/); assert.match(ht, /重启 serve/)
    assert.equal((ht.match(/<article class="row/g) || []).length, 0); for (const k of LEAKS) assert.equal(ht.includes(k), false, '/ 泄漏 ' + k)
    const receipt = latestReceiptOf(b); assert.equal(receipt.source, 'cli'); assert.match(receipt.rebuild, /CLI 删同样|页面删\/CLI 删同样|立即清内存/); assert.match(receipt.rebuild, /重启 serve/)
    // 重建新快照但不重启：仍进入已删态，不把旧内存端出来，也不把新数据端出来
    writeNewSnap(b, 'H101新快照')
    assert.equal(existsSync(join(b, 'snapshot', 'review-snapshot.json')), true)
    const ex2 = await fetch(s.base + '/review-export.json'); assert.equal(ex2.status, 410); assert.equal((await ex2.text()).includes('H101新快照'), false)
    const home2 = await fetch(s.base + '/'); assert.equal(home2.status, 200); const h2 = await home2.text()
    assert.match(h2, /本机副本已删/); assert.equal(h2.includes('H101新快照'), false); for (const k of LEAKS) assert.equal(h2.includes(k), false, '/ 重建后泄漏 ' + k)
    // 收掉旧进程，重启 serve 才恢复（并载入新快照，不是旧内存）
    await s.close()
    s = await startServer(b)
    const home3 = await fetch(s.base + '/'); assert.equal(home3.status, 200); const h3 = await home3.text()
    assert.match(h3, /H101新快照/); assert.match(h3, /H85 v0\.9/); assert.equal(h3.includes('本机副本已删'), false)
    const ex3 = await fetch(s.base + '/review-export.json'); assert.equal(ex3.status, 200); assert.match(await ex3.text(), /H101新快照/)
  } finally { await s.close(); rmSync(b, { recursive: true, force: true }) }
})

test('H101-2 删+请求前重建仍 410；页面删后重建不重启仍已删；文档/版本同步', async () => {
  // CLI 删 + 请求前重建（服务没机会观察到 snapshot 缺失）：靠“回执删的正是启动载入的那份 sha”识别，仍 410
  const b = tempBase()
  let s = await startServer(b)
  try {
    const r = runCli(['--base', b, '--level', 'all', '--confirm', 'DELETE-ALL', '--ack-irreversible', '--operator', 'U5']); assert.equal(r.status, 0, r.stderr)
    writeNewSnap(b, 'H101隐重建')
    const ex = await fetch(s.base + '/review-export.json'); assert.equal(ex.status, 410)
    const t = await ex.text(); assert.match(t, /内存 snapshot 已清空/); assert.equal(t.includes('H101隐重建'), false); for (const k of LEAKS) assert.equal(t.includes(k), false, '泄漏 ' + k)
    const home = await fetch(s.base + '/'); assert.equal(home.status, 200); const ht = await home.text(); assert.match(ht, /本机副本已删/); assert.equal(ht.includes('H101隐重建'), false)
    await s.close(); s = await startServer(b)
    assert.match(await (await fetch(s.base + '/')).text(), /H101隐重建/)
  } finally { await s.close(); rmSync(b, { recursive: true, force: true }) }
  // 页面删 snapshot 档 + 重建不重启：仍已删（deletedState 粘住），重启后才回
  const b2 = tempBase()
  s = await startServer(b2)
  try {
    const form = (path, data) => fetch(s.base + path, { method: 'POST', redirect: 'manual', headers: { Origin: s.base, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(data).toString() })
    const c = await form('/delete/confirm', { level: 'snapshot', operator: 'U5' }); const nonce = ((await c.text()).match(/name="nonce" value="([^"]+)"/) || [])[1]
    const exec = await form('/delete/execute', { level: 'snapshot', nonce, ack: '1', confirm_text: 'DELETE-SNAPSHOT', operator: 'U5' }); assert.equal(exec.status, 200)
    writeNewSnap(b2, 'H101页删重建')
    const ex = await fetch(s.base + '/review-export.json'); assert.equal(ex.status, 410)
    const home = await fetch(s.base + '/'); const ht = await home.text(); assert.match(ht, /本机副本已删/); assert.match(ht, /snapshot 档/); assert.equal(ht.includes('H101页删重建'), false)
    await s.close(); s = await startServer(b2)
    assert.match(await (await fetch(s.base + '/')).text(), /H101页删重建/)
  } finally { await s.close(); rmSync(b2, { recursive: true, force: true }) }
  // 文档/版本同步
  const v09 = readFileSync(join(ROOT, 'docs', '记忆账本v09-H101-20261229.md'), 'utf8'); for (const k of ['v0.8', 'H101', 'P1', 'CLI', '内存', '重建', '重启 serve', 'H101 2/2']) assert.ok(v09.includes(k), 'v09 缺 ' + k)
  const v08 = readFileSync(join(ROOT, 'docs', '记忆账本v08-H100-20261229.md'), 'utf8'); assert.match(v08, /U5 复测3/); assert.match(v08, /H101/)
  const v07 = readFileSync(join(ROOT, 'docs', '记忆账本v07-H99-20261229.md'), 'utf8'); assert.match(v07, /H101/); assert.match(v07, /U5 复测2.*H100/)
  const v0 = readFileSync(join(ROOT, 'docs', '记忆账本v0-H85-20261229.md'), 'utf8'); assert.match(v0, /v0\.9/); assert.match(v0, /真删入口 v0\.6\+（H99\/H100\/H101\/H102）/); assert.match(v0, /CLI 删/)
  assert.match(readFileSync(join(H85, 'exports', 'review-export.md'), 'utf8'), /# 记忆账本导出（H85 v0\.9 \/ H102）/); assert.match(readFileSync(join(H85, 'review.html'), 'utf8'), /H85 v0\.9/)
  const ext = readFileSync(join(ROOT, 'docs', '记忆账本外部试用人-H85-20261229.md'), 'utf8'); assert.match(ext, /v0\.9/); assert.match(ext, /H99–H102/)
  assert.equal(existsSync(SNAP0), true); assert.equal(existsSync(OVERLAY0), true)
})
