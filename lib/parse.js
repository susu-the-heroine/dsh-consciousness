/**
 * 查询解析
 * ========
 *
 * 两件事：
 *   时间窗 —— 「昨天聊了什么」不该走内容匹配，该按时间倒序列出来
 *   否定   —— 「别给我看吵架那些」要能识别，不然她照样把吵架的翻出来
 */

/* ---------- 时间意图 ----------
 * 「昨天聊了什么」「上周那事」——之前完全做不到，只按字面查。
 * 这层把查询里的时间词解析成一个区间，检索时按 born 过滤。
 */
export const TIME_WINDOWS = [
  { pat: /今天|今日/, days: 1, label: '今天' },
  { pat: /昨天|昨日/, from: 1, to: 2, label: '昨天' },
  { pat: /前天/, from: 2, to: 3, label: '前天' },
  { pat: /最近\s*(\d+)\s*天/, dyn: true, label: '最近 N 天' },
  { pat: /这周|本周|这一周/, days: 7, label: '这周' },
  { pat: /上周|上个星期|上一周/, from: 7, to: 14, label: '上周' },
  { pat: /这个月|本月/, days: 30, label: '这个月' },
  { pat: /上个月|上月/, from: 30, to: 60, label: '上个月' },
  { pat: /半年前/, from: 180, to: 365, label: '半年前' },
  { pat: /去年/, from: 365, to: 730, label: '去年', fuzzy: true },
  { pat: /前年/, from: 730, to: 1100, label: '前年', fuzzy: true },
]

/** 从查询里抠出时间窗。返回 {from, to, label, rest} 或 null */
export function parseTimeWindow(query) {
  const q = String(query || '')
  const now = Date.now()
  for (const w of TIME_WINDOWS) {
    const m = w.pat.exec(q)
    if (!m) continue
    let from, to
    if (w.dyn) {
      const n = Math.max(1, Math.min(365, Number(m[1]) || 7))
      from = 0
      to = n
    } else if (w.from !== undefined) {
      from = w.from
      to = w.to
    } else {
      from = 0
      to = w.days
    }
    // 只把时间词从查询里抠掉，剩下的当内容查
    const rest = q.replace(w.pat, ' ').replace(/\s+/g, ' ').trim()
    return {
      fromMs: now - to * 86400000,
      toMs: now - from * 86400000,
      label: w.label.replace('N', String(w.dyn ? (Number(m[1]) || 7) : '')),
      fuzzy: !!w.fuzzy || (to - from) > 60,
      rest,
    }
  }
  return null
}

/* ---------- 否定 ----------
 * 「不是那次吵架」——之前照样把「吵架」全翻出来。
 */
export const NEG_PATTERNS = [
  // 2026-11-20：「是不是…」是在问，不是在排除——原来这条把问句当否定，
  // 一句「是不是那次吵架」直接把「那次吵架」拉进排除表。加个前视：前面是「是」的不算。
  /(?<!是)不是([^，。,\s]{2,12})/g,
  // 2026-12-04：`除了土豆还买了啥` 原来把「土豆还买了啥」整串当排除词——
  // 到「还/也/再」就该停，那后面是下一个问句成分，不是被排除的东西。
  /除了([^，。,；\s还也再]{2,12})/g,
  /(?:别|甭)提([^，。,\s]{2,12})/g,
  // 2026-12-04：头注拿「别给我看吵架那些」当例子，可它**根本匹配不上**——
  // 表里只有「别提」。补两条常见的口头说法。
  /(?:别|不要|不用)给我看([^，。,\s]{2,12})/g,
  /(?:不要|别|甭)看([^，。,\s]{2,12})/g,
  /去掉([^，。,\s]{2,12})/g,
]

/** 抠出要排除的词。返回 string[] */
export function parseNegations(query) {
  const q = String(query || '')
  const out = []
  for (const pat of NEG_PATTERNS) {
    pat.lastIndex = 0
    let m
    while ((m = pat.exec(q)) !== null) {
      // 尾巴常粘着「那些/这类/这种」——切掉，排除词只留名词本身。
      const w = String(m[1] || '').trim()
        .replace(/(那些|这类|这种|的事)$/u, '')
        .replace(/(他|她|它|了|吧|啊)$/u, '')   // 「甭提他了」只剩个「他」——这不是物件，别当排除词
        .trim()
      if (w.length >= 2) out.push(w)
    }
  }
  return out
}
