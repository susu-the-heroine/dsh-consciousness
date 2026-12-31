// 三个人填完盲标表之后，跑这个算：三人一致率、跟机器比谁对
// 用法：node tests/blind-score.mjs  （表默认在桌面 识海发版\盲标）
import { readFileSync, existsSync } from 'node:fs'
import { appraise } from '../lib/appraise.js'

const DIR = process.env.BLIND_DIR || 'C:/Users/Administrator/Desktop/识海发版/盲标/'
const FILES = ['盲标-A.csv', '盲标-B.csv', '盲标-C.csv']

const WORD_TO_BUCKET = {
  平静: 'calm', 好奇: 'curious', 不满: 'displeased', 催: 'urge', 失望: 'dejected',
  低落: 'low', 撑不住: 'collapse', 焦虑: 'anxious', 暴怒: 'angry', 暖: 'tender',
}

function readSheet(file) {
  const p = DIR + file
  if (!existsSync(p)) return null
  const raw = readFileSync(p, 'utf8').replace(/^\uFEFF/, '')
  const out = []
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue
    const m = line.match(/^(\d+),"((?:[^"]|"")*)",\s*"?([^",]*)"?\s*$/)
    if (!m) continue
    const text = m[2].replace(/""/g, '"')
    const label = (m[3] || '').trim()
    out.push({ i: Number(m[1]), text, label })
  }
  return out
}

const sheets = FILES.map(readSheet).filter(Boolean)
if (!sheets.length) {
  console.log('  还没找到填好的表。三份 CSV 放在：' + DIR)
  console.log('  文件名：' + FILES.join(' / '))
  process.exit(0)
}

// 三人一致率（填了的才算）
let both = 0, agree = 0
const majority = []
for (let i = 0; i < Math.max(...sheets.map((s) => s.length)); i++) {
  const labels = sheets.map((s) => s[i] && s[i].label).filter((x) => x && x !== '拿不准')
  const text = (sheets[0][i] || {}).text
  if (labels.length >= 2) {
    both++
    const counts = {}
    for (const l of labels) counts[l] = (counts[l] || 0) + 1
    const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]
    if (top[1] === labels.length) agree++
    majority.push({ text, label: top[0] })
  } else majority.push({ text, label: null })
}
console.log('  两份以上都填了的：' + both + ' 句')
if (both) console.log('  三人完全一致：' + agree + '/' + both + ' = ' + (100 * agree / both).toFixed(1) + '%')

// 机器 vs 多数票
let hit = 0, n = 0
const wrong = []
for (const r of majority) {
  if (!r.label || !r.text) continue
  const want = WORD_TO_BUCKET[r.label]
  if (!want) continue
  n++
  const got = appraise({ text: r.text })
  if (got.bucket === want) hit++
  else wrong.push({ text: r.text, want: r.label, got: got.bucket })
}
if (n) {
  console.log('  机器对上多数票：' + hit + '/' + n + ' = ' + (100 * hit / n).toFixed(1) + '%')
  console.log('  机器判错的（前 10）：')
  for (const w of wrong.slice(0, 10)) console.log('    ' + w.want.padEnd(6) + '→ ' + w.got.padEnd(11) + w.text.slice(0, 30))
  console.log('')
  console.log('  注：拿不准的句子没算进去；一条里三人各说各的，按多数票算。')
}
