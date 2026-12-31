/**
 * H100 · H85 v0.7：修 U5 复测2 P0（删 all 后运行中服务仍导出旧 20 行）+ P1。
 * P0：deletedState/删后所有取数端点（/review-export.json|md、/export.*、/api/action）→ 410；/ 与 /delete 仍 200；清内存 snapshot。
 * P1：提示分档；重建需重启 serve；提示带回执号/链接；assertSafeBase 拒 .dsh/consciousness-seas；CLI 无对象拒绝且不写回执；回执补 base；文档/版本同步。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assertSafeBase } from '../experiments/review-ledger-h85/lib/delete-local.mjs'
import { createReviewServer } from '../experiments/review-ledger-h85/serve.mjs'

const HERE = dirname(fileURLToPath(import.meta.url)); const ROOT = resolve(HERE, '..')
const H85 = join(ROOT, 'experiments', 'review-ledger-h85')
const CLI = join(H85, 'delete-local.mjs')
const SNAP0 = join(H85, 'snapshot', 'review-snapshot.json')
const OVERLAY0 = join(H85, 'var', 'review-ledger.jsonl')
function tempBase() {
  const b = mkdtempSync(join(tmpdir(), 'h100-base-'))
  mkdirSync(join(b, 'snapshot'), { recursive: true }); mkdirSync(join(b, 'var'), { recursive: true }); mkdirSync(join(b, 'exports'), { recursive: true })
  cpSync(join(H85, 'snapshot'), join(b, 'snapshot'), { recursive: true })
  cpSync(OVERLAY0, join(b, 'var', 'review-ledger.jsonl'))
  cpSync(join(H85, 'exports'), join(b, 'exports'), { recursive: true })
  return b
}
const runCli = (args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', timeout: 30000, windowsHide: true })
const latestReceiptOf = (b) => { const dir = join(b, 'receipts'); const ids = readdirSync(dir).filter((f) => f.endsWith('.json') && f.startsWith('H99-')); return JSON.parse(readFileSync(join(dir, ids[ids.length - 1]), 'utf8')) }

async function withServer(b, fn) {
  const app = createReviewServer({ snapshotPath: join(b, 'snapshot', 'review-snapshot.json'), overlayPath: join(b, 'var', 'review-ledger.jsonl'), baseDir: b })
  await new Promise((res) => app.server.listen(0, '127.0.0.1', res)); const base = 'http://127.0.0.1:' + app.server.address().port
  const form = (path, data) => fetch(base + path, { method: 'POST', redirect: 'manual', headers: { Origin: base, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(data).toString() })
  try { await fn({ base, form }) } finally { await new Promise((res) => app.server.close(res)) }
}

test('H100-1 P0：页面删 all 后导出/API 立即 410、无旧 20 行；/ 与 /delete 200；提示带回执链接；snapshot 档不写 overlay 不可恢复', async () => {
  // ---- all 档 ----
  const b = tempBase()
  try {
    await withServer(b, async ({ base, form }) => {
      // 删前导出可用（证明不是本来就 404）
      for (const p of ['/review-export.json', '/export.json', '/review-export.md', '/export.md']) { const r = await fetch(base + p); assert.equal(r.status, 200, p + ' 删前应 200') }
      const c = await form('/delete/confirm', { level: 'all', operator: 'U5' }); const nonce = ((await c.text()).match(/name="nonce" value="([^"]+)"/) || [])[1]
      const ex = await form('/delete/execute', { level: 'all', nonce, ack: '1', confirm_text: 'DELETE-ALL', operator: 'U5' }); assert.equal(ex.status, 200)
      const receipt = latestReceiptOf(b); assert.equal(receipt.level, 'all'); assert.equal(receipt.base, b)
      // P0：所有取数端点 410；响应不含旧数据
      for (const p of ['/review-export.json', '/export.json', '/review-export.md', '/export.md']) {
        const r = await fetch(base + p); assert.equal(r.status, 410, p + ' 删后应 410'); const t = await r.text(); assert.match(t, /已删除：数据端点已下线/); for (const leak of ['r-1088', '融资条款', 'cql = 重启', '本名的重量']) assert.equal(t.includes(leak), false, p + ' 泄漏 ' + leak)
      }
      // 写入口也下线
      const post = await form('/api/action', { row_id: 'r-153', action: 'confirm', base_version: 1 }); assert.equal(post.status, 410)
      // / 与 /delete 仍 200；/ 不展示旧 20 行；提示带回执号/链接
      const home = await fetch(base + '/'); assert.equal(home.status, 200); const ht = await home.text()
      assert.match(ht, /本机副本已删/); assert.equal((ht.match(/<article class="row/g) || []).length, 0); for (const leak of ['r-1088', '融资条款', '本名的重量', 'r-141-142']) assert.equal(ht.includes(leak), false, '/ 泄漏 ' + leak)
      assert.match(ht, new RegExp('/receipt/' + receipt.id)); assert.match(ht, new RegExp(receipt.id)); assert.match(ht, /all 档/); assert.match(ht, /不可恢复/); assert.match(ht, /重启 serve/); assert.match(ht, /内存 snapshot 已清空/)
      const del = await fetch(base + '/delete'); assert.equal(del.status, 200); assert.match(await del.text(), /真删本机副本/)
      // 回执链接 200
      const rp = await fetch(base + '/receipt/' + receipt.id); assert.equal(rp.status, 200); const rt = await rp.text(); assert.match(rt, /真删回执（H102）/); assert.match(rt, /不可恢复声明/); assert.match(rt, /重启 serve/); assert.match(rt, /sha256 [0-9a-f]{64}/); assert.match(rt, /操作者 U5/); assert.match(rt, /来源 page/)
      // 重建后仍需重启 serve：重建文件+再 build 也不在当前进程自动恢复（当前进程仍 410）
      assert.equal(existsSync(join(b, 'snapshot', 'review-snapshot.json')), false)
    })
  } finally { rmSync(b, { recursive: true, force: true }) }
  // ---- snapshot 档：提示不写“overlay 不可恢复”，导出仍 410 ----
  const b2 = tempBase()
  try {
    await withServer(b2, async ({ base, form }) => {
      const c = await form('/delete/confirm', { level: 'snapshot', operator: 'U5' }); const nonce = ((await c.text()).match(/name="nonce" value="([^"]+)"/) || [])[1]
      const ex = await form('/delete/execute', { level: 'snapshot', nonce, ack: '1', confirm_text: 'DELETE-SNAPSHOT', operator: 'U5' }); assert.equal(ex.status, 200)
      const receipt = latestReceiptOf(b2); assert.equal(receipt.level, 'snapshot'); assert.equal(receipt.remaining.overlay, true); assert.equal(receipt.remaining.exports, true)
      assert.equal(existsSync(join(b2, 'var', 'review-ledger.jsonl')), true); assert.equal(existsSync(join(b2, 'exports', 'review-export.json')), true)
      const home = await fetch(base + '/'); assert.equal(home.status, 200); const ht = await home.text()
      assert.match(ht, /snapshot 档/); assert.match(ht, /overlay 与 exports 仍保留/); assert.match(ht, /不适用“overlay 不可恢复”/); assert.equal(ht.includes('快照+overlay+exports（all 档）已删'), false)
      assert.match(ht, /重启 serve/); assert.match(ht, new RegExp('/receipt/' + receipt.id)); assert.match(ht, /内存 snapshot 已清空/)
      // snapshot 档也立即下线取数端点（即使 exports 文件还在）
      for (const p of ['/review-export.json', '/export.json', '/review-export.md', '/export.md']) assert.equal((await fetch(base + p)).status, 410, p)
      const rp = await fetch(base + '/receipt/' + receipt.id); assert.equal(rp.status, 200); assert.match(await rp.text(), /overlay\/exports 保留/)
    })
  } finally { rmSync(b2, { recursive: true, force: true }) }
})

test('H100-2 P1：CLI 删后运行中服务也 410（文件缺失检测）；无对象拒绝不写回执；回执 base；safe base 拒 legacy；文档版本同步', async () => {
  // CLI 在服务运行中删 all：服务靠 snapshot 文件缺失识别，导出 410、/ 提示带回执链接
  const b = tempBase()
  try {
    await withServer(b, async ({ base }) => {
      assert.equal((await fetch(base + '/review-export.json')).status, 200)
      const r = runCli(['--base', b, '--level', 'all', '--confirm', 'DELETE-ALL', '--ack-irreversible', '--operator', 'U5'])
      assert.equal(r.status, 0, r.stderr)
      const ex = await fetch(base + '/review-export.json'); assert.equal(ex.status, 410); assert.equal((await ex.text()).includes('融资条款'), false)
      const home = await fetch(base + '/'); assert.equal(home.status, 200); const ht = await home.text(); assert.match(ht, /本机副本已删/); assert.match(ht, /\/receipt\/H99-/); assert.match(ht, /重启 serve/)
      assert.equal((await fetch(base + '/export.md')).status, 410)
    })
  } finally { rmSync(b, { recursive: true, force: true }) }
  // CLI 无对象：拒绝、不写回执（空目录 + 删后重跑）
  const empty = mkdtempSync(join(tmpdir(), 'h100-empty-'))
  try {
    const r0 = runCli(['--base', empty, '--level', 'all', '--confirm', 'DELETE-ALL', '--ack-irreversible', '--operator', 'U5'])
    assert.notEqual(r0.status, 0); assert.match(r0.stderr, /删除对象不存在/); assert.equal(existsSync(join(empty, 'receipts')), false)
  } finally { rmSync(empty, { recursive: true, force: true }) }
  const b2 = tempBase()
  try {
    const first = runCli(['--base', b2, '--level', 'snapshot', '--confirm', 'DELETE-SNAPSHOT', '--ack-irreversible', '--operator', 'U5']); assert.equal(first.status, 0, first.stderr)
    const rc = latestReceiptOf(b2); assert.equal(rc.base, b2); const n1 = readdirSync(join(b2, 'receipts')).filter((f) => f.endsWith('.json')).length
    const second = runCli(['--base', b2, '--level', 'snapshot', '--confirm', 'DELETE-SNAPSHOT', '--ack-irreversible', '--operator', 'U5']); assert.notEqual(second.status, 0); assert.match(second.stderr, /删除对象不存在/)
    const n2 = readdirSync(join(b2, 'receipts')).filter((f) => f.endsWith('.json')).length; assert.equal(n2, n1, '无对象不应新增回执')
  } finally { rmSync(b2, { recursive: true, force: true }) }
  // P1④：legacy 源根 .dsh/consciousness-seas 与统一拒绝文案
  for (const p of ['.dsh/consciousness/seas/main', '.dsh/consciousness-seas/main', '.dsh/consciousness-seas', '.dsh/seas/main', 'node_modules/x', 'installed/x']) {
    assert.throws(() => assertSafeBase(join('C:/Users/Administrator', p)), /拒绝：base 不能指向 live\/源库或安装目录.*未删除/, p)
  }
  assert.equal(assertSafeBase(join(tmpdir(), 'x')), resolve(join(tmpdir(), 'x')))
  // 文档/版本同步
  const v0 = readFileSync(join(ROOT, 'docs', '记忆账本v0-H85-20261229.md'), 'utf8')
  assert.match(v0, /v0\.9/); assert.equal(v0.includes('真删入口下一版'), false); assert.match(v0, /真删入口 v0\.6\+（H99\/H100\/H101\/H102）/); assert.match(v0, /delete-local\.mjs/); assert.match(v0, /lib\/delete-local\.mjs/); assert.match(v0, /receipts\//)
  const v07 = readFileSync(join(ROOT, 'docs', '记忆账本v07-H99-20261229.md'), 'utf8'); assert.equal(v07.includes('8785 未杀，需重启'), false); assert.match(v07, /U5 复测2.*H100/)
  const v08 = readFileSync(join(ROOT, 'docs', '记忆账本v08-H100-20261229.md'), 'utf8'); for (const k of ['v0.7', 'P0', '410', 'deletedState', '内存 snapshot', '回执', '重启 serve', 'consciousness-seas', '无对象', 'base', 'H100 2/2']) assert.ok(v08.includes(k), 'v08 缺 ' + k)
  assert.match(readFileSync(join(H85, 'exports', 'review-export.md'), 'utf8'), /# 记忆账本导出（H85 v0\.9 \/ H102）/); assert.match(readFileSync(join(H85, 'review.html'), 'utf8'), /H85 v0\.9/)
  // 主快照未被测试删除
  assert.equal(existsSync(SNAP0), true); assert.equal(existsSync(OVERLAY0), true)
})
