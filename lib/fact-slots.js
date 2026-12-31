/**
 * T-P1-08 · 事实槽位（fact slots）
 * =================================
 * 「事实怎么用」第 1 刀：把候选卡里**已经写着**的事实形状抽成答题提示——
 *   多版本数字 / 时间 / 原话 / 改口旧值 / 承诺 / 未了事项 / 证据档 / 规矩。
 *
 * 原则（照 `docs/调研-答案效用层-2026-12-27.md` §4.2–4.6）：
 *   - 只做提取与标注，不产生结论、不新增证据、不改排序、不写库；
 *   - 纯函数、零 I/O、零 LLM、确定性（同一输入同一输出）；
 *   - 不硬编码问句/卡 id；不点名具体题目；
 *   - 旧值只答当时/先后/为何更正，现状按新卡；不把旧账当对外结论；
 *   - 多值/多口径逐项列，**不报单一总数**；没记到的明说缺。
 *
 * 与 `lib/answer-checklist.js` 的分工：
 *   - answer-checklist：列表/计数题 → 从卡里抽「可列项」+ 计数锚点 + 缺项；
 *   - fact-slots：多版本数字、旧/新、承诺、未了、原话/证据、规矩 + 必答槽。
 *   - `slotBlock` 不重复抽列表项；它给的「必答」与清单互补。
 */
import { isHistoricalQuery } from './old-state.js'
import { usageOf } from './usage.js'
import { isListRangeQuestion } from './assertions.js'
import { relevantCards, queryTokens } from './answer-checklist.js'

export const SLOT_MAX_LINES = 8
export const SLOT_MAX_CHARS = 400

const COUNT_RE = /(?:多少|几个|几条|几种|几件|几轮|几段|几次|几项|几样|几位|几家|几座|几招|几步|几岁|几成)/
const NUM_WORD_RE = /(?:多少|几(?:个|条|件|次|项|样|位|家|座|轮|段|步|招|岁|成)|第几|百分比|比例|几成|多高|多重|多大|总共|一共|合计|总数|数值|口径|数字|how many|how much|how old|what percentage|how long|how often|total|number of)/i
const ORDER_RE = /先后|顺序|排序|谁先|谁后|哪个先|哪件先|哪句先|先[^，。？?]{0,14}还是|第[一二三四五六七八九十\d]+(?:个|件|次|条|名)|最早|最晚|从早到晚|从晚到早|依次|轮流|order|first|earlier|earliest|latest|before|after/i
const TIME_RE = /什么时候|何时|哪天|哪年|哪月|几月|几号|几日|多久|多长时间|几年|几个月|几天|几周|第一次|上次|开始|结束|截止|到期|when|what (?:year|date|month|day)|how long|how many (?:days|weeks|months|years|hours|minutes)|how often/i
const QUOTE_RE = /原话|原句|逐字|怎么说的|说过什么|哪句话|哪一句|quote|exact words|what did [^?]{0,30} say/i
const CORRECTION_RE = /以前不是|不是.{0,8}吗|改口|更正|旧说法|旧口径|改过|变过|原来.{0,10}(?:什么|哪)|之前.{0,10}(?:什么|哪)|哪来的|旧账|以前|当时|曾经|原来|反事实|如果没|used to|originally|previously|before|corrected|changed/i
const PROMISE_RE = /答应|承诺|约定|兑现|欠|还挂|作罢|完成了没|办了吗|做到了吗|promise|agreed|owe/i
const STATE_RE = /现在|目前|当前|最新|如今|还在|进展|怎么样了|状态|是否|current|still|now|latest|status/i
const REASON_RE = /为什么|为啥|原因|怎么会|why/i
const ATTR_RE = /谁(?:说|做|给|定|提|写|让|要求|是|先|提出|决定)|是谁|哪个人|who/i
const LIST_RE = /哪些|哪几|所有|全部|分别|各自|都有|列全|列一下|清单|之类|what (?:are|were|does|did)|which(?: .*s)?\b|list/i
const CONSTRAINT_RE = /不许|不能|禁止|必须|规矩|边界|红线|绝对|allowed|must not|never/i
const PENDING_Q_RE = /还挂着|还没|未兑现|没兑现|待办|欠着|没做|没到账|剩下|还要|还需|没上线|没删|手动删|漏没漏|漏了没/
const GENERIC_PENDING_Q = /(?:还挂着|还没|未兑现|没兑现|待办|欠着|剩下|未了|还欠|还有哪些|还有什么)/
const EVIDENCE_Q_RE = /原话|证据|出处|来源|谁说的|记的是|摘要|quote|evidence|source/i
const PENDING_TEXT_RE = /(?:还挂在|还挂着|仍挂(?:在)?|还得(?:他|你|等|靠|手动|自己)?(?:删|换|做|办|处理|改|补|买|装|跑|修|上线|发|给|填|查)|待他|需要他|需要你|没到账|只过?初筛|还没上线|没兑现|未兑现|仍需|手动删|还不能删|还没删|还没做|还得靠|欠着|不能删(?:版本)?|需[^，。；]{0,8}(?:删|换|提醒|处理|动手)|要[^，。；]{0,6}手动)/
const NUM_THEME_RE = /(?:口径|声明|发布|对外|数字|总数|合计|一共|总和|总额|定理|复核|旧账|版本)/
const GENERIC_PROMISE_Q = /(?:什么|哪些|哪几|几件|几条|几项|三件|两件|一件|所有|全部|清单)/
// open-domain / 观点 / 创作 / 情绪寒暄：不是问“卡上记了什么”，别硬塞事实槽位或必答清单（H496）。
const OPEN_Q_RE = /(?:你怎么看|你如何看|你觉得|你认为|你感觉|为什么.{0,10}(?:活着|人生|意义|世界|感情)|写一?[段篇个份]|帮我想|起个名|取个名|聊聊天?|闲聊|陪我聊|心情|难过|想哭|好累|晚安|早安|在吗|你是谁|介绍.{0,4}自己|推荐.{0,6}(?:电影|书|歌|音乐))/
/** 是不是在问事实（而不是观点/创作/情绪寒暄）；工具与槽位块共用这一道闸。 */
export function isFactSeeking(query) {
  return !OPEN_Q_RE.test(String(query || ''))
}
/** 问句点名了哪类数：只留对应单位的“多版本”，别把点赞率混进播放量、把笔数混进收入。 */
function queryNumberBuckets(q) {
  const s = new Set()
  const t = String(q || '')
  if (/(?:点赞率|比例|百分比|占比|几成|率)/.test(t)) s.add('ratio')
  if (/(?:收入|多少钱|多少元|金额|花了|融资|万)/.test(t)) s.add('money')
  if (/(?:多久|多长时间|时长|几天|几周|几个月|几年|小时|分钟)/.test(t)) s.add('duration')
  if (/(?:播放|点赞|赞|粉丝|播放量|播放数|数据)/.test(t)) { s.add('money'); s.add('count') }
  if (/(?:多少条|几个|几条|几件|几项|几轮|几段|几次|数量|总数|个数)/.test(t)) s.add('count')
  return s
}

const SLOT_ORDER = ['order', 'time', 'count', 'list', 'number', 'quote', 'correction', 'promise', 'pending', 'state', 'reason', 'attribution', 'constraint', 'evidence']

/** 本题问了哪些槽（稳定顺序）。 */
export function querySlotInfo(query) {
  const q = String(query || '')
  const set = {
    order: ORDER_RE.test(q),
    time: TIME_RE.test(q),
    count: COUNT_RE.test(q),
    list: isListRangeQuestion(q) || LIST_RE.test(q),
    number: NUM_WORD_RE.test(q),
    quote: QUOTE_RE.test(q),
    correction: CORRECTION_RE.test(q),
    promise: PROMISE_RE.test(q),
    pending: PENDING_Q_RE.test(q),
    state: STATE_RE.test(q),
    reason: REASON_RE.test(q),
    attribution: ATTR_RE.test(q),
    constraint: CONSTRAINT_RE.test(q),
    evidence: EVIDENCE_Q_RE.test(q),
  }
  if (set.count && !set.number) set.number = true
  const slots = SLOT_ORDER.filter((k) => set[k])
  return { slots, set, text: q.slice(0, 120) }
}

/** 本题问了哪些槽（数组，便于直接比较/测试）。 */
export function querySlots(query) {
  return querySlotInfo(query).slots
}

function pad2(n) { return String(n).padStart(2, '0') }

/** 短时间：MM-DD HH:mm（没有则空）；带 bornEstimated 标「估」。 */
export function fmtStamp(ms, estimated = false) {
  const n = Number(ms)
  if (!Number.isFinite(n) || n <= 0) return ''
  try {
    const d = new Date(n)
    return pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + (estimated ? '（估）' : '')
  } catch { return '' }
}

function shortText(x, max = 22) {
  const s = String(x == null ? '' : x).replace(/\s+/g, ' ').trim()
  return [...s].length > max ? [...s].slice(0, max).join('') + '…' : s
}

function clip(s, max) {
  const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim()
  return [...t].length > max ? [...t].slice(0, max).join('') + '…' : t
}

// ── 数字抽取 ────────────────────────────────────────────────────────────────
const NUM_RE = /(\d+(?:\.\d+)?)\s*(%|个百分点|个月|小时|分钟|声明|条|个|笔|块|元|万|千|亿|份|项|天|秒|行|文件|KB|MB|GB|TB|岁|次|轮|段|位|家|座|步|招|成|倍|年|周|颗|张|封|页|场|部|集|首|期|人|名|分)/g
const MASK_RE = [
  /https?:\/\/[^\s，。；）)】]+/g,
  /#\d+/g,
  /\b\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}日?/g,
  /\b\d{1,2}[-/月]\d{1,2}日?/g,
  /\b\d{1,2}:\d{2}(?::\d{2})?\b/g,
  /\b\d{1,2}\s*(?:am|pm)\b/gi,
  /\bv?\d+\.\d+\.\d+\b/g,
]
function maskForNumbers(text) {
  let s = String(text || '')
  for (const re of MASK_RE) s = s.replace(re, (m) => ' '.repeat(m.length))
  return s
}
export function unitBucket(unit) {
  const u = String(unit || '')
  if (/^(%|个百分点|成|倍)$/.test(u)) return 'ratio'
  if (/^(元|块|万|千|亿)$/.test(u)) return 'money'
  if (/^(天|小时|分钟|秒|年|个月|周)$/.test(u)) return 'duration'
  if (/^(行|文件|KB|MB|GB|TB)$/.test(u)) return 'size'
  return 'count'
}

function sentenceAt(text, idx) {
  let a = idx
  while (a > 0 && !/[。！？!?；;\n]/.test(text[a - 1])) a--
  let b = idx
  while (b < text.length && !/[。！？!?；;\n]/.test(text[b])) b++
  return { start: a, end: b, text: text.slice(a, b) }
}

function caliberOf(sentence, around) {
  const s = String(sentence || '')
  if (/(?:旧账|旧口径|被推翻|过程数|旧数|之前算)/.test(s)) return '旧账/过程数'
  if (/更正|订正|修正/.test(s)) return '更正'
  if (/定理|证明/.test(s)) return '定理'
  if (/机械|复核|核对|自查/.test(s)) return '复核'
  if (/声明|对外|发布|口径|结论|最终/.test(s)) return '对外/声明'
  if (/实测|压测|测试/.test(s)) return '实测'
  if (/来源|群公告|公告|转发/.test(s)) return '来源'
  return ''
}

/** 从正文抽数字（带单位/口径/短上下文）；屏蔽 #卡号、日期、时间、URL、版本号。 */
export function extractNumbers(text) {
  const raw = String(text || '')
  const masked = maskForNumbers(raw)
  const out = []
  const byKey = new Map()
  const push = (rawValue, unit, idx, len, bucket) => {
    const value = Number(rawValue)
    if (!rawValue || !Number.isFinite(value)) return
    if (unit === '年' && value >= 1900 && value <= 2100) return // 公历年份不是数量
    const seg = sentenceAt(masked, idx)
    const sentRaw = raw.slice(seg.start, seg.end)
    const around = raw.slice(Math.max(0, idx - 16), Math.min(raw.length, idx + len + 16)).replace(/\s+/g, ' ').trim()
    const caliber = caliberOf(sentRaw, around)
    const versionish = /(?:后来|涨到|降到|改到|改成|改为|调整为|变成|→|->|原来|之前|以前|当时|更正|旧账)/.test(sentRaw)
    // 同一数值在标题/正文里重复出现只留一条；数量类按值去重（标题「386 声明」+ 正文「改成 386」算同一个数）。
    const key = bucket === 'count' ? rawValue : (rawValue + '|' + unit + '|' + caliber)
    const has = byKey.get(key)
    if (has) {
      // 后出现的有单位/有口径时补全；不重复列
      if (!has.unit && unit) { has.unit = unit; has.bucket = bucket }
      if (!has.caliber && caliber) has.caliber = caliber
      if (versionish) has.versionish = true
      return
    }
    const rec = { value, rawValue, unit, bucket, caliber, versionish, around: clip(around, 26) }
    byKey.set(key, rec)
    out.push(rec)
  }
  const consumed = []
  NUM_RE.lastIndex = 0
  let m
  while ((m = NUM_RE.exec(masked))) {
    const value = m[1]
    const unit = m[2]
    if (!value || !unit) continue
    const idx = m.index
    consumed.push([idx, idx + m[0].length])
    push(value, unit, idx, m[0].length, unitBucket(unit))
  }
  // 第二遍：同一句/同一口径里裸写的数（如「303（机械复核）」「328（旧账加总）」）——
  // 只在句子带口径/数量词时收，且至少 2 位，避免「第 3 条」「3 个」重复/噪声。
  let masked2 = masked
  for (const [a, b] of consumed.sort((x, y) => y[0] - x[0])) masked2 = masked2.slice(0, a) + ' '.repeat(b - a) + masked2.slice(b)
  const BARE_RE = /(?<![\d#.])(\d+(?:\.\d+)?)(?![\d.])/g
  BARE_RE.lastIndex = 0
  while ((m = BARE_RE.exec(masked2))) {
    const v = m[1]
    if (/^\d+$/.test(v) && v.length < 2) continue
    const idx = m.index
    const seg = sentenceAt(masked2, idx)
    const sentRaw = raw.slice(seg.start, seg.end)
    // 裸数只在「口径/声明/定理/复核/旧账/加总/总数」这类口径句里收（A08 的 303/328/416）；
    // 不凭句子里的「个/条/元」等泛词收，「185 的大个子」「以前深蹲 110kg」不该算口径数。
    if (!/(?:口径|声明|定理|复核|机械|旧账|过程|对外|发布|结论|加总|合计|总数|分别|版本)/.test(sentRaw)) continue
    const prev = masked2.slice(Math.max(0, idx - 6), idx)
    const next = masked2.slice(idx + v.length, idx + v.length + 2)
    if (/[第共约近超逾达]/.test(prev)) {
      // 「共 300」「约 30」这类仍可能是数；「第 3」才跳过
      if (/第/.test(prev.slice(-2))) continue
    }
    if (/^[\/\-]/.test(next)) continue
    push(v, '', idx, v.length, 'count')
  }
  return out
}

// ── 未了事项 ────────────────────────────────────────────────────────────────
export function extractPending(text) {
  const t = String(text || '')
  if (!t || !PENDING_TEXT_RE.test(t)) return []
  const out = []
  const seen = new Set()
  for (const sent of t.split(/[。！？!?；;\n]+/)) {
    const s = sent.trim()
    if (!s || !PENDING_TEXT_RE.test(s)) continue
    for (const part of s.split(/[，,；;]/)) {
      const c = part.trim()
      if (!c || !PENDING_TEXT_RE.test(c)) continue
      const k = clip(c, 52)
      if (seen.has(k)) continue
      seen.add(k); out.push(k)
      if (out.length >= 3) return out
    }
  }
  return out
}

// ── 证据档 ──────────────────────────────────────────────────────────────────
function resolveWho(p, opts = {}) {
  if (!p || !p.evidenceRef || !p.evidenceRef.file) return 'none'
  let w = ''
  const ev = opts && opts.evidenceWho
  try {
    if (typeof ev === 'function') w = ev(p) || ''
    else if (ev instanceof Map) w = ev.get(Number(p.id)) || ev.get(String(p.id)) || ''
    else if (ev && typeof ev === 'object') w = ev[Number(p.id)] || ev[String(p.id)] || ''
    else if (typeof ev === 'string') w = ev
  } catch { w = '' }
  if (!w && p.evidenceWho) w = p.evidenceWho
  if (!w && (p.evidenceSource === 'user' || p.provenance === 'original')) w = 'user'
  if (!w) w = 'other'
  return w === 'user' ? 'user' : (w === 'missing' ? 'missing' : 'other')
}

function evidenceTagOf(p, who) {
  if (!p || !p.evidenceRef || !p.evidenceRef.file) return '摘要·未绑原话'
  if (who === 'user') return '事实·有原话'
  if (who === 'missing') return '摘要·旧证据·没读到'
  return '摘要·旧证据·非原话'
}

// ── 单卡槽位 ────────────────────────────────────────────────────────────────
/** 单卡结构化槽位（纯函数；不读盘）。opts: { query, evidenceWho, now } */
export function cardSlots(p, opts = {}) {
  if (!p || typeof p !== 'object') return null
  const id = Number(p.id) || 0
  const title = String(p.title || '')
  const text = String(p.text || '')
  const who = resolveWho(p, opts)
  const now = Number(opts.now) || Date.now()
  const numbers = extractNumbers(text + '。' + title)
  const times = []
  if (Number(p.born) > 0) times.push({ kind: 'born', at: Number(p.born), label: fmtStamp(p.born, p.bornEstimated) })
  if (Number(p.validUntil) > 0 && Number(p.validUntil) < now) times.push({ kind: 'validUntil', at: Number(p.validUntil), label: fmtStamp(p.validUntil) })
  if (Number(p.promiseMadeAt) > 0) times.push({ kind: 'made', at: Number(p.promiseMadeAt), label: fmtStamp(p.promiseMadeAt) })
  if (Number(p.promiseClosedAt) > 0) times.push({ kind: 'closed', at: Number(p.promiseClosedAt), label: fmtStamp(p.promiseClosedAt) })
  const q = String(opts.query || '')
  const historical = isHistoricalQuery(q)
  const qr = p.evidenceRef && p.evidenceRef.quote ? String(p.evidenceRef.quote).trim() : ''
  const quote = qr ? { text: qr, who } : null
  const old = Number(p.supersededBy) > 0 ? { by: Number(p.supersededBy), historical } : null
  const conflicts = Array.isArray(p.conflictWith)
    ? p.conflictWith.map((c) => (c && typeof c === 'object' ? { id: Number(c.id) || 0, why: String(c.why || '').slice(0, 80) } : { id: Number(c) || 0, why: '' })).filter((c) => c.id > 0)
    : []
  const isPromise = p.kind === 'promise' || !!p.promiseStatus || !!p.promiseWhat
  let promise = null
  if (isPromise) {
    const st = String(p.promiseStatus || (p.open === false ? 'done' : 'open'))
    const status = st === 'done' ? 'done' : (st === 'forget' ? 'forget' : 'open')
    const cond = text.match(/([^，。；]{0,10}(?:之后|以后|成了|如果|要是)[^，。；]{0,16})/)
    promise = {
      status,
      who: String(p.promiseWho || ''),
      what: String(p.promiseWhat || title || text || '').slice(0, 70),
      madeAt: Number(p.promiseMadeAt) || 0,
      closedAt: Number(p.promiseClosedAt) || 0,
      condition: cond ? clip(cond[1].replace(/^(?:他|她)?答应[：:，,\s]*/, ''), 24) : '',
    }
  }
  const pending = extractPending(text)
  let usage = ''
  try { usage = usageOf(p, { evidenceWho: who === 'none' ? undefined : who }).tag || '' } catch { usage = '' }
  return {
    id, title, text, who, numbers, times, quote, old, conflicts, promise, pending, usage,
    rule: p.rule === true || p.kind === 'taboo',
    preference: Array.isArray(p.category) && p.category.includes('偏好'),
    evidenceTag: evidenceTagOf(p, who),
    archived: p.archived === true,
    needsReview: p.needsReview === true,
    version: Number(p.version) || 0,
  }
}

// ── 必答清单（按问句槽） ────────────────────────────────────────────────────
/** 按问句类型出的「必答槽」；返回 { slots, lines, text }。不依赖卡，零噪声。 */
export function answerChecklist(query) {
  const info = querySlotInfo(query)
  const s = info.set
  const lines = []
  if (s.correction) lines.push('旧说法（时间/卡号）→新说法（时间/卡号）→现状；旧值只答当时/为何更正，不当现在')
  if (s.promise) lines.push('谁答应什么、现在状态（未兑现/已作废/已兑现）、条件到没到；不把“成了”当兑现')
  if (s.pending) lines.push('还挂着什么、要谁动手、做到哪一步；卡里没写到的明说缺')
  if (s.order) lines.push('按时间先后逐项排，每项带时间')
  if (s.quote) lines.push('只有卡里绑了用户原话才用引号；没有就写“大意是”，不冒充原话')
  if (s.attribution) lines.push('落到具体人名；别只写“他/她”')
  if (s.number) lines.push('每个数带口径/时间/卡号；多值分列，不报单一总数；旧账/过程数不当对外结论')
  if (s.state && !s.correction) lines.push('现状按最新卡；旧卡/旧证据只作背景')
  if (!lines.length && (s.list || s.count)) lines.push('逐项列齐，别只报一个总数；缺项明说没记到')
  if (!lines.length) lines.push('只答卡上有的；没记到的明说缺，不补不猜')
  return { slots: info.slots, lines, text: lines.join('；') }
}

// ── 槽位块 ──────────────────────────────────────────────────────────────────
function findById(cards, id, lookup) {
  const n = Number(id) || 0
  if (!n) return null
  for (const p of cards) if (p && Number(p.id) === n) return p
  if (typeof lookup === 'function') {
    try { const x = lookup(n); if (x) return x } catch {}
  }
  return null
}

function compactNumberLine(groups) {
  // groups: [{ unit, bucket, values: [{value, rawValue, unit, cal, id, stamp, title}] }]
  const parts = []
  for (const g of groups) {
    for (const v of g.values) {
      const head = v.rawValue + (v.unit === '%' ? '%' : ' ' + v.unit)
      const bits = ['#' + v.id]
      if (v.stamp) bits.push(v.stamp)
      if (v.cal) bits.push(v.cal)
      parts.push(head + '（' + bits.join('，') + '）')
    }
  }
  return parts
}

/**
 * 组装事实槽位块；没命中就返回 null（零改动）。
 * @param {string} query
 * @param {Array<object>} cards 本次检索实际展示/候选的卡
 * @param {{ evidenceWho?: any, now?: number, mode?: string, maxLines?: number, maxChars?: number }} [opts]
 * @returns {{ text: string, lines: string[], slots: string[], rows: object, injected: boolean } | null}
 */
export function slotBlock(query, cards, opts = {}) {
  const q = String(query || '')
  const mode = String(opts.mode || '')
  // 留空/反问不灌槽位：hold 时别拿提示撑答；ask 时只问一句，别把问句变答题（研究 §4.6 门控）。
  if (mode === 'hold' || mode === 'ask') return null
  if (!isFactSeeking(q)) return null
  const list = (Array.isArray(cards) ? cards : []).filter((p) => p && typeof p === 'object' && !p.dead && !p.quarantined && !p.needsReview)
  if (!list.length) return null
  const qInfo = querySlotInfo(q)
  const qs = qInfo.set
  const qTokens = queryTokens(q)
  const active = list.filter((p) => !p.archived && !(Number(p.supersededBy) > 0))
  const relevant = relevantCards(q, active)
  const relIds = new Set(relevant.map((p) => Number(p.id)))
  const relHas = (p) => !qTokens.length || relIds.has(Number(p.id))
  const oldCards = list.filter((p) => Number(p.supersededBy) > 0)
  let rowCount = 0

  // 1) 旧→新 / 两说
  const oldLines = []
  const oldTargetIds = new Set()
  for (const p of oldCards) {
    const jp = Number(p.supersededBy)
    if (!jp) continue
    // 旧值只在问历史/先后/现状/承诺，或旧卡/新卡本身同题时才提示；别题里冒出来只当背景噪声。
    if (!(qs.correction || qs.order || qs.state || qs.promise || qs.pending || relIds.has(Number(p.id)) || relIds.has(jp))) continue
    oldTargetIds.add(jp)
    const np = findById(list, jp, opts.lookup)
    const pStamp = fmtStamp(p.born, p.bornEstimated)
    const nStamp = np ? fmtStamp(np.born, np.bornEstimated) : ''
    let nState = ''
    if (np) {
      const ncs = cardSlots(np, { ...opts, query: q })
      if (ncs && ncs.promise) {
        nState = ncs.promise.status === 'done' ? '，已兑现' : (ncs.promise.status === 'forget' ? '，已作罢' : '，还没兑现')
        if (ncs.promise.closedAt) nState += ' ' + fmtStamp(ncs.promise.closedAt)
      }
    }
    const hist = isHistoricalQuery(q)
    oldLines.push('旧 #' + p.id + ' ' + shortText(p.title || p.text, 18) + (pStamp ? '（' + pStamp + '）' : '')
      + ' → 新 #' + jp + (np && np.title ? ' ' + shortText(np.title, 18) : '') + (nStamp ? '（' + nStamp + '）' : '') + nState
      + '；' + (hist ? '问当时可按旧卡答，现状仍按新卡。' : '旧值只答当时/先后/为何更正，现状按新卡。'))
  }
  // 两说（冲突）
  const conflictLines = []
  const pairSeen = new Set()
  const allForPair = list.concat(active)
  for (const p of allForPair) {
    const cs = Array.isArray(p.conflictWith) ? p.conflictWith : []
    for (const c of cs) {
      const oid = Number(c && c.id)
      if (!oid) continue
      if (!(relIds.has(Number(p.id)) || relIds.has(oid))) continue
      const key = [Number(p.id), oid].sort((a, b) => a - b).join('-')
      if (pairSeen.has(key)) continue
      pairSeen.add(key)
      const op = findById(allForPair, oid, opts.lookup)
      const why = String((c && c.why) || '').slice(0, 40)
      const soft = /来源|更正|数字仍真|结论/.test(why) || p.partialStaleBy
      conflictLines.push('两说：#' + p.id + ' ' + shortText(p.title || p.text, 16) + (fmtStamp(p.born) ? '（' + fmtStamp(p.born) + '）' : '')
        + ' ↔ #' + oid + (op && op.title ? ' ' + shortText(op.title, 16) : '') + (op && fmtStamp(op.born) ? '（' + fmtStamp(op.born) + '）' : '')
        + (why ? '｜' + why : '') + '；' + (soft ? '原来源/旧说法别当现状；数字仍真。' : '两条并列说明，不硬选、不硬盖。'))
    }
  }

  // 2) 多版本数字
  const numLines = []
  const numTheme = NUM_THEME_RE.test(q)
  let numPool
  if (qs.number || qs.count) {
    if (numTheme) {
      // 数值/口径题：同题卡 + 正文带口径词（定理/复核/声明/旧账/发布…）的卡；别把“11 笔”这类无关数混进来。
      const themeHit = active.filter((p) => NUM_THEME_RE.test(String(p.title || '') + ' ' + String(p.text || '')))
      numPool = [...new Map([...relevant, ...themeHit].map((p) => [Number(p.id), p])).values()]
    } else numPool = relevant
  } else numPool = relevant.length ? relevant : (qTokens.length ? [] : active.slice(0, 6))
  const byUnit = new Map()
  for (const p of numPool) {
    const cs2 = cardSlots(p, { ...opts, query: q })
    for (const n of cs2.numbers) {
      const k = n.unit
      if (!byUnit.has(k)) byUnit.set(k, new Map())
      const vm = byUnit.get(k)
      const vk = n.rawValue
      if (!vm.has(vk)) vm.set(vk, { rawValue: n.rawValue, value: n.value, unit: n.unit, bucket: n.bucket, cal: n.caliber, versionish: !!n.versionish, id: cs2.id, ms: Number(p.born) || 0, stamp: fmtStamp(p.born, p.bornEstimated), title: p.title })
    }
  }
  // 分组：数量类（条/个/笔/声明/次…）只在大数（≥100）或带口径/改口词时才跨单位合并，
  // 避免把「7 个人、11 笔」这种不同对象硬凑成「多版本」；百分比/金额/时长等同单位 2 个以上
  // 且至少 2 个落在「后来/涨到/改成/更正/旧账」这类改口句里，才算多版本。
  const groups = []
  const seenVal = new Set()
  const addGroup = (vals) => {
    const uniq = []
    for (const v of vals) {
      const k = v.rawValue + '|' + v.unit + '|' + v.id
      if (seenVal.has(k)) continue
      seenVal.add(k); uniq.push(v)
    }
    if (uniq.length >= 2) groups.push({ unit: uniq[0].unit, bucket: uniq[0].bucket, values: uniq })
  }
  const countVals = []
  for (const [key, vm] of byUnit) {
    const vals = [...vm.values()]
    if (vals[0].bucket === 'count') { countVals.push(...vals); continue }
    // 非数量：同单位 ≥2 且至少 2 个值在改口/版本句里
    if (vals.length >= 2 && vals.filter((v) => v.versionish).length >= 2) addGroup(vals)
  }
  // 数量：只有带口径（定理/复核/旧账/对外/声明…）或改口词（后来/涨到/改成…）的数才当「多版本」；
  // 普通数字（230 斤、播放量 001、300 条设计上限）不凑数，避免把无关大数当答案版本。
  for (const [key, vm] of byUnit) {
    const vals = [...vm.values()]
    if (vals[0].bucket === 'count' && vals.length >= 2) {
      const pick = vals.filter((v) => v.cal || v.versionish)
      if (pick.length >= 2) addGroup(pick)
    }
  }
  const bigCount = countVals.filter((v) => v.cal || v.versionish)
  if (bigCount.length >= 2) addGroup(bigCount)
  const wantBuckets = queryNumberBuckets(q)
  const kept = wantBuckets.size ? groups.filter((g) => wantBuckets.has(g.bucket)) : groups
  let flat = []
  for (const g of kept) flat = flat.concat(g.values)
  const anyVer = flat.some((v) => v.versionish)
  if (kept.length && (qs.number || qs.count || qs.correction || qs.order || anyVer)) {
    flat.sort((a, b) => ((a.ms || 9e15) - (b.ms || 9e15)) || (a.value - b.value) || (a.id - b.id))
    const shown = flat.slice(0, 8)
    const parts = compactNumberLine([{ values: shown }])
    const more = flat.length > shown.length ? '；另 ' + (flat.length - shown.length) + ' 个逐项看卡' : ''
    numLines.push('多版本：' + parts.join(' / ') + more)
    const buckets = new Set(kept.map((g) => g.bucket))
    numLines.push('→ ' + (buckets.has('count')
      ? '按口径与时间分列；不得报单一总数；旧账/过程数不得当对外结论。'
      : '按口径与时间分列；别只挑一个数当答案；旧账/过程数不得当现状。'))
  }

  // 3) 承诺
  const promiseLines = []
  const promiseCards = active.filter((p) => !oldTargetIds.has(Number(p.id)) && (p.kind === 'promise' || p.promiseStatus || p.promiseWhat))
  const genericPromiseQ = !!qs.promise && GENERIC_PROMISE_Q.test(q)
  // 泛问「答应过什么/还欠什么/哪些约定」→ 把本海约定卡都摆出来（和注入的约定提醒同口径）；
  // 点具体事的问法（「录 GMod 四段那件事还算数吗」）只列同题卡，避免把别的约定混进来。
  const _genPT = new Set(['答应', '应过', '承诺', '约定', '兑现', '现在', '还算', '算数', '以前', '之前', '当时', '件事', '那件', '什么', '哪些', '哪几', '过什', '我什', '还欠', '欠我'])
  const _topicToks = queryTokens(q).filter((t) => t.length > 1 && !_genPT.has(t))
  let promisePick = []
  // 只有问句真问到“答应/约定/兑现/欠”时才出约定行；别因为「识海」「现在」这类词沾上就把别的约定端出来。
  if (qs.promise) {
    promisePick = genericPromiseQ
      ? promiseCards.slice()
      : promiseCards.filter((p) => {
        if (!_topicToks.length) return relHas(p)
        const all = String(p.title || '') + ' ' + String(p.text || '')
        return _topicToks.some((t) => all.includes(t))
      })
    // 问“他答应”只列他答应的；问“我答应”只列我答应的；没点名就都列。
    if (/他(?:答应|承诺|约定)|(?:他|苏苏侠)答应|他欠|欠我/.test(q)) promisePick = promisePick.filter((p) => String(p.promiseWho || '') !== 'she')
    else if (/(?:我|大肥鱼)(?:答应|承诺|约定)|我答应/.test(q)) promisePick = promisePick.filter((p) => String(p.promiseWho || '') !== 'he')
    // 「答应过什么/还欠什么」默认只摆还挂着的（open）；已兑现/已作罢不端出来（问当时/作废/全部才列）。
    // 与 G17 PR01 的 mustNot 同口径：别把已经办完/作废的约定混进“还欠着”的答案。
    if (!/(?:以前|当时|旧|作废|取消|兑现过|已完成|所有|全部|都答应)/.test(q)) {
      promisePick = promisePick.filter((p) => String(p.promiseStatus || (p.open === false ? 'done' : 'open')) === 'open')
    }
  }
  if (promisePick.length) {
    const parts = []
    for (const p of promisePick.slice(0, 5)) {
      const cs3 = cardSlots(p, { ...opts, query: q })
      const pr = cs3.promise
      if (!pr) continue
      const stTxt = pr.status === 'done' ? '已兑现' : pr.status === 'forget' ? '已作罢' : '还没兑现'
      const when = pr.status === 'open'
        ? (fmtStamp(pr.madeAt) ? '，' + fmtStamp(pr.madeAt) + ' 说的' : '')
        : (fmtStamp(pr.closedAt) ? '，' + fmtStamp(pr.closedAt) : '')
      // 条件一般就在 what 里（「成了之后…」）；不再重复写“条件：”，省字给多值/旧新。
      parts.push('#' + p.id + ' ' + shortText(pr.what || p.title, 22) + '（' + stTxt + when + '）')
    }
    if (parts.length) {
      promiseLines.push('约定：' + parts.join('；') + '。')
      promiseLines.push('→ 状态照卡说；不把“成了”当兑现，不把作废当已兑现，不编“已买/已做”。')
    }
  }

  // 4) 未了事项
  const pendingLines = []
  let pendPool = relevant.filter((p) => PENDING_TEXT_RE.test(String(p.text || '')))
  if (!pendPool.length && qs.pending && (!qTokens.length || GENERIC_PENDING_Q.test(q))) pendPool = list
  const pendSeen = new Set()
  const pendCards = []
  for (const p of pendPool) {
    if (Number(p.supersededBy) > 0) continue
    const cs4 = cardSlots(p, { ...opts, query: q })
    if (!cs4.pending.length) continue
    const shown = cs4.pending.filter((c) => !pendSeen.has(cs4.id + '|' + c)).slice(0, 3)
    if (!shown.length) continue
    for (const c of shown) pendSeen.add(cs4.id + '|' + c)
    pendCards.push('#' + cs4.id + ' ' + shown.join('；'))
    if (pendCards.length >= 2) break
  }
  if (pendCards.length) {
    pendingLines.push('未了：' + pendCards.join('；') + '。')
    pendingLines.push('→ 只答卡里写到的进度；没写“已完成”的别替它完成；缺哪块明说缺。')
  }

  // 5) 原话/证据
  const quoteLines = []
  const qPool = relevant.length ? relevant : active.slice(0, 6)
  const qCards = qPool.map((p) => cardSlots(p, { ...opts, query: q })).filter(Boolean)
  const userQuotes = qCards.filter((c) => c.quote && c.quote.who === 'user')
  if (qs.quote || qs.attribution) {
    if (userQuotes.length) {
      quoteLines.push('原话（你，逐字）：' + userQuotes.slice(0, 2).map((c) => '"' + clip(c.quote.text, 36) + '"（#' + c.id + '）').join('；'))
    } else if (qs.quote) {
      quoteLines.push('原话：这次候选里没记到你的逐字原话；别加引号冒充，只能写“大意是…”。')
    }
  }
  if (qs.quote || qs.evidence) {
    const nQuote = qCards.filter((c) => c.quote && c.quote.who === 'user').length
    const nOld = qCards.filter((c) => c.quote && c.quote.who !== 'user').length
    const nSum = qCards.filter((c) => !c.quote).length
    if (qCards.length) quoteLines.push('证据：有原话 ' + nQuote + ' 张；旧证据/摘要 ' + (nOld + nSum) + ' 张（旧证据只当线索，不当原话）。')
  }

  // 6) 规矩（In Sight：只取同题/命中约束的规矩卡，不全海搬）
  const ruleLines = []
  const ruleCards = list.filter((p) => (p.rule === true || p.kind === 'taboo') && !p.archived && !p.supersededBy)
  const relRules = ruleCards.filter((p) => (qTokens.length ? relIds.has(Number(p.id)) : qs.constraint))
  if (relRules.length && (qs.constraint || qs.promise || qs.correction || qs.pending || qs.state || qInfo.slots.length >= 2)) {
    ruleLines.push('规矩：' + relRules.slice(0, 2).map((p) => '#' + p.id + ' ' + shortText(p.title || p.text, 22) + '（必须守）').join('；') + '。')
  }

  // 7) 必答槽
  const mustLines = []
  if (numLines.length || oldLines.length || promiseLines.length || pendingLines.length || quoteLines.length) {
    const ac = answerChecklist(q)
    const core = ac.lines.filter((x) => !/只答卡上有的/.test(x))
    if (core.length) mustLines.push('必答：' + core.slice(0, 2).join('；') + '。')
  }

  rowCount = oldLines.length + (numLines.length ? 1 : 0) + conflictLines.length + (promiseLines.length ? 1 : 0)
    + (pendingLines.length ? 1 : 0) + quoteLines.length + ruleLines.length

  // 组装（按优先级；总行数/字数封顶）
  const allLines = [
    '【事实槽位·只作答题提示；以卡文为准】',
    ...mustLines,
    ...oldLines,
    ...numLines,
    ...conflictLines,
    ...promiseLines,
    ...pendingLines,
    ...quoteLines,
    ...ruleLines,
  ]
  // 去重、限长（保留标题行）；必答/旧新/多版本/未了/约定/原话 优先于规矩
  const uniq = []
  for (const l of allLines) {
    const t = String(l || '').trim()
    if (!t || uniq.includes(t)) continue
    uniq.push(t)
  }
  const maxLines = Math.max(2, Number(opts.maxLines) || SLOT_MAX_LINES)
  const maxChars = Math.max(120, Number(opts.maxChars) || SLOT_MAX_CHARS)
  const maxBody = maxLines - 1
  const body = []
  let used = [...uniq[0]].length
  for (let i = 1; i < uniq.length; i++) {
    const l = uniq[i]
    if (body.length >= maxBody) break
    if (used + [...l].length + 1 > maxChars) {
      // 前面的行尽量保留；放不下就停（不切半句）
      if (body.length >= 2) break
      const room = Math.max(20, maxChars - used - 2)
      const cut = clip(l, room)
      if (cut) { body.push(cut); used += [...cut].length + 1 }
      break
    }
    body.push(l); used += [...l].length + 1
  }
  // 只有“必答”一行、没有实际槽位内容 → 不出块（避免空提示）
  const injected = rowCount > 0
  if (!injected) return null
  const linesOut = [uniq[0], ...body]
  const text = linesOut.join('\n')
  const meta = { old: oldLines.length, numbers: numLines.length ? 1 : 0, conflicts: conflictLines.length, promises: promiseLines.length ? 1 : 0, pending: pendingLines.length ? 1 : 0, quote: quoteLines.length, rules: ruleLines.length }
  return { text, lines: linesOut, slots: qInfo.slots, meta, injected: true }
}

/** 便捷：只要文本；没命中返回空串。 */
export function slotBlockText(query, cards, opts = {}) {
  const b = slotBlock(query, cards, opts)
  return b ? b.text : ''
}
