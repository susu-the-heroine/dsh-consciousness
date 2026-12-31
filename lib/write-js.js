/**
 * 写入一条进库 · JS 版
 * ===================
 *
 * 三层拼起来：store-js 给锁和原子写，writer-js 造条目，这里负责串起来。
 *
 * 默认行为跟原版一致（不开启任何修正开关）：
 *   读库 → 造条目 → 连边 → 冲突（双向标记）→ 统计 → 原子写。
 * 修正开关（去重、强度按 imp）默认关，交给调用方显式打开。
 */
import { upsertPoint as mirrorUpsert } from './sqlite-mirror.js'
import { lockSea, readSeaRaw, unlockSea, writeSea } from './store-js.js'
import { buildPoint, findDuplicate, mergeInto, linkEdges, supersedeByFactKey, sim } from './writer-js.js'
import { recordCardSignal } from './signals.js'

/**
 * H282（R-P1-09）：保守的 `next` 语义边——同实体、事件日相差 1–7 天、非承诺/禁区；
 * 只连最近 2 条，方向「早 → 晚」，origin=auto-next；不猜因果（causes 仍不自动长）。
 */
function nextEdgesOf(point, others, existing) {
  const out = []
  try {
    const dayOf = (ms) => { const d = new Date(Number(ms) || 0); const z = (x) => String(x).padStart(2, '0'); return d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate()) }
    const ents = new Set((Array.isArray(point.entities) ? point.entities : []).map(String))
    const pb = Number(point.born) || 0
    if (!ents.size || !pb || ['promise', 'taboo'].includes(String(point.kind || ''))) return out
    const pd = dayOf(pb)
    const have = new Set((existing || []).filter((e) => e && e.type === 'next').map((e) => [Number(e.a), Number(e.b)].sort((x, y) => x - y).join('|')))
    const cand = (others || []).filter((p) => p && !p.dead && !p.archived && !['promise', 'taboo'].includes(String(p.kind || ''))
      && Number(p.born) > 0 && (() => { const dd = Math.abs(Date.parse(pd) - Date.parse(dayOf(p.born))) / 86400000; return dd >= 1 && dd <= 7 })()
      && (Array.isArray(p.entities) ? p.entities : []).some((e) => ents.has(String(e))))
      .sort((a, b) => Math.abs(pb - Number(a.born)) - Math.abs(pb - Number(b.born))).slice(0, 2)
    for (const p of cand) {
      const older = dayOf(pb) < dayOf(p.born) ? point : p
      const newer = dayOf(pb) < dayOf(p.born) ? p : point
      const key = [Number(older.id), Number(newer.id)].sort((x, y) => x - y).join('|')
      if (have.has(key)) continue
      have.add(key)
      out.push({ a: Number(older.id), b: Number(newer.id), from: Number(older.id), to: Number(newer.id), type: 'next', w: 0.45, origin: 'auto-next', why: '同实体+事件日相邻', at: Date.now() })
    }
  } catch {}
  return out
}
import { upsertEdge } from './edges.js'

function restat(data) {
  const points = data.points || []
  const edges = data.edges || []
  const kinds = { fact: 0, taboo: 0, feeling: 0 }
  for (const p of points) if (kinds[p.kind] != null) kinds[p.kind]++
  data.stats = { points: points.length, edges: edges.length, kinds }
  return data
}

/**
 * 调用方已经持锁时用这个——插件主流程先拿了锁，再进来，不能重复拿（会把自己锁死）。
 * 传 lock 进来只是为了写完放锁；传 null 就什么都不放，交给调用方。
 */
export function writeOneLocked(sea, input, opts = {}, lock = null) {
  return doWrite(sea, input, opts, lock)
}

export function writeOne(sea, input, opts = {}) {
  const lock = lockSea(sea)
  if (!lock.ok) return { ok: false, err: '这会儿有人在写，我等等再来：' + (lock.err || '') }
  return doWrite(sea, input, opts, lock)
}

function doWrite(sea, input, opts = {}, lock = null) {
  try {
    const data = readSeaRaw(sea) || { version: 1, points: [], edges: [], stats: { points: 0, edges: 0, kinds: { fact: 0, taboo: 0, feeling: 0 } } }
    if (!Array.isArray(data.points)) data.points = []
    if (!Array.isArray(data.edges)) data.edges = []
    // 2026-12-31（T-P2-01）：锁内读到的条数交给 writeSea，普通写就不用再解析 40MB 做缩水闸
    // （原来 readSeaRaw 解析一遍 + writeSea 缩水闸再解析一遍）。写后仍会核对真缩水。
    const _prevN = data.points.length

    const point = buildPoint(input, data.points, { ...opts, nextId: Number(data.nextId) || 0, tombstones: Array.isArray(data.tombstones) ? data.tombstones : [] })

    // 重试闸：同样标题 + 同样正文，六十秒内再写一次，直接返回原来那条。
    // 为什么：2026-11-12 收尾抛错，工具报失败，调用方重试，一次变三条。
    // 语义去重不做（同标题不同时间是两件事），这里只堵"同一件事被连写两遍"。
    if (opts.retryGuard !== false) {
      const now = Date.now()
      const hit = data.points.find((x) => !x.dead
        && String(x.title || '').trim() === point.title
        && String(x.text || '').trim() === point.text
        && now - (Number(x.born) || 0) < 60 * 1000)
      if (hit) {
        if (lock) unlockSea(lock)
        return { ok: true, deduped: true, id: hit.id, edges: 0 }
      }
    }

    // 去重（默认关）：同标题同正文只留一条，把旧的算一次被想起
    if (opts.fixDedupe) {
      const dup = findDuplicate(point, data.points)
      if (dup) {
        const idx = data.points.findIndex((x) => x.id === dup.p.id)
        data.points[idx] = mergeInto(dup.p, point)
        restat(data)
        // 2026-11-21：写盘回执原来不看——拒写（坏库、缩水）也当成功。拒写那边已经放过锁了。
        const _w1 = writeSea(sea, data, lock, { prevCount: _prevN })
        if (_w1 && _w1.ok === false) return { ok: false, err: _w1.err || '写不进去' }
        return { ok: true, merged: true, id: dup.p.id }
      }
    }

    data.points.push(point)
    // H197：写入后把 nextId 推过新 id，和 D2 墓碑一起保证 id 永不复用
    data.nextId = Math.max(Number(data.nextId) || 0, Number(point.id) + 1)
    const link = linkEdges(point, data.points.slice(0, -1), data.edges, sim)
    data.edges.push(...link.edges)
    // H282（R-P1-09）：next 语义边（同实体、1–7 天内、早→晚）
    const _nx = nextEdgesOf(point, data.points.slice(0, -1), data.edges)
    if (_nx.length) data.edges.push(..._nx)
    // 冲突/改口统一交给 memory_add 写后的 conflictBetween（字段+话题+时间，v2）。
    // 这里原来的 applyConflict 是一套只看实体/极性/字面相似度的旧判据，双轨跑会漏标也会乱标。
    // 同一个 factKey 有旧版本就标失效（留档不删）
    const _superseded = supersedeByFactKey(data.points, point)
    // T-P2-05：被新值接替的旧卡记一次 lapse(reason=corrected)——纠正路径有数，但不降旧卡强度、不删。
    try {
      const _corrAt = Date.now()
      for (const old of _superseded) recordCardSignal(old, 'lapse', { at: _corrAt, reason: 'corrected' })
    } catch {}
    // 2026-12-26：改口不只是把旧卡 validUntil 标上——图上也留一条 supersede 回边，
    // 不然「旧→新」只在字段里，邻接表看不见。
    for (const old of _superseded) {
      try { upsertEdge(data.edges, old.id, point.id, 'supersede', 0.5, 'supersede-auto') } catch {}
    }
    restat(data)
    const _w2 = writeSea(sea, data, lock, { prevCount: _prevN })
    if (_w2 && _w2.ok === false) return { ok: false, err: _w2.err || '写不进去' }
    // SQLite 镜像：尽力而为，出错不影响这次写入（JSON 才是权威）
    try { mirrorUpsert(sea, point) } catch {}

    return { ok: true, merged: false, id: point.id, edges: link.edges.length, superseded: _superseded.length }
  } catch (e) {
    if (lock) unlockSea(lock)
    return { ok: false, err: String((e && e.message) || e) }
  }
}
