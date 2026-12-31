// 留出集最终成绩：三个人标同一批 100 句，谁也没参与调规则。
// 这个数字一经跑出就写进文档，不许再拿它调规则（否则就不是留出集了）。
import { readFileSync, existsSync } from 'node:fs'
import { appraise } from '../lib/appraise.js'

const DIR = 'C:/Users/Administrator/Desktop/识海发版/留出/'
const WORD_TO_BUCKET = {
  平静: 'calm', 好奇: 'curious', 不满: 'displeased', 催: 'urge', 失望: 'dejected',
  低落: 'low', 撑不住: 'collapse', 焦虑: 'anxious', 暴怒: 'angry', 暖: 'tender',
}
const CLASS_OF = {
  angry: 'neg', displeased: 'neg', urge: 'act', low: 'low', collapse: 'low', dejected: 'low',
  anxious: 'wor', calm: 'act', curious: 'ask', tender: 'warm', happy: 'warm', declared: 'self',
}

const sheets = []
for (const k of ['A', 'B', 'C']) {
  const p = DIR + '结果-留出-' + k + '.json'
  if (!existsSync(p)) { console.log('  缺 ' + p); process.exit(0) }
  sheets.push(JSON.parse(readFileSync(p, 'utf8')))
}

const n = Math.min(...sheets.map((s) => s.length))
let allThree = 0, unanimous = 0, pairHit = 0, pairTot = 0
const hard = []
for (let i = 0; i < n; i++) {
  const labels = sheets.map((s) => String(s[i].label || '').trim())
  const usable = labels.filter((x) => x && x !== '拿不准')
  if (usable.length < 3) continue
  allThree++
  for (let a = 0; a < 3; a++) for (let b = a + 1; b < 3; b++) { pairTot++; if (labels[a] === labels[b]) pairHit++ }
  if (new Set(labels).size === 1) {
    unanimous++
    hard.push({ t: sheets[0][i].text, b: WORD_TO_BUCKET[labels[0]] || '', raw: labels[0] })
  }
}

console.log('  留出集 ' + n + ' 句（三个人都给了词的 ' + allThree + ' 条）')
console.log('  三人完全一致：' + unanimous + '/' + allThree + ' = ' + (100 * unanimous / allThree).toFixed(1) + '%')
console.log('  两两一致率：' + (100 * pairHit / pairTot).toFixed(1) + '%')
console.log('')

let fine = 0, coarse = 0, m = 0
const per = {}
const wrong = []
for (const h of hard) {
  if (!h.b) continue
  m++
  const a = appraise({ text: h.t })
  const p = (per[h.b] = per[h.b] || { n: 0, f: 0 })
  p.n++
  if (a.bucket === h.b) { fine++; p.f++ }
  if ((CLASS_OF[h.b] || 'act') === (a.klass || CLASS_OF[a.bucket])) coarse++
  else wrong.push({ t: h.t, want: h.raw, got: a.bucket })
}
console.log('  机器在三人一致的 ' + m + ' 条上：')
console.log('    细桶 ' + fine + '/' + m + ' = ' + (100 * fine / m).toFixed(1) + '%')
console.log('    粗档 ' + coarse + '/' + m + ' = ' + (100 * coarse / m).toFixed(1) + '%')
console.log('')
console.log('  分桶召回：')
for (const [b, v] of Object.entries(per).sort((x, y) => y[1].n - x[1].n)) {
  console.log('    ' + b.padEnd(11) + String(v.n).padStart(3) + ' 条  对 ' + String(v.f).padStart(3) + '  ' + (100 * v.f / v.n).toFixed(0) + '%')
}
console.log('')
console.log('  判错的（' + wrong.length + ' 条，这是最终成绩，不许据此再调规则）：')
for (const w of wrong.slice(0, 15)) console.log('    ' + w.want.padEnd(4) + '→ 机器' + w.got.padEnd(10) + w.t.slice(0, 26))
