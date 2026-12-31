#!/usr/bin/env node
/** 证据闭环只读体检：有多少卡真挂到 who=user 原话；raw 里 who=user 有多少是自动消息污染。 */
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { readSea, seaDir } from '../lib/store-js.js'
import { isAutomatedMessage } from '../lib/autoextract.js'
import { rawTrustOf } from '../lib/raw-trust.js'
import { QUARANTINE_FILE } from '../lib/raw-quarantine.js'

const arg = (name, dft = '') => {
  const i = process.argv.indexOf(name)
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : dft
}
const sea = arg('--sea', 'main')
const data = readSea(sea) || {}
const dir = seaDir(sea)
const rawDir = join(dir, 'raw')
const cache = new Map()
function rawAt(file, line) {
  const key = file + '|' + line
  if (cache.has(key)) return cache.get(key)
  let out = null
  try {
    const f = join(rawDir, file)
    if (existsSync(f)) out = JSON.parse(readFileSync(f, 'utf8').split(/\r?\n/)[line - 1])
  } catch {}
  cache.set(key, out)
  return out
}
const hasRef = (p) => !!(p.evidenceRef && p.evidenceRef.file)
  || (Array.isArray(p.evidenceRefs) && p.evidenceRefs.some((x) => x && x.file))
const refOf = (p) => (p.evidenceRef && p.evidenceRef.file ? p.evidenceRef : (p.evidenceRefs || []).find((x) => x && x.file) || null)

const alive = (data.points || []).filter((p) => p && !p.dead && !p.archived)
let withRef = 0, userBacked = 0, otherBacked = 0, missing = 0, noRef = 0
const high = { active: 0, withRef: 0, user: 0, other: 0, none: 0 }
for (const p of alive) {
  const imp = Number(p.imp) >= 0.7
  if (imp) high.active++
  const r = refOf(p)
  if (!r) { noRef++; if (imp) high.none++; continue }
  withRef++
  if (imp) high.withRef++
  const raw = rawAt(r.file, r.line)
  if (!raw) { missing++; continue }
  const t = String(raw.text || '')
  if (rawTrustOf(raw) === 'user') { userBacked++; if (imp) high.user++ }
  else { otherBacked++; if (imp) high.other++ }
}
// raw 的 who=user 污染
let rawUser = 0, rawUserAuto = 0, rawUserClean = 0
for (const f of readdirSync(rawDir).filter((x) => /\.jsonl$/.test(x))) {
  for (const line of readFileSync(join(rawDir, f), 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue
    let j; try { j = JSON.parse(line) } catch { continue }
    if (j.who !== 'user') continue
    rawUser++
    const tr = rawTrustOf(j)
    if (tr === 'auto') rawUserAuto++
    else if (tr === 'user') rawUserClean++
  }
}
// sidecar 索引与现场判定对账（索引只读；不参与判定）
let qIdx = null
try {
  const qf = join(rawDir, QUARANTINE_FILE)
  if (existsSync(qf)) qIdx = JSON.parse(readFileSync(qf, 'utf8'))
} catch {}
console.log(JSON.stringify({
  sea, active: alive.length,
  withEvidenceRef: withRef, userBacked, otherBacked, missing, noRef,
  userBackedCoverage: alive.length ? Number((userBacked / alive.length).toFixed(4)) : 0,
  highImp: high,
  rawUser, rawUserAuto, rawUserClean,
  rawUserAutoRatio: rawUser ? Number((rawUserAuto / rawUser).toFixed(4)) : 0,
  rawUserCleanRatio: rawUser ? Number((rawUserClean / rawUser).toFixed(4)) : 0,
  quarantineIndex: qIdx ? {
    present: true,
    files: Object.keys(qIdx.files || {}).length,
    autoUserRows: qIdx.totals && qIdx.totals.autoUserRows,
    consistentWithScan: !!qIdx.totals && Number(qIdx.totals.autoUserRows) === rawUserAuto,
  } : { present: false },
}, null, 1))
