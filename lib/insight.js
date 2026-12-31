/**
 * H225（R-P1-10）· 认识层（sediment / insight）：
 *   「同一件事反复出现」沉淀成一条认识；不是原话、不是事实，是"我推的"。
 *   字段：claim / evidenceIds / counterIds / falsifier / scope / status / revisions。
 *   状态：proposed → supported → confirmed；retired 可 reopen。
 *   晋升闸：至少 1 条证据 + 写清 falsifier（怎么算错）才允许 confirm；没有反例的认识不许当定论。
 */
export const INSIGHT_STATUS = ['proposed', 'supported', 'confirmed', 'retired']

export function isInsight(p) {
  return !!(p && p.kind === 'insight')
}

export function makeInsight({ id, claim, evidenceIds = [], counterIds = [], falsifier = '', scope = '', now = Date.now(), note = '' }) {
  const text = String(claim || '').trim()
  return {
    id: Number(id),
    title: '我推的 · ' + (text.length > 24 ? text.slice(0, 24) + '…' : text),
    titleFull: text,
    text,
    kind: 'insight',
    layer: 'sediment',
    claim: text,
    evidenceIds: (evidenceIds || []).map(Number).filter((x) => x > 0),
    counterIds: (counterIds || []).map(Number).filter((x) => x > 0),
    falsifier: String(falsifier || '').trim(),
    scope: String(scope || '').trim(),
    status: 'proposed',
    revisions: [{ at: Number(now) || Date.now(), action: 'propose', note: String(note || '').slice(0, 120) }],
    tag: '〔识〕',
    imp: 0.65,
    src: '沉淀认识',
    x: 0, y: 0, z: 0,
    era: 'dsh',
    born: Number(now) || Date.now(),
    bornEstimated: false,
    lastSeen: Number(now) || Date.now(),
    polarity: 0,
    arousal: 4,
    category: ['认识'],
    entities: [],
    evidence: text,
    confidence: 0.55,
    conflictWith: [],
    origin: 'inferred',
    recallCount: 0,
    strength: 40,
    open: false,
    writer: 'insight',
    provenance: 'inference',
    sourceClass: 'inference',
    attribution: 'inferred',
    assertionMode: 'inference',
    sourceQuote: null,
    hedge: true,
  }
}

/** 给注入/面板用：活着的认识，按 confirmed > supported > proposed、lastSeen 排，最多 max 条。 */
export function activeInsights(points, max = 2) {
  const rank = { confirmed: 0, supported: 1, proposed: 2 }
  return (points || [])
    .filter((p) => isInsight(p) && !p.dead && !p.archived && String(p.status || 'proposed') !== 'retired')
    .sort((a, b) => (rank[String(a.status || 'proposed')] ?? 3) - (rank[String(b.status || 'proposed')] ?? 3) || (Number(b.lastSeen) || 0) - (Number(a.lastSeen) || 0))
    .slice(0, Math.max(0, max))
}

export function insightLine(p) {
  const ev = (p.evidenceIds || []).map((x) => '#' + Number(x)).join('、')
  const ct = (p.counterIds || []).map((x) => '#' + Number(x)).join('、')
  const bits = []
  if (ev) bits.push('证据 ' + ev)
  if (ct) bits.push('反例 ' + ct)
  if (p.falsifier) bits.push('怎么算错：' + String(p.falsifier).slice(0, 60))
  if (p.scope) bits.push('范围：' + String(p.scope).slice(0, 30))
  const st = String(p.status || 'proposed')
  const stTxt = st === 'confirmed' ? '已确认' : st === 'supported' ? '有支撑' : st === 'retired' ? '已收回' : '只是猜'
  return '· 我推的：' + String(p.claim || p.title || '').slice(0, 80) + '（' + stTxt + (bits.length ? '；' + bits.join('；') : '') + '）'
}
