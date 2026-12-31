#!/usr/bin/env node
/**
 * 2026-12-31：一轮里连发几条真人消息时，自动写不能只抽最后一条。
 * 窗口抽样里 7 条「机会内漏写」有 3 条就是先发的那句被 lastHuman 顶掉。
 * 这里用临时 HOME + 假 LLM 跑真实挂载/turn-stopping：两句连发，应各调一次、各落一张卡。
 */
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const self = fileURLToPath(import.meta.url)
const M1 = '我决定以后每天六点起床跑步，先跑三个月。'
const M2 = '我更喜欢把任务放后台跑，不用在前台干等。'

const evUser = (text, id) => ({
  type: 'user/message', time: Date.now(), id: 'e-' + id,
  data: { content: [{ type: 'text', text }], source: { kind: 'user' }, role: 'user', id },
})
const evAssistant = () => ({
  type: 'assistant/message', time: Date.now() + 1,
  data: { message: { content: [{ type: 'text', text: '好。' }] } },
})

const fakeLlm = {
  stream(opts) {
    const prompt = JSON.stringify((opts && opts.messages) || [])
    let text = '[]'
    if (prompt.includes('每天六点起床跑步')) {
      text = JSON.stringify([{ title: '每天六点起床跑步', text: '他决定以后每天六点起床跑步，先跑三个月。', kind: 'fact', category: ['决定'], quote: '我决定以后每天六点起床跑步' }])
    } else if (prompt.includes('任务放后台跑')) {
      text = JSON.stringify([{ title: '任务尽量放后台跑', text: '他更喜欢把任务放后台跑，不用在前台干等。', kind: 'fact', category: ['偏好'], quote: '我更喜欢把任务放后台跑' }])
    }
    return (async function* () {
      yield { type: 'text-delta', text }
      yield { type: 'finish', reason: { kind: 'stop' } }
    })()
  },
}

async function waitFor(fn, ms = 6000) {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    const v = fn()
    if (v) return v
    await new Promise((r) => setTimeout(r, 50))
  }
  return null
}

async function child() {
  const home = process.env.USERPROFILE
  const { mountAutoInject } = await import('../lib/inject.js')
  const handlers = {}
  const events = [evAssistant()]
  const agent = {
    session: { header: { id: 'sid-multi' }, snapshotEvents: () => events },
    ctx: {
      on(ev, fn) { handlers[ev] = fn; return () => {} },
      get(name) {
        if (name === 'systemPrompt') return { context() { return () => {} } }
        if (name === 'llm') return fakeLlm
        if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'fake', model: 'fake' }) }
        return null
      },
    },
  }
  const ctx = {
    get(name) {
      if (name === 'agents') return { list: () => [agent] }
      if (name === 'llm') return fakeLlm
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'fake', model: 'fake' }) }
      return null
    },
  }
  mountAutoInject(ctx)
  assert.equal(typeof handlers['agent/inbox/inserted'], 'function', 'inbox 监听没挂上')
  assert.equal(typeof handlers['agent/turn-stopping'], 'function', 'turn-stopping 监听没挂上')

  // 两句连发（一轮里），再触发回合结束
  handlers['agent/inbox/inserted']({ message: { id: 'm1', source: { kind: 'user' }, content: [{ type: 'text', text: M1 }] } })
  handlers['agent/inbox/inserted']({ message: { id: 'm2', source: { kind: 'user' }, content: [{ type: 'text', text: M2 }] } })
  events.push(evUser(M1, 'm1'), evUser(M2, 'm2'), evAssistant())
  handlers['agent/turn-stopping']()

  const auditPath = join(home, '.dsh', 'consciousness-audit.log')
  const dataPath = join(home, '.dsh', 'consciousness-seas', 'main', 'data.json')
  const readAudits = () => {
    if (!existsSync(auditPath)) return []
    return readFileSync(auditPath, 'utf8').split(/\r?\n/).filter(Boolean).map((x) => { try { return JSON.parse(x) } catch { return null } }).filter(Boolean)
  }
  const readData = () => {
    if (!existsSync(dataPath)) return { points: [] }
    try { return JSON.parse(readFileSync(dataPath, 'utf8')) } catch { return { points: [] } }
  }
  const ok = await waitFor(() => {
    const pts = readData().points || []
    const t1 = pts.find((p) => /每天六点起床跑步/.test(String(p.title || '')))
    const t2 = pts.find((p) => /任务尽量放后台跑/.test(String(p.title || '')))
    return (t1 && t2) ? { t1, t2 } : null
  })
  const rows = readAudits()
  const calls = rows.filter((x) => x.k === 'auto-extract')
  const call1 = calls.filter((x) => x.msgId === 'm1')
  const call2 = calls.filter((x) => x.msgId === 'm2')
  try { globalThis.__dshConsciousnessInjectLifecycle__?.dispose?.() } catch {}
  if (!ok) {
    console.error('DATA', JSON.stringify(readData().points?.map((p) => p.title)))
    console.error('AUDITS', JSON.stringify(calls.map((x) => ({ msgId: x.msgId, n: x.n, reason: x.reason, ref: x.ref }))))
  }
  assert.ok(ok, '两句连发只抽到最后一条：两张卡没都落库')
  assert.equal(call1.length, 1, '先发的那句没调自动提取：' + JSON.stringify(calls.map((x) => x.msgId)))
  assert.equal(call2.length, 1, '后发的那句没调自动提取')
  assert.equal(call1[0].n, 1, '先发那句提取 n 不对')
  assert.equal(call2[0].n, 1, '后发那句提取 n 不对')
  assert.notEqual(call1[0].ref, call2[0].ref, '两条原话应各挂各的 raw 指针')
  assert.equal(ok.t1.evidenceRef && ok.t1.evidenceRef.quote, '我决定以后每天六点起床跑步', '先发卡没挂对原话指针')
  assert.equal(ok.t2.evidenceRef && ok.t2.evidenceRef.quote, '我更喜欢把任务放后台跑', '后发卡没挂对原话指针')
  // 等第一条回合的两次提取彻底收尾（RUNNING 单槽释放），再开下一轮
  await waitFor(() => readAudits().filter((x) => x.k === 'auto-extract' && (x.msgId === 'm1' || x.msgId === 'm2')).length >= 2, 3000)
  await new Promise((r) => setTimeout(r, 400))

  // 下一轮只发一句：只该多这一次调用，前两句不重跑
  const M3 = '我还是决定以后跑步都放在早上。'
  handlers['agent/inbox/inserted']({ message: { id: 'm3', source: { kind: 'user' }, content: [{ type: 'text', text: M3 }] } })
  events.push(evUser(M3, 'm3'), evAssistant())
  handlers['agent/turn-stopping']()
  const m3 = await waitFor(() => readAudits().filter((x) => x.k === 'auto-extract' && x.msgId === 'm3')[0], 6000)
  const callsAfter = readAudits().filter((x) => x.k === 'auto-extract')
  try { globalThis.__dshConsciousnessInjectLifecycle__?.dispose?.() } catch {}
  assert.ok(m3, '下一轮单条消息没触发自动提取')
  assert.equal(callsAfter.filter((x) => x.msgId === 'm1').length, 1, '上一轮先发消息被重跑')
  assert.equal(callsAfter.filter((x) => x.msgId === 'm2').length, 1, '上一轮后发消息被重跑')
  assert.equal(callsAfter.filter((x) => x.msgId === 'm3').length, 1, '单条消息调用次数不对')

  // 重启兜底：挂载时快照里已有两条未回应的真人消息，两条都要补进队列、回合结束各跑一次
  const M4 = '我把手机忘在出租车上了，司机说明天还我。'
  const M5 = '我明天下午两点要去医院复查。'
  const handlers2 = {}
  const events2 = [evAssistant(), evUser(M4, 'm4'), evUser(M5, 'm5')]
  const agent2 = {
    session: { header: { id: 'sid-multi-restart' }, snapshotEvents: () => events2 },
    ctx: {
      on(ev, fn) { handlers2[ev] = fn; return () => {} },
      get(name) {
        if (name === 'systemPrompt') return { context() { return () => {} } }
        if (name === 'llm') return fakeLlm
        if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'fake', model: 'fake' }) }
        return null
      },
    },
  }
  mountAutoInject({
    get(name) {
      if (name === 'agents') return { list: () => [agent2] }
      if (name === 'llm') return fakeLlm
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'fake', model: 'fake' }) }
      return null
    },
  })
  events2.push(evAssistant())
  handlers2['agent/turn-stopping']()
  const bf4 = await waitFor(() => readAudits().filter((x) => x.k === 'auto-extract' && x.msgId === 'm4')[0], 6000)
  const bf5 = await waitFor(() => readAudits().filter((x) => x.k === 'auto-extract' && x.msgId === 'm5')[0], 6000)
  const bfRows = readAudits().filter((x) => x.k === 'inbox-backfill')
  try { globalThis.__dshConsciousnessInjectLifecycle__?.dispose?.() } catch {}
  assert.ok(bf4, '重启兜底：先发的那条未回应消息没补跑自动提取')
  assert.ok(bf5, '重启兜底：最后一条未回应消息没补跑自动提取')
  assert.notEqual(bf4.ref, bf5.ref, '重启兜底两条消息应各挂各的 raw 指针')
  assert.ok(bfRows.length >= 1, '重启兜底审计没写')
  console.log(JSON.stringify({ ok: true, calls: callsAfter.map((x) => ({ msgId: x.msgId, n: x.n, ref: x.ref })), backfill: bfRows.length }))
}

function parent() {
  const home = mkdtempSync(join(tmpdir(), 'shihai-multiturn-'))
  try {
    const r = spawnSync(process.execPath, [self], {
      env: { ...process.env, SHIHAI_MULTITURN_CHILD: '1', USERPROFILE: home, HOME: home, C2_NO_REFUSAL_LOG: '1' },
      encoding: 'utf8', timeout: 90000,
    })
    if (r.status !== 0) throw new Error('子进程失败：' + (r.stderr || r.stdout || '').slice(0, 1800))
    const last = (r.stdout || '').trim().split(/\r?\n/).filter(Boolean).pop()
    assert.equal(JSON.parse(last).ok, true)
    console.log('PASS 多消息回合：一轮连发两条，先发的那句也不再被 lastHuman 顶掉，各跑一次自动提取')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

try {
  if (process.env.SHIHAI_MULTITURN_CHILD === '1') await child()
  else parent()
} catch (e) {
  console.error('FAIL ' + (e && e.stack ? e.stack : e))
  process.exitCode = 1
}
