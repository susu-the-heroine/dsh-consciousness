/**
 * H257（T-P1-10）· 主动提及分寸
 * =============================
 * 「她自己冒上来」的那条（不是用户问的）才受这道闸：
 *   - 敏感项（健康/家庭/钱/感情/创伤/旧冲突、PII 类别）0 主动提；用户问了才答；
 *   - 同一张卡 7 天内不重复主动提（activeMentionAt）；
 *   - 停提（mute）、隔离、归档、沉底的卡 0 主动提；
 *   - 每轮最多 1 条（显示层也只留 1 条）。
 */
import { boundaryOf } from './boundary.js'

export const MENTION_COOLDOWN_MS = 7 * 86400000
const ACTIVE_SENSITIVE = /(健康|生病|病|医院|手术|住院|吃药|服药|抑郁|焦虑|体检|确诊|家庭|家人|爸|妈|老婆|老公|女朋友|男朋友|分手|离婚|吵架|冲突|创伤|崩溃|哭|去世|死|葬礼|钱|工资|存款|欠款|贷款|投资|亏了|赚了)/

/** 主动提会踩雷的卡：PII 类别或健康/家庭/钱/感情/创伤/旧冲突。 */
export function isActiveSensitive(p) {
  if (!p || typeof p !== 'object') return true
  const s = [p.title, p.titleFull, p.text, p.alias, p.promiseWhat].filter(Boolean).join(' ')
  if (boundaryOf(s)) return true
  if (ACTIVE_SENSITIVE.test(s)) return true
  try {
    if (Array.isArray(p.category) && p.category.some((c) => /健康|家庭|感情|钱|冲突|创伤/.test(String(c)))) return true
  } catch {}
  return false
}

/** 这张卡现在能不能"主动"冒出来（用户问到时不受限，这里只管主动）。 */
export function canActivelyMention(p, { now = Date.now(), muted = null } = {}) {
  if (!p || p.dead || p.archived || p.quarantined) return false
  try { if (muted && muted.has(Number(p.id))) return false } catch {}
  if (isActiveSensitive(p)) return false
  const last = Number(p.activeMentionAt) || 0
  if (last && now - last < MENTION_COOLDOWN_MS) return false
  return true
}

export function markActivelyMentioned(p, now = Date.now()) {
  if (p && typeof p === 'object') p.activeMentionAt = now
}
