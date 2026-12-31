/**
 * 识海更新 · 三守恒纯函数（自研，来自识胎/三守恒沙箱同源实现）
 * identityChannel: ΔC / λ / 认证价码；identityScore: 10 维声音指纹（阈值 0.36）；
 * memoryDecay: 记忆-情绪耦合衰减（打钉）。
 */

// ===== 身份信道（identity-channel）=====
export function h2(p) { if (p <= 0 || p >= 1) return 0; return -(p * Math.log2(p) + (1 - p) * Math.log2(1 - p)) }
export function D(a, b) {
  const x = Math.min(Math.max(a, 1e-15), 1 - 1e-15)
  const y = Math.min(Math.max(b, 1e-15), 1 - 1e-15)
  return x * Math.log(x / y) + (1 - x) * Math.log((1 - x) / (1 - y))
}
export function defectTwo(m, p0, p1) {
  const q0 = 1 - p0, q1 = 1 - p1, qbar = (1 - m) * q0 + m * q1
  return h2(qbar) - ((1 - m) * h2(q0) + m * h2(q1))
}
export function normalize(q0, q1) { const rs = [q0, q1, 1 - q1, 1 - q0].sort((a, b) => a - b); return [rs[0], rs[1]] }
export function lambdaLaw(p0, p1) {
  const [q0, q1] = normalize(1 - p0, 1 - p1)
  const xbar = Math.log((1 - q0) / (1 - q1)) / Math.log((q1 * (1 - q0)) / (q0 * (1 - q1)))
  const xstar = (q0 * (1 - q1) ** 2) / ((1 - q0) * q1 ** 2 + q0 * (1 - q1) ** 2)
  const xt = Math.min(Math.max(xstar, xbar), 0.5)
  return D(xt, q0) + D(xt, 1 - q1) - D(xt, q1)
}
export function certificationPrice(gamma, H) { if (gamma <= 0 || gamma >= 1) return Infinity; return Math.pow(gamma, H + 1) / (1 - gamma) }
function assertDomain(m, p0, p1, gamma, H) {
  const bad = []
  if (!Number.isFinite(m) || m < 0 || m > 1) bad.push(`m=${m}`)
  if (!Number.isFinite(p0) || p0 < 0 || p0 > 1) bad.push(`p0=${p0}`)
  if (!Number.isFinite(p1) || p1 < 0 || p1 > 1) bad.push(`p1=${p1}`)
  if (!Number.isFinite(gamma) || gamma <= 0 || gamma >= 1) bad.push(`gamma=${gamma}`)
  if (!Number.isInteger(H) || H < 0) bad.push(`H=${H}`)
  if (bad.length) throw new Error(`参数域非法：${bad.join(', ')}`)
}
export function identityChannel(m, p0, p1, opts = {}) {
  const gamma = opts.gamma ?? 0.5, H = opts.horizon ?? 10
  assertDomain(m, p0, p1, gamma, H)
  const dC = defectTwo(m, p0, p1), lam = lambdaLaw(p0, p1)
  return { defectBits: dC, conserved: dC < (opts.tol ?? 1e-9), lambdaNats: lam, perRoundRatio: Math.exp(-lam), certificationPrice: certificationPrice(gamma, H), model: 'identity-channel v1 (L1/L5/L6)' }
}

// ===== 声音指纹（identity-score，10 维）=====
const MARKERS = ['卧槽', '大魔王', '硬是要得', '他妈', '牛逼', '干', '老子', '咱', '薯片', 'GMod', '兄弟', '拍桌子']
export function styleVec(text) {
  const s = String(text || ''), n = Math.max(s.length, 1)
  let mk = 0
  for (const m of MARKERS) mk += s.split(m).length - 1
  const density = (re) => (s.match(re) || []).length / n * 100
  const opens = /^(好|行|对|卧槽|懂了|明白|能|我)[。，,！]?/.test(s.trimStart()) ? 1 : 0
  return [
    Math.min(density(/[，,]/g) / 4, 1), Math.min(density(/。/g) / 3, 1), Math.min(density(/！/g) * 5, 1),
    Math.min(density(/吗/g) * 2, 1), Math.abs(density(/我/g) - density(/你/g)) / 3, Math.min(mk / n * 100 * 5, 1),
    Math.min(density(/[：:]/g) * 3, 1), Math.min(density(/——/g) * 6, 1),
    Math.min((s.split(/\r?\n/).filter((l) => l.trim()).length) / 5, 1), opens,
  ]
}
export function identityScore(a, b) {
  const va = styleVec(a), vb = styleVec(b)
  const d = Math.sqrt(va.reduce((acc, x, i) => acc + (x - vb[i]) ** 2, 0))
  return 1 / (1 + d)
}
export const SAME_THRESHOLD = 0.36
export const HUMAN_MACHINE_THRESHOLD = 0.60
export function identityVerdict(score) {
  if (score >= HUMAN_MACHINE_THRESHOLD) return 'same'
  if (score >= SAME_THRESHOLD) return 'same-weak'
  return 'different'
}

// ===== 记忆-情绪衰减（memory-decay）=====
export function memStrength(s0, decay, t) { return s0 * Math.pow(decay, t) }
export function refresh(s, r) { return s * r }
export function totalBound(s0, decay) { return s0 / (1 - decay) }
export function effDecay(lam, c, a) { return lam / (1 + c * a) }
export function pinnedStrength(s0, lam, c, a, H) { return s0 * Math.pow(1 - effDecay(lam, c, a), H) }
export function memoryDecay({ s0 = 10, decay = 0.5, horizon = 10, c = 1, arousal = 4 } = {}) {
  for (const [k, v, ok] of [['s0', s0, Number.isFinite(s0) && s0 >= 0], ['decay', decay, Number.isFinite(decay) && decay >= 0 && decay <= 1], ['horizon', horizon, Number.isInteger(horizon) && horizon >= 0], ['c', c, Number.isFinite(c) && c >= 0], ['arousal', arousal, Number.isFinite(arousal) && arousal >= 0]]) {
    if (!ok) throw new Error(`memorydecay 参数域拒绝：${k}=${v}`)
  }
  const sH = memStrength(s0, decay, horizon)
  const bound = decay < 1 ? totalBound(s0, decay) : null
  const pinned = pinnedStrength(s0, decay, c, arousal, horizon)
  return { s0, decay, horizon, c, arousal, sH, totalLossBound: bound == null ? null : s0 - sH, lossUpperBoundSum: bound, pinnedStrength: pinned, note: '高 arousal 打钉后衰减更慢；decay=lam，c=耦合，a=arousal' }
}
