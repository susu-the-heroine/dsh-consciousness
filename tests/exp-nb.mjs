// 离线实验：在 296 条外人标签上试「字符 n-gram 朴素贝叶斯」，5 折交叉验证
// 目的：先量出这批数据的天花板，再决定规则怎么补。不改 lib，不碰线上。
import { readFileSync } from 'node:fs'

const rows = readFileSync(new URL('./emotion-humans.jsonl', import.meta.url), 'utf8')
  .split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l))

const CLASS_OF = {
  angry: 'neg', displeased: 'neg', urge: 'act', low: 'low', collapse: 'low', dejected: 'low',
  anxious: 'wor', calm: 'act', curious: 'ask', tender: 'warm', happy: 'warm', declared: 'self',
}

function feats(t) {
  const s = String(t).replace(/\s+/g, '')
  const out = []
  for (let i = 0; i < s.length; i++) {
    out.push('1:' + s[i])
    if (i + 1 < s.length) out.push('2:' + s.slice(i, i + 2))
  }
  out.push('L:' + Math.min(20, s.length))
  out.push('Q:' + (/[？?]\s*$/.test(s) ? 1 : 0))
  out.push('N:' + (/(不|没|别)/.test(s) ? 1 : 0))
  return out
}

function train(items) {
  const cnt = {}, prior = {}
  let total = 0
  for (const it of items) {
    total++
    prior[it.b] = (prior[it.b] || 0) + 1
    const fs = feats(it.t)
    const set = new Set(fs)
    for (const f of set) {
      const k = it.b + '|' + f
      cnt[k] = (cnt[k] || 0) + 1
    }
  }
  return { cnt, prior, total, vocab: new Set(Object.keys(cnt).map((k) => k.split('|')[1])) }
}

function predict(model, text, alpha = 0.3) {
  const fs = new Set(feats(text))
  let best = null, bestScore = -Infinity
  for (const b of Object.keys(model.prior)) {
    let s = Math.log(model.prior[b] / model.total)
    const num = model.prior[b]
    for (const f of fs) {
      const c = model.cnt[b + '|' + f] || 0
      s += Math.log((c + alpha) / (num + alpha * model.vocab.size))
    }
    if (s > bestScore) { bestScore = s; best = b }
  }
  return best
}

// 5 折
function shuffle(a, seed) {
  let s = seed
  const r = a.slice()
  for (let i = r.length - 1; i > 0; i--) {
    s = (s * 1103515245 + 12345) % 2147483648
    const j = s % (i + 1)
    ;[r[i], r[j]] = [r[j], r[i]]
  }
  return r
}

const K = 5
const data = shuffle(rows, 20261123)
let fine = 0, coarse = 0, n = 0
const conf = {}
for (let k = 0; k < K; k++) {
  const test = data.filter((_, i) => i % K === k)
  const trainSet = data.filter((_, i) => i % K !== k)
  const model = train(trainSet)
  for (const it of test) {
    const got = predict(model, it.t)
    n++
    if (got === it.b) fine++
    if ((CLASS_OF[got] || 'act') === (CLASS_OF[it.b] || 'act')) coarse++
    else {
      const key = it.b + '→' + got
      conf[key] = (conf[key] || 0) + 1
    }
  }
}
console.log('  字符 n-gram 朴素贝叶斯，5 折交叉验证，' + n + ' 条')
console.log('  细桶：' + fine + '/' + n + ' = ' + (100 * fine / n).toFixed(1) + '%')
console.log('  粗档：' + coarse + '/' + n + ' = ' + (100 * coarse / n).toFixed(1) + '%')
console.log('  主要错法：')
for (const [k, v] of Object.entries(conf).sort((a, b) => b[1] - a[1]).slice(0, 8)) console.log('    ' + k + '  ' + v)
