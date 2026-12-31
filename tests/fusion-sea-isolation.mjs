import { TEST_HOME, TEST_ROOT, childEnv, realLiveRoot } from './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { buildData } from '../lib/fusion-v04.js'
import { ensureLayout, ensureSea, layoutFor, resolveRoot } from '../lib/fusion-root.js'
import { createProposal, listProposals, validateBasis, expireProposals } from '../lib/fusion-proposals.js'

const P = (id, title, text) => ({ id, title, text, strength: 5, born: 1700000000000 })
const jw = (f, o) => { mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, JSON.stringify(o), 'utf8') }
const jlw = (f, rows) => { mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, rows.map((x) => JSON.stringify(x)).join('\n') + '\n', 'utf8') }
const WORK = fileURLToPath(new URL('..', import.meta.url))

test('每海独立：心跳/轮次/写入只读本海，不串 main，也不把自己的推给别人', () => {
  const root = mkdtempSync(join(tmpdir(), 'c2-isolation-'))
  try {
    ensureLayout(root)
    ensureSea(root, 'alpha', { name: '甲', relationship: '同事' })
    ensureSea(root, 'beta', { name: '乙', relationship: '朋友' })
    ensureSea(root, 'blank', { name: '白板', relationship: '新用户' })
    // alpha 自己的数据 / 身份 / 心跳 / 轮次 / 写入
    const aE = layoutFor(root, 'alpha').evidence, aI = layoutFor(root, 'alpha').identity
    jw(join(aE, 'data.json'), { points: [P(1, '甲的卡', 'alpha 自己的记忆')], edges: [] })
    jw(join(aI, 'identity.json'), { name: '甲胎', version: 1, relationship: '同事', updatedAt: '2026-12-28T00:00:00Z' })
    jw(join(root, 'seas', 'alpha', 'heart.json'), { updated: Date.now(), mood: 'calm', moodText: '甲的心情', moodPct: 61, octant: '平静' })
    jlw(join(root, 'seas', 'alpha', 'pick-log.jsonl'), [{ at: 1798440000000, sea: 'alpha', q: '甲的问题', core: [1], rel: [], ap: 'direct', apWhy: 'direct' }])
    jlw(join(root, 'seas', 'alpha', 'inject.log'), [{ t: 1798440000000, sea: 'alpha', q: '甲的问题', rows: [{ id: 1, w: ['甲'] }] }])
    jlw(join(root, 'seas', 'alpha', 'audit.log'), [{ t: 1798440000001, k: 'write', sea: 'alpha', title: '甲的写入', kind: 'fact', mood: 'calm' }])
    jlw(join(root, 'seas', 'alpha', 'audit.jsonl'), [{ ts: '2026-12-28T00:00:00Z', event: 'memory_append', id: 'a1' }])

    // beta 自己的
    const bE = layoutFor(root, 'beta').evidence, bI = layoutFor(root, 'beta').identity
    jw(join(bE, 'data.json'), { points: [P(2, '乙的卡', 'beta 自己的记忆')], edges: [] })
    jw(join(bI, 'identity.json'), { name: '乙胎', version: 1, relationship: '朋友' })
    jw(join(root, 'seas', 'beta', 'heart.json'), { updated: Date.now(), mood: 'low', moodText: '乙的心情', moodPct: 22, octant: '低落' })
    jlw(join(root, 'seas', 'beta', 'pick-log.jsonl'), [{ at: 1798440100000, sea: 'beta', q: '乙的问题', core: [2], rel: [], ap: 'hedge', apWhy: 'no-evidence' }])
    jlw(join(root, 'seas', 'beta', 'inject.log'), [{ t: 1798440100000, sea: 'beta', q: '乙的问题', rows: [{ id: 2, w: ['乙'] }] }])

    // 白板海：只有自己的空/少量数据，没有心跳/轮次/写入
    jw(join(layoutFor(root, 'blank').evidence, 'data.json'), { points: [P(3, '白板的卡', 'blank 自己的记忆')], edges: [] })
    jw(join(layoutFor(root, 'blank').identity, 'identity.json'), { name: '白板胎', version: 1, relationship: '新用户' })

    const A = buildData({ proposalRoot: root, turnRoot: root, root, sea: 'alpha' }), B = buildData({ proposalRoot: root, turnRoot: root, root, sea: 'beta' }), C = buildData({ proposalRoot: root, turnRoot: root, root, sea: 'blank' })
    // 身份、心跳不串
    assert.equal(A.IDENT.name, '甲胎'); assert.equal(B.IDENT.name, '乙胎'); assert.equal(C.IDENT.name, '白板胎')
    assert.equal(A.HEART.text, '甲的心情'); assert.equal(A.HEART.pct, 61)
    assert.equal(B.HEART.text, '乙的心情'); assert.equal(B.HEART.pct, 22)
    assert.equal(C.HEART.fresh, false); assert.equal(C.HEART.blank, true)
    assert.notEqual(C.HEART.text, A.HEART.text)
    // 轮次/写入不串
    assert.equal(A.TURN_REAL.q, '甲的问题'); assert.equal(A.TURN_REAL.writes.n, 1); assert.equal(A.TURN_REAL.writes.items[0].title, '甲的写入')
    assert.equal(B.TURN_REAL.q, '乙的问题'); assert.equal(B.TURN_REAL.writes.n, 0)
    assert.equal(C.TURN_REAL.blank, true); assert.equal(C.TURN_REAL.q, ''); assert.equal(C.TURN_REAL.writes.n, 0); assert.equal(C.TURN_REAL.recentWrites.length, 0)
    assert.notEqual(C.TURN_REAL.q, A.TURN_REAL.q)
    // 记忆不串
    assert.ok(A.CARDS.some((c) => c.title === '甲的卡')); assert.ok(!A.CARDS.some((c) => c.title === '乙的卡'))
    assert.ok(B.CARDS.some((c) => c.title === '乙的卡')); assert.ok(!B.CARDS.some((c) => c.title === '甲的卡'))
    // 三守恒情绪字段不串
    const ae = A.CONS.find((x) => x.key === 'emo'), be = B.CONS.find((x) => x.key === 'emo'), ce = C.CONS.find((x) => x.key === 'emo')
    assert.equal(ae.gv, '61%'); assert.equal(be.gv, '22%'); assert.equal(ce.badge, '白板起步')
  } finally {
    try { rmSync(root, { recursive: true, force: true }) } catch {}
  }
})

test('新海默认白板：ensureSea 不抄 main 的人格/记忆', () => {
  const root = mkdtempSync(join(tmpdir(), 'c2-blank-'))
  try {
    ensureLayout(root)
    // 往 main 塞东西，证明新海不会复制
    const m = layoutFor(root, 'main')
    jw(join(m.evidence, 'data.json'), { points: [P(9, 'main 的私有记忆', '不该出现在新海')], edges: [] })
    jw(join(m.identity, 'identity.json'), { name: 'main 的胎', version: 1 })
    ensureSea(root, 'fresh', { name: '新用户', relationship: '新用户' })
    const F = buildData({ proposalRoot: root, turnRoot: root, root, sea: 'fresh' })
    assert.equal(F.CARDS.length, 0, '新海不应有 main 的记忆')
    assert.equal(F.IDENT.name, '新用户')
    assert.ok(!JSON.stringify(F).includes('main 的私有记忆'))
    assert.equal(F.HEART.blank, true)
    assert.equal(F.TURN_REAL.blank, true)
  } finally {
    try { rmSync(root, { recursive: true, force: true }) } catch {}
  }
})

// ---------- 2026-12-28 收尾 D1：测试隔离 / 只读路径不建目录 guard ----------

test('只读路径不建目录：buildData/listProposals/validateBasis/expireProposals 对不存在的根保持空', () => {
  const missing = join(tmpdir(), 'c2-guard-missing-' + process.pid + '-' + Date.now())
  try {
    assert.equal(existsSync(missing), false, '前置：临时根不存在')
    const V = buildData({ root: missing, sea: 'ghost-probe', proposalRoot: missing, turnRoot: missing })
    assert.equal(V.cards.total, 0)
    assert.deepEqual(V.PROPOSALS.pending, [], '不存在的 root 提案箱为空')
    assert.deepEqual(V.PROPOSALS.recent, [])
    assert.equal(V.PROPOSALS.total, 0)
    assert.deepEqual(listProposals(missing, { sea: 'ghost-probe' }), [], 'listProposals 不存在 → 空列表')
    assert.equal(validateBasis(missing, 'ghost-probe', [1]).ok, true, '纯空根 basis 走形状宽松校验')
    assert.equal(expireProposals(missing, Date.now(), 'ghost-probe').changed, 0)
    assert.equal(existsSync(missing), false, '只读调用不得建根/海目录')
    // 不传 root：默认根落在临时 HOME 下，同样不得因读取而建海
    const V2 = buildData({ sea: 'ghost-default' })
    assert.deepEqual(V2.PROPOSALS.pending, [])
    assert.equal(existsSync(join(TEST_ROOT, 'seas', 'ghost-default')), false, '默认根读路径不得建海')
  } finally {
    try { rmSync(missing, { recursive: true, force: true }) } catch {}
  }
})

test('buildData 显式 root 时 proposalRoot 默认跟 root：读临时提案箱，不碰 live', () => {
  const root = mkdtempSync(join(tmpdir(), 'c2-guard-proposal-root-'))
  const live = realLiveRoot()
  const probeSea = 'guard-d1-never-live'
  const liveProbe = join(live, 'seas', probeSea)
  try {
    assert.notEqual(resolve(live).toLowerCase(), resolve(TEST_ROOT).toLowerCase(), 'live 根不能等于测试临时根')
    assert.equal(existsSync(liveProbe), false, '前置：live 根不该有探针海 ' + liveProbe)
    ensureLayout(root)
    ensureSea(root, 'alpha', { name: '甲', relationship: '同事' })
    const aE = layoutFor(root, 'alpha').evidence
    jw(join(aE, 'data.json'), { points: [P(1, '甲的卡', 'alpha 自己的记忆')], edges: [] })
    const cp = createProposal(root, { sea: 'alpha', target: 'identity', diff: { boundaries: ['不劝烟酒'] }, basis: [{ cardId: 1 }], turnId: 't1' })
    assert.equal(cp.ok, true, '临时 root 建提案应成功')
    // 故意不传 proposalRoot：默认必须跟 root，而不是 resolveRoot()/live
    const V = buildData({ root, sea: 'alpha' })
    assert.equal(V.PROPOSALS.total, 1, '提案箱应读临时 root 的提案')
    assert.equal(V.PROPOSALS.pending.length, 1)
    // 不存在的临时根：即使调 buildData/listProposals 也不建海
    const ghost = join(root, 'ghost-not-exist')
    buildData({ root: ghost, sea: probeSea })
    listProposals(ghost, { sea: probeSea })
    assert.equal(existsSync(join(ghost, 'seas', probeSea)), false, '不存在的临时根不得被建海')
    assert.equal(existsSync(liveProbe), false, 'live 不得出现探针海（读路径不得写 live）')
  } finally {
    try { rmSync(root, { recursive: true, force: true }) } catch {}
  }
})

test('隔离自证：临时 HOME/默认根 + 子进程清掉继承的 DSH_/C2_/CONSERVATION_', () => {
  assert.equal(process.env.C2_TEST_ISOLATED, '1', 'helper 应先于 lib 生效')
  assert.equal(resolve(homedir()).toLowerCase(), resolve(TEST_HOME).toLowerCase(), 'homedir 必须落在临时 HOME')
  assert.equal(resolve(resolveRoot()).toLowerCase(), resolve(TEST_ROOT).toLowerCase(), '默认根必须落在临时 HOME 下')
  for (const k of ['DSH_HOME', 'DSH_PROFILE_DIR', 'C2_KERNEL', 'CONSERVATION_MODE']) {
    assert.equal(process.env[k], undefined, '不得继承 ' + k)
  }
  const home = mkdtempSync(join(tmpdir(), 'c2-guard-child-'))
  const root = join(home, 'newroot')
  try {
    const code = `const {homedir}=await import('node:os');const {resolveRoot}=await import('./lib/fusion-root.js');console.log(JSON.stringify({home:homedir(),root:resolveRoot(),env:Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(DSH_|C2_|CONSERVATION_|CONSCIOUSNESS_)/.test(k)))}))`
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { cwd: WORK, env: childEnv({ home, root }), encoding: 'utf8', timeout: 30000 })
    assert.equal(r.status, 0, '子进程失败：' + (r.stderr || r.stdout || '').slice(0, 800))
    const out = JSON.parse(String(r.stdout || '').trim().split(/\r?\n/).filter(Boolean).pop())
    assert.equal(resolve(out.home).toLowerCase(), resolve(home).toLowerCase(), '子进程 homedir 必须是临时 HOME')
    assert.equal(resolve(out.root).toLowerCase(), resolve(root).toLowerCase(), '子进程 CONSCIOUSNESS_HOME 必须生效')
    assert.equal(out.env.C2_TEST_ISOLATED, '1')
    assert.equal(out.env.CONSERVATION_MODE, undefined, '子进程不得继承 CONSERVATION_')
    assert.equal(out.env.DSH_HOME, undefined, '子进程不得继承 DSH_')
    assert.deepEqual(Object.keys(out.env).filter((k) => k.startsWith('C2_') && k !== 'C2_TEST_ISOLATED'), [], '子进程不得继承其它 C2_')
  } finally {
    try { rmSync(home, { recursive: true, force: true }) } catch {}
  }
})
