// 把扩样本并进训练集：tests/train-set.jsonl
import { readFileSync, writeFileSync, existsSync } from 'node:fs'

const W = { 平静: 'calm', 好奇: 'curious', 不满: 'displeased', 催: 'urge', 失望: 'dejected', 低落: 'low', 撑不住: 'collapse', 焦虑: 'anxious', 暴怒: 'angry', 暖: 'tender' }
const out = []
const seen = new Set()
const push = (t, b, src) => {
  const s = String(t);
  if (/<\/|compacted|summary>|`/.test(s)) return
  const k = s.replace(/\s+/g, '')
  if (!k || seen.has(k)) return
  seen.add(k)
  out.push({ t: String(t), b, src })
}

// 外人 296
for (const l of readFileSync('tests/emotion-humans.jsonl', 'utf8').split(/\r?\n/).filter(Boolean)) {
  const o = JSON.parse(l)
  if (o.b) push(o.t, o.b, 'humans296')
}
// 同批硬金标 83
try {
  for (const l of readFileSync('C:/Users/Administrator/Desktop/识海发版/同批/hard-gold.jsonl', 'utf8').split(/\r?\n/).filter(Boolean)) {
    const o = JSON.parse(l)
    if (o.b) push(o.t, o.b, 'same83')
  }
} catch {}
// 扩样本 300
let more = 0
for (const k of ['A', 'B', 'C']) {
  const p = 'C:/Users/Administrator/Desktop/识海发版/扩样本/结果-扩样本-' + k + '.json'
  if (!existsSync(p)) { console.log('  缺 ' + p); continue }
  for (const r of JSON.parse(readFileSync(p, 'utf8'))) {
    const b = W[String(r.label || '').trim()]
    if (!b) continue
    const before = out.length
    push(r.text, b, 'more' + k)
    if (out.length > before) more++
  }
}
writeFileSync('tests/train-set.jsonl', out.map((o) => JSON.stringify(o)).join('\n') + '\n', 'utf8')
const dist = {}
for (const o of out) dist[o.b] = (dist[o.b] || 0) + 1
console.log('  训练集 ' + out.length + ' 条（扩样本新增 ' + more + ' 条）')
console.log('  桶分布：' + Object.entries(dist).sort((a, b) => b[1] - a[1]).map(([k, v]) => k + ' ' + v).join('  '))
