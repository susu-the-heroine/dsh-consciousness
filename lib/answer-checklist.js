/**
 * H279/H284（T-P1-08）· 事实槽位/必答清单
 * =====================================
 * 列表/计数题：只从**与问句同题**的候选里抽「可列项」+ 计数锚点，注入一段必答清单——
 * 逐项列齐、别报单一总数、旧值不冒充现在、没记到的明说缺。
 * H284（独立复核 #1）：不再全海扫；不把另一张卡的项串进来；否定句不抽；待复核/已失效卡不抽。
 */
import { isListRangeQuestion } from './assertions.js'

const COUNT_RE = /(?:多少|几个|几条|几种|几件|几轮|几段|几次|几项|几样|几位|几家|几座|几招|几步)/
const LEAD_RE = /^(?:他|她|我|你|平时|一般|通常|主要|最|还|也|就|都|会|能|喜欢|爱|常|经常|偏爱|包括|有|是|去|吃|喝|玩|看|用|买|做|和|与|跟|以及|还有|比如说|比如|例如|像)+/
const STOP_ITEM = /^(?:什么|哪些|哪几|东西|别的|其他|其他东西|这些|那些|之类|等等|之类的|这样的|一样|一下|一点|一些|很多|不少|几次|几个|几天)$/
const NEG_RE = /(?:不|没|别|不再)(?:喜欢|爱|吃|喝|去|常|怎么|太|再)|讨厌|从不|忌口|不吃|不喝|不想/
const STOP_PHRASE_RE = /什么|哪些|哪几个|哪几|几个|多少|怎么|为什么|为啥|他|她|我|你|的|了|吗|呢|是|有|在|都|会|能|和|与|跟|这|那|个|些|平时|一般|通常|经常|要|想|请问|一下|说说|告诉|知道|哪|谁|几|种|条|件|位|次|样|轮|段|座|家|项/g

function cleanItem(x) {
  let s = String(x || '').trim().replace(/^[-*•·\d.、)）\s]+/, '').replace(/^[「『“"']+|[」』”"']+$/g, '').trim()
  s = s.replace(LEAD_RE, '').trim()
  return s
}

/** 问句内容词：优先二元组（喜欢/欢吃/城市…），退到单字才用单字；用来把候选缩到同题卡。 */
export function queryTokens(query) {
  const q = String(query || '').replace(/[，。！？!?、；;：:（）()「」“”"'\s]/g, '')
  let core = q.replace(STOP_PHRASE_RE, '')
  // H496：泛化引导词（喜欢/爱/平时/常…）不当同题主词——「喜欢喝什么」和「喜欢吃」不能靠“喜欢”沾上；
  // 剥掉后把具体动词/名词（喝/吃/运动/城市）当主词；剥空了保留原 core（如只问「喜欢什么」）。
  const stripped = core.replace(/^(?:他|她|我|你|平时|一般|通常|主要|最|还|也|就|都|会|能|喜欢|爱|常|经常|偏爱)+/, '')
  if (stripped.length) core = stripped
  const src = core.length ? core : q
  const bi = new Set(); const chars = new Set()
  for (const ch of src) if (/[\u4e00-\u9fffA-Za-z0-9]/.test(ch)) chars.add(ch)
  for (let i = 0; i < src.length - 1; i++) {
    const a = src[i], b = src[i + 1]
    if (/[\u4e00-\u9fffA-Za-z0-9]/.test(a) && /[\u4e00-\u9fffA-Za-z0-9]/.test(b)) bi.add(a + b)
  }
  // 版本号/小数串（0.3.0、1.2）整串当一个词：问「0.3.0 什么状态」能靠标题里的版本号对上同题卡。
  for (const m of String(query || '').matchAll(/\b\d+(?:\.\d+){1,3}\b/g)) bi.add(m[0])
  return bi.size ? [...bi, ...chars] : [...chars]
}

function usable(p, now = Date.now()) {
  if (!p || p.dead || p.archived || p.supersededBy || p.quarantined || p.needsReview) return false
  if (p.validUntil && Number(p.validUntil) > 0 && Number(p.validUntil) < now) return false
  return true
}

export function relevantCards(query, cards, { now = Date.now(), relax = false } = {}) {
  const list = (Array.isArray(cards) ? cards : []).filter((p) => usable(p, now))
  const toks = queryTokens(query)
  if (!toks.length) return list
  const bi = toks.filter((x) => x.length > 1)
  const single = toks.filter((x) => x.length === 1)
  const strong = bi.length ? bi : single
  // H286：不能「沾一个字就整张卡算同题」——二元组命中标题，或全文命中 ≥2 个；单字只认标题命中
  return list.filter((p) => {
    const title = String(p.title || '')
    const all = title + ' ' + String(p.text || '')
    if (strong.some((x) => title.includes(x))) return true
    if (bi.length) return bi.filter((x) => all.includes(x)).length >= 2
    // relax（工具路径可开）：单字主词允许「喜欢/爱/常…+该动词」的正文命中（如「喜欢喝美式咖啡」标题没写喝）；
    // 默认关，保证 H458 快路径逐字段一致。
    if (relax && single.length) {
      return single.some((x) => new RegExp('(?:喜欢|爱|常|经常|平时|一般|通常|偏爱)[^。；，]{0,3}' + x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).test(all))
    }
    return false
  })
}

/** 从候选卡里抽可列项（只认与问句同题、未归档/未失效/未改口/未隔离/未待复核的卡；否定句不抽）。 */
export function extractItems(cards, { max = 10, query = '', relax = false } = {}) {
  const out = []
  const seen = new Set()
  const add = (raw) => {
    let s = cleanItem(raw)
    // relax（工具路径）：去掉「分别是/分别为/如下」这类引导；默认关，H458 快路径口径不变。
    if (relax) s = s.replace(/^(?:分别是|分别为|如下|包括|包括有|具体有|有)[：:，,\s]*/, '').trim()
    if ([...s].length < 1 || [...s].length > 16 || STOP_ITEM.test(s)) return
    if (seen.has(s)) return
    seen.add(s); out.push(s)
  }
  const pool = query ? relevantCards(query, cards, { relax }) : (Array.isArray(cards) ? cards : []).filter((p) => usable(p))
  for (const p of pool) {
    const text = String(p.text || p.title || '')
    const segs = text.split(/[。！？!?；;\n]+/).map((x) => x.trim()).filter(Boolean)
    const qtsAll = query ? queryTokens(query) : []
    const _bi = qtsAll.filter((x) => x.length > 1)
    const qts = _bi.length ? _bi : qtsAll
    for (const seg of segs) {
      if (NEG_RE.test(seg)) continue // 否定句/忌口不抽成"喜欢/做过"
      if (!relax && qts.length && !qts.some((x) => seg.includes(x))) continue // 只抽跟问句同题的短句
      const ci = seg.search(/[:：]/)
      if (ci >= 0) {
        // 「去了 3 个城市：济南、青岛、烟台」——冒号右边才是列项
        const body = seg.slice(ci + 1)
        for (const part of body.split(/[、,，和与及]/)) add(part)
      } else if (seg.includes('、')) {
        const body = seg.replace(/^.*?(?:喜欢|爱吃|爱喝|爱|包括|主要有|有|是|去|吃|喝|玩|看|用|买|做)[:：]?/, '')
        for (const part of body.split(/[、,，]/)) add(part)
      } else if (seg.includes('和') && /(?:喜欢|包括|有|去|吃|喝|玩|看|用|买|做)/.test(seg)) {
        const m = seg.match(/(?:喜欢|爱吃|爱喝|爱|包括|主要有|有|是|去|吃|喝|玩|看|用|买|做)[:：]?(.+)$/)
        if (m) for (const part of m[1].split(/[和与及]/)) add(part)
      } else if (relax) {
        // 单个偏好短句：「他喜欢喝美式咖啡」「他平时爱吃火锅」——同题卡已过 topic 闸，可直接落一项。
        const m = seg.match(/^(?:他|她|我|你)?(?:平时|一般|通常)?(?:最|还|也)?(?:喜欢|爱|常|经常|偏爱)(?:吃|喝|玩|看|用|买|做|去)?(.{1,16})$/)
        if (m) add(m[1])
      }
    }
    if (out.length >= max) break
  }
  return out.slice(0, max)
}

/** 计数锚点：只从同题卡里找「3 个/三条/两样」这种明确数字。 */
export function countAnchor(cards, { query = '', relax = false } = {}) {
  const pool = query ? relevantCards(query, cards, { relax }) : (Array.isArray(cards) ? cards : []).filter((p) => usable(p))
  for (const p of pool) {
    const m = String(p.text || '').match(/(\d+|[一二两三四五六七八九十]+)\s*(?:个|条|种|件|位|次|样|轮|段|座|家|项)/)
    if (m) {
      const raw = m[1]
      const n = /^\d+$/.test(raw) ? Number(raw) : ({ 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 }[raw] || 0)
      if (n > 0) return n
    }
  }
  return 0
}

/** 组装必答清单；不是列表/计数题就返回 null（零改动）。 */
export function buildChecklist({ query, cards, relax = false } = {}) {
  const q = String(query || '')
  if (!isListRangeQuestion(q) && !COUNT_RE.test(q)) return null
  const isCount = COUNT_RE.test(q)
  const items = extractItems(cards, { query: q, relax })
  const anchor = isCount ? countAnchor(cards, { query: q, relax }) : 0
  const count = anchor || items.length
  const missing = items.length === 0
  const lines = ['【必答清单】']
  if (isCount) lines.push('· 问的是数量：总数 ' + (count || '没记到') + (anchor ? '（卡里写了数）' : (items.length ? '（按列项数）' : '')) + '；逐项列齐，别只报一个总数。')
  else lines.push('· 问的是列表：把记得的项逐项列齐' + (items.length ? '（' + items.length + ' 项）' : '') + '，别只报一个总数。')
  if (items.length) lines.push('· 逐项：' + items.join(' / '))
  else lines.push('· 缺项：没记到可列项就直接说没记到，别补、别猜。')
  lines.push('· 旧值不冒充现在（改过口的以新卡为准）；没记到的项明说缺。')
  return { need: isCount ? 'count' : 'list', count, anchor, items, missing, line: lines.join('\n') }
}
