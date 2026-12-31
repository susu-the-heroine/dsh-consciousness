/**
 * 时间意图 + 双时态区间（E2，2026-12-28）
 * =========================================
 * 只做两件事，纯函数、零依赖、本机时区：
 *   1) 把中文问句里的时间说法解析成 `{ asOf, from, to, kind, evidence, label, rest }`；
 *   2) 用同一条口径判断一张卡在某个时间点/时间段里是否有效（区间重叠，不是 born 一刀切）。
 *
 * 设计口径：
 *   - 本机时区（和 `born` 一致）；不传 now 就是当前时刻，`C2_TEMPORAL_NOW` 可冻结（评测/复现用）；
 *   - 命中不到时间词就 `active:false`，检索走原路，普通问句不受影响；
 *   - 「当时/那时候」没有上下文不猜：只标 past（旧值可出但标旧），不给硬 asOf；
 *     给了 anchor/prev 才落到具体时刻；
 *   - 输出全部可解释：`evidence` 是命中的原词，`label` 是给人看的时间范围。
 *
 * 字段口径（point 可选）：
 *   validFrom  —— 事实何时开始为真（旧卡迁移按 born 回填；缺省=未知）
 *   validUntil —— 事实何时不再为真（改口/自动矛盾时写；缺省=仍有效；区间半开 [from, until)）
 *   recordedAt —— 何时得知（= learnedAt；旧卡按 learnedAt / 原话时间回填）
 *   born / learnedAt / supersededBy / factKey 全部保留，旧文不改、旧卡不删。
 */

const DAY = 86400000
const pad2 = (n) => String(n).padStart(2, '0')

export function isTemporalOn() {
  return String(process.env.C2_TEMPORAL ?? '1') !== '0'
}

/* ------------------------------------------------------------------ *
 * 1. 时间工具（本机时区）
 * ------------------------------------------------------------------ */
export function resolveNow(opts = {}) {
  const raw = opts.now != null ? opts.now : process.env.C2_TEMPORAL_NOW
  if (raw != null && raw !== '') {
    if (raw instanceof Date) return raw.getTime()
    if (typeof raw === 'number' && Number.isFinite(raw)) return raw
    const s = String(raw).trim()
    if (/^\d{10,}$/.test(s)) return Number(s)
    const p = Date.parse(s)
    if (Number.isFinite(p)) return p
  }
  return Date.now()
}

export function startOfDay(ms) {
  const d = new Date(Number(ms) || 0)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}
export function endOfDay(ms) {
  const d = new Date(Number(ms) || 0)
  d.setHours(23, 59, 59, 999)
  return d.getTime()
}
export function startOfWeek(ms) {
  const d = new Date(startOfDay(ms))
  const wd = (d.getDay() + 6) % 7 // 周一=0
  d.setDate(d.getDate() - wd)
  return d.getTime()
}
export function startOfMonth(ms) {
  const d = new Date(Number(ms) || 0)
  return new Date(d.getFullYear(), d.getMonth(), 1, 0, 0, 0, 0).getTime()
}
export function startOfYear(ms) {
  const d = new Date(Number(ms) || 0)
  return new Date(d.getFullYear(), 0, 1, 0, 0, 0, 0).getTime()
}
export function fmtDay(ms) {
  const d = new Date(Number(ms) || 0)
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate())
}
export function fmtDateTime(ms) {
  const d = new Date(Number(ms) || 0)
  return fmtDay(ms) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes())
}

function cnNum(s) {
  const t = String(s || '').trim()
  if (/^\d+$/.test(t)) return Number(t)
  const CN = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 }
  if (t === '十') return 10
  const m = /^([一二两三四五六七八九])?十([一二三四五六七八九])?$/.exec(t)
  if (m) return (m[1] ? CN[m[1]] : 1) * 10 + (m[2] ? CN[m[2]] : 0)
  if (t.length === 1 && CN[t] != null) return CN[t]
  return NaN
}

function validYmd(y, mo, dy) {
  if (!(y >= 1000 && y <= 2100)) return false
  if (!(mo >= 1 && mo <= 12 && dy >= 1 && dy <= 31)) return false
  const d = new Date(y, mo - 1, dy)
  return d.getFullYear() === y && d.getMonth() + 1 === mo && d.getDate() === dy
}

/** 无年份的月日：按「比现在晚 30 天以上就算去年」推年份（与 memory_date 同口径）。 */
function inferYear(now, mo, dy) {
  let y = new Date(now).getFullYear()
  if (validYmd(y, mo, dy) && new Date(y, mo - 1, dy).getTime() - now > 30 * DAY) y -= 1
  return y
}

/* ------------------------------------------------------------------ *
 * 2. 词法：把问句里所有时间说法找出来（不重叠、按位置排序）
 * ------------------------------------------------------------------ */
// startOfWeek 以周一为 0，所以周一=0 … 周日=6
const WEEKDAY = { 一: 0, 二: 1, 三: 2, 四: 3, 五: 4, 六: 5, 日: 6, 天: 6 }

const ATOM_DEFS = [
  {
    id: 'weekday',
    // 上周三 / 上星期三 / 这周五 / 周三；base 只能是 上/本/这/下
    re: /(?:(上|本|这|下)(?:个)?(?:星期|周)|(?:星期|周))([一二三四五六日天])/g,
    build(m, now) {
      const base = m[1] || ''
      const off = WEEKDAY[m[2]]
      let ws = startOfWeek(now)
      if (base === '上') ws -= 7 * DAY
      else if (base === '下') ws += 7 * DAY
      const from = ws + off * DAY
      return { kind: 'window', from, to: endOfDay(from), label: (base ? base + '周' : '周') + m[2], evidence: [m[0]], fuzzy: false }
    },
  },
  {
    id: 'datetime',
    re: /(\d{4})\s*[-/年]\s*(\d{1,2})\s*[-/月]\s*(\d{1,2})(?:\s*[日号])?(?:\s*(\d{1,2})\s*[:：]\s*(\d{2}))?/g,
    build(m, now) {
      const y = Number(m[1]); const mo = Number(m[2]); const dy = Number(m[3])
      if (!validYmd(y, mo, dy)) return null
      if (m[4] != null && m[5] != null) {
        const hh = Number(m[4]); const mm = Number(m[5])
        if (!(hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59)) return null
        const exact = new Date(y, mo - 1, dy, hh, mm, 0, 0).getTime()
        return { kind: 'date', from: startOfDay(exact), to: endOfDay(exact), asOf: exact, exact: true, label: fmtDateTime(exact), evidence: [m[0]] }
      }
      const from = new Date(y, mo - 1, dy, 0, 0, 0, 0).getTime()
      return { kind: 'date', from, to: endOfDay(from), asOf: endOfDay(from), label: fmtDay(from), evidence: [m[0]] }
    },
  },
  {
    id: 'dateym',
    re: /(去年|今年|前年)\s*(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]/g,
    build(m, now) {
      const y = new Date(now).getFullYear() - (m[1] === '去年' ? 1 : m[1] === '前年' ? 2 : 0)
      const mo = Number(m[2]); const dy = Number(m[3])
      if (!validYmd(y, mo, dy)) return null
      const from = new Date(y, mo - 1, dy, 0, 0, 0, 0).getTime()
      return { kind: 'date', from, to: endOfDay(from), asOf: endOfDay(from), label: fmtDay(from), evidence: [m[0]] }
    },
  },
  {
    id: 'yearMonth',
    re: /(\d{4})\s*年\s*(\d{1,2})\s*月/g,
    build(m, now) {
      const y = Number(m[1]); const mo = Number(m[2])
      if (!(y >= 1000 && y <= 2100 && mo >= 1 && mo <= 12)) return null
      const from = new Date(y, mo - 1, 1, 0, 0, 0, 0).getTime()
      const to = new Date(y, mo, 0, 23, 59, 59, 999).getTime()
      return { kind: 'window', from, to, label: y + '-' + pad2(mo), evidence: [m[0]] }
    },
  },
  {
    id: 'yearOnly',
    re: /(\d{4})\s*年(?!\s*\d{1,2}\s*月)/g,
    build(m, now) {
      const y = Number(m[1])
      if (!(y >= 1000 && y <= 2100)) return null
      return { kind: 'window', from: new Date(y, 0, 1, 0, 0, 0, 0).getTime(), to: new Date(y, 11, 31, 23, 59, 59, 999).getTime(), label: y + '年', evidence: [m[0]] }
    },
  },
  {
    id: 'datemd',
    re: /(\d{1,2})\s*月\s*(\d{1,2})\s*[日号](?:\s*(\d{1,2})\s*[:：]\s*(\d{2}))?/g,
    build(m, now) {
      const mo = Number(m[1]); const dy = Number(m[2])
      const y = inferYear(now, mo, dy)
      if (!validYmd(y, mo, dy)) return null
      if (m[3] != null && m[4] != null) {
        const hh = Number(m[3]); const mm = Number(m[4])
        if (!(hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59)) return null
        const exact = new Date(y, mo - 1, dy, hh, mm, 0, 0).getTime()
        return { kind: 'date', from: startOfDay(exact), to: endOfDay(exact), asOf: exact, exact: true, label: fmtDateTime(exact), evidence: [m[0]] }
      }
      const from = new Date(y, mo - 1, dy, 0, 0, 0, 0).getTime()
      return { kind: 'date', from, to: endOfDay(from), asOf: endOfDay(from), label: fmtDay(from), evidence: [m[0]] }
    },
  },
  {
    id: 'datedash',
    // 只认「独立」的 M-D / M/D：前后不能是数字，后面不能接单位（3-5天、5-10万 不是日期）
    re: /(?<![\d])(\d{1,2})[-/](\d{1,2})(?![\d天个次年月日点分万元块%岁楼层小时分钟])/g,
    build(m, now) {
      const mo = Number(m[1]); const dy = Number(m[2])
      const y = inferYear(now, mo, dy)
      if (!validYmd(y, mo, dy)) return null
      const from = new Date(y, mo - 1, dy, 0, 0, 0, 0).getTime()
      return { kind: 'date', from, to: endOfDay(from), asOf: endOfDay(from), label: fmtDay(from), evidence: [m[0]] }
    },
  },
  {
    id: 'recentN',
    re: /最近\s*([0-9一二两三四五六七八九十]+)\s*(天|周|个?月|年)/g,
    build(m, now) {
      const n = cnNum(m[1])
      if (!Number.isFinite(n) || n < 1) return null
      const unit = m[2]
      let from, to, fuzzy = false
      if (unit === '天') { from = startOfDay(now - (n - 1) * DAY); to = endOfDay(now) }
      else if (unit === '周') { from = startOfWeek(now) - (n - 1) * 7 * DAY; to = endOfDay(now) }
      else if (/月/.test(unit)) { from = startOfMonth(new Date(now).getFullYear(), new Date(now).getMonth() - (n - 1), 1); to = endOfDay(now) }
      else { from = startOfYear(now) - (n - 1) * 365 * DAY; to = endOfDay(now); fuzzy = true }
      if (n > 60) fuzzy = true
      return { kind: 'window', from, to, fuzzy, label: '最近 ' + n + ' ' + unit, evidence: [m[0]], recent: true }
    },
  },
  {
    id: 'nAgo',
    re: /(?<![\d\-~—－])([0-9一二两三四五六七八九十]+)\s*(天|周|个?月|年)前/g,
    build(m, now) {
      const n = cnNum(m[1])
      if (!Number.isFinite(n) || n < 1) return null
      const unit = m[2]
      let from, to, fuzzy = false
      if (unit === '天') { from = startOfDay(now - n * DAY); to = endOfDay(from) }
      else if (unit === '周') { from = startOfWeek(now) - n * 7 * DAY; to = from + 7 * DAY - 1 }
      else if (/月/.test(unit)) {
        const d = new Date(now)
        const y = d.getFullYear(); const mo = d.getMonth()
        const first = new Date(y, mo - n, 1, 0, 0, 0, 0).getTime()
        from = first; to = new Date(y, mo - n + 1, 0, 23, 59, 59, 999).getTime()
      } else { from = new Date(new Date(now).getFullYear() - n, 0, 1, 0, 0, 0, 0).getTime(); to = new Date(new Date(now).getFullYear() - n, 11, 31, 23, 59, 59, 999).getTime(); fuzzy = true }
      return { kind: 'window', from, to, fuzzy, label: n + ' ' + unit + '前', evidence: [m[0]] }
    },
  },
  {
    id: 'zhiJin',
    re: /至今|到现在为止|到现在|到目前为止|迄今/g,
    build(m, now) { return { kind: 'marker', marker: 'since', label: '至今', evidence: [m[0]] } },
  },
  {
    id: 'lastweek',
    re: /上周|上个星期|上一周|上星期/g,
    build(m, now) { const ws = startOfWeek(now) - 7 * DAY; return { kind: 'window', from: ws, to: ws + 7 * DAY - 1, label: '上周', evidence: [m[0]] } },
  },
  {
    id: 'thisweek',
    re: /本周|这周|这一周|本星期|这个星期/g,
    build(m, now) { const ws = startOfWeek(now); return { kind: 'window', from: ws, to: endOfDay(now), label: '本周', evidence: [m[0]] } },
  },
  {
    id: 'lastmonth',
    re: /上个月|上月/g,
    build(m, now) {
      const d = new Date(now)
      const from = new Date(d.getFullYear(), d.getMonth() - 1, 1, 0, 0, 0, 0).getTime()
      const to = new Date(d.getFullYear(), d.getMonth(), 0, 23, 59, 59, 999).getTime()
      return { kind: 'window', from, to, label: '上个月', evidence: [m[0]] }
    },
  },
  {
    id: 'thismonth',
    re: /这个月|本月/g,
    build(m, now) { return { kind: 'window', from: startOfMonth(now), to: endOfDay(now), label: '这个月', evidence: [m[0]] } },
  },
  {
    id: 'lastyear',
    re: /去年|上一年/g,
    build(m, now) {
      const y = new Date(now).getFullYear() - 1
      return { kind: 'window', from: new Date(y, 0, 1, 0, 0, 0, 0).getTime(), to: new Date(y, 11, 31, 23, 59, 59, 999).getTime(), fuzzy: true, label: '去年', evidence: [m[0]] }
    },
  },
  {
    id: 'thisyear',
    re: /今年|本年/g,
    build(m, now) { return { kind: 'window', from: startOfYear(now), to: endOfDay(now), label: '今年', evidence: [m[0]] } },
  },
  {
    id: 'prevYear',
    re: /前年/g,
    build(m, now) {
      const y = new Date(now).getFullYear() - 2
      return { kind: 'window', from: new Date(y, 0, 1, 0, 0, 0, 0).getTime(), to: new Date(y, 11, 31, 23, 59, 59, 999).getTime(), fuzzy: true, label: '前年', evidence: [m[0]] }
    },
  },
  {
    id: 'halfYear',
    re: /半年前/g,
    build(m, now) { return { kind: 'window', from: startOfDay(now - 365 * DAY), to: endOfDay(now - 180 * DAY), fuzzy: true, label: '半年前', evidence: [m[0]] } },
  },
  {
    id: 'recent',
    re: /最近|这几天|这阵子|近来/g,
    build(m, now) { return { kind: 'window', from: startOfDay(now - 6 * DAY), to: endOfDay(now), fuzzy: true, label: '最近 7 天', evidence: [m[0]], recent: true } },
  },
  {
    id: 'daybefore2',
    re: /大前天/g,
    build(m, now) { const from = startOfDay(now - 3 * DAY); return { kind: 'window', from, to: endOfDay(from), label: '大前天', evidence: [m[0]] } },
  },
  {
    id: 'daybefore',
    re: /前天/g,
    build(m, now) { const from = startOfDay(now - 2 * DAY); return { kind: 'window', from, to: endOfDay(from), label: '前天', evidence: [m[0]] } },
  },
  {
    id: 'yesterday',
    re: /昨天|昨日/g,
    build(m, now) { const from = startOfDay(now - DAY); return { kind: 'window', from, to: endOfDay(from), label: '昨天', evidence: [m[0]] } },
  },
  {
    id: 'today',
    re: /今天|今日/g,
    build(m, now) { const from = startOfDay(now); return { kind: 'window', from, to: endOfDay(from), label: '今天', evidence: [m[0]] } },
  },
  {
    id: 'pastCtx',
    re: /当时|那时候|那会儿|当年|那时|那阵子/g,
    build(m) { return { kind: 'marker', marker: 'past', label: '当时', evidence: [m[0]] } },
  },
  {
    id: 'now',
    re: /现在|如今|目前|当前|眼下|这会儿|此刻|最新一次|最新/g,
    build(m) { return { kind: 'marker', marker: 'now', label: '现在', evidence: [m[0]] } },
  },
  {
    id: 'before',
    re: /之前|以前|先前/g,
    build(m) { return { kind: 'marker', marker: 'before', label: '之前', evidence: [m[0]] } },
  },
  {
    id: 'after',
    re: /以后|之后/g,
    build(m) { return { kind: 'marker', marker: 'after', label: '之后', evidence: [m[0]] } },
  },
]

/** 找出问句里所有时间说法；重叠时取更早、更长的那个（大前天 > 前天；最近3天 > 最近；上周三 > 上周）。 */
export function scanAtoms(query, now) {
  const q = String(query || '')
  const all = []
  for (const def of ATOM_DEFS) {
    def.re.lastIndex = 0
    let m
    while ((m = def.re.exec(q)) !== null) {
      const a = def.build(m, now)
      // 「每周三/每星期X/每个周三」是频率，不是一个具体日期——不能按某一天硬筛。
      if (a && !(def.id === 'weekday' && /每(?:个)?$/.test(q.slice(0, m.index)))) all.push({ ...a, start: m.index, end: m.index + m[0].length, atomId: def.id })
      if (m[0].length === 0) def.re.lastIndex++
    }
  }
  all.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start))
  const picked = []
  for (const a of all) {
    if (picked.some((p) => a.start < p.end && a.end > p.start)) continue
    picked.push(a)
  }
  picked.sort((a, b) => a.start - b.start)
  return picked
}

/* ------------------------------------------------------------------ *
 * 3. 解析
 * ------------------------------------------------------------------ */
function noneScope(query, now) {
  return {
    active: false, kind: 'none', asOf: null, from: null, to: null,
    fuzzy: false, soft: false, filterExpired: false, allowOld: false, needContext: false,
    relation: '', evidence: [], label: '', rest: String(query || '').trim(), now,
  }
}

function cleanRest(q, spans) {
  let rest = String(q || '')
  const sorted = [...spans].sort((a, b) => b.start - a.start)
  for (const s of sorted) rest = rest.slice(0, s.start) + ' ' + rest.slice(s.end)
  rest = rest
    .replace(/^\s*(?:从|自|自从|在|于)\s*/, '')
    .replace(/^[的地得和与及、，,。？?！!；;：:\s]+/, '')
    .replace(/[\s]+/g, ' ')
    .replace(/([\u4e00-\u9fa5])\s+(?=[\u4e00-\u9fa5])/g, '$1')
    .trim()
  return rest
}

function settle(query, now, atoms, hits, extra) {
  const spans = atoms.map((a) => ({ start: a.start, end: a.end }))
  // 吃掉紧挨着时间词前面的 从/自/在/于
  for (const sp of spans) {
    const before = query.slice(0, sp.start)
    const m = /(?:从|自|自从|在|于)\s*$/.exec(before)
    if (m) sp.start = Math.max(0, sp.start - m[0].length)
  }
  // 区间连词（到/至/~）也一起从 rest 里去掉
  return {
    active: true,
    kind: 'none', asOf: null, from: null, to: null,
    fuzzy: false, soft: false, filterExpired: false, allowOld: false, needContext: false,
    relation: '', evidence: [], label: '',
    rest: cleanRest(query, spans),
    now,
    evidence: [...new Set([].concat(...atoms.map((a) => (a.evidence || []).map((x) => String(x).trim()).filter(Boolean))))],
    ...(extra || {}),
  }
}

/** 把 anchor 解析成毫秒：数字 / 日期串 / 旧卡对象（validFrom→born→learnedAt→validUntil-1→supersededAt）。 */
export function resolveAnchor(anchor, now) {
  if (anchor == null || anchor === '') return 0
  if (typeof anchor === 'number' && Number.isFinite(anchor)) return anchor
  if (anchor instanceof Date) return anchor.getTime()
  if (typeof anchor === 'string') {
    const s = anchor.trim()
    if (/^\d{10,}$/.test(s)) return Number(s)
    const p = parseTemporal(s, { now })
    if (p && p.active) return Number(p.asOf || p.to || p.from) || 0
    return 0
  }
  if (typeof anchor === 'object') {
    for (const k of ['asOf', 'anchor', 'validFrom', 'born', 'learnedAt']) {
      const v = Number(anchor[k])
      if (Number.isFinite(v) && v > 0) return v
    }
    const vu = Number(anchor.validUntil)
    if (Number.isFinite(vu) && vu > 0) return vu - 1
    for (const k of ['supersededAt', 'lastSeen', 'recordedAt']) {
      const v = Number(anchor[k])
      if (Number.isFinite(v) && v > 0) return v
    }
  }
  return 0
}

export function parseTemporal(query, opts = {}) {
  const q = String(query == null ? '' : query)
  const now = resolveNow(opts)
  const base = noneScope(q, now)
  if (!q.trim()) return base
  const atoms = scanAtoms(q, now)
  if (!atoms.length) return base

  const windows = atoms.filter((a) => a.kind === 'window' || a.kind === 'date')
  const markers = atoms.filter((a) => a.kind === 'marker')
  const markerOf = (name) => markers.find((m) => m.marker === name)

  // (a) 「X 至今 / 到 现在」「X 之前 / 以前」「X 之后 / 以后」
  for (const a of atoms) {
    if (!(a.kind === 'window' || a.kind === 'date')) continue
    const after = q.slice(a.end)
    let m
    if ((m = /^\s*(?:至今|到现在为止|到现在|到目前为止|迄今)/.exec(after))) {
      const span = { start: a.start, end: a.end + m[0].length }
      // 若有第二个窗口（如「去年至今」），from 取第一个窗口起点
      const from = a.from
      return settle(q, now, [{ ...a, start: span.start, end: span.end }], [], {
        kind: 'since', from, to: endOfDay(now), asOf: now, filterExpired: true, allowOld: false,
        relation: 'since', label: a.label + ' 至今', evidence: [...(a.evidence || []), m[0].trim()],
      })
    }
    if ((m = /^\s*(?:之前|以前|先前)/.exec(after))) {
      const span = { start: a.start, end: a.end + m[0].length }
      const asOf = Math.max(0, a.from - 1)
      return settle(q, now, [{ ...a, start: span.start, end: span.end }], [], {
        kind: 'before', asOf, from: null, to: a.from, allowOld: true, filterExpired: false,
        relation: 'before', label: a.label + '之前', evidence: [...(a.evidence || []), m[0].trim()],
      })
    }
    if ((m = /^\s*(?:之后|以后)/.exec(after))) {
      const span = { start: a.start, end: a.end + m[0].length }
      return settle(q, now, [{ ...a, start: span.start, end: span.end }], [], {
        kind: 'after', from: a.to, to: endOfDay(now), allowOld: true, filterExpired: false,
        relation: 'after', label: a.label + '之后', evidence: [...(a.evidence || []), m[0].trim()],
      })
    }
  }

  // (b) 两个窗口用 到/至/~ 连起来
  for (let i = 0; i + 1 < windows.length; i++) {
    const a = windows[i]; const b = windows[i + 1]
    const gap = q.slice(a.end, b.start)
    if (/^\s*(?:到|至|~|—|－|-|一直到|直到)\s*$/.test(gap)) {
      const from = a.from; const to = b.to
      const spanA = { start: a.start, end: a.end }
      const spanB = { start: b.start, end: b.end }
      const spans = [spanA, spanB, { start: a.end, end: b.start }]
      // 用临时 atoms 触发 settle 的 rest 清理
      const s = settle(q, now, [{ ...a, start: spanA.start, end: spanA.end }, { ...b, start: spanB.start, end: spanB.end }], [], {
        kind: 'range', from, to, allowOld: true, filterExpired: false,
        label: a.label + ' 至 ' + b.label, evidence: [q.slice(a.start, a.end), gap.trim(), q.slice(b.start, b.end)].filter(Boolean),
      })
      // 把中间连词也从 rest 里抹掉
      const mid = q.slice(a.end, b.start)
      s.rest = s.rest.replace(mid.trim(), ' ').replace(/\s+/g, ' ').trim()
      return s
    }
  }

  // (c) 只有一个窗口：把 marker 并进来
  if (windows.length === 1) {
    const a = windows[0]
    const ev = [...new Set([...(a.evidence || []), ...markers.flatMap((m) => m.evidence || [])])]
    if (a.kind === 'date') {
      return settle(q, now, atoms, [], {
        kind: 'asof', asOf: a.asOf, from: a.from, to: a.to, allowOld: true, filterExpired: false,
        label: a.label, evidence: ev,
      })
    }
    return settle(q, now, atoms, [], {
      kind: 'range', from: a.from, to: a.to, fuzzy: !!a.fuzzy, allowOld: true, filterExpired: false,
      label: a.label, evidence: ev, recent: !!a.recent,
    })
  }

  // (d) 多个窗口、没有连词（「12月8日和12月12日」）：并成一段区间
  if (windows.length >= 2) {
    const from = Math.min(...windows.map((w) => w.from))
    const to = Math.max(...windows.map((w) => w.to))
    const labels = windows.map((w) => w.label)
    return settle(q, now, atoms, [], {
      kind: 'range', from, to, allowOld: true, filterExpired: false,
      label: labels.join(' / '), evidence: [...new Set([...labels, ...markers.flatMap((m) => m.evidence || [])])],
    })
  }

  // (e) 只有标记词
  const anchorMs = resolveAnchor(opts.anchor, now) || (opts.prev ? resolveAnchor(String(opts.prev), now) : 0)
  const pCtx = markerOf('past')
  const nowM = markerOf('now')
  const sinceM = markerOf('since')
  const beforeM = markerOf('before')
  const afterM = markerOf('after')

  if (pCtx && nowM) {
    return settle(q, now, atoms, [], {
      kind: 'past', allowOld: true, soft: true, needContext: false,
      label: '当时 + 现在（两版都看）', evidence: [...pCtx.evidence, ...nowM.evidence],
    })
  }
  if (beforeM && nowM) {
    return settle(q, now, atoms, [], {
      kind: 'past', allowOld: true, soft: true, needContext: false,
      label: '之前 + 现在（两版都看）', evidence: [...beforeM.evidence, ...nowM.evidence],
    })
  }
  if (pCtx) {
    if (anchorMs > 0) {
      return settle(q, now, atoms, [], {
        kind: 'asof', asOf: anchorMs, allowOld: true, needContext: false,
        label: '当时（按上下文：' + fmtDateTime(anchorMs) + '）',
        evidence: [...pCtx.evidence, '上下文'],
      })
    }
    return settle(q, now, atoms, [], {
      kind: 'past', allowOld: true, soft: true, needContext: true,
      label: '当时（没给上下文，不猜具体日期）', evidence: pCtx.evidence,
    })
  }
  if (beforeM) {
    return settle(q, now, atoms, [], {
      kind: 'before', soft: true, allowOld: true, needContext: true,
      label: '之前（没给基准，不猜具体日期）', evidence: beforeM.evidence,
    })
  }
  if (afterM) {
    return settle(q, now, atoms, [], {
      kind: 'after', soft: true, allowOld: true, needContext: true,
      label: '之后（没给基准）', evidence: afterM.evidence,
    })
  }
  if (nowM) {
    return settle(q, now, atoms, [], {
      kind: 'now', asOf: now, allowOld: false, filterExpired: true,
      label: '现在', evidence: nowM.evidence,
    })
  }
  if (sinceM) {
    return settle(q, now, atoms, [], {
      kind: 'since', from: null, to: endOfDay(now), asOf: now, filterExpired: true, allowOld: false,
      relation: 'since', label: '至今', evidence: sinceM.evidence,
    })
  }
  return base
}

/* ------------------------------------------------------------------ *
 * 4. 外部参数（memory_search 的 asOf/from/to）→ scope
 * ------------------------------------------------------------------ */
export function parseDateBound(s, opts = {}) {
  const q = String(s == null ? '' : s).trim()
  if (!q) return null
  const now = resolveNow(opts)
  const atoms = scanAtoms(q, now).filter((a) => a.kind === 'date' || a.kind === 'window')
  if (!atoms.length) return null
  const a = atoms[0]
  if (a.kind === 'date' && a.exact) return a.asOf
  return opts.endOfDay ? a.to : a.from
}

export function scopeFromArgs(args = {}, opts = {}) {
  const now = resolveNow(opts)
  const rawAsOf = args.asOf != null ? String(args.asOf).trim() : ''
  if (rawAsOf) {
    const ms = parseDateBound(rawAsOf, { now, endOfDay: true })
    if (!ms) return { error: 'asOf 没看懂。写法同 memory_date：「11-01」「2026-11-01」「昨天」。' }
    return {
      active: true, kind: 'asof', asOf: ms, from: startOfDay(ms), to: endOfDay(ms),
      fuzzy: false, soft: false, filterExpired: false, allowOld: true, needContext: false,
      relation: '', evidence: ['asOf:' + rawAsOf], label: fmtDay(ms), rest: '', now, source: 'args',
    }
  }
  const rawFrom = args.from != null ? String(args.from).trim() : ''
  const rawTo = args.to != null ? String(args.to).trim() : ''
  if (rawFrom || rawTo) {
    const from = rawFrom ? parseDateBound(rawFrom, { now, endOfDay: false }) : null
    const to = rawTo ? parseDateBound(rawTo, { now, endOfDay: true }) : null
    if (rawFrom && !from) return { error: 'from 没看懂。写法同 memory_date：「11-01」「2026-11-01」「昨天」。' }
    if (rawTo && !to) return { error: 'to 没看懂。写法同 memory_date：「11-01」「2026-11-01」「昨天」。' }
    const lo = from != null ? from : (to != null ? to - 30 * DAY : now)
    const hi = to != null ? to : (from != null ? from + 30 * DAY : now)
    if (lo > hi) return { error: 'from 比 to 晚，时间区间是空的。' }
    return {
      active: true, kind: 'range', from: lo, to: hi, asOf: null,
      fuzzy: false, soft: false, filterExpired: false, allowOld: true, needContext: false,
      relation: '', evidence: ['range:' + (rawFrom || '') + '~' + (rawTo || '')],
      label: (rawFrom ? fmtDay(lo) : '最早') + ' 至 ' + (rawTo ? fmtDay(hi) : '最晚'), rest: '', now, source: 'args',
    }
  }
  return null
}

/** 显式 asOf 毫秒 → scope（保留 memory_search 里旧的 asOf 语义，同时接上区间重叠）。 */
export function scopeForAsOf(asOf, opts = {}) {
  const now = resolveNow(opts)
  const ms = Number(asOf)
  if (!Number.isFinite(ms) || ms <= 0) return null
  return {
    active: true, kind: 'asof', asOf: ms, from: startOfDay(ms), to: endOfDay(ms),
    fuzzy: false, soft: false, filterExpired: false, allowOld: true, needContext: false,
    relation: '', evidence: ['asOf'], label: fmtDay(ms), rest: '', now, source: 'args',
  }
}

/* ------------------------------------------------------------------ *
 * 5. 一张卡在时间范围里算不算数（检索与注入共用同一条口径）
 * ------------------------------------------------------------------ */
export function cardTimes(p) {
  const vfRaw = Number(p && p.validFrom) || 0
  const born = Number(p && p.born) || 0
  // 「事在」以可靠的 born 为准；validFrom 是它的副本（改口/迁移时同步）。
  // 实测（memory-eval 的 patchSea）：只改 born、validFrom 还是创建时刻且带 validFromEstimated——
  // 这时若优先 stale validFrom，as-of 会全乱。所以：born 可靠就用 born；born 是估的而
  // validFrom 是明确值时用 validFrom；其余退回可用值。
  let vf = 0
  let estimated = false
  if (born > 0 && p.bornEstimated !== true) { vf = born; estimated = false }
  else if (vfRaw > 0 && p.validFromEstimated !== true) { vf = vfRaw; estimated = false }
  else if (vfRaw > 0) { vf = vfRaw; estimated = true }
  else { vf = born; estimated = !!(p && p.bornEstimated) }
  const vu = Number(p && p.validUntil) || 0
  const learned = Number(p && (p.recordedAt || p.learnedAt)) || Number(p && p.evidenceRef && p.evidenceRef.at) || 0
  return { vf, vu, learned, estimated }
}

/* ------------------------------------------------------------------ *
 * 4b. 正文里写着的日期（事件卡常把"12月20日"写在 title/text 里，
 *     born 可能是估的/创建时间）——作为 as-of / 区间 的正信号。
 * ------------------------------------------------------------------ */
const _TEXT_DATE_RES = [
  /(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]?/g,
  /(\d{4})\s*[-/]\s*(\d{1,2})\s*[-/]\s*(\d{1,2})/g,
  /(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]/g,
]

/** 卡面（title + text）里明确写到的日期（本机零点 ms，去重）。 */
export function datesInText(p) {
  const s = String((p && p.title) || '') + ' ' + String((p && p.text) || '')
  const out = new Set()
  for (const re of _TEXT_DATE_RES) {
    re.lastIndex = 0
    let m
    while ((m = re.exec(s)) !== null) {
      let y, mo, dy
      if (m.length >= 4 && m[1] != null && m[2] != null && m[3] != null) {
        y = Number(m[1]); mo = Number(m[2]); dy = Number(m[3])
      } else if (m.length >= 3) {
        y = new Date().getFullYear(); mo = Number(m[1]); dy = Number(m[2])
      } else continue
      if (!validYmd(y, mo, dy)) continue
      out.add(new Date(y, mo - 1, dy, 0, 0, 0, 0).getTime())
    }
  }
  return [...out].sort((a, b) => a - b)
}

/** 正文日期是否落在 scope 里：as-of 当天 / 区间内 / 之前 / 之后。 */
export function textDateMatch(p, scope) {
  const none = { hasDates: false, match: false }
  if (!p || !scope || !scope.active) return none
  const ds = datesInText(p)
  if (!ds.length) return { hasDates: false, match: false }
  const k = scope.kind
  if (k === 'asof') {
    const day = startOfDay(Number(scope.asOf) || 0)
    return { hasDates: true, match: ds.some((d) => d === day) }
  }
  if (k === 'range' || k === 'after') {
    const from = Number(scope.from != null ? scope.from : 0)
    const to = Number(scope.to != null ? scope.to : (Number(scope.now) || Date.now()))
    return { hasDates: true, match: ds.some((d) => d >= from && d <= to) }
  }
  if (k === 'before') {
    const to = Number(scope.to != null ? scope.to : (Number(scope.asOf) + 1 || 0))
    return { hasDates: true, match: ds.some((d) => d < to) }
  }
  return { hasDates: true, match: false }
}

/**
 * @param {object} p 记忆卡
 * @param {object} scope parseTemporal / scopeFromArgs 的结果
 * @param {object} ctx { now, replacementIds:Set<number>, eventMode:boolean }
 * @returns {{match:boolean, old:boolean, bonus:number, why:string}}
 */
export function cardTimeFit(p, scope, ctx = {}) {
  const none = { match: true, old: false, bonus: 0, why: '' }
  if (!p || !scope || !scope.active) return none
  const now = Number(ctx.now) || Number(scope.now) || Date.now()
  const { vf, vu, estimated } = cardTimes(p)
  const born = Number(p.born) || 0
  const repl = ctx.replacementIds && ctx.replacementIds.has ? ctx.replacementIds.has(Number(p.id)) : false
  const isState = !!(p.factKey || p.supersedes || repl || p.supersededBy || vu)
  const oldNow = !!(Number(p.supersededBy) || (vu && vu <= now))
  const eff = vf || 0
  const kind = scope.kind

  const asOfFit = (asOf, label) => {
    // 时间估出来的、又是纯经历卡：不拿估的时间硬证明「那天还没发生」（沿用旧引擎口径）
    if (eff && eff > asOf) {
      if (estimated && !isState) return { match: true, old: oldNow, bonus: -0.2, why: '时间估的，不硬卡' }
      return { match: false, old: oldNow, bonus: 0, why: '' }
    }
    if (vu && vu <= asOf) return { match: false, old: oldNow, bonus: 0, why: '' }
    let bonus = 0.2
    let why = label
    const dayStart = startOfDay(asOf)
    if (vu && vu > asOf && vu <= asOf + 2 * DAY) { bonus += 0.6; why = '当时有效·之后被接替' }
    else if (vu && vu > asOf) { bonus += 0.3; why = '当时有效·之后被接替' }
    if (eff && eff >= asOf - 2 * DAY && eff <= asOf) bonus += 0.4
    if (Math.abs(eff - asOf) <= DAY || Math.abs(vu - asOf) <= DAY) bonus += 0.2
    if (vu && vu >= dayStart && vu <= asOf) bonus += 0.1
    return { match: true, old: oldNow, bonus, why: '时间匹配：' + why }
  }

  if (kind === 'now') {
    const ref = Number(scope.asOf) || now
    if (vu && vu <= ref) return { match: false, old: true, bonus: 0, why: '' }
    if (eff && eff > ref) return { match: false, old: oldNow, bonus: 0, why: '' }
    return { match: true, old: false, bonus: (vu ? 0 : 0.8) + (eff > ref - 7 * DAY ? 0.2 : 0), why: vu ? '现在仍有效' : '现在仍有效' }
  }

  if (kind === 'since') {
    const ref = Number(scope.asOf) || now
    if (vu && vu <= ref) return { match: false, old: true, bonus: 0, why: '' }
    if (eff && eff > ref) return { match: false, old: oldNow, bonus: 0, why: '' }
    if (!isState && scope.from != null && eff && eff < scope.from) return { match: false, old: oldNow, bonus: 0, why: '' }
    let bonus = 0.6
    if (scope.from != null && eff >= scope.from) bonus += 0.5
    return { match: true, old: false, bonus, why: '至今仍有效' }
  }

  if (kind === 'asof') {
    const asOf = Number(scope.asOf)
    if (!Number.isFinite(asOf)) return none
    // 正文写着具体日期的经历卡：以正文日期为准（born 可能是估的/创建时间）。
    // 例：事件卡「2026年12月26日他去滑雪」+ 问「12月26日他干嘛了」——正文日期命中就算。
    const td = textDateMatch(p, scope)
    if (td.hasDates && !isState) {
      if (td.match) return { match: true, old: oldNow, bonus: 1.0, why: '正文日期命中：' + fmtDay(asOf), textDate: true }
      return { match: false, old: oldNow, bonus: 0, why: '' }
    }
    if (td.match) return { match: true, old: oldNow, bonus: 1.0, why: '正文日期命中：' + fmtDay(asOf), textDate: true }
    return asOfFit(asOf, fmtDay(asOf))
  }

  if (kind === 'before') {
    if (scope.soft || scope.asOf == null) {
      if (scope.from != null) {
        // 有基准却落到 here：按 asOf 处理
        return asOfFit(Math.max(0, scope.from - 1), '之前')
      }
      return { match: true, old: oldNow, bonus: oldNow ? 0.5 : (vu ? 0.2 : 0), why: '之前（无基准，只标旧）' }
    }
    return asOfFit(Number(scope.asOf), '之前')
  }

  if (kind === 'past') {
    return { match: true, old: oldNow, bonus: oldNow ? 0.6 : (vu ? 0.2 : 0), why: oldNow ? '问当时：旧值抬上来' : '问当时' }
  }

  if (kind === 'after') {
    if (scope.soft && scope.from == null) {
      if (vu && vu <= now) return { match: true, old: true, bonus: 0.1, why: '之后' }
      return { match: true, old: oldNow, bonus: 0.2, why: '之后（无基准）' }
    }
    const from = Number(scope.from != null ? scope.from : 0)
    const to = Number(scope.to != null ? scope.to : now)
    if (isState || vu) {
      if (eff && eff > to) return { match: false, old: oldNow, bonus: 0, why: '' }
      if (vu && vu <= from) return { match: false, old: oldNow, bonus: 0, why: '' }
      let bonus = 0.2
      if (eff >= from) bonus += 0.5
      if (!vu) bonus += 0.2
      return { match: true, old: oldNow, bonus, why: '之后有效：' + fmtDay(from) + ' 起' }
    }
    if (eff && (eff < from || eff > to)) {
      return { match: false, old: oldNow, bonus: 0, why: '' }
    }
    return { match: true, old: oldNow, bonus: 0.4, why: '之后发生：' + fmtDay(from) + ' 起' }
  }

  if (kind === 'range') {
    const from = Number(scope.from != null ? scope.from : 0)
    const to = Number(scope.to != null ? scope.to : now)
    const td = textDateMatch(p, scope)
    if (scope.fuzzy) {
      // 大跨度（去年/前年/最近）：不当硬闸；落在窗口里的抬一档
      let bonus = 0
      if (td.match) bonus += 0.5
      if (eff >= from && eff <= to) bonus += 0.6
      if (vu && vu >= from && vu <= to) bonus += 0.4
      if (vu && vu > from && eff <= to) bonus += 0.2
      return { match: true, old: oldNow, bonus, why: td.match ? '正文日期命中：' + scope.label : (bonus ? '时间窗参考：' + scope.label : '时间窗参考（不硬卡）') }
    }
    // 正文有具体日期的经历卡：以正文日期为准（窗口内=命中，窗口外=不是这段时间的事）
    if (td.hasDates && !isState) {
      if (td.match) return { match: true, old: oldNow, bonus: 0.7, why: '正文日期命中：' + scope.label, textDate: true }
      return { match: false, old: oldNow, bonus: 0, why: '' }
    }
    if (ctx.eventMode) {
      if (eff && (eff < from || eff > to)) {
        if (estimated) return { match: true, old: oldNow, bonus: -0.2, why: '时间估的，不硬卡' }
        return { match: false, old: oldNow, bonus: 0, why: '' }
      }
      const bonus = (eff >= from && eff <= to) ? 0.5 : -0.2
      return { match: true, old: oldNow, bonus, why: bonus > 0 ? '窗口内：' + scope.label : '时间估的，不硬卡' }
    }
    if (isState || vu) {
      if (eff && eff > to) {
        return { match: false, old: oldNow, bonus: 0, why: '' }
      }
      if (vu && vu <= from) return { match: false, old: true, bonus: 0, why: '' }
      let bonus = 0.2
      let why = scope.label
      const currentAtEnd = (!vu || vu > to) && eff <= to
      if (currentAtEnd) { bonus += 0.7; why = '窗口末尾仍有效' }
      if (eff >= from && eff <= to) { bonus += 0.4; why = '窗口内发生' }
      if (vu && vu >= from && vu <= to) { bonus += 0.2; why = '窗口内失效（旧值）' }
      return { match: true, old: oldNow, bonus, why: '时间匹配：' + why }
    }
    // 纯经历卡：看 born/validFrom 是否在窗口里
    if (eff && (eff < from || eff > to)) {
      return { match: false, old: oldNow, bonus: 0, why: '' }
    }
    return { match: true, old: oldNow, bonus: 0.5, why: '窗口内：' + scope.label }
  }

  return none
}

/** 给注入层/输出用的一句话说明（不端无关卡，只交代时间口径）。 */
export function temporalNote(scope) {
  if (!scope || !scope.active) return ''
  const k = scope.kind
  if (k === 'now') return '他问的是「现在/最新」：已经失效的旧值不端上来；旧值被问到时才翻。'
  if (k === 'asof') {
    const oldHint = scope.allowOld ? '；按那天有效的那版看，后来接替的旧值会标「旧值」' : ''
    return '他问的是 ' + (scope.label || fmtDay(scope.asOf)) + '：按那天的有效区间看' + oldHint + '。'
  }
  if (k === 'past') {
    return '他问的是「当时」：旧值可以出来，但会标「旧值/已接替」，别把旧值当现在；没有上下文不替他猜具体日期。'
  }
  if (k === 'before') return '他问的是「' + (scope.label || '之前') + '」：按基准之前有效的版本看，旧值会标出来。'
  if (k === 'after') return '他问的是「' + (scope.label || '之后') + '」：按基准之后有效的版本看，旧值会标出来。'
  if (k === 'since') return '他问的是「至今」：按现在仍有效的版本看。'
  if (k === 'range' && scope.fuzzy) return '他问的是「' + scope.label + '」：大跨度只当参考，不硬卡；落在窗口里的排前面。'
  if (k === 'range') return '他问的是「' + scope.label + '」：按区间重叠看；窗口里有效的旧值会标「旧值」，窗口末尾仍有效的排前面。'
  return ''
}

/** 便于测试/审计：只列命中的时间词和结果。 */
export function explainTemporal(query, opts = {}) {
  const s = parseTemporal(query, opts)
  return {
    query: String(query || ''),
    active: s.active,
    kind: s.kind,
    label: s.label,
    evidence: s.evidence,
    asOf: s.asOf ? fmtDateTime(s.asOf) : null,
    from: s.from ? fmtDateTime(s.from) : null,
    to: s.to ? fmtDateTime(s.to) : null,
    fuzzy: s.fuzzy,
    soft: s.soft,
    needContext: s.needContext,
    allowOld: s.allowOld,
    filterExpired: s.filterExpired,
    rest: s.rest,
  }
}

export default { parseTemporal, explainTemporal, cardTimeFit, scopeFromArgs, parseDateBound, resolveAnchor, temporalNote, isTemporalOn }
