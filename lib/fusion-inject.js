/**
 * 识海更新 · 三层注入拼装（身份 / 规范 / 记忆）
 * 顺序固定：识胎·身份 → 识胎·规范 → 识海·记忆；总字数硬门禁 ≤2300（默认）。
 * 只拼文本，不调模型、不读写 live；缺段写 missing，不编。
 */
export const MAX_INJECT_CHARS = 2300
export const DEFAULT_BUDGET = Object.freeze({ total: MAX_INJECT_CHARS, identity: 420, norms: 700 })
export const HEADERS = Object.freeze({
  identity: '【识胎·身份】',
  norms: '【识胎·规范】',
  memory: '【识海·记忆】',
})
export const LEGACY_HEADERS = Object.freeze({
  identity: '【人格·状态】',
  norms: '【规范·指令】',
  memory: '【识海·记忆上下文】',
})

const trim = (s) => String(s == null ? '' : s).trim()
const clip = (s, n) => {
  const t = trim(s)
  if (n <= 0) return ''
  if (t.length <= n) return t
  return t.slice(0, Math.max(0, n - 12)).trimEnd() + '…（截断）'
}

export function renderIdentityBlock(identity = {}) {
  if (!identity || typeof identity !== 'object') return ''
  const lines = []
  if (identity.name) lines.push(`我是${trim(identity.name)}。`)
  if (identity.relationship) lines.push(`关系：${trim(identity.relationship)}。`)
  if (identity.tone?.style) lines.push(`说话：${trim(identity.tone.style)}。`)
  if (Array.isArray(identity.boundaries) && identity.boundaries.length) lines.push(`边界：${identity.boundaries.map(trim).filter(Boolean).join('；')}。`)
  if (Array.isArray(identity.goals) && identity.goals.length) lines.push(`眼下：${identity.goals.slice(0, 3).map(trim).filter(Boolean).join('；')}。`)
  return lines.join('\n')
}

export function composeInject({
  identity = null, norms = '', memory = '', conservation = null, legacy = false,
  maxChars = MAX_INJECT_CHARS, budgets = DEFAULT_BUDGET,
} = {}) {
  const H = legacy ? LEGACY_HEADERS : HEADERS
  const missing = []
  const idBody = clip(renderIdentityBlock(identity), budgets.identity)
  const normsBody = clip(norms, budgets.norms)
  let memBody = trim(memory)
  if (!idBody) missing.push('identity')
  if (!normsBody) missing.push('norms')
  if (!memBody) missing.push('memory')

  const parts = []
  if (idBody) parts.push({ layer: 'identity', text: H.identity + '\n' + idBody })
  if (normsBody) parts.push({ layer: 'norms', text: H.norms + '\n' + normsBody })
  if (memBody) parts.push({ layer: 'memory', text: H.memory + '\n' + memBody })
  let outParts = [...parts]
  let text = outParts.map((p) => p.text).join('\n\n')
  let truncated = false
  if (text.length > maxChars) {
    truncated = true
    // 先裁记忆段（保留身份/规范完整）；记忆段留预算 + 明确截断标记
    const fixedParts = outParts.filter((p) => p.layer !== 'memory')
    const fixedText = fixedParts.map((p) => p.text).join('\n\n')
    const marker = '\n…（记忆段已按预算截断）'
    const room = maxChars - fixedText.length - (fixedText ? 2 : 0) - H.memory.length - 1 - marker.length
    if (memBody && room > 24) {
      const memText = H.memory + '\n' + clip(memBody, room) + marker
      outParts = [...fixedParts, { layer: 'memory', text: memText }]
      text = outParts.map((p) => p.text).join('\n\n').trim()
    } else {
      // 极端预算：只保身份+规范（按预算裁规范尾部），记忆不注入并写明
      const idP = fixedParts.find((p) => p.layer === 'identity')
      const nmP = fixedParts.find((p) => p.layer === 'norms')
      const keep = []
      if (idP) keep.push({ ...idP, text: clip(idP.text, Math.min(maxChars, budgets.identity + H.identity.length + 1)) })
      const marker2 = '\n…（记忆段因预算未注入）'
      const idLen = keep.reduce((s, p) => s + p.text.length + 2, 0)
      if (nmP) {
        const room2 = maxChars - idLen - H.norms.length - 1 - marker2.length
        if (room2 > 16) keep.push({ layer: 'norms', text: H.norms + '\n' + clip(norms, room2) + marker2 })
      }
      outParts = keep
      text = outParts.map((p) => p.text).join('\n\n').trim()
    }
    if (text.length > maxChars) text = text.slice(0, Math.max(0, maxChars - 12)).trimEnd() + '…（截断）'
  }
  const layers = outParts.map((p) => p.layer)
  return {
    text, chars: text.length, layers, truncated,
    missing: [...new Set(missing)],
    budgets: { ...budgets, used: text.length },
  }
}

/** 兼容旧调用：只返回字符串（按默认层拼装）。 */
export function composeInjectText(args) { return composeInject(args).text }
