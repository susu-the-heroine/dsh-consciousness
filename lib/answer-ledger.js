/**
 * 答案层 · 事实台账 + 缺口第二跳（H97 方法的产品化纯函数；零 LLM、零外部调用、零文件 IO）
 * ================================================================================
 * 来源：H93/H94（日期台账，X089 两次修回）→ H96（probes 第二跳，X098 3/3）→ H97（全量整句 + IDF 稀有词 + 日期台账，
 *       H50 40 均值 28.75→32.0；H98 独立 40 题 +2.0、两次都赢、0 新增错）。
 * 用法（默认关；由上层显式调用或 env 开关）：
 *   const plan = planAnswerEvidence({ sessions, topSessions, question, probes, names })
 *   // plan.ledger: 日期台账文本（仅 date 题，否则 ''）
 *   // plan.blocks: 4 块第二跳证据 [{id,title,date,quote}]（可直接喂 buildDeepContext）
 *   // plan.probes: 实际用的改写词（host/ONNX 给；不传则纯词面）
 * 输入 sessions: [{ n, date, ms, speakers, turns:[{dia,speaker,text}] }]（按时间排序）
 * probes: 由 host 模型/改写器给的 8–12 个英文词/短语；不传或空时退化为纯问句词面。
 * 边界：只做选择/抽取，不改原文、不补编；证据不够时宁可少选，不为凑数塞泛句。
 */

const STOP = new Set('the a an and or but of to in on for with at by from that this these those is are was were be been being did do does has have had what when where which who whom whose why how many much long often times about into as it its his her their them they he she you your i we our my me not no yes any some all every each other another there here then than so if because can could would might will shall should may must'.split(' '))
const isCjkText = (s) => /[\u3400-\u9fff]/.test(String(s || ''))
const fmtLocalToday = () => { const d = new Date(); const z = (x) => String(x).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}` }

export function isDateQuestion(q) {
  const s = String(q || '').trim()
  // H110：在原有 when/what year|date|month|day/how long ago 之外，补「时长/排序」类（LME-S temporal 常见问法）。
  // H115：中文日期/时长/排序问法同样触发（真海是中文）。
  // H137（语用调研）：裸"上次/之前/之后/第一次/签约"不再单独触发（300 条真实聊天 6 次触发 6 次误报）；
  // 必须与"问时间/顺序/算差"共现；补"啥时候/多会儿/哪会儿/星期几/周几/多长时间/几天前/隔了多久"。
  return /^when\b|\bwhat (?:year|date|month|day)\b|\bhow long ago\b|\bhow many (?:days?|weeks?|months?|years?|hours?)\b|\bhow long (?:had|have|has|was|were)\b|\bhow long (?:did|does|do)\b.*\b(?:work|stay|take|last|live|study)\b|\bwhat is the order of\b|\bfrom earliest to latest\b|\bwhich .{0,40}\bfirst\b/i.test(s)
    || /什么时候|啥时候|何时|多会儿|哪会儿|哪天|哪一天|几号|哪年|哪个月|几时|星期几|周几|多久|多长时间|隔了多久|多少天|多少周|多少个月|多少年|几天前|几周前|几个月前|几年前|多久以前|多久之前|最早|最晚|顺序|先后|谁先|哪个先|从早到晚|从晚到早/.test(s)
    || /(?:第一次|上次|之前|之后|签约).{0,14}(?:是什么时候|是哪天|什么时候|啥时候|哪天|多久|哪年|哪个月|是几号)/.test(s)
    // T-P2-15（H470）：「X月X日发生了什么 / 那天他做了什么 / 最近一件事」也进日期题
    // （显式日期本身、或"那天/当天/最近一件/最近一次"这类事件日问法；纯"最近"仍不单触发，避免日常闲聊误报）
    || /\d{4}\s*[-/.年]\s*\d{1,2}\s*[-/.月]\s*\d{1,2}/.test(s)
    || /(?<!\d)(?:0?[1-9]|1[0-2])\s*月\s*(?:0?[1-9]|[12]\d|3[01])\s*[日号]/.test(s)
    || /(?<![\dA-Za-z])(?:0?[1-9]|1[0-2])[-/](?:0?[1-9]|[12]\d|3[01])(?!\d)/.test(s)
    || /(?:那天|当天|那一天|这一天|那晚|当晚)/.test(s)
    || /(?:最近一件|最新一件|上一件事|最近的事|最新的事|最近一次|最后一次)/.test(s)
    || /(?:那天|当天|今天|昨天|明天|最近|这周|下周|周末|本月|这个月).{0,8}(?:发生了什么|发生什么|做了什么|干了什么|有什么安排|安排|计划)/.test(s)
    || /(?:今天|昨天|前天|上周|上星期|上个月|去年|今年|明天|后天|下周|下个月|明年|这周|本周).{0,12}(?:发生了什么|发生什么|做了什么|干了什么|有什么安排|安排|计划|事情)/.test(s)
    || /(?:当时|那时候|那会儿).{0,8}(?:怎么想|怎么看|是什么|怎么样|如何|觉得|在想|说的|说了什么|是什么样)/.test(s)
    || /(?:那天|当天|上周|上个月|去年|当时).{0,6}(?:他|她|你|我).{0,6}(?:做了|干了|去了|说了|发生了什么)/.test(s)
}
export function isCountQuestion(q) {
  return /\bhow many\b|\bhow often\b|\bhow long\b|\bhow much\b|\btimes\b/i.test(String(q || ''))
}
export function qWords(q) {
  return [...new Set((String(q || '').toLowerCase().match(/[a-z][a-z'-]{2,}/g) || []).map((w) => w.replace(/['’]s$/, '')).filter((w) => !STOP.has(w)))]
}
export function qNames(q) {
  return [...new Set([...String(q || '').matchAll(/\b([A-Z][a-z]{2,})\b/g)].map((m) => m[1]).filter((x) => !['What', 'When', 'Where', 'Which', 'Who', 'How', 'Why', 'Did', 'Does', 'Are', 'Is', 'Was', 'Were', 'Have', 'Has', 'Can', 'Could', 'Would', 'Should', 'The', 'May', 'June', 'July', 'August', 'March', 'April', 'September', 'October', 'November', 'December', 'January', 'February'].includes(x)))]
}
export function splitSentences(text, max = 240) {
  const t = String(text || '').replace(/\s+/g, ' ').trim(); if (!t) return []
  // 中文句子常常在「。」后没有空格 → CJK 文本按句末标点直接切；英文仍按原规则（保持 H97 行为）。
  const parts = isCjkText(t) ? t.split(/(?<=[。！？；])/) : t.split(/(?<=[.!?。！？])\s+/)
  return parts.map((s) => s.trim()).filter((s) => s.length >= (isCjkText(t) ? 6 : 20))
    .filter((s) => !/^(Hey|Hi|Hello|Thanks|Thank you|Wow|Yeah|No worries|Sounds|Good|Great|Sure|Okay|Aww|Haha|Oh|Yep|Yes|Right|Cool)\b[^.!?]{0,24}[.!?]?$/i.test(s))
    .map((s) => (s.length > max ? s.slice(0, max) : s))
}

/** 本地确定性改写增强：why/put off/prefer 类问题补"竞争性活动"通用探针（H100 起；不调 LLM）。 */
export function expandProbes(question, base = []) {
  const out = [...(base || [])]
  const q = String(question || '').toLowerCase()
  if (/^why\b|\bput off\b|\bprocrastinat|\bprefer\b|\binstead\b|\bavoid\b/.test(q)) out.push('video games', 'watching TV', 'hobbies', 'relax', 'free time', 'favorite activity')
  return [...new Set(out.map((x) => String(x || '').trim()).filter(Boolean))]
}

/** probe 拆词：phrase 模式=原短语连续匹配（H97 行为）；token 模式=拆 token 逐个按 IDF 匹配（H100；解决 "childhood pet" 匹配不到 "childhood pup"）。 */
export function probeTerms(probes, matchMode = 'phrase') {
  if (matchMode !== 'token') return (probes || []).map((x) => String(x || '').trim()).filter(Boolean)
  const toks = new Set()
  for (const p of probes || []) for (const w of (String(p || '').toLowerCase().match(/[a-z][a-z'-]{2,}/g) || [])) if (!STOP.has(w)) toks.add(w)
  return [...toks]
}

/** 日期台账：只给 date 题；从 top10 的 turns 里挑日期/变更锚点句（确定性）。 */
export function buildDateLedger(turns, question, opts = {}) {
  const qw = new Set(qWords(question)); const names = qNames(question)
  const cjkQ = isCjkText(question)
  // H133（T1）：提问日/今天锚定（官方 LongMemEval 固定带 Current Date；Y048/Y050 的 "0 天前" 错在没给参照日）。
  const today = String(opts.today || '').trim() || fmtLocalToday()
  // T-P2-15（H470）：事件索引/计划-实际/as-of 的问句提示（默认无 → 输出与旧版逐字一致）
  const asOf = String(opts.asOf || '').trim()
  const planMode = String(opts.planMode || '').trim()
  const diffQ = !!opts.diffQ
  const eventMode = !!opts.eventMode
  const orderQ = /\border of\b|\bfrom earliest to latest\b|\bfrom latest to earliest\b|\bwhich .{0,40}\bfirst\b/i.test(String(question || '')) || /顺序|先后|谁先|哪个先|从早到晚|从晚到早|最早.*最晚/.test(String(question || ''))
  const durQ = /^how many (?:days?|weeks?|months?|years?|hours?)\b|\bhow long ago\b|\bhow long (?:had|have|has|was|were)\b/i.test(String(question || '').trim()) || /多久|多长时间|几天|几周|几个月|几年/.test(String(question || ''))
  const dateRe = /\b(signed|started|began|joined|drafted|professional|contract|first|since|years?|months?|weeks?|last week|last month|last year|next week|yesterday|today|\d{4}|\d{1,2}:\d{2}\s*(?:am|pm))\b/i
  const dateReCjk = /年|月|日|号|签约|开始|加入|第一次|上次|之前|之后|昨天|今天|上周|上个月|去年|今年|当时|那时候|已经|一直/
  // 中文问题：qWords/names 都是空 → 用 probes（host 给的改写词）给台账选句（H115）；英文保持原逻辑（H97 可复现）。
  const probes = cjkQ && Array.isArray(opts.probes) ? opts.probes.map((x) => String(x || '').trim()).filter(Boolean) : []
  const scored = (turns || []).filter((t) => (cjkQ ? dateReCjk : dateRe).test(t.text) || /\d{4}-\d{2}-\d{2}/.test(t.date || '')).map((t) => { const low = t.text.toLowerCase(); let sc = 0; for (const w of qw) if (low.includes(w)) sc += 1; if (names.includes(t.speaker)) sc += 2; for (const n of names) if (t.text.includes(n)) sc += 1; if (cjkQ) { if (/\d{4}/.test(t.date || '') || dateReCjk.test(t.text)) sc += 0.5; for (const p of probes) if (low.includes(p.toLowerCase())) sc += 2 } return { ...t, _sc: sc } }).filter((t) => t._sc > 0 || cjkQ).sort((a, b) => b._sc - a._sc)
  const seen = new Set(); let picked = []
  for (const t of scored) { const k = t.session + '|' + t.dia; if (seen.has(k)) continue; seen.add(k); picked.push(t); if (picked.length >= 5) break }
  if (orderQ && picked.length > 1) picked = [...picked].sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')) || b._sc - a._sc)
  if (!picked.length) return ''
  const baseGuide = cjkQ
    ? (orderQ ? '排序题：按事件实际日期从早到晚（上面已按日期升序）；相对日期（上周/上个月/去年/之前）按会话日期换算；同一事件不重复计。'
      : durQ ? '时长题：找出起止两端的明确日期再算差（天数/周数/月数）；"不到/最近/大约"只作辅证；跨会话同一事件只算一次。'
        : '日期题：优先明确事件/签约/开始/结束日期；"不到一年/最近/去年"只作辅证，不反推覆盖明确日期；按会话日期换算。')
    : (orderQ
      ? '排序题：按事件实际日期从早到晚（上面已按日期升序）；相对日期（last week/last month/last year/ago）用会话日期换算成绝对日期；同一事件不重复计。'
      : durQ
        ? '时长/距今题：找出起止两端的明确日期再算差（天数/周数/月数）；"ago/距今"以「今天（提问日期）」为参照；"不到/最近/大约"只作辅证；跨会话的同一事件只算一次。'
        : '日期题：优先明确事件/签约/开始/结束日期；"不到一年/最近/去年"只作辅证，不反推覆盖明确日期；按会话日期换算。')
  const guide = [baseGuide,
    asOf ? `as-of（截至 ${asOf}）：只采当时有效的记录；之后改口/新值不拿来当当时（事件日与记于分开看）。` : '',
    planMode === 'plan' ? '计划/实际分开：只采计划/安排（计划日），实际发生另列；别把计划说成已发生。'
      : planMode === 'both' ? '计划/实际分开：计划与已发生都采，行里标清[计划]。'
        : (eventMode && !orderQ && !durQ ? '计划/实际分开：默认只采已发生；计划/安排另列。' : ''),
    diffQ && durQ ? '算差题：两端按事件日；"多久/几天"以「今天（提问日期）」为参照之一；跨会话同一事件只算一次。' : ''].filter(Boolean).join(' ')
  const selfCheck = cjkQ ? '槽位自检：明确事件日期是否已采用？近似时长是否只作辅证？排序是否按事件日而非句子顺序？' : '槽位自检：明确事件日期是否已采用？近似时长是否只作辅证？排序是否按事件日而非句子顺序？'
  // H174：三时钟同显——日期用事件日时，行尾标「（记于 记录日）」；相同则不标。
  const hasDual = picked.some((t) => t.recorded && t.recorded !== t.date)
  const rowLine = (t) => `- [s${t.session}|${t.date}|${t.speaker}] ${t.text.slice(0, 220)}` + (t.recorded && t.recorded !== t.date ? `（记于 ${t.recorded}）` : '')
  return ['【事实台账｜日期槽位】', `今天（提问日期）：${today}`, ...(hasDual ? ['说明：方括号里是事件日；行尾「记于」是记录日，两者不同时以事件日为准、记录日备查。'] : []), guide, ...picked.map(rowLine), selfCheck].join('\n')
}

/**
 * 缺口第二跳：全量会话整句 + IDF 稀有词加权（probes 可选）+ owner/说话人偏置；4 块×每会话 1 块，尽量 ≥2 块非 top10。
 * 返回 { picked, blocks, probesUsed }；picked 按分数从高到低。
 */
export function rankSecondHop({ sessions, topSessions, question, probes, names, maxBlocks = 4, minNonTop = 2, biasAll = false, matchMode = 'phrase', autoProbes = false, rareFallback = 0 }) {
  const topSet = new Set((topSessions || []).map(Number)); const allNames = names || [...new Set((sessions || []).flatMap((s) => s.speakers || []))]
  const baseProbes = (Array.isArray(probes) ? probes : []).map((x) => String(x || '').trim()).filter(Boolean).slice(0, 12)
  const rawProbes = autoProbes ? expandProbes(question, baseProbes) : baseProbes
  const pr = probeTerms(rawProbes, matchMode)
  const qw = qWords(question); const qn = qNames(question); const owner = (String(question || '').match(/\b([A-Z][a-z]+)'s\b/) || [])[1] || ''
  const cand = []
  for (const s of sessions || []) {
    const meta = String(s.meta || '')
    for (const [ti, t] of (s.turns || []).entries()) {
      for (const [ci, sent] of splitSentences(t.text, 240).entries()) {
        cand.push({ id: s.n * 10000 + ti * 100 + ci + 1, session: s.n, date: s.date || '', dia: t.dia || 'D' + ti, speaker: t.speaker || '', text: sent, matchText: t.noMeta ? sent : (meta ? meta + ' ' + sent : (t.matchText || sent)), top: topSet.has(s.n) })
      }
    }
  }
  const lowTexts = cand.map((c) => String(c.matchText || c.text).toLowerCase())
  // 词条 = probes 短语；可选 rareFallback=N：probe 拆出的稀有 token（df≤N）也当低权重词条（H114：修「childhood pet」匹配不到「childhood pup」，
  // 又不把 james/july 这类常见词全放进来——token 模式伤 H98 的教训）。rareFallback=0 时与旧行为逐字一致。
  const termList = pr.map((t) => ({ t, kind: 'probe' }))
  if (rareFallback > 0 && matchMode !== 'token') {
    const toks = new Set()
    for (const p of rawProbes) for (const w of (String(p || '').toLowerCase().match(/[a-z][a-z'-]{2,}/g) || [])) if (!STOP.has(w) && w.length >= 3) toks.add(w)
    for (const w of toks) { if (pr.includes(w)) continue; let df = 0; for (const s of lowTexts) if (s.includes(w)) df++; if (df > 0 && df <= rareFallback) termList.push({ t: w, kind: 'rare' }) }
  }
  const probeDf = termList.map((x) => { const low = x.t.toLowerCase(); let df = 0; for (const s of lowTexts) if (s.includes(low)) df++; return df })
  const probeW = probeDf.map((df, i) => { if (!df) return 0; const base = Math.log(1 + cand.length / (1 + df)); return base * (termList[i].t.length >= 6 ? 1.2 : 1) * (termList[i].kind === 'rare' ? 1.0 : 1) })
  const maxW = Math.max(...probeW, 0.0001)
  const qDf = qw.map((w) => lowTexts.filter((s) => s.includes(w)).length)
  for (let ci = 0; ci < cand.length; ci++) {
    const c = cand[ci]; const low = lowTexts[ci]; let sc = 0; const hitProbes = []
    termList.forEach((x, i) => { if (probeW[i] > 0 && low.includes(x.t.toLowerCase())) { sc += 3 * (probeW[i] / maxW); if (x.kind === 'rare') sc += 1.5; hitProbes.push(x.t) } })
    qw.forEach((w, i) => { if (low.includes(w)) sc += 0.8 * Math.log(1 + cand.length / (1 + qDf[i])) / Math.log(1 + cand.length) })
    if (owner && (c.speaker === owner || low.includes(owner.toLowerCase() + "'s"))) sc += 2
    if (qn.includes(c.speaker)) sc += 1.5
    if (c.speaker && qn.includes(c.speaker)) sc += 0.5
    // 2026-12-29 修：非 top10 偏置只在**有真实命中**（probe/问句词/人名）时给；否则无命中的泛句会靠 0.9 偏置挤进 4 块
    // （H97 审计里 Y068 的「Nate: Glad to hear my support makes a difference」就是这种泛句）。biasAll=true 保留 H97 原行为，供逐题复现。
    if (biasAll || sc > 0) sc += c.top ? 0.3 : 0.9
    c.score = sc; c.probeHits = hitProbes
  }
  const scored = [...cand].filter((c) => c.score > 0).sort((a, b) => b.score - a.score || a.session - b.session)
  const picked = []; const usedSess = new Map(); let nonTop = 0
  for (const c of scored) { if (picked.length >= maxBlocks) break; if ((usedSess.get(c.session) || 0) >= 1) continue; if (picked.length >= 2 && nonTop < minNonTop && c.top) continue; picked.push(c); usedSess.set(c.session, 1); if (!c.top) nonTop++ }
  for (const c of scored) { if (picked.length >= maxBlocks) break; if (picked.includes(c)) continue; if ((usedSess.get(c.session) || 0) >= 1) continue; picked.push(c); usedSess.set(c.session, 1); if (!c.top) nonTop++ }
  return { picked, blocks: picked.map((c) => ({ id: c.id, title: `s${c.session} / ${c.speaker}${c.top ? ' / top10' : ''}`, date: c.date, quote: c.text, score: c.score })), probesUsed: rawProbes, termsUsed: pr }
}

/** 组合入口：返回 { ledger, blocks, secondHop }；turns 为空时用 sessions 自身顶替。 */
export function planAnswerEvidence({ sessions, topSessions, question, probes, names, turns, maxBlocks = 4, biasAll = false, matchMode = 'phrase', autoProbes = false, rareFallback = 0, today = '', asOf = '', planMode = '', diffQ = false, eventMode = false }) {
  const secondHop = rankSecondHop({ sessions, topSessions, question, probes, names, maxBlocks, biasAll, matchMode, autoProbes, rareFallback })
  // H137（fresh80 Y033 缺口）：年龄/年差题的「当前年龄」经常不在 top10（如 "As a 32-year-old ..."）。
  // 只对年龄类问题做类型化全海槽位扫描（零 LLM、≤3 句、只补缺不灌上下文）；非年龄题零改动。
  const gapBlocks = ageGapBlocks?.(sessions, topSessions, question) || []
  let ledger = ''
  if (isDateQuestion(question)) {
    const ts = turns || (sessions || []).filter((s) => new Set((topSessions || []).map(Number)).has(s.n)).flatMap((s) => (s.turns || []).map((t) => ({ session: s.n, date: s.date || '', recorded: s.recorded || '', dia: t.dia || '', speaker: t.speaker || '', text: t.text || '' })))
    ledger = buildDateLedger(ts, question, { probes, today, asOf, planMode, diffQ, eventMode })
  }
  const blocks = [...secondHop.blocks, ...gapBlocks].slice(0, 6)
  return { ledger, blocks, secondHop, probesUsed: secondHop.probesUsed, gapCandidates: gapBlocks.map((b) => ({ session: b.session, date: b.date, text: String(b.quote || '').slice(0, 120) })) }
}

function ageGapBlocks(sessions, topSessions, question) {
  const q = String(question || '')
  if (!/\b(?:years? older|years? younger|how old|current age|my age)\b|多大|几岁|年长|年轻几岁|年龄/i.test(q)) return []
  const topSet = new Set((topSessions || []).map(Number))
  const out = []
  for (const s of sessions || []) {
    if (topSet.has(s.n)) continue
    for (const t of s.turns || []) {
      for (const sent of splitSentences(t.text, 240)) {
        if (!/\b(?:\d{2}[- ]years?[- ]old|aged?\s+\d{2}|at the age of\s+\d{2}|age of\s+\d{2})\b/i.test(sent)) continue
        out.push({ session: s.n, date: s.date || '', speaker: t.speaker || '', text: sent })
      }
    }
  }
  // 优先含 "N-year-old / aged N / age of N" 的当前年龄句；同会话去重，最多 3 句
  const seenSess = new Set(); const picked = []
  for (const c of out) { if (seenSess.has(c.session)) continue; seenSess.add(c.session); picked.push(c); if (picked.length >= 3) break }
  return picked.map((c, i) => ({ id: 900000 + i, title: `全海候选·年龄槽 / s${c.session}（非 top10；供对照，不是结论）`, date: c.date, quote: c.text, score: 1, session: c.session, speaker: c.speaker, top: false }))
}
