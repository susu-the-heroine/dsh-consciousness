/**
 * H75 · 深答模式 v0 · 证据前置/时间升序上下文（纯函数、只读、零 LLM）
 * evidenceBlocks（第二跳新增证据）在前；原 top10 在后；C2_DEEP_ORDER=evidence|chrono。
 * 预算：C2_DEEP_BUDGET_TOK（默认 16000）；超预算/无证据 → 回退（text=''，不改原上下文）。
 */
import { deepBudget, deepOrder, estimateTokens, cardDate, cardQuote, normCard, cardId } from './deep-evidence.js'

export const DEEP_CONTEXT_HEADER_EVIDENCE = '【深答·证据前置】'
export const DEEP_CONTEXT_HEADER_CHRONO = '【深答·时间升序】'

function topLine(p) {
  const id = cardId(p)
  return '- [T#' + id + '] ' + String(p.title || '').slice(0, 60) + '（' + (cardDate(p) || '日期未记') + '）：' + cardQuote(p, 120)
}
function evLine(b, quoteMax = 140) {
  const id = Number(b && b.id) || 0
  return '- [E#' + id + '] ' + String((b && b.title) || '').slice(0, 60) + '（' + ((b && b.date) || '日期未记') + '）：' + String((b && b.quote) || '').slice(0, quoteMax)
}

/**
 * @param {{evidenceBlocks?:any[], top10?:any[], order?:string, budgetTokens?:number}} input
 * @returns {{text:string, order:string, blocks:number, top:number, tokenEstimate:number, fallback:string|null}}
 */
export function buildDeepContext(input = {}) {
  const blocks = (Array.isArray(input.evidenceBlocks) ? input.evidenceBlocks : []).filter(Boolean).slice(0, 6)
  const top = (Array.isArray(input.top10) ? input.top10 : []).map(normCard).filter(Boolean).slice(0, 10)
  const order = input.order === 'chrono' || input.order === 'evidence' ? input.order : deepOrder()
  const budgetTokens = Number.isFinite(Number(input.budgetTokens)) && Number(input.budgetTokens) > 0 ? Math.floor(Number(input.budgetTokens)) : deepBudget()
  // H92（H75 v1）可选：quoteMax（默认 140 同 v0）；instruct=true 时在块内加用法提示（默认 false 同 v0）。
  const quoteMax = Number.isFinite(Number(input.quoteMax)) && Number(input.quoteMax) > 0 ? Math.min(400, Math.floor(Number(input.quoteMax))) : 140
  const instruct = input.instruct === true
  const base = { order, blocks: blocks.length, top: top.length, tokenEstimate: 0, fallback: null }
  if (!blocks.length) return { ...base, text: '', fallback: 'no-evidence' }
  const header = order === 'chrono' ? DEEP_CONTEXT_HEADER_CHRONO : DEEP_CONTEXT_HEADER_EVIDENCE
  let lines
  if (order === 'chrono') {
    const items = [
      ...blocks.map((b) => ({ t: String(b.date || ''), line: evLine(b, quoteMax) })),
      ...top.map((p) => ({ t: cardDate(p), line: topLine(p) })),
    ]
    items.sort((a, b) => {
      if (a.t && b.t && a.t !== b.t) return a.t < b.t ? -1 : 1
      if (a.t && !b.t) return -1
      if (!a.t && b.t) return 1
      return 0
    })
    lines = items.map((x) => x.line)
  } else {
    lines = [...blocks.map((b) => evLine(b, quoteMax)), ...top.map(topLine)]
  }
  const guide = instruct
    ? (typeof input.guide === 'string' && input.guide.trim() ? input.guide.trim() + '\n' : '【用法】[E#] 是第二跳补充证据：先信 top10 已有结论，只补 top10 缺的项；无证据不改；列举题尽量列全；日期题用事件日期。\n')
    : ''
  const tail = instruct
    ? '（深答 v1：E# 仅补缺，先信 top10；不改原排序。）'
    : '（以上为深答旁路：新增证据在前，原 top10 照旧；不改原排序/默认 prompt。）'
  const text = header + '\n' + guide + lines.join('\n') + '\n' + tail
  const tokenEstimate = estimateTokens(text)
  if (tokenEstimate > budgetTokens) return { ...base, text: '', tokenEstimate, fallback: 'context-over-budget' }
  return { ...base, text, tokenEstimate, fallback: null }
}
