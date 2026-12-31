// 拿 971 条真实聊天句跑新头，看它在活人嘴里判什么、置信度多少
import { readFileSync, writeFileSync } from 'node:fs'
import { embedBatch } from '../lib/embed-onnx.js'
import { judgeVec, getHead } from '../lib/feel-head.js'

const D = 'D:/AISong/embed_test'
const rows = []
for (const line of readFileSync('tests/real-users.jsonl', 'utf8').split(/\r?\n/)) {
  if (!line.trim()) continue
  try { const o = JSON.parse(line); if (o.t) rows.push(String(o.t)) } catch {}
}
console.log('  真实语料 ' + rows.length + ' 句')

const t0 = Date.now()
const vecs = []
for (let i = 0; i < rows.length; i += 100) {
  const part = await embedBatch(rows.slice(i, i + 100))
  vecs.push(...part)
  console.log('    已出 ' + vecs.length + '/' + rows.length + '，' + (Date.now() - t0) + ' ms')
}
console.log('  出向量 ' + (Date.now() - t0) + ' ms，每句 ' + ((Date.now() - t0) / rows.length).toFixed(1) + ' ms')

const cnt = {}, conf = []
const lowConf = []
for (let i = 0; i < rows.length; i++) {
  const r = judgeVec(vecs[i])
  cnt[r.bucket] = (cnt[r.bucket] || 0) + 1
  conf.push(r.conf)
  if (r.conf < 0.4) lowConf.push(rows[i] + '  →' + r.bucket + ' ' + (r.conf * 100).toFixed(0) + '%')
}
const n = rows.length
console.log('')
console.log('  判出来的分布：')
for (const b of getHead().buckets) {
  const c = cnt[b] || 0
  console.log('    ' + b.padEnd(11) + String(c).padStart(4) + '  ' + (c / n * 100).toFixed(1) + '%')
}
conf.sort((a, b) => a - b)
const q = p => conf[Math.floor(conf.length * p)]
console.log('')
console.log('  置信度：中位 ' + (q(0.5) * 100).toFixed(0) + '%  25分位 ' + (q(0.25) * 100).toFixed(0) +
  '%  75分位 ' + (q(0.75) * 100).toFixed(0) + '%  低于40%的 ' + conf.filter(x => x < 0.4).length + ' 句')
console.log('')
console.log('  置信度最低的几句：')
for (const s of lowConf) console.log('    ' + s)
