#!/usr/bin/env node
/** 信任回写：确认过的排前，怀疑过的/待复核的往后；不删，只改权重。 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const self = fileURLToPath(import.meta.url)

async function child() {
  const { mkdirSync, writeFileSync } = await import('node:fs')
  const { homedir } = await import('node:os')
  const { mountAutoInject } = await import('../lib/inject.js')
  const seaDir = join(homedir(), '.dsh', 'consciousness-seas', 'main')
  mkdirSync(join(seaDir, 'raw'), { recursive: true })
  const now = Date.now()
  const base = { kind: 'fact', tag: '〔实〕', era: 'dsh', imp: 0.7, src: 'node', x: 0, y: 0, z: 0, born: now - 86400000, lastSeen: now - 3600000, recallCount: 0, strength: 30, arousal: 3, polarity: 0, category: ['偏好'], evidenceRef: null, entities: [], conflictWith: [] }
  const points = [
    { ...base, id: 1, title: '苹果的偏好', text: '我喜欢吃苹果，每天早上都会吃一个，脆的更好。', confidence: 0.95 },
    { ...base, id: 2, title: '苹果的怀疑', text: '我喜欢吃苹果，不过这条可能记混了，先当参考。', confidence: 0.25 },
    { ...base, id: 3, title: '苹果待复核', text: '我喜欢吃苹果，这条还被别的记忆牵连着没核对。', confidence: 0.85, needsReview: { fromId: 9, reason: 'doubt', at: now } },
  ]
  writeFileSync(join(seaDir, 'data.json'), JSON.stringify({ points, edges: [], stats: { points: 3, edges: 0, kinds: {} } }), 'utf8')
  mountAutoInject({ on() {}, get() { return null } })
  const out = globalThis.__dshInjectBuild('test', '我喜欢吃什么水果')
  const p1 = out.indexOf('苹果的偏好')
  const p2 = out.indexOf('苹果的怀疑')
  const p3 = out.indexOf('苹果待复核')
  assert.ok(p1 >= 0 && p2 >= 0 && p3 >= 0, '三张卡没有都进注入：' + JSON.stringify({ p1, p2, p3, out: out.slice(-500) }))
  assert.ok(p1 < p2, '确认过的没有排在怀疑的之前：' + JSON.stringify({ p1, p2, p3 }))
  assert.ok(p1 < p3, '确认过的没有排在待复核的之前：' + JSON.stringify({ p1, p2, p3 }))
  assert.match(out, /·存疑/, '怀疑的没带存疑标签')
  assert.match(out, /·待复核/, '待复核的没带待复核标签')
  console.log(JSON.stringify({ ok: true, p1, p2, p3 }))
}

function parent() {
  const home = mkdtempSync(join(tmpdir(), 'shihai-trust-'))
  try {
    const r = spawnSync(process.execPath, [self], {
      env: { ...process.env, SHIHAI_TRUST_CHILD: '1', USERPROFILE: home, HOME: home, C2_NO_REFUSAL_LOG: '1' },
      encoding: 'utf8', timeout: 120000,
    })
    if (r.status !== 0) throw new Error('子进程失败：' + (r.stderr || r.stdout || '').slice(0, 1800))
    const last = (r.stdout || '').trim().split(/\r?\n/).filter(Boolean).pop()
    assert.equal(JSON.parse(last).ok, true)
    console.log('PASS 信任回写：确认排前，怀疑/待复核排后，标签仍在')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

try {
  if (process.env.SHIHAI_TRUST_CHILD === '1') await child()
  else parent()
} catch (e) {
  console.error('FAIL ' + (e && e.stack ? e.stack : e))
  process.exitCode = 1
}
