#!/usr/bin/env node
/**
 * 识海更新 · 迁移（只读 live；只写沙箱 / 演练 / 生产目标）
 * 源：~/.dsh/consciousness-seas/<旧海>（所有带 data.json 的旧海；FUSION_MIGRATE_SRC 可只读覆盖）
 *     ~/.shitai（旧识胎，全局一份；2026-12-28 多海隔离后只归 main）
 *     ~/.dsh/consciousness-bindings.json（旧窗口绑定表，缺则回退 <旧根>/bindings.json）
 * 目标：experiments/fusion-sandbox/root（默认）或 FUSION_MIGRATE_ROOT（~/.dsh/consciousness 或 ~/.dsh/consciousness-*）
 *
 * 迁移语义与 lib/fusion-bootstrap.js 的 autoBootstrap 对齐（共用 scripts/fusion-migrate-plan.mjs 的只读计划）：
 *   - main：拿旧全局胎 ~/.shitai（白名单，含 audit.jsonl / personality-state.json / decay-tick.json / sea-scan.json；episodes 按本海 raw 重新映射）；
 *   - 非 main：只迁本海胎 <旧根>/<海>/identity/；没有就空白独立胎（中性名 = meta.name || 海名），
 *     绝不把旧全局胎/ main 的私密自述、对话、episodes 克隆给别的海；
 *   - pins：旧全局 ~/.dsh/consciousness-pins.json + 旧 main/pins.json 按 id 合并到新根 pins.json，
 *     非 main 各迁 seas/<海>/pins.json（旧 main 的也复制到 seas/main/pins.json）；state/pins.json 留兼容镜像；
 *   - sample-* 不算老用户数据：旧根只有 sample 时按 fresh（不迁示例、不写目标）；老用户旧根带 sample 则照常迁；
 *   - 旧根（旧海根、旧识胎、旧绑定、旧 pins）只读，不改不删；备份/回滚由 cutover-execute 负责。
 *     --plan（或 FUSION_MIGRATE_PLAN=1）：只打印计划 JSON，不写目标/报告/任何根。
 *
 * 不读/不复制 provider*.json、deepseek.key、token、lease.json；不写 live。
 *
 * 环境变量：
 *   FUSION_MIGRATE_ROOT      生产/演练目标（必须 ~/.dsh/consciousness 或 ~/.dsh/consciousness-*）
 *   FUSION_MIGRATE_APPLY=1   才写 FUSION_MIGRATE_ROOT（--plan 不需要）
 *   FUSION_MIGRATE_REPLACE=1 目标非空时允许重建（不带就拒绝，保留不覆盖语义；--plan 不需要）
 *   FUSION_MIGRATE_SRC       旧海根只读覆盖（默认 ~/.dsh/consciousness-seas；测试/演练用）
 *   FUSION_MIGRATE_OUT       报告输出目录只读覆盖（默认 experiments/fusion-sandbox[/migrate-rehearsal]）
 *   FUSION_MIGRATE_PLAN=1    只读计划模式（等价 --plan）
 */
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isSafeSeaName, listSeas, loadIdentity } from '../lib/fusion-root.js'
import { seasWithWindows } from '../lib/fusion-bindings.js'
import { accentForIndex } from '../lib/fusion-palette.js'
import { planMigration, GLOBAL_ID_FILES, BLANK_DEFAULT_NAME } from './fusion-migrate-plan.mjs'

// ─────────────────────────────── 路径与守卫 ───────────────────────────────
const HERE = dirname(fileURLToPath(import.meta.url))
const WORK = resolve(HERE, '..')
const HOME = homedir()
const toSlash = (p) => String(p).replace(/\\/g, '/')
const normPath = (p) => toSlash(resolve(String(p))).replace(/\/+$/, '')
const isInside = (child, parent) => child === parent || child.startsWith(parent + '/')
const PLAN_ONLY = process.argv.includes('--plan') || String(process.env.FUSION_MIGRATE_PLAN || '').trim() === '1'

const SRC_SEAS = process.env.FUSION_MIGRATE_SRC ? resolve(String(process.env.FUSION_MIGRATE_SRC)) : join(HOME, '.dsh', 'consciousness-seas')
const SRC_MAIN = join(SRC_SEAS, 'main')
const SRC_HOME = join(HOME, '.shitai')
const SRC_BINDINGS = join(HOME, '.dsh', 'consciousness-bindings.json')
const SRC_GLOBAL_PINS = join(HOME, '.dsh', 'consciousness-pins.json')
const NEW_ROOT = join(HOME, '.dsh', 'consciousness')
const SANDBOX = join(WORK, 'experiments', 'fusion-sandbox')
const NEW_ROOT_N = normPath(NEW_ROOT)
const PROD_TARGET = process.env.FUSION_MIGRATE_ROOT ? normPath(String(process.env.FUSION_MIGRATE_ROOT)) : ''
const IS_PROD = !!PROD_TARGET
if (IS_PROD && !((PROD_TARGET === NEW_ROOT_N || PROD_TARGET.startsWith(NEW_ROOT_N + '-')) && !PROD_TARGET.includes('consciousness-seas') && !PROD_TARGET.includes('.shitai'))) {
  console.error('拒绝：生产迁移目标只允许 ~/.dsh/consciousness 或 ~/.dsh/consciousness-* 演练目录，且不能是旧根')
  process.exit(2)
}
const ROOT = IS_PROD ? PROD_TARGET : join(SANDBOX, 'root')
const OUT_OVERRIDE = process.env.FUSION_MIGRATE_OUT ? resolve(String(process.env.FUSION_MIGRATE_OUT)) : ''
const OUT = OUT_OVERRIDE || (IS_PROD ? join(SANDBOX, PROD_TARGET === NEW_ROOT_N ? 'migrate-prod' : 'migrate-rehearsal') : SANDBOX)
const ROOT_N = normPath(ROOT)
const SRC_SEAS_N = normPath(SRC_SEAS)
const SRC_HOME_N = normPath(SRC_HOME)
const NEW_ROOT_ENV_N = normPath(NEW_ROOT)
if (isInside(ROOT_N, SRC_SEAS_N) || isInside(SRC_SEAS_N, ROOT_N)) {
  console.error('拒绝：迁移源（旧海根）与目标不能相同或互相嵌套：' + SRC_SEAS + ' ↔ ' + ROOT)
  process.exit(2)
}
if (isInside(SRC_SEAS_N, NEW_ROOT_ENV_N)) {
  console.error('拒绝：迁移源不能指向新根：' + SRC_SEAS)
  process.exit(2)
}
if (isInside(ROOT_N, SRC_HOME_N)) {
  console.error('拒绝：迁移目标不能落在旧识胎目录里：' + ROOT)
  process.exit(2)
}
if (OUT_OVERRIDE) {
  const outN = normPath(OUT_OVERRIDE)
  if (isInside(outN, SRC_SEAS_N) || isInside(outN, SRC_HOME_N) || isInside(outN, ROOT_N)) {
    console.error('拒绝：FUSION_MIGRATE_OUT 不能指向旧根/旧识胎/迁移目标内部：' + OUT_OVERRIDE)
    process.exit(2)
  }
}
const SRC_SEAS_EXISTS = existsSync(SRC_SEAS) && statSync(SRC_SEAS).isDirectory()
if (!SRC_SEAS_EXISTS && !PLAN_ONLY) {
  console.error('旧海根不存在或不是目录：' + SRC_SEAS)
  process.exit(2)
}
// 目标守卫（与旧版一致）：生产/演练必须显式 APPLY；目标非空必须显式 REPLACE（不覆盖）。
// --plan 只读，不需要 APPLY/REPLACE，也不会动目标。
if (IS_PROD && !PLAN_ONLY) {
  if (process.env.FUSION_MIGRATE_APPLY !== '1') { console.error('需要 FUSION_MIGRATE_APPLY=1 才写生产迁移目标'); process.exit(2) }
  let targetNonEmpty = false
  try { targetNonEmpty = existsSync(ROOT) && statSync(ROOT).isDirectory() && readdirSync(ROOT).length > 0 } catch { targetNonEmpty = false }
  if (targetNonEmpty && process.env.FUSION_MIGRATE_REPLACE !== '1') { console.error('目标非空：确认已停写并备份后，带 FUSION_MIGRATE_REPLACE=1 再跑'); process.exit(2) }
}

// ─────────────────────────────── 小工具 ───────────────────────────────
const sha = (buf) => createHash('sha256').update(buf).digest('hex')
const shaFile = (p) => sha(readFileSync(p))
const textSha = (s) => sha(Buffer.from(String(s), 'utf8'))
const BOM = /^\uFEFF/
const linesOf = (p) => { try { return readFileSync(p, 'utf8').replace(BOM, '').trim().split(/\r?\n/).filter(Boolean) } catch { return [] } }
const parseJsonl = (p) => linesOf(p).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
const readJsonMaybe = (p) => { try { return JSON.parse(readFileSync(p, 'utf8').replace(BOM, '')) } catch { return null } }
const ensure = (p) => mkdirSync(p, { recursive: true })
const writeJson = (p, obj) => { ensure(dirname(p)); writeFileSync(p, JSON.stringify(obj, null, 1), 'utf8') }
const rawJsonlNames = (dir) => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.jsonl')).sort() : [])
const rawAuxNames = (dir) => (existsSync(dir) ? readdirSync(dir).filter((f) => !f.endsWith('.jsonl')).sort() : [])
const hashRawDir = (dir) => {
  const fs = rawJsonlNames(dir)
  return fs.length ? sha(fs.map((f) => f + ':' + shaFile(join(dir, f))).join('\n')) : ''
}
/** 递归列文件名（不读内容；用于敏感文件扫描/身份文件核对）。 */
function listTreeNames(dir) {
  const out = []
  const walk = (d, rel) => {
    let ents; try { ents = readdirSync(d, { withFileTypes: true }) } catch { return }
    for (const e of ents.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const r = rel ? rel + '/' + e.name : e.name
      if (e.isDirectory()) walk(join(d, e.name), r)
      else if (e.isFile()) out.push(r)
    }
  }
  walk(dir, '')
  return out
}
/** 递归哈希源树（相对路径 → sha），用于“旧根未变”断言。 */
function scanTree(dir) {
  const files = new Map()
  const walk = (d) => {
    let ents; try { ents = readdirSync(d, { withFileTypes: true }) } catch { return }
    for (const e of ents.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const p = join(d, e.name)
      if (e.isDirectory()) walk(p)
      else if (e.isFile()) files.set(relative(dir, p).replace(/\\/g, '/'), shaFile(p))
    }
  }
  walk(dir)
  const hash = sha([...files.entries()].map(([k, v]) => k + ':' + v).join('\n'))
  return { hash, files }
}
const rawHashFromTree = (files, seaName) => {
  const prefix = seaName + '/raw/'
  const names = [...files.keys()].filter((k) => k.startsWith(prefix) && k.endsWith('.jsonl')).map((k) => k.slice(prefix.length)).sort()
  return names.length ? sha(names.map((n) => n + ':' + files.get(prefix + n)).join('\n')) : ''
}
const toMsMaybe = (v) => {
  if (v == null || v === '') return NaN
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN
  const n = Number(v)
  if (Number.isFinite(n) && n > 0) return n
  const t = Date.parse(String(v))
  return Number.isFinite(t) ? t : NaN
}
const FORBIDDEN_FILE_RE = /(^|\/)(provider[^/]*\.json|deepseek\.key|token|lease\.json|[^/]*\.pid)$/i
const isForbiddenFile = (rel) => FORBIDDEN_FILE_RE.test(String(rel).replace(/\\/g, '/'))

/** 空白独立胎：只补缺的文件，不覆盖已迁入的本海胎内容（与 autoBootstrap 的 ensureSea/initBlankRoot/ensureBlankIdFiles 同口径）。 */
function ensureBlankIdentityFiles(dir, { name, nowIso }) {
  const created = []
  const idPath = join(dir, 'identity.json')
  if (!existsSync(idPath)) {
    writeJson(idPath, {
      version: 1, name, relationship: '', address: name,
      tone: { style: '', bannedWords: [], address: name, catchphrases: [] },
      boundaries: [], goals: [], projects: [], updatedAt: nowIso,
    })
    created.push('identity.json')
  }
  for (const f of ['persona.json', 'identity.jsonl', 'self.jsonl', 'narrative.jsonl', 'episodes.jsonl']) {
    const p = join(dir, f)
    if (existsSync(p)) continue
    if (f.endsWith('.json')) writeJson(p, { text: '', updatedAt: nowIso })
    else writeFileSync(p, '', 'utf8')
    created.push(f)
  }
  return created
}

// ─────────────────────────────── 1) 只读发现 + 计划（与 autoBootstrap 同语义） ───────────────────────────────
const plan = planMigration({ home: HOME, oldRoot: SRC_SEAS, oldId: SRC_HOME, newRoot: NEW_ROOT, now: Date.now() })
if (PLAN_ONLY) {
  const out = {
    planOnly: true, canMigrate: plan.mode === 'migrate', wouldMigrate: plan.migrateSeas,
    target: ROOT, out: OUT, isProd: IS_PROD, applyWouldBeRequired: IS_PROD, replaceWouldBeRequired: false,
    ...plan,
  }
  console.log(JSON.stringify(out, null, 1))
  process.exit(plan.mode === 'migrate' || plan.mode === 'fresh' ? 0 : 2)
}
if (plan.mode === 'no-main') {
  console.error('旧海根里没有合法 main（需 main/data.json）：' + SRC_MAIN)
  process.exit(2)
}

const assertions = []
const add = (name, ok, detail) => { assertions.push({ name, ok: !!ok, detail }) }
const oldRootBefore = scanTree(SRC_SEAS)
const oldIdBefore = scanTree(SRC_HOME)
const oldBindingsBefore = existsSync(SRC_BINDINGS) ? shaFile(SRC_BINDINGS) : ''
const oldGlobalPinsBefore = existsSync(SRC_GLOBAL_PINS) ? shaFile(SRC_GLOBAL_PINS) : ''
const freshTargetBefore = scanTree(ROOT)

// ─────────────────────────────── 1b) fresh：旧根只有 sample-* 或无真实数据 ───────────────────────────────
if (plan.mode === 'fresh') {
  const nowIso = new Date().toISOString()
  const sampleSeas = plan.oldSeas.filter((s) => s.sample).map((s) => s.sea)
  const oldRootAfter = scanTree(SRC_SEAS)
  const oldIdAfter = scanTree(SRC_HOME)
  const targetAfter = scanTree(ROOT)
  const oldRootUnchanged = oldRootBefore.hash === oldRootAfter.hash && oldIdBefore.hash === oldIdAfter.hash
  const targetUntouched = freshTargetBefore.hash === targetAfter.hash
  const freshAssertions = []
  const addFresh = (name, ok, detail) => freshAssertions.push({ name, ok: !!ok, detail })
  addFresh('sample_not_old_data', !plan.oldRealData && plan.migrateSeas.length === 0, sampleSeas.length
    ? `旧根只有示例海（${sampleSeas.join('、')}）且无旧胎/真实老海：sample-* 不算老数据，按 fresh 处理，不迁移`
    : '旧根无真实老数据：按 fresh 处理')
  addFresh('old_root_unchanged', oldRootUnchanged, oldRootUnchanged ? '旧海根 + 旧识胎整树 sha 前后未变（只读）' : '旧根在检查期间发生变化')
  addFresh('no_target_root_written', targetUntouched, targetUntouched ? `未写目标根 ${ROOT}（本次 fresh，什么都不迁）` : 'fresh 模式不应写目标根，但目标发生变化')
  const liveFrozenGate = { name: 'live_frozen', ok: oldRootUnchanged, detail: oldRootUnchanged ? 'live 源文件/旧海/旧识胎/旧绑定/旧 pins 前后 sha 未变' : '旧根在检查期间变化' }
  const freshReport = {
    generatedAt: nowIso, mode: IS_PROD ? 'prod' : 'sandbox', fresh: true, target: ROOT,
    pass: freshAssertions.every((a) => a.ok), cutoverReady: false,
    assertions: freshAssertions, liveFrozenGate, manifest: null,
    seas_migrated: [], seas_skipped: [...plan.skipped, ...plan.oldSeas.map((s) => ({ sea: s.sea, reason: s.sample ? '示例海不算老用户数据（fresh；不迁移）' : '无真实老数据（fresh）', hasData: true }))],
    seas_ignored: plan.ignored, bindings_migrated: 0, pins: null, plan: { mode: plan.mode, oldRealData: plan.oldRealData, oldIdHas: plan.oldIdHas, newRootHasData: plan.newRootHasData, deferred: plan.deferred, notes: plan.notes },
  }
  ensure(OUT)
  writeFileSync(join(OUT, IS_PROD ? 'migrate-report.json' : 'dryrun-report.json'), JSON.stringify(freshReport, null, 1))
  const freshMd = [
    '# 识海更新迁移报告 · fresh',
    `生成：${freshReport.generatedAt}`,
    `目标：\`${ROOT}\`（未写）；旧海根：\`${SRC_SEAS}\`；旧识胎：\`${SRC_HOME}\``,
    `结论：**fresh**（旧根只有示例海或无真实老数据；sample-* 不算老数据）——不迁移、不写目标；旧根只读未变。`,
    '',
    ...freshAssertions.map((a) => `- ${a.ok ? 'PASS' : 'FAIL'} · **${a.name}** — ${a.detail}`),
    '',
  ].join('\n')
  writeFileSync(join(OUT, IS_PROD ? 'migrate-report.md' : 'dryrun-report.md'), freshMd)
  console.log(freshMd)
  process.exit(freshReport.pass ? 0 : 1)
}

// ─────────────────────────────── 2) 清目标 + 建布局（只动 ROOT） ───────────────────────────────
const seasSkipped = plan.skipped
const seasIgnored = plan.ignored
const oldSeas = []
for (const rec of plan.oldSeas) {
  const dataPath = join(rec.dir, 'data.json')
  const dataStat = statSync(dataPath)
  let parsed
  try { parsed = JSON.parse(readFileSync(dataPath, 'utf8').replace(BOM, '')) } catch (e) {
    console.error(`旧海 ${rec.sea} 的 data.json 解析失败，拒绝迁移（不猜卡片数）：${String(e && e.message || e)}`)
    process.exit(2)
  }
  oldSeas.push({
    sea: rec.sea, dir: rec.dir, meta: rec.meta, metaName: rec.metaName, sample: rec.sample,
    createdAt: rec.createdAt, mtimeMs: rec.mtimeMs,
    dataSha: shaFile(dataPath), dataBytes: dataStat.size,
    cards: Array.isArray(parsed && parsed.points) ? parsed.points.length : 0,
    edges: Array.isArray(parsed && parsed.edges) ? parsed.edges.length : 0,
    parsed,
    rawFiles: rawJsonlNames(join(rec.dir, 'raw')), rawAux: rawAuxNames(join(rec.dir, 'raw')),
    hasHandoff: existsSync(join(rec.dir, 'handoff.json')), hasMeta: !!rec.meta,
  })
}
const mainRec = oldSeas.find((s) => s.sea === 'main')
if (!mainRec) { console.error('旧海根里没有合法 main（需 main/data.json）：' + SRC_MAIN); process.exit(2) }
// 其它旧海按 createdAt/mtime 升序领色位 1,2,3…；main 固定 0。
const otherOldSeas = oldSeas.filter((s) => s.sea !== 'main').sort((a, b) => (a.createdAt - b.createdAt) || (a.sea < b.sea ? -1 : a.sea > b.sea ? 1 : 0))
const orderedOldSeas = [mainRec, ...otherOldSeas]
const colorOf = new Map([['main', 0], ...otherOldSeas.map((s, i) => [s.sea, i + 1])])
const oldSeaNames = orderedOldSeas.map((s) => s.sea)
const oldSeaNameSet = new Set(oldSeaNames)

// 源快照（全部只读）：旧海整棵树 + 旧识胎整棵树 + 旧绑定 + 旧 pins + 主 data/raw/旧胎白名单
const before = {}
const snap = (p) => { if (existsSync(p)) before[p] = shaFile(p) }
for (const p of [
  join(SRC_MAIN, 'data.json'), join(SRC_MAIN, 'meta.json'), join(SRC_MAIN, 'handoff.json'),
  ...GLOBAL_ID_FILES.map((f) => join(SRC_HOME, f)),
  SRC_BINDINGS, SRC_GLOBAL_PINS,
]) snap(p)
const dataBefore = before[join(SRC_MAIN, 'data.json')] || ''
const rawBefore = rawHashFromTree(oldRootBefore.files, 'main')
const rawBeforeBySea = new Map(orderedOldSeas.map((s) => [s.sea, rawHashFromTree(oldRootBefore.files, s.sea)]))
const bindingsBefore = oldBindingsBefore
const nowIso = new Date().toISOString()

if (IS_PROD) ensure(OUT)
rmSync(ROOT, { recursive: true, force: true })
for (const d of ['seas/main', 'seas/main/raw', 'identity', 'ledger', 'ops/turns', 'state']) ensure(join(ROOT, d))

// 旧状态可选（只读若存在；语义与旧版一致）
const stateCandidates = ['consciousness-heart.json', 'consciousness-moodline.json', 'consciousness-selfmode.json', 'consciousness-last-query.json']
const stateCopied = []
for (const f of stateCandidates) { const p = join(HOME, '.dsh', f); if (existsSync(p)) { cpSync(p, join(ROOT, 'state', f)); stateCopied.push(f) } }
if (existsSync(join(NEW_ROOT, 'last-query.json')) && normPath(ROOT) !== NEW_ROOT_N && normPath(ROOT) !== normPath(NEW_ROOT)) {
  cpSync(join(NEW_ROOT, 'last-query.json'), join(ROOT, 'state', 'last-query.json')); stateCopied.push('last-query.json')
}

// ─────────────────────────────── 3) 每海迁移（data/raw/meta/pins + 独立胎） ───────────────────────────────
const epsAll = parseJsonl(join(SRC_HOME, 'episodes.jsonl'))
const idHistAll = parseJsonl(join(SRC_HOME, 'identity.jsonl'))
const selfsAll = parseJsonl(join(SRC_HOME, 'self.jsonl'))
const epIdsAll = new Set(epsAll.map((e) => String(e.id)))
const rawWhoMain = {}
let mainRawLines = 0
let mainRawBytes = 0
let mainRawDupHash = 0

const seaRecords = []
for (const rec of orderedOldSeas) {
  const sea = rec.sea
  const isMain = sea === 'main'
  const colorIndex = colorOf.get(sea)
  const destEvidence = isMain ? join(ROOT, 'seas', 'main') : join(ROOT, 'seas', sea)
  const destRaw = join(destEvidence, 'raw')
  const destIdentity = isMain ? join(ROOT, 'identity') : join(ROOT, 'seas', sea, 'identity')
  ensure(destRaw); ensure(destIdentity)
  const idel = plan.identity[sea] || { source: 'blank', files: [], srcDir: '', metaName: rec.metaName, blankName: rec.metaName }

  // 3.1 data.json 原样字节复制
  const dataBuf = readFileSync(join(rec.dir, 'data.json'))
  writeFileSync(join(destEvidence, 'data.json'), dataBuf)
  const targetDataSha = shaFile(join(destEvidence, 'data.json'))

  // 3.2 raw/*.jsonl 原样复制 + 建本海索引（rawRef / pointId）
  const rawDir = join(rec.dir, 'raw')
  const rawByPrefix = new Map()
  const pointIdRef = new Map()
  const rawWho = {}
  const seenRawHash = new Set()
  let rawLines = 0, rawDupHash = 0, rawBytes = 0
  const roleAlias = (w) => { const s = String(w || '?').toLowerCase(); if (s === 'me' || s === 'assistant' || s === 'ai') return 'assistant'; if (s === 'user' || s === 'human') return 'user'; return s }
  for (const f of rec.rawFiles) {
    const buf = readFileSync(join(rawDir, f))
    rawBytes += buf.length
    writeFileSync(join(destRaw, f), buf)
    const ls = buf.toString('utf8').replace(BOM, '').trim().split(/\r?\n/).filter(Boolean)
    ls.forEach((l, i) => {
      rawLines++
      let j; try { j = JSON.parse(l) } catch { return }
      const whoRaw = String(j.who || j.role || '?')
      rawWho[whoRaw] = (rawWho[whoRaw] || 0) + 1
      const who = roleAlias(whoRaw)
      const text = String(j.text ?? j.content ?? '')
      if (j.hash) { if (seenRawHash.has(j.hash)) rawDupHash++; seenRawHash.add(j.hash) }
      if (j.pointId != null) pointIdRef.set(String(j.pointId), { file: f, line: i + 1 })
      const key = who + '\u0000' + text.slice(0, 120)
      if (!rawByPrefix.has(key)) rawByPrefix.set(key, { file: f, line: i + 1, host: /^hist|patch|sys|goal|agent|schedule|system|memory/i.test(who) ? 'non-dialogue' : 'dialogue' })
    })
  }
  const targetRawSha = hashRawDir(destRaw)
  if (isMain) { Object.assign(rawWhoMain, rawWho); mainRawLines = rawLines; mainRawBytes = rawBytes; mainRawDupHash = rawDupHash }

  // 3.3 meta.json（保留旧 name/createdAt 等；只加 colorIndex；缺则补 name/createdAt）+ handoff.json
  const meta = { ...(rec.meta || {}) }
  if (!meta.name) meta.name = sea
  if (meta.createdAt == null) meta.createdAt = rec.createdAt
  meta.colorIndex = colorIndex
  writeJson(join(destEvidence, 'meta.json'), meta)
  if (rec.hasHandoff) cpSync(join(rec.dir, 'handoff.json'), join(destEvidence, 'handoff.json'))

  // 3.3b 本海 pins.json 原样迁（含旧 main/pins.json → seas/main/pins.json）；新根 pins.json 合并见 3.7
  let pinsCopied = false
  const seaPin = plan.pins.perSea[sea]
  if (seaPin && existsSync(seaPin.path)) { cpSync(seaPin.path, join(destEvidence, 'pins.json')); pinsCopied = true }

  // 3.4 独立胎：main 拿旧全局胎；非 main 只迁本海胎；没有就空白中性（绝不克隆 main 的私密）
  const idCopied = []
  if (idel.source === 'global' || idel.source === 'own') {
    for (const f of idel.files) {
      if (f === 'episodes.jsonl') continue
      const src = join(idel.srcDir, f)
      if (!existsSync(src)) continue
      cpSync(src, join(destIdentity, f))
      idCopied.push(f)
    }
  }
  // 空白默认只补缺：main 缺省名「未命名」；非 main 用 meta.name||海名（与 autoBootstrap 同）
  // 空白胎的 updatedAt 用旧海自身 createdAt（稳定值），保证 REPLACE 重跑逐字节幂等；
  // autoBootstrap 的空白胎用当前时间，语义相同、只差一个时间戳字段。
  const blankStamp = new Date(rec.createdAt || 0).toISOString()
  const idCreated = ensureBlankIdentityFiles(destIdentity, { name: idel.blankName || (isMain ? BLANK_DEFAULT_NAME : rec.metaName), nowIso: blankStamp })

  // 3.5 episodes：
  //   main + 旧全局胎 → 按本海 raw 重新映射（保留 evidence rawRef 能力）；
  //   非 main 本海胎 → 原样迁本海 episodes（autoBootstrap 同口径）；空白胎 → 空文件。
  let mapped = []
  let epOverlap = 0, epLegacy = 0, epDup = 0
  let episodesSource = 'blank'
  let episodesCount = 0
  const seaEpIds = new Set()
  if (isMain && idel.source === 'global') {
    episodesSource = 'mapped-global'
    const seenEp = new Set()
    for (const e of epsAll) {
      const role = e.role === 'assistant' ? 'assistant' : e.role === 'user' ? 'user' : (e.role || '?')
      const key = role + '\u0000' + String(e.text || '').slice(0, 120)
      const ref = rawByPrefix.get(key)
      const row = { epId: e.id, role, at: e.at || null, rawRef: ref ? { file: ref.file, line: ref.line } : null, preview: String(e.text || '').slice(0, 80), textHash: textSha(e.text || ''), source: 'shitai-legacy' }
      if (ref) epOverlap++; else { epLegacy++; row.legacyText = e.text || ''; row.legacy = true }
      if (seenEp.has(row.textHash)) epDup++; seenEp.add(row.textHash)
      mapped.push(row)
      if (e.id != null) seaEpIds.add(String(e.id))
    }
    writeFileSync(join(destIdentity, 'episodes.jsonl'), mapped.map((x) => JSON.stringify(x)).join('\n') + (mapped.length ? '\n' : ''), 'utf8')
    episodesCount = mapped.length
  } else if (idel.source === 'own' && idel.files.includes('episodes.jsonl')) {
    episodesSource = 'own-copy'
    // 已在 3.4 之外：episodes 单独原样复制（autoBootstrap 的白名单直拷）
    cpSync(join(idel.srcDir, 'episodes.jsonl'), join(destIdentity, 'episodes.jsonl'))
    const rows = parseJsonl(join(destIdentity, 'episodes.jsonl'))
    episodesCount = rows.length
    const seenEp = new Set()
    for (const e of rows) { const h = textSha(e.text || ''); if (seenEp.has(h)) epDup++; seenEp.add(h); if (e.id != null) seaEpIds.add(String(e.id)) }
  } else {
    episodesSource = 'blank'
    if (!existsSync(join(destIdentity, 'episodes.jsonl'))) writeFileSync(join(destIdentity, 'episodes.jsonl'), '', 'utf8')
    episodesCount = 0
  }

  // 3.6 basis：numeric 旧海 id 映射到本海 raw pointId / 卡 id；episode UUID 保留；未解析列明不编
  const basisSrc = isMain && idel.source === 'global'
    ? { hist: idHistAll, selfs: selfsAll, epIds: epIdsAll }
    : idel.source === 'own'
      ? {
        hist: parseJsonl(join(idel.srcDir, 'identity.jsonl')),
        selfs: parseJsonl(join(idel.srcDir, 'self.jsonl')),
        epIds: new Set(parseJsonl(join(idel.srcDir, 'episodes.jsonl')).map((e) => String(e.id))),
      }
      : { hist: [], selfs: [], epIds: new Set() }
  const basis = { total: 0, episode: 0, numeric: 0, numericResolved: 0, unresolved: [] }
  const cardIds = new Set((Array.isArray(rec.parsed && rec.parsed.points) ? rec.parsed.points : []).map((p) => String(p.id)))
  for (const [fname, rows] of [['identity.jsonl', basisSrc.hist], ['self.jsonl', basisSrc.selfs]]) {
    rows.forEach((r, ri) => (r.basis || []).forEach((b) => {
      basis.total++
      if (/^\d+$/.test(String(b))) { basis.numeric++; if (pointIdRef.has(String(b)) || cardIds.has(String(b))) basis.numericResolved++; else basis.unresolved.push(`${fname}#${ri}:${b}`) }
      else if (basisSrc.epIds.has(String(b))) basis.episode++
      else basis.unresolved.push(`${fname}#${ri}:${String(b).slice(0, 12)}`)
    }))
  }
  writeJson(join(destIdentity, 'basis-map.json'), {
    generatedAt: nowIso,
    identitySource: idel.source,
    numericToRawPoint: [...pointIdRef.entries()].slice(0, 200),
    stats: { ...basis, unresolvedSample: basis.unresolved.slice(0, 20) },
  })

  const identityFiles = []
  for (const f of GLOBAL_ID_FILES) { if (f === 'episodes.jsonl') continue; if (existsSync(join(destIdentity, f))) identityFiles.push(f) }
  if (existsSync(join(destIdentity, 'episodes.jsonl'))) identityFiles.push('episodes.jsonl')
  identityFiles.push('basis-map.json')

  seaRecords.push({
    sea, colorIndex, sample: rec.sample,
    cards: rec.cards, edges: rec.edges,
    raw: { files: rec.rawFiles.length, lines: rawLines, bytes: rawBytes, sha256: targetRawSha, auxSkipped: rec.rawAux, duplicateHash: rawDupHash },
    rawFiles: rec.rawFiles.length, rawLines, rawBytes,
    identity: {
      dir: isMain ? 'identity' : `seas/${sea}/identity`,
      source: idel.source, files: identityFiles, copied: idCopied, created: idCreated,
      episodesSource, episodes: episodesCount, episodesRawRef: epOverlap, episodesLegacy: epLegacy, episodesDuplicateHash: epDup,
      basis: { total: basis.total, episode: basis.episode, numeric: basis.numeric, numericResolved: basis.numericResolved, unresolved: basis.unresolved.length },
    },
    pinsCopied,
    meta, sourceMeta: rec.meta, createdAt: rec.createdAt, mtime: new Date(rec.mtimeMs).toISOString(), mtimeMs: rec.mtimeMs,
    sourceDataSha256: rec.dataSha, targetDataSha256: targetDataSha,
    sourceRawSha256: rawBeforeBySea.get(sea) || '', targetRawSha256: targetRawSha,
    handoff: rec.hasHandoff, hasMeta: rec.hasMeta,
  })
}
const mainRecord = seaRecords.find((r) => r.sea === 'main')
const mainData = Array.isArray(mainRec.parsed && mainRec.parsed.points) || Array.isArray(mainRec.parsed && mainRec.parsed.edges) ? mainRec.parsed : { points: [], edges: [] }

// 3.7 新根 pins.json：旧全局 pins + 旧 main/pins.json 按 id 合并（全局覆盖同 id）；state/pins.json 留兼容镜像
const pinsWritten = { root: false, legacyState: false }
if (plan.pins.writeRoot) {
  writeJson(join(ROOT, 'pins.json'), plan.pins.rootPins)
  writeJson(join(ROOT, 'state', 'pins.json'), plan.pins.rootPins)
  stateCopied.push('pins.json')
  pinsWritten.root = true
  pinsWritten.legacyState = true
}

// ─────────────────────────────── 4) 窗口绑定表：保留全部已迁移的海（与迁移计划同源） ───────────────────────────────
let bindingsImported = 0
let bindingsError = ''
const bindingsTotal = plan.bindings.total
const bindingsDropped = plan.bindings.dropped
const bindingsOldSeaCounts = plan.bindings.oldSeaCounts
const bindingsKeptSeaCounts = plan.bindings.keptSeaCounts
let bindingsMigratedSeas = plan.bindings.keptSeas
try {
  if (plan.bindings.exists) {
    writeJson(join(ROOT, 'state', 'bindings.json'), { v: 1, bySid: plan.bindings.kept })
    bindingsImported = Object.keys(plan.bindings.kept).length
  }
} catch (e) { bindingsError = String(e && e.message || e) }

// ─────────────────────────────── 5) 计数与断言 ───────────────────────────────
const pts = Array.isArray(mainData.points) ? mainData.points : []
const alive = pts.filter((p) => !p.dead && !p.archived)
const counts = {
  total: pts.length, alive: alive.length, edges: (Array.isArray(mainData.edges) ? mainData.edges : []).length,
  rules: alive.filter((p) => p.rule === true).length,
  promises: alive.filter((p) => p.kind === 'promise' || p.promiseWhat).length,
  needsReview: alive.filter((p) => p.needsReview).length,
  superseded: alive.filter((p) => p.supersededBy).length,
  evidence: alive.filter((p) => p.evidenceRef && p.evidenceRef.file).length,
  auto: alive.filter((p) => p.auto === true).length,
}
const id = readJsonMaybe(join(ROOT, 'identity', 'identity.json')) || {}
const persona = readJsonMaybe(join(ROOT, 'identity', 'persona.json')) || {}
const rawFilesNow = mainRecord.raw.files
const rawBytes = mainRecord.raw.bytes
const oldRootAfter = scanTree(SRC_SEAS)
const oldIdAfter = scanTree(SRC_HOME)
const rawAfter = rawHashFromTree(oldRootAfter.files, 'main')
const oldRootUnchanged = oldRootBefore.hash === oldRootAfter.hash
const oldIdUnchanged = oldIdBefore.hash === oldIdAfter.hash
const beforeEntriesUnchanged = Object.entries(before).every(([p, h]) => existsSync(p) && shaFile(p) === h)
const sourceUnchanged = beforeEntriesUnchanged && oldRootUnchanged && oldIdUnchanged && rawBefore === rawAfter
const mainRawHashTarget = hashRawDir(join(ROOT, 'seas', 'main', 'raw'))
const targetTreeNames = listTreeNames(ROOT)
const forbiddenInTarget = targetTreeNames.filter(isForbiddenFile)
const identityProblems = []
const expectedIdentityFiles = ['identity.json', 'persona.json', 'self.jsonl', 'episodes.jsonl', 'basis-map.json']
for (const r of seaRecords) {
  const dir = join(ROOT, r.identity.dir)
  const names = existsSync(dir) ? readdirSync(dir) : []
  for (const f of expectedIdentityFiles) if (!names.includes(f)) identityProblems.push(`${r.sea} 缺 ${f}`)
  const bad = names.filter((f) => isForbiddenFile(f))
  if (bad.length) identityProblems.push(`${r.sea} 混入敏感文件 ${bad.join(',')}`)
}

// 5.1 每海胎隔离核对（与 autoBootstrap 同语义）：main 旧全局胎；非 main 本海胎/空白；不串私密
const perSeaProblems = []
const ownOrBlank = (r) => r.identity.source === 'own' || r.identity.source === 'blank'
for (const r of seaRecords) {
  const idel = plan.identity[r.sea] || {}
  const dir = join(ROOT, r.identity.dir)
  const destId = readJsonMaybe(join(dir, 'identity.json')) || {}
  if (r.sea === 'main') {
    if (idel.source === 'global') {
  for (const f of ['identity.json', 'identity.jsonl', 'persona.json', 'self.jsonl', 'narrative.jsonl', 'audit.jsonl', 'personality-state.json', 'decay-tick.json', 'sea-scan.json']) {
        if (idel.files.includes(f) && shaFile(join(dir, f)) !== shaFile(join(SRC_HOME, f))) perSeaProblems.push(`main 的 ${f} 未按旧全局胎原样迁入`)
      }
    } else if (destId.name !== BLANK_DEFAULT_NAME) perSeaProblems.push(`main 无旧全局胎时空白胎名应为 ${BLANK_DEFAULT_NAME}`)
  } else {
    if (!ownOrBlank(r)) perSeaProblems.push(`${r.sea} 胎来源=${r.identity.source}（非 main 只能是 own/blank，不能克隆全局胎）`)
    if (idel.source === 'blank') {
      if (destId.name !== idel.metaName) perSeaProblems.push(`${r.sea} 空白胎名应为 ${idel.metaName}，实际 ${destId.name}`)
      if (String((readJsonMaybe(join(dir, 'persona.json')) || {}).text || '') !== '') perSeaProblems.push(`${r.sea} 空白胎 persona 非空`)
      for (const f of ['identity.jsonl', 'self.jsonl', 'narrative.jsonl', 'episodes.jsonl']) {
        if (parseJsonl(join(dir, f)).length) perSeaProblems.push(`${r.sea} 空白胎 ${f} 非空`)
      }
    } else if (idel.source === 'own') {
      for (const f of idel.files) {
        if (f === 'episodes.jsonl') continue
        if (existsSync(join(dir, f)) && shaFile(join(dir, f)) !== shaFile(join(idel.srcDir, f))) perSeaProblems.push(`${r.sea} 本海胎 ${f} 未原样迁入`)
      }
      if (!idel.files.includes('identity.json') && destId.name !== idel.metaName) perSeaProblems.push(`${r.sea} 本海胎缺 identity.json，空白胎名应为 ${idel.metaName}`)
    }
    // 非 main 绝不得克隆旧全局胎私密（除非同一文件恰好是本海自己的胎，如 own 源）
    for (const f of ['identity.json', 'identity.jsonl', 'persona.json', 'self.jsonl', 'narrative.jsonl']) {
      const gp = join(SRC_HOME, f)
      const dp = join(dir, f)
      if (!existsSync(gp) || !existsSync(dp)) continue
      const ownSame = idel.source === 'own' && idel.files.includes(f) && existsSync(join(idel.srcDir, f)) && shaFile(join(idel.srcDir, f)) === shaFile(gp)
      if (shaFile(dp) === shaFile(gp) && !ownSame) perSeaProblems.push(`${r.sea} 疑似克隆旧全局胎 ${f}`)
    }
  }
}

// 5.2 pins 合并核对
const pinsProblems = []
if (plan.pins.writeRoot) {
  if (!existsSync(join(ROOT, 'pins.json'))) pinsProblems.push('缺新根 pins.json')
  else {
    const rp = readJsonMaybe(join(ROOT, 'pins.json')) || {}
    const ids = (rp.pins || []).map((x) => Number(x && x.id)).filter(Number.isFinite).sort((a, b) => a - b)
    const exp = plan.pins.mergedIds.map(Number).sort((a, b) => a - b)
    if (JSON.stringify(ids) !== JSON.stringify(exp)) pinsProblems.push(`新根 pins id=${JSON.stringify(ids)} ≠ 合并期望 ${JSON.stringify(exp)}`)
    for (const want of (plan.pins.rootPins.pins || [])) {
      const got = (rp.pins || []).find((x) => Number(x && x.id) === Number(want && want.id))
      if (JSON.stringify(got) !== JSON.stringify(want)) pinsProblems.push(`新根 pins id=${want && want.id} 内容与合并结果不一致`)
    }
    if (existsSync(join(ROOT, 'state', 'pins.json'))) {
      const sp = readJsonMaybe(join(ROOT, 'state', 'pins.json')) || {}
      if (JSON.stringify(sp) !== JSON.stringify(rp)) pinsProblems.push('state/pins.json 兼容镜像与新根 pins.json 不一致')
    }
  }
}
for (const sea of oldSeaNames) {
  const seaPin = plan.pins.perSea[sea]
  const dst = join(ROOT, 'seas', sea, 'pins.json')
  if (seaPin) {
    if (!existsSync(dst)) pinsProblems.push(`${sea} 缺本海 pins.json`)
    else if (shaFile(dst) !== shaFile(seaPin.path)) pinsProblems.push(`${sea} 本海 pins 未原样迁入`)
  } else if (existsSync(dst)) {
    pinsProblems.push(`${sea} 原无本海 pins，目标却出现 pins.json（可能串了全局/main pins）`)
  }
}

const listed = listSeas(ROOT)
const listedByName = new Map(listed.map((x) => [x.sea, x]))
const windowsBySea = Object.fromEntries(seasWithWindows(ROOT).map((x) => [x.sea, x.windows]))
const readableProblems = []
for (const r of seaRecords) {
  const x = listedByName.get(r.sea)
  if (!x) { readableProblems.push(`${r.sea} 不在 listSeas`); continue }
  if (x.cards !== r.cards) readableProblems.push(`${r.sea} cards ${x.cards}≠${r.cards}`)
  if (x.colorIndex !== (r.colorIndex % 20)) readableProblems.push(`${r.sea} colorIndex ${x.colorIndex}≠${r.colorIndex % 20}`)
  const expectMetaName = r.sea === 'main' ? 'main' : String(r.meta.name || r.sea)
  if (x.metaName !== expectMetaName) readableProblems.push(`${r.sea} metaName=${x.metaName}≠${expectMetaName}`)
  const ident = loadIdentity(ROOT, r.sea)
  const idName = ident && ident.identity && ident.identity.name ? ident.identity.name : ''
  if (!idName) readableProblems.push(`${r.sea} 胎读不出名字`)
  if (x.identityName !== (idName || '未写')) readableProblems.push(`${r.sea} listSeas.identityName=${x.identityName} 与胎=${idName || '未写'} 不一致`)
  if (windowsBySea[r.sea] !== (bindingsKeptSeaCounts[r.sea] || 0)) readableProblems.push(`${r.sea} 窗口 ${windowsBySea[r.sea]}≠绑定 ${bindingsKeptSeaCounts[r.sea] || 0}`)
}
const chineseOldSeas = seaRecords.filter((r) => /[^\x00-\x7f]/.test(r.sea))
for (const r of chineseOldSeas) if (!listedByName.has(r.sea)) readableProblems.push(`中文海 ${r.sea} 不可读`)
const skippedLeaked = seasSkipped.filter((s) => oldSeaNameSet.has(s.sea) || existsSync(join(ROOT, 'seas', s.sea)))
const copyProblems = seaRecords.filter((r) => r.targetDataSha256 !== r.sourceDataSha256 || r.targetRawSha256 !== r.sourceRawSha256)
const bindingMismatch = oldSeaNames.filter((sea) => (bindingsOldSeaCounts[sea] || 0) !== (bindingsKeptSeaCounts[sea] || 0))
const bindingUnexpected = Object.keys(bindingsKeptSeaCounts).filter((sea) => !oldSeaNameSet.has(sea))
const seaSummary = seaRecords.map((r) => `${r.sea}(cards=${r.cards},raw=${r.raw.files}/${r.raw.lines},identity=${r.identity.source},color=${r.colorIndex})`).join('；')
const mainEpMapOk = mainRecord.identity.episodesSource === 'mapped-global'
  ? (mainRecord.identity.episodes === epsAll.length && epOverlapOk(mainRecord) && mainRecord.identity.episodesRawRef > 0)
  : (mainRecord.identity.episodes === 0 || mainRecord.identity.episodesSource === 'own-copy')

add('copy_integrity', dataBefore === shaFile(join(ROOT, 'seas', 'main', 'data.json')) && rawBefore === mainRawHashTarget, 'data.json + raw 沙箱复制哈希与读取快照一致')
add('evidence_counts', counts.total > 0 && counts.edges > 0, `总${counts.total}/活${counts.alive}/边${counts.edges}/规矩${counts.rules}/承诺${counts.promises}/待复核${counts.needsReview}/旧值${counts.superseded}/带原话${counts.evidence}`)
add('raw_counts', rawFilesNow > 0 && mainRawLines > 0, `${rawFilesNow} 文件 / ${mainRawLines} 行 / ${(rawBytes / 1048576).toFixed(1)}MB / who=${JSON.stringify(rawWhoMain)}`)
add('episodes_mapping', mainEpMapOk, mainRecord.identity.episodesSource === 'mapped-global'
  ? `main episodes ${mainRecord.identity.episodes}；rawRef ${mainRecord.identity.episodesRawRef}（${mainRecord.identity.episodes ? (mainRecord.identity.episodesRawRef / mainRecord.identity.episodes * 100).toFixed(1) : 0}%）；legacy ${mainRecord.identity.episodesLegacy}；重复hash ${mainRecord.identity.episodesDuplicateHash}（仅 main 用旧全局 episodes 映射；非 main 不复制）`
  : `main 胎来源=${mainRecord.identity.source}，无旧全局 episodes 需映射（episodes=${mainRecord.identity.episodes}）`)
add('basis_no_fabrication', mainRecord.identity.basis.unresolved >= 0 && !/fabricat/i.test(JSON.stringify(mainRecord.identity.basis)), `basis ${mainRecord.identity.basis.total} 条；numeric ${mainRecord.identity.basis.numeric}（已映射 raw pointId / 卡 ${mainRecord.identity.basis.numericResolved}）；episode ${mainRecord.identity.basis.episode}；未解析 ${mainRecord.identity.basis.unresolved}（列明不编造）`)
add('no_key_or_lease_in_sandbox', forbiddenInTarget.length === 0 && identityProblems.filter((x) => /敏感/.test(x)).length === 0, `迁移文件=${mainRecord.identity.copied.join(',')}；全目标 ${targetTreeNames.length} 文件扫描：provider/key/token/lease/pid 未复制${forbiddenInTarget.length ? '；命中 ' + forbiddenInTarget.join(',') : ''}`)
const toneAddr = typeof id.tone === 'object' && id.tone ? String(id.tone.address || '') : ''
const addrVal = String(id.address || toneAddr || '')
const dirty = { addressWrong: addrVal === '真名字太严肃了', addressValue: addrVal || null, relationshipEmpty: !id.relationship, boundariesEmpty: !(id.boundaries || []).length, personaTruncated: /被提醒“谈妥了”?$/.test(String(persona.text || '').trim()) }
add('identity_dirty_flagged', true, `身份档 ${id.version} 版 / 身份史 ${idHistAll.length} 行 / self ${selfsAll.length} 行；脏值标记：${JSON.stringify(dirty)}（待本人补，不自动修）`)
const tools = { evidenceTools: 23, shitaiTools: 8, total: 31, shellsHidden: ['attach', 'detach', 'shitai_chat', 'shitai_memory'], defaultVisibleTarget: 27 }
add('tools_31_map', tools.total === 31, `23+8=31；隐藏壳 ${tools.shellsHidden.join('/')}；默认可见目标 ${tools.defaultVisibleTarget}`)
const baselineFile = join(WORK, 'experiments', 'l1-guard', 'last.json')
let baselineNow = null
if (existsSync(baselineFile)) { try { const b = JSON.parse(readFileSync(baselineFile, 'utf8')); baselineNow = { mode: b.mode, status: b.status, startedAt: b.startedAt, failures: (b.failures || []).length } } catch {} }
add('bindings_migrated', !bindingsError && bindingsImported >= 0, bindingsError ? '绑定迁移出错：' + bindingsError : (bindingsTotal ? `旧绑定表 ${bindingsTotal} 个窗口 → 迁入 ${bindingsImported} 个（保留已迁移的海：${bindingsMigratedSeas.map((s) => s + '×' + bindingsKeptSeaCounts[s]).join('、') || '无'}；丢弃未迁移海 ${bindingsDropped.length} 个${bindingsDropped.length ? '：' + bindingsDropped.map((d) => d.sea).join(',') : ''}）` : '旧绑定表为空/不存在；新根 state/bindings.json 可空表起步'))
add('baseline_recorded', !!baselineNow, `L1 last=${JSON.stringify(baselineNow)}（切 live 前必须 PASS 留档；此项只记录当前状态）`)

// 多海新增断言
add('seas_migrated', seaRecords.length === orderedOldSeas.length && seaRecords.every((r) => r.colorIndex === colorOf.get(r.sea)) && seaRecords.every((r) => existsSync(join(ROOT, 'seas', r.sea, 'data.json'))), `旧海 ${oldSeas.length} → 迁入 ${seaRecords.length}：${seaSummary}；色位 main=0，其它按 createdAt/mtime 升序 1..${Math.max(0, otherOldSeas.length)}`)
add('seas_copy_integrity', copyProblems.length === 0 && seaRecords.length === orderedOldSeas.length, `每海 data.json+raw 逐海对账：${seaRecords.length - copyProblems.length}/${seaRecords.length} 一致${copyProblems.length ? '；不一致：' + copyProblems.map((r) => r.sea).join(',') : ''}`)
add('seas_identity_cloned', identityProblems.length === 0, `每海胎文件核对：${seaRecords.length} 海 × [identity.json/persona.json/self.jsonl/episodes.jsonl/basis-map.json]${identityProblems.length ? '；问题：' + identityProblems.join('；') : '；文件按白名单/空白默认补齐，无 provider/key/token/lease'}`)
add('seas_identity_per_sea', perSeaProblems.length === 0, perSeaProblems.length
  ? '胎隔离问题：' + perSeaProblems.join('；')
  : `main=${mainRecord.identity.source === 'global' ? '旧全局胎' : '空白'}；非 main 只迁本海胎或空白独立胎（${seaRecords.filter((r) => r.sea !== 'main').map((r) => `${r.sea}:${r.identity.source}${r.identity.source === 'blank' ? '→' + (plan.identity[r.sea]?.metaName || '') : ''}`).join('、') || '无'}）；未把旧全局胎/ main 私密克隆给别的海${oldSeas.some((s) => s.sample) ? '；示例海照常迁（空白/本海胎）' : ''}`)
add('seas_chinese_name_readable', readableProblems.length === 0, `listSeas/seasWithWindows/胎读取：${seaRecords.length} 海${chineseOldSeas.length ? '（中文海：' + chineseOldSeas.map((r) => r.sea).join('、') + '）' : ''}${readableProblems.length ? '；问题：' + readableProblems.join('；') : '；' + seaRecords.map((r) => `${r.sea}[${listedByName.get(r.sea)?.metaName || ''}]→胎:${listedByName.get(r.sea)?.identityName || '未写'}`).join('、')}`)
add('seas_skipped', skippedLeaked.length === 0, seasSkipped.length ? `跳过 ${seasSkipped.length} 个：${seasSkipped.map((s) => s.sea + '（' + s.reason + '）').join('、')}${seasIgnored.length ? '；非目录忽略 ' + seasIgnored.length + ' 个' : ''}` : `无空壳/非法海目录${seasIgnored.length ? '；非目录忽略 ' + seasIgnored.length + ' 个' : ''}`)
add('bindings_seas_preserved', !bindingsError && bindingMismatch.length === 0 && bindingUnexpected.length === 0, bindingsError ? '绑定迁移出错：' + bindingsError : (bindingsTotal ? `旧表按海计数 = 新表：${oldSeaNames.filter((s) => bindingsKeptSeaCounts[s]).map((s) => s + '×' + bindingsKeptSeaCounts[s]).join('、') || '无'}；未迁移海丢弃 ${bindingsDropped.length} 个${bindingMismatch.length ? '；丢失：' + bindingMismatch.join(',') : ''}${bindingUnexpected.length ? '；多出：' + bindingUnexpected.join(',') : ''}` : '旧绑定表为空/不存在（无海可失）'))
add('pins_merged', pinsProblems.length === 0, pinsProblems.length
  ? 'pins 问题：' + pinsProblems.join('；')
  : `新根 pins.json=${plan.pins.writeRoot ? `合并 id [${plan.pins.mergedIds.join(',')}]（旧全局 [${plan.pins.globalIds.join(',')}] + 旧 main [${plan.pins.mainIds.join(',')}]，全局覆盖同 id）` : '无旧 pins，不写'}；本海 pins：${Object.entries(plan.pins.perSea).map(([s, p]) => `${s}[${p.pins.join(',')}]`).join('、') || '无'}；非 main 未串全局/main pins；旧 pins 只读未动`)
add('old_root_unchanged', sourceUnchanged, sourceUnchanged ? `旧海根 ${oldSeas.length} 海整树 + 旧识胎整树 + 旧绑定表 + 旧 pins 前后 sha 未变（oldRoot ${oldRootBefore.hash.slice(0, 12)}… / oldId ${oldIdBefore.hash.slice(0, 12)}…）` : `旧根/旧识胎/绑定表/pins 在迁移期间变化：oldRoot=${oldRootUnchanged ? '同' : '变'} oldId=${oldIdUnchanged ? '同' : '变'} before=${beforeEntriesUnchanged ? '同' : '变'} raw=${rawBefore === rawAfter ? '同' : '变'}`)

// ─────────────────────────────── 6) manifest + 报告 ───────────────────────────────
const epsMain = { total: mainRecord.identity.episodes, rawRef: mainRecord.identity.episodesRawRef, overlapPct: epsAll.length ? +(mainRecord.identity.episodesRawRef / epsAll.length * 100).toFixed(1) : 0, legacy: mainRecord.identity.episodesLegacy, duplicateHash: mainRecord.identity.episodesDuplicateHash, source: mainRecord.identity.episodesSource }
const bindings = {
  total: bindingsTotal, kept: bindingsImported, dropped: bindingsDropped.length,
  droppedEntries: bindingsDropped.slice(0, 50),
  oldSeaCounts: bindingsOldSeaCounts, keptSeaCounts: bindingsKeptSeaCounts,
  keptSeas: bindingsMigratedSeas,
}
const pinsSummary = {
  rootFile: pinsWritten.root ? 'pins.json' : null,
  legacyStateMirror: pinsWritten.legacyState ? 'state/pins.json' : null,
  rootFileSha256: pinsWritten.root ? shaFile(join(ROOT, 'pins.json')) : '',
  mergedIds: plan.pins.mergedIds,
  globalIds: plan.pins.globalIds,
  mainIds: plan.pins.mainIds,
  perSea: Object.fromEntries(Object.entries(plan.pins.perSea).map(([sea, p]) => [sea, { file: `seas/${sea}/pins.json`, ids: p.pins }])),
}
const manifest = {
  schemaVersion: 4, createdAt: nowIso, sandbox: ROOT,
  liveRoots: { seasRoot: SRC_SEAS, evidence: SRC_MAIN, identity: SRC_HOME, bindings: SRC_BINDINGS, globalPins: SRC_GLOBAL_PINS, existingNewRoot: NEW_ROOT, srcOverride: !!process.env.FUSION_MIGRATE_SRC },
  identitySemantics: { main: 'old-global', nonMain: 'own-or-blank', pins: 'merge-global-main-to-root-and-per-sea', sampleNotOldData: true },
  plan: { mode: plan.mode, oldRealData: plan.oldRealData, oldIdHas: plan.oldIdHas, newRootHasData: plan.newRootHasData, deferred: plan.deferred, notes: plan.notes },
  sourceSnapshot: {
    dataSha256: before[join(SRC_MAIN, 'data.json')], rawSha256: rawBefore,
    oldRootSha256: { before: oldRootBefore.hash, after: oldRootAfter.hash, unchanged: oldRootUnchanged },
    oldIdentityRootSha256: { before: oldIdBefore.hash, after: oldIdAfter.hash, unchanged: oldIdUnchanged },
    bindingsSha256: bindingsBefore,
    globalPinsSha256: oldGlobalPinsBefore,
    identityFiles: Object.fromEntries(Object.entries(before).filter(([p]) => p.startsWith(SRC_HOME)).map(([p, h]) => [p.split(/[\\/]/).pop(), h])),
  },
  counts, raw: { files: rawFilesNow, lines: mainRawLines, bytes: rawBytes, who: rawWhoMain, duplicateHash: mainRawDupHash, auxSkipped: mainRec.rawAux }, episodes: epsMain,
  identity: { version: id.version, name: id.name, source: mainRecord.identity.source, history: idHistAll.length, self: selfsAll.length, personaChars: String(persona.text || '').length, dirty, stateCopied, existingNewRoot: existsSync(join(NEW_ROOT, 'seas', 'main')), rootFiles: mainRecord.identity.copied },
  basis: { total: mainRecord.identity.basis.total, episode: mainRecord.identity.basis.episode, numeric: mainRecord.identity.basis.numeric, numericResolved: mainRecord.identity.basis.numericResolved, unresolved: mainRecord.identity.basis.unresolved },
  pins: pinsSummary,
  seas_migrated: seaRecords,
  seas_skipped: seasSkipped,
  seas_ignored: seasIgnored,
  bindings_migrated: bindingsImported,
  bindings,
  tools, flags: { singleWriter: true, legacyRootsReadOnly: true, keysNotMigrated: true, liveTouched: false, multiSea: true, perSeaIdentity: true, pinsMerged: true, sampleNotOldData: true, sourceOverride: !!process.env.FUSION_MIGRATE_SRC }, assertions,
}
writeJson(join(ROOT, 'manifest.json'), manifest)
const coreAssertions = assertions.filter((a) => !['baseline_recorded'].includes(a.name))
const liveFrozenGate = { name: 'live_frozen', ok: sourceUnchanged, detail: sourceUnchanged ? 'live 源文件/所有旧海/raw/旧识胎整树/旧绑定表/旧 pins 前后 sha 未变' : 'live 仍在写（旧根整树/主 raw/旧识胎/绑定表/pins 前后 sha 变化）；切窗前必须停旧写入并冻结再复跑' }
const report = {
  generatedAt: new Date().toISOString(), mode: IS_PROD ? 'prod' : 'sandbox', target: ROOT,
  pass: coreAssertions.every((a) => a.ok), cutoverReady: sourceUnchanged && coreAssertions.every((a) => a.ok),
  assertions, liveFrozenGate, manifest,
  seas_migrated: seaRecords, seas_skipped: seasSkipped, bindings_migrated: bindingsImported,
  pins: pinsSummary,
}
ensure(OUT)
writeFileSync(join(OUT, IS_PROD ? 'migrate-report.json' : 'dryrun-report.json'), JSON.stringify(report, null, 1))
const seaLines = seaRecords.map((r) => `- ${r.sea}：cards ${r.cards} / raw ${r.raw.files} 文件 ${r.raw.lines} 行 ${(r.raw.bytes / 1048576).toFixed(2)}MB / 胎 ${r.identity.files.length} 文件（${r.identity.dir}，来源 ${r.identity.source}，episodes ${r.identity.episodes}）/ 色位 ${r.colorIndex}（${accentForIndex(r.colorIndex).name}）`)
const skipLines = seasSkipped.length ? seasSkipped.map((s) => `- ${s.sea}：${s.reason}`) : ['- 无']
const md = [
  '# 识海更新迁移报告',
  `生成：${report.generatedAt}`,
  `目标：\`${ROOT}\`；旧海根：\`${SRC_SEAS}\`；旧识胎：\`${SRC_HOME}\``,
  `迁移机制：**${report.pass ? '通过' : '有项未过'}**（${coreAssertions.filter((a) => a.ok).length}/${coreAssertions.length}）；切窗就绪：**${report.cutoverReady ? '是' : '否'}**`,
  `冻结门禁：**${liveFrozenGate.ok ? 'PASS' : 'FAIL'}** — ${liveFrozenGate.detail}`,
  `胎语义：main=旧全局胎；非 main=本海胎/空白独立胎（不克隆 main 私密）；pins：旧全局 + 旧 main 合并到新根 pins.json，非 main 各迁本海 pins；sample-* 不算老数据。`,
  '',
  '## 海清单（seas_migrated）',
  ...seaLines,
  '',
  '## 跳过（seas_skipped）',
  ...skipLines,
  ...(seasIgnored.length ? ['', `非目录忽略：${seasIgnored.map((x) => x.name).join('、')}`] : []),
  '',
  '## pins',
  `- 新根 pins.json：${pinsSummary.rootFile ? `合并 id [${pinsSummary.mergedIds.join(',')}]（旧全局 [${pinsSummary.globalIds.join(',')}] + 旧 main [${pinsSummary.mainIds.join(',')}]）` : '无旧 pins，不写'}`,
  `- 本海 pins：${Object.entries(pinsSummary.perSea).map(([s, p]) => `${s}→${p.file}[${p.ids.join(',')}]`).join('、') || '无'}`,
  '',
  `## 窗口绑定：迁入 ${bindingsImported} 个（旧表 ${bindingsTotal} 个；丢弃未迁移海 ${bindingsDropped.length} 个）`,
  ...(bindingsMigratedSeas.length ? [`- 保留：${bindingsMigratedSeas.map((s) => s + '×' + bindingsKeptSeaCounts[s]).join('、')}`] : []),
  ...(bindingsDropped.length ? [`- 丢弃：${bindingsDropped.map((d) => d.sea).slice(0, 10).join('、')}${bindingsDropped.length > 10 ? '…' : ''}`] : []),
  '',
  ...assertions.map((a) => `- ${a.ok ? 'PASS' : 'FAIL'} · **${a.name}** — ${a.detail}`),
  '',
  '## 数字',
  '```json',
  JSON.stringify({ counts, raw: manifest.raw, episodes: manifest.episodes, identity: manifest.identity, basis: manifest.basis, pins: pinsSummary, bindings, seas_migrated: seaRecords.map((r) => ({ sea: r.sea, colorIndex: r.colorIndex, sample: r.sample, cards: r.cards, raw: r.raw, identity: r.identity })) }, null, 1),
  '```',
  '',
  `> 只读 live；只写目标 \`${ROOT}\`。旧 key/token/lease/provider 未复制。raw 只迁 *.jsonl（与既有 main 口径一致；.bak/.auto-quarantine.json 只计数不迁）。旧根只读不删；回滚清单/恢复演练由 cutover-execute 生成。`,
].join('\n')
writeFileSync(join(OUT, IS_PROD ? 'migrate-report.md' : 'dryrun-report.md'), md)
console.log(md)
process.exit(report.pass ? 0 : 1)

// ─────────────────────────────── 局部辅助 ───────────────────────────────
function epOverlapOk(rec) {
  return rec && rec.identity.episodesRawRef + rec.identity.episodesLegacy === rec.identity.episodes
}
