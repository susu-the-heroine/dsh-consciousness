#!/usr/bin/env node
/**
 * H564 残余 3 条 [] 的产品侧回归（临时 HOME + 假 LLM，不碰 live）：
 *   - 2 条纯问句（12-29:329 / 12-29:351）：不是事实/决定，也不含本人明说的情绪；新 prompt 明确不抽，假 LLM 回 [] → 0 卡。
 *   - 1 条短决定（12-30:451「换成他吧 这样通用」）：带长期通用理由，新 prompt 允许抽 1 条；走完整 runAutoExtract 应落卡。
 * 同时核对：0「用户」开头、0 core、quote 逐字、日期守卫/日期锚不变、新规则不进 12-27、旧假阳控制句（放桌面）不被新规则推着写。
 * 注意：假 LLM 只能验证 prompt/parse/写入闸；**真模型召回率与误写率未测**，见报告残余。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const self = fileURLToPath(import.meta.url)
const FIXED_NOW = Date.parse('2026-12-31T12:00:00+08:00')
const RAW = {
  q1: { text: '你觉得我进下一轮的概率大吗', file: '2026-12-29.jsonl', line: 329, at: 1798536352165, rawDate: '2026-12-29' },
  q2: { text: '你觉得他们啥时候会有消息', file: '2026-12-29.jsonl', line: 351, at: 1798536936490, rawDate: '2026-12-29' },
  d1: { text: '换成他吧 这样通用', file: '2026-12-30.jsonl', line: 451, at: 1798643085275, rawDate: '2026-12-30' },
}

function fakeLlm(replyText, capture) {
  return {
    stream(opts) {
      if (capture) capture.push(JSON.stringify((opts && opts.messages) || []))
      return (async function* () {
        yield { type: 'text-delta', text: replyText }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    },
  }
}

async function child() {
  const {
    buildPrompt, parseCandidates, shouldAutoExtractText, groundQuote, sanitizeCandidateDates, runAutoExtract,
  } = await import('../lib/autoextract.js')
  const { readSea } = await import('../lib/store.js')

  // 1) prompt 规则/例子/日期锚检查（3 条原话都跑）
  for (const [name, r] of Object.entries(RAW)) {
    const p = buildPrompt(r.text, '好。', { now: FIXED_NOW, rawAt: r.at, rawDate: r.rawDate })
    assert.ok(p.includes('短句里的明确决定/偏好也抽'), name + ' 缺短决定规则')
    assert.ok(p.includes('问句只抽明说的内容'), name + ' 缺问句规则')
    assert.ok(p.includes('放到桌面吧'), name + ' 缺一次性动作反例')
    assert.ok(p.includes('这次能进下一轮吗'), name + ' 缺纯问句反例')
    assert.ok(p.includes('日期锚'), name + ' 缺日期锚')
    assert.ok(p.includes(r.rawDate), name + ' 缺原话日期锚')
    assert.ok(!p.includes('2026-12-27'), name + ' prompt 泄露 12-27')
  }
  const tpl = buildPrompt('原话', '回复', { now: FIXED_NOW, rawAt: FIXED_NOW, rawDate: '2026-12-30' })
  assert.ok(!tpl.includes('2026-12-27'), 'prompt 模板泄露 12-27')
  assert.ok(!tpl.includes('2026-12-27 圆桌'), '旧口径日期仍在 prompt')
  // 例子用同型改写，不照搬 3 条样本原句——否则假 LLM 回放只是自证。
  for (const s of [RAW.q1.text, RAW.q2.text, RAW.d1.text]) assert.ok(!tpl.includes(s), 'prompt 模板照搬了样本原句：' + s)

  // 2) 机会闸不变：3 条原话都仍是可跑机会（只改 prompt，不放宽/不收紧入口）
  for (const [name, r] of Object.entries(RAW)) {
    assert.equal(shouldAutoExtractText(r.text), true, name + ' 不该被入口闸跳过')
  }
  assert.equal(shouldAutoExtractText('放桌面吧'), false, '「放桌面吧」仍走短句闸（不进模型）')
  assert.equal(shouldAutoExtractText('先不管硅基生命先弄咱们的文档'), true, '旧控制句应仍进机会闸（由 prompt 判不记）')
  assert.equal(shouldAutoExtractText('只把那个文档放桌面就行'), true, '旧控制句应仍进机会闸')

  // 3) parse 不变：[] 仍空；"用户…" 仍归一成 "他…"；编的引文仍清空
  assert.deepEqual(parseCandidates('[]'), [])
  const norm = parseCandidates('[{"title":"用他","text":"用户要求文档统一用他。","kind":"fact","category":["决定"],"quote":"编的引文"}]')
  assert.equal(norm.length, 1)
  assert.ok(!/^用户/.test(norm[0].text), '正文仍以用户开头')
  assert.ok(!/^用户/.test(norm[0].title), '标题仍以用户开头')
  assert.equal(groundQuote(norm[0].quote, RAW.d1.text), '', '编的引文没被清掉')

  // 4) 日期守卫不变：原话里没有 12-27，候选写 12-27 必须被改/剥
  const badDate = sanitizeCandidateDates(
    { title: '文档统一用他', text: '2026-12-27 他决定文档统一用「他」。' },
    { userText: RAW.d1.text, rawDate: RAW.d1.rawDate, now: FIXED_NOW },
  )
  assert.equal(badDate.changed, true, '坏日期没被日期守卫处理')
  assert.ok(!/2026-12-27/.test(String((badDate.candidate && badDate.candidate.title) || '') + ' ' + String((badDate.candidate && badDate.candidate.text) || '')), '坏日期仍留在候选')

  // 5) 端到端回放：12-30:451 应落 1 卡
  const cand451 = {
    title: 'README 统一用「他」',
    text: '他要求 README 统一用「他」不用「她」，理由是「这样通用」。',
    kind: 'fact',
    category: ['决定'],
    quote: '换成他吧 这样通用',
  }
  const cap451 = []
  const mkCtx = (llm) => ({
    get(name) {
      if (name === 'llm') return llm
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'fake', model: 'fake' }) }
      return null
    },
  })
  const r451 = await runAutoExtract({
    ctx: mkCtx(fakeLlm(JSON.stringify([cand451]), cap451)),
    agent: { session: { header: { id: 'sid-h564-451' } } }, sid: 'sid-h564-451', sea: 'main',
    userText: RAW.d1.text, reply: '已把「她」都换成「他」，20 处一起改了。',
    evidenceRef: { file: RAW.d1.file, line: RAW.d1.line, quote: RAW.d1.text, at: RAW.d1.at },
  })
  assert.equal(r451.written, 1, '12-30:451 短决定没落卡：' + JSON.stringify(r451))
  const d451 = readSea('main')
  const pts451 = (d451 && d451.points) || []
  const card451 = pts451.find((p) => /README/.test(String(p.title || '')))
  assert.ok(card451, '12-30:451 卡不在库里')
  assert.ok(!/^用户/.test(String(card451.title || '')) && !/^用户/.test(String(card451.text || '')), '新卡仍以用户开头')
  assert.ok(!card451.core && !card451.pinned, '自动写新卡不该 core/pinned')
  assert.equal(String(card451.evidenceRef && card451.evidenceRef.quote), '换成他吧 这样通用', '新卡 quote 不是逐字原话')
  assert.ok(!/2026-12-27/.test(String(card451.title || '') + ' ' + String(card451.text || '')), '新卡带臆造日期 12-27')
  assert.ok(!/2026-12-\d\d/.test(String(card451.text || '')), '新卡不该硬写原话没有的绝对日期')
  assert.equal(card451.category && card451.category[0], '决定', '新卡类别应是决定')
  assert.ok(cap451.length === 1 && cap451[0].includes('短句里的明确决定/偏好也抽'), '抽取请求没带新规则')

  // 6) 2 条纯问句 + 2 条旧一次性动作：假 LLM 按新规则回 [] → 0 卡（旧假阳不增）
  for (const [name, r, reply] of [
    ['q1', RAW.q1, '进下一轮我估 45%，四成到五成。'],
    ['q2', RAW.q2, '按通知两个工作日，周三到周四最可能有消息。'],
    ['oneoff1', { text: '先不管硅基生命先弄咱们的文档', file: '2026-12-30.jsonl', line: 447, at: 1798642912834 }, '好，先弄文档。'],
    ['oneoff2', { text: '只把那个文档放桌面就行', file: '2026-12-30.jsonl', line: 454, at: 1798643159070 }, '好，只放那一个。'],
  ]) {
    const cap = []
    const r0 = await runAutoExtract({
      ctx: mkCtx(fakeLlm('[]', cap)),
      agent: { session: { header: { id: 'sid-h564-' + name } } }, sid: 'sid-h564-' + name, sea: 'main',
      userText: r.text, reply, evidenceRef: { file: r.file, line: r.line, quote: r.text, at: r.at },
    })
    assert.equal(r0.written, 0, name + ' 不该落卡：' + JSON.stringify(r0))
    assert.equal(r0.extracted, 0, name + ' 假 LLM 回 [] 却解析出候选')
    assert.ok(cap.length === 1 && cap[0].includes('问句只抽明说的内容'), name + ' 抽取请求缺问句规则')
  }
  const ptsAfter = (readSea('main').points || [])
  assert.equal(ptsAfter.length, pts451.length, '纯问句/一次性动作多落卡了')

  console.log(JSON.stringify({
    ok: true,
    d451: { written: r451.written, title: card451.title, text: card451.text, quote: card451.evidenceRef.quote, core: !!card451.core },
    rejected: ['2026-12-29:329', '2026-12-29:351'],
    oldOneOff: ['先不管硅基生命先弄咱们的文档', '只把那个文档放桌面就行'],
    rules: { shortDecision: true, questionOnlyExplicit: true, noLeak1227: true, opportunityGateUnchanged: true },
  }))
}

function parent() {
  const home = mkdtempSync(join(tmpdir(), 'shihai-autoextract-miss-'))
  try {
    const r = spawnSync(process.execPath, [self], {
      env: { ...process.env, SHIHAI_AUTOEXTRACT_MISS_CHILD: '1', USERPROFILE: home, HOME: home, TMP: join(home, 'tmp'), TEMP: join(home, 'tmp'), C2_NO_REFUSAL_LOG: '1' },
      encoding: 'utf8', timeout: 90000,
    })
    if (r.status !== 0) throw new Error('子进程失败：' + (r.stderr || r.stdout || '').slice(0, 1800))
    const last = (r.stdout || '').trim().split(/\r?\n/).filter(Boolean).pop()
    const out = JSON.parse(last)
    assert.equal(out.ok, true)
    console.log('PASS 自动写 prompt 残余回放：1 条短决定可抽，2 条纯问句与 2 条一次性动作不写，守卫不变')
  } finally {
    rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
}

try {
  if (process.env.SHIHAI_AUTOEXTRACT_MISS_CHILD === '1') await child()
  else parent()
} catch (e) {
  console.error('FAIL ' + (e && e.stack ? e.stack : e))
  process.exitCode = 1
}
