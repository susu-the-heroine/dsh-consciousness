/**
 * 一条边的两端怎么取。
 *
 * 库里边存的是 `from/to`，而好几处代码按 `a/b` 读——两头都空，邻居表永远是空的。
 * 这段「两种写法都认」的判断原来散在三个文件里各抄一份，收在这里一份。
 */
export function edgeEnds(e) {
  if (!e || typeof e !== 'object') return null
  const a = e.a !== undefined ? Number(e.a) : Number(e.from)
  const b = e.b !== undefined ? Number(e.b) : Number(e.to)
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null
  const w = Number(e.w ?? e.sim ?? 0.3)
  return { a, b, w: Number.isFinite(w) ? w : 0.3 }
}

// 2026-12-26：改口/冲突要有独立边型，不再全挤在 related 里。
// 同一对只留一条；新类型优先级更高就升级原边，否则只把权重取大。
const TYPE_PRIORITY = { related: 0, temporal: 1, same_entity: 2, conflict: 3, correction: 4, supersede: 4 }

/**
 * 插入或升级一条有类型的边。端点按 min/max 归一，重复对不新增。
 * @returns {{edge:object, added:boolean}|null}
 */
export function upsertEdge(edges, a, b, type = 'related', w = 0.3, origin = 'auto') {
  if (!Array.isArray(edges)) return null
  const A = Number(a); const B = Number(b)
  if (!Number.isFinite(A) || !Number.isFinite(B) || A === B) return null
  const lo = Math.min(A, B); const hi = Math.max(A, B)
  const ww = Math.max(0, Math.min(1, Number(w) || 0.3))
  const hit = edges.find((e) => {
    const en = edgeEnds(e)
    return en && Math.min(en.a, en.b) === lo && Math.max(en.a, en.b) === hi
  })
  if (hit) {
    const oldType = String(hit.type || hit.kind || 'related')
    if ((TYPE_PRIORITY[type] ?? 0) > (TYPE_PRIORITY[oldType] ?? 0)) hit.type = type
    hit.w = Math.max(Number(hit.w) || 0, ww)
    if (!hit.origin) hit.origin = origin
    return { edge: hit, added: false }
  }
  const edge = { a: lo, b: hi, w: ww, type, origin }
  edges.push(edge)
  return { edge, added: true }
}
