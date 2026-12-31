/**
 * H160（C14a）· 对话状态：cross-turn 的 lastQuery / focus / focusStack / resolvedEvents / pendingPresuppositions。
 * 只存「上一轮问了什么、在聊哪几张卡（id+标题）」——不存回复正文、不存 raw；按窗口 sid 隔离、带 TTL、原子写。
 * 开关 C2_DIALOG=off|shadow|on（默认 off；off 不读不写零改动）。shadow=只记录+审计；on=下一步才注入承接（C14b）。
 * 存处：~/.dsh/consciousness/dialog/<sid>.json（与 live 数据根同构；测试用 temp HOME）。
 */
import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'

const MAX_FOCUS = 5
const MAX_STACK = 4
const TTL_MS = Math.max(60_000, Number(process.env.C2_DIALOG_TTL_MIN || 360) * 60_000) // 默认 6h
const safeSid = (s) => { const t = String(s == null ? '' : s).trim(); if (!t || t.length > 128 || /[\\/:*?"<>|\x00-\x1f]/.test(t)) return 'default'; return t }
const dirOf = (home) => join(String(home || ''), '.dsh', 'consciousness', 'dialog')
export const dialogPath = ({ home, sid }) => join(dirOf(home), safeSid(sid) + '.json')

/** 9 类 cues（C14 残片集口径）：后续 / 回指上次 / 代词指物 / 序数 / 问由 / 多少 / 确认 / 换题 / 继续。 */
export const CUES = [
  // 2026-12-31（t0-03 收口）：补「那/后来怎么/那天」这类没带名词的续问——原来只认「后来呢/然后呢」，
  // 真实追问「那后来怎么弄好的」「那他说怎么办」「那天他让这边先干什么」一个都接不上（10 题指代探针）。
  // 仍然只在这些短续问上开；换题/无状态照旧不接（resolveFollowUp 兜底）。
  { kind: 'followup', re: /后来呢|然后呢|接着呢|后来怎样|后来怎么样|后来怎么|后续呢|结果呢|最后呢|再后来|接下来|然后怎么|接着怎么|那后来|后来改口|后来改/ },
  { kind: 'backref', re: /上次|上回|那次|就那次|那件事|那个事|那回|前面说的|之前说的|刚说的|那天|那会儿|那时候|那个时候|那他说|那她|那它|那这/ },
  { kind: 'pronoun', re: /^(?:它|那个东西|这件事|这事|那件事|这个事)|叫做什么|叫什么来着|是什么东西/ },
  { kind: 'ordinal', re: /第[一二三四五]个|第二个|第一个|最后一个|上一个|下一个/ },
  { kind: 'why', re: /为什么|怎么会|怎么说|什么意思|啥意思|凭什么/ },
  { kind: 'howmuch', re: /多久|几天|多少钱|几次|多少|多长时间|隔了多久/ },
  { kind: 'confirm', re: /是不是|对吗|真的吗|还记得|记得吗|你确定|没错吧/ },
  { kind: 'switch', re: /换个话题|不说这个|算了|先不说|别聊这个/ },
  { kind: 'continue', re: /^继续|继续吧|然后是|还有呢|往下说|接着说|然后\s*$/ },
]

export function cueOf(query) {
  const q = String(query == null ? '' : query).replace(/\s+/g, ' ').trim()
  if (!q || q.length > 80) return null
  for (const c of CUES) if (c.re.test(q)) return { kind: c.kind }
  return null
}

export function freshState(sid = '') { return { v: 1, sid: String(sid || ''), lastAt: 0, lastQuery: '', focus: [], focusStack: [], resolvedEvents: [], pendingPresuppositions: [] } }

export function readDialog({ home, sid, now = Date.now() } = {}) {
  try {
    const p = dialogPath({ home, sid })
    if (!existsSync(p)) return freshState(sid)
    const st = JSON.parse(readFileSync(p, 'utf8'))
    if (!st || st.v !== 1) return freshState(sid)
    if (now - Number(st.lastAt || 0) > TTL_MS) return freshState(sid) // 过期当没有（不删旧文件，写时覆盖）
    return { ...freshState(sid), ...st, sid: st.sid || String(sid || '') }
  } catch { return freshState(sid) }
}

export function writeDialog({ home, sid, state } = {}) {
  try {
    const d = dirOf(home); if (!existsSync(d)) mkdirSync(d, { recursive: true })
    const p = dialogPath({ home, sid }); const tmp = p + '.tmp'
    writeFileSync(tmp, JSON.stringify(state, null, 1), 'utf8'); renameSync(tmp, p); return true
  } catch { return false }
}

/** 一轮结束记录：lastQuery/focus/focusStack；cue 命中时把上一轮 focus 记进 resolvedEvents（事件回指）；最多 20 条。 */
export function recordTurn({ home, sid, query, focus = [], ap = '', now = Date.now() } = {}) {
  const q = String(query == null ? '' : query).replace(/\s+/g, ' ').trim().slice(0, 200)
  if (!q) return null
  const prev = readDialog({ home, sid, now })
  const cue = cueOf(q)
  const f = (Array.isArray(focus) ? focus : []).map((x) => ({ id: Number(x && (x.id ?? x)), title: String((x && x.title) || '').slice(0, 40) })).filter((x) => Number.isFinite(x.id) && x.id > 0).slice(0, MAX_FOCUS)
  const st = {
    v: 1, sid: String(sid || ''), lastAt: now, lastQuery: q,
    focus: f,
    focusStack: [{ q, at: now, ids: f.map((x) => x.id) }, ...(prev.focusStack || [])].slice(0, MAX_STACK),
    resolvedEvents: cue && prev.focus && prev.focus.length ? [...(prev.resolvedEvents || []), { at: now, cue: cue.kind, fromQuery: prev.lastQuery.slice(0, 100), fromIds: prev.focus.map((x) => x.id), ids: prev.focus.map((x) => x.id) }].slice(-20) : (prev.resolvedEvents || []),
    pendingPresuppositions: (prev.pendingPresuppositions || []).slice(-10),
    ap: String(ap || ''),
  }
  writeDialog({ home, sid, state: st })
  return st
}

/** 这句是不是承接上一轮？命中 cue + 有未过期状态 → 给承接材料；没有就明说没有（不硬猜）。 */
export function resolveFollowUp({ query, state, now = Date.now() } = {}) {
  const q = String(query == null ? '' : query).replace(/\s+/g, ' ').trim()
  const cue = cueOf(q)
  if (!cue) return { matched: false, reason: 'no-cue', kind: null, carry: null }
  if (cue.kind === 'switch') return { matched: false, reason: 'switch', kind: cue.kind, carry: null }
  const st = state || freshState()
  if (!st.lastQuery || !Number(st.lastAt) || now - Number(st.lastAt) > TTL_MS) return { matched: false, reason: 'no-state', kind: cue.kind, carry: null }
  const focus = (st.focus || []).slice(0, MAX_FOCUS)
  const titles = focus.map((x) => String(x.title || '').trim()).filter(Boolean)
  const carry = { query: st.lastQuery, at: st.lastAt, focus, titles, lastIds: focus.map((x) => x.id) }
  return {
    matched: true, reason: 'ok', kind: cue.kind, carry,
    augmentedQuery: (q + ' ' + titles.slice(0, 3).join(' ')).trim(),
    hint: '【承接上一轮】上一轮问的是：「' + String(st.lastQuery).slice(0, 80) + '」；在聊：' + (titles.length ? focus.map((x) => '#' + x.id + ' ' + String(x.title || '').slice(0, 20)).join('、') : '（无卡）') + '。这轮按它理解，别当新题。',
  }
}

export function dialogHash(st) { return createHash('sha256').update(JSON.stringify(st || {})).digest('hex').slice(0, 12) }

/** C14b：把承接材料变成注入块（on 模式才用；未命中返回空数组——不硬接）。 */
export function followUpLines(fu) {
  if (!fu || !fu.matched || !fu.hint) return []
  return [
    '【承接上一轮】',
    '· ' + String(fu.hint).replace(/^【承接上一轮】/, '').trim(),
    '（这轮是顺着上一轮问的，别当新题；在聊的卡在「跟这句有关的」里找；说不清就直说接不上。）',
  ]
}

/** C14c：on 模式下把承接材料拼进检索 query（cue+在聊卡标题）；off/shadow 或未命中 → 原 query。 */
export function searchQueryOf({ query, state, mode = 'off' } = {}) {
  const q = String(query == null ? '' : query)
  if (String(mode || 'off').toLowerCase() !== 'on') return q
  const fu = resolveFollowUp({ query: q, state })
  return fu.matched && fu.augmentedQuery ? fu.augmentedQuery : q
}
