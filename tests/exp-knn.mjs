// 最后一条路：把这批人类标注当「记忆库」，新句子找最像的 K 条按多数票判（字符 bigram + Jaccard）
// 库 = 296 条外人标签 + 83 条同批硬金标；考卷 = 留出集 79 条（只评估，不调参）
import { readFileSync } from 'node:fs'

const CLASS_OF = {
  angry: 'neg', displeased: 'neg', urge: 'act', low: 'low', collapse: 'low', dejected: 'low',
  anxious: 'wor', calm: 'act', curious: 'ask', tender: 'warm', happy: 'warm', declared: 'self',
}
const W = { 平静: 'calm', 好奇: 'curious', 不满: 'displeased', 催: 'urge', 失望: 'dejected', 低落: 'low', 撑不住: 'collapse', 焦虑: 'anxious', 暴怒: 'angry', 暖: 'tender' }

const grams = (t) => {
  const s = String(t).replace(/\s+/g, '')
  const out = new Set()
  for (let i = 0; i < s.length; i++) {
    out.add(s[i])
    if (i + 1 < s.length) out.add(s.slice(i, i + 2))
  }
  return out
}
const jac = (a, b) => {
  let inter = 0
  for (const x of a) if (b.has(x)) inter++
  return inter / (a.size + b.size - inter)
}

// 库
const lib = []
for (const l of readFileSync('tests/emotion-humans.jsonl', 'utf8').split(/\r?\n/).filter(Boolean)) {
  const o = JSON.parse(l)
  if (o.b) lib.push({ t: o.t, b: o.b })
}
for (const l of readFileSync('C:/Users/Administrator/Desktop/识海发版/同批/hard-gold.jsonl', 'utf8').split(/\r?\n/).filter(Boolean)) {
  const o = JSON.parse(l)
  if (o.b) lib.push({ t: o.t, b: o.b })
}
for (const o of lib) o.g = grams(o.t)

// 考卷
const D = 'C:/Users/Administrator/Desktop/识海发版/留出/'
const sheets = ['A', 'B', 'C'].map((k) => JSON.parse(readFileSync(D + '结果-留出-' + k + '.json', 'utf8')))
const n = Math.min(...sheets.map((s) => s.length))
const exam = []
for (let i = 0; i < n; i++) {
  const labels = sheets.map((s) => String(s[i].label || '').trim())
  if (labels.some((x) => !x || x === '拿不准')) continue
  if (new Set(labels).size !== 1) continue
  const b = W[labels[0]]
  if (!b) continue
  exam.push({ t: sheets[0][i].text, b })
}

function run(K) {
  let fine = 0, coarse = 0
  for (const e of exam) {
    const g = grams(e.t)
    const near = lib.map((o) => ({ b: o.b, s: jac(g, o.g) })).sort((x, y) => y.s - x.s).slice(0, K)
    const cnt = {}
    for (const x of near) cnt[x.b] = (cnt[x.b] || 0) + x.s
    const top = Object.entries(cnt).sort((a, b) => b[1] - a[1])[0][0]
    if (top === e.b) fine++
    if ((CLASS_OF[top] || 'act') === (CLASS_OF[e.b] || 'act')) coarse++
  }
  return { fine, coarse, n: exam.length }
}

console.log('  记忆库 ' + lib.length + ' 条，考卷 ' + exam.length + ' 条（留出集里三人一致的）')
for (const K of [1, 3, 5, 9, 15]) {
  const r = run(K)
  console.log('  取最像 ' + String(K).padStart(2) + ' 条投票：细桶 ' + (100 * r.fine / r.n).toFixed(1) + '%  粗档 ' + (100 * r.coarse / r.n).toFixed(1) + '%')
}
