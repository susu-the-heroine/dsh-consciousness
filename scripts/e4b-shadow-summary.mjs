#!/usr/bin/env node
/**
 * H159（E4b）· 汇总自动 probes 的真海 shadow 审计（只读日志；不写任何业务文件）。
 * 用法：node scripts/e4b-shadow-summary.mjs [--audit <path>] [--since YYYY-MM-DD] [--rotations] [--json]
 * 先决：live 重启并设 C2_AUTO_PROBES=shadow（配 C2_ANSWER_V2=shadow 更全），跑 7 天后再汇总。
 */
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { summarizeAutoProbesAudit } from '../lib/e4b-summary.js'
const argv = process.argv.slice(2)
const arg = (k, d = '') => { const i = argv.indexOf('--' + k); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d }
const home = homedir()
const auditPath = arg('audit', join(home, '.dsh', 'consciousness-audit.log'))
const sinceRaw = arg('since', '')
const since = sinceRaw ? (Number.isFinite(Number(sinceRaw)) ? Number(sinceRaw) : Date.parse(sinceRaw + 'T00:00:00')) : 0
const files = [auditPath]
if (argv.includes('--rotations')) for (let i = 1; i <= 5; i++) files.push(auditPath + '.' + i)
const lines = []
for (const f of files) { if (!existsSync(f)) continue; for (const l of readFileSync(f, 'utf8').split(/\r?\n/)) if (l.trim()) lines.push(l) }
const r = summarizeAutoProbesAudit(lines, { since })
if (argv.includes('--json')) process.stdout.write(JSON.stringify(r, null, 2) + '\n')
else {
  console.log(`E4b audit summary  audit=${auditPath} lines=${lines.length}${since ? ' since=' + new Date(since).toISOString().slice(0, 10) : ''}`)
  console.log(`  inject：轮次 ${r.inject.n}（事实问 ${r.inject.factQ}）· 触发 ${r.inject.trigger}（${(r.inject.triggerRate * 100).toFixed(1)}%；事实问里 ${(r.inject.factQTriggerRate * 100).toFixed(1)}%）`)
  console.log('  触发热词 top：' + (r.inject.probesTop.slice(0, 10).map(([k, v]) => `${k}:${v}`).join(' ') || '（暂无）'))
  console.log(`  tool：轮次 ${r.tool.n} · 带 autoProbes ${r.tool.withAutoProbes} · 触发 ${r.tool.trigger} · used ${r.tool.used} · would 选块 ${r.tool.wouldPicks}（非 top ${r.tool.wouldNonTop}）`)
  if (r.inject.triggerSamples.length) { console.log('  触发样本（最近 20，仅 id/词/计数）：'); for (const s of r.inject.triggerSamples) console.log(`   - ${new Date(s.t).toISOString().slice(5, 16)} ${s.q} | ${(s.probes || []).join(',')} | nonTopHit=${s.nonTopHit}`) }
  if (!r.inject.n && !r.tool.n) console.log('  （没有 shadow 记录：确认已设 C2_AUTO_PROBES=shadow 并重启；或审计日志已轮转，加 --rotations）')
}
