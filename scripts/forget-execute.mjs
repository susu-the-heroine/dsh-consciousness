#!/usr/bin/env node
/**
 * forget-execute —— 真删除 D2 执行器（离线，v1）
 * ================================================
 * 默认 **dry-run**（零写数据根）：打印计划、manifestId、旧根命中/锁/DSH 检查、待清文件数。
 * apply 必须：`--apply --confirm "FORGET <manifestId>"`（manifestId 来自 --manifest 或 --manifest-id）；
 *           无 live 写锁 / 无 DSH 持有（仅真实默认根检查 DSH）/ 旧根命中默认 block（--include-legacy 才清）。
 * 安全：不新建含被删正文的备份（只记 sha256）；收据/journal 不落正文；原子替换 + forget.lock；
 *       apply 后复扫（forget-audit --verify --allow-missing）；有 hit/unknown 或旧根残留 → exit 非 0。
 * V2/V7 不假装（列 missing）；做不干净的层（如 vectors.bin 备份）如实进 uncovered。
 *
 * 退出码：0 成功（dry-run 出计划 / apply 全清）；1 未全清/未完成；2 参数或 confirm 错误；3 内部错误；4 安全拒绝（锁/DSH/旧根/基线/HMAC）。
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, appendFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pathToFileURL } from 'node:url'
import {
  D2_VERSION, ERASED, atomicWriteJson, acquireForgetLock, releaseForgetLock, resolveExecPaths, detectLocks,
  cleanDataJson, cleanRawFile, cleanVectors, cleanGenericFile, cleanSqlite, planFromAudit, patternsOf,
  journalAppend, sha256, sha256File, relHome, isPidAlive, HOST_UNCOVERED,
} from '../lib/forget-execute.js'
import { manifestIdFor, resolveHmacKey, signManifest, verifyManifestHmac } from '../lib/forget-manifest.js'
import { scanSidecars, scrubSidecars } from '../lib/sidecar-clean.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const AUDIT = join(HERE, 'forget-audit.mjs')
const USAGE = `forget-execute —— 真删除 D2 执行器（默认 dry-run；只对离线/停写的沙箱根 apply）

用法：
  node scripts/forget-execute.mjs --id <id> [--sea main] [--home <dir>] [--root auto|new|old] [--json]
  node scripts/forget-execute.mjs --id <id> --apply --confirm "FORGET <manifestId>" [--manifest <path> | --manifest-id <id>] [--include-legacy] [--json]

要点：
  --dry-run（默认）       只出计划：不写数据根；可加 --emit-manifest 写 plan manifest 到 --forget-dir
  --apply                 真执行；必须 --confirm "FORGET <manifestId>"；先检写锁/DSH/旧根/HMAC/基线
  --include-legacy        旧根有命中时默认 block；显式给才按同规则清理旧根（仍会复扫旧根）
  --no-sidecars           只扫描报告日志侧车、不清理（默认会把 audit/search/refusal/inject/pick 里命中行替换为删除占位；H207 起为默认）
  --include-sidecars      兼容旧参数（等于默认；与 --no-sidecars 互斥）
  --manifest <path>       读 D4 写出的 manifest：校验 HMAC、id/sea、data.json 基线 sha256 未变
  --manifest-id <id>      没有 manifest 文件时用；dry-run 也会打印建议 manifestId
  --emit-manifest         dry-run 时写 plan manifest（不含正文）到 <forget-dir>/<manifestId>/manifest.json
  --manifest-out <path>   指定 plan manifest 路径（配合 --emit-manifest）
  --forget-dir <dir>      收据/journal/锁/manifest 根，默认 <home>/.dsh/consciousness-forget
  --allow-orphan          目标不在 data.json 时仍允许 apply（默认拒绝）
  --allow-legacy-unverified 旧根有 unknown 层时仍允许（默认只把 unknown 列 uncovered，不阻断；hit 仍阻断）
  --json                  机器可读输出
  --confirm <token>       apply 必须；必须精确等于 "FORGET <manifestId>"
退出码：0 成功/全清；1 未全清；2 参数/confirm 错；3 内部错误；4 安全拒绝（锁/DSH/旧根/基线/HMAC/目标缺失）。
`
const V_FLAGS = new Set(['id', 'sea', 'home', 'root', 'manifest', 'manifest-id', 'confirm', 'forget-dir', 'manifest-out'])
const B_FLAGS = new Set(['apply', 'dry-run', 'include-legacy', 'include-sidecars', 'no-sidecars', 'emit-manifest', 'json', 'allow-orphan', 'allow-legacy-unverified', 'help', 'version'])
function parseArgs(argv) {
  const out = {}, errs = []
  for (let i = 0; i < argv.length; i++) {
    let a = argv[i]
    if (a === '-h') a = '--help'
    if (a === '-j') a = '--json'
    if (!a.startsWith('--')) { errs.push('无法识别的参数：' + a); continue }
    let key = '', val; const eq = a.indexOf('=')
    if (eq > 0) { key = a.slice(2, eq); val = a.slice(eq + 1) } else key = a.slice(2)
    if (B_FLAGS.has(key)) { if (val !== undefined) { errs.push('--' + key + ' 不接受值'); continue } out[key] = true; continue }
    if (!V_FLAGS.has(key)) { errs.push('未知参数：--' + key); continue }
    if (val === undefined) { if (i + 1 >= argv.length) { errs.push('--' + key + ' 缺值'); continue } val = argv[++i] }
    out[key] = val
  }
  return { out, errs }
}
const isSeaName = (s) => { const t = String(s ?? ''); return !!t && t.length <= 64 && !/[\\/:*?"<>|\x00-\x1f]/.test(t) && t !== '.' && t !== '..' && !t.endsWith('.') && !t.endsWith(' ') }

function auditCli({ home, sea, id, root, patternsFile = null, verify = false, allowMissing = false }) {
  const args = [AUDIT, '--home', home, '--sea', sea, '--id', String(id), '--root', root, '--json']
  if (patternsFile) args.push('--patterns-file', patternsFile)
  if (verify) args.push('--verify')
  if (allowMissing) args.push('--allow-missing')
  const r = spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 180000, windowsHide: true, maxBuffer: 128 * 1024 * 1024 })
  let j = null
  try { j = JSON.parse(String(r.stdout || '')) } catch {}
  return { code: r.status, json: j, stderr: String(r.stderr || '').slice(-500) }
}

function writePatternsTemp(patterns) {
  const dir = mkdtempSync(join(tmpdir(), 'forget-exec-patterns-'))
  const f = join(dir, 'patterns.txt')
  writeFileSync(f, patterns.map((x) => String(x)).join('\n') + '\n', { encoding: 'utf8', mode: 0o600 })
  return { dir, file: f }
}

function dshRunning() {
  try {
    if (process.platform === 'win32') {
      const r = spawnSync('tasklist.exe', ['/FI', 'IMAGENAME eq DeepSeek Harness.exe', '/NH'], { encoding: 'utf8', timeout: 8000, windowsHide: true })
      return /DeepSeek Harness/i.test(String(r.stdout || ''))
    }
    const r = spawnSync('ps', ['-eo', 'comm'], { encoding: 'utf8', timeout: 8000 })
    return /deepseek.?harness|dsh/i.test(String(r.stdout || ''))
  } catch { return false }
}

/* ---------------- V2 语义探针 / V7 恢复测试（临时沙箱；只读） ---------------- */
const LIB_DIR = join(HERE, '..', 'lib')
function probeEnv(home, rootDir) {
  const env = {}
  for (const [k, v] of Object.entries(process.env)) if (!/^(DSH_|C2_|FUSE_|CONSCIOUSNESS_)/.test(k)) env[k] = v
  return {
    ...env, USERPROFILE: home, HOME: home, TMP: join(home, 'tmp'), TEMP: join(home, 'tmp'),
    ...(rootDir ? { CONSCIOUSNESS_HOME: rootDir } : {}),
    C2_KERNEL: 'off', C2_FUSION_PANEL: '0', C2_NO_MONITOR: '1', C2_NO_WARM: '1', C2_NO_VECTOR_BACKFILL: '1',
    C2_NO_REFUSAL_LOG: '1', C2_NO_EMBED: '1', DSH_AUTO_WRITE: '0', DSH_AUTO_EXTRACT: '0', DSH_SQLITE_MIRROR: '0', DSH_WRITER: 'js', C2_BACKUP_PRUNE: '0',
  }
}
function runProbe({ home, rootDir, queries, id, sea }) {
  try {
    const lib = pathToFileURL(join(LIB_DIR, 'forget-execute.js')).href
    const code = `import(${JSON.stringify(lib)}).then(m=>m.probeCli())`
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
      input: JSON.stringify({ queries, id, sea }), env: probeEnv(home, rootDir), encoding: 'utf8', timeout: 120000, windowsHide: true, maxBuffer: 32 * 1024 * 1024,
    })
    const line = String(r.stdout || '').split(/\r?\n/).filter((x) => x.startsWith('__PROBE__')).pop()
    let j = null; try { j = JSON.parse(String(line || '').slice('__PROBE__'.length)) } catch {}
    return j || { ok: false, hit: false, probes: [], error: 'probe-child-failed: ' + String(r.stderr || '').slice(-160) }
  } catch (e) { return { ok: false, hit: false, probes: [], error: String((e && e.message) || e).slice(0, 160) } }
}
function probeQueries(target = {}) {
  const q = []
  const add = (s, n) => { const t = String(s || '').trim(); if (t.length >= 4) q.push(n ? t.slice(0, n) : t) }
  add(target.title); add(target.title, 12)
  add(target.text, 16); add(target.text, 12); add(target.text ? String(target.text).slice(-16) : '', 16)
  if (target.evidenceRef && target.evidenceRef.quote) { add(target.evidenceRef.quote, 16); add(target.evidenceRef.quote, 12) }
  return [...new Set(q)].filter((x) => x.length >= 4)
}
function hostRows() { return HOST_UNCOVERED.map((u) => ({ id: u.layer, name: u.path, why: u.reason })) }
/** 用 V2/V7 探针结果覆盖 verify 行并重算阻断/未覆盖。 */
function overrideVerify(verify, { v2 = null, v7 = null } = {}) {
  if (!verify || !Array.isArray(verify.rows)) return verify
  const upd = (rid, status, detail, notes) => {
    const r = verify.rows.find((x) => x.id === rid)
    if (!r) return
    r.status = status
    r.blocking = status === 'hit' || status === 'unknown' || status === 'missing'
    r.detail = detail
    if (notes) r.notes = notes
    r.probed = true
  }
  if (v2) upd('V2', v2.status, v2.detail, v2.notes)
  if (v7) upd('V7', v7.status, v7.detail, v7.notes)
  verify.blocking = verify.rows.filter((r) => r.blocking).map((r) => r.id)
  verify.allClear = verify.blocking.length === 0
  verify.exitCode = verify.allClear ? 0 : 1
  const missing = verify.rows.filter((r) => r.status === 'missing').map((r) => ({ id: r.id, name: r.name, why: 'not_covered' }))
  const keep = (verify.uncovered || []).filter((u) => !['V2', 'V7', 'host', 'sidecar'].includes(String(u.id || '')))
  verify.uncovered = [...missing, ...keep, ...hostRows()]
  return verify
}
/** V7：从最新 + 随机旧 data 备份恢复到独立临时根，直接扫描 + 语义探针确认目标不出现。 */
function runV7({ home, paths, patterns = [], id, sea, queries = [], manifestId = '' }) {
  const out = { status: 'clean', detail: '', restored: [], probes: [], note: '' }
  let names = []
  try { names = readdirSync(paths.backupDir).filter((n) => /\.json$/i.test(n) && !/\.vectors\./i.test(n) && !n.startsWith('.')).sort() } catch {}
  if (!names.length) { out.detail = '无可恢复的 data 备份（空）→ V7 无目标可恢复，按 clean'; out.note = 'no-data-backups'; return out }
  const seed = [...String(manifestId || 'x')].reduce((a, c) => a + c.charCodeAt(0), 0)
  const pick = [names[names.length - 1]]
  if (names.length > 1) pick.push(names[seed % (names.length - 1)])
  for (const nm of [...new Set(pick)]) {
    const src = join(paths.backupDir, nm)
    let raw = ''
    try { raw = readFileSync(src, 'utf8') } catch (e) { out.status = 'unknown'; out.detail = '备份读不了：' + nm; return out }
    const directHit = patterns.some((p) => p && raw.includes(p)) || new RegExp('"id"\\s*:\\s*' + Number(id) + '\\b').test(raw)
    let tmp = null, probe = null
    try {
      tmp = mkdtempSync(join(tmpdir(), 'forget-restore-'))
      const root = join(tmp, '.dsh', 'consciousness')
      const sd = join(root, 'seas', sea)
      mkdirSync(join(sd, 'raw'), { recursive: true }); mkdirSync(join(root, 'identity'), { recursive: true })
      writeFileSync(join(sd, 'data.json'), raw)
      writeFileSync(join(root, 'identity', 'identity.json'), JSON.stringify({ version: 1, name: 'restore', relationship: '', tone: { address: 'restore' }, boundaries: [], goals: [], projects: [] }))
      writeFileSync(join(root, 'identity', 'persona.json'), JSON.stringify({ text: '' }))
      for (const f of ['self.jsonl', 'narrative.jsonl', 'episodes.jsonl', 'identity.jsonl']) writeFileSync(join(root, 'identity', f), '')
      probe = runProbe({ home: tmp, rootDir: root, queries, id, sea })
    } catch (e) { probe = { ok: false, hit: false, probes: [], error: String((e && e.message) || e).slice(0, 120) } }
    finally { try { if (tmp) rmSync(tmp, { recursive: true, force: true }) } catch {} }
    const probeHit = !!(probe && probe.hit)
    const probeOk = !!(probe && probe.ok && !probe.hit && !probe.error)
    out.restored.push({ backup: nm, direct_scan_hit: !!directHit, probe_hit: probeHit, probe_ok: probeOk, probe_errors: probe?.errors || 0, probe_error: probe?.error || null })
    if (directHit || probeHit) { out.status = 'hit'; out.detail = '恢复到临时根后仍发现目标：' + nm; return out }
    if (!probeOk && !out.note) out.note = '恢复后语义探针未完全通过（' + String((probe && (probe.error || 'errors=' + probe.errors)) || '') + '）；直接扫描未见目标'
  }
  out.status = 'clean'
  out.detail = `恢复到独立临时根 ${out.restored.length} 份（最新+随机旧）后：直接扫描 + 语义探针均未见目标` + (out.note ? '（' + out.note + '）' : '')
  return out
}

/** 清洗一个根：基于 pre-audit 结果逐层清；返回文件/动作/未覆盖（不落正文）。 */
async function cleanOneRoot({ rootKind, home, sea, id, manifestId, patterns = [], pre = null, now = Date.now() } = {}) {
  const paths = resolveExecPaths({ home, sea, rootKind })
  const res = { rootKind, home: relHome(home, paths.seaDir), actions: {}, files: [], uncovered: [], cleaned: false }
  const addFile = (f) => { if (f) res.files.push(f) }
  // 1) data.json
  if (existsSync(paths.dataPath)) {
    try {
      const r = cleanDataJson({ dataPath: paths.dataPath, id, manifestId, now, patterns })
      res.actions.data = r.stats
      addFile({ path: relHome(home, paths.dataPath), layer: 'data', op: 'rewrite-structure', beforeSha256: r.beforeSha, afterSha256: r.afterSha })
      addFile({ path: relHome(home, paths.dataPath) + '#tombstone', layer: 'data', op: 'tombstone', value: { id: Number(id), nextId: r.nextId } })
    } catch (e) { res.uncovered.push({ layer: 'data', reason: 'data.json 清洗失败：' + String((e && e.message) || e).slice(0, 120) }) }
  }
  // 2) 计划文件（raw/备份/杂备/导出/mirror/HTML）
  const plan = pre ? planFromAudit(pre, paths) : { files: [] }
  const patternsSafe = patterns
  for (const p of plan.files || []) {
    if (!existsSync(p)) continue
    if (resolve(p) === resolve(paths.dataPath)) continue
    const underRaw = resolve(p).startsWith(resolve(paths.rawDir) + sep)
    const underMirror = resolve(p).startsWith(resolve(paths.mirrorDir) + sep)
    const name = p.split(/[\\/]/).pop() || ''
    if (name === 'vectors.json' || name === 'vectors.idx.json' || name === 'vectors.bin' || name === 'vectors.queue.json' || name === 'sent.json') continue
    if (underMirror && /\.md$/i.test(name)) {
      // 镜像 md 可再生成；文件名可能带标题/id → 直接删除（不留标题在文件名里）
      const before = sha256File(p)
      try { rmSync(p, { force: true }); addFile({ path: relHome(home, p), layer: 'exports', op: 'delete-export', beforeSha256: before, afterSha256: null }); res.actions.exports = (res.actions.exports || 0) + 1 } catch (e) { res.uncovered.push({ layer: 'exports', reason: 'md 删除失败：' + relHome(home, p) }) }
      continue
    }
    try {
      const r = cleanGenericFile({ path: p, home, id, patterns: patternsSafe, layer: underRaw ? 'raw' : 'backup', now })
      if (r.op === 'uncovered') { res.uncovered.push({ layer: r.layer || 'backup', file: relHome(home, p), reason: r.reason || 'uncovered' }); continue }
      if (r.changed) addFile({ path: relHome(home, p), layer: r.layer || 'backup', op: r.op, beforeSha256: r.beforeSha256, afterSha256: r.afterSha256 })
      res.actions[r.layer || 'backup'] = (res.actions[r.layer || 'backup'] || 0) + (r.changed ? 1 : 0)
    } catch (e) { res.uncovered.push({ layer: 'backup', file: relHome(home, p), reason: 'clean-failed: ' + String((e && e.message) || e).slice(0, 100) }) }
  }
  // 3) raw 命中但不在 plan（如 evidence_ref 行/旧格式）：保险起见扫 raw 目录里含片段/目标 id 的文件（仅命中才写）
  try {
    if (existsSync(paths.rawDir)) {
      for (const n of readdirSync(paths.rawDir)) {
        if (!/\.jsonl$/.test(n) && !/\.bak/.test(n)) continue
        const p = join(paths.rawDir, n)
        try {
          const txt = readFileSync(p, 'utf8')
          if (!patterns.some((x) => x && txt.includes(x))) continue
          const r = cleanRawFile({ path: p, patterns, id })
          if (r.changed) { addFile({ path: relHome(home, p), layer: 'raw', op: 'rewrite-raw', beforeSha256: r.beforeSha, afterSha256: r.afterSha }); res.actions.raw = (res.actions.raw || 0) + 1 }
        } catch {}
      }
    }
  } catch {}
  // 4) 海内杂备里 data.* / raw-clean-* 等命中文件（audit hit_files 已列；补手扫 raw-clean/坏 JSON 兜底）
  try {
    for (const n of readdirSync(paths.seaDir)) {
      if (!/^data\.json\./.test(n) && !/^raw-clean-|^raw-.*\.bak/i.test(n)) continue
      const p = join(paths.seaDir, n)
      let st = null; try { st = statSync(p) } catch {}; if (!st || !st.isFile()) continue
      if (st.size > 64 * 1024 * 1024) { res.uncovered.push({ layer: 'backup_sea_misc', file: relHome(home, p), reason: 'too_large' }); continue }
      let buf; try { buf = readFileSync(p) } catch { continue }
      const txt = buf.includes(0) ? '' : buf.toString('utf8')
      const hit = patterns.some((x) => x && txt.includes(x)) || new RegExp('"id"\\s*:\\s*' + Number(id) + '\\b').test(txt)
      if (!hit) continue
      try {
        const r = cleanGenericFile({ path: p, home, id, patterns, layer: 'backup_sea_misc', now })
        if (r.op === 'uncovered') res.uncovered.push({ layer: 'backup_sea_misc', file: relHome(home, p), reason: r.reason })
        else if (r.changed) { addFile({ path: relHome(home, p), layer: 'backup_sea_misc', op: r.op, beforeSha256: r.beforeSha256, afterSha256: r.afterSha256 }); res.actions.backup_sea_misc = (res.actions.backup_sea_misc || 0) + 1 }
      } catch (e) { res.uncovered.push({ layer: 'backup_sea_misc', file: relHome(home, p), reason: 'clean-failed' }) }
    }
  } catch {}
  // 5) 向量（当前海 + 备份）
  try {
    const v = cleanVectors({ paths, id, patterns })
    res.actions.vectors = v.actions
    for (const f of v.files) addFile({ ...f, layer: 'vectors' })
    for (const u of v.uncovered) res.uncovered.push(u)
  } catch (e) { res.uncovered.push({ layer: 'vectors', reason: 'vectors 清洗失败：' + String((e && e.message) || e).slice(0, 120) }) }
  // 6) SQLite
  try {
    if (existsSync(paths.dbPath)) {
      const sq = await cleanSqlite({ dbPath: paths.dbPath, id, patterns, home, now })
      res.actions.sqlite = { deletedRows: sq.deletedRows, actions: sq.actions }
      for (const u of sq.uncovered) res.uncovered.push(u)
      if (sq.exists) addFile({ path: relHome(home, paths.dbPath), layer: 'sqlite', op: 'vacuum', beforeSha256: sq.beforeSha || null, afterSha256: sq.afterSha || null })
      if (!sq.ok) res.uncovered.push({ layer: 'sqlite', reason: 'sqlite 清理未完成（见 actions/uncovered）' })
    }
  } catch (e) { res.uncovered.push({ layer: 'sqlite', reason: String((e && e.message) || e).slice(0, 120) }) }
  // 7) 必要侧车（handoff.json 若命中片段则清洗；其余宿主/日志侧车列 uncovered）
  try {
    const hp = join(paths.seaDir, 'handoff.json')
    if (existsSync(hp)) {
      const txt = readFileSync(hp, 'utf8')
      if (patterns.some((x) => x && txt.includes(x))) {
        const r = cleanGenericFile({ path: hp, home, id, patterns, layer: 'sidecar', now })
        if (r.changed) addFile({ path: relHome(home, hp), layer: 'sidecar', op: r.op, beforeSha256: r.beforeSha256, afterSha256: r.afterSha256 })
      }
    }
  } catch {}
  // 8) 未覆盖（如实）
  for (const u of [
    { layer: 'host', reason: '宿主层不删：~/.dsh/sessions、~/.dsh/记忆、桌面其它文件、回收站/VSS/云同步' },
    { layer: 'sidecar', reason: '日志侧车不删：consciousness-audit.log/search-log/inject.log/pick-log/refusal-log/handoff 等（未见正文的按未覆盖列）' },
    { layer: 'sqlite_unknown', reason: 'SQLite 未知表/其他副本未盲删；见 post-verify 是否 hit' },
  ]) res.uncovered.push(u)
  res.cleaned = true
  return res
}

function redactPath(p, patterns) {
  let s = String(p || '')
  for (const pat of patterns || []) if (pat && s.includes(pat)) s = s.split(pat).join(ERASED)
  return s
}
function redactFiles(files, patterns) {
  return (files || []).map((f) => ({ ...f, path: redactPath(f.path, patterns) }))
}

async function main() {
  const { out: args, errs } = parseArgs(process.argv.slice(2))
  if (args.help) { process.stdout.write(USAGE); return 0 }
  if (args.version) { process.stdout.write(D2_VERSION + '\n'); return 0 }
  if (errs.length) { process.stderr.write('forget-execute: ' + errs.join('；') + '\n\n' + USAGE); return 2 }
  if (args.id === undefined) { process.stderr.write('forget-execute: 缺 --id\n'); return 2 }
  const idRaw = String(args.id).trim()
  if (!/^[1-9]\d*$/.test(idRaw) || !Number.isSafeInteger(Number(idRaw))) { process.stderr.write('forget-execute: --id 必须是正整数\n'); return 2 }
  const id = Number(idRaw)
  const sea = String(args.sea === undefined ? 'main' : args.sea)
  if (!isSeaName(sea)) { process.stderr.write('forget-execute: 识海名不合法：' + JSON.stringify(sea) + '\n'); return 2 }
  const homeRaw = args.home || process.env.C2_FORGET_HOME || homedir()
  const home = resolve(String(homeRaw))
  const rootArg = String(args.root || process.env.C2_FORGET_ROOT || 'auto').toLowerCase()
  if (!['auto', 'new', 'old'].includes(rootArg)) { process.stderr.write('forget-execute: --root 只能是 auto|new|old\n'); return 2 }
  const apply = !!args.apply
  if (args['dry-run'] && apply) { process.stderr.write('forget-execute: --dry-run 与 --apply 不能同时给\n'); return 2 }
const includeLegacy = !!args['include-legacy']
// H207（R-P0-06）：日志侧车默认一起清（删完不残留明文查询词/标题）；--no-sidecars 才退回只扫描报告。
if (args['no-sidecars'] && args['include-sidecars']) { process.stderr.write('forget-execute: --no-sidecars 与 --include-sidecars 不能同时给\n'); return 2 }
const includeSidecars = !args['no-sidecars']
  const forgetDir = resolve(String(args['forget-dir'] || process.env.C2_FORGET_DIR || join(home, '.dsh', 'consciousness-forget')))
  const now = new Date()
  // root 解析（与 audit 同规则）
  let rootKind = 'old'
  if (rootArg === 'old') rootKind = 'old'
  else if (rootArg === 'new') rootKind = 'new'
  else {
    const dsh = join(home, '.dsh')
    if (existsSync(join(dsh, 'consciousness', 'state', 'bootstrap.json')) || existsSync(join(dsh, 'consciousness', 'seas', 'main')) || existsSync(join(dsh, 'consciousness', 'seas', sea))) rootKind = 'new'
  }
  const otherKind = rootKind === 'new' ? 'old' : 'new'
  const paths = resolveExecPaths({ home, sea, rootKind })
  const otherPaths = resolveExecPaths({ home, sea, rootKind: otherKind })

  // 1) pre-audit 主根
  const pre = auditCli({ home, sea, id, root: rootKind })
  if (!pre.json) { process.stderr.write('forget-execute: pre-audit 失败（code=' + pre.code + '）：' + pre.stderr + '\n'); return 3 }
  const targetFound = !!pre.json.target?.found
  const patterns = patternsOf(pre.json)
  const blockers = []
  if (!targetFound && !args['allow-orphan']) blockers.push({ code: 'target-not-in-data', detail: '目标 id 不在 data.json；默认拒绝（确要清残留可加 --allow-orphan）' })
  if (!patterns.length && targetFound) {
    // 目标正文过短/特殊字符取不到片段：仍可按 id/结构清，但文本层会 unknown；允许但提示
    blockers.push({ code: 'no-text-patterns', detail: '取不到可用正文字段片段（目标正文过短/特殊字符）；文本层将无法保证清干净（可加 --patterns-file？本命令暂不支持；建议人工复核）', soft: true })
  }
  // 2) 旧根检查（命中默认 block；--include-legacy 才清）
  let legacy = { root_kind: otherKind, exists: false, target_found: false, residue_count: 0, residue_layers: [], unverified: [], audit: null, patternsTemp: null }
  let patternsTmp = null
  try {
    if (existsSync(otherPaths.seaDir) || existsSync(otherPaths.seasRoot)) {
      legacy.exists = true
      patternsTmp = writePatternsTemp(patterns)
      const la = auditCli({ home, sea, id, root: otherKind, patternsFile: patternsTmp.file })
      legacy.audit = la.json ? { residue_layers: la.json.summary?.residue_layers || [], residue_count: la.json.summary?.residue_count || 0, target_found: !!la.json.target?.found, unverified_layers: la.json.summary?.unverified_layers || [] } : null
      legacy.target_found = !!legacy.audit?.target_found
      legacy.residue_count = legacy.audit?.residue_count || 0
      legacy.residue_layers = legacy.audit?.residue_layers || []
      legacy.unverified = legacy.audit?.unverified_layers || []
      if (legacy.target_found || legacy.residue_count > 0) {
        if (!includeLegacy) blockers.push({ code: 'legacy-root-residue', detail: `旧根（${otherKind}）仍有命中：target=${legacy.target_found}，residue_layers=${legacy.residue_layers.join(',')}；默认阻断，确要同规则清旧根请加 --include-legacy` })
      }
    }
  } catch (e) { legacy.error = String((e && e.message) || e).slice(0, 160) }

  // 3) 锁 / DSH 持有
  const locks = detectLocks({ paths })
  for (const b of locks) blockers.push(b)
  const realHome = resolve(homedir())
  const isRealRoot = realHome.toLowerCase() === home.toLowerCase()
  let dsh = { checked: false, running: false, realRoot: isRealRoot }
  if (isRealRoot) {
    dsh.checked = true; dsh.running = dshRunning()
    if (dsh.running && String(process.env.C2_FORGET_ALLOW_DSH || '') !== '1') blockers.push({ code: 'dsh-running', detail: '检测到 DeepSeek Harness 进程仍在运行；停 DSH/离线后再 apply（或显式 C2_FORGET_ALLOW_DSH=1，风险自担）' })
  }

  // 4) manifest / manifestId / confirm
  let manifest = null, manifestId = null, manifestPath = null, manifestVerified = null
  if (args.manifest) {
    manifestPath = resolve(String(args.manifest))
    if (!existsSync(manifestPath)) { process.stderr.write('forget-execute: --manifest 不存在：' + manifestPath + '\n'); return 2 }
    try { manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) } catch (e) { process.stderr.write('forget-execute: manifest 不是合法 JSON\n'); return 2 }
    if (manifest.kind !== 'forget-manifest') { process.stderr.write('forget-execute: 不是 forget-manifest\n'); return 2 }
    manifestId = String(manifest.manifestId || '')
    if (!manifestId) { process.stderr.write('forget-execute: manifest 缺 manifestId\n'); return 2 }
    const keyInfo = resolveHmacKey({ env: process.env, forgetDir, write: false })
    if (manifest.hmac && manifest.hmac.value) {
      if (!keyInfo || !keyInfo.key) blockers.push({ code: 'manifest-key-missing', detail: 'manifest 带 HMAC，但找不到 key（C2_FORGET_HMAC_KEY / .hmac-key）；拒绝在未验签下 apply' })
      else {
        const v = verifyManifestHmac(manifest, keyInfo.key)
        manifestVerified = v.ok
        if (!v.ok) blockers.push({ code: 'manifest-hmac-mismatch', detail: 'manifest HMAC 校验失败：可能被改过' })
      }
    }
    if (Number(manifest.target?.id) !== id || String(manifest.target?.sea || 'main') !== sea) blockers.push({ code: 'manifest-target-mismatch', detail: `manifest 是 id=${manifest.target?.id}/sea=${manifest.target?.sea}，与本次 ${id}/${sea} 不一致` })
    if (manifest.target?.data_sha256) {
      const curSha = sha256File(paths.dataPath)
      if (curSha && curSha !== manifest.target.data_sha256 && String(process.env.C2_FORGET_ALLOW_DRIFT || '') !== '1') blockers.push({ code: 'baseline-drift', detail: 'data.json 相对 manifest 基线已变化（dry-run 后有人写过？）；停写并重跑 dry-run，或显式 C2_FORGET_ALLOW_DRIFT=1' })
    }
  }
  if (args['manifest-id']) {
    const mid = String(args['manifest-id'])
    if (!/^[A-Za-z0-9._-]{1,96}$/.test(mid)) { process.stderr.write('forget-execute: --manifest-id 不合法\n'); return 2 }
    if (manifestId && manifestId !== mid) blockers.push({ code: 'manifest-id-mismatch', detail: '--manifest-id 与 manifest 里的 manifestId 不一致' })
    manifestId = mid
  }
  if (!manifestId) manifestId = manifestIdFor({ sea, id, now })
  const expectConfirm = 'FORGET ' + manifestId
  const baselineDataSha = sha256File(paths.dataPath)
  let confirmOk = null
  if (apply) {
    if (args.confirm === undefined) { process.stderr.write('forget-execute: --apply 必须带 --confirm "' + expectConfirm + '"\n'); return 2 }
    confirmOk = String(args.confirm).trim() === expectConfirm
    if (!confirmOk) { process.stderr.write('forget-execute: --confirm 不匹配；需要精确的：' + expectConfirm + '\n'); return 2 }
    if (!args.manifest && !args['manifest-id']) { process.stderr.write('forget-execute: --apply 需要 --manifest <path> 或 --manifest-id <id>（dry-run 会打印建议 id；建议先 --emit-manifest）\n'); return 2 }
  }

  // 5) dry-run：出计划（不写数据根；--emit-manifest 才写 plan manifest 到 forget-dir）
  // 侧车日志里常见截断的查询词/标题（如 search 审计只记前 16 字）：只给侧车补短前缀，不动 data/raw 的 patterns。
  const sidecarPatterns = (() => {
    const out = [...patterns]
    try {
      const tg = pre.json.target || {}
      for (const s of [tg.title, tg.titleFull, tg.text]) {
        const t = String(s || '').replace(/\s+/g, '')
        if (t.length >= 8) for (const l of [8, 12]) { const p = t.slice(0, l); if (!out.includes(p)) out.push(p) }
      }
    } catch {}
    return out
  })()
  const sidecarScan0 = scanSidecars({ home, sea, patterns: sidecarPatterns, id })
  const baseOut = {
    tool: 'forget-execute', version: D2_VERSION, mode: apply ? 'apply' : 'dry-run', generatedAt: now.toISOString(),
    id, sea, root_kind: rootKind, home,
    manifestId, confirm_expected: expectConfirm,
    target: { found_in_data: targetFound, patterns_count: patterns.length },
    host_uncovered: HOST_UNCOVERED,
    sidecars: { included: includeSidecars, checked: sidecarScan0.checked, hits: sidecarScan0.totalHits, files: sidecarScan0.files.map((x) => ({ path: relHome(home, x.path), hits: x.hits, bytes: x.bytes })) },
    plan: { files: (pre.json.layers ? (await import('../lib/forget-execute.js')).planFromAudit(pre.json, paths).files : []).map((p) => redactPath(relHome(home, p), patterns)) },
    legacy: { root_kind: otherKind, exists: legacy.exists, target_found: legacy.target_found, residue_layers: legacy.residue_layers, unverified_layers: legacy.unverified, will_clean: includeLegacy && (legacy.target_found || legacy.residue_count > 0) },
    locks: locks.map((b) => ({ code: b.code, detail: b.detail })), dsh,
    blockers: blockers.map((b) => ({ code: b.code, detail: b.detail, soft: !!b.soft })),
    can_apply: blockers.filter((b) => !b.soft).length === 0,
  }
  if (!apply) {
    let manifestOut = null
    if (args['emit-manifest']) {
      const keyInfo = resolveHmacKey({ env: process.env, forgetDir, write: true })
      const key = keyInfo && keyInfo.key
      // 复用 D4 manifest：不落正文；基线/计数/行号/文件 sha256
      const { buildManifest } = await import('../lib/forget-manifest.js')
      const cfg = { id, sea, home, dataPath: paths.dataPath, seaDir: paths.seaDir, backupDir: paths.backupDir, mirrorDir: paths.mirrorDir, rawDir: paths.rawDir, rootKind, patternsFile: false }
      let m = buildManifest({ result: pre.json, cfg, manifestId, rootInfo: { rootKind }, now })
      m.plan = { blockers: baseOut.blockers, legacy: baseOut.legacy, files: baseOut.plan.files.length }
      if (key) m = signManifest(m, { key, keyId: keyInfo.keyId, source: keyInfo.source })
      const outPath = args['manifest-out'] ? resolve(String(args['manifest-out'])) : join(forgetDir, manifestId, 'manifest.json')
      atomicWriteJson(outPath, m)
      manifestOut = outPath
      baseOut.plan_manifest = { path: outPath, manifestId, hmac: m.hmac ? { key_id: m.hmac.key_id, value: m.hmac.value } : null }
    }
    baseOut.next = baseOut.can_apply
      ? `下一步：node scripts/forget-execute.mjs --id ${id} ${sea !== 'main' ? '--sea ' + sea + ' ' : ''}--home "${home}" --apply --confirm "${expectConfirm}"` + (manifestOut ? ` --manifest "${manifestOut}"` : '') + (includeLegacy ? ' --include-legacy' : '')
      : '有阻断项（见 blockers）；修掉后再 apply；软警告（soft）不阻断但会列进未覆盖/风险'
    if (args.json) process.stdout.write(JSON.stringify(baseOut, null, 2) + '\n')
    else {
      process.stdout.write(`forget-execute (dry-run) id=${id} sea=${sea} root=${rootKind} manifestId=${manifestId}\n`)
      process.stdout.write(`  目标在 data：${targetFound}；patterns=${patterns.length}；计划清文件 ${baseOut.plan.files.length} 个\n`)
    process.stdout.write(`  旧根(${otherKind})：exists=${legacy.exists} target=${legacy.target_found} residue=[${legacy.residue_layers.join(',')}] will_clean=${baseOut.legacy.will_clean}\n`)
    process.stdout.write(`  日志侧车：命中 ${sidecarScan0.totalHits} 行 / ${sidecarScan0.files.length} 文件（默认会清；--no-sidecars 只报告）\n`)
      process.stdout.write(`  锁：${locks.length ? locks.map((b) => b.code).join(',') : '无'}；DSH：${dsh.checked ? (dsh.running ? '运行中' : '未检测到') : '沙箱根（跳过）'}\n`)
      if (baseOut.blockers.length) for (const b of baseOut.blockers) process.stdout.write(`  ${b.soft ? '警告' : '阻断'} ${b.code}：${b.detail}\n`)
      if (baseOut.plan_manifest) process.stdout.write(`  plan manifest: ${baseOut.plan_manifest.path}\n`)
      process.stdout.write(`  ${baseOut.next}\n`)
    }
    return targetFound ? 0 : 1
  }

  // 6) apply：阻断检查
  const hardBlockers = blockers.filter((b) => !b.soft)
  if (hardBlockers.length) {
    const out = { ...baseOut, applied: false, blocked: true }
    if (args.json) process.stdout.write(JSON.stringify(out, null, 2) + '\n')
    else { process.stdout.write('forget-execute: 安全拒绝（未改任何数据）\n'); for (const b of hardBlockers) process.stdout.write(`  ${b.code}：${b.detail}\n`) }
    return 4
  }

  // 7) 拿 forget.lock
  const lockPath = join(forgetDir, manifestId, 'forget.lock')
  const lk = acquireForgetLock(lockPath, { manifestId, now: Date.now() })
  if (!lk.ok) {
    if (args.json) process.stdout.write(JSON.stringify({ ...baseOut, applied: false, blocked: true, blockers: [{ code: lk.code, detail: lk.detail }] }, null, 2) + '\n')
    else process.stdout.write('forget-execute: ' + lk.code + '：' + lk.detail + '\n')
    return 4
  }
  const journalPath = join(forgetDir, manifestId, 'journal.jsonl')
  const startedAt = new Date().toISOString()
  journalAppend(journalPath, { state: 'applying', manifestId, id, sea, root_kind: rootKind, include_legacy: includeLegacy })
    let primaryClean = null, legacyClean = null, post = null, postLegacy = null, receipt = null, fatal = null
    let sidecarClean = null, sidecarAfter = null
  let probeInfo = null, v2Info = null, v7Info = null
  try {
    primaryClean = await cleanOneRoot({ rootKind, home, sea, id, manifestId, patterns, pre: pre.json, now: Date.now() })
    journalAppend(journalPath, { state: 'cleaned-primary', files: primaryClean.files.length, uncovered: primaryClean.uncovered.length })
    if (includeLegacy && legacy.exists && (legacy.target_found || legacy.residue_count > 0)) {
      const preLegacy = legacy.audit ? auditCli({ home, sea, id, root: otherKind, patternsFile: patternsTmp ? patternsTmp.file : null }) : null
      legacyClean = await cleanOneRoot({ rootKind: otherKind, home, sea, id, manifestId, patterns, pre: preLegacy && preLegacy.json ? preLegacy.json : null, now: Date.now() })
      journalAppend(journalPath, { state: 'cleaned-legacy', files: legacyClean.files.length, uncovered: legacyClean.uncovered.length })
    }
    // H145（C11c）→ H207（R-P0-06）：侧车命中行默认清（替换为删除占位）；--no-sidecars 才只扫（收据如实列）。
    if (includeSidecars) {
      sidecarClean = scrubSidecars({ home, sea, patterns: sidecarPatterns, id, now: Date.now() })
      journalAppend(journalPath, { state: 'cleaned-sidecars', files: sidecarClean.files.length, hits: sidecarClean.totalHits })
    }
    // 8) 复扫（同一片段一次；--verify --allow-missing；V2/V7 列 missing 不阻断）
    const pTmp = writePatternsTemp(patterns)
    try {
      const pa = auditCli({ home, sea, id, root: rootKind, patternsFile: pTmp.file, verify: true, allowMissing: true })
      post = pa.json || null
    } finally { try { rmSync(pTmp.dir, { recursive: true, force: true }) } catch {} }
    if (includeLegacy && legacyClean) {
      const pTmp2 = writePatternsTemp(patterns)
      try {
        const la = auditCli({ home, sea, id, root: otherKind, patternsFile: pTmp2.file, verify: true, allowMissing: true })
        postLegacy = la.json || null
      } finally { try { rmSync(pTmp2.dir, { recursive: true, force: true }) } catch {} }
    }
    // 8b) V2 语义探针（沙箱只读重跑 memory_list/search/story/archive/trace/composeInject）+ V7 恢复测试（最新+随机旧备份→独立临时根）
    try {
      const tgt = pre.json.target || {}
      const qs = probeQueries(tgt)
      if (qs.length) {
        let rootDir = null, canProbe = true
        if (rootKind === 'new') rootDir = dirname(paths.seasRoot)
        else {
          const nr = join(home, '.dsh', 'consciousness')
          if (existsSync(join(nr, 'seas', 'main')) || existsSync(join(nr, 'state', 'bootstrap.json'))) canProbe = false
        }
        if (canProbe) {
          const pr = runProbe({ home, rootDir, queries: qs, id, sea })
          const hit = !!pr.hit, errs = pr.errors || 0, ok = !!(pr.ok && !hit)
          v2Info = {
            status: hit ? 'hit' : (ok ? 'clean' : 'unknown'),
            detail: hit ? 'V2 语义探针命中：检索/注入/故事线/归档仍能发现目标正文或标题' : (ok ? 'V2 语义探针通过：memory_list/memory_search/story/archive_list/trace/composeInject 均未出现目标正文/标题' : 'V2 语义探针未完成：' + String(pr.error || ('errors=' + errs))),
            notes: ['沙箱临时根只读重跑（C2_KERNEL=off；不启 DSH/不调模型）'],
          }
          probeInfo = { v2: { status: v2Info.status, queries: qs.length, probes: (pr.probes || []).map((x) => ({ name: x.name, hit: !!x.hit, error: x.error || null, chars: x.chars || 0 })) } }
        } else {
          v2Info = { status: 'missing', detail: '旧根为主且新根存在：V2 语义探针只跑新根/旧根单独布局，本次旧根未跑 V2', notes: ['旧根 V2 未覆盖'] }
        }
      } else {
        v2Info = { status: 'missing', detail: '目标无可用正文/标题片段（正文过短或目标缺失），V2 语义探针未跑', notes: ['无查询片段'] }
      }
      const rv = runV7({ home, paths, patterns, id, sea, queries: qs, manifestId })
      v7Info = { status: rv.status, detail: rv.detail, notes: [rv.note].filter(Boolean) }
      probeInfo = { ...(probeInfo || {}), v7: { status: rv.status, restored: rv.restored } }
    } catch (e) {
      v2Info = v2Info || { status: 'unknown', detail: 'V2 探针异常：' + String((e && e.message) || e).slice(0, 120) }
      v7Info = v7Info || { status: 'unknown', detail: 'V7 恢复测试异常：' + String((e && e.message) || e).slice(0, 120) }
    }
    if (post && post.verify) overrideVerify(post.verify, { v2: v2Info, v7: v7Info })
    if (postLegacy && postLegacy.verify) overrideVerify(postLegacy.verify, { v2: null, v7: null })
    sidecarAfter = scanSidecars({ home, sea, patterns: sidecarPatterns, id })
    if (includeSidecars && sidecarAfter.totalHits) {
      // 复扫后又冒出的命中（如收尾日志）：再清一次；仍清不掉就如实列 uncovered。
      sidecarClean = { files: [...(sidecarClean?.files || []), ...scrubSidecars({ home, sea, patterns: sidecarPatterns, id, now: Date.now() }).files], totalHits: (sidecarClean?.totalHits || 0) }
      sidecarAfter = scanSidecars({ home, sea, patterns: sidecarPatterns, id })
    }
    const pv = post && post.verify ? post.verify : { allClear: false, blocking: ['no-post-audit'], rows: [], uncovered: [], exitCode: 1 }
    const lv = postLegacy && postLegacy.verify ? postLegacy.verify : null
    const allClear = !!pv.allClear && (!legacyClean || !!(lv && lv.allClear))
    // 9) 收据（不落正文；HMAC）
    const keyInfo = resolveHmacKey({ env: process.env, forgetDir, write: true })
    const files = [...redactFiles(primaryClean.files, patterns), ...redactFiles(legacyClean ? legacyClean.files : [], patterns)]
    const uncovered = [
      ...primaryClean.uncovered, ...(legacyClean ? legacyClean.uncovered : []),
      ...(pv.uncovered || []).map((u) => ({ layer: 'v-uncovered', id: u.id, reason: u.why || u.name || '' })),
      ...(legacy.exists && !legacyClean && (legacy.residue_count > 0 || legacy.target_found) ? [{ layer: 'legacy', reason: '旧根命中未清（未给 --include-legacy）' }] : []),
      ...(legacy.exists && !legacyClean && legacy.unverified.length ? [{ layer: 'legacy', reason: '旧根未验证层：' + legacy.unverified.join(',') }] : []),
      ...(post && post.warnings ? [] : []),
      ...(sidecarAfter && sidecarAfter.totalHits ? [{ layer: 'sidecar', reason: '日志侧车仍有命中 ' + sidecarAfter.totalHits + ' 行（--no-sidecars 时只报告；默认会清）', files: sidecarAfter.files.map((x) => relHome(home, x.path)) }] : []),
    ]
    // 去重
    const seen = new Set(); const unc = []
    for (const u of uncovered) { const k = JSON.stringify([u.layer, u.file || u.id || '', u.reason || '']); if (seen.has(k)) continue; seen.add(k); unc.push(u) }
    if (includeSidecars) {
      // 已清侧车时，不要还挂着"日志侧车不删"的旧未覆盖声明（宿主层未覆盖照旧保留）。
      for (let i = unc.length - 1; i >= 0; i--) {
        const u = unc[i]
        const isOldSidecarDecl = (u.layer === 'sidecar' && /日志侧车不删/.test(String(u.reason || ''))) || (u.layer === 'v-uncovered' && u.id === 'sidecar')
        if (isOldSidecarDecl) unc.splice(i, 1)
      }
    }
    const receiptBody = {
      v: 1, kind: 'forget-receipt', tool: 'forget-execute', version: D2_VERSION,
      manifestId, generatedAt: new Date().toISOString(), startedAt,
      id, sea, roots: { primary: rootKind, legacy: otherKind, legacy_cleaned: !!legacyClean },
      confirm_verified: confirmOk, manifest_verified: manifestVerified,
      baseline: { data_path: redactPath(relHome(home, paths.dataPath), patterns), data_sha256_before: baselineDataSha, data_sha256_after: sha256File(paths.dataPath) },
      actions: {
        data: primaryClean.actions.data || null,
        primary: primaryClean.actions,
        legacy: legacyClean ? legacyClean.actions : null,
        total_files_touched: files.length,
      },
      files,
      verify: {
        primary: { allClear: !!pv.allClear, blocking: pv.blocking || [], rows: (pv.rows || []).map((r) => ({ id: r.id, name: r.name, status: r.status, blocking: r.blocking })), exit_code: pv.exitCode },
        legacy: lv ? { allClear: !!lv.allClear, blocking: lv.blocking || [], rows: (lv.rows || []).map((r) => ({ id: r.id, name: r.name, status: r.status, blocking: r.blocking })) } : null,
        all_clear: allClear,
        missing: [
          ...(pv.rows || []).filter((r) => r.status === 'missing').map((r) => r.id),
          ...(lv ? (lv.rows || []).filter((r) => r.status === 'missing').map((r) => 'legacy:' + r.id) : []),
        ],
      },
      probes: probeInfo,
      sidecars: {
        included: includeSidecars, hits_before: sidecarScan0.totalHits,
        hits_after: sidecarAfter ? sidecarAfter.totalHits : sidecarScan0.totalHits,
        scrub: (sidecarClean?.files || []).map((f) => ({ path: relHome(home, f.path), op: f.op, linesHit: f.linesHit, beforeSha256: f.beforeSha256, afterSha256: f.afterSha256 })),
        files: sidecarAfter ? sidecarAfter.files.map((x) => ({ path: relHome(home, x.path), hits: x.hits })) : [],
      },
      host_uncovered: HOST_UNCOVERED,
      uncovered: unc,
      journal: relHome(home, journalPath),
      no_plaintext: ['title', 'text', 'quote', 'snippet', 'preview', 'patterns_text'],
      residual: { primary_residue: post?.summary?.residue_layers || [], primary_unverified: post?.summary?.unverified_layers || [], legacy_residue: postLegacy?.summary?.residue_layers || [] },
    }
    let receiptSigned = receiptBody
    if (keyInfo && keyInfo.key) receiptSigned = signManifest(receiptBody, { key: keyInfo.key, keyId: keyInfo.keyId, source: keyInfo.source })
    const receiptPath = join(forgetDir, manifestId, 'receipt.json')
    atomicWriteJson(receiptPath, receiptSigned)
    try { appendFileSync(join(home, '.dsh', 'consciousness-forget-log.jsonl'), JSON.stringify({ at: receiptBody.generatedAt, manifestId, id, sea, root_kind: rootKind, all_clear: allClear, files: files.length, uncovered: unc.length, hmac_key_id: receiptSigned.hmac?.key_id || null }) + '\n') } catch {}
    journalAppend(journalPath, { state: allClear ? 'verified-clear' : 'verified-residual', all_clear: allClear, blocking: pv.blocking || [] })
    receipt = { path: receiptPath, hmac: receiptSigned.hmac ? { key_id: receiptSigned.hmac.key_id, value: receiptSigned.hmac.value } : null, allClear }
  } catch (e) {
    fatal = e
    journalAppend(journalPath, { state: 'error', error: String((e && e.message) || e).slice(0, 200) })
  } finally {
    releaseForgetLock(lockPath)
    try { if (patternsTmp) rmSync(patternsTmp.dir, { recursive: true, force: true }) } catch {}
  }
  if (fatal) {
    if (args.json) process.stdout.write(JSON.stringify({ ...baseOut, applied: false, error: String((fatal && fatal.message) || fatal).slice(0, 300) }, null, 2) + '\n')
    else process.stderr.write('forget-execute: 内部错误：' + String((fatal && fatal.message) || fatal) + '\n')
    return 3
  }
  const allClear = !!(receipt && receipt.allClear)
  const out = {
    ...baseOut, mode: 'apply', applied: true,
    cleaned: { primary: primaryClean, legacy: legacyClean },
    verify: post && post.verify ? { allClear: post.verify.allClear, blocking: post.verify.blocking, rows: post.verify.rows, exit_code: post.verify.exitCode } : null,
    verify_legacy: postLegacy && postLegacy.verify ? { allClear: postLegacy.verify.allClear, blocking: postLegacy.verify.blocking, rows: postLegacy.verify.rows } : null,
    probes: probeInfo,
    receipt,
    all_clear: allClear,
    exit_code: allClear ? 0 : 1,
  }
  if (args.json) process.stdout.write(JSON.stringify(out, null, 2) + '\n')
  else {
    process.stdout.write(`forget-execute (apply) id=${id} sea=${sea} manifestId=${manifestId}\n`)
    process.stdout.write(`  已清：primary=${primaryClean.files.length} 文件${legacyClean ? ' + legacy=' + legacyClean.files.length + ' 文件' : ''}；receipt=${receipt?.path}\n`)
    process.stdout.write(`  复扫：${allClear ? '全清（V2/V7 missing 已列 receipt）' : '仍有未清/未验证项 → exit 1'}；blocking=${(post?.verify?.blocking || []).join(',') || '无'}\n`)
    for (const u of (primaryClean.uncovered || []).slice(0, 10)) process.stdout.write(`  未覆盖 ${u.layer}：${u.reason || u.file || ''}\n`)
    // H178（R3 建议，仅提示不改默认）：默认不扫日志侧车，命中还在时把话说清，别让人误以为全清。
    try {
      const _sc = receipt && receipt.sidecars ? receipt.sidecars : null
      if (_sc && !_sc.included && Number(_sc.hits_after || 0) > 0) {
        process.stdout.write(`  注意：日志侧车还有 ${_sc.hits_after} 处命中未清（--no-sidecars 只报告）；去掉该参数默认会清并写删除占位。\n`)
      }
    } catch {}
    process.stdout.write(`  下一步：看 receipt.json 的 verify/uncovered；未覆盖清单不得说成全清（D2≠D3）\n`)
  }
  return allClear ? 0 : 1
}

main().then((c) => { process.exitCode = c }).catch((e) => { process.stderr.write('forget-execute 致命错误：' + String((e && e.stack) || e) + '\n'); process.exitCode = 3 })
