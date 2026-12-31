// 窗口实验：给每条句子补上它前面真实说过的 1-2 句，看判定会不会变
// 只用训练集（同批硬金标），留出集不碰。
import { readFileSync } from 'node:fs'
import { appraise } from '../lib/appraise.js'

const CLASS_OF = {
  angry: 'neg', displeased: 'neg', urge: 'act', low: 'low', collapse: 'low', dejected: 'low',
  anxious: 'wor', calm: 'act', curious: 'ask', tender: 'warm', happy: 'warm', declared: 'self',
}
const clean = (s) => String(s).replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim()

// 按原始顺序建索引：句子 → 它前面两句子
const rows = readFileSync('tests/real-users.jsonl', 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l))
const seq = rows.map((o) => clean(o.t))
const pos = new Map()
seq.forEach((t, i) => { if (!pos.has(t)) pos.set(t, i) })

function ctxOf(t, k = 2) {
  const i = pos.get(t)
  if (i === undefined) return []
  const out = []
  for (let j = Math.max(0, i - k); j < i; j++) out.push({ who: 'him', text: seq[j], at: Date.now() - (i - j) * 45000 })
  return out
}

const gold = readFileSync('C:/Users/Administrator/Desktop/识海发版/同批/hard-gold.jsonl', 'utf8')
  .split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l))

function score(withCtx) {
  let fine = 0, coarse = 0, changed = 0, noCtx = 0
  for (const g of gold) {
    const turns = ctxOf(g.t)
    if (withCtx && !turns.length) noCtx++
    const a = appraise({ text: g.t, turns: withCtx ? turns : [] })
    const b = appraise({ text: g.t })
    if (a.bucket !== b.bucket) changed++
    if (a.bucket === g.b) fine++
    if ((CLASS_OF[g.b] || 'act') === (a.klass || CLASS_OF[a.bucket])) coarse++
  }
  return { fine, coarse, changed, noCtx, n: gold.length }
}

const plain = score(false)
const ctx = score(true)
const pct = (x) => (100 * x / gold.length).toFixed(1)
console.log('  ' + gold.length + ' 条训练集句子')
console.log('  不带窗口：细桶 ' + pct(plain.fine) + '%  粗档 ' + pct(plain.coarse) + '%')
console.log('  带前两句：细桶 ' + pct(ctx.fine) + '%  粗档 ' + pct(ctx.coarse) + '%')
console.log('  判定被上下文改掉的：' + ctx.changed + ' 条')
console.log('  在原文里找不到位置的：' + ctx.noCtx + ' 条')
