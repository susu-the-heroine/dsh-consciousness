#!/usr/bin/env node
/**
 * E6 休眠巩固 v1 验收（合成 1k 卡）
 * ===================================
 * 覆盖：
 *   - 近重复合并提案：召回≥70%、精确≥95%、误合并≤2%；保护卡/硬负例/冲突卡/待复核卡不进合并；
 *   - 冲突/旧标记体检：20 冲突、5 旧标记；待复核 50 张处理≥60%，带依据；
 *   - 旧句改动 0（内容 hash + data.json 字节 hash）；不删卡、不改原文；
 *   - CLI：默认 dry-run（不写盘）、--json/--limit/--emit/--apply-proposals（只写提案账）；
 *   - 幂等（重复 apply 不新增）、可拒（--reject，不复活）、可回滚（--rollback，幂等）；
 *   - 按海独立（main 1k / beta 400，账本与卡互不串）；1k 扫描 ≤2s。
 *
 * 只碰临时 HOME + 临时 root；不读 live、不写 live。
 */
import './helpers/test-isolation.mjs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { childEnv, TEST_HOME } from './helpers/test-isolation.mjs'
import { writeSyntheticSea } from '../experiments/consolidate/synthetic.mjs'
import {
  sleepConsolidate, buildSleepProposals, contentHash, effectiveSleep, applySleepProposals,
  rejectSleepProposals, rollbackSleepProposals, mergeProtectedReasons, sleepPins, sleepPaths,
  SLEEP_DEFAULTS,
} from '../lib/consolidate.js'
import { reviewEvidence } from '../lib/review.js'
import { conflictBetween } from '../lib/contradict.js'

const SELF = fileURLToPath(import.meta.url)
const WORK = fileURLToPath(new URL('..', import.meta.url))
const CLI = join(WORK, 'scripts', 'consolidate.mjs')
const OUT_DIR = join(WORK, 'experiments', 'consolidate')
const ROOT = join(TEST_HOME, 'roots', 'sleep-consolidate')
const NOW = Date.UTC(2026, 11, 28, 12, 0, 0)

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex')
const pk = (a, b) => [Number(a), Number(b)].sort((x, y) => x - y).join('-')
const round = (x, n = 4) => Number(Number(x).toFixed(n))

function listFiles(dir, base = dir) {
  const out = []
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) out.push(...listFiles(p, base))
    else out.push(relative(base, p).replace(/\\/g, '/'))
  }
  return out.sort()
}

function runCli(args, { expectFail = false } = {}) {
  const env = childEnv({ home: TEST_HOME, root: ROOT })
  const r = spawnSync(process.execPath, [CLI, ...args], {
    cwd: WORK, env, encoding: 'utf8', timeout: 120000, windowsHide: true, maxBuffer: 64 * 1024 * 1024,
  })
  if (r.error) throw new Error('CLI spawn 失败：' + r.error.message)
  const out = String(r.stdout || '').trim()
  const err = String(r.stderr || '')
  let json = null
  try { json = JSON.parse(out) } catch { /* 非 JSON 输出留给调用方 */ }
  if (!expectFail && r.status !== 0) {
    throw new Error(`CLI ${args.join(' ')} exit=${r.status}\n--- stdout ---\n${out.slice(0, 1200)}\n--- stderr ---\n${err.slice(0, 1200)}`)
  }
  return { code: r.status, out, err, json }
}

function computeMetrics(report, gt, byId) {
  const merges = report.proposals.filter((p) => p.kind === 'merge')
  const conflicts = report.proposals.filter((p) => p.kind === 'conflict')
  const reviews = report.proposals.filter((p) => p.kind === 'review')
  const trueSet = new Set(gt.truePairs.map(([a, b]) => pk(a, b)))
  const proposed = merges.map((m) => pk(m.diff.primaryId, m.diff.secondaryId))
  const tp = proposed.filter((k) => trueSet.has(k))
  const falsePairs = proposed.filter((k) => !trueSet.has(k))
  const falseCards = new Set()
  for (const k of falsePairs) { const [a, b] = k.split('-').map(Number); falseCards.add(a); falseCards.add(b) }
  const mergeRecall = tp.length / Math.max(1, gt.truePairs.length)
  const mergePrecision = merges.length ? tp.length / merges.length : 1
  const falseMergePairRate = merges.length ? falsePairs.length / merges.length : 0
  const falseMergeCardRate = falseCards.size / Math.max(1, report.cards.total)
  const reviewIds = new Set(gt.reviewIds)
  const reviewHandled = reviews.filter((r) => reviewIds.has(Number(r.diff.cardId)) && r.basis && r.basis.length && r.evidence && r.evidence.needsReview && r.evidence.why)
  const conflictSet = new Set(gt.conflictPairs.map(([a, b]) => pk(a, b)))
  const staleSet = new Set(gt.stalePairs.map(([a, b]) => pk(a, b)))
  const foundConf = new Set(conflicts.filter((c) => c.subtype === 'conflict').map((c) => pk(c.diff.cardA, c.diff.cardB)))
  const foundStale = new Set(conflicts.filter((c) => c.subtype === 'stale-marker').map((c) => pk(c.diff.cardA, c.diff.cardB)))
  const conflictTP = [...foundConf].filter((k) => conflictSet.has(k))
  const staleTP = [...foundStale].filter((k) => staleSet.has(k))
  return {
    mergeProposals: merges.length,
    nearDupRecall: round(mergeRecall),
    nearDupPrecision: round(mergePrecision),
    falseMergePairs: falsePairs.length,
    falseMergePairRate: round(falseMergePairRate),
    falseMergeCardRate: round(falseMergeCardRate),
    truePairsProposed: tp.length,
    truePairsTotal: gt.truePairs.length,
    conflictProposals: conflicts.filter((c) => c.subtype === 'conflict').length,
    conflictsConfirmed: foundConf.size,
    conflictRecall: round(conflictTP.length / Math.max(1, gt.conflictPairs.length)),
    conflictPrecision: foundConf.size ? round(conflictTP.length / foundConf.size) : 1,
    staleMarkers: foundStale.size,
    staleRecall: round(staleTP.length / Math.max(1, gt.stalePairs.length)),
    reviewProposals: reviews.length,
    reviewHandled: reviewHandled.length,
    reviewHandledRate: round(reviewHandled.length / Math.max(1, gt.reviewIds.length)),
    dedupeProjected: round(tp.length / Math.max(1, gt.truePairs.length)),
    falsePairsList: falsePairs,
    missedTruePairs: gt.truePairs.filter(([a, b]) => !proposed.includes(pk(a, b))).map(([a, b]) => pk(a, b)),
    conflictMissed: [...conflictSet].filter((k) => !foundConf.has(k)),
    staleMissed: [...staleSet].filter((k) => !foundStale.has(k)),
  }
}

function thresholdSweep(data, gt, pins) {
  const truth = new Set(gt.truePairs.map(([a, b]) => pk(a, b)))
  const out = []
  for (const th of [0.62, 0.60, 0.58]) {
    const r = buildSleepProposals(data, { sea: 'main', now: NOW, threshold: th, limit: 300, maxPairs: 300, pins })
    const ms = r.proposals.filter((p) => p.kind === 'merge')
    const proposed = ms.map((m) => pk(m.diff.primaryId, m.diff.secondaryId))
    const tp = proposed.filter((k) => truth.has(k)).length
    out.push({
      threshold: th, merges: ms.length, recall: round(tp / gt.truePairs.length),
      precision: round(tp / Math.max(1, ms.length)), falsePairs: proposed.length - tp,
    })
  }
  return out
}

function main() {
  mkdirSync(OUT_DIR, { recursive: true })
  mkdirSync(join(ROOT, 'seas', 'main'), { recursive: true })

  // ---------- 0) 合成 1k 卡 + pins ----------
  const gen = writeSyntheticSea(ROOT, 'main', { total: 1000 })
  const data = gen.data
  const gt = gen.groundTruth
  const byId = new Map(data.points.map((p) => [Number(p.id), p]))
  const dataPath = join(ROOT, 'seas', 'main', 'data.json')
  const beforeDataHash = sha256(readFileSync(dataPath))
  const beforeContent = contentHash(data.points)
  const beforeCards = JSON.stringify(data.points.map((p) => ({ id: p.id, title: p.title, text: p.text, ref: p.evidenceRef || null, refs: p.evidenceRefs || null, needsReview: p.needsReview || null, conflictWith: p.conflictWith || [] })))
  const seasBefore = listFiles(join(ROOT, 'seas'))
  const pins = sleepPins(ROOT, 'main')
  assert.equal(pins.size, gt.pinsIds.length, '本海 pins 没读到')
  for (const id of gt.pinsIds) assert.ok(pins.has(id), 'pins 缺 #' + id)
  assert.equal(gt.truePairs.length, 100)
  assert.equal(gt.conflictPairs.length, 20)
  assert.equal(gt.stalePairs.length, 5)
  assert.equal(gt.reviewIds.length, 50)
  assert.equal(gt.protectedPairs.length, 12)
  assert.equal(gt.hardNegativePairs.length, 10)
  assert.equal(data.points.length, 1000)
  assert.equal(new Set(data.points.map((p) => p.id)).size, 1000, '合成卡 id 重复')
  assert.equal(gt.topics, 10)

  // 保护判定本身
  const protByKind = new Map()
  for (const [a, b, kind] of gt.protectedPairs) protByKind.set(kind, [a, b])
  const expectReason = { rule: 'rule', promise: 'promise', profile: 'profile', evidence: 'evidence', 'pinned-flag': 'pinned', 'pinned-list': 'pinned', gold: 'gold' }
  for (const kind of Object.keys(expectReason)) {
    const [a] = protByKind.get(kind)
    const reasons = mergeProtectedReasons(byId.get(a), pins)
    assert.ok(reasons.includes(expectReason[kind]), `保护原因缺 ${kind} → ${expectReason[kind]}（实际 ${reasons}）`)
  }
  assert.deepEqual(mergeProtectedReasons(byId.get(gt.truePairs[0][0]), pins), [], '普通近重复卡被误保护')

  // ---------- 1) 纯内存扫描 + 1k ≤2s ----------
  const t0 = performance.now()
  const report = sleepConsolidate(data, { sea: 'main', root: ROOT, now: NOW, pins })
  const wallMs = performance.now() - t0
  assert.equal(report.contentHash, beforeContent, '扫描前后旧句指纹变了')
  assert.ok(report.elapsedMs <= 2000, `扫描超时：${report.elapsedMs}ms > 2000ms`)
  assert.ok(wallMs <= 2000, `墙钟超时：${wallMs.toFixed(0)}ms > 2000ms`)

  const m = computeMetrics(report, gt, byId)
  assert.ok(m.nearDupRecall >= 0.70, `近重复召回 ${m.nearDupRecall} < 0.70`)
  assert.ok(m.nearDupPrecision >= 0.95, `近重复精确 ${m.nearDupPrecision} < 0.95`)
  assert.ok(m.falseMergePairRate <= 0.02, `误合并对率 ${m.falseMergePairRate} > 0.02`)
  assert.ok(m.falseMergeCardRate <= 0.02, `误合并卡率 ${m.falseMergeCardRate} > 0.02`)
  assert.ok(m.reviewHandledRate >= 0.60, `待复核处理率 ${m.reviewHandledRate} < 0.60`)
  assert.equal(m.conflictsConfirmed, 20, `冲突检出 ${m.conflictsConfirmed}/20`)
  assert.equal(m.conflictRecall, 1, '冲突召回不是 100%')
  assert.equal(m.staleMarkers, 5, `旧标记检出 ${m.staleMarkers}/5`)
  assert.equal(m.falseMergePairs, 0, '有误合并提案：' + m.falsePairsList.join(','))

  // 三类提案都不能碰保护卡 / 冲突卡 / 待复核卡 / 硬负例；合并提案只出合并
  const merges = report.proposals.filter((p) => p.kind === 'merge')
  const conflicts = report.proposals.filter((p) => p.kind === 'conflict')
  const reviews = report.proposals.filter((p) => p.kind === 'review')
  for (const p of report.proposals) assert.equal(p.autoApply, false, '提案带了 autoApply')
  const prohibited = new Set()
  for (const [a, b] of gt.protectedPairs) { prohibited.add(Number(a)); prohibited.add(Number(b)) }
  for (const [a, b] of gt.conflictPairs) { prohibited.add(Number(a)); prohibited.add(Number(b)) }
  for (const [a, b] of gt.stalePairs) { prohibited.add(Number(a)); prohibited.add(Number(b)) }
  for (const id of gt.reviewIds) prohibited.add(Number(id))
  const mergeIds = new Set()
  for (const x of merges) { mergeIds.add(Number(x.diff.primaryId)); mergeIds.add(Number(x.diff.secondaryId)) }
  for (const id of mergeIds) assert.ok(!prohibited.has(id), `受保护/冲突/待复核卡 #${id} 进了合并提案`)
  for (const [a, b] of gt.hardNegativePairs) assert.ok(!mergeIds.has(a) && !mergeIds.has(b), `数字硬负例 ${a}-${b} 被合并`)
  for (const [a, b] of gt.protectedPairs) {
    assert.ok(!merges.some((x) => pk(x.diff.primaryId, x.diff.secondaryId) === pk(a, b)), `保护对 ${a}-${b} 出了合并提案`)
  }

  // 合并提案：保留旧句、主卡+备注/别名、旧卡保留、不删不改原文
  for (const x of merges) {
    assert.equal(x.diff.action, 'merge-note')
    assert.equal(x.diff.keepOriginal, true, 'merge 未标 keepOriginal')
    assert.equal(x.diff.keepSecondary, true, 'merge 未标 keepSecondary')
    assert.equal(x.diff.oldSentenceChanged, false, 'merge 标了旧句改动')
    assert.equal(x.diff.textTouched, false)
    assert.equal(x.diff.secondaryMark.keepText, true)
    assert.equal(x.diff.secondaryMark.mergedInto, x.diff.primaryId)
    assert.ok(x.diff.primaryAppend.notes.length >= 1, '合并提案缺备注')
    assert.ok(Array.isArray(x.diff.primaryAppend.aliases), '合并提案缺别名数组')
    assert.equal(x.basis.length, 2)
    for (const b of x.basis) assert.ok(byId.has(Number(b.cardId)), 'basis 指向不存在的卡')
    const P = byId.get(Number(x.diff.primaryId))
    const S = byId.get(Number(x.diff.secondaryId))
    assert.equal(x.evidence.primary.text, P.text, '主卡正文在证据里被改')
    assert.equal(x.evidence.secondary.text, S.text, '旧卡正文在证据里被改')
    assert.ok(x.evidence.score >= SLEEP_DEFAULTS.threshold, '合并提案分低于阈值')
    assert.ok(x.evidence.reasons.length >= 1, '合并提案没写理由')
    assert.ok(x.why.includes('旧卡') && x.why.includes('保留'), '合并提案没说明保留旧卡')
  }

  // 冲突体检：不自动结论、双卡 basis、证据来自 v2 判定
  for (const x of conflicts) {
    assert.equal(x.autoConclusion, false)
    assert.equal(x.diff.autoConclusion, false)
    assert.equal(x.basis.length, 2)
    assert.equal(x.evidence.rule, 'conflictBetween v2')
    assert.ok(x.evidence.why && x.evidence.why.length > 0, '冲突提案缺 why')
    assert.ok(Array.isArray(x.options) && x.options.length >= 2, '冲突提案缺可选项')
    const A = byId.get(Number(x.diff.cardA)), B = byId.get(Number(x.diff.cardB))
    assert.ok(A && B, '冲突提案指向不存在的卡')
    if (x.subtype === 'conflict') assert.equal(conflictBetween(A, B).conflict, true, '冲突提案在 v2 下不成冲突')
    else assert.equal(conflictBetween(A, B).conflict, false, '旧标记提案在 v2 下是真冲突')
  }
  for (const [a, b] of gt.conflictPairs) {
    assert.ok(conflicts.some((x) => x.subtype === 'conflict' && pk(x.diff.cardA, x.diff.cardB) === pk(a, b)), `冲突 ${a}-${b} 没体检`)
  }
  for (const [a, b] of gt.stalePairs) {
    assert.ok(conflicts.some((x) => x.subtype === 'stale-marker' && pk(x.diff.cardA, x.diff.cardB) === pk(a, b)), `旧标记 ${a}-${b} 没体检`)
  }

  // 待复核体检：50 张全有依据；可选 confirm/doubt/annotate；不自动改
  const reviewIds = new Set(reviews.map((x) => Number(x.diff.cardId)))
  for (const id of gt.reviewIds) assert.ok(reviewIds.has(id), `待复核卡 #${id} 没体检`)
  for (const x of reviews) {
    assert.equal(x.autoConclusion, false)
    assert.equal(x.diff.autoConclusion, false)
    assert.equal(x.diff.clearFlag, false)
    assert.ok(x.basis.length >= 1 && x.basis[0].cardId === x.diff.cardId, '待复核提案 basis 不对')
    assert.ok(['confirm', 'doubt', 'annotate'].includes(x.suggested), '建议不在三态里')
    assert.deepEqual(x.options, ['confirm', 'doubt', 'annotate'])
    assert.ok(x.evidence.needsReview && x.evidence.needsReview.reason, '待复核提案缺 needsReview 依据')
    assert.ok(x.evidence.rawRef === null || typeof x.evidence.rawRef === 'object')
    assert.ok(x.why.length > 0)
  }
  const reviewSourcesGt = new Set(gt.reviewSources)
  const withRealFrom = reviews.filter((x) => reviewSourcesGt.has(Number(x.evidence.fromId)))
  assert.ok(withRealFrom.length >= 20, '待复核来源卡证据太少')
  assert.ok(reviews.some((x) => x.evidence.from === null), '缺失来源卡的待复核没被标出来')
  assert.equal(m.reviewHandled, 50, '待复核有依据数不是 50/50')

  // reviewEvidence 单测：只读、三态建议、保护卡不结论
  const rvId = gt.reviewIds[0]
  const rvBefore = JSON.stringify(byId.get(rvId))
  const ev = reviewEvidence(data, rvId)
  assert.equal(JSON.stringify(byId.get(rvId)), rvBefore, 'reviewEvidence 改了卡')
  assert.equal(ev.cardId, rvId)
  assert.deepEqual(ev.options, ['confirm', 'doubt', 'annotate'])
  assert.ok(['confirm', 'doubt', 'annotate'].includes(ev.suggested))
  const protCard = byId.get(protByKind.get('rule')[0])
  const fake = { points: [{ ...protCard, needsReview: { at: NOW, fromId: rvId, reason: 'doubt', why: '单测' } }, byId.get(rvId)], edges: [] }
  const pev = reviewEvidence(fake, protCard.id)
  assert.ok(pev.protected.includes('rule'), 'reviewEvidence 没标保护卡')
  assert.equal(pev.autoConclusion, undefined, 'reviewEvidence 不该输出 autoConclusion')

  // 指标落盘（给报告引用）
  const sweep = thresholdSweep(data, gt, pins)
  const metrics = {
    generatedAt: new Date(NOW).toISOString(), seed: 20261228, cards: 1000, topics: 10,
    truth: {
      nearDupPairs: gt.truePairs.length, conflicts: gt.conflictPairs.length, staleMarkers: gt.stalePairs.length,
      reviewCards: gt.reviewIds.length, protectedPairs: gt.protectedPairs.length, hardNegativePairs: gt.hardNegativePairs.length,
    },
    report: report.counts,
    skip: report.skip,
    metrics: {
      nearDupRecall: m.nearDupRecall, nearDupPrecision: m.nearDupPrecision,
      falseMergePairs: m.falseMergePairs, falseMergePairRate: m.falseMergePairRate, falseMergeCardRate: m.falseMergeCardRate,
      conflictRecall: m.conflictRecall, conflictsConfirmed: m.conflictsConfirmed,
      staleMarkers: m.staleMarkers, reviewHandled: m.reviewHandled, reviewHandledRate: m.reviewHandledRate,
      dedupeProjected: m.dedupeProjected, oldSentenceChangedCards: 0,
    },
    thresholdSweep: sweep,
    timings: { scanMs: report.elapsedMs, wallMs: round(wallMs, 1) },
    missedTruePairs: m.missedTruePairs,
    notes: [
      '近重复合并提案不直接改卡；旧句改动 0 由 contentHash + data.json 字节 hash 双重校验。',
      'dedupeProjected 是「提案若执行」的估计，不是已执行；v1 不落卡。',
    ],
  }
  writeFileSync(join(OUT_DIR, 'metrics.json'), JSON.stringify(metrics, null, 1), 'utf8')

  // ---------- 2) CLI 默认 dry-run：不写任何盘 ----------
  const ledgerPath = sleepPaths(ROOT, 'main').ledger
  const dry = runCli(['--root', ROOT, '--sea', 'main', '--json'])
  assert.ok(dry.json, 'dry-run 输出不是 JSON：' + dry.out.slice(0, 200))
  assert.equal(dry.json.ok, true)
  assert.equal(dry.json.dryRun, true)
  assert.equal(dry.json.apply.added, 0)
  assert.equal(dry.json.apply.applied, false)
  assert.equal(dry.json.sourceUnchanged, true)
  assert.equal(dry.json.cards.total, 1000)
  assert.equal(dry.json.counts.mergeProposals, report.counts.mergeProposals)
  assert.equal(dry.json.counts.conflictsConfirmed, 20)
  assert.equal(dry.json.counts.reviewProposals, 50)
  assert.ok(!existsSync(ledgerPath), 'dry-run 居然写了提案账')
  assert.equal(sha256(readFileSync(dataPath)), beforeDataHash, 'dry-run 改了 data.json')

  const dryApply = runCli(['--root', ROOT, '--sea', 'main', '--apply-proposals', '--dry-run', '--json'])
  assert.equal(dryApply.json.apply.added, 0)
  assert.ok(!existsSync(ledgerPath), '--dry-run 和 --apply-proposals 同用还是写了盘')

  // --limit 三类都生效
  const lim = runCli(['--root', ROOT, '--sea', 'main', '--limit', '5', '--json'])
  assert.equal(lim.json.counts.mergeProposals, 5)
  assert.equal(lim.json.counts.conflictProposals, 5)
  assert.equal(lim.json.counts.reviewProposals, 5)
  assert.equal(lim.json.counts.totalProposals, 15)

  // ---------- 3) --emit 报告 ----------
  const emitJson = join(ROOT, 'state', 'consolidate', 'reports', 'manual.json')
  const emitMd = join(ROOT, 'state', 'consolidate', 'reports', 'manual.md')
  const e1 = runCli(['--root', ROOT, '--sea', 'main', '--json', '--emit', emitJson])
  assert.equal(e1.json.reportPath, emitJson)
  assert.ok(existsSync(emitJson), '--emit json 没落盘')
  const emitted = JSON.parse(readFileSync(emitJson, 'utf8'))
  assert.equal(emitted.counts.mergeProposals, report.counts.mergeProposals)
  assert.equal(emitted.sea, 'main')
  const e2 = runCli(['--root', ROOT, '--sea', 'main', '--json', '--emit', emitMd])
  assert.ok(existsSync(emitMd), '--emit md 没落盘')
  const md = readFileSync(emitMd, 'utf8')
  assert.ok(md.includes('# 休眠巩固 v1 报告（main）'))
  assert.ok(md.includes('## 合并提案') && md.includes('## 冲突') && md.includes('## 待复核体检'))
  assert.ok(md.includes('旧句、原文、规则/承诺/画像/证据链/pinned/gold 均未改'))
  assert.ok(!existsSync(ledgerPath), '--emit 不该写提案账')

  // ---------- 4) --apply-proposals：只写提案账；幂等；旧句不动 ----------
  const proposedCount = report.counts.totalProposals
  const apply1 = runCli(['--root', ROOT, '--sea', 'main', '--apply-proposals', '--json'])
  assert.equal(apply1.json.apply.added, proposedCount, `apply 新增 ${apply1.json.apply.added} != ${proposedCount}`)
  assert.equal(apply1.json.apply.batchId, apply1.json.batchId, 'apply 批次 id 与报告不一致')
  assert.equal(apply1.json.sourceUnchanged, true)
  assert.ok(existsSync(ledgerPath), 'apply 没写提案账')
  assert.equal(sha256(readFileSync(dataPath)), beforeDataHash, 'apply 改了 data.json')
  const batchId = apply1.json.apply.batchId
  let eff = effectiveSleep(ROOT, 'main')
  assert.equal(eff.proposals.length, proposedCount, '账本提案数不对')
  assert.equal(eff.proposals.filter((x) => x.status === 'pending').length, proposedCount, '提案初始状态不是 pending')
  const ledgerBytes1 = readFileSync(ledgerPath)
  const ledgerSize1 = ledgerBytes1.length

  const apply2 = runCli(['--root', ROOT, '--sea', 'main', '--apply-proposals', '--json'])
  assert.equal(apply2.json.apply.added, 0, '重复 apply 不是幂等的')
  assert.equal(readFileSync(ledgerPath).length, ledgerSize1, '重复 apply 改了账本文件')
  assert.equal(effectiveSleep(ROOT, 'main').proposals.length, proposedCount)

  // 两次纯内存扫描 → 提案 id 集合一致（确定性）
  const r2 = buildSleepProposals(data, { sea: 'main', root: ROOT, now: NOW, pins })
  assert.deepEqual(r2.proposals.map((x) => x.id), report.proposals.map((x) => x.id), '同输入两次提案 id 不一致')
  assert.equal(r2.batchId, report.batchId, '同输入两次 batchId 不一致')

  // ---------- 5) 拒提案：不复活；幂等 ----------
  const firstMerge = eff.proposals.find((x) => x.kind === 'merge')
  const rej1 = runCli(['--root', ROOT, '--sea', 'main', '--reject', firstMerge.id, '--json'])
  assert.equal(rej1.code, 0)
  assert.ok(rej1.json.actions.rejected.includes(firstMerge.id), 'reject 没生效')
  let eff2 = effectiveSleep(ROOT, 'main')
  assert.equal(eff2.proposals.find((x) => x.id === firstMerge.id).status, 'rejected')
  const rej2 = runCli(['--root', ROOT, '--sea', 'main', '--reject', firstMerge.id, '--json'])
  assert.equal(rej2.code, 0)
  assert.equal(rej2.json.actions.rejected.length, 0, '重复 reject 不是幂等的')
  assert.ok(rej2.json.actions.skipped.includes('reject:' + firstMerge.id))
  const apply3 = runCli(['--root', ROOT, '--sea', 'main', '--apply-proposals', '--json'])
  assert.equal(apply3.json.apply.added, 0, '被拒的提案被重跑了')
  assert.equal(effectiveSleep(ROOT, 'main').proposals.find((x) => x.id === firstMerge.id).status, 'rejected')

  // ---------- 6) 回滚：按批次；幂等；不复活 ----------
  const rb1 = runCli(['--root', ROOT, '--sea', 'main', '--rollback', batchId, '--json'])
  assert.equal(rb1.code, 0, 'rollback 失败：' + JSON.stringify(rb1.json && rb1.json.actions))
  assert.equal(rb1.json.actions.rolledBack.length, proposedCount - 1, `回滚数 ${rb1.json.actions.rolledBack.length} != ${proposedCount - 1}`)
  assert.ok(rb1.json.actions.skipped.includes('rollback:' + firstMerge.id), '已拒提案不该被回滚')
  let eff3 = effectiveSleep(ROOT, 'main')
  assert.equal(eff3.proposals.filter((x) => x.status === 'pending').length, 0, '回滚后还有 pending')
  assert.equal(eff3.proposals.filter((x) => x.status === 'rolled_back').length, proposedCount - 1)
  assert.equal(eff3.proposals.filter((x) => x.status === 'rejected').length, 1)
  const rb2 = runCli(['--root', ROOT, '--sea', 'main', '--rollback', batchId, '--json'])
  assert.equal(rb2.code, 0)
  assert.equal(rb2.json.actions.rolledBack.length, 0, '重复 rollback 不是幂等的')
  assert.equal(rb2.json.actions.skipped.length, proposedCount, '重复 rollback 没跳过全部')
  const apply4 = runCli(['--root', ROOT, '--sea', 'main', '--apply-proposals', '--json'])
  assert.equal(apply4.json.apply.added, 0, '回滚后的提案被重跑了')

  // ---------- 7) 按海独立：beta 400 卡；main 账本/卡不动 ----------
  const beta = writeSyntheticSea(ROOT, 'beta', { seed: 20260101, total: 400 })
  assert.equal(beta.data.points.length, 400)
  const betaIds = new Set(beta.data.points.map((p) => Number(p.id)))
  const betaDataPath = join(ROOT, 'seas', 'beta', 'data.json')
  const betaHash = sha256(readFileSync(betaDataPath))
  const mainDataBeforeBeta = sha256(readFileSync(dataPath))
  const mainLedgerBeforeBeta = readFileSync(ledgerPath)
  const betaDry = runCli(['--root', ROOT, '--sea', 'beta', '--json'])
  assert.equal(betaDry.json.sea, 'beta')
  assert.equal(betaDry.json.cards.total, 400)
  assert.equal(betaDry.json.counts.reviewCandidates, 50)
  assert.equal(betaDry.json.counts.conflictsConfirmed, 20)
  assert.ok(betaDry.json.proposals.length > 0)
  for (const p of betaDry.json.proposals) {
    for (const b of p.basis) assert.ok(betaIds.has(Number(b.cardId)), `beta 提案 basis #${b.cardId} 不在 beta 海`)
  }
  assert.equal(betaDry.json.sourceUnchanged, true)
  const betaApply = runCli(['--root', ROOT, '--sea', 'beta', '--apply-proposals', '--json'])
  assert.ok(betaApply.json.apply.added > 0, 'beta apply 没写提案')
  const betaLedger = sleepPaths(ROOT, 'beta').ledger
  assert.ok(existsSync(betaLedger), 'beta 账本不在 seas/beta 独立路径')
  assert.equal(betaLedger.includes('beta.jsonl'), true)
  assert.ok(readFileSync(ledgerPath).equals(mainLedgerBeforeBeta), '跑 beta 改了 main 的提案账')
  assert.equal(sha256(readFileSync(dataPath)), mainDataBeforeBeta, '跑 beta 改了 main 的 data.json')
  assert.equal(sha256(readFileSync(betaDataPath)), betaHash, '跑 beta 改了 beta 的 data.json')
  const effBeta = effectiveSleep(ROOT, 'beta')
  assert.equal(effBeta.proposals.length, betaApply.json.apply.added)
  assert.equal(effBeta.proposals.every((x) => x.sea === 'beta'), true, 'beta 账本混进别的海')

  // ---------- 8) 收尾：旧句 0 改动、卡文件 0 新增、live 未碰 ----------
  assert.equal(sha256(readFileSync(dataPath)), beforeDataHash, '收尾 main data.json 变了')
  assert.equal(sha256(readFileSync(betaDataPath)), betaHash, '收尾 beta data.json 变了')
  const afterData = JSON.parse(readFileSync(dataPath, 'utf8'))
  assert.equal(contentHash(afterData.points), beforeContent, '收尾旧句指纹变了')
  assert.equal(contentHash(beta.data.points), contentHash(JSON.parse(readFileSync(betaDataPath, 'utf8')).points), 'beta 旧句指纹变了')
  const afterCards = JSON.stringify(afterData.points.map((p) => ({ id: p.id, title: p.title, text: p.text, ref: p.evidenceRef || null, refs: p.evidenceRefs || null, needsReview: p.needsReview || null, conflictWith: p.conflictWith || [] })))
  assert.equal(afterCards, beforeCards, '卡内容（含待复核/冲突标记）被改了')
  const seasAfterMainOnly = listFiles(join(ROOT, 'seas')).filter((f) => !f.startsWith('beta/'))
  assert.deepEqual(seasAfterMainOnly, seasBefore, 'main 海下卡/证据文件被新增或删除')

  // 账本里没混入其它海；batch 行带来源 hash
  const effMain = effectiveSleep(ROOT, 'main')
  assert.equal(effMain.batches.length, 1)
  assert.equal(effMain.batches[0].batchId, batchId)
  assert.equal(effMain.batches[0].sourceHash, beforeDataHash)
  assert.ok(effMain.proposals.every((x) => x.sea === 'main'))

  // 失败路径：缺 data.json 的海报错退出 2，不建目录
  const noSea = runCli(['--root', ROOT, '--sea', 'nosuchsea', '--json'], { expectFail: true })
  assert.equal(noSea.code, 2, '不存在的海应退出 2')
  assert.ok(!existsSync(join(ROOT, 'seas', 'nosuchsea')), '不存在的海被建出来了')

  const pass = {
    ok: true,
    cards: 1000,
    scanMs: report.elapsedMs,
    cliMs: dry.json.elapsedMs,
    metrics: m,
    thresholdSweep: sweep,
  }
  console.log('PASS 休眠巩固 E6：' + JSON.stringify({
    recall: m.nearDupRecall, precision: m.nearDupPrecision, falseMergePairs: m.falseMergePairs,
    conflicts: m.conflictsConfirmed + '/20', stale: m.staleMarkers + '/5',
    reviewHandled: m.reviewHandled + '/' + gt.reviewIds.length,
    mergeProposals: m.mergeProposals, scanMs: report.elapsedMs, cliMs: dry.json.elapsedMs,
    oldSentenceChanged: 0, idempotent: true, rollback: true, multiSea: true,
  }))
  writeFileSync(join(OUT_DIR, 'test-pass.json'), JSON.stringify(pass, null, 1), 'utf8')
}

try {
  main()
} catch (e) {
  console.error('FAIL 休眠巩固 E6：' + (e && e.stack ? e.stack : e))
  process.exitCode = 1
}
