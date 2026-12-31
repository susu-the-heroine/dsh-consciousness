/**
 * H75 · 深答模式 v0 · 只读证据补齐（零 LLM / 零写库）
 * query + top10 → 有界第二跳 / 规则子问并集 / 证据块（≤6）。默认不进任何路径；仅 C2_DEEP=shadow|on。
 * 开关：C2_DEEP=shadow（只审计）| on（拼上下文）；未设/0/off = 关闭（零改动）。
 * 预算：C2_DEEP_BUDGET_TOK=16000、C2_DEEP_MAX_SESSIONS=8、C2_DEEP_SECOND_HOP=30；上限 6 块。
 */
import { strictBigrams } from './text.js'
import { deepRoute } from './query-router.js'

export const DEEP_DEFAULT_BUDGET_TOK = 16000
export const DEEP_DEFAULT_MAX_SESSIONS = 8
export const DEEP_MAX_BLOCKS = 6

export function deepMode(env = process.env) {
  const v = String((env && env.C2_DEEP) == null ? '' : env.C2_DEEP).trim().toLowerCase()
  if (v === 'shadow') return 'shadow'
  if (v === 'on' || v === '1' || v === 'true') return 'on'
  return ''
}
export function deepOrder(env = process.env) {
  return String((env && env.C2_DEEP_ORDER) || 'evidence').trim().toLowerCase() === 'chrono' ? 'chrono' : 'evidence'
}
export function deepBudget(env = process.env) {
  const n = Number(env && env.C2_DEEP_BUDGET_TOK)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : DEEP_DEFAULT_BUDGET_TOK
}
export function deepMaxSessions(env = process.env) {
  const n = Number(env && env.C2_DEEP_MAX_SESSIONS)
  return Number.isFinite(n) && n > 0 ? Math.min(8, Math.floor(n)) : DEEP_DEFAULT_MAX_SESSIONS
}
export function deepSecondHop(env = process.env) {
  const n = Number(env && env.C2_DEEP_SECOND_HOP)
  return Number.isFinite(n) && n > 0 ? Math.min(60, Math.floor(n)) : 30
}

export function estimateTokens(s) {
  return Math.ceil([...String(s || '')].length / 2)
}
export function normCard(x) {
  const p = x && typeof x === 'object' && x.p ? x.p : x
  return p && typeof p === 'object' ? p : null
}
export function cardId(p) {
  const n = Number(p && p.id)
  return Number.isFinite(n) && n > 0 ? n : 0
}
export function cardDate(p) {
  const ms = Number(p && (p.born || p.validFrom || p.eventAt))
  if (!Number.isFinite(ms) || ms <= 0) return ''
  const d = new Date(ms)
  const pad = (x) => String(x).padStart(2, '0')
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())
}
export function cardQuote(p, max = 140) {
  const t = String(p && (p.text || p.title) || '').replace(/\s+/g, ' ').trim()
  const a = [...t]
  return a.length > max ? a.slice(0, max).join('') + '…' : a.join('')
}

/** 规则拆问（不改原句）：A and B / 和 / 与；besides/除了；分别/各自；1–3 条（原句 + 拆分）。 */
export function splitSubqueries(query) {
  const q = String(query || '').trim()
  if (!q) return []
  const out = []
  const add = (s) => {
    const x = String(s || '').replace(/^[，,。；;、\s]+|[，,。；;、？?！!\s]+$/g, '').trim()
    if (x && [...x].length >= 1 && x !== q && !out.includes(x)) out.push(x)
  }
  const bm = q.match(/(?:besides|apart from|other than|except|除了|除).{0,18}?(?:之外|以外|外)?[，,：:\s]*(.+)$/i)
  if (bm) add(bm[1])
  if (/(?:\band\b|和|与|以及|分别|各自|\bboth\b|\beach\b|、)/i.test(q)) {
    const seg = q.replace(/[？?。.!！]+$/, '')
    for (const part of seg.split(/\s+and\s+|和|与|以及|、/i)) add(part)
  }
  return [q, ...out].slice(0, 3)
}

const V1_MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']
const V1_VERBS = /bought|made|make|buy|got|get|gave|give|wrote|write|built|build|visited|visit|went|started|start|began|begin|injured|injure|put|doing|eating|eats|likes|like|playing|played|watching|watched|reading|read/gi
function v1Cues(q) {
  const s = String(q || '')
  const names = new Set(); for (const m of s.matchAll(/\b([A-Z][a-z]{1,})\b/g)) names.add(m[1])
  const owner = (s.match(/\b([A-Z][a-z]+)'s\b/) || [])[1] || ''
  const wantsName = /\b(names?|named|called)\b|名字|叫什么/i.test(s)
  const years = [...s.matchAll(/\b(?:19|20)\d{2}\b/g)].map((m) => m[0])
  const months = V1_MONTHS.filter((m) => s.toLowerCase().includes(m))
  const verbs = new Set([...s.matchAll(V1_VERBS)].map((m) => m[0].toLowerCase()))
  const isWhy = /\bwhy\b|为什么|为何/i.test(s)
  return { names, owner, wantsName, years, months, verbs, isWhy }
}
const V1_STOPNAMES = new Set(['The', 'This', 'That', 'There', 'What', 'When', 'Where', 'Which', 'Who', 'How', 'Why', 'And', 'But', 'So', 'After', 'Before', 'Because', 'Well', 'Yeah', 'Thanks', 'Wow', 'Sounds', 'Awesome', 'Great', 'Good', 'Hey', 'Hi', 'Hello', 'Maybe', 'Also', 'Just', 'Now', 'Then', 'Here', 'Really', 'Very', 'Today', 'Yesterday', 'Tomorrow', 'Last', 'Next', 'One', 'Two', 'Some', 'All', 'Every', 'More', 'Most', 'Much', 'Many', 'First', 'Second', 'People', 'Someone', 'Something', 'Anyone', 'Anything', 'Everyone', 'Everything', 'Both', 'Each', 'Other', 'Another', 'Such', 'Even', 'Still', 'Only', 'Over', 'Under', 'Between', 'Around', 'Through', 'During', 'Without', 'Within', 'Along', 'Across', 'Behind', 'Beyond', 'Against', 'Among', 'Upon', 'While', 'Although', 'Though', 'Unless', 'Until', 'Whether', 'However', 'Instead', 'Meanwhile', 'Actually', 'Basically', 'Honestly', 'Obviously', 'Probably', 'Possibly', 'Certainly', 'Definitely', 'Absolutely', 'Especially', 'Usually', 'Often', 'Sometimes', 'Always', 'Never', 'Ever', 'Once', 'Twice', 'Again', 'Together', 'Alone', 'Away', 'Back', 'Down', 'Out', 'Off', 'Taking', 'Making', 'Being', 'Having', 'Doing', 'Going', 'Getting', 'Trying', 'Looking', 'Feeling', 'Thinking', 'Wanting', 'Loving', 'Living', 'Working', 'Playing', 'Helping', 'Sharing', 'Keeping', 'Finding', 'Giving', 'Telling', 'Asking', 'Saying', 'Talking', 'Writing', 'Reading', 'Watching', 'Listening', 'Learning', 'Teaching', 'Starting', 'Finishing', 'Planning', 'Hoping', 'Wishing', 'Needing', 'Liking', 'Enjoying', 'Spending', 'Buying', 'Selling', 'Building', 'Creating', 'Growing', 'Changing', 'Moving', 'Staying', 'Leaving', 'Coming', 'Returning', 'Visiting', 'Traveling', 'Exploring', 'Discovering', 'Remembering', 'Forgetting', 'Understanding', 'Knowing', 'Believing', 'Deciding', 'Choosing', 'Preferring', 'Missing', 'Caring', 'Supporting', 'Encouraging', 'Inspiring', 'Motivating', 'Challenging', 'Exciting', 'Amazing', 'Incredible', 'Wonderful', 'Fantastic', 'Beautiful', 'Lovely', 'Cute', 'Funny', 'Happy', 'Sad', 'Tired', 'Busy', 'Free', 'Ready', 'Sure', 'Able', 'Important', 'Special', 'Different', 'Similar', 'Same', 'New', 'Old', 'Young', 'Big', 'Small', 'Long', 'Short', 'High', 'Low', 'Hard', 'Easy', 'Fast', 'Slow', 'Early', 'Late', 'Right', 'Wrong', 'True', 'False', 'I', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday', 'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'])
function buildScored(pool, { q, top, subqueries, maxSessions, v1 = false }) {
  const qg = strictBigrams(subqueries.join(' '))
  const topEnts = new Set()
  for (const p of top) for (const e of (Array.isArray(p.entities) ? p.entities : [])) topEnts.add(String(e))
  const topDays = new Set(top.map(cardDate).filter(Boolean))
  const topIds = new Set(top.map(cardId).filter(Boolean))
  const cues = v1 ? v1Cues(q) : null
  const out = []
  let idx = 0
  for (const p of pool) {
    const id = cardId(p)
    if (!id || topIds.has(id) || p.dead || p.archived) continue
    const t = String(p.title || '') + ' ' + String(p.text || '')
    const g = strictBigrams(t)
    let subHits = 0
    for (const s of subqueries) {
      const sg = strictBigrams(s)
      let n = 0
      for (const x of sg) if (g.has(x)) n++
      subHits += Math.min(n, 3)
    }
    const sp = String(p.speaker || '')
    let entHits = 0
    for (const e of (Array.isArray(p.entities) ? p.entities : [])) {
      const es = String(e)
      if (es === sp) continue // H92 v1：说话人单独算 speakerHit，不重复给每个"他说的句子"加分
      if (topEnts.has(es) || (es.length >= 2 && q.includes(es))) entHits++
    }
    const dateHit = cardDate(p) && topDays.has(cardDate(p)) ? 1 : 0
    const rankBonus = Math.max(0, 1 - idx / 40)
    idx++
    // H92（H75 v1）：说话人/物主/名字/年月线索——"Andrew's dogs" 不能输给泛词 "dogs" 的 Audrey 会话；
    // "What are the names of…" 优先含 name/called/引号名 的句子；"May 2023" 优先带年月的句子。
    let extraScore = 0
    if (cues) {
      // 专名权重：只在问"谁的/叫什么/哪个"时启用（Scout、Canada）；其他题不奖励专名，防书名/狗名带偏。
      const pnW = (cues.owner || cues.wantsName || /\b(which|where|who|whose)\b/i.test(q)) ? 4 : 0
      const speakerHit = sp && cues.names.has(sp) ? 1 : 0
      const ownerHit = cues.owner && (sp === cues.owner || t.includes(cues.owner + "'s") || (sp === cues.owner && /\b(my|our|we|I)\b/.test(t))) ? 1 : 0
      const nameCue = cues.wantsName && (/\b(name[ds]?|called|goes by)\b/i.test(t) || /['"][A-Z][a-z]+['"]/.test(t)) ? 1 : 0
      // 句中"没在 top10/问句/说话人里"的专名（如 Scout/Toby/Buddy、Canada）——名字/地点题的关键信号。
      // 只数：引号里的名字 + 句首词之后的专名（句首大写是语法，不是名字；如 People/Seeing/Must 不算）。
      const skipNames = new Set([...topEnts, ...cues.names, sp, ...V1_STOPNAMES])
      const ci = t.indexOf(': ')
      const body = ci >= 0 ? t.slice(ci + 2) : t
      const bodyParts = body.split(/\s+/)
      const afterFirst = bodyParts.slice(1).join(' ')
      const quoted = [...body.matchAll(/['"]([A-Z][a-z]{2,})['"]/g)].map((m) => m[1])
      const unquoted = [...afterFirst.matchAll(/\b([A-Z][a-z]{2,})\b/g)].map((m) => m[1])
      const pn = [...new Set([...quoted, ...unquoted].filter((x) => !skipNames.has(x)))].slice(0, 2).length
      let dateCue = 0
      const cd = cardDate(p)
      for (const y of cues.years) if (cd.includes(y)) dateCue += 1
      for (const mo of cues.months) { const mm = String(V1_MONTHS.indexOf(mo) + 1).padStart(2, '0'); if (cd.slice(5, 7) === mm) dateCue += 1 }
      let verbCue = 0
      const tl = t.toLowerCase()
      for (const v of cues.verbs) if (new RegExp('\\b' + v + '\\b').test(tl)) verbCue += 1
      const whyCue = cues.isWhy && /\b(because|since|so that|after |instead|rather|relax|due to)\b/i.test(t) ? 1 : 0
      extraScore = speakerHit * 2.5 + ownerHit * 4 + nameCue * 4 + pn * pnW + dateCue * 2 + Math.min(verbCue, 2) * 3 + whyCue * 2
    }
    const score = subHits + entHits * 2 + dateHit * 1.5 + rankBonus + extraScore
    // 必须有真实关联（子问命中/实体/同日）；只有原排名余量不算证据，防混无关卡。
    if (subHits + entHits + dateHit > 0) out.push({ p, id, score, why: { subHits, entHits, dateHit, rankBonus: Math.round(rankBonus * 100) / 100 } })
  }
  out.sort((a, b) => b.score - a.score || a.id - b.id)
  return out.slice(0, Math.max(maxSessions * 3, 12))
}

/**
 * @param {{query:string, top10?:any[], extra?:any[], points?:any[], mode?:string, budgetTokens?:number, maxSessions?:number, secondHopLimit?:number}} input
 * @returns {{mode:string, triggered:boolean, deep:boolean, route:object, subqueries:string[], topIds:number[], added:any[], evidenceBlocks:any[], tokenEstimate:number, baseTokenEstimate:number, budgetTokens:number, maxSessions:number, fallback:string|null, capped:boolean}}
 */
export function buildDeepEvidence(input = {}) {
  const { query, top10 = [], extra = [], points = [], mode = 'on' } = input
  const q = String(query || '').trim()
  const route = deepRoute(q)
  const top = []
  const topSeen = new Set()
  for (const raw of (Array.isArray(top10) ? top10 : [])) {
    const p = normCard(raw)
    const id = cardId(p)
    if (!p || !id || topSeen.has(id)) continue
    topSeen.add(id)
    top.push(p)
    if (top.length >= 10) break
  }
  // H96：可选 probes（由 host/LLM 做的查询改写词/短语）并入子问；不传时与 v0/v1 完全一致。
  const probes = Array.isArray(input.probes) ? input.probes.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 10) : []
  const subqueries = [...splitSubqueries(q), ...probes]
  const budgetTokens = Number.isFinite(Number(input.budgetTokens)) && Number(input.budgetTokens) > 0 ? Math.floor(Number(input.budgetTokens)) : deepBudget()
  const maxSessions = Number.isFinite(Number(input.maxSessions)) && Number(input.maxSessions) > 0 ? Math.min(8, Math.floor(Number(input.maxSessions))) : deepMaxSessions()
  const secondHopLimit = Number.isFinite(Number(input.secondHopLimit)) && Number(input.secondHopLimit) > 0 ? Math.min(60, Math.floor(Number(input.secondHopLimit))) : deepSecondHop()
  // H92（H75 v1）可选参数（不传时行为与 v0 完全一致）：
  // maxBlocks：最多几块（≤6）；perSession+sessionOf：每个 session 最多几块（证据多样性）；
  // quoteMax：证据块引文长度上限（v0=140；v1=220，取完整句）。
  const maxBlocks = Number.isFinite(Number(input.maxBlocks)) && Number(input.maxBlocks) > 0 ? Math.min(DEEP_MAX_BLOCKS, Math.floor(Number(input.maxBlocks))) : DEEP_MAX_BLOCKS
  const perSession = Number.isFinite(Number(input.perSession)) && Number(input.perSession) > 0 ? Math.floor(Number(input.perSession)) : 0
  const sessionOf = typeof input.sessionOf === 'function' ? input.sessionOf : null
  const quoteMax = Number.isFinite(Number(input.quoteMax)) && Number(input.quoteMax) > 0 ? Math.min(400, Math.floor(Number(input.quoteMax))) : 140
  const poolLimit = Number.isFinite(Number(input.poolLimit)) && Number(input.poolLimit) > 0 ? Math.floor(Number(input.poolLimit)) : Math.min(60, secondHopLimit * 2)
  const baseText = top.map((p) => cardQuote(p, 140)).join('\n')
  const baseTokenEstimate = estimateTokens(baseText)
  const ret = {
    mode, triggered: route.deep === true, deep: route.deep === true, route, subqueries,
    topIds: top.map(cardId), added: [], evidenceBlocks: [], tokenEstimate: 0,
    baseTokenEstimate, budgetTokens, maxSessions, secondHopLimit, fallback: null, capped: false,
  }
  if (!route.deep) return { ...ret, fallback: 'not-deep-route' }
  if (!top.length) return { ...ret, fallback: 'no-top10' }
  if (baseTokenEstimate >= budgetTokens) return { ...ret, fallback: 'base-over-budget' }
  // 小夹具/短卡保底 96 token，正常卡按 ≤+60% 余量；总预算硬顶。
  const extraBudget = Math.min(Math.max(96, Math.floor(baseTokenEstimate * 0.6)), budgetTokens - baseTokenEstimate)
  if (extraBudget < 8) return { ...ret, fallback: 'no-budget' }
  // 有界候选：extra（同检索更深位置）+ 同实体/同日邻居（points 只读前 200）；去重、排除 top10。
  const pool = []
  const seen = new Set(topSeen)
  for (const raw of [...(Array.isArray(extra) ? extra : []), ...(Array.isArray(points) ? points.slice(0, 200) : [])]) {
    const p = normCard(raw)
    const id = cardId(p)
    if (!p || !id || seen.has(id)) continue
    seen.add(id); pool.push(p)
    if (pool.length >= poolLimit) break
  }
  const v1 = input.v1 === true
  const cands = buildScored(pool, { q, top, subqueries, maxSessions, v1 })
  if (!cands.length) return { ...ret, fallback: 'no-new-evidence' }
  const added = []
  let used = 0
  const sessCount = new Map()
  for (const c of cands.slice(0, Math.max(secondHopLimit, maxSessions))) {
    if (added.length >= maxSessions) break
    if (added.length >= maxBlocks) break
    if (perSession && sessionOf) {
      const s = sessionOf(c.id)
      if ((sessCount.get(s) || 0) >= perSession) continue
    }
    const quote = cardQuote(c.p, quoteMax)
    const tok = estimateTokens(quote) + 6
    if (used + tok > extraBudget) {
      if (!added.length) return { ...ret, fallback: 'over-budget' }
      continue
    }
    used += tok
    if (perSession && sessionOf) {
      const s = sessionOf(c.id)
      sessCount.set(s, (sessCount.get(s) || 0) + 1)
    }
    added.push({
      id: c.id, title: String(c.p.title || ''), date: cardDate(c.p), quote,
      source: 'second-hop', score: Math.round(c.score * 100) / 100, why: c.why, tokens: tok,
    })
  }
  if (!added.length) return { ...ret, fallback: 'over-budget' }
  return {
    ...ret,
    added,
    evidenceBlocks: added.slice(0, maxBlocks).map((x) => ({
      id: x.id, title: x.title, date: x.date, quote: x.quote, source: x.source, score: x.score,
    })),
    tokenEstimate: used,
    fallback: null,
    capped: cands.length > added.length,
  }
}

/** 证据包审计摘要（shadow 只记录这层；不改变 log/上下文）。 */
export function deepAudit(pkt) {
  return {
    mode: pkt && pkt.mode, triggered: !!(pkt && pkt.triggered), route: pkt && pkt.route,
    subqueries: pkt && pkt.subqueries, added: ((pkt && pkt.added) || []).map((x) => x.id),
    blocks: ((pkt && pkt.evidenceBlocks) || []).length, tokens: (pkt && pkt.tokenEstimate) || 0,
    baseTokens: (pkt && pkt.baseTokenEstimate) || 0, budgetTokens: pkt && pkt.budgetTokens,
    fallback: pkt && pkt.fallback, capped: !!(pkt && pkt.capped),
  }
}
