#!/usr/bin/env node
/**
 * T-P2-05 · 成功信号拆分与记忆数学（A1/A4 / 认知 M1–M5）
 * =====================================================
 * 验：
 *   1) 五信号 exposure/hit/used/confirmed/lapse 可分别统计（卡字段 + 日志回补 + 事件行）
 *   2) review=true 只记 hit（访问热度），不再当“记住”：不动 strength/difficulty/recallCount/arousal
 *   3) confirmed 才涨稳定度/recallCount；lapse 走失败分支（lapseStability / 难度+0.15；默认 shadow，on 才改 strength）
 *   4) recallCount 不混 refresh：tick 的 refresh 只写 refreshCount；旧混合值拆到 legacyRecallCount；幂等
 *   5) 纠正路径：factKey 接替旧卡记 lapse(reason=corrected)；merge 不再涨 recallCount
 *   6) 四时钟分开（复核 SLA 内部 / 承诺 due / 旧卡自然重遇 / 身份更新）；每会话 ≤1、同卡冷却 7 天
 *   7) 评估一律 review:false（evalSearchArgs；抽问脚本已改）
 *   8) 守恒：失败分支（C2_SIGNAL_LAPSE=on）的强度下降是合法下降，不被单卡残差当 P0
 * 只碰临时 HOME/沙箱根；不碰 live。跑法：node --test tests/t2-05-signals.mjs
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ensureLayout, layoutFor } from '../lib/fusion-root.js'
import {
  SIGNALS, CLOCK_COOLDOWN_MS, DAY, EVAL_REVIEW, emptySignalCounts, countersOf, legacyRecallOf,
  splitLegacyRecall, splitLegacyCounters, recordCardSignal, recordSignal, appendSignalEvent, readSignalEvents,
  signalStats, exposureFromPickLog, readInjectionPickRows, logDerivedSignals, importEventsFromLogs,
  reviewSlaClock, promiseDueClock, oldCardReencounterClock, identityUpdateClock,
  canSurfaceClock, markClockSurfaced, roundClocks, evalSearchArgs, signalsReport,
  TICK_EXPECTED_DAILY_FACTOR,
} from '../lib/signals.js'
import { reinforcePoint, lapsePoint } from '../lib/reinforce.js'
import { applyDecayTick, tickGovernance } from '../lib/fusion-governance.js'
import { expectedStrengthFloor, runPostTurnAudit } from '../lib/fusion-runtime.js'
import { mergeInto } from '../lib/writer-js.js'

const NOW = new Date(2026, 11, 31, 12, 0, 0, 0).getTime()
const iso = (ms) => new Date(ms).toISOString()
const mk = (id, extra = {}) => ({
  id, title: '卡' + id, text: '正文' + id, kind: 'fact', imp: 0.7, arousal: 5, polarity: 0,
  born: NOW - 30 * DAY, lastSeen: NOW - 20 * DAY, strength: 30, recallCount: 0,
  evidenceRef: null, category: ['事件'], entities: [], ...extra,
})
function tempDir(tag = 't205') { return mkdtempSync(join(tmpdir(), 'c2-' + tag + '-')) }

/* ---------- 1. 计数与旧 recallCount 拆分 ---------- */
test('五信号字段 + 旧 recallCount 拆分（legacyRecallCount；幂等；C2_SIGNAL_SPLIT 可关）', () => {
  const p = mk(1, { recallCount: 3537 })
  assert.equal(legacyRecallOf(p), 3537)
  assert.deepEqual(Object.keys(countersOf(p)).sort(), ['confirmed', 'exposure', 'hit', 'lapse', 'legacyRecallCount', 'recallCount', 'schema', 'used'].sort())
  const r = splitLegacyRecall(p, { now: NOW })
  assert.deepEqual(r, { id: 1, legacy: 3537, recallAfter: 0 })
  assert.equal(p.recallCount, 0, '拆后 recallCount 只留 confirmed')
  assert.equal(p.legacyRecallCount, 3537)
  assert.equal(p.hitCount, 0, '旧混合值不猜成 hit')
  assert.equal(p.signalSchema, 2)
  assert.equal(splitLegacyRecall(p, { now: NOW }), null, '重复拆应 null')
  assert.equal(legacyRecallOf(p), 3537)

  // 批量干跑不改卡
  const pts = [mk(1, { recallCount: 100 }), mk(2, { recallCount: 0 }), mk(3, { recallCount: 50, recallCountNote: 'x' })]
  const dry = splitLegacyCounters(pts, { now: NOW, dryRun: true })
  assert.equal(dry.wouldSplit ?? dry.cards - dry.already, 3)
  assert.equal(pts[0].recallCount, 100, '干跑改了卡')
  assert.equal(dry.legacyGt40, 2)
  assert.equal(dry.legacyMax, 100)

  // 关闭迁移：保留旧值（回退口径）
  const oldEnv = process.env.C2_SIGNAL_SPLIT
  process.env.C2_SIGNAL_SPLIT = '0'
  try {
    const q = mk(4, { recallCount: 77 })
    assert.equal(splitLegacyRecall(q, { now: NOW }), null)
    assert.equal(q.recallCount, 77)
    const st = applyDecayTick([q], { rnd: () => 0.99, now: NOW })[0]
    assert.equal(st.recallCount, 77, 'C2_SIGNAL_SPLIT=0 时 tick 不该清零旧 recallCount')
    assert.equal(st.refreshCount, 0)
  } finally {
    if (oldEnv === undefined) delete process.env.C2_SIGNAL_SPLIT; else process.env.C2_SIGNAL_SPLIT = oldEnv
  }
})

/* ---------- 2. review=true 不再当“记住”；confirmed/lapse 分支 ---------- */
test('hit 只记访问热度（不动 strength/difficulty/recallCount/arousal）；confirmed 才涨；lapse 走失败分支', () => {
  const p = mk(1, { recallCount: 12, strength: 30, difficulty: 0.5, arousal: 6, lastSeen: NOW - 20 * DAY })
  const s0 = p.strength
  // 默认 = hit（lib/tools.js 两处 search 写回不传 opts → 走这里）
  reinforcePoint(p, { now: NOW })
  reinforcePoint(p, { now: NOW + 1000 })
  assert.equal(p.hitCount, 2, 'hit 应记 2 次')
  assert.equal(p.recallCount, 0, 'hit 不该涨 recallCount')
  assert.equal(p.legacyRecallCount, 12, '旧值迁到 legacy')
  assert.equal(p.strength, s0, 'hit 不该涨 strength')
  assert.equal(p.difficulty, 0.5, 'hit 不该动难度')
  assert.equal(p.arousal, 6, 'hit 不该给 arousal +0.1')
  assert.equal(p.lastHitAt, NOW + 1000)
  assert.equal(p.lastSeen, NOW + 1000, 'hit 仍推可及性 lastSeen')

  // confirmed：用户确认 → 涨稳定度、难度下降、recallCount +1
  const p2 = mk(2, { strength: 30, difficulty: 0.5, lastSeen: NOW - 20 * DAY })
  reinforcePoint(p2, { signal: 'confirmed', now: NOW })
  assert.equal(p2.confirmedCount, 1)
  assert.equal(p2.recallCount, 1, 'confirmed 才进 recallCount')
  assert.ok(p2.strength > 30, 'confirmed 应涨 strength：' + p2.strength)
  assert.ok(p2.difficulty < 0.5, 'confirmed 难度应下降')
  assert.equal(p2.lastConfirmedAt, NOW)

  // lapse shadow（默认）：记录 + 预览，不改 strength
  const p3 = mk(3, { strength: 30, difficulty: 0.5 })
  lapsePoint(p3, { now: NOW, reason: 'doubt', apply: false })
  assert.equal(p3.lapseCount, 1)
  assert.equal(p3.lapseReason, 'doubt')
  assert.equal(p3.strength, 30, 'shadow 不该改 strength')
  assert.equal(p3.lapsePreview.strengthTo, 12, 'lapseStability(30)=12 预览')
  assert.equal(p3.lapsePreview.difficultyTo, 0.65, '失败难度 +0.15')
  assert.equal(p3.lapseAppliedAt, undefined)

  // lapse on：真改 strength / difficulty
  const p4 = mk(4, { strength: 30, difficulty: 0.5 })
  lapsePoint(p4, { now: NOW, reason: 'wrong', apply: true })
  assert.equal(p4.lapseCount, 1)
  assert.equal(p4.strength, 12, 'lapseStability(30)=12')
  assert.equal(p4.difficulty, 0.65)
  assert.equal(p4.lapseAppliedAt, NOW)
  assert.equal(p4.lapsePreview.mode, 'on')
})

/* ---------- 3. 五信号分别统计 + 事件行 + 日志回补 ---------- */
test('五信号分别统计：exposure/hit/used/confirmed/lapse 各算各的；日志回补幂等；评估检索不算曝光', () => {
  const root = tempDir('root'); const home = tempDir('home')
  try {
    ensureLayout(root)
    const pts = [mk(1, { recallCount: 5 }), mk(2), mk(3), mk(4)]
    // 卡上直接记录五种信号（各自独立）
    recordSignal(pts[0], 'hit', { at: NOW - 5000, sea: 'main', root })
    recordSignal(pts[0], 'used', { at: NOW - 4000, sea: 'main', root })
    recordSignal(pts[1], 'confirmed', { at: NOW - 3000, sea: 'main', root })
    lapsePoint(pts[2], { at: NOW - 2000, apply: false })
    pts[2].lapseCount = 1
    const events = readSignalEvents(root, 'main')
    assert.ok(events.length >= 3, '应落事件行')
    assert.ok(events.every((e) => !('text' in e) && !('title' in e)), '事件行不存正文')
    assert.equal(events.filter((e) => e.sig === 'hit').length, 1)
    assert.equal(events.filter((e) => e.sig === 'used').length, 1)
    assert.equal(events.filter((e) => e.sig === 'confirmed').length, 1)

    // 日志回补：pick-log 注入行（core/rel/recent/pair）；tool 行不算曝光；audit 里 source-bar/memory-confirm/memory-doubt
    const dsh = join(home, '.dsh'); mkdirSync(dsh, { recursive: true })
    writeFileSync(join(dsh, 'consciousness-pick-log.jsonl'), [
      { at: NOW - 1000, sea: 'main', core: [1, 2], rel: [3], recent: [], pair: [], src: '' },
      { at: NOW - 900, sea: 'main', core: [1], rel: [], recent: [4], pair: [], src: '' },
      { at: NOW - 800, sea: 'main', core: [], rel: [1], src: 'tool' }, // 评估/检索行：不算曝光
      { at: NOW - 700, sea: 'other', core: [9], rel: [], src: '' },    // 别的海：不算
    ].map((x) => JSON.stringify(x)).join('\n') + '\n', 'utf8')
    writeFileSync(join(dsh, 'consciousness-audit.log'), [
      { t: NOW - 600, k: 'source-bar', sea: 'main', mode: 'on', used: 2, ids: [2, 3] },
      { t: NOW - 500, k: 'memory-confirm', sea: 'main', id: 2 },
      { t: NOW - 400, k: 'memory-confirm-sentence', sea: 'main', id: 2 },
      { t: NOW - 300, k: 'memory-doubt', sea: 'main', id: 3 },
      { t: NOW - 200, k: 'memory-doubt', sea: 'other', id: 4 }, // 别的海
      { t: NOW - 100, k: 'inject', sea: 'main' },
    ].map((x) => JSON.stringify(x)).join('\n') + '\n', 'utf8')

    const logs = logDerivedSignals({ root, sea: 'main', home })
    assert.deepEqual(logs.exposure.byId, { 1: 2, 2: 1, 3: 1, 4: 1 })
    assert.deepEqual(logs.used.byId, { 2: 1, 3: 1 })
    assert.deepEqual(logs.confirmed.byId, { 2: 2 })
    assert.deepEqual(logs.lapse.byId, { 3: 1 })

    // 回补到卡（先 clear 已有计数，单独验回补）
    const fresh = [mk(1), mk(2), mk(3), mk(4)]
    const imp1 = importEventsFromLogs({ root, sea: 'main', home, points: fresh, now: NOW })
    assert.equal(imp1.dryRun, false)
    assert.equal(imp1.applied.exposure, 5, '2+1+1+1')
    assert.equal(imp1.applied.used, 2)
    assert.equal(imp1.applied.confirmed, 2)
    assert.equal(imp1.applied.lapse, 1)
    assert.equal(fresh[1].confirmedCount, 2)
    assert.equal(fresh[1].recallCount, 2, '回补 confirmed 同步 recallCount')
    assert.equal(fresh[2].lapseCount, 1)
    assert.equal(fresh[3].exposureCount, 1)
    // 幂等：第二次不回补
    const imp2 = importEventsFromLogs({ root, sea: 'main', home, points: fresh, now: NOW + 1000 })
    assert.equal(imp2.applied.exposure, 0)
    assert.equal(imp2.applied.used, 0)
    assert.equal(imp2.applied.confirmed, 0)
    assert.equal(imp2.applied.lapse, 0)
    // 干跑不改卡
    const fresh2 = [mk(1), mk(2), mk(3), mk(4)]
    const dry = importEventsFromLogs({ root: tempDir('root2'), sea: 'main', home, points: fresh2, now: NOW, dryRun: true })
    assert.equal(dry.planned.exposure, 5)
    assert.equal(fresh2[0].exposureCount || 0, 0)

    // 汇总统计：卡字段 + 事件日志
    const stats = signalStats({ points: pts, root, sea: 'main' })
    assert.equal(stats.totals.exposure, 0)
    assert.ok(stats.totals.hit >= 1 && stats.totals.used >= 1 && stats.totals.confirmed >= 1 && stats.totals.lapse >= 1)
  } finally { rmSync(root, { recursive: true, force: true }); rmSync(home, { recursive: true, force: true }) }
})

/* ---------- 4. tick：refresh 不进 recallCount；期望因子不变；旧拆分 ---------- */
test('tick：默认纯衰减（0.97/日）；refresh 只写 refreshCount / lastRefreshAt、不混 recallCount；current 可回退旧口径', () => {
  assert.equal(+TICK_EXPECTED_DAILY_FACTOR.toFixed(5), 0.97)
  const before = [
    { id: 1, strength: 30, arousal: 5, recallCount: 0 },
    { id: 2, strength: 30, arousal: 5, recallCount: 3537 },
  ]
  const after = applyDecayTick(before, { rnd: () => 0, now: NOW }) // 全中 refresh（接入访问热度，不抬 strength）
  assert.equal(before[1].recallCount, 3537, '原对象不该被改')
  assert.equal(after[0].refreshCount, 1)
  assert.equal(after[0].recallCount, 0)
  assert.equal(after[0].lastRefreshAt, NOW)
  assert.equal(after[1].refreshCount, 1, 'refresh 命中只 +refreshCount')
  assert.equal(after[1].recallCount, 0, 'refresh 不该进 recallCount')
  assert.equal(after[1].legacyRecallCount, 3537, '旧混合值原样保留')
  assert.equal(after[1].signalSchema, 2)
  assert.ok(Math.abs(after[0].strength - 30 * 0.97) < 1e-9, '默认 pure：strength 只 *0.97')
  // 回退口径：current 恢复旧 strength 数学（期望 1.01656/日），但 refresh 仍不混 recallCount
  const cur = applyDecayTick(before, { rnd: () => 0, now: NOW, mode: 'current' })
  assert.ok(Math.abs(cur[0].strength - 30 * 0.97 * 1.6) < 1e-9, 'current：refresh *1.6')
  assert.equal(cur[1].recallCount, 0, 'current 也不混 recallCount')
  assert.equal(cur[1].refreshCount, 1)

  // 走一遍 tickGovernance：dry-run 不写；真跑分批幂等
  const root = tempDir('tick')
  try {
    ensureLayout(root)
    const lp = layoutFor(root, 'main')
    writeFileSync(join(lp.evidence, 'data.json'), JSON.stringify({ version: 3, points: [{ id: 1, strength: 30, arousal: 5, recallCount: 42, title: 't', text: 'x', kind: 'fact' }], edges: [] }), 'utf8')
    const dry = tickGovernance({ root, sea: 'main', now: NOW, rnd: () => 0, dryRun: true })
    assert.equal(dry.ok, true, dry.error)
    assert.equal(JSON.parse(readFileSync(join(lp.evidence, 'data.json'), 'utf8')).points[0].recallCount, 42, 'dry-run 改盘了')
    const r1 = tickGovernance({ root, sea: 'main', now: NOW, rnd: () => 0 })
    assert.equal(r1.ok, true, r1.error)
    const d1 = JSON.parse(readFileSync(join(lp.evidence, 'data.json'), 'utf8')).points[0]
    assert.equal(d1.refreshCount, 1)
    assert.equal(d1.recallCount, 0)
    assert.equal(d1.legacyRecallCount, 42)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

/* ---------- 5. 纠正路径 / merge ---------- */
test('纠正路径：factKey 接替旧卡记 lapse(corrected)；merge 不再当“被想起”', () => {
  // mergeInto 不再涨 recallCount
  const oldP = mk(1, { recallCount: 10, imp: 0.5 })
  const merged = mergeInto(oldP, mk(2, { imp: 0.9 }), NOW)
  assert.equal(merged.recallCount, 10, 'merge 不该涨 recallCount')
  assert.equal(merged.mergeCount, 1)
  assert.equal(merged.lastMergedAt, NOW)
  assert.equal(oldP.recallCount, 10, '不该改原对象')

  // 旧卡被 factKey 接替 → write-js 记 lapse(corrected)；这里用纯函数 + 计数验证口径
  const old = mk(9, { factKey: 'f1', recallCount: 3 })
  recordCardSignal(old, 'lapse', { at: NOW, reason: 'corrected' })
  const c = countersOf(old)
  assert.equal(c.lapse, 1)
  assert.equal(old.lapseReason, 'corrected')
  assert.equal(c.recallCount, 0, '纠正不是被想起')
})

/* ---------- 6. 四时钟 + 闸 ---------- */
test('四时钟分开：复核 SLA / 承诺 due / 旧卡自然重遇 / 身份更新；每会话 ≤1、同卡冷却 7 天', () => {
  const needFix = mk(11, { needsReview: { at: NOW - 10 * DAY, fromId: 1, reason: 'doubt' }, title: '待复核卡', text: '待复核正文' })
  const conflict = mk(12, { conflictWith: [13], born: NOW - 9 * DAY, title: '冲突卡', text: '冲突正文' })
  const promise = {
    id: 21, kind: 'promise', title: '他答应 · 明天交稿', text: '明天交稿', promiseWhat: '明天交稿', promiseWho: 'he',
    promiseStatus: 'open', promiseDue: NOW + 2 * 3600 * 1000, born: NOW - 3 * DAY, imp: 0.8, lastSeen: NOW - 20 * DAY,
  }
  const oldCard = mk(31, {
    title: '海边捡贝壳', text: '那天在海边捡了一兜贝壳，还捡到一只小螃蟹。', imp: 0.85,
    born: NOW - 40 * DAY, lastSeen: NOW - 20 * DAY, evidenceRef: { file: '2026-12-01.jsonl', line: 3, quote: '海边捡贝壳' },
  })
  const sensitiveOld = mk(32, { title: '医院复查', text: '他去医院复查了', imp: 0.9, born: NOW - 40 * DAY, lastSeen: NOW - 20 * DAY })
  const recentSeen = mk(33, { title: '海边吃烧烤', text: '在海边吃烧烤', imp: 0.9, born: NOW - 40 * DAY, lastSeen: NOW - 2 * DAY })
  const idCard = mk(41, { kind: 'self', title: '我是大肥鱼', text: '我是大肥鱼，不是助手。', imp: 0.9, selfAt: NOW - 2 * DAY, born: NOW - 100 * DAY, lastSeen: NOW - 50 * DAY })
  // 旧卡重遇测试卡：给一个有原话、非敏感、30 天没见的普通卡
  const oldCard2 = mk(34, { title: '海边露营', text: '海边露营那晚风很大，帐篷差点吹跑。', imp: 0.8, born: NOW - 40 * DAY, lastSeen: NOW - 20 * DAY, evidenceRef: { file: '2026-12-01.jsonl', line: 4, quote: '海边露营' } })
  const pts = [needFix, conflict, promise, oldCard, sensitiveOld, recentSeen, oldCard2, idCard]

  const sla = reviewSlaClock({ points: pts, now: NOW })
  assert.ok(sla.items.some((x) => x.id === 11 && x.state === 'overdue'), '待复核 10 天应 overdue')
  assert.ok(sla.items.some((x) => x.id === 12 && x.state === 'overdue'), '冲突 9 天应 overdue')
  assert.equal(sla.surface, 'internal')
  assert.ok(sla.items.every((x) => x.userFacing === false))

  const pd = promiseDueClock({ points: pts, query: '今天天气', now: NOW })
  assert.ok(pd.items.some((x) => x.id === 21 && x.kinds.includes('due')), '承诺快到期应触发')
  assert.ok(!pd.items.some((x) => x.id === 31), '普通旧卡不进承诺钟')

  const oc = oldCardReencounterClock({ points: pts, now: NOW, query: '海边那次' })
  const ocIds = oc.items.map((x) => x.id)
  assert.ok(ocIds.includes(31) || ocIds.includes(34), '海边旧卡应成为重遇候选：' + ocIds)
  assert.ok(!ocIds.includes(32), '敏感卡不该主动冒')
  assert.ok(!ocIds.includes(33), '2 天前见过的卡不该重遇')
  assert.ok(!ocIds.includes(21), '承诺卡不该混进旧卡钟')
  assert.ok(!ocIds.includes(41), '身份卡不该混进旧卡钟')
  assert.ok(!ocIds.includes(11), '待复核卡不该混进旧卡钟')

  // 身份更新钟：selfAt 近期 → 候选；写一条 identity ledger 也进
  const root = tempDir('clocks')
  try {
    ensureLayout(root)
    mkdirSync(join(root, 'ledger'), { recursive: true })
    writeFileSync(join(root, 'ledger', 'conservation.jsonl'), JSON.stringify({ at: iso(NOW - DAY), kind: 'id', verdict: 'equiv', code: 'identity-proposal-approved', metrics: {} }) + '\n', 'utf8')
    const ic = identityUpdateClock({ points: pts, root, sea: 'main', now: NOW })
    assert.ok(ic.items.some((x) => x.id === 41 && x.reason === 'id-changed'), '自述更新应进身份钟')
    assert.ok(ic.items.some((x) => x.reason === 'identity-proposal-approved'), '身份账本行应进身份钟')
    assert.ok(ic.items.every((x) => x.surface === 'ask-user'))

    // 闸：每会话 ≤1；同卡 7 天冷却；reviewSla 永不用户侧
    const st = { v: 1, clocks: {} }
    assert.equal(canSurfaceClock('reviewSla', { state: st, sessionId: 's1', cardId: 11, now: NOW }).reason, 'internal-only')
    assert.equal(canSurfaceClock('oldCardReencounter', { state: st, sessionId: 's1', cardId: 31, now: NOW }).allow, true)
    markClockSurfaced('oldCardReencounter', { state: st, sessionId: 's1', cardId: 31, now: NOW, save: false })
    assert.equal(canSurfaceClock('oldCardReencounter', { state: st, sessionId: 's1', cardId: 34, now: NOW }).reason, 'per-session-limit')
    assert.equal(canSurfaceClock('oldCardReencounter', { state: st, sessionId: 's2', cardId: 31, now: NOW + 2 * DAY }).reason, 'card-cooldown')
    assert.equal(canSurfaceClock('oldCardReencounter', { state: st, sessionId: 's2', cardId: 31, now: NOW + 8 * DAY }).allow, true, '8 天后冷却过了')
    assert.equal(canSurfaceClock('promiseDue', { state: st, sessionId: 's1', cardId: 21, now: NOW, exemptCardCooldown: true }).reason, 'overall-session-limit', '四钟合计每会话 ≤1')

    // roundClocks：四钟各归各；用户侧最多 1；reviewSla 不进 surfaces
    const rc = roundClocks({ points: pts, root, sea: 'main', now: NOW, query: '海边那次', sessionId: 'sess-round', save: false })
    assert.equal(rc.reviewSla.surface, 'internal')
    assert.equal(rc.surfaces.length, 1, '用户侧每会话应 ≤1，实际 ' + rc.surfaces.length)
    assert.notEqual(rc.surfaces[0].clock, 'reviewSla', '复核 SLA 不能进用户侧')
    assert.ok(rc.counts.oldCardReencounter >= 1)
    assert.ok(rc.counts.identityUpdate >= 1)
    assert.ok(rc.promiseDue.items.length >= 1)
    // 不落盘（save:false）
    assert.equal(existsSync(join(root, 'seas', 'main', 'clock-state.json')), false, 'save:false 不该写 state')
    // 有 save:true 才落
    const rc2 = roundClocks({ points: pts, root, sea: 'main', now: NOW, query: '海边那次', sessionId: 'sess-save', save: true })
    assert.equal(rc2.surfaces.length, 1)
    assert.equal(existsSync(join(root, 'seas', 'main', 'clock-state.json')), true)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

/* ---------- 7. 评估 review:false 口径 ---------- */
test('评估口径：evalSearchArgs 强制 review:false；抽问脚本已改；工具默认待接', () => {
  assert.equal(EVAL_REVIEW, false)
  assert.deepEqual(evalSearchArgs({ query: 'x', limit: 10, review: true }), { query: 'x', limit: 10, review: false })
  assert.equal(evalSearchArgs({ query: 'x' }).review, false)
  const bf = readFileSync(new URL('../scripts/backfill-accept.mjs', import.meta.url), 'utf8')
  assert.match(bf, /searchTool\.execute\(\{[^}]*review:\s*false/)
  // 本测试文件里的回放/探针也只用 review:false
  const sig = readFileSync(new URL('../lib/signals.js', import.meta.url), 'utf8')
  assert.match(sig, /export const EVAL_REVIEW = false/)
  // 剩余工具默认（lib/tools.js 参数默认 true）不在本轮修改范围：明确记在报告里
  const audit = signalsReport({ points: [mk(1)], root: tempDir('rep'), sea: 'main', includeLogs: false, includeClocks: false })
  assert.equal(audit.math.reviewHitTouchesStrength, false)
  assert.equal(audit.math.refreshTouchesRecallCount, false)
  assert.equal(audit.math.fsrsScheduler, false)
})

/* ---------- 8. 守恒：失败分支下降是合法下降 ---------- */
test('守恒：lapseAppliedAt 的下降不报 P0；没有 lapse 的骤降仍报 P0', () => {
  assert.equal(expectedStrengthFloor(30, 12, {}), 30, '默认 floor=before')
  assert.equal(expectedStrengthFloor(30, 12, { lapsed: true }), 12, '失败分支 floor=lapseStability(before)')
  assert.ok(Math.abs(expectedStrengthFloor(30, 12, { ticked: true, decayFactor: 0.97, lapsed: true }) - 12) < 1e-9)

  const root = tempDir('cons')
  try {
    ensureLayout(root)
    const at = new Date(NOW)
    const beforeBase = { at: iso(NOW), heart: {}, identity: {}, identityHistory: 0, govAt: 0 }
    // 合法失败：30 → 12，带 lapseAppliedAt
    const okAfter = { points: [{ id: 1, strength: 12, lapseAppliedAt: NOW, arousal: 5 }], heart: {}, identity: {}, identityHistory: 0, govAt: 0 }
    const rOk = runPostTurnAudit({ root, sea: 'main', before: { ...beforeBase, points: [{ id: 1, strength: 30, rule: false, kind: 'fact' }] }, after: okAfter, at })
    assert.equal(rOk.conservation.verdicts.find((v) => v.kind === 'mem').verdict, 'ok', '失败分支合法下降被误报：' + JSON.stringify(rOk.alarms))
    // 无 lapse 的骤降：仍 P0
    const badAfter = { points: [{ id: 1, strength: 12, arousal: 5 }], heart: {}, identity: {}, identityHistory: 0, govAt: 0 }
    const rBad = runPostTurnAudit({ root, sea: 'main', before: { ...beforeBase, points: [{ id: 1, strength: 30, rule: false, kind: 'fact' }] }, after: badAfter, at })
    assert.equal(rBad.conservation.verdicts.find((v) => v.kind === 'mem').verdict, 'block', '无 lapse 的骤降应仍 P0')
  } finally { rmSync(root, { recursive: true, force: true }) }
})
