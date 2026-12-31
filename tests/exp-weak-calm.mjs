// 实验：拿规则给 4000 多条真话打标，当弱监督训练料，看能不能把真话盲标拉过线
import { readFileSync, writeFileSync } from 'node:fs'
import { embedLocal } from '../lib/embed-onnx.js'
import { appraise } from '../lib/appraise.js'

const D = 'D:/AISong/embed_test'
const BUCKETS = ['calm','curious','displeased','urge','anxious','angry','tender','dejected','low','collapse']
const W2B = { '低': 'low', '平静': 'calm', '好奇': 'curious', '不满': 'displeased', '催': 'urge',
  '失望': 'dejected', '低落': 'low', '撑不住': 'collapse', '焦虑': 'anxious', '暴怒': 'angry', '暖': 'tender' }
const MAP = { calm: 'calm', curious: 'curious', displeased: 'displeased', urge: 'urge', anxious: 'anxious',
  angry: 'angry', tender: 'tender', dejected: 'dejected', low: 'low', collapse: 'collapse', happy: 'tender', declared: 'calm' }

const seen = new Set()
const train = []
function add(t, b) { const k = String(t).trim(); if (!k || seen.has(k) || !BUCKETS.includes(b)) return; seen.add(k); train.push({ t: k, b }) }
for (const line of readFileSync('tests/train-set.jsonl', 'utf8').split(/\r?\n/)) { if (!line.trim()) continue; const o = JSON.parse(line); add(o.t, o.b) }
for (const line of readFileSync(D + '/real-agreed2.jsonl', 'utf8').split(/\r?\n/)) { if (!line.trim()) continue; const o = JSON.parse(line); add(o.t, o.b) }
for (const g of ['A', 'B', 'C']) { try { for (const o of JSON.parse(readFileSync(D + '/gen-' + g + '.json', 'utf8'))) add(o.t, o.b) } catch {} }
try { for (const o of JSON.parse(readFileSync(D + '/gen-hard.json', 'utf8'))) add(o.t, o.b) } catch {}
try { for (const line of readFileSync(D + '/gen-task.jsonl', 'utf8').split(/\r?\n/)) { if (!line.trim()) continue; const o = JSON.parse(line); add(o.t, o.b) } } catch (e) {}
const base = train.length

// 盲标用过的句子不能进训练
const blindUsed = new Set()
for (const l of readFileSync(D + '/blind3.jsonl', 'utf8').split(/\r?\n/)) {
  if (!l.trim()) continue
  blindUsed.add(JSON.parse(l).text.trim())
}

let added = 0
for (const line of readFileSync(D + '/sessions-user.jsonl', 'utf8').split(/\r?\n/)) {
  if (!line.trim()) continue
  const o = JSON.parse(line)
  const t = String(o.t).trim()
  if (!t || blindUsed.has(t) || seen.has(t)) continue
  if (t.length < 3 || t.length > 26) continue
  const r = appraise({ text: t })
  const b = MAP[r.bucket]
  if (b !== 'calm') continue
  add(t, b)
  added++
}
console.log('  原有 ' + base + ' 条，规则弱标只补平静 +' + added + ' 条 = ' + train.length)

function holdFrom(prefix) {
  const files = ['A', 'B', 'C'].map(k => JSON.parse(readFileSync(D + '/' + prefix + '-' + k + '.json', 'utf8').replace(/^\uFEFF/, '')))
  const n = Math.min(...files.map(f => f.length))
  const rows = []
  for (let i = 0; i < n; i++) {
    const ls = files.map(f => String(f[i].label || '').trim())
    if (ls.some(x => !x || x === '拿不准')) continue
    if (new Set(ls).size !== 1) continue
    const b = W2B[ls[0]]
    if (b) rows.push({ t: (files[0][i].text || '').trim(), b })
  }
  return rows
}
const h2 = holdFrom('blind2'), h3 = holdFrom('blind3')

const all = [...train.map(x => x.t), ...h2.map(x => x.t), ...h3.map(x => x.t)]
const vecs = []
for (let i = 0; i < all.length; i++) {
  vecs.push(await embedLocal(all[i]))
  if ((i + 1) % 1000 === 0) console.log('    ' + (i + 1) + '/' + all.length)
}
writeFileSync(D + '/weak-vec.json', JSON.stringify({
  dim: vecs[0].length,
  train: { x: train.map((_, i) => vecs[i]), y: train.map(x => x.b) },
  h2: { x: h2.map((_, i) => vecs[train.length + i]), y: h2.map(x => x.b) },
  h3: { x: h3.map((_, i) => vecs[train.length + h2.length + i]), y: h3.map(x => x.b) },
}))
console.log('  写到 weak-vec.json')
