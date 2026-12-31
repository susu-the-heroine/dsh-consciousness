#!/usr/bin/env node
/**
 * 收尾 G9 · 主入口 /consciousness 与侧栏 iframe 跟窗口绑定（2026-12-28）
 * 临时 HOME + 临时 root（D1 helper）+ 真 http.Server；不读/写 live。
 * 覆盖：绑定 beta 窗口 /consciousness 302 到 beta；显式 ?sea/?id 优先；?sid 优先于 env；
 *       /shitai 同口径；无信号回 main；/consciousness/star 只认显式；防串海；client 带 sid 的契约。
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { TEST_HOME, tempRoot, childEnv, realLiveRoot } from './helpers/test-isolation.mjs'

const SELF = fileURLToPath(import.meta.url)
const CHILD = 'C2_ENTRY_BINDING_CASE'

function spawnChild() {
  const home = TEST_HOME
  const root = tempRoot('entry-binding')
  const env = childEnv({ home, root, extra: { [CHILD]: '1', C2_FUSION_PANEL: '1', C2_PANEL_ACTIONS: '1', DSH_SESSION_ID: 'w-env' } })
  const r = spawnSync(process.execPath, [SELF], { env, encoding: 'utf8', timeout: 120000, windowsHide: true })
  const line = String(r.stdout || '').split(/\r?\n/).filter((x) => x.startsWith('__RESULT__')).pop()
  let res = null; try { res = JSON.parse(String(line || '').slice('__RESULT__'.length)) } catch {}
  if (r.status !== 0 || !res || res.ok !== true) throw new Error(`entry-binding 失败(status=${r.status})：${String(r.stderr || r.stdout || '').slice(-3200)}`)
  return res
}

if (process.env[CHILD]) {
  const run = async () => {
    const home = process.env.USERPROFILE, root = process.env.CONSCIOUSNESS_HOME
    // 2026-12-28 H5：按「在临时 HOME 下 + 非 live」判，不绑死 helper 目录名字面前缀。
    const live = realLiveRoot().toLowerCase()
    assert.ok(root && root.toLowerCase().startsWith(TEST_HOME.toLowerCase()) && root.toLowerCase() !== live, 'root 必须是临时根：' + root)
    assert.ok(home && home.toLowerCase() === TEST_HOME.toLowerCase() && home.toLowerCase() !== live, 'HOME 必须是临时目录：' + home)
    const fr = await import('../lib/fusion-root.js')
    const { ensureSea, writeJsonAtomic } = fr
    const fb = await import('../lib/fusion-bindings.js')
    const { bindWindow } = fb
    const { mountRoutes, entrySeaFor, shitaiLocation } = await import('../lib/routes.js')
    const { mountFusionPanel } = await import('../lib/fusion-mount.js')
    const A = ensureSea(root, 'alpha', { name: '甲海' })
    const B = ensureSea(root, 'beta', { name: '乙海' })
    const M = ensureSea(root, 'main', { name: '主海' })
    writeJsonAtomic(join(A.evidence, 'data.json'), { points: [{ id: 1, title: '甲卡', text: '只在甲海' }], edges: [] })
    writeJsonAtomic(join(B.evidence, 'data.json'), { points: [{ id: 2, title: '乙卡', text: '只在乙海' }], edges: [] })
    writeJsonAtomic(join(M.evidence, 'data.json'), { points: [{ id: 3, title: '主卡', text: '只在主海' }], edges: [] })
    bindWindow(root, 'beta', 'w-beta')
    bindWindow(root, 'alpha', 'w-alpha')
    bindWindow(root, 'beta', 'w-env')

    // 1) 入口解析纯函数：与 /shitai 同口径
    const cases = [
      ['/consciousness', { DSH_SESSION_ID: 'w-env' }, 'beta', 'env sid 绑定 beta'],
      ['/shitai', { DSH_SESSION_ID: 'w-env' }, 'beta', '/shitai env 同口径'],
      ['/consciousness?sea=main', { DSH_SESSION_ID: 'w-env' }, 'main', '显式 sea 优先'],
      ['/consciousness?id=alpha', { DSH_SESSION_ID: 'w-env' }, 'alpha', '显式 id 优先'],
      ['/consciousness?sid=w-alpha', { DSH_SESSION_ID: 'w-env' }, 'alpha', '显式 sid 优先于 env'],
      ['/consciousness?sea=beta&sid=w-alpha', { DSH_SESSION_ID: 'w-env' }, 'beta', '显式 sea 压过 sid'],
      ['/consciousness', {}, 'main', '无信号默认 main'],
      ['/shitai', {}, 'main', '/shitai 无信号 main'],
      ['/consciousness?sea=..%2Fx', {}, 'main', '非法显式 + 无绑定 → main'],
    ]
    for (const [url, env, want, label] of cases) {
      const got = entrySeaFor(url, { root, env })
      assert.equal(got, want, `entrySea ${label}：${url} → ${got}（期望 ${want}）`)
      if (url.startsWith('/shitai')) assert.equal(shitaiLocation(url, { root, env }), '/consciousness/home?sea=' + want + '#identity', `${label}：/shitai 同口径`)
    }

    // 2) 真 HTTP：/consciousness 302、/shitai 一致、星图只认显式、防串海
    const routes = []
    const ctx = { effect: (fn) => { fn(); return () => {} }, webServer: { register: (...rs) => { for (const r of rs.flat()) routes.push(r); return () => {} } } }
    mountRoutes(ctx)
    mountFusionPanel(ctx, { root, env: { ...process.env, C2_FUSION_PANEL: '1', C2_PANEL_ACTIONS: '1' }, bootstrap: false })
    const byPath = new Map(); for (const r of routes) if (r.kind === 'exact' && r.path) byPath.set(r.path, r)
    const srv = http.createServer((req, res) => {
      const u = new URL(req.url || '/', 'http://127.0.0.1'); const r = byPath.get(u.pathname)
      if (!r) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('nf'); return }
      Promise.resolve(r.handler(req, res)).catch((e) => { try { res.writeHead(500); res.end(String((e && e.message) || e)) } catch {} })
    })
    await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve))
    const base = 'http://127.0.0.1:' + srv.address().port
    try {
      const redirect = async (p) => { const r = await fetch(base + p, { redirect: 'manual' }); return { status: r.status, loc: r.headers.get('location') || '' } }
      const r1 = await redirect('/consciousness')
      assert.equal(r1.status, 302); assert.equal(r1.loc, '/consciousness/home?sea=beta', '绑定 beta 窗口点侧栏 → 乙海面板')
      const r2 = await redirect('/consciousness?sea=main')
      assert.equal(r2.loc, '/consciousness/home?sea=main', '显式 sea 优先')
      const r3 = await redirect('/consciousness?id=alpha')
      assert.equal(r3.loc, '/consciousness/home?sea=alpha', '显式 id 优先')
      const r4 = await redirect('/consciousness?sid=w-alpha')
      assert.equal(r4.loc, '/consciousness/home?sea=alpha', '?sid 优先于 env')
      const r5 = await redirect('/consciousness?inner=1')
      assert.equal(r5.loc, '/consciousness/star?id=beta&inner=1', 'inner 跟绑定海')
      const r6 = await redirect('/shitai')
      assert.equal(r6.status, 302); assert.equal(r6.loc, '/consciousness/home?sea=beta#identity', '/shitai env 同口径')
      const r7 = await redirect('/shitai?sid=w-alpha')
      assert.equal(r7.loc, '/consciousness/home?sea=alpha#identity', '/shitai sid 同口径')
      const r8 = await redirect('/shitai?sea=main')
      assert.equal(r8.loc, '/consciousness/home?sea=main#identity', '/shitai 显式 sea')
      const r9 = await redirect('/consciousness?sea=..%2Fx')
      assert.equal(r9.loc, '/consciousness/home?sea=beta', '非法显式回退 env 绑定（与 /shitai 同口径）')
      // 旧星图只认显式：无 sea 保持 main，不被 env 绑定带偏
      const s0 = await fetch(base + '/consciousness/star'); const h0 = await s0.text()
      assert.equal(s0.status, 200); assert.ok(h0.includes('主卡'), 'star 无 sea → main'); assert.ok(!h0.includes('乙卡') && !h0.includes('甲卡'), 'star 不串海')
      const sA = await fetch(base + '/consciousness/star?id=alpha'); const hA = await sA.text()
      assert.equal(sA.status, 200); assert.ok(hA.includes('甲卡'), 'star?id=alpha 注入甲海'); assert.ok(!hA.includes('乙卡') && !hA.includes('主卡'), 'star 只读甲海')
      const sB = await fetch(base + '/consciousness/star?id=beta'); const hB = await sB.text()
      assert.ok(hB.includes('乙卡') && !hB.includes('甲卡'), 'star?id=beta 只读乙海')
      // 旧 home?sea= 兼容、mini 兼容
      const h1 = await fetch(base + '/consciousness/home?sea=alpha'); assert.equal(h1.status, 200)
      const h2 = await fetch(base + '/consciousness?mini=1&id=alpha'); const b2 = await h2.text()
      assert.equal(h2.status, 200); assert.ok(b2.includes('甲卡') && !b2.includes('乙卡'), 'mini 显式 id 仍读甲海')
      // 防串海：alpha 绑定窗口绝不进 beta
      const r10 = await redirect('/consciousness?sid=w-alpha'); assert.equal(r10.loc, '/consciousness/home?sea=alpha')
    } finally { await new Promise((r) => srv.close(r)) }

    // 3) client.js 契约：拿到当前主视图 sid 就带 ?sid=；slot 注册把标准 props 传进组件
    const client = readFileSync(join(process.cwd(), 'client.js'), 'utf8')
    assert.ok(client.includes('retainedBy') && client.includes('mainView'), 'client 应通过 useSessions.retainedBy.mainView 找当前会话')
    assert.ok(client.includes("SRC + '?sid='"), 'client iframe src 应带 ?sid=')
    assert.ok(client.includes('(props) => h(MainPage, props)'), 'main slot 注册应把标准 props 传进 MainPage')
    assert.ok(client.includes('(props) => h(SettingsPanel, props)'), 'settings slot 注册应把标准 props 传进 SettingsPanel')
    console.log('__RESULT__' + JSON.stringify({ ok: true }))
  }
  run().catch((e) => { console.error(e && e.stack || e); process.exit(1) })
} else {
  test('G9 入口绑定：/consciousness 跟窗口绑定海（302/iframe 契约），显式 sea/id/sid 优先，/shitai 同口径，星图只认显式，无信号 main，防串海', () => {
    const r = spawnChild(); assert.equal(r.ok, true)
  })
}
