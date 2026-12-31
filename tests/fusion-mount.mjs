/** 新面板挂载（v0.4）+ 默认开/关 + 自动 bootstrap 接线（2026-12-28）。
 * 全用临时根/临时 HOME；不读真 HOME、不写 live。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync, readFileSync, existsSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { ensureLayout, layout, writeJsonAtomic } from '../lib/fusion-root.js'
import { handlePanelRequest, mountFusionPanel, FUSION_PANEL_ROUTES, panelHtml } from '../lib/fusion-mount.js'
import { refreshActiveRoot, SEAS_DIR, USING_NEW_ROOT, ROOT_SOURCE } from '../lib/paths.js'

const temp = () => mkdtempSync(join(tmpdir(), 'fusion-mount-'))
const RESET_ROOT = join(tmpdir(), 'c2-mount-reset-nonexistent-' + process.pid)
const resetActiveRoot = () => refreshActiveRoot({ ...process.env, CONSCIOUSNESS_HOME: RESET_ROOT })
function seed(root) {
  const l = ensureLayout(root)
  writeJsonAtomic(join(l.evidence, 'data.json'), { points: [{ id: 1, title: '卡1', text: '正文1', strength: 9, evidenceRef: { file: '2026-12-27.jsonl', line: 1 } }], edges: [] })
  writeJsonAtomic(join(l.identity, 'identity.json'), { version: 2, name: '阿甲', relationship: '', boundaries: [], goals: [] })
  writeJsonAtomic(join(l.identity, 'persona.json'), { text: '人格档' })
  writeFileSync(join(l.identity, 'self.jsonl'), JSON.stringify({ id: 's1', text: '自述', selfAt: '2026-12-27T00:00:00Z' }) + '\n')
  writeFileSync(join(l.identity, 'narrative.jsonl'), JSON.stringify({ at: '2026-12-27T00:00:00Z', text: '叙事' }) + '\n')
  writeFileSync(join(l.raw, '2026-12-27.jsonl'), JSON.stringify({ at: '2026-12-27T00:00:00Z', who: 'user', text: '原话', hash: 'h' }) + '\n')
}
function envFor(home, extra = {}) {
  const env = { ...process.env, USERPROFILE: home, HOME: home, CONSCIOUSNESS_HOME: '', C2_FUSION_PANEL: '' }
  delete env.C2_AUTO_BOOTSTRAP
  delete env.C2_INSTALL_SAMPLES
  return { ...env, ...extra }
}
function seedOldUser(home, { ageMs = 120000 } = {}) {
  const oldRoot = join(home, '.dsh', 'consciousness-seas')
  const oldId = join(home, '.shitai')
  writeJsonAtomic(join(oldRoot, 'main', 'data.json'), { points: [{ id: 1, title: '老用户卡', text: 'x', born: 1700000000000 }], edges: [] })
  writeJsonAtomic(join(oldRoot, 'main', 'meta.json'), { name: '主识海' })
  writeJsonAtomic(join(oldId, 'identity.json'), { version: 2, name: '老用户胎', relationship: '并肩' })
  writeFileSync(join(oldId, 'persona.json'), JSON.stringify({ text: '老用户人格' }), 'utf8')
  if (ageMs > 0) {
    const t = new Date(Date.now() - ageMs)
    for (const p of [join(oldRoot, 'main', 'data.json'), join(oldRoot, 'main', 'meta.json'), join(oldId, 'identity.json'), join(oldId, 'persona.json')]) {
      try { utimesSync(p, t, t) } catch {}
    }
  }
  return { oldRoot, oldId, newRoot: join(home, '.dsh', 'consciousness') }
}

test('handlePanelRequest: v0.4 页 + <base> 注入 + JSON 端点；404 shape', () => {
  const root = temp()
  try {
    seed(root)
    const page = handlePanelRequest(root, '/consciousness/home')
    assert.equal(page.status, 200)
    assert.match(page.body, /<title>识海<\/title>/)
    assert.ok(page.body.includes('<base href="/consciousness/home/">'), '要注入 <base> 让相对脚本/接口解析到 /consciousness/home/*')
    assert.ok(page.body.includes('data-view="overview"'), '应是 v0.4 总览页')
    const slash = handlePanelRequest(root, '/consciousness/home/?sea=main')
    assert.equal(slash.status, 200)
    assert.ok(slash.body.includes('<base href="/consciousness/home/">'))
    const st = handlePanelRequest(root, '/consciousness/panel/state')
    assert.equal(st.status, 200)
    const s = JSON.parse(st.body)
    assert.equal(s.counts.total, 1)
    assert.equal(s.migration.done, true)
    assert.equal(s.conservation.runtime, 'not_connected')
    const cards = JSON.parse(handlePanelRequest(root, '/consciousness/panel/cards?limit=1').body)
    assert.equal(cards.returned, 1)
    const c = JSON.parse(handlePanelRequest(root, '/consciousness/panel/card?id=1').body)
    assert.equal(c.found, true)
    assert.equal(c.card.title, '卡1')
    const ident = JSON.parse(handlePanelRequest(root, '/consciousness/panel/identity').body)
    assert.equal(ident.identity.name, '阿甲')
    assert.ok(ident.autobiography.chars > 0)
    const ex = JSON.parse(handlePanelRequest(root, '/consciousness/panel/raw?file=2026-12-27.jsonl&line=1').body)
    assert.equal(ex.found, true)
    assert.equal(handlePanelRequest(root, '/consciousness/panel/nope').status, 404)
    assert.equal(handlePanelRequest(root, '/consciousness/home/data.js').status, 404, '纯函数只接页面/接口；资产路由在 mount 里')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('panelHtml: 注入 <base>；已存在 base 时不重复注入', () => {
  const root = temp()
  try {
    seed(root)
    const h = panelHtml(root, 'main')
    assert.equal((h.match(/<base\s/gi) || []).length, 1)
    assert.ok(h.includes('<base href="/consciousness/home/">'))
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('面板搜索：按传入 root 读（不再读进程级 SEAS_DIR）；deferred 时默认新根缺数据只读回退旧根；非法海名回空', () => {
  const root = temp(); const other = temp(); const home = temp()
  const oldEnv = { USERPROFILE: process.env.USERPROFILE, HOME: process.env.HOME, CONSCIOUSNESS_HOME: process.env.CONSCIOUSNESS_HOME }
  try {
    seed(root)
    ensureLayout(other)
    writeJsonAtomic(join(other, 'seas', 'alpha', 'data.json'), { points: [{ id: 1, title: '别的根甲卡', text: '只该从传入 root 读' }], edges: [] })
    const r1 = JSON.parse(handlePanelRequest(root, '/consciousness/home/api/search?sea=main&q=' + encodeURIComponent('卡1')).body)
    assert.ok(r1.results.some((x) => x.title === '卡1'), '传入 root 的 main 能搜到')
    const r2 = JSON.parse(handlePanelRequest(other, '/consciousness/home/api/search?sea=alpha&q=' + encodeURIComponent('甲卡')).body)
    assert.ok(r2.results.some((x) => x.title === '别的根甲卡'), '传入别的 root 时按那个 root 读（不读进程级 SEAS_DIR）')
    assert.ok(!r2.results.some((x) => x.title === '卡1'), '不能串到进程级根')
    const bad = JSON.parse(handlePanelRequest(root, '/consciousness/home/api/search?sea=..%2Fx&q=x').body)
    assert.equal(bad.results.length, 0, '非法海名回空')

    // deferred：默认新根不存在、旧根有数据 → 传默认新根也能只读回退旧根
    process.env.USERPROFILE = home; process.env.HOME = home; delete process.env.CONSCIOUSNESS_HOME
    writeJsonAtomic(join(home, '.dsh', 'consciousness-seas', 'main', 'data.json'), { points: [{ id: 1, title: '旧根搜索卡', text: 'deferred 也能搜到' }], edges: [] })
    const r3 = JSON.parse(handlePanelRequest(join(home, '.dsh', 'consciousness'), '/consciousness/home/api/search?sea=main&q=' + encodeURIComponent('旧根搜索')).body)
    assert.ok(r3.results.some((x) => x.title === '旧根搜索卡'), 'deferred 时面板搜索回退旧根')
  } finally {
    for (const [k, v] of Object.entries(oldEnv)) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
    resetActiveRoot()
    rmSync(root, { recursive: true, force: true })
    rmSync(other, { recursive: true, force: true })
    rmSync(home, { recursive: true, force: true })
  }
})

test('mountFusionPanel: 默认开；注册 79 条 exact 路由；v0.4 页/资产/real-v04-data.js 可读；C2_PANEL_ACTIONS=0 关动作；C2_FUSION_PANEL=0 不挂', async () => {
  const root = temp()
  const home = temp()
  const oldP = process.env.C2_FUSION_PANEL
  try {
    seed(root)
    const env = envFor(home, { CONSCIOUSNESS_HOME: root, C2_PANEL_ACTIONS: '0' })
    const routes = []
    const ctx = {
      effect: (fn) => { fn(); return () => {} },
      webServer: { register: (r) => { routes.push(r); return () => {} } },
    }
    delete process.env.C2_FUSION_PANEL
    const off = mountFusionPanel(ctx, { root, env })
  assert.equal(FUSION_PANEL_ROUTES.length, 79)
  assert.equal(routes.length, 79)
    assert.equal(off.length, 79)
    // 页面：/consciousness/home 与 /consciousness/home/ 都是 v0.4 + base
    for (const p of ['/consciousness/home', '/consciousness/home/']) {
      const homeRoute = routes.find((r) => r.path === p)
      assert.ok(homeRoute, p + ' 要挂上')
      let status, body
      await homeRoute.handler({ method: 'GET', url: p + '?sea=main' }, { writeHead: (s) => { status = s }, end: (b) => { body = b } })
      assert.equal(status, 200)
      assert.match(body, /<title>识海<\/title>/)
      assert.ok(body.includes('<base href="/consciousness/home/">'), p + ' 页要带 base')
    }
    // 数据：data.js 与 real-v04-data.js 都吐真数据（走传入的新根）
    for (const p of ['/consciousness/home/data.js', '/consciousness/home/real-v04-data.js']) {
      const dataRoute = routes.find((r) => r.path === p)
      assert.ok(dataRoute, p + ' 要挂上')
      let status, body
      await dataRoute.handler({ method: 'GET', url: p + '?sea=main' }, { writeHead: (s) => { status = s }, end: (b) => { body = b } })
      assert.equal(status, 200)
      assert.match(body, /window\.__V04=/)
      assert.ok(body.includes('卡1'), p + ' 应读传入的新根')
    }
    // 相对脚本资源确实挂在 /consciousness/home/ 下（base 指向那里），且真能读到文件
    //（曾因 v04File 拼错路径，v04-*.js 全 500；这里必须真请求）
    for (const p of [
      '/consciousness/home/proposals.js', '/consciousness/home/sea-ui.js', '/consciousness/home/v04-overview.js',
      '/consciousness/home/v04-memory.js', '/consciousness/home/v04-search.js',
      '/consciousness/home/v04-actions.js',
      '/consciousness/home/hero-frame.png', '/consciousness/home/hero-loop.mp4',
    ]) {
      const asset = routes.find((r) => r.path === p)
      assert.ok(asset, p + ' 要挂上')
      let as = 0, ab = null
      await asset.handler({ method: 'GET', url: p }, { writeHead: (s) => { as = s }, end: (b) => { ab = b } })
      assert.equal(as, 200, p + ' 应能读到文件')
      assert.ok(ab && ab.length > 0, p + ' 返回内容为空')
      if (p.endsWith('.js')) assert.match(String(ab), /[\s\S]/, p + ' 脚本内容为空')
    }
    let status, body
    const act = routes.find((r) => r.path === '/consciousness/home/api/proposals/create')
    await act.handler({ method: 'POST', url: '/consciousness/home/api/proposals/create', on: () => {} }, { writeHead: (s) => { status = s }, end: (b) => { body = b } })
    assert.equal(status, 403, 'C2_PANEL_ACTIONS=0 时不允许动作')
    const st = routes.find((r) => r.path === '/consciousness/panel/state')
    await st.handler({ method: 'GET', url: '/consciousness/panel/state' }, { writeHead: (s) => { status = s }, end: (b) => { body = b } })
    assert.equal(status, 200)
    assert.equal(JSON.parse(body).counts.total, 1)
    await st.handler({ method: 'POST', url: '/consciousness/panel/state' }, { writeHead: (s) => { status = s }, end: (b) => { body = b } })
    assert.equal(status, 405)

    assert.deepEqual(mountFusionPanel(ctx, { root, env: envFor(home, { CONSCIOUSNESS_HOME: root, C2_FUSION_PANEL: '0' }) }), [], 'C2_FUSION_PANEL=0 不挂面板')
  } finally {
    if (oldP === undefined) delete process.env.C2_FUSION_PANEL; else process.env.C2_FUSION_PANEL = oldP
    resetActiveRoot()
    rmSync(root, { recursive: true, force: true })
    rmSync(home, { recursive: true, force: true })
  }
})

test('mount 接线（默认开）：旧用户旧根静默 → 挂面板同时自动迁到新根；活动根刷到新根', () => {
  const home = temp()
  try {
    const { oldRoot, newRoot } = seedOldUser(home, { ageMs: 120000 })
    const routes = []
    const ctx = { effect: (fn) => { fn(); return () => {} }, webServer: { register: (r) => { routes.push(r); return () => {} } } }
    const env = envFor(home)
    mountFusionPanel(ctx, { root: newRoot, env })
  assert.equal(routes.length, 79, '默认开：挂上面板')
    const boot = JSON.parse(readFileSync(join(newRoot, 'state', 'bootstrap.json'), 'utf8'))
    assert.equal(boot.mode, 'migrated')
    assert.ok(existsSync(join(newRoot, 'seas', 'main', 'data.json')))
    assert.ok(existsSync(join(newRoot, 'identity', 'identity.json')))
    assert.equal(USING_NEW_ROOT, true, '迁移后活动根应切新根')
    assert.equal(SEAS_DIR, join(newRoot, 'seas'))
    assert.equal(ROOT_SOURCE, 'new')
    assert.ok(existsSync(join(oldRoot, 'main', 'data.json')), '旧根不删')
  } finally {
    resetActiveRoot()
    rmSync(home, { recursive: true, force: true })
  }
})

test('mount 接线：C2_FUSION_PANEL=0 只关面板，不影响自动迁移', () => {
  const home = temp()
  try {
    const { newRoot } = seedOldUser(home, { ageMs: 120000 })
    const routes = []
    const ctx = { effect: (fn) => { fn(); return () => {} }, webServer: { register: (r) => { routes.push(r); return () => {} } } }
    const env = envFor(home, { C2_FUSION_PANEL: '0' })
    mountFusionPanel(ctx, { root: newRoot, env })
    assert.equal(routes.length, 0, '面板关了')
    const boot = JSON.parse(readFileSync(join(newRoot, 'state', 'bootstrap.json'), 'utf8'))
    assert.equal(boot.mode, 'migrated', '迁移要在面板门之前跑')
    assert.ok(existsSync(join(newRoot, 'seas', 'main', 'data.json')))
    assert.equal(USING_NEW_ROOT, true)
  } finally {
    resetActiveRoot()
    rmSync(home, { recursive: true, force: true })
  }
})

test('mount 接线：旧进程还在写 → deferred，不迁、不碰新根；活动根回退旧根', () => {
  const home = temp()
  try {
    const { oldRoot, newRoot } = seedOldUser(home, { ageMs: 0 })
    const routes = []
    const ctx = { effect: (fn) => { fn(); return () => {} }, webServer: { register: (r) => { routes.push(r); return () => {} } } }
    mountFusionPanel(ctx, { root: newRoot, env: envFor(home) })
  assert.equal(routes.length, 79, '面板照挂')
    assert.equal(existsSync(join(newRoot, 'seas', 'main', 'data.json')), false, 'deferred 不建新根')
    assert.equal(USING_NEW_ROOT, false, 'deferred 回退旧根')
    assert.equal(SEAS_DIR, oldRoot)
    assert.equal(ROOT_SOURCE, 'legacy')
  } finally {
    resetActiveRoot()
    rmSync(home, { recursive: true, force: true })
  }
})

test('mount 接线：C2_AUTO_BOOTSTRAP=0 → 不迁（面板照挂，活动根旧根）', () => {
  const home = temp()
  try {
    const { oldRoot, newRoot } = seedOldUser(home, { ageMs: 120000 })
    const routes = []
    const ctx = { effect: (fn) => { fn(); return () => {} }, webServer: { register: (r) => { routes.push(r); return () => {} } } }
    mountFusionPanel(ctx, { root: newRoot, env: envFor(home, { C2_AUTO_BOOTSTRAP: '0' }) })
  assert.equal(routes.length, 79)
    assert.equal(existsSync(join(newRoot, 'seas', 'main', 'data.json')), false)
    assert.equal(USING_NEW_ROOT, false)
    assert.equal(SEAS_DIR, oldRoot)
  } finally {
    resetActiveRoot()
    rmSync(home, { recursive: true, force: true })
  }
})

test('mount 接线（全新用户）：旧根/新根都空 → 建白板 main，且不装 sample-*；活动根切新根', () => {
  const home = temp()
  try {
    const newRoot = join(home, '.dsh', 'consciousness')
    const routes = []
    const ctx = { effect: (fn) => { fn(); return () => {} }, webServer: { register: (r) => { routes.push(r); return () => {} } } }
    mountFusionPanel(ctx, { root: newRoot, env: envFor(home) })
  assert.equal(routes.length, 79)
    const boot = JSON.parse(readFileSync(join(newRoot, 'state', 'bootstrap.json'), 'utf8'))
    assert.equal(boot.mode, 'fresh')
    const seas = readFileSync(join(newRoot, 'seas', 'main', 'data.json'), 'utf8')
    assert.equal(JSON.parse(seas).points.length, 0)
    assert.equal(existsSync(join(newRoot, 'seas', '.samples-installed')), false)
    assert.deepEqual(readdirSyncSafe(join(newRoot, 'seas')), ['main'], '白板根里只有 main，没有 sample-*')
    assert.equal(USING_NEW_ROOT, true)
    assert.equal(SEAS_DIR, join(newRoot, 'seas'))
  } finally {
    resetActiveRoot()
    rmSync(home, { recursive: true, force: true })
  }
})

function readdirSyncSafe(dir) {
  try { return readdirSync(dir).sort() } catch { return [] }
}

test('启动接线（源码顺序）：index.js 先 bootstrap → refreshActiveRoot，再注入/路由；ensureSamples 仅 C2_INSTALL_SAMPLES=1；mount 里 bootstrap 在面板门之前', () => {
  const indexSrc = readFileSync(fileURLToPath(new URL('../index.js', import.meta.url)), 'utf8')
  const iBoot = indexSrc.indexOf('startupBootstrap()')
  const iRefresh = indexSrc.indexOf('refreshActiveRoot()', iBoot)
  const iInject = indexSrc.indexOf('mountAutoInject(ctx)')
  const iRoutes = indexSrc.indexOf('mountRoutes(ctx)')
  const iSamples = indexSrc.indexOf('ensureSamples()')
  assert.ok(iBoot > 0, 'index.js 启动要调 startupBootstrap()')
  assert.ok(iRefresh > iBoot, 'bootstrap 之后要 refreshActiveRoot()')
  assert.ok(iInject > iRefresh, '注入要在活动根刷新之后挂（这一轮不写旧根）')
  assert.ok(iRoutes > iRefresh, '路由要在活动根刷新之后挂')
  assert.ok(iSamples === -1 || iSamples > iRefresh, 'ensureSamples 必须在 bootstrap/refresh 之后')
  const seg = indexSrc.slice(Math.max(0, iSamples - 300), iSamples + 120)
  assert.match(seg, /C2_INSTALL_SAMPLES/, '示例海默认不装，只有 C2_INSTALL_SAMPLES=1 才跑 ensureSamples')

  const mountSrc = readFileSync(fileURLToPath(new URL('../lib/fusion-mount.js', import.meta.url)), 'utf8')
  const mBoot = mountSrc.indexOf('startupBootstrap(')
  const mGate = mountSrc.indexOf('fusionPanelEnabled(')
  assert.ok(mBoot > 0 && mGate > 0 && mBoot < mGate, 'mountFusionPanel：自动 bootstrap 要提到 C2_FUSION_PANEL 面板门之前')
})

test('mountFusionPanel: C2_PANEL_ACTIONS=1 时提案动作只写新根，批准后身份档 v+1', async () => {
  const root = temp()
  const home = temp()
  const oldP = process.env.C2_FUSION_PANEL, oldA = process.env.C2_PANEL_ACTIONS
  try {
    seed(root)
    const routes = []
    const ctx = { effect: (fn) => { fn(); return () => {} }, webServer: { register: (r) => { routes.push(r); return () => {} } } }
    process.env.C2_FUSION_PANEL = '1'; process.env.C2_PANEL_ACTIONS = '1'
    mountFusionPanel(ctx, { root, env: envFor(home, { CONSCIOUSNESS_HOME: root }) })
    const call = async (route, body) => {
      const r = routes.find((x) => x.path === route)
      let status, out
      const req = Readable.from([JSON.stringify(body || {})]); req.method = 'POST'; req.url = route
      await r.handler(req, { writeHead: (s) => { status = s }, end: (b) => { out = b } })
      return { status, j: JSON.parse(out) }
    }
    const c = await call('/consciousness/home/api/proposals/create', { target: 'identity', diff: { boundaries: ['不劝烟酒'] }, basis: [{ cardId: 1 }] })
    assert.equal(c.status, 200); assert.equal(c.j.ok, true)
    const a = await call('/consciousness/home/api/proposals/approve', { id: c.j.proposal.id })
    assert.equal(a.status, 200); assert.equal(a.j.ok, true); assert.equal(a.j.version, 3)
    const id = JSON.parse(readFileSync(join(layout(root).identity, 'identity.json'), 'utf8'))
    assert.deepEqual(id.boundaries, ['不劝烟酒'])
    const g = routes.find((x) => x.path === '/consciousness/home/api/proposals')
    let gb; await g.handler({ method: 'GET', url: '/consciousness/home/api/proposals' }, { writeHead: () => {}, end: (b) => { gb = b } })
    assert.equal(JSON.parse(gb).pending.length, 0)
  } finally {
    if (oldP === undefined) delete process.env.C2_FUSION_PANEL; else process.env.C2_FUSION_PANEL = oldP
    if (oldA === undefined) delete process.env.C2_PANEL_ACTIONS; else process.env.C2_PANEL_ACTIONS = oldA
    resetActiveRoot()
    rmSync(root, { recursive: true, force: true })
    rmSync(home, { recursive: true, force: true })
  }
})
