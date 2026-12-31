/** T-P2-11 日期锚 + 写前日期校验（修 11/35 新自动卡把日期臆造成 2026-12-27）。
 *  1) buildPrompt：当前本地日期（Asia/Shanghai）+ 原话日期 + 禁止编日期；prompt 不再含可照抄的 2026-12-27；
 *  2) sanitizeCandidateDates/guardCandidateDates：原话没提/不是 raw 日/不能由相对日推出的绝对日期 → 剥掉/改 raw 日/丢弃；
 *  3) 临时 HOME 端到端：假 LLM 走 runAutoExtract / writeCandidates，坏日期不落卡；原话真有的日期/相对日推导/raw 日保留。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { rmSync } from 'node:fs'
import {
  buildPrompt, sanitizeCandidateDates, guardCandidateDates, findAbsoluteDates,
  dateMentionedInText, dateDerivedFromRelative, relativeDatesFromText, localDateOf, dateZh, resolveRawDate,
} from '../lib/autoextract.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const CHILD = resolve(HERE, 'tp2-11-date-guard-child.mjs')
const NOW = Date.parse('2026-12-31T02:00:00+08:00')

test('T-P2-11 日期锚：prompt 给当前本地日期+原话日期、禁止编日期、不再含 2026-12-27', () => {
  assert.equal(localDateOf(NOW), '2026-12-31')
  assert.equal(dateZh('2026-12-28'), '2026-12-28（周一）')
  assert.equal(localDateOf(Date.parse('2026-12-31T23:30:00+08:00')), '2026-12-31')
  assert.equal(localDateOf(Date.parse('2026-12-31T16:30:00Z')), '2027-01-01') // UTC 16:30 = 上海次日 00:30
  const p = buildPrompt('我感觉你写的不对 你把识海和识胎分开了 但是他们现在是一体的 还有就是这是宣传的 又不是技术报告', '好。', {
    now: NOW, rawAt: Date.parse('2026-12-28T21:41:49+08:00'), rawDate: '2026-12-28',
  })
  assert.ok(p.includes('2026-12-31（周四）'), 'prompt 没给当前本地日期: ' + p.slice(0, 300))
  assert.ok(p.includes('2026-12-28（周一）'), 'prompt 没给原话日期')
  assert.ok(/日期锚/.test(p) && /不许编/.test(p) && /原话/.test(p), 'prompt 日期规则缺失')
  assert.ok(!p.includes('2026-12-27'), 'prompt 里还留着可被照抄的 2026-12-27：' + p.split('\n').filter((x) => x.includes('2026-12-27')).join(' | '))
  // 不破坏既有 H396 口径
  assert.ok(p.includes('"missing"') && p.includes('missingAsk') && p.includes('别为了填槽编时间'))
  // 默认（不传 opts）也有日期锚
  const p2 = buildPrompt('今天心情不错', '好。')
  assert.ok(p2.includes('Asia/Shanghai') && p2.includes(localDateOf(Date.now())))
  // 原话日期解析
  assert.equal(resolveRawDate({ evidenceRef: { file: '2026-12-28.jsonl', line: 280 } }), '2026-12-28')
  assert.equal(resolveRawDate({ rawAt: Date.parse('2026-12-29T01:00:00+08:00') }), '2026-12-29')
})

test('T-P2-11 日期校验：编的绝对日期剥掉/改 raw 日；原话里有、raw 日、相对日推出的保留', () => {
  const run = (text, userText, rawDate, title = '标题') => sanitizeCandidateDates({ title, text }, { userText, rawDate, now: NOW })
  // 1) 开头臆造日期 → 剥掉，不留 12-27
  let r = run('2026-12-27，他纠正助手：把识海和识胎分开写是不对的，二者现在是一体的。', '我感觉你写的不对 你把识海和识胎分开了 但是他们现在是一体的', '2026-12-28')
  assert.equal(r.action, 'stripped')
  assert.equal(r.candidate.text, '他纠正助手：把识海和识胎分开写是不对的，二者现在是一体的。')
  assert.ok(!/2026-12-27/.test(r.candidate.text + r.candidate.title))
  assert.ok(r.candidate.dateGuard && r.candidate.dateGuard.action === 'stripped')
  // 2) 原话里逐字有的日期 → 留
  r = run('2026-12-25，他生日是12月25日。', '我生日是12月25日，别忘了。', '2026-12-30')
  assert.equal(r.action, 'kept')
  assert.ok(r.candidate.text.includes('12月25日'))
  // 3) == raw 日 → 留
  r = run('2026-12-30，他决定以后每天六点起床跑步。', '我决定以后每天六点起床跑步。', '2026-12-30')
  assert.equal(r.action, 'kept')
  assert.ok(r.candidate.text.includes('2026-12-30'))
  // 4) 相对日推出（昨天/前天/明天）→ 留
  r = run('2026-12-28，他去北京见了客户。', '我昨天去了北京见客户。', '2026-12-29')
  assert.equal(r.action, 'kept')
  r = run('2026-12-27，他去北京见了客户。', '我昨天去了北京见客户。', '2026-12-29')
  assert.equal(r.action, 'stripped') // 比昨天早一天 → 编的
  r = run('2027-01-01，他要去上海。', '我明天要去上海。', '2026-12-31')
  assert.equal(r.action, 'kept')
  // 原话说了「昨天」，候选写 raw 当日（不是昨天）→ 也要剥（写的是消息日、不是事在日）
  r = run('2026-12-30，他说昨天去了北京。', '我昨天去了北京。', '2026-12-30')
  assert.equal(r.action, 'stripped')
  assert.ok(!r.candidate.text.includes('2026-12-30') && r.candidate.text.includes('昨天'))
  // 原话说「今天」→ raw 当日可写
  r = run('2026-12-30，他今天去了北京。', '我今天去了北京。', '2026-12-30')
  assert.equal(r.action, 'kept')
  // 原话说「昨天」→ 只能写昨天（raw-1）
  r = run('2026-12-29，他去北京了。', '我昨天去了北京。', '2026-12-30')
  assert.equal(r.action, 'kept')
  // 5) 剥完成不了句 → 改 raw 日
  r = run('约定日期是2026-12-27', '今天定个约定', '2026-12-30')
  assert.equal(r.action, 'replaced-raw')
  assert.ok(r.candidate.text.includes('2026-12-30') && !r.candidate.text.includes('2026-12-27'))
  // 6) 标题里只有日期 → 从正文补标题；不落臆造日期
  r = sanitizeCandidateDates({ title: '2026-12-27', text: '2026-12-27，他决定以后每天六点起床跑步。' }, { userText: '我决定以后每天六点起床跑步。', rawDate: '2026-12-30', now: NOW })
  assert.equal(r.action, 'stripped')
  assert.ok(!/2026-12-27/.test(r.candidate.title + r.candidate.text))
  assert.ok(r.candidate.title.length >= 2 && r.candidate.text.includes('每天六点起床跑步'))
  // 7) 一句里两个日期：一个原话有、一个编的 → 留对的剥编的
  r = run('2026-12-25 是生日，2026-12-27 他决定去北京。', '我生日是12月25日。', '2026-12-30')
  assert.equal(r.action, 'stripped')
  assert.ok(r.candidate.text.includes('2026-12-25') && !r.candidate.text.includes('2026-12-27'))
  // 8) 年月日格式 / 无年份的 M月D日 / 不同分隔符
  assert.equal(findAbsoluteDates('2026年12月27日 和 12月28号', '2026-12-30').length, 2)
  r = run('12月27日，他决定去北京。', '他决定去北京。', '2026-12-30')
  assert.equal(r.action, 'stripped')
  r = run('12月27日，他决定去北京。', '12月27日他决定去北京。', '2026-12-30')
  assert.equal(r.action, 'kept')
  // 9) 不同年份的日期：原话只说 12月27日，候选写 2025-12-27 → 也算原话有（M月D日接地）
  assert.equal(dateMentionedInText({ year: 2025, month: 12, day: 27, canonical: '2025-12-27' }, '12月27日他决定去北京', '2026-12-30'), true)
  // 10) 「27号」同月
  assert.equal(dateMentionedInText({ year: 2026, month: 12, day: 27, canonical: '2026-12-27' }, '27号我去北京', '2026-12-30'), true)
  assert.equal(dateMentionedInText({ year: 2026, month: 12, day: 27, canonical: '2026-12-27' }, '27号我去北京', '2026-11-30'), false)
  // 11) 相对日函数
  assert.equal(dateDerivedFromRelative({ canonical: '2026-12-28' }, '昨天去了北京', '2026-12-29'), true)
  assert.equal(dateDerivedFromRelative({ canonical: '2026-12-27' }, '昨天去了北京', '2026-12-29'), false)
  assert.deepEqual([...relativeDatesFromText('昨天去了北京，今天才说', '2026-12-30')].sort(), ['2026-12-29', '2026-12-30'])
  // 12) 批量：11 张坏日期式样本全部剥掉；无日期/接地样本 kept
  const g = guardCandidateDates([
    { title: 'A', text: '2026-12-27，他纠正助手：识海和识胎是一体的。' },
    { title: 'B', text: '2026-12-27，他明确说英文也不能落下。' },
    { title: 'C', text: '2026-12-25，他生日是12月25日。' },
    { title: 'D', text: '他决定以后每天六点起床跑步。' },
  ], { userText: '我生日是12月25日。', rawDate: '2026-12-30', now: NOW })
  assert.equal(g.cands.length, 4)
  assert.equal(g.summary.stripped, 2)
  assert.equal(g.summary.kept, 2)
  assert.equal(g.summary.ungrounded, 2)
  assert.ok(!g.cands.slice(0, 2).some((c) => /2026-12-27/.test(c.text)))
  assert.ok(g.cands[2].text.includes('12月25日'))
})

test('T-P2-11 端到端（临时 HOME + 假 LLM）：坏日期不落卡；原话日期/相对日/raw 日保留；直接写也拦', () => {
  const r = spawnSync(process.execPath, [CHILD], { encoding: 'utf8', timeout: 90000, env: { ...process.env } })
  assert.equal(r.status, 0, 'child 失败: ' + String(r.stderr || r.stdout || '').slice(0, 2000))
  const j = JSON.parse(String(r.stdout || '').trim().split(/\r?\n/).filter(Boolean).pop())
  try { if (j.tmp) rmSync(j.tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) } catch {}
  // s1：12-27（raw 12-30）→ 落卡但日期剥掉
  assert.equal(j.s1.written, 1, 's1 没写出：' + JSON.stringify(j.s1))
  assert.equal(j.s1.hasWrongDate, false, 's1 卡里还有 2026-12-27：' + JSON.stringify(j.s1.card))
  assert.match(j.s1.card.text, /^他决定以后每天六点起床跑步/)
  assert.equal(j.s1.dateGuard && j.s1.dateGuard.stripped, 1, 's1 审计没记 dateGuard: ' + JSON.stringify(j.s1.dateGuard))
  // s2：12-28 原话写 12-27 → 剥
  assert.equal(j.s2.written, 1)
  assert.equal(j.s2.hasWrongDate, false)
  assert.match(j.s2.card.text, /^他纠正助手/)
  // s3：原话有 12月25日 → 保留
  assert.equal(j.s3.written, 1)
  assert.equal(j.s3.keptDate, true)
  // s4：== raw 日 → 保留
  assert.equal(j.s4.written, 1)
  assert.equal(j.s4.keptRawDate, true, 'raw 日 12-30 被误剥：' + JSON.stringify(j.s4.card))
  // s5：昨天 → 12-28 推得出 → 保留
  assert.equal(j.s5.written, 1)
  assert.equal(j.s5.keptDerived, true, '相对日推出的 12-28 被误剥：' + JSON.stringify(j.s5.card))
  // s6：直接 writeCandidates 也拦
  assert.equal(j.s6.ok, true)
  assert.equal(j.s6.hasWrongDate, false, 's6 直接写仍有 12-27：' + JSON.stringify(j.s6.card))
  assert.equal(j.s6.guardAudit, true, 's6 没记 auto-extract-date-guard 审计')
  // s7：prompt 日期锚 + 不泄露 12-27 + 候选被剥 + 审计
  assert.equal(j.s7.promptHasToday, true, 'prompt 没当前日期')
  assert.equal(j.s7.promptHasRaw, true, 'prompt 没原话日期')
  assert.equal(j.s7.promptHasRule, true, 'prompt 没日期规则')
  assert.equal(j.s7.promptLeaks270, false, 'prompt 里还有 2026-12-27')
  assert.equal(j.s7.hasWrongDate, false, 'extractMemories 返回仍有 12-27：' + JSON.stringify(j.s7.outText))
  assert.equal(j.s7.guardAudit, true, 'extractMemories 审计没 dateGuard')
})
