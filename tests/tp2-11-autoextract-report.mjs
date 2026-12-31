/** T-P2-11：自动写 P/R / 混淆矩阵 / 拒答/零写入率 / 告警 / 回执 / 旧卡复核（只读）。
 *  1) 纯函数：账本、原因推断、连续告警、P/R、卡片审计；
 *  2) 临时 HOME 端到端跑 scripts/autoextract-report.mjs（轮转 audit + 人工标注 + 裁决表）；
 *  3) 只读断言：audit / data / raw 前后一字不差；--receipts 可查。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import {
  buildAutoExtractLedger, normalizeCallReason, computeConfusion, scoreWrittenCards, buildReceipts,
  wilson, quoteGrounded, AUTO_ALERT_THRESHOLDS,
} from '../lib/autoextract-stats.js'

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SCRIPT = join(REPO, 'scripts', 'autoextract-report.mjs')

test('T-P2-11 纯函数：原因推断 / 账本 / 连续空与解析告警', () => {
  assert.deepEqual(normalizeCallReason({ n: 0, ok: true, rawLen: 2 }), { reason: 'empty-list', inferred: true })
  assert.deepEqual(normalizeCallReason({ n: 0, ok: true, rawLen: 0 }), { reason: 'empty', inferred: true })
  assert.deepEqual(normalizeCallReason({ n: 0, ok: true, rawLen: 220 }), { reason: 'parse-fail', inferred: true })
  assert.deepEqual(normalizeCallReason({ n: 0, ok: false, finish: 'max-tokens' }), { reason: 'finish-max-tokens', inferred: false })
  assert.deepEqual(normalizeCallReason({ n: 1, ok: true, rawLen: 100 }), { reason: 'ok-unlabeled', inferred: false })

  const t0 = Date.UTC(2026, 11, 30, 10, 0, 0) // 12-30 18:00 +08
  const rows = [
    { k: 'auto-extract', t: t0, n: 2, ok: true, reason: 'ok', attempts: 1, ref: '2026-12-30.jsonl:1', msgId: 'm1', userHash: 'h1' },
    { k: 'auto-extract-write', t: t0 + 100, n: 2, ok: 2, skippedDup: 0, skippedThread: 0, logs: [{ ok: true, log: '#7 卡A [fact]\n记下了' }, { ok: true, log: '#8 卡B [feeling]\n记下了' }] },
    { k: 'auto-extract', t: t0 + 2000, n: 0, ok: true, reason: 'empty-list' },
    { k: 'auto-extract', t: t0 + 3000, n: 0, ok: true, rawLen: 0 }, // 推断 empty
    { k: 'auto-extract', t: t0 + 4000, n: 0, ok: true, reason: 'parse-fail' },
    { k: 'auto-extract', t: t0 + 5000, n: 0, ok: true, reason: 'parse-fail' },
    { k: 'auto-extract', t: t0 + 6000, n: 0, ok: false, finish: 'max-tokens', rawLen: 0 }, // 推断 finish-max-tokens
    { k: 'auto-extract', t: t0 + 7000, n: 1, ok: true, reason: 'ok' },
    { k: 'auto-extract-write', t: t0 + 7100, n: 1, ok: 0, logs: [{ ok: false, log: '这条写入被守恒闸拦下：conservation-auto-stop' }] },
    { k: 'auto-extract-skip', t: t0 + 7300, why: 'near-dup' },
  ]
  // 阈值调低到本样本的连续长度，验证连续空/零写入告警也能触发
  const L = buildAutoExtractLedger(rows, { thresholds: { ...AUTO_ALERT_THRESHOLDS, emptyNStreak: 5, zeroWriteCallStreak: 6 } })
  assert.equal(L.totals.calls, 7)
  assert.equal(L.totals.candidates, 3)
  assert.equal(L.totals.callsWithCandidates, 2)
  assert.equal(L.totals.emptyList, 1)
  assert.equal(L.totals.empty, 1)
  assert.equal(L.totals.parseFail, 2)
  assert.equal(L.totals.finishErrors, 1)
  assert.equal(L.totals.failed, 1)
  assert.equal(L.totals.abnormal, 4) // empty 1 + parse 2 + finish 1
  assert.equal(L.totals.writtenCards, 2)
  assert.equal(L.totals.writeEvents, 2)
  assert.equal(L.totals.blockedWrites, 1)
  assert.equal(L.totals.callsWithWrite, 1)
  assert.equal(L.totals.zeroWriteCalls, 6)
  assert.equal(L.totals.reasonsInferred, 1) // rawLen=0 → empty（finish 有 finish 字段，不算推断）
  assert.equal(L.refusal.emptyListRate, Number((1 / 7).toFixed(4)))
  assert.equal(L.refusal.abnormalRate, Number((4 / 7).toFixed(4)))
  assert.equal(L.zeroWrite.callZeroWriteRate, Number((6 / 7).toFixed(4)))
  assert.equal(L.zeroWrite.dayZeroWriteRate, 0)
  assert.equal(L.streaks.emptyNMax, 5) // 调用 2..6
  assert.equal(L.streaks.parseFailMax, 2)
  assert.equal(L.streaks.abnormalMax, 4) // empty(1)+parse(2)+finish(1)
  assert.equal(L.streaks.zeroWriteCallMax, 6) // 调用 2..7 都没写出新卡（call7 被守恒闸拦）
  const codes = L.alerts.map((a) => a.code)
  assert.ok(codes.includes('abnormal-empty-streak'), '异常空告警未触发: ' + JSON.stringify(L.alerts))
  assert.ok(codes.includes('parse-fail-streak'), '解析 0 告警未触发')
  assert.ok(codes.includes('consecutive-empty'), '连续空告警未触发')
  assert.ok(codes.includes('zero-write-call-streak'), '连续零写入告警未触发')
  assert.ok(!codes.includes('zero-write-days'), '一天有写入不该报连续零写入天')

  // 连续两个有调用的天 0 写入 → zero-write-days 告警
  const t1 = t0 + 86400_000
  const L2 = buildAutoExtractLedger([
    { k: 'auto-extract', t: t0, n: 0, ok: true, reason: 'empty-list' },
    { k: 'auto-extract', t: t1, n: 0, ok: true, reason: 'empty-list' },
    { k: 'auto-extract', t: t1 + 1000, n: 0, ok: true, reason: 'empty-list' },
  ])
  assert.equal(L2.zeroWrite.zeroWriteDays, 2)
  assert.equal(L2.zeroWrite.maxConsecutiveZeroWriteDays, 2)
  assert.ok(L2.alerts.some((a) => a.code === 'zero-write-days'), '连续零写入天告警未触发: ' + JSON.stringify(L2.alerts))
  // 阈值随参数覆盖
  const L3 = buildAutoExtractLedger([{ k: 'auto-extract', t: t0, n: 0, ok: true, reason: 'empty-list' }], { thresholds: { ...AUTO_ALERT_THRESHOLDS, emptyNStreak: 1 } })
  assert.ok(L3.alerts.some((a) => a.code === 'consecutive-empty'))
})

test('T-P2-11 纯函数：混淆矩阵 / Wilson / 引文接地 / 卡片审计', () => {
  const labels = [
    { id: 'a', day: 'd', line: 1, worth: 1, category: '偏好', coverage: 'auto' },
    { id: 'b', day: 'd', line: 2, worth: 1, category: '偏好', coverage: 'auto' },
    { id: 'c', day: 'd', line: 3, worth: 1, category: '情绪', coverage: 'none' },
    { id: 'd', day: 'd', line: 4, worth: 1, category: '关系', coverage: 'main-existing' },
    { id: 'e', day: 'd', line: 5, worth: 0, category: '其他', coverage: 'auto' },
    { id: 'f', day: 'd', line: 6, worth: 0, category: '工作指令', coverage: 'none' },
  ]
  const c = computeConfusion(labels)
  assert.equal(c.n, 6)
  assert.equal(c.worth, 4)
  assert.deepEqual(c.confusion, { tp: 2, fp: 1, fn: 2, tn: 1 })
  assert.equal(c.precision, Number((2 / 3).toFixed(4)))
  assert.equal(c.recall, 0.5)
  assert.equal(c.mainCoveredWorth, 1)
  assert.equal(c.uncoveredWorth, 1)
  assert.equal(c.autoResponsible, 3) // TP 2 + uncovered 1
  assert.equal(c.recallAutoResponsible, Number((2 / 3).toFixed(4)))
  assert.equal(c.anyPathRecall, 0.75) // (2 auto + 1 main) / 4
  assert.equal(c.byCategory['偏好'].precision, 1)
  assert.equal(c.byCategory['其他'].precision, 0)
  assert.equal(c.byCategory['工作指令'].precision, null)
  assert.equal(wilson(9, 25).n, 25)
  assert.ok(wilson(9, 25).lo < 0.36 && wilson(9, 25).hi > 0.36)
  assert.equal(quoteGrounded('我决定以后每天六点起床跑步。', '好，我决定以后每天六点起床跑步！'), true)
  assert.equal(quoteGrounded('编的引文', '我决定以后每天六点起床跑步。'), false)
  assert.equal(quoteGrounded('', 'x'), null)

  const raw = { '2026-12-30.jsonl': ['我决定以后每天六点起床跑步。', '今天天气不错', '2026-12-27 工作进度怎么样了'] }
  const rawLookup = (f, l) => (raw[f] || [])[Number(l) - 1] || ''
  const pointsById = new Map([
    [1, { id: 1, title: '晨跑', text: '用户决定以后每天六点起床跑步。', layer: 'core', core: true, evidenceRef: { file: '2026-12-30.jsonl', line: 1, quote: '我决定以后每天六点起床跑步。' }, learnedAt: 1 }],
    [2, { id: 2, title: '天气', text: '他说今天天气不错。', layer: 'experience', evidenceRef: { file: '2026-12-30.jsonl', line: 2, quote: '今天天气不错' }, learnedAt: 2 }],
    [3, { id: 3, title: '日期错', text: '2026-12-27，他说工作进度怎么样了。', layer: 'experience', evidenceRef: { file: '2026-12-30.jsonl', line: 3, quote: '2026-12-27 工作进度怎么样了' }, learnedAt: 3 }],
  ])
  const verdicts = { meta: { old15: [1, 2, 3], legacy34: [1, 2, 3], postfixFromId: 2 }, cards: {
    1: { verdict: 'correct', defects: ['user-prefix', 'core-layer'], note: '' },
    2: { verdict: 'correct', defects: [], note: '' },
    3: { verdict: 'wrong', defects: ['date-wrong'], note: '' },
  } }
  const sc = scoreWrittenCards({ cards: [{ id: 1 }, { id: 2 }, { id: 3 }], pointsById, rawLookup, verdicts })
  assert.equal(sc.summary.n, 3)
  assert.equal(sc.summary.userPrefix, 1)
  assert.equal(sc.summary.core, 1)
  assert.equal(sc.summary.quoteGrounded, 3)
  assert.equal(sc.summary.quoteGroundedRate, 1)
  assert.equal(sc.summary.correct, 2)
  assert.equal(sc.summary.wrong, 1)
  assert.equal(sc.summary.dateErrors, 1)
  assert.equal(sc.summary.dateOnlyWrong, 1)
  assert.equal(sc.summary.wrongContent, 0)
  assert.equal(sc.summary.strictPrecision, Number((2 / 3).toFixed(4)))
  assert.equal(sc.summary.gistPrecision, 1)
  assert.equal(sc.legacy.n, 1)
  assert.equal(sc.postfix.n, 2)
  assert.equal(sc.postfix.userPrefix, 0)
  assert.equal(sc.postfix.dateErrors, 1)
})

test('T-P2-11 端到端（临时 HOME）：轮转 audit + 标注 + 裁决表 → P/R/回执/旧卡复核；只读', () => {
  const base = mkdtempSync(join(tmpdir(), 'tp2-11-'))
  const home = join(base, 'home')
  const dsh = join(home, '.dsh')
  const root = join(dsh, 'consciousness', 'seas', 'main')
  const rawDir = join(root, 'raw')
  mkdirSync(rawDir, { recursive: true })
  mkdirSync(join(dsh, 'consciousness-state'), { recursive: true })
  const tA = Date.now() - 3600_000
  const day = new Date(tA + 8 * 3600e3).toISOString().slice(0, 10)
  const rawFile = day + '.jsonl'
  const rawLines = [
    JSON.stringify({ who: 'user', at: tA, text: '我决定以后每天六点起床跑步，记得记一下。', attribution: 'self' }),
    JSON.stringify({ who: 'user', at: tA + 1000, text: '今天天气不错' }),
    JSON.stringify({ who: 'user', at: tA + 2000, text: '工作进度怎么样了' }),
  ]
  writeFileSync(join(rawDir, rawFile), rawLines.join('\n') + '\n', 'utf8')
  const pts = [
    { id: 1, title: '晨跑', text: '用户决定以后每天六点起床跑步。', kind: 'fact', category: ['偏好'], layer: 'core', core: true, learnedAt: tA + 100, writer: 'legacy', evidenceRef: { file: rawFile, line: 1, quote: '我决定以后每天六点起床跑步，记得记一下。' } },
    { id: 2, title: '天气', text: '他说今天天气不错。', kind: 'fact', category: ['事实'], layer: 'experience', learnedAt: tA + 2000, writer: 'auto-extract', evidenceRef: { file: rawFile, line: 2, quote: '今天天气不错' } },
    { id: 3, title: '日期错', text: '2026-12-27，他说工作进度怎么样了。', kind: 'fact', category: ['工作'], layer: 'experience', learnedAt: tA + 3000, writer: 'auto-extract', evidenceRef: { file: rawFile, line: 3, quote: '工作进度怎么样了' } },
  ]
  writeFileSync(join(root, 'data.json'), JSON.stringify({ points: pts, nextId: 4 }), 'utf8')
  const audit1 = [
    { t: tA + 100, k: 'auto-extract', sea: 'main', n: 1, ok: true, reason: 'ok', attempts: 1, ref: rawFile + ':1', msgId: 'm1', userHash: 'u1' },
    { t: tA + 200, k: 'auto-extract-write', sea: 'main', n: 1, ok: 1, skippedDup: 0, skippedThread: 0, logs: [{ ok: true, log: '#1  晨跑  [fact]\n  记下了。' }] },
  ]
  const audit0 = [
    { t: tA + 2000, k: 'auto-extract', sea: 'main', n: 1, ok: true, reason: 'ok', attempts: 1, ref: rawFile + ':2', msgId: 'm2', userHash: 'u2' },
    { t: tA + 2100, k: 'auto-extract-write', sea: 'main', n: 1, ok: 1, skippedDup: 0, skippedThread: 0, logs: [{ ok: true, log: '#2  天气  [fact]\n  记下了。' }] },
    { t: tA + 3000, k: 'auto-extract', sea: 'main', n: 1, ok: true, reason: 'ok', attempts: 1, ref: rawFile + ':3', msgId: 'm3', userHash: 'u3' },
    { t: tA + 3100, k: 'auto-extract-write', sea: 'main', n: 1, ok: 1, skippedDup: 0, skippedThread: 0, logs: [{ ok: true, log: '#3  日期错  [fact]\n  记下了。' }] },
    { t: tA + 3500, k: 'auto-extract-skip', sea: 'main', why: 'near-dup', sid: 's1' },
  ]
  for (let i = 0; i < 11; i++) audit0.push({ t: tA + 4000 + i * 10, k: 'auto-extract', sea: 'main', n: 0, ok: true, reason: 'empty-list' })
  audit0.push({ t: tA + 5000, k: 'auto-extract', sea: 'main', n: 0, ok: true, reason: 'parse-fail' })
  audit0.push({ t: tA + 5001, k: 'auto-extract', sea: 'main', n: 0, ok: true, reason: 'parse-fail' })
  writeFileSync(join(dsh, 'consciousness-audit.log.1'), audit1.map((x) => JSON.stringify(x)).join('\n') + '\n', 'utf8')
  writeFileSync(join(dsh, 'consciousness-audit.log'), audit0.map((x) => JSON.stringify(x)).join('\n') + '\n', 'utf8')
  const labelsPath = join(base, 'labels.json')
  writeFileSync(labelsPath, JSON.stringify({ rows: [
    { id: 'a', day, line: 1, worth: 1, category: '偏好', coverage: 'auto' },
    { id: 'b', day, line: 2, worth: 1, category: '偏好', coverage: 'auto' },
    { id: 'c', day, line: 4, worth: 1, category: '情绪', coverage: 'none' },
    { id: 'd', day, line: 5, worth: 1, category: '关系', coverage: 'main-existing' },
    { id: 'e', day, line: 6, worth: 0, category: '其他', coverage: 'auto' },
    { id: 'f', day, line: 7, worth: 0, category: '工作指令', coverage: 'none' },
  ] }), 'utf8')
  const verdictsPath = join(base, 'verdicts.json')
  writeFileSync(verdictsPath, JSON.stringify({ meta: { old15: [1, 2, 3], legacy34: [1, 2, 3], postfixFromId: 2 }, cards: {
    1: { verdict: 'correct', defects: ['user-prefix', 'core-layer'], note: '', recommend: 'demote' },
    2: { verdict: 'correct', defects: [], note: '', recommend: 'keep' },
    3: { verdict: 'wrong', defects: ['date-wrong'], note: '', recommend: 'review' },
  } }), 'utf8')
  const before = {
    audit0: readFileSync(join(dsh, 'consciousness-audit.log'), 'utf8'),
    audit1: readFileSync(join(dsh, 'consciousness-audit.log.1'), 'utf8'),
    data: readFileSync(join(root, 'data.json'), 'utf8'),
    raw: readFileSync(join(rawDir, rawFile), 'utf8'),
  }
  const env = { ...process.env, USERPROFILE: home, HOME: home, C2_TEST_ISOLATED: '1' }
  const r = spawnSync(process.execPath, [SCRIPT, '--json', '--labels', labelsPath, '--verdicts', verdictsPath], { cwd: base, env, encoding: 'utf8', timeout: 30000 })
  assert.equal(r.status, 0, 'script exit ' + r.status + ': ' + String(r.stderr || '').slice(0, 500))
  const j = JSON.parse(r.stdout)
  // 轮转 audit 合并：16 次调用（.1 的 1 次 + 当前 15 次）
  assert.equal(j.summary.calls, 16, '没读全轮转 audit: ' + j.summary.calls)
  assert.equal(j.ledger.totals.candidates, 3)
  assert.equal(j.ledger.totals.writtenCards, 3)
  assert.equal(j.ledger.totals.emptyList, 11)
  assert.equal(j.ledger.totals.parseFail, 2)
  assert.equal(j.ledger.totals.abnormal, 2)
  assert.equal(j.ledger.zeroWrite.zeroWriteCalls, 13)
  assert.equal(j.main.autoCards, 3)
  assert.deepEqual(j.main.autoIds, [1, 2, 3])
  // P/R
  assert.equal(j.pr.n, 6)
  assert.deepEqual(j.pr.confusion, { tp: 2, fp: 1, fn: 2, tn: 1 })
  assert.equal(j.pr.precision, Number((2 / 3).toFixed(4)))
  assert.equal(j.pr.recall, 0.5)
  assert.equal(j.pr.recallAutoResponsible, Number((2 / 3).toFixed(4)))
  assert.equal(j.pr.anyPathRecall, 0.75)
  assert.equal(j.pr.byCategory['偏好'].n, 2)
  // 卡片审计
  assert.equal(j.cards.summary.n, 3)
  assert.equal(j.cards.summary.userPrefix, 1)
  assert.equal(j.cards.summary.core, 1)
  assert.equal(j.cards.summary.quoteGroundedRate, 1)
  assert.equal(j.cards.postfix.userPrefix, 0)
  assert.equal(j.cards.postfix.dateErrors, 1)
  assert.equal(j.cards.legacy.n, 1)
  // 告警
  const codes = j.alerts.window.map((a) => a.code)
  assert.ok(codes.includes('abnormal-empty-streak'))
  assert.ok(codes.includes('parse-fail-streak'))
  assert.ok(codes.includes('consecutive-empty'))
  assert.ok(codes.includes('zero-write-call-streak'))
  assert.equal(j.alerts.faultWarnings.length, 2)
  assert.equal(j.alerts.volumeWarnings.length, 2)
  // 旧卡复核：只读、humanPick=null
  assert.equal(j.review.old15.length, 3)
  assert.equal(j.review.modifiedCards, 0)
  assert.equal(j.review.readOnly, true)
  assert.ok(j.review.all.every((x) => x.humanPick === null))
  assert.equal(j.review.old15.find((x) => x.id === 3).recommend, 'review')
  assert.equal(j.review.old15.find((x) => x.id === 1).recommend, 'demote')
  // 回执
  assert.equal(j.receipts.counts.writes, 3)
  assert.equal(j.receipts.counts.writtenCards, 3)
  assert.equal(j.receipts.counts.cardsInLive, 3)
  assert.equal(j.receipts.writes.find((w) => w.cards[0].id === 1).cards[0].userPrefix, true)
  // 20 条验收集缺失时不影响
  assert.equal(j.acceptance.length, 9)
  // 报告文件写进了 cwd/experiments/...，没写进 HOME
  assert.ok(existsSync(join(base, 'experiments', 'auto-write-gap', 'autoextract-report.json')))
  // 只读
  assert.equal(readFileSync(join(dsh, 'consciousness-audit.log'), 'utf8'), before.audit0, 'audit 被改')
  assert.equal(readFileSync(join(dsh, 'consciousness-audit.log.1'), 'utf8'), before.audit1, 'audit.1 被改')
  assert.equal(readFileSync(join(root, 'data.json'), 'utf8'), before.data, 'data 被改')
  assert.equal(readFileSync(join(rawDir, rawFile), 'utf8'), before.raw, 'raw 被改')
  // --receipts 可查
  const q = spawnSync(process.execPath, [SCRIPT, '--receipts', '2', '--labels', labelsPath, '--verdicts', verdictsPath], { cwd: base, env, encoding: 'utf8', timeout: 30000 })
  assert.equal(q.status, 0, 'query exit ' + q.status + ': ' + String(q.stderr || '').slice(0, 300))
  const qj = JSON.parse(q.stdout)
  assert.equal(qj.found, true)
  assert.equal(qj.cardId, 2)
  assert.equal(qj.receipt.cards[0].title, '天气')
  rmSync(base, { recursive: true, force: true })
})
