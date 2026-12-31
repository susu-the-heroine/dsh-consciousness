#!/usr/bin/env node
/**
 * plaintext-backup-inventory —— 明文副本/旧备份只读清点（T-P2-13）
 * ================================================================
 *
 * 回答「旧明文备份清了多少 / 还剩哪些」——只读数、不打印正文、不删任何东西。
 *
 * 用法：
 *   node scripts/plaintext-backup-inventory.mjs [--home <dir>] [--root <dir>] [--keep <n>] [--json] [--all]
 *
 * 分类：
 *   current-inuse        当前数据根（在用，明文；不含 backups/cache/tmp）
 *   per-write-backups    root/backups/<海>/ 每次写前备份（data.json + vectors 伴随文件）
 *   sea-bak-files        root/seas/<海>/ 下的 data.json.bak* / .decay_*.bak
 *   mirror               ~/.dsh/consciousness-mirror/（Markdown + _data.full.json + _fetus）
 *   desktop-copies       ~/Desktop 下名字带 识海/consciousness/shihai 的 html/json/md
 *   log-backups          ~/.dsh/consciousness-log-backups/（log-hash-old 的备份）
 *   old-root             ~/.dsh/consciousness-seas + ~/.shitai（旧根，明文）
 *   sidecar-logs         ~/.dsh 与各海的审计/检索/注入等侧车日志（TTL 7–14 天）
 *   h40-encrypted        *.shbak（H40 加密整根备份；不是明文，单列，不算进明文合计）
 *
 * reclaimable：按 --keep（默认 20）保留每个海最新的 N 份「写前备份」，其余（含伴随 vectors 文件）
 * 是 plaintext-backup-clean.mjs 能清的；这里只估算，不动文件。
 */
import { existsSync, lstatSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, relative, resolve } from 'node:path'

const argv = process.argv.slice(2)
const flag = (n) => { const i = argv.indexOf('--' + n); return i >= 0 ? (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true) : null }
const JSONOUT = argv.includes('--json')
const ALL = argv.includes('--all')
const HOME = resolve(String(flag('home') || process.env.HOME || process.env.USERPROFILE || homedir()))
const ROOT = resolve(String(flag('root') || join(HOME, '.dsh', 'consciousness')))
const KEEP = Math.max(1, Math.min(500, Math.round(Number(flag('keep') || 20) || 20)))
const DSH = join(HOME, '.dsh')

const relHome = (p) => { const r = relative(HOME, p); return r && !r.startsWith('..') ? '~/' + r.replace(/\\/g, '/') : p.replace(/\\/g, '/') }
const statOf = (p) => { try { const st = lstatSync(p); return st.isFile() ? st : null } catch { return null } }

/** 走一个目录，收集文件 {path, rel, size, mtimeMs}；skipDirs 为目录名集合。 */
function walk(dir, { skipDirs = new Set(), maxDepth = 12, filter = null } = {}) {
  const out = []
  const rec = (d, depth) => {
    if (depth > maxDepth) return
    let list
    try { list = readdirSync(d, { withFileTypes: true }) } catch { return }
    for (const e of list) {
      const p = join(d, e.name)
      let st
      try { st = lstatSync(p) } catch { continue }
      if (st.isSymbolicLink()) continue
      if (st.isDirectory()) { if (!skipDirs.has(e.name)) rec(p, depth + 1); continue }
      if (!st.isFile()) continue
      if (filter && !filter(p, e.name)) continue
      out.push({ path: p, size: st.size, mtimeMs: st.mtimeMs })
    }
  }
  rec(dir, 0)
  return out
}
const sum = (arr) => {
  let bytes = 0, min = Infinity, max = 0
  for (const x of arr) { bytes += x.size; if (x.mtimeMs < min) min = x.mtimeMs; if (x.mtimeMs > max) max = x.mtimeMs }
  return { files: arr.length, bytes, oldestAt: arr.length ? new Date(min).toISOString() : null, newestAt: arr.length ? new Date(max).toISOString() : null }
}
const cap = (arr) => (ALL ? arr : arr.slice(0, 30))

const cats = []
function addCat(key, label, files, extra = {}) {
  const s = sum(files)
  cats.push({
    key, label, ...s,
    bytesHuman: (s.bytes / 1048576).toFixed(1) + 'MB',
    items: cap(files.slice().sort((a, b) => b.size - a.size).map((f) => ({ path: relHome(f.path), size: f.size, at: new Date(f.mtimeMs).toISOString() }))),
    ...extra,
  })
  return s
}

// 1) 当前数据根（在用）
const rootFiles = existsSync(ROOT)
  ? walk(ROOT, { skipDirs: new Set(['backups', 'cache', '.cache', 'tmp', '.tmp', 'temp', '.temp', 'node_modules']) })
  : []
addCat('current-inuse', '当前数据根（在用，明文；不含 backups/cache/tmp）', rootFiles)

// 2) per-write 备份：root/backups/<海>/
const backupsDir = join(ROOT, 'backups')
const perWrite = []
const perWriteBySea = []
let reclaimBytes = 0
let reclaimFiles = 0
if (existsSync(backupsDir)) {
  let seas = []
  try { seas = readdirSync(backupsDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name) } catch {}
  for (const sea of seas.sort()) {
    const d = join(backupsDir, sea)
    const fs = walk(d, { maxDepth: 2 })
    perWrite.push(...fs)
    // 写前备份分组：YYYYMMDD-HHMMSS[-N].json + 同 base 的 .vectors.* 伴随文件
    const jsonRe = /^(\d{8}-\d{6}(?:-\d+)?)\.json$/
    const dataFiles = fs.filter((f) => jsonRe.test(f.path.split(/[\\/]/).pop()))
    const sorted = dataFiles.slice().sort((a, b) => b.mtimeMs - a.mtimeMs || b.path.localeCompare(a.path))
    const keepBases = new Set(sorted.slice(0, KEEP).map((f) => f.path.split(/[\\/]/).pop().replace(/\.json$/, '')))
    let seaReclaim = 0, seaReclaimFiles = 0
    for (const f of fs) {
      const name = f.path.split(/[\\/]/).pop()
      const m = name.match(/^(\d{8}-\d{6}(?:-\d+)?)\.(?:json|vectors\.json|vectors\.bin|vectors\.idx\.json)$/)
      if (!m) continue
      if (keepBases.has(m[1])) continue
      seaReclaim += f.size; seaReclaimFiles++
    }
    reclaimBytes += seaReclaim; reclaimFiles += seaReclaimFiles
    perWriteBySea.push({ sea, files: fs.length, bytes: fs.reduce((s, x) => s + x.size, 0), dataBackups: dataFiles.length, keep: Math.min(KEEP, dataFiles.length), reclaimFiles: seaReclaimFiles, reclaimBytes: seaReclaim })
  }
}
addCat('per-write-backups', '每次写前备份 root/backups/<海>/（明文）', perWrite, { bySea: perWriteBySea })

// 3) seas 下的 .bak 残留
const seaBak = rootFiles.filter((f) => /\.bak(?:[-.]|$)|\.decay_.*\.bak$/i.test(f.path.split(/[\\/]/).pop()))
addCat('sea-bak-files', 'seas 下 data.json.bak* / .decay_*.bak', seaBak)

// 4) mirror
const mirrorDir = join(DSH, 'consciousness-mirror')
addCat('mirror', '文本镜像 ~/.dsh/consciousness-mirror/（md + _data.full.json + _fetus）', existsSync(mirrorDir) ? walk(mirrorDir, { maxDepth: 4 }) : [])

// 5) 桌面副本
const desktopDir = join(HOME, 'Desktop')
const desktop = existsSync(desktopDir)
  ? walk(desktopDir, { maxDepth: 2, filter: (_p, n) => /识海|意识海|consciousness|shihai/i.test(n) && /\.(html?|json|md|txt)$/i.test(n) })
  : []
addCat('desktop-copies', '桌面副本（名字带 识海/consciousness/shihai 的 html/json/md）', desktop)

// 6) 日志备份
const logBk = join(DSH, 'consciousness-log-backups')
addCat('log-backups', '日志备份 ~/.dsh/consciousness-log-backups/', existsSync(logBk) ? walk(logBk, { maxDepth: 3 }) : [])

// 7) 旧根
const oldRoots = []
for (const d of [join(DSH, 'consciousness-seas'), join(HOME, '.shitai')]) if (existsSync(d)) oldRoots.push(...walk(d, { maxDepth: 4 }))
addCat('old-root', '旧根 ~/.dsh/consciousness-seas + ~/.shitai', oldRoots)

// 8) 侧车日志
const sideLogs = []
for (const base of [DSH, join(ROOT, 'seas')]) {
  if (!existsSync(base)) continue
  if (base === DSH) {
    for (const f of walk(DSH, { maxDepth: 1, filter: (_p, n) => /^consciousness-(?:audit|search-log|pick-log|inject|refusal-log|flavor-log).*\.(?:log|jsonl)(?:\.[0-9]+)?$/i.test(n) })) sideLogs.push(f)
  } else {
    for (const sea of (() => { try { return readdirSync(base).filter((n) => statSync(join(base, n)).isDirectory()) } catch { return [] } })()) {
      for (const f of walk(join(base, sea), { maxDepth: 2, filter: (_p, n) => /^(?:inject\.log|pick-log\.jsonl|audit\.log|search-log\.jsonl|refusal-log\.jsonl)(?:\.[0-9]+)?$/i.test(n) })) sideLogs.push(f)
    }
  }
}
addCat('sidecar-logs', '侧车日志（audit/search/inject/pick/refusal/flavor；TTL 7–14 天）', sideLogs)

// 9) H40 加密备份（不算明文）
const shbak = []
for (const base of [DSH, desktopDir]) {
  if (!existsSync(base)) continue
  for (const f of walk(base, { maxDepth: 3, filter: (_p, n) => /\.shbak$/i.test(n) })) shbak.push(f)
}
const enc = addCat('h40-encrypted', 'H40 加密整根备份 *.shbak（加密包，不计入明文合计）', shbak)

const plaintextCats = cats.filter((c) => c.key !== 'h40-encrypted')
const totalPlaintextFiles = plaintextCats.reduce((s, c) => s + c.files, 0)
const totalPlaintextBytes = plaintextCats.reduce((s, c) => s + c.bytes, 0)
const report = {
  at: new Date().toISOString(), home: '<HOME>', root: '<ROOT>', keep: KEEP,
  categories: cats,
  plaintext: { files: totalPlaintextFiles, bytes: totalPlaintextBytes, mb: +(totalPlaintextBytes / 1048576).toFixed(1) },
  h40Encrypted: { files: enc.files, bytes: enc.bytes, mb: +(enc.bytes / 1048576).toFixed(1) },
  reclaimable: { policy: '每个海保留最新 ' + KEEP + ' 份写前备份（含伴随 vectors）；其余可清', files: reclaimFiles, bytes: reclaimBytes, mb: +(reclaimBytes / 1048576).toFixed(1) },
  note: '只读数；不含任何正文/标题/查询词。当前数据根、最近 N 份写前备份、mirror/桌面/旧根仍是明文，清理前先做 H40 加密备份。',
}
if (JSONOUT) console.log(JSON.stringify(report, null, 2))
else {
  console.log('明文副本/旧备份清点 · ' + report.at)
  console.log('  合计明文：' + report.plaintext.files + ' 文件 / ' + report.plaintext.mb + 'MB；H40 加密包：' + report.h40Encrypted.files + ' 个 / ' + report.h40Encrypted.mb + 'MB（单列）')
  for (const c of cats) console.log('  - ' + c.label + '：' + c.files + ' 文件 / ' + c.bytesHuman + (c.oldestAt ? '（' + c.oldestAt.slice(0, 10) + ' → ' + c.newestAt.slice(0, 10) + '）' : ''))
  if (perWriteBySea.length) for (const x of perWriteBySea) console.log('      ' + x.sea + '：' + x.files + ' 文件 / ' + (x.bytes / 1048576).toFixed(1) + 'MB；写前备份 ' + x.dataBackups + ' 份（保留 ' + x.keep + '）→ 可清 ' + x.reclaimFiles + ' 文件 / ' + (x.reclaimBytes / 1048576).toFixed(1) + 'MB')
  console.log('  可清（按每海保留最新 ' + KEEP + ' 份写前备份）：' + report.reclaimable.files + ' 文件 / ' + report.reclaimable.mb + 'MB —— 用 scripts/plaintext-backup-clean.mjs（默认 dry-run；--apply 要 --confirm 且先有 H40 加密包）')
}
