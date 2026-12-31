// 用包里自带的 bge-small-zh（22.9MB ONNX）抽向量，在上面训我们自己的十二桶分类头
// 全程纯 JS + 包内模型：不联网、不装 Python、不要 key
import { readFileSync, writeFileSync } from 'node:fs'
import { embedBatch, DIM } from '../lib/embed-onnx.js'

const BUCKETS = ['calm', 'curious', 'displeased', 'urge', 'anxious', 'angry', 'tender', 'dejected', 'low', 'collapse']
const CLASS_OF = {
  angry: 'neg', displeased: 'neg', urge: 'act', low: 'low', collapse: 'low', dejected: 'low',
  anxious: 'wor', calm: 'act', curious: 'ask', tender: 'warm',
}

const items = readFileSync('tests/train-set.jsonl', 'utf8').split(/\r?\n/).filter(Boolean)
  .map((l) => JSON.parse(l)).filter((o) => o.b && BUCKETS.includes(o.b))
console.log('  训练样本 ' + items.length + ' 条，维度 ' + DIM)

// ---- 出向量（分批） ----
const t0 = Date.now()
const X = []
for (let i = 0; i < items.length; i += 40) {
  const chunk = items.slice(i, i + 40).map((o) => o.t)
  const vs = await embedBatch(chunk)
  X.push(...vs)
  if (i % 200 === 0) console.log('    已转 ' + i + '/' + items.length)
}
console.log('  向量出齐，用时 ' + ((Date.now() - t0) / 1000).toFixed(1) + 's')

// L2 归一化（bge 是余弦模型）
for (const v of X) {
  let n = 0
  for (const x of v) n += x * x
  n = Math.sqrt(n) || 1
  for (let i = 0; i < v.length; i++) v[i] /= n
}

const idxOf = BUCKETS.reduce((m, k, i) => { m[k] = i; return m }, {})
const Y = items.map((o) => idxOf[o.b])

// ---- softmax 回归 ----
function train(sel, epochs = 300, lr = 0.5, l2 = 0.001) {
  const K = BUCKETS.length, d = DIM
  const W = Array.from({ length: K }, () => new Float64Array(d))
  const b = new Float64Array(K)
  for (let ep = 0; ep < epochs; ep++) {
    const gW = Array.from({ length: K }, () => new Float64Array(d))
    const gb = new Float64Array(K)
    for (const i of sel) {
      const x = X[i]
      let mx = -Infinity
      const z = new Float64Array(K)
      for (let k = 0; k < K; k++) {
        let v = b[k]
        const wk = W[k]
        for (let j = 0; j < d; j++) v += wk[j] * x[j]
        z[k] = v
        if (v > mx) mx = v
      }
      let sum = 0
      const p = new Float64Array(K)
      for (let k = 0; k < K; k++) { p[k] = Math.exp(z[k] - mx); sum += p[k] }
      for (let k = 0; k < K; k++) {
        const err = p[k] / sum - (Y[i] === k ? 1 : 0)
        gb[k] += err
        const gk = gW[k]
        for (let j = 0; j < d; j++) gk[j] += err * x[j]
      }
    }
    const n = sel.length
    for (let k = 0; k < K; k++) {
      b[k] -= lr * gb[k] / n
      const wk = W[k], gk = gW[k]
      for (let j = 0; j < d; j++) wk[j] -= lr * (gk[j] / n + l2 * wk[j])
    }
  }
  return { W, b }
}

function predict(model, v) {
  let best = 0, bestV = -Infinity
  for (let k = 0; k < BUCKETS.length; k++) {
    let s = model.b[k]
    const wk = model.W[k]
    for (let j = 0; j < DIM; j++) s += wk[j] * v[j]
    if (s > bestV) { bestV = s; best = k }
  }
  return BUCKETS[best]
}

// ---- 5 折 ----
let seed = 20261123
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 }
const order = items.map((_, i) => i)
for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [order[i], order[j]] = [order[j], order[i]] }

let fine = 0, coarse = 0
for (let k = 0; k < 5; k++) {
  const te = order.filter((_, i) => i % 5 === k)
  const tr = order.filter((_, i) => i % 5 !== k)
  const m = train(tr)
  for (const i of te) {
    const got = predict(m, X[i])
    if (got === items[i].b) fine++
    if ((CLASS_OF[got] || 'act') === (CLASS_OF[items[i].b] || 'act')) coarse++
  }
}
const n = items.length
console.log('')
console.log('  向量 + 我们自己的分类头，5 折交叉验证：')
console.log('    细桶 ' + fine + '/' + n + ' = ' + (100 * fine / n).toFixed(1) + '%')
console.log('    粗档 ' + coarse + '/' + n + ' = ' + (100 * coarse / n).toFixed(1) + '%')

// ---- 全量训练并导出 ----
const full = train(order)
const q = (x) => Math.round(x * 10000) / 10000
const payload = { dim: DIM, buckets: BUCKETS, W: full.W.map((r) => Array.from(r, q)), b: Array.from(full.b, q) }
const js = 'export default ' + JSON.stringify(payload) + '\n'
writeFileSync('D:/AISong/embed_test/vec-head.js', js, 'utf8')
console.log('')
console.log('  分类头写到 D:/AISong/embed_test/vec-head.js（' + (js.length / 1024).toFixed(1) + ' KB）')
