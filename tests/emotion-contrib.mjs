// 四路贡献度：每一路投了多少票、其中多少票成了最终决定、多少票是对的
import { readFileSync } from 'node:fs'
import { appraise } from '../lib/appraise.js'
import { LABELS } from './real-labels.mjs'

const ACC = {
  irritated: ['angry', 'displeased', 'urge'],
  low: ['low', 'collapse', 'dejected'],
  dejected: ['dejected', 'low'],
}
const ok = (b, g) => (ACC[b] || [b]).includes(g)

const realSet = LABELS.map(([t, b]) => ({ t, b }))
const selfSet = readFileSync(new URL('./emotion-corpus.jsonl', import.meta.url), 'utf8')
  .split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l)).map((r) => ({ t: r.t, b: r.b }))

function report(name, rows) {
  const stat = { L: { vote: 0, win: 0, right: 0 }, S: { vote: 0, win: 0, right: 0 }, F: { vote: 0, win: 0, right: 0 }, B: { vote: 0, win: 0, right: 0 } }
  for (const r of rows) {
    const a = appraise({ text: r.t })
    for (const v of a.votes || []) {
      const s = stat[v.src]
      if (!s) continue
      s.vote++
      if (v.b === a.bucket) { s.win++; if (ok(r.b, v.b)) s.right++ }
    }
  }
  console.log('  ' + name + '（' + rows.length + ' 句）')
  for (const k of ['L', 'S', 'F', 'B']) {
    const s = stat[k]
    if (!s.vote) { console.log('    ' + k + '  没投票'); continue }
    console.log('    ' + k + '  投票 ' + String(s.vote).padStart(3) + '  成为结论 ' + String(s.win).padStart(3) + '  其中判对 ' + String(s.right).padStart(3) + '  命中率 ' + (100 * s.right / Math.max(1, s.win)).toFixed(0) + '%')
  }
}

report('真实金标', realSet)
report('自写题库', selfSet)
