#!/usr/bin/env node
/**
 * 识海 · L1 回归护栏（每次改动 / 每夜 / 发版前的门卫）
 * ==================================================
 * 顺序跑并汇总：
 *   1. preflight（42 项）
 *   2. P0/QA 专项回归（p0-qa-fixes、old-state、ask-policy、answer-policy-*、
 *      review-propagation、auto-extract、auto-write、injection-hygiene）
 *   3. 默认注入烟测（临时 HOME；voiceOn=0 无情绪/风格/自心/旧接续情绪、规矩 1 份、
 *      footer 在、≤2200；voiceOn=1 恢复）
 *   4. real100 稳定性回归（复用 search-worker.mjs + hard32-current 沙箱副本；
 *      与冻结基线 real-out-p0.jsonl 逐条比 displayIds）
 *   5. 可选：hard32 快照（32 题，--with-hard32 或 --full）
 *   6. 可选：T2 3371/200 快照（--full 才跑）
 *
 * 安全边界（硬）：
 *   - 每次运行建 UUID 临时 HOME；运行前断言 homedir/USERPROFILE/HOME/TMP/TEMP 全在临时目录；
 *     断言临时 .dsh ≠ live .dsh、live 主库不在临时 HOME 里。
 *   - 所有子进程只拿临时 HOME/临时沙箱副本；不写 live、不写 main、不写产品代码。
 *   - live 主库 data.json 只读快照 sha256（前后比对，只记指纹不输出内容）；源沙箱 data.json 同理。
 *   - 不建新题、不跑新盲评、不新增 hard32/real100 题面；只复用冻结数据。
 *
 * 用法：
 *   node scripts/l1-guard.mjs --fast          核心护栏（preflight + QA + 注入 + real100）
 *   node scripts/l1-guard.mjs --with-hard32   核心 + hard32 32 题快照
 *   node scripts/l1-guard.mjs --full          核心 + hard32 + T2 3371/200 快照（重）
 *   node scripts/l1-guard.mjs --release       发版门禁（2026-12-31 新增）：
 *                                             = 全量 L1（preflight+QA+注入+real100+hard32+T2）
 *                                             + release-check（打包清单/隐私硬门）
 *                                             + 写/锁/审计链/raw 恢复/fastpath/缓存/备份/回滚单元
 *                                             + 插件包回滚端到端沙箱演练；
 *                                             **不含 50k 规模 SLO**（50k 默认/注入/写/并发/kill/尾行/备份由
 *                                             experiments/scale-gate-20261231 单独量，另出报告）。
 *   未知参数一律报错退出 2（不再静默忽略——--release 曾被忽略实际跑 fast）。
 *   可选：--keep-temp（失败调试用，保留临时 HOME）
 *
 * 产物：
 *   experiments/l1-guard/last.json                 本次 JSON 摘要
 *   experiments/l1-guard/snapshots/*.json          快照（displayIds / 指标，不含原始问句与日志）
 *   experiments/l1-guard/logs/*.log                子步骤完整输出（仅本机，不进包）
 *   experiments/l1-guard/baselines.json            冻结基线（sha256 校验）
 *
 * 退出码：0 = 全过；1 = 有失败；2 = 隔离/基线校验失败（未跑）。
 */
import { spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import {
  cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const GUARD_DIR = join(ROOT, 'experiments', 'l1-guard')
const LOG_DIR = join(GUARD_DIR, 'logs')
const SNAP_DIR = join(GUARD_DIR, 'snapshots')
const LAST_FILE = join(GUARD_DIR, 'last.json')
const BASELINES_FILE = join(GUARD_DIR, 'baselines.json')
const SANDBOX = join(ROOT, 'experiments', 'graph-retrieval-eval', 'sandbox', 'hard32-current')
const WORKER = join(ROOT, 'experiments', 'graph-retrieval-eval', 'search-worker.mjs')
const INJECT_SMOKE = join(GUARD_DIR, 'inject-smoke.mjs')
const T2_SNAPSHOT = join(GUARD_DIR, 't2-snapshot.mjs')
const HARD32_JSON = join(ROOT, 'experiments', 'memory-bench', 'hard', 'hard32.json')
const PREFLIGHT = join(ROOT, 'scripts', 'preflight.mjs')

const QA_TESTS = [
  ['p0-qa-fixes', 'tests/p0-qa-fixes.mjs'],
  ['old-state', 'tests/old-state.mjs'],
  ['ask-policy', 'tests/ask-policy.mjs'],
  ['answer-policy-search', 'tests/answer-policy-search.mjs'],
  ['answer-policy-inject', 'tests/answer-policy-inject.mjs'],
  ['answer-evidence-policy', 'tests/answer-evidence-policy.mjs'],
  ['review-propagation', 'tests/review-propagation.mjs'],
  ['auto-extract', 'tests/auto-extract.mjs'],
  ['auto-write', 'tests/auto-write.mjs'],
  ['injection-hygiene', 'tests/injection-hygiene.mjs'],
]

const argv = process.argv.slice(2)
const KNOWN_FLAGS = ['--fast', '--full', '--with-hard32', '--release', '--keep-temp']
const unknownFlags = argv.filter((a) => !KNOWN_FLAGS.includes(a))
if (unknownFlags.length) {
  console.error('未知参数：' + unknownFlags.join(' ') + '\n可用：' + KNOWN_FLAGS.join(' '))
  process.exit(2)
}
const FLAGS = {
  fast: argv.includes('--fast'),
  full: argv.includes('--full'),
  withHard32: argv.includes('--with-hard32'),
  release: argv.includes('--release'),
  keepTemp: argv.includes('--keep-temp'),
}
if (FLAGS.fast && (FLAGS.full || FLAGS.withHard32 || FLAGS.release)) {
  console.error('--fast 不能和 --full / --with-hard32 / --release 同用')
  process.exit(2)
}
if (FLAGS.release && (FLAGS.full || FLAGS.withHard32)) {
  console.error('--release 已包含 --full/--with-hard32，不要同用')
  process.exit(2)
}
const RUN_HARD32 = FLAGS.full || FLAGS.withHard32 || FLAGS.release
const RUN_T2 = FLAGS.full || FLAGS.release
const MODE = FLAGS.release ? 'release' : FLAGS.full ? 'full' : FLAGS.withHard32 ? 'with-hard32' : 'fast'

const runId = randomUUID()
const startedAt = new Date()
const t0 = Date.now()
const failures = []
const warnings = []
const steps = {}
const snapshots = {}

function fail(step, message) { failures.push({ step, message: String(message) }) }
function warn(step, message) { warnings.push({ step, message: String(message) }) }
function sha256File(p) {
  return createHash('sha256').update(readFileSync(p)).digest('hex')
}
function fileSnapshot(p) {
  try {
    const st = statSync(p)
    return { exists: true, path: p, sha256: sha256File(p), size: st.size, mtimeMs: st.mtimeMs }
  } catch {
    return { exists: false, path: p }
  }
}
function readJsonl(p) {
  return readFileSync(p, 'utf8').trim().split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l))
}
function writeLog(name, text) {
  try {
    mkdirSync(LOG_DIR, { recursive: true })
    const p = join(LOG_DIR, name + '.log')
    writeFileSync(p, String(text || ''), 'utf8')
    return relative(ROOT, p).replace(/\\/g, '/')
  } catch { return '' }
}
function writeSnapshot(name, obj) {
  try {
    mkdirSync(SNAP_DIR, { recursive: true })
    const p = join(SNAP_DIR, name + '.json')
    writeFileSync(p, JSON.stringify(obj, null, 2), 'utf8')
    snapshots[name] = relative(ROOT, p).replace(/\\/g, '/')
    return snapshots[name]
  } catch { return '' }
}
function isInside(parent, child) {
  const rel = relative(resolve(parent), resolve(child))
  return !!rel && !rel.startsWith('..') && !isAbsolute(rel)
}
function rootPath(p) {
  return /^[A-Za-z]:[\\/]/.test(String(p)) || isAbsolute(String(p)) ? resolve(String(p)) : join(ROOT, String(p))
}
function pct(a, n) { return n ? Number((a / n * 100).toFixed(1)) : 0 }
function msLine(ms) { return (ms / 1000).toFixed(1) + 's' }

/* ------------------------------------------------------------------ *
 * 0. 隔离环境：UUID 临时 HOME（先断言，再跑任何东西）
 * ------------------------------------------------------------------ */
const REAL_HOME = resolve(homedir())
const TMP_BASE = resolve(tmpdir())
const tempRoot = resolve(mkdtempSync(join(TMP_BASE, 'shihai-l1-guard-' + runId + '-')))
const tempTmp = join(tempRoot, 'tmp')
mkdirSync(tempTmp, { recursive: true })
// 2026-12-31：live 只读校验改指「活动根」——新根存在就查新根；否则退回旧根。
// 原来只看旧根 ~/.dsh/consciousness-seas/main/data.json（现是 129B 占位），等于没查 live。
const liveNewRootData = join(REAL_HOME, '.dsh', 'consciousness', 'seas', 'main', 'data.json')
const liveOldRootData = join(REAL_HOME, '.dsh', 'consciousness-seas', 'main', 'data.json')
const LIVE_ACTIVE_ROOT = existsSync(liveNewRootData) ? 'new' : (existsSync(liveOldRootData) ? 'legacy' : 'none')
const liveMainData = LIVE_ACTIVE_ROOT === 'legacy' ? liveOldRootData : liveNewRootData
const sandboxDataPath = join(SANDBOX, '.dsh', 'consciousness-seas', 'main', 'data.json')
const sandboxVectorsJsonPath = join(SANDBOX, '.dsh', 'consciousness-seas', 'main', 'vectors.json')
const liveBefore = fileSnapshot(liveMainData)

process.env.USERPROFILE = tempRoot
process.env.HOME = tempRoot
process.env.TMP = tempTmp
process.env.TEMP = tempTmp
process.env.L1_GUARD_RUN = runId

const uuidRe = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i
const isolationChecks = []
const iso = (name, ok, detail = '') => { isolationChecks.push({ name, ok: !!ok, detail: String(detail || '') }); return !!ok }
iso('临时 HOME 名含 UUID', uuidRe.test(tempRoot), tempRoot)
iso('临时 HOME 在系统临时目录下', isInside(TMP_BASE, tempRoot), relative(TMP_BASE, tempRoot))
iso('homedir() 已指向临时 HOME', resolve(homedir()) === tempRoot, homedir())
iso('USERPROFILE === 临时 HOME', resolve(process.env.USERPROFILE || '') === tempRoot, process.env.USERPROFILE || '')
iso('HOME === 临时 HOME', resolve(process.env.HOME || '') === tempRoot, process.env.HOME || '')
iso('TMP/TEMP 都在临时目录内', isInside(tempRoot, process.env.TMP) && isInside(tempRoot, process.env.TEMP), process.env.TMP)
iso('临时 HOME ≠ live HOME', tempRoot !== REAL_HOME)
iso('临时 .dsh ≠ live .dsh', resolve(join(tempRoot, '.dsh')) !== resolve(join(REAL_HOME, '.dsh')))
iso('live 主库不在临时 HOME 里', !isInside(join(tempRoot, '.dsh'), liveMainData), liveMainData)
iso('临时 HOME 不在 live .dsh 里', !isInside(join(REAL_HOME, '.dsh'), tempRoot))

/* 子进程环境：清掉本机可能带进来的行为开关，统一临时 HOME/TMP。 */
const STRIP_RE = /^(C2_|SHIHAI_|EVAL_|QA_|L1_|DSH_|BLIND_|HOLD_|FEEL_|MOOD_|CONSCIOUSNESS_)/
function cleanEnv() {
  const env = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (STRIP_RE.test(k)) continue
    env[k] = v
  }
  return env
}
function childEnv(extra = {}) {
  return {
    ...cleanEnv(),
    USERPROFILE: tempRoot,
    HOME: tempRoot,
    TMP: tempTmp,
    TEMP: tempTmp,
    ...extra,
  }
}

/* 运行前若有隔离断言失败：立刻停，不跑任何测试。 */
if (isolationChecks.some((x) => !x.ok)) {
  const last = {
    tool: 'l1-guard', version: 1, runId, mode: MODE, flags: FLAGS,
    status: 'fail', pass: false, startedAt: startedAt.toISOString(), durationMs: Date.now() - t0,
    failures: [{ step: 'isolation', message: 'UUID 临时 HOME 断言失败，未运行任何步骤' }],
    isolation: { tempHome: tempRoot, tempTmp, realHome: REAL_HOME, checks: isolationChecks },
  }
  try { writeFileSync(LAST_FILE, JSON.stringify(last, null, 2), 'utf8') } catch {}
  console.error('L1-GUARD ABORT：隔离断言失败')
  for (const c of isolationChecks.filter((x) => !x.ok)) console.error('  - ' + c.name + ' :: ' + c.detail)
  try { rmSync(tempRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) } catch {}
  process.exit(2)
}

/* ------------------------------------------------------------------ *
 * 1. 冻结基线：sha256 校验（不符直接失败，防止改基线/改题/改沙箱）
 * ------------------------------------------------------------------ */
let baselines = null
const baselineChecks = []
function verifyBaseline(label, path, expectedSha, { required = true } = {}) {
  let actual = ''
  try { actual = sha256File(path) } catch { actual = '' }
  const ok = actual === expectedSha
  baselineChecks.push({ label, path: isInside(ROOT, path) ? relative(ROOT, path).replace(/\\/g, '/') : path, expectedSha256: expectedSha, actualSha256: actual, ok })
  return ok
}
try {
  baselines = JSON.parse(readFileSync(BASELINES_FILE, 'utf8'))
} catch (e) {
  fail('baselines', '读不到 baselines.json：' + ((e && e.message) || e))
}
if (baselines) {
  const b = baselines
  const checks = []
  checks.push(verifyBaseline('real100 queries', join(ROOT, b.real100.queries), b.real100.queriesSha256))
  checks.push(verifyBaseline('real100 baseline (p0)', join(ROOT, b.real100.baseline), b.real100.baselineSha256))
  checks.push(verifyBaseline('real100 alt baseline (on)', join(ROOT, b.real100.altBaseline), b.real100.altBaselineSha256))
  checks.push(verifyBaseline('hard32 questions', join(ROOT, b.hard32.questions), b.hard32.questionsSha256))
  checks.push(verifyBaseline('hard32 baseline (fix22)', join(ROOT, b.hard32.baseline), b.hard32.baselineSha256))
  checks.push(verifyBaseline('hard32 sandbox data', join(ROOT, b.hard32.sandboxData), b.hard32.sandboxDataSha256))
  checks.push(verifyBaseline('hard32 sandbox vectors.json', join(ROOT, b.hard32.sandboxVectorsJson), b.hard32.sandboxVectorsJsonSha256))
  if (RUN_T2) checks.push(verifyBaseline('t2 data', rootPath(b.t2.data), b.t2.dataSha256, { required: true }))
  if (checks.some((x) => !x)) fail('baselines', '冻结基线 sha256 不符（改过基线/题/沙箱？需人工签字更新 baselines.json）')
}
const baselineIntegrity = baselineChecks.map((x) => ({ label: x.label, path: x.path, ok: x.ok, expected: x.expectedSha256.slice(0, 16), actual: x.actualSha256.slice(0, 16) }))

/* 基线内容自检：读出来算一遍，必须与 baselines.json 里冻结的数一致。 */
function computeHard32(questions, rows) {
  const byId = new Map(rows.map((r) => [r.id, r]))
  const out = { qWithTargets: 0, targets: 0, covered: 0, hit1: 0, hit2: 0, hit3: 0, hit6: 0, hit10: 0, miss: 0, ap: {}, rows: [] }
  for (const q of questions) {
    const row = byId.get(q.id) || {}
    const disp = (row.displayIds || []).map(Number)
    const tg = (q.target_cards || []).map(Number)
    let best = 0
    let coveredTargets = []
    if (tg.length) {
      out.qWithTargets++
      out.targets += tg.length
      coveredTargets = tg.filter((t) => disp.includes(t))
      out.covered += coveredTargets.length
      const ranks = tg.map((t) => disp.indexOf(t) + 1).filter((r) => r > 0)
      best = ranks.length ? Math.min(...ranks) : 0
      if (best === 1) out.hit1++
      if (best > 0 && best <= 2) out.hit2++
      if (best > 0 && best <= 3) out.hit3++
      if (best > 0 && best <= 6) out.hit6++
      if (best > 0 && best <= 10) out.hit10++
      if (!best) out.miss++
    }
    const ap = row.ap || ''
    out.ap[ap] = (out.ap[ap] || 0) + 1
    out.rows.push({
      id: q.id, best, targetCards: tg, coveredTargets,
      displayIds: disp, ap, ok: row.ok !== false, ms: Number(row.ms) || 0,
    })
  }
  return out
}

let frozenHard32 = null
if (baselines) {
  const hardQs = JSON.parse(readFileSync(HARD32_JSON, 'utf8'))
  const hardBaseRows = readJsonl(join(ROOT, baselines.hard32.baseline))
  frozenHard32 = computeHard32(hardQs, hardBaseRows)
  const b = baselines.hard32
  const mismatches = []
  const cmpKeys = { qWithTargets: 'qWithTargets', targets: 'targets', hit1: 'hit1', hit2: 'hit2', hit3: 'hit3', hit6: 'hit6', hit10: 'hit10', coverage: 'covered', miss: 'miss' }
  for (const [bk, fk] of Object.entries(cmpKeys)) {
    if (frozenHard32[fk] !== b[bk]) mismatches.push(`${bk}: frozen=${frozenHard32[fk]} vs baselines=${b[bk]}`)
  }
  if (mismatches.length) {
    baselineChecks.push({ label: 'hard32 baseline metrics self-check', ok: false, detail: mismatches.join('; ') })
    fail('baselines', 'hard32 基线指标与 baselines.json 不符：' + mismatches.join('; '))
  } else {
    baselineChecks.push({ label: 'hard32 baseline metrics self-check', ok: true, detail: `${frozenHard32.hit1}/28 hit1, coverage ${frozenHard32.covered}/${frozenHard32.targets}` })
  }
  // real100 两个基线 display 必须一致（p0 与 on）
  try {
    const rP0 = readJsonl(join(ROOT, baselines.real100.baseline))
    const rOn = readJsonl(join(ROOT, baselines.real100.altBaseline))
    let same = 0
    const mapOn = new Map(rOn.map((r) => [r.id, r]))
    for (const r of rP0) {
      const o = mapOn.get(r.id)
      if (o && JSON.stringify(r.displayIds) === JSON.stringify(o.displayIds)) same++
    }
    const ok = same === baselines.real100.n
    baselineChecks.push({ label: 'real100 p0 vs on displays', ok, detail: `${same}/${baselines.real100.n}` })
    if (!ok) fail('baselines', `real-out-p0 与 real-out-on display 不一致（${same}/100），冻结基线可疑`)
  } catch (e) {
    fail('baselines', 'real100 基线读不了：' + ((e && e.message) || e))
  }
}

/* 基线失败：不跑；保留隔离证据。 */
if (failures.length) {
  const last = {
    tool: 'l1-guard', version: 1, runId, mode: MODE, flags: FLAGS,
    status: 'fail', pass: false, startedAt: startedAt.toISOString(), durationMs: Date.now() - t0,
    failures, warnings,
    isolation: { tempHome: tempRoot, tempTmp, realHome: REAL_HOME, checks: isolationChecks, liveMainBefore: liveBefore },
    baselineIntegrity,
    steps: {},
  }
  try { writeFileSync(LAST_FILE, JSON.stringify(last, null, 2), 'utf8') } catch {}
  console.error('L1-GUARD ABORT：冻结基线校验失败')
  for (const f of failures) console.error('  - ' + f.message)
  try { if (!FLAGS.keepTemp) rmSync(tempRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) } catch {}
  process.exit(2)
}

/* ------------------------------------------------------------------ *
 * 步骤执行工具
 * ------------------------------------------------------------------ */
function spawnNode(scriptPath, { env = childEnv(), timeoutMs = 600000, args = [] } = {}) {
  const t = Date.now()
  const r = spawnSync(process.execPath, [scriptPath, ...args], {
    cwd: ROOT, env, encoding: 'utf8', timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024,
  })
  return {
    status: r.status, signal: r.signal,
    error: r.error ? String(r.error.code || r.error.message || r.error) : '',
    stdout: r.stdout || '', stderr: r.stderr || '',
    ms: Date.now() - t,
  }
}
function tailLines(text, n = 5) {
  return String(text || '').trim().split(/\r?\n/).filter(Boolean).slice(-n)
}

/* ------------------------------------------------------------------ *
 * 2. preflight（42 项）
 * ------------------------------------------------------------------ */
{
  console.log('[1/6] preflight …')
  const r = spawnNode(PREFLIGHT, { timeoutMs: 600000 })
  const out = r.stdout + (r.stderr ? '\n' + r.stderr : '')
  const log = writeLog('preflight', out)
  const m = out.match(/PREFLIGHT (PASS|FAIL) · (\d+)\/(\d+)/)
  const passed = m ? Number(m[2]) : 0
  const total = m ? Number(m[3]) : 0
  const ok = r.status === 0 && !r.error && m && m[1] === 'PASS' && total > 0
  steps.preflight = {
    status: ok ? 'pass' : 'fail',
    durationMs: r.ms,
    exitCode: r.status,
    passed, total,
    error: r.error || '',
    log,
    tail: tailLines(out, 4),
  }
  if (!ok) fail('preflight', `preflight 未通过（exit=${r.status}${r.error ? ' ' + r.error : ''}${m ? ' ' + m[0] : ''}）`)
  console.log(`  ${ok ? 'PASS' : 'FAIL'} preflight · ${passed}/${total} · ${msLine(r.ms)}`)
}

/* ------------------------------------------------------------------ *
 * 3. P0/QA 专项回归
 * ------------------------------------------------------------------ */
{
  console.log('[2/6] QA 专项回归 …')
  const results = []
  const t = Date.now()
  for (const [name, rel] of QA_TESTS) {
    const r = spawnNode(join(ROOT, rel), { timeoutMs: 300000 })
    const out = r.stdout + (r.stderr ? '\n' + r.stderr : '')
    const ok = r.status === 0 && !r.error
    const log = writeLog('qa-' + name, out)
    const lastLine = tailLines(out, 1)[0] || ''
    const rec = { name, ok, durationMs: r.ms, exitCode: r.status, error: r.error || '', lastLine: lastLine.slice(0, 400), log }
    if (!ok) {
      rec.tail = out.slice(-2000)
      fail('qa:' + name, `QA 测试失败（exit=${r.status}${r.error ? ' ' + r.error : ''}）`)
    }
    results.push(rec)
    console.log(`  ${ok ? 'PASS' : 'FAIL'} ${name} · ${msLine(r.ms)}`)
  }
  const passed = results.filter((x) => x.ok).length
  const okAll = passed === results.length
  steps.qa = {
    status: okAll ? 'pass' : 'fail',
    durationMs: Date.now() - t,
    passed, total: results.length,
    results,
  }
  if (!okAll) fail('qa', `${results.length - passed} 项 QA 测试失败`)
}

/* 读取 ask-policy 的通过项数（日志里通常有 N/N） */
{
  try {
    const lp = join(LOG_DIR, 'qa-ask-policy.log')
    if (existsSync(lp)) {
      const txt = readFileSync(lp, 'utf8')
      const m = txt.match(/(\d+)\s*\/\s*(\d+)/g)
      if (m && m.length) steps.qa.askPolicyCount = m[m.length - 1]
    }
  } catch {}
}

/* ------------------------------------------------------------------ *
 * 4. 默认注入烟测（默认 voiceOn=0 / voiceOn=1）
 * ------------------------------------------------------------------ */
{
  console.log('[3/6] 默认注入烟测 …')
  const r = spawnNode(INJECT_SMOKE, { timeoutMs: 300000 })
  const out = r.stdout + (r.stderr ? '\n' + r.stderr : '')
  const log = writeLog('inject-smoke', out)
  const lines = out.trim().split(/\r?\n/).filter(Boolean)
  let parsed = null
  try { parsed = JSON.parse(lines[lines.length - 1] || '') } catch {}
  const ok = r.status === 0 && !r.error && parsed && parsed.ok === true
  const a = parsed && parsed.results ? Object.fromEntries(parsed.results.map((x) => [x.scenario, x.a || null])) : {}
  steps.inject = {
    status: ok ? 'pass' : 'fail',
    durationMs: r.ms,
    exitCode: r.status,
    error: r.error || '',
    log,
    checks: parsed ? parsed.checks : [],
    defaultChars: a.default ? a.default.chars : null,
    voice1Chars: a.voice1 ? a.voice1.chars : null,
    checksPassed: parsed ? parsed.checks.filter((c) => c.ok).length : 0,
    checksTotal: parsed ? parsed.checks.length : 0,
    tail: parsed ? [] : tailLines(out, 6),
  }
  if (!ok) {
    const failedChecks = parsed && parsed.checks ? parsed.checks.filter((c) => !c.ok).map((c) => c.name).join('；') : (r.error || '未产出 JSON')
    fail('inject', '默认注入烟测未通过：' + failedChecks)
  }
  console.log(`  ${ok ? 'PASS' : 'FAIL'} 默认注入烟测 · default=${a.default ? a.default.chars : '?'}字 voiceOn=1=${a.voice1 ? a.voice1.chars : '?'}字 · ${msLine(r.ms)}`)
}

/* ------------------------------------------------------------------ *
 * 5. real100 稳定性回归（复用 search-worker + 沙箱副本）
 * ------------------------------------------------------------------ */
function copySandboxHome(tag) {
  const home = join(tempRoot, tag + '-' + randomUUID().slice(0, 8))
  mkdirSync(home, { recursive: true })
  cpSync(join(SANDBOX, '.dsh'), join(home, '.dsh'), { recursive: true })
  return home
}
function runWorker(label, home, queriesPath, { quality = 'high', limit = 10, timeoutMs = 600000 } = {}) {
  const outPath = join(tempRoot, label + '-out.jsonl')
  const r = spawnNode(WORKER, {
    env: childEnv({
      USERPROFILE: home, HOME: home,
      EVAL_QUERIES: queriesPath, EVAL_OUT: outPath,
      EVAL_QUALITY: String(quality), EVAL_LIMIT: String(limit),
    }),
    timeoutMs,
  })
  return { ...r, outPath, log: writeLog(label, r.stdout + (r.stderr ? '\n' + r.stderr : '')) }
}
function latencyStats(ms) {
  const a = ms.slice().sort((x, y) => x - y)
  const q = (f) => a[Math.min(a.length - 1, Math.floor(f * (a.length - 1)))] || 0
  return { p50: q(0.5), p95: q(0.95), max: a[a.length - 1] || 0 }
}

{
  console.log('[4/6] real100 稳定性回归 …')
  const b = baselines.real100
  const home = copySandboxHome('real100-home')
  const r = runWorker('real100', home, join(ROOT, b.queries), { quality: 'high', limit: 10, timeoutMs: 900000 })
  const log = r.log
  let rows = []
  let parseErr = ''
  try { rows = readJsonl(r.outPath) } catch (e) { parseErr = String((e && e.message) || e) }
  const baseRows = readJsonl(join(ROOT, b.baseline))
  const curById = new Map(rows.map((x) => [x.id, x]))
  const baseById = new Map(baseRows.map((x) => [x.id, x]))
  const diffs = []
  const missing = []
  const okFailures = []
  const empty = []
  const apDiffs = []
  let displayMatch = 0
  for (const br of baseRows) {
    const cr = curById.get(br.id)
    if (!cr) { missing.push(br.id); continue }
    const cd = cr.displayIds || []
    const bd = br.displayIds || []
    if (JSON.stringify(cd) === JSON.stringify(bd)) displayMatch++
    else diffs.push({ id: br.id, baseline: bd, current: cd })
    if (cr.ok !== true) okFailures.push(br.id)
    if (!cd.length) empty.push(br.id)
    if ((cr.ap || '') !== (br.ap || '')) apDiffs.push({ id: br.id, baseline: br.ap || '', current: cr.ap || '' })
  }
  const extra = rows.filter((x) => !baseById.has(x.id)).map((x) => x.id)
  const curMs = rows.map((x) => Number(x.ms) || 0).filter((x) => x >= 0)
  const lat = latencyStats(curMs)
  const baseLat = latencyStats(baseRows.map((x) => Number(x.ms) || 0))
  const maxDiffs = Number(b.maxUnexplainedDisplayDiffs ?? 5)
  const displayed = []
  // 只把前 8 条差异写进 last.json，避免快照过大
  for (const d of diffs.slice(0, 8)) displayed.push(d)
  const problems = []
  if (r.status !== 0 || r.error) problems.push(`worker exit=${r.status}${r.error ? ' ' + r.error : ''}`)
  if (parseErr) problems.push('输出解析失败：' + parseErr)
  if (rows.length !== b.n) problems.push(`输出条数 ${rows.length} ≠ ${b.n}`)
  if (missing.length) problems.push(`缺 ${missing.length} 条：${missing.slice(0, 8).join(',')}`)
  if (extra.length) problems.push(`多出 ${extra.length} 条：${extra.slice(0, 8).join(',')}`)
  if (okFailures.length) problems.push(`ok 变 false：${okFailures.join(',')}`)
  if (empty.length) problems.push(`空结果：${empty.join(',')}`)
  if (diffs.length > maxDiffs) problems.push(`未解释 display 差异 ${diffs.length} 条 > 阈值 ${maxDiffs}`)
  const warns = []
  if (diffs.length > 0 && diffs.length <= maxDiffs) warns.push(`display 差异 ${diffs.length} 条（阈值 ≤${maxDiffs}，需逐条解释）`)
  const apLosses = apDiffs.filter((x) => x.baseline && !x.current).map((x) => x.id)
  if (apDiffs.length) warns.push(`ap 变化 ${apDiffs.length} 条（不在 L1-B 冻结项，仅告警，请确认是否有意；其中答法被摘空 ${apLosses.length} 条）：${apDiffs.slice(0, 8).map((x) => `${x.id}:${x.baseline || '∅'}→${x.current || '∅'}`).join(' ')}`)
  if (lat.p95 > baseLat.p95 + Number(b.latencyWarnP95DeltaMs ?? 50)) warns.push(`p95 ${lat.p95}ms > 基线 ${baseLat.p95}ms + ${b.latencyWarnP95DeltaMs}ms（仅告警，不阻断；冷启动噪声大）`)
  const status = problems.length ? 'fail' : (warns.length ? 'warn' : 'pass')
  for (const p of problems) fail('real100', p)
  for (const w of warns) warn('real100', w)
  steps.real100 = {
    status,
    durationMs: r.ms,
    exitCode: r.status,
    error: r.error || '',
    log,
    baseline: b.baseline,
    baselineSha256: b.baselineSha256,
    displayMatch,
    displayDiffs: diffs.length,
    diffsSample: displayed,
    okFailures,
    empty,
    apDiffsCount: apDiffs.length,
    apLosses,
    apDiffsSample: apDiffs.slice(0, 8),
    latencyMs: { current: lat, baseline: baseLat },
    rows: rows.map((x) => ({ id: x.id, displayIds: x.displayIds || [], ap: x.ap || '', ok: x.ok !== false, ms: Number(x.ms) || 0 })),
  }
  delete steps.real100.rows // 行数据放 snapshots，last.json 只留摘要
  writeSnapshot('real100-last', {
    at: new Date().toISOString(), baseline: b.baseline, baselineSha256: b.baselineSha256,
    displayMatch, displayDiffs: diffs.length, diffs,
    okFailures, empty, apDiffs, latencyMs: { current: lat, baseline: baseLat },
    rows: rows.map((x) => ({ id: x.id, displayIds: x.displayIds || [], ap: x.ap || '', ok: x.ok !== false, ms: Number(x.ms) || 0 })),
  })
  console.log(`  ${status.toUpperCase()} real100 · display 一致 ${displayMatch}/${b.n} · 差异 ${diffs.length} · p50 ${lat.p50}ms/p95 ${lat.p95}ms · ${msLine(r.ms)}`)
}

/* ------------------------------------------------------------------ *
 * 6. 可选：hard32 32 题快照（--with-hard32 / --full）
 * ------------------------------------------------------------------ */
if (RUN_HARD32) {
  console.log('[5/6] hard32 快照 …')
  const b = baselines.hard32
  const hardQs = JSON.parse(readFileSync(HARD32_JSON, 'utf8'))
  const qPath = join(tempRoot, 'hard32-queries.json')
  writeFileSync(qPath, JSON.stringify(hardQs.map((q) => ({
    id: q.id, q: q.question, target: q.target_cards || [], kind: q.category || '',
  }))), 'utf8')
  const home = copySandboxHome('hard32-home')
  const r = runWorker('hard32', home, qPath, { quality: 'high', limit: 10, timeoutMs: 600000 })
  let rows = []
  let parseErr = ''
  try { rows = readJsonl(r.outPath) } catch (e) { parseErr = String((e && e.message) || e) }
  const baseRows = readJsonl(join(ROOT, b.baseline))
  const cur = computeHard32(hardQs, rows)
  const base = frozenHard32 || computeHard32(hardQs, baseRows)
  const curById = new Map(cur.rows.map((x) => [x.id, x]))
  const diffs = []
  let displayMatch = 0
  const rankWorsened = []
  const lost = []
  const apDiffs = []
  const apRegressions = []
  for (const br of base.rows) {
    const cr = curById.get(br.id) || { best: 0, displayIds: [], ap: '' }
    if (JSON.stringify(cr.displayIds) === JSON.stringify(br.displayIds)) displayMatch++
    else diffs.push({ id: br.id, baseline: br.displayIds, current: cr.displayIds })
    if (br.best > 0 && cr.best === 0) lost.push(br.id)
    else if (br.best > 0 && cr.best > br.best) rankWorsened.push({ id: br.id, baselineRank: br.best, currentRank: cr.best })
    if ((cr.ap || '') !== (br.ap || '')) {
      apDiffs.push({ id: br.id, baseline: br.ap || '', current: cr.ap || '' })
      if (['hold', 'ask'].includes(br.ap) && cr.ap === 'direct') apRegressions.push(br.id)
    }
  }
  const problems = []
  if (r.status !== 0 || r.error) problems.push(`worker exit=${r.status}${r.error ? ' ' + r.error : ''}`)
  if (parseErr) problems.push('输出解析失败：' + parseErr)
  if (rows.length !== hardQs.length) problems.push(`输出条数 ${rows.length} ≠ ${hardQs.length}`)
  const metricKeys = ['hit1', 'hit2', 'hit3', 'hit6', 'hit10', 'coverage']
  const metricDrops = {}
  for (const k of metricKeys) {
    if (cur[k] < base[k]) { metricDrops[k] = { current: cur[k], baseline: base[k] }; problems.push(`${k} ${cur[k]} < 基线 ${base[k]}`) }
  }
  if (lost.length) problems.push(`基线命中题变丢：${lost.join(',')}`)
  if (apRegressions.length) problems.push(`hold/ask 被改成 direct：${apRegressions.join(',')}`)
  const warns = []
  if (diffs.length) warns.push(`display 差异 ${diffs.length} 题（需逐条解释）：${diffs.map((x) => x.id).join(',')}`)
  if (rankWorsened.length) warns.push(`名次后退 ${rankWorsened.length} 题：${rankWorsened.map((x) => `${x.id}:${x.baselineRank}→${x.currentRank}`).join(' ')}`)
  if (apDiffs.length) warns.push(`ap 变化 ${apDiffs.length} 题：${apDiffs.map((x) => `${x.id}:${x.baseline || '∅'}→${x.current || '∅'}`).join(' ')}`)
  const status = problems.length ? 'fail' : (warns.length ? 'warn' : 'pass')
  for (const p of problems) fail('hard32', p)
  for (const w of warns) warn('hard32', w)
  steps.hard32 = {
    status,
    durationMs: r.ms,
    exitCode: r.status,
    log: r.log,
    baseline: b.baseline,
    baselineSha256: b.baselineSha256,
    qWithTargets: cur.qWithTargets,
    targets: cur.targets,
    covered: cur.covered,
    hit1: cur.hit1, hit2: cur.hit2, hit3: cur.hit3, hit6: cur.hit6, hit10: cur.hit10, miss: cur.miss,
    base: { hit1: base.hit1, hit2: base.hit2, hit3: base.hit3, hit6: base.hit6, hit10: base.hit10, coverage: base.covered, miss: base.miss },
    metricDrops,
    displayMatch,
    displayDiffs: diffs.length,
    diffsSample: diffs.slice(0, 8),
    rankWorsened,
    lost,
    apDiffsCount: apDiffs.length,
    apDiffs,
    apRegressions,
  }
  writeSnapshot('hard32-last', {
    at: new Date().toISOString(), baseline: b.baseline, baselineSha256: b.baselineSha256,
    metrics: {
      qWithTargets: cur.qWithTargets, targets: cur.targets, covered: cur.covered,
      hit1: cur.hit1, hit2: cur.hit2, hit3: cur.hit3, hit6: cur.hit6, hit10: cur.hit10, miss: cur.miss, ap: cur.ap,
    },
    baselineMetrics: { hit1: base.hit1, hit2: base.hit2, hit3: base.hit3, hit6: base.hit6, hit10: base.hit10, coverage: base.covered, miss: base.miss },
    displayMatch, displayDiffs: diffs.length, diffs, lost, rankWorsened, apDiffs,
    rows: cur.rows.map((x) => ({ id: x.id, best: x.best, targetHits: x.coveredTargets, displayIds: x.displayIds, ap: x.ap, ok: x.ok, ms: x.ms })),
  })
  console.log(`  ${status.toUpperCase()} hard32 · hit@1 ${cur.hit1}/28 hit@10 ${cur.hit10}/28 coverage ${cur.covered}/69 · display 一致 ${displayMatch}/32 · ${msLine(r.ms)}`)
}

/* ------------------------------------------------------------------ *
 * 7. 可选：T2 3371/200 快照（--full）
 * ------------------------------------------------------------------ */
if (RUN_T2) {
  console.log('[6/6] T2 3371/200 快照（重）…')
  const b = baselines.t2
  // t2-snapshot 断言临时 HOME 必须带 shihai-l1-t2- 标记；保留父目录的 shihai-l1-guard- 前缀便于审计
  const t2Home = join(tempRoot, 'shihai-l1-t2-' + randomUUID().slice(0, 8))
  mkdirSync(t2Home, { recursive: true })
  const t2Out = join(tempRoot, 't2-out.json')
  const r = spawnNode(T2_SNAPSHOT, {
    env: childEnv({ USERPROFILE: t2Home, HOME: t2Home, T2_HOME: t2Home, T2_DATA: rootPath(b.data), T2_OUT: t2Out }),
    timeoutMs: 1500000,
  })
  const out = r.stdout + (r.stderr ? '\n' + r.stderr : '')
  const log = writeLog('t2-snapshot', out)
  let t2 = null
  let parseErr = ''
  try { t2 = JSON.parse(readFileSync(t2Out, 'utf8')) } catch (e) { parseErr = String((e && e.message) || e) }
  const problems = []
  const warns = []
  if (r.status !== 0 || r.error) problems.push(`t2 子进程 exit=${r.status}${r.error ? ' ' + r.error : ''}`)
  if (parseErr || !t2) problems.push('T2 输出解析失败：' + (parseErr || '无输出'))
  let metrics = null
  if (t2) {
    metrics = t2.metrics
    if (t2.vec !== b.libCount) problems.push(`向量只建了 ${t2.vec}/${b.libCount} 条，T2 快照不完整`)
    const base = { top1Count: b.top1, top3Count: b.top3, top5Count: b.top5, top20Count: b.top20, miss: b.miss }
    const drops = {}
    for (const k of ['top1Count', 'top3Count', 'top5Count', 'top20Count']) {
      drops[k] = base[k] - metrics[k]
      if (drops[k] > b.blockDropQuestions) problems.push(`${k} 掉 ${drops[k]} 题（>${b.blockDropQuestions} 阻断）：${metrics[k]}/${t2.n} vs 基线 ${base[k]}`)
    }
    const missIncrease = metrics.miss - base.miss
    if (missIncrease >= b.blockMissIncrease) problems.push(`漏检 +${missIncrease}（≥${b.blockMissIncrease} 阻断）`)
    const anyDrop = Object.values(drops).filter((x) => x >= b.warnDropQuestions).length > 0
    if (anyDrop && !problems.length) warns.push(`T2 指标掉 1–4 题（告警，需逐题解释）：${JSON.stringify(drops)}`)
    if (missIncrease > 0 && missIncrease < b.blockMissIncrease) warns.push(`漏检 +${missIncrease}（未到阻断线）`)
    steps.t2 = {
      status: problems.length ? 'fail' : (warns.length ? 'warn' : 'pass'),
      durationMs: r.ms,
      exitCode: r.status,
      log,
      n: t2.n, lib: t2.lib, vec: t2.vec, vecErr: t2.vecErr || '',
      metrics,
      baseline: { top1: b.top1, top3: b.top3, top5: b.top5, top20: b.top20, miss: b.miss },
      drops,
      missIncrease,
    }
    writeSnapshot('t2-last', {
      at: new Date().toISOString(), n: t2.n, lib: t2.lib, vec: t2.vec,
      metrics, baseline: steps.t2.baseline, drops, missIncrease,
      rows: t2.rows || [],
    })
  } else {
    steps.t2 = { status: 'fail', durationMs: r.ms, exitCode: r.status, error: r.error || '', log, problems, tail: tailLines(out, 6) }
  }
  for (const p of problems) fail('t2', p)
  for (const w of warns) warn('t2', w)
  console.log(`  ${steps.t2.status.toUpperCase()} T2 · top1 ${metrics ? metrics.top1 : '?'}% top5 ${metrics ? metrics.top5 : '?'}% top20 ${metrics ? metrics.top20 : '?'}% 漏 ${metrics ? metrics.miss : '?'} · ${msLine(r.ms)}`)
} else {
  steps.hard32 = steps.hard32 || { status: 'skipped', reason: FLAGS.fast ? '--fast 跳过 hard32' : '未带 --with-hard32/--full' }
  steps.t2 = { status: 'skipped', reason: FLAGS.fast ? '--fast 跳过 T2' : 'T2 只在 --full 跑' }
}

/* ------------------------------------------------------------------ *
 * 7.5 发版门禁（--release，2026-12-31 新增）
 *   = 全量 L1（上面已含 preflight/QA/注入/real100/hard32/T2）
 *   + release-check（npm pack 清单 + 隐私硬门）
 *   + 写/锁/缓存/备份/审计链/raw 恢复/fastpath/回滚 单元
 *   + belief/legacy/插件包回滚端到端（沙箱）演练
 *   明确边界：**不含 50k 规模 SLO**。50k 默认/注入/写/并发/kill/尾行/备份由
 *   experiments/scale-gate-20261231 单独量并出报告；这里的单元只验证机制正确性。
 * ------------------------------------------------------------------ */
if (FLAGS.release) {
  console.log('[7/8] 发版门禁（--release）…')
  const RELEASE_TESTS = [
    ['tp201-cache-consistency', 'tests/tp201-cache-consistency.mjs'],
    ['tp201-backup-cap', 'tests/tp201-backup-cap.mjs'],
    ['tp201-lock-wait', 'tests/tp201-lock-wait.mjs'],
    ['fusion-raw-recovery-h431', 'tests/fusion-raw-recovery-h431.mjs'],
    ['fusion-audit-chain-tp213', 'tests/fusion-audit-chain-tp213.mjs'],
    ['fusion-rel-edges', 'tests/fusion-rel-edges.mjs'],
    ['fusion-backup-restore', 'tests/fusion-backup-restore.mjs'],
    ['h458-fastpath', 'tests/h458-fastpath.mjs'],
    ['h461-vector-fastpath', 'tests/h461-vector-fastpath.mjs'],
  ]
  const rel = {
    startedAt: new Date().toISOString(),
    note: '--release 不含 50k 规模 SLO；50k 默认/注入/写/并发/kill/尾行/备份由 experiments/scale-gate-20261231 单独量。',
    items: [], pass: true,
  }
  const relStart = Date.now()
  const addRel = (name, ok, rec = {}) => {
    rel.items.push({ name, ok: !!ok, ...rec })
    if (!ok) { rel.pass = false; fail('release:' + name, String(rec.message || 'release 检查未通过')) }
    console.log(`  ${ok ? 'PASS' : 'FAIL'} ${name}${rec.durationMs != null ? ' · ' + msLine(rec.durationMs) : ''}${rec.detail ? ' · ' + rec.detail : ''}`)
  }

  // 1) 发布包清单 + 隐私硬门（npm pack --dry-run + privacy-audit + CLI 冒烟）
  {
    const r = spawnNode(join(ROOT, 'scripts', 'release-check.mjs'), { args: ['--json'], timeoutMs: 600000 })
    const out = r.stdout + (r.stderr ? '\n' + r.stderr : '')
    const log = writeLog('release-check', out)
    let j = null
    try { j = JSON.parse(out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1)) } catch {}
    const ok = r.status === 0 && !r.error && !!j && /^PASS/.test(String(j.verdict || ''))
    const fails = (j && Array.isArray(j.fail)) ? j.fail : []
    addRel('release-check(pack+privacy)', ok, {
      durationMs: r.ms, exitCode: r.status, error: r.error || '', log,
      files: j && j.files, sizeMB: j && j.sizeMB, privacy: j && j.privacy, fail: fails, warn: j && j.warn,
      detail: j ? `${j.files} 文件/${j.sizeMB}MB 隐私hard=${j.privacy ? j.privacy.hard : '?'} warn=${j.privacy ? j.privacy.warnings : '?'}` : '',
      message: ok ? '' : 'release-check 未过：' + (fails.join('; ') || ('exit=' + r.status)),
    })
  }

  // 2) 机制单测（写/锁/缓存/备份/审计链/raw/fastpath/加密恢复）
  for (const [name, relPath] of RELEASE_TESTS) {
    const p = join(ROOT, relPath)
    if (!existsSync(p)) { addRel('unit:' + name, false, { message: '缺文件 ' + relPath }); continue }
    // 2026-12-31：每个单测给独立临时 HOME。共用 l1-guard 的 tempRoot 时，前面单测会在
    // $HOME/.dsh/consciousness 建新根，fusion-backup-restore 的「live 根不存在」断言就被污染
    // （release 首跑实测 3/5）。独立 HOME 后与单跑一致。
    const uh = join(tempRoot, 'unit-' + name + '-' + randomUUID().slice(0, 6))
    const ut = join(uh, 'tmp')
    mkdirSync(ut, { recursive: true })
    const r = spawnNode('--test', {
      args: [p], timeoutMs: 300000,
      env: childEnv({ USERPROFILE: uh, HOME: uh, TMP: ut, TEMP: ut }),
    })
    const out = r.stdout + (r.stderr ? '\n' + r.stderr : '')
    const log = writeLog('release-unit-' + name, out)
    const mPass = out.match(/# pass (\d+)/); const mFail = out.match(/# fail (\d+)/)
    const ok = r.status === 0 && !r.error
    addRel('unit:' + name, ok, {
      durationMs: r.ms, exitCode: r.status, error: r.error || '', log,
      pass: mPass ? Number(mPass[1]) : null, fail: mFail ? Number(mFail[1]) : null,
      detail: (mPass ? `pass=${mPass[1]}` : '') + (mFail ? ` fail=${mFail[1]}` : ''),
      message: ok ? '' : `单元失败（exit=${r.status}${r.error ? ' ' + r.error : ''}）；日志 ${log}`,
    })
  }

  // 3) 回滚通道：belief 修订账回滚
  {
    const r = spawnNode(join(ROOT, 'scripts', 'belief-rollback-drill.mjs'), { args: ['--json'], timeoutMs: 300000 })
    const out = r.stdout + (r.stderr ? '\n' + r.stderr : '')
    const log = writeLog('release-belief-rollback', out)
    let j = null
    try { j = JSON.parse(out.trim()) } catch {}
    const ok = r.status === 0 && !r.error && (!j || j.ok !== false)
    addRel('rollback:belief', ok, {
      durationMs: r.ms, exitCode: r.status, log,
      checks: j && Array.isArray(j.checks) ? { pass: j.checks.filter((c) => c.ok).length, total: j.checks.length } : null,
      message: ok ? '' : 'belief 回滚演练未过',
    })
  }

  // 4) 回滚通道：旧 rollback-drill（读固定回执；只读+临时目录）
  {
    const r = spawnNode(join(ROOT, 'scripts', 'rollback-drill.mjs'), { timeoutMs: 120000 })
    const out = r.stdout + (r.stderr ? '\n' + r.stderr : '')
    const log = writeLog('release-legacy-rollback', out)
    let j = null
    try { j = JSON.parse(out.trim()) } catch {}
    const ok = r.status === 0 && !r.error && (!j || j.pass !== false)
    addRel('rollback:legacy', ok, { durationMs: r.ms, exitCode: r.status, log, message: ok ? '' : '旧 rollback-drill 未过' })
  }

  // 5) 回滚通道：插件包回滚端到端（沙箱；不覆盖 live、不重启 DSH）
  {
    const outJson = join(GUARD_DIR, 'release-plugin-rollback.json')
    const r = spawnNode(join(ROOT, 'experiments', 'scale-gate-20261231', 'package-rollback-drill.mjs'), {
      args: ['--out', outJson], timeoutMs: 300000,
    })
    const out = r.stdout + (r.stderr ? '\n' + r.stderr : '')
    const log = writeLog('release-plugin-rollback', out)
    let j = null
    try { j = JSON.parse(readFileSync(outJson, 'utf8')) } catch {}
    const ok = r.status === 0 && !r.error && j && j.ok === true
    addRel('rollback:plugin-package-e2e', ok, {
      durationMs: r.ms, exitCode: r.status, log, file: relative(ROOT, outJson).replace(/\\/g, '/'),
      mechanismPass: j && j.mechanismPass, installedAsIsPass: j && j.installedAsIsPass, rollbackTargetComplete: j && j.rollbackTargetComplete,
      verdict: j && j.verdict, failures: j && j.failures,
      detail: j ? `机制=${j.mechanismPass} 已装副本可加载=${j.installedAsIsPass} 回滚包完整=${j.rollbackTargetComplete}` : '',
      message: ok ? '' : '插件包回滚端到端未过：' + (j && j.failures && j.failures.map((f) => f.message).join('；') || ('exit=' + r.status)),
    })
  }

  rel.durationMs = Date.now() - relStart
  steps.release = { status: rel.pass ? 'pass' : 'fail', durationMs: rel.durationMs, note: rel.note, items: rel.items }
  try {
    const rp = join(GUARD_DIR, 'release-last.json')
    writeFileSync(rp, JSON.stringify({
      tool: 'l1-guard', mode: MODE, runId, startedAt: startedAt.toISOString(), finishedAt: new Date().toISOString(),
      durationMs: rel.durationMs, pass: rel.pass, note: rel.note, items: rel.items,
      scope: { includes: ['full L1 (preflight/QA/inject/real100/hard32/T2)', 'release-check(pack+privacy)', 'unit(write|lock|cache|backup|audit-chain|raw-recovery|fastpath|restore)', 'rollback(belief|legacy|plugin-package-e2e)'], excludes: ['50k scale SLO (see experiments/scale-gate-20261231)'] },
    }, null, 2), 'utf8')
    steps.release.file = relative(ROOT, rp).replace(/\\/g, '/')
    writeSnapshot('release-last', { at: new Date().toISOString(), pass: rel.pass, durationMs: rel.durationMs, note: rel.note, items: rel.items })
  } catch (e) { warn('release', '写 release-last.json 失败：' + ((e && e.message) || e)) }
  console.log(`  ${rel.pass ? 'PASS' : 'FAIL'} release 门禁合计 · ${msLine(rel.durationMs)} · 不含 50k SLO（另见 experiments/scale-gate-20261231）`)
}

/* ------------------------------------------------------------------ *
 * 8. 只读证据：live 主库 / 源沙箱 / 基线文件后验校验
 * ------------------------------------------------------------------ */
const liveAfter = fileSnapshot(liveMainData)
const sandboxAfter = {
  data: existsSync(sandboxDataPath) ? sha256File(sandboxDataPath) : '',
  vectorsJson: existsSync(sandboxVectorsJsonPath) ? sha256File(sandboxVectorsJsonPath) : '',
}
const sandboxUnchanged = sandboxAfter.data === baselines.hard32.sandboxDataSha256
  && sandboxAfter.vectorsJson === baselines.hard32.sandboxVectorsJsonSha256
if (!sandboxUnchanged) fail('isolation', '源沙箱 hard32-current 的 data.json/vectors.json 在运行中被改动（护栏只应读它）')
const liveUnchanged = !liveBefore.exists ? !liveAfter.exists : (liveAfter.exists && liveBefore.sha256 === liveAfter.sha256)
if (!liveUnchanged) warn('isolation', 'live 主库 data.json 在运行期间变了（可能是别的活进程写的；本护栏只写临时 HOME，未触碰 live）')
const baselineAfter = baselineChecks.filter((x) => x.ok && x.expectedSha256).map((x) => {
  const p = rootPath(x.path)
  let okAfter = false
  try { okAfter = sha256File(p) === x.expectedSha256 } catch {}
  return { label: x.label, okAfter }
})
if (baselineAfter.some((x) => !x.okAfter)) fail('baselines', '基线文件在运行后被改动：' + baselineAfter.filter((x) => !x.okAfter).map((x) => x.label).join(','))

/* 运行后给当前代码/包记指纹 */
const codeHashes = {}
for (const rel of ['package.json', 'lib/tools.js', 'lib/inject.js', 'lib/ask-policy.js', 'lib/old-state.js', 'scripts/l1-guard.mjs', 'experiments/l1-guard/inject-smoke.mjs']) {
  try { codeHashes[rel] = sha256File(join(ROOT, rel)) } catch {}
}

/* ------------------------------------------------------------------ *
 * 9. 收尾：清理临时 HOME、写 last.json、打印汇总
 * ------------------------------------------------------------------ */
let tempCleaned = false
if (!FLAGS.keepTemp) {
  try {
    rmSync(tempRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 })
    tempCleaned = !existsSync(tempRoot)
  } catch (e) {
    warn('cleanup', '临时 HOME 清理失败（可手动删）：' + tempRoot + ' :: ' + ((e && e.message) || e))
  }
} else {
  warn('cleanup', '按 --keep-temp 保留临时 HOME：' + tempRoot)
}

const finishedAt = new Date()
const durationMs = Date.now() - t0
const pass = failures.length === 0
const last = {
  tool: 'l1-guard',
  version: 1,
  runId,
  mode: MODE,
  flags: FLAGS,
  status: pass ? (warnings.length ? 'warn' : 'pass') : 'fail',
  pass,
  startedAt: startedAt.toISOString(),
  finishedAt: finishedAt.toISOString(),
  durationMs,
  node: process.version,
  platform: process.platform,
  cwd: ROOT,
  failures,
  warnings,
  isolation: {
    tempHome: tempRoot,
    tempTmp,
    realHome: REAL_HOME,
    checks: isolationChecks,
    tempCleaned,
    liveMain: {
      path: liveMainData,
      activeRoot: LIVE_ACTIVE_ROOT,
      candidates: { newRoot: liveNewRootData, oldRoot: liveOldRootData },
      before: liveBefore,
      after: liveAfter,
      unchanged: liveUnchanged,
      note: '只读 sha256 快照；不含内容。live 未被本护栏写入。2026-12-31 起查活动根（新根存在则 ~/.dsh/consciousness/seas/main，否则旧根）。',
    },
    sandboxSource: {
      dataPath: relative(ROOT, sandboxDataPath).replace(/\\/g, '/'),
      dataSha256: sandboxAfter.data,
      vectorsJsonSha256: sandboxAfter.vectorsJson,
      unchanged: sandboxUnchanged,
    },
  envHygiene: '子进程剥离 C2_*/SHIHAI_*/EVAL_*/QA_*/L1_*/DSH_*/BLIND_*/HOLD_*/FEEL_*/MOOD_*/CONSCIOUSNESS_*，统一临时 HOME/TMP/TEMP',
  },
  baselineIntegrity: { file: relative(ROOT, BASELINES_FILE).replace(/\\/g, '/'), sha256: sha256File(BASELINES_FILE), checks: baselineChecks, after: baselineAfter },
  codeHashes,
  steps,
  snapshots,
}
try {
  mkdirSync(GUARD_DIR, { recursive: true })
  writeFileSync(LAST_FILE, JSON.stringify(last, null, 2), 'utf8')
} catch (e) {
  console.error('写 last.json 失败：' + ((e && e.message) || e))
}

console.log('')
for (const step of ['preflight', 'qa', 'inject', 'real100', 'hard32', 't2', 'release']) {
  const s = steps[step]
  if (!s) continue
  const dur = s.durationMs != null ? ' · ' + msLine(s.durationMs) : ''
  console.log(`  ${String(s.status || '?').toUpperCase().padEnd(7)} ${step}${dur}`)
}
if (warnings.length) {
  console.log('\n告警：')
  for (const w of warnings) console.log(`  - [${w.step}] ${w.message}`)
}
if (failures.length) {
  console.log('\n失败：')
  for (const f of failures) console.log(`  - [${f.step}] ${f.message}`)
}
console.log(`\nL1-GUARD ${pass ? (warnings.length ? 'PASS（有告警）' : 'PASS') : 'FAIL'} · mode=${MODE} · ${msLine(durationMs)} · 临时 HOME 已${tempCleaned ? '清理' : '保留'} · last.json 已写`)
if (liveUnchanged) console.log('live 主库 data.json：未变（只读校验）')
else console.log('live 主库 data.json：运行期间有变化（⚠ 非本护栏写入；请核对）')
process.exitCode = pass ? 0 : 1
