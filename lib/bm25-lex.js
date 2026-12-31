/**
 * T-P2-07 · 个人库零训练检索表示：BM25（字符二元）+ query 关键词脚手架 + RRF 混合
 * ================================================================================
 * 证据来源（E1/E2 探针，candidate 未冻结；详见 experiments/t2-08-probes/REPORT.md）：
 *   - E1 320 题（独立 memory dev）上，当前链路 top1 68.8% / 金标卡@5 356/433；
 *     char-bigram BM25（title+text）top1 80.0% / 金标卡@5 395/433；alias 拼进正文略差（79.4%）。
 *   - E2：去掉问句脚手架（keywords）后，BM25 top1 79.4→83.4%、金标@5 394→405；
 *     alias 外置（低权重别名场）在 E1 上不差于内联。
 *   - PRF 负收益，不采用；bag 向量在 E1 上贡献≈0；dual 头无 E1 证据，不切。
 *
 * 本模块只做纯计算（无依赖、无模型、不读盘、不写盘）：
 *   1. bm25Tokens / keywordsQuery：与 E1/E2 探针同一套规则（保证证据可迁移、可复现）。
 *   2. buildBm25Index / rankBm25Index：中文字符 bigram + 英文/数字整词；k1=1.2, b=0.75。
 *      alias 三种口径：
 *        - external（默认，T-P2-07「alias 外置」）：主文档 = title+text；alias 单独建一个低权场
 *          （C2_BM25_ALIAS_W，默认 0.1），不拼进正文、不稀释 title/text；
 *        - strip：只用 title+text（alias 完全不计）；
 *        - inline：title+alias+text 拼成一篇（与 E1 bm25_alias 同口径，仅 A/B 用）。
 *   3. rrfHybridOrder：BM25 名次为主 + 当前链路名次低权兜底（RRF）。
 *      只对调用方传入的候选集合重排，不引入新依赖、不改库、不重嵌。
 *
 * 默认关闭：E1 独立复核发现 P0/未冻结（2026-12-31 e1-freezer），不能据此切默认；E1 只作 dev 探针。
 * 可回退：C2_BM25_HYBRID=off/0（默认）；影子：shadow；显式开启：on/1；>2000 卡/外来库/缩库/时间层不进。
 * 规模自适应（2026-12-31 T-P2-07 大库适用性）：
 *   - ≤1000 卡：E1 原配置（RRF 全候选，wCurrent=0.03）；
 *   - 1001–2000 卡：大库保守档（默认开）——只让 BM25 参与前 5 名、当前链权重 ≥1.0；
 *     若当前 top1 掉出新前 3 就整体回退现链路（不换头）；
 *   - >2000 卡：不生效（默认 maxPts=2000）。
 *
 * 注意（勿改）：bm25Tokens / keywordsQuery 的规则与 E1/E2 探针逐字一致；改规则等于另起实验。
 */

const HAN_RE = /[\u4e00-\u9fff]+/g
const ASCII_RE = /[a-z0-9]+/g

export const BM25_K1 = 1.2
export const BM25_B = 0.75

/* ------------------------------------------------------------------ *
 * 1. 分词（与 E1 core.mjs 同口径）
 * ------------------------------------------------------------------ */
export function bm25Tokens(text) {
  const s = String(text == null ? '' : text).toLowerCase()
  const out = []
  let m
  HAN_RE.lastIndex = 0
  while ((m = HAN_RE.exec(s)) !== null) {
    const run = [...m[0]]
    if (run.length === 1) out.push(run[0])
    for (let i = 0; i + 1 < run.length; i++) out.push(run[i] + run[i + 1])
  }
  ASCII_RE.lastIndex = 0
  while ((m = ASCII_RE.exec(s)) !== null) {
    if (m[0].length >= 2 || /\d/.test(m[0])) out.push(m[0])
  }
  return out
}

/* ------------------------------------------------------------------ *
 * 2. 问句脚手架剥离（与 E2 core.mjs keywordsQuery 同口径）
 *    只去疑问词/语气词/虚词；不去实词。空结果时退回原句。
 * ------------------------------------------------------------------ */
const KW_STOP = [
  '什么时候', '什么时间', '哪一天', '哪一年', '哪一个', '哪方面', '哪些方面', '有没有', '是不是', '请问', '告诉我',
  '什么时候', '哪些', '哪里', '哪儿', '在哪', '是谁', '什么', '怎么', '怎样', '如何', '为什么', '为何', '多少', '几岁',
  '几月', '几日', '哪年', '哪天', '哪个', '哪种', '哪方面', '一下', '方面', '主要', '具体', '后来', '最后', '来着',
  '吗', '呢', '啊', '吧', '嘛', '的', '了', '是', '有',
]
const KW_RE = new RegExp(KW_STOP.slice().sort((a, b) => b.length - a.length).join('|'), 'g')
export function keywordsQuery(q) {
  let s = String(q == null ? '' : q)
  s = s.replace(/[，。！？、；：,.!?;:"“”'‘’（）()《》〈〉【】\[\]—\-…\s]/g, ' ')
  s = s.replace(KW_RE, ' ')
  s = s.replace(/\s+/g, ' ').trim()
  return s || String(q == null ? '' : q).trim()
}

/* ------------------------------------------------------------------ *
 * 3. 开关与配置（全部可回退；默认值在代码里写死，env 可覆盖）
 * ------------------------------------------------------------------ */
function _env(env) { return env || process.env }
function _lower(v) { return String(v == null ? '' : v).trim().toLowerCase() }

/** C2_BM25_HYBRID：off（默认）| shadow | on */
export function bm25ModeOf(env) {
  const v = _lower(_env(env).C2_BM25_HYBRID)
  if (v === 'shadow' || v === 'audit') return 'shadow'
  if (v === 'on' || v === '1' || v === 'true' || v === 'yes') return 'on'
  return 'off'
}

function _num(env, name, dft, { min = -Infinity, max = Infinity } = {}) {
  const raw = _env(env)[name]
  const n = raw == null || raw === '' ? dft : Number(raw)
  if (!Number.isFinite(n)) return dft
  return Math.max(min, Math.min(max, n))
}

/** hybrid 对「个人库 + ≤2000 卡」生效；>1000 卡自动切大库保守档；>2000/外来文档库不进。 */
export function bm25Config(env) {
  const e = _env(env)
  return {
    mode: bm25ModeOf(e),
    maxPts: Math.max(0, Math.floor(_num(e, 'C2_BM25_MAXPTS', 2000, { min: 0, max: 100000 }))),
    aliasMode: ['external', 'strip', 'inline'].includes(_lower(e.C2_BM25_ALIAS)) ? _lower(e.C2_BM25_ALIAS) : 'external',
    aliasWeight: _num(e, 'C2_BM25_ALIAS_W', 0.1, { min: 0, max: 2 }),
    keywords: _lower(e.C2_BM25_KEYWORDS) !== '0', // 默认 on：E2 在 BM25 上 +4.1pp top1 / +11 金标@5
    // RRF：BM25 名次为主（权重 1），当前链路名次只做低权兜底/并列打破。
    // 0.15 实测会把 BM25 第 1 名翻掉（BM25 #1 0.0476 vs 当前#1 0.0455+0.15/21=0.0526）；
    // 0.03 只在同名次附近破并列，不翻 BM25 头部。E1 消融见 experiments/t2-07-retrieval/REPORT.md。
    rrfK: Math.floor(_num(e, 'C2_BM25_K', 20, { min: 1, max: 200 })),
    wCurrent: _num(e, 'C2_BM25_W', 0.03, { min: 0, max: 5 }),
    curDepth: Math.floor(_num(e, 'C2_BM25_DEPTH', 20, { min: 1, max: 200 })),
    bmDepth: Math.floor(_num(e, 'C2_BM25_BMDEPTH', 40, { min: 1, max: 500 })),
    // E1 消融：addK=20 与 addK=0 的 320 题展示逐条相同（BM25 top 已在当前候选池里），
    // 默认 0（不往闸前补新卡，少一层风险）；要试「BM25 产候选」可显式 C2_BM25_ADD_K=20。
    addK: Math.floor(_num(e, 'C2_BM25_ADD_K', 0, { min: 0, max: 200 })),
    rankK: Math.floor(_num(e, 'C2_BM25_RANK_K', 60, { min: 1, max: 500 })),
    // 大库保守档（N > largeAt）：>1000 卡上整库 BM25 全量重排会掉金标覆盖（hard32 67→61/69）；
    // 改为只让 BM25 参与前 largeBmDepth 名、当前链权重大于 BM25；当前 top1 掉出新前 3 就整体回退。
    largeAt: Math.floor(_num(e, 'C2_BM25_LARGE_AT', 1000, { min: 0, max: 100000 })),
    largeSafe: _lower(e.C2_BM25_LARGE_SAFE) !== '0', // 默认 on（仅 >largeAt 时生效）
    largeBmDepth: Math.floor(_num(e, 'C2_BM25_LARGE_BMDEPTH', 5, { min: 1, max: 500 })),
    largeW: _num(e, 'C2_BM25_LARGE_W', 1.0, { min: 0, max: 5 }),
    largeGuard: _lower(e.C2_BM25_LARGE_GUARD) !== '0', // 当前 top1 掉出新前 3 → 回退现链路
  }
}

/* ------------------------------------------------------------------ *
 * 4. BM25 索引与排序
 * ------------------------------------------------------------------ */
const _CACHE = new Map()
const _CACHE_MAX = 8

function _normAliasMode(m) { return ['external', 'strip', 'inline'].includes(String(m)) ? String(m) : 'external' }

/** 建索引（纯函数；不缓存）。points 的过滤由调用方做，或传 opts 里的开关。 */
export function buildBm25Index(points, opts = {}) {
  const aliasMode = _normAliasMode(opts.aliasMode)
  const includeOld = opts.includeOld === true
  const includeResolved = opts.includeResolved === true
  const docs = []
  const post = new Map()       // token -> [{i, f}]
  const df = new Map()
  let totalLen = 0
  const aliasPost = new Map()  // external：alias token -> [{i, f}]
  const aliasDf = new Map()
  let aliasTotalLen = 0
  let aliasDocs = 0
  for (const p of points || []) {
    if (!p || p.dead || p.archived || p.quarantined) continue
    if (!includeOld && Number(p.supersededBy) > 0) continue
    if (!includeResolved && p.promiseRef) continue
    const id = Number(p.id)
    if (!Number.isFinite(id)) continue
    const title = String(p.title || '')
    const text = String(p.text || '')
    const alias = String(p.alias || '')
    let toks
    let atoks = []
    if (aliasMode === 'inline') {
      toks = bm25Tokens([title, alias, text].join('\n').trim())
    } else {
      toks = bm25Tokens([title, text].join('\n').trim())
      if (aliasMode === 'external' && alias) atoks = bm25Tokens(alias)
    }
    const tf = new Map()
    for (const t of toks) tf.set(t, (tf.get(t) || 0) + 1)
    const dl = toks.length
    const i = docs.length
    docs.push({ id, tf, dl })
    totalLen += dl
    for (const [t, f] of tf) {
      let arr = post.get(t)
      if (!arr) { arr = []; post.set(t, arr) }
      arr.push({ i, f })
      df.set(t, (df.get(t) || 0) + 1)
    }
    if (atoks.length) {
      const atf = new Map()
      for (const t of atoks) atf.set(t, (atf.get(t) || 0) + 1)
      docs[i].atf = atf
      docs[i].adl = atoks.length
      aliasTotalLen += atoks.length
      aliasDocs++
      for (const [t, f] of atf) {
        let arr = aliasPost.get(t)
        if (!arr) { arr = []; aliasPost.set(t, arr) }
        arr.push({ i, f })
        aliasDf.set(t, (aliasDf.get(t) || 0) + 1)
      }
    }
  }
  const N = docs.length
  const avgdl = totalLen / Math.max(1, N)
  const avgAdl = aliasDocs ? aliasTotalLen / aliasDocs : 0
  return {
    aliasMode,
    N,
    avgdl,
    avgAdl,
    docs,
    post,
    df,
    aliasPost,
    aliasDf,
    aliasDocs,
  }
}

/** 按版本键缓存索引（同海多问只建一次；写库换 mtime/size 后版本变 → 自动重建）。 */
export function getBm25IndexCached(versionKey, points, opts = {}) {
  const aliasMode = _normAliasMode(opts.aliasMode)
  const key = String(versionKey || '') + '|' + aliasMode + '|' + (opts.includeOld ? 'old' : '') + '|' + (opts.includeResolved ? 'resolved' : '') + '|' + (points && points.length || 0)
  const hit = _CACHE.get(key)
  if (hit) return hit
  const idx = buildBm25Index(points, { ...opts, aliasMode })
  if (_CACHE.size >= _CACHE_MAX) {
    // 简单 LRU：删除最早插入的一个（Map 迭代序）。
    const first = _CACHE.keys().next().value
    if (first !== undefined) _CACHE.delete(first)
  }
  _CACHE.set(key, idx)
  return idx
}

export function clearBm25Cache() { _CACHE.clear() }

/**
 * BM25 排序。返回 { order (id 数组), ranked ([{id,score}]), scores (Map), N, mode, tokens }。
 * aliasMode=external 时分数 = 主文档 BM25 + aliasWeight * alias 场 BM25。
 */
export function rankBm25Index(idx, query, opts = {}) {
  const k = Math.max(1, Math.min(500, Number(opts.k) || 20))
  const aliasWeight = Number.isFinite(Number(opts.aliasWeight)) ? Number(opts.aliasWeight) : 0.1
  const scores = new Map()
  const qt = [...new Set(bm25Tokens(query))]
  if (!idx || !idx.N || !qt.length) return { order: [], ranked: [], scores, N: idx ? idx.N : 0, mode: idx ? idx.aliasMode : '', tokens: qt }
  const k1 = BM25_K1
  const b = BM25_B
  const N = idx.N
  const avgdl = idx.avgdl || 1
  for (const tok of qt) {
    const arr = idx.post.get(tok)
    if (!arr) continue
    const f = idx.df.get(tok) || 0
    const idf = Math.log(1 + (N - f + 0.5) / (f + 0.5))
    for (const { i, f: tf } of arr) {
      const d = idx.docs[i]
      const dl = d.dl || 1
      const s = idf * (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * dl / avgdl))
      scores.set(d.id, (scores.get(d.id) || 0) + s)
    }
  }
  if (idx.aliasMode === 'external' && aliasWeight > 0 && idx.aliasPost.size) {
    const avgAdl = idx.avgAdl || 1
    for (const tok of qt) {
      const arr = idx.aliasPost.get(tok)
      if (!arr) continue
      const f = idx.aliasDf.get(tok) || 0
      const idf = Math.log(1 + (N - f + 0.5) / (f + 0.5))
      for (const { i, f: tf } of arr) {
        const d = idx.docs[i]
        const dl = d.adl || 1
        const s = aliasWeight * idf * (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * dl / avgAdl))
        scores.set(d.id, (scores.get(d.id) || 0) + s)
      }
    }
  }
  const ranked = [...scores.entries()]
    .filter(([, s]) => s > 0)
    .map(([id, score]) => ({ id, score }))
    .sort((a, b) => b.score - a.score || a.id - b.id)
  const top = ranked.slice(0, k)
  return {
    order: top.map((x) => x.id),
    ranked: top,
    scores,
    N,
    mode: idx.aliasMode,
    tokens: qt,
  }
}

/* ------------------------------------------------------------------ *
 * 5. RRF 混合名次（纯函数）
 *    - BM25 名次为主（权重 1）；当前链路前 curDepth 名低权兜底（wCurrent）。
 *    - 只重排候选集合；不凭空造卡。
 *    - 返回 order（含候选并集 + 其余按原序），以及该题是否换序/换头。
 * ------------------------------------------------------------------ */
export function rrfHybridOrder(opts = {}) {
  const currentIds = Array.isArray(opts.currentIds) ? opts.currentIds.map(Number).filter(Number.isFinite) : []
  const bmRanked = Array.isArray(opts.bmRanked) ? opts.bmRanked : []
  const k = Math.max(0, Number(opts.k) || 20)
  const wCurrent = Math.max(0, Number.isFinite(Number(opts.wCurrent)) ? Number(opts.wCurrent) : 0.15)
  const curDepth = Math.max(1, Math.min(currentIds.length || 1, Number(opts.curDepth) || 20))
  const bmDepth = Math.max(1, Number(opts.bmDepth) || 40)
  const curRank = new Map()
  for (let i = 0; i < Math.min(curDepth, currentIds.length); i++) {
    if (!curRank.has(currentIds[i])) curRank.set(currentIds[i], i)
  }
  const bmRank = new Map()
  for (let i = 0; i < Math.min(bmDepth, bmRanked.length); i++) {
    const id = Number(bmRanked[i] && bmRanked[i].id)
    if (Number.isFinite(id) && !bmRank.has(id)) bmRank.set(id, i)
  }
  const cand = new Set([...curRank.keys(), ...bmRank.keys()])
  const curSet = new Set(currentIds)
  const rowOf = (id) => {
    const cr = curRank.has(id) ? curRank.get(id) : null
    const br = bmRank.has(id) ? bmRank.get(id) : null
    let s = 0
    if (br != null) s += 1 / (k + br + 1)
    if (cr != null) s += wCurrent / (k + cr + 1)
    return { id, s, cr, br }
  }
  const rows = [...cand].map(rowOf)
  rows.sort((a, b) => {
    if (b.s !== a.s) return b.s - a.s
    const ba = a.br == null ? 1e9 : a.br
    const bb = b.br == null ? 1e9 : b.br
    if (ba !== bb) return ba - bb
    const ca = a.cr == null ? 1e9 : a.cr
    const cb = b.cr == null ? 1e9 : b.cr
    if (ca !== cb) return ca - cb
    return a.id - b.id
  })
  const order = []
  const seen = new Set()
  for (const r of rows) { order.push(r.id); seen.add(r.id) }
  // 未被 RRF 触及的当前候选按原序跟在后面（保持稳定，不丢卡）。
  for (const id of currentIds) { if (!seen.has(id)) { order.push(id); seen.add(id) } }
  // 只留在 currentIds 里的卡：不引入调用方没给的新 id，避免把没过闸的卡直接从 BM25 名次端出来。
  // （上层若要把 BM25 新卡纳入，应先在闸前并入 scored，它们就会进 currentIds。）
  const bmOnly = [...bmRank.keys()].filter((id) => !curSet.has(id))
  const finalOrder = order.filter((id) => curSet.has(id))
  const before = currentIds.slice(0, 10)
  const after = finalOrder.slice(0, 10)
  return {
    order: finalOrder,
    before,
    after,
    changed: JSON.stringify(before) !== JSON.stringify(after),
    bmOnly: bmOnly.length,
    meta: { k, wCurrent, curDepth, bmDepth, cur: curRank.size, bm: bmRank.size },
  }
}
