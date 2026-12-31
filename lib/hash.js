import { createHash } from 'node:crypto'

/**
 * 文本短指纹：sha256 前 16 位。
 *
 * 2026-12-05：这个函数在 `mirror-export.js` 和 `vectors.js` 里各抄了一份，实现一字不差。
 * 收成一处——哪天要换算法只改这里。（`text_hash` 存在 md 头和向量 sidecar 里，两边必须同一套。）
 */
export function textHash(s) {
  return createHash('sha256').update(String(s || '')).digest('hex').slice(0, 16)
}
