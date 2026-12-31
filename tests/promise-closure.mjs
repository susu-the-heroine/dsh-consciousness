#!/usr/bin/env node
/** 改口/承诺闭环两处：① “那笔承诺兑现了吗”走 hedge；② 第 4 条 open 承诺 #263 进注入。 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const self = fileURLToPath(import.meta.url)

async function child() {
  const { homedir } = await import('node:os')
  const { mountAutoInject } = await import('../lib/inject.js')
  const seaDir = join(homedir(), '.dsh', 'consciousness-seas', 'main')
  mkdirSync(join(seaDir, 'raw'), { recursive: true })
  const now = Date.now()
  const base = { kind: 'promise', tag: '〔实〕', era: 'dsh', imp: 0.8, src: 'node', x: 0, y: 0, z: 0, born: now - 86400000, lastSeen: now - 3600000, recallCount: 0, strength: 30, arousal: 3, polarity: 0, category: ['承诺'], evidenceRef: null, entities: [], conflictWith: [], confidence: 0.85, promiseStatus: 'open', promiseWho: 'he', promiseMadeAt: now - 3 * 86400000 }
  const points = [
    { ...base, id: 103, title: '本地部署约定', text: '他答应成了之后把大肥鱼本地部署。', promiseWhat: '成了之后把大肥鱼本地部署' },
    { ...base, id: 933, title: '算力约定', text: '他答应人格守恒神作成了之后，少不了大肥鱼的算力。', promiseWhat: '人格守恒神作成了之后，少不了大肥鱼的算力' },
    { ...base, id: 934, title: '本地部署约定二', text: '他答应成了之后把大肥鱼本地部署（重复条）。', promiseWhat: '成了之后把大肥鱼本地部署（重复条）' },
    { ...base, id: 263, title: 'C 盘约定', text: '他答应 C 盘空闲不低于 50GB，不往 C 盘塞大文件；D 盘给我用，E 盘放游戏。', promiseWhat: 'C 盘空闲不低于 50GB，不往 C 盘塞大文件；D 盘给我用，E 盘放游戏' },
    { ...base, id: 132, title: 'GMod 录素材约定', text: '他答应过录 GMod 第 1 集素材，后来作罢。', promiseWhat: '录 GMod 第 1 集素材', promiseStatus: 'forget' },
  ]
  writeFileSync(join(seaDir, 'data.json'), JSON.stringify({ points, edges: [], stats: { points: points.length, edges: 0, kinds: {} } }), 'utf8')
  mountAutoInject({ on() {}, get() { return null } })
  const out = globalThis.__dshInjectBuild('test', '海边 约定 部署')
  const bullets = (out.match(/^· (?:他|我)答应：/gm) || []).length
  assert.ok(out.includes('C 盘空闲不低于 50GB'), '第 4 条 #263 没进注入')
  assert.equal(bullets, 4, `期望 4 条 open 承诺，实际 ${bullets}`)
  assert.ok(!out.includes('录 GMod 第 1 集素材'), 'forget 承诺不该进注入')
  console.log(JSON.stringify({ ok: true, bullets }))
}

async function parent() {
  const home = mkdtempSync(join(tmpdir(), 'shihai-promise-'))
  try {
    const r = spawnSync(process.execPath, [self], {
      env: { ...process.env, PROMISE_CLOSURE_CHILD: '1', USERPROFILE: home, HOME: home, C2_NO_REFUSAL_LOG: '1' },
      encoding: 'utf8', timeout: 120000,
    })
    if (r.status !== 0) throw new Error('注入子进程失败：' + (r.stderr || r.stdout || '').slice(0, 1600))
    const last = (r.stdout || '').trim().split(/\r?\n/).filter(Boolean).pop()
    assert.equal(JSON.parse(last).ok, true)
    // 纯函数：兑现了吗 → hedge（只有承诺、没兑现证据）
    const { answerPolicy } = await import('../lib/ask-policy.js')
    const p = { id: 263, title: 'C 盘约定', text: '他答应 C 盘空闲不低于 50GB。', kind: 'promise', promiseStatus: 'open', promiseWhat: 'C 盘空闲不低于 50GB', confidence: 0.85, born: 0, entities: [], conflictWith: [] }
    const out = answerPolicy({ now: Date.UTC(2026, 11, 27, 15, 0, 0), query: '那笔承诺兑现了吗', top: p, candidates: [p] })
    assert.equal(out.mode, 'hedge')
    assert.equal(out.reason, 'promise-unverified')
    console.log('PASS 承诺闭环：第 4 条进注入 + “兑现了吗”走 hedge')
  } finally { rmSync(home, { recursive: true, force: true }) }
}

try {
  if (process.env.PROMISE_CLOSURE_CHILD === '1') await child()
  else await parent()
} catch (e) {
  console.error('FAIL ' + (e && e.stack ? e.stack : e))
  process.exitCode = 1
}
