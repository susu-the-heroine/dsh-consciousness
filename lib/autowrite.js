/**
 * 自动写的会话状态
 * =================
 * 1. 用户每说一轮，记下这一轮的那句话；
 * 2. memory_add / memory_promise 写成功，记一笔「这轮写过」；
 * 3. 回合结束还没写过，就把用户这句话留成待补提醒；
 * 4. 下一轮注入时只提醒一次：值得记就直接写，不用问本人。
 *
 * 只放内存，不落盘；重启丢了就丢了，不假装记住。
 */
const TURNS = new Map()
const PENDING_TTL = 6 * 3600 * 1000

function stateOf(sid) {
  const k = String(sid || '')
  if (!k) return null
  let st = TURNS.get(k)
  if (!st) {
    st = { text: '', at: 0, wroteAt: 0, pending: '', pendingAt: 0 }
    TURNS.set(k, st)
  }
  return st
}

export function noteUserTurn(sid, text) {
  const st = stateOf(sid)
  if (!st) return
  st.text = String(text || '').trim().slice(0, 2000)
  st.at = Date.now()
  st.wroteAt = 0
  st.pending = ''
  st.pendingAt = 0
}

export function noteMemoryWrite(sid) {
  const st = stateOf(sid)
  if (!st) return
  st.wroteAt = Date.now()
  st.pending = ''
  st.pendingAt = 0
}

export function wroteThisTurn(sid) {
  const st = stateOf(sid)
  return !!(st && st.wroteAt && st.wroteAt >= st.at)
}

export function markUnwrittenIfNeeded(sid) {
  const st = stateOf(sid)
  if (!st || !st.text) return false
  if (st.wroteAt && st.wroteAt >= st.at) { st.pending = ''; return false }
  if (String(st.text).length < 8) return false
  st.pending = st.text
  st.pendingAt = Date.now()
  return true
}

export function takeUnwritten(sid) {
  const st = stateOf(sid)
  if (!st || !st.pending) return ''
  const out = st.pending
  st.pending = ''
  if (Date.now() - st.pendingAt > PENDING_TTL) return ''
  return out
}

export function clearAutoWriteState(sid) {
  TURNS.delete(String(sid || ''))
}
