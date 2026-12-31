// 用插件里那个 bge 给 676 条训练 + 79 条考卷出向量，存下来做公平对比
// 输出：D:/AISong/embed_test/bge-vec.json
import { readFileSync, writeFileSync } from 'node:fs'
import { embedBatch } from '../lib/embed-onnx.js'

const TRAIN = 'tests/train-set.jsonl'
const HD = 'C:/Users/Administrator/Desktop/识海发版/留出'
const OUT = 'D:/AISong/embed_test/bge-vec.json'
const W2B = { '低': 'low', '平静': 'calm', '好奇': 'curious', '不满': 'displeased', '催': 'urge',
  '失望': 'dejected', '低落': 'low', '撑不住': 'collapse', '焦虑': 'anxious', '暴怒': 'angry', '暖': 'tender' }
const BUCKETS = ['calm','curious','displeased','urge','anxious','angry','tender','dejected','low','collapse']

const tr = []
for (const line of readFileSync(TRAIN, 'utf8').split(/\r?\n/)) {
  if (!line.trim()) continue
  const o = JSON.parse(line)
  if (BUCKETS.includes(o.b)) tr.push({ t: o.t, b: o.b })
}
console.log('  训练 ' + tr.length + ' 条')

const files = ['A', 'B', 'C'].map(k => JSON.parse(readFileSync(HD + '/结果-留出-' + k + '.json', 'utf8')))
const n = Math.min(...files.map(f => f.length))
const ho = []
for (let i = 0; i < n; i++) {
  const ls = files.map(f => String(f[i].label || '').trim())
  if (ls.some(x => !x || x === '拿不准')) continue
  if (new Set(ls).size !== 1) continue
  const b = W2B[ls[0]]
  if (b) ho.push({ t: files[0][i].text, b })
}
console.log('  考卷 ' + ho.length + ' 条')

const all = [...tr, ...ho]
const t0 = Date.now()
const vecs = await embedBatch(all.map(x => x.t))
console.log('  出向量 ' + vecs.length + ' 条，' + (Date.now() - t0) + ' ms，维度 ' + vecs[0].length)

writeFileSync(OUT, JSON.stringify({
  dim: vecs[0].length,
  train: { x: tr.map((_, i) => vecs[i]), y: tr.map(x => x.b) },
  hold: { x: ho.map((_, i) => vecs[tr.length + i]), y: ho.map(x => x.b) },
}))
console.log('  写到 ' + OUT)
