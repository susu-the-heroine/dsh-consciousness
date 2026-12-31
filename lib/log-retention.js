/**
 * H215（R-P0-06）· 侧车日志时长轮转（7–14 天，默认 14）：
 *   audit / search / pick / inject / refusal 及按海注入/召回日志，超过保留期的行删掉；
 *   没时间戳/解析不了的行保留（宁可留着也不误删证据）；按天节流一次。
 * 不做格式改写、不做 q hash（那是另一条尾巴），只做"别让日志无限长、旧行别留太久"。
 *
 * T-P2-13（2026-12-31）：审计日志现在是 HMAC/哈希链——
 *   · 只删**最老的前缀**（连续的过期行），遇到第一行没过期/没有时间戳/坏行就停；
 *   · 删掉哪条链行写进 HMAC 签名的 consciousness-audit.checkpoint.json，校验时当链头，
 *     所以 TTL 裁剪不会把链剪断（不是「把中间某行删掉」那种篡改）。
 *   · 其它侧车日志（search/pick/inject/refusal）不在此链上，仍按原样逐行删过期。
 * 保留期：默认 14 天，夹在 7–14；环境 C2_LOG_RETENTION_DAYS 由 inject 传进来。
 */
import { existsSync, readFileSync, writeFileSync, renameSync, readdirSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { pruneAuditChainPrefix, chainPathsFor } from './audit-chain.js'

const GLOBAL = ['consciousness-audit.log', 'consciousness-search-log.jsonl', 'consciousness-pick-log.jsonl', 'consciousness-inject.log', 'consciousness-refusal-log.jsonl']
const ROTATED = ['consciousness-audit.log', 'consciousness-search-log.jsonl', 'consciousness-pick-log.jsonl']
const SEA_LOGS = ['inject.log', 'pick-log.jsonl', 'audit.log']

export function pruneSidecarLogs({ home, days = 14, now = Date.now(), env = process.env } = {}) {
  const d = Math.min(14, Math.max(7, Math.round(Number(days) || 14)))
  const cutoff = Number(now) - d * 86400000
  const dsh = join(String(home || ''), '.dsh')
  const auditFile = join(dsh, 'consciousness-audit.log')
  const auditPaths = new Set([...chainPathsFor(auditFile).rotated, auditFile])
  const files = []
  for (const n of GLOBAL) files.push(join(dsh, n))
  for (const n of ROTATED) for (let i = 1; i <= 5; i++) files.push(join(dsh, n + '.' + i))
  try {
    const sd = join(dsh, 'consciousness', 'seas')
    for (const sea of readdirSync(sd)) for (const n of SEA_LOGS) files.push(join(sd, sea, n))
  } catch {}
  const out = { days: d, cutoff, files: 0, changed: 0, removed: 0, kept: 0, skipped: 0 }

  // 1) 审计主日志：链感知前缀裁剪 + 检查点（不能逐行删，否则链断）
  try {
    const anyAudit = [...auditPaths].some((f) => existsSync(f))
    if (anyAudit) {
      const ar = pruneAuditChainPrefix({ file: auditFile, cutoff, now, env })
      out.files += ar.files
      out.changed += ar.changed
      out.removed += ar.removed
      out.kept += ar.kept
      out.skipped += ar.skipped
      if (ar.chainedRemoved) out.auditChainedRemoved = ar.chainedRemoved
      if (ar.checkpoint) out.auditCheckpoint = true
    }
  } catch { out.skipped++ }

  // 2) 其它侧车日志：原口径逐行删过期
  for (const f of files) {
    if (auditPaths.has(f)) continue
    if (!existsSync(f)) continue
    out.files++
    let lines
    try { lines = readFileSync(f, 'utf8').split(/\r?\n/).filter(Boolean) } catch { out.skipped++; continue }
    const keep = []
    for (const ln of lines) {
      let ts = 0
      try { const j = JSON.parse(ln); ts = Number(j.t || j.at || j.ts || 0) } catch { ts = 0 }
      if (!ts) { keep.push(ln); continue } // 解析不了/没时间戳：不删
      if (ts >= cutoff) keep.push(ln)
      else out.removed++
    }
    out.kept += keep.length
    if (keep.length !== lines.length) {
      try {
        const tmp = f + '.prune.tmp'
        writeFileSync(tmp, keep.join('\n') + (keep.length ? '\n' : ''), 'utf8')
        renameSync(tmp, f)
        out.changed++
      } catch { out.skipped++ }
    }
  }
  return out
}

/** 一天最多跑一次（记号放 ~/.dsh/consciousness-state/log-retention.json）。 */
export function pruneOncePerDay({ home, days = 14, now = Date.now() } = {}) {
  const mark = join(String(home || ''), '.dsh', 'consciousness-state', 'log-retention.json')
  try {
    const j = JSON.parse(readFileSync(mark, 'utf8'))
    if (j && now - Number(j.at || 0) < 20 * 3600 * 1000) return { skipped: true, at: Number(j.at) }
  } catch {}
  const r = pruneSidecarLogs({ home, days, now })
  try { mkdirSync(dirname(mark), { recursive: true }); writeFileSync(mark, JSON.stringify({ at: now, ...r }), 'utf8') } catch {}
  return r
}
