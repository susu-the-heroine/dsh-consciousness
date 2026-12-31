/**
 * 断言级 · 最小版
 * =================
 * 不改存储、不改卡片外形：把一条多句记忆拆成可单独引用的断言，
 * 检索命中其中一条时，注入只递那一条 + 卡片指针（原卡 #id，共 N 条）。
 *
 * 现在只做“选最相关的一句”；还没把证据/冲突/用法判定全搬到断言上。
 */
import { strictBigrams } from './text.js'
import { createHash } from 'node:crypto'

const SKIP_KINDS = new Set(['taboo', 'promise', 'setting', 'profile', 'self'])
export const MAX_ASSERTIONS = 24
export const MAX_TEXT_FOR_ASSERTIONS = 2400

/** 技术文档/JSON/代码片段不是一句能用的话——不让它混进断言选择的候选。 */
export function looksLikeCodeOrDoc(s) {
  const x = String(s || '').trim()
  if (!x) return true
  if (/```|[{}]|"\w+"\s*:|<\/?[a-z][^>]*>/i.test(x)) return true
  if (/^#{1,6}\s/.test(x) || /^---+\s*$/.test(x)) return true
  const codeChars = (x.match(/[{}[\]`|\\<>#*_=]/g) || []).length
  if (x.length >= 16 && codeChars / x.length > 0.16) return true
  return false
}

/** 把正文拆成句子级断言。分号、句号、问号、叹号、换行都算断句；太短的丢掉。 */
export function splitAssertions(text) {
  const s = String(text || '').replace(/\s+/g, ' ').trim()
  if (!s) return []
  const parts = s.split(/[。！？!?；;\n]+/).map((x) => x.trim()).filter((x) => [...x].length >= 2)
  if (parts.length <= 1) return parts.map((t, i) => ({ text: t, index: i }))
  return parts.map((t, i) => ({ text: t, index: i }))
}

/**
 * H275（R-P1-03）：断言级对象——新卡写入时把多句正文拆成 span/hash/state 的 assertions[]
 * 引号/括号内的句号不断句；span 指向原文 [start,end)；每句一个稳定 aid。
 */
export function buildAssertions(text) {
  const raw = String(text || '')
  if (!raw.trim() || raw.length > MAX_TEXT_FOR_ASSERTIONS * 2) return []
  const out = []
  const OPEN = '「『“‘（(【['; const CLOSE = '」』”’）)】]'
  const END = new Set(['。', '！', '？', '!', '?', '；', ';', '\n'])
  let start = 0; let depth = 0
  const push = (s, e) => {
    while (s < e && /\s/.test(raw[s])) s++
    while (e > s && /\s/.test(raw[e - 1])) e--
    const t = raw.slice(s, e).trim()
    if ([...t].length < 2 || looksLikeCodeOrDoc(t)) return
    const i = out.length
    out.push({ aid: 'a' + (i + 1) + '-' + createHash('sha1').update(t).digest('hex').slice(0, 8), text: t, span: [s, e], hash: createHash('sha1').update(t).digest('hex').slice(0, 12), state: 'active' })
  }
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]
    if (OPEN.includes(ch)) depth++
    else if (CLOSE.includes(ch)) depth = Math.max(0, depth - 1)
    const isEnd = END.has(ch) && depth === 0
    if (isEnd || i === raw.length - 1) { push(start, isEnd ? i : i + 1); start = i + 1 }
  }
  return out.slice(0, MAX_ASSERTIONS)
}

/** 按句标记状态（doubted/stale 的句子不进注入/选句；兄弟句仍可用）。旧卡没有 assertions 时懒物化到内存。 */
export function markAssertion(p, aid, state = 'doubted') {
  if (!p || typeof p !== 'object') return { ok: false, error: 'no card' }
  if (!Array.isArray(p.assertions) || !p.assertions.length) p.assertions = buildAssertions(p.text)
  const a = p.assertions.find((x) => x && (x.aid === aid || String(x.aid) === String(aid)))
  if (!a) return { ok: false, error: '没有这句（aid 不对）' }
  a.state = String(state || 'doubted')
  a.stateAt = Date.now()
  return { ok: true, aid: a.aid, state: a.state, text: String(a.text || '') }
}

/** 优先用已经存好的 assertions；没有就从 text 现拆。 */
export function assertionsOf(p) {
  if (!p) return []
  if (Array.isArray(p.assertions) && p.assertions.length) {
    // H275：按句状态过滤——doubted/stale 的句子不参与选句与注入，兄弟句照常可用
    const list = p.assertions
      .map((x, i) => (typeof x === 'string' ? { text: x, index: i, aid: '', state: 'active' } : { text: String((x && x.text) || '').trim(), index: i, aid: String((x && x.aid) || ''), state: String((x && x.state) || 'active') }))
      .filter((x) => x.text && (x.state === 'active' || x.state === 'confirmed'))
    // 有 assertions[] 就以它为准：全被标存疑时返回空表，绝不回退按正文重拆（否则 doubted 句会泄漏）
    return list
  }
  return splitAssertions(p.text)
}

/** 查询和某句共享的二字片段数。只用来在同一张卡内部挑句子，不负责召回。 */
function overlapCount(queryGrams, text) {
  if (!queryGrams.size) return 0
  const g = strictBigrams(text)
  let n = 0
  for (const q of queryGrams) if (g.has(q)) n++
  return n
}

/**
 * 在一条多句记忆里挑最贴近问句的那句。
 * 返回 null 表示：只有一句、不能拆、规则/承诺/设定类不拆、或问句跟哪句都不沾。
 */
export function bestAssertionFor(p, query, opts = {}) {
  if (!p || typeof p !== 'object') return null
  // H284（独立复核 #3）：卡上已有被标存疑的句子时，规则/设定/超长都不能直接回退整卡正文
  const _stored = Array.isArray(p.assertions) && p.assertions.length > 0
  const _hadDoubt = _stored && p.assertions.some((x) => x && x.state && x.state !== 'active' && x.state !== 'confirmed')
  if ((p.rule === true || SKIP_KINDS.has(String(p.kind || ''))) && !_hadDoubt) return null
  if (opts.skip) return null
  if (String(p.text || '').length > MAX_TEXT_FOR_ASSERTIONS && !_hadDoubt) return null
  const all = assertionsOf(p)
  if (all.length > MAX_ASSERTIONS && !_hadDoubt) return null
  const list = all.filter((a) => !looksLikeCodeOrDoc(a.text))
  if (!list.length) {
    if (_hadDoubt) return { text: '（这条的各句都被标了存疑，先别当定论；要用先核对）', index: -1, total: 0, score: 0, others: [], hasDoubt: true }
    return null
  }
  if (list.length <= 1 && !_hadDoubt) return null
  const q = String(query || '').trim()
  const qg = strictBigrams(q)
  if (!qg.size) return null
  let best = null
  let bestScore = 0
  const _needWhy = !!(opts && opts.need && opts.need.kind === 'why')
  for (const a of list) {
    let sc = overlapCount(qg, a.text)
    // H277（R-P1-04）：问「为什么」时原因句优先（C2_ANSWER_UTILITY=on 才由调用方传 need）
    if (_needWhy && /因为|所以|由于|原因|导致|为了/.test(a.text)) sc += 2
    if (sc > bestScore) { best = a; bestScore = sc }
  }
  if (!best || bestScore < 1) {
    // H283：有句子被标存疑时，绝不回退整卡（否则 doubted 句会随整卡正文泄漏进注入）
    if (_hadDoubt) {
      if (list.length === 1) { best = list[0]; bestScore = 0 }
      else if (list.length > 1) {
        return { text: '（这条有一句被标存疑；其余：' + list.map((x) => x.text).join('；').slice(0, 120) + '）', index: -1, total: list.length, score: 0, others: [], hasDoubt: true }
      } else {
        return { text: '（这条的各句都被标了存疑，先别当定论；要用先核对）', index: -1, total: 0, score: 0, others: [], hasDoubt: true }
      }
    } else if (!best) return null
  }
  if (!best) return null
  return {
    text: best.text,
    index: best.index,
    total: list.length,
    score: bestScore,
    others: list.filter((x) => x.index !== best.index).map((x) => x.text),
  }
}

/** 列表/范围问型（H71 推广）：哪些/所有/全部/分别/各自/几条/列全/各是什么/都有谁/有什么/哪几… */
export function isListRangeQuestion(query) {
  const q = String(query || '')
  if (/(?:所有|全部|哪些|哪(?:几|些|条|件|个|位|种|类)|几条|几件|几个|几位|几种|几类|分别|各自|列举|清单|逐条|逐一|列全|列一下|列出|列出来|各是什么|各是啥|各是多少|各是几|各有多少|各多少|各为多少|都有谁|都有什么|有什么|有哪些|还有什么|还有哪些)/.test(q)) return true
  if (/(?:(?:喜欢|爱|常|平时|都)(?:吃|喝|玩|看|做|用)?什么|(?:吃|喝)(?:什么|哪些)|喜欢(?:吃|喝)的?(?:东西|食物|有哪些|是什么))/i.test(q)) return true
  return /(?:绝对不许|绝对禁止|绝对不准)/.test(q) && /(?:什么|内容|哪|几|所有|全部|清单|列举|分别)/.test(q)
}

const ABS_RE = /(?:绝对不许|绝对禁止|绝对不准)/
const SITUATIONAL_PREFIX = /(?:如果|要是|假如|倘若|万一|累了|发视频|当他|等到|当天|等[^，。；]{0,8}时)/
const META_PREFIX = /^(?:无关|另外|顺便|此外|备注|补充|其他|对了|至于|题外话|旁白|说明)\s*[：:，,]/
const LIST_STOP_RE = /(?:哪些|哪几|哪(?:些|几|条|件|个|位|种|类)|所有|全部|分别|各自|几条|几件|几个|几位|几种|几类|列全|列一下|列出|列出来|各是什么|各是啥|各有多少|各多少|都有谁|都有什么|有什么|还有什么|有哪些|还有哪些|是什么|是啥|什么|多少|谁|哪|吗|呢|吧|啊)/g

function stripItemPrefix(s) {
  return String(s || '').replace(/^\s*(?:\d{1,2}[.、)）]|[-*•·])\s*/, '').trim()
}
function isConditionalText(s) {
  const t = stripItemPrefix(s)
  return SITUATIONAL_PREFIX.test(t) || META_PREFIX.test(t)
}

/** 问句内容词（去列表/疑问停用词）+ 英文/数字词元，与断言的重合分；只用于卡内选句，不负责召回。 */
function listMatchScore(query, text) {
  const q = String(query || '')
  const t = String(text || '')
  const core = q.replace(LIST_STOP_RE, ' ').replace(/[的了吗呢吧啊和与及、]/g, ' ').replace(/[^\u4e00-\u9fa5A-Za-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim()
  let score = 0
  const qg = strictBigrams(core)
  if (qg.size) score += overlapCount(qg, t)
  for (const tok of new Set(core.match(/[A-Za-z][A-Za-z0-9_.-]*|\d+(?:-\d+)?/g) || [])) {
    if (tok.length >= 1 && t.toLowerCase().includes(tok.toLowerCase())) score += 3
  }
  return score
}

/** 从断言里抽编号/项目符号列表项（可处理引言与第 1 项并成一句）；条件项不算。 */
function numberedItems(list) {
  const items = []
  const seen = new Set()
  for (const a of list) {
    const raw = String(a.text || '').replace(/\s+/g, ' ').trim()
    if (!raw) continue
    const parts = raw.split(/(?=(?:^|[\s：:])(?:\d{1,2}[.、)）]|[-*•·])\s+)/).map((x) => x.trim()).filter(Boolean)
    for (const part of parts) {
      const m = part.match(/^(?:\d{1,2}[.、)）]|[-*•·])\s+(.+)$/)
      if (!m) continue
      const text = m[1].trim().replace(/[；;。]+$/, '')
      if (!text || SITUATIONAL_PREFIX.test(text) || META_PREFIX.test(text) || seen.has(text)) continue
      seen.add(text)
      items.push({ text, index: a.index })
    }
  }
  return items
}

function packListItems(items, mode, total, extra = {}) {
  const picked = []
  const seen = new Set()
  for (const it of items) {
    const text = String(it.text || '').trim()
    if (!text || seen.has(text)) continue
    seen.add(text)
    picked.push({ text, index: it.index })
    if (picked.length >= 6) break
  }
  if (picked.length < 2) return null
  return {
    mode,
    items: picked,
    texts: picked.map((x) => x.text),
    total,
    capped: items.length > 6,
    ...extra,
  }
}

/** 从一张卡的断言里挑出显式的“绝对不许/绝对禁止”条目；情境条款（如果…/累了…/发视频…）不混入。 */
function explicitAbsoluteItems(list) {
  const items = []
  const seen = new Set()
  for (const a of list) {
    const raw = String(a.text || '').replace(/\s+/g, ' ').trim()
    if (!ABS_RE.test(raw)) continue
    // 一条断言可能把引言和“1. 绝对不许…”并在了一起；按编号/绝对短语拆开再判定。
    const parts = raw.split(/(?=(?:^|[\s：:])\d{1,2}[.、)）]\s*(?:绝对不许|绝对禁止|绝对不准))/).map((x) => x.trim()).filter(Boolean)
    for (const part of parts) {
      const m = ABS_RE.exec(part)
      if (!m) continue
      const before = part.slice(0, m.index)
      const numbered = /(?:^|[\s：:])\d{1,2}[.、)）]\s*$/.test(before)
      if (!numbered && SITUATIONAL_PREFIX.test(before)) continue
      const text = part.slice(m.index).replace(/[；;。]+$/, '').trim()
      if (!text || seen.has(text)) continue
      seen.add(text)
      items.push({ text, index: a.index })
    }
  }
  return items
}

/**
 * H70/H71：列表/范围问型多断言。
 * - 绝对不许/绝对禁止/绝对不准问法：只取显式条目（H70 规则，情境不混）；
 * - 其它列表问型：优先编号/项目符号列表项（卡标题/首句与问句相关，条件项不混），否则取与问句内容匹配的断言；
 * - 均需 ≥2 条，上限 6、去重；普通问句返回 null（继续 bestAssertionFor 单条）。
 */
export function bestAssertionsFor(p, query, opts = {}) {
  if (!p || typeof p !== 'object') return null
  if (p.rule === true || SKIP_KINDS.has(String(p.kind || ''))) return null
  if (opts.skip) return null
  if (String(p.text || '').length > MAX_TEXT_FOR_ASSERTIONS) return null
  const q = String(query || '').trim()
  if (!isListRangeQuestion(q)) return null
  const all = assertionsOf(p)
  if (all.length > MAX_ASSERTIONS) return null
  const list = all.filter((a) => !looksLikeCodeOrDoc(a.text))
  if (list.length <= 1) return null
  // H70 规则保留：绝对问法只列显式“绝对不许/绝对禁止/绝对不准”，不混情境/其它项。
  if (/(?:绝对不许|绝对禁止|绝对不准)/.test(q)) {
    const abs = explicitAbsoluteItems(list)
    if (abs.length < 2) return null
    return packListItems(abs, 'absolute-list', list.length, { absoluteTotal: abs.length })
  }
  // 先取与问句内容匹配的断言（≥2；条件/无关项不混）——有匹配时不被编号列表里的无关项带偏。
  const direct = list.filter((a) => !isConditionalText(a.text) && listMatchScore(q, a.text) >= 3)
  if (direct.length >= 2) return packListItems(direct, 'list-match', list.length)
  // 无匹配或仅 1 条匹配的编号/项目符号列表卡（如 traits/人物裸值）：卡标题/首句与问句相关时，全部列表项（条件/无关项除外）都递。
  const numbered = numberedItems(list)
  if (numbered.length >= 2) {
    const head = String(p.title || '') + ' ' + String(list[0]?.text || '')
    if (listMatchScore(q, head) > 0) return packListItems(numbered, 'list-items', list.length)
  }
  return null
}

/** 给注入用的短句：最长 60 个码点，不切 emoji。 */
export function briefOfAssertion(text, max = 60) {
  const a = [...String(text || '').replace(/\s+/g, ' ').trim()]
  return a.length > max ? a.slice(0, max).join('') + '…' : a.join('')
}
