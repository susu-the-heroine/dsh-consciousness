import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import http from 'node:http'
import { TEST_HOME } from './helpers/test-isolation.mjs'
import { writeSyntheticSea } from '../experiments/consolidate/synthetic.mjs'
import { mountFusionPanel } from '../lib/fusion-mount.js'
import {
  sleepConsolidateTick, sleepPanelView, sleepMergePreview, sleepApproveMerges,
  rollbackSleepProposals, effectiveSleep, sleepPaths, rejectSleepProposals, contentHash,
} from '../lib/consolidate.js'
import { layoutFor, writeJsonAtomic, readJsonl } from '../lib/fusion-root.js'

const T0 = Date.UTC(2026, 11, 28, 15, 0, 0)
const sha = (buf) => createHash('sha256').update(buf).digest('hex')
const shaF = (f) => sha(readFileSync(f))
const temp = (p = 'h23-apply-') => mkdtempSync(join(TEST_HOME, p))

function seedIdentity(root, sea) {
  const l = layoutFor(root, sea)
  mkdirSync(l.identity, { recursive: true })
  writeJsonAtomic(join(l.identity, 'identity.json'), { version: 2, name: sea, aliases: [], relationship: '并肩', boundaries: [], goals: [], projects: [], tone: { address: sea, style: '' }, updatedAt: '2026-12-27T00:00:00Z' })
  writeJsonAtomic(join(l.identity, 'persona.json'), { text: '', updatedAt: '2026-12-27T00:00:00Z' })
  for (const f of ['identity.jsonl', 'self.jsonl', 'narrative.jsonl', 'episodes.jsonl']) writeFileSync(join(l.identity, f), '', 'utf8')
  mkdirSync(l.raw, { recursive: true })
  return l
}

function seedSea(root, sea, { total = 400, seed = 20261228, limit = 2 } = {}) {
  writeSyntheticSea(root, sea, { total, seed })
  const l = seedIdentity(root, sea)
  writeFileSync(join(l.raw, '2026-12-01.jsonl'), JSON.stringify({ at: 1796100000000, who: 'user', text: '原话：别动 raw' }) + '\n', 'utf8')
  const r = sleepConsolidateTick({ root, sea, force: true, now: T0, env: { C2_SLEEP_LIMIT: String(limit), C2_SLEEP_EVERY_MS: '60000' } })
  return r
}

function mountAt(root, env = {}) {
  const routes = []
  const ctx = { effect: (fn) => { fn(); return () => {} }, webServer: { register: (...rs) => { for (const r of rs.flat()) routes.push(r); return () => {} } } }
  mountFusionPanel(ctx, { root, env: { ...process.env, C2_FUSION_PANEL: '1', C2_PANEL_ACTIONS: '1', ...env }, bootstrap: false })
  const byPath = new Map(routes.filter((r) => r.kind === 'exact').map((r) => [r.path, r]))
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url || '/', 'http://127.0.0.1')
    const r = byPath.get(u.pathname)
    if (!r) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('nf'); return }
    Promise.resolve(r.handler(req, res)).catch((e) => { try { res.writeHead(500); res.end(String((e && e.message) || e)) } catch {} })
  })
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => {
    const base = 'http://127.0.0.1:' + srv.address().port
    const req = (method, path, body, headers = {}) => new Promise((res2, rej) => {
      const u = new URL(path, base)
      const data = body !== undefined ? JSON.stringify(body) : null
      const h = { ...(data ? { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(data)) } : {}), ...headers }
      const q = http.request({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, method, headers: h }, (r2) => {
        let t = ''; r2.setEncoding('utf8'); r2.on('data', (c) => { t += c }); r2.on('end', () => { let j = null; try { j = JSON.parse(t) } catch {}; res2({ status: r2.statusCode, t, j }) })
      })
      q.on('error', rej); if (data) q.write(data); q.end()
    })
    resolve({ base, req, close: () => new Promise((r) => srv.close(r)) })
  }))
}

test('人工批准合并：预览不写 → 批准落卡（主卡 notes/alias/mergedFrom，旧卡 dead+mergedInto，原文/raw/证据不动）→ 幂等 → 回滚恢复原样', async () => {
  const root = temp()
  try {
    seedSea(root, 'alpha', { limit: 2 })
    seedSea(root, 'beta', { limit: 1, seed: 20260101 })
    const dataA = join(root, 'seas', 'alpha', 'data.json')
    const dataB = join(root, 'seas', 'beta', 'data.json')
    const rawA = join(root, 'seas', 'alpha', 'raw', '2026-12-01.jsonl')
    const hashA0 = shaF(dataA), hashB0 = shaF(dataB), rawHash = shaF(rawA)
    const beforeA = JSON.parse(readFileSync(dataA, 'utf8'))
    const beforeBy = new Map(beforeA.points.map((p) => [Number(p.id), p]))
    const v0 = sleepPanelView(root, 'alpha')
    const merges = v0.proposals.filter((p) => p.kind === 'merge')
    assert.equal(v0.counts.pending, 6)
    assert.equal(merges.length, 2)
    assert.equal(merges[0].canApply, true)
    const conflicts = v0.proposals.filter((p) => p.kind === 'conflict')
    const reviews = v0.proposals.filter((p) => p.kind === 'review')
    assert.equal(conflicts.length, 2); assert.equal(reviews.length, 2)
    assert.equal(conflicts[0].canApply, false)
    assert.equal(reviews[0].canApply, false)

    const m = merges[0]
    const pid = m.cards[0].id, sid = m.cards[1].id
    // 跨海用：挑一条 alpha 有、beta 没有的 id（beta 只出 1 条合并；同 id 在两海都有时不算跨海）
    const betaIds = new Set(sleepPanelView(root, 'beta').proposals.map((p) => p.id))
    const crossId = merges.find((p) => !betaIds.has(p.id)).id
    // 1) 预览：不写 data / 不建快照 / 不写 op / 不改状态
    const pv = await mountAt(root)
    try {
      const p = await pv.req('POST', '/consciousness/home/api/consolidate?sea=alpha', { action: 'preview', ids: [m.id], sea: 'alpha' })
      assert.equal(p.status, 200)
      assert.equal(p.j.ok, true)
      assert.equal(p.j.items.length, 1)
      const it = p.j.items[0]
      assert.equal(it.proposalId, m.id)
      assert.equal(it.primaryId, pid)
      assert.equal(it.secondaryId, sid)
      assert.equal(it.keepOriginal, true)
      assert.equal(it.textTouched, false)
      assert.equal(it.rawUntouched, true)
      assert.equal(it.primaryChanges.mergedFromAdd[0], sid)
      assert.ok(Array.isArray(it.primaryChanges.notesAdd) && it.primaryChanges.notesAdd.length >= 1)
      assert.ok(it.primaryChanges.aliasesAdd.length >= 1)
      assert.equal(it.secondaryChanges.dead, true)
      assert.equal(it.secondaryChanges.mergedInto, pid)
      assert.equal(it.secondaryChanges.keepText, true)
      assert.equal(p.j.policy.requiresHumanConfirm, true)
      assert.equal(p.j.policy.autoMerge, false)
      assert.equal(shaF(dataA), hashA0, '预览写了 data')
      assert.equal(existsSync(join(sleepPaths(root, 'alpha').snapshots)), false, '预览建了快照')
      assert.equal(effectiveSleep(root, 'alpha').ops.length, 0, '预览写了 op')
      assert.equal(effectiveSleep(root, 'alpha').proposals.find((x) => x.id === m.id).status, 'pending')
      // 预览：冲突/待复核/空/未知 id/未确认
      const pvC = await pv.req('POST', '/consciousness/home/api/consolidate?sea=alpha', { action: 'preview', ids: [conflicts[0].id, reviews[0].id], sea: 'alpha' })
      assert.equal(pvC.status, 200)
      assert.equal(pvC.j.ok, false)
      assert.equal(pvC.j.errors.some((e) => e.code === 'not_merge'), true)
      assert.equal((await pv.req('POST', '/consciousness/home/api/consolidate?sea=alpha', { action: 'preview', ids: [], sea: 'alpha' })).status, 400)
      assert.equal((await pv.req('POST', '/consciousness/home/api/consolidate?sea=alpha', { action: 'preview', ids: ['scp-m-nope'], sea: 'alpha' })).j.errors[0].code, 'not_found')
      // 未确认直接 apply → 400
      const noConf = await pv.req('POST', '/consciousness/home/api/consolidate?sea=alpha', { action: 'apply', ids: [m.id], sea: 'alpha' })
      assert.equal(noConf.status, 400)
      assert.equal(shaF(dataA), hashA0, '未确认居然改了 data')
      // 跨海：alpha 的 id 去 beta → 404；冲突/待复核 apply → 409；未知 → 404
      assert.equal((await pv.req('POST', '/consciousness/home/api/consolidate?sea=beta', { action: 'apply', ids: [crossId], confirm: true, sea: 'beta' })).status, 404)
      assert.equal((await pv.req('POST', '/consciousness/home/api/consolidate?sea=alpha', { action: 'apply', ids: [conflicts[0].id], confirm: true, sea: 'alpha' })).status, 409)
      assert.equal((await pv.req('POST', '/consciousness/home/api/consolidate?sea=alpha', { action: 'apply', ids: [reviews[0].id], confirm: true, sea: 'alpha' })).status, 409)
      assert.equal((await pv.req('POST', '/consciousness/home/api/consolidate?sea=alpha', { action: 'apply', ids: ['scp-m-x'], confirm: true, sea: 'alpha' })).status, 404)
      assert.equal((await pv.req('POST', '/consciousness/home/api/consolidate?sea=alpha', { action: 'apply', ids: [m.id], confirm: true, sea: '../evil' })).status, 400)
      // 2) 批准合并（同源 Origin 放行）
      const ap = await pv.req('POST', '/consciousness/home/api/consolidate?sea=alpha', { action: 'apply', ids: [m.id], confirm: true, sea: 'alpha' }, { origin: pv.base })
      assert.equal(ap.status, 200, 'apply 失败：' + JSON.stringify(ap.j).slice(0, 300))
      assert.equal(ap.j.ok, true)
      assert.equal(ap.j.idempotent, false)
      assert.ok(ap.j.opId && ap.j.opId.startsWith('sop-'))
      assert.ok(ap.j.dataBeforeHash === hashA0 && ap.j.dataAfterHash && ap.j.dataAfterHash !== hashA0)
      assert.equal(ap.j.counts.pending, 5)
      assert.equal(ap.j.counts.applied, 1)
      // 数据校验
      const after = JSON.parse(readFileSync(dataA, 'utf8'))
      assert.equal(after.points.length, beforeA.points.length, '卡数变了（删卡了？）')
      const P = after.points.find((x) => Number(x.id) === pid)
      const S = after.points.find((x) => Number(x.id) === sid)
      const P0 = beforeBy.get(pid), S0 = beforeBy.get(sid)
      assert.equal(P.title, P0.title, '主卡标题被改'); assert.equal(P.text, P0.text, '主卡旧句被改')
      assert.equal(P.evidenceRef && JSON.stringify(P.evidenceRef), P0.evidenceRef && JSON.stringify(P0.evidenceRef), '证据指针被改')
      assert.equal(P.notes.length, (P0.notes ? P0.notes.length : 0) + 1)
      assert.match(P.notes[P.notes.length - 1].text, /同一件事的两种说法/)
      assert.match(P.notes[P.notes.length - 1].mergeOpId, /^sop-/)
      assert.ok(String(P.alias || '').includes(String(S0.title || S0.alias || '').slice(0, 6)), 'alias 没追加')
      assert.ok(Array.isArray(P.mergedFrom) && P.mergedFrom.includes(sid), 'mergedFrom 没追加')
      assert.equal(S.title, S0.title, '旧卡标题被改'); assert.equal(S.text, S0.text, '旧卡旧句被改')
      assert.equal(S.dead, true); assert.equal(typeof S.deadAt, 'number'); assert.equal(S.mergedInto, pid)
      assert.equal(JSON.stringify(S.evidenceRef), JSON.stringify(S0.evidenceRef), '旧卡证据指针被改')
      assert.equal(shaF(rawA), rawHash, 'raw 被改')
      assert.equal(shaF(dataB), hashB0, '动了别的海')
      assert.equal(existsSync(join(sleepPaths(root, 'alpha').snapshots, 'alpha.' + ap.j.opId + '.json')), true, '没写快照')
      const snap = JSON.parse(readFileSync(join(sleepPaths(root, 'alpha').snapshots, 'alpha.' + ap.j.opId + '.json'), 'utf8'))
      assert.equal(snap.dataBeforeHash, hashA0)
      assert.equal(snap.items.length, 1)
      // 审计/账本
      const led = effectiveSleep(root, 'alpha')
      assert.equal(led.ops.length, 1)
      assert.equal(led.ops[0].status, 'applied')
      assert.equal(led.ops[0].opId, ap.j.opId)
      assert.equal(led.ops[0].by, 'user')
      assert.equal(led.proposals.find((x) => x.id === m.id).status, 'applied')
      const audit = readJsonl(join(root, 'seas', 'alpha', 'identity', 'audit.jsonl'))
      const arow = audit.find((x) => x.kind === 'sleep-consolidate-apply')
      assert.ok(arow && arow.ok === true && arow.opId === ap.j.opId && arow.dataBeforeHash === hashA0 && arow.dataAfterHash === ap.j.dataAfterHash)
      // 3) 重复批准幂等：不重复写、不加 op
      const snapHash = shaF(join(sleepPaths(root, 'alpha').snapshots, 'alpha.' + ap.j.opId + '.json'))
      const ap2 = await pv.req('POST', '/consciousness/home/api/consolidate?sea=alpha', { action: 'apply', ids: [m.id], confirm: true, sea: 'alpha' })
      assert.equal(ap2.status, 200)
      assert.equal(ap2.j.ok, true)
      assert.equal(ap2.j.idempotent, true)
      assert.equal(ap2.j.dataUnchanged, true)
      assert.equal(shaF(dataA), ap.j.dataAfterHash, '重复批准又改了 data')
      assert.equal(effectiveSleep(root, 'alpha').ops.length, 1, '重复批准加了 op')
      assert.equal(audit.filter((x) => x.kind === 'sleep-consolidate-apply' && x.ok).length, 1, '重复批准写了审计')
      assert.equal(shaF(join(sleepPaths(root, 'alpha').snapshots, 'alpha.' + ap.j.opId + '.json')), snapHash)
      // 已合并不可驳回（409）；回滚后也不可再批准
      assert.equal((await pv.req('POST', '/consciousness/home/api/consolidate?sea=alpha', { action: 'reject', id: m.id, sea: 'alpha' })).status, 409)
      // 自动 tick 不会重提已合并/不碰已合并卡
      const tick2 = sleepConsolidateTick({ root, sea: 'alpha', force: true, now: T0 + 120000, env: { C2_SLEEP_LIMIT: '2', C2_SLEEP_EVERY_MS: '60000' } })
      assert.equal(tick2.ok, true)
      assert.equal(effectiveSleep(root, 'alpha').proposals.find((x) => x.id === m.id).status, 'applied')
      assert.equal(effectiveSleep(root, 'alpha').proposals.filter((x) => x.id === m.id).length, 1)
      // 4) 单条回滚：恢复旧卡状态/notes/标记，data 字节回到合并前；幂等
      const rb = await pv.req('POST', '/consciousness/home/api/consolidate?sea=alpha', { action: 'rollback', id: m.id, sea: 'alpha' })
      assert.equal(rb.status, 200, 'rollback 失败：' + JSON.stringify(rb.j).slice(0, 300))
      assert.equal(rb.j.ok, true)
      assert.equal(rb.j.count, 1)
      assert.equal(rb.j.dataRestored, true)
      assert.equal(rb.j.dataAfterHash, hashA0, '回滚后 data 没回到原哈希')
      assert.equal(shaF(dataA), hashA0, '回滚后 data 字节不一致')
      assert.equal((await pv.req('GET', '/consciousness/home/api/consolidate?sea=alpha')).j.counts.applied, 0)
      const rb2 = await pv.req('POST', '/consciousness/home/api/consolidate?sea=alpha', { action: 'rollback', id: m.id, sea: 'alpha' })
      assert.equal(rb2.status, 200)
      assert.equal(rb2.j.ok, true)
      assert.equal(rb2.j.count, 0)
      assert.equal(rb2.j.idempotent, true)
      assert.equal(shaF(dataA), hashA0)
      // 回滚后不可批准
      assert.equal((await pv.req('POST', '/consciousness/home/api/consolidate?sea=alpha', { action: 'apply', ids: [m.id], confirm: true, sea: 'alpha' })).status, 409)
      assert.equal(shaF(rawA), rawHash); assert.equal(shaF(dataB), hashB0)
      // 5) 驳回后不可批准
      const m2 = merges[1]
      assert.equal((await pv.req('POST', '/consciousness/home/api/consolidate?sea=alpha', { action: 'reject', id: m2.id, sea: 'alpha' })).status, 200)
      const apRej = await pv.req('POST', '/consciousness/home/api/consolidate?sea=alpha', { action: 'apply', ids: [m2.id], confirm: true, sea: 'alpha' })
      assert.equal(apRej.status, 409)
      assert.equal(shaF(dataA), hashA0)
    } finally { await pv.close() }
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('批量/整批回滚：明确勾选两条一次合（同一 op）→ 单条回滚只恢复那对 → 整批回滚恢复全部；失败注入原子回滚；改卡后拒绝覆盖', async () => {
  const root = temp('h23-batch-')
  try {
    seedSea(root, 'alpha', { limit: 2 })
    const dataA = join(root, 'seas', 'alpha', 'data.json')
    const h0 = shaF(dataA)
    const before = JSON.parse(readFileSync(dataA, 'utf8'))
    const v0 = sleepPanelView(root, 'alpha')
    const m1 = v0.proposals.filter((p) => p.kind === 'merge')[0]
    const m2 = v0.proposals.filter((p) => p.kind === 'merge')[1]
    assert.equal(shaF(dataA), h0)
    // 1) 失败注入（data 写后失败）：data 恢复原样、提案仍 pending、op=failed、可重试
    const f1 = sleepApproveMerges(root, 'alpha', { ids: [m1.id], confirm: true, now: T0, fault: 'after-write' })
    assert.equal(f1.ok, false)
    assert.equal(f1.restored, true)
    assert.equal(shaF(dataA), h0, '失败注入后 data 没恢复')
    assert.equal(effectiveSleep(root, 'alpha').proposals.find((x) => x.id === m1.id).status, 'pending')
    assert.equal(effectiveSleep(root, 'alpha').ops.filter((o) => o.status === 'applied').length, 0)
    const f2 = sleepApproveMerges(root, 'alpha', { ids: [m1.id], confirm: true, now: T0 + 100, fault: 'after-op-row' })
    assert.equal(f2.ok, false); assert.equal(f2.restored, true)
    assert.equal(shaF(dataA), h0, 'after-op-row 失败后 data 没恢复')
    assert.equal(effectiveSleep(root, 'alpha').proposals.find((x) => x.id === m1.id).status, 'pending')
    const f3 = sleepApproveMerges(root, 'alpha', { ids: [m1.id], confirm: true, now: T0 + 200, fault: 'before-write' })
    assert.equal(f3.ok, false); assert.equal(shaF(dataA), h0)
    // 2) 明确勾选两条一次合（同一 op）
    const ap = sleepApproveMerges(root, 'alpha', { ids: [m1.id, m2.id], confirm: true, now: T0 + 300 })
    assert.equal(ap.ok, true, '批量合并失败：' + (ap.error || ''))
    assert.equal(ap.proposalIds.length, 2)
    assert.equal(effectiveSleep(root, 'alpha').ops.filter((o) => o.status === 'applied').length, 1, '两条应落在同一 op')
    assert.ok(shaF(dataA) !== h0)
    const afterBoth = shaF(dataA)
    // 单条回滚：只恢复 m1 那一对；m2 仍是 applied
    const rb1 = rollbackSleepProposals(root, 'alpha', m1.id, { by: 'user', at: T0 + 400 })
    assert.equal(rb1.ok, true)
    assert.equal(rb1.dataRestored, true)
    assert.deepEqual(rb1.rolledBack, [m1.id])
    const eff1 = effectiveSleep(root, 'alpha')
    assert.equal(eff1.proposals.find((x) => x.id === m1.id).status, 'rolled_back')
    assert.equal(eff1.proposals.find((x) => x.id === m2.id).status, 'applied')
    assert.equal(eff1.ops.filter((o) => o.status === 'partially_rolled_back').length, 1, '单条回滚后 op 应为 partially_rolled_back')
    const dMid = JSON.parse(readFileSync(dataA, 'utf8'))
    const p1 = m1.cards[0].id, s1 = m1.cards[1].id, p2 = m2.cards[0].id, s2 = m2.cards[1].id
    assert.equal(dMid.points.find((x) => x.id === s1).dead, undefined, 'm1 旧卡没恢复')
    assert.equal(dMid.points.find((x) => x.id === s2).dead, true, 'm2 旧卡被误恢复')
    assert.ok(shaF(dataA) !== afterBoth)
    // 整批回滚（batchId）：把剩下的 m2 也恢复 → data 字节回到 h0；幂等
    const rb2 = rollbackSleepProposals(root, 'alpha', m1.batchId, { by: 'user', at: T0 + 500 })
    assert.equal(rb2.ok, true)
    assert.equal(rb2.dataRestored, true)
    assert.ok(rb2.rolledBack.includes(m2.id))
    assert.equal(shaF(dataA), h0, '整批回滚后 data 没回到原字节')
    assert.equal(effectiveSleep(root, 'alpha').proposals.filter((x) => (x.status || '') === 'applied').length, 0)
    const rb3 = rollbackSleepProposals(root, 'alpha', m1.batchId, { by: 'user', at: T0 + 600 })
    assert.equal(rb3.ok, true); assert.equal(rb3.rolledBack.length, 0)
    assert.equal(shaF(dataA), h0)
    // 下一批新合并提案（旧的两条已 rolled_back，不会复活）
    const tick3 = sleepConsolidateTick({ root, sea: 'alpha', force: true, now: T0 + 650, env: { C2_SLEEP_LIMIT: '2', C2_SLEEP_EVERY_MS: '60000' } })
    assert.equal(tick3.ok, true)
    const fresh = sleepPanelView(root, 'alpha').proposals.filter((p) => p.kind === 'merge')
    assert.equal(fresh.length, 2)
    assert.equal(fresh.some((p) => p.id === m1.id || p.id === m2.id), false, '已回滚的提案复活了')
    const m3 = fresh[0], m4 = fresh[1]
    // 3) 合并后又被改过：拒绝覆盖
    const ap2 = sleepApproveMerges(root, 'alpha', { ids: [m3.id], confirm: true, now: T0 + 700 })
    assert.equal(ap2.ok, true)
    const curData = JSON.parse(readFileSync(dataA, 'utf8'))
    const P = curData.points.find((x) => x.id === m3.cards[0].id)
    P.notes = [...(P.notes || []), { t: T0 + 800, text: '人工后来又加了一条备注' }]
    writeFileSync(dataA, JSON.stringify(curData), 'utf8')
    const rbChanged = rollbackSleepProposals(root, 'alpha', m3.id, { by: 'user', at: T0 + 900 })
    assert.equal(rbChanged.ok, false)
    assert.match(String(rbChanged.error || ''), /合并后被改过|人工处理/)
    assert.equal(effectiveSleep(root, 'alpha').proposals.find((x) => x.id === m3.id).status, 'applied', '被拒回滚却改了状态')
    // 4) 改卡后批准：预览报 card_changed
    const dNow = JSON.parse(readFileSync(dataA, 'utf8'))
    const P2 = dNow.points.find((x) => x.id === m4.cards[0].id)
    P2.title = '人工改过的标题'
    writeFileSync(dataA, JSON.stringify(dNow), 'utf8')
    const pvChanged = sleepMergePreview(root, 'alpha', [m4.id], { now: T0 + 1000 })
    assert.equal(pvChanged.ok, false)
    assert.equal(pvChanged.errors.some((e) => e.code === 'card_changed'), true)
    const apChanged = sleepApproveMerges(root, 'alpha', { ids: [m4.id], confirm: true, now: T0 + 1100 })
    assert.equal(apChanged.ok, false); assert.equal(apChanged.status, 409)
    assert.equal(afterBoth.length > 0 && before.points.length === dNow.points.length, true)
    // raw 未动
    const rawF = join(root, 'seas', 'alpha', 'raw', '2026-12-01.jsonl')
    assert.match(readFileSync(rawF, 'utf8'), /别动 raw/)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('权限与来源：C2_PANEL_ACTIONS=0 只读（GET 可读 canAct:false，preview/apply/reject/rollback 全 403）；跨源 403；跨海/未知 404', async () => {
  const root = temp('h23-sec-')
  try {
    seedSea(root, 'alpha', { limit: 2 })
    seedSea(root, 'beta', { limit: 3, seed: 20260101 })
    const dataA = join(root, 'seas', 'alpha', 'data.json')
    const h0 = shaF(dataA)
    const v = sleepPanelView(root, 'alpha')
    const m = v.proposals.find((p) => p.kind === 'merge')
    // 只读模式
    const off = await mountAt(root, { C2_PANEL_ACTIONS: '0' })
    try {
      const g = await off.req('GET', '/consciousness/home/api/consolidate?sea=alpha')
      assert.equal(g.status, 200)
      assert.equal(g.j.canAct, false)
      assert.equal(g.j.counts.pending, 6)
      for (const body of [{ action: 'preview', ids: [m.id], sea: 'alpha' }, { action: 'apply', ids: [m.id], confirm: true, sea: 'alpha' }, { action: 'reject', id: m.id, sea: 'alpha' }, { action: 'rollback', batchId: m.batchId, sea: 'alpha' }]) {
        const r = await off.req('POST', '/consciousness/home/api/consolidate?sea=alpha', body)
        assert.equal(r.status, 403, '只读模式未拒：' + body.action)
      }
      assert.equal(shaF(dataA), h0, '只读模式改了 data')
      assert.equal(effectiveSleep(root, 'alpha').ops.length, 0)
      assert.equal(effectiveSleep(root, 'alpha').proposals.find((x) => x.id === m.id).status, 'pending')
    } finally { await off.close() }
    // 同源校验（动作开）
    const on = await mountAt(root)
    try {
      for (const h of [{ origin: 'http://evil.example' }, { origin: 'null' }, { origin: 'file:///x' }, { origin: 'http://127.0.0.1:1' }, { referer: 'http://evil.example/x' }]) {
        const r = await on.req('POST', '/consciousness/home/api/consolidate?sea=alpha', { action: 'apply', ids: [m.id], confirm: true, sea: 'alpha' }, h)
        assert.equal(r.status, 403, '坏来源未拒：' + JSON.stringify(h))
      }
      assert.equal(shaF(dataA), h0, '跨源改了 data')
      // 缺来源兼容 + 同源 Origin 放行
      const ok = await on.req('POST', '/consciousness/home/api/consolidate?sea=alpha', { action: 'apply', ids: [m.id], confirm: true, sea: 'alpha' }, { origin: on.base })
      assert.equal(ok.status, 200)
      assert.equal(ok.j.ok, true)
      const after = shaF(dataA)
      assert.notEqual(after, h0)
      // 跨海/未知 404；非法海名 400
      const alphaIds = new Set(sleepPanelView(root, 'alpha').proposals.map((p) => p.id))
      const mb = sleepPanelView(root, 'beta').proposals.find((p) => p.kind === 'merge' && !alphaIds.has(p.id))
      assert.ok(mb, '应有一条 beta 独有的合并提案')
      assert.equal((await on.req('POST', '/consciousness/home/api/consolidate?sea=alpha', { action: 'apply', ids: [mb.id], confirm: true, sea: 'alpha' })).status, 404)
      assert.equal((await on.req('POST', '/consciousness/home/api/consolidate?sea=alpha', { action: 'apply', ids: [m.id], confirm: true, sea: '../evil' })).status, 400)
      // 跨海回滚：beta 的 batch 不能回滚 alpha 的提案
      assert.equal((await on.req('POST', '/consciousness/home/api/consolidate?sea=alpha', { action: 'rollback', batchId: mb.batchId, sea: 'alpha' })).status, 404)
      assert.equal(shaF(dataA), after, '跨海回滚改了 alpha data')
    } finally { await on.close() }
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('只读视图/账本：applied 与 ops 可见、pending 保持；preview 不建目录；H11 的 pending rollback 不受影响', () => {
  const root = temp('h23-view-')
  try {
    writeSyntheticSea(root, 'empty', { total: 10 })
    seedIdentity(root, 'empty')
    const v0 = sleepPanelView(root, 'empty')
    assert.equal(v0.ok, true)
    assert.equal(v0.counts.pending, 0)
    assert.equal(v0.applied.length, 0)
    assert.equal(v0.ops.length, 0)
    assert.equal(existsSync(sleepPaths(root, 'empty').ledger), false)
    const pv = sleepMergePreview(root, 'empty', ['scp-m-1-2'])
    assert.equal(pv.ok, false)
    assert.equal(pv.errors[0].code, 'not_found')
    assert.equal(existsSync(sleepPaths(root, 'empty').snapshots), false, 'preview 建了快照目录')
    // 驳回/回滚 pending：只写状态行，不动 data
    seedSea(root, 'main', { limit: 2 })
    const d = join(root, 'seas', 'main', 'data.json')
    const h = shaF(d)
    const v = sleepPanelView(root, 'main')
    const m1 = v.proposals.find((p) => p.kind === 'merge')
    const m2 = v.proposals.filter((p) => p.kind === 'merge')[1]
    rejectSleepProposals(root, 'main', [m1.id])
    assert.equal(effectiveSleep(root, 'main').proposals.find((x) => x.id === m1.id).status, 'rejected')
    // 批准 m2 后再看 applied/ops；再回滚 batch（pending 的 conflict/review 也一并撤）
    const ap = sleepApproveMerges(root, 'main', { ids: [m2.id], confirm: true, now: T0 + 1000 })
    assert.equal(ap.ok, true)
    const va = sleepPanelView(root, 'main')
    assert.equal(va.counts.applied, 1)
    assert.equal(va.applied.length, 1)
    assert.equal(va.applied[0].id, m2.id)
    assert.equal(va.applied[0].opId, ap.opId)
    assert.equal(va.applied[0].canApply, false)
    assert.equal(va.ops.length, 1)
    assert.equal(va.ops[0].opId, ap.opId)
    assert.equal(va.ops[0].status, 'applied')
    assert.equal(va.proposals.some((p) => p.id === m2.id), false, '已合并的仍在待决列表')
    // 整批回滚（batchId）：applied 恢复 + 待决（conflict/review）撤成 rolled_back
    const rb = rollbackSleepProposals(root, 'main', m2.batchId, { by: 'user', at: T0 + 2000 })
    assert.equal(rb.ok, true); assert.equal(rb.dataRestored, true)
    assert.equal(shaF(d), h, '整批回滚后 data 没恢复')
    const ve = sleepPanelView(root, 'main')
    assert.equal(ve.counts.applied, 0)
    assert.equal(ve.counts.pending, 0)
    assert.ok(ve.counts.rolled_back >= 5)
    assert.equal(ve.ops[0].status, 'rolled_back')
    assert.equal(contentHash(JSON.parse(readFileSync(d, 'utf8')).points).length, 64)
  } finally { rmSync(root, { recursive: true, force: true }) }
})
