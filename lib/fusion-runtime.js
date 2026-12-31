/**
 * 融合运行态：把真实对话轮接到 turn 账 + 轮后三守恒审计。
 * 默认 C2_KERNEL=on 时由 lib/inject.js 调用（off/shadow/on 显式可关；shadow 只记不拦）。
 * 只写新根；不存全文；失败静默降级，绝不拦回复。
 * 2026-12-28 全修：
 *   - 每海独立 turn/ledger，prevTurnId 按海；
 *   - 开轮拍快照（卡强度/身份/心跳），关轮算 auditCardResidual / identityTrajectory / emotionObserve，
 *     落 ledger/conservation.jsonl + 阈值文件 + 告警文件（P0 同时写 stop 标记）。
 */
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { resolveRoot, layout, layoutFor, ensureLayout, ensureSea, readJson, readJsonl, loadIdentity, isSafeSeaName } from './fusion-root.js'
import { ensureWindowSea } from './fusion-bindings.js'
import { newTurnId, upsertTurn, closeTurn, readTurns, readAllTurns, findOpenTurn, findTurn, latestTurn, abandonStaleOpen } from './fusion-turn.js'
import { readSeaHeart } from './fusion-heart.js'
import { MAX_STABILITY } from '../assets/retention.js'
import { DECAY_RATE, TICK_INTERVAL_MS } from './fusion-governance.js'
import {
  auditCardResidual, identityTrajectory, emotionObserve, identityView,
  appendConservationLedger, ensureThresholds, appendConservationAlarm, DEFAULT_THRESHOLDS,
} from './fusion-conservation.js'
import { traceEnabled, traceConsumeHint, traceTurnOpen, traceTurnClose, traceClear, newTraceId } from './trace.js'

const sha = (s) => createHash('sha256').update(String(s || '')).digest('hex').slice(0, 16)
const layersOf = (out) => {
  const s = String(out || '')
  const L = []
  if (s.includes('【识胎·身份】') || s.includes('【人格 · 状态】') || s.includes('【人格·状态】')) L.push('identity_or_persona')
  if (s.includes('【识胎·规范】') || s.includes('【规范 · 指令】') || s.includes('【规范·指令】')) L.push('norms')
  if (s.includes('【识海 · 记忆上下文】') || s.includes('【识海·记忆】')) L.push('memory')
  return L
}
const openBySid = new Map()
const beforeByTurn = new Map()

/** 拍一份轻量快照：卡强度、身份视图、identity.jsonl 条数、心跳、治理衰减时间戳（govAt）。 */
export function captureBefore(root, sea = 'main') {
  const s = sea && isSafeSeaName(String(sea)) ? String(sea) : 'main'
  const sl = layoutFor(root, s)
  const data = readJson(join(sl.evidence, 'data.json'), { points: [] }) || { points: [] }
  const pts = (Array.isArray(data.points) ? data.points : []).map((p) => ({
    id: p.id,
    strength: Number(p.strength ?? 1),
    expectedStrength: Number(p.strength ?? 1),
    rule: p.rule === true,
    kind: p.kind || null,
  }))
  const id = loadIdentity(root, s)
  let history = []
  try { history = readJsonl(join(sl.identity, 'identity.jsonl')) } catch {}
  const heart = readSeaHeart(root, s, null) || {}
  // 2026-12-28 H28：记录本海最近一次治理衰减/刷新时间（state/governance/<sea>.json；main 兼容旧 state/decay-tick.json）。
  // 关轮时若发现 govAt 变了 → 本轮内发生过合法衰减，expectedStrength 按 DECAY_RATE 向下放宽，不把衰减误判成 P0。
  let govAt = 0
  try {
    const g = readJson(join(layout(root).state, 'governance', s + '.json'), null)
    if (g && Number.isFinite(Number(g.at))) govAt = Math.max(govAt, Number(g.at))
    if (s === 'main') {
      const d = readJson(join(layout(root).state, 'decay-tick.json'), null)
      if (d && Number.isFinite(Number(d.at))) govAt = Math.max(govAt, Number(d.at))
    }
  } catch {}
  return {
    at: new Date().toISOString(), sea: s, points: pts, govAt,
    identity: identityView(id.identity || {}), identityHistory: history.length,
    heart: (heart && typeof heart === 'object') ? heart : {},
  }
}

/**
 * H28：一张卡在本轮结束时的「合法最低强度」（expectedStrength / 审计下限）。
 * 只处理三类已证实的合法下降；其余任何下降仍按残差 P0：
 *   1) 超上限旧值（strength > MAX_STABILITY）被 reinforce 的 clamp 夹回上限 → 合法结果 = MAX_STABILITY；
 *      （历史数据有 >3650 的强度：139=4928.78 / 228=7886.04；一次 memory_search 后被夹到 3650）
 *   2) 本轮内发生过治理衰减（tick）→ 合法最低 = before × DECAY_RATE^ticks（刷新/强化只会更高，算上涨）。
 *   3) 本轮内用户否定/纠正走过失败分支（lapseAppliedAt）→ 合法最低 = lapseStability(before)
 *      （T-P2-05；只有 `C2_SIGNAL_LAPSE=on` 真改 strength 时才带 lapseAppliedAt；shadow 不算）。
 * 超上限且未被夹顶（actual > MAX_STABILITY）时：合法最低 = before × 衰减因子；降到夹顶与衰减之间（如 7886→7000）仍 P0。
 */
export function expectedStrengthFloor(beforeStrength, actualStrength, { decayFactor = 1, ticked = false, lapsed = false } = {}) {
  const before = Number(beforeStrength ?? 1)
  if (!Number.isFinite(before)) return 0
  const actual = Number(actualStrength ?? 0)
  const factor = ticked ? Math.max(0.01, Number(decayFactor) || 1) : 1
  let floor
  if (before > MAX_STABILITY) {
    floor = actual <= MAX_STABILITY + 0.01 ? MAX_STABILITY : before * factor
  } else {
    floor = before * factor
  }
  if (lapsed) floor = Math.min(floor, Math.max(0.5, before * 0.4))
  return floor
}

/**
 * 轮后审计：单卡残差 / 身份轨迹 / 情绪观察 → ledger + 告警 + 阈值落盘。
 * 返回 {conservation, alarms, missing, ledgerRows}。
 */
export function runPostTurnAudit({ root, sea = 'main', turnId = null, before, after, at = new Date() } = {}) {
  const s = sea && isSafeSeaName(String(sea)) ? String(sea) : 'main'
  const now = at instanceof Date ? at : new Date(at)
  const ts = now.toISOString()
  const th = ensureThresholds(root, s).thresholds
  const verdicts = []
  const refs = []
  const alarms = []

  // 1) 记忆：单卡残差（被删/强度突变/规矩纯度异常都会落 P0/P1）
  let mem = null
  try {
    // H28（2026-12-28 22:07 误报 P0 根因）：只审「丢失/异常下降」，且要认两类合法下降：
    //   a) 历史 >MAX_STABILITY(3650) 的强度被 reinforce 夹回 3650（139=4928.78 / 228=7886.04 → 3650）；
    //   b) 轮内治理衰减（每海 24h tick，×0.97，8% 刷新 ×1.6）；用 before/after 的 govAt 差判定。
    // 合法上涨（强化/刷新/合并增强）一律 residual=0（auditCardResidual 改 loss-only）；缺卡/任意下降仍 P0。
    const bMap = new Map((before?.points || []).map((p) => [String(p.id), p]))
    const aMap = new Map((after?.points || []).map((p) => [String(p.id), p]))
    const beforeGovAt = Number(before?.govAt) || 0
    const afterGovAt = Number(after?.govAt) || 0
    let tickCount = 0
    if (afterGovAt > beforeGovAt) tickCount = beforeGovAt ? Math.max(1, Math.round((afterGovAt - beforeGovAt) / TICK_INTERVAL_MS)) : 1
    tickCount = Math.min(tickCount, 30)
    const ticked = tickCount > 0
    const decayFactor = Math.pow(DECAY_RATE, tickCount)
    const beforeAtMs = Date.parse(String(before?.at || '')) || 0
    const beforeAudit = (before?.points || []).map((p) => {
      const a = aMap.get(String(p.id))
      const actual = a ? Number(a.strength ?? 1) : 0
      // T-P2-05：失败分支（C2_SIGNAL_LAPSE=on）的下降是合法下降；只认本轮内真应用过的 lapseAppliedAt。
      const lapsed = !!(a && Number(a.lapseAppliedAt) > 0 && (!beforeAtMs || Number(a.lapseAppliedAt) >= beforeAtMs))
      return { ...p, expectedStrength: expectedStrengthFloor(p.strength, actual, { decayFactor, ticked, lapsed }) }
    })
    const grown = (after?.points || []).filter((p) => { const b = bMap.get(String(p.id)); return b && Number(p.strength ?? 1) > Number(b.strength ?? 1) }).length
    const capped = (before?.points || []).filter((p) => {
      const a = aMap.get(String(p.id))
      return Number(p.strength ?? 1) > MAX_STABILITY && !!a && Number(a.strength ?? 1) <= MAX_STABILITY + 0.01
    }).length
    mem = auditCardResidual({ before: beforeAudit, after: after?.points || [], thresholds: th.memory })
    const maxResidual = mem.results.reduce((m, r) => Math.max(m, Number(r.residual) || 0), 0)
    const row = appendConservationLedger(root, {
      kind: 'mem', tier: 'audit', verdict: mem.verdict, code: mem.code, turnId, sea: s,
      evidenceRefs: [...mem.p0, ...mem.p1].slice(0, 16),
      metrics: {
        kept: (after?.points || []).length, total: (before?.points || []).length,
        p0: mem.p0.length, p1: mem.p1.length, grown, capped,
        tick: tickCount, decayFactor: +decayFactor.toFixed(4), maxResidual: +maxResidual.toFixed(4),
      },
    })
    refs.push(row.id)
    verdicts.push({ kind: 'mem', verdict: mem.verdict, code: mem.code })
    if (mem.verdict === 'block') alarms.push({ level: 'P0', kind: 'mem', code: mem.code, detail: `单卡残差 P0：${mem.p0.join(',')}` })
    else if (mem.verdict === 'warn') alarms.push({ level: 'P1', kind: 'mem', code: mem.code, detail: `单卡残差 P1：${mem.p1.join(',')}` })
  } catch (e) { verdicts.push({ kind: 'mem', verdict: 'warn', code: 'audit-error' }) }

  // 2) 身份：轨迹等价；无 basis 的变更 → warn（若本轮 identity.jsonl 新行带 basis，按 user 授权算 equiv）
  let traj = null
  try {
    const bId = before?.identity || {}
    const aId = after?.identity || {}
    let actor = 'auto', basis = []
    const changed = JSON.stringify(bId) !== JSON.stringify(aId)
    if (changed && after && after.identityHistory > (before?.identityHistory || 0)) {
      try {
        const hist = readJsonl(join(layoutFor(root, s).identity, 'identity.jsonl'))
        const added = hist.slice(before?.identityHistory || 0)
        const last = added.reverse().find((r) => Array.isArray(r.basis) && r.basis.length)
        if (last) { actor = 'user'; basis = last.basis }
      } catch {}
    }
    traj = identityTrajectory({ before: bId, after: aId, actor, basis, approvedByUser: actor === 'user' })
    const row = appendConservationLedger(root, {
      kind: 'id', tier: 'audit', verdict: traj.verdict, code: traj.code, turnId, sea: s,
      evidenceRefs: changed ? ['identity.json'] : [],
      metrics: { changed: traj.changed || [], actor, basis: basis.length },
    })
    refs.push(row.id)
    verdicts.push({ kind: 'id', verdict: traj.verdict, code: traj.code })
    if (traj.verdict === 'warn') alarms.push({ level: 'P1', kind: 'id', code: traj.code, detail: `身份轨迹变化未登记：${(traj.changed || []).join(',')}` })
  } catch (e) { verdicts.push({ kind: 'id', verdict: 'warn', code: 'audit-error' }) }

  // 3) 情绪：只作背景，查越界/泄露；不判死
  let emo = null
  try {
    emo = emotionObserve({ before: before?.heart || {}, after: after?.heart || {}, thresholds: th.emotion })
    const row = appendConservationLedger(root, {
      kind: 'emo', tier: 'audit', verdict: emo.verdict, code: emo.flags?.[0]?.code || 'ok', turnId, sea: s,
      metrics: { flags: (emo.flags || []).map((f) => f.code) },
    })
    refs.push(row.id)
    verdicts.push({ kind: 'emo', verdict: emo.verdict, code: row.code })
    if (emo.verdict === 'warn') alarms.push({ level: 'P1', kind: 'emo', code: row.code, detail: '情绪越界/泄露告警' })
  } catch (e) { verdicts.push({ kind: 'emo', verdict: 'warn', code: 'audit-error' }) }

  // 4) 告警落盘（P0 自动写 stop 标记）；turn 内只留指针
  const turnAlarms = []
  for (const a of alarms) {
    try { appendConservationAlarm(root, s, { ...a, turnId, at: ts }) } catch {}
    turnAlarms.push({ level: a.level, kind: a.kind, code: a.code })
  }
  return {
    conservation: { refs, verdicts },
    alarms: turnAlarms,
    missing: [],
    ledgerRows: refs.length,
    at: ts,
  }
}

/** 注入时开一轮：只记 id / 层 / 字数 / 命中 id / 预览，不存全文；同时拍审计前快照。 */
export function recordTurnOpen({ root, sid = '', query = '', out = '', core = [], related = [], cap = {}, mode = 'on', rawRef = null, at = new Date(), sea = '' } = {}) {
  try {
    if (mode !== 'shadow' && mode !== 'on') return null
    root = root || resolveRoot()
    ensureLayout(root)
    // 每个海独立：按窗口绑定认海；没绑就默认 main（新窗口第一轮自动认 main）。
    const resolvedSea = sea && isSafeSeaName(String(sea)) ? String(sea) : (sid ? ensureWindowSea(root, sid, 'main') : 'main')
    if (resolvedSea !== 'main') { try { ensureSea(root, resolvedSea) } catch {} }
    // 2026-12-28 live 修复：DSH 一个用户轮里可能多次组装上下文（每个工具步骤/多次注入），
    // 每次都会调 recordTurnOpen。同一窗口、同一条用户原话（rawRef 文件+行）或同 query 的连续注入
    // 属于同一轮，必须复用已开的 turn，不能每步新开一条；否则一轮会留下多条 open、只关最后一条。
    {
      const sidKey = String(sid || '')
      const o = openBySid.get(sidKey)
      if (o && o.root === root && o.sea === resolvedSea) {
        const found = findTurn(root, o.turnId)
        const cur = found && found.turn
        if (cur && cur.state === 'open') {
          const oRaw = cur.rawRef
          const sameRaw = rawRef && rawRef.file && oRaw && String(oRaw.file) === String(rawRef.file)
            && Number(oRaw.line) === Number(rawRef.line)
          const sameQ = !rawRef && String(cur.qPreview || '') === String(query || '').slice(0, 80)
            && (Date.now() - Date.parse(cur.startedAt || 0) < 5 * 60_000)
          if (sameRaw || sameQ) return o.turnId
        }
      }
    }
    try { abandonStaleOpen(root, { sea: resolvedSea }) } catch {}
    const sl = layoutFor(root, resolvedSea)
    const id = loadIdentity(root, resolvedSea)
    const data = readJson(sl.evidence + '/data.json', { points: [] }) || { points: [] }
    const pts = Array.isArray(data.points) ? data.points : []
    const prev = latestTurn(root, { sea: resolvedSea })
    // T-P2-03：turnId=traceId。注入开头（activeSeaFor）先领的 trace id 在这里复用；off 时保持原 newTurnId。
    const _at = at instanceof Date ? at : new Date(at)
    let turnId = ''
    try {
      if (traceEnabled()) turnId = traceConsumeHint(sid, { root, sea: resolvedSea }) || newTraceId(_at)
    } catch {}
    if (!turnId) turnId = newTurnId(_at)
    const before = captureBefore(root, resolvedSea)
    const t = {
      turnId, prevTurnId: prev?.turnId || null, state: 'open',
      sea: resolvedSea,
      startedAt: (at instanceof Date ? at : new Date(at)).toISOString(), asOf: new Date().toISOString(),
      rawRef: rawRef && rawRef.file ? rawRef : null, qChars: String(query || '').length,
      identity: { version: id.version, selfId: id.activeSelf?.id || null },
      norms: { rules: pts.filter((p) => p.rule === true && !p.dead).length, pins: Number(id.pinsCount) || 0, boundary: (id.identity?.boundaries || []).length },
      conservation: { refs: [], verdicts: [] },
      retrieval: { hitIds: [...(Array.isArray(core) ? core : []), ...(Array.isArray(related) ? related : [])].slice(0, 12).map((x) => x && x.id).filter((x) => x != null), ap: '', chars: 0 },
      inject: { chars: String(out || '').length, layers: layersOf(out), truncated: !!cap?.truncated },
      model: { via: 'host' },
      writes: [], degraded: [], missing: ['reply', 'conservation.runtime'], alarms: [], truncated: false,
      qPreview: String(query || '').slice(0, 80), injectHash: sha(out),
    }
    const r = upsertTurn(root, t, { sea: resolvedSea })
    if (!r.ok) {
      try { if (traceEnabled()) traceClear({ tr: turnId, sid }) } catch {}
      return null
    }
    try {
      if (traceEnabled()) {
        traceTurnOpen({ tr: turnId, root, sea: resolvedSea, sid, rawRef: t.rawRef, qChars: t.qChars, prevTurnId: t.prevTurnId, startedAt: t.startedAt })
      }
    } catch {}
    openBySid.set(String(sid || ''), { turnId, root, sea: resolvedSea, before })
    beforeByTurn.set(turnId, before)
    return turnId
  } catch { return null }
}

/** 回复落 raw 后关轮：跑轮后审计 → 落账/告警 → 关轮（只记 rawRef/chars/hash/≤80 字预览）。 */
export function recordTurnClose({ root, sid = '', reply = '', replyRef = null, model = null, at = new Date(), sea = '' } = {}) {
  try {
    const o = openBySid.get(String(sid || ''))
    root = root || o?.root || resolveRoot()
    let s = o?.sea || (sea && isSafeSeaName(String(sea)) ? String(sea) : '')
    let turnId = o?.turnId || null
    if (!turnId) {
      const open = findOpenTurn(root, s ? { sea: s } : {})
      if (open) { turnId = open.turnId; s = s || open.sea || 'main' }
    }
    if (!turnId) return null
    if (!replyRef || !replyRef.file) return null // 没有 rawRef 不硬关，留给 stale abandon，不猜 reply
    s = s || 'main'
    const found = findTurn(root, turnId)
    const cur = found ? found.turn : null
    if (!cur) return null
    const nowD = at instanceof Date ? at : new Date(at)
    let before = o?.before || beforeByTurn.get(turnId) || null
    let audit = null
    if (before) {
      try { audit = runPostTurnAudit({ root, sea: s, turnId, before, after: captureBefore(root, s), at: nowD }) } catch { audit = null }
    }
    const basePatch = {
      state: 'closed', closedAt: nowD.toISOString(), asOf: new Date().toISOString(),
      sea: s,
      reply: { rawRef: { file: replyRef.file, line: replyRef.line }, chars: String(reply || '').length, hash: sha(reply) },
      model: { via: 'host', name: model && model.name ? String(model.name).slice(0, 40) : 'host' },
      degraded: cur.degraded || [], truncated: false,
    }
    if (audit) {
      basePatch.conservation = audit.conservation
      basePatch.alarms = audit.alarms
      basePatch.missing = audit.missing
    } else {
      basePatch.missing = ['conservation.runtime']
    }
    if (!cur.identity) basePatch.identity = { version: null }
    if (!cur.norms) basePatch.norms = { rules: 0, pins: 0, boundary: 0 }
    let r = closeTurn(root, turnId, basePatch)
    if (!r.ok && audit) {
      // 2048 字节上限：审计指针太胖就只留 refs，丢掉 verdicts/alarms 重试，保证关轮成功。
      r = closeTurn(root, turnId, {
        ...basePatch,
        conservation: { refs: audit.conservation.refs, verdicts: [] },
        alarms: [],
        missing: ['conservation.runtime'],
      })
    }
    if (r.ok) {
      try {
        if (traceEnabled()) {
          traceTurnClose({
            tr: turnId, root, sea: s, sid,
            closedAt: basePatch.closedAt, reply: basePatch.reply,
            conservation: basePatch.conservation || null, missing: basePatch.missing || [], alarms: basePatch.alarms || [],
          })
        }
      } catch {}
      openBySid.delete(String(sid || ''))
      beforeByTurn.delete(turnId)
    }
    return r.ok ? turnId : null
  } catch { return null }
}

export function runtimeState(env = process.env) {
  const m = String(env.C2_KERNEL || 'on').toLowerCase()
  return { mode: m, turnsConnected: m === 'shadow' || m === 'on' }
}
