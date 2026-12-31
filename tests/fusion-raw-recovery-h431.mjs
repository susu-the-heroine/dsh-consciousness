/** H431（R-P2-06）：raw 半截尾行自动修复；6 进程并发追加 72 条不混、verifyRaw 通过。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { appendFileSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { spawn } from 'node:child_process'
import { appendRaw, verifyRaw, rawDir, rawFileFor, readRaw } from '../lib/evidence.js'

test('H431：半截尾行被自动截掉，后续追加链完整、verifyRaw 通过', () => {
  const r1 = appendRaw('main', 'user', '第一条：他决定开始跑步。')
  assert.ok(r1 && r1.line >= 1)
  const f = rawFileFor('main', Date.now())
  appendFileSync(f.path, '{"at":1,"who":"user","text":"被杀在半截', 'utf8')
  const r2 = appendRaw('main', 'user', '第二条：他今天跑了五公里。')
  assert.ok(r2 && r2.line === r1.line + 1, '半截行没被修掉：' + JSON.stringify(r2))
  const v = verifyRaw('main')
  assert.equal(v.ok, true, 'verifyRaw 没过：' + JSON.stringify({ bad: v.problems.slice(0, 3), forks: v.forks }))
  assert.equal(v.problems.length, 0, '还有坏行：' + JSON.stringify(v.problems.slice(0, 3)))
  const rw = readRaw('main', r2)
  assert.ok(rw && String(rw.text).includes('五公里'), '修尾后第二条读不到')
})

test('H431：6 进程并发各追加 12 条 → 72 条、链不分叉、无坏行', async () => {
  const mod = pathToFileURL(join(process.cwd(), 'lib', 'evidence.js')).href
  const code = `import { appendRaw } from ${JSON.stringify(mod)}; for (let i=0;i<12;i++) { if (!appendRaw('rawh431','user','并发-'+process.argv[1]+'-'+i)) process.exit(2) }`
  const env = { ...process.env, C2_TEST_ISOLATED: '1' }
  const kids = []
  for (let k = 0; k < 6; k++) {
    kids.push(new Promise((resolve, reject) => {
      const c = spawn(process.execPath, ['--input-type=module', '-e', code, String(k)], { env, stdio: 'ignore' })
      c.on('exit', (code) => code === 0 ? resolve() : reject(new Error('child ' + k + ' exit ' + code)))
      c.on('error', reject)
    }))
  }
  await Promise.all(kids)
  const v = verifyRaw('rawh431')
  assert.equal(v.lines, 72, '并发后行数不对：' + v.lines)
  assert.equal(v.problems.length, 0, '并发后坏行：' + JSON.stringify(v.problems.slice(0, 3)))
  assert.equal(v.forks, 0, '并发后分叉：' + v.forks)
  assert.equal(v.ok, true)
})

test('H431：raw 追加中被 kill 10 次，每次恢复后无半截 JSON、verifyRaw 通过', async () => {
  const mod = pathToFileURL(join(process.cwd(), 'lib', 'evidence.js')).href
  const code = `import { appendRaw } from ${JSON.stringify(mod)}; let i=0; while (true) { appendRaw('rawkill','user','kill-' + i++); await new Promise(r=>setTimeout(r,2)) }`
  for (let k = 0; k < 10; k++) {
    await new Promise((resolve) => {
      const c = spawn(process.execPath, ['--input-type=module', '-e', code], { env: { ...process.env, C2_TEST_ISOLATED: '1' }, stdio: 'ignore' })
      setTimeout(() => { try { c.kill('SIGKILL') } catch {} }, 25 + k * 3)
      c.on('exit', () => resolve())
    })
    try {
      const f = rawFileFor('rawkill', Date.now())
      if (existsSync(f.path + '.lock')) rmSync(f.path + '.lock', { force: true })
    } catch {}
    const r = appendRaw('rawkill', 'user', '恢复-' + k)
    assert.ok(r, '第 ' + k + ' 次恢复追加失败')
    const v = verifyRaw('rawkill')
    assert.equal(v.problems.length, 0, '第 ' + k + ' 次有坏行：' + JSON.stringify(v.problems.slice(0, 2)))
    assert.equal(v.ok, true, '第 ' + k + ' 次 verifyRaw 没过：' + JSON.stringify({ bad: v.problems.slice(0, 2), forks: v.forks }))
  }
  const vf = verifyRaw('rawkill')
  assert.ok(vf.lines >= 10, 'kill 后保留行不够：' + vf.lines)
  assert.equal(vf.problems.length, 0)
  assert.equal(vf.ok, true)
})
