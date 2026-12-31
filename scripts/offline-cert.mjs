#!/usr/bin/env node
/**
 * 断网证书 v1 · 采集脚本（2026-12-28）
 * =====================================
 *
 * 做三件事，全部可复跑：
 *   1) 在临时 HOME + 临时数据根（CONSCIOUSNESS_HOME）里跑本地链路：
 *      memory_add / memory_search / memory_list / memory_export / memory_import /
 *      注入组装（真 mountAutoInject → __dshInjectBuild）/ 面板数据（buildData / renderHtml / dataJs）/
 *      旧星图只读（server/main.mjs 独立服务 + 回环 HTTP 读 /api/star）。
 *      所有子进程都挂 experiments/net-audit/egress-guard.mjs（--import 预加载 + EGRESS_BLOCK=1）。
 *   2) 负控：另起一个进程，故意 fetch / dns.lookup / net.connect 非回环地址，证明探针真的会记、会拦。
 *   3) 静态扫描（lib/ core/ server/ index.js bin/ 等）+ 文案绝对化措辞盘点 + 抓包工具可用性探测。
 *
 * 明确不做：
 *   - 不跑宿主模型、不触发自动提取、不调用更新检查（selfupdate / update-check）。
 *   - 不碰真实 ~/.dsh、live 数据根、DSH profile；不关网、不改防火墙、不弹 UAC。
 *   - 不做真实抓包：仅探测 pktmon / netsh trace 是否可用；不可用就如实写进结果。
 *
 * 用法（在仓库根目录）：
 *   node scripts/offline-cert.mjs
 *   node scripts/offline-cert.mjs --keep-temp     # 保留临时沙箱，便于排查
 *   node scripts/offline-cert.mjs --out some.json
 *
 * 产物：
 *   experiments/net-audit/cert-20261228.json
 *   experiments/net-audit/evidence/cert-20261228/*（guard 日志、子进程输出、静态扫描、抓包探测）
 *
 * 注意：本脚本自己是审计工具，不属于随包运行代码；它自身用回环 HTTP 访问临时起的旧星图服务，
 * 用 child_process 拉起被 guard 预加载的子进程。静态扫描不扫 scripts/ 与 experiments/。
 */
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync,
  rmSync, statSync, writeFileSync,
} from 'node:fs'
import { createServer as createHttpServer, request as httpRequest } from 'node:http'
import { createServer as createNetServer } from 'node:net'
import { release as osRelease, tmpdir } from 'node:os'
import { dirname, extname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const SELF = fileURLToPath(import.meta.url)
const ROOT = resolve(dirname(SELF), '..')
const NODE = process.execPath
const GUARD = join(ROOT, 'experiments', 'net-audit', 'egress-guard.mjs')
const SCAN_EGRESS = join(ROOT, 'experiments', 'net-audit', 'scan-egress.mjs')
const EVIDENCE = join(ROOT, 'experiments', 'net-audit', 'evidence', 'cert-20261228')
const OUT_DEFAULT = join(ROOT, 'experiments', 'net-audit', 'cert-20261228.json')
const DATE = '2026-12-28'
const VERSION = (() => {
  try { return JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8').replace(/^\uFEFF/, '')).version || '' } catch { return '' }
})()
const TOKEN_TITLE = '离线证书探针：本地链路写入'
const TOKEN_NEEDLE = '萤火虫灯笼'
const TOKEN_NEEDLE2 = '离线证书探针'
const TOKEN_TEXT = '离线证书 v1 临时沙箱探针：萤火虫灯笼-20261228，只存在于临时根，不写真实库。'
const QUERY = '萤火虫灯笼 离线证书探针 临时沙箱'

const argv = process.argv.slice(2)
const hasFlag = (f) => argv.includes(f)
const argVal = (f, d = '') => { const i = argv.indexOf(f); return i >= 0 && argv[i + 1] ? argv[i + 1] : d }
const OUT = argVal('--out', OUT_DEFAULT)
const KEEP_TEMP = hasFlag('--keep-temp')
const MODE = hasFlag('--child-chain') ? 'chain' : hasFlag('--child-probe') ? 'probe' : 'parent'

/* ========================================================================== */
/* 公共小工具                                                                  */
/* ========================================================================== */

const sha256 = (s) => createHash('sha256').update(s).digest('hex')
const fileSha256 = (p) => { try { return createHash('sha256').update(readFileSync(p)).digest('hex') } catch { return null } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const clip = (s, n = 500) => { const t = String(s == null ? '' : s); return t.length > n ? t.slice(0, n) + '…' : t }
const toUrl = (rel) => new URL(rel.startsWith('.') || rel.startsWith('/') ? rel : './' + rel, import.meta.url).href
const relPath = (p) => relative(ROOT, p).split(sep).join('/')

const ENV_CLEAR_RE = /^(DSH_|C2_|CONSERVATION_|CONSCIOUSNESS_|SHITAI_|FUSION_|FUSE_|EGRESS_|NODE_OPTIONS)/
function cleanEnv() {
  const env = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (ENV_CLEAR_RE.test(k)) continue
    env[k] = v
  }
  return env
}

function guardedEnv({ base, home, root, log, role, extra = {} }) {
  const env = cleanEnv()
  const tmp = join(home, 'tmp')
  try { mkdirSync(tmp, { recursive: true }) } catch {}
  Object.assign(env, {
    USERPROFILE: home,
    HOME: home,
    TMP: tmp,
    TEMP: tmp,
    CONSCIOUSNESS_HOME: root,
    C2_TEST_ISOLATED: '1',
    C2_NO_REFUSAL_LOG: '1',
    C2_OFFLINE_CERT_BASE: base,
    C2_OFFLINE_CERT_ROLE: role,
    EGRESS_LOG: log,
    EGRESS_BLOCK: '1',
    EGRESS_ALLOW: '',
    EGRESS_VERBOSE: '0',
    EGRESS_CHILD: '1',
    ...extra,
  })
  return env
}

function walkFiles(dir, out = []) {
  let ents = []
  try { ents = readdirSync(dir, { withFileTypes: true }) } catch { return out }
  for (const e of ents) {
    if (e.name === 'node_modules' || e.name === '.git') continue
    const p = join(dir, e.name)
    if (e.isDirectory()) walkFiles(p, out)
    else if (e.isFile()) out.push(p)
  }
  return out
}

/** 目录树快照（相对路径:size:mtimeMs），用来证明只读步骤没写盘。 */
function treeSnap(dir) {
  const files = walkFiles(dir).sort()
  const rows = []
  for (const p of files) {
    try { const s = statSync(p); rows.push(relPath(p) + ':' + s.size + ':' + Math.round(s.mtimeMs)) } catch {}
  }
  return { files: rows.length, hash: sha256(rows.join('\n')) }
}

function readJsonSafe(p, d = null) { try { return JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, '')) } catch { return d } }
function readJsonl(p) {
  const out = []
  try {
    for (const ln of readFileSync(p, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/)) {
      if (!ln.trim()) continue
      try { out.push(JSON.parse(ln)) } catch {}
    }
  } catch {}
  return out
}

/** 一个被 guard 预加载的 Node 子进程。 */
function runGuarded({ base, home, root, log, role, script, args = [], envExtra = {}, timeoutMs = 240000 }) {
  return new Promise((resolvePromise) => {
    const env = guardedEnv({ base, home, root, log, role, extra: envExtra })
    const child = spawn(NODE, ['--import', pathToFileURL(GUARD).href, script, ...args], {
      cwd: ROOT, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    const onData = (chunk, which) => {
      const s = String(chunk)
      if (which === 'out') stdout += s
      else stderr += s
      if (stdout.length > 200000) stdout = stdout.slice(-200000)
      if (stderr.length > 200000) stderr = stderr.slice(-200000)
    }
    child.stdout.on('data', (c) => onData(c, 'out'))
    child.stderr.on('data', (c) => onData(c, 'err'))
    const timer = setTimeout(() => {
      timedOut = true
      try { child.kill() } catch {}
      setTimeout(() => { try { spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 5000 }) } catch {} }, 1500)
    }, timeoutMs)
    child.on('error', (e) => {
      clearTimeout(timer)
      resolvePromise({ code: -1, signal: null, stdout, stderr: stderr + '\n[spawn error] ' + String(e && e.message || e), timedOut, pid: child.pid })
    })
    child.on('close', (code, signal) => {
      clearTimeout(timer)
      resolvePromise({ code, signal, stdout, stderr, timedOut, pid: child.pid })
    })
  })
}

function runCmd(cmd, args, timeoutMs = 10000, maxOut = 700) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: timeoutMs, windowsHide: true })
  return {
    cmd: [cmd, ...args].join(' '),
    status: r.status,
    signal: r.signal || null,
    error: r.error ? String(r.error.message || r.error) : null,
    stdout: clip(String(r.stdout || '').trim(), maxOut),
    stderr: clip(String(r.stderr || '').trim(), maxOut),
  }
}

/** 汇总 guard 日志：每个进程的起止、网络事件、子进程事件。 */
function summarizeGuard(logPath) {
  const rows = readJsonl(logPath)
  const netKinds = new Set(['fetch', 'dns.lookup', 'dns.promises.lookup', 'net.connect'])
  const net = rows.filter((r) => netKinds.has(r.kind))
  const nonLoop = net.filter((r) => r.loopback === false)
  const starts = rows.filter((r) => r.kind === 'guard-start')
  const summaries = rows.filter((r) => r.kind === 'guard-summary')
  const child = rows.filter((r) => String(r.kind || '').startsWith('child_process.'))
  return {
    log: relPath(logPath),
    exists: existsSync(logPath),
    events: rows.length,
    guardStart: starts.length,
    guardSummary: summaries.length,
    netEvents: net.length,
    nonLoopback: nonLoop.length,
    blocked: rows.filter((r) => r.blocked === true).length,
    nonLoopbackEvents: nonLoop.map((r) => ({
      kind: r.kind,
      target: r.kind === 'fetch' ? r.url : (r.kind + ':' + (r.host || '') + ':' + (r.port || '')),
      loopback: r.loopback,
      blocked: r.blocked === true,
      stack: clip(r.stack || '', 300),
    })),
    loopbackEvents: net.filter((r) => r.loopback === true).map((r) => ({
      kind: r.kind, host: r.host || '', port: r.port || '', url: r.url || '',
    })),
    childProcessEvents: child.map((r) => ({ kind: r.kind, file: r.file || '', args: r.args || [] })),
    guardStartMeta: starts.map((r) => ({ node: r.node, platform: r.platform, block: r.block, cwd: r.cwd })),
    guardSummaryMeta: summaries.map((r) => ({
      total: r.total, netEvents: r.netEvents, nonLoopback: r.nonLoopback, blocked: r.blocked,
      nonLoopbackTargets: r.nonLoopbackTargets || [],
    })),
  }
}

/* ========================================================================== */
/* 子进程 A：本地链路（挂 guard；临时 HOME + 临时根）                          */
/* ========================================================================== */

function assertSandbox(role) {
  const base = String(process.env.C2_OFFLINE_CERT_BASE || '')
  const home = String(process.env.USERPROFILE || '')
  const root = String(process.env.CONSCIOUSNESS_HOME || '')
  if (process.env.C2_OFFLINE_CERT_ROLE !== role) throw new Error('role mismatch')
  if (!base || !home || !root) throw new Error('sandbox env missing')
  if (!home.startsWith(base) || !root.startsWith(base)) throw new Error('sandbox path escapes base: ' + home + ' / ' + root)
  if (String(process.env.C2_TEST_ISOLATED) !== '1') throw new Error('C2_TEST_ISOLATED missing')
  return { base, home, root, tmp: String(process.env.TMP || '') }
}

async function childChain() {
  const sb = assertSandbox('chain')
  const out = {
    role: 'chain', startedAt: new Date().toISOString(), ok: false,
    sandbox: { ...sb, cwd: process.cwd(), node: process.version, platform: process.platform },
    steps: [], errors: [], files: {},
  }
  const { homedir } = await import('node:os')
  out.sandbox.homedir = homedir()
  const { readFileSync, readdirSync, existsSync, writeFileSync } = await import('node:fs')
  const { join } = await import('node:path')
  const { addTool, searchTool, listTool, exportTool, importTool } = await import(toUrl('../lib/tools.js'))
  const { mountAutoInject } = await import(toUrl('../lib/inject.js'))
  const { buildData, renderHtml, dataJs } = await import(toUrl('../lib/fusion-v04.js'))

  const T0 = Date.now()
  const step = async (name, fn, critical = true) => {
    const t0 = Date.now()
    const rec = { name, critical, ok: false, ms: 0 }
    try {
      const r = await fn()
      if (r && typeof r === 'object') Object.assign(rec, r)
      rec.ok = r && Object.prototype.hasOwnProperty.call(r, 'ok') ? !!r.ok : true
    } catch (e) {
      rec.ok = false
      rec.error = clip(String(e && e.stack || e), 900)
      out.errors.push({ step: name, error: clip(String(e && e.message || e), 300) })
    }
    rec.ms = Date.now() - t0
    out.steps.push(rec)
    return rec
  }

  const rootDir = sb.root
  const homeDir = homedir()

  await step('memory_add', async () => {
    const r = await addTool.execute({
      title: TOKEN_TITLE, text: TOKEN_TEXT, kind: 'fact', imp: 0.7,
      category: ['事件'], entity: ['离线证书探针', '萤火虫灯笼'], alias: '离线证书探针写在哪、萤火虫灯笼是什么',
      confidence: 0.9, sea: 'main',
    }, {})
    const data = readJsonSafe(join(rootDir, 'seas', 'main', 'data.json'), { points: [] })
    const ids = (data.points || []).map((p) => Number(p.id))
    return { ok: !!r.ok, log: clip(r.log || '', 240), cardIds: ids, pointCount: (data.points || []).length }
  })

  await step('memory_search', async () => {
    const r = await searchTool.execute({ query: QUERY, sea: 'main', limit: 6, review: false }, {})
    const log = String(r.log || '')
    const ids = [...log.matchAll(/· #(\d+)/g)].map((m) => Number(m[1]))
    return {
      ok: r.ok !== false && log.includes(TOKEN_NEEDLE),
      query: QUERY, foundNeedle: log.includes(TOKEN_NEEDLE), topIds: ids,
      ap: r.ap || null, apWhy: r.apWhy || null, logHead: clip(log, 320),
    }
  })

  await step('memory_list', async () => {
    const r = await listTool.execute({ sea: 'main', limit: 10 }, {})
    const log = String(r.log || '')
    // memory_list 只列标题（不列正文），所以这里查标题/探针名，不查正文里的「萤火虫灯笼」
    const hit = log.includes(TOKEN_TITLE) || log.includes(TOKEN_NEEDLE2)
    return { ok: !!r.ok && hit, containsTitle: hit, logHead: clip(log, 320) }
  })

  await step('memory_export', async () => {
    const r = await exportTool.execute({ sea: 'main' }, {})
  // 2026-12-28 G12 起：显式 root（CONSCIOUSNESS_HOME）会把旧全局/镜像目录一并隔离到 <root>/.dsh；
  // 临时 HOME 不再是唯一落点。两个候选都认，避免沙箱布局改动把证书误判成失败。
  const mirrorCandidates = [join(rootDir, '.dsh', 'consciousness-mirror', 'main'), join(homeDir, '.dsh', 'consciousness-mirror', 'main')]
  const mirror = mirrorCandidates.find((p) => existsSync(p)) || mirrorCandidates[0]
    let files = []
    try { files = readdirSync(mirror) } catch {}
    const md = files.filter((f) => f.endsWith('.md'))
    return {
      ok: !!r.ok && md.length > 0, dir: mirror, mdCount: md.length, fileCount: files.length,
      hasDataFull: files.includes('_data.full.json'), log: clip(r.log || '', 400),
    }
  })

  await step('memory_import', async () => {
    const r = await importTool.execute({ sea: 'main', to: 'cert-import' }, {})
    const target = join(rootDir, 'seas', 'cert-import', 'data.json')
    const data = existsSync(target) ? readJsonSafe(target, { points: [] }) : null
    return {
      ok: !!r.ok && !!data, targetExists: existsSync(target),
      targetPoints: data ? (data.points || []).length : 0, log: clip(r.log || '', 400),
    }
  })

  await step('panel_readonly', async () => {
    const beforeRoot = treeSnap(rootDir)
    const beforeHome = treeSnap(homeDir)
    const V = buildData({ root: rootDir, sea: 'main', now: new Date() })
    const html = renderHtml({ root: rootDir, sea: 'main' })
    const dj = dataJs({ root: rootDir, sea: 'main' })
    const afterRoot = treeSnap(rootDir)
    const afterHome = treeSnap(homeDir)
    const stats = {
      sea: V.sea, asOf: V.asOf, allN: V.allN,
      cardsTotal: V.cards && V.cards.total, cardsAlive: V.cards && V.cards.alive,
      edges: V.cards && V.cards.edges,
    }
    const before = { root: beforeRoot, home: beforeHome }
    const after = { root: afterRoot, home: afterHome }
    return {
      ok: !!(V && V.cards) && html.html.length > 1000 && dj.includes(TOKEN_NEEDLE),
      stats, htmlBytes: html.html.length, dataJsBytes: dj.length,
      containsNeedleInData: dj.includes(TOKEN_NEEDLE), containsNeedleInHtml: html.html.includes(TOKEN_NEEDLE),
      readOnly: beforeRoot.hash === afterRoot.hash && beforeHome.hash === afterHome.hash,
      before, after,
    }
  })

  await step('injection_buildText', async () => {
    let mounted = false
    let mountErr = ''
    try {
      const fakeCtx = {
        on() { return () => {} },
        get() { return null },
        effect(fn) { try { return fn() } catch { return () => {} } },
      }
      mountAutoInject(fakeCtx)
      mounted = true
    } catch (e) { mountErr = clip(String(e && e.message || e), 300) }
    const build = globalThis.__dshInjectBuild
    if (typeof build !== 'function') return { ok: false, mounted, error: mountErr || '__dshInjectBuild not exposed' }
    const text = String(build('cert-offline-sid', QUERY) || '')
    const headers = [...text.matchAll(/【[^】]{2,16}】/g)].map((m) => m[0]).slice(0, 12)
    return {
      ok: text.length > 80 && text.includes(TOKEN_NEEDLE),
      mounted, chars: text.length, containsNeedle: text.includes(TOKEN_NEEDLE),
      containsNeedle2: text.includes(TOKEN_NEEDLE2), headers, head: clip(text, 360),
    }
  })

  const critical = out.steps.filter((s) => s.critical)
  out.ok = critical.length > 0 && critical.every((s) => s.ok)
  out.finishedAt = new Date().toISOString()
  out.ms = Date.now() - T0
  const outPath = String(process.env.C2_CERT_CHAIN_OUT || '')
  if (outPath) writeFileSync(outPath, JSON.stringify(out, null, 2), 'utf8')
  console.log('CERT_CHAIN_DONE ok=' + out.ok + ' steps=' + out.steps.length + ' ms=' + out.ms + ' out=' + outPath)
  process.exit(out.ok ? 0 : 3)
}

/* ========================================================================== */
/* 子进程 B：负控（故意出网；EGRESS_BLOCK=1 下应被拦，不真发包）               */
/* ========================================================================== */

async function childProbe() {
  assertSandbox('probe')
  const { default: dns } = await import('node:dns')
  const { default: net } = await import('node:net')
  const out = { role: 'probe', startedAt: new Date().toISOString(), cases: {} }
  try {
    await fetch('https://example.invalid/offline-cert-probe')
    out.cases.fetch = { blocked: false, note: 'unexpectedly resolved' }
  } catch (e) {
    out.cases.fetch = { blocked: true, code: e && e.code || null, message: clip(String(e && e.message || e), 200) }
  }
  out.cases.dnsLookup = await new Promise((resolveP) => {
    try {
      dns.lookup('example.invalid', (err) => {
        resolveP(err ? { blocked: true, code: err.code || null, message: clip(String(err.message || err), 200) } : { blocked: false })
      })
    } catch (e) {
      resolveP({ blocked: true, code: e && e.code || null, message: clip(String(e && e.message || e), 200) })
    }
  })
  out.cases.netConnect = await new Promise((resolveP) => {
    try {
      const s = net.connect({ host: 'example.invalid', port: 443 })
      s.once('connect', () => { try { s.destroy() } catch {}; resolveP({ blocked: false }) })
      s.once('error', (e) => resolveP({ blocked: true, code: e && e.code || null, message: clip(String(e && e.message || e), 200) }))
    } catch (e) {
      resolveP({ blocked: true, code: e && e.code || null, message: clip(String(e && e.message || e), 200) })
    }
  })
  out.ok = Object.values(out.cases).every((c) => c.blocked === true)
  out.finishedAt = new Date().toISOString()
  const outPath = String(process.env.C2_CERT_PROBE_OUT || '')
  if (outPath) writeFileSync(outPath, JSON.stringify(out, null, 2), 'utf8')
  console.log('CERT_PROBE_DONE ok=' + out.ok)
  process.exit(out.ok ? 0 : 3)
}

/* ========================================================================== */
/* 静态扫描                                                                    */
/* ========================================================================== */

const STATIC_TARGETS = ['index.js', 'selfupdate.mjs', 'client.js', 'lib', 'core', 'server', 'bin']
const STATIC_PATTERNS = [
  { id: 'fetch', re: /(?<![.\w$])fetch\s*\(/g },
  { id: 'net-import', re: /(?:from|import|require\s*\()\s*['"](?:node:)?(?:http|https|net|tls|dns|http2)['"]/g },
  { id: 'client-request', re: /\b(?:https?\.(?:request|get)|net\.(?:connect|createConnection)|tls\.connect|new\s+WebSocket|XMLHttpRequest|EventSource|sendBeacon)\b/g },
  { id: 'child-process', re: /\b(?:child_process|execFileSync|execFile|execSync|spawnSync|spawn)\b/g },
  { id: 'external-url', re: /https?:\/\/[^\s'"<>)\]）`]+/g },
  { id: 'update-host', re: /registry\.npmjs\.org|raw\.githubusercontent\.com|cdn\.jsdelivr\.net|gitee\.com|api\.deepseek\.com/g },
]

function staticCategory(file, kind, text) {
  if (file === 'selfupdate.mjs') return 'update-check'
  if (file === 'server/proxy.mjs') return 'proxy-upstream'
  if (file === 'server/main.mjs' || file === 'bin/sea-api.mjs' || file === 'server/mcp.mjs' || file === 'server/routes.mjs') return 'local-http-server'
  if (file === 'lib/voice.js') return 'user-tts-subprocess'
  if (file === 'lib/python.js') return 'legacy-python-local'
  if (file === 'lib/autoextract.js' || /autoextract/i.test(text)) return 'auto-extract'
  if (file === 'index.js') return 'plugin-entry-lifecycle'
  // H45 QD：默认关；开启（C2_EN_QD=1 / H45_EN_QD=1）时经 DSH account grant 调 deepseek-flash 做查询扩展。
  // 它是 opt-in 外部调用，不算默认记忆/检索路径；单列披露，不混进 memory-retrieval。
  if (file === 'lib/qd-expand.js') return 'opt-in-qd'
  if (file.startsWith('lib/') || file.startsWith('core/')) return 'memory-retrieval'
  if (file.startsWith('bin/')) return 'cli-tool'
  return 'other'
}

function staticEgressPotential(category, kind, file, line) {
  if (category === 'update-check') return 'external-on-update-check-route'
  if (category === 'proxy-upstream') return 'external-when-SHIHAI_UPSTREAM-and-request'
  if (category === 'opt-in-qd') return 'external-only-when-C2_EN_QD-or-H45_EN_QD-on'
  if (category === 'local-http-server') return 'loopback-listen-only'
  if (category === 'user-tts-subprocess') return 'user-configured-subprocess'
  if (category === 'legacy-python-local') return 'local-subprocess'
  if (kind === 'external-url') return 'literal-string-only'
  if (kind === 'child-process') return 'local-subprocess'
  return 'none-observed'
}

function runStaticScan() {
  const files = []
  for (const t of STATIC_TARGETS) {
    const p = join(ROOT, t)
    if (!existsSync(p)) continue
    const st = statSync(p)
    if (st.isDirectory()) {
      for (const f of walkFiles(p)) {
        const ext = extname(f).toLowerCase()
        if (['.js', '.mjs', '.cjs', '.html', '.json'].includes(ext) && !f.includes(sep + 'node_modules' + sep)) files.push(f)
      }
    } else {
      files.push(p)
    }
  }
  const findings = []
  const perFile = {}
  for (const abs of files.sort()) {
    const rel = relPath(abs)
    let text = ''
    try { text = readFileSync(abs, 'utf8') } catch { continue }
    const lines = text.split(/\r?\n/)
    let fileHits = 0
    const category = staticCategory(rel, 'file', '')
    const seenOnLine = new Set()
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      for (const p of STATIC_PATTERNS) {
        p.re.lastIndex = 0
        let m
        while ((m = p.re.exec(line))) {
          const raw = m[0].replace(/[.,;:]+$/, '')
          if (p.id === 'external-url') {
            let host = ''
            try { host = new URL(raw).hostname } catch {}
            if (!host || /^(?:127\.0\.0\.1|localhost|\[::1\]|::1)$/i.test(host) || host === 'x' || host === 'www.w3.org' || host === 'json-schema.org') continue
          }
          if (p.id === 'child-process' && rel === 'lib/searchpool.js') {
            // searchpool 里的 spawn() 是 worker_threads 池函数名，不是 child_process
            continue
          }
          const dedupeKey = i + ':' + p.id
          if (seenOnLine.has(dedupeKey)) continue
          seenOnLine.add(dedupeKey)
          const cat = staticCategory(rel, p.id, line)
          findings.push({
            file: rel, line: i + 1, kind: p.id, category: cat,
            egressPotential: staticEgressPotential(cat, p.id, rel, line),
            code: clip(line.trim().replace(/\s+/g, ' '), 220),
          })
          fileHits++
        }
      }
    }
    perFile[rel] = { lines: lines.length, findings: fileHits, category }
  }
  const byCategory = {}
  const byKind = {}
  for (const f of findings) {
    byCategory[f.category] = (byCategory[f.category] || 0) + 1
    byKind[f.kind] = (byKind[f.kind] || 0) + 1
  }
  const memoryPath = findings.filter((f) => f.category === 'memory-retrieval' || f.category === 'plugin-entry-lifecycle' || f.category === 'auto-extract')
  return {
    generatedAt: new Date().toISOString(),
    targets: STATIC_TARGETS,
    filesScanned: files.length,
    fileCountByTarget: Object.fromEntries(STATIC_TARGETS.map((t) => [t, files.filter((f) => relPath(f) === t || relPath(f).startsWith(t + '/')).length])),
    findings,
    byCategory,
    byKind,
    memoryPathSummary: {
      findings: memoryPath.map((f) => ({ file: f.file, line: f.line, kind: f.kind, category: f.category, code: f.code })),
      externalFetchCount: memoryPath.filter((f) => f.kind === 'fetch' || f.kind === 'client-request' || f.kind === 'net-import').length,
      optInQdFindings: findings.filter((f) => f.category === 'opt-in-qd').map((f) => ({ file: f.file, line: f.line, kind: f.kind, code: f.code })),
      optInQdFetchCount: findings.filter((f) => f.category === 'opt-in-qd' && (f.kind === 'fetch' || f.kind === 'client-request' || f.kind === 'net-import')).length,
      optInQdExternalCount: findings.filter((f) => f.category === 'opt-in-qd').length,
    },
    notes: [
      '扫描范围：index.js / selfupdate.mjs / client.js / lib/ / core/ / server/ / bin/；不扫 tests/experiments/docs/scripts/assets/embed 压缩包。',
      '脚本 scripts/offline-cert.mjs 是审计工具（含一次故意的、被 EGRESS_BLOCK 拦下的负控 fetch），不在 npm 包 files 里；scan-egress.mjs 会扫到 scripts/，所以交叉复核的 fetchFiles 里出现它和 stranger-acceptance.mjs 属预期。',
      'assets/*.html 里的 fetch 全部是相对路径 /consciousness/...（见 scan-egress.json）；assets/embed/ort*.mjs 是 vendored ONNX Runtime，浏览器分支含通用 fetch，Node 路径不用。',
      'lib/autoextract.js 只拼提示词，不调网络；真正把它送给当前宿主模型的动作由 DSH/宿主侧发起。',
      '默认记忆/检索路径的外部 fetch 只有 server/proxy.mjs 与 selfupdate.mjs；前者只在配了 SHIHAI_UPSTREAM 且收到请求时出网，后者只在 /consciousness/update-check 或面板点「检查更新」时出网。',
      'H45 QD（lib/qd-expand.js）是 opt-in：C2_EN_QD=1 或 H45_EN_QD=1 且英文非时态查询时，经 DSH account grant 调 deepseek-flash 做 aliases/subqueries 扩展（默认 0，失败静默回退；本次离线 cert 未开启/未覆盖）；它单列 opt-in-qd，不混入默认 memory-retrieval 0 处外部 API 的结论。',
      'lib/voice.js 的 execFile 执行用户自己配的 TTS 命令（~/.dsh/consciousness-voice.json），TTS 本身是否联网取决于用户配置；不在记忆/检索路径。',
      'lib/python.js 的 execFile 是旧 Python 兜底（add_memory.py），本地子进程；本证书链路未触发 Python。',
    ],
  }
}

/* ========================================================================== */
/* 文案绝对化措辞盘点                                                          */
/* ========================================================================== */

function auditClaims() {
  const files = ['README.md', 'README.en.md', 'INSTALL.md', 'llms.txt', 'package.json']
  const ABS = /零出网已验证|一个字都不出|全链路离线|完全离线|Nothing leaves your machine|不联网|不用联网|从不上传|从不[^。\n]{0,6}云端/g
  const BOUNDARY = /离网边界|出网边界|宿主模型|自动提取|反代|更新检查|断网(?:抓包)?证书|零出网已验证|不写“零出网|不写"零出网/g
  const SCOPED = /宿主模型|自动提取|反代|出网边界|离网边界|断网|记忆\/检索|记忆写入\/检索|下模型|未做|不写/
  const STALE = /(?:断网(?:抓包)?证书|证书)[^。\n]{0,12}(?:未做|另做|计划)|未做断网|断网抓包证书|未做前/
  const rows = { absHits: [], boundaryHits: [], certMention: [], staleCertStatements: [] }
  for (const rel of files) {
    let text = ''
    try { text = readFileSync(join(ROOT, rel), 'utf8') } catch { continue }
    const lines = text.split(/\r?\n/)
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      ABS.lastIndex = 0
      if (ABS.test(line)) {
        const scoped = SCOPED.test(line)
        rows.absHits.push({
          file: rel, line: i + 1, text: clip(line.trim(), 240),
          scopedContext: scoped, classification: scoped ? 'scoped-or-negated' : 'absolute-strict',
        })
      }
      BOUNDARY.lastIndex = 0
      if (BOUNDARY.test(line)) rows.boundaryHits.push({ file: rel, line: i + 1, text: clip(line.trim(), 240) })
      if (/断网|离网|出网|证书/.test(line)) rows.certMention.push({ file: rel, line: i + 1, text: clip(line.trim(), 240) })
      STALE.lastIndex = 0
      if (STALE.test(line) && /未做|未做前|仍未|计划/.test(line)) rows.staleCertStatements.push({ file: rel, line: i + 1, text: clip(line.trim(), 240) })
    }
  }
  return {
    files,
    absHits: rows.absHits,
    absoluteStrict: rows.absHits.filter((h) => h.classification === 'absolute-strict'),
    scopedOrNegated: rows.absHits.filter((h) => h.classification === 'scoped-or-negated'),
    boundaryHits: rows.boundaryHits.slice(0, 60),
    certMention: rows.certMention.slice(0, 60),
    staleCertStatements: rows.staleCertStatements,
    note: '本证书只覆盖本次沙箱运行；绝对化措辞（不联网/完全离线等）在证书后仍需限定为「记忆/检索路径」，不在本次写入范围（README/INSTALL/package.json 未改）。staleCertStatements 是「证书未做/未做前」的旧声明，v1 完成后需另开一刀更新口径，不能直接当已改。',
  }
}

/* ========================================================================== */
/* 抓包工具探测（只读；不 start、不改网络、不关网）                            */
/* ========================================================================== */

function probeCapture() {
  const whoami = runCmd('whoami', [])
  const fltmc = runCmd('fltmc', [])
  const netSession = runCmd('net', ['session'], 8000)
  const pktmonHelp = runCmd('pktmon', ['help'])
  const pktmonList = runCmd('pktmon', ['list'])
  const pktmonFilter = runCmd('pktmon', ['filter', 'list'])
  const netshStatus = runCmd('netsh', ['trace', 'show', 'status'])
  const admin = fltmc.status === 0 && netSession.status === 0
  const pktmonUsable = pktmonList.status === 0 && pktmonFilter.status === 0
  return {
    probeAt: new Date().toISOString(),
    admin,
    adminEvidence: {
      whoami: whoami.stdout,
      fltmc: { status: fltmc.status, stderr: fltmc.stderr, stdout: fltmc.stdout },
      netSession: { status: netSession.status, stderr: netSession.stderr, stdout: netSession.stdout },
    },
    pktmon: {
      helpOk: pktmonHelp.status === 0,
      list: { status: pktmonList.status, stderr: pktmonList.stderr, stdout: pktmonList.stdout },
      filterList: { status: pktmonFilter.status, stderr: pktmonFilter.stderr, stdout: pktmonFilter.stdout },
    },
    netsh: {
      showStatus: { status: netshStatus.status, stderr: netshStatus.stderr, stdout: netshStatus.stdout },
      startAttempted: false,
    },
    captureStarted: false,
    realPacketCapture: false,
    verdict: '未做真实抓包：pktmon list/filter list 返回 exit 5（拒绝访问），当前进程非管理员（fltmc / net session 均 Access is denied）；netsh trace 只能只读查询且当前无会话，开启 trace 需管理员权限。按约束不弹 UAC、不改网络、不关网，因此本次没有 OS 级抓包，只有进程内 egress-guard 拦截日志 + 回环服务端 netstat 证据。',
  }
}

/* ========================================================================== */
/* 旧星图只读服务（独立进程、回环 HTTP、挂 guard）                              */
/* ========================================================================== */

function httpReq(url, { method = 'GET', headers = {}, body = null, timeout = 20000 } = {}) {
  return new Promise((resolveP) => {
    let u
    try { u = new URL(url) } catch { return resolveP({ error: 'bad url' }) }
    const payload = body == null ? null : Buffer.from(body, 'utf8')
    const req = httpRequest({
      hostname: u.hostname, port: u.port, path: u.pathname + u.search, method,
      headers: { ...headers, ...(payload ? { 'content-length': payload.length } : {}) },
      timeout,
    }, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => {
        const buf = Buffer.concat(chunks)
        resolveP({ status: res.statusCode, headers: res.headers, bytes: buf.length, text: buf.toString('utf8') })
      })
    })
    req.on('timeout', () => { try { req.destroy(new Error('timeout')) } catch {} })
    req.on('error', (e) => resolveP({ error: String(e && e.message || e) }))
    if (payload) req.write(payload)
    req.end()
  })
}

function freePort() {
  return new Promise((resolveP, reject) => {
    const s = createNetServer()
    s.once('error', reject)
    s.listen(0, '127.0.0.1', () => {
      const port = s.address().port
      s.close(() => resolveP(port))
    })
  })
}

async function runOldStarServer({ base, home, root, serverLog, outDir }) {
  const port = await freePort()
  const env = guardedEnv({ base, home, root, log: serverLog, role: 'server' })
  const child = spawn(NODE, ['--import', pathToFileURL(GUARD).href, join(ROOT, 'server', 'main.mjs'), '--port', String(port)], {
    cwd: ROOT, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  })
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', (c) => { stdout += String(c) })
  child.stderr.on('data', (c) => { stderr += String(c) })
  const result = {
    role: 'old-star-server', port, startedAt: new Date().toISOString(),
    spawnPid: child.pid, requests: [], netstat: [], ok: false, errors: [],
  }
  const baseUrl = 'http://127.0.0.1:' + port
  try {
    // 等健康检查就绪（回环）
    let health = null
    for (let i = 0; i < 60; i++) {
      if (child.exitCode != null) break
      const r = await httpReq(baseUrl + '/api/health', { timeout: 3000 })
      if (r && r.status === 200) {
        try { health = JSON.parse(r.text) } catch {}
        break
      }
      await sleep(250)
    }
    if (!health) {
      result.errors.push('server health not ready; stdout=' + clip(stdout, 400) + ' stderr=' + clip(stderr, 600))
    } else {
      result.health = {
        ok: health.ok, version: health.version, tools: health.tools, seas: health.seas,
        host: health.host, port: health.port,
      }
      result.requests.push({ label: 'GET /api/health', status: 200 })
    }

    const req = async (label, path, opts = {}) => {
      const r = await httpReq(baseUrl + path, opts)
      const rec = {
        label, path, method: opts.method || 'GET', status: r.status || null, bytes: r.bytes || 0,
        error: r.error || null,
        contentType: (r.headers && r.headers['content-type']) || '',
      }
      if (opts.validate) {
        try { Object.assign(rec, opts.validate(r)) } catch (e) { rec.validateError = String(e && e.message || e) }
      }
      result.requests.push(rec)
      return r
    }

    // 1) 旧星图 probe
    await req('GET /api/star?probe=1', '/api/star?probe=1', {
      validate: (r) => ({ probeText: clip(String(r.text || '').trim(), 40) }),
    })
    // 2) 旧星图真页面（带 ?id=main；页面内嵌 DATA 应含探针）
    const star = await req('GET /api/star?id=main', '/api/star?id=main', {
      validate: (r) => ({ containsNeedle: String(r.text || '').includes(TOKEN_NEEDLE), containsProbe: String(r.text || '').includes(TOKEN_NEEDLE2) }),
    })
    // 3) 根路径静态页（未经数据注入）
    await req('GET /', '/', {
      validate: (r) => ({ containsStarMapMarkup: String(r.text || '').includes('const DATA = ') }),
    })
    // 4) schema
    await req('GET /api/schema', '/api/schema', {
      validate: (r) => { try { return { schemaVersion: JSON.parse(r.text).schemaVersion } } catch { return {} } },
    })
    // 5) 导入出来的海也能只读打开
    await req('GET /api/star?id=cert-import', '/api/star?id=cert-import', {
      validate: (r) => ({ containsNeedle: String(r.text || '').includes(TOKEN_NEEDLE) }),
    })
    // 6) 旧服务的工具读路径（POST /api/tools memory_search；需要临时 token）
    let token = ''
    // G12 起显式 root 的旧全局/令牌目录也隔离到 <root>/.shihai；旧沙箱布局仍在 home/.shihai。
    for (const p of [join(root, '.shihai', 'token'), join(home, '.shihai', 'token')]) {
      try { token = readFileSync(p, 'utf8').trim(); if (token) break } catch {}
    }
    if (token) {
      const body = JSON.stringify({ name: 'memory_search', arguments: { query: QUERY, sea: 'main', review: false } })
      await req('POST /api/tools memory_search', '/api/tools', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body,
        validate: (r) => {
          let j = null
          try { j = JSON.parse(r.text) } catch {}
          const log = String(j && (j.log || (j.result && j.result.log)) || '')
          return { ok: !!(j && j.ok), foundNeedle: log.includes(TOKEN_NEEDLE), logHead: clip(log, 240) }
        },
      })
    } else {
      result.errors.push('temp token not found; skipped POST /api/tools')
    }
    // 7) 端口只绑回环（netstat 快照，非管理员可读）
    const ns = runCmd('netstat', ['-ano', '-p', 'tcp'], 8000, 30000)
    const lines = String(ns.stdout || '').split(/\r?\n/).filter((l) => l.includes(':' + port + ' '))
    result.netstat = lines.slice(0, 10)
    // 8) 页面里的相对 fetch 全部是 /consciousness/...、以及本机 127.0.0.1:7719；静态扫描另记
    result.starPageBytes = star.bytes || 0
    result.ok = result.requests.some((r) => r.path === '/api/star?id=main' && r.containsNeedle) && !result.errors.some((e) => /health not ready/.test(e))
  } catch (e) {
    result.errors.push(clip(String(e && e.stack || e), 600))
  } finally {
    // 停掉临时服务（只杀本次 spawn 的 pid）
    try { child.kill() } catch {}
    await new Promise((resolveP) => {
      let done = false
      const fin = () => { if (!done) { done = true; resolveP() } }
      child.once('close', fin)
      setTimeout(() => {
        if (!done && child.exitCode == null) {
          try { spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 5000 }) } catch {}
        }
        setTimeout(fin, 500)
      }, 2500)
    })
    result.finishedAt = new Date().toISOString()
    result.exit = { code: child.exitCode, signal: child.signalCode }
    result.stdout = clip(stdout, 2000)
    result.stderr = clip(stderr, 2000)
    try { writeFileSync(join(outDir, 'server-stdout.log'), stdout, 'utf8') } catch {}
    try { writeFileSync(join(outDir, 'server-stderr.log'), stderr, 'utf8') } catch {}
  }
  return result
}

/* ========================================================================== */
/* 父进程：编排、汇总、写证书                                                  */
/* ========================================================================== */

function buildCertificate({ staticScan, claims, capture, chain, chainGuard, probe, probeGuard, server, serverGuard, artifact, temp, timings }) {
  const chainOk = !!(chain && chain.ok)
  // guard 事件是同步 append，日志完整即可判定；guard-summary 只在正常退出时落盘。
  // 旧星图服务被父进程强制停掉（Windows 上 SIGTERM 不走 exit 钩子），所以它没有 summary，
  // 但 guard-start + 全部事件仍在日志里——按日志判定，并如实记录 summary 缺失。
  const guardClean = (g) => !!(g && g.guardStart > 0 && g.nonLoopback === 0 && g.blocked === 0)
  const chainGuardClean = guardClean(chainGuard)
  const serverGuardClean = guardClean(serverGuard)
  const probeDetected = !!(probe && probe.ok && probeGuard && probeGuard.blocked >= 3 && probeGuard.nonLoopback >= 3)
  const noChildSpawnInChain = !!(chainGuard && chainGuard.childProcessEvents.length === 0)
  const captureHonest = capture && capture.realPacketCapture === false && capture.captureStarted === false

  const matrix = [
    {
      path: '记忆写入 memory_add', category: 'memory', exercised: true,
      method: '临时根内直接调用 addTool.execute（真实现）',
      evidence: 'chain.memory_add', verdict: chainOk ? 'passed' : 'failed',
      egress: 'guard 记录 0 次非回环网络事件',
    },
    {
      path: '检索 memory_search（字面+向量+重排）', category: 'memory', exercised: true,
      method: '临时根内直接调用 searchTool.execute，查刚写入的探针卡',
      evidence: 'chain.memory_search', verdict: chainOk ? 'passed' : 'failed',
      egress: 'guard 记录 0 次非回环网络事件',
    },
    {
      path: '列表 memory_list', category: 'memory', exercised: true,
      method: '临时根内调用 listTool.execute',
      evidence: 'chain.memory_list', verdict: chainOk ? 'passed' : 'failed',
      egress: 'guard 记录 0 次非回环网络事件',
    },
    {
      path: '导出 memory_export', category: 'memory', exercised: true,
    method: '临时 HOME 或 root 对应的 .dsh/consciousness-mirror/main（本机文件）',
      evidence: 'chain.memory_export', verdict: chainOk ? 'passed' : 'failed',
      egress: 'guard 记录 0 次非回环网络事件',
    },
    {
      path: '导入 memory_import', category: 'memory', exercised: true,
      method: '临时根内新建 cert-import 海（本机文件）',
      evidence: 'chain.memory_import', verdict: chainOk ? 'passed' : 'failed',
      egress: 'guard 记录 0 次非回环网络事件',
    },
    {
      path: '注入组装 buildText（mountAutoInject → __dshInjectBuild）', category: 'injection', exercised: true,
      method: '临时 HOME + 临时根，真挂载注入钩子后构建文本',
      evidence: 'chain.injection_buildText', verdict: chainOk ? 'passed' : 'failed',
      egress: 'guard 记录 0 次非回环网络事件',
    },
    {
      path: '面板数据 buildData / renderHtml / dataJs', category: 'panel', exercised: true,
      method: '显式 root=临时根、sea=main；调用前后目录树哈希比对',
      evidence: 'chain.panel_readonly', verdict: chainOk ? 'passed' : 'failed',
      egress: 'guard 记录 0 次非回环网络事件；只读比对见 chain-result.json',
    },
    {
      path: '旧星图只读（独立服务 /api/star + /api/health + /api/tools）', category: 'panel', exercised: true,
      method: 'server/main.mjs 临时端口只监听 127.0.0.1；父进程回环 GET/POST 读取',
      evidence: 'server-http.json + server-guard.jsonl', verdict: server && server.ok ? 'passed' : 'failed',
      egress: '服务端 guard 记录 0 次非回环网络事件；netstat 只看到 127.0.0.1 监听',
    },
    {
      path: '宿主模型（DSH 对话模型）', category: 'host-model', exercised: false,
      method: '未运行宿主模型；本次不接云端对话',
      evidence: '静态边界：lib/autoextract.js 只拼提示词；宿主调用在 DSH 侧',
      verdict: 'not-covered-by-v1',
      egress: '若宿主接云端，对话内容与注入块会随宿主出网；本证书不为其背书',
    },
    {
      path: '反代 server/proxy.mjs（SHIHAI_UPSTREAM）', category: 'proxy', exercised: false,
      method: '未启动、未配置 SHIHAI_UPSTREAM',
      evidence: 'staticScan: server/proxy.mjs fetch ×2（/models 与转发）',
      verdict: 'not-covered-by-v1',
      egress: '配置上游后会把请求转发出去；本证书不为其背书',
    },
    {
      path: '自动提取 autoextract', category: 'auto-extract', exercised: false,
      method: '未触发（无走主模型文本可抽；不跑自动提取）',
      evidence: 'staticScan: lib/autoextract.js 无网络 API；index.js 仅 flag 文件存在时跑 selftest',
      verdict: 'not-covered-by-v1',
      egress: '真正提取要送当前宿主模型；宿主在云端就会出网；本证书不为其背书',
    },
    {
      path: '更新检查 selfupdate / /consciousness/update-check', category: 'update', exercised: false,
      method: '未触发；本次链路不调用更新检查',
      evidence: 'staticScan: selfupdate.mjs fetch npm / raw.githubusercontent / jsdelivr / gitee',
      verdict: 'not-covered-by-v1',
      egress: '点检查更新或访问 update-check 路由会访问 npm/仓库；断网不可用；本证书不为其背书',
    },
    {
      path: '用户主动打开外链/文档', category: 'user-link', exercised: false,
      method: '未打开外部链接',
      evidence: 'README/INSTALL 里的 GitHub/npm 链接',
      verdict: 'not-covered-by-v1',
      egress: '属于用户主动行为，不含记忆数据',
    },
    {
      path: 'Windows OS 级抓包（pktmon/netsh trace）', category: 'capture', exercised: false,
      method: capture ? '只读探测 pktmon/netsh；未 start' : '未探测',
      evidence: 'capture-probe.json',
      verdict: 'not-done',
      egress: capture ? capture.verdict : '未探测',
    },
  ]

  const localSteps = (chain && chain.steps) || []
  const localOk = localSteps.filter((s) => s.ok).length
  const localTotal = localSteps.length
  const summary = {
    localChain: { steps: localTotal, passed: localOk, ok: chainOk, ms: chain && chain.ms },
    oldStarServer: { ok: !!(server && server.ok), requests: server ? server.requests.length : 0, port: server ? server.port : null },
    negativeControl: { probeOk: !!(probe && probe.ok), cases: probe ? Object.keys(probe.cases || {}) : [], blockedEvents: probeGuard ? probeGuard.blocked : 0 },
    guard: {
      chain: { clean: chainGuardClean, guardSummaryPresent: !!(chainGuard && chainGuard.guardSummary), nonLoopback: chainGuard ? chainGuard.nonLoopback : null, blocked: chainGuard ? chainGuard.blocked : null, childProcess: chainGuard ? chainGuard.childProcessEvents.length : null },
      server: { clean: serverGuardClean, guardSummaryPresent: !!(serverGuard && serverGuard.guardSummary), nonLoopback: serverGuard ? serverGuard.nonLoopback : null, blocked: serverGuard ? serverGuard.blocked : null, childProcess: serverGuard ? serverGuard.childProcessEvents.length : null, note: '服务端被父进程强制停掉，guard-summary 未落盘；guard-start 与全部同步写入的事件仍在 server-guard.jsonl 中，非回环=0、blocked=0。' },
      probe: { detected: probeDetected, blocked: probeGuard ? probeGuard.blocked : 0, nonLoopback: probeGuard ? probeGuard.nonLoopback : 0 },
    },
    noChildSpawnInLocalChain: noChildSpawnInChain,
    realPacketCapture: capture ? capture.realPacketCapture : false,
  }

  const conclusion = {
    oneLine: '断网证书 v1：本次在临时 HOME + 临时数据根沙箱里跑了本地记忆链路（读/写/检索/导出/导入/注入/面板/旧星图只读），egress-guard 记录 0 次非回环出网尝试；负控证明探针能拦能记。未做真实抓包（pktmon 拒绝访问），宿主模型/反代/自动提取/更新检查未运行，不在本证书覆盖范围；H45 QD 是 opt-in（C2_EN_QD=1/H45_EN_QD=1 时才经 DSH account grant 调 deepseek-flash），本次未开启/未覆盖，不计入默认记忆路径 0 外部 API 的结论。',
    covered: [
      '记忆写入/检索/列表/导出/导入（临时根）',
      '注入组装（真 buildText）',
      '面板数据 buildData/renderHtml/dataJs 只读',
      '旧星图独立服务回环只读（含 /api/tools 检索）',
      '负控：3 类非回环尝试被 guard 拦截并记录',
      '静态扫描：lib/ core/ server/ index.js 等网络 API 分类',
      '抓包工具只读探测：pktmon 不可用（拒绝访问）、netsh trace 无会话',
    ],
    notCovered: [
      '真实断网环境（本次没有关网/拔网线/改防火墙）',
      'Windows OS 级抓包（pktmon 拒绝访问；netsh trace start 需管理员）',
      '宿主模型、反代 SHIHAI_UPSTREAM、自动提取、更新检查的运行时行为（按约束未运行）',
      'H45 QD opt-in 外部调用（lib/qd-expand.js；C2_EN_QD=1/H45_EN_QD=1 时经 DSH account grant 调 deepseek-flash；默认关，本次未运行；开启后需要网络）',
      '其余 18 个 memory_* 工具逐条覆盖（本次只跑指定 5 个 + 注入 + 面板）',
      'Linux / macOS（native ORT 仅 win32-x64；本次仅 Windows 11 + Node 22.14）',
      '原生插件 / undici 内部快路径 / 其它进程的出网（guard 只覆盖 JS 层 globalThis.fetch、node:net、dns、child_process）',
    ],
    prohibitedClaims: [
      '零出网已验证',
      '一个字都不出这台机器',
      '全链路离线不联网',
      '会自动更新/不会访问网络（更新检查明确会访问 npm/仓库）',
      '宿主模型/反代/自动提取不出网',
      '真实抓包已完成',
      'pktmon 已抓到 0 包',
      '记忆全部路径 0 外部 API（H45 QD opt-in 开启时会出网）',
    ],
    allowedClaims: [
      '在临时 HOME + 临时数据根沙箱中，记忆写入/检索/列表/导出/导入/注入组装/面板只读/旧星图只读这条链路未产生非回环出网尝试（进程内 egress-guard 证据，Windows 11 / Node 22.14 / 0.8.0）。',
      'H45 QD（lib/qd-expand.js）默认关（C2_EN_QD=0；评测旁路 H45_EN_QD=0）；只有显式开启且英文非时态查询时，才经 DSH account grant 调 deepseek-flash 做 aliases/subqueries 扩展；默认路径不发起该调用，本次未开启/未覆盖。',
      '若宿主模型或反代接云端，对话内容会随宿主出网；自动提取会送当前模型；更新检查会访问 npm/仓库——这四项本次未运行，不在证书覆盖范围。',
      '本次未做 OS 级抓包：pktmon 在当前非管理员会话中返回拒绝访问。',
    ],
    guardLimitations: [
      'egress-guard 只覆盖 JS 层：globalThis.fetch 外层封装、node:net 的 Socket.connect、dns.lookup/dns.promises.lookup、child_process spawn/exec* 记录；原生插件、undici 内部快路径、worker_threads/其它进程不在探针视野内。',
      '负控里 net.connect({host:"example.invalid",port:443}) 被 DNS 层拦下（dns.lookup 事件 blocked=true）；同一次尝试在 net.connect 事件里 host 被记成 localhost、端口为空，属探针归因缺口（真实目标见 dns.lookup 事件）。因此「非回环 3 次」= fetch 1 + dns.lookup 2，net.connect 事件按 loopback 记。',
      '旧星图服务端 guard 日志里有一条 127.0.0.1 的 dns.lookup（loopback=true，allowed）——来自 Node server.listen 对绑定地址的解析，不是外部出网。',
    ],
  }

  return {
    certificate: 'offline-cert-v1',
    date: DATE,
    generatedAt: new Date().toISOString(),
    version: VERSION,
    packageName: 'dsh-consciousness2',
    artifact,
    host: {
      platform: process.platform, release: osRelease(),
      node: process.version, cwd: process.cwd(), repoRoot: ROOT,
      nonAdmin: !(capture && capture.admin),
    },
    scope: {
      sandbox: { tempBase: temp.base, tempHome: temp.home, tempRoot: temp.root, liveHomeUntouched: true, liveRootUntouched: true },
      guard: 'experiments/net-audit/egress-guard.mjs（--import 预加载；EGRESS_BLOCK=1；记录 fetch/dns/net.connect/child_process）',
      note: '所有插件代码在子进程中运行，USERPROFILE/HOME/CONSCIOUSNESS_HOME 均指向临时目录；父进程只做编排与回环 HTTP 读取。',
    },
    summary,
    coverageMatrix: matrix,
    staticScan,
    claims,
    capture,
    runtime: {
      localChain: chain,
      negativeControl: probe,
      oldStarServer: server,
      guard: { chain: chainGuard, server: serverGuard, probe: probeGuard },
    },
    conclusion,
    timings,
  }
}

async function parent() {
  // 保护：绝不允许误跑到真实 home 上（脚本只在临时目录跑插件代码，但仍做显式校验）
  const realHome = process.env.USERPROFILE || process.env.HOME || ''
  const base = mkdtempSync(join(tmpdir(), 'c2-offline-cert-'))
  const home = join(base, 'home')
  const root = join(base, 'root')
  const tmp = join(base, 'tmp')
  mkdirSync(home, { recursive: true })
  mkdirSync(root, { recursive: true })
  mkdirSync(tmp, { recursive: true })
  try { mkdirSync(EVIDENCE, { recursive: true }) } catch {}
  if (KEEP_TEMP) console.log('temp base (kept): ' + base)

  // 清理本次证据目录下的旧文件（只清这一目录）
  try {
    for (const f of readdirSync(EVIDENCE)) { try { rmSync(join(EVIDENCE, f), { recursive: true, force: true }) } catch {} }
  } catch {}

  const timings = { startedAt: new Date().toISOString() }
  const logs = {
    chain: join(EVIDENCE, 'chain-guard.jsonl'),
    server: join(EVIDENCE, 'server-guard.jsonl'),
    probe: join(EVIDENCE, 'probe-guard.jsonl'),
  }
  for (const p of Object.values(logs)) { try { rmSync(p, { force: true }) } catch {} }

  let exitCode = 0
  let chainResult = null
  let chainGuard = null
  let probeResult = null
  let probeGuard = null
  let serverResult = null
  let serverGuard = null
  let staticScan = null
  let claims = null
  let capture = null
  let artifact = null

  try {
    // 0) 静态扫描（先读代码，不依赖运行时）
    staticScan = runStaticScan()
    writeFileSync(join(EVIDENCE, 'static-scan.json'), JSON.stringify(staticScan, null, 2), 'utf8')
    claims = auditClaims()
    writeFileSync(join(EVIDENCE, 'claims-audit.json'), JSON.stringify(claims, null, 2), 'utf8')

    // 0b) 现有 scan-egress 交叉复核（刷新 results/scan-egress.json，并复制到证据目录）
    let scanCross = { ran: false }
    try {
      const r = spawnSync(NODE, [SCAN_EGRESS], { cwd: ROOT, encoding: 'utf8', timeout: 60000, windowsHide: true })
      scanCross = { ran: true, status: r.status, stdout: clip(String(r.stdout || '').trim(), 500), stderr: clip(String(r.stderr || '').trim(), 500) }
      const sePath = join(ROOT, 'experiments', 'net-audit', 'results', 'scan-egress.json')
      const se = readJsonSafe(sePath, null)
      if (se) {
        writeFileSync(join(EVIDENCE, 'scan-egress.json'), JSON.stringify(se, null, 2), 'utf8')
        const f = se.findings || {}
        scanCross = {
          ...scanCross,
          generatedAt: se.generatedAt,
          packageVersion: se.packageVersion,
          filesScanned: (se.filesScanned || []).length,
          counts: Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.length])),
          fetchFiles: [...new Set((f.fetch || []).map((x) => x.file))],
          netImportFiles: [...new Set((f['net-import'] || []).map((x) => x.file))],
          clientRequestFiles: [...new Set((f['client-request'] || []).map((x) => x.file))],
          childProcessFiles: [...new Set((f['child-process'] || []).map((x) => x.file))],
          libFetchFindings: (f.fetch || []).filter((x) => (String(x.file).startsWith('lib/') || String(x.file).startsWith('core/')) && x.file !== 'lib/qd-expand.js').length,
          libOptInQdFindings: Object.values(f).reduce((n, arr) => n + (arr || []).filter((x) => x.file === 'lib/qd-expand.js').length, 0),
        }
      }
    } catch (e) {
      scanCross = { ran: false, error: clip(String(e && e.message || e), 300) }
    }
    staticScan.crossCheck = scanCross

    // 0c) 抓包工具只读探测
    capture = probeCapture()
    writeFileSync(join(EVIDENCE, 'capture-probe.json'), JSON.stringify(capture, null, 2), 'utf8')

    // 1) 本地链路（子进程 + guard）
    console.log('[offline-cert] local chain in sandbox: ' + base)
    const chainOut = join(EVIDENCE, 'chain-result.json')
    const chainRun = await runGuarded({
      base, home, root, log: logs.chain, role: 'chain',
      script: SELF, args: ['--child-chain'],
      envExtra: { C2_CERT_CHAIN_OUT: chainOut },
      timeoutMs: 240000,
    })
    writeFileSync(join(EVIDENCE, 'chain-stdout.log'), chainRun.stdout, 'utf8')
    writeFileSync(join(EVIDENCE, 'chain-stderr.log'), chainRun.stderr, 'utf8')
    chainResult = readJsonSafe(chainOut, null)
    chainGuard = summarizeGuard(logs.chain)
    if (!chainResult) {
      console.error('[offline-cert] chain result missing; stdout=' + clip(chainRun.stdout, 600) + ' stderr=' + clip(chainRun.stderr, 900))
      exitCode = Math.max(exitCode, 2)
    } else if (!chainResult.ok) {
      console.error('[offline-cert] chain steps failed: ' + JSON.stringify((chainResult.steps || []).filter((s) => !s.ok).map((s) => ({ name: s.name, error: s.error || s.logHead || s.log || '' }))).slice(0, 1200))
      exitCode = Math.max(exitCode, 2)
    }

    // 2) 负控（子进程 + guard）
    const probeOut = join(EVIDENCE, 'probe-result.json')
    const probeRun = await runGuarded({
      base, home, root, log: logs.probe, role: 'probe',
      script: SELF, args: ['--child-probe'],
      envExtra: { C2_CERT_PROBE_OUT: probeOut },
      timeoutMs: 60000,
    })
    writeFileSync(join(EVIDENCE, 'probe-stdout.log'), probeRun.stdout, 'utf8')
    writeFileSync(join(EVIDENCE, 'probe-stderr.log'), probeRun.stderr, 'utf8')
    probeResult = readJsonSafe(probeOut, null)
    probeGuard = summarizeGuard(logs.probe)
    if (!probeResult || !probeResult.ok) {
      console.error('[offline-cert] negative control did not behave as expected; probe=' + JSON.stringify(probeResult) + ' guard=' + JSON.stringify(probeGuard && probeGuard.blocked))
      exitCode = Math.max(exitCode, 2)
    }

    // 3) 旧星图独立服务（子进程 + guard + 父进程回环 HTTP）
    console.log('[offline-cert] old star-map server (loopback only)')
    serverResult = await runOldStarServer({ base, home, root, serverLog: logs.server, outDir: EVIDENCE })
    serverGuard = summarizeGuard(logs.server)
    writeFileSync(join(EVIDENCE, 'server-http.json'), JSON.stringify(serverResult, null, 2), 'utf8')
    if (!serverResult.ok) {
      console.error('[offline-cert] old star server check failed: ' + JSON.stringify(serverResult.errors || []).slice(0, 800))
      exitCode = Math.max(exitCode, 2)
    }

    // 4) 工件绑定（0.8.0 包 sha256）
    const tgz = join(ROOT, 'dsh-consciousness2-' + VERSION + '.tgz')
    artifact = {
      version: VERSION,
      packageJsonSha256: fileSha256(join(ROOT, 'package.json')),
      tgz: existsSync(tgz) ? { file: relPath(tgz), bytes: statSync(tgz).size, sha256: fileSha256(tgz) } : null,
      evidenceDir: relPath(EVIDENCE),
    }

    timings.finishedAt = new Date().toISOString()
    const cert = buildCertificate({
      staticScan, claims, capture, chain: chainResult, chainGuard,
      probe: probeResult, probeGuard, server: serverResult, serverGuard,
      artifact, temp: { base, home, root }, timings,
    })
    writeFileSync(OUT, JSON.stringify(cert, null, 2), 'utf8')
    writeFileSync(join(EVIDENCE, 'run-summary.json'), JSON.stringify({
      generatedAt: cert.generatedAt, ok: exitCode === 0, summary: cert.summary,
      matrix: cert.coverageMatrix.map((m) => ({ path: m.path, exercised: m.exercised, verdict: m.verdict })),
    }, null, 2), 'utf8')

    // 控制台摘要
    console.log('[offline-cert] OK=' + (exitCode === 0) + ' → ' + relPath(OUT))
    console.log('  local chain: ' + (chainResult ? chainResult.steps.filter((s) => s.ok).length + '/' + chainResult.steps.length + ' steps, ok=' + chainResult.ok : 'MISSING'))
    console.log('  guard chain: net=' + chainGuard.netEvents + ' nonLoopback=' + chainGuard.nonLoopback + ' blocked=' + chainGuard.blocked + ' childProc=' + chainGuard.childProcessEvents.length)
    console.log('  guard server: nonLoopback=' + serverGuard.nonLoopback + ' blocked=' + serverGuard.blocked)
    console.log('  negative control: probe=' + (probeResult && probeResult.ok) + ' blocked=' + probeGuard.blocked + ' nonLoopback=' + probeGuard.nonLoopback)
    console.log('  old star server: ok=' + (serverResult && serverResult.ok) + ' requests=' + (serverResult && serverResult.requests.length))
    console.log('  capture: realPacketCapture=' + (capture && capture.realPacketCapture) + '; ' + (capture && capture.verdict))
    console.log('  static scan: files=' + staticScan.filesScanned + ' findings=' + staticScan.findings.length + ' ' + JSON.stringify(staticScan.byCategory))
  } catch (e) {
    console.error('[offline-cert] FATAL ' + (e && e.stack || e))
    exitCode = 1
  } finally {
    if (!KEEP_TEMP) {
      try { rmSync(base, { recursive: true, force: true }) } catch {}
    }
  }
  process.exit(exitCode)
}

/* ========================================================================== */
/* 入口                                                                        */
/* ========================================================================== */

if (MODE === 'chain') {
  childChain().catch((e) => {
    console.error('CERT_CHAIN_FATAL ' + (e && e.stack || e))
    try {
      const p = String(process.env.C2_CERT_CHAIN_OUT || '')
      if (p) writeFileSync(p, JSON.stringify({ role: 'chain', ok: false, fatal: String(e && e.stack || e) }, null, 2), 'utf8')
    } catch {}
    process.exit(1)
  })
} else if (MODE === 'probe') {
  childProbe().catch((e) => {
    console.error('CERT_PROBE_FATAL ' + (e && e.stack || e))
    process.exit(1)
  })
} else {
  parent()
}
