// 生成「同一批 100 句」，给三个人各标一遍，这样才算得出一致率
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'

const rows = readFileSync('tests/real-users.jsonl', 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l))
const usedLabels = readFileSync('tests/real-labels.mjs', 'utf8')
const used = new Set([...usedLabels.matchAll(/\['((?:[^'\\]|\\.)*)'/g)].map((m) => m[1]))
// 也已标过的外人金标，别重复
try {
  for (const l of readFileSync('tests/emotion-humans.jsonl', 'utf8').split(/\r?\n/).filter(Boolean)) used.add(JSON.parse(l).t)
} catch {}

const clean = (s) => String(s).replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim()
const pool = [...new Set(rows.map((o) => clean(o.t)))]
  .filter((t) => t.length >= 4 && t.length <= 45 && !used.has(t))
  .sort((a, b) => a.length - b.length)

const step = Math.max(1, Math.floor(pool.length / 100))
const pick = []
for (let i = 0; i < 100 && i * step < pool.length; i++) pick.push(pool[i * step])

const dir = 'C:/Users/Administrator/Desktop/识海发版/同批'
mkdirSync(dir, { recursive: true })
const esc = (s) => '"' + String(s).replace(/"/g, '""') + '"'
const lines = ['序号,原话,你的判断']
pick.forEach((t, i) => lines.push([i + 1, esc(t), ''].join(',')))
for (const k of ['A', 'B', 'C']) {
  writeFileSync(dir + '/同批-' + k + '.csv', '\uFEFF' + lines.join('\r\n') + '\r\n', 'utf8')
}

// 自检
const out = readFileSync(dir + '/同批-A.csv', 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim())
let bad = 0
for (const l of out.slice(1)) if (!/^\d+,"((?:[^"]|"")*)",$/.test(l)) bad++
console.log('  同一批 ' + pick.length + ' 句，写三份到 ' + dir)
console.log('  坏行：' + bad)
