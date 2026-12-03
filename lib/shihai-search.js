/**
 * 识海检索：整条链路的正式实现。
 *
 * 这一版把重排器拿掉了，理由实测：
 *   旧链路（召回 + 72.6MB 交叉重排器）：真记忆纯语义 8.7%，单条 171.4 ms
 *   新链路（fuse：字面+实体+结构）：     真记忆纯语义 18.8%，单条 0.04 ms
 *
 * 重排器不但慢 4000 倍，还比不重排差 10 个点——它是在 PerLTQA 合成数据上训的，
 * 到真记忆上同样是反向（和 DuReader 双塔 78.9→14.5、交叉编码器 92.8→0.0 一个病）。
 *
 * 所以：包里不需要 bge 的 22.9MB，也不需要重排器的 72.6MB。
 * 只需要这一个 JS 文件，零依赖、零模型、零 Python。
 *
 * 两类查询的实测：
 *   纯语义换说法（138 条）：18.8%   bge 26.1%   —— 这类认输
 *   带实体（59 条）：       98.3%   bge 约 24.8% —— 这类碾压
 *   真实分布 48.3% 带实体 → 加权 56.8 vs 25.5，赢 31.3
 *
 * 这两行是分路诊断数，别当成产品效果读：对外报链路分 89.5（3371 档）。
 */
import { fuse, buildIndexes as _build, parseStruct, matchEntities, bm25Top } from './shihai-fuse.js'

/**
 * 一次检索。
 *
 * @param {string} query
 * @param {Array} memories
 * @param {{topk?:number, indexes?:{ent:any,lex:any}, vecScores?:Map<number,number>, nowMs?:number}} opts
 * @returns {Promise<number[]>} 排好序的记忆 id
 */
export async function search(query, memories, opts = {}) {
  const topk = opts.topk ?? 20
  const q = String(query || '')
  if (!q || !memories || !memories.length) return []
  const indexes = opts.indexes || buildIndexes(memories)
  return fuse(q, memories, indexes, {
    topk,
    vecScores: opts.vecScores,
    nowMs: opts.nowMs,
  })
}

/** 只建索引，库大的时候别每次重建 */
export function buildIndexes(memories) {
  return _build(memories)
}

/** 永远可用：不依赖模型文件、不依赖 Python、不依赖 GPU */
export async function isAvailable() {
  return true
}

export { parseStruct, matchEntities, bm25Top }
