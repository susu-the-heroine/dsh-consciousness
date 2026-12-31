// 把三个子智能体填的三份 JSON 合成一份「外人金标」：tests/emotion-humans.jsonl
// 每条：{t: 原话, b: 桶, who: A/B/C, raw: 他填的词}
import { readFileSync, writeFileSync } from 'node:fs'

const DIR = 'C:/Users/Administrator/Desktop/识海发版/盲标-派发/'
const WORD_TO_BUCKET = {
  平静: 'calm', 好奇: 'curious', 不满: 'displeased', 催: 'urge', 失望: 'dejected',
  低落: 'low', 撑不住: 'collapse', 焦虑: 'anxious', 暴怒: 'angry', 暖: 'tender',
}

const out = []
const stat = { skipped: 0, unsure: 0 }
for (const k of ['A', 'B', 'C']) {
  const rows = JSON.parse(readFileSync(DIR + '结果-' + k + '.json', 'utf8'))
  for (const r of rows) {
    const raw = String(r.label || '').trim()
    const b = WORD_TO_BUCKET[raw]
    if (!b) {
      if (raw === '拿不准') stat.unsure++
      else stat.skipped++
      continue
    }
    const t = String(r.text || '').replace(/\s+/g, ' ').trim()
    if (!t) { stat.skipped++; continue }
    out.push({ t, b, who: k, raw })
  }
}

// 去重（同句被两人标过就各留一条，用 who 区分）
const body = out.map((o) => JSON.stringify(o)).join('\n') + '\n'
writeFileSync('tests/emotion-humans.jsonl', body, 'utf8')

const dist = {}
for (const o of out) dist[o.b] = (dist[o.b] || 0) + 1
console.log('  写出 tests/emotion-humans.jsonl：' + out.length + ' 条')
console.log('  拿不准 ' + stat.unsure + ' 条，跳过 ' + stat.skipped + ' 条')
console.log('  桶分布：' + Object.entries(dist).sort((a, b) => b[1] - a[1]).map(([k, v]) => k + ' ' + v).join('  '))
