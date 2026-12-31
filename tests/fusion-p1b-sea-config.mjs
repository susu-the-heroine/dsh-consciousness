#!/usr/bin/env node
/**
 * 全修 C2 · 共享配置/学习按海 + 绑定单写 + 恢复 extras + 旧自传/handoff//shitai（2026-12-28）
 * =====================================================================================
 * 子进程 + 临时 HOME/root；覆盖：
 *   1. tuning/temperament/quality/roles/selfmode/body/voicecheck 每海覆盖、默认 main 回退、旧全局兼容；
 *   2. suppress/writeback/banter-learn/replycheck/feedback 每海独立；
 *   3. 绑定：session+finding 同锁单写、并发不丢；activeSeaFor 显式 sid 时绑定压过进程 env；
 *   4. /shitai 302 自动跟窗口绑定（?sid=）；/consciousness/handoff 按海心跳；旧 /panel/autobiography 统一；
 *   5. sea-restore 补 extras（raw/pins/heart/audit/vectors）只补缺不覆盖。
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const SELF = fileURLToPath(import.meta.url)
const WORK = join(fileURLToPath(new URL('.', import.meta.url)), '..')
const CHILD = 'C2_P1B_CASE'

function childEnv(home, root, extra = {}) {
  const env = {}
  for (const [k, v] of Object.entries(process.env)) if (!/^(DSH_|C2_|FUSE_|CONSCIOUSNESS_|SHITAI_)/.test(k)) env[k] = v
  return {
    ...env, USERPROFILE: home, HOME: home, C2_LEGACY_HOME: home, TMP: join(home, 'tmp'), TEMP: join(home, 'tmp'), CONSCIOUSNESS_HOME: root,
    C2_NO_MONITOR: '1', C2_NO_WARM: '1', C2_NO_VECTOR_BACKFILL: '1', C2_NO_EMBED: '1', C2_KERNEL: 'off',
    DSH_AUTO_WRITE: '0', DSH_AUTO_EXTRACT: '0', DSH_SQLITE_MIRROR: '0', C2_BACKUP_PRUNE: '0', ...extra,
  }
}
function runChild(caseName, extraEnv = {}) {
  const base = mkdtempSync(join(tmpdir(), 'c2-p1b-'))
  const home = join(base, 'home'); const root = join(base, 'root')
  mkdirSync(join(home, 'tmp'), { recursive: true }); mkdirSync(join(home, 'Desktop'), { recursive: true })
  try {
    const r = spawnSync(process.execPath, [SELF], { env: childEnv(home, root, { [CHILD]: caseName, ...extraEnv }), encoding: 'utf8', timeout: 120000, windowsHide: true })
    const line = String(r.stdout || '').split(/\r?\n/).filter((x) => x.startsWith('__RESULT__')).pop()
    let res = null; try { res = JSON.parse(String(line || '').slice('__RESULT__'.length)) } catch {}
    if (r.status !== 0 || !res || res.ok !== true) throw new Error(`${caseName} 失败(status=${r.status})：${String(r.stderr || r.stdout || '').slice(-2600)}`)
    return { ...res, base, home, root }
  } finally { try { rmSync(base, { recursive: true, force: true }) } catch {} }
}

if (process.env[CHILD]) {
  const run = async () => {
    const home = process.env.USERPROFILE, root = process.env.CONSCIOUSNESS_HOME
    assert.ok(home && home.toLowerCase().includes('c2-p1b-'), 'HOME 必须是临时目录：' + home)
    assert.ok(root && root.toLowerCase().includes('c2-p1b-'), 'root 必须是临时目录：' + root)
    const fr = await import('../lib/fusion-root.js')
    const { ensureSea, layoutFor, writeJsonAtomic } = fr
    const caseName = process.env[CHILD]
    const out = { ok: true, case: caseName }

    if (caseName === 'config') {
      ensureSea(root, 'alpha', { name: '甲海' }); ensureSea(root, 'beta', { name: '乙海' })
      for (const s of ['alpha', 'beta']) {
        const ent = s === 'alpha' ? ['阿甲专名', '阿甲专名', '阿甲专名'] : ['乙海专名', '乙海专名', '乙海专名']
        writeJsonAtomic(join(layoutFor(root, s).evidence, 'data.json'), { points: [{ id: 1, title: s + '卡', text: 'x', entities: ent }], edges: [] })
      }
      const dsh = join(home, '.dsh'); mkdirSync(dsh, { recursive: true })
      // quality：全局 high；alpha 覆盖 low；beta 落回全局
      const q = await import('../lib/quality.js')
      writeFileSync(join(dsh, 'consciousness-quality.json'), JSON.stringify({ quality: 'high' }))
      assert.equal(q.qualityOf(), 'high', '旧调用无 sea 读全局')
      assert.equal(q.setQuality('low', { sea: 'alpha' }), true)
      assert.equal(q.qualityOf('alpha'), 'low'); assert.equal(q.qualityOf('beta'), 'high'); assert.equal(q.qualityOf(), 'high', '本海覆盖不改全局')
      assert.equal(q.qOn('vector', 'alpha'), false); assert.equal(q.qOn('vector', 'main'), true); assert.equal(q.qOn('graph', 'main'), false)
      // tuning：全局 textW 0.5；alpha 覆盖 2.5
      writeFileSync(join(dsh, 'consciousness-tuning.json'), JSON.stringify({ textW: 0.5, synonym: { 死: ['离开'] } }))
      writeJsonAtomic(join(root, 'seas', 'alpha', 'state', 'tuning.json'), { textW: 2.5, synonym: { 死: ['走了'] } })
      const tu = await import('../lib/tuning.js')
      assert.equal(tu.tuning().textW, 0.5); assert.equal(tu.tuning('alpha').textW, 2.5); assert.equal(tu.tuning('beta').textW, 0.5)
      assert.deepEqual(tu.expandTerms('死了', 'alpha'), ['走了']); assert.deepEqual(tu.expandTerms('死了'), ['离开'])
      // temperament：全局 gentle；alpha 覆盖 sharp
      writeFileSync(join(dsh, 'consciousness-temperament.json'), JSON.stringify({ temperament: 'gentle' }))
      const te = await import('../lib/temperament.js')
      assert.equal(te.temperamentOf(), 'gentle')
      assert.equal(te.setTemperament('sharp', { sea: 'alpha' }), true)
      assert.equal(te.temperamentOf('alpha'), 'sharp'); assert.equal(te.temperamentOf('beta'), 'gentle'); assert.equal(te.temperamentOf(), 'gentle')
      // roles：全局角色；alpha 覆盖
      writeFileSync(join(dsh, 'consciousness-roles.json'), JSON.stringify({ 甲: { sea: 'alpha' } }))
      const ro = await import('../lib/roles.js')
      assert.equal(ro.roleOfSea('alpha'), '甲')
      assert.equal(ro.writeRoles({ 甲改: { sea: 'alpha' } }, { sea: 'alpha' }), true)
      assert.equal(ro.roleOfSea('alpha'), '甲改'); assert.equal(ro.roleOfSea('beta'), 'beta')
      // selfmode：全局 low；alpha 覆盖 max；beta 回退 low
      writeFileSync(join(dsh, 'consciousness-selfmode.json'), JSON.stringify({ version: 1, level: 'low', day: '' }))
      const sm = await import('../lib/selfmode.js')
      assert.equal(sm.readMode().level, 'low')
      assert.equal(sm.setLevel('max', undefined, 'alpha').ok, true)
      assert.equal(sm.readMode('alpha').level, 'max'); assert.equal(sm.readMode('beta').level, 'low'); assert.equal(sm.readMode().level, 'low')
      assert.equal(sm.canThink(undefined, 'alpha').allowed, true); assert.equal(sm.canThink(undefined, 'beta').allowed, false)
      // body：alpha 独立；main 不动
      const bo = await import('../lib/body.js')
      const beforeMain = bo.readBody().dopamine
      bo.tickBody('praise', { sea: 'alpha' })
      assert.ok(bo.readBody('alpha').dopamine > beforeMain, 'alpha 身体要动')
      assert.equal(bo.readBody().dopamine, beforeMain, 'main 身体不被 alpha 带动')
      // voicecheck：alpha 学本海实体；beta 不学 alpha 的
      const vc = await import('../lib/voicecheck.js')
      const aA = vc.checkVoice('阿甲专名 今天又来了', 'alpha')
      const aB = vc.checkVoice('阿甲专名 今天又来了', 'beta')
      assert.ok(aA.anchors.includes('她的私称'), 'alpha 应学到本海实体：' + JSON.stringify(aA))
      assert.ok(!aB.anchors.includes('她的私称'), 'beta 不该读 alpha 实体：' + JSON.stringify(aB))
      // 学习状态：suppress / writeback / banter / replycheck / feedback 每海独立
      const su = await import('../lib/suppress.js')
      const mem = { id: 77, imp: 0.9, arousal: 6, polarity: 0.5 }
      su.markSpoken(mem, Date.now(), 'alpha')
      assert.equal(su.shouldSpeak(mem, { polarity: 0, arousal: 0 }, { sea: 'alpha' }).speak, false, 'alpha 冷却')
      assert.equal(su.shouldSpeak(mem, { polarity: 0, arousal: 0 }, { sea: 'beta' }).speak, true, 'beta 不受 alpha 冷却')
      const wb = await import('../lib/writeback.js')
      const wr = wb.noteThought('我气得想摔东西', Date.now(), { sea: 'alpha' })
      assert.equal(wr.ok, true, 'writeback alpha：' + JSON.stringify(wr))
      assert.ok(Object.keys(wb.residue(Date.now(), 'alpha')).length > 0, 'alpha 有余味')
      assert.equal(Object.keys(wb.residue(Date.now(), 'beta')).length, 0, 'beta 没余味')
      const bl = await import('../lib/banter-learn.js')
      bl.observe('s1', 'serious', '哈哈逗你的', 'alpha')
      assert.equal(bl.seriousGate('随便', 'alpha').wrong, 1); assert.equal(bl.seriousGate('随便', 'beta').wrong, 0)
      const rc = await import('../lib/replycheck.js')
      rc.recordReply('s1', '首先，总之，这是标准稿子腔调。', 'alpha')
      assert.ok(existsSync(join(root, 'seas', 'alpha', 'state', 'replycheck.json')), 'alpha replycheck 落本海')
      assert.equal(existsSync(join(dsh, 'consciousness-replycheck.json')), false, 'main replycheck 未写')
      const fb = await import('../lib/feedback.js')
      fb.appendFeedback({ q: '甲问', expect: 1, got: 2, verdict: 'miss', sea: 'alpha' })
      assert.equal(fb.readFeedback(100, 'alpha').length, 1); assert.equal(fb.readFeedback(100, 'beta').length, 0)
      assert.equal(fb.feedbackStats('alpha').lines, 1)
      out.config = 1
    }

    if (caseName === 'bind') {
      ensureSea(root, 'alpha', { name: '甲海' }); ensureSea(root, 'beta', { name: '乙海' })
      const fb = await import('../lib/fusion-bindings.js')
      const se = await import('../lib/session.js')
      // session.bindSession（旧入口）与 fusion-bindings.bindWindow（新入口）写同一张表、同一把锁；并发不丢
      const jobs = []
      for (let i = 0; i < 12; i++) jobs.push(Promise.resolve().then(() => (i % 2 ? fb.bindWindow(root, 'alpha', 'w' + i) : { ok: se.bindSession('beta', 'w' + i) })))
      await Promise.all(jobs)
      const b = fb.readBindings(root)
      for (let i = 0; i < 12; i++) assert.ok(b.bySid['w' + i] && b.bySid['w' + i].sea, '绑定 w' + i + ' 不丢：' + JSON.stringify(b.bySid['w' + i]))
      assert.equal(fb.readBindings(root).v, 1)
      // 旧读兼容：session.seaForSession 读同一张表
      assert.equal(se.seaForSession('w1'), 'alpha'); assert.equal(se.seaForSession('w0'), 'beta')
      // 多窗口 env 竞态：显式 sid 时绑定压过进程级 env；不传 sid 仍 env 优先（旧行为）
      const fh = await import('../lib/fusion-heart.js')
      assert.equal(fh.activeSeaFor({ root, sid: 'w1', env: { DSH_SEA: 'beta' } }), 'alpha', '显式 sid 的绑定要压过 env')
      assert.equal(fh.activeSeaFor({ root, env: { DSH_SEA: 'beta', DSH_SESSION_ID: 'w1' } }), 'beta', '无显式 sid 时旧 env 优先不变')
      // /shitai 302 自动跟窗口绑定（?sid=w1，必要时 env DSH_SESSION_ID 也兜底）
      const rr = await import('../lib/routes.js')
      assert.equal(rr.shitaiLocation('/shitai', { root, env: { DSH_SESSION_ID: 'w1' } }), '/consciousness/home?sea=alpha#identity')
      assert.equal(rr.shitaiLocation('/shitai?sid=w0', { root, env: {} }), '/consciousness/home?sea=beta#identity')
      assert.equal(rr.shitaiLocation('/shitai?sea=beta', { root, env: { DSH_SESSION_ID: 'w1' } }), '/consciousness/home?sea=beta#identity')
      out.bind = 1
    }

    if (caseName === 'auto') {
      const L = ensureSea(root, 'alpha', { name: '甲海' })
      writeJsonAtomic(join(L.evidence, 'data.json'), { points: [{ id: 1, title: '甲卡', text: '一' }], edges: [] })
      const M = ensureSea(root, 'main', { name: '主海' })
      writeJsonAtomic(join(M.evidence, 'data.json'), { points: [{ id: 1, title: '主卡', text: '一' }], edges: [] })
      writeJsonAtomic(join(L.identity, 'identity.json'), { version: 3, name: '甲胎', relationship: '搭档', updatedAt: '2026-12-27T00:00:00Z' })
      writeFileSync(join(L.identity, 'self.jsonl'), JSON.stringify({ id: 's1', text: '我是甲胎', selfAt: '2026-12-28T00:00:00Z' }) + '\n')
      writeFileSync(join(L.identity, 'narrative.jsonl'), JSON.stringify({ at: '2026-12-28T00:00:00Z', text: '一件旧事' }) + '\n')
      writeJsonAtomic(join(root, 'seas', 'alpha', 'heart.json'), { updated: Date.now(), mood: 'low', moodText: '甲低落', moodStrength: 0.4 })
      const _fh0 = await import('../lib/fusion-heart.js')
      assert.equal((_fh0.readSeaHeart(root, 'alpha') || {}).mood, 'low', 'alpha heart 文件可读')
      const _mood0 = await import('../lib/mood.js')
      assert.equal(_mood0.readHeart('alpha').mood, 'low', 'readHeart(alpha) 预检：' + JSON.stringify(_mood0.readHeart('alpha')).slice(0, 120))
      writeJsonAtomic(join(home, '.dsh', 'consciousness-heart.json'), { updated: Date.now(), mood: 'happy', moodText: '主高兴', moodStrength: 0.8 })
      const fp = await import('../lib/fusion-panel.js')
      // 旧 /consciousness/panel/autobiography 统一到含 identity+来源
      const { handlePanelRequest } = await import('../lib/fusion-mount.js')
      const pa = JSON.parse(handlePanelRequest(root, '/consciousness/panel/autobiography?sea=alpha').body)
      assert.ok(pa.chunk && pa.chunk.includes('甲胎'), '旧面板自传要含 identity 名字：' + String(pa.chunk).slice(0, 120))
      assert.ok(pa.source && pa.source.identity != null, '旧面板自传要有 source.identity')
      // 路由：/consciousness/handoff 按海心跳；/shitai 真 302 跟绑定
      const { mountRoutes } = await import('../lib/routes.js')
      const routes = []
      mountRoutes({ effect: (fn) => { fn(); return () => {} }, webServer: { register: (...rs) => { for (const r of rs.flat()) routes.push(r); return () => {} } } })
      const call = async (path, url) => {
        const r = routes.find((x) => x.path === path); assert.ok(r, '路由存在：' + path)
        let status = 0; const headers = {}; let body = ''
        await r.handler({ method: 'GET', url }, { writeHead: (s, h) => { status = s; Object.assign(headers, h || {}) }, end: (b) => { body = b || '' }, setHeader: (k, v) => { headers[k] = v } })
        return { status, headers, body }
      }
      const hA = await call('/consciousness/handoff', '/consciousness/handoff?sea=alpha')
      const hM = await call('/consciousness/handoff', '/consciousness/handoff?sea=main')
      assert.equal(hA.status, 200, 'handoff alpha'); assert.match(hA.body, /"mood":\s*"low"/, 'handoff alpha 读本海心跳：' + hA.body.slice(0, 260))
      assert.match(hM.body, /"mood":\s*"happy"/, 'handoff main 读 main 心跳：' + hM.body.slice(0, 260))
      const fb = await import('../lib/fusion-bindings.js'); fb.bindWindow(root, 'alpha', 'w-shitai')
      const sh = await call('/shitai', '/shitai?sid=w-shitai')
      assert.equal(sh.status, 302, '/shitai 要 302')
      assert.equal(sh.headers.location, '/consciousness/home?sea=alpha#identity', '/shitai 跟绑定海：' + JSON.stringify(sh.headers))
      out.auto = 1
    }

    if (caseName === 'restore') {
      const a = ensureSea(root, 'alpha', { name: '甲海' })
      writeJsonAtomic(join(a.evidence, 'data.json'), { points: [{ id: 1, title: '甲', text: '一' }], edges: [] })
      writeJsonAtomic(join(a.identity, 'identity.json'), { version: 1, name: '甲胎' })
      writeFileSync(join(a.identity, 'self.jsonl'), JSON.stringify({ id: 's1', text: '自述' }) + '\n')
      writeFileSync(join(a.evidence, 'pins.json'), JSON.stringify({ pins: [{ id: 1 }] }))
      writeJsonAtomic(join(root, 'seas', 'alpha', 'heart.json'), { updated: 1, mood: 'low' })
      writeFileSync(join(a.evidence, 'audit.log'), '{"k":"write","sea":"alpha"}\n')
      writeJsonAtomic(join(a.evidence, 'vectors.json'), { model: 'm', vectors: {} })
      mkdirSync(join(a.evidence, 'raw'), { recursive: true })
      writeFileSync(join(a.evidence, 'raw', '2026-12-27.jsonl'), '{"text":"原话"}\n')
      const env = childEnv(home, root)
      const exp = join(home, 'alpha.json')
      const p1 = spawnSync(process.execPath, [join(WORK, 'bin', 'sea-export.mjs'), '--sea', 'alpha', '--out', exp], { env, encoding: 'utf8', timeout: 120000 })
      assert.equal(p1.status, 0, 'export：' + p1.stderr)
      // 目标空海 + 已有 pins（不应被覆盖）+ 已有 raw 文件（不应覆盖）
      ensureSea(root, 'restored', { name: '新海' })
      writeJsonAtomic(join(root, 'seas', 'restored', 'data.json'), { points: [], edges: [] })
      const rdir = join(root, 'seas', 'restored')
      writeJsonAtomic(join(rdir, 'pins.json'), { pins: [{ id: 9, keep: true }] })
      mkdirSync(join(rdir, 'raw'), { recursive: true })
      writeFileSync(join(rdir, 'raw', '2026-12-27.jsonl'), 'KEEP-RAW\n')
      const p2 = spawnSync(process.execPath, [join(WORK, 'bin', 'sea-restore.mjs'), exp, 'restored'], { env, encoding: 'utf8', timeout: 120000 })
      assert.equal(p2.status, 0, 'restore：' + p2.stdout + '\n' + p2.stderr)
      assert.ok(/运行态：补 \d+ 项/.test(p2.stdout), '要打印运行态补项：\n' + p2.stdout)
      assert.deepEqual(JSON.parse(readFileSync(join(rdir, 'pins.json'), 'utf8')).pins, [{ id: 9, keep: true }], '已有 pins 不被覆盖')
      assert.equal(readFileSync(join(rdir, 'raw', '2026-12-27.jsonl'), 'utf8'), 'KEEP-RAW\n', '已有 raw 文件不被覆盖')
      assert.ok(existsSync(join(rdir, 'heart.json')), '缺的 heart 要补上')
      assert.ok(existsSync(join(rdir, 'audit.log')), '缺的 audit 要补上')
      assert.ok(existsSync(join(rdir, 'vectors.json')), '缺的 vectors 要补上')
      assert.ok(p2.stdout.includes('跳过已存在'), '要报跳过已存在：\n' + p2.stdout)
      out.restore = 1
    }

    if (caseName === 'http') {
      // 沙箱真 HTTP 点验：真 http.Server + 真 req/res，只挂工作区路由；不碰 live。
      const http = await import('node:http')
      const L = ensureSea(root, 'alpha', { name: '甲海' })
      writeJsonAtomic(join(L.evidence, 'data.json'), { points: [{ id: 1, title: '甲卡', text: '一' }], edges: [] })
      writeJsonAtomic(join(L.identity, 'identity.json'), { version: 1, name: '甲胎', relationship: '搭档', updatedAt: '2026-12-27T00:00:00Z' })
      writeJsonAtomic(join(root, 'seas', 'alpha', 'heart.json'), { updated: Date.now(), mood: 'low', moodText: '甲低落', moodStrength: 0.4 })
      const M = ensureSea(root, 'main', { name: '主海' })
      writeJsonAtomic(join(M.evidence, 'data.json'), { points: [{ id: 1, title: '主卡', text: '一' }], edges: [] })
      writeJsonAtomic(join(home, '.dsh', 'consciousness-heart.json'), { updated: Date.now(), mood: 'happy', moodText: '主高兴', moodStrength: 0.8 })
      const fb = await import('../lib/fusion-bindings.js')
      fb.bindWindow(root, 'alpha', 'w-http')
      const { mountRoutes } = await import('../lib/routes.js')
      const { mountFusionPanel } = await import('../lib/fusion-mount.js')
      const routes = []
      const ctx = { effect: (fn) => { fn(); return () => {} }, webServer: { register: (...rs) => { for (const r of rs.flat()) routes.push(r); return () => {} } } }
      mountRoutes(ctx)
      mountFusionPanel(ctx, { root, env: { ...process.env, C2_FUSION_PANEL: '1', C2_PANEL_ACTIONS: '1' }, bootstrap: false })
      const _moodHttp = await import('../lib/mood.js')
      assert.equal(_moodHttp.readHeart('alpha').mood, 'low', 'mount 后 readHeart(alpha) 仍 low；env=' + process.env.CONSCIOUSNESS_HOME)
      const byPath = new Map()
      for (const r of routes) if (r.kind === 'exact' && r.path) byPath.set(r.path, r)
      assert.equal(routes.filter((r) => r.path === '/consciousness/heart').length, 1, 'heart 路由只该有一条；实际 ' + routes.filter((r) => r.path === '/consciousness/heart').map((r) => String(r.handler).slice(0, 80)).join(' | '))
      const srv = http.createServer((req, res) => {
        const u = new URL(req.url || '/', 'http://127.0.0.1')
        const r = byPath.get(u.pathname)
        if (!r) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('nf'); return }
        Promise.resolve(r.handler(req, res)).catch((e) => { try { res.writeHead(500); res.end(String(e && e.message || e)) } catch {} })
      })
      await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve))
      const port = srv.address().port
      const base = 'http://127.0.0.1:' + port
      const asJson = async (name, res) => { const t = await res.text(); if (!res.ok) throw new Error(name + ' HTTP ' + res.status + '：' + t.slice(0, 240)); return JSON.parse(t) }
      try {
        const r1 = await fetch(base + '/consciousness/home?sea=alpha')
        assert.equal(r1.status, 200, 'GET /consciousness/home'); assert.match(await r1.text(), /<title>识海<\/title>/)
        const r2 = await fetch(base + '/consciousness/home/api/quality?sea=alpha')
        const j2 = await asJson('quality GET', r2); assert.equal(r2.status, 200); assert.equal(j2.ok, true); assert.ok(['low', 'high', 'max'].includes(j2.quality))
        const r3 = await fetch(base + '/consciousness/home/api/quality?sea=alpha', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ quality: 'max' }) })
        const j3 = await asJson('quality POST', r3); assert.equal(j3.ok, true); assert.equal(j3.quality, 'max'); assert.equal(j3.scope, 'sea', '非 main 档位写本海覆盖')
        const r4 = await fetch(base + '/shitai?sid=w-http', { redirect: 'manual' })
        assert.equal(r4.status, 302); assert.equal(r4.headers.get('location'), '/consciousness/home?sea=alpha#identity')
        const r6 = await fetch(base + '/consciousness/home/api/lease?sea=alpha'); const j6 = await asJson('lease', r6)
        assert.equal(j6.ok, true); assert.equal(j6.mode, 'in-process')
        const r7 = await fetch(base + '/consciousness/home/api/card/action?sea=alpha', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'annotate', id: 1, note: 'HTTP 点验一条' }) })
        const j7 = await asJson('card action', r7); assert.equal(j7.ok, true, 'HTTP 卡动作：' + JSON.stringify(j7))
      } finally { await new Promise((r) => srv.close(r)) }
      out.http = 1
    }

    if (caseName === 'mainonly') {
      // 收尾 D3：recall 写回本海 lastSeen/heart、thoughts 按海、sim 快照/读心跳按海、associate/synth 按海。
      const t0 = Date.now()
      const L = ensureSea(root, 'alpha', { name: '甲海' })
      ensureSea(root, 'beta', { name: '乙海' })
      const M = ensureSea(root, 'main', { name: '主海' })
      writeJsonAtomic(join(L.evidence, 'data.json'), { points: [{ id: 1, title: '甲一', text: '一', lastSeen: 100, entities: ['阿甲'] }, { id: 2, title: '甲二', text: '二', lastSeen: 200, entities: ['阿甲'] }], edges: [] })
      writeJsonAtomic(join(M.evidence, 'data.json'), { points: [{ id: 9, title: '主一', text: '九', lastSeen: 100, entities: ['主专名'] }], edges: [] })
      writeJsonAtomic(join(root, 'seas', 'alpha', 'heart.json'), { updated: t0, mood: 'low', moodText: 'alpha-orig', moodStrength: 0.4 })
      writeJsonAtomic(join(home, '.dsh', 'consciousness-heart.json'), { updated: t0, mood: 'happy', moodText: 'main-orig', moodStrength: 0.8 })
      writeJsonAtomic(join(root, 'seas', 'alpha', 'thinkauto.json'), { at: t0, items: [{ id: 'ta', seedTitle: '甲念头', at: t0, text: '甲' }] })
      writeJsonAtomic(join(root, 'seas', 'beta', 'thinkauto.json'), { at: t0, items: [{ id: 'tb', seedTitle: '乙念头', at: t0, text: '乙' }] })
      const { mountRoutes } = await import('../lib/routes.js')
      const routes = []
      mountRoutes({ effect: (fn) => { fn(); return () => {} }, webServer: { register: (...rs) => { for (const r of rs.flat()) routes.push(r); return () => {} } } })
      const byPath = new Map()
      for (const r of routes) if (r.kind === 'exact' && r.path) byPath.set(r.path, r)
      const call = async (path, url, method = 'GET') => {
        const r = byPath.get(path); assert.ok(r, '路由存在：' + path)
        let status = 0; let body = ''
        await r.handler({ method, url }, { writeHead: (s) => { status = s }, end: (b) => { body = b || '' } })
        return { status, body, j: (() => { try { return JSON.parse(body) } catch { return null } })() }
      }
      // 1) recall：按海挑、按海写 lastSeen/heart；main 不动
      const rc = await call('/consciousness/recall', '/consciousness/recall?sea=alpha')
      assert.equal(rc.status, 200, 'recall：' + rc.body.slice(0, 160)); assert.equal(rc.j.ok, true); assert.equal(rc.j.sea, 'alpha')
      const ad = JSON.parse(readFileSync(join(L.evidence, 'data.json'), 'utf8'))
      assert.ok(ad.points.some((p) => Number(p.lastSeen) > 1000), 'alpha 卡片 lastSeen 要被推到此刻：' + JSON.stringify(ad.points.map((p) => p.lastSeen)))
      const md = JSON.parse(readFileSync(join(M.evidence, 'data.json'), 'utf8'))
      assert.equal(md.points[0].lastSeen, 100, 'recall?sea=alpha 不能改 main 的 lastSeen')
      const ah = JSON.parse(readFileSync(join(root, 'seas', 'alpha', 'heart.json'), 'utf8'))
      assert.ok(ah.lastThought && String(ah.lastThought.title || '').includes('甲'), 'alpha 心跳 lastThought 要记本海挑到的卡：' + JSON.stringify(ah.lastThought))
      const mh = JSON.parse(readFileSync(join(home, '.dsh', 'consciousness-heart.json'), 'utf8'))
      assert.equal(mh.lastThought, undefined, 'recall?sea=alpha 不能改 main 心跳')
      // 2) thoughts：按海读
      const th = await call('/consciousness/thoughts', '/consciousness/thoughts?sea=alpha')
      assert.equal(th.j.ok, true); assert.equal(th.j.sea, 'alpha'); assert.ok(th.j.items.length === 1 && String(th.j.items[0].seedTitle || th.j.items[0].text || '').includes('甲'), 'thoughts 按海：' + JSON.stringify(th.j.items))
      const thM = await call('/consciousness/thoughts', '/consciousness/thoughts')
      assert.equal(thM.j.sea, 'main', '无 sea 默认 main')
      // 3) associate / synth：sea= 别名按海读
      const as = await call('/consciousness/associate', '/consciousness/associate?sea=alpha&q=' + encodeURIComponent('阿甲'))
      assert.equal(as.status, 200); assert.equal(as.j.sea, 'alpha')
      const sy = await call('/consciousness/synth/candidates', '/consciousness/synth/candidates?sea=alpha&n=1')
      assert.equal(sy.status, 200); assert.equal(sy.j.sea, 'alpha'); assert.equal(sy.j.total, 2, 'synth 应读 alpha 的 2 条，不是 main')
      // 4) sim：按海快照/读心跳；注入钩子改 alpha 心跳后要回滚；main 心跳不动
      const fh = await import('../lib/fusion-heart.js')
      const alphaHeartPath = fh.heartPathFor(root, 'alpha')
      const _preSimAlpha = readFileSync(alphaHeartPath, 'utf8')
      const _preSimMain = readFileSync(join(home, '.dsh', 'consciousness-heart.json'), 'utf8')
      globalThis.__dshInjectBuild = () => { writeFileSync(alphaHeartPath, JSON.stringify({ updated: Date.now(), mood: 'low', moodText: 'alpha-mutated', moodStrength: 0.1 })); return 'INJ-SIM' }
      const sim = await call('/consciousness/sim', '/consciousness/sim?sea=alpha&sid=w-sim&text=' + encodeURIComponent('测试一句'))
      assert.equal(sim.status, 200, 'sim：' + sim.body.slice(0, 200)); assert.equal(sim.j.ok, true); assert.equal(sim.j.sea, 'alpha')
      assert.equal(sim.j.inject, 'INJ-SIM')
      assert.equal(readFileSync(alphaHeartPath, 'utf8'), _preSimAlpha, 'sim 要回滚 alpha 心跳快照：' + readFileSync(alphaHeartPath, 'utf8').slice(0, 120))
      assert.equal(readFileSync(join(home, '.dsh', 'consciousness-heart.json'), 'utf8'), _preSimMain, 'sim?sea=alpha 不能动 main 心跳')
      // 5) 无信号：sim 默认 main（旧行为）
      globalThis.__dshInjectBuild = () => 'INJ-MAIN'
      const simM = await call('/consciousness/sim', '/consciousness/sim?sid=w-plain&text=' + encodeURIComponent('测试二句'))
      assert.equal(simM.j.sea, 'main', 'sim 无 sea/sid 绑定 → main')
      out.mainonly = 1
    }
    console.log('__RESULT__' + JSON.stringify(out))
  }
  run().catch((e) => { console.error(e && e.stack || e); process.exit(1) })
} else {
  test('共享配置按海：quality/tuning/temperament/roles/selfmode/body/voicecheck + 学习状态每海独立', () => {
    const r = runChild('config'); assert.equal(r.config, 1)
  })
  test('绑定单写：session + fusion-bindings 同锁并发不丢；显式 sid 绑定压过 env；/shitai 跟绑定', () => {
    const r = runChild('bind'); assert.equal(r.bind, 1)
  })
  test('旧 /panel/autobiography 统一；/consciousness/handoff 按海心跳；/shitai 真 302 跟绑定', () => {
    const r = runChild('auto'); assert.equal(r.auto, 1)
  })
  test('sea-restore 补 extras：raw/pins/heart/audit/vectors 只补缺不覆盖', () => {
    const r = runChild('restore'); assert.equal(r.restore, 1)
  })
  test('沙箱真 HTTP 点验：面板页/quality POST/lease/卡动作/ /shitai 302', () => {
    const r = runChild('http'); assert.equal(r.http, 1)
  })
  test('收尾 D3：recall lastSeen 写本海、thoughts/associate/synth 按海、sim 快照与心跳按海（无信号回 main）', () => {
    const r = runChild('mainonly'); assert.equal(r.mainonly, 1)
  })
}
