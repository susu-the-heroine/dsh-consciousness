#!/usr/bin/env node
/** 默认影子模式：改口候选只写 audit，不动 conflictWith/supersededBy。 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const self = fileURLToPath(import.meta.url)

async function child() {
  const { readFileSync } = await import('node:fs')
  const { homedir } = await import('node:os')
  const { addTool } = await import('../lib/tools.js')
  const { readSea } = await import('../lib/store.js')
  const sea = 'shadow'
  const add = async (title, text) => {
    const r = await addTool.execute({ title, text, kind: 'fact', sea, imp: 0.6, arousal: 3 }, { agent: { session: { header: { id: 'sid-' + title } } } })
    assert.ok(r && r.ok)
  }
  await add('不吃辣旧话', '我不吃辣，一点辣都受不了。')
  await add('吃辣新话', '昨晚吃了爆辣火锅，辣得直冒汗。')
  const d = readSea(sea)
  const pts = d.points || []
  assert.equal(pts.length, 2)
  for (const p of pts) {
    assert.equal((p.conflictWith || []).length, 0, '影子模式却写了 conflictWith')
    assert.equal(Number(p.supersededBy) || 0, 0, '影子模式却写了 supersededBy')
  }
  const auditText = readFileSync(join(homedir(), '.dsh', 'consciousness-audit.log'), 'utf8')
  assert.match(auditText, /"k":"conflict-shadow"/, '影子候选没进 audit')
  console.log(JSON.stringify({ ok: true }))
}

function parent() {
  const home = mkdtempSync(join(tmpdir(), 'shihai-conflict-shadow-'))
  try {
    const env = { ...process.env, SHIHAI_SHADOW_CHILD: '1', USERPROFILE: home, HOME: home, DSH_WRITER: 'js', C2_NO_REFUSAL_LOG: '1' }
    delete env.DSH_CONFLICT_AUTO
    const r = spawnSync(process.execPath, [self], { env, encoding: 'utf8', timeout: 120000 })
    if (r.status !== 0) throw new Error('子进程失败：' + (r.stderr || r.stdout || '').slice(0, 1200))
    const last = (r.stdout || '').trim().split(/\r?\n/).filter(Boolean).pop()
    assert.equal(JSON.parse(last).ok, true)
    console.log('PASS 改口影子模式：冲突候选只进 audit，不动库')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

try {
  if (process.env.SHIHAI_SHADOW_CHILD === '1') await child()
  else parent()
} catch (e) {
  console.error('FAIL ' + (e && e.stack ? e.stack : e))
  process.exitCode = 1
}
