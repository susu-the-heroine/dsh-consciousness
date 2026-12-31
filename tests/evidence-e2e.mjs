#!/usr/bin/env node
/**
 * 证据绑定端到端：用隔离的临时 HOME 起一个子进程，
 * 走真实 memory_add → data.json → memory_trace 链路，不碰真库。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const self = fileURLToPath(import.meta.url)

async function child() {
  const { addTool, traceTool } = await import('../lib/tools.js')
  const { appendRaw, readRaw } = await import('../lib/evidence.js')
  const { rememberUserRawRef } = await import('../lib/rawref.js')
  const { readSea } = await import('../lib/store.js')
  const sea = 'e2e'
  const sid = 'sid-e2e'
  const quote = '我答应你，下周把机器配好。'
  const ref = appendRaw(sea, 'user', quote)
  assert.ok(ref && ref.file, '原话没写进 raw')
  rememberUserRawRef(sid, ref, sea)

  const r = await addTool.execute({
    title: '端到端证据测试',
    text: '他答应下周把机器配好。',
    kind: 'fact',
    sea,
    imp: 0.8,
    arousal: 5,
    polarity: 1,
  }, { agent: { session: { header: { id: sid } } } })
  assert.ok(r && r.ok, 'memory_add 失败：' + JSON.stringify(r))
  const data = readSea(sea)
  const p = (data.points || []).find((x) => x.title === '端到端证据测试')
  assert.ok(p, '没写进 data.json')
  assert.ok(p.evidenceRef && p.evidenceRef.file === ref.file && p.evidenceRef.line === ref.line, 'evidenceRef 没挂到用户原话')
  assert.equal(p.evidenceSource, 'user')
  assert.equal(p.text, '他答应下周把机器配好。')
  assert.equal(p.evidence, '他答应下周把机器配好。')
  assert.equal(readRaw(sea, p.evidenceRef).text, quote)

  const tr = await traceTool.execute({ id: p.id, sea })
  assert.ok(tr && tr.ok, 'memory_trace 失败')
  assert.match(tr.log, /证据（你的原话）/)
  assert.match(tr.log, /摘要（记忆正文，不是原话）/)
  assert.match(tr.log, /我答应你，下周把机器配好/)

  // 没有原话的写入：不能挂 evidenceRef，trace 要直说
  const r2 = await addTool.execute({
    title: '无原话测试',
    text: '只有一条摘要，没有对应的用户原话。',
    kind: 'fact',
    sea,
    imp: 0.7,
  }, { agent: { session: { header: { id: 'sid-without-raw' } } } })
  assert.ok(r2 && r2.ok, '第二条 memory_add 失败：' + JSON.stringify(r2))
  const p2 = (readSea(sea).points || []).find((x) => x.title === '无原话测试')
  assert.ok(p2, '第二条没写进 data.json')
  assert.equal(p2.evidenceRef, null, '没有原话却挂了 evidenceRef')
  assert.equal(p2.evidenceSource, 'memory')
  const tr2 = await traceTool.execute({ id: p2.id, sea })
  assert.match(tr2.log, /未绑到你的原话/)
  assert.doesNotMatch(tr2.log, /证据（你的原话）/)

  console.log(JSON.stringify({ ok: true, ids: [p.id, p2.id], ref }))
}

function parent() {
  const home = mkdtempSync(join(tmpdir(), 'shihai-evidence-e2e-'))
  try {
    const env = {
      ...process.env,
      SHIHAI_E2E_CHILD: '1',
      USERPROFILE: home,
      HOME: home,
      DSH_WRITER: 'js',
      C2_NO_REFUSAL_LOG: '1',
    }
    const r = spawnSync(process.execPath, [self], { env, encoding: 'utf8', timeout: 120000 })
    if (r.status !== 0) {
      throw new Error('子进程失败：' + (r.stderr || r.stdout || '').slice(0, 1200))
    }
    const line = (r.stdout || '').trim().split(/\r?\n/).filter(Boolean).pop()
    const out = JSON.parse(line)
    assert.equal(out.ok, true)
    console.log('PASS 证据端到端：有原话挂原话，无原话不冒充；memory_trace 分开显示')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

try {
  if (process.env.SHIHAI_E2E_CHILD === '1') await child()
  else parent()
} catch (e) {
  console.error('FAIL ' + (e && e.stack ? e.stack : e))
  process.exitCode = 1
}
