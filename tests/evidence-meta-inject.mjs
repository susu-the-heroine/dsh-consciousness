#!/usr/bin/env node
/** 证据档位问句进注入：按现库给体检块、不端无关卡、不套随机答法。 */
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
  const p = (id, title, text, extra = {}) => ({
    id, title, titleFull: title, text, kind: 'fact', tag: '〔实〕', era: 'dsh', imp: 0.9,
    src: 'node' + id, x: 0, y: 0, z: 0, born: now - 86400000, lastSeen: now - 3600000,
    recallCount: 0, strength: 30, arousal: 3, polarity: 0, category: ['事件'], evidenceRef: null, ...extra,
  })
  const rawFile = '2026-12-27.jsonl'
  writeFileSync(join(seaDir, 'raw', rawFile), [
    JSON.stringify({ who: 'user', at: now - 1000, text: '这是他的原话，别记错。' }),
    JSON.stringify({ who: 'memory', at: now - 2000, text: '旧证据转写：他说过一句话。' }),
  ].join('\n') + '\n', 'utf8')
  const points = [
    p(1, '有原话卡', '有原话的卡。', { evidenceRef: { file: rawFile, line: 1 }, entity: [] }),
    p(2, '旧证据卡', '旧证据的卡。', { evidenceRef: { file: rawFile, line: 2 } }),
    p(3, '没绑原话卡', '没绑原话的卡。'),
    p(4, '无关半信卡', '无关半信卡，不该被端出来。', { imp: 0.99, strength: 100, era: 'core', recallCount: 20 }),
  ]
  writeFileSync(join(seaDir, 'data.json'), JSON.stringify({ points, edges: [], stats: { points: points.length, edges: 0, kinds: {} } }), 'utf8')
  mountAutoInject({ on() {}, get() { return null } })
  const h = globalThis.__dshInjectBuild('test', '旧证据 who=memory 当成他的原话，会错在哪？')
  assert.match(h, /【证据体检·直接照这个说】/, '没有证据体检块')
  assert.match(h, /活卡 4 条/, '没按现库算活卡')
  assert.match(h, /你原话 1、旧证据\/二手 1/, '原话/旧证据计数不对')
  assert.match(h, /没绑原话 2 条/, '没绑计数不对')
  assert.match(h, /不是你的原话/, '没讲清旧证据不是原话')
  assert.doesNotMatch(h, /无关半信卡/, '把无关卡端出来了')
  assert.doesNotMatch(h, /【答法·/, '证据体检不该再套随机卡答法')
  console.log(JSON.stringify({ ok: true }))
}

function parent() {
  const home = mkdtempSync(join(tmpdir(), 'shihai-evmeta-inject-'))
  try {
    const r = spawnSync(process.execPath, [self], {
      env: { ...process.env, SHIHAI_EVMETA_CHILD: '1', USERPROFILE: home, HOME: home, C2_NO_REFUSAL_LOG: '1' },
      encoding: 'utf8', timeout: 120000,
    })
    if (r.status !== 0) throw new Error('子进程失败：' + (r.stderr || r.stdout || '').slice(0, 1800))
    const last = (r.stdout || '').trim().split(/\r?\n/).filter(Boolean).pop()
    assert.equal(JSON.parse(last).ok, true)
    console.log('PASS 证据体检进注入：现算体检块、无关卡不端、不套随机答法')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

try {
  if (process.env.SHIHAI_EVMETA_CHILD === '1') await child()
  else parent()
} catch (e) {
  console.error('FAIL ' + (e && e.stack ? e.stack : e))
  process.exitCode = 1
}
