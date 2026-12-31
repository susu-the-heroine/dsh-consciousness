/**
 * 沉底前自查（我们自己的，不是抄别人的梦境整合）
 * ==========================================
 *
 * 起因：夜深了、没人说话，人会在睡前把当天的事过一遍——
 * 不是编新故事，是把"快要掉下去但还值钱"的那几件再掂一掂。
 *
 * 这里的规矩，跟"被想起一次"故意分开：
 *   · 想起了（reinforcePoint）= 真的碰过：lastSeen、recallCount、arousal 都变
 *   · 沉底前自查 = 没碰过任何人：**只把 strength 抬一半**，
 *     lastSeen / recallCount / arousal 一个都不许动。
 *   否则记忆会"自欺"：明明没人提，它却以为被想起来了。
 *
 * 挑谁：正在淡、但还没淡完、而且值钱的那几条。
 *   太亮的不需要（还好好的），太暗的别硬救（那就是该沉了）。
 *
 * 2026-12-28 E6「休眠巩固 v1」：
 *   离线批次，把近重复/冲突/待复核的账算成**提案**，默认 dry-run；
 *   不删卡、不改旧句、不调模型、不联网。只写 state/consolidate/<海>.jsonl。
 *   审批/执行器（真正把备注/别名写回主卡）不在 v1 里——这里只出提案。
 */
import { createHash, randomBytes } from 'node:crypto'
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, statSync, writeSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { growStability, initialDifficulty, retrievability, MIN_STABILITY } from '../assets/retention.js'
import { rawDecayOf } from './decay.js'
import { isSetting, forgettable } from './kinds.js'
import { bigramsOf } from './dup.js'
import { conflictBetween } from './contradict.js'
import { reviewEvidence } from './review.js'
import { pinsFileFor } from './hottext.js'
import { isSafeSeaName, layoutFor, readJsonl, appendJsonl, writeJsonAtomic } from './fusion-root.js'

/** 安静多久算"静下来"（毫秒）。2 小时。 */
export const QUIET_MS = 2 * 3600 * 1000

const BRIGHT_ABOVE = 0.62   // 比这亮：不需要掂
const DIM_BELOW = 0.12      // 比这暗：该沉了，别硬救
const MIN_IMP = 0.5

/**
 * 挑出这一轮该掂的。
 * @returns {{pick: object[], reason: object}}
 */
export function pickForReview(data, now = Date.now()) {
  const pts = (data && data.points) || []
  const pick = []
  let skipSetting = 0, skipBright = 0, skipDim = 0, skipCheap = 0

  for (const p of pts) {
    if (!p || p.dead || p.archived) continue
    if (!forgettable(p) || isSetting(p) || p.gold) { skipSetting++; continue }
    if (p.validUntil) { skipSetting++; continue }
    const r = rawDecayOf(p, now)
    if (r > BRIGHT_ABOVE) { skipBright++; continue }
    if (r < DIM_BELOW) { skipDim++; continue }
    const imp = Number(p.imp) || 0
    const hits = Number(p.recallCount) || 0
    if (imp < MIN_IMP && hits < 2) { skipCheap++; continue }
    pick.push({ p, r })
  }

  // 越淡、越值钱，越该先掂
  pick.sort((a, b) => (a.r * (1 - (Number(a.p.imp) || 0))) - (b.r * (1 - (Number(b.p.imp) || 0))))

  return {
    pick: pick.map((x) => ({ point: x.p, r: Number(x.r.toFixed(3)) })),
    reason: { skipSetting, skipBright, skipDim, skipCheap, total: pts.length },
  }
}

/**
 * 掂一遍：只涨 strength 的一半，别的都不动。
 * @param {object[]} picks  pickForReview().pick
 * @param {number} cap 一次最多掂几条
 */
export function reviewPoints(picks, { cap = 12, now = Date.now() } = {}) {
  const done = []
  for (const { point: p, r } of picks.slice(0, cap)) {
    const a = typeof p.arousal === 'number' ? p.arousal : 5
    const s0 = Math.max(MIN_STABILITY, Number(p.strength) || (30 + a * 6))
    const d = Number(p.difficulty)
    const diff = Number.isFinite(d) ? d : initialDifficulty({ importance: Number(p.imp) || 0.5 })
    const grown = growStability(s0, diff, Math.max(0.01, Math.min(1, r)))

    // 只取增长量的一半：这是"掂了掂"，不是"想起来"
    p.strength = Math.round((s0 + (grown - s0) * 0.5) * 100) / 100  // 强度只留两位小数：浮点尾巴会让镜像比对永远差一点
    p.reviewedAt = now
    p.reviewCount = (Number(p.reviewCount) || 0) + 1
    done.push({ id: p.id, from: Number(s0.toFixed(1)), to: Number(p.strength.toFixed(1)), r })
  }
  return done
}

/**
 * 一整轮：挑 + 掂 + 记账。dry=true 只看不写。
 */
export function consolidate(data, { dry = false, cap = 12, now = Date.now() } = {}) {
  const { pick, reason } = pickForReview(data, now)
  if (dry) {
    return {
      dry: true,
      would: pick.slice(0, cap).length,
      total: pick.length,
      reason,
      sample: pick.slice(0, 5).map((x) => ({ id: x.point.id, title: String(x.point.title || '').slice(0, 18), r: x.r, imp: x.point.imp })),
    }
  }
  const done = reviewPoints(pick, { cap, now })
  if (!data.meta) data.meta = {}
  data.meta.lastConsolidate = now
  if (!Array.isArray(data.meta.consolidations)) data.meta.consolidations = []
  data.meta.consolidations.push({ at: now, n: done.length, ids: done.map((d) => d.id) })
  if (data.meta.consolidations.length > 50) data.meta.consolidations = data.meta.consolidations.slice(-50)
  return { n: done.length, reason, done }
}

/**
 * 现在该不该跑：安静够久，且这一轮安静还没跑过。
 */
export function shouldReview(data, lastActiveAt, now = Date.now()) {
  const last = Math.max(Number(lastActiveAt) || 0, Number(data?.meta?.lastConsolidate) || 0)
  if (!last) return false
  return now - last >= QUIET_MS
}

// ============================================================================
// 2026-12-28 E6 · 休眠巩固 v1（sleep-consolidate）
// ============================================================================

/** 休眠巩固默认参数；阈值都可配。 */
export const SLEEP_DEFAULTS = Object.freeze({
  // 近重复综合分：0.82*(0.62*Jaccard + 0.38*containment) + 0.11*实体重合 + 0.07*同日 + 标题项
  // 标题项 = 0.08*titleJaccard - 0.05：标题像加分；标题完全不像但正文靠模板重合的，扣分（防模板误并）。
  threshold: 0.60,
  maxPairs: 200,          // 最多保留多少对（唯一匹配）
  maxCandidates: 12,      // 每张卡最多精算多少个候选
  minSharedBigrams: 2,    // 候选门槛：至少共享 2 个非热二字组
  postFraction: 0.08,     // 热二字组上限 = max(40, N*0.08)
  entityPostFraction: 0.12,
  limit: 200,             // 每类提案上限（可被 --limit 覆盖）
  neighborLimit: 5,
  reviewLimit: 200,
  conflictLimit: 200,
  ttlDays: 14,
})

/** 自动提案（autowriters tick）默认值；环境变量可覆盖（见 sleepFlags）。 */
export const SLEEP_AUTO = Object.freeze({
  everyMs: 24 * 3600 * 1000,   // 每海每 24h 最多自动跑一次
  limit: 5,                    // 每类（merge/conflict/review）每次最多新增 5 条
  budgetMs: 2000,              // 单海预算 ≤2s（超预算提前收尾，不阻塞在线）
  quietMs: 0,                  // 安静窗口：>0 时最近这么久内有活动就跳过（默认关）
})

const _sha1 = (s) => createHash('sha1').update(String(s)).digest('hex')
const _clip = (s, n = 120) => {
  const t = String(s == null ? '' : s)
  return t.length > n ? t.slice(0, n) + '…' : t
}

/** 旧句指纹：id + 标题 + 正文 + 证据指针。任何一条被改都会变。 */
export function contentHash(points) {
  const h = createHash('sha256')
  const list = (Array.isArray(points) ? points : []).filter(Boolean).slice().sort((a, b) => Number(a.id) - Number(b.id))
  for (const p of list) {
    h.update(JSON.stringify({
      id: Number(p.id),
      title: String(p.title || ''),
      text: String(p.text || ''),
      ref: p.evidenceRef ? [String(p.evidenceRef.file || ''), Number(p.evidenceRef.line) || 0] : null,
      refs: Array.isArray(p.evidenceRefs) ? p.evidenceRefs.map((r) => [String((r && r.file) || ''), Number(r && r.line) || 0]) : null,
    }))
    h.update('\n')
  }
  return h.digest('hex')
}

/** 读本海 pins（显式 root 才读；没给 root 就不读 HOME，避免测试串 live）。 */
export function sleepPins(root, sea = 'main') {
  const out = new Set()
  if (!root) return out
  try {
    const f = pinsFileFor({ sea, root })
    if (f && existsSync(f)) {
      const j = JSON.parse(readFileSync(f, 'utf8').replace(/^\uFEFF/, ''))
      for (const x of (j && j.pins) || []) { const id = Number(x && x.id); if (Number.isFinite(id)) out.add(id) }
    }
  } catch {}
  return out
}

/** 允许合并提案的排除原因；空数组 = 可以进近重复检测。 */
export function mergeProtectedReasons(p, pins = null) {
  if (!p || typeof p !== 'object') return ['invalid']
  const out = []
  if (p.rule === true || p.kind === 'taboo') out.push('rule')
  if (p.kind === 'promise') out.push('promise')
  if (p.kind === 'profile' || p.kind === 'self' || p.kind === 'state') out.push('profile')
  if (p.kind === 'setting' || p.layer === 'core' || p.factKey) out.push('setting')
  if ((Array.isArray(p.evidenceRefs) && p.evidenceRefs.length > 0) || p.cardType === 'evidence' || p.cardType === 'evidence_chain') out.push('evidence')
  if (p.pinned === true || (pins && pins.has(Number(p.id)))) out.push('pinned')
  if (p.gold === true) out.push('gold')
  return [...new Set(out)]
}

function _alive(p) {
  return !!p && !p.dead && !p.archived
}

function _dayOf(p) {
  const t = Number(p.eventAt || p.born || 0)
  if (!t) return ''
  const d = new Date(t)
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
}

function _entitySet(p) {
  const out = new Set()
  for (const e of (Array.isArray(p.entities) ? p.entities : [])) {
    const s = String(e || '').trim().toLowerCase()
    if (s) out.add(s)
  }
  return out
}

function _jacSets(a, b) {
  if (!a || !b || !a.size || !b.size) return 0
  let inter = 0
  const [small, big] = a.size <= b.size ? [a, b] : [b, a]
  for (const x of small) if (big.has(x)) inter++
  return inter / (a.size + b.size - inter)
}

function _cardBrief(p, { withText = true } = {}) {
  const o = {
    id: Number(p.id),
    title: _clip(p.title, 60),
    kind: String(p.kind || ''),
    born: Number(p.born) || 0,
    imp: Number(p.imp) || 0,
    entities: (Array.isArray(p.entities) ? p.entities : []).map((x) => String(x || '').slice(0, 24)).slice(0, 8),
  }
  if (withText) o.text = _clip(p.text, 140)
  return o
}

/**
 * 数字集合：两边实质数字不一致（如 0.1.5 vs 0.1.4）不能合并，那属于改口/两说。
 * 日期/时间是时间锚，不算“实质数字”——同一事实写在不同日期应当还能合并（E1 的教训）。
 */
function _numSet(p) {
  const s = (String((p && p.title) || '') + ' ' + String((p && p.text) || ''))
    .replace(/\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}日?/g, ' ')
    .replace(/\d{1,2}月\d{1,2}日/g, ' ')
    .replace(/\d{4}年/g, ' ')
    .replace(/\d{1,2}[:：]\d{2}(?::\d{2})?/g, ' ')
    .replace(/\d{1,2}月/g, ' ')
  return [...new Set(s.match(/\d+(?:\.\d+)?/g) || [])].sort()
}

function _pickPrimary(a, b) {
  // 主卡留更完整的那张：正文长 → 重要度高 → 被想起多 → 更早 → id 小。
  const keys = (p) => [String(p.text || '').length, Number(p.imp) || 0, Number(p.recallCount) || 0, -(Number(p.born) || 0), -Number(p.id)]
  const ka = keys(a), kb = keys(b)
  for (let i = 0; i < ka.length; i++) {
    if (ka[i] !== kb[i]) return ka[i] > kb[i] ? [a, b] : [b, a]
  }
  return Number(a.id) <= Number(b.id) ? [a, b] : [b, a]
}

/**
 * 近重复候选（供 sleepConsolidate 用，也可单独测）。
 * 纯确定性、无模型：二字组倒排 → 候选 → 综合分（Jaccard + containment，均按 IDF 降模板权重；
 * 再叠共享实体、同日、标题相似；两边实质性数字不同直接排除）。
 * 不读文件、不写盘。
 */
export function findNearDuplicatePairs(data, opts = {}) {
  const o = { ...SLEEP_DEFAULTS, ...(opts || {}) }
  const points = (data && Array.isArray(data.points)) ? data.points : []
  const pins = o.pins instanceof Set ? o.pins : new Set(Array.isArray(o.pins) ? o.pins.map(Number) : [])
  const byId = new Map(points.map((p) => [Number(p && p.id), p]))
  const alive = points.filter(_alive)

  // 先找冲突卡：有 conflictWith 且对方还活着 → 先不进合并，交给冲突体检。
  const conflictIds = new Set()
  for (const p of alive) {
    for (const c of (Array.isArray(p.conflictWith) ? p.conflictWith : [])) {
      const id = Number(c && c.id ? c.id : c)
      const q = byId.get(id)
      if (q && _alive(q)) { conflictIds.add(Number(p.id)); conflictIds.add(id) }
    }
  }

  const skip = { inactive: 0, chain: 0, needsReview: 0, open: 0, conflict: 0, protected: {} }
  for (const p of points) {
    if (!p) continue
    if (!_alive(p)) { skip.inactive++; continue }
    if (p.mergedInto || p.mergedFrom || p.supersededBy || p.validUntil) { skip.chain++; continue }
  }

  const entries = []
  for (const p of alive) {
    if (p.mergedInto || p.mergedFrom || p.supersededBy || p.validUntil) { continue }
    const reasons = mergeProtectedReasons(p, pins)
    if (reasons.length) {
      for (const r of reasons) skip.protected[r] = (skip.protected[r] || 0) + 1
      continue
    }
    if (p.needsReview) { skip.needsReview++; continue }
    if (p.open === true) { skip.open++; continue }
    if (conflictIds.has(Number(p.id))) { skip.conflict++; continue }
    const g = bigramsOf(String(p.title || '') + ' ' + String(p.text || ''))
    if (g.size < 4) { continue }
    entries.push({ p, id: Number(p.id), g, tg: bigramsOf(String(p.title || '')), ent: _entitySet(p), day: _dayOf(p), nums: _numSet(p) })
  }
  const n = entries.length
  if (n < 2) return { pairs: [], rawPairs: 0, eligible: n, skip, rejected: { numberMismatch: 0 }, budgetHit: false }

  const maxPost = Math.max(40, Math.ceil(n * Number(o.postFraction) || 40))
  const maxEnt = Math.max(30, Math.ceil(n * Number(o.entityPostFraction) || 30))
  const post = new Map()
  const df = new Map()   // 二字组文档频率：模板/口头禅权低，专名/细节权高
  for (let i = 0; i < n; i++) {
    for (const x of entries[i].g) {
      df.set(x, (df.get(x) || 0) + 1)
      let a = post.get(x)
      if (!a) { a = []; post.set(x, a) }
      if (a.length <= maxPost) a.push(i)   // 多存 1 个用来识别“热词”
    }
  }
  const wCache = new Map()
  const wOf = (x) => {
    let w = wCache.get(x)
    if (w === undefined) {
      const d = df.get(x) || 1
      w = Math.pow(Math.log(1 + n / (1 + d)), 2)   // df=1 约 (ln(n/2))²，df=n/10 约 (ln 9)²，差 ~12 倍
      wCache.set(x, w)
    }
    return w
  }
  for (const e of entries) {
    let tot = 0
    for (const x of e.g) tot += wOf(x)
    e.wTotal = tot || 1
  }
  const entPost = new Map()
  for (let i = 0; i < n; i++) {
    for (const x of entries[i].ent) {
      let a = entPost.get(x)
      if (!a) { a = []; entPost.set(x, a) }
      if (a.length <= maxEnt) a.push(i)
    }
  }

  const nShared = new Int32Array(n)
  const nEnt = new Int32Array(n)
  const stamp = new Int32Array(n)
  const touched = []
  const threshold = Number(o.threshold)
  const minShared = Number(o.minSharedBigrams) || 2
  const maxCand = Math.max(1, Number(o.maxCandidates) || 12)
  const raw = []
  let numRejected = 0
  const deadline = Number(o.deadline) > 0 ? Number(o.deadline) : 0
  let budgetHit = false

  for (let i = 0; i < n; i++) {
    // 大库保护：到预算就停，已算出的候选照常出提案（不阻塞在线）。
    if (deadline && (i & 7) === 0 && Date.now() > deadline) { budgetHit = true; break }
    const a = entries[i]
    touched.length = 0
    for (const x of a.g) {
      const arr = post.get(x)
      if (!arr || arr.length > maxPost) continue
      for (const j of arr) {
        if (j <= i) continue
        if (stamp[j] !== i + 1) { stamp[j] = i + 1; touched.push(j) }
        nShared[j]++
      }
    }
    for (const x of a.ent) {
      const arr = entPost.get(x)
      if (!arr || arr.length > maxEnt) continue
      for (const j of arr) {
        if (j <= i) continue
        if (stamp[j] !== i + 1) { stamp[j] = i + 1; touched.push(j) }
        nEnt[j]++
      }
    }
    const cands = []
    for (const j of touched) {
      const sh = nShared[j], se = nEnt[j]
      nShared[j] = 0; nEnt[j] = 0
      if (!(sh >= minShared || (sh >= 1 && se >= 1) || se >= 2)) continue
      const b = entries[j]
      // 精算：候选少，直接算准确交集（热词不影响）；再算 IDF 加权相似，压掉模板重合。
      let inter = 0
      let wShared = 0
      const small = a.g.size <= b.g.size ? a.g : b.g
      const big = a.g.size <= b.g.size ? b.g : a.g
      for (const x of small) if (big.has(x)) { inter++; wShared += wOf(x) }
      const union = a.g.size + b.g.size - inter
      const jac = union > 0 ? inter / union : 0
      const minSize = Math.min(a.g.size, b.g.size)
      const overlap = minSize > 0 ? inter / minSize : 0
      const wUnion = Math.max(1e-9, a.wTotal + b.wTotal - wShared)
      const wJac = wShared / wUnion
      const wMin = Math.min(a.wTotal, b.wTotal)
      const wOverlap = wMin > 0 ? Math.min(1, wShared / wMin) : 0
      const idfRaw = o.idfMix == null || o.idfMix === '' ? 0.7 : Number(o.idfMix)
      const idfMix = Number.isFinite(idfRaw) ? Math.max(0, Math.min(1, idfRaw)) : 0.7
      const jacEff = (1 - idfMix) * jac + idfMix * wJac
      const overlapEff = (1 - idfMix) * overlap + idfMix * wOverlap
      let sharedEnt = 0
      const es = a.ent.size <= b.ent.size ? a.ent : b.ent
      const eb = a.ent.size <= b.ent.size ? b.ent : a.ent
      for (const x of es) if (eb.has(x)) sharedEnt++
      const entMin = Math.min(a.ent.size, b.ent.size)
      const entRatio = entMin > 0 ? Math.min(1, sharedEnt / entMin) : 0
      const sameDay = a.day && a.day === b.day ? 1 : 0
      const titleJ = _jacSets(a.tg, b.tg)
      // 两边都写了数字且不一样 → 是改口/两说，不合并（交给冲突体检）。
      if (a.nums.length && b.nums.length && a.nums.join(',') !== b.nums.join(',')) { numRejected++; continue }
      const score = 0.82 * (0.62 * jacEff + 0.38 * overlapEff) + 0.11 * entRatio + 0.07 * sameDay + (0.08 * titleJ - 0.05)
      if (score >= threshold) {
        cands.push({ j, score, jac: jacEff, overlap: overlapEff, rawJaccard: jac, rawContainment: overlap, weightJaccard: wJac, titleJ, sharedEnt, sameDay, sharedBigrams: inter })
      }
    }
    if (!cands.length) continue
    cands.sort((x, y) => y.score - x.score || entries[x.j].id - entries[y.j].id)
    for (const c of cands.slice(0, maxCand)) raw.push({ a, b: entries[c.j], ...c })
  }

  raw.sort((x, y) => y.score - x.score || x.a.id - y.a.id || x.b.id - y.b.id)
  // 唯一匹配：每张卡本轮最多进一对，避免链式误并。
  const used = new Set()
  const pairs = []
  for (const r of raw) {
    if (used.has(r.a.id) || used.has(r.b.id)) continue
    used.add(r.a.id); used.add(r.b.id)
    const [primary, secondary] = _pickPrimary(r.a.p, r.b.p)
    pairs.push({
      primary, secondary,
      score: Number(r.score.toFixed(4)),
      jaccard: Number(r.jac.toFixed(4)),
      containment: Number(r.overlap.toFixed(4)),
      rawJaccard: Number(r.rawJaccard.toFixed(4)),
      rawContainment: Number(r.rawContainment.toFixed(4)),
      weightJaccard: Number(r.weightJaccard.toFixed(4)),
      titleJaccard: Number(r.titleJ.toFixed(4)),
      sharedBigrams: r.sharedBigrams,
      sharedEntities: r.sharedEnt,
      sameDay: !!r.sameDay,
      dateKey: r.sameDay ? r.a.day : '',
      reasons: [
        r.sharedBigrams >= 2 ? 'bigram' : '',
        r.sharedEnt >= 1 ? 'entity' : '',
        r.sameDay ? 'date' : '',
      ].filter(Boolean),
    })
    if (pairs.length >= Math.max(1, Number(o.maxPairs) || 200)) break
  }
  return { pairs, rawPairs: raw.length, eligible: n, skip, rejected: { numberMismatch: numRejected }, budgetHit }
}

function _mergeProposal(pair, { sea, at, ttlMs, index }) {
  const { primary, secondary, score, jaccard: jac, containment, rawJaccard, rawContainment, weightJaccard, titleJaccard, sharedEntities, sameDay, dateKey, reasons, sharedBigrams } = pair
  const p = primary, q = secondary
  const alias = String(q.alias || q.title || '').trim().slice(0, 40)
  const note = `与 #${q.id}「${_clip(q.title || q.text, 30)}」是同一件事的两种说法（近重复分 ${score.toFixed(2)}，Jaccard ${jac.toFixed(2)}${sameDay ? '，同日' : ''}）；旧卡 #${q.id} 保留，原文不动。`
  return {
    type: 'proposal',
    id: `scp-m-${p.id}-${q.id}`,
    kind: 'merge',
    target: 'memory',
    sea,
    at,
    status: 'pending',
    dedupeKey: `merge:${p.id}:${q.id}`,
    basis: [{ cardId: Number(p.id) }, { cardId: Number(q.id) }],
    diff: {
      action: 'merge-note',
      primaryId: Number(p.id),
      secondaryId: Number(q.id),
      keepOriginal: true,
      keepSecondary: true,
      oldSentenceChanged: false,
      textTouched: false,
      primaryAppend: {
        notes: [{ t: Number(at) || Date.now(), text: note }],
        aliases: alias ? [alias] : [],
      },
      secondaryMark: { mergedInto: Number(p.id), keepText: true },
      note,
    },
    evidence: {
      score, jaccard: jac, containment, rawJaccard, rawContainment, weightJaccard, titleJaccard, sharedBigrams, sharedEntities, sameDay, dateKey, reasons,
      primary: _cardBrief(p),
      secondary: _cardBrief(q),
    },
    why: `近重复：综合分 ${score.toFixed(2)}（Jaccard ${jac.toFixed(2)}、包含度 ${containment.toFixed(2)}、IDF 加权 J ${(weightJaccard == null ? 0 : weightJaccard).toFixed(2)}、共享实体 ${sharedEntities}、${sameDay ? '同日' : '不同日'}）。建议主卡 #${p.id} 加备注/别名，旧卡 #${q.id} 保留原文。`,
    impact: { cards: 2, textTouched: false, deletes: 0, reversible: true, dedupeEstimate: 1 },
    autoApply: false,
  }
}

function _conflictProposal({ a, b, result, stale, source, sea, at }) {
  const lo = Math.min(Number(a.id), Number(b.id))
  const hi = Math.max(Number(a.id), Number(b.id))
  const [x, y] = Number(a.id) <= Number(b.id) ? [a, b] : [b, a]
  const subtype = stale ? 'stale-marker' : 'conflict'
  const prot = []
  for (const z of [x, y]) for (const r of mergeProtectedReasons(z, null)) if (!prot.includes(r)) prot.push(r)
  return {
    type: 'proposal',
    id: `scp-c-${lo}-${hi}`,
    kind: 'conflict',
    subtype,
    target: 'memory',
    sea,
    at,
    status: 'pending',
    dedupeKey: `${subtype}:${lo}:${hi}`,
    basis: [{ cardId: Number(x.id) }, { cardId: Number(y.id) }],
    diff: {
      action: stale ? 'clear-conflict-marker' : 'review-conflict',
      cardA: Number(x.id),
      cardB: Number(y.id),
      autoConclusion: false,
      cardsTouched: 0,
      oldSentenceChanged: false,
      note: stale
        ? '冲突标记与 v2 改口判定不一致（v2 可能漏判）：建议人工核对后 annotate 或摘标，不自动摘。'
        : '两说并存：建议人工 annotate（保留两说）或按改口 supersede；不自动选哪条对。',
    },
    evidence: {
      source,
      stale: !!stale,
      conflictKind: result.kind || 'none',
      strong: !!result.strong,
      why: String(result.why || ''),
      factKey: String(x.factKey || y.factKey || '') || null,
      rule: 'conflictBetween v2',
      protectedCards: prot,
      cardA: _cardBrief(x),
      cardB: _cardBrief(y),
    },
    why: stale
      ? `旧冲突标记复核：${result.why || 'v2 判定不构成冲突'}。v2 可能漏判（尤其长文本/更正），建议人工看两卡后 annotate 或摘标，不自动改。`
      : `冲突体检：${result.why || '同一事实两种说法'}。建议保留两说并人工 annotate/supersede，不自动结论。`,
    options: stale ? ['annotate', 'clear-marker', 'dismiss'] : ['annotate', 'supersede', 'dismiss'],
    suggested: 'annotate',
    autoConclusion: false,
    impact: { cards: 2, textTouched: false, deletes: 0, reversible: true },
    autoApply: false,
  }
}

function _reviewProposal(p, ev, { sea, at, ttlMs, fromExists = false }) {
  const nr = ev.needsReview || {}
  const fromId = Number(ev.fromId) || 0
  const h = _sha1(`${nr.at || 0}|${fromId}|${nr.reason || ''}`).slice(0, 4)
  const basis = [{ cardId: Number(p.id) }]
  // 来源卡已不在库时不写进 basis（basis 必须可解析）；证据里仍保留 fromId/from=null。
  if (fromId && fromExists) basis.push({ cardId: fromId })
  const id = `scp-r-${p.id}-${fromId || 0}-${h}`
  return {
    type: 'proposal',
    id,
    kind: 'review',
    target: 'memory',
    sea,
    at,
    status: 'pending',
    dedupeKey: `review:${p.id}:${fromId}:${nr.at || 0}:${nr.reason || ''}`,
    basis,
    diff: {
      action: 'review',
      cardId: Number(p.id),
      suggestedAction: ev.suggested,
      options: ev.options,
      autoConclusion: false,
      clearFlag: false,
      cardsTouched: 0,
      oldSentenceChanged: false,
    },
    evidence: ev,
    why: ev.why,
    suggested: ev.suggested,
    options: ev.options,
    autoConclusion: false,
    impact: { cards: 1, textTouched: false, deletes: 0, reversible: true },
    autoApply: false,
  }
}

/**
 * 算出本海这一轮的休眠巩固提案（纯内存，不写盘）。
 * 返回 { proposals, counts, skip, contentHash, ... }；proposals 分三类：
 *   merge（近重复合并提案，保留旧句）/ conflict（冲突/旧标记体检）/ review（待复核体检）。
 */
export function buildSleepProposals(data, opts = {}) {
  const o = { ...SLEEP_DEFAULTS, ...(opts || {}) }
  const sea = String(o.sea || 'main')
  const now = Number(o.now) || Date.now()
  const at = new Date(now).toISOString()
  const ttlMs = Number(o.ttlMs) > 0 ? Number(o.ttlMs) : o.ttlDays * 24 * 3600 * 1000
  const t0 = Date.now()
  const budgetMs = Number(o.budgetMs) > 0 ? Number(o.budgetMs) : 0
  const deadline = budgetMs ? t0 + Math.max(50, Math.floor(budgetMs * 0.85)) : 0
  let budgetHit = false
  const points = (data && Array.isArray(data.points)) ? data.points : []
  const byId = new Map(points.map((p) => [Number(p && p.id), p]))
  const alive = points.filter(_alive)
  const pins = o.pins instanceof Set ? o.pins : new Set(Array.isArray(o.pins) ? o.pins.map(Number) : [])
  const limit = Math.max(1, Number(o.limit) || 200)

  // ① 近重复 → 合并提案
  const nd = findNearDuplicatePairs(data, { ...o, pins, deadline })
  if (nd.budgetHit) budgetHit = true
  const mergePairs = nd.pairs.slice(0, Math.max(1, Math.min(Number(o.maxPairs) || 200, limit)))
  const mergeProposals = mergePairs.map((pair, i) => _mergeProposal(pair, { sea, at, ttlMs, index: i }))

  // ② 冲突 / 旧冲突标记体检
  const pairMap = new Map() // key -> { a, b, sources:Set }
  const conflictCandidates = new Set()
  for (const p of alive) {
    for (const c of (Array.isArray(p.conflictWith) ? p.conflictWith : [])) {
      const id = Number(c && c.id ? c.id : c)
      const q = byId.get(id)
      if (!q || !_alive(q) || Number(q.id) === Number(p.id)) continue
      const lo = Math.min(Number(p.id), id), hi = Math.max(Number(p.id), id)
      conflictCandidates.add(lo + '-' + hi)
      pairMap.set(lo + '-' + hi, { a: byId.get(lo), b: byId.get(hi), sources: new Set(['conflictWith']) })
    }
  }
  // 同一 factKey 还活着多版本（改口没标/漏标）——和 conflict.js 同口径
  const byKey = new Map()
  for (const p of alive) {
    const k = String(p.factKey || '').trim()
    if (!k || p.validUntil) continue
    if (!byKey.has(k)) byKey.set(k, [])
    byKey.get(k).push(p)
  }
  let factKeyGroups = 0
  let factKeyPairs = 0
  for (const [, list] of byKey) {
    if (list.length < 2) continue
    factKeyGroups++
    list.sort((x, y) => (Number(y.born) || 0) - (Number(x.born) || 0))
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const lo = Math.min(Number(list[i].id), Number(list[j].id))
        const hi = Math.max(Number(list[i].id), Number(list[j].id))
        factKeyPairs++
        const k = lo + '-' + hi
        if (!pairMap.has(k)) pairMap.set(k, { a: byId.get(lo), b: byId.get(hi), sources: new Set() })
        pairMap.get(k).sources.add('factKey')
      }
    }
  }
  const conflictProposals = []
  let confirmedConflicts = 0
  let staleMarkers = 0
  for (const k of [...pairMap.keys()].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))) {
    if (deadline && Date.now() > deadline) { budgetHit = true; break }
    const { a, b, sources } = pairMap.get(k)
    if (!a || !b) continue
    let result
    try { result = conflictBetween(a, b) } catch { continue }
    if (result && result.conflict) {
      confirmedConflicts++
      conflictProposals.push(_conflictProposal({ a, b, result, stale: false, source: [...sources].sort().join('+'), sea, at }))
    } else if (sources.has('conflictWith')) {
      staleMarkers++
      conflictProposals.push(_conflictProposal({ a, b, result: result || { kind: 'none', why: 'v2 判定不构成冲突' }, stale: true, source: [...sources].sort().join('+'), sea, at }))
    }
  }
  conflictProposals.sort((x, y) => x.id.localeCompare(y.id, 'en', { numeric: true }))
  const conflictOut = conflictProposals.slice(0, Math.max(1, Math.min(Number(o.conflictLimit) || limit, limit)))

  // ③ 待复核体检
  const reviewCards = alive.filter((p) => p.needsReview)
  const reviewAll = []
  for (const p of reviewCards) {
    if (deadline && Date.now() > deadline) { budgetHit = true; break }
    const ev = reviewEvidence(data, p, { neighborLimit: Number(o.neighborLimit) || 5 })
    if (!ev) continue
    // 证据里补一句 shared entities / raw 指针，方便人批或驳。
    reviewAll.push(_reviewProposal(p, ev, { sea, at, ttlMs, fromExists: !!(Number(ev.fromId) && byId.has(Number(ev.fromId))) }))
  }
  reviewAll.sort((x, y) => x.id.localeCompare(y.id, 'en', { numeric: true }))
  const reviewOut = reviewAll.slice(0, Math.max(1, Math.min(Number(o.reviewLimit) || limit, limit)))

  const proposals = [...mergeProposals, ...conflictOut, ...reviewOut]
  const batchId = 'scb-' + _sha1(proposals.map((x) => x.id).join(',')).slice(0, 12)

  const protectedCounts = {}
  for (const [k, v] of Object.entries(nd.skip.protected || {})) protectedCounts[k] = v
  const counts = {
    nearDupPairs: nd.pairs.length,
    rawNearDupPairs: nd.rawPairs,
    numberMismatchRejected: (nd.rejected && nd.rejected.numberMismatch) || 0,
    mergeCandidates: mergePairs.length,
    mergeProposals: mergeProposals.length,
    conflictPairs: pairMap.size,
    conflictsConfirmed: confirmedConflicts,
    staleConflictMarkers: staleMarkers,
    conflictProposals: conflictOut.length,
    factKeyGroups,
    factKeyPairs,
    reviewCandidates: reviewCards.length,
    reviewProposals: reviewOut.length,
    reviewHandledRate: reviewCards.length ? Number((reviewOut.length / reviewCards.length).toFixed(4)) : 1,
    totalProposals: proposals.length,
    dedupeEstimate: mergeProposals.length,
    budgetHit,
  }
  return {
    ok: true,
    version: 1,
    kind: 'sleep-consolidate',
    sea,
    at,
    batchId,
    proposals,
    counts,
    eligibleForMerge: nd.eligible,
    skip: nd.skip,
    protectedCounts,
    contentHash: contentHash(points),
    cards: { total: points.length, alive: alive.length },
    opts: {
      threshold: Number(o.threshold), maxPairs: Number(o.maxPairs), limit,
      reviewLimit: Number(o.reviewLimit), conflictLimit: Number(o.conflictLimit),
    },
  }
}

/**
 * 一整轮休眠巩固（纯内存、默认 dry-run）。不写文件；要落提案请调 applySleepProposals。
 */
export function sleepConsolidate(data, opts = {}) {
  const t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now()
  const built = buildSleepProposals(data, opts)
  const ms = ((typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now()) - t0
  return {
    ...built,
    root: opts.root ? resolve(String(opts.root)) : '',
    generatedAt: new Date(Number(opts.now) || Date.now()).toISOString(),
    elapsedMs: Number(ms.toFixed(1)),
    dryRun: opts.dryRun !== false,
  }
}

// ---------------------------- 提案账（按海独立） ----------------------------

export function sleepPaths(root, sea = 'main') {
  const s = String(sea || 'main')
  if (!isSafeSeaName(s)) throw new Error('非法海名：' + s)
  const r = resolve(String(root || ''))
  const dir = join(r, 'state', 'consolidate')
  return {
    root: r, sea: s, dir,
    ledger: join(dir, s + '.jsonl'),
    snapshots: join(dir, 'snapshots'),
    reports: join(dir, 'reports'),
    data: join(layoutFor(r, s).evidence, 'data.json'),
  }
}

export function readSleepLedger(root, sea = 'main') {
  try { return readJsonl(sleepPaths(root, sea).ledger) } catch { return [] }
}

/** 有效提案（按 id 取最后一条状态）：初始行 + 拒/回滚状态行折叠。 */
export function effectiveSleep(root, sea = 'main') {
  const rows = readSleepLedger(root, sea)
  const byId = new Map()
  const batches = new Map()
  const ops = new Map()
  for (const r of rows) {
    if (!r || typeof r !== 'object') continue
    if (r.type === 'batch') { if (r.batchId) batches.set(r.batchId, r); continue }
    if (r.type === 'op') { if (r.opId) ops.set(r.opId, { ...(ops.get(r.opId) || {}), ...r }); continue }
    if (!r.id) continue
    byId.set(r.id, { ...(byId.get(r.id) || {}), ...r })
  }
  const proposals = [...byId.values()].sort((a, b) => String(a.id).localeCompare(String(b.id), 'en', { numeric: true }))
  return { proposals, batches: [...batches.values()], ops: [...ops.values()], rows }
}

export function listSleepProposals(root, sea = 'main', { status } = {}) {
  const all = effectiveSleep(root, sea).proposals
  return status ? all.filter((p) => p.status === status) : all
}

/**
 * 写提案账（仅提案；不动 data.json、不动任何卡）。
 * 幂等：同 id / 同 dedupeKey 已存在（任何状态，含已拒/已回滚）→ 跳过，不复活。
 */
export function applySleepProposals(root, sea, proposals, { now = Date.now(), ttlDays = SLEEP_DEFAULTS.ttlDays, ttlMs = 0, sourceHash = '', source = 'sleep-consolidate' } = {}) {
  const s = String(sea || 'main')
  const pth = sleepPaths(root, s)
  const cur = effectiveSleep(root, s)
  const knownIds = new Set(cur.proposals.map((x) => x.id))
  const knownKeys = new Set(cur.proposals.map((x) => x.dedupeKey).filter(Boolean))
  const list = Array.isArray(proposals) ? proposals : []
  const fresh = []
  for (const x of list) {
    if (!x || !x.id) continue
    if (knownIds.has(x.id)) continue
    if (x.dedupeKey && knownKeys.has(x.dedupeKey)) continue
    knownIds.add(x.id)
    if (x.dedupeKey) knownKeys.add(x.dedupeKey)
    fresh.push(x)
  }
  const batchId = 'scb-' + _sha1(list.map((x) => x && x.id).filter(Boolean).join(',')).slice(0, 12)
  if (!fresh.length) {
    return { ok: true, added: 0, skipped: list.length, batchId, existed: cur.batches.some((b) => b.batchId === batchId), path: pth.ledger, total: cur.proposals.length }
  }
  const ms = Number(ttlMs) > 0 ? Number(ttlMs) : (Number(ttlDays) || SLEEP_DEFAULTS.ttlDays) * 24 * 3600 * 1000
  const atIso = new Date(now).toISOString()
  const expiresAt = new Date(now + ms).toISOString()
  for (const x of fresh) {
    appendJsonl(pth.ledger, { ...x, type: 'proposal', status: 'pending', batchId, at: x.at || atIso, expiresAt, source, appliedAt: atIso })
  }
  appendJsonl(pth.ledger, {
    type: 'batch', batchId, at: atIso, sea: s, added: fresh.length, offered: list.length,
    ids: fresh.map((x) => x.id), kinds: fresh.reduce((m, x) => { m[x.kind] = (m[x.kind] || 0) + 1; return m }, {}),
    sourceHash, source,
  })
  return {
    ok: true, added: fresh.length, skipped: list.length - fresh.length, batchId,
    existed: false, path: pth.ledger, total: cur.proposals.length + fresh.length, ids: fresh.map((x) => x.id),
  }
}

/** 拒提案（逐条；幂等）。只写状态行，不动卡。 */
export function rejectSleepProposals(root, sea, ids, { by = 'user', at = Date.now(), reason = '' } = {}) {
  const s = String(sea || 'main')
  const pth = sleepPaths(root, s)
  const cur = effectiveSleep(root, s)
  const want = (Array.isArray(ids) ? ids : [ids]).map((x) => String(x || '').trim()).filter(Boolean)
  const atIso = new Date(at instanceof Date ? at.getTime() : Number(at) || Date.now()).toISOString()
  const rejected = [], skipped = [], notFound = []
  for (const id of want) {
    const p = cur.proposals.find((x) => x.id === id)
    if (!p) { notFound.push(id); continue }
    if (p.status && p.status !== 'pending') { skipped.push(id); continue }
    appendJsonl(pth.ledger, { type: 'proposal', id, kind: p.kind, status: 'rejected', at: atIso, by, reason: String(reason || '').slice(0, 160), rejectedAt: atIso })
    rejected.push(id)
  }
  return { ok: notFound.length === 0, rejected, skipped, notFound, path: pth.ledger }
}

// ---------------------------- 人工批准合并执行器（approve→apply，可回滚） ----------------------------
//
// 只在「人明确点批准」后落卡；自动 tick / apply-proposals 都不调这里。
// 合并语义对齐库里既有的 mergedFrom/mergedInto（见真库 #15/#73、#56/#33）：
//   主卡：notes 追加（带 mergeOpId）、alias 追加以「、」分隔、mergedFrom 追加旧卡 id；
//   旧卡：dead=true + deadAt + mergedInto=主卡 id；title/text/evidence 原样不动，不删卡；
//   不删 raw、不写旧星图、不动其它海；写前出预览；写前快照 + op 行（操作者/时间/前后 hash/opId）。
// 状态机：pending → applied → rolled_back；pending → rejected / rolled_back；驳回/回滚后不可再批。

const MERGE_PRIMARY_KEYS = ['notes', 'alias', 'mergedFrom']
const MERGE_SECONDARY_KEYS = ['dead', 'deadAt', 'mergedInto']
const _sha256 = (buf) => createHash('sha256').update(buf).digest('hex')
const _nowMs = (at) => (at instanceof Date ? at.getTime() : (typeof at === 'number' && Number.isFinite(at) ? at : Date.now()))
const _sameJson = (a, b) => JSON.stringify(a === undefined ? null : a) === JSON.stringify(b === undefined ? null : b)

function _atomicWriteRaw(file, raw) {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = file + '.tmp-' + process.pid + '-' + Date.now()
  const fd = openSync(tmp, 'w')
  try { writeSync(fd, raw); try { fsyncSync(fd) } catch {} } finally { closeSync(fd) }
  renameSync(tmp, file)
}

function _pickFields(card, keys) {
  const out = {}
  for (const k of keys) if (card && Object.prototype.hasOwnProperty.call(card, k)) out[k] = JSON.parse(JSON.stringify(card[k]))
  return out
}

function _mergeOpSnapshotPath(pth, opId) {
  return join(pth.snapshots, pth.sea + '.' + opId + '.json')
}

function _loadMergeData(root, sea) {
  let pth
  try { pth = sleepPaths(root, sea) } catch (e) { return { ok: false, code: 'bad_sea', error: String((e && e.message) || e) } }
  if (!existsSync(pth.data)) return { ok: false, code: 'no_data', error: '本海没有 data.json' }
  let raw, data
  try { raw = readFileSync(pth.data); data = JSON.parse(raw.toString('utf8').replace(/^\uFEFF/, '')) } catch (e) { return { ok: false, code: 'bad_data', error: 'data.json 读不了：' + String((e && e.message) || e) } }
  if (!data || !Array.isArray(data.points)) return { ok: false, code: 'bad_data', error: 'data.json 缺 points 数组' }
  return { ok: true, pth, raw, data, hash: _sha256(raw) }
}

function _mergeTouched(op, cardId) {
  const ids = new Set()
  for (const it of (op && op.items) || []) {
    if (Number(it.primaryId) === Number(cardId)) ids.add('primary')
    if (Number(it.secondaryId) === Number(cardId)) ids.add('secondary')
  }
  return ids
}

/**
 * 合并预览 / 校验（纯只读，不写任何文件）。
 * ids 必须显式给出（1..50 条）；只允许 pending 的 merge 提案；冲突/待复核直接报错。
 * 返回 items（将改哪张卡、旧卡怎么标、notes/alias/mergedFrom 怎么加）、errors、already（已应用可幂等）。
 */
export function sleepMergePreview(root, sea, ids, { now = Date.now() } = {}) {
  const s = String(sea == null || sea === '' ? 'main' : sea)
  if (!isSafeSeaName(s)) return { ok: false, errors: [{ code: 'bad_sea', message: '非法海名：' + s }], items: [], already: [], canApply: false }
  const want = [...new Set((Array.isArray(ids) ? ids : [ids]).map((x) => String(x == null ? '' : x).trim()).filter(Boolean))]
  if (!want.length) return { ok: false, errors: [{ code: 'ids_required', message: '要批准哪条？ids 不能为空（不默认全选）' }], items: [], already: [], canApply: false }
  if (want.length > 50) return { ok: false, errors: [{ code: 'too_many', message: '一次最多 50 条' }], items: [], already: [], canApply: false }
  const t = _nowMs(now)
  const cur = effectiveSleep(root, s)
  const appliedOps = (cur.ops || []).filter((o) => o.status === 'applied' || o.status === 'partially_rolled_back')
  const touchedByApplied = new Map() // cardId -> opId
  for (const op of appliedOps) for (const it of op.items || []) { touchedByApplied.set(Number(it.primaryId), op.opId); touchedByApplied.set(Number(it.secondaryId), op.opId) }
  const errors = []
  const already = []
  const chosen = []
  for (const id of want) {
    const p = cur.proposals.find((x) => x.id === id)
    if (!p || (p.sea && p.sea !== s)) { errors.push({ id, code: 'not_found', message: '没找到提案：' + id }); continue }
    if (p.kind !== 'merge') {
      errors.push({ id, code: 'not_merge', message: (p.kind === 'conflict' ? '冲突提案' : '待复核提案') + '不能直接合并；请驳回或另行处置' })
      continue
    }
    const st = p.status || 'pending'
    if (st === 'applied') { already.push(id); continue }
    if (st !== 'pending') { errors.push({ id, code: 'not_pending', message: '已' + (st === 'rejected' ? '驳回' : (st === 'rolled_back' ? '回滚' : st)) + '的提案不能再批准' }); continue }
    chosen.push(p)
  }
  const ld = _loadMergeData(root, s)
  if (!ld.ok) { errors.push({ code: ld.code, message: ld.error }); return { ok: false, sea: s, ids: want, items: [], errors, already, canApply: false } }
  const byId = new Map(ld.data.points.map((p) => [Number(p && p.id), p]))
  const usedCards = new Map()
  const items = []
  for (const p of chosen) {
    const pid = Number(p.diff && p.diff.primaryId)
    const sid = Number(p.diff && p.diff.secondaryId)
    const primary = byId.get(pid), secondary = byId.get(sid)
    if (!primary || !secondary || pid === sid) { errors.push({ id: p.id, code: 'card_missing', message: `提案 #${p.id} 指向的卡不存在（主 ${pid} / 旧 ${sid}）` }); continue }
    if (primary.dead || primary.archived || secondary.dead || secondary.archived || secondary.mergedInto || primary.mergedInto) {
      errors.push({ id: p.id, code: 'card_unavailable', message: `#${p.id}：主卡或旧卡已沉底/已合并，不能再合` }); continue
    }
    const ev = p.evidence || {}
    const evP = ev.primary || {}, evS = ev.secondary || {}
    if (evP.id != null && (_clip(primary.title, 60) !== evP.title || _clip(primary.text, 140) !== evP.text)) {
      errors.push({ id: p.id, code: 'card_changed', message: `#${p.id}：主卡 #${pid} 在出提案后改过，请重新扫描/核对` }); continue
    }
    if (evS.id != null && (_clip(secondary.title, 60) !== evS.title || _clip(secondary.text, 140) !== evS.text)) {
      errors.push({ id: p.id, code: 'card_changed', message: `#${p.id}：旧卡 #${sid} 在出提案后改过，请重新扫描/核对` }); continue
    }
    for (const cid of [pid, sid]) {
      if (usedCards.has(cid)) { errors.push({ id: p.id, code: 'overlap', message: `卡 #${cid} 被多条选中提案共用（${usedCards.get(cid)} 与 ${p.id}），请逐条批准` }); }
      usedCards.set(cid, p.id)
      if (touchedByApplied.has(cid)) errors.push({ id: p.id, code: 'already_touched', message: `卡 #${cid} 已被 ${touchedByApplied.get(cid)} 合并过，先回滚那条` })
    }
    const notesAdd = ((p.diff && p.diff.primaryAppend && Array.isArray(p.diff.primaryAppend.notes)) ? p.diff.primaryAppend.notes : [])
      .map((n) => ({ t: Number(n && n.t) || t, text: String((n && n.text) || n || '').trim() })).filter((n) => n.text)
    const aliasesAdd = ((p.diff && p.diff.primaryAppend && Array.isArray(p.diff.primaryAppend.aliases)) ? p.diff.primaryAppend.aliases : [])
      .map((a) => String(a || '').trim()).filter(Boolean)
    items.push({
      proposalId: p.id,
      primaryId: pid,
      secondaryId: sid,
      primaryTitle: _clip(primary.title || primary.text, 60),
      secondaryTitle: _clip(secondary.title || secondary.text, 60),
      primaryChanges: { notesAdd: notesAdd.map((n) => ({ t: n.t, text: _clip(n.text, 90) })), aliasesAdd, mergedFromAdd: [sid] },
      secondaryChanges: { dead: true, mergedInto: pid, deadAt: '（应用时写入时间）', keepText: true },
      keepOriginal: true,
      textTouched: false,
      rawUntouched: true,
      cards: { primary: _panelCard('主卡', { id: pid, title: primary.title, text: primary.text }), secondary: _panelCard('旧卡', { id: sid, title: secondary.title, text: secondary.text }) },
    })
  }
  return {
    ok: errors.length === 0,
    sea: s,
    ids: want,
    items,
    errors,
    already,
    canApply: errors.length === 0 && items.length > 0,
    dataHash: ld.hash,
    policy: {
      autoMerge: false,
      requiresHumanConfirm: true,
      note: '会改卡、可回滚：主卡追加备注/别名/mergedFrom；旧卡标 dead + mergedInto，保留原文与证据链；raw 不动、不删卡。冲突/待复核不能直接合并。',
    },
  }
}

function _applyMergeToData(newData, p, opId, now) {
  const byId = new Map(newData.points.map((x) => [Number(x && x.id), x]))
  const primary = byId.get(Number(p.diff.primaryId))
  const secondary = byId.get(Number(p.diff.secondaryId))
  if (!primary || !secondary) throw new Error('应用时找不到卡 #' + p.diff.primaryId + ' / #' + p.diff.secondaryId)
  const changedPrimary = []
  // notes
  const notesAdd = ((p.diff && p.diff.primaryAppend && Array.isArray(p.diff.primaryAppend.notes)) ? p.diff.primaryAppend.notes : [])
  if (notesAdd.length) {
    const notes = Array.isArray(primary.notes) ? primary.notes.slice() : []
    let changed = false
    for (const n of notesAdd) {
      const text = String((n && n.text) || n || '').trim()
      if (!text || notes.some((x) => String((x && x.text) || '') === text)) continue
      notes.push({ t: Number(n && n.t) || now, text, mergeOpId: opId })
      changed = true
    }
    if (changed) { primary.notes = notes; changedPrimary.push('notes') }
  }
  // alias（字符串；用「、」接）
  const aliasesAdd = ((p.diff && p.diff.primaryAppend && Array.isArray(p.diff.primaryAppend.aliases)) ? p.diff.primaryAppend.aliases : [])
  if (aliasesAdd.length) {
    let alias = typeof primary.alias === 'string' ? primary.alias : (primary.alias == null ? '' : String(primary.alias))
    let changed = false
    for (const a0 of aliasesAdd) {
      const a = String(a0 || '').trim()
      if (!a || alias.includes(a)) continue
      alias = alias ? alias + '、' + a : a
      changed = true
    }
    if (changed) { primary.alias = alias; changedPrimary.push('alias') }
  }
  // mergedFrom
  {
    const cur = Array.isArray(primary.mergedFrom) ? primary.mergedFrom.slice() : (primary.mergedFrom != null ? [primary.mergedFrom] : [])
    if (!cur.map(Number).includes(Number(secondary.id))) {
      cur.push(Number(secondary.id))
      primary.mergedFrom = cur
      changedPrimary.push('mergedFrom')
    }
  }
  // 旧卡：按既有合并语义标 dead + mergedInto；title/text/evidence 不动
  secondary.mergedInto = Number(primary.id)
  secondary.dead = true
  secondary.deadAt = now
  return {
    proposalId: p.id,
    primaryId: Number(primary.id), secondaryId: Number(secondary.id),
    touched: { primary: changedPrimary, secondary: MERGE_SECONDARY_KEYS.slice() },
    pre: { primary: _pickFields(byId.get(Number(primary.id)), changedPrimary), secondary: null }, // pre secondary 由调用方在变更前取
  }
}

/**
 * 人工批准并合并（单条或明确勾选的一批）：先预览/校验，写前快照，原子写 data.json，再落 op 账 + 提案状态。
 * 失败：恢复原 data.json 字节、把提案退回 pending、写失败 op/audit；不留半改状态。
 * 幂等：重复批准已 applied 的 id 不再改卡，返回 idempotent:true。
 * 只在 confirm===true 时执行（二次确认）；冲突/待复核/已驳回/已回滚 → 拒绝。
 */
export function sleepApproveMerges(root, sea, { ids = [], confirm = false, by = 'user', now = Date.now(), reason = '', fault = null } = {}) {
  const s = String(sea == null || sea === '' ? 'main' : sea)
  const t = _nowMs(now)
  const atIso = new Date(t).toISOString()
  if (!isSafeSeaName(s)) return { ok: false, status: 400, error: '非法海名：' + s }
  if (confirm !== true) return { ok: false, status: 400, error: '需要二次确认：请先看预览，再传 confirm:true', errors: [{ code: 'confirm_required', message: '会改卡，需要明确确认（confirm:true）' }] }
  const want = [...new Set((Array.isArray(ids) ? ids : [ids]).map((x) => String(x == null ? '' : x).trim()).filter(Boolean))]
  if (!want.length) return { ok: false, status: 400, error: '要批准哪条？ids 不能为空（不默认全选）', errors: [{ code: 'ids_required', message: 'ids 不能为空' }] }
  const pv = sleepMergePreview(root, s, want, { now: t })
  if (pv.errors && pv.errors.length) {
    const codes = new Set(pv.errors.map((e) => e.code))
    const status = codes.has('not_found') ? 404 : (codes.has('no_data') || codes.has('bad_data') ? 500 : 409)
    return { ok: false, status, error: pv.errors.map((e) => e.message).join('；').slice(0, 300), errors: pv.errors, already: pv.already || [] }
  }
  if (!pv.items.length) {
    if (pv.already && pv.already.length) return { ok: true, idempotent: true, applied: [], already: pv.already, status: 200, dataUnchanged: true, message: '这些提案已经批准合并过了（幂等，不重复改卡）' }
    return { ok: false, status: 400, error: '没有可应用的合并项', errors: [{ code: 'nothing', message: '没有可应用的合并项' }] }
  }
  const ld = _loadMergeData(root, s)
  if (!ld.ok) return { ok: false, status: 500, error: ld.error, errors: [{ code: ld.code, message: ld.error }] }
  const cur = effectiveSleep(root, s)
  const byId = new Map(ld.data.points.map((p) => [Number(p && p.id), p]))
  const opId = 'sop-' + t.toString(36) + '-' + randomBytes(4).toString('hex')
  const at = t
  // 先在内存里算好变更，并取 pre/post（供回滚校验与审计）
  const newData = JSON.parse(JSON.stringify(ld.data))
  const newById = new Map(newData.points.map((p) => [Number(p && p.id), p]))
  const opItems = []
  for (const p of pv.items) {
    const pRow = cur.proposals.find((x) => x.id === p.proposalId)
    const pid = Number(p.primaryId), sid = Number(p.secondaryId)
    const prePrimaryFull = byId.get(pid), preSecondaryFull = byId.get(sid)
    // 在变更前记录 pre（只记会被改的字段）
    const notesAddTexts = []
    for (const n of ((pRow.diff && pRow.diff.primaryAppend && pRow.diff.primaryAppend.notes) || [])) { const tx = String((n && n.text) || n || '').trim(); if (tx) notesAddTexts.push(tx) }
    const aliasesAdd = ((pRow.diff && pRow.diff.primaryAppend && Array.isArray(pRow.diff.primaryAppend.aliases)) ? pRow.diff.primaryAppend.aliases : []).map((a) => String(a || '').trim()).filter(Boolean)
    // 预测会被改的 primary 字段
    let willNotes = false
    if (notesAddTexts.length) {
      const ex = Array.isArray(prePrimaryFull.notes) ? prePrimaryFull.notes : []
      willNotes = notesAddTexts.some((tx) => !ex.some((x) => String((x && x.text) || '') === tx))
    }
    let willAlias = false
    if (aliasesAdd.length) {
      let ex = typeof prePrimaryFull.alias === 'string' ? prePrimaryFull.alias : ''
      for (const a of aliasesAdd) { if (!a || ex.includes(a)) continue; ex = ex ? ex + '、' + a : a; willAlias = true }
    }
    const willMF = !(Array.isArray(prePrimaryFull.mergedFrom) ? prePrimaryFull.mergedFrom : (prePrimaryFull.mergedFrom != null ? [prePrimaryFull.mergedFrom] : [])).map(Number).includes(Number(sid))
    const pKeys = []
    if (willNotes) pKeys.push('notes')
    if (willAlias) pKeys.push('alias')
    if (willMF) pKeys.push('mergedFrom')
    const prePrimary = _pickFields(prePrimaryFull, pKeys)
    const preSecondary = _pickFields(preSecondaryFull, MERGE_SECONDARY_KEYS)
    const r = _applyMergeToData(newData, pRow, opId, at)
    const postPrimary = _pickFields(newById.get(pid), (r.touched && r.touched.primary) || pKeys)
    const postSecondary = _pickFields(newById.get(sid), MERGE_SECONDARY_KEYS)
    opItems.push({
      proposalId: pRow.id, primaryId: pid, secondaryId: sid,
      touched: { primary: (r.touched && r.touched.primary) || pKeys, secondary: MERGE_SECONDARY_KEYS.slice() },
      pre: { primary: prePrimary, secondary: preSecondary },
      post: { primary: postPrimary, secondary: postSecondary },
      keepText: true,
    })
  }
  const dataAfterRaw = Buffer.from(JSON.stringify(newData), 'utf8')
  const dataAfterHash = _sha256(dataAfterRaw)
  // 写前快照（完整 dataBefore + items）；快照失败就不动数据
  const snapshotRel = 'snapshots/' + s + '.' + opId + '.json'
  const snapshotFile = _mergeOpSnapshotPath(ld.pth, opId)
  let snapshotOk = false
  try {
    _atomicWriteRaw(snapshotFile, Buffer.from(JSON.stringify({ opId, sea: s, at: atIso, by, dataBeforeHash: ld.hash, dataBefore: ld.data, proposalIds: opItems.map((x) => x.proposalId), items: opItems }), 'utf8'))
    snapshotOk = true
  } catch (e) { return { ok: false, status: 500, error: '写前快照失败，未动数据：' + String((e && e.message) || e), errors: [{ code: 'snapshot_failed', message: String((e && e.message) || e) }] } }
  const auditApply = (data) => { try { appendJsonl(join(layoutFor(resolve(String(root)), s).identity, 'audit.jsonl'), { at: atIso, kind: 'sleep-consolidate-apply', sea: s, ...data }) } catch {} }
  let wroteData = false
  let wroteOp = false
  try {
    if (fault === 'before-write') throw new Error('注入失败：写 data 之前')
    _atomicWriteRaw(ld.pth.data, dataAfterRaw)
    wroteData = true
    // 读回校验：必须等于预期字节
    if (_sha256(readFileSync(ld.pth.data)) !== dataAfterHash) throw new Error('写回校验失败：data.json 与预期不一致')
    if (fault === 'after-write') throw new Error('注入失败：写 data 之后、记账之前')
    appendJsonl(ld.pth.ledger, {
      type: 'op', opId, sea: s, at: atIso, by, action: 'merge-apply', status: 'applied',
      proposalIds: opItems.map((x) => x.proposalId), items: opItems,
      dataBeforeHash: ld.hash, dataAfterHash, snapshot: snapshotRel, reason: String(reason || '').slice(0, 160),
    })
    wroteOp = true
    if (fault === 'after-op-row') throw new Error('注入失败：写 op 行之后、提案状态之前')
    for (const it of opItems) {
      appendJsonl(ld.pth.ledger, { type: 'proposal', id: it.proposalId, kind: 'merge', status: 'applied', at: atIso, by, opId, appliedAt: atIso, appliedBy: by })
    }
    auditApply({ ok: true, opId, proposalIds: opItems.map((x) => x.proposalId), dataBeforeHash: ld.hash, dataAfterHash, snapshot: snapshotRel, by, items: opItems.map((x) => ({ proposalId: x.proposalId, primaryId: x.primaryId, secondaryId: x.secondaryId })) })
    return {
      ok: true, idempotent: false, status: 200, opId, proposalIds: opItems.map((x) => x.proposalId), already: pv.already || [],
      dataBeforeHash: ld.hash, dataAfterHash, snapshot: snapshotRel, items: opItems.map((x) => ({ proposalId: x.proposalId, primaryId: x.primaryId, secondaryId: x.secondaryId, touched: x.touched })), at: atIso,
    }
  } catch (e) {
    const err = String((e && e.message) || e).slice(0, 240)
    let restored = false
    let restoreErr = ''
    if (wroteData) {
      try { _atomicWriteRaw(ld.pth.data, ld.raw); restored = _sha256(readFileSync(ld.pth.data)) === ld.hash } catch (e2) { restoreErr = String((e2 && e2.message) || e2).slice(0, 160) }
    } else restored = true
    // 账本补偿：提案退回 pending（若已写过 applied 行，最新一行覆盖）；op 标 failed；写审计
    try {
      if (wroteOp) appendJsonl(ld.pth.ledger, { type: 'op', opId, sea: s, at: atIso, by, action: 'merge-apply', status: 'failed_rolled_back', error: err, dataBeforeHash: ld.hash, dataAfterHash: null, restored, snapshot: snapshotRel })
      for (const it of opItems) appendJsonl(ld.pth.ledger, { type: 'proposal', id: it.proposalId, kind: 'merge', status: 'pending', at: atIso, recoveredFrom: 'apply-failed', opId })
      appendJsonl(ld.pth.ledger, { type: 'op', opId, sea: s, at: atIso, by, action: 'merge-apply', status: 'failed_rolled_back', error: err, dataBeforeHash: ld.hash, dataAfterHash: null, restored, snapshot: snapshotRel })
    } catch {}
    auditApply({ ok: false, opId, proposalIds: opItems.map((x) => x.proposalId), dataBeforeHash: ld.hash, dataAfterHash: null, error: err, restored, restoreErr, snapshot: snapshotRel, by })
    return {
      ok: false, status: 500, error: '应用失败：' + err + (restored ? '（已原子回滚，data.json 恢复原样）' : '（回滚失败：' + restoreErr + '；快照 ' + snapshotRel + '）'),
      opId, restored, restoreErr, snapshot: snapshotRel, errors: [{ code: 'apply_failed', message: err }],
    }
  }
}

function _rollbackAppliedSet(root, sea, ids, { by = 'user', at = Date.now() } = {}) {
  const s = String(sea || 'main')
  const t = _nowMs(at)
  const atIso = new Date(t).toISOString()
  let pth
  try { pth = sleepPaths(root, s) } catch (e) { return { ok: false, error: String((e && e.message) || e) } }
  const cur = effectiveSleep(root, s)
  const opsAll = cur.ops || []
  // 只认真正生效的 op（applied / 部分回滚）；失败注入留下的 failed_rolled_back 不能拿来恢复
  const ops = opsAll.filter((o) => o.status === 'applied' || o.status === 'partially_rolled_back')
  const targetIds = [...new Set((Array.isArray(ids) ? ids : [ids]).map(String))]
  const targets = targetIds.map((id) => cur.proposals.find((p) => p.id === id)).filter(Boolean)
  const applied = targets.filter((p) => (p.status || '') === 'applied')
  const skipped = targetIds.filter((id) => !applied.some((p) => p.id === id))
  if (!applied.length) return { ok: true, rolledBack: [], skipped, undone: [], dataRestored: false }
  const ld = _loadMergeData(root, s)
  if (!ld.ok) return { ok: false, error: ld.error, rolledBack: [], skipped, undone: [] }
  const newData = JSON.parse(JSON.stringify(ld.data))
  const byId = new Map(newData.points.map((p) => [Number(p && p.id), p]))
  const undone = []
  const opUpdates = new Map()
  let any = false
  for (const p of applied) {
    const op = ops.find((o) => (o.items || []).some((it) => it.proposalId === p.id && Number(it.primaryId) === Number(p.diff && p.diff.primaryId)))
      || ops.find((o) => (o.items || []).some((it) => it.proposalId === p.id))
    if (!op) return { ok: false, error: '找不到提案 #' + p.id + ' 的 op 账，未改动任何数据', rolledBack: [], skipped, undone: [] }
    const it = (op.items || []).find((x) => x.proposalId === p.id)
    const primary = byId.get(Number(it.primaryId)), secondary = byId.get(Number(it.secondaryId))
    if (!primary || !secondary) return { ok: false, error: '合并后的卡缺失（#' + it.primaryId + ' / #' + it.secondaryId + '），未改动任何数据', rolledBack: [], skipped, undone: [] }
    // 只校验/恢复我们改过的字段；合并后又被人工改过 → 拒绝回滚，避免覆盖
    for (const k of (it.touched && it.touched.primary) || []) {
      if (!_sameJson(primary[k], it.post.primary[k])) return { ok: false, error: `卡 #${it.primaryId} 的 ${k} 在合并后被改过，为免覆盖未回滚；请人工处理`, code: 'card_changed_since_apply', rolledBack: [], skipped, undone: [] }
    }
    for (const k of (it.touched && it.touched.secondary) || []) {
      if (!_sameJson(secondary[k], it.post.secondary[k])) return { ok: false, error: `旧卡 #${it.secondaryId} 的 ${k} 在合并后被改过，为免覆盖未回滚；请人工处理`, code: 'card_changed_since_apply', rolledBack: [], skipped, undone: [] }
    }
    for (const k of (it.touched && it.touched.primary) || []) {
      if (Object.prototype.hasOwnProperty.call(it.pre.primary || {}, k)) primary[k] = JSON.parse(JSON.stringify(it.pre.primary[k]))
      else delete primary[k]
    }
    for (const k of (it.touched && it.touched.secondary) || []) {
      if (Object.prototype.hasOwnProperty.call(it.pre.secondary || {}, k)) secondary[k] = JSON.parse(JSON.stringify(it.pre.secondary[k]))
      else delete secondary[k]
    }
    undone.push({ proposalId: p.id, opId: op.opId, primaryId: it.primaryId, secondaryId: it.secondaryId })
    const u = opUpdates.get(op.opId) || new Set()
    u.add(p.id); opUpdates.set(op.opId, u)
    any = true
  }
  if (!any) return { ok: true, rolledBack: [], skipped, undone: [], dataRestored: false }
  const dataAfterRaw = Buffer.from(JSON.stringify(newData), 'utf8')
  const dataAfterHash = _sha256(dataAfterRaw)
  const auditRollback = (data) => { try { appendJsonl(join(layoutFor(resolve(String(root)), s).identity, 'audit.jsonl'), { at: atIso, kind: 'sleep-consolidate-rollback', sea: s, ...data }) } catch {} }
  try {
    _atomicWriteRaw(ld.pth.data, dataAfterRaw)
    if (_sha256(readFileSync(ld.pth.data)) !== dataAfterHash) throw new Error('回滚写回校验失败')
    for (const u of undone) {
      appendJsonl(pth.ledger, { type: 'proposal', id: u.proposalId, kind: 'merge', status: 'rolled_back', at: atIso, by, opId: u.opId, rolledBackAt: atIso, rolledBackBy: by })
    }
    for (const [opId, set] of opUpdates.entries()) {
      const op = ops.find((o) => o.opId === opId)
      const allIds = new Set(((op && op.items) || []).map((x) => x.proposalId))
      // 已回滚 = 本次 + 之前已 rolled_back；已拒仍是终态，不算未决
      const statusOf = (pid) => (set.has(pid) ? 'rolled_back' : ((cur.proposals.find((x) => x.id === pid) || {}).status || 'pending'))
      const remaining = [...allIds].filter((pid) => !['rolled_back', 'rejected'].includes(statusOf(pid)))
      appendJsonl(pth.ledger, {
        type: 'op', opId, sea: s, at: atIso, by, action: 'merge-rollback',
        status: remaining.length ? 'partially_rolled_back' : 'rolled_back',
        rolledBackProposalIds: [...(set || [])], remainingProposalIds: remaining,
        rolledBackAt: atIso, rolledBackBy: by, dataBeforeHash: ld.hash, dataAfterHash,
      })
    }
    auditRollback({ ok: true, rolledBack: undone, dataBeforeHash: ld.hash, dataAfterHash, by })
    return { ok: true, rolledBack: undone.map((x) => x.proposalId), skipped, undone, dataRestored: true, dataBeforeHash: ld.hash, dataAfterHash, at: atIso }
  } catch (e) {
    const err = String((e && e.message) || e).slice(0, 240)
    let restored = false
    try { _atomicWriteRaw(ld.pth.data, ld.raw); restored = _sha256(readFileSync(ld.pth.data)) === ld.hash } catch {}
    auditRollback({ ok: false, error: err, restored, rolledBack: undone, by })
    return { ok: false, error: '回滚失败：' + err + (restored ? '（已恢复回滚前状态）' : ''), rolledBack: [], skipped, undone: [], restored }
  }
}

/**
 * 回滚（按 batchId / proposalId / opId；幂等）。
 *  - pending/approved：只写状态行 rolled_back（v1 语义）；
 *  - applied：按 op 账把 touched 字段恢复成合并前（notes/alias/mergedFrom / dead/deadAt/mergedInto），再写 rolled_back；
 *    旧句/正文/证据链/raw 全程不动。已拒绝的跳过；已回滚的幂等跳过。
 */
export function rollbackSleepProposals(root, sea, target, { by = 'user', at = Date.now() } = {}) {
  const s = String(sea || 'main')
  const pth = sleepPaths(root, s)
  const cur = effectiveSleep(root, s)
  const t = String(target || '').trim()
  let ids = []
  const isOp = (cur.ops || []).some((o) => o.opId === t)
  if (isOp) ids = cur.proposals.filter((p) => p.opId === t || (cur.ops || []).some((o) => o.opId === t && (o.items || []).some((it) => it.proposalId === p.id))).map((p) => p.id)
  else if (cur.batches.some((b) => b.batchId === t)) ids = cur.proposals.filter((p) => p.batchId === t).map((p) => p.id)
  else if (cur.proposals.some((p) => p.id === t)) ids = [t]
  else return { ok: false, error: 'batch/proposal not found: ' + t, rolledBack: [], skipped: [], ids: [] }
  const atIso = new Date(at instanceof Date ? at.getTime() : Number(at) || Date.now()).toISOString()
  const rolledBack = [], skipped = []
  let appliedUndo = null
  const appliedIds = ids.filter((id) => { const p = cur.proposals.find((x) => x.id === id); return p && (p.status || '') === 'applied' })
  if (appliedIds.length) {
    appliedUndo = _rollbackAppliedSet(root, sea, appliedIds, { by, at })
    if (!appliedUndo.ok) return { ok: false, error: appliedUndo.error, rolledBack: [], skipped: [], ids, undone: [], appliedUndo }
    rolledBack.push(...(appliedUndo.rolledBack || []))
  }
  const undoneSet = new Set((appliedUndo && appliedUndo.rolledBack) || [])
  for (const id of ids) {
    if (undoneSet.has(id)) continue
    const p = cur.proposals.find((x) => x.id === id)
    if (!p) continue
    const st = p.status || 'pending'
    if (st !== 'pending' && st !== 'approved') { skipped.push(id); continue }
    appendJsonl(pth.ledger, { type: 'proposal', id, kind: p.kind, status: 'rolled_back', at: atIso, by, rolledBackAt: atIso })
    rolledBack.push(id)
  }
  // 单条/op 回滚时，若该提案属于已应用 op，_rollbackAppliedSet 已把它标 rolled_back；避免重复记账（幂等）
  return {
    ok: true, target: t, rolledBack, skipped: [...new Set(skipped)], ids, path: pth.ledger,
    ...(appliedUndo ? { undone: appliedUndo.undone || [], dataRestored: !!appliedUndo.dataRestored, dataBeforeHash: appliedUndo.dataBeforeHash || null, dataAfterHash: appliedUndo.dataAfterHash || null } : {}),
  }
}

/** 给脚本/报告用：把提案批次折叠成一行摘要。 */
export function sleepSummary(report) {
  const c = (report && report.counts) || {}
  return {
    sea: report && report.sea,
    cards: report && report.cards && report.cards.total,
    alive: report && report.cards && report.cards.alive,
    merge: c.mergeProposals || 0,
    conflict: c.conflictsConfirmed || 0,
    conflictStale: c.staleConflictMarkers || 0,
    review: c.reviewProposals || 0,
    reviewCandidates: c.reviewCandidates || 0,
    batchId: report && report.batchId,
  }
}

// ---------------------------- 自动提案（autowriters tick） ----------------------------

const _falsyEnv = (v) => ['0', 'false', 'no', 'off'].includes(String(v == null ? '' : v).trim().toLowerCase())
const _truthyEnv = (v) => ['1', 'true', 'yes', 'on'].includes(String(v == null ? '' : v).trim().toLowerCase())

/** 自动巩固总开关：默认开；`C2_SLEEP_CONSOLIDATE=0|off|false|no` 关。 */
export function sleepOn(env = process.env) {
  const v = env && env.C2_SLEEP_CONSOLIDATE
  if (v == null || String(v).trim() === '') return true
  return !_falsyEnv(v)
}

/** 自动巩固参数（环境变量）：每海节流 / 每类上限 / 单海预算 / 安静窗口 / 强制。 */
export function sleepFlags(env = process.env) {
  const e = env || {}
  const positive = (v, d) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : d }
  const nonNeg = (v, d) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? n : d }
  return {
    on: sleepOn(e),
    everyMs: positive(e.C2_SLEEP_EVERY_MS, SLEEP_AUTO.everyMs),
    limit: Math.max(1, Math.floor(positive(e.C2_SLEEP_LIMIT, SLEEP_AUTO.limit))),
    budgetMs: positive(e.C2_SLEEP_BUDGET_MS, SLEEP_AUTO.budgetMs),
    quietMs: nonNeg(e.C2_SLEEP_QUIET_MS, SLEEP_AUTO.quietMs),
    force: _truthyEnv(e.C2_SLEEP_FORCE),
  }
}

export function sleepLastPath(root, sea = 'main') {
  const pth = sleepPaths(root, sea)
  return join(pth.dir, pth.sea + '.last.json')
}

/** 读本海自动巩固上次状态（.last.json）；没有/坏了返回 null。 */
export function sleepLast(root, sea = 'main') {
  try {
    const f = sleepLastPath(root, sea)
    if (!existsSync(f)) return null
    const j = JSON.parse(readFileSync(f, 'utf8').replace(/^\uFEFF/, ''))
    return j && typeof j === 'object' ? j : null
  } catch { return null }
}

function _sleepAudit(root, sea, data = {}) {
  try {
    const l = layoutFor(resolve(String(root || '')), sea)
    appendJsonl(join(l.identity, 'audit.jsonl'), { at: new Date().toISOString(), kind: 'sleep-consolidate', sea, ...data })
    return true
  } catch { return false }
}

/**
 * 自动写者 tick 的 consolidate 步骤（只产提案，绝不改卡 / 不写 data.json）。
 *
 * 默认参数：每海 24h 一次；每类（merge/conflict/review）每次最多新增 5 条；单海预算 ≤2s；
 * 幂等：已存在（含已拒/已回滚）的 id/dedupeKey 不复活，只取「还没提过」的下一批。
 * 只写：`state/consolidate/<海>.jsonl`（提案账）、`state/consolidate/<海>.last.json`、
 *       `identity/audit.jsonl`（kind=sleep-consolidate）；**不写 data.json**。
 * 任何失败都在内部吞掉并写 audit（ok:false），不向 autowriters 抛异常。
 */
export function sleepConsolidateTick({ root = null, sea = 'main', force = false, now = null, env = process.env } = {}) {
  const t = now instanceof Date ? now.getTime() : (now != null && Number.isFinite(Number(now)) ? Number(now) : Date.now())
  const s = String(sea == null || sea === '' ? 'main' : sea)
  if (!isSafeSeaName(s)) return { ok: false, skipped: 'bad_sea', error: '非法海名：' + s }
  const r = resolve(String(root == null ? '' : root || ''))
  const flags = sleepFlags(env)
  if (!flags.on) return { ok: false, skipped: 'off', reason: 'C2_SLEEP_CONSOLIDATE=0' }
  let pth
  try { pth = sleepPaths(r, s) } catch (e) { return { ok: false, skipped: 'bad_root', error: String((e && e.message) || e) } }
  if (!existsSync(pth.data)) return { ok: false, skipped: 'no_data' }

  const forced = force === true || flags.force === true
  const last = sleepLast(r, s)
  if (!forced && last && Number(last.atMs) > 0 && t - Number(last.atMs) < flags.everyMs) {
    return {
      ok: false, skipped: 'throttled', sea: s,
      nextAt: new Date(Number(last.atMs) + flags.everyMs).toISOString(),
      lastAt: last.at || null, everyMs: flags.everyMs,
    }
  }

  let startedAt = Date.now()
  try {
    const rawBuf = readFileSync(pth.data)
    const sourceHash = createHash('sha256').update(rawBuf).digest('hex')
    const data = JSON.parse(rawBuf.toString('utf8').replace(/^\uFEFF/, ''))
    if (!data || !Array.isArray(data.points)) throw new Error('坏 data.json：缺 points 数组')

    // 可选安静窗口：最近 quietMs 内还有活动就跳过（不更新 last，下一轮再试）。
    if (!forced && flags.quietMs > 0) {
      let lastAct = 0
      for (const p of data.points) {
        if (!p) continue
        const v = Number(p.lastSeen || p.eventAt || p.born || 0) || 0
        if (v > lastAct) lastAct = v
      }
      try {
        const hb = join(layoutFor(r, s).state, 'identity-life', s + '.jsonl')
        if (existsSync(hb)) lastAct = Math.max(lastAct, statSync(hb).mtimeMs)
      } catch {}
      if (lastAct && t - lastAct < flags.quietMs) {
        return { ok: false, skipped: 'not_quiet', sea: s, quietMs: flags.quietMs, sinceLastActiveMs: t - lastAct }
      }
    }

    const pins = sleepPins(r, s)
    const buildLimit = Math.max(200, flags.limit)
    const report = sleepConsolidate(data, {
      sea: s, root: r, now: t, pins,
      limit: buildLimit, maxPairs: buildLimit, reviewLimit: buildLimit, conflictLimit: buildLimit,
      budgetMs: flags.budgetMs,
    })
    const known = effectiveSleep(r, s)
    const knownIds = new Set(known.proposals.map((x) => x.id))
    const knownKeys = new Set(known.proposals.map((x) => x.dedupeKey).filter(Boolean))
    const fresh = report.proposals.filter((x) => !knownIds.has(x.id) && !(x.dedupeKey && knownKeys.has(x.dedupeKey)))
    const pickedByKind = {}
    const picked = []
    for (const x of fresh) {
      const n = pickedByKind[x.kind] || 0
      if (n >= flags.limit) continue
      pickedByKind[x.kind] = n + 1
      picked.push(x)
    }

    let apply = { added: 0, batchId: null, path: pth.ledger }
    if (picked.length) apply = applySleepProposals(r, s, picked, { now: t, sourceHash, source: 'autowriter' })
    const ms = Date.now() - startedAt
    let sourceUnchanged = true
    try { sourceUnchanged = createHash('sha256').update(readFileSync(pth.data)).digest('hex') === sourceHash } catch {}
    const total = known.proposals.length + (Number(apply.added) || 0)
    const state = {
      at: new Date(t).toISOString(), atMs: t, sea: s, ok: true, ms,
      added: Number(apply.added) || 0, picked: picked.length, fresh: fresh.length, offered: report.proposals.length,
      pickedByKind, batchId: picked.length ? (apply.batchId || report.batchId) : null, total,
      cards: report.cards, counts: report.counts, budgetHit: !!report.counts.budgetHit,
      sourceUnchanged, limit: flags.limit, everyMs: flags.everyMs, source: 'autowriter',
    }
    try { writeJsonAtomic(sleepLastPath(r, s), state) } catch {}
    const out = {
      ok: true, sea: s, added: state.added, picked: state.picked, fresh: state.fresh, offered: state.offered,
      pickedByKind, batchId: state.batchId, total, ms, budgetHit: state.budgetHit, sourceUnchanged,
      counts: report.counts, lastAt: state.at,
    }
    _sleepAudit(r, s, {
      ok: true, added: out.added, picked: out.picked, fresh: out.fresh, offered: out.offered, ms, batchId: out.batchId,
      total, budgetHit: out.budgetHit, sourceUnchanged, limit: flags.limit, everyMs: flags.everyMs,
      counts: { merge: report.counts.mergeProposals, conflict: report.counts.conflictProposals, review: report.counts.reviewProposals },
    })
    return out
  } catch (e) {
    const err = String((e && e.message) || e).slice(0, 300)
    const ms = Date.now() - startedAt
    try { writeJsonAtomic(sleepLastPath(r, s), { at: new Date(t).toISOString(), atMs: t, sea: s, ok: false, error: err, ms }) } catch {}
    _sleepAudit(r, s, { ok: false, skipped: 'error', error: err, ms, limit: flags.limit, everyMs: flags.everyMs })
    return { ok: false, skipped: 'error', sea: s, error: err, ms }
  }
}

// ---------------------------- 面板提案箱（只读视图；动作由 mount 调 reject/rollback） ----------------------------

const SLEEP_KIND_LABEL = Object.freeze({ merge: '合并', conflict: '冲突', review: '待复核' })
const SLEEP_STATUS_LABEL = Object.freeze({ pending: '待决', approved: '已批', applied: '已合并', rejected: '已驳回', rolled_back: '已回滚', expired: '已过期' })

function _panelCard(role, c) {
  const o = c || {}
  return {
    role: String(role || ''),
    id: Number(o.id) || 0,
    title: _clip(o.title || o.text || '', 60),
    snippet: _clip(o.text || '', 180),
    kind: String(o.kind || ''),
  }
}

function _panelItem(p) {
  const ev = p.evidence || {}
  const kind = String(p.kind || '')
  const item = {
    id: String(p.id || ''),
    kind,
    kindLabel: SLEEP_KIND_LABEL[kind] || kind,
    subtype: p.subtype || null,
    status: p.status || 'pending',
    statusLabel: SLEEP_STATUS_LABEL[p.status || 'pending'] || String(p.status || 'pending'),
    batchId: p.batchId || null,
    at: p.at || null,
    why: String(p.why || '').slice(0, 260),
    suggested: p.suggested || null,
    options: Array.isArray(p.options) ? p.options.slice(0, 6) : [],
    autoApply: false,
    reversible: true,
    canApply: kind === 'merge' && (p.status || 'pending') === 'pending',
    applyBlock: kind === 'merge' ? '' : '只有合并提案可以批准合并；冲突/待复核请驳回或另行处置',
    cards: [],
    score: null,
    scoreNote: '',
    needsReview: null,
    rawRef: null,
    kindNote: '',
  }
  if (kind === 'merge') {
    item.cards = [_panelCard('主卡', ev.primary), _panelCard('旧卡', ev.secondary)]
    item.score = ev.score == null ? null : Number(ev.score)
    item.scoreNote = `近重复分 ${item.score == null ? '—' : item.score.toFixed(2)} · Jaccard ${Number(ev.jaccard || 0).toFixed(2)}${ev.sameDay ? ' · 同日' : ''}${ev.sharedEntities ? ' · 共享实体 ' + ev.sharedEntities : ''}`
    item.kindNote = '批准后：主卡追加备注/别名/mergedFrom；旧卡标 dead + mergedInto，保留原文与证据链；不删卡、不动 raw；可回滚。'
  } else if (kind === 'conflict') {
    item.cards = [_panelCard('A', ev.cardA), _panelCard('B', ev.cardB)]
    item.kindNote = p.subtype === 'stale-marker'
      ? '旧冲突标记与 v2 判定不一致（v2 可能漏判）：建议人工看两卡后 annotate 或摘标，不自动改。'
      : '同一事实两种说法并存：建议人工 annotate（保留两说）或 supersede，不自动选哪条对。'
    item.scoreNote = `v2：${String(ev.why || '未说明').slice(0, 100)}`
  } else if (kind === 'review') {
    const nr = ev.needsReview || {}
    item.cards = [_panelCard('本卡', { id: ev.cardId, title: ev.title, text: (ev.from && '待复核：' + (nr.why || nr.reason || '')) || (nr.why || nr.reason || '') })]
    if (ev.from) item.cards.push(_panelCard('来源卡', ev.from))
    item.needsReview = { fromId: nr.fromId || ev.fromId || 0, reason: nr.reason || '', via: nr.via || '', why: nr.why || '' }
    item.rawRef = ev.rawRef || null
    item.kindNote = '只给三态建议（confirm / doubt / annotate），清不清待复核牌由人决定。'
    item.scoreNote = ev.check ? `v2 复核：${ev.check.conflict ? '仍有冲突' : '不构成冲突'}（${String(ev.check.why || '').slice(0, 80)}）` : 'v2 复核：未做'
  }
  return item
}

/**
 * 面板「休眠提案」箱的只读视图：本海待决提案 + 计数 + 上次自动扫描 + 处理记录。
 * 只读、不写盘、不建目录；不返回绝对路径；不碰 data.json。
 * 动作（reject/rollback）由 mount 调 rejectSleepProposals / rollbackSleepProposals。
 */
export function sleepPanelView(root, sea = 'main', { limit = 50 } = {}) {
  const s = String(sea == null || sea === '' ? 'main' : sea)
  if (!isSafeSeaName(s)) return { ok: false, error: '非法海名：' + s }
  let pth
  try { pth = sleepPaths(root, s) } catch (e) { return { ok: false, error: String((e && e.message) || e) } }
  const eff = effectiveSleep(root, s)
  const lastRaw = sleepLast(root, s)
  const cap = Math.max(1, Math.min(200, Number(limit) || 50))
  const isPending = (p) => (p.status || 'pending') === 'pending'
  const byStatus = { pending: 0, applied: 0, approved: 0, rejected: 0, rolled_back: 0, expired: 0 }
  const byKind = { merge: 0, conflict: 0, review: 0 }
  const pendingByKind = { merge: 0, conflict: 0, review: 0 }
  const batchPending = new Map()
  for (const p of eff.proposals) {
    const st = p.status || 'pending'
    byStatus[st] = (byStatus[st] || 0) + 1
    if (byKind[p.kind] == null) byKind[p.kind] = 0
    byKind[p.kind]++
    if (st === 'pending') {
      if (pendingByKind[p.kind] == null) pendingByKind[p.kind] = 0
      pendingByKind[p.kind]++
      if (p.batchId) {
        const b = batchPending.get(p.batchId) || { batchId: p.batchId, pending: 0, at: p.at || null }
        b.pending++
        batchPending.set(p.batchId, b)
      }
    }
  }
  const ORD = { merge: 0, conflict: 1, review: 2 }
  const pendingAll = eff.proposals.filter(isPending).sort((a, b) => {
    const ka = ORD[a.kind] == null ? 9 : ORD[a.kind]
    const kb = ORD[b.kind] == null ? 9 : ORD[b.kind]
    if (ka !== kb) return ka - kb
    const sa = Number(a.evidence && a.evidence.score) || 0
    const sb = Number(b.evidence && b.evidence.score) || 0
    if (sb !== sa) return sb - sa
    return String(a.id).localeCompare(String(b.id), 'en', { numeric: true })
  })
  const proposals = pendingAll.slice(0, cap).map(_panelItem)
  const appliedAll = eff.proposals.filter((p) => (p.status || '') === 'applied').sort((a, b) => (Date.parse(String(b.appliedAt || b.at || '')) || 0) - (Date.parse(String(a.appliedAt || a.at || '')) || 0))
  const applied = appliedAll.slice(0, cap).map((p) => ({
    ..._panelItem(p), opId: p.opId || null, appliedAt: p.appliedAt || p.at || null, appliedBy: p.appliedBy || p.by || '',
  }))
  const appliedBatches = new Map()
  for (const p of appliedAll) {
    if (!p.batchId) continue
    const b = appliedBatches.get(p.batchId) || { batchId: p.batchId, applied: 0, opIds: new Set(), at: p.appliedAt || p.at || null }
    b.applied++; if (p.opId) b.opIds.add(p.opId)
    appliedBatches.set(p.batchId, b)
  }
  const recentAll = eff.proposals.filter((p) => !isPending(p) && (p.status || '') !== 'applied').sort((a, b) => {
    const ta = Date.parse(String(a.rejectedAt || a.rolledBackAt || a.at || '')) || 0
    const tb = Date.parse(String(b.rejectedAt || b.rolledBackAt || b.at || '')) || 0
    return tb - ta
  }).slice(0, 6).map((p) => ({
    id: String(p.id || ''), kind: p.kind || '', kindLabel: SLEEP_KIND_LABEL[p.kind] || p.kind || '',
    status: p.status || '', statusLabel: SLEEP_STATUS_LABEL[p.status || ''] || String(p.status || ''),
    at: p.rejectedAt || p.rolledBackAt || p.at || null, why: String(p.why || '').slice(0, 120),
  }))
  const opsOut = (eff.ops || []).filter((o) => ['applied', 'partially_rolled_back', 'rolled_back'].includes(o.status || '')).sort((a, b) => (Date.parse(String(b.at || '')) || 0) - (Date.parse(String(a.at || '')) || 0)).slice(0, 20).map((o) => ({
    opId: o.opId, at: o.at || null, by: o.by || '', status: o.status || '', action: o.action || '',
    proposalIds: o.proposalIds || (o.items || []).map((x) => x.proposalId),
    rolledBackProposalIds: o.rolledBackProposalIds || [],
    dataBeforeHash: o.dataBeforeHash || null, dataAfterHash: o.dataAfterHash || null, snapshot: o.snapshot || null,
    error: o.error ? String(o.error).slice(0, 160) : '',
  }))
  const last = lastRaw ? {
    at: lastRaw.at || null, atMs: Number(lastRaw.atMs) || 0, ok: lastRaw.ok !== false,
    ms: Number(lastRaw.ms) || 0, added: Number(lastRaw.added) || 0, picked: Number(lastRaw.picked) || 0,
    pickedByKind: lastRaw.pickedByKind || {}, total: Number(lastRaw.total) || 0,
    cards: lastRaw.cards || null, counts: lastRaw.counts || null,
    budgetHit: !!lastRaw.budgetHit, sourceUnchanged: lastRaw.sourceUnchanged !== false,
    limit: lastRaw.limit == null ? null : Number(lastRaw.limit), everyMs: lastRaw.everyMs == null ? null : Number(lastRaw.everyMs),
    error: lastRaw.ok === false ? String(lastRaw.error || '').slice(0, 120) : '',
  } : null
  return {
    ok: true,
    sea: s,
    view: 'sleep-proposals',
    generatedAt: new Date().toISOString(),
    counts: {
      total: eff.proposals.length, pending: byStatus.pending, applied: byStatus.applied, approved: byStatus.approved,
      rejected: byStatus.rejected, rolled_back: byStatus.rolled_back, expired: byStatus.expired,
      byKind, pendingByKind,
      pendingBatches: [...batchPending.values()].sort((a, b) => String(b.at || '').localeCompare(String(a.at || ''))),
      appliedBatches: [...appliedBatches.values()].map((b) => ({ batchId: b.batchId, applied: b.applied, opIds: [...b.opIds], at: b.at })).sort((a, b) => String(b.at || '').localeCompare(String(a.at || ''))),
    },
    proposals,
    applied,
    appliedTotal: appliedAll.length,
    ops: opsOut,
    shown: proposals.length,
    pendingTotal: pendingAll.length,
    recent: recentAll,
    last,
    hasLedger: existsSync(pth.ledger),
    policy: {
      autoMerge: false,
      autoApply: false,
      requiresHumanConfirm: true,
      reversible: true,
      note: '只有你点「预览并批准合并」并二次确认（人工确认）后，才把选中的 merge 提案落卡：主卡追加备注/别名/mergedFrom，旧卡标 dead+mergedInto，不删卡、不改旧句与证据链、不动 raw；可回滚；不自动合并；冲突/待复核不能直接合。',
      actionHint: '驳回=单条提案作废；回滚=整批提案撤回；已合并的可单条/整批回滚恢复旧卡状态。都幂等，被拒/回滚的不会再被自动重提。',
    },
  }
}
