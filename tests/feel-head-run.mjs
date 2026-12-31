// 端到端验证：Node 侧纯 JS，用插件自带的 bge 出向量 + 我们训的头，判十二桶
// 和留出集 79 条三人一致标签对比
import { readFileSync } from 'node:fs'
import { embedBatch } from '../lib/embed-onnx.js'

const HEAD = 'D:/AISong/embed_test/ckpt/feel-head-bge.json'
const HD = 'C:/Users/Administrator/Desktop/识海发版/留出'
const W2B = { '低': 'low', '平静': 'calm', '好奇': 'curious', '不满': 'displeased', '催': 'urge',
  '失望': 'dejected', '低落': 'low', '撑不住': 'collapse', '焦虑': 'anxious', '暴怒': 'angry', '暖': 'tender' }
const CLASS_OF = { angry: 'neg', displeased: 'neg', urge: 'act', low: 'low', collapse: 'low',
  dejected: 'low', anxious: 'wor', calm: 'act', curious: 'ask', tender: 'warm' }

const head = JSON.parse(readFileSync(HEAD, 'utf8'))
const { buckets, W, b, dim } = head
console.log('  头：' + buckets.length + ' 桶，' + dim + ' 维')

const files = ['A', 'B', 'C'].map(k => JSON.parse(readFileSync(HD + '/结果-留出-' + k + '.json', 'utf8')))
const n = Math.min(...files.map(f => f.length))
const texts = [], golds = []
for (let i = 0; i < n; i++) {
  const ls = files.map(f => String(f[i].label || '').trim())
  if (ls.some(x => !x || x === '拿不准')) continue
  if (new Set(ls).size !== 1) continue
  const bk = W2B[ls[0]]
  if (bk) { texts.push(files[0][i].text); golds.push(bk) }
}
console.log('  考卷 ' + texts.length + ' 条')

const t0 = Date.now()
const vecs = await embedBatch(texts)
const ms = Date.now() - t0
console.log('  出向量 ' + (ms / 1000).toFixed(2) + ' 秒，每句 ' + (ms / texts.length).toFixed(1) + ' 毫秒')

let fine = 0, coarse = 0
const confusion = {}
for (let i = 0; i < vecs.length; i++) {
  let best = -1, bestJ = -1
  for (let j = 0; j < buckets.length; j++) {
    let s = b[j]
    for (let k = 0; k < dim; k++) s += vecs[i][k] * W[j][k]
    if (s > best) { best = s; bestJ = j }
  }
  const pred = buckets[bestJ]
  if (pred === golds[i]) fine++
  if (CLASS_OF[pred] === CLASS_OF[golds[i]]) coarse++
  const k = golds[i] + '→' + pred
  confusion[k] = (confusion[k] || 0) + 1
}

const f = fine / golds.length * 100
const c = coarse / golds.length * 100
console.log('')
console.log('  ★ Node 侧实测：细桶 ' + f.toFixed(1) + '%   粗档 ' + c.toFixed(1) + '%')
console.log('  ★ 规则线：细 68.4 / 粗 73.4')
console.log('  ★ ' + (f > 68.4 ? '细桶过线' : '细桶没过') + '，' + (c > 73.4 ? '粗档过线' : '粗档没过'))
console.log('')
const top = Object.entries(confusion).sort((a, b) => b[1] - a[1]).slice(0, 8)
console.log('  最常见的判法：')
for (const [k, v] of top) console.log('    ' + k + '  ×' + v)
