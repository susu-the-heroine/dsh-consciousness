// 三份表是「三个不同的人，各标 100 句不同的话」，所以：
//   - 能算：每人各自 vs 机器的准确率；合起来 300 句的总准确率
//   - 算不了：三人一致率（他们标的是不同句子）
import { readFileSync } from 'node:fs'
import { appraise } from '../lib/appraise.js'

const DIR = process.argv[2] || 'C:/Users/Administrator/Desktop/识海发版/盲标-派发/'
const WORD_TO_BUCKET = {
  平静: 'calm', 好奇: 'curious', 不满: 'displeased', 催: 'urge', 失望: 'dejected',
  低落: 'low', 撑不住: 'collapse', 焦虑: 'anxious', 暴怒: 'angry', 暖: 'tender',
}
const CLASS_OF = {
  angry: 'neg', displeased: 'neg', urge: 'act', low: 'low', collapse: 'low', dejected: 'low',
  anxious: 'wor', calm: 'act', curious: 'ask', tender: 'warm', happy: 'warm', declared: 'self',
}

const people = { A: '文案编辑 34 岁', B: '后端 23 岁', C: '高中班主任 41 岁' }
let grand = { n: 0, fine: 0, coarse: 0 }
const allWrong = []

for (const k of ['A', 'B', 'C']) {
  let rows
  try { rows = JSON.parse(readFileSync(DIR + '结果-' + k + '.json', 'utf8')) }
  catch (e) { console.log('  结果-' + k + ' 读不了：' + e.message); continue }

  let n = 0, fine = 0, coarse = 0, unsure = 0
  const conf = {}
  for (const r of rows) {
    const want = WORD_TO_BUCKET[String(r.label || '').trim()]
    if (!want) { unsure++; continue }
    const got = appraise({ text: r.text })
    n++
    if (got.bucket === want) fine++
    if ((CLASS_OF[want] || 'act') === (got.klass || CLASS_OF[got.bucket])) coarse++
    else {
      const key = r.label + '→' + got.bucket
      conf[key] = (conf[key] || 0) + 1
      allWrong.push({ who: k, text: r.text, want: r.label, got: got.bucket })
    }
  }
  grand.n += n; grand.fine += fine; grand.coarse += coarse
  console.log('  ' + k + '（' + people[k] + '）：' + n + ' 条可算，拿不准 ' + unsure)
  console.log('    细桶 ' + (100 * fine / n).toFixed(1) + '%   粗档 ' + (100 * coarse / n).toFixed(1) + '%')
  const top = Object.entries(conf).sort((a, b) => b[1] - a[1]).slice(0, 4)
  if (top.length) console.log('    主要错法：' + top.map(([k2, v]) => k2 + '×' + v).join('  '))
}

console.log('')
console.log('  三份合起来：' + grand.n + ' 条，细桶 ' + (100 * grand.fine / grand.n).toFixed(1) + '%（' + grand.fine + '/' + grand.n + '），粗档 ' + (100 * grand.coarse / grand.n).toFixed(1) + '%')
console.log('  注：三份是不同的人标不同的话，所以算不出一致率。要比一致率，得让三个人标同一批句子。')
console.log('')
console.log('  机器判错的（前 12 条）：')
for (const w of allWrong.slice(0, 12)) console.log('    ' + w.who + ' 说' + w.want.padEnd(4) + ' → 机器给' + w.got.padEnd(10) + w.text.slice(0, 26))
