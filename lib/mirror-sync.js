/**
 * 镜像同步（SQLite）的去抖与退出冲洗。
 *
 * 2026-12-04 审计：这段逻辑在 `store.js` 和 `store-js.js` 里**各抄了一份**——
 * 同一个 `_mirrorTimers` / `_pendingMirror` / `_hookFlush` / `flush`，连注释都几乎一样。
 * 两份各自去抖还有个坏处：同一片海 A 层排了一次、B 层又排一次，谁最后跑谁说话。
 * 收到这里一份，两层共用同一张待写表。
 *
 * 失败只吞并记审计——JSON 才是权威，绝不因为镜像失败拖垮写入。
 */
import { replaceAll as mirrorReplaceAll } from './sqlite-mirror.js'
import { audit } from './log.js'

const _mirrorTimers = new Map()
const _pendingMirror = new Map()
let _flushHooked = false

function _flushMirrors() {
  for (const [sea, v] of _pendingMirror) {
    try {
      const mr = mirrorReplaceAll(sea, v.points, v.edges)
      if (mr && mr.ok === false) {
        try { audit('mirror-deferred-failed', { sea, err: String(mr.err || '没写进去').slice(0, 120) }) } catch {}
      }
    } catch (e) {
      try { audit('mirror-deferred-failed', { sea, err: String((e && e.message) || e).slice(0, 120) }) } catch {}
    }
  }
  _pendingMirror.clear()
}

function _hookFlush() {
  if (_flushHooked) return
  _flushHooked = true
  try { process.on('exit', _flushMirrors) } catch {}
  try { process.on('beforeExit', _flushMirrors) } catch {}
}

/** 撤掉还没跑的那次镜像（删海/改结构前调，别让定时器在 rm 到一半时去开库） */
export function cancelMirrorSoon(sea) {
  try {
    const t = _mirrorTimers.get(String(sea))
    if (t) clearTimeout(t)
    _mirrorTimers.delete(String(sea))
    _pendingMirror.delete(String(sea))
  } catch {}
}

/** 写库之后调一次：两秒内的多次写合成一次全量镜像。超过五千条不自动镜像。 */
export function mirrorSoon(sea, data) {
  try {
    const old = _mirrorTimers.get(sea)
    if (old) clearTimeout(old)
    const points = (data && data.points) || []
    _hookFlush()
    _pendingMirror.set(sea, { points, edges: (data && data.edges) || [] })
    const t = setTimeout(() => {
      _mirrorTimers.delete(sea)
      _pendingMirror.delete(sea)
      if (points.length > 5000) return
      try {
        const mr = mirrorReplaceAll(sea, points, (data && data.edges) || [])
        if (mr && mr.ok === false) {
          try { audit('mirror-deferred-failed', { sea, err: String(mr.err || '没写进去').slice(0, 120) }) } catch {}
        }
      } catch (e) {
        try { audit('mirror-deferred-failed', { sea, err: String((e && e.message) || e).slice(0, 120) }) } catch {}
      }
    }, 2000)
    if (t && typeof t.unref === 'function') t.unref()
    _mirrorTimers.set(sea, t)
  } catch {}
}
