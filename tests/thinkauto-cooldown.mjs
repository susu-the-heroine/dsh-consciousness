#!/usr/bin/env node
/** 死种子冷却：想不出动作的种子两天内不再被挑；过了冷却再放回来。 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const self = fileURLToPath(import.meta.url)

async function child() {
  const { homedir } = await import('node:os')
  const { pickSeed } = await import('../lib/thinkauto.js')
  const dir = join(homedir(), '.dsh')
  mkdirSync(dir, { recursive: true })
  const now = Date.now()
  const day = new Date(now).toISOString().slice(0, 10)
  const pts = [
    { id: 7, title: '死种子', text: '这条想不出动作', imp: 0.9, arousal: 5, lastSeen: now - 3 * 86400000, archived: false },
    { id: 8, title: '活种子', text: '这条能想', imp: 0.2, arousal: 1, lastSeen: now - 1 * 86400000, archived: false },
  ]
  writeFileSync(join(dir, 'consciousness-thinkgate.json'), JSON.stringify({ day, count: 0, last: 0, failed: { 7: now - 1000 } }), 'utf8')
  assert.equal(pickSeed(pts, now).id, 8, '冷却中的死种子仍被选中')
  writeFileSync(join(dir, 'consciousness-thinkgate.json'), JSON.stringify({ day, count: 0, last: 0, failed: { 7: now - 2 * 86400000 - 1000 } }), 'utf8')
  assert.equal(pickSeed(pts, now).id, 7, '冷却过期后没放回来')
  console.log(JSON.stringify({ ok: true }))
}

function parent() {
  const home = mkdtempSync(join(tmpdir(), 'shihai-thinkcool-'))
  try {
    const r = spawnSync(process.execPath, [self], {
      env: { ...process.env, SHIHAI_THINKCHILD: '1', USERPROFILE: home, HOME: home, C2_NO_REFUSAL_LOG: '1' },
      encoding: 'utf8', timeout: 120000,
    })
    if (r.status !== 0) throw new Error('子进程失败：' + (r.stderr || r.stdout || '').slice(0, 1500))
    const last = (r.stdout || '').trim().split(/\r?\n/).filter(Boolean).pop()
    assert.equal(JSON.parse(last).ok, true)
    console.log('PASS 死种子冷却：两天内跳过；过期放回')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

try {
  if (process.env.SHIHAI_THINKCHILD === '1') await child()
  else parent()
} catch (e) {
  console.error('FAIL ' + (e && e.stack ? e.stack : e))
  process.exitCode = 1
}
