#!/usr/bin/env node
/**
 * 证据链完整性：
 *   - 分叉 / 旧 self-check 旧哈希 / 真改字 分别报，不混成一个数
 *   - 并发 appendRaw 不再把链写分叉
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const self = fileURLToPath(import.meta.url)

function runChild(envExtra, args = []) {
  return new Promise((resolve, reject) => {
    const c = spawn(process.execPath, [self, ...args], {
      env: { ...process.env, ...envExtra },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let out = '', err = ''
    c.stdout.on('data', (d) => { out += String(d) })
    c.stderr.on('data', (d) => { err += String(d) })
    c.on('error', reject)
    c.on('close', (code) => resolve({ code, out, err }))
  })
}

async function writer() {
  const { appendRaw } = await import('../lib/evidence.js')
  const n = Number(process.env.SHIHAI_RAW_LINES || 12)
  const tag = process.env.SHIHAI_RAW_TAG || String(process.pid)
  for (let i = 0; i < n; i++) {
    appendRaw('race', 'user', `race ${tag} ${i}`)
    await new Promise((r) => setTimeout(r, Math.floor(Math.random() * 18)))
  }
}

async function coordinator() {
  const { mkdirSync, writeFileSync, readdirSync } = await import('node:fs')
  const { createHash } = await import('node:crypto')
  const { rawDir, verifyRaw } = await import('../lib/evidence.js')
  const H = (prev, at, who, text) => createHash('sha256').update(String(prev || '') + '|' + String(at) + '|' + String(who) + '|' + String(text)).digest('hex').slice(0, 32)
  const seaDir = rawDir('verify')
  mkdirSync(seaDir, { recursive: true })
  const rec = (o) => JSON.stringify(o) + '\n'
  const line = (prev, at, who, text, extra = {}) => ({ at, who, text, prev, hash: H(prev, at, who, text), ...extra })

  // 1) 分叉：第三行的 prev 指向更早的第一行
  {
    const a = line('', 1, 'user', 'a')
    const b = line(a.hash, 2, 'user', 'b')
    const c = line(a.hash, 3, 'user', 'c')
    const d = line(c.hash, 4, 'user', 'd')
    writeFileSync(join(seaDir, '2026-12-01.jsonl'), [a, b, c, d].map(rec).join(''), 'utf8')
  }
  // 2) 老 self-check：旧哈希、链还连着
  {
    const a = line('', 10, 'user', 'a')
    const old = { at: 11, who: 'self-check', text: 'old', prev: a.hash, hash: 'deadbeef'.repeat(4), selfEcho: true }
    const c = line(old.hash, 12, 'user', 'c')
    writeFileSync(join(seaDir, '2026-11-01.jsonl'), [a, old, c].map(rec).join(''), 'utf8')
  }
  // 3) 真改字 + 缺祖
  {
    const a = line('', 20, 'user', 'a')
    const b = { ...line(a.hash, 21, 'user', 'b'), text: 'b-tampered' }
    const c = line('missing-hash', 22, 'user', 'c')
    writeFileSync(join(seaDir, '2026-12-02.jsonl'), [a, b, c].map(rec).join(''), 'utf8')
  }
  const v = verifyRaw('verify')
  assert.equal(v.forks, 1, '分叉没识别')
  assert.equal(v.legacyHashed, 1, '老 self-check 没单列')
  assert.equal(v.problems.length, 2, '真改字/缺祖应各报一条：' + JSON.stringify(v.problems))
  assert.deepEqual(v.problems.map((x) => x.problem).sort(), ['broken_chain', 'content_mismatch'])
  assert.equal(v.linear, false)

  // 4) 并发追加：6 个进程各 12 条，链应仍是一条线
  const writers = []
  for (let i = 0; i < 6; i++) {
    writers.push(runChild({
      SHIHAI_RAW_WRITER: '1', SHIHAI_RAW_TAG: 'w' + i, SHIHAI_RAW_LINES: '12',
    }))
  }
  const results = await Promise.all(writers)
  for (const r of results) assert.equal(r.code, 0, '并发写子进程失败：' + (r.err || r.out).slice(0, 800))
  const race = verifyRaw('race')
  assert.equal(race.hashed, 72, '并发写丢了行：' + race.hashed)
  assert.equal(race.forks, 0, '加了锁还分叉：' + race.forks)
  assert.equal(race.problems.length, 0, '并发写有问题：' + JSON.stringify(race.problems))
  assert.equal(race.ok, true)
  assert.equal(race.linear, true)
  const lockLeft = readdirSync(rawDir('race')).filter((f) => f.endsWith('.lock'))
  assert.deepEqual(lockLeft, [], '锁文件没清')
  console.log(JSON.stringify({ ok: true, forks: v.forks, legacyHashed: v.legacyHashed, problems: v.problems.length, raceLines: race.hashed }))
}

async function parent() {
  const home = mkdtempSync(join(tmpdir(), 'shihai-raw-integrity-'))
  try {
    const r = await runChild({ SHIHAI_RAW_COORDINATOR: '1', USERPROFILE: home, HOME: home, C2_NO_REFUSAL_LOG: '1' })
    if (r.code !== 0) throw new Error('协调子进程失败：' + (r.err || r.out).slice(0, 2000))
    const last = (r.out || '').trim().split(/\r?\n/).filter(Boolean).pop()
    const j = JSON.parse(last)
    assert.equal(j.ok, true)
    console.log('PASS 证据链完整性：分叉 1 / 旧哈希 1 / 真问题 2 分开报；6 进程并发 72 条链不分叉')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

try {
  if (process.env.SHIHAI_RAW_WRITER === '1') await writer()
  else if (process.env.SHIHAI_RAW_COORDINATOR === '1') await coordinator()
  else await parent()
} catch (e) {
  console.error('FAIL ' + (e && e.stack ? e.stack : e))
  process.exitCode = 1
}
