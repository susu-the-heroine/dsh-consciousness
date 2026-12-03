/**
 * emostate.js —— 判定结果怎么落到八维上。
 *
 * 三道闸，缺一条就容易一句话把状态顶满：
 *   1. 置信 < 0.7 只准动 mix，不准动八维（宁可少判，不许乱判）
 *   2. 每维单次最多动 0.15
 *   3. 每维半衰期 30 分钟，先衰减再叠加
 *
 * 八维沿用现有心跳：calm / lonely / wistful / flutter / unreconciled / weary / dazed / tender
 */

const DIMS = ['calm', 'lonely', 'wistful', 'flutter', 'unreconciled', 'weary', 'dazed', 'tender']

// 每个桶给哪几个维度加分，加多少（比例，最后再乘强度）
const MAP = {
  angry: { unreconciled: 0.9, flutter: 0.2 },
  displeased: { unreconciled: 0.6, calm: -0.3 },
  urge: { flutter: 0.6, unreconciled: 0.2 },
  low: { weary: 0.7, calm: -0.2 },
  collapse: { weary: 0.9, lonely: 0.3, calm: -0.4 },
  dejected: { lonely: 0.7, wistful: 0.4 },
  anxious: { flutter: 0.8, dazed: 0.3 },
  curious: { flutter: 0.3, calm: 0.1 },
  tender: { tender: 0.9, calm: 0.2 },
  happy: { calm: 0.5, tender: 0.3 },
  calm: { calm: 0.3 },
  declared: { calm: 0.1 },
}

const HALF_MS = 30 * 60 * 1000
const CAP = 0.15

const clamp01 = (x) => Math.max(0, Math.min(1, x))

/** 先按半衰期衰减到此刻 */
export function decayDims(dims, dimsAt, now = Date.now()) {
  const d = { ...(dims || {}) }
  const dt = Math.max(0, now - (Number(dimsAt) || now))
  const k = Math.pow(0.5, dt / HALF_MS)   // 1 → 未衰减；0.5 → 过了半小时
  for (const key of DIMS) if (Number.isFinite(d[key])) d[key] = clamp01(d[key] * k)
  return d
}

/**
 * @param {object} heart   现有心跳（读 readHeart 的结果）
 * @param {object} judged  appraise 的输出
 * @param {number} [now]
 * @returns {{dims, mix, changed, why, confidence}}
 */
export function applyState(heart, judged, now = Date.now()) {
  const h = heart || {}
  const bucket = String((judged && judged.bucket) || 'calm')
  const conf = Number((judged && judged.confidence) || 0)
  const strong = Math.max(0, Math.min(1, Number((judged && judged.intensity) || 0)))

  const dims = decayDims(h.dims, h.dimsAt, now)
  let changed = false

  if (conf >= 0.7) {
    const add = MAP[bucket] || MAP.calm
    for (const [k, w] of Object.entries(add)) {
      const delta = Math.max(-CAP, Math.min(CAP, w * strong * CAP * 2))
      dims[k] = clamp01((dims[k] || 0) + delta)
      if (delta !== 0) changed = true
    }
    return { dims, dimsAt: now, changed, why: 'conf ' + conf + ' 够，动八维', confidence: conf }
  }

  // 置信不够：只更新 mix，八维一个字不动（只做衰减）
  const mix = { ...(h.mix || {}) }
  mix[bucket] = clamp01((Number(mix[bucket]) || 0) * 0.7 + strong * 0.3)
  return { dims, dimsAt: now, changed: false, why: 'conf ' + conf + ' 不够，只更新 mix', confidence: conf, mix }
}

/** 自检：八维能不能反推出 moodKey（一致性） */
export function dominantDim(dims) {
  let best = 'calm'
  let v = -1
  for (const k of DIMS) {
    const x = Number((dims || {})[k]) || 0
    if (x > v) { v = x; best = k }
  }
  return { dim: best, value: Math.round(v * 1000) / 1000 }
}
