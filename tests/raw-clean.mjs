#!/usr/bin/env node
/** raw 噪声清理：只压相邻且时间近的重复；真重复发言、evidenceRef 指向的行都保留。 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { planRawNoise } from '../lib/raw-noise.js'

const self = fileURLToPath(import.meta.url)

async function child() {
  const { mkdirSync, writeFileSync, readFileSync, existsSync } = await import('node:fs')
  const { homedir } = await import('node:os')
  const { createHash } = await import('node:crypto')
  const { SEAS_DIR } = await import('../lib/paths.js')
  const { verifyRaw } = await import('../lib/evidence.js')
  const sea = 'rc'
  const dir = join(SEAS_DIR, sea, 'raw')
  mkdirSync(dir, { recursive: true })
  const day = '2026-12-26.jsonl'
  const H = (prev, at, who, text, attr) => createHash('sha256').update(String(prev || '') + '|' + String(at) + '|' + String(who) + '|' + String(text) + (attr ? '|' + String(attr) : '')).digest('hex').slice(0, 32)
  const specs = [
    ['user', 'hello', 1000],
    ['me', 'hi', 1500],
    ['me', 'hi', 1550],
    ['user', '<goal_round>\nObjective: "把识海做成顶尖"', 2000],
    ['user', '<goal_round>\nObjective: "把识海做成顶尖"', 2050],
    ['user', 'hello', 900000],
    ['user', 'later', 900100, 'user'],
    ['me', 'done', 900200],
  ]
  let prev = ''
  const rows = specs.map(([who, text, at, attr]) => {
    const hash = H(prev, at, who, text, attr)
    const row = { at, who, text, ...(attr ? { attribution: attr } : {}), prev, hash }
    prev = hash
    return JSON.stringify(row)
  })
  writeFileSync(join(dir, day), rows.join('\n') + '\n', 'utf8')
  writeFileSync(join(SEAS_DIR, sea, 'data.json'), JSON.stringify({
    points: [{
      id: 1, title: 'later', text: 'later',
      evidenceRef: { file: day, line: 7, quote: 'later' },
      evidenceRefs: [{ file: day, line: 6, quote: 'hello' }, { file: day, line: 7, quote: 'later', role: 'support' }],
    }],
    edges: [], stats: {},
  }), 'utf8')

  const r = spawnSync(process.execPath, [join(process.cwd(), 'scripts', 'clean-raw-noise.mjs'), '--sea', sea, '--file', day, '--apply', '--yes'], {
    env: { ...process.env, USERPROFILE: homedir(), HOME: homedir() }, encoding: 'utf8', timeout: 60000,
  })
  assert.equal(r.status, 0, '清理脚本失败：' + (r.stderr || r.stdout).slice(0, 1000))
  const out = JSON.parse(r.stdout.slice(r.stdout.indexOf('{')))
  assert.equal(out.keep, 5, '保留行数不对：' + JSON.stringify(out))
  assert.equal(out.remove, 3, '移出行数不对')
  const now = readFileSync(join(dir, day), 'utf8').split('\n').filter(Boolean)
  const recs = now.map((x) => JSON.parse(x))
  assert.equal(recs.filter((x) => x.who === 'user' && x.text === 'hello').length, 2, '两次真实 hello 被压成一次')
  assert.equal(recs.filter((x) => x.who === 'me' && x.text === 'hi').length, 1, '相邻重复 me 没压')
  assert.equal(recs.filter((x) => String(x.text).startsWith('<goal_round>')).length, 0, 'goal_round 没清')
  const d = JSON.parse(readFileSync(join(SEAS_DIR, sea, 'data.json'), 'utf8'))
  assert.equal(d.points[0].evidenceRef.line, 4, 'evidenceRef 没重映射')
  assert.equal(d.points[0].evidenceRefs[0].line, 3, 'evidenceRefs[0] 没重映射')
  assert.equal(d.points[0].evidenceRefs[1].line, 4, 'evidenceRefs[1] 没重映射')
  assert.equal(recs[3].text, 'later', '重映射后的行不是 later')
  const v = verifyRaw(sea, day)
  assert.equal(v.linear, true, '重链后线性不成立')
  assert.equal(v.problems.length, 0, '重链后有问题：' + JSON.stringify(v.problems))
  const baks = (await import('node:fs')).readdirSync(SEAS_DIR + '/' + sea).filter((x) => x.startsWith('raw-clean-') || x.startsWith('data.json.raw-clean-'))
  assert.ok(baks.length >= 1, '没有备份')
  console.log(JSON.stringify({ ok: true, kept: out.keep, removed: out.remove, bak: baks.length }))
}

function unit() {
  const recs = [
    { who: 'user', text: 'hello', at: 1000 },
    { who: 'me', text: 'hi', at: 1500 },
    { who: 'me', text: 'hi', at: 1550 },
    { who: 'user', text: '<goal_round>\nObjective: "x"', at: 2000 },
    { who: 'user', text: '<goal_round>\nObjective: "x"', at: 2050 },
    { who: 'user', text: 'hello', at: 900000 },
    { who: 'me', text: 'hi', at: 900500 },
  ]
  const p = planRawNoise(recs)
  assert.deepEqual(p.map((x) => x.kind), ['keep', 'keep', 'duplicate', 'auto', 'auto', 'keep', 'keep'])
  const q = planRawNoise(recs, new Set([3]))
  assert.equal(q[2].keep, true, '被 evidenceRef 指着的重复行不该删')
  console.log('PASS raw 噪声计划：相邻+2秒才压，真重复发言保留，证据行保护')
}

function parent() {
  unit()
  const home = mkdtempSync(join(tmpdir(), 'shihai-raw-clean-'))
  try {
    const r = spawnSync(process.execPath, [self], {
      env: { ...process.env, SHIHAI_RAWCLEAN_CHILD: '1', USERPROFILE: home, HOME: home, C2_NO_REFUSAL_LOG: '1' },
      encoding: 'utf8', timeout: 120000,
    })
    if (r.status !== 0) throw new Error('子进程失败：' + (r.stderr || r.stdout || '').slice(0, 1800))
    const last = (r.stdout || '').trim().split(/\r?\n/).filter(Boolean).pop()
    assert.equal(JSON.parse(last).ok, true)
    console.log('PASS raw 清理：保留两次真 hello、压掉重复 me/goal_round、evidenceRef 重映射、链重建')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

try {
  if (process.env.SHIHAI_RAWCLEAN_CHILD === '1') await child()
  else parent()
} catch (e) {
  console.error('FAIL ' + (e && e.stack ? e.stack : e))
  process.exitCode = 1
}
