#!/usr/bin/env node
/**
 * 每日衰减 / 情绪回落 tick 测试（P0-4）
 * ======================================
 * 验：
 *   - 纯函数：默认纯衰减 strength*0.97（T-P2-05）；mode=current 才 8% 概率 refresh*1.6；下限 1；arousal*(1-0.3)；
 *   - 新根每海 tick：数值、写前备份可读、state/governance/<sea>.json + main 镜像 state/decay-tick.json；
 *   - 幂等：24h 内第二次不写；force 才强跑；24h 到点再跑；dry-run 只算不写；
 *   - 迁移旧 decay-tick.json：把旧时间戳带进新根；旧根（sha）不变；不给 legacyRoot 不读旧根；
 *   - 多海互不串、listGovernanceSeas、旧 tick 只迁 main；runner --root --once [--sea] / --dry-run / 缺 --root。
 *
 * 只碰 mkdtemp 临时根 / 假旧根；不碰 live、不联网、不调模型、不读密钥。
 * 跑法：node --test tests/fusion-governance.mjs
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  existsSync, readFileSync, writeFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync,
} from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { ensureLayout, ensureSea, layoutFor, writeJsonAtomic } from '../lib/fusion-root.js'
import {
  DECAY_RATE, REFRESH_FACTOR, REFRESH_PROB, EMOTION_KAPPA, TICK_INTERVAL_MS, MIN_STRENGTH,
  DEFAULT_PARAMS, applyDecayTick, emotionTick, normalizeParams,
  governancePaths, readGovernanceState, governanceStatus, tickGovernance, listGovernanceSeas,
  findLegacyDecayState, migrateLegacyDecayState,
} from '../lib/fusion-governance.js'

const WORK = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SCRIPT = join(WORK, 'scripts', 'governance-tick.mjs')
const HOUR = 3600 * 1000
const DAY = 24 * HOUR
const NOW = new Date(2026, 11, 28, 10, 0, 0, 0).getTime()
const iso = (ms) => new Date(ms).toISOString()
const temp = () => mkdtempSync(join(tmpdir(), 'fusion-governance-'))
const readText = (p) => readFileSync(p, 'utf8')
const readJson = (p) => JSON.parse(readText(p))
const close = (a, b, msg, eps = 1e-9) => assert.ok(Math.abs(Number(a) - Number(b)) < eps, (msg || '') + '：' + a + ' ≠ ' + b)

function rndSeq(values) {
  const arr = values.slice()
  return () => (arr.length ? arr.shift() : 0.99)
}

function pointsFixture() {
  return [
    { id: 1, title: '全中刷新', text: 'a', kind: 'fact', strength: 30, arousal: 5, recallCount: 0 },
    { id: 2, title: '触底下限', text: 'b', kind: 'fact', strength: 1, arousal: 0, recallCount: 3 },
    { id: 3, title: '死卡也 tick', text: 'c', kind: 'fact', strength: 2, arousal: 10, recallCount: 1, dead: true },
  ]
}

function seedRoot(root, { mainPoints = pointsFixture(), xiaomingPoints = pointsFixture(), xiaoming = true } = {}) {
  ensureLayout(root)
  if (xiaoming) ensureSea(root, 'xiaoming', { name: '小明', relationship: '朋友' })
  const ml = layoutFor(root, 'main')
  writeJsonAtomic(join(ml.identity, 'identity.json'), { version: 2, name: '大肥鱼', relationship: '并肩', tone: { address: '苏苏侠' }, boundaries: [], goals: [], projects: [] })
  writeJsonAtomic(join(ml.evidence, 'data.json'), { version: 3, points: mainPoints, edges: [] })
  if (xiaoming) {
    const xl = layoutFor(root, 'xiaoming')
    writeJsonAtomic(join(xl.identity, 'identity.json'), { version: 1, name: '小明', relationship: '朋友', tone: { address: '小明' }, boundaries: [], goals: [], projects: [] })
    writeJsonAtomic(join(xl.evidence, 'data.json'), { version: 3, points: xiaomingPoints, edges: [] })
  }
  return { ml, xl: xiaoming ? layoutFor(root, 'xiaoming') : null }
}

function snapshotDir(dir) {
  const out = {}
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name)
      if (e.isDirectory()) walk(p)
      else if (e.isFile()) out[relative(dir, p).replace(/\\/g, '/')] = createHash('sha256').update(readFileSync(p)).digest('hex')
    }
  }
  if (existsSync(dir)) walk(dir)
  return out
}

const backupFiles = (dir) => (existsSync(dir) ? readdirSync(dir).filter((f) => /\.decay_.*\.bak/.test(f)).sort() : [])

// ---------- 纯函数 ----------
test('纯函数：applyDecayTick 默认纯衰减 0.97 / current 才 refresh 1.6@8% / 下限 1；emotionTick κ=0.3；参数域', () => {
  assert.equal(DECAY_RATE, 0.97)
  assert.equal(REFRESH_FACTOR, 1.6)
  assert.equal(REFRESH_PROB, 0.08)
  assert.equal(EMOTION_KAPPA, 0.3)
  assert.equal(MIN_STRENGTH, 1)
  assert.equal(TICK_INTERVAL_MS, DAY)
  assert.deepEqual(DEFAULT_PARAMS, { decay: 0.97, refresh: 1.6, refreshProb: 0.08, kappa: 0.3 })
  assert.throws(() => normalizeParams({ decay: 1.2 }), /参数域拒绝/)
  assert.throws(() => normalizeParams({ refresh: 0.5 }), /参数域拒绝/)
  assert.throws(() => normalizeParams({ refreshProb: -0.1 }), /参数域拒绝/)
  assert.throws(() => normalizeParams({ kappa: 2 }), /参数域拒绝/)

  const before = pointsFixture()
  const snap = JSON.stringify(before)
  const out = applyDecayTick(before, { rnd: rndSeq([0, 0.5, 0.99]), now: NOW })
  assert.equal(JSON.stringify(before), snap, 'applyDecayTick 改了原数组/原对象')
  // T-P2-05：默认 pure=纯衰减（refresh 只记访问，不再 *1.6）；30*0.97；无刷新触底：1*0.97→1；无刷新：2*0.97
  close(out[0].strength, 30 * 0.97, '默认纯衰减（refresh 不抬 strength）')
  close(out[1].strength, 1, '触底下限')
  close(out[2].strength, 2 * 0.97, '普通衰减')
  // 回退口径：mode='current' 恢复旧 strength 数学（30*0.97*1.6），refresh 仍只写 refreshCount / 不碰 recallCount
  const outCur = applyDecayTick(before, { rnd: rndSeq([0, 0.5, 0.99]), now: NOW, mode: 'current' })
  close(outCur[0].strength, 30 * 0.97 * 1.6, 'current 模式命中刷新 *1.6')
  close(outCur[2].strength, 2 * 0.97, 'current 模式无刷新')
  assert.equal(outCur[0].refreshCount, 1)
  assert.equal(outCur[0].recallCount, 0, 'current 模式也不该把 refresh 混进 recallCount')
  // T-P2-05：refresh 不再混进 recallCount；旧混合值迁到 legacyRecallCount，recallCount 只留 confirmed。
  assert.deepEqual(out.map((p) => p.recallCount), [0, 0, 0], 'refresh 不该再改 recallCount（旧值已拆到 legacy）')
  assert.deepEqual(out.map((p) => p.legacyRecallCount), [0, 3, 1], '旧 recallCount 应原样迁到 legacyRecallCount')
  assert.deepEqual(out.map((p) => p.refreshCount), [1, 0, 0], 'refresh 命中只写 refreshCount')
  assert.deepEqual(out.map((p) => p.signalSchema), [2, 2, 2], '拆分后应标 signalSchema=2')
  assert.deepEqual(out.map((p) => p.decayTickedAt), [NOW, NOW, NOW])
  assert.equal(out[0].title, '全中刷新', '其它字段要保留')

  // 没有 strength 的卡按 s0 / 1 起算
  const noStrength = applyDecayTick([{ id: 9, s0: 10 }, { id: 10 }], { rnd: () => 0.99, now: NOW })
  close(noStrength[0].strength, 10 * 0.97)
  close(noStrength[1].strength, 1)

  const emo = emotionTick(pointsFixture(), { kappa: 0.3 })
  close(emo[0].arousal, 3.5)
  assert.equal(emo[1].arousal, 0)
  close(emo[2].arousal, 7)
  assert.equal(emo[0].strength, 30, 'emotionTick 不该动 strength')
  // 上下界
  assert.equal(emotionTick([{ arousal: 100 }]).at(-1).arousal, 10)
  assert.equal(emotionTick([{ arousal: -5 }]).at(-1).arousal, 0)
})

// ---------- 新根 tick：数值 / 备份 / 状态 / 幂等 / 24h / force ----------
test('tickGovernance：首跑数值、写前备份可读、state+镜像、同日二次不写、24h 再跑、force', () => {
  const root = temp()
  try {
    const { ml } = seedRoot(root)
    const dataPath = join(ml.evidence, 'data.json')
    const beforeText = readText(dataPath)

    const r1 = tickGovernance({ root, sea: 'main', now: NOW, rnd: rndSeq([0, 0.5, 0.99]) })
    assert.equal(r1.ok, true, '首跑失败：' + (r1.error || ''))
    assert.equal(r1.ran, true)
    assert.equal(r1.idempotent, false)
    assert.equal(r1.dryRun, false)
    assert.equal(r1.at, iso(NOW))
    assert.equal(r1.atMs, NOW)
    assert.equal(r1.decayed, 3, 'decayed 应是处理条数')
    assert.equal(r1.emotion, 3, 'emotion 应是情绪 tick 条数')
    assert.deepEqual(r1.changed, { strength: 2, arousal: 2, recall: 1 })
    assert.equal(r1.sample.id, 1)
    assert.equal(r1.sample.strengthBefore, 30)
    close(r1.sample.strengthAfter, 30 * 0.97)
    assert.equal(r1.sample.arousalBefore, 5)
    close(r1.sample.arousalAfter, 3.5)

    // 写前备份：与 tick 前 data.json 一字不差、可读
    assert.ok(r1.backup && existsSync(r1.backup), '没有写前备份')
    assert.match(r1.backup, /\.decay_.*\.bak$/)
    assert.equal(readText(r1.backup), beforeText, '备份不是 tick 前那份')
    assert.equal(JSON.parse(readText(r1.backup)).points.length, 3, '备份读不出来')

    // data.json：数值变了，其它字段还在
    const d1 = readJson(dataPath)
    assert.equal(d1.points.length, 3)
    close(d1.points[0].strength, 30 * 0.97)
    assert.equal(d1.points[0].recallCount, 0, 'refresh 不该再改 recallCount')
    assert.equal(d1.points[0].refreshCount, 1, 'refresh 命中应写 refreshCount')
    assert.equal(d1.points[0].legacyRecallCount, 0)
    close(d1.points[0].arousal, 3.5)
    assert.equal(d1.points[1].strength, 1, '触底卡强度应为 1')
    close(d1.points[2].strength, 2 * 0.97)
    close(d1.points[2].arousal, 7)
    assert.equal(d1.points[2].dead, true, 'dead 标记丢了')
    assert.equal(d1.points[0].title, '全中刷新', 'title 丢了')
    assert.equal(d1.points[0].decayTickedAt, NOW)

    // 状态：canonical + main 兼容镜像
    const p = governancePaths(root, 'main')
    assert.equal(p.state, join(root, 'state', 'governance', 'main.json'))
    assert.equal(p.mirror, join(root, 'state', 'decay-tick.json'))
    assert.equal(p.data, dataPath)
    const st = readJson(p.state)
    assert.equal(st.at, NOW)
    assert.equal(st.decayed, 3)
    assert.equal(st.emotion, 3)
    assert.equal(st.backup, r1.backup)
    assert.equal(st.source, 'governance')
    assert.deepEqual(st.params, DEFAULT_PARAMS)
    assert.equal(readGovernanceState(root, 'main').at, NOW)
    assert.equal(readJson(p.mirror).at, NOW, 'state/decay-tick.json 镜像没更新')
    assert.equal(readJson(p.mirror).backup, r1.backup)

    // 只读状态
    const gs = governanceStatus({ root, sea: 'main', now: NOW + HOUR })
    assert.equal(gs.ok, true)
    assert.equal(gs.due, false)
    assert.equal(gs.lastAt, iso(NOW))
    assert.equal(gs.nextAt, iso(NOW + DAY))
    assert.equal(gs.dataExists, true)

    // 同日第二次：幂等，不写 data、不写 state、不再备份
    const afterFirstText = readText(dataPath)
    const afterFirstState = readText(p.state)
    const afterFirstMirror = readText(p.mirror)
    const r2 = tickGovernance({ root, sea: 'main', now: NOW + HOUR, rnd: rndSeq([0, 0, 0]) })
    assert.equal(r2.ok, true)
    assert.equal(r2.ran, false)
    assert.equal(r2.idempotent, true)
    assert.equal(r2.reason, 'within-24h')
    assert.equal(r2.decayed, 0)
    assert.equal(r2.emotion, 0)
    assert.deepEqual(r2.changed, { strength: 0, arousal: 0, recall: 0 })
    assert.equal(r2.backup, null)
    assert.equal(r2.lastAt, iso(NOW))
    assert.equal(r2.nextAt, iso(NOW + DAY))
    assert.equal(readText(dataPath), afterFirstText, '同日第二次改了 data.json')
    assert.equal(readText(p.state), afterFirstState, '同日第二次改了 state')
    assert.equal(readText(p.mirror), afterFirstMirror, '同日第二次改了镜像')
    assert.equal(backupFiles(ml.evidence).length, 1, '同日第二次又备份了')

    // 24h 到点再跑（正好 24h 也算到点；状态里存的是上次跑的时间）
    const r3 = tickGovernance({ root, sea: 'main', now: NOW + DAY, rnd: rndSeq([0.99, 0.99, 0.99]) })
    assert.equal(r3.ok, true)
    assert.equal(r3.ran, true, '满 24h 应再跑')
    assert.equal(r3.decayed, 3)
    assert.deepEqual(r3.changed, { strength: 2, arousal: 2, recall: 0 })
    const d3 = readJson(dataPath)
    close(d3.points[0].strength, 30 * 0.97 * 0.97)
    close(d3.points[0].arousal, 5 * 0.7 * 0.7)
    close(d3.points[2].strength, 2 * 0.97 * 0.97)
    assert.equal(readJson(p.state).at, NOW + DAY)
    assert.equal(backupFiles(ml.evidence).length, 2, '第二次 tick 应再备份一份')

    // force：24h 内强跑；之后正常调用仍看 state 的 at
    const r4 = tickGovernance({ root, sea: 'main', now: NOW + DAY + HOUR, force: true, rnd: rndSeq([0.99, 0.99, 0.99]) })
    assert.equal(r4.ok, true)
    assert.equal(r4.ran, true, 'force 没强跑')
    assert.equal(r4.forced, true)
    assert.equal(readJson(p.state).at, NOW + DAY + HOUR)
    assert.equal(backupFiles(ml.evidence).length, 3)
    const r5 = tickGovernance({ root, sea: 'main', now: NOW + DAY + 2 * HOUR })
    assert.equal(r5.idempotent, true, 'force 后应重新按新 state 判 24h')
    assert.equal(r5.ran, false)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('dry-run：只算不写（不改 data、不备份、不写 state）；不存在的 data/point 跳过而不报死', () => {
  const root = temp()
  try {
    const { ml } = seedRoot(root)
    const dataPath = join(ml.evidence, 'data.json')
    const beforeText = readText(dataPath)
    const d = tickGovernance({ root, sea: 'main', now: NOW, dryRun: true, rnd: rndSeq([0, 0.5, 0.99]) })
    assert.equal(d.ok, true)
    assert.equal(d.dryRun, true)
    assert.equal(d.ran, false)
    assert.equal(d.wouldRun, true)
    assert.equal(d.decayed, 3)
    assert.equal(d.emotion, 3)
    assert.deepEqual(d.changed, { strength: 2, arousal: 2, recall: 1 })
    close(d.sample.strengthAfter, 30 * 0.97)
    assert.equal(d.backup, null)
    assert.equal(existsSync(governancePaths(root, 'main').state), false, 'dry-run 写了 state')
    assert.equal(existsSync(governancePaths(root, 'main').mirror), false, 'dry-run 写了镜像')
    assert.equal(readText(dataPath), beforeText, 'dry-run 改了 data.json')
    assert.equal(backupFiles(ml.evidence).length, 0, 'dry-run 备份了')
    assert.equal(governanceStatus({ root, sea: 'main', now: NOW }).due, true)

    // 跑一次后，同一天 dry-run 应报 idempotent，同样不写
    const run = tickGovernance({ root, sea: 'main', now: NOW, rnd: () => 0.99 })
    assert.equal(run.ran, true)
    const d2 = tickGovernance({ root, sea: 'main', now: NOW + HOUR, dryRun: true })
    assert.equal(d2.ok, true)
    assert.equal(d2.idempotent, true)
    assert.equal(d2.ran, false)
    assert.equal(d2.dryRun, true)

    // 空海 / 没 data：跳过，不写 state
    const root2 = temp()
    try {
      ensureLayout(root2)
      const r = tickGovernance({ root: root2, sea: 'main', now: NOW })
      assert.equal(r.ok, true)
      assert.equal(r.ran, false)
      assert.equal(r.skipped, true)
      assert.equal(r.reason, 'no-data')
      assert.equal(existsSync(governancePaths(root2, 'main').state), false)

      writeJsonAtomic(join(layoutFor(root2, 'main').evidence, 'data.json'), { points: [] })
      const r2 = tickGovernance({ root: root2, sea: 'main', now: NOW })
      assert.equal(r2.ok, true)
      assert.equal(r2.skipped, true)
      assert.equal(r2.reason, 'no-points')
      assert.equal(existsSync(governancePaths(root2, 'main').state), false)
    } finally { rmSync(root2, { recursive: true, force: true }) }
  } finally { rmSync(root, { recursive: true, force: true }) }
})

// ---------- 多海 + 坏状态 ----------
test('多海各归各：main / xiaoming 状态、数据、镜像互不串；坏状态拒绝重复衰减', () => {
  const root = temp()
  try {
    const { ml, xl } = seedRoot(root)
    assert.deepEqual(listGovernanceSeas(root), ['main', 'xiaoming'])
    const xmBefore = readText(join(xl.evidence, 'data.json'))

    const rm = tickGovernance({ root, sea: 'main', now: NOW, rnd: rndSeq([0, 0.5, 0.99]) })
    assert.equal(rm.ok, true)
    assert.equal(rm.ran, true)
    assert.equal(readText(join(xl.evidence, 'data.json')), xmBefore, '跑 main 动了 xiaoming data.json')
    assert.equal(existsSync(governancePaths(root, 'xiaoming').state), false, '跑 main 写了 xiaoming state')
    assert.equal(existsSync(governancePaths(root, 'main').mirror), true)
    assert.equal(governancePaths(root, 'xiaoming').mirror, null, '非 main 不该有 decay-tick 镜像')

    const rx = tickGovernance({ root, sea: 'xiaoming', now: NOW, rnd: rndSeq([0.99, 0.99, 0.99]) })
    assert.equal(rx.ok, true)
    assert.equal(rx.ran, true)
    assert.equal(rx.sea, 'xiaoming')
    assert.equal(readText(join(xl.evidence, 'data.json')) !== xmBefore, true, '跑 xiaoming 没改 xiaoming data')
    assert.equal(existsSync(governancePaths(root, 'xiaoming').state), true)
    assert.equal(readJson(governancePaths(root, 'xiaoming').state).sea, 'xiaoming')
    assert.equal(readJson(governancePaths(root, 'main').state).at, NOW, '跑 xiaoming 动了 main state')
    assert.equal(readJson(governancePaths(root, 'xiaoming').state).at, NOW)
    assert.equal(readText(join(ml.evidence, 'data.json')).length > 0, true)

    // 坏状态：拒绝跑，data 不动
    const root2 = temp()
    try {
      const { ml: ml2 } = seedRoot(root2)
      const dataPath = join(ml2.evidence, 'data.json')
      const before = readText(dataPath)
      const sp = governancePaths(root2, 'main').state
      mkdirSync(dirname(sp), { recursive: true })
      writeFileSync(sp, '{坏掉的 json', 'utf8')
      const r = tickGovernance({ root: root2, sea: 'main', now: NOW })
      assert.equal(r.ok, false)
      assert.match(r.error, /治理状态损坏/)
      assert.equal(readText(dataPath), before, '坏状态时还改了 data')
    } finally { rmSync(root2, { recursive: true, force: true }) }
  } finally { rmSync(root, { recursive: true, force: true }) }
})

// ---------- 旧 decay-tick.json 迁移 ----------
function seedFakeOld(base, legacyAt) {
  const oldRoot = join(base, 'old-shitai')
  mkdirSync(oldRoot, { recursive: true })
  const oldDataDir = join(oldRoot, 'consciousness-seas', 'main')
  mkdirSync(oldDataDir, { recursive: true })
  writeFileSync(join(oldDataDir, 'data.json'), JSON.stringify({ points: [{ id: 1, strength: 30 }] }, null, 2), 'utf8')
  const legacyBackup = 'C:\\old\\consciousness-seas\\main\\data.json.decay_2026-12-28T00-30-31-502Z.bak'
  writeFileSync(join(oldRoot, 'decay-tick.json'), JSON.stringify({ at: legacyAt, decayed: 1088, backup: legacyBackup }), 'utf8')
  return { oldRoot, oldState: join(oldRoot, 'decay-tick.json'), oldData: join(oldDataDir, 'data.json'), legacyBackup }
}

test('迁移旧 decay-tick.json：只读旧根、带时间戳进新根、24h 内不重复衰减；旧根 sha 不变', () => {
  const base = mkdtempSync(join(tmpdir(), 'fusion-governance-legacy-'))
  const root = join(base, 'newroot')
  try {
    const legacyAt = NOW - 2 * HOUR // 旧 tick 是 2 小时前跑的（24h 内）
    const old = seedFakeOld(base, legacyAt)
    const oldSnap = snapshotDir(old.oldRoot)
    const { ml } = seedRoot(root)
    const dataPath = join(ml.evidence, 'data.json')
    const beforeText = readText(dataPath)

    // 1) 找到旧状态
    const found = findLegacyDecayState({ legacyRoot: old.oldRoot })
    assert.ok(found, '没找到旧 decay-tick.json')
    assert.equal(found.file, old.oldState)
    assert.equal(found.at, legacyAt)

    // 2) 直接迁移：新根得到旧时间戳；再迁一次不覆盖
    const mig = migrateLegacyDecayState({ root, sea: 'main', legacyRoot: old.oldRoot, now: NOW })
    assert.equal(mig.ok, true, '迁移失败：' + (mig.error || ''))
    assert.equal(mig.migrated, true)
    const st = readJson(governancePaths(root, 'main').state)
    assert.equal(st.at, legacyAt)
    assert.equal(st.atIso, iso(legacyAt))
    assert.equal(st.decayed, 1088)
    assert.equal(st.backup, old.legacyBackup)
    assert.equal(st.source, 'legacy-migrated')
    assert.equal(st.migratedFrom, old.oldState)
    assert.equal(readJson(governancePaths(root, 'main').mirror).at, legacyAt, '迁移没写 main 镜像')
    const mig2 = migrateLegacyDecayState({ root, sea: 'main', legacyRoot: old.oldRoot, now: NOW + 1000 })
    assert.equal(mig2.ok, true)
    assert.equal(mig2.migrated, false)
    assert.equal(mig2.reason, 'new-state-exists')
    assert.equal(readJson(governancePaths(root, 'main').state).at, legacyAt)

    // 3) 迁移后立刻 tick（同一天）：幂等跳过，data 不动，不新建备份
    const r1 = tickGovernance({ root, sea: 'main', now: NOW, legacyRoot: old.oldRoot, rnd: rndSeq([0, 0, 0]) })
    assert.equal(r1.ok, true)
    assert.equal(r1.ran, false)
    assert.equal(r1.idempotent, true)
    assert.equal(r1.reason, 'within-24h')
    assert.equal(r1.decayed, 0)
    assert.equal(r1.legacyMigrated.migrated, false, '已有新状态，不该重复迁')
    assert.equal(readText(dataPath), beforeText, '同日双衰减：data 被改了')
    assert.equal(backupFiles(ml.evidence).length, 0, '同日双衰减：多了备份')
    assert.deepEqual(snapshotDir(old.oldRoot), oldSnap, '旧根被改了（sha 变了）')

    // 4) 旧状态已超 24h：迁移后补跑一次（旧 tick 时间是 legacyAt，24h 后到点）
    const r2 = tickGovernance({ root, sea: 'main', now: legacyAt + DAY + 1000, legacyRoot: old.oldRoot, rnd: rndSeq([0.99, 0.99, 0.99]) })
    assert.equal(r2.ok, true)
    assert.equal(r2.ran, true, '旧状态超 24h 应补跑')
    assert.equal(r2.decayed, 3)
    assert.equal(readJson(governancePaths(root, 'main').state).at, legacyAt + DAY + 1000)
    assert.equal(backupFiles(ml.evidence).length, 1)
    assert.equal(r2.legacyMigrated.migrated, false)
    assert.deepEqual(snapshotDir(old.oldRoot), oldSnap, '补跑后旧根 sha 变了')

    // 5) 旧 tick 只覆盖 main：xiaoming 即使传 legacyRoot 也照常跑，不被旧时间戳卡住
    const rx = tickGovernance({ root, sea: 'xiaoming', now: NOW, legacyRoot: old.oldRoot, rnd: rndSeq([0.99, 0.99, 0.99]) })
    assert.equal(rx.ok, true)
    assert.equal(rx.ran, true, 'legacyRoot 不该作用到非 main 海')
    assert.equal(rx.legacyMigrated, null)
    assert.deepEqual(snapshotDir(old.oldRoot), oldSnap, '跑 xiaoming 动了旧根')

    // 6) dry-run + 旧状态：不落盘、但按迁移后的时间戳判幂等
    const root2 = join(base, 'newroot2')
    seedRoot(root2)
    const before2 = readText(join(layoutFor(root2, 'main').evidence, 'data.json'))
    const d = tickGovernance({ root: root2, sea: 'main', now: NOW, dryRun: true, legacyRoot: old.oldRoot })
    assert.equal(d.ok, true)
    assert.equal(d.dryRun, true)
    assert.equal(d.idempotent, true, 'dry-run 没按迁移后的旧时间戳判幂等')
    assert.equal(d.ran, false)
    assert.equal(d.legacyMigrated.wouldMigrate, true)
    assert.equal(existsSync(governancePaths(root2, 'main').state), false, 'dry-run 写了迁移 state')
    assert.equal(existsSync(governancePaths(root2, 'main').mirror), false)
    assert.equal(readText(join(layoutFor(root2, 'main').evidence, 'data.json')), before2)
    assert.deepEqual(snapshotDir(old.oldRoot), oldSnap)
  } finally { rmSync(base, { recursive: true, force: true }) }
})

test('旧状态找不到时：显式 legacy 不给首跑确认就拒绝衰减；allowNoLegacy 才首跑；旧根不被写', () => {
  const base = mkdtempSync(join(tmpdir(), 'fusion-governance-legacy-miss-'))
  const root = join(base, 'newroot')
  const emptyOld = join(base, 'empty-old')
  try {
    mkdirSync(emptyOld, { recursive: true })
    const oldSnap = snapshotDir(emptyOld)
    const { ml } = seedRoot(root)
    const dataPath = join(ml.evidence, 'data.json')
    const before = readText(dataPath)

    const r = tickGovernance({ root, sea: 'main', now: NOW, legacyRoot: emptyOld })
    assert.equal(r.ok, false, '旧状态找不到却直接衰减了')
    assert.match(r.error, /找不到旧 decay-tick\.json/)
    assert.equal(readText(dataPath), before)
    assert.equal(existsSync(governancePaths(root, 'main').state), false)
    assert.deepEqual(snapshotDir(emptyOld), oldSnap, '找不到旧状态时写了旧根')

    const r2 = tickGovernance({ root, sea: 'main', now: NOW, legacyRoot: emptyOld, allowNoLegacy: true, rnd: () => 0.99 })
    assert.equal(r2.ok, true, 'allowNoLegacy 首跑失败：' + (r2.error || ''))
    assert.equal(r2.ran, true)
    assert.equal(readJson(governancePaths(root, 'main').state).at, NOW)
    assert.deepEqual(snapshotDir(emptyOld), oldSnap)
  } finally { rmSync(base, { recursive: true, force: true }) }
})

// ---------- runner ----------
function runRunner(args, envExtra = {}) {
  const env = { ...process.env, ...envExtra }
  delete env.CONSCIOUSNESS_HOME
  return spawnSync(process.execPath, [SCRIPT, ...args], { env, encoding: 'utf8', timeout: 60000, windowsHide: true })
}

test('runner：--root --once [--sea] 按海跑；重复跑幂等；--dry-run 不写；--legacy-root 迁移；缺 --root 退出 2', { timeout: 120000 }, () => {
  const base = mkdtempSync(join(tmpdir(), 'fusion-governance-runner-'))
  const root = join(base, 'newroot')
  const home = join(base, 'home')
  try {
    mkdirSync(home, { recursive: true })
    const { ml } = seedRoot(root)
    const dataPath = join(ml.evidence, 'data.json')
    const env = { USERPROFILE: home, HOME: home }

    // --sea main --once
    let r = runRunner(['--root', root, '--once', '--sea', 'main', '--now', iso(NOW)], env)
    assert.equal(r.status, 0, 'runner 失败：' + String(r.stderr || r.stdout || '').slice(-1500))
    let out = JSON.parse(String(r.stdout || ''))
    assert.equal(out.ok, true)
    assert.equal(out.root, resolve(root))
    assert.equal(out.seas.length, 1)
    assert.equal(out.seas[0].sea, 'main')
    assert.equal(out.seas[0].ran, true)
    assert.equal(out.seas[0].decayed, 3)
    assert.equal(readJson(governancePaths(root, 'main').state).at, NOW)
    assert.equal(backupFiles(ml.evidence).length, 1)
    assert.equal(existsSync(governancePaths(root, 'xiaoming').state), false, '--sea main 动了 xiaoming')

    // 再跑一次（同一天）：幂等
    r = runRunner(['--root', root, '--once', '--sea', 'main', '--now', iso(NOW + HOUR)], env)
    assert.equal(r.status, 0)
    out = JSON.parse(String(r.stdout || ''))
    assert.equal(out.seas[0].idempotent, true)
    assert.equal(out.seas[0].ran, false)
    assert.equal(backupFiles(ml.evidence).length, 1)

    // 不带 --sea：main + xiaoming 都跑
    r = runRunner(['--root', root, '--once', '--now', iso(NOW)], env)
    assert.equal(r.status, 0, 'runner 全海失败：' + String(r.stderr || r.stdout || '').slice(-1200))
    out = JSON.parse(String(r.stdout || ''))
    assert.deepEqual(out.seas.map((x) => x.sea), ['main', 'xiaoming'])
    assert.equal(out.seas[0].idempotent, true, 'main 不该重跑')
    assert.equal(out.seas[1].ran, true, 'xiaoming 该跑')
    assert.equal(readJson(governancePaths(root, 'xiaoming').state).at, NOW)

    // --dry-run：新根不落盘
    const rootDry = join(base, 'newroot-dry')
    const { ml: mlDry } = seedRoot(rootDry)
    const dryBefore = readText(join(mlDry.evidence, 'data.json'))
    r = runRunner(['--root', rootDry, '--once', '--sea', 'main', '--dry-run', '--now', iso(NOW)], env)
    assert.equal(r.status, 0, 'dry-run runner 失败：' + String(r.stderr || r.stdout || '').slice(-1200))
    out = JSON.parse(String(r.stdout || ''))
    assert.equal(out.seas[0].dryRun, true)
    assert.equal(out.seas[0].wouldRun, true)
    assert.equal(existsSync(governancePaths(rootDry, 'main').state), false)
    assert.equal(backupFiles(mlDry.evidence).length, 0)
    assert.equal(readText(join(mlDry.evidence, 'data.json')), dryBefore)

    // --legacy-root：迁旧时间戳后，同日幂等
    const rootLeg = join(base, 'newroot-legacy')
    const legacyAt = NOW - 2 * HOUR
    const old = seedFakeOld(base, legacyAt)
    const oldSnap = snapshotDir(old.oldRoot)
    seedRoot(rootLeg)
    r = runRunner(['--root', rootLeg, '--once', '--sea', 'main', '--legacy-root', old.oldRoot, '--now', iso(NOW)], env)
    assert.equal(r.status, 0, 'legacy runner 失败：' + String(r.stderr || r.stdout || '').slice(-1500))
    out = JSON.parse(String(r.stdout || ''))
    assert.equal(out.seas[0].idempotent, true)
    assert.equal(out.seas[0].legacyMigrated.migrated, true)
    assert.equal(readJson(governancePaths(rootLeg, 'main').state).at, legacyAt)
    assert.equal(backupFiles(layoutFor(rootLeg, 'main').evidence).length, 0)
    assert.deepEqual(snapshotDir(old.oldRoot), oldSnap, 'runner 迁移动了旧根')

    // 缺 --root：退出 2，绝不默认写 live
    r = runRunner(['--once'], env)
    assert.equal(r.status, 2)
    assert.match(String(r.stderr || ''), /缺 --root/)
    assert.equal(existsSync(join(home, '.dsh', 'consciousness')), false, '缺 --root 时写了默认根')
  } finally { rmSync(base, { recursive: true, force: true }) }
})
