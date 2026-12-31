// 置信度分桶：多少置信以上的预测值得信
import { readFileSync } from 'node:fs'
import { embedBatch } from '../lib/embed-onnx.js'
import { judgeVec, getHead } from '../lib/feel-head.js'

const D = 'D:/AISong/embed_test'
const W2B = { '低': 'low', '平静': 'calm', '好奇': 'curious', '不满': 'displeased', '催': 'urge',
  '失望': 'dejected', '低落': 'low', '撑不住': 'collapse', '焦虑': 'anxious', '暴怒': 'angry', '暖': 'tender' }
const CLASS_OF = { angry: 'neg', displeased: 'neg', urge: 'act', low: 'low', collapse: 'low',
  dejected: 'low', anxious: 'wor', calm: 'act', curious: 'ask', tender: 'warm' }

const files = ['A', 'B', 'C'].map(k => JSON.parse(readFileSync(D + '/blind2-' + k + '.json', 'utf8')))
const n = Math.min(...files.map(f => f.length))
const rows = []
for (let i = 0; i < n; i++) {
  const ls = files.map(f => String(f[i].label || '').trim())
  if (ls.some(x => !x || x === '拿不准')) continue
  if (new Set(ls).size !== 1) continue
  const b = W2B[ls[0]]
  if (b) rows.push({ t: files[0][i].text, b })
}
const vecs = await embedBatch(rows.map(r => r.t))

const buckets = [[0, 0.4], [0.4, 0.55], [0.55, 0.7], [0.7, 0.85], [0.85, 1.01]]
console.log('  98 条盲标，按置信分桶：')
console.log('    区间        条数   细桶准  粗档准')
for (const [lo, hi] of buckets) {
  let c = 0, f = 0, co = 0
  for (let i = 0; i < rows.length; i++) {
    const r = judgeVec(vecs[i])
    if (r.conf < lo || r.conf >= hi) continue
    c++
    if (r.bucket === rows[i].b) f++
    if (CLASS_OF[r.bucket] === CLASS_OF[rows[i].b]) co++
  }
  if (c) console.log('    ' + (lo * 100).toFixed(0).padStart(2) + '-' + (hi * 100).toFixed(0).padStart(3) + '%   ' +
    String(c).padStart(4) + '   ' + (f / c * 100).toFixed(0).padStart(5) + '%  ' + (co / c * 100).toFixed(0).padStart(5) + '%')
}
console.log('')
console.log('  如果只信高置信、其余交给规则（假设规则在剩下那批上 68.4%）：')
for (const th of [0.4, 0.5, 0.55, 0.6, 0.7]) {
  let c = 0, f = 0, co = 0
  for (let i = 0; i < rows.length; i++) {
    const r = judgeVec(vecs[i])
    if (r.conf < th) continue
    c++
    if (r.bucket === rows[i].b) f++
    if (CLASS_OF[r.bucket] === CLASS_OF[rows[i].b]) co++
  }
  const feat = (f + (rows.length - c) * 0.684) / rows.length * 100
  const coat = (co + (rows.length - c) * 0.734) / rows.length * 100
  console.log('    阈值 ' + (th * 100).toFixed(0) + '%：模型接 ' + c + ' 条（细 ' + (f / c * 100).toFixed(0) +
    '%），其余 ' + (rows.length - c) + ' 条给规则 → 混合 细 ' + feat.toFixed(1) + '%  粗 ' + coat.toFixed(1) + '%')
}
