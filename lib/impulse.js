/**
 * 冲动分：让记忆自己"往上顶"一点，不只是等被查到。
 *
 * 借鉴的是"记忆竞争"的思路，但权重和量纲全按咱们自己的字段定：
 * imp（重要度）、arousal（情绪强度 0-10）、lastSeen（多久没被想起）、polarity（负性偏向）。
 *
 * 不重写检索，只在最后排序时加一层：score + 0.18 * impulse（系数是参数，默认 0.18；
 * 2026-11-20 按代码改准，注释原先写的 0.22 对不上）。
 * 系数刻意压得小——它该是"推一把"，不是"盖掉相似度"。
 *
 * T-P2-06（2026-12-31）：`C2_STAKES=on` 时，有 stakes 的卡用 stakes 项替代旧 arousal 项
 * （同权 0.25；无 stakes 的旧卡仍走 arousal，保持旧语义）。默认 `shadow`：实际分逐位不变，
 * 只在 item.stakesShadow 里记「若按 stakes 算会是多少分/推多少名」，供实验与回退判断。
 */
import { stakesMode, stakesTerm, stakesWeight } from './stakes.js'

const DAY = 86400000

/** 一条记忆此刻的冲动值，0~1（默认行为与 T-P2-06 前逐位一致：off/shadow 都走旧 arousal 项）。 */
export function impulseOf(p, now = Date.now(), opts = {}) {
  if (!p) return 0
  const mode = opts.mode || stakesMode()
  const imp = Math.max(0, Math.min(1, Number(p.imp) || 0))
  const term = stakesTerm(p, mode)
  const weight = Number.isFinite(Number(opts.stakesWeight)) ? Number(opts.stakesWeight) : stakesWeight()

  // 越久没被想起，越容易冒头（七天折一半的那条曲线）
  const last = Number(p.lastSeen) || Number(p.born) || 0
  let recency = 0
  if (last > 0) {
    const days = Math.max(0, (now - last) / DAY)
    recency = 1 - Math.pow(0.5, days / 7)
  }

  // 负性偏向：难受的事更容易被想起，这是人的毛病，得认
  const neg = Number(p.polarity) < 0 ? 1 : 0

  const v = 0.45 * imp + weight * term.term + 0.20 * recency + 0.10 * neg
  return Math.max(0, Math.min(1, v))
}

/** 在已有打分上叠一层，不覆盖原文；shadow 时额外挂反事实（不改实际 score）。 */
export function withImpulse(items, now = Date.now(), weight = 0.18, opts = {}) {
  if (!Array.isArray(items)) return items
  const mode = opts.mode || stakesMode()
  // 先看这一批里最相关的能到多少分。重要度只能在这个半径里起作用，
  // 差太远的不许抬——问「腰疼」时"保险栓"那条就是这么顶到第一的。2026-11-11。
  let maxBase = 0
  for (const it of items) {
    const b = Number(it && it.score) || 0
    if (b > maxBase) maxBase = b
  }
  const floor = Math.max(0.15, maxBase * 0.6)
  for (const it of items) {
    if (!it) continue
    const base = Number(it.score) || 0
    if (base < floor) {
      it.impulse = 0
      if (mode === 'shadow') it.stakesShadow = { mode: 'on', impulse: 0, score: base, delta: 0 }
      continue
    }
    const p = it.p || it
    const imp = impulseOf(p, now, { mode, stakesWeight: opts.stakesWeight })
    it.score = base + weight * imp
    it.impulse = imp
    if (mode === 'shadow') {
      const cf = impulseOf(p, now, { mode: 'on', stakesWeight: opts.stakesWeight })
      it.stakesShadow = { mode: 'on', impulse: cf, score: base + weight * cf, delta: weight * (cf - imp) }
    }
  }
  return items
}

// 2026-12-04 审计：文件尾原来挂着「只按冲动排序（给『没事时会想起什么』用）」——**函数没有**，
// 全仓也没人调。真要这条，加一个 `byImpulse(a, b)` 比较器就行；现在不凭空加导出（会进「死导出」那本账）。
