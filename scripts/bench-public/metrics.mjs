/**
 * 公开基准 · 检索-only 判分（确定性 / 无 LLM）
 *
 * 口径（详见 docs/公开基准-预注册-20261228.md §4）：
 *   - 只认 memory_search 返回 log 里「· #id」真正摆出来的卡，不拿 searchlog 候选池充命中。
 *   - 主指标 evidence_recall@k = 每题 |金标会话 ∩ top_k| / |金标会话|，再对题取平均。
 *   - 另有 hit@k（任一条）、all@k（全部）、MRR、top1_hit；LoCoMo 另报 dia_coverage@k。
 *   - 无金标（_abs）与金标不在池里的题不进召回分母，单列。
 */

export const DEFAULT_KS = [5, 10]

function mean(xs) {
  if (!xs.length) return 0
  return xs.reduce((a, b) => a + b, 0) / xs.length
}

export function percentile(sorted, p) {
  if (!sorted.length) return 0
  const pos = (sorted.length - 1) * p
  const lo = Math.floor(pos)
  const hi = Math.ceil(pos)
  if (lo === hi) return sorted[lo]
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo)
}

/**
 * 单题判分。
 * @param {object} q 题目：{ goldUnits:string[], goldDiaIds?:string[], goldInPool:boolean, isAbs?:boolean }
 * @param {number[]} displayedIds 真正展示的卡 id（按顺序）
 * @param {{ idToKey: Map<number,string>, keyToDia?: Map<string, Set<string>>, ks?: number[] }} ctx
 */
export function scoreQuestion(q, displayedIds, ctx = {}) {
  const ks = ctx.ks || DEFAULT_KS
  const idToKey = ctx.idToKey || new Map()
  const keyToDia = ctx.keyToDia || new Map()
  const topKeysRaw = (displayedIds || []).map((id) => idToKey.get(Number(id)))
  const topKeys = topKeysRaw.filter((k) => typeof k === 'string')
  const gold = [...new Set((q.goldUnits || []).map(String))]
  const goldSet = new Set(gold)
  const dia = [...new Set((q.goldDiaIds || []).map(String))]
  const goldDiaSet = new Set(dia)
  const goldInPool = q.goldInPool !== false && gold.length > 0
  const isAbs = q.isAbs === true || gold.length === 0

  const out = {
    id: q.key,
    category: q.category || q.type || '',
    group: q.category || q.type || '',
    isAbs,
    goldInPool,
    diaInPool: q.diaInPool !== false,
    displayed: displayedIds ? displayedIds.length : 0,
    topKeys: topKeys.slice(0, 10),
    empty: (displayedIds || []).length === 0,
    top1Hit: false,
    firstRank: 0,
    metrics: {},
  }
  for (const k of ks) {
    const top = topKeys.slice(0, k)
    let inter = 0
    for (const key of top) if (goldSet.has(key)) inter++
    const rank = topKeys.findIndex((key) => goldSet.has(key))
    out.metrics[`recall@${k}`] = gold.length ? inter / gold.length : null
    out.metrics[`hit@${k}`] = gold.length ? (inter > 0 ? 1 : 0) : null
    out.metrics[`all@${k}`] = gold.length ? (inter === gold.length ? 1 : 0) : null
  }
  const firstIdx = topKeys.findIndex((key) => goldSet.has(key))
  out.firstRank = firstIdx >= 0 ? firstIdx + 1 : 0
  out.top1Hit = out.firstRank === 1
  out.metrics.mrr = gold.length && out.firstRank > 0 ? 1 / out.firstRank : 0

  if (dia.length && q.diaCoverage !== false) {
    const seen = new Set()
    for (const key of topKeys.slice(0, (ks[ks.length - 1] || 10))) {
      const ds = keyToDia.get(key)
      if (!ds) continue
      for (const d of ds) if (goldDiaSet.has(d)) seen.add(d)
    }
    for (const k of ks) {
      const seenK = new Set()
      for (const key of topKeys.slice(0, k)) {
        const ds = keyToDia.get(key)
        if (!ds) continue
        for (const d of ds) if (goldDiaSet.has(d)) seenK.add(d)
      }
      out.metrics[`dia_coverage@${k}`] = seenK.size / dia.length
    }
    out.diaSeen = seen.size
    out.diaGold = dia.length
  }
  return out
}

/**
 * 一组题的均值汇总。
 * 默认分母：召回只算 goldInPool && !isAbs 的题（预注册主口径；gold 缺失题单列）。
 * opt.includeMissing=true：把 gold 缺失题也放回分母（缺卡记 0），用于看端到端"写入+检索"损失。
 */
export function aggregate(rows, ks = DEFAULT_KS, opt = {}) {
  const nonAbs = rows.filter((r) => !r.isAbs)
  const usable = opt.includeMissing ? nonAbs : nonAbs.filter((r) => r.goldInPool)
  const abs = rows.filter((r) => r.isAbs)
  const recall = {}
  for (const k of ks) {
    const vals = usable.map((r) => r.metrics[`recall@${k}`]).filter((v) => typeof v === 'number')
    const hit = usable.map((r) => r.metrics[`hit@${k}`]).filter((v) => typeof v === 'number')
    const all = usable.map((r) => r.metrics[`all@${k}`]).filter((v) => typeof v === 'number')
    recall[`recall@${k}`] = mean(vals)
    recall[`hit@${k}`] = mean(hit)
    recall[`all@${k}`] = mean(all)
  }
  const mrr = mean(usable.map((r) => r.metrics.mrr || 0))
  const top1Hit = usable.length ? usable.filter((r) => r.top1Hit).length / usable.length : 0
  const diaKeys = Object.keys(rows[0]?.metrics || {}).filter((k) => k.startsWith('dia_coverage@'))
  const dia = {}
  for (const k of diaKeys) {
    const vals = usable.map((r) => r.metrics[k]).filter((v) => typeof v === 'number')
    dia[k] = mean(vals)
  }
  const emptyRate = rows.length ? rows.filter((r) => r.empty).length / rows.length : 0
  const refuse = rows.filter((r) => r.refuseOrHold).length
  const diaRows = rows.filter((r) => Array.isArray(r.goldDiaIds) && r.goldDiaIds.length)
  return {
    dia_in_pool_rate: diaRows.length ? diaRows.filter((r) => r.diaInPool !== false).length / diaRows.length : null,
    n: rows.length,
    nScored: usable.length,
    nAbs: abs.length,
    nGoldMissing: rows.filter((r) => !r.goldInPool && !r.isAbs).length,
    recall,
    mrr,
    top1_hit: top1Hit,
    dia,
    empty_rate: emptyRate,
    empty_n: rows.filter((r) => r.empty).length,
    refuse_or_hold_n: refuse,
    gold_in_pool_rate: rows.length ? rows.filter((r) => r.goldInPool).length / rows.length : 0,
    gold_in_pool_rate_nonabs: nonAbs.length ? nonAbs.filter((r) => r.goldInPool).length / nonAbs.length : null,
    nNonAbs: nonAbs.length,
    nScoredInPool: nonAbs.filter((r) => r.goldInPool).length,
  }
}

export function aggregateBy(rows, keyFn, ks = DEFAULT_KS, opt = {}) {
  const groups = new Map()
  for (const r of rows) {
    const k = keyFn(r)
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k).push(r)
  }
  const out = {}
  for (const [k, rs] of [...groups.entries()].sort((a, b) => String(a[0]).localeCompare(String(b[0])))) {
    out[k] = aggregate(rs, ks, opt)
  }
  return out
}

export { mean }
