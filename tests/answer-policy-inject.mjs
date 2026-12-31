#!/usr/bin/env node
/** 答法进注入：软说、两句对不上、缺槽反问，真的出现在上下文里，且不发散。 */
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
    id, title, titleFull: title, text, kind: 'fact', tag: '〔实〕', era: 'dsh', imp: 0.6,
    src: 'node' + id, x: 0, y: 0, z: 0, born: now - 86400000, lastSeen: now - 3600000,
    recallCount: 0, strength: 30, arousal: 3, polarity: 0, category: ['事件'], evidenceRef: null, ...extra,
  })
  const points = [
    p(1, '核心一', '这是核心一。', { imp: 0.99, strength: 100, era: 'core', recallCount: 20 }),
    p(2, '核心二', '这是核心二。', { imp: 0.98, strength: 100, era: 'core', recallCount: 20 }),
    p(3, '核心三', '这是核心三。', { imp: 0.97, strength: 100, era: 'core', recallCount: 20 }),
    p(10, '半信卡', '半信卡说那天是蓝色。', { confidence: 0.5 }),
    p(20, '两种说法A', '关于那次搬家，我说是周一。', { confidence: 0.85, conflictWith: [{ id: 21, why: '同一件事两个日期' }] }),
    p(21, '两种说法B', '关于那次搬家，我说是周二。', { confidence: 0.85, conflictWith: [{ id: 20, why: '同一件事两个日期' }] }),
    p(30, '缺哪天', '那次去海边玩得很开心。', { confidence: 0.85, gaps: [{ slot: 'when', hint: '大概是哪天去的？' }] }),
    p(40, '无原话事实', '他做完了那件事。', { confidence: 0.9, imp: 0.9 }),
  ]
  writeFileSync(join(seaDir, 'data.json'), JSON.stringify({ points, edges: [], stats: { points: points.length, edges: 0, kinds: {} } }), 'utf8')
  mountAutoInject({ on() {}, get() { return null } })
  const build = (q) => globalThis.__dshInjectBuild('test', q)

  const h = build('半信卡 蓝色 那天')
  assert.match(h, /【答法·软说】/, '半信卡没有软说提示')
  assert.match(h, /半信卡/, '半信卡没进上下文')

  const t = build('两种说法 搬家 周一 周二')
  assert.match(t, /【答法·两种说法】/, '冲突对没有两说提示')
  assert.match(t, /两种说法A/, '两种说法A 没进上下文')
  assert.match(t, /两种说法B/, '两种说法B 没被 pair lock 带进来')

  const a = build('缺哪天 海边 是哪天')
  assert.match(a, /【答法·先问一句】/, '缺槽没有反问提示')
  assert.match(a, /大概是哪天去的？/, '缺槽问句没带进来')

  const n = build('无原话事实 那件事 做没做')
  assert.match(n, /【答法·软说】/, '无原话事实没软说提示')
  assert.match(n, /没绑到你的原话/, '注入里的无原话软说话术没带进来')
  console.log(JSON.stringify({ ok: true }))
}

function parent() {
  const home = mkdtempSync(join(tmpdir(), 'shihai-answer-inject-'))
  try {
    const r = spawnSync(process.execPath, [self], {
      env: { ...process.env, SHIHAI_ANSWER_CHILD: '1', USERPROFILE: home, HOME: home, C2_NO_REFUSAL_LOG: '1' },
      encoding: 'utf8', timeout: 120000,
    })
    if (r.status !== 0) throw new Error('子进程失败：' + (r.stderr || r.stdout || '').slice(0, 1800))
    const last = (r.stdout || '').trim().split(/\r?\n/).filter(Boolean).pop()
    assert.equal(JSON.parse(last).ok, true)
    console.log('PASS 答法进注入：半信软说、冲突两说+pair lock、缺槽只问一句、无原话事实软说')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

try {
  if (process.env.SHIHAI_ANSWER_CHILD === '1') await child()
  else parent()
} catch (e) {
  console.error('FAIL ' + (e && e.stack ? e.stack : e))
  process.exitCode = 1
}
