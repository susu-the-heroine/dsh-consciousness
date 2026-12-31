/**
 * raw 行可信度：唯一口径，别再各处自己写一条。
 * 2026-12-26：raw 里 who=user 有 94.8% 是旧版 goal_round 等自动消息；
 * 「能当原话证据」只认：who=user 且不是自动消息。其余一律不是。
 */
import { isAutomatedMessage } from './autoextract.js'

export function rawTrustOf(raw) {
  if (!raw) return 'missing'
  if (raw.who !== 'user') return 'other'
  if (isAutomatedMessage(String(raw.text || ''))) return 'auto'
  return 'user'
}

export const isUserEvidenceRaw = (raw) => rawTrustOf(raw) === 'user'
