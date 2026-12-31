// 基线实验：把这个人的历史句长算出来，看「这句比平时短一大截」能不能帮判定
// 只用训练集，留出集不碰。
import { readFileSync } from 'node:fs'
import { appraise } from '../lib/appraise.js'

const CLASS_OF = {
  angry: 'neg', displeased: 'neg', urge: 'act', low: 'low', collapse: 'low', dejected: 'low',
  anxious: 'wor', calm: 'act', curious: 'ask', tender: 'warm', happy: 'warm', declared: 'self',
}
const clean = (s) => String(s).replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim()
const len = (s) => [...String(s)].length

const rows = readFileSync('tests/real-users.jsonl', 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l))
const all = rows.map((o) => clean(o.t))
const lens = all.map(len).sort((a, b) => a - b)
const avgLen = lens.reduce((a, b) => a + b, 0) / lens.length
const p25Len = lens[Math.floor(lens.length * 0.25)]
const p50Len = lens[Math.floor(lens.length * 0.5)]
const exclaim = all.filter((t) => /[!！]/.test(t)).length / all.length
const baseline = { avgLen, p25Len, p50Len, exclaimRate: exclaim, n: all.length }

const gold = readFileSync('C:/Users/Administrator/Desktop/识海发版/同批/hard-gold.jsonl', 'utf8')
  .split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l))

function score(useBaseline) {
  let fine = 0, coarse = 0, changed = 0
  for (const g of gold) {
    const a = appraise({ text: g.t, baseline: useBaseline ? baseline : null })
    const b = appraise({ text: g.t })
    if (a.bucket !== b.bucket) changed++
    if (a.bucket === g.b) fine++
    if ((CLASS_OF[g.b] || 'act') === (a.klass || CLASS_OF[a.bucket])) coarse++
  }
  return { fine, coarse, changed }
}

console.log('  他的底子：平均 ' + avgLen.toFixed(1) + ' 字，中位 ' + p50Len + '，下四分位 ' + p25Len + '，感叹号率 ' + (100 * exclaim).toFixed(1) + '%（' + all.length + ' 句）')
const a0 = score(false), a1 = score(true)
const pct = (x) => (100 * x / gold.length).toFixed(1)
console.log('  不给基线：细桶 ' + pct(a0.fine) + '%  粗档 ' + pct(a0.coarse) + '%')
console.log('  给了基线：细桶 ' + pct(a1.fine) + '%  粗档 ' + pct(a1.coarse) + '%')
console.log('  判定被基线改掉的：' + a1.changed + ' 条')
