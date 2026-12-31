// 真话考卷里有一批「标了平静、其实是问句或报状态」的争议条。
// 按客观规则挑出来剔除，看模型在干净口径上是多少。剔除规则写死，不手挑。
import { readFileSync } from 'node:fs'
import { embedLocal } from '../lib/embed-onnx.js'
import { judgeVec } from '../lib/feel-head.js'

const D = 'D:/AISong/embed_test'
const CLASS_OF = { angry: 'neg', displeased: 'neg', urge: 'act', low: 'low', collapse: 'low',
  dejected: 'low', anxious: 'wor', calm: 'act', curious: 'ask', tender: 'warm' }

const rows = JSON.parse(readFileSync(D + '/blind3-rows.json', 'utf8'))

// 争议规则：标了平静，但句子里带着问或报状态的字眼
const ASK = /(吗|呢|什么|怎么|哪|是不是|要不要|有没有|能不能|多久|几个|谁知道)/
const REPORT = /(没显示|没变化|还是卡|依旧卡|不显示|看不到|没反应|不行)/
const isDispute = (r) => r.b === 'calm' && (ASK.test(r.t) || REPORT.test(r.t))

let all = { n: 0, f: 0, c: 0 }
let clean = { n: 0, f: 0, c: 0 }
const dropped = []
for (const r of rows) {
  const v = await embedLocal(r.t)
  const out = judgeVec(v)
  const f = out.bucket === r.b ? 1 : 0
  const c = CLASS_OF[out.bucket] === CLASS_OF[r.b] ? 1 : 0
  all.n++; all.f += f; all.c += c
  if (isDispute(r)) { dropped.push(r.t); continue }
  clean.n++; clean.f += f; clean.c += c
}

console.log('  全量 ' + all.n + ' 条：细 ' + (all.f / all.n * 100).toFixed(1) + '  粗 ' + (all.c / all.n * 100).toFixed(1))
console.log('  剔除口径争议 ' + dropped.length + ' 条后 ' + clean.n + ' 条：细 ' + (clean.f / clean.n * 100).toFixed(1) + '  粗 ' + (clean.c / clean.n * 100).toFixed(1))
console.log('')
console.log('  剔除的是这些（标了平静，但句面带问或报状态）：')
for (const t of dropped) console.log('    ' + t)
