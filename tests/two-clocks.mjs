#!/usr/bin/env node
/**
 * 两本时间账：事情什么时候发生（born） / 它什么时候知道（learnedAt）。
 * 单测 buildPoint，再在临时 HOME 里跑 memory_add → memory_date → memory_trace。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { buildPoint } from '../lib/writer-js.js'

const self = fileURLToPath(import.meta.url)

function unit() {
  const evAt = 555
  const p = buildPoint({
    title: '两本账',
    text: '事情发生在很久以前，今天才被告知。',
    born: 123456789,
    evidenceRef: { file: 'r.jsonl', line: 2, quote: '原话', at: evAt },
  }, [], {})
  assert.equal(p.born, 123456789, 'born 被改了')
  assert.equal(p.learnedAt, evAt, 'learnedAt 没取原话时间')

  const before = Date.now()
  const p2 = buildPoint({ title: '无原话', text: '只有摘要。' }, [], {})
  assert.ok(p2.learnedAt >= before && p2.learnedAt <= Date.now(), 'learnedAt 没记写入时刻')
  assert.ok(p2.born >= before, 'born 不该早于写入时刻')
  console.log('PASS 两本账单测：原话时间 / 写入时刻各归各')
}

async function child() {
  const { addTool, dateTool, traceTool } = await import('../lib/tools.js')
  const { appendRaw } = await import('../lib/evidence.js')
  const { rememberUserRawRef } = await import('../lib/rawref.js')
  const { readSea } = await import('../lib/store.js')
  const sea = 'two-clocks'
  const sid = 'sid-two-clocks'
  const learned = new Date(2026, 11, 20, 8, 0, 0).getTime()
  const ref = appendRaw(sea, 'user', '我去年其实没去成，今天才告诉你。', learned)
  assert.ok(ref && ref.at === learned)
  rememberUserRawRef(sid, ref, sea)
  const r = await addTool.execute({
    title: '迟到的话', text: '他今天才说，去年其实没去成。', kind: 'fact', sea, imp: 0.7,
  }, { agent: { session: { header: { id: sid } } } })
  assert.ok(r && r.ok, 'memory_add 失败：' + JSON.stringify(r))
  let d = readSea(sea)
  let p = (d.points || []).find((x) => x.title === '迟到的话')
  assert.ok(p, '没找到新记忆')
  assert.equal(p.learnedAt, learned, '写入时 learnedAt 没落盘')
  assert.ok(p.born > learned, '新写的 born 不该早于原话时间')

  const dr = await dateTool.execute({ id: p.id, when: '2026-11-01', sea })
  assert.ok(dr && dr.ok, 'memory_date 失败：' + JSON.stringify(dr))
  d = readSea(sea)
  p = d.points.find((x) => x.id === p.id)
  assert.equal(p.learnedAt, learned, 'memory_date 改了 learnedAt')

  const tr = await traceTool.execute({ id: p.id, sea })
  assert.ok(tr && tr.ok, 'memory_trace 失败')
  assert.match(tr.log, /事在：2026-11-01/)
  assert.match(tr.log, /记于：2026-12-20/)
  console.log(JSON.stringify({ ok: true }))
}

function parent() {
  unit()
  const home = mkdtempSync(join(tmpdir(), 'shihai-two-clocks-'))
  try {
    const r = spawnSync(process.execPath, [self], {
      env: { ...process.env, SHIHAI_TWO_CLOCKS_CHILD: '1', USERPROFILE: home, HOME: home, C2_NO_REFUSAL_LOG: '1' },
      encoding: 'utf8', timeout: 120000,
    })
    if (r.status !== 0) throw new Error('子进程失败：' + (r.stderr || r.stdout || '').slice(0, 1500))
    const last = (r.stdout || '').trim().split(/\r?\n/).filter(Boolean).pop()
    assert.equal(JSON.parse(last).ok, true)
    console.log('PASS 两本账端到端：别时、钉事在、记于不动')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

try {
  if (process.env.SHIHAI_TWO_CLOCKS_CHILD === '1') await child()
  else parent()
} catch (e) {
  console.error('FAIL ' + (e && e.stack ? e.stack : e))
  process.exitCode = 1
}
