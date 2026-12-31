/**
 * 语义有向边 + 沿链路由（R-P1-09 / 2026-12-31）
 * =================================================
 *
 * 目标（对应 docs/research/03-temporal-graph.md §2.3 / §3）：
 *   1) 五类有向语义边，规则+证据自动生成：causes / next / fulfills / abandons / supersedes / contradicts。
 *      - 只吃本海 points/edges，纯函数；不联网、不调模型、不写盘（写盘由调用方 applySemanticEdges + 既有 store 完成）。
 *      - 每条边都必须能回答「凭什么连这两条」：why + rule + orderBasis + evidence（卡内原句/字段）+ conf。
 *      - 默认 shadow：auto 生成只输出候选/审计，不硬造；`C2_SEMANTIC_EDGES=on` 才允许落入 data.edges。
 *      - 宁可漏，不可乱：稀有词 + 事件序 + 证据 三道闸；估计时间（bornEstimated）不当事件序；自动化卡/短命令卡不连。
 *   2) why / later / promise / stance 四类问句的链路由：
 *      - 先有 base top 结果拿锚点，再沿类型边走 1–2 跳；不改 base 排序；
 *      - 独立一栏 `【沿链找到的】`，预算 ≤2 条链 / ≤3 张卡 / ≤250 token（按本仓 estimateTokens 口径 ceil(chars/2)）；
 *      - 先 shadow（只算 + 审计 + 返回 packet，不改 log）；`C2_CHAIN_MODE=safe|boost` 才进展示；`C2_CHAIN=0` 完全回退。
 *        （2026-12-31 产品默认：`C2_CHAIN_MODE` 未设时按 safe 展示独立链栏；仍可显式 `=shadow` 回到只算不展示；
 *          旧 E3 `evidence-chain.js` 的默认仍是 shadow，不受此默认影响。）
 *
 * 纯函数为主；环境依赖只有 process.env 开关（便于单测）。
 */

import { edgeEnds } from './edges.js'
import { genericEntitySet } from './personal-terms.js'

export const SEMANTIC_TYPES = ['causes', 'next', 'fulfills', 'abandons', 'supersedes', 'contradicts']
export const CHAIN_INTENTS = ['why', 'later', 'promise', 'stance']

export const SEMANTIC_DEFAULTS = {
  rareDfFrac: 0.03,
  rareDfMaxAbs: 10,
  rareDfMin: 3,
  entityDfFrac: 0.04,
  entityDfMaxAbs: 12,
  entityDfMin: 3,
  maxPairCandidates: 24000,
  postingCap: 20,
  nextMaxGapDays: 30,
  nextGeneralMaxGapDays: 14,
  causeMaxGapDays: 90,
  promiseMaxGapDays: 90,
  nearDupJaccard: 0.62,
  maxCauses: 40,
  maxNext: 60,
  maxFulfills: 20,
  maxAbandons: 20,
  maxSupersedes: 30,
  maxContradicts: 30,
  maxTotal: 160,
  maxCausesPerEffect: 2,
  maxNextPerTarget: 1,
  maxNextPerSource: 2,
  maxSupersedesPerOld: 2,
}

export const CHAIN_DEFAULTS = {
  maxHop: 2,
  maxChains: 2,
  maxCards: 3,
  maxTokens: 250,
  seedN: 2,
  footer: '（沿链=按关系走出来的，不是字面最像；可能原因≠定论；没标日期的别替它编；两说未定先问一句。）',
}

/* 产品显示护栏（默认开；`C2_CHAIN_GUARD=0` 可关，用于对照/回放）：
 *   - 弱 supersedes 不显示：rule=correction-text 且无硬锚（conflictWith/同 factKey/显式旧卡号）时，
 *     旧/新标题需有 ≥2 个内容词重合或 ≥1 个 4 字以上连续短语；否则只留 shadow 候选，不摆旧→新。
 *     （真海 #975→#1186 只共享“三守恒/Lean”，不显示；#1121→#1186 共享 pro/flash，保留。）
 *   - 同一旧卡多张“更正版”只显示事在最新的一张（如 #1069→#1089 与 #1069→#1106 只显示 #1106）。
 *   - 锚点与问句零主题重合时不出链栏（防“为什么会下雨”这类非记忆问句被 base-top 带出无关链）。
 */
const GUARD_TITLE_STOP = new Set(['更正', '改口', '纠正', '记反', '写反', '旧口径', '旧卡', '为准', '本条', '接上', '一条', '条线', '这条', '那条', '不是', '就是', '什么', '怎么', '自己', '现在', '已经', '还是', '可能', '应该', '一直', '直接', '开始', '最后', '后来', '结果', '其实', '确实', '因为', '所以', '但是', '可是', '不过', '然后', '如果', '虽然', '而且', '或者', '还有', '只是', '只有', '非常', '真的', '有点', '很多', '这么', '那么', '需要', '能够', '进行', '通过', '对于', '关于', '以及', '并且', '不能', '不会', '不要', '不用', '知道', '觉得', '感觉', '认为', '事情', '问题', '东西', '地方', '时间', '今天', '昨天', '明天'])
const GUARD_EN_GENERIC = new Set(['the', 'and', 'for', 'that', 'this', 'with', 'have', 'has', 'had', 'was', 'were', 'are', 'you', 'your', 'what', 'when', 'where', 'who', 'which', 'how', 'did', 'does', 'do', 'from', 'about', 'into', 'over', 'after', 'before', 'they', 'them', 'their', 'there', 'then', 'than', 'been', 'being', 'will', 'would', 'could', 'should', 'can', 'not', 'but', 'his', 'her', 'its', 'our', 'out', 'all', 'any', 'some', 'more', 'most', 'very', 'just', 'also', 'still', 'ever', 'never', 'once', 'one', 'two', 'get', 'got', 'made', 'make', 'like', 'know', 'think', 'want', 'went', 'going', 'said', 'say', 'told', 'tell', 'ask', 'asked', 'yes', 'yeah', 'okay', 'well', 'now', 'today', 'yesterday', 'tomorrow', 'new', 'old', 'good', 'time', 'day', 'way', 'thing', 'things', 'need', 'use', 'used', 'using', 'really', 'actually', 'maybe'])
function guardTitleTokens(p) {
  const t = String((p && p.title) || '').toLowerCase()
  const toks = new Set()
  for (const seg of t.match(/[\u4e00-\u9fff]{2,}/g) || []) {
    for (let i = 0; i + 2 <= seg.length; i++) {
      const g = seg.slice(i, i + 2)
      if (!GUARD_TITLE_STOP.has(g)) toks.add(g)
    }
  }
  for (const w of t.match(/[a-z][a-z0-9_]{2,}/g) || []) if (!GUARD_EN_GENERIC.has(w)) toks.add(w)
  const strong = [...t.matchAll(/[\u4e00-\u9fff]{4,}/g)].map((m) => m[0])
  return { toks, strong }
}
function guardHardAnchor(oldP, newP) {
  if (!oldP || !newP) return false
  const cw = (p) => (Array.isArray(p.conflictWith) ? p.conflictWith.map((x) => Number(x && x.id != null ? x.id : x)) : [Number(p.conflictWith || 0)]).filter(Boolean)
  if (cw(oldP).includes(Number(newP.id)) || cw(newP).includes(Number(oldP.id))) return true
  if (oldP.factKey && newP.factKey && String(oldP.factKey) === String(newP.factKey)) return true
  if (Number(oldP.supersededBy) === Number(newP.id) || Number(oldP.validUntil) > 0 && Number(newP.born) >= Number(oldP.validUntil)) return true
  const nt = String(newP.title || '') + '\n' + String(newP.text || '')
  if (nt.includes('#' + oldP.id)) return true
  return false
}
export function supersedesDisplayable(edge, byId) {
  if (!edge || String(edge.type || '').toLowerCase() !== 'supersedes') return true
  if (edge.rule && edge.rule !== 'correction-text') return true
  const oldP = byId.get(Number(edge.from)), newP = byId.get(Number(edge.to))
  if (!oldP || !newP) return false
  if (guardHardAnchor(oldP, newP)) return true
  const a = guardTitleTokens(oldP), b = guardTitleTokens(newP)
  const shared = [...a.toks].filter((x) => b.toks.has(x))
  const strong = a.strong.some((s) => String(newP.title || '').includes(s)) || b.strong.some((s) => String(oldP.title || '').includes(s))
  return strong || shared.length >= 2
}
function latestSupersedesByOld(chains, byId) {
  const best = new Map()
  const out = []
  for (const c of chains) {
    const isSup = Array.isArray(c.edges) && c.edges.length > 0 && c.edges.every((e) => e.type === 'supersedes')
    if (!isSup) { out.push(c); continue }
    const oldId = c.nodes[0]
    const lastP = byId.get(c.nodes[c.nodes.length - 1])
    const day = eventDayOf(lastP).day || ''
    const prev = best.get(oldId)
    if (!prev || (day && prev.day && day > prev.day) || ((!day || day === prev.day) && c.score > prev.c.score)) best.set(oldId, { c, day: day || (prev && prev.day) || '' })
  }
  for (const x of best.values()) out.push(x.c)
  return out
}

export function estimateTokens(s) {
  return Math.ceil([...String(s || '')].length / 2)
}

/* ------------------------------ 开关 ------------------------------ */

/**
 * 语义边生成模式：off | shadow（默认：只算+审计，不写） | on（允许写 data.edges）
 * 兼容测试/产品开关：C2_SEMANTIC_EDGES / E3_SEMANTIC_EDGES。
 */
export function semanticEdgesConfig(env = process.env) {
  const raw = env && env.C2_SEMANTIC_EDGES != null
    ? env.C2_SEMANTIC_EDGES
    : (env && env.E3_SEMANTIC_EDGES != null ? env.E3_SEMANTIC_EDGES : 'shadow')
  const v = String(raw).trim().toLowerCase()
  if (['0', 'off', 'false', 'no'].includes(v)) return { mode: 'off', enabled: false }
  if (['1', 'on', 'true', 'write', 'apply'].includes(v)) return { mode: 'on', enabled: true }
  return { mode: 'shadow', enabled: true }
}

/**
 * 沿链块开关：沿用 C2_CHAIN / C2_CHAIN_MODE（产品默认 safe；`=shadow` 只算不展示；`C2_CHAIN=0` 全关）。
 * 返回 { enabled, mode, show, guards, maxHop, maxChains, maxCards, maxTokens }。
 */
export function semanticChainConfig(env = process.env) {
  const rawV = env && env.C2_CHAIN != null ? env.C2_CHAIN : (env && env.E3_CHAIN != null ? env.E3_CHAIN : '1')
  const raw = String(rawV).trim().toLowerCase()
  const off = ['0', 'off', 'false', 'no'].includes(raw)
  const mRaw = String(env && (env.C2_CHAIN_MODE != null ? env.C2_CHAIN_MODE : env.E3_CHAIN_MODE) || 'safe').trim().toLowerCase()
  const mode = off ? 'off' : (['shadow', 'safe', 'boost', 'on'].includes(mRaw) ? mRaw : 'shadow')
  const gRaw = String(env && env.C2_CHAIN_GUARD != null ? env.C2_CHAIN_GUARD : '').trim().toLowerCase()
  const guards = !['0', 'off', 'false', 'no'].includes(gRaw)
  const hops = Math.max(1, Math.min(2, Number(env && (env.C2_CHAIN_HOPS || env.E3_CHAIN_HOPS)) || CHAIN_DEFAULTS.maxHop))
  return {
    enabled: !off,
    mode,
    show: mode === 'safe' || mode === 'boost' || mode === 'on',
    guards,
    maxHop: hops,
    maxChains: CHAIN_DEFAULTS.maxChains,
    maxCards: CHAIN_DEFAULTS.maxCards,
    maxTokens: CHAIN_DEFAULTS.maxTokens,
  }
}

/* ------------------------------ 基础文本工具 ------------------------------ */

const CJK_STOP_CH = new Set('的了呢吗啊是在有和跟与就都也还又很太把被给对从到说做去来这那哪谁什么怎几多少他她我你着过个之其便才再也都只不没'.split(''))
const EN_STOP = new Set(['the', 'and', 'for', 'that', 'this', 'with', 'have', 'has', 'had', 'was', 'were', 'are', 'you', 'your', 'what', 'when', 'where', 'who', 'which', 'how', 'did', 'does', 'do', 'from', 'about', 'into', 'over', 'after', 'before', 'they', 'them', 'their', 'there', 'then', 'than', 'been', 'being', 'will', 'would', 'could', 'should', 'can', 'not', 'but', 'his', 'her', 'its', 'our', 'out', 'all', 'any', 'some', 'more', 'most', 'very', 'just', 'also', 'still', 'ever', 'never', 'once', 'one', 'two', 'get', 'got', 'made', 'make', 'like', 'know', 'think', 'want', 'went', 'going', 'said', 'say', 'told', 'tell', 'ask', 'asked', 'yes', 'yeah', 'okay', 'well', 'now', 'today', 'yesterday', 'tomorrow', 'one', 'new', 'old', 'good', 'time', 'day', 'way', 'thing', 'things', 'need', 'use', 'used', 'using', 'really', 'actually', 'maybe'])
// 代码/路径/系统词：不是事件信号；否则 if/const、Users/Administrator 会把两张无关卡连起来。
const TECH_STOP = new Set(['if', 'else', 'const', 'let', 'var', 'function', 'return', 'true', 'false', 'null', 'undefined', 'class', 'async', 'await', 'import', 'export', 'require', 'console', 'log', 'string', 'number', 'object', 'array', 'json', 'html', 'css', 'js', 'ts', 'node', 'npm', 'git', 'api', 'url', 'http', 'https', 'file', 'path', 'data', 'code', 'test', 'tests', 'users', 'administrator', 'desktop', 'windows', 'win', 'user', 'root', 'tmp', 'temp', 'src', 'lib', 'assets', 'index', 'package', 'version', 'changelog', 'readme', 'agents', 'md', 'txt', 'exe', 'python', 'py', 'sqlite', 'db', 'xml', 'yaml', 'yml', 'port', 'host', 'localhost', 'error', 'ok', 'id', 'ids', 'e', 'a', 'b', 'c', 'x', 'y', 'z', 'gl', 'ti', 'ai', 'kb', 'mb', 'gb', 'pc', 'ui', 'ux', 'sdk', 'cli', 'mcp', 'dsh'])
const BIGRAM_STOP = new Set([
  '我们', '你们', '他们', '她们', '咱们', '这个', '那个', '这些', '那些', '这里', '那里', '什么', '怎么', '怎样', '为什么',
  '因为', '所以', '但是', '可是', '不过', '然后', '后来', '最后', '结果', '现在', '之前', '以后', '之后', '以前', '已经',
  '还是', '就是', '不是', '没有', '可以', '自己', '时候', '一个', '一下', '一种', '一些', '一点', '这种', '那种', '这些',
  '里面', '外面', '上面', '下面', '前面', '后面', '出来', '起来', '下去', '知道', '觉得', '感觉', '认为', '事情', '问题',
  '东西', '地方', '时间', '今天', '昨天', '明天', '凌晨', '晚上', '上午', '下午', '中午', '早上', '半夜', '其实', '确实',
  '应该', '可能', '一直', '直接', '马上', '开始', '结束', '如果', '虽然', '而且', '或者', '还有', '只是', '只有', '非常',
  '特别', '真的', '有点', '很多', '这么', '那么', '怎样', '干啥', '干嘛', '一句', '一次', '一起', '一样', '这条', '那条',
  '这张', '那张', '这事', '那事', '我的', '你的', '他的', '她的', '咱们', '大家', '别人', '部分', '方式', '方法', '第一',
  '第二', '第三', '第四', '第五', '他说', '她说', '我说', '你说', '我回', '他说', '回复', '内容', '需要', '能够', '进行',
  '通过', '对于', '关于', '以及', '并且', '而是', '还有', '也是', '都是', '只是', '不能', '不会', '不要', '不用', '没想',
  '还没', '就是', '这个', '那个', '什么', '怎么', '为什么', '因为', '所以', '导致', '因此', '于是', '结果', '然后',
])
const CLAUSE_STOP = new Set(['的', '了', '呢', '吗', '啊', '吧', '呀', '哦', '嗯', '是', '在', '有', '和', '跟', '与', '就', '都', '也', '还', '又', '很', '太', '把', '被', '给', '对', '从', '到', '说', '做', '去', '来', '这', '那', '哪', '谁', '什', '么', '怎', '几', '多', '少', '他', '她', '我', '你', '着', '过', '个', '之', '其', '便', '才', '再', '只', '不', '没'])

const textOf = (p) => String((p && p.title) || '') + '\n' + String((p && p.text) || '')
const normText = (s) => String(s || '').replace(/[ \t\u3000]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim()
const normEnt = (e) => String(e || '').trim().toLowerCase()
const uniq = (arr) => [...new Set(arr)]
const clamp01 = (x) => Math.max(0, Math.min(1, Number(x) || 0))
const round2 = (x) => Math.round(Number(x || 0) * 100) / 100

export function isNoiseCard(p) {
  if (!p || p.dead || p.archived || p.quarantined) return true
  const t = textOf(p)
  if (/^\s*(?:<system-reminder>|<goal_round>|Objective:|Updated in|Agent\s+[0-9a-f-]{6,}|Tool\s*(?:result|输出|结果)?\b|Round\s*\d|Continue\b)/im.test(t)) return true
  if (/<system-reminder>|<goal_round>|background job pwsh-|^Agent\s+[0-9a-f-]{8}/i.test(t)) return true
  const compact = t.replace(/\s+/g, '')
  if (compact.length < 10) return true
  return false
}

export function isPromiseCard(p) {
  return !!p && (String(p.kind || '') === 'promise' || p.promiseStatus != null || p.promiseWhat != null)
}

export function isTabooCard(p) {
  return !!p && String(p.kind || '') === 'taboo'
}

/** 自然日（本地时区）YYYY-MM-DD；不合法返回 ''。 */
export function dayOfMs(ms) {
  const n = Number(ms)
  if (!Number.isFinite(n) || n <= 0) return ''
  const d = new Date(n)
  if (!Number.isFinite(d.getTime())) return ''
  const z = (x) => String(x).padStart(2, '0')
  return d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate())
}

function dayDiff(a, b) {
  if (!a || !b) return NaN
  const ta = Date.parse(a + 'T00:00:00')
  const tb = Date.parse(b + 'T00:00:00')
  if (!Number.isFinite(ta) || !Number.isFinite(tb)) return NaN
  return Math.round((tb - ta) / 86400000)
}

/** 从正文前 30 字取明确事件日；不猜「提到/计划」的日期。 */
function explicitDayFromText(p) {
  const clean = (s) => normText(s).replace(/^[#>*\-\s]+/, '')
  const body = clean(p && p.text)
  // 先看正文开头（导入批/新卡常把【YYYY-MM-DD】写在这里），再看标题+正文前 36 字
  const heads = [body.slice(0, 36), clean(textOf(p)).slice(0, 36)]
  let m = null
  for (const head of heads) {
    if (!head) continue
    m = head.match(/^【?\s*(20\d{2})[-/.年](\d{1,2})[-/.月](\d{1,2})日?\s*】?/) || head.match(/(20\d{2})[-/.年](\d{1,2})[-/.月](\d{1,2})日?/)
    if (m) break
  }
  if (!m) return ''
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3])
  if (!(y >= 2000 && y <= 2100 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31)) return ''
  const z = (x) => String(x).padStart(2, '0')
  return y + '-' + z(mo) + '-' + z(d)
}

/**
 * 事件日（事在）判定：
 *   eventAt > 正文开头明确日期 > 非估计 born；import 批 / bornEstimated 不当事在；
 *   都拿不到就不排序（不拿估计 born 顶事件时间）。
 * @returns {{day:string, basis:'event'|'text'|'born'|'learned'|'unknown', ts:number, reliable:boolean}}
 */
export function eventDayOf(p) {
  if (p) {
    const ea = Number(p.eventAt)
    if (Number.isFinite(ea) && ea > 0 && ea < 4102444800000) {
      const d = dayOfMs(ea)
      if (d) return { day: d, basis: 'event', ts: ea, reliable: true }
    }
    const td = explicitDayFromText(p)
    if (td) {
      const ts = Date.parse(td + 'T00:00:00')
      return { day: td, basis: 'text', ts: Number.isFinite(ts) ? ts : 0, reliable: true }
    }
    const b = Number(p.born)
    if (Number.isFinite(b) && b > 0 && !p.bornEstimated && String(p.bornFrom || '') !== 'import') {
      const d = dayOfMs(b)
      if (d) return { day: d, basis: 'born', ts: b, reliable: true }
    }
    const la = Number(p.learnedAt)
    if (Number.isFinite(la) && la > 0) {
      const d = dayOfMs(la)
      if (d) return { day: d, basis: 'learned', ts: la, reliable: false }
    }
  }
  return { day: '', basis: 'unknown', ts: 0, reliable: false }
}

/** 两卡先后：先看事在（event/text），再看记在（learnedAt），再看写入（非估 born），最后才 id。 */
export function orderOf(a, b, opts = {}) {
  const da = eventDayOf(a), db = eventDayOf(b)
  const eventLike = (x) => x.basis === 'event' || x.basis === 'text'
  if (da.day && db.day && da.day !== db.day && (eventLike(da) && eventLike(db))) {
    return { before: da.day < db.day ? 'a' : 'b', basis: 'event', reliable: true, dayA: da.day, dayB: db.day, gap: Math.abs(dayDiff(da.day, db.day)) }
  }
  // 一边明确事件日、一边可靠写出日（非估 born）：仍可给顺序，但记 orderBasis=event|born 混合，置信降一档
  if (da.day && db.day && da.day !== db.day && (eventLike(da) || eventLike(db))) {
    return { before: da.day < db.day ? 'a' : 'b', basis: 'mixed', reliable: true, dayA: da.day, dayB: db.day, gap: Math.abs(dayDiff(da.day, db.day)) }
  }
  const la = Number(a && a.learnedAt) || 0, lb = Number(b && b.learnedAt) || 0
  if (la > 0 && lb > 0 && Math.abs(la - lb) > 3600000) {
    return { before: la < lb ? 'a' : 'b', basis: 'learned', reliable: true, dayA: da.day, dayB: db.day, gap: NaN }
  }
  const ba = Number(a && a.born) || 0, bb = Number(b && b.born) || 0
  if (ba > 0 && bb > 0 && !a.bornEstimated && !b.bornEstimated && Math.abs(ba - bb) > 3600000) {
    return { before: ba < bb ? 'a' : 'b', basis: 'born', reliable: true, dayA: da.day, dayB: db.day, gap: NaN }
  }
  if (Number(a && a.id) !== Number(b && b.id)) {
    return { before: Number(a.id) < Number(b.id) ? 'a' : 'b', basis: 'id', reliable: false, dayA: da.day, dayB: db.day, gap: NaN }
  }
  return { before: '', basis: 'unknown', reliable: false, dayA: da.day, dayB: db.day, gap: NaN }
}

/* ------------------------------ 稀有信号 ------------------------------ */

/**
 * 稀有信号只从「明确、能复核」的地方抽，不从长正文里乱切二元组：
 *   ① 卡上已写好的 entities（最硬）；
 *   ② 标题里的中文 2/3-gram（短、具体）；
 *   ③ 正文里的引号词/书名号词（原话/专名）；
 *   ④ 英文词、版本号、编号、数字、混合专名（GMod / 0.8.0 / H282 / 即梦2.5 / 216）。
 * 原因：H282 之后实测长正文二元组把「按重/性一/件目」这种碎片当桥，因果/下一阶段会乱连。
 * 宁可漏，不可乱：没有明确信号的候选直接不生成。
 */
function cjkGrams(seg, out) {
  for (let i = 0; i + 2 <= seg.length; i++) {
    const b = seg.slice(i, i + 2)
    if (CJK_STOP_CH.has(b[0]) || CJK_STOP_CH.has(b[1])) continue
    if (BIGRAM_STOP.has(b)) continue
    out.add(b)
  }
  for (let i = 0; i + 3 <= seg.length; i++) {
    const t = seg.slice(i, i + 3)
    if (CLAUSE_STOP.has(t[0]) || CLAUSE_STOP.has(t[1]) || CLAUSE_STOP.has(t[2])) continue
    if (BIGRAM_STOP.has(t)) continue
    out.add(t)
  }
}

function asciiTokens(s, out) {
  // 英文 / 版本号 / 编号 / 数字（年份与日期不算稀有信号）
  for (const w of s.match(/[A-Za-z][A-Za-z0-9_.-]{1,}/g) || []) {
    const l = w.toLowerCase().replace(/[._-]+$/, '')
    if (l.length < 3 || EN_STOP.has(l) || TECH_STOP.has(l)) continue
    if (/^20\d{2}$/.test(l)) continue
    if (/^[0-9a-f]{8,}$/.test(l) && /[a-f]/.test(l) && /\d/.test(l)) continue // uuid / hash
    out.add(l)
  }
  for (const w of s.match(/(?:[A-Za-z]+\d+[A-Za-z0-9]*|\d+(?:\.\d+)+)/g) || []) {
    const l = w.toLowerCase()
    if (TECH_STOP.has(l)) continue
    out.add(l)
  }
  for (const w of s.match(/(?<![\d.])\d{2,}(?![\d.])/g) || []) {
    if (/^(?:19|20)\d{2}$/.test(w)) continue
    out.add(w)
  }
  // 混合专名：即梦2.5 / 识海0.8 / 第2集
  for (const w of s.match(/[\u4e00-\u9fff]{1,6}\d+(?:\.\d+)?/g) || []) {
    const l = w.trim()
    if (l.length >= 2 && !TECH_STOP.has(l.toLowerCase())) out.add(l)
  }
}

function extractTokens(p) {
  const out = new Set()
  const strong = new Set()
  const title = String((p && p.title) || '')
  const text = String((p && p.text) || '')
  // 实体（泛实体不算信号）
  const ents = Array.isArray(p && p.entities) ? p.entities : (Array.isArray(p && p.entity) ? p.entity : [])
  const gset = genericEntitySet()
  for (const e of ents) {
    const n = normEnt(e)
    if (n.length < 2) continue
    if (gset.has(e) || gset.has(n) || ['他', '她', '我', '你', '它', '我们', '你们', '他们'].includes(n)) continue
    if (TECH_STOP.has(n)) continue
    out.add('e:' + n)
    strong.add('e:' + n)
  }
  // 标题中文 2/3-gram（标题是干净信号：进 strong）
  for (const seg of title.match(/[\u4e00-\u9fff]{2,}/g) || []) {
    const tmp = new Set()
    cjkGrams(seg, tmp)
    for (const t of tmp) { out.add(t); strong.add(t) }
  }
  // 标题里的英文/编号/数字
  {
    const tmp = new Set()
    asciiTokens(title, tmp)
    for (const t of tmp) { out.add(t); strong.add(t) }
  }
  // 正文引号/书名号里的词（原话、专名）：整体 + 中文 2/3-gram（进 strong）
  for (const m of text.matchAll(/[「『《“"]([^」』》”"]{2,24})[」』》”"]/g)) {
    const q = m[1].trim()
    if (q.length < 2 || q.length > 24) continue
    const qt = 'q:' + q.toLowerCase()
    out.add(qt); strong.add(qt)
    const tmp = new Set()
    if (/^[\u4e00-\u9fff]{2,}$/.test(q)) cjkGrams(q, tmp)
    asciiTokens(q, tmp)
    for (const t of tmp) { out.add(t); strong.add(t) }
  }
  // 正文英文/版本/编号/数字/混合专名（只进 all，不算强信号）
  asciiTokens(text, out)
  return { all: out, strong }
}

function buildRareIndex(points, cfg) {
  const alive = (points || []).filter((p) => p && !isNoiseCard(p))
  const n = alive.length
  const rareMax = Math.min(cfg.rareDfMaxAbs, Math.max(cfg.rareDfMin + 1, Math.ceil(n * cfg.rareDfFrac)))
  const entMax = Math.min(cfg.entityDfMaxAbs, Math.max(cfg.entityDfMin + 1, Math.ceil(n * cfg.entityDfFrac)))
  const df = new Map()
  const tokensOf = new Map()
  const strongOf = new Map()
  for (const p of alive) {
    const ts = extractTokens(p)
    tokensOf.set(Number(p.id), ts.all)
    strongOf.set(Number(p.id), ts.strong)
    for (const t of ts.all) df.set(t, (df.get(t) || 0) + 1)
  }
  const isRare = (t) => {
    const c = df.get(t) || 0
    if (c < 2) return false
    return t.startsWith('e:') ? c <= entMax : c <= rareMax
  }
  const rareOf = new Map()
  const posting = new Map()
  for (const p of alive) {
    const id = Number(p.id)
    const rs = []
    for (const t of tokensOf.get(id) || []) {
      if (!isRare(t)) continue
      rs.push(t)
      if (!posting.has(t)) posting.set(t, [])
      const arr = posting.get(t)
      if (arr.length < cfg.postingCap) arr.push(id)
    }
    rareOf.set(id, rs)
  }
  return { alive, n, rareMax, entMax, df, tokensOf, strongOf, rareOf, posting, isRare }
}

/** 两个 id 共享的稀有信号（按出现卡数少的优先）。 */
export function sharedRareSignals(index, a, b) {
  const ra = index.rareOf.get(Number(a)) || []
  const rb = index.rareOf.get(Number(b)) || []
  if (!ra.length || !rb.length) return []
  const setB = new Set(rb)
  const sh = ra.filter((t) => setB.has(t))
  sh.sort((x, y) => (index.df.get(x) || 0) - (index.df.get(y) || 0))
  return sh
}

/** 两卡都在「强信号」（entities/标题/引号）里出现的共享项；因果/下一阶段更硬的门。 */
export function sharedStrongSignals(index, a, b) {
  const sh = sharedRareSignals(index, a, b)
  if (!sh.length || !index.strongOf) return []
  const sa = index.strongOf.get(Number(a)) || new Set()
  const sb = index.strongOf.get(Number(b)) || new Set()
  return sh.filter((t) => sa.has(t) && sb.has(t))
}

function bigramSet(s) {
  const out = new Set()
  const t = String(s || '').toLowerCase()
  for (const seg of t.match(/[\u4e00-\u9fff]{2,}/g) || []) for (let i = 0; i + 2 <= seg.length; i++) out.add(seg.slice(i, i + 2))
  for (const w of t.match(/[a-z][a-z0-9_]{2,}/g) || []) out.add(w)
  return out
}

function jaccardOf(a, b) {
  const A = bigramSet(a), B = bigramSet(b)
  if (!A.size || !B.size) return 0
  let inter = 0
  for (const x of A) if (B.has(x)) inter++
  return inter / (A.size + B.size - inter)
}

export function isNearDuplicate(a, b, cfg = SEMANTIC_DEFAULTS) {
  const ta = String((a && a.title) || '') + ' ' + String((a && a.text) || '')
  const tb = String((b && b.title) || '') + ' ' + String((b && b.text) || '')
  return jaccardOf(ta, tb) > cfg.nearDupJaccard
}

function sentencesOf(p) {
  const all = (String((p && p.title) || '') + '。' + String((p && p.text) || ''))
    .replace(/\r/g, '').replace(/\n+/g, '。')
  return (all.match(/[^。！？!?；;]+[。！？!?；;]?/g) || [])
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s.length >= 2)
}

function quoteOf(s, max = 96) {
  const t = String(s || '').replace(/\s+/g, ' ').trim()
  return t.length > max ? t.slice(0, max) + '…' : t
}

// 「结果」太常见（叙述里到处都是），不单独当因果信号；只认明确的因果连接词。
const CAUSE_CUE = /(因为|由于|多亏|要不是|导致|所以|因此|于是|害得|搞得|从那以后|从此|之所以|原因是)/
const STAGE_CUE = /(后来|最后|接着|继续|改成|改到|改为|换成了|作废|取消|不录了|别录了|改拍|不做了|算了|第二天|次日|下一步|随后|再后来|定稿|更正|改口|发布|上线|升级|版本|阶段|第一版|第二版|最后|最终|落定|拍板|决定)/
const ABANDON_CUE = /(作废|取消|不录了|别录了|改拍|不做了|算了|不折腾了|作罢|放弃|不打算|不拍了)/
const FULFILL_CUE = /(做到了|完成了|完成|录完|录了|买了|搬了|配好|上了|成了|发出|搞定|兑现|已经|做完了|拍完了|落地了|上线了|学会了|解决了|出完|画完|清完|补完|改完|加完|修完|寄出|写完|录完|做完|拍完)/
// 注意：「青柠计划」这类项目名里的“计划”不是计划态；只认“计划要/做/录/去/再/把/给”。
const FUTURE_CUE = /(准备|打算|计划(?:要|做|录|去|再|把|给|开|上|改)|想要|还没|没做到|没完成|没录|不打算|要不要|如果|等.{0,6}再)/
const CORRECTION_STRONG = /(更正|改口|记反|写反|说错|旧口径|旧卡|作废|以本条为准|接上一条|之前说.{0,8}(?:错|不对)|不是.{0,12}是|纠正)/

const plainTok = (t) => String(t || '').replace(/^(?:e:|q:)/, '')

/** 全文词集（给承诺对象/兑现匹配用）：标题+正文全切中文 2/3-gram + 英文/数字 + 引号。 */
function allTermsOf(p) {
  const out = new Set(extractTokens(p).all)
  const all = String((p && p.title) || '') + '\n' + String((p && p.text) || '')
  for (const seg of all.match(/[\u4e00-\u9fff]{2,}/g) || []) cjkGrams(seg, out)
  asciiTokens(String((p && p.text) || ''), out)
  return out
}

/** 把实体名抠掉后的动作/结果 bigram（不做单字停用过滤，否则「不做/做完」会被吃掉）。 */
function residualBigrams(text, removeStrings) {
  let s = String(text || '').toLowerCase()
  for (const r of removeStrings || []) {
    const x = String(r || '').toLowerCase()
    if (x.length >= 2) s = s.split(x).join(' ')
  }
  const out = new Set()
  for (const seg of s.match(/[\u4e00-\u9fff]{2,}/g) || []) {
    for (let i = 0; i + 2 <= seg.length; i++) {
      const b = seg.slice(i, i + 2)
      if (BIGRAM_STOP.has(b)) continue
      out.add(b)
    }
  }
  for (const w of s.match(/[a-z0-9][a-z0-9_.-]{1,}/g) || []) {
    if (!EN_STOP.has(w) && !TECH_STOP.has(w) && w.length >= 2) out.add(w)
  }
  return out
}

// 「硬信号」：实体 / 长度≥3 的引号短语 / 英文·版本·编号·数字·混合专名。
// 纯中文标题 bigram（独一档、看得见、方位…）只能当辅助，不能单独撑起因果/下一阶段——真海实测它们会撞词。
function isHardSignal(t) {
  const s = String(t || '')
  if (s.startsWith('e:')) return true
  if (s.startsWith('q:')) return plainTok(s).length >= 3
  return /[A-Za-z0-9]/.test(s)
}

/** 标题里「除事件专名外」的词（用来判断因果双方是否还共享动作/对象，而不只是共享事件名）。 */
function titleExtraTokens(p, eventName) {
  const out = new Set()
  const title = String((p && p.title) || '')
  for (const seg of title.match(/[\u4e00-\u9fff]{2,}/g) || []) cjkGrams(seg, out)
  asciiTokens(title, out)
  const ev = String(eventName || '').toLowerCase()
  if (!ev) return out
  const res = new Set()
  for (const t of out) {
    const pl = plainTok(t).toLowerCase()
    if (!pl || pl.length < 2) continue
    if (ev.includes(pl) || pl.includes(ev)) continue
    res.add(t)
  }
  return res
}

/* ------------------------------ 边候选生成 ------------------------------ */

function mkEdge(o) {
  return {
    a: Number(o.a), b: Number(o.b),
    from: Number(o.from != null ? o.from : o.a),
    to: Number(o.to != null ? o.to : o.b),
    type: o.type,
    dir: o.type === 'contradicts' ? 'undirected' : 'a->b',
    w: round2(o.w != null ? o.w : o.conf != null ? o.conf : 0.7),
    conf: round2(o.conf != null ? o.conf : o.w != null ? o.w : 0.7),
    source: 'rule',
    rule: o.rule || '',
    why: String(o.why || ''),
    orderBasis: o.orderBasis || 'unknown',
    eventKey: o.eventKey || null,
    kind: o.kind || null,
    evidence: Array.isArray(o.evidence) ? o.evidence.filter(Boolean) : [],
    createdAt: Number(o.createdAt) || Date.now(),
  }
}

function fieldLabel(p) {
  const id = Number(p && p.id)
  const t = String((p && p.title) || '').replace(/\s+/g, ' ').slice(0, 26)
  return '#' + id + ' ' + t
}

function pairKey(a, b) {
  const A = Number(a), B = Number(b)
  return A < B ? A + ':' + B : B + ':' + A
}

function existingPairs(edges) {
  const byPair = new Map()
  for (const e of Array.isArray(edges) ? edges : []) {
    const en = edgeEnds(e)
    if (!en) continue
    const k = pairKey(en.a, en.b)
    if (!byPair.has(k)) byPair.set(k, [])
    byPair.get(k).push({
      a: en.a, b: en.b, w: en.w,
      type: String(e.type || e.kind || 'related'),
      from: e.from != null ? Number(e.from) : null,
      to: e.to != null ? Number(e.to) : null,
      origin: String(e.origin || ''),
    })
  }
  return byPair
}

function typeFamily(t) {
  const x = String(t || '').toLowerCase()
  if (x === 'supersede' || x === 'supersedes') return 'supersedes'
  if (x === 'conflict' || x === 'contradicts') return 'contradicts'
  if (x === 'fulfill' || x === 'fulfills') return 'fulfills'
  if (x === 'abandon' || x === 'abandons') return 'abandons'
  return x
}

function hasExisting(byPair, cand) {
  const k = pairKey(cand.a, cand.b)
  const arr = byPair.get(k) || []
  const fam = typeFamily(cand.type)
  for (const e of arr) {
    if (typeFamily(e.type) !== fam) continue
    if (fam === 'causes' || fam === 'next') {
      // 有向：同向才算
      const eFrom = e.from != null ? e.from : e.a
      const eTo = e.to != null ? e.to : e.b
      if (eFrom === cand.from && eTo === cand.to) return true
      // 旧数据可能没存方向：同对同型也算
      if (e.from == null && e.to == null) return true
    } else {
      return true
    }
  }
  return false
}

/* ---------- 承诺 → 兑现/作罢 ---------- */

function promiseActionTerms(p) {
  const src = String((p && (p.promiseWhat || p.text || p.title)) || '')
  const toks = allTermsOf({ title: '', text: src, entities: [] })
  const out = new Set()
  for (const t of toks) {
    if (/^\d+$/.test(t) && t.length < 2) continue
    if (['答应', '承诺', '约定', '说好', '保证', '之后', '以后', '时候', '第一', '一件', '事情'].includes(t)) continue
    out.add(t)
  }
  return out
}

function bestOutcomeFor(ctx, promise, cfg) {
  const status = String(promise.promiseStatus || 'open')
  const pDayInfo = eventDayOf(promise)
  const pDay = pDayInfo.day || dayOfMs(promise.promiseMadeAt || promise.born)
  const pTs = Number(promise.promiseMadeAt || promise.eventAt || promise.born) || 0
  // 承诺的「动作/对象」词：把实体名（事件名+对象名）从正文里抠掉，只留动作/结果字样再比；
  // 这样「片头→片尾」「首页→结尾」只共享事件名时不会被当成兑现/作罢。
  const _what = String(promise.promiseWhat || promise.text || promise.title || '')
  const _ents = (Array.isArray(promise.entities) ? promise.entities : []).map(String).filter((x) => x.length >= 2)
  const _pAct = residualBigrams(_what, _ents)
  const isForget = status === 'forget'
  const isDone = status === 'done'
  const abandon = isForget || status === 'open'
  const cueRe = isForget || status === 'open' ? ABANDON_CUE : FULFILL_CUE
  let best = null
  for (const q of ctx.byId.values()) {
    if (Number(q.id) === Number(promise.id)) continue
    if (isNoiseCard(q) || isPromiseCard(q)) continue
    if (isNearDuplicate(promise, q, cfg)) continue
    const qDayInfo = eventDayOf(q)
    const qDay = qDayInfo.day
    if (!qDay || !pDay) continue
    if (qDay < pDay) continue
    const gap = dayDiff(pDay, qDay)
    if (!Number.isFinite(gap) || gap > cfg.promiseMaxGapDays) continue
    const qText = textOf(q)
    const qTerms = allTermsOf(q)
    const sh = sharedRareSignals(ctx.rare, promise.id, q.id)
    const _qAct = residualBigrams(qText, _ents)
    let overlap = 0
    for (const t of _pAct) if (_qAct.has(t)) overlap++
    if (overlap < 1) continue
    if (isForget) {
      // forget：优先 resolvedBy；没有就找「作废/取消/改拍」等作罢证据
      const f = (qText.match(ABANDON_CUE) || [])[0] || ''
      if (!f) continue
      const score = overlap * 2 + sh.length + (/(约定|答应|承诺|那条|那件事|原来)/.test(qText) ? 1.5 : 0) + (gap <= 7 ? 0.5 : 0)
      if (!best || score > best.score) best = { card: q, score, cue: f, overlap, sh, gap, basis: qDayInfo.basis }
    } else if (isDone) {
      if (/没(?:有)?(?:做到|完成|录|买|搬|配|发|搞)/.test(qText)) continue
      const sentence = sentencesOf(q).find((s) => FULFILL_CUE.test(s) && !FUTURE_CUE.test(s))
      if (!sentence) continue
      const score = overlap * 2 + sh.length + (/(约定|答应|承诺|那件事|原来)/.test(qText) ? 1.5 : 0) + (gap <= 7 ? 0.5 : 0)
      if (!best || score > best.score) best = { card: q, score, cue: (sentence.match(FULFILL_CUE) || [])[0] || '', quote: sentence, overlap, sh, gap, basis: qDayInfo.basis }
    }
  }
  if (best) return best
  // open 承诺：只认「后文明确作废 + 指回约定」；不改状态、标候选
  if (status === 'open' && !isForget && !isDone) {
    for (const q of ctx.byId.values()) {
      if (Number(q.id) === Number(promise.id)) continue
      if (isNoiseCard(q) || isPromiseCard(q)) continue
      const qDayInfo = eventDayOf(q)
      if (!qDayInfo.day || !pDay || qDayInfo.day <= pDay) continue
      const gap = dayDiff(pDay, qDayInfo.day)
      if (!Number.isFinite(gap) || gap > 30) continue
      const qText = textOf(q)
      if (!ABANDON_CUE.test(qText)) continue
      if (!/(约定|答应|承诺|那条|那件事|原来|本来)/.test(qText)) continue
      const sh = sharedRareSignals(ctx.rare, promise.id, q.id)
      const qTerms = allTermsOf(q)
      const _qAct = residualBigrams(qText, _ents)
      let overlap = 0
      for (const t of _pAct) if (_qAct.has(t)) overlap++
      if (overlap < 1) continue
      const score = overlap * 2 + sh.length
      if (!best || score > best.score) best = { card: q, score, cue: (qText.match(ABANDON_CUE) || [])[0] || '', overlap, sh, gap, basis: qDayInfo.basis, candidate: true }
    }
  }
  return best
}

function genPromiseEdges(ctx, cfg) {
  const out = []
  const promises = ctx.alive.filter(isPromiseCard)
  for (const p of promises) {
    const status = String(p.promiseStatus || 'open')
    // 1) 显式 resolvedBy
    const rb = Number(p.resolvedBy) || 0
    if (rb && ctx.byId.has(rb)) {
      const q = ctx.byId.get(rb)
      const type = status === 'done' ? 'fulfills' : 'abandons'
      const pDay = eventDayOf(p), qDay = eventDayOf(q)
      out.push(mkEdge({
        a: p.id, b: q.id, from: p.id, to: q.id, type,
        conf: 0.95, w: 0.9, rule: 'promise-resolvedBy', orderBasis: pDay.reliable || qDay.reliable ? 'event' : 'id',
        why: '约定 #' + p.id + ' 标为 ' + (status || 'closed') + '，resolvedBy #' + q.id + (type === 'abandons' ? '（作罢）' : '（兑现）'),
        evidence: [
          { id: Number(p.id), quote: quoteOf(p.promiseWhat || p.title || p.text, 80), field: 'promise' },
          { id: Number(q.id), quote: quoteOf(q.title || q.text, 80), field: 'outcome' },
        ],
        createdAt: Number(p.resolvedAt || p.promiseClosedAt || Date.now()) || Date.now(),
      }))
      continue
    }
    // 2) 无 resolvedBy：按正文证据找兑现/作废；open 只作候选 abandons
    const hit = bestOutcomeFor(ctx, p, cfg)
    if (!hit) continue
    const type = status === 'done' ? 'fulfills' : 'abandons'
    const conf = status === 'done' ? (hit.quote ? 0.8 : 0.72) : (status === 'forget' ? 0.8 : 0.7)
    const ev = [
      { id: Number(p.id), quote: quoteOf(p.promiseWhat || p.title || p.text, 80), field: 'promise' },
      { id: Number(hit.card.id), quote: quoteOf(hit.quote || hit.card.title || hit.card.text, 90), field: 'outcome' },
    ]
    if (hit.cue) ev.push({ id: Number(hit.card.id), quote: quoteOf((sentencesOf(hit.card).find((s) => s.includes(hit.cue)) || hit.cue), 80), field: 'cue' })
    out.push(mkEdge({
      a: p.id, b: hit.card.id, from: p.id, to: hit.card.id, type,
      conf, w: type === 'fulfills' ? 0.82 : 0.8,
      rule: status === 'open' ? 'promise-open-abandon-candidate' : (status === 'done' ? 'promise-text-fulfill' : 'promise-text-abandon'),
      orderBasis: hit.basis === 'event' || hit.basis === 'text' ? 'event' : (hit.basis === 'born' ? 'write' : hit.basis || 'unknown'),
      why: '约定 #' + p.id + '（' + (status || 'open') + '）后文 #' + hit.card.id + ' 出现「' + (hit.cue || '') + '」，共享信号 ' + hit.sh.slice(0, 3).join('、')
        + (status === 'open' ? '；只是候选，不改约定状态' : ''),
      evidence: ev,
      candidate: status === 'open',
      createdAt: Number(hit.card.born || Date.now()) || Date.now(),
    }))
  }
  return out
}

/* ---------- 改口 / 冲突（字段 + 文本规则） ---------- */

function refIdsOf(p) {
  const t = textOf(p)
  const ids = []
  for (const m of t.matchAll(/#(\d{1,6})/g)) ids.push(Number(m[1]))
  return uniq(ids)
}

function referencedRefsOf(p) {
  const t = textOf(p)
  const hits = []
  // 「和 #1089 为准」「以本条和 #1089 为准」→ 这些是引为依据，不是被更正对象
  for (const m of t.matchAll(/(?:和|与)\s*#(\d{1,6})\s*(?:为准|为准。|的)/g)) hits.push({ id: Number(m[1]), kind: 'authority' })
  for (const m of t.matchAll(/#(\d{1,6})\s*(?:写反|记反|说错|作废|不对|是错的|仅作历史)/g)) hits.push({ id: Number(m[1]), kind: 'target' })
  for (const m of t.matchAll(/(?:更正|纠正|旧|替换)\s*#(\d{1,6})/g)) hits.push({ id: Number(m[1]), kind: 'target' })
  return hits
}

function correctionInfo(newCard, oldCard, pairCtx) {
  const nt = textOf(newCard)
  const title = String(newCard.title || '')
  const head = (title + ' ' + nt).slice(0, 160)
  const titleHard = /(改口|更正|纠正|记反|写反|旧口径|旧卡|以本条为准|接上一条|说错)/.test(title)
  const earlyHard = /(更正|改口|纠正|记反|写反|旧口径|旧卡|以本条为准|接上一条|说错)/.test(nt.slice(0, 80))
  const hard = CORRECTION_STRONG.test(head) || titleHard || earlyHard
  const explicitTargets = pairCtx.refs.filter((r) => r.id === Number(oldCard.id))
  const explicitTarget = explicitTargets.some((r) => r.kind === 'target')
  const authority = explicitTargets.some((r) => r.kind === 'authority')
  const conflictPair = pairCtx.conflict
  const factKeySame = !!(newCard.factKey && oldCard.factKey && String(newCard.factKey) === String(oldCard.factKey))
  const shared = pairCtx.shared || []
  const sharedEnts = shared.filter((t) => t.startsWith('e:'))
  const oldFirstEnt = (Array.isArray(oldCard.entities) ? oldCard.entities : []).map(String).find((x) => x && x.trim().length >= 2) || ''
  const eventShared = !!(oldFirstEnt && sharedEnts.includes('e:' + oldFirstEnt.toLowerCase()))
  // 引号桥：#976 正文引了「站在巨人的肩膀上创造」，旧卡 #778 标题里就是这句 → 可当强证据。
  // 也认「引号里的关键词组」：新卡引「pro 停、key 撤」，旧卡 #1121 写「停 pro、撤 key」——顺序不同但 pro+key 都在；
  // 旧卡 #1119 只有 pro 没有 key，不会误连（R-P1-09 补：把 #1121→#1186 的漏边补上，同时不把 #1119 拉进来）。
  const oldTextAll = textOf(oldCard)
  const oldTextLower = oldTextAll.toLowerCase()
  const newStrong = extractTokens(newCard).strong
  const quoteBridgeExact = [...newStrong].some((t) => t.startsWith('q:') && plainTok(t).length >= 4 && oldTextAll.includes(plainTok(t)))
    || [...(extractTokens(oldCard).strong || [])].some((t) => t.startsWith('q:') && plainTok(t).length >= 4 && textOf(newCard).includes(plainTok(t)))
  const quoteBridgeTokens = [...newStrong].some((t) => {
    if (!t.startsWith('q:')) return false
    const q = plainTok(t).toLowerCase()
    const parts = [...(q.match(/[a-z][a-z0-9_]{2,}/g) || []), ...(q.match(/[\u4e00-\u9fff]{2,}/g) || [])]
    return parts.length >= 2 && parts.every((p) => oldTextLower.includes(p))
  })
  const quoteBridge = quoteBridgeExact || quoteBridgeTokens
  if (authority && !explicitTarget) return null
  // 显式点名旧卡也要有一点内容桥（共享词或引号旧句）：防「更正 #X：其实说的是另一件事」硬连。
  if (explicitTarget && shared.length < 1 && !quoteBridge) return null
  // 四类可接受证据（从严，防乱连）：
  //  ① 显式点名旧卡（更正 #N / 旧 #N 写反了 / #N 作废）；
  //  ② conflictWith 已挂 + 新卡标题/开头写明「更正/改口/接上一条」；
  //  ③ 同 factKey + 标题/开头写明改口/新口径/作废；
  //  ④ 无以上字段：新卡标题必须带「改口/更正/纠正/记反/写反」且至少 2 个强共享信号（如 #778→#976）。
  let cueOk = false
  if (explicitTarget) cueOk = hard || /(写反|记反|说错|作废|不对)/.test(nt)
  else if (conflictPair) cueOk = titleHard || /(接上一条|更正|改口|纠正)/.test(nt.slice(0, 60))
  else if (factKeySame) cueOk = titleHard || /(改口|作废|定稿|新口径|改为|改成)/.test(title + ' ' + nt.slice(0, 80))
  else cueOk = /(改口|更正|纠正|记反|写反)/.test(title) && (quoteBridge || sharedEnts.length >= 2 || eventShared)
  if (!cueOk) return null
  if (conflictPair && !explicitTarget && shared.length < 2 && !(/接上一条/.test(nt) && titleHard)) return null
  if (factKeySame && !explicitTarget && shared.length < 2) return null
  if (!explicitTarget && !conflictPair && !factKeySame && shared.length < 2 && !quoteBridge) return null
  if (/(?:真名|本名).{0,10}告诉过我/.test(nt) && /(?:苏苏侠|对外署名)/.test(nt)) return null // 称呼更正=限定，不是旧新替代
  return { hard, explicitTarget, conflictPair, factKeySame, shared, quoteBridge }
}

function genSupersedeFieldEdges(ctx, cfg) {
  const out = []
  const seen = new Set()
  const push = (oldP, newP, rule, info) => {
    const k = pairKey(oldP.id, newP.id)
    if (seen.has(k)) return
    seen.add(k)
    const o = orderOf(oldP, newP)
    const kind = String(oldP.supersedeKind || '') || (/^(?:更正|改口)/.test(String(newP.title || '')) || /(更正|纠正|记反|写反)/.test(textOf(newP).slice(0, 120)) ? 'correct' : 'change')
    const orderBasis = o.basis === 'event' || o.basis === 'mixed' ? 'event' : (o.reliable ? o.basis : 'id')
    const conf = info.conf != null ? info.conf : 0.95
    out.push(mkEdge({
      a: oldP.id, b: newP.id, from: oldP.id, to: newP.id, type: 'supersedes',
      conf, w: 0.9, rule, kind, orderBasis,
      why: info.why || ('旧卡 #' + oldP.id + ' → 新卡 #' + newP.id + '：' + (oldP.supersedeWhy || newP.title || '旧→新')),
      evidence: [
        { id: Number(oldP.id), quote: quoteOf(oldP.title || oldP.text, 80), field: 'old' },
        { id: Number(newP.id), quote: quoteOf(info.quote || newP.title || newP.text, 90), field: 'new' },
      ],
      createdAt: Number(newP.born || Date.now()) || Date.now(),
    }))
  }
  for (const p of ctx.alive) {
    const sb = Number(p.supersededBy) || 0
    if (sb && ctx.byId.has(sb)) {
      const np = ctx.byId.get(sb)
      push(p, np, 'supersededBy', {
        conf: 0.95,
        why: '旧卡 #' + p.id + ' supersededBy #' + sb + (p.supersedeWhy ? '；' + quoteOf(p.supersedeWhy, 70) : ''),
      })
    }
    const sup = p.supersedes
    const ids = Array.isArray(sup) ? sup : (Number(sup) > 0 ? [Number(sup)] : [])
    for (const oid of ids) {
      const op = ctx.byId.get(Number(oid))
      if (!op || isNoiseCard(op)) continue
      push(op, p, 'supersedes-field', { conf: 0.95, why: '新卡 #' + p.id + ' 显式 supersedes #' + oid })
    }
  }
  return out
}

function genContradictEdges(ctx, cfg, pairIndex) {
  const out = []
  const seen = new Set()
  const push = (a, b, why, rule) => {
    const k = pairKey(a, b)
    if (seen.has(k)) return
    seen.add(k)
    const o = orderOf(ctx.byId.get(Number(a)), ctx.byId.get(Number(b)))
    out.push(mkEdge({
      a, b, from: a, to: b, type: 'contradicts',
      conf: 0.72, w: 0.6, rule: rule || 'conflict-field', orderBasis: o.reliable ? o.basis : 'unknown',
      why: why || '两说未定（不设旧新失效，交答法反问/并列）',
      evidence: [],
      createdAt: Date.now(),
    }))
  }
  // 卡上 conflictWith（双向）
  for (const p of ctx.alive) {
    const cw = Array.isArray(p.conflictWith) ? p.conflictWith : []
    for (const x of cw) {
      const oid = Number(x && x.id ? x.id : x)
      if (!oid || !ctx.byId.has(oid) || oid === Number(p.id)) continue
      const other = ctx.byId.get(oid)
      if (isNoiseCard(other)) continue
      push(Number(p.id), oid, String((x && x.why) || '') || '两边说法冲突，尚未定谁新', 'conflictWith')
    }
  }
  // 旧冲突边
  for (const e of ctx.existing || []) {
    if (typeFamily(e.type) !== 'contradicts') continue
    let ends = null
    try { ends = edgeEnds(e) } catch {}
    if (!ends || !ctx.byId.has(ends.a) || !ctx.byId.has(ends.b)) continue
    push(ends.a, ends.b, String(e.why || '') || '旧 conflict 边（两说未定）', 'conflict-edge')
  }
  return out
}

function inferSupersedePairs(ctx, cfg, pairIndex) {
  const out = []
  const seen = new Set()
  const tryPair = (aId, bId) => {
    const a = ctx.byId.get(Number(aId)), b = ctx.byId.get(Number(bId))
    if (!a || !b || a.id === b.id) return
    if (isNoiseCard(a) || isNoiseCard(b)) return
    if (isPromiseCard(a) || isPromiseCard(b)) return // 承诺走 fulfills/abandons
    const k = pairKey(a.id, b.id)
    if (seen.has(k)) return
    // 谁是旧/新：explicit reference 优先；否则 orderOf
    const refA = referencedRefsOf(a), refB = referencedRefsOf(b)
    let newP = null, oldP = null, dirWhy = ''
    if (refB.some((r) => r.id === Number(a.id))) { newP = b; oldP = a; dirWhy = 'ref' }
    else if (refA.some((r) => r.id === Number(b.id))) { newP = a; oldP = b; dirWhy = 'ref' }
    else {
      const o = orderOf(a, b)
      if (!o.before) return
      if (o.before === 'a') { oldP = a; newP = b } else { oldP = b; newP = a }
    }
    const o = orderOf(oldP, newP)
    const conflictPair = (Array.isArray(newP.conflictWith) && newP.conflictWith.some((x) => Number(x && x.id ? x.id : x) === Number(oldP.id)))
      || (Array.isArray(oldP.conflictWith) && oldP.conflictWith.some((x) => Number(x && x.id ? x.id : x) === Number(newP.id)))
    const shared = pairIndex.sharedOf ? pairIndex.sharedOf(oldP.id, newP.id) : sharedRareSignals(ctx.rare, oldP.id, newP.id)
    const titleCorr = /(改口|更正|纠正|记反|写反)/.test(String(newP.title || ''))
    if (!conflictPair && shared.length < 2 && dirWhy !== 'ref' && !(titleCorr && shared.length >= 1)) return
    const info = correctionInfo(newP, oldP, { refs: referencedRefsOf(newP), conflict: conflictPair, shared })
    if (!info) return
    // 「旧 #1069 写反了，以本条和 #1089 为准」：1089 只被引为依据，不当作被更正对象
    const auth = referencedRefsOf(newP).filter((r) => r.id === Number(oldP.id) && r.kind === 'authority')
    if (auth.length && dirWhy !== 'ref') return
    // 方向：ref / conflictWith 可支持 sequence；否则必须 event/learned/born 可靠
    const orderBasis = dirWhy === 'ref' ? 'reference' : (o.reliable && o.basis !== 'id' ? (o.basis === 'born' ? 'write' : o.basis) : ((info.conflictPair && info.hard) || (titleCorr && info.quoteBridge) ? 'sequence' : 'id'))
    if (orderBasis === 'id' && !info.explicitTarget) return
    const conf = info.explicitTarget ? 0.9 : (info.conflictPair && info.hard ? 0.84 : 0.8)
    seen.add(k)
    const kind = /(改口|旧口径|旧卡|作废)/.test(textOf(newP).slice(0, 160)) && !/(更正|纠正|记反|写反)/.test(textOf(newP).slice(0, 160)) ? 'change' : 'correct'
    const qNew = sentencesOf(newP).find((s) => CORRECTION_STRONG.test(s)) || newP.title || newP.text
    out.push(mkEdge({
      a: oldP.id, b: newP.id, from: oldP.id, to: newP.id, type: 'supersedes',
      conf, w: 0.88, rule: 'correction-text', kind, orderBasis,
      why: '新卡 #' + newP.id + ' 出现更正/改口线索，与旧卡 #' + oldP.id + ' 共享 ' + (shared.slice(0, 3).join('、') || '显式引用')
        + (info.conflictPair ? '；conflictWith 已挂' : ''),
      evidence: [
        { id: Number(oldP.id), quote: quoteOf(oldP.title || oldP.text, 80), field: 'old' },
        { id: Number(newP.id), quote: quoteOf(qNew, 100), field: 'cue' },
      ],
      createdAt: Number(newP.born || Date.now()) || Date.now(),
    }))
  }
  // 1) 显式引用 / conflictWith / factKey 组
  for (const p of ctx.alive) {
    for (const r of referencedRefsOf(p)) {
      if (r.kind !== 'target') continue
      if (ctx.byId.has(r.id)) tryPair(r.id, p.id)
    }
    for (const x of (Array.isArray(p.conflictWith) ? p.conflictWith : [])) {
      const oid = Number(x && x.id ? x.id : x)
      if (ctx.byId.has(oid)) tryPair(p.id, oid)
    }
  }
  const byFact = new Map()
  for (const p of ctx.alive) {
    if (!p.factKey) continue
    const fk = String(p.factKey)
    if (!byFact.has(fk)) byFact.set(fk, [])
    byFact.get(fk).push(p)
  }
  for (const arr of byFact.values()) {
    if (arr.length < 2) continue
    for (let i = 0; i < arr.length; i++) for (let j = i + 1; j < arr.length; j++) tryPair(arr[i].id, arr[j].id)
  }
  // 2) 稀有词共享 ≥2 的候选对（限制量）
  const keys = [...pairIndex.keys()]
  for (const k of keys) {
    const [x, y] = k.split(':').map(Number)
    const shared = sharedRareSignals(ctx.rare, x, y)
    if (shared.length >= 2) tryPair(x, y)
  }
  return out
}

/* ---------- 因果 / 下一阶段 ---------- */

function peerPairs(ctx, cfg) {
  // 由稀有词倒排生成候选对；限制规模，宁少勿多
  const pairs = new Map()
  const post = ctx.rare.posting
  for (const [tok, ids] of post) {
    if (ids.length < 2) continue
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const a = ids[i], b = ids[j]
        if (a === b) continue
        const k = pairKey(a, b)
        if (!pairs.has(k)) pairs.set(k, [])
        pairs.get(k).push(tok)
        if (pairs.size >= cfg.maxPairCandidates) break
      }
      if (pairs.size >= cfg.maxPairCandidates) break
    }
    if (pairs.size >= cfg.maxPairCandidates) break
  }
  return pairs
}

function eventKeyOf(p, cfg) {
  if (p && p.eventKey) return String(p.eventKey).trim().toLowerCase()
  if (p && p.factKey) return 'fk:' + String(p.factKey).trim().toLowerCase()
  return ''
}

function genCauseAndNext(ctx, cfg, pairs, pairIndex, blockedPairs) {
  const causes = []
  const nexts = []
  const byTargetNext = new Map() // target id -> candidate count
  const bySourceNext = new Map() // source id -> candidate count
  // 按目标挑最近前驱：先收集合格候选，再排序裁
  const nextCand = []
  const causeCand = []
  for (const [k, toks] of pairs) {
    if (blockedPairs.has(k)) continue
    const [aId, bId] = k.split(':').map(Number)
    const a = ctx.byId.get(aId), b = ctx.byId.get(bId)
    if (!a || !b || isNoiseCard(a) || isNoiseCard(b)) continue
    if (isPromiseCard(a) || isPromiseCard(b) || isTabooCard(a) || isTabooCard(b)) continue
    const shared = sharedRareSignals(ctx.rare, aId, bId)
    if (!shared.length) continue
    const sharedStrong = sharedStrongSignals(ctx.rare, aId, bId)
    const hardStrong = sharedStrong.filter(isHardSignal)
    const da = eventDayOf(a), db = eventDayOf(b)
    if (!da.day || !db.day || da.day === db.day) continue
    const aFirst = da.day < db.day
    const older = aFirst ? a : b, newer = aFirst ? b : a
    const olderDay = aFirst ? da : db, newerDay = aFirst ? db : da
    const gap = Math.abs(dayDiff(olderDay.day, newerDay.day))
    if (!Number.isFinite(gap) || gap <= 0) continue
    const nearDup = isNearDuplicate(older, newer, cfg)
    const evKeyA = eventKeyOf(a, cfg), evKeyB = eventKeyOf(b, cfg)
    const sameEventKey = !!(evKeyA && evKeyA === evKeyB)
    const bothEventDate = (da.basis === 'event' || da.basis === 'text') && (db.basis === 'event' || db.basis === 'text')
    const orderBasis = bothEventDate ? 'event' : (olderDay.reliable && newerDay.reliable ? 'mixed' : 'write')
    const orderConf = orderBasis === 'event' ? 0 : orderBasis === 'mixed' ? -0.03 : -0.07

    // ---- causes: 因→果；后卡（果）句中有因果句式且同句命中共享强信号 ----
    // 额外闸：必须能看出「这句是在说前一张那件事」，而不是卡内自述的另一个原因：
    //   · 强连接词（因为/由于/导致/之所以…）可以带标题/引号里的共享短语；
    //   · 弱连接词（所以/因此/于是/从此…）必须出现指代（那次/上次/之前/当时/原来…）。
    if (!nearDup && gap <= cfg.causeMaxGapDays) {
      // 因果要两个强信号、且至少一个是实体/引号/编号（或同事件键）：
      // 真海影子实测只共享一个泛词（bge/看得见/写入）或纯标题 bigram 时误连很多。
      if ((sharedStrong.length >= 2 && hardStrong.length >= 1) || sameEventKey) {
      let hitSentence = ''
      let hitStrong = []
      // 因事件名必须真的出现在果卡的因果句里（防止只共享「配色/手绘版」这种对象词就跨卡连因果）。
      const olderFirstEnt = (Array.isArray(older.entities) ? older.entities : []).map(String).find((x) => x && x.trim().length >= 2) || ''
      const olderFirstKey = olderFirstEnt ? 'e:' + olderFirstEnt.toLowerCase() : ''
      const olderTitleExtra = titleExtraTokens(older, olderFirstEnt)
      const newerTitleExtra = titleExtraTokens(newer, olderFirstEnt)
      const sharedTitleExtra = [...olderTitleExtra].filter((t) => newerTitleExtra.has(t))
      for (const s of sentencesOf(newer)) {
        if (!CAUSE_CUE.test(s)) continue
        const matchedStrong = sharedStrong.filter((t) => s.includes(plainTok(t)))
        const matchedAny = shared.filter((t) => s.includes(plainTok(t)))
        if (!matchedAny.length) continue
        const matchedEnts = matchedStrong.filter((t) => t.startsWith('e:'))
        if (olderFirstKey && !matchedEnts.includes(olderFirstKey)) continue
        // 因果句里至少要出现「事件实体 + 对象实体」两个共享实体（或同事件键+共享引号），
        // 否则同事件名的另一条线（兑现卡/下一阶段卡）会被误当成原因。
        if (matchedEnts.length < 2 && !sameEventKey) {
          const quoteOk = matchedStrong.some((t) => t.startsWith('q:') && plainTok(t).length >= 4)
          // 事件名之外的标题词（对象/动作）也在因果句里出现，才算跨卡因果；
          // 否则同事件名的另一条线（兑现卡/下一阶段卡）会被误当原因。
          const extraOk = sharedTitleExtra.some((t) => s.includes(plainTok(t)))
          if (!quoteOk && !extraOk) continue
        }
        const deictic = /(上次|那次|之前|上一条|那条|那件事|原来|前面|刚才|当时|那天)/.test(s)
        // 必须能看出「这句在回指前一张那件事」：有指代词，或句里引了双方共享的引号旧句。
        // 真海实测：卡内自述的「因为自己手慢 / 所以这次先按旧表」只共享了主题词，不能算跨卡因果。
        const quoteBridgeSentence = matchedStrong.some((t) => t.startsWith('q:') && plainTok(t).length >= 4)
        if (!deictic && !quoteBridgeSentence) continue
        hitSentence = s
        hitStrong = matchedStrong
        break
      }
      if (hitSentence) {
        const plainSh = shared.map(plainTok)
        const causeQuote = sentencesOf(older).find((s) => plainSh.some((t) => s.includes(t))) || older.title || older.text
        const conf = Math.max(0.6, Math.min(0.92, 0.8 + orderConf + (hitStrong.length >= 1 ? 0.05 : 0) + (sameEventKey ? 0.04 : 0)))
        causeCand.push({
          older, newer, conf, orderBasis, shared, sameEventKey,
          edge: mkEdge({
            a: older.id, b: newer.id, from: older.id, to: newer.id, type: 'causes',
            conf, w: conf, rule: 'cause-sentence', orderBasis,
            why: '后卡 #' + newer.id + ' 句中出现因果句式且命中共享强信号「' + (hitStrong.length ? hitStrong : shared).slice(0, 3).join('、') + '」' + (sameEventKey ? '；同事件键' : '') + '；只当可能原因，不当定论',
            evidence: [
              { id: Number(older.id), quote: quoteOf(causeQuote, 90), field: 'cause' },
              { id: Number(newer.id), quote: quoteOf(hitSentence, 110), field: 'effect-cue' },
            ],
            eventKey: sameEventKey ? evKeyA : null,
            createdAt: Number(newer.born || Date.now()) || Date.now(),
          }),
        })
        continue // 同对不再长 next
      }
      }
    }

    // ---- next: 同事件/同轨相邻阶段；晚卡有阶段/变化信号；同对已有 causes 不再 next ----
    if (nearDup || gap > cfg.nextMaxGapDays) continue
    const newerText = textOf(newer)
    if (!STAGE_CUE.test(newerText)) continue
    // 同事件键：共享≥1 即可；否则要 ≥2 个共享实体（事件名+对象，或两个对象），且不跨太长。
    // 只共享事件名本身不算：真海/评测里同一事件名会被多条线复用（内测/路演/压测），会把别的线偷成下一阶段。
    const sharedEntCount = sharedStrong.filter((t) => t.startsWith('e:')).length
    // 不同事件专名只共享对象/版本（「主视觉+手绘版」）时也不连：必须看到旧卡的「事件专名」出现在新卡里
    //（或同事实键/事件键）。否则「银杏海报主视觉」会把「霜叶活动主视觉」偷成下一阶段（100 对集 P075 假阳）。
    const oldFirstEv = (Array.isArray(older.entities) ? older.entities : []).map(String).find((x) => x && x.trim().length >= 2) || ''
    const eventBridge = !oldFirstEv || sharedStrong.includes('e:' + oldFirstEv.toLowerCase()) || textOf(newer).toLowerCase().includes(oldFirstEv.toLowerCase())
    if (!sameEventKey && (sharedEntCount < 2 || gap > cfg.nextGeneralMaxGapDays || !eventBridge)) continue
    const conf = Math.max(0.6, Math.min(0.92, 0.78 + orderConf + (shared.length >= 3 ? 0.05 : 0) + (sameEventKey ? 0.06 : 0)))
    const newCueSentence = sentencesOf(newer).find((s) => STAGE_CUE.test(s)) || newer.title || newer.text
    const plainSh = shared.map(plainTok)
    const oldQuote = sentencesOf(older).find((s) => plainSh.some((t) => s.includes(t))) || older.title || older.text
    nextCand.push({
      older, newer, gap, conf, orderBasis, shared, sharedStrong, sameEventKey,
      edge: mkEdge({
        a: older.id, b: newer.id, from: older.id, to: newer.id, type: 'next',
        conf, w: Math.max(0.45, Math.min(0.9, conf - 0.08)), rule: 'next-stage', orderBasis,
        why: '同' + (sameEventKey ? '事件键 ' + evKeyA : '轨（共享 ' + sharedStrong.slice(0, 2).join('、') + '）') + '，晚卡有阶段/变化信号，日期相邻 ' + gap + ' 天',
        evidence: [
          { id: Number(older.id), quote: quoteOf(oldQuote, 90), field: 'prev' },
          { id: Number(newer.id), quote: quoteOf(newCueSentence, 100), field: 'stage-cue' },
        ],
        eventKey: sameEventKey ? evKeyA : null,
        createdAt: Number(newer.born || Date.now()) || Date.now(),
      }),
    })
  }
  // causes：每个果最多 maxCausesPerEffect 条（按 conf 高优先），总量有界
  causeCand.sort((x, y) => y.conf - x.conf || y.shared.length - x.shared.length || (dayDiff(eventDayOf(x.older).day, eventDayOf(x.newer).day) || 0) - (dayDiff(eventDayOf(y.older).day, eventDayOf(y.newer).day) || 0))
  const causePerEffect = new Map()
  for (const c of causeCand) {
    if (causes.length >= cfg.maxCauses) break
    const k = Number(c.newer.id)
    if ((causePerEffect.get(k) || 0) >= cfg.maxCausesPerEffect) continue
    if (causes.some((e) => pairKey(e.a, e.b) === pairKey(c.edge.a, c.edge.b))) continue
    causePerEffect.set(k, (causePerEffect.get(k) || 0) + 1)
    causes.push(c.edge)
    blockedPairs.add(pairKey(c.edge.a, c.edge.b))
  }
  // next：同 eventKey 组只连相邻；非 eventKey 每个目标只连最近一个前驱
  nextCand.sort((x, y) => x.gap - y.gap || y.conf - x.conf)
  const seenNextTarget = new Set()
  const byEventGroup = new Map()
  for (const c of nextCand) {
    if (nexts.length >= cfg.maxNext) break
    const k = pairKey(c.edge.a, c.edge.b)
    if (blockedPairs.has(k)) continue
    if (causes.some((e) => pairKey(e.a, e.b) === k)) continue
    const tgt = Number(c.newer.id)
    const src = Number(c.older.id)
    if (c.sameEventKey) {
      const g = c.edge.eventKey || ''
      if (!byEventGroup.has(g)) byEventGroup.set(g, [])
      const arr = byEventGroup.get(g)
      // 同轨只留和最近前驱相邻的
      if (arr.some((e) => pairKey(e.a, e.b) === k)) continue
      if ((bySourceNext.get(src) || 0) >= cfg.maxNextPerSource) continue
      arr.push(c.edge)
      nexts.push(c.edge)
      bySourceNext.set(src, (bySourceNext.get(src) || 0) + 1)
      blockedPairs.add(k)
    } else {
      if (seenNextTarget.has(tgt)) continue
      if ((byTargetNext.get(tgt) || 0) >= cfg.maxNextPerTarget) continue
      if ((bySourceNext.get(src) || 0) >= cfg.maxNextPerSource) continue
      seenNextTarget.add(tgt)
      byTargetNext.set(tgt, 1)
      bySourceNext.set(src, (bySourceNext.get(src) || 0) + 1)
      nexts.push(c.edge)
      blockedPairs.add(k)
    }
  }
  return { causes, nexts }
}

function genSupersedeTextEdges(ctx, cfg, pairs) {
  const out = []
  // pairIndex: Map pairKey -> shared tokens（用于 supersedes 推断）
  const pairIndex = new Map()
  for (const [k] of pairs) pairIndex.set(k, [])
  const raw = inferSupersedePairs(ctx, cfg, pairIndex)
  // 每张旧卡最多 maxSupersedesPerOld
  const perOld = new Map()
  for (const e of raw) {
    if (out.length >= cfg.maxSupersedes) break
    const oldId = Number(e.a)
    if ((perOld.get(oldId) || 0) >= cfg.maxSupersedesPerOld) continue
    perOld.set(oldId, (perOld.get(oldId) || 0) + 1)
    out.push(e)
  }
  return out
}

function genAllCandidates({ points, edges, cfg, focusId, now }) {
  const cfg2 = { ...SEMANTIC_DEFAULTS, ...cfg }
  const alive = (points || []).filter((p) => p && !isNoiseCard(p))
  const byId = new Map(alive.map((p) => [Number(p.id), p]))
  const rare = buildRareIndex(alive, cfg2)
  const ctx = { alive, byId, rare, existing: Array.isArray(edges) ? edges : [], cfg: cfg2 }
  const existingByPair = existingPairs(edges)

  const candidates = []
  const pushRaw = (arr) => { for (const e of arr) if (e) candidates.push(e) }

  // 1) 字段/证据型：承诺、supersededBy/supersedes
  const fieldPromise = genPromiseEdges(ctx, cfg2)
  const fieldSupersede = genSupersedeFieldEdges(ctx, cfg2)
  pushRaw(fieldPromise)
  pushRaw(fieldSupersede)

  // 2) 候选对
  let pairs = peerPairs(ctx, cfg2)
  const blockedPairs = new Set()
  for (const e of fieldPromise) blockedPairs.add(pairKey(e.from, e.to))
  for (const e of fieldSupersede) blockedPairs.add(pairKey(e.from, e.to))
  // 文本推断改口/冲突（基于同批候选对 + 字段）
  const textSupersede = genSupersedeTextEdges(ctx, cfg2, pairs)
  for (const e of textSupersede) {
    if (!candidates.some((x) => pairKey(x.from, x.to) === pairKey(e.from, e.to) && typeFamily(x.type) === 'supersedes')) {
      candidates.push(e)
    }
    blockedPairs.add(pairKey(e.from, e.to))
  }
  // conflictWith / conflict 边 → contradicts（若同对已被改口/承诺占用则跳过）
  for (const e of genContradictEdges(ctx, cfg2)) {
    const k = pairKey(e.a, e.b)
    const busy = candidates.some((x) => pairKey(x.from, x.to) === k || pairKey(x.a, x.b) === k)
    if (busy) continue
    candidates.push(e)
    blockedPairs.add(k)
  }
  // 3) causes / next（每对只取一种：先因后果；否则相邻阶段）
  const { causes, nexts } = genCauseAndNext(ctx, cfg2, pairs, null, blockedPairs)
  for (const e of causes) candidates.push(e)
  for (const e of nexts) candidates.push(e)

  // 4) 过滤：focusId 只保留涉及焦点卡的候选（写入时省算力）
  let out = candidates
  if (focusId != null && Number(focusId) > 0) {
    const fid = Number(focusId)
    out = out.filter((e) => Number(e.from) === fid || Number(e.to) === fid || Number(e.a) === fid || Number(e.b) === fid)
  }
  // 5) 去重 (pair,type)；标记是否已存在等价边；裁剪总量（按类型上限）
  const caps = { causes: cfg2.maxCauses, next: cfg2.maxNext, fulfills: cfg2.maxFulfills, abandons: cfg2.maxAbandons, supersedes: cfg2.maxSupersedes, contradicts: cfg2.maxContradicts }
  const byType = {}
  const final = []
  const seen = new Set()
  const sorted = out.slice().sort((x, y) => (Number(y.conf) || 0) - (Number(x.conf) || 0) || (Number(y.w) || 0) - (Number(x.w) || 0))
  for (const e of sorted) {
    const k = typeFamily(e.type) + '|' + pairKey(e.from != null ? e.from : e.a, e.to != null ? e.to : e.b)
    if (seen.has(k)) continue
    seen.add(k)
    byType[e.type] = byType[e.type] || 0
    if (byType[e.type] >= (caps[e.type] || 50)) continue
    byType[e.type]++
    const dup = hasExisting(existingByPair, e)
    final.push({ ...e, existingEquivalent: dup, createdAt: Number(e.createdAt) || now })
  }
  final.sort((x, y) => SEMANTIC_TYPES.indexOf(x.type) - SEMANTIC_TYPES.indexOf(y.type) || (Number(y.conf) || 0) - (Number(x.conf) || 0) || (Number(x.from) || 0) - (Number(y.from) || 0))
  return { final, ctx, stats: { nodes: alive.length, pairs: pairs.size, rareMax: rare.rareMax, entityMax: rare.entMax } }
}

/**
 * 规则生成五类语义边候选（+contradicts）。只读、纯函数、无写入。
 * @param {object} a { points, edges, cfg, focusId, now }
 * @returns {{candidates:Array, byType:object, newByType:object, existingByType:object, stats:object, config:object, generatedAt:number}}
 */
export function generateSemanticEdges(a = {}) {
  const cfg = { ...SEMANTIC_DEFAULTS, ...(a.cfg || {}) }
  const t0 = Date.now()
  const r = genAllCandidates({ points: a.points || [], edges: a.edges || [], cfg, focusId: a.focusId, now: Number(a.now) || Date.now() })
  const cands = r.final
  const byType = {}
  const newByType = {}
  const existingByType = {}
  for (const e of cands) {
    byType[e.type] = (byType[e.type] || 0) + 1
    if (e.existingEquivalent) existingByType[e.type] = (existingByType[e.type] || 0) + 1
    else newByType[e.type] = (newByType[e.type] || 0) + 1
  }
  return {
    candidates: cands,
    byType,
    newByType,
    existingByType,
    stats: { ...r.stats, generated: cands.length, newCount: cands.filter((e) => !e.existingEquivalent).length },
    config: cfg,
    generatedAt: Number(a.now) || Date.now(),
    ms: Date.now() - t0,
  }
}

/**
 * 把候选写进 data.edges（调用方负责锁/落盘）。只加不删；已存在等价边跳过。
 * @returns {{added:number, skipped:number, addedIds:string[], byType:object}}
 */
export function applySemanticEdges(data, candidates, opts = {}) {
  if (!data || !Array.isArray(data.edges)) return { added: 0, skipped: (candidates || []).length, addedIds: [], byType: {} }
  const existingByPair = existingPairs(data.edges)
  const added = [], skipped = []
  const byType = {}
  for (const e of candidates || []) {
    if (!e || !SEMANTIC_TYPES.includes(e.type)) continue
    if (hasExisting(existingByPair, e)) { skipped.push(e); continue }
    // 写进 edges 时保留方向：a/b 与 from/to 一致；旧读取都用 edgeEnds，方向由 from/to/type 语义决定
    const edge = {
      a: Number(e.from != null ? e.from : e.a),
      b: Number(e.to != null ? e.to : e.b),
      from: Number(e.from != null ? e.from : e.a),
      to: Number(e.to != null ? e.to : e.b),
      type: e.type,
      dir: e.dir || (e.type === 'contradicts' ? 'undirected' : 'a->b'),
      w: e.w, conf: e.conf, source: 'rule', rule: e.rule, why: e.why,
      orderBasis: e.orderBasis, eventKey: e.eventKey || null, kind: e.kind || null,
      evidence: e.evidence || [], origin: opts.origin || 'semantic-rule',
      at: Number(e.createdAt) || Date.now(),
    }
    if (data.edges.some((x) => {
      const en = edgeEnds(x); if (!en) return false
      return typeFamily(x.type) === typeFamily(edge.type)
        && pairKey(en.a, en.b) === pairKey(edge.a, edge.b)
        && (typeFamily(edge.type) === 'causes' || typeFamily(edge.type) === 'next'
          ? (Number(x.from != null ? x.from : en.a) === edge.from && Number(x.to != null ? x.to : en.b) === edge.to)
          : true)
    })) { skipped.push(e); continue }
    data.edges.push(edge)
    added.push(edge)
    byType[edge.type] = (byType[edge.type] || 0) + 1
  }
  return { added: added.length, skipped: skipped.length, addedIds: added.map((e) => e.type + ':' + e.from + '→' + e.to), byType }
}

/* ------------------------------ 沿链路由 ------------------------------ */

const INTENT_PATTERNS = {
  promise: /(答应|承诺|约定|说好|保证|兑现|做到了吗|还欠|还没兑现|未兑现|忘没忘|办了吗|完成了吗|履约|还挂着|什么时候兑现|有没有兑现)/,
  why: /(为什么|为啥|怎么会|咋会|什么原因|什么缘故|原因是什么|多亏|要不是|导致|是因为|因为什么|何故)/,
  // 收“排期现在定在几月”这类带主题的现状问句；纯时间/日期问句由 PURE_TIME_Q 在入口挡掉。
  stance: /(还喜欢|还爱|还觉得|现在还|态度|变了吗|改了没|还打算|还想|还在.{0,8}吗|现在还.{0,8}吗|现在.{0,6}(?:拍什么|录|做|怎么看|怎么想|还|是什么|是啥|什么|怎么|多少|哪|谁|几月|几号|几点|口径|标准|版本|价格|方案|条件|规定)|(?:口径|标准|规定|价格|版本|方案|条件).{0,8}(?:现在|最新|最终|后来|改了)|还坚持|还是.{0,8}吗|有没有变|变没变|以前不是|不是说要|不是要|现在还是|现在改|改主意|改口|还认|还算|还当)/,
  later: /(后来|最后|结果|之后|接着|现在呢|怎么样了|咋样了|后面|下一步|然后呢|进展|最终|落定|定稿|后续|如今|目前)/,
}

// 纯时间/日期问句（“现在几点/今天几号/现在几月”）不是链意图；带主题的“排期现在定在几月”仍是 stance。
const PURE_TIME_Q = /^(?:请问)?(?:现在|此刻|今天|明天|昨天|这会儿)?\s*(?:是)?\s*(?:几点|几号|几月|几月几号|星期几|周几|什么时间|啥时候|什么时候|多少号)[了呀啊吗？?]*$/

/** 问句意图分类：返回主意图（promise > why > stance > later）与全部命中。 */
export function classifyChainIntent(query) {
  const q = String(query || '').trim()
  if (!q) return { intent: '', all: [], cue: '' }
  if (PURE_TIME_Q.test(q)) return { intent: '', all: [], cue: '' }
  const hits = []
  for (const it of ['promise', 'why', 'stance', 'later']) {
    const m = q.match(INTENT_PATTERNS[it])
    if (m) hits.push({ intent: it, cue: String(m[1] || m[0] || '') })
  }
  return { intent: hits.length ? hits[0].intent : '', all: hits.map((h) => h.intent), cue: hits.length ? hits[0].cue : '', hits }
}

const INTENT_PRIOR = {
  why: { causes: 1.0, abandons: 0.55, fulfills: 0.45, next: 0.38, supersedes: 0.42, contradicts: 0.2 },
  later: { next: 1.0, fulfills: 0.95, abandons: 0.95, supersedes: 0.9, causes: 0.35 },
  promise: { fulfills: 1.0, abandons: 1.0, supersedes: 0.3, next: 0.25, causes: 0.2 },
  stance: { supersedes: 1.0, contradicts: 0.75, abandons: 0.4, fulfills: 0.35, next: 0.3, causes: 0.2 },
}

const TYPE_LABEL = { causes: '原因', next: '前→后', fulfills: '兑现', abandons: '作废', supersedes: '旧→新', contradicts: '两说' }

function relationLabel(type) {
  switch (type) {
    case 'causes': return '因→果'
    case 'next': return '前→后'
    case 'fulfills': return '承诺→兑现'
    case 'abandons': return '承诺→作废'
    case 'supersedes': return '旧→新'
    case 'contradicts': return '两说'
    default: return type
  }
}

function normalizedSemanticEdges(edges, byId) {
  const out = []
  let i = 0
  for (const e of Array.isArray(edges) ? edges : []) {
    const fam = typeFamily(e && (e.type || e.kind))
    if (!SEMANTIC_TYPES.includes(fam)) continue
    const en = edgeEnds(e)
    if (!en) continue
    let from = e.from != null ? Number(e.from) : null
    let to = e.to != null ? Number(e.to) : null
    if (fam === 'supersedes') {
      // 语义：旧→新；字段/旧边都以 from=旧, to=新 为约定；缺失时按 a/b
      if (from == null || to == null) { from = en.a; to = en.b }
    } else if (fam === 'fulfills' || fam === 'abandons') {
      const aP = byId.get(en.a), bP = byId.get(en.b)
      // 语义：承诺→结果；优先依据 promise 卡判断，兼容旧 abandons 把结果放 a
      if (isPromiseCard(aP) && !isPromiseCard(bP)) { from = en.a; to = en.b }
      else if (isPromiseCard(bP) && !isPromiseCard(aP)) { from = en.b; to = en.a }
      else if (from == null || to == null) { from = en.a; to = en.b }
    } else if (fam === 'contradicts') {
      from = e.from != null ? Number(e.from) : en.a
      to = e.to != null ? Number(e.to) : en.b
    } else {
      // causes / next：新边 from/to 明确；缺失按 a/b
      if (from == null || to == null) { from = en.a; to = en.b }
    }
    if (!byId.has(from) || !byId.has(to) || from === to) continue
    out.push({
      id: 'e' + (++i), type: fam, from, to, a: en.a, b: en.b, w: Number(e.w ?? e.conf ?? 0.6) || 0.6,
      conf: Number(e.conf ?? e.w ?? 0.6) || 0.6, why: String(e.why || ''), orderBasis: String(e.orderBasis || 'unknown'),
      evidence: Array.isArray(e.evidence) ? e.evidence : [], origin: String(e.origin || ''), at: Number(e.at || 0) || 0,
    })
  }
  return out
}

function dayLabel(p) {
  const d = eventDayOf(p)
  if (d.day && (d.basis === 'event' || d.basis === 'text')) return '事在 ' + d.day.slice(5)
  if (d.day && d.basis === 'born') return '事在 ' + d.day.slice(5)
  if (d.day && d.basis === 'learned') return '记于 ' + d.day.slice(5)
  if (isPromiseCard(p) && Number(p.promiseMadeAt) > 0) return '承诺日 ' + (dayOfMs(p.promiseMadeAt) || '').slice(5)
  return '时间不明'
}

function qTermsFor(query) {
  const out = new Set()
  for (const seg of String(query || '').match(/[\u4e00-\u9fff]{2,}/g) || []) {
    for (let i = 0; i + 2 <= seg.length; i++) {
      const g = seg.slice(i, i + 2)
      if (CJK_STOP_CH.has(g[0]) || CJK_STOP_CH.has(g[1]) || BIGRAM_STOP.has(g)) continue
      out.add(g)
    }
  }
  for (const w of String(query || '').toLowerCase().match(/[a-z][a-z0-9_]{2,}/g) || []) if (!EN_STOP.has(w)) out.add(w)
  return out
}

/**
 * 锚点主题命中（O1 护栏）：问句内容词命中锚卡「标题/实体」即算有主题；
 * 标题/实体没命中时，正文至少命中 2 个内容二元组才算——防「为什么下雨」被
 * #155 正文里的“下雨”、#1182 正文里的“会不会下降”（会下）这种单偶然词抬成锚。
 */
function anchorTopicHit(query, p) {
  if (!p) return false
  const terms = qTermsFor(query)
  if (!terms.size) return false
  const head = (String(p.title || '') + ' ' + (Array.isArray(p.entities) ? p.entities.join(' ') : '')).toLowerCase()
  for (const t of terms) if (head.includes(t)) return true
  const body = textOf(p).toLowerCase()
  let n = 0
  for (const t of terms) if (body.includes(t)) n++
  return n >= 2
}

function queryOverlapScore(query, p) {
  const q = String(query || '').toLowerCase()
  const t = textOf(p).toLowerCase()
  let hit = 0
  for (const x of qTermsFor(query)) if (t.includes(x)) hit++
  // 短语重合：3–6 字连续片段，比「条线/现在」这类泛二元组更能认准主体。
  // 例：Q066「在测这条线」→ #141/#142 含「测这条线」；#212 只有「那条线」，不再被当锚。
  // 常见疑问/指代模板开头的不计，避免「为什么/后来/现在」把无关卡抬上来。
  const PHRASE_STOP = /^(?:为什么|什么后|后来|现在|以前|不是|是不是|怎么|什么|这个|那个|时候|那次|这次|这条|那条|我们|咱们|他们|我的|你的|他的|他说|你说|她|我|你|他)/
  let phScore = 0
  const seen = new Set()
  for (const seg of q.match(/[\u4e00-\u9fff]{3,}/g) || []) {
    for (let n = 3; n <= 6; n++) {
      for (let i = 0; i + n <= seg.length; i++) {
        const ph = seg.slice(i, i + n)
        if (seen.has(ph)) continue
        if (PHRASE_STOP.test(ph)) continue
        seen.add(ph)
        if (t.includes(ph)) phScore += n >= 4 ? 2 : 1
      }
    }
  }
  return hit + Math.min(12, phScore)
}

/** 取和问句最相关的锚：只留与最高重合度相差不太远的（防同主题但无关的卡挤进链栏）。 */
function trimByOverlap(list, ratio = 0.6, max = 2) {
  const arr = (list || []).filter((x) => x && x.ov > 0)
  if (!arr.length) return []
  const top = Math.max(...arr.map((x) => x.ov))
  const keep = arr.filter((x) => x.ov >= Math.max(1, top * ratio))
  return (keep.length ? keep : arr.slice(0, 1)).slice(0, max)
}

function pickAnchors(intent, query, baseIds, byId, allAlive, opts = {}) {
  const base = (baseIds || []).map(Number).filter((id) => byId.has(id))
  const seeds = []
  const add = (id, why) => { if (id && byId.has(id) && !seeds.some((x) => x.id === id)) seeds.push({ id, why }) }
  const baseRanked = base.map((id, i) => ({ id, i, p: byId.get(id), ov: queryOverlapScore(query, byId.get(id)) }))

  if (intent === 'promise') {
    // 承诺题：锚先取 base 里最相关的卡——它可能是结果卡（兑现/作废卡），
    // 由 walker 走 fulfilled/abandoned 入边把承诺卡带出来；也可能是约定卡本身（open 承诺）。
    // 这样「结果卡在 top5、承诺卡不在 top5」时，链栏才能把承诺内容补出来。
    const ranked = trimByOverlap(baseRanked.slice().sort((a, b) => (b.ov - a.ov) || (a.i - b.i)))
    for (const x of (ranked.length ? ranked.slice(0, 2) : baseRanked.slice(0, 2))) add(x.id, 'base')
    // base 里完全没有相关卡时，再按主题扫约定卡（含 open 的「还挂着」）
    if (!seeds.length) {
      const cands = allAlive.filter(isPromiseCard).map((p) => ({ p, ov: queryOverlapScore(query, p), open: String(p.promiseStatus || 'open') === 'open' }))
        .sort((a, b) => (b.ov - a.ov) || (Number(b.open) - Number(a.open)) || (Number(b.p.born) - Number(a.p.born)))
      const withOv = cands.filter((x) => x.ov > 0)
      if (withOv.length) for (const x of withOv.slice(0, 2)) add(Number(x.p.id), 'promise-scan')
      else {
        const top = cands.find((x) => x.open) || cands[0]
        if (top) add(Number(top.p.id), 'promise-scan')
      }
    }
    return seeds.slice(0, 2)
  }
  if (intent === 'stance') {
    // 优先事实键/版本链 + 问句词重合；同主题取事在最新一张做锚，旧版可由 supersedes 入边带出
    const scoredAll = baseRanked.slice(0, 5).map((x) => ({ ...x, day: eventDayOf(x.p).day || '', fk: String(x.p.factKey || '') }))
      .sort((a, b) => (b.ov - a.ov) || ((b.day || '').localeCompare(a.day || '')) || (a.i - b.i))
    const scored = trimByOverlap(scoredAll, 0.6, 3)
    // 同 factKey 的 base 卡作为候选
    const fkSet = new Set()
    for (const x of scored) {
      if (!x.fk) continue
      const same = allAlive.filter((p) => p.factKey && String(p.factKey) === x.fk).map((p) => ({ p, day: eventDayOf(p).day || '' }))
        .sort((a, b) => (b.day || '').localeCompare(a.day || ''))
      if (same.length > 1) {
        add(Number(same[0].p.id), 'stance-fk-latest')
        fkSet.add(x.fk)
      }
    }
    for (const x of scored) {
      if (seeds.length >= 2) break
      if (x.ov > 0 || !seeds.length) add(x.id, 'base')
    }
    if (!seeds.length && scored.length) add(scored[0].id, 'base-top')
    return seeds.slice(0, 2)
  }
  if (intent === 'later') {
    // 问句里的主体优先；短指代问句用 prevQuery 的命中
    let ranked = trimByOverlap(baseRanked.slice(0, 4).sort((a, b) => (b.ov - a.ov) || (a.i - b.i)))
    // 「初稿后来推进到哪了」不该锚到同主题的约定卡（#9207 他答应…）：问句没提答应/兑现时，
    // 优先非承诺卡；结果卡（#9208）仍可由链走入边把承诺带出来。
    if (!/(答应|承诺|约定|兑现|办了吗|完成了吗|履约)/.test(query)) {
      const nonPromise = ranked.filter((x) => !isPromiseCard(x.p))
      if (nonPromise.length) ranked = nonPromise
    }
    for (const x of ranked) {
      if (seeds.length >= 2) break
      if (x.ov > 0 || !seeds.length) add(x.id, 'base')
    }
    if (opts.prevQuery && seeds.length < 2) {
      const pq = opts.prevQuery
      const ptop = allAlive.map((p) => ({ p, ov: queryOverlapScore(pq, p), day: eventDayOf(p).day || '' }))
        .filter((x) => x.ov > 0).sort((a, b) => (b.ov - a.ov) || (b.day || '').localeCompare(a.day || ''))
      for (const x of ptop) { if (seeds.length >= 2) break; add(Number(x.p.id), 'prev') }
    }
    return seeds.slice(0, 2)
  }
  // why：优先「结果态」卡（不再/作废/改口/定了/规矩/最后/后来/决定）
  const RESULT_CUE = /(不再|不劝|作废|改拍|取消|不录|不做了|成了|定了|定稿|改口|更正|决定|规定|规矩|从此|从那以后|所以|因此|后来|最后|结果|只能|再也不)/
  const rankedAll = baseRanked.slice(0, 4).sort((a, b) => {
    const ra = RESULT_CUE.test(textOf(a.p)) ? 1 : 0, rb = RESULT_CUE.test(textOf(b.p)) ? 1 : 0
    return (rb - ra) || (b.ov - a.ov) || (a.i - b.i)
  })
  const ranked = trimByOverlap(rankedAll, 0.6, 2)
  for (const x of ranked) {
    if (seeds.length >= 2) break
    if (x.ov > 0 || seeds.length < 1) add(x.id, 'base')
  }
  if (!seeds.length && baseRanked.length) add(baseRanked[0].id, 'base-top')
  return seeds.slice(0, 2)
}

function allowedForIntent(intent) {
  const pri = INTENT_PRIOR[intent] || {}
  return Object.keys(pri).filter((t) => SEMANTIC_TYPES.includes(t)).map((t) => ({ type: t, prior: pri[t] }))
}

/**
 * 从锚点沿类型边走 1–2 跳。返回原始链（未裁预算）。
 */
function walkFromAnchors({ intent, anchors, semEdges, byId, cfg }) {
  const adj = new Map()
  const addAdj = (id, edge) => {
    if (!adj.has(id)) adj.set(id, [])
    adj.get(id).push(edge)
  }
  for (const e of semEdges) {
    // 入边/出边都放；walk 时按意图方向筛
    addAdj(e.from, { ...e, dir: 'out' })
    addAdj(e.to, { ...e, dir: 'in' })
  }
  const allowed = Object.fromEntries(allowedForIntent(intent).map((x) => [x.type, x.prior]))
  const chains = []
  const nowMs = Date.now()
  for (const anchor of anchors) {
    const start = Number(anchor.id)
    const startP = byId.get(start)
    if (!startP) continue
    const baseScore = 1 + (anchor.why === 'base-promise' || anchor.why === 'stance-fk-latest' ? 0.1 : 0)
    // 1..maxHop 跳的路径；为了预算与精度，优先 1 跳，再考虑 2 跳
    let frontier = [{ id: start, nodes: [start], edges: [], score: baseScore, firstDir: '' }]
    for (let hop = 1; hop <= cfg.maxHop; hop++) {
      const nextF = []
      for (const cur of frontier) {
        for (const e of adj.get(cur.id) || []) {
          if (!(e.type in allowed)) continue
          // 方向与意图：
          //   why：主迎来入边（因→果、旧→新、承诺→作废/兑现）；也允许出边（锚是原因/旧版时）
          //   later：主走正向（前→后、旧→新、承诺→结果）；也允许入边（锚已是结果时把来路补全）
          //   promise：走正向（承诺→结果）
          //   stance：旧↔新双向（锚可能是新也可能是旧）
          //   contradicts：双向
          let dirPrior = 1
          let ok = false
          if (e.type === 'causes') {
            ok = intent === 'why' ? true : e.dir === 'out'
            dirPrior = intent === 'why' ? (e.dir === 'in' ? 1.0 : 0.6) : 1
          } else if (e.type === 'next') {
            ok = intent === 'later' ? true : (e.dir === 'out' || (intent === 'why' && e.dir === 'in'))
            dirPrior = e.dir === 'out' ? 1 : 0.65
          } else if (e.type === 'fulfills' || e.type === 'abandons') {
            // 承诺题两种锚都可能：锚是承诺卡走正向；锚是结果卡走反向（把承诺带出来）
            ok = true
            dirPrior = e.dir === 'out' ? 1 : 0.85
          } else if (e.type === 'supersedes') {
            ok = intent === 'stance' || intent === 'why' || intent === 'later' ? true : e.dir === 'out'
            dirPrior = intent === 'stance' ? 1 : (e.dir === 'in' ? 0.9 : 0.7)
          } else if (e.type === 'contradicts') {
            ok = true
          }
          if (!ok) continue
          // 2 跳只沿同方向继续，保证链节点顺序与边方向一致（入边 prepend、出边 append）
          if (hop > 1 && cur.firstDir && e.dir !== cur.firstDir) continue
          const other = e.dir === 'out' ? e.to : e.from
          if (cur.nodes.includes(other)) continue
          if (cur.nodes.length >= 3) continue
          const step = allowed[e.type] * (e.conf || 0.7) * Math.pow(0.85, hop) * dirPrior
          const nn = e.dir === 'out' ? [...cur.nodes, other] : [other, ...cur.nodes]
          const ee = e.dir === 'out' ? [...cur.edges, e] : [e, ...cur.edges]
          nextF.push({ id: other, nodes: nn, edges: ee, score: cur.score * step, hop, firstDir: cur.firstDir || e.dir })
        }
      }
      for (const f of nextF) chains.push({ anchor: start, intent, nodes: f.nodes, edges: f.edges, score: f.score, hops: f.hop, anchorWhy: anchor.why })
      frontier = nextF.sort((a, b) => b.score - a.score).slice(0, 6)
      if (hop >= cfg.maxHop) break
    }
  }
  // 去重：同一条卡路径只留最高分（例如 #132→#212 同时有 abandons / supersedes，只留更像该意图的那条）
  const seen = new Set()
  const uniqChains = []
  for (const c of chains.sort((a, b) => b.score - a.score || a.hops - b.hops)) {
    const k = c.nodes.join('>')
    if (seen.has(k)) continue
    seen.add(k)
    uniqChains.push(c)
  }
  return uniqChains
}

function chainLine(c, byId, opts = {}) {
  const nodes = c.nodes.map((id) => byId.get(id)).filter(Boolean)
  if (!nodes.length) return ''
  const shortTitle = (p, n = 18) => {
    const t = String((p && p.title) || '').replace(/\s+/g, ' ').trim()
    return t.length > n ? t.slice(0, n) + '…' : t
  }
  const idWithTitle = (p) => '#' + p.id + ' ' + shortTitle(p, opts.titleMax || 18)
  const arrow = (e) => ' →（' + TYPE_LABEL[e.type] + '）→ '
  if (c.statusOnly) {
    const p = nodes[0]
    const st = c.promiseStatus === 'open' ? '还挂着，没找到兑现或作废记录'
      : c.promiseStatus === 'done' ? '标了兑现，但没找到兑现证据卡'
        : c.promiseStatus === 'forget' ? '标了作废，但没找到作废原因卡' : (c.statusNote || '状态未明')
    return idWithTitle(p) + '〔' + dayLabel(p) + '；' + st + '〕'
  }
  let s = ''
  for (let i = 0; i < nodes.length; i++) {
    if (i === 0) s += idWithTitle(nodes[i])
    else s += arrow(c.edges[i - 1]) + idWithTitle(nodes[i])
  }
  // 日期与理由：只挂锚/结果卡日期 + 简短 why
  const lastP = nodes[nodes.length - 1]
  const d = dayLabel(lastP)
  const why = (c.edges[c.edges.length - 1] && c.edges[c.edges.length - 1].why) || ''
  const whyShort = String(why).split('；')[0].slice(0, opts.whyMax || 26)
  s += '〔' + d + (whyShort ? '；' + whyShort : '') + '〕'
  return s
}

/**
 * 构建独立栏文本；预算 ≤ maxChains / ≤ maxCards / ≤ maxTokens（estimateTokens 口径）。
 * 入参 chains 是已排序的候选链；返回 {text, tokens, cards, chains, dropped}。
 */
export function buildChainBlock(chains, byId, opts = {}) {
  const cfg = { ...CHAIN_DEFAULTS, ...(opts || {}) }
  const header = '【沿链找到的】'
  const footer = cfg.footer
  const chosen = []
  const cards = new Set()
  let dropped = 0
  const tryBuild = (c, titleMax, whyMax) => {
    const line = chainLine(c, byId, { titleMax, whyMax })
    if (!line) return null
    const lines = chosen.map((x) => x.line)
    const text = header + '\n' + [...lines, line].map((x) => '· ' + x).join('\n') + '\n' + footer
    return { line, text, tokens: estimateTokens(text) }
  }
  for (const c of chains) {
    if (chosen.length >= cfg.maxChains) { dropped++; continue }
    // 一条锚只给一条主链（later/promise/stance）：同锚分出多条同型边时只留最高分那条，
    // 免得「圆桌」这种一张旧卡有两个更正版时，链栏同时甩两条、第二条变噪声。
    if (['later', 'promise', 'stance'].includes(c.intent) && chosen.some((x) => x.chain.anchor === c.anchor)) { dropped++; continue }
    const newCards = c.nodes.filter((id) => !cards.has(Number(id)))
    if (cards.size + newCards.length > cfg.maxCards) { dropped++; continue }
    let built = tryBuild(c, 18, 26)
    if (!built || built.tokens > cfg.maxTokens) built = tryBuild(c, 12, 16)
    if (!built || built.tokens > cfg.maxTokens) { dropped++; continue }
    chosen.push({ chain: c, line: built.line, text: built.text, tokens: built.tokens })
    for (const id of newCards) cards.add(Number(id))
  }
  // 若多链压不进预算，回退到只保留第一条；若仍超，缩短标题/去掉 footer 的理由段
  let text = chosen.length ? chosen[chosen.length - 1].text : ''
  let tokens = text ? estimateTokens(text) : 0
  if (text && tokens > cfg.maxTokens) {
    const c = chosen[0].chain
    let line = chainLine(c, byId, { titleMax: 12, whyMax: 12 })
    text = header + '\n· ' + line + '\n' + footer
    tokens = estimateTokens(text)
    chosen.length = 0
    chosen.push({ chain: c, line, text, tokens })
    cards.clear()
    for (const id of c.nodes) cards.add(Number(id))
  }
  return { text, tokens, cards: [...cards], chains: chosen.map((x) => ({ ...x.chain, line: x.line })), dropped }
}

/**
 * 沿链计划（memory_search 侧）：只读、纯函数、无写入。
 * 返回 { enabled, mode, intent, anchors, chains, block, tokens, budget, audit, ms }。
 * shadow 模式也计算并返回 packet（供审计/评测），但不改展示；调用方决定是否把 block 拼进 log。
 */
export function planSemanticChain(a = {}) {
  const t0 = Date.now()
  const envCfg = semanticChainConfig(a.env)
  const cfg = { ...CHAIN_DEFAULTS, ...(a.opt || {}) }
  const mode = a.mode || envCfg.mode
  const query = String(a.query || '')
  const points = Array.isArray(a.points) ? a.points : []
  const byIdAll = new Map(points.filter((p) => p && p.id != null).map((p) => [Number(p.id), p]))
  const aliveAll = points.filter((p) => p && p.id != null && !isNoiseCard(p))
  const byId = new Map(aliveAll.map((p) => [Number(p.id), p]))
  const baseIds = uniq((a.baseIds || []).map(Number).filter((x) => Number.isFinite(x) && x > 0))
  const out = {
    enabled: false, mode, intent: '', intents: [], cue: '', anchors: [], chains: [], block: '', tokens: 0,
    budget: { maxChains: cfg.maxChains, maxCards: cfg.maxCards, maxTokens: cfg.maxTokens, hops: cfg.maxHop },
    cards: [], stats: { points: points.length, edges: 0, semEdges: 0 }, ms: 0, reason: '',
  }
  if (!envCfg.enabled || mode === 'off') return { ...out, reason: 'off' }
  const intentInfo = classifyChainIntent(query)
  if (!intentInfo.intent) return { ...out, enabled: true, intents: intentInfo.all, reason: 'no-intent' }
  const intent = intentInfo.intent
  const semEdgesAll = normalizedSemanticEdges(Array.isArray(a.edges) ? a.edges : [], byId)
  // 护栏：弱 supersedes（只共享一个专名/术语的“更正”）不参与展示链；仍留在边/候选/审计里。
  const semEdges = envCfg.guards ? semEdgesAll.filter((e) => supersedesDisplayable(e, byId)) : semEdgesAll
  const guardHiddenSupersedes = semEdgesAll.length - semEdges.length
  let anchors = pickAnchors(intent, query, baseIds, byId, aliveAll, { prevQuery: a.prevQuery })
  // 护栏：锚点与问句零主题重合时不出链栏（prev / promise-scan / stance-fk-latest 是有意回退，保留）。
  let guardDroppedAnchors = 0
  if (envCfg.guards && anchors.length) {
    const keptAnchors = anchors.filter((x) => ['prev', 'promise-scan', 'stance-fk-latest'].includes(x.why) || anchorTopicHit(query, byId.get(x.id)))
    guardDroppedAnchors = anchors.length - keptAnchors.length
    anchors = keptAnchors
  }
  const chainsRaw = anchors.length ? walkFromAnchors({ intent, anchors, semEdges, byId, cfg }) : []
  let chains = chainsRaw
  // 护栏 S3（2026-12-31 产品侧）：supersedes 链的「旧卡」也得沾题，防「还学 Lean 吗」被
  // #1121(H62/pro)→#1186(Pro 更正) 带出一条读着像 Pro 更正的链；问句点名旧卡号/#id 仍放行。
  let guardDroppedOldTopic = 0
  if (envCfg.guards && chains.length) {
    const kept = []
    for (const c of chains) {
      let oldP = null
      for (const e of (c.edges || [])) {
        if (typeFamily(e.type) !== 'supersedes') continue
        const en = edgeEnds(e)
        if (en) { oldP = byId.get(Number(en.a)) || oldP; break }
      }
      if (!oldP) { kept.push(c); continue }
      const named = new RegExp('(?:#|卡\\s*)' + oldP.id + '(?!\\d)').test(query)
      if (named || anchorTopicHit(query, oldP)) kept.push(c)
      else guardDroppedOldTopic++
    }
    chains = kept
  }
  // promise：承诺卡即使没有边，也单列「状态」链（open=还挂着；done/forget 无结果卡=没找到结果卡），只给锚点一张卡
  const extraPromises = []
  if (intent === 'promise') {
    const covered = new Set(chains.flatMap((c) => c.nodes))
    for (const a0 of anchors) {
      const p = byId.get(Number(a0.id))
      if (!p || !isPromiseCard(p) || covered.has(Number(p.id))) continue
      const st = String(p.promiseStatus || 'open')
      extraPromises.push({
        anchor: Number(p.id), intent, nodes: [Number(p.id)], edges: [], score: 0.9, hops: 0,
        anchorWhy: a0.why, statusOnly: true, promiseStatus: st,
        statusNote: st === 'open' ? '还挂着，没找到兑现或作废记录' : (st === 'done' ? '标了兑现，但没找到兑现证据卡' : '标了作废，但没找到作废原因卡'),
      })
    }
  }
  chains = chains.concat(extraPromises)
  // 护栏：同一旧卡多条「更正版」只留事在最新的一张（不把 #1089/#1106 两个版本同时甩出来）。
  if (envCfg.guards) chains = latestSupersedesByOld(chains, byId)
  chains.sort((x, y) => y.score - x.score || x.hops - y.hops)
  // 预算：≤2 链 / ≤3 卡 / ≤250 token
  const built = buildChainBlock(chains, byId, { ...cfg, maxChains: cfg.maxChains, maxCards: cfg.maxCards, maxTokens: cfg.maxTokens })
  // 审计用：每条链的路径/边/日期依据/为何
  const auditChains = built.chains.map((c) => ({
    intent: c.intent,
    path: c.nodes.map((id) => '#' + id),
    types: c.edges.map((e) => e.type),
    edgeIds: c.edges.map((e) => e.id),
    hops: c.hops,
    score: Math.round((c.score || 0) * 1000) / 1000,
    orderBasis: c.edges.length ? c.edges[c.edges.length - 1].orderBasis : (c.statusOnly ? 'status' : 'unknown'),
    why: c.edges.length ? c.edges.map((e) => e.why).join(' / ') : (c.statusNote || ''),
    statusOnly: !!c.statusOnly,
    promiseStatus: c.promiseStatus || '',
  }))
  return {
    enabled: true,
    mode,
    show: envCfg.show,
    intent,
    intents: intentInfo.all,
    cue: intentInfo.cue,
    anchors: anchors.map((x) => x.id),
    chains: auditChains,
    block: built.text,
    tokens: built.tokens,
    cards: built.cards,
    budget: { maxChains: cfg.maxChains, maxCards: cfg.maxCards, maxTokens: cfg.maxTokens, hops: cfg.maxHop },
    stats: { points: points.length, edges: Array.isArray(a.edges) ? a.edges.length : 0, semEdges: semEdges.length, chains: built.chains.length, dropped: built.dropped, guardHiddenSupersedes, guardDroppedAnchors, guardDroppedOldTopic, guards: envCfg.guards },
    reason: auditChains.length ? '' : 'no-chain',
    ms: Date.now() - t0,
  }
}

/** 供 tools.js 写入审计/返回用的精简摘要（不吐全文）。 */
export function chainAuditSummary(pkt) {
  if (!pkt) return null
  return {
    intent: pkt.intent, anchors: pkt.anchors || [], chains: (pkt.chains || []).map((c) => ({ path: c.path, types: c.types, hops: c.hops, orderBasis: c.orderBasis || '', why: String(c.why || '').slice(0, 80), statusOnly: !!c.statusOnly })),
    cards: (pkt.cards || []).slice(0, 3), tokens: pkt.tokens || 0, budget: pkt.budget || null, reason: pkt.reason || '', ms: pkt.ms || 0,
  }
}

/** 生成边候选的审查行（离线报告/影子审计用；不写库）。 */
export function edgeReviewLine(e) {
  const dir = e.type === 'contradicts' ? '<->' : '->'
  const quote = (e.evidence || []).map((x) => '#' + x.id + '「' + String(x.quote || '').slice(0, 40) + '」').join(' ')
  return e.type + ' #' + e.from + ' ' + dir + ' #' + e.to + ' [conf ' + e.conf + '] [' + e.rule + '] ' + String(e.why || '').slice(0, 90) + (quote ? ' | ' + quote : '')
}

export { INTENT_PATTERNS, TYPE_LABEL, relationLabel }
