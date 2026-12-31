/**
 * H153（C15c）· 本地零 LLM 自动 probes v2（影子优先；E0 第一版噪声 2.75 块/题 → v2 降噪+放宽触发）
 * 规则（比 v1 更紧的锚点 + 更宽的触发）：
 *  - 锚点：引号短语、英文/数字 token、问句里出现的卡实体（strong）；OOV 片段只收 3–6 字、命中卡实体/标题词、且 df≤max(4,1%N)（weak）。
 *  - 去重：长锚吃掉它包含的短锚；去掉疑问词/泛词/「XX的」尾巴；强锚最多 4 个，弱锚最多 2 个。
 *  - 触发：事实问句（疑问信号或问号，且非寒暄/定时）+ 缺口（强锚不在任何 top10 卡里，或完全没有强锚）+ 非 top 卡有锚点/PRF 命中。
 *  - 候选：缺失锚点（strong 优先，≤4）+ top10 PRF（≤2，与锚点有交集、df 2..max(4,1%N)）；probes 总数 ≤6。
 *  - C2_AUTO_PROBES=off|shadow|on；on 时答案层最多再取 2 块（C15c）。
 */
const STOP_EN = new Set(['the', 'a', 'an', 'is', 'are', 'was', 'were', 'be', 'been', 'of', 'to', 'in', 'on', 'at', 'it', 'this', 'that', 'with', 'from', 'for', 'and', 'or', 'but', 'as', 'by', 'do', 'does', 'did', 'what', 'when', 'where', 'who', 'which', 'how', 'why', 'i', 'you', 'he', 'she', 'we', 'they', 'my', 'your', 'his', 'her', 'our', 'their', 'me', 'him', 'us', 'them', 'mod'])
const STOP_ZH = new Set(['什么', '怎么', '为什么', '哪', '谁', '几', '多少', '是不是', '能不能', '有没有', '多久', '哪天', '何时', '记得', '上次', '名字', '叫什么', '现在', '一下', '那个', '这个', '我们', '咱们', '他', '她', '我', '你', '的', '了', '吗', '呢', '啊', '吧', '是', '在', '有', '和', '就', '都', '也', '还', '把', '被', '给', '对', '上', '下', '里', '中', '时候', '事情', '东西', '是什么', '是多少', '什么时候', '第一件事', '一件事', '了之后', '之后的', '的记忆', '该怎么', '是什么时候', '为什么', '会怎样', '什么样', '怎么回事', '哪件事', '哪次'])
const FACT_Q_RE = /什么|怎么|为什么|哪|谁|几|多少|是不是|能不能|有没有|多久|哪天|何时|记得|上次|名字|叫什么|什么时候|几点|几天|几年|多大|多长|哪个|哪里|哪年|哪个月|几岁|几号|礼拜|星期|周几|叫啥|啥时候|啥|咋|呢|吗|谁|哪一|多少|几个/
const QUOTE_RE = /[「“"《【]([^」”"》】]{2,24})[」”"》】]/g
const EN_RE = /[A-Za-z][A-Za-z0-9_.\-+]{1,15}/g
const NUM_RE = /\d{2,4}(?:[-年.\/]\d{1,2})?/g
const norm = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim()
const titleTokens = (c) => (String((c && c.title) || '').match(/[\u4e00-\u9fa5]{2,6}|[A-Za-z][A-Za-z0-9_.\-+]{2,14}/g) || []).map(norm)

export const isFactQuestion = (q) => { const t = norm(q); return t.length >= 4 && (FACT_Q_RE.test(t) || /[？?]/.test(t)) }
export function isAutoSkip(q) {
  const t = norm(q)
  if (/^\[SCHEDULE REMINDER/i.test(t)) return true
  if (t.length < 4) return true
  if (/^(嗯|哦|好|行|哈哈|收到|谢谢|在吗|早|晚安|继续|然后呢|真的吗|卧槽|牛逼|可以|ok|OK)[。！!.？?~～]*$/.test(t)) return true
  return false
}
const topSetOf = (topCards) => new Set((topCards || []).map((c) => Number(c && c.id)).filter((n) => Number.isFinite(n)))
const cardText = (c) => [c && c.title, c && c.titleFull, c && c.text, ...(Array.isArray(c && c.entities) ? c.entities : [])].map(norm).join(' ')
const dfOf = (cards, t) => (cards || []).reduce((n, c) => n + (cardText(c).includes(t) ? 1 : 0), 0)

function cleanAnchors(list, cards = []) {
  // 去重 + 长锚吃短锚 + 去「的」尾巴 + 强锚≤4、弱锚≤2
  const dfMax = Math.max(4, Math.ceil((cards || []).length * 0.01))
  const seen = new Set(); const out = []
  for (const a of list) {
    let t = norm(a.text).replace(/的$/, '')
    if (t.length < 2 || STOP_ZH.has(t) || STOP_EN.has(t.toLowerCase())) continue
    if (seen.has(t)) continue
    seen.add(t)
    // 高 df 泛词（重启/ai/24/强度/90/路演/大肥鱼/苏苏侠 这类）一律不作强锚——否则几乎每题都"缺"、噪声爆炸；
    // 引号短语例外（用户明确引用，权重最高）。
    let w = a.weight, kind = a.kind
    if (kind !== 'quote' && dfOf(cards, t) > dfMax) { w = 0.5; kind = kind + '-common' }
    out.push({ ...a, text: t, weight: w, kind })
  }
  const kept = out.filter((a) => !out.some((b) => b !== a && b.text.length > a.text.length && b.text.includes(a.text)))
  const strong = kept.filter((a) => a.weight >= 1.1).slice(0, 3)
  const weak = kept.filter((a) => a.weight < 1.1).slice(0, 1)
  return [...strong, ...weak]
}

/** 锚点：引号/英文/数字/卡实体（strong）+ OOV 3–6 字片段（weak，须命中实体或标题词、df 受控）。 */
export function extractAnchors({ query, cards = [], topCards = [] } = {}) {
  const q = norm(query); const raw = []
  const add = (text, kind, weight) => raw.push({ text, kind, weight })
  for (const m of q.matchAll(QUOTE_RE)) add(m[1], 'quote', 1.4)
  for (const m of q.matchAll(EN_RE)) add(m[0], 'en-token', 1.3)
  for (const m of q.matchAll(NUM_RE)) add(m[0], 'num', 1.1)
  const entSet = new Set(); for (const c of [...(topCards || []), ...(cards || [])]) for (const e of (Array.isArray(c && c.entities) ? c.entities : [])) { const t = norm(e); if (t.length >= 2 && t.length <= 16) entSet.add(t) }
  for (const e of entSet) if (q.includes(e)) add(e, 'entity', 1.3)
  // OOV 回退：3–6 字片段，命中实体/标题词，且 df 受控（避免大肥鱼/苏苏侠这类泛锚被当 OOV）
  const titleWordSet = new Set(); for (const c of (topCards || [])) for (const w of titleTokens(c)) if (w.length >= 3) titleWordSet.add(w)
  const dfMax = Math.max(4, Math.ceil((cards || []).length * 0.01))
  const zhRuns = q.match(/[\u4e00-\u9fa5]{3,}/g) || []
  for (const run of zhRuns) {
    for (let len = 5; len >= 3; len--) {
      for (let i = 0; i + len <= run.length; i++) {
        const frag = run.slice(i, i + len)
        if (STOP_ZH.has(frag)) continue
        if (!(entSet.has(frag) || (frag.length >= 4 && titleWordSet.has(frag)))) continue
        if (dfOf(cards, frag) > dfMax) continue
        add(frag, 'oov', 0.9)
      }
    }
  }
  return cleanAnchors(raw, cards)
}

/** 缺口：强锚不在任何 top10；或完全没有强锚（只有弱/无锚）时看非 top 是否有命中。 */
export function gapInfo({ query, cards = [], topCards = [] } = {}) {
  const anchors = extractAnchors({ query, cards, topCards })
  const topIds = topSetOf(topCards)
  const topBlob = (topCards || []).map(cardText).join(' ')
  const strong = anchors.filter((a) => a.weight >= 1.1)
  const inTop = anchors.filter((a) => topBlob.includes(a.text))
  const base = strong.length ? strong : anchors.filter((a) => a.weight >= 0.5)
  const outside = base.filter((a) => !topBlob.includes(a.text))
  const nonTopCards = (cards || []).filter((c) => !topIds.has(Number(c && c.id)))
  const hitCards = nonTopCards.filter((c) => { const t = cardText(c); return outside.some((a) => t.includes(a.text)) })
  return {
    factQ: isFactQuestion(query), skip: isAutoSkip(query),
    anchors, anchorInTop: inTop.map((a) => a.text), anchorsMissingTop: outside.map((a) => a.text),
    nonTopHit: hitCards.length, nonTopHitIds: hitCards.slice(0, 8).map((c) => Number(c.id)),
    gap: outside.length > 0 && hitCards.length > 0,
  }
}

/** 生成本地 probes：缺失锚点（strong 优先，≤4）+ top10 PRF（≤2）；触发才生成。 */
export function generateAutoProbes({ query, cards = [], topCards = [], max = 6 } = {}) {
  const gi = gapInfo({ query, cards, topCards })
  if (gi.skip || !gi.factQ || !gi.gap) return { probes: [], trigger: false, ...gi }
  const q = norm(query); const out = []
  const topBlob = (topCards || []).map(cardText).join(' ')
  for (const a of gi.anchors) {
    if (gi.anchorInTop.includes(a.text)) continue
    if (a.weight < 1.1) continue
    if (out.length >= 4) break
    out.push({ ...a })
  }
  // PRF：从与锚点有交集的 top10 卡取标题词/实体；不在问句；df 2..max(4,1%N)
  const dfMax = Math.max(4, Math.ceil((cards || []).length * 0.01)); let prfN = 0
  // H155：A/B 后 PRF 默认关（E0 无 PRF：gold 13/38、触发子集噪声 0.43 块/题；有 PRF：11/38、0.79）。
  // 想复测 PRF 可设 C2_AUTO_PROBES_PRF=1。
  const _prfOff = String(process.env.C2_AUTO_PROBES_PRF || '0') !== '1'
  for (const c of (_prfOff ? [] : (topCards || []))) {
    if (prfN >= 2) break
    const words = [...(Array.isArray(c && c.entities) ? c.entities : []), ...titleTokens(c)]
    for (const w of words) {
      const t = norm(w); if (!t || t.length < 2 || t.length > 10 || q.includes(t) || STOP_ZH.has(t) || STOP_EN.has(t.toLowerCase())) continue
      if (out.some((x) => x.text === t)) continue
      if (!gi.anchors.some((a) => topBlob.includes(a.text) && cardText(c).includes(a.text))) continue
      const df = dfOf(cards, t); if (df < 2 || df > dfMax) continue
      out.push({ text: t, kind: 'prf', weight: 0.6 }); prfN++
      if (out.length >= max) break
    }
  }
  out.sort((a, b) => b.weight - a.weight)
  return { probes: out.slice(0, max), trigger: out.length > 0, ...gi }
}
