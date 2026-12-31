/**
 * 公开基准 · 预注册子集工具（纯函数 / 确定性）
 *
 * 算法写死在 docs/公开基准-预注册-20261228.md：
 *   RNG = mulberry32(fnv1a32(seedKey))；候选按 key 升序；Fisher-Yates；取前 N。
 * 不依赖任何第三方包，不读环境变量，不碰网络。
 */
import { createHash } from 'node:crypto'

export function fnv1a32(str) {
  let h = 0x811c9dc5
  const s = String(str == null ? '' : str)
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h >>> 0
}

export function mulberry32(seed) {
  let a = seed >>> 0
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function sha256Hex(str) {
  return createHash('sha256').update(String(str)).digest('hex')
}

/** 确定性洗牌：按 seedKey 生成 RNG，不修改入参。 */
export function seededShuffle(items, seedKey) {
  const arr = items.slice()
  const rnd = mulberry32(fnv1a32(seedKey))
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1))
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
  }
  return arr
}

/**
 * 按比例分配（最大余数法，带固定顺序 tie-break）。
 * @param {Array<[string, number]>} pairs [[name, weight], ...] 顺序即 tie-break 顺序
 * @param {number} total 目标题数
 * @returns {Record<string, number>}
 */
export function allocateProportional(pairs, total) {
  const sum = pairs.reduce((a, [, w]) => a + w, 0)
  if (!sum || total <= 0) return Object.fromEntries(pairs.map(([k]) => [k, 0]))
  const raw = pairs.map(([k, w], idx) => {
    const exact = (w / sum) * total
    const floor = Math.floor(exact)
    return { k, idx, floor, rem: exact - floor }
  })
  let left = total - raw.reduce((a, x) => a + x.floor, 0)
  const order = raw.slice().sort((a, b) => b.rem - a.rem || a.idx - b.idx)
  const out = Object.fromEntries(raw.map((x) => [x.k, x.floor]))
  for (let i = 0; i < order.length && left > 0; i++, left--) out[order[i].k]++
  return out
}

/** 题集指纹：只由题号列表决定（不含答案/文本），用于预注册留档与测试。 */
export function subsetHash(keys) {
  return sha256Hex(keys.join('\n'))
}
