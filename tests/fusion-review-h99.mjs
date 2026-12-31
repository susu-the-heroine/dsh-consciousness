/**
 * H99 · H85 v0.6 真删入口 + 回执（只删本机 snapshot/、var/review-ledger.jsonl、exports/）
 * 两档：snapshot（可重建）/ all（快照+overlay+exports）；二次确认；回执含时间/对象/sha/不可恢复/操作者/来源；
 * 绝不删 live/installed/源库；测试只在 temp 副本，不真删主快照；四动作/20 行/derived 保留。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assertSafeBase, performLocalDelete, inspectDeleteTargets, H99_LEVELS } from '../experiments/review-ledger-h85/lib/delete-local.mjs'
import { createReviewServer } from '../experiments/review-ledger-h85/serve.mjs'

const HERE = dirname(fileURLToPath(import.meta.url)); const ROOT = resolve(HERE, '..')
const H85 = join(ROOT, 'experiments', 'review-ledger-h85')
const CLI = join(H85, 'delete-local.mjs')
const MAIN_SNAP = join(H85, 'snapshot', 'review-snapshot.json')
const MAIN_OVERLAY = join(H85, 'var', 'review-ledger.jsonl')
const LIVE_DATA = 'C:/Users/Administrator/.dsh/consciousness/seas/main/data.json'
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex')
const mainHashes = { snap: sha(MAIN_SNAP), overlay: sha(MAIN_OVERLAY), live: existsSync(LIVE_DATA) ? sha(LIVE_DATA) : null }

function tempBase() {
  const b = mkdtempSync(join(tmpdir(), 'h99-base-'))
  mkdirSync(join(b, 'snapshot'), { recursive: true }); mkdirSync(join(b, 'var'), { recursive: true }); mkdirSync(join(b, 'exports'), { recursive: true })
  cpSync(join(H85, 'snapshot'), join(b, 'snapshot'), { recursive: true })
  cpSync(MAIN_OVERLAY, join(b, 'var', 'review-ledger.jsonl'))
  cpSync(join(H85, 'exports'), join(b, 'exports'), { recursive: true })
  return b
}
function runCli(args) { return spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', timeout: 30000, windowsHide: true }) }
const receiptOf = (b) => { const dir = join(b, 'receipts'); const ids = readdirSync(dir).filter((f) => f.endsWith('.json') && f.startsWith('H99-')); return JSON.parse(readFileSync(join(dir, ids[0]), 'utf8')) }

test('H99-1 CLI 两档 + 回执 + 二次确认：snapshot 只删快照；all 删快照+overlay+exports；主快照/live 不动', () => {
  assert.equal(H99_LEVELS.snapshot.confirm, 'DELETE-SNAPSHOT'); assert.equal(H99_LEVELS.all.confirm, 'DELETE-ALL')
  // 档1：删快照（可重建）
  const b1 = tempBase()
  try {
    const r1 = runCli(['--base', b1, '--level', 'snapshot', '--confirm', 'DELETE-SNAPSHOT', '--ack-irreversible', '--operator', 'U5'])
    assert.equal(r1.status, 0, r1.stderr); const j1 = JSON.parse(r1.stdout); assert.equal(j1.ok, true)
    assert.equal(existsSync(join(b1, 'snapshot', 'review-snapshot.json')), false); assert.equal(existsSync(join(b1, 'snapshot', 'manifest.json')), false); assert.equal(existsSync(join(b1, 'snapshot')), false)
    assert.equal(existsSync(join(b1, 'var', 'review-ledger.jsonl')), true); assert.equal(existsSync(join(b1, 'exports', 'review-export.json')), true); assert.equal(existsSync(join(b1, 'exports', 'review-export.md')), true)
    const rc1 = receiptOf(b1); assert.equal(rc1.level, 'snapshot'); assert.equal(rc1.operator, 'U5'); assert.equal(rc1.source, 'cli'); assert.match(rc1.at, /^\d{4}-\d{2}-\d{2}T/); assert.equal(rc1.irreversible, true); assert.equal(rc1.rebuildable, 'snapshot-only'); assert.match(rc1.statement, /不可恢复/); assert.match(rc1.statement, /未动 live\/installed\/源库/); assert.equal(rc1.safety.live_touched, false); assert.equal(rc1.safety.installed_touched, false); assert.equal(rc1.safety.source_db_touched, false); assert.equal(rc1.remaining.snapshot, false); assert.equal(rc1.remaining.overlay, true); assert.equal(rc1.remaining.exports, true)
    const tSnap = rc1.targets.find((t) => t.path === 'snapshot/review-snapshot.json'); assert.equal(tSnap.existed, true); assert.match(tSnap.sha256, /^[0-9a-f]{64}$/); assert.ok(tSnap.bytes > 1000)
    assert.match(rc1.confirmation.method, /--ack-irreversible/); assert.equal(rc1.confirmation.two_step, true); assert.equal(rc1.confirmation.ack, true)
    // 回执文件/索引保留；receipt 自身不在删除对象
    assert.equal(existsSync(join(b1, 'receipts', rc1.id + '.json')), true); assert.equal(existsSync(join(b1, 'receipts', rc1.id + '.md')), true); assert.equal(existsSync(join(b1, 'receipts', 'index.jsonl')), true)
    assert.equal(rc1.deleted_files.includes('snapshot/review-snapshot.json'), true)
  } finally { rmSync(b1, { recursive: true, force: true }) }
  // 档2：删全部
  const b2 = tempBase()
  try {
    const r2 = runCli(['--base', b2, '--level', 'all', '--confirm', 'DELETE-ALL', '--ack-irreversible', '--operator', 'U5'])
    assert.equal(r2.status, 0, r2.stderr)
    for (const p of ['snapshot/review-snapshot.json', 'snapshot/manifest.json', 'var/review-ledger.jsonl', 'exports/review-export.json', 'exports/review-export.md']) assert.equal(existsSync(join(b2, p)), false, p + ' 应已删')
    assert.equal(existsSync(join(b2, 'snapshot')), false); assert.equal(existsSync(join(b2, 'exports')), false)
    assert.equal(existsSync(join(b2, 'receipts', 'index.jsonl')), true)
    const rc2 = receiptOf(b2); assert.equal(rc2.level, 'all'); assert.equal(rc2.irreversible, true); assert.match(rc2.statement, /快照\+overlay\+exports/); assert.match(rc2.statement, /overlay 不可恢复/); assert.equal(rc2.remaining.snapshot, false); assert.equal(rc2.remaining.overlay, false); assert.equal(rc2.remaining.exports, false)
    for (const p of ['snapshot/review-snapshot.json', 'var/review-ledger.jsonl', 'exports/review-export.md']) { const t = rc2.targets.find((x) => x.path === p); assert.equal(t.existed, true, p + ' 回执缺'); assert.match(t.sha256, /^[0-9a-f]{64}$/); assert.ok(t.bytes > 0); assert.equal(rc2.deleted_files.includes(p), true) }
  } finally { rmSync(b2, { recursive: true, force: true }) }
  // 二次确认/确认串/安全 base：不满足就拒绝且不删
  const b3 = tempBase()
  try {
    const noAck = runCli(['--base', b3, '--level', 'all', '--confirm', 'DELETE-ALL']); assert.notEqual(noAck.status, 0); assert.match(noAck.stderr, /ack-irreversible/); assert.equal(existsSync(join(b3, 'snapshot', 'review-snapshot.json')), true)
    const badStr = runCli(['--base', b3, '--level', 'all', '--confirm', 'delete', '--ack-irreversible']); assert.notEqual(badStr.status, 0); assert.match(badStr.stderr, /确认串不符/); assert.equal(existsSync(join(b3, 'snapshot', 'review-snapshot.json')), true); assert.equal(existsSync(join(b3, 'receipts')), false)
    assert.throws(() => assertSafeBase(join(b3, '.dsh', 'consciousness', 'seas', 'main')), /拒绝：base 不能指向 live\/源库/)
    assert.throws(() => performLocalDelete({ baseDir: b3, level: 'all', confirmText: 'WRONG', ack: true }), /确认串不符/)
    assert.equal(existsSync(join(b3, 'snapshot', 'review-snapshot.json')), true)
  } finally { rmSync(b3, { recursive: true, force: true }) }
  // 主快照/overlay/live 未动
  assert.equal(sha(MAIN_SNAP), mainHashes.snap); assert.equal(sha(MAIN_OVERLAY), mainHashes.overlay); if (mainHashes.live) assert.equal(sha(LIVE_DATA), mainHashes.live)
})

test('H99-2 页面入口：/delete → 二次确认页（确认串+勾选+nonce）→ 执行；无 nonce/错串/未勾选不删；回执页/JSON；不动 main/live', async () => {
  const b = tempBase()
  const app = createReviewServer({ snapshotPath: join(b, 'snapshot', 'review-snapshot.json'), overlayPath: join(b, 'var', 'review-ledger.jsonl'), baseDir: b })
  await new Promise((res) => app.server.listen(0, '127.0.0.1', res)); const base = 'http://127.0.0.1:' + app.server.address().port
  const form = (path, data) => fetch(base + path, { method: 'POST', redirect: 'manual', headers: { Origin: base, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(data).toString() })
  try {
    const home = await (await fetch(base + '/')).text()
    assert.match(home, /H85 v0\.[6-9]/); assert.match(home, /href="\/delete"/); assert.match(home, /id="derived-view"/); assert.equal((home.match(/<article class="row/g) || []).length, 20); assert.match(home, /四动作/)
    const choose = await (await fetch(base + '/delete')).text()
    assert.match(choose, /记本机副本 · H99|真删本机副本/); assert.match(choose, /删快照（可重建）/); assert.match(choose, /删全部（快照\+overlay\+exports）/); assert.match(choose, /绝不删 live \/ installed \/ 源库/); assert.match(choose, /两段确认/); assert.match(choose, /DELETE-SNAPSHOT/); assert.match(choose, /DELETE-ALL/)
    // 第一步：选 all → 确认页（不删）
    const c = await form('/delete/confirm', { level: 'all', operator: 'U5' }); assert.equal(c.status, 200); const ch = await c.text()
    const nonce = (ch.match(/name="nonce" value="([^"]+)"/) || [])[1]; assert.ok(nonce, '缺 nonce'); assert.match(ch, /二次确认：删全部/); assert.match(ch, /DELETE-ALL/); assert.match(ch, /name="ack"/); assert.match(ch, /sha256 [0-9a-f]{64}/); assert.match(ch, /不会触碰 live \/ installed \/ 源库/)
    assert.equal(existsSync(join(b, 'snapshot', 'review-snapshot.json')), true)
    // 直接 execute（无 nonce）→ 400 不删
    const direct = await form('/delete/execute', { level: 'all', ack: '1', confirm_text: 'DELETE-ALL', operator: 'U5' }); assert.equal(direct.status, 400); assert.match(await direct.text(), /确认已失效|不匹配/); assert.equal(existsSync(join(b, 'snapshot', 'review-snapshot.json')), true)
    // 缺勾选 → 400 不删
    const noAck = await form('/delete/execute', { level: 'all', nonce, confirm_text: 'DELETE-ALL', operator: 'U5' }); assert.equal(noAck.status, 400); assert.match(await noAck.text(), /勾选/); assert.equal(existsSync(join(b, 'snapshot', 'review-snapshot.json')), true)
    // 错确认串 → 400 不删
    const bad = await form('/delete/execute', { level: 'all', nonce, ack: '1', confirm_text: 'delete-all', operator: 'U5' }); assert.equal(bad.status, 400); assert.match(await bad.text(), /确认串不符/); assert.equal(existsSync(join(b, 'snapshot', 'review-snapshot.json')), true)
    // 正确：nonce + 勾选 + 确认串 → 执行 + 回执页
    const ok = await form('/delete/execute', { level: 'all', nonce, ack: '1', confirm_text: 'DELETE-ALL', operator: 'U5' }); assert.equal(ok.status, 200); const rh = await ok.text()
    assert.match(rh, /真删回执（H102）/); assert.match(rh, /已执行：删全部/); assert.match(rh, /不可恢复声明/); assert.match(rh, /未触碰：<\/b>live=false；installed=false；源库=false|live=false/); assert.match(rh, /操作者 U5/); assert.match(rh, /来源 page/); assert.match(rh, /sha256 [0-9a-f]{64}/); assert.match(rh, /receipts\/H99-/)
    for (const p of ['snapshot/review-snapshot.json', 'var/review-ledger.jsonl', 'exports/review-export.json', 'exports/review-export.md']) assert.equal(existsSync(join(b, p)), false, p + ' 应已删')
    const rc = receiptOf(b); assert.equal(rc.source, 'page'); assert.equal(rc.operator, 'U5'); assert.equal(rc.level, 'all'); assert.equal(rc.irreversible, true); assert.match(rc.confirmation.method, /two-step/); assert.equal(rc.safety.live_touched, false); assert.equal(rc.safety.installed_touched, false); assert.equal(rc.safety.source_db_touched, false); assert.match(rc.at, /^\d{4}-\d{2}-\d{2}T/); assert.match(rc.statement, /不可恢复/); assert.match(rc.statement, /未动 live\/installed\/源库/)
    assert.equal(existsSync(join(b, 'receipts', rc.id + '.json')), true); assert.equal(existsSync(join(b, 'receipts', rc.id + '.md')), true)
    // 删后主页面不再展示旧数据（提示已删）
    const after = await (await fetch(base + '/')).text(); assert.match(after, /本机副本已删|本机快照\/副本已删除/); assert.equal((after.match(/<article class="row/g) || []).length, 0)
    // 再次 execute 同 nonce 应失败（一次性）
    const replay = await form('/delete/execute', { level: 'all', nonce, ack: '1', confirm_text: 'DELETE-ALL', operator: 'U5' }); assert.equal(replay.status, 400)
  } finally { await new Promise((res) => app.server.close(res)); rmSync(b, { recursive: true, force: true }) }
  // main / live 未动
  assert.equal(sha(MAIN_SNAP), mainHashes.snap); assert.equal(sha(MAIN_OVERLAY), mainHashes.overlay); if (mainHashes.live) assert.equal(sha(LIVE_DATA), mainHashes.live)
})
