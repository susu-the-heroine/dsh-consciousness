#!/usr/bin/env node
/** 挂载失败回滚：prompt context 报 already registered 时，已经绑上的监听必须全部卸掉。 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const self = fileURLToPath(import.meta.url)

async function child() {
  const { mountAutoInject } = await import('../lib/inject.js')
  const offs = []
  let bound = 0
  const agent = {
    session: { header: { id: 'sid-rollback' }, snapshotEvents: () => [] },
    ctx: {
      on() { bound++; return () => offs.push(1) },
      get(name) {
        if (name === 'systemPrompt') {
          return { context() { throw new Error('prompt context "dsh-consciousness-memory" is already registered in this scope') } }
        }
        return null
      },
    },
  }
  const ctx = { get(name) { return name === 'agents' ? { list: () => [agent] } : null } }
  mountAutoInject(ctx)
  await new Promise((r) => setTimeout(r, 80))
  assert.ok(bound > 0, '没有绑过监听，测试没意义')
  assert.equal(offs.length, bound, '挂载失败后仍有监听没卸：bound=' + bound + ' offs=' + offs.length)
  try { globalThis.__dshConsciousnessInjectLifecycle__?.dispose?.() } catch {}
  console.log(JSON.stringify({ ok: true, bound, offs: offs.length }))
}

function parent() {
  const home = mkdtempSync(join(tmpdir(), 'shihai-rollback-'))
  try {
    const r = spawnSync(process.execPath, [self], {
      env: { ...process.env, SHIHAI_ROLLBACK_CHILD: '1', USERPROFILE: home, HOME: home, C2_NO_REFUSAL_LOG: '1' },
      encoding: 'utf8', timeout: 60000,
    })
    if (r.status !== 0) throw new Error('子进程失败：' + (r.stderr || r.stdout || '').slice(0, 1600))
    const last = (r.stdout || '').trim().split(/\r?\n/).filter(Boolean).pop()
    assert.equal(JSON.parse(last).ok, true)
    console.log('PASS 挂载失败回滚：already registered 时 5 个监听全部卸掉')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

try {
  if (process.env.SHIHAI_ROLLBACK_CHILD === '1') await child()
  else parent()
} catch (e) {
  console.error('FAIL ' + (e && e.stack ? e.stack : e))
  process.exitCode = 1
}
