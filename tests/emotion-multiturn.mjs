// 多轮回归：窗口内 3–5 轮，考的是「单句判不出来」的那类
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { appraise } from '../lib/appraise.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const ACCEPT = {
  irritated: ['angry', 'displeased', 'urge'],
  displeased: ['displeased', 'urge', 'angry'],
  urge: ['urge'],
  low: ['low', 'collapse', 'dejected'],
  dejected: ['dejected', 'low'],
  happy: ['happy'],
  tender: ['tender'],
  anxious: ['anxious'],
  calm: ['calm'],
  curious: ['curious'],
  declared: ['declared'],
}

const rows = readFileSync(join(HERE, 'emotion-multiturn.jsonl'), 'utf8').split(/\r?\n/).filter(Boolean)
let ok = 0
const wrong = []
for (const ln of rows) {
  let r
  try { r = JSON.parse(ln) } catch { continue }
  const turns = r.turns || []
  const last = turns[turns.length - 1] || { text: '' }
  const prev = turns.slice(0, -1)
  const got = appraise({ text: last.text, turns: prev })
  const accept = ACCEPT[r.b] || [r.b]
  if (accept.includes(got.bucket)) ok++
  else wrong.push({ ctx: prev.map((t) => (t.who === 'me' ? '我:' : '他:') + t.text).join(' / '), cur: last.text, want: r.b, got: got.bucket, why: got.reasons })
}
const n = rows.length
console.log('  多轮用例：' + n + ' 组')
console.log('  准确率：' + ok + '/' + n + ' = ' + (100 * ok / n).toFixed(1) + '%')
console.log('  错例：')
wrong.slice(0, 10).forEach((w) => console.log('    「' + w.ctx + '」→「' + w.cur + '」 期望 ' + w.want + ' 判成 ' + w.got + '  ' + (w.why || []).join('/')))
