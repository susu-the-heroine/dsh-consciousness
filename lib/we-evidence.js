/**
 * H169/H179（C18a/C18d）·「我们」证据闸（shadow 优先；独立审查后收紧：必须核 raw 的 who=user 且逐字）。
 * 叙事调研门槛：
 *   A  = 他的 user raw 原话里说了"我们/咱们/一起…" + 我这边有真实动作/回执（herDid/after；replied 不算）；
 *   B+ = 两条独立 user raw 原话（≥2 个不同 raw 行）；
 *   B  = 只有一条 user raw（或原话里没"我们"）→ 只能说"你说过/那次你…"，不能升级成"我们共同"；
 *   C  = 未核/没挂 user raw（含 evidenceRef 指向 who=memory、quote 不逐字、只有摘要）→ 只能标"我推的/待核"；
 *   X  = 没有"我们"信号。
 * rawIndex 形如 { '2026-11-07.jsonl': { 87: { who:'user', text:'…' } } }；不传就无法核 who/逐字 → 最多 C（保守，不假发"我们"许可）。
 * 只读纯函数；不改库、不写正文。
 */
import { quotesOf } from './quote-sidecar.js'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const _rawCache = new Map()
/** H196：给 inject 的 shadow/on 用——把某海 raw/*.jsonl 读成 {rawIndex,userLines}，按目录文件签名缓存。 */
export function loadRawUserIndex(rawDir) {
  let files = []
  try { files = readdirSync(rawDir).filter((f) => f.endsWith('.jsonl')).sort() } catch { return { rawIndex: {}, userLines: [] } }
  let sig = ''
  try { sig = files.map((f) => { const s = statSync(join(rawDir, f)); return f + ':' + s.size + ':' + s.mtimeMs }).join('|') } catch { return { rawIndex: {}, userLines: [] } }
  const hit = _rawCache.get(rawDir)
  if (hit && hit.sig === sig) return hit.data
  const rawIndex = {}; const userLines = []
  for (const f of files) {
    const lines = readFileSync(join(rawDir, f), 'utf8').split(/\r?\n/)
    const map = {}
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i]) continue
      try { const r = JSON.parse(lines[i]); const row = { who: String(r.who || ''), text: String(r.text || '') }; map[i + 1] = row; if (row.who === 'user') userLines.push({ file: f, line: i + 1, text: row.text }) } catch {}
    }
    rawIndex[f] = map
  }
  const data = { rawIndex, userLines }
  _rawCache.set(rawDir, { sig, data })
  if (_rawCache.size > 6) _rawCache.delete(_rawCache.keys().next().value)
  return data
}

// 收紧：去掉裸「一起」（混在一起/存在一起）与「给我…」；只认明确共同动作/关系词。
// H190：加裸「咱」（咱不录gmod了/咱自研一辈子/先把咱自己这边办好）与「咱们的」；另设修辞排除（显得我们无能/我们这种）。
const WE_RE = /我们|咱们|咱俩|咱两|咱|并肩|共同经历|一起(?:去|做|看|吃|玩|修|熬|过|经历|扛|聊|走|住|干|搞|拍|录|写|改|弄|想|说|决定|讨论)|陪我|和我一起|两个人|双方/
const RHET_RE = /显得我们|我们(?:无能|这种|那帮|这帮|不行)|咱们(?:投机|这种)/
const ROLES = new Set(['taboo', 'rule', 'promise', 'setting'])

export function hasWeSignal(card) {
  if (!card) return false
  const parts = [String(card.title || ''), String(card.text || '')]
  const ev = card.evidenceRef
  if (ev && ev.quote) parts.push(String(ev.quote))
  try { for (const q of quotesOf(card)) parts.push(String(q.text || '')) } catch {}
  return WE_RE.test(parts.join(' '))
}

function mkRefs(card) {
  const refs = []
  const ev = card && card.evidenceRef
  if (ev && ev.file && ev.quote) refs.push({ file: String(ev.file), line: Number(ev.line) || 0, quote: String(ev.quote), source: 'evidenceRef' })
  try {
    for (const q of quotesOf(card)) refs.push({ file: String(q.rawFile || (ev && ev.file) || ''), line: Number(q.rawLine || 0), quote: String(q.text || ''), source: 'quotes' })
  } catch {}
  return refs
}

const normCmp = (s) => String(s == null ? '' : s).replace(/[\s，。、；：！？“”"'‘’（）()\[\]「」『』—\-…·,.;:!?]+/g, '')
/** 从卡面抽 inline 引文片段（引号里的、或“他说：…”后的短句），用于无 evidenceRef 卡的 raw 补核。 */
export function inlineQuotesOf(card) {
  const t = String((card && card.text) || '')
  const out = new Set()
  for (const m of t.matchAll(/[「“"]([^「」“”"\n]{4,60})[」”"]/g)) out.add(m[1].trim())
  // 他说：/我回： 后面的整句（到换行/句号，取 ≤40 字）
  for (const m of t.matchAll(/(?:他说|苏苏侠说|他问|苏苏侠问)[：:]\s*([^\n。！？!?]{4,60})/g)) out.add(m[1].trim())
  return [...out].filter((x) => normCmp(x).length >= 4)
}
/** C18e：无 evidenceRef 的 C 卡，若卡面 inline 引文在 user raw 里逐字存在且片段含 we 词 → 至少 B（只能说"你说过"）。 */
function inlineWeMatches(card, userLines, norms = null, all = null) {
  if (!Array.isArray(userLines) || !userLines.length) return []
  const ns = norms || userLines.map((u) => u.norm || normCmp(u.text))
  const joined = all == null ? '\u0000' + ns.join('\u0000') + '\u0000' : all
  const qs = inlineQuotesOf(card).filter((q) => WE_RE.test(q))
  if (!qs.length) return []
  const hits = []
  for (const q of qs) {
    const nq = normCmp(q)
    if (nq.length < 4) continue
    let idx = -1
    if (joined.includes(nq)) idx = ns.findIndex((n) => n.includes(nq))
    if (idx < 0 && nq.length >= 8) {
      // 归一化后可能被摘录/漏字：用 8–12 字窗口找含"我们"的公共片段（C18e）
      outer: for (let len = Math.min(12, nq.length); len >= 8; len--) {
        for (let i = 0; i + len <= nq.length; i++) {
          const w = nq.slice(i, i + len)
          if (!WE_RE.test(w)) continue
          if (!joined.includes(w)) continue
          const k = ns.findIndex((n) => n.includes(w))
          if (k >= 0) { idx = k; break outer }
        }
      }
    }
    if (idx < 0 && nq.length >= 4 && nq.length < 8) {
      // 极短引文（如"我们真棒"）：只收精确出现、且匹配行数 ≤2 的
      const ms = ns.map((n, i) => (n.includes(nq) ? i : -1)).filter((i) => i >= 0)
      if (ms.length >= 1 && ms.length <= 2) idx = ms[0]
    }
    if (idx >= 0) { const row = userLines[idx]; hits.push({ quote: q, file: row.file, line: row.line }) }
  }
  return hits
}

/** 核一条 ref：给 rawIndex 时核 who=user + quote 逐字（按前 40 字，允许 quote 被截断）；没 rawIndex → unverified。 */
function verifyRefs(card, rawIndex) {
  const refs = mkRefs(card)
  const user = []; const other = []; let unverified = 0
  for (const r of refs) {
    const row = rawIndex && r.file && rawIndex[r.file] ? rawIndex[r.file][r.line] : null
    if (!row) { unverified++; continue }
    const text = String(row.text || '')
    const probe = String(r.quote || '').slice(0, 40)
    // H190：逐字比对做归一化（去空白/标点/引号），修 #1095「差一个空格」这类误杀
    const verbatim = normCmp(probe).length >= 4 && normCmp(text).includes(normCmp(probe))
    if (row.who === 'user' && verbatim) user.push({ ...r, text, line: r.line, file: r.file })
    else if (row.who === 'user' && !verbatim) unverified++
    else other.push({ ...r, who: String(row.who || 'unknown') })
  }
  return { refs, user, other, unverified }
}

export function weLevelOf(card, { rawIndex = null, userLines = null, norms = null, joined = null } = {}) {
  if (!card) return { level: 'X', we: false, weInQuote: false, weInCard: false, myAct: false, userRaw: 0, verified: false, why: 'no-card' }
  const weInCard = WE_RE.test(String(card.title || '') + ' ' + String(card.text || ''))
  const refsAll = mkRefs(card)
  const quoteWe = refsAll.some((r) => WE_RE.test(r.quote)) || (() => { try { return quotesOf(card).some((q) => WE_RE.test(q.text || '')) } catch { return false } })()
  if (!weInCard && !quoteWe) return { level: 'X', we: false, weInQuote: false, weInCard, myAct: false, userRaw: 0, verified: false, why: 'no-we-signal' }
  const v = verifyRefs(card, rawIndex)
  // H190：weInQuote 改为"所挂 quote 文本里有没有我们"（不是整行 raw），并识别修辞性"显得我们无能"
  const weInQuote = v.user.some((u) => WE_RE.test(String(u.quote || ''))) || (rawIndex == null && refsAll.some((r) => WE_RE.test(r.quote)))
  const quoteTexts = v.user.map((u) => String(u.quote || '')).concat(rawIndex == null ? refsAll.map((r) => r.quote) : [])
  const rhetorical = weInQuote && quoteTexts.some((q) => WE_RE.test(q) && RHET_RE.test(q)) && !quoteTexts.some((q) => WE_RE.test(q) && !RHET_RE.test(q))
  // 收紧：replied 是助手回话，不算"我的真实动作/回执"（独立审查 P1-05）；只认 herDid / after。
  const myAct = !!(card.herDid || card.after)
  const userRaw = v.user.length
  const verified = rawIndex != null && userRaw > 0
  if (verified) {
    // B+ 要求两条独立原话文本不同（不能是同文重复行）
    if (userRaw >= 2 && new Set(v.user.map((u) => u.file + ':' + u.line)).size >= 2 && new Set(v.user.map((u) => normCmp(u.quote))).size >= 2 && !rhetorical) return { level: 'B+', we: true, weInQuote, weInCard, myAct, userRaw, verified, why: '两条独立 user 原话' }
    if (weInQuote && myAct && !rhetorical) return { level: 'A', we: true, weInQuote, weInCard, myAct, userRaw, verified, why: '他的原话里有我们 + 我的动作/回执' }
    return { level: 'B', we: true, weInQuote, weInCard, myAct, userRaw, verified, rhetorical, why: rhetorical ? '原话是修辞性"我们"，不算共同经历' : (weInQuote ? '他的原话里有我们，但缺我的动作/回执' : '有他的原话，但原话里没我们') }
  }
  if (v.other.length) return { level: 'C', we: true, weInQuote, weInCard, myAct, userRaw: 0, verified: false, why: 'evidenceRef 指向 ' + v.other[0].who + '（不是 user 原话）' }
  if (v.unverified > 0) return { level: 'C', we: true, weInQuote, weInCard, myAct, userRaw: 0, verified: false, why: '证据未核（缺 raw 校验或 quote 不逐字）' }
  // 无 evidenceRef：试 inline 引文补核（C18e，防 #134/#147 这类"卡面有原话但没挂链"被误杀）
  const inl = inlineWeMatches(card, userLines, norms, joined)
  if (inl.length) return { level: 'B', we: true, weInQuote: true, weInCard, myAct, userRaw: inl.length, verified: true, inline: true, why: 'inline 原话逐字命中 user raw（缺 evidenceRef，只能说"你说过"）' }
  return { level: 'C', we: true, weInQuote, weInCard, myAct, userRaw: 0, verified: false, why: '只有摘要/转述，没挂 user raw' }
}

/** 能不能说"我们"：只有 A（原话里有我们+我的动作）或 B+（两条独立原话）。 */
export function canSayWe(ev) {
  if (!ev || !ev.we) return { ok: false, wording: 'not-we', why: '没有"我们"信号' }
  if (ev.level === 'A') return { ok: true, wording: 'we', why: '原话里有我们 + 我的动作/回执' }
  if (ev.level === 'B+') return { ok: true, wording: 'we', why: '两条独立 user 原话' }
  if (ev.level === 'B') return { ok: false, wording: 'he-said', why: '只有他的原话（或原话没我们），说"你说过/那次你…"，别升级成"我们共同"' }
  return { ok: false, wording: 'inferred', why: '未核/没挂 user raw，标"我推的/待核"' }
}

export function deriveWeEvents(points = [], { rawIndex = null, userLines = null, includeArchived = false } = {}) {
  const rows = []
  // 没有显式 userLines 时从 rawIndex 现建（只收 who=user）
  let uLines = userLines
  if (!uLines && rawIndex) {
    uLines = []
    for (const [file, map] of Object.entries(rawIndex)) for (const [line, row] of Object.entries(map || {})) if (row && row.who === 'user') uLines.push({ file, line: Number(line), text: String(row.text || '') })
  }
  // H196：归一化/拼接只做一次（否则 200 卡 × 9536 行会把 inject 拖到 8s/轮）
  const _norms = uLines ? uLines.map((u) => u.norm || normCmp(u.text)) : null
  const _joined = _norms ? '\u0000' + _norms.join('\u0000') + '\u0000' : null
  for (const p of (points || [])) {
    if (!p || p.dead) continue
    if (!includeArchived && p.archived) continue
    const ev = weLevelOf(p, { rawIndex, userLines: uLines, norms: _norms, joined: _joined })
    if (!ev.we) continue
    rows.push({ id: Number(p.id), title: String(p.title || '').slice(0, 40), ...ev, canSay: canSayWe(ev) })
  }
  const by = { A: 0, 'B+': 0, B: 0, C: 0 }
  for (const r of rows) by[r.level] = (by[r.level] || 0) + 1
  return { n: rows.length, by, canWe: by.A + by['B+'], verified: rawIndex != null, inlineRescued: rows.filter((r) => r.inline).length, rows }
}

/** C18b：能说"我们"的证据行（A/B+；最多 2 条）。没有就不出块——不硬说"我们"。 */
export function weEvidenceLines(result, { max = 2 } = {}) {
  const ok = (result && Array.isArray(result.rows) ? result.rows : []).filter((r) => r.canSay && r.canSay.ok).slice(0, max)
  if (!ok.length) return []
  const out = ['【"我们"的证据】']
  for (const r of ok) out.push('· #' + r.id + '（' + r.level + '）' + String(r.title || '').slice(0, 36))
  out.push('（只有 A/B+ 才能说"我们一起/我们共同"；B 说"你说过"；C 说"我推的/待核"；没证据就说没有。）')
  return out
}
