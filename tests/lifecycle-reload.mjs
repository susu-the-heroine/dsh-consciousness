#!/usr/bin/env node
/**
 * 热重载生命周期：第二次 mountAutoInject 必须把上一次挂在 agent.ctx 上的监听
 * 和 prompt context 都卸掉，不能越重载越多。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const self = fileURLToPath(import.meta.url)

async function child() {
  const { mountAutoInject } = await import('../lib/inject.js')
  const removed = []
  const contexts = []
  const listeners = []
  const agent = {
    session: { header: { id: 'sid-life' }, snapshotEvents: () => [] },
    ctx: {
      on(event, fn) {
        listeners.push({ event, fn })
        return () => { removed.push(event) }
      },
      get(name) {
        if (name === 'systemPrompt') {
          return {
            context(def) {
              contexts.push(def.name)
              return () => { contexts.push('off:' + def.name) }
            },
          }
        }
        return null
      },
    },
  }
  const ctx = { get(name) { return name === 'agents' ? { list: () => [agent] } : null } }

  mountAutoInject(ctx)
  await new Promise((r) => setTimeout(r, 50))
  const firstListeners = listeners.map((x) => x.event)
  assert.ok(firstListeners.includes('agent/turn-stopping'), '第一次没挂 turn-stopping')
  assert.ok(firstListeners.includes('agent/inbox/inserted'), '第一次没挂 inbox')
  assert.equal(contexts.filter((x) => x === 'dsh-consciousness-memory').length, 1, '第一次没挂 context')

  mountAutoInject(ctx)
  await new Promise((r) => setTimeout(r, 50))
  // 第二次 mount 开头应先把第一次的 5 个监听 + prompt context 卸掉
  assert.ok(removed.includes('agent/turn-stopping'), '旧 turn-stopping 没卸')
  assert.ok(removed.includes('agent/inbox/inserted'), '旧 inbox 没卸')
  assert.ok(contexts.includes('off:dsh-consciousness-memory'), '旧 prompt context 没卸')
  const secondListeners = listeners.slice(firstListeners.length).map((x) => x.event)
  assert.deepEqual(secondListeners.sort(), firstListeners.sort(), '第二次挂的监听集合与第一次不一致')
  assert.equal(contexts.filter((x) => x === 'dsh-consciousness-memory').length, 2, '第二次 context 没挂')
  // 不让测试进程被定时器吊着
  try { globalThis.__dshConsciousnessInjectLifecycle__?.dispose?.() } catch {}
  console.log(JSON.stringify({ ok: true, events: firstListeners.length }))
}

function parent() {
  const home = mkdtempSync(join(tmpdir(), 'shihai-lifecycle-'))
  try {
    const r = spawnSync(process.execPath, [self], {
      env: { ...process.env, SHIHAI_LIFECYCLE_CHILD: '1', USERPROFILE: home, HOME: home, C2_NO_REFUSAL_LOG: '1' },
      encoding: 'utf8', timeout: 120000,
    })
    if (r.status !== 0) throw new Error('子进程失败：' + (r.stderr || r.stdout || '').slice(0, 2000))
    const last = (r.stdout || '').trim().split(/\r?\n/).filter(Boolean).pop()
    assert.equal(JSON.parse(last).ok, true)
    console.log('PASS 生命周期：第二次 mount 卸掉旧 agent 监听和 prompt context')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

try {
  if (process.env.SHIHAI_LIFECYCLE_CHILD === '1') await child()
  else parent()
} catch (e) {
  console.error('FAIL ' + (e && e.stack ? e.stack : e))
  process.exitCode = 1
}
