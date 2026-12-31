// 把外人金标里「机器判错」的按错法分组，写到文件里方便逐条看
import { readFileSync, writeFileSync } from 'node:fs'
import { appraise } from '../lib/appraise.js'

const CLASS_OF = {
  angry: 'neg', displeased: 'neg', urge: 'act', low: 'low', collapse: 'low', dejected: 'low',
  anxious: 'wor', calm: 'act', curious: 'ask', tender: 'warm', happy: 'warm', declared: 'self',
}
const rows = readFileSync(new URL('./emotion-humans.jsonl', import.meta.url), 'utf8')
  .split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l))

const groups = {}
for (const r of rows) {
  const a = appraise({ text: r.t })
  if ((CLASS_OF[r.b] || 'act') === (a.klass || CLASS_OF[a.bucket])) continue
  const k = r.b + '→' + a.bucket
  ;(groups[k] = groups[k] || []).push({ t: r.t, reason: (a.reasons || []).join('/'), conf: a.confidence })
}

const lines = []
for (const [k, arr] of Object.entries(groups).sort((x, y) => y[1].length - x[1].length)) {
  lines.push('')
  lines.push('=== ' + k + '  ' + arr.length + ' 条 ===')
  for (const o of arr) lines.push('  ' + o.t + '    [机器理由:' + o.reason + ']')
}
writeFileSync('D:/AISong/embed_test/humans-errors.txt', lines.join('\n'), 'utf8')
console.log('  写到 D:/AISong/embed_test/humans-errors.txt，共 ' + Object.values(groups).reduce((a, b) => a + b.length, 0) + ' 条错')
