// 把真话盲标里被判错的逐条摊开，看清卡在哪
import { readFileSync } from 'node:fs'
import { embedLocal } from '../lib/embed-onnx.js'
import { judgeVec } from '../lib/feel-head.js'

const rows = JSON.parse(readFileSync('D:/AISong/embed_test/blind3-rows.json', 'utf8'))
const per = {}
const misses = []
for (const r of rows) {
  const v = await embedLocal(r.t)
  const out = judgeVec(v)
  per[r.b] = per[r.b] || { n: 0, hit: 0 }
  per[r.b].n++
  if (out.bucket === r.b) per[r.b].hit++
  else misses.push({ t: r.t, gold: r.b, pred: out.bucket, conf: out.conf })
}
console.log('  逐桶（真话 102 条）：')
for (const [b, s] of Object.entries(per)) {
  console.log('    ' + b.padEnd(11) + s.hit + '/' + s.n + '  ' + (s.hit / s.n * 100).toFixed(0) + '%')
}
console.log('')
console.log('  判错的 ' + misses.length + ' 条，按真值分组：')
const by = {}
for (const m of misses) (by[m.gold] = by[m.gold] || []).push(m)
for (const [g, list] of Object.entries(by)) {
  console.log('')
  console.log('    真值是 ' + g + '（错 ' + list.length + ' 条）：')
  for (const m of list) console.log('      ' + m.t + '   →' + m.pred + ' ' + (m.conf * 100).toFixed(0) + '%')
}
