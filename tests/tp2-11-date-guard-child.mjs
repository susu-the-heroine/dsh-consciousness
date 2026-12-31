#!/usr/bin/env node
/** T-P2-11 日期守卫 e2e 子进程：临时 HOME，假 LLM，跑真实 extractMemories / runAutoExtract / writeCandidates。
 *  由 tests/tp2-11-date-guard.mjs 调起；只读 live 之外的临时沙箱，不碰真海。 */
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const tmp = mkdtempSync(join(tmpdir(), 'tp2-11-date-'))
process.env.USERPROFILE = tmp
process.env.HOME = tmp
process.env.C2_NO_REFUSAL_LOG = '1'

const A = await import('../lib/autoextract.js')
const { runAutoExtract, writeCandidates, extractMemories, buildPrompt } = A
const { readSea } = await import('../lib/store.js')
const auditPath = join(tmp, '.dsh', 'consciousness-audit.log')
const NOW = Date.parse('2026-12-31T02:00:00+08:00')

const fakeLlm = (text, capture) => ({
  stream(opts) {
    if (capture) capture.opts = opts
    return (async function* () {
      yield { type: 'text-delta', text }
      yield { type: 'finish', reason: { kind: 'stop' } }
    })()
  },
})
const mkCtx = (llm) => ({
  get(name) {
    if (name === 'llm') return llm
    if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'fake', model: 'fake' }) }
    return null
  },
})
const agent = { session: { header: { id: 'sid-date' } } }
const readCards = () => {
  try { return readSea('main').points || [] } catch { return [] }
}
const auditRows = () => {
  try {
    return readFileSync(auditPath, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
  } catch { return [] }
}
const candJson = (title, text, kind = 'fact', category = ['决定']) => JSON.stringify([{ title, text, kind, category }])

const results = {}

// s1：12-27 臆造日期（raw 12-30）→ 剥掉后落卡
{
  const userText = '我决定以后每天六点起床跑步。'
  const evidenceRef = { file: '2026-12-30.jsonl', line: 1, quote: userText, at: Date.parse('2026-12-30T21:00:00+08:00') }
  const r = await runAutoExtract({
    ctx: mkCtx(fakeLlm(candJson('晨跑', '2026-12-27，他决定以后每天六点起床跑步。'))), agent, sid: 's1', sea: 'main',
    userText, reply: '好。', evidenceRef,
  })
  const cards = readCards()
  const card = cards.find((p) => /每天六点起床跑步/.test(p.text || ''))
  const arows = auditRows().filter((x) => x.k === 'auto-extract' || x.k === 'auto-extract-date-guard')
  results.s1 = {
    written: r.written, card: card ? { title: card.title, text: card.text } : null,
    hasWrongDate: !!card && /2026-12-27/.test(String(card.title || '') + ' ' + String(card.text || '')),
    dateGuard: arows.filter((x) => x.k === 'auto-extract' && x.dateGuard).map((x) => x.dateGuard).pop() || null,
    guardAudit: arows.some((x) => x.k === 'auto-extract-date-guard'),
  }
}

// s2：raw 12-29 的 12-27 → 剥掉
{
  const userText = '我感觉你写的不对 你把识海和识胎分开了 但是他们现在是一体的 还有就是这是宣传的 又不是技术报告'
  const evidenceRef = { file: '2026-12-28.jsonl', line: 280, quote: userText.slice(0, 40), at: Date.parse('2026-12-28T21:41:49+08:00') }
  const r = await runAutoExtract({
    ctx: mkCtx(fakeLlm(candJson('识海与识胎是一体的', '2026-12-27，他纠正助手：把识海和识胎分开写是不对的，二者现在是一体的。'))), agent, sid: 's2', sea: 'main',
    userText, reply: '好。', evidenceRef,
  })
  const card = readCards().find((p) => /识海和识胎分开写/.test(p.text || ''))
  results.s2 = { written: r.written, card: card ? { title: card.title, text: card.text } : null, hasWrongDate: !!card && /2026-12-27/.test(String(card.title || '') + ' ' + String(card.text || '')) }
}

// s3：原话里明确有 12月25日 → 保留（含 2026-12-25）
{
  const userText = '我生日是12月25日，别忘了。'
  const evidenceRef = { file: '2026-12-30.jsonl', line: 3, quote: userText, at: Date.parse('2026-12-30T22:00:00+08:00') }
  const r = await runAutoExtract({
    ctx: mkCtx(fakeLlm(candJson('生日是12月25日', '2026-12-25，他生日是12月25日。'))), agent, sid: 's3', sea: 'main',
    userText, reply: '好。', evidenceRef,
  })
  const card = readCards().find((p) => /生日是12月25日/.test(p.text || ''))
  results.s3 = { written: r.written, card: card ? { title: card.title, text: card.text } : null, keptDate: !!card && /12月25日/.test(card.text || '') }
}

// s4：日期 == raw 日 → 保留（不同 raw 行，避开同段去重）
{
  const userText = '我以后每周日去爬千佛山。'
  const evidenceRef = { file: '2026-12-30.jsonl', line: 200, quote: userText, at: Date.parse('2026-12-30T22:10:00+08:00') }
  const r = await runAutoExtract({
    ctx: mkCtx(fakeLlm(candJson('每周爬千佛山', '2026-12-30，他以后每周日都去爬千佛山。'))), agent, sid: 's4', sea: 'main',
    userText, reply: '好。', evidenceRef,
  })
  const card = readCards().find((p) => /每周日都去爬千佛山/.test(p.text || ''))
  results.s4 = { written: r.written, card: card ? { title: card.title, text: card.text } : null, keptRawDate: !!card && /2026-12-30/.test(card.text || '') }
}

// s5：原话「昨天」→ 12-28 由相对日推出 → 保留
{
  const userText = '我昨天去了北京见客户。'
  const evidenceRef = { file: '2026-12-29.jsonl', line: 100, quote: userText, at: Date.parse('2026-12-29T10:00:00+08:00') }
  const r = await runAutoExtract({
    ctx: mkCtx(fakeLlm(candJson('去北京见客户', '2026-12-28，他去北京见了客户。'))), agent, sid: 's5', sea: 'main',
    userText, reply: '好。', evidenceRef,
  })
  const card = readCards().find((p) => /去北京见了客户/.test(p.text || ''))
  results.s5 = { written: r.written, card: card ? { title: card.title, text: card.text } : null, keptDerived: !!card && /2026-12-28/.test(card.text || '') }
}

// s6：直接调 writeCandidates（绕过 extractMemories）也要拦
{
  const userText = '我报了个游泳班，每周三晚上去。'
  const out = await writeCandidates(
    [{ title: '游泳班', text: '2026-12-27，他报了个游泳班，每周三晚上去。', kind: 'fact', category: ['决定'] }],
    { agent, sea: 'main', userText, evidenceRef: { file: '2026-12-30.jsonl', line: 300, quote: userText, at: Date.parse('2026-12-30T22:20:00+08:00') } },
  )
  const card = readCards().find((p) => /报了个游泳班/.test(p.text || ''))
  results.s6 = {
    ok: out[0] && out[0].ok, writtenId: out[0] && out[0].id,
    card: card ? { title: card.title, text: card.text } : null,
    hasWrongDate: !!card && /2026-12-27/.test(String(card.title || '') + ' ' + String(card.text || '')),
    guardAudit: auditRows().some((x) => x.k === 'auto-extract-date-guard' && x.action === 'stripped'),
  }
}

// s7：prompt 日期锚（12-28 原话，当前 12-31）；prompt 里不能再出现 2026-12-27
{
  const cap = {}
  const userText = '我感觉你写的不对 你把识海和识胎分开了 但是他们现在是一体的'
  const out = await extractMemories({
    llm: fakeLlm(candJson('识胎一体', '2026-12-27，他纠正助手：识海和识胎是一体的。'), cap),
    selection: { provider: 'fake', model: 'fake' }, userText, reply: '好。',
    now: NOW, rawAt: Date.parse('2026-12-28T21:41:49+08:00'), rawDate: '2026-12-28', msgId: 'm-date-s7',
  })
  const prompt = String(cap.opts && cap.opts.messages && cap.opts.messages[0].content[0].text || '')
  results.s7 = {
    promptHasToday: prompt.includes('2026-12-31（周四）'),
    promptHasRaw: prompt.includes('2026-12-28（周一）'),
    promptHasRule: /不许编/.test(prompt) && /日期锚/.test(prompt),
    promptLeaks270: prompt.includes('2026-12-27'),
    outText: out[0] ? out[0].text : null,
    hasWrongDate: out.some((c) => /2026-12-27/.test(String(c.title || '') + ' ' + String(c.text || ''))),
    guardAudit: auditRows().some((x) => x.k === 'auto-extract' && x.dateGuard && x.msgId === 'm-date-s7'),
  }
}

results.tmp = tmp
console.log(JSON.stringify(results))
