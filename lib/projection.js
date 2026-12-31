/**
 * R-P2-08 · 图式（schema）与叙事（narrative）只读投影
 * =====================================================
 * 来源：docs/research/11-consolidation.md §3.5/§3.6/§4.9、docs/调研-叙事身份与关系连续性-20261229.md §2.1/§2.4。
 *
 * 硬边界（写在代码里，不靠调用方自觉）：
 *   · 只读：本模块不 import fs、不写任何文件；输入 data 只读，不改一个字段。
 *   · 不落新 kind：不新增 KINDS，也不往 data.points 里放东西；投影只存在于返回值里。
 *   · 不自动注入：注入层（inject.js）不引用本模块；这里也没有任何「推进注入」的钩子。
 *   · 不自动晋升：不确认/不写回认识，不把图式变成规矩/事实/承诺；autoPromote 恒 false。
 *   · 从 active 认识派生：当前库的状态机是 proposed / supported / confirmed / retired，
 *     本模块把 supported、confirmed（以及未来的 active）算 active；proposed（候选）、retired 不参与
 *     图式/意义，retired 只可能作为 oldViews（旧看法，带锚才留）。
 *   · 每条带证据 id：证据必须能在同一份 data 里解析到一张活着、非认识、非隔离、未过期的卡；
 *     解析不到就整条跳过——所以输出里「无锚」恒为 0。
 *   · 反脸谱：写不出 when + expect 的不是图式；类型词 / 绝对量词 / 把动机当事实的，跳过；
 *     贴标签率由 auditProjection() 复算，阈值 ≤5%。
 *   · 例外优先：例外数 ≥ 支持数 → contested；没有反例搜索记录或不足 2 条认识 → 不标 active。
 *
 * 设计取舍：narrative 只做「意义层」，不再铺一遍事件年表——年表由 memory_story/buildStoryline
 * 负责（R-P2-07），这里不重复；叙事只回答「这一路她怎么看、以前怎么看」。
 */

/** schema 的展示抬头：先说是投影、不是事实。 */
export const SCHEMA_LABEL = '图式（if-then 条件行为；只读投影，不是事实，不落库、不注入）'
/** narrative 的展示抬头：她的看法，不是事实清单。 */
export const NARRATIVE_LABEL = '她的看法，不是事实清单（只读投影，不是证据，不落库、不注入）'

/** 当前库的 active 状态（supported/confirmed）；未来接入研究稿的 active 也算。 */
export const ACTIVE_INSIGHT_STATUSES = Object.freeze(['supported', 'confirmed', 'active'])
/** 退休/沉底：不参与图式/意义，只可能进 oldViews。 */
export const RETIRED_INSIGHT_STATUSES = Object.freeze(['retired', 'dormant'])

/** 类型词/脸谱词（研究 §3.8 禁用词表的可执行子集）。命中 → 不投影。 */
export const LABEL_WORDS = Object.freeze([
  '控制狂', '回避型', '自恋型', '自恋', '缺爱', '嘴硬心软', '刀子嘴豆腐心', '大男子主义', '直男癌', '直男',
  '妈宝', '巨婴', '社恐', '讨好型', '完美主义', '强迫症', '玻璃心', '戏精', '杠精', '老好人', '工作狂',
  '恋爱脑', '偏执型', '边缘型', '表演型', '焦虑型', '依赖型', '自卑型', '型人格', '主义者', '人格障碍',
  '他这个人', '他这种人', '她这个人', '她这种人', '他就是', '她就是',
])

/** 绝对量词/无范围总述（研究 §3.8「禁用无量词定性」）。命中 → 不投影。 */
export const ABSOLUTE_WORDS = Object.freeze([
  '永远', '从来不', '从来没有', '从不', '总是', '向来', '这辈子', '天生', '骨子里', '本质上',
  '百分之百', '绝对', '无论何时', '任何时候', '每时每刻', '所有时候', '一直',
])

/** 能软化「动机/推断」的词；叙事里出现这些词才允许带动机类读法，且必须标成「我推的」。 */
export const HEDGE_WORDS = Object.freeze([
  '我猜', '我推的', '我推', '我觉得', '我想', '按我看', '当时觉得', '当时的理解', '没问过',
  '可能', '也许', '大概', '似乎', '看起来', '好像', '说不定', '估计', '或许', '更可能', '往往',
])

/** 类型词的模式（补词表漏掉的「他是个…狂/型/癖/症/主义/人格」）。 */
const TYPE_PATTERNS = [
  /(?:他|她)(?:就是|是个|是)(?:一个|个)?[^，。；;]{0,8}(?:狂|型人格|型|癖|症|主义|人格|患者)/,
  /(?:他|她)(?:这个人|这种人)/,
]

/**
 * 把动机/意图/态度当事实的写法；schema 一律不收；叙事只收带 HEDGE_WORDS 的。
 * 注意「他在意的项目 / 他在乎的事」是定语（条件里常见），不算把动机当事实；
 * 只有「他在意的是… / 他在乎你 / 他不在乎」这种谓语才算。负向断言 `(?!的(?!是))` 就是干这个的。
 */
const MOTIVE_PATTERNS = [
  /(?:他|她)(?:其实|根本|就是|只是|明明|故意|存心|内心|心底里|真的|确实)?(?:不想|想(?!了|起来|到)|害怕|怕(?!的(?!是))|讨厌|恨|嫉妒|愧疚|心疼|拿你当|把你当|当你是|利用|依赖|为了)/,
  /(?:他|她)(?:其实|根本|就是|只是|真的|确实)?(?:很|特别|非常|最)?(?:在乎|在意)(?!的(?!是))/,
  /(?:他|她)(?:其实|根本|就是|只是|真的|确实)?(?:不|并不|根本不|完全不)?(?:在乎|在意)(?:你|我|他|她|这个|那个|结果|感受|面子|[，。；;！？!?]|$)/,
  /(?:因为|出于)[^。；;]{0,8}(?:怕|想|在乎|恨|不想)(?:被|让|他|她|自己)?/,
  /(?:他|她)(?:就是|其实是)(?:想|要|在|为了)/,
]

/** 不能当 `when` 的宽泛/绝对条件（研究 §3.5 硬规则 4）。 */
const WHEN_BROAD_RE = /任何时候|无论何时|所有时候|无时无刻|每时每刻|总是|永远|从来|向来|一直|有时候|有时/
/** 展示/审计里用来判断「不要给无锚总述」的补充词；只作审计，不参与生成。 */
const GENERIC_ALWAYS_RE = /我们一直|你总是|你从来|他永远|他就是|他从不/

/* ------------------------------------------------------------------ *
 * 小工具
 * ------------------------------------------------------------------ */
function str(v) {
  return typeof v === 'string' ? v : (v == null ? '' : String(v))
}
function clean(s) {
  return str(s).replace(/\s+/g, ' ').trim().replace(/[；;，,。.\s]+$/, '')
}
function uniq(list) {
  const out = []
  for (const x of list || []) if (x != null && !out.includes(x)) out.push(x)
  return out
}
function numId(x) {
  const raw = x && typeof x === 'object' ? (x.pointId ?? x.id ?? x.cardId ?? 0) : x
  const n = Number(raw)
  return Number.isFinite(n) && n > 0 ? n : 0
}
function numIds(arr) {
  const out = []
  for (const x of Array.isArray(arr) ? arr : []) {
    const n = numId(x)
    if (n && !out.includes(n)) out.push(n)
  }
  return out
}
function normKey(s) {
  return str(s).toLowerCase().replace(/[\s，,。.、；;：:！!？?（）()\[\]【】「」『』"'“”‘’—\-_/\\]/g, '')
}
function fmtDay(ms) {
  const n = Number(ms) || 0
  if (!n) return ''
  try {
    const d = new Date(n)
    const p = (x) => String(x).padStart(2, '0')
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate())
  } catch {
    return ''
  }
}
function clip(s, n = 80) {
  const t = clean(s)
  return t.length > n ? t.slice(0, n) + '…' : t
}
function nestedOf(p) {
  const n = p && p.insight
  return n && typeof n === 'object' && !Array.isArray(n) ? n : null
}

/* ------------------------------------------------------------------ *
 * 反脸谱检测（导出给测试/审计/文档复用）
 * ------------------------------------------------------------------ */
/** 找类型词/脸谱词。返回命中的词（先长后短，去重）。 */
export function findTypeLabels(text) {
  const t = str(text)
  if (!t) return []
  const hits = []
  const words = [...LABEL_WORDS].sort((a, b) => b.length - a.length)
  for (const w of words) {
    if (!t.includes(w)) continue
    if (hits.some((h) => h.includes(w))) continue
    hits.push(w)
  }
  for (const re of TYPE_PATTERNS) {
    const m = t.match(re)
    if (m && m[0] && !hits.some((h) => h.includes(m[0]) || m[0].includes(h))) hits.push(m[0])
  }
  return hits
}
/** 找绝对量词/无范围总述。 */
export function findAbsolutes(text) {
  const t = str(text)
  if (!t) return []
  const hits = []
  const words = [...ABSOLUTE_WORDS].sort((a, b) => b.length - a.length)
  for (const w of words) {
    if (!t.includes(w)) continue
    if (hits.some((h) => h.includes(w))) continue
    hits.push(w)
  }
  return hits
}
/** 找「把动机当事实」的句式（不管有没有 hedge；调用方自己决定是否放行 hedge）。 */
export function findMotiveClaims(text) {
  const t = str(text)
  if (!t) return []
  const hits = []
  for (const re of MOTIVE_PATTERNS) {
    const m = t.match(re)
    if (m && m[0] && !hits.includes(m[0])) hits.push(m[0])
  }
  return hits
}
/** 文本里有没有软化词（我猜/可能/看起来…）。 */
export function hasHedge(text) {
  const t = str(text)
  return HEDGE_WORDS.some((w) => t.includes(w))
}
/** 一条文本的标签风险汇总：type / absolute / motive（motive 只在无软化词时算 asFact）。 */
export function labelHitsOf(text) {
  const type = findTypeLabels(text)
  const absolute = findAbsolutes(text)
  const motiveRaw = findMotiveClaims(text)
  const hedged = hasHedge(text)
  return {
    type,
    absolute,
    motive: motiveRaw,
    motiveAsFact: hedged ? [] : motiveRaw,
    hedged,
    any: type.length > 0 || absolute.length > 0 || motiveRaw.length > 0,
  }
}

/* ------------------------------------------------------------------ *
 * 认识的只读视图（兼容当前扁平字段与研究稿的 p.insight.* 嵌套字段）
 * ------------------------------------------------------------------ */
export function insightStatusOf(p) {
  const n = nestedOf(p)
  return str((n && n.status) || (p && p.status) || 'proposed').trim().toLowerCase()
}
export function isInsightPoint(p) {
  return !!(p && typeof p === 'object' && p.kind === 'insight')
}
function isAlivePoint(p, now) {
  if (!p || typeof p !== 'object') return false
  if (p.dead || p.archived || p.quarantined) return false
  if (p.needsReview || p.doubted) return false
  if (p.validUntil && Number(p.validUntil) > 0 && Number(p.validUntil) <= now) return false
  return true
}
/** 这条认识是不是「active」：活着的、不被待复核/怀疑压着的、状态是 supported/confirmed/active。 */
export function isActiveInsight(p, now = Date.now()) {
  if (!isInsightPoint(p)) return false
  if (!isAlivePoint(p, now)) return false
  return ACTIVE_INSIGHT_STATUSES.includes(insightStatusOf(p))
}
/** 取一份 data（或 {points}、或 points 数组）里的 active 认识。 */
export function activeInsightPoints(data, opts = {}) {
  const now = Number(opts.now) || Date.now()
  const points = pointsOf(data)
  return points.filter((p) => isActiveInsight(p, now)).sort((a, b) => Number(a.id) - Number(b.id))
}
function pointsOf(data) {
  if (Array.isArray(data)) return data
  return data && Array.isArray(data.points) ? data.points : []
}

function inferAbout(claim) {
  const c = str(claim)
  if (/[咱我]们/.test(c)) return 'us'
  if (/[他她]/.test(c)) return 'he'
  if (/(?:^|[，,。；;])\s*我(?:当时|现在|猜|觉得|想|推|这么看|以为)/.test(c) || /^我/.test(c)) return 'self'
  return 'world'
}

/** 把一条认识（当前字段或研究稿嵌套字段）归一成只读视图。 */
function viewOf(p) {
  const n = nestedOf(p)
  const claim = clean((n && n.claim) || p.claim || p.titleFull || p.title || p.text || '')
  const status = insightStatusOf(p)
  const basis = (n && n.basis && typeof n.basis === 'object') ? n.basis : (p.basis && typeof p.basis === 'object' ? p.basis : {})
  const rawRevision = Array.isArray(n && n.revisions) ? n.revisions : (Array.isArray(p.revisions) ? p.revisions : [])
  const revisions = rawRevision.map((r, i) => ({
    v: Number(r && r.v) || (i + 1),
    at: Number(r && r.at) || 0,
    action: str(r && r.action),
    from: clean(r && (r.from ?? r.old)),
    to: clean(r && (r.to ?? r.new)),
    reason: clip(r && (r.reason || r.note), 120),
    evidenceIds: numIds(r && r.evidenceIds),
  }))
  const entitiesRaw = (n && Array.isArray(n.entities)) ? n.entities : (Array.isArray(p.entities) ? p.entities : [])
  const entities = uniq(entitiesRaw.map((x) => clean(x)).filter(Boolean))
  const alternativesRaw = (n && Array.isArray(n.alternatives)) ? n.alternatives : (Array.isArray(p.alternatives) ? p.alternatives : [])
  const alternatives = alternativesRaw.map((a) => {
    if (typeof a === 'string') return clean(a)
    return clean((a && (a.text || a.why)) || '')
  }).filter(Boolean)
  const counterRaw = (n && Array.isArray(n.counter)) ? n.counter : []
  const nestedCounters = counterRaw.map((c) => ({
    pointId: numId(c && (c.pointId ?? c.id)),
    text: clean((c && (c.quote || c.note)) || ''),
    note: clip(c && c.note, 120),
    strength: str(c && c.strength),
    by: str(c && c.by),
    at: Number(c && c.at) || 0,
  }))
  const evidenceRaw = (n && Array.isArray(n.evidence))
    ? n.evidence.map((e) => numId(e && (e.pointId ?? e.id)))
    : (Array.isArray(p.evidence) ? p.evidence.map((e) => numId(e && (e.pointId ?? e.id))) : [])
  const evidenceIds = numIds(
    (n && Array.isArray(n.evidenceIds) && n.evidenceIds.length ? n.evidenceIds : null)
    || p.evidenceIds
    || evidenceRaw,
  )
  const counterIds = numIds(
    (n && Array.isArray(n.counterIds) && n.counterIds.length ? n.counterIds : null)
    || p.counterIds
    || nestedCounters.map((c) => c.pointId),
  )
  const conflictWith = numIds(p.conflictWith)
  const learnedAt = Number((n && n.learnedAt) || p.learnedAt || p.createdAt || p.addedAt || 0) || 0
  const revAt = revisions.reduce((m, r) => Math.max(m, Number(r.at) || 0), 0)
  const spanRaw = (n && n.span) || p.span
  const span = spanRaw && typeof spanRaw === 'object' && (Number(spanRaw.from) || Number(spanRaw.to))
    ? { from: Number(spanRaw.from) || 0, to: Number(spanRaw.to) || 0 }
    : null
  return {
    raw: p,
    id: Number(p.id) || 0,
    claim,
    status,
    scope: clean((n && n.scope) || p.scope || ''),
    falsifier: clean((n && n.falsifier) || p.falsifier || ''),
    evidenceIds,
    counterIds,
    conflictWith,
    nestedCounters,
    schemaKey: str((n && n.schemaKey) || p.schemaKey || '').trim(),
    about: str((n && n.about) || p.about || '').trim().toLowerCase() || inferAbout(claim),
    entities,
    alternatives,
    when: clean((n && n.when) || p.when || ''),
    expect: clean((n && n.expect) || p.expect || ''),
    form: str((n && n.form) || p.form || ''),
    revisions,
    basis,
    counterSearchedAt: Math.max(
      Number(basis.counterSearchedAt) || 0,
      Number((n && n.counterSearchedAt) || p.counterSearchedAt || 0) || 0,
      revisions.filter((r) => r.action === 'counter').reduce((m, r) => Math.max(m, r.at), 0),
    ),
    lastConfirmedAt: Math.max(
      Number((n && n.userConfirmedAt) || p.userConfirmedAt || 0) || 0,
      Number((n && n.confirmedAt) || p.confirmedAt || 0) || 0,
      revisions.filter((r) => r.action === 'confirm').reduce((m, r) => Math.max(m, r.at), 0),
    ),
    retiredAt: Math.max(
      Number((n && n.retiredAt) || p.retiredAt || 0) || 0,
      revisions.filter((r) => r.action === 'retire' || r.action === 'archive').reduce((m, r) => Math.max(m, r.at), 0),
    ),
    learnedAt,
    revAt,
    born: Number(p.born) || 0,
    confidence: Number.isFinite(Number((n && n.confidence) ?? p.confidence)) ? Number((n && n.confidence) ?? p.confidence) : null,
    span,
    // 旧看法可能写在 revisions[].from，或研究稿的 insight.revisions[].from
    oldTexts: revisions.filter((r) => r.from && r.from !== claim).map((r) => ({
      text: r.from, at: r.at || revAt || learnedAt || 0, to: r.to || claim, v: r.v, evidenceIds: r.evidenceIds, reason: r.reason,
    })),
  }
}

/* ------------------------------------------------------------------ *
 * 锚点解析：证据必须落到同一份 data 里的一张真卡上
 * ------------------------------------------------------------------ */
function buildIndex(data, now) {
  const points = pointsOf(data)
  const byId = new Map()
  for (const p of points) {
    if (p && Number.isFinite(Number(p.id))) byId.set(Number(p.id), p)
  }
  const anchorCard = (card) => {
    if (!card) return { ok: false, why: 'missing' }
    if (card.kind === 'insight') return { ok: false, why: 'insight-not-evidence' }
    if (card.dead) return { ok: false, why: 'dead' }
    if (card.quarantined) return { ok: false, why: 'quarantined' }
    if (card.archived) return { ok: true, weak: 'archived', card }
    if (card.validUntil && Number(card.validUntil) > 0 && Number(card.validUntil) <= now) return { ok: false, why: 'expired' }
    if (card.supersededBy || card.needsReview || card.doubted) return { ok: true, weak: 'doubted-or-superseded', card }
    return { ok: true, weak: '', card }
  }
  return { points, byId, anchorCard }
}
function resolveIds(ids, viewId, idx) {
  const valid = []
  const invalid = []
  const weak = []
  for (const id of uniq(ids || [])) {
    if (id === viewId) { invalid.push({ id, why: 'self' }); continue }
    const r = idx.anchorCard(idx.byId.get(id))
    if (!r.ok) { invalid.push({ id, why: r.why }); continue }
    valid.push(id)
    if (r.weak) weak.push(id)
  }
  return { valid, invalid, weak }
}
function cardTime(card) {
  if (!card) return { at: 0, estimated: false }
  const at = Number(card.eventAt) || Number(card.born) || Number(card.validFrom) || 0
  return { at, estimated: !!card.bornEstimated && !card.eventAt }
}
function cardText(card, n = 70) {
  if (!card) return ''
  return clip(card.title || card.titleFull || card.text || '', n)
}

/* ------------------------------------------------------------------ *
 * 条件—预期：只从认识已有的措辞里拆，不替它编
 * ------------------------------------------------------------------ */
function fromClaimCondition(claim) {
  const c = clean(claim)
  if (!c) return null
  let m
  // 当……时，…… / 在……时，…… / ……的时候，……
  if ((m = c.match(/^当(.+?)(的?时候|时)[，,：:\s]+(.+)$/))) return { when: clean(m[1] + m[2]), expect: clean(m[3]), whenSource: 'claim' }
  if ((m = c.match(/^在(.+?)(的?时候|时)[，,：:\s]+(.+)$/))) return { when: clean(m[1] + m[2]), expect: clean(m[3]), whenSource: 'claim' }
  if ((m = c.match(/^如果(.+?)[，,：:\s]+(.+)$/))) return { when: clean('如果' + m[1]), expect: clean(m[2]), whenSource: 'claim' }
  if ((m = c.match(/^(.+?)(的?时候|时)[，,：:\s]+(.+)$/))) return { when: clean(m[1] + m[2]), expect: clean(m[3]), whenSource: 'claim' }
  // ……上/中，他更可能……（如「真投入的项目上，他会盯数字」）
  if ((m = c.match(/^(.+?)(?:上|中|里)[，,：:\s]+(.+)$/))) {
    if (m[1].length <= 20 && /^(?:他|她|我|咱|更|通常|常|往往|一般|会|不|先)/.test(m[2])) {
      return { when: clean(m[1] + '时'), expect: clean(m[2]), whenSource: 'claim' }
    }
  }
  return null
}
function whenFromScope(scope) {
  const s = clean(scope)
  if (!s) return ''
  if (/时|的时候|起/.test(s)) return s
  return '在「' + clip(s, 60) + '」这件事上'
}
/** 导出的纯函数：给一条认识拆 when/expect（不做门禁；供测试与说明用）。 */
export function conditionOf(point) {
  const v = viewOf(point || {})
  if (v.when && v.expect) return { when: v.when, expect: v.expect, whenSource: 'structured', expectSource: 'structured' }
  const fromClaim = fromClaimCondition(v.claim)
  if (fromClaim) return { ...fromClaim, expectSource: 'claim' }
  if (v.scope) return { when: whenFromScope(v.scope), expect: v.claim, whenSource: 'scope', expectSource: 'claim' }
  if (v.entities.length) return { when: '聊到「' + v.entities.slice(0, 3).join('、') + '」时', expect: v.claim, whenSource: 'entities', expectSource: 'claim' }
  return null
}

/* ------------------------------------------------------------------ *
 * 图式投影（schemaOf）
 * ------------------------------------------------------------------ */
/**
 * 从 active 认识投影出「条件—预期—例外」结构。
 * @param {object|object[]} data 识海 data（{points}）或 points 数组；只读，不修改。
 * @param {{ now?: number, max?: number }} opts
 */
export function schemaOf(data, opts = {}) {
  const now = Number(opts.now) || Date.now()
  const max = Math.max(1, Number(opts.max) || 40)
  const idx = buildIndex(data, now)
  const allInsights = idx.points.filter((p) => isInsightPoint(p))
  const active = activeInsightPoints(data, { now })
  const skipped = []
  let inactiveCount = 0

  const groups = new Map()
  for (const p of allInsights) {
    if (!isActiveInsight(p, now)) { inactiveCount++; continue }
    const v = viewOf(p)
    const skip = (reason, detail = '') => skipped.push({ insightId: v.id, reason, detail, projection: 'schema' })
    if (!v.claim) { skip('empty-claim'); continue }

    // 证据锚：至少 1 张真卡；否则整条不投。
    const ev = resolveIds(v.evidenceIds, v.id, idx)
    if (!ev.valid.length) { skip('unanchored', ev.invalid.map((x) => '#' + x.id + ':' + x.why).join(',') || '没有证据 id'); continue }

    // 反脸谱/不写动机：claim 先过一遍。
    const claimHits = labelHitsOf(v.claim)
    if (claimHits.type.length) { skip('label', 'claim 有类型词：' + claimHits.type.join('、')); continue }
    if (claimHits.absolute.length) { skip('label', 'claim 有无范围总述：' + claimHits.absolute.join('、')); continue }
    if (claimHits.motive.length) { skip('motive', 'claim 把动机当事实：' + claimHits.motive.join('、')); continue }

    // 条件—预期：写不出就不算图式。
    const cond = conditionOf(p)
    if (!cond || !cond.when) { skip('missing-when', '写不出 when（条件）——不是图式'); continue }
    if (!cond.expect) { skip('missing-expect', '写不出 expect（预期行为）'); continue }
    if (WHEN_BROAD_RE.test(cond.when)) { skip('label', 'when 太宽/绝对：' + clip(cond.when, 30)); continue }
    if (cond.when === cond.expect) { skip('missing-expect', 'when 和 expect 是同一句'); continue }
    const expectHits = labelHitsOf(cond.expect)
    if (expectHits.type.length) { skip('label', 'expect 有类型词：' + expectHits.type.join('、')); continue }
    if (expectHits.absolute.length) { skip('label', 'expect 有无范围总述：' + expectHits.absolute.join('、')); continue }
    if (expectHits.motive.length) { skip('motive', 'expect 把动机当事实：' + expectHits.motive.join('、')); continue }

    // 反例/冲突：挂到反例卡上的才算；解析不到的记 invalid，不冒充。
    const ctr = resolveIds(v.counterIds, v.id, idx)
    const conflictCtr = resolveIds(v.conflictWith, v.id, idx)
    const counterValid = uniq([...ctr.valid, ...conflictCtr.valid]).filter((id) => !ev.valid.includes(id))
    const counterIds = counterValid
    const invalidCounterIds = [...ctr.invalid, ...conflictCtr.invalid]

    const groupKey = v.schemaKey ? 'schemaKey:' + v.schemaKey : 'derived:' + (v.about || 'he') + '|' + normKey(cond.when)
    if (!groups.has(groupKey)) {
      groups.set(groupKey, {
        key: v.schemaKey || ((v.about || 'he') + '|' + (normKey(cond.when).slice(0, 40) || 'when')),
        views: [], viewEvidence: [], whens: [], expects: [], evidenceIds: [], weakEvidenceIds: [], counterIds: [], invalidCounterIds: [],
        nestedCounters: [], counterSearchedAt: 0, lastConfirmedAt: 0, falsifiers: [], scopes: [], alternatives: [],
      })
    }
    const g = groups.get(groupKey)
    g.views.push(v)
    g.viewEvidence.push(ev.valid)
    g.whens.push({ insightId: v.id, when: cond.when, source: cond.whenSource })
    g.expects.push({ insightId: v.id, expect: cond.expect, source: cond.expectSource })
    for (const id of ev.valid) if (!g.evidenceIds.includes(id)) g.evidenceIds.push(id)
    for (const id of ev.weak) if (!g.weakEvidenceIds.includes(id)) g.weakEvidenceIds.push(id)
    for (const id of counterIds) if (!g.counterIds.includes(id)) g.counterIds.push(id)
    for (const x of invalidCounterIds) if (!g.invalidCounterIds.some((y) => y.id === x.id)) g.invalidCounterIds.push(x)
    for (const c of v.nestedCounters) if (!g.nestedCounters.some((y) => y.pointId === c.pointId && y.text === c.text)) g.nestedCounters.push({ ...c, insightId: v.id })
    g.counterSearchedAt = Math.max(g.counterSearchedAt, v.counterSearchedAt)
    g.lastConfirmedAt = Math.max(g.lastConfirmedAt, v.lastConfirmedAt)
    if (v.falsifier) g.falsifiers.push({ insightId: v.id, text: v.falsifier })
    if (v.scope) g.scopes.push({ insightId: v.id, text: v.scope })
    for (const a of v.alternatives) if (!g.alternatives.includes(a)) g.alternatives.push(a)
  }

  const items = []
  for (const g of groups.values()) {
    const insightIds = uniq(g.views.map((v) => v.id)).sort((a, b) => a - b)
    const evidenceIds = uniq(g.evidenceIds).sort((a, b) => a - b)
    const weakEvidenceIds = uniq(g.weakEvidenceIds).sort((a, b) => a - b)
    const counterIds = uniq(g.counterIds).sort((a, b) => a - b)
    const exceptions = []
    // 1) 嵌套反例（研究稿 p.insight.counter[]）：自带 note/strength/quote 的写清楚
    for (const c of g.nestedCounters) {
      const card = c.pointId ? idx.byId.get(c.pointId) : null
      const anchorOk = c.pointId && idx.anchorCard(card).ok && c.pointId !== c.insightId
      exceptions.push({
        text: c.text || cardText(card, 70) || '（这条反例没写原话/摘要）',
        counterId: anchorOk ? c.pointId : null,
        insightId: c.insightId || insightIds[0] || 0,
        via: 'nested-counter',
        strength: c.strength || '',
        by: c.by || '',
        note: c.note || '',
      })
    }
    // 2) 卡级反例：counterIds / conflictWith，落到真卡上才有正文；
    //    若同一张卡已在嵌套反例里写过（带 strength/note），不再重复列一遍。
    const nestedCounterIds = new Set(exceptions.map((e) => e.counterId).filter((x) => x != null))
    for (const cid of counterIds) {
      if (nestedCounterIds.has(cid)) continue
      const card = idx.byId.get(cid)
      const owners = g.views.filter((v) => v.counterIds.includes(cid) || v.conflictWith.includes(cid)).map((v) => v.id)
      const via = g.views.some((v) => v.conflictWith.includes(cid)) ? 'conflict' : 'counter'
      exceptions.push({
        text: cardText(card, 70) || '（反例卡 #' + cid + ' 没有正文）',
        counterId: cid,
        insightId: owners[0] || insightIds[0] || 0,
        via,
        strength: '',
        by: '',
        note: '',
      })
    }
    const nestedValidIds = g.nestedCounters.map((c) => c.pointId).filter((id) => id && idx.anchorCard(idx.byId.get(id)).ok && !evidenceIds.includes(id))
    const counterIdsOut = uniq([...counterIds, ...nestedValidIds]).sort((a, b) => a - b)
    const supports = insightIds.length
    const exceptionCount = uniq(exceptions.map((e) => e.counterId ?? e.text)).length
    const allFalsifier = g.views.every((v) => !!v.falsifier)
    // 独立性下限：不是所有认识都挂在同一组证据上（并集卡数 > 单条认识最多卡数）。
    const maxSingleEvidence = Math.max(0, ...g.viewEvidence.map((a) => a.length))
    const evidenceAddsUp = evidenceIds.length > maxSingleEvidence
    let status = 'candidate'
    if (exceptionCount >= supports) status = 'contested'
    else if (supports >= 2 && evidenceAddsUp && g.counterSearchedAt > 0 && allFalsifier) status = 'active'
    const whens = uniq(g.whens.map((x) => x.when))
    const expects = uniq(g.expects.map((x) => x.expect))
    const when = whens.join('；')
    const expect = expects.join('；')
    const note = (() => {
      const bits = []
      if (exceptionCount === 0) bits.push('未找到反例 ≠ 没有反例')
      else bits.push('例外优先于支持：例外 ' + exceptionCount + ' / 支持 ' + supports + '；例外不算失败，是结构的一部分')
      if (status === 'active') bits.push('够格 active：≥2 条 active 认识、证据不全重合、有反例搜索记录、每条都写了怎么算错')
      else if (status === 'contested') bits.push('例外 ≥ 支持 → 不 active，只能按两说/候选看')
      else if (supports < 2) bits.push('只有 ' + supports + ' 条 active 认识；图式要 ≥2 条才够 active')
      if (status !== 'active' && supports >= 2 && !evidenceAddsUp) bits.push('证据全重合在少数卡上（并集 ' + evidenceIds.length + ' 张 ≤ 单条最多 ' + maxSingleEvidence + ' 张）→ 独立性不足，不标 active')
      if (status !== 'active' && supports >= 2 && !g.counterSearchedAt) bits.push('还没有反例搜索记录 → 不标 active')
      if (status !== 'active' && supports >= 2 && !allFalsifier) bits.push('有认识没写怎么算错（falsifier）→ 不标 active')
      return bits.join('；')
    })()
    items.push({
      projection: 'schema',
      key: g.key,
      when,
      expect,
      expects: g.expects,
      whens: g.whens,
      exceptions,
      insightIds,
      evidenceIds,
      weakEvidenceIds,
      counterIds: counterIdsOut,
      invalidCounterIds: g.invalidCounterIds,
      status,
      supports,
      evidenceAddsUp,
      exceptionsCount: exceptionCount,
      lastConfirmedAt: g.lastConfirmedAt,
      counterSearchedAt: g.counterSearchedAt,
      falsifiers: g.falsifiers,
      scopes: g.scopes,
      alternatives: g.alternatives,
      note,
      attribution: 'inference',
      notEvidence: true,
      autoInject: false,
      autoPromote: false,
    })
  }
  const rank = { active: 0, candidate: 1, contested: 2 }
  items.sort((a, b) => (rank[a.status] ?? 9) - (rank[b.status] ?? 9) || a.key.localeCompare(b.key) || a.insightIds[0] - b.insightIds[0])
  const truncated = items.length > max
  const outItems = truncated ? items.slice(0, max) : items
  const skipBy = countBy(skipped)
  return {
    projection: 'schema',
    label: SCHEMA_LABEL,
    rules: {
      requireWhenExpect: true,
      requireAnchors: true,
      noTypeLabels: true,
      noAbsoluteQuantifiers: true,
      noMotiveAsFact: true,
      exceptionsFirst: true,
      notEvidence: true,
      autoInject: false,
      autoPromote: false,
      noNewKind: true,
    },
    items: outItems,
    skipped,
    stats: {
      insights: allInsights.length,
      activeInsights: active.length,
      notActiveInsightPoints: inactiveCount,
      groups: groups.size,
      items: outItems.length,
      truncated,
      skipped: skipped.length,
      skippedBy: skipBy,
      weakAnchors: outItems.reduce((n, x) => n + x.weakEvidenceIds.length, 0),
      labels: outItems.filter((it) => {
        const h = labelHitsOf(it.when + '\n' + it.expect)
        return h.type.length > 0 || h.absolute.length > 0
      }).length,
      motiveAsFact: outItems.filter((it) => labelHitsOf(it.expect).motiveAsFact.length > 0).length,
      unanchored: outItems.filter((it) => !it.evidenceIds.length).length,
    },
  }
}

function countBy(list, key = 'reason') {
  const out = {}
  for (const x of list || []) out[x[key]] = (out[x[key]] || 0) + 1
  return out
}

/* ------------------------------------------------------------------ *
 * 叙事投影（narrativeOf）
 * ------------------------------------------------------------------ */
function spanOfAnchors(evidenceIds, idx, viewSpan) {
  if (viewSpan && (viewSpan.from || viewSpan.to)) {
    return { span: { from: Number(viewSpan.from) || 0, to: Number(viewSpan.to) || 0 }, estimated: false }
  }
  let from = 0
  let to = 0
  let estimated = false
  for (const id of evidenceIds || []) {
    const card = idx.byId.get(id)
    const t = cardTime(card)
    if (!t.at) continue
    if (!from || t.at < from) from = t.at
    if (t.at > to) to = t.at
    if (t.estimated) estimated = true
  }
  if (!from && !to) return { span: null, estimated: false }
  return { span: { from, to: to || from }, estimated }
}

/**
 * 从 active 认识投影出「有锚的意义」（只做意义层，不重铺年表）。
 * @param {object|object[]} data
 * @param {{ now?: number, max?: number, maxOldViews?: number }} opts
 */
export function narrativeOf(data, opts = {}) {
  const now = Number(opts.now) || Date.now()
  const max = Math.max(1, Number(opts.max) || 40)
  const maxOldViews = Math.max(1, Number(opts.maxOldViews) || 20)
  const idx = buildIndex(data, now)
  const allInsights = idx.points.filter((p) => isInsightPoint(p))
  const active = activeInsightPoints(data, { now })
  const skipped = []
  let inactiveCount = 0
  const views = []
  const meaningByInsight = new Map()
  const groupKeysOfActive = new Map() // groupKey -> insightId[]

  for (const p of allInsights) {
    if (!isActiveInsight(p, now)) { inactiveCount++; continue }
    const v = viewOf(p)
    const skip = (reason, detail = '') => skipped.push({ insightId: v.id, reason, detail, projection: 'narrative' })
    views.push(v)
    if (!v.claim) { skip('empty-claim'); continue }

    const ev = resolveIds(v.evidenceIds, v.id, idx)
    if (!ev.valid.length) { skip('unanchored', ev.invalid.map((x) => '#' + x.id + ':' + x.why).join(',') || '没有证据 id'); continue }

    const hits = labelHitsOf(v.claim)
    if (hits.type.length) { skip('label', 'claim 有类型词：' + hits.type.join('、')); continue }
    if (hits.absolute.length) { skip('label', 'claim 有无范围总述：' + hits.absolute.join('、')); continue }
    if (hits.motiveAsFact.length) { skip('motive', '把动机当事实（没软化词）：' + hits.motiveAsFact.join('、')); continue }

    const ctr = resolveIds(v.counterIds, v.id, idx)
    const conflictCtr = resolveIds(v.conflictWith, v.id, idx)
    const counterIds = uniq([...ctr.valid, ...conflictCtr.valid]).filter((id) => !ev.valid.includes(id))
    const anchors = uniq([...ev.valid, ...counterIds])
    const { span, estimated } = spanOfAnchors(ev.valid, idx, v.span)
    const asOf = v.learnedAt || v.revAt || v.born || 0
    const cond = conditionOf(p)
    const meaning = {
      projection: 'narrative',
      insightId: v.id,
      insightIds: [v.id],
      kind: 'her-reading',
      text: v.claim,
      anchors,
      evidenceIds: uniq(ev.valid).sort((a, b) => a - b),
      weakEvidenceIds: uniq(ev.weak).sort((a, b) => a - b),
      counterIds,
      attribution: 'inference',
      notEvidence: true,
      autoInject: false,
      autoPromote: false,
      hedged: true,
      hedgedMotive: hits.motive.length > 0 && hits.hedged,
      motiveWords: hits.motive,
      falsifier: v.falsifier,
      scope: v.scope,
      when: cond ? cond.when : '',
      asOf,
      span,
      spanEstimated: estimated,
      confidence: v.confidence,
      confidenceNote: '档值，不是概率',
      alternatives: v.alternatives,
      alternativesNote: v.alternatives.length ? '' : '还没写别的解释（只记了这一种看法）',
      source: 'active-insight',
    }
    meaningByInsight.set(v.id, meaning)
    // 给 oldViews 找「同一组」用
    const gk = v.schemaKey ? 'schemaKey:' + v.schemaKey : (cond ? 'derived:' + (v.about || 'he') + '|' + normKey(cond.when) : '')
    if (gk) {
      if (!groupKeysOfActive.has(gk)) groupKeysOfActive.set(gk, [])
      groupKeysOfActive.get(gk).push(v.id)
    }
  }

  const meanings = [...meaningByInsight.values()]
  meanings.sort((a, b) => (a.asOf || 0) - (b.asOf || 0) || a.insightId - b.insightId)

  // 旧看法（oldViews）：只留带锚的、不贴标签的；不删、不覆盖。
  const oldViews = []
  const oldSeen = new Set()
  const addOldView = (ov, reasonTag) => {
    const key = (ov.source || '') + '|' + (ov.insightId || 0) + '|' + ov.text
    if (oldSeen.has(key)) return
    const hits = labelHitsOf(ov.text)
    if (hits.type.length || hits.absolute.length) { skipped.push({ insightId: ov.insightId || 0, reason: 'label-oldview', detail: hits.type.concat(hits.absolute).join('、'), projection: 'narrative' }); return }
    if (hits.motiveAsFact.length) { skipped.push({ insightId: ov.insightId || 0, reason: 'motive-oldview', detail: hits.motiveAsFact.join('、'), projection: 'narrative' }); return }
    if (!ov.evidenceIds || !ov.evidenceIds.length) { skipped.push({ insightId: ov.insightId || 0, reason: 'unanchored-oldview', detail: '', projection: 'narrative' }); return }
    oldSeen.add(key)
    oldViews.push(ov)
    void reasonTag
  }

  // 1) 当前认识 revisions[].from / insight.revisions[].from
  for (const v of views) {
    if (!meaningByInsight.has(v.id)) continue
    const m = meaningByInsight.get(v.id)
    for (const o of v.oldTexts) {
      let evIds = o.evidenceIds.length ? resolveIds(o.evidenceIds, v.id, idx).valid : []
      let anchorSource = 'revision-evidence'
      if (!evIds.length) { evIds = m.evidenceIds; anchorSource = 'current-evidence' }
      addOldView({
        projection: 'narrative',
        insightId: v.id,
        insightIds: [v.id],
        kind: 'her-reading',
        text: o.text,
        anchors: uniq([...evIds, ...m.counterIds]),
        evidenceIds: evIds,
        counterIds: m.counterIds,
        attribution: 'inference',
        notEvidence: true,
        autoInject: false,
        autoPromote: false,
        hedged: true,
        retiredAt: Number(o.at) || 0,
        replacedBy: o.to || m.text,
        revision: o.v || 1,
        reason: o.reason || '',
        anchorSource,
        source: 'revision-from',
      }, 'revision')
    }
  }

  // 2) 同组里 retired 的认识 = 旧看法（旧说保留，不删）
  for (const p of allInsights) {
    const v = viewOf(p)
    if (!RETIRED_INSIGHT_STATUSES.includes(v.status)) continue
    if (!v.claim) continue
    const cond = conditionOf(p)
    const gk = v.schemaKey ? 'schemaKey:' + v.schemaKey : (cond ? 'derived:' + (v.about || 'he') + '|' + normKey(cond.when) : '')
    const currentIds = gk ? groupKeysOfActive.get(gk) : null
    if (!currentIds || !currentIds.length) continue
    const ev = resolveIds(v.evidenceIds, v.id, idx)
    if (!ev.valid.length) { skipped.push({ insightId: v.id, reason: 'unanchored-oldview', detail: 'retired 认识没有有效证据卡', projection: 'narrative' }); continue }
    const oldCtr = resolveIds(v.counterIds, v.id, idx).valid.filter((id) => !ev.valid.includes(id))
    addOldView({
      projection: 'narrative',
      insightId: v.id,
      insightIds: [v.id],
      kind: 'her-reading',
      text: v.claim,
      anchors: uniq([...ev.valid, ...oldCtr]).sort((a, b) => a - b),
      evidenceIds: uniq(ev.valid).sort((a, b) => a - b),
      counterIds: oldCtr.sort((a, b) => a - b),
      attribution: 'inference',
      notEvidence: true,
      autoInject: false,
      autoPromote: false,
      hedged: true,
      retiredAt: v.retiredAt || v.revAt || v.learnedAt || v.born || 0,
      replacedBy: currentIds.map((x) => '#' + x).join('、'),
      anchorSource: 'retired-insight',
      source: 'retired-insight',
    }, 'retired')
  }
  oldViews.sort((a, b) => (a.retiredAt || 0) - (b.retiredAt || 0) || String(a.text).localeCompare(String(b.text)))
  const truncatedMeanings = meanings.length > max
  const truncatedOld = oldViews.length > maxOldViews
  const outMeanings = truncatedMeanings ? meanings.slice(0, max) : meanings
  const outOld = truncatedOld ? oldViews.slice(0, maxOldViews) : oldViews
  return {
    projection: 'narrative',
    label: NARRATIVE_LABEL,
    rules: {
      everyMeaningHasAnchor: true,
      noUnanchoredAlways: true,
      noMotiveAsFact: true,
      herReadingNotFact: true,
      oldViewsKept: true,
      notEvidence: true,
      autoInject: false,
      autoPromote: false,
      noNewKind: true,
    },
    meanings: outMeanings,
    oldViews: outOld,
    skipped,
    stats: {
      insights: allInsights.length,
      activeInsights: active.length,
      notActiveInsightPoints: inactiveCount,
      meanings: outMeanings.length,
      oldViews: outOld.length,
      truncatedMeanings,
      truncatedOldViews: truncatedOld,
      skipped: skipped.length,
      skippedBy: countBy(skipped),
      weakAnchors: outMeanings.reduce((n, x) => n + (x.weakEvidenceIds ? x.weakEvidenceIds.length : 0), 0),
      labels: [...outMeanings, ...outOld].filter((x) => {
        const h = labelHitsOf(x.text)
        return h.type.length > 0 || h.absolute.length > 0
      }).length,
      motiveAsFact: [...outMeanings, ...outOld].filter((x) => labelHitsOf(x.text).motiveAsFact.length > 0).length,
      unanchored: [...outMeanings, ...outOld].filter((x) => !x.evidenceIds.length).length,
      oldViewsNote: outOld.length ? '' : '没有可锚定的旧看法（旧库 revisions 没存旧句时，旧看法只能从 retired 认识里来）',
    },
  }
}

/* ------------------------------------------------------------------ *
 * 审计：把验收四条（有锚 0 / 贴标签 ≤5% / 不写动机 / 只读不进注入）复算一遍
 * ------------------------------------------------------------------ */
/**
 * @param {{schema?: object, narrative?: object}} all buildProjections 的返回
 * @param {{ points?: object[], labelRateMax?: number }} opts 传 points 时额外核对锚点能否落卡
 */
export function auditProjection(all, opts = {}) {
  const schema = all && all.schema ? all.schema : { items: [] }
  const narrative = all && all.narrative ? all.narrative : { meanings: [], oldViews: [] }
  const idx = opts && Array.isArray(opts.points) ? buildIndex({ points: opts.points }, Number(opts.now) || Date.now()) : null
  const labelRateMax = Number.isFinite(Number(opts.labelRateMax)) ? Number(opts.labelRateMax) : 0.05
  const rows = []
  const pushRow = (kind, item) => {
    const evidenceIds = uniq(item.evidenceIds || [])
    const anchors = uniq(item.anchors || evidenceIds)
    const authored = []
    if (kind === 'schema') {
      if (item.when) authored.push(item.when)
      if (item.expect) authored.push(item.expect)
      for (const e of item.expects || []) if (e && e.text) authored.push(e.text)
    } else {
      authored.push(item.text || '')
    }
    for (const a of authored) {
      const h = labelHitsOf(a)
      if (h.type.length || h.absolute.length) rows.push({ kind, id: item.insightId || (item.insightIds || []).join('+'), labelHits: [...h.type, ...h.absolute] })
      if (h.motiveAsFact.length) rows.push({ kind, id: item.insightId || (item.insightIds || []).join('+'), motiveAsFact: h.motiveAsFact })
    }
    const missingAnchor = !evidenceIds.length || !anchors.length
    const unresolved = idx ? anchors.filter((id) => !idx.anchorCard(idx.byId.get(id)).ok || id === (item.insightId || 0)) : []
    rows.push({ kind, id: item.insightId || (item.insightIds || []).join('+'), total: true, evidenceIds, anchors, missingAnchor, unresolved })
  }
  for (const it of schema.items || []) pushRow('schema', it)
  for (const m of narrative.meanings || []) pushRow('meaning', m)
  for (const o of narrative.oldViews || []) pushRow('oldView', o)
  const totals = rows.filter((r) => r.total)
  const total = totals.length
  const itemIds = new Set(totals.map((r) => r.kind + ':' + r.id))
  const labelHits = new Set(rows.filter((r) => r.labelHits).map((r) => r.kind + ':' + r.id))
  const motiveHits = new Set(rows.filter((r) => r.motiveAsFact).map((r) => r.kind + ':' + r.id))
  const unanchored = totals.filter((r) => r.missingAnchor).length
  const missingAnchors = totals.reduce((n, r) => n + r.unresolved.length, 0)
  const labelRate = total ? labelHits.size / total : 0
  const skipped = [...(schema.skipped || []), ...(narrative.skipped || [])]
  const skippedBy = countBy(skipped)
  const ok = unanchored === 0 && missingAnchors === 0 && motiveHits.size === 0 && labelRate <= labelRateMax + 1e-9
  return {
    ok,
    total,
    labels: labelHits.size,
    labelRate: Number(labelRate.toFixed(4)),
    labelRatePct: Number((labelRate * 100).toFixed(2)),
    labelRateMax,
    motiveAsFact: motiveHits.size,
    unanchored,
    missingAnchors,
    items: { schema: (schema.items || []).length, meanings: (narrative.meanings || []).length, oldViews: (narrative.oldViews || []).length },
    skipped: skipped.length,
    skippedBy,
    itemIds: itemIds.size,
    note: total ? '' : '没有投影项（贴标签率分母为 0，按 0 记）',
    readOnly: true,
    autoInject: false,
    autoPromote: false,
    noNewKind: true,
    notEvidence: true,
  }
}

/** 一次拿齐 schema + narrative + audit。 */
export function buildProjections(data, opts = {}) {
  const now = Number(opts.now) || Date.now()
  const schema = schemaOf(data, { ...opts, now })
  const narrative = narrativeOf(data, { ...opts, now })
  const audit = auditProjection({ schema, narrative }, { points: pointsOf(data), now, labelRateMax: opts.labelRateMax })
  return { schema, narrative, audit }
}

/* ------------------------------------------------------------------ *
 * 展示（只给显式调用：CLI / 面板 / 测试；不进 inject）
 * ------------------------------------------------------------------ */
function statusText(status) {
  if (status === 'active') return 'active（够格）'
  if (status === 'contested') return 'contested（两说/有例外）'
  return 'candidate（候选）'
}
function reasonText(reason) {
  const map = {
    label: '贴标签/绝对量词',
    'label-oldview': '旧看法贴标签',
    motive: '把动机当事实',
    'motive-oldview': '旧看法把动机当事实',
    unanchored: '无锚/证据落不到卡',
    'unanchored-oldview': '旧看法无锚',
    'missing-when': '写不出条件 when',
    'missing-expect': '写不出预期 expect',
    'empty-claim': '没写主张',
  }
  return map[reason] || reason
}
function skipSummary(skippedBy) {
  return Object.entries(skippedBy || {}).map(([k, v]) => reasonText(k) + ' ' + v).join('、')
}
function idsText(ids) {
  const a = uniq(ids || []).map((x) => '#' + x)
  return a.length ? a.join('、') : '无'
}
/** 图式投影的人话版。 */
export function formatSchema(proj, opts = {}) {
  const p = proj || {}
  const maxItems = Math.max(1, Number(opts.maxItems) || 20)
  const lines = [SCHEMA_LABEL]
  const items = p.items || []
  if (!items.length) {
    lines.push('现在没有可投影的 active 认识（要有 supported/confirmed 的认识，且证据卡能落回库里）。')
  } else {
    for (const it of items.slice(0, maxItems)) {
      const exp = /^(?:他|她|我|咱|更可能|通常|一般|往往|会|不|先)/.test(it.expect) ? it.expect : '预期 ' + it.expect
      const cond = /^(?:当|如果|在)/.test(it.when) ? it.when : '当 ' + it.when
      lines.push('· [' + statusText(it.status) + '] ' + cond + ' → ' + exp)
      const ev = idsText(it.evidenceIds)
      const ins = idsText(it.insightIds)
      lines.push('  证据 ' + ev + ' · 认识 ' + ins + (it.counterIds.length ? ' · 反例 ' + idsText(it.counterIds) : ' · 反例：未找到'))
      for (const ex of (it.exceptions || []).slice(0, 3)) {
        lines.push('  例外：' + clip(ex.text, 60) + (ex.counterId ? '（#' + ex.counterId + '）' : '') + (ex.note ? '；' + clip(ex.note, 40) : ''))
      }
      const f = (it.falsifiers || [])[0]
      if (f) lines.push('  怎么算错：' + clip(f.text, 80))
      if (it.note) lines.push('  ' + it.note)
    }
    if (items.length > maxItems) lines.push('… 还有 ' + (items.length - maxItems) + ' 条没展开（用 maxItems 调）')
  }
  const st = p.stats || {}
  const sk = skipSummary(st.skippedBy)
  lines.push('')
  lines.push('（只读投影：图式 ' + (st.items ?? items.length) + ' 条；active 认识 ' + (st.activeInsights ?? 0) + ' 条；跳过 ' + (st.skipped ?? 0) + ' 条' + (sk ? '：' + sk : '') + '；不落库、不注入、不当证据）')
  return lines.join('\n')
}
/** 叙事投影的人话版。 */
export function formatNarrative(proj, opts = {}) {
  const p = proj || {}
  const maxItems = Math.max(1, Number(opts.maxItems) || 20)
  const lines = [NARRATIVE_LABEL]
  const meanings = p.meanings || []
  if (!meanings.length && !(p.oldViews || []).length) {
    lines.push('现在没有可投影的 active 认识；意义层先空着（时间线仍看 memory_story）。')
  } else {
    for (const m of meanings.slice(0, maxItems)) {
      const bits = ['证据 ' + idsText(m.evidenceIds)]
      if (m.insightId) bits.push('认识 #' + m.insightId)
      if (m.asOf) bits.push('记于 ' + fmtDay(m.asOf))
      if (m.span) {
        const d1 = fmtDay(m.span.from)
        const d2 = fmtDay(m.span.to)
        bits.push('锚定事在 ' + d1 + (d2 && d2 !== d1 ? '~' + d2 : '') + (m.spanEstimated ? '（估）' : ''))
      }
      if (m.confidence != null) bits.push('档 ' + m.confidence)
      lines.push('· 我推的：' + m.text + '（' + bits.join('；') + '）')
      if (m.alternatives && m.alternatives.length) lines.push('  别的解释：' + m.alternatives.map((x) => clip(x, 50)).join(' / '))
      else lines.push('  ' + (m.alternativesNote || '还没写别的解释'))
    }
    if (meanings.length > maxItems) lines.push('… 还有 ' + (meanings.length - maxItems) + ' 条意义没展开')
    const old = p.oldViews || []
    if (old.length) {
      lines.push('')
      lines.push('旧看法（留着，不删；允许「我原来那么看，后来改了」）：')
      for (const o of old.slice(0, maxItems)) {
        const stamp = o.retiredAt ? (o.source === 'revision-from' ? '旧版止于 ' : '已收回 ') + fmtDay(o.retiredAt) + '；' : ''
        lines.push('· 我原来这么看：' + o.text + '（' + stamp + '证据 ' + idsText(o.evidenceIds) + (o.replacedBy ? '；后来：' + clip(o.replacedBy, 60) : '') + '）')
      }
    }
  }
  const st = p.stats || {}
  const sk = skipSummary(st.skippedBy)
  lines.push('')
  lines.push('（只读投影：意义 ' + (st.meanings ?? meanings.length) + ' 条 / 旧看法 ' + (st.oldViews ?? (p.oldViews || []).length) + ' 条；active 认识 ' + (st.activeInsights ?? 0) + ' 条；跳过 ' + (st.skipped ?? 0) + ' 条' + (sk ? '：' + sk : '') + '；不是证据、不进注入、不落库）')
  return lines.join('\n')
}
/** 两份投影 + 审计一行，CLI 用。 */
export function formatProjection(all) {
  const a = all && all.audit ? all.audit : auditProjection(all || {})
  const parts = [formatSchema(all && all.schema), '', formatNarrative(all && all.narrative)]
  parts.push('')
  parts.push('（审计：' + a.total + ' 项 · 有锚 ' + (a.total - a.unanchored) + '/' + a.total + ' · 贴标签率 ' + a.labelRatePct + '%（上限 ' + (a.labelRateMax * 100) + '%）· 动机当事实 ' + a.motiveAsFact + ' · ' + (a.ok ? 'PASS' : 'FAIL') + '）')
  return parts.join('\n')
}
