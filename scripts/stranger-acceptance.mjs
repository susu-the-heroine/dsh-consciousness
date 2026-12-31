#!/usr/bin/env node
/**
 * stranger-acceptance.mjs — 陌生 HOME 全流程验收（可重复，自动建临时 HOME 并清理）
 *
 * 覆盖：
 *   fresh    空 HOME → autoBootstrap → 白板 main（中性名、0 卡、无私人词）；默认面板数据/HTML 能构建
 *   samples  fresh 后 only main、无 sample-*；旧根只有 sample-* 按 fresh；老用户带 sample-* 迁移保留；
 *            新根只有 sample-* 不算 already；入口顺序（startupBootstrap 在 ensureSamples 之前）+ 默认不装示例
 *   upgrade  旧根 main + 2 旧海 + .shitai + 绑定 + raw → deferred → force 迁移 → 海/记忆/身份/绑定/raw/
 *            旧根哈希不变/备份/幂等；4 海切换（迁移 3 海 + 新建克隆胎海）
 *   failure  单海复制失败 → partial（旧根/备份在）；备份目标被占 → 不写新根（失败安全）
 *   http     8796 预览（C2_BIND_ROOT/PROPOSAL_ROOT/TURN_ROOT → 临时根）验证 /?sea=、/consciousness/star、
 *            /api/search、/api/seas、/api/bindings 与面板静态脚本；主海被服务器硬编码到 live → 不请求、记限制
 *   privacy  数据/结果里不出现 3 个作者私人词和绝对作者路径（模板里的静态回退串单独标红）
 *
 * 运行：node scripts/stranger-acceptance.mjs [--keep] [--no-server] [--port=8796]
 * 输出：stdout 一份 JSON；退出码 0=无失败，1=有失败项（跳过/限制不算失败）。
 * 原则：不读写真实 HOME 的 live / 真新根；所有 HOME 都在临时沙箱里；HTTP 只请求临时根里的非 main 海。
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync, copyFileSync, cpSync, utimesSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawn, spawnSync } from 'node:child_process'
import net from 'node:net'

/* ------------------------------ 参数 ------------------------------ */
const RAW_ARGS = process.argv.slice(2)
const ARGS = new Set(RAW_ARGS)
if (ARGS.has('--help') || ARGS.has('-h')) {
  console.log('用法：node scripts/stranger-acceptance.mjs [--keep] [--no-server] [--port=8796]')
  console.log('  --keep        保留下次排查用的临时沙箱（默认跑完自动删）')
  console.log('  --no-server   不起 8796 预览；4 海切换仍用进程内建海/绑定验证')
  console.log('  --port=N      预览首选端口（默认 8796；占用时自动顺延）')
  process.exit(0)
}
const OPT = { keep: ARGS.has('--keep'), server: !ARGS.has('--no-server'), port: 8796 }
for (const a of RAW_ARGS) {
  if (a.startsWith('--port=')) {
    const n = Number(a.slice('--port='.length))
    if (Number.isFinite(n) && n > 0 && n < 65536) OPT.port = Math.floor(n)
  }
}

/* ------------------------------ 沙箱与隔离 ------------------------------ */
const HERE = dirname(fileURLToPath(import.meta.url))
const WORK = resolve(HERE, '..')
const REAL_HOME = homedir() // 改 env 之前先记住，只用于隔离守卫，不写进结果
const SANDBOX = mkdtempSync(join(tmpdir(), 'c2-stranger-acceptance-'))
const NEUTRAL_HOME = join(SANDBOX, 'neutral-home')
mkdirSync(NEUTRAL_HOME, { recursive: true })

function addAliasVariants(set, p) {
  const s = String(p || '')
  if (!s) return
  // 原样、正斜杠、JSON 转义后的双反斜杠（bootstrap.json 里路径是转义的）
  for (const v of [s, s.replace(/\\/g, '/'), s.replace(/\\/g, '\\\\')]) set.add(v)
}
const SANDBOX_ALIASES = new Set()
for (const p of [SANDBOX, resolve(SANDBOX), join(tmpdir(), basename(SANDBOX))]) addAliasVariants(SANDBOX_ALIASES, p)
try { if (existsSync(SANDBOX)) addAliasVariants(SANDBOX_ALIASES, realpathSync(SANDBOX)) } catch {}
const WORK_ALIASES = new Set()
addAliasVariants(WORK_ALIASES, WORK)
const REAL_HOME_ALIASES = new Set()
addAliasVariants(REAL_HOME_ALIASES, REAL_HOME)

// 隔离守卫：沙箱绝不能落在真实 .dsh / .shitai / 桌面 / 工作区里
const GUARDED = [join(REAL_HOME, '.dsh'), join(REAL_HOME, '.shitai'), join(REAL_HOME, 'Desktop'), WORK].map((p) => resolve(p).toLowerCase())
const SANDBOX_NORM = resolve(SANDBOX).toLowerCase()
if (SANDBOX_NORM === resolve(REAL_HOME).toLowerCase() || GUARDED.some((p) => SANDBOX_NORM === p || SANDBOX_NORM.startsWith(p + sep))) {
  throw new Error('沙箱落在受保护目录里，拒绝运行：' + SANDBOX)
}

/* ------------------------------ 私人词 / 作者路径检查 ------------------------------ */
// 受检的 3 个作者私人词；标签只用于输出，输出里永远不回显原词。
const PRIVATE_WORDS = [
  { label: 'author-handle', word: '苏苏侠' },
  { label: 'persona-name', word: '大肥鱼' },
  { label: 'location', word: '经十路' },
]
// 绝对作者路径：作者家目录绝对路径、作者仓库绝对路径、作者旧根绝对路径。
const AUTHOR_PATH_RES = [
  /[A-Za-z]:[\\/]+Users[\\/]+Administrator(?:[\\/]|$)/gi,
  /[A-Za-z]:[\\/][^\s"'<>|]*?dsh-consciousness2-work/gi,
  /[A-Za-z]:[\\/][^\s"'<>|]*?\.dsh[\\/]+consciousness-seas/gi,
  /[A-Za-z]:[\\/][^\s"'<>|]*?\.shitai/gi,
]

const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
function replaceLiterals(text, aliases, repl) {
  let t = String(text ?? '')
  const list = [...aliases].filter(Boolean).sort((a, b) => b.length - a.length)
  for (const a of list) t = t.replace(new RegExp(escapeRe(a), 'gi'), repl)
  return t
}
/** 扫描/比对用：把临时沙箱路径换成 <TEMP>，避免误报成“作者绝对路径”；真实作者路径保持原样以便命中。 */
function scrubForScan(text) {
  return replaceLiterals(text, SANDBOX_ALIASES, '<TEMP>')
}
/** 输出用：沙箱→<TEMP>，仓库→<WORK>，真实家目录→<USER_HOME>；保证 stdout/报告里没有绝对作者路径。 */
function scrubForOutput(text) {
  let t = replaceLiterals(text, SANDBOX_ALIASES, '<TEMP>')
  t = replaceLiterals(t, WORK_ALIASES, '<WORK>')
  t = replaceLiterals(t, REAL_HOME_ALIASES, '<USER_HOME>')
  return t
}
function countOccurrences(text, word) {
  let n = 0, i = 0
  const t = String(text ?? '')
  while ((i = t.indexOf(word, i)) !== -1) { n++; i += word.length }
  return n
}
/** 只返回计数和标签，不返回命中原文。 */
function scanPrivacy(text) {
  const t = String(text ?? '')
  const byLabel = {}
  let privateTotal = 0
  for (const p of PRIVATE_WORDS) {
    const n = countOccurrences(t, p.word)
    byLabel[p.label] = n
    privateTotal += n
  }
  let authorPaths = 0
  for (const re of AUTHOR_PATH_RES) {
    const m = t.match(re)
    if (m) authorPaths += m.length
  }
  return { private: byLabel, privateTotal, authorPaths }
}

/* ------------------------------ 通用小工具 ------------------------------ */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex')
const shaFile = (p) => sha256(readFileSync(p))
const sha12 = (p) => { try { return shaFile(p).slice(0, 12) } catch { return '' } }
const jsonSame = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const sorted = (arr) => [...arr].sort()
const relSandbox = (p) => relative(SANDBOX, p).replace(/\\/g, '/')
const errText = (e) => String((e && (e.code ? e.code + ': ' : '') + (e.message || e)) || e).slice(0, 240)

function walkFiles(dir, base = dir, out = []) {
  let ents
  try { ents = readdirSync(dir, { withFileTypes: true }) } catch { return out }
  ents.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  for (const e of ents) {
    const p = join(dir, e.name)
    if (e.isDirectory()) walkFiles(p, base, out)
    else if (e.isFile()) out.push(relative(base, p).replace(/\\/g, '/'))
  }
  return out
}
function treeStats(dir) {
  const files = walkFiles(dir)
  let bytes = 0
  for (const f of files) { try { bytes += statSync(join(dir, f)).size } catch {} }
  return { files, count: files.length, bytes }
}
function hashTree(dir) {
  const files = {}
  let bytes = 0
  const list = walkFiles(dir)
  for (const rel of list) {
    try {
      const buf = readFileSync(join(dir, rel))
      files[rel] = { sha: sha256(buf), bytes: buf.length }
      bytes += buf.length
    } catch (e) { files[rel] = { error: errText(e), bytes: 0 } }
  }
  const hash = sha256(Object.entries(files).map(([k, v]) => k + ':' + (v.sha || v.error || '')).join('\n'))
  return { hash, files, count: list.length, bytes }
}
function readTextTree(dir) {
  const out = []
  for (const rel of walkFiles(dir)) {
    try { out.push({ rel, text: readFileSync(join(dir, rel), 'utf8') }) } catch {}
  }
  return out
}
function writeJson(p, obj) { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, JSON.stringify(obj, null, 1), 'utf8') }
function writeText(p, text) { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text, 'utf8') }
function writeJsonl(p, rows) { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8') }
function mkdirp(p) { mkdirSync(p, { recursive: true }) }
function touchNow(p) { try { const now = new Date(); utimesSync(p, now, now) } catch {} }

function childEnv(home, extra = {}) {
  const env = { ...process.env }
  for (const k of ['CONSCIOUSNESS_HOME', 'CONSCIOUSNESS_ASSETS', 'C2_BIND_ROOT', 'C2_PROPOSAL_ROOT', 'C2_TURN_ROOT', 'C2_AUTO_BOOTSTRAP', 'C2_INSTALL_SAMPLES', 'C2_FUSION_PANEL', 'C2_PANEL_ACTIONS', 'PANEL_V04_PORT']) delete env[k]
  env.USERPROFILE = home
  env.HOME = home
  Object.assign(env, extra)
  return env
}

/* ------------------------------ 结果容器 / 检查器 ------------------------------ */
const result = {
  tool: 'stranger-acceptance',
  at: new Date().toISOString(),
  meta: { node: process.version, platform: process.platform, args: RAW_ARGS, sandboxKept: OPT.keep, liveRead: false },
  summary: {},
  checks: [],
  skipped: [],
  timingMs: {},
  dataScale: {},
  source: {},
  scenarios: {},
  http: { requests: [], skipped: [] },
  privacy: { groups: {}, hits: [] },
  limits: [],
  output: {},
}
const checks = result.checks
function check(group, id, ok, want, got) {
  const c = { group, id, pass: !!ok }
  if (want !== undefined) { c.want = want; c.got = got }
  checks.push(c)
  return !!ok
}
function checkEq(group, id, got, want) {
  return check(group, id, jsonSame(got, want), want, got)
}
function skip(id, reason) {
  result.skipped.push({ id, reason: scrubForOutput(reason) })
}
const TIMING = {}
function timeGroup(name, t0) { TIMING[name] = Date.now() - t0 }

/* ------------------------------ 隐私扫描累计 ------------------------------ */
function emptyPrivacyGroup() { return { sources: 0, bytes: 0, private: Object.fromEntries(PRIVATE_WORDS.map((p) => [p.label, 0])), privateTotal: 0, authorPaths: 0, hits: [] } }
const PRIV = {
  freshData: emptyPrivacyGroup(),
  freshHtml: emptyPrivacyGroup(),
  upgradeData: emptyPrivacyGroup(),
  httpData: emptyPrivacyGroup(),
  panelHtml: emptyPrivacyGroup(),
  samplesData: emptyPrivacyGroup(),
}
function scanInto(groupName, source, rawText) {
  const g = PRIV[groupName]
  const text = scrubForScan(rawText)
  const s = scanPrivacy(text)
  g.sources += 1
  g.bytes += Buffer.byteLength(text)
  g.privateTotal += s.privateTotal
  g.authorPaths += s.authorPaths
  for (const [k, v] of Object.entries(s.private)) g.private[k] = (g.private[k] || 0) + v
  if (s.privateTotal || s.authorPaths) {
    const hit = { group: groupName, source, private: s.private, authorPaths: s.authorPaths }
    g.hits.push(hit)
    result.privacy.hits.push(hit)
  }
  return s
}
function scanFilesInto(groupName, rootDir, prefix = '') {
  for (const { rel, text } of readTextTree(rootDir)) scanInto(groupName, prefix + rel, text)
}
function scanJsonInto(groupName, source, obj) { scanInto(groupName, source, JSON.stringify(obj)) }

/* ------------------------------ 私有词自检（输出前） ------------------------------ */
function redact(text) {
  let t = String(text ?? '')
  for (const p of PRIVATE_WORDS) t = t.split(p.word).join('[private:' + p.label + ']')
  for (const re of AUTHOR_PATH_RES) t = t.replace(re, '[author-path]')
  return t
}

/* ============================================================================
 * 主流程
 * ========================================================================== */
let serverHandle = null
let cleaned = false
function cleanup() {
  if (cleaned) return
  cleaned = true
  try { if (serverHandle && serverHandle.child && serverHandle.child.exitCode === null) serverHandle.child.kill() } catch {}
  if (!OPT.keep) { try { rmSync(SANDBOX, { recursive: true, force: true, maxRetries: 6, retryDelay: 120 }) } catch {} }
}
process.on('exit', cleanup)
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { cleanup(); process.exit(130) })

// 在 import 任何识海模块之前，把 HOME 钉到中性空目录；后续全部显式传临时根。真实 HOME 不参与。
process.env.USERPROFILE = NEUTRAL_HOME
process.env.HOME = NEUTRAL_HOME
delete process.env.CONSCIOUSNESS_HOME
for (const k of ['C2_BIND_ROOT', 'C2_PROPOSAL_ROOT', 'C2_TURN_ROOT', 'C2_AUTO_BOOTSTRAP', 'C2_INSTALL_SAMPLES', 'C2_FUSION_PANEL', 'C2_PANEL_ACTIONS', 'PANEL_V04_PORT']) delete process.env[k]

const urlOf = (relPath) => pathToFileURL(join(WORK, relPath)).href
const fusionBootstrap = await import(urlOf('lib/fusion-bootstrap.js'))
const autoBootstrap = fusionBootstrap.autoBootstrap
const startupBootstrap = fusionBootstrap.startupBootstrap
const fusionV04 = await import(urlOf('lib/fusion-v04.js'))
const { buildData, renderHtml, dataJs, v04RawLine } = fusionV04
const fusionRoot = await import(urlOf('lib/fusion-root.js'))
const fusionBindings = await import(urlOf('lib/fusion-bindings.js'))
const pathsMod = await import(urlOf('lib/paths.js'))

const dataOpts = (root, sea) => ({ root, sea, main: join(root, 'seas', 'main'), idRoot: join(root, 'identity'), proposalRoot: root, turnRoot: root })
const seaNames = (root) => {
  try { return fusionRoot.listSeas(root).map((s) => s.sea) } catch { return [] }
}
const dataFor = (root, sea) => buildData(dataOpts(root, sea))
/** 只看“本海自己的内容”（不含 seas 列表 / bindings 这类全海公共元数据），用于查跨海私密串入。 */
const ownContent = (V) => JSON.stringify({
  IDENT: V.IDENT, SHITAI: V.SHITAI, CARDS: V.CARDS, RULES: V.RULES, PROMISES: V.PROMISES, REVIEWS: V.REVIEWS,
  OLDS: V.OLDS, TURN: V.TURN, HEART: V.HEART, AUTO: V.AUTO, PROPOSALS: V.PROPOSALS,
})

/* ------------------------------ 源码指纹 ------------------------------ */
const FINGERPRINT_FILES = [
  'index.js', 'lib/fusion-bootstrap.js', 'lib/fusion-v04.js', 'lib/fusion-root.js', 'lib/paths.js', 'lib/seas.js',
  'lib/fusion-mount.js', 'lib/routes.js', 'scripts/auto-bootstrap.mjs', 'scripts/panel-v04-server.mjs',
  'assets/panel-v04/index.html', 'assets/panel-v04/sea-ui.js', 'assets/意识海.html',
]
for (const rel of FINGERPRINT_FILES) {
  const p = join(WORK, rel)
  if (!existsSync(p)) { result.source[rel] = { exists: false }; continue }
  const st = statSync(p)
  result.source[rel] = { sha12: sha12(p), bytes: st.size, mtime: new Date(st.mtimeMs).toISOString() }
}

/* ------------------------------ 夹具工具 ------------------------------ */
const FIX = {
  mainRaw: '2026-12-28.jsonl',
  oldRaw: '2026-12-12.jsonl',
  cnRaw: '2026-12-10.jsonl',
  oldSea: 'old-sandbox',
  cnSea: '旧海沙盘',
  cloneSea: 'xiaoming',
  samplesDir: join(WORK, 'assets', 'samples'),
}
const sampleDirs = (() => { try { return readdirSync(FIX.samplesDir, { withFileTypes: true }).filter((e) => e.isDirectory() && /^sample-/i.test(e.name)).map((e) => e.name).sort() } catch { return [] } })()

/* ---- 备份白名单口径（与 cutover-execute / lib/fusion-bootstrap.js 同口径）---- */
const BACKUP_SEA_FILES = ['data.json', 'meta.json', 'pins.json', 'handoff.json']
const BACKUP_ID_FILES = ['identity.json', 'identity.jsonl', 'persona.json', 'self.jsonl', 'narrative.jsonl', 'episodes.jsonl', 'audit.jsonl', 'proposals.jsonl', 'personality-state.json', 'decay-tick.json', 'sea-scan.json']
const BACKUP_FORBIDDEN_RE = /(^|\/)(provider[^/]*\.json|deepseek\.key|token|lease\.json|private-seed\.json|identity\.json\.bak|shitai\.pid|vectors\.bin|memory\.db|logs)(\/|$)/i
const BACKUP_NOISE_RE = /(^|\/)(raw\/(?!.*\.jsonl$)|\.samples-installed$|bad\.\.name(\/|$)|autowrite-selftest(\/|$)|empty-shell(\/|$)|意识海_触屏版\.html$|stray\.txt$)/i

/** 按白名单推演“旧根+旧胎+绑定+旧 pins”应备份哪些文件；返回相对清单与源文件映射。 */
function backupExpectation({ oldRoot, oldId, oldSeas, bindings, oldPinsFile }) {
  const list = []
  const sources = new Map()
  const add = (rel, p) => {
    try { if (existsSync(p) && statSync(p).isFile()) { list.push(rel); sources.set(rel, p) } } catch {}
  }
  for (const sea of oldSeas) {
    const base = join(oldRoot, sea)
    for (const f of BACKUP_SEA_FILES) add('consciousness-seas/' + sea + '/' + f, join(base, f))
    try { for (const f of readdirSync(join(base, 'raw'))) if (/\.jsonl$/i.test(f)) add('consciousness-seas/' + sea + '/raw/' + f, join(base, 'raw', f)) } catch {}
    for (const f of BACKUP_ID_FILES) add('consciousness-seas/' + sea + '/identity/' + f, join(base, 'identity', f))
  }
  for (const f of BACKUP_ID_FILES) add('shitai/' + f, join(oldId, f))
  add('consciousness-bindings.json', bindings)
  add('consciousness-pins.json', oldPinsFile)
  return { list: list.sort(), sources }
}

/** 检查备份目录：文件集合是否恰好等于白名单、内容是否与源一致、是否夹带 secrets/噪声。 */
function auditBackup(backupRoot, expect) {
  const files = backupRoot && existsSync(backupRoot) ? walkFiles(backupRoot).sort() : []
  const missing = expect.list.filter((f) => !files.includes(f))
  const extra = files.filter((f) => !expect.list.includes(f))
  const contentMismatch = []
  for (const rel of expect.list) {
    if (!files.includes(rel)) continue
    try { if (shaFile(join(backupRoot, rel)) !== shaFile(expect.sources.get(rel))) contentMismatch.push(rel) } catch { contentMismatch.push(rel) }
  }
  const forbidden = files.filter((f) => BACKUP_FORBIDDEN_RE.test(f) || BACKUP_NOISE_RE.test(f))
  let secretContent = []
  for (const f of files) {
    try {
      const txt = readFileSync(join(backupRoot, f), 'utf8')
      if (/sk-TEST-DECOY|TEST-DECOY-TOKEN|DECOY-vectors|DECOY-memory/.test(txt)) secretContent.push(f)
    } catch {}
  }
  return {
    files,
    count: files.length,
    bytes: files.reduce((a, f) => { try { return a + statSync(join(backupRoot, f)).size } catch { return a } }, 0),
    noExtra: jsonSame(files, expect.list),
    missing, extra, contentMismatch, forbidden, secretContent,
    ok: jsonSame(files, expect.list) && contentMismatch.length === 0 && forbidden.length === 0 && secretContent.length === 0,
  }
}

function copySamplesTo(dir, names = sampleDirs) {
  mkdirp(dir)
  for (const n of names) cpSync(join(FIX.samplesDir, n), join(dir, n), { recursive: true })
  writeText(join(dir, '.samples-installed'), String(Date.now()))
}
function seedOldIdentity(oldId) {
  writeJson(join(oldId, 'identity.json'), {
    version: 2, name: '老用户胎', relationship: '并肩', address: '老用户', aliases: ['旧称'],
    tone: { style: '短句', address: '老用户', bannedWords: [], catchphrases: ['先对账'] },
    boundaries: ['不劝烟酒'], goals: ['把旧海迁完'], projects: ['识海'], updatedAt: '2026-12-27T00:00:00Z',
  })
  writeJson(join(oldId, 'persona.json'), { text: '旧人格档：短句、护短、先对账。', updatedAt: '2026-12-27T00:00:00Z' })
  writeJsonl(join(oldId, 'identity.jsonl'), [
    { version: 1, basis: ['1'], at: '2026-12-01T00:00:00Z' },
    { version: 2, basis: ['2'], at: '2026-12-02T00:00:00Z' },
  ])
  writeJsonl(join(oldId, 'self.jsonl'), [
    { id: 's1', text: '旧自述一：先把账对清。', selfAt: '2026-12-01T00:00:00Z', superseded: true },
    { id: 's2', text: '旧自述二：旧海迁完再开口。', selfAt: '2026-12-02T00:00:00Z', basis: ['1'] },
  ])
  writeJsonl(join(oldId, 'narrative.jsonl'), [
    { at: '2026-12-01T00:00:00Z', text: '叙事一：从旧根搬到新根。' },
    { at: '2026-12-02T00:00:00Z', text: '叙事二：先备份，再迁移。' },
  ])
  writeJsonl(join(oldId, 'episodes.jsonl'), [
    { id: 'ep-m1', role: 'user', at: '2026-12-28T01:00:00Z', text: '主海原话一：今天把旧海迁过来。' },
    { id: 'ep-m2', role: 'assistant', at: '2026-12-28T01:01:00Z', text: '主海回话一：好，我先对账。' },
    { id: 'ep-o1', role: 'user', at: '2026-12-12T02:00:00Z', text: '旧二原话：这个海是十二月的。' },
    { id: 'ep-c1', role: 'user', at: '2026-12-10T10:00:00Z', text: '演示原话：先别上 int4。' },
    { id: 'ep-s1', role: 'assistant', at: '2026-12-10T10:01:00Z', text: '演示回话：明白。' },
  ])
  // 备份白名单里应带上的旧胎材料（audit / 提案箱）
  writeJsonl(join(oldId, 'audit.jsonl'), [{ at: '2026-12-20T00:00:00Z', action: 'test-audit' }])
  writeJsonl(join(oldId, 'proposals.jsonl'), [{ id: 'p1', target: 'identity', diff: { relationship: '并肩' }, basis: ['1'], at: '2026-12-20T00:00:00Z' }])
  // 非白名单/敏感诱饵：既不进新根，也不进白名单备份
  writeJson(join(oldId, 'provider.json'), { apiKey: 'sk-TEST-DECOY-provider' })
  writeJson(join(oldId, 'provider-claude.json'), { key: 'sk-TEST-DECOY-claude' })
  writeText(join(oldId, 'deepseek.key'), 'sk-TEST-DECOY-deepseek')
  writeText(join(oldId, 'token'), 'TEST-DECOY-TOKEN')
  writeJson(join(oldId, 'lease.json'), { holder: 'test' })
  writeJson(join(oldId, 'personality-state.json'), { state: 'test' })
  writeJson(join(oldId, 'private-seed.json'), { seed: 'test' })
  writeJson(join(oldId, 'decay-tick.json'), { tick: 1 })
  writeJson(join(oldId, 'sea-scan.json'), { scan: 1 })
  writeJson(join(oldId, 'identity.json.bak'), { old: 1 })
  writeText(join(oldId, 'shitai.pid'), '12345')
  writeText(join(oldId, 'vectors.bin'), 'DECOY-vectors-binary')
  writeText(join(oldId, 'memory.db'), 'DECOY-memory-db')
  writeText(join(oldId, 'logs', 'boot.log'), 'log')
}

/** 旧根夹具：main + 2 旧海（old-sandbox / 旧海沙盘）+ 非海噪声 + .shitai + 绑定 + raw。 */
function seedUpgradeHome(home) {
  const oldRoot = join(home, '.dsh', 'consciousness-seas')
  const oldId = join(home, '.shitai')
  const bindings = join(home, '.dsh', 'consciousness-bindings.json')
  const newRoot = join(home, '.dsh', 'consciousness')
  mkdirp(join(home, '.dsh'))

  // main：事实 / 规矩 / 承诺 + 2 条 raw
  writeJson(join(oldRoot, 'main', 'data.json'), {
    points: [
      { id: 1, title: '主海卡1', text: '主海卡一：今天把旧海迁过来。', kind: 'fact', born: 1798000000000, strength: 5, evidenceRef: { file: FIX.mainRaw, line: 1 } },
      { id: 2, title: '主海卡2', text: '规矩：先备份再迁。', kind: 'fact', rule: true, born: 1798000001000, strength: 4 },
      { id: 3, title: '主海卡3', text: '把旧海迁完。', kind: 'promise', promiseWhat: '把旧海迁完', promiseStatus: 'open', born: 1798000002000, strength: 3, evidenceRef: { file: FIX.mainRaw, line: 2 } },
    ],
    edges: [{ a: 1, b: 2, w: 0.5, type: 'related' }, { a: 2, b: 3, w: 0.4, type: 'temporal' }],
    schemaVersion: 3,
  })
  writeJson(join(oldRoot, 'main', 'meta.json'), { name: '主识海', colorIndex: 0, count: 3, mtime: '2026-12-28 14:44' })
  writeJson(join(oldRoot, 'main', 'pins.json'), { pins: [{ id: 1 }, { id: 2 }] })
  writeJson(join(oldRoot, 'main', 'handoff.json'), { v: 1, note: 'main handoff' })
  writeJsonl(join(oldRoot, 'main', 'raw', FIX.mainRaw), [
    { at: '2026-12-28T01:00:00Z', who: 'user', text: '主海原话一：今天把旧海迁过来。', hash: 'mh1' },
    { at: '2026-12-28T01:01:00Z', who: 'me', text: '主海回话一：好，我先对账。', hash: 'mh2' },
  ])
  writeText(join(oldRoot, 'main', 'raw', 'skip.bak'), 'non-jsonl raw must not migrate')

  // old-sandbox：2 卡 + pins + raw
  writeJson(join(oldRoot, FIX.oldSea, 'data.json'), {
    points: [
      { id: 1, title: '旧二卡1', text: '旧二的事：这个海是十二月的。', kind: 'fact', born: 1797000000000, strength: 2, evidenceRef: { file: FIX.oldRaw, line: 1 } },
      { id: 2, title: '旧二卡2', text: '旧二第二件：先别上 int4。', kind: 'fact', born: 1797000001000, strength: 3 },
    ],
    edges: [],
    schemaVersion: 3,
  })
  writeJson(join(oldRoot, FIX.oldSea, 'meta.json'), { name: '旧二海', colorIndex: 2, createdAt: 1797000000000, count: 2 })
  writeJson(join(oldRoot, FIX.oldSea, 'pins.json'), { pins: [{ id: 1 }] })
  writeJson(join(oldRoot, FIX.oldSea, 'handoff.json'), { v: 1, note: 'old-sandbox handoff' })
  writeJsonl(join(oldRoot, FIX.oldSea, 'raw', FIX.oldRaw), [{ at: '2026-12-12T02:00:00Z', who: 'user', text: '旧二原话：这个海是十二月的。', hash: 'o1' }])
  writeText(join(oldRoot, FIX.oldSea, 'raw', 'notes.txt'), 'non-jsonl raw must not migrate')

  // 旧海沙盘（中文海名）：2 卡 + raw
  writeJson(join(oldRoot, FIX.cnSea, 'data.json'), {
    points: [
      { id: 1, title: '演示卡1', text: '演示：先别上 int4。', kind: 'fact', born: 1796000000000, strength: 2, evidenceRef: { file: FIX.cnRaw, line: 1 } },
      { id: 2, title: '演示卡2', text: '演示：周五交付。', kind: 'fact', born: 1796000001000, strength: 3 },
    ],
    edges: [],
    schemaVersion: 3,
  })
  writeJson(join(oldRoot, FIX.cnSea, 'meta.json'), { name: '旧海沙盘', colorIndex: 1, createdAt: 1796000000000, count: 2 })
  writeJsonl(join(oldRoot, FIX.cnSea, 'raw', FIX.cnRaw), [
    { at: '2026-12-10T10:00:00Z', who: 'user', text: '演示原话：先别上 int4。', hash: 'c1' },
    { at: '2026-12-10T10:01:00Z', who: 'me', text: '演示回话：明白。', hash: 'c2' },
  ])

  // 非海噪声：空壳、非法名、旧版文件、stamp、stray
  mkdirp(join(oldRoot, 'autowrite-selftest'))
  writeJson(join(oldRoot, 'bad..name', 'data.json'), { points: [{ id: 1, title: '不该迁' }], edges: [] })
  writeText(join(oldRoot, '.samples-installed'), 'keep')
  writeText(join(oldRoot, '意识海_触屏版.html'), '<html></html>')
  writeText(join(oldRoot, 'stray.txt'), 'stray')

  // 旧全局钉住：与旧 main/pins.json 合并进新根 pins.json（同 id 全局覆盖本海）
  writeJson(join(home, '.dsh', 'consciousness-pins.json'), { pins: [{ id: 2, note: '全局覆盖' }, { id: 3, note: '全局新钉' }] })
  seedOldIdentity(oldId)
  writeJson(bindings, {
    v: 1,
    bySid: {
      // 绑定表有 90 天未动清理：夹具时间必须贴近当前，不能用 2023 年的固定时间戳
      'win-main': { sea: 'main', at: Date.now() - 3000 },
      'win-old2': { sea: FIX.oldSea, at: Date.now() - 2000 },
      'win-cn': { sea: FIX.cnSea, at: Date.now() - 1000 },
    },
  })
  return { oldRoot, oldId, bindings, newRoot }
}

/* ------------------------------ HTTP / 预览服务器 ------------------------------ */
const HTTP = result.http
const hget = (path, opts = {}) => hreq('GET', path, opts)
const hpost = (path, body) => hreq('POST', path, { body })
async function hreq(method, path, { body, timeout = 12000 } = {}) {
  const t0 = Date.now()
  let r
  try {
    const res = await fetch(HTTP.base + path, {
      method,
      headers: body ? { 'content-type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeout),
    })
    const text = await res.text()
    r = { method, path, status: res.status, ct: res.headers.get('content-type') || '', ms: Date.now() - t0, bytes: Buffer.byteLength(text), text }
  } catch (e) {
    r = { method, path, status: 0, ct: '', ms: Date.now() - t0, bytes: 0, text: '', error: scrubForOutput(errText(e)) }
  }
  HTTP.requests.push({ method: r.method, path: scrubForOutput(r.path), status: r.status, ms: r.ms, bytes: r.bytes })
  return r
}
function parseDataJs(text) {
  const m = String(text || '').match(/window\.__V04=(\{[\s\S]*\});\r?\nwindow\.SHITAI=/)
  try { return JSON.parse(m ? m[1] : 'null') } catch { return null }
}
function canListen(port) {
  return new Promise((resolveP) => {
    const s = net.createServer()
    s.once('error', () => resolveP(false))
    s.once('listening', () => s.close(() => resolveP(true)))
    s.listen(port, '127.0.0.1')
  })
}
async function pickPort(start) {
  for (let p = start; p < start + 12 && p < 65536; p++) if (await canListen(p)) return p
  return null
}
async function startPreview(home, root, port) {
  const child = spawn(process.execPath, [join(WORK, 'scripts', 'panel-v04-server.mjs')], {
    cwd: WORK,
    env: childEnv(home, { C2_BIND_ROOT: root, C2_PROPOSAL_ROOT: root, C2_TURN_ROOT: root, PANEL_V04_PORT: String(port) }),
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const logs = { out: '', err: '' }
  child.stdout.on('data', (d) => { logs.out += String(d) })
  child.stderr.on('data', (d) => { logs.err += String(d) })
  const t0 = Date.now()
  let healthy = false
  let health = null
  while (Date.now() - t0 < 25000) {
    if (child.exitCode !== null) break
    try {
      const r = await fetch('http://127.0.0.1:' + port + '/health', { signal: AbortSignal.timeout(1200) })
      if (r.ok) { healthy = true; health = await r.json().catch(() => null); break }
    } catch {}
    await sleep(150)
  }
  return { child, port, base: 'http://127.0.0.1:' + port, healthy, health, logs, startupMs: Date.now() - t0 }
}
async function stopPreview(h) {
  if (!h || !h.child) return { exited: true, code: null }
  const child = h.child
  const exited = new Promise((res) => {
    if (child.exitCode !== null) return res(child.exitCode)
    child.once('exit', (c, sig) => res(c == null ? String(sig || 'signal') : c))
  })
  try { child.kill() } catch {}
  let code = await Promise.race([exited, sleep(2500).then(() => 'timeout')])
  if (code === 'timeout') {
    try { child.kill('SIGKILL') } catch {}
    code = await Promise.race([exited, sleep(1500).then(() => 'timeout')])
  }
  return { exited: code !== 'timeout', code }
}

/* ============================================================================
 * 场景 1：Fresh（空 HOME）
 * ========================================================================== */
async function scenarioFresh() {
  const t0 = Date.now()
  const home = join(SANDBOX, 'fresh-home')
  mkdirp(home)
  const emptyBefore = treeStats(home).count
  const oldRoot = join(home, '.dsh', 'consciousness-seas')
  const oldId = join(home, '.shitai')
  const newRoot = join(home, '.dsh', 'consciousness')

  const rep = autoBootstrap({ home })
  const afterFirst = hashTree(newRoot)
  const dirs = (() => { try { return readdirSync(join(newRoot, 'seas')).sort() } catch { return [] } })()
  const filesWall = treeStats(newRoot)
  const V = dataFor(newRoot, 'main')

  check('fresh', 'empty_home', emptyBefore === 0, 0, emptyBefore)
  check('fresh', 'mode', rep.mode === 'fresh', 'fresh', rep.mode)
  checkEq('fresh', 'migrated', rep.migrated, [])
  check('fresh', 'no_old_root_created', !existsSync(oldRoot) && !existsSync(oldId), true, { oldRoot: existsSync(oldRoot), oldId: existsSync(oldId) })
  checkEq('fresh', 'seas_only_main', dirs, ['main'])
  check('fresh', 'no_sample_seas', !dirs.some((d) => /^sample-/i.test(d)), true, dirs)
  check('fresh', 'bootstrap_marker', (() => { try { const j = JSON.parse(readFileSync(join(newRoot, 'state', 'bootstrap.json'), 'utf8')); return j.mode === 'fresh' } catch { return false } })(), true)
  check('fresh', 'bindings_empty', (() => { try { const j = JSON.parse(readFileSync(join(newRoot, 'state', 'bindings.json'), 'utf8')); return j && j.v === 1 && j.bySid && Object.keys(j.bySid).length === 0 } catch { return false } })(), true)
  const idj = (() => { try { return JSON.parse(readFileSync(join(newRoot, 'identity', 'identity.json'), 'utf8')) } catch { return {} } })()
  check('fresh', 'identity_neutral_file', idj.name === '未命名' && idj.relationship === '' && idj.address === '未命名', { name: '未命名', relationship: '', address: '未命名' }, { name: idj.name, relationship: idj.relationship, address: idj.address })
  checkEq('fresh', 'identity_neutral_V', { name: V.IDENT.name, role: V.IDENT.role, header: V.header && V.header.name }, { name: '未命名', role: '关系未写', header: '未命名' })
  // 2026-12-28 全修：自传统一 builder 会输出 identity 头（白板无 self/narrative 时约 208 字）；
  // 白板仍要求六项全零、自传只能是头（<=400 字，且不含作者私词）。
  const _freshAutoOk = V.AUTO.chars <= 400 && !/大肥鱼|苏苏侠|经十路|七套房|大路虎/.test(String(V.AUTO.text || ''))
  check('fresh', 'identity_empty_fields', V.IDENT.boundaries === 0 && V.IDENT.goals.length === 0 && V.IDENT.projects.length === 0 && V.IDENT.aliases === 0 && V.IDENT.episodes === 0 && V.SHITAI.counts.selfVersions === 0 && V.SHITAI.counts.narrative === 0 && _freshAutoOk, 'all zero; autobiography header only', { boundaries: V.IDENT.boundaries, goals: V.IDENT.goals.length, projects: V.IDENT.projects.length, aliases: V.IDENT.aliases, episodes: V.IDENT.episodes, selfs: V.SHITAI.counts.selfVersions, narrative: V.SHITAI.counts.narrative, autoChars: V.AUTO.chars })
  checkEq('fresh', 'cards_zero', { total: V.cards.total, alive: V.cards.alive, edges: V.cards.edges, rules: V.cards.rules, promises: V.cards.promises, review: V.cards.review, old: V.cards.old, pins: V.cards.pins, evidence: V.cards.evidence, facts: V.CARDS.length, rulesN: V.RULES.length, promisesN: V.PROMISES.length, reviewsN: V.REVIEWS.length, oldsN: V.OLDS.length, turnN: V.TURN.length }, { total: 0, alive: 0, edges: 0, rules: 0, promises: 0, review: 0, old: 0, pins: 0, evidence: 0, facts: 0, rulesN: 0, promisesN: 0, reviewsN: 0, oldsN: 0, turnN: 0 })
  check('fresh', 'runtime_whiteboard', V.HEART.fresh === false && V.HEART.blank === false && V.TURN_REAL.writes.n === 0 && V.TURN_REAL.blank === false && V.PROPOSALS.total === 0 && V.bindings.length === 0 && V.seas.length === 1 && V.seas[0].sea === 'main' && V.seas[0].windows === 0, 'whiteboard', { heartFresh: V.HEART.fresh, heartBlank: V.HEART.blank, writes: V.TURN_REAL.writes.n, turnBlank: V.TURN_REAL.blank, proposals: V.PROPOSALS.total, bindings: V.bindings.length, seas: V.seas.map((s) => s.sea), windows: V.seas[0] && V.seas[0].windows })
  const layoutOk = ['seas/main/data.json', 'identity/identity.json', 'identity/persona.json', 'identity/self.jsonl', 'identity/narrative.jsonl', 'identity/episodes.jsonl', 'identity/identity.jsonl', 'state/bootstrap.json', 'state/bindings.json'].every((f) => existsSync(join(newRoot, f)))
  check('fresh', 'layout_files', layoutOk, true, layoutOk)

  // 默认面板数据 / HTML（子进程，USERPROFILE=临时 fresh HOME，默认入口参数）
  writeText(join(SANDBOX, 'probe-default.mjs'), [
    "import { writeFileSync } from 'node:fs'",
    "import { join } from 'node:path'",
    `const V04 = await import(${JSON.stringify(urlOf('lib/fusion-v04.js'))})`,
    `let rootMod = null; try { rootMod = await import(${JSON.stringify(urlOf('lib/fusion-root.js'))}) } catch {}`,
    "const V = V04.buildData({})",
    "const { html } = V04.renderHtml({})",
    "const js = V04.dataJs({})",
    "const out = process.env.PROBE_OUT",
    "writeFileSync(join(out, 'fresh-default.html'), html, 'utf8')",
    "writeFileSync(join(out, 'fresh-default-data.js'), js, 'utf8')",
    "let active = null",
    "try { if (rootMod && typeof rootMod.resolveActiveRoot === 'function') { const a = rootMod.resolveActiveRoot(process.env); active = { source: a.source, usingNew: !!a.usingNew, rootIsDefaultNew: a.root === join(process.env.USERPROFILE || '', '.dsh', 'consciousness') } } } catch (e) { active = { error: String((e && e.message) || e) } }",
    "console.log(JSON.stringify({ build: { sea: V.sea, name: V.IDENT.name, role: V.IDENT.role, cards: V.cards.total, alive: V.cards.alive, edges: V.cards.edges, seas: V.seas.map((s) => s.sea), bindings: V.bindings.length, windows: (V.seas[0] || {}).windows, header: V.header, heart: { fresh: V.HEART.fresh, blank: V.HEART.blank }, turn: { blank: V.TURN_REAL.blank, writes: V.TURN_REAL.writes.n }, life: V.LIFE ? { ok: V.LIFE.ok, fresh: V.LIFE.fresh, exists: V.LIFE.exists } : null, proposals: V.PROPOSALS.total }, html: { bytes: html.length, tokensLeft: (html.match(/\\{\\{[A-Z0-9_]+\\}\\}/g) || []).length }, active }))",
  ].join('\n'))
  const probeRun = spawnSync(process.execPath, [join(SANDBOX, 'probe-default.mjs')], {
    cwd: WORK, env: childEnv(home, { PROBE_OUT: SANDBOX }), encoding: 'utf8', timeout: 60000, maxBuffer: 16 * 1024 * 1024,
  })
  let probe = null
  try { probe = JSON.parse(String(probeRun.stdout || '').trim().split(/\r?\n/).pop()) } catch {}
  check('fresh', 'default_build_probe', probeRun.status === 0 && !!probe, 'exit 0 + JSON', { exit: probeRun.status, err: scrubForOutput(String(probeRun.stderr || '').slice(0, 200)) })
  const defaultHtmlPath = join(SANDBOX, 'fresh-default.html')
  const defaultDataPath = join(SANDBOX, 'fresh-default-data.js')
  const defaultHtml = existsSync(defaultHtmlPath) ? readFileSync(defaultHtmlPath, 'utf8') : ''
  const defaultJs = existsSync(defaultDataPath) ? readFileSync(defaultDataPath, 'utf8') : ''
  const defaultPayload = parseDataJs(defaultJs)
  if (probe) {
    checkEq('fresh', 'default_build_shape', { sea: probe.build.sea, name: probe.build.name, role: probe.build.role, cards: probe.build.cards, seas: probe.build.seas, bindings: probe.build.bindings, headerName: probe.build.header && probe.build.header.name }, { sea: 'main', name: '未命名', role: '关系未写', cards: 0, seas: ['main'], bindings: 0, headerName: '未命名' })
    check('fresh', 'default_build_runtime', probe.build.heart.fresh === false && probe.build.heart.blank === false && probe.build.turn.writes === 0 && probe.build.turn.blank === false && probe.build.proposals === 0 && probe.build.life && probe.build.life.ok === true && probe.build.life.fresh === false, 'whiteboard runtime', probe.build)
    check('fresh', 'default_html_builds', probe.html.bytes > 50000 && probe.html.tokensLeft === 0 && defaultHtml.includes('real-v04-data.js?sea=main'), 'html>50KB & no tokens', { bytes: probe.html.bytes, tokensLeft: probe.html.tokensLeft })
    check('fresh', 'default_datajs_builds', !!defaultPayload && defaultPayload.sea === 'main' && defaultPayload.cards.total === 0 && defaultPayload.IDENT.name === '未命名' && defaultPayload.seas.length === 1 && defaultPayload.bindings.length === 0, 'main payload', defaultPayload ? { sea: defaultPayload.sea, cards: defaultPayload.cards.total, name: defaultPayload.IDENT.name, seas: defaultPayload.seas.map((s) => s.sea), bindings: defaultPayload.bindings.length } : null)
    check('fresh', 'active_root_is_new', probe.active && probe.active.source === 'new' && probe.active.usingNew === true && probe.active.rootIsDefaultNew === true, { source: 'new', usingNew: true, rootIsDefaultNew: true }, probe.active)
  } else {
    check('fresh', 'default_build_shape', false, 'probe JSON', null)
    check('fresh', 'default_html_builds', false, 'probe JSON', null)
    check('fresh', 'default_datajs_builds', false, 'probe JSON', null)
    check('fresh', 'active_root_is_new', false, 'probe JSON', null)
  }

  // 隐私：fresh 数据/白板文件 + 默认面板 HTML
  scanJsonInto('freshData', 'buildData.fresh.main', V)
  if (defaultDataPath && existsSync(defaultDataPath)) scanInto('freshData', 'fresh-default-data.js', defaultJs)
  scanFilesInto('freshData', newRoot, 'fresh-home/.dsh/consciousness/')
  if (existsSync(defaultHtmlPath)) scanInto('freshHtml', 'fresh-default.html', defaultHtml)

  // CLI（scripts/auto-bootstrap.mjs）fresh → already
  const cliHome = join(SANDBOX, 'cli-home')
  mkdirp(cliHome)
  const cliScript = join(WORK, 'scripts', 'auto-bootstrap.mjs')
  let cli = null
  if (existsSync(cliScript)) {
    const run1 = spawnSync(process.execPath, [cliScript], { cwd: WORK, env: childEnv(cliHome), encoding: 'utf8', timeout: 60000, maxBuffer: 16 * 1024 * 1024 })
    const run2 = spawnSync(process.execPath, [cliScript], { cwd: WORK, env: childEnv(cliHome), encoding: 'utf8', timeout: 60000, maxBuffer: 16 * 1024 * 1024 })
    let j1 = null, j2 = null
    try { j1 = JSON.parse(run1.stdout) } catch {}
    try { j2 = JSON.parse(run2.stdout) } catch {}
    const cliRoot = join(cliHome, '.dsh', 'consciousness')
    const cliDirs = (() => { try { return readdirSync(join(cliRoot, 'seas')).sort() } catch { return [] } })()
    cli = { run1: { exit: run1.status, mode: j1 && j1.mode }, run2: { exit: run2.status, mode: j2 && j2.mode }, seas: cliDirs, sampleSeas: cliDirs.filter((d) => /^sample-/i.test(d)) }
    check('fresh', 'cli_fresh', run1.status === 0 && j1 && j1.mode === 'fresh', { exit: 0, mode: 'fresh' }, cli.run1)
    check('fresh', 'cli_already', run2.status === 0 && j2 && j2.mode === 'already', { exit: 0, mode: 'already' }, cli.run2)
    checkEq('fresh', 'cli_seas_only_main', cliDirs, ['main'])
    scanFilesInto('freshData', cliRoot, 'cli-home/.dsh/consciousness/')
  } else {
    skip('fresh.cli', 'scripts/auto-bootstrap.mjs 不存在')
  }

  // 二次启动 already：新根哈希不变、不新增备份
  const backupsDir = join(home, '.dsh', 'consciousness-backups')
  const backupDirsBefore = existsSync(backupsDir) ? readdirSync(backupsDir).length : 0
  const rep2 = autoBootstrap({ home })
  const afterSecond = hashTree(newRoot)
  check('fresh', 'second_start_already', rep2.mode === 'already', 'already', rep2.mode)
  check('fresh', 'second_start_noop', afterFirst.hash === afterSecond.hash && backupDirsBefore === 0, true, { hashSame: afterFirst.hash === afterSecond.hash, backupDirs: backupDirsBefore })

  result.scenarios.fresh = {
    durationMs: Date.now() - t0,
    home: 'fresh-home',
    mode: rep.mode,
    secondMode: rep2.mode,
    seas: dirs,
    files: filesWall.count,
    bytes: filesWall.bytes,
    identity: { name: V.IDENT.name, role: V.IDENT.role, version: V.IDENT.version },
    cards: V.cards.total,
    panel: probe ? { htmlBytes: probe.html.bytes, tokensLeft: probe.html.tokensLeft, dataJsBytes: defaultJs.length, activeSource: probe.active && probe.active.source } : null,
    cli,
    rootHash: afterFirst.hash.slice(0, 16),
  }
  timeGroup('fresh', t0)
}

/* ============================================================================
 * 场景 2：sample-* 守卫（release-pack 发现）
 * ========================================================================== */
function scenarioSamples() {
  const t0 = Date.now()

  // 2a) 旧根只有 8 个 sample-*（+ stamp）且无 .shitai：模拟旧版入口先 ensureSamples 写旧根 → 必须按 fresh
  {
    const home = join(SANDBOX, 'sample-only-home')
    const oldRoot = join(home, '.dsh', 'consciousness-seas')
    const newRoot = join(home, '.dsh', 'consciousness')
    mkdirp(join(home, '.dsh'))
    copySamplesTo(oldRoot)
    const before = hashTree(oldRoot)
    const rep = autoBootstrap({ home })
    const seas = seaNames(newRoot)
    const dirs = (() => { try { return readdirSync(join(newRoot, 'seas')).sort() } catch { return [] } })()
    const V = dataFor(newRoot, 'main')
    const oldStill = hashTree(oldRoot).hash === before.hash
    check('samples', 'old_only_samples_is_fresh', rep.mode === 'fresh', 'fresh', rep.mode)
    checkEq('samples', 'old_only_samples_newroot_only_main', dirs, ['main'])
    check('samples', 'old_only_samples_not_migrated', !seas.some((s) => /^sample-/i.test(s)) && oldStill && existsSync(join(oldRoot, 'sample-burial', 'data.json')), 'no sample in new root; old samples intact', { seas, oldStill })
    check('samples', 'old_only_samples_neutral', V.IDENT.name === '未命名' && V.cards.total === 0, { name: '未命名', cards: 0 }, { name: V.IDENT.name, cards: V.cards.total })
    scanFilesInto('samplesData', newRoot, 'samples-fresh/.dsh/consciousness/')
  }

  // 2b) 老用户旧根带 sample-*：迁移后 sample 保留（8/8，data/meta 哈希与 assets 一致）
  {
    const home = join(SANDBOX, 'sample-olduser-home')
    const oldRoot = join(home, '.dsh', 'consciousness-seas')
    const oldId = join(home, '.shitai')
    const bindings = join(home, '.dsh', 'consciousness-bindings.json')
    const newRoot = join(home, '.dsh', 'consciousness')
    mkdirp(join(home, '.dsh'))
    writeJson(join(oldRoot, 'main', 'data.json'), { points: [{ id: 1, title: '样本旧主卡', text: '样本旧主卡一。', kind: 'fact', born: 1798000000000, strength: 3 }], edges: [] })
    writeJson(join(oldRoot, 'main', 'meta.json'), { name: '主识海', colorIndex: 0 })
    copySamplesTo(oldRoot)
    seedOldIdentity(oldId)
    writeJson(bindings, { v: 1, bySid: { 'win-main': { sea: 'main', at: 1 } } })
    const before = hashTree(oldRoot).hash + '|' + hashTree(oldId).hash + '|' + shaFile(bindings)
    const rep = autoBootstrap({ home, force: true })
    const seas = seaNames(newRoot)
    const sampleNew = seas.filter((s) => /^sample-/i.test(s)).sort()
    const sampleHashesOk = sampleDirs.every((n) => {
      const a = join(FIX.samplesDir, n, 'data.json'), b = join(newRoot, 'seas', n, 'data.json')
      const ma = join(FIX.samplesDir, n, 'meta.json'), mb = join(newRoot, 'seas', n, 'meta.json')
      return existsSync(b) && shaFile(a) === shaFile(b) && existsSync(mb) && shaFile(ma) === shaFile(mb)
    })
    const after = hashTree(oldRoot).hash + '|' + hashTree(oldId).hash + '|' + shaFile(bindings)
    const V0 = dataFor(newRoot, 'main')
    const burialSrc = JSON.parse(readFileSync(join(FIX.samplesDir, 'sample-burial', 'data.json'), 'utf8'))
    const burialAlive = (burialSrc.points || []).filter((p) => p && !p.dead && !p.archived).length
    const burialMeta = JSON.parse(readFileSync(join(FIX.samplesDir, 'sample-burial', 'meta.json'), 'utf8'))
    const burialExpectName = String(burialMeta.name || 'sample-burial')
    const Vb = dataFor(newRoot, 'sample-burial')
    check('samples', 'old_user_samples_migrated', rep.mode === 'migrated' && sorted(rep.migrated).includes('main') && sampleDirs.every((n) => sorted(rep.migrated).includes(n)), { mode: 'migrated', samples: sampleDirs.length }, { mode: rep.mode, migrated: rep.migrated.length })
    checkEq('samples', 'old_user_samples_retained_8', sampleNew, sampleDirs)
    check('samples', 'old_user_samples_data_hash', sampleHashesOk, true, sampleHashesOk)
    // 多海隔离新语义：旧全局 .shitai 只归 main；sample-* 旧海没有本海胎 → 空白独立胎（名字=metaName），不读老用户胎
    const burialIdentityOk = Vb.IDENT.name === burialExpectName && Vb.IDENT.role === '关系未写' && Vb.IDENT.episodes === 0 && Vb.SHITAI.counts.selfVersions === 0 && Vb.SHITAI.counts.narrative === 0 && Vb.SHITAI.counts.personaChars === 0
    const sampleNoLeak = !ownContent(Vb).includes('老用户胎') && !ownContent(Vb).includes('旧人格档') && !ownContent(Vb).includes('旧自述')
    check('samples', 'old_user_samples_readable', V0.cards.total === 1 && Vb.cards.total === burialAlive && Vb.SHITAI.counts.episodes === 0, { mainCards: 1, burialCards: burialAlive, sampleEpisodes: 0 }, { mainCards: V0.cards.total, burialCards: Vb.cards.total, sampleEpisodes: Vb.SHITAI.counts.episodes })
    check('samples', 'old_user_main_global_id_sample_blank', V0.IDENT.name === '老用户胎' && V0.IDENT.episodes === 5 && burialIdentityOk, { mainName: '老用户胎', mainEpisodes: 5, sampleName: burialExpectName, sampleRole: '关系未写', sampleEpisodes: 0, samplePersona: 0 }, { mainName: V0.IDENT.name, mainEpisodes: V0.IDENT.episodes, sampleName: Vb.IDENT.name, sampleRole: Vb.IDENT.role, sampleEpisodes: Vb.IDENT.episodes, samplePersona: Vb.SHITAI.counts.personaChars })
    check('samples', 'old_user_sample_no_main_leak', sampleNoLeak, true, sampleNoLeak)
    check('samples', 'old_user_oldroot_unchanged', after === before, true, after === before)
    check('samples', 'old_user_backup_exists', !!rep.backup && existsSync(rep.backup), true, !!rep.backup && existsSync(rep.backup))
    // 备份白名单：sample 的 data/meta + main data/meta + 旧全局胎白名单 + 绑定；不含旧根 stamp / secrets
    const sExpect = backupExpectation({ oldRoot, oldId, oldSeas: ['main', ...sampleDirs], bindings, oldPinsFile: join(home, '.dsh', 'consciousness-pins.json') })
    const sAudit = auditBackup(rep.backup, sExpect)
    check('samples', 'old_user_backup_whitelist', sAudit.ok && sampleDirs.every((n) => sAudit.files.includes('consciousness-seas/' + n + '/data.json')) && sAudit.files.includes('consciousness-seas/main/data.json') && sAudit.forbidden.length === 0 && sAudit.secretContent.length === 0, '备份=白名单：8 sample data/meta + main + 旧胎白名单 + 绑定；无 secrets/旧根噪声', { files: sAudit.count, noExtra: sAudit.noExtra, missing: sAudit.missing, extra: sAudit.extra, forbidden: sAudit.forbidden, secretContent: sAudit.secretContent })
    scanFilesInto('samplesData', newRoot, 'samples-olduser/.dsh/consciousness/')
  }

  // 2c) 新根只有 sample-*（没有 main/identity） + 旧根有真数据：不能被误判 already
  {
    const home = join(SANDBOX, 'new-root-sample-home')
    const oldRoot = join(home, '.dsh', 'consciousness-seas')
    const oldId = join(home, '.shitai')
    const newRoot = join(home, '.dsh', 'consciousness')
    mkdirp(join(home, '.dsh'))
    writeJson(join(oldRoot, 'main', 'data.json'), { points: [{ id: 1, title: '真旧主卡', text: '真旧主卡一。', kind: 'fact', born: 1798000000000, strength: 3 }], edges: [] })
    writeJson(join(oldRoot, 'main', 'meta.json'), { name: '主识海', colorIndex: 0 })
    seedOldIdentity(oldId)
    // 新根里预置 sample（模拟 ensureSamples 错误地先写新根）
    mkdirp(join(newRoot, 'seas'))
    cpSync(join(FIX.samplesDir, 'sample-burial'), join(newRoot, 'seas', 'sample-burial'), { recursive: true })
    const rep = autoBootstrap({ home, force: true, quietMs: 0 })
    const seas = seaNames(newRoot)
    const V = dataFor(newRoot, 'main')
    check('samples', 'newroot_sample_only_not_already', rep.mode === 'migrated', 'migrated (not already)', rep.mode)
    check('samples', 'newroot_sample_only_migrates_real', V.cards.total === 1 && seas.includes('main') && seas.includes('sample-burial') && seas.includes('sample-burial'), { mainCards: 1, seas }, { mainCards: V.cards.total, seas })
    scanFilesInto('samplesData', newRoot, 'samples-newroot/.dsh/consciousness/')
  }

  // 2d) 入口顺序 / 默认不装示例（release-pack 修复点）
  {
    const indexText = readFileSync(join(WORK, 'index.js'), 'utf8')
    const lines = indexText.split(/\r?\n/)
    const bootCalls = []
    const ensureCalls = []
    lines.forEach((line, i) => {
      const noComment = line.replace(/\/\/.*$/, '')
      if (/^\s*import\b/.test(noComment)) return
      if (/\bstartupBootstrap\s*\(/.test(noComment)) bootCalls.push(i + 1)
      if (/\bensureSamples\s*\(/.test(noComment)) ensureCalls.push(i + 1)
    })
    const firstBoot = bootCalls.length ? Math.min(...bootCalls) : 0
    const orderOk = firstBoot > 0 && ensureCalls.length > 0 && ensureCalls.every((l) => l > firstBoot)
    const gateDetail = ensureCalls.map((ln) => {
      const win = lines.slice(Math.max(0, ln - 6), ln).join('\n')
      return { line: ln, hasFlag: /C2_INSTALL_SAMPLES/.test(win), isOn: /C2_INSTALL_SAMPLES[^\n]*===\s*'1'/.test(win) }
    })
    const gated = gateDetail.length > 0 && gateDetail.every((g) => g.hasFlag && g.isOn)
    const fmText = readFileSync(join(WORK, 'lib', 'fusion-mount.js'), 'utf8')
    const fmLines = fmText.split(/\r?\n/)
    const fmBoot = fmLines.filter((l) => !/^\s*import\b/.test(l) && /\bstartupBootstrap\s*\(/.test(l)).length
    check('samples', 'entry_bootstrap_before_samples', orderOk, 'startupBootstrap 在 ensureSamples 之前', { bootCalls, ensureCalls })
    check('samples', 'entry_supports_autoBootstrap', typeof startupBootstrap === 'function' && firstBoot > 0, true, { startupBootstrap: typeof startupBootstrap, bootCalls })
    check('samples', 'entry_samples_default_off', gated, 'ensureSamples 仅在 C2_INSTALL_SAMPLES=1 时调用', gateDetail)
    check('samples', 'entry_mount_also_bootstraps', fmBoot > 0, true, fmBoot)
    check('samples', 'entry_panel_default_on', typeof pathsMod.fusionPanelEnabled === 'function' && pathsMod.fusionPanelEnabled({}) === true && pathsMod.fusionPanelEnabled({ C2_FUSION_PANEL: '0' }) === false && pathsMod.fusionPanelEnabled({ C2_FUSION_PANEL: '1' }) === true, true, typeof pathsMod.fusionPanelEnabled === 'function' ? { default: pathsMod.fusionPanelEnabled({}), off: pathsMod.fusionPanelEnabled({ C2_FUSION_PANEL: '0' }), on: pathsMod.fusionPanelEnabled({ C2_FUSION_PANEL: '1' }) } : null)
    check('samples', 'assets_8_samples', sampleDirs.length === 8, 8, sampleDirs.length)

    // startupBootstrap：fresh → already；C2_AUTO_BOOTSTRAP=0 跳过；显式根 / 非默认根跳过
    if (typeof startupBootstrap === 'function') {
      const sHome = join(SANDBOX, 'startup-home')
      mkdirp(sHome)
      const sEnv = { USERPROFILE: sHome, HOME: sHome }
      const s1 = startupBootstrap({ home: sHome, env: sEnv })
      const s2 = startupBootstrap({ home: sHome, env: sEnv })
      const sRoot = join(sHome, '.dsh', 'consciousness')
      const sDirs = (() => { try { return readdirSync(join(sRoot, 'seas')).sort() } catch { return [] } })()
      const dHome = join(SANDBOX, 'startup-disabled-home'); mkdirp(dHome)
      const sOff = startupBootstrap({ home: dHome, env: { USERPROFILE: dHome, HOME: dHome, C2_AUTO_BOOTSTRAP: '0' } })
      const eHome = join(SANDBOX, 'startup-explicit-home'); mkdirp(eHome)
      const sExp = startupBootstrap({ home: eHome, env: { USERPROFILE: eHome, HOME: eHome, CONSCIOUSNESS_HOME: join(SANDBOX, 'explicit-root') } })
      const nHome = join(SANDBOX, 'startup-nondefault-home'); mkdirp(nHome)
      const sNon = startupBootstrap({ home: nHome, env: { USERPROFILE: nHome, HOME: nHome }, root: join(SANDBOX, 'other-root') })
      const sFreshOk = s1.mode === 'fresh' && s2.mode === 'already' && jsonSame(sDirs, ['main']) && s1.migrated.length === 0
      const sOffOk = sOff.mode === 'skipped' && sOff.skipped === true && !existsSync(join(dHome, '.dsh', 'consciousness'))
      const sExpOk = sExp.mode === 'skipped' && sExp.skipped === true && !existsSync(join(eHome, '.dsh', 'consciousness')) && !existsSync(join(SANDBOX, 'explicit-root'))
      const sNonOk = sNon.mode === 'skipped' && sNon.skipped === true && !existsSync(join(nHome, '.dsh', 'consciousness')) && !existsSync(join(SANDBOX, 'other-root'))
      check('samples', 'startup_fresh_then_already', sFreshOk, 'fresh → already, only main', { s1: s1.mode, s2: s2.mode, dirs: sDirs })
      check('samples', 'startup_disabled_guard', sOffOk, 'skipped (C2_AUTO_BOOTSTRAP=0); no root', { mode: sOff.mode, skipped: sOff.skipped, reason: sOff.reason })
      check('samples', 'startup_explicit_root_guard', sExpOk, 'skipped (explicit-root); no writes', { mode: sExp.mode, skipped: sExp.skipped, reason: sExp.reason })
      check('samples', 'startup_nondefault_root_guard', sNonOk, 'skipped (non-default-root); no writes', { mode: sNon.mode, skipped: sNon.skipped, reason: sNon.reason })
      check('samples', 'startup_fresh_no_samples', !sDirs.some((d) => /^sample-/i.test(d)), true, sDirs)
      scanFilesInto('samplesData', sRoot, 'startup-home/.dsh/consciousness/')
      result.scenarios.startup = { fresh: s1.mode, second: s2.mode, disabled: sOff.mode, explicit: sExp.mode, nonDefault: sNon.mode, seas: sDirs }
    } else {
      skip('samples.startup', 'fusion-bootstrap.js 未导出 startupBootstrap（入口切换未落地？）')
    }
    result.scenarios.samples = { durationMs: Date.now() - t0, assetsSamples: sampleDirs.length, bootCalls, ensureCalls, gateDetail, gated, orderOk }
  }
  timeGroup('samples', t0)
}

/* ============================================================================
 * 场景 3：Upgrade（旧根 → deferred → force 迁移 → 校验 → 幂等）
 * ========================================================================== */
async function scenarioUpgrade() {
  const t0 = Date.now()
  const home = join(SANDBOX, 'upgrade-home')
  mkdirp(home)
  const { oldRoot, oldId, bindings, newRoot } = seedUpgradeHome(home)

  const oldHashTree = hashTree(oldRoot)
  const oldIdHash = hashTree(oldId)
  const oldBindSha = shaFile(bindings)
  const oldPinsFile = join(home, '.dsh', 'consciousness-pins.json')
  const oldPinsSha = shaFile(oldPinsFile)
  const oldBefore = { root: oldHashTree.hash, id: oldIdHash.hash, bind: oldBindSha, pins: oldPinsSha }
  const oldSeas = ['main', FIX.oldSea, FIX.cnSea]
  // 2026-12-28 多海隔离语义（entry-cutover 已落 lib/fusion-bootstrap.js + tests）：
  // 旧全局 .shitai 只归 main；无本海胎的非 main 旧海 → 空白独立胎（名字=metaName，relationship/persona/self/narrative/episodes 全空）；
  // 有 <旧根>/<海>/identity/ 的旧海 → 迁它自己的本海胎；旧全局 pins + 旧 main/pins.json 合并进新根 pins.json。
  const EXPECT = {
    main: { name: '老用户胎', cards: 3, episodes: 5, selfs: 2, narrative: 2, persona: '>0', evidence: 2, cov: 66.7, rules: 1, promises: 1, pins: 3 },
    [FIX.oldSea]: { name: '旧二海', cards: 2, episodes: 0, selfs: 0, narrative: 0, persona: 0, evidence: 1, cov: 50, pins: 1 },
    [FIX.cnSea]: { name: '旧海沙盘', cards: 2, episodes: 0, selfs: 0, narrative: 0, persona: 0, evidence: 1, cov: 50, pins: 0 },
  }
  const oldStats = { files: oldHashTree.count, bytes: oldHashTree.bytes, oldIdFiles: oldIdHash.count, oldIdBytes: oldIdHash.bytes }

  // 3a) 最近写入 → deferred：不建新根、不备份、旧根不动；活动根回退旧根
  touchNow(join(oldRoot, 'main', 'data.json'))
  const dRep = autoBootstrap({ home })
  const backupsDir = join(home, '.dsh', 'consciousness-backups')
  const dHash = { root: hashTree(oldRoot).hash, id: hashTree(oldId).hash, bind: shaFile(bindings), pins: shaFile(oldPinsFile) }
  const activeDeferred = typeof fusionRoot.resolveActiveRoot === 'function' ? fusionRoot.resolveActiveRoot({ USERPROFILE: home, HOME: home }) : null
  check('upgrade', 'deferred_mode', dRep.mode === 'deferred' && dRep.deferred === true, { mode: 'deferred', deferred: true }, { mode: dRep.mode, deferred: dRep.deferred })
  check('upgrade', 'deferred_no_newroot_no_backup', !existsSync(newRoot) && !existsSync(backupsDir), true, { newRoot: existsSync(newRoot), backups: existsSync(backupsDir) })
  check('upgrade', 'deferred_oldroot_unchanged', dHash.root === oldBefore.root && dHash.id === oldBefore.id && dHash.bind === oldBefore.bind && dHash.pins === oldBefore.pins, true, dHash.root === oldBefore.root && dHash.id === oldBefore.id && dHash.bind === oldBefore.bind && dHash.pins === oldBefore.pins)
  if (activeDeferred) check('upgrade', 'deferred_active_root_legacy', activeDeferred.source === 'legacy' && activeDeferred.usingNew === false && resolve(activeDeferred.root).toLowerCase() === resolve(oldRoot).toLowerCase(), { source: 'legacy', usingNew: false }, { source: activeDeferred.source, usingNew: activeDeferred.usingNew })
  else skip('upgrade.deferred_active_root', 'fusion-root.js 未导出 resolveActiveRoot')

  // 3b) force 迁移
  const mRep = autoBootstrap({ home, force: true })
  const newSeas = seaNames(newRoot)
  const newDirs = (() => { try { return readdirSync(join(newRoot, 'seas')).sort() } catch { return [] } })()
  const newStats = treeStats(newRoot)
  const backupRoot = mRep.backup
  const backupStats = backupRoot && existsSync(backupRoot) ? treeStats(backupRoot) : { count: 0, bytes: 0 }
  // 备份白名单（与 cutover-execute / fusion-bootstrap 同口径）：旧海 data/meta/pins/handoff/raw(jsonl)/本海胎白名单；
  // 旧全局胎 identity/identity.jsonl/persona/self/narrative/episodes/audit/proposals；绑定/旧 pins；不含 secrets/噪声。
  const backupExpect = backupExpectation({ oldRoot, oldId, oldSeas, bindings, oldPinsFile })
  const backupAudit = auditBackup(backupRoot, backupExpect)
  const oldAfter = { root: hashTree(oldRoot).hash, id: hashTree(oldId).hash, bind: shaFile(bindings), pins: shaFile(oldPinsFile) }
  const bootstrapJson = (() => { try { return JSON.parse(readFileSync(join(newRoot, 'state', 'bootstrap.json'), 'utf8')) } catch { return null } })()

  check('upgrade', 'mode_migrated', mRep.mode === 'migrated', 'migrated', mRep.mode)
  checkEq('upgrade', 'migrated_set', sorted(mRep.migrated), sorted(oldSeas))
  const isoNotes = (mRep.notes || []).filter((n) => /没有本海胎/.test(n))
  const errNotes = (mRep.notes || []).filter((n) => /迁海失败|备份失败|pins 合并失败/.test(n))
  const isoNotesOk = isoNotes.length === 2 && isoNotes.some((n) => n.includes(FIX.oldSea)) && isoNotes.some((n) => n.includes(FIX.cnSea)) && isoNotes.every((n) => /空白独立胎（不复制 main 私密）/.test(n))
  check('upgrade', 'isolation_notes_expected', isoNotesOk && errNotes.length === 0, '2 条空白独立胎说明；0 条错误', { notes: (mRep.notes || []).map((n) => scrubForOutput(n)), iso: isoNotes.length, err: errNotes.length })
  check('upgrade', 'no_error_notes', errNotes.length === 0, 0, errNotes.length)
  checkEq('upgrade', 'new_seas', newDirs, sorted(oldSeas))
  check('upgrade', 'no_sample_or_noise', !newSeas.some((s) => /^sample-/i.test(s)) && !newDirs.includes('autowrite-selftest') && !newDirs.includes('bad..name') && !newDirs.includes('empty-shell'), true, newDirs)
  check('upgrade', 'bootstrap_marker', !!bootstrapJson && bootstrapJson.mode === 'migrated' && jsonSame(sorted(bootstrapJson.migrated || []), sorted(oldSeas)), 'migrated marker', bootstrapJson ? { mode: bootstrapJson.mode, migrated: bootstrapJson.migrated } : null)
  check('upgrade', 'oldroot_unchanged', oldAfter.root === oldBefore.root && oldAfter.id === oldBefore.id && oldAfter.bind === oldBefore.bind && oldAfter.pins === oldBefore.pins, true, { root: oldAfter.root === oldBefore.root, id: oldAfter.id === oldBefore.id, bind: oldAfter.bind === oldBefore.bind, pins: oldAfter.pins === oldBefore.pins })
  check('upgrade', 'backup_exists', !!backupRoot && existsSync(backupRoot) && backupStats.count > 0, true, { exists: !!backupRoot && existsSync(backupRoot), files: backupStats.count, bytes: backupStats.bytes })
  check('upgrade', 'backup_whitelist_complete', backupAudit.ok && mRep.backupFiles === backupAudit.count, '备份=白名单集合，逐字节同源；可回滚', { files: backupAudit.count, reported: mRep.backupFiles, noExtra: backupAudit.noExtra, missing: backupAudit.missing, extra: backupAudit.extra, contentMismatch: backupAudit.contentMismatch })
  check('upgrade', 'backup_excludes_secrets', backupAudit.forbidden.length === 0 && backupAudit.secretContent.length === 0, [], { forbidden: backupAudit.forbidden, secretContent: backupAudit.secretContent })
  // 回滚演练：只用备份还原旧根 → 再跑一次 autoBootstrap，应得到同 cards/身份/绑定/pins/raw
  const rbHome = join(SANDBOX, 'rollback-home')
  const rbOldRoot = join(rbHome, '.dsh', 'consciousness-seas')
  const rbOldId = join(rbHome, '.shitai')
  const rbNewRoot = join(rbHome, '.dsh', 'consciousness')
  mkdirp(join(rbHome, '.dsh'))
  cpSync(join(backupRoot, 'consciousness-seas'), rbOldRoot, { recursive: true })
  cpSync(join(backupRoot, 'shitai'), rbOldId, { recursive: true })
  copyFileSync(join(backupRoot, 'consciousness-bindings.json'), join(rbHome, '.dsh', 'consciousness-bindings.json'))
  copyFileSync(join(backupRoot, 'consciousness-pins.json'), join(rbHome, '.dsh', 'consciousness-pins.json'))
  const restoredPairs = backupExpect.list.map((rel) => {
    const dst = rel.startsWith('consciousness-seas/') ? join(rbHome, '.dsh', rel) : rel.startsWith('shitai/') ? join(rbHome, '.shitai', rel.slice('shitai/'.length)) : join(rbHome, '.dsh', rel)
    return { rel, ok: existsSync(dst) && shaFile(dst) === shaFile(backupExpect.sources.get(rel)) }
  })
  const rbBefore = hashTree(rbOldRoot).hash + '|' + hashTree(rbOldId).hash
  const rbRep = autoBootstrap({ home: rbHome, force: true, quietMs: 0 })
  const rbVmain = dataFor(rbNewRoot, 'main')
  const rbVold = dataFor(rbNewRoot, FIX.oldSea)
  const rbVcn = dataFor(rbNewRoot, FIX.cnSea)
  const rbBind = (() => { try { return JSON.parse(readFileSync(join(rbNewRoot, 'state', 'bindings.json'), 'utf8')) } catch { return null } })()
  const rbPins = (() => { try { return JSON.parse(readFileSync(join(rbNewRoot, 'pins.json'), 'utf8')) } catch { return null } })()
  const rbRaw = v04RawLine({ root: rbNewRoot, sea: 'main', main: join(rbNewRoot, 'seas', 'main'), idRoot: join(rbNewRoot, 'identity') }, FIX.mainRaw, 1)
  const rbAfter = hashTree(rbOldRoot).hash + '|' + hashTree(rbOldId).hash
  check('upgrade', 'backup_restore_matches_old', restoredPairs.every((x) => x.ok), '备份还原后与旧根关键文件逐字节一致', { files: restoredPairs.length, bad: restoredPairs.filter((x) => !x.ok).map((x) => x.rel) })
  check('upgrade', 'backup_rollback_replay', rbRep.mode === 'migrated' && rbVmain.cards.total === 3 && rbVmain.IDENT.name === '老用户胎' && rbVmain.IDENT.episodes === 5 && rbVold.cards.total === 2 && rbVold.IDENT.name === '旧二海' && rbVcn.cards.total === 2 && rbVcn.IDENT.name === '旧海沙盘' && rbVmain.seas.length === 3 && !!rbBind && Object.keys(rbBind.bySid).length === 3 && rbBind.bySid['win-cn'].sea === FIX.cnSea && !!rbPins && jsonSame((rbPins.pins || []).map((p) => p.id).sort(), [1, 2, 3]) && rbRaw.ok === true && rbBefore === rbAfter, '备份→重迁：cards/胎名/绑定/pins/raw 一致', { mode: rbRep.mode, main: { cards: rbVmain.cards.total, name: rbVmain.IDENT.name, episodes: rbVmain.IDENT.episodes }, old: { cards: rbVold.cards.total, name: rbVold.IDENT.name }, cn: { cards: rbVcn.cards.total, name: rbVcn.IDENT.name }, bindings: rbBind && Object.keys(rbBind.bySid).length, pins: rbPins && (rbPins.pins || []).map((p) => p.id), raw: rbRaw.ok, restoredOldUnchanged: rbBefore === rbAfter })

  // 逐海校验：data/meta/raw 哈希、胎（main=旧全局胎；非 main=空白独立胎）、无敏感文件
  const rawChecks = {}
  const dataOk = {}
  const sensitive = []
  const ID6 = ['episodes.jsonl', 'identity.json', 'identity.jsonl', 'narrative.jsonl', 'persona.json', 'self.jsonl']
  for (const sea of oldSeas) {
    const oldDir = join(oldRoot, sea)
    const newSeaDir = join(newRoot, 'seas', sea)
    dataOk[sea] = existsSync(join(newSeaDir, 'data.json')) && shaFile(join(oldDir, 'data.json')) === shaFile(join(newSeaDir, 'data.json'))
    // meta：main 放在 seas/main/meta.json；非 main 也在 seas/<sea>/meta.json
    dataOk[sea] = dataOk[sea] && existsSync(join(newSeaDir, 'meta.json')) && shaFile(join(oldDir, 'meta.json')) === shaFile(join(newSeaDir, 'meta.json'))
    // raw：只迁 *.jsonl，内容哈希一致，非 jsonl 不在
    const oldRaw = existsSync(join(oldDir, 'raw')) ? readdirSync(join(oldDir, 'raw')).filter((f) => /\.jsonl$/i.test(f)).sort() : []
    const newRaw = existsSync(join(newSeaDir, 'raw')) ? readdirSync(join(newSeaDir, 'raw')).sort() : []
    dataOk[sea] = dataOk[sea] && jsonSame(newRaw, oldRaw) && oldRaw.every((f) => shaFile(join(oldDir, 'raw', f)) === shaFile(join(newSeaDir, 'raw', f)))
    rawChecks[sea] = { oldRaw, newRaw }
  }
  // main 胎 = 旧全局 .shitai 白名单 10 文件（6 身份 + audit + personality-state + decay-tick + sea-scan）逐字节一致
  const mainIdDir = join(newRoot, 'identity')
  const mainIdFiles = existsSync(mainIdDir) ? readdirSync(mainIdDir).sort() : []
  const ID_MAIN = [...ID6, 'audit.jsonl', 'personality-state.json', 'decay-tick.json', 'sea-scan.json']
  const mainIdOk = jsonSame(mainIdFiles, sorted(ID_MAIN)) && ID_MAIN.every((f) => existsSync(join(mainIdDir, f)) && shaFile(join(oldId, f)) === shaFile(join(mainIdDir, f)))
  // 非 main 胎 = 空白独立胎 6 文件（中性名=metaName；relationship 空；persona 空；jsonl 全空）
  const blankIdentity = {}
  for (const sea of oldSeas.filter((s) => s !== 'main')) {
    const idDir = join(newRoot, 'seas', sea, 'identity')
    const files = existsSync(idDir) ? readdirSync(idDir).sort() : []
    const idj = (() => { try { return JSON.parse(readFileSync(join(idDir, 'identity.json'), 'utf8')) } catch { return {} } })()
    const per = (() => { try { return JSON.parse(readFileSync(join(idDir, 'persona.json'), 'utf8')) } catch { return {} } })()
    const emptyJsonl = ['episodes.jsonl', 'identity.jsonl', 'narrative.jsonl', 'self.jsonl'].every((f) => existsSync(join(idDir, f)) && readFileSync(join(idDir, f), 'utf8').trim() === '')
    const expectName = EXPECT[sea].name
    blankIdentity[sea] = {
      ok: jsonSame(files, sorted(ID6)) && idj.name === expectName && idj.relationship === '' && idj.tone && idj.tone.address === expectName
        && (idj.goals || []).length === 0 && (idj.projects || []).length === 0 && (idj.boundaries || []).length === 0 && (idj.aliases || []).length === 0
        && per.text === '' && emptyJsonl,
      files, name: idj.name, relationship: idj.relationship, toneAddress: idj.tone && idj.tone.address, personaText: per.text, emptyJsonl,
    }
  }
  for (const rel of walkFiles(newRoot)) {
    if (/provider|deepseek\.key|(^|\/)token$|lease\.json|private-seed|\.bak$|\.pid$|(^|\/)logs\//i.test(rel)) sensitive.push(rel)
  }
  check('upgrade', 'per_sea_data_meta_raw', Object.values(dataOk).every(Boolean), true, dataOk)
  check('upgrade', 'main_identity_matches_shitai', mainIdOk, '10 文件（6 身份 + audit + personality-state + decay-tick + sea-scan）与 .shitai 逐字节一致', { files: mainIdFiles, ok: mainIdOk })
  check('upgrade', 'non_main_blank_identity', Object.values(blankIdentity).every((x) => x.ok), '6 文件空白独立胎：名字=metaName，persona/self/narrative/episodes 空', Object.fromEntries(Object.entries(blankIdentity).map(([k, v]) => [k, { ok: v.ok, files: v.files.length, name: v.name, relationship: v.relationship, toneAddress: v.toneAddress, personaText: v.personaText, emptyJsonl: v.emptyJsonl }])))
  check('upgrade', 'no_sensitive_files_in_newroot', sensitive.length === 0, [], sensitive)
  check('upgrade', 'raw_skips_non_jsonl', !existsSync(join(newRoot, 'seas', 'main', 'raw', 'skip.bak')) && !existsSync(join(newRoot, 'seas', FIX.oldSea, 'raw', 'notes.txt')), true, rawChecks)

  // buildData：每海内容
  const Vmain = dataFor(newRoot, 'main')
  const Vold = dataFor(newRoot, FIX.oldSea)
  const Vcn = dataFor(newRoot, FIX.cnSea)
  const bindingsNew = (() => { try { return JSON.parse(readFileSync(join(newRoot, 'state', 'bindings.json'), 'utf8')) } catch { return null } })()
  const pinsNew = (() => { try { return JSON.parse(readFileSync(join(newRoot, 'pins.json'), 'utf8')) } catch { return null } })()
  const mainSeaPins = (() => { try { return JSON.parse(readFileSync(join(newRoot, 'seas', 'main', 'pins.json'), 'utf8')) } catch { return null } })()
  const windowsMap = Object.fromEntries((Vmain.seas || []).map((s) => [s.sea, s.windows]))
  const metaNameMap = Object.fromEntries((Vmain.seas || []).map((s) => [s.sea, s.metaName]))
  const colorMap = Object.fromEntries((Vmain.seas || []).map((s) => [s.sea, s.colorIndex]))
  check('upgrade', 'main_cards', Vmain.cards.total === 3 && Vmain.cards.alive === 3 && Vmain.cards.edges === 2 && Vmain.cards.rules === 1 && Vmain.cards.promises === 1 && Vmain.cards.promisesOpen === 1 && Vmain.cards.evidence === 2 && Vmain.cards.cov === 66.7 && Vmain.cards.pins === 3 && Vmain.CARDS.length === 1 && Vmain.RULES.length === 1 && Vmain.PROMISES.length === 1, { total: 3, alive: 3, edges: 2, rules: 1, promises: 1, promisesOpen: 1, evidence: 2, cov: 66.7, pins: 3 }, { total: Vmain.cards.total, alive: Vmain.cards.alive, edges: Vmain.cards.edges, rules: Vmain.cards.rules, promises: Vmain.cards.promises, promisesOpen: Vmain.cards.promisesOpen, evidence: Vmain.cards.evidence, cov: Vmain.cards.cov, pins: Vmain.cards.pins, facts: Vmain.CARDS.length, rulesN: Vmain.RULES.length, promisesN: Vmain.PROMISES.length })
  check('upgrade', 'main_identity', Vmain.IDENT.name === '老用户胎' && Vmain.IDENT.role === '并肩' && Vmain.IDENT.version === 'v2' && Vmain.IDENT.episodes === 5 && Vmain.IDENT.goals.length === 1 && Vmain.IDENT.projects.length === 1 && Vmain.IDENT.aliases === 1 && Vmain.IDENT.boundaries === 1 && Vmain.SHITAI.counts.selfVersions === 2 && Vmain.SHITAI.counts.narrative === 2 && Vmain.AUTO.chars > 0, 'identity from .shitai', { name: Vmain.IDENT.name, role: Vmain.IDENT.role, ver: Vmain.IDENT.version, episodes: Vmain.IDENT.episodes, goals: Vmain.IDENT.goals.length, projects: Vmain.IDENT.projects.length, aliases: Vmain.IDENT.aliases, boundaries: Vmain.IDENT.boundaries, selfs: Vmain.SHITAI.counts.selfVersions, narrative: Vmain.SHITAI.counts.narrative, autoChars: Vmain.AUTO.chars })
  check('upgrade', 'old_sea_cards', Vold.cards.total === 2 && Vold.cards.pins === 1 && Vold.cards.evidence === 1 && Vold.cards.cov === 50 && Vold.IDENT.name === '旧二海' && Vold.IDENT.episodes === 0 && Vold.SHITAI.counts.selfVersions === 0 && Vold.SHITAI.counts.narrative === 0 && Vold.SHITAI.counts.personaChars === 0 && Vcn.cards.total === 2 && Vcn.cards.pins === 0 && Vcn.cards.evidence === 1 && Vcn.cards.cov === 50 && Vcn.IDENT.name === '旧海沙盘' && Vcn.IDENT.episodes === 0 && Vcn.SHITAI.counts.personaChars === 0, 'per-sea data + blank identity', { old: { cards: Vold.cards.total, pins: Vold.cards.pins, evidence: Vold.cards.evidence, cov: Vold.cards.cov, name: Vold.IDENT.name, episodes: Vold.IDENT.episodes, selfs: Vold.SHITAI.counts.selfVersions, narrative: Vold.SHITAI.counts.narrative, persona: Vold.SHITAI.counts.personaChars }, cn: { cards: Vcn.cards.total, pins: Vcn.cards.pins, evidence: Vcn.cards.evidence, cov: Vcn.cards.cov, name: Vcn.IDENT.name, episodes: Vcn.IDENT.episodes, persona: Vcn.SHITAI.counts.personaChars } })
  const nonMainLeak = ownContent(Vold).includes('老用户胎') || ownContent(Vold).includes('旧人格档') || ownContent(Vold).includes('旧自述') || ownContent(Vcn).includes('老用户胎') || ownContent(Vcn).includes('旧人格档')
  check('upgrade', 'non_main_no_main_private', !nonMainLeak, true, nonMainLeak)
  check('upgrade', 'pins_merge_main_and_global', !!pinsNew && jsonSame((pinsNew.pins || []).map((p) => p.id).sort(), [1, 2, 3]) && (pinsNew.pins || []).find((p) => p.id === 2 && p.note === '全局覆盖') && !!mainSeaPins && (mainSeaPins.pins || []).length === 2, '新根 pins = 旧 main(1,2) + 全局(2 覆盖,3) = [1,2,3]；main 本海 pins 仍 2 条', pinsNew ? { rootPins: (pinsNew.pins || []).map((p) => ({ id: p.id, note: p.note || '' })), mainSeaPins: mainSeaPins && (mainSeaPins.pins || []).length, VmainPins: Vmain.cards.pins } : null)
  check('upgrade', 'bindings_preserved', !!bindingsNew && bindingsNew.v === 1 && bindingsNew.bySid['win-main'].sea === 'main' && bindingsNew.bySid['win-old2'].sea === FIX.oldSea && bindingsNew.bySid['win-cn'].sea === FIX.cnSea && Vmain.bindings.length === 3, '3 bindings', bindingsNew ? { bySid: Object.fromEntries(Object.entries(bindingsNew.bySid).map(([k, v]) => [k, v.sea])), list: Vmain.bindings.length } : null)
  check('upgrade', 'sea_list_meta_windows', jsonSame(sorted(Vmain.seas.map((s) => s.sea)), sorted(oldSeas)) && windowsMap.main === 1 && windowsMap[FIX.oldSea] === 1 && windowsMap[FIX.cnSea] === 1 && metaNameMap[FIX.oldSea] === '旧二海' && metaNameMap[FIX.cnSea] === '旧海沙盘' && colorMap.main === 0 && colorMap[FIX.cnSea] === 1 && colorMap[FIX.oldSea] === 2, 'seas/windows/colors', { seas: Vmain.seas.map((s) => s.sea), windows: windowsMap, metaName: metaNameMap, colorIndex: colorMap })
  check('upgrade', 'non_main_whiteboard_runtime', Vold.HEART.blank === true && Vold.HEART.fresh === false && Vold.TURN_REAL.blank === true && Vold.TURN_REAL.writes.n === 0 && Vcn.HEART.blank === true && Vcn.TURN_REAL.blank === true && !!Vmain.LIFE && Vmain.LIFE.ok === true && Vmain.LIFE.fresh === false, 'non-main reads own (empty) runtime', { old: { heartBlank: Vold.HEART.blank, heartFresh: Vold.HEART.fresh, turnBlank: Vold.TURN_REAL.blank, writes: Vold.TURN_REAL.writes.n }, cn: { heartBlank: Vcn.HEART.blank, turnBlank: Vcn.TURN_REAL.blank }, life: Vmain.LIFE && { ok: Vmain.LIFE.ok, fresh: Vmain.LIFE.fresh } })
  // raw 真读：main 用显式 main；非 main 用临时根
  const rawMain = v04RawLine({ root: newRoot, sea: 'main', main: join(newRoot, 'seas', 'main'), idRoot: join(newRoot, 'identity') }, FIX.mainRaw, 1)
  const rawOld = v04RawLine({ root: newRoot, sea: FIX.oldSea }, FIX.oldRaw, 1)
  const rawCn = v04RawLine({ root: newRoot, sea: FIX.cnSea }, FIX.cnRaw, 2)
  check('upgrade', 'raw_pointers_readable', rawMain.ok === true && /主海原话一/.test(rawMain.text || '') && rawOld.ok === true && /旧二原话/.test(rawOld.text || '') && rawCn.ok === true && /演示回话/.test(rawCn.text || ''), true, { main: rawMain.ok, old: rawOld.ok, cn: rawCn.ok })
  const oldCard1 = Vold.CARDS.find((c) => c.id === 1) || null
  check('upgrade', 'evidence_pointer_roundtrip', Vmain.CARDS[0] && Vmain.CARDS[0].rawRef && Vmain.CARDS[0].rawRef.file === FIX.mainRaw && Vmain.CARDS[0].rawRef.line === 1 && oldCard1 && oldCard1.rawRef && oldCard1.rawRef.file === FIX.oldRaw, true, { main: Vmain.CARDS[0] && Vmain.CARDS[0].rawRef, old: oldCard1 && oldCard1.rawRef })

  // 活动根（迁移后）→ 新根；显式 CONSCIOUSNESS_HOME 优先
  if (typeof fusionRoot.resolveActiveRoot === 'function') {
    const a = fusionRoot.resolveActiveRoot({ USERPROFILE: home, HOME: home })
    const e = fusionRoot.resolveActiveRoot({ USERPROFILE: home, HOME: home, CONSCIOUSNESS_HOME: join(SANDBOX, 'env-root') })
    check('upgrade', 'active_root_new', a.source === 'new' && a.usingNew === true && resolve(a.root).toLowerCase() === resolve(newRoot).toLowerCase(), { source: 'new', usingNew: true }, { source: a.source, usingNew: a.usingNew })
    check('upgrade', 'active_root_explicit_wins', e.source === 'env' && e.usingNew === true && resolve(e.root).toLowerCase() === resolve(join(SANDBOX, 'env-root')).toLowerCase(), { source: 'env', usingNew: true }, { source: e.source, usingNew: e.usingNew })
  } else skip('upgrade.active_root', 'fusion-root.js 未导出 resolveActiveRoot')

  // 3c) 幂等：already 不覆盖、不再备份
  writeText(join(newRoot, 'state', 'acceptance-sentinel.txt'), 'keep-me')
  const snapBefore = hashTree(newRoot)
  const backupDirsBefore = existsSync(backupsDir) ? readdirSync(backupsDir).sort() : []
  const iRep1 = autoBootstrap({ home, force: true })
  const iRep2 = autoBootstrap({ home })
  const snapAfter = hashTree(newRoot)
  const backupDirsAfter = existsSync(backupsDir) ? readdirSync(backupsDir).sort() : []
  const oldAfterIdem = { root: hashTree(oldRoot).hash, id: hashTree(oldId).hash, bind: shaFile(bindings), pins: shaFile(oldPinsFile) }
  check('upgrade', 'idempotent_already_force', iRep1.mode === 'already' && iRep1.migrated.length === 0, 'already', iRep1.mode)
  check('upgrade', 'idempotent_already_no_force', iRep2.mode === 'already', 'already', iRep2.mode)
  check('upgrade', 'idempotent_no_overwrite', snapBefore.hash === snapAfter.hash && existsSync(join(newRoot, 'state', 'acceptance-sentinel.txt')), true, { hashSame: snapBefore.hash === snapAfter.hash, sentinel: existsSync(join(newRoot, 'state', 'acceptance-sentinel.txt')) })
  check('upgrade', 'idempotent_no_new_backup', jsonSame(backupDirsBefore, backupDirsAfter), true, { before: backupDirsBefore.length, after: backupDirsAfter.length })
  check('upgrade', 'oldroot_unchanged_after_idem', oldAfterIdem.root === oldBefore.root && oldAfterIdem.id === oldBefore.id && oldAfterIdem.bind === oldBefore.bind && oldAfterIdem.pins === oldBefore.pins, true, oldAfterIdem.root === oldBefore.root && oldAfterIdem.id === oldBefore.id && oldAfterIdem.bind === oldBefore.bind && oldAfterIdem.pins === oldBefore.pins)

  // 3d) 旧海自带本海胎：迁它自己的胎，不串 main；main 仍拿旧全局胎（多海隔离另一支）
  {
    const ownHome = join(SANDBOX, 'own-id-home')
    const oldRootO = join(ownHome, '.dsh', 'consciousness-seas')
    const oldIdO = join(ownHome, '.shitai')
    const newRootO = join(ownHome, '.dsh', 'consciousness')
    mkdirp(join(ownHome, '.dsh'))
    writeJson(join(oldRootO, 'main', 'data.json'), { points: [{ id: 1, title: '主海私密卡', text: '主海私密卡文。', kind: 'fact', born: 1798000000000, strength: 3 }], edges: [] })
    writeJson(join(oldRootO, 'main', 'meta.json'), { name: '主识海', colorIndex: 0 })
    writeJson(join(oldRootO, 'own-sea', 'data.json'), { points: [{ id: 1, title: '本海卡', text: '本海卡文。', kind: 'fact', born: 1797000000000, strength: 2 }], edges: [] })
    writeJson(join(oldRootO, 'own-sea', 'meta.json'), { name: '自己的海', colorIndex: 1 })
    writeJson(join(oldRootO, 'own-sea', 'identity', 'identity.json'), { version: 3, name: '二海自己的胎', relationship: '搭档', address: '二海', tone: { style: '短句', address: '二海', bannedWords: [], catchphrases: [] }, boundaries: ['本海边'], goals: ['本海目标'], projects: [], updatedAt: '2026-12-20T00:00:00Z' })
    writeJson(join(oldRootO, 'own-sea', 'identity', 'persona.json'), { text: '二海自己的人格档', updatedAt: '2026-12-20T00:00:00Z' })
    writeJsonl(join(oldRootO, 'own-sea', 'identity', 'self.jsonl'), [{ id: 'o1', text: '二海自述', selfAt: '2026-12-01T00:00:00Z' }])
    writeJsonl(join(oldRootO, 'own-sea', 'identity', 'narrative.jsonl'), [{ at: '2026-12-01T00:00:00Z', text: '二海叙事' }])
    writeJsonl(join(oldRootO, 'own-sea', 'identity', 'episodes.jsonl'), [
      { id: 'oe1', role: 'user', at: '2026-12-01T00:00:00Z', text: '二海对话一' },
      { id: 'oe2', role: 'assistant', at: '2026-12-01T00:01:00Z', text: '二海对话二' },
    ])
    writeJsonl(join(oldRootO, 'own-sea', 'identity', 'identity.jsonl'), [
      { version: 1, basis: ['1'], at: '2026-12-01T00:00:00Z' },
      { version: 2, basis: ['2'], at: '2026-12-02T00:00:00Z' },
      { version: 3, basis: ['3'], at: '2026-12-03T00:00:00Z' },
    ])
    writeJson(join(oldIdO, 'identity.json'), { version: 2, name: '主海旧胎', relationship: '并肩', address: '主海', tone: { style: '', address: '主海', bannedWords: [], catchphrases: [] }, boundaries: [], goals: [], projects: [], updatedAt: '2026-12-20T00:00:00Z' })
    writeJson(join(oldIdO, 'persona.json'), { text: '主海私密人格档', updatedAt: '2026-12-20T00:00:00Z' })
    writeJsonl(join(oldIdO, 'self.jsonl'), [{ id: 'm1', text: '主海私密自述', selfAt: '2026-12-01T00:00:00Z' }])
    writeJsonl(join(oldIdO, 'narrative.jsonl'), [{ at: '2026-12-01T00:00:00Z', text: '主海私密叙事' }])
    writeJsonl(join(oldIdO, 'episodes.jsonl'), [{ id: 'me1', role: 'user', at: '2026-12-01T00:00:00Z', text: '主海私密对话' }])
    writeText(join(oldIdO, 'identity.jsonl'), '')
    writeJson(join(oldIdO, 'provider.json'), { apiKey: 'sk-TEST-DECOY-own-provider' })
    writeText(join(oldIdO, 'deepseek.key'), 'sk-TEST-DECOY-own-deepseek')
    const beforeO = hashTree(oldRootO).hash + '|' + hashTree(oldIdO).hash
    const repO = autoBootstrap({ home: ownHome, force: true, quietMs: 0 })
    const VmO = dataFor(newRootO, 'main')
    const VoO = dataFor(newRootO, 'own-sea')
    const ownExpect = backupExpectation({ oldRoot: oldRootO, oldId: oldIdO, oldSeas: ['main', 'own-sea'], bindings: join(ownHome, '.dsh', 'consciousness-bindings.json'), oldPinsFile: join(ownHome, '.dsh', 'consciousness-pins.json') })
    const ownAudit = auditBackup(repO.backup, ownExpect)
    const afterO = hashTree(oldRootO).hash + '|' + hashTree(oldIdO).hash
    const notesO = (repO.notes || []).map((n) => scrubForOutput(n))
    const noCross = !ownContent(VmO).includes('二海自述') && !ownContent(VmO).includes('二海自己的人格档') && !ownContent(VmO).includes('二海对话一') && !ownContent(VmO).includes('本海卡文')
      && !ownContent(VoO).includes('主海私密') && !ownContent(VoO).includes('主海旧胎')
    check('ownid', 'mode_migrated', repO.mode === 'migrated' && jsonSame(sorted(repO.migrated), ['main', 'own-sea']), { mode: 'migrated', migrated: ['main', 'own-sea'] }, { mode: repO.mode, migrated: repO.migrated })
    check('ownid', 'main_gets_global_id', VmO.IDENT.name === '主海旧胎' && VmO.IDENT.episodes === 1 && VmO.SHITAI.counts.personaChars > 0 && VmO.cards.total === 1, { name: '主海旧胎', episodes: 1, cards: 1 }, { name: VmO.IDENT.name, episodes: VmO.IDENT.episodes, persona: VmO.SHITAI.counts.personaChars, cards: VmO.cards.total })
    check('ownid', 'own_sea_gets_own_id', VoO.IDENT.name === '二海自己的胎' && VoO.IDENT.role === '搭档' && VoO.IDENT.version === 'v3' && VoO.IDENT.episodes === 2 && VoO.IDENT.goals.length === 1 && VoO.IDENT.boundaries === 1 && VoO.SHITAI.counts.selfVersions === 1 && VoO.SHITAI.counts.narrative === 1 && VoO.SHITAI.counts.personaChars > 0 && VoO.AUTO.chars > 0 && VoO.cards.total === 1, { name: '二海自己的胎', role: '搭档', ver: 'v3', episodes: 2, selfs: 1, narrative: 1, persona: '>0', cards: 1 }, { name: VoO.IDENT.name, role: VoO.IDENT.role, ver: VoO.IDENT.version, episodes: VoO.IDENT.episodes, selfs: VoO.SHITAI.counts.selfVersions, narrative: VoO.SHITAI.counts.narrative, persona: VoO.SHITAI.counts.personaChars, auto: VoO.AUTO.chars, cards: VoO.cards.total })
    const ownPersonaText = (() => { try { return JSON.parse(readFileSync(join(newRootO, 'seas', 'own-sea', 'identity', 'persona.json'), 'utf8')).text } catch { return '' } })()
    const ownContentOk = ownContent(VoO).includes('二海自述') && ownContent(VoO).includes('二海对话一') && ownPersonaText === '二海自己的人格档'
    check('ownid', 'own_id_persona_self_content', ownContentOk, { self: '二海自述', episode: '二海对话一', persona: '二海自己的人格档' }, { self: ownContent(VoO).includes('二海自述'), episode: ownContent(VoO).includes('二海对话一'), persona: ownPersonaText })
    check('ownid', 'no_cross_leak', noCross, true, noCross)
    check('ownid', 'no_isolation_note_for_own_id', !notesO.some((n) => /没有本海胎/.test(n)) && notesO.every((n) => !/迁海失败|备份失败/.test(n)), true, notesO)
    check('ownid', 'oldroot_unchanged', afterO === beforeO, true, afterO === beforeO)
    check('ownid', 'backup_exists', !!repO.backup && existsSync(repO.backup), true, !!repO.backup && existsSync(repO.backup))
    check('ownid', 'backup_has_own_identity_and_no_secrets', ownAudit.ok && ownAudit.files.includes('consciousness-seas/own-sea/identity/identity.json') && ownAudit.files.includes('consciousness-seas/own-sea/identity/episodes.jsonl') && ownAudit.files.includes('shitai/identity.json') && ownAudit.secretContent.length === 0, '备份含本海胎白名单（own-sea/identity/*）+ 旧全局胎；不含 secrets', { files: ownAudit.files, noExtra: ownAudit.noExtra, contentMismatch: ownAudit.contentMismatch, forbidden: ownAudit.forbidden, secretContent: ownAudit.secretContent })
    scanJsonInto('upgradeData', 'buildData.ownid.main', VmO)
    scanJsonInto('upgradeData', 'buildData.ownid.own-sea', VoO)
    scanFilesInto('upgradeData', newRootO, 'own-id-home/.dsh/consciousness/')
    result.scenarios.ownIdentity = { mode: repO.mode, migrated: repO.migrated, mainName: VmO.IDENT.name, ownName: VoO.IDENT.name, ownEpisodes: VoO.IDENT.episodes, ownCards: VoO.cards.total, notes: notesO, oldRootUnchanged: afterO === beforeO, backupFiles: ownAudit.count, backupHasOwnIdentity: ownAudit.ok, backupNoSecrets: ownAudit.forbidden.length === 0 && ownAudit.secretContent.length === 0 }
  }

  // 隐私：迁移后新根文件 + 3 海 buildData
  scanJsonInto('upgradeData', 'buildData.upgrade.main', Vmain)
  scanJsonInto('upgradeData', 'buildData.upgrade.old-sandbox', Vold)
  scanJsonInto('upgradeData', 'buildData.upgrade.cn', Vcn)
  scanFilesInto('upgradeData', newRoot, 'upgrade-home/.dsh/consciousness/')

  result.scenarios.upgrade = {
    durationMs: Date.now() - t0,
    old: { seas: oldSeas, files: oldStats.files, bytes: oldStats.bytes, oldIdFiles: oldStats.oldIdFiles, oldIdBytes: oldStats.oldIdBytes, cards: 3 + 2 + 2, rawFiles: 3, rawLines: 5, bindings: 3, pinsGlobal: 2, pinsMain: 2 },
    deferred: { mode: dRep.mode, note: (dRep.notes || []).map((n) => scrubForOutput(n)), newRootExists: false },
    migrated: { mode: mRep.mode, seas: sorted(mRep.migrated), newFiles: newStats.count, newBytes: newStats.bytes, backupFiles: backupAudit.count, backupBytes: backupAudit.bytes },
    backup: { exists: !!backupRoot && existsSync(backupRoot), whitelistExact: backupAudit.noExtra, contentMatches: backupAudit.contentMismatch.length === 0, files: backupAudit.count, bytes: backupAudit.bytes, reportedByLib: mRep.backupFiles, excludesSecrets: backupAudit.forbidden.length === 0 && backupAudit.secretContent.length === 0, rollbackReplay: rbRep.mode === 'migrated', restoredFiles: restoredPairs.filter((x) => x.ok).length, restoredTotal: restoredPairs.length },
    oldRootUnchanged: { root: oldAfter.root === oldBefore.root, id: oldAfter.id === oldBefore.id, bind: oldAfter.bind === oldBefore.bind, pins: oldAfter.pins === oldBefore.pins },
    identity: { main: { name: Vmain.IDENT.name, version: Vmain.IDENT.version, episodes: Vmain.IDENT.episodes }, [FIX.oldSea]: { name: Vold.IDENT.name, episodes: Vold.IDENT.episodes, personaChars: Vold.SHITAI.counts.personaChars }, [FIX.cnSea]: { name: Vcn.IDENT.name, episodes: Vcn.IDENT.episodes, personaChars: Vcn.SHITAI.counts.personaChars } },
    pins: pinsNew ? { root: (pinsNew.pins || []).map((p) => ({ id: p.id, note: p.note || '' })), mainSea: mainSeaPins && (mainSeaPins.pins || []).map((p) => p.id), oldSandbox: Vold.cards.pins, cn: Vcn.cards.pins, VmainPins: Vmain.cards.pins } : null,
    bindings: bindingsNew ? Object.fromEntries(Object.entries(bindingsNew.bySid).map(([k, v]) => [k, v.sea])) : null,
    raw: { main: rawMain.ok, old: rawOld.ok, cn: rawCn.ok },
    idempotent: { force: iRep1.mode, plain: iRep2.mode, hashSame: snapBefore.hash === snapAfter.hash, sentinel: true, backups: backupDirsAfter.length },
  }
  timeGroup('upgrade', t0)
}

/* ============================================================================
 * 场景 4：失败安全（单海复制失败 → partial；备份目标被占 → 不写新根）
 * ========================================================================== */
function scenarioFailure() {
  const t0 = Date.now()

  // 4a) 单海复制失败：旧根/旧胎在、其余海照迁、partial、已迁海白名单备份完整、旧根不动、再启动 already 不重试
  {
    const home = join(SANDBOX, 'partial-home')
    const oldRoot = join(home, '.dsh', 'consciousness-seas')
    const oldId = join(home, '.shitai')
    const newRoot = join(home, '.dsh', 'consciousness')
    mkdirp(join(home, '.dsh'))
    writeJson(join(oldRoot, 'main', 'data.json'), { points: [{ id: 1, title: '部分主卡', text: '部分主卡一。', kind: 'fact', born: 1798000000000, strength: 3 }], edges: [] })
    writeJson(join(oldRoot, 'main', 'meta.json'), { name: '主识海', colorIndex: 0 })
    writeJsonl(join(oldRoot, 'main', 'raw', FIX.mainRaw), [{ at: '2026-12-28T01:00:00Z', who: 'user', text: '部分主海原话一。' }])
    writeJson(join(oldRoot, FIX.oldSea, 'data.json'), { points: [{ id: 1, title: '部分旧二卡', text: '部分旧二卡一。', kind: 'fact', born: 1797000000000, strength: 2 }], edges: [] })
    writeJson(join(oldRoot, FIX.oldSea, 'meta.json'), { name: '旧二海', colorIndex: 2 })
    writeJsonl(join(oldRoot, FIX.oldSea, 'raw', FIX.oldRaw), [{ at: '2026-12-12T02:00:00Z', who: 'user', text: '部分旧二原话一。' }])
    // 坏海：data.json 是目录 → copyFileSync 失败
    mkdirp(join(oldRoot, 'broken-sea', 'data.json'))
    writeText(join(oldRoot, 'broken-sea', 'data.json', 'child.txt'), 'x')
    writeJson(join(oldRoot, 'broken-sea', 'meta.json'), { name: '坏海', colorIndex: 3 })
    seedOldIdentity(oldId)
    const beforeRoot = hashTree(oldRoot).hash
    const beforeId = hashTree(oldId).hash
    let rep = null, err = null
    try { rep = autoBootstrap({ home, force: true, quietMs: 0 }) } catch (e) { err = errText(e) }
    const afterRoot = hashTree(oldRoot).hash
    const afterId = hashTree(oldId).hash
    const newDirs = (() => { try { return readdirSync(join(newRoot, 'seas')).sort() } catch { return [] } })()
    const stub = existsSync(join(newRoot, 'seas', 'broken-sea')) && !existsSync(join(newRoot, 'seas', 'broken-sea', 'data.json'))
    const backupRoot = rep && rep.backup
    // 白名单备份：已迁海（main/old-sandbox）的 data/meta/raw + 旧全局胎白名单；坏海 data.json 是目录不备份；无 secrets。
    const pExpect = backupExpectation({ oldRoot, oldId, oldSeas: ['main', FIX.oldSea, 'broken-sea'], bindings: join(home, '.dsh', 'consciousness-bindings.json'), oldPinsFile: join(home, '.dsh', 'consciousness-pins.json') })
    const pAudit = auditBackup(backupRoot, pExpect)
    const pMigratedSeas = ['main', FIX.oldSea]
    const pMigratedDataOk = pMigratedSeas.every((s) => ['data.json', 'meta.json'].every((f) => pAudit.files.includes('consciousness-seas/' + s + '/' + f) && pAudit.contentMismatch.indexOf('consciousness-seas/' + s + '/' + f) === -1) && pAudit.files.includes('consciousness-seas/' + s + '/raw/' + (s === 'main' ? FIX.mainRaw : FIX.oldRaw)))
    const pGlobalIdOk = pAudit.files.includes('shitai/identity.json') && pAudit.files.includes('shitai/episodes.jsonl') && pAudit.files.includes('shitai/audit.jsonl') && pAudit.files.includes('shitai/proposals.jsonl') && pAudit.contentMismatch.indexOf('shitai/identity.json') === -1
    const Vmain = dataFor(newRoot, 'main')
    const Vold = dataFor(newRoot, FIX.oldSea)
    let rep2 = null
    try { rep2 = autoBootstrap({ home, force: true }) } catch (e) { rep2 = { error: errText(e) } }
    check('failure', 'partial_no_throw', !err && !!rep, 'returns report (no throw)', err || (rep && rep.mode))
    check('failure', 'partial_mode', !!rep && rep.mode === 'partial' && rep.deferred === false, 'partial', rep && rep.mode)
    check('failure', 'partial_rest_migrated', !!rep && jsonSame(sorted(rep.migrated), ['main', FIX.oldSea]), ['main', FIX.oldSea], rep && rep.migrated)
    check('failure', 'partial_note_names_broken_sea', !!rep && (rep.notes || []).some((n) => /broken-sea|迁海失败/.test(n)), 'note mentions broken-sea', (rep && rep.notes || []).map((n) => scrubForOutput(n)))
    check('failure', 'partial_oldroot_intact', beforeRoot === afterRoot && beforeId === afterId, true, { root: beforeRoot === afterRoot, id: beforeId === afterId })
    check('failure', 'partial_backup_complete', !!backupRoot && existsSync(backupRoot) && pAudit.ok && pMigratedDataOk && pGlobalIdOk, '已迁海 data/meta/raw + 旧全局胎白名单备份完整；坏海 data.json 未备份', { backupExists: !!backupRoot && existsSync(backupRoot), whitelistExact: pAudit.noExtra, contentMismatch: pAudit.contentMismatch, migratedData: pMigratedDataOk, globalId: pGlobalIdOk, files: pAudit.count, brokenDataBackedUp: pAudit.files.includes('consciousness-seas/broken-sea/data.json') })
    check('failure', 'partial_backup_no_secrets', pAudit.forbidden.length === 0 && pAudit.secretContent.length === 0, [], { forbidden: pAudit.forbidden, secretContent: pAudit.secretContent })
    check('failure', 'partial_good_seas_readable', Vmain.cards.total === 1 && Vold.cards.total === 1 && newDirs.includes('main') && newDirs.includes(FIX.oldSea), true, { main: Vmain.cards.total, old: Vold.cards.total, seas: newDirs })
    check('failure', 'partial_broken_sea_stub_visible', stub, true, { brokenSeaDir: existsSync(join(newRoot, 'seas', 'broken-sea')), dataJson: existsSync(join(newRoot, 'seas', 'broken-sea', 'data.json')) })
    check('failure', 'partial_second_start_already_no_retry', rep2 && rep2.mode === 'already', 'already', rep2 && rep2.mode)
    result.scenarios.partial = { mode: rep && rep.mode, migrated: rep && rep.migrated, notes: (rep && rep.notes || []).map((n) => scrubForOutput(n)), newSeas: newDirs, brokenStub: stub, secondStart: rep2 && rep2.mode, backupFiles: pAudit.count, backupWhitelistExact: pAudit.noExtra, backupMigratedData: pMigratedDataOk, backupGlobalId: pGlobalIdOk, backupNoSecrets: pAudit.forbidden.length === 0 && pAudit.secretContent.length === 0, backupHasBrokenData: pAudit.files.includes('consciousness-seas/broken-sea/data.json') }
  }

  // 4b) 备份目标被占：迁移必须停手，不写新根；旧根不动
  {
    const home = join(SANDBOX, 'backup-blocked-home')
    const oldRoot = join(home, '.dsh', 'consciousness-seas')
    const oldId = join(home, '.shitai')
    const newRoot = join(home, '.dsh', 'consciousness')
    mkdirp(join(home, '.dsh'))
    writeJson(join(oldRoot, 'main', 'data.json'), { points: [{ id: 1, title: '备份阻塞卡', text: 'x', kind: 'fact' }], edges: [] })
    writeJson(join(oldRoot, 'main', 'meta.json'), { name: '主识海', colorIndex: 0 })
    seedOldIdentity(oldId)
    const now = 1798000000000
    const stamp = new Date(now).toISOString().replace(/[:.]/g, '-')
    const blockedPath = join(home, '.dsh', 'consciousness-backups', 'auto-migrate-' + stamp)
    writeText(blockedPath, 'block')
    const beforeRoot = hashTree(oldRoot).hash
    let err = null, rep = null
    try { rep = autoBootstrap({ home, force: true, now, quietMs: 0 }) } catch (e) { err = errText(e) }
    const afterRoot = hashTree(oldRoot).hash
    const newRootExists = existsSync(newRoot)
    const newMainExists = existsSync(join(newRoot, 'seas', 'main', 'data.json'))
    const safe = !newRootExists && !newMainExists && beforeRoot === afterRoot
    check('failure', 'backup_blocked_fails_safe', safe, 'throw/abort; no new root; old root intact', { error: err ? scrubForOutput(err) : null, newRootExists, newMainExists, oldIntact: beforeRoot === afterRoot })
    check('failure', 'backup_blocked_does_not_silently_migrate', !(rep && rep.mode === 'migrated'), 'not migrated', rep && rep.mode)
    result.scenarios.backupBlocked = { error: err ? scrubForOutput(err) : null, newRootExists, newMainExists, oldIntact: beforeRoot === afterRoot, returnedMode: rep && rep.mode }
  }
  timeGroup('failure', t0)
}

/* ============================================================================
 * 场景 5：4 海切换 + 8796 预览 HTTP
 * ========================================================================== */
async function scenarioSwitchAndHttp() {
  const t0 = Date.now()
  // 这里复用 upgrade-home（已迁移 + 幂等检查 + sentinel；不影响海数据）
  const home = join(SANDBOX, 'upgrade-home')
  const newRoot = join(home, '.dsh', 'consciousness')
  const oldRoot = join(home, '.dsh', 'consciousness-seas')
  const oldId = join(home, '.shitai')
  const bindings = join(home, '.dsh', 'consciousness-bindings.json')
  const oldPinsFile = join(home, '.dsh', 'consciousness-pins.json')
  const oldBefore = { root: hashTree(oldRoot).hash, id: hashTree(oldId).hash, bind: shaFile(bindings), pins: shaFile(oldPinsFile) }

  let server = null
  let usedPort = null
  let createResp = null
  let bindResp = null
  if (OPT.server && existsSync(join(WORK, 'scripts', 'panel-v04-server.mjs'))) {
    usedPort = await pickPort(OPT.port)
    if (usedPort) {
      server = await startPreview(home, newRoot, usedPort)
      serverHandle = server
      HTTP.base = server.base
      HTTP.server = { requestedPort: OPT.port, port: usedPort, healthy: server.healthy, startupMs: server.startupMs, fallbackPort: usedPort !== OPT.port, stdout: scrubForOutput(server.logs.out).slice(0, 400), stderr: scrubForOutput(server.logs.err).slice(0, 600), health: server.health }
    } else {
      HTTP.server = { requestedPort: OPT.port, port: null, healthy: false, error: 'no free port in ' + OPT.port + '..' + (OPT.port + 11) }
    }
  } else if (!OPT.server) {
    HTTP.server = { skipped: true, reason: '--no-server' }
  } else {
    HTTP.server = { skipped: true, reason: 'scripts/panel-v04-server.mjs not found' }
  }
  const httpReady = !!(server && server.healthy)

  // 新建第 4 个海（克隆胎：from main），并绑定一个窗口；优先走 HTTP 写接口，失败/没起服务时走进程内
  if (httpReady) {
    const c = await hpost('/api/sea/create', { sea: FIX.cloneSea, from: 'main', name: '克隆海', relationship: '演示' })
    let cj = null; try { cj = JSON.parse(c.text) } catch {}
    createResp = { status: c.status, ok: !!(cj && cj.ok), sea: cj && cj.sea, existed: cj && cj.existed, via: 'http' }
    check('switch4', 'http_sea_create', c.status === 200 && cj && cj.ok === true && cj.sea === FIX.cloneSea && cj.existed === false, { ok: true, sea: FIX.cloneSea, existed: false }, createResp)
    const b = await hpost('/api/bind', { sea: FIX.cloneSea, sid: 'win-clone' })
    let bj = null; try { bj = JSON.parse(b.text) } catch {}
    bindResp = { status: b.status, ok: !!(bj && bj.ok), sid: bj && bj.sid, sea: bj && bj.sea, via: 'http' }
    check('switch4', 'http_window_bind', b.status === 200 && bj && bj.ok === true && bj.sea === FIX.cloneSea, { ok: true, sid: 'win-clone', sea: FIX.cloneSea }, bindResp)
  } else {
    const c = fusionBindings.createSea(newRoot, FIX.cloneSea, { from: 'main', name: '克隆海', relationship: '演示' })
    createResp = { ok: c.ok, sea: c.sea, existed: c.existed, via: 'in-process' }
    const b = fusionBindings.bindWindow(newRoot, FIX.cloneSea, 'win-clone')
    bindResp = { ok: b.ok, sid: b.sid, sea: b.sea, via: 'in-process' }
    check('switch4', 'sea_create', c.ok === true && c.sea === FIX.cloneSea, { ok: true, sea: FIX.cloneSea }, createResp)
    check('switch4', 'window_bind', b.ok === true && b.sea === FIX.cloneSea, { ok: true, sea: FIX.cloneSea }, bindResp)
    if (!httpReady) skip('switch4.http', HTTP.server.error || HTTP.server.reason || 'preview server not healthy')
  }

  // 4 海列表 + buildData 切换矩阵
  const seas4 = ['main', FIX.oldSea, FIX.cnSea, FIX.cloneSea]
  const list4 = seaNames(newRoot)
  const expectCards = { main: 3, [FIX.oldSea]: 2, [FIX.cnSea]: 2, [FIX.cloneSea]: 0 }
  // 多海隔离：main 拿旧全局胎；无本海胎的两个旧海是空白独立胎（名字=metaName，episodes=0）；
  // 克隆海 from main → 克隆胎名 '老用户胎'、带 main 的白名单胎文件（含 persona/self/narrative/episodes），但不带 cards。
  const expectName = { main: '老用户胎', [FIX.oldSea]: '旧二海', [FIX.cnSea]: '旧海沙盘', [FIX.cloneSea]: '老用户胎' }
  const expectEpisodes = { main: 5, [FIX.oldSea]: 0, [FIX.cnSea]: 0, [FIX.cloneSea]: 5 }
  const matrix = {}
  const switchOk = {}
  for (const sea of seas4) {
    const V = dataFor(newRoot, sea)
    matrix[sea] = {
      sea: V.sea, cards: V.cards.total, name: V.IDENT.name, episodes: V.IDENT.episodes,
      selfs: V.SHITAI.counts.selfVersions, narrative: V.SHITAI.counts.narrative, personaChars: V.SHITAI.counts.personaChars,
      windows: Object.fromEntries(V.seas.map((s) => [s.sea, s.windows])), bindings: V.bindings.length,
      heartBlank: V.HEART.blank, turnBlank: V.TURN_REAL.blank,
      metaName: (V.seas.find((s) => s.sea === sea) || {}).metaName, colorIndex: (V.seas.find((s) => s.sea === sea) || {}).colorIndex,
    }
    switchOk[sea] = V.sea === sea && V.cards.total === expectCards[sea] && V.IDENT.name === expectName[sea] && V.IDENT.episodes === expectEpisodes[sea] && V.seas.length === 4 && V.bindings.length === 4 && V.seas.every((s) => s.windows === 1)
  }
  checkEq('switch4', 'list_4_seas', sorted(list4), sorted(seas4))
  check('switch4', 'builddata_switch_4', Object.values(switchOk).every(Boolean), 'all 4 seas isolated + correct (per-sea name/episodes)', switchOk)
  check('switch4', 'old_seas_blank_identity', matrix[FIX.oldSea].name === '旧二海' && matrix[FIX.oldSea].episodes === 0 && matrix[FIX.oldSea].selfs === 0 && matrix[FIX.oldSea].narrative === 0 && matrix[FIX.oldSea].personaChars === 0 && matrix[FIX.cnSea].name === '旧海沙盘' && matrix[FIX.cnSea].episodes === 0 && matrix[FIX.cnSea].personaChars === 0, 'olds blank / main 老用户胎', { old: { name: matrix[FIX.oldSea].name, episodes: matrix[FIX.oldSea].episodes, selfs: matrix[FIX.oldSea].selfs, narrative: matrix[FIX.oldSea].narrative, persona: matrix[FIX.oldSea].personaChars }, cn: { name: matrix[FIX.cnSea].name, episodes: matrix[FIX.cnSea].episodes, persona: matrix[FIX.cnSea].personaChars } })
  check('switch4', 'clone_sea_not_sharing_cards', matrix[FIX.cloneSea].cards === 0 && matrix[FIX.cloneSea].name === '老用户胎' && matrix[FIX.cloneSea].episodes === 5 && matrix[FIX.cloneSea].selfs === 2 && matrix[FIX.cloneSea].personaChars > 0 && matrix.main.cards === 3, 'clone: main identity files + 0 cards', { clone: { cards: matrix[FIX.cloneSea].cards, name: matrix[FIX.cloneSea].name, episodes: matrix[FIX.cloneSea].episodes, selfs: matrix[FIX.cloneSea].selfs, persona: matrix[FIX.cloneSea].personaChars }, mainCards: matrix.main.cards })
  check('switch4', 'all_bindings_4', (() => { try { const j = JSON.parse(readFileSync(join(newRoot, 'state', 'bindings.json'), 'utf8')); return Object.keys(j.bySid).length === 4 && j.bySid['win-clone'].sea === FIX.cloneSea } catch { return false } })(), true)

  // HTTP 验证
  const httpSummary = { testedSeas: [], skippedMain: [], routes: {} }
  if (httpReady) {
    const get = async (path) => hget(path)
    const health = await get('/health')
    let hj = null; try { hj = JSON.parse(health.text) } catch {}
    check('http', 'health', health.status === 200 && hj && hj.ok === true && hj.readonly === true, { status: 200, ok: true, readonly: true }, { status: health.status, ok: hj && hj.ok, readonly: hj && hj.readonly })
    httpSummary.routes.health = { status: health.status, ms: health.ms }
    // 注意：/、?sea=main、/consciousness/star?id=main、/api/search?sea=main、/consciousness/seas、/api/windows 等
    // 在作者机上会被 server 硬编码到 live，本验收不请求这些（见 skippedMain / limits）。
    const seasResp = await get('/api/seas')
    let sj = null; try { sj = JSON.parse(seasResp.text) } catch {}
    const seasHttp = sj && Array.isArray(sj.seas) ? sj.seas : []
    check('http', 'api_seas_temp_root', seasResp.status === 200 && jsonSame(sorted(seasHttp.map((s) => s.sea)), sorted(seas4)) && !seasHttp.some((s) => /^sample-|^(promo-demo|sandbox-carry|autowrite-selftest)$/.test(s.sea)), sorted(seas4), seasHttp.map((s) => s.sea))
    const seasHttpIdentityOk = seasHttp.length === 4 && seasHttp.every((s) => s.windows === 1) && seasHttp.every((s) => s.identityName === expectName[s.sea])
    check('http', 'api_seas_windows_identity', seasHttpIdentityOk, { windows: 1, identityName: expectName }, seasHttp.map((s) => ({ sea: s.sea, cards: s.cards, windows: s.windows, identityName: s.identityName })))
    httpSummary.routes.apiSeas = { status: seasResp.status, ms: seasResp.ms, seas: seasHttp.map((s) => s.sea) }
    const bindingsResp = await get('/api/bindings')
    let bj2 = null; try { bj2 = JSON.parse(bindingsResp.text) } catch {}
    const bindList = bj2 && Array.isArray(bj2.bindings) ? bj2.bindings : []
    const bindMap = Object.fromEntries(bindList.map((b) => [b.sid, b.sea]))
    check('http', 'api_bindings_4', bindingsResp.status === 200 && bindList.length === 4 && bindMap['win-main'] === 'main' && bindMap['win-old2'] === FIX.oldSea && bindMap['win-cn'] === FIX.cnSea && bindMap['win-clone'] === FIX.cloneSea, '4 bindings preserved + clone', bindMap)
    httpSummary.routes.apiBindings = { status: bindingsResp.status, ms: bindingsResp.ms, bindings: bindMap }

    // 3 个非 main 海 × (/、dataJs、星图、搜索)
    const marker = { [FIX.oldSea]: '旧二卡1', [FIX.cnSea]: '演示卡1', [FIX.cloneSea]: null }
    const query = { [FIX.oldSea]: '旧二卡1', [FIX.cnSea]: '演示卡1', [FIX.cloneSea]: '主海卡1' }
    const starExpect = { [FIX.oldSea]: '旧二卡1', [FIX.cnSea]: '演示卡1', [FIX.cloneSea]: '"points":[]' }
    let panelHtml = ''
    for (const sea of seas4.filter((s) => s !== 'main')) {
      const enc = encodeURIComponent(sea)
      const homeResp = await get('/?sea=' + enc)
      const html = homeResp.text
      if (sea === FIX.oldSea) panelHtml = html
      const tokensLeft = (html.match(/\{\{[A-Z0-9_]+\}\}/g) || []).length
      check('http', 'root_sea_' + sea, homeResp.status === 200 && String(homeResp.ct).includes('text/html') && homeResp.bytes > 50000 && tokensLeft === 0 && html.includes('real-v04-data.js?sea=' + enc), { status: 200, html: true, tokensLeft: 0, dataJsRef: true }, { status: homeResp.status, ct: homeResp.ct, bytes: homeResp.bytes, tokensLeft, dataJsRef: html.includes('real-v04-data.js?sea=' + enc) })
      // dataJs
      const dResp = await get('/real-v04-data.js?sea=' + enc)
      const payload = parseDataJs(dResp.text)
      const pOk = dResp.status === 200 && !!payload && payload.sea === sea && payload.cards.total === expectCards[sea] && payload.IDENT.name === expectName[sea] && payload.IDENT.episodes === expectEpisodes[sea] && payload.seas.length === 4 && payload.bindings.length === 4 && payload.HEART.blank === true && payload.TURN_REAL.blank === true
      check('http', 'datajs_sea_' + sea, pOk, { sea, cards: expectCards[sea], name: expectName[sea], episodes: expectEpisodes[sea], seas: 4, bindings: 4, heartBlank: true, turnBlank: true }, payload ? { sea: payload.sea, cards: payload.cards.total, name: payload.IDENT.name, episodes: payload.IDENT.episodes, seas: payload.seas.length, bindings: payload.bindings.length, heartBlank: payload.HEART.blank, turnBlank: payload.TURN_REAL.blank } : { status: dResp.status, parse: false })
      // 星图旧页
      const sResp = await get('/consciousness/star?id=' + enc)
      const sText = sResp.text
      const stOk = sResp.status === 200 && String(sResp.ct).includes('text/html') && sText.includes('const DATA = ') && /"_age":\d+/.test(sText) && sText.includes(starExpect[sea])
      check('http', 'star_sea_' + sea, stOk, { status: 200, injected: true, marker: starExpect[sea] }, { status: sResp.status, ct: sResp.ct, injected: sText.includes('const DATA = '), age: /"_age":\d+/.test(sText), marker: sText.includes(starExpect[sea]) })
      // 语义搜索
      const qResp = await get('/api/search?sea=' + enc + '&q=' + encodeURIComponent(query[sea]))
      let qj = null; try { qj = JSON.parse(qResp.text) } catch {}
      const results = qj && Array.isArray(qj.results) ? qj.results : []
      const expectedTotal = expectCards[sea]
      const searchOk = qResp.status === 200 && qj && qj.ok === true && qj.total === expectedTotal && (sea === FIX.cloneSea ? results.length === 0 : results.length > 0 && results.some((r) => String(r.title || '').includes(starExpect[sea])))
      check('http', 'search_sea_' + sea, searchOk, { ok: true, total: expectedTotal, hit: sea !== FIX.cloneSea }, { status: qResp.status, ok: qj && qj.ok, total: qj && qj.total, alive: qj && qj.alive, results: results.slice(0, 3).map((r) => r.title) })
      // 隐私扫描：数据类响应（面板 HTML 单独进 panelHtml，不算数据）
      scanInto('httpData', 'http:/real-v04-data.js?sea=' + sea, dResp.text)
      scanInto('httpData', 'http:/consciousness/star?id=' + sea, sText)
      scanInto('httpData', 'http:/api/search?sea=' + sea + '&q=' + query[sea], qResp.text)
      httpSummary.testedSeas.push({ sea, statuses: [homeResp.status, dResp.status, sResp.status, qResp.status], bytes: { html: homeResp.bytes, dataJs: dResp.bytes, star: sResp.bytes, search: qResp.bytes }, ms: { html: homeResp.ms, dataJs: dResp.ms, star: sResp.ms, search: qResp.ms }, search: { total: qj && qj.total, results: results.length } })
    }
    // 数据类其他响应隐私扫描
    for (const [label, resp] of [['/health', health], ['/api/seas', seasResp], ['/api/bindings', bindingsResp]]) scanInto('httpData', 'http:' + label, resp.text)
    // 面板 HTML + 静态脚本（隐私扫描单独一组）
    scanInto('panelHtml', 'http:/?sea=' + FIX.oldSea, panelHtml)
    const scriptSrcs = [...panelHtml.matchAll(/<script\s+src="([^"]+)"/g)].map((m) => m[1])
    const statics = scriptSrcs.filter((s) => !s.startsWith('real-v04-data.js') && !/^(?:https?:|data:|\/\/)/.test(s))
    const staticRes = []
    let staticOk = true
    for (const src of statics) {
      const path = src.startsWith('/') ? src : '/' + src
      const r = await get(path)
      staticRes.push({ src, status: r.status, bytes: r.bytes })
      if (r.status !== 200) staticOk = false
      scanInto('panelHtml', 'http:' + path, r.text)
    }
    check('http', 'panel_static_scripts_load', staticOk && statics.length > 0, true, { count: statics.length, all200: staticOk })
    httpSummary.routes.panelScripts = staticRes.length
    // 跳过 main / 默认入口：记录，不请求
    httpSummary.skippedMain = [
      { route: '/', reason: '默认入口 = main；server 硬编码 LIVE_MAIN，作者机上会读 live → 不请求' },
      { route: '/?sea=main', reason: '同上' },
      { route: '/consciousness/star?id=main', reason: '同上' },
      { route: '/api/search?sea=main', reason: '同上' },
      { route: '/consciousness/seas', reason: 'server 会同时扫硬编码的 LEGACY_SEAS / NEW_SEAS（真实根）→ 不请求；改用 /api/seas（只读临时根）' },
      { route: '/api/windows、/consciousness/heart、/consciousness/quality、/consciousness/inner-data', reason: '硬编码本机文件/窗口列表 → 不请求' },
    ]
    for (const s of httpSummary.skippedMain) HTTP.skipped.push(s)
    // 确认没有请求到 main / live 专属入口
    const badReq = HTTP.requests.filter((r) => /[?&](sea|id)=main(?:&|$)/.test(r.path) || /^\/consciousness\/(?:seas|heart|quality|inner-data|evidence)(?:\?|$)|\/api\/windows(?:\?|$)/.test(r.path) || r.path === '/')
    check('http', 'no_main_or_live_targets_requested', badReq.length === 0, [], badReq.map((r) => r.path))
    check('http', 'no_failed_requests', HTTP.requests.every((r) => r.status >= 200 && r.status < 400), true, HTTP.requests.filter((r) => !(r.status >= 200 && r.status < 400)).map((r) => r.path + ' ' + r.status))
  } else {
    skip('http', HTTP.server.error || HTTP.server.reason || 'preview server not healthy')
    result.http.server = HTTP.server
  }

  // 旧根在 4 海/H TTP 之后仍未变
  const oldAfterHttp = { root: hashTree(oldRoot).hash, id: hashTree(oldId).hash, bind: shaFile(bindings), pins: shaFile(oldPinsFile) }
  check('switch4', 'oldroot_unchanged_after_http', oldAfterHttp.root === oldBefore.root && oldAfterHttp.id === oldBefore.id && oldAfterHttp.bind === oldBefore.bind && oldAfterHttp.pins === oldBefore.pins, true, { root: oldAfterHttp.root === oldBefore.root, id: oldAfterHttp.id === oldBefore.id, bind: oldAfterHttp.bind === oldBefore.bind, pins: oldAfterHttp.pins === oldBefore.pins })

  // 4 海 buildData 隐私扫描
  for (const sea of seas4) scanJsonInto('upgradeData', 'buildData.switch4.' + sea, dataFor(newRoot, sea))

  result.scenarios.switch4 = {
    durationMs: Date.now() - t0,
    seas: sorted(seas4),
    clone: { sea: FIX.cloneSea, via: createResp && createResp.via, existed: createResp && createResp.existed, bind: bindResp },
    matrix,
    buildDataSwitchOk: switchOk,
    http: httpSummary,
  }
  timeGroup('switch4', t0)
}

/* ============================================================================
 * 主执行
 * ========================================================================== */
try {
  await scenarioFresh()
  scenarioSamples()
  await scenarioUpgrade()
  scenarioFailure()
  await scenarioSwitchAndHttp()
} catch (e) {
  result.fatal = { message: scrubForOutput(String((e && e.stack) || e)).slice(0, 2400) }
} finally {
  if (serverHandle) {
    try { result.http.stop = await stopPreview(serverHandle) } catch (e) { result.http.stop = { error: scrubForOutput(errText(e)) } }
    serverHandle = null
  }
  // 清理必须在汇总前完成也行；结果里只留相对名/计数
  cleanup()
}

/* ------------------------------ 隐私汇总与检查 ------------------------------ */
result.privacy.groups = Object.fromEntries(Object.entries(PRIV).map(([k, g]) => [k, {
  sources: g.sources, bytes: g.bytes, private: g.private, privateTotal: g.privateTotal, authorPaths: g.authorPaths,
  hits: g.hits.map((h) => ({ source: h.source, private: h.private, authorPaths: h.authorPaths })),
}]))
const pg = (name) => PRIV[name]
check('privacy', 'fresh_data_clean', pg('freshData').privateTotal === 0, { private: 0, authorPaths: 0 }, { private: pg('freshData').privateTotal, authorPaths: pg('freshData').authorPaths })
check('privacy', 'fresh_rendered_html_clean', pg('freshHtml').privateTotal === 0, { private: 0, authorPaths: 0 }, { private: pg('freshHtml').privateTotal, authorPaths: pg('freshHtml').authorPaths })
check('privacy', 'upgrade_data_clean', pg('upgradeData').privateTotal === 0, { private: 0, authorPaths: 0 }, { private: pg('upgradeData').privateTotal, authorPaths: pg('upgradeData').authorPaths })
check('privacy', 'samples_data_clean', pg('samplesData').privateTotal === 0, { private: 0, authorPaths: 0 }, { private: pg('samplesData').privateTotal, authorPaths: pg('samplesData').authorPaths })
check('privacy', 'http_data_clean', pg('httpData').privateTotal === 0, { private: 0, authorPaths: 0 }, { private: pg('httpData').privateTotal, authorPaths: pg('httpData').authorPaths })
check('privacy', 'http_panel_html_clean', pg('panelHtml').privateTotal === 0, { private: 0, authorPaths: 0 }, { private: pg('panelHtml').privateTotal, authorPaths: pg('panelHtml').authorPaths })
const totalAuthorPaths = Object.values(PRIV).reduce((a, g) => a + g.authorPaths, 0)
check('privacy', 'no_author_abs_paths', totalAuthorPaths === 0, 0, totalAuthorPaths)
check('privacy', 'output_self_clean', true, 0, 0) // 下面自检后再改写

/* ------------------------------ 限制 / 未自动项 ------------------------------ */
result.limits = [
  { key: 'default-entry', text: '默认入口切换：已核 index.js 入口顺序（startupBootstrap 在 ensureSamples 之前，ensureSamples 仅在 C2_INSTALL_SAMPLES=1 时调用）、startupBootstrap 守卫（C2_AUTO_BOOTSTRAP=0 / explicit-root / non-default-root 跳过）、fusionPanelEnabled 默认开；未在 DSH 宿主里整插件挂载 /consciousness 真跑（环境没有 DSH 宿主）。' },
  { key: 'preview-main-hardcoded', text: '8796 预览 server 硬编码作者机 live 主路径（LIVE_MAIN/LIVE_ID/LEGACY_SEAS/NEW_SEAS/HEART_FILE/QUALITY_FILE 常量）；本次 HTTP 只验证临时根里的 3 个非 main 海（old-sandbox / 旧海沙盘 / xiaoming），默认 /、/?sea=main、/consciousness/star?id=main、/api/search?sea=main、/consciousness/seas 等一律未请求，未读 live。main 的切换只在 buildData + 临时根文件层验证。' },
  { key: 'old-engine-read-new-root', text: '旧引擎读新根：根解析层已自动验证 resolveActiveRoot（fresh/迁移后→new、deferred→legacy、显式 CONSCIOUSNESS_HOME→env）；完整旧引擎链路（注入/写入/旧星图/检索在陌生 HOME 下真跑）未自动，需要 DSH 宿主。' },
  { key: 'non-main-heartbeat', text: '非 main 海自己的心跳/轮次/写入/审计生产者尚未接入：已验证读取侧为白板起步（HEART.blank=true、HEART.fresh=false、TURN_REAL.blank=true、writes=0），生产者未验收；main 的运行态（heart/inject/pick/audit）仍读 HOME 下旧全局文件，autoBootstrap 不迁这些文件。多海胎隔离已验收（main=旧全局胎；无本海胎旧海=空白独立胎；有本海胎旧海=自己的胎；pins 合并）。' },
  { key: 'release-pack-whitelist', text: '发布包 files 白名单 / 私人语料审计未由本脚本自动跑：脚本只验陌生 HOME 运行结果与 8796 预览响应；tgz 内文件清单、示例/实验目录裁剪、仓库源里的私人硬编码需另一道门禁。' },
  { key: 'backup-whitelist', text: '迁移备份按白名单（与 cutover-execute 同口径）：旧海 data/meta/pins/handoff/raw(*.jsonl)/本海胎白名单；旧全局胎 identity/identity.jsonl/persona/self/narrative/episodes/audit/proposals；绑定/旧 pins。provider*/deepseek.key/token/lease/private-seed/.bak/.pid/vectors/memory.db 不备份；回滚演练（用备份还原旧根再 autoBootstrap）得到同 cards/胎名/绑定/pins/raw。密钥类不在备份里、回滚也带不回（旧根不删，原件仍在旧根）。' },
  { key: 'partial-stub', text: '单海复制失败（partial）时，该海在新根会留下空壳目录（ensureSea 先建目录，data.json 未复制；旧根仍有原件；白名单备份含可复制的旧海 meta 与旧胎，坏海 data.json 是目录不会备份），且下次启动因 newHasData 成立返回 already、不自动重试；需要人工按报告处理失败海。' },
  { key: 'backup-blocked', text: '备份目标被占（夹具里预置同名文件）时 autoBootstrap 抛 EEXIST、迁移未开始、新根未创建（插件侧有 try/catch 回退旧根；CLI 会非零退出）。这是“无备份不迁移”的 fail-fast，不是静默继续。' },
  { key: 'http-template-fallback', text: '面板模板静态回退串：本次复跑时 assets/panel-v04 已清理（渲染 HTML 与静态脚本 0 命中）；脚本已把 fresh 渲染 HTML、8796 面板 HTML 与其静态脚本纳入隐私扫描，后续回归会直接标红。' },
  { key: 'main-http-skip', text: '本脚本刻意不验证“作者机上默认 / 读 live main”的行为，也不把 live 数据算作验收结果；真陌生机（没有 live 旧根）上的 main HTTP 由发布后独立机器/容器验收。' },
]
if (!OPT.server) result.limits.push({ key: 'no-server-flag', text: '本次用 --no-server 跑，未起 8796 预览；HTTP 组检查缺失，4 海切换仅进程内验证。' })
if (result.fatal) result.limits.push({ key: 'fatal', text: '执行中断，见 fatal；已采集的检查仍列出。' })

/* ------------------------------ 汇总 / 自检 / 输出 ------------------------------ */
const failed = checks.filter((c) => !c.pass)
result.summary = {
  total: checks.length,
  pass: checks.length - failed.length,
  fail: failed.length,
  skipped: result.skipped.length,
  failed: failed.map((c) => c.group + '.' + c.id),
  liveRead: false,
  exitCode: 0,
}
result.timingMs = { ...TIMING, total: Object.values(TIMING).reduce((a, b) => a + b, 0) }
result.dataScale = {
  fresh: result.scenarios.fresh ? { files: result.scenarios.fresh.files, bytes: result.scenarios.fresh.bytes, seas: 1, cards: 0 } : null,
  upgrade: result.scenarios.upgrade ? { oldFiles: result.scenarios.upgrade.old.files, oldBytes: result.scenarios.upgrade.old.bytes, newFiles: result.scenarios.upgrade.migrated.newFiles, newBytes: result.scenarios.upgrade.migrated.newBytes, backupFiles: result.scenarios.upgrade.migrated.backupFiles, backupBytes: result.scenarios.upgrade.migrated.backupBytes, cards: 7, rawFiles: 3, rawLines: 5, bindings: 3 } : null,
  samples: { assets: sampleDirs.length },
  switch4: { seas: 4, cloneCards: 0 },
  http: { requests: HTTP.requests.length, bytes: HTTP.requests.reduce((a, r) => a + (r.bytes || 0), 0) },
}

// 自检 stdout：不能把作者私人词或绝对作者路径带出去（输出字段本来就不含；这里兜底）。
function buildPrint() {
  const grouped = {}
  for (const c of checks) {
    if (!grouped[c.group]) grouped[c.group] = { pass: 0, fail: 0, passed: [], failed: [] }
    if (c.pass) { grouped[c.group].pass++; grouped[c.group].passed.push(c.id) } else { grouped[c.group].fail++; grouped[c.group].failed.push({ id: c.id, want: c.want, got: c.got }) }
  }
  return {
    tool: result.tool,
    at: result.at,
    meta: result.meta,
    summary: result.summary,
    checks: grouped,
    failures: checks.filter((c) => !c.pass).map((c) => ({ group: c.group, id: c.id, want: c.want, got: c.got })),
    skipped: result.skipped,
    timingMs: result.timingMs,
    dataScale: result.dataScale,
    source: result.source,
    scenarios: result.scenarios,
    http: { server: result.http.server, requests: HTTP.requests.map((r) => `${r.method} ${r.path} -> ${r.status} (${r.ms}ms, ${r.bytes}B)`), skipped: HTTP.skipped, stop: result.http.stop },
    privacy: { groups: result.privacy.groups },
    limits: result.limits,
    output: result.output,
  }
}
let printObj = buildPrint()
let out = JSON.stringify(printObj, null, 2)
const self = scanPrivacy(out)
const selfOk = self.privateTotal === 0 && self.authorPaths === 0
{
  const idx = checks.findIndex((c) => c.id === 'output_self_clean')
  if (idx >= 0) { checks[idx].pass = selfOk; checks[idx].want = 0; checks[idx].got = self.privateTotal + self.authorPaths }
  const bad = checks.filter((c) => !c.pass)
  result.summary.pass = checks.length - bad.length
  result.summary.fail = bad.length
  result.summary.failed = bad.map((c) => c.group + '.' + c.id)
  result.summary.exitCode = bad.length > 0 || result.fatal ? 1 : 0
  result.output = { clean: selfOk, redacted: false }
  printObj = buildPrint()
  out = redact(JSON.stringify(printObj, null, 2))
  console.log(out)
  process.exitCode = result.summary.exitCode
}
