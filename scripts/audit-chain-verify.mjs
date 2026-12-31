#!/usr/bin/env node
/**
 * audit-chain-verify —— 审计防篡改链 / 访问审计 / 保留期 只读核验（T-P2-13）
 * ==========================================================================
 *
 * 用法：
 *   node scripts/audit-chain-verify.mjs [--home <dir>] [--file <审计日志路径>] [--json] [--require-key]
 *
 * 口径：
 *   · 校验审计链：改一行（hash/hmac 不符）、删一行（prev/seq 断）、换顺序（fork/reorder）、
 *     删尾行（锚点 head 找不到）、整链重签（无密钥签不出 hmac）。TTL 裁剪走 HMAC 检查点，不算断链。
 *   · 旧日志（没有 _hash 的行）算 legacy，跳过不冒充「验过」；全旧时 ok 但 warnings 会写清楚。
 *   · 只读；不打印任何正文/查询词/令牌；只输出文件短名、行号、原因和计数。
 *   · 退出码：0 = 链通过（可能带 warning）；1 = 有问题。
 *
 * 边界：本机单用户模型下，能同时改日志 + 读密钥的人可重签整条链；哈希链只防悄悄改，不防整链重写。
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { verifyAuditChain, readAuditRecords, chainPathsFor, resolveAuditKey } from '../lib/audit-chain.js'

const argv = process.argv.slice(2)
const flag = (n) => { const i = argv.indexOf('--' + n); return i >= 0 ? (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true) : null }
const JSONOUT = argv.includes('--json')
const REQUIRE_KEY = argv.includes('--require-key')
const STRICT = argv.includes('--strict')
const HOME = resolve(String(flag('home') || process.env.HOME || process.env.USERPROFILE || homedir()))
const FILE = flag('file') ? resolve(String(flag('file'))) : join(HOME, '.dsh', 'consciousness-audit.log')
const paths = chainPathsFor(FILE)

if (!existsSync(FILE) && !paths.rotated.some((f) => existsSync(f))) {
  console.error('找不到审计日志：' + FILE)
  process.exit(1)
}

const chain = verifyAuditChain({ file: FILE, env: process.env, requireKey: REQUIRE_KEY, key: undefined, strict: STRICT })
const keyInfo = resolveAuditKey({ file: FILE, env: process.env, write: false })

// 访问审计计数（只看 k === 'access'；不输出正文/查询词/id 列表）
const rows = readAuditRecords({ file: FILE })
const accessByAction = {}
let accessTotal = 0
let accessDenied = 0
let plainQChained = 0
let plainQLegacy = 0
let oldestAt = 0
let newestAt = 0
let expired = 0
const ttlDays = Math.min(14, Math.max(7, Math.round(Number(process.env.C2_LOG_RETENTION_DAYS) || 14)))
const cutoff = Date.now() - ttlDays * 86400000
for (const r of rows) {
  const t = Number(r.t || 0)
  if (t) { if (!oldestAt || t < oldestAt) oldestAt = t; if (t > newestAt) newestAt = t; if (t < cutoff) expired++ }
  if (r.k === 'access') {
    accessTotal++
    const a = String(r.a || 'access')
    accessByAction[a] = (accessByAction[a] || 0) + 1
    if (r.denied === true) accessDenied++
  }
  if (typeof r.q === 'string' || typeof r.query === 'string' || typeof r.rawPreview === 'string') {
    if (r._hash) plainQChained++
    else plainQLegacy++
  }
}
let lastPrune = null
try {
  const p = join(HOME, '.dsh', 'consciousness-state', 'log-retention.json')
  if (existsSync(p)) { const j = JSON.parse(readFileSync(p, 'utf8')); lastPrune = { at: Number(j.at) || null, removed: Number(j.removed) || 0, changed: Number(j.changed) || 0 } }
} catch {}
let auditBytes = 0
for (const f of [FILE, ...paths.rotated]) { try { auditBytes += statSync(f).size } catch {} }

const report = {
  at: new Date().toISOString(),
  home: '<HOME>',
  file: FILE.split(/[\\/]/).pop(),
  ok: chain.ok,
  chain: {
    ok: chain.ok, files: chain.files, lines: chain.lines, legacy: chain.legacy, legacyBad: chain.legacyBad || 0, chained: chain.chained,
    segments: chain.segments, legacyAfterChain: chain.legacyAfterChain,
    hmacChecked: chain.hmacChecked, hmacMissing: chain.hmacMissing, hmacUnchecked: chain.hmacUnchecked,
    head: chain.head, lastSeq: chain.lastSeq,
    anchor: chain.anchor, checkpoint: chain.checkpoint, key: chain.key,
    problems: chain.problems.slice(0, 50), problemCount: chain.problems.length,
    warnings: chain.warnings,
  },
  legacyOnly: chain.chained === 0 && chain.legacy > 0,
  access: { total: accessTotal, denied: accessDenied, byAction: accessByAction },
  ttl: { days: ttlDays, cutoff: new Date(cutoff).toISOString(), expiredLines: expired, oldestAt: oldestAt ? new Date(oldestAt).toISOString() : null, newestAt: newestAt ? new Date(newestAt).toISOString() : null, lastPrune },
  privacy: { plainQChained, plainQLegacy, note: '链式新行不落明文 q/正文；legacy 老行可能有历史明文（log-hash-old 可洗）' },
  bytes: auditBytes,
}
if (JSONOUT) {
  console.log(JSON.stringify(report, null, 2))
} else {
  console.log('审计链核验 · ' + report.at + ' · ' + report.file)
  console.log('  链：' + (chain.ok ? '✓ 通过' : '✗ 有问题') + ' · 文件 ' + chain.files + ' · 行 ' + chain.lines + '（链 ' + chain.chained + ' / 旧行 ' + chain.legacy + (chain.legacyBad ? ' / 旧坏行 ' + chain.legacyBad : '') + '）· 段 ' + chain.segments + ' · HMAC 验 ' + chain.hmacChecked + ' · 缺 HMAC ' + chain.hmacMissing + ' · 未验 ' + chain.hmacUnchecked + (chain.legacyAfterChain ? ' · 链后老行 ' + chain.legacyAfterChain : ''))
  console.log('  密钥：' + (keyInfo.key ? keyInfo.source + '（keyId ' + keyInfo.keyId + '）' : '缺失（' + keyInfo.source + '）') + ' · 锚点 ' + (chain.anchor.present ? (chain.anchor.matched || (chain.anchor.ok ? 'ok' : 'bad')) : '无') + ' · 检查点 ' + (chain.checkpoint.present ? (chain.checkpoint.matched || 'present') : '无') + ' · 链尾 seq ' + chain.lastSeq)
  if (chain.problems.length) {
    console.log('  问题（' + chain.problems.length + '）：')
    for (const p of chain.problems.slice(0, 20)) console.log('    - ' + (p.file || '-') + ':' + (p.line || 0) + ' ' + p.reason)
    if (chain.problems.length > 20) console.log('    …共 ' + chain.problems.length + ' 条（--json 看全）')
  }
  if (chain.warnings.length) console.log('  提醒：' + chain.warnings.join('、'))
  if (chain.segments > 1) console.log('  说明：链被无链老行隔成 ' + chain.segments + ' 段（升级过渡期旧进程仍写老行时会出现）；每段 hash/HMAC 都验过，--strict 会把「链后老行」判为问题。')
  if (report.legacyOnly) console.log('  注意：全是旧行（无链），本次没有可验的链——升级重启后的新行才带链。')
  console.log('  访问审计：' + accessTotal + ' 条（' + Object.entries(accessByAction).map(([k, v]) => k + '=' + v).join(' ') + '）· 拒绝 ' + accessDenied)
  console.log('  TTL：' + ttlDays + ' 天 · 应过期行 ' + expired + ' · 最近裁剪 ' + (lastPrune && lastPrune.at ? new Date(lastPrune.at).toLocaleString('zh-CN', { hour12: false }) : '未见') + ' · 新行明文 q/正文 ' + plainQChained + '（旧行 ' + plainQLegacy + '）')
  console.log(chain.ok ? '结论：链通过（仅防悄悄改，不防整链重写）' : '结论：发现篡改/断链，见上面问题')
}
process.exitCode = chain.ok ? 0 : 1
