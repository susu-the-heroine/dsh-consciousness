/**
 * 识海更新 · 数据根与写锁（0.8.0 融合）
 * 单一新根：~/.dsh/consciousness（CONSCIOUSNESS_HOME 可覆盖）；旧根只读不写。
 * 只读/写入工具；不做网络、不调模型、不读 key/provider。
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync, appendFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { accentForIndex } from './fusion-palette.js'

export const SCHEMA_VERSION = 2
export const LOCK_TTL_MS = 30_000
export const HEARTBEAT_MS = 10_000
export const CORE_IDENTITY_FIELDS = Object.freeze(['name', 'aliases', 'relationship', 'address', 'boundaries', 'goals', 'projects'])
/** 新建海（createSea）仍用严格短名：小写 ASCII、≤32。 */
export const SEA_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/
/** 读/绑定已存在的海允许更宽的名字（旧海如「演示沙箱」）；长度上限与旧库 isSeaName 对齐为 64。 */
export const SEA_MAX_LEN = 64
/**
 * 安全和宽的名字判定（2026-12-28 多海迁移）：
 * - 允许中文、大写、- _ . 等普通字符；旧根里的 `演示沙箱` 可读、可绑、可切；
 * - 只挡真正的路径/文件系统危险：空、空白、`..`、`/ \ : * ? " < > |`、控制字符、首/尾点、Windows 设备名、>64；
 * - 比旧库 lib/store.js 的 isSeaName 多挡了空白和首点（旧海没有这类名字；既有测试把 'Bad Name' 当非法）。
 * - 不用于新建海的 UI 短名：createSea 仍走 SEA_RE（小写英文/数字/-/_，≤32）。
 */
export function isSafeSeaName(sea) {
  const s = String(sea == null ? '' : sea)
  if (!s || s.length > SEA_MAX_LEN) return false
  if (/\s/.test(s)) return false
  if (/[\\/:*?"<>|\x00-\x1f\x7f]/.test(s)) return false
  if (s.includes('..')) return false
  if (s.startsWith('.') || s.endsWith('.')) return false
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(s)) return false
  return true
}
export const LAYOUT = Object.freeze({
  evidence: 'seas/main',
  raw: 'seas/main/raw',
  identity: 'identity',
  ledger: 'ledger',
  turns: 'ops/turns',
  lock: 'ops/write-lock.json',
  state: 'state',
  manifest: 'manifest.json',
  proposals: 'identity/proposals.jsonl',
})

/** 旧根/旧胎里算“有数据”的胎文件（与 fusion-bootstrap 的迁移白名单同口径）。 */
export const LEGACY_ID_FILES = Object.freeze(['identity.json', 'identity.jsonl', 'persona.json', 'self.jsonl', 'narrative.jsonl', 'episodes.jsonl', 'audit.jsonl', 'personality-state.json'])

/** 克隆胎白名单（ensureSea(from) / 导出恢复同一口径）：比旧胎多带每海自己的 proposals.jsonl。 */
export const SEA_IDENTITY_FILES = Object.freeze(['identity.json', 'identity.jsonl', 'persona.json', 'self.jsonl', 'narrative.jsonl', 'episodes.jsonl', 'proposals.jsonl'])

/** 自带示例海（sample-*）：不算“老用户数据”，也不能让新根被误判成已初始化。 */
export function isSampleSea(name) {
  return /^sample-/i.test(String(name || ''))
}

export function resolveRoot(env = process.env) {
  const explicit = String(env.CONSCIOUSNESS_HOME || '').trim()
  if (explicit) return resolve(explicit)
  return join(homedir(), '.dsh', 'consciousness')
}

/**
 * 从环境变量取 HOME：Windows 优先 USERPROFILE（与 os.homedir 一致）；其它平台优先 HOME
 * （别被残留的 USERPROFILE 带到别人目录去——2026-11-20 踩过）。
 */
export function homeFromEnv(env = process.env) {
  const pick = process.platform === 'win32'
    ? (env.USERPROFILE || env.HOME)
    : (env.HOME || env.USERPROFILE)
  return String(pick || homedir())
}

/** 新根里有没有“真数据”（迁移完成 / 建过白板 / 老引擎已经写过一条）；sample-* 不算。 */
export function hasNewRootData(root) {
  const r = resolve(root)
  if (existsSync(join(r, 'seas', 'main', 'data.json'))) return true
  if (existsSync(join(r, 'identity', 'identity.json'))) return true
  try {
    return readdirSync(join(r, 'seas')).some((n) => isSafeSeaName(n) && !isSampleSea(n) && existsSync(join(r, 'seas', n, 'data.json')))
  } catch {
    return false
  }
}

/** 旧根（~/.dsh/consciousness-seas + ~/.shitai）里有没有“真”老数据；只有 sample-* 不算（按 fresh 处理）。 */
export function hasLegacyData(home) {
  const h = String(home || '')
  if (!h) return false
  const oldRoot = join(h, '.dsh', 'consciousness-seas')
  const oldId = join(h, '.shitai')
  try {
    if (readdirSync(oldRoot).some((n) => isSafeSeaName(n) && !isSampleSea(n) && existsSync(join(oldRoot, n, 'data.json')))) return true
  } catch {}
  return LEGACY_ID_FILES.some((f) => existsSync(join(oldId, f)))
}

/** 默认根路径（只拼路径，不碰文件系统）。 */
export function defaultRootPaths(home) {
  const h = String(home || homedir())
  return {
    home: h,
    newRoot: join(h, '.dsh', 'consciousness'),
    legacyRoot: join(h, '.dsh', 'consciousness-seas'),
    legacyId: join(h, '.shitai'),
    legacyBindings: join(h, '.dsh', 'consciousness-bindings.json'),
    legacyBackup: join(h, '.dsh', 'consciousness-backups'),
  }
}

/**
 * 老引擎（注入 / 写入 / 旧星图 / 检索）现在该读哪个根（2026-12-28 统一入口）。
 *
 * 顺序：
 *   1) 显式 CONSCIOUSNESS_HOME → 永远用它，不回退旧根（预览 / 沙箱 / 测试隔离）。
 *   2) 新根 ~/.dsh/consciousness 已有数据（迁移完成 / 建过白板）→ 新根。
 *   3) 新根没有、旧根有数据（还没迁 / 迁移 deferred / 迁移失败）→ 旧根
 *      （~/.dsh/consciousness-seas + ~/.shitai；绝不丢老用户数据）。
 *   4) 两边都空（全新用户，启动最早期）→ 先按旧根；autoBootstrap 建完白板后
 *      refreshActiveRoot() 会切到新根。单独 import paths.js 的空 HOME 测试因此保持旧行为。
 *
 * 返回对象：root / seasDir / backupDir / identityDir / newRoot / legacyRoot / legacyId /
 *           fallbackSeasDir（当前根找不到某片海时回退的另一个根；显式 env 为空串）/ source / usingNew / explicit / fallback。
 */
export function resolveActiveRoot(env = process.env, opts = {}) {
  const h = String(opts.home || homeFromEnv(env))
  const d = defaultRootPaths(h)
  const explicit = String(env.CONSCIOUSNESS_HOME || '').trim()
  if (explicit) {
    const r = resolve(explicit)
    return {
      source: 'env', root: r, seasDir: join(r, 'seas'), backupDir: join(r, 'backups'), identityDir: join(r, 'identity'),
      newRoot: r, legacyRoot: d.legacyRoot, legacyId: d.legacyId, home: d.home,
      fallbackSeasDir: '', usingNew: true, explicit: true, fallback: false,
    }
  }
  if (hasNewRootData(d.newRoot)) {
    return {
      source: 'new', root: d.newRoot, seasDir: join(d.newRoot, 'seas'), backupDir: join(d.newRoot, 'backups'), identityDir: join(d.newRoot, 'identity'),
      newRoot: d.newRoot, legacyRoot: d.legacyRoot, legacyId: d.legacyId, home: d.home,
      fallbackSeasDir: d.legacyRoot, usingNew: true, explicit: false, fallback: false,
    }
  }
  const legacy = hasLegacyData(h)
  return {
    source: legacy ? 'legacy' : 'empty',
    root: d.legacyRoot, seasDir: d.legacyRoot, backupDir: d.legacyBackup, identityDir: d.legacyId,
    newRoot: d.newRoot, legacyRoot: d.legacyRoot, legacyId: d.legacyId, home: d.home,
    fallbackSeasDir: join(d.newRoot, 'seas'), usingNew: false, explicit: false, fallback: true,
  }
}

/**
 * 旧胎目录（~/.shitai）里的身份件路径：新根没有胎时的只读回退源（迁移 deferred / 未迁）。
 * 只给“默认新根 + 没设 CONSCIOUSNESS_HOME”的调用方用；显式 root / 沙箱不要用（隔离）。
 */
export function fallbackIdentityPaths(env = process.env) {
  const idDir = resolveActiveRoot(env).legacyId
  return {
    dir: idDir,
    identity: join(idDir, 'identity.json'),
    persona: join(idDir, 'persona.json'),
    self: join(idDir, 'self.jsonl'),
    wants: join(idDir, 'wants.jsonl'),
  }
}

export function layout(root) {
  const r = resolve(root)
  return Object.fromEntries(Object.entries(LAYOUT).map(([k, p]) => [k, p.includes('.json') || p.includes('/') ? join(r, p) : join(r, p)]))
}

export function ensureLayout(root) {
  const r = resolve(root)
  for (const d of ['seas/main', 'seas/main/raw', 'identity', 'ledger', 'ops/turns', 'state']) mkdirSync(join(r, d), { recursive: true })
  return layout(r)
}

/**
 * 每个海独立：main 沿用旧布局（根 identity + seas/main）；其他海放在 seas/<海名>/
 * 且有自己的胎：seas/<海名>/identity/（不与 main 共用身份档）。
 */
export function layoutFor(root, sea = 'main') {
  const name = String(sea || 'main')
  if (!isSafeSeaName(name)) throw new Error('非法海名：' + name)
  if (name === 'main') return layout(root)
  const r = resolve(root)
  const base = join(r, 'seas', name)
  return {
    ...layout(root),
    evidence: base, raw: join(base, 'raw'), identity: join(base, 'identity'),
    proposals: join(base, 'identity', 'proposals.jsonl'),
  }
}

/** 建海：独立数据目录 + 独立胎。新胎默认空白（只写海名/胎名/关系），不从 main 抄人格；传 from 才复制。 */
export function ensureSea(root, sea = 'main', { from = null, name: displayName = '', relationship = '', address = '' } = {}) {
  const name = String(sea || 'main')
  if (!isSafeSeaName(name)) return null
  const r = resolve(root)
  ensureLayout(r)
  if (name === 'main') return layoutFor(r, 'main')
  const l = layoutFor(r, name)
  for (const d of [l.evidence, l.raw, l.identity]) mkdirSync(d, { recursive: true })
  try { if (!existsSync(join(l.evidence, 'meta.json'))) writeJsonAtomic(join(l.evidence, 'meta.json'), { name, createdAt: new Date().toISOString(), root: 'new' }) } catch {}
  // 2026-12-28：每个海一个固定色位（main=0 金色；新海按创建顺序领下一个 20 色盘位，落 meta.colorIndex，改名不换色）。
  try {
    const mp = join(l.evidence, 'meta.json'); const m = readJson(mp, {}) || {}
    if (!Number.isInteger(m.colorIndex)) {
      const used = new Set([0])
      try { for (const n of readdirSync(join(r, 'seas'))) { if (n === name || !isSafeSeaName(n)) continue; const mm = readJson(join(r, 'seas', n, 'meta.json'), {}); if (Number.isInteger(mm && mm.colorIndex)) used.add(mm.colorIndex) } } catch {}
      let ci = 1; while (used.has(ci)) ci++
      m.name = m.name || name; m.colorIndex = ci; m.createdAt = m.createdAt || new Date().toISOString(); writeJsonAtomic(mp, m)
    }
  } catch {}
  try {
    if (!existsSync(join(l.identity, 'identity.json'))) {
      if (from && isSafeSeaName(String(from))) {
        const src = layoutFor(r, String(from))
        // 2026-12-28：白名单补 episodes.jsonl / proposals.jsonl（原来克隆胎丢对话流水和提案箱；
        // 迁移白名单一直含 episodes.jsonl）。默认无 from 仍是空白胎，不碰 main。
        for (const f of SEA_IDENTITY_FILES) {
          const p = join(src.identity, f)
          if (existsSync(p)) writeJsonSafeCopy(p, join(l.identity, f))
        }
      } else {
        const nm = String(displayName || sea)
        writeJsonAtomic(join(l.identity, 'identity.json'), {
          version: 1, name: nm, relationship: String(relationship || ''),
          tone: { style: '', bannedWords: [], address: String(address || nm), catchphrases: [] },
          boundaries: [], goals: [], projects: [], updatedAt: new Date().toISOString(),
        })
        writeJsonAtomic(join(l.identity, 'persona.json'), { text: '', updatedAt: new Date().toISOString() })
        writeFileSync(join(l.identity, 'identity.jsonl'), '', 'utf8')
        writeFileSync(join(l.identity, 'self.jsonl'), '', 'utf8')
        writeFileSync(join(l.identity, 'narrative.jsonl'), '', 'utf8')
      }
    }
  } catch {}
  return l
}
function writeJsonSafeCopy(src, dst) {
  try { const b = readFileSync(src); mkdirSync(dirname(dst), { recursive: true }); writeFileSync(dst, b) } catch {}
}

/**
 * 列出海：main 在前，其余按名字；带卡数/胎名/版本。
 * 2026-12-28 多海：加 `metaName`（旧 meta.name || 海名；main 固定为 'main'）——克隆旧胎的旧海
 * 胎名都沿用旧胎名，主页菜单要用 metaName 区分「演示沙箱」这类旧海；新海/独立胎仍显示胎名。
 */
export function listSeas(root) {
  const r = resolve(root)
  const out = []
  const names = new Set(['main'])
  try { for (const n of readdirSync(join(r, 'seas'))) if (isSafeSeaName(n)) names.add(n) } catch {}
  const ordered = ['main', ...[...names].filter((n) => n !== 'main').sort()]
  // 老海没有 colorIndex 时：按 meta.createdAt（再按名字）补位，保证同机器上稳定；已领的位不重复。
  const pre = ordered.map((n) => {
    const l = layoutFor(r, n)
    const rawMeta = readJson(join(l.evidence, 'meta.json'), {}) || {}
    const m = n === 'main' ? { ...rawMeta, colorIndex: 0 } : rawMeta
    const metaName = n === 'main' ? 'main' : (String(rawMeta.name || '').trim() || n)
    return { n, m, ci: Number.isInteger(m.colorIndex) ? m.colorIndex : null, metaName }
  })
  const used = new Set([0]); for (const e of pre) if (e.n !== 'main' && e.ci != null && e.ci >= 1) used.add(e.ci)
  let next = 1
  for (const e of pre.filter((x) => x.n !== 'main' && x.ci == null).sort((a, b) => String(a.m.createdAt || '').localeCompare(String(b.m.createdAt || '')) || a.n.localeCompare(b.n))) { while (used.has(next)) next++; e.ci = next; used.add(next) }
  const ciOf = new Map(pre.map((e) => [e.n, e.ci == null ? 0 : e.ci]))
  const metaNameOf = new Map(pre.map((e) => [e.n, e.metaName]))
  for (const n of ordered) {
    try {
      const l = layoutFor(r, n)
      const d = readJson(join(l.evidence, 'data.json'), { points: [] }) || { points: [] }
      const id = readJson(join(l.identity, 'identity.json'), null)
      const exists = existsSync(join(l.evidence, 'data.json')) || existsSync(join(l.identity, 'identity.json')) || n === 'main'
      const accent = accentForIndex(ciOf.get(n) || 0)
      out.push({ sea: n, metaName: metaNameOf.get(n) || n, exists, cards: Array.isArray(d.points) ? d.points.length : 0, identityName: id?.name || '未写', identityVersion: id?.version || null, hasIdentity: !!id, colorIndex: accent.index, accent })
    } catch {}
  }
  return out
}

export function readJson(p, fallback = null) {
  try { return JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, '')) } catch { return fallback }
}

export function writeJsonAtomic(p, obj) {
  mkdirSync(dirname(p), { recursive: true })
  const tmp = p + '.tmp-' + process.pid + '-' + Date.now()
  writeFileSync(tmp, JSON.stringify(obj, null, 1), 'utf8')
  renameSync(tmp, p)
}

export function readJsonl(p) {
  if (!existsSync(p)) return []
  const out = []
  for (const line of readFileSync(p, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/)) {
    if (!line.trim()) continue
    try { out.push(JSON.parse(line)) } catch {}
  }
  return out
}

export function appendJsonl(p, row) {
  mkdirSync(dirname(p), { recursive: true })
  appendFileSync(p, JSON.stringify(row) + '\n', 'utf8')
}

export function isPidAlive(pid) {
  const n = Number(pid)
  if (!Number.isInteger(n) || n <= 0) return false
  try { process.kill(n, 0); return true } catch (e) { return e && e.code === 'EPERM' }
}

export function lockState(root, now = Date.now()) {
  const l = layout(root)
  const cur = readJson(l.lock, null)
  if (!cur) return { held: false, stale: false, lock: null }
  const expired = !Number.isFinite(cur.expiresAt) || cur.expiresAt <= now
  const alive = isPidAlive(cur.pid)
  return { held: !expired && alive, stale: expired || !alive, lock: cur }
}

/**
 * 数据根写锁：active 唯一；readonly 可读；抢锁需显式 takeover（由面板二次确认）。
 * 返回 {ok, mode, token, reason?}；不抛异常，便于调用方降级只读。
 */
export function acquireWriteLock(root, { pid = process.pid, clientId = 'dsh', mode = 'active', takeover = false, now = Date.now() } = {}) {
  const l = layout(root)
  ensureLayout(root)
  const cur = lockState(root, now)
  if (mode !== 'active') return { ok: true, mode: 'readonly', reason: 'requested-readonly' }
  if (cur.held && cur.lock.pid !== pid && !takeover) {
    return { ok: false, mode: 'readonly', reason: 'lock-held', holder: { pid: cur.lock.pid, clientId: cur.lock.clientId, expiresAt: cur.lock.expiresAt } }
  }
  const lock = { holder: clientId, pid, mode: 'active', acquiredAt: now, heartbeatAt: now, expiresAt: now + LOCK_TTL_MS, takeover: !!takeover && cur.held && cur.lock.pid !== pid }
  writeJsonAtomic(l.lock, lock)
  return { ok: true, mode: 'active', lock }
}

export function heartbeatWriteLock(root, { pid = process.pid, now = Date.now() } = {}) {
  const l = layout(root)
  const cur = readJson(l.lock, null)
  if (!cur || Number(cur.pid) !== Number(pid)) return { ok: false, reason: 'not-holder' }
  cur.heartbeatAt = now
  cur.expiresAt = now + LOCK_TTL_MS
  writeJsonAtomic(l.lock, cur)
  return { ok: true, lock: cur }
}

export function releaseWriteLock(root, { pid = process.pid } = {}) {
  const l = layout(root)
  const cur = readJson(l.lock, null)
  if (!cur || Number(cur.pid) !== Number(pid)) return { ok: false, reason: 'not-holder' }
  writeJsonAtomic(l.lock, { ...cur, mode: 'released', releasedAt: Date.now(), expiresAt: 0 })
  return { ok: true }
}

export function loadIdentity(root, sea = 'main') {
  const l = layoutFor(root, sea)
  const identity = readJson(join(l.identity, 'identity.json'), null)
  const persona = readJson(join(l.identity, 'persona.json'), null)
  const history = readJsonl(join(l.identity, 'identity.jsonl'))
  const selfs = readJsonl(join(l.identity, 'self.jsonl'))
  const activeSelf = [...selfs].reverse().find((s) => !s.superseded) || null
  return { identity, persona, history, selfs, activeSelf, version: identity?.version ?? null, name: identity?.name ?? null }
}

export function coreDiff(before = {}, after = {}) {
  const changed = []
  for (const k of CORE_IDENTITY_FIELDS) {
    const a = JSON.stringify(before?.[k] ?? null)
    const b = JSON.stringify(after?.[k] ?? null)
    if (a !== b) changed.push(k)
  }
  return changed
}

export function rootInfo(root) {
  const l = layout(root)
  return {
    root: resolve(root), layout: l, exists: existsSync(resolve(root)),
    lock: lockState(root),
    hasManifest: existsSync(l.manifest),
    sourceMtimes: {
      evidence: existsSync(join(l.evidence, 'data.json')) ? statSync(join(l.evidence, 'data.json')).mtimeMs : null,
      identity: existsSync(join(l.identity, 'identity.json')) ? statSync(join(l.identity, 'identity.json')).mtimeMs : null,
    },
  }
}
