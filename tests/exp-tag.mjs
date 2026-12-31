// 实验：给祈使句打一个前置标记，看能不能把「下任务」和「催」分开
import { readFileSync, writeFileSync } from 'node:fs'
import { embedLocal } from '../lib/embed-onnx.js'

const D = 'D:/AISong/embed_test'
const BUCKETS = ['calm','curious','displeased','urge','anxious','angry','tender','dejected','low','collapse']
const W2B = { '低': 'low', '平静': 'calm', '好奇': 'curious', '不满': 'displeased', '催': 'urge',
  '失望': 'dejected', '低落': 'low', '撑不住': 'collapse', '焦虑': 'anxious', '暴怒': 'angry', '暖': 'tender' }

// 祈使句特征：动作词开头 / 含"给我、帮我、把"
const IMP = /^(给我|帮我|把|出一个|出一份|做个|做一个|写个|写一份|改成|加上|删掉|打开|运行|跑一下|看一下|看下|统计|导出|生成|保存|重做|再做|弄成|换成|来一个|来份|整一个)/
function tag(t) { return IMP.test(t.trim()) ? '指令：' + t : t }

const seen = new Set()
const train = []
function add(t, b) { const k = String(t).trim(); if (!k || seen.has(k) || !BUCKETS.includes(b)) return; seen.add(k); train.push({ t: k, b }) }
for (const line of readFileSync('tests/train-set.jsonl', 'utf8').split(/\r?\n/)) { if (!line.trim()) continue; const o = JSON.parse(line); add(o.t, o.b) }
for (const line of readFileSync(D + '/real-agreed2.jsonl', 'utf8').split(/\r?\n/)) { if (!line.trim()) continue; const o = JSON.parse(line); add(o.t, o.b) }
for (const g of ['A', 'B', 'C']) { try { for (const o of JSON.parse(readFileSync(D + '/gen-' + g + '.json', 'utf8'))) add(o.t, o.b) } catch {} }
try { for (const o of JSON.parse(readFileSync(D + '/gen-hard.json', 'utf8'))) add(o.t, o.b) } catch {}
try { for (const line of readFileSync(D + '/gen-task.jsonl', 'utf8').split(/\r?\n/)) { if (!line.trim()) continue; const o = JSON.parse(line); add(o.t, o.b) } } catch (e) {}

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
let hit = 0
for (const r of [...h2, ...h3]) if (IMP.test(r.t)) hit++
console.log('  训练 ' + train.length + '，考卷 ' + h2.length + '/' + h3.length + '，其中祈使句 ' + hit + ' 条')

const all = [...train.map(x => x.t), ...h2.map(x => x.t), ...h3.map(x => x.t)]
const vecs = []
for (let i = 0; i < all.length; i++) {
  vecs.push(await embedLocal(tag(all[i])))
  if ((i + 1) % 500 === 0) console.log('    ' + (i + 1) + '/' + all.length)
}
writeFileSync(D + '/tag-vec.json', JSON.stringify({
  dim: vecs[0].length,
  train: { x: train.map((_, i) => vecs[i]), y: train.map(x => x.b) },
  h2: { x: h2.map((_, i) => vecs[train.length + i]), y: h2.map(x => x.b) },
  h3: { x: h3.map((_, i) => vecs[train.length + h2.length + i]), y: h3.map(x => x.b) },
}))
console.log('  写到 tag-vec.json')
