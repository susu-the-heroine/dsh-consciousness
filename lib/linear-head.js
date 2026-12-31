/**
 * 线性头：一个权重文件 + 一段向量 → 一个分
 * =====================================
 *
 * 2026-12-04：`human-score.js` 和 `write-gate.js` 是**同一个东西的两份拷贝**——
 * 读 assets/feel/<文件>.json、按 mtime 缓存、`heads` 数组逐个点积再平均、0 分界判两档。
 * 只差权重文件名和两个词（'human'/'report'、'keep'/'skip'）。收成一处。
 *
 * 两个都用 512 维向量（`embedLocal`），**维度不齐直接抛**——原来不查，
 * `row[k]` 是 undefined、算出来 NaN，而 NaN 比任何阈值都「不小于」，
 * 于是静默判成「人话 / 该记」，和 feel-head 那处同源。
 */
import { readFileSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { embedLocal } from './embed-onnx.js'

const HERE = dirname(fileURLToPath(import.meta.url))

export function makeHead(file, label, yes, no) {
  const HEAD = join(HERE, '..', 'assets', 'feel', file)
  let cache = null
  let cacheAt = 0

  function getHead() {
    try {
      const st = statSync(HEAD)
      if (!cache || st.mtimeMs !== cacheAt) {
        cache = JSON.parse(readFileSync(HEAD, 'utf8'))
        cacheAt = st.mtimeMs
      }
    } catch { /* 沿用旧的那份 */ }
    if (!cache) throw new Error(file + ' 读不到')
    return cache
  }

  function isAvailable() {
    try { getHead(); return true } catch { return false }
  }

  function scoreVec(vec) {
    const h = getHead()
    const heads = Array.isArray(h.heads) && h.heads.length ? h.heads : [{ W: h.W, b: h.b || 0 }]
    const n = vec.length
    let sum = 0
    for (const hd of heads) {
      const row = hd.W
      if (!row || row.length !== n) {
        throw new Error(label + '：向量维度对不上（' + n + ' vs ' + (row ? row.length : '无') + '）')
      }
      let s = Number(hd.b) || 0
      for (let k = 0; k < n; k++) s += vec[k] * row[k]
      sum += s
    }
    return sum / heads.length
  }

  async function score(text) {
    const v = await embedLocal(String(text || ''))
    return scoreVec(v)
  }

  function verdict(sc, threshold = 0) {
    return sc < threshold ? no : yes
  }

  return { getHead, isAvailable, scoreVec, score, verdict }
}
