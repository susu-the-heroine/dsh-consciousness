// 后处理补丁：模型判成催/好奇/不满，但这句明显是下任务（祈使句）→ 改判平静
// 这是规则补丁，不是模型能力；测出来要如实标
import { readFileSync } from 'node:fs'
import { embedLocal } from '../lib/embed-onnx.js'
import { judgeVec } from '../lib/feel-head.js'

const D = 'D:/AISong/embed_test'
const W2B = { '低': 'low', '平静': 'calm', '好奇': 'curious', '不满': 'displeased', '催': 'urge',
  '失望': 'dejected', '低落': 'low', '撑不住': 'collapse', '焦虑': 'anxious', '暴怒': 'angry', '暖': 'tender' }
const CLASS_OF = { angry: 'neg', displeased: 'neg', urge: 'act', low: 'low', collapse: 'low',
  dejected: 'low', anxious: 'wor', calm: 'act', curious: 'ask', tender: 'warm' }

// 下任务的典型开头
const TASK = /^(给我|帮我|把|出一个|出一份|做个|做一个|写个|写一份|改成|加上|删掉|打开|运行|跑一下|看一下|看下|统计|导出|生成|保存|重做|再做|弄成|换成|来一个|来份|整一个|你给我|你帮我)/
// 但带这些词的就不是下任务了
const NOTTASK = /(？|\?|怎么|为什么|什么时候|多久|凭什么|老是|又是|还是|不行|不对|没弄|你他妈|操|烦)/

function patch(text, out) {
  if (out.bucket === 'calm') return out
  if (!TASK.test(text.trim())) return out
  if (NOTTASK.test(text)) return out
  return { ...out, bucket: 'calm', conf: out.conf, patched: true }
}

function load(prefix) {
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

for (const [name, prefix] of [['均匀 98', 'blind2'], ['真话 102', 'blind3']]) {
  const rows = load(prefix)
  let f0 = 0, c0 = 0, f1 = 0, c1 = 0, patched = 0, patchedRight = 0
  for (const r of rows) {
    const v = await embedLocal(r.t)
    const out = judgeVec(v)
    if (out.bucket === r.b) f0++
    if (CLASS_OF[out.bucket] === CLASS_OF[r.b]) c0++
    const p = patch(r.t, out)
    if (p.patched) { patched++; if (p.bucket === r.b) patchedRight++ }
    if (p.bucket === r.b) f1++
    if (CLASS_OF[p.bucket] === CLASS_OF[r.b]) c1++
  }
  console.log('  ' + name + '：补丁前 细 ' + (f0 / rows.length * 100).toFixed(1) + ' 粗 ' + (c0 / rows.length * 100).toFixed(1) +
    '  →  补丁后 细 ' + (f1 / rows.length * 100).toFixed(1) + ' 粗 ' + (c1 / rows.length * 100).toFixed(1) +
    '（改了 ' + patched + ' 条，其中对 ' + patchedRight + ' 条）')
}
