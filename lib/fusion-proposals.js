/**
 * 识海更新 · 身份演化提案箱
 * 模型只出提案（带证据卡/rawRef/diff）；默认不注入；人批才落身份档；每轮≤1、自动提案每海 30 分钟≤1、7 天过期。
 * 核心身份字段只经本人批准或本人直改；无 basis / basis 不可解析不落盘。
 * 2026-12-28 全修：
 *   - diff.address → identity.tone.address（不再写顶层 address）；tone 只允许 style / address 合并；
 *   - basis 校验：cardId 在该海 data.json、rawRef 文件+行存在、episode/self id 存在（每条都必须可解析）；
 *   - 自动提案只允许 growth（goals/projects/tone.style）；turnId 可空但限频；7 天过期；
 *   - approveProposal 走 hardGate + identityTrajectory + ledger（每海）。
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  layout, layoutFor, ensureLayout, ensureSea, readJson, writeJsonAtomic, readJsonl, appendJsonl, CORE_IDENTITY_FIELDS, isSafeSeaName,
} from './fusion-root.js'
import { hardGate, identityTrajectory, identityView, appendConservationLedger, appendConservationAlarm } from './fusion-conservation.js'

export const PROPOSAL_TTL_MS = 7 * 24 * 60 * 60 * 1000
export const MAX_PROPOSALS_PER_TURN = 1
export const AUTO_PROPOSAL_INTERVAL_MS = 30 * 60 * 1000
export const TARGET_FIELDS = Object.freeze({
  identity: [...CORE_IDENTITY_FIELDS, 'tone'],
  goals: ['goals'],
  projects: ['projects'],
})
const AUTO_GROWTH_FIELDS = new Set(['goals', 'projects'])

/**
 * 2026-12-28 收尾 D1（测试隔离）：只读路径（listProposals/validateBasis/expireProposals 等）不得
 * ensureSea/ensureLayout 建目录——目录不存在就按空处理。写路径显式传 { create: true }。
 */
function seaLayout(root, sea = 'main', { create = true } = {}) {
  const s = String(sea || 'main')
  if (!isSafeSeaName(s)) throw new Error('非法海名：' + s)
  if (s === 'main') { if (create) ensureLayout(root); return layout(root) }
  if (create) ensureSea(root, s)
  return layoutFor(root, s)
}
function proposalsPath(root, sea = 'main') { return join(seaLayout(root, sea, { create: false }).identity, 'proposals.jsonl') }
function proposalsFile(root, sea = 'main') { return join(seaLayout(root, sea, { create: false }).identity, 'proposals.jsonl') }

export function listProposals(root, { status, sea = 'main' } = {}) {
  const rows = effectiveProposals(root, sea)
  return status ? rows.filter((r) => r.status === status) : rows
}

export function expireProposals(root, now = Date.now(), sea = 'main') {
  const rows = effectiveProposals(root, sea)
  let changed = 0
  for (const r of rows) {
    if (r.status === 'pending' && r.expiresAt && Date.parse(r.expiresAt) <= now) {
      const row = { ...r, status: 'expired', expiredAt: new Date(now).toISOString() }
      appendJsonl(proposalsPath(root, sea), row); changed++
    }
  }
  return { changed, rows: listProposals(root, { sea }) }
}

function effectiveProposals(root, sea = 'main') {
  const p = proposalsPath(root, sea)
  const rows = readJsonl(p)
  const m = new Map()
  for (const r of rows) if (r && r.id) m.set(r.id, r)
  return [...m.values()]
}

/**
 * basis 校验：每条都必须能落到真实证据。
 *   - 数字/数字串：该海 data.json 里的卡 id；
 *   - UUID 串：该海 episodes/self 的 id；
 *   - {cardId}：data.json 卡 id；{rawRef:{file,line}} / {file,line}：raw 文件存在且行号在范围内；{epId}：episodes id。
 * 若该海还没有 data.json / episodes（纯临时空根），退回“形状校验”，不误杀建库前提案。
 */
export function validateBasis(root, sea = 'main', basis = []) {
  if (!Array.isArray(basis) || !basis.length) return { ok: false, error: 'basis required', resolved: [], unresolved: [] }
  let l
  try { l = seaLayout(root, sea, { create: false }) } catch (e) { return { ok: false, error: String(e && e.message || e), resolved: [], unresolved: basis } }
  const data = readJson(join(l.evidence, 'data.json'), null)
  let eps = [], selfs = []
  try { eps = readJsonl(join(l.identity, 'episodes.jsonl')).map((e) => String(e.id || e.epId || '')).filter(Boolean) } catch {}
  try { selfs = readJsonl(join(l.identity, 'self.jsonl')).map((e) => String(e.id || '')).filter(Boolean) } catch {}
  const cards = new Set((data && Array.isArray(data.points) ? data.points : []).map((p) => String(p.id)))
  // 有 data.json 才做严格卡/raw 解析；纯临时空根（没 data.json）退回形状校验。
  const hasAnchors = !!data
  if (!hasAnchors) return { ok: true, lenient: true, resolved: basis.length, unresolved: [], error: '' }
  const rawCache = new Map()
  const rawLineCount = (file) => {
    const f = String(file || '').replace(/[\\/]/g, '')
    if (!/^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)) return -1
    if (rawCache.has(f)) return rawCache.get(f)
    let n = -1
    try { n = readFileSync(join(l.raw, f), 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter((x) => x.trim()).length } catch {}
    rawCache.set(f, n)
    return n
  }
  const resolved = [], unresolved = []
  for (const b of basis) {
    let ok = false
    if (typeof b === 'number' || (typeof b === 'string' && /^\d+$/.test(b))) ok = cards.has(String(b))
    else if (typeof b === 'string') ok = eps.includes(b) || selfs.includes(b)
    else if (b && typeof b === 'object') {
      ok = true
      if (b.cardId != null) ok = ok && cards.has(String(b.cardId))
      if (b.epId != null) ok = ok && eps.includes(String(b.epId))
      const rr = b.rawRef || (b.file != null ? { file: b.file, line: b.line } : null)
      if (rr) { const n = rawLineCount(rr.file); const line = Number(rr.line); ok = ok && n >= 0 && line >= 1 && line <= n }
      if (b.cardId == null && b.epId == null && !rr) ok = false
    }
    if (ok) resolved.push(b); else unresolved.push(b)
  }
  return { ok: unresolved.length === 0, error: unresolved.length ? 'basis unresolved: ' + unresolved.map((x) => JSON.stringify(x)).join(', ').slice(0, 200) : '', resolved: resolved.length, unresolved }
}

/** 把提案 diff 映射到身份档：address → tone.address；tone 只合并 style/address；goals/projects 走数组。 */
export function applyProposalDiff(identity = {}, diff = {}) {
  const next = JSON.parse(JSON.stringify(identity || {}))
  const outDiff = {}
  for (const [k, v] of Object.entries(diff || {})) {
    if (k === 'address') {
      next.tone = { ...(next.tone || {}), address: v }
      outDiff.tone = { ...(outDiff.tone || {}), address: v }
    } else if (k === 'tone') {
      const t = v && typeof v === 'object' && !Array.isArray(v) ? { ...v } : {}
      next.tone = { ...(next.tone || {}), ...t }
      outDiff.tone = { ...(outDiff.tone || {}), ...t }
    } else if (k === 'goals' || k === 'projects') {
      next[k] = Array.isArray(v) ? v : [v]
      outDiff[k] = next[k]
    } else {
      next[k] = v
      outDiff[k] = v
    }
  }
  return { next, diff: outDiff }
}

export function createProposal(root, { target = 'identity', diff = {}, basis = [], turnId = null, at = new Date(), ttlMs = PROPOSAL_TTL_MS, sea = 'main', source = 'model' } = {}) {
  const now = at instanceof Date ? at : new Date(at)
  seaLayout(root, sea)
  if (!TARGET_FIELDS[target]) return { ok: false, errors: ['bad target'] }
  if (!Array.isArray(basis) || basis.length === 0) return { ok: false, errors: ['basis required'] }
  const keys = Object.keys(diff || {})
  if (!keys.length) return { ok: false, errors: ['empty diff'] }
  const allowed = TARGET_FIELDS[target]
  const bad = keys.filter((k) => !allowed.includes(k))
  if (bad.length) return { ok: false, errors: ['field not allowed: ' + bad.join(',')] }
  // tone 只允许 style / address（旧 client 可能直接塞 tone.address）；其它 tone 字段（bannedWords/catchphrases）走保护。
  if (keys.includes('tone')) {
    const t = diff.tone
    if (!t || typeof t !== 'object' || Array.isArray(t)) return { ok: false, errors: ['bad tone'] }
    const badT = Object.keys(t).filter((x) => !['style', 'address'].includes(x))
    if (badT.length) return { ok: false, errors: ['tone field not allowed: ' + badT.join(',')] }
  }
  // 自动提案只允许 growth：goals / projects / tone.style（受保护字段只能本人批）。
  if (source === 'auto') {
    for (const k of keys) {
      if (AUTO_GROWTH_FIELDS.has(k)) continue
      if (k === 'tone' && Object.keys(diff.tone || {}).every((x) => x === 'style')) continue
      return { ok: false, errors: ['auto proposal only growth fields: ' + k] }
    }
  }
  const bv = validateBasis(root, sea, basis)
  if (!bv.ok) return { ok: false, errors: [bv.error || 'basis unresolved'] }
  const all = effectiveProposals(root, sea)
  if (turnId && all.filter((r) => r.turnId === turnId).length >= MAX_PROPOSALS_PER_TURN) return { ok: false, errors: ['max per turn'] }
  if (source === 'auto' || !turnId) {
    const recentAuto = all.filter((r) => (r.source === 'auto' || r.auto === true) && now.getTime() - Date.parse(r.at || 0) < AUTO_PROPOSAL_INTERVAL_MS)
    if (source === 'auto' && recentAuto.length >= 1) return { ok: false, errors: ['auto rate limit: 每海 30 分钟最多 1 条'] }
  }
  const row = {
    id: 'prop-' + now.getTime().toString(36) + '-' + Math.random().toString(36).slice(2, 6),
    at: now.toISOString(), turnId: turnId || null, target, diff, basis,
    source: source || 'model',
    status: 'pending', expiresAt: new Date(now.getTime() + ttlMs).toISOString(), approvedBy: null, approvedAt: null, resultingVersion: null,
  }
  appendJsonl(proposalsFile(root, sea), row)
  return { ok: true, proposal: row, basisResolved: bv.resolved, lenient: !!bv.lenient }
}

export function approveProposal(root, id, { approvedBy = 'user', at = new Date(), note = '', sea = 'main' } = {}) {
  if (approvedBy !== 'user') return { ok: false, errors: ['only user can approve'] }
  const now = at instanceof Date ? at : new Date(at)
  const all = effectiveProposals(root, sea)
  const p = all.find((x) => x.id === id)
  if (!p) return { ok: false, errors: ['proposal not found'] }
  if (p.status !== 'pending') return { ok: false, errors: ['proposal not pending: ' + p.status] }
  if (p.expiresAt && Date.parse(p.expiresAt) <= now.getTime()) {
    appendJsonl(proposalsFile(root, sea), { ...p, status: 'expired', expiredAt: now.toISOString() })
    return { ok: false, errors: ['proposal expired'] }
  }
  const bv = validateBasis(root, sea, p.basis)
  if (!p.basis || !p.basis.length || !bv.ok) {
    try { appendConservationLedger(root, { kind: 'id', tier: 'gate', verdict: 'block', code: 'identity-no-basis', sea, metrics: { proposalId: p.id, reason: bv.error || 'proposal no basis' } }) } catch {}
    return { ok: false, errors: [bv.error || 'proposal no basis'] }
  }
  const l = seaLayout(root, sea)
  const identity = readJson(join(l.identity, 'identity.json'), null)
  if (!identity) return { ok: false, errors: ['identity missing'] }
  const allowed = TARGET_FIELDS[p.target] || []
  for (const k of Object.keys(p.diff || {})) {
    if (!allowed.includes(k)) return { ok: false, errors: ['field not allowed: ' + k] }
  }
  const { next, diff: appliedDiff } = applyProposalDiff(identity, p.diff || {})
  next.version = Number(identity.version || 0) + 1
  next.updatedAt = now.toISOString()
  next.updatedBy = 'approved-proposal'
  next.proposalId = p.id

  // 身份写闸：走 hardGate + 轨迹等价（人批提案 + basis 才算 equiv）；不通过不落盘。
  const g = hardGate({
    op: 'identity-update', actor: 'proposal', source: 'proposal',
    before: { identity: identityView(identity) }, after: { identity: identityView(next) },
    proposal: { approvedByUser: true, basis: p.basis }, receipt: { proposal: p.id },
  })
  const traj = identityTrajectory({ before: identityView(identity), after: identityView(next), actor: 'proposal', basis: p.basis, approvedByUser: true })
  if (g.verdict === 'block' || traj.verdict !== 'equiv') {
    const code = g.verdict === 'block' ? g.code : traj.code
    try {
      appendConservationLedger(root, { kind: 'id', tier: 'gate', verdict: 'block', code, sea, turnId: p.turnId || null, metrics: { proposalId: p.id, changed: (traj.changed || []).join(',') } })
      appendConservationAlarm(root, sea, { level: 'P0', kind: 'id', code, detail: '提案批准被身份写闸拒绝：' + (g.detail || traj.detail || ''), turnId: p.turnId || null })
    } catch {}
    return { ok: false, errors: [code], code }
  }
  try {
    appendConservationLedger(root, { kind: 'id', tier: 'gate', verdict: 'ok', code: 'identity-approve-gate', sea, turnId: p.turnId || null, metrics: { proposalId: p.id, version: next.version, target: p.target, changed: (traj.changed || []).join(',') } })
  } catch {}

  writeJsonAtomic(join(l.identity, 'identity.json'), next)
  appendJsonl(join(l.identity, 'identity.jsonl'), {
    version: next.version, at: now.toISOString(), basis: p.basis, diff: appliedDiff, by: 'approved-proposal', proposalId: p.id, note: note || undefined,
  })
  appendJsonl(proposalsFile(root, sea), { ...p, status: 'approved', approvedBy: 'user', approvedAt: now.toISOString(), resultingVersion: next.version })
  try {
    // 与面板批准同一行（appendConservationLedger 按 proposalId+version 幂等去重）
    appendConservationLedger(root, {
      kind: 'id', tier: 'gate', verdict: 'ok', code: 'identity-proposal-approved', sea, turnId: p.turnId || null,
      evidenceRefs: (p.basis || []).map((b) => (b && typeof b === 'object' ? (b.cardId ?? (b.rawRef && b.rawRef.file) ?? (b.file || '')) : b)),
      metrics: { proposalId: p.id, version: next.version },
    })
  } catch {}
  return { ok: true, identity: next, version: next.version, proposal: { ...p, status: 'approved', resultingVersion: next.version } }
}

export function rejectProposal(root, id, { by = 'user', at = new Date(), reason = '', sea = 'main' } = {}) {
  if (by !== 'user') return { ok: false, errors: ['only user can reject'] }
  const all = effectiveProposals(root, sea)
  const p = all.find((x) => x.id === id)
  if (!p) return { ok: false, errors: ['proposal not found'] }
  if (p.status !== 'pending') return { ok: false, errors: ['proposal not pending: ' + p.status] }
  const row = { ...p, status: 'rejected', rejectedBy: by, rejectedAt: (at instanceof Date ? at : new Date(at)).toISOString(), reason: reason || undefined }
  appendJsonl(proposalsFile(root, sea), row)
  return { ok: true, proposal: row }
}
