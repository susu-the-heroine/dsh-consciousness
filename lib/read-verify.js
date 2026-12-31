/**
 * H86 · 读-证 verifier（确定性；不调 LLM）：date / old-new / conflict / attribution / support。
 * 只读 state 与既有答案；不接 tools/inject；不写库。
 * 复用 H54 hottext 的 isTimeQuestion；冲突口径：explicit 事件日 vs derived/approx 两说并列时，
 * 答案主日期须落在 explicit 事件日容差内（或同时承认两说）；只取 approx/派生侧 → 标错，不裁决。
 */
import { isDateQuestion, daysBetweenYmd, EXPLICIT_TOLERANCE_DAYS, APPROX_WINDOW_DAYS } from './person-state.js'

const clean = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim()
const pad = (n) => String(n).padStart(2, '0')
const MONTHS = { january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12, jan: 1, feb: 2, mar: 3, apr: 4, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 }
const MONTH_RE = 'January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec'

function ymd(y, m, d) { return String(y) + '-' + pad(m) + '-' + pad(d) }

/** 答案主结论：优先“结论：/Conclusion:”段；没有就最后一段。 */
export function extractConclusion(answer) {
  const raw = String(answer || '').replace(/\r\n/g, '\n').trim()
  if (!raw) return ''
  const paras = raw.split(/\n\s*\n|\n(?=\s*(?:依据|不确定|旧值|证据|证据链|Reason|Evidence))|\n(?=\s*[-*]\s)/).map((x) => x.trim()).filter(Boolean)
  for (let i = paras.length - 1; i >= 0; i--) {
    const m = paras[i].match(/^(?:结论|结论是|小结|答案|Conclusion|Answer|Verdict)\s*[：:]\s*([\s\S]+)$/i)
    if (m) return clean(m[1])
  }
  // 没有明确结论段：取最后一段（去掉“不确定/旧值”尾巴）
  let last = paras[paras.length - 1] || raw
  last = last.replace(/^(?:不确定|旧值\/冲突|旧值|冲突)\s*[：:][\s\S]*$/m, '').trim()
  return clean(last)
}

function periodRep(year, word) {
  const w = String(word || '').toLowerCase()
  if (/初|early/.test(w)) return ymd(year, 2, 15)
  if (/末|底|late/.test(w)) return ymd(year, 11, 15)
  if (/中|mid/.test(w)) return ymd(year, 7, 15)
  return ymd(year, 6, 15)
}
function seasonRep(year, word) {
  const w = String(word || '').toLowerCase()
  if (/spring/.test(w)) return ymd(year, 4, 15)
  if (/summer/.test(w)) return ymd(year, 7, 15)
  if (/fall|autumn/.test(w)) return ymd(year, 10, 15)
  return ymd(year, 1, 15)
}

/** 抽日期/期间提及；标 anchor（被说/称/推算/另一说法/based on 等引出的锚点/派生项）。 */
export function extractDateMentions(text) {
  const s = String(text || '')
  const out = []
  const add = (m, kind, precision, score, date, extra = {}) => {
    if (!date) return
    const pre = s.slice(Math.max(0, m.index - 34), m.index)
    const post = s.slice(m.index + m[0].length, m.index + m[0].length + 18)
    const anchorPre = /(?:said|says|stated|according to|based on|according|称|说|表示|记录|写于|推算|估算|据|另一说法|另一种说法|另一说)[^。；;\n]{0,24}$/i.test(pre)
    const anchorPost = /^[^。；;\n]{0,12}(?:说|称|表示|said|says|stated|记录|推算)/i.test(post)
    const approxCue = /(?:另一说法|另一种说法|另一说|推算|估算|derived|estimate)/i.test(pre + post)
    out.push({ index: m.index, end: m.index + m[0].length, text: m[0], date, kind, precision, score, anchor: anchorPre || anchorPost || approxCue, ...extra })
  }
  let m
  const reFull = /(\d{4})\s*[-/年]\s*(\d{1,2})\s*[-/月]\s*(\d{1,2})\s*日?/g
  while ((m = reFull.exec(s))) {
    const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3])
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) add({ index: m.index, 0: m[0] }, 'exact', 'day', 4, ymd(y, mo, d))
  }
  const reYM = /(\d{4})\s*年\s*(\d{1,2})\s*月/g
  while ((m = reYM.exec(s))) {
    // 跳过已是完整日期的区间
    const end = m.index + m[0].length
    if (out.some((x) => x.index <= m.index && x.end >= end)) continue
    const y = Number(m[1]), mo = Number(m[2])
    if (mo >= 1 && mo <= 12) add({ index: m.index, 0: m[0] }, 'month', 'month', 2, ymd(y, mo, 15))
  }
  const reYM2 = /(\d{4})\s*年?\s*(初|末|底|中)/g
  while ((m = reYM2.exec(s))) {
    const end = m.index + m[0].length
    if (out.some((x) => x.index <= m.index && x.end >= end)) continue
    add({ index: m.index, 0: m[0] }, 'period', 'period', 1, periodRep(Number(m[1]), m[2]))
  }
  // 英文月+日+年（Aug 13, 2023 / 13 August 2023）→ 精确到日；先于“月+年”
  const reEnDM = new RegExp('\\b(' + MONTH_RE + ')\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b', 'gi')
  while ((m = reEnDM.exec(s))) {
    const mo = MONTHS[m[1].toLowerCase()], d = Number(m[2]), y = Number(m[3])
    if (mo && d >= 1 && d <= 31) add({ index: m.index, 0: m[0] }, 'exact', 'day', 4, ymd(y, mo, d))
  }
  const reEnDM2 = new RegExp('\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(' + MONTH_RE + '),?\\s+(\\d{4})\\b', 'gi')
  while ((m = reEnDM2.exec(s))) {
    const d = Number(m[1]), mo = MONTHS[m[2].toLowerCase()], y = Number(m[3])
    if (mo && d >= 1 && d <= 31) add({ index: m.index, 0: m[0] }, 'exact', 'day', 4, ymd(y, mo, d))
  }
  const reEnM = new RegExp('\\b(' + MONTH_RE + ')\\s+(\\d{4})\\b', 'gi')
  while ((m = reEnM.exec(s))) {
    const mo = MONTHS[m[1].toLowerCase()]; const y = Number(m[2])
    if (mo) add({ index: m.index, 0: m[0] }, 'month', 'month', 2, ymd(y, mo, 15))
  }
  const reEnP = /\b(late|early|mid)\s+(\d{4})\b/gi
  while ((m = reEnP.exec(s))) {
    add({ index: m.index, 0: m[0] }, 'period', 'period', 1, periodRep(Number(m[2]), m[1]))
  }
  const reSeason = /\b(spring|summer|fall|autumn|winter)\s+(\d{4})\b/gi
  while ((m = reSeason.exec(s))) {
    add({ index: m.index, 0: m[0] }, 'season', 'period', 1, seasonRep(Number(m[2]), m[1]))
  }
  // 年份兜底（in 2022 / 2022）；已落入精确/月/期间的年份会被去重叠丢掉
  const reYear = /\b(?:in\s+)?(19\d{2}|20\d{2})\b/gi
  while ((m = reYear.exec(s))) {
    add({ index: m.index, 0: m[0] }, 'year', 'year', 0.5, ymd(Number(m[1]), 6, 15))
  }
  // 去重叠：高 score 优先，其次靠前
  out.sort((a, b) => a.index - b.index || b.score - a.score || (b.end - b.index) - (a.end - a.index))
  const picked = []
  for (const x of out) {
    if (picked.some((y) => x.index < y.end && y.index < x.end)) continue
    picked.push(x)
  }
  picked.sort((a, b) => a.index - b.index)
  return picked
}

/** 抽答案主日期（结论段内，非 anchor 优先；精确 > 月 > 期间；同级取靠前）。 */
export function extractAnswerDate(answer) {
  const conclusion = extractConclusion(answer)
  const mentions = extractDateMentions(conclusion)
  const nonAnchor = mentions.filter((x) => !x.anchor)
  const pool = (nonAnchor.length ? nonAnchor : mentions).slice().sort((a, b) => b.score - a.score || a.index - b.index)
  const main = pool[0] || null
  return { conclusion, main, mentions, nonAnchor, anchors: mentions.filter((x) => x.anchor) }
}

function sameMonth(a, b) { return String(a).slice(0, 7) === String(b).slice(0, 7) }
function withinExplicit(main, explicitDate, explicitPrecision = 'day') {
  if (!main || !explicitDate) return false
  if (main.precision === 'year') return String(main.date).slice(0, 4) === String(explicitDate).slice(0, 4)
  if (main.precision === 'month' && sameMonth(main.date, explicitDate)) return true
  if (main.precision === 'period' || main.precision === 'season') {
    // 期间/季节与 explicit 事件重叠（以 mid 日期 ±45 天粗判）
    return Math.abs(daysBetweenYmd(main.date, explicitDate)) <= 45
  }
  return Math.abs(daysBetweenYmd(main.date, explicitDate)) <= EXPLICIT_TOLERANCE_DAYS
}
function withinApprox(main, approxDate) {
  if (!main || !approxDate) return false
  return Math.abs(daysBetweenYmd(main.date, approxDate)) <= APPROX_WINDOW_DAYS
}

const NUM_RE = /\d+(?:\.\d+)?/g
function normNums(s) { return String(s || '').replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).replace(/[,，]/g, '') }
function numTokens(v) { return (normNums(v).match(NUM_RE) || []) }
function containsNum(answer, value) {
  const toks = numTokens(value)
  if (!toks.length) return false
  const a = normNums(answer)
  return toks.every((t) => a.includes(t))
}
const SUPPORT_RE = /(依据|来源|原话|记录|写于|证明|引用|口径|记忆|D\d+:\d+|#\d+|said|says|stated|according to)/i

function citationIds(answer) {
  return [...String(answer || '').matchAll(/\bD\d+:\d+\b|#\d+/g)].map((m) => m[0])
}

/**
 * 判定一条答案（offline replay；不调 LLM）。
 * @returns {{verdict:'correct'|'incorrect'|'not_applicable', checks:Array, flags:string[]}}
 */
export function verifyAnswer({ state, answer = '', question = null } = {}) {
  const q = String(question == null ? (state && state.question) || '' : question)
  const a = String(answer || '')
  const checks = []
  const add = (name, status, reason) => checks.push({ name, status, reason })
  if (!state || !Array.isArray(state.claims)) {
    return { verdict: 'not_applicable', checks: [{ name: 'state', status: 'n/a', reason: '无 state' }], flags: [] }
  }
  const dateQ = Boolean(state.dateQuestion) || isDateQuestion(q)
  const dateClaims = state.claims.filter((c) => ['event', 'relative'].includes(c.kind) && c.validFrom)
  const conflicts = state.conflicts || []
  const parsed = extractAnswerDate(a)
  const main = parsed.main

  // 1) date
  let explicitMatched = false
  if (dateClaims.length && dateQ) {
    if (!main) add('date', 'fail', '答案没有可解析的事件日期（结论：' + parsed.conclusion.slice(0, 60) + '）')
    else if (conflicts.length) {
      const exp = conflicts[0].explicit_date, approx = conflicts[0].approx_derived, anchor = conflicts[0].approx_anchor
      explicitMatched = withinExplicit(main, exp)
      if (explicitMatched) {
        add('date', 'pass', '主日期 ' + main.date + '（' + main.kind + '）匹配 explicit 事件 ' + exp + '；约 ' + main.precision)
      } else if (withinApprox(main, approx) || withinApprox(main, anchor)) {
        add('date', 'fail', '主日期 ' + main.date + '（' + main.text + '）取 derived/approx 一侧（anchor ' + (anchor || '?') + '，推 ≈' + approx + '）；explicit 事件为 ' + exp + '（冲突未裁）')
      } else {
        add('date', 'fail', '主日期 ' + main.date + '（' + main.text + '）既不匹配 explicit ' + exp + '，也不在 approx 窗口 ±' + APPROX_WINDOW_DAYS + ' 天')
      }
    } else {
      const cur = dateClaims.filter((c) => c.status === 'current')
      if (!cur.length) add('date', 'fail', 'state 无 current 日期 claim')
      else if (cur.some((c) => withinExplicit(main, c.validFrom))) add('date', 'pass', '主日期 ' + main.date + ' 匹配 current 事件 ' + cur[0].validFrom)
      else if (state.views && state.views.history && state.views.history.some((c) => c.validFrom && withinExplicit(main, c.validFrom))) add('date', 'fail', '用了历史/旧日期 ' + main.date + '；current 为 ' + cur[0].validFrom)
      else add('date', 'fail', '主日期 ' + main.date + ' 与 current 事件 ' + cur[0].validFrom + ' 不符')
    }
  } else add('date', 'n/a', '非日期问句或无日期 claims')

  // 2) conflict（独立于 date；给显式两说检查）
  if (conflicts.length) {
    const c = conflicts[0]
    const exp = c.explicit_date, approx = c.approx_derived
    if (!dateQ) {
      const hasExp = parsed.mentions.some((x) => withinExplicit(x, exp))
      const hasApprox = parsed.mentions.some((x) => withinApprox(x, approx))
      const saysConflict = /(冲突|两说|并列|另一说法|另一种说法|相反|但.*(?:称|说)|conflict)/i.test(a)
      if (hasExp && (hasApprox || saysConflict)) add('conflict', 'pass', '提及显式两说并保留 explicit ' + exp)
      else if (hasExp) add('conflict', 'pass', '提及 explicit 事件 ' + exp)
      else if (hasApprox || saysConflict) add('conflict', 'fail', '只取 approx/派生侧或只承认冲突，未给 explicit ' + exp)
      else add('conflict', 'n/a', '答案未触及冲突两说')
    } else {
      if (explicitMatched) add('conflict', 'pass', '主日期落在 explicit 事件 ' + exp + ' 容差内；冲突保留未裁')
      else if (main && (withinApprox(main, approx) || parsed.mentions.some((x) => !x.anchor && withinApprox(x, approx)))) add('conflict', 'fail', '答案主日期/推算式取 approx 一侧（' + main.text + '，推 ≈' + approx + '），未落在 explicit ' + exp + '（冲突未裁）')
      else add('conflict', 'fail', '答案主日期未支持 explicit 事件 ' + exp + '（冲突未裁）')
    }
  } else add('conflict', 'n/a', 'state 无冲突')

  // 3) old/new（数值型旧值双快照）
  const news = state.claims.filter((c) => c.kind === 'new')
  const olds = state.claims.filter((c) => c.kind === 'old')
  if (news.length && olds.length) {
    const reasons = []
    let applicable = false, ok = true
    for (const n of news) {
      const o = olds.find((x) => x.predicate === n.predicate)
      if (!o) continue
      const label = clean(n.predicate)
      const hasNew = containsNum(a, n.value)
      const hasOld = containsNum(a, o.value)
      // 只对答案实际提到的旧/新值对做检查（避免同卡里其它指标的旧新对误报）；都没提 → 不适用。
      if (!hasNew && !hasOld) continue
      applicable = true
      if (hasNew) reasons.push('含当前值 ' + n.value + (hasOld ? '（并注旧值 ' + o.value + '）' : ''))
      else if (hasOld) { ok = false; reasons.push('只用了旧值 ' + o.value + '，缺当前值 ' + n.value) }
      else { ok = false; reasons.push('未给出当前值 ' + n.value + '（旧值 ' + o.value + '）') }
    }
    if (!applicable) add('old_new', 'n/a', '答案/问句未涉及旧新指标')
    else add('old_new', ok ? 'pass' : 'fail', reasons.join('；'))
  } else add('old_new', 'n/a', 'state 无 old/new 双快照')

  // 4) attribution：答案若引用 D轮/#卡，必须能在 state 来源里找到
  const cited = citationIds(a)
  const coreApplicable = checks.some((c) => ['date', 'old_new', 'conflict'].includes(c.name) && c.status !== 'n/a')
  if (cited.length && coreApplicable) {
    const known = new Set(state.claims.flatMap((c) => c.sourceRefs.map((r) => r.id)))
    const hit = cited.some((x) => known.has(x) || known.has(x.replace(/^#/, '')))
    if (hit) add('attribution', 'pass', '引用 ' + cited.join('/') + ' 命中 state 来源 ' + [...known].join('/'))
    else add('attribution', 'fail', '引用 ' + cited.join('/') + ' 不在 state 来源 ' + [...known].join('/'))
  } else add('attribution', 'n/a', cited.length ? '无日期/旧新/冲突适用检查，不做引用归属判定' : '答案未引用具体 D轮/#卡')

  // 5) support：有适用的 date/old_new/conflict 检查时，答案须有出处/原话/记录线索
  const applicable = checks.some((c) => ['date', 'old_new', 'conflict'].includes(c.name) && c.status !== 'n/a')
  if (applicable) {
    if (SUPPORT_RE.test(a)) add('support', 'pass', '答案带出处/原话/记录线索（依据/记录/原话/D轮/签约/双快照）')
    else add('support', 'fail', '答案未给出处/原话/记录线索')
  } else add('support', 'n/a', '无适用的日期/旧新/冲突检查')

  const fails = checks.filter((c) => c.status === 'fail')
  const passes = checks.filter((c) => c.status === 'pass')
  const verdict = fails.length ? 'incorrect' : (passes.length ? 'correct' : 'not_applicable')
  return {
    verdict,
    checks,
    flags: fails.map((c) => c.name + ': ' + c.reason),
    main_date: main ? { date: main.date, text: main.text, kind: main.kind, precision: main.precision, anchor: main.anchor } : null,
    source_ids: [...new Set(state.claims.flatMap((c) => c.sourceRefs.map((r) => r.id)))],
  }
}

export const _internals = { periodRep, withinExplicit, withinApprox, containsNum, citationIds }

/**
 * H87 state 审计（不判答案）：检查 state 结构/视图/来源/冲突两说/旧新/日期语义。
 * tools/inject 的 shadow 只拿到 state、没有答案；answer_checked 恒 false，不冒充 H86 的离线答案判定。
 */
export function auditState(state) {
  const checks = []
  const add = (name, status, reason) => checks.push({ name, status, reason })
  if (!state || !Array.isArray(state.claims)) {
    return { verdict: 'warn', answer_checked: false, flags: ['state:missing'], checks: [{ name: 'state', status: 'fail', reason: '无 state/claims' }], claims: 0, conflicts: 0, old_new_pairs: 0 }
  }
  const claims = state.claims
  const cur = claims.filter((c) => c.status === 'current'), old = claims.filter((c) => c.status === 'old'), conf = claims.filter((c) => c.status === 'conflict')
  const claimed = new Set([...cur, ...old, ...conf].map((c) => c.id))
  const disjoint = cur.every((c) => !old.includes(c) && !conf.includes(c)) && old.every((c) => !conf.includes(c))
  const cover = claimed.size === claims.length
  add('views_disjoint', disjoint && cover ? 'pass' : 'fail', 'current=' + cur.length + ' old=' + old.length + ' conflict=' + conf.length + ' claims=' + claims.length)
  const missingSrc = claims.filter((c) => !Array.isArray(c.sourceRefs) || c.sourceRefs.length === 0 || c.sourceRefs.some((r) => !r || !r.id))
  add('source_refs', missingSrc.length ? 'fail' : 'pass', missingSrc.length ? (missingSrc.length + ' 条 claim 缺 sourceRefs/id') : claims.length + ' 条 claim 均有 sourceRefs')
  const conflicts = Array.isArray(state.conflicts) ? state.conflicts : []
  if (conflicts.length) {
    const bad = conflicts.filter((g) => {
      const ex = claims.filter((c) => (g.explicit_claim_ids || []).includes(c.id))
      const ap = claims.filter((c) => (g.approx_claim_ids || []).includes(c.id))
      return !(ex.length >= 1 && ap.length >= 1 && ex.every((c) => c.status === 'conflict' && c.kind === 'event') && ap.every((c) => c.status === 'conflict' && (c.kind === 'relative' || c.precision === 'approx')) && ex[0].validFrom !== ap[0].value)
    })
    add('conflict_two_sided', bad.length ? 'fail' : 'pass', bad.length ? (bad.length + ' 组冲突不是 explicit+approx 两说') : conflicts.length + ' 组冲突均为 explicit+approx 两说并列')
    const badCur = conflicts.some((g) => (g.explicit_claim_ids || []).concat(g.approx_claim_ids || []).some((id) => cur.some((c) => c.id === id)))
    add('conflict_not_current', badCur ? 'fail' : 'pass', badCur ? '冲突 claim 混进 current 视图' : '冲突 claim 不在 current 视图')
  } else {
    add('conflict_two_sided', 'n/a', '无冲突'); add('conflict_not_current', 'pass', '无冲突，current 不含冲突')
  }
  const olds = claims.filter((c) => c.kind === 'old'), news = claims.filter((c) => c.kind === 'new')
  let pairs = 0
  if (olds.length || news.length) {
    const bad = []
    for (const o of olds) if (!news.some((n) => n.predicate === o.predicate && n.status === 'current')) bad.push('old:' + o.id)
    for (const n of news) if (!olds.some((o) => o.predicate === n.predicate)) bad.push('new:' + n.id)
    pairs = news.filter((n) => olds.some((o) => o.predicate === n.predicate)).length
    add('old_new_pairs', bad.length ? 'fail' : 'pass', bad.length ? bad.join(',') : pairs + ' 组 old→current 成对')
  } else add('old_new_pairs', 'n/a', '无旧值双快照')
  const dateClaims = claims.filter((c) => c.kind === 'event' || c.kind === 'relative')
  if (dateClaims.length) {
    const bad = dateClaims.filter((c) => {
      if (c.kind === 'event') return !c.validFrom || c.validFrom !== c.value
      return !c.anchor || !c.learnedAt || !c.value
    })
    add('date_semantics', bad.length ? 'fail' : 'pass', bad.length ? (bad.map((c) => c.id).join(',') + ' 日期语义不完整') : dateClaims.length + ' 条日期 claim：event=value；relative 有 anchor+derived')
  } else add('date_semantics', 'n/a', '无日期 claim')
  const flags = checks.filter((c) => c.status === 'fail').map((c) => c.name + ': ' + c.reason)
  return { verdict: flags.length ? 'warn' : 'ok', answer_checked: false, flags, checks, claims: claims.length, conflicts: conflicts.length, old_new_pairs: pairs }
}
