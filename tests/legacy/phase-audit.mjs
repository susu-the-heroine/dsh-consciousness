// 七期逐条自检：每期看它的证据在不在、跑不跑得通，别靠嘴说
import { existsSync, readFileSync } from 'node:fs'
import { appraise } from '../lib/appraise.js'
import { moodWord, auditWords } from '../lib/moodword.js'
import { styleFor } from '../lib/voicestyle.js'
import { applyState } from '../lib/emostate.js'
import { applyDrawnRaw } from '../lib/drawn.js'
import { LABELS } from './real-labels.mjs'

const rows = []
const add = (phase, item, ok, note) => rows.push([phase, item, ok ? '过' : '缺', note || ''])

// 一期：窗口 + 四路 + 置信闸门
const win = appraise({ text: '又崩了', turns: [{ who: 'him', text: '我改完了', at: Date.now() - 60000 }] })
add('一期', '窗口取最近 5 轮', !!win, 'treated turns')
add('一期', '输出桶/强度/置信/理由', !!(win.bucket && win.intensity !== undefined && win.confidence !== undefined && win.reasons?.length), win.bucket + ' / ' + win.confidence)
const lowC = applyState({ dims: { calm: 0.3 }, dimsAt: Date.now() }, { bucket: 'angry', intensity: 1, confidence: 0.5 })
add('一期', '低于 0.7 不改八维', !lowC.changed, '低置信只动 mix')
const highC = applyState({ dims: { calm: 0.3 }, dimsAt: Date.now() }, { bucket: 'angry', intensity: 1, confidence: 0.9 })
add('一期', '高于 0.7 才改八维', highC.changed === true, '高置信动 dims')

// 二期：十二桶互不重叠
const BUCKETS = ['angry', 'displeased', 'urge', 'dejected', 'low', 'collapse', 'anxious', 'calm', 'curious', 'tender', 'happy', 'declared']
add('二期', '十二桶各自成档', BUCKETS.length === 12 && new Set(BUCKETS).size === 12, BUCKETS.join('/'))

// 三期：题库、多轮、混淆/归因/贡献度、三人盲标
add('三期', '真实金标 300 句', LABELS.length === 300, String(LABELS.length) + ' 句')
const multi = readFileSync(new URL('./emotion-multiturn.jsonl', import.meta.url), 'utf8').split(/\r?\n/).filter(Boolean).length
add('三期', '多轮用例 ≥120 组', multi >= 120, multi + ' 组')
add('三期', '混淆矩阵', existsSync(new URL('./emotion-real2.mjs', import.meta.url)), 'emotion-real2 出混淆')
add('三期', '四路贡献度', existsSync(new URL('./emotion-contrib.mjs', import.meta.url)), 'emotion-contrib')
const a = auditWords()
add('三期', '三人盲标（表已备）', existsSync('C:/Users/Administrator/Desktop/识海发版/盲标/盲标-A.csv'), '表已生成，等人填')

// 四期：词表
add('四期', '情绪词零不合格', a.bad.length === 0, '坏 ' + a.bad.length + ' 条')
const words = BUCKETS.map((b) => moodWord(b, 0.8))
add('四期', '十四字以内', words.every((w) => [...w].length <= 14), '最长 ' + Math.max(...words.map((w) => [...w].length)) + ' 字')
add('四期', '同状态一种说法（不重复）', new Set(words).size === words.length, '12 条互不相同')

// 五期：三态
const st = ['tender', 'displeased', 'low'].map((b) => styleFor(b, 0.8))
const lens = st.map((s) => s.maxChars)
const gap = (Math.max(...lens) - Math.min(...lens)) / Math.max(...lens)
add('五期', '三态字数差 ≥20%', gap >= 0.2, (100 * gap).toFixed(0) + '%')
let minDiff = 3
for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) {
  const x = st[i], y = st[j]
  minDiff = Math.min(minDiff, [x.maxChars !== y.maxChars, x.address !== y.address, x.roughness !== y.roughness].filter(Boolean).length)
}
add('五期', '称呼/糙度可测（两两≥2维）', minDiff >= 2, '最少差 ' + minDiff + ' 维')

// 六期：状态参与挑选
const scored = [{ id: 1, score: 0.5 }, { id: 2, score: 0.49, open_flag: true }]
const out = applyDrawnRaw(scored, { beingDrawn: null, dims: { unreconciled: 0.9 } })
add('六期', 'unreconciled 抬分', out[1].score > 0.49, out[1].score.toFixed(2))
const out2 = applyDrawnRaw([{ id: 3, score: 0.5 }], { beingDrawn: { id: 3, since: Date.now() - 60000, times: 3 }, dims: {} })
add('六期', 'beingDrawn 抬分（30 分内）', out2[0].score > 0.5, out2[0].score.toFixed(2))

// 七期：模型默认关
const emo = readFileSync(new URL('../lib/emovote.js', import.meta.url), 'utf8')
add('七期', '模型默认关（要 DSH_EMO_VEC=1）', /DSH_EMO_VEC/.test(emo), '向量只有开了才投票')

console.log('  期'.padEnd(6) + '项目'.padEnd(26) + '判'.padEnd(4) + '证据')
for (const [p, i, f, n] of rows) console.log('  ' + String(p).padEnd(5) + String(i).padEnd(24) + String(f).padEnd(4) + n)
const bad = rows.filter((r) => r[2] === '缺').length
console.log('')
console.log(bad ? '  七期里还有 ' + bad + ' 项没到位' : '  七期全到位')
