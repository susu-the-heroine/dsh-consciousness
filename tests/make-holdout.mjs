// 生成「留出验证集」：100 句，和之前所有标过的句子都不重复。
// 这一批我不看内容、不据此调规则，只等三个人标完跑一次，用来检验真实水平。
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'

const rows = readFileSync('tests/real-users.jsonl', 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l))
const used = new Set()
// 我自标的 300 句
for (const m of readFileSync('tests/real-labels.mjs', 'utf8').matchAll(/\['((?:[^'\\]|\\.)*)'/g)) used.add(m[1])
// 外人 296 条
try { for (const l of readFileSync('tests/emotion-humans.jsonl', 'utf8').split(/\r?\n/).filter(Boolean)) used.add(JSON.parse(l).t) } catch {}
// 同批 100 句 + 硬金标
for (const f of ['盲标-派发/结果-A.json', '盲标-派发/结果-B.json', '盲标-派发/结果-C.json', '同批/结果-同批-A.json', '同批/结果-同批-B.json', '同批/结果-同批-C.json']) {
  try {
    const p = 'C:/Users/Administrator/Desktop/识海发版/' + f
    for (const r of JSON.parse(readFileSync(p, 'utf8'))) used.add(String(r.text))
  } catch {}
}

const clean = (s) => String(s).replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim()
const pool = [...new Set(rows.map((o) => clean(o.t)))]
  .filter((t) => t.length >= 4 && t.length <= 45 && !used.has(t))
  .sort((a, b) => a.length - b.length)

const step = Math.max(1, Math.floor(pool.length / 100))
const pick = []
for (let i = 0; i < 100 && i * step < pool.length; i++) pick.push(pool[i * step])

const dir = 'C:/Users/Administrator/Desktop/识海发版/留出'
mkdirSync(dir, { recursive: true })
const esc = (s) => '"' + String(s).replace(/"/g, '""') + '"'
const lines = ['序号,原话,你的判断']
pick.forEach((t, i) => lines.push([i + 1, esc(t), ''].join(',')))
for (const k of ['A', 'B', 'C']) writeFileSync(dir + '/留出-' + k + '.csv', '\uFEFF' + lines.join('\r\n') + '\r\n', 'utf8')

// 只报数量，不打印内容（我不看这批句子）
console.log('  留出集：' + pick.length + ' 句，候选池 ' + pool.length + ' 句')
console.log('  写到 ' + dir + '（留出-A/B/C.csv）')
console.log('  这一批我不看内容、不据此调规则，等三人标完跑一次定分数。')
