#!/usr/bin/env node
/** raw 归属：attribution 写进行、进链、传指针；改归属会被 content_mismatch 抓到。 */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const self = fileURLToPath(import.meta.url)

async function child() {
  const { attributionOf } = await import('../lib/writegate.js')
  const { appendRaw, verifyRaw, rawFileFor } = await import('../lib/evidence.js')
  const { rememberUserRawRef, userRawRefOf } = await import('../lib/rawref.js')
  assert.equal(attributionOf('我决定以后每天六点起床跑步。'), 'self')
  assert.equal(attributionOf('夜雨北归客(北夜归客): 12-16 15:05:06\n好卡'), 'relay')
  const t = Date.now()
  const r1 = appendRaw('main', 'user', '夜雨北归客(北夜归客): 12-16 15:05:06\n好卡', t, 'relay')
  assert.equal(r1.attribution, 'relay')
  const r2 = appendRaw('main', 'user', '我决定以后每天六点起床跑步。', t + 1, attributionOf('我决定以后每天六点起床跑步。'))
  assert.equal(r2.attribution, 'self')
  const r3 = appendRaw('main', 'me', '好。', t + 2)
  assert.equal(r3.attribution, 'assistant')
  const r4 = appendRaw('main', 'memory', '一段记忆正文', t + 3)
  assert.equal(r4.attribution, 'memory')
  rememberUserRawRef('sid-a', r1, 'main')
  assert.equal(userRawRefOf('sid-a').attribution, 'relay')
  const v = verifyRaw('main')
  assert.equal(v.ok, true, '带 attribution 的 raw 链没验过：' + JSON.stringify(v))
  assert.ok(v.hashed >= 4)
  // 改归属（relay → self）必须被链抓到。
  const f = rawFileFor('main', t)
  const p = join(f.dir, f.name)
  const lines = readFileSync(p, 'utf8').split('\n').filter(Boolean)
  const j = JSON.parse(lines[0])
  j.attribution = 'self'
  lines[0] = JSON.stringify(j)
  writeFileSync(p, lines.join('\n') + '\n', 'utf8')
  const v2 = verifyRaw('main')
  assert.ok(v2.problems.some((x) => x.problem === 'content_mismatch'), '改了 attribution 链没报 content_mismatch')
  console.log(JSON.stringify({ ok: true }))
}

function parent() {
  const home = mkdtempSync(join(tmpdir(), 'shihai-attr-'))
  try {
    const r = spawnSync(process.execPath, [self], {
      env: { ...process.env, SHIHAI_ATTR_CHILD: '1', USERPROFILE: home, HOME: home, C2_NO_REFUSAL_LOG: '1' },
      encoding: 'utf8', timeout: 60000,
    })
    if (r.status !== 0) throw new Error('子进程失败：' + (r.stderr || r.stdout || '').slice(0, 1800))
    const last = (r.stdout || '').trim().split(/\r?\n/).filter(Boolean).pop()
    assert.equal(JSON.parse(last).ok, true)
    console.log('PASS raw 归属：attribution 入行入链；转贴/本人/助手/记忆分得清；改归属被链抓到')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

try {
  if (process.env.SHIHAI_ATTR_CHILD === '1') await child()
  else parent()
} catch (e) {
  console.error('FAIL ' + (e && e.stack ? e.stack : e))
  process.exitCode = 1
}
