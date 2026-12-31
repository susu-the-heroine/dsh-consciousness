// 通用：把金标里机器判错的按「应该→实际」分组写到一个 txt，方便逐条看
// 用法：node tests/gold-errors.mjs <gold.jsonl> <输出txt>
import { readFileSync, writeFileSync } from 'node:fs'
import { appraise } from '../lib/appraise.js'

const file = process.argv[2]
const outFile = process.argv[3] || 'D:/AISong/embed_test/gold-errors.txt'
if (!file) { console.log('  用法：node tests/gold-errors.mjs <jsonl> [输出]'); process.exit(0) }

const rows = readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l))
const groups = {}
for (const r of rows) {
  const a = appraise({ text: r.t })
  if (a.bucket === r.b) continue
  const k = r.b + ' → ' + a.bucket
  ;(groups[k] = groups[k] || []).push('  ' + r.t + '    [' + (a.reasons || []).join('/') + ']')
}
const lines = []
for (const [k, arr] of Object.entries(groups).sort((x, y) => y[1].length - x[1].length)) {
  lines.push('')
  lines.push('=== ' + k + '  ' + arr.length + ' 条 ===')
  lines.push(...arr)
}
writeFileSync(outFile, lines.join('\n'), 'utf8')
console.log('  错 ' + Object.values(groups).reduce((a, b) => a + b.length, 0) + ' 条，分组 ' + Object.keys(groups).length + ' 类 → ' + outFile)
