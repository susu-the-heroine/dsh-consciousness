/**
 * E4 · 写时操作账原型（只原型，不接线）
 * ======================================
 * 这一层只做三件事，全部确定性、零模型、零联网：
 *   1) 写前分类：ADD / UPDATE（带旧卡 id）/ NOOP（重复、无新信息）；
 *   2) 原话落地（quote grounding）：每条断言指到 raw 用户原话/行号，指不到就显式标 uncertainty；
 *      自动写（autoextract）引用不上→拦；模型/人工写→降级并标 noQuote（人工不硬拦）；
 *   3) 操作账 + 回滚：按海 append-only 账本（哈希链，不存正文），按 opId 精确撤销一次写；
 *      撤销 = 新卡标 dead + 恢复旧卡字段 + 撤掉本次新增的边；不删卡正文、不删 raw、保留审计。
 *
 * 接线状态（H21 / 2026-12-29）：`lib/autoextract.js` 以 **shadow 模式**接入（只记账/审计，不拦截、不改卡、
 * 不执行 UPDATE/回滚）；入口 `shadowAutoWriteOps` 在 `lib/autoextract.js`；开关 `C2_WRITE_OPS`
 * （默认 shadow；`0/off` 关；`1/enforce` 未实现，会按 shadow 处理并在审计标 `enforceDowngraded`）。
 * 边界：不写 live 根（appendOp 默认拒绝，需显式 allowLive；autoextract 影子接线默认传 true 只写
 * state/write-ops/<海>.jsonl）；不删 raw；不调模型；不联网；不引入依赖。
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { copyFileSync } from 'node:fs'
import { createHash, randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { traceEnabled, traceOn, traceEnsureActive, traceWriteOpSpan } from './trace.js'

export const OPS_VERSION = 1
export const OPS_DIR_REL = 'state/write-ops'
export const ACTIONS = Object.freeze(['ADD', 'UPDATE', 'NOOP'])

export const DEFAULT_THRESHOLDS = Object.freeze({
  paraphraseContainment: 0.35, // 断言与 raw 原话的二字片段覆盖率 ≥ 此值才算「有依据的复述」
  dupJaccard: 0.8,             // 同会话近重复：Jaccard 阈值
  dupContainment: 0.85,        // 同会话近重复：候选被旧卡覆盖比例
  numericAnchorJaccard: 0.5,   // 数字更新：标题二字 Jaccard 锚
  numericSharedBigrams: 12,    // 数字更新：无标题锚时，正文共享实词二字片段门槛（防叙事长卡误撞）
  reviewAnchorShared: 12,      // 改口候选：无标题锚时，正文共享实词二字片段门槛
  sameSessionLineWindow: 20,   // 同会话：raw 同文件行号 ±20
  maxTargets: 8,
})

const STOP_BIGRAMS = new Set([
  '还是', '一个', '这个', '那个', '我们', '他们', '自己', '时候', '什么', '怎么',
  '因为', '所以', '但是', '不是', '就是', '可以', '没有', '已经', '现在', '今天',
  '昨天', '明天', '他说', '她说', '觉得', '知道', '说的', '说了', '有点', '用户',
  '代码', '项目', '允许', '需要', '应该', '可能', '不能', '不许', '不算', '一下',
  '然后', '其实', '真的', '有点', '不是', '这是', '那是', '如果', '虽然', '不过',
])
const STOP_CHARS = new Set([...'的了是我你他她它在有和就不都很也这那个么啊吧呢嘛呗一上下里外中把被给对让还再又才只没别吧吗嘛哦能会太想该要需长得着过起去来说做搞弄'])

/** 只打路径安全的海名：不做新建海的短名限制（旧海如「演示沙箱」也要能读）。 */
export function isSafeSea(sea) {
  const s = String(sea == null ? '' : sea)
  if (!s || s.length > 64) return false
  if (/\s/.test(s)) return false
  if (/[\\/:*?"<>|\x00-\x1f\x7f]/.test(s)) return false
  if (s.includes('..')) return false
  if (s.startsWith('.') || s.endsWith('.')) return false
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(s)) return false
  return true
}

export function normText(s) {
  return String(s == null ? '' : s)
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[，。！？；：、,.!?;:"'“”‘’（）()\[\]【】《》<>〈〉\-—_~·]/g, '')
}

/** 实词二字片段：去掉虚词、纯数字、单字英文，避免「的了/不是」把所有卡连起来。 */
export function contentBigrams(s) {
  const x = normText(s)
  const chars = [...x]
  const out = new Set()
  for (let i = 0; i < chars.length - 1; i++) {
    const b = chars[i] + chars[i + 1]
    if (STOP_BIGRAMS.has(b)) continue
    if ([...b].some((ch) => STOP_CHARS.has(ch))) continue
    if (/^[0-9]+$/.test(b)) continue
    if (/^[a-z]{1,2}$/.test(b)) continue
    out.add(b)
  }
  return out
}

export function jaccard(a, b) {
  const A = a instanceof Set ? a : contentBigrams(a)
  const B = b instanceof Set ? b : contentBigrams(b)
  if (!A.size || !B.size) return 0
  let inter = 0
  for (const x of A) if (B.has(x)) inter++
  return inter / (A.size + B.size - inter)
}

export function containment(a, b) {
  const A = a instanceof Set ? a : contentBigrams(a)
  const B = b instanceof Set ? b : contentBigrams(b)
  if (!A.size || !B.size) return 0
  let inter = 0
  for (const x of A) if (B.has(x)) inter++
  return inter / A.size
}

export function sharedCount(a, b) {
  let n = 0
  for (const x of a) if (b.has(x)) n++
  return n
}

/** 带单位的数字（%、元/万/亿、斤/公斤、岁、天、个月…）；不带单位的日期/编号不算，避免把年份当更新。 */
export function keyNumbers(s) {
  const out = new Set()
  const re = /(\d+(?:\.\d+)?)\s*(%|元|万|亿|块|斤|公斤|kg|岁|天|个月|次|条|张|笔|公里|km)/gi
  for (const m of String(s || '').matchAll(re)) out.add(m[1] + m[2].toLowerCase())
  return out
}

export function numericDiff(candidateText, oldText) {
  const a = keyNumbers(candidateText)
  const b = keyNumbers(oldText)
  const added = [...a].filter((x) => !b.has(x))
  const removed = [...b].filter((x) => !a.has(x))
  return { added, removed, changed: b.size > 0 && added.length > 0 }
}

export function splitSentences(text) {
  const s = String(text || '').replace(/\s+/g, ' ').trim()
  if (!s) return []
  const out = []
  let start = 0
  let depth = 0
  let ascii = false
  const OPEN = '“「『（《【('
  const CLOSE = '”」』）》】)'
  const push = (a, b) => {
    const t = s.slice(a, b).trim()
    if ([...t].length >= 2) out.push(t)
  }
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (OPEN.includes(ch)) depth++
    else if (CLOSE.includes(ch)) depth = Math.max(0, depth - 1)
    else if (ch === '"') ascii = !ascii
    if (depth === 0 && !ascii && /[。！？!?；;\n]/.test(ch)) {
      push(start, i)
      start = i + 1
    }
  }
  push(start, s.length)
  return out
}

const UNCERTAIN_RE = /可能|大概|也许|好像|似乎|应该|估计|听说|不确定|记不清|或许是|应该是|没准|约莫/
const CHANGE_RE = /不(?:再)?(?:录|拍|做|干|玩|抽|喝|吃|养|去|写|发|接|要|用|开|看|学|练|加|办|搞|弄)了?|戒了|戒掉|停了|取消了|作废|改了|改拍|改为|改做|换成|搬到|搬去|辞职|删了|拉黑|退了|放弃了|决定不/
const AUTO_USER_RE = /^\s*\[SCHEDULE REMINDER|^\s*<goal_round>|<\/?system-reminder>|^\s*Objective:|^\s*Round:\s*\d|^\s*Continue working toward/i

export function isAutomatedUserText(text) {
  return AUTO_USER_RE.test(String(text || ''))
}

function sha256(s) {
  return createHash('sha256').update(String(s || '')).digest('hex')
}
function shortHash(s, n = 32) {
  return sha256(s).slice(0, n)
}
function stableStringify(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v)
  if (Array.isArray(v)) return '[' + v.map(stableStringify).join(',') + ']'
  const keys = Object.keys(v).sort()
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + stableStringify(v[k])).join(',') + '}'
}

export function resolveOpsRoot(root, env = process.env) {
  if (root) return resolve(String(root))
  const ex = String((env && env.CONSCIOUSNESS_HOME) || '').trim()
  return ex ? resolve(ex) : join(homedir(), '.dsh', 'consciousness')
}

/**
 * 影子接线开关（2026-12-29 H21）。
 * - 默认/`shadow`：影子记账，只写 state/write-ops/<海>.jsonl + audit，不拦、不改卡、不执行 UPDATE。
 * - `0`/`off`/`false`/`no`：完全关闭（连账本/审计都不写）。
 * - `1`/`enforce`/`on`/`true`：**未实现严闸执行**。H10 实测严闸会拦 96.2% 旧卡，绝不能直接执行；
 *   这里一律降级为 shadow，并在审计/摘要标 `enforceDowngraded:true`，绝不让它阻塞自动写。
 * - `C2_WRITE_OPS_ALLOW_LIVE`：live 根账本是否可写；默认允许（影子期要收真实样本），`0/off` 可禁。
 *   appendOp 自身的 live-root-guard 保留给直接调用方；影子接线显式按本开关传 allowLive。
 */
export function writeOpsFlags(env = process.env) {
  const raw = String(env && env.C2_WRITE_OPS != null ? env.C2_WRITE_OPS : '').trim().toLowerCase()
  const off = ['0', 'off', 'false', 'no', 'disable', 'disabled'].includes(raw)
  const requestedEnforce = ['1', 'enforce', 'on', 'true', 'yes'].includes(raw)
  const liveRaw = String(env && env.C2_WRITE_OPS_ALLOW_LIVE != null ? env.C2_WRITE_OPS_ALLOW_LIVE : '').trim().toLowerCase()
  const allowLive = !['0', 'off', 'false', 'no'].includes(liveRaw)
  return {
    mode: off ? 'off' : 'shadow',
    shadow: !off,
    enforce: false, // H21 只做 shadow；enforce 永不启用
    requested: raw || 'default',
    requestedEnforce,
    downgradedEnforce: requestedEnforce,
    allowLive,
  }
}

export function isLiveRoot(root) {
  try {
    return resolve(String(root || '')) === resolve(join(homedir(), '.dsh', 'consciousness'))
  } catch { return false }
}

/** 账本路径：<root>/state/write-ops/<sea>.jsonl（按海分片）。 */
export function opsFile(root, sea = 'main') {
  if (!isSafeSea(sea)) throw new Error('非法海名：' + String(sea))
  return join(resolveOpsRoot(root), OPS_DIR_REL, String(sea) + '.jsonl')
}

/* ============================================================
 * 一、证据原话落地
 * ============================================================ */

/**
 * 把 evidence 指针落到 raw 行。只认 basename 文件、非空行口径（与 evidence.js 一致）。
 * userBacked 才算「用户原话」：who='user' 且 attribution 为空/self/user，且不是自动消息。
 */
export function resolveRaw(root, sea, evidence, opts = {}) {
  const ref = evidence && typeof evidence === 'object' ? evidence : null
  if (!ref || !ref.file) return { ok: false, why: 'no-evidence', raw: null, ref: null, userBacked: false }
  const file = String(ref.file)
  if (/[\\/]/.test(file) || !/^[^\\/]+\.jsonl$/.test(file) || file.includes('..')) {
    return { ok: false, why: 'bad-evidence-file', raw: null, ref: null, userBacked: false }
  }
  const line = Number(ref.line)
  if (!Number.isFinite(line) || line < 1 || Math.floor(line) !== line) {
    return { ok: false, why: 'bad-evidence-line', raw: null, ref: null, userBacked: false }
  }
  const rawRoot = resolve(String(opts.rawRoot || root || resolveOpsRoot()))
  // 2026-12-29 H21：新根 raw 在 <root>/seas/<海>/raw；旧根/未迁移时在 <root>/<海>/raw（H12 P1-1 同源问题）。
  // 先认新根布局，找不到再认旧根布局；两者都只读，不写 raw。
  let p = join(rawRoot, 'seas', String(sea), 'raw', file)
  if (!existsSync(p) && isSafeSea(sea)) {
    const legacy = join(rawRoot, String(sea), 'raw', file)
    if (existsSync(legacy)) p = legacy
  }
  if (!existsSync(p)) return { ok: false, why: 'raw-missing', raw: null, ref: null, userBacked: false }
  let raw = null
  try {
    const lines = readFileSync(p, 'utf8').split('\n').filter((x) => x.trim())
    raw = JSON.parse(lines[line - 1])
  } catch {
    return { ok: false, why: 'raw-line-unreadable', raw: null, ref: null, userBacked: false }
  }
  if (!raw || typeof raw !== 'object') return { ok: false, why: 'raw-line-empty', raw: null, ref: null, userBacked: false }
  const who = String(raw.who || '')
  const attribution = String(raw.attribution || ref.attribution || '')
  const userBacked = who === 'user' && (!attribution || attribution === 'self' || attribution === 'user') && !isAutomatedUserText(raw.text)
  const rawHash = String(raw.hash || '') || shortHash(JSON.stringify([raw.at, raw.who, raw.text, raw.attribution || '']))
  return {
    ok: true, why: '',
    raw: { text: String(raw.text || ''), who, attribution: attribution || null, at: Number(raw.at) || null, hash: rawHash },
    ref: { file, line, quote: String(ref.quote || ''), attribution: attribution || null, who, at: Number(raw.at) || null, hash: rawHash },
    userBacked,
  }
}

function quoteGroundedIn(quote, rawText) {
  const q = String(quote || '').trim()
  if (!q) return { grounded: null, fabricated: false, exactOffset: -1, quoteHash: null }
  const nq = normText(q)
  if (!nq || nq.length < 2) return { grounded: false, fabricated: true, exactOffset: -1, quoteHash: shortHash(nq) }
  const exactOffset = String(rawText || '').indexOf(q)
  const grounded = normText(rawText).includes(nq)
  return { grounded, fabricated: !grounded, exactOffset, quoteHash: shortHash(nq) }
}

function compactGrounding(g) {
  if (!g) return null
  return {
    decision: g.decision,
    reasons: g.reasons.slice(0, 8),
    stats: { ...g.stats },
    userBacked: !!g.userBacked,
    noQuote: !!g.noQuote,
    uncertainty: g.uncertainty || 'none',
    confidenceCap: g.confidenceCap == null ? null : g.confidenceCap,
    quoteGrounded: g.quoteGrounded,
    quoteFabricated: !!g.fabricatedQuote,
    evidence: g.evidenceRef
      ? {
          file: g.evidenceRef.file || null,
          line: g.evidenceRef.line || null,
          who: g.evidenceRef.who || null,
          attribution: g.evidenceRef.attribution || null,
          rawHash: g.evidenceRef.rawHash || null,
          quoteHash: g.evidenceRef.quoteHash || null,
          quoteLen: String(g.evidenceRef.quote || '').length,
          resolved: !!g.evidenceRef.resolved,
        }
      : null,
    assertionStatus: (g.assertions || []).map((a) => ({
      i: a.i, status: a.status, containment: a.containment, inventedNumbers: a.inventedNumbers.length,
    })),
  }
}

/**
 * 原话落地：断言逐条判 verbatim / paraphrase / uncertain / ungrounded。
 * 策略（区分自动写 vs 手动）：
 *   autoextract：无用户 raw 行 / quote 不在 raw / 有未落地断言 → 拦（block）；
 *                仅 hedge 的 → 降级（confidenceCap 0.55）。
 *   model（memory_add）：quote 造假 → 降级并清 quote；无原话/有未落地断言 → 降级 noQuote（cap 0.65）。
 *   user/manual/import：不硬拦；同样清假 quote / 标 noQuote（cap 0.75）；真正人工可显式保留。
 */
export function groundWrite(candidate, ctx = {}) {
  const c = candidate && typeof candidate === 'object' ? candidate : {}
  const source = String(c.source || ctx.source || 'model')
  const auto = source === 'autoextract' || source === 'auto' || source === 'autowrite'
  const manual = source === 'user' || source === 'manual' || source === 'import'
  const T = { ...DEFAULT_THRESHOLDS, ...(ctx.thresholds || {}) }
  const evidence = c.evidence && typeof c.evidence === 'object' ? c.evidence : null
  let rr = ctx.resolvedRaw
  if (rr === undefined) {
    rr = evidence && evidence.file && (ctx.root || ctx.rawRoot)
      ? resolveRaw(ctx.root || resolveOpsRoot(), ctx.sea || c.sea || 'main', evidence, { rawRoot: ctx.rawRoot })
      : null
  }
  const rawOk = !!(rr && rr.ok)
  const userBacked = rawOk && !!rr.userBacked
  const rawText = rawOk ? rr.raw.text : ''
  const basis = userBacked ? rawText : ''
  const hedge = c.hedge === true || UNCERTAIN_RE.test(String(c.text || ''))
  const quote = String(c.quote || (evidence && evidence.quote) || '').trim()
  // quote 是否编造：对照被引用的 raw 行本身（不管 who）；「是不是用户原话」由 userBacked 单独判。
  const qg = quoteGroundedIn(quote, rawText)
  const rawBig = contentBigrams(basis)
  const rawNums = keyNumbers(basis)
  const rawNorm = normText(basis)

  const sentences = splitSentences(c.text)
  const assertions = sentences.map((a, i) => {
    const n = normText(a)
    const aBig = contentBigrams(a)
    const contain = containment(aBig, rawBig)
    const invented = [...keyNumbers(a)].filter((x) => !rawNums.has(x))
    const verbatim = !!(basis && n && rawNorm.includes(n))
    let baseStatus = 'ungrounded'
    if (verbatim) baseStatus = 'verbatim'
    else if (basis && contain >= T.paraphraseContainment && invented.length === 0) baseStatus = 'paraphrase'
    else if (hedge) baseStatus = 'uncertain'
    // 人工写的未落地断言 → 显式 uncertainty（noQuote），但 baseStatus 仍记 ungrounded，供闸门判断
    const status = (manual && baseStatus === 'ungrounded') ? 'uncertain' : baseStatus
    return { i, text: a, status, ungrounded: baseStatus === 'ungrounded', containment: Number(contain.toFixed(3)), inventedNumbers: invented, hedge }
  })
  const stats = { total: assertions.length, verbatim: 0, paraphrase: 0, uncertain: 0, ungrounded: 0, rawUngrounded: 0 }
  for (const a of assertions) {
    stats[a.status] = (stats[a.status] || 0) + 1
    if (a.ungrounded) stats.rawUngrounded++
  }

  const reasons = []
  if (!rawOk) reasons.push(evidence && evidence.file ? 'raw-unresolved' : 'no-evidence')
  else if (!userBacked) reasons.push(rr.raw.who === 'user' ? 'evidence-not-user' : 'evidence-echo')
  if (qg.fabricated) reasons.push('quote-not-in-raw')
  if (stats.rawUngrounded > 0) reasons.push('ungrounded-assertions')

  let decision = 'allow'
  let uncertainty = 'none'
  let confidenceCap = null
  if (auto) {
    if (qg.fabricated || !userBacked || stats.rawUngrounded > 0) decision = 'block'
    else if (hedge) { decision = 'downgrade'; uncertainty = 'hedge'; confidenceCap = 0.55 }
  } else if (manual) {
    if (qg.fabricated) { decision = 'downgrade'; uncertainty = 'quote-mismatch'; confidenceCap = 0.75 }
    else if (!userBacked || stats.rawUngrounded > 0) { decision = 'downgrade'; uncertainty = 'noQuote'; confidenceCap = 0.75 }
    else if (hedge) { decision = 'downgrade'; uncertainty = 'hedge'; confidenceCap = 0.55 }
  } else {
    if (qg.fabricated) { decision = 'downgrade'; uncertainty = 'quote-mismatch'; confidenceCap = 0.6 }
    else if (!userBacked || stats.rawUngrounded > 0) { decision = 'downgrade'; uncertainty = 'noQuote'; confidenceCap = 0.65 }
    else if (hedge) { decision = 'downgrade'; uncertainty = 'hedge'; confidenceCap = 0.55 }
  }

  const quoteOut = qg.fabricated ? '' : quote
  const evidenceRef = evidence
    ? {
        file: evidence.file || null,
        line: Number(evidence.line) || null,
        quote: quoteOut,
        attribution: evidence.attribution || (rawOk ? rr.ref.attribution : null),
        who: rawOk ? rr.raw.who : null,
        rawHash: rawOk ? rr.raw.hash : null,
        quoteHash: qg.quoteHash,
        userBacked,
        resolved: rawOk,
      }
    : null
  const noQuote = !userBacked
  return {
    source, auto, manual,
    decision,
    reasons,
    evidenceRef,
    assertions,
    stats,
    noQuote,
    uncertainty,
    confidenceCap,
    hedge,
    quoteGrounded: qg.grounded,
    fabricatedQuote: qg.fabricated,
    userBacked,
    rawHash: rawOk ? rr.raw.hash : null,
    rawAt: rawOk ? rr.raw.at : null,
    rawWho: rawOk ? rr.raw.who : null,
  }
}

/* ============================================================
 * 二、ADD / UPDATE / NOOP 分类
 * ============================================================ */

function dateOfEvidence(ev) {
  if (!ev) return ''
  if (ev.date) return String(ev.date).slice(0, 10)
  if (ev.file) return String(ev.file).slice(0, 10)
  return ''
}

function sameSession(candidate, old, T) {
  const ce = candidate.evidence || null
  const oe = old.evidenceRef || null
  if (ce && oe && ce.file && oe.file && String(ce.file) === String(oe.file)) {
    const dl = Math.abs(Number(ce.line) - Number(oe.line))
    if (Number.isFinite(dl) && dl <= T.sameSessionLineWindow) return true
  }
  if (candidate.sessionId && old.sessionId && String(candidate.sessionId) === String(old.sessionId)) return true
  const cd = dateOfEvidence(ce)
  const od = dateOfEvidence(oe)
  if (cd && od && cd === od) return true
  return false
}

function cardText(p) {
  return String((p && p.title) || '') + '。' + String((p && p.text) || '')
}
function cardTitle(p) { return String((p && p.title) || '') }
const CARD_BIG_CACHE = new WeakMap()
const TITLE_BIG_CACHE = new WeakMap()
function cardBig(p) {
  let x = CARD_BIG_CACHE.get(p)
  if (!x) { x = contentBigrams(cardText(p)); CARD_BIG_CACHE.set(p, x) }
  return x
}
function cardTitleBig(p) {
  let x = TITLE_BIG_CACHE.get(p)
  if (!x) { x = contentBigrams(cardTitle(p)); TITLE_BIG_CACHE.set(p, x) }
  return x
}

function candText(c) { return String((c && c.title) || '') + '。' + String((c && c.text) || '') }
function candTitle(c) { return String((c && c.title) || '') }

/**
 * 分类：先显式 supersedes，再 factKey，再重复/无新信息，再数字更新，再改口候选，最后 ADD。
 * 输出永远带 targetIds（可定位）；UPDATE 必然有旧卡 id。
 */
export function classifyWrite(candidate, ctx = {}) {
  const c = candidate && typeof candidate === 'object' ? candidate : {}
  const T = { ...DEFAULT_THRESHOLDS, ...(ctx.thresholds || {}) }
  const oldCards = (Array.isArray(ctx.oldCards) ? ctx.oldCards : [])
    .filter((p) => p && !p.dead && !p.archived && Number(p.id) !== Number(c.id))
  const cText = candText(c)
  const cBig = contentBigrams(cText)
  const cTitleBig = contentBigrams(candTitle(c))
  const cTextNorm = normText(c.text)
  const cTitleNorm = normText(c.title)
  const mkTarget = (p, why) => ({ id: Number(p.id), title: String(p.title || '').slice(0, 30), why: why || '' })
  const pack = (action, subtype, reason, targets = [], extra = {}) => ({
    action, subtype, reason,
    targets, targetIds: targets.map((t) => t.id),
    requiresReview: !!extra.requiresReview,
    confidence: extra.confidence == null ? 0.7 : extra.confidence,
    duplicate: extra.duplicate || null,
    invalidSupersedes: !!extra.invalidSupersedes,
    meta: extra.meta || null,
  })
  const exactSame = (p) => {
    const pTextNorm = normText(p.text)
    if (!cTextNorm || !pTextNorm) return false
    if (cTextNorm === pTextNorm && (cTitleNorm === normText(p.title) || cTextNorm.length >= 4)) return true
    return cTitleNorm && cTitleNorm === normText(p.title) && cTextNorm === pTextNorm
  }

  // A. 显式改口：supersedes 里有有效旧卡 id
  const supIds = (Array.isArray(c.supersedes) ? c.supersedes : [])
    .map((x) => Number(x && typeof x === 'object' ? x.id : x))
    .filter((x) => Number.isFinite(x) && x > 0)
  const explicitTargets = oldCards.filter((p) => supIds.includes(Number(p.id))).slice(0, T.maxTargets)
  let invalidSupersedes = false
  if (supIds.length && !explicitTargets.length) invalidSupersedes = true
  if (explicitTargets.length) {
    const targets = explicitTargets.map((p) => mkTarget(p, 'explicit-supersedes'))
    if (explicitTargets.some(exactSame)) return pack('NOOP', 'explicit-supersedes-identical', '显式改口但内容相同', targets, { confidence: 0.95, invalidSupersedes })
    return pack('UPDATE', 'explicit-supersedes', '显式 supersedes 指定旧卡', targets, { confidence: 0.95, invalidSupersedes })
  }

  // B. 同 factKey
  if (c.factKey) {
    const olds = oldCards.filter((p) => String(p.factKey || '').trim() === String(c.factKey).trim()).slice(0, T.maxTargets)
    if (olds.length) {
      const targets = olds.map((p) => mkTarget(p, 'factKey=' + c.factKey))
      if (olds.some(exactSame)) return pack('NOOP', 'factKey-identical', '同 factKey 且内容相同', targets, { confidence: 0.9, invalidSupersedes })
      return pack('UPDATE', 'factKey', '同 factKey 新值', targets, { confidence: 0.9, invalidSupersedes })
    }
  }

  // C. 精确重复 / 同会话重复
  const exactOld = oldCards.find((p) => exactSame(p))
  let temporalDup = null
  if (exactOld) {
    if (sameSession(c, exactOld, T)) {
      return pack('NOOP', 'exact-dup-same-session', '同会话/同日一字不差', [mkTarget(exactOld, 'exact-dup')], { confidence: 0.95, invalidSupersedes })
    }
    temporalDup = { id: Number(exactOld.id), kind: 'exact-different-session' }
  }

  // 近重复 / 无新信息：只在同会话/同日判 NOOP（跨日期的同事实必须保留，H1 教训）
  let best = null
  for (const p of oldCards) {
    const pBig = cardBig(p)
    const shared = sharedCount(cBig, pBig)
    if (!shared) continue
    const jac = shared / (cBig.size + pBig.size - shared)
    const cont = cBig.size ? shared / cBig.size : 0
    const pTitleBig = cardTitleBig(p)
    if (!best || cont > best.containment || (cont === best.containment && jac > best.jaccard)) {
      best = { p, shared, jaccard: jac, containment: cont, titleShared: sharedCount(cTitleBig, pTitleBig), titleJaccard: jaccard(cTitleBig, pTitleBig) }
    }
  }
  if (best) {
    const nd = numericDiff(cText, cardText(best.p))
    if (sameSession(c, best.p, T) && !nd.changed && (best.jaccard >= T.dupJaccard || best.containment >= T.dupContainment)) {
      return pack('NOOP', 'near-dup-same-session', `同会话近重复（jaccard=${best.jaccard.toFixed(2)}, 覆盖=${best.containment.toFixed(2)}）`, [mkTarget(best.p, 'near-dup')], { confidence: 0.9, invalidSupersedes })
    }
    if (!sameSession(c, best.p, T) && !nd.changed && best.jaccard >= 0.97) {
      temporalDup = { id: Number(best.p.id), kind: 'near-dup-different-session' }
    }
  }

  // D. 数字/比例/金额更新：强锚 + 出现旧卡没有的新数字 → UPDATE 候选（必须复核；不自动盖卡）
  //    2026-12-28 真库回放教训：只按「共享二字片段 + 数字变化」会把叙事长卡（七套房/230斤）全撞成 UPDATE；
  //    默认改成「标题锚 or 极高共享」，且 numeric-update 与 change-candidate 一样 requiresReview=true。
  if (best) {
    const anchorOkay = (best.titleJaccard >= T.numericAnchorJaccard && best.shared >= 3) || best.shared >= T.numericSharedBigrams
    const nd = numericDiff(cText, cardText(best.p))
    if (anchorOkay && nd.changed && cTextNorm !== normText(best.p.text)) {
      return pack('UPDATE', 'numeric-update', '同锚点数字变化：' + nd.added.slice(0, 4).join('/'), [mkTarget(best.p, 'numeric-update')], {
        confidence: 0.8, requiresReview: true, invalidSupersedes,
      })
    }
  }

  // E. 改口候选（不自动盖卡）：显式变更词 + 强锚 → 只标 UPDATE，requiresReview=true
  if (best && CHANGE_RE.test(String(c.text || ''))) {
    const anchorOkay = (best.titleJaccard >= 0.5 && best.shared >= 4) || best.shared >= T.reviewAnchorShared
    if (anchorOkay) {
      return pack('UPDATE', 'change-candidate', '显式变更词 + 强锚，需人工/冲突复核后再盖', [mkTarget(best.p, 'change-candidate')], {
        confidence: 0.55, requiresReview: true, invalidSupersedes,
      })
    }
  }

  // F. ADD
  return pack('ADD', temporalDup ? 'new-fact-temporal-dup' : 'new-fact', temporalDup ? '跨会话/跨日期同事实，按新写保留时间证据' : '未命中旧卡', [], {
    confidence: 0.85, duplicate: temporalDup, invalidSupersedes,
    meta: best ? { bestId: Number(best.p.id), shared: best.shared, jaccard: Number(best.jaccard.toFixed(3)), containment: Number(best.containment.toFixed(3)) } : null,
  })
}

/** 分类 + 落地合并成一次写入计划（不写盘）。 */
export function planWrite(candidate, ctx = {}) {
  const c = candidate && typeof candidate === 'object' ? candidate : {}
  const sea = String(c.sea || ctx.sea || 'main')
  const source = String(c.source || ctx.source || 'model')
  let rr = ctx.resolvedRaw
  if (rr === undefined) {
    rr = c.evidence && c.evidence.file
      ? resolveRaw(ctx.root || ctx.rawRoot || resolveOpsRoot(), sea, c.evidence, { rawRoot: ctx.rawRoot })
      : null
  }
  const grounding = groundWrite({ ...c, source, sea }, { ...ctx, sea, resolvedRaw: rr })
  const classification = classifyWrite({ ...c, source, sea }, { ...ctx, sea, resolvedRaw: rr })
  const gate = {
    decision: grounding.decision === 'block' ? 'block' : (classification.requiresReview ? 'review' : grounding.decision),
    applyAllowed: grounding.decision !== 'block' && !classification.requiresReview,
    blocked: grounding.decision === 'block',
    needsReview: !!classification.requiresReview,
    reasons: [...grounding.reasons, ...(classification.requiresReview ? ['needs-review'] : [])],
  }
  return {
    sea, source,
    action: classification.action,
    subtype: classification.subtype,
    reason: classification.reason,
    targets: classification.targets,
    targetIds: classification.targetIds,
    requiresReview: classification.requiresReview,
    confidence: classification.confidence,
    duplicate: classification.duplicate,
    invalidSupersedes: classification.invalidSupersedes,
    meta: classification.meta,
    grounding,
    gate,
    confidenceCap: grounding.confidenceCap,
  }
}

/* ============================================================
 * 三、操作账（append-only，按海，哈希链）
 * ============================================================ */

export function coreHash(root, sea, opId) {
  return shortHash(JSON.stringify([resolveOpsRoot(root), String(sea), String(opId)]))
}

function recHash(prevHash, rec) {
  const body = { ...rec }
  delete body.hash
  return sha256(String(prevHash || '') + '\n' + stableStringify(body)).slice(0, 32)
}

function lastHashOfOps(root, sea) {
  const ops = readOps(root, sea)
  for (let i = ops.length - 1; i >= 0; i--) if (ops[i] && ops[i].hash) return String(ops[i].hash)
  return ''
}

function readOpsRaw(root, sea) {
  const p = opsFile(root, sea)
  if (!existsSync(p)) return { path: p, lines: [], bad: [] }
  const lines = []
  const bad = []
  for (const ln of readFileSync(p, 'utf8').split(/\r?\n/)) {
    if (!ln.trim()) continue
    try { lines.push(JSON.parse(ln)) } catch { bad.push(ln.slice(0, 80)) }
  }
  return { path: p, lines, bad }
}

export function readOps(root, sea = 'main') {
  return readOpsRaw(root, sea).lines
}

/**
 * 追加一条操作账。默认拒绝写 live 根；tests/实验用临时 root，集成时传 allowLive:true。
 * 返回 { ok, op, file }；失败返回 { ok:false, error }。
 */
export function appendOp(root, sea, record, opts = {}) {
  try {
    if (!isSafeSea(sea)) return { ok: false, error: 'bad-sea' }
    const r = resolveOpsRoot(root)
    if (isLiveRoot(r) && opts.allowLive !== true) return { ok: false, error: 'live-root-guard' }
    const now = Number(opts.now) || Date.now()
    const file = opsFile(r, sea)
    mkdirSync(dirname(file), { recursive: true })
    const prevHash = opts.prevHash != null ? String(opts.prevHash) : lastHashOfOps(r, sea)
    const rec = { ...(record || {}) }
    rec.v = OPS_VERSION
    rec.opId = String(rec.opId || ('wo-' + now.toString(36) + '-' + randomBytes(3).toString('hex')))
    rec.ts = Number(rec.ts) || now
    rec.sea = String(sea)
    rec.prevHash = prevHash
    // T-P2-03：on 才挂 tr（在算 hash 前挂，verifyOps 才不会因多字段判断链）；shadow 不改账行。
    let _tr = ''
    if (traceEnabled()) {
      try { const ctx = traceEnsureActive({ root: r, sea, src: 'write-ops' }); _tr = (ctx && ctx.tr) || '' } catch {}
    }
    if (traceOn() && _tr && rec.tr == null) rec.tr = _tr
    rec.hash = recHash(prevHash, rec)
    appendFileSync(file, JSON.stringify(rec) + '\n', 'utf8')
    if (traceEnabled()) {
      try { traceWriteOpSpan({ root: r, sea, tr: _tr, rec }) } catch {}
    }
    return { ok: true, op: rec, file }
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) }
  }
}

export function undoneOpIds(ops) {
  const out = new Set()
  for (const op of ops || []) if (op && op.action === 'UNDO' && op.undoOf) out.add(String(op.undoOf))
  return out
}

export function getOp(root, sea, opId) {
  return readOps(root, sea).find((x) => String(x.opId) === String(opId)) || null
}

/** 校验哈希链 + 基本字段；返回断点/统计。 */
export function verifyOps(root, sea = 'main') {
  const { lines, bad } = readOpsRaw(root, sea)
  const broken = []
  let prev = ''
  for (let i = 0; i < lines.length; i++) {
    const rec = lines[i]
    if (!rec || typeof rec !== 'object') { broken.push({ i, why: 'not-object' }); continue }
    if (String(rec.prevHash || '') !== prev) broken.push({ i, opId: rec.opId || null, why: 'prev-mismatch', want: prev, got: rec.prevHash || '' })
    const want = recHash(rec.prevHash, rec)
    if (String(rec.hash || '') !== want) broken.push({ i, opId: rec.opId || null, why: 'hash-mismatch' })
    prev = String(rec.hash || '')
  }
  const undone = [...undoneOpIds(lines)]
  const byAction = {}
  const byDecision = {}
  for (const op of lines) {
    if (!op) continue
    byAction[op.action || '?'] = (byAction[op.action || '?'] || 0) + 1
    const d = op.gate && op.gate.decision ? op.gate.decision : (op.status || '?')
    byDecision[d] = (byDecision[d] || 0) + 1
  }
  return { ok: bad.length === 0 && broken.length === 0, count: lines.length, badLines: bad.length, bad, broken, undone, byAction, byDecision }
}

/* ============================================================
 * 四、回滚（按 opId 精确撤销一次写）
 * ============================================================ */

const RESTORE_FIELDS = ['dead', 'archived', 'supersededBy', 'supersededAt', 'prevSupersededBy', 'validUntil', 'needsReview', 'supersedes', 'validFrom']
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)))
function notesHash(notes) { return shortHash(stableStringify(Array.isArray(notes) ? notes : [])) }

/** 只快照「撤销要恢复的字段」+ notes 长度/哈希；不存正文；忽略 lastSeen/strength 等易变字段。 */
export function captureRestorePoint(p) {
  if (!p || typeof p !== 'object') return null
  const present = {}
  const fields = {}
  for (const k of RESTORE_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(p, k)) { present[k] = true; fields[k] = clone(p[k]) }
  }
  const notesPresent = Object.prototype.hasOwnProperty.call(p, 'notes') && Array.isArray(p.notes)
  const out = {
    id: Number(p.id),
    present, fields,
    notesPresent,
    notesLen: notesPresent ? p.notes.length : 0,
    notesHash: notesHash(p.notes),
  }
  out.stateHash = stateHashOf(out)
  return out
}
function stateHashOf(rp) {
  return shortHash(stableStringify({
    id: rp.id, present: rp.present, fields: rp.fields,
    notesPresent: !!rp.notesPresent, notesLen: rp.notesLen || 0, notesHash: rp.notesHash || notesHash([]),
  }))
}
function restoreFromPoint(p, rp) {
  for (const k of RESTORE_FIELDS) {
    if (rp.present && rp.present[k]) p[k] = clone(rp.fields[k])
    else delete p[k]
  }
  if (rp.notesPresent) {
    if (!Array.isArray(p.notes)) p.notes = []
    p.notes = p.notes.slice(0, rp.notesLen || 0)
  } else if (Array.isArray(p.notes) && (rp.notesLen || 0) === 0) {
    delete p.notes
  }
}

function compactPlanForOp(plan) {
  return {
    action: plan.action,
    subtype: plan.subtype,
    reason: plan.reason,
    targetIds: plan.targetIds || [],
    requiresReview: !!plan.requiresReview,
    confidence: plan.confidence,
    duplicate: plan.duplicate || null,
    invalidSupersedes: !!plan.invalidSupersedes,
    gate: plan.gate ? { ...plan.gate } : null,
    grounding: compactGrounding(plan.grounding),
  }
}

/**
 * 把一次「已写成功」的动作做成账本记录（不含 prevHash/hash）。
 * beforeData/afterData：写入前后 data 对象（用于快照旧卡/新卡；不存正文）。
 */
export function buildOpRecord({
  plan, sea = 'main', source, actor = 'model', newId = null,
  beforeData = null, afterData = null, targetIds = null, edgesAdded = [],
  now = Date.now(), extra = null,
} = {}) {
  const p = plan || {}
  const tids = (Array.isArray(targetIds) ? targetIds : (p.targetIds || [])).map(Number).filter((x) => Number.isFinite(x) && x > 0)
  const beforeCards = []
  const afterCards = []
  if (beforeData && Array.isArray(beforeData.points)) {
    for (const id of tids) {
      const q = beforeData.points.find((x) => Number(x.id) === Number(id))
      if (q) beforeCards.push(captureRestorePoint(q))
    }
  }
  if (afterData && Array.isArray(afterData.points)) {
    for (const id of tids) {
      const q = afterData.points.find((x) => Number(x.id) === Number(id))
      if (q) afterCards.push(captureRestorePoint(q))
    }
  }
  const sourceName = String(source || p.source || 'model')
  const rec = {
    v: OPS_VERSION, ts: Number(now) || Date.now(), sea: String(sea),
    source: sourceName,
    actor: String(actor || (sourceName === 'autoextract' ? 'auto' : sourceName === 'user' ? 'user' : 'model')),
    action: p.action || 'ADD', subtype: p.subtype || '', reason: p.reason || '',
    targetIds: tids, newId: newId == null ? null : Number(newId),
    supersedes: (p.duplicate ? [] : (p.grounding && p.grounding.evidenceRef && p.action === 'UPDATE' ? tids : [])),
    requiresReview: !!p.requiresReview,
    titleHash: extra && extra.titleHash ? extra.titleHash : null,
    textHash: extra && extra.textHash ? extra.textHash : null,
    evidence: (() => {
      const e = p.grounding && p.grounding.evidenceRef
      if (!e) return null
      return { file: e.file || null, line: e.line || null, who: e.who || null, attribution: e.attribution || null, rawHash: e.rawHash || null, quoteHash: e.quoteHash || null, quoteLen: String(e.quote || '').length, userBacked: !!e.userBacked }
    })(),
    grounding: compactGrounding(p.grounding),
    gate: p.gate ? { ...p.gate } : null,
    before: { cards: beforeCards, newCard: newId != null && beforeData && Array.isArray(beforeData.points) ? (() => { const q = beforeData.points.find((x) => Number(x.id) === Number(newId)); return q ? captureRestorePoint(q) : null })() : null },
    after: {
      cards: afterCards,
      newCard: newId != null && afterData && Array.isArray(afterData.points) ? (() => { const q = afterData.points.find((x) => Number(x.id) === Number(newId)); return q ? captureRestorePoint(q) : null })() : null,
      edgesAdded: (Array.isArray(edgesAdded) ? edgesAdded : []).map((e) => clone(e)),
    },
    state: 'applied',
  }
  if (extra && typeof extra === 'object') {
    if (extra.notesAddedHash) rec.after.notesAddedHash = extra.notesAddedHash
  }
  return rec
}

/**
 * 在 data 对象上执行撤销（纯内存；不读写盘；不删 raw；不删卡，只标 dead）。
 * 撤销前校验当前状态是否仍等于 op.after；不等（后来又被改过）→ 拒绝，除非 force。
 */
export function undoOpOnData(data, op, opts = {}) {
  if (!data || !Array.isArray(data.points) || !Array.isArray(data.edges)) return { ok: false, error: 'bad-data' }
  if (!op || typeof op !== 'object') return { ok: false, error: 'bad-op' }
  if (op.action === 'NOOP') return { ok: true, changed: [], skipped: 'noop', markedDead: null, removedEdges: 0 }
  if (op.action !== 'ADD' && op.action !== 'UPDATE') return { ok: false, error: 'not-undoable:' + op.action }
  const now = Number(opts.now) || Date.now()
  const force = opts.force === true
  const byId = new Map(data.points.map((p) => [Number(p.id), p]))
  const conflicts = []
  const newId = op.newId == null ? null : Number(op.newId)
  const afterNew = op.after && op.after.newCard ? op.after.newCard : null
  const beforeNew = op.before && op.before.newCard ? op.before.newCard : null
  let newCard = null
  if (newId != null) {
    newCard = byId.get(newId) || null
    if (!newCard) conflicts.push({ id: newId, why: 'new-card-missing' })
    else if (newCard.dead && !(force)) conflicts.push({ id: newId, why: 'new-card-already-dead' })
    else if (afterNew && captureRestorePoint(newCard).stateHash !== afterNew.stateHash && !force) conflicts.push({ id: newId, why: 'new-card-changed' })
  }
  const targetIds = (op.before && Array.isArray(op.before.cards) ? op.before.cards : []).map((c) => Number(c.id))
  const afterTargets = new Map((op.after && Array.isArray(op.after.cards) ? op.after.cards : []).map((c) => [Number(c.id), c]))
  for (const id of targetIds) {
    const cur = byId.get(id)
    if (!cur) { conflicts.push({ id, why: 'target-missing' }); continue }
    const at = afterTargets.get(id)
    if (at && captureRestorePoint(cur).stateHash !== at.stateHash && !force) conflicts.push({ id, why: 'target-changed' })
  }
  if (conflicts.length && !force) return { ok: false, error: 'state-conflict', conflicts }
  const changed = []
  // 1) 撤掉本次新增的边（只按 op 记录精确匹配；找不到就跳过）
  let removedEdges = 0
  const added = (op.after && Array.isArray(op.after.edgesAdded)) ? op.after.edgesAdded : []
  if (added.length) {
    const keys = new Set(added.map((e) => stableStringify(e)))
    const kept = []
    for (const e of data.edges) {
      if (keys.has(stableStringify(e))) { removedEdges++; continue }
      kept.push(e)
    }
    data.edges = kept
  }
  // 2) 恢复旧卡（UPDATE）；ADD 没有旧卡
  for (const rp of (op.before && Array.isArray(op.before.cards) ? op.before.cards : [])) {
    const cur = byId.get(Number(rp.id))
    if (!cur) continue
    restoreFromPoint(cur, rp)
    changed.push({ id: Number(rp.id), restored: true })
  }
  // 3) 新卡只标 dead，不删（不删旧文/不删 raw）；ADD/UPDATE 都适用
  let markedDead = null
  if (newCard) {
    newCard.dead = true
    newCard.deadAt = now
    newCard.deadWhy = 'write-ops-undo:' + String(op.opId || '')
    markedDead = Number(newCard.id)
    changed.push({ id: Number(newCard.id), markedDead: true })
  }
  return { ok: true, changed, conflicts: force ? conflicts : [], markedDead, removedEdges, skipped: null }
}

/**
 * 按 opId 回滚。默认 dryRun（只验算不写盘）；apply:true 才写 data.json 并追加 UNDO 审计账。
 * 只动 data.json + state/write-ops/<sea>.jsonl；raw 一个字节都不动；不删卡，只标 dead。
 */
export function rollbackOp({ root, sea = 'main', opId, apply = false, allowLive = false, force = false, now = Date.now() } = {}) {
  try {
    if (!isSafeSea(sea)) return { ok: false, error: 'bad-sea' }
    const r = resolveOpsRoot(root)
    if (!opId) return { ok: false, error: 'missing-opId' }
    if (apply && isLiveRoot(r) && allowLive !== true) return { ok: false, error: 'live-root-guard' }
    const ops = readOps(r, sea)
    const op = ops.find((x) => String(x.opId) === String(opId))
    if (!op) return { ok: false, error: 'op-not-found' }
    if (op.action === 'UNDO') return { ok: false, error: 'cannot-undo-undo' }
    const undone = undoneOpIds(ops)
    if (undone.has(String(opId))) return { ok: false, error: 'already-undone' }
    const dataPath = join(r, 'seas', sea, 'data.json')
    if (!existsSync(dataPath)) return { ok: false, error: 'data-missing' }
    const data = JSON.parse(readFileSync(dataPath, 'utf8'))
    const res = undoOpOnData(data, op, { now, force })
    if (!res.ok) return { ok: false, error: res.error, conflicts: res.conflicts || [] }
    const undoRec = {
      action: 'UNDO', undoOf: String(opId), undoOfHash: String(op.hash || ''),
      source: 'write-ops', actor: 'user', reason: '按操作 id 回滚：' + String(opId),
      targetIds: (op.targetIds || []).map(Number), newId: op.newId == null ? null : Number(op.newId),
      changed: res.changed, removedEdges: res.removedEdges || 0, markedDead: res.markedDead || null,
      state: 'applied', dryRun: false,
    }
    if (!apply) {
      return {
        ok: true, dryRun: true, opId: String(opId), action: op.action, source: op.source || null,
        wouldChange: res.changed, wouldRemoveEdges: res.removedEdges || 0, markedDead: res.markedDead || null,
        undoRecord: undoRec, dataPath, rawTouched: false,
      }
    }
    // 写前备份 data.json；再临时文件原子替换
    const ts = new Date(Number(now) || Date.now()).toISOString().replace(/[:.]/g, '-')
    const bak = dataPath + '.bak-write-ops-' + ts
    try { copyFileSync(dataPath, bak) } catch {}
    const tmp = dataPath + '.tmp-write-ops-' + process.pid + '-' + Date.now()
    writeFileSync(tmp, JSON.stringify(data, null, 1), 'utf8')
    renameSync(tmp, dataPath)
    const ap = appendOp(r, sea, undoRec, { allowLive: allowLive === true, now })
    if (!ap.ok) return { ok: false, error: 'undo-applied-but-ledger-failed:' + ap.error, backup: bak }
    return {
      ok: true, dryRun: false, opId: String(opId), action: op.action, undoOpId: ap.op.opId,
      changed: res.changed, removedEdges: res.removedEdges || 0, markedDead: res.markedDead || null,
      backup: bak, ledger: ap.file, dataPath, rawTouched: false,
    }
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) }
  }
}

export function statsOps(root, sea = 'main') {
  const ops = readOps(root, sea)
  const byAction = {}, bySource = {}, byGate = {}
  for (const op of ops) {
    if (!op) continue
    byAction[op.action || '?'] = (byAction[op.action || '?'] || 0) + 1
    bySource[op.source || '?'] = (bySource[op.source || '?'] || 0) + 1
    const d = op.gate && op.gate.decision ? op.gate.decision : (op.action === 'UNDO' ? 'undo' : '?')
    byGate[d] = (byGate[d] || 0) + 1
  }
  return { count: ops.length, byAction, bySource, byGate, undone: [...undoneOpIds(ops)], verify: verifyOps(root, sea) }
}

/** 给账本/报告用的摘要 hash（不存正文）。 */
export function fingerprintCandidate(c) {
  const x = c && typeof c === 'object' ? c : {}
  return {
    titleHash: shortHash(normText(x.title), 16),
    textHash: shortHash(normText(x.text), 16),
    len: String(x.text || '').length,
  }
}
