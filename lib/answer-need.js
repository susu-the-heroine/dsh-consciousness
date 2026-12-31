/**
 * H277（R-P1-04）· 答案缺口对齐（最小版）
 * =====================================
 * 问句先出槽位（why/who/when/count/attitude），候选只在相关层重排/选句；
 * C2_ANSWER_UTILITY=off（默认）零改动；shadow 只审计；on 才重排。
 * 不增卡数、不换 scored 池、拒答仍走原 scored。
 */
const RE = {
  why: /为什么|为啥|为何|原因|怎么会|咋会|凭什么/,
  who: /谁(?:去|做|说|来|负责|干)|哪个人|哪位/,
  when: /什么时候|啥时候|哪天|哪一天|几号|哪年|哪个月/,
  count: /多少|几个|几次|几条|几天|几周|几个月|几年|几轮|几段/,
  attitude: /怎么看|态度|意见|觉得|感受|想法/,
}

export function modeOf(env = process.env) {
  const m = String((env && env.C2_ANSWER_UTILITY) || 'off').toLowerCase()
  return m === 'on' || m === 'shadow' ? m : 'off'
}

export function needOf(query) {
  const q = String(query || '')
  if (!q.trim()) return null
  if (RE.why.test(q)) return { kind: 'why' }
  if (RE.who.test(q)) return { kind: 'who' }
  if (RE.when.test(q)) return { kind: 'when' }
  if (RE.count.test(q)) return { kind: 'count' }
  if (RE.attitude.test(q)) return { kind: 'attitude' }
  return null
}

const CAUSAL = /因为|所以|由于|原因是|导致|为了|结果|归因|才让|才使/

/** 多句卡里挑出原因句（why 题）；没有就返回 ''。 */
export function reasonSentenceOf(text) {
  const s = String(text || '')
  if (!s.trim()) return ''
  const parts = s.split(/[。！？!?；;\n]+/).map((x) => x.trim()).filter((x) => x.length >= 2)
  return parts.find((x) => CAUSAL.test(x)) || ''
}

/** 问 why 时：把有原因句的候选从 top5 顶进前 3；不改 scord 池、不增卡数。 */
export function rerankForNeed(cands, need, { top = 3 } = {}) {
  const list = Array.isArray(cands) ? cands.slice() : []
  if (!need || need.kind !== 'why' || list.length <= 1) return { cands: list, fills: 0, missing: false, movedId: 0 }
  const hasReason = (x) => {
    const p = (x && (x.p || x)) || {}
    return !!(reasonSentenceOf(String(p.title || '') + '。' + String(p.text || '')) || CAUSAL.test(String(p.title || '') + ' ' + String(p.text || '')))
  }
  if (list.slice(0, top).some(hasReason)) return { cands: list, fills: 0, missing: false, movedId: 0 }
  const idx = list.findIndex((x, i) => i >= top && i < Math.max(top, 5) && hasReason(x))
  if (idx < 0) return { cands: list, fills: 0, missing: true, movedId: 0 }
  const pick = list[max(0, idx)]
  const next = list.slice()
  next.splice(idx, 1)
  next.splice(Math.min(top - 1, next.length), 0, pick)
  return { cands: next, fills: 1, missing: false, movedId: Number((pick && pick.p && pick.p.id) || 0) }
}
function max(a, b) { return a > b ? a : b }
