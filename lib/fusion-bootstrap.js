/**
 * 全自动启动（2026-12-28）：老用户装上不丢，新用户装上直接用。
 * - 新根已有数据 → already；什么都不改。
 * - 旧根有数据、新根空 → 先整份备份旧根/旧胎，再逐海迁入（只复制白名单），旧根一条不删；写迁移标记。
 * - 两边都空 → 建白板 main（中性名「未命名」，不带任何私人记忆/人格/心跳）。
 * - 旧根最近 30 秒还在写（旧进程没停）→ deferred，不迁，避免边写边搬丢数据；下次启动再试。
 */
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync, copyFileSync, renameSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { ensureLayout, ensureSea, layoutFor, readJson, writeJsonAtomic, isSafeSeaName, isSampleSea, homeFromEnv } from './fusion-root.js'

// 2026-12-28 全修：补迁 audit.jsonl / personality-state.json（旧身份层历史/人格守恒运行态）。
// 2026-12-28 收尾 D2：再补旧识胎的 decay-tick.json / sea-scan.json（迁到 identity/ 留档；
// 新根 state/decay-tick.json 由治理层另写，不覆盖、不混淆）。
// 白名单仍不含 private-seed.json / private-home / public-A / provider*.json / deepseek.key / token / lease.json。
const ID_FILES = ['identity.json', 'identity.jsonl', 'persona.json', 'self.jsonl', 'narrative.jsonl', 'episodes.jsonl', 'audit.jsonl', 'personality-state.json', 'decay-tick.json', 'sea-scan.json']
const CORE_ID_FILES = ['identity.json', 'identity.jsonl', 'persona.json', 'self.jsonl', 'narrative.jsonl', 'episodes.jsonl']
export const LEGACY_EXTRA_ID_FILES = Object.freeze(['audit.jsonl', 'personality-state.json', 'decay-tick.json', 'sea-scan.json'])
const BLANK_ID_FILES = ['identity.jsonl', 'self.jsonl', 'narrative.jsonl', 'episodes.jsonl']
const SAFE_RAW = /\.jsonl$/i

/**
 * 自动迁移前的备份白名单（2026-12-28，与 cutover-execute 同口径）：
 * - 旧胎（~/.shitai 以及非 main 旧海自己的 identity/）只收身份/自述/史/episodes/audit/提案；
 * - 旧海只收 data/meta/pins/handoff + raw/*.jsonl + 本海胎白名单；
 * - 旧绑定表、旧全局 pins 原样带上；
 * - **绝不复制** provider*.json / deepseek.key / token / lease.json / vectors / memory.db / .bak 缓存。
 */
export const BACKUP_ID_FILES = Object.freeze(['identity.json', 'identity.jsonl', 'persona.json', 'self.jsonl', 'narrative.jsonl', 'episodes.jsonl', 'audit.jsonl', 'proposals.jsonl', 'personality-state.json', 'decay-tick.json', 'sea-scan.json'])
export const BACKUP_SEA_FILES = Object.freeze(['data.json', 'meta.json', 'pins.json', 'handoff.json'])
const BACKUP_SENSITIVE_RE = /(^|[\\/])(provider[^\\/]*\.json|deepseek\.key|token|lease\.json)([\\/]|$)/i

/** 白名单备份旧根/旧胎/旧绑定/旧 pins → backupRoot；返回 {copied, notes}。只读源、只写备份目录。 */
function backupLegacy({ home, oldRoot, oldId, oldSeas, backupRoot }) {
  const copied = []
  const notes = []
  const copy = (src, rel) => {
    try {
      if (!existsSync(src) || !statSync(src).isFile()) return false
      if (BACKUP_SENSITIVE_RE.test(rel) || BACKUP_SENSITIVE_RE.test(String(src))) return false
      const dst = join(backupRoot, rel)
      mkdirSync(dirname(dst), { recursive: true })
      copyFileSync(src, dst)
      copied.push(rel)
      return true
    } catch (e) {
      notes.push('备份失败：' + rel + ' ' + (e && e.message))
      return false
    }
  }
  for (const sea of oldSeas) {
    const src = join(oldRoot, sea)
    for (const f of BACKUP_SEA_FILES) copy(join(src, f), join('consciousness-seas', sea, f))
    try {
      for (const f of readdirSync(join(src, 'raw'))) {
        if (SAFE_RAW.test(f)) copy(join(src, 'raw', f), join('consciousness-seas', sea, 'raw', f))
      }
    } catch {}
    // 非 main 旧海可能有自己的本海胎（<旧根>/<海>/identity/）；按同一白名单备份
    for (const f of BACKUP_ID_FILES) copy(join(src, 'identity', f), join('consciousness-seas', sea, 'identity', f))
  }
  // 旧全局胎（~/.shitai）
  for (const f of BACKUP_ID_FILES) copy(join(oldId, f), join('shitai', f))
  // 旧非 main 海自己 identity/ 里的 audit/personality-state 也进备份（白名单同 ID_FILES；不碰 private/key/lease）
  for (const f of LEGACY_EXTRA_ID_FILES) {
    for (const sea of oldSeas) copy(join(oldRoot, sea, 'identity', f), join('consciousness-seas', sea, 'identity', f))
  }
  // 旧绑定表 / 旧全局 pins（cutover-align 约定的备份路径）
  copy(join(home, '.dsh', 'consciousness-bindings.json'), 'consciousness-bindings.json')
  copy(join(home, '.dsh', 'consciousness-pins.json'), 'consciousness-pins.json')
  return { copied, notes }
}

/** 空白独立胎缺的空文件补上（persona/self/episodes/narrative 留空，不抄 main 的私密内容）。 */
function ensureBlankIdFiles(idDir) {
  for (const f of BLANK_ID_FILES) {
    const p = join(idDir, f)
    if (!existsSync(p)) writeFileSync(p, '', 'utf8')
  }
}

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

function safeCopy(src, dst) {
  if (!existsSync(src)) return false
  mkdirSync(join(dst, '..'), { recursive: true })
  copyFileSync(src, dst)
  return true
}

function initBlankRoot(root, nowIso) {
  ensureLayout(root)
  const l = layoutFor(root, 'main')
  if (!existsSync(join(l.evidence, 'data.json'))) writeJsonAtomic(join(l.evidence, 'data.json'), { points: [], edges: [] })
  if (!existsSync(join(l.evidence, 'meta.json'))) writeJsonAtomic(join(l.evidence, 'meta.json'), { name: 'main', createdAt: nowIso, root: 'new' })
  const idPath = join(l.identity, 'identity.json')
  if (!existsSync(idPath)) {
    writeJsonAtomic(idPath, {
      version: 1, name: '未命名', relationship: '', address: '未命名',
      tone: { style: '', bannedWords: [], address: '未命名', catchphrases: [] },
      boundaries: [], goals: [], projects: [], updatedAt: nowIso,
    })
  }
  for (const f of ['persona.json', 'identity.jsonl', 'self.jsonl', 'narrative.jsonl', 'episodes.jsonl']) {
    const p = join(l.identity, f)
    if (existsSync(p)) continue
    if (f.endsWith('.json')) writeJsonAtomic(p, { text: '', updatedAt: nowIso })
    else writeFileSync(p, '', 'utf8')
  }
  if (!existsSync(join(root, 'state', 'bindings.json'))) writeJsonAtomic(join(root, 'state', 'bindings.json'), { v: 1, bySid: {} })
}

/**
 * 2026-12-28 全修：已迁移的根补迁旧身份层附加文件（audit.jsonl / personality-state.json）。
 * 只在“新根已有数据、旧 home 还有旧文件”时补缺，绝不覆盖新根已有内容；不碰密钥/租约/private。
 * 返回 {copied:[], skipped:[]}，永不抛。
 */
function backfillLegacyExtras({ home, oldId, oldRoot, newRoot }) {
  const copied = []
  const skipped = []
  const copyIfMissing = (src, dst, label) => {
    try {
      if (!existsSync(src) || !statSync(src).isFile()) return
      if (!existsSync(dst)) {
        mkdirSync(dirname(dst), { recursive: true })
        copyFileSync(src, dst)
        copied.push(label)
      } else skipped.push(label + ':exists')
    } catch (e) { skipped.push(label + ':' + String((e && e.message) || e)) }
  }
  const newMainId = join(newRoot, 'identity')
  for (const f of LEGACY_EXTRA_ID_FILES) copyIfMissing(join(oldId, f), join(newMainId, f), 'main/' + f)
  // 旧非 main 海自己的 audit/personality-state（若存在）
  try {
    for (const sea of readdirSync(oldRoot)) {
      if (!isSafeSeaName(sea)) continue
      const dstDir = join(newRoot, 'seas', sea, 'identity')
      if (!existsSync(dstDir)) continue
      for (const f of LEGACY_EXTRA_ID_FILES) copyIfMissing(join(oldRoot, sea, 'identity', f), join(dstDir, f), sea + '/' + f)
    }
  } catch {}
  return { copied, skipped }
}

export function autoBootstrap(opts = {}) {
  const home = String(opts.home || homeFromEnv(process.env))
  const oldRoot = opts.oldRoot || join(home, '.dsh', 'consciousness-seas')
  const oldId = opts.oldId || join(home, '.shitai')
  const newRoot = opts.newRoot || join(home, '.dsh', 'consciousness')
  const nowMs = Number(opts.now) || Date.now()
  const nowIso = new Date(nowMs).toISOString()
  const quietMs = opts.quietMs == null ? 30000 : Number(opts.quietMs)
  const report = { at: nowIso, newRoot, oldRoot, mode: '', migrated: [], backup: '', deferred: false, notes: [] }

  // 2026-12-28：sample-* 是自带示例，不算“已初始化/老用户数据”——否则示例会挡住自动迁移/白板。
  const newHasData = existsSync(join(newRoot, 'seas', 'main', 'data.json')) || existsSync(join(newRoot, 'identity', 'identity.json')) ||
    (() => { try { return readdirSync(join(newRoot, 'seas')).some((n) => isSafeSeaName(n) && !isSampleSea(n) && existsSync(join(newRoot, 'seas', n, 'data.json'))) } catch { return false } })()
  if (newHasData) {
    report.mode = 'already'
    try { report.extras = backfillLegacyExtras({ home, oldId, oldRoot, newRoot }) } catch {}
    return report
  }

  let oldSeas = []
  try { oldSeas = readdirSync(oldRoot).filter((n) => isSafeSeaName(n) && existsSync(join(oldRoot, n, 'data.json'))) } catch {}
  const oldIdHas = CORE_ID_FILES.some((f) => existsSync(join(oldId, f)))
  // 旧根只有 sample-* 且没有旧胎：按新用户白板处理，不把示例当老用户数据迁。
  const oldRealData = oldIdHas || oldSeas.some((n) => !isSampleSea(n))
  if (!oldRealData) {
    initBlankRoot(newRoot, nowIso)
    writeJsonAtomic(join(newRoot, 'state', 'bootstrap.json'), { v: 1, mode: 'fresh', at: nowIso })
    report.mode = 'fresh'
    return report
  }

  // 旧进程还在写就先不动；宁可下次启动再迁，也不边写边搬。
  if (!opts.force) {
    const newest = newestMtime([oldRoot, oldId, join(home, '.dsh', 'consciousness-bindings.json')])
    if (newest && nowMs - newest < quietMs) {
      report.mode = 'deferred'; report.deferred = true
      report.notes.push('旧根最近 ' + Math.round((nowMs - newest) / 1000) + ' 秒还在写；先不迁，下次启动再试')
      return report
    }
  }

  // 1) 先备份旧根 + 旧胎 + 旧绑定 + 旧 pins（只读源，不改源；白名单，与 cutover-execute 同口径）
  //    旧根整目录里可能躺着 provider.json / deepseek.key / token / lease.json / vectors / memory.db，
  //    整份 cpSync 会把密钥抄进 backups；这里只按白名单复制（BACKUP_ID_FILES / BACKUP_SEA_FILES）。
  const stamp = nowIso.replace(/[:.]/g, '-')
  const backupRoot = join(home, '.dsh', 'consciousness-backups', 'auto-migrate-' + stamp)
  mkdirSync(backupRoot, { recursive: true })
  const bk = backupLegacy({ home, oldRoot, oldId, oldSeas, backupRoot })
  report.notes.push(...bk.notes)
  report.backupFiles = bk.copied.length
  report.backup = backupRoot

  // 2) 逐海迁移：data/meta/raw(*.jsonl) + 每海独立胎。
  //    2026-12-28 多海隔离：旧全局胎（~/.shitai）只迁给 main；其他旧海若有自己的本海胎
  //    （<旧根>/<海>/identity/）就迁它，没有就给空白独立胎（中性名用 metaName/海名；
  //    self/persona/episodes/narrative 留空）——绝不把 main 的私密自述/对话/episodes 克隆给别的海。
  ensureLayout(newRoot)
  for (const sea of oldSeas) {
    try {
      const src = join(oldRoot, sea)
      const srcMeta = readJson(join(src, 'meta.json'), {}) || {}
      const metaName = String(srcMeta.name || sea)
      const dstL = sea === 'main' ? layoutFor(newRoot, 'main') : ensureSea(newRoot, sea, { name: metaName })
      if (sea !== 'main') { const m = readJson(join(src, 'meta.json'), null); if (m) writeJsonAtomic(join(dstL.evidence, 'meta.json'), m) }
      safeCopy(join(src, 'data.json'), join(dstL.evidence, 'data.json'))
      for (const f of ['meta.json', 'pins.json']) safeCopy(join(src, f), join(dstL.evidence, f))
      try {
        for (const f of readdirSync(join(src, 'raw'))) {
          if (SAFE_RAW.test(f)) safeCopy(join(src, 'raw', f), join(dstL.raw, f))
        }
      } catch {}
      if (sea === 'main') {
        // 旧全局胎只归 main（只带白名单，不带 key/lease/provider）
        for (const f of ID_FILES) safeCopy(join(oldId, f), join(dstL.identity, f))
      } else {
        // 非 main：只认它自己的本海胎；没有就保留 ensureSea 建的中性空白胎
        let ownHas = false
        const ownIdDir = join(src, 'identity')
        if (existsSync(ownIdDir)) {
          for (const f of ID_FILES) {
            if (safeCopy(join(ownIdDir, f), join(dstL.identity, f))) ownHas = true
          }
        }
        ensureBlankIdFiles(dstL.identity)
        if (!ownHas) report.notes.push('旧海「' + sea + '」没有本海胎，给空白独立胎（不复制 main 私密）')
      }
      report.migrated.push(sea)
    } catch (e) { report.notes.push('迁海失败：' + sea + ' ' + (e && e.message)) }
  }
  if (oldIdHas && !oldSeas.includes('main')) {
    const mainL = layoutFor(newRoot, 'main')
    for (const f of ID_FILES) safeCopy(join(oldId, f), join(mainL.identity, f))
  }
  initBlankRoot(newRoot, nowIso)

  // 2b) 钉住（pins）：旧全局 ~/.dsh/consciousness-pins.json + 旧 main/pins.json 合并进新根 pins.json（main 读它）；
  //     非 main 的 pins 已按海复制到 seas/<海>/pins.json（上面那句 ['meta.json','pins.json']）。
  //     旧文件原样保留，只写新根。
  try {
    const pinMap = new Map()
    const addPins = (obj) => {
      if (!obj || typeof obj !== 'object') return
      for (const x of Array.isArray(obj.pins) ? obj.pins : []) {
        const id = Number(x && x.id)
        if (Number.isFinite(id)) pinMap.set(id, x)
      }
    }
    addPins(readJson(join(oldRoot, 'main', 'pins.json'), null))
    const oldGlobalPins = readJson(join(home, '.dsh', 'consciousness-pins.json'), null)
    addPins(oldGlobalPins)
    if (oldGlobalPins || pinMap.size) {
      const base = oldGlobalPins && typeof oldGlobalPins === 'object' ? oldGlobalPins : {}
      writeJsonAtomic(join(newRoot, 'pins.json'), { ...base, pins: [...pinMap.values()] })
    }
  } catch (e) { report.notes.push('pins 合并失败：' + (e && e.message)) }

  // 3) 绑定表：旧表原样带到新根 state/bindings.json
  const oldBind = readJson(join(home, '.dsh', 'consciousness-bindings.json'), null) || readJson(join(oldRoot, 'bindings.json'), null)
  if (oldBind) {
    const bySid = oldBind.bySid || oldBind.bindings || oldBind
    writeJsonAtomic(join(newRoot, 'state', 'bindings.json'), { v: 1, bySid: bySid && typeof bySid === 'object' ? bySid : {} })
  }
  const migratedAll = oldSeas.every((s) => report.migrated.includes(s))
  report.mode = migratedAll ? 'migrated' : 'partial'
  writeJsonAtomic(join(newRoot, 'state', 'bootstrap.json'), { v: 1, mode: report.mode, at: nowIso, from: oldRoot, migrated: report.migrated, backup: backupRoot })
  try { report.extras = backfillLegacyExtras({ home, oldId, oldRoot, newRoot }) } catch {}
  return report
}

/**
 * 启动自动判断（2026-12-28）：插件启动最前面调一次。
 * - 只在默认新根 ~/.dsh/consciousness 上跑；显式 CONSCIOUSNESS_HOME（预览/沙箱/测试）不碰。
 * - C2_AUTO_BOOTSTRAP=0 可整段关掉（排查用）；C2_FUSION_PANEL=0 只关面板，不影响迁移。
 * - 旧根最近还在写 → autoBootstrap 自己返回 deferred，不迁，下次启动再试。
 * 返回 autoBootstrap 的报告；跳过时返回 {mode:'skipped', skipped:true, reason}。
 */
export function startupBootstrap(opts = {}) {
  const env = opts.env || process.env
  const home = String(opts.home || homeFromEnv(env))
  const at = new Date().toISOString()
  const defRoot = resolve(join(home, '.dsh', 'consciousness'))
  const skip = (reason) => ({ mode: 'skipped', skipped: true, reason, at, newRoot: defRoot, migrated: [] })
  if (String(env.C2_AUTO_BOOTSTRAP == null ? '1' : env.C2_AUTO_BOOTSTRAP).trim() === '0') return skip('C2_AUTO_BOOTSTRAP=0')
  const explicit = String(env.CONSCIOUSNESS_HOME || '').trim()
  if (explicit && resolve(explicit).toLowerCase() !== defRoot.toLowerCase()) return skip('explicit-root')
  const target = opts.root ? resolve(opts.root) : (opts.newRoot ? resolve(opts.newRoot) : defRoot)
  if (target.toLowerCase() !== defRoot.toLowerCase()) return skip('non-default-root')
  const call = { home, newRoot: defRoot }
  if (opts.force != null) call.force = opts.force
  if (opts.quietMs != null) call.quietMs = opts.quietMs
  if (opts.now != null) call.now = opts.now
  return autoBootstrap(call)
}

export default { autoBootstrap, startupBootstrap }
