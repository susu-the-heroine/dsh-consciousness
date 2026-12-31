#!/usr/bin/env node
/**
 * v0.4 面板写动作 + 每海 P1 + 导出/镜像 + /shitai 入口 · 回归（2026-12-28 全修 C）
 * =====================================================================
 * 隔离：每个用例子进程 + 临时 HOME + 临时 CONSCIOUSNESS_HOME；先断言路径落在临时目录。
 * 覆盖：
 *   1. 卡动作：确认(清待复核)/批注/存疑/归档/删(只沉底+备份+收据)，不碰别海；C2_PANEL_ACTIONS=0 → 403。
 *   2. 身份动作：保存身份(version+1/tone.address)/写自述/导出/导入/租约/离线体检/人格档/统一自传(带 identity+来源)/档位切换。
 *   3. 每海 P1：旧 /consciousness/panel/*?sea= 按海；非 main pick/audit 回退全局带 sea 行；mirror 带胎；deferred/旧海列表。
 *   4. /shitai 302 目标；sea-export 补 extras(raw/pins/heart/audit/vectors)。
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
const CHILD = 'C2_PACT_CASE'

function childEnv(home, root, extra = {}) {
  const env = {}
  for (const [k, v] of Object.entries(process.env)) if (!/^(DSH_|C2_|FUSE_|CONSCIOUSNESS_|SHITAI_)/.test(k)) env[k] = v
  return {
    ...env, USERPROFILE: home, HOME: home, TMP: join(home, 'tmp'), TEMP: join(home, 'tmp'),
    CONSCIOUSNESS_HOME: root, C2_NO_MONITOR: '1', C2_NO_WARM: '1', C2_NO_VECTOR_BACKFILL: '1',
    C2_NO_EMBED: '1', C2_KERNEL: 'off', DSH_AUTO_WRITE: '0', DSH_AUTO_EXTRACT: '0', DSH_SQLITE_MIRROR: '0',
    C2_BACKUP_PRUNE: '0', ...extra,
  }
}
function runChild(caseName, extraEnv = {}) {
  const base = mkdtempSync(join(tmpdir(), 'c2-pact-'))
  const home = join(base, 'home'); const root = join(base, 'root')
  mkdirSync(join(home, 'tmp'), { recursive: true })
  try {
    const r = spawnSync(process.execPath, [SELF], { env: childEnv(home, root, { [CHILD]: caseName, ...extraEnv }), encoding: 'utf8', timeout: 120000, windowsHide: true })
    const line = String(r.stdout || '').split(/\r?\n/).filter((x) => x.startsWith('__RESULT__')).pop()
    let res = null; try { res = JSON.parse(String(line || '').slice('__RESULT__'.length)) } catch {}
    if (r.status !== 0 || !res || res.ok !== true) throw new Error(`${caseName} 失败(status=${r.status})：${String(r.stderr || r.stdout || '').slice(-2500)}`)
    return { ...res, base, home, root }
  } finally { try { rmSync(base, { recursive: true, force: true }) } catch {} }
}

if (process.env[CHILD]) {
  const run = async () => {
    const home = process.env.USERPROFILE, root = process.env.CONSCIOUSNESS_HOME
    const assertTmp = () => {
      assert.ok(home && home.toLowerCase().includes('c2-pact-'), 'HOME 必须是临时目录：' + home)
      assert.ok(root && root.toLowerCase().includes('c2-pact-'), 'root 必须是临时目录：' + root)
    }
    const fr = await import('../lib/fusion-root.js')
    const fm = await import('../lib/fusion-mount.js')
    const { ensureSea, layoutFor, writeJsonAtomic } = fr
    const { handlePanelPost, handlePanelRequest } = fm
    const caseName = process.env[CHILD]
    assertTmp()
    const seed = async (sea, pts) => {
      ensureSea(root, sea, { name: sea === 'alpha' ? '乙海' : '丙海' })
      writeJsonAtomic(join(layoutFor(root, sea).evidence, 'data.json'), { points: pts, edges: [] })
      return layoutFor(root, sea)
    }
    const readSea = (sea) => JSON.parse(readFileSync(join(layoutFor(root, sea).evidence, 'data.json'), 'utf8'))
    const out = { ok: true, case: caseName }

    if (caseName === 'actions') {
      const L = await seed('alpha', [
        { id: 1, title: '卡一', text: '一', needsReview: true },
        { id: 2, title: '卡二', text: '二' },
        { id: 3, title: '卡三', text: '三' },
        { id: 4, title: '卡四', text: '四' },
        { id: 5, title: '卡五', text: '五' },
      ])
      const Lb = await seed('beta', [{ id: 9, title: '乙卡', text: '别动' }])
      const post = (path, body, env = { C2_PANEL_ACTIONS: '1' }) => handlePanelPost(root, path, { sea: 'alpha', ...body }, { env })
      const c1 = await post('/consciousness/home/api/card/action', { action: 'confirm', id: 1 })
      assert.equal(c1.status, 200); assert.equal(JSON.parse(c1.body).ok, true)
      assert.ok(!readSea('alpha').points[0].needsReview, '确认要清待复核')
      const c2 = await post('/consciousness/home/api/card/action', { action: 'annotate', id: 2, note: '现在看是另一回事' })
      assert.equal(JSON.parse(c2.body).ok, true)
      assert.ok((readSea('alpha').points[1].notes || []).some((n) => (n.text || '').includes('另一回事')), '批注要落 notes')
      const c3 = await post('/consciousness/home/api/card/action', { action: 'doubt', id: 3, why: '面板存疑' })
      assert.equal(JSON.parse(c3.body).ok, true)
      assert.ok(Number(readSea('alpha').points[2].confidence) < 0.5, '存疑要降置信')
      const c4 = await post('/consciousness/home/api/card/action', { action: 'archive', id: 4 })
      assert.equal(JSON.parse(c4.body).ok, true)
      assert.equal(readSea('alpha').points[3].archived, true)
      const c5 = await post('/consciousness/home/api/card/action', { action: 'delete', id: 5 })
      const j5 = JSON.parse(c5.body)
      assert.equal(j5.ok, true); assert.equal(j5.receipt.raw, 'untouched'); assert.equal(j5.receipt.trueDelete, false)
      assert.equal(readSea('alpha').points[4].dead, true)
      assert.ok(j5.backup && existsSync(join(root, 'backups', 'alpha', j5.backup)), '删前要留备份')
      assert.equal(readSea('beta').points[0].dead, undefined, '不能碰别海')
      // 关动作
      const g = await post('/consciousness/home/api/card/action', { action: 'confirm', id: 2 }, { C2_PANEL_ACTIONS: '0' })
      assert.equal(g.status, 403, 'C2_PANEL_ACTIONS=0 必须 403')
      // 审核/审计：本海 audit.log 或 global audit 有记录
      out.p1 = 1
    }

    if (caseName === 'identity') {
      await seed('alpha', [{ id: 1, title: '卡一', text: '一' }])
      await seed('beta', [{ id: 2, title: '卡二', text: '二' }])
      // 写点自述/narrative 供自传
      writeFileSync(join(layoutFor(root, 'alpha').identity, 'self.jsonl'), JSON.stringify({ id: 's1', text: '我是乙海', selfAt: '2026-12-27T00:00:00Z' }) + '\n')
      writeFileSync(join(layoutFor(root, 'alpha').identity, 'narrative.jsonl'), JSON.stringify({ at: '2026-12-27T00:00:00Z', text: '一段叙事', source: 'memory:1' }) + '\n')
      const post = (path, body) => handlePanelPost(root, path, { sea: 'alpha', ...body }, { env: { C2_PANEL_ACTIONS: '1' } })
      const sv = await post('/consciousness/home/api/identity/save', { patch: { name: '乙海', address: '小乙', relationship: '搭档', boundaries: ['不劝酒'] }, note: '面板保存' })
      const sj = JSON.parse(sv.body)
      assert.equal(sj.ok, true, '保存身份要成功：' + sv.body)
      const id = JSON.parse(readFileSync(join(layoutFor(root, 'alpha').identity, 'identity.json'), 'utf8'))
      assert.equal(id.name, '乙海'); assert.equal(id.relationship, '搭档'); assert.equal(id.tone.address, '小乙')
      assert.equal(id.version, 2, '身份 version+1')
      assert.ok(readFileSync(join(layoutFor(root, 'alpha').identity, 'identity.jsonl'), 'utf8').trim().split(/\r?\n/).length >= 1, 'identity.jsonl 留历史')
      // 写自述
      const sw = JSON.parse((await post('/consciousness/home/api/self/write', { text: '这一刻我想说句话' })).body)
      assert.equal(sw.ok, true, '写自述要成功：' + JSON.stringify(sw))
      const selfs = readFileSync(join(layoutFor(root, 'alpha').identity, 'self.jsonl'), 'utf8').trim().split(/\r?\n/).map((x) => JSON.parse(x))
      assert.ok(selfs.some((x) => x.text === '这一刻我想说句话'), 'self.jsonl 要新增')
      // 导出 + 导入到 beta
      const ex = JSON.parse((await post('/consciousness/home/api/identity/export', {})).body)
      assert.equal(ex.ok, true); assert.ok(ex.bundle && ex.bundle.identity, '导出要带 identity')
      const betaEx = await post('/consciousness/home/api/identity/import', { sea: 'beta', bundle: ex.bundle })
      const bj = JSON.parse(betaEx.body)
      assert.equal(bj.ok, true, '导入要成功：' + betaEx.body)
      assert.equal(JSON.parse(readFileSync(join(layoutFor(root, 'beta').identity, 'identity.json'), 'utf8')).name, '乙海', '导入后 beta 身份更新')
      // 租约 / 离线体检 / 人格档 / 统一自传
      const lease = JSON.parse((await post('/consciousness/home/api/lease', {})).body)
      assert.equal(lease.ok, true); assert.equal(lease.mode, 'in-process'); assert.equal(lease.daemon, false)
      const off = JSON.parse((await post('/consciousness/home/api/conservation/check', {})).body)
      assert.equal(off.ok, true); assert.equal(off.offline.judgeBox, true); assert.ok(off.runtime)
      const fp = await import('../lib/fusion-panel.js')
      const per = await fp.panelPersonaInfo(root, { sea: 'alpha' })
      assert.equal(per.ok, true); assert.equal(typeof per.text, 'string')
      const auto = await fp.panelAutobiographyFull(root, { sea: 'alpha' })
      assert.equal(auto.ok, true); assert.ok(auto.chars > 0, '自传非空'); assert.ok(auto.source && auto.source.identity != null, '自传要有 identity 来源')
      assert.ok(auto.text.includes('乙海'), '自传含 identity 名字')
      // 档位
      const q1 = JSON.parse((await post('/consciousness/home/api/quality', { quality: 'low' })).body)
      assert.equal(q1.ok, true); assert.equal(q1.quality, 'low')
      const q2 = JSON.parse((await post('/consciousness/home/api/quality', { quality: 'high' })).body)
      assert.equal(q2.quality, 'high')
      // 长身份：无宿主模型时如实 skipped，不写身份/不假装成功
      const ev = JSON.parse((await post('/consciousness/home/api/identity/evolve', {})).body)
      assert.equal(ev.ok, false, '无宿主模型不该假装长成')
      assert.ok(ev.skipped || ev.error || ev.pending, '要回 skipped/error/pending：' + JSON.stringify(ev))
      assert.equal(JSON.parse(readFileSync(join(layoutFor(root, 'alpha').identity, 'identity.json'), 'utf8')).version, 2, '没长成时身份版本不动')
      out.q = 1
    }

    if (caseName === 'p1') {
      const t0 = Date.now()
      const L = await seed('alpha', [{ id: 1, title: '甲一', text: '一' }, { id: 2, title: '甲二', text: '二' }])
      await seed('beta', [{ id: 9, title: '乙一', text: '九' }])
      writeFileSync(join(L.evidence, 'raw', '2026-12-27.jsonl'), JSON.stringify({ at: '2026-12-27T00:00:00Z', who: 'user', text: '原话' }) + '\n')
      writeFileSync(join(L.evidence, 'inject.log'), JSON.stringify({ t: t0, sea: 'alpha', q: '甲问到什么', rows: [{ id: 1, w: ['甲'] }] }) + '\n')
      // 全局账本里带 alpha 的 pick/audit 行（非 main 读端回退）
      const gdir = join(home, '.dsh'); mkdirSync(gdir, { recursive: true })
      writeFileSync(join(gdir, 'consciousness-pick-log.jsonl'), JSON.stringify({ at: t0 + 1000, q: '甲问到什么', sea: 'alpha', core: [1], rel: [2], ap: 'direct' }) + '\n')
      writeFileSync(join(gdir, 'consciousness-audit.log'), [
        JSON.stringify({ t: t0 + 500, k: 'write', sea: 'alpha', title: '甲一', kind: 'feeling' }),
        JSON.stringify({ t: t0 + 600, k: 'write', sea: 'beta', title: '乙一', kind: 'feeling' }),
      ].join('\n') + '\n')
      const stA = JSON.parse(handlePanelRequest(root, '/consciousness/panel/state?sea=alpha').body)
      const stB = JSON.parse(handlePanelRequest(root, '/consciousness/panel/state?sea=beta').body)
      assert.equal(stA.counts.total, 2, '旧 panel state 按 sea=alpha 读')
      assert.equal(stB.counts.total, 1, '旧 panel state 按 sea=beta 读')
      const { buildData } = await import('../lib/fusion-v04.js')
      const V = buildData({ proposalRoot: root, turnRoot: root, root, sea: 'alpha', injectLog: join(L.evidence, 'inject.log') })
      const ids = V.TURN_REAL.rows.map((r) => Number(r.id))
      assert.ok(ids.includes(1) && ids.includes(2), '非 main pick-log 回退全局带 sea 行（核心/相关都进）')
      assert.ok(V.TURN_REAL.totals.write >= 1, '非 main audit 回退全局带 sea 行')
      assert.ok(!JSON.stringify(V.TURN_REAL).includes('乙一'), '不能把 beta 的 audit 行读进 alpha')
      // mirror 带胎
      const { exportMirror } = await import('../lib/mirror-export.js')
      const mr = exportMirror('alpha')
      assert.equal(mr.ok, true, 'mirror 导出：' + JSON.stringify(mr))
      assert.ok(mr.fetus >= 1, 'mirror 要带胎')
      assert.ok(existsSync(join(mr.dir, '_fetus', 'identity.json')), 'mirror _fetus/identity.json 存在')
      // 海单：deferred/旧海
      const { panelSeas } = await import('../lib/fusion-v04.js')
      const seas = panelSeas(root, 'alpha')
      assert.ok(seas.some((s) => s.sea === 'alpha') && seas.some((s) => s.sea === 'beta'), '海单要列出两海')
      out.p1 = 1
    }

    console.log('__RESULT__' + JSON.stringify(out))
  }
  run().catch((e) => { console.error(e && e.stack || e); process.exit(1) })
} else {
  test('面板卡动作：确认/批注/存疑/归档/删（只沉底+备份+收据）；不串海；C2_PANEL_ACTIONS=0 → 403', () => {
    const r = runChild('actions')
    assert.equal(r.p1, 1)
  })

  test('身份动作：保存(version+1/tone.address)/写自述/导出导入/租约/离线体检/人格档/统一自传/档位', () => {
    const r = runChild('identity')
    assert.equal(r.q, 1)
  })

  test('每海 P1：旧 /consciousness/panel/*?sea 按海；非 main pick/audit 回退全局带 sea；mirror 带胎；海单', () => {
    const r = runChild('p1')
    assert.equal(r.p1, 1)
  })

  test('/shitai 302 目标：新面板识胎页 #identity；带 sea 选海；非法海名回 main', async () => {
    const { shitaiLocation } = await import('../lib/routes.js')
    assert.equal(shitaiLocation('/shitai', { env: {} }), '/consciousness/home?sea=main#identity')
    assert.equal(shitaiLocation('/shitai?sea=beta'), '/consciousness/home?sea=beta#identity')
    assert.equal(shitaiLocation('/shitai?id=%E6%BC%94%E7%A4%BA%E6%B2%99%E7%AE%B1'), '/consciousness/home?sea=' + encodeURIComponent('演示沙箱') + '#identity')
    assert.equal(shitaiLocation('/shitai?sea=..%2Fx'), '/consciousness/home?sea=main#identity')
  })

  test('sea-export 补 extras(raw/pins/heart/audit/vectors) + 胎；--no-extras 可回旧包', () => {
    const base = mkdtempSync(join(tmpdir(), 'c2-pact-cli-'))
    const home = join(base, 'home'); const root = join(base, 'root')
    const alpha = join(root, 'seas', 'alpha')
    mkdirSync(join(home, 'tmp'), { recursive: true }); mkdirSync(join(alpha, 'identity'), { recursive: true }); mkdirSync(join(alpha, 'raw'), { recursive: true }); mkdirSync(join(home, 'Desktop'), { recursive: true })
    try {
      writeFileSync(join(alpha, 'data.json'), JSON.stringify({ points: [{ id: 1, title: '甲', text: '一' }], edges: [] }))
      writeFileSync(join(alpha, 'identity', 'identity.json'), JSON.stringify({ version: 1, name: '甲胎' }))
      writeFileSync(join(alpha, 'identity', 'self.jsonl'), JSON.stringify({ id: 's1', text: '自述' }) + '\n')
      writeFileSync(join(alpha, 'pins.json'), JSON.stringify({ pins: [{ id: 1, why: 'x' }] }))
      writeFileSync(join(alpha, 'heart.json'), JSON.stringify({ updated: Date.now(), mood: 'calm' }))
      writeFileSync(join(alpha, 'audit.log'), JSON.stringify({ t: Date.now(), k: 'write', sea: 'alpha' }) + '\n')
      writeFileSync(join(alpha, 'vectors.json'), JSON.stringify({ model: 'm', dim: 4, vectors: {} }))
      writeFileSync(join(alpha, 'vectors.idx.json'), JSON.stringify({ ids: [] }))
      writeFileSync(join(alpha, 'raw', '2026-12-27.jsonl'), JSON.stringify({ who: 'user', text: '原话' }) + '\n')
      const env = childEnv(home, root)
      const out1 = join(base, 'a.json')
      const p1 = spawnSync(process.execPath, [join(WORK, 'bin', 'sea-export.mjs'), '--sea', 'alpha', '--out', out1], { env, encoding: 'utf8', timeout: 120000 })
      assert.equal(p1.status, 0, 'export 失败：' + p1.stderr)
      const pkg = JSON.parse(readFileSync(out1, 'utf8'))
      assert.ok(pkg.extras, '要带 extras')
      for (const k of ['pins', 'heart', 'audit', 'vectors', 'raw']) assert.ok(pkg.extras.present.includes(k), 'extras 缺 ' + k + '：' + pkg.extras.present.join(','))
      assert.equal(pkg.extras.heart.includes('calm'), true)
      assert.ok(pkg.fetus && pkg.fetus.present.includes('identity.json'))
      // --no-extras 回旧小包
      const out2 = join(base, 'b.json')
      const p2 = spawnSync(process.execPath, [join(WORK, 'bin', 'sea-export.mjs'), '--sea', 'alpha', '--no-extras', '--no-fetus', '--out', out2], { env, encoding: 'utf8', timeout: 120000 })
      assert.equal(p2.status, 0, p2.stderr)
      const pkg2 = JSON.parse(readFileSync(out2, 'utf8'))
      assert.equal(pkg2.extras, undefined); assert.equal(pkg2.fetus, undefined)
    } finally { try { rmSync(base, { recursive: true, force: true }) } catch {} }
  })
}
