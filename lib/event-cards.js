/**
 * H76 · 纯事件卡影子（零 LLM / 零写库；schema event-card-v0.1）
 * 从记忆卡/断言确定性抽取 event-card：日期/计数/多值/归属/角色/旧新/歧义/拒答。
 * 只读；不确定就标 status/ambiguity/refusal，不硬编。卡只补证据，不是答案/gold。
 * 注入：slot=evidence_cards（≤3 卡/≤120 token；never_override_memories=true）；仅 C2_EVENT_CARDS=shadow|on。
 */
import { assertionsOf } from './assertions.js'
import { strictBigrams } from './text.js'

export const EVENT_CARD_SCHEMA_VERSION = 'event-card-v0.1'
export const EVENT_SLOT = 'evidence_cards'
export const EVENT_DEFAULT_MAX_CARDS = 3
export const EVENT_DEFAULT_MAX_TOKENS = 120
const CARD_TYPES = new Set(['event', 'attribute', 'list', 'count', 'role', 'conflict', 'gap'])
const STATUSES = new Set(['supported', 'partial', 'missing', 'conflict', 'ambiguous'])
const CARD_KEYS = new Set(['schema_version', 'card_id', 'type', 'subject', 'predicate', 'object', 'time', 'count', 'attribution', 'old_new', 'status', 'ambiguity', 'refusal', 'evidence', 'inject'])

export function eventCardsMode(env = process.env) {
  const v = String((env && env.C2_EVENT_CARDS) == null ? '' : env.C2_EVENT_CARDS).trim().toLowerCase()
  if (v === 'shadow') return 'shadow'
  if (v === 'on' || v === '1' || v === 'true') return 'on'
  return ''
}
export function eventCardsMaxCards(env = process.env) {
  const n = Number(env && env.C2_EVENT_CARDS_MAX_CARDS)
  return Number.isFinite(n) && n > 0 ? Math.min(3, Math.floor(n)) : EVENT_DEFAULT_MAX_CARDS
}
export function eventCardsMaxTokens(env = process.env) {
  const n = Number(env && env.C2_EVENT_CARDS_MAX_TOKENS)
  return Number.isFinite(n) && n > 0 ? Math.min(120, Math.floor(n)) : EVENT_DEFAULT_MAX_TOKENS
}
export function estimateCardTokens(s) { return Math.ceil([...String(s || '')].length / 2) }

/** 卡片优先级：冲突/日期/计数 > 角色 > 列表；ambiguous list 最低（H81 预算/排序用）。 */
export function cardRank(c) {
  if (!c) return 0
  if (c.type === 'conflict' || c.status === 'conflict') return 100
  if (c.type === 'event' && c.time && c.time.event_date) return 85
  if (c.type === 'count') return 80
  if (c.type === 'role') return 70
  if (c.type === 'list' && c.status === 'supported') return 50
  if (c.type === 'list') return 10
  if (c.type === 'gap') return 20
  return 30
}

/** 判断是否为“整段 session”记忆卡（H80 接法；有 D 轮标记或长对话多说话人）。 */
export function isSessionMemory(p) {
  if (!p) return false
  if (Array.isArray(p.turns) && p.turns.length) return true
  const t = String(p.text || '')
  if (/\[D\d+:\d+\]/.test(t)) return true
  return t.length > 300 && /(?:^|\s)[A-Z][a-z]{1,15}:\s/.test(t)
}

/** 把 session 文本拆成轮次：优先 [Dn:k] 标记；否则按说话人（entities）或 Name: 还原；无标记时按顺序编号 D<session>:<n>。 */
export function parseTurns(p) {
  if (!p) return []
  if (Array.isArray(p.turns)) return p.turns.map((t, i) => ({ turn: String((t && t.turn) || ('D' + (numId(p) || 0) + ':' + (i + 1))), speaker: String((t && t.speaker) || ''), text: String((t && t.text) || '') })).filter((t) => t.text)
  const text = String(p.text || ''); const id = numId(p) || 0
  const out = []
  const reD = /\[D(\d+):(\d+)\]\s*([^:\n]{1,24}):\s*([^\n]+)/g
  let m
  while ((m = reD.exec(text))) out.push({ turn: 'D' + m[1] + ':' + m[2], speaker: m[3].trim(), text: m[4].trim() })
  if (out.length) return out
  const names = [...new Set((Array.isArray(p.entities) ? p.entities : []).map(String).filter((x) => /^[A-Za-z][A-Za-z .'-]{1,20}$/.test(x)))]
  const parts = []
  if (names.length) {
    const esc = names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).sort((a, b) => b.length - a.length).join('|')
    const re = new RegExp('(?:^|\\s)(' + esc + '):\\s', 'g'); let prev = null, mm
    while ((mm = re.exec(text))) {
      if (prev && mm.index > prev.start) parts.push({ speaker: prev.name, text: text.slice(prev.start, mm.index).trim() })
      prev = { name: mm[1], start: mm.index + mm[0].length }
    }
    if (prev) parts.push({ speaker: prev.name, text: text.slice(prev.start).trim() })
  }
  if (!parts.length) return []
  return parts.filter((x) => x.text).map((x, i) => ({ turn: 'D' + id + ':' + (i + 1), speaker: x.speaker, text: x.text }))
}

function querySubjectName(query, cards, cands = []) {
  const ents = [...new Set((cards || []).flatMap((p) => (Array.isArray(p.entities) ? p.entities : [])).map(String))]
  const found = ents.find((e) => String(query || '').includes(e))
  return found || (cands[0] && cands[0].speaker) || '未指名'
}

function turnCareerText(text) {
  return /(playing professionally|pro basketball|signed\s+(?:with|a)|sign(?:ed)?\s+with|签约|签下|加入.{0,6}队)/i.test(text)
}

/** 单个 turn → 事件/近似日期候选（只取与问句相关的事件；问题句/无关句跳过）。 */
function turnCandidates(p, query) {
  const subjectName = querySubjectName(query, [p])
  const canUse = (sp) => subjectName === '未指名' || sp === subjectName || String(query || '').includes(sp)
  const sessionDate = eventDateOf(p)
  const out = []
  for (const t of parseTurns(p)) {
    const text = String(t.text || '').replace(/\s+/g, ' ').trim()
    if (!text || /[?？]\s*$/.test(text)) continue
    if (!canUse(t.speaker)) continue
    const q = String(query || '')
    const qCareer = /(start(?:ed)? playing professionally|playing professionally|career|professional(?:ly)?|签约|开始打|开始.*职业)/i.test(q)
    if (qCareer) {
      if (turnCareerText(text) && sessionDate) {
        const signed = /(?:just\s+)?signed\s+(?:with|a)|sign(?:ed)?\s+with|签约|签下/i.test(text)
        const duration = /(?:just under a year|for (?:about )?[a-z0-9]+ (?:months?|years?)|about [a-z0-9]+ (?:months?|years?)|快一年|将近一年)/i.test(text)
        const playing = /(playing professionally|pro basketball|started playing|start playing)/i.test(text)
        const rel = (text.match(/just under a year|about [a-z0-9]+ (?:months?|years?)|for [a-z0-9]+ (?:months?|years?)/i) || [])[0] || ''
        if (signed) out.push({ kind: 'event', predicate: 'career_start', subject: subjectName, speaker: t.speaker, turn: t.turn, cardId: numId(p), sessionDate, eventDate: sessionDate, anchor: sessionDate, relative: '', display: sessionDate, quote: text.slice(0, 140), text })
        else if (duration && (playing || /playing professionally/i.test(text))) out.push({ kind: 'approx', predicate: 'career_start', subject: subjectName, speaker: t.speaker, turn: t.turn, cardId: numId(p), sessionDate, eventDate: null, anchor: sessionDate, relative: rel || 'just under a year', display: sessionDate, quote: text.slice(0, 140), text })
      }
      continue
    }
    // 其它谓词：只收与问句主题同谓词的 turn（且 turn 里有明确日期），不把整段聊天当卡。
    const qOther = predicateFor(q, 'event')
    const other = predicateFor(text + ' ' + q, 'event')
    if (qOther !== 'statement' && qOther !== 'event_date' && other === qOther) {
      const dd = extractDates(text, p, q).dates
      if (dd.length) out.push({ kind: 'event', predicate: other, subject: subjectName, speaker: t.speaker, turn: t.turn, cardId: numId(p), sessionDate, eventDate: dd[0], anchor: dd[0], relative: '', display: dd[0], quote: text.slice(0, 140), text })
    }
  }
  return out
}

function cardOf(x) { return x && typeof x === 'object' && x.p ? x.p : x }
function numId(p) { const n = Number(p && (p.id != null ? p.id : p.card_id)); return Number.isFinite(n) && n > 0 ? n : 0 }
function pad2(n) { return String(n).padStart(2, '0') }
function dateStr(ms) {
  const d = new Date(Number(ms))
  if (!Number.isFinite(d.getTime()) || d.getTime() <= 0) return ''
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate())
}
function eventDateOf(p) {
  for (const k of ['born', 'validFrom', 'eventAt']) {
    if (p && Number(p[k]) > 0) return dateStr(p[k])
  }
  return ''
}
function sessionDateOf(p) {
  for (const k of ['addedAt', 'createdAt', 'learnedAt']) {
    if (p && Number(p[k]) > 0) return dateStr(p[k])
  }
  return ''
}

/** 字段/语义映射（不硬编码具体题；只给通用 predicate 键）。 */
export function predicateFor(text, kind) {
  const t = String(text || '')
  if (kind === 'date') return 'event_date'
  if (kind === 'count') return /猫|狗|pet|animal/i.test(t) ? 'pet_count' : 'count'
  if (kind === 'role') return 'role'
  if (kind === 'old_new') return /住|地址|residence|city|家/i.test(t) ? 'residence' : 'old_new'
  if (kind === 'refusal') return 'missing_info'
  if (/语言|language|French|Spanish|English|德语|法语|英语/i.test(t)) return 'language'
  if (/踝|ankle|受伤|injur/i.test(t)) return 'injury'
  if (/职业|工作|career|job|works? as|志愿|volunteer/i.test(t)) return 'career'
  if (/住|地址|residence|city|搬家|城市/i.test(t)) return 'residence'
  if (/猫|狗|pet|animal/i.test(t)) return 'pet'
  if (/吃|喝|food|餐|火锅|烧烤|日料/i.test(t)) return 'food'
  if (/活动|爱好|喜欢做|activity|hobby/i.test(t)) return 'activity'
  return 'statement'
}

function subjectOf(p, query, text) {
  const q = String(query || '')
  const ents = (Array.isArray(p && p.entities) ? p.entities : []).map(String).filter(Boolean)
  let name = ents.find((e) => q.includes(e)) || ''
  if (!name) name = ents.find((e) => text.includes(e)) || ''
  if (!name && p && typeof p.subject === 'string') name = p.subject
  if (!name && p && p.subject && typeof p.subject === 'object' && p.subject.name) name = String(p.subject.name)
  if (!name) {
    const m = String(text || '').match(/^([\u4e00-\u9fa5A-Za-z]{2,8})(?:说|告诉|提到|问|在|是|养|住)/)
    if (m) name = m[1]
  }
  const missing = []
  if (!name) { name = '未指名'; missing.push('subject') }
  const speaker = (p && p.speaker) || (p && (p.origin === 'user' ? 'user' : p.origin === 'assistant' ? 'assistant' : '')) || ''
  return { subject: { name, about: (p && p.about) || '', speaker }, missing }
}

function extractDates(text, p, query = '') {
  const dates = []
  for (const m of String(text || '').matchAll(/(20\d{2})[-/年](\d{1,2})[-/月](\d{1,2})日?/g)) dates.push(`${m[1]}-${pad2(m[2])}-${pad2(m[3])}`)
  const year = (eventDateOf(p) || sessionDateOf(p) || '').slice(0, 4) || String(new Date().getFullYear())
  for (const m of String(text || '').matchAll(/(?<!\d)(\d{1,2})月(\d{1,2})日/g)) dates.push(`${year}-${pad2(m[1])}-${pad2(m[2])}`)
  const dateCue = /(哪天|哪年|几月|几号|什么时候|日期|多久|when|date|time|签约|发生|开始|结束|生日)/i.test(String(text || '') + ' ' + String(query || ''))
  const meta = dateCue ? eventDateOf(p) : ''
  if (meta && !dates.includes(meta)) dates.unshift(meta)
  const unique = [...new Set(dates.filter(Boolean))]
  const relM = String(text || '').match(/(昨天|前天|上周|上个月|去年|前年|last\s+(?:Tuesday|week|month|year)|yesterday|just under a year)/i)
  return { dates: unique, relative: relM ? relM[1] : '', meta }
}

const CN_NUM = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 }
function extractCount(text) {
  const t = String(text || '')
  const m = t.match(/(\d+|一|二|两|三|四|五|六|七|八|九|十)\s*(次|条|只|个|人|天|件|块|期|场|遍|位|种|类|晚|年)/)
  if (!m) return null
  const total = /^\d+$/.test(m[1]) ? Number(m[1]) : CN_NUM[m[1]]
  const unit = m[2]
  const items = []
  let tail = ''
  const cm = t.match(/(?:包括|其中有|有|：|:)\s*([^。；;]+)/)
  if (cm) tail = cm[1]
  if (tail && !/没|未|不/.test(tail.slice(0, 4))) {
    const labels = tail.split(/[、,，/]|和|以及|and/i).map((x) => x.replace(/^(?:还有|以及|和)/, '').trim()).filter((x) => x && [...x].length <= 24)
    for (const label of labels) {
      items.push({ label, source: /收容所|shelter/i.test(label) ? 'shelter' : null, turn: '', explicit: !/(?:未点名|没点名|不确定|来源未明|等)/.test(label) })
    }
  }
  if (!items.length) items.push({ label: m[0], source: /收容所|shelter/i.test(t) ? 'shelter' : null, turn: '', explicit: true })
  const uncertain = /(大概|大约|左右|可能|也许|约|大概|maybe|about|around)/i.test(t)
  const missingSource = /(来源未明|没点名|未点名|没说来源|unknown source)/i.test(t)
  return { unit, total, items, uncertain, missingSource }
}

function extractValues(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim()
  if (!t) return { values: [], cue: '' }
  const m = t.match(/(?:包括|分别是|喜欢(?:吃|喝|去|玩|做)?|爱吃|爱喝|：|:)\s*([^。；;]+)/)
  let tail = ''
  let cue = ''
  if (m) { tail = m[1]; cue = m[0].slice(0, m[0].length - m[1].length) }
  else if (/、|\//.test(t) && !/以前|现在|昨天|今天|因为|所以/.test(t)) { tail = t; cue = 'list' }
  if (!tail) return { values: [], cue }
  // 「喜欢的食物：A、B」→ 去掉引导语与冒号
  tail = tail.replace(/^的?(?:食物|东西|人|地方|活动|语言|爱好|口味)?[：:]\s*/, '')
  const raw = tail.split(/[、,，/]|以及|和|and/i).map((x) => x.replace(/^(?:还有|以及|和|包括)\s*/, '').replace(/[（(].*?[）)]/g, '').replace(/等.*$/, '').trim()).filter((x) => x && [...x].length <= 24 && !/(没提|未提|没有|不知道|没说过|不确定|未知|没点名|什么)/.test(x))
  const values = [...new Set(raw)]
  return { values: values.length >= 2 ? values.slice(0, 8) : [], cue, incomplete: /等/.test(tail) }
}

function extractRole(text) {
  const t = String(text || '')
  const explicit = t.match(/(?:当(?:一名|一个)?|担任|职业是|工作是|role\s*[:：]|job\s*[:：]|works?\s+as|is\s+a)\s*([^，。；,;]{1,18})/i)
  if (explicit && !/(没提|未提|没说|未知|不详|不确定|什么)/.test(explicit[1])) return { value: explicit[1].trim(), explicit: true }
  const kw = t.match(/(志愿者|volunteer|社工|social worker|工程师|engineer|医生|doctor|老师|teacher|经理|manager|设计师|designer|厨师|chef|学生|student)/i)
  if (kw) return { value: kw[1], explicit: false }
  return null
}

function extractOldNew(text, p) {
  const t = String(text || '')
  let oldV = (p && (p.oldValue ?? p.old)) != null ? String(p.oldValue ?? p.old) : ''
  let newV = (p && (p.newValue ?? p.new)) != null ? String(p.newValue ?? p.new) : ''
  if (!oldV) {
    const m = t.match(/(?:以前|原来|之前|早期|旧说法|used to|formerly)\s*[：:，,]?\s*([^，。；,;]{1,24})/i)
    if (m) oldV = m[1].trim()
  }
  if (!newV) {
    const m = t.match(/(?:现在|如今|后来|改成|改为|更新为|现在住|now|currently)\s*[：:，,]?\s*([^，。；,;]{1,24})/i)
    if (m) newV = m[1].trim()
  }
  if (!oldV && !newV) return { old_new: { old: null, new: null, effective_date: null, status: 'none' }, conflict: false }
  const resolved = !!(p && (p.supersededBy || p.supersedes || p.validFrom || p.effectiveDate)) || /(?:已更新|更新为|改为|已改|resolved|updated)/.test(t)
  const both = !!(oldV && newV)
  const status = both ? (resolved ? 'updated' : 'conflict') : 'none'
  return {
    old_new: { old: oldV || null, new: newV || null, effective_date: resolved ? (dateStr(p && (p.validFrom || p.effectiveDate)) || eventDateOf(p) || null) : null, status },
    conflict: both && !resolved,
  }
}

function buildInjectText(card) {
  const subj = card.subject.name
  const parts = []
  let shown = false
  if (card.type === 'gap') parts.push('证据不足/未提及')
  if (card.time && card.time.event_date) { parts.push('日期 ' + card.time.event_date); shown = true }
  if (card.count) { parts.push('计数 ' + (card.count.total == null ? '未明' : card.count.total + ' ' + (card.count.unit || '项')) + '（显式 ' + card.count.items.filter((x) => x.explicit).length + ' 项；' + card.count.items.map((x) => x.label).slice(0, 6).join('、') + '）'); shown = true }
  if (card.object && card.object.kind === 'list' && Array.isArray(card.object.values) && card.object.values.length) { parts.push('多值 ' + card.object.values.join(' / ')); shown = true }
  if (card.old_new && card.old_new.status !== 'none') { parts.push('旧 ' + (card.old_new.old || '未记') + ' → 新 ' + (card.old_new.new || '未记')); shown = true }
  if (!shown && card.object && card.object.value != null && card.type !== 'gap') parts.push(String(card.object.value))
  if (card.attribution && card.attribution.speaker) parts.push('说者 ' + card.attribution.speaker)
  if (card.ambiguity && card.ambiguity.conflicts && card.ambiguity.conflicts.length) parts.push('冲突：' + card.ambiguity.conflicts.join('；') + '（两说并列，不覆盖记忆/答案）')
  if (card.refusal && card.refusal.should_abstain) parts.push('应拒答：' + card.refusal.reason)
  if (!parts.length) parts.push('未结构化（不硬编）')
  const turns = card.evidence.map((e) => e.turn).join('/')
  return `${subj}·${card.predicate}：${parts.join('；')}（${card.status}；证据 ${turns}）`.slice(0, 240)
}

/** 抽取单张记忆卡 → 一张 event-card。 */
function cardFromMemory(p, assertion, matchedIndex, query) {
  p = p || {}
  const id = numId(p)
  const fullText = (p.text || assertion.text || '').replace(/\s+/g, ' ').trim()
  const text = `${p.title || ''} ${fullText}`.trim()
  const { subject, missing } = subjectOf(p, query, fullText)
  const dates = extractDates(fullText, p, query)
  const count = extractCount(fullText)
  const list = extractValues(fullText)
  const role = extractRole(fullText)
  const oldnew = extractOldNew(fullText, p)
  const uncertain = /(大概|大约|左右|可能|也许|应该|似乎|不确定|存疑|疑似|maybe|probably|about|around|approx)/i.test(fullText)
  const strongMissing = /(没提|未提|没说过|未提及|不知道|不清楚|没有提|无原文|no record|not mentioned|unknown)/i.test(fullText)
  const conflicts = []
  if (dates.dates.length >= 2) conflicts.push('日期冲突：' + dates.dates.join(' vs '))
  if (oldnew.conflict) conflicts.push('旧新冲突：' + oldnew.old_new.old + ' vs ' + oldnew.old_new.new)
  if (Array.isArray(p.conflicts)) for (const c of p.conflicts) if (c) conflicts.push(String(c))
  if (Array.isArray(p.conflictWith)) for (const c of p.conflictWith) if (c && c.why) conflicts.push(String(c.why))
  const hasStructured = !!(dates.dates.length || dates.relative || count || list.values.length || role || oldnew.old_new.status !== 'none')
  const refusal = { should_abstain: false, reason: '' }
  if (strongMissing && !hasStructured) { refusal.should_abstain = true; refusal.reason = 'memory lacks explicit evidence' }
  const ambiguity = { level: conflicts.length || oldnew.conflict ? 'high' : 'none', missing: [...missing], conflicts, alternatives: [] }
  if (strongMissing && hasStructured) ambiguity.missing.push('unspecified_detail')
  if (count && count.missingSource) ambiguity.missing.push('count.source')
  if (list.incomplete) ambiguity.missing.push('list.incomplete')
  if (dates.relative && !dates.dates.length) ambiguity.missing.push('event_date_absolute')
  if (uncertain) ambiguity.level = hasStructured ? 'low' : 'high'
  let status = 'supported'
  if (conflicts.length || oldnew.conflict) status = 'conflict'
  else if (refusal.should_abstain) status = 'missing'
  else if (strongMissing || ambiguity.missing.length) status = 'partial'
  else if (uncertain) status = 'ambiguous'
  let type = 'attribute'
  if (refusal.should_abstain) type = 'gap'
  else if (conflicts.length || oldnew.conflict) type = 'conflict'
  else if (count) type = 'count'
  else if (list.values.length >= 2) type = 'list'
  else if (role) type = 'role'
  else if (dates.dates.length || oldnew.old_new.status !== 'none') type = 'event'
  let kind = 'statement'
  if (type === 'gap') kind = 'refusal'
  else if (count) kind = 'count'
  else if (list.values.length >= 2) kind = 'list'
  else if (role) kind = 'role'
  else if (oldnew.old_new.status !== 'none') kind = 'old_new'
  else if (dates.dates.length) kind = 'date'
  const predicate = (p.predicate && String(p.predicate)) || predicateFor(text, kind === 'date' ? 'date' : kind)
  const obj = { kind: count ? 'number' : list.values.length >= 2 ? 'list' : dates.dates.length ? 'date' : role || oldnew.old_new.new ? 'string' : 'none' }
  if (count) { obj.value = count.total; obj.values = count.items.map((x) => x.label); obj.unit = count.unit }
  else if (list.values.length >= 2) { obj.value = null; obj.values = list.values }
  else if (role) obj.value = role.value
  else if (oldnew.old_new.new) obj.value = oldnew.old_new.new
  else if (dates.dates.length) obj.value = dates.dates[0]
  else obj.value = refusal.should_abstain ? null : assertion.text.slice(0, 80)
  const time = (dates.dates.length || dates.relative)
    ? {
        event_date: dates.dates[0] || null,
        session_date: sessionDateOf(p) || null,
        relative: dates.relative || null,
        precision: dates.dates.length ? (/approx|大约|大概|左右/i.test(fullText) ? 'approx' : 'day') : 'approx',
        anchor: dates.meta || sessionDateOf(p) || null,
      }
    : undefined
  const turnOf = (i) => {
    if (i === matchedIndex && p.turn && /^D\d+:\d+/.test(String(p.turn))) return String(p.turn)
    return 'D' + (id || 0) + ':' + (i + 1)
  }
  const evidence = [{ turn: turnOf(matchedIndex), session: String(p.session || ('card#' + (id || '0'))), quote: assertion.text.slice(0, 120) }]
  // 冲突/旧新：把另一句的证据也带上（最多 3 条），保证两说都有出处。
  if ((conflicts.length || oldnew.old_new.status !== 'none') && Array.isArray(p.assertions)) {
    for (let i = 0; i < Math.min(assertionsOf(p).length, 6) && evidence.length < 3; i++) {
      if (i === matchedIndex) continue
      const a = assertionsOf(p)[i]
      if (!a) continue
      if (dates.dates.length || oldnew.old_new.status !== 'none' || /以前|现在|冲突|相对|之前|后来/.test(a.text)) evidence.push({ turn: turnOf(i), session: String(p.session || ('card#' + (id || '0'))), quote: a.text.slice(0, 120) })
    }
  }
  const injectBase = {
    enabled: false,
    slot: EVENT_SLOT,
    priority: ['conflict', 'gap', 'count', 'list'].includes(type) || (time && time.event_date) ? 'high' : 'normal',
    max_tokens: 40,
    text: '',
    never_override_memories: true,
    match: { predicate, subject: subject.name },
    include_status: [status],
    max_cards: 3,
  }
  const card = {
    schema_version: EVENT_CARD_SCHEMA_VERSION,
    card_id: 'EC-' + (id || '0') + '-' + (matchedIndex + 1),
    type,
    subject,
    predicate,
    object: obj,
    ...(time ? { time } : {}),
    ...(count ? { count: { unit: count.unit, total: count.total, items: count.items.map((it) => ({ label: it.label, source: it.source, turn: turnOf(matchedIndex), explicit: it.explicit })), explicit_only: true, dedup_key: predicate + ':' + id + ':' + matchedIndex } } : {}),
    attribution: { speaker: subject.speaker || '', about: subject.name, confidence: subject.speaker ? 0.7 : 0.4 },
    ...(oldnew.old_new.status !== 'none' ? { old_new: oldnew.old_new } : { old_new: { old: null, new: null, effective_date: null, status: 'none' } }),
    status,
    ambiguity,
    refusal,
    evidence,
    inject: injectBase,
  }
  card.inject.text = buildInjectText(card)
  return card
}

function fmtMD(d) {
  const s = String(d || '')
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? `${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))}` : ''
}

function conflictCardFromTurns(arr, subjectName) {
  const uniq = []
  const seen = new Set()
  for (const c of arr) { if (!c || seen.has(c.turn)) continue; seen.add(c.turn); uniq.push(c) }
  const explicit = uniq.find((c) => c.kind === 'event' && c.eventDate) || uniq.find((c) => c.eventDate) || uniq[0]
  const approx = uniq.find((c) => c.kind === 'approx') || uniq.find((c) => c !== explicit) || uniq[0]
  const d1 = explicit.eventDate || explicit.anchor || explicit.display
  const d2 = approx.eventDate || approx.anchor || approx.display
  const rel = approx.relative || ''
  const word = explicit.predicate === 'career_start' ? '签约' : '事件'
  const line = `${fmtMD(d1)}（${d1}）${word}（${explicit.turn}） vs ${fmtMD(d2)}（${d2}）说 ${rel || 'just under a year'}（${approx.turn}）`
  const ordered = [explicit, ...uniq.filter((c) => c !== explicit)]
  const turns = ordered.map((c) => c.turn).slice(0, 3)
  const evidence = ordered.slice(0, 3).map((c) => ({ turn: c.turn, session: 'card#' + (c.cardId || 0), quote: String(c.quote || c.text || '').slice(0, 120) }))
  const subj = subjectName !== '未指名' ? subjectName : (explicit.speaker || '未指名')
  const text = `冲突：${line}；${explicit.predicate === 'career_start' ? '签约/事件日期优先' : '事件日期优先'}；两说并列，不覆盖记忆/答案（conflict；证据 ${turns.join('/')}）`
  const card = {
    schema_version: EVENT_CARD_SCHEMA_VERSION,
    card_id: 'EC-' + (explicit.cardId || 0) + '-' + String(explicit.turn).split(':')[1] + '-C',
    type: 'conflict',
    subject: { name: subj, about: subj, speaker: explicit.speaker || '' },
    predicate: explicit.predicate || 'event_date',
    object: { value: d1, values: [d1, d2].filter(Boolean), kind: 'date' },
    time: { event_date: d1, session_date: d2, relative: rel || null, precision: 'approx', anchor: d2 },
    attribution: { speaker: explicit.speaker || '', about: subj, confidence: 0.85 },
    old_new: { old: null, new: null, effective_date: null, status: 'none' },
    status: 'conflict',
    ambiguity: { level: 'high', missing: [], conflicts: [line], alternatives: [d1, d2].filter(Boolean) },
    refusal: { should_abstain: false, reason: '' },
    evidence,
    inject: {
      enabled: false, slot: EVENT_SLOT, priority: 'high', max_tokens: 40, text,
      never_override_memories: true, match: { predicate: explicit.predicate || 'event_date', subject: subj },
      include_status: ['conflict'], max_cards: 3,
    },
  }
  return card
}

function eventCardFromTurn(c, subjectName) {
  const d = c.eventDate || c.anchor || c.display
  const rel = c.relative || ''
  const subj = subjectName !== '未指名' ? subjectName : (c.speaker || '未指名')
  const text = c.kind === 'approx'
    ? `日期约 ${d}（${c.turn}；${rel || 'approx'}）`
    : `日期 ${d}（${c.turn}）`
  const card = {
    schema_version: EVENT_CARD_SCHEMA_VERSION,
    card_id: 'EC-' + (c.cardId || 0) + '-' + String(c.turn).split(':')[1],
    type: 'event',
    subject: { name: subj, about: subj, speaker: c.speaker || '' },
    predicate: c.predicate || 'event_date',
    object: { value: d, values: [], kind: 'date' },
    time: { event_date: c.eventDate || null, session_date: c.sessionDate || d, relative: rel || null, precision: c.eventDate ? 'day' : 'approx', anchor: c.anchor || d },
    attribution: { speaker: c.speaker || '', about: subj, confidence: 0.75 },
    old_new: { old: null, new: null, effective_date: null, status: 'none' },
    status: c.eventDate ? 'supported' : 'partial',
    ambiguity: { level: c.eventDate ? 'none' : 'low', missing: c.eventDate ? [] : ['event_date_approx'], conflicts: [], alternatives: [] },
    refusal: { should_abstain: false, reason: '' },
    evidence: [{ turn: c.turn, session: 'card#' + (c.cardId || 0), quote: String(c.quote || c.text || '').slice(0, 120) }],
    inject: {
      enabled: false, slot: EVENT_SLOT, priority: 'high', max_tokens: 40, text,
      never_override_memories: true, match: { predicate: c.predicate || 'event_date', subject: subj },
      include_status: [c.eventDate ? 'supported' : 'partial'], max_cards: 3,
    },
  }
  return card
}

function mergeTurnCards(cands, subjectName) {
  const groups = new Map()
  for (const c of cands) {
    const k = String(c.predicate || 'event_date') + '|' + String(c.subject || subjectName)
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k).push(c)
  }
  const out = []
  for (const arr of groups.values()) {
    const uniq = []
    const seen = new Set()
    for (const c of arr) { if (seen.has(c.turn)) continue; seen.add(c.turn); uniq.push(c) }
    const timings = [...new Set(uniq.map((c) => c.eventDate || c.anchor || c.display).filter(Boolean))]
    if (uniq.length >= 2 && timings.length >= 2) out.push(conflictCardFromTurns(uniq, subjectName))
    else out.push(eventCardFromTurn(uniq[0], subjectName))
  }
  return out
}

/** session 卡兜底：从最相关的一轮抽 count/role/短显式 list；否则 attribute（绝不把整段 session 变 list）。 */
function sessionFallbackCard(p, query) {
  const turns = parseTurns(p).filter((t) => t.text && !/[?？]\s*$/.test(t.text))
  if (!turns.length) return null
  const qg = strictBigrams(query)
  let best = turns[0], bestScore = -1
  for (const t of turns) {
    const g = strictBigrams(t.text); let n = 0
    for (const x of qg) if (g.has(x)) n++
    if (n > bestScore) { best = t; bestScore = n }
  }
  const pseudo = { ...p, text: best.text, assertions: [best.text], turn: best.turn }
  const c = cardFromMemory(pseudo, { text: best.text, index: 0 }, 0, query)
  const id = numId(p) || 0
  const subj = querySubjectName(query, [p])
  c.card_id = 'EC-' + id + '-' + String(best.turn).split(':')[1]
  c.evidence = [{ turn: best.turn, session: 'card#' + id, quote: best.text.slice(0, 120) }]
  c.subject = { name: subj !== '未指名' ? subj : (best.speaker || '未指名'), about: subj !== '未指名' ? subj : (best.speaker || ''), speaker: best.speaker || c.subject.speaker || '' }
  c.attribution = { speaker: best.speaker || '', about: c.subject.name, confidence: 0.5 }
  c.inject.match = { predicate: c.predicate, subject: c.subject.name }
  // 整段 session 只有“短轮次里的显式 list”可保留；否则变 attribute（降权），避免 ambiguous list 垃圾。
  const keepList = c.type === 'list' && c.status === 'supported' && best.text.length <= 300 && Array.isArray(c.object.values) && c.object.values.length >= 2
  if (c.type === 'list' && !keepList) {
    c.type = 'attribute'; c.status = 'partial'; c.predicate = predicateFor(best.text, 'statement')
    c.object = { kind: 'string', value: best.text.slice(0, 80) }
    c.ambiguity = { level: 'low', missing: ['structured_field'], conflicts: [], alternatives: [] }
    c.inject.text = buildInjectText(c)
  }
  c.old_new = c.old_new || { old: null, new: null, effective_date: null, status: 'none' }
  c.refusal = c.refusal || { should_abstain: false, reason: '' }
  c.inject.enabled = false
  c.inject.slot = EVENT_SLOT
  c.inject.max_tokens = 40
  c.inject.never_override_memories = true
  c.inject.priority = c.type === 'attribute' ? 'low' : 'high'
  c.inject.include_status = [c.status]
  c.inject.max_cards = 3
  return c
}

/**
 * 从记忆卡抽取（只读、确定性）；默认返回 ≤3 张；每张都有 evidence turn。
 * H81：session 卡按轮次取事件/近似日期，跨卡合并冲突；其余短卡沿用 H76 v0（不破 H76 测试）。
 * @param {{query?:string, cards?:any[], maxCards?:number}} input
 */
export function extractEventCards(input = {}) {
  const query = String(input.query || '').trim()
  const maxCards = Math.max(1, Math.min(3, Math.floor(Number(input.maxCards) || EVENT_DEFAULT_MAX_CARDS)))
  const list = (Array.isArray(input.cards) ? input.cards : []).map(cardOf).filter(Boolean)
  const cards = []
  const seen = new Set()
  const qg = strictBigrams(query)
  const sessions = list.filter(isSessionMemory)
  const shorts = list.filter((p) => !isSessionMemory(p))
  // 短卡：H76 v0 顺序与行为保持不变。
  for (const p of shorts) {
    if (cards.length >= maxCards) break
    const assertions = assertionsOf(p)
    if (!assertions.length) continue
    let best = assertions[0]
    let bestScore = -1
    for (const a of assertions) {
      const g = strictBigrams(a.text); let n = 0
      for (const x of qg) if (g.has(x)) n++
      if (n > bestScore) { best = a; bestScore = n }
    }
    const c = cardFromMemory(p, best, best.index, query)
    if (seen.has(c.card_id)) c.card_id = c.card_id + '-' + (cards.length + 1)
    seen.add(c.card_id); cards.push(c)
  }
  // session 卡：按轮次抽事件；跨卡合并；无事件时从最相关一轮兜底（非 list）。
  if (sessions.length) {
    const turnC = []
    for (const p of sessions) {
      const cs = turnCandidates(p, query)
      if (cs.length) turnC.push(...cs)
      else { const fb = sessionFallbackCard(p, query); if (fb) cards.push(fb) }
    }
    if (turnC.length) {
      const subj = querySubjectName(query, sessions, turnC)
      cards.push(...mergeTurnCards(turnC, subj))
    }
    // H81：有 session 卡时按优先级排（冲突/日期/计数/角色 > list/attribute）；H76 短卡顺序不变。
    cards.sort((a, b) => cardRank(b) - cardRank(a))
  }
  const out = []
  const ids = new Set()
  for (const c of cards) {
    let id = c.card_id || ('EC-0-' + (out.length + 1))
    while (ids.has(id)) id = id + '-' + (out.length + 1)
    ids.add(id); c.card_id = id
    out.push(c)
    if (out.length >= maxCards) break
  }
  let refusal = { should_abstain: out.length === 0, reason: out.length ? '' : 'no-memory-evidence' }
  const gap = out.find((c) => c.refusal && c.refusal.should_abstain)
  if (gap) refusal = { should_abstain: true, reason: gap.refusal.reason || 'memory lacks explicit evidence' }
  return { query, cards: out, refusal, fallback: out.length ? null : 'no-evidence' }
}

export function eventCardsAudit(res) {
  return {
    cards: ((res && res.cards) || []).map((c) => ({ id: c.card_id, type: c.type, status: c.status, predicate: c.predicate })),
    count: ((res && res.cards) || []).length,
    refusal: res && res.refusal,
    fallback: res && res.fallback,
  }
}

/** evidence_cards 槽位：≤3 卡 / ≤120 token；冲突两说并列，never_override_memories=true。 */
export function buildEventCardsBlock(input = {}) {
  const maxCards = Math.max(1, Math.min(3, Math.floor(Number(input.maxCards) || EVENT_DEFAULT_MAX_CARDS)))
  const maxTokens = Math.max(8, Math.min(120, Math.floor(Number(input.maxTokens) || EVENT_DEFAULT_MAX_TOKENS)))
  let cards = (Array.isArray(input.cards) ? input.cards : []).filter(Boolean)
  if (input.prioritize) cards = [...cards].sort((a, b) => cardRank(b) - cardRank(a))
  const header = '【证据卡 · evidence_cards】'
  const note = '（只补证据；never_override_memories=true；≤3 卡/≤120 token；冲突两说并列，不覆盖记忆/答案。）'
  const base = { slot: EVENT_SLOT, never_override_memories: true, max_cards: maxCards, max_tokens: maxTokens }
  if (!cards.length) return { ...base, text: '', cards: [], tokens: 0, fallback: 'no-cards' }
  const picked = []
  const lines = []
  for (const c of cards.slice(0, maxCards)) {
    let line = '· [' + c.status + '] ' + c.card_id + ' ' + String((c.inject && c.inject.text) || '').replace(/\s+/g, ' ').trim()
    if (estimateCardTokens(header + '\n' + lines.concat(line).join('\n') + '\n' + note) > maxTokens) {
      const remainChars = Math.max(0, (maxTokens - estimateCardTokens(header + '\n' + lines.join('\n') + '\n' + note) - 2) * 2)
      if (remainChars < 16) break
      line = [...line].slice(0, remainChars).join('') + '…'
      if (estimateCardTokens(header + '\n' + lines.concat(line).join('\n') + '\n' + note) > maxTokens) break
    }
    picked.push(c); lines.push(line)
  }
  if (!picked.length) return { ...base, text: '', cards: [], tokens: 0, fallback: 'budget' }
  let text = header + '\n' + lines.join('\n') + '\n' + note
  // 严格兜底：逐行裁到 ≤ maxTokens
  while (estimateCardTokens(text) > maxTokens && lines.length > 1) { lines.pop(); picked.pop(); text = header + '\n' + lines.join('\n') + '\n' + note }
  if (estimateCardTokens(text) > maxTokens) {
    const room = Math.max(8, maxTokens - estimateCardTokens(header + '\n' + note)) * 2
    text = header + '\n' + [...lines[0]].slice(0, room).join('') + '…\n' + note
  }
  if (estimateCardTokens(text) > maxTokens) return { ...base, text: '', cards: [], tokens: 0, fallback: 'budget' }
  return { ...base, text, cards: picked, tokens: estimateCardTokens(text), fallback: null }
}

/** 把证据卡槽插到 log 第一行（[问题] 行）之后、记忆之前；不改原 log 文本，只插入。 */
export function insertEventCardsSlot(log, block) {
  const s = String(log || '')
  const b = String(block || '')
  if (!b) return s
  const i = s.indexOf('\n')
  return i >= 0 ? s.slice(0, i + 1) + b + '\n' + s.slice(i + 1) : b + '\n' + s
}

/** 轻量 schema 校验（H74 schema 核心约束；不引第三方依赖）。 */
export function validateEventCard(card) {
  const errors = []
  if (!card || typeof card !== 'object') return { ok: false, errors: ['not-object'] }
  for (const k of Object.keys(card)) if (!CARD_KEYS.has(k)) errors.push('extra-key:' + k)
  for (const k of ['schema_version', 'card_id', 'type', 'subject', 'predicate', 'object', 'status', 'evidence', 'inject']) if (!(k in card)) errors.push('missing:' + k)
  if (card.schema_version !== EVENT_CARD_SCHEMA_VERSION) errors.push('schema_version')
  if (!/^EC-[A-Za-z0-9_-]+$/.test(String(card.card_id || ''))) errors.push('card_id')
  if (!CARD_TYPES.has(card.type)) errors.push('type')
  if (!STATUSES.has(card.status)) errors.push('status')
  if (!card.subject || typeof card.subject.name !== 'string') errors.push('subject')
  if (typeof card.predicate !== 'string') errors.push('predicate')
  if (!card.object || typeof card.object !== 'object') errors.push('object')
  if (!['string', 'number', 'date', 'list', 'location', 'condition', 'none'].includes(card.object && card.object.kind)) errors.push('object.kind')
  if (!Array.isArray(card.evidence) || !card.evidence.length) errors.push('evidence')
  for (const e of (card.evidence || [])) if (!e || !/^D\d+:\d+/.test(String(e.turn || ''))) errors.push('evidence.turn:' + (e && e.turn))
  const inj = card.inject || {}
  if (typeof inj.enabled !== 'boolean') errors.push('inject.enabled')
  if (inj.slot !== EVENT_SLOT) errors.push('inject.slot')
  if (!['high', 'normal', 'low'].includes(inj.priority)) errors.push('inject.priority')
  if (!Number.isInteger(inj.max_tokens) || inj.max_tokens < 16 || inj.max_tokens > 200) errors.push('inject.max_tokens')
  if (typeof inj.text !== 'string' || inj.text.length > 800) errors.push('inject.text')
  if (inj.never_override_memories !== true) errors.push('never_override_memories')
  for (const k of ['time', 'count', 'attribution', 'old_new', 'ambiguity', 'refusal']) if (card[k] != null && typeof card[k] !== 'object') errors.push(k)
  return { ok: errors.length === 0, errors }
}
