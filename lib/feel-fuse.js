// 规则 + 模型的融合判定：模型有把握就用模型，没把握退回规则
// 依据：98 条盲标上，模型置信 ≥55% 的那 73 条细桶准 79%，<55% 的只有 42%
import { appraise, BUCKETS } from './appraise.js'
import { judge, isAvailable } from './feel-head.js'

export const FUSE_THRESHOLD = 0.55

const COARSE = {
  angry: 'neg', displeased: 'neg', urge: 'act', calm: 'act',
  curious: 'ask', tender: 'warm', anxious: 'wor',
  low: 'low', collapse: 'low', dejected: 'low',
}

// 异步版：先跑规则拿地基，再看模型有没有更硬的话说
export async function fuseAppraise(opts = {}) {
  const base = appraise(opts)
  if (!isAvailable()) return { ...base, via: 'rule' }
  let m
  try {
    m = await judge(opts.text || '')
  } catch {
    return { ...base, via: 'rule' }
  }
  if (m && m.conf >= FUSE_THRESHOLD && BUCKETS.includes(m.bucket)) {
    return {
      ...base,
      bucket: m.bucket,
      klass: COARSE[m.bucket] || base.klass,
      confidence: m.conf,
      model: m,
      via: 'model',
      ruleBucket: base.bucket,
      reasons: [`模型 ${m.bucket} ${(m.conf * 100).toFixed(0)}%`, ...(base.reasons || []).slice(0, 2)],
    }
  }
  return { ...base, via: 'rule', model: m || null }
}
