// 同一批 100 句、三个人各标一遍：算三人一致率，并只在「三人一致」的子集上看机器准确率
import { readFileSync, existsSync, writeFileSync } from 'node:fs'
import { appraise } from '../lib/appraise.js'

const DIR = process.argv[2] || 'C:/Users/Administrator/Desktop/识海发版/同批/'
const TAG = process.argv[3] || '同批'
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
  const p = DIR + '结果-' + TAG + '-' + k + '.json'
  if (!existsSync(p)) { console.log('  还缺 ' + p); continue }
  sheets.push({ k, rows: JSON.parse(readFileSync(p, 'utf8')) })
}
if (sheets.length < 3) { console.log('  现在 ' + sheets.length + ' 份，齐了再算'); process.exit(0) }

const n = Math.min(...sheets.map((s) => s.rows.length))
let allThree = 0, unanimous = 0, pairHit = 0, pairTot = 0
const hard = []
const split = []

for (let i = 0; i < n; i++) {
  const picks = sheets.map((s) => s.rows[i])
  const text = picks[0].text
  const labels = picks.map((p) => String(p.label || '').trim()).filter((x) => x && x !== '拿不准')
  if (labels.length < 3) continue
  allThree++
  for (let a = 0; a < 3; a++) for (let b = a + 1; b < 3; b++) { pairTot++; if (labels[a] === labels[b]) pairHit++ }
  if (new Set(labels).size === 1) {
    unanimous++
    hard.push({ text, label: labels[0] })
  } else {
    split.push({ text, labels })
  }
}

console.log('  三个人都给了词的：' + allThree + '/' + n)
console.log('  三人完全一致：' + unanimous + '/' + allThree + ' = ' + (100 * unanimous / allThree).toFixed(1) + '%')
console.log('  两两一致率：' + (100 * pairHit / pairTot).toFixed(1) + '%')
console.log('')

// 硬金标上机器表现
let fine = 0, coarse = 0, m = 0
const wrong = []
for (const h of hard) {
  const want = WORD_TO_BUCKET[h.label]
  if (!want) continue
  m++
  const got = appraise({ text: h.text })
  if (got.bucket === want) fine++
  if ((CLASS_OF[want] || 'act') === (got.klass || CLASS_OF[got.bucket])) coarse++
  else wrong.push({ text: h.text, want: h.label, got: got.bucket })
}
if (m) {
  console.log('  硬金标（三人一致）' + m + ' 条上，机器：')
  console.log('    细桶 ' + fine + '/' + m + ' = ' + (100 * fine / m).toFixed(1) + '%')
  console.log('    粗档 ' + coarse + '/' + m + ' = ' + (100 * coarse / m).toFixed(1) + '%')
  console.log('    判错的：')
  for (const w of wrong.slice(0, 12)) console.log('      ' + w.want.padEnd(4) + '→ 机器' + w.got.padEnd(10) + w.text.slice(0, 28))
}

// 写硬金标，供下一轮调规则用
writeFileSync(DIR + TAG + '-hard-gold.jsonl', hard.map((h) => JSON.stringify({ t: h.text, b: WORD_TO_BUCKET[h.label] || '', raw: h.label })).join('\n') + '\n', 'utf8')
console.log('')
console.log('  硬金标写到 ' + DIR + TAG + '-hard-gold.jsonl（' + hard.length + ' 条）')
console.log('  分歧的那 ' + split.length + ' 条另存，别拿它调规则：')
writeFileSync(DIR + TAG + '-split.jsonl', split.map((s) => JSON.stringify(s)).join('\n') + '\n', 'utf8')
for (const s of split.slice(0, 6)) console.log('    ' + s.text.slice(0, 24) + '   ' + s.labels.join(' / '))
