// 真实发言回归：60 句金标 + 971 句分布健康度
import { readFileSync } from 'node:fs'
import { appraise } from '../lib/appraise.js'
import { LABELS } from './real-labels.mjs'

const ACC = {
  irritated: ['angry', 'displeased', 'urge'],
  angry: ['angry', 'displeased'],
  low: ['low', 'collapse', 'dejected'],
  dejected: ['dejected', 'low'],
}
const ok = (b, g) => (ACC[b] || [b]).includes(g)

let hit = 0
const wrong = []
for (const [t, want] of LABELS) {
  const r = appraise({ text: t })
  if (ok(want, r.bucket)) hit++
  else wrong.push({ t, want, got: r.bucket })
}
console.log('  真实金标：' + hit + '/' + LABELS.length + ' = ' + (100 * hit / LABELS.length).toFixed(1) + '%')
for (const w of wrong.slice(0, 10)) console.log('    ' + w.want.padEnd(10) + '→ ' + w.got.padEnd(10) + w.t.slice(0, 26))

const rows = readFileSync(new URL('./real-users.jsonl', import.meta.url), 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l))
const cnt = {}
for (const r of rows) { const a = appraise({ text: r.t }); cnt[a.bucket] = (cnt[a.bucket] || 0) + 1 }
const n = rows.length
const dist = Object.entries(cnt).sort((a, b) => b[1] - a[1])
console.log('  971 句分布：' + dist.map(([k, v]) => k + ' ' + (100 * v / n).toFixed(0) + '%').join('  '))
