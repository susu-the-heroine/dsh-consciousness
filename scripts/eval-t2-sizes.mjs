/**
 * 目标是「四档库规模都要报」。之前只量了 3371。这里把 1 万和 5 万也过一遍产品真链路。
 * 指标：top1 / top3 / top5 / top20 / 召回失败率 / 单条延迟。
 */
import { readFileSync, mkdirSync, writeFileSync, appendFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ONLY = process.argv.find((a) => a.startsWith('--size='))?.slice(7) || ''
const ALL = [
  ['3371', 'D:/AISong/embed_test/pub/t2_big.json'],
  ['1500', 'D:/AISong/embed_test/pub/t2_lib1500.json'],
  ['1万', 'D:/AISong/embed_test/pub/t2_lib10000.json'],
  ['5万', 'D:/AISong/embed_test/pub/t2_lib50000.json'],
]
const SETS = ONLY ? ALL.filter((x) => x[0] === ONLY) : ALL

const tmpHome = join(tmpdir(), 't2sizes-fixed-' + (process.env.SIZE_TAG || 'x'))
process.env.USERPROFILE = tmpHome
process.env.HOME = tmpHome

const T = await import('file:///' + join(HERE, '..', 'lib', 'tools.js').replace(/\\/g, '/') + '?v=' + Date.now())
const idsOf = (log) => [...String(log || '').matchAll(/#(\d+)/g)].map((m) => Number(m[1]))

console.log('库规模  查数    top1    top3    top5    top20  没捞到   单条')
for (const [tag, p] of SETS) {
  const D = JSON.parse(readFileSync(p, 'utf8'))
  const { lib, qs } = D
  const sea = 'size' + tag
  const seaDir = join(tmpHome, '.dsh', 'consciousness-seas', sea)
  mkdirSync(seaDir, { recursive: true })
  writeFileSync(join(seaDir, 'data.json'), JSON.stringify({
    points: lib.map((m) => ({
      id: m.id, title: String(m.title || '').slice(0, 60), text: String(m.text || ''),
      born: '2026-01-01', arousal: 5, polarity: 0, layer: 'raw',
      important: false, imp: 0.6, recallCount: 1, entities: [], kind: 'fact',
    })),
    meta: {},
  }), 'utf8')

  // 2026-11-27：这个脚本原来不造向量，所以之前所有「N 万」的数都是没向量的。
  // 补上：先算向量再量。
  try {
    const V = await import('file:///' + join(HERE, '..', 'lib', 'vectors.js').replace(/\\/g, '/') + '?v=' + Date.now())
    const _d = JSON.parse(readFileSync(join(seaDir, 'data.json'), 'utf8'))
    let done = 0
    while (done < _d.points.length) {
      const c = await V.syncVectors(sea, _d, 2000)
      if (!c) break
      done += c
    }
    try { V.clearVectorCache(sea) } catch {}
    console.log(`  （向量 ${done} 条）`)
  } catch {}

  let c1 = 0, c3 = 0, c5 = 0, c20 = 0, miss = 0
  const dumped = []
  let tSum = 0
  for (const r of qs) {
    const t0 = performance.now()
    let log = ''
    try {
      const out = await T.searchTool.execute({ sea, query: r.q, limit: 20, review: false })
      log = out && out.log ? out.log : ''
    } catch {}
    tSum += performance.now() - t0
    const got = idsOf(log)
    try { if (process.env.DUMP_QIDS) dumped.push({ q: r.q, pos: r.pos, got }) } catch {}
    if (got[0] !== undefined && r.pos.includes(got[0])) c1++
    if (got.slice(0, 3).some((id) => r.pos.includes(id))) c3++
    if (got.slice(0, 5).some((id) => r.pos.includes(id))) c5++
    if (got.some((id) => r.pos.includes(id))) c20++
    else miss++
  }
  const n = qs.length
  const f = (x) => (x / n * 100).toFixed(1).padStart(5) + '%'
  try { if (process.env.DUMP_QIDS) writeFileSync(process.env.DUMP_QIDS, JSON.stringify(dumped)) } catch {}
  const line = tag.padEnd(7) + ' ' + String(n).padStart(4) + ' ' + f(c1) + ' ' + f(c3) + ' ' + f(c5) + ' ' + f(c20) + ' 漏' + String(miss).padStart(3) + ' ' + (tSum / n).toFixed(0) + 'ms'
  console.log(line)
  try { appendFileSync('experiments/relay-lab/t2-size-results.txt', line + '\n') } catch {}
}
console.log('')
console.log('对照：bge 3371 是 88.5 / 97.0；1万 是 83.5 / 93.5；5万 是 69.0 / 89.0')
