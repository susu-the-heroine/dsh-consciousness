// 情绪回归：跑题库，出准确率与混淆矩阵
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { appraise } from '../lib/appraise.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const ACCEPT = {
  irritated: ['angry', 'displeased', 'urge'],
  low: ['low', 'collapse', 'dejected'],
  dejected: ['dejected', 'low'],
  happy: ['happy'],
  tender: ['tender'],
  anxious: ['anxious'],
  calm: ['calm'],
  curious: ['curious'],
  declared: ['declared'],
}

const lines = readFileSync(join(HERE, 'emotion-corpus.jsonl'), 'utf8').split(/\r?\n/).filter(Boolean)
let ok = 0
const conf = {}
const wrong = []
for (const ln of lines) {
  let row
  try { row = JSON.parse(ln) } catch { continue }
  const got = appraise({ text: row.t })
  const accept = ACCEPT[row.b] || [row.b]
  const hit = accept.includes(got.bucket)
  if (hit) ok++
  else wrong.push({ t: row.t, want: row.b, got: got.bucket, why: got.reasons })
  const k = row.b + '→' + got.bucket
  conf[k] = (conf[k] || 0) + 1
}
const n = lines.length
console.log('  题库：' + n + ' 句')
console.log('  准确率：' + ok + '/' + n + ' = ' + (100 * ok / n).toFixed(1) + '%')
console.log('  混淆（前 10）：')
Object.entries(conf).sort((a, b) => b[1] - a[1]).slice(0, 10).forEach(([k, v]) => {
  const [w, g] = k.split('→')
  const mark = (ACCEPT[w] || [w]).includes(g) ? ' ' : 'x'
  console.log('    ' + mark + ' ' + k + '  ' + v)
})
console.log('  错例（前 12）：')
wrong.slice(0, 12).forEach((w) => console.log('    「' + w.t + '」 期望 ' + w.want + ' 判成 ' + w.got + '  ' + (w.why || []).join('/')))
