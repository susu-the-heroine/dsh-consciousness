/**
 * T-P2-15（H470）· 每海内存 eventIndex + 日期问过滤/排序/as-of/算差/计划-实际 + eventMissing。
 * ================================================================================
 * 语义（与研究 §3.2 对齐，不新增第四个时间戳）：
 *   事在 t0/t1 = eventDate / 高置信 eventDateHint / 文本明确日期（相对日锚 born）→ 日号（天）
 *   记于 born   = 卡片记录日（只做「记于」展示，不顶事件日）
 *   validFrom/validUntil = 事实有效区间（as-of 用；缺省时 validFrom 落 born）
 *   问时 today/asOf = 宿主 today / C2_TODAY / C2_TZ；缺失（很老/无日期/生日）显式 eventMissing。
 * 索引：SoA 紧凑数组（约 28 字节/卡 + 排序 4 字节），50k 卡 ≤2MB；懒建、按数组/版本失效。
 * 查询：先把 事件日窗口 [lo,hi] / as-of / 计划-实际 / alive 过滤，再按问句词打分；排序按事件日（可升/降）。
 * 计划/实际：未来相对日（明天/后天/下周/下个月/明年）、显式未来日、日期附近计划词 → plan；
 *   查询默认 actual（只列已发生），plan 模式/计划问句才列计划；时间线里 [计划] 另标。
 * 不猜：无日期/生日/被拒的卡 → eventMissing（不拿 born/addedAt 顶）。
 * 开关：C2_EVENT_INDEX=on(默认)|shadow|off；未设/空=on，显式 off/0/false 才关（回退）。纯函数 + 进程内缓存（零 IO、零 LLM）。
 */
import { eventMetaOfCard } from './event-date.js'
import { parseTemporal } from './temporal.js'

const DAY = 86400000
const F_ALIVE = 1
const F_PLAN = 2
const F_MISSING = 4
const F_VALIDUNTIL = 8
const F_ARCHIVED = 16
const F_SUSPICIOUS = 32
const F_RANGE = 64
const PREC = { missing: 0, day: 1, week: 2, month: 3, year: 4 }
const PREC_NAME = ['missing', 'day', 'week', 'month', 'year']
const SRC = { missing: 0, field: 1, explicit: 2, relative: 3, quote: 4, derived: 5 }
const SRC_NAME = ['missing', 'field', 'explicit', 'relative', 'quote', 'derived']
const MAX_WINDOW_IDS = 5000

const p2 = (n) => String(n).padStart(2, '0')

export function eventIndexMode(env = process.env) {
  const v = String((env && env.C2_EVENT_INDEX) == null ? '' : env.C2_EVENT_INDEX).trim().toLowerCase()
  // H555：默认 on（未设/空/on/1/true 都是 on）；只有显式 off/0/false/no 才关，可随时回退。
  if (v === 'off' || v === '0' || v === 'false' || v === 'no') return ''
  if (v === 'shadow' || v === 'audit') return 'shadow'
  return 'on'
}

/**
 * H555：检索侧重排（eventAwareOrder）单独设门，默认关。
 * 原因：默认 on 时「那晚/那天」内容题被窗口重排，L1 hard32 hit@1 22→20、coverage 67→66（H555 A/B）。
 * 默认 on 只加时间线/台账/早路，不改检索排序；显式 C2_EVENT_INDEX=on 仍开重排（保持 H470 语义），
 * 也可用 C2_EVENT_INDEX_REORDER=on|off 单独覆盖。
 */
export function eventIndexReorderMode(env = process.env) {
  const exp = env && env.C2_EVENT_INDEX_REORDER
  if (exp != null && String(exp).trim() !== '') {
    const v = String(exp).trim().toLowerCase()
    return v === 'on' || v === '1' || v === 'true'
  }
  const v = String((env && env.C2_EVENT_INDEX) == null ? '' : env.C2_EVENT_INDEX).trim().toLowerCase()
  return v === 'on' || v === '1' || v === 'true'
}

/* ------------------------------------------------------------------ *
 * 日期/天号（无时区漂移：卡片事件日是日历日 YYYY-MM-DD；天号用 UTC 算）
 * ------------------------------------------------------------------ */
export function dayNumOfYmd(s) {
  if (s == null) return 0
  const str = typeof s === 'string' ? s : String(s)
  let y = 0, mo = 0, d = 0
  // 快路径：YYYY-MM-DD（50k 基准每卡都走这里）
  if (str.length === 10) {
    let ok = true
    for (let k = 0; k < 10; k++) {
      const c = str.charCodeAt(k)
      if (k === 4 || k === 7) { if (c !== 45) { ok = false; break } }
      else if (c < 48 || c > 57) { ok = false; break }
    }
    if (ok) {
      y = (str.charCodeAt(0) - 48) * 1000 + (str.charCodeAt(1) - 48) * 100 + (str.charCodeAt(2) - 48) * 10 + (str.charCodeAt(3) - 48)
      mo = (str.charCodeAt(5) - 48) * 10 + (str.charCodeAt(6) - 48)
      d = (str.charCodeAt(8) - 48) * 10 + (str.charCodeAt(9) - 48)
    } else {
      const m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(str)
      if (!m) return 0
      y = Number(m[1]); mo = Number(m[2]); d = Number(m[3])
    }
  } else {
    const m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(str.trim())
    if (!m) return 0
    y = Number(m[1]); mo = Number(m[2]); d = Number(m[3])
  }
  if (!(y >= 2000 && y <= 2100 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31)) return 0
  const t = Date.UTC(y, mo - 1, d)
  const z = new Date(t)
  if (z.getUTCFullYear() !== y || z.getUTCMonth() !== mo - 1 || z.getUTCDate() !== d) return 0
  return Math.floor(t / DAY)
}
export function ymdOfDayNum(n) {
  const d = new Date(Number(n) * DAY)
  return `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`
}
export function dayOfLocalMs(ms) {
  const n = Number(ms) || 0
  if (n <= 0) return 0
  // 固定偏移时区（如 Asia/Shanghai +8、UTC）：直接算术，省掉每卡 3 次 Date 分配（50k 基准）
  const off = localFixedOffsetMin()
  if (off != null) return Math.floor((n + off * 60000) / DAY)
  const d = new Date(n)
  return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY)
}
let _FIXED_OFF
function localFixedOffsetMin() {
  if (_FIXED_OFF !== undefined) return _FIXED_OFF
  try {
    const mons = [0, 3, 6, 9]
    const seen = new Set(mons.map((m) => new Date(2026, m, 1).getTimezoneOffset()))
    _FIXED_OFF = seen.size === 1 ? -[...seen][0] : null
  } catch { _FIXED_OFF = null }
  return _FIXED_OFF
}
function addDayNum(n, delta) { return n + delta }

/** 解析 C2_TZ：+08:00 / UTC+8 / 480（分钟） / 8（小时 ≤14） / IANA 名（如 Asia/Shanghai）。返回东向分钟或 null。 */
export function parseTzOffsetMin(tzSpec, atMs = Date.now()) {
  if (tzSpec == null || tzSpec === '') return null
  const s = String(tzSpec).trim()
  if (!s) return null
  // 纯数字：|n|≤14 当小时（+8），否则当分钟（+480）
  if (/^[+-]?\d+(?:\.\d+)?$/.test(s)) {
    const n = Number(s)
    return Math.abs(n) <= 14 ? Math.round(n * 60) : Math.round(n)
  }
  let m = s.match(/^(?:UTC|GMT)?\s*([+-])(\d{1,2})(?::?(\d{2}))?$/i)
  if (m) return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] || 0))
  // IANA 名：Intl 求该时刻偏移
  try {
    const dtf = new Intl.DateTimeFormat('en-US', { timeZone: s, timeZoneName: 'longOffset' })
    const p = dtf.formatToParts(new Date(Number(atMs) || Date.now())).find((x) => x.type === 'timeZoneName')
    if (p && /GMT([+-])(\d{1,2}):?(\d{2})?/.test(p.value)) {
      const mm = p.value.match(/GMT([+-])(\d{1,2}):?(\d{2})?/)
      return (mm[1] === '-' ? -1 : 1) * (Number(mm[2]) * 60 + Number(mm[3] || 0))
    }
  } catch {}
  return null
}

/** 给定时区把 now 换成日历日；无时区用本机本地日（与现有 temporal 口径一致）。 */
export function todayStrInTz(now = Date.now(), tzSpec = '') {
  const off = parseTzOffsetMin(tzSpec, now)
  if (off != null) {
    const d = new Date(Number(now) + off * 60000)
    return `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`
  }
  if (tzSpec) {
    try {
      const dtf = new Intl.DateTimeFormat('en-CA', { timeZone: String(tzSpec), year: 'numeric', month: '2-digit', day: '2-digit' })
      const parts = Object.fromEntries(dtf.formatToParts(new Date(Number(now))).map((x) => [x.type, x.value]))
      if (parts.year) return `${parts.year}-${parts.month}-${parts.day}`
    } catch {}
  }
  const d = new Date(Number(now) || Date.now())
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`
}

const REL_DAY_DELTA = { 今天: 0, 今日: 0, 昨天: -1, 昨日: -1, 前天: -2, 大前天: -3, 明天: 1, 后天: 2, 大后天: 3 }
function anchorDayFrom(val, baseTodayDay) {
  if (val == null || val === '') return 0
  if (typeof val === 'number' && Number.isFinite(val)) return Number(val) > 1e11 ? dayOfLocalMs(val) : (Number(val) > 10000 ? Number(val) : 0)
  const s = String(val).trim()
  const ymd = dayNumOfYmd(s)
  if (ymd) return ymd
  if (REL_DAY_DELTA[s] != null) return baseTodayDay + REL_DAY_DELTA[s]
  const md = s.match(/^(\d{1,2})[-/月](\d{1,2})[日号]?$/)
  if (md) {
    const base = new Date(baseTodayDay * DAY)
    const y = base.getUTCFullYear()
    const n = dayNumOfYmd(`${y}-${p2(Number(md[1]))}-${p2(Number(md[2]))}`)
    return n || 0
  }
  return 0
}

/**
 * 问时上下文：today（YYYY-MM-DD，可被 opts.today / C2_TODAY 覆盖）、todayDay、anchorMs（本地正午，供 parseTemporal 按日历日算）、anchorDay（上下文给的「那天」）。
 */
export function resolveDayContext(opts = {}) {
  const env = opts.env || process.env
  const rawNow = opts.now != null ? Number(opts.now) : Date.now()
  const tzSpec = opts.tz != null ? opts.tz : (env ? env.C2_TZ : '')
  let rawToday = opts.today != null ? String(opts.today).trim() : ''
  if (!rawToday && env && env.C2_TODAY) rawToday = String(env.C2_TODAY).trim()
  let today = /^\d{4}-\d{2}-\d{2}$/.test(rawToday) ? rawToday : todayStrInTz(rawNow, tzSpec)
  if (rawToday && REL_DAY_DELTA[rawToday] != null) today = ymdOfDayNum(dayNumOfYmd(today) + REL_DAY_DELTA[rawToday])
  const todayDay = dayNumOfYmd(today)
  const base = new Date(todayDay * DAY)
  const anchorMs = new Date(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate(), 12, 0, 0, 0).getTime()
  let anchorDay = anchorDayFrom(opts.anchor, todayDay)
  if (!anchorDay && opts.prev) {
    const pv = String(opts.prev)
    const m = pv.match(/(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/) || pv.match(/(?<!\d)(\d{1,2})月(\d{1,2})[日号]/)
    if (m) {
      if (m.length >= 4 && m[1].length === 4) anchorDay = dayNumOfYmd(`${m[1]}-${p2(Number(m[2]))}-${p2(Number(m[3]))}`)
      else if (m.length >= 3) anchorDay = anchorDayFrom(`${m[1]}月${m[2]}日`, todayDay)
    }
  }
  return { today, todayDay, anchorMs, anchorDay, tzOffsetMin: parseTzOffsetMin(tzSpec, rawNow), tzSpec: String(tzSpec || ''), now: rawNow }
}

/* ------------------------------------------------------------------ *
 * 词/句：事件句挑选（计划 vs 实际）+ 打分（先过滤后打分里的「打分」）
 * ------------------------------------------------------------------ */
const EN_STOP = new Set(('the a an and or but of to in on for with at by from that this these those is are was were be been being did do does has have had what when where which who whom whose why how many much long often times about into as it its his her their them they he she you your i we our my me not no yes any some all every each other another there here then than so if because can could would might will shall should may must order earliest latest past last first second third fourth fifth sixth seventh eighth ninth tenth one two three four five six seven eight nine ten several took take taken taking takes visited visit went go going gone started start decided decide since get got make made tell remind name more most previous next also just really actually time day days week weeks month months year years hour hours minute minutes ago recent recently happened happen date did does doing passed').split(' '))
const EN_SYN = [
  // 注意：不把 gallery 当 museum 的同义词（"gallery wall / gallery wall prints" 是家居词，live/LME 都会误命中）
  { re: /museum|exhibition|exhibit/i, terms: ['museum', 'museums', 'exhibition', 'exhibitions', 'exhibit', 'exhibits'] },
  { re: /trip|travel|vacation|getaway|excursion|journey|hiking|hike|camping|camp/i, terms: ['trip', 'trips', 'travel', 'traveled', 'travelled', 'vacation', 'vacations', 'getaway', 'excursion', 'journey', 'hike', 'hikes', 'hiking', 'hiked', 'camping', 'campsite', 'campsites', 'road trip', 'day hike', 'backpacking', 'trail', 'trails'] },
  { re: /restaurant|meal|dinner|lunch|brunch|food/i, terms: ['restaurant', 'restaurants', 'dinner', 'lunch', 'brunch', 'meal', 'meals', 'ate', 'eaten', 'cuisine'] },
  { re: /movie|film|concert|show|play|event/i, terms: ['movie', 'movies', 'film', 'films', 'concert', 'concerts', 'show', 'shows', 'performance', 'event', 'events'] },
  { re: /book|novel|reading/i, terms: ['book', 'books', 'novel', 'novels', 'reading', 'finished'] },
  { re: /purchase|buy|bought|order|item|device|product/i, terms: ['bought', 'buy', 'purchase', 'purchased', 'ordered', 'item', 'items', 'device', 'devices', 'product', 'products'] },
  { re: /meeting|appointment|call|visit/i, terms: ['meeting', 'meetings', 'call', 'calls', 'appointment', 'appointments', 'visit', 'visited'] },
  { re: /project|video|launch|release/i, terms: ['project', 'projects', 'video', 'videos', 'launched', 'release', 'released'] },
]
const CN_SYN = [
  { re: /博物馆|展馆|展览|美术馆|看展/, terms: ['博物馆', '展馆', '展览', '美术馆', '看展', '参观'] },
  { re: /旅行|旅游|旅程|行程|徒步|露营|自驾|出游/, terms: ['旅行', '旅游', '旅程', '行程', '徒步', '露营', '自驾', '出游', '爬山', '去了'] },
  { re: /餐厅|吃饭|晚饭|午饭|聚餐|饭局/, terms: ['餐厅', '吃饭', '晚饭', '午饭', '聚餐', '饭局', '吃了'] },
  { re: /电影|演出|演唱会|话剧|活动/, terms: ['电影', '演出', '演唱会', '话剧', '活动', '看了'] },
  { re: /书|读书|看书/, terms: ['书', '读书', '看书', '读完'] },
  { re: /买|购买|下单|设备|东西/, terms: ['买', '购买', '下单', '设备', '买了'] },
  { re: /会议|约|见面|拜访/, terms: ['会议', '见面', '拜访', '约了', '见了'] },
  { re: /项目|视频|上线|发布/, terms: ['项目', '视频', '上线', '发布'] },
]
const CN_TEMPORAL_WORDS = '什么时候|啥时候|何时|多会儿|哪会儿|哪天|哪一天|几号|哪年|哪个月|几时|星期几|周几|多久|多长时间|隔了多久|多少天|多少周|多少个月|多少年|几天前|几周前|几个月前|几年前|多久以前|多久之前|最早|最晚|顺序|先后|谁先|哪个先|从早到晚|从晚到早|那天|当天|这一天|那一天|那晚|当晚|那天晚上|最近|最新|上一件|一件|上周|上星期|上个星期|上个月|上月|去年|今年|明年|下周|下星期|下个月|明天|昨日|昨天|前天|今天|今日|今晚|昨夜|昨晚|前晚|那几天|这几天|截至|截止|什么|啥|怎么|怎样|如何|为什么|发生|做了|干了|事情|一下|他|她|我|你|的|了|吗|呢|吧|啊|呀|嘛|哦|是|在|和|与|有|没|都|就|也|还|又|去|来|做|干|说|看|想|问|帮|给|把|被|让|这|那|个|天|日|月|年|号|点|分|晚上|凌晨|深夜|早上|上午|下午|中午|时候|当时|那时候|以前|之前|之后|以后|计划|打算|准备|安排|行程|实际|真的|最后|结果|已经|全部|所有|一共|总共|哪些|哪个|哪里|哪儿|事'
const CN_TEMPORAL_RE = new RegExp('(?:' + CN_TEMPORAL_WORDS + ')', 'g')

function stemEn(w) {
  let t = String(w || '').toLowerCase().replace(/['’]s$/, '')
  if (t.length > 3 && /ies$/.test(t)) t = t.slice(0, -3) + 'y'
  else if (t.length > 4 && /(?:sses|xes|zes|ches|shes)$/.test(t)) t = t.slice(0, -2)
  else if (t.length > 3 && /s$/.test(t) && !/ss$/.test(t)) t = t.slice(0, -1)
  return t
}
export function eventQueryTerms(q) {
  const s = String(q || '')
  const en = []
  for (const w of s.toLowerCase().match(/[a-z][a-z'-]{2,}/g) || []) {
    const t = stemEn(w)
    if (EN_STOP.has(t) || EN_STOP.has(w) || t.length < 3) continue
    en.push(t)
  }
  const cjkClean = s.replace(CN_TEMPORAL_RE, ' ').replace(/[^\u4e00-\u9fff]+/g, ' ').trim()
  const cjk = []
  for (const run of cjkClean.split(/\s+/).filter(Boolean)) {
    if (run.length === 1) continue
    if (run.length <= 4) cjk.push(run)
    for (let i = 0; i + 1 < run.length; i++) cjk.push(run.slice(i, i + 2))
  }
  return [...new Set([...en, ...cjk])]
}
export function eventNounTerms(q) {
  const s = String(q || '')
  const out = new Set()
  // 目标名词：数字/量词后面的名词短语（the six museums / the three trips）优先，其次问句内容词
  const m = s.match(/\b(?:two|three|four|five|six|seven|eight|nine|ten|several|all|\d+)\s+([a-z][a-z'-]*(?:\s+[a-z][a-z'-]*){0,2})/i)
  const base = eventQueryTerms(s)
  const seeds = new Set(base)
  if (m) for (const w of m[1].toLowerCase().split(/\s+/)) { const t = stemEn(w); if (!EN_STOP.has(t) && t.length >= 3) seeds.add(t) }
  for (const t of seeds) {
    for (const d of EN_SYN) if (d.re.test(t)) for (const x of d.terms) out.add(x)
    for (const d of CN_SYN) if (d.re.test(t)) for (const x of d.terms) out.add(x)
  }
  return [...out]
}

// 注意：hiking/camping 是活动名词（"planning a hiking trip" 也是它），不能当"已发生"线索；用 hiked/camped/got back 等
const PAST_EVENT_RE = /\b(?:visited|went to|went on|took|attended|saw|hiked|camped|road trip|day hike|got back|came back|started|participated|guided tour|behind-the-scenes|stayed|spent|bought|purchased|met|dinner|lunch|traveled|travelled|finished|completed|returned|arrived|left|moved|signed|launched|released|booked|ordered|enjoyed|celebrated|hosted|joined)\b/i
const TIME_STRONG_RE = /\b(?:today|yesterday|last night|just got back|just came back|this morning|this afternoon|this evening|on \d{1,2}\/\d{1,2}|on (?:january|february|march|april|may|june|july|august|september|october|november|december)\s+\d{1,2}(?:st|nd|rd|th)?)\b/i
const TIME_WEAK_RE = /\b(?:last week|last weekend|last month|recently|a few days ago|two days ago|weeks ago|months ago)\b/i
const BG_SENT_RE = /^(?:i've|i have|i had|i'd|we've|we have|we had|i've also|i've been|i have also)\b/i
const PLAN_CUE_EN = /\b(?:planning|plan to|planning to|trying to plan|considering|thinking of|upcoming|going to|will|i'll|we'll|you'll|would like|recommend|suggest|should i|can you recommend|looking for recommendations|might|hope to|want to|need to|can't wait|can’t wait)\b/i
const CN_PAST_EVENT_RE = /(?:去了|去过|参加了|参观了|看了|吃了|买了|签了|开了|见了|聊了|做了|拍了|开始了|结束了|回来了|刚回来|到了|搬了|发布了|上线了|签约|刷了|收到|打了)/
const CN_PLAN_CUE_RE = /(?:计划|打算|准备|安排|要去|下周|下个月|明年|明天|后天|即将|约好|约定|待办|要做)/

function splitSentencesLoose(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim()
  if (!t) return []
  const parts = t.split(/(?<=[.!?。！？；;])\s+|(?<=[。！？；])(?=[^\s])|(?=\bBy the way\b)/i)
  const out = []
  for (const p of parts) { const s = p.trim(); if (s.length >= 8) out.push(s) }
  return out.length ? out : [t]
}
function trimSnippet(s, max = 170) {
  const t = String(s || '').replace(/\s+/g, ' ').trim()
  if (t.length <= max) return t
  return t.slice(0, max - 1).replace(/[\s,，、；;:.。]+$/, '') + '…'
}
function scoreSentence(sent, terms, nounTerms) {
  const low = sent.toLowerCase()
  let termHits = 0
  for (const t of terms) { if (low.includes(t)) termHits += 1 }
  let nounHits = 0
  for (const t of nounTerms) { if (lowerIncludes(low, t)) nounHits += 1 }
  const cjk = /[\u4e00-\u9fff]/.test(sent)
  const past = cjk ? CN_PAST_EVENT_RE.test(sent) : PAST_EVENT_RE.test(sent)
  const timeStrong = cjk ? /(?:今天|昨天|前天|昨晚|当天|当晚|刚刚|刚回来|凌晨|晚上|那天)/.test(sent) : TIME_STRONG_RE.test(sent)
  const timeWeak = cjk ? /(?:上周|上个月|去年|当时|最近)/.test(sent) : TIME_WEAK_RE.test(sent)
  const timePast = timeStrong || timeWeak
  const plan = cjk ? CN_PLAN_CUE_RE.test(sent) : PLAN_CUE_EN.test(sent)
  const question = /[?？]\s*$/.test(sent) || (cjk ? /^(?:你|他|她)?(?:能不能|可以|要不要|是不是|怎么|什么|哪|为什么|多少|有没有)/.test(sent) : /^(?:can|could|do|does|did|what|when|where|which|who|how|why|would|should|is|are|was|were|have|has)\b/i.test(sent))
  const just = /\bjust (?:got back|came back|finished|returned)\b|刚回来|刚刚/.test(sent)
  let sc = termHits * 1.6 + nounHits * 0.7 - (question ? 1.2 : 0)
  if (past) sc += 3
  if (timeStrong) sc += 3.2
  else if (timeWeak) sc += 1.8
  if (just) sc += 1.8
  if (plan) sc += past ? -0.5 : -3
  if (sent.length > 260) sc -= 0.4
  return { sc, termHits, nounHits, hits: termHits + nounHits, past, timePast, timeStrong, timeWeak, plan, question }
}
function lowerIncludes(low, t) {
  if (!t) return false
  if (/[\u4e00-\u9fff]/.test(t)) return low.includes(t)
  // 英文短词按词边界匹配，避免 trip 命中 strip / museum 命中 museums 已由词表覆盖
  return new RegExp('\\b' + String(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i').test(low)
}

/** 从文本里挑「事件句」：带词命中/相邻命中 + 已发生线索优先；纯计划句在 actual 模式剔除；带计划标记。
 *  opts.requireEventCue：排序题 actual 模式下，英文句必须有已发生时间线索（today/just/on Feb 17…），纯背景/习惯句不算事件。 */
export function selectEventSpan(text, terms = [], nounTerms = [], planMode = 'actual', opts = {}) {
  const sents = splitSentencesLoose(text)
  if (!sents.length) return { snippet: '', hits: 0, eventCue: false, planCue: false, planOnly: false }
  const scored = sents.map((s, i) => ({ i, s, ...scoreSentence(s, terms, nounTerms) }))
  const hasAny = terms.length > 0 || nounTerms.length > 0
  let best = null
  for (const x of scored) {
    // requireEventCue（排序题）：问句不算「已发生事件」的命中邻句（"Have you seen…?" 之类）
    const prevHit = scored[x.i - 1] && scored[x.i - 1].hits > 0 && !(opts.requireEventCue && scored[x.i - 1].question)
    const nextHit = scored[x.i + 1] && scored[x.i + 1].hits > 0 && !(opts.requireEventCue && scored[x.i + 1].question)
    const adjHit = prevHit || nextHit
    if (hasAny && !(x.hits > 0 || (adjHit && (x.past || x.timePast)))) continue
    if (planMode === 'actual' && x.plan && !x.past && !x.timePast) continue
    if (planMode === 'plan' && !x.plan && !x.past) continue
    const isEn = !/[\u4e00-\u9fff]/.test(x.s)
    if (opts.requireEventCue && isEn && !(x.timePast || (x.past && !BG_SENT_RE.test(x.s)))) continue
    if (opts.requireEventCue && isEn && x.question && !x.timePast) continue
    const adjBonus = x.hits === 0 && adjHit ? 1.8 : 0
    const sc2 = x.sc + adjBonus
    if (!best || sc2 > best._sc2 || (sc2 === best._sc2 && x.hits > best.hits)) best = { ...x, _sc2: sc2 }
  }
  if (!best) {
    // 没有合格事件句：整段只有计划词 → 标 planOnly（actual 模式会剔掉）；否则当普通文本
    const anyPlan = scored.some((x) => x.plan)
    return { snippet: trimSnippet(sents[0], 170), hits: 0, eventCue: false, planCue: anyPlan, planOnly: anyPlan }
  }
  let snippet = best.s
  if (best.hits === 0) {
    // 往前/后找最近的命中句（最多 3 句），补上主语/对象，避免"there / their"指代落空
    let pre = null, post = null
    for (let k = 1; k <= 3; k++) {
      const okPre = scored[best.i - k] && scored[best.i - k].hits > 0 && !(opts.requireEventCue && scored[best.i - k].question)
      const okPost = scored[best.i + k] && scored[best.i + k].hits > 0 && !(opts.requireEventCue && scored[best.i + k].question)
      if (!pre && okPre) pre = scored[best.i - k]
      if (!post && okPost) post = scored[best.i + k]
    }
    // 前置句只留短前缀（~60 字），把篇幅留给事件句（today / on Feb 17 等关键线索）
    if (pre) snippet = trimSnippet(pre.s, 62) + ' ' + snippet
    else if (post) snippet = snippet + ' ' + trimSnippet(post.s, 80)
  }
  const eventCue = !!(best.past || best.timePast)
  const planCue = !!best.plan
  return { snippet: trimSnippet(snippet, 170), hits: best.hits, eventCue, planCue, planOnly: !!(planCue && !eventCue), eventDayHint: 0 }
}

/* ------------------------------------------------------------------ *
 * 建索引（每海一个；SoA 紧凑；按事件日排序；50k 建 ≤50ms）
 * ------------------------------------------------------------------ */
export function buildEventIndex(points, opts = {}) {
  const t0 = Date.now()
  const pts = Array.isArray(points) ? points : []
  const n = pts.length
  const ids = new Int32Array(n)
  const eLo = new Int32Array(n)
  const eHi = new Int32Array(n)
  const vFrom = new Int32Array(n)
  const vUntil = new Int32Array(n)
  const born = new Int32Array(n)
  const prec = new Uint8Array(n)
  const src = new Uint8Array(n)
  const conf = new Uint8Array(n)
  const flags = new Uint8Array(n)
  // 缺日期卡现场正则补提只对小/中库默认开（live 1.2k 够快）；50k 快路径只读已落库 eventDate/hint（backfill 已补）
  const extractMissing = opts.extractMissing != null ? !!opts.extractMissing : n <= (Number(opts.extractMax) || 12000)
  const missingList = []
  const cov = { alive: 0, strictAlive: 0, dayActual: 0, dayPlan: 0, week: 0, month: 0, year: 0, missing: 0, missingStrict: 0, suspicious: 0, planAlive: 0, validUntilAlive: 0 }
  for (let i = 0; i < n; i++) {
    const p = pts[i] || {}
    ids[i] = Number(p.id) || (i + 1)
    const b = dayOfLocalMs(p.born || p.recordedAt || 0)
    born[i] = b
    const vf = dayOfLocalMs(p.validFrom || 0) || b
    const vu = dayOfLocalMs(p.validUntil || 0)
    vFrom[i] = vf
    vUntil[i] = vu
    let f = 0
    const alive = !p.dead
    if (alive) f |= F_ALIVE
    if (p.archived) f |= F_ARCHIVED
    if (vu) f |= F_VALIDUNTIL
    // 快路径：eventDate 字段（无 hint）直接读，不走 eventMetaOfCard/正则（50k 基准的主路径）
    const fd = typeof p.eventDate === 'string' && p.eventDate.length === 10 ? p.eventDate : ''
    const hasHint = !!(p.eventDateHint && typeof p.eventDateHint === 'object')
    let meta = null
    let dl = 0, dh = 0
    if (fd && !hasHint) {
      dl = dayNumOfYmd(fd)
      if (dl > 0) { dh = dl; meta = { eventMissing: false, prec: 'day', src: 'field', confidence: 1, plan: false, suspicious: false, date: fd } }
    }
    if (!meta) meta = eventMetaOfCard(p, { now: opts.now, extract: extractMissing, tzOffsetMin: opts.tzOffsetMin })
    if (meta.eventMissing || !(dl = dayNumOfYmd(meta.date))) {
      f |= F_MISSING
      if (meta.suspicious) f |= F_SUSPICIOUS
      prec[i] = 0; src[i] = 0; conf[i] = 0
      missingList.push(i)
      if (alive) {
        cov.missing++
        if (!p.archived) cov.missingStrict++
        if (meta.suspicious) cov.suspicious++
      }
    } else {
      dh = meta.end ? dayNumOfYmd(meta.end) : dl
      eLo[i] = dl
      eHi[i] = dh || dl
      prec[i] = PREC[meta.prec] || 1
      src[i] = SRC[meta.src] || 2
      conf[i] = Math.max(0, Math.min(100, Math.round(Number(meta.confidence != null ? meta.confidence : 0.8) * 100)))
      if (meta.plan) f |= F_PLAN
      if (prec[i] > 1) f |= F_RANGE
      if (alive) {
        if (meta.plan) cov.planAlive++
        if (prec[i] === 1) { if (meta.plan) cov.dayPlan++; else cov.dayActual++ }
        else if (prec[i] === 2) cov.week++
        else if (prec[i] === 3) cov.month++
        else if (prec[i] === 4) cov.year++
        if (vUntil[i]) cov.validUntilAlive++
      }
    }
    if (alive) cov.alive++
    if (alive && !p.archived) cov.strictAlive++
    flags[i] = f
  }
  // 按事件日排序（事件日 → 稳定按原序）；缺日期不进 order。用 Float64 复合键原生排序（比 comparator 快 2–3 倍）
  let count = 0, minDay = 0x7fffffff
  for (let i = 0; i < n; i++) if (eLo[i] > 0) { count++; if (eLo[i] < minDay) minDay = eLo[i] }
  const order = new Int32Array(count)
  if (count) {
    const stride = n + 1
    const keys = new Float64Array(count)
    let k = 0
    for (let i = 0; i < n; i++) if (eLo[i] > 0) keys[k++] = (eLo[i] - minDay) * stride + i
    keys.sort()
    for (let j = 0; j < count; j++) order[j] = keys[j] % stride
  }
  const missing = Int32Array.from(missingList)
  const dayAny = cov.dayActual + cov.dayPlan
  const dated = dayAny + cov.week + cov.month + cov.year
  const coverage = {
    ...cov,
    dated,
    dayAny,
    rangePrec: cov.week + cov.month + cov.year,
    coverageAll: cov.alive ? +(dayAny / cov.alive * 100).toFixed(1) : 0,
    coverageActual: cov.alive ? +(cov.dayActual / cov.alive * 100).toFixed(1) : 0,
    coverageDatedDayPrecision: dated ? +(dayAny / dated * 100).toFixed(1) : 0,
    eventMissing: cov.missing,
    eventMissingIds: missing.length,
  }
  const bytes = ids.byteLength + eLo.byteLength + eHi.byteLength + vFrom.byteLength + vUntil.byteLength + born.byteLength + prec.byteLength + src.byteLength + conf.byteLength + flags.byteLength + order.byteLength + missing.byteLength
  return {
    __eventIndex: 1, n, alive: cov.alive, strictAlive: cov.strictAlive,
    ids, eLo, eHi, vFrom, vUntil, born, prec, src, conf, flags, order, missing,
    coverage, bytes,
    extractMissing, builtAt: Date.now(), buildMs: Date.now() - t0,
    _points: pts,
  }
}

const SEA_CACHE = new Map()
const ARRAY_CACHE = new WeakMap()

/** 懒建 + 缓存：按 (sea,version) 或 points 数组引用 + 签名失效；多海最多留 6 个。 */
export function getEventIndex(points, opts = {}) {
  const arr = Array.isArray(points) ? points : []
  const sea = opts.sea ? String(opts.sea) : ''
  const version = opts.version != null ? String(opts.version) : ''
  const sig = `${arr.length}:${(arr[0] && arr[0].id) || 0}:${(arr[arr.length - 1] && arr[arr.length - 1].id) || 0}`
  if (sea && version) {
    const c = SEA_CACHE.get(sea)
    if (c && c.version === version && c.sig === sig && c.index && c.index.n === arr.length) return c.index
    const index = buildEventIndex(arr, opts)
    SEA_CACHE.set(sea, { version, sig, index })
    if (SEA_CACHE.size > 6) { const k = SEA_CACHE.keys().next().value; if (k !== sea) SEA_CACHE.delete(k) }
    return index
  }
  const c = ARRAY_CACHE.get(arr)
  if (c && c.sig === sig && c.index && c.index.n === arr.length) return c.index
  const index = buildEventIndex(arr, opts)
  ARRAY_CACHE.set(arr, { sig, index })
  return index
}
export function clearEventIndexCache() { SEA_CACHE.clear() }
export function eventIndexStats() {
  const out = []
  for (const [k, v] of SEA_CACHE) out.push({ sea: k, version: v.version, n: v.index.n, bytes: v.index.bytes, buildMs: v.index.buildMs })
  return out
}

/* ------------------------------------------------------------------ *
 * 问句解析：今天/时区、[lo,hi]、as-of、顺序、算差、计划/实际
 * ------------------------------------------------------------------ */
const ORDER_OF_N_RE = /order of|from earliest to latest|from latest to earliest|顺序|先后|排序|排个序|从早到晚|从晚到早|最早.*(?:最晚|最后)|列出|清单|时间线|timeline/i
const WHICH_FIRST_RE = /\bwhich\b.{0,40}\bfirst\b|谁先|哪个先|哪一个先|哪个更早|哪个更晚/i
const RECENT_ONE_RE = /最近一件|最新一件|上一件|最近的事|最新的事|最近一次|最后一次|上一件事|上一次|上一次是|最后一次是/
const THAT_DAY_RE = /那天|当天|那一天|这一天|那晚|当晚|那天晚上|发生(?:了)?(?:什么|啥)|做了(?:什么|啥)|干了(?:什么|啥)|干了嘛|做了嘛/
const DIFF_RE = /多久|多长时间|隔了多久|多少天|多少周|多少个月|多少年|几天|几周|几个月|几年|相隔|间隔|差多少|多久以前|多久之前|how many (?:days?|weeks?|months?|years?|hours?)|how long ago|how long (?:had|have|has|was|were|did|does|do)/i
const DIFF_SINCE_WHEN_RE = /\bsince\b.*\b(?:when|i|the time)\b/i
const PLAN_RE = /计划|打算|准备|安排|行程|约好|约定|计划中|即将|要去|待办|未来|下一步|下周|下个月|明年|明天|后天|\bplan(?:s|ned|ning)?\b|\bschedule(?:d|s)?\b|\bupcoming\b/i
const ACTUAL_RE = /实际|真的|最后|结果|已经|发生了|发生了什么|做了|干了|去过|去了|当时|那天|当天|\bactually\b|\breally\b|\bdid\b/i
const STRICT_ASOF_RE = /当时|截至|截止|那时候|那会儿|as of|at that time|by then/i
const RECENT_Q_RE = /最近|近期|recently|latest/i

/** 问句 → 事件查询（窗口/as-of/顺序/算差/计划-实际/词项）。纯函数；today/tz/anchor 可显式覆盖。 */
export function parseEventQuery(question, opts = {}) {
  const q = String(question == null ? '' : question).trim()
  const ctx = resolveDayContext(opts)
  const probes = Array.isArray(opts.probes) ? opts.probes.map((x) => String(x || '')) : []
  const orderOfN = ORDER_OF_N_RE.test(q)
  const whichFirst = !orderOfN && WHICH_FIRST_RE.test(q)
  const recentOne = RECENT_ONE_RE.test(q)
  const thatDay = THAT_DAY_RE.test(q)
  const diffQ = DIFF_RE.test(q)
  const diffSinceWhen = diffQ && DIFF_SINCE_WHEN_RE.test(q)
  const orderDesc = /from latest to earliest|从晚到早|最新.*最早/.test(q)
  const planHit = PLAN_RE.test(q)
  const actualHit = ACTUAL_RE.test(q)
  let planMode = 'actual'
  if (planHit && actualHit) planMode = 'both'
  else if (planHit) planMode = 'plan'
  // 显式 as-of / 当时 → 严格有效性；纯事件日窗口（那天/日期）只按事件日
  let validityStrict = STRICT_ASOF_RE.test(q)

  let loDay = 0, hiDay = 0, asOfDay = 0, scopeKind = 'none', label = ''
  let sc = null
  try { sc = parseTemporal(q, { now: ctx.anchorMs }) } catch { sc = null }
  if (sc && sc.active) {
    if (sc.kind === 'asof') {
      const d = dayOfLocalMs(sc.asOf != null ? sc.asOf : sc.from)
      loDay = d; hiDay = d; asOfDay = d; scopeKind = 'asof'; label = sc.label || ymdOfDayNum(d)
      // 「截至 2026-10-10 / 当时他怎么看」是"到那天为止有效"（up-to），不是"只查 10-10 当天发生的事"
      if (/截至|截止|as of|at that time|当时|那时候|那会儿/i.test(q) && !thatDay && !/发生了什么|做了什么|干了什么/.test(q)) {
        loDay = 0; hiDay = d; asOfDay = d; label = '截至 ' + ymdOfDayNum(d)
      }
    } else if (sc.kind === 'range') {
      loDay = dayOfLocalMs(sc.from); hiDay = dayOfLocalMs(sc.to)
      if (!(loDay > 0)) loDay = Math.min(hiDay, ctx.todayDay)
      asOfDay = Math.min(hiDay, ctx.todayDay); scopeKind = 'range'; label = sc.label || `${ymdOfDayNum(loDay)}~${ymdOfDayNum(hiDay)}`
    } else if (sc.kind === 'before') {
      hiDay = dayOfLocalMs(sc.asOf != null ? sc.asOf : (sc.to || 0) - DAY); if (hiDay > 0) hiDay = hiDay - 1
      asOfDay = hiDay || ctx.todayDay; scopeKind = 'before'; label = sc.label || `之前`
    } else if (sc.kind === 'after') {
      loDay = dayOfLocalMs(sc.from); asOfDay = ctx.todayDay; scopeKind = 'after'; label = sc.label || '之后'
    } else if (sc.kind === 'since') {
      loDay = dayOfLocalMs(sc.from); hiDay = ctx.todayDay; asOfDay = ctx.todayDay; scopeKind = 'since'; label = sc.label || '至今'
    } else if (sc.kind === 'now') {
      loDay = hiDay = ctx.todayDay; asOfDay = ctx.todayDay; scopeKind = 'now'; label = '现在'
    } else if (sc.kind === 'past') {
      asOfDay = sc.asOf != null ? dayOfLocalMs(sc.asOf) : ctx.todayDay; scopeKind = 'past'; label = sc.label || '当时'
      if (!loDay && !hiDay && ctx.anchorDay) {
        if (!thatDay && !/发生了什么|做了什么|干了什么/.test(q)) {
          // 「当时他怎么看」带上下文 → 到那天为止有效（up-to）
          loDay = 0; hiDay = ctx.anchorDay; asOfDay = ctx.anchorDay; validityStrict = true; scopeKind = 'asof'; label = '截至 ' + ymdOfDayNum(ctx.anchorDay)
        } else { loDay = hiDay = ctx.anchorDay; asOfDay = ctx.anchorDay; scopeKind = 'asof'; label = ymdOfDayNum(ctx.anchorDay) }
      }
    }
  }
  // 英文 past/last N units（parseTemporal 中文向；LME 常见 "in the past three months"）
  const enNum = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, a: 1, 'a few': 3, several: 3 }
  const enPast = q.match(/\b(?:in the )?(?:past|last)\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten|a few|several)\s+(day|week|month|year)s?\b/i)
  const enLast = !enPast && q.match(/\blast\s+(day|week|month|year)\b/i)
  if (enPast) {
    const cnt = enNum[String(enPast[1]).toLowerCase()] || Number(enPast[1]) || 3
    const unit = enPast[2].toLowerCase()
    const days = unit === 'day' ? cnt : unit === 'week' ? cnt * 7 : unit === 'month' ? cnt * 30 : cnt * 365
    loDay = ctx.todayDay - days; hiDay = ctx.todayDay; asOfDay = ctx.todayDay; scopeKind = 'range'; label = `past ${cnt} ${unit}${cnt > 1 ? 's' : ''}`
  } else if (enLast) {
    const unit = enLast[1].toLowerCase(); const days = unit === 'day' ? 1 : unit === 'week' ? 7 : unit === 'month' ? 30 : 365
    loDay = ctx.todayDay - days; hiDay = ctx.todayDay; asOfDay = ctx.todayDay; scopeKind = 'range'; label = `last ${unit}`
  }
  // 中文裸月份「10月发生了什么」（parseTemporal 只认 M月D日/上个月）：补成整月窗；晚于当前月+1 → 去年
  if (scopeKind === 'none' && !enPast && !enLast) {
    const mb = q.match(/(?<!\d)(\d{1,2})\s*月(?!\s*\d{1,2}\s*[日号])/)
    if (mb) {
      const mo = Number(mb[1])
      if (mo >= 1 && mo <= 12) {
        const baseY = Number(String(ctx.today).slice(0, 4))
        const curM = Number(String(ctx.today).slice(5, 7))
        const y = mo > curM + 1 ? baseY - 1 : baseY
        const ld = new Date(Date.UTC(y, mo, 0)).getUTCDate()
        const lo = dayNumOfYmd(`${y}-${p2(mo)}-01`), hi = dayNumOfYmd(`${y}-${p2(mo)}-${p2(ld)}`)
        if (lo && hi) { loDay = lo; hiDay = hi; asOfDay = Math.min(hi, ctx.todayDay); scopeKind = 'range'; label = `${y}年${mo}月` }
      }
    }
  }
  // 「当时」没上下文但给了 anchor/prev 日期 → 当天
  if (!loDay && !hiDay && ctx.anchorDay && (thatDay || validityStrict || /那天|当时/.test(q))) {
    if (/当时|截至|截止|那时候|那会儿/.test(q) && !thatDay && !/发生了什么|做了什么|干了什么/.test(q)) {
      // 「当时他怎么看」= 到那天为止有效的值（up-to），不是只查当天发生的事
      loDay = 0; hiDay = ctx.anchorDay; asOfDay = ctx.anchorDay; validityStrict = true; scopeKind = 'asof'; label = '截至 ' + ymdOfDayNum(ctx.anchorDay)
    } else {
      loDay = hiDay = ctx.anchorDay; asOfDay = ctx.anchorDay; scopeKind = 'asof'; label = ymdOfDayNum(ctx.anchorDay)
    }
  }
  // 「那天」没给日期/上下文：不猜具体哪天；按最近事件列（标注「没给具体日期」），别拿记录日凑
  let thatDayFallback = false
  if (thatDay && !loDay && !hiDay && !ctx.anchorDay && scopeKind === 'none' && !recentOne) {
    thatDayFallback = true
    label = '那天（没给具体日期，按最近事件列，不猜那天）'
    asOfDay = ctx.todayDay
  }
  // 「最近一件事」：不硬套 parseTemporal 的"最近 7 天"；按事件日从近到远取最近几条
  if (recentOne) {
    loDay = 0; hiDay = 0; scopeKind = 'recent'; label = '最近（按事件日从近到远）'; asOfDay = ctx.todayDay
  }
  // 「X月X日有什么安排」问的是过去那天 → 按已发生列（不是计划）；今天/未来/明确"计划/打算"才走计划档
  if (planMode === 'plan' && !/计划|打算|准备|待办|未来|下一步|即将/.test(q) && /安排|行程|日程/.test(q) && hiDay && hiDay < ctx.todayDay) planMode = 'actual'
  if (scopeKind === 'past' && !loDay && !hiDay) validityStrict = true

  let orderMode = 'none'
  if (orderOfN) orderMode = orderDesc ? 'desc' : 'asc'
  else if (recentOne) orderMode = 'desc'
  else if (thatDayFallback) orderMode = 'desc'
  else if (thatDay && (loDay || hiDay)) orderMode = 'asc'
  else if (RECENT_Q_RE.test(q) && scopeKind === 'range') orderMode = 'desc'
  // 时间线/候选块：order-of-N、当天、最近一件、since-when 算差；「which first」两两比较不铺全表（防噪声）
  const arrangeQ = /安排|计划|行程|日程/.test(q)
  const timeline = orderOfN || recentOne || thatDayFallback || (thatDay && (loDay || hiDay || scopeKind !== 'none')) || diffSinceWhen || ((planMode === 'plan' || arrangeQ) && (loDay || hiDay))
  const baseLimit = orderOfN ? 12 : thatDay ? 12 : recentOne ? 3 : thatDayFallback ? 6 : diffSinceWhen ? 6 : 10
  const limit = Math.max(1, Number(opts.limit) || baseLimit)
  const terms = eventQueryTerms(q)
  const probeTerms = []
  for (const p of probes) for (const t of eventQueryTerms(p)) probeTerms.push(t)
  const allTerms = [...new Set([...terms, ...probeTerms])]
  const nounTerms = eventNounTerms(q)
  return {
    query: q, context: ctx,
    active: scopeKind !== 'none' || orderOfN || whichFirst || recentOne || thatDay || diffQ || planMode !== 'actual',
    loDay, hiDay, asOfDay, scopeKind, label,
    orderMode, orderOfN, whichFirst, recentOne, thatDay, thatDayFallback, diffQ, diffSinceWhen, orderDesc,
    planMode, validityStrict, timeline, limit,
    terms: allTerms, questionTerms: terms, probeTerms, nounTerms,
    diffUnit: /weeks?|周/i.test(q) ? 'weeks' : /months?|个月|月/i.test(q) ? 'months' : /years?|年/i.test(q) ? 'years' : 'days',
  }
}

/* ------------------------------------------------------------------ *
 * 查询：先过滤（窗口/as-of/计划-实际/alive），再打分，再按事件日排序
 * ------------------------------------------------------------------ */
function planLabelOf(pq) {
  if (pq.planMode === 'plan') return '只列计划/安排'
  if (pq.planMode === 'both') return '计划+实际（[计划] 已标）'
  return '只列已发生（计划另列）'
}
function windowLabelOf(pq) {
  if (pq.loDay && pq.hiDay && pq.loDay === pq.hiDay) return ymdOfDayNum(pq.loDay)
  if (pq.loDay && pq.hiDay) return `${ymdOfDayNum(pq.loDay)} 至 ${ymdOfDayNum(pq.hiDay)}`
  if (pq.loDay) return `${ymdOfDayNum(pq.loDay)} 起`
  if (pq.hiDay) return `截至 ${ymdOfDayNum(pq.hiDay)}`
  if (pq.scopeKind === 'recent') return '不限窗口（按事件日取最近）'
  if (pq.context.anchorDay) return ymdOfDayNum(pq.context.anchorDay)
  return '不限窗口'
}

export function queryEventIndex(index, question, opts = {}) {
  const pq = question && typeof question === 'object' && question.query != null ? question : parseEventQuery(question, opts)
  const pts = index._points || opts.cards || []
  const limit = Math.max(1, Number(opts.limit) || pq.limit || 10)
  const includeArchived = !!opts.includeArchived
  const includeDead = !!opts.includeDead
  const withWindowIds = opts.withWindowIds !== false
  const todayDay = pq.context.todayDay
  let matched = []
  const windowIds = []
  let totalMatched = 0
  let planSkipped = 0
  const terms = pq.terms || []
  const nounTerms = pq.nounTerms || []
  const useSentence = pq.timeline || pq.orderOfN || pq.thatDay || pq.recentOne
  const windowSpan = pq.loDay && pq.hiDay ? pq.hiDay - pq.loDay + 1 : 0
  for (let i = 0; i < index.n; i++) {
    const f = index.flags[i]
    if (!(f & F_ALIVE) && !includeDead) continue
    if ((f & F_ARCHIVED) && !includeArchived) continue
    const plan = !!(f & F_PLAN)
    if (pq.planMode === 'actual' && plan) { planSkipped++; continue }
    if (pq.planMode === 'plan' && !plan) { planSkipped++; continue }
    const el = index.eLo[i]
    if (!el) continue // eventMissing：不拿记录日顶；计数在 coverage
    const eh = index.eHi[i] || el
    // 窄窗口（当天/一周/最近 7 天）不收月/年精度的模糊事件：月精度只是"2026年11月"这类，不能当某天发生
    if (windowSpan && windowSpan < 28 && index.prec[i] > 1) continue
    if (pq.loDay && eh < pq.loDay) continue
    if (pq.hiDay && el > pq.hiDay) continue
    if (pq.validityStrict && pq.asOfDay) {
      const vf = index.vFrom[i] || index.born[i] || el
      const vu = index.vUntil[i] || 0
      if (vf > pq.asOfDay) continue
      if (vu && vu <= pq.asOfDay) continue
    }
    // 「实际/最近/顺序」默认不把未来事件算进来（除非问计划或 after）
    if (pq.planMode === 'actual' && el > todayDay && pq.scopeKind !== 'after') continue
    if (withWindowIds && windowIds.length < MAX_WINDOW_IDS) windowIds.push(index.ids[i] || i)
    const card = pts[i] || {}
    const matchText = String(card._evMatchText != null ? card._evMatchText : (card.text || card.title || ''))
    const title = String(card.title || '').slice(0, 60)
    const span = selectEventSpan(matchText, terms, nounTerms, pq.planMode, { requireEventCue: pq.orderOfN && pq.planMode === 'actual' })
    // 计划/实际句级：actual 模式剔除纯计划句（LME/真实卡常见"我要去/计划去"）
    if (pq.planMode === 'actual' && span.planOnly) { planSkipped++; continue }
    if (pq.planMode === 'plan' && !span.planCue && !(f & F_PLAN)) { planSkipped++; continue }
    // 有词项时要求命中的事件句（order/当天/最近/算差）；纯窗口/无词项查询放行
    const needHits = terms.length > 0 || nounTerms.length > 0
    if (needHits && span.hits === 0 && !(pq.orderOfN && span.eventCue)) continue
    // 打分：事件句命中 + 标题命中 + 原检索分（若传入）
    let score = span.hits * 1.6
    if (title) {
      const lt = title.toLowerCase()
      for (const t of terms) if (lt.includes(t)) score += 1.2
      for (const t of nounTerms) if (lowerIncludes(lt, t)) score += 0.8
    }
    if (span.eventCue) score += 2
    if (span.planCue) score += 0.5
    const extScore = Number(card._evScore) || 0
    if (extScore) score += extScore
    totalMatched++
    matched.push({ i, id: index.ids[i] || i, el, eh, date: ymdOfDayNum(el), end: eh !== el ? ymdOfDayNum(eh) : '', prec: PREC_NAME[index.prec[i]] || 'day', src: SRC_NAME[index.src[i]] || 'explicit', conf: (index.conf[i] || 0) / 100, plan: !!(f & F_PLAN), alive: !!(f & F_ALIVE), validUntil: index.vUntil[i] ? ymdOfDayNum(index.vUntil[i]) : null, born: index.born[i] ? ymdOfDayNum(index.born[i]) : '', score, title, snippet: span.snippet, eventCue: span.eventCue, planCue: span.planCue })
  }
  // 「最近一件事 / 那天（没给日期）」：按事件日从近到远只取最近 N 条（3 / 6）；别把全海 1000+ 条都算"命中"
  if (pq.recentOne || pq.thatDayFallback) {
    matched.sort((a, b) => (b.el - a.el) || (b.score - a.score) || (a.id - b.id))
    const kept = matched.slice(0, pq.recentOne ? 3 : 6)
    matched = kept
    windowIds.length = 0
    for (const m of kept) if (windowIds.length < MAX_WINDOW_IDS) windowIds.push(m.id)
  }
  // 排序
  const asc = (a, b) => (a.el - b.el) || (b.score - a.score) || (a.id - b.id)
  const desc = (a, b) => (b.el - a.el) || (b.score - a.score) || (a.id - b.id)
  if (pq.orderMode === 'asc') matched.sort(asc)
  else if (pq.orderMode === 'desc' || pq.recentOne) matched.sort(desc)
  else if (pq.timeline) matched.sort((a, b) => (a.el - b.el) || (b.score - a.score) || (a.id - b.id))
  else matched.sort((a, b) => (b.score - a.score) || (b.el - a.el) || (a.id - b.id))
  // 算差：先按相关度挑锚点（高分行，阈值 0.6×最高分），再按事件日算两端；单锚点 → 到今天
  let diff = null
  if (pq.diffQ && matched.length) {
    const byScore = [...matched].sort((a, b) => (b.score - a.score) || (b.el - a.el))
    const maxScore = byScore[0].score || 0
    let anchors = byScore.filter((m) => m.score >= Math.max(1.6, maxScore * 0.6)).slice(0, 6)
    if (!anchors.length) anchors = byScore.slice(0, 2)
    const anchorDays = anchors.map((m) => m.el).sort((a, b) => a - b)
    const agoQ = /多久以前|多久之前|多少天前|几个月前|几年前|\bago\b/i.test(pq.query)
    let from = anchorDays[0], to = anchorDays[anchorDays.length - 1]
    if (anchorDays.length === 1 || (agoQ && !pq.diffSinceWhen)) { from = anchorDays[anchorDays.length - 1]; to = todayDay }
    if (to < from) { const t = from; from = to; to = t }
    const days = to - from
    diff = { from: ymdOfDayNum(from), to: ymdOfDayNum(to), days, weeks: +(days / 7).toFixed(1), months: +(days / 30.44).toFixed(1), years: +(days / 365.25).toFixed(1), unit: pq.diffUnit }
    // since-when 算差题：只留锚点（高分行）当两端，别让"科技/散步"这类泛命中混进时间线
    if (pq.diffSinceWhen) {
      const keep = new Set(anchors.map((m) => m.id))
      matched = matched.filter((m) => keep.has(m.id)).sort(asc)
      windowIds.length = 0
      for (const m of matched) if (windowIds.length < MAX_WINDOW_IDS) windowIds.push(m.id)
    }
  }
  const shown = matched.slice(0, limit)
  totalMatched = matched.length
  // 没窗口的排序/最近/算差/两两比较：windowIds 只收命中行（别把全海 1000+ 条当台账候选）
  if (!pq.loDay && !pq.hiDay && (pq.orderOfN || pq.recentOne || pq.thatDayFallback || pq.diffSinceWhen || pq.whichFirst)) {
    windowIds.length = 0
    for (const m of matched) if (windowIds.length < MAX_WINDOW_IDS) windowIds.push(m.id)
  }
  return {
    query: pq.query, active: pq.active, timeline: pq.timeline && (!!pq.orderOfN || !!pq.recentOne || !!pq.thatDayFallback || !!(pq.thatDay && (pq.loDay || pq.hiDay)) || !!pq.diffSinceWhen || ((pq.planMode === 'plan' || /安排|计划|行程|日程/.test(pq.query)) && !!(pq.loDay || pq.hiDay))),
    lo: pq.loDay ? ymdOfDayNum(pq.loDay) : '', hi: pq.hiDay ? ymdOfDayNum(pq.hiDay) : '', loDay: pq.loDay, hiDay: pq.hiDay,
    asOf: pq.asOfDay && !(pq.scopeKind === 'past' && !(pq.context && pq.context.anchorDay)) ? ymdOfDayNum(pq.asOfDay) : '', scopeKind: pq.scopeKind, label: pq.label,
    orderMode: pq.orderMode, orderOfN: pq.orderOfN, whichFirst: pq.whichFirst, recentOne: pq.recentOne, thatDay: pq.thatDay, thatDayFallback: pq.thatDayFallback, diffQ: pq.diffQ, diffSinceWhen: pq.diffSinceWhen,
    planMode: pq.planMode, validityStrict: pq.validityStrict,
    today: pq.context.today, anchorDay: pq.context.anchorDay || 0,
    matched: shown, totalMatched, planSkipped,
    windowIds: withWindowIds ? windowIds : undefined,
    diff,
    missingCount: index.coverage.missing, missingStrict: index.coverage.missingStrict,
    coverage: index.coverage, indexBytes: index.bytes,
    terms: terms.slice(0, 16), nounTerms: nounTerms.slice(0, 16),
  }
}

/** 时间线/候选块文本（≤12 条 / ≤400 token 估算）；空串=不出块。 */
export function buildEventTimelineText(res, opts = {}) {
  if (!res || !res.timeline) return ''
  const pts = opts.cards || []
  const budget = Number(opts.budgetTokens || 400)
  const maxRows = Math.max(1, Number(opts.maxRows || 12))
  const cjk = /[\u4e00-\u9fff]/
  const estTokens = (s) => { let c = 0, a = 0; for (const ch of String(s || '')) { if (cjk.test(ch)) c++; else a++ } return c + a / 4 }
  const lines = []
  const head = res.lo && res.hi && res.lo === res.hi ? res.lo : (res.lo && res.hi ? `${res.lo} 至 ${res.hi}` : (res.label || '不限窗口'))
  const sortTxt = res.orderMode === 'desc' || res.recentOne ? '事件日从近到远' : '事件日从早到晚'
  lines.push('【事件时间线·按事件日】')
  lines.push(`范围：${head}；排序：${sortTxt}；${planLabelOf(res)}；命中 ${res.totalMatched} 条${res.totalMatched > maxRows ? '，列 ' + Math.min(res.totalMatched, maxRows) + ' 条' : ''}`)
  const guide = res.orderOfN
    ? '排序题：按事件实际日期从早到晚（上面已按事件日升序）；计划/推荐不算已发生；同一事件不重复计。'
    : res.diffSinceWhen
      ? '算差题：两端按事件日（不是记录日/句子顺序）；先定最早和最晚两个锚点，再算差。'
      : res.recentOne
        ? '最近题：按事件日从近到远；没事件日的卡（eventMissing）没算进来，不拿记录日顶。'
        : res.thatDayFallback
          ? '那天题：没给具体日期，不猜哪天；按事件日从近到远列最近几条（要精确请说日期或带上一句的日期）。'
          : res.planMode === 'plan'
            ? '计划题：只列计划/安排（[计划] 标）；计划日按事件日；已发生的另列。'
            : '当天题：先列这一天的记录（按事件日）；同一天多条按相关度；没有的别拿记录日凑。'
  lines.push(guide)
  let est = estTokens(lines.join('\n'))
  let rows = 0
  for (const m of res.matched) {
    if (rows >= maxRows) break
    const rec = (m.born && m.born !== m.date ? `（记于 ${m.born}）` : '') + (m.prec && m.prec !== 'day' ? `（${m.prec}精度）` : '')
    const planTag = m.plan ? '[计划] ' : ''
    const title = m.title ? m.title + '：' : ''
    const row = `- [${m.date}] ${planTag}${title}${m.snippet}${rec}`
    const e = estTokens(row) + 1
    if (rows >= 3 && est + e > budget) break
    lines.push(row)
    est += e
    rows++
  }
  if (res.diff) {
    const d = res.diff
    const diffLine = `- 算差：${d.from} → ${d.to} = ${d.days} 天（${d.weeks} 周 / 约 ${d.months} 个月）`
    if (est + estTokens(diffLine) + 1 <= budget + 40) lines.push(diffLine)
  }
  lines.push(`说明：方括号是事件日（不是记录日/写入日）；缺事件日 ${res.missingCount || 0} 条（eventMissing），没拿记录日顶。`)
  return lines.join('\n')
}

/** 计划/实际时间线统一入口：res = queryEventIndex(...) → 文本；非 timeline 返回 ''。 */
export function eventTimelineForCards(cards, query, opts = {}) {
  const index = opts.index || getEventIndex(cards, { sea: opts.sea, version: opts.version, extractMissing: opts.extractMissing, now: opts.now })
  const res = queryEventIndex(index, query, { cards, probes: opts.probes, today: opts.today, tz: opts.tz, anchor: opts.anchor, prev: opts.prev, now: opts.now, withWindowIds: opts.withWindowIds, limit: opts.limit })
  return { index, res, text: buildEventTimelineText(res, { cards, maxRows: opts.maxRows, budgetTokens: opts.budgetTokens }) }
}

/**
 * 检索侧接入：日期/顺序问句时把窗口内事件卡提到前面（窗口外留后，不丢卡；只过滤/标注、不做无据提升）。
 * 接受 scored=[{p,score,...}]；返回 {scored, audit}。C2_EVENT_INDEX=shadow 时只审计不改序。
 */
export function eventAwareOrder({ scored, points, query, today, tz, probes, mode, prev, anchor } = {}) {
  const arr = Array.isArray(scored) ? scored : []
  if (!arr.length || !Array.isArray(points) || !points.length) return { scored: arr, audit: { applied: false, reason: 'empty' } }
  let pq
  try { pq = parseEventQuery(query, { today, tz, probes, prev, anchor }) } catch { return { scored: arr, audit: { applied: false, reason: 'parse-error' } } }
  if (!pq.active || pq.whichFirst) return { scored: arr, audit: { applied: false, reason: 'not-event-q' } }
  // H555：状态/as-of 题（「当时/之前/上周…住哪/手机号是什么」）归 E2 时间层（temporal.js），eventIndex 不抢排序；
  // 只对事件问句（当天/最近/顺序/算差/计划）重排，避免默认 on 改掉 C2_TEMPORAL 的 as-of/对照语义。
  if (!(pq.timeline || pq.diffQ || pq.orderOfN || pq.recentOne)) return { scored: arr, audit: { applied: false, reason: 'not-event-q' } }
  const index = getEventIndex(points, {})
  const res = queryEventIndex(index, pq, { cards: points, probes, withWindowIds: true })
  const orderedIds = []
  for (const m of res.matched) orderedIds.push(m.id)
  for (const id of res.windowIds || []) if (!orderedIds.includes(id)) orderedIds.push(id)
  const audit = {
    applied: false, window: [res.lo, res.hi], scopeKind: res.scopeKind, orderMode: res.orderMode, timeline: !!res.timeline,
    matched: res.matched.length, windowIds: (res.windowIds || []).length, missing: res.missingCount, coverageAll: res.coverage && res.coverage.coverageAll,
  }
  if (!orderedIds.length) { audit.reason = 'no-match'; return { scored: arr, audit } }
  if (mode === 'shadow') { audit.reason = 'shadow'; return { scored: arr, audit } }
  const rank = new Map(orderedIds.map((id, i) => [Number(id), i]))
  const inWin = [], rest = []
  for (const x of arr) {
    const id = Number(x && x.p && x.p.id)
    if (rank.has(id)) inWin.push(x)
    else rest.push(x)
  }
  inWin.sort((a, b) => rank.get(Number(a.p.id)) - rank.get(Number(b.p.id)))
  audit.applied = true
  audit.inWindow = inWin.length
  audit.total = arr.length
  return { scored: [...inWin, ...rest], audit }
}

export default { eventIndexMode, eventIndexReorderMode, buildEventIndex, getEventIndex, queryEventIndex, parseEventQuery, eventTimelineForCards, eventAwareOrder, buildEventTimelineText, eventIndexCoverage: (index) => index && index.coverage, resolveDayContext, todayStrInTz, parseTzOffsetMin }
