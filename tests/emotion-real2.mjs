// 真实发言回归（双层）：粗档算及格线，细桶算加成
import { appraise } from '../lib/appraise.js'
import { LABELS } from './real-labels.mjs'

const ACC = {
  irritated: ['angry', 'displeased', 'urge'],
  low: ['low', 'collapse', 'dejected'],
  dejected: ['dejected', 'low'],
}
const okFine = (b, g) => b === g || (ACC[b] || []).includes(g)
const CLASS_OF = {
  angry: 'neg', displeased: 'neg', urge: 'act', low: 'low', collapse: 'low', dejected: 'low',
  anxious: 'wor', calm: 'act', curious: 'ask', tender: 'warm', happy: 'warm', declared: 'self',
}

let fine = 0
let coarse = 0
const conf = {}
for (const [t, b] of LABELS) {
  const a = appraise({ text: t })
  if (okFine(b, a.bucket)) fine++
  const wantC = CLASS_OF[b] || 'act'
  const gotC = a.klass || CLASS_OF[a.bucket] || 'act'
  if (wantC === gotC) coarse++
  else {
    const k = b + '→' + a.bucket
    conf[k] = (conf[k] || 0) + 1
  }
}
const n = LABELS.length
console.log('  真实金标 ' + n + ' 句')
console.log('  粗档（及格线）：' + coarse + '/' + n + ' = ' + (100 * coarse / n).toFixed(1) + '%')
console.log('  细桶（加成）：  ' + fine + '/' + n + ' = ' + (100 * fine / n).toFixed(1) + '%')
console.log('  粗档还错的混淆（前 8）：')
Object.entries(conf).sort((a, b) => b[1] - a[1]).slice(0, 8).forEach(([k, v]) => console.log('    ' + k + '  ' + v))
