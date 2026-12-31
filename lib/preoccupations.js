/**
 * 心事
 * ====
 *
 * 人心里不会挂一百件事，是两三件反复转。所以最多三件。
 *
 * 重量怎么变：
 *   欠着的（约定）    随天数涨，涨得最快
 *   没答完的问句     随天数涨，慢一点
 *   自己想不通的     随天数涨，最慢
 *   被提起          重量降一大截（说过了就没那么压着了）
 *
 * **一个必须有的出口：注入满 3 次，判「想过了，放下」。**
 * 没有这条，她会一辈子盯着同一件事，那不叫心事，叫钻牛角尖。
 */
import { audit } from './log.js'
import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { HOME } from './paths.js'
import { isSafeSeaName, resolveRoot } from './fusion-root.js'
import { activeSeaFor } from './fusion-heart.js'
import { renameRetry } from './rename-retry.js'   // Windows 上目标被占用会 EPERM

// 2026-11-20：心事原来只活在内存里——每轮重建，注入次数永远从零开始，
// 于是「注入满三次判放下」那条出口从来没生效过，同一件事能被念叨一辈子。
// 落一份小账：重建时接着旧账走，说过几次、放没放下都记得。
// 2026-12-28：心事账按海存（注入层 P0「全局共享」）。
//   main → 旧全局 ~/.dsh/consciousness-preoccupations.json（旧行为不变）
//   非 main → <root>/seas/<sea>/preoccupations.json；没账就是空账，绝不回退读 main 的约定/问句/念头。
const MAIN_SEA = 'main'
/** 每个海一份账本缓存；旧版是单个全局 _CACHE。key 用账本文件路径。 */
const _CACHE = new Map()
/** 每个海各自记「刚被他的问句碰过」的那条，别让一次提问算两次注入。 */
const _JUST_TOUCHED = new Map()
/** collect() 返回的对象 → 所属海的上下文：旧调用 markInjected(item) 不传 sea 也能改对账本。 */
const _ITEM_CTX = new WeakMap()

function rootOf(o) {
  try {
    if (o && o.root != null && o.root !== '') return String(o.root)
    const env = (o && o.env && typeof o.env === 'object') ? o.env : process.env
    return resolveRoot(env)
  } catch {
    return ''
  }
}

/** 解析这次操作哪个海：显式 sea > opts/input 里的 sea > sid/env 上下文（activeSeaFor）> main。 */
function resolveCtx(seaOrOpts, opts) {
  let o = (opts && typeof opts === 'object') ? opts : (typeof opts === 'string' && opts ? { root: opts } : {})
  let s = seaOrOpts
  if (s && typeof s === 'object') { o = { ...s, ...o }; s = o.sea }
  if ((s == null || String(s).trim() === '') && o.sea != null) s = o.sea
  const explicit = s != null && String(s).trim() !== ''
  let name = explicit ? String(s).trim() : ''
  if (!name) {
    const hasCtx = o.sid != null || o.windowId != null || o.sessionId != null || o.seaForSession
      || (o.env && (o.env.C2_CURRENT_SEA || o.env.DSH_SEA || o.env.DSH_SESSION_ID || o.env.C2_SESSION_ID))
    if (hasCtx) {
      try {
        name = activeSeaFor({
          root: o.root,
          sid: o.sid || o.windowId || o.sessionId,
          env: o.env,
          seaForSession: o.seaForSession,
        }) || ''
      } catch { name = '' }
    }
  }
  if (!name) name = MAIN_SEA
  return { sea: name, explicit, valid: isSafeSeaName(name), root: rootOf(o), opts: o }
}

function pathOfCtx(c) {
  if (!c || !c.valid) return ''
  if (c.sea === MAIN_SEA) return join(HOME, '.dsh', 'consciousness-preoccupations.json')
  if (!c.root) return ''
  return join(c.root, 'seas', c.sea, 'preoccupations.json')
}

function cacheKey(p, c) {
  return p || ('invalid|' + String((c && c.sea) || ''))
}

/** 某片海的心事账文件路径；main 是旧全局，非 main 在 seas/<sea>/preoccupations.json。 */
export function preoccPath(sea, opts) {
  return pathOfCtx(resolveCtx(sea, opts))
}

function loadExistingAt(p) {
  try {
    if (!p || !existsSync(p)) return []
    const o = JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, ''))
    const arr = Array.isArray(o && o.items) ? o.items : []
    const cut = Date.now() - 30 * 86400000
    return arr.filter((x) => x && !(x.done && Number(x.lastTouch || x.born || 0) < cut))
  } catch { return [] }
}

function saveItemsAt(p, list) {
  try {
    if (!p) return false
    const dir = dirname(p)
    mkdirSync(dir, { recursive: true })
    const tmp = p + '.' + process.pid + '-' + Math.random().toString(36).slice(2, 8) + '.tmp'
    writeFileSync(tmp, JSON.stringify({ at: Date.now(), items: list }), 'utf8')
    renameRetry(tmp, p)
    return true
  } catch { return false }
}

/** 最多同时挂几件（进注入的） */
export const MAX_ITEMS = 3
/** 账本最多留几件（2026-12-04：原来只涨不缩，文件迟早变成垃圾场） */
export const MAX_STORE = 40
/** 注入满这么多次，判"想过了" */
export const SETTLE_AFTER = 3

/** 三类来源的基准重量与增长速度（每天涨多少） */
const KINDS = {
  promise: { label: '欠着的', base: 0.55, grow: 0.030 },
  question: { label: '没答完的', base: 0.40, grow: 0.018 },
  thought: { label: '想不通的', base: 0.30, grow: 0.012 },
}

/**
 * 算一件心事现在多重。
 *
 * @param item {kind, born, lastTouch, injectedCount, weight0}
 * @param now  毫秒
 */
export function weightOf(item, now) {
  if (!item) return 0
  const k = KINDS[item.kind] || KINDS.thought
  const t = Number(now) || Date.now()
  const born = Number(item.born) || t
  const days = Math.max(0, (t - born) / 86400000)
  // 长得慢，且封顶——不能无限涨
  const grew = k.grow * Math.log1p(days)
  const w0 = Number.isFinite(Number(item.weight0)) ? Number(item.weight0) : k.base
  const touched = Math.max(0, Number(item.injectedCount) || 0)
  // 每被说过一次，掉 22%（真的说出口会松一口气）
  const relief = Math.pow(0.78, touched)
  return Number(Math.min(1, (w0 + grew) * relief).toFixed(4))
}

/** 该不该判"想过了" */
export function isSettled(item) {
  return (Number(item && item.injectedCount) || 0) >= SETTLE_AFTER
}

/** 从一堆候选里挑最重的几件（已放下的不算） */
export function topItems(items, n, now) {
  const t = Number(now) || Date.now()
  return (items || [])
    .filter((x) => x && !x.done && !isSettled(x))
    .map((x) => {
      const copy = { ...x, weight: weightOf(x, t) }
      // 2026-12-28：collect 返回的对象带着海上下文；topItems 再浅拷贝一层时跟着带上，
      // 这样 topItems(collect(...)) 之后再 markInjected(item)（不传 sea）也改得回本海账本。
      const ctx = _ITEM_CTX.get(x)
      if (ctx) _ITEM_CTX.set(copy, ctx)
      return copy
    })
    .sort((a, b) => b.weight - a.weight)
    .slice(0, Math.max(0, Number(n) || MAX_ITEMS))
}

/** 把 collect 的 input / 第三参里的海上下文并起来，交给 resolveCtx。 */
function ctxFromInput(input, seaOrOpts) {
  const inp = (input && typeof input === 'object') ? input : {}
  let o = {}
  if (inp.sea != null) o.sea = inp.sea
  if (inp.root != null) o.root = inp.root
  if (inp.sid != null) o.sid = inp.sid
  if (inp.env) o.env = inp.env
  if (seaOrOpts && typeof seaOrOpts === 'object') o = { ...o, ...seaOrOpts }
  else if (typeof seaOrOpts === 'string' && seaOrOpts.trim()) o.sea = seaOrOpts.trim()
  return resolveCtx(undefined, o)
}

/**
 * 从记忆和约定里收心事。
 *
 * 这里是**唯一**能把外部东西变成心事的地方：
 *   未兑现的约定 → promise
 *   上一句是问句且我没答 → question
 *   我自己写的念头（没完结的）→ thought
 *
 * 已有的心事不重复加（按 text 前 30 字判重）。
 *
 * 2026-12-28：按海收/按海存。第三参传 { sea, root, sid } 或字符串海名；
 * 也认 input.sea / input.root；不传 → main 旧全局账本（旧行为不变）。
 */
export function collect(input, now, seaOrOpts) {
  const t = Number(now) || Date.now()
  const inp = (input && typeof input === 'object') ? input : {}
  const { promises, lastAsked, thoughts, existing, query } = inp
  const c = ctxFromInput(inp, seaOrOpts)
  const p = pathOfCtx(c)
  const key = cacheKey(p, c)
  // 2026-12-04：改成 let——下面要按「账本瘦身」的结果换掉引用（const 会在运行时抛）。
  let out = Array.isArray(existing) ? existing.slice() : loadExistingAt(p)
  // 2026-11-20：判重原来把「已放下」的排除掉——于是刚判放下那条，下一刻又被当成新的加回来，
  // 次数清零，永远放不下。判重就按原文，不看放没放下。
  const has = (s) => out.some((x) => String(x.text || '').slice(0, 30) === String(s).slice(0, 30))

  for (const pr of promises || []) {
    const text = String(pr || '').slice(0, 80)
    if (!text || has(text)) continue
    out.push({ id: 'p' + out.length + '_' + t, kind: 'promise', text, born: t, injectedCount: 0, done: false })
  }
  if (lastAsked) {
    const text = String(lastAsked).slice(0, 80)
    if (text && !has(text)) {
      out.push({ id: 'q' + t, kind: 'question', text, born: t, injectedCount: 0, done: false })
    }
  }
  for (const th of thoughts || []) {
    if (!th || th.archived) continue
    const text = String((th && th.text) || '').slice(0, 80)
    if (!text || has(text)) continue
    out.push({ id: 't' + (th.id || t), kind: 'thought', text, born: Number(th.born) || t, injectedCount: 0, done: false })
  }

  // 2026-12-04：他这一句要是问到了某件心事，先按「说出口」减一次重。
  // 放在排名之前——不然它还在按旧重量抢位置。
  if (query) {
    if (p) _CACHE.set(key, out)
    try { touchByQuery(query, t, { sea: c.sea, root: c.root }) } catch {}
    if (p) out = _CACHE.get(key) || out
  }

  // 只留最重的前三件，其余不进队（不是删，是不占位置）；账本本身也留个上限。
  const ranked = topItems(out, MAX_ITEMS, t)
  out = trimStore(out, t)
  if (p) {
    _CACHE.set(key, out)
    saveItemsAt(p, out)
  }
  // 返回的是浅拷贝（topItems 干了这事）；把所属海挂上，旧调用 markInjected(item) 不传 sea 也能改对账本。
  for (const x of ranked) _ITEM_CTX.set(x, { sea: c.sea, root: c.root, valid: c.valid, opts: c.opts })
  try { audit('preoccupations', { have: out.length, kept: ranked.length, sea: c.sea }) } catch {}
  return ranked
}

// 2026-12-05：同一轮里「他问到了」（touchByQuery）和「注入了」（markInjected）会各加一次，
// 一次提问算两回，三次就判「想过、放下」——两句话就把一件心事放掉了。
// 记一下刚被问的是哪条，紧接着的那次注入只续时间、不再加数。
// 2026-12-28：按海各记一份（按账本 key），别让 alpha 的问句消掉 beta 的注入计数。
function justTouchedFor(key, item, now, ms = 2000) {
  const jt = _JUST_TOUCHED.get(key)
  if (!item || !jt || !jt.id) return null
  const k = String(item.id == null ? item.text : item.id)
  if (k !== jt.id) return null
  return Math.abs((Number(now) || Date.now()) - jt.at) <= ms ? jt : null
}

/** 这一条是不是刚被他的问句碰过（同一轮内） */
export function wasJustTouched(item, now, ms = 2000, seaOrOpts) {
  if (!item) return false
  const c = seaOrOpts !== undefined
    ? resolveCtx(seaOrOpts)
    : (_ITEM_CTX.get(item) || resolveCtx(undefined))
  const p = pathOfCtx(c)
  return !!justTouchedFor(cacheKey(p, c), item, now, ms)
}

/** 被注入了一次（按海记；不传 sea 时，item 是 collect 返回的也能找回自己的海）。 */
export function markInjected(item, seaOrOpts) {
  if (!item) return item
  const c = seaOrOpts !== undefined
    ? resolveCtx(seaOrOpts)
    : (_ITEM_CTX.get(item) || resolveCtx(undefined))
  const p = pathOfCtx(c)
  const key = cacheKey(p, c)
  const jt = justTouchedFor(key, item)
  if (jt) {
    // 同一轮已经按「被问到」记过一次，别再加；清掉标记，下一轮恢复正常的注入计数
    item.lastTouch = jt.at
    _JUST_TOUCHED.delete(key)
    return item
  }
  item.injectedCount = (Number(item.injectedCount) || 0) + 1
  item.lastTouch = Date.now()
  if (isSettled(item)) item.done = true
  // 2026-11-20：topItems 回的是浅拷贝——只改传进来这个对象，账本里那份还是旧数，
  // 存下去等于没记。按 id 找回账本里那一条一起改。
  let list = _CACHE.get(key)
  if (!list) {
    list = loadExistingAt(p)
    _CACHE.set(key, list)
  }
  _syncCacheIn(list, item)
  if (p) saveItemsAt(p, list)
  return item
}

/** 把改过的字段写回账本里同一条 */
function _syncCacheIn(list, item) {
  if (!Array.isArray(list) || !item) return
  const k = String(item.id == null ? item.text : item.id)
  for (const x of list) {
    if (String(x.id == null ? x.text : x.id) !== k) continue
    x.injectedCount = item.injectedCount
    x.lastTouch = item.lastTouch
    x.done = !!item.done
    if (item.weight0 !== undefined) x.weight0 = item.weight0
    break
  }
}

/**
 * 他主动问起某件心事：等于「说出口了」，重量该掉一截。
 *
 * 2026-12-04（他点的头）：这里原来只挂着一句「被提起了就降重」的说明，**函数没有**——
 * 于是「心事」只有注入这条路会减重，他真问起来反而不动。现在按问句和心事原文的二字组重叠判，
 * 重叠够（≥0.34）就算问到了：injectedCount +1（掉 22%），满三次照旧判「想过、放下」。
 */
export function touchByQuery(q, now, seaOrOpts) {
  const s = String(q || '')
  if (s.length < 2) return null
  const grams = (x) => {
    const t = String(x || '').replace(/[^\u4e00-\u9fa5A-Za-z0-9]+/g, '')
    const out = new Set()
    for (let i = 0; i < t.length - 1; i++) out.add(t.slice(i, i + 2))
    return out
  }
  const gq = grams(s)
  if (!gq.size) return null
  const c = resolveCtx(seaOrOpts)
  const p = pathOfCtx(c)
  const key = cacheKey(p, c)
  const list = _CACHE.get(key) || loadExistingAt(p)
  let best = null
  let bestScore = 0
  for (const it of list) {
    if (!it || it.done) continue
    const gt = grams(it.text)
    if (!gt.size) continue
    let hit = 0
    for (const g of gq) if (gt.has(g)) hit++
    const score = hit / Math.min(gq.size, gt.size)
    if (score > bestScore) { bestScore = score; best = it }
  }
  if (!best || bestScore < 0.34) return null
  best.injectedCount = (Number(best.injectedCount) || 0) + 1
  best.lastTouch = Number(now) || Date.now()
  _JUST_TOUCHED.set(key, { id: String(best.id == null ? best.text : best.id), at: best.lastTouch })
  if (isSettled(best)) best.done = true
  _CACHE.set(key, list)
  if (p) saveItemsAt(p, list)
  try { audit('preoccupation-touched', { text: String(best.text || '').slice(0, 30), n: best.injectedCount, sea: c.sea }) } catch {}
  return best
}

/** 账本瘦身：按重量留前 MAX_STORE 件（不是删故事，账本该有上限） */
function trimStore(list, now) {
  if (!Array.isArray(list) || list.length <= MAX_STORE) return list || []
  return list
    .map((x) => ({ x, w: weightOf(x, now) }))
    .sort((a, b) => b.w - a.w)
    .slice(0, MAX_STORE)
    .map((o) => o.x)
}

/** 一句话怎么说（不许催、不许播报） */
export function describeItem(item, now) {
  if (!item) return ''
  const k = KINDS[item.kind] || KINDS.thought
  return k.label + '：' + String(item.text || '').slice(0, 60)
}
