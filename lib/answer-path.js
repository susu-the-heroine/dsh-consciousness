/**
 * 答案层 v2 · 产品侧适配（H97 配置：probes 短语 + 全量整句 IDF + 日期台账 + 用法提示）
 * ================================================================================
 * 开关：C2_ANSWER_V2=shadow（只审计，不改 log）| on（把「日期台账 + 证据块 +用法提示」前置进 log）；默认 off → 零改动。
 * 输入：memory_search 的 query / 可选 probes（host 模型给的 8–12 个改写词/短语）/ 记忆卡（全部卡 + top10 卡）。
 * 输出：{ text, audit }；text 可拼到 log 最前；audit 进返回字段 answer_v2。
 * 纯函数：零 IO、零 LLM、零外部调用；不改卡片、不改排序、不改 gold。
 * 证据来源：H97（H50 40 均值 32.0 vs 28.75；H98 独立 40 均值 34.5 vs 32.5；两次/三次都赢、0 新增错）。
 * 注意：卡片文本可能是摘要而非原始对话；第二跳在卡片整句上做，选句质量取决于卡片里是否有答案句。
 */
import { planAnswerEvidence, isDateQuestion, buildDateLedger } from './answer-ledger.js'
import { buildDeepContext } from './deep-context.js'
import { classifyAct, actGuide } from './act-cards.js'
import { quotesOf } from './quote-sidecar.js'
import { generateAutoProbes } from './auto-probes.js'
import { eventMetaOfCard } from './event-date.js'
import { eventIndexMode, getEventIndex, queryEventIndex, buildEventTimelineText, ymdOfDayNum } from './event-index.js'

export function answerV2Mode(env = process.env) {
  const v = String((env && env.C2_ANSWER_V2) == null ? '' : env.C2_ANSWER_V2).trim().toLowerCase()
  if (v === 'on' || v === '1' || v === 'true') return 'on'
  if (v === 'shadow' || v === 'audit') return 'shadow'
  return ''
}

function cardText(p) {
  // 只用正文（title 是卡名，不灌进候选句/引用，避免挤掉正文前 240 字）；无正文才退回 title。
  const text = String((p && p.text) || '').trim()
  const title = String((p && p.title) || '').trim()
  return text || title
}
// H173（C16b）：C2_EVENT_DATE=on 时，台账"日期"优先用事件日（eventDate 或高置信 eventDateHint），
// 记录日 born 仍留在 ms 里做新近排序；默认 off 行为不变。
// T-P2-15（H470/H555）：C2_EVENT_INDEX 默认 on；显式 off/0/false 才回退。on 时直接用 eventIndex 的事件日（含相对日/MM-DD/缺年补提的，plan 另标）。
const _evIdxOn = () => eventIndexMode() === 'on'
function eventDayOf(p) {
  if (_evIdxOn()) {
    try { const m = eventMetaOfCard(p); return m && !m.eventMissing && m.date ? String(m.date) : '' } catch {}
  }
  if (String(process.env.C2_EVENT_DATE || 'off').toLowerCase() !== 'on') return ''
  const e = p && p.eventDate
  if (e && /^\d{4}-\d{2}-\d{2}$/.test(String(e))) return String(e)
  const h = p && p.eventDateHint
  if (h && h.date && !h.scheduled && !h.suspicious && Number(h.confidence || 0) >= 0.8 && /^\d{4}-\d{2}-\d{2}$/.test(String(h.date))) return String(h.date)
  return ''
}
function cardDateStr(p) {
  const ed = eventDayOf(p)
  if (ed) return ed
  const ms = Number(p && (p.born || p.validFrom || p.eventAt))
  if (!Number.isFinite(ms) || ms <= 0) return ''
  const d = new Date(ms); const z = (x) => String(x).padStart(2, '0')
  return d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate())
}
// H174（C16c）：记录日（记于）单独算，永远用 born，不跟事件日混。
function recordedStr(p) {
  const ms = Number(p && (p.born || p.validFrom || p.eventAt))
  if (!Number.isFinite(ms) || ms <= 0) return ''
  const d = new Date(ms); const z = (x) => String(x).padStart(2, '0')
  return d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate())
}
function cardMs(p) { const ms = Number(p && (p.born || p.validFrom || p.eventAt)); return Number.isFinite(ms) && ms > 0 ? ms : 0 }

/** 卡片 → 伪 session（每卡一个 session；逐行解析 "Speaker: text"，无说话人则留空）。 */
export function cardsToSessions(cards, opts = {}) {
  const sessions = []
  const eventDays = opts && opts.eventDays ? opts.eventDays : null
  for (let i = 0; i < (cards || []).length; i++) {
    const p = cards[i]; if (!p) continue
    const n = Number(p.id) > 0 ? Number(p.id) : i + 1
    const edOverride = eventDays && eventDays.get(n) ? eventDays.get(n) : ''
    const raw = cardText(p); const lines = raw.split(/\r?\n/).map((x) => x.trim()).filter(Boolean)
    // H120：标题/实体只参与**匹配**（matchText），不进引用正文；真海卡标题是内容摘要（如「签约工作室」），query 命中标题词也该被第二跳看到。
    const meta = [String(p.title || '').trim().slice(0, 60), ...((Array.isArray(p.entities) ? p.entities : []).map((e) => String(e || '').trim().slice(0, 24)).filter(Boolean).slice(0, 8))].filter(Boolean).join(' ')
    const turns = []
    let ti = 0
    for (const line of lines) {
      // 兼容 "D1:2 Andrew: ..." / "[D1:2] Andrew: ..." / "Andrew: ..."；无说话人则留空
      const clean = line.replace(/^(?:\[?D\d+:\d+\]?)\s*/, '')
      const m = clean.match(/^([A-Z][A-Za-z .'-]{1,24}):\s*(.+)$/)
      const speaker = m ? m[1].trim() : ''
      const text = m ? m[2] : clean
      if (text.length >= 20) { turns.push({ dia: 'D' + (ti + 1), speaker, text }); ti++ }
    }
    if (!turns.length) turns.push({ dia: 'D1', speaker: '', text: raw })
    // H149（C13a）：原文句 sidecar——C2_QUOTE_SIDECAR=on 时把卡上的逐字原话（role=user）当额外句子参与匹配/引用；
    // 引用正文就是原话本身；不与标题/实体混（noMeta）；原话已逐字在卡里就跳过（不重复）。
    try {
      if (String(process.env.C2_QUOTE_SIDECAR || 'off') === 'on') {
        for (const [qi, q] of quotesOf(p).entries()) {
          const qt = String(q.text || '').trim()
          if (qt.length < 6 || String(raw).includes(qt)) continue
          turns.push({ dia: 'Q' + (qi + 1), speaker: '', text: qt, noMeta: true }); ti++
        }
      }
    } catch {}
    // H120 修正（H131）：meta 存在 session 上，由 rankSecondHop 在**句子级**拼 meta+sent；避免整 turn 命中却引第一句。
    sessions.push({ n, date: edOverride || cardDateStr(p), recorded: recordedStr(p), ms: cardMs(p), speakers: [...new Set(turns.map((t) => t.speaker).filter(Boolean))], turns, meta })
  }
  return sessions
}

/** 事件窗口/计划/as-of 过滤后的 turns（给日期台账）。idset 为空 → 回退 top10 那套，与旧版逐字一致。 */
function eventTurns(sessions, idset, topSet) {
  const out = []
  for (const s of sessions || []) {
    if (idset ? !idset.has(s.n) : !topSet.has(s.n)) continue
    for (const t of s.turns || []) out.push({ session: s.n, date: s.date || '', recorded: s.recorded || '', dia: t.dia || '', speaker: t.speaker || '', text: t.text || '' })
  }
  return out
}

/** 组入口：返回 { text, audit }；text='' 表示没有可用证据（调用方应保持原样）。
 *  ledgerOnly=true：无 host probes 的自动注入路径用——只对日期/时长/排序题出台账，不做无据第二跳（零噪声）。
 *  T-P2-15（H470/H555）：C2_EVENT_INDEX 默认 on（显式 off/0/false 才回退）；shadow/on 时，日期/顺序/当天/最近/计划题多吃一层 eventIndex：
 *    on → 时间线块 + 台账按 [lo,hi]/as-of/计划-实际 过滤后再打分；shadow → 只挂 audit，不改文本/排序。 */
export function buildAnswerPrefix({ query, probes = [], cards = [], topCards = [], maxBlocks = 4, budgetTokens = 16000, ledgerOnly = false, today = '', prev = '', anchor = '' } = {}) {
  const _q = String(query || '')
  const _dateQ = isDateQuestion(query)
  // H119：自动注入每轮都跑——非日期题先短路，避免对全海卡片切句（ledgerOnly 只可能出台账）。
  if (ledgerOnly && !_dateQ) return { text: '', audit: { mode: 'h97-ledger-only', skipped: 'not-date-q', blocks: 0, ledger: false, dateQ: false } }
  // T-P2-15：事件索引（懒建 + 缓存）；只在开关开时建。日期题/事件问句才查。
  const _evMode = eventIndexMode()
  const _evAny = !!_evMode
  const _evApply = _evMode === 'on'
  let evIndex = null, evRes = null, evText = '', evAudit = null, eventDays = null
  if (_evAny && cards.length) {
    try {
      evIndex = getEventIndex(cards, {})
      evRes = queryEventIndex(evIndex, query, { cards, probes: Array.isArray(probes) ? probes : [], today, prev, anchor })
      eventDays = new Map()
      for (let i = 0; i < evIndex.n; i++) if (evIndex.eLo[i] > 0) eventDays.set(evIndex.ids[i], ymdOfDayNum(evIndex.eLo[i]))
      if (_evApply && evRes.timeline) evText = buildEventTimelineText(evRes, { cards })
      evAudit = {
        mode: _evMode, dateQ: _dateQ, applied: _evApply, timeline: !!evRes.timeline,
        window: [evRes.lo || '', evRes.hi || ''], scopeKind: evRes.scopeKind, orderMode: evRes.orderMode, planMode: evRes.planMode,
        matched: evRes.matched.length, total: evRes.totalMatched, missing: evRes.missingCount,
        coverageAll: evRes.coverage && evRes.coverage.coverageAll, indexBytes: evRes.indexBytes,
      }
    } catch { evIndex = null; evRes = null; evText = ''; evAudit = null }
  }
  // 只有 on 才用 eventIndex 的事件日覆盖台账日期；shadow 保持原路径 → 文本逐字一致
  const sessions = cardsToSessions(cards, _evApply && eventDays ? { eventDays } : {})
  const topIds = topCards.map((p) => Number(p && p.id)).filter((n) => Number.isFinite(n) && n > 0)
  const topSet = new Set(topIds)
  const topSessions = sessions.filter((s) => topSet.has(s.n)).map((s) => s.n)
  if (!sessions.length || !topSessions.length) return { text: '', audit: { skipped: 'no-cards', blocks: 0, ledger: false } }
  // 事件过滤生效条件（窗口 / 计划题 / 严格 as-of / 排序 / 最近 / 当天 / since-when 算差）；whichFirst 两两比较不铺全表
  const _evFilter = !!(_evApply && evRes && (evRes.loDay || evRes.hiDay || evRes.planMode === 'plan' || evRes.orderOfN || evRes.recentOne || evRes.thatDay || evRes.diffSinceWhen))
  const _evMatchedOnly = !!(evRes && (evRes.orderOfN || evRes.recentOne || evRes.diffSinceWhen || evRes.thatDayFallback))
  const _evIds = _evFilter ? new Set(_evMatchedOnly ? evRes.matched.map((m) => m.id) : [...(evRes.windowIds || []), ...evRes.matched.map((m) => m.id)]) : null
  if (ledgerOnly) {
    const turns = _evFilter ? eventTurns(sessions, _evIds, topSet) : eventTurns(sessions, null, topSet)
    const ledger = buildDateLedger(turns, _q, {
      probes: Array.isArray(probes) ? probes : [], today,
      asOf: _evApply && evRes ? evRes.asOf || '' : '', planMode: _evApply && evRes ? evRes.planMode || '' : '',
      diffQ: !!(_evApply && evRes && evRes.diffQ), eventMode: _evApply,
    })
    const text = _evApply ? [evText, ledger].filter(Boolean).join('\n\n') : ledger
    return { text, audit: { mode: 'h97-ledger-only', ledger: !!ledger, blocks: 0, probes: 0, terms: 0, picked: [], dateQ: true, tokens: Math.ceil(String(text).length / 3), fallback: ledger ? null : 'no-ledger', ...(evAudit ? { eventIndex: evAudit } : {}) } }
  }
  // H142（C10）：考记忆/元记忆（"还记得吗/考你"）不拿 probes 去第二跳；只走 top10 + 答法卡。
  const _act = classifyAct(query)
  const _quiz = _act === 'recall_quiz'
  // H151（C15a）本地自动 probes：只有 C2_AUTO_PROBES=shadow|on 且自动路径（没给 host probes）才跑；默认 off 原样。
  const _autoMode = String(process.env.C2_AUTO_PROBES || 'off').toLowerCase()
  const _hostProbes = Array.isArray(probes) ? probes : []
  let _auto = null
  if ((_autoMode === 'shadow' || _autoMode === 'on') && !_quiz && !_hostProbes.length) {
    try { _auto = generateAutoProbes({ query: String(query || ''), cards, topCards }) } catch { _auto = null }
  }
  const _autoUse = _autoMode === 'on' && _auto && _auto.trigger && _auto.probes.length > 0
  const plan = planAnswerEvidence({
    sessions, topSessions, question: _q,
    probes: _quiz ? [] : (_autoUse ? _auto.probes.map((x) => x.text) : _hostProbes),
    names: [], matchMode: 'phrase', autoProbes: _autoUse ? false : !_quiz, maxBlocks: _autoUse ? Math.min(maxBlocks, 2) : maxBlocks, today,
    turns: _evFilter ? eventTurns(sessions, _evIds, topSet) : undefined,
    asOf: _evApply && evRes ? evRes.asOf || '' : '', planMode: _evApply && evRes ? evRes.planMode || '' : '',
    diffQ: !!(_evApply && evRes && evRes.diffQ), eventMode: _evApply,
  })
  let _autoAudit = null
  if (_auto) {
    try {
      let would = null
      if (!_autoUse && _auto.trigger && _auto.probes.length) {
        const w = planAnswerEvidence({ sessions, topSessions, question: String(query || ''), probes: _auto.probes.map((x) => x.text), names: [], matchMode: 'phrase', autoProbes: false, maxBlocks: Math.min(maxBlocks, 2), today })
        would = { blocks: w.blocks.length, picked: (w.secondHop.picked || []).map((c) => ({ s: c.session, top: c.top, date: c.date })), nonTop: (w.secondHop.picked || []).filter((c) => !c.top).length }
      }
      _autoAudit = {
        mode: _autoMode === 'on' ? 'on' : 'shadow', trigger: !!_auto.trigger, factQ: !!_auto.factQ, gap: !!_auto.gap,
        anchors: _auto.anchors.map((a) => a.text), anchorsMissingTop: _auto.anchorsMissingTop,
        nonTopHit: _auto.nonTopHit, nonTopHitIds: _auto.nonTopHitIds,
        probes: _auto.probes.map((p) => ({ t: p.text, k: p.kind, w: p.weight })), used: !!_autoUse, would,
      }
    } catch {}
  }
  const topCtx = topCards.filter(Boolean).map((p, idx) => ({ id: Number(p.id) || idx + 1, title: String(p.title || '').slice(0, 80), text: cardText(p), born: cardMs(p), dateRaw: cardDateStr(p), entities: [], topOrder: idx + 1 }))
  const _guide = actGuide(_act)
  const ctx = plan.blocks.length ? buildDeepContext({ evidenceBlocks: plan.blocks, top10: topCtx, order: 'evidence', budgetTokens, quoteMax: 240, instruct: true, guide: _act === 'fact' ? undefined : _guide }) : { text: '', fallback: 'no-evidence', tokenEstimate: 0 }
  // H141（C9 语用）：预设问句（"你不是说过…吗/你答应过/记得吗"）如果账上一条都没翻到——明说没翻到、别顺着编。
  const _qRaw = _q
  const _presup = /(?:不是|不是说|不是说过).{0,18}(?:吗|嘛)|答应过|你说过|你讲过|你之前说|你上次说|记得吗|还记得/.test(_qRaw)
  const _presupUnmet = _presup && !plan.blocks.length && !plan.ledger
  const presupText = _presupUnmet ? '【预设核对】账上没翻到这条——你说的是哪次/哪件事？别顺着编。' : ''
  // 答法卡：非事实类（考记忆/怨/续话/背书）即使没有第二跳证据也要把答法带进上下文；事实类走默认用法提示。
  const actText = _act !== 'fact' && !plan.blocks.length ? _guide : ''
  const text = [presupText, actText, _evApply ? evText : '', plan.ledger, ctx.text].filter(Boolean).join('\n\n')
  return {
    text,
    audit: {
      mode: 'h97-phrase+ledger', probes: plan.probesUsed.length, terms: plan.secondHop.termsUsed.length,
      blocks: plan.blocks.length, picked: plan.secondHop.picked.map((c) => ({ s: c.session, top: c.top, date: c.date, text: c.text.slice(0, 100) })),
      gap: (plan.gapCandidates || []).length, gapPicked: plan.gapCandidates || [],
      presupposition: _presup ? (_presupUnmet ? 'unmet' : 'met') : null,
      act: _act,
      ledger: !!plan.ledger, dateQ: isDateQuestion(query), tokens: ctx.tokenEstimate || 0, fallback: ctx.fallback || null,
      autoProbes: _autoAudit,
      ...(evAudit ? { eventIndex: evAudit } : {}),
    },
  }
}
