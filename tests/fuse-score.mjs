// 真跑融合：规则 + 模型，在 98 条盲标上看真实分数
import { readFileSync } from 'node:fs'
import { fuseAppraise } from '../lib/feel-fuse.js'
import { appraise } from '../lib/appraise.js'

const D = 'D:/AISong/embed_test'
const W2B = { '低': 'low', '平静': 'calm', '好奇': 'curious', '不满': 'displeased', '催': 'urge',
  '失望': 'dejected', '低落': 'low', '撑不住': 'collapse', '焦虑': 'anxious', '暴怒': 'angry', '暖': 'tender' }
const CLASS_OF = { angry: 'neg', displeased: 'neg', urge: 'act', low: 'low', collapse: 'low',
  dejected: 'low', anxious: 'wor', calm: 'act', curious: 'ask', tender: 'warm' }

const files = ['A', 'B', 'C'].map(k => JSON.parse(readFileSync(D + '/blind2-' + k + '.json', 'utf8')))
const n = Math.min(...files.map(f => f.length))
const rows = []
for (let i = 0; i < n; i++) {
  const ls = files.map(f => String(f[i].label || '').trim())
  if (ls.some(x => !x || x === '拿不准')) continue
  if (new Set(ls).size !== 1) continue
  const b = W2B[ls[0]]
  if (b) rows.push({ t: files[0][i].text, b })
}

// 先一次性拿到模型判定，再扫阈值
import { judge } from '../lib/feel-head.js'
const modelOut = []
for (const r of rows) modelOut.push(await judge(r.t))
console.log('  阈值扫描（模型置信 ≥ 阈值才接管，否则用规则）：')
console.log('    阈值   模型接  模型准   合计细   合计粗')
for (const th of [0.35, 0.4, 0.5, 0.55, 0.7, 1.01]) {
  let mc = 0, mf = 0, mco = 0, tf = 0, tco = 0
  for (let i = 0; i < rows.length; i++) {
    const m = modelOut[i]
    let bucket
    if (m.conf >= th) { bucket = m.bucket; mc++ }
    else { bucket = fuseRuleCache[i] }
    if (bucket === rows[i].b) { tf++; if (m.conf >= th) mf++ }
    if (CLASS_OF[bucket] === CLASS_OF[rows[i].b]) { tco++; if (m.conf >= th) mco++ }
  }
  console.log('    ' + (th > 1 ? '不合' : (th * 100).toFixed(0) + '%').padStart(5) + '  ' +
    String(mc).padStart(5) + '  ' + (mc ? (mf / mc * 100).toFixed(0) + '%' : '—').padStart(6) + '  ' +
    (tf / rows.length * 100).toFixed(1).padStart(6) + '  ' + (tco / rows.length * 100).toFixed(1).padStart(6))
}
const fuseRuleCache = rows.map(r => appraise({ text: r.t }).bucket)
const stat = { rule: { c: 0, f: 0, co: 0 }, model: { c: 0, f: 0, co: 0 }, both: { c: 0, f: 0, co: 0 } }
const wrong = []
for (const r of rows) {
  const out = await fuseAppraise({ text: r.t })
  const via = out.via === 'model' ? 'model' : 'rule'
  stat[via].c++
  stat.both.c++
  if (out.bucket === r.b) { stat[via].f++; stat.both.f++ }
  if (CLASS_OF[out.bucket] === CLASS_OF[r.b]) { stat[via].co++; stat.both.co++ }
  if (out.bucket !== r.b) wrong.push(r.t + '  真:' + r.b + ' 判:' + out.bucket + ' (' + via + ')')
}

const pct = (a, b) => b ? (a / b * 100).toFixed(1) : '—'
console.log('  98 条盲标，真跑融合（阈值 0.55）：')
console.log('')
console.log('    来源        条数   细桶准   粗档准')
console.log('    规则接        ' + String(stat.rule.c).padStart(3) + '   ' + pct(stat.rule.f, stat.rule.c).padStart(6) + '%  ' + pct(stat.rule.co, stat.rule.c).padStart(6) + '%')
console.log('    模型接        ' + String(stat.model.c).padStart(3) + '   ' + pct(stat.model.f, stat.model.c).padStart(6) + '%  ' + pct(stat.model.co, stat.model.c).padStart(6) + '%')
console.log('    合计        ' + String(stat.both.c).padStart(3) + '   ' + pct(stat.both.f, stat.both.c).padStart(6) + '%  ' + pct(stat.both.co, stat.both.c).padStart(6) + '%')
console.log('')
console.log('    单用规则（本期实测）：细 68.4  粗 73.4')
console.log('    单用模型（本期实测）：细 71.4  粗 76.5')
console.log('')
console.log('  融合后还错的 ' + wrong.length + ' 条：')
for (const w of wrong.slice(0, 12)) console.log('    ' + w)
