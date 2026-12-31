/**
 * H267（R-P1-13）· 外部事件 / 外部建议的归因 + 事件轨/建议轨守卫
 * ============================================================
 * 自动抽取里，有些话不是“他发生了/他决定了”，而是：
 *   - 外部事件：路演邀约、主办方通知、平台活动、面试/合作邀约 → 写 event 卡，标 external_event，不写成他的事；
 *   - 外部建议：别的 AI / 别人建议他怎么做 → 写建议卡，标 other_ai + hedge + 低置信（上限 0.55–0.58），不写成他的决定；
 *   - 转贴：QQ 群聊/带昵称(别名)的转贴 → 只当“他给我看过”，自动写不落成他的事实（N03 仍 0 写）。
 *
 * R-P1-13 续：给自动写入口开“事件轨/建议轨”白名单，并在这里把候选卡片的硬约束说清楚：
 *   - 事件卡：kind 固定 fact、category 固定 ['事件']、sourceClass=external_event、
 *     assertionMode=external_event、origin=external、confidence 0.60；不得写“他说/他决定/他答应”；
 *     没有事件锚（时间/邀约/主办方）的候选不收；规则/约定/身份句不收。
 *   - 建议卡：kind 固定 fact、category ['外部建议']、sourceClass=other_ai、assertionMode=advice、
 *     origin=external、hedge=true、confidence 0.55；标题带“外部建议：”；个人事实/身份断言不收。
 *   - 候选可以绕过入口直接喂 writeCandidates；writeCandidates 里对轨道候选再跑一遍同样守卫。
 *
 * 只做规则判定，不调模型、不落盘；用户手动 memory_add 不经过这里。
 */
const ADVICE_RE = new RegExp([
  '(?:别的|其他|另一个|某)\\s*(?:AI|ai|模型|大模型|助手|豆包|kimi|deepseek|gpt|claude)\\s*(?:说|给的|写的|建议|评审|回复|认为|提醒|劝)',
  '|(?:ChatGPT|GPT|Claude|文心|通义|Kimi|豆包|DeepSeek)\\s*(?:说|建议|认为|提醒|给的|写的|评审|回复|让我|劝我)',
  '|(?:朋友|老师|前辈|某人|网友|群里的人)\\s*.{0,8}(?:建议|劝|提醒)(?:他|你)',
  '|(?:^|[\\s，。；：、,.;:])(?:AI|ai)\\s*(?:建议|提醒|认为|劝)',
].join(''), 'i')

// 事件锚：强邀约/主办方 + 硬时间/议题；只命中“路演/邀请”这种话题词不算事件（N04 的“路演口径”不误成事件）。
const EVENT_STRONG_RE = /(?:邀约|邀请函|请查收|回这个@|会议邀请|面试邀约|合作邀约|主办方|活动方|组委会|平台通知|发来邀请|提醒您|路演邀约)/
const EVENT_TOPIC_RE = /(?:路演|项目展示|峰会|论坛|闭门会|评审|答辩|面试|腾讯会议|会议|活动|BP|bp)/
const EVENT_TIME_RE = /(?:\d{1,2}\s*月\s*\d{1,2}\s*[日号]|\d{1,2}:\d{2}|北京时间|(?:本?周|下周|这周|周)[一二三四五六日天]|星期[一二三四五六日天]|\d{4}[-/年]\d{1,2}[-/月]\d{1,2})/

// 转贴：带时间戳的发言头，或 QQ 常见“昵称(别名):”行首（N03 脱敏短 quote 没有时间戳也要认出来）。
const RELAY_TS_RE = /(?:^|\n)\s*[^\s:：]{1,24}(?:\([^)]{1,24}\))?\s*[:：]\s*\d{1,2}[-/月]\d{1,2}\s+\d{1,2}:\d{2}/
const QQ_SPEAKER_RE = /(?:^|\n)\s*[\u4e00-\u9fa5A-Za-z0-9_]{2,20}\([\u4e00-\u9fa5A-Za-z_]{1,20}\)\s*[:：]/

// 事件/建议轨硬约束：规则/约定/身份不混入；不把本人决策/答应写成事件或外部建议。
const RULE_PROMISE_RE = /(?:以后都|以后不许|从今往后|这是规矩|规矩是|规则是|不许|不准|严禁|绝对禁止|绝对不许|禁止|记住|别再提|别再问|不要再提|答应|承诺|保证|约定|说好了|一言为定)/
const IDENTITY_CLAIM_RE = /(?:已满\s*18|18\s*岁|独立签字|已(?:经)?办(?:理)?休学|休学|在校|全职(?:投入)?\s*(?:约\s*)?\d+\s*(?:小时|h)|学历|身份证|护照号|真实姓名|本名是)/
const PERSONAL_CLAIM_RE = /(?:他|她|苏苏侠|苏总|本人|用户)\s*(?:说|表示|答应|答允|同意|确认|决定|接受|拒绝|承诺|保证|已答应|已同意|已确认|已决定|已接受|已满|已办|已经办|已签|已全职|已投入|已收到|已提交|已发送|已报名|要去|准备|打算|觉得|认为|怕|担心|喜欢|讨厌|想)/
const ADVICE_HINT_RE = /(?:建议|意见|口径|话术|改法|证据|核查|参考|提醒|注意|写法|表述|评估|策略|优先|不要|别把|回答|准备)/

export const EXTERNAL_EVENT_POLICY = Object.freeze({
  track: 'external_event',
  kind: 'fact',
  category: '事件',
  sourceClass: 'external_event',
  assertionMode: 'external_event',
  origin: 'external',
  attribution: 'external-event',
  confidence: 0.6,
  hedge: false,
  maxCards: 1,
})
export const EXTERNAL_ADVICE_POLICY = Object.freeze({
  track: 'other_ai',
  kind: 'fact',
  category: '外部建议',
  sourceClass: 'other_ai',
  assertionMode: 'advice',
  origin: 'external',
  attribution: 'other-ai',
  confidence: 0.55,
  hedge: true,
  maxCards: 1,
})

export function isRelayLike(text) {
  const s = String(text || '')
  if (!s) return false
  return RELAY_TS_RE.test(s) || QQ_SPEAKER_RE.test(s)
}

export function isExternalEventText(text) {
  const s = String(text || '')
  if (!s) return false
  const strong = EVENT_STRONG_RE.test(s)
  const topic = EVENT_TOPIC_RE.test(s)
  const time = EVENT_TIME_RE.test(s)
  if (strong && (time || topic)) return true
  return topic && time
}

export function isAdviceLike(text) {
  const s = String(text || '')
  return !!s && ADVICE_RE.test(s)
}

/** 用户消息闸 kind → 自动写轨道；只有 self / external-event / other-ai 可走。 */
export function trackFromGateKind(kind) {
  const k = String(kind || '')
  if (k === 'self') return 'self'
  if (k === 'external-event') return 'external_event'
  if (k === 'other-ai') return 'other_ai'
  return ''
}

/**
 * 候选来源归类：转贴 > 别的 AI > 外部事件 > null。
 * 别的 AI 优先于路演/时间——N04 这类“路演 Q&A 改写建议”不能因含“路演”误成事件。
 */
export function classifySource(text) {
  const s = String(text || '')
  if (!s) return null
  if (isRelayLike(s)) {
    return {
      sourceClass: 'relay', assertionMode: 'relay', origin: 'external', hedge: false, confidence: 0.6,
      label: '转贴（非本人原话），不是他的事',
    }
  }
  if (ADVICE_RE.test(s)) {
    return {
      sourceClass: 'other_ai', assertionMode: 'advice', origin: 'external', hedge: true, confidence: 0.58,
      label: '外部建议（别人/AI），不是他的决定',
    }
  }
  if (isExternalEventText(s)) {
    return {
      sourceClass: 'external_event', assertionMode: 'external_event', origin: 'external', hedge: false, confidence: 0.6,
      label: '外部事件（组织方/邀约），不是他的事',
    }
  }
  return null
}

/**
 * 轨道候选硬守卫 + 规范化。返回 { ok, candidate, track, policy? } 或 { ok:false, track, why }。
 * 非事件/建议轨原样放行（普通 self 候选仍由 writeCandidates 的常规逻辑处理）。
 */
export function prepareTrackedCandidate(cand, track) {
  const c = { ...(cand || {}) }
  if (track !== 'external_event' && track !== 'other_ai') return { ok: true, candidate: c, track: 'self' }
  const base = [c.title, c.text, c.quote].filter(Boolean).join(' ')
  if (!base.trim()) return { ok: false, track, why: 'empty' }
  if (RULE_PROMISE_RE.test(base)) return { ok: false, track, why: 'rule-promise' }
  if (IDENTITY_CLAIM_RE.test(base)) return { ok: false, track, why: 'identity' }
  // “不是他确认的事实/不是他说的”这种自我限定不算他的主张，先剥掉再判个人断言。
  const claimBase = base
    .replace(/不是(?:他|她|本人|用户)(?:确认|说|决定|答应|同意|承诺|保证)(?:的)?(?:事实|话|决定)?/g, '')
    .replace(/非(?:他|她|本人|用户)(?:确认|主张|决定|承诺)/g, '')
  if (track === 'external_event') {
    if (PERSONAL_CLAIM_RE.test(claimBase)) return { ok: false, track, why: 'personal-claim' }
    if (!isExternalEventText(base)) return { ok: false, track, why: 'not-event' }
    c.kind = 'fact'
    c.category = ['事件']
    c.hedge = false
    // 卡片正文里把“谁发的”说清楚；sourceClass/attribution 之外再给读侧一句来源。
    if (!/组织方|主办方|邀请方|活动方|组委会|平台|评委|评审|面试官|对方/.test(String(c.text || ''))) {
      c.text = '外部组织方消息（转贴）：' + String(c.text || '')
    }
    return { ok: true, candidate: c, track: 'external_event', policy: EXTERNAL_EVENT_POLICY }
  }
  // 外部建议：个人事实/身份断言一律不收；必须像“建议/口径/证据/改法”，不收成他的事实。
  if (PERSONAL_CLAIM_RE.test(claimBase)) return { ok: false, track, why: 'personal-claim' }
  if (!ADVICE_HINT_RE.test(base)) return { ok: false, track, why: 'not-advice' }
  c.kind = 'fact'
  c.category = ['外部建议']
  c.hedge = true
  if (!/^外部建议/.test(String(c.title || ''))) c.title = '外部建议：' + String(c.title || '')
  return { ok: true, candidate: c, track: 'other_ai', policy: EXTERNAL_ADVICE_POLICY }
}
