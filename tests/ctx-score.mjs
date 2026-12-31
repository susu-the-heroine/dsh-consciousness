// 带上一句一起判：看能不能救真话盲标
import { readFileSync } from 'node:fs'
import { embedLocal } from '../lib/embed-onnx.js'
import { judgeVec } from '../lib/feel-head.js'

const D = 'D:/AISong/embed_test'
const W2B = { '低': 'low', '平静': 'calm', '好奇': 'curious', '不满': 'displeased', '催': 'urge',
  '失望': 'dejected', '低落': 'low', '撑不住': 'collapse', '焦虑': 'anxious', '暴怒': 'angry', '暖': 'tender' }
const CLASS_OF = { angry: 'neg', displeased: 'neg', urge: 'act', low: 'low', collapse: 'low',
  dejected: 'low', anxious: 'wor', calm: 'act', curious: 'ask', tender: 'warm' }

const ctx = {}
for (const l of readFileSync(D + '/blind3-ctx.jsonl', 'utf8').split(/\r?\n/)) {
  if (!l.trim()) continue
  const o = JSON.parse(l)
  ctx[o.text.trim()] = o.ctx || ''
}
const files = ['A', 'B', 'C'].map(k => JSON.parse(readFileSync(D + '/blind3-' + k + '.json', 'utf8').replace(/^\uFEFF/, '')))
const n = Math.min(...files.map(f => f.length))
const rows = []
for (let i = 0; i < n; i++) {
  const ls = files.map(f => String(f[i].label || '').trim())
  if (ls.some(x => !x || x === '拿不准')) continue
  if (new Set(ls).size !== 1) continue
  const b = W2B[ls[0]]
  if (b) rows.push({ t: files[0][i].text.trim(), b })
}

const modes = ['单句', '上一句+本句', '只上一句']
for (const mode of modes) {
  let f = 0, co = 0, has = 0
  for (const r of rows) {
    const c = ctx[r.t] || ''
    const s = mode === '单句' ? r.t : (mode === '只上一句' ? c : (c ? c + ' ｜ ' + r.t : r.t))
    if (!s) continue
    has++
    const v = await embedLocal(s)
    const out = judgeVec(v)
    if (out.bucket === r.b) f++
    if (CLASS_OF[out.bucket] === CLASS_OF[r.b]) co++
  }
  console.log('  ' + mode.padEnd(10) + ' 用上 ' + String(has).padStart(3) + ' 条：细 ' +
    (f / rows.length * 100).toFixed(1) + '%  粗 ' + (co / rows.length * 100).toFixed(1) + '%')
}
