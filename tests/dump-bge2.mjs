// 出合并语料的 bge 向量：676 条旧标注 + 250 条真实语料三人一致 + 98 条新盲标考卷
import { readFileSync, writeFileSync } from 'node:fs'
import { embedLocal } from '../lib/embed-onnx.js'

const D = 'D:/AISong/embed_test'
const BUCKETS = ['calm','curious','displeased','urge','anxious','angry','tender','dejected','low','collapse']
const W2B = { '低': 'low', '平静': 'calm', '好奇': 'curious', '不满': 'displeased', '催': 'urge',
  '失望': 'dejected', '低落': 'low', '撑不住': 'collapse', '焦虑': 'anxious', '暴怒': 'angry', '暖': 'tender' }

const seen = new Set()
const train = []
for (const line of readFileSync('tests/train-set.jsonl', 'utf8').split(/\r?\n/)) {
  if (!line.trim()) continue
  const o = JSON.parse(line)
  if (!BUCKETS.includes(o.b) || !o.t) continue
  const k = o.t.trim()
  if (seen.has(k)) continue
  seen.add(k); train.push({ t: k, b: o.b })
}
const oldN = train.length
for (const line of readFileSync(D + '/real-agreed2.jsonl', 'utf8').split(/\r?\n/)) {
  if (!line.trim()) continue
  const o = JSON.parse(line)
  if (!BUCKETS.includes(o.b) || !o.t) continue
  const k = o.t.trim()
  if (seen.has(k)) continue
  seen.add(k); train.push({ t: k, b: o.b })
}
const beforeGen = train.length
for (const g of ['A', 'B', 'C']) {
  const p2 = D + '/gen-' + g + '.json'
  let arr
  try { arr = JSON.parse(readFileSync(p2, 'utf8')) } catch { continue }
  for (const o of arr) {
    if (!BUCKETS.includes(o.b) || !o.t) continue
    const k = String(o.t).trim()
    if (seen.has(k)) continue
    seen.add(k); train.push({ t: k, b: o.b })
  }
}
try {
  const hard = JSON.parse(readFileSync(D + '/gen-hard.json', 'utf8'))
  const b4 = train.length
  for (const o of hard) {
    if (!BUCKETS.includes(o.b) || !o.t) continue
    const k = String(o.t).trim()
    if (seen.has(k)) continue
    seen.add(k); train.push({ t: k, b: o.b })
  }
  console.log('  边界硬样本 +' + (train.length - b4) + ' 条')
} catch (e) { console.log('  gen-hard 没读到：' + e.message) }
try {
  const taskLines = readFileSync(D + '/gen-task.jsonl', 'utf8').split(/\r?\n/).filter(Boolean)
  const b5 = train.length
  for (const line of taskLines) {
    const o = JSON.parse(line)
    if (!BUCKETS.includes(o.b) || !o.t) continue
    const k = String(o.t).trim()
    if (seen.has(k)) continue
    seen.add(k); train.push({ t: k, b: o.b })
  }
  console.log('  任务指令样本 +' + (train.length - b5) + ' 条')
} catch (e) {}


for (const tag of ['blind5', 'blind6', 'blind7', 'blind8']) {
  let lines = []
  try { lines = readFileSync(D + '/train-' + tag + '.jsonl', 'utf8').split(/\r?\n/).filter(Boolean) } catch { continue }
  const b8 = train.length
  for (const line of lines) {
    const o = JSON.parse(line)
    if (!BUCKETS.includes(o.b) || !o.t) continue
    const k = String(o.t).trim()
    if (seen.has(k)) continue
    seen.add(k); train.push({ t: k, b: o.b })
  }
  console.log('  真话补入 ' + tag + ' +' + (train.length - b8) + ' 条')
}
console.log('  训练：旧 ' + oldN + ' 条 + 真实语料 + 合成 ' + (train.length - beforeGen) + ' 条 = ' + train.length)

// 考卷：盲标三人一致
const files = ['A', 'B', 'C'].map(k => JSON.parse(readFileSync(D + '/blind2-' + k + '.json', 'utf8')))
const n = Math.min(...files.map(f => f.length))
const hold = []
for (let i = 0; i < n; i++) {
  const ls = files.map(f => String(f[i].label || '').trim())
  if (ls.some(x => !x || x === '拿不准')) continue
  if (new Set(ls).size !== 1) continue
  const b = W2B[ls[0]]
  if (b) hold.push({ t: files[0][i].text, b })
}
console.log('  考卷：' + hold.length + ' 条')

const all = [...train.map(x => x.t), ...hold.map(x => x.t)]
// 逐条出：批量 pad 会让同一句的向量随邻居变（余弦 0.99），训练和推理必须同一种算法
const vecs = []
for (let i = 0; i < all.length; i++) {
  vecs.push(await embedLocal(all[i]))
  if ((i + 1) % 500 === 0) console.log('    向量 ' + (i + 1) + '/' + all.length)
}
writeFileSync(D + '/all-vec.json', JSON.stringify({
  dim: vecs[0].length,
  train: { x: train.map((_, i) => vecs[i]), y: train.map(x => x.b) },
  hold: { x: hold.map((_, i) => vecs[train.length + i]), y: hold.map(x => x.b) },
  counts: train.reduce((a, x) => { a[x.b] = (a[x.b] || 0) + 1; return a }, {}),
}))
console.log('  写到 all-vec.json，维度 ' + vecs[0].length)
console.log('  训练分布：' + JSON.stringify(train.reduce((a, x) => { a[x.b] = (a[x.b] || 0) + 1; return a }, {})))
