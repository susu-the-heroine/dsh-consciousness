/**
 * H87 · C2_STATE=shadow 接线辅助：只审计，不注入。
 * - off（未设/off/0/其他）：零改动。
 * - shadow：tools/inject 可挂 state/verify 审计字段；不改 log/parts/prompt/答案/排序/默认路径。
 * - on：v0 写死为不注入（等同 off，不假装 on；STATE_ON_SUPPORTED=false）。
 * 不写库、不调 LLM、不复用 event-cards/deep。
 */
import { buildPersonState } from './person-state.js'
import { auditState } from './read-verify.js'

export const STATE_SWITCH = 'C2_STATE'
export const STATE_ON_SUPPORTED = false

export function stateMode(env = process.env) {
  const v = String((env && env[STATE_SWITCH]) == null ? '' : env[STATE_SWITCH]).trim().toLowerCase()
  if (v === 'shadow') return 'shadow'
  // on/1/true 等：v0 写死不注入；不落审计、不改输出（等同 off）。
  return ''
}

/** 产品卡/断言 → L0 证据（只读，不写库）。 */
export function evidenceFromCards(cards = []) {
  const list = Array.isArray(cards) ? cards : []
  return list.filter(Boolean).map((p) => {
    const id = p.turn && /^D\d+:\d+$/.test(String(p.turn)) ? String(p.turn) : String(p.id != null ? p.id : (p.card_id != null ? p.card_id : ''))
    const text = String(p.text || p.evidence || p.quote || '')
    const evRef = p.evidenceRef && typeof p.evidenceRef === 'object' ? p.evidenceRef : null
    return {
      id,
      card_id: p.id != null ? p.id : p.card_id,
      session: p.session || (evRef && evRef.file ? 'file:' + evRef.file : (p.src || ('card:' + id))),
      speaker: String(p.speaker || ''),
      text,
      quote: String((evRef && evRef.quote) || p.evidence || text),
      title: p.title || '',
      born: p.born != null ? p.born : (p.validFrom != null ? p.validFrom : (p.eventAt != null ? p.eventAt : 0)),
      addedAt: p.addedAt != null ? p.addedAt : (p.createdAt != null ? p.createdAt : (p.validFrom != null ? p.validFrom : 0)),
      eventDate: p.eventDate || null,
      recordDate: p.recordDate || null,
      evidenceRef: evRef,
      raw: p,
    }
  })
}

function compactClaim(c) {
  return {
    id: c.id, subject: c.subject, predicate: c.predicate, kind: c.kind, value: c.value,
    validFrom: c.validFrom, validTo: c.validTo, learnedAt: c.learnedAt,
    status: c.status, support: c.support, precision: c.precision,
    anchor: c.anchor, relative: c.relative, sources: c.sourceRefs.map((r) => r.id),
  }
}

/** 生成 tools/inject 的审计载荷：state + verify（只审计；不返回答案判定）。 */
export function stateShadowAudit({ query = '', cards = [], evidence = null } = {}) {
  const ev = Array.isArray(evidence) ? evidence : evidenceFromCards(cards)
  const state = buildPersonState({ question: String(query || ''), evidence: ev })
  const audit = auditState(state)
  const stateAudit = {
    mode: 'shadow', injected: false, on_supported: STATE_ON_SUPPORTED,
    schema: state.schema, subject: state.subject, predicate: state.predicate,
    date_question: state.dateQuestion, historical_query: state.historicalQuery,
    claims: state.claims.map(compactClaim),
    conflicts: state.conflicts.map((c) => ({ key: c.key, summary: c.summary, explicit_claim_ids: c.explicit_claim_ids, approx_claim_ids: c.approx_claim_ids })),
    views: { current: state.views.current.map((c) => c.id), history: state.views.history.map((c) => c.id), conflict: state.views.conflict.map((c) => c.id) },
    source_ids: [...new Set(state.claims.flatMap((c) => c.sourceRefs.map((r) => r.id)))],
    audit: { verdict: audit.verdict, flags: audit.flags, checks: audit.checks },
  }
  const verifyAudit = {
    mode: 'shadow', answer_checked: false, verdict: null,
    reason: 'no-answer-in-tools/inject (state audit only; H86 answer replay stays offline)',
    checks: audit.checks, flags: audit.flags,
  }
  return { mode: 'shadow', injected: false, on_supported: STATE_ON_SUPPORTED, state: stateAudit, verify: verifyAudit }
}
