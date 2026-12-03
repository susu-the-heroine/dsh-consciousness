/**
 * 结构信号：从一句话里读出「什么时候」「什么情绪」「多重要」「提到谁」。
 *
 * 为什么要这个：bge 只吃文本。用户问「上个月那件让我难受的」，
 * 它看见的是一串字，看不见这条记忆是什么时候生的、当时什么极性。
 * 而识海每条记忆都带着这些——polarity、arousal、recallCount、born、entities。
 *
 * 打分只在「查询里真出现了这类线索」时才加，不常开。
 * 常开会把纯语义查询也拉偏，之前加向量就吃过这个亏（84.6 < 85.4）。
 */

const W = 86400000

/* 时间词 → 相对今天的天数区间 [起, 止)。null 表示不用时间过滤 */
const TIME_RULES = [
  { re: /刚才|刚刚|就刚刚|刚刚那/, win: [0, 1] },
  { re: /今天|今日/, win: [0, 1] },
  { re: /昨天|昨日/, win: [1, 2] },
  { re: /前天/, win: [2, 3] },
  { re: /这几天|这两天|最近几天/, win: [0, 5] },
  { re: /上周|上星期/, win: [5, 14] },
  { re: /这周|本周/, win: [0, 7] },
  { re: /上个月|上月/, win: [20, 45] },
  { re: /这个月|本月/, win: [0, 31] },
  { re: /前阵子|前段时间|不久前|早些时候/, win: [15, 120] },
  { re: /去年/, win: [300, 800] },
  { re: /很久以前|好久以前|很早以前|当年/, win: [200, 9999] },
  { re: /第一次|最早|最开始/, win: null, flag: 'earliest' },
]

/* 情绪词 → 期望极性。1 正 / -1 负 */
const EMO_RULES = [
  { re: /难受|难过|伤心|痛|哭|崩|崩溃|委屈|憋|堵得慌|想哭/, pol: -1 },
  { re: /生气|气死|火大|发火|急|烦|烦死|恶心|讨厌|骂/, pol: -1 },
  { re: /怕|害怕|慌|紧张|吓/, pol: -1 },
  { re: /开心|高兴|爽|舒服|踏实|暖|感动|幸福|满足|笑/, pol: 1 },
  { re: /得意|骄傲|骄傲|牛|厉害|值了|赚了/, pol: 1 },
]

/* 频次词 → 按 recallCount 排序 */
const FREQ_RULES = [
  /老提|总提|经常提|老说|总说|老想|总想|最常|反复|一直记着|总想起|最常想起/,
  /重要|最要紧|最关键|第一|核心/,
]

/* 排除词：会不会是「不是那个」这种 */
const NEG = /不是|别|不要|除了|排除/

/**
 * 解析一句查询，返回命中的结构线索。
 * @param {string} query
 * @param {number} nowMs
 * @returns {{time:null|[number,number], earliest:boolean, polarity:0|1|-1, freq:boolean, negate:boolean}}
 */
export function parseQuery(query, nowMs = Date.now()) {
  const q = String(query || '')
  const out = { time: null, earliest: false, polarity: 0, freq: false, negate: NEG.test(q) }

  for (const r of TIME_RULES) {
    if (r.re.test(q)) {
      if (r.flag === 'earliest') out.earliest = true
      else out.time = r.win
      break
    }
  }
  for (const r of EMO_RULES) {
    if (r.re.test(q)) { out.polarity = r.pol; break }
  }
  for (const re of FREQ_RULES) {
    if (re.test(q)) { out.freq = true; break }
  }
  return out
}

/* 权重：只在对应线索命中时生效 */
export const BONUS = {
  time: 0.80,
  polarity: 0.60,
  freq: 0.40,
  earliest: 0.70,
}

/**
 * 给一批记忆算结构加分。
 *
 * @param {{time:any, earliest:boolean, polarity:number, freq:boolean}} parsed
 * @param {Array<{id:number, born?:number, at?:number, polarity?:number, recallCount?:number}>} memories
 * @param {number} nowMs
 * @returns {Map<number, number>} id -> 加分（0 到 1.6 之间）
 */
export function structuralBonus(parsed, memories, nowMs = Date.now()) {
  const bonus = new Map()
  if (!memories || !memories.length) return bonus

  const add = (id, v) => bonus.set(id, (bonus.get(id) || 0) + v)

  // 时间窗
  if (parsed.time) {
    const [lo, hi] = parsed.time
    for (const m of memories) {
      const t = Number(m.born ?? m.at ?? 0)
      if (!t) continue
      const days = (nowMs - t) / W
      if (days >= lo && days < hi) add(m.id, BONUS.time)
    }
  }

  // 最早那条
  if (parsed.earliest) {
    let best = null, bt = Infinity
    for (const m of memories) {
      const t = Number(m.born ?? m.at ?? 0)
      if (t && t < bt) { bt = t; best = m.id }
    }
    if (best !== null) add(best, BONUS.earliest)
  }

  // 极性
  if (parsed.polarity !== 0) {
    for (const m of memories) {
      const p = Number(m.polarity ?? 0)
      if (p === parsed.polarity) add(m.id, BONUS.polarity)
    }
  }

  // 频次：被想起最多的前 20%
  if (parsed.freq) {
    const arr = memories
      .map((m) => [m.id, Number(m.recallCount ?? 0)])
      .filter((x) => x[1] > 0)
      .sort((a, b) => b[1] - a[1])
    const cut = Math.max(1, Math.floor(arr.length * 0.2))
    for (const [id] of arr.slice(0, cut)) add(id, BONUS.freq)
  }

  return bonus
}

/**
 * 把结构分合进已有的排序。
 * 只在有线索时才动，没线索的查询原样返回——这就是「条件触发」。
 */
export function mergeBonus(rankedIds, bonus, opts = {}) {
  if (!bonus || bonus.size === 0) return rankedIds
  const scale = opts.scale ?? 1.0
  const base = rankedIds.length
  return rankedIds
    .map((id, i) => ({ id, s: (base - i) / base + (bonus.get(id) || 0) * scale }))
    .sort((a, b) => b.s - a.s)
    .map((x) => x.id)
}
