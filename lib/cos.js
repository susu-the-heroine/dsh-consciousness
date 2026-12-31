/**
 * cos.js —— 向量点积（名字叫 cosine，但**没有除模长**，是点积）
 * =================================================================
 *
 * 2026-12-04 审计：`lib/vectors.js` 和 `lib/embed-js.js` 里各有一份**逐字相同**的 `cosine`。
 * 同一件事两处实现，改一处忘一处就是「两边算分不一样」这种最难查的错。
 * 收到这里一份，两边都改成 `export { cosine } from './cos.js'`，调用方一行不用动。
 *
 * 名字保留 `cosine`：全仓十几处在用它，改名是另一件事（且要动 import），
 * 这里只做「一处实现」。真名该叫 dot —— 谁哪天有功夫再统一改。
 */

/** 两个等长向量的点积。长度不等或缺失一律回 0（原来两份都这么写）。 */
export function cosine(a, b) {
  if (!a || !b || a.length !== b.length) return 0
  let s = 0
  for (let i = 0; i < a.length; i++) s += a[i] * b[i]
  return s
}
