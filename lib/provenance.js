/**
 * 证据本体与信念修正（R-P2-09 / 10-belief-revision.md）
 * ======================================================
 *
 * 这一层只做三件事，全部确定性、纯函数、零模型、零联网：
 *   1) 证据档 E0–E5：凭什么是这个档、能不能当独立支持、quote 是否逐字命中；
 *   2) 断言级证据项 + 击败因子 F1–F7 + 动作分级 L0–L7 + 自动 REVISE 八道门 G0–G7；
 *   3) 整卡失效闸：只有**全部实质断言都 stale** 才允许写卡级 supersededBy/validUntil；
 *      自动改口层（belief）恒 shadow，默认 0 写入；旧 DSH_CONFLICT_AUTO=1 的兼容写入
 *      也必须过同一道「全旧」闸（单断言卡 = 该断言全旧，照旧可写；多句卡不再整卡盖）。
 *
 * 硬规则（10 §2.2 / §2.4 / §3.3）：
 *   - E5（who=memory 回写 / 摘要 / 推断）不算独立支持，不能击败 E0；E5 之间不互击败。
 *   - E2 只支持她自己；E3 系统/调度永不当用户事实；E4 外部不自动覆盖用户自述；E1 只证明「他给我看过」。
 *   - 整卡 `supersededBy` 仅在 substantive assertions 全 stale 时写；兄弟句不动。
 *   - 自动 REVISE 当前关闭（AUTO_REVISE_ENABLED=false）；`beliefMode()` 即使收到 auto 也降级为 shadow。
 */
import { createHash } from 'node:crypto'
import { buildAssertions, looksLikeCodeOrDoc } from './assertions.js'
import { conflictBetween } from './contradict.js'

/* ============================================================
 * 常量：证据档 / 动作 / 门 / 击败因子
 * ============================================================ */

export const TIERS = Object.freeze(['E0', 'E1', 'E2', 'E3', 'E4', 'E5'])

/** 证据项 kind（10 §2.3 九档） */
export const EVIDENCE_KINDS = Object.freeze([
  'verbatim', 'paraphrase', 'relay', 'assistant', 'external', 'system', 'echo', 'inference', 'none',
])

/** 卡级/断言级最细档位标签（tier + kind 派生） */
export const TIER_KINDS = Object.freeze([
  'E0-verbatim', 'E0-paraphrase', 'E1-relay', 'E2-assistant', 'E3-system', 'E4-external',
  'E5-echo', 'E5-summary', 'E5-inference', 'broken', 'unknown',
])

export const TIER_KIND_LABEL = Object.freeze({
  'E0-verbatim': 'E0 · 有原话（逐字）',
  'E0-paraphrase': 'E0 · 有原话依据（复述，非逐字）',
  'E1-relay': 'E1 · 转述（只证明他给我看过）',
  'E2-assistant': 'E2 · 助手自述（只证明她说过）',
  'E3-system': 'E3 · 系统/调度/其他 agent',
  'E4-external': 'E4 · 外部来源（未核）',
  'E5-echo': 'E5 · 旧证据回写（自证，非原话）',
  'E5-summary': 'E5 · 摘要（未绑原话）',
  'E5-inference': 'E5 · 推断/自动抽取（线索）',
  broken: '无档 · 旧证据没读到/对不上',
  unknown: '无档 · 未知',
})

export const SUPPORT_KINDS = Object.freeze(['supports', 'refutes', 'undercuts', 'qualifies', 'neutral'])

export const ASSERTION_MODES = Object.freeze([
  'statement', 'change', 'plan', 'hypothesis', 'joke', 'anger', 'quote', 'forward', 'report', 'rule', 'question',
])

/** L0–L7 动作分级（10 §3.2） */
export const ACTIONS = Object.freeze({
  L0: { id: 'L0', name: '忽略/去重', writes: ['audit'], auto: true },
  L1: { id: 'L1', name: '记证据', writes: ['evidence-item', 'audit'], auto: true },
  L2: { id: 'L2', name: '只加候选', writes: ['audit:belief-candidate'], auto: true },
  L3: { id: 'L3', name: '限定/资格', writes: ['qualifies'], auto: false },
  L4: { id: 'L4', name: '降权/存疑', writes: ['needsReview', 'doubt'], auto: false },
  L5: { id: 'L5', name: '改口（断言级）', writes: ['assertion:stale', 'supersededBy'], auto: false },
  L6: { id: 'L6', name: '整卡旧', writes: ['card:validUntil', 'card:supersededBy'], auto: false },
  L7: { id: 'L7', name: '回滚/撤回', writes: ['revisionLog'], auto: false },
})

/** 击败因子 F1–F7（10 §2.4） */
export const DEFEAT_FACTOR_IDS = Object.freeze(['F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7'])

/** 自动 REVISE 八道门 G0–G7（10 §3.3） */
export const GATE_IDS = Object.freeze(['G0', 'G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7'])

/** 保护类型：自动路径永不改（10 §3.3 G4 / §3.3 补充；规则/身份/承诺/禁区/设定） */
export const PROTECTED_KINDS = Object.freeze(['promise', 'taboo', 'rule', 'setting', 'profile', 'self', 'insight'])
export const PROTECTED_CARD_KINDS = Object.freeze(['promise', 'taboo', 'rule', 'setting', 'profile', 'self'])

/** R-P2-09：自动改口尚未过门槛（10 §6.2 M4：≥30 正例、精确率 ≥95%、CI 下限 ≥85%），恒关。 */
export const AUTO_REVISE_ENABLED = false

const CHANGE_WORD_RE = /(?:不再|戒(?:了|掉|烟|酒)|停(?:了|更|用)|取消|作废|改(?:了|拍|为|成|做|住|用|名|口)|换(?:了|成|号|住|工作|手机|城市)|搬到|搬去|搬走|搬家|辞职|删了|拉黑|退了|放弃|决定不|分手|离婚|清了|结了|离开了|彻底不|以后不|从此不|现在不|以后别(?:叫|提|说|问)|不(?:再)?(?:吃|喝|抽|录|拍|做|干|玩|养|去|写|发|接|要|用|开|看|学|练|加|办|搞|弄|住|来|联系)[^，。；！？\s]{0,8}了|(?:现在|已经|后来|目前|如今)[^，。；！？]{0,12}了)/
const TIME_MARKER_RE = /现在|已经|后来|改成|改为|不再|目前|如今|从今/
const PLAN_ONLY_RE = /准备|打算|计划|想要|考虑|可能会|以后再说/
const QUESTION_RE = /[?？]\s*$|吗[?？]?\s*$|呢[?？]?\s*$|是不是|要不要|会不会/
const RULE_LIKE_RE = /绝对不许|绝对禁止|绝对不准|不许提|禁止|这是规矩|规矩是|规则是/
const ANGER_LIKE_RE = /我不干了|受够了|烦死了|爱咋咋地/
const AUTO_TEXT_RE = /^\s*\[SCHEDULE REMINDER|^\s*<goal_round>|<\/?system-reminder>|^\s*Objective:|^\s*Round:\s*\d|^\s*Continue working toward/i
const META_ASSERTION_RE = /^(?:注|备注|说明|来源|参考|引用|补充)[:：]/

function sha1(s) { return createHash('sha1').update(String(s || '')).digest('hex') }
function clip(s, n = 60) { const a = [...String(s || '')]; return a.length > n ? a.slice(0, n).join('') + '…' : a.join('') }
function normText(s) { return String(s == null ? '' : s).toLowerCase().replace(/\s+/g, '').replace(/[，。！？；：、,.!?;:"'“”‘’（）()\[\]【】《》<>〈〉\-—_~·]/g, '') }
function normFact(s) { return String(s == null ? '' : s).trim().toLowerCase() }
function cpLen(s) { return [...String(s || '')].length }
function isObj(x) { return !!x && typeof x === 'object' && !Array.isArray(x) }

export function isAutomatedUserText(text) { return AUTO_TEXT_RE.test(String(text || '')) }

/* ============================================================
 * 证据档：E0–E5
 * ============================================================ */

function relayClass(x) { return /^(relay|external_event)$/i.test(String(x || '').trim()) }
function extClass(x) { return /^(external|other_ai|material|file|external_suggestion)$/i.test(String(x || '').trim()) }
function assistantClass(x) { return /^(assistant|assistant_report)$/i.test(String(x || '').trim()) }
function systemClass(x) { return /^(system|schedule|agent|runtime|subagent)$/i.test(String(x || '').trim()) }

/** 主证据指针：evidenceRef，其次 evidenceRefs 里第一条有 file 的 */
export function primaryRefOf(p) {
  if (!isObj(p)) return null
  if (isObj(p.evidenceRef) && p.evidenceRef.file) return p.evidenceRef
  if (Array.isArray(p.evidenceRefs)) {
    const r = p.evidenceRefs.find((x) => isObj(x) && x.file)
    if (r) return r
  }
  return null
}

function isAutoCard(p) {
  if (!isObj(p)) return false
  return p.auto === true || p.writer === 'auto-extract' || p.provenance === 'inferred' ||
    p.sourceClass === 'inference' || /^auto/i.test(String(p.writer || ''))
}

function quoteMatch(rawText, quote) {
  const q = String(quote || '').trim()
  if (!q) return { exact: false, norm: false, offset: -1 }
  const t = String(rawText || '')
  const offset = t.indexOf(q)
  if (offset >= 0) return { exact: true, norm: true, offset }
  const nq = normText(q)
  const nt = normText(t)
  if (nq && nt.includes(nq)) return { exact: false, norm: true, offset: -1 }
  return { exact: false, norm: false, offset: -1 }
}

function tierResult(tier, kind, tierKind, extra = {}) {
  return {
    tier, kind, tierKind,
    label: TIER_KIND_LABEL[tierKind] || (tier + ' · ' + kind),
    independentSupport: tier === 'E0' ? (kind === 'verbatim' ? 1 : 0.5) : 0,
    countsAsUserFactSupport: tier === 'E0',
    quoteOk: extra.quoteOk === true,
    rawHashOk: extra.rawHashOk === undefined ? null : extra.rawHashOk,
    rawAvailable: extra.rawAvailable === true,
    rawChecked: extra.rawChecked === true,
    broken: extra.broken === true,
    auto: extra.auto === true,
    assumed: extra.assumed === true,
    rawWho: extra.rawWho || '',
    raw: extra.raw || null,
    ref: extra.ref || null,
    why: extra.why || '',
  }
}

/**
 * 一张卡/一条证据当前能算到哪一档。
 *
 * opts.raw：已读到的 raw 行（对象或 null）；opts.rawOf(ref)：现读 raw 的函数。
 * 传了 raw/rawOf 就按 raw 复核 who 与 quote（读时真实）；没传就按来源字段推导（写入时/旧卡读时）。
 * 旧 126 条自证（evidenceRef.self / evidenceSource=memory / raw who=memory）永远 E5，不会因为字段写成
 * user 就升 E0——who=memory 回写不算独立支持。
 */
export function evidenceTierOf(p, opts = {}) {
  const c = isObj(p) ? p : {}
  const ref = primaryRefOf(c)
  const hasRawOpt = Object.prototype.hasOwnProperty.call(opts, 'raw')
  const rawChecked = hasRawOpt || typeof opts.rawOf === 'function'
  let raw = isObj(opts.raw) ? opts.raw : null
  if (!raw && typeof opts.rawOf === 'function' && ref) {
    try { raw = opts.rawOf(ref) || null } catch { raw = null }
  }
  const auto = isAutoCard(c)
  const sc = String(c.sourceClass || '').trim()
  const prov = String(c.provenance || '').trim().toLowerCase()
  const es = String(c.evidenceSource || '').trim().toLowerCase()
  const writer = String(c.writer || '').trim().toLowerCase()
  const attr = String((ref && ref.attribution) || c.attribution || '').trim()
  const q = String((ref && ref.quote) || c.sourceQuote || '').trim()
  const baseExtra = {
    auto, rawChecked,
    rawWho: raw ? String(raw.who || '') : '',
    raw: raw ? { file: ref ? ref.file : null, line: ref ? ref.line : null, who: raw.who || '', at: Number(raw.at) || 0, hash: String(raw.hash || '') } : null,
    ref: ref ? { file: ref.file, line: ref.line, quote: q.slice(0, 200) } : null,
  }

  if (!ref) {
    if (auto) return tierResult('E5', 'inference', 'E5-inference', { ...baseExtra, why: '自动抽取/推断，无 raw 指针' })
    if (relayClass(sc) || relayClass(attr)) return tierResult('E1', 'relay', 'E1-relay', { ...baseExtra, why: '来源是转述/外部事件，无 raw 指针' })
    if (extClass(sc) || extClass(attr)) return tierResult('E4', 'external', 'E4-external', { ...baseExtra, why: '来源是外部材料/AI，无 raw 指针' })
    if (assistantClass(sc) || assistantClass(attr) || writer === 'assistant') return tierResult('E2', 'assistant', 'E2-assistant', { ...baseExtra, why: '助手自述' })
    if (systemClass(sc) || systemClass(attr)) return tierResult('E3', 'system', 'E3-system', { ...baseExtra, why: '系统/调度消息' })
    return tierResult('E5', 'none', 'E5-summary', { ...baseExtra, why: '没有 raw 指针；只有摘要/正文' })
  }

  if (raw) {
    const who = String(raw.who || '').trim().toLowerCase()
    const rawText = String(raw.text || '')
    if (who === 'memory') {
      return tierResult('E5', 'echo', 'E5-echo', { ...baseExtra, rawAvailable: true, why: 'evidenceRef 指向 who=memory 的回写（自证）' })
    }
    if (who === 'user') {
      if (auto || prov === 'inferred' || sc === 'inference' || writer === 'auto-extract') {
        return tierResult('E5', 'inference', 'E5-inference', { ...baseExtra, rawAvailable: true, why: '自动抽取/推断：即使原话是 user，断言仍是模型推断' })
      }
      if (relayClass(sc) || relayClass(attr)) return tierResult('E1', 'relay', 'E1-relay', { ...baseExtra, rawAvailable: true, why: '转述/贴文；只证明他给我看过' })
      if (extClass(sc) || extClass(attr)) return tierResult('E4', 'external', 'E4-external', { ...baseExtra, rawAvailable: true, why: '外部来源；未核' })
      if (assistantClass(sc) || assistantClass(attr)) return tierResult('E2', 'assistant', 'E2-assistant', { ...baseExtra, rawAvailable: true, why: '助手整理/自述' })
      if (systemClass(sc) || systemClass(attr)) return tierResult('E3', 'system', 'E3-system', { ...baseExtra, rawAvailable: true, why: '系统/调度' })
      if (q) {
        const qm = quoteMatch(rawText, q)
        if (qm.exact) return tierResult('E0', 'verbatim', 'E0-verbatim', { ...baseExtra, rawAvailable: true, quoteOk: true, why: 'raw who=user，quote 逐字命中' })
        if (qm.norm) return tierResult('E0', 'paraphrase', 'E0-paraphrase', { ...baseExtra, rawAvailable: true, quoteOk: true, why: 'raw who=user，quote 去空白后命中（复述）' })
        return tierResult('E5', 'none', 'broken', { ...baseExtra, rawAvailable: true, broken: true, quoteOk: false, why: 'raw 读到了，但 quote 对不上：不冒充原话' })
      }
      return tierResult('E0', 'paraphrase', 'E0-paraphrase', { ...baseExtra, rawAvailable: true, why: 'raw who=user，但未带逐字 quote' })
    }
    if (who === 'me' || who === 'assistant') return tierResult('E2', 'assistant', 'E2-assistant', { ...baseExtra, rawAvailable: true, why: 'raw who=me/assistant' })
    if (['system', 'agent', 'schedule', 'subagent', 'runtime'].includes(who)) return tierResult('E3', 'system', 'E3-system', { ...baseExtra, rawAvailable: true, why: 'raw who=' + who })
    return tierResult('E5', 'none', 'broken', { ...baseExtra, rawAvailable: true, broken: true, why: 'raw who 未知：' + who })
  }

  if (rawChecked) {
    // 指针在、raw 读不到/对不上：不升 E0，也不冒充有原话。
    return tierResult('E5', 'none', 'broken', { ...baseExtra, broken: true, why: '证据指针在，但 raw 没读到' })
  }

  // 字段推导（写入时 / 未读 raw 的读时）：126 条自证必须仍落 E5。
  if (ref.self === true || es === 'memory' || prov === 'memory' || sc === 'memory') {
    if (ref.self === true || es === 'memory' || prov === 'memory' || sc === 'memory') {
      return tierResult('E5', 'echo', 'E5-echo', { ...baseExtra, why: '自证指针/旧证据回写（字段推导）' })
    }
  }
  if (auto || prov === 'inferred' || sc === 'inference') return tierResult('E5', 'inference', 'E5-inference', { ...baseExtra, why: '自动抽取/推断（字段推导）' })
  if (relayClass(sc) || relayClass(attr)) return tierResult('E1', 'relay', 'E1-relay', { ...baseExtra, why: '转述/外部事件（字段推导）' })
  if (extClass(sc) || extClass(attr)) return tierResult('E4', 'external', 'E4-external', { ...baseExtra, why: '外部来源（字段推导）' })
  if (assistantClass(sc) || assistantClass(attr)) return tierResult('E2', 'assistant', 'E2-assistant', { ...baseExtra, why: '助手自述（字段推导）' })
  if (systemClass(sc) || systemClass(attr)) return tierResult('E3', 'system', 'E3-system', { ...baseExtra, why: '系统/调度（字段推导）' })
  if (es === 'user' || es === 'explicit' || prov === 'quote' || prov === 'original' || /^(user|user_quote|user_confirm)$/i.test(sc)) {
    return tierResult('E0', q ? 'verbatim' : 'paraphrase', q ? 'E0-verbatim' : 'E0-paraphrase', {
      ...baseExtra, assumed: true, quoteOk: !!q, why: '字段显示用户原话（写入时未复核 raw）',
    })
  }
  return tierResult('E5', 'none', 'E5-summary', { ...baseExtra, why: '字段不足，按摘要/未核处理' })
}

/** 证据档可读标签（不把 E5 叫「有原话」） */
export function evidenceTierLabel(p, opts = {}) {
  const t = isObj(p) && p.tier && p.tierKind ? p : evidenceTierOf(p, opts)
  return t.label || t.tier || '未知'
}

/* ============================================================
 * 断言级证据项与独立支持计数
 * ============================================================ */

function isSubstantiveText(t) {
  const s = String(t || '').trim()
  if (!s) return false
  if (looksLikeCodeOrDoc(s)) return false
  if (META_ASSERTION_RE.test(s)) return false
  if (/^【[^】]{1,12}】$/.test(s)) return false
  return true
}

/** 一张卡的实质断言（优先已落盘 assertions[]；旧卡读时懒拆，不写库） */
export function substantiveAssertionsOf(card) {
  if (!isObj(card)) return []
  if (Array.isArray(card.assertions) && card.assertions.length) {
    const out = []
    for (let i = 0; i < card.assertions.length; i++) {
      const a = card.assertions[i]
      const text = String((a && (a.text || a)) || '').trim()
      if (!isSubstantiveText(text)) continue
      out.push({
        aid: String((a && a.aid) || ('a' + (i + 1))),
        text,
        state: String((a && a.state) || 'active'),
        hasStored: true,
        raw: a,
      })
    }
    return out
  }
  const built = buildAssertions(String(card.text || ''))
  return built.filter((a) => isSubstantiveText(a.text)).map((a) => ({
    aid: a.aid, text: a.text, state: String(a.state || 'active'), hasStored: false, raw: a,
  }))
}

export function isAssertionStale(a) {
  const s = String((a && a.state) || 'active')
  return s === 'stale' || s === 'retracted'
}

export function isProtectedCard(p) {
  if (!isObj(p)) return false
  if (p.rule === true || p.pinned === true) return true
  if (PROTECTED_CARD_KINDS.includes(String(p.kind || ''))) return true
  return false
}

/** 断言文本 / 全部卡文 + 标题（给覆盖判定与数字闸用） */
function fullTextOf(p) { return String((p && p.title) || '') + ' ' + String((p && p.text) || '') }

function contentBigrams(s) {
  const x = normText(s)
  const out = new Set()
  for (let i = 0; i < x.length - 1; i++) {
    const b = x[i] + x[i + 1]
    if (/^[0-9]+$/.test(b)) continue
    out.add(b)
  }
  return out
}

function coverageOf(oldText, newText) {
  const a = normText(oldText)
  const b = normText(newText)
  if (!a || !b) return 0
  if (b.includes(a)) return 1
  const A = contentBigrams(a)
  const B = contentBigrams(b)
  if (!A.size) return 0
  let hit = 0
  for (const g of A) if (B.has(g)) hit++
  return hit / A.size
}

/** H198/P0-02 同逻辑：旧卡有 ≥2 个数字而新卡没覆盖全 → 不允许整卡盖（#970 的 216/11/7 仍真）。 */
export function partialSupersedeReason(oldCard, newCard) {
  if (!oldCard || !newCard) return ''
  if (['promise', 'taboo', 'rule', 'setting'].includes(String(oldCard.kind || ''))) return ''
  const cleanDate = (s) => String(s || '').replace(/\d{4}[-/年]\d{1,2}(?:[-/月]\d{1,2}日?)?/g, ' ').replace(/\d{1,2}月\d{1,2}日?/g, ' ')
  const text = cleanDate(fullTextOf(oldCard))
  const nums = [...new Set([...text.matchAll(/\d+(?:\.\d+)?/g)].map((m) => m[0]))].filter((n) => !(n.length === 4 && Number(n) >= 1900 && Number(n) <= 2099))
  if (nums.length < 2) return ''
  const nt = cleanDate(fullTextOf(newCard))
  const missing = nums.filter((n) => !nt.includes(n))
  return missing.length ? '旧卡数字未被新卡覆盖: ' + missing.slice(0, 4).join('/') : ''
}

/** 一条断言级证据项（挂断言，不新建库；不复制正文全文，只存 span/quote + hash）。 */
export function evidenceItemOf(p, opts = {}) {
  const c = isObj(p) ? p : {}
  const ti = opts.tierInfo && opts.tierInfo.tier ? opts.tierInfo : evidenceTierOf(c, opts)
  const ref = primaryRefOf(c)
  let raw = isObj(opts.raw) ? opts.raw : null
  if (!raw && typeof opts.rawOf === 'function' && ref) {
    try { raw = opts.rawOf(ref) || null } catch { raw = null }
  }
  const rawText = raw ? String(raw.text || '') : ''
  const q = String((ref && ref.quote) || c.sourceQuote || (opts.quote || '')).trim()
  const qm = rawText && q ? quoteMatch(rawText, q) : { exact: false, norm: false, offset: -1 }
  const offset = qm.exact ? qm.offset : -1
  const speaker = raw ? String(raw.who || '') : (ref && ref.self ? 'memory' : (ti.auto ? 'auto-extract' : 'unknown'))
  const evId = ref
    ? `${ref.file}#L${Number(ref.line) || 0}:${speaker}:${offset}-${qm.exact ? q.length : 0}`
    : `card:${Number(c.id) || 0}:${ti.tierKind || ti.tier || 'none'}`
  const mode = String(c.assertionMode || opts.assertionMode || 'statement')
  const sc = String(c.sourceClass || opts.sourceClass || '')
  const item = {
    evId,
    kind: ti.kind,
    tier: ti.tier,
    tierKind: ti.tierKind,
    support: SUPPORT_KINDS.includes(String(opts.support || '')) ? String(opts.support) : 'supports',
    assertionMode: mode,
    sourceClass: sc,
    raw: raw ? {
      file: ref ? ref.file : null,
      line: ref ? Number(ref.line) || 0 : null,
      who: String(raw.who || ''),
      sourceKind: String((raw.source && raw.source.kind) || raw.attribution || ''),
      hash: String(raw.hash || ''),
      at: Number(raw.at) || 0,
    } : null,
    span: qm.exact && rawText ? { offset, length: q.length, quote: q, hash: 'sha1:' + sha1(q).slice(0, 12) } : null,
    observedAt: ti.tier === 'E0' && raw && Number(raw.at) ? Number(raw.at) : null,
    extractor: String(c.writer || (ti.auto ? 'auto-extract' : (ref ? 'main' : 'legacy'))),
    verifiedAt: 0,
    rawHashOk: raw ? true : null,
    quoteOk: !!qm.exact,
    independentSupport: ti.independentSupport,
    countsAsUserFactSupport: ti.countsAsUserFactSupport,
  }
  if (opts.aid) item.aid = String(opts.aid)
  return item
}

/**
 * 一张卡的全部断言级证据项。
 * 新卡：assertions[].evidence 已落盘；旧卡：读时按主证据生成一份（E5 摘要也生成，但 independentSupport=0）。
 */
export function evidenceItemsOf(p, opts = {}) {
  const c = isObj(p) ? p : {}
  const as = substantiveAssertionsOf(c)
  const out = []
  // 1) 已落盘的断言级证据项（新卡）
  if (Array.isArray(c.assertions) && c.assertions.length) {
    for (const a of c.assertions) {
      if (!a || !Array.isArray(a.evidence)) continue
      const at = String(a.text || '').trim()
      if (!isSubstantiveText(at)) continue
      for (const it of a.evidence) {
        if (!isObj(it)) continue
        out.push({ ...it, aid: String((a && a.aid) || it.aid || '') })
      }
    }
  }
  if (out.length) {
    const seen = new Set()
    return out.filter((it) => {
      const k = String(it.evId || '') + '|' + String(it.aid || '') + '|' + String(it.support || '')
      if (seen.has(k)) return false
      seen.add(k)
      return true
    })
  }
  // 2) 读时派生：每句挂同一条主证据（same evId → 只算 1 个 witness）
  const ti = evidenceTierOf(c, opts)
  for (const a of as) {
    out.push(evidenceItemOf(c, { ...opts, tierInfo: ti, aid: a.aid }))
  }
  return out
}

/** 独立支持计数：E5 永远 0；同一 evId 只算 1 个 witness；不按条数投票。 */
export function countIndependentSupport(x, opts = {}) {
  let items = []
  if (Array.isArray(x)) items = x
  else if (isObj(x)) {
    items = Array.isArray(x.evidence) && x.evidence.length && x.evidence.every(isObj)
      ? x.evidence
      : evidenceItemsOf(x, opts)
  }
  const seen = new Set()
  let hard = 0, soft = 0, external = 0, relay = 0, assistant = 0, system = 0, echo = 0, inference = 0, refutes = 0, undercuts = 0, qualifies = 0
  for (const it of items) {
    if (!isObj(it)) continue
    const sup = String(it.support || 'supports')
    if (sup === 'refutes') { refutes++; continue }
    if (sup === 'undercuts') { undercuts++; continue }
    if (sup === 'qualifies') { qualifies++; continue }
    const key = String(it.evId || '') || (`${it.raw && it.raw.file}:${it.raw && it.raw.line}`)
    if (key && seen.has(key)) continue
    if (key) seen.add(key)
    const tier = String(it.tier || 'E5')
    const kind = String(it.kind || 'none')
    if (tier === 'E0') {
      if (kind === 'verbatim') hard += 1
      else soft += 0.5
    } else if (tier === 'E1') relay++
    else if (tier === 'E2') assistant++
    else if (tier === 'E3') system++
    else if (tier === 'E4') external++
    else if (tier === 'E5') { if (kind === 'inference') inference++; else echo++ }
  }
  return {
    hard: Math.round(hard * 100) / 100,
    soft: Math.round(soft * 100) / 100,
    hardTotal: Math.round((hard + soft) * 100) / 100,
    external, relay, assistant, system, echo, inference, refutes, undercuts, qualifies,
    witnesses: hard + (soft > 0 ? 1 : 0),
    eligibleForUserFact: hard >= 1,
    note: 'E5 回写/摘要/推断不计独立支持；同 evId 只算 1 个 witness',
  }
}

/** 新卡写入时挂：卡级 evidenceTier/evidenceTierKind + 每条断言 .evidence[]（不复制正文）。 */
export function attachNewCardEvidence(card) {
  if (!isObj(card)) return card
  const ti = evidenceTierOf(card)
  card.evidenceTier = ti.tier
  card.evidenceTierKind = ti.tierKind
  card.evidenceTierLabel = ti.label
  if (!Array.isArray(card.assertions) || !card.assertions.length) return card
  for (const a of card.assertions) {
    if (!isObj(a)) continue
    if (Array.isArray(a.evidence) && a.evidence.length) continue
    const it = evidenceItemOf(card, { tierInfo: ti, aid: a.aid || null })
    it.assertionMode = String(card.assertionMode || it.assertionMode || 'statement')
    a.evidence = [it]
  }
  return card
}

/* ============================================================
 * 整卡 supersede 闸：仅全卡实质断言 stale 才写
 * ============================================================ */

function matchAssertionByText(as, text) {
  const t = normText(text)
  if (!t) return null
  for (const a of as) {
    const at = normText(a.text)
    if (!at) continue
    if (at === t || at.includes(t) || t.includes(at)) return a
  }
  return null
}

/** 把命中的断言标 stale（只动已落盘的 assertions[]；旧卡不物化；兄弟句不动）。 */
export function markAssertionsStale(card, aids, meta = {}) {
  if (!isObj(card) || !Array.isArray(card.assertions) || !card.assertions.length) return []
  const set = new Set((Array.isArray(aids) ? aids : []).map(String))
  const at = Number(meta.at) || Date.now()
  const newId = Number(meta.newId) || 0
  const out = []
  for (const a of card.assertions) {
    if (!isObj(a) || !set.has(String(a.aid))) continue
    a.state = 'stale'
    a.stateAt = at
    a.supersededBy = { aid: null, cardId: newId, at, why: String(meta.why || 'changed').slice(0, 120) }
    if (Number(meta.validUntil) > 0) a.validUntil = Number(meta.validUntil)
    if (meta.needsReview) a.needsReview = { at, fromId: newId, reason: 'changed', why: String(meta.why || '').slice(0, 120) }
    out.push(String(a.aid))
  }
  return out
}

/**
 * 整卡失效闸。
 *
 * 返回：
 *   allow: 是否允许写卡级 supersededBy/validUntil（= 全卡实质断言 stale）
 *   action: 允许→L6；只命中部分→L5；只有候选→L2
 *   staleAids: 允许/手工场景真正该标 stale 的断言（partial-numbers 时为空：数字仍真）
 *   partial: 该走「部分失效 + needsReview」，绝不整卡盖
 *
 * mode:
 *   'manual'  显式 supersedes（用户/主模型明确动作；测试/人工）
 *   'auto'    DSH_CONFLICT_AUTO=1 旧自动冲突路径
 *   'factKey' 同 factKey 自动更新路径
 */
export function cardSupersedeGate(oldCard, newCard, opts = {}) {
  const mode = ['manual', 'auto', 'factKey'].includes(String(opts.mode || '')) ? String(opts.mode) : 'manual'
  const now = Number(opts.now) || Date.now()
  const nw = isObj(newCard) ? newCard : { id: Number(opts.newId) || 0, title: '', text: '' }
  const newId = Number(opts.newId != null ? opts.newId : nw.id) || 0
  const oldId = Number(oldCard && oldCard.id) || 0
  const as = substantiveAssertionsOf(oldCard)
  const fail = (reason, extra = {}) => ({
    allow: false, action: extra.action || 'L2', reason,
    allSubstantiveStale: false, substantiveCount: as.length,
    staleAids: [], remainingAids: as.map((a) => a.aid),
    coveredAids: [], targetAids: [],
    partial: extra.partial === true,
    partialReason: String(extra.partialReason || ''),
    protectedCard: isProtectedCard(oldCard),
    mode, oldId, newId,
    why: String(extra.why || reason),
  })
  if (!isObj(oldCard) || !as.length) return fail('no-substantive-assertion', { action: 'L2', partial: false, why: '没有可判定的实质断言，不整卡盖' })

  const protectedCard = isProtectedCard(oldCard)
  const newText = fullTextOf(nw)
  const staleSet = new Set(as.filter(isAssertionStale).map((a) => a.aid))
  const targetAids = []
  if (opts.targetAid) targetAids.push(String(opts.targetAid))
  if (opts.matchedText) {
    const hit = matchAssertionByText(as, opts.matchedText)
    if (hit) targetAids.push(hit.aid)
  }
  if (!targetAids.length && as.length === 1) targetAids.push(as[0].aid)
  for (const aid of targetAids) staleSet.add(aid)

  const covered = as.filter((a) => coverageOf(a.text, newText) >= 0.66).map((a) => a.aid)
  const allowCovered = mode === 'manual' || opts.allowCovered === true
  if (allowCovered) for (const aid of covered) staleSet.add(aid)
  if (opts.forceAllStale === true && mode === 'manual') for (const a of as) staleSet.add(a.aid)

  const allStale = as.every((a) => staleSet.has(a.aid))
  const partialReason = partialSupersedeReason(oldCard, nw)

  let reason = ''
  let allow = false
  if (protectedCard && mode !== 'manual') reason = 'protected-card'
  else if ((mode === 'auto' || mode === 'factKey') && as.length > 1 && allStale) reason = 'auto-card-level-closed'
  else if (partialReason) reason = 'partial-numbers'
  else if (!allStale) reason = 'not-all-stale'
  else { allow = true; reason = mode === 'manual' ? 'manual-all-stale' : 'all-stale' }

  let writeStaleAids = []
  if (allow) writeStaleAids = [...staleSet]
  else if (mode === 'manual' && reason === 'not-all-stale' && !protectedCard) writeStaleAids = [...staleSet]
  // partial-numbers：旧数字仍真，不标断言 stale（#970 的 216/11/7 还能答）
  if (reason === 'partial-numbers') writeStaleAids = []

  const partial = !allow && (reason === 'not-all-stale' || reason === 'partial-numbers' || (staleSet.size > 0 && reason !== 'protected-card' && reason !== 'auto-card-level-closed'))
  return {
    allow,
    action: allow ? 'L6' : (writeStaleAids.length || staleSet.size ? 'L5' : 'L2'),
    reason,
    allSubstantiveStale: allow,
    substantiveCount: as.length,
    staleAids: writeStaleAids,
    remainingAids: as.filter((a) => !staleSet.has(a.aid)).map((a) => a.aid),
    coveredAids: covered,
    targetAids,
    partial,
    partialReason,
    protectedCard,
    mode, oldId, newId,
    wouldWriteCardSupersede: allow,
    wouldWriteAssertions: writeStaleAids,
    why: allow
      ? (mode === 'manual' ? '全卡实质断言 stale（人工显式）' : '全卡实质断言 stale')
      : (reason === 'not-all-stale' ? '未全旧：只允许命中句/部分失效，不写卡级 supersededBy'
        : reason === 'partial-numbers' ? '旧卡还有数字未被覆盖：不整卡盖（只 partialStaleBy + needsReview）'
          : reason === 'protected-card' ? '保护类型（规矩/承诺/禁区/设定）：自动路径不碰'
            : reason === 'auto-card-level-closed' ? '自动整卡级（L6）关闭：多句卡不写卡级 supersededBy'
              : reason),
  }
}

/** 把整卡失效字段写到旧卡（调用方负责写盘；不删正文、不动 raw）。 */
export function applyCardSupersedeFields(oldCard, gate, newCard, opts = {}) {
  if (!isObj(oldCard) || !gate || !gate.allow) return { changed: false, staleAids: [] }
  const now = Number(opts.now) || Date.now()
  const newId = Number(gate.newId || (newCard && newCard.id)) || 0
  const nf = Number(newCard && (newCard.validFrom != null ? newCard.validFrom : newCard.born)) || 0
  const until = nf > 0 && nf <= now ? nf : now
  oldCard.prevSupersededBy = oldCard.supersededBy ?? null
  oldCard.supersededBy = newId
  oldCard.supersededAt = now
  if (!(Number(oldCard.validUntil) > 0)) oldCard.validUntil = until
  if (oldCard.needsReview === undefined) oldCard.needsReview = null
  const staleAids = markAssertionsStale(oldCard, gate.staleAids, {
    at: now, newId, validUntil: oldCard.validUntil, why: opts.why || 'changed',
  })
  return { changed: true, staleAids, validUntil: oldCard.validUntil }
}

/* ============================================================
 * 击败因子 F1–F7 与 beliefEval
 * ============================================================ */

function sharedContentChars(a, b) {
  const stop = new Set('的了是我你他她它在有和就不都很也这那个么啊吧呢嘛呗一上下里外中把被给对让还再又才只没别能会太想该要需长得着过起去来说做搞弄'.split(''))
  const A = new Set([...String(a || '').replace(/[^\u4e00-\u9fa5]/g, '')].filter((ch) => !stop.has(ch)))
  const B = new Set([...String(b || '').replace(/[^\u4e00-\u9fa5]/g, '')].filter((ch) => !stop.has(ch)))
  let n = 0
  for (const ch of A) if (B.has(ch)) n++
  return n
}

function explicitChangeWord(text) { return CHANGE_WORD_RE.test(String(text || '')) }
function explicitTimeMarker(text) { return TIME_MARKER_RE.test(String(text || '')) }
function planOnly(text) { return PLAN_ONLY_RE.test(String(text || '')) }
function questionLike(text) { return QUESTION_RE.test(String(text || '').trim()) }
function ruleLike(text) { return RULE_LIKE_RE.test(String(text || '')) }
function angerLike(text) { return ANGER_LIKE_RE.test(String(text || '')) }

/** 把卡 / 证据项 / 简化对象统一成比较用的 claim。 */
export function normalizeClaim(x, opts = {}) {
  const c = isObj(x) ? x : {}
  const isCardLike = isObj(c.evidenceRef) || Array.isArray(c.assertions) || c.writer || c.provenance || c.sourceClass

  let tier = String(c.tier || '')
  let evidenceKind = String(c.evidenceKind || c.kindEvidence || '')
  let tierKind = String(c.tierKind || '')
  let rawWho = String(c.rawWho || '')
  let rawText = String(c.rawText || '')
  let quote = String(c.quote || c.sourceQuote || '')
  let auto = c.auto === true || c.writer === 'auto-extract'
  let raw = isObj(c.raw) ? c.raw : null

  if (!raw && typeof opts.rawOf === 'function') {
    const ref = primaryRefOf(c)
    if (ref) { try { raw = opts.rawOf(ref) || null } catch { raw = null } }
  }
  if (raw) {
    rawWho = String(raw.who || rawWho || '')
    rawText = String(raw.text || rawText || '')
  }

  if (!tier) {
    if (isCardLike) {
      const ti = evidenceTierOf(c, raw !== null || typeof opts.rawOf === 'function' ? { raw } : {})
      tier = ti.tier; evidenceKind = evidenceKind || ti.kind; tierKind = tierKind || ti.tierKind
      rawWho = rawWho || ti.rawWho
      if (!quote) quote = String((primaryRefOf(c) && primaryRefOf(c).quote) || c.sourceQuote || '')
      auto = auto || ti.auto
      if (!raw && ti.raw) raw = ti.raw
    } else if (raw && rawWho) {
      // 简化证据对象：按 raw who + quote 算档
      if (rawWho === 'memory') { tier = 'E5'; evidenceKind = 'echo'; tierKind = 'E5-echo' }
      else if (rawWho === 'me' || rawWho === 'assistant') { tier = 'E2'; evidenceKind = 'assistant'; tierKind = 'E2-assistant' }
      else if (['system', 'agent', 'schedule', 'subagent', 'runtime'].includes(rawWho)) { tier = 'E3'; evidenceKind = 'system'; tierKind = 'E3-system' }
      else if (rawWho === 'user') {
        if (auto) { tier = 'E5'; evidenceKind = 'inference'; tierKind = 'E5-inference' }
        else {
          const qm = quote ? quoteMatch(rawText, quote) : { exact: false, norm: false }
          if (quote && qm.exact) { tier = 'E0'; evidenceKind = 'verbatim'; tierKind = 'E0-verbatim' }
          else if (quote && qm.norm) { tier = 'E0'; evidenceKind = 'paraphrase'; tierKind = 'E0-paraphrase' }
          else if (!quote || qm.exact === false && rawText.includes(quote)) { tier = 'E0'; evidenceKind = 'paraphrase'; tierKind = 'E0-paraphrase' }
          else { tier = 'E5'; evidenceKind = 'none'; tierKind = 'broken' }
        }
      } else { tier = 'E5'; evidenceKind = 'none'; tierKind = 'broken' }
    } else {
      tier = 'E5'; evidenceKind = 'none'; tierKind = 'E5-summary'
    }
  }
  if (!evidenceKind) {
    if (tier === 'E0') evidenceKind = quote && rawText && rawText.includes(quote) ? 'verbatim' : 'paraphrase'
    else if (tier === 'E1') evidenceKind = 'relay'
    else if (tier === 'E2') evidenceKind = 'assistant'
    else if (tier === 'E3') evidenceKind = 'system'
    else if (tier === 'E4') evidenceKind = 'external'
    else if (tier === 'E5') evidenceKind = auto ? 'inference' : 'none'
  }
  if (!tierKind) tierKind = tier + '-' + (evidenceKind === 'none' ? 'summary' : evidenceKind)

  const text = String(c.claimText || c.text || c.title || '')
  const mode = String(c.assertionMode || 'statement')
  const cardKind = String(c.cardKind || (['fact', 'preference', 'feeling', 'promise', 'taboo', 'setting', 'profile', 'self', 'insight', 'event'].includes(String(c.kind || '')) && !c.tier ? c.kind : '') || 'fact')
  const eventAt = Number(c.eventAt != null ? c.eventAt : (c.validFrom != null ? c.validFrom : (c.bornEstimated ? 0 : c.born))) || 0
  let learnedAt = Number(c.learnedAt) || 0
  if (!learnedAt && tier === 'E0' && rawWho === 'user' && raw && Number(raw.at)) learnedAt = Number(raw.at)
  const confirmed = c.confirmed === true || Number(c.verifiedAt) > 0 || Number(c.confirmedAt) > 0
  const pinned = c.pinned === true || c.rule === true
  const protectedClaim = pinned || PROTECTED_KINDS.includes(cardKind)
  const change = c.explicitChange != null ? !!c.explicitChange : explicitChangeWord(text)
  const timeMark = c.timeMarker != null ? !!c.timeMarker : explicitTimeMarker(text)
  const support = c.support ? countIndependentSupport([c]) : null

  return {
    raw: c,
    tier, evidenceKind, tierKind,
    tierLabel: TIER_KIND_LABEL[tierKind] || tier,
    text, mode, cardKind,
    factKey: String(c.factKey || '').trim(),
    object: String(c.object || '').trim(),
    subject: String(c.subject || '').trim(),
    predicate: String(c.predicate || '').trim(),
    scope: String(c.scope || '').trim(),
    rawWho, rawText, quote,
    rawChecked: !!(raw || typeof opts.rawOf === 'function' || Object.prototype.hasOwnProperty.call(c, 'raw')),
    auto: auto || tier === 'E5' && evidenceKind === 'inference',
    writer: String(c.writer || ''),
    eventAt, learnedAt,
    timeKnown: eventAt > 0 || learnedAt > 0,
    timeMarker: timeMark,
    confirmed, pinned, protectedClaim,
    explicitChange: change,
    planOnly: planOnly(text),
    question: questionLike(text) || mode === 'question',
    ruleLike: ruleLike(text) || mode === 'rule',
    angerLike: angerLike(text) || mode === 'anger',
    quoteMode: mode === 'quote',
    support: support || { hardTotal: tier === 'E0' ? 1 : 0, eligibleForUserFact: tier === 'E0', witnesses: tier === 'E0' ? 1 : 0 },
    cardId: Number(c.cardId != null ? c.cardId : c.id) || 0,
    aid: String(c.aid || ''),
  }
}

/** F4 范围：一次事件/例外 vs 习惯/总括 → qualifies，不 stale。 */
function scopeQualifies(N, O) {
  if (N.scope && O.scope) return N.scope !== O.scope
  const onceNew = /昨天|那次|那天|一次|那顿|这回|这次|偶尔|昨天.*了/.test(N.text)
  const habitOld = /总是|从来|一直|每次|习惯|再也不|从不|永远/.test(O.text)
  // 一次事件 vs 旧状态/习惯：一律先走 qualifies（不标旧句假）；有 factKey 或显式变更词才算状态更新。
  if (onceNew && !N.explicitChange && !N.factKey) return true
  return onceNew && habitOld && !N.explicitChange
}

/** 对象关系：same / different / qualifies / unknown。 */
export function objectRelation(N, O, opts = {}) {
  if (opts.sameObject === false) return 'different'
  if (opts.sameObject === true) return 'same'
  if (N.factKey && O.factKey) return normFact(N.factKey) === normFact(O.factKey) ? 'same' : 'different'
  if (N.object && O.object) return normFact(N.object) === normFact(O.object) ? 'same' : 'different'
  if (scopeQualifies(N, O)) return 'qualifies'
  if (opts.oldCard && opts.newCard) {
    let r = null
    try { r = conflictBetween(opts.newCard, opts.oldCard) } catch {}
    if (r && r.conflict) return 'same'
    const cov = coverageOf(O.text, N.text)
    if (cov >= 0.66) return 'same'
    return 'unknown'
  }
  if (N.relation && ['same', 'different', 'qualifies', 'unknown'].includes(N.relation)) return N.relation
  const shared = sharedContentChars(N.text, O.text)
  if (shared >= 2) return 'same'
  return 'unknown'
}

/**
 * 击败因子 F1–F7（纯解释，不单独决定胜负；胜负由 beliefEval 的规则顺序决定）。
 * 返回 [{id, winner:'new'|'old'|'tie'|'unresolved', why}]
 */
export function defeatFactors(newClaim, oldClaim, opts = {}) {
  const N = newClaim && newClaim.tier ? newClaim : normalizeClaim(newClaim, opts)
  const O = oldClaim && oldClaim.tier ? oldClaim : normalizeClaim(oldClaim, opts)
  const out = []
  const rank = { E0: 5, E1: 3, E4: 2, E2: 1, E3: 0, E5: 0 }
  const rn = rank[N.tier] == null ? 0 : rank[N.tier]
  const ro = rank[O.tier] == null ? 0 : rank[O.tier]

  // F1 来源权威（来源 × 用户事实）
  out.push({ id: 'F1', winner: rn > ro ? 'new' : rn < ro ? 'old' : 'tie', why: `来源权威 ${N.tier} vs ${O.tier}` })

  // F2 断言模式：显式变更 > 计划/假设/气话/引用/规则/问句
  const newModeOk = !N.planOnly && !N.question && !N.ruleLike && !N.angerLike && !N.quoteMode && ['change', 'statement'].includes(N.mode)
  const newExplicit = newModeOk && (N.mode === 'change' || N.explicitChange)
  if (N.planOnly) out.push({ id: 'F2', winner: 'old', why: '新说法只是计划/打算，不算已落地' })
  else if (N.question) out.push({ id: 'F2', winner: 'old', why: '新说法是问句，不是断言' })
  else if (N.ruleLike) out.push({ id: 'F2', winner: 'old', why: '新说法是规则/禁令，不当事实改口' })
  else if (N.angerLike) out.push({ id: 'F2', winner: 'old', why: '新说法像气话，需后续确认' })
  else if (N.quoteMode) out.push({ id: 'F2', winner: 'old', why: '新说法是引用，不是本人断言' })
  else if (!newExplicit) out.push({ id: 'F2', winner: 'tie', why: '新句没有显式变更词：只作候选，不击败' })
  else out.push({ id: 'F2', winner: 'new', why: '新句是显式变更/陈述' })

  // F3 直接性：当事原话 > 转述 > 外部 > 推断/回写
  out.push({ id: 'F3', winner: rn > ro ? 'new' : rn < ro ? 'old' : 'tie', why: `直接性 ${N.tier} vs ${O.tier}` })

  // F4 具体性与范围
  const rel = objectRelation(N, O, opts)
  if (rel === 'different') out.push({ id: 'F4', winner: 'tie', why: '对象/谓词不同：不冲突' })
  else if (rel === 'qualifies') out.push({ id: 'F4', winner: 'old', why: '范围不同（一次事件/习惯）：只能 qualifies，不 stale' })
  else if (rel === 'unknown') out.push({ id: 'F4', winner: 'unresolved', why: '对象/范围判不清：不击败' })
  else out.push({ id: 'F4', winner: 'tie', why: '同对象同范围' })

  // F5 时间可靠度与顺序
  const oT = O.eventAt || O.learnedAt || 0
  const nT = N.eventAt || N.learnedAt || 0
  if (oT && nT) out.push({ id: 'F5', winner: nT > oT ? 'new' : nT < oT ? 'old' : 'unresolved', why: nT > oT ? '新证据更晚' : nT < oT ? '旧证据更晚：不判新胜' : '同一时序' })
  else if (N.timeMarker) out.push({ id: 'F5', winner: 'new', why: '新句有明确时间标记（现在/已经/后来/不再）' })
  else out.push({ id: 'F5', winner: 'unresolved', why: '时间不可判（不用估的 born）：不击败' })

  // F6 确认/稳固度
  if (O.confirmed || O.pinned) {
    if (newExplicit && N.tier === 'E0') out.push({ id: 'F6', winner: 'new', why: '旧断言确认/钉住过，但新证据是明确 E0 变更（更高门槛）' })
    else out.push({ id: 'F6', winner: 'old', why: '旧断言确认/钉住过，新句不够明确：只候选' })
  } else out.push({ id: 'F6', winner: 'tie', why: '旧断言未确认/未钉住' })

  // F7 独立/冗余
  const nh = Number(N.support && (N.support.hardTotal != null ? N.support.hardTotal : N.support.hard)) || 0
  const oh = Number(O.support && (O.support.hardTotal != null ? O.support.hardTotal : O.support.hard)) || 0
  if (N.tier === 'E5') out.push({ id: 'F7', winner: 'old', why: 'E5 回写/摘要/推断：零独立支持，不能击败任何 E0' })
  else if (nh > oh) out.push({ id: 'F7', winner: 'new', why: `独立硬支持 ${nh} vs ${oh}` })
  else if (oh > nh) out.push({ id: 'F7', winner: 'old', why: `独立硬支持 ${nh} vs ${oh}` })
  else out.push({ id: 'F7', winner: 'tie', why: '独立支持相当；不按来源条数投票' })

  return out
}

/**
 * 自动 REVISE 的八道门 G0–G7（10 §3.3，宁苛勿松）。
 * 返回 { pass, gates:[{id, ok, why}], failed:[...], funnel }
 */
export function reviseGates(input, opts = {}) {
  const N = input && input.newEv ? (input.newEv.tier ? input.newEv : normalizeClaim(input.newEv, opts)) : normalizeClaim(input || {}, opts)
  const O = input && input.oldClaim ? (input.oldClaim.tier ? input.oldClaim : normalizeClaim(input.oldClaim, opts)) : normalizeClaim({}, opts)
  const now = Number(opts.now) || Date.now()
  const oldCard = opts.oldCard || null
  const newCard = opts.newCard || null
  const as = oldCard ? substantiveAssertionsOf(oldCard) : []
  const rel = objectRelation(N, O, { oldCard, newCard, sameObject: opts.sameObject })
  const targetAid = String(opts.targetAid || N.aid || O.aid || '')
  const matchedAid = targetAid || (as.length === 1 ? as[0].aid : '')
  const allStale = opts.allSubstantiveStale != null ? !!opts.allSubstantiveStale : (as.length > 0 && as.every(isAssertionStale))
  const oT = O.eventAt || O.learnedAt || 0
  const nT = N.eventAt || N.learnedAt || 0
  const nonTargetStale = as.filter((a) => !matchedAid || a.aid !== matchedAid)
  const gates = []

  // G0 来源：新证据是 E0（本轮真人 who:user、非自动、非转贴/引用、quote 逐字命中）
  {
    const ok = N.tier === 'E0' && N.evidenceKind === 'verbatim' && N.rawWho === 'user' && !N.auto && !N.planOnly &&
      !!N.rawText && !!N.quote && N.rawText.includes(N.quote) && N.quote.length >= 2 &&
      !/^(external_event|relay|other_ai|assistant_report|material|file)$/i.test(String(N.raw && N.raw.sourceClass || ''))
    let why = ''
    if (N.tier !== 'E0') why = '新证据不是 E0（' + N.tier + '）'
    else if (N.evidenceKind !== 'verbatim') why = '不是逐字原话（' + N.evidenceKind + '）'
    else if (N.rawWho !== 'user') why = 'raw 不是 who=user'
    else if (N.auto) why = '自动抽取不能单独触发 REVISE'
    else if (!N.rawText || !N.quote || !N.rawText.includes(N.quote)) why = 'quote 未在 raw 原话里逐字命中'
    gates.push({ id: 'G0', ok: !!ok, why: ok ? 'E0 真人原话、quote 逐字命中、非自动' : why })
  }

  // G1 断言与模式：显式变更、同对象、≤60 字、非问句/排比/引用/规则/计划/气话
  {
    const lenOk = cpLen(N.text) <= 60
    const changed = N.mode === 'change' || N.explicitChange
    const ok = changed && lenOk && !N.planOnly && !N.question && !N.ruleLike && !N.angerLike && !N.quoteMode &&
      ['change', 'statement'].includes(N.mode) && !/不是.{0,12}而是/.test(N.text)
    let why = ''
    if (N.planOnly) why = '新说法只是计划/打算'
    else if (N.question) why = '新说法是问句/反问'
    else if (N.ruleLike) why = '新说法是规则/禁令（G1 要求非规则）'
    else if (N.angerLike) why = '新说法像气话'
    else if (N.quoteMode) why = '新说法是引用'
    else if (!['change', 'statement'].includes(N.mode)) why = 'assertionMode=' + N.mode + ' 不是 change/statement'
    else if (!changed) why = '没有显式变更词'
    else if (!lenOk) why = '新断言超过 60 字'
    else if (/不是.{0,12}而是/.test(N.text)) why = '“不是…而是”句式不算改口'
    gates.push({ id: 'G1', ok: !!ok, why: ok ? '显式变更、≤60 字、非问句/规则/计划/气话/引用' : why })
  }

  // G2 时间：旧事件/获知时间可判且早于新；或新句有明确时间标记；不用估的 born
  {
    let ok = false
    let why = ''
    if (oT && nT) {
      ok = nT > oT
      why = ok ? '旧时间可判且早于新证据' : (nT < oT ? '旧证据时间更晚：不判新胜' : '新旧同一时序')
    } else if (N.timeMarker) {
      ok = true; why = '新句有明确时间标记（现在/已经/后来/不再）'
    } else if (O.raw && O.raw.bornEstimated) {
      why = '旧时间只有估的 born，不当序'
    } else if (!oT) {
      why = '旧断言时间不可判（不用估的 born）'
    } else {
      why = '新证据时间不可判'
    }
    gates.push({ id: 'G2', ok, why: ok ? why : why + '：不自动' })
  }

  // G3 对象：同一 factKey / 同实体+同谓词+同对象槽 / 冲突判定的同话题
  {
    const sameEnt = (() => {
      const a = Array.isArray(newCard && newCard.entities) ? newCard.entities.map(String) : []
      const b = Array.isArray(oldCard && oldCard.entities) ? oldCard.entities.map(String) : []
      return a.some((x) => b.includes(x))
    })()
    const ok = rel === 'same' || (N.factKey && O.factKey && normFact(N.factKey) === normFact(O.factKey)) ||
      (sameEnt && (N.predicate && N.predicate === O.predicate) && (N.object && N.object === O.object))
    let why = ''
    if (rel === 'same') why = N.factKey && O.factKey ? '同 factKey' : '同对象/同话题'
    else if (rel === 'different') why = '对象/谓词不同：不拿 A 卡撞 B 卡'
    else if (rel === 'qualifies') why = '范围不同：只能 qualifies'
    else why = '对象槽判不清'
    gates.push({ id: 'G3', ok: !!ok, why: ok ? why : why + '；不自动' })
  }

  // G4 旧断言稳固度：不碰规矩/身份/承诺/禁区/设定；确认过要更明确；整卡依据可疑走隔离
  {
    const oCardKind = oldCard ? String(oldCard.kind || '') : O.cardKind
    const oProtected = oldCard ? isProtectedCard(oldCard) : (O.protectedClaim || PROTECTED_KINDS.includes(oCardKind))
    let ok = true
    let why = '旧断言普通、可被明确 E0 改口'
    if (oProtected) { ok = false; why = '旧断言是规矩/身份/承诺/禁区/设定：自动路径不碰' }
    else if (oldCard && oldCard.quarantined) { ok = false; why = '旧卡隔离/依据可疑：应走隔离/归档，不是 supersede' }
    else if ((O.confirmed || O.pinned) && !(N.explicitChange && N.tier === 'E0')) { ok = false; why = '旧断言确认/钉住过，新句不够明确：只候选' }
    gates.push({ id: 'G4', ok, why: ok ? why : why + '；不自动' })
  }

  // G5 证据质量：span 逐字命中、hash/quote 过、非自动提取、evidenceRef 可解析
  {
    const ok = N.tier === 'E0' && N.evidenceKind === 'verbatim' && N.rawWho === 'user' && !!N.rawText && !!N.quote &&
      N.rawText.includes(N.quote) && N.quote.length >= 2 && !N.auto && N.writer !== 'auto-extract' &&
      !/^(auto-extract|auto)$/i.test(String(N.writer || ''))
    let why = ''
    if (N.auto || N.writer === 'auto-extract') why = '自动提取不能单独触发 REVISE'
    else if (N.tier !== 'E0') why = '证据档不是 E0'
    else if (!N.quote || !N.rawText.includes(N.quote)) why = 'span/quote 不逐字命中'
    else if (N.quote.length < 2) why = 'quote 太短'
    else if (!N.rawText) why = 'evidenceRef 不可解析'
    gates.push({ id: 'G5', ok: !!ok, why: ok ? 'E0 逐字 span 命中；非自动提取' : why + '；不自动' })
  }

  // G6 影响面：只改命中句；兄弟句保持 active；卡级 validUntil 仅全旧；传播 ≤5 一跳
  {
    let ok = true
    let why = '只改命中句；兄弟句保持 active'
    if (as.length > 1 && !matchedAid) { ok = false; why = '多句卡没有定位到命中句' }
    else if (as.length > 1 && !allStale && nonTargetStale.length === 0) { ok = true }
    else if (opts.wouldWriteCardSupersede && !allStale) { ok = false; why = '非全旧却想写卡级 validUntil/supersededBy' }
    else if (opts.propagateCount != null && Number(opts.propagateCount) > 5) { ok = false; why = '传播超过上限 5' }
    else if (opts.wouldStaleAids && Array.isArray(opts.wouldStaleAids) && opts.wouldStaleAids.length > 1 && !allStale) { ok = false; why = '会连带标旧多句' }
    gates.push({ id: 'G6', ok, why: ok ? why : why + '；不自动' })
  }

  // G7 可回滚：revId、before/after、证据 id、门结果、mode、可关开关、回滚演练
  {
    const revId = String(opts.revId || ('rev-' + String(now) + '-' + String(O.cardId || 0) + '-' + String(N.cardId || 0)))
    const ok = opts.rollbackReady !== false && !!revId && opts.noRollback !== true
    gates.push({ id: 'G7', ok, why: ok ? 'revId/before/after/证据/门结果齐全；可秒关回 shadow；回滚演练在' : '缺 revision 记录/回滚路径' })
  }

  const failed = gates.filter((g) => !g.ok).map((g) => g.id)
  const funnel = {}
  for (const g of gates) funnel[g.id] = g.ok
  return { pass: failed.length === 0, gates, failed, funnel, relation: rel, targetAid: matchedAid, allSubstantiveStale: allStale }
}

/**
 * 确定性胜负判定 + 动作分级（10 §3.5）。
 * 默认自动 REVISE 关闭：门全过也只是 `wouldDo:'L5'`，实际 action 仍 L2（候选，0 写入）。
 * opts.autoReviseEnabled 仅供离线推演/单测；planBeliefRevision 永远传 false。
 */
export function beliefEval(newEv, oldClaim, opts = {}) {
  const rawOf = opts.rawOf
  const N = normalizeClaim(newEv, { rawOf })
  const O = normalizeClaim(oldClaim, { rawOf })
  const oldCard = opts.oldCard || (isObj(oldClaim) && (oldClaim.evidenceRef || oldClaim.assertions) ? oldClaim : null)
  const newCard = opts.newCard || (isObj(newEv) && (newEv.evidenceRef || newEv.assertions) ? newEv : null)
  const rel = objectRelation(N, O, { oldCard, newCard, sameObject: opts.sameObject })
  const factors = defeatFactors(N, O, { oldCard, newCard, sameObject: opts.sameObject })
  const base = {
    newTier: N.tier, oldTier: O.tier, newTierKind: N.tierKind, oldTierKind: O.tierKind,
    relation: rel, factors, conflict: false, conflictKind: 'none', gates: [], gatesPass: false,
    blockedGates: [], wouldDo: 'L1', action: 'L1', result: 'record-evidence',
    targetAid: '', cardLevel: false, allSubstantiveStale: false,
    evidenceWho: N.rawWho || '', why: '',
  }
  const done = (patch) => ({ ...base, ...patch })

  // 0) 用户说「你记错了/不是这样」→ undercut（先问清哪句/标存疑），不直接判事实假
  if (opts.undercut === true || (isObj(newEv) && newEv.support === 'undercuts')) {
    return done({ action: 'L4', result: 'undercut', wouldDo: 'L4', conflict: true, conflictKind: 'undercut', why: '用户否定记录/来源：先 undercut + 问清哪句，不直接判事实假' })
  }

  // 0) 去重/自证重放 → L0
  if (normText(N.text) && normText(N.text) === normText(O.text)) {
    return done({ action: 'L0', result: 'duplicate', wouldDo: 'L0', why: '同句重复/同源重放：只记 audit' })
  }
  if (N.tier === 'E5' && N.evidenceKind === 'echo' && O.tier === 'E5') {
    return done({ action: 'L0', result: 'echo-replay', wouldDo: 'L0', why: 'E5 回写/摘要互抄：不算独立证据，不击败' })
  }

  // 1) 对象不同 → 不冲突，最多记证据 L1
  if (rel === 'different') {
    return done({ action: N.tier === 'E5' ? 'L1' : 'L1', result: 'no-conflict', wouldDo: 'L1', conflict: false, why: '对象/谓词不同：不比较、不判改口' })
  }

  // 2) 范围不同（一次事件 vs 习惯）→ L3 qualifies，不 stale
  if (rel === 'qualifies') {
    return done({ action: 'L3', result: 'qualifies', wouldDo: 'L3', conflict: true, conflictKind: 'scope', why: '范围不同：只能 qualifies（限定），不标旧句假' })
  }

  // 3) 新证据非 E0：不能击败 E0；E5/E2/E3/E4 只升候选或记证据
  if (N.tier !== 'E0') {
    if (N.tier === 'E5' || N.tier === 'E2' || N.tier === 'E3') {
      if (N.tier === 'E5' && N.evidenceKind === 'summary' && !opts.tension) {
        return done({ action: 'L1', result: 'record-evidence', wouldDo: 'L1', why: 'E5 摘要：记证据，不改旧断言' })
      }
      return done({ action: 'L2', result: 'unresolved', wouldDo: 'L2', conflict: true, conflictKind: 'low-tier', why: N.tier + ' 不能击败 E0：只加候选/软说' })
    }
    if (N.tier === 'E4' || N.tier === 'E1') {
      if (O.tier === 'E4' || O.tier === 'E1') {
        return done({ action: 'L2', result: 'unresolved', wouldDo: 'L2', conflict: true, conflictKind: 'cross-source', why: '跨来源说法不同：保留双方，答 two/hedge，不写 stale' })
      }
      return done({ action: 'L2', result: 'unresolved', wouldDo: 'L2', conflict: true, conflictKind: 'low-tier', why: N.tier + ' 不能自动覆盖用户 E0：只作候选/补充' })
    }
    return done({ action: 'L2', result: 'unresolved', wouldDo: 'L2', conflict: true, why: '非 E0 来源不能自动改口' })
  }

  // 4) 新是 E0；旧非 E0：可作候选/人工改口，自动仍要旧稳 + 全门；旧 E5 不能反压 E0
  const oldNonE0 = O.tier !== 'E0'

  // 5) 旧确认/钉住 + 新不明确 → 只候选
  if ((O.confirmed || O.pinned) && !N.explicitChange) {
    return done({ action: 'L2', result: 'old-wins', wouldDo: 'L2', conflict: true, conflictKind: 'entrenched', why: '旧断言确认/钉住过，新句不够明确：只候选，等用户确认' })
  }

  // 6) 新句不是显式变更 → 隐式改口候选（L2）；不自动
  if (!N.explicitChange || N.planOnly || N.question || N.ruleLike || N.angerLike || N.quoteMode) {
    return done({ action: 'L2', result: 'unresolved', wouldDo: 'L2', conflict: true, conflictKind: 'implicit', why: '隐式改口/计划/规则/气话/问句：只加候选，不写 stale' })
  }

  // 7) 八道门
  const targetAid = opts.targetAid || (oldCard ? (() => {
    const as = substantiveAssertionsOf(oldCard)
    if (as.length === 1) return as[0].aid
    return ''
  })() : (O.aid || ''))
  const gatesRes = reviseGates(
    { newEv: { ...N, raw: N.raw, rawText: N.rawText, quote: N.quote, rawWho: N.rawWho, tier: N.tier, evidenceKind: N.evidenceKind }, oldClaim: O },
    {
      oldCard, newCard, now: opts.now, targetAid,
      allSubstantiveStale: oldCard ? substantiveAssertionsOf(oldCard).every(isAssertionStale) : false,
      wouldWriteCardSupersede: !!opts.wouldWriteCardSupersede,
      propagateCount: opts.propagateCount,
      rollbackReady: opts.rollbackReady,
      revId: opts.revId,
    },
  )
  const oldAs = oldCard ? substantiveAssertionsOf(oldCard) : []
  const wouldCardLevel = oldAs.length > 0 && oldAs.every(isAssertionStale)
  if (!gatesRes.pass) {
    return done({
      action: 'L2', result: 'unresolved', wouldDo: 'L2', conflict: true, conflictKind: oldNonE0 ? 'cross-tier' : 'gated',
      gates: gatesRes.gates, gatesPass: false, blockedGates: gatesRes.failed,
      relation: gatesRes.relation, targetAid: gatesRes.targetAid, allSubstantiveStale: gatesRes.allSubstantiveStale,
      why: '八道门未全过（缺 ' + gatesRes.failed.join('/') + '）：只加候选/人工确认',
    })
  }
  const shadowWant = wouldCardLevel ? 'L6' : 'L5'
  if (opts.autoReviseEnabled === true && AUTO_REVISE_ENABLED) {
    return done({
      action: shadowWant, result: 'revise', wouldDo: shadowWant, conflict: true, conflictKind: oldNonE0 ? 'cross-tier' : 'explicit-change',
      gates: gatesRes.gates, gatesPass: true, relation: gatesRes.relation, targetAid: gatesRes.targetAid,
      allSubstantiveStale: gatesRes.allSubstantiveStale, cardLevel: shadowWant === 'L6',
      why: 'E0 显式变更 + 八道门全过：按断言级改口（只 stale 命中句）',
    })
  }
  return done({
    action: 'L2', result: 'would-revise', wouldDo: shadowWant, conflict: true, conflictKind: oldNonE0 ? 'cross-tier' : 'explicit-change',
    gates: gatesRes.gates, gatesPass: true, relation: gatesRes.relation, targetAid: gatesRes.targetAid,
    allSubstantiveStale: gatesRes.allSubstantiveStale, cardLevel: shadowWant === 'L6',
    why: '八道门全过，但自动 REVISE 关闭：只记 shadow 候选（wouldDo=' + shadowWant + '），0 写入',
  })
}

/* ============================================================
 * Shadow 自动改口：0 写入
 * ============================================================ */

/** 开关口径：默认 shadow；即使 env 写 auto，也降级 shadow（自动改口未过门槛）。 */
export function beliefMode(env = process.env) {
  const raw = String((env && (env.DSH_BELIEF_MODE ?? env.C2_BELIEF_MODE)) ?? '').trim().toLowerCase()
  const legacy = String((env && env.DSH_CONFLICT_AUTO) ?? '').trim().toLowerCase()
  let requested = 'shadow'
  if (raw) requested = raw
  else if (['0', 'off', 'false', 'no'].includes(legacy)) requested = 'off'
  else if (['1', 'on', 'true', 'auto'].includes(legacy)) requested = 'auto'
  const mode = requested === 'off' ? 'off' : requested === 'candidate' ? 'candidate' : 'shadow'
  return {
    requested,
    mode,
    autoReviseEnabled: false,
    autoReviseClosed: true,
    downgradedFromAuto: requested === 'auto',
    why: AUTO_REVISE_ENABLED ? '' : '自动 REVISE 未过 10 §6.2 门槛：恒 shadow，0 写入',
  }
}

/** 找出和 newCard 可能同对象的旧卡（≤5；只看同 factKey / 同实体 / conflictBetween 命中）。 */
export function candidatesForBelief(newCard, oldCards, opts = {}) {
  const nid = Number(newCard && newCard.id) || 0
  const nEnt = new Set((Array.isArray(newCard && newCard.entities) ? newCard.entities : []).map(String))
  const cap = Math.max(1, Math.min(5, Number(opts.max) || 5))
  const out = []
  for (const o of Array.isArray(oldCards) ? oldCards : []) {
    if (!isObj(o) || o.dead || o.archived) continue
    const oid = Number(o.id) || 0
    if (nid && oid && oid >= nid) continue
    if (nid && oid === nid) continue
    if (newCard && newCard.factKey && o.factKey && normFact(newCard.factKey) === normFact(o.factKey)) { out.push(o); if (out.length >= cap) break; continue }
    if (nEnt.size && Array.isArray(o.entities) && o.entities.some((e) => nEnt.has(String(e)))) {
      let r = null
      try { r = conflictBetween(newCard, o) } catch {}
      if (r && r.conflict) { out.push(o); if (out.length >= cap) break; continue }
    }
    let r = null
    try { r = conflictBetween(newCard, o) } catch {}
    if (r && r.conflict) { out.push(o); if (out.length >= cap) break }
  }
  return out
}

/**
 * 写后影子评估：给定新卡 + 旧卡候选，跑 beliefEval（含 G0–G7）。
 * **纯函数、0 写入、不改 data、不写 raw、不写备份**；返回审计记录（调用方可 append audit）。
 */
export function planBeliefRevision({ newCard, oldCards, now, rawOf, env, mode, maxCandidates = 5 } = {}) {
  const bm = beliefMode(env || process.env)
  const requested = mode ? String(mode) : bm.requested
  const effMode = requested === 'off' ? 'off' : requested === 'candidate' ? 'candidate' : 'shadow'
  const at = Number(now) || Date.now()
  if (effMode === 'off') {
    return { mode: 'off', requestedMode: requested, autoReviseEnabled: false, writes: 0, candidates: [], summary: { inputs: 0, candidates: 0, would: {}, gates: {} }, audit: null }
  }
  if (!isObj(newCard)) {
    return { mode: effMode, requestedMode: requested, autoReviseEnabled: false, writes: 0, candidates: [], summary: { inputs: 0, candidates: 0, would: {}, gates: {} }, audit: { k: 'belief-shadow', at, mode: effMode, writes: 0, candidates: [] } }
  }
  // 不做全库扫描：调用方给候选；这里只按同 factKey / 同实体 / conflictBetween 过滤，上限 5。
  const cands = candidatesForBelief(newCard, oldCards, { max: maxCandidates })
  const plans = []
  const would = {}
  const gateCounts = {}
  for (const id of GATE_IDS) gateCounts[id] = { pass: 0, fail: 0 }
  for (const old of cands) {
    const ev = beliefEval(newCard, old, { rawOf, oldCard: old, newCard, now: at, autoReviseEnabled: false, wouldWriteCardSupersede: false })
    const w = ev.wouldDo || ev.action
    would[w] = (would[w] || 0) + 1
    for (const g of ev.gates || []) {
      if (!gateCounts[g.id]) gateCounts[g.id] = { pass: 0, fail: 0 }
      if (g.ok) gateCounts[g.id].pass++
      else gateCounts[g.id].fail++
    }
    plans.push({
      oldId: Number(old.id) || 0,
      newId: Number(newCard.id) || 0,
      oldTier: ev.oldTier,
      newTier: ev.newTier,
      relation: ev.relation,
      conflict: ev.conflict,
      action: ev.action,
      wouldDo: w,
      blockedGates: ev.blockedGates || [],
      gates: (ev.gates || []).map((g) => ({ id: g.id, ok: g.ok, why: clip(g.why, 60) })),
      factors: (ev.factors || []).map((f) => ({ id: f.id, winner: f.winner })),
      targetAid: ev.targetAid || '',
      cardLevel: !!ev.cardLevel,
      allSubstantiveStale: !!ev.allSubstantiveStale,
      why: clip(ev.why, 120),
    })
  }
  const summary = {
    inputs: cands.length ? 1 : 0,
    candidates: plans.length,
    would,
    gates: gateCounts,
    autoReviseEnabled: false,
    writes: 0,
    downgradedFromAuto: requested === 'auto',
  }
  const audit = {
    k: 'belief-shadow',
    at,
    mode: effMode,
    requested,
    autoReviseEnabled: false,
    downgraded: requested === 'auto',
    newId: Number(newCard.id) || 0,
    writes: 0,
    candidates: plans.map((p) => ({
      oldId: p.oldId,
      aid: p.targetAid || null,
      action: p.action,
      wouldDo: p.wouldDo,
      blocked: p.blockedGates,
      conflict: p.conflict,
      relation: p.relation,
    })).slice(0, 5),
  }
  return { mode: effMode, requestedMode: requested, autoReviseEnabled: false, downgraded: requested === 'auto', writes: 0, candidates: plans, summary, audit }
}

/* ============================================================
 * 通用纯函数小工具（测试/脚本复用）
 * ============================================================ */

export function evidenceSummaryOf(cards) {
  const list = Array.isArray(cards) ? cards : []
  const byTier = {}, byKind = {}
  for (const p of list) {
    const ti = evidenceTierOf(p)
    byTier[ti.tier] = (byTier[ti.tier] || 0) + 1
    byKind[ti.tierKind] = (byKind[ti.tierKind] || 0) + 1
  }
  return { total: list.length, byTier, byKind }
}

export default {
  TIERS, ACTIONS, DEFEAT_FACTOR_IDS, GATE_IDS, AUTO_REVISE_ENABLED,
  evidenceTierOf, evidenceTierLabel, evidenceItemOf, evidenceItemsOf, countIndependentSupport,
  attachNewCardEvidence, substantiveAssertionsOf, cardSupersedeGate, applyCardSupersedeFields,
  markAssertionsStale, partialSupersedeReason, normalizeClaim, defeatFactors, reviseGates,
  beliefEval, beliefMode, planBeliefRevision, objectRelation, evidenceSummaryOf,
}
