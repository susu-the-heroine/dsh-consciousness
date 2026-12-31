#!/usr/bin/env node
/**
 * H40 · 整根加密备份恢复 / 校验（AES-256-GCM；零新依赖）
 * =====================================================
 * 用法：
 *   $env:C2_BACKUP_PASSPHRASE = '<口令>'
 *   node scripts/restore-full.mjs --backup <file.shbak> [--out <new-dir>] [--passphrase-env NAME] [--verify-only] [--dry-run] [--force --confirm-overwrite] [--json]
 *
 * 原则：
 *   - 默认恢复到**新目录**（--out 省略时在备份旁建 restored-<时间戳>-<随机>）；不覆盖已有非空目录；
 *     覆盖必须同时带 --force --confirm-overwrite（旧目录整体移到 <out>.pre-restore-<时间戳>，不删）。
 *   - 不直接写 live/旧根；--out 在 live/旧根或备份源 root 内一律拒绝（--force 也不放行）。
 *   - 解密/认证/逐文件 sha256 + 路径安全全部校验通过后，先写同卷临时目录，再原子改名；失败清临时目录，不留半截。
 *   - 口令只从 --passphrase-env 指定环境变量读取，不接受命令行明文、不落日志/输出。
 */
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomBytes } from 'node:crypto'
import {
  DEFAULT_PASSPHRASE_ENV, FORMAT, isInside, liveRoots, openBackup, parseCommonArgs, resolvePassphrase,
  sha256Buf, sha256File, validateRelPath,
} from './backup-full.mjs'

export function helpText() {
  return [
    '用法：node scripts/restore-full.mjs --backup <file.shbak> [--out <new-dir>] [--passphrase-env NAME] [--verify-only] [--dry-run] [--force --confirm-overwrite] [--json]',
    '  --verify-only：只解密/校验 manifest+逐文件 sha，不写任何文件（不需要 --out）。',
    '  --dry-run：校验并展示恢复计划，不写文件。',
    '  默认恢复到新目录；不覆盖非空目录；覆盖需 --force --confirm-overwrite（旧目录移到 <out>.pre-restore-*）。',
    '  不直接写 live/旧根；恢复后请自行切换/按手册操作。',
  ].join('\n')
}

function safeLiveOut(outAbs, manifest, env) {
  for (const lr of liveRoots(env)) {
    if (isInside(lr, outAbs)) throw new Error('拒绝恢复到 live/旧根（请恢复到新目录后手动切换）：' + outAbs)
  }
  if (manifest && manifest.root) {
    const src = resolve(String(manifest.root))
    if (isInside(src, outAbs)) throw new Error('拒绝恢复到备份源 root 内（请用新目录）：' + outAbs)
  }
}

/** 统计目录（用于恢复后逐文件校验）。 */
function listFiles(dir) {
  const out = []
  const walk = (d, rel) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const r = rel ? rel + '/' + e.name : e.name
      const p = join(d, e.name)
      if (e.isDirectory()) walk(p, r)
      else if (e.isFile()) out.push(r)
    }
  }
  walk(dir, '')
  return out.sort()
}

/** 恢复 CLI 主逻辑（导出便于测试/复用）。 */
export function runRestore(argv = process.argv.slice(2), env = process.env) {
  const args = parseCommonArgs(argv, { restore: true })
  if (args.help) return { ok: true, help: true, text: helpText() }
  if (args.root) throw new Error('restore-full 不接受 --root；请用 --backup + --out（不会直接写 live）')
  if (args.include.length || args.exclude.length) throw new Error('restore-full 不接受 --include/--exclude（备份内容以 manifest 为准）')
  if (!args.backup) throw new Error('--backup 必填（加密备份文件路径）')
  if (args.confirmOverwrite && !args.force) throw new Error('--confirm-overwrite 必须与 --force 同时使用')
  if (args.verifyOnly && (args.force || args.confirmOverwrite)) throw new Error('--verify-only 不能与覆盖参数同用')
  const backupAbs = resolve(args.backup)
  if (!existsSync(backupAbs) || !statSync(backupAbs).isFile()) throw new Error('备份文件不存在/不是文件：' + backupAbs)
  const fileBuf = readFileSync(backupAbs)
  const passphrase = resolvePassphrase(args.passphraseEnv, env, { required: true })
  const { manifest, files } = openBackup(fileBuf, passphrase, { verifyHashes: true })
  const resumeBase = {
    ok: true, tool: 'restore-full', format: FORMAT, version: 1, createdAt: manifest.createdAt,
    files: manifest.fileCount, totalBytes: manifest.totalBytes, dirs: manifest.dirCount,
    backupFile: backupAbs, backupBytes: fileBuf.length, backupSha256: sha256Buf(fileBuf), verified: true,
  }
  if (args.verifyOnly) return { ...resumeBase, mode: 'verify-only', out: null, written: 0 }
  // 输出目录：默认新目录；用户指定则检查覆盖保护/安全边界
  const live = liveRoots(env)
  let outAbs = ''
  if (args.out) outAbs = resolve(args.out)
  else {
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
    for (let i = 0; i < 8; i++) {
      const cand = join(dirname(backupAbs), `restored-${stamp}-${randomBytes(3).toString('hex')}`)
      if (!existsSync(cand)) { outAbs = cand; break }
    }
    if (!outAbs) throw new Error('无法生成默认恢复目录；请显式给 --out')
  }
  safeLiveOut(outAbs, manifest, env)
  let outStat = null
  try { outStat = statSync(outAbs) } catch {}
  let nonEmpty = false
  if (outStat) {
    if (!outStat.isDirectory()) throw new Error('--out 已存在且不是目录：' + outAbs)
    nonEmpty = readdirSync(outAbs).length > 0
  }
  if (nonEmpty) {
    if (!args.force) throw new Error('--out 是非空目录，默认不覆盖；如确需覆盖请加 --force --confirm-overwrite（旧目录会移到 .pre-restore-*）')
    if (!args.confirmOverwrite) throw new Error('覆盖非空目录必须同时带 --force 与 --confirm-overwrite（明确确认）')
  }
  if (args.dryRun) {
    return { ...resumeBase, mode: 'dry-run', out: outAbs, outExisted: !!outStat, nonEmpty, willOverwrite: nonEmpty, willMovePrevious: nonEmpty, written: 0 }
  }
  const parent = dirname(outAbs)
  mkdirSync(parent, { recursive: true })
  // 临时目录与 out 同卷；失败只清临时目录
  const tmp = mkdtempSync(join(parent, '.restore-tmp-'))
  let previousOut = null
  let movedAside = false
  try {
    // 1) 目录 + 文件写入临时目录
    for (const d of manifest.dirs || []) {
      const rel = validateRelPath(d)
      const target = join(tmp, rel)
      if (!isInside(tmp, target)) throw new Error('路径逃逸：' + rel)
      mkdirSync(target, { recursive: true })
    }
    for (const e of manifest.entries) {
      const rel = validateRelPath(e.path)
      const target = join(tmp, rel)
      if (!isInside(tmp, target) || resolve(target) === resolve(tmp)) throw new Error('路径逃逸：' + rel)
      mkdirSync(dirname(target), { recursive: true })
      const buf = files.get(rel)
      if (!Buffer.isBuffer(buf)) throw new Error('备份缺少文件内容：' + rel)
      writeFileSync(target, buf, { mode: e.mode ? (e.mode & 0o777) : 0o644 })
      try { if (e.mode) chmodSync(target, e.mode & 0o777) } catch {}
      try { if (Number.isFinite(Number(e.mtimeMs))) { const t = Number(e.mtimeMs) / 1000; utimesSync(target, t, t) } } catch {}
    }
    // 2) 写后逐文件复核（数量/sha/大小）
    const got = listFiles(tmp)
    if (got.length !== manifest.entries.length) throw new Error(`恢复文件数不符：${got.length} != ${manifest.entries.length}`)
    const byPath = new Map(manifest.entries.map((e) => [e.path, e]))
    for (const rel of got) {
      const e = byPath.get(rel)
      if (!e) throw new Error('恢复目录出现 manifest 之外的条目：' + rel)
      const abs = join(tmp, rel)
      if (statSync(abs).size !== Number(e.size)) throw new Error('恢复文件大小不符：' + rel)
      if (sha256File(abs) !== e.sha256) throw new Error('恢复文件 sha256 不符：' + rel)
    }
    // 3) 提交：旧 out 非空→移到 .pre-restore-*；空目录移除；再原子改名
    if (outStat) {
      if (nonEmpty) {
        const pre = outAbs + '.pre-restore-' + new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14) + '-' + randomBytes(3).toString('hex')
        renameSync(outAbs, pre)
        previousOut = pre; movedAside = true
      } else {
        rmdirSync(outAbs)
      }
    }
    try {
      renameSync(tmp, outAbs)
    } catch (e) {
      if (movedAside && previousOut) { try { renameSync(previousOut, outAbs) } catch {} }
      throw new Error('提交恢复目录失败（已回退旧目录）：' + String((e && e.message) || e).slice(0, 140))
    }
    return {
      ...resumeBase, mode: 'restore', out: outAbs, outExisted: !!outStat, nonEmptyBefore: nonEmpty,
      overwrote: nonEmpty, previousOut, written: manifest.entries.length, verifiedAfterWrite: true,
    }
  } catch (e) {
    try { rmSync(tmp, { recursive: true, force: true }) } catch {}
    throw e
  }
}

function main() {
  const argv = process.argv.slice(2)
  const wantJson = argv.includes('--json')
  const wantHelp = argv.includes('--help') || argv.includes('-h')
  try {
    if (wantHelp) { console.log(helpText()); return }
    const r = runRestore(argv, process.env)
    if (wantJson) console.log(JSON.stringify(r, null, 1))
    else {
      const mode = r.mode === 'verify-only' ? 'VERIFY-ONLY（未写文件）' : r.mode === 'dry-run' ? 'DRY-RUN（未写文件）' : 'OK'
      console.log(`[restore-full] ${mode}  files=${r.files}  bytes=${r.totalBytes}  dirs=${r.dirs}`)
      if (r.out) console.log(`[restore-full] 恢复目录：${r.out}` + (r.previousOut ? `  旧目录已移到：${r.previousOut}` : ''))
      if (r.mode === 'restore') console.log(`[restore-full] 写后逐文件复核通过：${r.written} 文件；未触碰 live/旧根。`)
    }
  } catch (e) {
    const msg = String((e && e.message) || e).slice(0, 300)
    if (wantJson) console.log(JSON.stringify({ ok: false, tool: 'restore-full', error: msg }, null, 1))
    else console.error('[restore-full] 失败：' + msg)
    process.exitCode = 2
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
