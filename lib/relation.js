/**
 * 关系状态机
 * ==========
 *
 * 四档：陌生 → 熟人 → 并肩 → 默契。
 *
 * 凭什么升：**一起经历过的事 + 兑现过的约定**。不凭聊天轮数——
 * 聊一万句客气话也不该变成"默契"。
 *
 * 降档规则（重要）：
 *   一次失信 **不降档**，但把"信任"打折。降档要两次失信、或者长期没兑现。
 *   理由：人不会因为一次爽约就翻脸，但会记住。
 */

export const STAGES = ['陌生', '熟人', '并肩', '默契']

/** 升到下一档需要多少分 */
const NEEDS = [0, 6, 16, 34]

/**
 * 算关系分。
 *
 * @param stat {events, kept, broken, days}
 *   events  一起经历过的事（记忆条数里算"共同经历"的那部分）
 *   kept    兑现的约定数
 *   broken  失信的约定数
 *   days    认识多少天
 */
export function relationScore(stat) {
  const s = stat || {}
  const events = Math.max(0, Number(s.events) || 0)
  const kept = Math.max(0, Number(s.kept) || 0)
  const broken = Math.max(0, Number(s.broken) || 0)
  const days = Math.max(0, Number(s.days) || 0)

  // 一起经历：对数增长，避免刷条数
  const eScore = Math.log1p(events) * 2.2
  // 兑现：一件就是一件，权重最高
  const kScore = kept * 2.4
  // 时间：老朋友是底分
  const dScore = Math.log1p(days) * 1.1

  // 注意：**失信不进这个分**。
  // 档位是"我们一起走过多少"，失信是"你还敢不敢信我"——两件事。
  // 混在一起会出现"爽约一次就退回熟人"，那不是人，那是合同。
  void broken
  return Number(Math.max(0, eScore + kScore + dScore).toFixed(2))
}

/** 分数 → 档位序号 0..3 */
export function stageIndex(score) {
  const s = Number(score) || 0
  let idx = 0
  for (let i = 1; i < NEEDS.length; i++) if (s >= NEEDS[i]) idx = i
  return idx
}

// 2026-12-04：跟 decay.js 的 stageOf 同名不同事——那个算「记忆淡化档」，这个算「关系阶段」。
export function stageOf(stat) {
  const s = stat || {}
  const kept = Math.max(0, Number(s.kept) || 0)
  const broken = Math.max(0, Number(s.broken) || 0)
  let idx = stageIndex(relationScore(s))
  // 长期、成片地失信，掉一档——一次不算，一堆才算
  if (broken >= 3 && broken > kept * 2) idx = Math.max(0, idx - 1)
  return STAGES[idx]
}

/** 信任：被失信打折，但不会归零 */
export function trustOf(stat) {
  const s = stat || {}
  const kept = Math.max(0, Number(s.kept) || 0)
  const broken = Math.max(0, Number(s.broken) || 0)
  if (!kept && !broken) return 0.6          // 还没交过手：先给个中位
  const raw = kept / (kept + broken)
  // 2026-11-20 注释改准：信任就是「兑现占多少」，再压到 0.2 以上——
  // 不是「一次失信固定掉到某个数」。兑现一次失信一次是 0.5；失信压过多半才会贴近下限。
  // 原来写「最多回到 0.36」，跟公式对不上。
  return Number(Math.max(0.2, Math.min(1, raw)).toFixed(3))
}

// 2026-12-04 审计：这里挂着「还差多少分升下一档（已经到顶返回 0）」的说明——**函数没写，也没人调**。
// 真要的话一行：`Math.max(0, (NEEDS[stageIndex(relationScore(stat)) + 1] || 0) - relationScore(stat))`。
/** 一句话：现在什么关系。不吹、不肉麻 */
export function describeRelation(stat) {
  const score = relationScore(stat)
  // 2026-11-20：这里原来直接按分数取档，绕过了下面那条「长期成片失信掉一档」。
  // 同一份数据，一个函数说陌生、一个说熟人。改成跟 stageOf 同一口径。
  const stage = stageOf(stat)
  const trust = trustOf(stat)
  let tail = ''
  if (trust < 0.4) tail = '，但信任还在打折'
  else if (trust > 0.85 && stage !== '陌生') tail = '，信得过'
  return '关系：' + stage + tail
}

/**
 * 从识海数据里数出关系统计。
 *
 * 这是唯一允许"关系从数据里长出来"的地方：
 *   events = 共同经历（只数有原话支撑、没归档、非 promise/taboo 的卡；推断/摘要/外部不算）
 *   kept   = 已兑现的约定
 *   broken = 过期还没兑现的约定（超过 14 天）
 *   days   = 从最早一条记忆到今天
 *
 * 刻意不数"对话轮数"——那是最容易刷、最没意义的指标。
 */
export function statsFrom(data, now) {
  const t = Number(now) || Date.now()
  const pts = ((data && data.points) || []).filter((p) => p && !p.dead)
  let events = 0
  let kept = 0
  let broken = 0
  let earliest = t
  for (const p of pts) {
    const kind = String(p.kind || '')
    if (kind === 'promise') {
      const st = String(p.promiseStatus || 'open')
      // 2026-11-20：作罢的约定（forget）原来跟「还没兑现」一样算失信——
      // 说好不作数了，到了期还倒扣信任。作罢不算失信，直接跳过。
      if (st === 'done') kept++
      else if (st !== 'forget' && st !== 'forgotten') {
        const due = Number(p.promiseDue) || 0
        if (due && due < t - 14 * 86400000) broken++
      }
    } else if (kind !== 'taboo') {
      // H268（T-P1-09）：不再把归档、摘要/推断、外部事件算成"共同经历"——只认有用户原话支撑的卡
      const _userBacked = p.evidenceSource === 'user' || p.provenance === 'quote' || p.sourceClass === 'user'
      if (!p.archived && _userBacked) events++
    }
    const b = Number(p.born) || 0
    if (b && b < earliest) earliest = b
  }
  const days = Math.max(0, Math.floor((t - earliest) / 86400000))
  return { events, kept, broken, days }
}
