/** T-P2-13：访问/导出进审计——导出、检索、路由、工具、独立 API；不落正文/查询词/令牌；token 轮换热加载；非回环 403。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { verifyAuditChain, readAuditRecords } from '../lib/audit-chain.js'
import { withAccessAudit, wrapToolForAudit, auditToolAccess, auditDeleteAccess } from '../lib/access-audit.js'
import { tokenFingerprint } from '../lib/api-guard.js'
import { TEST_HOME, childEnv } from './helpers/test-isolation.mjs'

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const AUDIT = join(TEST_HOME, '.dsh', 'consciousness-audit.log')
const accessRows = () => readAuditRecords({ file: AUDIT }).filter((r) => r.k === 'access')
const lastAccess = () => accessRows().slice(-1)[0] || null
const auditRaw = () => { try { return readFileSync(AUDIT, 'utf8') } catch { return '' } }

function fakeRes() {
  const o = { status: 0, headers: {}, body: '', writeHead(c, h) { o.status = Number(c) || 0; o.headers = h || {} }, end(b) { if (b) o.body += String(b) } }
  return o
}

test('T-P2-13 访问审计：导出 / 检索 / 路由 / 工具 都进链，不落正文、标题、查询词、会话 id', async () => {
  const root = join(TEST_HOME, '.dsh', 'consciousness')
  mkdirSync(join(root, 'seas', 'main'), { recursive: true })
  const SECRET_TITLE = '绝密标题-紫薯团子-TP213'
  const SECRET_TEXT = '绝密正文-青禾旧港77号-TP213'
  const SECRET_Q = '秘密查询词-晚风信箱-TP213'
  writeFileSync(join(root, 'seas', 'main', 'data.json'), JSON.stringify({
    points: [
      { id: 1, title: SECRET_TITLE, text: SECRET_TEXT, kind: 'fact', born: 1700000000000 },
      { id: 2, title: '第二条', text: '普通正文', kind: 'fact', born: 1700000001000 },
      { id: 3, title: 'already-dead', text: 'x', kind: 'fact', dead: true },
    ],
    edges: [],
  }), 'utf8')
  // 模块导入时新根还空着 → 活动根指在旧根；数据写上后刷新一次活动根（与真实启动顺序一致）。
  const { refreshActiveRoot } = await import('../lib/paths.js')
  refreshActiveRoot()

  // 1) 导出（memory_export 走的 exportMirror）
  const { exportMirror } = await import('../lib/mirror-export.js')
  const ex = exportMirror('main', { strong: false })
  assert.equal(ex.ok, true, ex.err)
  const er = lastAccess()
  assert.equal(er.a, 'export')
  assert.equal(er.sea, 'main')
  assert.equal(er.n, 2)
  assert.equal(er.target, 'mirror/main')
  assert.match(er.sha, /^[0-9a-f]{16}$/)
  assert.ok(!JSON.stringify(er).includes(SECRET_TITLE) && !JSON.stringify(er).includes(SECRET_TEXT), '导出访问审计带了正文/标题')

  // 2) 检索（logSearch 自动落 access）
  const { logSearch } = await import('../lib/searchlog.js')
  logSearch({ sea: 'main', query: SECRET_Q, tier: 'high', limit: 5, results: [{ id: 7, title: SECRET_TITLE, score: 0.9 }, { id: 8, title: 'x', score: 0.5 }], src: 'tool' })
  const sr = lastAccess()
  assert.equal(sr.a, 'search')
  assert.deepEqual(sr.ids, [7, 8])
  assert.equal(sr.n, 2)
  assert.match(sr.qh, /^[0-9a-f]{12}$/)
  assert.equal(sr.qLen, [...SECRET_Q].length)
  assert.ok(!JSON.stringify(sr).includes(SECRET_Q) && !JSON.stringify(sr).includes(SECRET_TITLE))

  // 3) 路由包装：读/删/非回环；轮询与静态资源不记
  const makeSpec = (path, fn) => withAccessAudit({ kind: 'exact', path, handler: fn }, { via: 'route' })
  const before = accessRows().length
  const reqRead = { url: '/consciousness/story-data?sea=main', method: 'GET', socket: { remoteAddress: '127.0.0.1' }, headers: {} }
  const resRead = fakeRes()
  await makeSpec('/consciousness/story-data', async (_q, s) => { s.writeHead(200, {}); s.end('{"ok":true}') }).handler(reqRead, resRead)
  assert.equal(resRead.status, 200)
  assert.equal(accessRows().length, before + 1)
  const rr = lastAccess()
  assert.equal(rr.a, 'read'); assert.equal(rr.path, '/consciousness/story-data'); assert.equal(rr.sea, 'main'); assert.equal(rr.status, 200); assert.equal(rr.peer, 'loopback')
  await makeSpec('/consciousness/delete', async (_q, s) => { s.writeHead(200, {}); s.end('{"ok":true}') }).handler({ url: '/consciousness/delete?sea=main', method: 'POST', socket: { remoteAddress: '127.0.0.1' }, headers: {} }, fakeRes())
  const dr = lastAccess()
  assert.equal(dr.a, 'delete'); assert.equal(dr.path, '/consciousness/delete'); assert.equal(dr.status, 200)
  // 非回环 403 → denied + peer
  await makeSpec('/consciousness/delete', async (_q, s) => { s.writeHead(403, {}); s.end('{"ok":false}') }).handler({ url: '/consciousness/delete?sea=main', method: 'POST', socket: { remoteAddress: '10.9.8.7' }, headers: {} }, fakeRes())
  const dn = lastAccess()
  assert.equal(dn.status, 403); assert.equal(dn.denied, true); assert.equal(dn.peer, '10.9.8.7')
  // 旧星图页 / 新面板数据 js 记 read；轮询/静态不记
  const n0 = accessRows().length
  await makeSpec('/consciousness', async (_q, s) => { s.writeHead(200, {}); s.end('html') }).handler({ url: '/consciousness?sea=main', method: 'GET', socket: { remoteAddress: '127.0.0.1' }, headers: {} }, fakeRes())
  assert.equal(lastAccess().a, 'read')
  await makeSpec('/consciousness/home/real-v04-data.js', async (_q, s) => { s.writeHead(200, {}); s.end('js') }).handler({ url: '/consciousness/home/real-v04-data.js?sea=main', method: 'GET', socket: { remoteAddress: '127.0.0.1' }, headers: {} }, fakeRes())
  assert.equal(lastAccess().a, 'read'); assert.equal(lastAccess().path, '/consciousness/home/real-v04-data.js')
  const n1 = accessRows().length
  await makeSpec('/consciousness/body-tick', async (_q, s) => { s.writeHead(200, {}); s.end('x') }).handler({ url: '/consciousness/body-tick', method: 'POST', socket: { remoteAddress: '127.0.0.1' }, headers: {} }, fakeRes())
  await makeSpec('/consciousness/home/v04-shell.js', async (_q, s) => { s.writeHead(200, {}); s.end('x') }).handler({ url: '/consciousness/home/v04-shell.js', method: 'GET', socket: { remoteAddress: '127.0.0.1' }, headers: {} }, fakeRes())
  assert.equal(accessRows().length, n1, '轮询/静态资源不该记访问审计')

  // 4) 工具包装：memory_list 记 read/list + ids；会话 id 只留短哈希；search/export 不重复记
  const listTool = wrapToolForAudit({ name: 'memory_list', execute: async () => ({ ok: true, items: [{ id: 11 }, { id: 12 }], count: 2 }) }, { via: 'tool' })
  const SID = 'sess-secret-tp213-abc'
  await listTool.execute({ sea: 'main' }, { sessionId: SID })
  const lr = lastAccess()
  assert.equal(lr.a, 'list'); assert.equal(lr.tool, 'memory_list'); assert.deepEqual(lr.ids, [11, 12]); assert.equal(lr.n, 2)
  assert.ok(lr.who.includes('sid:') && !lr.who.includes(SID), '会话 id 不能原样进审计：' + lr.who)
  assert.ok(!auditRaw().includes(SID))
  const searchToolObj = { name: 'memory_search', execute: async () => ({ ok: true }) }
  assert.equal(wrapToolForAudit(searchToolObj), searchToolObj, 'memory_search 由 logSearch 记，不再包一层')
  auditToolAccess({ name: 'memory_import', args: { sea: 'main', to: 'newsea' }, result: { ok: true, n: 2 } })
  const ir = lastAccess()
  assert.equal(ir.a, 'import'); assert.equal(ir.target, 'sea/newsea'); assert.equal(ir.n, 2)
  auditDeleteAccess({ sea: 'main', ids: [1, 2], n: 2, target: 'dead', via: 'route' })
  const delr = lastAccess()
  assert.equal(delr.a, 'delete'); assert.deepEqual(delr.ids, [1, 2])

  // 5) 不得有明文
  const raw = auditRaw()
  for (const s of [SECRET_TITLE, SECRET_TEXT, SECRET_Q]) assert.ok(!raw.includes(s), '审计里出现明文：' + s)
  // 链仍然通
  const v = verifyAuditChain({ file: AUDIT, env: process.env })
  assert.equal(v.ok, true, JSON.stringify(v.problems))
})

test('T-P2-13 独立 API：非回环 403 / 坏 token 401 / 读进审计；token 轮换后旧 token 立即失效（热加载）', async () => {
  const mod = await import('../bin/sea-api.mjs')
  const { handler } = mod
  const tokenFile = join(TEST_HOME, '.dsh', 'consciousness-api-token')
  assert.ok(existsSync(tokenFile), 'token 文件没建')
  const tok1 = readFileSync(tokenFile, 'utf8').trim()
  assert.match(tok1, /^[0-9a-f]{48}$/)
  if (process.platform !== 'win32') {
    const st = await import('node:fs').then((m) => m.statSync(tokenFile))
    assert.equal(st.mode & 0o077, 0, 'token 文件 POSIX 应 0600')
  }
  const call = async ({ method = 'GET', url = '/', token = '', remote = '127.0.0.1' }) => {
    const req = { method, url, headers: token ? { authorization: 'Bearer ' + token } : {}, socket: { remoteAddress: remote } }
    const res = fakeRes()
    await handler(req, res)
    return res
  }
  // 非回环：即使带对 token 也 403，并进审计（peer 记来源，不记 token）
  const r403 = await call({ url: '/memories?sea=main', token: tok1, remote: '10.1.2.3' })
  assert.equal(r403.status, 403)
  const d403 = lastAccess()
  assert.equal(d403.a, 'denied'); assert.equal(d403.reason, 'non-loopback'); assert.equal(d403.peer, '10.1.2.3'); assert.equal(d403.status, 403)
  // 回环但没 token：401
  const r401 = await call({ url: '/memories?sea=main' })
  assert.equal(r401.status, 401)
  const d401 = lastAccess()
  assert.equal(d401.a, 'denied'); assert.equal(d401.reason, 'bad-token'); assert.equal(d401.status, 401); assert.equal(d401.peer, 'loopback')
  // 回环 + 对 token：200，读进审计（n/ids，不落正文）
  const r200 = await call({ url: '/memories?sea=main&limit=10', token: tok1 })
  assert.equal(r200.status, 200)
  const body = JSON.parse(r200.body)
  assert.equal(body.ok, true)
  assert.equal(body.result.items.length, 2)
  const rd = lastAccess()
  assert.equal(rd.a, 'read'); assert.equal(rd.sea, 'main'); assert.equal(rd.n, 2); assert.deepEqual(rd.ids, [1, 2]); assert.equal(rd.path, '/memories')
  assert.ok(!JSON.stringify(rd).includes('绝密标题'))
  // 轮换 token（CLI）；不打印 token；指纹对得上；旧 token 失效、新 token 可用
  await new Promise((r) => setTimeout(r, 30))
  const rot = spawnSync(process.execPath, ['scripts/rotate-token.mjs', '--home', TEST_HOME, '--target', 'sea-api', '--json'], { cwd: REPO, encoding: 'utf8', env: childEnv({ home: TEST_HOME }) })
  assert.equal(rot.status, 0, rot.stdout + rot.stderr)
  const rj = JSON.parse(rot.stdout)
  assert.equal(rj.ok, true)
  const r0 = rj.results.find((x) => x.kind === 'sea-api')
  assert.equal(r0.ok, true)
  const tok2 = readFileSync(tokenFile, 'utf8').trim()
  assert.notEqual(tok2, tok1, '轮换后 token 没变')
  assert.equal(r0.fingerprint, tokenFingerprint(tok2), '输出指纹应对应新 token')
  assert.ok(!rot.stdout.includes(tok1) && !rot.stdout.includes(tok2), '轮换 CLI 不应打印 token')
  const old = await call({ url: '/memories?sea=main', token: tok1 })
  assert.equal(old.status, 401, '旧 token 应立即失效（热加载）')
  const fresh = await call({ url: '/memories?sea=main', token: tok2 })
  assert.equal(fresh.status, 200, '新 token 应立即生效（热加载）')
  // 轮换事件进审计
  const rotRows = accessRows().filter((r) => r.a === 'token-rotate')
  assert.ok(rotRows.length >= 1, 'token 轮换没进访问审计')
  assert.ok(!JSON.stringify(rotRows).includes(tok1) && !JSON.stringify(rotRows).includes(tok2))
  // 链仍通
  const v = verifyAuditChain({ file: AUDIT, env: process.env })
  assert.equal(v.ok, true, JSON.stringify(v.problems))
})
