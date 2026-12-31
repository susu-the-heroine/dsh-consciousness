import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import http from 'node:http'
import { TEST_HOME } from './helpers/test-isolation.mjs'
import { writeSyntheticSea } from '../experiments/consolidate/synthetic.mjs'
import { mountFusionPanel, FUSION_PANEL_ROUTES, handlePanelPost } from '../lib/fusion-mount.js'
import { sleepConsolidateTick, sleepPanelView, effectiveSleep, sleepPaths } from '../lib/consolidate.js'
import { layoutFor, writeJsonAtomic } from '../lib/fusion-root.js'

const T0 = Date.UTC(2026, 11, 28, 14, 0, 0)
const sha = (f) => createHash('sha256').update(readFileSync(f)).digest('hex')
const temp = (p = 'h16-panel-') => mkdtempSync(join(TEST_HOME, p))

function seedIdentity(root, sea) {
  const l = layoutFor(root, sea)
  mkdirSync(l.identity, { recursive: true })
  writeJsonAtomic(join(l.identity, 'identity.json'), { version: 2, name: sea, aliases: [], relationship: '并肩', boundaries: [], goals: [], projects: [], tone: { address: sea, style: '' }, updatedAt: '2026-12-27T00:00:00Z' })
  writeJsonAtomic(join(l.identity, 'persona.json'), { text: '', updatedAt: '2026-12-27T00:00:00Z' })
  for (const f of ['identity.jsonl', 'self.jsonl', 'narrative.jsonl', 'episodes.jsonl']) {
    try { writeFileSync(join(l.identity, f), '', 'utf8') } catch {}
  }
}

function seedSea(root, sea, { total = 400, seed = 20261228, limit = 5 } = {}) {
  writeSyntheticSea(root, sea, { total, seed })
  seedIdentity(root, sea)
  const r = sleepConsolidateTick({ root, sea, force: true, now: T0, env: { C2_SLEEP_LIMIT: String(limit), C2_SLEEP_EVERY_MS: '60000' } })
  return r
}

function mountServer(root, env) {
  const routes = []
  const ctx = { effect: (fn) => { fn(); return () => {} }, webServer: { register: (...rs) => { for (const r of rs.flat()) routes.push(r); return () => {} } } }
  mountFusionPanel(ctx, { root, env: { ...process.env, C2_FUSION_PANEL: '1', C2_PANEL_ACTIONS: '1', ...env }, bootstrap: false })
  return { routes, byPath: new Map(routes.filter((r) => r.kind === 'exact').map((r) => [r.path, r])) }
}

function serve(byPath) {
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url || '/', 'http://127.0.0.1')
    const r = byPath.get(u.pathname)
    if (!r) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('nf'); return }
    Promise.resolve(r.handler(req, res)).catch((e) => { try { res.writeHead(500); res.end(String((e && e.message) || e)) } catch {} })
  })
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve({ srv, base: 'http://127.0.0.1:' + srv.address().port, close: () => new Promise((r) => srv.close(r)) })))
}

function makeReq(base) {
  return (method, path, body, headers = {}) => new Promise((resolve, reject) => {
    const u = new URL(path, base)
    const data = body !== undefined ? JSON.stringify(body) : null
    const h = { ...(data ? { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(data)) } : {}), ...headers }
    const q = http.request({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, method, headers: h }, (res) => {
      let t = ''
      res.setEncoding('utf8')
      res.on('data', (c) => { t += c })
      res.on('end', () => { let j = null; try { j = JSON.parse(t) } catch {}; resolve({ status: res.statusCode, t, j }) })
    })
    q.on('error', reject)
    if (data) q.write(data)
    q.end()
  })
}

test('提案箱 API：GET 按海列待决（合并/冲突/待复核），不吐路径、不建目录；C2_PANEL_ACTIONS=0 只读 403', async () => {
  const root = temp()
  try {
    const seedA = seedSea(root, 'alpha', { total: 400, limit: 5 })
    const seedB = seedSea(root, 'beta', { total: 400, limit: 2, seed: 20260101 })
    assert.equal(seedA.added, 15)
    assert.equal(seedB.added, 6)
    const dataA = join(root, 'seas', 'alpha', 'data.json')
    const dataB = join(root, 'seas', 'beta', 'data.json')
    const hashA = sha(dataA), hashB = sha(dataB)
    const m = mountServer(root, {})
    assert.equal(FUSION_PANEL_ROUTES.length, 79, '路由数应为 79')
    assert.ok(m.byPath.has('/consciousness/home/api/consolidate'))
    assert.ok(m.byPath.has('/consciousness/panel/consolidate'))
    assert.ok(m.byPath.has('/consciousness/home/v04-consolidate.js'))
    const srv = await serve(m.byPath); const req = makeReq(srv.base)
    try {
      const g = await req('GET', '/consciousness/home/api/consolidate?sea=alpha')
      assert.equal(g.status, 200)
      const j = g.j
      assert.equal(j.ok, true)
      assert.equal(j.sea, 'alpha')
      assert.equal(j.canAct, true)
      assert.equal(j.counts.pending, 15)
      assert.deepEqual(j.counts.pendingByKind, { merge: 5, conflict: 5, review: 5 })
      assert.equal(j.proposals.length, 15)
      assert.equal(j.policy.autoMerge, false)
      assert.equal(j.policy.autoApply, false)
      assert.ok(j.last && j.last.added === 15 && j.last.ms >= 0)
      assert.ok(j.counts.pendingBatches.length >= 1)
      const kinds = j.proposals.reduce((acc, p) => { acc[p.kind] = (acc[p.kind] || 0) + 1; return acc }, {})
      assert.deepEqual(kinds, { merge: 5, conflict: 5, review: 5 })
      for (const p of j.proposals) {
        assert.ok(p.id && p.kindLabel && p.why, '提案缺 id/类名/why')
        assert.ok(Array.isArray(p.cards) && p.cards.length >= 1, '提案缺证据卡')
        assert.equal(p.autoApply, false)
        if (p.kind === 'merge') {
          assert.equal(p.cards.length, 2)
          assert.equal(p.cards[0].role, '主卡')
          assert.match(p.scoreNote, /近重复分/)
        }
        if (p.kind === 'conflict') assert.equal(p.cards.length, 2)
        if (p.kind === 'review') assert.ok(['confirm', 'doubt', 'annotate'].includes(p.suggested))
      }
      assert.equal(g.t.includes(root), false, 'GET 泄露了绝对路径')
      assert.equal(g.t.includes('state/consolidate'), false, 'GET 泄露内部账本路径')
      // 别名 GET
      const g2 = await req('GET', '/consciousness/panel/consolidate?sea=alpha')
      assert.equal(g2.status, 200)
      assert.equal(g2.j.counts.pending, 15)
      // 按海：beta 只有 6 条；alpha 不受影响
      const gb = await req('GET', '/consciousness/home/api/consolidate?sea=beta')
      assert.equal(gb.j.sea, 'beta')
      assert.equal(gb.j.counts.pending, 6)
      assert.deepEqual(gb.j.counts.pendingByKind, { merge: 2, conflict: 2, review: 2 })
      assert.equal((await req('GET', '/consciousness/home/api/consolidate?sea=alpha')).j.counts.pending, 15)
      // 前端资产 + 页面脚本引用
      const asset = await req('GET', '/consciousness/home/v04-consolidate.js')
      assert.equal(asset.status, 200)
      assert.match(asset.t, /data-v04sl-reject/)
      assert.match(asset.t, /data-v04sl-rollback/)
      assert.match(asset.t, /data-v04sl-empty/)
      assert.match(asset.t, /data-v04sl-error/)
      assert.match(asset.t, /api\/consolidate/)
      const page = await req('GET', '/consciousness/home?sea=alpha')
      assert.equal(page.status, 200)
      assert.match(page.t, /v04-consolidate\.js/)
      // 空海：不建 state 目录、不报错
      const emptyRoot = temp('h16-panel-empty-')
      try {
        const em = mountServer(emptyRoot, {})
        const es = await serve(em.byPath); const ereq = makeReq(es.base)
        try {
          const ge = await ereq('GET', '/consciousness/home/api/consolidate?sea=emptysea')
          assert.equal(ge.status, 200)
          assert.equal(ge.j.ok, true)
          assert.equal(ge.j.counts.pending, 0)
          assert.equal(ge.j.proposals.length, 0)
          assert.equal(ge.j.hasLedger, false)
          assert.equal(existsSync(join(emptyRoot, 'state', 'consolidate')), false, '只读 GET 建了 state 目录')
        } finally { await es.close() }
      } finally { rmSync(emptyRoot, { recursive: true, force: true }) }
      // C2_PANEL_ACTIONS=0：GET 仍可读但 canAct=false；POST 403
      const m0 = mountServer(root, { C2_PANEL_ACTIONS: '0' })
      const s0 = await serve(m0.byPath); const r0 = makeReq(s0.base)
      try {
        const g0 = await r0('GET', '/consciousness/home/api/consolidate?sea=alpha')
        assert.equal(g0.status, 200)
        assert.equal(g0.j.canAct, false)
        const p0 = await r0('POST', '/consciousness/home/api/consolidate?sea=alpha', { action: 'reject', id: j.proposals[0].id, sea: 'alpha' })
        assert.equal(p0.status, 403)
        assert.equal(p0.j.ok, false)
        assert.equal(effectiveSleep(root, 'alpha').proposals.filter((x) => x.status === 'pending').length, 15, '403 还改了账本')
        const direct = await handlePanelPost(root, '/consciousness/home/api/consolidate', { action: 'reject', id: j.proposals[0].id, sea: 'alpha' }, { env: { C2_PANEL_ACTIONS: '0' } })
        assert.equal(direct.status, 403)
        // 直接 handlePanelPost 写动作（开关开）也能用
        const directOk = await handlePanelPost(root, '/consciousness/home/api/consolidate', { action: 'reject', id: j.proposals[0].id, sea: 'alpha' }, { env: { C2_PANEL_ACTIONS: '1' } })
        assert.equal(directOk.status, 200)
        assert.equal(JSON.parse(directOk.body).ok, true)
        // 无效海名直接拒（用开写动作的 server，避免先撞 C2_PANEL_ACTIONS=0 的 403）
        const bad = await req('POST', '/consciousness/home/api/consolidate?sea=alpha', { action: 'reject', id: 'x', sea: '../evil' }, {})
        assert.equal(bad.status, 400)
      } finally { await s0.close() }
      assert.equal(sha(dataA), hashA, 'alpha data.json 被面板改了')
      assert.equal(sha(dataB), hashB, 'beta data.json 被面板改了')
    } finally { await srv.close() }
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('提案箱动作：同源校验（evil/null/file/坏 referer 403；缺失兼容/同源放行）、驳回幂等、回滚整批幂等、不复活、不碰 data.json', async () => {
  const root = temp()
  try {
    seedSea(root, 'alpha', { total: 400, limit: 5 })
    const dataA = join(root, 'seas', 'alpha', 'data.json')
    const hashA = sha(dataA)
    const m = mountServer(root, {})
    const srv = await serve(m.byPath); const req = makeReq(srv.base)
    try {
      const list = async () => (await req('GET', '/consciousness/home/api/consolidate?sea=alpha')).j
      let v = await list()
      const pending0 = v.proposals.length
      assert.equal(pending0, 15)
      const mergeA = v.proposals.find((p) => p.kind === 'merge')
      const mergeB = v.proposals.filter((p) => p.kind === 'merge')[1]
      const batchId = mergeA.batchId
      const batchN = v.counts.pendingBatches.find((b) => b.batchId === batchId).pending
      assert.ok(batchN >= 2)
      const post = (body, headers = {}) => req('POST', '/consciousness/home/api/consolidate?sea=alpha', body, headers)

      // 1) 来源校验：跨源 / null / file / 错端口 / 坏 referer 全部 403，且不改账本
      for (const h of [{ origin: 'http://evil.example' }, { origin: 'null' }, { origin: 'file:///x' }, { origin: 'http://127.0.0.1:1' }, { referer: 'http://evil.example/x' }, { origin: 'http://evil.example', referer: srv.base + '/' }]) {
        const r = await post({ action: 'reject', id: mergeA.id, sea: 'alpha' }, h)
        assert.equal(r.status, 403, '坏来源未拒：' + JSON.stringify(h))
        assert.equal(r.j.ok, false)
      }
      assert.equal((await list()).counts.pending, 15, '坏来源改了账本')
      assert.equal(effectiveSleep(root, 'alpha').proposals.find((p) => p.id === mergeA.id).status, 'pending')
      // 缺失来源兼容放行
      const okMiss = await post({ action: 'reject', id: mergeA.id, sea: 'alpha' })
      assert.equal(okMiss.status, 200)
      assert.equal(okMiss.j.ok, true)
      assert.equal(okMiss.j.action, 'reject')
      assert.equal(okMiss.j.idempotent, false)
      assert.equal(okMiss.j.counts.pending, 14)
      assert.equal(effectiveSleep(root, 'alpha').proposals.find((p) => p.id === mergeA.id).status, 'rejected')
      // 同源 Origin 放行 + 幂等重复驳回
      const okSame = await post({ action: 'reject', id: mergeA.id, sea: 'alpha' }, { origin: srv.base })
      assert.equal(okSame.status, 200)
      assert.equal(okSame.j.ok, true)
      assert.equal(okSame.j.idempotent, true)
      assert.equal(okSame.j.counts.pending, 14, '重复驳回落了 pending')
      // 未知 id → 404
      const nf = await post({ action: 'reject', id: 'scp-m-999999-999998', sea: 'alpha' })
      assert.equal(nf.status, 404)
      // 缺 id / 未知 action → 400
      assert.equal((await post({ action: 'reject', sea: 'alpha' })).status, 400)
      assert.equal((await post({ action: 'nope', sea: 'alpha' })).status, 400)
      // 跨海：用 alpha 的 id 去 beta 驳回 → 404，不串海
      const cross = await post({ action: 'reject', id: mergeB.id, sea: 'beta' })
      assert.equal(cross.status, 404, '跨海 reject 居然成功')
      assert.equal(effectiveSleep(root, 'alpha').proposals.find((p) => p.id === mergeB.id).status, 'pending')

      // 2) 回滚整批（同源 referer 放行）：batch 内 pending 全部 rolled_back；幂等
      const rb = await post({ action: 'rollback', batchId, sea: 'alpha' }, { referer: srv.base + '/consciousness/home' })
      assert.equal(rb.status, 200)
      assert.equal(rb.j.ok, true)
      assert.equal(rb.j.action, 'rollback')
      assert.equal(rb.j.count, batchN - 1, `回滚数 ${rb.j.count} != ${batchN - 1}（含已拒 1 条会跳过）`)
      assert.equal(rb.j.idempotent, false)
      const afterRb = effectiveSleep(root, 'alpha')
      assert.equal(afterRb.proposals.filter((p) => p.batchId === batchId).filter((p) => p.status === 'rolled_back').length, batchN - 1)
      assert.equal(afterRb.proposals.find((p) => p.id === mergeA.id).status, 'rejected', '已拒的被回滚覆盖了')
      const rb2 = await post({ action: 'rollback', batchId, sea: 'alpha' })
      assert.equal(rb2.status, 200)
      assert.equal(rb2.j.ok, true)
      assert.equal(rb2.j.count, 0)
      assert.equal(rb2.j.idempotent, true)
      // 未知 batch → 404；缺 target → 400
      assert.equal((await post({ action: 'rollback', batchId: 'scb-nope', sea: 'alpha' })).status, 404)
      assert.equal((await post({ action: 'rollback', sea: 'alpha' })).status, 400)
      assert.equal(sha(dataA), hashA, '动作改了 data.json')
      // 3) 不复活：手动 force 再跑自动 tick（已拒/已回滚不重提，只进下一批）
      const beforeIds = new Set(effectiveSleep(root, 'alpha').proposals.map((p) => p.id))
      const r2 = sleepConsolidateTick({ root, sea: 'alpha', force: true, now: T0 + 120000, env: { C2_SLEEP_LIMIT: '5', C2_SLEEP_EVERY_MS: '60000' } })
      assert.equal(r2.ok, true)
      assert.ok(r2.added > 0, '下一批没进新提案')
      const afterIds = new Set(effectiveSleep(root, 'alpha').proposals.map((p) => p.id))
      assert.equal([...beforeIds].some((id) => !afterIds.has(id)), false, '旧 id 丢了')
      assert.equal(effectiveSleep(root, 'alpha').proposals.find((p) => p.id === mergeA.id).status, 'rejected', '被拒提案复活')
      assert.equal(effectiveSleep(root, 'alpha').proposals.filter((p) => p.batchId === batchId && p.id !== mergeA.id && p.status === 'pending').length, 0, '回滚批复活')
      // 4) 审计/账本所在：动作只写 state/consolidate，不写别的
      assert.equal(existsSync(sleepPaths(root, 'alpha').ledger), true)
      const vEnd = await list()
      assert.equal(vEnd.counts.rejected, 1)
      assert.equal(vEnd.counts.rolled_back, batchN - 1)
      assert.ok(vEnd.recent.length >= 1)
      assert.equal(vEnd.proposals.some((p) => p.status !== 'pending'), false, 'panel 列表混入非 pending')
    } finally { await srv.close() }
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('sleepPanelView：纯只读、不建目录、非 pending 不进列表、保护策略字段齐', () => {
  const root = temp('h16-view-')
  try {
    writeSyntheticSea(root, 'main', { total: 400 })
    const v0 = sleepPanelView(root, 'main')
    assert.equal(v0.ok, true)
    assert.equal(v0.counts.pending, 0)
    assert.equal(v0.proposals.length, 0)
    assert.equal(v0.hasLedger, false)
    assert.equal(existsSync(join(root, 'state')), false, '只读视图建了 state')
    const t = sleepConsolidateTick({ root, sea: 'main', force: true, now: T0, env: { C2_SLEEP_LIMIT: '5' } })
    assert.equal(t.ok, true)
    const v = sleepPanelView(root, 'main', { limit: 3 })
    assert.equal(v.counts.pending, 15)
    assert.equal(v.proposals.length, 3)
    assert.equal(v.pendingTotal, 15)
    assert.equal(v.policy.autoMerge, false)
    assert.equal(v.policy.autoApply, false)
    assert.equal(v.policy.reversible, true)
    assert.match(v.policy.note, /不删卡|不改旧句|人工确认/)
    assert.equal(v.last.added, 15)
    const bad = sleepPanelView(root, '../bad')
    assert.equal(bad.ok, false)
  } finally { rmSync(root, { recursive: true, force: true }) }
})
