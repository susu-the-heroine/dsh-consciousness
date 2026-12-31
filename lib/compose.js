/**
 * H296（R-P1-05 第一刀）· 组合题识别 + 证据包（计数/比较/排序/条件/核验）
 * =====================================================================
 * 只做：识别组合意图 → 收同题卡里的数字/列项 → 注入一段「证据包」；
 * 计数报数字、比较列候选并排除「除了X」、缺件明说。不改检索排序、不写盘、不增卡。
 * 完整 multi-card lock / 反事实 hold 仍在后续（R-P1-05 部分）。
 */
import { queryTokens, relevantCards } from './answer-checklist.js'
import { composeMode, composeEvidence } from './compose-exec.js'

const STOP_RE = /什么|哪些|哪几|几个|几轮|几段|几次|几件|几条|几项|多少|第几|第二高|第三高|最高|最低|除了|之外|以外|以外|他|她|我|你|的|了|吗|呢|是|有|在|都|会|能|和|与|跟|这|那|个|些|做了|做|要录|要|录|一共|总共|共|请问|一下|说说|告诉|哪个|哪一|哪/gi
const NUM_RE = /(\d+(?:\.\d+)?|[零一二两三四五六七八九十百千万]+)\s*(轮|段|个|次|件|条|项|集|期|天|周|月|年|人|位|种|样|分|元|块|遍|回|张|部|本|支|首|场)/g
const NUM_ANY_RE = /(\d+(?:\.\d+)?)\s*(轮|段|个|次|件|条|项|集|期|天|周|月|年|人|位|种|样|分|元|块|遍|回|张|部|本|支|首|场)?/g

export function composeIntent(query) {
  const q = String(query || '')
  if (!q.trim()) return null
  if (/除了.{1,20}?(?:第[二三四五2-5]|最[高低大小]|之外|以外)/.test(q) || /第[二三四五2-5](?:高|低|大|小|多|少)|排第几|排序|谁先谁后|哪个更/.test(q)) {
    return { kind: 'compare' }
  }
  if (/(?:先|再).{0,12}(?:后|然后)|顺序|先后/.test(q)) return { kind: 'order' }
  if (/(?:如果|要是|假如|万一).{0,20}(?:会|就|怎么办|怎么)/.test(q)) return { kind: 'conditional' }
  if (/(?:是不是|有没有|是否|算不算).{0,20}/.test(q) && !/(?:几轮|几段|几个|几次|多少)/.test(q)) return { kind: 'check' }
  const m = q.match(/(?:多少|几)\s*(轮|段|个|次|件|条|项|集|期|天|周|月|年|人|位|种|样)/)
  if (m) return { kind: 'count', unit: m[1] }
  return null
}

function exceptTerm(q) {
  const m = String(q || '').match(/除了(.{1,20}?)(?:第[二三四五2-5][高低大小多少]?|最[高低大小]|之外|以外|，|,|$)/)
  return m ? m[1].trim() : ''
}

function composePlanLegacy({ query, cards } = {}) {
  const q = String(query || '')
  const intent = composeIntent(q)
  if (!intent) return null
  const ex = intent.kind === 'compare' ? exceptTerm(q) : ''
  const core = q.replace(/除了.+?(?:第[二三四五2-5][高低大小多少]?|最[高低大小]|之外|以外)/, ' ').replace(/(?:多少|几)\s*(?:轮|段|个|次|件|条|项|集|期|天|周|月|年|人|位|种|样)/g, ' ')
  const pool = (Array.isArray(cards) ? cards : []).filter((p) => p && !p.dead && !p.archived && !p.supersededBy && !p.quarantined)
  // H297：同题缩卡用和必答清单同一把尺（标题命中内容词或全文≥2 个二元组）——别把“圆桌第二轮”“四段素材”当答案
  const relevant = relevantCards(core.trim() ? core : q, pool)
  const toks = queryTokens(core.trim() ? core : q)
  const facts = []
  let excluded = 0
  for (const p of relevant) {
    const text = String(p.title || '') + '：' + String(p.text || '')
    if (ex && text.includes(ex)) { excluded++; continue }
    const _stale = /作废|不录了|取消|旧计划|早作废|不做了/.test(text)
    const _re = intent.kind === 'count' ? NUM_RE : NUM_ANY_RE
    _re.lastIndex = 0
    let m
    while ((m = _re.exec(text))) {
      if (intent.kind === 'count' && intent.unit && m[2] !== intent.unit) continue
      facts.push({ id: Number(p.id) || 0, title: String(p.title || '').slice(0, 26), value: m[1] + (m[2] ? ' ' + m[2] : ''), unit: m[2] || '', stale: _stale, at: m.index })
      if (facts.length >= 10) break
    }
    if (facts.length >= 10) break
  }
  const need = intent.kind === 'compare' || intent.kind === 'order' ? 2 : 1
  const missing = facts.length < need || (!!ex && excluded === 0)
  const blocked = !!ex && excluded === 0
  const fv = (f) => '#' + f.id + ' ' + f.value + (f.stale ? '（旧计划/作废）' : '')
  const lines = []
  const head = intent.kind === 'count' ? '【组合题·计数】' : intent.kind === 'compare' ? '【组合题·比较】' : intent.kind === 'order' ? '【组合题·顺序】' : intent.kind === 'conditional' ? '【组合题·条件】' : '【组合题·核验】'
  lines.push(head)
  if (intent.kind === 'count') {
    lines.push('· 问数量（' + (intent.unit || '数') + '）：' + (facts.length ? '卡里写的数：' + facts.slice(0, 6).map(fv).join('、') : '没找到写明的数'))
    lines.push('· 逐张对：别拿一张卡的数当总数；数字不全就明说缺哪张；' + (excluded ? '已排除「' + ex + '」' + excluded + ' 张。' : ''))
  } else if (intent.kind === 'compare' || intent.kind === 'order') {
    lines.push('· 候选数值：' + (facts.length ? facts.slice(0, 8).map((f) => '#' + f.id + ' ' + f.title + '=' + f.value + (f.stale ? '（旧计划/作废）' : '')).join('；') : '没找到可比较的数'))
    if (ex) lines.push('· 已排除「' + ex + '」（' + excluded + ' 张）；剩下的再排。')
    if (blocked) lines.push('· 没找到「' + ex + '」这张卡 → 先别排，先确认「' + ex + '」是哪条。')
    lines.push('· 按卡里的数排，别把最大当第二；' + (missing ? '可比较的卡不足 2 张 → 排序不明就直说，别硬排。' : '排序依据写清；并列就说并列。'))
  } else {
    lines.push('· 命中卡：' + (facts.length ? facts.slice(0, 6).map((f) => '#' + f.id + ' ' + f.title).join('；') : '没找到带数的卡'))
    lines.push('· 前提没记到就说没记到；' + (missing ? '证据不足 → 别顺着假设往下编。' : '按卡里的前提答，别加没记到的条件。'))
  }
  return { intent, terms: toks, cards: relevant.map((p) => Number(p.id) || 0), facts, excluded, missing, blocked, line: lines.join('\n') }
}

/**
 * R-P1-05：DSH_COMPOSE=1 时走新执行器（槽位化选件/缺件/锁卡/组合块）；否则保持 H296/H297 旧行为。
 * 注入侧只 import 本函数、不用改 inject.js；默认 shadow 与 DSH_COMPOSE=0 走旧路径，零行为变化。
 */
export function composePlan({ query, cards } = {}) {
  if (composeMode() !== 'on') return composePlanLegacy({ query, cards })
  const ev = composeEvidence({ query, cards })
  if (!ev) return null
  const intent = composeIntent(query) || { kind: ev.kind, op: ev.op, unit: ev.unit }
  const facts = (ev.facts || []).map((f) => ({ id: f.id, title: f.title, value: f.value, unit: f.unit || '', stale: !!f.stale, at: 0 }))
  // 多跳/核验/条件类没有数值 facts：注入侧旧条件看 facts.length，给选中卡占位，才能出组合栏
  const factsOut = facts.length ? facts : (ev.selected || []).map((x) => ({ id: x.id, title: String((x.p && x.p.title) || '').slice(0, 26), value: '', unit: '', stale: !!x.stale, at: 0 }))
  return {
    intent, terms: ev.terms, cards: (ev.selected || []).map((x) => x.id), selected: ev.selected,
    facts: factsOut, excluded: ev.excluded || 0, missing: !!ev.missing, blocked: !!ev.blocked,
    line: ev.block, block: ev.block, gaps: ev.gaps || [], conflicts: ev.conflicts || [],
    modeHint: ev.modeHint || '', reason: ev.reason || '', op: ev.op, tokens: ev.tokens || 0,
  }
}
