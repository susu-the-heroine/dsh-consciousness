/**
 * 自动写前的“谁说的/能不能写”闸。
 * 纯规则、零 LLM；只读文本，不落盘。原则：元数据优先 + 文本窄锚点兜底，
 * 不拿“子智能体/后台任务/别的AI/路演”这种宽词误杀真人。
 *
 * 2026-12-26 研究 16：464 条真人发言里 19 条不是他本人原话；
 * 现行 hasSecret 对账号+邮箱+口令、签名 URL、申报材料全漏。
 */
import { hasSecret, stripSignedUrls } from './privacy.js'

const HOST_RE = /(?:Current working directory\s*[:：]|Current DSH file policy|sandbox:policy|Current runtime context|Updated instructions from:)/i
const REPEAT_RE = /^You are repeating the exact same tool call/i
const TIME_RE = /^Time sampled while preparing/i
const RELAY_RE = /(?:^|\n)\s*[^\s:：]{1,24}(?:\([^)]{1,24}\))?\s*[:：]\s*\d{1,2}[-/月]\d{1,2}\s+\d{1,2}:\d{2}/
// 2026-12-31（R-P1-13）：QQ 转贴脱敏后常只剩“昵称(别名): ……”、没有时间戳（H461 报的短 quote 闸漏）。
// 只认行首 ASCII 括号别名（内层只允许中文/字母/下划线，避免把“路演(12-29):”这类事件时间当转贴）。
const QQ_SPEAKER_RE = /(?:^|\n)\s*[\u4e00-\u9fa5A-Za-z0-9_]{2,20}\([\u4e00-\u9fa5A-Za-z_]{1,20}\)\s*[:：]/
// 2026-12-31（R-P1-13）：别的 AI 不再要求 ≥150 字——N04 的脱敏短 quote（约百字）也要认出来；
// 只认“别的/其他 AI + 说/建议…”或知名模型名 + 说/建议…，正常聊“豆包和通义千问”不误伤。
const OTHER_AI_RE = /(?:^|[\s，。；：、])(?:(?:别的|其他|另一个|某)\s*(?:AI|ai|模型|大模型|助手|豆包|kimi|deepseek|gpt|claude)\s*(?:说|给的|写的|建议|评审|回复|认为|提醒|不是)|(?:ChatGPT|GPT|Claude|文心|通义|Kimi|豆包|DeepSeek)\s*(?:说|建议|认为|提醒|给的|写的|评审|回复))/i
const FORM_FIELDS = ['项目名称', '项目所属领域', '项目阶段', '办公城市', '一句话概括', '联系电话', '微信号', '出生日期', '邮箱', '最高学历', '核心创始人', '推荐人', '团队']
const FILE_ONLY_RE = /^@?(?:[A-Za-z]:[\\/]|\/)[^\n]+$/
const INVITE_RE = /回这个@|请查收|邀请函|路演邀约|会议邀请|提醒您/
const OPTOUT_RE = /不是让你写|用不着分析我家|别写进|不要写进|别记|不要记|不用记/
const SIGNED_URL_RE = /[?&](?:AccessKeyId|Signature|Expires|X-Amz-[A-Za-z-]+|token|sig|sign)=/i
const ACCOUNT_MAIL_RE = /(?:注册好了|账密|密码\s*[:：]|账号\s*[:：])[\s\S]{0,80}?[^\s@]+@[^\s@]+\.[A-Za-z]{2,}/
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/
const QQ_RE = /(?:QQ\s*[:：]?\s*\d{5,}|Tencent Files\\\d+)/i
const ECHO_MIN_CHARS = 600
const ECHO_MIN_COVER = 0.60

/** 用户把助手整段回复复述/贴回来时，5-gram 覆盖率（只看 ≥600 字的）。 */
export function assistantEchoCoverage(text, assistantTexts = []) {
  const u = String(text || '').replace(/\s+/g, '')
  if ([...u].length < ECHO_MIN_CHARS) return 0
  const grams = new Set()
  const uc = [...u]
  for (let i = 0; i + 4 < uc.length; i++) grams.add(uc.slice(i, i + 5).join(''))
  if (!grams.size) return 0
  const pool = new Set()
  for (const a of (Array.isArray(assistantTexts) ? assistantTexts : [])) {
    const ac = [...String(a || '').replace(/\s+/g, '')]
    for (let i = 0; i + 4 < ac.length; i++) pool.add(ac.slice(i, i + 5).join(''))
  }
  if (!pool.size) return 0
  let hit = 0
  for (const g of grams) if (pool.has(g)) hit++
  return hit / grams.size
}

export function isAssistantEcho(text, assistantTexts = []) {
  return assistantEchoCoverage(text, assistantTexts) >= ECHO_MIN_COVER
}

function fieldCount(s) {
  let n = 0
  for (const k of FORM_FIELDS) if (s.includes(k)) n++
  return n
}

/** 返回 { kind, why }；kind 为 self 时才可以考虑自动写。 */
export function classifyUserMessage(text, opts = {}) {
  const s = String(text || '').trim()
  if (!s) return { kind: 'empty', why: 'empty' }
  // 签名 URL 先剥参再判：链接是临时凭证，参数不进分类/提示词；链接后面的决定要留下。
  // 只带链接、没有实质内容（剥完 URL 后不足 8 字）仍按凭证拒收。
  const ss = stripSignedUrls(s)
  const hadSigned = ss !== s
  if (REPEAT_RE.test(s)) return { kind: 'automated', why: 'repeat-tool-warning' }
  if (TIME_RE.test(s)) return { kind: 'automated', why: 'time-sampled' }
  if (s.length > 400 && HOST_RE.test(s) && (s.match(/Current working directory|Current DSH file policy|sandbox:policy|Current runtime context|Updated instructions from:/gi) || []).length >= 2) {
    return { kind: 'host-context', why: 'runtime-pasted' }
  }
  if (s.length <= 80 && FILE_ONLY_RE.test(s.replace(/^@\s*/, '').trim())) return { kind: 'file', why: 'attachment-only' }
  if (RELAY_RE.test(s) || QQ_SPEAKER_RE.test(s)) return { kind: 'relay', why: 'qq-forward' }
  if (OTHER_AI_RE.test(s)) return { kind: 'other-ai', why: 'quoted-other-ai' }
  if (s.length >= 1200 && fieldCount(s) >= 5) return { kind: 'material', why: 'form-material' }
  const lines = s.split(/\r?\n/).filter(Boolean)
  if (lines.length >= 8 && s.length >= 200) {
    const uniq = new Set(lines.map((x) => x.trim())).size
    if (uniq / lines.length <= 0.5) return { kind: 'loop', why: 'model-loop' }
  }
  if (INVITE_RE.test(s) && /\d{1,2}\s*月\s*\d{1,2}\s*日|\d{1,2}:\d{2}/.test(s)) return { kind: 'external-event', why: 'invite' }
  if (OPTOUT_RE.test(s)) return { kind: 'optout', why: 'opt-out' }
  if (ACCOUNT_MAIL_RE.test(ss) || hasSecret(ss)) return { kind: 'credential', why: 'secret-or-signed-url' }
  if (hadSigned) {
    const rest = ss.replace(/https?:\/\/[^\s]+/gi, '').replace(/[\[\]（）()<>:：,，。；;、\s]/g, '')
    if (rest.length < 8) return { kind: 'credential', why: 'signed-url-only' }
  }
  if (EMAIL_RE.test(ss) || QQ_RE.test(ss)) return { kind: 'pii', why: 'email-or-qq' }
  if (s.length >= 600 && /^#{1,4}\s|\*\*[^*\n]{2,}\*\*|^-\s/m.test(s) && /(建议|评审|话术|演讲稿|Q&A|改法|口径)/.test(s)) {
    return { kind: 'assistant', why: 'assistant-like-long' }
  }
  // 2026-12-26：他把助手整段回复复述/贴回来，不能算他的原话。≥600 字、5-gram 覆盖 ≥0.60 才拦。
  if (ss.length >= ECHO_MIN_CHARS && isAssistantEcho(ss, opts.assistantTexts || [])) {
    return { kind: 'assistant', why: 'assistant-echo-5gram' }
  }
  return { kind: 'self', why: 'ok' }
}

/**
 * 归属标签：写进 raw 的 attribution 字段，让证据层能分清「他本人说的 / 转贴 / 别的 AI / 材料 / 凭据」。
 * self 就是本人原话；其余沿用 classifyUserMessage 的 kind。
 */
export function attributionOf(text) {
  try {
    const k = classifyUserMessage(text).kind
    return k || 'self'
  } catch {
    return 'unknown'
  }
}
