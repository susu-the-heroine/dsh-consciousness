/**
 * H5 P2 收尾（2026-12-28）
 * =======================
 * 覆盖：
 *  - 面板 POST 来源校验：同源 Origin/Referer 放行；跨源 / null / file:// / 错端口 / 跨源 Referer 403；
 *    缺失 Origin 兼容放行；覆盖 identity/wants/action/bind/sea/create/quality/self/import 等写路由。
 *  - index.js 致命加载错误日志走 paths.HOME（通过 loadErrorFilePath/writeLoadError，不直接 homedir）。
 *  - index.js 开机预热按海遍历（listSeas、每海 1 轮、≤24 海、审计带 sea）。
 *  - spontaneous 全局口径 + 临时 HOME 不写真实 ~/.dsh。
 *  - fusion-wants-panel 的临时根断言不再绑死 'c2-test-isolation' 字面前缀。
 *
 * 隔离：临时 HOME + 临时 root（root 放 HOME/root 同真实布局）；子进程开头硬闸断言 homedir/root
 * 都在临时目录；父进程只 mkdtemp+spawn（并走 D1 helper）。
 */
if (!process.env.H5_CASE) await import('./helpers/test-isolation.mjs')
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const SELF = fileURLToPath(import.meta.url)
const WORK = fileURLToPath(new URL('..', import.meta.url))
const CASE = process.env.H5_CASE || ''

function runChildCase() {
  const base = mkdtempSync(join(tmpdir(), 'h5-test-'))
  const home = join(base, 'home')
  const root = join(home, 'root')
  mkdirSync(home, { recursive: true })
  mkdirSync(join(base, 'tmp'), { recursive: true })
  mkdirSync(root, { recursive: true })
  const env = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(DSH_|C2_|CONSCIOUSNESS_|SHITAI_|FUSE_|H5_)/.test(k)) continue
    env[k] = v
  }
  Object.assign(env, {
    USERPROFILE: home, HOME: home, TMP: join(base, 'tmp'), TEMP: join(base, 'tmp'),
    CONSCIOUSNESS_HOME: root, H5_CASE: 'h5', H5_TEMP_ROOT: base,
    C2_KERNEL: 'off', C2_FUSION_PANEL: '1', C2_PANEL_ACTIONS: '1',
    C2_NO_MONITOR: '1', C2_NO_WARM: '1', C2_NO_EMBED: '1',
  })
  try {
    const r = spawnSync(process.execPath, [SELF], { cwd: WORK, env, encoding: 'utf8', timeout: 90000 })
    const out = String(r.stdout || '') + '\n' + String(r.stderr || '')
    if (r.status !== 0) assert.fail(`H5 case 失败（status=${r.status}）：\n${out.slice(-2200)}`)
    const line = out.split(/\r?\n/).find((x) => x.startsWith('__H5__'))
    assert.ok(line, `H5 没输出结果：\n${out.slice(-1200)}`)
    return JSON.parse(line.slice('__H5__'.length))
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
}

async function childMain() {
  const base = String(process.env.H5_TEMP_ROOT || '')
  const home = String(process.env.USERPROFILE || process.env.HOME || '')
  const root = String(process.env.CONSCIOUSNESS_HOME || '')
  const under = (p) => p && base && resolve(p).toLowerCase().startsWith(resolve(base).toLowerCase())
  if (!base || !home || !root || !under(home) || !under(root) || !under(homedir())) {
    process.stderr.write('H5 隔离失败：HOME/root 不在临时目录下，拒绝运行\n')
    process.exit(2)
  }
  const http = await import('node:http')
  const { ensureSea } = await import('../lib/fusion-root.js')
  const { mountFusionPanel, panelOriginCheck } = await import('../lib/fusion-mount.js')
  const { loadErrorFilePath, writeLoadError } = await import('../lib/paths.js')
  const sp = await import('../lib/spontaneous.js')

  ensureSea(root, 'alpha', { name: '甲海' })
  const A = ensureSea(root, 'alpha', { name: '甲海' })
  const wantsFile = join(A.identity, 'wants.jsonl')
  const routes = []
  const ctx = { effect: (fn) => { fn(); return () => {} }, webServer: { register: (...rs) => { for (const r of rs.flat()) routes.push(r); return () => {} } } }
  mountFusionPanel(ctx, { root, env: { ...process.env, C2_FUSION_PANEL: '1', C2_PANEL_ACTIONS: '1' }, bootstrap: false })
  const byPath = new Map(); for (const r of routes) if (r.kind === 'exact' && r.path) byPath.set(r.path, r)
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url || '/', 'http://127.0.0.1'); const r = byPath.get(u.pathname)
    if (!r) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('nf'); return }
    Promise.resolve(r.handler(req, res)).catch((e) => { try { res.writeHead(500); res.end(String((e && e.message) || e)) } catch {} })
  })
  await new Promise((resolve2) => srv.listen(0, '127.0.0.1', resolve2))
  const baseUrl = 'http://127.0.0.1:' + srv.address().port
  const close = () => new Promise((r) => srv.close(r))

  const req = (method, path, body, headers = {}) => new Promise((resolve2, reject) => {
    const u = new URL(path, baseUrl)
    const data = body !== undefined ? JSON.stringify(body) : null
    const h = { ...(data ? { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(data)) } : {}), ...headers }
    const q = http.request({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, method, headers: h }, (res) => {
      let t = ''
      res.setEncoding('utf8')
      res.on('data', (c) => { t += c })
      res.on('end', () => { let j = null; try { j = JSON.parse(t) } catch {}; resolve2({ status: res.statusCode, t, j }) })
    })
    q.on('error', reject)
    if (data) q.write(data)
    q.end()
  })
  const wantsCount = () => { try { return readFileSync(wantsFile, 'utf8').trim().split(/\r?\n/).filter(Boolean).length } catch { return 0 } }

  const out = { case: 'h5', baseUrl }
  // 1) 缺失来源兼容 + 同源 Origin 放行 + 跨源/坏来源拒绝
  const rMiss = await req('POST', '/consciousness/home/api/wants?sea=alpha', { action: 'add', text: '缺来源也兼容' })
  const rSame = await req('POST', '/consciousness/home/api/wants?sea=alpha', { action: 'add', text: '同源 Origin 通过' }, { origin: baseUrl })
  const n1 = wantsCount()
  const rEvil = await req('POST', '/consciousness/home/api/wants?sea=alpha', { action: 'add', text: '跨源应拒' }, { origin: 'http://evil.example' })
  const rNull = await req('POST', '/consciousness/home/api/wants?sea=alpha', { action: 'add', text: 'null 应拒' }, { origin: 'null' })
  const rFile = await req('POST', '/consciousness/home/api/wants?sea=alpha', { action: 'add', text: 'file 应拒' }, { origin: 'file:///x' })
  const rPort = await req('POST', '/consciousness/home/api/wants?sea=alpha', { action: 'add', text: '错端口应拒' }, { origin: 'http://127.0.0.1:1' })
  const rRefEvil = await req('POST', '/consciousness/home/api/wants?sea=alpha', { action: 'add', text: '跨源referer应拒' }, { referer: 'http://evil.example/x' })
  const rRefSame = await req('POST', '/consciousness/home/api/wants?sea=alpha', { action: 'add', text: '同源referer通过' }, { referer: baseUrl + '/consciousness/home' })
  const rBoth = await req('POST', '/consciousness/home/api/wants?sea=alpha', { action: 'add', text: '坏 origin+好 referer 应拒' }, { origin: 'http://evil.example', referer: baseUrl + '/consciousness/home' })
  const n2 = wantsCount()
  out.origin = {
    miss: rMiss.status, same: rSame.status, evil: rEvil.status, null: rNull.status, file: rFile.status, port: rPort.status,
    refEvil: rRefEvil.status, refSame: rRefSame.status, both: rBoth.status,
    n1, n2, evilBody: rEvil.j,
  }
  // 2) 覆盖写路由：恶意 Origin 全 403，且不新增 wants
  const writePaths = [
    '/consciousness/home/api/wants?sea=alpha', '/consciousness/home/api/quality?sea=alpha',
    '/consciousness/home/api/self/write?sea=alpha', '/consciousness/home/api/identity/save?sea=alpha',
    '/consciousness/home/api/identity/evolve?sea=alpha', '/consciousness/home/api/identity/import?sea=alpha',
    '/consciousness/home/api/identity/export?sea=alpha', '/consciousness/home/api/card/action?sea=alpha',
    '/consciousness/home/api/proposals/create?sea=alpha', '/consciousness/home/api/bind?sea=alpha',
    '/consciousness/home/api/unbind?sea=alpha', '/consciousness/home/api/sea/create?sea=alpha',
  ]
  const beforeBad = wantsCount()
  const badStatus = {}
  for (const p of writePaths) {
    const r = await req('POST', p, {}, { origin: 'http://evil.example' })
    badStatus[p.split('?')[0].split('/').pop()] = r.status
  }
  out.badRoutes = { statuses: badStatus, wantsUnchanged: wantsCount() === beforeBad }

  // 3) panelOriginCheck 直查（无 Host 带来源必须拒；无来源兼容）
  out.check = {
    absent: panelOriginCheck({ headers: {} }).ok,
    same: panelOriginCheck({ headers: { host: '127.0.0.1:9', origin: 'http://127.0.0.1:9' } }).ok,
    evil: panelOriginCheck({ headers: { host: '127.0.0.1:9', origin: 'http://evil.example' } }).ok,
    noHostOrigin: panelOriginCheck({ headers: { origin: 'http://127.0.0.1:9' } }).ok,
    bad: panelOriginCheck({ headers: { host: '127.0.0.1:9', origin: 'null' } }).ok,
    refererSame: panelOriginCheck({ headers: { host: '127.0.0.1:9', referer: 'http://127.0.0.1:9/a' } }).ok,
    refererEvil: panelOriginCheck({ headers: { host: '127.0.0.1:9', referer: 'http://evil.example/a' } }).ok,
  }

  // 4) 致命加载错误日志：写临时 HOME（不写真实 ~/.dsh），内容可读
  const errPath = writeLoadError(new Error('h5-boom'))
  out.fatal = {
    path: errPath, expected: loadErrorFilePath(), exists: existsSync(errPath),
    underHome: resolve(errPath).toLowerCase().startsWith(resolve(home).toLowerCase()),
    text: errPath && existsSync(errPath) ? readFileSync(errPath, 'utf8').slice(0, 120) : '',
  }

  // 5) spontaneous 全局口径 + 临时 HOME
  const spSet = sp.setSpontaneousLevel('mid')
  out.spontaneous = {
    setOk: spSet.ok, level: sp.spontaneousLevel(), key: sp.spontaneousOf().key,
    file: existsSync(join(home, '.dsh', 'consciousness-spontaneous.json')),
    underHome: join(home, '.dsh', 'consciousness-spontaneous.json').toLowerCase().startsWith(resolve(home).toLowerCase()),
  }

  // 6) 清理
  await close()

  assert.equal(out.origin.miss, 200, '缺失 Origin 兼容放行')
  assert.equal(out.origin.same, 200, '同源 Origin 放行')
  assert.equal(out.origin.evil, 403, '跨源 Origin 403')
  assert.equal(out.origin.null, 403, 'Origin: null 403')
  assert.equal(out.origin.file, 403, 'file:// Origin 403')
  assert.equal(out.origin.port, 403, '错端口 Origin 403')
  assert.equal(out.origin.refEvil, 403, '跨源 Referer 403')
  assert.equal(out.origin.refSame, 200, '同源 Referer 放行')
  assert.equal(out.origin.both, 403, '坏 Origin + 好 Referer 仍拒')
  assert.equal(out.origin.n1, 2, '缺来源+同源两条落盘')
  assert.equal(out.origin.n2, 3, '同源 Referer 新增 1；恶意来源一条不落')
  assert.equal(out.origin.evilBody && out.origin.evilBody.ok, false)
  for (const [name, st] of Object.entries(out.badRoutes.statuses)) assert.equal(st, 403, `写路由 ${name} 恶意 Origin 应 403`)
  assert.equal(out.badRoutes.wantsUnchanged, true, '恶意写路由没有新增 wants')
  assert.equal(out.check.absent, true); assert.equal(out.check.same, true)
  assert.equal(out.check.evil, false); assert.equal(out.check.noHostOrigin, false); assert.equal(out.check.bad, false)
  assert.equal(out.check.refererSame, true); assert.equal(out.check.refererEvil, false)
  assert.ok(out.fatal.exists && out.fatal.underHome, '致命日志落临时 HOME')
  assert.equal(out.fatal.path, out.fatal.expected)
  assert.match(out.fatal.text, /h5-boom/)
  assert.equal(out.spontaneous.setOk, true)
  assert.equal(out.spontaneous.level, 'mid'); assert.equal(out.spontaneous.key, 'mid')
  assert.equal(out.spontaneous.file, true, 'spontaneous 写临时 HOME')

  process.stdout.write('__H5__' + JSON.stringify(out) + '\n')
}

if (CASE) {
  await childMain()
} else {
  test('H5 面板 POST 来源校验 + 致命日志临时 HOME + spontaneous 临时 HOME', () => {
    const r = runChildCase()
    assert.equal(r.origin.evil, 403)
    assert.equal(r.origin.same, 200)
    assert.equal(r.origin.miss, 200)
    assert.equal(r.badRoutes.wantsUnchanged, true)
    assert.equal(r.fatal.exists, true)
    assert.equal(r.spontaneous.key, 'mid')
  })

  test('H5 静态：index 致命日志/预热按海；fusion-mount 来源闸；spontaneous 全局口径；wants-panel 断言不脆', () => {
    const idx = readFileSync(join(WORK, 'index.js'), 'utf8')
    const mount = readFileSync(join(WORK, 'lib', 'fusion-mount.js'), 'utf8')
    const sp = readFileSync(join(WORK, 'lib', 'spontaneous.js'), 'utf8')
    const wantsTest = readFileSync(join(WORK, 'tests', 'fusion-wants-panel.mjs'), 'utf8')
    const entryTest = readFileSync(join(WORK, 'tests', 'fusion-entry-binding.mjs'), 'utf8')
    const paths = readFileSync(join(WORK, 'lib', 'paths.js'), 'utf8')
    assert.equal(idx.includes('homedir'), false, 'index 不应再直接 homedir')
    assert.equal(idx.includes('process.env.USERPROFILE'), false, 'index 不应直接读 USERPROFILE')
    assert.match(idx, /writeLoadError\(e\)/)
    assert.match(idx, /listSeas\(\)/)
    assert.match(idx, /for \(const sea of list\)/)
    assert.match(idx, /boot-warm-sea/)
    assert.match(idx, /getIndex\(sea, data\)/)
    assert.match(idx, /loadVectors\(sea\)/)
    assert.match(idx, /ids\.slice\(0, 24\)/)
    assert.match(mount, /panelOriginCheck\(req\)/)
    assert.match(mount, /cross-origin denied/)
    assert.match(mount, /entrySeaFor|panelOriginOk/)
    assert.match(sp, /全局（用户\/机器级）档位，不按识海分/)
    assert.ok(paths.includes("join(HOME, '.dsh', 'consciousness-load-error.txt')"))
    assert.equal(wantsTest.includes("includes('c2-test-isolation')"), false, 'wants-panel 不再绑死临时目录字面前缀')
    assert.match(wantsTest, /realLiveRoot\(\)/)
    assert.equal(entryTest.includes("includes('c2-test-isolation')"), false, 'entry-binding 不再绑死临时目录字面前缀')
    assert.match(entryTest, /realLiveRoot\(\)/)
  })
}
