/**
 * 脱敏
 * ====
 *
 * 原话档案要忠实，但不必留下证件号和密钥。
 *
 * 两件事分开做，别混：
 *   遮蔽  原话照写，但把敏感串换成稳定 token——同一个号永远同一个 token，
 *         所以「他提过手机号」这个事实保住了，号码没有了
 *   拒收  像凭据、证件的句子，根本不写进记忆卡（写进去也没意义）
 *
 * token 是 sha256 前 12 位：不可逆、不可猜、可对账。
 * 2026-12-26：6 位只有 24 bit，几万个号就可能撞；加长到 12 位（48 bit）。
 * 旧 raw/卡里的 6 位 token 保留不动；新写入统一用 12 位。
 */
import { createHash } from 'node:crypto'

/* 签名 URL：带临时凭证参数的链接。整条链接没有记忆价值，参数更不能进 raw/记忆卡。 */
const RE_URL = /https?:\/\/[^\s<>"'）)】]+/gi
const RE_SIGNED_QUERY = /[?&](?:AccessKeyId|Signature|Expires|X-Amz-[A-Za-z-]+|X-Goog-[A-Za-z-]+|token|sig|sign|OSSAccessKeyId|security-token|policy|key-pair-id)=/i

/** 把带签名参数的 URL 剥成「路径 + 已剥参」，保留决定，不保留 AccessKey/Signature/Expires。 */
export function stripSignedUrls(text) {
  return String(text || '').replace(RE_URL, (u) => {
    if (!RE_SIGNED_QUERY.test(u)) return u
    const base = u.split(/[?#]/)[0]
    return base + '?[已剥参]'
  })
}

/** 去掉 URL（自动抽取候选里不写链接；N02：决定留下，链接不写）。 */
export function stripUrls(text) {
  return String(text || '').replace(RE_URL, ' ').replace(/\s+/g, ' ').trim()
}

function tok(kind, raw) {
  const h = createHash('sha256').update(String(raw)).digest('hex').slice(0, 12)
  return '<' + kind + ':' + h + '>'
}

/* 手机号：中国大陆 11 位，前后不能再接数字 */
const RE_PHONE = /(?<!\d)1[3-9]\d{9}(?!\d)/g
/* 身份证：18 位，末位可能是 X */
const RE_ID = /(?<!\d)\d{17}[\dXx](?!\d)/g
/* 银行卡：16~19 位纯数字（身份证那轮已经先处理掉） */
const RE_CARD = /(?<!\d)\d{16,19}(?!\d)/g
/* 带前缀的密钥 */
const RE_KEYS = [
  /\b(sk-[A-Za-z0-9\-_]{16,})/g,
  /\b(npm_[A-Za-z0-9]{16,})/g,
  /\b(gh[pousr]_[A-Za-z0-9]{16,})/g,
  /\b(AKIA[0-9A-Z]{16})\b/g,
]
/* 「密码是 xxx」「token: xxx」这种 */
const RE_NAMED_SECRET =
  /((?:密码|口令|password|passwd|token|密钥)\s*[:：=是]\s*)([^\s，。；;、,]{4,})/gi
/* H232（T-P1-15）：PII——邮箱、QQ（带上下文，别把普通数字串当 QQ） */
const RE_EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g
const RE_QQ = /((?:QQ|qq|扣扣|Q号|q号)\s*[:：=是]?\s*)(\d{5,12})/g
const RE_QQ_AT = /([A-Za-z0-9._%+-]+@qq\.com)/gi

/** 遮蔽：把敏感串换成稳定 token。同一串永远换出同一个 token。 */
export function mask(text) {
  let s = stripSignedUrls(String(text || ''))
  if (!s) return s

  s = s.replace(RE_PHONE, (m) => tok('phone', m))
  s = s.replace(RE_ID, (m) => tok('id', m))
  s = s.replace(RE_CARD, (m) => tok('card', m))
  s = s.replace(RE_EMAIL, (m) => tok('email', m))
  s = s.replace(RE_QQ, (_all, head, q) => head + tok('qq', q))
  for (const re of RE_KEYS) s = s.replace(re, (m) => tok('key', m))
  s = s.replace(RE_NAMED_SECRET, (_all, head, secret) => head + tok('secret', secret))

  return s
}

/** 所有敏感串模式——**只此一张表**，遮蔽与拒收都从它来 */
const PATTERNS = [RE_PHONE, RE_ID, RE_CARD, ...RE_KEYS, RE_NAMED_SECRET]

/**
 * 这句话里有没有敏感串（要不要拒收，用它判断）
 *
 * 2026-12-04：这里原来把每条正则**又抄了一遍**。11-20 已经因为「抄了两张表、只改一张」
 * 出过事（「token: abcd1234」会被打码、却照样写进记忆卡）。现在两份共用 `PATTERNS`，
 * 加一条只需要加在一个地方。
 */
export function hasSecret(text) {
  const s = String(text || '')
  if (!s) return false
  for (const re of PATTERNS) {
    re.lastIndex = 0
    if (re.test(s)) return true
  }
  return false
}

/** 凭据位置（不是凭据本体，而是「凭据文件/目录」被写进记忆）：标 credential-adjacent。 */
export function credentialAdjacent(text) {
  const s = String(text || '')
  if (!s) return false
  return /(?:credentials?|token|secret|\.env|id_rsa|api[_-]?key|密钥|凭据|令牌)[^\s，。；]{0,16}(?:文件|路径|txt|json|yaml|env|目录|里|下)|(?:C:\\|~\/|\.dsh[\\/])[^\s，。；]*(?:token|key|credential|secret)/i.test(s)
}

/** PII 类别（默认最小化 + 标 sensitive 用）：邮箱/QQ/手机/证件/卡/地址/健康/第三人。 */
export function piiKinds(text) {
  const s = String(text || '')
  const out = new Set()
  if (!s) return []
  if (/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(s)) out.add('email')
  if (/(?:QQ|qq|扣扣|Q号|q号)\s*[:：=是]?\s*\d{5,12}/.test(s) || /[A-Za-z0-9._%+-]+@qq\.com/i.test(s)) out.add('qq')
  if (/(?<!\d)1[3-9]\d{9}(?!\d)/.test(s)) out.add('phone')
  if (/(?<!\d)\d{17}[\dXx](?!\d)/.test(s)) out.add('id')
  if (/(?<!\d)\d{16,19}(?!\d)/.test(s)) out.add('card')
  if (/(?:省|市|区|县|街道|路|街|小区|号楼|单元|门牌|住址|地址|家在)[^\s，。；]{1,24}/.test(s)) out.add('address')
  if (/(?:哮喘|阑尾炎|骨折|手术|住院|诊断|病史|过敏|抑郁|焦虑症|癌|病历|吃药|医院)/.test(s)) out.add('health')
  if (/(?:我(?:妈|爸|哥|姐|弟|妹|朋友|同事|同学)|他(?:妈|爸|老婆|老公|女朋友|男朋友|朋友|同事)|她(?:妈|爸|老公|老婆|男朋友|女朋友|朋友|同事))/.test(s)) out.add('third-party')
  if (hasSecret(s)) {
    for (const re of PATTERNS) {
      re.lastIndex = 0
      if (re.test(s)) {
        if (re === RE_KEYS[0] || re === RE_KEYS[1] || re === RE_KEYS[2] || re === RE_KEYS[3] || re === RE_NAMED_SECRET) out.add('credential')
        else if (re === RE_PHONE) out.add('phone')
        else if (re === RE_ID) out.add('id')
        else if (re === RE_CARD) out.add('card')
      }
      re.lastIndex = 0
    }
  }
  if (credentialAdjacent(s)) out.add('credential-adjacent')
  return [...out]
}

/** 脱敏口径注脚：token 只防明文，不防关联推断——别把 mask 说成匿名。 */
export const MASK_NOTE = '脱敏≠匿名：<phone/email/qq/...> token 只遮明文，防不了关联推断；原始 raw 由你保管。'

/* H374（T-P1-15 强隐私档）：默认导出只遮凭据/手机/证件/邮箱/QQ；
 * 要对外分享时，可显式开 strong——把地址、病名/就医词、第三人关系词也换 token。
 * 这是有损的：语义会缺，只适合“只证明有这段记忆、不露出内容”的场合。默认关。 */
const RE_STRONG_ADDRESS = /(?:省|市|区|县|街道|小区|号楼|单元|门牌|住址|地址)[^\s，。；]{1,24}|(?:[\u4e00-\u9fa5]{2,8}(?:路|街|大道))[\u4e00-\u9fa5A-Za-z0-9-]{0,20}/g
const RE_STRONG_HEALTH = /(?:哮喘|阑尾炎|骨折|手术|住院|诊断|病史|过敏|抑郁|焦虑症|癌|病历|吃药|医院)/g
const RE_STRONG_THIRD = /(?:我(?:妈|爸|哥|姐|弟|妹|朋友|同事|同学)|他(?:妈|爸|老婆|老公|女朋友|男朋友|朋友|同事)|她(?:妈|爸|老公|老婆|男朋友|女朋友|朋友|同事))/g

export function maskStrong(text) {
  let s = mask(text)
  if (!s) return s
  s = s.replace(RE_STRONG_ADDRESS, (m) => tok('address', m))
  s = s.replace(RE_STRONG_HEALTH, (m) => tok('health', m))
  s = s.replace(RE_STRONG_THIRD, (m) => tok('third', m))
  return s
}

export const MASK_NOTE_STRONG = MASK_NOTE + ' 强隐私档还会把地址/病名/第三人关系词换 token（有损，语义会缺）。'
