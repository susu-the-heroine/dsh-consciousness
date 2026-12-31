/** 旧星图承接 + 默认入口（2026-12-28 切窗）：
 *  /consciousness 默认 302 到新面板；/consciousness/star 永远吐旧星图（真数据从活动根读）；
 *  旧 /consciousness/inner → /consciousness/star；C2_FUSION_PANEL=0 回旧行为。
 * 全程用临时 HOME + 临时旧根/新根，不读真 HOME、不写 live。 */
import './helpers/test-isolation.mjs'
import { before, after, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mountRoutes } from '../lib/routes.js'
import { mountFusionPanel, FUSION_PANEL_ROUTES } from '../lib/fusion-mount.js'
import { refreshActiveRoot } from '../lib/paths.js'

const HTML_PATH = fileURLToPath(new URL('../assets/意识海.html', import.meta.url))
const HOME = mkdtempSync(join(tmpdir(), 'c2-oldstar-'))
const OLD_ROOT = join(HOME, '.dsh', 'consciousness-seas')
const NEW_ROOT = join(HOME, '.dsh', 'consciousness')
const SAVED = {}
const ENV_KEYS = ['USERPROFILE', 'HOME', 'CONSCIOUSNESS_HOME', 'C2_FUSION_PANEL']

function writeJson(file, obj) {
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, JSON.stringify(obj), 'utf8')
}
function seedOld() {
  writeJson(join(OLD_ROOT, 'main', 'data.json'), {
    version: 3, points: [{ id: 1, title: '旧根主海卡-测试', text: '只在旧根里', born: 1700000000000 }], edges: [],
  })
  writeJson(join(OLD_ROOT, 'main', 'meta.json'), { name: '主识海', created: new Date(Date.now() - 3 * 86400000).toISOString() })
  writeJson(join(OLD_ROOT, 'old-two', 'data.json'), {
    version: 3, points: [{ id: 2, title: '旧根二海卡-测试', text: '只迁了主海时，这片海要能回退读到', born: 1700000000000 }], edges: [],
  })
  writeJson(join(OLD_ROOT, 'old-two', 'meta.json'), { name: '演示沙箱' })
}

before(() => {
  for (const k of ENV_KEYS) SAVED[k] = process.env[k]
  process.env.USERPROFILE = HOME
  process.env.HOME = HOME
  delete process.env.CONSCIOUSNESS_HOME
  delete process.env.C2_FUSION_PANEL
  seedOld()
  refreshActiveRoot()
})
after(() => {
  for (const k of ENV_KEYS) {
    if (SAVED[k] === undefined) delete process.env[k]
    else process.env[k] = SAVED[k]
  }
  // 复位活动根到不存在的临时根，别让后续读真 HOME
  refreshActiveRoot({ ...process.env, CONSCIOUSNESS_HOME: join(HOME, 'reset-nonexistent') })
  try { rmSync(HOME, { recursive: true, force: true }) } catch {}
})

function mountAll() {
  const routes = []
  const ctx = { effect: (fn) => { fn(); return () => {} }, webServer: { register: (r) => { routes.push(r); return () => {} } } }
  const off = mountRoutes(ctx)
  return { routes, off }
}
async function call(route, url, method = 'GET') {
  let status = 0, headers = {}, body = ''
  await route.handler({ method, url, on: () => {} }, {
    writeHead: (s, h) => { status = s; headers = h || {} },
    end: (b) => { body = b == null ? '' : String(b) },
  })
  return { status, headers, body }
}

test('routes: /consciousness 与 /consciousness/star 都挂上（各一条，不重复）；inner 两条也在', () => {
  const { routes } = mountAll()
  assert.equal(routes.filter((r) => r.path === '/consciousness/star').length, 1)
  assert.equal(routes.filter((r) => r.path === '/consciousness').length, 1)
  assert.ok(routes.some((r) => r.path === '/consciousness/inner'))
  assert.ok(routes.some((r) => r.path === '/consciousness/star/inner'))
})

test('默认入口：/consciousness 302 到新面板并带海；?id= / ?sea= 旧书签都进新面板；?inner=1 去旧星图浮层；?mini=1 仍旧星图；?probe=1 回 ok', async () => {
  const { routes } = mountAll()
  const entry = routes.find((r) => r.path === '/consciousness')
  const star = routes.find((r) => r.path === '/consciousness/star')

  const p = await call(entry, '/consciousness?probe=1')
  assert.equal(p.status, 200)
  assert.equal(p.body, 'ok')

  const a = await call(entry, '/consciousness')
  assert.equal(a.status, 302)
  assert.equal(a.headers.location, '/consciousness/home?sea=main')

  const b = await call(entry, '/consciousness?id=xiaoming')
  assert.equal(b.status, 302)
  assert.equal(b.headers.location, '/consciousness/home?sea=xiaoming')

  const c = await call(entry, '/consciousness?sea=xiaoming')
  assert.equal(c.status, 302)
  assert.equal(c.headers.location, '/consciousness/home?sea=xiaoming')

  const d = await call(entry, '/consciousness?id=bad%2Fname')
  assert.equal(d.status, 302)
  assert.equal(d.headers.location, '/consciousness/home?sea=main', '非法海名回退 main')

  const e = await call(entry, '/consciousness?inner=1&id=xiaohong')
  assert.equal(e.status, 302)
  assert.equal(e.headers.location, '/consciousness/star?id=xiaohong&inner=1')

  // ?mini=1 是挂件嵌入，仍吐旧星图（不跳新面板）
  const m = await call(entry, '/consciousness?mini=1&id=main')
  assert.equal(m.status, 200)
  assert.match(m.body, /<canvas id="c">/)
  assert.ok(m.body.includes('旧根主海卡-测试'), 'mini 旧星图也要注入真数据')

  // /consciousness/star 永远旧星图
  const s = await call(star, '/consciousness/star?id=main')
  assert.equal(s.status, 200)
  assert.match(s.body, /const DATA = \{"_age":\d+,/)
  assert.ok(s.body.includes('旧根主海卡-测试'))
})

test('/consciousness/star?probe=1 回 ok；HEAD 不吐整页', async () => {
  const { routes } = mountAll()
  const star = routes.find((r) => r.path === '/consciousness/star')
  const p = await call(star, '/consciousness/star?probe=1')
  assert.equal(p.status, 200)
  assert.equal(p.body, 'ok')
  const h = await call(star, '/consciousness/star?id=main', 'HEAD')
  assert.equal(h.status, 200)
  assert.equal(h.body, '')
  assert.match(h.headers['content-type'] || '', /text\/html/)
})

test('未迁移回退：新根不存在、旧根有数据 → 旧星图读旧根；不存在的海回 200 旧页不 500', async () => {
  refreshActiveRoot()
  const { routes } = mountAll()
  const star = routes.find((r) => r.path === '/consciousness/star')
  const r = await call(star, '/consciousness/star?id=main')
  assert.equal(r.status, 200)
  assert.match(r.body, /const DATA = \{"_age":\d+,/)
  assert.ok(r.body.includes('旧根主海卡-测试'))
  assert.ok(!r.body.includes('新根主海卡-测试'))
  const nosuch = await call(star, '/consciousness/star?id=nosuchsea')
  assert.equal(nosuch.status, 200)
  assert.match(nosuch.body, /<canvas id="c">/)
})

test('迁移后读新根：新根有数据 → 星图读新根；新根没有的老海回退旧根（partial 不丢数据）', async () => {
  writeJson(join(NEW_ROOT, 'seas', 'main', 'data.json'), {
    version: 3, points: [{ id: 1, title: '新根主海卡-测试', text: '新根', born: 1700000000000 }], edges: [],
  })
  writeJson(join(NEW_ROOT, 'seas', 'main', 'meta.json'), { name: 'main' })
  refreshActiveRoot()
  const { routes } = mountAll()
  const star = routes.find((r) => r.path === '/consciousness/star')
  const r = await call(star, '/consciousness/star?id=main')
  assert.equal(r.status, 200)
  assert.ok(r.body.includes('新根主海卡-测试'), '迁移后星图应读新根')
  assert.ok(!r.body.includes('旧根主海卡-测试'), '不能再读旧根同名海')
  // 新根只有 main；旧根里的 old-two 没迁 → 星图按海回退旧根
  const two = await call(star, '/consciousness/star?id=old-two')
  assert.equal(two.status, 200)
  assert.ok(two.body.includes('旧根二海卡-测试'), 'partial 迁移时旧海要能回退读到')
})

test('C2_FUSION_PANEL=0：回旧行为，/consciousness 直接吐旧星图（?id= 也吐星图）；/consciousness/star 仍在', async () => {
  const old = process.env.C2_FUSION_PANEL
  process.env.C2_FUSION_PANEL = '0'
  try {
    const { routes } = mountAll()
    const entry = routes.find((r) => r.path === '/consciousness')
    const star = routes.find((r) => r.path === '/consciousness/star')
    const r = await call(entry, '/consciousness?id=main')
    assert.equal(r.status, 200)
    assert.match(r.body, /<canvas id="c">/)
    assert.ok(r.body.includes('新根主海卡-测试'))
    const s = await call(star, '/consciousness/star?id=main')
    assert.equal(s.status, 200)
    assert.ok(s.body.includes('新根主海卡-测试'))
  } finally {
    if (old === undefined) delete process.env.C2_FUSION_PANEL
    else process.env.C2_FUSION_PANEL = old
  }
})

test('?inner=1 302：旧 /consciousness/inner 与新 /consciousness/star/inner 都带 id 去 /consciousness/star', async () => {
  const { routes } = mountAll()
  const inner = routes.find((r) => r.path === '/consciousness/inner')
  const starInner = routes.find((r) => r.path === '/consciousness/star/inner')
  const a = await call(inner, '/consciousness/inner')
  assert.equal(a.status, 302)
  assert.equal(a.headers.location, '/consciousness/star?id=main&inner=1')
  const b = await call(inner, '/consciousness/inner?id=xiaoming')
  assert.equal(b.status, 302)
  assert.equal(b.headers.location, '/consciousness/star?id=xiaoming&inner=1')
  const c = await call(starInner, '/consciousness/star/inner?id=xiaohong')
  assert.equal(c.status, 302)
  assert.equal(c.headers.location, '/consciousness/star?id=xiaohong&inner=1')
  const d = await call(inner, '/consciousness/inner?id=bad%2Fname')
  assert.equal(d.headers.location, '/consciousness/star?id=main&inner=1', '非法海名回退 main')
})

test('旧星图页：回主页改为 /consciousness?sea=（新默认下 302 进新面板）；其它旧结构仍在', () => {
  const html = readFileSync(HTML_PATH, 'utf8')
  assert.ok(!html.includes('<div id="seas"></div>'), '#seas 容器应删掉')
  assert.ok(html.includes('海与绑窗口已搬到主页'), '帮助文案应改')
  assert.ok(html.includes('const DATA = '), '旧星图页本体没换')
  assert.ok(html.includes('<canvas id="c"></canvas>'), '旧 Canvas 动画代码没动')
  assert.ok(html.includes('id="archBtn"'), '旧工具栏还在')
  assert.ok(html.includes('id="backHome"') && html.includes('← 回识海主页'), '星图左上角有回主页按钮')
  assert.ok(html.includes('id="homeBtn"') && html.includes('← 回主页'), '工具栏有回主页入口')
  // 回主页：新默认下转到 /consciousness?sea=（保留 /consciousness/home 兼容，不再写死旧的）
  assert.ok(html.includes('id="backHome" href="/consciousness?sea=main"'), 'backHome 回主页应指 /consciousness?sea=')
  assert.ok(html.includes('id="homeBtn" href="/consciousness?sea=main"'), 'homeBtn 回主页应指 /consciousness?sea=')
  assert.ok(html.includes("hb.setAttribute('href','/consciousness?sea='+encodeURIComponent(sea))"), '按当前海替换回主页链接')
  assert.ok(!html.includes('/consciousness/home?sea='), '旧星图里不再留 /consciousness/home?sea= 写死链接')
  assert.ok(html.includes("['archBtn','storyBtn','workBtn','backHome','homeBtn']"), '旧页 .mini 入口按当前海替换的脚本在')
})

test('挂载互不冲突：routes + fusion 面板同一 ctx 无重复 path；302→面板页（带 base）→数据/资源都能开', async () => {
  const routes = []
  const ctx = { effect: (fn) => { fn(); return () => {} }, webServer: { register: (r) => { routes.push(r); return () => {} } } }
  mountRoutes(ctx)
  mountFusionPanel(ctx, { root: NEW_ROOT, env: { ...process.env, USERPROFILE: HOME, HOME, C2_FUSION_PANEL: '' } })
  const paths = routes.map((r) => r.path)
  assert.equal(new Set(paths).size, paths.length, '不能有重复注册的 exact 路由（DSH 对重复 path 会抛错）')
  for (const p of FUSION_PANEL_ROUTES) assert.ok(paths.includes(p), 'fusion 路由缺 ' + p)

  // 跟着默认入口走一遍：/consciousness?id=main → 302 → /consciousness/home?sea=main → 页面带 base → 相对资源在 /consciousness/home/* 能取
  const entry = routes.find((r) => r.path === '/consciousness')
  const r1 = await call(entry, '/consciousness?id=main')
  assert.equal(r1.status, 302)
  assert.equal(r1.headers.location, '/consciousness/home?sea=main')
  const homeRoute = routes.find((r) => r.path === '/consciousness/home')
  const page = await call(homeRoute, r1.headers.location)
  assert.equal(page.status, 200)
  assert.ok(page.body.includes('<base href="/consciousness/home/">'))
  const dataRoute = routes.find((r) => r.path === '/consciousness/home/real-v04-data.js')
  const d = await call(dataRoute, '/consciousness/home/real-v04-data.js?sea=main')
  assert.equal(d.status, 200)
  assert.match(d.body, /window\.__V04=/)
  const jsRoute = routes.find((r) => r.path === '/consciousness/home/proposals.js')
  const js = await call(jsRoute, '/consciousness/home/proposals.js')
  assert.equal(js.status, 200)
  assert.equal(js.headers['content-type'], 'text/javascript; charset=utf-8')

  // 旧星图仍走旧页 + 新根数据
  const star = routes.find((r) => r.path === '/consciousness/star')
  const s = await call(star, '/consciousness/star?id=main')
  assert.equal(s.status, 200)
  assert.ok(s.body.includes('新根主海卡-测试'))
})
