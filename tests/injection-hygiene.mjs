#!/usr/bin/env node
/** 注入卫生：goal_round / system-reminder 旧卡不进注入；正常记忆照进。 */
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
  const base = { kind: 'fact', tag: '〔实〕', era: 'dsh', imp: 0.7, src: 'node', x: 0, y: 0, z: 0, born: now - 86400000, lastSeen: now - 3600000, recallCount: 0, strength: 30, arousal: 3, polarity: 0, category: ['事件'], evidenceRef: null, entities: [], conflictWith: [], confidence: 0.85 }
  const points = [
    { ...base, id: 1, title: '正常记忆', text: '他昨天说想去海边走走。' },
    { ...base, id: 2, title: '<goal_round> Objective: "把识海做成顶尖"', text: '【2026-11-07】他说：<goal_round>\nObjective: "把识海做成顶尖中的顶尖"' },
    { ...base, id: 3, title: '<system-reminder> The available skill catalog', text: '【2026-11-05】他说：<system-reminder>\nThe available skill catalog changed.' },
    { ...base, id: 4, title: 'Current runtime context. Thi', text: '【2026-11-03】他说：Current runtime context. This snapshot supersedes earlier.' },
    { ...base, id: 5, title: '隔离卡', text: '他昨天说想去海边走走。', quarantined: true, sourceClass: 'automated-legacy', archived: true },
  ]
  writeFileSync(join(seaDir, 'data.json'), JSON.stringify({ points, edges: [], stats: { points: 3, edges: 0, kinds: {} } }), 'utf8')
  mountAutoInject({ on() {}, get() { return null } })
  const out = globalThis.__dshInjectBuild('test', '海边 识海 顶尖 技能目录')
  assert.match(out, /正常记忆/, '正常记忆没进注入')
  assert.doesNotMatch(out, /<goal_round>/, 'goal_round 旧卡进了注入')
  assert.doesNotMatch(out, /<system-reminder>/, 'system-reminder 旧卡进了注入')
  assert.doesNotMatch(out, /Current runtime context/, 'runtime context 旧卡进了注入')
  assert.doesNotMatch(out, /隔离卡/, 'quarantined 卡进了注入')
  console.log(JSON.stringify({ ok: true }))
}

function parent() {
  const home = mkdtempSync(join(tmpdir(), 'shihai-hygiene-'))
  try {
    const r = spawnSync(process.execPath, [self], {
      env: { ...process.env, SHIHAI_HYGIENE_CHILD: '1', USERPROFILE: home, HOME: home, C2_NO_REFUSAL_LOG: '1' },
      encoding: 'utf8', timeout: 120000,
    })
    if (r.status !== 0) throw new Error('子进程失败：' + (r.stderr || r.stdout || '').slice(0, 1800))
    const last = (r.stdout || '').trim().split(/\r?\n/).filter(Boolean).pop()
    assert.equal(JSON.parse(last).ok, true)
    console.log('PASS 注入卫生：goal_round/system-reminder 旧卡不进注入，正常记忆照进')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

try {
  if (process.env.SHIHAI_HYGIENE_CHILD === '1') await child()
  else parent()
} catch (e) {
  console.error('FAIL ' + (e && e.stack ? e.stack : e))
  process.exitCode = 1
}
