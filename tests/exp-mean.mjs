// 实验：把池化从「取句首词」换成「按掩码平均」，看情绪头会不会更好
import { readFileSync, writeFileSync } from 'node:fs'
import { getSession, encode, DIM, getOrt } from '../lib/embed-onnx.js'

const D = 'D:/AISong/embed_test'
const BUCKETS = ['calm','curious','displeased','urge','anxious','angry','tender','dejected','low','collapse']
const W2B = { '低': 'low', '平静': 'calm', '好奇': 'curious', '不满': 'displeased', '催': 'urge',
  '失望': 'dejected', '低落': 'low', '撑不住': 'collapse', '焦虑': 'anxious', '暴怒': 'angry', '暖': 'tender' }

const sess = await getSession(0)
const ort = getOrt()

async function embedMean(text) {
  const { ids, mask, types } = encode(text)
  const out = await sess.run({
    input_ids: new ort.Tensor('int64', BigInt64Array.from(ids.map(x => BigInt(x))), [1, ids.length]),
    attention_mask: new ort.Tensor('int64', BigInt64Array.from(mask.map(x => BigInt(x))), [1, mask.length]),
    token_type_ids: new ort.Tensor('int64', BigInt64Array.from(types.map(x => BigInt(x))), [1, types.length]),
  })
  const t = out[Object.keys(out)[0]]
  const L = t.dims[1], dim = t.dims[2]
  const v = new Array(dim).fill(0)
  let cnt = 0
  for (let i = 0; i < L; i++) {
    if (!mask[i]) continue
    cnt++
    for (let k = 0; k < dim; k++) v[k] += Number(t.data[i * dim + k])
  }
  let n = 0
  for (let k = 0; k < dim; k++) { v[k] /= (cnt || 1); n += v[k] * v[k] }
  n = Math.sqrt(n) || 1
  for (let k = 0; k < dim; k++) v[k] /= n
  return v
}

// 训练集
const seen = new Set()
const train = []
function add(t, b) { const k = String(t).trim(); if (!k || seen.has(k) || !BUCKETS.includes(b)) return; seen.add(k); train.push({ t: k, b }) }
for (const line of readFileSync('tests/train-set.jsonl', 'utf8').split(/\r?\n/)) {
  if (!line.trim()) continue
  const o = JSON.parse(line); add(o.t, o.b)
}
for (const line of readFileSync(D + '/real-agreed2.jsonl', 'utf8').split(/\r?\n/)) {
  if (!line.trim()) continue
  const o = JSON.parse(line); add(o.t, o.b)
}
for (const g of ['A', 'B', 'C']) {
  try { for (const o of JSON.parse(readFileSync(D + '/gen-' + g + '.json', 'utf8'))) add(o.t, o.b) } catch {}
}
try { for (const o of JSON.parse(readFileSync(D + '/gen-hard.json', 'utf8'))) add(o.t, o.b) } catch {}
try { for (const line of readFileSync(D + '/gen-task.jsonl', 'utf8').split(/\r?\n/)) { if (!line.trim()) continue; const o = JSON.parse(line); add(o.t, o.b) } } catch (e) {}

// 两批考卷
function holdFrom(prefix) {
  const files = ['A', 'B', 'C'].map(k => JSON.parse(readFileSync(D + '/' + prefix + '-' + k + '.json', 'utf8').replace(/^\uFEFF/, '')))
  const n = Math.min(...files.map(f => f.length))
  const rows = []
  for (let i = 0; i < n; i++) {
    const ls = files.map(f => String(f[i].label || '').trim())
    if (ls.some(x => !x || x === '拿不准')) continue
    if (new Set(ls).size !== 1) continue
    const b = W2B[ls[0]]
    if (b) rows.push({ t: (files[0][i].text || '').trim(), b })
  }
  return rows
}
const h2 = holdFrom('blind2')
const h3 = holdFrom('blind3')
console.log('  训练 ' + train.length + '，考卷 ' + h2.length + ' / ' + h3.length)

const all = [...train.map(x => x.t), ...h2.map(x => x.t), ...h3.map(x => x.t)]
const vecs = []
for (let i = 0; i < all.length; i++) {
  vecs.push(await embedMean(all[i]))
  if ((i + 1) % 500 === 0) console.log('    ' + (i + 1) + '/' + all.length)
}
writeFileSync(D + '/mean-vec.json', JSON.stringify({
  dim: DIM,
  train: { x: train.map((_, i) => vecs[i]), y: train.map(x => x.b) },
  h2: { x: h2.map((_, i) => vecs[train.length + i]), y: h2.map(x => x.b) },
  h3: { x: h3.map((_, i) => vecs[train.length + h2.length + i]), y: h3.map(x => x.b) },
}))
console.log('  写到 mean-vec.json')
