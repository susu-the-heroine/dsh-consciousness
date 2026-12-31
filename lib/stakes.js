/**
 * T-P2-06 · 把「忘了/记错的代价」（stakes）与「此刻的情绪强度」（arousal）拆开
 * =====================================================================
 * 背景（认知记忆巩固 M7 / 实验 C）：
 *   · arousal 是编码/叙述强度，不是“重要度”，更不是真值；
 *   · 旧卡只有 arousal：它随日衰减（×0.7/日），所以“高代价但叙述平静”的卡会被排后；
 *   · stakes 是独立维度：忘了/记错会付出什么代价（1=闲聊无后果 … 5=踩红线/不可逆/重大损失）。
 *
 * 口径（2026-12-31）：
 *   1. 只新增可选字段 `stakes`（1–5，可连续值），旧卡没有就**不改语义**：
 *      `stakesOf(p)=null`，排序时退回旧 arousal 项（与改动前逐位一致）。
 *   2. 开关 `C2_STAKES=off|shadow|on`，默认 **shadow**：
 *        off    = 完全旧行为（不读 stakes、不记影子）；
 *        shadow = 实际排序逐位不变；额外算出“若按 C2 会怎么排/多少分”，挂 `it.stakesShadow`；
 *        on     = 有 stakes 的卡用 stakes 项替代旧 arousal 项（同权 0.25）；无 stakes 的卡仍退回旧 arousal 项。
 *   3. `arousal` 与 `stakes` 都**不进** truth / confidence；`reinforce` 命中不涨 arousal（T-P2-05 已停）。
 *   4. 写入侧只透传显式给的 stakes（lib/writer-js.js）；不自动猜、不回填旧卡。
 *
 * 范围：纯函数、零外部依赖、不读写文件、不碰 live。
 */
export const STAKES_MIN = 1
export const STAKES_MAX = 5
export const STAKES_WEIGHT = 0.25
export const STAKES_DEFAULT_MODE = 'shadow'

const clamp01 = (x) => Math.max(0, Math.min(1, Number(x) || 0))

/** 解析开关：off | shadow | on；默认 shadow；未知值按 shadow。 */
export function stakesMode(env = process.env) {
  const v = String((env && env.C2_STAKES) || '').trim().toLowerCase()
  if (v === 'on' || v === '1' || v === 'true') return 'on'
  if (v === 'off' || v === '0' || v === 'false') return 'off'
  return STAKES_DEFAULT_MODE
}

/** 排序里 stakes/arousal 项的权重（默认 0.25，与旧 arousal 项同权）；可用 C2_STAKES_WEIGHT 覆盖做敏感性臂。 */
export function stakesWeight(env = process.env) {
  const n = Number(env && env.C2_STAKES_WEIGHT)
  if (!Number.isFinite(n) || n <= 0) return STAKES_WEIGHT
  return Math.min(0.6, Math.max(0.05, n))
}

/** 归一化单个 stakes：返回 1..5 的整数；无效返回 null（绝不当 0 用）。 */
export function normalizeStakes(v) {
  if (v == null || v === '') return null
  const n = Number(v)
  if (!Number.isFinite(n)) return null
  const r = Math.round(n)
  if (r < STAKES_MIN || r > STAKES_MAX) return null
  return r
}

/** 允许连续均值（两标注取均值，如 3.5）；范围 1..5。 */
export function normalizeStakesContinuous(v) {
  if (v == null || v === '') return null
  const n = Number(v)
  if (!Number.isFinite(n) || n < STAKES_MIN || n > STAKES_MAX) return null
  return n
}

/** 0..1 的 stakes 项：(stakes-1)/4；无 stakes 返回 null。 */
export function stakesNorm(p) {
  const s = normalizeStakesContinuous(p && p.stakes)
  return s == null ? null : (s - STAKES_MIN) / (STAKES_MAX - STAKES_MIN)
}

/** 旧 arousal 项：arousal/10 夹在 0..1。 */
export function arousalTerm(p) {
  return clamp01((Number(p && p.arousal) || 0) / 10)
}

/**
 * 读一条卡的 stakes 视图（只读，不改卡、不补字段）。
 * @returns {{stakes:number,norm:number,why:string,source:string,at:number|null,confidence:number|null}|null}
 */
export function stakesOf(p) {
  if (!p || typeof p !== 'object') return null
  const s = normalizeStakesContinuous(p.stakes)
  if (s == null) return null
  return {
    stakes: s,
    norm: (s - STAKES_MIN) / (STAKES_MAX - STAKES_MIN),
    why: String(p.stakesWhy || '').slice(0, 160),
    source: String(p.stakesSource || 'unknown').slice(0, 40),
    at: Number(p.stakesAt) || null,
    confidence: Number.isFinite(Number(p.stakesConfidence)) ? Number(p.stakesConfidence) : null,
  }
}

/**
 * 排序里实际用的“姿态项”：
 *   off/shadow → 旧 arousal 项（实际分不变；shadow 只是在旁边算反事实）
 *   on         → 有 stakes 用 stakes；没有则退回旧 arousal 项（旧卡语义不变）
 * @returns {{term:number, source:'stakes'|'arousal-fallback'|'off', stakes:number|null, norm:number|null}}
 */
export function stakesTerm(p, mode = stakesMode()) {
  const a = arousalTerm(p)
  if (mode !== 'on') return { term: a, source: 'off', stakes: null, norm: null }
  const st = stakesOf(p)
  if (!st) return { term: a, source: 'arousal-fallback', stakes: null, norm: null }
  return { term: st.norm, source: 'stakes', stakes: st.stakes, norm: st.norm }
}

/**
 * 同分时按 stakes 优先（只动“同分/同档”，不改相关度差；仅 on 生效）。
 * 用于检索最终挑卡前：同分卡里，高代价的排前面；旧卡/无 stakes 不参与（-1，保持原相对序）。
 */
export function stakesTieBreak(items, mode = stakesMode()) {
  if (mode !== 'on' || !Array.isArray(items)) return items
  // 默认 0：所有有 stakes 的卡在同分时都按 stakes 排；C2_STAKES_TIE_MIN=4 可收窄成只让≥4 的高代价卡优先（敏感性）。
  const min = Number(process.env.C2_STAKES_TIE_MIN || 0)
  const arr = items.map((it, i) => {
    const p = (it && it.p) || it
    const st = stakesOf(p)
    // 同分时按 stakes 优先；无 stakes 的旧卡记 -1（保持原相对序）。
    return { it, i, s: Number(it && it.score) || 0, n: st && st.stakes >= min ? st.norm : -1 }
  })
  arr.sort((a, b) => {
    const d = b.s - a.s
    if (Math.abs(d) > 1e-9) return d
    if (b.n !== a.n) return b.n - a.n
    return a.i - b.i
  })
  return arr.map((x) => x.it)
}

/** 写卡时只透传显式给的 stakes；不给就什么都不加（旧卡/旧写入完全不变）。 */
export function stakesFieldsFromInput(input = {}) {
  const s = normalizeStakesContinuous(input && input.stakes)
  if (s == null) return {}
  const out = { stakes: s }
  const why = input.stakesWhy != null ? String(input.stakesWhy).trim().slice(0, 160) : ''
  if (why) out.stakesWhy = why
  const src = input.stakesSource != null ? String(input.stakesSource).trim().slice(0, 40) : ''
  if (src) out.stakesSource = src
  if (Number.isFinite(Number(input.stakesConfidence))) out.stakesConfidence = Math.max(0, Math.min(1, Number(input.stakesConfidence)))
  out.stakesAt = Number(input.stakesAt) || Date.now()
  return out
}

/** 只读盘点：多少卡有 stakes / 多少旧卡没有；给迁移与审计用（不写盘）。 */
export function stakesSplitReport(points = []) {
  const list = Array.isArray(points) ? points : []
  let labeled = 0, unlabeled = 0, highStakesLowArousal = 0
  const hist = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }
  for (const p of list) {
    if (!p || p.dead || p.archived) continue
    const st = stakesOf(p)
    if (!st) { unlabeled++; continue }
    labeled++
    hist[Math.round(st.stakes)] = (hist[Math.round(st.stakes)] || 0) + 1
    // “高代价低唤醒”：stakes≥4 且 当前 arousal 项 < 0.5（<5/10）
    if (st.stakes >= 4 && arousalTerm(p) < 0.5) highStakesLowArousal++
  }
  return { total: labeled + unlabeled, labeled, unlabeled, highStakesLowArousal, hist }
}

/** 审计用：卡上 stakes 是否被误写进 truth/confidence 等真值字段（纯检查，不修）。 */
export function stakesTruthLeak(card = {}) {
  const leaks = []
  if (card.confidence != null && card.stakes != null && Number(card.confidence) === Number(card.stakes)) leaks.push('confidence==stakes')
  if (card.truth != null && card.stakes != null && Number(card.truth) === Number(card.stakes)) leaks.push('truth==stakes')
  return leaks
}
