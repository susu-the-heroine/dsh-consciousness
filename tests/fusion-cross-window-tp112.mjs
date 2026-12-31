#!/usr/bin/env node
/**
 * T-P1-12 · 跨窗口/跨海默认与受众隔离（2026-12-31）
 * ==================================================
 * 覆盖验收：
 *  1. 默认行为不破坏：没有策略/策略=main 时，新窗口仍归 main（ensureWindowSea/seaForWindow/解析）。
 *  2. 新窗口默认海可配：last-used（同 workspace 沿用上次用过的海）与 workspace（按映射）。
 *  3. 建项目海 → 新窗口进该海：last-used 建海绑定后同 workspace 新窗进入；workspace 模式 autoMap。
 *  4. 不静默串海/回 main：跨 workspace 不继承；受众冲突回 main 带 reason；120 天绑定保留并标 stale。
 *  5. 绑定/解绑/当前海可见：绑定表、unbind、sessionsOf/unbindSession（子进程）、面板 payload/接口。
 *  6. 受众隔离：work workspace 不自动进 personal 海（反之亦然）；手动绑定/显式切海是明示，允许。
 *  7. 3 个模拟测试者/窗口 0 串海：调用 experiments/tp1-12-cross-window/run.mjs（模拟，不是真人）。
 *
 * 隔离：临时 HOME + 临时 root（D1 helper）；不读不写 live；真实 3 人未做，属残余。
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { TEST_HOME, tempRoot } from './helpers/test-isolation.mjs'
import { ensureLayout, ensureSea, layoutFor, writeJsonAtomic, readJson } from '../lib/fusion-root.js'
import {
  bindWindow, unbindWindow, ensureWindowSea, seaForWindow, listBindings, windowsOfSea,
  createSea, panelBindingsPayload,
} from '../lib/fusion-bindings.js'
import {
  setPolicy, readPolicy, resolveDefaultSea, windowResolution, publicPolicy,
} from '../lib/sea-policy.js'
import { mountFusionPanel, handlePanelPost, handlePanelRequest, FUSION_PANEL_ROUTES } from '../lib/fusion-mount.js'

const SELF = fileURLToPath(import.meta.url)
const WORK = resolve(fileURLToPath(new URL('..', import.meta.url)))
const P = (id, title, text) => ({ id, title, text, kind: 'fact', born: Date.now() - 3600000, lastSeen: Date.now(), layer: 'core', confidence: 0.85 })
const encWs = (ws) => '--' + String(ws).replace(/\\/g, '-').replace(/^-+|-+$/g, '') + '--'
function mkSession(ws, sid) {
  const dir = join(TEST_HOME, '.dsh', 'sessions', encWs(ws), sid)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'session.v4.jsonl.zstd'), 'x', 'utf8')
}
function seedSea(root, sea, title = '卡') {
  ensureSea(root, sea, { name: sea === 'main' ? '主海' : '海-' + sea })
  const l = layoutFor(root, sea)
  mkdirSync(l.evidence, { recursive: true })
  writeJsonAtomic(join(l.evidence, 'data.json'), { points: [P(1, title, title + ' 正文')], edges: [] })
}
function seedMain(root) { ensureLayout(root); seedSea(root, 'main', '主卡') }
const tmpRoots = []
function T(name) { const r = tempRoot('tp112-' + name); tmpRoots.push(r); return r }
test.after(() => { for (const r of tmpRoots) { try { rmSync(r, { recursive: true, force: true }) } catch {} } })

test('T-P1-12 默认不破坏：无策略/策略=main 时新窗口仍归 main', () => {
  const root = T('default')
  seedMain(root); seedSea(root, 'proj', '项目卡')
  assert.equal(readPolicy(root, { env: {} }).defaultMode, 'main', '无策略默认 main')
  assert.equal(resolveDefaultSea({ root, sid: 'w-unbound', env: {} }).sea, 'main')
  assert.equal(resolveDefaultSea({ root, sid: 'w-unbound', env: {} }).reason, 'mode-main')
  assert.equal(ensureWindowSea(root, 'w-fresh'), 'main', '新窗口默认 main')
  assert.equal(seaForWindow(root, 'w-fresh'), 'main')
  const b = readJson(join(root, 'state', 'bindings.json'), null)
  assert.equal(b.bySid['w-fresh'].sea, 'main', '新窗口绑定落表（可见/可解绑）')
  assert.equal(setPolicy(root, { defaultMode: 'main' }).ok, true)
  assert.equal(resolveDefaultSea({ root, sid: 'w-unbound2', env: {} }).sea, 'main', '显式写 main 也不变')
  // 已有显式绑定不受策略影响
  bindWindow(root, 'proj', 'w-proj')
  assert.equal(ensureWindowSea(root, 'w-proj'), 'proj', '已绑窗口保持自己的海')
  assert.equal(listBindings(root).find((x) => x.sid === 'w-proj').sea, 'proj')
})

test('T-P1-12 last-used：同 workspace 新窗口进上次用的海；跨 workspace 不继承；显式绑定优先', () => {
  const root = T('lastused')
  seedMain(root); seedSea(root, 'proj', '项目卡')
  const wsA = 'C\\sim\\lastA', wsB = 'C\\sim\\lastB'
  mkSession(wsA, 'w-old'); mkSession(wsA, 'w-new'); mkSession(wsB, 'w-other')
  assert.equal(setPolicy(root, { defaultMode: 'last-used' }).ok, true)
  assert.equal(bindWindow(root, 'proj', 'w-old').ok, true)
  const lu = readPolicy(root, { env: {} }).lastUsed
  assert.equal(lu && lu.sea, 'proj', '绑定后记 lastUsed 海')
  assert.equal(lu && lu.workspace, wsA, 'lastUsed 记 workspace（lastUsed=' + JSON.stringify(lu) + '）')
  const r = resolveDefaultSea({ root, sid: 'w-new', env: {} })
  assert.equal(r.sea, 'proj'); assert.equal(r.source, 'last-used'); assert.equal(r.reason, 'same-workspace')
  const rOther = resolveDefaultSea({ root, sid: 'w-other', env: {} })
  assert.equal(rOther.sea, 'main'); assert.equal(rOther.reason, 'workspace-mismatch', '跨 workspace 不继承')
  // ensureWindowSea 真正把新窗口钉进项目海（之后绑定可见）
  assert.equal(ensureWindowSea(root, 'w-new'), 'proj')
  assert.equal(seaForWindow(root, 'w-new'), 'proj')
  assert.equal(readJson(join(root, 'state', 'bindings.json'), null).bySid['w-new'].sea, 'proj')
  // 同 workspace 再来一个没绑定的新窗口：仍进项目海
  mkSession(wsA, 'w-new2')
  assert.equal(ensureWindowSea(root, 'w-new2'), 'proj', '同 workspace 新窗口进项目海')
  // 显式绑定永远优先：手动改绑 main 后策略不抢回
  assert.equal(bindWindow(root, 'main', 'w-new').ok, true)
  assert.equal(ensureWindowSea(root, 'w-new'), 'main', '显式绑定优先于 last-used')
  assert.equal(resolveDefaultSea({ root, sid: 'w-new', env: {} }).sea, 'main', 'lastUsed 跟着最近一次绑定更新')
})

test('T-P1-12 建项目海→新窗口进该海：last-used 与 workspace 两种策略', () => {
  const root = T('project')
  seedMain(root)
  const wsP = 'C\\sim\\projws', wsU = 'C\\sim\\unmapped'
  mkSession(wsP, 'w-p-old'); mkSession(wsP, 'w-p-new'); mkSession(wsU, 'w-u-new')
  const c = createSea(root, 'proj', { name: '项目海', relationship: '项目', audience: 'work' })
  assert.equal(c.ok, true)
  assert.equal(readPolicy(root, { env: {} }).audiences.proj, 'work', '建海带受众标签')
  assert.equal(setPolicy(root, { defaultMode: 'last-used', workspaceAudience: { [wsP]: 'work' } }).ok, true)
  assert.equal(bindWindow(root, 'proj', 'w-p-old').ok, true)
  assert.equal(ensureWindowSea(root, 'w-p-new'), 'proj', 'last-used：建项目海并绑定后，同 workspace 新窗口进该海')
  assert.equal(ensureWindowSea(root, 'w-u-new'), 'main', '未参与 workspace 的新窗口回 main（不静默进项目海）')
  // workspace 模式：映射后新窗口进；没映射回 main
  const root2 = T('project-ws')
  seedMain(root2)
  mkSession(wsP, 'w2-old'); mkSession(wsP, 'w2-new'); mkSession(wsU, 'w2-u')
  assert.equal(createSea(root2, 'proj2', { name: '项目二', audience: 'work' }).ok, true)
  assert.equal(setPolicy(root2, { defaultMode: 'workspace', workspaceMap: { [wsP]: 'proj2' }, workspaceAudience: { [wsP]: 'work' }, audiences: { proj2: 'work' } }).ok, true)
  const r = windowResolution(root2, 'w2-new', { env: {} })
  assert.equal(r.sea, 'proj2'); assert.equal(r.source, 'workspace')
  assert.equal(ensureWindowSea(root2, 'w2-new'), 'proj2')
  assert.equal(ensureWindowSea(root2, 'w2-u'), 'main', '未映射 workspace 回 main')
  // 映射到不存在的海 → 不静默乱进，回 main 带 reason
  assert.equal(setPolicy(root2, { workspaceMap: { [wsU]: 'ghost-sea' } }).ok, true)
  const rGhost = resolveDefaultSea({ root: root2, sid: 'w2-u', env: {} })
  assert.equal(rGhost.sea, 'main'); assert.equal(rGhost.reason, 'mapped-sea-missing')
})

test('T-P1-12 不静默回 main：120 天绑定保留并标 stale；写别的绑定不删；解绑才移除', () => {
  const root = T('stale')
  seedMain(root); seedSea(root, 'old-proj', '旧项目卡')
  mkdirSync(join(root, 'state'), { recursive: true })
  const oldAt = Date.now() - 120 * 86400000
  writeJsonAtomic(join(root, 'state', 'bindings.json'), { v: 1, bySid: { 'w-old': { sea: 'old-proj', at: oldAt } } })
  const before = listBindings(root).find((b) => b.sid === 'w-old')
  assert.equal(before.sea, 'old-proj')
  assert.equal(before.stale, true, '超过 30 天标 stale')
  assert.ok(before.ageDays >= 120, 'ageDays=' + before.ageDays)
  assert.equal(ensureWindowSea(root, 'w-old'), 'old-proj', '老窗口仍解析原海，不静默回 main')
  const res = windowResolution(root, 'w-old', { env: {} })
  assert.equal(res.source, 'binding'); assert.equal(res.stale, true); assert.equal(res.sea, 'old-proj')
  // 写另一个窗口绑定：旧 120 天记录不能被 90 天剪枝清掉
  assert.equal(bindWindow(root, 'main', 'w-new').ok, true)
  const afterWrite = listBindings(root)
  assert.ok(afterWrite.some((b) => b.sid === 'w-old' && b.sea === 'old-proj' && b.stale === true), '写别的绑定不静默删老绑定')
  // 面板 payload：当前海/策略/stale 可见
  const pb = panelBindingsPayload(root, { sea: 'old-proj', sid: 'w-old', env: {} })
  assert.equal(pb.ok, true)
  assert.equal(pb.resolution.sea, 'old-proj')
  assert.equal(pb.resolution.stale, true)
  assert.ok(pb.bindings.find((b) => b.sid === 'w-old').stale === true)
  assert.equal(pb.policy.defaultMode, 'main')
  // 解绑：只删绑定，不动海
  const ub = unbindWindow(root, 'w-old')
  assert.equal(ub.ok, true); assert.equal(ub.removed, true)
  assert.equal(seaForWindow(root, 'w-old'), '', '解绑后没有显式绑定（默认 main 策略下 resolve 仍 main）')
  assert.equal(existsSync(join(layoutFor(root, 'old-proj').evidence, 'data.json')), true, '解绑不动海数据')
  assert.equal(windowsOfSea(root, 'old-proj').length, 0)
})

test('T-P1-12 受众隔离：工作海/个人海不自动互串；共享可过；手动绑定是明示', () => {
  const root = T('audience')
  seedMain(root)
  seedSea(root, 'work-sea', '工作卡')
  seedSea(root, 'personal-sea', '个人卡')
  seedSea(root, 'shared-sea', '共享卡')
  const wWork = 'C\\sim\\audWork', wPers = 'C\\sim\\audPers'
  mkSession(wWork, 'w-work-a'); mkSession(wPers, 'w-pers-a'); mkSession(wWork, 'w-work-b')
  assert.equal(setPolicy(root, {
    defaultMode: 'workspace',
    workspaceMap: { [wWork]: 'personal-sea', [wPers]: 'work-sea' },
    workspaceAudience: { [wWork]: 'work', [wPers]: 'personal' },
    audiences: { 'work-sea': 'work', 'personal-sea': 'personal', 'shared-sea': 'shared' },
  }).ok, true)
  const r1 = windowResolution(root, 'w-work-a', { env: {} })
  assert.equal(r1.sea, 'main'); assert.equal(r1.reason, 'audience-blocked', 'work workspace 不自动进 personal 海')
  const r2 = windowResolution(root, 'w-pers-a', { env: {} })
  assert.equal(r2.sea, 'main'); assert.equal(r2.reason, 'audience-blocked', 'personal workspace 不自动进 work 海')
  // 合规映射：work→work、personal→personal、work→shared 可通过
  assert.equal(setPolicy(root, { workspaceMap: { [wWork]: 'work-sea', [wPers]: 'personal-sea' } }).ok, true)
  assert.equal(windowResolution(root, 'w-work-a', { env: {} }).sea, 'work-sea')
  assert.equal(windowResolution(root, 'w-pers-a', { env: {} }).sea, 'personal-sea')
  assert.equal(setPolicy(root, { workspaceMap: { [wWork]: 'shared-sea' } }).ok, true)
  assert.equal(windowResolution(root, 'w-work-a', { env: {} }).sea, 'shared-sea', 'shared 不受受众冲突限制')
  // last-used 跨受众：work workspace 上次是 personal 海 → 新窗口不继承
  assert.equal(setPolicy(root, { defaultMode: 'last-used', workspaceMap: {}, workspaceAudience: { [wWork]: 'work', [wPers]: 'personal' } }).ok, true)
  assert.equal(bindWindow(root, 'personal-sea', 'w-work-b').ok, true, '手动绑个人海到 work 窗口')
  assert.equal(seaForWindow(root, 'w-work-b'), 'personal-sea', '手动绑定优先，不被受众规则改写')
  mkSession(wWork, 'w-work-c')
  const r3 = windowResolution(root, 'w-work-c', { env: {} })
  assert.equal(r3.sea, 'main'); assert.equal(r3.reason, 'audience-blocked', '新 work 窗口不继承 lastUsed=personal')
  // 手动明示：work 窗口绑 personal 海 → 允许（面板显示受众）
  assert.equal(bindWindow(root, 'personal-sea', 'w-work-manual').ok, true)
  mkSession(wWork, 'w-work-manual')
  const rm = windowResolution(root, 'w-work-manual', { env: {} })
  assert.equal(rm.sea, 'personal-sea'); assert.equal(rm.source, 'binding'); assert.equal(rm.audience, 'personal')
})

test('T-P1-12 配置与面板接口：策略校验/保存、当前海解析、建海 autoMap、路由仍在 79 条内', async () => {
  const root = T('api')
  seedMain(root)
  const env = { C2_PANEL_ACTIONS: '1' }
  const ws = 'C\\sim\\apiws'
  const wsAuto = 'C\\sim\\autows'
  mkSession(ws, 'w-api'); mkSession(ws, 'w-api2'); mkSession(wsAuto, 'w-auto'); mkSession(wsAuto, 'w-auto2')
  // 1) 非法策略被拒
  const bad = await handlePanelPost(root, '/consciousness/home/api/bindings', { defaultMode: 'nope' }, { sea: 'main', env })
  assert.equal(bad.status, 400)
  assert.match(JSON.parse(bad.body).error, /defaultMode/)
  // 2) 保存 workspace 策略 + 受众；返回当前窗口解析
  const wsMap = { [ws]: 'proj' }
  seedSea(root, 'proj', '项目卡')
  const okp = await handlePanelPost(root, '/consciousness/home/api/bindings', {
    defaultMode: 'workspace', workspaceMap: wsMap, workspaceAudience: { [ws]: 'work', [wsAuto]: 'work' }, audiences: { proj: 'work' }, sid: 'w-api',
  }, { sea: 'main', env })
  assert.equal(okp.status, 200, okp.body)
  const oj = JSON.parse(okp.body)
  assert.equal(oj.ok, true)
  assert.equal(oj.policy.defaultMode, 'workspace')
  assert.equal(oj.policy.workspaceMap[ws], 'proj')
  assert.equal(oj.policy.audiences.proj, 'work')
  assert.equal(oj.resolution.sea, 'proj')
  assert.equal(oj.resolution.source, 'workspace')
  assert.ok(Array.isArray(oj.bindings))
  // 3) GET 面板 payload 同口径；/api/seas 也带 policy/resolution
  const g1 = JSON.parse(handlePanelRequest(root, '/consciousness/home/api/bindings?sea=main&sid=w-api').body)
  assert.equal(g1.ok, true); assert.equal(g1.resolution.sea, 'proj'); assert.equal(g1.policy.defaultMode, 'workspace')
  const g2 = JSON.parse(handlePanelRequest(root, '/consciousness/home/api/seas?sea=main&sid=w-api').body)
  assert.equal(g2.policy.defaultMode, 'workspace'); assert.equal(g2.resolution.sea, 'proj')
  assert.ok(g2.seas.some((s) => s.sea === 'proj'))
  // 4) 建项目海 + autoMap：workspace 模式下自动把当前窗口 workspace 映射到新海，新窗口进该海
  const cr = await handlePanelPost(root, '/consciousness/home/api/sea/create', {
    sea: 'auto-proj', name: '自动项目', audience: 'work', sid: 'w-auto', autoMap: true,
  }, { sea: 'main', env })
  assert.equal(cr.status, 200, cr.body)
  const cj = JSON.parse(cr.body)
  assert.equal(cj.ok, true)
  assert.equal(cj.audience, 'work')
  assert.ok(cj.autoMapped && cj.autoMapped.sea === 'auto-proj', 'autoMap 生效：' + JSON.stringify(cj.autoMapped))
  const ra = windowResolution(root, 'w-auto2', { env: {} })
  assert.equal(ra.sea, 'auto-proj'); assert.equal(ra.source, 'workspace')
  assert.equal(ensureWindowSea(root, 'w-auto2'), 'auto-proj')
  // 4b) 受众冲突的 autoMap：work workspace 建 personal 海 → 不自动映射（不把工作窗带进个人海）
  const cp = await handlePanelPost(root, '/consciousness/home/api/sea/create', {
    sea: 'auto-personal', name: '私人项目', audience: 'personal', sid: 'w-auto', autoMap: true,
  }, { sea: 'main', env })
  const cpj = JSON.parse(cp.body)
  assert.equal(cpj.ok, true)
  assert.equal(cpj.autoMapSkipped, 'audience-blocked', 'work workspace 不自动映射 personal 海：' + JSON.stringify(cpj))
  mkSession(wsAuto, 'w-auto3')
  const rp2 = windowResolution(root, 'w-auto3', { env: {} })
  assert.equal(rp2.sea, 'auto-proj', '冲突映射被跳过，新窗口仍进 work 映射的 auto-proj')
  assert.notEqual(rp2.sea, 'auto-personal')
  // 5) 路由表：不新增/不减少 exact 路由（仍 79 条），/api/bindings 在册且可 POST
  assert.equal(FUSION_PANEL_ROUTES.length, 79)
  assert.ok(FUSION_PANEL_ROUTES.includes('/consciousness/home/api/bindings'))
  // 6) 真挂载后走路由：GET 读策略；POST 需同源/缺失来源兼容，且能保存
  const routes = []
  const ctx = { effect: (fn) => { fn(); return () => {} }, webServer: { register: (r) => { routes.push(r); return () => {} } } }
  const mountEnv = { ...process.env, C2_FUSION_PANEL: '1', C2_PANEL_ACTIONS: '1' }
  mountFusionPanel(ctx, { root, env: mountEnv, bootstrap: false })
  assert.equal(routes.length, 79)
  const route = routes.find((r) => r.path === '/consciousness/home/api/bindings')
  assert.ok(route)
  const call = async (req) => {
    let status = 0, body = ''
    await route.handler(req, { writeHead: (s) => { status = s }, end: (b) => { body = String(b || '') } })
    return { status, body }
  }
  const rg = await call({ method: 'GET', url: '/consciousness/home/api/bindings?sea=main&sid=w-api' })
  assert.equal(rg.status, 200)
  assert.equal(JSON.parse(rg.body).resolution.sea, 'proj')
  // 入口页没带 ?sea= 只带 ?sid= → 跟窗口绑定海渲染（当前海可见，不默认回 main）
  const homeRoute = routes.find((r) => r.path === '/consciousness/home')
  let hs = 0, hb = ''
  await homeRoute.handler({ method: 'GET', url: '/consciousness/home?sid=w-api' }, { writeHead: (s) => { hs = s }, end: (b) => { hb = String(b || '') } })
  assert.equal(hs, 200)
  assert.ok(hb.includes('real-v04-data.js?sea=proj'), '入口无 sea 时应按窗口绑定渲染 proj：' + hb.slice(0, 200))
  // POST（无 Origin → 兼容放行；body 用 Readable 模拟真实请求流）
  const { Readable } = await import('node:stream')
  const reqP = Readable.from([JSON.stringify({ defaultMode: 'last-used', workspaceMap: {}, workspaceAudience: {}, audiences: { proj: 'work' }, sid: 'w-api' })])
  reqP.method = 'POST'; reqP.url = '/consciousness/home/api/bindings?sea=main'; reqP.headers = { host: '127.0.0.1:1' }
  const rp = await call(reqP)
  assert.equal(rp.status, 200, rp.body)
  assert.equal(JSON.parse(rp.body).policy.defaultMode, 'last-used')
  // 7) 跨源 POST 仍 403（新的动作路由同样过来源校验）
  const reqEvil = Readable.from([JSON.stringify({ defaultMode: 'main' })])
  reqEvil.method = 'POST'; reqEvil.url = '/consciousness/home/api/bindings?sea=main'; reqEvil.headers = { host: '127.0.0.1:1', origin: 'http://evil.example' }
  const re = await call(reqEvil)
  assert.equal(re.status, 403)
})

test('T-P1-12 3 个模拟测试者/窗口 0 串海（experiments/tp1-12-cross-window/run.mjs；模拟，非真人）', () => {
  const script = join(WORK, 'experiments', 'tp1-12-cross-window', 'run.mjs')
  const r = spawnSync(process.execPath, [script], {
    cwd: WORK, env: { ...process.env, TP112_REPORT: '0' }, encoding: 'utf8', timeout: 180000, windowsHide: true, maxBuffer: 32 * 1024 * 1024,
  })
  assert.equal(r.status, 0, '实验失败：' + String(r.stderr || r.stdout || '').slice(-2500))
  let rep = null
  try { rep = JSON.parse(String(r.stdout || '').trim()) } catch (e) { assert.fail('实验输出不是 JSON：' + String(r.stdout || '').slice(0, 300)) }
  assert.equal(rep.pass, true)
  assert.equal(rep.simulated, true, '必须标明是模拟，不是真人')
  assert.match(rep.note, /不是真人/)
  assert.equal(rep.testersCount, 3)
  assert.equal(rep.crossCount, 0)
  for (const t of rep.testers) {
    assert.equal(t.cross, 0, t.who + ' 串海')
    assert.equal(t.newWindow.sea, t.ownSea, t.who + ' 新窗口应进自己的海')
    assert.equal(t.newWindow.hint, true, t.who + ' 首轮明示当前海')
    assert.equal(t.otherWorkspace.sea, 'main', t.who + ' 异 workspace 应回 main')
  }
  // 场景级证据
  assert.equal(rep.scenarios['multi-workspace'].cross, 0)
  assert.equal(rep.scenarios['multi-workspace'].windows.every((w) => w.leaks === 0), true)
  assert.equal(rep.scenarios['multi-lastused'].cross, 0)
  assert.equal(rep.scenarios['multi-lastused'].crossWorkspace.sea, 'main')
  assert.equal(rep.scenarios.audience.leaks, 0)
  assert.equal(rep.scenarios.audience.blocked.length >= 2, true)
  assert.equal(rep.scenarios.audience.manualOverride.sea, 'personal-sea')
  assert.equal(rep.scenarios.stale.stale, true)
  assert.ok(rep.scenarios.stale.ageDays >= 120)
})

test('T-P1-12 静态契约：注入口径未改（不改 inject.js）、H264 当前海提示仍在、session 旧注释已更新', () => {
  const inject = readFileSync(join(WORK, 'lib', 'inject.js'), 'utf8')
  // 不许靠改 inject.js 才能成立：只确认现有 H264 与首轮绑定入口还在，且默认 main 由 session 策略接管
  assert.match(inject, /【当前海】这一窗绑在「/)
  assert.match(inject, /bindSession\('main', sid\)/)
  assert.match(inject, /seaForSession\(sid\)/)
  const sess = readFileSync(join(WORK, 'lib', 'session.js'), 'utf8')
  assert.ok(!/没有任何办法解绑/.test(sess), '旧的「无解绑」注释必须清掉')
  assert.ok(!/只能等 30 天过期/.test(sess), '旧的「只能等 30 天」注释必须清掉')
  assert.match(sess, /export function unbindSession/)
  assert.match(sess, /export function sessionsOf/)
  assert.match(sess, /export function windowSeaInfo/)
  assert.match(sess, /window-default-sea/)
  // 绑定表不再静默剪枝
  const fb = readFileSync(join(WORK, 'lib', 'fusion-bindings.js'), 'utf8')
  assert.ok(!/PRUNE_DAYS/.test(fb), 'fusion-bindings 不应再按天静默剪绑定')
  assert.match(fb, /defaultMode/)
  // 面板入口：新窗口默认海可配 + 当前海/来源/闲置可见
  const ui = readFileSync(join(WORK, 'assets', 'panel-v04', 'sea-ui.js'), 'utf8')
  assert.match(ui, /新窗口默认海/)
  assert.match(ui, /api\/bindings/)
  assert.match(ui, /上次用过的海/)
  // 前端不用赌 agent 的默认绑定：策略解析与持久化在 session/sea-policy
  const pol = readFileSync(join(WORK, 'lib', 'sea-policy.js'), 'utf8')
  assert.match(pol, /export function resolveDefaultSea/)
  assert.match(pol, /audience-blocked/)
  assert.match(pol, /workspace-mismatch/)
})
