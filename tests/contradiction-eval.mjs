#!/usr/bin/env node
/**
 * 改口/冲突判定评测：100 对（50 改口 / 50 不改口）。
 * 输出旧版（字面重字）和新版（字段+话题+同义+时间）的 precision / recall，
 * 并列出漏报、误报 ID，方便下一轮只改判据、不瞎猜。
 */
import { benchmark, positiveCount, negativeCount } from './fixtures/contradiction-100.mjs'
import { holdout } from './fixtures/contradiction-holdout.mjs'
import { contradicts } from '../lib/contradict.js'

const v2mod = await import('../lib/contradict.js').catch(() => ({}))

const textOf = (p) => (p.title ? p.title + '。' : '') + p.text

function measure(fn, data = benchmark) {
  let tp = 0, fp = 0, fn_ = 0, tn = 0
  const misses = [], falsePos = []
  for (const c of data) {
    let hit = false
    try { hit = !!fn(c) } catch (e) { hit = false }
    if (c.label === 1) {
      if (hit) tp++; else { fn_++; misses.push(c.id) }
    } else {
      if (hit) { fp++; falsePos.push(c.id) } else tn++
    }
  }
  const precision = tp + fp ? tp / (tp + fp) : 0
  const recall = tp + fn_ ? tp / (tp + fn_) : 0
  const f1 = precision + recall ? (2 * precision * recall) / (precision + recall) : 0
  const acc = (tp + tn) / data.length
  return { tp, fp, fn: fn_, tn, precision, recall, f1, acc, misses, falsePos }
}

const v1 = measure((c) => contradicts(textOf(c.a), textOf(c.b)).conflict)

const report = (name, r) => {
  console.log(`[${name}] TP=${r.tp} FP=${r.fp} FN=${r.fn} TN=${r.tn} `
    + `P=${(r.precision * 100).toFixed(1)}% R=${(r.recall * 100).toFixed(1)}% `
    + `F1=${(r.f1 * 100).toFixed(1)}% Acc=${(r.acc * 100).toFixed(1)}%`)
  if (r.misses.length) console.log('  漏报: ' + r.misses.join(','))
  if (r.falsePos.length) console.log('  误报: ' + r.falsePos.join(','))
}

console.log(`benchmark: ${benchmark.length}（改口 ${positiveCount} / 不改口 ${negativeCount}）`)
report('v1 字面', v1)

if (typeof v2mod.conflictBetween === 'function') {
  const v2 = measure((c) => v2mod.conflictBetween(c.b, c.a).conflict)
  report('v2 字段+话题', v2)
  console.log('\n留出集（训练时没看过的 20 对）：')
  report('v2 留出集', measure((c) => v2mod.conflictBetween(c.b, c.a).conflict, holdout))
}
