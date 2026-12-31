// 一条命令跑完全部情绪回归：改了代码就跑这个，跌 2 个点就回滚
import { readFileSync } from 'node:fs'
import { appraise } from '../lib/appraise.js'
import { auditWords } from '../lib/moodword.js'
import { auditStyle } from '../lib/voicestyle.js'
import { applyState } from '../lib/emostate.js'
import { applyDrawnRaw } from '../lib/drawn.js'
import { LABELS } from './real-labels.mjs'

const ACC = { irritated: ['angry', 'displeased', 'urge'], low: ['low', 'collapse', 'dejected'], dejected: ['dejected', 'low'] }
const okFine = (b, g) => b === g || (ACC[b] || []).includes(g)
const CLASS_OF = { angry: 'neg', displeased: 'neg', urge: 'act', low: 'low', collapse: 'low', dejected: 'low', anxious: 'wor', calm: 'act', curious: 'ask', tender: 'warm', happy: 'warm', declared: 'self' }

// 基线：低于这两个数就算回滚线
// 2026-11-23 基线：最新一版（158 句真实金标；118 句时是 0.78/0.737，158 句初测 0.741/0.646）
const BASE = { realCoarse: 0.853, realFine: 0.737, self: 0.80, multi: 0.956 }

function pct(x) { return (100 * x).toFixed(1) + '%' }

const rows = []
function add(name, value, base) {
  const flag = base == null ? '' : (value + 1e-9 >= base - 0.02 ? '过' : '跌')
  rows.push([name, pct(value), base == null ? '—' : pct(base), flag])
}

// 1 真实金标
let cf = 0, cc = 0
for (const [t, b] of LABELS) {
  const a = appraise({ text: t })
  if (okFine(b, a.bucket)) cf++
  if ((CLASS_OF[b] || 'act') === (a.klass || CLASS_OF[a.bucket])) cc++
}
add('真实·粗档', cc / LABELS.length, BASE.realCoarse)
add('真实·细桶', cf / LABELS.length, BASE.realFine)

// 2 自写题库
const self = readFileSync(new URL('./emotion-corpus.jsonl', import.meta.url), 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l))
let sf = 0
for (const r of self) if (okFine(r.b, appraise({ text: r.t }).bucket)) sf++
add('自写题库', sf / self.length, BASE.self)

// 3 多轮
const multi = readFileSync(new URL('./emotion-multiturn.jsonl', import.meta.url), 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l))
let mf = 0
for (const r of multi) {
  const turns = r.turns || []
  const last = turns[turns.length - 1] || { text: '' }
  if (okFine(r.b, appraise({ text: last.text, turns: turns.slice(0, -1) }).bucket)) mf++
}
add('多轮用例', mf / multi.length, BASE.multi)

// 4 词表与档位（硬条件，不是分数）
const w = auditWords()
rows.push(['情绪词不合格', String(w.bad.length), '0', w.bad.length === 0 ? '过' : '跌'])
const st = auditStyle()
rows.push(['三态字数差', Math.round(st.lengthGap * 100) + '%', '≥20%', st.pass ? '过' : '跌'])

// 5 状态闸门（低置信不许动八维）
const heart = { dims: { calm: 0.4, unreconciled: 0.2 }, dimsAt: Date.now() }
const lo = applyState(heart, { bucket: 'angry', intensity: 1, confidence: 0.5 })
const hi = applyState(heart, { bucket: 'angry', intensity: 1, confidence: 0.9 })
rows.push(['低置信不动', lo.changed ? '动了' : '没动', '没动', lo.changed ? '跌' : '过'])
rows.push(['高置信能动', hi.changed ? '动了' : '没动', '动了', hi.changed ? '过' : '跌'])

// 6 检索偏好
const scored = [{ id: 5, score: 0.9 }, { id: 71, score: 0.86, open_flag: true }]
const out = applyDrawnRaw(scored, { beingDrawn: null, dims: { unreconciled: 0.9 } })
rows.push(['不甘能抬分', String(out[1].score.toFixed(2)), '>0.86', out[1].score > 0.86 ? '过' : '跌'])

const wd = [10, 10, 8]
console.log('  项目'.padEnd(16) + '本次'.padStart(8) + '基线'.padStart(8) + '  判')
for (const [n, v, b, f] of rows) console.log('  ' + n.padEnd(16) + String(v).padStart(8) + String(b).padStart(8) + '  ' + f)
const bad = rows.filter((r) => r[3] === '跌').length
console.log('')
console.log(bad ? '  有 ' + bad + ' 项跌了，按规矩回滚' : '  全过')
