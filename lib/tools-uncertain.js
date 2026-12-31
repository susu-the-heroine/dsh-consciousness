/**
 * 确认 / 起疑 两个工具
 * ====================
 *
 * 为什么需要它们：记忆里的「不确定」不能只靠自动推断。
 * 只有人能拍板——「对，就是这样」和「这条我怀疑是错的」。
 *
 * 所以给她两个动作：确认一条、怀疑一条。改的是置信度，不改内容。
 * **一条铁律：这两个工具永远不删记忆。** 怀疑只是把它挪到后面，不是抹掉。
 */
import { readSea, writeSea } from './store.js'
import { dbBroken, BROKEN_DB_HINT } from './broken-db.js'
import { acquireWriteLock } from './lock.js'
import { audit } from './log.js'
import { confidenceOf, confirm, doubt } from './uncertainty.js'
import { clearNeedsReview, markNeedsReview } from './review.js'
import { resolveToolSea } from './tools.js'
import { markAssertion } from './assertions.js'
import { reinforcePoint, lapsePoint } from './reinforce.js'
import { recordSignal, appendSignalEvent } from './signals.js'
import { resolveRoot } from './fusion-root.js'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

/** 成功写盘后补一条信号事件（只在真根存在时写；不存正文）。 */
function noteSignal(sea, at, id, signal, reason = '', via = '') {
  try {
    const root = resolveRoot()
    if (!existsSync(join(root, 'seas', String(sea || 'main'), 'data.json'))) return
    appendSignalEvent({ root, sea, at, id, signal, count: 1, reason, via })
  } catch {}
}

function render(v) {
  return (v && v.log) || ''
}
// 宿主会对 content 调 .some()，所以这里必须给数组，不能给单个对象。
const text = (t) => [{ type: 'text', text: String(t || '') }]

function findPoint(data, id) {
  return (data.points || []).find((p) => Number(p.id) === Number(id))
}

export const confirmTool = {
  name: 'memory_confirm',
  description:
    '确认一条记忆是对的。置信度拉到 0.95，记下核对时间。'
    + '用在：他刚说过「对/没错/就是这样」，或者这条从原话里核过。'
    + '不删不改内容，只提高可信度；跟它冲突的记忆会标成待复核，不改它们的内容。',
  parameters: {
    type: 'object',
    properties: {
      id: { type: 'number', description: '哪一条（编号）' },
      aid: { type: 'string', description: '可选：只确认这一句（assertions 里的 aid；不填就确认整张卡）' },
      sea: { type: 'string', description: '哪个识海，不填就按当前窗口绑定的海（没绑过就是 main）' },
    },
    required: ['id'],
  },
  output: { schema: { type: 'object', properties: { ok: { type: 'boolean' }, log: { type: 'string' } } }, render: (_a, v) => text(render(v)) },
  async execute(args, exec) {
    const sea = resolveToolSea(args, exec)
    const id = Number(args && args.id)
    if (!Number.isFinite(id)) return { ok: false, log: '要确认哪一条？给我编号。' }
    // 2026-11-20：原来先读后拿锁——读到的快照可能已经被别人改过，改完再写回去就把对方的改动盖掉。
    // 读必须挪进锁里。
    // 2026-12-04 审计：这里拿的是 lock.js 那把，而下面的 `writeSea` 自己还会拿一次（同一个 data.json.lock，
    // 同 pid 视为自己人放行）。所以现在其实是「拿锁 → 读 → 写（内部再确认一次锁）」，不会死锁（沙箱实测确认
    // 0.70→0.95、怀疑 0.95→0.25 都正常），但属于两层记账：以后合并 store/store-js 时，这两处要跟着改成一份。
    const _lock = acquireWriteLock(sea, 3)
    if (!_lock) return { ok: false, log: '这个识海正在被别的窗口写，等几秒再试。' }
    try {
      const data = readSea(sea)
      if (!data) {
    if (dbBroken(sea)) return { ok: false, log: BROKEN_DB_HINT }
    return { ok: false, log: '还没有这个海——先说件事，它自己会建出来，再来标。' }
  }
      const p = findPoint(data, id)
      if (!p) return { ok: false, log: '没有 #' + id }
      // 2026-12-05：沉底 = 删过。批注和钉时间都拒，确认/怀疑却照改——回个 ok，其实在改一条坟。
      if (p.dead) return { ok: false, log: '这条已经沉底了，确认没意义。' }
      // H275（R-P1-03）：按句确认——只把这一句标 confirmed，不动整卡置信度/兄弟句
      const _aid = String((args && args.aid) || '').trim()
      if (_aid) {
        const r = markAssertion(p, _aid, 'confirmed')
        if (!r.ok) return { ok: false, log: '没有这句（aid 不对）：' + _aid + '。先看卡上 assertions 的 aid。' }
        const _nowS = Date.now()
        // T-P2-05：按句确认也记 confirmed（不动整卡强度/兄弟句）
        recordSignal(p, 'confirmed', { at: _nowS, reason: 'sentence', via: 'memory_confirm_sentence', persist: false })
        const ok = writeSea(sea, data)
        if (!ok) return { ok: false, log: '写盘失败，没确认成。' }
        noteSignal(sea, _nowS, id, 'confirmed', 'sentence', 'memory_confirm_sentence')
        try { audit('memory-confirm-sentence', { sea, id, aid: r.aid, state: r.state }) } catch {}
        return { ok: true, log: '#' + p.id + ' 只确认这一句：' + String(r.text).slice(0, 60) + '（兄弟句没动；整卡置信度没改）' }
      }
      const before = confidenceOf(p)
      const now = Date.now()
      clearNeedsReview(p, now)
      confirm(p, now)
      // T-P2-05：确认 = “记住”的证据（confirmed 才涨稳定度/recallCount；检索命中只算 hit）
      reinforcePoint(p, { signal: 'confirmed', sea, now, persist: false, via: 'memory_confirm' })
      // H211（T-P0-04）：确认=修复闭环关上——repair.status 转 verified，记 closedBy=user
      try {
        if (p.repair && typeof p.repair === 'object') {
          p.repair.status = 'verified'
          p.repair.closedBy = 'user'
          p.repair.closedAt = now
        }
      } catch {}
      // 确认一条，只把跟它打架的那几条标成待复核；不默认扩散到普通邻居。
      const prop = markNeedsReview(data, id, {
        includeEdges: false,
        includeEntities: false,
        includeConflicts: true,
        reason: 'confirm',
        why: '跟已确认的 #' + id + ' 冲突',
        now,
        max: 3,
      })
      const ok = writeSea(sea, data)
      if (!ok) return { ok: false, log: '写盘失败，没确认成。' }
      noteSignal(sea, now, id, 'confirmed', '', 'memory_confirm')
      try { audit('memory-confirm', { sea, id, before, after: p.confidence, review: prop.marked.map((x) => x.id), skippedProtected: prop.skippedProtected || [] }) } catch {}
      return {
        ok: true,
        log: '# ' + p.id + ' ' + p.title + '\n'
          + '  置信度 ' + Number(before).toFixed(2) + ' → ' + Number(p.confidence).toFixed(2) + '\n'
          + '  内容已经很可信了；如果日期还是估的，别当事实用。'
          + (prop.count ? '\n  连带标了 ' + prop.count + ' 条冲突待复核：#' + prop.marked.map((x) => x.id).join('、#') : '')
          + ((prop.skippedProtected || []).length ? '\n  跳过规则/钉住卡：#' + prop.skippedProtected.join('、#') : ''),
      }
    } finally {
      try { _lock.release() } catch {}
    }
  },
}

export const doubtTool = {
  name: 'memory_doubt',
  description:
    '怀疑一条记忆。置信度打到 0.25，检索时会往后排（但不会删）。'
    + '用在：这条明显和事实不符、或者记得含含糊糊。'
    + '只降可信度，不删内容——记忆可以错，但不能消失。'
    + '怀疑会沿冲突、关联边、共同实体把相关旧记忆标成待复核（最多 3 张；规则/钉住卡跳过），只挂牌，不改它们的结论。',
  parameters: {
    type: 'object',
    properties: {
      id: { type: 'number', description: '哪一条（编号）' },
      why: { type: 'string', description: '为什么怀疑（一句话，方便以后回看）' },
      aid: { type: 'string', description: '可选：只怀疑这一句（assertions 里的 aid；不填就怀疑整张卡）' },
      sea: { type: 'string', description: '哪个识海，不填就按当前窗口绑定的海（没绑过就是 main）' },
    },
    required: ['id'],
  },
  output: { schema: { type: 'object', properties: { ok: { type: 'boolean' }, log: { type: 'string' } } }, render: (_a, v) => text(render(v)) },
  async execute(args, exec) {
    const sea = resolveToolSea(args, exec)
    const id = Number(args && args.id)
    if (!Number.isFinite(id)) return { ok: false, log: '要怀疑哪一条？给我编号。' }
    // 同上：读进去再拿锁，会拿旧快照盖掉别人的改动。
    const _lock = acquireWriteLock(sea, 3)
    if (!_lock) return { ok: false, log: '这个识海正在被别的窗口写，等几秒再试。' }
    try {
      const data = readSea(sea)
      if (!data) {
    if (dbBroken(sea)) return { ok: false, log: BROKEN_DB_HINT }
    return { ok: false, log: '还没有这个海——先说件事，它自己会建出来，再来标。' }
  }
      const p = findPoint(data, id)
      if (!p) return { ok: false, log: '没有 #' + id }
      if (p.dead) return { ok: false, log: '这条已经沉底了，怀疑没意义。' }
      // H275（R-P1-03）：按句怀疑——只标这一句 doubted，不降整卡置信度、不连坐、兄弟句照常可注入
      const _aidD = String((args && args.aid) || '').trim()
      if (_aidD) {
        const r = markAssertion(p, _aidD, 'doubted')
        if (!r.ok) return { ok: false, log: '没有这句（aid 不对）：' + _aidD + '。先看卡上 assertions 的 aid。' }
        const _nowD = Date.now()
        // T-P2-05：按句怀疑记 lapse（不降整卡强度）
        recordSignal(p, 'lapse', { at: _nowD, reason: 'doubt-sentence', via: 'memory_doubt_sentence', persist: false })
        try { audit('memory-doubt-sentence', { sea, id, aid: r.aid, state: r.state }) } catch {}
        const ok = writeSea(sea, data)
        if (!ok) return { ok: false, log: '写盘失败，没标成。' }
        noteSignal(sea, _nowD, id, 'lapse', 'doubt-sentence', 'memory_doubt_sentence')
        return { ok: true, log: '#' + p.id + ' 只标了这一句存疑：' + String(r.text).slice(0, 60) + '（兄弟句照常可用；整卡置信度没降）' }
      }
      const before = confidenceOf(p)
      const why = String((args && args.why) || '').trim()
      const now = Date.now()
      clearNeedsReview(p, now)
      doubt(p, now)
      // T-P2-05：怀疑/否定走失败分支（lapse 计数 + lapseStability/难度；默认 shadow 只记录，C2_SIGNAL_LAPSE=on 才改 strength）
      lapsePoint(p, { sea, now, reason: 'doubt', why, via: 'memory_doubt', persist: false })
      // H211（T-P0-04）：怀疑修复=重新打开争议，不装成已修好
      try {
        if (p.repair && typeof p.repair === 'object') {
          p.repair.status = 'disputed'
          p.repair.closedBy = null
          p.repair.disputedAt = now
        }
      } catch {}
      if (why) p.doubtWhy = why.slice(0, 120)
      // 怀疑一条：沿冲突边、关联边、共同实体，把旧冲突/旧承诺/旧认识标成待复核；
      // 只挂牌，不改它们的正文或置信度。
      const prop = markNeedsReview(data, id, {
        includeEdges: true,
        includeEntities: true,
        includeConflicts: true,
        reason: 'doubt',
        why: why || ('这条 #' + id + ' 被怀疑，相关记忆要复核'),
        now,
        max: 3,
      })
      const ok = writeSea(sea, data)
      if (!ok) return { ok: false, log: '写盘失败，没标成。' }
      noteSignal(sea, now, id, 'lapse', 'doubt', 'memory_doubt')
      try { audit('memory-doubt', { sea, id, before, why: why.slice(0, 40), review: prop.marked.map((x) => x.id), skippedProtected: prop.skippedProtected || [] }) } catch {}
      return {
        ok: true,
        log: '# ' + p.id + ' ' + p.title + '\n'
          + '  置信度 ' + Number(before).toFixed(2) + ' → 0.25（往后排，但不删）'
          + (prop.count ? '\n  连带标了 ' + prop.count + ' 条待复核：#' + prop.marked.map((x) => x.id).join('、#') : '')
          + ((prop.skippedProtected || []).length ? '\n  跳过规则/钉住卡：#' + prop.skippedProtected.join('、#') : ''),
      }
    } finally {
      try { _lock.release() } catch {}
    }
  },
}
