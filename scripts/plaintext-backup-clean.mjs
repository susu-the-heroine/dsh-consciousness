#!/usr/bin/env node
/**
 * plaintext-backup-clean —— 清理旧 per-write 明文备份（T-P2-13）
 * ============================================================
 *
 * 只动 root/backups/<海>/ 里旧的「写前备份」：
 *   YYYYMMDD-HHMMSS[-N].json  + 同 base 的 .vectors.json/.bin/.idx.json
 * 每个海保留最新 --keep（默认 20）份写前备份及其向量伴随文件，其余删除。
 *
 * 用法：
 *   node scripts/plaintext-backup-clean.mjs [--home <dir>] [--root <dir>] [--keep 20] [--json]          # 默认 dry-run，不写任何东西
 *   node scripts/plaintext-backup-clean.mjs --apply --confirm "CLEAN PLAINTEXT BACKUPS" --h40-backup <file.shbak> [--keep 20]
 *
 * 安全闸（--apply）：
 *   · 必须带精确确认串 "CLEAN PLAINTEXT BACKUPS"；
 *   · 必须先有 H40 加密整根备份（--h40-backup <file.shbak> 存在且非空），否则拒绝（或显式 --allow-no-h40 自担风险）；
 *   · 只删 root/backups/<海>/ 下匹配写前备份命名的普通文件；不碰当前 data.json、raw、mirror、.shbak、sidecar；
 *   · 先写收据 root/ops/plaintext-backup-clean-<时间>.json（只含文件名/计数/字节，不含正文）再删；
 *   · 删除后回读核对：保留的写前备份都在，候选文件都没了；失败逐项报出来。
 *
 * 退出码：0 成功/dry-run；1 有文件没删掉/回读不符；2 参数或安全闸拒绝。
 */
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { auditAccess } from '../lib/access-audit.js'

const argv = process.argv.slice(2)
const flag = (n) => { const i = argv.indexOf('--' + n); return i >= 0 ? (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true) : null }
const JSONOUT = argv.includes('--json')
const APPLY = argv.includes('--apply')
const ALLOW_NO_H40 = argv.includes('--allow-no-h40')
const CONFIRM = String(flag('confirm') || '')
const CONFIRM_WANT = 'CLEAN PLAINTEXT BACKUPS'
const HOME = resolve(String(flag('home') || process.env.HOME || process.env.USERPROFILE || homedir()))
const ROOT = resolve(String(flag('root') || join(HOME, '.dsh', 'consciousness')))
const KEEP = Math.max(1, Math.min(500, Math.round(Number(flag('keep') || 20) || 20)))
const H40 = flag('h40-backup') ? resolve(String(flag('h40-backup'))) : ''

const DATA_RE = /^(\d{8}-\d{6}(?:-\d+)?)\.json$/
const COMP_RE = /^(\d{8}-\d{6}(?:-\d+)?)\.(?:vectors\.json|vectors\.bin|vectors\.idx\.json)$/

const out = { at: new Date().toISOString(), root: '<ROOT>', keep: KEEP, apply: APPLY, dryRun: !APPLY, seas: [], files: 0, bytes: 0, mb: 0, h40: null, receipt: null, deleted: 0, failed: [], ok: true }
const die = (msg, code = 2) => { if (JSONOUT) console.log(JSON.stringify({ ...out, ok: false, error: msg })) ; else console.error('[plaintext-backup-clean] ' + msg); process.exit(code) }

if (!existsSync(ROOT) || !statSync(ROOT).isDirectory() || !existsSync(join(ROOT, 'seas'))) die('--root 不像识海数据根（缺 seas/）：' + ROOT)

// H40 安全闸
if (APPLY) {
  if (CONFIRM !== CONFIRM_WANT) die('--apply 需要 --confirm "' + CONFIRM_WANT + '"')
  if (H40) {
    let st = null
    try { st = statSync(H40) } catch {}
    if (!st || !st.isFile() || st.size <= 0 || !/\.shbak$/i.test(H40)) die('--h40-backup 不是有效的 .shbak 加密备份：' + H40)
    let sha = ''
    try { sha = createHash('sha256').update(readFileSync(H40)).digest('hex').slice(0, 16) } catch {}
    out.h40 = { file: basename(H40), bytes: st.size, sha16: sha }
  } else if (!ALLOW_NO_H40) {
    die('清理前先做 H40 加密备份：加 --h40-backup <file.shbak>（或显式 --allow-no-h40）')
  } else out.h40 = { skipped: true, note: '--allow-no-h40' }
}

// 计划
const backupsDir = join(ROOT, 'backups')
let seas = []
try { seas = readdirSync(backupsDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort() } catch {}
const plan = []
for (const sea of seas) {
  const dir = join(backupsDir, sea)
  let names = []
  try { names = readdirSync(dir) } catch { continue }
  const data = []
  for (const n of names) {
    const m = n.match(DATA_RE)
    if (!m) continue
    try { const st = lstatSync(join(dir, n)); if (st.isFile() && !st.isSymbolicLink()) data.push({ name: n, base: m[1], mtimeMs: st.mtimeMs }) } catch {}
  }
  data.sort((a, b) => b.mtimeMs - a.mtimeMs || b.name.localeCompare(a.name))
  const keepBases = new Set(data.slice(0, KEEP).map((x) => x.base))
  const cand = []
  for (const n of names) {
    const m = n.match(DATA_RE) || n.match(COMP_RE)
    if (!m) continue
    if (keepBases.has(m[1])) continue
    const p = join(dir, n)
    try {
      const st = lstatSync(p)
      if (!st.isFile() || st.isSymbolicLink()) continue
      // 确认落在 root/backups/<sea> 内，且目录本身没被换成链接
      if (!resolve(p).startsWith(resolve(dir) + sep)) continue
      cand.push({ sea, name: n, base: m[1], path: p, size: st.size, mtimeMs: st.mtimeMs })
    } catch {}
  }
  cand.sort((a, b) => a.sea.localeCompare(b.sea) || a.name.localeCompare(b.name))
  const bytes = cand.reduce((s, x) => s + x.size, 0)
  plan.push({ sea, dataBackups: data.length, keep: Math.min(KEEP, data.length), keepBases: [...keepBases], candidates: cand, bytes })
  out.seas.push({ sea, dataBackups: data.length, keep: Math.min(KEEP, data.length), files: cand.length, bytes, mb: +(bytes / 1048576).toFixed(2) })
  out.files += cand.length; out.bytes += bytes
}
out.mb = +(out.bytes / 1048576).toFixed(2)

// dry-run：只报计划，不写任何东西
if (!APPLY) {
  if (JSONOUT) console.log(JSON.stringify(out, null, 2))
  else {
    console.log('写前备份清理（试跑，不删）：root=' + out.root + ' · 每海保留最新 ' + KEEP + ' 份')
    for (const s of out.seas) console.log('  - ' + s.sea + '：写前备份 ' + s.dataBackups + ' 份 → 保留 ' + s.keep + '；可清 ' + s.files + ' 文件 / ' + s.mb + 'MB')
    console.log('  合计可清：' + out.files + ' 文件 / ' + out.mb + 'MB' + (out.files ? '；加 --apply --confirm "' + CONFIRM_WANT + '" --h40-backup <file.shbak> 才真删' : ''))
  }
  process.exit(0)
}

// 收据（只含文件名/计数/字节 + H40 备份指纹；不含正文）
const ts = new Date().toISOString().replace(/[:.]/g, '-')
const receiptPath = join(ROOT, 'ops', 'plaintext-backup-clean-' + ts + '.json')
try {
  mkdirSync(dirname(receiptPath), { recursive: true })
  const receipt = {
    v: 1, kind: 'plaintext-backup-clean-receipt', at: new Date().toISOString(), root: '<ROOT>', keep: KEEP,
    h40: out.h40, totals: { files: out.files, bytes: out.bytes, mb: out.mb },
    seas: plan.map((p) => ({ sea: p.sea, dataBackups: p.dataBackups, keep: p.keep, files: p.candidates.length, bytes: p.bytes, names: p.candidates.map((c) => c.name) })),
    note: '只删 root/backups/<海>/ 里超出保留份数的旧写前备份（含伴随 vectors）；当前 data/raw/mirror/桌面前、.shbak、日志未动。',
  }
  writeFileSync(receiptPath, JSON.stringify(receipt, null, 1), 'utf8')
  out.receipt = 'ops/' + basename(receiptPath)
} catch (e) {
  out.ok = false
  out.error = '收据写不出去，拒绝删除：' + String((e && e.message) || e).slice(0, 120)
  if (JSONOUT) console.log(JSON.stringify(out, null, 2))
  else console.error('[plaintext-backup-clean] ' + out.error)
  process.exit(1)
}

// 执行删除 + 回读核对
for (const p of plan) {
  for (const c of p.candidates) {
    try {
      if (!resolve(c.path).startsWith(resolve(join(backupsDir, c.sea)) + sep)) { out.failed.push({ sea: c.sea, name: c.name, why: 'out-of-scope' }); continue }
      unlinkSync(c.path)
      out.deleted++
    } catch (e) { out.failed.push({ sea: c.sea, name: c.name, why: String((e && e.code) || e).slice(0, 40) }) }
  }
  // 回读：候选不在了；保留的写前备份都在
  try {
    const now = new Set(readdirSync(join(backupsDir, p.sea)))
    for (const c of p.candidates) if (now.has(c.name)) out.failed.push({ sea: p.sea, name: c.name, why: 'still-present' })
    for (const b of p.keepBases) if (!now.has(b + '.json')) out.failed.push({ sea: p.sea, name: b + '.json', why: 'kept-missing' })
  } catch (e) { out.failed.push({ sea: p.sea, name: '(readback)', why: String((e && e.code) || e).slice(0, 40) }) }
}
out.ok = out.failed.length === 0
try { auditAccess({ a: 'cleanup', via: 'cli', target: 'plaintext-backups', n: out.deleted, status: out.ok ? 200 : 500, note: 'mb:' + out.mb + ' receipt:' + (out.receipt || 'none') }) } catch {}
if (JSONOUT) console.log(JSON.stringify(out, null, 2))
else {
  console.log('写前备份清理：' + (out.ok ? 'OK' : '有失败') + ' · 删 ' + out.deleted + ' / ' + out.files + ' 文件（' + out.mb + 'MB）· 收据 ' + (out.receipt || '无') + (out.h40 && out.h40.file ? ' · H40=' + out.h40.file : ''))
  if (out.failed.length) for (const f of out.failed.slice(0, 20)) console.log('  ✗ ' + f.sea + '/' + f.name + '：' + f.why)
}
process.exitCode = out.ok ? 0 : 1
