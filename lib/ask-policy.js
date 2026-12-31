/**
 * 答法策略（五态）· ask-policy
 * ============================
 *
 * 按 docs/research/04-uncertainty-ask.md 的 2.2–2.4 / 5.1 落成纯函数：
 *   输入：问句 + 候选卡 + 歧义结果 + 现在/当时意图 + 缺槽 offer 记录
 *   输出：direct / hedge / two / ask / hold 五态之一，外加原因码
 *
 * 五条硬规矩：
 *   1. 纯计算：不读盘、不联网、不调模型、不写库；不读 tuning()，阈值走常量 + opts。
 *   2. 不重写拒答话术：硬闸结论只做分流（opts.gate），原文案由调用方保留。
 *   3. 不改排序、不改记忆：`two` 只给 `pair`，由调用方锁进上下文（可配 lockPair）。
 *   4. 只在 `gaps` 命中本题所问的槽时反问；`open` 不算缺槽（真库 47 张 open 卡不产生反问）。
 *   5. 一次只问一句：ambig ask 与 gap ask 二选一，都优先于硬猜。
 *
 * 2026-12-26 新增；只在桌面工作副本，未接入 inject.js / tools.js，未动真库。
 * 接入点与阈值口径见 docs/答法策略.md。
 */
import { classifyAsk } from './asktype.js'
import { timeIntent } from './verdict.js'
import { contentConfidenceOf, timeConfidenceOf } from './uncertainty.js'
import { sameTopic } from './diversity.js'

const DAY = 24 * 60 * 60 * 1000

/**
 * 默认阈值。**不读 tuning.js**：报告里 confHigh/confMid 是旧「370 题分桶」的暂定值，
 * 内容置信另按 2.2 的 0.4 / 0.7 分档；等有判分样本再校。调用方可用 opts 逐项覆盖。
 */
export const DEFAULTS = {
  confMid: 0.4,            // 内容置信下沿：< 0.4 存疑 → hold
  confHigh: 0.7,           // 内容置信高沿：0.4–0.7 半信 → hedge；two 要求两条都 ≥ 它
  timeConfMin: 0.5,        // 问时间时，时间置信 < 0.5 算「估的」
  pairMargin: 0.2,         // two：top1–top2 分差 (s1−s2)/s1 ≤ 0.2
  pairMinScore: 0.7,       // two：两条检索分都 ≥ 0.7（「高分」）
  pairTitleSim: 0.6,       // two：标题相似 ≥ 0.6 算同题（与 diversity.divTh 同口径）
  entityMinShared: 2,      // two：没传 entityDf 时，至少要 2 个共同实体才算同实体
  entityRareMax: 20,       // two：传了 entityDf 时，共同实体里至少 1 个词频 ≤ 20（同报告 4.5 稀有度）
  askCooldownMs: 7 * DAY,  // 同卡同槽：7 天内最多 offer 1 次
  askMaxOffers: 2,         // 同卡同槽：最多 offer 2 次，2 次没答就不再 offer
}

/** 缺槽的默认问法（p.gaps[].hint 为空时用） */
export const SLOT_DEFAULT_ASK = {
  who: '谁说的？',
  when: '大概哪天？',
  which: '你说的是哪个？',
  what: '具体是什么事？',
  where: '在哪儿？',
}

const SLOT_LABEL = {
  who: '是谁',
  when: '哪天',
  which: '哪个',
  what: '是什么',
  where: '在哪儿',
}

/** 硬闸里由「问一句」收尾的那几种；其余一律 hold */
const GATE_ASK = new Set(['ask', 'confirm', 'gap-confirm', 'shape-confirm', 'confirm-pick'])

/**
 * 2026-12-27 圆桌 P0 #8：普通任务/指令句不走答法策略。
 * 现网 600 条非空 q 里仅 9.5% 带疑问特征；“能放后台的就放后台 别为了等结果卡时间”
 * 因为「结果」二字被判 hedge/no-evidence，注入“别当板上钉钉”，纯属误伤。
 * 规则：有问号/疑问词才算真问句；没有疑问特征、带任务/指令口吻的直接豁免。
 */
export function isTaskLikeQuery(query) {
  const s = String(query || '').trim()
  if (!s) return true
  const qmark = /[?？]/.test(s)
  const askWord = /什么|哪|谁|几点|几个|多少|怎么|为什么|为啥|是不是|能不能|可不可以|有没有|对吗|吗|呢|咋样|如何|几号|什么时候|哪句|哪件|谁先/.test(s)
  // 2026-12-27 QA P1-1：先认“完成回报/明确指令”，再认问句；别让“吗/呢/哪/怎么”
  // 这类单字把“帮我改一下，看看行吗”“记住我说的：别管别人怎么想”误判成问句。
  const report = /^(已|已经|跑完|做完|改完|弄完|发你|搞定了|完成了|结果)|结果.{0,24}(发你|在\s*\S|出来|给你|放这)|(跑完|做完|改完|弄完).{0,16}(了|在)/.test(s)
  if (report && !/什么|哪|谁|多少|怎么|为什么|是不是|能不能|有没有|对吗|吗|呢/.test(s)) return true
  const confirmAsk = /(行吗|好吗|可以吗|成吗)[？?]?$/.test(s)
  // L1 回归 3 条（R088/R093/R100）：句子以“——这是哪件事？”收尾，是明确问句；
  // 不能被开头的“写/别名/用户”误当任务句（single-char 动词锚点误伤）。
  const pointerAsk = /(?:这是|是)?哪(?:一)?(?:件|个|条|张|句|事|卡|记忆).{0,4}[？?]\s*$/.test(s)
    || /(?:这是|是)哪(?:一)?(?:件|个|条|张|句|事|卡|记忆)[？?]\s*$/.test(s)
  if (pointerAsk && !/^(请|帮我|请你|给我|替我|麻烦|辛苦)/.test(s)) return false
  // G17：转述句不是任务句——「他说要把书房改成影音室」「他说过每天喝八杯水」是在问/核对他说过的话，
  // 以前被「把…改」当成指令豁免掉答法策略（E06 ap 直接为空、旧证据没降软说）。
  // 只认句首转述（他说/她说/他说过/他提到/他想把/他打算…），不放过「帮我看看他说…」这类真指令。
  if (/^(?:他|她|对方|用户|某人|自己)(?:说|讲|提过|提到|表示|问|告诉我|想把|想要|打算|准备)/.test(s)
    && !/^(请|帮我|请你|给我|替我|麻烦|辛苦)/.test(s)) return false
  const action = '(改|写|做|跑|放|发|删|打开|关掉|生成|整理|总结|继续|停|开始|设置|安排|处理|搞定|重做|重打|重启|压缩|导出|备份|安装|卸载|弄|修|补|换|传|拉|推|收)'
  // 明确指令/任务开头：继续/记住/别/你等一下/改之前/把…；含“行吗”的请求也算任务。
  const strongCmd = new RegExp('^(请|帮我|请你|给我|替我|麻烦|辛苦)\\s*' + action
    + '|^(继续|记住|别(?!名|人|的|处|样|提)|不要|你等|你等一下|改之前|跑完|做完|先别|别为了|不要为了|把'
    + '|改|写|做|跑|删|打开|关掉|生成|整理|总结|开始|设置|安排|处理|搞定|重做|重打|重启|压缩|导出|备份|安装|卸载|发(?!现|布)|放到|用(?!户|途|法)|按(?!钮)|从|马上|赶紧)').test(s)
  if (strongCmd || (confirmAsk && /(帮我|请你|给我|替我|麻烦|辛苦|改|写|做|跑|放|发|删|打开|生成|整理|安排|处理|搞定|看看)/.test(s))) return true
  if (qmark || askWord) return false
  if (/帮我|请你|给我|替我|把.{0,24}(改|做|写|放|发|删|查|看|拉|推|跑|打开|收|关)|别为了|不要为了|继续|搞定|处理一下|安排|记一下|别忘了|提醒我/.test(s)) return true
  return false
}

/* ------------------------------------------------------------------ */
/* 小工具：全是纯函数                                                  */
/* ------------------------------------------------------------------ */

function opt(o, opts, key) {
  if (opts && opts[key] !== undefined) return opts[key]
  if (o && o[key] !== undefined) return o[key]
  return undefined
}

function numsOf(opts) {
  const t = { ...DEFAULTS }
  if (opts && typeof opts === 'object') {
    for (const k of Object.keys(DEFAULTS)) {
      if (opts[k] === undefined) continue
      const n = Number(opts[k])
      if (Number.isFinite(n)) t[k] = n
    }
  }
  return t
}

function asPoint(x) {
  if (!x || typeof x !== 'object') return null
  return x.p && typeof x.p === 'object' ? x.p : x
}

function asItem(x) {
  if (!x || typeof x !== 'object') return null
  if (x.p && typeof x.p === 'object') return x
  return { p: x }
}

/** 内部比较用：id 一律比字符串，0 / '' / null 视为没有 */
function idStr(v) {
  if (v === null || v === undefined || v === '') return null
  if (typeof v === 'object') return idStr(v.id)
  const s = String(v).trim()
  return s === '' ? null : s
}

function refId(v) {
  if (v === null || v === undefined || v === '' || v === 0 || v === '0') return null
  return idStr(v)
}

function keyOf(p) {
  return p ? idStr(p.id) : null
}

function titleOf(p) {
  return String((p && (p.title || p.titleFull)) || '')
}

/** 检索分：优先 item.score，其次 rel、hit；都没有就 null（不硬编一个 0） */
function scoreOf(item) {
  if (!item || typeof item !== 'object') return null
  const p = item.p && typeof item.p === 'object' ? item.p : item
  for (const v of [item.score, item.rel, item.hit, p.score, p.rel, p.hit]) {
    if (v === undefined || v === null || v === '') continue
    const n = Number(v)
    if (Number.isFinite(n)) return n
  }
  return null
}

function confOf(p) {
  try {
    return contentConfidenceOf(p || {})
  } catch {
    return 0.7
  }
}

function timeConfOf(p) {
  try {
    return timeConfidenceOf(p || {})
  } catch {
    return 1
  }
}

function isTimeEstimated(p, T) {
  return !!p.bornEstimated || timeConfOf(p) < T.timeConfMin
}

function normAskType(query, askType) {
  if (askType === undefined || askType === null || askType === '') return classifyAsk(query)
  return String(askType)
}

function cleanClause(s) {
  return String(s === undefined || s === null ? '' : s)
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[（(]+/, '')
    .replace(/[）)]+$/, '')
    .replace(/[。；;，,\s]+$/, '')
    .trim()
}

function joinNote(parts) {
  const arr = (Array.isArray(parts) ? parts : [parts])
    .map((x) => String(x === undefined || x === null ? '' : x).replace(/\s+/g, ' ').trim())
    .filter(Boolean)
  if (!arr.length) return ''
  let s = arr.join('；')
  if (!/[。！？）)]$/.test(s)) s += '。'
  return s
}

function shortText(s, n = 16) {
  const t = String(s === undefined || s === null ? '' : s).replace(/\s+/g, ' ').trim()
  return t.length > n ? t.slice(0, n) + '…' : t
}

function dayText(p) {
  const b = Number(p && p.born)
  if (!Number.isFinite(b) || b <= 0) return ''
  const d = new Date(b)
  if (Number.isNaN(d.getTime())) return ''
  const md = (d.getMonth() + 1) + '月' + d.getDate() + '日'
  // 日期是估的就别装成确定日子；跟 markText 的口径一致
  return (p.bornEstimated || timeConfOf(p) < 0.5) ? '约' + md : md
}

/** 卡片的一句话指代：给 note 用，不用于正文 */
function cardRef(p) {
  if (!p) return '#?'
  const id = p.id !== undefined && p.id !== null ? '#' + p.id : '#?'
  const t = shortText(titleOf(p), 16)
  const d = dayText(p)
  return id + (t ? '「' + t + '」' : '') + (d ? '（' + d + '）' : '')
}

/* ------------------------------------------------------------------ */
/* 缺槽：槽匹配 + 冷却/次数                                             */
/* ------------------------------------------------------------------ */

/** 缺槽数组：{slot, hint}；老数据/手写测试给字符串也认 */
function gapsOf(p) {
  const arr = p && Array.isArray(p.gaps) ? p.gaps : []
  const out = []
  for (const g of arr) {
    if (!g) continue
    if (typeof g === 'string') {
      const slot = g.trim()
      if (slot) out.push({ slot, hint: '' })
      continue
    }
    if (typeof g !== 'object') continue
    const slot = String(g.slot || '').trim()
    if (slot) out.push({ slot, hint: String(g.hint || '') })
  }
  return out
}

/**
 * 这题在问哪个槽。只认这几条，不另写一套时间正则：
 *   askType==='time' → when；「在哪/哪儿」→ where；「谁」→ who；「哪件/哪个/哪部…」→ which；
 *   「什么/啥」→ what。判不出就返回 ''，不硬问。
 */
function askedSlot(query, askType) {
  if (String(askType || '') === 'time') return 'when'
  const q = String(query || '')
  if (!q) return ''
  if (/在哪|哪儿|哪里|什么地方|哪边/.test(q)) return 'where'
  if (/谁|哪个人|哪位|哪一位/.test(q)) return 'who'
  if (/哪(?:一)?(?:件|个|部|台|只|把|本|张|条|位|次|回|家|种|款|辆|艘|座|棵|匹|头|尊|枚|栋|面|顶|幅|首|支|根|间|套|双|块|片|架|盏|口|盆|副)/.test(q)) return 'which'
  if (/什么|啥|哪样|怎样/.test(q)) return 'what'
  return ''
}

function gapInfoOf(p, query, askType) {
  const slot = askedSlot(query, askType)
  if (!slot) return null
  const gap = gapsOf(p).find((g) => g.slot === slot)
  return gap ? { slot, gap } : null
}

function questionOf(gap, slot) {
  const hint = String((gap && gap.hint) || '').replace(/\s+/g, ' ').trim()
  return hint || SLOT_DEFAULT_ASK[slot] || '你说的是哪个？'
}

function gapClause(blocked, slot) {
  const label = SLOT_LABEL[slot] || '这一项'
  if (blocked === 'cooldown') return '缺「' + label + '」，之前问过，还没到再问的时候'
  if (blocked === 'limit') return '缺「' + label + '」，已经问满次数，不再追问'
  if (blocked === 'answered') return '缺「' + label + '」，之前答过，别再问'
  return '缺「' + label + '」，先别再追问'
}

function offerRowMatches(e, id, slot) {
  if (!e || typeof e !== 'object') return false
  if (String(e.slot || '') !== slot) return false
  if (id === null) return false
  const raw = e.id !== undefined ? e.id
    : e.pointId !== undefined ? e.pointId
      : e.pid !== undefined ? e.pid
        : e.cardId
  const eid = refId(raw)
  return eid !== null && eid === id
}

function offerAtOf(e) {
  const n = Number(e && e.at)
  if (Number.isFinite(n)) return n
  const t = Date.parse(String((e && e.at) || ''))
  return Number.isFinite(t) ? t : NaN
}

/**
 * 内部：算 offer 状态。blocked = '' | 'cooldown' | 'limit' | 'answered'。
 * offerLog 元素形如 { at: 毫秒, id: 卡号, slot: 'when' }；也认 pointId/pid/cardId。
 * 可选 answered/cleared/resolved:true（或 answeredAt>0）表示用户已经答过这一槽。
 */
function gapOfferState(point, query, askType, offerLog, now, T) {
  const p = asPoint(point)
  if (!p) return null
  const t = T || DEFAULTS
  const info = gapInfoOf(p, query, askType)
  if (!info) return null
  const { slot, gap } = info
  const question = questionOf(gap, slot)
  const id = keyOf(p)
  const rows = (Array.isArray(offerLog) ? offerLog : []).filter((e) => offerRowMatches(e, id, slot))
  if (rows.some((e) => e.answered === true || e.cleared === true || e.resolved === true || Number(e.answeredAt) > 0)) {
    return { slot, question, blocked: 'answered' }
  }
  const limit = Math.max(0, Math.floor(Number(t.askMaxOffers) || 0))
  if (rows.length >= limit) return { slot, question, blocked: 'limit' }
  const cool = Math.max(0, Number(t.askCooldownMs) || 0)
  const nowMs = Number.isFinite(Number(now)) ? Number(now) : Date.now()
  for (const e of rows) {
    const at = offerAtOf(e)
    if (Number.isFinite(at) && nowMs - at < cool) return { slot, question, blocked: 'cooldown' }
  }
  return { slot, question, blocked: '' }
}

/**
 * 缺槽能不能在这里问一句。
 *
 * @param {object} point  命中的卡（point 或 {p} 都认；冷却/计数需要 p.id）
 * @param {string} query  问句
 * @param {string} askType  classifyAsk 的结果；空则自动判
 * @param {Array} offerLog  offer 记录数组（{at,id,slot} 之类）；不传/非数组视为空
 * @param {number} now  当前毫秒时间戳（做冷却判断；不传用 Date.now()）
 * @returns {{slot:string, question:string}|null}
 */
export function gapOfferFor(point, query, askType, offerLog, now) {
  const st = gapOfferState(point, query, normAskType(query, askType), offerLog, now, DEFAULTS)
  if (!st || st.blocked) return null
  return { slot: st.slot, question: st.question }
}

/* ------------------------------------------------------------------ */
/* 冲突 / 改口 / 同题同实体：two 的材料                                  */
/* ------------------------------------------------------------------ */

function conflictEntries(p) {
  return p && Array.isArray(p.conflictWith) ? p.conflictWith : []
}

function conflictEntryId(e) {
  if (e === null || e === undefined) return null
  return refId(typeof e === 'object' ? e.id : e)
}

function conflictIdsOf(p) {
  const out = []
  for (const e of conflictEntries(p)) {
    const id = conflictEntryId(e)
    if (id !== null) out.push(id)
  }
  return out
}

function isResolvedConflictEntry(e) {
  if (!e || typeof e !== 'object') return false
  return e.resolved === true || e.dismissed === true || e.ignored === true || Number(e.resolvedAt) > 0
}

/** 未决冲突：conflictWith 里至少有一条没被标已解决 */
function unresolvedConflictIds(p) {
  const out = []
  for (const e of conflictEntries(p)) {
    if (isResolvedConflictEntry(e)) continue
    const id = conflictEntryId(e)
    if (id !== null) out.push(id)
  }
  return out
}

/** 找 top1 的冲突对：先看 top1 自己挂的，再看候选里谁单方面指着 top1 */
function findConflictPartner(anchor, items) {
  const anchorId = keyOf(anchor.p)
  if (anchorId === null) return null
  const own = unresolvedConflictIds(anchor.p)
  if (own.length) {
    for (let i = 1; i < items.length; i++) {
      const cid = keyOf(items[i].p)
      if (cid !== null && own.includes(cid)) return { partner: items[i], how: 'anchor' }
    }
  }
  for (let i = 1; i < items.length; i++) {
    const cid = keyOf(items[i].p)
    if (cid === null) continue
    if (unresolvedConflictIds(items[i].p).includes(anchorId)) return { partner: items[i], how: 'other' }
  }
  return null
}

/**
 * 改口关系。锚在 top1 上：
 *   role='old'   top1 带 supersededBy（旧说法）
 *   role='new'   top1 是新说法：候选里有旧卡指向它，或 top1.supersedes 指着旧卡
 * 对方不在候选里时 old/new 为 null，但仍知道「这是改过口的一边」。
 */
function supersedeInfo(anchor, items) {
  const p = anchor.p
  const anchorId = keyOf(p)
  const supId = refId(p.supersededBy)
  if (supId !== null && supId !== anchorId) {
    const newer = items.find((x) => x !== anchor && keyOf(x.p) === supId) || null
    return { role: 'old', old: anchor, new: newer, oldId: anchorId, newId: supId }
  }
  const directOldId = refId(p.supersedes)
  let oldItem = null
  if (directOldId !== null) oldItem = items.find((x) => x !== anchor && keyOf(x.p) === directOldId) || null
  if (!oldItem && anchorId !== null) {
    for (const x of items) {
      if (x === anchor) continue
      if (refId(x.p.supersededBy) === anchorId) {
        oldItem = x
        break
      }
    }
  }
  if (oldItem) return { role: 'new', old: oldItem, new: anchor, oldId: keyOf(oldItem.p), newId: anchorId }
  if (directOldId !== null) return { role: 'new', old: null, new: anchor, oldId: directOldId, newId: anchorId }
  return null
}

/** 实体集合：entities + target（target 是「对谁」，也是实体级线索） */
function entityListOf(p) {
  const out = []
  const add = (x) => {
    const s = String(x === undefined || x === null ? '' : x).trim()
    if (s) out.push(s)
  }
  if (p && Array.isArray(p.entities)) for (const e of p.entities) add(e)
  if (p && p.target) add(p.target)
  return [...new Set(out)]
}

function sharedEntities(a, b) {
  const ea = entityListOf(a)
  if (!ea.length) return []
  const eb = new Set(entityListOf(b))
  return ea.filter((e) => eb.has(e))
}

function dfFnOf(df) {
  if (!df) return null
  if (typeof df === 'function') return df
  if (typeof df.get === 'function') return (e) => df.get(e)
  if (typeof df === 'object') return (e) => (Object.prototype.hasOwnProperty.call(df, e) ? df[e] : 0)
  return null
}

/**
 * 两条算不算「同一件事」。四种线索，任一成立即可：
 *   冲突边（任一侧 conflictWith 指到对方）/ 同 factKey / 同题（标题相似 ≥ pairTitleSim）/
 *   同实体。同实体最容易误伤（真实库近分对里 64/74 沾共同实体，多是「识海」这类高频词）：
 *     · 传了 opts.entityDf（实体词频）→ 至少 1 个稀有共同实体（df ≤ entityRareMax）；
 *     · 没传 → 至少 entityMinShared 个共同实体（默认 2），宁可不 two。
 *     · 想先整条关掉同实体线索：opts.pairEntity=false（最保守，只留冲突边/同 factKey/同题）。
 */
function relatedness(pa, pb, T, dfFn, entityOn) {
  const aid = keyOf(pa)
  const bid = keyOf(pb)
  if (aid !== null && bid !== null) {
    if (conflictIdsOf(pa).includes(bid) || conflictIdsOf(pb).includes(aid)) return { why: 'conflict-edge' }
  }
  const fa = String((pa && pa.factKey) || '').trim()
  const fb = String((pb && pb.factKey) || '').trim()
  if (fa && fb && fa === fb) return { why: 'same-factKey' }
  if (sameTopic(titleOf(pa), titleOf(pb), T.pairTitleSim)) return { why: 'same-topic' }
  if (entityOn === false) return null
  const shared = sharedEntities(pa, pb)
  if (shared.length) {
    if (dfFn) {
      // 词频已知：只认稀有共同实体；note 里也只报稀有的那几个（别拿高频词当理由）
      const ranked = shared
        .map((e) => {
          const n = Number(dfFn(e))
          return { e, n: Number.isFinite(n) && n > 0 ? n : 1e9 }
        })
        .sort((a, b) => a.n - b.n)
      const rare = ranked.filter((x) => x.n <= T.entityRareMax)
      if (rare.length) return { why: 'same-entity', shared, rareNames: rare.slice(0, 2).map((x) => x.e) }
    } else if (shared.length >= T.entityMinShared) {
      // 没词频：不知道哪几个是高频，note 里只写「同实体」，不点名（要点名就把 entityDf 传进来）
      return { why: 'same-entity', shared, rareNames: [] }
    }
  }
  return null
}

/** 高分同题接近对：两条都高信任、都高分、分差 ≤ pairMargin、且同一件事 */
function nearPairInfo(a, b, T, dfFn, entityOn) {
  const pa = a && a.p
  const pb = b && b.p
  if (!pa || !pb) return null
  if (confOf(pa) < T.confHigh || confOf(pb) < T.confHigh) return null
  const s1 = scoreOf(a)
  const s2 = scoreOf(b)
  if (s1 === null || s2 === null) return null
  if (s1 < T.pairMinScore || s2 < T.pairMinScore) return null
  if (!(s1 > 0)) return null
  const margin = Math.max(0, s1 - s2) / s1
  if (margin > T.pairMargin + 1e-9) return null
  const rel = relatedness(pa, pb, T, dfFn, entityOn)
  if (!rel) return null
  return { margin, rel }
}

function pairRef(item) {
  const p = item && item.p ? item.p : (item || {})
  return {
    id: p.id !== undefined ? p.id : null,
    title: titleOf(p),
    born: Number(p.born) || 0,
    score: scoreOf(item),
  }
}

function twoResult(reason, pairItems, note) {
  const r = { mode: 'two', reason, pair: pairItems.map(pairRef) }
  const n = joinNote(note)
  if (n) r.note = n
  return r
}

function conflictNote(pa, pb) {
  const _isCorr = (x) => /更正|改口|改拍|作废|旧说法/.test(String((x && x.title) || '') + ' ' + String((x && x.text) || ''))
  if (_isCorr(pa) || _isCorr(pb)) {
    return '两种说法（有冲突）：' + cardRef(pa) + ' 和 ' + cardRef(pb) + ' 对不上；两条都摆，但后者是更正/新说法就说明并给倾向，别把选哪版推回给他'
  }
  return '两种说法（有冲突）：' + cardRef(pa) + ' 和 ' + cardRef(pb) + ' 对不上；两条都摆出来，别替用户定哪个对'
}

function nearPairNote(pa, pb, rel) {
  let tag = '同题'
  if (rel.why === 'same-factKey') tag = '同一个事实键'
  else if (rel.why === 'conflict-edge') tag = '有冲突边'
  else if (rel.why === 'same-entity') {
    const names = rel.rareNames && rel.rareNames.length ? '：' + rel.rareNames.join('、') : ''
    tag = '同实体' + names
  }
  return '两条都像（' + tag + '）：' + cardRef(pa) + ' 和 ' + cardRef(pb) + ' 分差很小；两条都摆出来，别硬选一边'
}

function addAmbigNote(res, ambigGuess, ambigText) {
  if (res.mode !== 'hedge' && res.mode !== 'direct') return res
  const parts = [res.note]
  if (ambigGuess && ambigText) parts.push(ambigText)
  const n = joinNote(parts)
  if (n) res.note = n
  else delete res.note
  return res
}

/* ------------------------------------------------------------------ */
/* 改口：intent 明确 → direct + 旧说法说明；判断不出来 → two           */
/* ------------------------------------------------------------------ */

function supersedeResult(sup, intent, ambigGuess, ambigText) {
  const oldP = sup.old ? sup.old.p : null
  const newP = sup.new ? sup.new.p : null
  // 旧卡挂过 supersededBy：note 里只留编号，不把旧标题/旧值带进当前态回答。
  const oldRef = (oldP && Number(oldP.supersededBy) > 0) ? ('#' + Number(oldP.id)) : cardRef(oldP)
  if (sup.role === 'old') {
    if (intent === 'now' || intent === 'past') {
      let note
      if (newP && oldP) {
        note = intent === 'past'
          ? '问的是当时：这是当时的说法（后来改成了 ' + cardRef(newP) + '）'
          : '这是旧说法：' + oldRef + ' 已被 ' + cardRef(newP) + ' 接替，别拿旧的当现在'
      } else {
        note = intent === 'past'
          ? '问的是当时：这是当时的说法（后来改成了 #' + sup.newId + '，新的那条没翻到）'
          : '这是旧说法，已被 #' + sup.newId + ' 接替（新的那条没翻到）；别拿旧的当现在'
      }
      return addAmbigNote({ mode: 'direct', reason: 'direct-superseded', note }, ambigGuess, ambigText)
    }
    if (sup.new && oldP && newP) {
      const note = '以前是 ' + cardRef(oldP) + '，后来改成 ' + cardRef(newP) + '；两条都摆出来，别把旧的当现在'
      return twoResult('two-superseded', [sup.old, sup.new], note)
    }
    return addAmbigNote({
      mode: 'hedge',
      reason: 'superseded-unpaired',
      note: '这是旧说法，已被 #' + sup.newId + ' 接替，新的那条没翻到；别拿旧的当现在',
    }, ambigGuess, ambigText)
  }

  // role === 'new'
  if (sup.old && oldP && newP) {
    if (intent === 'past') {
      // 问「当时」但旧卡还排在后面：只给 note 带不进旧卡，只能 two + pair lock
      return twoResult('two-superseded', [sup.new, sup.old],
        '问的是当时：旧说法是 ' + cardRef(oldP) + '（后来改成 ' + cardRef(newP) + '）；两条都摆出来，按当时那条说')
    }
    // 2026-12-27（H3）：顶卡是更正后的新卡，且没明确问“当时”——默认按当前说；
    // 旧说法只挂说明，不再默认拉成 two（旧卡正文由渲染层屏蔽）。只有 intent='past' 才 two。
    return addAmbigNote({
      mode: 'direct',
      reason: 'direct-superseded',
      note: '这是改过口之后的说法；旧说法是 ' + oldRef + '，别拿旧的当现在',
    }, ambigGuess, ambigText)
  }

  // 新卡在，旧卡没翻到（只能靠 supersedes 知道有过旧说法）
  if (intent === 'past') {
    return addAmbigNote({
      mode: 'hedge',
      reason: 'superseded-unpaired',
      note: '问的是当时，可当时那版没翻到；这条是后来改成的说法，别拿它当当时',
    }, ambigGuess, ambigText)
  }
  return addAmbigNote({
    mode: 'direct',
    reason: 'direct-superseded',
    note: '这是改过口之后的说法（之前的说法没翻到）；别把旧说法当现在',
  }, ambigGuess, ambigText)
}

/* ------------------------------------------------------------------ */
/* 硬闸：只分流，不写话术                                               */
/* ------------------------------------------------------------------ */

function gateOf(raw) {
  if (!raw) return null
  if (typeof raw === 'string') {
    const kind = raw.trim()
    return kind ? { kind } : null
  }
  if (typeof raw === 'object') {
    const kind = String(raw.kind || raw.type || raw.mode || '').trim()
    if (!kind) return null
    const ask = raw.ask !== undefined ? raw.ask : raw.question
    return { kind, ask }
  }
  return null
}

function gateResult(gate) {
  const kind = gate.kind || 'hard'
  if (GATE_ASK.has(kind) || /confirm/i.test(kind) || kind === 'ask') {
    const r = { mode: 'ask', reason: 'gate:' + kind }
    const ask = String(gate.ask === undefined || gate.ask === null ? '' : gate.ask).trim()
    if (ask) r.ask = ask
    return r
  }
  // 其余硬闸一律留空：notRecorded / knownNoDetail / 形状闸 / 名字闸……原文案调用方保留
  return { mode: 'hold', reason: 'gate:' + kind }
}

/* ------------------------------------------------------------------ */
/* 五态答法                                                             */
/* ------------------------------------------------------------------ */

/**
 * @param {object} input
 * @param {string} input.query      问句
 * @param {string} [input.askType]  classifyAsk 的结果；不传自动判
 * @param {'now'|'past'|null} [input.intent]  timeIntent 的结果；不传自动判
 * @param {{kind:string,text?:string,pick?:object}} [input.ambig]  ambiguityAsk 的结果
 * @param {object} [input.top]      头名候选（point 或 {p,...}）；不传取 candidates[0]
 * @param {Array} [input.candidates] 按名次排的候选（point 或 {p,...}）；top 会被提到最前
 * @param {number} [input.now]      毫秒时间戳（缺槽冷却用）
 * @param {object} [input.opts]     阈值与附加信号，见 DEFAULTS 与 docs/答法策略.md
 * @returns {{mode:'direct'|'hedge'|'two'|'ask'|'hold', reason:string, ask?:string, pair?:Array, note?:string}}
 */
function answerPolicyBase(input) {
  const o = input && typeof input === 'object' ? input : {}
  const opts = o.opts && typeof o.opts === 'object' ? o.opts : {}
  const T = numsOf(opts)
  const query = String(o.query || '')
  const askType = normAskType(query, o.askType)
  const intentRaw = o.intent
  const intent = (intentRaw === 'now' || intentRaw === 'past')
    ? intentRaw
    : (intentRaw === undefined || intentRaw === null || intentRaw === '' ? timeIntent(query) : null)
  const nowMs = Number.isFinite(Number(o.now)) ? Number(o.now) : Date.now()
  const correcting = !!opt(o, opts, 'correcting')
  // R-P1-05：组合执行器视图（可选；缺席时本函数行为与之前逐字一致）
  const compose = o.compose && typeof o.compose === 'object' ? o.compose : null

  // 1) 硬闸已给结论：只分流，不重写话术
  const gate = gateOf(opt(o, opts, 'gate'))
  if (gate) return gateResult(gate)

  // 2) 对象歧义：两件一样新 → 先问一句，问完就停
  const ambig = o.ambig && typeof o.ambig === 'object' ? o.ambig : null
  const ambigKind = ambig ? String(ambig.kind || 'none') : 'none'
  const ambigText = ambig ? String(ambig.text || '').trim() : ''
  if (ambigKind === 'ask') {
    const r = { mode: 'ask', reason: 'ambig-ask' }
    if (ambigText) r.ask = ambigText
    return r
  }
  const ambigGuess = ambigKind === 'guess'

  // 3) 组候选：top 提到最前，其余按传入顺序去重
  const topRaw = o.top !== undefined && o.top !== null ? asItem(o.top) : null
  const items = []
  const seen = new Set()
  const pushItem = (it) => {
    if (!it || !it.p) return
    const key = keyOf(it.p)
    if (key !== null) {
      if (seen.has(key)) {
        // 同一 id 又来一遍：保留先到的 p（top 优先），但分数/证据字段可从后到的 item 补进来
        // （调用方只传 top: point、candidates: scored items 时也能算分差）
        const idx = items.findIndex((x) => keyOf(x.p) === key)
        if (idx >= 0 && scoreOf(items[idx]) === null && scoreOf(it) !== null) {
          items[idx] = { ...items[idx], ...it, p: items[idx].p }
        }
        return
      }
      seen.add(key)
    } else if (items.includes(it)) return
    items.push(it)
  }
  if (topRaw) pushItem(topRaw)
  for (const x of (Array.isArray(o.candidates) ? o.candidates : [])) pushItem(asItem(x))
  if (!items.length) {
    return { mode: 'hold', reason: 'no-candidates', note: '没记到，直说没记到，别补细节。' }
  }

  const top = items[0]
  const p = top.p
  // 证据口径提前算：后面多条策略（问原话、无原话事实软说）共用。
  const evWhoRaw = opt(o, opts, 'evidenceWho')
  const evWho = evWhoRaw !== undefined
    ? evWhoRaw
    : (top.evidenceWho !== undefined ? top.evidenceWho : (p.evidenceWho !== undefined ? p.evidenceWho : ''))
  // 2026-12-27：minimal30 当前管线体检暴露的四类口径，别再让“答法”替证据猜：
  // ① “那个约定”太模糊 → 先问是哪个（A05）；② 到账/打款没凭据 → hold（A02）；
  // ③ 准备到哪一步没进展 → hold（A03）；④ 现在算兑现了吗/现在办了吗，只有承诺没有兑现证据 → hedge（P02/P04）。
  try {
    const q0 = String(query || '')
    const allTxt = items.slice(0, 8)
      .map((it) => String((it.p && it.p.title) || '') + ' ' + String((it.p && it.p.text) || ''))
      .join('\n')
    // H393（R-P1-05 F2）：反事实假设不拿已发生的事替它背书——hold；只按实际发生的那一步说。
    // H463（T-P0-03 审计 R070）：问「…你还记得吗」且顶卡标题/正文与问句有 ≥8 字连续重合时，
    // 那是「记不记得这件事」，不是「反事实假设」；别把记得的卡误判成 hold。
    let _recallMatch = false
    try {
      if (/(?:还记得|记得吗|记得.{0,4}吗)/.test(q0)) {
        const _nq = q0.replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, '')
        const _nt = (String(p.title || '') + String(p.text || '')).replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, '')
        for (let i = 0; i < _nq.length && !_recallMatch; i++) for (let j = i + 8; j <= _nq.length; j++) if (_nt.includes(_nq.slice(i, j))) { _recallMatch = true; break }
      }
    } catch {}
    if (!_recallMatch && !(compose && compose.record && compose.reason === 'conditional-record')
      && /(?:要是|如果|假如|假设|假使|倘若|若不是|要不是)/.test(q0)
      && /(?:还会|会不会|会不|能不能|是否|该多|早就|就会|就能|是不是|吗|？|\?)/.test(q0)) {
      const _cfNote = (compose && compose.modeHint === 'hold' && compose.note)
        ? String(compose.note)
        : '这是反事实假设；库里记的是已发生的事实，不替假设背书。只能说当时实际发生了什么、谁说了什么，别编“要是就会”。'
      return { mode: 'hold', reason: 'counterfactual', note: _cfNote }
    }
    if (/(?:那个|这个|那笔|这笔)约定/.test(q0) && /(?:兑现|办了吗|还算数|怎么样了)/.test(q0)
      && !/(?:部署|算力|机器|30万|配机器|哪一条|哪一个)/.test(q0)) {
      return { mode: 'ask', reason: 'ambig-promise', ask: '你说的是哪个约定？给个关键词（本地部署、算力、配机器……），我按那个查。' }
    }
    if (/(?:到账了吗|到账了没|打款了吗|钱到了吗|款到了吗)/.test(q0)
      && !/到账|打款到|入账|已收到/.test(allTxt)) {
      return { mode: 'hold', reason: 'transfer-unconfirmed', note: '没记到到账/打款的证据；只记到过初筛/申请就明说只到那一步，别把初筛说到账，也别补新细节。' }
    }
    if (/(?:准备到哪一步|到哪一步了|进展如何|进度怎么样|现在.*哪一步)/.test(q0)
      && !/(?:已交|已发|已定稿|已完成|做完了|准备完了|改到第|进度[:：]|已经.*(?:交|发|定稿|完成))/.test(allTxt)) {
      return { mode: 'hold', reason: 'progress-unknown', note: '没记到最新进度；别拿计划、邀约日期、BP 截止、焦虑或旧安排当进展说，直接说没记到。' }
    }
    // H258（R-P1-22）：问「还要多久/还剩几天」但卡上没有到期日/起止日期 → 不硬算，hold
    if (/(?:还要多久|还剩多久|还有多久|多久能|多久才|要等多久|还有几天|还剩几天|还有几个月|还得多久)/.test(q0)) {
      const _hasDue = items.slice(0, 8).some((it) => {
        const pp = it.p || {}
        if (Number(pp.promiseDue) > 0) return true
        const t = String(pp.title || '') + ' ' + String(pp.text || '')
        return /(?:到期|截止|deadline|还有\s*\d+\s*[天周月年]|剩\s*\d+\s*[天周月年]|预计.{0,6}(?:\d+月|\d+日|\d+号|月底|年底|下周|下个月))/.test(t)
      })
      if (!_hasDue) {
        return { mode: 'hold', reason: 'duration-unknown', note: '没记到起止日期，别硬算还要多久/还剩几天；有日期就报日期，没有就直说没记到。' }
      }
    }
    // H259（R-P1-22）：「当时就知道/事先预料到」——卡里没记他当时就知道，就别把后来的推论说成当时知道
    if (/(?:当时|那时|那会儿|事先|提前|一开始).{0,8}(?:知道|明白|看出来|看出|预料|想到|意识到|料到)|(?:他|她)?(?:是不是)?(?:早就|事先|一开始就).{0,4}(?:知道|明白|看出|预料)/.test(q0)) {
      const _contemp = items.slice(0, 8).some((it) => {
        const t = String((it.p && it.p.title) || '') + ' ' + String((it.p && it.p.text) || '')
        return /(?:当时|那天|当场|那会儿|事先|提前|一开始|早就)[^。；]{0,14}(?:知道|明白|看出|预料|想到|意识到|料到)/.test(t)
          || /(?:知道|明白|看出|预料|想到|意识到|料到)[^。；]{0,10}(?:当时|那天|当场|那会儿)/.test(t)
      })
      if (!_contemp) {
        return { mode: 'hold', reason: 'hindsight-unknown', note: '卡里没记他当时就知道/预料到；别把后来才知道的推论说成当时知道；要答只能按“后来才知道/没记到当时”说。' }
      }
    }
    // H260（R-P1-22）：「谁先/先后/顺序」——候选里有估日期/没日期的卡，就不做严格先后，软说
    if (/(?:顺序|先后|谁先|哪个先|哪句在前|哪句先|谁在前|从早到晚|从晚到早|最早|最晚)/.test(q0) && items.length >= 2
      && !(compose && compose.modeHint === 'direct' && /^order-/.test(String(compose.reason || '')))) {
      const _weak = items.slice(0, 6).some((it) => {
        const pp = it.p || {}
        return pp.bornEstimated === true || !(Number(pp.born) > 0)
      })
      if (_weak) {
        return { mode: 'hedge', reason: 'order-estimated', note: '排序里有的卡日期是估的/没日期，不能当严格先后；明确日期的先排，估的/没日期的只说“大概在后/记不准先后”。' }
      }
    }
    if (/(?:现在算兑现|算兑现|现在办|办了吗|到位了吗|兑现了没|兑现了没有|兑现了吗)/.test(q0)) {
      const topPromise = p.kind === 'promise' || /答应|承诺|约定/.test(String(p.title || '') + String(p.text || ''))
      // 只看顶卡：别的卡里提到“作废”（如 90.5% 旧口径作废）不能当这条约定已兑现的证据。
      const fulfilled = /(?:已兑现|兑现了|已办|办好了|买好了|配好了|已配|已到位|到账了|已到账|作废|作罢)/.test(String(p.title || '') + ' ' + String(p.text || ''))
      if (topPromise && !fulfilled) {
        return { mode: 'hedge', reason: 'promise-unverified', note: '我这儿只有答应/约定，没看到已经兑现的证据；若上下文提到项目已上线/条件已到，就顺带说一句再留口，别当成已经办了。' }
      }
    }
  } catch {}
  // 2026-12-26：两个通用歧义（硬题 B06/A08 暴露）——
  // ① 问「那笔钱」但候选里有 ≥2 个不同金额：先问是哪笔，不并列一堆数；
  // ② 问「到底按哪个口径」且候选里 ≥2 个不同数：按两说处理，别报单一最新数。
  try {
    const q0 = String(query || '')
    if (/(?:那|这)笔(?:钱|款|收入|融资|账|费用)/.test(q0) && /(?:多少|金额|多少钱|到底.*多少)/.test(q0) && !/哪笔|哪一笔/.test(q0) && items.length >= 2) {
      const amts = []
      for (const it of items.slice(0, 8)) {
        const txt = String(it.p.title || '') + '。' + String(it.p.text || '')
        for (const m of txt.matchAll(/\d+(?:\.\d+)?\s*(?:元|块|万(?:元)?)/g)) {
          const v = m[0].replace(/\s+/g, '')
          if (!amts.includes(v)) amts.push(v)
        }
      }
      if (amts.length >= 2) {
        // 只问一句、给 2 个候选：硬题 B06 里“问两遍+列五个候选”被判 content 1。
        return { mode: 'ask', reason: 'ambig-money', ask: '你说的是哪笔钱——' + amts[0] + '那笔，还是' + amts[1] + '那笔？' }
      }
    }
    // 2026-12-26：问「那个授权」但候选里有 ≥2 份授权（独班授权/内测授权书）→ 先问哪份。
    if (/(?:那个|这个|那份|这份)授权/.test(q0) && !/哪份|哪个/.test(q0) && items.length >= 2) {
      const auth = items.filter((it) => /授权/.test(String(it.p.title || '') + String(it.p.text || '')))
      if (auth.length >= 2) {
        return { mode: 'ask', reason: 'ambig-auth', ask: '你说的是哪份授权？我这儿记得有：' + auth.slice(0, 2).map((it) => String(it.p.title || '').slice(0, 24)).join('；') + '，问哪份？' }
      }
    }
    if (/(?:哪个口径|按哪个|哪个算数|哪句算数|三句话|几句话|四个数|几个数|前后.*出现)/.test(q0) && items.length >= 2) {
      const nums = new Set()
      for (const it of items.slice(0, 4)) {
        const txt = String(it.p.title || '') + '。' + String(it.p.text || '')
        for (const m of txt.matchAll(/\d{2,4}\s*(?:条|个|份|项)?/g)) {
          if (m[0].length >= 3) nums.add(m[0].replace(/\s+/g, ''))
        }
      }
      if (nums.size >= 2) {
        const sentenceQ = /哪句算数|三句话|几句话|两句/.test(q0)
        return twoResult('two-caliber', [items[0], items[1]], sentenceQ
          ? '这几句都真，但不是同一层/同一时间；按时间和层面分开说，别只挑一句。'
          : '这几个数不是同一口径，按时间/口径分开说；别报单一总数。')
      }
    }
  } catch {}
  const c = confOf(p)
  const timeQ = askType === 'time'
  const timeEst = isTimeEstimated(p, T)
  const needsReview = !!p.needsReview

  // 附加信号：调用方算好传进来，本模块不重扫全库
  let weak = false
  let weakClause = ''
  const weakRaw = opt(o, opts, 'weak')
  if (typeof weakRaw === 'string' && weakRaw.trim()) {
    weak = true
    weakClause = cleanClause(weakRaw)
  } else if (weakRaw && typeof weakRaw === 'object') {
    weak = true
    weakClause = cleanClause(weakRaw.note || weakRaw.text || '')
  } else if (weakRaw === true) {
    weak = true
  }
  if (!weak) {
    const wn = opt(o, opts, 'weakNote') || opt(o, opts, 'uncNote')
    if (typeof wn === 'string' && wn.trim()) {
      weak = true
      weakClause = cleanClause(wn)
    } else if (wn) {
      weak = true
    }
  }
  if (weak && !weakClause) weakClause = '这条我对得不准，你自己再核一眼'

  // 问原话/哪句：没绑到用户原话就软说（evidenceWho==='user' 才算有原话）
  const asksQuote = /原话|哪一句|哪句话|哪句/.test(query)
  // 2026-12-26：卡片正文里本来就带引号原句（如「不是我 是咱俩」）时，不因没绑 raw 就一律降成软说；
  // 硬题 B04 两回原话都在正文引号里，之前被 no-quote 带成 hedge。没引号才保留软说。
  const _inlineQuote = /[“”"「」『』]/.test(String(p.title || '') + String(p.text || ''))
  const noQuote = asksQuote && String(evWho || '') !== 'user' && !_inlineQuote
  // 2026-12-27：旧事实卡没绑原话，又被问「做没做/现在/有没有」时，不能只靠标签，
  // 答法也要软说：摘要只能当线索。只压 fact/promise/事实键；规矩/设定/情绪不按事实答法压。
  // 2026-12-27：实测「…了吗」不命中以前的正则（#134 实测漏网）；补「吗/是否」。
  // memory_search 会先把句尾「吗」剥掉（"…了吗"→"…了"），所以补 `了$` 兜住真实检索路径。
  const _hardFactQ = /有没有|是不是|是否|吗|了$|做没做|做了吗|做了没|办了吗|交了吗|投了吗|发了吗|改了吗|给没给|搞定|完成没|到底|现在|目前|后来|最后|结果|怎么样了|什么时候|哪天|几号|哪年|多久/.test(query)
  const _factLike = p.kind === 'fact' || p.kind === 'promise' || !!p.factKey
  // 纠错轮（「你记错了…」）走更正卡优先，不拿旧证据缺口把更正压软。
  const noEvidenceFact = _hardFactQ && String(evWho || '') !== 'user' && _factLike && !correcting
  // G17：问“他说过/他说要/提过”而候选里挂着旧证据或没读到（evidenceOld=true）——不能当原话直答。
  // E06「他说要把书房改成影音室」走的是旧证据（who=memory）；E07「他说过每天喝八杯水」指针没读到。
  const _asksSaying = /他说|她说|说过|提过|讲过|原话|哪句/.test(String(query || ''))
  const oldEvidenceSay = _asksSaying && (opt(o, opts, 'evidenceOld') === true || evWho === 'other' || evWho === 'missing') && _factLike && !correcting

  // 4) 缺槽：命中本题所问的槽，且没冷却/没超次数 → 只问一句
  const offerLog = opt(o, opts, 'offerLog')
  const gapState = gapOfferState(p, query, askType, offerLog, nowMs, T)
  let gapBlocked = ''
  if (gapState) {
    if (correcting) {
      // 纠错轮不问缺口（会变成审问）；纠错提示优先
      gapBlocked = 'correcting'
    } else if (!gapState.blocked) {
      return { mode: 'ask', reason: 'gap-ask', ask: gapState.question }
    } else {
      gapBlocked = gapState.blocked
    }
  }

  // 5) 未决冲突 → two；冲突对不在候选里 → 软说，不硬当定论
  const conflictPartner = findConflictPartner(top, items)
  if (conflictPartner) {
    return twoResult('two-conflict', [top, conflictPartner.partner], conflictNote(p, conflictPartner.partner.p))
  }
  const unresolvedOwn = unresolvedConflictIds(p)
  if (unresolvedOwn.length) {
    const ids = unresolvedOwn.slice(0, 2).map((x) => '#' + x).join('、')
    return addAmbigNote({
      mode: 'hedge',
      reason: 'conflict-unpaired',
      note: '这条挂着冲突（' + ids + '），可另一条没在候选里；别把它当定论',
    }, ambigGuess, ambigText)
  }

  // 6) 改口：intent 明确 → direct + 旧说法说明；判断不出来 → two（两条都摆）
  const sup = supersedeInfo(top, items)
  if (sup) {
    const res = supersedeResult(sup, intent, ambigGuess, ambigText)
    if (res) return res
  }

  // 7) 高分同题接近对 → two（pair 锁两条；不同题分差再小也不摆成两说）
  // H294：问句点名了某张卡的全标题（≥4 字）时，别拿「近重复另一张」把它拖成两说——
  // 用户点的是哪张就答哪张；证据不够再走软说/留空，不靠近重复硬摆两说。
    if (items.length >= 2 && !(compose && compose.modeHint === 'hedge' && compose.reason === 'conditional-record')) {
    const _topTitle = String(p.title || '').trim()
    const _namedTop = _topTitle.length >= 4 && String(query || '').includes(_topTitle)
    if (_namedTop) { /* 跳过 near-pair：点名卡优先 */ } else {
    const dfFn = dfFnOf(opt(o, opts, 'entityDf'))
    const entityOn = opt(o, opts, 'pairEntity') !== false
    const np = nearPairInfo(items[0], items[1], T, dfFn, entityOn)
    if (np) return twoResult('two-near-pair', [items[0], items[1]], nearPairNote(items[0].p, items[1].p, np.rel))
    }
  }

  // R-P1-05：组合缺口 / 冲突 / 排序不明 / 否定无极性 / 反事实 → 交 compose 判定五态。
  // 只处理 compose 明确给出的 hold / hedge / two / ask；direct 不覆盖 04 原有的低置信/软说。
  if (compose && compose.modeHint && compose.modeHint !== 'direct') {
    try {
      if (compose.modeHint === 'two') {
        const _pair = (Array.isArray(compose.selected) ? compose.selected : []).slice(0, 2).map((x) => (x && x.p ? x : null)).filter(Boolean)
        if (_pair.length >= 2) return twoResult(String(compose.reason || 'compose-two'), _pair, compose.note || '两种说法摆一起，按时间/口径分开说，别替人硬选。')
      }
      if (compose.modeHint === 'hold') {
        return { mode: 'hold', reason: String(compose.reason || 'compose-gap'), note: compose.note || '缺件/没记录，直说没记到，别硬凑。' }
      }
      if (compose.modeHint === 'hedge') {
        // 「哪天但只有估日期」沿用 04 自己的 time-estimated 软说（话术里要有「哪天没记准」）
        if (compose.reason !== 'time-estimated') {
          return { mode: 'hedge', reason: String(compose.reason || 'compose-gap'), note: compose.note || '证据不全/时间不明，软说并说明缺哪块。' }
        }
      }
      if (compose.modeHint === 'ask') {
        return { mode: 'ask', reason: String(compose.reason || 'compose-ask'), ask: compose.note || '缺一块，先问清。' }
      }
    } catch {}
  }
  // compose 明确判 direct（证据齐/口径明/时间有据）且没有待复核/低置信时，覆盖 04 的弱检索软说；
  // 不覆盖硬闸/冲突/改口/near-pair（那些已在上文先返回）。
  if (compose && compose.modeHint === 'direct' && compose.strong
    && compose.directOk !== false
    && /^(count-closed|compare-metric|order-text|order-version|order-label|order-span|order-first|path|check-rule)$/.test(String(compose.reason || ''))
    && !needsReview && !(c < T.confMid && !_e0)) {
    return { mode: 'direct', reason: String(compose.reason || 'compose-direct') }
  }

  // H203（R-P0-04）：有 E0 原话（evWho=user）的卡，置信只是写入时估的，不按"低置信/半信"软说。
  const _e0 = evWho === 'user'
  // 8) 内容置信 < 0.4 → 留空（有可问槽的话，第 4 步已经问过了）；有 E0 原话则不看这条
  if (c < T.confMid && !_e0) {
    const parts = ['这条我自己也存疑，不敢当答案']
    if (gapBlocked && gapBlocked !== 'correcting') parts.push(gapClause(gapBlocked, gapState.slot))
    return { mode: 'hold', reason: 'low-conf', note: joinNote(parts) }
  }

  // 9) 软说：待复核 / 半信 / 问时间而日期是估的 / 检索弱 / 原文没绑原话 / 缺槽问不了 / 歧义猜测
  const hedge = []
  const _orderCompare = /(?:哪句在前|哪句先|谁在前)/.test(String(query || '')) && items.length >= 2 && evWho === 'user'
  if (needsReview) hedge.push(['needs-review', '这条还挂着待复核，先当参考，别当板上钉钉'])
  if (c < T.confHigh && !_orderCompare && !_e0) hedge.push(['mid-conf', '这条只有半信，说的时候留个口，别当板上钉钉'])
  // 问“先后/谁先谁后”时，相对次序仍可直答（硬题 A01/A04：钟点标了（估），但先后关系是确定的）；
  // 只有单独问“哪天/什么时候”才因时间估的降软说。
  if (timeQ && timeEst && !/先后|谁先|哪个先|排序|先.*后|哪句在前|哪句先|谁在前/.test(query)) hedge.push(['time-estimated', '具体哪天没记准（时间估的），别报确切日子'])
  if (weak) hedge.push(['weak', weakClause])
  if (noQuote) hedge.push(['no-quote', '我记的是摘要，不一定是原话'])
  if (gapBlocked && gapBlocked !== 'correcting') hedge.push(['gap-' + gapBlocked, gapClause(gapBlocked, gapState.slot)])
  // 缺口冷却的优先级高于无原话降级（旧测试/旧行为要求 gap-cooldown 作为原因码）。
  if (noEvidenceFact) hedge.push(['no-evidence', '这条只记了摘要，没绑到你的原话；先当线索，别当板上钉钉'])
  if (oldEvidenceSay) hedge.push(['old-evidence', '这条是旧证据/摘要，不是你的原话；先当线索，别当板上钉钉'])
  if (ambigGuess) hedge.push(['ambig-guess', ambigText || '（我按最可能的那条答的，还有别的没报——要是问的不是这件，说一声。）'])
  if (hedge.length) {
    return { mode: 'hedge', reason: hedge[0][0], note: joinNote(hedge.map((x) => x[1])) }
  }

  // 10) 其余：直答（旧说法说明已在第 6 步带出；direct 不再加别的解释）
  return { mode: 'direct', reason: 'direct' }
}

/**
 * pair lock：`pickDiverse` / 注入侧截断之后，把 `two` 的两条强行补回。
 * 报告 2.4：two 时两条都必须进；limit=1 时也允许 2 条；核心层有一条时，另一条也要能看见。
 *
 * @param {Array} list     已选出来的条目（item 或 point，含 .p 的 item 最好）
 * @param {Array} pair     answerPolicy 给的 pair（[{id,...}]，或 item/point）
 * @param {number} limit   原本要几条；two 时至少保 pair 两条
 * @param {Array} [pool]   完整候选（用来按 id 取回原 item；不传就把 pair 元素原样塞回）
 * @returns {Array} 新数组，不原地改
 */
// H213（T-P0-07）：答法三态元记忆独立成字段——remembered（记得）/ vague（记糊/半信/软说）/ none（没记到）/
// need-slot（缺槽先问）/ two-say（两说）；随 ap/apWhy 一起进 pick-log/审计，方便对账与回归。
export function answerPolicy(input) {
  const r = answerPolicyBase(input)
  try {
    const mode = String((r && r.mode) || '')
    let state = 'none'
    if (mode === 'direct') state = 'remembered'
    else if (mode === 'two') state = 'two-say'
    else if (mode === 'ask') state = 'need-slot'
    else if (mode === 'hedge') state = 'vague'
    else if (mode === 'hold') state = (r && r.reason === 'no-candidates') ? 'none' : (r && r.reason === 'low-conf' ? 'vague' : 'none')
    r.meta = { state, mode, reason: String((r && r.reason) || '') }
  } catch {}
  return r
}

export function lockPair(list, pair, limit, pool) {
  const arr = Array.isArray(list) ? list.slice() : []
  const pairArr = Array.isArray(pair) ? pair : []
  const wanted = []
  for (const x of pairArr) {
    const id = idStr(asPoint(x) && asPoint(x).id !== undefined ? asPoint(x).id : (x && x.id))
    if (id !== null && !wanted.includes(id)) wanted.push(id)
  }
  if (!wanted.length) return arr
  const lim = Number.isFinite(Number(limit)) ? Math.max(0, Math.floor(Number(limit))) : arr.length
  const keep = Math.max(lim, wanted.length)
  const itemId = (x) => {
    const pt = asPoint(x)
    return pt ? idStr(pt.id) : null
  }
  const inArr = (id) => arr.some((x) => itemId(x) === id)
  let missing = wanted.filter((id) => !inArr(id))
  // 先摘掉靠后的非 pair 条，给 pair 腾位置；pair 自己一条都不许掉
  while (arr.length + missing.length > keep) {
    let cut = -1
    for (let i = arr.length - 1; i >= 0; i--) {
      const id = itemId(arr[i])
      if (id !== null && wanted.includes(id)) continue
      cut = i
      break
    }
    if (cut < 0) break
    arr.splice(cut, 1)
  }
  // 再按 pair 顺序把缺的补回；pool 里有原 item 就用原 item
  for (const id of wanted) {
    if (inArr(id)) continue
    let found
    if (Array.isArray(pool)) {
      for (const x of pool) {
        if (itemId(x) === id) {
          found = x
          break
      }
    }
  }

    if (found === undefined) {
      for (const x of pairArr) {
        const pt = asPoint(x)
        const xid = pt ? idStr(pt.id) : null
        if (xid === id) {
          found = x
          break
        }
      }
    }
    if (found !== undefined) arr.push(found)
    missing = missing.filter((m) => m !== id)
  }
  return arr
}
