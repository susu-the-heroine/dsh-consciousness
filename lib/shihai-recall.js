/**
 * 识海召回：实体命中 + 字面打分，都做成「谁都能跑」的便宜操作。
 *
 * 为什么单独一个文件：
 * 1. 实体匹配原来是「遍历全部实体做子串判断」——两万六千个实体、每次查询走一遍，
 *    三千二百万次比较。造训练对那一步光这一项就吃掉十几秒，进插件后每次查询这么跑等于砸了。
 *    改成按首字分桶：查询从左到右扫，每个位置只查首字相同的那一桶。
 * 2. 字面打分（BM25）也要搬进 Node——bge 撤掉之后，这是粗筛的主力。
 *
 * 只依赖 node 内置模块，不装任何东西。给别人用的，装上就能跑。
 */

/** 建实体索引：首字 -> [实体, ...] */
export function buildEntityIndex(memories) {
  const buckets = new Map()
  for (const m of memories) {
    for (const raw of (m.entity || [])) {
      const e = String(raw || '').toLowerCase()
      if (e.length < 2) continue
      const head = e[0]
      let arr = buckets.get(head)
      if (!arr) { arr = []; buckets.set(head, arr) }
      arr.push([e, m.id])
    }
  }
  // 同一首字下按长度降序：长的先命中，避免短词抢先
  for (const arr of buckets.values()) arr.sort((a, b) => b[0].length - a[0].length)
  return buckets
}

/**
 * 查一次：返回命中的记忆 id（去重、保持命中顺序）。
 * 复杂度 O(查询长度 × 同首字桶大小)，不再是 O(实体总数)。
 */
export function matchEntities(query, index) {
  const q = String(query || '').toLowerCase()
  if (!q) return []
  const hit = new Set()
  for (let i = 0; i < q.length; i++) {
    const arr = index.get(q[i])
    if (!arr) continue
    for (const [e, id] of arr) {
      if (q.startsWith(e, i)) hit.add(id)
    }
  }
  return [...hit]
}

/* ---------- 字面打分 ---------- */

const WORD = /[a-zA-Z]+|\d+/g

/** 切词：英文数字按词，中文按二元 */
export function toks(s) {
  const low = String(s || '').toLowerCase()
  const out = low.match(WORD) || []
  const zh = low.match(/[\u4e00-\u9fff]+/g) || []
  for (const seg of zh) {
    if (seg.length === 1) { out.push(seg); continue }
    for (let i = 0; i < seg.length - 1; i++) out.push(seg.slice(i, i + 2))
  }
  return out
}

/** 建倒排：term -> Map(id -> tf)，同时记文档长度 */
export function buildLexicalIndex(memories) {
  const posting = new Map()
  const dl = new Map()
  let total = 0
  for (const m of memories) {
    const ts = toks(`${m.title || ''} ${m.text || ''}`)
    dl.set(m.id, ts.length)
    total += ts.length
    const tf = new Map()
    for (const t of ts) tf.set(t, (tf.get(t) || 0) + 1)
    for (const [t, c] of tf) {
      let pl = posting.get(t)
      if (!pl) { pl = new Map(); posting.set(t, pl) }
      pl.set(m.id, c)
    }
  }
  return { posting, dl, N: memories.length, avgdl: total / Math.max(1, memories.length) }
}

const K1 = 1.2, B = 0.75

/** BM25 取前 k 条 */
export function bm25Top(query, idx, k = 200) {
  const { posting, dl, N, avgdl } = idx
  const scores = new Map()
  const seen = new Set(toks(query))
  for (const t of seen) {
    const pl = posting.get(t)
    if (!pl) continue
    const df = pl.size
    const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5))
    for (const [pid, tf] of pl) {
      const d = dl.get(pid) || 1
      const s = idf * tf * (K1 + 1) / (tf + K1 * (1 - B + B * d / avgdl))
      scores.set(pid, (scores.get(pid) || 0) + s)
    }
  }
  const arr = [...scores.entries()].sort((a, b) => b[1] - a[1]).slice(0, k)
  return arr.map((x) => x[0])
}

/** 两路融合（RRF）。实体路权重略高——实测在识海场景它比字面准 */
export function fuse(entityIds, lexicalIds, k = 100, RRF_K = 60) {
  const sc = new Map()
  for (let i = 0; i < entityIds.length; i++) {
    const id = entityIds[i]
    sc.set(id, (sc.get(id) || 0) + 1.0 / (RRF_K + i + 1))
  }
  for (let i = 0; i < lexicalIds.length; i++) {
    const id = lexicalIds[i]
    sc.set(id, (sc.get(id) || 0) + 0.9 / (RRF_K + i + 1))
  }
  return [...sc.entries()].sort((a, b) => b[1] - a[1]).slice(0, k).map((x) => x[0])
}

/** 一次召回：给查询，返回候选 id（按可信度降序） */
export function recall(query, entIdx, lexIdx, k = 100) {
  const e = matchEntities(query, entIdx)
  const l = bm25Top(query, lexIdx, 200)
  return fuse(e, l, k)
}
