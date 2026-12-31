/**
 * T-P1-12 · 新窗口默认海策略 + 受众隔离（2026-12-31）
 * =====================================================
 * 目的：解决「建了项目海，新窗口还是进 main / 老窗口隔几十天回来静默回 main / 多个场合串海」。
 *
 * 配置文件：<root>/state/sea-policy.json（只在新根生效；旧根/未迁移保持旧行为）
 *   {
 *     "v": 1,
 *     "defaultMode": "main" | "last-used" | "workspace",
 *     "workspaceMap": { "<workspace>": "<sea>" },
 *     "workspaceAudience": { "<workspace>": "personal" | "work" },
 *     "audiences": { "<sea>": "personal" | "work" | "shared" },
 *     "lastUsed": { "sea": "...", "sid": "...", "workspace": "...", "at": 0 },
 *     "staleDays": 30,
 *     "updatedAt": "..."
 *   }
 *
 * 解析顺序（新窗口、没有显式绑定时）：
 *   1. 显式绑定表（永远最优先；手动绑了什么就是什么，不受下面自动规则改写）
 *   2. env C2_CURRENT_SEA / DSH_SEA（旧行为，显式覆盖）
 *   3. 策略（只在这个函数里算）：
 *        - workspace 有映射 → 映射的海（要存在；受众不冲突）
 *        - defaultMode = "last-used"：同一 workspace 里上次用过的海（同一 workspace 才继承）
 *        - defaultMode = "workspace"：没映射就回 main
 *        - 其余/默认 = main（不改变现有行为）
 *   4. 都没有 → main
 *
 * 受众隔离（最小可验证规则）：
 *   - 每个海可标 personal / work / shared；不标视为 shared（兼容旧行为）。
 *   - 每个 workspace 可标 personal / work；不标则不参与冲突判断。
 *   - work workspace 不会自动进 personal 海；personal workspace 不会自动进 work 海。
 *     冲突时回 main 并带 reason（audit 记 window-default-main，不静默）。
 *   - 手动绑定/显式切换是用户明示，不受自动规则拦截（面板会显示受众标签）。
 *   - 边界：这是单 OS 账号单用户的产品分区，不是多租户/安全租户；多人共用同一 OS 账号或同一
 *     workspace 时不能靠它隔离（见 docs/调研-记忆安全攻防与隐私-20261229.md §2.3 #5）。
 *
 * 30 天规则：不再静默删绑定。超过 staleDays（默认 30 天）没动的绑定仍解析到原海，只标 stale，
 * 面板/接口提示；换海要显式解绑/重绑（见 listBindings/panelBindingsPayload）。
 *
 * 本模块只读写 <root>/state/sea-policy.json 与只读扫描 ~/.dsh/sessions 找 sid 的 workspace；
 * 不写 live 旧根、不联网、不调模型。
 */
import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { readJson, writeJsonAtomic, isSafeSeaName } from './fusion-root.js'
import { withLock } from './statefile.js'
import { HOME } from './paths.js'
import { decodeWorkspaceName } from './fusion-windows.js'

export const SEA_POLICY_VERSION = 1
export const POLICY_MODES = Object.freeze(['main', 'last-used', 'workspace'])
export const AUDIENCES = Object.freeze(['', 'personal', 'work', 'shared'])
export const WORKSPACE_AUDIENCES = Object.freeze(['', 'personal', 'work'])
export const DEFAULT_STALE_DAYS = 30
export const DEFAULT_MODE = 'main'
const MAX_WORKSPACE_LEN = 400
const WS_CACHE = new Map()
const WS_CACHE_TTL = 60 * 1000

export function policyPath(root) { return join(resolve(String(root || '')), 'state', 'sea-policy.json') }

export function normMode(v) {
  const s = String(v == null ? '' : v).trim().toLowerCase()
  return POLICY_MODES.includes(s) ? s : ''
}

export function normAudience(v) {
  const s = String(v == null ? '' : v).trim().toLowerCase()
  return AUDIENCES.includes(s) ? s : ''
}

export function normWorkspaceAudience(v) {
  const s = String(v == null ? '' : v).trim().toLowerCase()
  return WORKSPACE_AUDIENCES.includes(s) ? s : ''
}

export function normStaleDays(v) {
  const n = Number(v)
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_STALE_DAYS
  return Math.max(1, Math.min(3650, Math.round(n)))
}

/** workspace 比较口径：Windows 不区分大小写和斜杠方向；其余平台原样（去掉尾部分隔符）。 */
export function normWorkspace(ws) {
  let s = String(ws == null ? '' : ws).trim()
  if (!s) return ''
  if (process.platform === 'win32') s = s.replace(/\//g, '\\').toLowerCase()
  return s.replace(/[\\/]+$/, '')
}

export function normalizePolicy(o) {
  const src = o && typeof o === 'object' && !Array.isArray(o) ? o : {}
  const workspaceMap = {}
  if (src.workspaceMap && typeof src.workspaceMap === 'object') {
    for (const [k, v] of Object.entries(src.workspaceMap)) {
      const ws = String(k || '').trim()
      const sea = String(v || '').trim()
      if (!ws || ws.length > MAX_WORKSPACE_LEN) continue
      if (!sea || !isSafeSeaName(sea)) continue
      workspaceMap[ws] = sea
    }
  }
  const workspaceAudience = {}
  if (src.workspaceAudience && typeof src.workspaceAudience === 'object') {
    for (const [k, v] of Object.entries(src.workspaceAudience)) {
      const ws = String(k || '').trim()
      const a = normWorkspaceAudience(v)
      if (!ws || ws.length > MAX_WORKSPACE_LEN || !a) continue
      workspaceAudience[ws] = a
    }
  }
  const audiences = {}
  if (src.audiences && typeof src.audiences === 'object') {
    for (const [k, v] of Object.entries(src.audiences)) {
      const sea = String(k || '').trim()
      const a = normAudience(v)
      if (!sea || !isSafeSeaName(sea) || !a) continue
      audiences[sea] = a
    }
  }
  let lastUsed = null
  if (src.lastUsed && typeof src.lastUsed === 'object') {
    const sea = String(src.lastUsed.sea || '').trim()
    if (sea && isSafeSeaName(sea)) {
      lastUsed = {
        sea,
        sid: String(src.lastUsed.sid || '').slice(0, 80),
        workspace: String(src.lastUsed.workspace || '').slice(0, MAX_WORKSPACE_LEN),
        at: Number(src.lastUsed.at) || 0,
      }
    }
  }
  return {
    v: SEA_POLICY_VERSION,
    defaultMode: normMode(src.defaultMode) || DEFAULT_MODE,
    workspaceMap,
    workspaceAudience,
    audiences,
    lastUsed,
    staleDays: normStaleDays(src.staleDays),
    updatedAt: String(src.updatedAt || ''),
  }
}

/** 读策略文件（不创建、不抛；坏文件/坏字段一律回默认 main）。env 可覆盖 defaultMode。 */
export function readPolicy(root, { env = process.env } = {}) {
  const p = policyPath(root)
  let raw = null
  try { raw = existsSync(p) ? readJson(p, null) : null } catch { raw = null }
  const pol = normalizePolicy(raw)
  const envMode = normMode(env && env.C2_DEFAULT_SEA_MODE)
  if (envMode) {
    pol.envOverride = true
    pol.fileMode = pol.defaultMode
    pol.defaultMode = envMode
  } else {
    pol.envOverride = false
    pol.fileMode = pol.defaultMode
  }
  pol.modeSource = pol.envOverride ? 'env' : (raw ? 'file' : 'default')
  return pol
}

/** 读改写策略：锁内重读，避免两个窗口同时改策略互相盖掉。 */
export function updatePolicy(root, mutator, { env = process.env } = {}) {
  const file = policyPath(root)
  // 锁文件要写进 state/，先把目录建出来（withLock 自己不会 mkdir）。
  try { mkdirSync(join(resolve(String(root || '')), 'state'), { recursive: true }) } catch {}
  return withLock(file, () => {
    let cur
    try { cur = existsSync(file) ? normalizePolicy(readJson(file, null)) : normalizePolicy(null) } catch { cur = normalizePolicy(null) }
    // env 覆盖只在读取视图时生效，落盘保留文件里的 defaultMode
    const nextRaw = mutator({ ...cur, workspaceMap: { ...cur.workspaceMap }, workspaceAudience: { ...cur.workspaceAudience }, audiences: { ...cur.audiences }, lastUsed: cur.lastUsed ? { ...cur.lastUsed } : null }) || cur
    const next = normalizePolicy(nextRaw)
    next.updatedAt = new Date().toISOString()
    writeJsonAtomic(file, next)
    return next
  }, { waitMs: 2000 })
}

/** 校验 + 合并设置策略。maps 传了就整张替换（方便 UI 删除映射）；只传 defaultMode 时别的保持。 */
export function setPolicy(root, patch = {}) {
  const b = patch && typeof patch === 'object' && !Array.isArray(patch) ? patch : {}
  const errors = []
  const upd = {}
  if (b.defaultMode !== undefined) {
    const m = normMode(b.defaultMode)
    if (!m) errors.push('defaultMode 只能是 main / last-used / workspace')
    else upd.defaultMode = m
  }
  if (b.staleDays !== undefined) {
    const n = Number(b.staleDays)
    if (!Number.isFinite(n) || n < 1 || n > 3650) errors.push('staleDays 要在 1–3650 之间')
    else upd.staleDays = Math.round(n)
  }
  if (b.workspaceMap !== undefined) {
    if (!b.workspaceMap || typeof b.workspaceMap !== 'object' || Array.isArray(b.workspaceMap)) errors.push('workspaceMap 必须是对象')
    else {
      const map = {}
      for (const [k, v] of Object.entries(b.workspaceMap)) {
        const ws = String(k || '').trim()
        const sea = String(v == null ? '' : v).trim()
        if (!ws) { errors.push('workspaceMap 的 workspace 不能为空'); continue }
        if (ws.length > MAX_WORKSPACE_LEN) { errors.push('workspace 太长'); continue }
        if (sea === '') continue
        if (!isSafeSeaName(sea)) { errors.push('workspaceMap 的海名非法：' + sea.slice(0, 40)); continue }
        map[ws] = sea
      }
      upd.workspaceMap = map
    }
  }
  if (b.workspaceAudience !== undefined) {
    if (!b.workspaceAudience || typeof b.workspaceAudience !== 'object' || Array.isArray(b.workspaceAudience)) errors.push('workspaceAudience 必须是对象')
    else {
      const map = {}
      for (const [k, v] of Object.entries(b.workspaceAudience)) {
        const ws = String(k || '').trim()
        const a = normWorkspaceAudience(v)
        if (!ws || !a) continue
        if (ws.length > MAX_WORKSPACE_LEN) { errors.push('workspace 太长'); continue }
        map[ws] = a
      }
      upd.workspaceAudience = map
    }
  }
  if (b.audiences !== undefined) {
    if (!b.audiences || typeof b.audiences !== 'object' || Array.isArray(b.audiences)) errors.push('audiences 必须是对象')
    else {
      const map = {}
      for (const [k, v] of Object.entries(b.audiences)) {
        const sea = String(k || '').trim()
        const a = normAudience(v)
        if (!sea || !isSafeSeaName(sea)) continue
        if (!a) continue
        map[sea] = a
      }
      upd.audiences = map
    }
  }
  if (errors.length) return { ok: false, error: errors.slice(0, 4).join('；'), errors }
  try {
    const next = updatePolicy(root, (cur) => ({ ...cur, ...upd }))
    return { ok: true, policy: publicPolicy(root), saved: true }
  } catch (e) {
    return { ok: false, error: '策略写入失败：' + String((e && e.message) || e).slice(0, 80) }
  }
}

/** 给面板/接口看的策略视图：不暴露窗口 sid，只给当前状态。 */
export function publicPolicy(root, { env = process.env } = {}) {
  const p = readPolicy(root, { env })
  return {
    v: p.v,
    defaultMode: p.defaultMode,
    fileMode: p.fileMode,
    envOverride: p.envOverride,
    modeSource: p.modeSource,
    workspaceMap: { ...p.workspaceMap },
    workspaceAudience: { ...p.workspaceAudience },
    audiences: { ...p.audiences },
    lastUsed: p.lastUsed ? { sea: p.lastUsed.sea, workspace: p.lastUsed.workspace, at: p.lastUsed.at } : null,
    staleDays: p.staleDays,
    updatedAt: p.updatedAt,
    modes: [...POLICY_MODES],
    note: '新窗口默认海：main=回主海（默认）；last-used=同一 workspace 沿用上次用过的海；workspace=按 workspaceMap。绑定超过 staleDays 天仍保留（只标 stale），不会静默回 main。',
  }
}

function lookupMap(map, key) {
  const n = normWorkspace(key)
  if (!n || !map || typeof map !== 'object') return ''
  for (const [k, v] of Object.entries(map)) {
    if (normWorkspace(k) === n) return typeof v === 'string' ? v : ''
  }
  return ''
}

export function workspaceSeaMapOf(policy, ws) { return lookupMap(policy && policy.workspaceMap, ws) }
export function workspaceAudienceOf(policy, ws) {
  return normWorkspaceAudience(lookupMap(policy && policy.workspaceAudience, ws))
}
export function seaAudienceOf(policy, sea) {
  return normAudience(lookupMap(policy && policy.audiences, sea)) || 'shared'
}

/**
 * 自动路由的受众闸：work workspace 不自动进 personal 海；personal workspace 不自动进 work 海。
 * 未标（''/shared）不拦，保持旧行为可预测。
 */
export function audienceCompatible(policy, workspace, sea) {
  const wa = workspaceAudienceOf(policy, workspace)
  const sa = seaAudienceOf(policy, sea)
  if (!wa || wa === 'shared') return true
  if (wa === 'work' && sa === 'personal') return false
  if (wa === 'personal' && sa === 'work') return false
  return true
}

/** 海是否真实存在（main 恒真）；用于避免映射到没建好的海后静默落空。 */
export function seaExists(root, sea) {
  const s = String(sea || '')
  if (!s || !isSafeSeaName(s)) return false
  if (s === 'main') return true
  try {
    const base = join(resolve(String(root || '')), 'seas', s)
    return existsSync(join(base, 'meta.json')) || existsSync(join(base, 'data.json')) || existsSync(join(base, 'identity', 'identity.json'))
  } catch { return false }
}

/**
 * 只读扫描 ~/.dsh/sessions/<workspace>/<sid>，找某个窗口的 workspace。
 * env C2_WORKSPACE / DSH_WORKSPACE 可显式覆盖（测试/脚本用）；找不到返回 ''。
 */
export function workspaceOfSession(sid, { env = process.env, home = '' } = {}) {
  const id = String(sid || '').trim()
  const override = String((env && (env.C2_WORKSPACE || env.DSH_WORKSPACE)) || '').trim()
  if (override) return override
  if (!id) return ''
  const key = String(home || HOME) + '|' + id
  const hit = WS_CACHE.get(key)
  if (hit && Date.now() - hit.at < WS_CACHE_TTL) return hit.ws
  let found = ''
  try {
    const base = join(String(home || HOME), '.dsh', 'sessions')
    for (const ent of readdirSync(base, { withFileTypes: true })) {
      if (!ent || !ent.isDirectory()) continue
      try {
        if (existsSync(join(base, ent.name, id))) { found = decodeWorkspaceName(ent.name); break }
      } catch {}
    }
  } catch {}
  if (found) WS_CACHE.set(key, { ws: found, at: Date.now() })
  return found
}

/** 当前机器上见过的 workspace 列表（只读目录名，不读会话内容）；给面板做映射下拉。 */
export function listKnownWorkspaces({ env = process.env, home = '', limit = 20, policy = null } = {}) {
  const out = []
  const seen = new Set()
  const add = (ws, at = 0) => {
    const s = String(ws || '').trim()
    if (!s || seen.has(normWorkspace(s))) return
    seen.add(normWorkspace(s))
    out.push({ workspace: s, at: Number(at) || 0 })
  }
  const override = String((env && (env.C2_WORKSPACE || env.DSH_WORKSPACE)) || '').trim()
  if (override) add(override, Date.now())
  try {
    const base = join(String(home || HOME), '.dsh', 'sessions')
    for (const ent of readdirSync(base, { withFileTypes: true })) {
      if (!ent || !ent.isDirectory()) continue
      let at = 0
      try { at = statSync(join(base, ent.name)).mtimeMs } catch {}
      add(decodeWorkspaceName(ent.name), at)
    }
  } catch {}
  if (policy) {
    for (const k of Object.keys(policy.workspaceMap || {})) add(k, 0)
    for (const k of Object.keys(policy.workspaceAudience || {})) add(k, 0)
  }
  out.sort((a, b) => b.at - a.at || a.workspace.localeCompare(b.workspace))
  return out.slice(0, Math.max(1, Math.min(80, Number(limit) || 20)))
}

/**
 * 给「没有显式绑定」的窗口算默认海（纯读；不写绑定表、不建海）。
 * 返回 { sea, source: 'workspace'|'last-used'|'main', workspace, reason, mode }。
 */
export function resolveDefaultSea({ root, sid = '', env = process.env, workspace = '', policy = null } = {}) {
  const p = policy || readPolicy(root, { env })
  const ws = String(workspace || workspaceOfSession(sid, { env }) || '')
  const base = { sea: 'main', source: 'main', workspace: ws, reason: '', mode: p.defaultMode }
  if (p.defaultMode === 'main') return { ...base, reason: 'mode-main' }
  const mapSea = lookupMap(p.workspaceMap, ws)
  if (mapSea) {
    if (!seaExists(root, mapSea)) return { ...base, reason: 'mapped-sea-missing' }
    if (!audienceCompatible(p, ws, mapSea)) return { ...base, reason: 'audience-blocked' }
    return { ...base, sea: mapSea, source: 'workspace', reason: 'workspace-map' }
  }
  if (p.defaultMode === 'workspace') return { ...base, reason: ws ? 'no-workspace-map' : 'no-workspace' }
  // last-used：只在同一个 workspace 里继承；跨 workspace 不猜（避免工作/个人/跨人串海）
  const lu = p.lastUsed
  if (!lu || !lu.sea) return { ...base, reason: 'no-last-used' }
  if (!ws || !lu.workspace || normWorkspace(ws) !== normWorkspace(lu.workspace)) return { ...base, reason: 'workspace-mismatch' }
  if (!seaExists(root, lu.sea)) return { ...base, reason: 'last-used-sea-missing' }
  if (!audienceCompatible(p, ws, lu.sea)) return { ...base, reason: 'audience-blocked' }
  return { ...base, sea: lu.sea, source: 'last-used', reason: 'same-workspace' }
}

/** 记「上次用过的海」：只在 sea/workspace 变化时落盘（不刷 at，避免每轮写文件）。 */
export function recordLastUsed(root, { sea, sid = '', workspace = '', env = process.env } = {}) {
  const s = String(sea || '').trim()
  if (!s || !isSafeSeaName(s)) return { ok: false, changed: false }
  let ws = String(workspace || '').trim()
  if (!ws) { try { ws = workspaceOfSession(sid, { env }) } catch { ws = '' } }
  try {
    let changed = false
    const next = updatePolicy(root, (cur) => {
      const lu = cur.lastUsed
      if (lu && lu.sea === s && normWorkspace(lu.workspace || '') === normWorkspace(ws)) return cur
      changed = true
      return { ...cur, lastUsed: { sea: s, sid: String(sid || '').slice(0, 80), workspace: ws.slice(0, MAX_WORKSPACE_LEN), at: Date.now() } }
    })
    return { ok: true, changed, lastUsed: next && next.lastUsed ? next.lastUsed : null }
  } catch (e) {
    return { ok: false, changed: false, error: String((e && e.message) || e).slice(0, 80) }
  }
}

/** 绑定闲置信息：at 超过 staleDays 天 → stale=true（仍保留，不静默切）。 */
export function staleInfo(at, policy, now = Date.now()) {
  const days = normStaleDays(policy && policy.staleDays)
  const t = Number(at) || 0
  if (!t) return { stale: false, ageDays: null, staleDays: days }
  const ageDays = Math.floor((Number(now) - t) / 86400000)
  return { stale: ageDays > days, ageDays, staleDays: days }
}

/** 当前窗口的解析信息（面板/体检/测试用；不写盘）。 */
export function windowResolution(root, sid = '', { env = process.env, sea = '' } = {}) {
  const id = String(sid || '').trim()
  const policy = readPolicy(root, { env })
  const ws = workspaceOfSession(id, { env })
  let bound = ''
  let boundAt = 0
  if (id) {
    try {
      const b = readJson(join(resolve(String(root || '')), 'state', 'bindings.json'), null)
      const hit = b && b.bySid && b.bySid[id]
      const raw = typeof hit === 'string' ? hit : (hit && typeof hit === 'object' ? hit.sea : '')
      if (raw && isSafeSeaName(String(raw))) { bound = String(raw); boundAt = (hit && typeof hit === 'object' && Number(hit.at)) || 0 }
    } catch {}
  }
  const envSea = String((env && (env.C2_CURRENT_SEA || env.DSH_SEA)) || '').trim()
  const out = {
    sid: id.slice(0, 80), bound, boundAt: boundAt || null, sea: 'main', source: 'main',
    workspace: ws, mode: policy.defaultMode, reason: '', audience: 'shared', workspaceAudience: '',
    seaExists: true, stale: false, ageDays: null, staleDays: policy.staleDays,
  }
  if (bound) {
    const st = staleInfo(boundAt, policy)
    return { ...out, sea: bound, source: 'binding', reason: 'binding', audience: seaAudienceOf(policy, bound), workspaceAudience: workspaceAudienceOf(policy, ws), seaExists: seaExists(root, bound), ...st }
  }
  if (envSea && isSafeSeaName(envSea)) {
    return { ...out, sea: envSea, source: 'env', reason: 'env', audience: seaAudienceOf(policy, envSea), workspaceAudience: workspaceAudienceOf(policy, ws), seaExists: seaExists(root, envSea) }
  }
  const r = resolveDefaultSea({ root, sid: id, env, workspace: ws, policy })
  const target = r.sea || 'main'
  return {
    ...out, sea: target, source: r.source, reason: r.reason || '',
    audience: seaAudienceOf(policy, target), workspaceAudience: workspaceAudienceOf(policy, ws),
    seaExists: seaExists(root, target),
  }
}

export default {
  POLICY_MODES, DEFAULT_MODE, DEFAULT_STALE_DAYS, policyPath, readPolicy, updatePolicy, setPolicy, publicPolicy,
  resolveDefaultSea, recordLastUsed, windowResolution, workspaceOfSession, listKnownWorkspaces,
  audienceCompatible, seaAudienceOf, workspaceAudienceOf, staleInfo, seaExists,
  normMode, normAudience, normWorkspaceAudience, normWorkspace, normalizePolicy,
}
