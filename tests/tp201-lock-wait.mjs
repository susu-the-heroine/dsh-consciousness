#!/usr/bin/env node
/**
 * T-P2-01 · 写锁等待一致性回归（2026-12-31）
 * ============================================
 * 修的是 8 并发 × 5 笔（10k 种子）38/40、2 笔显式 lock-busy 的根因：
 *   store-js.js 把等待写死 3 秒，store.js 却读 C2_LOCK_WAIT_MS。
 * 验证：
 *   1) 默认等待 8 秒（lib/lock-params.js），C2_LOCK_WAIT_MS 可覆盖、有上下限；
 *   2) store-js 的 lockSea 真的按 C2_LOCK_WAIT_MS 等（350ms 返回 lock-busy，不是 3 秒）；
 *   3) store.js 的 writeSea 也按同一个 env 等（拿着锁写 → 350ms 后返回 false，不硬写）；
 *   4) 默认等待 >3 秒：父进程持锁 3.4 秒，子进程不加 env 也能拿到锁（旧 3 秒会拒）；
 *   5) 等不到锁时不写盘、不静默丢（由 3) 的 data.json 未变验证）。
 * 临时 HOME/root；不碰 live。
 *
 * 跑法：node --test tests/tp201-lock-wait.mjs
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'

const P = await import('../lib/paths.js')
const S = await import('../lib/store.js')
const SJ = await import('../lib/store-js.js')
const LP = await import('../lib/lock-params.js')
const HERE = fileURLToPath(new URL('.', import.meta.url))
const CHILD = join(HERE, 'helpers', 'tp201-lock-child.mjs')

const SEA = 'lockwait'
const seaDir = join(P.SEAS_DIR, SEA)
mkdirSync(seaDir, { recursive: true })
writeFileSync(join(seaDir, 'data.json'), JSON.stringify({ version: 3, points: [{ id: 1, title: '锁测试', text: '锁测试。' }], edges: [] }), 'utf8')
writeFileSync(join(seaDir, 'meta.json'), JSON.stringify({ count: 1 }), 'utf8')
function cleanEnv() { delete process.env.C2_LOCK_WAIT_MS }

test('锁等待参数：默认 8s、env 覆盖、上下限', () => {
  cleanEnv()
  assert.equal(LP.DEFAULT_LOCK_WAIT_MS, 8000)
  assert.equal(LP.lockWaitMs({}), 8000)
  assert.equal(LP.lockWaitMs({ C2_LOCK_WAIT_MS: '350' }), 350)
  assert.equal(LP.lockWaitMs({ C2_LOCK_WAIT_MS: '10' }), LP.MIN_LOCK_WAIT_MS)
  assert.equal(LP.lockWaitMs({ C2_LOCK_WAIT_MS: '999999' }), LP.MAX_LOCK_WAIT_MS)
  assert.equal(LP.lockWaitSeconds({ C2_LOCK_WAIT_MS: '8000' }), '8')
})

test('store-js lockSea 按 C2_LOCK_WAIT_MS 等（350ms 返 lock-busy，而不是 3s）', async () => {
  cleanEnv()
  const hold = SJ.lockSea(SEA)
  assert.ok(hold && hold.ok, '先拿到锁')
  let t0 = performance.now()
  process.env.C2_LOCK_WAIT_MS = '350'
  let again = null
  try { again = SJ.lockSea(SEA) } finally { const ms = performance.now() - t0; delete process.env.C2_LOCK_WAIT_MS; try { SJ.unlockSea(hold) } catch {} ; again = again || {}; again._ms = ms }
  assert.equal(again.ok, false, '持锁时第二次抢锁应失败')
  assert.equal(again.code, 'lock-busy', '应给显式 lock-busy（不静默）')
  assert.ok(again._ms >= 300 && again._ms < 2500, `等待应约 350ms（实测 ${again._ms.toFixed(1)}ms）`)
})

test('store.js writeSea 用同一 env：持锁时等 ~350ms 后拒写，盘上数据不变', async () => {
  cleanEnv()
  const before = readFileSync(join(seaDir, 'data.json'), 'utf8')
  const hold = SJ.lockSea(SEA)
  assert.ok(hold && hold.ok)
  process.env.C2_LOCK_WAIT_MS = '350'
  const t0 = performance.now()
  let r
  try {
    r = S.writeSea(SEA, { version: 3, points: [{ id: 1, title: '不该写进去', text: 'x' }], edges: [] }, { backup: false, noDup: true })
  } finally { const ms = performance.now() - t0; delete process.env.C2_LOCK_WAIT_MS; try { SJ.unlockSea(hold) } catch {} ; r = r === undefined ? { _ms: ms } : r }
  assert.equal(r, false, '拿不到锁必须拒写（返回 false）')
  const after = readFileSync(join(seaDir, 'data.json'), 'utf8')
  assert.equal(after, before, '拒写不得改动盘上数据')
})

test('默认等待 >3 秒：父进程持锁 3.4s，子进程不加 env 也能拿到锁（旧 3 秒会拒）', async () => {
  cleanEnv()
  const hold = SJ.lockSea(SEA)
  assert.ok(hold && hold.ok)
  const env = { ...process.env, TP201_SEA: SEA, C2_TEST_ISOLATED: '1' }
  delete env.C2_LOCK_WAIT_MS
  const child = spawn(process.execPath, [CHILD], { cwd: join(HERE, '..'), env, stdio: ['ignore', 'pipe', 'pipe'] })
  let out = '', err = ''
  child.stdout.on('data', (d) => { out += d })
  child.stderr.on('data', (d) => { err += d })
  const exited = new Promise((resolve) => child.on('exit', (code) => resolve(code)))
  await sleep(3400)
  try { SJ.unlockSea(hold) } catch {}
  const code = await exited
  let j = null
  try { j = JSON.parse(String(out).trim().split(/\r?\n/).filter(Boolean).pop()) } catch {}
  assert.equal(code, 0, '子进程 exit 0，stderr=' + err.slice(0, 300))
  assert.ok(j, '子进程应输出 JSON：' + out.slice(0, 300))
  assert.equal(j.ok, true, '默认等待应 >3.4s（实测 ' + j.ms + 'ms）')
  assert.ok(j.ms >= 3200, '子进程确实等过了 3 秒线（实测 ' + j.ms + 'ms）')
  assert.ok(j.ms < 8000, '不应等满默认 8 秒上限（实测 ' + j.ms + 'ms）')
})
