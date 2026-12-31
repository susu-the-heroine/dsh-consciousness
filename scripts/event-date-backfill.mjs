#!/usr/bin/env node
/** H175（C16d）事件日候选回填（默认干跑；--apply 才写；写前备份、原子替换、幂等）。
 * 用法：node scripts/event-date-backfill.mjs --root <dataRoot> [--sea main] [--apply] [--json] */
import { resolve } from 'node:path'
import { backfillEventDates } from '../lib/event-date-backfill.js'
const argv = process.argv.slice(2)
const arg = (k, d = '') => { const i = argv.indexOf('--' + k); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d }
const root = arg('root'); const sea = arg('sea', 'main'); const apply = argv.includes('--apply'); const json = argv.includes('--json')
if (!root) { console.error('用法：node scripts/event-date-backfill.mjs --root <dataRoot> [--sea main] [--apply] [--json]'); process.exit(2) }
const r = backfillEventDates({ root: resolve(root), sea, dryRun: !apply })
if (json) process.stdout.write(JSON.stringify(r, null, 2) + '\n')
else {
  console.log(`event-date-backfill ${apply ? 'APPLY' : 'DRY-RUN'} root=${r.root} sea=${r.sea} cards=${r.cards} alive=${r.alive} already=${r.already} eligible=${r.eligible} skippedNoDate=${r.skippedNoDate}`)
  console.log('byKind=' + JSON.stringify(r.byKind) + ' drift=' + JSON.stringify(r.drift) + ' written=' + r.written)
  for (const s of r.samples || []) console.log(`  #${s.id} born=${s.bornDay} → ${s.date} [${s.kind} ${s.conf}] raw=${s.raw}`)
  if (r.backup) console.log('backup=' + r.backup)
}
