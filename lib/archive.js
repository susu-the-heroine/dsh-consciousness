/**
 * 归档
 * ====
 *
 * 判据是「同类里最淡的那批」，不是绝对时间。
 * 为什么：幂律有长尾，S=30 的记忆要三年才掉到 0.18 —— 绝对阈值等于永远不触发。
 *
 * 归档不删，只标。捞得回来。
 */
import { ARCHIVE_DAYS, ARCHIVE_IMP, ARCHIVE_R } from './paths.js'
import { forgettable, isSetting } from './kinds.js'
import { rawDecayOf } from './decay.js'
import { localDay } from './day.js'

export function shouldArchive(p, now = Date.now()) {
  if (!p || p.dead || p.archived) return false
  if (!forgettable(p)) return false          // 禁区/承诺/画像永不归档
  if (p.validUntil) return false             // 失效事实单独处理
  if (isSetting(p)) return false             // 设定不收（不只是 core 层）
  if (p.gold) return false
  const t0 = Math.max(Number(p.born) || 0, Number(p.lastSeen) || 0)
  if (!t0) return false
  const days = (now - t0) / 86400000
  if (days < ARCHIVE_DAYS) return false
  if ((Number(p.imp) || 0.5) >= ARCHIVE_IMP) return false
  // 用基础衰减判，不用显示亮度
  return rawDecayOf(p, now) < ARCHIVE_R
}

/* ---------------- 归档回声（G17：从 tools.js 抽出来，早退分支也要能出声） ---------------- */

/**
 * 归档独有的 4 字稀短语命中（整句原样几乎不可能落在归档里）。
 * 活卡里也有的 4 字短语不算「归档独有」——避免把活卡能答的题说成沉了。
 */
export function archivedEcho(query, points) {
  try {
    const clean = String(query || '').replace(/[\s，。？！、“”"'：:；;…（）()【】\[\]《》]/g, '')
    if ([...clean].length < 4) return null
    const arr = Array.isArray(points) ? points : []
    const live = arr.filter((p) => p && !p.archived && !p.dead)
    const arch = arr.filter((p) => p && p.archived && !p.dead)
    if (!arch.length) return null
    const grams = new Set()
    for (let i = 0; i + 4 <= clean.length; i++) grams.add(clean.slice(i, i + 4))
    const liveText = live.map((p) => String(p.title || '') + String(p.text || '') + String(p.alias || '')).join('\n')
    let best = null
    let bestHit = 0
    for (const p of arch) {
      const text = String(p.title || '') + String(p.text || '') + String(p.alias || '')
      let hit = 0
      for (const g of grams) {
        if (!text.includes(g)) continue
        if (liveText.includes(g)) continue // 活卡里也有，不算归档独有
        hit++
      }
      if (hit > bestHit || (hit === bestHit && hit > 0 && Number(p.archivedAt) > Number(best.archivedAt || 0))) {
        bestHit = hit
        best = p
      }
    }
    return bestHit > 0 ? best : null
  } catch {
    return null
  }
}

/**
 * 归档回声那一句人话：结果不实在时，告诉模型「这块有过东西，沉下去了，要就说捞回来」。
 * 只补一句，不把归档卡翻成正常结果；没有 → 返回空串。
 * 早退分支（no-candidates / ghost / temporal-empty）也要调它，否则归档和“从没记过”长得一样。
 */
export function sunkenNote(query, points, now = Date.now()) {
  try {
    const q = String(query || '').trim()
    if (!q) return ''
    const arr = Array.isArray(points) ? points : []
    if (!arr.some((p) => p && p.archived && !p.dead)) return ''
    const arch = arr.filter((x) => x && x.archived && !x.dead && (String(x.title || '') + String(x.text || '')).includes(q))
    const x = arch.length
      ? arch.sort((a, b) => (Number(b.archivedAt) || 0) - (Number(a.archivedAt) || 0))[0]
      : archivedEcho(q, arr)
    if (!x) return ''
    const d = Math.max(1, Math.round((now - (Number(x.archivedAt) || now)) / 86400000))
    const why = String(x.archivedWhy || '').trim()
    return '\n（这块我记着有过东西：「' + String(x.title || '').slice(0, 24) + '」，' + d + ' 天前沉下去了'
      + (why ? '。当时收它的理由：' + why.slice(0, 30) : '')
      + '。要翻出来就说「把 #' + x.id + ' 捞回来」）'
  } catch {
    return ''
  }
}

/**
 * 扫一遍，把该归档的标上。只标不删。
 *
 * 判据是「同类里最淡的那批」，不是绝对时间。
 * 为什么改：幂律有长尾，S=30 的记忆要三年才掉到 0.18 —— 绝对阈值等于永远不触发。
 * 人的脑子不是「三年后统一清理」，是「一直最想不起来的那些，慢慢就找不着了」。
 *
 * 两条腿走路：
 *   ① 相对：池子里最淡的 5%（池子至少 50 条）
 *   ② 绝对：裸衰减 < 0.18（兜底，真烂透了就收）
 */
export function sweepArchive(data, dry = false) {
  const now = Date.now()
  const out = []

  const pool = (data.points || []).filter(
    (p) => !p.dead && !p.archived && forgettable(p) && p.layer !== 'core' && !p.gold && !p.validUntil,
  )

  const picked = new Set()

  // ① 相对：最淡的 5%
  if (pool.length >= 50) {
    const sorted = pool.slice().sort((a, b) => rawDecayOf(a, now) - rawDecayOf(b, now))
    const cut = Math.max(1, Math.floor(sorted.length * 0.05))
    for (const p of sorted.slice(0, cut)) {
      // 0.9 是个保守门槛：刚写几天的记忆再「相对最淡」也不动它。
      // 三个月后裸衰减自然掉到 0.7 上下，那时候才开始收。
      if (rawDecayOf(p, now) < 0.9) picked.add(p)
    }
  }

  // ② 绝对：真烂透了
  for (const p of pool) {
    if (shouldArchive(p, now)) picked.add(p)
  }

  // 加两道闸：一次最多收 1 条，一天最多 1 条。
  // 为什么：扫描是挂在「写记忆 / 开页面 / 检索」上的，一天能跑几十次；
  // 实测（仿真）：一天 5 条，三十天能吃掉一半库。库不是靠一次清扫维持的。
  // 遗忘该像慢慢褪色，不该像跳闸。2026-11-11 深夜。
  const PER_RUN = 1
  const PER_DAY = 1
  const today = localDay(now)
  // 2026-12-04 审计：干跑原来也会在 data 上建出 `archiveDaily: {day, n:0}`——
  // 「只看一眼」却改了数据对象。干跑就该一点痕迹都不留：只在真跑时建这个计数。
  if (!dry && (!data.archiveDaily || data.archiveDaily.day !== today)) {
    data.archiveDaily = { day: today, n: 0 }
  }
  const dailyN = data.archiveDaily && data.archiveDaily.day === today ? Number(data.archiveDaily.n) || 0 : 0
  const roomToday = Math.max(0, PER_DAY - dailyN)
  const allow = Math.min(PER_RUN, roomToday, picked.size)
  if (!allow) return []

  // 按裸衰减从低到高取，先收最想不起来的
  const ordered = [...picked].sort((a, b) => rawDecayOf(a, now) - rawDecayOf(b, now)).slice(0, allow)
  const pickedList = ordered

  for (const p of pickedList) {
    const r = rawDecayOf(p, now)
    out.push({ id: p.id, title: String(p.title || '').slice(0, 30), r: Number(r.toFixed(3)) })
    if (!dry) {
      p.archived = true
      p.archivedAt = now
      p.archiveReason = r < 0.18
        ? ('烂透了 · 基础衰减 ' + r.toFixed(2))
        : ('同类最淡的 5% · 基础衰减 ' + r.toFixed(2))
    }
  }
  // 2026-11-20：干跑也去加当天的名额，等于先看一眼就把今天的额度花掉了——
  // 紧接着真跑一条都收不了。干跑只报结果，不动计数。
  if (!dry) data.archiveDaily.n = (Number(data.archiveDaily.n) || 0) + pickedList.length
  return out
}

/** 捞回来 */
export function unarchive(data, id) {
  const p = (data.points || []).find((x) => Number(x.id) === Number(id))
  if (!p) return null
  p.archived = false
  delete p.archivedAt
  delete p.archiveReason
  p.lastSeen = Date.now()
  return p
}
