/**
 * raw 噪声判定（审计与清理共用）。
 *
 * 只压“相邻且时间很近”的同一句：
 *   - 热重载后旧监听会把同一句回复/同一轮 goal_round 连写很多遍；
 *   - 用户真可能隔一段时间把同一句话发两次（例如两次 @同一文件），不能按全文全局去重。
 * 自动消息（goal_round / system-reminder）整类可清，但被 evidenceRef 指着的行一律保留。
 */
import { isAutomatedMessage } from './autoextract.js'

export const DUP_WINDOW_MS = 2000

/**
 * @param {Array<{who?:string,text?:string,at?:number}|null>} records 按文件顺序解析出的行；坏行传 null
 * @param {Set<number>} protectedLines 1-based 行号，evidenceRef 指着的行
 */
export function planRawNoise(records, protectedLines = new Set()) {
  const out = []
  let prevKey = ''
  let prevAt = 0
  for (let i = 0; i < records.length; i++) {
    const line = i + 1
    const protectedRef = protectedLines.has(line)
    const r = records[i]
    if (!r) { out.push({ line, keep: true, kind: protectedRef ? 'protected_ref' : 'bad_json' }); prevKey = ''; prevAt = 0; continue }
    const who = String(r.who || '?')
    const text = String(r.text || '').trim()
    const at = Number(r.at) || 0
    const key = who + '|' + text
    const auto = who === 'user' && isAutomatedMessage(text)
    const nearDup = !!key && key === prevKey && Math.abs(at - prevAt) <= DUP_WINDOW_MS
    let keep = true
    let kind = 'keep'
    if (protectedRef) { kind = 'protected_ref' }
    else if (auto) { keep = false; kind = 'auto' }
    else if (nearDup) { keep = false; kind = 'duplicate' }
    out.push({ line, keep, kind })
    prevKey = key
    prevAt = at
  }
  return out
}
