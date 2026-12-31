/**
 * 会话级的「最近一条用户原话」指针
 * ==================================
 * inject.js 收到用户消息、把原话落进证据层时，把位置记在这里；
 * memory_add 写库时按同一个 sid 取，挂到新记忆的 evidenceRef 上。
 *
 * 只在本进程、本会话内有效：重启后或没有会话（MCP/批处理）时取不到，
 * 那就宁可不挂，也不跨会话乱绑一句原话。
 */
const REFS = new Map()

export function rememberUserRawRef(sid, ref, sea) {
  if (!sid || !ref || !ref.file) return
  REFS.set(String(sid), {
    file: String(ref.file),
    line: Number(ref.line) || 0,
    quote: String(ref.quote || ''),
    at: Number(ref.at) || Date.now(),
    sea: sea == null ? '' : String(sea),
    attribution: String(ref.attribution || 'user'),
  })
}

export function userRawRefOf(sid) {
  if (!sid) return null
  return REFS.get(String(sid)) || null
}

export function clearUserRawRef(sid) {
  if (sid) REFS.delete(String(sid))
}
