/**
 * 新根 · 窗口绑定 + 多海（每个海独立海 + 独立胎）
 * 绑定表：<root>/state/bindings.json：{ v:1, bySid: { [sid]: { sea, at } } }
 * - 一个窗口绑一个海；一个海可被多个窗口认领。
 * - 没有绑定的窗口默认 main（可显式绑到别的海）。
 * - 每个海：main 沿用旧布局；其他海在 seas/<sea>/，胎在 seas/<sea>/identity/。
 * - T-P1-12（2026-12-31）：默认海可由 <root>/state/sea-policy.json 配（main / last-used / workspace），
 *   默认仍是 main；超过 30 天没动的绑定只标 stale、不再静默删除；受众规则见 sea-policy.js。
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { readJson, writeJsonAtomic, ensureLayout, ensureSea, layoutFor, listSeas, SEA_RE, isSafeSeaName } from './fusion-root.js'
import { withLock } from './statefile.js'
import { audit } from './log.js'
import {
  readPolicy, publicPolicy, setPolicy, resolveDefaultSea, recordLastUsed, staleInfo,
  windowResolution, listKnownWorkspaces, normAudience,
} from './sea-policy.js'

const BIND_RE = /^[A-Za-z0-9_.:-]{1,80}$/

export function bindingsPath(root) { return join(layoutFor(root, 'main').state, 'bindings.json') }

export function readBindings(root) {
  const p = bindingsPath(root)
  const o = readJson(p, null)
  if (o && o.bySid && typeof o.bySid === 'object') return { v: 1, bySid: o.bySid }
  return { v: 1, bySid: {} }
}

function writeBindings(root, obj) {
  try { ensureLayout(root); writeJsonAtomic(bindingsPath(root), obj); return true } catch { return false }
}

/** 只读绑定表里显式的窗口→海（不叠加策略）。 */
function explicitSeaForWindow(root, sid) {
  if (!sid) return ''
  const b = readBindings(root)
  const hit = b.bySid[String(sid)]
  const raw = typeof hit === 'string' ? hit : (hit && hit.sea)
  return raw && isSafeSeaName(String(raw)) ? String(raw) : ''
}

export function seaForWindow(root, sid) {
  if (!sid) return ''
  const ex = explicitSeaForWindow(root, sid)
  if (ex) return ex
  // T-P1-12：没绑定的窗口按策略解析（默认 main → 返回空，保持旧行为）；纯读，不落绑定。
  try {
    const r = resolveDefaultSea({ root, sid, env: process.env })
    if (r && r.sea && r.sea !== 'main') return r.sea
  } catch {}
  return ''
}

/**
 * 新窗口第一次来：没绑就按策略/默认海绑一次；返回这个窗口该用的海。
 * 默认 mode=main 时等价于旧行为（绑 defaultSea='main'）。
 */
export function ensureWindowSea(root, sid, defaultSea = 'main') {
  if (!sid) return defaultSea
  // 注意：不能用 seaForWindow 判「已绑」——它会把策略解析出的默认海也返回；
  // 这里只认绑定表里的显式绑定，否则策略默认海永远落不了表（面板看不到/解绑不了）。
  const cur = explicitSeaForWindow(root, sid)
  if (cur) {
    // 已绑窗口每轮开轮也更新「上次用过的海」（只有海/workspace 变了才落盘）
    try { recordLastUsed(root, { sea: cur, sid, env: process.env }) } catch {}
    return cur
  }
  let target = defaultSea
  let info = null
  try {
    const pol = readPolicy(root)
    if (pol.defaultMode !== 'main') {
      info = resolveDefaultSea({ root, sid, env: process.env, policy: pol })
      if (info && info.sea && info.sea !== 'main') target = info.sea
    }
  } catch {}
  const r = bindWindow(root, target, sid)
  if (info && info.sea === 'main' && info.reason && !['mode-main', 'no-last-used', 'no-workspace-map', 'no-workspace', 'mapped-sea-missing'].includes(info.reason)) {
    try { audit('window-default-main', { sid: String(sid).slice(0, 24), reason: info.reason, workspace: info.workspace || '', via: 'ensureWindowSea' }) } catch {}
  }
  return r.ok ? r.sea : target
}

export function bindWindow(root, sea, sid, { env = process.env, workspace = '' } = {}) {
  const s = String(sid || '').trim(); const seaName = String(sea || 'main')
  if (!BIND_RE.test(s)) return { ok: false, error: '非法窗口 id' }
  // 绑定/读取已有的海允许中文、大写等安全名字（旧海如「演示沙箱」）；新建海仍走 createSea 的严格短名。
  if (!isSafeSeaName(seaName)) return { ok: false, error: '非法海名（≤64，不含空白、..、/ \\ : * ? " < > | 与控制字符）' }
  ensureSea(root, seaName)
  // 2026-12-28 全修 C2：与 session.bindSession 共用同一把文件锁（同一 bindings.json），单写；
  // 锁内重读再改，避免两个窗口/两条入口同时读改写互相盖掉。
  return withLock(bindingsPath(root), () => {
    const b = readBindings(root)
    b.bySid[s] = { sea: seaName, at: Date.now() }
    // T-P1-12：不再按 90 天静默删记录（老窗口回来不会悄悄回 main）；超 30 天只标 stale。
    if (!writeBindings(root, b)) return { ok: false, error: '绑定表写入失败' }
    let lastUsed = null
    try { lastUsed = recordLastUsed(root, { sea: seaName, sid: s, workspace, env }) } catch {}
    return { ok: true, sid: s, sea: seaName, ...(lastUsed && lastUsed.changed ? { lastUsed: true } : {}) }
  }, { waitMs: 2000 })
}

export function unbindWindow(root, sid) {
  const s = String(sid || '').trim()
  if (!s) return { ok: false, error: '缺窗口 id' }
  return withLock(bindingsPath(root), () => {
    const b = readBindings(root)
    if (!b.bySid[s]) return { ok: true, sid: s, removed: false }
    delete b.bySid[s]
    if (!writeBindings(root, b)) return { ok: false, error: '绑定表写入失败' }
    return { ok: true, sid: s, removed: true }
  }, { waitMs: 2000 })
}

export function windowsOfSea(root, sea) {
  const b = readBindings(root)
  return Object.entries(b.bySid).filter(([, v]) => v && v.sea === String(sea)).map(([sid, v]) => ({ sid, at: v.at || null }))
}

export function listBindings(root) {
  const b = readBindings(root)
  let pol = null
  try { pol = readPolicy(root) } catch {}
  return Object.entries(b.bySid).map(([sid, v]) => {
    const sea = typeof v === 'string' ? v : (v && v.sea) || ''
    const at = (v && typeof v === 'object' && Number(v.at)) || null
    const st = staleInfo(at, pol)
    return { sid, sea, at, stale: st.stale, ageDays: st.ageDays, staleDays: st.staleDays }
  }).sort((a, b2) => Number(b2.at || 0) - Number(a.at || 0))
}

/** 海列表 + 每个海的窗口数；给面板/接口用。 */
export function seasWithWindows(root) {
  return listSeas(root).map((s) => ({ ...s, windows: windowsOfSea(root, s.sea).length }))
}

/** 新建一个海 + 独立胎（新胎空白起步：胎名/关系/称呼；传 from 才复制）；已存在则直接返回。 */
export function createSea(root, sea, { from = null, name = '', relationship = '', address = '', audience = '' } = {}) {
  const seaName = String(sea || '').trim()
  if (!SEA_RE.test(seaName)) return { ok: false, error: '非法海名（小写字母/数字/-/_，≤32）' }
  const existed = existsSync(join(layoutFor(root, seaName).evidence, 'data.json')) || existsSync(join(layoutFor(root, seaName).identity, 'identity.json'))
  const l = ensureSea(root, seaName, { from, name, relationship, address })
  if (!l) return { ok: false, error: '建海失败' }
  // T-P1-12：建海可选带受众标签（personal / work / shared），只影响自动路由，不拦手动绑定。
  const aud = normAudience(audience)
  if (aud) {
    try {
      const cur = readPolicy(root)
      setPolicy(root, { audiences: { ...(cur.audiences || {}), [seaName]: aud } })
    } catch {}
  }
  return { ok: true, sea: seaName, existed, layout: l, ...(aud ? { audience: aud } : {}) }
}

/**
 * 面板/接口用：绑定表 + 默认策略 + 当前窗口解析（不写盘）。
 * 当前海可见、stale 可见、workspace 列表给 UI 做映射下拉。
 */
export function panelBindingsPayload(root, { sea = 'main', sid = '', env = process.env } = {}) {
  let policy = null
  let resolution = null
  let workspaces = []
  try { policy = publicPolicy(root, { env }) } catch {}
  try { if (sid) resolution = windowResolution(root, sid, { env, sea }) } catch {}
  try {
    const raw = readPolicy(root, { env })
    workspaces = listKnownWorkspaces({ env, policy: raw })
  } catch {}
  return {
    ok: true,
    sea: String(sea || 'main'),
    bindings: listBindings(root),
    policy,
    resolution,
    workspaces,
  }
}

export { windowResolution, publicPolicy, resolveDefaultSea, readPolicy, setPolicy }
