/**
 * dedup-identity.js —— 写前近重复闸的「跨日期/跨会话」保护（H1 / 2026-12-28）
 * ================================================================
 * 背景：`memory_add` 写前近重复闸（字面 Jaccard>=0.8 或语义>=0.92）在公开基准 LME-S 上
 *   把「同一事实、不同日期/会话」的会话卡判成重复（113 卡/79 金标/48 题被吞；multi-session
 *   只剩 3/27 可计分）。事实没变、只是日期/会话不同——这类卡应保留为两条（两条都有证据价值：
 *   时间推理、知识更新、多会话推理都要用到「哪一天/哪次会话说的」）。
 *
 * 判据（保守，只放行明确的「不同日期 或 不同会话」）：
 *   1) 从 title+text 里抽显式日期（ISO / 英文月名 / 中文年月日 / 中文月日）与显式会话标记
 *      （[session_1 | ...]、[session <id> | ...]、[D1:3]、[lme ... s <sid>]、[locomo ... s1]、
 *       session_id: ...）；
 *   2) 新旧两张卡都抽到日期且**没有交集** → 视为不同身份；或都抽到会话且**没有交集** → 不同身份；
 *   3) 其余情况（抽不到、或共享任一日期/会话）→ 返回 false，走原来的近重复闸（同会话同文、
 *      60 秒重试闸、同日期重复都照旧拦）。
 *
 * 纯函数、不读写盘、不依赖模型/网络；旧调用方不传这个模块时行为不变。
 */

const MONTHS = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
  may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9,
  oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
}

const pad2 = (n) => String(n).padStart(2, '0')
const mkDate = (y, m, d) => {
  const Y = Number(y), M = Number(m), D = Number(d)
  if (!Number.isFinite(Y) || !Number.isFinite(M) || !Number.isFinite(D)) return ''
  if (Y < 1900 || Y > 2200 || M < 1 || M > 12 || D < 1 || D > 31) return ''
  return `${Y}-${pad2(M)}-${pad2(D)}`
}

/**
 * 抽显式日期 / 会话标记。
 * @param {string} title
 * @param {string} text
 * @returns {{dates: string[], sessions: string[]}}
 */
export function identityOf(title, text) {
  const raw = String(title == null ? '' : title) + '\n' + String(text == null ? '' : text)
  const dates = new Set()
  const sessions = new Set()

  // 1) ISO / 斜杠 / 点分日期：2023-05-08、2023/05/20、2023.05.08
  for (const m of raw.matchAll(/(?:^|[^\d])(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/g)) {
    const d = mkDate(m[1], m[2], m[3])
    if (d) dates.add(d)
  }
  // 2) 英文月名日期：8 May, 2023 / May 8, 2023 / 8 May 2023
  for (const m of raw.matchAll(/\b(\d{1,2})\s+([A-Za-z]{3,9})\.?,?\s+(20\d{2})\b/g)) {
    const mo = MONTHS[String(m[2]).toLowerCase()]
    if (mo) { const d = mkDate(m[3], mo, m[1]); if (d) dates.add(d) }
  }
  for (const m of raw.matchAll(/\b([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(20\d{2})\b/g)) {
    const mo = MONTHS[String(m[1]).toLowerCase()]
    if (mo) { const d = mkDate(m[3], mo, m[2]); if (d) dates.add(d) }
  }
  // 3) 中文年月日 / 月日
  for (const m of raw.matchAll(/(20\d{2})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/g)) {
    const d = mkDate(m[1], m[2], m[3])
    if (d) dates.add(d)
  }
  for (const m of raw.matchAll(/(?<!\d)(\d{1,2})\s*月\s*(\d{1,2})\s*日/g)) {
    const M = Number(m[1]), D = Number(m[2])
    if (M >= 1 && M <= 12 && D >= 1 && D <= 31) dates.add(`M${pad2(M)}-${pad2(D)}`)
  }

  // 4) 显式会话标记（只认结构化标记，不认正文里随便出现的 s1/session 单词）
  for (const m of raw.matchAll(/\[session_(\d+)\b/gi)) sessions.add(`session_${Number(m[1])}`)
  for (const m of raw.matchAll(/\[session\s+([^\]|\s]+)/gi)) sessions.add(`sid:${m[1]}`)
  for (const m of raw.matchAll(/\[D(\d+):(\d+)\]/g)) sessions.add(`session_${Number(m[1])}`)
  for (const m of raw.matchAll(/\[lme\s+\S+\s+s\s+([^\]]+)\]/gi)) sessions.add(`sid:${String(m[1]).trim()}`)
  for (const m of raw.matchAll(/\[locomo\s+\S+\s+s(\d+)\]/gi)) sessions.add(`session_${Number(m[1])}`)
  for (const m of raw.matchAll(/\bsession[_\s-]?id\s*[:=]\s*([A-Za-z0-9_-]+)/gi)) sessions.add(`sid:${m[1]}`)

  return { dates: [...dates].sort(), sessions: [...sessions].sort() }
}

/**
 * 新旧两张卡是否属于「不同日期 或 不同会话」。
 * 只有双方都带对应身份、且交集为空时才放行；否则 false（走原近重复闸）。
 * @param {string} newTitle
 * @param {string} newText
 * @param {string} oldTitle
 * @param {string} oldText
 * @returns {boolean}
 */
export function differentIdentity(newTitle, newText, oldTitle, oldText) {
  try {
    const a = identityOf(newTitle, newText)
    const b = identityOf(oldTitle, oldText)
    const datesDiffer = a.dates.length > 0 && b.dates.length > 0 && !a.dates.some((d) => b.dates.includes(d))
    const sessionsDiffer = a.sessions.length > 0 && b.sessions.length > 0 && !a.sessions.some((s) => b.sessions.includes(s))
    return !!(datesDiffer || sessionsDiffer)
  } catch {
    return false
  }
}

export default { identityOf, differentIdentity }
