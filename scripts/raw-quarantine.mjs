#!/usr/bin/env node
/**
 * 生成 raw 自动消息隔离索引（sidecar，不动 raw、不改 hash 链）。
 *   node scripts/raw-quarantine.mjs --sea main
 *   node scripts/raw-quarantine.mjs --sea main --dry-run
 */
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { seaDir } from '../lib/store-js.js'
import { isAutomatedMessage } from '../lib/autoextract.js'
import { planQuarantine, QUARANTINE_FILE } from '../lib/raw-quarantine.js'

const arg = (name, dft = '') => {
  const i = process.argv.indexOf(name)
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : dft
}
const sea = arg('--sea', 'main')
const dry = process.argv.includes('--dry-run')
const rawDir = join(seaDir(sea), 'raw')
if (!existsSync(rawDir)) { console.error('没有 raw 目录：' + rawDir); process.exit(2) }
const files = []
for (const f of readdirSync(rawDir).filter((x) => /\.jsonl$/.test(x)).sort()) {
  const rows = []
  let ln = 0
  for (const line of readFileSync(join(rawDir, f), 'utf8').split(/\r?\n/)) {
    ln++
    if (!line.trim()) continue
    let j; try { j = JSON.parse(line) } catch { continue }
    const auto = j.who === 'user' && isAutomatedMessage(String(j.text || ''))
    rows.push({ line: ln, who: j.who, text: j.text || '', auto, clean: j.who === 'user' && !auto })
  }
  files.push({ file: f, rows })
}
const index = planQuarantine(files)
index.sea = sea
const out = join(rawDir, QUARANTINE_FILE)
if (!dry) writeFileSync(out, JSON.stringify(index), 'utf8')
console.log(JSON.stringify({
  mode: dry ? 'dry-run' : 'index-written', sea, file: out,
  files: Object.keys(index.files).length,
  totals: index.totals,
  autoShare: index.totals.userRows ? Number((index.totals.autoUserRows / index.totals.userRows).toFixed(4)) : 0,
  note: 'raw 未改，hash 链未动；隔离靠读路径 rawTrustOf + 本索引。',
}, null, 1))
