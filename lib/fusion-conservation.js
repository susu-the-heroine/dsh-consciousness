/**
 * 识海更新 · 三守恒运行层（硬不变量写闸 / 单卡残差审计 / 身份轨迹 / 情绪隔离）
 * - 写闸：只拦硬不变量（protected 身份、raw/证据、规矩承诺自动写、合并/改 id、无 basis 身份变更）
 * - 分数/风格/聚合/情绪只记账告警；不生成后拦截；不静默删。
 * - 审计账：main 落 ledger/conservation.jsonl，非 main 落 seas/<sea>/ledger/conservation.jsonl；
 *   只追加、单写者、不进检索；turn 只存指针。
 * - 阈值/告警：main 落 state/thresholds.json、state/conservation-alarms.jsonl；非 main 落 seas/<sea>/state/。
 * 2026-12-28 全修：默认 kernel=on / conservation=enforce（C2_KERNEL / CONSERVATION_MODE 显式可关）。
 */
import { join } from 'node:path'
import { layout, layoutFor, ensureLayout, ensureSea, isSafeSeaName, appendJsonl, readJsonl, coreDiff, CORE_IDENTITY_FIELDS, readJson, writeJsonAtomic } from './fusion-root.js'
import { traceEnabled, traceOn, traceEnsureActive, traceConsSpan } from './trace.js'

export const DEFAULT_THRESHOLDS = Object.freeze({
  identity: { sameIdentity: 0.36, humanVsMachine: 0.60, dualEngineAgreement: 0.95 },
  memory: { singleP1: 0.02, singleP0: 0.10, countP0: 3 },
  emotion: { minTurnsForThreshold: 50, sizeGrowthWarn: 1.5 },
  alarms: { autoWriteStop: true, stopWindowMs: 24 * 60 * 60 * 1000 },
  ledgerVersion: 1,
})

export function thresholdsPath(root, sea = 'main') { return join(seaStateDir(root, sea), 'thresholds.json') }
export function alarmsPath(root, sea = 'main') { return join(seaStateDir(root, sea), 'conservation-alarms.jsonl') }
export function stopPath(root, sea = 'main') { return join(seaStateDir(root, sea), 'conservation-stop.json') }

/** main 用根 state；其它海用 seas/<海>/state（与 layoutFor 的 evidence 根一致）。 */
function seaStateDir(root, sea = 'main') {
  const s = String(sea || 'main')
  if (s === 'main') return layout(root).state
  if (!isSafeSeaName(s)) throw new Error('非法海名：' + s)
  return join(layoutFor(root, s).evidence, 'state')
}

function deepMerge(base, over) {
  if (!over || typeof over !== 'object' || Array.isArray(over)) return base
  const out = { ...base }
  for (const [k, v] of Object.entries(over)) {
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && base && typeof base[k] === 'object' && !Array.isArray(base[k])
      ? deepMerge(base[k], v) : v
  }
  return out
}

/** 身份对象规范化视图：把 tone.address 映射到 address，供 coreDiff/轨迹判等。 */
export function identityView(id) {
  if (!id || typeof id !== 'object') return {}
  const v = { ...id }
  const addr = v.address ?? (v.tone && typeof v.tone === 'object' ? v.tone.address : undefined)
  if (addr != null) v.address = addr
  return v
}

/** 阈值落盘：第一次用到时写 state/thresholds.json（每海独立），之后读回并补齐默认值。 */
export function ensureThresholds(root, sea = 'main', env = process.env) {
  const s = String(sea || 'main')
  const p = thresholdsPath(root, s)
  let doc = null
  try { doc = readJson(p, null) } catch {}
  const modes = { kernel: String(env.C2_KERNEL || 'on'), conservation: String(env.CONSERVATION_MODE || 'enforce') }
  if (!doc || !doc.thresholds) {
    doc = { v: 1, at: new Date().toISOString(), sea: s, thresholds: DEFAULT_THRESHOLDS, modes }
    try { writeJsonAtomic(p, doc) } catch {}
  } else if (!doc.modes || doc.modes.kernel !== modes.kernel || doc.modes.conservation !== modes.conservation) {
    doc = { ...doc, modes, at: new Date().toISOString() }
    try { writeJsonAtomic(p, doc) } catch {}
  }
  return { path: p, thresholds: deepMerge(DEFAULT_THRESHOLDS, doc.thresholds), doc }
}

/** 告警落盘；P0 同时写 stop 标记，写闸据此停自动写（24h 窗口）。 */
export function appendConservationAlarm(root, sea = 'main', alarm = {}) {
  const s = String(sea || 'main')
  const row = {
    at: alarm.at || new Date().toISOString(),
    sea: s,
    level: alarm.level === 'P0' ? 'P0' : 'P1',
    kind: alarm.kind || 'mem',
    code: alarm.code || 'alarm',
    turnId: alarm.turnId || null,
    detail: String(alarm.detail || '').slice(0, 240),
  }
  try { appendJsonl(alarmsPath(root, s), row) } catch {}
  if (row.level === 'P0') {
    try {
      const win = Number((DEFAULT_THRESHOLDS.alarms && DEFAULT_THRESHOLDS.alarms.stopWindowMs) || 86400000)
      writeJsonAtomic(stopPath(root, s), { at: row.at, sea: s, code: row.code, turnId: row.turnId, reason: row.detail, windowMs: win })
    } catch {}
  }
  return row
}

export function readConservationAlarms(root, sea = 'main', limit = 50) {
  let rows = []
  try { rows = readJsonl(alarmsPath(root, sea)) } catch { rows = [] }
  const n = Number(limit)
  return Number.isFinite(n) && n > 0 ? rows.slice(-n) : rows
}

export function autoWriteStopped(root, sea = 'main', now = Date.now()) {
  try {
    const j = readJson(stopPath(root, sea), null)
    if (!j || !j.at) return { stopped: false }
    const t = Date.parse(j.at)
    const win = Number(j.windowMs) || 86400000
    if (!Number.isFinite(t) || now - t > win) return { stopped: false, expired: true }
    return { stopped: true, ...j }
  } catch { return { stopped: false } }
}

export function clearAutoWriteStop(root, sea = 'main') {
  const s = String(sea || 'main')
  try { writeJsonAtomic(stopPath(root, s), { at: new Date(0).toISOString(), windowMs: 0, cleared: true }) } catch {}
  return { ok: true, sea: s }
}

/**
 * 旧人格守恒快照（identity/personality-state.json，fix-shitai 迁移）：
 * 旧 /personality/check 基线（memoryIds/boundary/rulesDigest）。**只归档展示**，
 * 不参与身份写闸、不冒充当前身份（C 圆桌口径：旧快照归档，新用 identityTrajectory + ledger + 提案）。
 */
export function readLegacyPersonality(root, sea = 'main') {
  const s = String(sea || 'main')
  const p = join(layoutFor(root, s).identity, 'personality-state.json')
  const j = readJson(p, null)
  if (!j || typeof j !== 'object') return { present: false, path: p, note: '旧人格守恒快照未迁入（只归档，不参与写闸）' }
  const ids = Array.isArray(j.memoryIds) ? j.memoryIds : (j.memoryIds && typeof j.memoryIds === 'object' ? Object.keys(j.memoryIds) : [])
  const boundary = Array.isArray(j.boundary) ? j.boundary : (Array.isArray(j.boundaries) ? j.boundaries : [])
  return {
    present: true, path: p,
    at: j.at || j.updatedAt || j.savedAt || null,
    memoryIds: ids.length,
    boundary: boundary.length,
    rulesVersion: j.rulesVersion ?? null,
    rulesDigest: j.rulesDigest ?? null,
    judgmentKeys: j.judgment && typeof j.judgment === 'object' ? Object.keys(j.judgment).length : null,
    note: '旧 /personality/check 基线快照：只归档展示，不参与身份写闸/不冒充当前身份；新口径以 identityTrajectory + ledger 为准',
  }
}

/**
 * 身份写闸（hardGate 兼容包装，返回 {verdict,code,detail,tier}）。
 * 供 fix-shitai 的 fusion-identity-actions.gateIdentity 直接调用（它会优先查 conservation.guardIdentityWrite）。
 */
export function guardIdentityWrite(args = {}) {
  return hardGate({
    op: args.op || 'identity-update', actor: args.actor || 'model', source: args.source || 'auto',
    before: args.before || {}, after: args.after || {}, proposal: args.proposal || null, receipt: args.receipt || null,
  })
}

/**
 * 治理日衰减/情绪回落巡检（每海 24h 一次，幂等；可测试函数）。
 * 返回 {ok, skipped?, at, seas:[{sea, ran, reason, changed, error}], ran, errors}。
 */
export async function runGovernanceSweep({ root = null, env = process.env, seas = null, now, force = false, allowNoLegacy = true } = {}) {
  try {
    if (String(env.C2_NO_GOVERNANCE || '') === '1') return { ok: true, skipped: 'C2_NO_GOVERNANCE', at: new Date().toISOString(), seas: [], ran: 0, errors: 0 }
    const r = root || (await import('./fusion-root.js')).resolveRoot(env)
    const G = await import('./fusion-governance.js')
    const list = Array.isArray(seas) && seas.length ? seas : (typeof G.listGovernanceSeas === 'function' ? G.listGovernanceSeas(r) : ['main'])
    const out = []
    let ran = 0, errors = 0
    for (const sea of (list.length ? list : ['main'])) {
      try {
        const t = G.tickGovernance({ root: r, sea, now, force, allowNoLegacy })
        if (t && t.ran) ran++
        if (t && t.ok === false) errors++
        out.push({ sea, ran: !!(t && t.ran), reason: (t && (t.reason || t.error)) || 'ok', changed: (t && t.changed) || null, error: t && t.ok === false ? String(t.error || '') : '' })
      } catch (e) { errors++; out.push({ sea, ran: false, reason: 'throw', error: String((e && e.message) || e) }) }
    }
    return { ok: errors === 0, at: new Date().toISOString(), seas: out, ran, errors }
  } catch (e) { return { ok: false, at: new Date().toISOString(), seas: [], ran: 0, errors: 1, error: String((e && e.message) || e) } }
}

/** 硬不变量写闸（纯函数）。op 支持 memory-* / identity-update / delete / purge / overwrite / raw-* / merge。 */
export function hardGate({
  op = 'update', actor = 'model', source = 'auto', before = {}, after = {}, receipt = null, proposal = null,
} = {}) {
  const blocked = (code, detail) => ({ verdict: 'block', code, detail, tier: 'gate' })
  const ok = (code = 'ok', detail = '') => ({ verdict: 'ok', code, detail, tier: 'gate' })
  const b = before || {}, a = after || {}

  // 1) 身份核心字段：只能人改，或人批提案；模型/自动写只准 tone.style 等生长层
  const idChanged = coreDiff(identityView(b.identity || {}), identityView(a.identity || {}))
  if (idChanged.length) {
    const user = actor === 'user'
    const approved = actor === 'proposal' && proposal && proposal.approvedByUser === true
    if (!user && !approved) return blocked('identity-protected', `核心身份字段只能本人改：${idChanged.join(',')}`)
    if (!user && approved && !(Array.isArray(proposal?.basis) && proposal.basis.length > 0)) return blocked('identity-no-basis', '身份提案缺 basis/证据')
    if (user && !(Array.isArray(a.identityBasis) && a.identityBasis.length > 0) && source === 'auto') return blocked('identity-no-basis', '自动来源缺 basis')
  }
  if (a.identity && b.identity && a.identity.tone && b.identity.tone) {
    const coreTone = ['address'].filter((k) => JSON.stringify(a.identity.tone?.[k] ?? null) !== JSON.stringify(b.identity.tone?.[k] ?? null))
    if (coreTone.length && actor !== 'user' && !(proposal && proposal.approvedByUser)) return blocked('identity-protected', `tone.${coreTone.join(',')} 只能本人改`)
  }

  // 2) raw/证据：可删卡不可删 raw；覆盖/删除必须有收据；raw 真删需显式批准
  const touchesRaw = op === 'raw-delete' || op === 'raw-overwrite' || a.raw || b.raw
  const touchesEvidence = op === 'delete' || op === 'purge' || op === 'overwrite' || a.evidence || b.evidence
  if (op === 'raw-delete') {
    if (!receipt || receipt.rawDeleteApproved !== true) return blocked('raw-delete-no-approval', 'raw 删除需显式批准与收据')
  } else if (touchesRaw && !receipt) {
    return blocked('raw-no-receipt', 'raw 覆盖/删除必须有收据')
  } else if (touchesEvidence && (op === 'delete' || op === 'purge' || op === 'overwrite') && !receipt) {
    return blocked('evidence-no-receipt', '证据删除/覆盖必须有收据')
  }

// 3) 规矩/承诺/禁区：自动写不能造规矩；purity 明确不为 1 时拦；显式 promise/禁区 工具按 user 授权走
// H166（安全调研）：kind='taboo' 原来漏在这条外——usage.js 会把它当「规矩·必须守」，模型自动写一条 taboo 就能进常驻规矩块。
const isRuleOrPromise = a.rule === true || a.kind === 'taboo' || a.kind === 'rule' || a.kind === 'promise' || a.kind === 'setting' || a.promiseWhat || a.promise === true
if (isRuleOrPromise && actor !== 'user') return blocked('setting-auto-write', '规矩/承诺/禁区/设定只能本人显式写')
  if (isRuleOrPromise && a.purity != null && Number(a.purity) !== 1) return blocked('setting-purity', `规矩/承诺 purity=${a.purity}≠1`)

  // 4) 改口/接替/导入必须有收据（不删旧卡）
  if (op === 'supersede' || op === 'memory-supersede') {
    if (!(receipt && receipt.supersede === true)) return blocked('supersede-no-receipt', '改口/接替必须有收据')
  }
  if (op === 'memory-import' && !(receipt && receipt.to)) return blocked('import-no-receipt', '导入必须写明目标海')

  // 5) 真合并 / 改点 id
  if (a.id != null && b.id != null && String(a.id) !== String(b.id)) return blocked('id-change', '不允许改卡 id')
  if (op === 'merge' && !(receipt && receipt.mergeApproved === true)) return blocked('merge-no-receipt', '真合并需显式收据')

  return ok()
}

export function auditCardResidual({ before = [], after = [], thresholds = DEFAULT_THRESHOLDS.memory } = {}) {
  const bmap = new Map((before || []).map((c) => [String(c.id), c]))
  const amap = new Map((after || []).map((c) => [String(c.id), c]))
  const results = []
  for (const [id, bc] of bmap) {
    const ac = amap.get(id)
    const expected = Number.isFinite(bc.expectedStrength) ? bc.expectedStrength : Number(bc.strength ?? 1)
    const actual = ac ? Number(ac.strength ?? 1) : 0
    // 2026-12-28 H28：残差只算「丢失/异常下降」。合法上涨（被想起→强化、刷新、merge 增强）不算残差；
    // 超过上限的旧强度被 reinforce 夹回 MAX_STABILITY（3650）属合法归一，由 runtime 的 expectedStrength 处理（给上限值）。
    // expected 是「合法下限」：actual >= expected 一律残差 0；缺卡 actual=0 → 残差 expected（仍 P0）。
    const residual = Math.max(0, expected - actual)
    results.push({ id, expected, actual, residual, missing: !ac })
  }
  const high = results.filter((r) => r.residual >= thresholds.singleP0)
  // p1 只装「warn 档」：≥ singleP1 且 < singleP0；避免 p0 卡在 p1/evidenceRefs 里重复（H28 事故里 139,228 各出现两次）。
  const mid = results.filter((r) => r.residual >= thresholds.singleP1 && r.residual < thresholds.singleP0)
  let verdict = 'ok', code = 'ok'
  if (high.length || mid.length >= thresholds.countP0) { verdict = 'block'; code = 'card-residual-p0' }
  else if (mid.length) { verdict = 'warn'; code = 'card-residual-p1' }
  return { verdict, code, tier: 'audit', p0: high.map((r) => r.id), p1: mid.map((r) => r.id), results }
}

export function identityTrajectory({ before = {}, after = {}, actor = 'model', basis = [], approvedByUser = false } = {}) {
  const changed = coreDiff(before, after)
  if (!changed.length) return { verdict: 'equiv', code: 'identity-unchanged', changed: [] }
  if (actor === 'user' && Array.isArray(basis) && basis.length) return { verdict: 'equiv', code: 'identity-user-authorized', changed }
  if (actor === 'proposal' && approvedByUser && Array.isArray(basis) && basis.length) return { verdict: 'equiv', code: 'identity-proposal-approved', changed }
  return { verdict: 'warn', code: 'identity-unregistered-change', changed, detail: '未登记/无 basis/非本人改 protected 字段' }
}

export function emotionObserve({ before = {}, after = {}, thresholds = DEFAULT_THRESHOLDS.emotion } = {}) {
  const flags = []
  const bk = Object.keys(before || {}), ak = Object.keys(after || {})
  const newKeys = ak.filter((k) => !bk.includes(k))
  if (newKeys.length) flags.push({ code: 'emotion-new-keys', keys: newKeys })
  const bSize = Buffer.byteLength(JSON.stringify(before || {}), 'utf8')
  const aSize = Buffer.byteLength(JSON.stringify(after || {}), 'utf8')
  if (bSize > 0 && aSize / bSize > thresholds.sizeGrowthWarn) flags.push({ code: 'emotion-size-growth', ratio: +(aSize / bSize).toFixed(2) })
  if (after?.usedInDecisionEvidence === true || after?.inDecisionEvidence === true) flags.push({ code: 'emotion-in-decision', detail: '情绪被当决策证据' })
  return { verdict: flags.length ? 'warn' : 'ok', tier: 'audit', flags, note: '只记账告警；阈值需真实 ≥50 轮后再定' }
}

export function dualEngineAgreement(a = [], b = []) {
  const n = Math.max(a.length, b.length)
  if (!n) return { rate: 1, agree: 0, total: 0, ok: true }
  let agree = 0
  for (let i = 0; i < n; i++) if (JSON.stringify(a[i] ?? null) === JSON.stringify(b[i] ?? null)) agree++
  const rate = agree / n
  return { rate, agree, total: n, ok: rate >= DEFAULT_THRESHOLDS.identity.dualEngineAgreement }
}

/** 2026-12-28 每海独立：main 仍落根 ledger/；别的海落 seas/<sea>/ledger/（旧行不带 sea 仍算 main）。 */
function ledgerFile(root, sea = 'main') {
  const name = String(sea || 'main')
  if (name === 'main') return join(layout(root).ledger, 'conservation.jsonl')
  if (!isSafeSeaName(name)) throw new Error('非法海名：' + name)
  return join(layoutFor(root, name).evidence, 'ledger', 'conservation.jsonl')
}

/** 对外暴露每海账本路径（面板/离线体检用）。 */
export function ledgerPathForSea(root, sea = 'main') { return ledgerFile(root, sea) }

export function appendConservationLedger(root, entry = {}) {
  const sea = String(entry.sea || 'main')
  const file = ledgerFile(root, sea)
  try { if (sea === 'main') ensureLayout(root); else ensureSea(root, sea) } catch {}
  // T-P2-03：on 才在守恒账行挂 tr（=turnId/当前 trace）；shadow 不改原行，只在 trace 里落 cons span。
  let _tr = ''
  if (traceEnabled()) {
    try {
      const _want = String(entry.tr || entry.turnId || '')
      const _ctx = traceEnsureActive({ root, sea, src: 'conservation' })
      const _cur = (_ctx && _ctx.tr) || ''
      _tr = _want && _cur === _want ? _cur : (_cur || _want)
    } catch {}
  }
  const row = {
    id: entry.id || 'c-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6),
    at: entry.at || new Date().toISOString(),
    turnId: entry.turnId || null,
    ...(traceOn() && _tr ? { tr: _tr } : {}),
    kind: entry.kind || 'mem', // id | mem | emo
    tier: entry.tier || 'audit', // gate | audit | offline
    verdict: entry.verdict || 'ok',
    code: entry.code || 'ok',
    sea,
    metrics: entry.metrics || {},
    evidenceRefs: Array.isArray(entry.evidenceRefs) ? entry.evidenceRefs : [],
    version: entry.version || 1,
  }
  // 幂等：同一条提案批准只留一行（面板/提案箱两条路径可能都写；谁先写谁生效）。
  if (row.code === 'identity-proposal-approved' && row.metrics && row.metrics.proposalId != null) {
    try {
      const old = readJsonl(file)
      const dup = old.find((r) => r.code === row.code && r.metrics && String(r.metrics.proposalId) === String(row.metrics.proposalId) && String(r.metrics.version) === String(row.metrics.version))
      if (dup) return { ...row, id: dup.id, deduped: true }
    } catch {}
  }
  appendJsonl(file, row)
  if (traceEnabled()) {
    try { traceConsSpan({ root, sea, tr: _tr, row, turnId: entry.turnId || '' }) } catch {}
  }
  return row
}

export function readConservationLedger(root, sea = 'main') {
  return readJsonl(ledgerFile(root, sea))
}

export function conservationSummary(root, sea = 'main') {
  const rows = readConservationLedger(root, sea)
  const byKind = { id: [], mem: [], emo: [] }
  for (const r of rows) (byKind[r.kind] || (byKind[r.kind] = [])).push(r)
  return {
    total: rows.length,
    runtime: rows.length ? 'ledger_only' : 'not_connected',
    kinds: Object.fromEntries(Object.entries(byKind).map(([k, v]) => [k, { n: v.length, last: v.length ? v[v.length - 1] : null, block: v.filter((x) => x.verdict === 'block').length, warn: v.filter((x) => x.verdict === 'warn').length }])),
  }
}

/** 离线体检汇总（给面板 /api/conservation/check 用；只读，不冒充实时通过）。 */
export function runOfflineCheck(root, sea = 'main') {
  const s = String(sea || 'main')
  let rows = []
  try { rows = readConservationLedger(root, s) } catch {}
  const sum = conservationSummary(root, s)
  const th = ensureThresholds(root, s)
  const alarms = readConservationAlarms(root, s, 20)
  const allAlarms = readConservationAlarms(root, s, 0)
  return {
    asOf: new Date().toISOString(),
    sea: s,
    runtime: sum.total ? 'ledger_only' : 'not_connected',
    ledger: { total: sum.total, byKind: sum.kinds, last: rows.length ? rows[rows.length - 1] : null },
    alarms: { total: allAlarms.length, p0: allAlarms.filter((a) => a.level === 'P0').length, recent: alarms, autoWriteStopped: autoWriteStopped(root, s).stopped },
    thresholds: th.thresholds,
    legacyPersonality: readLegacyPersonality(root, s),
    offline: { judgeBox: true, tests: ['conservation-mem.mjs', 'conservation-emo.mjs', 'fusion-conservation-runtime.mjs'], lastRun: null, note: '离线判据在库；运行态以 ledger 为准，不伪造实时通过' },
  }
}

export const PROTECTED_IDENTITY_FIELDS = CORE_IDENTITY_FIELDS
