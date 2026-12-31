/**
 * 备份保留策略（2026-12-31 · T-P2-01 / R-P2-02 规模门禁）
 * ======================================================
 *
 * 背景：`store.js` / `store-js.js` 两处 backupSea 原来各抄一份「最新 + 30 天每天头份 +
 * 最后 200 份」。份数封顶了，字节没封顶——50k 单份 data+idx ≈ 42.7MB，
 * 200 份 ≈ 8.5GB/海，验收口径「备份 ≤4GB/海」不达标。
 *
 * 这里把「份数/天数保留 + 按字节回删」收成一份纯函数：
 *   1. 先按份数/天数保留：最新 1 份 + 近 keepDays 天每天头一份 + 最后 keepRecent 份；
 *      其余整组删（主备份 `.json` 与同 base 的 `.vectors.*` 副档同生共死）。
 *   2. 再按字节上限：按组从最旧往回删，直到备份目录总字节 ≤ maxBytes；
 *      **最新一份永不删**（它可能是唯一可回滚点）。若单组本身就超上限，保留最新组并在
 *      返回值里标 overCap，不假装达标。
 *   3. `C2_BACKUP_PRUNE=0` 时调用方不调用本函数（或传 prune:false）；`C2_BACKUP_MAX_BYTES=0`
 *      关闭字节上限（保留旧行为）。
 *
 * 默认上限 4,000,000,000 字节（十进制 4GB；同时 < 4GiB=4,294,967,296），
 * 50k 42.7MB/份时大约保留 93 份，稳态 3.9–4.0GB/海。
 */
import { readdirSync, statSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'

/** 默认单海备份字节上限：4GB（十进制，确保按 4GB/4GiB 两种口径都 ≤4GB） */
export const DEFAULT_BACKUP_MAX_BYTES = 4_000_000_000
const MAIN_RE = /^(\d{8}-\d{6}(?:-\d+)?)\.json$/
const GROUP_RE = /^(\d{8}-\d{6}(?:-\d+)?)(?:\.json|\.vectors\.json|\.vectors\.bin|\.vectors\.idx\.json)$/

export function backupMaxBytes(env = process.env) {
  const raw = env && env.C2_BACKUP_MAX_BYTES
  if (raw == null || raw === '') return DEFAULT_BACKUP_MAX_BYTES
  const n = Number(raw)
  if (!Number.isFinite(n) || n < 0) return DEFAULT_BACKUP_MAX_BYTES
  return Math.floor(n) // 0 = 关闭字节上限
}

export function backupKeepPolicy(env = process.env) {
  const d = Number(env && env.C2_BACKUP_KEEP_DAYS)
  const r = Number(env && env.C2_BACKUP_KEEP_RECENT)
  return {
    keepDays: Number.isFinite(d) && d > 0 ? Math.floor(d) : 30,
    keepRecent: Number.isFinite(r) && r > 0 ? Math.floor(r) : 200,
  }
}

/** 文件属于哪一组备份（主备份/向量副档同组）；不是备份文件返回空串 */
export function backupGroupOf(file) {
  const m = String(file || '').match(GROUP_RE)
  return m ? m[1] : ''
}

/** 按文件名日期算 cutoffDay（本地时区，与旧实现一致） */
function cutoffDayOf(keepDays, nowMs = Date.now()) {
  const cut = new Date(nowMs - keepDays * 86400000)
  const pd = (n) => String(n).padStart(2, '0')
  return String(cut.getFullYear()) + pd(cut.getMonth() + 1) + pd(cut.getDate())
}

/**
 * 对单个备份目录执行保留 + 字节上限。只删「认得的备份组」；不认识的文件原样不动
 * （但计入总字节，避免账面假达标）。
 *
 * 返回：{ beforeBytes, afterBytes, maxBytes, keepDays, keepRecent, removedGroups, removedFiles,
 *         keptGroups, latest, latestKept, overCap, skipped }
 */
export function pruneBackupDir(dir, { env = process.env, maxBytes, keepDays, keepRecent, nowMs = Date.now(), dryRun = false } = {}) {
  const out = {
    beforeBytes: 0, afterBytes: 0, maxBytes: 0, keepDays: 0, keepRecent: 0,
    removedGroups: 0, removedFiles: 0, keptGroups: 0, latest: '', latestKept: false,
    overCap: false, skipped: '', dryRun: !!dryRun,
  }
  try {
    const cap = maxBytes === undefined ? backupMaxBytes(env) : Math.max(0, Math.floor(Number(maxBytes) || 0))
    const pol = backupKeepPolicy(env)
    const kd = keepDays === undefined ? pol.keepDays : Math.max(1, Math.floor(Number(keepDays) || 30))
    const kr = keepRecent === undefined ? pol.keepRecent : Math.max(1, Math.floor(Number(keepRecent) || 200))
    out.maxBytes = cap; out.keepDays = kd; out.keepRecent = kr

    let names = []
    try { names = readdirSync(dir) } catch { out.skipped = 'no-dir'; return out }

    const groups = new Map() // key -> { files: [{f,bytes}], bytes, hasMain, main }
    let total = 0
    for (const f of names) {
      const fp = join(dir, f)
      let st = null
      try { st = statSync(fp) } catch { continue }
      if (!st.isFile()) continue
      total += st.size
      const key = backupGroupOf(f)
      if (!key) continue
      let g = groups.get(key)
      if (!g) { g = { files: [], bytes: 0, hasMain: false, main: '' }; groups.set(key, g) }
      g.files.push({ f, bytes: st.size })
      g.bytes += st.size
      if (MAIN_RE.test(f)) { g.hasMain = true; g.main = f }
    }
    out.beforeBytes = total
    if (!groups.size) { out.afterBytes = total; out.skipped = 'no-backup-files'; return out }

    const allKeys = [...groups.keys()].sort()
    const mainKeys = allKeys.filter((k) => groups.get(k).hasMain)
    if (!mainKeys.length) { out.afterBytes = total; out.skipped = 'no-main-files'; return out }
    const latest = mainKeys[mainKeys.length - 1]
    out.latest = latest + '.json'

    // 1) 份数/天数保留
    const keep = new Set()
    keep.add(latest)
    const byDay = new Map()
    for (const k of mainKeys) { const day = k.slice(0, 8); if (!byDay.has(day)) byDay.set(day, k) }
    const cutoffDay = cutoffDayOf(kd, nowMs)
    for (const [day, k] of byDay) if (day >= cutoffDay) keep.add(k)
    for (const k of mainKeys.slice(-kr)) keep.add(k)

    const del = (key) => {
      const g = groups.get(key)
      if (!g) return
      for (const { f, bytes } of g.files) {
        if (!dryRun) { try { unlinkSync(join(dir, f)) } catch { continue } }
        total -= bytes
        out.removedFiles++
      }
      groups.delete(key)
      out.removedGroups++
    }
    for (const k of allKeys) if (!keep.has(k)) del(k)
    // 主备份都不在了的孤儿副档，也一起清掉（它们不该被保留，也不该占字节）
    for (const k of [...groups.keys()]) {
      const g = groups.get(k)
      if (g && !g.hasMain && !keep.has(k)) del(k)
    }

    // 2) 字节上限：从最旧往回删，最新组永不删
    let over = total > cap
    if (cap > 0 && over) {
      const cand = [...keep].filter((k) => k !== latest && groups.has(k)).sort()
      for (const k of cand) {
        if (total <= cap) break
        del(k)
      }
    }
    let latestKept = groups.has(latest)
    if (cap > 0 && total > cap) {
      // 只剩最新组（或最新组 + 不可识别文件）还超：不删最新，如实标 overCap
      out.overCap = true
    }
    if (!latestKept) {
      // 理论上不会发生（latest 永不删）；真发生就标出来，别静默
      out.latestKept = false
    } else out.latestKept = true
    out.afterBytes = total
    out.keptGroups = groups.size
    return out
  } catch (e) {
    out.error = String((e && e.message) || e)
    return out
  }
}
