#!/usr/bin/env node
/**
 * 收尾 F2 · wants 面板/API（GET/POST /api/wants）+ 身份块回归（2026-12-28）
 * 临时根 + 真 http.Server；按海、C2_PANEL_ACTIONS=0、C2_WANTS=0、去重、close、无正文/路径泄漏。
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { TEST_HOME, tempRoot, childEnv, realLiveRoot } from './helpers/test-isolation.mjs'

const SELF = fileURLToPath(import.meta.url)
const CHILD = 'C2_WANTS_PANEL_CASE'
const MODE = process.env[CHILD] || ''

function spawnCase(mode, extra = {}) {
  const home = TEST_HOME
  const base = tempRoot('wants-' + mode)
  const env = childEnv({ home, root: base, extra: { [CHILD]: mode, C2_FUSION_PANEL: '1', C2_PANEL_ACTIONS: '1', ...extra } })
  const r = spawnSync(process.execPath, [SELF], { env, encoding: 'utf8', timeout: 120000, windowsHide: true })
  const line = String(r.stdout || '').split(/\r?\n/).filter((x) => x.startsWith('__RESULT__')).pop()
  let res = null; try { res = JSON.parse(String(line || '').slice('__RESULT__'.length)) } catch {}
  if (r.status !== 0 || !res || res.ok !== true) throw new Error(`wants 面板 case=${mode} 失败(status=${r.status})：${String(r.stderr || r.stdout || '').slice(-3200)}`)
  return res
}

if (MODE) {
  const run = async () => {
    const root = process.env.CONSCIOUSNESS_HOME
    // 2026-12-28 H5：别绑死 helper 临时目录名的字面前缀；按「在临时 HOME 下 + 不是真实 live 根」判。
    assert.ok(
      root && root.toLowerCase().startsWith(TEST_HOME.toLowerCase())
        && root.toLowerCase() !== realLiveRoot().toLowerCase(),
      'root 必须是临时根（在 TEST_HOME 下且非 live）：' + root,
    )
    const fr = await import('../lib/fusion-root.js')
    const { ensureSea } = fr
    const { mountFusionPanel } = await import('../lib/fusion-mount.js')
    const { buildIdentityContext } = await import('../lib/fusion-identity-context.js')
    const { addWant, listWants } = await import('../lib/fusion-life.js')
    const A = ensureSea(root, 'alpha', { name: '甲海' })
    const B = ensureSea(root, 'beta', { name: '乙海' })
    const M = ensureSea(root, 'main', { name: '主海' })
    const alphaFile = join(A.identity, 'wants.jsonl')
    const betaFile = join(B.identity, 'wants.jsonl')
    const mainFile = join(M.identity, 'wants.jsonl')
    const json = async (res) => { const t = await res.text(); let j = null; try { j = JSON.parse(t) } catch {}; return { status: res.status, j, t } }
    async function startPanel(envExtra) {
      const routes = []
      const ctx = { effect: (fn) => { fn(); return () => {} }, webServer: { register: (...rs) => { for (const r of rs.flat()) routes.push(r); return () => {} } } }
      mountFusionPanel(ctx, { root, env: { ...process.env, C2_FUSION_PANEL: '1', C2_PANEL_ACTIONS: '1', ...envExtra }, bootstrap: false })
      const byPath = new Map(); for (const r of routes) if (r.kind === 'exact' && r.path) byPath.set(r.path, r)
      const srv = http.createServer((req, res) => {
        const u = new URL(req.url || '/', 'http://127.0.0.1'); const r = byPath.get(u.pathname)
        if (!r) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('nf'); return }
        Promise.resolve(r.handler(req, res)).catch((e) => { try { res.writeHead(500); res.end(String((e && e.message) || e)) } catch {} })
      })
      await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve))
      return { base: 'http://127.0.0.1:' + srv.address().port, close: () => new Promise((r) => srv.close(r)) }
    }
    const get = (base, p) => fetch(base + p)
    const post = (base, p, body) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

    if (MODE === 'main') {
      const { base, close } = await startPanel({})
      try {
        // 1) GET 空：只读，不建目录/文件、不串海
        const g0 = await json(await get(base, '/consciousness/home/api/wants?sea=alpha'))
        assert.equal(g0.status, 200); assert.equal(g0.j.ok, true); assert.equal(g0.j.sea, 'alpha')
        assert.deepEqual(g0.j.open, []); assert.deepEqual(g0.j.closed, []); assert.equal(g0.j.openCount, 0)
        assert.equal(existsSync(alphaFile), false, 'GET wants 不能建 wants.jsonl')
        assert.equal(existsSync(betaFile), false); assert.equal(existsSync(mainFile), false)
        assert.ok(!g0.t.includes('undefined'), 'GET 响应不含 undefined 串')
        assert.ok(!g0.t.includes(root), 'GET 不能带绝对路径')
        assert.equal('file' in g0.j, false, 'GET 不能带 file 绝对路径')

        // 2) 参数/长度校验：空、超长、坏 action 都不落盘
        for (const [body, code, label] of [[{ action: 'add', text: '   ' }, 400, '空正文'], [{ action: 'add', text: '甲'.repeat(501) }, 400, '超长'], [{ action: 'nope' }, 400, '坏 action']]) {
          const r = await json(await post(base, '/consciousness/home/api/wants?sea=alpha', body))
          assert.equal(r.status, code, label + '：' + r.t.slice(0, 120)); assert.equal(r.j.ok, false)
        }
        assert.equal(existsSync(alphaFile), false, '校验失败不能落盘')

        // 3) add alpha → 只落 alpha；beta/main 不见
        const add1 = await json(await post(base, '/consciousness/home/api/wants?sea=alpha', { action: 'add', text: '想学会游泳' }))
        assert.equal(add1.status, 200, 'add：' + add1.t.slice(0, 200)); assert.equal(add1.j.ok, true); assert.equal(add1.j.action, 'add'); assert.equal(add1.j.deduped, false)
        assert.equal(add1.j.openCount, 1); assert.equal(add1.j.want.source, 'user'); assert.equal(add1.j.want.closedBy, null)
        assert.equal(existsSync(alphaFile), true); assert.equal(existsSync(betaFile), false); assert.equal(existsSync(mainFile), false)
        const rowsA = readFileSync(alphaFile, 'utf8').trim().split(/\r?\n/).map((x) => JSON.parse(x))
        assert.equal(rowsA.length, 1); assert.equal(rowsA[0].source, 'user'); assert.equal(rowsA[0].text, '想学会游泳')
        const gA = await json(await get(base, '/consciousness/home/api/wants?sea=alpha'))
        assert.equal(gA.j.openCount, 1); assert.equal(gA.j.open[0].text, '想学会游泳'); assert.equal(gA.j.closedCount, 0)
        const gB = await json(await get(base, '/consciousness/home/api/wants?sea=beta'))
        assert.equal(gB.j.openCount, 0); assert.equal(gB.t.includes('想学会游泳'), false, 'beta 不能读到 alpha 的正文')
        const gM = await json(await get(base, '/consciousness/home/api/wants'))
        assert.equal(gM.j.sea, 'main'); assert.equal(gM.j.openCount, 0); assert.equal(gM.t.includes('想学会游泳'), false, 'main 不能读到 alpha 的正文')

        // 4) 去重：同文（带尾标点/空白）不重复写
        const addDup = await json(await post(base, '/consciousness/home/api/wants?sea=alpha', { action: 'add', text: '  想学会游泳。 ' }))
        assert.equal(addDup.status, 200); assert.equal(addDup.j.deduped, true, '应去重：' + addDup.t.slice(0, 160)); assert.equal(addDup.j.openCount, 1)
        assert.equal(readFileSync(alphaFile, 'utf8').trim().split(/\r?\n/).length, 1, '去重后仍 1 行')

        // 5) 身份块回归：open 进身份块
        const ctxOpen = buildIdentityContext({ root, sea: 'alpha' })
        assert.equal(ctxOpen.wantsOpen, 1, 'open want 要进身份块计数：' + JSON.stringify({ w: ctxOpen.wantsOpen, t: ctxOpen.wantsTotal }))
        assert.ok(String(ctxOpen.text || '').includes('想学会游泳'), '身份块要带 open 的想要正文')
        // beta 身份块不含 alpha 的
        const ctxB = buildIdentityContext({ root, sea: 'beta' })
        assert.ok(!String(ctxB.text || '').includes('想学会游泳'), 'beta 身份块不能串 alpha 的想要')

        // 6) close：本人显式；写后回读；身份块不再带
        const id = add1.j.id
        const close1 = await json(await post(base, '/consciousness/home/api/wants?sea=alpha', { action: 'close', id }))
        assert.equal(close1.status, 200, 'close：' + close1.t.slice(0, 200)); assert.equal(close1.j.ok, true); assert.equal(close1.j.action, 'close'); assert.equal(close1.j.openCount, 0); assert.equal(close1.j.closedCount, 1)
        assert.equal(close1.j.want.closedBy, 'user'); assert.ok(close1.j.want.doneAt)
        const rowsA2 = readFileSync(alphaFile, 'utf8').trim().split(/\r?\n/).map((x) => JSON.parse(x))
        assert.equal(rowsA2.length, 1, 'close 不追加墓碑，改写原行'); assert.equal(rowsA2[0].open, false); assert.equal(rowsA2[0].done, true); assert.equal(rowsA2[0].closedBy, 'user')
        const ctxClosed = buildIdentityContext({ root, sea: 'alpha' })
        assert.equal(ctxClosed.wantsOpen, 0, '关闭后身份块不再计 open'); assert.ok(!String(ctxClosed.text || '').includes('想学会游泳'), '关闭后身份块不再带正文')
        const gA2 = await json(await get(base, '/consciousness/home/api/wants?sea=alpha'))
        assert.equal(gA2.j.openCount, 0); assert.equal(gA2.j.closedCount, 1); assert.equal(gA2.j.closed[0].text, '想学会游泳'); assert.equal(gA2.j.closed[0].closedBy, 'user')

        // 7) close 不存在 / 空参数 → 如实报错，不写
        const closeBad = await json(await post(base, '/consciousness/home/api/wants?sea=alpha', { action: 'close', text: '没有这条' }))
        assert.equal(closeBad.status, 404, '不存在 close 应 404：' + closeBad.t.slice(0, 160)); assert.equal(closeBad.j.ok, false)
        assert.equal(closeBad.t.includes('home旧') || closeBad.t.includes('想学会游泳'), false, 'close 错误不泄漏其它正文')
        const closeEmpty = await json(await post(base, '/consciousness/home/api/wants?sea=alpha', { action: 'close' }))
        assert.equal(closeEmpty.status, 400); assert.equal(closeEmpty.j.ok, false)
        // beta 仍未建文件
        assert.equal(existsSync(betaFile), false)
        console.log('__RESULT__' + JSON.stringify({ ok: true, mode: MODE }))
      } finally { await close() }
    } else if (MODE === 'switches') {
      // 开关：C2_PANEL_ACTIONS=0 只关写（GET 仍可）；C2_WANTS=0 拒 add、close 仍可
      addWant({ root, sea: 'alpha', text: '先开着的一条', source: 'user' })
      const openBefore = listWants({ root, sea: 'alpha' })
      assert.equal(openBefore.openCount, 1)
      // (a) C2_PANEL_ACTIONS=0
      const s0 = await startPanel({ C2_PANEL_ACTIONS: '0' })
      try {
        const g = await json(await get(s0.base, '/consciousness/home/api/wants?sea=alpha'))
        assert.equal(g.status, 200); assert.equal(g.j.ok, true); assert.equal(g.j.openCount, 1, 'C2_PANEL_ACTIONS=0 读仍可用')
        const p = await json(await post(s0.base, '/consciousness/home/api/wants?sea=alpha', { action: 'add', text: '不该写进去' }))
        assert.equal(p.status, 403, 'C2_PANEL_ACTIONS=0 写应 403：' + p.t.slice(0, 160)); assert.equal(p.j.ok, false)
        const rows = readFileSync(join(A.identity, 'wants.jsonl'), 'utf8').trim().split(/\r?\n/).map((x) => JSON.parse(x))
        assert.equal(rows.length, 1, '关写时不能落盘')
      } finally { await s0.close() }
      // (b) C2_WANTS=0：add 拒绝；close 仍可
      const s1 = await startPanel({ C2_PANEL_ACTIONS: '1', C2_WANTS: '0' })
      try {
        const addOff = await json(await post(s1.base, '/consciousness/home/api/wants?sea=alpha', { action: 'add', text: 'wants关写的一条' }))
        assert.equal(addOff.status, 403, 'C2_WANTS=0 add 应 403：' + addOff.t.slice(0, 160)); assert.equal(addOff.j.ok, false); assert.equal(addOff.j.skipped, 'wants_off')
        const rows = readFileSync(join(A.identity, 'wants.jsonl'), 'utf8').trim().split(/\r?\n/).map((x) => JSON.parse(x))
        assert.equal(rows.length, 1, 'C2_WANTS=0 不能加')
        const g = await json(await get(s1.base, '/consciousness/home/api/wants?sea=alpha'))
        assert.equal(g.j.openCount, 1)
        const id = openBefore.open[0].id
        const closeOk = await json(await post(s1.base, '/consciousness/home/api/wants?sea=alpha', { action: 'close', id }))
        assert.equal(closeOk.status, 200, 'C2_WANTS=0 close 仍应可：' + closeOk.t.slice(0, 200)); assert.equal(closeOk.j.ok, true); assert.equal(closeOk.j.openCount, 0); assert.equal(closeOk.j.closedCount, 1)
        const rows2 = readFileSync(join(A.identity, 'wants.jsonl'), 'utf8').trim().split(/\r?\n/).map((x) => JSON.parse(x))
        assert.equal(rows2[0].open, false); assert.equal(rows2[0].closedBy, 'user')
        console.log('__RESULT__' + JSON.stringify({ ok: true, mode: MODE }))
      } finally { await s1.close() }
    } else {
      throw new Error('未知 case：' + MODE)
    }
  }
  run().catch((e) => { console.error(e && e.stack || e); process.exit(1) })
} else {
  test('F2 wants 面板/API：按海 open/closed、只读不建目录、add/close、去重、校验、无正文/路径泄漏、身份块回归', () => {
    const r = spawnCase('main'); assert.equal(r.ok, true)
  })
  test('F2 wants 写开关：C2_PANEL_ACTIONS=0 只关写；C2_WANTS=0 拒 add、close 仍可', () => {
    const r = spawnCase('switches'); assert.equal(r.ok, true)
  })
}
