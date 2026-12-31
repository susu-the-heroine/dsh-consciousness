// 通用金标评测：传一个 jsonl（每行 {t,b}），输出细桶/粗档准确率 + 每个桶的召回
// 用法：node tests/eval-gold.mjs <文件> [标签名]
import { readFileSync } from 'node:fs'
import { appraise } from '../lib/appraise.js'

const file = process.argv[2]
const name = process.argv[3] || file
if (!file) { console.log('  用法：node tests/eval-gold.mjs <jsonl>'); process.exit(0) }

const CLASS_OF = {
  angry: 'neg', displeased: 'neg', urge: 'act', low: 'low', collapse: 'low', dejected: 'low',
  anxious: 'wor', calm: 'act', curious: 'ask', tender: 'warm', happy: 'warm', declared: 'self',
}
const rows = readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l))
const per = {}
let fine = 0, coarse = 0
for (const r of rows) {
  const a = appraise({ text: r.t })
  const p = (per[r.b] = per[r.b] || { n: 0, f: 0 })
  p.n++
  if (a.bucket === r.b) { fine++; p.f++ }
  if ((CLASS_OF[r.b] || 'act') === (a.klass || CLASS_OF[a.bucket])) coarse++
}
const n = rows.length
console.log('  ' + name + '：' + n + ' 条')
console.log('  细桶 ' + (100 * fine / n).toFixed(1) + '%   粗档 ' + (100 * coarse / n).toFixed(1) + '%')
console.log('  分桶召回：')
for (const [b, v] of Object.entries(per).sort((x, y) => y[1].n - x[1].n)) {
  console.log('    ' + b.padEnd(11) + String(v.n).padStart(3) + ' 条  对 ' + String(v.f).padStart(3) + '  ' + (100 * v.f / v.n).toFixed(0) + '%')
}
