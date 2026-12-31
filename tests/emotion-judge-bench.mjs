#!/usr/bin/env node
/**
 * 情绪判断基准：live 的 judgeEmotion 对 300 条真人金标 / 300 句题库。
 * 2026-12-26 前 live 用 cheapAppraise：真人粗档 41.0%、题库 37.3%；
 * 本测试锁住 appraise 主判后的下限，防止以后又退回「听不见」。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { judgeEmotion } from '../lib/mood.js'
import { LABELS } from './real-labels.mjs'

const coarseOf = (b) => ({
  angry: 'neg', displeased: 'neg', urge: 'act', low: 'low', collapse: 'low', dejected: 'low',
  anxious: 'wor', calm: 'act', curious: 'ask', tender: 'warm', happy: 'warm', declared: 'self',
}[b] || 'act')

// judgeEmotion 的 51 词键 → 和标注同一套粗桶
function bucketOf(j) {
  const k = j.emoKey
  if (k === 'angry') return 'angry'
  if (k === 'impatient') return 'urge'
  if (['irritated', 'impatient'].includes(k)) return 'displeased'
  if (['sad', 'dejected', 'drained', 'tired'].includes(k)) return 'low'
  if (k === 'anxious' || k === 'tense') return 'anxious'
  if (k === 'curious') return 'curious'
  if (k === 'tender') return 'tender'
  if (k === 'joy') return 'happy'
  return k
}

// 固定 15 点：judgeEmotion 默认用当前小时，凌晨 1–2 点会走“深夜绷着”规则，
// 真人粗档自然掉到 77.0%（实测 0/8–23 点为 84.3%，1–2 点为 77.0%）；
// 基准要防回归，不该随跑测试的钟点红绿。
const FIXED_HOUR = 15
function score(rows) {
  let exact = 0
  let coarse = 0
  for (const r of rows) {
    const got = bucketOf(judgeEmotion(r.t, FIXED_HOUR))
    if (got === r.b) exact++
    if (got === r.b || coarseOf(got) === coarseOf(r.b)) coarse++
  }
  return { n: rows.length, exact: exact / rows.length, coarse: coarse / rows.length }
}

const real = LABELS.map(([t, b]) => ({ t, b }))
const corpus = readFileSync(new URL('./emotion-corpus.jsonl', import.meta.url), 'utf8')
  .split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l))
const R = score(real)
const C = score(corpus)

console.log(`真人金标 ${R.n} 句：细档 ${(R.exact * 100).toFixed(1)}% · 粗档 ${(R.coarse * 100).toFixed(1)}%`)
console.log(`自测题库 ${C.n} 句：细档 ${(C.exact * 100).toFixed(1)}% · 粗档 ${(C.coarse * 100).toFixed(1)}%`)

// 2026-12-26 实测 65.7/81.7 与 52.0/66.0；留 2 个点回滚线。
assert.ok(R.exact >= 0.60, '真人细档跌了：' + (R.exact * 100).toFixed(1) + '%')
assert.ok(R.coarse >= 0.78, '真人粗档跌了：' + (R.coarse * 100).toFixed(1) + '%')
assert.ok(C.exact >= 0.48, '题库细档跌了：' + (C.exact * 100).toFixed(1) + '%')
assert.ok(C.coarse >= 0.62, '题库粗档跌了：' + (C.coarse * 100).toFixed(1) + '%')
console.log('PASS 情绪判断基准：不低于 60/78（真人）、48/62（题库）；旧 cheapAppraise 是 18.3/41.0、21.3/37.3')
