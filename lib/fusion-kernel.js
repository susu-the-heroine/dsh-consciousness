/**
 * 识海更新 · 内核门面（in-process，无 daemon/provider/key）
 * 把 root / identity / turn / conservation / proposals / inject 串成一个可注入的 kernel。
 * 不调模型、不读写 live 旧根；宿主模型由调用方（DSH llm）负责。
 * 模式：C2_KERNEL=off|shadow|on（默认 on）；CONSERVATION_MODE=shadow|enforce（默认跟随内核：on→enforce）。
 * 2026-12-28 全修：每海独立 turn/ledger；轮后自动审计；gate/audit 带 sea。
 */
import { existsSync } from 'node:fs'
import {
  resolveRoot, layout, layoutFor, ensureLayout, ensureSea, isSafeSeaName, readJson, writeJsonAtomic, acquireWriteLock, releaseWriteLock,
  lockState, loadIdentity, coreDiff,
} from './fusion-root.js'
import { newTurnId, upsertTurn, closeTurn, latestTurn, readTurnsForSea, findTurn, abandonStaleOpen, turnFileFor } from './fusion-turn.js'
import {
  hardGate, auditCardResidual, identityTrajectory, emotionObserve, appendConservationLedger,
  conservationSummary, DEFAULT_THRESHOLDS,
} from './fusion-conservation.js'
import { captureBefore, runPostTurnAudit } from './fusion-runtime.js'
import { createProposal, approveProposal, rejectProposal, listProposals, expireProposals } from './fusion-proposals.js'
import { composeInject } from './fusion-inject.js'
import { traceEnabled, traceTurnOpen, traceTurnClose, newTraceId } from './trace.js'

export const KERNEL_MODES = Object.freeze(['off', 'shadow', 'on'])
export const CONSERVATION_MODES = Object.freeze(['shadow', 'enforce'])

export function kernelMode(env = process.env) {
  const raw = String((env && env.C2_KERNEL) == null || (env && env.C2_KERNEL) === '' ? 'on' : env.C2_KERNEL).trim().toLowerCase()
  return KERNEL_MODES.includes(raw) ? raw : 'on'
}
export function conservationMode(env = process.env) {
  const raw = String((env && env.CONSERVATION_MODE) || '').trim().toLowerCase()
  if (CONSERVATION_MODES.includes(raw)) return raw
  // 默认跟随内核：on→enforce；off/shadow→shadow（显式 CONSERVATION_MODE 可覆盖）
  return kernelMode(env) === 'on' ? 'enforce' : 'shadow'
}

export function createFusionKernel({
  root = resolveRoot(), sea = 'main', env = process.env, clientId = 'dsh', pid = process.pid, writeLock = null,
} = {}) {
  // 2026-12-28 每海独立：kernel 可按海创建（默认 main，旧调用方零改动）。
  // 识胎/提案/轮次/守恒账都跟着这个海走；root 级写锁仍是整个数据根一把。
  const _seaWant = String(sea || 'main').trim() || 'main'
  const s = isSafeSeaName(_seaWant) ? _seaWant : 'main'
  const l = s === 'main' ? ensureLayout(root) : (ensureSea(root, s) || ensureLayout(root))
  const mode = kernelMode(env)
  const consMode = conservationMode(env)
  let held = writeLock
  if (held === null) {
    const st = lockState(root)
    held = !st.held || st.lock.pid === pid
  }
  const _before = new Map() // 每轮开轮快照（供 finishTurn 自动审计）
  const kernel = {
    root, sea: s, layout: l, mode, conservationMode: consMode,
    canWrite() { return held },
    lock(takeover = false) {
      const r = acquireWriteLock(root, { pid, clientId, mode: 'active', takeover })
      held = r.ok
      return r
    },
    unlock() { const r = releaseWriteLock(root, { pid }); held = false; return r },
    status() {
      const id = loadIdentity(root, s)
      const st = lockState(root)
      const _turns = readTurnsForSea(root, s)
      return {
        root, sea: s, mode: kernel.mode, conservationMode: kernel.conservationMode,
        writeLock: { held: held, state: st.held ? 'held' : st.stale ? 'stale' : 'free', holder: st.lock ? { pid: st.lock.pid, clientId: st.lock.clientId } : null },
        identity: { version: id.version, name: id.name, history: id.history.length, self: id.selfs.length, activeSelf: id.activeSelf?.id || null, personaChars: String(id.persona?.text || '').length },
        counts: { turns: _turns.length, proposalsPending: listProposals(root, { status: 'pending', sea: s }).length },
        conservation: conservationSummary(root, s),
        thresholds: DEFAULT_THRESHOLDS,
        flags: { daemon: false, provider: false, keyRequired: false, hostModel: true },
      }
    },
    identity() { return loadIdentity(root, s) },
    startTurn({ rawRef = null, qChars = 0, prevTurnId = null, at = new Date() } = {}) {
      if (!kernel.canWrite()) return { ok: false, error: 'readonly' }
      const _seaTurns = readTurnsForSea(root, s)
      const prev = prevTurnId || (_seaTurns.length ? _seaTurns[_seaTurns.length - 1].turnId : null)
      // T-P2-03：trace 开启时 turnId=traceId（kernel 路径没有注入 hint，直接新领一个 trace id）。
      const turnId = traceEnabled() ? newTraceId(at instanceof Date ? at : new Date(at)) : newTurnId(at instanceof Date ? at : new Date(at))
      const before = captureBefore(root, s)
      const rec = {
        turnId, prevTurnId: prev, state: 'open', sea: s, startedAt: (at instanceof Date ? at : new Date(at)).toISOString(), asOf: new Date().toISOString(),
        rawRef, qChars, identity: null, norms: null, conservation: { refs: [], verdicts: [] }, retrieval: null, inject: null,
        model: null, reply: null, writes: [], degraded: [], missing: ['reply', 'conservation.runtime'], alarms: [], truncated: false,
      }
      const r = upsertTurn(root, rec, { sea: s })
      if (!r.ok) return { ok: false, errors: r.errors }
      try { if (traceEnabled()) traceTurnOpen({ tr: turnId, root, sea: s, rawRef, qChars, prevTurnId: prev, startedAt: rec.startedAt }) } catch {}
      _before.set(turnId, before)
      return { ok: true, turnId, turn: r.turn }
    },
    composeInject({ norms = '', memory = '', conservation = null, legacy = false, maxChars } = {}) {
      const id = loadIdentity(root, s)
      const r = composeInject({ identity: id.identity, norms, memory, conservation, legacy, maxChars })
      return { ...r, identityVersion: id.version, selfId: id.activeSelf?.id || null }
    },
    finishTurn(turnId, patch = {}) {
      if (!kernel.canWrite()) return { ok: false, error: 'readonly' }
      const base = { ...(patch || {}), sea: (patch && patch.sea) || s }
      let autoAudited = false
      const explicitVerdicts = !!(patch && patch.conservation && Array.isArray(patch.conservation.verdicts) && patch.conservation.verdicts.length)
      if (!explicitVerdicts) {
        try {
          const before = _before.get(turnId) || captureBefore(root, s)
          const at = patch && patch.closedAt ? new Date(patch.closedAt) : new Date()
          const a = runPostTurnAudit({ root, sea: s, turnId, before, after: captureBefore(root, s), at })
          base.conservation = a.conservation
          base.alarms = a.alarms
          base.missing = a.missing
          autoAudited = true
        } catch {}
      }
      const r = closeTurn(root, turnId, base)
      if (r.ok) {
        try {
          if (traceEnabled()) {
            traceTurnClose({ tr: turnId, root, sea: s, closedAt: base.closedAt, reply: base.reply || null, conservation: base.conservation || null, missing: base.missing || [], alarms: base.alarms || [] })
          }
        } catch {}
        _before.delete(turnId)
        if (!autoAudited && patch.conservation?.verdicts?.length) {
          for (const v of patch.conservation.verdicts) appendConservationLedger(root, { ...v, turnId, tier: v.tier || 'audit', sea: s })
        }
      }
      return r
    },
    markTurn(turnId, patch = {}) {
      if (!kernel.canWrite()) return { ok: false, error: 'readonly' }
      const found = findTurn(root, turnId)
      if (!found || found.sea !== s) return { ok: false, errors: ['turn not found'] }
      const cur = found.turn
      return upsertTurn(root, { ...cur, ...patch, turnId, sea: (patch && patch.sea) || cur.sea || s }, { closing: (patch.state || cur.state) === 'closed', sea: s })
    },
    turn(turnId) { const f = findTurn(root, turnId); return f && f.sea === s ? f.turn : null },
    latestTurn(opts) {
      const o = opts || {}
      const rows = readTurnsForSea(root, s)
      const pool = o.closedOnly ? rows.filter((t) => t.state === 'closed') : rows
      return pool.length ? pool[pool.length - 1] : null
    },
    abandonStale(opts) { return abandonStaleOpen(root, { ...(opts || {}), sea: s }) },
    gate(args) {
      const v = hardGate(args)
      appendConservationLedger(root, { ...v, kind: args?.kind || 'id', tier: 'gate', turnId: args?.turnId || null, sea: s, metrics: { gate: v.code } })
      return v
    },
    audit({ before, after, thresholds } = {}) {
      const v = auditCardResidual({ before, after, thresholds })
      appendConservationLedger(root, { ...v, kind: 'mem', tier: 'audit', turnId: null, sea: s })
      return v
    },
    trajectory({ before, after, actor, basis, approvedByUser } = {}) {
      return identityTrajectory({ before, after, actor, basis, approvedByUser })
    },
    observeEmotion({ before, after, thresholds } = {}) { return emotionObserve({ before, after, thresholds }) },
    propose(args) { return createProposal(root, { ...(args || {}), sea: (args && args.sea) || s }) },
    approveProposal(id, { approvedBy = 'user', at, note, sea: _sea } = {}) { return approveProposal(root, id, { approvedBy, at, note, sea: _sea || s }) },
    rejectProposal(id, { by = 'user', at, reason, sea: _sea } = {}) { return rejectProposal(root, id, { by, at, reason, sea: _sea || s }) },
    proposals(opts) { return listProposals(root, { ...(opts || {}), sea: (opts && opts.sea) || s }) },
    expireProposals(now) { return expireProposals(root, now, s) },
    ledger() { return conservationSummary(root, s) },
    turnFileFor(at) { return turnFileFor(root, at, s) },
    readIdentity() { return loadIdentity(root, s) },
  }
  return kernel
}
