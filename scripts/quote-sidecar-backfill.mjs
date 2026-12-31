#!/usr/bin/env node
/**
 * H149（C13a）原文句 sidecar 回填（默认干跑；--apply 才写；写前备份、原子替换、幂等）。
 * 只对给定 data root 的 seas/<sea> 操作；main 写入必须人工点头后再跑（先沙箱副本验）。
 * 用法：node scripts/quote-sidecar-backfill.mjs --root <dataRoot> [--sea main] [--apply] [--json]
 */
import { resolve } from 'node:path'
import { backfillQuotes } from '../lib/quote-sidecar.js'

const argv = process.argv.slice(2)
const arg = (k, d = '') => { const i = argv.indexOf('--' + k); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d }
const root = arg('root'); const sea = arg('sea', 'main'); const apply = argv.includes('--apply'); const json = argv.includes('--json')
if (!root) { console.error('用法：node scripts/quote-sidecar-backfill.mjs --root <dataRoot> [--sea main] [--apply] [--json]'); process.exit(2) }
const r = backfillQuotes({ root: resolve(root), sea, dryRun: !apply })
if (json) process.stdout.write(JSON.stringify(r, null, 2) + '\n')
else {
  console.log(`quote-sidecar ${apply ? 'APPLY' : 'DRY-RUN'} root=${r.root} sea=${r.sea} cards=${r.cards} eligible=${r.eligible} withQuotes=${r.withQuotes} added=${r.added} already=${r.already}`)
  console.log('skipped=' + JSON.stringify(r.skipped))
  for (const s of r.samples || []) console.log(`  #${s.id} ${s.title} ← ${s.rawFile}:${s.rawLine} 「${s.quote}…」`)
  if (r.backup) console.log('backup=' + r.backup)
}
