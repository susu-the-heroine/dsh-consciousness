#!/usr/bin/env node
/** C18c · 修复账只读审计：live main 里旧→新链分 错记/改口/失信/未分类，open/verified，两说未决。只读，不改库。 */
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
const { deriveRepairLedger } = await import('../lib/repair-ledger.js')
const home = process.env.USERPROFILE || process.env.HOME || homedir()
const data = JSON.parse(readFileSync(join(home, '.dsh', 'consciousness', 'seas', 'main', 'data.json'), 'utf8'))
const r = deriveRepairLedger(data.points || [])
const out = { generatedAt: new Date().toISOString(), n: r.n, by: r.by, open: r.open, verified: r.verified, entries: r.entries, conflicts: r.conflicts }
if (process.argv.includes('--json')) process.stdout.write(JSON.stringify(out, null, 1) + '\n')
else {
  console.log(`修复账  entries=${r.n}  by=${JSON.stringify(r.by)}  open=${r.open}  verified=${r.verified}  conflicts=${r.conflicts.length}`)
  for (const e of r.entries) console.log(` - #${e.oldId}→#${e.newId} [${e.kind}/${e.state}] ${e.oldTitle} → ${e.newTitle || '(缺新卡)'}${e.verifiedAt ? ' vt=' + new Date(e.verifiedAt).toISOString().slice(0, 16) : ''}`)
  for (const c of r.conflicts) console.log(` - 两说 #${c.a}×#${c.b} unresolved: ${c.why}`)
}
