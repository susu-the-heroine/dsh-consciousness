/**
 * 问型路由（E3 / 0.8.0）：给 memory_search 一个确定性的问型判断。
 *
 * 只服务一件事：**决定要不要走证据链**（以及后续按问型选预算/模板）。
 * 纯函数、无 IO、无依赖；不改变任何已有检索路径——非 multi-hop-relational 问型一律原样。
 *
 * 7 类：single-fact / temporal / multi-hop-relational / preference-profile /
 *       event-outcome / change-old / meta
 *
 * 实证来源（2026-12-28，H6 原型，内部 118 题）：
 *   - 多跳 8 题里 7 题进 multi-hop-relational（M01–M06、M08），M07「年糕是谁」保守留 single-fact；
 *   - 非多跳 110 题误触发 0（「乙海负责人」不被“负责人”拖走；「他有没有妹妹」先归 meta）；
 *   - 路由本身不改结果，只做分流。真实问句先 shadow 记录，不默认改路径。
 */
export const ROUTE_TYPES = [
  'single-fact',
  'temporal',
  'multi-hop-relational',
  'preference-profile',
  'event-outcome',
  'change-old',
  'meta',
]

// 关系桥接词：只有出现这些，才把问句升级为「多跳/关系」。
// 刻意不把「猫/养的」算进来：「他养的猫叫什么」是直接属性题，走链会把它拖进关系重排。
const MULTIHOP_CUES = /(姐姐|弟弟|哥哥|妹妹|合伙人|的负责人|朋友|同事|老板|家人|亲戚|书店|开的那|和谁|跟谁|一起做|一起干|一起搞)/
const MULTIHOP_PAT = /(是谁开的|谁开的|开的.{0,6}叫什么|和谁.{0,4}(?:一起|做|干|搞))/
const META_CUES = /(你记得|记得吗|还记得|说过|提过|答应|约定|承诺|欠着|归档箱|沉下去|检索记录|记忆里|翻出来|兑现)/
const CHANGE_CUES = /(以前|原来|原先|之前|曾经|改口|改过|改成|改到|改了|换手机|换了|不再|戒烟了|作废|现在.{0,3}(?:还|住|在|做))|(?:还.{0,6}吗)/
const TEMPORAL_CUES = /(什么时候|哪天|哪年|几月|几号|几日|周几|星期几|去年|今年|昨天|今天|明天|几点|多久|时间|日期)/
const PREF_CUES = /(喜欢|爱吃|吃不吃|香菜|忌口|怕冷|怕黑|习惯|爱好|偏好|性格|平时|一般|口味|讨厌|不爱|爱听|爱看|受不了)/
const EVENT_CUES = /(去了|去哪|干嘛|干什么|做什么|发生|结果|怎么样|摔|搬家|面试|滑雪|爬山|买了|参加|玩得|过生日|加班|开会|去过|当过|养过|谈过|聊了)/

/* ---- 英文问型（H18）：公开基准 LoCoMo/LME 是英文；H9 只认中文导致 E3 在英文下不触发 ---- */
const EN_META = /\b(remind me|you mentioned|previous (?:conversation|chat)|our (?:last|previous) (?:conversation|chat)|do you remember)\b/i
const EN_TEMPORAL = /\b(when (?:did|is|was|were|has|have|does|do)|what (?:time|date|day|year|month)|which (?:day|month|year)|how long (?:ago|had|has|have|did)|how many (?:days|weeks|months|years|hours|minutes) (?:had passed|have passed|passed|before|after|ago|since)|between .+ and .+|ago\b|(?:days|weeks|months|years) (?:had passed|before|after|since))\b/i
const EN_CHANGE = /\b(previous|previously|formerly|used to|no longer|anymore|currently|now|before (?:getting|i|the|my|his|her)|old|former|new .* before)\b/i
const EN_PREF = /\b(suggest|suggestions?|recommend|recommendations?|tips|advice|prefer|favorite|favourite|hate|dislike)\b/i
const EN_INFER = /\b(would|might|likely|probably|consider|describe|attributes?|personality|traits?|relationship|related|compare|compared|difference|similar|both|together|each other|shared|common|share|apart from|besides|other than|instead of|rather than|in what ways?|why|percentage|total|offer|offers|provide|provides|include|includes)\b/i
const EN_WH = /^(?:who|whose|where|which|how many|how much|in what ways?|what (?:people|places|things|activities|countries|subject|area|emotions|changes|ways|nickname|attributes|traits|personality|alternative|underlying|european|us )|what (?:are|were) (?:some |the )?(?:changes|ways|things))\b/i
const EN_WHAT_AUX = /^what [a-z]+ (?:has|have|had|does|do|did|is|are|was|were) /i
const EN_DO_AND = /^(?:do|does|did) .+ and .+/i

function classifyEnglish(q) {
  const pick = (type, m) => ({ type, cue: String(m || '').slice(0, 24), chain: type === 'multi-hop-relational' })
  let m = q.match(EN_META)
  if (m) return pick('meta', m[1])
  m = q.match(EN_TEMPORAL)
  if (m) return pick('temporal', m[1])
  m = q.match(EN_CHANGE)
  if (m) return pick('change-old', m[1])
  m = q.match(EN_PREF)
  if (m) return pick('preference-profile', m[1])
  m = q.match(EN_INFER) || q.match(EN_WH) || q.match(EN_WHAT_AUX) || q.match(EN_DO_AND)
  if (m) return pick('multi-hop-relational', m[1] || m[0])
  // 其它英文问句：单跳/事实（默认不走链，避免动 LoCoMo single-hop 的 96%）
  return pick('single-fact', '')
}

/**
 * 7 类问型路由（确定性规则）。
 * @returns {{type:string, cue:string, chain:boolean}}
 */
export function classifyQuery(query) {
  const q = String(query || '').trim()
  if (!q) return { type: 'single-fact', cue: '', chain: false }
  // 纯英文（无中文）走英文问型；中英混排仍走中文规则（产品中文问句口径不变）。
  if (!/[\u4e00-\u9fff]/.test(q)) return classifyEnglish(q)
  const pick = (type, m) => ({ type, cue: String(m || ''), chain: type === 'multi-hop-relational' })
  // 0) 是非/存否问句（有没有/是不是）先归 meta：防「他有没有妹妹」被“妹妹”拖进多跳。
  let m = q.match(/(有没有|是不是|是否)/)
  if (m) return pick('meta', m[1])
  // 1) 多跳/关系：关系桥接词优先于时间/改口（「他姐姐的书店在哪条路」不该被 temporal 抢走）。
  m = q.match(MULTIHOP_CUES) || q.match(MULTIHOP_PAT)
  if (m) return pick('multi-hop-relational', m[1] || m[0])
  // 2) meta（记得吗/约定/归档/说过）优先于 temporal。
  m = q.match(META_CUES)
  if (m) return pick('meta', m[1] || m[0])
  // 3) 改口/旧值/现状。
  m = q.match(CHANGE_CUES)
  if (m) return pick('change-old', m[1] || m[0])
  // 4) 时间。
  m = q.match(TEMPORAL_CUES)
  if (m) return pick('temporal', m[1] || m[0])
  // 5) 偏好/画像。
  m = q.match(PREF_CUES)
  if (m) return pick('preference-profile', m[1] || m[0])
  // 6) 事件/结果。
  m = q.match(EVENT_CUES)
  if (m) return pick('event-outcome', m[1] || m[0])
  return pick('single-fact', '')
}

/** 只要问型字符串。 */
export function routeOf(query) {
  return classifyQuery(query).type
}

/** 是否走证据链的问型（当前只有 multi-hop-relational）。 */
export function isChainRoute(query) {
  return classifyQuery(query).chain === true
}

/**
 * H75 深答路由（旁路，不改 classifyQuery/isChainRoute 行为）。
 * 触发：multi-hop / 开放域 / 聚合 / why / how-long / how-many / 比较 / 列表；
 * 不触发：单跳事实、纯 when/哪天/什么时候、单纯记忆元问法。
 * 英文收紧：避免 single 误触发（H18 的 44% 教训）；纯 English when 不走。
 * @returns {{deep:boolean, type:string, cue:string, reasons:string[]}}
 */
export function deepRoute(query) {
  const q = String(query || '').trim()
  if (!q) return { deep: false, type: 'single-fact', cue: '', reasons: ['empty'] }
  const base = classifyQuery(q)
  const whyOrHow = /(为什么|为何|怎么|如何|多久|多长时间|多少次|几次|why|how long|how many|how much|describe|recommend|suggest|would|might|likely|compare|difference|区别|比较|共同|一起|除了|apart from|besides|other than|shared|common|both|each)/i
  const aggregate = /(哪些|哪几|分别|各自|几次|多少次|多久|多长时间|几个|几条|所有|全部|列举|都有|有什么|有什么|both|each|shared|common|together|apart from|besides|other than|\band\b)/i
  // H92（H75 v1）：补英文 open/list 问型——"What are the names of…/What are some…/What kind of…/What items…"。
  const englishOpen = [
    /\bwhat (?:are|were) (?:the )?(?:names|kinds|types|items|things|foods|activities|places|people|ways|reasons|sorts)\b/i,
    /\bwhat (?:are|were) some\b/i,
    /\bwhat (?:kind|type|sort) of\b/i,
    /\bwhat (?:items|things|foods|activities|places|people|ways|reasons)\b/i,
  ].some((re) => re.test(q))
  const open = whyOrHow.test(q) || englishOpen || /(哪些|哪几|分别|各自|列举|有哪些|有什么|都有什么|都有谁|各是什么|各是多少|各多少)/.test(q)
  const multi = base.type === 'multi-hop-relational' || base.chain === true
  // "When did X start/begin…" 是带事件起点的日期题：允许深答补日期证据；纯 when 仍不触发。
  const whenStart = /(?:when did|when does|when was|when were|什么时候开始|何时开始|哪年开始|从什么时候开始)[^?]{0,48}?(?:start|begin|began|started|开始)/i.test(q)
  const pureTemporal = base.type === 'temporal' && !open && !multi && !whenStart
  let deep = false
  const reasons = []
  if (multi) { deep = true; reasons.push('multi-hop') }
  if (open) { deep = true; reasons.push('open/aggregate') }
  if (whenStart) { deep = true; reasons.push('when-start') }
  if (aggregate.test(q) && base.type !== 'meta' && base.type !== 'change-old') { deep = true; reasons.push('aggregate') }
  if (pureTemporal) { deep = false; reasons.push('pure-temporal') }
  if (base.type === 'meta' && !open && !multi) { deep = false; reasons.push('meta-only') }
  if (base.type === 'single-fact' && !open && !multi && !aggregate.test(q)) { deep = false; reasons.push('single-fact') }
  if (base.type === 'change-old' && !open && !multi) { deep = false; reasons.push('change-only') }
  if (base.type === 'preference-profile' && !open && !multi && !aggregate.test(q)) { deep = false; reasons.push('preference-single') }
  return { deep, type: base.type, cue: base.cue || '', reasons: [...new Set(reasons)] }
}
