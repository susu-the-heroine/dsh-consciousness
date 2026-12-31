#!/usr/bin/env node
/** 念头卫生：pending 占位句/flat 不进「她自己的事」；题面只提醒一次；能标已写。 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const self = fileURLToPath(import.meta.url)

async function child() {
  const { writeFileSync, readFileSync, mkdirSync } = await import('node:fs')
  const { homedir } = await import('node:os')
  const { listThoughts } = await import('../lib/selfmind.js')
  const { readThoughts, markPromptOffered, markPromptWritten } = await import('../lib/thinkauto.js')
  const now = Date.now()
  const selfFile = join(homedir(), '.dsh', 'consciousness-self.json')
  mkdirSync(join(homedir(), '.dsh'), { recursive: true })
  writeFileSync(selfFile, JSON.stringify({
    version: 1,
    thoughts: [
      { id: 3, text: '又想起「某某」——还没说清', origin: 'pending', born: now, strength: 50 },
      { id: 2, text: '泛泛的碎句', origin: 'assoc', flat: true, born: now - 10, strength: 50 },
      { id: 1, text: '我真的想明白了一件事。', origin: 'model', born: now - 20, strength: 50 },
    ],
    lastDay: '', todayCount: 0,
  }), 'utf8')
  const live = listThoughts(10)
  assert.equal(live.length, 1, 'pending/flat 没被挡在注入外')
  assert.equal(live[0].id, 1)
  assert.equal(listThoughts(10, false, { includePlaceholders: true }).length, 3, '管理视图也看不到了')

  const thFile = join(homedir(), '.dsh', 'consciousness-thoughts.json')
  const item = { at: now, prompt: '写一句关于他的真话', seedTitle: '旧事', ops: [] }
  writeFileSync(thFile, JSON.stringify({ at: now, items: [item] }), 'utf8')
  markPromptOffered(now)
  assert.equal(JSON.parse(readFileSync(thFile, 'utf8')).items[0].offered, now, '没标已递')
  markPromptWritten(now + 1)
  assert.equal(JSON.parse(readFileSync(thFile, 'utf8')).items[0].written, now + 1, '没标已写')
  assert.equal(readThoughts()[0].written, now + 1)
  console.log(JSON.stringify({ ok: true }))
}

function parent() {
  const home = mkdtempSync(join(tmpdir(), 'shihai-thoughts-'))
  try {
    const r = spawnSync(process.execPath, [self], {
      env: { ...process.env, SHIHAI_THOUGHTS_CHILD: '1', USERPROFILE: home, HOME: home, C2_NO_REFUSAL_LOG: '1' },
      encoding: 'utf8', timeout: 120000,
    })
    if (r.status !== 0) throw new Error('子进程失败：' + (r.stderr || r.stdout || '').slice(0, 1500))
    const last = (r.stdout || '').trim().split(/\r?\n/).filter(Boolean).pop()
    assert.equal(JSON.parse(last).ok, true)
    console.log('PASS 念头卫生：pending/flat 不进注入；题面提醒只递一次；可标已写')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

try {
  if (process.env.SHIHAI_THOUGHTS_CHILD === '1') await child()
  else parent()
} catch (e) {
  console.error('FAIL ' + (e && e.stack ? e.stack : e))
  process.exitCode = 1
}
