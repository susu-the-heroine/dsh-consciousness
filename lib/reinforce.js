/**
 * 被想起一次 / 失败一次
 * ======================
 *
 * T-P2-05 口径（2026-12-31）：
 *   · 系统检索命中（review=true）只是**访问热度**：记 hit、推 lastSeen，不动 strength / difficulty /
 *     recallCount / arousal——它不是提取练习，不能当“记住”。
 *   · 只有 confirmed（用户确认/证据核对）才进“记忆证据”：growStability、难度下降、recallCount+1。
 *   · 失败/纠正走 lapsePoint：lapse 计数 + lapseStability（部分重置）+ 难度上升；
 *     默认 **shadow**（只记录 + 算出“若按失败算会掉多少”），`C2_SIGNAL_LAPSE=on` 才真改 strength。
 *   · 旧 `recallCount`（命中+refresh 混在一起）第一次碰到时拆到 `legacyRecallCount`（signals.splitLegacyRecall）。
 *
 * FSRS 仍不启用完整调度；只借 S/D/R 状态与成功/失败两个分支。
 */
import { initialDifficulty, growStability, updateDifficulty, retrievability, lapseStability, MIN_STABILITY } from '../assets/retention.js'
import { recordSignal, splitLegacyRecall } from './signals.js'

function baseMath(p, nowArg) {
  const a = typeof p.arousal === 'number' ? p.arousal : 5
  const s0 = Math.max(MIN_STABILITY, Number(p.strength) || (30 + a * 6))
  const now = Number(nowArg) || Date.now()
  const t0 = Math.max(Number(p.born) || 0, Number(p.lastSeen) || 0) || now
  const age = Math.max(0, (now - t0) / 86400000)
  const r = retrievability(age, s0)
  const d = Number(p.difficulty)
  const diff = Number.isFinite(d) ? d : initialDifficulty({ importance: Number(p.imp) || 0.5 })
  return { a, s0, now, r, diff }
}

/**
 * 被想起一次。
 * @param {object} p
 * @param {{signal?:'hit'|'confirmed'|'used', now?:number, sea?:string, root?:string, via?:string, persist?:boolean}} [opts]
 *   signal 默认 'hit'（lib/tools.js 两处检索写回都不传 opts → 走访问热度，不再当“记住”）。
 */
export function reinforcePoint(p, opts = {}) {
  if (!p || typeof p !== 'object') return p
  const signal = String(opts.signal || 'hit')
  if (signal === 'lapse') return lapsePoint(p, opts)
  const now = Number(opts.now) || Date.now()
  const m = baseMath(p, now)

  if (signal === 'confirmed') {
    // 用户确认 / 证据核对：这是“记住”的证据，才涨强度。
    splitLegacyRecall(p, { now })
    p.strength = Math.round(growStability(m.s0, m.diff, m.r) * 100) / 100
    p.difficulty = updateDifficulty(m.diff, { success: true, r: m.r })
    p.lastSeen = Math.max(Number(p.lastSeen) || 0, now)
    p.confirmedAt = now
    recordSignal(p, 'confirmed', { at: now, sea: opts.sea, root: opts.root, via: opts.via || 'confirm', persist: opts.persist })
    return p
  }

  if (signal === 'used') {
    // 被答复引用：记 used 与可及性；不动 strength/recallCount/arousal。
    splitLegacyRecall(p, { now })
    recordSignal(p, 'used', { at: now, sea: opts.sea, root: opts.root, via: opts.via || 'used', persist: opts.persist })
    return p
  }

  // 默认：系统检索命中 = 访问热度。记 hit、推 lastSeen（可及性），不碰记忆证据。
  splitLegacyRecall(p, { now })
  recordSignal(p, 'hit', { at: now, sea: opts.sea, root: opts.root, via: opts.via || 'search', persist: opts.persist })
  p.lastSeen = Math.max(Number(p.lastSeen) || 0, now)
  p.lastAccessAt = Math.max(Number(p.lastAccessAt) || 0, now)
  return p
}

/** 失败/纠正：lapse 计数 + 失败数学（lapseStability / 难度 +0.15）。默认 shadow，不改 strength。 */
export function lapsePoint(p, opts = {}) {
  if (!p || typeof p !== 'object') return p
  const now = Number(opts.now) || Date.now()
  const mode = opts.apply !== undefined
    ? (opts.apply ? 'on' : 'shadow')
    : (String(process.env.C2_SIGNAL_LAPSE || 'shadow').toLowerCase() === 'on' ? 'on' : 'shadow')
  const m = baseMath(p, now)
  const nextS = Math.round(lapseStability(m.s0) * 100) / 100
  const nextD = updateDifficulty(m.diff, { success: false, r: m.r })
  splitLegacyRecall(p, { now })
  recordSignal(p, 'lapse', { at: now, reason: opts.reason || 'doubt', sea: opts.sea, root: opts.root, via: opts.via || 'doubt', persist: opts.persist })
  if (opts.why) p.lapseWhy = String(opts.why).slice(0, 120)
  // 影子：先算清“若按失败算会掉多少”（不算的话不动 strength）
  p.lapsePreview = {
    at: now, mode,
    strengthFrom: Math.round(m.s0 * 100) / 100, strengthTo: nextS,
    difficultyFrom: Math.round(m.diff * 100) / 100, difficultyTo: Math.round(nextD * 100) / 100,
  }
  if (mode === 'on') {
    p.strength = nextS
    p.difficulty = nextD
    p.lapseAppliedAt = now
  }
  return p
}
