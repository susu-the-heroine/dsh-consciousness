#!/usr/bin/env node
/** 显式更正：只认人工写进 corrects 字段的关系；不自动解析正文里的“更正 #N”。 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { correctsOf } from '../lib/correction.js'

const self = fileURLToPath(import.meta.url)

async function child() {
  const { mkdirSync, writeFileSync } = await import('node:fs')
  const { homedir } = await import('node:os')
  const { mountAutoInject } = await import('../lib/inject.js')
  const seaDir = join(homedir(), '.dsh', 'consciousness-seas', 'main')
  mkdirSync(join(seaDir, 'raw'), { recursive: true })
  const now = Date.now()
  const p = (id, title, text, extra = {}) => ({
    id, title, titleFull: title, text, kind: 'fact', tag: '〔实〕', era: 'dsh', imp: 0.6,
    src: 'node' + id, x: 0, y: 0, z: 0, born: now - 86400000, lastSeen: now - 3600000,
    recallCount: 0, strength: 30, arousal: 3, polarity: 0, category: ['事件'], evidenceRef: null, ...extra,
  })
  const points = [
    p(1, '核心一', '这是核心一。', { imp: 0.99, strength: 100, era: 'core', recallCount: 20 }),
    p(2, '核心二', '这是核心二。', { imp: 0.98, strength: 100, era: 'core', recallCount: 20 }),
    p(3, '核心三', '这是核心三。', { imp: 0.97, strength: 100, era: 'core', recallCount: 20 }),
    p(10, '他骂我是为了测试', '凌晨他骂我一大段，是为了测试允许骂人这条线。', { confidence: 0.95, imp: 0.9 }),
    p(11, '更正：那不是测试', '更正 #10：他不是测试，是真火了。', { confidence: 0.25, imp: 0.9, corrects: [10] }),
  ]
  writeFileSync(join(seaDir, 'data.json'), JSON.stringify({ points, edges: [], stats: { points: points.length, edges: 0, kinds: {} } }), 'utf8')
  assert.deepEqual(correctsOf(points[4]), [10])
  // 正文里写“更正 #10”但没人工写 corrects 的，不算已确认关系
  assert.deepEqual(correctsOf({ id: 99, title: '更正', text: '更正 #10：随便写的', corrects: [] }), [])
  assert.deepEqual(correctsOf({ id: 99, title: '更正', text: '更正 #10：随便写的' }), [])
  mountAutoInject({ on() {}, get() { return null } })
  const out = globalThis.__dshInjectBuild('test', '骂我 测试 更正 真火')
  const iNew = out.indexOf('更正：那不是测试')
  const iOld = out.indexOf('他骂我是为了测试')
  assert.ok(iNew >= 0, '更正卡没进上下文')
  assert.ok(iOld >= 0, '旧卡没进上下文')
  assert.ok(iNew < iOld, '更正卡没有排到旧卡前面')
  assert.match(out, /【答法·软说】/, '低置信更正没有软说提示')
  console.log(JSON.stringify({ ok: true, iNew, iOld }))
}

function parent() {
  const home = mkdtempSync(join(tmpdir(), 'shihai-correction-'))
  try {
    const r = spawnSync(process.execPath, [self], {
      env: { ...process.env, SHIHAI_CORRECTION_CHILD: '1', USERPROFILE: home, HOME: home, C2_NO_REFUSAL_LOG: '1' },
      encoding: 'utf8', timeout: 120000,
    })
    if (r.status !== 0) throw new Error('子进程失败：' + (r.stderr || r.stdout || '').slice(0, 1500))
    const last = (r.stdout || '').trim().split(/\r?\n/).filter(Boolean).pop()
    assert.equal(JSON.parse(last).ok, true)
    console.log('PASS 显式更正：更正卡排前、旧卡排后；低置信更正软说')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

try {
  if (process.env.SHIHAI_CORRECTION_CHILD === '1') await child()
  else parent()
} catch (e) {
  console.error('FAIL ' + (e && e.stack ? e.stack : e))
  process.exitCode = 1
}
