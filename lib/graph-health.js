/**
 * 图的健康度：先看实盘，再决定怎么连。
 * 2026-12-26 定调：重要节点必须有环，叶子不硬接；不追求 100% 环覆盖。
 * 只读计算 + 纯规划，不写盘、不读真实海。
 */
import { linkEdges, sim } from './writer-js.js'

const endOf = (e) => {
  const a = Number(e && (e.a ?? e.from ?? e.source ?? e.src))
  const b = Number(e && (e.b ?? e.to ?? e.target ?? e.dst))
  return Number.isFinite(a) && Number.isFinite(b) ? { a, b } : null
}

export function analyzeGraph(points = [], edges = [], opts = {}) {
  const highImp = Number.isFinite(Number(opts.highImp)) ? Number(opts.highImp) : 0.7
  const alive = points.filter((p) => p && !p.dead && !p.archived)
  const aliveIds = new Set(alive.map((p) => Number(p.id)))
  const adj = new Map(alive.map((p) => [Number(p.id), new Set()]))
  const deg = new Map(alive.map((p) => [Number(p.id), 0]))
  const edgeTypes = {}
  const edgeOrigins = {}
  let valid = 0
  let dangling = 0
  for (const e of edges) {
    const t = String((e && (e.type || e.kind || e.rel)) || '?')
    edgeTypes[t] = (edgeTypes[t] || 0) + 1
    const o = String((e && (e.origin || e.src)) || '?')
    edgeOrigins[o] = (edgeOrigins[o] || 0) + 1
    const en = endOf(e)
    if (!en || !aliveIds.has(en.a) || !aliveIds.has(en.b) || en.a === en.b) { dangling++; continue }
    valid++
    adj.get(en.a).add(en.b)
    adj.get(en.b).add(en.a)
    deg.set(en.a, deg.get(en.a) + 1)
    deg.set(en.b, deg.get(en.b) + 1)
  }

  const seen = new Set()
  const comps = []
  for (const id of aliveIds) {
    if (seen.has(id)) continue
    const stack = [id]
    seen.add(id)
    const comp = []
    while (stack.length) {
      const x = stack.pop()
      comp.push(x)
      for (const y of adj.get(x) || []) {
        if (!seen.has(y)) { seen.add(y); stack.push(y) }
      }
    }
    comps.push(comp)
  }
  comps.sort((a, b) => b.length - a.length)

  const isolated = alive.filter((p) => deg.get(Number(p.id)) === 0)
  const isolatedHighImp = isolated.filter((p) => Number(p.imp) >= highImp)
  const degreeDist = { 0: 0, 1: 0, 2: 0, '3-5': 0, '6-10': 0, '11+': 0 }
  for (const d of deg.values()) {
    if (d <= 2) degreeDist[d]++
    else if (d <= 5) degreeDist['3-5']++
    else if (d <= 10) degreeDist['6-10']++
    else degreeDist['11+']++
  }

  // 2-core：迭代剥掉度 ≤1 的点；剩下的是真正在环里的点
  const core = new Set(aliveIds)
  const d2 = new Map(deg)
  const q = [...aliveIds].filter((id) => (d2.get(id) || 0) <= 1)
  while (q.length) {
    const x = q.pop()
    if (!core.has(x)) continue
    core.delete(x)
    for (const y of adj.get(x) || []) {
      if (!core.has(y)) continue
      const nd = (d2.get(y) || 0) - 1
      d2.set(y, nd)
      if (nd <= 1) q.push(y)
    }
  }

  let cycleRank = 0
  for (const comp of comps) {
    let e = 0
    const set = new Set(comp)
    for (const x of comp) for (const y of adj.get(x) || []) if (set.has(y)) e++
    cycleRank += e / 2 - comp.length + 1
  }
  const totalDeg = [...deg.values()].reduce((a, b) => a + b, 0)
  // 闭环不只数环：证据回边、改口回边、冲突边也一起看。
  const hasEvidence = (p) => !!(p && p.evidenceRef && p.evidenceRef.file)
    || (Array.isArray(p && p.evidenceRefs) && p.evidenceRefs.some((x) => x && x.file))
  const aliveArr = [...alive]
  const withEvidence = aliveArr.filter(hasEvidence)
  const highNoEvidence = aliveArr.filter((p) => !hasEvidence(p) && Number(p.imp) >= highImp)
  const pairSet = new Set()
  for (const e of edges) {
    const en = endOf(e)
    if (en) pairSet.add(Math.min(en.a, en.b) + '-' + Math.max(en.a, en.b))
  }
  const sup = aliveArr.filter((p) => Number(p.supersededBy) > 0)
  const conf = aliveArr.filter((p) => Array.isArray(p.conflictWith) && p.conflictWith.length)
  const hasPair = (a, b) => pairSet.has(Math.min(Number(a), Number(b)) + '-' + Math.max(Number(a), Number(b)))
  return {
    points: points.length,
    active: alive.length,
    archived: points.length - alive.length,
    edges: edges.length,
    validEdges: valid,
    danglingEdges: dangling,
    avgDegree: alive.length ? Number((totalDeg / alive.length).toFixed(2)) : 0,
    degreeDist,
    components: comps.length,
    largestComponent: comps[0] ? comps[0].length : 0,
    largestCoverage: alive.length ? Number((comps[0].length / alive.length).toFixed(4)) : 0,
    isolated: isolated.length,
    highImpThreshold: highImp,
    isolatedHighImp: isolatedHighImp.length,
    isolatedHighImpTitles: isolatedHighImp
      .sort((a, b) => (Number(b.imp) || 0) - (Number(a.imp) || 0))
      .slice(0, Number(opts.top) || 12)
      .map((p) => ({ id: Number(p.id), imp: Number(p.imp), title: String(p.title || '').slice(0, 40) })),
    cycleRank,
    nodesIn2Core: core.size,
    cycleCoverage: alive.length ? Number((core.size / alive.length).toFixed(4)) : 0,
    edgeTypes,
    edgeOrigins,
    evidenceCoverage: alive.length ? Number((withEvidence.length / alive.length).toFixed(4)) : 0,
    withEvidence: withEvidence.length,
    highImpNoEvidence: highNoEvidence.length,
    highImpNoEvidenceTitles: highNoEvidence
      .sort((a, b) => (Number(b.imp) || 0) - (Number(a.imp) || 0))
      .slice(0, Number(opts.top) || 8)
      .map((p) => ({ id: Number(p.id), imp: Number(p.imp), title: String(p.title || '').slice(0, 36) })),
    supersedeTotal: sup.length,
    supersedeMissingEdge: sup.filter((p) => !hasPair(p.id, p.supersededBy)).length,
    conflictTotal: conf.length,
    conflictMissingEdge: conf.filter((p) => p.conflictWith.some((c) => {
      const id = Number(c && c.id ? c.id : c)
      return Number.isFinite(id) && id !== Number(p.id) && !hasPair(p.id, id)
    })).length,
  }
}

/** 给「活跃 + 无连线 + 重要度≥阈值」的卡补边；只规划，不写盘。 */
export function planLinks(points = [], edges = [], opts = {}) {
  const minImp = Number.isFinite(Number(opts.minImp)) ? Number(opts.minImp) : 0.6
  const alive = points.filter((p) => p && !p.dead && !p.archived)
  const deg = new Map(alive.map((p) => [Number(p.id), 0]))
  for (const e of edges) {
    const en = endOf(e)
    if (!en) continue
    if (deg.has(en.a)) deg.set(en.a, deg.get(en.a) + 1)
    if (deg.has(en.b)) deg.set(en.b, deg.get(en.b) + 1)
  }
  const targets = alive
    .filter((p) => (deg.get(Number(p.id)) || 0) === 0 && Number(p.imp) >= minImp)
    .sort((a, b) => (Number(b.imp) || 0) - (Number(a.imp) || 0) || Number(a.id) - Number(b.id))
  const workEdges = [...edges]
  const added = []
  for (const t of targets) {
    const others = alive.filter((p) => Number(p.id) !== Number(t.id))
    const link = linkEdges(t, others, workEdges, opts.simFn || sim)
    workEdges.push(...link.edges)
    added.push({
      id: Number(t.id),
      title: String(t.title || '').slice(0, 40),
      imp: Number(t.imp),
      edges: link.edges.map((e) => {
        const en = endOf(e)
        return { other: en.a === Number(t.id) ? en.b : en.a, w: e.w, type: e.type }
      }),
    })
  }
  return {
    targets: targets.map((p) => ({ id: Number(p.id), imp: Number(p.imp), title: String(p.title || '').slice(0, 40) })),
    added,
    newEdges: workEdges.slice(edges.length),
    edgesAfter: workEdges.length,
  }
}
