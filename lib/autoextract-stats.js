/**
 * 自动写只读统计 / 抽取回执账（T-P2-11）
 * =====================================
 * 纯函数：只读传入的 audit 行 / 卡片 / 标签，不读盘、不写盘、不调模型、不改库。
 * 供 scripts/autoextract-report.mjs 与 tests/ 使用。
 *
 * 口径（与 docs/自动写.md、T-P2-11 验收一致）：
 * - 窗口：audit 里 auto-extract* 事件按本地日（UTC+8）分桶；首末事件即自动写窗口。
 * - 拒答率/空手率：auto-extract 调用返回 n=0 的比例（其中 reason=empty-list 是合法 []）。
 * - 零写入率：调用层 = 一次调用最终没写出新卡的占比；天窗口层 = 有调用但 0 新卡的天数占比；
 *   另按人工标注样本算「应写未写率」（分母是应写消息数）。
 * - P/R：人工标注样本（day:line）与自动卡覆盖的混淆矩阵；卡片级写对/写错另算。
 * - 告警：连续 n=0 / 异常空 / 解析失败 / 连续零写入调用 / 连续零写入天。
 */

const TZ_MIN = 480
export const AUTO_ALERT_THRESHOLDS = Object.freeze({
  emptyNStreak: 10,        // 连续 n=0 调用（含合法 []）
  abnormalStreak: 2,       // 连续异常空（empty/parse-fail/timeout/llm-error/finish-*）
  zeroWriteCallStreak: 10, // 连续调用一张卡都没写
  zeroWriteDays: 2,        // 连续天窗口 0 新卡
})

const ABNORMAL_REASONS = new Set(['empty', 'parse-fail', 'timeout', 'llm-error', 'no-llm', 'no-selection', 'finish-error'])

export function dayOf(t, tzMin = TZ_MIN) {
  const n = Number(t)
  if (!Number.isFinite(n)) return ''
  return new Date(n + tzMin * 60000).toISOString().slice(0, 10)
}
export function localTime(t, tzMin = TZ_MIN) {
  const n = Number(t)
  if (!Number.isFinite(n)) return ''
  return new Date(n + tzMin * 60000).toISOString().slice(0, 19).replace('T', ' ')
}
export function isAutoRow(r) { return !!r && typeof r === 'object' && String(r.k || '').startsWith('auto-extract') }

function parseCardFromLog(log) {
  const s = String(log || '')
  const m = s.match(/#(\d+)/)
  const first = s.split(/\n/)[0] || ''
  const title = first.replace(/^#\d+\s*/, '').replace(/\s*\[[^\]]*\]\s*$/, '').trim().slice(0, 80)
  return { id: m ? Number(m[1]) : 0, title }
}
function isAbnormalCall(c) {
  const r = String(c.reason || '')
  return c.ok === false || ABNORMAL_REASONS.has(r) || /^finish-/.test(r)
}
/**
 * 老版本 audit 没写 reason（12-26～12-29 共 197 条 n=0）：用 rawLen 推断：
 * rawLen=2 ↔ '[]'（合法空）；0 ↔ 空输出；>2 ↔ 解析失败。推断值标 reasonInferred。
 */
export function normalizeCallReason(r) {
  const raw = String(r.reason || '')
  const n = Number(r.n || 0)
  const rawLen = Number(r.rawLen || 0)
  if (raw) return { reason: raw, inferred: false }
  if (n > 0) return { reason: 'ok-unlabeled', inferred: false }
  if (r.ok === false) return { reason: r.finish ? 'finish-' + String(r.finish) : 'failed', inferred: false }
  if (rawLen === 2) return { reason: 'empty-list', inferred: true }
  if (rawLen === 0) return { reason: 'empty', inferred: true }
  return { reason: 'parse-fail', inferred: true }
}
/** 调用序列的连续状态 + 峰值发生在哪天。 */
function streaksOfCalls(calls) {
  const s = {
    emptyNMax: 0, emptyNCurrent: 0, emptyListMax: 0, emptyListCurrent: 0,
    abnormalMax: 0, abnormalCurrent: 0, parseFailMax: 0, parseFailCurrent: 0,
    zeroWriteCallMax: 0, zeroWriteCallCurrent: 0,
    emptyNPeakDay: '', abnormalPeakDay: '', parseFailPeakDay: '', zeroWriteCallPeakDay: '',
  }
  for (const c of calls) {
    s.emptyNCurrent = c.n === 0 ? s.emptyNCurrent + 1 : 0
    if (s.emptyNCurrent > s.emptyNMax) { s.emptyNMax = s.emptyNCurrent; s.emptyNPeakDay = c.day || '' }
    s.emptyListCurrent = c.reason === 'empty-list' ? s.emptyListCurrent + 1 : 0
    s.emptyListMax = Math.max(s.emptyListMax, s.emptyListCurrent)
    s.abnormalCurrent = c.abnormal ? s.abnormalCurrent + 1 : 0
    if (s.abnormalCurrent > s.abnormalMax) { s.abnormalMax = s.abnormalCurrent; s.abnormalPeakDay = c.day || '' }
    s.parseFailCurrent = /parse/.test(c.reason || '') ? s.parseFailCurrent + 1 : 0
    if (s.parseFailCurrent > s.parseFailMax) { s.parseFailMax = s.parseFailCurrent; s.parseFailPeakDay = c.day || '' }
    s.zeroWriteCallCurrent = c.written === 0 ? s.zeroWriteCallCurrent + 1 : 0
    if (s.zeroWriteCallCurrent > s.zeroWriteCallMax) { s.zeroWriteCallMax = s.zeroWriteCallCurrent; s.zeroWriteCallPeakDay = c.day || '' }
  }
  return s
}

/**
 * audit 行 → 自动写账本（调用 / 候选 / 写卡 / 跳过 / 失败 / 连续状态）。
 * @param {object[]} rows auto-extract* audit 行（可来自多个轮转文件）
 */
export function buildAutoExtractLedger(rows, { tzMin = TZ_MIN, thresholds = AUTO_ALERT_THRESHOLDS } = {}) {
  const list = (Array.isArray(rows) ? rows : []).filter(isAutoRow)
  const priority = (r) => r.k === 'auto-extract' ? 0 : r.k === 'auto-extract-skip' || r.k === 'auto-extract-llm-err' || r.k === 'auto-extract-selftest' || r.k === 'auto-extract-boundary-skip' ? 1 : r.k === 'auto-extract-write-ops' ? 2 : 3
  const sorted = list.map((r, i) => ({ r, i })).sort((a, b) => (Number(a.r.t || 0) - Number(b.r.t || 0)) || (priority(a.r) - priority(b.r)) || (a.i - b.i)).map((x) => x.r)

  const calls = []
  const skips = []
  const llerrs = []
  const boundarySkips = []
  const writeEvents = []
  const writeOps = []
  const orphans = []
  let cur = null
  for (const r of sorted) {
    if (r.k === 'auto-extract') {
      const nr = normalizeCallReason(r)
      cur = {
        t: Number(r.t || 0), day: dayOf(r.t, tzMin), sea: String(r.sea || ''), n: Number(r.n || 0), ok: r.ok !== false,
        reason: nr.reason, reasonRaw: String(r.reason || ''), reasonInferred: nr.inferred,
        rawLen: Number(r.rawLen || 0), attempts: Number(r.attempts || 0), finish: String(r.finish || ''),
        ref: String(r.ref || ''), msgId: String(r.msgId || ''), userHash: String(r.userHash || ''),
        abnormal: isAbnormalCall(r), writes: [], written: 0, cards: [], blocked: 0,
        skippedDup: 0, skippedThread: 0, superseded: 0,
      }
      cur.abnormal = isAbnormalCall({ ...cur, ok: r.ok !== false })
      calls.push(cur)
    } else if (r.k === 'auto-extract-skip') {
      const ev = { t: Number(r.t || 0), day: dayOf(r.t, tzMin), sea: String(r.sea || ''), why: String(r.why || 'unknown'), sid: String(r.sid || '') }
      skips.push(ev)
    } else if (r.k === 'auto-extract-llm-err') {
      llerrs.push({ t: Number(r.t || 0), day: dayOf(r.t, tzMin), sea: String(r.sea || ''), err: String(r.err || '').slice(0, 120), reason: String(r.reason || '') })
    } else if (r.k === 'auto-extract-boundary-skip') {
      boundarySkips.push({ t: Number(r.t || 0), day: dayOf(r.t, tzMin), category: String(r.category || ''), n: Number(r.n || 1) })
    } else if (r.k === 'auto-extract-write-ops') {
      writeOps.push({ t: Number(r.t || 0), day: dayOf(r.t, tzMin), n: Number(r.n || 0), outcomes: r.outcomes || {}, errors: Number(r.errors || 0) })
    } else if (r.k === 'auto-extract-write') {
      const logs = Array.isArray(r.logs) ? r.logs : []
      const cards = []
      const blockedLogs = []
      for (const x of logs) {
        if (!x) continue
        const c = parseCardFromLog(x.log)
        // 兼容旧测试/旧日志：logs[].ok 缺省视为成功，只有显式 ok:false 或没有 #id 才算被拦。
        const okFlag = x.ok === undefined ? true : x.ok === true
        if (okFlag && c.id > 0) cards.push(c)
        else blockedLogs.push(String(x.log || '').slice(0, 140))
      }
      const ev = {
        t: Number(r.t || 0), day: dayOf(r.t, tzMin), sea: String(r.sea || ''), sid: String(r.sid || ''),
        n: Number(r.n || 0), ok: Number(r.ok || 0), skippedDup: Number(r.skippedDup || 0), skippedThread: Number(r.skippedThread || 0),
        superseded: Number(r.superseded || 0), cards, blockedLogs,
      }
      writeEvents.push(ev)
      if (cur && ev.t >= cur.t - 2000) {
        cur.writes.push(ev)
        cur.written += cards.length
        cur.cards.push(...cards)
        cur.blocked += blockedLogs.length
        cur.skippedDup += ev.skippedDup
        cur.skippedThread += ev.skippedThread
        cur.superseded += ev.superseded
      } else {
        orphans.push(ev)
      }
    }
  }

  // 按天
  const dayMap = new Map()
  const dayOfRow = (t) => dayOf(t, tzMin)
  const blankDay = (d) => ({
    day: d, calls: 0, candidates: 0, callsWithCandidates: 0, okCalls: 0, emptyList: 0, empty: 0, parseFail: 0,
    timeout: 0, finishErrors: 0, failed: 0, abnormal: 0, okUnlabeled: 0, skips: 0, skipWhy: {},
    writeEvents: 0, writeEventOk: 0, writtenCards: 0, blockedWrites: 0, boundarySkips: 0, llmErrors: 0,
    callsWithWrite: 0, zeroWriteCalls: 0, zeroWriteDay: false, cards: [],
  })
  const day = (d) => { if (!dayMap.has(d)) dayMap.set(d, blankDay(d)); return dayMap.get(d) }
  for (const c of calls) {
    const x = day(c.day)
    x.calls++; x.candidates += c.n
    if (c.n > 0) x.callsWithCandidates++
    if (c.ok) x.okCalls++
    const reason = c.reason
    if (reason === 'empty-list') x.emptyList++
    else if (reason === 'empty') x.empty++
    else if (/parse/.test(reason)) x.parseFail++
    else if (reason === 'timeout') x.timeout++
    else if (/^finish-/.test(reason)) x.finishErrors++
    else if (reason === 'ok-unlabeled') x.okUnlabeled++
    if (c.ok === false) x.failed++
    if (c.abnormal) x.abnormal++
    x.writeEvents += c.writes.length
    x.writeEventOk += c.writes.filter((w) => w.cards.length > 0).length
    x.writtenCards += c.written
    x.blockedWrites += c.blocked
    x.cards.push(...c.cards.map((k) => k.id))
    if (c.written > 0) x.callsWithWrite++
    else x.zeroWriteCalls++
  }
  for (const s of skips) { const x = day(s.day); x.skips++; x.skipWhy[s.why] = (x.skipWhy[s.why] || 0) + 1 }
  for (const b of boundarySkips) { const x = day(b.day); x.boundarySkips++ }
  for (const e of llerrs) { const x = day(e.day); x.llmErrors++ }
  for (const w of orphans) { const x = day(w.day); x.writeEvents++; x.writtenCards += w.cards.length; x.cards.push(...w.cards.map((k) => k.id)); if (w.cards.length) x.writeEventOk++ }

  const byDay = [...dayMap.values()].sort((a, b) => a.day.localeCompare(b.day)).map((x) => {
    x.zeroWriteDay = x.calls > 0 && x.writtenCards === 0
    x.cards = [...new Set(x.cards)]
    // 逐日告警（用当天的调用重建连续状态；跨天不断开的告警另由窗口级 alerts 覆盖）
    const dayCalls = calls.filter((c) => c.day === x.day)
    const ds = streaksOfCalls(dayCalls)
    x.streaks = ds
    x.alerts = computeAutoExtractAlerts({
      streaks: ds,
      totals: { llmErrors: x.llmErrors, failed: x.failed },
      zeroWrite: { maxConsecutiveZeroWriteDays: x.zeroWriteDay ? 1 : 0 },
    })
    return x
  })

  // 汇总
  const allCards = new Map()
  for (const c of calls) for (const k of c.cards) if (!allCards.has(k.id)) allCards.set(k.id, { id: k.id, title: k.title, at: c.t, day: c.day })
  for (const w of orphans) for (const k of w.cards) if (!allCards.has(k.id)) allCards.set(k.id, { id: k.id, title: k.title, at: w.t, day: w.day })

  const sum = (fn) => byDay.reduce((a, x) => a + Number(fn(x) || 0), 0)
  const totalCalls = calls.length
  const candidates = sum((x) => x.candidates)
  const writtenCards = sum((x) => x.writtenCards)
  const writeEventOk = sum((x) => x.writeEventOk)
  const zeroWriteCalls = sum((x) => x.zeroWriteCalls)
  const activeDays = byDay.filter((x) => x.calls > 0).length
  const zeroWriteDays = byDay.filter((x) => x.zeroWriteDay).length

  // 连续状态（按调用顺序）
  const streaks = streaksOfCalls(calls)
  // 连续零写入天（只数有调用的天）
  let zDayMax = 0, zDayCur = 0
  for (const x of byDay) {
    if (x.calls <= 0) continue
    zDayCur = x.zeroWriteDay ? zDayCur + 1 : 0
    zDayMax = Math.max(zDayMax, zDayCur)
  }

  const totals = {
    calls: totalCalls, candidates, callsWithCandidates: sum((x) => x.callsWithCandidates), okCalls: sum((x) => x.okCalls),
    emptyList: sum((x) => x.emptyList), empty: sum((x) => x.empty), parseFail: sum((x) => x.parseFail), timeout: sum((x) => x.timeout),
    finishErrors: sum((x) => x.finishErrors), failed: sum((x) => x.failed), abnormal: sum((x) => x.abnormal),
    okUnlabeled: sum((x) => x.okUnlabeled),
    skips: skips.length, skipWhy: skips.reduce((o, s) => { o[s.why] = (o[s.why] || 0) + 1; return o }, {}),
    writeEvents: writeEvents.length + orphans.length, writeEventOk, writtenCards,
    uniqueWrittenCards: allCards.size, blockedWrites: writeEvents.reduce((a, w) => a + w.blockedLogs.length, 0),
    boundarySkips: boundarySkips.length, llmErrors: llerrs.length, writeOpsEvents: writeOps.length,
    callsWithWrite: sum((x) => x.callsWithWrite), zeroWriteCalls,
    daysWithCalls: activeDays, zeroWriteDays,
    reasonsInferred: calls.filter((c) => c.reasonInferred).length,
  }
  const rate = (a, n) => n > 0 ? Number((a / n).toFixed(4)) : null
  const refusal = {
    denominator: totalCalls,
    emptyList: totals.emptyList, emptyListRate: rate(totals.emptyList, totalCalls),
    emptyListInferred: calls.filter((c) => c.reason === 'empty-list' && c.reasonInferred).length,
    noResult: totalCalls - totals.callsWithCandidates, noResultRate: rate(totalCalls - totals.callsWithCandidates, totalCalls),
    abnormal: totals.abnormal, abnormalRate: rate(totals.abnormal, totalCalls),
    failed: totals.failed, failedRate: rate(totals.failed, totalCalls),
    parseFail: totals.parseFail, parseFailRate: rate(totals.parseFail, totalCalls),
    empty: totals.empty, emptyRate: rate(totals.empty, totalCalls),
    llmErrors: totals.llmErrors,
    note: '拒答/空手率口径：empty-list=合法 []（少而好，12-26～12-29 的 193 条无 reason 行按 rawLen=2 推断为 []）；异常空=empty/parse-fail/timeout/llm-error/finish-*；n=0=empty-list+异常空',
  }
  const zeroWrite = {
    callDenominator: totalCalls,
    callsWithWrite: totals.callsWithWrite, zeroWriteCalls: totals.zeroWriteCalls,
    callZeroWriteRate: rate(totals.zeroWriteCalls, totalCalls),
    dayDenominator: activeDays, zeroWriteDays: totals.zeroWriteDays,
    dayZeroWriteRate: rate(totals.zeroWriteDays, activeDays),
    maxConsecutiveZeroWriteDays: zDayMax,
    maxConsecutiveZeroWriteCalls: streaks.zeroWriteCallMax,
    cardsPerWriteCall: totals.callsWithWrite > 0 ? Number((totals.writtenCards / totals.callsWithWrite).toFixed(2)) : null,
  }
  const ledger = {
    totals, refusal, zeroWrite, streaks,
    thresholds: { ...thresholds },
    byDay: byDay.map((x) => ({ ...x, emptyListRate: rate(x.emptyList, x.calls), zeroWriteCallRate: rate(x.zeroWriteCalls, x.calls) })),
    window: {
      firstCallAt: calls.length ? calls[0].t : null, lastCallAt: calls.length ? calls[calls.length - 1].t : null,
      firstCallLocal: calls.length ? localTime(calls[0].t, tzMin) : '', lastCallLocal: calls.length ? localTime(calls[calls.length - 1].t, tzMin) : '',
      firstWriteAt: writeEvents.length ? Math.min(...writeEvents.map((w) => w.t)) : null,
      lastWriteAt: writeEvents.length ? Math.max(...writeEvents.map((w) => w.t)) : null,
    },
    calls, writeEvents, skips, llerrs, orphans,
    cards: [...allCards.values()].sort((a, b) => a.id - b.id),
  }
  ledger.alerts = computeAutoExtractAlerts(ledger, { thresholds })
  return ledger
}

/** 连续空/解析 0/零写入 告警。返回 {level, code, title, value, threshold, detail}[]；不抛。 */
export function computeAutoExtractAlerts(ledger, { thresholds = AUTO_ALERT_THRESHOLDS } = {}) {
  const alerts = []
  if (!ledger || !ledger.streaks) return alerts
  const s = ledger.streaks
  const t = { ...AUTO_ALERT_THRESHOLDS, ...thresholds }
  const push = (level, code, title, value, threshold, detail, day = '') => alerts.push({ level, code, title, value, threshold, day, detail: String(detail || '') })
  if (s.abnormalMax >= t.abnormalStreak) {
    push('warn', 'abnormal-empty-streak', '自动写连续异常空/解析失败', s.abnormalMax, t.abnormalStreak,
      '连续 ' + s.abnormalMax + ' 次 auto-extract 异常空（empty/parse-fail/timeout/llm-error/finish-*）；查模型/超时/解析，别静默', s.abnormalPeakDay)
  }
  if (s.parseFailMax >= 2) {
    push('warn', 'parse-fail-streak', '自动写连续解析 0', s.parseFailMax, 2, '连续 ' + s.parseFailMax + ' 次解析不出 JSON；看 audit rawPreview', s.parseFailPeakDay)
  }
  if (s.emptyNMax >= t.emptyNStreak) {
    push('warn', 'consecutive-empty', '自动写连续 n=0（含合法 []）', s.emptyNMax, t.emptyNStreak,
      '最长连续 ' + s.emptyNMax + ' 次调用抽出 0 条（其中合法 [] 也计）；需结合应写样本判断是“真没料”还是“抽不出”', s.emptyNPeakDay)
  }
  if (s.zeroWriteCallMax >= t.zeroWriteCallStreak) {
    push('warn', 'zero-write-call-streak', '自动写连续调用零写入', s.zeroWriteCallMax, t.zeroWriteCallStreak,
      '最长连续 ' + s.zeroWriteCallMax + ' 次调用最终没写出新卡', s.zeroWriteCallPeakDay)
  }
  const zDays = ledger.zeroWrite ? ledger.zeroWrite.maxConsecutiveZeroWriteDays : 0
  if (zDays >= t.zeroWriteDays) {
    push('warn', 'zero-write-days', '自动写连续天窗口零写入', zDays, t.zeroWriteDays, '连续 ' + zDays + ' 个有调用的天窗口 0 新卡；对标 13 天静默 0 写入')
  }
  if (ledger.totals && ledger.totals.llmErrors > 0) {
    push('info', 'llm-errors', '自动写 LLM 错误', ledger.totals.llmErrors, 1, '窗口内出现 ' + ledger.totals.llmErrors + ' 次 auto-extract-llm-err（失败回执已落 auto-fails-*.jsonl）')
  }
  if (ledger.totals && ledger.totals.failed > 0) {
    push('info', 'failed-calls', '自动写失败调用', ledger.totals.failed, 1, '窗口内 ' + ledger.totals.failed + ' 次自动提取调用 ok=false')
  }
  return alerts
}

/* ------------------------------------------------------------------ *
 * 卡片审计 / 旧卡复核
 * ------------------------------------------------------------------ */
export function normalizeText(s) {
  return String(s || '').replace(/\s+/g, '').replace(/[，。！？；：、,.!?;:"'“”‘’（）()\[\]【】《》<>]/g, '')
}
/** 引文是否逐字落在原话里（空白/标点归一后连续子串）。 */
export function quoteGrounded(quote, rawText) {
  const q = normalizeText(quote)
  if (!q || q.length < 2) return null
  if (!rawText) return false
  return normalizeText(rawText).includes(q)
}
/** 引文对卡面（标题+正文）的支撑：共享实词二元组数 / 引文长度。 */
export function quoteClaimSupport(quote, cardText) {
  const STOP_CH = new Set([...'的了是在我你他她它们这那一个有和就都也还要会能可让把被给为对从与及或但而因所之其上下里中等吗呢啊吧呀嘛哦嗯得地着过很太最更再又才只已没无非未请别不'])
  const grams = (s) => {
    const x = normalizeText(s).toLowerCase(); const cs = [...x]; const out = new Set()
    for (let i = 0; i < cs.length - 1; i++) {
      if (STOP_CH.has(cs[i]) || STOP_CH.has(cs[i + 1])) continue
      out.add(cs[i] + cs[i + 1])
    }
    return out
  }
  const A = grams(quote); const B = grams(cardText)
  const qn = normalizeText(quote)
  if (!A.size) return { shared: 0, quoteLen: qn.length, weak: true }
  let shared = 0
  for (const x of A) if (B.has(x)) shared++
  return { shared, quoteLen: qn.length, weak: shared === 0 || qn.length < 6 }
}
function cardCore(p) { return !!(p && (p.core === true || p.layer === 'core')) }
function cardUserPrefix(p) { return /^用户/.test(String((p && p.text) || '')) }
function cardText(p) { return String((p && p.title) || '') + ' ' + String((p && p.text) || '') }

/**
 * 写出去自动卡的逐卡审计（与人工裁决表 verdicts 合并）。
 * verdicts: { meta:{ old15:[], legacy34:[], postfixFromId:1100 }, cards:{ [id]: {verdict, defects, note, recommend} } }
 */
export function scoreWrittenCards({ cards = [], pointsById = new Map(), rawLookup = null, verdicts = null } = {}) {
  const vmeta = (verdicts && verdicts.meta) || {}
  const vcards = (verdicts && verdicts.cards) || {}
  const postfixFromId = Number(vmeta.postfixFromId || 1100)
  const rows = []
  for (const c of cards) {
    const p = pointsById.get(Number(c.id)) || c
    const ref = (p && p.evidenceRef) || null
    const rawText = ref && rawLookup ? rawLookup(ref.file, ref.line) : ''
    const quote = String((ref && ref.quote) || (p && p.sourceQuote) || '')
    const qg = quoteGrounded(quote, rawText)
    const qs = quoteClaimSupport(quote, cardText(p))
    const v = vcards[String(c.id)] || {}
    const defects = Array.isArray(v.defects) ? v.defects.slice() : []
    const verdict = v.verdict || 'unreviewed'
    rows.push({
      id: Number(c.id), title: String((p && p.title) || ''), day: ref && ref.file ? String(ref.file).slice(0, 10) : '',
      learnedAt: Number((p && p.learnedAt) || 0), local: localTime((p && p.learnedAt) || 0),
      writer: String((p && p.writer) || ''), layer: String((p && p.layer) || ''), core: cardCore(p),
      userPrefix: cardUserPrefix(p), kind: String((p && p.kind) || ''), category: Array.isArray(p && p.category) ? p.category : [],
      evidenceRef: ref ? { file: ref.file, line: ref.line, quote } : null,
      quotePresent: !!quote, quoteGrounded: qg, quoteClaimShared: qs.shared, quoteWeak: qs.weak,
      verdict, defects, note: String(v.note || ''),
      // 日期错但内容/归属/指代都对的算 dateOnlyWrong；其余 wrong（失指代/过度推断/编造）算内容错
      dateOnlyWrong: verdict === 'wrong' && defects.includes('date-wrong')
        && !defects.some((d) => ['lost-reference', 'over-inference', 'fabrication', 'misattribution', 'factual-error'].includes(d)),
      postfix: Number(c.id) >= postfixFromId,
    })
  }
  const n = rows.length
  const count = (fn) => rows.filter(fn).length
  const rate = (a, d) => d > 0 ? Number((a / d).toFixed(4)) : null
  const summarize = (list) => {
    const m = list.length
    const c = (fn) => list.filter(fn).length
    const correct = c((r) => r.verdict === 'correct')
    const noise = c((r) => r.verdict === 'noise')
    const wrong = c((r) => r.verdict === 'wrong')
    const unreviewed = c((r) => r.verdict === 'unreviewed')
    const dateErr = c((r) => r.defects.includes('date-wrong'))
    const dateOnly = c((r) => r.dateOnlyWrong)
    const wrongContent = wrong - dateOnly
    const gistOk = m - wrongContent
    return {
      n: m, correct, noise, wrong, unreviewed, dateErrors: dateErr, dateOnlyWrong: dateOnly, wrongContent,
      gistOk,
      strictPrecision: rate(correct, m),            // 写对（内容对+日期对+非噪声）
      gistPrecision: rate(gistOk, m),               // 内容大意对（含日期错/噪声）
      memoryWorthyRate: rate(correct + dateOnly, m), // 若是记忆点且改掉日期就算对
      contentAccurateRate: rate(correct + noise, m), // 内容准确（含噪声，不含日期错）
      noiseRate: rate(noise, m),
      dateErrorRate: rate(dateErr, m),
      wrongRate: rate(wrong, m),
      userPrefix: c((r) => r.userPrefix), core: c((r) => r.core),
      quotePresent: c((r) => r.quotePresent), quoteGrounded: c((r) => r.quoteGrounded === true),
      quoteGroundedRate: rate(c((r) => r.quoteGrounded === true), m),
      quoteWeak: c((r) => r.quoteWeak === true),
    }
  }
  const byCategory = {}
  for (const r of rows) {
    const tag = (r.category && r.category.length ? r.category[0] : '未分类')
    byCategory[tag] = byCategory[tag] || []
    byCategory[tag].push(r)
  }
  const byDay = {}
  for (const r of rows) { const d = r.day || 'unknown'; (byDay[d] = byDay[d] || []).push(r) }
  const byDefect = {}
  for (const r of rows) for (const d of r.defects) byDefect[d] = (byDefect[d] || 0) + 1
  return {
    n, rows, summary: summarize(rows),
    legacy: summarize(rows.filter((r) => !r.postfix)),
    postfix: summarize(rows.filter((r) => r.postfix)),
    byCategory: Object.fromEntries(Object.entries(byCategory).map(([k, v]) => [k, summarize(v)])),
    byDay: Object.fromEntries(Object.entries(byDay).sort().map(([k, v]) => [k, summarize(v)])),
    byDefect,
    postfixFromId,
  }
}

/**
 * 旧卡复核队列（只读）：给 15 张旧自动卡 + 同类 legacy 补卡逐张打分/建议；人工裁决位保持 null。
 */
export function buildReviewQueue({ cards = [], pointsById = new Map(), rawLookup = null, verdicts = null } = {}) {
  const vmeta = (verdicts && verdicts.meta) || {}
  const vcards = (verdicts && verdicts.cards) || {}
  const old15 = (Array.isArray(vmeta.old15) ? vmeta.old15 : []).map(Number)
  const legacy34 = (Array.isArray(vmeta.legacy34) ? vmeta.legacy34 : old15).map(Number)
  const mk = (id, group) => {
    const p = pointsById.get(Number(id))
    if (!p) return {
      id: Number(id), group, missing: true, title: '', text: '', day: '', local: '', writer: '', layer: '', core: false,
      userPrefix: false, kind: '', category: [], evidenceRef: null, quoteGrounded: null, quoteClaimShared: 0, quoteWeak: false,
      verdict: 'unreviewed', defects: [], note: 'live 中未找到该卡', recommend: 'review', recommendWhy: '卡不在 live（可能已删/改 id），人工核对', humanPick: null,
    }
    const ref = p.evidenceRef || null
    const rawText = ref && rawLookup ? rawLookup(ref.file, ref.line) : ''
    const quote = String((ref && ref.quote) || p.sourceQuote || '')
    const qg = quoteGrounded(quote, rawText)
    const qs = quoteClaimSupport(quote, cardText(p))
    const v = vcards[String(id)] || {}
    const recommend = String(v.recommend || (v.verdict === 'wrong' ? 'review' : cardCore(p) ? 'demote' : v.verdict === 'noise' ? 'review' : 'keep'))
    return {
      id: Number(id), group, title: String(p.title || ''), text: String(p.text || ''), day: ref && ref.file ? String(ref.file).slice(0, 10) : '',
      local: localTime(Number(p.learnedAt || 0)), writer: String(p.writer || ''), layer: String(p.layer || ''), core: cardCore(p),
      userPrefix: cardUserPrefix(p), kind: String(p.kind || ''), category: Array.isArray(p.category) ? p.category : [],
      evidenceRef: ref ? { file: ref.file, line: ref.line, quote } : null,
      quoteGrounded: qg, quoteClaimShared: qs.shared, quoteWeak: qs.weak,
      verdict: v.verdict || 'unreviewed', defects: Array.isArray(v.defects) ? v.defects.slice() : [], note: String(v.note || ''),
      recommend, recommendWhy: String(v.recommendWhy || ''),
      humanPick: null,
    }
  }
  const oldRows = old15.map((id) => mk(id, 'old15'))
  const extraRows = legacy34.filter((id) => !old15.includes(Number(id))).map((id) => mk(id, 'legacy-extra'))
  const all = [...oldRows, ...extraRows]
  const cnt = (list, fn) => list.filter(fn).length
  const summary = (list) => ({
    n: list.length,
    userPrefix: cnt(list, (x) => x.userPrefix), core: cnt(list, (x) => x.core),
    quoteGrounded: cnt(list, (x) => x.quoteGrounded === true), quoteWeak: cnt(list, (x) => x.quoteWeak === true),
    lostReference: cnt(list, (x) => x.defects.includes('lost-reference')),
    noise: cnt(list, (x) => x.verdict === 'noise'), wrong: cnt(list, (x) => x.verdict === 'wrong'),
    dateErrors: cnt(list, (x) => x.defects.includes('date-wrong')),
    recommend: list.reduce((o, x) => { o[x.recommend] = (o[x.recommend] || 0) + 1; return o }, {}),
    humanPicked: cnt(list, (x) => x.humanPick != null),
  })
  return {
    readOnly: true, modifiedCards: 0, humanPickRequired: true,
    old15: oldRows, legacyExtra: extraRows, all,
    summary: { old15: summary(oldRows), legacyExtra: summary(extraRows), all: summary(all) },
  }
}

/* ------------------------------------------------------------------ *
 * 人工标注样本 → 混淆矩阵 / P/R / 分类桶
 * ------------------------------------------------------------------ */
export function wilson(k, n, z = 1.96) {
  if (!Number.isFinite(k) || !Number.isFinite(n) || n <= 0) return null
  const p = k / n
  const den = 1 + (z * z) / n
  const center = (p + (z * z) / (2 * n)) / den
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / den
  return { p: Number(p.toFixed(4)), lo: Number(Math.max(0, center - half).toFixed(4)), hi: Number(Math.min(1, center + half).toFixed(4)), n }
}
function covOf(l) {
  if (l && l.coverage) return String(l.coverage)
  if (l && l.autoCovered) return 'auto'
  if (l && (l.mainOrExistingCovered || l.mainCovered)) return 'main-existing'
  return 'none'
}

/**
 * 样本级混淆矩阵：实际 = 人工标 worth；预测 = 自动写是否覆盖（自动卡挂到该 raw 行/引文）。
 * 同时拆出：主模型/已有卡覆盖（auto-extract 不会跑）、自动写机会内召回、全路径覆盖。
 * labels: [{id?, day, line, worth(0/1), category, coverage:'auto'|'main-existing'|'none', ...}]
 */
export function computeConfusion(labels, { sampleNote = '' } = {}) {
  const rows = (Array.isArray(labels) ? labels : []).filter((x) => x && (x.worth === 0 || x.worth === 1 || x.worth === true || x.worth === false)).map((x) => {
    const worth = x.worth === 1 || x.worth === true
    const cov = covOf(x)
    const auto = cov === 'auto'
    const main = cov === 'main-existing'
    return { id: x.id || (x.day + ':' + x.line), day: x.day, line: x.line, worth, category: x.category || '未分类', coverage: cov, auto, main, uncovered: !auto && !main }
  })
  const n = rows.length
  const c = (fn) => rows.filter(fn).length
  const tp = c((r) => r.worth && r.auto)
  const fp = c((r) => !r.worth && r.auto)
  const fn = c((r) => r.worth && !r.auto)
  const tn = c((r) => !r.worth && !r.auto)
  const worthN = tp + fn
  const notWorthN = fp + tn
  const mainCoveredWorth = c((r) => r.worth && r.main)
  const uncoveredWorth = c((r) => r.worth && r.uncovered)
  const autoResponsible = tp + uncoveredWorth
  const anyPathCovered = tp + mainCoveredWorth
  const p = (a, b) => b > 0 ? Number((a / b).toFixed(4)) : null
  const mk = (subset) => {
    const m = subset.length
    const cc = (fn2) => subset.filter(fn2).length
    const t = cc((r) => r.worth && r.auto), f = cc((r) => !r.worth && r.auto), miss = cc((r) => r.worth && !r.auto), tn2 = cc((r) => !r.worth && !r.auto)
    const w = t + miss
    const mc = cc((r) => r.worth && r.main)
    const un = cc((r) => r.worth && r.uncovered)
    return {
      n: m, worth: w, notWorth: f + tn2, autoCovered: t + f,
      tp: t, fp: f, fn: miss, tn: tn2,
      precision: p(t, t + f), recall: p(t, w),
      mainCoveredWorth: mc, uncoveredWorth: un,
      recallAutoResponsible: p(t, t + un), anyPathRecall: p(t + mc, w),
      small: m < 10,
    }
  }
  const byCategory = {}
  for (const r of rows) (byCategory[r.category] = byCategory[r.category] || []).push(r)
  const byDay = {}
  for (const r of rows) (byDay[r.day] = byDay[r.day] || []).push(r)
  const byCoverage = { auto: rows.filter((r) => r.coverage === 'auto').length, 'main-existing': rows.filter((r) => r.coverage === 'main-existing').length, none: rows.filter((r) => r.coverage === 'none').length }
  return {
    sampleNote, n,
    worth: worthN, notWorth: notWorthN, autoCovered: tp + fp,
    confusion: { tp, fp, fn, tn },
    precision: p(tp, tp + fp), recall: p(tp, worthN), f1: (tp > 0 && (tp + fp) > 0 && (tp + fn) > 0) ? Number((2 * tp / (2 * tp + fp + fn)).toFixed(4)) : null,
    precisionWilson: wilson(tp, tp + fp), recallWilson: wilson(tp, worthN),
    mainCoveredWorth, uncoveredWorth, autoResponsible,
    recallAutoResponsible: p(tp, autoResponsible), anyPathRecall: p(tp + mainCoveredWorth, worthN),
    anyPathCovered, uncoveredRate: p(uncoveredWorth, worthN),
    byCoverage,
    byCategory: Object.fromEntries(Object.entries(byCategory).map(([k, v]) => [k, mk(v)])),
    byDay: Object.fromEntries(Object.entries(byDay).sort().map(([k, v]) => [k, mk(v)])),
    uncovered: rows.filter((r) => r.worth && r.uncovered).map((r) => ({ id: r.id, day: r.day, line: r.line, category: r.category })),
    fpRows: rows.filter((r) => !r.worth && r.auto).map((r) => ({ id: r.id, day: r.day, line: r.line, category: r.category })),
  }
}

/* ------------------------------------------------------------------ *
 * 抽取回执账：调用回执 + 写卡回执 + 失败回执（可查）
 * ------------------------------------------------------------------ */
export function buildReceipts(rows, { pointsById = new Map(), tzMin = TZ_MIN } = {}) {
  const ledger = buildAutoExtractLedger(rows, { tzMin })
  const writes = []
  const blocked = []
  let idx = 0
  for (const c of ledger.calls) {
    for (const w of c.writes) {
      const cards = w.cards.map((k) => {
        const p = pointsById.get(Number(k.id)) || null
        return {
          id: k.id, title: k.title, exists: !!p, writer: p ? String(p.writer || '') : '', layer: p ? String(p.layer || '') : '',
          userPrefix: p ? cardUserPrefix(p) : null, core: p ? cardCore(p) : null,
          evidenceRef: p && p.evidenceRef ? { file: p.evidenceRef.file, line: p.evidenceRef.line } : null,
          learnedAt: p ? Number(p.learnedAt || 0) : null,
        }
      })
      const r = {
        receiptId: 'wr-' + (++idx), at: w.t, local: localTime(w.t, tzMin), day: w.day, sea: w.sea || c.sea,
        ref: c.ref || '', msgId: c.msgId || '', userHash: c.userHash || '',
        n: w.n, ok: w.ok, cards, blockedLogs: w.blockedLogs.slice(0, 3),
        skippedDup: w.skippedDup, skippedThread: w.skippedThread, superseded: w.superseded,
      }
      writes.push(r)
      for (const x of w.blockedLogs) blocked.push({ at: w.t, local: localTime(w.t, tzMin), day: w.day, sea: w.sea || c.sea, ref: c.ref || '', log: x.slice(0, 120), kind: 'write-blocked' })
    }
  }
  const failures = []
  for (const c of ledger.calls) {
    if (c.ok === false || c.abnormal) failures.push({ at: c.t, local: localTime(c.t, tzMin), day: c.day, sea: c.sea, kind: 'extract-failed', reason: c.reason, attempts: c.attempts, finish: c.finish, ref: c.ref, msgId: c.msgId })
  }
  for (const e of ledger.llerrs) failures.push({ at: e.t, local: localTime(e.t, tzMin), day: e.day, sea: e.sea, kind: 'llm-error', reason: e.reason || 'llm-error', err: e.err })
  failures.sort((a, b) => a.at - b.at)
  const byCard = new Map()
  for (const w of writes) for (const x of w.cards) if (!byCard.has(Number(x.id))) byCard.set(Number(x.id), w)
  const query = (q) => {
    const s = String(q == null ? '' : q).trim()
    if (!s || s === 'all') return { writes, failures, blocked, total: { writes: writes.length, cards: writes.reduce((a, w) => a + w.cards.length, 0), failures: failures.length, blocked: blocked.length } }
    const num = Number(String(s).replace(/^#/, ''))
    if (Number.isFinite(num) && num > 0) {
      const w = byCard.get(num)
      return { cardId: num, receipt: w || null, found: !!w }
    }
    const hits = writes.filter((w) => w.ref === s || w.msgId === s || w.receiptId === s)
    const failHits = failures.filter((f) => f.ref === s || f.msgId === s)
    return { query: s, writes: hits, failures: failHits, found: hits.length + failHits.length > 0 }
  }
  return {
    counts: {
      writes: writes.length, writtenCards: writes.reduce((a, w) => a + w.cards.length, 0),
      cardsInLive: writes.reduce((a, w) => a + w.cards.filter((x) => x.exists).length, 0),
      blocked: blocked.length, failures: failures.length,
      abnormalCalls: failures.filter((f) => f.kind === 'extract-failed').length,
      failedCalls: failures.filter((f) => f.kind === 'extract-failed' && /^(timeout|finish-|failed|llm-error)/.test(f.reason || '')).length,
      parseFailCalls: failures.filter((f) => f.kind === 'extract-failed' && /parse/.test(f.reason || '')).length,
      emptyCalls: failures.filter((f) => f.kind === 'extract-failed' && f.reason === 'empty').length,
      llmErrorEvents: failures.filter((f) => f.kind === 'llm-error').length,
      calls: ledger.calls.length, callsWithRef: ledger.calls.filter((x) => x.ref).length,
    },
    writes, failures, blocked,
    recent: writes.slice(-10).reverse(),
    query,
  }
}
