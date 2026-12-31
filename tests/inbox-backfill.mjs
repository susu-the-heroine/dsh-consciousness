#!/usr/bin/env node
/** 重启/热重载后第一条真人消息的兜底：会话快照里还在等回应的 user/message → lastHuman + raw 指针。 */
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const self = fileURLToPath(import.meta.url)
// 2026-12-27：时间原来写死 1798299999000，挂载兜底只补「10 分钟内」的新消息，
// 过了零点测试就必挂。改成相对现在，测试不再看钟。
const evUser = (text, extra = {}) => ({
  type: 'user/message', seq: 1, time: Date.now() - 60000, id: 'e1',
  data: { content: [{ type: 'text', text }], source: { kind: 'user' }, role: 'user', id: 'm-1', ...extra },
})
const evAssistant = () => ({ type: 'assistant/message', seq: 2, time: Date.now() - 58000, data: { message: { content: [{ type: 'text', text: '好。' }] } } })

async function child() {
  const home = process.env.USERPROFILE
  // 时间基准统一取「现在」：跨零点时事件、raw 行、挂载兜底落在同一天/同一文件。
  const nowAt = Date.now() - 5000
  const { pendingUserFromEvents, findRawUserLine } = await import('../lib/userevents.js')
  const { appendRaw } = await import('../lib/evidence.js')
  // 1) 纯函数：只认「最新 user/message 在最新 assistant/message 之后」的真人话
  const ok = pendingUserFromEvents([evAssistant(), evUser('我决定以后每天六点起床跑步。')])
  assert.equal(ok && ok.text, '我决定以后每天六点起床跑步。')
  assert.equal(ok && ok.msgId, 'm-1')
  assert.equal(pendingUserFromEvents([evUser('我决定以后每天六点起床跑步。'), evAssistant()]), null, '已经回过的消息不该补')
  assert.equal(pendingUserFromEvents([evAssistant(), evUser('<goal_round>自动')]), null, '自动消息不该补')
  assert.equal(pendingUserFromEvents([evAssistant(), evUser('别的事', { source: { kind: 'consciousness-selfcheck' } })]), null, '自家回声不该补')
  assert.equal(pendingUserFromEvents([evAssistant(), evUser('第一条'), evUser('第二条')]).text, '第二条')
  // 2) raw 复用：同一句只落一行，findRawUserLine 能找回同一行
  const r1 = appendRaw('main', 'user', '旧自行车送给小林了，他下周去杭州上班。', nowAt)
  assert.ok(r1 && r1.line >= 1)
  const found = findRawUserLine('main', '旧自行车送给小林了，他下周去杭州上班。', nowAt)
  assert.equal(found && found.file, r1.file)
  assert.equal(found && found.line, r1.line)
  assert.equal(findRawUserLine('main', '库.里.没.有.这.句', nowAt), null)
  const rawPath = join(home, '.dsh', 'consciousness-seas', 'main', 'raw', found.file)
  const rawLines = readFileSync(rawPath, 'utf8').split('\n').filter(Boolean)
  assert.equal(rawLines.length, 1, 'raw 只应有一行')
  // 3) 挂载集成：session 里有一条还没回应的真人消息 → 挂载后自动补 lastHuman/raw
  const { mountAutoInject } = await import('../lib/inject.js')
  const events = [evAssistant(), { ...evUser('我今天把楼下那辆旧自行车送给小林了，他下周去杭州上班。', { id: 'm-backfill' }), time: nowAt }]
  const agent = {
    session: { header: { id: 'sid-backfill' }, snapshotEvents: () => events },
    ctx: {
      on() { return () => {} },
      get(name) {
        if (name === 'systemPrompt') return { context() { return () => {} } }
        return null
      },
    },
  }
  const ctx = { get(name) { return name === 'agents' ? { list: () => [agent] } : null } }
  mountAutoInject(ctx)
  const auditPath = join(home, '.dsh', 'consciousness-audit.log')
  // 2026-12-27：原来只等 160ms，preflight 连跑 39 项时挂载偶发慢半拍就误报「没补」。
  // 改成轮询最多 2s，看到审计行就收，不靠固定 sleep 赌机器快慢。
  let bf = []
  let rows = []
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 50))
    if (!existsSync(auditPath)) continue
    rows = readFileSync(auditPath, 'utf8').split('\n').filter(Boolean).map((x) => { try { return JSON.parse(x) } catch { return null } }).filter(Boolean)
    bf = rows.filter((x) => x.k === 'inbox-backfill')
    if (bf.length) break
  }
  try { globalThis.__dshConsciousnessInjectLifecycle__?.dispose?.() } catch {}
  assert.ok(existsSync(auditPath), '没有 audit 日志')
  assert.equal(bf.length, 1, '挂载没有补第一条真人消息')
  assert.equal(bf[0].msgId, 'm-backfill')
  assert.equal(bf[0].hasRef, true, '补回消息时应挂上 raw 指针')
  const raw2 = readFileSync(rawPath, 'utf8').split('\n').filter(Boolean)
  assert.equal(raw2.length, 2, '同一句兜底只应多一行 raw')
  console.log(JSON.stringify({ ok: true, backfill: bf.length }))
}

function parent() {
  const home = mkdtempSync(join(tmpdir(), 'shihai-backfill-'))
  try {
    const r = spawnSync(process.execPath, [self], {
      env: { ...process.env, SHIHAI_BACKFILL_CHILD: '1', USERPROFILE: home, HOME: home, C2_NO_REFUSAL_LOG: '1' },
      encoding: 'utf8', timeout: 60000,
    })
    if (r.status !== 0) throw new Error('子进程失败：' + (r.stderr || r.stdout || '').slice(0, 1800))
    const last = (r.stdout || '').trim().split(/\r?\n/).filter(Boolean).pop()
    assert.equal(JSON.parse(last).ok, true)
    console.log('PASS 重启兜底：会话里未回应的第一条真人消息补进 lastHuman + raw，自动写不再空跑')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

try {
  if (process.env.SHIHAI_BACKFILL_CHILD === '1') await child()
  else parent()
} catch (e) {
  console.error('FAIL ' + (e && e.stack ? e.stack : e))
  process.exitCode = 1
}
