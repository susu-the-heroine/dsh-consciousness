// 扩样本：再抽 300 句（三人各 100，句子互不重复），给训练用
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'

const rows = readFileSync('tests/real-users.jsonl', 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l))
const used = new Set()
for (const m of readFileSync('tests/real-labels.mjs', 'utf8').matchAll(/\['((?:[^'\\]|\\.)*)'/g)) used.add(m[1])
try { for (const l of readFileSync('tests/emotion-humans.jsonl', 'utf8').split(/\r?\n/).filter(Boolean)) used.add(JSON.parse(l).t) } catch {}
for (const dir of ['盲标-派发', '同批', '留出']) {
  for (const k of ['A', 'B', 'C']) {
    for (const pre of ['结果-', '结果-同批-', '结果-留出-']) {
      try {
        const p = 'C:/Users/Administrator/Desktop/识海发版/' + dir + '/' + pre + k + '.json'
        for (const r of JSON.parse(readFileSync(p, 'utf8'))) used.add(String(r.text))
      } catch {}
    }
  }
}

const clean = (s) => String(s).replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim()
const pool = [...new Set(rows.map((o) => clean(o.t)))]
  .filter((t) => t.length >= 4 && t.length <= 45 && !used.has(t))
  .sort((a, b) => a.length - b.length)
console.log('  还没标过的候选：' + pool.length + ' 句')

const dir = 'C:/Users/Administrator/Desktop/识海发版/扩样本'
mkdirSync(dir, { recursive: true })
const esc = (s) => '"' + String(s).replace(/"/g, '""') + '"'
const step = Math.max(1, Math.floor(pool.length / 300))
const picked = []
for (let i = 0; i < 300 && i * step < pool.length; i++) picked.push(pool[i * step])

let made = 0
for (let g = 0; g < 3; g++) {
  const k = ['A', 'B', 'C'][g]
  const part = picked.slice(g * 100, g * 100 + 100)
  if (!part.length) continue
  const lines = ['序号,原话,你的判断']
  part.forEach((t, i) => lines.push([i + 1, esc(t), ''].join(',')))
  writeFileSync(dir + '/扩样本-' + k + '.csv', '\uFEFF' + lines.join('\r\n') + '\r\n', 'utf8')
  made += part.length
}
console.log('  生成 ' + made + ' 句（三份各一份，句子互不重复）→ ' + dir)
