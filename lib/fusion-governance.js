/**
 * 识海更新 · 每海每日衰减 / 情绪回落 tick（governance）
 * ====================================================
 * 2026-12-28 P0-4：把旧识胎 daemon 的每日 decayTick 语义搬进新根，按海独立：
 *   - 记忆强度：每卡 strength *= 0.97；每卡 8% 概率 refresh（*= 1.6）；下限 1（旧 memorydecay.mjs）
 *   - 情绪回落：每卡 arousal *= (1 - 0.3)，夹在 [0, 10]（旧 emotionlaw.mjs）
 *   - 一天最多一次（24h）；force 才强跑；写前备份；状态落新根
 *
 * 位置（全部在新根内，按海分开，不碰旧根）：
 *   <root>/seas/<sea>/data.json                     该海记忆卡（main 也是 seas/main/data.json）
 *   <root>/seas/<sea>/data.json.decay_<stamp>.bak   写前备份（与旧 daemon 同名规则）
 *   <root>/state/governance/<sea>.json              该海治理状态（at / decayed / emotion / backup …）
 *   <root>/state/decay-tick.json                    main 的兼容镜像（旧文件名；审计/迁移都认它）
 *
 * 旧状态迁移：
 *   旧 daemon 状态在 ~/.shitai/decay-tick.json（{at, decayed, backup}），数据在旧根 main/data.json。
 *   旧 tick 只覆盖 main，所以默认只把旧状态迁给 main；迁移只读旧根、不写旧根。
 *   调用方显式传 legacyRoot / legacyStatePath；不传就不读旧根（不默认碰 live）。
 *   迁移只搬“上次衰减时间”（及 decayed/backup 供对账），不会在迁移时改任何记忆数据。
 *   若旧状态在 24h 内，迁移后立刻 tick 会幂等跳过（防同日双衰减）；旧状态已超 24h 则补跑一次。
 *
 * 边界：纯本地同步 IO；不调模型、不联网、不读密钥/provider/租约/心跳；root 必须显式传；
 *       不抢 fusion-root 的 ops/write-lock（只写自己的 data/state/backup）。
 */
import {
  existsSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { isSafeSeaName, layoutFor, writeJsonAtomic } from './fusion-root.js'
import { splitLegacyRecall, importEventsFromLogs, saveImportState } from './signals.js'

export const DECAY_RATE = 0.97
export const REFRESH_FACTOR = 1.6
export const REFRESH_PROB = 0.08
// T-P2-05：tick 默认改为“纯衰减”（0.97/日），refresh 只记访问热度（refreshCount/lastRefreshAt），不再给 strength 乘 1.6。
// 这样每日 strength 期望从 0.97×((1-0.08)+0.08×1.6)=1.01656/日（正漂移）回到 0.97/日；
// 冻结 hard32 回放：current / pure 两臂 target coverage 都是 63/69（0pp 掉幅，见 experiments/t2-05-signals/out/tick-replay.json）。
// 回退：C2_TICK_MODE=current 恢复旧口径（strength 仍 *1.6，refresh 仍只写 refreshCount）。
export const EMOTION_KAPPA = 0.3
export const MIN_STRENGTH = 1
export const EMOTION_MAX = 10
export const TICK_INTERVAL_MS = 24 * 60 * 60 * 1000
export const GOVERNANCE_DIR_REL = 'state/governance'
export const STATE_FILE_REL = 'state/governance/<sea>.json'
export const DECAY_TICK_MIRROR_REL = 'state/decay-tick.json'
export const LEGACY_STATE_FILENAME = 'decay-tick.json'
export const DEFAULT_PARAMS = Object.freeze({
  decay: DECAY_RATE, refresh: REFRESH_FACTOR, refreshProb: REFRESH_PROB, kappa: EMOTION_KAPPA,
})
export const TICK_MODE_DEFAULT = 'pure'
/** tick 的 strength 口径：pure=只衰减（默认，0.97/日）；current=旧口径（refresh *1.6，期望 1.01656/日）。 */
export function resolveTickMode(opt = {}) {
  const raw = String((opt && opt.mode) || process.env.C2_TICK_MODE || TICK_MODE_DEFAULT).toLowerCase()
  return raw === 'current' ? 'current' : 'pure'
}

/** 旧根 decay-tick.json 的候选位置（相对 legacyRoot；显式传 legacyStatePath 时优先）。 */
const LEGACY_CANDIDATES = [
  'decay-tick.json',
  'state/decay-tick.json',
  'main/decay-tick.json',
  '.shitai/decay-tick.json',
  'consciousness-seas/decay-tick.json',
  'consciousness-seas/main/decay-tick.json',
]

function errText(e) {
  return String((e && e.message) || e || 'unknown')
}

/** 时间输入（毫秒数 / 秒数 / ISO / Date）→ 毫秒；坏输入给 NaN。 */
export function toMs(v) {
  if (v instanceof Date) return v.getTime()
  if (typeof v === 'number') return Number.isFinite(v) ? (v > 0 && v < 1e11 ? v * 1000 : v) : NaN
  const s = String(v == null ? '' : v).trim()
  if (!s) return NaN
  const n = Number(s)
  if (Number.isFinite(n)) return n > 0 && n < 1e11 ? n * 1000 : n
  const t = Date.parse(s)
  return Number.isFinite(t) ? t : NaN
}

function normalizeNow(now) {
  if (now === undefined || now === null) return Date.now()
  return toMs(now)
}

function checkRootSea(root, sea) {
  const r = String(root == null ? '' : root).trim()
  if (!r) return { ok: false, error: '缺 root：必须显式传新根（拒绝默认写 live 根）' }
  const s = String(sea == null || sea === '' ? 'main' : sea)
  if (!isSafeSeaName(s)) return { ok: false, error: '非法海名：' + s + '（≤64，不含空白、..、/ \\ : * ? " < > | 与控制字符）' }
  return { ok: true, root: resolve(r), sea: s }
}

function paramError(name, val, why) {
  throw new RangeError('governance 参数域拒绝：' + name + '=' + String(val) + '（' + why + '）')
}

/** 参数归一化 + 域校验（照旧 memorydecay/emotionlaw 的参数域）。 */
export function normalizeParams(input = {}) {
  const decay = input.decay === undefined ? DECAY_RATE : Number(input.decay)
  const refresh = input.refresh === undefined ? REFRESH_FACTOR : Number(input.refresh)
  const refreshProb = input.refreshProb === undefined ? REFRESH_PROB : Number(input.refreshProb)
  const kappa = input.kappa === undefined ? EMOTION_KAPPA : Number(input.kappa)
  if (!Number.isFinite(decay) || decay < 0 || decay > 1) paramError('decay', input.decay, '∈ [0,1]')
  if (!Number.isFinite(refresh) || refresh < 1) paramError('refresh', input.refresh, '≥ 1')
  if (!Number.isFinite(refreshProb) || refreshProb < 0 || refreshProb > 1) paramError('refreshProb', input.refreshProb, '∈ [0,1]')
  if (!Number.isFinite(kappa) || kappa < 0 || kappa > 1) paramError('kappa', input.kappa, '∈ [0,1]')
  return { decay, refresh, refreshProb, kappa }
}

/**
 * 每日记忆衰减（旧 memorydecay.mjs applyDecayTick 的等价实现，纯函数、不改原对象）。
 * strength: p.strength（没有就 p.s0，再没有 1）→ * decay →（仅 mode='current' 时）命中刷新 * refresh → 下限 1。
 * T-P2-05：默认 mode='pure'（纯衰减 0.97/日）；refresh 只写 `refreshCount` / `lastRefreshAt`（访问热度），
 * **不再改 recallCount**（旧值混了命中+刷新），也默认不再抬 strength（C2_TICK_MODE=current 可回退旧口径）；
 * 旧 recallCount 迁到 `legacyRecallCount`、recallCount 只留 confirmed 次数（C2_SIGNAL_SPLIT=0 可关）。
 * decayTickedAt: 本次 now（毫秒）。
 * @param {object[]} points
 * @param {{decay?:number, refresh?:number, refreshProb?:number, rnd?:Function, now?:number|string|Date}} [opt]
 */
export function applyDecayTick(points, opt = {}) {
  if (!Array.isArray(points)) throw new TypeError('points 必须是数组')
  const { decay, refresh, refreshProb } = normalizeParams(opt)
  const mode = resolveTickMode(opt)
  const rnd = typeof opt.rnd === 'function' ? opt.rnd : Math.random
  const nowMs = normalizeNow(opt.now)
  if (!Number.isFinite(nowMs)) throw new RangeError('now 非法（要毫秒/ISO/Date）')
  return points.map((p) => {
    if (!p || typeof p !== 'object' || Array.isArray(p)) return p
    let s = (typeof p.strength === 'number' && Number.isFinite(p.strength)) ? p.strength : (p.s0 ?? 1)
    if (!Number.isFinite(s)) s = 1
    s = s * decay
    const hit = rnd() < refreshProb
    if (hit && mode === 'current') s = s * refresh
    if (s < MIN_STRENGTH) s = MIN_STRENGTH
    const next = {
      ...p,
      strength: s,
      refreshCount: (Number(p.refreshCount) || 0) + (hit ? 1 : 0),
      ...(hit ? { lastRefreshAt: nowMs } : {}),
      decayTickedAt: nowMs,
    }
    splitLegacyRecall(next, { now: nowMs })
    return next
  })
}

/**
 * 每日情绪回落（旧 emotionlaw.mjs emotionTick 的等价实现，纯函数、不改原对象）。
 * arousal: 数值（没有按 0）→ * (1 - kappa)，夹在 [0, 10]。
 */
export function emotionTick(points, opt = {}) {
  if (!Array.isArray(points)) throw new TypeError('points 必须是数组')
  const { kappa } = normalizeParams(opt)
  return points.map((p) => {
    if (!p || typeof p !== 'object' || Array.isArray(p)) return p
    const a = typeof p.arousal === 'number' && Number.isFinite(p.arousal) ? p.arousal : 0
    return { ...p, arousal: Math.max(0, Math.min(EMOTION_MAX, a * (1 - kappa))) }
  })
}

/** 该海治理文件位置（纯路径，不建目录、不读文件）。参数非法返回 null。 */
export function governancePaths(root, sea = 'main') {
  const c = checkRootSea(root, sea)
  if (!c.ok) return null
  try {
    const l = layoutFor(c.root, c.sea)
    const dir = join(c.root, 'state', 'governance')
    return {
      root: c.root,
      sea: c.sea,
      dir,
      state: join(dir, c.sea + '.json'),
      mirror: c.sea === 'main' ? join(c.root, 'state', 'decay-tick.json') : null,
      data: join(l.evidence, 'data.json'),
      backupDir: l.evidence,
    }
  } catch { return null }
}

/** 读该海 canonical 状态文件（原始解析结果；不读镜像）。 */
function readCanonical(root, sea) {
  const p = governancePaths(root, sea)
  if (!p) return { exists: false, corrupt: false, state: null, path: null }
  if (!existsSync(p.state)) return { exists: false, corrupt: false, state: null, path: p.state }
  try {
    const raw = JSON.parse(readFileSync(p.state, 'utf8').replace(/^\uFEFF/, ''))
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { exists: true, corrupt: true, state: null, path: p.state }
    return { exists: true, corrupt: false, state: raw, path: p.state }
  } catch {
    return { exists: true, corrupt: true, state: null, path: p.state }
  }
}

/**
 * 读该海治理状态：canonical 优先；main 在 canonical 缺失时读 state/decay-tick.json 兼容镜像。
 * @returns {object|null}
 */
export function readGovernanceState(root, sea = 'main') {
  const c = checkRootSea(root, sea)
  if (!c.ok) return null
  const p = governancePaths(c.root, c.sea)
  if (!p) return null
  const can = readCanonical(c.root, c.sea)
  if (can.state) return can.state
  if (p.mirror && existsSync(p.mirror)) {
    try {
      const raw = JSON.parse(readFileSync(p.mirror, 'utf8').replace(/^\uFEFF/, ''))
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw
    } catch {}
  }
  return null
}

/** 内部：读状态并保留“文件坏了”的痕迹，避免坏状态被当成没跑过而重复衰减。 */
function readStateRecord(root, sea) {
  const p = governancePaths(root, sea)
  if (!p) return { exists: false, corrupt: false, state: null, path: null, mirror: null }
  const can = readCanonical(root, sea)
  if (can.corrupt) return { ...can, mirror: p.mirror }
  if (can.state) return { ...can, mirror: p.mirror }
  if (p.mirror && existsSync(p.mirror)) {
    try {
      const raw = JSON.parse(readFileSync(p.mirror, 'utf8').replace(/^\uFEFF/, ''))
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        return { exists: true, corrupt: false, state: raw, path: p.mirror, mirror: p.mirror }
      }
      return { exists: true, corrupt: true, state: null, path: p.mirror, mirror: p.mirror }
    } catch {
      return { exists: true, corrupt: true, state: null, path: p.mirror, mirror: p.mirror }
    }
  }
  return { exists: false, corrupt: false, state: null, path: p.state, mirror: p.mirror }
}

function stateAtMs(state) {
  if (!state || typeof state !== 'object') return NaN
  const v = state.at != null ? state.at : (state.atMs != null ? state.atMs : state.atIso)
  return toMs(v)
}

/** 写该海状态（canonical + main 兼容镜像）。返回 {path, mirror, state}。 */
export function writeGovernanceState(root, sea, state) {
  const p = governancePaths(root, sea)
  if (!p) throw new Error('治理路径解析失败')
  writeJsonAtomic(p.state, state)
  if (p.mirror) writeJsonAtomic(p.mirror, state)
  return { path: p.state, mirror: p.mirror, state }
}

/**
 * 找旧 decay-tick.json（只读）。legacyStatePath 可为文件或目录；legacyRoot 可为旧 home/.shitai/旧数据根。
 * @returns {{file:string, state:object, at:number}|null}
 */
export function findLegacyDecayState({ legacyRoot, legacyStatePath } = {}) {
  const candidates = []
  if (legacyStatePath) {
    const p = resolve(String(legacyStatePath))
    try {
      if (existsSync(p) && statSync(p).isFile()) candidates.push(p)
      else if (existsSync(p) && statSync(p).isDirectory()) {
        for (const rel of [LEGACY_STATE_FILENAME, 'state/' + LEGACY_STATE_FILENAME]) candidates.push(join(p, rel))
      }
    } catch {}
  }
  if (legacyRoot) {
    const r = resolve(String(legacyRoot))
    try {
      if (existsSync(r) && statSync(r).isFile()) candidates.push(r)
      else if (existsSync(r) && statSync(r).isDirectory()) for (const rel of LEGACY_CANDIDATES) candidates.push(join(r, rel))
    } catch {}
  }
  const seen = new Set()
  for (const file of candidates) {
    const key = file.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    if (!existsSync(file)) continue
    try {
      const state = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
      if (!state || typeof state !== 'object' || Array.isArray(state)) continue
      const at = stateAtMs(state)
      if (!Number.isFinite(at)) continue
      return { file, state, at }
    } catch {}
  }
  return null
}

/**
 * 把旧 decay-tick.json 的状态（上次衰减时间 / decayed / backup）带进新根。
 * 只读旧根；只写新根 state/governance/<sea>.json（main 另写 state/decay-tick.json 镜像）。
 * 新根已有不早于旧状态的状态时保留新根（不会用旧时间盖新时间），除非 force:true。
 * write:false 只算不写（dry-run）。
 * @returns {{ok:boolean, migrated?:boolean, wouldMigrate?:boolean, dryRun?:boolean, reason?:string,
 *   state?:object, statePath?:string, mirrorPath?:string|null, legacy?:object, error?:string}}
 */
export function migrateLegacyDecayState(input = {}) {
  const { root, sea = 'main', legacyRoot, legacyStatePath, now, write = true, force = false } = input || {}
  const c = checkRootSea(root, sea)
  if (!c.ok) return { ok: false, error: c.error }
  const r = c.root
  const s = c.sea
  const nowMs = normalizeNow(now)
  if (!Number.isFinite(nowMs)) return { ok: false, error: 'now 非法（要毫秒/ISO/Date）' }
  try {
    if (!existsSync(r)) return { ok: false, error: '新根不存在：' + r }
    if (!legacyRoot && !legacyStatePath) return { ok: false, error: '缺 legacyRoot / legacyStatePath：不默认猜旧根' }
    const seg = findLegacyDecayState({ legacyRoot, legacyStatePath })
    if (!seg) {
      return { ok: false, error: '找不到旧 decay-tick.json（legacyRoot=' + String(legacyRoot || '') + (legacyStatePath ? ' legacyStatePath=' + String(legacyStatePath) : '') + '）' }
    }
    const paths = governancePaths(r, s)
    if (!paths) return { ok: false, error: '治理路径解析失败' }
    const legacyState = seg.state
    const legacyAt = seg.at
    const ex = readStateRecord(r, s)
    const exAt = stateAtMs(ex.state)
    const legacyInfo = {
      file: seg.file,
      at: legacyAt,
      atIso: new Date(legacyAt).toISOString(),
      decayed: Number.isFinite(Number(legacyState.decayed)) ? Number(legacyState.decayed) : 0,
      backup: legacyState.backup != null ? String(legacyState.backup) : null,
    }
    if (ex.state && Number.isFinite(exAt) && exAt >= legacyAt && !force) {
      return {
        ok: true, migrated: false, wouldMigrate: false, dryRun: !write, reason: 'new-state-exists',
        state: ex.state, statePath: paths.state, mirrorPath: paths.mirror, legacy: legacyInfo,
      }
    }
    if (ex.corrupt) {
      return { ok: false, error: '新根治理状态损坏：' + String(ex.path || paths.state) + '（拒绝用旧状态覆盖；先人工检查）' }
    }
    const next = {
      at: legacyAt,
      atIso: new Date(legacyAt).toISOString(),
      sea: s,
      decayed: legacyInfo.decayed,
      emotion: Number.isFinite(Number(legacyState.emotion)) ? Number(legacyState.emotion) : 0,
      backup: legacyInfo.backup,
      source: 'legacy-migrated',
      migratedFrom: seg.file,
      migratedAt: new Date(nowMs).toISOString(),
    }
    if (!write) {
      return {
        ok: true, migrated: false, wouldMigrate: true, dryRun: true, reason: 'would-migrate',
        state: next, statePath: paths.state, mirrorPath: paths.mirror, legacy: legacyInfo,
      }
    }
    writeGovernanceState(r, s, next)
    return {
      ok: true, migrated: true, wouldMigrate: false, dryRun: false, reason: 'migrated',
      state: next, statePath: paths.state, mirrorPath: paths.mirror, legacy: legacyInfo,
    }
  } catch (e) {
    return { ok: false, error: errText(e) }
  }
}

function uniqueBackupPath(dataPath, stamp) {
  const base = dataPath + '.decay_' + stamp + '.bak'
  if (!existsSync(base)) return base
  for (let i = 2; i < 100; i++) {
    const p = base + '.' + i
    if (!existsSync(p)) return p
  }
  return base + '.' + Date.now()
}

function writeDataAtomic(dataPath, data) {
  const tmp = dataPath + '.decay-tmp-' + process.pid + '-' + Date.now()
  try {
    writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8')
    renameSync(tmp, dataPath)
  } catch (e) {
    try { if (existsSync(tmp)) unlinkSync(tmp) } catch {}
    throw e
  }
}

function countChanges(before, after) {
  let strength = 0
  let arousal = 0
  let recall = 0
  const n = Math.min(before.length, after.length)
  for (let i = 0; i < n; i++) {
    const b = before[i]
    const a = after[i]
    if (!b || typeof b !== 'object' || !a || typeof a !== 'object') continue
    if (b.strength !== a.strength) strength++
    const ba = typeof b.arousal === 'number' && Number.isFinite(b.arousal) ? b.arousal : 0
    if (ba !== a.arousal) arousal++
    const rfChanged = (Number(b.refreshCount) || 0) !== (Number(a.refreshCount) || 0)
    // T-P2-05：`recall` 只数“本轮 refresh 命中 / confirmed 变化”，不把旧 recallCount→legacyRecallCount 的迁移算成“被想起”。
    const cfChanged = (Number(b.confirmedCount) || 0) !== (Number(a.confirmedCount) || 0)
    if (rfChanged || cfChanged) recall++
  }
  return { strength, arousal, recall }
}

function sampleOf(before, after) {
  const i = before.findIndex((p) => p && typeof p === 'object' && !Array.isArray(p))
  if (i < 0) return null
  const b = before[i]
  const a = after[i] || {}
  return {
    id: b.id == null ? null : b.id,
    strengthBefore: b.strength == null ? null : b.strength,
    strengthAfter: a.strength == null ? null : a.strength,
    arousalBefore: b.arousal == null ? null : b.arousal,
    arousalAfter: a.arousal == null ? null : a.arousal,
    recallCountBefore: Number(b.recallCount) || 0,
    recallCountAfter: Number(a.recallCount) || 0,
    refreshCountBefore: Number(b.refreshCount) || 0,
    refreshCountAfter: Number(a.refreshCount) || 0,
  }
}

/** 只读状态/是否到点（给 preflight/面板/测试看；不创建任何文件）。 */
export function governanceStatus(input = {}) {
  const { root, sea = 'main', now } = input || {}
  const c = checkRootSea(root, sea)
  if (!c.ok) return { ok: false, error: c.error }
  const r = c.root
  const s = c.sea
  const nowMs = normalizeNow(now)
  if (!Number.isFinite(nowMs)) return { ok: false, error: 'now 非法（要毫秒/ISO/Date）' }
  try {
    const paths = governancePaths(r, s)
    const rec = readStateRecord(r, s)
    const lastAt = stateAtMs(rec.state)
    const lastIso = Number.isFinite(lastAt) ? new Date(lastAt).toISOString() : null
    const nextAt = Number.isFinite(lastAt) ? lastAt + TICK_INTERVAL_MS : null
    let dataExists = false
    try { dataExists = !!(paths && existsSync(paths.data)) } catch {}
    return {
      ok: true,
      root: r, sea: s, now: new Date(nowMs).toISOString(),
      exists: !!rec.exists, corrupt: !!rec.corrupt,
      state: rec.state || null,
      statePath: paths ? paths.state : null,
      mirrorPath: paths ? paths.mirror : null,
      dataPath: paths ? paths.data : null,
      dataExists,
      lastAt: lastIso, lastAtMs: Number.isFinite(lastAt) ? lastAt : null,
      nextAt: nextAt == null ? null : new Date(nextAt).toISOString(),
      due: !rec.state || !Number.isFinite(lastAt) ? true : (nowMs - lastAt >= TICK_INTERVAL_MS),
      intervalMs: TICK_INTERVAL_MS,
      params: { ...DEFAULT_PARAMS },
    }
  } catch (e) {
    return { ok: false, error: errText(e) }
  }
}

/**
 * 一次治理 tick（每海独立、幂等：24h 内最多一次；force 才强跑）。
 *
 * @param {object} input
 * @param {string} input.root                 新根（必填；不默认 live）
 * @param {string} [input.sea='main']         海名
 * @param {number|string|Date} [input.now]    本次时间（默认 Date.now）
 * @param {boolean} [input.force=false]       无视 24h 状态强跑一次
 * @param {boolean} [input.dryRun=false]      只算不写（不备份、不改 data、不写 state）
 * @param {Function} [input.rnd]              [0,1) 随机源（测试注入；默认 Math.random）
 * @param {string} [input.legacyRoot]         旧根（含 decay-tick.json）；默认只给 main 自动迁移
 * @param {string} [input.legacyStatePath]    旧 decay-tick.json 文件/目录（显式给定时可用于指定海）
 * @param {boolean} [input.allowNoLegacy=false] 旧状态找不到时也允许首跑（显式确认）
 * @param {object} [input.params]             {decay, refresh, refreshProb, kappa} 覆盖（测试/调参）
 * @returns {object} 含 {ok, at, atMs, ran, idempotent, skipped?, decayed, emotion, changed, backup, state, ...}
 */
export function tickGovernance(input = {}) {
  const {
    root, sea = 'main', now, force = false, dryRun = false, rnd,
    legacyRoot, legacyStatePath, allowNoLegacy = false, params: paramIn, mode: modeIn,
  } = input || {}
  const c = checkRootSea(root, sea)
  if (!c.ok) return { ok: false, error: c.error }
  const r = c.root
  const s = c.sea
  const nowMs = normalizeNow(now)
  if (!Number.isFinite(nowMs)) return { ok: false, error: 'now 非法（要毫秒/ISO/Date）' }
  const atIso = new Date(nowMs).toISOString()
  try {
    let params
    try { params = normalizeParams(paramIn || {}) } catch (e) { return { ok: false, error: errText(e) } }
    if (!existsSync(r)) return { ok: false, error: '新根不存在：' + r + '（拒绝新建 live 根）' }
    if (s !== 'main' && !existsSync(join(r, 'seas', s))) return { ok: false, error: '海不存在：' + s + '（先 ensureSea 建海）' }
    const paths = governancePaths(r, s)
    if (!paths) return { ok: false, error: '治理路径解析失败' }

    // ---- 旧 decay-tick.json 迁移（只读旧根；只写新根；仅显式要求时）----
    // 旧 daemon 的 tick 只覆盖 main，所以 legacyRoot 默认只作用于 main；
    // 显式 legacyStatePath 时可指定给某个海。
    const legacyApplies = !!(legacyStatePath || (legacyRoot && s === 'main'))
    let legacyMigrated = null
    let legacyError = null
    let stateRec = readStateRecord(r, s)
    if (legacyApplies) {
      const seg = findLegacyDecayState({ legacyRoot, legacyStatePath })
      if (!seg) {
        // 旧状态找不到：已有新状态就继续（迁过一次后旧文件不在了也能跑）；
        // 新根还没状态时拒绝直接衰减，除非显式 allowNoLegacy（首跑）。
        if (!stateRec.state && !allowNoLegacy) {
          return {
            ok: false,
            error: '找不到旧 decay-tick.json（legacyRoot=' + String(legacyRoot || '') + (legacyStatePath ? ' legacyStatePath=' + String(legacyStatePath) : '') + '）；拒绝在未确认旧 tick 状态时衰减。首次运行请显式 allowNoLegacy / --first-run。',
          }
        }
        legacyError = 'legacy-state-not-found'
      } else {
        const mig = migrateLegacyDecayState({
          root: r, sea: s, legacyRoot, legacyStatePath, now: nowMs, write: !dryRun,
        })
        if (!mig.ok) return { ok: false, error: mig.error || '旧 decay-tick.json 迁移失败' }
        legacyMigrated = mig
        if (dryRun && mig.wouldMigrate && mig.state) {
          // dry-run 不落盘，但幂等判断要按“迁移后会有的状态”来算，免得报成该跑。
          stateRec = { exists: true, corrupt: false, state: mig.state, path: paths.state, mirror: paths.mirror }
        } else {
          stateRec = readStateRecord(r, s)
        }
      }
    }

    // ---- 状态检查：损坏就停手（绝不把坏状态当“没跑过”重复衰减）----
    if (stateRec.corrupt) {
      return { ok: false, error: '治理状态损坏：' + String(stateRec.path || paths.state) + '（先人工检查，拒绝重复衰减）' }
    }
    const lastAt = stateAtMs(stateRec.state)
    const hasState = !!(stateRec.state && Number.isFinite(lastAt))
    if (hasState && !force) {
      const since = nowMs - lastAt
      if (since < TICK_INTERVAL_MS) {
        return {
          ok: true, root: r, sea: s, at: atIso, atMs: nowMs,
          ran: false, idempotent: true, dryRun: !!dryRun, forced: false,
          reason: since < 0 ? 'state-in-future' : 'within-24h',
          decayed: 0, emotion: 0, changed: { strength: 0, arousal: 0, recall: 0 },
          lastAt: new Date(lastAt).toISOString(), lastAtMs: lastAt,
          nextAt: new Date(lastAt + TICK_INTERVAL_MS).toISOString(),
          backup: null,
          state: stateRec.state, statePath: paths.state, mirrorPath: paths.mirror,
          params, legacyMigrated, legacyError,
          stateBefore: stateRec.state,
        }
      }
    }

    // ---- 读数据 ----
    if (!existsSync(paths.data)) {
      return {
        ok: true, root: r, sea: s, at: atIso, atMs: nowMs,
        ran: false, idempotent: false, skipped: true, reason: 'no-data', dryRun: !!dryRun,
        decayed: 0, emotion: 0, changed: { strength: 0, arousal: 0, recall: 0 },
        dataPath: paths.data, state: stateRec.state || null, statePath: paths.state, mirrorPath: paths.mirror,
        params, legacyMigrated, legacyError,
      }
    }
    const rawBuf = readFileSync(paths.data)
    let data
    try {
      data = JSON.parse(rawBuf.toString('utf8').replace(/^\uFEFF/, ''))
    } catch (e) {
      return { ok: false, error: 'data.json 解析失败：' + errText(e) }
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return { ok: false, error: 'data.json 不是对象：' + paths.data }
    }
    const pts = Array.isArray(data.points) ? data.points : []
    if (!pts.length) {
      return {
        ok: true, root: r, sea: s, at: atIso, atMs: nowMs,
        ran: false, idempotent: false, skipped: true, reason: 'no-points', dryRun: !!dryRun,
        decayed: 0, emotion: 0, changed: { strength: 0, arousal: 0, recall: 0 },
        dataPath: paths.data, state: stateRec.state || null, statePath: paths.state, mirrorPath: paths.mirror,
        params, legacyMigrated, legacyError,
      }
    }

    // ---- 算（纯函数；rnd 可注入，测试确定性）----
    const tickMode = resolveTickMode({ mode: modeIn })
    const decayedPts = applyDecayTick(pts, {
      decay: params.decay, refresh: params.refresh, refreshProb: params.refreshProb, rnd, now: nowMs, mode: tickMode,
    })
    const outPts = emotionTick(decayedPts, { kappa: params.kappa })
    // T-P2-05：tick 顺带回补 exposure/used/confirmed/lapse（来自 pick-log / audit；只加计数，不动 strength/正文）。
    // 幂等：state/signals/<sea>-import.json 记 lastPickLogAt / lastAuditAt；dry-run 只算不写。
    let signalImport = null
    try {
      signalImport = importEventsFromLogs({
        root: r, sea: s, points: outPts, now: nowMs,
        dryRun: !!dryRun, saveState: false,
      })
    } catch { signalImport = null }
    const changed = countChanges(pts, outPts)
    const sample = sampleOf(pts, outPts)
    const nextData = { ...data, points: outPts }
    const stamp = atIso.replace(/[:.]/g, '-')
    const proposedState = {
      at: nowMs,
      atIso,
      sea: s,
      decayed: pts.length,
      emotion: pts.length,
      backup: null,
      changed,
      params,
      tickMode,
      source: 'governance',
      updatedAt: atIso,
    }

    if (dryRun) {
      return {
        ok: true, root: r, sea: s, at: atIso, atMs: nowMs,
        ran: false, idempotent: false, dryRun: true, wouldRun: true, forced: !!force,
        decayed: pts.length, emotion: pts.length, changed, sample,
        dataPath: paths.data, backup: null, wouldBackup: uniqueBackupPath(paths.data, stamp),
        state: proposedState, statePath: paths.state, mirrorPath: paths.mirror,
        params, tickMode, legacyMigrated, legacyError, signals: signalImport,
      }
    }

    // ---- 写前备份 + 校验可读（备份不成功就不动 data/state）----
    const backupPath = uniqueBackupPath(paths.data, stamp)
    writeFileSync(backupPath, rawBuf)
    const readBack = readFileSync(backupPath)
    if (!readBack.equals(rawBuf)) throw new Error('写前备份校验失败：' + backupPath)
    if (statSync(backupPath).size !== rawBuf.length) throw new Error('写前备份大小不对：' + backupPath)

    // ---- 写 data（原子替换）→ 写 state（canonical + main 镜像）----
    writeDataAtomic(paths.data, nextData)
    const state = {
      ...proposedState,
      backup: backupPath,
      ...(legacyMigrated && legacyMigrated.migrated
        ? { legacyMigratedFrom: legacyMigrated.legacy && legacyMigrated.legacy.file }
        : {}),
    }
    writeGovernanceState(r, s, state)
    if (signalImport && signalImport.state) { try { saveImportState(r, s, signalImport.state) } catch {} }

    return {
      ok: true, root: r, sea: s, at: atIso, atMs: nowMs,
      ran: true, idempotent: false, dryRun: false, forced: !!force,
      decayed: pts.length, emotion: pts.length, changed, sample,
      dataPath: paths.data, backup: backupPath,
      state, statePath: paths.state, mirrorPath: paths.mirror,
      nextAt: new Date(nowMs + TICK_INTERVAL_MS).toISOString(),
      params, tickMode, legacyMigrated, legacyError, signals: signalImport,
    }
  } catch (e) {
    return { ok: false, error: errText(e) }
  }
}

/**
 * 列出生效的海：main 在前，其余按名字。
 * 来源：seas/ 下的海目录 ∪ state/governance 下已有状态文件的海。只读；根不存在返回 []。
 */
export function listGovernanceSeas(root) {
  const r = String(root == null ? '' : root).trim()
  if (!r) return []
  const abs = resolve(r)
  if (!existsSync(abs)) return []
  const names = new Set(['main'])
  try {
    for (const e of readdirSync(join(abs, 'seas'), { withFileTypes: true })) {
      if (e.isDirectory() && isSafeSeaName(e.name)) names.add(e.name)
    }
  } catch {}
  try {
    for (const f of readdirSync(join(abs, 'state', 'governance'))) {
      const n = String(f).replace(/\.json$/i, '')
      if (isSafeSeaName(n)) names.add(n)
    }
  } catch {}
  return ['main', ...[...names].filter((n) => n !== 'main').sort()]
}
