#!/usr/bin/env node
/**
 * h40-stopwrite-drill —— H40 整根加密备份/恢复「停写演练」（T-P2-13）
 * =================================================================
 *
 * 停写演练要证的是四件事：
 *   1. 停写窗口里数据根**一个字节都没变**（备份前后各算一次 manifest，逐文件 sha+目录一致）；
 *   2. 备份 → 错口令被拒 → 对的口令 verify 通过 → 恢复到新目录，逐文件 sha 一致（缺 0/多 0/差 0）；
 *   3. 恢复不改 live/源 root；
 *   4. 演练全程 root 上没有未收敛的写锁（seas/*\/data.json.lock、ops/write-lock.json 等）。
 *
 * 用法：
 *   $env:C2_BACKUP_PASSPHRASE = '<口令>'
 *   node scripts/h40-stopwrite-drill.mjs --root <数据根> [--out <备份输出目录>] [--json]
 *        [--allow-live] [--allow-locks] [--keep-out]
 *
 * 安全：
 *   · 默认拒绝把真实 live 根（~/.dsh/consciousness 等）当 --root；要对 live 做停写演练，
 *     必须显式 --allow-live（而且先停 DSH/自动写，见 docs/H40停写演练与明文备份-T-P2-13-20261231.md）。
 *   · 只读 root；输出目录不能在 root 内；备份先写到临时目录、结束后默认清掉恢复副本。
 *   · 口令只走环境变量；不打印口令。演练结果写进访问审计（a:'backup-drill'）。
 *
 * 退出码：0 通过；1 演练不通过；2 参数/安全拒绝。
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { homedir, tmpdir, userInfo } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { buildManifest, isInside, DEFAULT_PASSPHRASE_ENV } from './backup-full.mjs'
import { auditAccess } from '../lib/access-audit.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(HERE, '..')
const argv = process.argv.slice(2)
const flag = (n) => { const i = argv.indexOf('--' + n); return i >= 0 ? (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true) : null }
const JSONOUT = argv.includes('--json')
const ALLOW_LIVE = argv.includes('--allow-live')
const ALLOW_LOCKS = argv.includes('--allow-locks')
const KEEP_OUT = argv.includes('--keep-out')
const ROOT = flag('root') ? resolve(String(flag('root'))) : ''
const PASSPHRASE_ENV = String(flag('passphrase-env') || DEFAULT_PASSPHRASE_ENV)
const PASSPHRASE = String(process.env[PASSPHRASE_ENV] || '')

const out = { at: new Date().toISOString(), ok: false, root: '<ROOT>', stopped: null, rootUnchanged: null, backup: null, verify: null, restore: null, mismatch: null, locks: [], warnings: [], stages: [] }
const DRILL_FAIL = '__H40_DRILL_FAIL__'
const fail = (stage, msg) => { out.ok = false; out.error = String(msg || ''); out.stages.push({ stage, ok: false, msg: String(msg || '') }); throw new Error(DRILL_FAIL) }
const pass = (stage, msg) => { out.stages.push({ stage, ok: true, msg: String(msg || '') }) }
function finish(code) {
  if (JSONOUT) console.log(JSON.stringify(out, null, 2))
  else {
    console.log('[h40-drill] ' + (out.ok ? 'PASS' : 'FAIL') + ' · root=' + out.root + (out.error ? ' · ' + out.error : ''))
    for (const s of out.stages) console.log('  ' + (s.ok ? '✓' : '✗') + ' ' + s.stage + '：' + s.msg)
    if (!out.ok && out.mismatch) console.log('  差异：' + JSON.stringify({ missing: out.mismatch.missing?.length, extra: out.mismatch.extra?.length, changed: out.mismatch.changed?.length, dirsMissing: out.mismatch.dirsMissing?.length, dirsExtra: out.mismatch.dirsExtra?.length }))
    if (out.locks && out.locks.length) console.log('  发现写锁：' + out.locks.join('、'))
  }
  process.exitCode = code
}

if (!ROOT || !existsSync(ROOT) || !statSync(ROOT).isDirectory()) { console.error('--root 必填且必须是数据根目录'); process.exit(2) }
// 只认真实 OS 账号的 live 根（userInfo().homedir，不随 USERPROFILE/HOME 漂移）；
// 显式 CONSCIOUSNESS_HOME 指向临时沙箱时不算 live——测试/演练沙箱才能跑。
let _realHome = ''
try { _realHome = String(userInfo().homedir || '') } catch {}
if (!_realHome) { try { _realHome = homedir() } catch {} }
const live = _realHome ? [join(_realHome, '.dsh', 'consciousness'), join(_realHome, '.dsh', 'consciousness-seas'), join(_realHome, '.shitai')].map((r) => resolve(r)) : []
if (live.some((r) => r.toLowerCase() === ROOT.toLowerCase()) && !ALLOW_LIVE) {
  console.error('拒绝：--root 是真实 live 根。停写演练涉及停 DSH/自动写；确认后加 --allow-live 再跑。')
  process.exit(2)
}
if (!PASSPHRASE || PASSPHRASE.length < 8) {
  console.error('缺口令：先设置环境变量 ' + PASSPHRASE_ENV + '（>=8 字符；不写命令行）。')
  process.exit(2)
}

const outDir = flag('out') ? resolve(String(flag('out'))) : mkdtempSync(join(tmpdir(), 'h40-drill-'))
if (isInside(ROOT, outDir)) { console.error('--out 不能在 --root 内'); process.exit(2) }
mkdirSync(outDir, { recursive: true })
const restoredDir = join(outDir, 'restored-' + Date.now())
out.out = '<TMP>'

/** 停写检查：数据根里有没有活的写锁（排除 backups/cache/tmp）。 */
function findLocks(root) {
  const locks = []
  const skip = new Set(['backups', 'cache', '.cache', 'tmp', '.tmp', 'temp', '.temp', 'node_modules'])
  const walk = (dir, rel) => {
    let list
    try { list = readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const e of list) {
      const r = rel ? rel + '/' + e.name : e.name
      if (e.isDirectory()) { if (!skip.has(e.name)) walk(join(dir, e.name), r); continue }
      if (e.isFile() && (/\.lock(?:\.|$)/i.test(e.name) || r === 'ops/write-lock.json')) {
        let mtime = ''
        try { mtime = new Date(statSync(join(dir, e.name)).mtimeMs).toISOString() } catch {}
        locks.push(r + (mtime ? ' @' + mtime : ''))
      }
    }
  }
  walk(root, '')
  return locks
}

function fileMap(manifest) {
  const m = new Map()
  for (const e of manifest.entries || []) m.set(e.path, e.sha256)
  return m
}
function manifestOf(root) {
  return buildManifest(root).manifest
}
function walkDir(dir, rel = '', files = new Map(), dirs = []) {
  let list
  try { list = readdirSync(dir, { withFileTypes: true }) } catch { return { files, dirs } }
  for (const e of list) {
    const r = rel ? rel + '/' + e.name : e.name
    const a = join(dir, e.name)
    if (e.isDirectory()) { dirs.push(r); walkDir(a, r, files, dirs) } else if (e.isFile()) {
      try { files.set(r, createHash('sha256').update(readFileSync(a)).digest('hex')) } catch {}
    }
  }
  return { files, dirs }
}
function compareManifestRestore(manifest, restoredRoot) {
  const before = fileMap(manifest)
  const beforeDirs = new Set(manifest.dirs || [])
  const got = walkDir(restoredRoot)
  const missing = [...before.keys()].filter((k) => !got.files.has(k))
  const extra = [...got.files.keys()].filter((k) => !before.has(k))
  const changed = [...before.keys()].filter((k) => got.files.has(k) && got.files.get(k) !== before.get(k))
  const dirsMissing = [...beforeDirs].filter((d) => !got.dirs.includes(d))
  const dirsExtra = got.dirs.filter((d) => !beforeDirs.has(d))
  return { missing, extra, changed, dirsMissing, dirsExtra, files: before.size }
}

function runNode(script, args, env = process.env) {
  const r = spawnSync(process.execPath, [join(REPO, 'scripts', script), ...args], { cwd: REPO, encoding: 'utf8', env, timeout: 10 * 60 * 1000, maxBuffer: 64 * 1024 * 1024 })
  return { status: r.status, stdout: String(r.stdout || ''), stderr: String(r.stderr || '') }
}
const parseLastJson = (s) => {
  const t = String(s || '').trim()
  try { return JSON.parse(t) } catch {}
  const lines = t.split(/\r?\n/).filter(Boolean)
  for (let i = lines.length - 1; i >= 0; i--) { try { return JSON.parse(lines.slice(i).join('\n')) } catch {} }
  return null
}

try {
  // 1) 停写前置：不能有写锁（停写窗口应已停 DSH/自动写）
  const locks = findLocks(ROOT)
  out.locks = locks
  if (locks.length && !ALLOW_LOCKS) { fail('precheck', '数据根还有写锁（' + locks.length + ' 个）：先停 DSH/自动写，或加 --allow-locks 强制演练'); }
  else pass('precheck', '无写锁' + (locks.length ? '（--allow-locks 放行 ' + locks.length + ' 个）' : ''))

  // 2) 停写快照（与 backup-full 同一套排除规则）
  const m0 = manifestOf(ROOT)
  out.stopped = { files: m0.fileCount, dirs: m0.dirCount, excluded: (m0.excluded || []).length }
  pass('snapshot-before', 'files=' + m0.fileCount + ' dirs=' + m0.dirCount + ' excluded=' + (m0.excluded || []).length)

  // 3) 备份（加密；只读 root）
  const bk = runNode('backup-full.mjs', ['--root', ROOT, '--out', outDir, '--json'], { ...process.env, [PASSPHRASE_ENV]: PASSPHRASE })
  const bj = parseLastJson(bk.stdout)
  if (bk.status !== 0 || !bj || bj.ok === false || !bj.backupFile) { fail('backup', '备份失败：' + (bj && bj.error ? bj.error : bk.stderr.slice(0, 200))); }
  out.backup = { files: bj.files, bytes: bj.totalBytes, backupBytes: bj.backupBytes, sha: String(bj.backupSha256 || '').slice(0, 16), encrypted: bj.encrypted === true }
  pass('backup', 'files=' + bj.files + ' bytes=' + bj.totalBytes + ' 密文=' + bj.backupBytes + 'B 加密=' + (bj.encrypted === true))

  // 4) 备份前后 root 完全一致（停写窗口没人写）
  const m1 = manifestOf(ROOT)
  const a = fileMap(m0), b = fileMap(m1)
  const rootChanged = [...new Set([...a.keys(), ...b.keys()])].filter((k) => a.get(k) !== b.get(k))
  const dirs0 = (m0.dirs || []).join('|'), dirs1 = (m1.dirs || []).join('|')
  out.rootUnchanged = rootChanged.length === 0 && dirs0 === dirs1
  if (!out.rootUnchanged) { fail('root-unchanged', '备份期间 root 有变化：文件 ' + rootChanged.length + ' 个' + (dirs0 !== dirs1 ? '、目录清单变了' : '') + '（停写没停住）'); }
  else pass('root-unchanged', '备份前后逐文件 sha+目录清单一致（' + a.size + ' 文件）')

  // 5) 错口令被拒
  const wrong = runNode('restore-full.mjs', ['--backup', bj.backupFile, '--verify-only', '--json'], { ...process.env, [PASSPHRASE_ENV]: 'wrong-pass-' + Date.now() })
  if (wrong.status === 0) { fail('wrong-pass', '错口令竟然通过'); }
  else pass('wrong-pass', '错口令被拒（exit ' + wrong.status + '）')

  // 6) 对的口令 verify-only
  const ver = runNode('restore-full.mjs', ['--backup', bj.backupFile, '--verify-only', '--json'], { ...process.env, [PASSPHRASE_ENV]: PASSPHRASE })
  const vj = parseLastJson(ver.stdout)
  if (ver.status !== 0 || !vj || vj.ok === false) { fail('verify', '对的口令校验失败：' + (vj && vj.error ? vj.error : ver.stderr.slice(0, 200))); }
  out.verify = { files: vj.files, bytes: vj.totalBytes, dirs: vj.dirs, ok: vj.ok !== false }
  pass('verify', 'verify-only 通过 files=' + vj.files + ' dirs=' + vj.dirs)

  // 7) 恢复到新目录
  const rst = runNode('restore-full.mjs', ['--backup', bj.backupFile, '--out', restoredDir, '--json'], { ...process.env, [PASSPHRASE_ENV]: PASSPHRASE })
  const rj = parseLastJson(rst.stdout)
  if (rst.status !== 0 || !rj || rj.ok === false) { fail('restore', '恢复失败：' + (rj && rj.error ? rj.error : rst.stderr.slice(0, 200))); }
  out.restore = { written: rj.written, verifiedAfterWrite: rj.verifiedAfterWrite === true, out: '<TMP>' }
  pass('restore', '恢复到新目录 written=' + rj.written + ' 写后复核=' + (rj.verifiedAfterWrite === true))

  // 8) 恢复内容 vs 停写快照（缺 0/多 0/差 0 + 目录一致）
  const df = compareManifestRestore(m0, restoredDir)
  out.mismatch = { missing: df.missing, extra: df.extra, changed: df.changed, dirsMissing: df.dirsMissing, dirsExtra: df.dirsExtra }
  const diffN = df.missing.length + df.extra.length + df.changed.length + df.dirsMissing.length + df.dirsExtra.length
  if (diffN) fail('diff', '恢复内容与停写快照不一致：缺 ' + df.missing.length + ' 多 ' + df.extra.length + ' 差 ' + df.changed.length + ' 目录缺 ' + df.dirsMissing.length + ' 多 ' + df.dirsExtra.length)
  else pass('diff', '缺 0 / 多 0 / 差 0（' + df.files + ' 文件 + ' + (m0.dirs || []).length + ' 目录）')

  // 9) 恢复后 root 仍然没变（恢复只写新目录）
  const m2 = manifestOf(ROOT)
  const c = fileMap(m2)
  const rootChanged2 = [...new Set([...a.keys(), ...c.keys()])].filter((k) => a.get(k) !== c.get(k))
  if (rootChanged2.length) fail('root-after-restore', '恢复后 root 有变化：' + rootChanged2.length + ' 文件')
  else pass('root-after-restore', '恢复后 root 仍与停写快照一致')

  out.ok = out.stages.every((s) => s.ok)
  try { auditAccess({ a: 'backup-drill', via: 'cli', target: 'h40-stopwrite-drill', n: (m0.entries || []).length, status: out.ok ? 200 : 500, note: 'rootUnchanged:' + out.rootUnchanged + ' diff0:' + (diffN === 0) }) } catch {}
  // 清理临时输出（默认），保留 --keep-out 供人工看恢复目录
  if (!KEEP_OUT && !flag('out')) { try { rmSync(outDir, { recursive: true, force: true }) } catch {} }
  finish(out.ok ? 0 : 1)
} catch (e) {
  const msg = String((e && e.message) || e)
  if (msg === DRILL_FAIL) { out.ok = false; finish(1) }
  else {
    out.ok = false
    out.error = msg.slice(0, 300)
    out.stages.push({ stage: 'exception', ok: false, msg: out.error })
    finish(1)
  }
}
