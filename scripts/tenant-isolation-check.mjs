#!/usr/bin/env node
/**
 * tenant-isolation-check —— B 端「一客一部署 / 独立 OS 账号」自检（T-P2-13）
 * ==========================================================================
 *
 * 口径：识海不是多租户 SaaS，也不做 RBAC/SSO；B 端只有一个能落地的隔离形态：
 *   一客一部署 = 一个客户一个 OS 账号 + 一个 DSH profile + 一个数据根 + 一套 token/审计密钥。
 *
 * 用法：
 *   node scripts/tenant-isolation-check.mjs [--home <客户账号 home>] [--root <数据根>]
 *        [--expect-os-user <账号名>] [--other-home <另一个客户的 home>]... [--allow-outside-home] [--json]
 *
 * 查什么（全部只读、不读正文、不打印 token）：
 *   · 数据根在客户 home 内（默认严格；独立盘用 --allow-outside-home 显式放行并标 warning）；
 *   · 审计日志/密钥/锚点/检查点、token、mirror、backups、日志备份都在该 home 内；
 *   · 当前 OS 账号 / home 归属 / 环境变量 CONSCIOUSNESS_HOME / C2_LEGACY_HOME 没指到别处；
 *   · 给了 --other-home 时，数据根/token 不落在别的客户 home 里；
 *   · POSIX 上 token 与审计密钥 0600（无组/他用户位）；Windows 明说 0600 不生效，靠独立账号+NTFS ACL；
 *   · 可选 --expect-os-user：当前进程账号必须等于该客户账号。
 *
 * 退出码：0 通过（可带 warning）；1 有 fail。
 */
import { existsSync, lstatSync, statSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { chainPathsFor } from '../lib/audit-chain.js'

const argv = process.argv.slice(2)
const flag = (n) => { const i = argv.indexOf('--' + n); return i >= 0 ? (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true) : null }
const flags = (n) => { const out = []; for (let i = 0; i < argv.length; i++) if (argv[i] === '--' + n && argv[i + 1] && !argv[i + 1].startsWith('--')) out.push(argv[i + 1]); return out }
const JSONOUT = argv.includes('--json')
const ALLOW_OUTSIDE = argv.includes('--allow-outside-home')
const HOME_ARG = resolve(String(flag('home') || process.env.HOME || process.env.USERPROFILE || homedir()))
const ROOT_ARG = resolve(String(flag('root') || join(HOME_ARG, '.dsh', 'consciousness')))
const EXPECT_USER = String(flag('expect-os-user') || '')
const OTHER_HOMES = flags('other-home').map((x) => resolve(String(x)))
const IS_POSIX = process.platform !== 'win32'

const DSH = join(HOME_ARG, '.dsh')
const auditFile = join(DSH, 'consciousness-audit.log')
const chain = chainPathsFor(auditFile)
const paths = {
  root: ROOT_ARG,
  auditLog: auditFile,
  auditKey: chain.keyFile,
  auditAnchor: chain.anchor,
  auditCheckpoint: chain.checkpoint,
  auditLock: chain.lock,
  tokenSeaApi: join(DSH, 'consciousness-api-token'),
  tokenShihai: join(HOME_ARG, '.shihai', 'token'),
  mirror: join(DSH, 'consciousness-mirror'),
  backups: join(ROOT_ARG, 'backups'),
  logBackups: join(DSH, 'consciousness-log-backups'),
  legacyRoot: join(DSH, 'consciousness-seas'),
  legacyShitai: join(HOME_ARG, '.shitai'),
}
const inHome = (p, home = HOME_ARG) => {
  const a = resolve(home), b = resolve(p)
  const al = process.platform === 'win32' ? a.toLowerCase() : a
  const bl = process.platform === 'win32' ? b.toLowerCase() : b
  return bl === al || bl.startsWith(al + sep)
}
const inOther = (p) => OTHER_HOMES.some((h) => inHome(p, h))
const inRoot = (p) => {
  const a = resolve(ROOT_ARG), b = resolve(p)
  const al = process.platform === 'win32' ? a.toLowerCase() : a
  const bl = process.platform === 'win32' ? b.toLowerCase() : b
  return bl === al || bl.startsWith(al + sep)
}
const rel = (p) => { const r = relative(HOME_ARG, p); return r && !r.startsWith('..') ? '~/' + r.replace(/\\/g, '/') : p.replace(/\\/g, '/') }

let curUser = 'unknown'
try { curUser = String(userInfo().username || 'unknown') } catch {}
let actualHome = ''
try { actualHome = resolve(String(userInfo().homedir || homedir() || '')) } catch {}
const checks = []
const add = (id, ok, detail, level = ok ? 'ok' : 'fail') => checks.push({ id, ok: !!ok, level, detail: String(detail || '') })
const warn = (id, detail) => checks.push({ id, ok: true, level: 'warn', detail: String(detail || '') })

// 1) 账号 / home
add('home-exists', existsSync(HOME_ARG) && statSync(HOME_ARG).isDirectory(), '客户 home：' + rel(HOME_ARG) + '（' + (existsSync(HOME_ARG) ? '存在' : '不存在') + '）')
add('os-user', !EXPECT_USER || curUser === EXPECT_USER, '当前进程 OS 账号：' + curUser + (EXPECT_USER ? '；期望：' + EXPECT_USER : '；未指定 --expect-os-user'))
if (EXPECT_USER && actualHome && resolve(actualHome).toLowerCase() !== HOME_ARG.toLowerCase()) {
  add('login-home-matches', false, '当前登录账号 home=' + rel(actualHome) + ' 与 --home=' + rel(HOME_ARG) + ' 不一致（用错账号跑，或离线检查另一账号）')
} else add('login-home-matches', true, '当前登录账号 home 与 --home 一致' + (EXPECT_USER ? '' : '（未指定账号时仅作提示）'))

// 2) 数据根位置
const rootInHome = inHome(ROOT_ARG)
if (ALLOW_OUTSIDE && !rootInHome) warn('root-inside-home', '数据根不在客户 home 内（--allow-outside-home 放行）：' + rel(ROOT_ARG) + '；请确认该盘/目录只属于这个 OS 账号')
else add('root-inside-home', rootInHome, '数据根：' + rel(ROOT_ARG) + (rootInHome ? '（在客户 home 内）' : '（**不在客户 home 内**：一客一部署要求独立账号/独立根）'))
const rootLooks = existsSync(ROOT_ARG) && statSync(ROOT_ARG).isDirectory()
if (!rootLooks) warn('root-exists', '数据根还不存在（新部署/未初始化）：' + rel(ROOT_ARG))
else add('root-exists', true, '数据根存在')
add('root-not-other-tenant', !inOther(ROOT_ARG), '数据根没有落进其它客户 home' + (OTHER_HOMES.length ? '（对照 ' + OTHER_HOMES.length + ' 个）' : '（未传 --other-home）'))

// 3) 配套文件都在同一个 home
const rootRelated = new Set(['backups-in-home'])
for (const [id, p] of [
  ['audit-log-in-home', paths.auditLog], ['audit-key-in-home', paths.auditKey],
  ['audit-anchor-in-home', paths.auditAnchor], ['audit-checkpoint-in-home', paths.auditCheckpoint],
  ['token-sea-api-in-home', paths.tokenSeaApi], ['token-shihai-in-home', paths.tokenShihai],
  ['mirror-in-home', paths.mirror], ['backups-in-home', paths.backups],
  ['log-backups-in-home', paths.logBackups], ['legacy-root-in-home', paths.legacyRoot],
  ['legacy-shitai-in-home', paths.legacyShitai],
]) {
  const okLoc = (inHome(p) || (ALLOW_OUTSIDE && rootRelated.has(id) && inRoot(p))) && !inOther(p)
  add(id, okLoc, rel(p) + (okLoc ? '' : '（**在 home 外**）'))
}

// 4) 环境变量没把根指到别处
for (const k of ['CONSCIOUSNESS_HOME', 'C2_LEGACY_HOME']) {
  const v = String(process.env[k] || '').trim()
  if (!v) { add('env-' + k.toLowerCase(), true, k + ' 未设置（走默认 = 客户 home）'); continue }
  add('env-' + k.toLowerCase(), inHome(resolve(v)) && !inOther(resolve(v)), k + '=' + rel(resolve(v)) + (inHome(resolve(v)) ? '' : '（**不在客户 home 内**）'))
}

// 5) 权限：token / 审计密钥 0600（POSIX）；Windows 明说 0600 不生效
function modeCheck(id, file, label) {
  if (!existsSync(file)) { warn(id, label + ' 还不存在（首次启动/轮换时生成）'); return }
  let mode = null
  try { mode = statSync(file).mode & 0o777 } catch {}
  if (!IS_POSIX) { warn(id, label + '：Windows 上 Node 的 0600 不生效（实测 mode 666），实际靠独立 OS 账号 + 该用户目录 NTFS ACL；文件在 ' + rel(file)) ; return }
  const ok = mode != null && (mode & 0o077) === 0
  add(id, ok, label + ' mode=' + (mode == null ? '?' : mode.toString(8).padStart(3, '0')) + '（要求无组/他用户位）')
}
modeCheck('token-mode-sea-api', paths.tokenSeaApi, 'sea-api token')
modeCheck('token-mode-shihai', paths.tokenShihai, 'server token')
modeCheck('audit-key-mode', paths.auditKey, '审计 HMAC 密钥')

// 6) home 权限（POSIX 建议 0700；Windows 无此位）
if (IS_POSIX && existsSync(HOME_ARG)) {
  try {
    const m = statSync(HOME_ARG).mode & 0o077
    if (m !== 0) warn('home-mode', '客户 home 还有组/他用户位（mode ' + (statSync(HOME_ARG).mode & 0o777).toString(8) + '）；建议 chmod 700，别让同机别的账号读到')
    else add('home-mode', true, '客户 home mode 0700 内')
  } catch {}
} else warn('home-mode', IS_POSIX ? 'home 不存在，跳过权限位' : 'Windows：无 POSIX mode；靠独立 OS 账号 + NTFS ACL')

// 7) 独立性结论：核心路径两两不落在别的客户 home；数据根与 token 都在本 home
const coreKeys = ['root', 'auditLog', 'auditKey', 'tokenSeaApi', 'tokenShihai', 'mirror', 'backups']
const escaped = coreKeys.filter((k) => {
  const p = paths[k]
  const okLoc = inHome(p) || (ALLOW_OUTSIDE && (k === 'root' || k === 'backups') && inRoot(p))
  return !okLoc || inOther(p)
})
const failN = checks.filter((c) => c.level === 'fail').length
const warnN = checks.filter((c) => c.level === 'warn').length
const report = {
  at: new Date().toISOString(),
  ok: failN === 0,
  mode: 'one-customer-one-deployment',
  osUser: curUser,
  home: '<HOME>', root: '<ROOT>',
  isolation: { coreKeys, escaped, isolated: escaped.length === 0 && failN === 0 },
  summary: { ok: checks.filter((c) => c.level === 'ok').length, warn: warnN, fail: failN },
  checks,
  note: '识海不做多租户/RBAC/SSO；一客一部署 = 独立 OS 账号 + 独立 DSH profile/数据根/token/审计密钥。本检查只读；不代表 SOC2/HIPAA 等认证。',
}
if (JSONOUT) console.log(JSON.stringify(report, null, 2))
else {
  console.log('B 端隔离自检（一客一部署/独立 OS 账号）· ' + report.at)
  console.log('  账号：' + curUser + ' · home=' + report.home + ' · root=' + report.root + ' · 核心路径逃逸 ' + escaped.length + ' 项')
  for (const c of checks) console.log('  ' + (c.level === 'fail' ? '✗' : c.level === 'warn' ? '!' : '✓') + ' ' + c.id + '：' + c.detail)
  console.log(report.ok ? '结果：通过（' + report.summary.ok + ' 过 / ' + warnN + ' 提醒 / 0 不过）· 仅' + (IS_POSIX ? ' POSIX 权限位' : ' Windows 账号+ACL') + '口径' : '结果：不通过（' + failN + ' 项）——先做到一客一 OS 账号/独立 home/独立根')
}
process.exitCode = report.ok ? 0 : 1
