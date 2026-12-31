// 阈值扫描：模型有把握就接管，没把握退回规则，看哪个阈值最划算
import { readFileSync } from 'node:fs'
import { appraise } from '../lib/appraise.js'
import { embedBatch } from '../lib/embed-onnx.js'
import { judgeVec } from '../lib/feel-head.js'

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
console.log('  盲标 ' + rows.length + ' 条')

const vecs = await embedBatch(rows.map(r => r.t))
const models = vecs.map(v => judgeVec(v))
const rules = rows.map(r => appraise({ text: r.t }).bucket)

const pct = (a, b) => b ? (a / b * 100).toFixed(1) : '—'
let mf = 0, mco = 0, rf = 0, rco = 0
for (let i = 0; i < rows.length; i++) {
  if (models[i].bucket === rows[i].b) mf++
  if (CLASS_OF[models[i].bucket] === CLASS_OF[rows[i].b]) mco++
  if (rules[i] === rows[i].b) rf++
  if (CLASS_OF[rules[i]] === CLASS_OF[rows[i].b]) rco++
}
console.log('  模型单独：细 ' + pct(mf, rows.length) + '%  粗 ' + pct(mco, rows.length) + '%')
console.log('  规则单独：细 ' + pct(rf, rows.length) + '%  粗 ' + pct(rco, rows.length) + '%')
console.log('')
console.log('  融合（模型置信 ≥ 阈值接管，否则用规则）：')
console.log('    阈值   模型接  模型准   合计细   合计粗')
for (const th of [0, 0.3, 0.4, 0.5, 0.55, 0.65, 0.75, 0.85]) {
  let mc = 0, mf2 = 0, tf = 0, tco = 0
  for (let i = 0; i < rows.length; i++) {
    const takeModel = models[i].conf >= th
    const bucket = takeModel ? models[i].bucket : rules[i]
    if (takeModel) { mc++; if (bucket === rows[i].b) mf2++ }
    if (bucket === rows[i].b) tf++
    if (CLASS_OF[bucket] === CLASS_OF[rows[i].b]) tco++
  }
  console.log('    ' + ((th * 100).toFixed(0) + '%').padStart(5) + '  ' + String(mc).padStart(5) +
    '  ' + pct(mf2, mc).padStart(6) + '%  ' + pct(tf, rows.length).padStart(6) + '%  ' + pct(tco, rows.length).padStart(6) + '%')
}
