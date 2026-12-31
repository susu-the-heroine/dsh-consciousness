// 外人金标评测：296 条独立标注（三个不同的人各标 100 句）
import { readFileSync } from 'node:fs'
import { appraise } from '../lib/appraise.js'

const CLASS_OF = {
  angry: 'neg', displeased: 'neg', urge: 'act', low: 'low', collapse: 'low', dejected: 'low',
  anxious: 'wor', calm: 'act', curious: 'ask', tender: 'warm', happy: 'warm', declared: 'self',
}

const rows = readFileSync(new URL('./emotion-humans.jsonl', import.meta.url), 'utf8')
  .split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l))

let fine = 0, coarse = 0
const conf = {}
const perWho = {}
for (const r of rows) {
  const a = appraise({ text: r.t })
  const okF = a.bucket === r.b
  const okC = (CLASS_OF[r.b] || 'act') === (a.klass || CLASS_OF[a.bucket])
  if (okF) fine++
  if (okC) coarse++
  const w = (perWho[r.who] = perWho[r.who] || { n: 0, f: 0, c: 0 })
  w.n++; if (okF) w.f++; if (okC) w.c++
  if (!okC) {
    const k = r.b + '→' + a.bucket
    ;(conf[k] = conf[k] || []).push(r.t)
  }
}

const n = rows.length
console.log('  外人金标 ' + n + ' 条（A/B/C 三个不同的人各标 100 句）')
console.log('  细桶：' + fine + '/' + n + ' = ' + (100 * fine / n).toFixed(1) + '%')
console.log('  粗档：' + coarse + '/' + n + ' = ' + (100 * coarse / n).toFixed(1) + '%')
console.log('')
for (const [k, v] of Object.entries(perWho).sort()) {
  console.log('  ' + k + '：粗档 ' + (100 * v.c / v.n).toFixed(1) + '%  细桶 ' + (100 * v.f / v.n).toFixed(1) + '%')
}
console.log('')
console.log('  最大的错法（粗档仍然错）：')
for (const [k, arr] of Object.entries(conf).sort((x, y) => y[1].length - x[1].length).slice(0, 8)) {
  console.log('    ' + k.padEnd(24) + arr.length + ' 条  例：' + arr.slice(0, 3).join(' / ').slice(0, 40))
}
