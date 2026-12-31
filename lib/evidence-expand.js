/**
 * 旁路证据层（H22 / T-P1-07）
 * ========================
 * 只追加、不改原 top10/排序/答法。纯函数、只读、无 IO、无写盘、无新索引。
 *
 * 解决什么：
 *   多值/并列/时间锚/引文/多跳问句，主链路里常被「单值词闸」或「词面零交集」拦掉目标卡
 *   （hard32 的 #942/#973/#130/#978 等）。这里在**原展示已经排好之后**，按结构信号做几条
 *   旁路证据通道，把命中的未展示卡追加到列表末尾（不挤原 top10）。
 *
 * 五条通道（都读全库 active points；不用 query 之外的关键词，不按题号/卡号/query 硬编码）：
 *   C1  短引号 A/B 共现：问句里 “咱俩/我们” 这类引号内 A/B 拆开，要求同一张卡同时命中 A、B。
 *   C3  显式日期 + 时段 + 同日回指：问“11 月 7 日晚上…之前，那天凌晨…” → 取同日、时段内、
 *       且在锚时刻之前的卡（时段狭窄时只取该时段）。
 *   C4a 分句桥：问句含“后来/落成”时，取后半句做一次全库二字组 IDF 支持；只有后半句支持够强、
 *       且明显领先下一张未展示候选，才追加 1 张。
 *   C4b 锚词桥：“前提”类多跳 → 从原展示前 3 张锚卡的标题/别名/实体抽 df≤3 的罕见短语
 *       （短语不在问句里），把命中该短语、且未展示的卡追加 1 张（同一短语命中多张新卡时不补）。
 *   C5  成数归一：“九成五→95% / 九成二五→92.5%”，在 df≤5 的卡里找同时命中问句稀有二字组的卡；
 *       只在多值/并列口气（或 ≥2 个成数）时触发，避免单值“这是哪件事”被多塞卡。
 *
 * 安全闸：
 *   - 只对个人记忆库（≥50 张 active）→ 外来文档库/T2 不触发；
 *   - 只对问句触发；
 *   - **默认只给原展示已满 limit 的问句追加**（短列表追加会进 top10，违背“原 top10 不动”）；
 *     `C2_EVIDENCE_SHORT=1` 才允许短列表追加（默认关）；
 *   - 追加位置在原 `_picked` 末尾（含稀有词补卡/组合锁之后），原顺序完全保留；
 *   - 不是 dead/archived/quarantined；当前态问句跳过 supersededBy / 承诺了结卡；
 *   - 每条上限 maxExtras（默认 2）。
 *
 * 开关：
 *   C2_EVIDENCE_EXPAND=on|shadow|0  默认 on；0/off 回退（等于没这层）；shadow 只审计不追加；
 *   C2_EVIDENCE_MAX=2               每题最多追加几张（夹 1–4）；0 等同关；
 *   C2_EVIDENCE_SHORT=0             1 才允许给短列表（<limit）追加；
 *   C2_EVIDENCE_DEBUG=1             审计里带候选/去重明细。
 */

export function evidenceExpandConfig(env = process.env) {
  const raw = String((env && env.C2_EVIDENCE_EXPAND) ?? '').trim().toLowerCase()
  const mode = (raw === '0' || raw === 'off' || raw === 'false') ? 'off' : (raw === 'shadow' ? 'shadow' : 'on')
  const capRaw = Number((env && env.C2_EVIDENCE_MAX) ?? 2)
  const maxExtras = !Number.isFinite(capRaw) || capRaw < 0 ? 0 : Math.max(1, Math.min(4, Math.floor(capRaw)))
  const shortAppend = String((env && env.C2_EVIDENCE_SHORT) ?? '0') === '1'
  const debug = String((env && env.C2_EVIDENCE_DEBUG) ?? '') === '1'
  return { mode, maxExtras, shortAppend, debug }
}

const STOP_BIGRAMS = new Set([
  '什么', '哪个', '哪些', '哪件', '哪一', '怎么', '多少', '几件', '三件', '两件', '那两', '那三', '那件', '那晚', '那天', '当天',
  '晚上', '凌晨', '深夜', '时候', '后来', '现在', '之前', '以前', '以后', '之后', '当时', '是不是', '有没有', '没有', '我们',
  '你当', '他当', '为啥', '为什么', '几点', '先后', '排序', '顺序', '各是', '那场', '这场', '哪几', '连着', '答应', '承诺',
  '是哪', '这个', '那个', '一件', '件事', '还记', '记得', '记不', '几个', '了什', '么的', '是不', '不是', '一个', '一下',
  '一次', '这条', '那条', '么规', '哪句', '哪回', '有回', '这两', '同时', '问题', '东西', '地方', '情况', '还是', '然后',
  '结果', '到底', '如果', '要是', '自己', '他们', '你们', '咱们', '是谁', '出来', '来的', '这些', '成了', '成的',
])

const STOP_PHRASE = new Set(['他答应', '大肥鱼', '成了之后', '之后', '第一件', '第一时', '时候', '那个', '这个', '什么', '怎么'])
const RESOLVE_RE = /兑现|作罢|了结|结果|后来|完成|办完/
const OLDQ_RE = /以前|之前|旧|当时|改口|更正|原来/

export function isEvidenceAsk(query) {
  return /[?？]|哪|几|谁|吗|怎么|时候|为什么|多少|是否|有没有|先后|几点|哪天|哪件|哪个|哪句|哪回/.test(String(query || ''))
}

function textOf(p) {
  return String(p.title || '') + ' ' + String(p.text || '') + ' ' + String(p.alias || '') + ' ' + String(p.said || '')
}
function usable(p, q) {
  if (!p || p.dead || p.archived || p.quarantined) return false
  if (p.promiseRef && !RESOLVE_RE.test(String(q || ''))) return false
  if (Number(p.supersededBy) > 0 && !OLDQ_RE.test(String(q || ''))) return false
  return true
}
function cjkBigrams(s, stop = STOP_BIGRAMS) {
  const out = new Set()
  for (const seg of String(s || '').match(/[\u4e00-\u9fff]+/g) || []) {
    for (let i = 0; i + 1 < seg.length; i++) {
      const g = seg.slice(i, i + 2)
      if (!stop.has(g)) out.add(g)
    }
  }
  return [...out]
}
function queryBigrams(q) {
  const out = new Set()
  for (const seg of String(q || '').match(/[\u4e00-\u9fff]+/g) || []) {
    for (let i = 0; i + 1 < seg.length; i++) {
      const g = seg.slice(i, i + 2)
      if (!STOP_BIGRAMS.has(g)) out.add(g)
    }
  }
  for (const m of String(q || '').matchAll(/[A-Za-z][A-Za-z0-9._-]{2,}/g)) out.add('w:' + m[0].toLowerCase())
  for (const m of String(q || '').matchAll(/\d{3,4}/g)) out.add('n:' + m[0])
  return out
}
function dfOf(points, term) {
  let n = 0
  for (const p of points) if (textOf(p).includes(term)) n++
  return n
}
function localDate(ms) {
  const d = new Date(Number(ms))
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
}
function localHour(ms) { return new Date(Number(ms)).getHours() }
function localHM(ms) {
  const d = new Date(Number(ms))
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0')
}
function rankSupport(t, qb) {
  let sup = 0
  let rare = 0
  for (const g of qb) {
    if (g.startsWith('w:') || g.startsWith('n:')) continue
    if (!t.includes(g)) continue
    sup++
    if (dfOfCache(g) <= 10) rare++
  }
  return { sup, rare }
}
/* 支持度用到的 df 全库缓存（单次 expand 内复用） */
let _dfCache = null
let _dfCachePts = null
function dfOfCache(term) {
  if (!_dfCache || _dfCachePts !== _curPts) { _dfCache = new Map(); _dfCachePts = _curPts }
  if (!_dfCache.has(term)) {
    let n = 0
    const texts = _curTexts || []
    for (const t of texts) if (t.includes(term)) n++
    _dfCache.set(term, n)
  }
  return _dfCache.get(term)
}
let _curPts = null
let _curTexts = null

/* ---------------- C1：短引号 A/B 共现 ---------------- */
function channelC1(q, active, display, qb) {
  const out = []
  const quotes = []
  for (const m of String(q).matchAll(/[“「"']([^”」"']{2,40})[”」"']/g)) quotes.push(m[1])
  for (const raw of quotes) {
    if (!/[\/／]|或/.test(raw)) continue
    const parts = raw.split(/[\/／]|或/)
      .map((x) => x.replace(/[\s，。、；：""''（）()]/g, ''))
      .filter((x) => x.length >= 2 && x.length <= 4)
    if (parts.length < 2) continue
    for (const p of active) {
      if (display.has(Number(p.id))) continue
      const t = textOf(p)
      if (!parts.every((w) => t.includes(w))) continue
      const { sup, rare } = rankSupport(t, qb)
      out.push({ p, via: 'C1', why: ['旁路证据·引文共现(' + parts.join('+') + ')'], score: 0.90 + Math.min(0.05, sup * 0.01), sup, rare })
    }
  }
  return out
}

/* ---------------- C5：成数归一 ---------------- */
const CN = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 }
export function chengPercents(q) {
  const out = []
  for (const m of String(q || '').matchAll(/([一二三四五六七八九十两])\s*成\s*([一二三四五六七八九]{0,2}|[0-9]{1,2})?/g)) {
    const base = CN[m[1]]
    if (!base) continue
    let val = base * 10
    const suf = m[2] || ''
    if (suf) {
      if (/^[0-9]+$/.test(suf)) val = base * 10 + Number(suf) * (suf.length === 1 ? 1 : 0.1)
      else if (suf.length === 1) val = base * 10 + (CN[suf] ?? 0)
      else if (suf.length === 2) val = base * 10 + (CN[suf[0]] ?? 0) + (CN[suf[1]] ?? 0) * 0.1
    }
    const pct = (Number.isInteger(val) ? String(val) : String(Math.round(val * 10) / 10)) + '%'
    if (!out.includes(pct)) out.push(pct)
  }
  return out
}
function channelC5(q, active, display, qb) {
  const out = []
  const pcts = chengPercents(q)
  if (!pcts.length) return out
  // 多值/并列口气：两个以上成数，或明确并列/逐项问法；单值「这是哪件事」不触发。
  const multiQ = /分别|各自|各是|各多少|一边.{0,12}一边|哪个算数|这些数|两(?:个|件|种|条|位)|三(?:个|件|种|条|位)/.test(String(q || ''))
  if (!multiQ && pcts.length < 2) return out
  for (const pct of pcts) {
    const cards = active.filter((p) => textOf(p).includes(pct))
    if (!cards.length || cards.length > 5) continue
    for (const p of cards) {
      if (display.has(Number(p.id))) continue
      const t = textOf(p)
      const { sup, rare } = rankSupport(t, qb)
      if (sup < 1 || rare < 1) continue
      out.push({ p, via: 'C5', why: ['旁路证据·成数归一(' + pct + ')'], score: 0.95 + Math.min(0.04, sup * 0.01), sup, rare })
    }
  }
  return out
}

/* ---------------- C3：显式日期 + 时段 + 同日回指 ---------------- */
function channelC3(q, active, display) {
  const out = []
  const s = String(q || '')
  let date = ''
  let m = s.match(/(20\d{2})\s*[-年]\s*(\d{1,2})\s*[-月]\s*(\d{1,2})\s*日?/)
  if (m) date = `${m[1]}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`
  if (!date) {
    m = s.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*日/)
    if (m) date = `${new Date().getFullYear()}-${String(m[1]).padStart(2, '0')}-${String(m[2]).padStart(2, '0')}`
  }
  if (!date) return out
  if (!/之前|那天|那晚|当晚|当天/.test(s)) return out
  if (!/凌晨|早上|上午|中午|下午|傍晚|晚上|深夜|夜里/.test(s)) return out
  const day = active.filter((p) => localDate(p.born) === date)
  if (!day.length) return out
  let pick = day
  if (/凌晨/.test(s)) {
    const early = day.filter((p) => localHour(p.born) < 6)
    if (early.length) pick = early
  }
  if (day.length > 12) pick = day.slice(0, 3)
  for (const p of pick) {
    if (display.has(Number(p.id))) continue
    out.push({ p, via: 'C3', why: ['旁路证据·同日(' + date + ' ' + localHM(p.born) + ')'], score: 0.72 + Math.min(0.05, (Number(p.imp) || 0.5) * 0.03), sup: 0, rare: 0 })
  }
  return out
}

/* ---------------- C4a：分句桥（后来/落成） ---------------- */
function clauseScore(clause, points) {
  const bigs = cjkBigrams(clause)
  if (bigs.length < 2) return []
  const df = new Map()
  for (const g of bigs) df.set(g, 0)
  for (const p of points) {
    const t = textOf(p)
    for (const g of bigs) if (t.includes(g)) df.set(g, df.get(g) + 1)
  }
  const N = points.length
  const kept = bigs.filter((g) => df.get(g) > 0 && df.get(g) <= Math.max(3, N * 0.25))
  if (kept.length < 2) return []
  const w = new Map(kept.map((g) => [g, Math.log(1 + N / (1 + df.get(g)))]))
  const total = kept.reduce((s, g) => s + w.get(g), 0) || 1
  const ranked = []
  for (const p of points) {
    const t = textOf(p)
    let sc = 0
    let hit = 0
    for (const g of kept) if (t.includes(g)) { sc += w.get(g); hit++ }
    if (hit < 2) continue
    ranked.push({ p, sc: sc / total, hit })
  }
  ranked.sort((a, b) => b.sc - a.sc || b.hit - a.hit || Number(a.p.id) - Number(b.p.id))
  return ranked
}
function channelC4a(q, active, display) {
  const out = []
  const s = String(q || '')
  let clause = ''
  const i = s.lastIndexOf('后来')
  if (i >= 0) clause = s.slice(i + 2)
  else if (s.includes('落成')) clause = s
  if (!clause) return out
  clause = clause.replace(/^[\s，。？！、；：——]+|[\s，。？！、；：]+$/g, '')
  if ([...clause].length < 4) return out
  const ranked = clauseScore(clause, active)
  if (!ranked.length) return out
  const top = ranked[0]
  // 头名已经在展示里就不补（避免把已经答对的问题再塞噪声）
  if (display.has(Number(top.p.id))) return out
  // 收紧：后半句至少 3 个有效二字组命中、支持度够高、且明显领先下一个“未展示”候选
  if (top.hit < 3 || top.sc < 0.35) return out
  const nextNew = ranked.find((x) => !display.has(Number(x.p.id)) && Number(x.p.id) !== Number(top.p.id))
  if (nextNew && (top.sc - nextNew.sc) < 0.05) return out
  out.push({ p: top.p, via: 'C4a', why: ['旁路证据·后半句支持 ' + top.hit + ' 词'], score: 0.85 + Math.min(0.05, top.sc), sup: top.hit, rare: 0 })
  return out
}

/* ---------------- C4b：锚词桥（前提类多跳） ---------------- */
function channelC4b(q, active, display, pickedPts) {
  const out = []
  const s = String(q || '')
  if (!/前提/.test(s)) return out
  const anchors = (pickedPts || []).slice(0, 3)
  if (!anchors.length) return out
  const N = active.length
  const phrases = new Map()
  const texts = _curTexts || active.map(textOf)
  const dfMemo = new Map()
  const dfMemoOf = (ph) => {
    if (dfMemo.has(ph)) return dfMemo.get(ph)
    let n = 0
    for (const t of texts) if (t.includes(ph)) n++
    dfMemo.set(ph, n)
    return n
  }
  for (const a of anchors) {
    const src = String(a.title || '') + ' ' + String((a.entities || []).join(' ')) + ' ' + String(a.alias || '')
    for (const seg of src.match(/[\u4e00-\u9fff]{4,}/g) || []) {
      for (let len = 6; len >= 4; len--) {
        for (let i = 0; i + len <= seg.length; i++) {
          const ph = seg.slice(i, i + len)
          if (s.includes(ph) || STOP_PHRASE.has(ph)) continue
          const df = dfMemoOf(ph)
          if (df < 1 || df > 3) continue
          const score = len * Math.log(1 + N / (1 + df))
          if (!phrases.has(ph) || phrases.get(ph).score < score) phrases.set(ph, { ph, df, score })
        }
      }
    }
  }
  const ranked = [...phrases.values()].sort((a, b) => b.score - a.score)
  for (const { ph, df } of ranked) {
    const cands = active.filter((p) => textOf(p).includes(ph) && !display.has(Number(p.id)))
    if (!cands.length) continue
    // 同一短语命中多张新卡时不乱补（除非只有 1 张）
    if (cands.length > 1) continue
    out.push({ p: cands[0], via: 'C4b', why: ['旁路证据·锚词(' + ph + ')'], score: 0.84, sup: 0, rare: 0 })
    break
  }
  return out
}

/**
 * 纯函数：给定问句、当前已展示 id、全库 points、当前展示卡（给锚词桥用），返回要追加的证据卡。
 * 不修改入参；调用方负责把 extras 追加到展示列表末尾。
 * @returns {{extras: Array<{p:object, via:string, why:string[], score:number}>, debug: object, ms: number}}
 */
export function expandEvidence({ query, pickedIds = [], points = [], pickedPoints = null, opts = {} } = {}) {
  const t0 = Date.now()
  const q = String(query || '')
  const debug = { channels: {}, dropped: [], triggered: false }
  const cfg = evidenceExpandConfig()
  const maxExtras = opts.maxExtras == null ? cfg.maxExtras : Math.max(0, Math.min(4, Math.floor(Number(opts.maxExtras) || 0)))
  const shortAppend = opts.shortAppend == null ? cfg.shortAppend : !!opts.shortAppend
  const limit = Math.max(1, Number(opts.limit) || 10)
  const display = new Set((pickedIds || []).map(Number))
  if (maxExtras <= 0) { debug.dropped.push('maxExtras=0'); return { extras: [], debug, ms: Date.now() - t0 } }
  if (!isEvidenceAsk(q)) { debug.dropped.push('not-ask'); return { extras: [], debug, ms: Date.now() - t0 } }
  if (!pickedIds || pickedIds.length < limit) {
    if (!shortAppend) { debug.dropped.push('short-list'); return { extras: [], debug, ms: Date.now() - t0 } }
  }
  const all = Array.isArray(points) ? points : []
  _curPts = all
  _curTexts = all.map(textOf)
  _dfCache = null
  const active = all.filter((p) => usable(p, q))
  if (active.length < 50) { debug.dropped.push('too-small'); return { extras: [], debug, ms: Date.now() - t0 } }
  const qb = queryBigrams(q)
  const pickedPts = Array.isArray(pickedPoints) ? pickedPoints : []
  const channels = {
    C1: channelC1(q, active, display, qb),
    C3: channelC3(q, active, display),
    C4a: channelC4a(q, active, display),
    C4b: channelC4b(q, active, display, pickedPts),
    C5: channelC5(q, active, display, qb),
  }
  const extras = []
  const seen = new Set()
  for (const [name, list] of Object.entries(channels)) {
    debug.channels[name] = list.length
    if (list.length) debug.triggered = true
    for (const x of list) {
      const id = Number(x.p && x.p.id)
      if (!id || seen.has(id) || display.has(id)) continue
      seen.add(id)
      extras.push(x)
    }
  }
  extras.sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0) || Number(a.p.id) - Number(b.p.id))
  const kept = extras.slice(0, maxExtras)
  if (extras.length > kept.length) debug.dropped.push('cap:' + (extras.length - kept.length))
  return { extras: kept, debug, ms: Date.now() - t0 }
}

export default { evidenceExpandConfig, expandEvidence, isEvidenceAsk, chengPercents }
