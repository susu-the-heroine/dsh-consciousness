#!/usr/bin/env node
/**
 * 识海更新 · 迁移计划（2026-12-28，只读纯函数）
 *
 * 语义单一来源：lib/fusion-bootstrap.js 的 autoBootstrap（启动自动迁移）。
 * 真迁移脚本 scripts/fusion-dryrun.mjs、切窗预检 scripts/cutover-preflight.mjs、测试共用本文件：
 *   - 旧全局胎 ~/.shitai 只归 main；
 *   - 非 main 旧海只迁本海胎 <旧根>/<海>/identity/；没有就空白独立胎（名字 = meta.name || 海名）；
 *   - 旧全局 pins.json + 旧 main/pins.json 合并到新根 pins.json；非 main 各迁 seas/<海>/pins.json；
 *   - 绑定表保留指向已迁海的窗口；旧根只读，不改不删；
 *   - sample-* 不算老用户数据（旧根只有 sample 时按 fresh）；
 *   - 旧根最近 quietMs 内还在写 → deferred（启动自动迁移会等；真迁移由切窗冻结门负责）。
 *
 * 这里只读文件、只返回计划，不写任何目录；落盘由调用方按计划执行。
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { LEGACY_ID_FILES, isSafeSeaName, isSampleSea, hasNewRootData } from '../lib/fusion-root.js'

/** 旧全局胎 / 本海胎白名单：与 fusion-bootstrap 同口径（LEGACY_ID_FILES），另带 legacy audit.jsonl。 */
export const GLOBAL_ID_FILES = Object.freeze([...LEGACY_ID_FILES, 'audit.jsonl'])
/** 空白独立胎缺的空文件（与 fusion-bootstrap 的 BLANK_ID_FILES 相同）。 */
export const BLANK_ID_FILES = Object.freeze(['identity.jsonl', 'self.jsonl', 'narrative.jsonl', 'episodes.jsonl'])
/** 空白 main 胎的默认名（与 fusion-bootstrap 的 initBlankRoot 相同）；非 main 空白胎用 meta.name || 海名。 */
export const BLANK_DEFAULT_NAME = '未命名'

const readJsonMaybe = (p) => {
  try { return JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, '')) } catch { return null }
}
const toMsMaybe = (v) => {
  if (v == null || v === '') return NaN
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN
  const n = Number(v)
  if (Number.isFinite(n) && n > 0) return n
  const t = Date.parse(String(v))
  return Number.isFinite(t) ? t : NaN
}
/** 与 fusion-bootstrap 的 newestMtime 同口径（最多下探 3 层）。 */
function newestMtime(paths) {
  let newest = 0
  const walk = (p, depth = 0) => {
    if (!existsSync(p)) return
    let st
    try { st = statSync(p) } catch { return }
    if (st.isFile()) { newest = Math.max(newest, st.mtimeMs); return }
    if (depth > 3) return
    try { for (const n of readdirSync(p)) walk(join(p, n), depth + 1) } catch {}
  }
  for (const p of paths) walk(p)
  return newest
}
const listFiles = (dir, names) => names.filter((f) => existsSync(join(dir, f)))

/**
 * 发现旧根（只读）。等价于 fusion-bootstrap 的 oldSeas / oldIdHas / oldRealData 判定。
 * 返回 { oldSeas, seasSkipped, seasIgnored, oldIdFiles, oldIdHas, oldRealData, hasMain, mode }。
 */
export function discoverLegacy(opts = {}) {
  const home = String(opts.home || '')
  const oldRoot = opts.oldRoot || join(home, '.dsh', 'consciousness-seas')
  const oldId = opts.oldId || join(home, '.shitai')
  const oldSeas = []
  const seasSkipped = []
  const seasIgnored = []
  let entries = []
  try { entries = readdirSync(oldRoot, { withFileTypes: true }) } catch {}
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  for (const ent of entries) {
    if (!ent.isDirectory()) { seasIgnored.push({ name: ent.name, kind: ent.isFile() ? 'file' : 'other' }); continue }
    const name = ent.name
    const dir = join(oldRoot, name)
    const dataPath = join(dir, 'data.json')
    const hasData = existsSync(dataPath) && statSync(dataPath).isFile()
    if (!isSafeSeaName(name)) { seasSkipped.push({ sea: name, reason: '非法海名（安全规则拒绝）', hasData }); continue }
    if (!hasData) { seasSkipped.push({ sea: name, reason: '无 data.json（空壳目录）', hasData: false }); continue }
    const metaRaw = readJsonMaybe(join(dir, 'meta.json'))
    const meta = metaRaw && typeof metaRaw === 'object' && !Array.isArray(metaRaw) ? metaRaw : null
    let mtimeMs = 0
    try { mtimeMs = Math.round(statSync(dir).mtimeMs) } catch {}
    const metaCreated = meta ? toMsMaybe(meta.createdAt) : NaN
    const createdAt = Number.isFinite(metaCreated) && metaCreated > 0 ? metaCreated : mtimeMs
    const ownIdDir = join(dir, 'identity')
    oldSeas.push({
      sea: name, dir, meta,
      metaName: String((meta && meta.name) || name),
      createdAt, mtimeMs,
      sample: isSampleSea(name),
      ownIdDir,
      ownIdFiles: listFiles(ownIdDir, GLOBAL_ID_FILES),
      ownHas: LEGACY_ID_FILES.some((f) => existsSync(join(ownIdDir, f))),
    })
  }
  const oldIdFiles = listFiles(oldId, GLOBAL_ID_FILES)
  const oldIdHas = LEGACY_ID_FILES.some((f) => existsSync(join(oldId, f)))
  const oldRealData = oldIdHas || oldSeas.some((s) => !s.sample)
  const hasMain = oldSeas.some((s) => s.sea === 'main')
  let mode = 'migrate'
  if (!oldRealData) mode = 'fresh'
  else if (!hasMain) mode = 'no-main'
  return { home, oldRoot, oldId, oldSeas, seasSkipped, seasIgnored, oldIdFiles, oldIdHas, oldRealData, hasMain, mode }
}

/**
 * 每海胎来源计划（只读）：
 *   main：旧全局胎（有任一旧胎文件）→ global；否则空白（未命名）
 *   非 main：本海胎 <旧根>/<海>/identity/ 有任一旧胎文件 → own；否则空白独立胎（名 = meta.name || 海名）
 * 空白胎在落盘时补齐 identity.json/persona.json/identity.jsonl/self.jsonl/narrative.jsonl/episodes.jsonl。
 */
export function planIdentities(disc) {
  const out = {}
  for (const rec of disc.oldSeas) {
    const metaName = rec.metaName
    if (rec.sea === 'main') {
      out[rec.sea] = {
        source: disc.oldIdHas ? 'global' : 'blank',
        srcDir: disc.oldIdHas ? disc.oldId : '',
        files: disc.oldIdHas ? disc.oldIdFiles : [],
        name: disc.oldIdHas ? (readJsonMaybe(join(disc.oldId, 'identity.json')) || {}).name ?? null : BLANK_DEFAULT_NAME,
        metaName,
        blankName: BLANK_DEFAULT_NAME,
      }
    } else if (rec.ownHas) {
      out[rec.sea] = {
        source: 'own',
        srcDir: rec.ownIdDir,
        files: rec.ownIdFiles,
        name: (readJsonMaybe(join(rec.ownIdDir, 'identity.json')) || {}).name ?? null,
        metaName,
        blankName: metaName,
      }
    } else {
      out[rec.sea] = { source: 'blank', srcDir: '', files: [], name: metaName, metaName, blankName: metaName }
    }
  }
  return out
}

/**
 * pins 计划（只读，语义与 fusion-bootstrap 一致）：
 *   - 新根 pins.json = { ...旧全局 pins 对象, pins: 旧 main/pins.json 与旧全局 pins 按 id 合并（全局覆盖同 id） }；
 *     仅当旧全局 pins 存在或合并后有钉时写；
 *   - 每海自己的 pins.json（含旧 main/pins.json → seas/main/pins.json）按海原样迁到 seas/<海>/pins.json；
 *   - 旧 pins 只读，不动。
 */
export function planPins({ home, oldRoot, seas = [] }) {
  const globalPinsPath = join(home, '.dsh', 'consciousness-pins.json')
  const mainPinsPath = join(oldRoot, 'main', 'pins.json')
  const globalPins = readJsonMaybe(globalPinsPath)
  const mainPins = readJsonMaybe(mainPinsPath)
  const pinMap = new Map()
  const addPins = (obj) => {
    if (!obj || typeof obj !== 'object') return
    for (const x of Array.isArray(obj.pins) ? obj.pins : []) {
      const id = Number(x && x.id)
      if (Number.isFinite(id)) pinMap.set(id, x)
    }
  }
  addPins(mainPins)
  addPins(globalPins)
  let rootPins = null
  if (globalPins || pinMap.size) {
    const base = globalPins && typeof globalPins === 'object' ? globalPins : {}
    rootPins = { ...base, pins: [...pinMap.values()] }
  }
  const perSea = {}
  for (const sea of seas) {
    const p = join(oldRoot, sea, 'pins.json')
    if (!existsSync(p)) continue
    const parsed = readJsonMaybe(p)
    perSea[sea] = {
      path: p,
      pins: parsed && Array.isArray(parsed.pins) ? parsed.pins.map((x) => Number(x && x.id)).filter(Number.isFinite) : [],
    }
  }
  const ids = (obj) => (obj && Array.isArray(obj.pins) ? obj.pins.map((x) => Number(x && x.id)).filter(Number.isFinite) : [])
  return {
    globalPinsPath, mainPinsPath,
    globalPins: globalPins || null,
    mainPins: mainPins || null,
    globalIds: ids(globalPins),
    mainIds: ids(mainPins),
    rootPins,
    mergedIds: [...pinMap.keys()],
    perSea,
    writeRoot: !!rootPins,
  }
}

/**
 * 绑定计划（只读）：
 *   - 源：~/.dsh/consciousness-bindings.json，缺则回退 <旧根>/bindings.json（与 fusion-bootstrap 同）；
 *   - 位于已迁老海（或未写 sea→main）的窗口保留；指向未迁/空壳/不存在海的窗口丢弃并列入 dropped；
 *   - 值兼容 {sea, at} 与旧的裸字符串写法，统一成 {sea, at}。
 */
export function planBindings({ home, oldRoot, keptSeas = [] }) {
  const homePath = join(home, '.dsh', 'consciousness-bindings.json')
  const rootPath = join(oldRoot, 'bindings.json')
  const source = existsSync(homePath) ? homePath : (existsSync(rootPath) ? rootPath : '')
  const empty = { source: '', exists: false, total: 0, kept: {}, dropped: [], oldSeaCounts: {}, keptSeaCounts: {}, keptSeas: [] }
  if (!source) return empty
  const old = readJsonMaybe(source)
  if (!old || typeof old !== 'object' || Array.isArray(old)) return { ...empty, source, exists: true }
  let bySidRaw = {}
  if (old.bySid && typeof old.bySid === 'object' && !Array.isArray(old.bySid)) bySidRaw = old.bySid
  else if (old.bindings && typeof old.bindings === 'object' && !Array.isArray(old.bindings)) bySidRaw = old.bindings
  else bySidRaw = old
  const keptSet = new Set(keptSeas)
  const entries = Object.entries(bySidRaw)
  const kept = {}
  const dropped = []
  const oldSeaCounts = {}
  const keptSeaCounts = {}
  for (const [sid, v] of entries) {
    const sea = typeof v === 'string' ? String(v || 'main') : String((v && v.sea) || 'main')
    const at = v && typeof v === 'object' ? Number(v.at || 0) : 0
    if (keptSet.has(sea)) {
      kept[sid] = { sea, at }
      oldSeaCounts[sea] = (oldSeaCounts[sea] || 0) + 1
      keptSeaCounts[sea] = (keptSeaCounts[sea] || 0) + 1
    } else {
      dropped.push({ sid, sea })
    }
  }
  return { source, exists: true, total: entries.length, kept, dropped, oldSeaCounts, keptSeaCounts, keptSeas: Object.keys(keptSeaCounts).sort() }
}

/**
 * 完整迁移计划（只读，不写任何文件）。
 * 兼容 fusion-bootstrap 的 opts：home / oldRoot / oldId / newRoot / now / quietMs / force。
 */
export function planMigration(opts = {}) {
  const home = String(opts.home || process.env.USERPROFILE || process.env.HOME || '')
  const oldRoot = opts.oldRoot || join(home, '.dsh', 'consciousness-seas')
  const oldId = opts.oldId || join(home, '.shitai')
  const newRoot = opts.newRoot || join(home, '.dsh', 'consciousness')
  const nowMs = Number(opts.now) || Date.now()
  const quietMs = opts.quietMs == null ? 30000 : Number(opts.quietMs)
  const at = new Date(nowMs).toISOString()
  const disc = discoverLegacy({ home, oldRoot, oldId })
  const migrateSeas = disc.mode === 'migrate' ? disc.oldSeas.map((s) => s.sea) : []
  const identity = planIdentities(disc)
  const pins = planPins({ home, oldRoot, seas: disc.oldSeas.map((s) => s.sea) })
  const bindings = disc.mode === 'migrate'
    ? planBindings({ home, oldRoot, keptSeas: migrateSeas })
    : { source: '', exists: false, total: 0, kept: {}, dropped: [], oldSeaCounts: {}, keptSeaCounts: {}, keptSeas: [] }
  const newestMtimeMs = newestMtime([oldRoot, oldId, join(home, '.dsh', 'consciousness-bindings.json')])
  const deferred = disc.oldRealData && !opts.force && newestMtimeMs > 0 && (nowMs - newestMtimeMs) < quietMs
  const notes = []
  if (disc.mode === 'fresh') notes.push('旧根只有 sample-* 或没有真实老数据：按 fresh 处理，不迁示例海')
  if (disc.mode === 'no-main') notes.push('旧根有真实数据但缺 main/data.json：真迁移需 main，拒绝')
  if (deferred) notes.push('旧根最近 ' + Math.round((nowMs - newestMtimeMs) / 1000) + ' 秒还在写；启动自动迁移会 deferred（真迁移由切窗冻结门负责）')
  for (const rec of disc.oldSeas) {
    if (rec.sample && disc.mode === 'migrate') notes.push('旧根含示例海「' + rec.sea + '」：老用户数据照常迁移（空白/本海独立胎）')
    if (rec.sea !== 'main' && identity[rec.sea].source === 'blank') notes.push('旧海「' + rec.sea + '」没有本海胎，给空白独立胎（不复制 main 私密）')
    if (rec.sea !== 'main' && identity[rec.sea].source === 'own') notes.push('旧海「' + rec.sea + '」迁本海胎')
  }
  return {
    at, home, oldRoot, oldId, newRoot,
    mode: disc.mode,
    fresh: disc.mode === 'fresh',
    oldRealData: disc.oldRealData,
    oldIdHas: disc.oldIdHas,
    oldIdFiles: disc.oldIdFiles,
    hasMain: disc.hasMain,
    oldSeas: disc.oldSeas,
    migrateSeas,
    skipped: disc.seasSkipped,
    ignored: disc.seasIgnored,
    identity,
    pins,
    bindings,
    newestMtimeMs,
    quietMs,
    deferred,
    newRootHasData: hasNewRootData(newRoot),
    notes,
  }
}

export default { planMigration, discoverLegacy, planIdentities, planPins, planBindings, GLOBAL_ID_FILES, BLANK_ID_FILES, BLANK_DEFAULT_NAME }
