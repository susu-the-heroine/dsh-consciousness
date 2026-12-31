#!/usr/bin/env node
/**
 * 时间解析单测（E2）：≥40 条，覆盖现在/当时/某日/之前/之后/相对/区间/至今/歧义/无效日期/不触发。
 * 固定「现在」= 2026-12-28 20:00 本机时区；跑法：node --test tests/temporal-parse.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { parseTemporal, explainTemporal, fmtDateTime, startOfDay } from '../lib/temporal.js'
import { PARSE_CASES, NO_TRIGGER_CASES, NOW_FIXED } from './temporal-cases.mjs'

test('时间解析：' + PARSE_CASES.length + ' 条（含边界/歧义/无效日期/不触发）', () => {
  assert.ok(PARSE_CASES.length >= 40, '解析用例不足 40 条：' + PARSE_CASES.length)
  const fails = []
  for (const c of PARSE_CASES) {
    const opts = { now: NOW_FIXED }
    if (c.anchor != null) opts.anchor = c.anchor
    if (c.prev != null) opts.prev = c.prev
    const e = explainTemporal(c.q, opts)
    const errs = []
    if (c.k === 'none') {
      if (e.active) errs.push('不该触发，实际 kind=' + e.kind + ' label=' + e.label)
    } else {
      if (!e.active) errs.push('没触发')
      if (e.kind !== c.k) errs.push('kind=' + e.kind + ' 期望 ' + c.k)
      if (c.asOf !== undefined && e.asOf !== c.asOf) errs.push('asOf=' + e.asOf + ' 期望 ' + c.asOf)
      if (c.from !== undefined && e.from !== c.from) errs.push('from=' + e.from + ' 期望 ' + c.from)
      if (c.to !== undefined && e.to !== c.to) errs.push('to=' + e.to + ' 期望 ' + c.to)
      if (c.fuzzy !== undefined && e.fuzzy !== c.fuzzy) errs.push('fuzzy=' + e.fuzzy + ' 期望 ' + c.fuzzy)
      if (c.soft !== undefined && e.soft !== c.soft) errs.push('soft=' + e.soft + ' 期望 ' + c.soft)
      if (c.needContext !== undefined && e.needContext !== c.needContext) errs.push('needContext=' + e.needContext + ' 期望 ' + c.needContext)
      if (c.allowOld !== undefined && e.allowOld !== c.allowOld) errs.push('allowOld=' + e.allowOld + ' 期望 ' + c.allowOld)
      if (c.rest !== undefined && e.rest !== c.rest) errs.push('rest=' + JSON.stringify(e.rest) + ' 期望 ' + JSON.stringify(c.rest))
      for (const ev of (c.ev || [])) if (!e.evidence.includes(ev)) errs.push('evidence 缺 ' + ev + '（有 ' + e.evidence.join('|') + '）')
    }
    if (errs.length) fails.push(c.q + ' → ' + errs.join('；'))
  }
  assert.deepEqual(fails, [], '解析不符：\n' + fails.join('\n'))
})

test('普通问句不误触发（' + NO_TRIGGER_CASES.length + ' 条）', () => {
  const bad = []
  for (const q of NO_TRIGGER_CASES) {
    const e = explainTemporal(q, { now: NOW_FIXED })
    if (e.active) bad.push(q + ' → ' + e.kind + ' / ' + e.label)
  }
  assert.deepEqual(bad, [], '不该触发却触发了：\n' + bad.join('\n'))
})

test('确定性 + 本机时区 + evidence 可解释', () => {
  const q = '12月20日之前他住哪'
  const a = explainTemporal(q, { now: NOW_FIXED })
  const b = explainTemporal(q, { now: NOW_FIXED })
  assert.deepEqual(a, b, '同一输入两次结果不一致')
  // 12-20 00:00 必须是本机时区的零点，不是 UTC 零点
  const d = new Date(2026, 11, 20, 0, 0, 0, 0)
  assert.equal(startOfDay(Date.parse('2026-12-20T12:00:00')), d.getTime())
  const s = parseTemporal('2026-12-20 20:30 他住哪', { now: NOW_FIXED })
  assert.equal(s.asOf, new Date(2026, 11, 20, 20, 30, 0, 0).getTime())
  assert.equal(fmtDateTime(s.asOf), '2026-12-20 20:30')
  // 命中词、原句、范围都能说出来
  assert.deepEqual(a.evidence, ['12月20日', '之前'])
  assert.equal(a.rest, '他住哪')
  assert.equal(a.from, null)
  assert.equal(a.to, '2026-12-20 00:00')
})

test('当时：无上下文不猜；有 anchor / prev 才落地到具体时刻', () => {
  const noCtx = parseTemporal('当时他住哪', { now: NOW_FIXED })
  assert.equal(noCtx.kind, 'past')
  assert.equal(noCtx.needContext, true)
  assert.equal(noCtx.asOf, null)
  assert.equal(noCtx.allowOld, true)

  const withAnchor = parseTemporal('当时他住哪', { now: NOW_FIXED, anchor: new Date(2026, 10, 15, 12, 0, 0).getTime() })
  assert.equal(withAnchor.kind, 'asof')
  assert.equal(withAnchor.needContext, false)
  assert.equal(fmtDateTime(withAnchor.asOf), '2026-11-15 12:00')

  // 旧卡当 anchor：按它的 validFrom/born 落到它有效的时刻
  const cardAnchor = parseTemporal('当时他住哪', { now: NOW_FIXED, anchor: { id: 9, born: new Date(2026, 8, 1).getTime(), validFrom: new Date(2026, 8, 1).getTime(), validUntil: new Date(2026, 11, 21).getTime() } })
  assert.equal(cardAnchor.kind, 'asof')
  assert.equal(fmtDateTime(cardAnchor.asOf), '2026-09-01 00:00')

  const withPrev = parseTemporal('当时他住哪', { now: NOW_FIXED, prev: '12月20日他住哪' })
  assert.equal(withPrev.kind, 'asof')
  assert.equal(fmtDateTime(withPrev.asOf), '2026-12-20 23:59')
})
