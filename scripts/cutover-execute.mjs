#!/usr/bin/env node
/**
 * 识海更新 · 切窗 / 回滚执行器
 *
 * 目标：
 *   --dry-run                 只读预检（不备份、不搬、不写 live/新根）；生成报告
 *   --rehearsal --target ...  演练：live 只读 → 备份读回验 sha → 调 fusion-dryrun.mjs 搬 drill 目标
 *                             → 对账 → 回滚清单 + 回滚恢复演练 → 默认清理 drill 目标与备份，只留报告
 *   --go --confirm-cut        正式切窗（默认拒绝；目标固定 ~/.dsh/consciousness；本机未执行）
 *   --rollback --manifest ... 校验回滚清单（默认只校验不写盘）；加 --go --confirm-rollback 才恢复旧根
 *
 * 安全守卫：
 *   - 无模式参数 → 拒绝（exit 2）
 *   - 正式模式必须同时带 --go --confirm-cut；--go 单独出现 → 拒绝
 *   - 演练/DRY-RUN 绝不写 live 与真实新根 ~/.dsh/consciousness
 *   - 备份只收白名单（data/raw、.shitai 身份白名单、旧根状态白名单）；不复制 provider/key/token/lease
 *   - 目标若含敏感文件或命中旧根 → 拒绝
 *
 * 说明：
 *   - 脚本不停止任何进程；停写需人工完成（报告里会给出当前 shitai.pid 与 cutover-state 状态）
 *   - 不记录 raw 原文；只记 sha/计数/文件名
 */
import { createHash } from 'node:crypto'
import {
  copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync,
  realpathSync, rmSync, statfsSync, statSync, writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

// ─────────────────────────────── 常量 ───────────────────────────────
const SCRIPT_PATH = fileURLToPath(import.meta.url)
const SCRIPT_DIR = dirname(SCRIPT_PATH)
const WORK = dirname(SCRIPT_DIR)
// 测试/演练可在临时 HOME 里整链试跑：CUTOVER_HOME / CUTOVER_BASELINE_DIR / CUTOVER_SANDBOX_DIR 覆盖默认值（默认行为不变）。
const HOME = process.env.CUTOVER_HOME ? resolve(process.env.CUTOVER_HOME) : homedir()
const DSH_DIR = join(HOME, '.dsh')
const OLD_SEAS = join(DSH_DIR, 'consciousness-seas')
const LIVE_MAIN = join(OLD_SEAS, 'main')
const LIVE_DATA = join(LIVE_MAIN, 'data.json')
const LIVE_RAW = join(LIVE_MAIN, 'raw')
const IDENTITY_DIR = join(HOME, '.shitai')
const NEW_ROOT = join(DSH_DIR, 'consciousness')
const BASELINE_DIR = process.env.CUTOVER_BASELINE_DIR ? resolve(process.env.CUTOVER_BASELINE_DIR) : join(WORK, 'experiments', 'fusion-baseline')
const SANDBOX_DIR = process.env.CUTOVER_SANDBOX_DIR ? resolve(process.env.CUTOVER_SANDBOX_DIR) : join(WORK, 'experiments', 'fusion-sandbox')
const FUSION_SCRIPT = join(WORK, 'scripts', 'fusion-dryrun.mjs')

const P = (...xs) => join(...xs)

// .shitai 备份白名单（迁移源 + episodes；绝不含 provider*.json / deepseek.key / token / lease.json）
const ID_BACKUP_FILES = ['identity.json', 'identity.jsonl', 'persona.json', 'self.jsonl', 'narrative.jsonl', 'audit.jsonl', 'episodes.jsonl', 'personality-state.json', 'decay-tick.json', 'sea-scan.json']
const ID_REQUIRED_FILES = ['identity.json', 'identity.jsonl', 'persona.json', 'self.jsonl', 'narrative.jsonl', 'episodes.jsonl']
// fusion-dryrun 原样搬进新根 identity/ 的 6 个文件（episodes.jsonl 是重新生成、不是原样拷贝）
const ID_COPIED_FILES = ['identity.json', 'identity.jsonl', 'persona.json', 'self.jsonl', 'narrative.jsonl', 'audit.jsonl', 'personality-state.json', 'decay-tick.json', 'sea-scan.json']

// 旧根平铺状态白名单（~/.dsh/consciousness-*.json 中属于状态/配置的；不含日志、emovote、密钥）
const OLD_ROOT_WHITELIST = [
  // 迁移会读 / 心脏·情绪线·调参档
  'consciousness-heart.json', 'consciousness-moodline.json', 'consciousness-selfmode.json',
  'consciousness-last-query.json', 'consciousness-pins.json', 'consciousness-bindings.json',
  'consciousness-tuning.json',
  // 旧引擎回滚会用到的个人状态/配置
  'consciousness-user.json', 'consciousness-self.json', 'consciousness-self-draft.json',
  'consciousness-style.json', 'consciousness-style-scan.json', 'consciousness-temperament.json',
  'consciousness-shortvoice.json', 'consciousness-voice.json', 'consciousness-hervoice.json',
  'consciousness-thoughts.json', 'consciousness-thinkgate.json', 'consciousness-thought-shown.json',
  'consciousness-relation.json', 'consciousness-preoccupations.json', 'consciousness-body.json',
  'consciousness-emowords.json', 'consciousness-emohist.json', 'consciousness-synth.json',
  'consciousness-roles.json', 'consciousness-quality.json', 'consciousness-baseline.json',
  'consciousness-banter.json', 'consciousness-replycheck.json', 'consciousness-spoken.json',
  'consciousness-wallet.json', 'consciousness-spend.json', 'consciousness-docs.json',
  'consciousness-docs-told.json', 'consciousness-synonyms.json', 'consciousness-weekly.json',
  // 代码里存在但本机可能尚未创建的（存在则备份）
  'consciousness-damping.json', 'consciousness-live.json', 'consciousness-extend.json',
  'consciousness-writeback.json', 'consciousness-self-notes.json', 'consciousness-spontaneous.json',
  'consciousness-style-cost.json',
]

const DRILL_RE = /^consciousness-(cutover-drill|drill|rehearsal|migrate-rehearsal)(-[A-Za-z0-9._-]+)?$/i
const SENSITIVE_RE = /(^|[\\/])(provider[^\\/]*\.json|deepseek\.key|token|lease\.json)([\\/]|$)/i
const CARD_LABELS = {
  total: '卡总数', alive: '活卡', edges: '边数', rules: '规矩', promises: '承诺',
  needsReview: '待复核', superseded: '旧值（supersededBy）', evidence: '带原话（evidenceRef.file）', auto: '自动写卡',
}
const COUNT_KEYS = ['total', 'alive', 'edges', 'rules', 'promises', 'needsReview', 'superseded', 'evidence', 'auto']

// ─────────────────────────────── 小工具 ───────────────────────────────
const nowIso = () => new Date().toISOString()
const pad2 = (n) => String(n).padStart(2, '0')
function localStamp(d = new Date()) {
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`
}
const shaBuf = (b) => createHash('sha256').update(b).digest('hex')
const shaFile = (p) => shaBuf(readFileSync(p))
const norm = (p) => resolve(String(p))
const lower = (p) => norm(p).toLowerCase()
const samePath = (a, b) => !!a && !!b && lower(a) === lower(b)
function isInside(child, parent) {
  if (!child || !parent) return false
  const rel = relative(norm(parent), norm(child))
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}
function expandHome(p) {
  if (p === '~') return HOME
  if (p.startsWith('~/') || p.startsWith('~\\')) return join(HOME, p.slice(2))
  return p
}
function resolvePath(p, base = WORK) {
  const e = expandHome(String(p))
  return isAbsolute(e) ? resolve(e) : resolve(base, e)
}
function toPosix(p) { return String(p).replace(/\\/g, '/') }
function showPath(p) {
  if (!p) return ''
  const rel = relative(WORK, p)
  return rel && !rel.startsWith('..') && !isAbsolute(rel) ? toPosix(rel) : toPosix(p)
}
const get = (obj, path, fallback = undefined) => {
  let cur = obj
  for (const k of path.split('.')) { if (cur == null) return fallback; cur = cur[k] }
  return cur === undefined ? fallback : cur
}
const sameJson = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
function readJson(p, fallback = null) {
  try { return JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, '')) } catch { return fallback }
}
function sleepSync(ms) { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms) } catch {} }
function freeGB() {
  try { const s = statfsSync('/'); return s ? +(s.bavail * s.bsize / 1073741824).toFixed(1) : null } catch { return null }
}
function walkFiles(dir, base = dir) {
  const out = []
  if (!existsSync(dir)) return out
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, ent.name)
    if (ent.isDirectory()) out.push(...walkFiles(p, base))
    else if (ent.isFile()) out.push({ abs: p, rel: toPosix(relative(base, p)) })
  }
  return out.sort((a, b) => a.rel.localeCompare(b.rel))
}
function scanSensitive(dir) {
  if (!existsSync(dir)) return []
  return walkFiles(dir).map((f) => f.rel).filter((rel) => SENSITIVE_RE.test(rel))
}
function mdEsc(s) { return String(s ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ') }

function retrySync(fn, { attempts = 3, delay = 150 } = {}) {
  let lastErr
  for (let i = 1; i <= attempts; i++) {
    try { return fn(i) } catch (e) {
      lastErr = e
      if (i < attempts) sleepSync(delay)
    }
  }
  throw lastErr
}

// ─────────────────────────────── 计数 / 快照 ───────────────────────────────
function countData(data) {
  const pts = Array.isArray(data?.points) ? data.points : []
  const alive = pts.filter((p) => !p.dead && !p.archived)
  return {
    total: pts.length,
    alive: alive.length,
    edges: Array.isArray(data?.edges) ? data.edges.length : -1,
    rules: alive.filter((p) => p.rule === true).length,
    promises: alive.filter((p) => p.kind === 'promise' || p.promiseWhat).length,
    needsReview: alive.filter((p) => p.needsReview).length,
    superseded: alive.filter((p) => p.supersededBy).length,
    evidence: alive.filter((p) => p.evidenceRef && p.evidenceRef.file).length,
    auto: alive.filter((p) => p.auto === true).length,
    dead: pts.filter((p) => p.dead).length,
    archived: pts.filter((p) => p.archived).length,
    quarantined: pts.filter((p) => p.quarantined).length,
  }
}

function shaRawEntries(entries) {
  // 与 fusion-dryrun.mjs 的 rawBefore 算法一致：sha(f + ':' + sha(f) 按文件名排序后以 \n 连接)
  return shaBuf(Buffer.from(entries.map((e) => `${e.name}:${e.sha256}`).join('\n'), 'utf8'))
}

function rawDirStats(dir) {
  if (!existsSync(dir)) return { dir, exists: false, files: [], fileCount: 0, lines: 0, bytes: 0, sha256: '', who: {} }
  const names = readdirSync(dir).filter((f) => f.endsWith('.jsonl')).sort()
  const files = []
  let lines = 0
  let bytes = 0
  const who = {}
  for (const name of names) {
    const p = join(dir, name)
    const buf = readFileSync(p)
    const sha = shaBuf(buf)
    files.push({ name, sha256: sha, bytes: buf.length })
    bytes += buf.length
    const ls = buf.toString('utf8').replace(/^\uFEFF/, '').trim().split(/\r?\n/).filter(Boolean)
    lines += ls.length
    for (const l of ls) {
      let j
      try { j = JSON.parse(l) } catch { continue }
      const w = String(j.who || j.role || '?')
      who[w] = (who[w] || 0) + 1
    }
  }
  return { dir, exists: true, files, fileCount: names.length, lines, bytes, sha256: shaRawEntries(files), who }
}

function identityStats(dir) {
  const files = {}
  const missing = []
  const bufLines = (b) => b.toString('utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter((x) => x.trim().length > 0).length
  for (const name of ID_BACKUP_FILES) {
    const p = join(dir, name)
    if (existsSync(p)) {
      const b = readFileSync(p)
      // sha 与行数用同一份 buffer 计算，避免宿主写入导致「sha 是旧版、行数是新版」的撕裂快照
      files[name] = { sha256: shaBuf(b), bytes: b.length, lines: bufLines(b) }
    } else {
      missing.push(name)
      files[name] = null
    }
  }
  const id = readJson(join(dir, 'identity.json'), {}) || {}
  const persona = readJson(join(dir, 'persona.json'), {}) || {}
  return {
    dir,
    files,
    missing,
    version: Number.isFinite(Number(id.version)) ? Number(id.version) : null,
    name: id.name ?? null,
    relationship: id.relationship ?? null,
    address: get(id, 'tone.address', null),
    boundaries: Array.isArray(id.boundaries) ? id.boundaries.length : null,
    historyLines: files['identity.jsonl']?.lines ?? null,
    selfLines: files['self.jsonl']?.lines ?? null,
    narrativeLines: files['narrative.jsonl']?.lines ?? null,
    auditLines: files['audit.jsonl']?.lines ?? null,
    episodesLines: files['episodes.jsonl']?.lines ?? null,
    personaChars: String(persona.text ?? '').length,
  }
}

function oldRootStats() {
  const files = {}
  const missing = []
  for (const name of OLD_ROOT_WHITELIST) {
    const p = join(DSH_DIR, name)
    if (existsSync(p)) {
      const b = readFileSync(p)
      files[name] = { sha256: shaBuf(b), bytes: b.length }
    } else {
      missing.push(name)
    }
  }
  return { dir: DSH_DIR, files, missing }
}

function bindingsStats() {
  const p = join(DSH_DIR, 'consciousness-bindings.json')
  if (!existsSync(p)) return { exists: false, path: p, sha256: null, total: 0, mainCount: 0 }
  const buf = readFileSync(p)
  let j = null
  try { j = JSON.parse(buf.toString('utf8').replace(/^\uFEFF/, '')) } catch {}
  const bySid = j && typeof j.bySid === 'object' && j.bySid ? j.bySid : {}
  const entries = Object.values(bySid)
  const mainCount = entries.filter((v) => String((v && v.sea) || 'main') === 'main').length
  return { exists: true, path: p, sha256: shaBuf(buf), total: entries.length, mainCount }
}

function snapshotLive(label) {
  return retrySync(() => {
    const dataPath = LIVE_DATA
    const dataBuf = readFileSync(dataPath)
    let data = null
    let parseError = ''
    try { data = JSON.parse(dataBuf.toString('utf8').replace(/^\uFEFF/, '')) } catch (e) { parseError = String(e?.message || e) }
    return {
      label,
      at: nowIso(),
      data: { path: dataPath, sha256: shaBuf(dataBuf), bytes: dataBuf.length, counts: data ? countData(data) : null, parseError },
      raw: rawDirStats(LIVE_RAW),
      identity: identityStats(IDENTITY_DIR),
      oldRoot: oldRootStats(),
      bindings: bindingsStats(),
    }
  }, { attempts: 4, delay: 200 })
}

// 从备份目录还原出快照形状，用于「备份 == 迁移源」校验
function snapshotFromBackup(backup) {
  const dir = backup.dir
  const dataBuf = readFileSync(join(dir, 'live', 'data.json'))
  let data = null
  let parseError = ''
  try { data = JSON.parse(dataBuf.toString('utf8').replace(/^\uFEFF/, '')) } catch (e) { parseError = String(e?.message || e) }
  const oldRoot = { dir: join(dir, 'old-root'), files: {}, missing: [] }
  for (const name of OLD_ROOT_WHITELIST) {
    const p = join(dir, 'old-root', name)
    if (existsSync(p)) {
      const b = readFileSync(p)
      oldRoot.files[name] = { sha256: shaBuf(b), bytes: b.length }
    } else {
      oldRoot.missing.push(name)
    }
  }
  return {
    label: 'backup',
    at: backup.createdAt,
    data: { path: join(dir, 'live', 'data.json'), sha256: shaBuf(dataBuf), bytes: dataBuf.length, counts: data ? countData(data) : null, parseError },
    raw: rawDirStats(join(dir, 'live', 'raw')),
    identity: identityStats(join(dir, 'identity')),
    oldRoot,
  }
}
const snapshotComparable = (s) => ({
  data: s.data.sha256,
  raw: s.raw.sha256,
  identity: Object.fromEntries(ID_BACKUP_FILES.map((n) => [n, s.identity.files[n]?.sha256 || null])),
  oldRoot: Object.fromEntries(OLD_ROOT_WHITELIST.map((n) => [n, s.oldRoot.files[n]?.sha256 || null])),
})

function diffSnapshots(a, b) {
  const changed = { data: [], raw: [], identity: [], oldRoot: [] }
  if (a.data.sha256 !== b.data.sha256) changed.data.push({ file: 'data.json', before: a.data.sha256, after: b.data.sha256, bytesBefore: a.data.bytes, bytesAfter: b.data.bytes })
  const am = new Map(a.raw.files.map((f) => [f.name, f]))
  const bm = new Map(b.raw.files.map((f) => [f.name, f]))
  for (const [name, af] of am) {
    const bf = bm.get(name)
    if (!bf) changed.raw.push({ file: name, kind: 'removed', before: af.sha256, bytesBefore: af.bytes })
    else if (af.sha256 !== bf.sha256) changed.raw.push({ file: name, kind: 'changed', before: af.sha256, after: bf.sha256, bytesBefore: af.bytes, bytesAfter: bf.bytes })
  }
  for (const [name, bf] of bm) if (!am.has(name)) changed.raw.push({ file: name, kind: 'added', after: bf.sha256, bytesAfter: bf.bytes })
  for (const name of ID_BACKUP_FILES) {
    const x = a.identity.files[name]?.sha256 || null
    const y = b.identity.files[name]?.sha256 || null
    if (x !== y) changed.identity.push({ file: name, before: x, after: y })
  }
  for (const name of OLD_ROOT_WHITELIST) {
    const x = a.oldRoot.files[name]?.sha256 || null
    const y = b.oldRoot.files[name]?.sha256 || null
    if (x !== y) changed.oldRoot.push({ file: name, before: x, after: y })
  }
  const total = changed.data.length + changed.raw.length + changed.identity.length + changed.oldRoot.length
  return { frozen: total === 0, total, changed }
}

function rawAppendOnlyCheck(earlier, later) {
  const issues = []
  const lm = new Map(later.raw.files.map((f) => [f.name, f]))
  for (const af of earlier.raw.files) {
    const bf = lm.get(af.name)
    if (!bf) { issues.push({ file: af.name, reason: 'disappeared' }); continue }
    if (af.bytes > bf.bytes) { issues.push({ file: af.name, reason: 'shrank' }); continue }
    if (af.sha256 !== bf.sha256) {
      try {
        const ab = readFileSync(join(LIVE_RAW, af.name))
        const bb = readFileSync(join(LIVE_RAW, bf.name))
        if (!(bb.length >= ab.length && bb.subarray(0, ab.length).equals(ab))) issues.push({ file: af.name, reason: 'not-prefix' })
      } catch (e) { issues.push({ file: af.name, reason: 'read-error:' + String(e?.message || e) }) }
    }
  }
  const added = later.raw.files.filter((f) => !earlier.raw.files.some((x) => x.name === f.name)).map((f) => f.name)
  return { ok: issues.length === 0, issues, added }
}

function rawPrefixConsistent(targetRawDir, liveRawDir, targetRaw, liveRaw) {
  const liveByName = new Map(liveRaw.files.map((f) => [f.name, f]))
  const problems = []
  const prefixFiles = []
  for (const tf of targetRaw.files) {
    const lf = liveByName.get(tf.name)
    if (!lf) { problems.push({ file: tf.name, reason: '目标有 live-after 没有的文件' }); continue }
    if (lf.sha256 === tf.sha256) continue
    if (tf.bytes > lf.bytes) { problems.push({ file: tf.name, reason: '目标字节数大于 live-after' }); continue }
    try {
      const tb = readFileSync(join(targetRawDir, tf.name))
      const lb = readFileSync(join(liveRawDir, lf.name))
      if (lb.length >= tb.length && lb.subarray(0, tb.length).equals(tb)) prefixFiles.push(tf.name)
      else problems.push({ file: tf.name, reason: '目标不是 live-after 的前缀' })
    } catch (e) { problems.push({ file: tf.name, reason: '读取失败 ' + String(e?.message || e) }) }
  }
  const missingInTarget = liveRaw.files.filter((lf) => !targetRaw.files.some((tf) => tf.name === lf.name)).map((f) => f.name)
  return { ok: problems.length === 0, problems, prefixFiles, missingInTarget }
}

// ─────────────────────────────── 上下文 ───────────────────────────────
function gatherContext() {
  const pidFile = join(IDENTITY_DIR, 'shitai.pid')
  let daemon = { pidFile, pid: null, alive: false, checkError: null }
  if (existsSync(pidFile)) {
    const raw = readFileSync(pidFile, 'utf8').trim()
    const pid = Number(raw)
    if (Number.isInteger(pid) && pid > 0) {
      try { process.kill(pid, 0); daemon = { pidFile, pid, alive: true, checkError: null } }
      catch (e) {
        if (e && e.code === 'EPERM') daemon = { pidFile, pid, alive: true, checkError: 'EPERM' }
        else daemon = { pidFile, pid, alive: false, checkError: String(e?.code || e?.message || e) }
      }
    } else daemon = { pidFile, pid: raw || null, alive: false, checkError: 'pid 非法' }
  }
  const cutoverState = readJson(join(BASELINE_DIR, 'cutover-state.json'), null)
  const preflight = readJson(join(BASELINE_DIR, 'cutover-preflight.json'), null)
  const l1 = readJson(join(WORK, 'experiments', 'l1-guard', 'last.json'), null)
  const l1Summary = l1 ? {
    mode: l1.mode, status: l1.status, startedAt: l1.startedAt, finishedAt: l1.finishedAt,
    durationMs: l1.durationMs, failures: (l1.failures || []).length, warnings: (l1.warnings || []).length,
    pass: l1.pass === true,
  } : null
  // 最新一轮 l1-full-*.log 及其 exit 留档（只记录，不当作本次门禁）
  let l1Latest = null
  try {
    const logs = existsSync(BASELINE_DIR)
      ? readdirSync(BASELINE_DIR).filter((f) => /^l1-full-.*\.log$/.test(f))
        .map((f) => ({ name: f, mtimeMs: statSync(join(BASELINE_DIR, f)).mtimeMs }))
        .sort((a, b) => b.mtimeMs - a.mtimeMs)
      : []
    if (logs[0]) {
      const exitFile = logs[0].name.replace(/\.log$/, '.exit.txt')
      const exitPath = join(BASELINE_DIR, exitFile)
      l1Latest = {
        log: logs[0].name, logAt: new Date(logs[0].mtimeMs).toISOString(),
        exitFile, exitExists: existsSync(exitPath),
        exit: existsSync(exitPath) ? readFileSync(exitPath, 'utf8').trim() : null,
      }
    }
  } catch {}
  const preflightSummary = preflight ? {
    generatedAt: preflight.generatedAt, gatesOk: preflight.gatesOk, paused: preflight.paused,
    userNod: preflight.userNod, cutAllowed: preflight.cutAllowed,
    failed: (preflight.checks || []).filter((c) => c.ok === false).map((c) => c.name),
  } : null
  return {
    daemon,
    cutoverState: cutoverState ? { paused: cutoverState.paused, userNod: cutoverState.userNod, note: cutoverState.note, updatedAt: cutoverState.updatedAt } : null,
    preflight: preflightSummary,
    l1: l1Summary,
    l1Latest,
    dshWriter: process.env.DSH_WRITER ? String(process.env.DSH_WRITER) : null,
    freeGB: freeGB(),
    oldRootWhitelistCount: OLD_ROOT_WHITELIST.length,
  }
}

function printStopWriteNotice(ctx) {
  console.log('')
  console.log('=== 停写提示（只读；脚本不会停任何进程）===')
  console.log('- 切窗前请停旧写入方：旧插件/自动提取、旧识胎进程、decayTick/autoSea；确认最后一笔 raw 已落盘。')
  if (ctx.daemon?.alive) console.log(`- ~/.shitai/shitai.pid = ${ctx.daemon.pid}，进程当前仍在运行；切窗前先停。`)
  else if (ctx.daemon?.pid) console.log(`- ~/.shitai/shitai.pid = ${ctx.daemon.pid}，进程当前不在运行。`)
  else console.log('- 未发现 ~/.shitai/shitai.pid。')
  if (ctx.cutoverState) console.log(`- cutover-state.json：paused=${ctx.cutoverState.paused} userNod=${ctx.cutoverState.userNod}（${ctx.cutoverState.note || ''}）`)
  if (ctx.dshWriter) console.log(`- 环境变量 DSH_WRITER=${ctx.dshWriter}（若为 py，该路仍写旧根）`)
  console.log('')
}

// ─────────────────────────────── 备份 ───────────────────────────────
function fingerprint(p) {
  const st = statSync(p)
  const b = readFileSync(p)
  return { sha256: shaBuf(b), bytes: st.size, mtimeMs: st.mtimeMs }
}

// 复制单文件并读回验 sha；若源在复制期间变了就重试
function copyStable(src, dest) {
  mkdirSync(dirname(dest), { recursive: true })
  let last = null
  let lastErr = null
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const before = fingerprint(src)
      copyFileSync(src, dest)
      const destSha = shaFile(dest)
      const after = fingerprint(src)
      const stable = before.sha256 === destSha && after.sha256 === destSha
      last = { sha256: destSha, bytes: after.bytes, sourceMtimeMs: after.mtimeMs, attempts: attempt, stable, sourceChangedDuringCopy: !stable }
      if (stable) break
    } catch (e) {
      lastErr = e
    }
    if (attempt < 3) sleepSync(120)
  }
  if (!last) throw lastErr || new Error('复制失败：' + src)
  if (!last.stable) {
    // 最后再确认一次：备份内容仍等于源文件当前内容（不一致则报错，不能拿混合快照）
    try {
      const nowSha = shaFile(src)
      if (nowSha !== last.sha256) {
        last.verifyError = `源在复制期间持续变化（备份 ${last.sha256.slice(0, 12)} ≠ 当前 ${nowSha.slice(0, 12)}）`
      }
    } catch (e) { last.verifyError = String(e?.message || e) }
  }
  return last
}

function buildBackupPlan(snap, target, mode) {
  const plan = { files: [], missing: { identity: [], oldRoot: [] }, totals: { files: 0, bytes: 0 }, targetPre: [] }
  const push = (kind, rel, source, sha256, bytes) => plan.files.push({ kind, rel, source, sha256, bytes })
  push('live-data', 'data.json', LIVE_DATA, snap.data.sha256, snap.data.bytes)
  for (const f of snap.raw.files) push('live-raw', `raw/${f.name}`, join(LIVE_RAW, f.name), f.sha256, f.bytes)
  for (const name of ID_BACKUP_FILES) {
    const f = snap.identity.files[name]
    if (f) push('identity', name, join(IDENTITY_DIR, name), f.sha256, f.bytes)
    else plan.missing.identity.push(name)
  }
  for (const name of OLD_ROOT_WHITELIST) {
    const f = snap.oldRoot.files[name]
    if (f) push('old-root', name, join(DSH_DIR, name), f.sha256, f.bytes)
    else plan.missing.oldRoot.push(name)
  }
  if (existsSync(target)) {
    for (const f of walkFiles(target)) {
      const st = statSync(f.abs)
      push('target-pre', f.rel, f.abs, shaFile(f.abs), st.size)
      plan.targetPre.push(f.rel)
    }
  }
  plan.totals.files = plan.files.length
  plan.totals.bytes = plan.files.reduce((s, f) => s + f.bytes, 0)
  return plan
}

function backupLive(backupDir, target, mode) {
  const backup = {
    schemaVersion: 1,
    createdAt: nowIso(),
    dir: backupDir,
    files: [],
    missing: { identity: [], oldRoot: [] },
    targetPre: [],
    checks: {},
    readback: null,
    snapshot: null,
  }
  mkdirSync(P(backupDir, 'live'), { recursive: true })
  mkdirSync(P(backupDir, 'identity'), { recursive: true })
  mkdirSync(P(backupDir, 'old-root'), { recursive: true })
  const add = (kind, rel, source, dest) => {
    const r = copyStable(source, dest)
    const entry = {
      kind, rel, source, backup: dest, sha256: r.sha256, bytes: r.bytes,
      sourceMtimeMs: r.sourceMtimeMs, attempts: r.attempts, stable: r.stable === true,
    }
    if (r.verifyError) entry.verifyError = r.verifyError
    if (!r.stable) entry.sourceChangedDuringCopy = true
    backup.files.push(entry)
    return entry
  }
  // 1) live data
  add('live-data', 'data.json', LIVE_DATA, P(backupDir, 'live', 'data.json'))
  // 2) live raw（只含 *.jsonl）
  const rawNames = existsSync(LIVE_RAW) ? readdirSync(LIVE_RAW).filter((f) => f.endsWith('.jsonl')).sort() : []
  for (const name of rawNames) add('live-raw', `raw/${name}`, join(LIVE_RAW, name), P(backupDir, 'live', 'raw', name))
  // 3) .shitai 身份白名单
  for (const name of ID_BACKUP_FILES) {
    const src = join(IDENTITY_DIR, name)
    if (existsSync(src)) add('identity', name, src, P(backupDir, 'identity', name))
    else backup.missing.identity.push(name)
  }
  // 4) 旧根状态白名单
  for (const name of OLD_ROOT_WHITELIST) {
    const src = join(DSH_DIR, name)
    if (existsSync(src)) add('old-root', name, src, P(backupDir, 'old-root', name))
    else backup.missing.oldRoot.push(name)
  }
  // 5) 目标预存（正式模式下 REPLACE 会清空目标，先备份）
  if (existsSync(target)) {
    for (const f of walkFiles(target)) {
      add('target-pre', f.rel, f.abs, P(backupDir, 'target-pre', f.rel))
      backup.targetPre.push(f.rel)
    }
  }
  // 读回验 sha（独立再读一次备份文件）
  const mismatches = []
  let readbackBytes = 0
  for (const f of backup.files) {
    try {
      const sha = shaFile(f.backup)
      readbackBytes += statSync(f.backup).size
      if (sha !== f.sha256) mismatches.push({ kind: f.kind, rel: f.rel, expected: f.sha256, actual: sha })
    } catch (e) {
      mismatches.push({ kind: f.kind, rel: f.rel, error: String(e?.message || e) })
    }
  }
  const sensitive = scanSensitive(backupDir)
  backup.readback = {
    ok: mismatches.length === 0,
    files: backup.files.length,
    bytes: readbackBytes,
    mismatches,
    sensitive,
    checkedAt: nowIso(),
  }
  backup.checks = {
    dataCopied: backup.files.some((f) => f.kind === 'live-data'),
    rawFiles: backup.files.filter((f) => f.kind === 'live-raw').length,
    identityFiles: backup.files.filter((f) => f.kind === 'identity').length,
    identityComplete: ID_REQUIRED_FILES.every((n) => backup.files.some((f) => f.kind === 'identity' && f.rel === n)),
    oldRootFiles: backup.files.filter((f) => f.kind === 'old-root').length,
    oldRootWhitelistSize: OLD_ROOT_WHITELIST.length,
    targetPreFiles: backup.files.filter((f) => f.kind === 'target-pre').length,
    unstableFiles: backup.files.filter((f) => f.stable === false).map((f) => `${f.kind}:${f.rel}`),
    sensitiveInBackup: sensitive,
  }
  // 从备份副本重建快照（用于备份 == 迁移源）
  backup.snapshot = snapshotFromBackup(backup)
  return backup
}

// ─────────────────────────────── 迁移 ───────────────────────────────
function fusionOutDir(target) {
  return samePath(target, NEW_ROOT) ? P(SANDBOX_DIR, 'migrate-prod') : P(SANDBOX_DIR, 'migrate-rehearsal')
}

function runFusionOnce(target, attemptStartMs) {
  const startedAt = Date.now()
  const outDir = fusionOutDir(target)
  const env = {
    ...process.env,
    FUSION_MIGRATE_ROOT: target,
    FUSION_MIGRATE_APPLY: '1',
    FUSION_MIGRATE_REPLACE: '1',
    // 显式把报告目录交给 fusion-dryrun：默认与旧版相同；演练/测试可用 CUTOVER_SANDBOX_DIR 把报告也收进临时目录。
    FUSION_MIGRATE_OUT: outDir,
  }
  let res
  try {
    res = spawnSync(process.execPath, [FUSION_SCRIPT], {
      cwd: WORK, env, encoding: 'utf8', timeout: 10 * 60 * 1000, maxBuffer: 64 * 1024 * 1024,
    })
  } catch (e) {
    const outDir0 = outDir
    return {
      ok: false, exitCode: null, signal: null, error: String(e?.message || e), durationMs: Date.now() - startedAt,
      outDir: outDir0, reportPath: null, reportFresh: false, report: null, manifestPath: null, manifest: null,
      stdoutTail: '', stderrTail: '',
    }
  }
  const durationMs = Date.now() - startedAt
  const reportPath = P(outDir, 'migrate-report.json')
  let report = readJson(reportPath, null)
  // 防止读到上一轮遗留报告：generatedAt / 文件 mtime 必须晚于本次启动
  if (report) {
    const gen = Date.parse(report.generatedAt || '')
    let mtime = 0
    try { mtime = statSync(reportPath).mtimeMs } catch {}
    const fresh = (Number.isFinite(gen) && gen >= attemptStartMs - 2000) || mtime >= attemptStartMs - 2000
    if (!fresh) report = null
  }
  const manifestPath = P(target, 'manifest.json')
  let manifest = readJson(manifestPath, null)
  if (manifest) {
    let mtime = 0
    try { mtime = statSync(manifestPath).mtimeMs } catch {}
    if (mtime < attemptStartMs - 2000) manifest = null
  }
  const stdout = String(res.stdout || '')
  const stderr = String(res.stderr || '')
  return {
    ok: res.status === 0 && !!report && report.pass === true,
    exitCode: res.status,
    signal: res.signal || null,
    durationMs,
    outDir,
    reportPath: existsSync(reportPath) ? reportPath : null,
    reportFresh: !!report,
    report,
    manifestPath: existsSync(manifestPath) ? manifestPath : null,
    manifest,
    stdoutTail: stdout.slice(-3000),
    stderrTail: stderr.slice(-3000),
    error: res.error ? String(res.error?.message || res.error) : null,
  }
}

function fusionDriftFailure(rr) {
  if (!rr) return false
  if (rr.ok) return false
  const assertions = rr.report?.assertions || []
  const copyBad = assertions.some((a) => a.name === 'copy_integrity' && a.ok === false)
  const frozenBad = rr.report?.liveFrozenGate?.ok === false
  return copyBad || frozenBad
}

// ─────────────────────────────── 目标检查 ───────────────────────────────
function inspectTarget(target) {
  const dataPath = P(target, 'seas', 'main', 'data.json')
  const rawDir = P(target, 'seas', 'main', 'raw')
  const dataExists = existsSync(dataPath)
  let data = null
  let parseError = ''
  if (dataExists) {
    try { data = JSON.parse(readFileSync(dataPath, 'utf8').replace(/^\uFEFF/, '')) } catch (e) { parseError = String(e?.message || e) }
  }
  const identity = identityStats(P(target, 'identity'))
  const raw = rawDirStats(rawDir)
  const stateDir = P(target, 'state')
  const stateFiles = existsSync(stateDir) ? readdirSync(stateDir).sort() : []
  const bindings = readJson(P(stateDir, 'bindings.json'), null)
  const bindingsBySid = bindings && bindings.bySid && typeof bindings.bySid === 'object' && !Array.isArray(bindings.bySid) ? bindings.bySid : null
  const bindingsCount = bindingsBySid ? Object.keys(bindingsBySid).length : null
  // 多海：main 窗口数只看 sea=main/未写 sea 的条目；总窗口数另存 bindingsCount（旧消费方读总数不变）
  const bindingsMainCount = bindingsBySid ? Object.values(bindingsBySid).filter((v) => String((v && v.sea) || 'main') === 'main').length : null
  const manifest = readJson(P(target, 'manifest.json'), null)
  const structure = {
    data: dataExists,
    rawDir: existsSync(rawDir),
    identityJson: existsSync(P(target, 'identity', 'identity.json')),
    persona: existsSync(P(target, 'identity', 'persona.json')),
    episodes: existsSync(P(target, 'identity', 'episodes.jsonl')),
    manifest: existsSync(P(target, 'manifest.json')),
    ledger: existsSync(P(target, 'ledger')),
    opsTurns: existsSync(P(target, 'ops', 'turns')),
    state: existsSync(stateDir),
    bindings: existsSync(P(stateDir, 'bindings.json')),
  }
  const sensitive = scanSensitive(target)
  return {
    path: target,
    dataExists,
    dataSha256: dataExists ? shaFile(dataPath) : null,
    dataBytes: dataExists ? statSync(dataPath).size : 0,
    parseError,
    counts: data ? countData(data) : null,
    raw,
    identity,
    stateFiles,
    bindingsCount,
    bindingsMainCount,
    bindingsBySid,
    manifest,
    manifestPath: existsSync(P(target, 'manifest.json')) ? P(target, 'manifest.json') : null,
    structure,
    sensitive,
  }
}

// ─────────────────────────────── 对账 ───────────────────────────────
function reconcileAll({ target, snapshots, mode, rawPrefix, rawAppend }) {
  const { before, beforeMigration, after } = snapshots
  const snaps = { before, beforeMigration, after }
  const snapsCounts = {
    before: before.data.counts || {},
    beforeMigration: beforeMigration.data.counts || {},
    after: after.data.counts || {},
  }
  const rows = []
  const pushRow = (key, label, targetVal, getter, { rawKey = false } = {}) => {
    const vals = {}
    for (const [k, s] of Object.entries(snaps)) vals[k] = getter(s)
    const matches = {}
    for (const [k, v] of Object.entries(vals)) matches[k] = sameJson(v, targetVal)
    let ok
    let note = ''
    if (mode === 'go') {
      ok = matches.after === true && matches.beforeMigration === true
    } else {
      ok = matches.before === true || matches.beforeMigration === true || matches.after === true
    }
    if (!ok && rawKey && mode !== 'go' && rawPrefix?.ok) {
      ok = true
      note = '搬运期间 live raw 追加；目标 raw 是 live-after 的一致前缀'
    }
    rows.push({ key, label, target: targetVal ?? null, before: vals.before ?? null, beforeMigration: vals.beforeMigration ?? null, after: vals.after ?? null, matches, ok, note })
  }
  const tc = target.counts || {}
  for (const k of COUNT_KEYS) pushRow('cards.' + k, CARD_LABELS[k], tc[k], (s) => s.data.counts?.[k])
  pushRow('data.sha256', 'data.json sha256', target.dataSha256, (s) => s.data.sha256)
  // raw
  pushRow('raw.files', 'raw 文件数', target.raw.fileCount, (s) => s.raw.fileCount, { rawKey: true })
  pushRow('raw.lines', 'raw 行数', target.raw.lines, (s) => s.raw.lines, { rawKey: true })
  pushRow('raw.bytes', 'raw 字节数', target.raw.bytes, (s) => s.raw.bytes, { rawKey: true })
  pushRow('raw.sha256', 'raw 合并 sha256', target.raw.sha256, (s) => s.raw.sha256, { rawKey: true })
  // 身份版本与身份档字段
  pushRow('identity.version', '身份版本', target.identity.version, (s) => s.identity.version)
  pushRow('identity.name', '身份 name', target.identity.name, (s) => s.identity.name)
  pushRow('identity.relationship', '身份 relationship', target.identity.relationship, (s) => s.identity.relationship)
  pushRow('identity.address', '身份 tone.address', target.identity.address, (s) => s.identity.address)
  pushRow('identity.boundaries', '身份 boundaries 条数', target.identity.boundaries, (s) => s.identity.boundaries)
  for (const name of ID_COPIED_FILES) {
    pushRow('identity.file.' + name, 'identity/' + name, target.identity.files[name]?.sha256 || null, (s) => s.identity.files[name]?.sha256 || null)
  }
  pushRow('identity.episodesLines', 'identity/episodes.jsonl 行数（目标生成 vs 源）', target.identity.episodesLines, (s) => s.identity.episodesLines)
  // 窗口绑定
  const bindingsSource = before.bindings?.exists || false
  if (bindingsSource) {
    pushRow('bindings.mainWindows', '绑定窗口数（main）', target.bindingsMainCount, (s) => s.bindings?.mainCount ?? 0)
  }
  const byKey = Object.fromEntries(rows.map((r) => [r.key, r]))
  const groupOk = (keys) => keys.every((k) => byKey[k]?.ok === true)
  const assertions = []
  const add = (name, ok, detail, hard = true) => assertions.push({ name, ok: !!ok, detail, hard })
  add('reconcile_cards', groupOk(['cards.total', 'cards.alive']), `卡总数 ${byKey['cards.total']?.target}（live 前 ${byKey['cards.total']?.before} / 后 ${byKey['cards.total']?.after}）；活卡 ${byKey['cards.alive']?.target}（live 前 ${byKey['cards.alive']?.before} / 后 ${byKey['cards.alive']?.after}）`)
  add('reconcile_data_sha', groupOk(['data.sha256']), `data.json sha ${String(target.dataSha256 || '').slice(0, 16)}… 与源一致（live 前 ${String(byKey['data.sha256']?.before || '').slice(0, 16)}… / 后 ${String(byKey['data.sha256']?.after || '').slice(0, 16)}…）`)
  add('reconcile_edges', groupOk(['cards.edges']), `边 ${byKey['cards.edges']?.target}（live 前 ${byKey['cards.edges']?.before} / 后 ${byKey['cards.edges']?.after}）`)
  add('reconcile_evidence_with_original', groupOk(['cards.evidence']), `带原话 ${byKey['cards.evidence']?.target}（live 前 ${byKey['cards.evidence']?.before} / 后 ${byKey['cards.evidence']?.after}）`)
  add('reconcile_needs_review', groupOk(['cards.needsReview']), `待复核 ${byKey['cards.needsReview']?.target}（live 前 ${byKey['cards.needsReview']?.before} / 后 ${byKey['cards.needsReview']?.after}）`)
  add('reconcile_superseded', groupOk(['cards.superseded']), `旧值 ${byKey['cards.superseded']?.target}（live 前 ${byKey['cards.superseded']?.before} / 后 ${byKey['cards.superseded']?.after}）`)
  add('reconcile_rules_promises', groupOk(['cards.rules', 'cards.promises']), `规矩 ${byKey['cards.rules']?.target}（live 前 ${byKey['cards.rules']?.before} / 后 ${byKey['cards.rules']?.after}）；承诺 ${byKey['cards.promises']?.target}（live 前 ${byKey['cards.promises']?.before} / 后 ${byKey['cards.promises']?.after}）`)
  const rawGroupOk = groupOk(['raw.files', 'raw.lines', 'raw.bytes', 'raw.sha256'])
  const rawDetail = `目标 ${target.raw.fileCount} 文件 / ${target.raw.lines} 行 / ${target.raw.bytes} 字节 / sha ${String(target.raw.sha256).slice(0, 12)}…；live 前 ${before.raw.fileCount}/${before.raw.lines}/${before.raw.bytes}，后 ${after.raw.fileCount}/${after.raw.lines}/${after.raw.bytes}${rawPrefix?.prefixFiles?.length ? '；raw 前缀一致（搬运期间追加）' : ''}`
  add('reconcile_raw', rawGroupOk, rawDetail)
  add('reconcile_identity_version', groupOk(['identity.version', 'identity.name', 'identity.relationship', 'identity.address', 'identity.boundaries']), `身份 v${target.identity.version} name=${target.identity.name} relationship=${target.identity.relationship} address=${target.identity.address} 边界=${target.identity.boundaries}（live 前 v${before.identity.version} / 后 v${after.identity.version}）`)
  add('reconcile_identity_files', groupOk(ID_COPIED_FILES.map((n) => 'identity.file.' + n)), `identity 原样拷贝 ${ID_COPIED_FILES.length} 文件 sha 与源一致（identity.json/identity.jsonl/persona.json/self.jsonl/narrative.jsonl/audit.jsonl/personality-state.json/decay-tick.json/sea-scan.json）`)
  add('reconcile_episodes', groupOk(['identity.episodesLines']), `目标 episodes ${target.identity.episodesLines} 行（源 episodes ${before.identity.episodesLines} / 后 ${after.identity.episodesLines} 行；生成映射见迁移报告）`)
  if (bindingsSource) add('reconcile_bindings', groupOk(['bindings.mainWindows']), `目标 state/bindings.json ${target.bindingsCount} 窗口；旧绑定 main 窗口 ${before.bindings.mainCount}（总 ${before.bindings.total}）`)
  return { rows, assertions, byKey }
}

// 多海 / 每海独立胎 / pins 对齐核对（读 fusion-dryrun 报告 + 目标 + 旧根只读）：
// 与 lib/fusion-bootstrap.js 的 autoBootstrap 同语义：main 拿旧全局胎；非 main 只迁本海胎或空白中性胎；
// 旧全局 pins + 旧 main pins 合并到新根 pins.json；非 main 只拿自己的 pins。
function multiSeaAlignment(fusionReport, target) {
  const problems = []
  const records = Array.isArray(fusionReport?.seas_migrated) ? fusionReport.seas_migrated : []
  if (!records.length) problems.push('fusion 报告缺 seas_migrated')
  const oldGlobalId = readJson(P(IDENTITY_DIR, 'identity.json'), {}) || {}
  const oldGlobalName = oldGlobalId.name
  for (const r of records) {
    const isMain = r.sea === 'main'
    const src = r.identity?.source
    const dir = isMain ? P(target, 'identity') : P(target, 'seas', r.sea, 'identity')
    if (!existsSync(P(dir, 'identity.json'))) { problems.push(`${r.sea} 目标缺胎 identity.json`); continue }
    if (!isMain && src === 'global') problems.push(`${r.sea} 非 main 却克隆了旧全局胎`)
    if (!isMain && src !== 'own' && src !== 'blank') problems.push(`${r.sea} 胎来源=${src}（应为 own/blank）`)
    if (isMain && src !== 'global' && src !== 'blank') problems.push(`main 胎来源=${src}（应为 global/blank）`)
    const idName = (readJson(P(dir, 'identity.json'), {}) || {}).name
    if (!isMain && src === 'blank') {
      const metaName = String(r.meta?.name || r.sea)
      if (idName !== metaName) problems.push(`${r.sea} 空白胎名=${idName}≠${metaName}`)
      if (String((readJson(P(dir, 'persona.json'), {}) || {}).text || '') !== '') problems.push(`${r.sea} 空白胎 persona 非空`)
      try { if (readFileSync(P(dir, 'episodes.jsonl'), 'utf8').trim()) problems.push(`${r.sea} 空白胎 episodes 非空`) } catch {}
    }
    if (!isMain && src === 'own') {
      const ownDir = P(OLD_SEAS, r.sea, 'identity')
      for (const f of ['identity.json', 'persona.json', 'self.jsonl']) {
        if (existsSync(P(ownDir, f)) && existsSync(P(dir, f)) && shaFile(P(dir, f)) !== shaFile(P(ownDir, f))) problems.push(`${r.sea} 本海胎 ${f} 与旧根不一致`)
      }
    }
    // 非 main 胎名与旧全局胎同名 → 只有本海胎自己本来就叫这名字才允许
    if (!isMain && oldGlobalName && idName === oldGlobalName) {
      const ownIdFile = P(OLD_SEAS, r.sea, 'identity', 'identity.json')
      const ownName = existsSync(ownIdFile) ? (readJson(ownIdFile, {}) || {}).name : null
      if (ownName !== oldGlobalName) problems.push(`${r.sea} 胎名与旧全局胎同名，疑似串库`)
    }
  }
  const pinPlan = fusionReport?.pins
  if (pinPlan) {
    if (pinPlan.rootFile) {
      const rp = readJson(P(target, 'pins.json'), null)
      if (!rp) problems.push('目标缺 pins.json')
      else {
        const ids = (rp.pins || []).map((x) => Number(x && x.id)).filter(Number.isFinite).sort((a, b) => a - b)
        const exp = (pinPlan.mergedIds || []).map(Number).filter(Number.isFinite).sort((a, b) => a - b)
        if (JSON.stringify(ids) !== JSON.stringify(exp)) problems.push(`目标 pins id=${JSON.stringify(ids)}≠合并期望 ${JSON.stringify(exp)}`)
      }
    }
    for (const sea of Object.keys(pinPlan.perSea || {})) {
      if (!existsSync(P(target, 'seas', sea, 'pins.json'))) problems.push(`${sea} 缺本海 pins.json`)
    }
    for (const r of records) {
      if (r.sea !== 'main' && !(pinPlan.perSea || {})[r.sea] && existsSync(P(target, 'seas', r.sea, 'pins.json'))) problems.push(`${r.sea} 不该有 pins.json（串了全局/main pins）`)
    }
  } else if (records.length) problems.push('fusion 报告缺 pins 计划（可能仍在用旧的全局胎克隆语义）')
  // 绑定：迁入窗口按海计数应与目标 state/bindings.json 一致
  const keptCounts = fusionReport?.manifest?.bindings?.keptSeaCounts || {}
  const bySid = (readJson(P(target, 'state', 'bindings.json'), null) || {}).bySid || {}
  const targetCounts = {}
  for (const v of Object.values(bySid)) { const s = String((v && v.sea) || 'main'); targetCounts[s] = (targetCounts[s] || 0) + 1 }
  for (const [sea, n] of Object.entries(keptCounts)) if ((targetCounts[sea] || 0) !== n) problems.push(`${sea} 绑定窗口 ${targetCounts[sea] || 0}≠迁入 ${n}`)
  return { ok: problems.length === 0, problems, records: records.length }
}

// ─────────────────────────────── 回滚恢复演练 ───────────────────────────────
function restoreRelOf(f) {
  switch (f.kind) {
    case 'live-data': return 'data.json'
    case 'live-raw': return `raw/${f.rel.replace(/^raw\//, '')}`
    case 'identity': return `identity/${f.rel}`
    case 'old-root': return `old-root/${f.rel}`
    case 'target-pre': return `target-pre/${f.rel}`
    default: return `other/${f.rel}`
  }
}

function restoreDrill(backup, backupSnapshot) {
  const tmp = mkdtempSync(P(tmpdir(), 'shihai-cutover-restore-'))
  const startedAt = Date.now()
  try {
    let files = 0
    let bytes = 0
    const mismatches = []
    for (const f of backup.files) {
      const dest = P(tmp, restoreRelOf(f))
      mkdirSync(dirname(dest), { recursive: true })
      copyFileSync(f.backup, dest)
      files++
      bytes += statSync(dest).size
      const sha = shaFile(dest)
      if (sha !== f.sha256) mismatches.push({ kind: f.kind, rel: f.rel, expected: f.sha256, actual: sha })
    }
    const data = readJson(P(tmp, 'data.json'), null)
    const counts = data ? countData(data) : null
    const raw = rawDirStats(P(tmp, 'raw'))
    const identity = identityStats(P(tmp, 'identity'))
    const exp = backupSnapshot
    const checks = {
      readbackSha: mismatches.length === 0,
      dataCounts: sameJson(counts, exp.data.counts),
      raw: raw.fileCount === exp.raw.fileCount && raw.lines === exp.raw.lines && raw.bytes === exp.raw.bytes && raw.sha256 === exp.raw.sha256,
      identityVersion: identity.version === exp.identity.version,
      identityFiles: ID_COPIED_FILES.every((n) => (identity.files[n]?.sha256 || null) === (exp.identity.files[n]?.sha256 || null)),
      episodesLines: identity.episodesLines === exp.identity.episodesLines,
    }
    return {
      ok: Object.values(checks).every(Boolean),
      durationMs: Date.now() - startedAt,
      files,
      bytes,
      mismatches,
      checks,
      restored: { counts, raw: { fileCount: raw.fileCount, lines: raw.lines, bytes: raw.bytes, sha256: raw.sha256 }, identity: { version: identity.version, name: identity.name, episodesLines: identity.episodesLines } },
      expected: { counts: exp.data.counts, raw: { fileCount: exp.raw.fileCount, lines: exp.raw.lines, bytes: exp.raw.bytes, sha256: exp.raw.sha256 }, identity: { version: exp.identity.version, name: exp.identity.name, episodesLines: exp.identity.episodesLines } },
      tempCleaned: true,
    }
  } finally {
    try { rmSync(tmp, { recursive: true, force: true }) } catch {}
  }
}

function buildRollback({ runId, mode, target, backup, backupSnapshot, reportJsonPath }) {
  const restoreMap = []
  const kindCount = {}
  for (const f of backup.files) {
    kindCount[f.kind] = (kindCount[f.kind] || 0) + 1
    restoreMap.push({
      kind: f.kind,
      rel: f.rel,
      source: f.source,
      backup: f.backup,
      sha256: f.sha256,
      bytes: f.bytes,
      dest: f.kind === 'target-pre' ? null
        : f.kind === 'live-data' ? LIVE_DATA
        : f.kind === 'live-raw' ? P(LIVE_RAW, f.rel.replace(/^raw\//, ''))
        : f.kind === 'identity' ? P(IDENTITY_DIR, f.rel)
        : f.kind === 'old-root' ? P(DSH_DIR, f.rel)
        : null,
    })
  }
  const steps = [
    '1) 停新入口 / 停新写入（旧插件、旧识胎 daemon、自动提取、decayTick/autoSea 先停新版；确认无新写入）。',
    '2) 确认备份目录可读、sha 校验通过（本清单 rollback.files 每条 sha256 即基准）。',
    '3) 若旧根文件被改动：按 backup 恢复 data.json、raw/*.jsonl、.shitai 身份白名单、~/.dsh 旧根状态白名单；本脚本只恢复旧根，不动新根（切窗后写入新根的记忆单独保留）。',
    '4) 读回验 sha 与卡数/边数/身份版本（见 rollback.verify），再启动旧引擎。',
    '5) 新根保留（不删）；新根内切窗后新增记忆事后人工决定是否合回旧根；raw 不删。',
  ]
  return {
    schemaVersion: 1,
    runId,
    createdAt: nowIso(),
    mode,
    target,
    backupDir: backup.dir,
    reportJson: reportJsonPath,
    livePaths: { data: LIVE_DATA, rawDir: LIVE_RAW, identityDir: IDENTITY_DIR, oldRootDir: DSH_DIR, newRoot: NEW_ROOT },
    kindCount,
    files: restoreMap,
    verify: {
      dataSha256: backupSnapshot.data.sha256,
      counts: backupSnapshot.data.counts,
      raw: { fileCount: backupSnapshot.raw.fileCount, lines: backupSnapshot.raw.lines, bytes: backupSnapshot.raw.bytes, sha256: backupSnapshot.raw.sha256 },
      identityVersion: backupSnapshot.identity.version,
      identityName: backupSnapshot.identity.name,
      identityRelationship: backupSnapshot.identity.relationship,
      identityAddress: backupSnapshot.identity.address,
      identityFiles: Object.fromEntries(ID_COPIED_FILES.map((n) => [n, backupSnapshot.identity.files[n]?.sha256 || null])),
      episodesLines: backupSnapshot.identity.episodesLines,
      oldRootFiles: Object.keys(backupSnapshot.oldRoot.files).length,
      targetPreFiles: backup.targetPre || [],
    },
    steps,
    notRestored: [
      'target-pre 预存文件不回灌到新根（新根可能已有切窗后新写入；预存文件在 backup/target-pre/ 归档，手动处理）',
      '新根 ~/.dsh/consciousness 本身不删、不改（rollback 只恢复旧根）',
      'vectors.bin / memory.db 等可重建缓存不在备份范围；旧根不动时保持原样',
    ],
    rollbackCommand: `node scripts/cutover-execute.mjs --rollback --manifest ${showPath(reportJsonPath)} --go --confirm-rollback`,
    verifyOnlyCommand: `node scripts/cutover-execute.mjs --rollback --manifest ${showPath(reportJsonPath)}`,
  }
}

// ─────────────────────────────── 断言 / 结论 ───────────────────────────────
function addAssertion(report, name, ok, detail, hard = true) {
  if (!report.assertions) report.assertions = []
  report.assertions.push({ name, ok: !!ok, detail, hard: hard !== false })
}

function describeDiff(d) {
  const parts = []
  if (!d || !d.changed) return '无差异'
  if (d.changed.data.length) parts.push(`data.json（${d.changed.data[0].bytesBefore}→${d.changed.data[0].bytesAfter} 字节）`)
  if (d.changed.raw.length) parts.push(`raw 变更 ${d.changed.raw.length} 个（${d.changed.raw.slice(0, 5).map((x) => x.file + ':' + x.kind).join(', ')}${d.changed.raw.length > 5 ? '…' : ''}）`)
  if (d.changed.identity.length) parts.push(`identity 变更 ${d.changed.identity.map((x) => x.file).join(',')}`)
  if (d.changed.oldRoot.length) parts.push(`旧根状态变更 ${d.changed.oldRoot.length} 个（${d.changed.oldRoot.slice(0, 6).map((x) => x.file).join(', ')}${d.changed.oldRoot.length > 6 ? '…' : ''}）`)
  return parts.length ? parts.join('；') : '无差异'
}

function buildRemaining(report) {
  const items = []
  const mode = report.mode
  if (mode === 'dry-run') items.push('本次是 --dry-run：未备份、未搬迁、未写 live/新根；演练用 --rehearsal --target ~/.dsh/consciousness-cutover-drill。')
  if (mode === 'rehearsal') items.push('本次是演练：真实新根 ~/.dsh/consciousness 未写入；正式切窗需明确 --go --confirm-cut。')
  if (report.live?.freeze && report.live.freeze.ok === false) {
    const fd = report.live.freeze.overall?.diff || report.live.freeze.diff || report.live.freeze
    if (report.live.freeze.sourceFrozen === true && report.live.freeze.stateFrozen === false) {
      items.push('迁移源 data/raw/identity 全程未变；旧根状态文件被仍在运行的宿主更新：' + describeDiff({ changed: { data: [], raw: [], identity: [], oldRoot: fd.changed?.oldRoot || [] } }) + '。正式切窗仍须停旧写入方，使严格 live_frozen=true。')
    } else {
      items.push('live 在运行期间仍有写入：' + describeDiff(fd) + '。正式切窗前必须停旧写入方并复跑，使 live_frozen=true。')
    }
  }
  const daemon = report.context?.daemon
  if (daemon?.alive) items.push(`旧写入方/宿主仍在运行：~/.shitai/shitai.pid=${daemon.pid}；切窗前先停（脚本不会停进程）。`)
  const st = report.context?.cutoverState
  if (st && (st.paused !== false || st.userNod !== true)) {
    items.push(`cutover-state.json 仍为 paused=${st.paused} / userNod=${st.userNod}（${st.note || ''}）。若本人已点头需更新状态；正式模式用 --go --confirm-cut 作为显式授权。`)
  }
  if (report.context?.dshWriter) items.push(`环境变量 DSH_WRITER=${report.context.dshWriter}；若为 py，该路仍写旧根，切前确认关闭。`)
  const l1 = report.context?.l1
  const ll = report.context?.l1Latest
  const l1LatestTxt = ll
    ? `最新日志 ${ll.log}（${ll.logAt}）${ll.exitExists ? '已留 exit=' + ll.exit : '尚无 exit 留档（' + ll.exitFile + ' 未见）'}`
    : '无 l1-full 日志'
  if (l1 && (l1.status === 'fail' || (l1.failures || 0) > 0)) items.push(`最近全量 L1 非绿：${l1.mode}/${l1.status}/${l1.failures} 失败/${l1.warnings} 告警；切前必须 PASS 留档。`)
  else if (l1 && l1.status === 'warn') items.push(`最近完成的全量 L1=${l1.mode}/${l1.status}/${l1.failures} 失败/${l1.warnings} 告警（1 条已解释：H-B03）；${l1LatestTxt}；切前确认最新一轮 PASS/可接受告警留档。`)
  else if (l1) items.push(`最近完成的全量 L1=${l1.mode}/${l1.status}/${l1.failures} 失败/${l1.warnings} 告警；${l1LatestTxt}；切前确认最新一轮 PASS 留档。`)
  else items.push(`未读到 l1-guard/last.json；${l1LatestTxt}；切前必须确认全量 L1 PASS 留档。`)
  if (report.mode !== 'dry-run') {
    items.push('本脚本只搬数据根与生成回滚清单；插件入口/默认页切换、旧 daemon 停止、旧 key 轮换、切后 10 分钟烟测仍需按《切窗与回滚清单》人工执行。')
  }
  const preFiles = report.backup?.targetPre || report.backupPlan?.targetPre || []
  if (preFiles.length) {
    const skipped = report.migration?.skippedTargetPre || []
    const kept = report.migration?.preservedTargetFiles || []
    items.push(`目标已预存 ${preFiles.length} 个文件（${preFiles.slice(0, 6).join(', ')}${preFiles.length > 6 ? '…' : ''}）：FUSION_MIGRATE_REPLACE=1 会先重建目标；${report.mode === 'dry-run' ? '正式执行会先备份 target-pre，再保留不冲突的预存文件。' : `已保留不冲突的 ${kept.length} 个${skipped.length ? '；与迁移结果冲突、仅留档在 backup/target-pre 的 ' + skipped.length + ' 个（' + skipped.slice(0, 4).join(', ') + '）' : ''}。`}`)
  }
  if ((report.targetInfo?.identity?.boundaries ?? report.live?.before?.identity?.boundaries) === 0) items.push('身份档 boundaries 仍为空（不阻断迁移；切前待本人补）。')
  if (report.live?.freeze?.ok === false && mode === 'go') items.push('正式切窗未通过：按回滚清单保留备份，排查写入源后重跑；本次不自动回滚。')
  return items
}

function finalizeReport(report) {
  report.finishedAt = nowIso()
  report.durationMs = report.startedAt ? Date.parse(report.finishedAt) - Date.parse(report.startedAt) : null
  report.assertions = report.assertions || []
  const hard = report.assertions.filter((a) => a.hard !== false)
  report.mechanismPass = !report.error && hard.length > 0 && hard.every((a) => a.ok)
  if (report.mode === 'go') {
    report.pass = report.mechanismPass && report.live?.freeze?.ok === true && samePath(report.target, NEW_ROOT)
    report.cutoverReady = report.pass === true
  } else {
    report.pass = report.mechanismPass
    report.cutoverReady = false
  }
  report.remaining = buildRemaining(report)
  report.backup = report.backup || null
}

// ─────────────────────────────── 报告渲染 ───────────────────────────────
function fmtNum(v) { return v === null || v === undefined ? '—' : String(v) }
function fmtBytes(v) { return v === null || v === undefined ? '—' : `${v}（${(v / 1048576).toFixed(1)}MB）` }

function renderMarkdown(r) {
  const L = []
  const title = r.mode === 'dry-run' ? '识海切窗执行报告 · dry-run' : r.mode === 'rehearsal' ? '识海切窗执行报告 · 演练' : '识海切窗执行报告 · 正式'
  L.push(`# ${title}`)
  L.push('')
  L.push(`> 生成：${r.finishedAt || r.startedAt} · 耗时 ${((r.durationMs || 0) / 1000).toFixed(1)}s · 命令：\`${r.command}\``)
  L.push(`> 目标：\`${showPath(r.target)}\` · 模式：**${r.mode}** · 报告：\`${showPath(r.report.json)}\` / \`${showPath(r.report.md)}\``)
  L.push('')
  if (r.error) L.push(`**执行出错：** ${mdEsc(r.error.message || r.error)}`, '')
  const fz = r.live?.freeze
  const fzTxt = fz ? `${fz.ok ? 'true' : 'false'}${typeof fz.sourceFrozen === 'boolean' ? `（迁移源=${fz.sourceFrozen} / 旧根状态=${fz.stateFrozen}）` : ''}` : '—'
  L.push(`**结论：** 机制 ${r.pass ? 'PASS' : 'FAIL'}；cutoverReady=${r.cutoverReady ? 'true' : 'false'}；live_frozen=${fzTxt}；断言 ${(r.assertions || []).filter((a) => a.ok).length}/${(r.assertions || []).length} 通过`)
  L.push('')
  L.push('## 停写提示')
  L.push('')
  L.push('- 切窗前先停旧写入方：旧插件/自动提取、旧识胎进程、decayTick/autoSea；确认最后一笔 raw 落盘。脚本只读检查，不会停任何进程。')
  if (r.context?.daemon?.alive) L.push(`- 当前 \`~/.shitai/shitai.pid\` = **${r.context.daemon.pid}**，进程仍在运行。`)
  else if (r.context?.daemon?.pid) L.push(`- \`~/.shitai/shitai.pid\` = ${r.context.daemon.pid}，进程当前不在运行。`)
  if (r.context?.cutoverState) L.push(`- cutover-state.json：paused=${r.context.cutoverState.paused} / userNod=${r.context.cutoverState.userNod}；${r.context.cutoverState.note || ''}`)
  if (r.context?.dshWriter) L.push(`- DSH_WRITER=${r.context.dshWriter}`)
  L.push('')

  if (r.mode === 'dry-run') {
    L.push('## 1. live 只读快照')
    L.push('')
    appendLiveBlock(L, r)
    L.push('')
    L.push('## 2. 备份计划（dry-run 未实际写备份）')
    L.push('')
    if (r.backupPlan) {
      L.push(`- 计划备份 **${r.backupPlan.totals.files}** 文件 / ${fmtBytes(r.backupPlan.totals.bytes)}：data 1、raw ${r.backupPlan.files.filter((f) => f.kind === 'live-raw').length}、identity ${r.backupPlan.files.filter((f) => f.kind === 'identity').length}、old-root ${r.backupPlan.files.filter((f) => f.kind === 'old-root').length}、target-pre ${r.backupPlan.files.filter((f) => f.kind === 'target-pre').length}`)
      L.push(`- identity 缺失：${r.backupPlan.missing.identity.join(', ') || '无'}；旧根白名单缺失（正常）：${r.backupPlan.missing.oldRoot.join(', ') || '无'}`)
    }
    L.push('')
    L.push('## 3. 目标状态（只读）')
    L.push('')
    appendTargetBlock(L, r)
    L.push('')
    L.push('## 4. 断言')
    L.push('')
    appendAssertions(L, r)
    L.push('## 5. 还差什么 / 阻断')
    L.push('')
    appendRemaining(L, r)
    return L.join('\n')
  }

  L.push('## 1. live 只读快照与运行期写入')
  L.push('')
  appendLiveBlock(L, r)
  L.push('')
  if (r.live?.freeze) {
    if (typeof r.live.freeze.sourceFrozen === 'boolean') L.push(`- 冻结拆分：迁移源（data/raw/identity）冻结=${r.live.freeze.sourceFrozen}；旧根状态（heart/moodline/relation/…）冻结=${r.live.freeze.stateFrozen}`)
    L.push(`- 运行期：S0→迁移前 ${r.live.freeze.beforeMigration?.frozen ? '无变化' : describeDiff(r.live.freeze.beforeMigration)}`)
    L.push(`- 运行期：迁移前→迁移后 ${r.live.freeze.afterMigration?.frozen ? '无变化' : describeDiff(r.live.freeze.afterMigration)}`)
    L.push(`- 运行期：S0→迁移后 ${r.live.freeze.overall?.frozen ? '无变化' : describeDiff(r.live.freeze.overall)}`)
    if (r.live.rawAppendOnly) L.push(`- raw 追加一致性（迁移前→后）：${r.live.rawAppendOnly.ok ? 'append-only 前缀一致' : '异常：' + JSON.stringify(r.live.rawAppendOnly.issues)}`)
    L.push('')
  }
  L.push('## 2. 备份（读回验 sha）')
  L.push('')
  if (r.backup) {
    L.push(`- 备份目录：\`${showPath(r.backup.dir)}\`（${r.mode === 'rehearsal' && r.cleanup?.backupRemoved ? '演练结束已清理；' : ''}sha 清单见 JSON \`rollback.files\`）`)
    L.push(`- 文件：**${r.backup.readback.files}** 个 / ${fmtBytes(r.backup.readback.bytes)}；分类：data 1、raw ${r.backup.checks.rawFiles}、identity ${r.backup.checks.identityFiles}、old-root ${r.backup.checks.oldRootFiles}、target-pre ${r.backup.checks.targetPreFiles}`)
    L.push(`- 读回校验：**${r.backup.readback.ok ? 'PASS' : 'FAIL'}**（${r.backup.readback.files - r.backup.readback.mismatches.length}/${r.backup.readback.files} 个文件 sha 重读一致；不一致 ${r.backup.readback.mismatches.length}）`)
    L.push(`- 敏感文件（provider/key/token/lease）：**${(r.backup.readback.sensitive || []).length}**；复制期间源变化文件：${r.backup.checks.unstableFiles.length ? r.backup.checks.unstableFiles.join(', ') : '无'}`)
    L.push(`- 备份快照：卡 ${r.backup.snapshot?.data?.counts?.total} / 活 ${r.backup.snapshot?.data?.counts?.alive} / 边 ${r.backup.snapshot?.data?.counts?.edges} / 带原话 ${r.backup.snapshot?.data?.counts?.evidence} / 待复核 ${r.backup.snapshot?.data?.counts?.needsReview} / 旧值 ${r.backup.snapshot?.data?.counts?.superseded}；raw ${r.backup.snapshot?.raw?.fileCount} 文件 / ${r.backup.snapshot?.raw?.lines} 行 / ${fmtBytes(r.backup.snapshot?.raw?.bytes)} / sha ${String(r.backup.snapshot?.raw?.sha256 || '').slice(0, 16)}…；身份 v${r.backup.snapshot?.identity?.version}`)
    L.push('')
  }
  L.push('## 3. 迁移（fusion-dryrun.mjs）')
  L.push('')
  if (r.migration) {
    L.push(`- 命令：\`FUSION_MIGRATE_ROOT=${showPath(r.target)} FUSION_MIGRATE_APPLY=1 FUSION_MIGRATE_REPLACE=1 node scripts/fusion-dryrun.mjs\``)
    L.push(`- 尝试次数：${r.migration.attempts.length}；最终 exit=${r.migration.exitCode}；耗时 ${(r.migration.durationMs / 1000).toFixed(1)}s；fusion pass=${r.migration.report?.pass}；断言 ${(r.migration.report?.assertions || []).filter((a) => a.ok).length}/${(r.migration.report?.assertions || []).length}`)
    L.push(`- 迁移报告：${r.migration.reportPath ? '`' + showPath(r.migration.reportPath) + '`' : '（未生成）'}；目标清单：${r.migration.manifestPath ? '`' + showPath(r.migration.manifestPath) + '`' : '（无）'}`)
    if (r.migration.preservedTargetFiles?.length) L.push(`- 目标预存保留：${r.migration.preservedTargetFiles.join(', ')}`)
    for (const a of (r.migration.report?.assertions || [])) L.push(`  - ${a.ok ? 'PASS' : 'FAIL'} · ${a.name} — ${a.detail}`)
    if (r.migration.report?.liveFrozenGate) L.push(`  - ${r.migration.report.liveFrozenGate.ok ? 'PASS' : 'FAIL'} · live_frozen（fusion 自带） — ${r.migration.report.liveFrozenGate.detail}`)
    L.push('')
  }
  L.push('## 4. 对账')
  L.push('')
  if (r.reconciliation) {
    L.push('| 指标 | live 迁移前 | 目标 | live 迁移后 | 判定 |')
    L.push('|---|---:|---:|---:|---|')
    for (const row of r.reconciliation.rows) {
      const flag = row.ok ? 'PASS' : 'FAIL'
      const note = row.note ? `；${row.note}` : ''
      L.push(`| ${mdEsc(row.label)} | ${mdEsc(fmtNum(row.before))} | ${mdEsc(fmtNum(row.target))} | ${mdEsc(fmtNum(row.after))} | ${flag}${note} |`)
    }
    L.push('')
    const s = r.reconciliation.summary
    if (s) {
      L.push(`**核心对账数字：** data sha \`${String(s.data?.target || '').slice(0, 16)}…\`；卡 **${s.cards.target}**（live 前 ${s.cards.before} / 后 ${s.cards.after}）；边 **${s.edges.target}**（前 ${s.edges.before} / 后 ${s.edges.after}）；带原话 **${s.evidence.target}**（前 ${s.evidence.before} / 后 ${s.evidence.after}）；待复核 **${s.needsReview.target}**（前 ${s.needsReview.before} / 后 ${s.needsReview.after}）；旧值 **${s.superseded.target}**（前 ${s.superseded.before} / 后 ${s.superseded.after}）；raw **${s.raw.files.target}** 文件 / **${s.raw.lines.target}** 行 / **${fmtBytes(s.raw.bytes.target)}** / sha \`${String(s.raw.sha.target || '').slice(0, 16)}…\`；身份 **v${s.identity.version.target}**（${s.identity.name.target} / ${s.identity.relationship.target} / ${s.identity.address.target}）`)
      L.push('')
    }
  }
  L.push('## 5. 回滚清单')
  L.push('')
  if (r.rollback) {
    L.push(`- 回滚清单在 JSON 的 \`rollback\`（同时本报告即清单）：备份 \`${showPath(r.rollback.backupDir)}\`，共 ${r.rollback.files.length} 个文件（data 1 / raw ${r.rollback.kindCount['live-raw'] || 0} / identity ${r.rollback.kindCount.identity || 0} / old-root ${r.rollback.kindCount['old-root'] || 0} / target-pre ${r.rollback.kindCount['target-pre'] || 0}）。`)
    L.push(`- 只校验（不写盘）：\`${r.rollback.verifyOnlyCommand}\``)
    L.push(`- 真正回滚（写旧根）：\`${r.rollback.rollbackCommand}\``)
    L.push('- 回滚原则：停新入口 → 停新写入 → 恢复旧根 data/raw/identity/旧根状态白名单 → 读回验 sha → 启旧引擎；新根不删（切窗后新写入单独保留）。')
    L.push(`- 回滚恢复演练：**${r.restoreDrill?.ok ? 'PASS' : 'FAIL'}**（${r.restoreDrill?.files ?? '—'} 文件、${fmtBytes(r.restoreDrill?.bytes)}，${((r.restoreDrill?.durationMs || 0) / 1000).toFixed(1)}s；data/raw/identity 全部按 sha 与计数读回）`)
    L.push('')
  }
  L.push('## 6. 目标结构 / 敏感文件')
  L.push('')
  appendTargetBlock(L, r)
  L.push('')
  L.push('## 7. 断言')
  L.push('')
  appendAssertions(L, r)
  L.push('## 8. 还差什么 / 阻断')
  L.push('')
  appendRemaining(L, r)
  if (r.cleanup) {
    L.push('## 9. 清理')
    L.push('')
    L.push(`- 演练清理：targetRemoved=${r.cleanup.targetRemoved}，backupRemoved=${r.cleanup.backupRemoved}，keepTarget=${r.cleanup.keepTarget}；目标：\`${showPath(r.target)}\`${r.cleanup.note ? '；' + r.cleanup.note : ''}`)
    L.push('')
  }
  L.push('## 附：边界与未做项')
  L.push('')
  L.push('- 旧根 `~/.dsh/consciousness-seas/` 与 `~/.shitai/` 原地只读，不删不改名；本脚本只复制、不移动。')
  L.push('- 不复制：provider*.json、deepseek.key、token、lease.json；不备份日志类文件（audit.log/inject.log/pick-log/flavor-log/search-log 等）与 vectors/memory.db 缓存。')
  L.push('- 不修改插件入口/默认页/旧 daemon/旧 key；`--go --confirm-cut` 只做数据根搬迁与对账。')
  L.push('- 不记录 raw 原文与敏感值；报告只含路径、sha、计数、身份档版本/称呼/关系。')
  return L.join('\n')
}

function appendLiveBlock(L, r) {
  const b = r.live?.before
  if (!b) { L.push('- （无快照）'); return }
  L.push(`- data.json：sha \`${b.data.sha256}\`，${b.data.bytes} 字节；卡 ${b.data.counts?.total} / 活 ${b.data.counts?.alive} / 边 ${b.data.counts?.edges} / 规矩 ${b.data.counts?.rules} / 承诺 ${b.data.counts?.promises} / 带原话 ${b.data.counts?.evidence} / 待复核 ${b.data.counts?.needsReview} / 旧值 ${b.data.counts?.superseded}`)
  L.push(`- raw：${b.raw.fileCount} 文件 / ${b.raw.lines} 行 / ${fmtBytes(b.raw.bytes)} / 合并 sha \`${b.raw.sha256}\` / who=${JSON.stringify(b.raw.who)}`)
  L.push(`- 身份：v${b.identity.version} name=${b.identity.name} relationship=${b.identity.relationship} address=${b.identity.address} 边界=${b.identity.boundaries}；身份史 ${b.identity.historyLines} 行 / self ${b.identity.selfLines} 行 / episodes ${b.identity.episodesLines} 行 / persona ${b.identity.personaChars} 字`)
  L.push(`- 旧根白名单：存在 ${Object.keys(b.oldRoot.files).length}/${OLD_ROOT_WHITELIST.length} 个（缺失：${b.oldRoot.missing.join(', ') || '无'}）；绑定：main ${b.bindings?.mainCount ?? '—'} / 总 ${b.bindings?.total ?? '—'}`)
}

function appendTargetBlock(L, r) {
  const t = r.targetInfo
  if (!t) { L.push('- （未检查目标）'); return }
  L.push(`- 目标：\`${showPath(t.path)}\`；存在 data.json：${t.dataExists ? '是' : '否'}${t.dataSha256 ? `（sha \`${t.dataSha256.slice(0, 16)}…\`，${t.dataBytes} 字节）` : ''}`)
  if (t.counts) L.push(`- 目标数字：卡 ${t.counts.total} / 活 ${t.counts.alive} / 边 ${t.counts.edges} / 规矩 ${t.counts.rules} / 承诺 ${t.counts.promises} / 带原话 ${t.counts.evidence} / 待复核 ${t.counts.needsReview} / 旧值 ${t.counts.superseded}`)
  if (t.identity) L.push(`- 目标身份：v${t.identity.version} name=${t.identity.name} relationship=${t.identity.relationship} address=${t.identity.address}；身份史 ${t.identity.historyLines} 行 / self ${t.identity.selfLines} 行 / episodes ${t.identity.episodesLines} 行 / persona ${t.identity.personaChars} 字`)
  if (t.raw) L.push(`- 目标 raw：${t.raw.fileCount} 文件 / ${t.raw.lines} 行 / ${fmtBytes(t.raw.bytes)} / sha \`${String(t.raw.sha256 || '').slice(0, 16)}…\``)
  L.push(`- 结构：${Object.entries(t.structure || {}).map(([k, v]) => `${k}=${v ? 'OK' : '缺'}`).join(' / ')}`)
  L.push(`- 敏感文件扫描：${(t.sensitive || []).length ? '**发现** ' + t.sensitive.join(', ') : '0（无 provider/key/token/lease）'}`)
  L.push(`- state/：${(t.stateFiles || []).join(', ') || '（空）'}；绑定窗口 ${t.bindingsCount ?? '—'}`)
}

function appendAssertions(L, r) {
  const list = r.assertions || []
  for (const a of list) {
    const tag = a.ok ? 'PASS' : (a.hard === false ? 'WARN' : 'FAIL')
    L.push(`- ${tag} · **${a.name}** — ${a.detail}`)
  }
  L.push('')
}

function appendRemaining(L, r) {
  const items = r.remaining || []
  if (!items.length) { L.push('- 无（本次范围内未发现阻断项）'); L.push(''); return }
  for (const x of items) L.push(`- ${x}`)
  L.push('')
}

// ─────────────────────────────── 报告写盘 ───────────────────────────────
function writeReportFile(report) {
  mkdirSync(BASELINE_DIR, { recursive: true })
  writeFileSync(report.report.json, JSON.stringify(report, null, 1), 'utf8')
  writeFileSync(report.report.md, renderMarkdown(report), 'utf8')
}

function pickRunId() {
  const stamp = localStamp()
  for (let i = 1; i < 100; i++) {
    const id = i === 1 ? stamp : `${stamp}-${i}`
    const j = P(BASELINE_DIR, `cutover-run-${id}.json`)
    const m = P(BASELINE_DIR, `cutover-run-${id}.md`)
    const b = P(BASELINE_DIR, `cutover-backup-${id}`)
    if (!existsSync(j) && !existsSync(m) && !existsSync(b)) return id
  }
  throw new Error('无法分配 runId（同一秒内运行过多）')
}

function makeReport(mode, target) {
  const runId = pickRunId()
  const startedAt = nowIso()
  const reportJsonPath = P(BASELINE_DIR, `cutover-run-${runId}.json`)
  const reportMdPath = P(BASELINE_DIR, `cutover-run-${runId}.md`)
  const backupDir = mode === 'dry-run' ? null : P(BASELINE_DIR, `cutover-backup-${runId}`)
  return {
    schemaVersion: 1,
    tool: 'cutover-execute',
    toolVersion: 1,
    runId,
    mode,
    target,
    command: renderCommand(process.argv.slice(2)),
    argv: process.argv.slice(2),
    startedAt,
    finishedAt: null,
    durationMs: null,
    node: process.version,
    platform: process.platform,
    workspace: WORK,
    home: HOME,
    report: { json: reportJsonPath, md: reportMdPath },
    backupDir,
    backup: null,
    backupPlan: null,
    live: null,
    context: null,
    migration: null,
    targetInfo: null,
    reconciliation: null,
    rollback: null,
    restoreDrill: null,
    assertions: [],
    pass: false,
    mechanismPass: false,
    cutoverReady: false,
    remaining: [],
    cleanup: null,
    error: null,
  }
}

function renderCommand(argv) {
  const q = (a) => (/[\s"']/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a)
  return ['node', 'scripts/cutover-execute.mjs', ...argv.map(q)].join(' ')
}

function summarize(report) {
  const lines = []
  lines.push('')
  lines.push(`===== cutover-execute · ${report.mode} =====`)
  lines.push(`目标：${showPath(report.target)}`)
  if (report.error) lines.push(`错误：${report.error.message}`)
  const fz = report.live?.freeze
  const fzTxt = fz ? `${fz.ok ? 'true' : 'false'}${typeof fz.sourceFrozen === 'boolean' ? `（迁移源=${fz.sourceFrozen} / 旧根状态=${fz.stateFrozen}）` : ''}` : '—'
  lines.push(`结论：机制 ${report.pass ? 'PASS' : 'FAIL'} · live_frozen=${fzTxt} · cutoverReady=${report.cutoverReady ? 'true' : 'false'} · 断言 ${(report.assertions || []).filter((a) => a.ok).length}/${(report.assertions || []).length}`)
  const rs = report.reconciliation?.summary
  if (rs) {
    lines.push(`对账：卡 ${rs.cards.target}（live 前 ${rs.cards.before} / 后 ${rs.cards.after}）· 边 ${rs.edges.target} · 带原话 ${rs.evidence.target} · 待复核 ${rs.needsReview.target} · 旧值 ${rs.superseded.target} · raw ${rs.raw.files.target} 文件/${rs.raw.lines.target} 行/${fmtBytes(rs.raw.bytes.target)} · 身份 v${rs.identity.version.target}`)
  } else if (report.live?.before?.data?.counts) {
    const c = report.live.before.data.counts
    lines.push(`live 快照：卡 ${c.total} / 活 ${c.alive} / 边 ${c.edges} / 带原话 ${c.evidence} / 待复核 ${c.needsReview} / 旧值 ${c.superseded}；raw ${report.live.before.raw.fileCount} 文件 / ${report.live.before.raw.lines} 行 / ${fmtBytes(report.live.before.raw.bytes)}；身份 v${report.live.before.identity.version}`)
  }
  if (report.backup) lines.push(`备份：${report.backup.readback.files} 文件 / ${fmtBytes(report.backup.readback.bytes)}，读回 ${report.backup.readback.ok ? 'PASS' : 'FAIL'}；备份目录 ${showPath(report.backup.dir)}`)
  if (report.restoreDrill) lines.push(`回滚恢复演练：${report.restoreDrill.ok ? 'PASS' : 'FAIL'}（${report.restoreDrill.files} 文件）`)
  if (report.cleanup) lines.push(`清理：targetRemoved=${report.cleanup.targetRemoved} backupRemoved=${report.cleanup.backupRemoved} keepTarget=${report.cleanup.keepTarget}`)
  lines.push(`报告：${report.report.md}  |  ${report.report.json}`)
  if (report.remaining?.length) {
    lines.push('还差什么：')
    for (const x of report.remaining) lines.push('  - ' + x)
  }
  lines.push('')
  return lines.join('\n')
}

// ─────────────────────────────── CLI 参数 ───────────────────────────────
const HELP = `识海更新 · 切窗/回滚执行器

用法（默认拒绝：不带模式参数直接退出 2）：
  node scripts/cutover-execute.mjs --dry-run [--target <dir>]
      只读预检：记录 live data/raw/身份 sha、检查门禁、给出备份计划与报告；不备份、不搬、不写 live/新根。
  node scripts/cutover-execute.mjs --rehearsal --target ~/.dsh/consciousness-cutover-drill [--keep-target]
      演练：live 只读 → 备份并读回验 sha → 调 fusion-dryrun.mjs 搬 drill 目标 → 对账 → 回滚清单/恢复演练 → 清理目标与备份，只留报告。
      --keep-target 可保留 drill 目标与备份供检查（默认清理）。
  node scripts/cutover-execute.mjs --go --confirm-cut
      正式切窗（当前不执行）：目标固定 ~/.dsh/consciousness；必须同时带 --go --confirm-cut；--go 单独出现会被拒绝。
  node scripts/cutover-execute.mjs --rollback --manifest experiments/fusion-baseline/cutover-run-<时间>.json
      只校验备份与回滚清单，不写盘。
  node scripts/cutover-execute.mjs --rollback --manifest <...> --go --confirm-rollback
      真正恢复旧根（写 live）；默认拒绝；新根不删。

守卫：
  - --go 必须与 --confirm-cut（切窗）或 --confirm-rollback（回滚）成对出现。
  - 演练/DRY-RUN 绝不写 live 与真实新根 ~/.dsh/consciousness；演练目标必须匹配 ~/.dsh/consciousness-{cutover-drill,drill,rehearsal,migrate-rehearsal}*。
  - 备份只收白名单；provider/key/token/lease 不复制；目标含敏感文件或命中旧根直接拒绝（exit 2）。
`

function parseArgs(argv) {
  const out = {
    help: false, dryRun: false, rehearsal: false, go: false, confirmCut: false,
    rollback: false, confirmRollback: false, keepTarget: false,
    target: null, manifest: null, unknown: [], errors: [],
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--help' || a === '-h') out.help = true
    else if (a === '--dry-run') out.dryRun = true
    else if (a === '--rehearsal') out.rehearsal = true
    else if (a === '--go') out.go = true
    else if (a === '--confirm-cut') out.confirmCut = true
    else if (a === '--rollback') out.rollback = true
    else if (a === '--confirm-rollback') out.confirmRollback = true
    else if (a === '--keep-target') out.keepTarget = true
    else if (a === '--target' || a === '--manifest') {
      const key = a === '--target' ? 'target' : 'manifest'
      const nxt = argv[i + 1]
      if (nxt === undefined || nxt.startsWith('--')) out.errors.push(`${a} 需要一个路径参数`)
      else { out[key] = nxt; i++ }
    } else if (a.startsWith('--target=')) out.target = a.slice('--target='.length)
    else if (a.startsWith('--manifest=')) out.manifest = a.slice('--manifest='.length)
    else out.unknown.push(a)
  }
  return out
}

function usageError(msg) {
  console.error('拒绝：' + msg)
  console.error('')
  console.error(HELP)
  return 2
}

// ─────────────────────────────── 目标守卫 ───────────────────────────────
function resolveTarget(args, mode) {
  const issues = []
  let target
  if (mode === 'go') {
    target = NEW_ROOT
    if (args.target) {
      const t = resolvePath(args.target)
      if (!samePath(t, NEW_ROOT)) issues.push(`正式模式目标固定为 ~/.dsh/consciousness，不接受 ${showPath(t)}`)
    }
  } else if (mode === 'rehearsal') {
    if (!args.target) issues.push('--rehearsal 必须显式带 --target ~/.dsh/consciousness-cutover-drill')
    else target = resolvePath(args.target)
  } else {
    target = args.target ? resolvePath(args.target) : NEW_ROOT
  }
  const t = target || NEW_ROOT
  // 禁止写入的区域
  if (samePath(t, OLD_SEAS) || isInside(t, OLD_SEAS)) issues.push('目标不能是/位于旧根 ~/.dsh/consciousness-seas')
  if (samePath(t, IDENTITY_DIR) || isInside(t, IDENTITY_DIR)) issues.push('目标不能是/位于旧身份 ~/.shitai')
  if (samePath(t, DSH_DIR) || samePath(t, HOME)) issues.push('目标不能是 ~/.dsh 或 HOME 本身')
  if (mode === 'rehearsal') {
    if (!isInside(t, DSH_DIR) || !DRILL_RE.test(basename(t))) issues.push('演练目标必须是 ~/.dsh/consciousness-cutover-drill（或 consciousness-{drill,rehearsal,migrate-rehearsal}[-*]）')
    if (samePath(t, NEW_ROOT)) issues.push('演练禁止写真实新根 ~/.dsh/consciousness')
    if (existsSync(t)) {
      let st = null
      try { st = statSync(t) } catch {}
      if (st && !st.isDirectory()) issues.push('演练目标存在但不是目录')
      else if (st && readdirSync(t).length > 0) issues.push('演练目标非空：本次不覆盖非空演练目录；请先手动清理 ' + showPath(t))
    }
  }
  if (mode === 'go') {
    if (!samePath(t, NEW_ROOT)) issues.push('正式模式目标固定为 ~/.dsh/consciousness')
  }
  if (mode === 'dry-run') {
    if (!samePath(t, NEW_ROOT) && !(isInside(t, DSH_DIR) && DRILL_RE.test(basename(t)))) issues.push('dry-run 目标只接受 ~/.dsh/consciousness 或演练目录')
  }
  // 目标若已有文件：敏感文件不可复制/覆盖
  if (existsSync(t)) {
    try {
      const st = statSync(t)
      if (st.isDirectory()) {
        const sens = scanSensitive(t)
        if (sens.length) issues.push('目标含敏感文件（拒写/拒覆盖）：' + sens.join(', '))
      }
    } catch {}
  }
  return { target: t, ok: issues.length === 0, issues }
}

function checkLiveReady() {
  const issues = []
  if (!existsSync(LIVE_DATA)) issues.push('live data.json 不存在：' + LIVE_DATA)
  if (!existsSync(LIVE_RAW)) issues.push('live raw 目录不存在：' + LIVE_RAW)
  if (!existsSync(IDENTITY_DIR)) issues.push('.shitai 不存在：' + IDENTITY_DIR)
  if (!existsSync(FUSION_SCRIPT)) issues.push('fusion-dryrun.mjs 不存在：' + FUSION_SCRIPT)
  for (const n of ID_REQUIRED_FILES) if (!existsSync(join(IDENTITY_DIR, n))) issues.push('.shitai 缺少必需文件：' + n)
  return issues
}

// ─────────────────────────────── dry-run ───────────────────────────────
function dryRunFlow(args) {
  const targetCheck = resolveTarget(args, 'dry-run')
  if (!targetCheck.ok) return usageError('目标检查未过：' + targetCheck.issues.join('；'))
  const liveIssues = checkLiveReady()
  if (liveIssues.length) return usageError('live 读取检查未过：' + liveIssues.join('；'))
  const target = targetCheck.target
  const ctx = gatherContext()
  printStopWriteNotice(ctx)
  const report = makeReport('dry-run', target)
  report.mode = 'dry-run'
  report.context = ctx
  try {
    report.live = { paths: livePaths(), before: null, afterRead: null, freeze: null }
    const before = snapshotLive('before')
    report.live.before = before
    report.backupPlan = buildBackupPlan(before, target, 'dry-run')
    report.targetInfo = inspectTarget(target)
    const afterRead = snapshotLive('afterRead')
    report.live.afterRead = afterRead
    const d = diffSnapshots(before, afterRead)
    report.live.freeze = {
      ok: d.frozen,
      sourceFrozen: d.changed.data.length === 0 && d.changed.raw.length === 0 && d.changed.identity.length === 0,
      stateFrozen: d.changed.oldRoot.length === 0,
      diff: d,
      note: d.frozen ? 'dry-run 期间 live 未变化' : describeDiff(d),
    }
    addAssertion(report, 'live_readable', true, `data.json ${before.data.bytes} 字节；卡 ${before.data.counts?.total} / 活 ${before.data.counts?.alive} / 边 ${before.data.counts?.edges}`)
    addAssertion(report, 'data_parseable', !before.data.parseError, before.data.parseError ? 'data.json 解析失败：' + before.data.parseError : 'data.json 可解析')
    addAssertion(report, 'raw_readable', before.raw.fileCount > 0, `${before.raw.fileCount} 文件 / ${before.raw.lines} 行 / ${fmtBytes(before.raw.bytes)} / 合并 sha ${before.raw.sha256.slice(0, 16)}…`)
    addAssertion(report, 'identity_readable', before.identity.version !== null && ID_REQUIRED_FILES.every((n) => before.identity.files[n]), `v${before.identity.version} name=${before.identity.name} relationship=${before.identity.relationship} address=${before.identity.address}；身份史 ${before.identity.historyLines} 行 / self ${before.identity.selfLines} 行 / episodes ${before.identity.episodesLines} 行`)
    addAssertion(report, 'old_root_whitelist', Object.keys(before.oldRoot.files).length > 0, `旧根白名单存在 ${Object.keys(before.oldRoot.files).length}/${OLD_ROOT_WHITELIST.length} 个；缺失 ${before.oldRoot.missing.length} 个（含未创建项）`)
    addAssertion(report, 'fusion_script_present', existsSync(FUSION_SCRIPT), showPath(FUSION_SCRIPT))
    addAssertion(report, 'target_safe', true, `目标 ${showPath(target)}；${showPath(NEW_ROOT)} 与旧根/身份目录均未被选中`)
    addAssertion(report, 'target_no_sensitive', (report.targetInfo.sensitive || []).length === 0, (report.targetInfo.sensitive || []).length ? '目标含敏感文件：' + report.targetInfo.sensitive.join(', ') : '目标无 provider/key/token/lease')
    const plan = report.backupPlan
    addAssertion(report, 'backup_plan_complete', plan.files.some((f) => f.kind === 'live-data') && plan.files.filter((f) => f.kind === 'live-raw').length > 0 && ID_REQUIRED_FILES.every((n) => plan.files.some((f) => f.kind === 'identity' && f.rel === n)), `计划备份 ${plan.totals.files} 文件 / ${fmtBytes(plan.totals.bytes)}（data 1 / raw ${plan.files.filter((f) => f.kind === 'live-raw').length} / identity ${plan.files.filter((f) => f.kind === 'identity').length} / old-root ${plan.files.filter((f) => f.kind === 'old-root').length} / target-pre ${plan.files.filter((f) => f.kind === 'target-pre').length}）`)
    addAssertion(report, 'target_pre_backup_planned', true, report.targetInfo.dataExists ? `目标已有内容：正式执行会先备份 target-pre ${plan.files.filter((f) => f.kind === 'target-pre').length} 文件再 REPLACE` : '目标不存在或为空，无需 target-pre 备份')
    addAssertion(report, 'live_frozen', d.frozen, d.frozen ? 'dry-run 期间 live 未变化' : 'dry-run 期间 live 仍在写：' + describeDiff(d), false)
    addAssertion(report, 'cutover_state', !(ctx.cutoverState && (ctx.cutoverState.paused !== false || ctx.cutoverState.userNod !== true)), ctx.cutoverState ? `paused=${ctx.cutoverState.paused} userNod=${ctx.cutoverState.userNod}（不阻断 dry-run；正式切窗用 --go --confirm-cut）` : '无 cutover-state.json', false)
    addAssertion(report, 'daemon_check', !ctx.daemon?.alive, ctx.daemon?.alive ? `shitai.pid=${ctx.daemon.pid} 仍在运行（提示停写；不阻断 dry-run）` : '未发现运行中的 shitai.pid 进程', false)
  } catch (e) {
    report.error = { message: String(e?.stack || e), phase: 'dry-run' }
    console.error('dry-run 出错：' + String(e?.stack || e))
  }
  finalizeReport(report)
  writeReportFile(report)
  console.log(summarize(report))
  return report.pass ? 0 : 1
}

function livePaths() {
  return { data: LIVE_DATA, rawDir: LIVE_RAW, identityDir: IDENTITY_DIR, oldRootDir: DSH_DIR, newRoot: NEW_ROOT, oldRoot: LIVE_MAIN }
}

// ─────────────────────────────── 演练 / 正式 ───────────────────────────────
function executeFlow(args, mode) {
  const targetCheck = resolveTarget(args, mode)
  if (!targetCheck.ok) return usageError('目标检查未过：' + targetCheck.issues.join('；'))
  const liveIssues = checkLiveReady()
  if (liveIssues.length) return usageError('live 读取检查未过：' + liveIssues.join('；'))
  const target = targetCheck.target
  const ctx = gatherContext()
  printStopWriteNotice(ctx)
  const report = makeReport(mode, target)
  report.context = ctx
  report.backupDir = P(BASELINE_DIR, `cutover-backup-${report.runId}`)
  let rc = 1
  try {
    report.live = { paths: livePaths(), before: null, beforeMigration: null, after: null, freeze: null }
    const before = snapshotLive('before')
    report.live.before = before

    // 1) 备份 + 读回验 sha
    report.phase = 'backup'
    const backup = backupLive(report.backupDir, target, mode)
    report.backup = backup
    const backupSnap = backup.snapshot
    report.backup.checks.backupMatchesStart = diffSnapshots(backupSnap, before).frozen
    addAssertion(report, 'backup_readback_verified', backup.readback.ok, `读回 ${backup.readback.files} 文件，${backup.readback.ok ? 'sha 全部一致' : '不一致：' + JSON.stringify(backup.readback.mismatches)}`)
    addAssertion(report, 'backup_sensitive_excluded', (backup.readback.sensitive || []).length === 0 && backup.checks.identityComplete, `备份内敏感文件 ${(backup.readback.sensitive || []).length}；identity 白名单 ${backup.checks.identityFiles} 文件（必需 ${ID_REQUIRED_FILES.length} 全在：${backup.checks.identityComplete}）`)
    addAssertion(report, 'backup_old_root_whitelist', backup.checks.oldRootFiles > 0, `旧根状态白名单备份 ${backup.checks.oldRootFiles}/${OLD_ROOT_WHITELIST.length}（缺失 ${backup.missing.oldRoot.length}）`)
    addAssertion(report, 'backup_stable', backup.checks.unstableFiles.length === 0, backup.checks.unstableFiles.length ? '复制期间源变化：' + backup.checks.unstableFiles.join(', ') : '数据/raw/身份/旧根状态复制期间均稳定', mode === 'go')
    addAssertion(report, 'backup_data_parseable', !backupSnap.data.parseError && !!backupSnap.data.counts, backupSnap.data.parseError ? '备份 data 解析失败：' + backupSnap.data.parseError : `备份 data 可解析：卡 ${backupSnap.data.counts?.total} / 边 ${backupSnap.data.counts?.edges}`)

    // 回滚清单 + 恢复演练：备份一完成就生成（后面任何一步失败/中止都已有回滚依据）
    report.phase = 'rollback'
    const restore = restoreDrill(backup, backupSnap)
    report.restoreDrill = restore
    addAssertion(report, 'rollback_restore_drill', restore.ok, `恢复演练：${restore.files} 文件 / ${fmtBytes(restore.bytes)}；data/raw/identity 校验 ${restore.ok ? '全部一致' : JSON.stringify(restore.checks)}`)
    const rollback = buildRollback({ runId: report.runId, mode, target, backup, backupSnapshot: backupSnap, reportJsonPath: report.report.json })
    report.rollback = rollback
    const rbKinds = rollback.kindCount
    const rbComplete = rbKinds['live-data'] === 1 && (rbKinds['live-raw'] || 0) > 0 && (rbKinds.identity || 0) >= ID_REQUIRED_FILES.length && (rbKinds['old-root'] || 0) > 0
    addAssertion(report, 'rollback_manifest_complete', rbComplete, `回滚清单 ${rollback.files.length} 文件（data ${rbKinds['live-data'] || 0} / raw ${rbKinds['live-raw'] || 0} / identity ${rbKinds.identity || 0} / old-root ${rbKinds['old-root'] || 0} / target-pre ${rbKinds['target-pre'] || 0}）；sha 基准=备份读回值`)
    report.rollback.verify = { ...rollback.verify, restoreDrill: { ok: restore.ok, checks: restore.checks } }

    // 正式模式：备份不可用/不稳定就不搬
    if (mode === 'go' && (!backup.readback.ok || !backup.checks.identityComplete || backup.checks.unstableFiles.length > 0)) {
      report.error = { message: 'backup_not_qualified: readback=' + backup.readback.ok + ' identityComplete=' + backup.checks.identityComplete + ' unstable=' + backup.checks.unstableFiles.join(',') , phase: 'backup' }
      throw new Error('backup_not_qualified')
    }

    // 2) 迁移前快照 + 正式冻结门
    report.phase = 'pre-migration-freeze'
    let s1 = snapshotLive('beforeMigration')
    let preFreeze = diffSnapshots(before, s1)
    const backupVsS1 = diffSnapshots(backupSnap, s1)
    const backupSourceOk = backupVsS1.changed.data.length === 0 && backupVsS1.changed.raw.length === 0 && backupVsS1.changed.identity.length === 0
    report.live.backupMatchesSource = { ok: backupVsS1.frozen, sourceOk: backupSourceOk, diff: backupVsS1 }
    // 正式模式：必须在备份后冻结；否则不搬
    if (mode === 'go' && (!preFreeze.frozen || !backupVsS1.frozen)) {
      const srcFrozen0 = preFreeze.changed.data.length === 0 && preFreeze.changed.raw.length === 0 && preFreeze.changed.identity.length === 0
      const stateFrozen0 = preFreeze.changed.oldRoot.length === 0
      report.live.freeze = {
        ok: false,
        sourceFrozen: srcFrozen0,
        stateFrozen: stateFrozen0,
        beforeMigration: { frozen: preFreeze.frozen, diff: preFreeze },
        afterMigration: null,
        overall: { frozen: false, diff: preFreeze },
        note: '正式模式：迁移前 live 未冻结，已中止搬迁',
      }
      report.live.beforeMigration = s1
      addAssertion(report, 'live_frozen', false, '正式模式迁移前 live 仍在写或备份与迁移源不一致：' + describeDiff(preFreeze) + (backupVsS1.frozen ? '' : '；备份↔迁移源：' + describeDiff(backupVsS1)))
      report.error = { message: 'live_not_frozen_before_migration: ' + describeDiff(preFreeze), phase: 'pre-migration-freeze' }
      throw new Error('live_not_frozen_before_migration')
    }

    // 3) 调 fusion-dryrun.mjs
    report.phase = 'migration'
    const attempts = []
    let rr = null
    let s2 = null
    const maxAttempts = mode === 'rehearsal' ? 3 : 1
    for (let i = 1; i <= maxAttempts; i++) {
      s1 = snapshotLive('beforeMigration')
      if (i > 1) { report.live.beforeMigration = s1 }
      const attemptStart = Date.now()
      rr = runFusionOnce(target, attemptStart)
      s2 = snapshotLive('after')
      attempts.push({
        attempt: i, startedAt: new Date(attemptStart).toISOString(), exitCode: rr.exitCode, ok: rr.ok,
        durationMs: rr.durationMs, reportFresh: rr.reportFresh,
        reportPass: rr.report?.pass ?? null,
        copyIntegrity: (rr.report?.assertions || []).find((a) => a.name === 'copy_integrity')?.ok ?? null,
        liveFrozenGate: rr.report?.liveFrozenGate?.ok ?? null,
        driftFailure: fusionDriftFailure(rr),
        stderrTail: rr.ok ? undefined : rr.stderrTail.slice(-800),
      })
      if (rr.ok) break
      if (mode === 'rehearsal' && i < maxAttempts && fusionDriftFailure(rr)) {
        sleepSync(1200 * i)
        continue
      }
      break
    }
    report.live.beforeMigration = s1
    report.live.after = s2
    const preFreezeFinal = diffSnapshots(before, s1)
    const postFreeze = diffSnapshots(s1, s2)
    const overall = diffSnapshots(before, s2)
    const sourceFrozen = overall.changed.data.length === 0 && overall.changed.raw.length === 0 && overall.changed.identity.length === 0
    const stateFrozen = overall.changed.oldRoot.length === 0
    report.live.freeze = {
      ok: preFreezeFinal.frozen && postFreeze.frozen,
      sourceFrozen,
      stateFrozen,
      beforeMigration: { frozen: preFreezeFinal.frozen, diff: preFreezeFinal },
      afterMigration: { frozen: postFreeze.frozen, diff: postFreeze },
      overall: { frozen: overall.frozen, diff: overall },
      backupMatchesSource: report.live.backupMatchesSource,
      note: preFreezeFinal.frozen && postFreeze.frozen ? 'live 全程未变化' : `迁移源冻结=${sourceFrozen}；旧根状态冻结=${stateFrozen}；${describeDiff(overall)}`,
    }
    report.live.rawAppendOnly = rawAppendOnlyCheck(s1, s2)
    report.live.freeze.ok = postFreeze.frozen && preFreezeFinal.frozen
    const outDir = fusionOutDir(target)
    const reportPath = P(outDir, 'migrate-report.json')
    const manifestPath = P(target, 'manifest.json')
    const reportJson = readJson(reportPath, null)
    const reportFresh = rr.reportFresh
    const manifest = readJson(manifestPath, null)
    report.migration = {
      command: `FUSION_MIGRATE_ROOT=${showPath(target)} FUSION_MIGRATE_APPLY=1 FUSION_MIGRATE_REPLACE=1 node scripts/fusion-dryrun.mjs`,
      env: { FUSION_MIGRATE_ROOT: target, FUSION_MIGRATE_APPLY: '1', FUSION_MIGRATE_REPLACE: '1' },
      attempts,
      exitCode: rr.exitCode,
      signal: rr.signal,
      ok: rr.ok,
      durationMs: attempts.reduce((s, x) => s + (x.durationMs || 0), 0),
      reportPath: reportFresh && existsSync(reportPath) ? reportPath : null,
      report: reportFresh ? reportJson : null,
      reportFresh,
      manifestPath: existsSync(manifestPath) ? manifestPath : null,
      manifest,
      stdoutTail: rr.stdoutTail,
      stderrTail: rr.stderrTail,
      error: rr.error || null,
      preservedTargetFiles: [],
    }
    addAssertion(report, 'migration_exit_0', rr.exitCode === 0, `fusion-dryrun exit=${rr.exitCode}（尝试 ${attempts.length} 次，耗时 ${((report.migration.durationMs || 0) / 1000).toFixed(1)}s）`)
    addAssertion(report, 'migration_report_pass', !!report.migration.report?.pass, report.migration.report ? `fusion 报告 pass=${report.migration.report.pass}；断言 ${(report.migration.report.assertions || []).filter((a) => a.ok).length}/${(report.migration.report.assertions || []).length}${report.migration.reportFresh ? '' : '（报告非本次生成）'}` : '无 fusion 报告')
    const copyIntegrity = (report.migration.report?.assertions || []).find((a) => a.name === 'copy_integrity')
    addAssertion(report, 'migration_copy_integrity', copyIntegrity?.ok === true, copyIntegrity ? copyIntegrity.detail : '无 copy_integrity 断言')
    // 多海 / 每海独立胎 / pins 合并对齐（与 autoBootstrap 同语义；旧版会克隆全局胎，这里必须拦住）
    const msa = multiSeaAlignment(report.migration.report, target)
    addAssertion(report, 'migration_multi_sea_identity', msa.ok, msa.ok
      ? `每海独立胎对齐：${msa.records} 海（${(report.migration.report?.seas_migrated || []).filter((r) => r.sea !== 'main').map((r) => `${r.sea}:${r.identity?.source || '?'}`).join('、') || '仅 main'}）；pins 合并 [${(report.migration.report?.pins?.mergedIds || []).join(',')}]；非 main 不串全局/main 胎与 pins`
      : '多海/胎/pins 对齐问题：' + msa.problems.join('；'))

    // 4) 目标预存保留：REPLACE 重建后，把不冲突的预存文件放回目标（冲突的文件只留档在 backup/target-pre）
    report.phase = 'target-inspect'
    report.migration.skippedTargetPre = []
    for (const rel of (backup.targetPre || [])) {
      const src = P(backup.dir, 'target-pre', rel)
      const dest = P(target, rel)
      if (existsSync(dest)) { report.migration.skippedTargetPre.push(rel); continue }
      try {
        mkdirSync(dirname(dest), { recursive: true })
        copyFileSync(src, dest)
        report.migration.preservedTargetFiles.push(rel)
      } catch (e) {
        report.migration.preservedTargetFilesError = (report.migration.preservedTargetFilesError ? report.migration.preservedTargetFilesError + '; ' : '') + rel + ': ' + String(e?.message || e)
      }
    }
    if ((backup.targetPre || []).length) {
      addAssertion(report, 'target_pre_preserved', report.migration.preservedTargetFiles.length + report.migration.skippedTargetPre.length === backup.targetPre.length && !report.migration.preservedTargetFilesError, `目标预存 ${backup.targetPre.length} 个：保留 ${report.migration.preservedTargetFiles.length} 个${report.migration.skippedTargetPre.length ? '；冲突仅留档 ' + report.migration.skippedTargetPre.join(', ') : ''}${report.migration.preservedTargetFilesError ? '；错误 ' + report.migration.preservedTargetFilesError : ''}`)
    }
    const targetInfo = inspectTarget(target)
    report.targetInfo = targetInfo

    // 5) 对账
    report.phase = 'reconcile'
    const rawPrefix = rawPrefixConsistent(P(target, 'seas', 'main', 'raw'), LIVE_RAW, targetInfo.raw, s2.raw)
    const rec = reconcileAll({
      target: targetInfo,
      snapshots: { before, beforeMigration: s1, after: s2 },
      mode, rawPrefix, rawAppend: report.live.rawAppendOnly,
    })
    report.reconciliation = { rows: rec.rows, assertions: rec.assertions, rawPrefix, baseline: { before: before.at, beforeMigration: s1.at, after: s2.at } }
    for (const a of rec.assertions) addAssertion(report, a.name, a.ok, a.detail)
    // 目标结构 / 敏感 / 与 fusion 报告内部一致
    const reqStructure = ['data', 'rawDir', 'identityJson', 'persona', 'episodes', 'manifest', 'ledger', 'opsTurns', 'state']
    const missingStructure = reqStructure.filter((k) => !targetInfo.structure[k])
    addAssertion(report, 'target_structure', missingStructure.length === 0, missingStructure.length ? '缺：' + missingStructure.join(', ') : `目标结构完整（${reqStructure.length} 项）；state=${(targetInfo.stateFiles || []).join(',')}`)
    addAssertion(report, 'target_no_keys', (targetInfo.sensitive || []).length === 0, targetInfo.sensitive.length ? '目标含敏感文件：' + targetInfo.sensitive.join(', ') : '目标无 provider/key/token/lease')
    const man = report.migration.manifest
    if (man && targetInfo.counts) {
      const internal = {
        counts: COUNT_KEYS.every((k) => targetInfo.counts[k] === man.counts?.[k]),
        raw: targetInfo.raw.fileCount === man.raw?.files && targetInfo.raw.lines === man.raw?.lines && targetInfo.raw.bytes === man.raw?.bytes,
        identityVersion: targetInfo.identity.version === man.identity?.version,
        episodes: targetInfo.identity.episodesLines === man.episodes?.total,
      }
      addAssertion(report, 'migration_internal_counts', Object.values(internal).every(Boolean), `目标 vs fusion manifest：counts=${internal.counts} raw=${internal.raw} identityVersion=${internal.identityVersion} episodes=${internal.episodes}（卡 ${targetInfo.counts.total}/边 ${targetInfo.counts.edges}；raw ${targetInfo.raw.fileCount}/${targetInfo.raw.lines}/${targetInfo.raw.bytes}；episodes ${targetInfo.identity.episodesLines}）`)
    } else {
      addAssertion(report, 'migration_internal_counts', false, '缺 fusion manifest 或目标 counts，无法内部对账')
    }
    // 摘要
    const b = before.data.counts || {}
    const a = s2.data.counts || {}
    const t = targetInfo.counts || {}
    report.reconciliation.summary = {
      data: { before: before.data.sha256, target: targetInfo.dataSha256, after: s2.data.sha256 },
      cards: { before: b.total, target: t.total, after: a.total },
      edges: { before: b.edges, target: t.edges, after: a.edges },
      evidence: { before: b.evidence, target: t.evidence, after: a.evidence },
      needsReview: { before: b.needsReview, target: t.needsReview, after: a.needsReview },
      superseded: { before: b.superseded, target: t.superseded, after: a.superseded },
      rules: { before: b.rules, target: t.rules, after: a.rules },
      promises: { before: b.promises, target: t.promises, after: a.promises },
      raw: {
        files: { before: before.raw.fileCount, target: targetInfo.raw.fileCount, after: s2.raw.fileCount },
        lines: { before: before.raw.lines, target: targetInfo.raw.lines, after: s2.raw.lines },
        bytes: { before: before.raw.bytes, target: targetInfo.raw.bytes, after: s2.raw.bytes },
        sha: { before: before.raw.sha256, target: targetInfo.raw.sha256, after: s2.raw.sha256 },
      },
      identity: {
        version: { before: before.identity.version, target: targetInfo.identity.version, after: s2.identity.version },
        name: { before: before.identity.name, target: targetInfo.identity.name, after: s2.identity.name },
        relationship: { before: before.identity.relationship, target: targetInfo.identity.relationship, after: s2.identity.relationship },
        address: { before: before.identity.address, target: targetInfo.identity.address, after: s2.identity.address },
        episodesLines: { before: before.identity.episodesLines, target: targetInfo.identity.episodesLines, after: s2.identity.episodesLines },
      },
    }

    // 6) 冻结门禁（正式硬 / 演练非硬）；演练说明
    const frozen = report.live.freeze.ok === true
    if (mode === 'go') {
      addAssertion(report, 'live_frozen', frozen && overall.frozen, frozen ? 'live 全程冻结（S0=S1=S2）' : `live 未冻结（迁移源=${report.live.freeze.sourceFrozen} / 旧根状态=${report.live.freeze.stateFrozen}）：${describeDiff(overall)}`)
      addAssertion(report, 'migration_source_frozen', report.live.freeze.sourceFrozen === true, report.live.freeze.sourceFrozen ? 'data/raw/identity 全程未变' : `迁移源有写入：${describeDiff(overall)}`)
    } else {
      const srcNote = report.live.freeze.sourceFrozen === true
        ? `迁移源 data/raw/identity 全程未变；旧根状态被宿主更新 ${overall.changed.oldRoot.length} 个（${overall.changed.oldRoot.slice(0, 6).map((x) => x.file).join(', ')}${overall.changed.oldRoot.length > 6 ? '…' : ''}）；严格 live_frozen=false（正式切窗需停写）`
        : `迁移源仍有写入：${describeDiff(overall)}；不阻断演练`
      addAssertion(report, 'live_frozen', frozen, frozen ? '演练期间 live 全程未变化' : srcNote, false)
      addAssertion(report, 'migration_source_frozen', report.live.freeze.sourceFrozen === true, report.live.freeze.sourceFrozen ? 'data/raw/identity 全程未变' : `迁移源有写入：${describeDiff(overall)}`, false)
      addAssertion(report, 'rehearsal_only', !samePath(target, NEW_ROOT), `演练目标为 ${showPath(target)}；真实新根 ${showPath(NEW_ROOT)} 未写入`)
    }
    // 如果迁移失败/报告失败，补充错误标记
    if (!rr.ok) {
      report.error = { message: `migration_failed: exit=${rr.exitCode}`, phase: 'migration' }
    }
    // 备份与迁移源是否一致（演练仅记录）
    if (mode === 'rehearsal') {
      const bvs = diffSnapshots(backupSnap, s1)
      const bSrcOk = bvs.changed.data.length === 0 && bvs.changed.raw.length === 0 && bvs.changed.identity.length === 0
      addAssertion(
        report, 'backup_matches_migration_source', bSrcOk,
        bSrcOk
          ? (bvs.frozen ? '备份快照 == 迁移前 live 快照' : '迁移源 data/raw/identity 一致；旧根状态在备份后有更新（宿主机仍在写）：' + describeDiff(bvs))
          : '备份与迁移源 data/raw/identity 不一致：' + describeDiff(bvs),
        false,
      )
    }
    report.phase = 'done'
  } catch (e) {
    if (!report.error) report.error = { message: String(e?.stack || e), phase: report.phase || 'execute' }
    console.error('执行出错：' + String(e?.stack || e))
  } finally {
    // 演练清理：只在 rehearsal 且未 --keep-target；只清理本次目标与本次备份（目标已守卫为缺失/空）
    if (mode === 'rehearsal') {
      const keep = args.keepTarget === true
      const cleanup = { requested: !keep, keepTarget: keep, targetRemoved: false, backupRemoved: false, note: '' }
      const targetOwned = targetCheck.ok && samePath(target, targetCheck.target) && !samePath(target, NEW_ROOT) && isInside(target, DSH_DIR) && DRILL_RE.test(basename(target))
      if (!keep && targetOwned) {
        try { if (existsSync(target)) rmSync(target, { recursive: true, force: true }); cleanup.targetRemoved = !existsSync(target) } catch (e) { cleanup.note += '目标清理失败：' + String(e?.message || e) + '；' }
      } else if (keep) cleanup.note += '保留演练目标与备份（--keep-target）；'
      if (!keep && report.backupDir && isInside(report.backupDir, BASELINE_DIR) && basename(report.backupDir).startsWith('cutover-backup-')) {
        try { if (existsSync(report.backupDir)) rmSync(report.backupDir, { recursive: true, force: true }); cleanup.backupRemoved = !existsSync(report.backupDir) } catch (e) { cleanup.note += '备份清理失败：' + String(e?.message || e); }
      }
      report.cleanup = cleanup
      addAssertion(report, 'rehearsal_cleanup', keep ? true : (cleanup.targetRemoved && cleanup.backupRemoved), keep ? '--keep-target：保留目标与备份' : `targetRemoved=${cleanup.targetRemoved} backupRemoved=${cleanup.backupRemoved}${cleanup.note ? '；' + cleanup.note : ''}`)
    }
    finalizeReport(report)
    try { writeReportFile(report) } catch (e) { console.error('写报告失败：' + String(e?.stack || e)) }
    console.log(summarize(report))
  }
  rc = report.pass ? 0 : 1
  return rc
}

// ─────────────────────────────── 回滚模式 ───────────────────────────────
function rollbackFlow(args) {
  if (args.rehearsal) return usageError('--rollback 不能和 --rehearsal 同用')
  if (args.target) return usageError('--rollback 不接受 --target')
  if (args.dryRun && args.go) return usageError('--rollback --go 时不接受 --dry-run；只校验用 --rollback --manifest <json>')
  if (!args.manifest) return usageError('--rollback 必须带 --manifest <cutover-run-*.json>')
  const manifestPath = resolvePath(args.manifest, WORK)
  if (!existsSync(manifestPath)) return usageError('回滚清单不存在：' + showPath(manifestPath))
  let rep
  try { rep = JSON.parse(readFileSync(manifestPath, 'utf8')) } catch (e) { return usageError('回滚清单不是合法 JSON：' + String(e?.message || e)) }
  const rb = rep.rollback
  if (!rb || !Array.isArray(rb.files) || rb.files.length === 0) return usageError('清单里没有 rollback.files（需要 cutover-run-*.json）')
  // 路径对齐：必须是本机旧根
  const exp = { data: LIVE_DATA, rawDir: LIVE_RAW, identityDir: IDENTITY_DIR, oldRootDir: DSH_DIR }
  const badPaths = []
  if (!samePath(rb.livePaths?.data, exp.data)) badPaths.push('data')
  if (!samePath(rb.livePaths?.rawDir, exp.rawDir)) badPaths.push('rawDir')
  if (!samePath(rb.livePaths?.identityDir, exp.identityDir)) badPaths.push('identityDir')
  if (!samePath(rb.livePaths?.oldRootDir, exp.oldRootDir)) badPaths.push('oldRootDir')
  if (badPaths.length) return usageError('回滚清单 livePaths 与本机不一致：' + badPaths.join(', ') + '（只允许本机旧根）')
  // 校验备份文件 sha
  const checks = []
  const mismatches = []
  let ok = true
  for (const f of rb.files) {
    const exists = existsSync(f.backup)
    const sha = exists ? shaFile(f.backup) : null
    const match = exists && sha === f.sha256
    if (!match) { ok = false; mismatches.push({ kind: f.kind, rel: f.rel, backup: f.backup, exists, expected: f.sha256, actual: sha }) }
    checks.push({ kind: f.kind, rel: f.rel, ok: match })
  }
  const targetPre = rb.files.filter((f) => f.kind === 'target-pre').length
  const restoreFiles = rb.files.filter((f) => f.kind !== 'target-pre')
  console.log('===== cutover-execute · rollback 校验 =====')
  console.log(`清单：${manifestPath}`)
  console.log(`备份目录：${rb.backupDir}（存在=${existsSync(rb.backupDir)}）`)
  console.log(`文件：${rb.files.length} 个（可恢复 ${restoreFiles.length}；target-pre 不回灌 ${targetPre}）；sha 校验 ${ok ? 'PASS' : 'FAIL'}（不一致 ${mismatches.length}）`)
  console.log(`校验范围：live-data 1 / raw ${restoreFiles.filter((f) => f.kind === 'live-raw').length} / identity ${restoreFiles.filter((f) => f.kind === 'identity').length} / old-root ${restoreFiles.filter((f) => f.kind === 'old-root').length}`)
  if (!ok) {
    console.error('拒绝：备份 sha 不一致或文件缺失：' + JSON.stringify(mismatches.slice(0, 5)))
    return 1
  }
  if (!args.go || !args.confirmRollback) {
    console.log('校验通过（未写盘）。真正回滚（写旧根）：')
    console.log(`  node scripts/cutover-execute.mjs --rollback --manifest ${showPath(manifestPath)} --go --confirm-rollback`)
    console.log('新根不删；只恢复旧根 data/raw/identity/旧根状态白名单；target-pre 不回灌。')
    return 0
  }
  // 真正回滚
  printStopWriteNotice(gatherContext())
  const rollbackStamp = localStamp()
  const preDir = P(rb.backupDir, `rollback-pre-${rollbackStamp}`)
  const preCopies = []
  for (const f of restoreFiles) {
    const dest = f.kind === 'live-data' ? LIVE_DATA
      : f.kind === 'live-raw' ? P(LIVE_RAW, f.rel.replace(/^raw\//, ''))
      : f.kind === 'identity' ? P(IDENTITY_DIR, f.rel)
      : f.kind === 'old-root' ? P(DSH_DIR, f.rel) : null
    if (!dest) continue
    if (existsSync(dest)) {
      const preDest = P(preDir, dest.replace(/^[A-Za-z]:[\\/]/, '').replace(/\\/g, '/'))
      mkdirSync(dirname(preDest), { recursive: true })
      copyFileSync(dest, preDest)
      preCopies.push({ source: dest, backup: preDest, sha256: shaFile(preDest), bytes: statSync(preDest).size })
    }
  }
  // 恢复顺序：raw → identity → old-root → data（data 最后落）
  const order = ['live-raw', 'identity', 'old-root', 'live-data']
  const restored = []
  for (const kind of order) {
    for (const f of restoreFiles.filter((x) => x.kind === kind)) {
      const dest = kind === 'live-data' ? LIVE_DATA
        : kind === 'live-raw' ? P(LIVE_RAW, f.rel.replace(/^raw\//, ''))
        : kind === 'identity' ? P(IDENTITY_DIR, f.rel)
        : P(DSH_DIR, f.rel)
      mkdirSync(dirname(dest), { recursive: true })
      copyFileSync(f.backup, dest)
      const sha = shaFile(dest)
      restored.push({ kind, rel: f.rel, dest, sha256: sha, expected: f.sha256, ok: sha === f.sha256 })
    }
  }
  const restoreOk = restored.every((x) => x.ok)
  const data = readJson(LIVE_DATA, null)
  const counts = data ? countData(data) : null
  const raw = rawDirStats(LIVE_RAW)
  const identity = identityStats(IDENTITY_DIR)
  const verify = {
    dataCounts: sameJson(counts, rb.verify?.counts),
    dataSha: shaFile(LIVE_DATA) === rb.verify?.dataSha256,
    raw: raw.fileCount === rb.verify?.raw?.fileCount && raw.lines === rb.verify?.raw?.lines && raw.bytes === rb.verify?.raw?.bytes && raw.sha256 === rb.verify?.raw?.sha256,
    identityVersion: identity.version === rb.verify?.identityVersion,
    identityFiles: ID_COPIED_FILES.every((n) => (identity.files[n]?.sha256 || null) === (rb.verify?.identityFiles?.[n] || null)),
  }
  const allOk = restoreOk && Object.values(verify).every(Boolean)
  const out = {
    schemaVersion: 1, tool: 'cutover-execute', mode: 'rollback', runId: `cutover-rollback-${rollbackStamp}`,
    createdAt: nowIso(), manifest: manifestPath, backupDir: rb.backupDir,
    restored: { files: restored.length, ok: restoreOk, results: restored },
    preRollbackBackup: { dir: preDir, files: preCopies },
    verify, counts, raw: { fileCount: raw.fileCount, lines: raw.lines, bytes: raw.bytes, sha256: raw.sha256 }, identity: { version: identity.version, name: identity.name, relationship: identity.relationship, address: identity.address },
    pass: allOk, note: '只恢复旧根；新根未删未改；target-pre 未回灌',
  }
  const outJson = P(BASELINE_DIR, `cutover-rollback-${rollbackStamp}.json`)
  const outMd = P(BASELINE_DIR, `cutover-rollback-${rollbackStamp}.md`)
  writeFileSync(outJson, JSON.stringify(out, null, 1), 'utf8')
  writeFileSync(outMd, [
    '# 识海切窗回滚执行报告', '',
    `- 时间：${out.createdAt}；清单：\`${showPath(manifestPath)}\``,
    `- 结果：**${allOk ? 'PASS' : 'FAIL'}**；恢复 ${restored.filter((x) => x.ok).length}/${restored.length} 文件；旧根写回前快照 \`${showPath(preDir)}\`（${preCopies.length} 文件）`,
    `- 校验：data sha/counts=${verify.dataSha}/${verify.dataCounts}；raw=${verify.raw}；identity v${identity.version}（version=${verify.identityVersion} files=${verify.identityFiles}）`,
    `- 数字：卡 ${counts?.total} / 活 ${counts?.alive} / 边 ${counts?.edges} / 带原话 ${counts?.evidence} / 待复核 ${counts?.needsReview} / 旧值 ${counts?.superseded}；raw ${raw.fileCount} 文件 / ${raw.lines} 行`,
    '- 新根 ~/.dsh/consciousness 未删未改；target-pre 未回灌。', '',
  ].join('\n'), 'utf8')
  console.log(`回滚完成：${allOk ? 'PASS' : 'FAIL'}；恢复 ${restored.filter((x) => x.ok).length}/${restored.length} 文件；旧根写回前快照 ${preDir}（${preCopies.length} 文件）`)
  console.log(`报告：${outMd} | ${outJson}`)
  return allOk ? 0 : 1
}

// ─────────────────────────────── 入口 ───────────────────────────────
function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.help) { console.log(HELP); return 0 }
  if (args.unknown.length) return usageError('未知参数：' + args.unknown.join(' '))
  if (args.errors.length) return usageError(args.errors.join('；'))

  // 模式校验：默认拒绝
  if (args.rollback) {
    if (args.confirmCut) return usageError('--confirm-cut 只用于 --go 切窗；回滚请用 --confirm-rollback')
    if (args.go && !args.confirmRollback) return usageError('回滚真正写盘必须同时带 --go --confirm-rollback；只校验请用 --rollback --manifest <json>')
    if (args.confirmRollback && !args.go) return usageError('--confirm-rollback 只能与 --go 同用')
    return rollbackFlow(args)
  }
  if (args.confirmRollback) return usageError('--confirm-rollback 只用于 --rollback')
  if (args.manifest) return usageError('--manifest 只用于 --rollback')
  const modeCount = [args.dryRun, args.rehearsal, args.go].filter(Boolean).length
  if (modeCount === 0) return usageError('默认拒绝：必须显式 --dry-run、--rehearsal --target <dir>，或 --go --confirm-cut')
  if (modeCount > 1) return usageError('模式互斥：--dry-run / --rehearsal / --go 只能选一个')
  if (args.go) {
    if (args.confirmCut !== true) return usageError('正式模式必须同时带 --go --confirm-cut；--go 单独出现一律拒绝')
    if (args.keepTarget) return usageError('--keep-target 只用于 --rehearsal')
    return executeFlow(args, 'go')
  }
  if (args.confirmCut) return usageError('--confirm-cut 只能与 --go 同用（正式切窗）')
  if (args.rehearsal) {
    if (args.go) return usageError('--rehearsal 不能与 --go 同用')
    return executeFlow(args, 'rehearsal')
  }
  if (args.dryRun) {
    if (args.keepTarget) return usageError('--keep-target 只用于 --rehearsal')
    return dryRunFlow(args)
  }
  return usageError('默认拒绝')
}

process.exit(main())
