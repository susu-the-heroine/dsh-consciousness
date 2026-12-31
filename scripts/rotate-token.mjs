#!/usr/bin/env node
/**
 * rotate-token —— 轮换本地 API token（T-P2-13）
 * ============================================
 *
 * 用法：
 *   node scripts/rotate-token.mjs [--home <dir>] [--target all|sea-api|shihai] [--create] [--json]
 *
 * 目标：
 *   sea-api  → <home>/.dsh/consciousness-api-token   （bin/sea-api.mjs）
 *   shihai   → <home>/.shihai/token                  （server/main.mjs）
 *
 * 安全：
 *   · 新 token 32 字节随机；原子替换（tmp→rename）；POSIX 上 0600；Windows 上 0600 不生效，
 *     靠独立 OS 账号 + 用户目录 ACL（别把 0600 当 Windows 权限保证）。
 *   · 旧 token 立即失效（不保留 .prev）；服务端 mtime 热加载，下次请求就认新 token，不用重启。
 *   · 不打印 token，只打印文件路径与 sha256 前 12 位指纹；轮换事件进访问审计（token-rotate）。
 *   · 默认只轮换已存在的 token 文件；--create 才新建（给还没开过 API 的部署预置）。
 */
import { existsSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { rotateTokenFile, ensureTokenFile, tokenFingerprint } from '../lib/api-guard.js'
import { auditAccess } from '../lib/access-audit.js'

const argv = process.argv.slice(2)
const flag = (n) => { const i = argv.indexOf('--' + n); return i >= 0 ? (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true) : null }
const JSONOUT = argv.includes('--json')
const CREATE = argv.includes('--create')
const HOME = resolve(String(flag('home') || process.env.HOME || process.env.USERPROFILE || homedir()))
const TARGET = String(flag('target') || 'all')

const TARGETS = {
  'sea-api': join(HOME, '.dsh', 'consciousness-api-token'),
  shihai: join(HOME, '.shihai', 'token'),
}
const keys = TARGET === 'all' ? Object.keys(TARGETS) : [TARGET]
if (!keys.every((k) => k in TARGETS)) {
  console.error('未知 target：' + TARGET + '（可用 all / sea-api / shihai）')
  process.exit(2)
}

const results = []
for (const kind of keys) {
  const file = TARGETS[kind]
  const existed = existsSync(file)
  let oldFp = null
  if (existed) {
    try { const { readFileSync } = await import('node:fs'); const t = readFileSync(file, 'utf8').trim(); if (t) oldFp = tokenFingerprint(t) } catch {}
  }
  if (!existed && !CREATE) {
    results.push({ kind, file, skipped: true, reason: 'not-found', note: '加 --create 才新建' })
    continue
  }
  if (!existed && CREATE) {
    // 先建再轮换，保证走同一套权限/原子写
    const e = ensureTokenFile(file, { create: true })
    const r = rotateTokenFile(file)
    if (r.ok) {
      try { auditAccess({ a: 'token-rotate', via: 'cli', target: 'token/' + kind, note: 'fp:' + (e.fingerprint || 'none') + '->' + r.fingerprint, status: 200 }) } catch {}
      results.push({ kind, file, ok: true, created: true, fingerprint: r.fingerprint, oldFingerprint: e.fingerprint || null, posix: r.posix, mode: r.mode })
    } else results.push({ kind, file, ok: false, error: r.error })
    continue
  }
  const r = rotateTokenFile(file)
  if (!r.ok) { results.push({ kind, file, ok: false, error: r.error }); continue }
  try { auditAccess({ a: 'token-rotate', via: 'cli', target: 'token/' + kind, note: 'fp:' + (oldFp || 'unknown') + '->' + r.fingerprint, status: 200 }) } catch {}
  results.push({
    kind, file, ok: true, created: false, fingerprint: r.fingerprint, oldFingerprint: oldFp,
    rotatedAt: new Date().toISOString(), posix: r.posix, mode: r.mode,
    note: r.posix ? '旧 token 已失效；服务端热加载，无需重启' : 'Windows：0600 不生效，权限靠独立 OS 账号 + NTFS ACL；旧 token 已失效',
  })
}

const ok = results.every((x) => x.ok || x.skipped)
const out = { at: new Date().toISOString(), home: '<HOME>', target: TARGET, ok, results }
if (JSONOUT) console.log(JSON.stringify(out, null, 2))
else {
  console.log('token 轮换 · ' + out.at)
  for (const r of results) {
    if (r.skipped) console.log('  - ' + r.kind + '：跳过（' + r.reason + '）')
    else if (!r.ok) console.log('  ✗ ' + r.kind + '：失败 ' + (r.error || ''))
    else console.log('  ✓ ' + r.kind + '：' + (r.oldFingerprint || '无') + ' → ' + r.fingerprint + '（' + r.file + '）' + (r.posix ? '' : ' · Windows 0600 不生效'))
  }
  console.log(out.ok ? '完成：旧 token 立即失效（热加载，不用重启）；新 token 只存在文件里，没打印。' : '有失败项，见上。')
}
process.exitCode = ok ? 0 : 1
