// 纯 JS：把标注变成权重（多类逻辑回归，softmax + 梯度下降）
// 特征全手写，不依赖分词、不依赖任何库。训练完导出一个 JSON，Node 侧只做加权求和。
import { readFileSync, writeFileSync } from 'node:fs'

const BUCKETS = ['calm', 'curious', 'displeased', 'urge', 'anxious', 'angry', 'tender', 'dejected', 'low', 'collapse']

// ---- 特征 ----
const FEATS = [
  ['q', (s) => /[？?]\s*$/.test(s) ? 1 : 0],
  ['ma', (s) => /(吗|呢)\s*[、，。]?\s*$/.test(s) ? 1 : 0],
  ['ba', (s) => /吧\s*[、，。]?\s*$/.test(s) ? 1 : 0],
  ['neg', (s) => /(不|没|别|无|未)/.test(s) ? 1 : 0],
  ['you', (s) => /(你|您)/.test(s) ? 1 : 0],
  ['we', (s) => /(咱|我们)/.test(s) ? 1 : 0],
  ['me', (s) => /(我)/.test(s) ? 1 : 0],
  ['wh', (s) => /(怎么|为什么|啥|什么|哪个|哪)/.test(s) ? 1 : 0],
  ['how', (s) => /(能不能|可不可以|是不是|会不会|行不行|对不对)/.test(s) ? 1 : 0],
  ['deg', (s) => /(太|有点|比较|特别|非常|很)/.test(s) ? 1 : 0],
  ['imper', (s) => /^(给我|帮我|把|别|你先|你先说|说)/.test(s) ? 1 : 0],
  ['swear', (s) => /(他妈|妈的|草泥马|操|傻逼|滚|闭嘴|你妈)/.test(s) ? 1 : 0],
  ['or', (s) => /(还是|或者|再|另外)/.test(s) ? 1 : 0],
  ['dun', (s) => /[、，]\s*[、，]/.test(s) ? 1 : 0],
  ['asp', (s) => /(了|着|过)/.test(s) ? 1 : 0],
  ['l1', (s) => (s.length <= 4 ? 1 : 0)],
  ['l2', (s) => (s.length > 4 && s.length <= 8 ? 1 : 0)],
  ['l3', (s) => (s.length > 8 && s.length <= 14 ? 1 : 0)],
  ['l4', (s) => (s.length > 14 && s.length <= 25 ? 1 : 0)],
  ['l5', (s) => (s.length > 25 ? 1 : 0)],
  ['excl', (s) => /[!！]/.test(s) ? 1 : 0],
  ['comma', (s) => (s.match(/[，,]/g) || []).length >= 2 ? 1 : 0],
]

function featurize(text) {
  const s = String(text).replace(/\s+/g, '')
  return FEATS.map(([, f]) => f(s))
}

// ---- 训练 ----
function train(items, epochs = 400, lr = 0.35, l2 = 0.002) {
  const d = FEATS.length, K = BUCKETS.length
  const W = Array.from({ length: K }, () => new Array(d).fill(0))
  const b = new Array(K).fill(0)
  const idx = BUCKETS.reduce((m, k, i) => { m[k] = i; return m }, {})
  const X = items.map((it) => featurize(it.t))
  const Y = items.map((it) => idx[it.b])

  for (let ep = 0; ep < epochs; ep++) {
    const gW = Array.from({ length: K }, () => new Array(d).fill(0))
    const gb = new Array(K).fill(0)
    for (let n = 0; n < X.length; n++) {
      const z = new Array(K)
      let mx = -Infinity
      for (let k = 0; k < K; k++) {
        let v = b[k]
        for (let j = 0; j < d; j++) if (X[n][j]) v += W[k][j]
        z[k] = v
        if (v > mx) mx = v
      }
      let sum = 0
      const p = z.map((v) => Math.exp(v - mx))
      for (const v of p) sum += v
      for (let k = 0; k < K; k++) {
        const err = p[k] / sum - (Y[n] === k ? 1 : 0)
        gb[k] += err
        for (let j = 0; j < d; j++) if (X[n][j]) gW[k][j] += err
      }
    }
    for (let k = 0; k < K; k++) {
      b[k] -= lr * gb[k] / X.length
      for (let j = 0; j < d; j++) W[k][j] -= lr * (gW[k][j] / X.length + l2 * W[k][j])
    }
  }
  return { W, b }
}

function predict(model, text) {
  const x = featurize(text)
  let best = 0, bestV = -Infinity
  for (let k = 0; k < BUCKETS.length; k++) {
    let v = model.b[k]
    for (let j = 0; j < x.length; j++) if (x[j]) v += model.W[k][j]
    if (v > bestV) { bestV = v; best = k }
  }
  return BUCKETS[best]
}

// ---- 数据 ----
const CLASS_OF = {
  angry: 'neg', displeased: 'neg', urge: 'act', low: 'low', collapse: 'low', dejected: 'low',
  anxious: 'wor', calm: 'act', curious: 'ask', tender: 'warm',
}
const items = readFileSync('tests/train-set.jsonl', 'utf8').split(/\r?\n/).filter(Boolean)
  .map((l) => JSON.parse(l)).filter((o) => o.b && BUCKETS.includes(o.b))
console.log('  训练样本：' + items.length + ' 条')

// 5 折交叉验证
let seed = 20261123
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 }
const data = items.slice()
for (let i = data.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [data[i], data[j]] = [data[j], data[i]] }

let fine = 0, coarse = 0
for (let k = 0; k < 5; k++) {
  const test = data.filter((_, i) => i % 5 === k)
  const trainSet = data.filter((_, i) => i % 5 !== k)
  const model = train(trainSet)
  for (const it of test) {
    const got = predict(model, it.t)
    if (got === it.b) fine++
    if ((CLASS_OF[got] || 'act') === (CLASS_OF[it.b] || 'act')) coarse++
  }
}
console.log('  纯 JS 逻辑回归，5 折交叉验证：')
console.log('    细桶 ' + fine + '/' + data.length + ' = ' + (100 * fine / data.length).toFixed(1) + '%')
console.log('    粗档 ' + coarse + '/' + data.length + ' = ' + (100 * coarse / data.length).toFixed(1) + '%')

// 全量训练，导出权重
const full = train(data)
writeFileSync('D:/AISong/embed_test/lr-weights.json',
  JSON.stringify({ buckets: BUCKETS, feats: FEATS.map(([n]) => n), W: full.W, b: full.b }), 'utf8')
console.log('  权重写到 D:/AISong/embed_test/lr-weights.json（' + (JSON.stringify(full).length / 1024).toFixed(1) + ' KB）')
