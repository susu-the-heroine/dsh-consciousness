#!/usr/bin/env node
/**
 * 自动写：不靠本人确认，模型自己判断直接写；漏了下一轮补提醒。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { noteUserTurn, noteMemoryWrite, markUnwrittenIfNeeded, takeUnwritten, wroteThisTurn } from '../lib/autowrite.js'

const self = fileURLToPath(import.meta.url)

function unit() {
  noteUserTurn('s1', '我决定以后每天跑步。')
  assert.equal(wroteThisTurn('s1'), false)
  assert.equal(markUnwrittenIfNeeded('s1'), true)
  assert.equal(takeUnwritten('s1'), '我决定以后每天跑步。')
  assert.equal(takeUnwritten('s1'), '', '提醒只该冒一次')

  noteUserTurn('s1', '我还是决定以后每天跑步。')
  noteMemoryWrite('s1')
  assert.equal(wroteThisTurn('s1'), true)
  assert.equal(markUnwrittenIfNeeded('s1'), false)
  assert.equal(takeUnwritten('s1'), '')

  noteUserTurn('s2', '好')
  assert.equal(markUnwrittenIfNeeded('s2'), false, '短句不该留提醒')
  noteUserTurn('s1', '第二轮换了句话。')
  assert.equal(takeUnwritten('s1'), '', '新的一轮不该带旧的提醒')
  console.log('PASS 自动写状态：一轮一清、写了不提醒、提醒只冒一次')
}

async function child() {
  const { mkdirSync, writeFileSync } = await import('node:fs')
  const { homedir } = await import('node:os')
  const { mountAutoInject } = await import('../lib/inject.js')
  const { addTool } = await import('../lib/tools.js')
  const { clearAutoWriteState } = await import('../lib/autowrite.js')
  const seaDir = join(homedir(), '.dsh', 'consciousness-seas', 'main')
  mkdirSync(join(seaDir, 'raw'), { recursive: true })
  const now = Date.now()
  const points = [{ id: 1, title: '旧事', text: '旧事。', kind: 'fact', born: now - 86400000, lastSeen: now, category: ['事件'], evidenceRef: null, entities: [], conflictWith: [] }]
  writeFileSync(join(seaDir, 'data.json'), JSON.stringify({ points, edges: [], stats: { points: 1, edges: 0, kinds: {} } }), 'utf8')

  mountAutoInject({ on() {}, get() { return null } })
  const sid = 'sid-auto'
  clearAutoWriteState(sid)
  noteUserTurn(sid, '我决定以后每天跑步，早上六点起。')
  assert.equal(markUnwrittenIfNeeded(sid), true)
  const out = globalThis.__dshInjectBuild(sid, '早上六点 跑步')
  assert.match(out, /【写记忆·自动】/, '缺少自动写规则')
  assert.match(out, /不用问本人/, '没写明不用确认')
  assert.match(out, /【上轮没写进识海】/, '漏写提醒没进注入')
  assert.match(out, /我决定以后每天跑步/, '提醒里没有用户原话')

  const sid2 = 'sid-write'
  clearAutoWriteState(sid2)
  noteUserTurn(sid2, '我决定以后每天跑步，早上六点起。')
  const r = await addTool.execute(
    { title: '每天跑步', text: '他决定以后每天跑步。', kind: 'fact', sea: 'main', category: ['事件'] },
    { agent: { session: { header: { id: sid2 } } } },
  )
  assert.ok(r && r.ok, '自动写调用失败：' + JSON.stringify(r))
  assert.equal(wroteThisTurn(sid2), true, 'memory_add 后没记成已写')
  assert.equal(markUnwrittenIfNeeded(sid2), false, '已经写了还提醒')
  console.log(JSON.stringify({ ok: true }))
}

function parent() {
  unit()
  const home = mkdtempSync(join(tmpdir(), 'shihai-autowrite-'))
  try {
    const r = spawnSync(process.execPath, [self], {
      env: { ...process.env, SHIHAI_AUTOWRITE_CHILD: '1', USERPROFILE: home, HOME: home, C2_NO_REFUSAL_LOG: '1' },
      encoding: 'utf8', timeout: 120000,
    })
    if (r.status !== 0) throw new Error('子进程失败：' + (r.stderr || r.stdout || '').slice(0, 1800))
    const last = (r.stdout || '').trim().split(/\r?\n/).filter(Boolean).pop()
    assert.equal(JSON.parse(last).ok, true)
    console.log('PASS 自动写端到端：注入里有自动写规则、漏写提醒、memory_add 记成已写')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

try {
  if (process.env.SHIHAI_AUTOWRITE_CHILD === '1') await child()
  else parent()
} catch (e) {
  console.error('FAIL ' + (e && e.stack ? e.stack : e))
  process.exitCode = 1
}
