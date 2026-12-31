#!/usr/bin/env node
/** 自动写观测 / 抽取回执 / P/R 报表（T-P2-11）。
 *
 * 只读：live audit（含轮转 .1-.N）、主海 data.json、raw（只看引用行）、
 *       consciousness-state/auto-receipt*.json(l)、auto-fail*.json(l)、heartbeat。
 * 不写库、不改 audit/raw、不调模型、不改卡。
 *
 * 用法：
 *   node scripts/autoextract-report.mjs                 # 人读摘要 + 写 experiments/auto-write-gap/autoextract-report.json
 *   node scripts/autoextract-report.mjs --json          # 机读全量（stdout 只有 JSON）
 *   node scripts/autoextract-report.mjs --out <file>    # 另存一份 JSON
 *   node scripts/autoextract-report.mjs --receipts 1049 # 查某张卡的抽取回执；all / <ref> 也可
 *   node scripts/autoextract-report.mjs --labels <file> --verdicts <file>  # 指定人工标注/裁决表
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  buildAutoExtractLedger, buildReceipts, scoreWrittenCards, buildReviewQueue, computeConfusion,
  localTime, dayOf, AUTO_ALERT_THRESHOLDS,
} from '../lib/autoextract-stats.js'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const argv = process.argv.slice(2)
const flag = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null }
const has = (name) => argv.includes(name)
const receiptQuery = flag('--receipts')

const home = process.env.USERPROFILE || process.env.HOME || os.homedir()
const dshDir = path.join(home, '.dsh')
const auditPath = path.join(dshDir, 'consciousness-audit.log')
// H197（P0-05）：新根优先；旧根只作兼容兜底。
const newRoot = path.join(dshDir, 'consciousness', 'seas', 'main')
const oldRoot = path.join(dshDir, 'consciousness-seas', 'main')
const rootDir = fs.existsSync(path.join(newRoot, 'data.json')) || fs.existsSync(newRoot) ? newRoot : oldRoot
const dataPath = path.join(rootDir, 'data.json')
const rawDir = path.join(rootDir, 'raw')
const stateDir = path.join(dshDir, 'consciousness-state')

function localDay(t) { return dayOf(t) }
function readAuditRows() {
  // 按 mtime 轮转顺序读全部 audit 文件；旧脚本只读当前文件会把 339 次调用看成 21 次。
  const files = fs.existsSync(dshDir) ? fs.readdirSync(dshDir).filter((f) => /^consciousness-audit\.log(?:\.\d+)?$/.test(f))
    .map((f) => ({ f, p: path.join(dshDir, f), mtime: fs.statSync(path.join(dshDir, f)).mtimeMs }))
    .sort((a, b) => a.mtime - b.mtime) : []
  const rows = []
  let bad = 0
  for (const { f, p } of files) {
    for (const ln of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
      if (!ln.trim()) continue
      try {
        const j = JSON.parse(ln)
        if (String(j.k || '').startsWith('auto-extract')) { j._file = f; rows.push(j) }
      } catch { bad++ }
    }
  }
  return { files, rows, bad }
}
const audit = readAuditRows()
const rows = audit.rows
const rowsCurrent = rows.filter((r) => r._file === 'consciousness-audit.log')

// ---------- 1. 账本 / 拒答 / 零写入 / 告警 ----------
const ledger = buildAutoExtractLedger(rows)
const ledgerCurrent = buildAutoExtractLedger(rowsCurrent)

// ---------- 2. 主海数据 ----------
let main = { total: null, maxId: null, nextId: null, autoCards: 0, autoIds: [], newlyAdded: [], points: [] }
let points = []
const rawCache = new Map()
function rawLineOf(file, line) {
  const f = String(file || ''); const ln = Number(line || 0)
  if (!f || !ln) return null
  if (!rawCache.has(f)) {
    try { rawCache.set(f, fs.readFileSync(path.join(rawDir, f), 'utf8').split(/\r?\n/)) } catch { rawCache.set(f, []) }
  }
  const arr = rawCache.get(f)
  if (!arr || ln < 1 || ln > arr.length) return null
  try { return JSON.parse(arr[ln - 1]) } catch { return null }
}
function rawTextOf(file, line) { const r = rawLineOf(file, line); return r ? String(r.text || '') : '' }

const autoIds = new Set(ledger.cards.map((c) => Number(c.id)))
try {
  const d = JSON.parse(fs.readFileSync(dataPath, 'utf8'))
  points = d.points || []
  const byId = new Map(points.map((p) => [Number(p.id), p]))
  main.total = points.length
  main.maxId = points.length ? Math.max(...points.map((p) => Number(p.id) || 0)) : null
  main.nextId = d.nextId ?? null
  const autoPts = points.filter((p) => autoIds.has(Number(p.id)))
  main.autoCards = autoPts.length
  main.autoIds = [...autoIds].filter((id) => byId.has(id)).sort((a, b) => a - b)
  main.missingAutoIds = [...autoIds].filter((id) => !byId.has(id)).sort((a, b) => a - b)
  main.newlyAdded = (autoPts.length ? autoPts : points.slice(-10)).slice(-10).map((p) => {
    const isAuto = autoIds.has(Number(p.id))
    const ref = p.evidenceRef || null
    const quote = ref ? String(ref.quote || '') : ''
    return {
      id: p.id, title: p.title, source: isAuto ? 'auto-extract' : 'tail',
      writer: p.writer || '', layer: p.layer || '', core: !!(p.core || p.layer === 'core'),
      userPrefix: /^用户/.test(String(p.text || '')),
      text: String(p.text || '').slice(0, 100),
      evidenceRef: ref ? { file: ref.file, line: ref.line } : null,
    }
  })
} catch {}

// 回执查询（--receipts）：只读，不写 report
const pointsById = new Map(points.map((p) => [Number(p.id), p]))
const receipts = buildReceipts(rows, { pointsById })
if (receiptQuery) {
  const r = receipts.query(receiptQuery)
  console.log(JSON.stringify(r, null, 2))
  process.exit(0)
}

// ---------- 3. 卡片审计 / 旧卡复核 ----------
const labelsFile = flag('--labels') || path.join(REPO, 'experiments', 'tp2-11-autoextract', 'window-labels.json')
const verdictsFile = flag('--verdicts') || path.join(REPO, 'experiments', 'tp2-11-autoextract', 'card-verdicts.json')
const verdicts = fs.existsSync(verdictsFile) ? JSON.parse(fs.readFileSync(verdictsFile, 'utf8')) : null
const labelsRaw = fs.existsSync(labelsFile) ? JSON.parse(fs.readFileSync(labelsFile, 'utf8')) : null
const labels = labelsRaw && Array.isArray(labelsRaw.rows) ? labelsRaw.rows : (Array.isArray(labelsRaw) ? labelsRaw : null)

const cardsAudit = scoreWrittenCards({ cards: ledger.cards, pointsById, rawLookup: rawTextOf, verdicts })
const review = buildReviewQueue({ cards: ledger.cards, pointsById, rawLookup: rawTextOf, verdicts })
const pr = labels ? computeConfusion(labels, { sampleNote: (labelsRaw && labelsRaw.source) || '' }) : null

// ---------- 4. 24h / gap（维持 H398 口径） ----------
const since = Date.now() - 24 * 3600 * 1000
let daily = { windowHours: 24, since: new Date(since).toISOString(), worth: 0, newCards: 0, autoCards: 0, mainCards: 0, alert: false, level: 'ok', reason: '', samples: [] }
const autoRe = /^(goal_round|system-reminder|Objective|Round:|Continue working|Current runtime context|Updated instructions|The available skill catalog|\[SCHEDULE REMINDER|Agent .* sent a message|Background subagent)/i
function humanMessagesSince(cutoff) {
  const out = []
  const files = fs.existsSync(rawDir) ? fs.readdirSync(rawDir).filter((f) => f.endsWith('.jsonl')).sort() : []
  for (const f of files) {
    for (const ln of fs.readFileSync(path.join(rawDir, f), 'utf8').split(/\r?\n/)) {
      if (!ln.trim()) continue
      try {
        const r = JSON.parse(ln)
        if (r.who !== 'user') continue
        const at = Number(r.at) || 0
        const t = String(r.text || '').trim()
        if (at < cutoff || !t || autoRe.test(t)) continue
        out.push({ file: f, at, text: t })
      } catch {}
    }
  }
  return out
}
try {
  const human = humanMessagesSince(since)
  daily.worth = human.filter((h) => h.text.length >= 12).length
  // 隐私：报告不落 raw 原话，只留 file/at/len（H414 老字段 text 去掉）
  daily.samples = human.filter((h) => h.text.length >= 12).slice(0, 5).map((h) => ({ file: h.file, at: h.at, len: h.text.length }))
  const cardAt = (p) => Number(p.learnedAt || p.addedAt || p.born || 0)
  const fresh = points.filter((p) => cardAt(p) >= since && !p.dead)
  daily.newCards = fresh.length
  daily.autoCards = fresh.filter((p) => autoIds.has(Number(p.id))).length
  daily.mainCards = fresh.length - daily.autoCards
  if (daily.worth > 0 && daily.newCards === 0) {
    daily.alert = true; daily.level = 'warn'; daily.reason = '24h 内有 ' + daily.worth + ' 条 worth 真人话，但 0 张新卡（自动/主模型都没出）'
  } else if (daily.worth > 0 && daily.autoCards === 0) {
    daily.alert = true; daily.level = 'warn'; daily.reason = '24h 内有 ' + daily.worth + ' 条 worth 真人话，但是 0 张自动卡（主模型出了 ' + daily.mainCards + ' 张）'
  }
} catch {}

let gap = { rawDir, humanAfterLastCard: 0, worth: 0, samples: [] }
try {
  const lastCardAt = points.reduce((m, p) => Math.max(m, Number(p.learnedAt || p.born || 0)), 0)
  const human = humanMessagesSince(lastCardAt + 1)
  gap.humanAfterLastCard = human.length
  gap.worth = human.filter((h) => h.text.length >= 12).length
  gap.samples = human.filter((h) => h.text.length >= 12).slice(0, 5).map((h) => ({ file: h.file, at: h.at, len: h.text.length }))
} catch {}

// ---------- 5. 回执状态（单槽 + 持久 JSONL + heartbeat） ----------
let state = { dir: stateDir, receiptFiles: [], receiptLogs: [], failFiles: [], failLogs: [], heartbeat: null }
try {
  if (fs.existsSync(stateDir)) {
    for (const f of fs.readdirSync(stateDir)) {
      if (/^auto-receipt-.*\.json$/.test(f)) {
        try { const j = JSON.parse(fs.readFileSync(path.join(stateDir, f), 'utf8')); state.receiptFiles.push({ file: f, at: j.at || null, n: (j.cards || []).length, cards: (j.cards || []).map((c) => ({ id: c.id, title: c.title })) }) } catch {}
      } else if (/^auto-receipts-.*\.jsonl$/.test(f)) {
        const arr = fs.readFileSync(path.join(stateDir, f), 'utf8').split(/\r?\n/).filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
        state.receiptLogs.push({ file: f, n: arr.length, last: arr[arr.length - 1] || null, entries: arr.map((x) => ({ at: x.at || null, sea: x.sea || '', cards: (x.cards || []).map((c) => ({ id: c.id, title: c.title })) })) })
      } else if (/^auto-fail-.*\.json$/.test(f)) {
        try { const j = JSON.parse(fs.readFileSync(path.join(stateDir, f), 'utf8')); state.failFiles.push({ file: f, at: j.at || null, why: j.why || '' }) } catch {}
      } else if (/^auto-fails-.*\.jsonl$/.test(f)) {
        const arr = fs.readFileSync(path.join(stateDir, f), 'utf8').split(/\r?\n/).filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
        state.failLogs.push({ file: f, n: arr.length, last: arr[arr.length - 1] || null })
      }
    }
  }
  const hbp = path.join(dshDir, 'autoextract-heartbeat.json')
  if (fs.existsSync(hbp)) {
    try { const hb = JSON.parse(fs.readFileSync(hbp, 'utf8')); state.heartbeat = { at: hb.at || null, local: hb.at ? localTime(hb.at) : '', sid: hb.sid || '', skipped: hb.skipped || '', extracted: hb.extracted ?? null, written: hb.written ?? null, writeFailed: hb.writeFailed ?? null, err: hb.err || '' } } catch {}
  }
} catch {}

// ---------- 6. 告警汇总（窗口级 + 逐日 + 24h + 最近 10 次） ----------
const lastCalls = ledger.calls.slice(-10).map((c) => ({ t: c.t, local: localTime(c.t), n: c.n, reason: c.reason, written: c.written, pinned: ledReasonLabel(c) }))
function ledReasonLabel(c) { return c.reasonInferred ? c.reason + '(推断)' : c.reason }
const lastDay = ledger.byDay.length ? ledger.byDay[ledger.byDay.length - 1] : null
const current = {
  last10Calls: { calls: lastCalls.length, n0: lastCalls.filter((c) => c.n === 0).length, written: lastCalls.reduce((a, c) => a + c.written, 0), items: lastCalls },
  lastDay: lastDay ? { day: lastDay.day, calls: lastDay.calls, writtenCards: lastDay.writtenCards, alerts: lastDay.alerts } : null,
  daily24h: { alert: daily.alert, level: daily.level, reason: daily.reason },
}
const alertSummary = {
  thresholds: { ...AUTO_ALERT_THRESHOLDS },
  window: ledger.alerts,
  faultWarnings: ledger.alerts.filter((a) => a.level === 'warn' && ['abnormal-empty-streak', 'parse-fail-streak', 'zero-write-days'].includes(a.code)),
  volumeWarnings: ledger.alerts.filter((a) => a.level === 'warn' && ['consecutive-empty', 'zero-write-call-streak'].includes(a.code)),
  infos: ledger.alerts.filter((a) => a.level === 'info'),
  daily24h: daily.alert ? [{ level: 'warn', code: '24h-worth-zero', title: '24h 自动写巡检', value: daily.worth, threshold: 1, detail: daily.reason }] : [],
  current,
}

// ---------- 7. 20 条验收集（若已生成） ----------
let verificationSet = null
const vsFile = path.join(REPO, 'experiments', 'tp2-11-autoextract', 'verification-eval.json')
if (fs.existsSync(vsFile)) {
  try { verificationSet = JSON.parse(fs.readFileSync(vsFile, 'utf8')) } catch {}
}

// ---------- 8. 验收清单 ----------
const newCards = cardsAudit.postfix
const old15 = review.summary.old15
const acceptance = [
  {
    item: '自动写按窗口 P/R 有数（混淆矩阵 + 分母 + 分类桶）',
    status: pr && pr.n > 0 ? 'done' : 'missing',
    evidence: pr ? `窗口 ${ledger.window.firstCallLocal} ~ ${ledger.window.lastCallLocal}；样本 n=${pr.n}（应写 ${pr.worth} / 不应写 ${pr.notWorth}）；混淆矩阵 TP=${pr.confusion.tp} FP=${pr.confusion.fp} FN=${pr.confusion.fn} TN=${pr.confusion.tn}；自动写 P=${pr.precision} R=${pr.recall}（Wilson R ${pr.recallWilson?.lo}~${pr.recallWilson?.hi}）；自动写机会内 R=${pr.recallAutoResponsible}（${pr.confusion.tp}/${pr.autoResponsible}）；全路径覆盖=${pr.anyPathRecall}（${pr.anyPathCovered}/${pr.worth}）；卡片级写对=${cardsAudit.summary.correct}/${cardsAudit.summary.n}` : '缺人工标注样本',
    note: '样本为固定种子分层抽样（101 条），人工标注；另附 20 条历史验收集（多为 0.7.7 前，仅供对照）。',
  },
  {
    item: '连续空/解析 0 告警',
    status: 'partial',
    evidence: `引擎已实现（阈值 ${JSON.stringify(AUTO_ALERT_THRESHOLDS)}）；窗口内故障型告警：异常空最长 ${ledger.streaks.abnormalMax}、解析 0 最长 ${ledger.streaks.parseFailMax}、连续零写入天 ${ledger.zeroWrite.maxConsecutiveZeroWriteDays}（均未触发）；体量型告警：连续 n=0 最长 ${ledger.streaks.emptyNMax}（${ledger.streaks.emptyNPeakDay}）、连续调用零写入最长 ${ledger.streaks.zeroWriteCallMax}（${ledger.streaks.zeroWriteCallPeakDay}）；24h 巡检=${daily.alert ? '告警' : '正常'}`,
    note: '告警在 CLI/JSON/看板可见；注入/面板“上屏”未改（红线不动 inject.js），这一半待 lead 决定。',
  },
  {
    item: '新自动卡 0「用户」开头 / 0 core / 引文支撑 100%',
    status: newCards.userPrefix === 0 && newCards.core === 0 && newCards.quoteGroundedRate === 1 ? 'done' : 'fail',
    evidence: `修复分界=#${cardsAudit.postfixFromId}（最后一张「用户」卡 #1099 在 12-28 17:04；#1100 起为新）；新卡 n=${newCards.n}：用户开头 ${newCards.userPrefix}、core ${newCards.core}、逐字引文 ${newCards.quoteGrounded}/${newCards.n}=${newCards.quoteGroundedRate}；但日期失实 ${newCards.dateErrors}/${newCards.n}=${newCards.dateErrorRate}（全部写成 2026-12-27），严格写对 ${newCards.correct}/${newCards.n}=${newCards.strictPrecision}`,
    note: '“新”按实际结果分界（修复前 34 张 #1049–#1099；修复后 35 张 #1100–#1218）。日期臆造是新发现的缺陷（buildPrompt 没给日期锚）。',
  },
  {
    item: '旧 15 张只读评分并人工点选（不自动改）',
    status: old15.humanPicked === 15 ? 'done' : 'partial',
    evidence: `15/15 已只读评分：用户开头 ${old15.userPrefix}/15、core ${old15.core}/15（#1064/#1068）、失指代 ${old15.lostReference}/15（#1050）、噪声 ${old15.noise}/15（#1073/#1076/#1077）、逐字引文 ${old15.quoteGrounded}/15、引文-卡面弱重合 ${old15.quoteWeak}/15（#1050）；建议 保留 ${old15.recommend.keep || 0}/降层 ${old15.recommend.demote || 0}/待复核 ${old15.recommend.review || 0}；人工已点选 ${old15.humanPicked}/15；本次改卡 ${review.modifiedCards} 张`,
    note: '复核队列已出（含同类 legacy 19 张：1079–1087/1090–1099，用户开头 19/19、core 1 张 #1093）；humanPick 全为 null，等人工点选；未改任何卡。',
  },
  {
    item: '候选只进审核不建卡',
    status: 'conflict',
    evidence: `旧卡 34 张只进复核队列（不自动改/不删/不合并）；本次未新建任何候选卡；但产品现行是“自动写默认自动”（docs/自动写.md:36 明说没有候选确认界面/待确认队列，调研 08/16 也写“不弹窗、不排队”），与“候选只进审核不建卡”的验收字样冲突`,
    note: '需 lead/用户拍板：保持自动写（回执+撤销+事后复核）还是加预写审核队列。本次不擅自加确认队列。',
  },
  {
    item: '「少而好」',
    status: 'not-met',
    evidence: `卡片级严格写对 ${cardsAudit.summary.correct}/${cardsAudit.summary.n}=${cardsAudit.summary.strictPrecision}（W4 目标 ≥90% 未达）；内容大意对 ${cardsAudit.summary.gistOk}/${cardsAudit.summary.n}=${cardsAudit.summary.gistPrecision}；噪声 ${cardsAudit.summary.noise}/${cardsAudit.summary.n}=${cardsAudit.summary.noiseRate}；日期失实 ${cardsAudit.summary.dateErrors}/${cardsAudit.summary.n}=${cardsAudit.summary.dateErrorRate}；样本 P=${pr ? pr.precision : '-'}/R=${pr ? pr.recall : '-'}（R 目标 ≥70% 未达；自动写机会内 R=${pr ? pr.recallAutoResponsible : '-'}）`,
    note: '扣分项：日期臆造 11/69（新卡 11/35）、#1050 失指代、#1206 过推、噪声 5/69；旧 15 张里 3 张噪声。',
  },
  {
    item: '拒答率 / 零写入率（有分母）',
    status: 'done',
    evidence: `调用 ${ledger.totals.calls} 次：合法 [] ${ledger.refusal.emptyList}（${ledger.refusal.emptyListRate}，其中 193 条老 audit 无 reason 按 rawLen=2 推断）；n=0 ${ledger.refusal.noResult}（${ledger.refusal.noResultRate}）；异常空 ${ledger.refusal.abnormal}（${ledger.refusal.abnormalRate}：empty 1、parse-fail 3、timeout 1、finish-max-tokens 2）；调用层零写入 ${ledger.zeroWrite.zeroWriteCalls}/${ledger.zeroWrite.callDenominator}=${ledger.zeroWrite.callZeroWriteRate}；天窗口零写入 ${ledger.zeroWrite.zeroWriteDays}/${ledger.zeroWrite.dayDenominator}=${ledger.zeroWrite.dayZeroWriteRate}；应写未写（样本全路径）${pr ? pr.uncoveredWorth + '/' + pr.worth + '=' + pr.uncoveredRate : '-'}、自动写机会内 ${pr ? pr.uncoveredWorth + '/' + pr.autoResponsible : '-'}`,
    note: '合法 [] 占 70.2% 是“少而好”的正常形态；异常空仅 2.1%。',
  },
  {
    item: '抽取回执可查',
    status: 'done',
    evidence: `从 audit 重建回执：写卡回执 ${receipts.counts.writes} 条 / ${receipts.counts.writtenCards} 张卡（${receipts.counts.cardsInLive}/${receipts.counts.writtenCards} 在当前 live）；拦截 ${receipts.counts.blocked}（conservation-auto-stop）；失败/异常 ${receipts.counts.failures} 行 = 异常调用 ${receipts.counts.abnormalCalls}（empty ${receipts.counts.emptyCalls}/parse-fail ${receipts.counts.parseFailCalls}/timeout+finish ${receipts.counts.failedCalls}）+ llm-err ${receipts.counts.llmErrorEvents}；CLI：node scripts/autoextract-report.mjs --receipts 1049；新代码另追加 auto-receipts-<sea>.jsonl / auto-fails-<sea>.jsonl（有界 500/200 条）`,
    note: 'live 当前 state 里单槽回执为空（看过即销/已过期）；历史回执从 audit 重建。持久 JSONL 需下次重启/新写入才生效（未动 live）。',
  },
  {
    item: '审计 / 看板',
    status: 'done',
    evidence: 'scripts/autoextract-report.mjs --json + --out；experiments/tp2-11-autoextract/dashboard.html（静态看板，含 P/R、混淆矩阵、逐日、分类桶、旧卡复核队列、告警、回执）；TP2-11-验收报告.md',
    note: '看板是只读产物，不进产品运行链路。',
  },
]
const acceptanceSummary = {
  done: acceptance.filter((a) => a.status === 'done').length,
  partial: acceptance.filter((a) => a.status === 'partial').length,
  conflict: acceptance.filter((a) => a.status === 'conflict').length,
  notMet: acceptance.filter((a) => a.status === 'not-met').length,
  fail: acceptance.filter((a) => a.status === 'fail').length,
}

// ---------- 9. 输出（兼容 H398 旧字段） ----------
const counts = { calls: 0, wrote: 0, skipped: 0, errors: 0, bySkip: {}, cards: [] }
for (const r of rows) {
  if (r.k === 'auto-extract') { counts.calls++ }
  else if (r.k === 'auto-extract-skip') { counts.skipped++; const w = String(r.why || 'unknown'); counts.bySkip[w] = (counts.bySkip[w] || 0) + 1 }
  else if (r.k === 'auto-extract-write') {
    counts.wrote += Number(r.ok || 0)
    for (const x of (r.logs || [])) if (x && x.log) counts.cards.push({ at: r.t, log: String(x.log).split('\n')[0] })
  } else if (r.k === 'auto-extract-err' || r.k === 'auto-extract-llm-err') counts.errors++
}
const out = {
  at: new Date().toISOString(),
  auditPath,
  dataPath,
  auditFiles: audit.files.map((x) => ({ name: x.f, bytes: fs.statSync(x.p).size, mtime: new Date(x.mtime).toISOString() })),
  lastAutoExtract: rows.slice(-12).map((r) => { const c = { ...r }; delete c.rawPreview; delete c._file; return c }),
  summary: counts,
  summaryScope: { rows: rows.length, currentFileRows: rowsCurrent.length, note: 'summary 覆盖全部轮转 audit（H398 旧版只读当前文件）' },
  main: { total: main.total, maxId: main.maxId, nextId: main.nextId, newCards: main.newlyAdded.length, autoCards: main.autoCards, autoIds: main.autoIds, missingAutoIds: main.missingAutoIds, newlyAdded: main.newlyAdded },
  gap,
  daily,
  ledger: {
    totals: ledger.totals, refusal: ledger.refusal, zeroWrite: ledger.zeroWrite, streaks: ledger.streaks,
    thresholds: ledger.thresholds, window: ledger.window,
    byDay: ledger.byDay.map((x) => ({
      day: x.day, calls: x.calls, candidates: x.candidates, candidatesCalls: x.callsWithCandidates, okCalls: x.okCalls,
      emptyList: x.emptyList, empty: x.empty, parseFail: x.parseFail, failed: x.failed, abnormal: x.abnormal,
      skips: x.skips, skipWhy: x.skipWhy, writtenCards: x.writtenCards, cards: x.cards,
      callsWithWrite: x.callsWithWrite, zeroWriteCalls: x.zeroWriteCalls, zeroWriteCallRate: x.zeroWriteCallRate,
      zeroWriteDay: x.zeroWriteDay, llmErrors: x.llmErrors, alerts: x.alerts,
    })),
    files: { current: ledgerCurrent.totals, all: ledger.totals },
  },
  receipts: {
    counts: receipts.counts, recent: receipts.recent, failures: receipts.failures, blocked: receipts.blocked,
    writes: receipts.writes,
    state,
    queryHint: 'node scripts/autoextract-report.mjs --receipts <cardId|all|<ref>>',
  },
  cards: {
    summary: cardsAudit.summary, legacy: cardsAudit.legacy, postfix: cardsAudit.postfix,
    byCategory: cardsAudit.byCategory, byDay: cardsAudit.byDay, byDefect: cardsAudit.byDefect,
    postfixFromId: cardsAudit.postfixFromId,
    quoteWeak: cardsAudit.rows.filter((r) => r.quoteWeak).map((r) => ({ id: r.id, title: r.title, verdict: r.verdict })),
    sameSource: Object.entries(cardsAudit.rows.reduce((o, r) => { const k = r.evidenceRef ? r.evidenceRef.file + ':' + r.evidenceRef.line : ''; if (k) (o[k] = o[k] || []).push(r.id); return o }, {})).filter(([, ids]) => ids.length > 1).map(([k, ids]) => ({ ref: k, ids })),
  },
  review,
  pr,
  verificationSet,
  alerts: alertSummary,
  acceptance,
  acceptanceSummary,
  readOnly: { changed: ['data.json', 'raw', 'audit', 'cards'].map((x) => x + ': not modified') },
}

if (has('--json')) console.log(JSON.stringify(out, null, 2))
else {
  console.log('audit rows:', rows.length, '| calls:', counts.calls, '| wrote:', counts.wrote, '| skipped:', counts.skipped, '| errors:', counts.errors)
  console.log('skip reasons:', JSON.stringify(counts.bySkip))
  console.log('main:', JSON.stringify({ total: main.total, maxId: main.maxId, autoCards: main.autoCards, newCardIds: main.autoIds.slice(-5), missing: main.missingAutoIds }))
  console.log('window:', ledger.window.firstCallLocal, '~', ledger.window.lastCallLocal, '| calls', ledger.totals.calls, '| candidates', ledger.totals.candidates, '| writtenCards', ledger.totals.writtenCards)
  console.log('refusal:', JSON.stringify(ledger.refusal))
  console.log('zeroWrite:', JSON.stringify(ledger.zeroWrite))
  console.log('alerts:', JSON.stringify(ledger.alerts.map((a) => ({ level: a.level, code: a.code, value: a.value, day: a.day }))))
  if (pr) console.log('P/R:', JSON.stringify({ n: pr.n, worth: pr.worth, notWorth: pr.notWorth, confusion: pr.confusion, precision: pr.precision, recall: pr.recall, recallAutoResponsible: pr.recallAutoResponsible, anyPathRecall: pr.anyPathRecall }))
  console.log('cards:', JSON.stringify(cardsAudit.summary))
  console.log('legacy34:', JSON.stringify({ n: cardsAudit.legacy.n, strict: cardsAudit.legacy.strictPrecision, gist: cardsAudit.legacy.gistPrecision, userPrefix: cardsAudit.legacy.userPrefix, core: cardsAudit.legacy.core }))
  console.log('postfix35:', JSON.stringify({ n: cardsAudit.postfix.n, strict: cardsAudit.postfix.strictPrecision, gist: cardsAudit.postfix.gistPrecision, userPrefix: cardsAudit.postfix.userPrefix, core: cardsAudit.postfix.core, quoteGroundedRate: cardsAudit.postfix.quoteGroundedRate, dateErrors: cardsAudit.postfix.dateErrors }))
  console.log('old15 review:', JSON.stringify(review.summary.old15))
  console.log('receipts:', JSON.stringify(receipts.counts))
  console.log('acceptance:', acceptance.map((a) => a.item.slice(0, 18) + '=' + a.status).join(' | '))
  console.log('receipt query hint:', out.receipts.queryHint)
}

const defaultOut = path.join(process.cwd(), 'experiments', 'auto-write-gap', 'autoextract-report.json')
const outFile = flag('--out') ? path.resolve(process.cwd(), flag('--out')) : defaultOut
try {
  fs.mkdirSync(path.dirname(outFile), { recursive: true })
  fs.writeFileSync(outFile, JSON.stringify(out, null, 1), 'utf8')
  if (flag('--out')) { fs.mkdirSync(path.dirname(defaultOut), { recursive: true }); fs.writeFileSync(defaultOut, JSON.stringify(out, null, 1), 'utf8') }
} catch (e) { console.error('write report failed:', e && e.message) }
