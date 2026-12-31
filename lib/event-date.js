/**
 * H172（C16a）· 事件日提取（只提候选，不覆盖记录日）：显式日期优先，其次相对日（今天/昨天/…）。
 * T-P2-15（H470）扩展：补 MM-DD、M月D号、YYYY年M月、昨晚/前晚、N天前、上周/上个月/去年 等；
 *   返回增加 prec(day|week|month|year) / src(field|explicit|relative) / plan（计划 vs 实际）/ range（精度区间）。
 * 背景：live 1186 张卡里 eventDate 字段 0 张；T1 台账只能拿会话/记录日当日期，C21c 已抓到会话日≠事件日。
 * 注意：文本里的日期不一定是"事件日"（也可能问句/引用/计划），所以本模块只返回候选+证据+置信度，
 * 写入时只作 `eventDateHint`（影子），由 T1 台账/抽取后续决定是否采用；不拿它覆盖 born/记录日。
 * 相对日一律锚在"记这张卡的时候"（born，由 eventDateOfCard 传入），不锚审计 now。
 * 计划/实际：未来相对日（明天/后天/下周/下个月/明年）或显式日期 > 记录日+1 天 → scheduled（计划）；
 *   日期附近有"计划/打算/准备/安排/约好/预计…"且日期不明显在过去 → plan（计划）；
 *   其余为 actual。计划日仍算"有事件日"（plan 标记），查询默认把计划跟实际分开。
 */
const DAY = 86400000
const p2 = (n) => String(n).padStart(2, '0')
function dateAt(now, tzOffsetMin = -new Date().getTimezoneOffset()) {
  const d = new Date(Number(now) + tzOffsetMin * 60000)
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() }
}
const fmt = (y, m, d) => `${y}-${p2(m)}-${p2(d)}`
const validYMD = (y, m, d) => { if (!(y >= 2000 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return false; const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d }
function addDays(y, m, d, delta) { const t = Date.UTC(y, m - 1, d) + delta * DAY; const z = new Date(t); return { y: z.getUTCFullYear(), m: z.getUTCMonth() + 1, d: z.getUTCDate() } }
// 缺年 M月D日/MM-DD 落到"去年"时，闰日（2/29）去年可能非法 → 保留当年（当作未来/计划日）
const toPrevYear = (a) => { const py = a.y - 1; return validYMD(py, a.m, a.d) ? { ...a, y: py } : a }
function dayMs(y, m, d) { return Date.UTC(y, m - 1, d) }
function lastDayOfMonth(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate() }

const ABS_RE = /(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?/g
const ABS_MD_RE = /(?<!\d)(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]/g
// T-P2-15：MM-DD / M/D（缺年显式日）。排除版本号（H74-0802）、比例（15/16、40/40）、区间单位（2-3 人、1-2 天）。
const ABS_MD2_RE = /(?<![\dA-Za-z])(\d{1,2})[-/](\d{1,2})(?!\d)/g
// T-P2-15 续：`下` 后面跟 `午` 是"下午"（时刻词），不是量词"下"；否则 "12-18 下午" 会被误杀成 "12-18 下"。
const AFTER_UNIT_RE = /^\s*(?:周|天|个|人|次|分|秒|岁|年|月|成|折|倍|块|元|万|亿|%|％|kg|km|cm|mm|℃|°|小时|分钟|张|条|行|集|段|页|步|下(?!午)|楼|层|倍)/i
const ABS_YM_RE = /(?<!\d)(\d{4})\s*年\s*(\d{1,2})\s*月(?!\s*\d{1,2}\s*[日号])/g
const REL_RE = /(大后天|大前天|前天晚上|前晚|昨天|昨日|昨晚|昨夜|今天晚上|今晚|今夜|今天|今日|明晚|明天|明日|后天)/g
const REL_DELTA = { 大后天: 3, 大前天: -3, 前天晚上: -2, 前晚: -2, 昨天: -1, 昨日: -1, 昨晚: -1, 昨夜: -1, 昨天晚上: -1, 今天: 0, 今日: 0, 今晚: 0, 今夜: 0, 今天晚上: 0, 明晚: 1, 明天: 1, 明日: 1, 后天: 2 }
const REL_FUTURE = new Set(['明天', '明日', '明晚', '后天', '大后天'])
const CN_NUM = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 }
function cnNum(s) {
  const t = String(s || '').trim()
  if (/^\d+$/.test(t)) return Number(t)
  if (CN_NUM[t] != null) return CN_NUM[t]
  const m = t.match(/^([一二三四五六七八九])?十([一二三四五六七八九])?$/)
  if (m) return (m[1] ? CN_NUM[m[1]] : 1) * 10 + (m[2] ? CN_NUM[m[2]] : 0)
  return null
}
const NUM_RE = '(\\d{1,3}|[一二两三四五六七八九十]{1,3})'
const DAYS_AGO_RE = new RegExp('(?<![\\d])' + NUM_RE + '\\s*天前')
const WEEKS_AGO_RE = new RegExp('(?<![\\d])' + NUM_RE + '\\s*(?:周|个?星期|礼拜)前')
const MONTHS_AGO_RE = new RegExp('(?<![\\d])' + NUM_RE + '\\s*个?月前')
const YEARS_AGO_RE = new RegExp('(?<![\\d])' + NUM_RE + '\\s*年前')
const REL_RANGE_RE = /(上周|上星期|上个星期|上礼拜|这周|本周|这星期|下周|下星期|下个星期|下礼拜|上个月|上月|这个月|本月|下个月|下月|去年|今年|明年)/
const PLAN_CUE_RE = /(计划|打算|准备|安排|约好|约定|预计|预定|排期|日程|待办|即将|要去|将要|准备去|打算去)/
const PAST_CUE_RE = /(当时|本来|原本|已经|后来|结果|事后|早就|之前就|那天|当天|昨晚|昨天)/
const BIRTHDAY_RE = /生日|出生|生于|出生在/

/** 计划/实际判定（C16e 扩展）：未来相对日、显式未来日、日期附近的计划词 → plan。 */
function markPlan(res, s, anchorMs, tzOffsetMin, idx, len) {
  if (!res || !res.date) return res
  const a = dateAt(anchorMs, tzOffsetMin)
  const anchorNum = dayMs(a.y, a.m, a.d)
  const loNum = Date.parse(res.date + 'T00:00:00Z')
  const hiNum = res.end ? Date.parse(res.end + 'T00:00:00Z') : loNum
  let scheduled = false
  if (res.kind === 'relative' && res.raw && REL_FUTURE.has(res.raw)) scheduled = true
  if (res.kind === 'relative' && res.scheduled === true) scheduled = true
  // 显式/月-日/月精度：整段区间晚于记录日+1 天 → 计划
  if (!scheduled && res.kind !== 'relative' && loNum > anchorNum + DAY) scheduled = true
  // 日期附近有"计划/打算/准备…"且日期不是明显在过去（>= 锚前一天），且附近没有"当时/本来/后来/结果"等过去词
  let planCue = ''
  if (!scheduled && idx != null && Number.isFinite(idx)) {
    const near = s.slice(Math.max(0, idx - 16), idx + len + 16)
    const pm = near.match(PLAN_CUE_RE)
    if (pm && hiNum >= anchorNum - DAY && !PAST_CUE_RE.test(near)) planCue = pm[1]
  }
  // H179（独立审查 P2）：生日/出生日期不是"事件日"；比记录日早 3 年以上的日期标 suspicious（如 #1052 的 2008-12-25 生日）。
  // T-P2-15 修：生日词只看日期附近（原来看全文——live 4 张只因正文别处写"出生"被误杀：#273/#286/#296/#873）。
  const nearBirth = idx != null && Number.isFinite(idx) ? s.slice(Math.max(0, idx - 12), idx + len + 10) : s
  const suspicious = BIRTHDAY_RE.test(nearBirth) || loNum < anchorNum - 3 * 365 * DAY
  return { ...res, scheduled, plan: !!(scheduled || planCue), ...(planCue ? { planCue } : {}), suspicious }
}

function relRange(res, s, anchorMs, tzOffsetMin, idx, len, cur) {
  return markPlan(res, s, anchorMs, tzOffsetMin, idx, len)
}

/** 文本 → 事件日候选（无则 null）。now 建议传记录时（born），用于相对日与"计划日"判定。 */
export function extractEventDate(text, { now = Date.now(), tzOffsetMin = -new Date().getTimezoneOffset() } = {}) {
  const s = String(text == null ? '' : text)
  if (!s.trim()) return null
  const cur = dateAt(now, tzOffsetMin)
  const anchorDay = dayMs(cur.y, cur.m, cur.d)

  // 1) 显式 YYYY-MM-DD / YYYY年M月D日 / YYYY/MM/DD
  const abs = []
  for (const m of s.matchAll(ABS_RE)) {
    const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3])
    if (validYMD(y, mo, d)) abs.push({ y, m: mo, d, raw: m[0], idx: m.index, len: m[0].length })
  }
  if (abs.length) {
    const a = abs[0]
    return markPlan({ date: fmt(a.y, a.m, a.d), kind: 'explicit', raw: a.raw, confidence: 0.85, prec: 'day', src: 'explicit', all: abs.map((x) => fmt(x.y, x.m, x.d)) }, s, now, tzOffsetMin, a.idx, a.len)
  }

  // 2) M月D日 / M月D号（年缺省：当年；若比现在晚 2 天以上，视为去年；年末说 1-2 月 → 明年计划）
  const md = []
  for (const m of s.matchAll(ABS_MD_RE)) {
    const mo = Number(m[1]), d = Number(m[2])
    if (validYMD(cur.y, mo, d)) md.push({ y: cur.y, m: mo, d, raw: m[0], idx: m.index, len: m[0].length })
  }
  if (md.length) {
    let a = md[0]
    if (dayMs(a.y, a.m, a.d) > anchorDay + 2 * DAY) a = toPrevYear(a)
    else if (cur.m >= 11 && a.m <= 2 && dayMs(a.y, a.m, a.d) < anchorDay) a = { ...a, y: a.y + 1 }
    return markPlan({ date: fmt(a.y, a.m, a.d), kind: 'explicit-md', raw: a.raw, confidence: 0.65, prec: 'day', src: 'explicit', all: md.map((x) => fmt(x.y, x.m, x.d)) }, s, now, tzOffsetMin, a.idx, a.len)
  }

  // 3) MM-DD / M/D（缺年显式日；T-P2-15 补，live 大量卡片写 "11-03 晚上"/"12-14 深夜"）
  const md2 = []
  for (const m of s.matchAll(ABS_MD2_RE)) {
    const mo = Number(m[1]), d = Number(m[2])
    if (!(mo >= 1 && mo <= 12 && d >= 1 && d <= 31)) continue
    if (AFTER_UNIT_RE.test(s.slice(m.index + m[0].length, m.index + m[0].length + 4))) continue
    if (validYMD(cur.y, mo, d)) md2.push({ y: cur.y, m: mo, d, raw: m[0], idx: m.index, len: m[0].length })
  }
  if (md2.length) {
    let a = md2[0]
    if (dayMs(a.y, a.m, a.d) > anchorDay + 2 * DAY) a = toPrevYear(a)
    else if (cur.m >= 11 && a.m <= 2 && dayMs(a.y, a.m, a.d) < anchorDay) a = { ...a, y: a.y + 1 }
    return markPlan({ date: fmt(a.y, a.m, a.d), kind: 'explicit-md', raw: a.raw, confidence: 0.65, prec: 'day', src: 'explicit', all: md2.map((x) => fmt(x.y, x.m, x.d)) }, s, now, tzOffsetMin, a.idx, a.len)
  }

  // 4) YYYY年M月（只有年月 → 月精度，不算精确日）
  const ym = []
  for (const m of s.matchAll(ABS_YM_RE)) {
    const y = Number(m[1]), mo = Number(m[2])
    if (validYMD(y, mo, 1)) ym.push({ y, m: mo, raw: m[0], idx: m.index, len: m[0].length })
  }
  if (ym.length) {
    const a = ym[0]; const ld = lastDayOfMonth(a.y, a.m)
    return markPlan({ date: fmt(a.y, a.m, 1), end: fmt(a.y, a.m, ld), range: [fmt(a.y, a.m, 1), fmt(a.y, a.m, ld)], kind: 'explicit-month', raw: a.raw, confidence: 0.6, prec: 'month', src: 'explicit' }, s, now, tzOffsetMin, a.idx, a.len)
  }

  // 5) 相对单日：今天/昨天/前天/大前天/昨晚/前晚/明天/后天/大后天…
  let rr = null
  for (const m of s.matchAll(REL_RE)) {
    const raw = m[1]
    // 排除"昨天晚上"被"昨天"先匹配的错误：matchAll 会按顺序命中；已在 REL_RE 里把长词放前面
    if (!rr || m.index < rr.index) rr = { raw, idx: m.index, len: m[0].length }
  }
  if (rr) {
    const delta = REL_DELTA[rr.raw]
    const z = addDays(cur.y, cur.m, cur.d, delta)
    return markPlan({ date: fmt(z.y, z.m, z.d), kind: 'relative', raw: rr.raw, confidence: 0.7, prec: 'day', src: 'relative', scheduled: REL_FUTURE.has(rr.raw) }, s, now, tzOffsetMin, rr.idx, rr.len)
  }

  // 6) N 天前（"两天前"/"3天前" → 精确日）
  const da = s.match(DAYS_AGO_RE)
  if (da) {
    const n = cnNum(da[1])
    if (n != null && n >= 0 && n <= 3650) {
      const z = addDays(cur.y, cur.m, cur.d, -n)
      return markPlan({ date: fmt(z.y, z.m, z.d), kind: 'relative', raw: da[0], confidence: 0.7, prec: 'day', src: 'relative' }, s, now, tzOffsetMin, da.index, da[0].length)
    }
  }

  // 7) 相对区间：上周/上个月/去年/今年/下周/下个月/明年；N周前/N个月前/N年前（精度 week/month/year，不算精确日）
  const rng = s.match(REL_RANGE_RE)
  if (rng) {
    const raw = rng[1]
    const idx = rng.index, len = rng[0].length
    let range = null, kind = 'relative', prec = 'week', scheduled = false, conf = 0.6
    if (raw === '上周' || raw === '上星期' || raw === '上个星期' || raw === '上礼拜') {
      const wd = (new Date(dayMs(cur.y, cur.m, cur.d)).getUTCDay() + 6) % 7 // 周一=0
      const mon = addDays(cur.y, cur.m, cur.d, -(wd + 7))
      const sun = addDays(mon.y, mon.m, mon.d, 6)
      range = [fmt(mon.y, mon.m, mon.d), fmt(sun.y, sun.m, sun.d)]; prec = 'week'
    } else if (raw === '这周' || raw === '本周' || raw === '这星期') {
      const wd = (new Date(dayMs(cur.y, cur.m, cur.d)).getUTCDay() + 6) % 7
      const mon = addDays(cur.y, cur.m, cur.d, -wd); const sun = addDays(mon.y, mon.m, mon.d, 6)
      range = [fmt(mon.y, mon.m, mon.d), fmt(sun.y, sun.m, sun.d)]; prec = 'week'
    } else if (raw === '下周' || raw === '下星期' || raw === '下个星期' || raw === '下礼拜') {
      const wd = (new Date(dayMs(cur.y, cur.m, cur.d)).getUTCDay() + 6) % 7
      const mon = addDays(cur.y, cur.m, cur.d, 7 - wd); const sun = addDays(mon.y, mon.m, mon.d, 6)
      range = [fmt(mon.y, mon.m, mon.d), fmt(sun.y, sun.m, sun.d)]; prec = 'week'; scheduled = true
    } else if (raw === '上个月' || raw === '上月') {
      const pm = cur.m === 1 ? { y: cur.y - 1, m: 12 } : { y: cur.y, m: cur.m - 1 }
      range = [fmt(pm.y, pm.m, 1), fmt(pm.y, pm.m, lastDayOfMonth(pm.y, pm.m))]; prec = 'month'
    } else if (raw === '这个月' || raw === '本月') {
      range = [fmt(cur.y, cur.m, 1), fmt(cur.y, cur.m, lastDayOfMonth(cur.y, cur.m))]; prec = 'month'
    } else if (raw === '下个月' || raw === '下月') {
      const nm = cur.m === 12 ? { y: cur.y + 1, m: 1 } : { y: cur.y, m: cur.m + 1 }
      range = [fmt(nm.y, nm.m, 1), fmt(nm.y, nm.m, lastDayOfMonth(nm.y, nm.m))]; prec = 'month'; scheduled = true
    } else if (raw === '去年') {
      range = [fmt(cur.y - 1, 1, 1), fmt(cur.y - 1, 12, 31)]; prec = 'year'
    } else if (raw === '今年') {
      range = [fmt(cur.y, 1, 1), fmt(cur.y, 12, 31)]; prec = 'year'
    } else if (raw === '明年') {
      range = [fmt(cur.y + 1, 1, 1), fmt(cur.y + 1, 12, 31)]; prec = 'year'; scheduled = true
    }
    if (range) {
      return markPlan({ date: range[0], end: range[1], range, kind, raw, confidence: conf, prec, src: 'relative', scheduled }, s, now, tzOffsetMin, idx, len)
    }
  }
  const wa = s.match(WEEKS_AGO_RE)
  if (wa) {
    const n = cnNum(wa[1])
    if (n != null && n >= 1 && n <= 520) {
      const c = addDays(cur.y, cur.m, cur.d, -7 * n)
      const lo = addDays(c.y, c.m, c.d, -3); const hi = addDays(c.y, c.m, c.d, 3)
      return markPlan({ date: fmt(lo.y, lo.m, lo.d), end: fmt(hi.y, hi.m, hi.d), range: [fmt(lo.y, lo.m, lo.d), fmt(hi.y, hi.m, hi.d)], kind: 'relative', raw: wa[0], confidence: 0.55, prec: 'week', src: 'relative' }, s, now, tzOffsetMin, wa.index, wa[0].length)
    }
  }
  const ma = s.match(MONTHS_AGO_RE)
  if (ma) {
    const n = cnNum(ma[1])
    if (n != null && n >= 1 && n <= 240) {
      const c = addDays(cur.y, cur.m, cur.d, -30 * n)
      const lo = addDays(c.y, c.m, c.d, -15); const hi = addDays(c.y, c.m, c.d, 15)
      return markPlan({ date: fmt(lo.y, lo.m, lo.d), end: fmt(hi.y, hi.m, hi.d), range: [fmt(lo.y, lo.m, lo.d), fmt(hi.y, hi.m, hi.d)], kind: 'relative', raw: ma[0], confidence: 0.5, prec: 'month', src: 'relative' }, s, now, tzOffsetMin, ma.index, ma[0].length)
    }
  }
  const ya = s.match(YEARS_AGO_RE)
  if (ya) {
    const n = cnNum(ya[1])
    if (n != null && n >= 1 && n <= 100) {
      const c = addDays(cur.y, cur.m, cur.d, -365 * n)
      const lo = addDays(c.y, c.m, c.d, -182); const hi = addDays(c.y, c.m, c.d, 182)
      return markPlan({ date: fmt(lo.y, lo.m, lo.d), end: fmt(hi.y, hi.m, hi.d), range: [fmt(lo.y, lo.m, lo.d), fmt(hi.y, hi.m, hi.d)], kind: 'relative', raw: ya[0], confidence: 0.5, prec: 'year', src: 'relative' }, s, now, tzOffsetMin, ya.index, ya[0].length)
    }
  }
  return null
}

/**
 * T-P2-15 续（H554 复核）：对话行 → 事件日。
 * 只认卡上带精确时间戳 `at` 的原始对话行（quotes[] / evidenceRef / evidenceRefs[]）：
 *   - at 的本地日 = 那句话发生的那天（对话类卡的事件就是这句话本身）；
 *   - 若同行带 rawFile/file 日期（如 2026-11-08.jsonl），必须与 at 的本地日一致，不一致就不用；
 *   - 不认"只有 evidenceRef.file、没有 at"的卡：旧批量导入卡 file=11-05/11-07 是整理/导入日，
 *     不是事件日（如 #2 born=11-02、file=11-07，拿 file 顶就是拿记录日冒充）；
 *   - 不拿 born/recordedAt 顶。
 * 返回 {date,kind:'quote',src:'quote',prec:'day',confidence,evidence:{at,rawFile,line}} 或 null。
 */
export function eventDateFromDialogueRows(card, opts = {}) {
  if (!card || typeof card !== 'object') return null
  const tz = opts.tzOffsetMin != null && Number.isFinite(Number(opts.tzOffsetMin)) ? Number(opts.tzOffsetMin) : -new Date().getTimezoneOffset()
  const rows = []
  if (Array.isArray(card.quotes)) rows.push(...card.quotes)
  if (Array.isArray(card.evidenceRefs)) rows.push(...card.evidenceRefs)
  if (card.evidenceRef && typeof card.evidenceRef === 'object') rows.push(card.evidenceRef)
  for (const r of rows) {
    if (!r || typeof r !== 'object') continue
    const at = Number(r.at)
    if (!(at > 0)) continue
    const d = dateAt(at, tz)
    const date = fmt(d.y, d.m, d.d)
    const fname = String(r.rawFile || r.file || '')
    const fm = fname.match(/(\d{4})-(\d{2})-(\d{2})/)
    if (fm && `${fm[1]}-${fm[2]}-${fm[3]}` !== date) continue // 时间戳与对话文件日互验失败 → 不用
    return {
      date, kind: 'quote', raw: `对话行@${date}`, confidence: fm ? 0.85 : 0.8, prec: 'day', src: 'quote',
      plan: false, scheduled: false, suspicious: false,
      evidence: { at, ...(fname ? { rawFile: fname } : {}), ...(r.line != null ? { line: r.line } : {}) },
    }
  }
  return null
}

/** 卡的事件日候选（兼容旧形状）：已有 eventDate 字段优先；否则从标题+正文提。 */
export function eventDateOfCard(card, opts = {}) {
  if (!card) return null
  if (card.eventDate && /^\d{4}-\d{2}-\d{2}$/.test(String(card.eventDate))) return { date: String(card.eventDate), kind: 'field', raw: 'eventDate', confidence: 1 }
  // 相对日（今天/昨天/明天）必须锚在"记这张卡的时候"（born），不能锚在审计的 now——H172 实测：
  // 11-02 记的卡里写"今天"，拿 12-30 当锚会错到 12-30。显式日期不受锚影响。
  const anchor = Number(card.born) || Number(card.recordedAt) || Number(opts.now) || Date.now()
  return extractEventDate(String(card.title || '') + ' ' + String(card.text || ''), { ...opts, now: anchor })
}

/**
 * T-P2-15：卡的完整事件日元数据（eventIndex 用）。优先 eventDate 字段 → eventDateHint → 文本提取（锚 born）。
 * 返回 {date,end,range,kind,raw,confidence,prec,src,plan,scheduled,suspicious,eventMissing}；无则 eventMissing:true。
 * 注意：与 eventDateOfCard 不同，本函数会读 hint 并保留 planned/scheduled、prec、plan、eventMissing。
 */
export function eventMetaOfCard(card, opts = {}) {
  if (!card) return { eventMissing: true, prec: 'missing', src: 'missing', plan: false, scheduled: false, suspicious: false }
  const anchor = Number(card.born) || Number(card.recordedAt) || Number(opts.now) || Date.now()
  const h = card.eventDateHint && typeof card.eventDateHint === 'object' ? card.eventDateHint : null
  const hintDate = h && h.date && /^\d{4}-\d{2}-\d{2}$/.test(String(h.date)) ? String(h.date) : ''
  const fieldDate = card.eventDate && /^\d{4}-\d{2}-\d{2}$/.test(String(card.eventDate)) ? String(card.eventDate) : ''
  const hintPlan = !!(h && (h.scheduled === true || h.plan === true || (h.kind === 'relative' && REL_FUTURE.has(String(h.raw || '')))))
  const hintPrec = h && ['day', 'week', 'month', 'year'].includes(h.prec) ? h.prec : 'day'
  if (fieldDate) {
    const end = h && h.end ? String(h.end) : ''
    return { date: fieldDate, ...(end ? { end } : {}), ...(end ? { range: [fieldDate, end] } : {}), kind: 'field', raw: 'eventDate', confidence: 1, prec: end ? hintPrec : 'day', src: 'field', plan: hintPlan, scheduled: hintPlan, suspicious: false, eventMissing: false }
  }
  if (hintDate) {
    const end = h && h.end && /^\d{4}-\d{2}-\d{2}$/.test(String(h.end)) ? String(h.end) : ''
    return { date: hintDate, ...(end ? { end } : {}), ...(end ? { range: [hintDate, end] } : {}), kind: String(h.kind || 'explicit'), raw: String(h.raw || 'hint'), confidence: Number(h.confidence || 0.8), prec: hintPrec, src: h.kind === 'relative' ? 'relative' : 'explicit', plan: hintPlan, scheduled: hintPlan, suspicious: !!h.suspicious, eventMissing: false }
  }
  const dialogue = () => {
    const qd = eventDateFromDialogueRows(card, { ...opts, now: anchor })
    return qd ? { ...qd, eventMissing: false } : null
  }
  if (opts.extract === false) {
    // 对话行是结构化证据（不跑正则）；50k 快路径也可走，只多几次属性/时间戳读取。
    return dialogue() || { eventMissing: true, prec: 'missing', src: 'missing', plan: false, scheduled: false, suspicious: false }
  }
  const ex = extractEventDate(String(card.title || '') + ' ' + String(card.text || ''), { ...opts, now: anchor })
  if (ex && ex.date) {
    // suspicious（生日/远古）不当事件日：显式标 eventMissing 并带上拒绝原因
    if (ex.suspicious) return { eventMissing: true, prec: 'missing', src: 'missing', plan: false, scheduled: false, suspicious: true, rejected: ex }
    return { ...ex, eventMissing: false }
  }
  // 标题/正文没有可解析日期（或生日被拒）→ 再看对话行；生日被拒的卡不回退到同天对话行（不拿记录日顶）。
  const qd = dialogue()
  if (qd) return qd
  return { eventMissing: true, prec: 'missing', src: 'missing', plan: false, scheduled: false, suspicious: false }
}
