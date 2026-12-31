/**
 * H219（R-P0-06）· 侧车日志最小化公共口：
 *   - 默认不存明文查询词：写 qh（归一化后的 12 位 sha256）+ qLen；search 的 top 不再存标题 t。
 *   - 排障/回放要原文：设 C2_LOG_RAW=1（默认关）。
 *   - 归一化与 recalledBefore 同口径（去空白/标点），保证"昨天问过"仍能按哈希对上。
 */
import { createHash } from 'node:crypto'

export function normQ(s) {
  return String(s == null ? '' : s).replace(/[\s，。？！、：；""''（）()《》【】\-—…,.!?;:]/g, '')
}
export function qHash(s) {
  return createHash('sha256').update(normQ(s)).digest('hex').slice(0, 12)
}
export function rawLogOn(env = process.env) {
  return String(env.C2_LOG_RAW || '') === '1'
}
