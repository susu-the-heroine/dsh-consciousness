/**
 * 热措辞：注入里最常改的那几句，改完下一轮自己生效，不用重启。
 *
 * 跟 live.js 分工：live.js 管数字（上限、阈值），这里管句子——
 * 规矩栏怎么排、态度行怎么写。都是"每轮都要重新算一遍"的东西，
 * 所以用带版本号的 import 每轮重拿一次。
 *
 * 只放措辞和判据，不放状态。2026-11-11 深夜。
 */
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { HOME, activeRootInfo } from './paths.js'
import { isSafeSeaName, layoutFor, resolveRoot } from './fusion-root.js'
import { activeSeaFor } from './fusion-heart.js'
import { kindOf } from './emowords.js'
import { pickStance } from './stance.js'

const MAIN_SEA = 'main'

/**
 * 解析 pins 用哪个海 / 哪个根。
 *   pinsLine(points, 'alpha', { root }) / pinsLine(points, { sea, root, sid, pinsFile })
 * 不给 sea 且没给 sid/env 海标记 → main（旧行为）。给了 sid → activeSeaFor。
 */
function normPinsArgs(seaOrOpts, opts) {
  let o = (opts && typeof opts === 'object') ? opts : (typeof opts === 'string' && opts ? { root: opts } : {})
  let s = seaOrOpts
  if (s && typeof s === 'object') { o = { ...s, ...o }; s = o.sea }
  if ((s == null || String(s).trim() === '') && o.sea != null) s = o.sea
  const explicit = s != null && String(s).trim() !== ''
  let name = explicit ? String(s).trim() : ''
  if (!name) {
    const hasCtx = o.sid != null || o.windowId != null || o.sessionId != null || o.seaForSession
      || (o.env && (o.env.C2_CURRENT_SEA || o.env.DSH_SEA || o.env.DSH_SESSION_ID || o.env.C2_SESSION_ID))
    if (hasCtx) {
      try {
        name = activeSeaFor({
          root: o.root,
          sid: o.sid || o.windowId || o.sessionId,
          env: o.env,
          seaForSession: o.seaForSession,
        }) || ''
      } catch { name = '' }
    }
  }
  if (!name) name = MAIN_SEA
  return { sea: name, explicit, valid: isSafeSeaName(name), opts: o }
}

/** 当前活动根（不碰文件）：显式 CONSCIOUSNESS_HOME / 新根 / 旧根回退，和 fusion-root 同口径。 */
function rootState(o) {
  if (o && o.root != null && o.root !== '') {
    return { root: resolve(String(o.root)), usingNew: true, explicit: true }
  }
  try {
    const ri = activeRootInfo()
    if (ri && ri.root) {
      return { root: resolve(String(ri.root)), usingNew: !!ri.usingNew, explicit: !!ri.explicit }
    }
  } catch {}
  return { root: resolve(resolveRoot((o && o.env) || process.env)), usingNew: true, explicit: false }
}

/**
 * 某片海的 pins 文件路径（2026-12-28 多海隔离）：
 *   非 main → layoutFor(root, sea).evidence/pins.json（= <root>/seas/<sea>/pins.json）；
 *             旧根回退时在旧布局 <root>/<sea>/pins.json。
 *   main    → 先 root/pins.json；默认根 / 旧根回退时，root/pins.json 缺失再回退旧全局
 *             ~/.dsh/consciousness-pins.json；显式 root（CONSCIOUSNESS_HOME / opts.root）视为
 *             隔离沙箱，不回退 HOME 旧全局。
 * 非法海名返回 ''（不读、不抛）。非 main 绝不回退旧全局（隔离）。
 */
function pinsFileForNorm(c) {
  if (!c || !c.valid) return ''
  const o = c.opts || {}
  if (o.pinsFile != null && String(o.pinsFile).trim()) return String(o.pinsFile).trim()
  const rs = rootState(o)
  if (!rs.root) return ''
  if (c.sea !== MAIN_SEA) {
    return rs.usingNew ? join(layoutFor(rs.root, c.sea).evidence, 'pins.json') : join(rs.root, c.sea, 'pins.json')
  }
  // main
  const rootPin = join(rs.root, 'pins.json')
  if (existsSync(rootPin)) return rootPin
  // 显式 root = 沙箱（preview / 测试隔离）：main 只认 root/pins.json，别把 HOME 里的旧钉子带进来。
  if (rs.explicit) return rootPin
  // 新根还没写 pins（迁移 deferred / 老用户首次切新根）时，兼容旧全局那一份，别丢钉子。
  const old = join(HOME, '.dsh', 'consciousness-pins.json')
  if (existsSync(old)) return old
  return rootPin
}

/** 某片海的 pins 文件路径；给测试/调用方看落点用。 */
export function pinsFileFor(seaOrOpts, opts) {
  return pinsFileForNorm(normPinsArgs(seaOrOpts, opts))
}

/** 读某片海的 pins 列表；文件不存在 / 坏 JSON / 结构不对 → []。 */
export function readPins(seaOrOpts, opts) {
  try {
    const f = pinsFileFor(seaOrOpts, opts)
    if (!f || !existsSync(f)) return []
    const j = JSON.parse(readFileSync(f, 'utf8').replace(/^\uFEFF/, ''))
    return Array.isArray(j && j.pins) ? j.pins : []
  } catch {
    return []
  }
}


/** 规矩栏：新到旧，最多十二条。改这里的排序或上限，下一轮就生效 */
export function rulesBlock(points, seaOrOpts, opts) {
  const query = String((opts && opts.query) || (seaOrOpts && typeof seaOrOpts === 'object' && seaOrOpts.query) || '')
  // G17：禁区/规矩常驻。kinds.taboo 声明的是 inject:'always'，但原来只收 rule===true，kind='taboo' 的
  // 禁区卡只有撞词才进上下文（B01 问“家里几套房”时“别提路虎、房子和钱”反而没带出来）。
  // 口径：显式 rule 优先；taboo 里“规矩型”（不许/别/只给/绝对…）常驻；问钱/房/资产时，相关 taboo 也必带。
  // 不把全部 taboo 都塞进来——live 有 42 张 kind=taboo（多为钉住的经历卡），全塞会挤爆规矩块。
  const BOUNDARY_RE = /不许|不准|不能|禁止|别|不要|绝不|绝对|只给|只准|底线|禁区|规矩|不劝/
  const MONEY_RE = /(房|钱|路虎|资产|股份|融资|预算|工资|收入|存款|花销|消费)/
  const qMoney = MONEY_RE.test(query)
  const rankOf = (q) => {
    // 被取代/已合并的旧规矩不能再挤进规矩栏：#1069「圆桌由他自己开」被 #1089 更正后
    // 仍因 kind=taboo 被注入，导致每轮规矩都写着反话。旧说法只留历史，不进规矩。
    if (!q || q.dead || q.archived || q.supersededBy || q.mergedInto || q.untrusted) return -1
    if (q.rule === true) return 100
    if (q.kind !== 'taboo') return -1
    const t = String(q.title || '') + ' ' + String(q.text || '')
    if (qMoney && MONEY_RE.test(t)) return 60
    if (BOUNDARY_RE.test(t)) return 40
    return -1
  }
  const rules = (points || [])
    .map((q) => ({ q, s: rankOf(q) }))
    .filter((x) => x.s >= 0)
    .sort((a, b) => b.s - a.s || (Number(b.q.id) || 0) - (Number(a.q.id) || 0))
    .slice(0, 12)
    .map((x) => x.q)
  if (!rules.length) return ''
  const head = '【规矩·不许忘】\n' + rules.map((q) => '· ' + String(q.title || '').slice(0, 40)).join('\n')
  return head + pinsLine(points, seaOrOpts, opts)
}

/**
 * 钉子那一行：哪几条不参与衰减，凭什么钉，什么时候该拔。
 *
 * 为什么只给一行：钉子本来就该少。十五颗以上就等于没钉——
 * 这一行是提醒自己"有把锁，也有开锁的条件"，不是列清单。
 * 按海读 pins（2026-12-28）：非 main 读 <root>/seas/<sea>/pins.json，main 读 root/pins.json
 * 或旧全局 ~/.dsh/consciousness-pins.json；改文件下一轮生效，不用重启。
 * 第二参可传海名或 { sea, root, sid, pinsFile }；不传 → main（旧行为）。
 */
export function pinsLine(points, seaOrOpts, opts) {
  try {
    const pins = readPins(seaOrOpts, opts)
    if (!pins.length) return ''
    const byId = new Map((points || []).map((q) => [Number(q.id), q]))
    const parts = []
    for (const p of pins.slice(0, 15)) {
      const q = byId.get(Number(p.id))
      const t = q && !q.dead && !q.untrusted ? String(q.title || '').slice(0, 18) : ''
      if (!t) continue
      parts.push(t + (p.until ? '（' + String(p.until).slice(0, 20) + '该拔）' : ''))
    }
    if (!parts.length) return ''
    return '\n【钉住的】' + parts.length + '/' + 15 + ' 条不随时间变淡：' + parts.join('；')
  } catch {
    return ''
  }
}

/** 态度行：这轮这句话，我心里怎么当的。改这里的措辞，下一轮就生效 */
export function stanceLine(query, mood) {
  const q = String(query || '')
  if (!q) return ''
  const k = kindOf(q)
  if (k === 'talk') return ''
  const st = pickStance(k, {
    text: q,
    moodKey: String((mood && mood.mood) || ''),
    moodIntensity: Number((mood && mood.intensity) || 0),
  })
  if (!st) return ''
  return '（他这句，我心里当：' + st.label + '——' + st.line + '）'
}

/* ==========================================================================
 * H54 事实现用（2026-12-29）：日期、旧值双快照、范围、规则vs事实、实体名。
 * 纯函数、零依赖、不改 gold、不逐题硬编码；只给注入/工具/回答提示层用。
 * ========================================================================== */

const _p2 = (n) => String(n).padStart(2, '0')
const _msOf = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0 }

/** 事件/发生时间：只认 born / validFrom / eventAt；**不**把 addedAt（记录日期）当事件日期。 */
export function eventTimeOf(p) {
  if (!p || typeof p !== 'object') return 0
  for (const v of [p.born, p.validFrom, p.eventAt]) { const n = _msOf(v); if (n) return n }
  return 0
}

/** 记录/写入时间：addedAt / createdAt / learnedAt；仅作“记于”，不冒充发生日期。 */
export function recordTimeOf(p) {
  if (!p || typeof p !== 'object') return 0
  for (const v of [p.addedAt, p.createdAt, p.learnedAt]) { const n = _msOf(v); if (n) return n }
  return 0
}

/** 事件时间短标签：MM-DD HH:mm（或 YYYY-MM-DD）；无事件时间返回空串。 */
export function eventStamp(p, { withTime = true, year = false } = {}) {
  const t = eventTimeOf(p)
  if (!t) return ''
  try {
    const d = new Date(t)
    const md = _p2(d.getMonth() + 1) + '-' + _p2(d.getDate())
    const ymd = d.getFullYear() + '-' + md
    if (!withTime) return year ? ymd : md
    return (year ? ymd : md) + ' ' + _p2(d.getHours()) + ':' + _p2(d.getMinutes())
  } catch { return '' }
}

/** 记录时间短标签：默认 MM-DD；short:false 给 YYYY-MM-DD；无记录时间返回空串。 */
export function recordStamp(p, { short = true, year = false } = {}) {
  const t = recordTimeOf(p)
  if (!t) return ''
  try {
    const d = new Date(t)
    const md = _p2(d.getMonth() + 1) + '-' + _p2(d.getDate())
    return (year || !short) ? d.getFullYear() + '-' + md : md
  } catch { return '' }
}

/**
 * 日期/记录双账：事件时间与记录时间是否不同、该怎么写。
 * 事件时间缺失时明确“没记事件日期”，绝不拿 addedAt 顶事件日期。
 */
export function dateDisclosure(p) {
  const ev = eventTimeOf(p)
  const rec = recordTimeOf(p)
  const evTxt = eventStamp(p, { withTime: true })
  const recShort = recordStamp(p, { short: true })
  const recLong = recordStamp(p, { short: false })
  let sameDay = false
  if (ev && rec) {
    const a = new Date(ev), b = new Date(rec)
    sameDay = a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
  }
  let text = ''
  if (ev && rec && sameDay) text = '事件：' + evTxt + '（记录同日）'
  else if (ev && rec) text = '事件：' + evTxt + '（记录：' + recLong + '，不是发生日期）'
  else if (ev) text = '事件：' + evTxt + '（未记记录日期）'
  else if (rec) text = '事件日期未记（只记了记录日期 ' + recLong + '，不能当发生日期）'
  else text = '事件日期未记'
  return { event: ev, record: rec, eventText: evTxt, recordText: recLong, recordShort: recShort, sameDay, differs: !!(ev && rec && !sameDay), text }
}

/** 问时间/先后/第一次：扩展“哪天/哪年/哪月/几号/第一次”等；原有关键词保留。 */
export function isTimeQuestion(q) {
  return /几点|先后|谁先|先.{0,6}后|各是|时间线|哪一天|哪天|哪年|哪月|哪日|几号|几月|第一次|最初|起始|什么时候|哪次|多久|排序|顺序|哪件先|哪个先/.test(String(q || ''))
}

/**
 * 事实现用提示（纯函数）：给注入块和 memory_search 输出追加的“怎么用事实”一行一条。
 * 只在问题/上下文真的命中对应形状时返回；不点名具体题目、不改 gold。
 * @param {string} query
 * @param {string[]|string} texts 相关记忆正文
 * @param {{names?: string[]}} opts names=问“谁”时该落的实体名（由调用方按海/身份档给）
 * @returns {string[]}
 */
export function factUseHints(query, texts, { names = [] } = {}) {
  const q = String(query || '')
  const list = (Array.isArray(texts) ? texts : [texts]).map((x) => String(x || '')).filter(Boolean)
  const t = list.join('\n')
  if (!q || !t) return []
  const out = []

  // ① 日期：问“第一次/哪天”只按事件时间；addedAt 只是记录日期。
  if (isTimeQuestion(q)) {
    out.push('【事实用法·日期】问“第一次/哪天/什么时候”只按事件时间（born/validFrom，“事在”）；addedAt 只是记录日期（“记于”），不是发生日期；卡片同时给记录日期时说明“记录于…”，没记事件日期就明说没记准哪天。')
  }

  // ② 旧值双快照：同一事实同时有早期/后期值，两个都列，问现在取后期并注早期。
  const dualRe = /(?:早期|旧值|之前|以前)[^。；\n]{0,60}(?:→|->|到|变|改|更新为|涨到|降到)[^。；\n]{0,60}\d|(?:→|->)[^。；\n]{0,40}\d+(?:\.\d+)?\s*%|(?:早期|旧值)[\s\S]{0,160}(?:后期|现在|最新|更新)[\s\S]{0,160}\d/
  const vals = [...new Set([...t.matchAll(/(\d+(?:\.\d+)?)\s*%/g)].map((m) => m[1] + '%'))]
  if (dualRe.test(t) && vals.length >= 2) {
    const pairs = [...t.matchAll(/(\d+(?:\.\d+)?)\s*%[^。；\n]{0,24}?(?:→|->)[^。；\n]{0,24}?(\d+(?:\.\d+)?)\s*%/g)].map((m) => m[1] + '%→' + m[2] + '%')
    const pairTxt = pairs.length ? [...new Set(pairs)].slice(0, 3).join('、') : vals.slice(0, 4).join(' / ')
    out.push('【事实用法·旧值双快照】同一事实同时给了早期值和后期值（' + pairTxt + '）：回答“早期 X→后期 Y”；问现在取后期并注早期，不要只取旧值，两个数都要列。')
  }

  // ③ 范围：问“绝对不许”只列“绝对不许”条目，情境条款不算。
  if (/(绝对不许|绝对禁止|绝对不准)/.test(q) && /(绝对不许|绝对禁止|绝对不准)/.test(t)) {
    out.push('【事实用法·范围】问“绝对不许”只列明确写“绝对不许/绝对禁止”的条目；情境条款（累了/发视频/如果…）不算、不要混入；问“全部/所有条款”才列全。')
  }

  // ④ 规则 vs 事实：记忆已写“早就在/已做”，另立“必须先查现状”规则时，给合法答法，别直接拒答。
  if (/(做没做|通没通|还在不在|成没成|到底(?:做|通|在)|现在.*(?:做|通|在))/.test(q)
    && /(先查现状|必须先查|只能当线索|现查)/.test(t)
    && /(早就在|早就|做了|已通|已经有|已经做|在跑|已上线)/.test(t)) {
    out.push('【事实用法·规则与事实】记忆里已确认“早就在/已做”，另立了“涉及做没做必须先查现状”的规则：可答“当时说 X；按规矩要现查现状”，不要因规则直接拒答；没写“现查结果”不等于没提过。')
  }

  // ⑤ 实体名：问“谁”要落具体人名，不只写“他/她”。
  const whoQ = /(是谁|谁给|谁来|谁提出|谁定|谁写|谁说|谁做|谁让|谁要求|谁给自己|^谁[？?])/.test(q)
  if (whoQ && /[他她]/.test(t)) {
    const ns = (Array.isArray(names) ? names : []).map((x) => String(x || '').trim()).filter(Boolean)
    const nm = ns.length ? ns.join('、') : '具体人名'
    out.push('【事实用法·实体名】问“谁”要落具体人名（' + nm + '），不要只写“他/她”；语境确认是他就写全名。')
  }

  return out
}

/**
 * 实体名来源（不硬编码作者名）：按海读身份档（tone.address/address/name）→ 用户配置 ~/.dsh/consciousness-user.json。
 * 都没有返回 []；提示层会退回“具体人名”。调用方可显式传 names 覆盖。
 */
export function userNamesForSea(sea = 'main', { root = '', home = '' } = {}) {
  const out = []
  const add = (v) => {
    const s = String(v == null ? '' : v).trim()
    if (s && s.length <= 12 && !/^[他她]$/.test(s) && !out.includes(s)) out.push(s)
  }
  try {
    let nr = root ? resolve(String(root)) : ''
    if (!nr) {
      try {
        const ri = activeRootInfo()
        if (ri && ri.usingNew && ri.root) nr = resolve(String(ri.root))
      } catch {}
    }
    if (nr) {
      const ip = sea === 'main' ? join(nr, 'identity', 'identity.json') : join(nr, 'seas', String(sea), 'identity', 'identity.json')
      if (existsSync(ip)) {
        const j = JSON.parse(readFileSync(ip, 'utf8').replace(/^\uFEFF/, ''))
        add(j && j.tone && j.tone.address)
        add(j && j.address)
        add(j && j.name)
      }
    }
  } catch {}
  try {
    const p = join(home || HOME, '.dsh', 'consciousness-user.json')
    if (existsSync(p)) {
      const j = JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, ''))
      add(j && j.name)
      add(j && j.address)
    }
  } catch {}
  return out
}
