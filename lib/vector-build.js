/**
 * 50k 向量冷建：离线 / 后台（T-P2-02，2026-12-31）
 * ==============================================
 * 病根（调研-大库扩展 2026-12-27 §0）：50k 冷建按当前代码 1.5–2.5 小时，绝不可能放在
 * 请求路径里；以前首问/启动补向量同步跑，挡首问。
 *
 * 这里只做三件事：
 *   1. 判定「大库 + 冷库 + 交互式小批量」→ 不现场算，拉起后台离线子进程（scripts/vector-build.mjs）；
 *   2. 状态落 vectors.build.json：queued / building / done / partial / error，带 done/total/pid/时间；
 *   3. 给 vectorHealth / 页面 / CLI 读状态；回退 C2_VEC_BG=0 恢复旧的同步行为。
 *
 * 边界：
 *   - 默认只对 ≥ C2_VEC_BG_MIN（默认 20000）且覆盖 < 10% 的冷库生效；10k 双塔与个人库不触发；
 *   - 只接管交互式小批量（limit ≤ C2_VEC_BG_MAX_LIMIT，默认 100）；bench/T2 的 5000 批量仍同步跑；
 *   - 子进程只写 bin+idx+tag（不写 vectors.json），带锁；父进程立即返回 0，本轮走字面；
 *   - 子进程环境继承当前 HOME/root，不碰 live。
 */
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SEAS_DIR } from './paths.js'
import { renameRetry } from './rename-retry.js'
import { binBytes, readIdx } from './vecidx.js'

export const buildPath = (sea) => join(SEAS_DIR, sea, 'vectors.build.json')

export function readBuildState(sea) {
  try {
    if (!existsSync(buildPath(sea))) return null
    const o = JSON.parse(readFileSync(buildPath(sea), 'utf8'))
    return o && typeof o === 'object' ? o : null
  } catch { return null }
}

export function writeBuildState(sea, patch) {
  try {
    const prev = readBuildState(sea) || {}
    const o = { v: 1, sea: String(sea), ...prev, ...(patch || {}), updatedAt: Date.now() }
    const p = buildPath(sea)
    const tmp = p + '.tmp'
    writeFileSync(tmp, JSON.stringify(o), 'utf8')
    renameRetry(tmp, p)
    return o
  } catch { return null }
}

/** 进程还在不在。Windows 上 process.kill(pid,0) 可用；EPERM 也算活着。 */
export function pidAlive(pid) {
  const n = Number(pid) || 0
  if (!n) return false
  try { process.kill(n, 0); return true } catch (e) { return !!(e && e.code === 'EPERM') }
}

export function buildScriptPath() {
  return fileURLToPath(new URL('../scripts/vector-build.mjs', import.meta.url))
}

export function bgConfig() {
  return {
    enabled: String(process.env.C2_VEC_BG || '1') !== '0',
    minPoints: Math.max(1, Number(process.env.C2_VEC_BG_MIN || 20000)),
    maxLimit: Math.max(1, Number(process.env.C2_VEC_BG_MAX_LIMIT || 100)),
    budgetMs: Math.max(0, Number(process.env.C2_VEC_BG_BUDGET_MS || 0)),
    maxItems: Math.max(0, Number(process.env.C2_VEC_BG_MAX_ITEMS || 0)),
    // 2026-12-31：2000 → 5000。50k 冷建轮数 26→11，少扫 ~60% 全库、少写 ~15 次账本；
    // 实测离线 12.31s → 9.19s（同机）。要更细的进度/双塔大批可用 C2_VEC_BG_BATCH=2000 覆写。
    batch: Math.max(1, Number(process.env.C2_VEC_BG_BATCH || 5000)),
  }
}

/** 冷库判定：bin 空，或账本覆盖 < 10%。 */
export function isCold(sea, pointsCount) {
  if (!pointsCount) return false
  if (binBytes(sea) === 0) return true
  let n = 0
  try { n = Object.keys(readIdx(sea).ids || {}).length } catch {}
  return n < Math.max(1, Math.floor(pointsCount * 0.1))
}

/** 正在跑（或刚 spawn 还没写 pid）的后台建库任务。 */
export function buildRunning(sea) {
  const st = readBuildState(sea)
  if (!st) return null
  const alive = pidAlive(st.pid)
  if ((st.state === 'building' || st.state === 'queued' || st.state === 'spawning') && alive) return { state: st.state, pid: st.pid, alive: true }
  if ((st.state === 'queued' || st.state === 'spawning') && !st.pid && Date.now() - Number(st.updatedAt || 0) < 30000) return { state: st.state, pid: 0, alive: true }
  return null
}

/**
 * 拉起后台离线建库子进程。只做判定 + spawn；不算向量。
 * 返回 { started, pid?, running?, reason? }。
 */
export function startBackgroundBuild(sea, data, opt = {}) {
  const cfg = bgConfig()
  if (!cfg.enabled) return { started: false, reason: 'disabled' }
  if (String(process.env.C2_NO_EMBED || '') === '1') return { started: false, reason: 'no-embed' }
  const pts = ((data && data.points) || []).filter((p) => p && !p.dead && !p.archived)
  if (pts.length < cfg.minPoints) return { started: false, reason: 'small', points: pts.length }
  const limit = Number(opt.limit)
  if (!(limit > 0 && limit <= cfg.maxLimit)) return { started: false, reason: 'bulk-sync' }
  const running = buildRunning(sea)
  if (running) return { started: false, running: true, state: running.state }
  if (!isCold(sea, pts.length)) return { started: false, reason: 'warm' }
  const st0 = readBuildState(sea)
  const _age = st0 ? Date.now() - Number(st0.updatedAt || 0) : 1e9
  if (st0 && st0.state === 'error' && _age < 60000) return { started: false, reason: 'cooldown' }
  // 上次子进程没写终态就死了（queued/building 但 pid 不在）：冷却 15s，别每个查询都拉一次
  if (st0 && (st0.state === 'queued' || st0.state === 'spawning' || st0.state === 'building') && !pidAlive(st0.pid) && _age < 15000) return { started: false, reason: 'cooldown-dead' }
  const now = Date.now()
  writeBuildState(sea, { state: 'spawning', pid: 0, total: pts.length, source: String(opt.source || 'query'), startedAt: now, error: '' })
  let child = null
  try {
    child = spawn(process.execPath, [buildScriptPath(), '--sea=' + String(sea)], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        C2_VEC_BG: '0',
        C2_VEC_BG_CHILD: '1',
        C2_VEC_BG_BUDGET_MS: String(cfg.budgetMs || ''),
        C2_VEC_BG_MAX_ITEMS: String(cfg.maxItems || ''),
        C2_VEC_BG_BATCH: String(cfg.batch),
        C2_NO_REFUSAL_LOG: '1',
      },
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    })
    child.on('error', (e) => {
      try { writeBuildState(sea, { state: 'error', pid: 0, error: String((e && e.message) || e).slice(0, 120) }) } catch {}
    })
    child.unref()
    writeBuildState(sea, { state: 'queued', pid: child.pid || 0, source: String(opt.source || 'query') })
    return { started: true, pid: child.pid || 0 }
  } catch (e) {
    writeBuildState(sea, { state: 'error', pid: 0, error: String((e && e.message) || e).slice(0, 120) })
    return { started: false, reason: 'spawn-error' }
  }
}

/** 给 vectorHealth / 页面 / CLI 看的状态（不触发建库）。 */
export function vectorBuildStatus(sea, data) {
  const st = readBuildState(sea)
  const cfg = bgConfig()
  let total = 0
  try { total = ((data && data.points) || []).filter((p) => p && !p.dead && !p.archived).length } catch {}
  if (!st && !total) return { state: 'none', raw_state: 'none', enabled: cfg.enabled, running: false, total: 0, done: 0, remaining: 0, percent: 0 }
  let done = 0
  try { done = Object.keys(readIdx(sea).ids || {}).length } catch {}
  const state = st ? String(st.state || '') : 'none'
  const alive = st ? pidAlive(st.pid) : false
  const running = (state === 'building' || state === 'queued' || state === 'spawning') && alive
  let norm = state
  if ((state === 'building' || state === 'queued' || state === 'spawning') && !alive && Date.now() - Number((st && st.updatedAt) || 0) > 15000) norm = 'stale'
  if (state === 'done' && total && done >= total) norm = 'done'
  const denom = Math.max(1, total || Number(st && st.total) || 0)
  const tot = total || Number(st && st.total) || 0
  return {
    state: norm,
    raw_state: state,
    enabled: cfg.enabled,
    running,
    pid: st ? Number(st.pid) || 0 : 0,
    alive,
    total: tot,
    done,
    remaining: tot ? Math.max(0, tot - done) : 0,
    percent: tot ? Math.min(100, Number(((done / denom) * 100).toFixed(1))) : 0,
    startedAt: st ? Number(st.startedAt) || 0 : 0,
    updatedAt: st ? Number(st.updatedAt) || 0 : 0,
    error: st ? String(st.error || '') : '',
    source: st ? String(st.source || '') : '',
  }
}

/**
 * syncVectors 的入口判定：只有「大库 + 冷库 + 交互式小批量（limit ≤ 100）」才后台化。
 * 返回 { started, running?, ... } 或 null（走原来的同步路径）。
 */
export async function maybeBackgroundBuild(sea, data, limit, opt = {}) {
  try {
    const cfg = bgConfig()
    if (!cfg.enabled) return null
    const lim = Number(limit) || 0
    if (!(lim > 0 && lim <= cfg.maxLimit)) return null
    const pts = ((data && data.points) || []).filter((p) => p && !p.dead && !p.archived)
    if (pts.length < cfg.minPoints) return null
    const running = buildRunning(sea)
    if (running) return { started: false, running: true, state: running.state }
    if (!isCold(sea, pts.length)) return null
    const r = startBackgroundBuild(sea, data, { limit: lim, source: opt.source || 'sync' })
    if (r && r.started) return { started: true, pid: r.pid }
    return r || null
  } catch { return null }
}
