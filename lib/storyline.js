/**
 * T-P2-04 / R-P2-07 · 故事线、章节、旧→新变化账（只读派生）
 * =========================================================
 * 来源：docs/调研-记忆演化与自省-2026-12-27.md W5 §5.6、
 *       docs/调研-叙事身份与关系连续性-20261229.md §2.2/§3.1 R2、
 *       docs/research/11-consolidation.md §3.6/§5.6、docs/R-P2-08-图式叙事只读投影-20261231.md。
 *
 * 硬边界（写在代码里，不靠调用方自觉）：
 *   · 只读：本模块不 import fs、不写任何文件；输入 data 只读，不改一个字段。
 *   · 不自动注入：inject.js 不引用本模块；故事线只通过 memory_story / 故事线页显式查看。
 *   · 不自动晋升：不确认/不写回认识，不造新卡，不把故事变成事实/规矩/承诺。
 *   · 不按估 born 排：事件位置只用 eventAt / eventDate / 非估 born / learnedAt；
 *     bornEstimated 的 born 不参与排序，时间不明就放「时间没记准」。
 *   · 旧→新只走链/factKey：supersededBy、supersedes、corrects、supersede 边、同 factKey；
 *     next / qualifies / abandons / 语义相似一律不算「旧→新」。
 *   · 每条有锚：事件带卡 id/raw 指针；认识带证据卡 id；旧看法带锚；无锚的整条不出。
 *   · 不编动机：变化只给结构性分类（错记/改口/改约/未分类）；没记到原因就写「没记到原因」。
 *   · 意义只标「他说/我猜」：active 认识默认「我猜」；只有显式 hisWords + 逐字原话能印证时
 *     才标「他说」；旧看法一律带「当时」。
 *   · 无自动救赎弧：章节只按自然月分，不写「成长/救赎/命运/终于」这类弧线词；章节名只有日期。
 */
import { narrativeOf, labelHitsOf, hasHedge } from './projection.js'
import { classifyChange } from './repair-ledger.js'

export const STORY_LABEL = '她这一路（只读；按事件日/记于排；不是证据，不自动注入）'
export const STORY_MAX = 40
export const STORY_MODES = Object.freeze(['changes', 'full'])

/** 旧→新允许的依据：只认链和 factKey，不认语义相似。 */
export const CHAIN_BASES = Object.freeze(['supersededBy', 'supersede-edge', 'supersedes', 'corrects', 'factKey'])

const CHANGE_LABELS = {
  misremember: '错记/更正',
  'changed-mind': '改口',
  'promise-changed': '改约/作罢',
  'broken-promise': '失信/未兑现',
  'promise-done': '兑现后接替',
  unspecified: '旧→新（没分类）',
}

/** 自动弧/算命词：只用于生成的「意义/旧看法/章节文案」审计；他自己的原话不受限。 */
const ARC_WORDS = Object.freeze(['救赎', '成长', '命运', '宿命', '反派', '注定', '从此', '蜕变', '逆袭'])
/** 「懂你」式替人抒情：叙事层生成文字不写。 */
const CLICHE_WORDS = Object.freeze(['懂你', '最懂你', '我懂你'])
/** 无锚总述（意义/旧看法层）。 */
const ALWAYS_RE = /我们一直|你总是|你从来|他永远|他从不|他就是|她总是|她从来/

/* ------------------------------------------------------------------ *
 * 小工具
 * ------------------------------------------------------------------ */
const str = (v) => (typeof v === 'string' ? v : (v == null ? '' : String(v)))
const clean = (s) => str(s).replace(/\s+/g, ' ').trim()
const clip = (s, n = 80) => {
  const t = clean(s)
  return t.length > n ? t.slice(0, n) + '…' : t
}
const uniq = (arr) => {
  const out = []
  for (const x of arr || []) if (x != null && !out.includes(x)) out.push(x)
  return out
}
const numId = (x) => {
  const raw = x && typeof x === 'object' ? (x.id ?? x.pointId ?? x.cardId ?? 0) : x
  const n = Number(raw)
  return Number.isFinite(n) && n > 0 ? n : 0
}
const numIds = (arr) => {
  const out = []
  for (const x of Array.isArray(arr) ? arr : []) {
    const n = numId(x)
    if (n && !out.includes(n)) out.push(n)
  }
  return out
}
const pad2 = (n) => String(n).padStart(2, '0')
const ymdOfMs = (ms) => {
  const n = Number(ms) || 0
  if (!n) return ''
  try {
    const d = new Date(n)
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate())
  } catch { return '' }
}
const ymdOfLocal = (y, m, d) => y + '-' + pad2(m) + '-' + pad2(d)
const isYmd = (s) => /^\d{4}-\d{2}-\d{2}$/.test(str(s))
const msOfYmd = (s) => {
  if (!isYmd(s)) return 0
  const [y, m, d] = s.split('-').map(Number)
  return new Date(y, m - 1, d).getTime()
}
const monthOf = (ymd) => (isYmd(ymd) ? ymd.slice(0, 7) : '')
const monthLabel = (ym) => {
  if (!/^\d{4}-\d{2}$/.test(str(ym))) return '时间没记准'
  const [y, m] = ym.split('-')
  return y + ' 年 ' + Number(m) + ' 月'
}
const fmtDate = (ms) => ymdOfMs(ms)

function isInsight(p) {
  return !!(p && typeof p === 'object' && p.kind === 'insight')
}
function isAlive(p) {
  return !!(p && typeof p === 'object' && !p.dead && !p.archived && !p.quarantined)
}
function isDream(p) {
  return !!(p && (p.origin === 'dream' || p.kind === 'dream'))
}
function byIdMap(points) {
  const m = new Map()
  for (const p of points || []) {
    const id = Number(p && p.id) || 0
    if (id) m.set(id, p)
  }
  return m
}

/** 一条卡的「事在」：eventDate 最准；其次 eventAt；再次非估 born；估的 born 不算。 */
function eventDateOfCard(p) {
  if (!p) return ''
  if (isYmd(p.eventDate)) return p.eventDate
  if (Number(p.eventAt) > 0) return ymdOfMs(p.eventAt)
  if (!p.bornEstimated && Number(p.born) > 0) return ymdOfMs(p.born)
  return ''
}
function eventTimeOfCard(p) {
  if (!p) return 0
  if (isYmd(p.eventDate)) return msOfYmd(p.eventDate)
  if (Number(p.eventAt) > 0) return Number(p.eventAt)
  if (!p.bornEstimated && Number(p.born) > 0) return Number(p.born)
  return 0
}
function learnedDateOfCard(p) {
  if (!p) return ''
  if (Number(p.learnedAt) > 0) return ymdOfMs(p.learnedAt)
  return ''
}
function learnedTimeOfCard(p) {
  return Number(p && p.learnedAt) > 0 ? Number(p.learnedAt) : 0
}
/** 从卡上拿 raw 指针（只带文件/行号/来源；不把原话正文写进故事线）。 */
function rawRefsOfCard(p, limit = 4) {
  const out = []
  const add = (r, fallbackSource = '') => {
    if (!r || typeof r !== 'object') return
    const file = str(r.file || r.rawRef || r.rawFile)
    const line = Number(r.line || r.rawLine || 0)
    if (!file || !line) return
    const key = file + ':' + line
    if (out.some((x) => x.key === key)) return
    const source = str(r.who || r.source || fallbackSource || (p && p.evidenceSource) || '') || 'raw'
    out.push({ key, file, line, source, self: !!(r.self || (p && p.evidenceSource === 'memory')) })
  }
  if (p) {
    add(p.evidenceRef, (p.evidenceRef && p.evidenceRef.who) || '')
    if (Array.isArray(p.evidenceRefs)) for (const r of p.evidenceRefs) add(r, '')
    else if (p.evidenceRefs && typeof p.evidenceRefs === 'object') add(p.evidenceRefs, '')
    if (p.rawRef && typeof p.rawRef === 'object') add(p.rawRef, '')
  }
  return out.slice(0, Math.max(0, limit)).map(({ key, ...rest }) => rest)
}
function rawLabel(rawRefs) {
  const xs = (rawRefs || []).slice(0, 2).map((r) => 'raw ' + r.file + ':' + r.line + (r.source === 'memory' ? '(落档)' : ''))
  return xs.join('、')
}
function anchorLabel(ids, rawRefs) {
  const a = (ids || []).map((x) => '#' + x).join('、')
  const r = rawLabel(rawRefs)
  return [a, r].filter(Boolean).join(' · ')
}

/** 认识/旧看法是否命中自动救赎弧/「懂你」文案（他自己的原话不拦）。 */
function copyHits(text, by) {
  if (by === '他说') return { arc: [], cliche: [] }
  const t = str(text)
  const arc = ARC_WORDS.filter((w) => t.includes(w))
  const cliche = CLICHE_WORDS.filter((w) => t.includes(w))
  return { arc, cliche }
}

/* ------------------------------------------------------------------ *
 * 变化账：changesOf
 * ------------------------------------------------------------------ */
/**
 * 旧→新变化账（只读）。只走链/factKey，不靠语义相似、不把 next/qualifies 当变化。
 * @param {object|object[]} data
 * @param {{ max?: number, now?: number }} opts
 * @returns {{changes:Array, unresolved:Array, stats:object}}
 */
export function changesOf(data, opts = {}) {
  const points = Array.isArray(data) ? data : (data && Array.isArray(data.points) ? data.points : [])
  const edges = Array.isArray(data && data.edges) ? data.edges : []
  const max = Math.max(1, Number(opts.max) || STORY_MAX)
  const now = Number(opts.now) || Date.now()
  const byId = byIdMap(points)
  const alive = (p) => !!(p && !p.dead && !p.archived && !p.quarantined)
  const chainNode = (p) => isAlive(p) // 旧卡有 validUntil 也算链上节点；归档/隔离/删除不算
  const skipped = []

  // 1) 显式链：字段与边。只认 supersede / corrects；不认 next / qualifies / abandons。
  const pairBases = new Map() // "old>new" -> Set(basis)
  const addPair = (oldId, newId, basis) => {
    const a = Number(oldId), b = Number(newId)
    if (!a || !b || a === b) return
    const o = byId.get(a), n = byId.get(b)
    if (!o || !n) { skipped.push({ reason: 'chain-missing-node', oldId: a, newId: b, basis }); return }
    if (!chainNode(o) || !chainNode(n)) { skipped.push({ reason: 'chain-dead-or-archived', oldId: a, newId: b, basis }); return }
    const key = a + '>' + b
    if (!pairBases.has(key)) pairBases.set(key, new Set())
    pairBases.get(key).add(basis)
  }
  for (const p of points) {
    if (!chainNode(p)) continue
    const id = Number(p.id) || 0
    if (!id) continue
    if (Number(p.supersededBy) > 0) addPair(id, Number(p.supersededBy), 'supersededBy')
    if (Array.isArray(p.supersedes)) for (const x of p.supersedes) addPair(numId(x), id, 'supersedes')
    else if (Number(p.supersedes) > 0) addPair(Number(p.supersedes), id, 'supersedes')
    if (Array.isArray(p.corrects)) for (const x of p.corrects) addPair(numId(x), id, 'corrects')
    else if (Number(p.corrects) > 0) addPair(Number(p.corrects), id, 'corrects')
  }
  for (const e of edges) {
    if (!e || typeof e !== 'object') continue
    const type = str(e.type || e.rel || e.kind).toLowerCase()
    if (!['supersede', 'supersedes', 'corrects'].includes(type)) continue
    const a = Number(e.a ?? e.from ?? e.source ?? 0)
    const b = Number(e.b ?? e.to ?? e.target ?? 0)
    addPair(a, b, type === 'corrects' ? 'corrects' : 'supersede-edge')
  }

  // 2) 同一 factKey 多版本：作为 fallback，只在链没连上时补相邻版本。
  const fkGroups = new Map()
  for (const p of points) {
    if (!chainNode(p) || isInsight(p)) continue
    const fk = clean(p.factKey)
    if (!fk) continue
    if (!fkGroups.has(fk)) fkGroups.set(fk, [])
    fkGroups.get(fk).push(p)
  }
  for (const [fk, list] of fkGroups) {
    if (list.length < 2) continue
    const sorted = list.slice().sort((a, b) => {
      const ta = eventTimeOfCard(a) || learnedTimeOfCard(a) || Number(a.id) || 0
      const tb = eventTimeOfCard(b) || learnedTimeOfCard(b) || Number(b.id) || 0
      return ta - tb || (Number(a.id) || 0) - (Number(b.id) || 0)
    })
    for (let i = 0; i + 1 < sorted.length; i++) {
      const a = sorted[i], b = sorted[i + 1]
      addPair(a.id, b.id, 'factKey')
    }
  }
  void now

  // 3) 每个旧节点只选一个后继：字段 supersededBy 优先，其次按新卡时间/ id。
  const priority = { supersededBy: 0, 'supersede-edge': 1, supersedes: 2, corrects: 3, factKey: 4 }
  const pairRank = (bases) => Math.min(...[...bases].map((b) => priority[b] ?? 9))
  const nextOf = new Map()
  const prevOf = new Map()
  const chosenPairBases = new Map()
  const byOld = new Map()
  for (const [key, bases] of pairBases) {
    const [a, b] = key.split('>').map(Number)
    if (!byOld.has(a)) byOld.set(a, [])
    byOld.get(a).push({ a, b, bases, key })
  }
  for (const [a, list] of byOld) {
    list.sort((x, y) => {
      const px = pairRank(x.bases), py = pairRank(y.bases)
      if (px !== py) return px - py
      const tx = eventTimeOfCard(byId.get(x.b)) || learnedTimeOfCard(byId.get(x.b)) || 0
      const ty = eventTimeOfCard(byId.get(y.b)) || learnedTimeOfCard(byId.get(y.b)) || 0
      return tx - ty || x.b - y.b
    })
    const pick = list[0]
    if (!pick) continue
    // 新节点只允许一个前驱；若已被别的旧卡占住，且不是同一对，跳过并记下。
    if (prevOf.has(pick.b) && prevOf.get(pick.b) !== a) {
      skipped.push({ reason: 'chain-ambiguous-prev', oldId: a, newId: pick.b, alsoOldId: prevOf.get(pick.b) })
      continue
    }
    nextOf.set(a, pick.b)
    prevOf.set(pick.b, a)
    chosenPairBases.set(pick.key, pick.bases)
  }

  // 4) 串成链。先从未被接替的起点走；剩下的（环/断头）按 id 兜底，防死循环。
  const chains = []
  const seen = new Set()
  const walk = (start) => {
    const nodes = []
    let cur = start
    while (cur && !seen.has(cur)) {
      seen.add(cur)
      nodes.push(byId.get(cur))
      cur = nextOf.get(cur) || 0
    }
    if (nodes.length >= 2) chains.push(nodes)
  }
  const starts = [...nextOf.keys()].filter((id) => !prevOf.has(id)).sort((a, b) => a - b)
  for (const s of starts) walk(s)
  for (const id of [...nextOf.keys()].sort((a, b) => a - b)) if (!seen.has(id)) walk(id)

  // 5) 每条相邻旧→新产出一条变化；同 factKey 把 factKey 也记进依据。
  const changes = []
  const changeByPair = new Map()
  for (const nodes of chains) {
    for (let i = 0; i + 1 < nodes.length; i++) {
      const old = nodes[i], n = nodes[i + 1]
      const a = Number(old.id), b = Number(n.id)
      const key = a + '>' + b
      const bases = new Set(chosenPairBases.get(key) || pairBases.get(key) || ['factKey'])
      if (clean(old.factKey) && clean(old.factKey) === clean(n.factKey)) bases.add('factKey')
      const baseList = [...bases].sort((x, y) => (priority[x] ?? 9) - (priority[y] ?? 9))
      const basis = baseList[0] || 'factKey'
      const c = classifyChange(old, n)
      const changeKind = c.kind || 'unspecified'
      const why = changeKind === 'unspecified'
        ? '只有旧→新链，没记到原因（不编）'
        : (c.why || '结构分类，不是动机推断')
      const oldDate = eventDateOfCard(old)
      const newDate = eventDateOfCard(n)
      const oldLearned = learnedDateOfCard(old)
      const newLearned = learnedDateOfCard(n)
      const oldEventKnown = !!oldDate
      const newEventKnown = !!newDate
      const oldAt = eventTimeOfCard(old) || learnedTimeOfCard(old) || 0
      const newAt = eventTimeOfCard(n) || learnedTimeOfCard(n) || 0
      // 落位只认新卡的事在/记在；新卡时间不明就放「时间没记准」，不拿旧卡时间顶。
      const positionAt = newAt
      const timeBasis = newEventKnown ? 'event' : (newLearned ? 'learned' : 'unknown')
      const oldAnchors = rawRefsOfCard(old)
      const newAnchors = rawRefsOfCard(n)
      const rawRefs = [...oldAnchors, ...newAnchors].filter((r, i, arr) => arr.findIndex((x) => x.file === r.file && x.line === r.line) === i)
      const oldLabel = '当时' + (oldDate ? '（' + oldDate + '）' : oldLearned ? '（记于 ' + oldLearned + '）' : '（时间没记准）')
      const newLabel = '现在' + (newDate ? '（' + newDate + '）' : newLearned ? '（记于 ' + newLearned + '）' : '（时间没记准）')
      const anchors = uniq([a, b])
      const history = nodes.slice(0, i + 2).map((x) => ({
        id: Number(x.id),
        title: clean(x.title || x.titleFull || ''),
        eventDate: eventDateOfCard(x),
        learnedDate: learnedDateOfCard(x),
        anchors: [Number(x.id)],
        rawRefs: rawRefsOfCard(x),
      }))
      const ch = {
        key: 'change:' + a + '>' + b,
        type: 'change',
        kind: 'change',
        changeKind,
        changeLabel: CHANGE_LABELS[changeKind] || CHANGE_LABELS.unspecified,
        oldId: a,
        newId: b,
        oldTitle: clean(old.title || old.titleFull || ''),
        newTitle: clean(n.title || n.titleFull || ''),
        title: clean(old.title || old.titleFull || '') + ' → ' + clean(n.title || n.titleFull || ''),
        oldDate,
        newDate,
        oldLearned,
        newLearned,
        oldEventKnown,
        newEventKnown,
        oldLabel,
        newLabel,
        changedAt: positionAt,
        positionAt,
        timeBasis,
        eventTimeKnown: newEventKnown,
        why,
        whySource: changeKind === 'unspecified' ? 'unknown' : 'structural',
        motivation: null,
        bases: baseList,
        basis,
        slot: (clean(old.factKey) && clean(old.factKey) === clean(n.factKey)) ? clean(old.factKey) : ('chain:' + nodes[0].id),
        current: {
          id: b,
          title: clean(n.title || n.titleFull || ''),
          eventDate: newDate,
          learnedDate: newLearned,
          anchors: [b],
          rawRefs: newAnchors,
        },
        old: {
          id: a,
          title: clean(old.title || old.titleFull || ''),
          eventDate: oldDate,
          learnedDate: oldLearned,
          anchors: [a],
          rawRefs: oldAnchors,
        },
        history,
        anchors,
        rawRefs,
        anchorLabel: anchorLabel(anchors, rawRefs),
        anchorCount: anchors.length + rawRefs.length,
        // 故事层是派生视图，不是新证据；变化本身有链/卡锚。
        derived: true,
        notEvidence: false,
        autoInject: false,
        autoPromote: false,
      }
      if (!changeByPair.has(key)) {
        changeByPair.set(key, ch)
        changes.push(ch)
      }
    }
  }

  changes.sort((x, y) => {
    const tx = x.positionAt || Number.MAX_SAFE_INTEGER
    const ty = y.positionAt || Number.MAX_SAFE_INTEGER
    return tx - ty || x.oldId - y.oldId || x.newId - y.newId
  })
  const truncated = changes.length > max
  const outChanges = truncated ? changes.slice(0, max) : changes

  // 6) 两说未决：有 conflictWith、但不在任何旧→新链上的单列；不硬合、不算旧→新。
  const chainPairs = new Set(changes.map((c) => c.oldId + '>' + c.newId))
  const inChain = new Set()
  for (const c of changes) { inChain.add(c.oldId); inChain.add(c.newId) }
  const unresolved = []
  const seenConflict = new Set()
  for (const p of points) {
    if (!chainNode(p) || !Array.isArray(p.conflictWith)) continue
    for (const x of p.conflictWith) {
      const other = numId(x)
      if (!other || other === Number(p.id)) continue
      const a = Math.min(Number(p.id), other), b = Math.max(Number(p.id), other)
      const k = a + '-' + b
      if (seenConflict.has(k)) continue
      seenConflict.add(k)
      if (chainPairs.has(a + '>' + b) || chainPairs.has(b + '>' + a)) continue
      if (inChain.has(a) && inChain.has(b)) continue // 同一链上的两说已被旧→新覆盖
      if (!byId.has(a) || !byId.has(b)) continue
      const why = typeof x === 'object' ? clean(x.why || x.note || '') : ''
      unresolved.push({
        a, b,
        titles: [clean(byId.get(a).title || ''), clean(byId.get(b).title || '')],
        why,
        anchors: [a, b],
        rawRefs: [...rawRefsOfCard(byId.get(a)), ...rawRefsOfCard(byId.get(b))].filter((r, i, arr) => arr.findIndex((y) => y.file === r.file && y.line === r.line) === i),
        label: '两说未决（不硬合）',
        autoInject: false,
        autoPromote: false,
      })
    }
  }
  unresolved.sort((x, y) => x.a - y.a || x.b - y.b)
  const anchored = outChanges.filter((c) => c.anchors.length > 0 || c.rawRefs.length > 0).length
  const basisCount = {}
  for (const c of outChanges) for (const b of c.bases) basisCount[b] = (basisCount[b] || 0) + 1
  return {
    changes: outChanges,
    unresolved,
    skipped,
    stats: {
      total: changes.length,
      changes: outChanges.length,
      truncated,
      anchored,
      anchorRate: outChanges.length ? anchored / outChanges.length : 1,
      unanchored: outChanges.length - anchored,
      basisCount,
      factKeys: fkGroups.size,
      unresolved: unresolved.length,
    },
  }
}

/* ------------------------------------------------------------------ *
 * 事件/认识/旧看法 → 故事条目
 * ------------------------------------------------------------------ */
function cardTags(p) {
  const tags = []
  if (p.gold) tags.push('里程碑')
  if (p.layer === 'core') tags.push('核心')
  if (p.factKey) tags.push('同键: ' + clean(p.factKey))
  if (p.kind === 'promise') tags.push('约定' + (p.promiseStatus ? '·' + p.promiseStatus : ''))
  if (p.bornEstimated) tags.push('born 是估的（不参与排序）')
  return tags
}
function cardEvent(p, extra = {}) {
  const id = Number(p.id) || 0
  const eventDate = eventDateOfCard(p)
  const learnedDate = learnedDateOfCard(p)
  const eventAt = eventTimeOfCard(p)
  const learnedAt = learnedTimeOfCard(p)
  const positionAt = eventAt || learnedAt || 0
  const timeBasis = eventDate ? 'event' : (learnedDate ? 'learned' : 'unknown')
  const rawRefs = rawRefsOfCard(p)
  const anchors = id ? [id] : []
  return {
    key: 'p:' + id,
    type: extra.type || (p.gold ? 'milestone' : 'event'),
    id,
    kind: p.kind || 'fact',
    layer: p.layer || 'experience',
    title: clean(p.title || p.titleFull || ''),
    eventDate,
    learnedDate,
    eventTimeKnown: !!eventDate,
    positionAt,
    positionKnown: !!positionAt,
    timeBasis,
    undated: !positionAt,
    bornEstimated: !!p.bornEstimated,
    tags: cardTags(p),
    factKey: clean(p.factKey),
    gold: !!p.gold,
    change: false,
    anchors,
    rawRefs,
    anchorLabel: anchorLabel(anchors, rawRefs),
    anchorCount: anchors.length + rawRefs.length,
    timeLabel: eventDate
      ? ('事在 ' + eventDate + (learnedDate ? ' · 记于 ' + learnedDate : ''))
      : (learnedDate
        ? ('事在没记准 · 记于 ' + learnedDate + '（按记于落位）')
        : '时间没记准（估的 born 不拿来排）'),
    autoInject: false,
    autoPromote: false,
    ...extra,
  }
}

function changeEvent(ch) {
  return {
    key: ch.key,
    type: 'change',
    id: ch.newId,
    kind: 'change',
    layer: 'change',
    title: ch.newTitle,
    oldTitle: ch.oldTitle,
    newTitle: ch.newTitle,
    oldId: ch.oldId,
    newId: ch.newId,
    changeKind: ch.changeKind,
    changeLabel: ch.changeLabel,
    why: ch.why,
    whySource: ch.whySource,
    motivation: null,
    bases: ch.bases,
    basis: ch.basis,
    oldDate: ch.oldDate,
    newDate: ch.newDate,
    oldLearned: ch.oldLearned,
    newLearned: ch.newLearned,
    oldLabel: ch.oldLabel,
    newLabel: ch.newLabel,
    eventDate: ch.newDate,
    learnedDate: ch.newLearned,
    eventTimeKnown: !!ch.newDate,
    positionAt: ch.positionAt,
    positionKnown: !!ch.positionAt,
    timeBasis: ch.timeBasis,
    undated: !ch.positionAt,
    bornEstimated: false,
    tags: ['旧→新', ch.changeLabel],
    gold: false,
    change: true,
    anchors: ch.anchors.slice(),
    rawRefs: ch.rawRefs.slice(),
    anchorLabel: ch.anchorLabel,
    anchorCount: ch.anchorCount,
    timeLabel: ch.oldLabel + ' → ' + ch.newLabel,
    autoInject: false,
    autoPromote: false,
  }
}

function insightEvent(m) {
  const anchors = uniq([m.insightId, ...(m.anchors || [])])
  return {
    key: 'insight:' + m.insightId,
    type: 'insight',
    id: m.insightId,
    kind: 'insight',
    layer: 'sediment',
    title: m.text,
    by: m.by,
    attribution: m.attribution,
    notEvidence: m.notEvidence,
    eventDate: '',
    learnedDate: m.asOf ? fmtDate(m.asOf) : '',
    eventTimeKnown: false,
    positionAt: m.asOf || 0,
    positionKnown: !!m.asOf,
    timeBasis: m.asOf ? 'learned' : 'unknown',
    undated: !m.asOf,
    bornEstimated: false,
    tags: ['认识（' + m.by + '）'],
    gold: false,
    change: false,
    span: m.span || null,
    spanLabel: m.spanLabel || '',
    anchors,
    insightIds: [m.insightId],
    evidenceIds: m.evidenceIds || [],
    counterIds: m.counterIds || [],
    rawRefs: m.rawRefs || [],
    anchorLabel: anchorLabel(anchors, m.rawRefs || []),
    anchorCount: anchors.length + (m.rawRefs || []).length,
    timeLabel: (m.asOf ? '记于 ' + fmtDate(m.asOf) : '记于时间没记准') + (m.spanLabel ? ' · ' + m.spanLabel : ''),
    autoInject: false,
    autoPromote: false,
  }
}

/* ------------------------------------------------------------------ *
 * 认识/旧看法：从 projection.narrativeOf 收，再套叙事门
 * ------------------------------------------------------------------ */
function rawQuoteOfCard(card) {
  if (!card) return ''
  return clean((card.evidenceRef && card.evidenceRef.quote) || card.sourceQuote || '')
}
function hisWordsOf(p, meaning, byId) {
  const n = (p && p.insight && typeof p.insight === 'object') ? p.insight : (p || {})
  const flagged = n.hisWords === true || (p && p.hisWords === true)
    || str(n.kind) === 'his-words' || str(n.attribution) === 'his-words'
    || str(n.by) === 'he'
  if (!flagged) return ''
  const quote = clean(n.rawQuote || n.quote || (p && p.rawQuote) || '')
  if (!quote) return ''
  for (const id of meaning.evidenceIds || []) {
    const card = byId.get(Number(id))
    if (!card) continue
    const isUser = str(card.evidenceSource) === 'user' || str(card.evidenceRef && card.evidenceRef.who) === 'user'
    const uq = rawQuoteOfCard(card)
    if (isUser && uq && uq.includes(quote)) return quote
  }
  return ''
}
function spanLabelOf(span, estimated) {
  if (!span || (!span.from && !span.to)) return ''
  const a = fmtDate(span.from || span.to)
  const b = fmtDate(span.to || span.from)
  return '事在范围 ' + (a === b ? a : (a + ' ～ ' + b)) + (estimated ? '（有估时）' : '')
}

function buildMeanings(narrative, byId, skipped) {
  const meanings = []
  for (const m of narrative.meanings || []) {
    const p = byId.get(Number(m.insightId))
    if (!p) { skipped.push({ area: 'meaning', insightId: m.insightId, reason: 'insight-missing' }); continue }
    const quote = hisWordsOf(p, m, byId)
    const by = quote ? '他说' : '我猜'
    const text = quote || m.text
    const hits = copyHits(text, by)
    if (hits.arc.length) { skipped.push({ area: 'meaning', insightId: m.insightId, reason: 'auto-arc', detail: hits.arc.join('、') }); continue }
    if (hits.cliche.length) { skipped.push({ area: 'meaning', insightId: m.insightId, reason: 'cliche', detail: hits.cliche.join('、') }); continue }
    const lh = labelHitsOf(text)
    if (lh.motiveAsFact.length) { skipped.push({ area: 'meaning', insightId: m.insightId, reason: 'motive-as-fact', detail: lh.motiveAsFact.join('、') }); continue }
    if (lh.motive.length && !hasHedge(text)) { skipped.push({ area: 'meaning', insightId: m.insightId, reason: 'motive-no-hedge', detail: lh.motive.join('、') }); continue }
    const evIds = numIds(m.evidenceIds)
    if (!evIds.length) { skipped.push({ area: 'meaning', insightId: m.insightId, reason: 'unanchored' }); continue }
    const rawRefs = []
    for (const id of evIds) for (const r of rawRefsOfCard(byId.get(id))) {
      if (!rawRefs.some((x) => x.file === r.file && x.line === r.line)) rawRefs.push(r)
    }
    const span = m.span && (m.span.from || m.span.to) ? { from: Number(m.span.from) || 0, to: Number(m.span.to) || 0 } : null
    const spanText = spanLabelOf(span, !!m.spanEstimated)
    const out = {
      ...m,
      kind: quote ? 'his-words' : 'her-reading',
      by,
      label: by,
      text,
      claim: m.text,
      anchors: numIds([...(m.anchors || []), ...evIds]),
      evidenceIds: evIds,
      rawRefs,
      span,
      spanLabel: spanText,
      whenLabel: m.asOf ? ('记于 ' + fmtDate(m.asOf)) : '记于时间没记准',
      asOfLabel: m.asOf ? fmtDate(m.asOf) : '',
      notEvidence: by !== '他说',
      attribution: quote ? 'his-words' : 'inference',
      source: quote ? 'active-insight:his-words' : 'active-insight',
      hedged: true,
      hedgedMotive: lh.motive.length > 0 && hasHedge(text),
      autoInject: false,
      autoPromote: false,
    }
    meanings.push(out)
  }
  meanings.sort((a, b) => (a.asOf || 0) - (b.asOf || 0) || a.insightId - b.insightId)
  return meanings
}

function buildOldViews(narrative, byId, skipped) {
  const out = []
  for (const o of narrative.oldViews || []) {
    const p = byId.get(Number(o.insightId))
    const text = clean(o.text)
    if (!text) { skipped.push({ area: 'oldView', insightId: o.insightId || 0, reason: 'empty-text' }); continue }
    const by = '我猜'
    const hits = copyHits(text, by)
    if (hits.arc.length) { skipped.push({ area: 'oldView', insightId: o.insightId || 0, reason: 'auto-arc', detail: hits.arc.join('、') }); continue }
    if (hits.cliche.length) { skipped.push({ area: 'oldView', insightId: o.insightId || 0, reason: 'cliche', detail: hits.cliche.join('、') }); continue }
    const lh = labelHitsOf(text)
    if (lh.motiveAsFact.length) { skipped.push({ area: 'oldView', insightId: o.insightId || 0, reason: 'motive-as-fact', detail: lh.motiveAsFact.join('、') }); continue }
    const evIds = numIds(o.evidenceIds)
    const anchors = numIds([...(o.anchors || []), ...evIds])
    if (!anchors.length) { skipped.push({ area: 'oldView', insightId: o.insightId || 0, reason: 'unanchored' }); continue }
    const rawRefs = []
    for (const id of anchors) for (const r of rawRefsOfCard(byId.get(id))) {
      if (!rawRefs.some((x) => x.file === r.file && x.line === r.line)) rawRefs.push(r)
    }
    const at = Number(o.retiredAt || o.asOf || (p && (p.retiredAt || p.learnedAt)) || 0) || 0
    const whenLabel = '当时（' + (at ? fmtDate(at) : '时间没记准') + '）'
    out.push({
      ...o,
      kind: 'her-reading',
      by,
      label: '当时这么看',
      text,
      anchors,
      evidenceIds: evIds,
      rawRefs,
      at,
      whenLabel,
      when: '当时',
      retiredDate: at ? fmtDate(at) : '',
      notEvidence: true,
      attribution: 'inference',
      autoInject: false,
      autoPromote: false,
    })
  }
  out.sort((a, b) => (a.at || 0) - (b.at || 0) || String(a.text).localeCompare(String(b.text)))
  return out
}

/* ------------------------------------------------------------------ *
 * 章节与选条
 * ------------------------------------------------------------------ */
function scoreCore(p, now) {
  const imp = Number(p.imp) || 0
  const ar = Math.min(10, Math.max(0, Number(p.arousal) || 0))
  const pol = Number(p.polarity) || 0
  const rec = Number(p.recallCount) || 0
  const seen = Number(p.lastSeen) || 0
  const recent = seen && now - seen < 14 * 86400000 ? 0.15 : 0
  return imp * 2 + ar * 0.25 + (pol !== 0 ? 0.15 : 0) + (rec > 50 ? 0.15 : 0) + recent
}
function pickCore(candidates, want, now) {
  if (want <= 0 || !candidates.length) return []
  const ranked = candidates.slice().sort((a, b) => scoreCore(b.p, now) - scoreCore(a.p, now) || (a.positionAt - b.positionAt) || (Number(a.p.id) - Number(b.p.id)))
  const picked = []
  const pickedIds = new Set()
  const weekOf = (ms) => Math.floor(ms / (7 * 86400000))
  const dayOf = (ms) => Math.floor(ms / 86400000)
  const weeks = new Map()
  for (const c of ranked) {
    if (!c.positionAt) continue
    const w = weekOf(c.positionAt)
    if (!weeks.has(w)) weeks.set(w, [])
    weeks.get(w).push(c)
  }
  // 第一轮：每个自然周（7 天桶，只用于抽样，不用于章节）取分最高的一条，防止某一天刷屏。
  for (const list of [...weeks.values()].sort((a, b) => a[0].positionAt - b[0].positionAt)) {
    if (picked.length >= want) break
    const c = list[0]
    if (!c || pickedIds.has(c.id)) continue
    picked.push(c); pickedIds.add(c.id)
  }
  // 第二轮：按分数补，同一天最多 2 条。
  const dayCount = new Map()
  for (const c of picked) dayCount.set(dayOf(c.positionAt), (dayCount.get(dayOf(c.positionAt)) || 0) + 1)
  for (const c of ranked) {
    if (picked.length >= want) break
    if (pickedIds.has(c.id) || !c.positionAt) continue
    const d = dayOf(c.positionAt)
    if ((dayCount.get(d) || 0) >= 2) continue
    picked.push(c); pickedIds.add(c.id); dayCount.set(d, (dayCount.get(d) || 0) + 1)
  }
  return picked
}

function chapterKeyOfEvent(ev) {
  if (!ev) return ''
  if (isYmd(ev.eventDate)) return monthOf(ev.eventDate)
  if (isYmd(ev.learnedDate)) return monthOf(ev.learnedDate)
  if (ev.positionAt) return monthOf(fmtDate(ev.positionAt))
  return ''
}
function chapterTitleOf(ym) {
  return monthLabel(ym)
}

function buildChapters(events, changes) {
  const groups = new Map()
  for (const ev of events) {
    if (ev.undated || !ev.positionAt) continue
    const ym = chapterKeyOfEvent(ev)
    if (!ym) continue
    if (!groups.has(ym)) groups.set(ym, [])
    groups.get(ym).push(ev)
  }
  const chapters = []
  const loose = []
  for (const ym of [...groups.keys()].sort()) {
    const list = groups.get(ym)
    if (list.length < 2) { loose.push(...list); continue } // 章节需 ≥2 事件；单条不硬凑
    const keys = list.map((e) => e.key)
    const times = list.map((e) => e.positionAt).filter(Boolean)
    const from = Math.min(...times), to = Math.max(...times)
    const changeKeys = list.filter((e) => e.change).map((e) => e.key)
    const turnings = list.filter((e) => e.change).map((e) => {
      const ch = changes.find((c) => c.key === e.key)
      return ch ? {
        before: { id: ch.oldId, title: ch.oldTitle, dateLabel: ch.oldLabel },
        after: { id: ch.newId, title: ch.newTitle, dateLabel: ch.newLabel },
        whatChanged: ch.oldTitle + ' → ' + ch.newTitle,
        changeKind: ch.changeKind,
        changeLabel: ch.changeLabel,
        why: ch.why,
        // 因果没记到就写未知；不替他把原因写成「为了…」。
        cause: '未知（没记到原因，不编）',
        causeKind: 'unknown',
        anchors: ch.anchors,
        rawRefs: ch.rawRefs,
      } : null
    }).filter(Boolean)
    const his = list.filter((e) => e.by === '他说')
    const mine = list.filter((e) => e.type === 'insight' && e.by === '我猜')
    chapters.push({
      chapterId: ym,
      label: chapterTitleOf(ym),
      span: { from, to, fromDate: fmtDate(from), toDate: fmtDate(to) },
      eventKeys: keys,
      count: list.length,
      changeKeys,
      turnings,
      // 兼容研究稿字段：有变化就是转折；没有变化就不硬造。
      turning: turnings.length ? turnings[0] : null,
      hisFrame: his.length ? his.map((e) => e.title).join('；') : '',
      myView: mine.map((e) => ({ by: '我猜', text: e.title, insightId: e.id, anchors: e.anchors })),
      summary: '这一章记到 ' + list.length + ' 条主线' + (turnings.length ? '（旧→新 ' + turnings.length + ' 条）' : '') + (mine.length ? '（认识 ' + mine.length + ' 条）' : '') + '。',
      summaryBy: 'counts',
      byMonth: true,
      autoInject: false,
      autoPromote: false,
    })
  }
  return { chapters, loose }
}

/* ------------------------------------------------------------------ *
 * 故事线主函数
 * ------------------------------------------------------------------ */
/**
 * @param {object|object[]} data
 * @param {{ mode?: 'changes'|'full', dream?: boolean, max?: number, now?: number }} opts
 */
export function buildStoryline(data, opts = {}) {
  const points = Array.isArray(data) ? data : (data && Array.isArray(data.points) ? data.points : [])
  const edges = Array.isArray(data && data.edges) ? data.edges : []
  const now = Number(opts.now) || Date.now()
  const mode = STORY_MODES.includes(opts.mode) ? opts.mode : 'changes'
  const max = Math.max(1, Math.min(STORY_MAX, Number(opts.max) || STORY_MAX))
  const includeDream = opts.dream === true
  const byId = byIdMap(points)
  const storyData = { points, edges, relations: (data && data.relations) || [] }
  const skipped = []

  // 1) 变化账：只走链/factKey。
  const chg = changesOf(storyData, { max: STORY_MAX, now })
  const changes = chg.changes
  const unresolved = chg.unresolved
  for (const s of chg.skipped || []) skipped.push({ area: 'change', ...s })

  // 2) 意义层与旧看法：复用 R-P2-08 投影，再过故事线门（锚、他说/我猜、当时、反弧）。
  const narrative = narrativeOf(storyData, { now, max: STORY_MAX, maxOldViews: 20 })
  const meanings = buildMeanings(narrative, byId, skipped)
  const oldViews = buildOldViews(narrative, byId, skipped)
  for (const s of narrative.skipped || []) {
    if (s.reason === 'label-oldview' || s.reason === 'motive-oldview' || s.reason === 'unanchored-oldview') continue
    skipped.push({ area: 'projection', ...s })
  }

  // 3) 选事件：变化 → 认识 → 里程碑 → factKey 最新 → 少量核心。
  const selected = []
  const selectedKeys = new Set()
  const coveredCards = new Set()
  const addEvent = (ev) => {
    if (!ev || !ev.key || selectedKeys.has(ev.key)) return false
    if (selected.length >= max) return false
    selected.push(ev); selectedKeys.add(ev.key)
    if (ev.type === 'change') { coveredCards.add(ev.oldId); coveredCards.add(ev.newId) }
    else if (ev.type !== 'insight' && ev.id) coveredCards.add(ev.id)
    return true
  }

  // 3a) 旧→新（必须优先，保证 ≥3 条时有位置；变化也另在 changes 里）
  for (const ch of changes) {
    addEvent(changeEvent(ch))
    if (selected.length >= max) break
  }
  // 3b) active 认识：按 learnedAt 落位，带 span
  for (const m of meanings) addEvent(insightEvent(m))
  // 3c) gold 里程碑（时间不明也保留，标「时间没记准」，不按估 born 排）
  const golds = points.filter((p) => isAlive(p) && !isInsight(p) && !isDream(p) && p.gold)
    .filter((p) => !coveredCards.has(Number(p.id)))
    .sort((a, b) => (eventTimeOfCard(a) || learnedTimeOfCard(a) || 0) - (eventTimeOfCard(b) || learnedTimeOfCard(b) || 0) || Number(a.id) - Number(b.id))
  for (const p of golds) addEvent(cardEvent(p, { type: 'milestone' }))

  // 3d) factKey 最新（每个键只出最新现行版本；旧版本应由链/变化覆盖）
  const fkGroups = new Map()
  for (const p of points) {
    if (!isAlive(p) || isInsight(p) || isDream(p)) continue
    const fk = clean(p.factKey)
    if (!fk) continue
    if (!fkGroups.has(fk)) fkGroups.set(fk, [])
    fkGroups.get(fk).push(p)
  }
  const fkLatest = []
  for (const [fk, list] of fkGroups) {
    const current = list.filter((p) => !p.supersededBy && !(Number(p.validUntil) > 0 && Number(p.validUntil) <= now))
    if (!current.length) continue
    current.sort((a, b) => (eventTimeOfCard(b) || learnedTimeOfCard(b) || 0) - (eventTimeOfCard(a) || learnedTimeOfCard(a) || 0) || Number(b.id) - Number(a.id))
    const p = current[0]
    if (p && !coveredCards.has(Number(p.id))) fkLatest.push({ p, fk })
  }
  fkLatest.sort((a, b) => (eventTimeOfCard(a.p) || learnedTimeOfCard(a.p) || 0) - (eventTimeOfCard(b.p) || learnedTimeOfCard(b.p) || 0) || Number(a.p.id) - Number(b.p.id))
  for (const { p, fk } of fkLatest) addEvent(cardEvent(p, { type: 'fact', factKey: fk, tags: uniq([...cardTags(p), 'factKey 最新']) }))

  // 3e) 少量核心里程碑（宽表 full 才多列；默认只取少量，且按 7 天桶抽样，避免某一天刷屏）
  const remaining = max - selected.length
  if (remaining > 0) {
    const coreCands = []
    for (const p of points) {
      if (!isAlive(p) || isInsight(p) || isDream(p)) continue
      if (p.layer !== 'core') continue
      if (p.supersededBy) continue
      if (Number(p.validUntil) > 0 && Number(p.validUntil) <= now) continue
      const id = Number(p.id) || 0
      if (!id || coveredCards.has(id)) continue
      const eventDate = eventDateOfCard(p)
      const learnedDate = learnedDateOfCard(p)
      const positionAt = eventTimeOfCard(p) || learnedTimeOfCard(p) || 0
      if (!positionAt) {
        // 时间不明的核心卡默认不塞进主线；full 模式在没别的东西时才垫底。
        if (mode === 'full') coreCands.push({ id, p, positionAt: 0, eventDate, learnedDate, undatedCandidate: true })
        continue
      }
      coreCands.push({ id, p, positionAt, eventDate, learnedDate })
    }
    const want = mode === 'full' ? remaining : Math.min(12, remaining)
    const dated = coreCands.filter((c) => c.positionAt > 0)
    const undatedCands = coreCands.filter((c) => !c.positionAt)
    let picked = pickCore(dated, want, now)
    // 老库整库没有事件日时，至少让「这一路」有内容：只标时间没记准，不按估 born 排。
    if (!picked.length && selected.length === 0 && undatedCands.length) {
      const fallback = undatedCands.sort((a, b) => scoreCore(b.p, now) - scoreCore(a.p, now) || a.id - b.id).slice(0, Math.min(12, remaining))
      picked = fallback
    }
    for (const c of picked) addEvent(cardEvent(c.p, { type: 'event' }))
  }

  // 4) 排序：有位置的按位置升序；同一时刻按「变化 > 认识 > 里程碑 > factKey > 核心」；
  //    没位置的统一放最后（不排先后）。positionAt 从不来自估的 born。
  const prio = (e) => (e.type === 'change' ? 0 : e.type === 'insight' ? 1 : e.gold ? 2 : e.factKey ? 3 : e.layer === 'core' ? 4 : 5)
  selected.sort((a, b) => {
    const ta = a.positionAt || Number.MAX_SAFE_INTEGER
    const tb = b.positionAt || Number.MAX_SAFE_INTEGER
    return ta - tb || prio(a) - prio(b) || (Number(a.id) || 0) - (Number(b.id) || 0) || String(a.key).localeCompare(String(b.key))
  })
  const undated = selected.filter((e) => !e.positionAt)

  // 5) 章节：只按自然月；单章 ≥2 事件；不再 30 天一段。
  const { chapters, loose } = buildChapters(selected, changes)

  // 6) 梦境单独一栏（默认不混进主线）
  let dreams = []
  if (includeDream) {
    dreams = points.filter((p) => isAlive(p) && isDream(p)).map((p) => cardEvent(p, { type: 'dream' }))
      .sort((a, b) => (a.positionAt || Number.MAX_SAFE_INTEGER) - (b.positionAt || Number.MAX_SAFE_INTEGER) || a.id - b.id)
  }

  // 7) 跨度：按已落位事件的实际范围；不拿估 born 撑。
  const times = selected.map((e) => e.positionAt).filter((n) => n > 0)
  let span = null
  if (times.length) {
    const from = Math.min(...times), to = Math.max(...times)
    span = { from, to, fromDate: fmtDate(from), toDate: fmtDate(to), days: Math.max(0, Math.floor((to - from) / 86400000)) }
  }

  // 8) 口径与审计
  const rules = {
    orderBy: 'eventAt/eventDate/非估 born/learnedAt；估的 born 不参与排序',
    chaptersBy: '自然月（calendar month），不是 30 天年表',
    changesOnlyByChainOrFactKey: true,
    everyItemAnchored: true,
    oldViewsMarkedThen: true,
    meaningsOnlyHisWordsOrHerGuess: true,
    noMotiveAsFact: true,
    noAutoRescueArc: true,
    noAutoInject: true,
    noAutoPromote: true,
    notEvidence: true,
    maxEvents: max,
  }
  const stats = {
    mode,
    events: selected.length,
    max,
    changes: changes.length,
    changesInEvents: selected.filter((e) => e.change).length,
    meanings: meanings.length,
    oldViews: oldViews.length,
    chapters: chapters.length,
    looseEvents: loose.length,
    undated: undated.length,
    dreams: dreams.length,
    unresolved: unresolved.length,
    activeInsights: narrative.stats.activeInsights,
    insights: narrative.stats.insights,
    anchors: selected.reduce((n, e) => n + (e.anchorCount || 0), 0),
    anchorRate: selected.length ? selected.filter((e) => (e.anchorCount || 0) > 0).length / selected.length : 1,
    changesAnchorRate: changes.length ? changes.filter((c) => c.anchorCount > 0).length / changes.length : 1,
    rawAnchored: selected.filter((e) => (e.rawRefs || []).length > 0).length,
    skipped: skipped.length,
    truncated: chg.stats.truncated || selected.length >= max,
  }
  const story = {
    version: 2,
    mode,
    label: STORY_LABEL,
    rules,
    span,
    chapters,
    events: selected,
    changes,
    meanings,
    oldViews,
    unresolved,
    undated,
    loose,
    dreams,
    skipped,
    stats,
    // 兼容旧调用：eras=章节数、items=主线条数。
    eras: chapters.length,
    items: selected.length,
    itemCount: selected.length,
  }
  story.text = formatStory(story)
  story.audit = auditStoryline(story, { data: storyData })
  return story
}

/* ------------------------------------------------------------------ *
 * 审计：验收逐条复算（不是橡皮图章）
 * ------------------------------------------------------------------ */
export function auditStoryline(story, opts = {}) {
  const events = story.events || []
  const changes = story.changes || []
  const meanings = story.meanings || []
  const oldViews = story.oldViews || []
  const chapters = story.chapters || []
  const points = opts && opts.data && Array.isArray(opts.data.points) ? opts.data.points : null
  const idSet = points ? new Set(points.map((p) => Number(p && p.id) || 0).filter(Boolean)) : null
  const checks = {}
  const fail = []
  const add = (name, ok, detail = '') => {
    let pass = !!ok
    let det = detail
    if (ok && typeof ok === 'object' && typeof ok.ok === 'boolean') {
      pass = ok.ok
      det = ok.detail || ''
    }
    checks[name] = { ok: pass, ...(det ? { detail: det } : {}) }
    if (!pass) fail.push(name + (det ? ': ' + det : ''))
  }

  add('max40', events.length <= (story.stats && story.stats.max || STORY_MAX), 'events=' + events.length)
  add('eventsSorted', (() => {
    let last = -1
    for (const e of events) {
      if (!e.positionAt) continue
      if (e.positionAt < last) return false
      last = e.positionAt
    }
    return true
  })())
  add('undatedLast', (() => {
    let seenUndated = false
    for (const e of events) {
      if (!e.positionAt) seenUndated = true
      else if (seenUndated) return false
    }
    return true
  })())
  add('noEstimatedBornOrder', events.every((e) => !e.orderBasis || e.orderBasis !== 'born-estimated'))
  add('changesOnlyChainOrFactKey', changes.every((c) => Array.isArray(c.bases) && c.bases.length > 0 && c.bases.every((b) => CHAIN_BASES.includes(b))))
  add('anchorsEveryItem', events.every((e) => (e.anchors || []).length > 0 || (e.rawRefs || []).length > 0), events.filter((e) => !(e.anchors || []).length && !(e.rawRefs || []).length).map((e) => e.key).join(','))
  add('changesAnchored', changes.every((c) => (c.anchors || []).length > 0 && (c.evidenceIds === undefined || c.evidenceIds.length === 0 || c.evidenceIds.every((id) => c.anchors.includes(id)))))
  add('meaningsAnchored', meanings.every((m) => (m.anchors || []).length > 0 && (m.evidenceIds || []).length > 0))
  add('oldViewsAnchored', oldViews.every((o) => (o.anchors || []).length > 0))
  add('anchorsResolve', (() => {
    if (!idSet) return { ok: true }
    const bad = []
    const checkIds = (label, ids) => {
      for (const id of ids || []) {
        const n = Number(id) || 0
        if (!n || !idSet.has(n)) bad.push(label + ':#' + id)
      }
    }
    for (const e of events) checkIds('event:' + e.key, e.anchors || [])
    for (const c of changes) checkIds('change:' + c.key, c.anchors || [])
    for (const m of meanings) {
      checkIds('meaning:' + (m.insightId || 0), m.evidenceIds || [])
      checkIds('meaning:' + (m.insightId || 0), m.anchors || [])
    }
    for (const o of oldViews) checkIds('oldView:' + (o.insightId || 0), o.anchors || [])
    return { ok: bad.length === 0, detail: bad.slice(0, 4).join('、') }
  })())
  add('meaningsLabel', meanings.every((m) => m.by === '他说' || m.by === '我猜'))
  add('oldViewsThen', oldViews.every((o) => String(o.whenLabel || '').startsWith('当时') && (o.by === '他说' || o.by === '我猜')))
  add('oldViewsKept', oldViews.every((o) => o.notEvidence === true))
  add('noAutoArc', (() => {
    const fields = []
    for (const m of meanings) fields.push(m.text)
    for (const o of oldViews) fields.push(o.text)
    for (const c of chapters) fields.push(c.label, c.summary || '')
    for (const c of changes) fields.push(c.changeLabel, c.why || '')
    const hits = []
    for (const t of fields) for (const w of ARC_WORDS) if (String(t).includes(w)) hits.push(w + ':' + clip(t, 24))
    return { ok: hits.length === 0, detail: hits.slice(0, 4).join('、') }
  })())
  add('noCliche', (() => {
    const fields = [...meanings.map((m) => m.text), ...oldViews.map((o) => o.text), ...chapters.map((c) => c.label + ' ' + (c.summary || ''))]
    const hits = []
    for (const t of fields) for (const w of CLICHE_WORDS) if (String(t).includes(w)) hits.push(w)
    return { ok: hits.length === 0, detail: hits.join('、') }
  })())
  add('noUnanchoredAlways', (() => {
    const fields = [...meanings.map((m) => m.text), ...oldViews.map((o) => o.text), ...chapters.map((c) => c.summary || '')]
    const hits = fields.filter((t) => ALWAYS_RE.test(String(t))).map((t) => clip(t, 28))
    return { ok: hits.length === 0, detail: hits.slice(0, 3).join('、') }
  })())
  add('noMotiveAsFact', (() => {
    const fields = [...meanings.map((m) => m.text), ...oldViews.map((o) => o.text)]
    const bad = []
    for (const t of fields) {
      const h = labelHitsOf(t)
      if (h.motiveAsFact.length) bad.push(h.motiveAsFact.join('、'))
    }
    return { ok: bad.length === 0, detail: bad.slice(0, 3).join('、') }
  })())
  add('chaptersMin2', chapters.every((c) => (c.eventKeys || []).length >= 2))
  add('chaptersNoOverlap', (() => {
    const seen = new Set()
    for (const c of chapters) for (const k of c.eventKeys || []) {
      if (seen.has(k)) return false
      seen.add(k)
    }
    return true
  })())
  add('not30DayEras', (() => {
    const bad = chapters.filter((c) => /30\s*天|最近\s*30|天前/.test(String(c.label || '') + ' ' + String(c.chapterId || '')))
    return { ok: bad.length === 0, detail: bad.map((c) => c.label).join('、') }
  })())
  add('chaptersByMonth', chapters.every((c) => /^\d{4}-\d{2}$/.test(String(c.chapterId || '')) && /^\d{4} 年 \d{1,2} 月$/.test(String(c.label || ''))))
  add('noAutoInject', story.rules && story.rules.noAutoInject === true && story.rules.noAutoPromote === true)
  add('textAnchors', (() => {
    const t = String(story.text || '')
    // 有旧→新时必须把锚写进文本。
    if (changes.length && !/#\d+/.test(t)) return { ok: false, detail: '有变化但文本没出现锚' }
    return { ok: true }
  })())

  const out = {
    ok: fail.length === 0,
    checks,
    failed: fail,
    counts: {
      events: events.length,
      changes: changes.length,
      meanings: meanings.length,
      oldViews: oldViews.length,
      chapters: chapters.length,
      undated: (story.undated || []).length,
      unresolved: (story.unresolved || []).length,
      unanchoredEvents: events.filter((e) => !(e.anchors || []).length && !(e.rawRefs || []).length).length,
      unanchoredChanges: changes.filter((c) => !(c.anchors || []).length).length,
      unanchoredMeanings: meanings.filter((m) => !(m.anchors || []).length).length,
      unanchoredOldViews: oldViews.filter((o) => !(o.anchors || []).length).length,
      unresolvedAnchors: idSet ? [
        ...events.flatMap((e) => (e.anchors || []).filter((id) => !idSet.has(Number(id))).map((id) => 'event:' + e.key + ':#' + id)),
        ...changes.flatMap((c) => (c.anchors || []).filter((id) => !idSet.has(Number(id))).map((id) => 'change:' + c.key + ':#' + id)),
        ...meanings.flatMap((m) => [...(m.evidenceIds || []), ...(m.anchors || [])].filter((id) => !idSet.has(Number(id))).map((id) => 'meaning:' + m.insightId + ':#' + id)),
        ...oldViews.flatMap((o) => (o.anchors || []).filter((id) => !idSet.has(Number(id))).map((id) => 'oldView:' + o.insightId + ':#' + id)),
      ].length : 0,
    },
  }
  // 顶层 audit 也带 unanchored=合计，方便脚本/验收直接读。
  out.unanchored = out.counts.unanchoredEvents + out.counts.unanchoredChanges + out.counts.unanchoredMeanings + out.counts.unanchoredOldViews
  out.anchorRate = events.length ? (events.length - out.counts.unanchoredEvents) / events.length : 1
  return out
}

/* ------------------------------------------------------------------ *
 * 人话输出
 * ------------------------------------------------------------------ */
function changeLine(ch) {
  return '★ 旧→新｜' + clip(ch.oldTitle, 46) + '（#' + ch.oldId + '，' + ch.oldLabel + '）→ ' + clip(ch.newTitle, 46) + '（#' + ch.newId + '，' + ch.newLabel + '）\n'
    + '  为什么：' + ch.why + '｜依据：' + (ch.bases || []).join('+') + '｜锚：' + ch.anchorLabel
}
function eventLine(e, changesByKey) {
  if (e.type === 'change') {
    const ch = changesByKey.get(e.key)
    return ch ? changeLine(ch) : ('★ 旧→新｜' + clip(e.title, 80) + '｜锚：' + e.anchorLabel)
  }
  if (e.type === 'insight') {
    return '◆ 认识（' + e.by + '）｜' + clip(e.title, 100) + '\n  ' + e.timeLabel + '｜锚：' + e.anchorLabel + (e.by === '我猜' ? '（我猜，不是事实）' : '（原话，仍不是事实清单）')
  }
  const star = e.gold ? '★ ' : (e.layer === 'core' ? '· ' : '· ')
  const d = e.eventDate || (e.learnedDate ? ('记于 ' + e.learnedDate) : '时间没记准')
  return star + d + '｜' + clip(e.title, 90) + '\n  ' + e.timeLabel + '｜锚：' + e.anchorLabel
}

export function formatStory(story) {
  const s = story || {}
  const events = s.events || []
  const changes = s.changes || []
  const meanings = s.meanings || []
  const oldViews = s.oldViews || []
  const chapters = s.chapters || []
  const changesByKey = new Map(changes.map((c) => [c.key, c]))
  const lines = []
  lines.push('【她这一路】' + (s.mode === 'full' ? '（完整视图）' : '（变化视图）') + ' · 只读 · 不是证据 · 不自动注入')
  lines.push('按事件日/记于排；按自然月分章（不是 30 天年表）；旧→新只走链/factKey；没记到原因不编。')
  if (s.span) lines.push('跨度：' + s.span.fromDate + ' ～ ' + s.span.toDate + '（' + s.span.days + ' 天）')
  lines.push('主线 ' + events.length + '/' + ((s.stats && s.stats.max) || STORY_MAX) + ' 条 · 旧→新 ' + changes.length + ' 条 · 意义 ' + meanings.length + ' 条 · 旧看法 ' + oldViews.length + ' 条 · 章节 ' + chapters.length + ' 个')
  lines.push('')

  // 章节 + 散条 + 时间不明
  if (!events.length) {
    lines.push('还没有能串成线的记录。')
  } else {
    const byKey = new Map(events.map((e) => [e.key, e]))
    const shown = new Set()
    for (let i = 0; i < chapters.length; i++) {
      const c = chapters[i]
      lines.push('【章节 ' + (i + 1) + ' · ' + c.label + '（' + c.span.fromDate + ' ～ ' + c.span.toDate + '，' + c.count + ' 条）】')
      for (const k of c.eventKeys) {
        const e = byKey.get(k)
        if (!e) continue
        shown.add(k)
        lines.push(eventLine(e, changesByKey))
      }
      lines.push('')
    }
    const loose = (s.loose || []).filter((e) => !shown.has(e.key))
    if (loose.length) {
      lines.push('【未成章（单条，不硬凑章节；仍按事件日）】')
      for (const e of loose) { shown.add(e.key); lines.push(eventLine(e, changesByKey)) }
      lines.push('')
    }
    const rest = events.filter((e) => !shown.has(e.key))
    if (rest.length) {
      lines.push('【时间没记准（不排先后；估的 born 不拿来排）】')
      for (const e of rest) lines.push(eventLine(e, changesByKey))
      lines.push('')
    }
  }

  // 旧→新专节（被问「我们怎么变的」时，这一节就是答案骨架）
  lines.push('【我们怎么变的（旧→新）】' + changes.length + ' 条；有锚 ' + changes.filter((c) => c.anchorCount > 0).length + '/' + changes.length)
  if (!changes.length) {
    lines.push('· 没记到旧→新变化（只走链/factKey；没链就说没记到，不编）。')
  } else {
    for (const ch of changes) lines.push(changeLine(ch))
  }
  lines.push('')

  // 意义
  lines.push('【她的看法（意义，只标「他说/我猜」）】' + meanings.length + ' 条')
  if (!meanings.length) {
    lines.push('· 现在 0 条 active 认识——不是没接，是还没有够格的认识（proposed 不算）。')
  } else {
    for (const m of meanings) {
      lines.push('· [' + m.by + '] ' + m.text + (m.scope ? '（范围：' + clip(m.scope, 40) + '）' : '') + '｜' + m.whenLabel + (m.spanLabel ? '｜' + m.spanLabel : '') + '｜锚：' + anchorLabel(m.anchors, m.rawRefs))
      if (m.by === '我猜') lines.push('  （我推的，不是事实；可反驳：' + clip(m.falsifier || '还没写怎么算错', 50) + '）')
    }
  }
  lines.push('')

  // 旧看法
  lines.push('【旧看法（当时）】' + oldViews.length + ' 条（留着不删；不把当时当现在）')
  if (!oldViews.length) {
    lines.push('· 现在 0 条旧看法（还没有退休/改口的认识）；被接替的旧记录看上面的「当时 → 现在」。')
  } else {
    for (const o of oldViews) {
      lines.push('· ' + o.whenLabel + '：' + o.text + '｜锚：' + anchorLabel(o.anchors, o.rawRefs) + (o.replacedBy ? '｜现在见：' + clip(o.replacedBy, 60) : ''))
    }
  }
  lines.push('')

  // 两说未决
  if ((s.unresolved || []).length) {
    lines.push('【两说未决（不硬合，不算旧→新）】' + s.unresolved.length + ' 对')
    for (const u of s.unresolved) lines.push('· #' + u.a + ' × #' + u.b + '：' + clip(u.titles[0], 36) + ' ⇄ ' + clip(u.titles[1], 36) + (u.why ? '（' + clip(u.why, 60) + '）' : '') + '｜锚：#' + u.a + '、#' + u.b)
    lines.push('')
  }

  // 梦
  if ((s.dreams || []).length) {
    lines.push('【她做过的梦】' + s.dreams.length + ' 条（默认不混进主线）')
    for (const d of s.dreams.slice(0, 20)) lines.push('· ' + (d.eventDate || d.learnedDate || '时间没记准') + '｜' + clip(d.title, 80) + '｜锚：' + d.anchorLabel)
    lines.push('')
  }

  lines.push('（只读派生：不落库、不自动注入、不自动晋升；旧看法不是现在；「我猜」不是事实；估的 born 不排事件。）')
  return lines.join('\n').trim()
}

/* ------------------------------------------------------------------ *
 * 「我们怎么变的」问句入口（只读；不自动注入）
 * ------------------------------------------------------------------ */
const STORY_Q_RE = /(?:我们|咱们|咱俩|咱两|你我|你和我|这一路|这一段|这段关系).{0,14}(?:怎么|如何|怎样|哪里|哪儿|哪些).{0,10}(?:变|走到|过来|成了|不同|不一样)|(?:我们|咱们|咱俩|咱两).{0,8}(?:变了|变化|变了没|变了吗)|你以前(?:怎么|如何|咋)(?:看|想)|以前.{0,6}现在.{0,10}(?:变|看法|不同)|(?:我们|咱们).{0,8}的变化|这一路.{0,8}(?:怎么|变化|变)/

export function looksLikeStoryQuestion(question) {
  return STORY_Q_RE.test(str(question))
}

/**
 * 被问「我们怎么变的 / 这一路怎么变 / 你以前怎么看」时的只读回答骨架。
 * 只走 changesOf；每条都给锚；没记到原因不编；不做动机推断。
 * @returns {{hit:boolean, question:string, text:string, changes:Array, meanings:Array, oldViews:Array, anchors:number[], anchorRate:number, reason?:string}}
 */
export function answerStoryQuestion(question, data, opts = {}) {
  const q = clean(question)
  if (!looksLikeStoryQuestion(q)) return { hit: false, question: q, reason: 'not-story-question', text: '', changes: [], meanings: [], oldViews: [], anchors: [], anchorRate: 0 }
  const story = buildStoryline(data, { ...opts, mode: 'changes' })
  const changes = story.changes || []
  const meanings = story.meanings || []
  const oldViews = story.oldViews || []
  const anchors = uniq([
    ...changes.flatMap((c) => c.anchors || []),
    ...meanings.flatMap((m) => m.evidenceIds || m.anchors || []),
    ...oldViews.flatMap((o) => o.anchors || []),
  ])
  const anchoredChanges = changes.filter((c) => (c.anchors || []).length > 0).length
  const anchorRate = changes.length ? anchoredChanges / changes.length : 1
  const lines = []
  lines.push('【我们怎么变的】（只读；只走链/factKey；不是证据；不自动注入）')
  lines.push('记到旧→新 ' + changes.length + ' 条，有锚 ' + anchoredChanges + '/' + changes.length + (changes.length ? '（' + Math.round(anchorRate * 100) + '%）' : '') + '。')
  if (!changes.length) {
    lines.push('没记到旧→新变化——不拿相似句硬凑，也不编一个「我们一路走来」。')
  } else {
    for (const ch of changes) {
      lines.push('· ' + clip(ch.oldTitle, 46) + '（#' + ch.oldId + '，' + ch.oldLabel + '）→ ' + clip(ch.newTitle, 46) + '（#' + ch.newId + '，' + ch.newLabel + '）')
      lines.push('  依据：' + (ch.bases || []).join('+') + '｜为什么：' + ch.why + '｜锚：' + ch.anchorLabel)
    }
  }
  if (oldViews.length) {
    lines.push('')
    lines.push('【旧看法（当时）】' + oldViews.length + ' 条')
    for (const o of oldViews) lines.push('· ' + o.whenLabel + '：' + o.text + '｜锚：' + anchorLabel(o.anchors, o.rawRefs))
  }
  if (meanings.length) {
    lines.push('')
    lines.push('【她现在的看法（只标「他说/我猜」）】' + meanings.length + ' 条')
    for (const m of meanings) lines.push('· [' + m.by + '] ' + m.text + '｜锚：' + anchorLabel(m.anchors, m.rawRefs))
  }
  lines.push('')
  lines.push('（只列有锚的；两说未决不硬合；没记到原因就不写原因。）')
  return {
    hit: true,
    question: q,
    text: lines.join('\n'),
    changes,
    meanings,
    oldViews,
    anchors,
    anchorRate,
    stats: { changes: changes.length, anchoredChanges, oldViews: oldViews.length, meanings: meanings.length, anchorRate },
  }
}

export default {
  STORY_LABEL, STORY_MAX, STORY_MODES, CHAIN_BASES,
  changesOf, buildStoryline, auditStoryline, formatStory,
  answerStoryQuestion, looksLikeStoryQuestion,
}
