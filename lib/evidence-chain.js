/**
 * 证据链 / 多跳（E3 / 0.8.0）—— 只读、按海、有界 2 跳；默认不改展示（shadow）。
 *
 * 对应 G1 研究 §6 E3 与 H6 原型（`experiments/evidence-chain/`）：
 *   - 只对问型路由到 multi-hop-relational 的问句启用；
 *   - 从 base top-3 种子出发，在「data.edges + 非泛实体共现 + 非泛同日 + 稀疏词关联」上做
 *     有界 2 跳（≤200 节点、每节点/每种子 ≤12 邻、边权 0.3–1.0、阻尼 0.5）；
 *   - 链卡准入：有 evidenceRef / 直接边 / 共享≥2 非泛实体 / 非泛同日 / ≥2 种子或 ≥2 源佐证；
 *   - 打分：0.60×链佐证 + 0.35×查询词重合 + 0.25×槽位命中；
 *   - 模式（C2_CHAIN_MODE）：
 *       shadow（默认）：只计算 + 记录，不改展示；C2_CHAIN=0 完全回退（与没这段代码一致）；
 *       safe：base top5 原样不动；只把链卡补进 6–10 位（或 base 不足 5 条时补空位），不挤掉 top5；
 *       boost：允许链卡重排 top5（H6 原型里内部多跳 2/8→5/8，但 LoCoMo 多跳 recall@5 -6.0pp；
 *              **默认不开**，只作实验开关，不达标就回退）。
 *   - 按海只读：只吃调用方传进来的本海 points/edges，不写盘、不联网、不跨海。
 *
 * 纯函数为主；唯一环境依赖是 process.env（开关），便于单测。
 */
import { classifyQuery, ROUTE_TYPES } from './query-router.js'

export const CHAIN_DEFAULTS = {
  maxHop: 2,
  maxNodes: 200,
  neighborCap: 12,
  damping: 0.5,
  minEdgeW: 0.3,
  maxEdgeW: 1.0,
  seedN: 3,
  supportN: 10,
  maxAdded: 8,
  genericFrac: 0.2,
  genericMin: 3,
  sameDayFrac: 0.2,
  wSupport: 0.6,
  wLex: 0.35,
  wSlot: 0.25,
  hardLimit: 10,
  textFallbackMax: 300, // 只有小海（公开基准/夹具）才从正文抽实体/稀疏词；大库只认 p.entities
}

/**
 * 读开关。默认：开启但只 shadow；`C2_CHAIN=0` 完全回退。
 * @returns {{enabled:boolean, mode:'off'|'shadow'|'safe'|'boost'}}
 */
export function chainConfig(env = process.env) {
  // 测试/评测旁路：memory-eval 会在启动时清掉所有 C2_* 环境变量（隔离设计），
  // 所以要跑 A/B 时用 E3_CHAIN / E3_CHAIN_MODE（仅当 C2_* 没设时才生效；产品开关仍是 C2_*）。
  const rawV = env && env.C2_CHAIN != null ? env.C2_CHAIN : (env && env.E3_CHAIN != null ? env.E3_CHAIN : '1')
  const raw = String(rawV).trim().toLowerCase()
  const off = raw === '0' || raw === 'off' || raw === 'false' || raw === 'no'
  const m = String((env && (env.C2_CHAIN_MODE != null ? env.C2_CHAIN_MODE : env.E3_CHAIN_MODE)) || 'shadow').trim().toLowerCase()
  const mode = off ? 'off' : (['shadow', 'safe', 'boost'].includes(m) ? m : 'shadow')
  return { enabled: !off, mode }
}

/* ------------------------------ 文本工具（与 H6 原型同口径） ------------------------------ */

const ENT_STOP = new Set(['他', '她', '我', '你', '它', '这个', '那个', '什么', '怎么', '一下', '其实', '那次', '这次', '我们', '你们', '他们'])
const CJK_STOP_CH = new Set('的了呢吗啊是在有和跟与就都也还又很太把被给对从到说做去来这那哪谁什么怎几多少他她我你'.split(''))
const EN_STOP = new Set(['the', 'and', 'for', 'that', 'this', 'with', 'have', 'has', 'had', 'was', 'were', 'are', 'you', 'your', 'what', 'when', 'where', 'who', 'which', 'how', 'did', 'does', 'do', 'from', 'about', 'into', 'over', 'after', 'before', 'they', 'them', 'their', 'there', 'then', 'than', 'been', 'being', 'will', 'would', 'could', 'should', 'can', 'not', 'but', 'his', 'her', 'its', 'our', 'out', 'all', 'any', 'some', 'more', 'most', 'very', 'just', 'also', 'still', 'ever', 'never', 'once', 'one', 'two', 'get', 'got', 'made', 'make', 'like', 'know', 'think', 'want', 'went', 'going', 'said', 'say', 'told', 'tell', 'ask', 'asked', 'yes', 'yeah', 'okay', 'well', 'now', 'today', 'yesterday', 'tomorrow'])

const textOf = (p) => String((p && p.title) || '') + ' ' + String((p && p.text) || '')
const normEnt = (e) => String(e || '').trim().toLowerCase()
const uniq = (arr) => [...new Set(arr)]

/** 卡片实体：优先 p.entities / p.entity；为空且允许时从正文抽英文专名/引号词（小海兜底）。 */
export function entitiesOf(p, extract = false) {
  const raw = Array.isArray(p && p.entities) ? p.entities : (Array.isArray(p && p.entity) ? p.entity : [])
  const out = new Set()
  for (const e of raw) {
    const s = String(e || '').trim()
    if (s.length >= 2 && !ENT_STOP.has(s)) out.add(s)
  }
  // 小海回退：即使有 raw entities（如 LoCoMo 只有两位说话人、且是泛实体），也补抽正文专名；
  // 泛实体过滤在后面按 df 做，所以说话人会被滤掉，剩下的地名/作品名/事件词才当关系桥。
  if (extract) {
    const txt = textOf(p)
    for (const m of txt.matchAll(/\b[A-Z][A-Za-z]{2,}\b/g)) {
      const w = m[0]
      if (!ENT_STOP.has(w.toLowerCase())) out.add(w)
    }
    for (const m of txt.matchAll(/[「『《]([^」』》]{2,12})[」』》]/g)) out.add(m[1])
  }
  return [...out]
}

/** 英文轻量词干（只用于词重合；不做语法）：'s / ies→y / ing / ed / 复数。 */
function enStem(w) {
  let s = String(w || '').toLowerCase().replace(/['’]s$/, '')
  if (s.length > 4) {
    if (/ies$/.test(s)) s = s.slice(0, -3) + 'y'
    else if (/ing$/.test(s)) s = s.slice(0, -3)
    else if (/ed$/.test(s)) s = s.slice(0, -2)
    else if (/(?:ses|xes|zes|ches|shes)$/.test(s)) s = s.slice(0, -2)
    else if (/s$/.test(s) && !/ss$/.test(s)) s = s.slice(0, -1)
  }
  return s
}

export function queryTerms(query) {
  const q = String(query || '')
  const terms = []
  for (const seg of q.match(/[\u4e00-\u9fff]{2,}/g) || []) {
    for (let i = 0; i + 2 <= seg.length; i++) {
      const g = seg.slice(i, i + 2)
      if (CJK_STOP_CH.has(g[0]) || CJK_STOP_CH.has(g[1])) continue
      if (/^(什么|怎么|哪条|哪天|哪个|多少|几时|时候|可以|是不是|有没有)$/.test(g)) continue
      terms.push({ t: g, w: 1 })
    }
    for (const ch of seg) if (!CJK_STOP_CH.has(ch)) terms.push({ t: ch, w: 0.2 })
  }
  for (const w of q.toLowerCase().match(/[a-z][a-z0-9']{2,}/g) || []) {
    if (EN_STOP.has(w)) continue
    const st = enStem(w)
    terms.push({ t: st, w: 1 })
    if (st !== w) terms.push({ t: w, w: 0.5 })
  }
  const m = new Map()
  for (const x of terms) m.set(x.t, Math.max(m.get(x.t) || 0, x.w))
  return [...m.entries()].map(([t, w]) => ({ t, w }))
}

export function lexicalScore(query, p, poolTexts) {
  const terms = queryTerms(query)
  if (!terms.length) return 0
  const txt = textOf(p).toLowerCase()
  const pool = poolTexts || []
  let total = 0, got = 0
  for (const { t, w } of terms) {
    const df = pool.length ? pool.filter((s) => s.includes(t)).length : 0
    if (pool.length && df > Math.max(2, pool.length * 0.6)) continue
    total += w
    // 英文词干：camped→camp 可命中 camping；也兼容原形。
    if (txt.includes(t) || (t.length >= 4 && txt.includes(t.replace(/y$/, 'i')))) got += w
  }
  return total > 0 ? got / total : 0
}

export function slotHit(query, p) {
  const q = String(query || '')
  const t = textOf(p)
  if (/(哪条路|在哪|哪里|地址|哪个城市|什么地方|哪儿)/.test(q) && /(路|街|号|市|区|省|镇|村)/.test(t)) return 1
  if (/(什么时候|哪天|几月|几号|周几|哪年|什么时间)/.test(q) && /(\d{1,4}\s*[年\-/月]|\d{1,2}\s*月\s*\d{1,2}\s*日|\d{1,2}:\d{2})/.test(t)) return 1
  return 0
}

export function dayKeyOf(p) {
  const n = Number(p && (p.born || p.validFrom || 0))
  if (!Number.isFinite(n) || n <= 0) return ''
  const d = new Date(n)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const pairKey = (a, b) => (a < b ? a + ':' + b : b + ':' + a)
const clampW = (w, c) => Math.max(c.minEdgeW, Math.min(c.maxEdgeW, Number(w) || c.minEdgeW))

/* ------------------------------ 图上下文（按海、只读、有界） ------------------------------ */

/**
 * 建「邻域所需」的只读索引：不是全库两两建边，而是按种子按需取邻（50k 库也能控制住）。
 * 返回 ctx；不写任何东西。
 */
export function buildChainContext(points, edges, opt = {}) {
  const cfg = { ...CHAIN_DEFAULTS, ...opt }
  const all = Array.isArray(points) ? points : []
  const alive = all.filter((p) => p && p.id != null && Number.isFinite(Number(p.id)) && !p.dead && !p.archived && !p.supersededBy)
  const aliveById = new Map(alive.map((p) => [Number(p.id), p]))
  const n = alive.length
  const cap = Math.max(cfg.genericMin, Math.ceil(n * cfg.genericFrac))
  // 先量「可用的非泛实体」覆盖：只有两位对话者（LoCoMo）或没写 entity（LME）的卡，
  // 实体全是泛词/空 → 小海回退到「正文抽专名 + 稀疏词关联」；大库只认已写好的 p.entities（快、稳）。
  let rawEnts = new Map()
  let rawDf = new Map()
  for (const p of alive) {
    const es = entitiesOf(p, false)
    rawEnts.set(Number(p.id), es)
    for (const e of es) rawDf.set(normEnt(e), (rawDf.get(normEnt(e)) || 0) + 1)
  }
  const rawGeneric = (e) => (rawDf.get(normEnt(e)) || 0) > cap
  let nonGenericCards = 0
  for (const p of alive) if ((rawEnts.get(Number(p.id)) || []).some((e) => !rawGeneric(e))) nonGenericCards++
  const entityCoverage = n ? nonGenericCards / n : 0
  const extract = entityCoverage < 0.5 && n <= cfg.textFallbackMax
  const associate = extract
  if (extract) {
    rawEnts = new Map()
    rawDf = new Map()
    for (const p of alive) {
      const es = entitiesOf(p, true)
      rawEnts.set(Number(p.id), es)
      for (const e of es) rawDf.set(normEnt(e), (rawDf.get(normEnt(e)) || 0) + 1)
    }
  }
  const ents = rawEnts
  const entDf = rawDf
  const genericEnt = (e) => (entDf.get(normEnt(e)) || 0) > cap
  const entityPostings = new Map()
  for (const p of alive) {
    for (const e of ents.get(Number(p.id))) {
      if (genericEnt(e)) continue
      const k = normEnt(e)
      if (!entityPostings.has(k)) entityPostings.set(k, [])
      const arr = entityPostings.get(k)
      if (arr.length < 40) arr.push(Number(p.id))
    }
  }

  const dayOf = new Map()
  const dayIndex = new Map()
  for (const p of alive) {
    const dk = dayKeyOf(p)
    dayOf.set(Number(p.id), dk)
    if (!dk) continue
    if (!dayIndex.has(dk)) dayIndex.set(dk, [])
    dayIndex.get(dk).push(Number(p.id))
  }
  const dayCap = Math.max(2, Math.ceil(n * cfg.sameDayFrac))
  const isRareDay = (dk) => !!dk && (dayIndex.get(dk) || []).length <= dayCap

  let tokenOf = null
  let tokenIndex = null
  if (associate) {
    tokenOf = new Map()
    const tdf = new Map()
    for (const p of alive) {
      const toks = new Set()
      for (const w of textOf(p).toLowerCase().match(/[a-z][a-z0-9']{3,}/g) || []) if (!EN_STOP.has(w)) toks.add(w)
      tokenOf.set(Number(p.id), toks)
      for (const t of toks) tdf.set(t, (tdf.get(t) || 0) + 1)
    }
    tokenIndex = new Map()
    for (const p of alive) {
      for (const t of tokenOf.get(Number(p.id))) {
        const df = tdf.get(t) || 0
        if (df < 2 || df > Math.max(2, Math.ceil(n * cfg.genericFrac))) continue
        if (!tokenIndex.has(t)) tokenIndex.set(t, [])
        const arr = tokenIndex.get(t)
        if (arr.length < 30) arr.push(Number(p.id))
      }
    }
  }

  // 直接边（data.edges）：只读，双向
  const edgeMap = new Map()
  const adj = new Map()
  let directEdges = 0
  for (const e of Array.isArray(edges) ? edges : []) {
    const a = e && (e.a !== undefined ? Number(e.a) : Number(e.from))
    const b = e && (e.b !== undefined ? Number(e.b) : Number(e.to))
    if (!Number.isFinite(a) || !Number.isFinite(b) || a === b || !aliveById.has(a) || !aliveById.has(b)) continue
    const w = clampW(Number(e.w ?? e.sim ?? 0.3), cfg)
    const type = String(e.type || e.kind || 'related')
    const k = pairKey(a, b)
    const cur = edgeMap.get(k)
    if (!cur || w > cur.w) edgeMap.set(k, { w, type })
    for (const [x, y] of [[a, b], [b, a]]) {
      if (!adj.has(x)) adj.set(x, [])
      adj.get(x).push({ to: y, w, type })
    }
    directEdges++
  }

  return {
    cfg, alive, aliveById, ents, genericEnt, entityPostings, dayOf, dayIndex, isRareDay,
    tokenOf, tokenIndex, edgeMap, adj, stats: { nodes: n, directEdges, entityCoverage: Math.round(entityCoverage * 100) / 100, extract, associate, entityEdges: 0, associateEdges: 0 },
  }
}

/** 一对卡之间的边（多信号取最大权重；与 H6 原型 addEdge 的「同类取最大」一致）。 */
export function pairWeight(ctx, a, b) {
  if (a === b) return { w: 0, kinds: [], via: [], shared: 0 }
  const A = Number(a), B = Number(b)
  let w = 0
  const kinds = []
  let via = []
  let shared = 0
  const de = ctx.edgeMap.get(pairKey(A, B))
  if (de) { w = Math.max(w, de.w); kinds.push('direct'); via = [de.type] }
  const ea = ctx.ents.get(A) || []
  const eb = ctx.ents.get(B) || []
  if (ea.length && eb.length) {
    const ebSet = new Set(eb.map(normEnt))
    const sh = ea.filter((e) => ebSet.has(normEnt(e)) && !ctx.genericEnt(e))
    shared = sh.length
    if (shared >= 1) {
      const ew = shared >= 3 ? 1.0 : shared === 2 ? 0.8 : 0.45
      w = Math.max(w, ew)
      kinds.push('entity')
      via = via.concat(sh.slice(0, 3))
    }
  }
  const da = ctx.dayOf.get(A), db = ctx.dayOf.get(B)
  if (da && da === db && ctx.isRareDay(da)) { w = Math.max(w, 0.35); kinds.push('same-day') }
  if (ctx.tokenOf && shared < 2) {
    const ta = ctx.tokenOf.get(A), tb = ctx.tokenOf.get(B)
    if (ta && tb && ta.size && tb.size) {
      let ov = 0
      for (const t of ta) if (tb.has(t)) ov++
      if (ov >= 2) { w = Math.max(w, Math.min(0.7, 0.35 + ov * 0.1)); kinds.push('associate') }
    }
  }
  return { w, kinds, via: [...new Set(via)].slice(0, 3), shared }
}

/** 按需取某节点的邻居（≤ neighborCap，按权重降序）。 */
export function neighborsOf(ctx, id) {
  const cfg = ctx.cfg
  const cands = new Set()
  for (const e of ctx.adj.get(id) || []) cands.add(e.to)
  for (const e of ctx.ents.get(Number(id)) || []) {
    if (ctx.genericEnt(e)) continue
    for (const x of ctx.entityPostings.get(normEnt(e)) || []) if (x !== Number(id)) cands.add(x)
  }
  const dk = ctx.dayOf.get(Number(id))
  if (dk && ctx.isRareDay(dk)) for (const x of (ctx.dayIndex.get(dk) || []).slice(0, 20)) if (x !== Number(id)) cands.add(x)
  if (ctx.tokenOf) {
    for (const t of ctx.tokenOf.get(Number(id)) || []) {
      for (const x of (ctx.tokenIndex.get(t) || []).slice(0, 30)) if (x !== Number(id)) cands.add(x)
    }
  }
  const out = []
  for (const x of cands) {
    const pw = pairWeight(ctx, id, x)
    if (pw.w > 0) out.push({ to: x, w: pw.w, kinds: pw.kinds, via: pw.via, shared: pw.shared })
  }
  out.sort((a, b) => b.w - a.w)
  return out.slice(0, cfg.neighborCap)
}

/** 有界 BFS：top-3 种子 → ≤2 跳；阻尼 0.5；≤200 节点；每节点 ≤12 邻。 */
export function expandChain(ctx, seedIds) {
  const cfg = ctx.cfg
  const seeds = uniq((seedIds || []).map(Number).filter((x) => ctx.aliveById.has(x))).slice(0, cfg.seedN)
  const nodes = new Map()
  for (const s of seeds) nodes.set(s, { id: s, hop: 0, score: 1, seed: s, supportSeeds: new Set([s]), paths: [{ seed: s, nodes: [s], w: 1, kinds: [], via: [] }] })
  let frontier = seeds.map((s) => ({ id: s, score: 1, seed: s, path: { seed: s, nodes: [s], w: 1, kinds: [], via: [] } }))
  for (let hop = 1; hop <= cfg.maxHop && frontier.length; hop++) {
    const nextBest = new Map()
    for (const f of frontier) {
      for (const e of neighborsOf(ctx, f.id)) {
        const sc = f.score * cfg.damping * e.w
        const path = { seed: f.seed, nodes: [...f.path.nodes, e.to], w: f.path.w * e.w, kinds: uniq([...f.path.kinds, ...e.kinds]), via: uniq([...f.path.via, ...e.via]) }
        const cur = nextBest.get(e.to)
        if (!cur || sc > cur.score) nextBest.set(e.to, { id: e.to, score: sc, seed: f.seed, hop, path })
      }
    }
    let added = 0
    for (const [id, best] of nextBest) {
      if (nodes.size >= cfg.maxNodes && !nodes.has(id)) continue
      const cur = nodes.get(id)
      if (!cur) {
        nodes.set(id, { id, hop: best.hop, score: best.score, seed: best.seed, supportSeeds: new Set([best.seed]), paths: [best.path] })
        added++
      } else {
        cur.score = Math.max(cur.score, best.score)
        cur.hop = Math.min(cur.hop, best.hop)
        cur.paths.push(best.path)
        cur.supportSeeds.add(best.seed)
      }
    }
    const next = []
    for (const [id, best] of nextBest) next.push({ id, score: best.score, seed: best.seed, path: best.path })
    frontier = next
    if (added === 0 && hop >= 1 && !frontier.length) break
  }
  return { nodes, seeds, stats: { expanded: nodes.size } }
}

/** 佐证：对 base top-10 每个源，按 1/(1+rank) 加权该对卡之间的边权。 */
export function supportOf(ctx, id, baseIds) {
  const from = []
  let s = 0
  for (let i = 0; i < baseIds.length; i++) {
    const y = Number(baseIds[i])
    if (y === Number(id) || !ctx.aliveById.has(y)) continue
    const pw = pairWeight(ctx, id, y)
    if (pw.w <= 0) continue
    s += pw.w / (1 + i)
    from.push({ from: y, w: Math.round(pw.w * 100) / 100, kinds: pw.kinds, via: pw.via })
  }
  return { score: s, from }
}

/** 链准入：有 evidenceRef / 直接边 / 共享≥2 非泛实体 / 非泛同日 / ≥2 种子或 ≥2 源佐证。 */
export function chainGate(ctx, node, support, baseIds) {
  const p = ctx.aliveById.get(Number(node.id))
  if (!p) return { ok: false, why: [] }
  const why = []
  if (p.evidenceRef) why.push('evidenceRef')
  if (support && support.from.some((f) => f.kinds.includes('direct'))) why.push('直接边')
  if (node && Array.isArray(node.paths)) {
    for (const path of node.paths) {
      for (const x of path.nodes.slice(0, -1)) {
        const pw = pairWeight(ctx, node.id, x)
        if (pw.kinds.includes('direct')) why.push('直接边')
        if (pw.shared >= 2) why.push('共享≥2非泛实体')
        if (pw.kinds.includes('same-day')) why.push('同日')
      }
    }
  }
  if (node && node.supportSeeds && node.supportSeeds.size >= 2) why.push('≥2种子佐证')
  if (support && support.from.length >= 2) why.push('多源佐证')
  const w = [...new Set(why)]
  return { ok: w.length > 0, why: w }
}

/* ------------------------------ 入口：给 memory_search 的候选/排序建议 ------------------------------ */

/**
 * 计算证据链方案。只读；不改入参。
 * @param {object} a { query, points, edges, baseIds, limit, mode, env, sea }
 * @returns {object} { enabled, mode, route, orderedIds, safeIds, boostIds, added:[{id,why,score}], seeds, stats, ms }
 */
export function planChain(a = {}) {
  const t0 = Date.now()
  const envCfg = chainConfig(a.env)
  const cfg = { ...CHAIN_DEFAULTS, ...(a.opt || {}) }
  const mode = a.mode || envCfg.mode
  const route = classifyQuery(a.query)
  const limit = Math.max(1, Math.min(Number(a.limit) || 6, 20))
  const baseIds = uniq((a.baseIds || []).map(Number).filter((x) => Number.isFinite(x) && x > 0))
  const baseOut = {
    enabled: false, mode, route, seedIds: [], orderedIds: baseIds, safeIds: baseIds, boostIds: baseIds,
    added: [], stats: {}, ms: 0, reason: '',
  }
  if (!envCfg.enabled || mode === 'off') return { ...baseOut, reason: 'off' }
  if (!route.chain) return { ...baseOut, reason: 'route:' + route.type }
  if (!baseIds.length) return { ...baseOut, reason: 'no-base' }
  if (!Array.isArray(a.points) || a.points.length < 6) return { ...baseOut, reason: 'too-few-points' }
  let ctx
  try { ctx = buildChainContext(a.points, a.edges || [], cfg) } catch (e) { return { ...baseOut, reason: 'ctx-error:' + String((e && e.message) || e) } }
  const aliveBase = baseIds.filter((id) => ctx.aliveById.has(id))
  if (!aliveBase.length) return { ...baseOut, reason: 'no-alive-base' }
  const baseIdsAlive = uniq([...aliveBase, ...baseIds.filter((id) => !ctx.aliveById.has(id))]).slice(0, Math.max(cfg.supportN, limit))
  const seeds = aliveBase.slice(0, cfg.seedN)
  const exp = expandChain(ctx, seeds)
  const baseSources = aliveBase.slice(0, cfg.supportN)
  const poolTexts = baseSources.map((id) => textOf(ctx.aliveById.get(id)).toLowerCase())
  const candIds = uniq([...baseIdsAlive, ...exp.nodes.keys()]).filter((id) => ctx.aliveById.has(id))
  const supMap = new Map()
  const scored = []
  for (const id of candIds) {
    const p = ctx.aliveById.get(id)
    const sup = supportOf(ctx, id, baseSources)
    supMap.set(id, sup)
    const lex = lexicalScore(a.query, p, poolTexts)
    const slot = slotHit(a.query, p)
    const inBase = baseIds.indexOf(id)
    const node = exp.nodes.get(id)
    const gate = inBase >= 0 ? { ok: true, why: ['base'] } : chainGate(ctx, node, sup, baseSources)
    const score = cfg.wSupport * sup.score + cfg.wLex * lex + cfg.wSlot * slot + (inBase >= 0 ? 0.02 / (1 + inBase) : 0)
    scored.push({ id, score, sup: sup.score, lex, slot, inBase, gate, node })
  }
  const scoreById = new Map(scored.map((x) => [x.id, x.score]))
  const addedGated = scored.filter((x) => x.inBase < 0 && x.gate.ok).sort((x, y) => y.score - x.score).slice(0, cfg.maxAdded)
  const addedIds = addedGated.map((x) => x.id)

  // 安全档：base top5 原样；其余（base 6..limit + 链上新增）按分排序补进 6..limit（base 不足 5 时补空位）。
  const safeTop = baseIds.slice(0, 5)
  const restSrc = uniq([...baseIds.slice(5), ...addedIds]).filter((id) => !safeTop.includes(id))
  const rest = restSrc.map((id) => ({ id, score: scoreById.get(id) ?? 0, baseRank: baseIds.indexOf(id) }))
    .sort((a, b) => b.score - a.score || (a.baseRank < 0 ? 1e9 : a.baseRank) - (b.baseRank < 0 ? 1e9 : b.baseRank))
  const safeIds = uniq([...safeTop, ...rest.map((x) => x.id)]).slice(0, limit)

  // 实验档 boost：全部候选按分重排；原 top-2 保底不跌出 top5（仍只作实验开关，默认不开）。
  const all = uniq([...baseIds, ...addedIds]).filter((id) => ctx.aliveById.has(id))
    .map((id) => ({ id, score: scoreById.get(id) ?? 0, baseRank: baseIds.indexOf(id) }))
    .sort((a, b) => b.score - a.score || (a.baseRank < 0 ? 1e9 : a.baseRank) - (b.baseRank < 0 ? 1e9 : b.baseRank))
  let boostIds = all.slice(0, limit).map((x) => x.id)
  for (const keep of baseIds.slice(0, 2)) {
    if (!boostIds.slice(0, 5).includes(keep)) {
      const at = boostIds.findIndex((id, i) => i >= 4 && !baseIds.slice(0, 2).includes(id))
      if (at >= 0) { boostIds.splice(at, 1); boostIds.splice(4, 0, keep) }
    }
  }
  boostIds = uniq(boostIds).slice(0, limit)

  const orderedIds = mode === 'safe' ? safeIds : mode === 'boost' ? boostIds : baseIds
  const whyFor = (x) => {
    const bits = []
    if (x.sup > 0) bits.push('链佐证 ' + x.sup.toFixed(2))
    if (x.lex > 0) bits.push('词重合 ' + x.lex.toFixed(2))
    if (x.slot) bits.push('槽位')
    if (x.gate && x.gate.why && x.gate.why.length) bits.push(x.gate.why.slice(0, 2).join('/'))
    return '证据链 · ' + (bits.join(' · ') || '补位')
  }
  return {
    enabled: true, mode, route, seedIds: seeds,
    orderedIds, safeIds, boostIds,
    baseIds,
    // 给调用方/离线实验用：所有候选的链分项（sup 链佐证 / lex 词重合 / slot 槽位 / inBase 基线位次 / gate 准入理由）
    scored: scored.map((x) => ({ id: x.id, score: +x.score.toFixed(4), sup: +x.sup.toFixed(4), lex: +x.lex.toFixed(4), slot: x.slot, inBase: x.inBase, gate: x.gate.why })),
    added: addedGated.map((x) => ({ id: x.id, score: +x.score.toFixed(3), sup: +x.sup.toFixed(3), lex: +x.lex.toFixed(3), slot: x.slot, why: x.gate.why, label: whyFor(x), hop: x.node ? x.node.hop : 0 })),
    support: Object.fromEntries(scored.filter((x) => x.sup > 0).map((x) => [x.id, { score: +x.sup.toFixed(3), from: supMap.get(x.id)?.from || [] }])),
    stats: { ...ctx.stats, seeds: seeds.length, expanded: exp.stats.expanded, added: addedIds.length },
    ms: Date.now() - t0,
  }
}

/** 兼容 H6 命名。 */
export const chainForSearch = planChain

export { ROUTE_TYPES, classifyQuery }
