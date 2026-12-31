/** T-P2-13：回环/403 边界 + token 权限/轮换 + B 端一客一部署独立 OS 账号（tenant-isolation-check）。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { isLoopbackAddress, isLoopbackRequest, ensureTokenFile, rotateTokenFile, createTokenWatcher, authOk, bearerOf, tokenFingerprint } from '../lib/api-guard.js'
import { appendAuditRecord, verifyAuditChain, readAuditRecords } from '../lib/audit-chain.js'
import { TEST_HOME, childEnv } from './helpers/test-isolation.mjs'

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const POSIX = process.platform !== 'win32'
const envBase = { ...childEnv({ home: TEST_HOME }), HOME: TEST_HOME, USERPROFILE: TEST_HOME }

test('T-P2-13 边界：非回环 403 判定（IPv4/IPv6/映射/空）；token 0600(POSIX)+轮换+热加载；旧 token 失效', () => {
  // 回环判定
  for (const a of ['127.0.0.1', '127.8.9.10', '::1', '::ffff:127.0.0.1', '0:0:0:0:0:0:0:1']) assert.equal(isLoopbackAddress(a), true, a + ' 应算回环')
  for (const a of ['', '10.0.0.5', '192.168.1.2', '::ffff:10.0.0.5', '8.8.8.8', 'localhost', '::2']) assert.equal(isLoopbackAddress(a), false, a + ' 不应算回环')
  assert.equal(isLoopbackRequest({ socket: { remoteAddress: '127.0.0.1' } }), true)
  assert.equal(isLoopbackRequest({ socket: { remoteAddress: '10.1.2.3' } }), false)
  assert.equal(isLoopbackRequest({}), false)

  // token 文件：自动生成 0600
  const f = join(TEST_HOME, 'tok', 'token')
  const e = ensureTokenFile(f)
  assert.equal(e.created, true)
  assert.match(e.token, /^[0-9a-f]{48}$/)
  assert.equal(readFileSync(f, 'utf8').trim(), e.token)
  assert.equal(e.posix, POSIX)
  if (POSIX) assert.equal(statSync(f).mode & 0o077, 0, 'token 应 0600')
  else assert.equal(e.mode, '666', 'Windows 上 0600 不生效（靠独立账号+ACL）；file 里实测 mode=666')
  // 老文件权限过宽 → ensure 时收紧（POSIX）
  if (POSIX) {
    chmodSync(f, 0o644)
    ensureTokenFile(f)
    assert.equal(statSync(f).mode & 0o077, 0, 'ensureTokenFile 应收紧已有 token 权限')
  }
  // authOk：Bearer / 兼容头 / 错 token / 空
  assert.equal(authOk({ headers: { authorization: 'Bearer ' + e.token } }, e.token), true)
  assert.equal(authOk({ headers: { 'x-sea-token': e.token } }, e.token), true)
  assert.equal(authOk({ headers: { authorization: 'Bearer ' + e.token } }, e.token, { allowCustomHeader: false }), true)
  assert.equal(authOk({ headers: { 'x-sea-token': e.token } }, e.token, { allowCustomHeader: false }), false)
  assert.equal(authOk({ headers: { authorization: 'Bearer wrong' } }, e.token), false)
  assert.equal(authOk({ headers: {} }, e.token), false)
  assert.equal(bearerOf({ headers: { authorization: 'Bearer abc' } }), 'abc')

  // 轮换：新 token 不同、旧 token 立即失效、watcher 热加载
  const w = createTokenWatcher(f, { initial: e.token })
  assert.equal(w.current(), e.token)
  const r = rotateTokenFile(f)
  assert.equal(r.ok, true)
  const tok2 = readFileSync(f, 'utf8').trim()
  assert.notEqual(tok2, e.token)
  assert.equal(r.fingerprint, tokenFingerprint(tok2))
  assert.equal(authOk({ headers: { authorization: 'Bearer ' + e.token } }, w.current()), false, '旧 token 应失效')
  assert.equal(authOk({ headers: { authorization: 'Bearer ' + tok2 } }, w.current()), true, '新 token 应被热加载')
  if (POSIX) assert.equal(statSync(f).mode & 0o077, 0, '轮换后 token 仍应 0600')

  // 轮换 CLI：sea-api + shihai 两个文件；不打印 token；审计记 token-rotate；链通
  const home = mkdtempSync(join(TEST_HOME, 'rot-'))
  mkdirSync(join(home, '.dsh'), { recursive: true }); mkdirSync(join(home, '.shihai'), { recursive: true })
  const apiFile = join(home, '.dsh', 'consciousness-api-token')
  const shFile = join(home, '.shihai', 'token')
  const oldA = ensureTokenFile(apiFile).token
  const oldS = ensureTokenFile(shFile).token
  const rr = spawnSync(process.execPath, ['scripts/rotate-token.mjs', '--home', home, '--target', 'all', '--json'], { cwd: REPO, encoding: 'utf8', env: { ...childEnv({ home }), HOME: home, USERPROFILE: home } })
  assert.equal(rr.status, 0, rr.stdout + rr.stderr)
  const rj = JSON.parse(rr.stdout)
  assert.equal(rj.ok, true)
  assert.equal(rj.results.length, 2)
  const newA = readFileSync(apiFile, 'utf8').trim()
  const newS = readFileSync(shFile, 'utf8').trim()
  assert.notEqual(newA, oldA); assert.notEqual(newS, oldS)
  assert.ok(!rr.stdout.includes(oldA) && !rr.stdout.includes(newA) && !rr.stdout.includes(oldS) && !rr.stdout.includes(newS), '轮换输出不应含 token 原文')
  const auditFile = join(home, '.dsh', 'consciousness-audit.log')
  const rows = readAuditRecords({ file: auditFile })
  assert.equal(rows.filter((x) => x.k === 'access' && x.a === 'token-rotate').length, 2, '两次轮换应各记一条 token-rotate')
  assert.ok(!JSON.stringify(rows).includes(newA) && !JSON.stringify(rows).includes(newS))
  const rv = verifyAuditChain({ file: auditFile, env: {} })
  assert.equal(rv.ok, true, JSON.stringify(rv.problems))
})

test('T-P2-13 B 端：一客一部署独立 OS 账号自检——两个租户分别通过；共享根/别的客户 home/错账号被拒', () => {
  const mkTenant = (name) => {
    const home = mkdtempSync(join(TEST_HOME, 'tenant-' + name + '-'))
    const root = join(home, '.dsh', 'consciousness')
    mkdirSync(join(root, 'seas', 'main', 'raw'), { recursive: true })
    mkdirSync(join(root, 'backups', 'main'), { recursive: true })
    mkdirSync(join(home, '.dsh', 'consciousness-mirror', 'main'), { recursive: true })
    // token + 审计链 + 密钥都在本 home
    ensureTokenFile(join(home, '.dsh', 'consciousness-api-token'))
    appendAuditRecord({ file: join(home, '.dsh', 'consciousness-audit.log'), env: {}, now: Date.now(), record: { t: Date.now(), k: 'tenant-boot', name } })
    return { home, root }
  }
  const A = mkTenant('a')
  const B = mkTenant('b')
  const run = (args, home) => spawnSync(process.execPath, ['scripts/tenant-isolation-check.mjs', ...args, '--json'], { cwd: REPO, encoding: 'utf8', env: { ...childEnv({ home }), HOME: home, USERPROFILE: home } })

  // A 单独：通过（Windows 上权限位只 warn；POSIX 上 token/key 0600 应过）
  const ra = run(['--home', A.home, '--root', A.root], A.home)
  assert.equal(ra.status, 0, ra.stdout + ra.stderr)
  const ja = JSON.parse(ra.stdout)
  assert.equal(ja.ok, true)
  assert.equal(ja.mode, 'one-customer-one-deployment')
  assert.equal(ja.isolation.isolated, true)
  assert.deepEqual(ja.isolation.escaped, [])
  assert.ok(ja.checks.some((c) => c.id === 'root-inside-home' && c.ok))
  assert.ok(ja.checks.some((c) => c.id === 'token-mode-sea-api'))
  assert.ok(ja.checks.some((c) => c.id === 'audit-key-mode'))
  if (POSIX) {
    assert.ok(ja.checks.find((c) => c.id === 'token-mode-sea-api').ok, 'POSIX 上 token 应过 0600')
    assert.ok(ja.checks.find((c) => c.id === 'audit-key-mode').ok, 'POSIX 上审计密钥应过 0600')
  } else {
    assert.equal(ja.checks.find((c) => c.id === 'token-mode-sea-api').level, 'warn', 'Windows 上应如实 warn 0600 不生效')
    assert.ok(/NTFS|ACL|0600/.test(ja.checks.find((c) => c.id === 'token-mode-sea-api').detail))
  }
  // 带 --other-home：不落进别的客户 home
  const rab = run(['--home', A.home, '--root', A.root, '--other-home', B.home], A.home)
  assert.equal(rab.status, 0, rab.stdout)
  assert.equal(JSON.parse(rab.stdout).ok, true)
  // B 也通过
  const rb = run(['--home', B.home, '--root', B.root, '--other-home', A.home], B.home)
  assert.equal(rb.status, 0, rb.stdout + rb.stderr)
  assert.equal(JSON.parse(rb.stdout).ok, true)

  // 共享根（不在客户 home 内）→ 拒
  const shared = mkdtempSync(join(TEST_HOME, 'shared-root-'))
  mkdirSync(join(shared, 'seas'), { recursive: true }); mkdirSync(join(shared, 'backups'), { recursive: true })
  const rs = run(['--home', A.home, '--root', shared], A.home)
  assert.equal(rs.status, 1, rs.stdout)
  const js = JSON.parse(rs.stdout)
  assert.equal(js.ok, false)
  assert.ok(js.checks.some((c) => c.id === 'root-inside-home' && c.level === 'fail'))
  assert.ok(js.isolation.escaped.includes('root'))
  // 显式 --allow-outside-home（独立盘场景）→ 放行但标 warning
  const rsa = run(['--home', A.home, '--root', shared, '--allow-outside-home'], A.home)
  assert.equal(rsa.status, 0, rsa.stdout)
  const jsa = JSON.parse(rsa.stdout)
  assert.equal(jsa.ok, true)
  assert.equal(jsa.checks.find((c) => c.id === 'root-inside-home').level, 'warn')
  // 账号不符（给了 --expect-os-user 但不是当前账号）→ 拒
  const rw = run(['--home', A.home, '--root', A.root, '--expect-os-user', 'definitely-not-this-account-tp213'], A.home)
  assert.equal(rw.status, 1, rw.stdout)
  assert.ok(JSON.parse(rw.stdout).checks.some((c) => c.id === 'os-user' && c.level === 'fail'))
})
