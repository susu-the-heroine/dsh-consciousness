// 第五批盲标（最终考卷，三分边界句补完训练后考）评分：只认三人一致，跑模型，出细桶/粗档/逐桶召回
import { readFileSync } from 'node:fs'
import { embedBatch } from '../lib/embed-onnx.js'
import { judgeVec, getHead } from '../lib/feel-head.js'

const D = 'D:/AISong/embed_test'
const W2B = { '低': 'low', '平静': 'calm', '好奇': 'curious', '不满': 'displeased', '催': 'urge',
  '失望': 'dejected', '低落': 'low', '撑不住': 'collapse', '焦虑': 'anxious', '暴怒': 'angry', '暖': 'tender' }
const CLASS_OF = { angry: 'neg', displeased: 'neg', urge: 'act', low: 'low', collapse: 'low',
  dejected: 'low', anxious: 'wor', calm: 'act', curious: 'ask', tender: 'warm' }

const files = ['A', 'B', 'C'].map(k => JSON.parse(readFileSync(D + '/blind5-' + k + '.json', 'utf8').replace(/^\uFEFF/, '')))
const n = Math.min(...files.map(f => f.length))
console.log('  三份标注各 ' + files.map(f => f.length).join('/') + ' 条')

const rows = []
let agree = 0, unusable = 0
for (let i = 0; i < n; i++) {
  const ls = files.map(f => String(f[i].label || '').trim())
  if (ls.some(x => !x || x === '拿不准')) { unusable++; continue }
  if (new Set(ls).size !== 1) { continue }
  const b = W2B[ls[0]]
  if (!b) { unusable++; continue }
  rows.push({ text: files[0][i].text, gold: b })
  agree++
}
console.log('  三人一致 ' + agree + ' 条，不可用 ' + unusable + ' 条，不一致 ' + (n - agree - unusable) + ' 条')
if (!rows.length) { console.log('  没有可用条目'); process.exit(1) }

const vecs = await embedBatch(rows.map(r => r.text))
const buckets = getHead().buckets
let fine = 0, coarse = 0
const per = {}
const misses = {}
for (let i = 0; i < rows.length; i++) {
  const p = judgeVec(vecs[i]).bucket
  const g = rows[i].gold
  per[g] = per[g] || { n: 0, hit: 0 }
  per[g].n++
  if (p === g) { per[g].hit++; fine++ }
  if (CLASS_OF[p] === CLASS_OF[g]) coarse++
  if (p !== g) {
    const k = g + '→' + p
    misses[k] = (misses[k] || 0) + 1
  }
}

const f = fine / rows.length * 100
const c = coarse / rows.length * 100
console.log('')
console.log('  ★ 新盲标：细桶 ' + f.toFixed(1) + '%   粗档 ' + c.toFixed(1) + '%')
console.log('  ★ 规则线：细 68.4 / 粗 73.4')
console.log('  ★ ' + (f > 68.4 ? '细桶过线' : '细桶差 ' + (68.4 - f).toFixed(1) + ' 点') +
  '，' + (c > 73.4 ? '粗档过线' : '粗档差 ' + (73.4 - c).toFixed(1) + ' 点'))
console.log('')
console.log('  逐桶召回：')
for (const b of buckets) {
  if (!per[b]) continue
  console.log('    ' + b.padEnd(11) + per[b].hit + '/' + per[b].n + '  ' + (per[b].hit / per[b].n * 100).toFixed(0) + '%')
}
console.log('')
console.log('  错得最多的：')
for (const [k, v] of Object.entries(misses).sort((a, b) => b[1] - a[1]).slice(0, 10)) console.log('    ' + k + '  ×' + v)
