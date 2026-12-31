/**
 * 纠错传播
 * ========
 * 一条记忆被怀疑、被确认、或改了口，和它连着的旧冲突/旧承诺/旧认识
 * 不跟着自动改结论，只挂一个「待复核」牌子，等人或模型再确认。
 *
 * 只加 needsReview 字段；不动正文、不动置信度、不动边、不删记忆。
 */
import { edgeEnds } from './edges.js'
import { readFileSync, existsSync } from 'node:fs'
import { pinsFileFor } from './hottext.js'
import { conflictBetween } from './contradict.js'

/**
 * 2026-12-27 QA P1-5：钉住既有 rule=true 也有 pins 文件里的非规矩卡；两边都认。
 * 2026-12-28：pins 也按海取——非 main 读 seas/<sea>/pins.json，main 读 root/pins.json 或旧全局；
 * 读哪片海由 opts.sea / opts.sid 决定，不传 → main（旧行为）。DSH_PINS_FILE 仍是测试口。
 */
function pinnedIds(opts = {}) {
  const out = new Set()
  try {
    const o = (opts && typeof opts === 'object') ? opts : {}
    const forced = String(o.pinsFile || '').trim() || String(process.env.DSH_PINS_FILE || '').trim()
    const f = forced || pinsFileFor({
      sea: o.sea,
      root: o.root,
      sid: o.sid || o.windowId || o.sessionId,
      env: o.env,
      seaForSession: o.seaForSession,
    })
    if (f && existsSync(f)) {
      const j = JSON.parse(readFileSync(f, 'utf8').replace(/^\uFEFF/, ''))
      for (const x of (j.pins || [])) { const id = Number(x && x.id); if (Number.isFinite(id)) out.add(id) }
    }
  } catch {}
  return out
}

function _idOf(x) {
  return Number(x && x.id ? x.id : x)
}

export function clearNeedsReview(p, now = Date.now()) {
  if (!p || !p.needsReview) return false
  delete p.needsReview
  p.reviewedAt = Number(now) || Date.now()
  return true
}

export function markNeedsReview(data, sourceId, opts = {}) {
  const points = (data && data.points) || []
  const src = points.find((p) => Number(p.id) === Number(sourceId))
  if (!src) return { marked: [], count: 0 }

  // 2026-12-27 圆桌 P0 #10：一次误听连坐 8 张（含钉住的规矩 #4）；默认收到 3，
  // 且规则/钉住卡不被连坐——它们只有人明确推翻才动。
  const max = Math.max(1, Math.min(5, Number(opts.max) || 3))
  const includeEdges = opts.includeEdges !== false
  const includeEntities = opts.includeEntities !== false
  const includeConflicts = opts.includeConflicts !== false
  const exclude = new Set((opts.excludeIds || []).map(Number))
  exclude.add(Number(src.id))
  const now = Number(opts.now) || Date.now()
  const reason = String(opts.reason || 'doubt').slice(0, 30)
  const why = String(opts.why || '').slice(0, 160)

  const candidates = new Map() // id -> via
  const add = (id, via) => {
    const n = Number(id)
    if (!Number.isFinite(n) || n <= 0 || exclude.has(n) || candidates.has(n)) return
    candidates.set(n, via)
  }

  if (includeConflicts) {
    for (const c of (src.conflictWith || [])) add(_idOf(c), 'conflict')
  }
  if (includeEdges) {
    for (const e of (data.edges || [])) {
      const en = edgeEnds(e)
      if (!en) continue
      if (Number(en.a) === Number(src.id)) add(en.b, 'edge')
      else if (Number(en.b) === Number(src.id)) add(en.a, 'edge')
    }
  }
  if (includeEntities) {
    const ents = new Set((src.entities || []).map((x) => String(x || '').trim()).filter(Boolean))
    if (ents.size) {
      for (const p of points) {
        if (Number(p.id) === Number(src.id)) continue
        if ((p.entities || []).some((e) => ents.has(String(e || '').trim()))) add(p.id, 'entity')
      }
    }
  }

  const marked = []
  const skippedProtected = []
  const pins = pinnedIds({
    sea: opts.sea,
    root: opts.root,
    sid: opts.sid || opts.windowId || opts.sessionId,
    env: opts.env,
    seaForSession: opts.seaForSession,
    pinsFile: opts.pinsFile,
  })
  for (const [id, via] of candidates) {
    if (marked.length >= max) break
    const p = points.find((x) => Number(x.id) === id)
    if (!p || p.dead || p.archived) continue
    if (p.rule === true || p.pinned === true || pins.has(Number(p.id))) { skippedProtected.push(Number(p.id)); continue }
    p.needsReview = {
      at: now,
      fromId: Number(src.id),
      reason,
      via,
      why,
    }
    marked.push({ id: p.id, title: String(p.title || '').slice(0, 30), via })
  }
  return { marked, count: marked.length, skippedProtected }
}

/**
 * 2026-12-28 E6 休眠巩固：给「待复核」卡收一份体检证据，**只收集、不结论**。
 *
 * 输出给 consolidate 提案用：来源卡（fromId）、v2 改口判定、关联边邻居、raw 原话指针。
 * suggested 只是建议（confirm/doubt/annotate），不是自动动作；规则/钉住/画像/证据链卡
 * 只标 protected，不自动改。
 *
 * 只读：不改 p、不改 data、不写盘、不联网。
 */
export function reviewEvidence(data, card, opts = {}) {
  const points = (data && Array.isArray(data.points)) ? data.points : []
  const id = Number(card && typeof card === 'object' ? card.id : card)
  const p = points.find((x) => Number(x && x.id) === id)
  if (!p) return null
  const nrRaw = p.needsReview
  const nr = (nrRaw && typeof nrRaw === 'object')
    ? nrRaw
    : { at: Number(p.reviewReason && p.reviewReason.at) || 0, fromId: Number(p.reviewReason && p.reviewReason.fromId) || 0, reason: String((p.needsReview && typeof p.needsReview === 'string' && p.needsReview) || 'unknown'), why: String((p.reviewReason && p.reviewReason.why) || '') }
  const fromId = Number(nr.fromId || (p.reviewReason && p.reviewReason.fromId) || 0) || 0
  const from = fromId ? (points.find((x) => Number(x && x.id) === fromId) || null) : null

  let check = null
  if (from) {
    try {
      const c = conflictBetween(from, p)
      check = { conflict: !!c.conflict, strong: !!c.strong, kind: c.kind || 'none', why: String(c.why || '') }
    } catch { check = null }
  }

  const neighbors = []
  const seen = new Set([Number(p.id)])
  for (const e of (data.edges || [])) {
    const en = edgeEnds(e)
    if (!en) continue
    let other = 0
    if (Number(en.a) === Number(p.id)) other = Number(en.b)
    else if (Number(en.b) === Number(p.id)) other = Number(en.a)
    if (!other || seen.has(other)) continue
    const q = points.find((x) => Number(x && x.id) === other)
    if (!q || q.dead || q.archived) continue
    seen.add(other)
    neighbors.push({ id: other, title: String(q.title || '').slice(0, 40), w: Number(e.w) || 0 })
    if (neighbors.length >= (Number(opts.neighborLimit) || 5)) break
  }

  const rawRef = p.evidenceRef && p.evidenceRef.file
    ? { file: String(p.evidenceRef.file), line: Number(p.evidenceRef.line) || 0, quote: String(p.evidenceRef.quote || '').slice(0, 100) }
    : (Array.isArray(p.evidenceRefs) && p.evidenceRefs.find((r) => r && r.file)
      ? { file: String(p.evidenceRefs.find((r) => r && r.file).file), line: Number(p.evidenceRefs.find((r) => r && r.file).line) || 0, quote: String(p.evidenceRefs.find((r) => r && r.file).quote || '').slice(0, 100) }
      : null)

  // 保护卡只标出来，不替人做决定。
  const prot = []
  if (p.rule === true) prot.push('rule')
  if (p.kind === 'promise') prot.push('promise')
  if (p.kind === 'profile' || p.kind === 'self') prot.push('profile')
  if (Array.isArray(p.evidenceRefs) && p.evidenceRefs.length) prot.push('evidence')
  if (p.pinned === true) prot.push('pinned')
  if (p.gold === true) prot.push('gold')

  let suggested = 'annotate'
  let why = '待复核标记缺来源说明：建议人工看原话后 annotate 或 confirm。'
  if (check && check.conflict) {
    suggested = 'annotate'
    why = '来源卡与待复核卡按 v2 改口判定仍冲突（' + check.why + '）：建议保留两说、人工 annotate 或改口，不自动删。'
  } else if (from && check && !check.conflict) {
    suggested = 'confirm'
    why = '来源卡与本卡按 v2 改口判定不构成冲突（' + (check.why || '无冲突') + '）：建议人工核对后 confirm 清牌。'
  } else if (!from && fromId) {
    suggested = 'annotate'
    why = '来源卡 #' + fromId + ' 已不在活卡里：建议人工补证据或 annotate。'
  } else if (prot.length) {
    suggested = 'annotate'
    why = '这是 ' + prot.join('/') + ' 保护卡：只出证据，必须本人决定，不自动改。'
  }

  return {
    cardId: Number(p.id),
    title: String(p.title || '').slice(0, 60),
    needsReview: {
      at: Number(nr.at) || 0,
      fromId,
      reason: String(nr.reason || 'unknown').slice(0, 30),
      via: String(nr.via || '').slice(0, 20),
      why: String(nr.why || '').slice(0, 160),
    },
    fromId,
    from: from ? { id: Number(from.id), title: String(from.title || '').slice(0, 60), text: String(from.text || '').slice(0, 120) } : null,
    check,
    neighbors,
    rawRef,
    protected: prot,
    options: ['confirm', 'doubt', 'annotate'],
    suggested,
    why,
  }
}
