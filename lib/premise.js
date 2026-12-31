/**
 * T-P2-06 · 前提失效（premiseRefs / validIf）——只出提案，不自动结案
 * =================================================================
 * 背景（认知记忆巩固 M6）：
 *   · 承诺/计划/决定卡常带一个前提（“等公司壳落地再谈”“如果投资拿到”“神作成了之后”）；
 *   · 前提变了，旧决定不会自动失效——但**也不能自动关**（不是改口，不是用户否定）。
 *
 * 口径（2026-12-31）：
 *   1. 新增可选字段：`premiseRefs`（引用的卡 id / 对象）、`validIf`（一句前提条件）、`reviewAt`。
 *      旧卡没有这些字段 → 只读抽取，不改旧卡、不补写、不迁移。
 *   2. `C2_PREMISE=off|shadow|on`，默认 **shadow**：
 *        off    = 什么都不做；
 *        shadow = 只读检测 + 返回提案（可审计），不写队列、不进注入、不改任何卡；
 *        on     = 只把提案写进本海 `premise-proposals.jsonl`（append-only）并在注入里最多提示 1 条；
 *                 **任何情况下都不改**承诺状态 / open / validUntil / dead / 正文。
 *   3. 检测只在“有明确证据卡”时出提案：
 *        - 结构化：premiseRefs 指向的卡已 dead/archived/validUntil/supersededBy → 前提可能失效；
 *        - 文本条件：更新（born 更晚）的卡明确说前提满足了/失效了，且主题有重叠（防串题）。
 *   4. 提案带证据 id、可核对；不自动关、不自动改承诺状态。
 *
 * 纯函数为主；写队列用 fusion-root 的原子读写；不碰 lib/store.js。
 */
import { existsSync, mkdirSync, readFileSync, appendFileSync } from 'node:fs'
import { dirname, join, resolve as resolvePath } from 'node:path'
import { resolveRoot, isSafeSeaName } from './fusion-root.js'

export const PREMISE_DEFAULT_MODE = 'shadow'
export const PREMISE_SCHEMA = 1
export const PREMISE_PROPOSAL_TTL_MS = 14 * 24 * 3600 * 1000

/** off | shadow | on；默认 shadow；未知值按 shadow。 */
export function premiseMode(env = process.env) {
  const v = String((env && env.C2_PREMISE) || '').trim().toLowerCase()
  if (v === 'on' || v === '1' || v === 'true') return 'on'
  if (v === 'off' || v === '0' || v === 'false') return 'off'
  return PREMISE_DEFAULT_MODE
}

/**
 * 条件表：每条 = 触发词（在前提卡里）+ 满足/失效证据（在更新的卡里）。
 * strictTopic=true 时证据卡必须与前提卡有主题重叠（共享实体/双字/关键词），防“等审核”串到别的审核。
 */
export const CONDITION_TABLE = Object.freeze([
  {
    key: 'undertaking_done',
    validIf: '人格守恒神作成了',
    trigger: /(?:人格守恒)?神作成了|神作成了之后|成了之后|神作上线|人格守恒神作正式对外发布/,
    satisfied: /(?:神作|人格守恒).{0,24}(?:上线|正式对外发布|正式发布|对外发布)|正式对外发布/,
    invalidated: /(?:神作|人格守恒).{0,16}(?:不做了|放弃|黄了|不发布了)/,
    keywords: ['神作', '人格守恒'],
    strictTopic: false,
  },
  {
    key: 'money_earned',
    validIf: '挣钱后',
    trigger: /成了挣钱后|挣钱后|挣到钱后|赚钱后/,
    satisfied: /挣到钱|挣钱了|赚到钱|营收.{0,6}万|收入.{0,6}万|融资到账|投资到账/,
    invalidated: /不挣钱|没挣到钱|赚不到钱/,
    keywords: ['挣钱', '赚钱', '营收', '收入'],
    strictTopic: true,
  },
  {
    key: 'funding_received',
    validIf: '投资拿到',
    trigger: /如果投资拿到|投资拿到|投资到账|这笔钱必须拿到/,
    satisfied: /拿到投资|投资到账|投资款到账|投资拿到了|决定投资|投了钱/,
    invalidated: /投资没拿到|没拿到投资|投资黄了|不投了|融资失败|没戏了|被拒了/,
    keywords: ['投资', '融资', '路演'],
    strictTopic: true,
  },
  {
    key: 'company_registered',
    validIf: '公司壳落地',
    trigger: /公司壳落地|等公司壳|公司注册/,
    satisfied: /公司注册|注册好了|公司壳落地|营业执照下来|公司办下来/,
    invalidated: /不注册公司|公司不办了|放弃公司壳|不注册了|不办公司/,
    keywords: ['公司', '注册', '营业执照'],
    strictTopic: true,
  },
  {
    key: 'base_model_ready',
    validIf: '底座出来',
    trigger: /等底座出来|底座出来再/,
    satisfied: /底座出来|底座训好|底座就绪|蒸馏完|模型训成/,
    invalidated: /不训了|放弃底座|不做底座/,
    keywords: ['底座', '蒸馏', '训练'],
    strictTopic: true,
  },
  {
    key: 'review_result',
    validIf: '审核/结果回来',
    trigger: /等审核|等结果|等通知|等消息/,
    satisfied: /审核通过|过审|通过了|收到通知|有结果了/,
    invalidated: /审核没过|被拒|没过审|暂不推进/,
    keywords: ['审核', '结果', '通知'],
    strictTopic: true,
  },
  {
    key: 'seven_days_use',
    validIf: '有人真用满七天',
    trigger: /真用满七天|用满七天/,
    satisfied: /用满七天|用了七天|满七天/,
    invalidated: /没人用|用不满/,
    keywords: ['七天', '用满', '使用'],
    strictTopic: true,
  },
  {
    key: 'batch_stable',
    validIf: '这批稳定了',
    trigger: /等这批稳定|这批稳定了/,
    satisfied: /稳定了|这批稳定/,
    invalidated: /不稳定|回滚了/,
    keywords: ['稳定', '这批'],
    strictTopic: true,
  },
  {
    key: 'he_rests',
    validIf: '他歇下',
    trigger: /等他歇下|等他睡了|等他不在/,
    satisfied: /他睡了|去睡了|歇下了|他不在/,
    invalidated: /不歇了/,
    keywords: ['歇', '睡', '不在'],
    strictTopic: true,
  },
])

const DAY = 86400000
const GENERIC_GRAMS = new Set([
  '记忆', '工作', '事件', '事实', '关系', '一个', '这个', '那个', '我们', '他说', '她说', '就是', '不是',
  '自己', '可以', '什么', '时候', '现在', '已经', '因为', '所以', '如果', '但是', '而且', '然后', '还是',
  '没有', '知道', '觉得', '东西', '事情', '问题', '时间', '今天', '昨天', '明天', '一下', '一点', '一起',
  '出来', '起来', '过来', '进行', '开始', '结束', '一下', '不是', '这个', '那个',
])

function msOf(v) { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0 }
function bornOf(p) { return msOf(p && (p.born ?? p.validFrom ?? p.learnedAt)) }
function isAlive(p) { return !!(p && !p.dead && !p.archived && !p.unmapped) }

function cjkBigrams(s) {
  const out = new Set()
  const t = String(s || '').replace(/[^\u4e00-\u9fa5A-Za-z0-9]+/g, ' ')
  for (const chunk of t.split(/\s+/)) {
    if (!chunk) continue
    if (/^[A-Za-z0-9]+$/.test(chunk)) { if (chunk.length >= 2) out.add(chunk.toLowerCase()); continue }
    const c = [...chunk]
    for (let i = 0; i + 1 < c.length; i++) out.add(c[i] + c[i + 1])
  }
  return out
}

/** 两张卡是否共享主题（实体 / 标题双字 / 条件关键词）。 */
export function topicOverlap(a, b, keywords = []) {
  if (!a || !b) return false
  const ea = new Set((a.entities || []).map(String))
  for (const e of (b.entities || [])) if (e && ea.has(String(e))) return true
  const ka = cjkBigrams(String(a.title || '') + ' ' + String(a.text || '').slice(0, 160))
  const kb = cjkBigrams(String(b.title || '') + ' ' + String(b.text || '').slice(0, 160))
  for (const g of ka) if (kb.has(g)) return true
  const ta = String(a.title || '') + ' ' + String(a.text || '')
  const tb = String(b.title || '') + ' ' + String(b.text || '')
  for (const k of keywords) if (ta.includes(k) && tb.includes(k)) return true
  return false
}

function evidenceTopicOk(p, q, keywords, sentence) {
  // 1) 共享实体
  const ea = new Set((p.entities || []).map(String))
  for (const e of (q.entities || [])) if (e && ea.has(String(e))) return true
  // 2) 共享非泛双字 ≥2（前提卡 vs 证据句）
  const ga = cjkBigrams(String(p.title || '') + ' ' + String(p.text || '').slice(0, 160))
  const gb = cjkBigrams(sentence)
  let shared = 0
  let sharedNonKw = 0
  for (const g of ga) {
    if (!gb.has(g) || GENERIC_GRAMS.has(g)) continue
    shared++
    if (!keywords.some((k) => g === k || k.includes(g) || g.includes(k))) sharedNonKw++
  }
  if (shared >= 2) return true
  // 3) 条件关键词 + 至少 1 个**非关键词**的共享双字（防“不稳定/没人用”这种泛词串题）
  const kw = keywords.some((k) => sentence.includes(k))
  return kw && sharedNonKw >= 1
}

/** 证据卡是不是假设/问答（“拿到投资就…；没拿到就…”不是结果）。 */
function isHypothetical(q) {
  const title = String(q.title || '')
  const t = title + ' ' + String(q.text || '')
  if (/Q&A|只问了|问：|问答|怎么回答|是不是|会不会/.test(title)) return true
  if (/[？?]/.test(title)) return true
  if (/(拿到|没拿到|拿到投资|没拿到投资).{0,12}就|如果.{0,24}(?:拿到|没拿到|投资|公司壳|底座)/.test(t)) return true
  return false
}

/** 在一张证据卡里按“句”找满足/失效证据 + 主题校验。 */
function evidenceMatch(p, q, def) {
  if (isHypothetical(q)) return null
  const t = String(q.title || '') + '。' + String(q.text || '')
  const sents = t.split(/[。；;！!\n\r]+/).map((x) => x.trim()).filter(Boolean)
  // 标题本身也算一句
  if (String(q.title || '').trim()) sents.unshift(String(q.title || '').trim())
  let sat = null, inv = null
  for (const s of sents) {
    def.satisfied.lastIndex = 0
    def.invalidated.lastIndex = 0
    const isSat = def.satisfied.test(s)
    const isInv = def.invalidated.test(s)
    if (!isSat && !isInv) continue
    if (def.strictTopic && !evidenceTopicOk(p, q, def.keywords, s)) continue
    if (isInv) { inv = s; break }
    if (isSat) sat = s
  }
  if (!sat && !inv) return null
  // 同一张卡同时出现“拿到/没拿到”或“满足/失效” → 视为条件句，不当结果
  if (sat && inv) return null
  return { kind: inv ? 'premise-invalid' : 'premise-satisfied', sentence: inv || sat }
}

/** 该卡是否算“前提承载卡”（承诺 / 计划 / 决定 / 待办）。 */
export function isPremiseCard(p) {
  if (!isAlive(p)) return false
  const text = String(p.title || '') + ' ' + String(p.text || '')
  const hasCond = CONDITION_TABLE.some((c) => c.trigger.test(text))
  if (!hasCond && !p.validIf && !(Array.isArray(p.premiseRefs) && p.premiseRefs.length)) return false
  if (p.kind === 'promise' || p.promiseWhat) return true
  if (p.kind === 'taboo' || p.rule === true || p.kind === 'feeling' || p.kind === 'setting') return false
  if (p.open === true) return true
  return /(待办|定了|决定|结论|再说|再谈|计划|安排|行吧|谈过|口头|完全没问题)/.test(text)
}

/**
 * 读一条卡的前提（结构化字段优先，否则文本只读抽取）。不改卡。
 * @returns {{isCandidate:boolean, source:'field'|'extracted'|'none', conditions:Array, refs:number[], validIf:string}}
 */
export function extractPremise(p) {
  const empty = { isCandidate: false, source: 'none', conditions: [], refs: [], validIf: '' }
  if (!p || typeof p !== 'object') return empty
  const text = String(p.title || '') + ' ' + String(p.text || '')
  const refs = []
  for (const r of (Array.isArray(p.premiseRefs) ? p.premiseRefs : [])) {
    const id = Number(typeof r === 'object' && r ? (r.id ?? r.cardId) : r)
    if (Number.isFinite(id) && id > 0 && !refs.includes(id)) refs.push(id)
  }
  const fieldValidIf = p.validIf != null ? String(p.validIf).trim() : ''
  if (!isPremiseCard(p) && !refs.length) return empty
  const conditions = []
  const matchText = fieldValidIf || text
  for (const c of CONDITION_TABLE) {
    c.trigger.lastIndex = 0
    if (c.trigger.test(matchText)) conditions.push({ key: c.key, validIf: c.validIf, matched: c.trigger.exec(matchText)?.[0] || '' })
  }
  if (fieldValidIf && !conditions.length) conditions.push({ key: 'custom', validIf: fieldValidIf, matched: fieldValidIf, custom: true })
  const source = (refs.length || fieldValidIf || p.premiseRefs || p.validIf != null) ? 'field' : 'extracted'
  return {
    isCandidate: conditions.length > 0 || refs.length > 0,
    source,
    conditions,
    refs,
    validIf: conditions.map((c) => c.validIf).join('；') || fieldValidIf,
  }
}

/**
 * 检测前提变化/失效——只读，不写卡；返回提案。
 * @param {{points:Array, now?:number}} opts
 * @returns {{scanned:number, candidates:number, proposals:Array, byCard:Object}}
 */
export function detectPremiseChanges({ points = [], now = Date.now() } = {}) {
  const list = (Array.isArray(points) ? points : []).filter(isAlive)
  const byId = new Map(list.map((p) => [Number(p.id), p]))
  const candidates = []
  const proposals = []
  const seen = new Set()
  const push = (p, pr) => {
    const key = p.id + '|' + pr.kind + '|' + pr.validIf + '|' + pr.evidenceIds.join(',')
    if (seen.has(key)) return
    seen.add(key)
    proposals.push({
      schema: PREMISE_SCHEMA,
      id: 'pp-' + p.id + '-' + pr.kind + '-' + (pr.evidenceIds[0] || 0) + '-' + (pr.conditionKey || 'ref'),
      kind: pr.kind, // premise-satisfied | premise-invalid
      cardId: Number(p.id),
      title: String(p.title || '').slice(0, 80),
      validIf: pr.validIf,
      conditionKey: pr.conditionKey || 'ref',
      premiseRefs: pr.premiseRefs || [],
      evidenceIds: pr.evidenceIds,
      evidenceTitles: pr.evidenceTitles,
      reason: pr.reason,
      confidence: pr.confidence,
      at: now,
      status: 'pending',
      auto: false,
      action: 'propose-only',
      expiresAt: now + PREMISE_PROPOSAL_TTL_MS,
    })
  }
  for (const p of list) {
    const ex = extractPremise(p)
    if (!ex.isCandidate) continue
    candidates.push({ id: Number(p.id), title: String(p.title || '').slice(0, 50), validIf: ex.validIf, refs: ex.refs, source: ex.source })
    const pBorn = bornOf(p)
    // 1) 结构化引用：被引用的卡已失效/被取代/沉底 → 前提可能失效
    for (const rid of ex.refs) {
      const r = byId.get(rid)
      if (!r) continue
      if (r.dead || r.archived || Number(r.validUntil) > 0 || Number(r.supersededBy) > 0) {
        push(p, {
          kind: 'premise-invalid',
          conditionKey: 'ref',
          validIf: ex.validIf || ('引用 #' + rid),
          premiseRefs: ex.refs,
          evidenceIds: [rid],
          evidenceTitles: [String(r.title || '').slice(0, 40)],
          reason: '前提引用的 #' + rid + ' 已失效/被取代；只提案，不自动改承诺状态',
          confidence: 0.72,
        })
      }
    }
    // 2) 文本条件：更新的卡明确满足/否定前提，且主题重叠
    for (const c of ex.conditions) {
      const def = CONDITION_TABLE.find((x) => x.key === c.key)
      if (!def) continue
      for (const q of list) {
        if (Number(q.id) === Number(p.id)) continue
        const qBorn = bornOf(q)
        if (!(qBorn > pBorn)) continue // 必须更晚；同刻不判
        const em = evidenceMatch(p, q, def)
        if (!em) continue
        const kind = em.kind
        push(p, {
          kind,
          conditionKey: def.key,
          validIf: def.validIf,
          premiseRefs: ex.refs,
          evidenceIds: [Number(q.id)],
          evidenceTitles: [String(q.title || '').slice(0, 40)],
          reason: kind === 'premise-invalid'
            ? '更新的 #' + q.id + ' 显示前提「' + def.validIf + '」可能不成立（' + em.sentence.slice(0, 40) + '）；只提案，不自动关'
            : '更新的 #' + q.id + ' 显示前提「' + def.validIf + '」可能已满足（' + em.sentence.slice(0, 40) + '）；只提示，不自动兑现/关',
          confidence: 0.62,
        })
      }
    }
  }
  proposals.sort((a, b) => Number(a.cardId) - Number(b.cardId) || a.kind.localeCompare(b.kind))
  return { scanned: list.length, candidates: candidates.length, candidateRows: candidates, proposals, byCard: Object.fromEntries(proposals.map((x) => [x.cardId, x])) }
}

/* ---------------- 提案队列（append-only；只有 on 才写） ---------------- */

export function premiseProposalsFile(root = resolveRoot(), sea = 'main') {
  const s = String(sea || 'main')
  if (!isSafeSeaName(s)) return ''
  const r = resolvePath(String(root || resolveRoot()))
  return s === 'main' ? join(r, 'premise-proposals.jsonl') : join(r, 'seas', s, 'premise-proposals.jsonl')
}

export function readPremiseProposals({ root = resolveRoot(), sea = 'main' } = {}) {
  try {
    const f = premiseProposalsFile(root, sea)
    if (!f || !existsSync(f)) return []
    return readFileSync(f, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
  } catch { return [] }
}

/** 只追加；按 cardId|kind|validIf|evidenceIds 去重；不删旧提案、不碰 data.json。 */
export function writePremiseProposals({ root = resolveRoot(), sea = 'main', proposals = [], now = Date.now() } = {}) {
  const f = premiseProposalsFile(root, sea)
  if (!f) return { ok: false, written: 0, skipped: 0, error: 'bad-sea' }
  const old = readPremiseProposals({ root, sea })
  const keyOf = (x) => x.cardId + '|' + x.kind + '|' + x.validIf + '|' + (x.evidenceIds || []).join(',')
  const have = new Set(old.filter((x) => x.status !== 'expired').map(keyOf))
  const rows = []
  for (const pr of proposals) {
    const k = keyOf(pr)
    if (have.has(k)) continue
    have.add(k)
    rows.push({ ...pr, writtenAt: now })
  }
  if (!rows.length) return { ok: true, written: 0, skipped: proposals.length, file: f }
  try { mkdirSync(dirname(f), { recursive: true }); appendFileSync(f, rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8') } catch (e) { return { ok: false, written: 0, skipped: proposals.length, error: String((e && e.message) || e) } }
  return { ok: true, written: rows.length, skipped: proposals.length - rows.length, file: f }
}

/** 给注入用：从待处理提案里挑最多 max 条与 query 相关的，渲染“只提示、不自动关”。 */
export function premiseBlockLines(proposals = [], { query = '', max = 1, now = Date.now() } = {}) {
  const q = String(query || '')
  const qGrams = cjkBigrams(q)
  const cands = []
  for (const pr of proposals) {
    if (!pr || pr.status !== 'pending') continue
    if (Number(pr.expiresAt) > 0 && Number(pr.expiresAt) < now) continue
    const text = String(pr.title || '') + ' ' + String(pr.validIf || '')
    const big = cjkBigrams(text)
    let overlap = 0
    for (const g of qGrams) if (big.has(g)) overlap++
    if (!q || overlap >= 1) cands.push({ pr, overlap })
  }
  cands.sort((a, b) => b.overlap - a.overlap || Number(b.pr.confidence || 0) - Number(a.pr.confidence || 0))
  const out = []
  for (const { pr } of cands.slice(0, Math.max(0, max))) {
    const ev = (pr.evidenceIds || []).map((x) => '#' + x).join('、')
    const what = pr.kind === 'premise-satisfied' ? '可能已满足' : '可能已失效'
    out.push('【前提待核】#' + pr.cardId + '「' + String(pr.title || '').slice(0, 28) + '」的前提「' + String(pr.validIf || '').slice(0, 30) + '」' + what + (ev ? '（证据 ' + ev + '）' : '') + '；只提示，不自动结案、不改承诺状态；先问他一句。')
  }
  return out
}

/** 只读统计（给审计/报告）。 */
export function premiseStats(points = []) {
  const r = detectPremiseChanges({ points })
  const byKind = {}
  for (const p of r.proposals) byKind[p.kind] = (byKind[p.kind] || 0) + 1
  return { scanned: r.scanned, candidates: r.candidates, proposals: r.proposals.length, byKind, candidateRows: r.candidateRows, proposalRows: r.proposals }
}

/** 写卡时只透传显式给的 premiseRefs / validIf / reviewAt；不给就什么都不加。 */
export function premiseFieldsFromInput(input = {}) {
  const out = {}
  const refs = Array.isArray(input.premiseRefs)
    ? input.premiseRefs.map((r) => {
      if (typeof r === 'object' && r) { const id = Number(r.id ?? r.cardId); return Number.isFinite(id) ? { id, ...(r.note ? { note: String(r.note).slice(0, 80) } : {}) } : null }
      const id = Number(r); return Number.isFinite(id) && id > 0 ? { id } : null
    }).filter(Boolean).slice(0, 8)
    : []
  if (refs.length) out.premiseRefs = refs
  const vi = input.validIf != null ? String(input.validIf).trim().slice(0, 160) : ''
  if (vi) out.validIf = vi
  const ra = Number(input.reviewAt)
  if (Number.isFinite(ra) && ra > 0) out.reviewAt = ra
  return out
}

/** 给 writer 的别名（旧导入路径用不到；留一个明确的导出名）。 */
export { DAY as PREMISE_DAY_MS }
