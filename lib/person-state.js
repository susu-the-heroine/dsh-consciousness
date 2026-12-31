/**
 * H86 · 人物状态 L0→L1（state+verify shadow 垂直切片：旧值 / 冲突 / 日期）
 * 只读派生：证据 → claims（subject/predicate/value/validFrom/validTo/learnedAt/status/sourceRefs/quote）。
 * 视图 current / history / conflict；读时派生、不写库、不调 LLM、不接 tools/inject。
 * 只读复用 H54 hottext（事件/记录时间、factUseHints）、old-state（历史问句/旧值）、assertions（断言拆分）；
 * 不复用 event-cards / deep。
 */
import { eventTimeOf, recordTimeOf, factUseHints, isTimeQuestion } from './hottext.js'
import { assertionsOf } from './assertions.js'
import { isHistoricalQuery, oldValueSuppressedBy } from './old-state.js'
import { strictBigrams } from './text.js'

export const STATE_SCHEMA = 'person-state-v0'
export const DAY = 86400000
export const EXPLICIT_TOLERANCE_DAYS = 2
export const APPROX_WINDOW_DAYS = 60

const clean = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim()
const pad = (n) => String(n).padStart(2, '0')
function msOfYmd(ymd) {
  const m = String(ymd || '').match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (!m) return 0
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 4, 0, 0) // 12:00 Asia/Shanghai
}
function ymdOf(ms) {
  const n = Number(ms) || 0
  if (n <= 0) return ''
  const d = new Date(n + 8 * 3600 * 1000)
  return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate())
}
export function addDaysYmd(ymd, days) {
  const ms = msOfYmd(ymd)
  if (!ms) return ''
  return ymdOf(ms + Number(days) * DAY)
}
function monthShiftYmd(ymd, months) {
  const m = String(ymd || '').match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (!m) return ''
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1 + Number(months), Number(m[3]), 4, 0, 0))
  return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate())
}
export function daysBetweenYmd(a, b) {
  const x = msOfYmd(a), y = msOfYmd(b)
  if (!x || !y) return Infinity
  return Math.round((x - y) / DAY)
}
export function isDateQuestion(q) {
  const s = String(q || '')
  // 先排除“排序/先后/谁先”这类不是问事件日的问句（H54 isTimeQuestion 也为排序触发）。
  if (/(先后|谁先|先.{0,6}后|排序|顺序|哪件先|哪个先|哪段先)/.test(s)) return false
  if (/(哪天|哪年|哪一天|哪一日|什么时候|何时|几月|几号|哪日|日期|多久|多长时间|\bwhen\b|what\s+date|which\s+day|what\s+time)/i.test(s) && !/(多少(?:条|个|次|人|件)|几点|几岁)/.test(s)) return true
  // 复用 H54：只对“第一次/最初/起始/时间线”等真正的时间问法放行，且非排序问句。
  return isTimeQuestion(s) && /(第一次|最初|起始|时间线|最早|首次)/.test(s)
}

function normEvidence(e) {
  if (!e) return null
  const text = clean(e.text || e.quote || '')
  if (!text) return null
  const id = String(e.id || e.turn || e.card_id || e.cardId || '').replace(/^#/, '')
  let evMs = Number(e.eventMs || 0)
  if (!evMs && e.eventDate) evMs = msOfYmd(e.eventDate)
  if (!evMs) evMs = Number(eventTimeOf(e)) || 0 // H54：事件时间 born/validFrom/eventAt
  let recMs = Number(e.recordMs || 0)
  if (!recMs && e.recordDate) recMs = msOfYmd(e.recordDate)
  if (!recMs) recMs = Number(recordTimeOf(e)) || 0 // H54：记录时间 addedAt/createdAt
  if (!recMs) recMs = evMs
  return {
    id: id || 'ev',
    text,
    quote: clean(e.quote || text),
    speaker: clean(e.speaker || ''),
    session: clean(e.session || ('card:' + (id || '?'))),
    eventMs: evMs || 0,
    recordMs: recMs || 0,
    eventDate: ymdOf(evMs),
    recordDate: ymdOf(recMs || evMs),
    raw: e,
  }
}

function querySubject(question, evidence) {
  const q = String(question || '')
  const names = [...new Set(evidence.map((e) => e.speaker).filter(Boolean))]
  for (const n of names) {
    if (q.includes(n)) return n
  }
  return ''
}

/** 查询相关性：只做证据内选择（不召回）；用于日期/旧值 claim 的保守收窄。 */
function queryOverlap(question, text) {
  const qg = strictBigrams(String(question || ''))
  if (!qg.size) return 0
  const tg = strictBigrams(String(text || ''))
  let n = 0
  for (const x of qg) if (tg.has(x)) n++
  return n
}

function sourceRef(ev) {
  return { id: ev.id, card_id: ev.id, turn: ev.id, session: ev.session, speaker: ev.speaker, eventDate: ev.eventDate, recordDate: ev.recordDate, quote: ev.quote.slice(0, 240) }
}

function makeClaim(fields) {
  return {
    id: fields.id,
    subject: fields.subject || '',
    predicate: fields.predicate || '',
    value: fields.value,
    kind: fields.kind || 'event',
    validFrom: fields.validFrom == null ? null : fields.validFrom,
    validTo: fields.validTo == null ? null : fields.validTo,
    learnedAt: fields.learnedAt == null ? null : fields.learnedAt,
    status: fields.status || 'current',
    sourceRefs: fields.sourceRefs || [],
    quote: fields.quote || '',
    support: fields.support || 'explicit',
    precision: fields.precision || 'day',
    anchor: fields.anchor || null,
    relative: fields.relative || null,
    window: fields.window || null,
    suppressedBy: fields.suppressedBy || null,
    note: fields.note || '',
  }
}

const SIGNED_RE = /(?:just\s+)?signed\s+(?:with|a)|sign(?:ed)?\s+with|签约|签下/i
const REL_RE = /(just under a year|for\s+(?:about\s+)?[a-z0-9]+\s+(?:months?|years?)|about\s+[a-z0-9]+\s+(?:months?|years?)|快一年|将近一年)/i
const PLAY_RE = /(playing professionally|pro basketball|professional(?:ly)?|职业|开始打)/i
const CAREER_Q = /(start(?:ed)? playing professionally|playing professionally|career|professional(?:ly)?|签约|开始.*职业)/i

function monthsOfRel(rel) {
  const s = String(rel || '').toLowerCase()
  if (/just under a year|快一年|将近一年/.test(s)) return 12
  const ym = s.match(/([a-z0-9]+)\s*(?:months?|years?)/)
  if (ym) { const n = Number(ym[1]); if (Number.isFinite(n)) return /year/.test(s) ? n * 12 : n }
  const cn = s.match(/([一二两三四五六七八九十]+)\s*个?月/)
  if (cn) { const map = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 }; return map[cn[1]] || 0 }
  return 12
}

/** 从文本抽双快照：13%（早期）→10.63%（后期）；1.1万（后来涨到了1.3万）。只做数值型旧值。 */
function dualMetrics(text) {
  const out = []
  const t = clean(text)
  let m
  const reA = /([\u4e00-\u9fa5A-Za-z]{1,12})?\s*(\d+(?:\.\d+)?)\s*(%|万|条|个)?\s*[（(]\s*(?:早期|之前|原来|一开始|旧)[^）)]{0,24}[）)]?\s*(?:→|->|涨到|涨到了|升到|变成|改成|改为|到)\s*(\d+(?:\.\d+)?)\s*(%|万|条|个)?/g
  while ((m = reA.exec(t))) {
    const label = clean(m[1] || '').replace(/[，。；、：:()（）]/g, '') || metricLabel(t)
    out.push({ predicate: label, old: m[2] + (m[3] || ''), new: m[4] + (m[5] || '') })
  }
  const reB = /(\d+(?:\.\d+)?)\s*(万|%|条|个)?\s*[（(]\s*后来(?:涨到|涨到了|到|升到|变成)\s*(\d+(?:\.\d+)?)\s*(万|%|条|个)?\s*[）)]/g
  while ((m = reB.exec(t))) {
    out.push({ predicate: metricLabel(t), old: m[1] + (m[2] || ''), new: m[3] + (m[4] || '') })
  }
  // 去重
  const seen = new Set()
  return out.filter((x) => { const k = x.predicate + '|' + x.old + '|' + x.new; if (seen.has(k)) return false; seen.add(k); return true })
}
function metricLabel(t) {
  const m = clean(t).match(/(播放量|点赞率|2\s*秒跳出率|跳出率|完播率|点赞|播放)/)
  return m ? m[1].replace(/\s+/g, '') : 'metric'
}

/**
 * L0 证据 → L1 claims。只派生，不写库。
 * evidence: [{id/turn/card_id, session, speaker, text/quote, eventDate/recordDate 或 born/validFrom/addedAt}]
 */
export function buildPersonState({ question = '', evidence = [], hints = null } = {}) {
  const q = String(question || '')
  const ev = (Array.isArray(evidence) ? evidence : []).map(normEvidence).filter(Boolean)
  const texts = ev.map((e) => e.text)
  const h54 = hints || factUseHints(q, texts, { names: [] })
  const dateQ = isDateQuestion(q)
  const careerQ = CAREER_Q.test(q)
  const subject0 = querySubject(q, ev)
  const historical = isHistoricalQuery(q)
  const claims = []
  let seq = 0
  const add = (f) => { seq += 1; const c = makeClaim({ ...f, id: 'c' + seq }); claims.push(c); return c }

  // 1) 日期/事件/近似（career 或 日期问句）
  if (careerQ) {
    const subj = subject0 || '主体'
    for (const e of ev) {
      if (e.speaker && subject0 && e.speaker !== subject0) continue
      if (/[?？]\s*$/.test(e.text)) continue
      const base = { subject: subj, predicate: 'career_start', sourceRefs: [sourceRef(e)], quote: e.quote }
      if (SIGNED_RE.test(e.text) && e.eventDate) {
        add({ ...base, value: e.eventDate, kind: 'event', validFrom: e.eventDate, validTo: null, learnedAt: e.recordDate || e.eventDate, status: 'current', support: 'explicit', precision: 'day' })
      } else if (REL_RE.test(e.text) && PLAY_RE.test(e.text) && e.eventDate) {
        const rel = e.text.match(REL_RE)[0]
        const months = monthsOfRel(rel)
        const derived = monthShiftYmd(e.eventDate, -months)
        add({ ...base, value: derived, kind: 'relative', validFrom: derived, validTo: null, learnedAt: e.eventDate, status: 'current', support: 'derived', precision: 'approx', anchor: e.eventDate, relative: rel, window: [addDaysYmd(derived, -APPROX_WINDOW_DAYS), addDaysYmd(derived, APPROX_WINDOW_DAYS)] })
      }
    }
  } else if (dateQ) {
    // 只从与问句有词面重合的证据里取事件日（宁少勿错；全量证据首条常与本题无关）
    // 词面重合按长度归一（长会话不能靠“词多”压过短而准的那条；回归教训）
    const ranked = ev.map((e, i) => {
      const score = queryOverlap(q, e.text + ' ' + e.quote)
      return { e, i, score, density: score / Math.sqrt(Math.max(20, e.text.length)) }
    }).filter((x) => x.score > 0).sort((a, b) => b.density - a.density || b.score - a.score || a.i - b.i)
    const e = ranked[0] && ranked[0].e
    if (e && e.eventDate) {
      add({ subject: subject0 || '事件', predicate: 'event_date', value: e.eventDate, kind: 'event', validFrom: e.eventDate, validTo: null, learnedAt: e.recordDate || e.eventDate, status: 'current', support: 'explicit', precision: 'day', sourceRefs: [sourceRef(e)], quote: e.quote })
    }
  }

  // 2) 双快照旧值（l0 文本内；按断言拆）
  const duals = []
  const relevant = ev.filter((e) => queryOverlap(q, e.text) > 0)
  for (const e of relevant) {
    const pieces = assertionsOf({ text: e.text })
    const use = pieces.length ? pieces : [{ text: e.text, index: 0 }]
    for (const p of use) {
      for (const d of dualMetrics(p.text)) duals.push({ ...d, ev: e, quote: p.text })
    }
  }
  const seenDual = new Set()
  for (const d of duals) {
    const key = d.predicate + '|' + d.old + '|' + d.new
    if (seenDual.has(key)) continue
    seenDual.add(key)
    const pred = d.predicate === 'metric' ? 'metric' : d.predicate
    const learned = d.ev.recordDate || d.ev.eventDate
    add({ subject: subject0 || '指标', predicate: pred, value: d.old, kind: 'old', validFrom: null, validTo: null, learnedAt: learned, status: 'old', support: 'explicit', precision: 'exact', sourceRefs: [sourceRef(d.ev)], quote: d.quote })
    add({ subject: subject0 || '指标', predicate: pred, value: d.new, kind: 'new', validFrom: null, validTo: null, learnedAt: learned, status: 'current', support: 'explicit', precision: 'exact', sourceRefs: [sourceRef(d.ev)], quote: d.quote })
  }

  // 3) 结构化旧值（evidence 带 supersededBy；复用 old-state 的旧值抑制）
  for (const oldE of ev) {
    const by = Number(oldE.raw && oldE.raw.supersededBy)
    if (!by || by <= 0) continue
    const newE = ev.find((x) => String(x.id) === String(by) || String(x.raw && x.raw.id) === String(by))
    if (!newE) continue
    const suppressed = oldValueSuppressedBy(oldE.raw, q)
    const pred = clean(oldE.raw && oldE.raw.factKey) || (careerQ ? 'career_start' : 'fact')
    add({ subject: subject0 || '主体', predicate: pred, value: clean(oldE.raw && oldE.raw.title || oldE.text).slice(0, 80), kind: 'old', validFrom: oldE.eventDate || null, validTo: newE.eventDate || null, learnedAt: oldE.recordDate || null, status: 'old', support: 'explicit', precision: 'day', sourceRefs: [sourceRef(oldE)], quote: oldE.quote, suppressedBy: suppressed || by, note: historical ? '历史问句：old-state 允许展开' : '非历史问句：old-state 抑制旧值' })
    add({ subject: subject0 || '主体', predicate: pred, value: clean(newE.raw && newE.raw.title || newE.text).slice(0, 80), kind: 'new', validFrom: newE.eventDate || null, validTo: null, learnedAt: newE.recordDate || null, status: 'current', support: 'explicit', precision: 'day', sourceRefs: [sourceRef(newE)], quote: newE.quote })
  }

  // 4) 冲突：同 subject|predicate 下 explicit event 与 relative/approx 时间不同 → 两说并列（不裁决）
  const conflicts = []
  const groups = new Map()
  for (const c of claims) {
    if (c.status === 'old') continue
    const k = c.subject + '|' + c.predicate
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k).push(c)
  }
  for (const [key, list] of groups) {
    const explicit = list.filter((c) => c.kind === 'event' && c.validFrom)
    const approx = list.filter((c) => c.kind === 'relative' || c.precision === 'approx')
    if (!explicit.length || !approx.length) continue
    const e = explicit[0], a = approx[0]
    const diff = Math.abs(daysBetweenYmd(e.validFrom, a.value))
    if (!Number.isFinite(diff) || diff <= EXPLICIT_TOLERANCE_DAYS) continue
    for (const c of list) c.status = 'conflict'
    const refs = [...new Set([...e.sourceRefs, ...a.sourceRefs].map((r) => r.id))]
    conflicts.push({
      key, subject: e.subject, predicate: e.predicate,
      explicit_claim_ids: explicit.map((c) => c.id), approx_claim_ids: approx.map((c) => c.id),
      explicit_date: e.validFrom, approx_derived: a.value, approx_anchor: a.anchor, relative: a.relative,
      summary: `${e.sourceRefs[0] ? e.sourceRefs[0].id + ' ' : ''}${e.validFrom} 签约/事件 vs ${a.sourceRefs[0] ? a.sourceRefs[0].id + ' ' : ''}${a.anchor || ''} “${a.relative || '近似'}”（推 ≈${a.value}）两说并列`,
      source_ids: refs,
      note: '冲突未裁；explicit event 与 derived/approx 各自保留，不写库',
    })
  }

  // 可读顺序：explicit event → relative → old → new → 其它；不改变 ID/关系。
  const rank = (c) => c.kind === 'event' ? 0 : c.kind === 'relative' ? 1 : c.kind === 'old' ? 2 : c.kind === 'new' ? 3 : 4
  claims.sort((a, b) => rank(a) - rank(b))
  const views = {
    current: claims.filter((c) => c.status === 'current'),
    history: claims.filter((c) => c.status === 'old'),
    conflict: claims.filter((c) => c.status === 'conflict'),
  }
  return {
    schema: STATE_SCHEMA,
    question: q,
    subject: subject0 || (claims[0] && claims[0].subject) || '',
    predicate: claims[0] ? claims[0].predicate : (dateQ ? 'event_date' : ''),
    dateQuestion: dateQ,
    careerQuestion: careerQ,
    historicalQuery: historical,
    hints: Array.isArray(h54) ? h54 : [],
    evidenceCount: ev.length,
    claims,
    conflicts,
    views,
    readOnly: true,
    derivedAt: 'read-time',
  }
}

/** 按视图取 claims；历史问句按 old-state 口径允许展开旧值。 */
export function viewOf(state, view = 'current', query = null) {
  if (!state || !state.claims) return []
  if (view === 'history') return state.claims.filter((c) => c.status === 'old')
  if (view === 'conflict') return state.claims.filter((c) => c.status === 'conflict')
  const q = query == null ? state.question : query
  const cur = state.claims.filter((c) => c.status === 'current')
  if (isHistoricalQuery(q)) return [...cur, ...state.claims.filter((c) => c.status === 'old')]
  return cur
}

export function stateSummary(state) {
  if (!state) return null
  return {
    schema: state.schema,
    subject: state.subject,
    predicate: state.predicate,
    dateQuestion: state.dateQuestion,
    claims: state.claims.length,
    current: state.views.current.length,
    history: state.views.history.length,
    conflict: state.views.conflict.length,
    conflicts: state.conflicts.map((c) => c.summary),
    source_ids: [...new Set(state.claims.flatMap((c) => c.sourceRefs.map((r) => r.id)))],
  }
}

export const _internals = { normEvidence, dualMetrics, monthsOfRel, msOfYmd, ymdOf }
