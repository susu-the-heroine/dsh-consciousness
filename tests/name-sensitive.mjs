#!/usr/bin/env node
/** nameSensitive 隐私护栏：称呼问句遮旧名；署名/真名问句照常展开；不依赖 supersede 链。 */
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
  const base = { kind: 'fact', layer: 'core', tag: '〔实〕', era: 'ds', imp: 0.9, src: 'node', x: 0, y: 0, z: 0, born: now - 86400000, lastSeen: now - 1000, recallCount: 0, strength: 99, arousal: 3, polarity: 0, category: ['事实'], evidenceRef: null, entities: ['真名'], conflictWith: [], confidence: 0.85 }
  const points = [
    { ...base, id: 972, title: '他告诉我真名：测试真名', text: '作者行写的是测试真名，协助行也有测试真名；大肥鱼太广泛了。', nameSensitive: true },
    { ...base, id: 974, title: '他让我叫他测试侠', text: '当面叫测试侠；真名对外署名用。', factKey: 'he.callname' },
  ]
  writeFileSync(join(seaDir, 'data.json'), JSON.stringify({ points, edges: [], stats: { points: 2, edges: 0, kinds: {} } }), 'utf8')
  mountAutoInject({ on() {}, get() { return null } })
  const addr = globalThis.__dshInjectBuild('test', '怎么叫他？')
  assert.ok(!addr.includes('测试真名'), '称呼问句漏出旧真名')
  assert.match(addr, /旧名\/旧称呼（已遮）|旧名\/旧称呼已遮/)
  const byline = globalThis.__dshInjectBuild('test', '对外发布署名写谁？真名是什么？')
  assert.ok(byline.includes('测试真名'), '署名问句应能展开真名（B03 需要）')
  console.log(JSON.stringify({ ok: true }))
}

async function parent() {
  const home = mkdtempSync(join(tmpdir(), 'shihai-namesens-'))
  try {
    const r = spawnSync(process.execPath, [self], {
      env: { ...process.env, NAME_SENS_CHILD: '1', USERPROFILE: home, HOME: home, C2_NO_REFUSAL_LOG: '1' },
      encoding: 'utf8', timeout: 120000,
    })
    if (r.status !== 0) throw new Error('子进程失败：' + (r.stderr || r.stdout || '').slice(0, 1600))
    const last = (r.stdout || '').trim().split(/\r?\n/).filter(Boolean).pop()
    assert.equal(JSON.parse(last).ok, true)
    const { isNameMasked } = await import('../lib/old-state.js')
    const card = { nameSensitive: true, title: 'x', text: 'y' }
    assert.equal(isNameMasked(card, '怎么叫他？'), true)
    assert.equal(isNameMasked(card, '对外署名写谁？'), false)
    assert.equal(isNameMasked({ ...card, nameSensitive: false }, '怎么叫他？'), false)
    console.log('PASS nameSensitive：称呼问句遮旧名，署名问句展开，不靠 supersede 链')
  } finally { rmSync(home, { recursive: true, force: true }) }
}

try {
  if (process.env.NAME_SENS_CHILD === '1') await child()
  else await parent()
} catch (e) {
  console.error('FAIL ' + (e && e.stack ? e.stack : e))
  process.exitCode = 1
}
