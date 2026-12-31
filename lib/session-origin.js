/**
 * H272（R-P1-19）· 子会话判定
 * ==========================
 * 子代理/委派会话（origin=subagent/delegation、delegationDepth>0）里的话不写进主海 raw、不跑自动抽取。
 * 没有显式标记的普通消息一律当真人消息（false）。
 */
export function isSubSessionMessage(msg, env = process.env) {
  try {
    const src = (msg && msg.source) || {}
    const depth = Number(src.delegationDepth != null ? src.delegationDepth : (msg && msg.delegationDepth != null ? msg.delegationDepth : (env && env.DSH_DELEGATION_DEPTH))) || 0
    if (depth > 0) return true
    const origin = String(src.origin || (msg && msg.origin) || '').toLowerCase()
    if (/(?:subagent|sub-agent|delegat|sub-session|subsession)/.test(origin)) return true
    const kind = String(src.kind || '').toLowerCase()
    if (/(?:subagent|sub-agent|delegat)/.test(kind)) return true
  } catch {}
  return false
}
