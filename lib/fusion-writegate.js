/**
 * 真实写回的影子闸/回执（默认 C2_KERNEL=on + CONSERVATION_MODE=enforce；off/shadow 显式可关）
 * shadow：只记台账、不拦；enforce：只拦硬不变量（规矩/承诺自动写、身份核心字段、raw/证据/收据等）。
 * 不存正文；只记卡 id / 类型 / actor / 回执。
 * 2026-12-28 全修：
 *   - 写闸升级为 hardGate（覆盖 identity/raw/evidence/rule/merge/id/supersede/import）；
 *   - 每海独立：ledger/turn 都按 sea 落盘；actor=user 的显式工具（promise/import）才可写规矩/承诺；
 *   - P0 告警后按海写 stop 标记，自动写（actor != user）先被 conservation-auto-stop 拦。
 */
import { resolveRoot, ensureLayout, isSafeSeaName, loadIdentity } from './fusion-root.js'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  hardGate, appendConservationLedger, appendConservationAlarm, autoWriteStopped, identityView,
} from './fusion-conservation.js'
import { readTurnsForSea, findOpenTurn, upsertTurn } from './fusion-turn.js'

export function writeGateMode(env = process.env) {
  const rawK = String(env.C2_KERNEL == null || env.C2_KERNEL === '' ? 'on' : env.C2_KERNEL).toLowerCase()
  const k = ['off', 'shadow', 'on'].includes(rawK) ? rawK : 'on'
  const defC = k === 'on' ? 'enforce' : 'shadow'
  const rawC = String(env.CONSERVATION_MODE == null || env.CONSERVATION_MODE === '' ? defC : env.CONSERVATION_MODE).toLowerCase()
  const c = ['shadow', 'enforce'].includes(rawC) ? rawC : defC
  return { kernel: k, conservation: c, active: k === 'shadow' || k === 'on', enforce: c === 'enforce' && k === 'on' }
}

const cleanSea = (sea) => {
  const s = String(sea == null || sea === '' ? 'main' : sea)
  return isSafeSeaName(s) ? s : 'main'
}

/**
 * 通用记忆写闸：调 hardGate → 落 ledger → 阻断时告警/停自动写。
 * op: memory-add | memory-promise | memory-annotate | memory-archive | memory-restore | memory-date | memory-import | memory-supersede
 */
export function gateMemoryWrite({
  op = 'memory-add', args = {}, actor = 'model', source = 'auto', root, sea = 'main', env = process.env,
  receipt = null, before = {}, after = {}, proposal = null, turnId = null, kind = 'mem', evidenceRefs = [],
} = {}) {
  const m = writeGateMode(env)
  if (!m.active) return { ok: true, skipped: true, mode: 'off' }
  root = root || resolveRoot()
  const s = cleanSea(sea)
  let g
  const stop = autoWriteStopped(root, s)
  if (stop.stopped && actor !== 'user') {
    g = { verdict: 'block', code: 'conservation-auto-stop', detail: 'P0 告警后停自动写（24h）: ' + String(stop.code || ''), tier: 'gate' }
  } else {
    g = hardGate({ op, actor, source, before, after, receipt, proposal })
  }
  const verdict = g.verdict === 'block' ? (m.enforce ? 'block' : 'warn') : 'ok'
  let ledger = false
  try {
    appendConservationLedger(root, {
      kind, tier: 'gate', verdict, code: g.code, turnId: turnId || null, sea: s,
      metrics: { op: String(op), actor: String(actor), ...(g.detail ? { detail: String(g.detail).slice(0, 120) } : {}) },
      evidenceRefs: Array.isArray(evidenceRefs) ? evidenceRefs.filter((x) => x != null).slice(0, 16) : [],
    })
    ledger = true
  } catch {}
  if (verdict === 'block') {
    // 写闸拦截本身已经生效（不落盘）；告警只记 P1，不触发“停自动写”熔断（P0 熔断只给轮后审计真故障）。
    try { appendConservationAlarm(root, s, { level: 'P1', kind, code: g.code, detail: g.detail || '', turnId: turnId || null }) } catch {}
  }
  return { ok: verdict !== 'block', wouldBlock: g.verdict === 'block', shadow: !m.enforce, code: g.code, verdict, detail: g.detail || '', ledger }
}

/** 写前硬不变量检查（memory_add / 自动提取）——兼容旧签名，内部走 gateMemoryWrite。 */
export function preWriteCheck({ args = {}, actor = 'model', root, sea = 'main', env = process.env, op: opIn = null, receipt: receiptIn = null, after: afterIn = null, before = {}, turnId = null } = {}) {
  const a = args || {}
  const isTaboo = a.kind === 'taboo' || a.kind === 'rule' || a.kind === 'setting'
  const isRule = a.rule === true || isTaboo
  const isPromise = a.promise === true || a.promiseWhat || a.kind === 'promise'
  const op = opIn || (Array.isArray(a.supersedes) && a.supersedes.length ? 'memory-supersede' : 'memory-add')
  // H166：把 kind 一律带进 after（原来只有 rule/promise 才带，taboo 被丢成 {}，hardGate 看不见）；
  // rule 保持 a.rule 原值，不把 taboo 伪装成 rule。
  const after = afterIn || { kind: a.kind, rule: a.rule === true, promise: isPromise, promiseWhat: a.promiseWhat, purity: a.purity }
  const receipt = receiptIn || (op === 'memory-supersede' ? { supersede: true, ids: a.supersedes } : null)
  // H178（独立审查 P0-01）：防"自动写把已有规矩/承诺/禁区/设定作废"——supersedes 或同 factKey 指向受保护旧卡时，模型不让过。
  try {
    const m = writeGateMode(env)
    if (m.active && actor !== 'user' && (Array.isArray(a.supersedes) && a.supersedes.length || a.factKey)) {
      const R = root || resolveRoot()
      const s = cleanSea(sea)
      const f = join(R, 'seas', s, 'data.json')
      if (existsSync(f)) {
        const pts = (JSON.parse(readFileSync(f, 'utf8')).points || [])
        const ids = Array.isArray(a.supersedes) ? a.supersedes.map(Number) : []
        const targets = pts.filter((p) => p && !p.dead && (
          ids.includes(Number(p.id)) ||
          (a.factKey && p.factKey && String(p.factKey) === String(a.factKey))
        ))
        const prot = targets.filter((p) => p.rule === true || ['taboo', 'rule', 'promise', 'setting'].includes(String(p.kind || '')) || p.promiseWhat)
        if (prot.length) {
          const rid = prot.map((p) => '#' + p.id).join(',')
          const code = 'protected-supersede'
          const detail = `不能自动作废规矩/承诺/禁区/设定：${rid}（要改须本人显式操作）`
          if (m.enforce) {
            try { appendConservationAlarm(R, s, { level: 'P1', kind: 'mem', code, detail, turnId: turnId || null }) } catch {}
            return { ok: false, wouldBlock: true, shadow: false, code, verdict: 'block', detail, ledger: false }
          }
          return { ok: true, wouldBlock: true, shadow: true, code, verdict: 'warn', detail, ledger: false }
        }
      }
    }
  } catch {}
  return gateMemoryWrite({ op, args: a, actor, source: 'auto', root, sea, env, receipt, after, before, turnId, kind: 'mem' })
}

/** 写入成功后：记台账 + 挂到本海最近 open 的 turn.writes（只记回执，不存正文）。 */
export function recordMemoryWrite({ cardId = null, kind = 'feeling', actor = 'model', receipt = '', title = '', root, sea = 'main', env = process.env, op = 'memory-add', turnId = null, supersedes = [] } = {}) {
  const m = writeGateMode(env)
  if (!m.active) return null
  root = root || resolveRoot()
  const s = cleanSea(sea)
  try { ensureLayout(root) } catch {}
  const out = { turnId: null, ledger: false, writes: false, sea: s }
  try {
    appendConservationLedger(root, {
      kind: 'mem', tier: 'gate', verdict: 'ok', code: op === 'memory-supersede' ? 'memory-supersede' : 'memory-add', turnId: turnId || null, sea: s,
      metrics: {
        cardId: cardId == null ? null : Number(cardId), kind: String(kind || ''), actor: String(actor), op: String(op),
        titleHash: require_hash(title), supersedes: Array.isArray(supersedes) ? supersedes.slice(0, 8) : [],
      },
      evidenceRefs: cardId == null ? [] : [cardId],
    })
    out.ledger = true
  } catch {}
  try {
    const cur = findOpenTurn(root, { sea: s })
    if (cur) {
      const writes = Array.isArray(cur.writes) ? cur.writes : []
      writes.push({ kind: 'episode', id: cardId == null ? null : Number(cardId), ok: true, receipt: String(receipt || '').slice(0, 80), op: String(op || 'memory-add') })
      const r = upsertTurn(root, { ...cur, writes: writes.slice(-8), sea: s }, { sea: s })
      if (r.ok) { out.turnId = cur.turnId; out.writes = true }
    }
  } catch {}
  return out
}

function require_hash(s) {
  // 只给标题留 8 位指纹，不存标题正文；避免循环依赖 crypto
  let h = 2166136261
  for (const ch of String(s || '')) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619) >>> 0 }
  return h.toString(16).padStart(8, '0')
}

/**
 * memory_import 成功后补目标海 ledger 行（保留源海 gate 行）。
 * 只在导入成功之后调用：不在导入前 ensureSea(to)，不破坏“目标海必须不存在/为空”的语义。
 */
export function recordImportTarget({ root, from = 'main', to = '', n = 0, archived = 0, skipped = 0, actor = 'user', env = process.env } = {}) {
  const m = writeGateMode(env)
  if (!m.active) return null
  const t = String(to || '')
  if (!t || !isSafeSeaName(t)) return null
  root = root || resolveRoot()
  try {
    appendConservationLedger(root, {
      kind: 'mem', tier: 'gate', verdict: 'ok', code: 'memory-import', sea: t, turnId: null,
      metrics: { op: 'memory-import', from: String(from || 'main'), to: t, count: Number(n) || 0, archived: Number(archived) || 0, skipped: Number(skipped) || 0, actor: String(actor || 'user') },
      evidenceRefs: [],
    })
    return { ok: true, sea: t, ledger: true }
  } catch { return { ok: false, sea: t, ledger: false } }
}

/** 身份核心字段保护（供 identity 提案/直写调用方使用；不自动改身份）。传入 root 时落 ledger。 */
export function guardIdentityWrite({ before = {}, after = {}, actor = 'model', approvedByUser = false, root = null, sea = 'main', basis = [] } = {}) {
  const keys = ['name', 'aliases', 'relationship', 'address', 'boundaries', 'tone', 'goals', 'projects']
  const b = identityView(before || {}), a = identityView(after || {})
  const changed = keys.filter((k) => JSON.stringify(b?.[k] ?? null) !== JSON.stringify(a?.[k] ?? null))
  if (!changed.length) {
    if (root) { try { appendConservationLedger(root, { kind: 'id', tier: 'gate', verdict: 'ok', code: 'identity-unchanged', sea: cleanSea(sea), metrics: { actor: String(actor) } }) } catch {} }
    return { ok: true, changed }
  }
  const user = actor === 'user' || approvedByUser === true
  if (!user) {
    if (root) {
      try {
        appendConservationLedger(root, { kind: 'id', tier: 'gate', verdict: 'block', code: 'identity-protected', sea: cleanSea(sea), metrics: { actor: String(actor), changed: changed.join(',') } })
        appendConservationAlarm(root, cleanSea(sea), { level: 'P0', kind: 'id', code: 'identity-protected', detail: '核心身份字段只能本人改或人批提案' })
      } catch {}
    }
    return { ok: false, changed, code: 'identity-protected', reasons: ['核心身份字段只能本人改或人批提案'] }
  }
  if (root) {
    const g = hardGate({
      op: 'identity-update', actor: approvedByUser ? 'proposal' : 'user', source: 'user',
      before: { identity: before }, after: { identity: after },
      proposal: approvedByUser ? { approvedByUser: true, basis: Array.isArray(basis) ? basis : ['user'] } : null,
    })
    try {
      appendConservationLedger(root, { kind: 'id', tier: 'gate', verdict: g.verdict === 'block' ? 'block' : 'ok', code: g.code, sea: cleanSea(sea), metrics: { actor: String(actor), changed: changed.join(',') } })
    } catch {}
    if (g.verdict === 'block') return { ok: false, changed, code: g.code, reasons: [g.detail || '身份写闸拒绝'] }
  }
  return { ok: true, changed }
}
