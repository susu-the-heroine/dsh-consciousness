/**
 * 从会话事件里兜底找「这一轮还没被回应的真人消息」。
 *
 * 用途：插件热重载/重启后，inbox 监听挂得比消息晚（实测 300–700ms），
 * 第一条真人消息会漏收，lastHuman 为空 → 自动写整轮不跑。
 * 挂载成功后翻一眼会话快照：最后一条 user/message 比最后一条 assistant/message
 * 新，说明这一轮正等着回复——把它补回 lastHuman。
 */
import { existsSync, readFileSync } from 'node:fs'
import { rawFileFor } from './evidence.js'
import { mask } from './privacy.js'
import { isAutomatedMessage } from './autoextract.js'

const HUMAN_KINDS = /^(user|qq|human|web|cli|console|manual|direct)$/i

export function textOfUserEvent(e) {
  const d = (e && e.data) || {}
  const msg = d.message || d
  const c = (msg && msg.content) || d.content || []
  if (typeof c === 'string') return c
  if (Array.isArray(c)) return c.map((x) => (x && x.type === 'text' ? String(x.text || '') : '')).join('')
  return String(d.text || '')
}

/** 返回所有未回应的真人消息（按时间顺序），每条 {text,msgId,sourceKind,at,idx}。 */
export function pendingUsersFromEvents(events = []) {
  let lastAssistantIdx = -1
  for (let i = 0; i < events.length; i++) {
    const e = events[i]
    if (!e) continue
    if (e.type === 'assistant/message') { lastAssistantIdx = i; continue }
  }
  const out = []
  for (let i = lastAssistantIdx + 1; i < events.length; i++) {
    const e = events[i]
    if (!e || e.type !== 'user/message') continue
    const d = e.data || {}
    const srcKind = String((d.source && d.source.kind) || '')
    if (srcKind.startsWith('consciousness')) continue
    if (srcKind && !HUMAN_KINDS.test(srcKind)) continue
    const text = textOfUserEvent(e).trim()
    if (!text || isAutomatedMessage(text)) continue
    out.push({ text, msgId: String(d.id || e.id || ''), sourceKind: srcKind || 'user', at: Number(e.time) || 0, idx: i })
  }
  return out
}

/** 返回最后一条未回应的真人消息 {text,msgId,sourceKind,at}；没有就返回 null。 */
export function pendingUserFromEvents(events = []) {
  const all = pendingUsersFromEvents(events)
  return all.length ? all[all.length - 1] : null
}

/** 今天 raw 里有没有同一条用户原话；有就复用指针，别重复追加。 */
export function findRawUserLine(sea, text, ts = Date.now()) {
  try {
    const f = rawFileFor(sea, ts)
    if (!existsSync(f.path)) return null
    const want = mask(String(text || '').trim())
    const lines = readFileSync(f.path, 'utf8').split('\n').filter(Boolean)
    for (let i = lines.length - 1; i >= 0; i--) {
      try {
        const j = JSON.parse(lines[i])
        if (j && j.who === 'user' && j.text === want) {
          return { file: f.name, line: i + 1, quote: String(j.text || '').slice(0, 200), at: Number(j.at) || ts, attribution: String(j.attribution || 'user') }
        }
      } catch {}
    }
  } catch {}
  return null
}
