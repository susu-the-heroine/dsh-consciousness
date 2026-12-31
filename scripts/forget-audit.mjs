#!/usr/bin/env node
/**
 * forget-audit —— 「真删除（D2）」前的只读盘点
 * =================================================
 *
 * 干什么用：在真删一条记忆之前，先把「这条记忆现在还在哪些层里、还能不能捞回来」
 * 一次盘清楚；删完也可以拿它做残留复查（V3/V5/V6 的同款扫描）。
 *
 * 三条硬规矩：
 *   1. 只读。不删、不改、不建锁、不写审计、不生成备份；收据/清单由后续 D2 步骤写。
 *   2. 认账。每层都报 count / sample / paths、扫了多少、跳过多少、为什么跳过；
 *      缺文件、加密、二进制、超大文件一律降级，不抛异常、不假装干净。
 *   3. 不称「已删除」。它只报「哪层还找得到」；能不能说删干净，看后续 V1–V7 验证。
 *
 * 唯一会碰临时文件的地方：SQLite 层为了不写 memory.db-shm（WAL 读标记），
 * 默认把 db（+ -wal/-shm）复制到系统临时目录做只读查询，结束即删；
 * 识海目录保持零写入。`--sqlite-mode temp|direct|off` 可切。
 *
 * 用法见 docs/真删除.md；调研见 docs/research/05-delete-forget.md。
 */

import {
  copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync,
} from 'node:fs'
import { createHash } from 'node:crypto'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import {
  buildManifest, signManifest, resolveHmacKey, manifestIdFor, buildVerify, formatVerify,
} from '../lib/forget-manifest.js'

const VERSION = '1.1.0'
const KB = 1024
const MB = 1024 * KB
const GB = 1024 * MB

// 文本片段里不能出现的字符：换行/控制符、ASCII 引号、反斜杠、尖括号、&。
// 这些字符在 raw 的 JSON 字符串、HTML 内嵌 JSON、SQLite 文本里会被转义，
// 选片段时避开它们，才能让「解码后的正文」和「文件原始文本」都对得上。
const BAD_CHAR = /[\u0000-\u001f\u007f"\\<>&]/
const BAD_CHAR_G = /[\u0000-\u001f\u007f"\\<>&]/g

const USAGE = `forget-audit —— 真删除前只读盘点

用法：
  node scripts/forget-audit.mjs --id <id> [--sea main] [--json]

必填：
  --id <数字>            要盘点的记忆 id（正整数，1 起步）

常用：
  --sea <名字>           识海名，默认 main
  --json                 输出机器可读 JSON（默认输出人话摘要）
  --home <目录>          数据根目录，默认 os.homedir()；也可用环境变量 C2_FORGET_HOME
  --backup-dir <目录>    覆盖备份根，默认 <home>/.dsh/consciousness-backups
  --mirror-dir <目录>    覆盖镜像根，默认 <home>/.dsh/consciousness-mirror
  --desktop-dir <目录>   覆盖桌面目录，默认 <home>/Desktop
  --sqlite-mode <模式>   temp（默认，临时副本只读查询）| direct（只读直连，可能刷新 -shm）| off
  --no-backups           跳过备份层（data 备份 / 海内杂备 / 向量备份）
  --no-raw               跳过 raw 与 raw 副本扫描（evidenceRef 也不解析）
  --samples <n>          每层最多列多少条样例，默认 10
  --snippets <n>         正文取几个 12–20 字片段，默认 3（1–8）
  --root <auto|new|old>  数据根：auto 默认（认新根优先，旧根兼容）；new=<home>/.dsh/consciousness/seas；old=<home>/.dsh/consciousness-seas
  --patterns-file <path> 删后 V3 文本复查的一次性片段（每行一条，或 JSON 数组/对象）；不落 manifest
  --emit-manifest        写出不含正文的 manifest（id/层计数/行号/文件 sha256/基线/HMAC）
  --manifest-out <path>  指定 manifest 输出路径（默认 <home>/.dsh/consciousness-forget/<manifestId>/manifest.json）
  --manifest-id <id>     指定 manifestId（默认 fm-<时间>-<sea>-<id>-<rand>）
  --forget-dir <dir>     覆盖 manifest/HMAC key 根，默认 <home>/.dsh/consciousness-forget
  --verify               把 hit/clean/unknown 映射成 V1–V7；全清才 exit 0；未覆盖清单如实
  --allow-missing        --verify 时放过 V2/V7 等“本 CLI 未覆盖”项（不放过 hit/unknown）

预算（默认值偏向「宁可多扫、也要有上限」）：
  --max-backup-mb <n>           data 备份总预算，默认 1536
  --max-backup-files <n>        data 备份份数上限，默认 400
  --max-backup-file-mb <n>      单份 data 备份上限，默认 32
  --max-sea-misc-mb <n>         海内杂备总预算，默认 512（份数上限 200）
  --max-raw-mb <n>              raw（.jsonl）总预算，默认 512
  --max-raw-file-mb <n>         单个 raw 文件上限，默认 256
  --max-raw-alt-mb <n>          raw 副本（.bak / raw-clean）总预算，默认 128
  --max-vector-backup-mb <n>    向量备份（json+idx）总预算，默认 256
  --max-html-mb <n>             单个 HTML/镜像/导出文件上限，默认 64
  --max-mirror-mb <n>           mirror 目录总预算，默认 64（份数上限 600）
  --max-sqlite-mb <n>           memory.db 查询/字节扫描上限，默认 256
  --max-bin-coarse-mb <n>       vectors.bin 粗查上限，默认 256

退出码：
  0  审计完成，且目标在 data.json 中找到
  1  审计完成，但 data.json 里没找到该 id（仍输出各层残留；删后复查会用到）
  2  参数错误
  3  内部错误

说明：输出（尤其 --json）含明文标题/正文，仅用于本机盘点，不要直接当清单/收据落盘；
D2 manifest 只存 id、计数、行号、sha256/HMAC，不存正文。
`

// ---------------------------------------------------------------------------
// 参数
// ---------------------------------------------------------------------------

const VALUE_FLAGS = new Set([
  'id', 'sea', 'home', 'root', 'backup-dir', 'mirror-dir', 'desktop-dir', 'sqlite-mode',
  'patterns-file', 'manifest-out', 'manifest-id', 'forget-dir',
  'samples', 'snippets',
  'max-backup-mb', 'max-backup-files', 'max-backup-file-mb',
  'max-sea-misc-mb', 'max-sea-misc-files', 'max-sea-misc-file-mb',
  'max-raw-mb', 'max-raw-file-mb', 'max-raw-alt-mb',
  'max-vector-backup-mb', 'max-vector-backup-file-mb',
  'max-html-mb', 'max-mirror-mb', 'max-mirror-files',
  'max-sqlite-mb', 'max-bin-coarse-mb', 'max-data-mb',
])

/** --patterns-file：每行一条，或 JSON 数组 / {patterns:[...]}；支持字符串或 {text}。只取片段，不落盘。 */
function parsePatternsFile(raw) {
  const t = String(raw || '').replace(/^\uFEFF/, '')
  let list = []
  const trimmed = t.trim()
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const j = JSON.parse(trimmed)
      list = Array.isArray(j) ? j : (Array.isArray(j && j.patterns) ? j.patterns : [])
    } catch { list = [] }
  }
  if (!list.length) list = t.split(/\r?\n/).map((x) => x.trim()).filter((x) => x && !x.startsWith('#') && !x.startsWith('//'))
  const out = []
  const seen = new Set()
  for (const x of list) {
    const s = String(x && typeof x === 'object' ? (x.text ?? x.pattern ?? '') : x).trim()
    if (s.length < 3 || seen.has(s)) continue
    seen.add(s)
    out.push(s)
  }
  return out.slice(0, 64)
}

function parseArgs(argv) {
  const out = {}
  const errs = []
  for (let i = 0; i < argv.length; i++) {
    let a = argv[i]
    if (a === '-h') a = '--help'
    if (a === '-j') a = '--json'
    if (!a.startsWith('--')) {
      errs.push('无法识别的参数：' + a)
      continue
    }
    let key = ''
    let val
    const eq = a.indexOf('=')
    if (eq > 0) {
      key = a.slice(2, eq)
      val = a.slice(eq + 1)
    } else {
      key = a.slice(2)
    }
    if (key === 'help' || key === 'version' || key === 'json' || key === 'no-backups' || key === 'no-raw'
      || key === 'emit-manifest' || key === 'verify' || key === 'allow-missing') {
      if (val !== undefined) { errs.push('--' + key + ' 不接受值'); continue }
      out[key] = true
      continue
    }
    if (!VALUE_FLAGS.has(key)) {
      errs.push('未知参数：--' + key)
      continue
    }
    if (val === undefined) {
      if (i + 1 >= argv.length) { errs.push('--' + key + ' 缺值'); continue }
      val = argv[++i]
    }
    out[key] = val
  }
  return { out, errs }
}

function isSeaName(sea) {
  const s = String(sea == null ? '' : sea)
  if (!s || s.length > 64) return false
  if (/[\\/:*?"<>|\x00-\x1f]/.test(s)) return false
  if (s === '.' || s === '..') return false
  if (s.endsWith('.') || s.endsWith(' ')) return false
  return true
}

function parseNum(v, name, { min = 0, max = Number.MAX_SAFE_INTEGER, integer = false } = {}) {
  const n = Number(v)
  if (!Number.isFinite(n) || n < min || n > max || (integer && !Number.isInteger(n))) {
    throw new Error(`--${name} 不是合法数字：${v}（要求 ${min}–${max}${integer ? ' 的整数' : ''}）`)
  }
  return n
}

function buildConfig(args) {
  if (args.id === undefined) throw new Error('缺 --id')
  const idRaw = String(args.id).trim()
  if (!/^[1-9]\d*$/.test(idRaw)) throw new Error('--id 必须是正整数：' + args.id)
  const id = Number(idRaw)
  if (!Number.isSafeInteger(id)) throw new Error('--id 超出安全整数范围：' + args.id)

  const sea = String(args.sea === undefined ? 'main' : args.sea)
  if (!isSeaName(sea)) throw new Error('识海名不合法：' + JSON.stringify(sea))

  const homeRaw = args.home || process.env.C2_FORGET_HOME || homedir()
  const home = resolve(String(homeRaw))
  const dshDir = join(home, '.dsh')
  const newSeasRoot = join(dshDir, 'consciousness', 'seas')
  const oldSeasRoot = join(dshDir, 'consciousness-seas')
  // 2026-12-28：认新根（~/.dsh/consciousness/seas/<sea>）为主；旧根（~/.dsh/consciousness-seas/<sea>）仍兼容。
  // --root auto（默认）：新根有本海目录 / main / state/bootstrap.json 就用新根；否则旧根。
  const rootArg = String(args.root || process.env.C2_FORGET_ROOT || 'auto').toLowerCase()
  if (!['auto', 'new', 'old'].includes(rootArg)) throw new Error('--root 只能是 auto | new | old')
  let rootKind = 'old'
  let seasRoot = oldSeasRoot
  if (rootArg === 'new') { rootKind = 'new'; seasRoot = newSeasRoot }
  else if (rootArg === 'old') { rootKind = 'old'; seasRoot = oldSeasRoot }
  else {
    const newRootExists = existsSync(join(dshDir, 'consciousness', 'state', 'bootstrap.json')) ||
      existsSync(join(newSeasRoot, 'main')) || existsSync(join(newSeasRoot, sea))
    if (newRootExists) { rootKind = 'new'; seasRoot = newSeasRoot }
  }
  const seaDir = join(seasRoot, sea)
  const otherSeasRoot = rootKind === 'new' ? oldSeasRoot : newSeasRoot
  const otherSeaDir = join(otherSeasRoot, sea)
  const newBackupRoot = join(dshDir, 'consciousness', 'backups')
  const legacyBackupRoot = join(dshDir, 'consciousness-backups')
  const backupRoot = resolve(String(args['backup-dir'] || (rootKind === 'new' && existsSync(newBackupRoot) ? newBackupRoot : legacyBackupRoot)))
  const mirrorRoot = resolve(String(args['mirror-dir'] || join(dshDir, 'consciousness-mirror')))
  const desktopDir = resolve(String(args['desktop-dir'] || join(home, 'Desktop')))

  // 2026-12-28：真删除只读前置（manifest / 一次性片段 / V1–V7 verify）
  const patternsFile = args['patterns-file'] ? resolve(String(args['patterns-file'])) : null
  let extraPatterns = []
  if (patternsFile) {
    if (!existsSync(patternsFile)) throw new Error('--patterns-file 不存在：' + patternsFile)
    let rawPat
    try { rawPat = readFileSync(patternsFile, 'utf8') } catch (e) { throw new Error('--patterns-file 读不了：' + errMsg(e)) }
    extraPatterns = parsePatternsFile(rawPat)
    if (!extraPatterns.length) throw new Error('--patterns-file 里没有可用片段（每行 ≥3 字，或 JSON 字符串数组）')
  }
  const emitManifest = !!args['emit-manifest']
  const verify = !!args.verify
  const allowMissing = !!args['allow-missing']
  if (allowMissing && !verify) throw new Error('--allow-missing 需要配合 --verify')
  const manifestOut = args['manifest-out'] ? resolve(String(args['manifest-out'])) : null
  if (manifestOut && !emitManifest) throw new Error('--manifest-out 需要配合 --emit-manifest')
  const forgetDir = resolve(String(args['forget-dir'] || process.env.C2_FORGET_DIR || join(dshDir, 'consciousness-forget')))
  const manifestId = args['manifest-id'] ? String(args['manifest-id']) : null
  if (manifestId && !/^[A-Za-z0-9._-]{1,96}$/.test(manifestId)) throw new Error('--manifest-id 只允许字母数字 . _ -（≤96 字）')

  const sqliteMode = String(args['sqlite-mode'] || 'temp')
  if (!['temp', 'direct', 'off'].includes(sqliteMode)) throw new Error('--sqlite-mode 只能是 temp | direct | off')

  const samples = args.samples === undefined ? 10 : parseNum(args.samples, 'samples', { min: 0, max: 200, integer: true })
  const snippets = args.snippets === undefined ? 3 : parseNum(args.snippets, 'snippets', { min: 1, max: 8, integer: true })

  const mb = (name, def) => {
    if (args[name] === undefined) return Math.round(def * MB)
    return Math.round(parseNum(args[name], name, { min: 0, max: 1024 * 1024 }) * MB)
  }
  const num = (name, def, min, max) => args[name] === undefined ? def : parseNum(args[name], name, { min, max, integer: true })

  const limits = {
    dataBytes: mb('max-data-mb', 128),
    backupFiles: num('max-backup-files', 400, 0, 10000),
    backupBytes: mb('max-backup-mb', 1536),
    backupFileBytes: mb('max-backup-file-mb', 32),
    seaMiscFiles: num('max-sea-misc-files', 200, 0, 5000),
    seaMiscBytes: mb('max-sea-misc-mb', 512),
    seaMiscFileBytes: mb('max-sea-misc-file-mb', 32),
    rawBytes: mb('max-raw-mb', 512),
    rawFileBytes: mb('max-raw-file-mb', 256),
    rawAltBytes: mb('max-raw-alt-mb', 128),
    vectorBackupBytes: mb('max-vector-backup-mb', 256),
    vectorBackupFileBytes: mb('max-vector-backup-file-mb', 32),
    htmlBytes: mb('max-html-mb', 64),
    mirrorBytes: mb('max-mirror-mb', 64),
    mirrorFiles: num('max-mirror-files', 600, 0, 5000),
    sqliteBytes: mb('max-sqlite-mb', 256),
    binCoarseBytes: mb('max-bin-coarse-mb', 256),
    snapshotFiles: 5000,
  }

  return {
    id, sea, home, dshDir, seasRoot, seaDir, backupRoot, backupDir: join(backupRoot, sea),
    mirrorRoot, mirrorDir: join(mirrorRoot, sea), desktopDir, strayDir: join(dshDir, 'consciousness-stray'),
    dataPath: join(seaDir, 'data.json'), rawDir: join(seaDir, 'raw'), dbPath: join(seaDir, 'memory.db'),
    rootKind, newSeasRoot, oldSeasRoot, otherSeasRoot, otherSeaDir,
    patternsFile, extraPatterns, emitManifest, verify, allowMissing, manifestOut, forgetDir, manifestId,
    touchHtml: rootKind === 'new' ? join(dshDir, 'consciousness', '意识海_触屏版.html') : join(seasRoot, '意识海_触屏版.html'),
    legacyTouchHtml: join(oldSeasRoot, '意识海_触屏版.html'),
    touchHtmlSea: join(seaDir, '意识海_触屏版.html'),
    json: !!args.json, noBackups: !!args['no-backups'], noRaw: !!args['no-raw'],
    sqliteMode, samples, snippets, limits,
  }
}

// ---------------------------------------------------------------------------
// 小工具
// ---------------------------------------------------------------------------

function errMsg(e) {
  return String((e && e.message) || e || '未知错误').replace(/\s+/g, ' ').slice(0, 240)
}

function sha256(data) {
  return createHash('sha256').update(data).digest('hex')
}

function shortHash(s) {
  return createHash('sha1').update(String(s)).digest('hex').slice(0, 16)
}

function safeStat(p) {
  try { return statSync(p) } catch { return null }
}

function fmtBytes(n) {
  if (!Number.isFinite(n)) return '?'
  if (n < KB) return n + ' B'
  if (n < MB) return (n / KB).toFixed(1) + ' KiB'
  if (n < GB) return (n / MB).toFixed(1) + ' MiB'
  return (n / GB).toFixed(2) + ' GiB'
}

function clip(s, n = 60) {
  const t = String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
  return t.length > n ? t.slice(0, n) + '…' : t
}

function localTime(ms) {
  const d = new Date(Number(ms) || 0)
  if (Number.isNaN(d.getTime())) return '?'
  const p = (x) => String(x).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

function toIso(v) {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  if (!Number.isFinite(n) || n <= 0) return null
  const d = new Date(n > 1e11 ? n : n * 1000)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

function relTo(home, p) {
  try {
    const r = relative(home, p)
    return r && !r.startsWith('..') ? r : String(p)
  } catch { return String(p) }
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function idRegex(id) {
  // 只匹配 JSON 里作为 id 字段出现的整数，避免 7 命中 70、17、0.7
  return new RegExp('"id"\\s*:\\s*' + Number(id) + '(?=\\s*[,}])')
}

function idKeyRegex(id) {
  // vectors.json 的键是字符串 id："7": {...}
  return new RegExp('"' + Number(id) + '"\\s*:')
}

function readTextBounded(p, maxBytes) {
  const st = safeStat(p)
  if (!st || !st.isFile()) return { ok: false, reason: 'missing', bytes: 0 }
  if (st.size > maxBytes) return { ok: false, reason: 'too_large', bytes: st.size, mtimeMs: st.mtimeMs }
  let buf
  try { buf = readFileSync(p) } catch (e) { return { ok: false, reason: 'read_error', error: errMsg(e), bytes: st.size, mtimeMs: st.mtimeMs } }
  if (buf.includes(0)) return { ok: false, reason: 'binary', bytes: st.size, mtimeMs: st.mtimeMs }
  return { ok: true, bytes: st.size, mtimeMs: st.mtimeMs, text: buf.toString('utf8').replace(/^\uFEFF/, '') }
}

function countOccurrences(hay, needle, cap = 10000) {
  if (!needle) return 0
  let n = 0
  let idx = -1
  while ((idx = hay.indexOf(needle, idx + 1)) !== -1) {
    n++
    if (n >= cap) break
  }
  return n
}

// ---------------------------------------------------------------------------
// 关键片段：正文 12–20 字 / 标题 / evidenceRef.quote
// ---------------------------------------------------------------------------

function validTextWindow(w) {
  if (w.length < 12 || w.length > 20) return false
  if (w !== w.trim()) return false
  if (BAD_CHAR.test(w)) return false
  const meaningful = w.replace(/[\s，。、；：！？…—－（）()《》【】「」『』“”‘’·,.;:!?\-~～\/]/g, '').length
  return meaningful >= 6
}

/**
 * 从一段文本里取 want 个 12–20 字、无转义字符的连续片段。
 * 优先用连续原文（保证在 raw/HTML/SQLite 里都能按字面命中），
 * 取不到才退到清理后的短文本（标记 short / verbatim）。
 */
function pickTextWindows(input, want) {
  const text = String(input || '')
  const out = []
  if (!text) return out
  const L = Math.min(16, text.length)
  if (text.length < 12) {
    const cleaned = text.replace(BAD_CHAR_G, ' ').replace(/\s+/g, ' ').trim()
    if (cleaned.length >= 6) {
      const t = cleaned.slice(0, 20)
      out.push({ text: t, offset: 0, length: t.length, short: true, verbatim: text.includes(t) })
    }
    return out
  }
  const anchors = []
  if (want <= 1) anchors.push(0)
  else for (let i = 0; i < want; i++) anchors.push(Math.floor(((text.length - L) * i) / (want - 1)))
  for (const a of anchors) {
    let found = null
    const maxD = Math.min(text.length - L, 150)
    for (let d = 0; d <= maxD && !found; d++) {
      const cands = d === 0 ? [a] : [a - d, a + d]
      for (const s of cands) {
        if (s < 0 || s + L > text.length) continue
        const w = text.slice(s, s + L)
        if (!validTextWindow(w)) continue
        if (out.some((x) => x.text === w)) continue
        found = { text: w, offset: s, length: L, short: false, verbatim: true }
        break
      }
    }
    if (found) out.push(found)
    if (out.length >= want) break
  }
  if (out.length < want) {
    for (let s = 7; s + L <= text.length && out.length < want; s += 7) {
      const w = text.slice(s, s + L)
      if (!validTextWindow(w)) continue
      if (out.some((x) => x.text === w)) continue
      out.push({ text: w, offset: s, length: L, short: false, verbatim: true })
    }
  }
  return out.slice(0, want)
}

function buildPatterns(target, cfg) {
  const patterns = []
  const warnings = []
  const seen = new Set()
  const add = (pat) => {
    if (!pat || !pat.text) return
    if (seen.has(pat.text)) return
    seen.add(pat.text)
    patterns.push({
      label: pat.label, kind: pat.kind, text: pat.text, length: pat.text.length,
      short: !!pat.short, verbatim: pat.verbatim !== false,
    })
  }
  const text = String((target && (target.text || target.evidence)) || '')
  const wins = pickTextWindows(text, cfg.snippets)
  wins.forEach((w, i) => add({ label: 'text#' + (i + 1), kind: 'text', text: w.text, short: w.short, verbatim: w.verbatim }))
  if (text && !wins.length) warnings.push('正文过短/含特殊字符，取不到 12–20 字安全片段；raw/HTML 文本层检索会漏（标题/quote 仍尽量用）')

  const title = String((target && (target.title || target.titleFull)) || '').trim()
  if (title.length >= 4) {
    if (!BAD_CHAR.test(title)) add({ label: 'title', kind: 'title', text: title, verbatim: true })
    else warnings.push('标题含引号/换行/尖括号等特殊字符，未用于字面检索（结构层仍按 title 比对）')
  }

  const quote = target && target.evidenceRef && typeof target.evidenceRef.quote === 'string'
    ? target.evidenceRef.quote.trim() : ''
  if (quote.length >= 8) {
    const qw = pickTextWindows(quote, 1)
    qw.forEach((w, i) => {
      if (w.short && w.text.length < 8) return
      add({ label: 'quote#' + (i + 1), kind: 'quote', text: w.text, short: w.short, verbatim: w.verbatim })
    })
  }
  // 2026-12-28：--patterns-file（删后 V3 复查）——一次性片段输入；不落 manifest、不在输出里回显原文。
  for (let i = 0; i < (cfg.extraPatterns || []).length; i++) {
    const t = String(cfg.extraPatterns[i] || '').trim()
    if (t.length < 3) continue
    add({ label: 'file#' + (i + 1), kind: 'file', text: t, verbatim: true })
    if (BAD_CHAR.test(t)) warnings.push('patterns-file 第 ' + (i + 1) + ' 条含引号/换行/尖括号等特殊字符：raw JSON 转义时字面可能漏（结构/id 层仍查）')
  }
  return { patterns, warnings }
}

// ---------------------------------------------------------------------------
// 结构匹配与引用分析
// ---------------------------------------------------------------------------

const POINT_TEXT_FIELDS = ['text', 'title', 'titleFull', 'alias', 'evidence', 'said', 'replied', 'after', 'herSide']

function pointTextValues(p) {
  const vals = []
  if (!p || typeof p !== 'object') return vals
  for (const f of POINT_TEXT_FIELDS) {
    const v = p[f]
    if (typeof v === 'string' && v) vals.push(v)
  }
  if (p.evidenceRef && typeof p.evidenceRef.quote === 'string' && p.evidenceRef.quote) vals.push(p.evidenceRef.quote)
  return vals
}

function matchPointLabels(p, patterns) {
  const labels = []
  if (!p || typeof p !== 'object' || !patterns || !patterns.length) return labels
  const vals = pointTextValues(p)
  if (!vals.length) return labels
  for (const pat of patterns) {
    const t = pat.text
    for (const v of vals) {
      if (v.includes(t)) { labels.push(pat.label); break }
    }
  }
  return labels
}

function edgeEnds(e) {
  if (!e || typeof e !== 'object') return null
  const a = e.a !== undefined ? e.a : e.from
  const b = e.b !== undefined ? e.b : e.to
  if (a === undefined && b === undefined) return null
  return { a: Number(a), b: Number(b) }
}

function evidenceRefIdFields(ref, id) {
  const hits = []
  if (!ref || typeof ref !== 'object' || Array.isArray(ref)) return hits
  const keys = ['id', 'pointId', 'targetId', 'refId', 'memoryId', 'point', 'memory']
  for (const k of keys) {
    if (!(k in ref)) continue
    const v = ref[k]
    const eq = (x) => (typeof x === 'number' || (typeof x === 'string' && /^\d+$/.test(x))) && Number(x) === id
    if (Array.isArray(v)) { if (v.some(eq)) hits.push(k) } else if (eq(v)) hits.push(k)
  }
  return hits
}

/**
 * 一次扫描：哪些点带正文片段、哪些边/关系/合并字段/evidenceRef 引用目标 id。
 * 主库和每一份 data 备份共用这一份逻辑，避免「主库算一套、备份算另一套」。
 */
function analyzeGraph(points, edges, relations, id, anchor, patterns) {
  const pts = Array.isArray(points) ? points : []
  const edgeArr = Array.isArray(edges) ? edges : []
  const relArr = Array.isArray(relations) ? relations : []
  const out = {
    target_present: false,
    matched_text_points: [],
    matched_text_labels: [],
    edges: { count: 0, inbound: 0, outbound: 0, samples: [] },
    relations: { count: 0, samples: [] },
    mergedFrom: { count: 0, ids: [] },
    mergedInto: { count: 0, ids: [] },
    conflictWith: { count: 0, ids: [] },
    evidenceRef_to_id: { count: 0, ids: [], fields: [] },
    evidenceRef_same_anchor: { count: 0, ids: [], anchor: anchor && anchor.file ? { file: String(anchor.file), line: Number(anchor.line) || 0 } : null },
    other_text_copies: { count: 0, ids: [], labels: [] },
    unique_other_ids: { count: 0, ids: [] },
  }
  const matchedIds = new Set()
  const matchedLabels = new Set()
  const otherTextIds = new Set()
  const otherTextLabels = new Set()
  const otherIds = new Set()

  for (const p of pts) {
    if (!p || typeof p !== 'object') continue
    const pid = Number(p.id)
    if (pid === id) out.target_present = true
    if (patterns && patterns.length) {
      const labels = matchPointLabels(p, patterns)
      if (labels.length) {
        matchedIds.add(pid)
        for (const l of labels) matchedLabels.add(l)
        if (pid !== id) {
          otherTextIds.add(pid)
          for (const l of labels) otherTextLabels.add(l)
        }
      }
    }
    if (pid === id) continue

    const mf = Array.isArray(p.mergedFrom) ? p.mergedFrom : (p.mergedFrom != null ? [p.mergedFrom] : [])
    if (mf.some((v) => Number(v) === id)) {
      out.mergedFrom.count++
      if (out.mergedFrom.ids.length < 50) out.mergedFrom.ids.push(pid)
      otherIds.add(pid)
    }
    if (p.mergedInto != null && Number(p.mergedInto) === id) {
      out.mergedInto.count++
      if (out.mergedInto.ids.length < 50) out.mergedInto.ids.push(pid)
      otherIds.add(pid)
    }
    const cw = Array.isArray(p.conflictWith) ? p.conflictWith : (p.conflictWith != null ? [p.conflictWith] : [])
    if (cw.some((v) => Number(v) === id)) {
      out.conflictWith.count++
      if (out.conflictWith.ids.length < 50) out.conflictWith.ids.push(pid)
      otherIds.add(pid)
    }
    const fields = evidenceRefIdFields(p.evidenceRef, id)
    if (fields.length) {
      out.evidenceRef_to_id.count++
      if (out.evidenceRef_to_id.ids.length < 50) out.evidenceRef_to_id.ids.push(pid)
      for (const f of fields) {
        if (out.evidenceRef_to_id.fields.length < 10) out.evidenceRef_to_id.fields.push({ id: pid, field: f })
      }
      otherIds.add(pid)
    }
    if (anchor && anchor.file && p.evidenceRef &&
      String(p.evidenceRef.file || '') === String(anchor.file) &&
      Number(p.evidenceRef.line) === Number(anchor.line)) {
      out.evidenceRef_same_anchor.count++
      if (out.evidenceRef_same_anchor.ids.length < 50) out.evidenceRef_same_anchor.ids.push(pid)
      otherIds.add(pid)
    }
  }

  for (const e of edgeArr) {
    const ends = edgeEnds(e)
    if (!ends) continue
    if (ends.a === id || ends.b === id) {
      out.edges.count++
      if (ends.a === id) out.edges.outbound++
      if (ends.b === id) out.edges.inbound++
      if (out.edges.samples.length < 10) out.edges.samples.push(e)
      const other = ends.a === id ? ends.b : ends.a
      if (Number.isFinite(other) && other !== id) otherIds.add(other)
    }
  }
  for (const r of relArr) {
    const ends = edgeEnds(r)
    if (!ends) continue
    if (ends.a === id || ends.b === id) {
      out.relations.count++
      if (out.relations.samples.length < 10) out.relations.samples.push(r)
      const other = ends.a === id ? ends.b : ends.a
      if (Number.isFinite(other) && other !== id) otherIds.add(other)
    }
  }

  out.matched_text_points = [...matchedIds]
  out.matched_text_labels = [...matchedLabels]
  out.other_text_copies = { count: otherTextIds.size, ids: [...otherTextIds].slice(0, 50), labels: [...otherTextLabels] }
  const union = new Set([...otherIds, ...otherTextIds])
  out.unique_other_ids = { count: union.size, ids: [...union].sort((a, b) => a - b).slice(0, 100) }
  return out
}

function compactRefs(a) {
  const r = {
    edges: a.edges.count,
    relations: a.relations.count,
    mergedFrom: a.mergedFrom.count,
    mergedInto: a.mergedInto.count,
    conflictWith: a.conflictWith.count,
    evidenceRefToId: a.evidenceRef_to_id.count,
    evidenceRefSameAnchor: a.evidenceRef_same_anchor.count,
    otherTextCopies: a.other_text_copies.count,
  }
  r.any = r.edges + r.relations + r.mergedFrom + r.mergedInto + r.conflictWith + r.evidenceRefToId + r.evidenceRefSameAnchor + r.otherTextCopies
  return r
}

// ---------------------------------------------------------------------------
// 只读自检：扫描前后对「本工具读过的目录/文件」做 size+mtime 快照比对
// ---------------------------------------------------------------------------

function snapshotState(targets, maxFiles) {
  const files = new Map()
  let truncated = false
  const add = (p) => {
    if (files.has(p)) return
    const st = safeStat(p)
    if (!st || !st.isFile()) return
    files.set(p, { size: st.size, mtimeMs: st.mtimeMs })
  }
  for (const d of targets.dirs) {
    if (!existsSync(d)) continue
    let names = []
    try { names = readdirSync(d) } catch { continue }
    for (const n of names) {
      if (files.size >= maxFiles) { truncated = true; break }
      add(join(d, n))
    }
    if (truncated) break
  }
  for (const f of targets.files) add(f)
  return { files, truncated }
}

function diffState(before, after, home) {
  const changed = []
  const created = []
  const removed = []
  for (const [p, a] of before.files) {
    const b = after.files.get(p)
    if (!b) { removed.push(relTo(home, p)); continue }
    if (a.size !== b.size || a.mtimeMs !== b.mtimeMs) {
      changed.push({ path: relTo(home, p), before: { size: a.size, mtime: localTime(a.mtimeMs) }, after: { size: b.size, mtime: localTime(b.mtimeMs) } })
    }
  }
  for (const p of after.files.keys()) if (!before.files.has(p)) created.push(relTo(home, p))
  return {
    unchanged: changed.length === 0 && created.length === 0 && removed.length === 0,
    tracked_files: before.files.size,
    truncated: !!(before.truncated || after.truncated),
    changed, created, removed,
  }
}

// ---------------------------------------------------------------------------
// data.json
// ---------------------------------------------------------------------------

function buildTarget(id, p) {
  const text = typeof p.text === 'string' ? p.text : ''
  const evidence = typeof p.evidence === 'string' ? p.evidence : null
  const quote = p.evidenceRef && typeof p.evidenceRef.quote === 'string' ? p.evidenceRef.quote : null
  const dead = p.dead === true
  const archived = p.archived === true
  const label = dead && archived ? '沉底+归档' : dead ? '沉底' : archived ? '归档' : '活'
  const copies = {
    text: { present: text.length > 0, length: text.length, sha256: text ? sha256(text) : null },
    evidence: { present: evidence !== null, length: evidence ? evidence.length : 0, same_as_text: evidence === text },
    quote: { present: quote !== null, length: quote ? quote.length : 0 },
    other_fields: [],
  }
  for (const k of ['said', 'replied', 'after', 'herSide', 'title', 'titleFull', 'alias']) {
    if (typeof p[k] === 'string' && p[k].length) copies.other_fields.push({ field: k, length: p[k].length })
  }
  return {
    found: true,
    id: Number(p.id),
    title: p.title == null ? '' : String(p.title),
    titleFull: p.titleFull == null ? null : String(p.titleFull),
    alias: p.alias == null ? null : String(p.alias),
    kind: p.kind == null ? null : String(p.kind),
    text,
    textLength: text.length,
    textSha256: text ? sha256(text) : null,
    textPreview: clip(text, 80),
    state: {
      dead, deadAt: p.deadAt == null ? null : p.deadAt, deadReason: p.deadReason == null ? null : p.deadReason,
      archived, archivedAt: p.archivedAt == null ? null : p.archivedAt, archiveReason: p.archiveReason == null ? null : p.archiveReason,
      label, invisible: dead || archived,
    },
    evidenceRef: p.evidenceRef && typeof p.evidenceRef === 'object' ? p.evidenceRef : null,
    copies,
    mergedFrom: p.mergedFrom == null ? null : p.mergedFrom,
    mergedInto: p.mergedInto == null ? null : p.mergedInto,
    conflictWith: Array.isArray(p.conflictWith) ? p.conflictWith : [],
    born: p.born == null ? null : p.born,
    lastSeen: p.lastSeen == null ? null : p.lastSeen,
  }
}

function auditData(cfg, warnings) {
  const p = cfg.dataPath
  const layer = {
    path: p, exists: false, bytes: 0, mtimeMs: null, mtime: null, sha256: null,
    ok: false, error: null, points: 0, edges: 0, relations: 0,
    counts: { alive: 0, dead: 0, archived: 0, dead_and_archived: 0, evidence_ref_nonempty: 0 },
    structure: { max_id: null, next_id_present: false, next_id: null, max_plus_one: null, target_is_max: null },
    target_found: false, target_state: null, target: null,
  }
  const st = safeStat(p)
  if (!st) {
    layer.error = 'data.json 不存在'
    warnings.push('主库 data.json 不存在：' + p)
    return { layer, points: [], edges: [], relations: [] }
  }
  layer.exists = true
  layer.bytes = st.size
  layer.mtimeMs = st.mtimeMs
  layer.mtime = localTime(st.mtimeMs)
  if (st.size > cfg.limits.dataBytes) {
    layer.error = `data.json 过大（${fmtBytes(st.size)} > 上限 ${fmtBytes(cfg.limits.dataBytes)}），跳过解析`
    warnings.push('主库 ' + layer.error)
    return { layer, points: [], edges: [], relations: [] }
  }
  let buf
  try { buf = readFileSync(p) } catch (e) {
    layer.error = '读取失败：' + errMsg(e)
    warnings.push('主库 data.json ' + layer.error)
    return { layer, points: [], edges: [], relations: [] }
  }
  layer.sha256 = sha256(buf)
  if (buf.includes(0)) {
    layer.error = 'data.json 含 NUL 字节（可能是加密/二进制/损坏文件），未解析'
    warnings.push('主库 ' + layer.error)
    return { layer, points: [], edges: [], relations: [] }
  }
  let data
  try { data = JSON.parse(buf.toString('utf8').replace(/^\uFEFF/, '')) } catch (e) {
    layer.error = 'JSON 解析失败（可能加密/损坏）：' + errMsg(e)
    warnings.push('主库 ' + layer.error)
    return { layer, points: [], edges: [], relations: [] }
  }
  const points = Array.isArray(data) ? data : (data && Array.isArray(data.points) ? data.points : [])
  const edges = Array.isArray(data) ? [] : (data && Array.isArray(data.edges) ? data.edges : [])
  const relations = Array.isArray(data) ? [] : (data && Array.isArray(data.relations) ? data.relations : [])
  layer.ok = true
  layer.points = points.length
  layer.edges = edges.length
  layer.relations = relations.length

  let alive = 0, dead = 0, archived = 0, both = 0, withRef = 0
  let maxId = 0
  let target = null
  for (const x of points) {
    if (!x || typeof x !== 'object') continue
    const xid = Number(x.id)
    if (Number.isFinite(xid) && xid > maxId) maxId = xid
    const d = x.dead === true
    const a = x.archived === true
    if (d && a) both++
    if (d) dead++
    if (a) archived++
    if (!d && !a) alive++
    if (x.evidenceRef && typeof x.evidenceRef === 'object' && x.evidenceRef.file) withRef++
    if (!target && xid === cfg.id) target = x
  }
  layer.counts = { alive, dead, archived, dead_and_archived: both, evidence_ref_nonempty: withRef }
  const nextRaw = data && !Array.isArray(data) ? (data.nextId !== undefined ? data.nextId : (data.meta && data.meta.nextId)) : undefined
  const nextId = Number(nextRaw)
  layer.structure = {
    max_id: maxId || null,
    next_id_present: Number.isFinite(nextId) && nextId > 0,
    next_id: Number.isFinite(nextId) && nextId > 0 ? nextId : null,
    max_plus_one: maxId > 0 ? maxId + 1 : null,
    target_is_max: !!target && maxId === cfg.id,
  }
  if (target) {
    target = buildTarget(cfg.id, target)
    layer.target_found = true
    layer.target_state = target.state.label
  }
  return { layer, points, edges, relations, target }
}

// ---------------------------------------------------------------------------
// 通用：一份 data 备份 / 海内杂备
// ---------------------------------------------------------------------------

function scanOneStructured(f, opts) {
  const { id, patterns, mainAnchor, idRe } = opts
  let buf
  try { buf = readFileSync(f.path) } catch (e) { return { skipped: 'read_error', error: errMsg(e) } }
  if (buf.includes(0)) return { skipped: 'binary' }
  const text = buf.toString('utf8').replace(/^\uFEFF/, '')
  let parsed = null
  let parseError = null
  try { parsed = JSON.parse(text) } catch (e) { parseError = errMsg(e) }
  const structural = Array.isArray(parsed) || (parsed && typeof parsed === 'object' && Array.isArray(parsed.points))
  if (structural) {
    const points = Array.isArray(parsed) ? parsed : parsed.points
    const edges = Array.isArray(parsed) ? [] : (Array.isArray(parsed.edges) ? parsed.edges : [])
    const relations = Array.isArray(parsed) ? [] : (Array.isArray(parsed.relations) ? parsed.relations : [])
    const tp = points.find((x) => x && Number(x.id) === id) || null
    const anchor = tp && tp.evidenceRef && tp.evidenceRef.file
      ? { file: String(tp.evidenceRef.file), line: Number(tp.evidenceRef.line) || 0 }
      : mainAnchor
    const analysis = analyzeGraph(points, edges, relations, id, anchor, patterns)
    const labels = analysis.matched_text_labels
    const refs = compactRefs(analysis)
    const targetState = tp ? {
      dead: tp.dead === true,
      archived: tp.archived === true,
      title: clip(tp.title, 40),
      kind: tp.kind == null ? null : String(tp.kind),
      evidence_ref: tp.evidenceRef && tp.evidenceRef.file
        ? { file: String(tp.evidenceRef.file), line: Number(tp.evidenceRef.line) || 0 } : null,
    } : null
    return {
      parsed: true,
      parse_error: null,
      id_hit: analysis.target_present,
      text_hit: labels.length > 0,
      hit: analysis.target_present || labels.length > 0,
      matched_labels: labels,
      target_state: targetState,
      refs: refs.any ? refs : null,
      refs_any: refs.any > 0,
      point_count: points.length,
      sample: {
        file: f.name, bytes: f.bytes, mtime: localTime(f.mtimeMs), mtime_ms: f.mtimeMs,
        points: points.length, id_hit: analysis.target_present, text_hit: labels.length > 0,
        matched_labels: labels, target_state: targetState, refs: refs.any ? refs : null, coarse: false,
      },
    }
  }
  // 降级：解析不了（损坏/加密/非预期形状）就按字符串粗查 id 与片段；明确标记 coarse
  const idHit = idRe.test(text)
  const labels = patterns.filter((pat) => text.includes(pat.text)).map((pat) => pat.label)
  const textHit = labels.length > 0
  return {
    parsed: false,
    parse_error: parseError || 'unexpected_shape',
    id_hit: idHit,
    text_hit: textHit,
    hit: idHit || textHit,
    matched_labels: labels,
    target_state: null,
    refs: null,
    refs_any: false,
    point_count: null,
    sample: {
      file: f.name, bytes: f.bytes, mtime: localTime(f.mtimeMs), mtime_ms: f.mtimeMs,
      points: null, id_hit: idHit, text_hit: textHit, matched_labels: labels,
      target_state: null, refs: null, coarse: true, parse_error: parseError || 'unexpected_shape',
      parse_error_detail: parseError || null,
    },
  }
}

function scanStructuredFiles(files, opts) {
  const {
    id, patterns, mainAnchor, idRe,
    maxFiles, maxBytes, maxFileBytes, samples,
  } = opts
  const totalBytes = files.reduce((n, f) => n + f.bytes, 0)
  const out = {
    total_files: files.length, total_bytes: totalBytes,
    scanned_files: 0, scanned_bytes: 0,
    skipped_total: 0, skipped_bytes: 0, skipped: [], skipped_summary: {},
    hits: 0, id_hits: 0, text_hits: 0, unparsed: 0, with_refs: 0,
    hit_files: [], samples: [],
    limits: { max_files: maxFiles, max_bytes: maxBytes, max_file_bytes: maxFileBytes },
  }
  const skip = (f, reason) => {
    out.skipped_total++
    out.skipped_bytes += f.bytes
    out.skipped_summary[reason] = (out.skipped_summary[reason] || 0) + 1
    if (out.skipped.length < 20) out.skipped.push({ file: f.name, bytes: f.bytes, reason })
  }
  for (const f of files) {
    if (out.scanned_files >= maxFiles) { skip(f, 'file_budget'); continue }
    if (f.bytes > maxFileBytes) { skip(f, 'file_too_large'); continue }
    if (out.scanned_bytes + f.bytes > maxBytes) { skip(f, 'byte_budget'); continue }
    let r
    try { r = scanOneStructured(f, opts) } catch (e) { r = { skipped: 'scan_error', error: errMsg(e) } }
    if (r.skipped) { skip(f, r.skipped); continue }
    out.scanned_files++
    out.scanned_bytes += f.bytes
    if (!r.parsed) out.unparsed++
    if (r.hit) {
      out.hits++
      if (r.id_hit) out.id_hits++
      if (r.text_hit) out.text_hits++
      if (r.refs_any) out.with_refs++
      out.hit_files.push(f.name)
      if (out.samples.length < samples) out.samples.push(r.sample)
    }
  }
  return out
}

function auditBackups(cfg, patterns, mainAnchor, warnings) {
  const dir = cfg.backupDir
  const out = {
    backupDir: dir, exists: existsSync(dir), skipped_layer: false, reason: null,
    files_total: 0, files_bytes: 0, data: null, sea_misc: null, vectors: null,
    other: { count: 0, bytes: 0, samples: [] },
  }
  if (cfg.noBackups) {
    out.skipped_layer = true
    out.reason = '--no-backups'
    out.data = { skipped_layer: true, reason: '--no-backups' }
    out.sea_misc = { skipped_layer: true, reason: '--no-backups' }
    out.vectors = { skipped_layer: true, reason: '--no-backups' }
    return out
  }
  const idRe = idRegex(cfg.id)
  const opts = { id: cfg.id, patterns, mainAnchor, idRe, samples: cfg.samples }

  // 1) 正式 data 备份 + 向量备份分类
  let names = []
  try { names = readdirSync(dir) } catch (e) {
    if (out.exists) warnings.push('读取备份目录失败：' + errMsg(e))
  }
  const infos = []
  for (const n of names) {
    const st = safeStat(join(dir, n))
    if (st && st.isFile()) infos.push({ name: n, path: join(dir, n), bytes: st.size, mtimeMs: st.mtimeMs })
  }
  out.files_total = infos.length
  out.files_bytes = infos.reduce((n, f) => n + f.bytes, 0)
  const dataRe = /^\d{8}-\d{6}(-\d+)?\.json$/
  const vecIdxRe = /^\d{8}-\d{6}(-\d+)?\.vectors\.idx\.json$/
  const vecJsonRe = /^\d{8}-\d{6}(-\d+)?\.vectors\.json$/
  const vecBinRe = /^\d{8}-\d{6}(-\d+)?\.vectors\.bin$/
  const dataFiles = [], vecJsonFiles = [], vecIdxFiles = [], vecBinFiles = [], others = []
  for (const f of infos) {
    if (vecIdxRe.test(f.name)) vecIdxFiles.push(f)
    else if (vecJsonRe.test(f.name)) vecJsonFiles.push(f)
    else if (vecBinRe.test(f.name)) vecBinFiles.push(f)
    else if (dataRe.test(f.name)) dataFiles.push(f)
    else others.push(f)
  }
  const newestFirst = (a, b) => (a.name < b.name ? 1 : a.name > b.name ? -1 : 0)
  dataFiles.sort(newestFirst)
  vecJsonFiles.sort(newestFirst)
  vecIdxFiles.sort(newestFirst)
  vecBinFiles.sort(newestFirst)
  others.sort(newestFirst)
  out.other = {
    count: others.length,
    bytes: others.reduce((n, f) => n + f.bytes, 0),
    samples: others.slice(0, 10).map((f) => f.name),
    note: '非标准命名的备份文件不参与结构扫描，仅计数（避免误扫无关文件）',
  }

  // 2) data 备份
  out.data = {
    dir, rule: 'YYYYMMDD-HHMMSS[-N].json',
    ...scanStructuredFiles(dataFiles, {
      ...opts,
      maxFiles: cfg.limits.backupFiles,
      maxBytes: cfg.limits.backupBytes,
      maxFileBytes: cfg.limits.backupFileBytes,
    }),
  }
  if (out.data.skipped_total > 0) warnings.push(`data 备份超预算/超限：扫 ${out.data.scanned_files}/${out.data.total_files} 份，跳过 ${out.data.skipped_total} 份（${fmtBytes(out.data.skipped_bytes)}）`)

  // 3) 海内杂备（data.json.* / data.backup_* 等）+ 残留锁
  let seaNames = []
  try { seaNames = readdirSync(cfg.seaDir) } catch {}
  const seaInfos = []
  const lockNames = []
  for (const n of seaNames) {
    const fp = join(cfg.seaDir, n)
    const st = safeStat(fp)
    if (!st || !st.isFile()) continue
    if (/\.lock/i.test(n) || /^\.lock-/i.test(n)) { lockNames.push(n); continue }
    if (n !== 'data.json' && n.startsWith('data.')) seaInfos.push({ name: n, path: fp, bytes: st.size, mtimeMs: st.mtimeMs })
  }
  seaInfos.sort(newestFirst)
  const seaMisc = scanStructuredFiles(seaInfos, {
    ...opts,
    maxFiles: cfg.limits.seaMiscFiles,
    maxBytes: cfg.limits.seaMiscBytes,
    maxFileBytes: cfg.limits.seaMiscFileBytes,
  })
  out.sea_misc = { dir: cfg.seaDir, rule: 'data.*（data.json 除外，含 data.json.*.bak / data.backup_*）', ...seaMisc, locks: { count: lockNames.length, samples: lockNames.slice(0, 5) } }
  if (lockNames.length) warnings.push(`海目录里有 ${lockNames.length} 个锁文件残留：${lockNames.slice(0, 3).join('、')}（本工具不删锁；D2 前确认无活动写者）`)
  if (out.sea_misc.skipped_total > 0) warnings.push(`海内杂备超预算/超限：扫 ${out.sea_misc.scanned_files}/${out.sea_misc.total_files} 份，跳过 ${out.sea_misc.skipped_total} 份`)

  // 4) 向量备份：idx / json 查 key；bin 只计数，不逐份扫二进制
  const budget = { left: cfg.limits.vectorBackupBytes }
  const vecOut = {
    dir, hit: false, samples: [],
    json: { total: vecJsonFiles.length, bytes: vecJsonFiles.reduce((n, f) => n + f.bytes, 0), scanned: 0, scanned_bytes: 0, hits: 0, hit_files: [], samples: [], skipped_total: 0, skipped_bytes: 0, skipped: [], skipped_summary: {}, limits: { max_bytes: cfg.limits.vectorBackupBytes, max_file_bytes: cfg.limits.vectorBackupFileBytes } },
    idx: { total: vecIdxFiles.length, bytes: vecIdxFiles.reduce((n, f) => n + f.bytes, 0), scanned: 0, scanned_bytes: 0, hits: 0, hit_files: [], samples: [], skipped_total: 0, skipped_bytes: 0, skipped: [], skipped_summary: {}, limits: { max_bytes: cfg.limits.vectorBackupBytes, max_file_bytes: cfg.limits.vectorBackupFileBytes } },
    bin: { total: vecBinFiles.length, bytes: vecBinFiles.reduce((n, f) => n + f.bytes, 0), scanned: 0, note: 'vectors.bin 是 Float32 向量拼接，没有 id/正文索引；不逐份扫（D2 建议整类丢弃后重建）' },
  }
  const keyRe = idKeyRegex(cfg.id)
  const budgetSkip = (bucket, f, reason) => {
    bucket.skipped_total++
    bucket.skipped_bytes += f.bytes
    bucket.skipped_summary[reason] = (bucket.skipped_summary[reason] || 0) + 1
    if (bucket.skipped.length < 20) bucket.skipped.push({ file: f.name, bytes: f.bytes, reason })
  }
  for (const f of vecIdxFiles) {
    if (f.bytes > cfg.limits.vectorBackupFileBytes) { budgetSkip(vecOut.idx, f, 'file_too_large'); continue }
    if (budget.left < f.bytes) { budgetSkip(vecOut.idx, f, 'byte_budget'); continue }
    const r = readTextBounded(f.path, cfg.limits.vectorBackupFileBytes)
    if (!r.ok) { budgetSkip(vecOut.idx, f, r.reason || 'read_error'); continue }
    budget.left -= f.bytes
    vecOut.idx.scanned++
    vecOut.idx.scanned_bytes += f.bytes
    try {
      const obj = JSON.parse(r.text)
      const entry = obj && obj.ids ? obj.ids[String(cfg.id)] : undefined
      if (entry !== undefined) {
        vecOut.idx.hits++
        vecOut.idx.hit_files.push(f.name)
        if (vecOut.idx.samples.length < cfg.samples) vecOut.idx.samples.push({ file: f.name, bytes: f.bytes, mtime: localTime(f.mtimeMs), entry })
        if (vecOut.samples.length < cfg.samples) vecOut.samples.push({ kind: 'vectors.idx.json', file: f.name, entry })
      }
    } catch (e) { budgetSkip(vecOut.idx, f, 'parse_error') }
  }
  for (const f of vecJsonFiles) {
    if (f.bytes > cfg.limits.vectorBackupFileBytes) { budgetSkip(vecOut.json, f, 'file_too_large'); continue }
    if (budget.left < f.bytes) { budgetSkip(vecOut.json, f, 'byte_budget'); continue }
    const r = readTextBounded(f.path, cfg.limits.vectorBackupFileBytes)
    if (!r.ok) { budgetSkip(vecOut.json, f, r.reason || 'read_error'); continue }
    budget.left -= f.bytes
    vecOut.json.scanned++
    vecOut.json.scanned_bytes += f.bytes
    const coarse = keyRe.test(r.text)
    if (!coarse) continue
    let confirmed = true
    try { const obj = JSON.parse(r.text); confirmed = !!(obj && Object.prototype.hasOwnProperty.call(obj, String(cfg.id))) } catch { confirmed = false }
    if (!confirmed) continue
    vecOut.json.hits++
    vecOut.json.hit_files.push(f.name)
    if (vecOut.json.samples.length < cfg.samples) vecOut.json.samples.push({ file: f.name, bytes: f.bytes, mtime: localTime(f.mtimeMs) })
    if (vecOut.samples.length < cfg.samples) vecOut.samples.push({ kind: 'vectors.json', file: f.name })
  }
  vecOut.hit = vecOut.idx.hits + vecOut.json.hits > 0
  if (vecOut.json.skipped_total + vecOut.idx.skipped_total > 0) warnings.push(`向量备份超预算/超限：idx 扫 ${vecOut.idx.scanned}/${vecOut.idx.total}，json 扫 ${vecOut.json.scanned}/${vecOut.json.total}，跳过 ${vecOut.json.skipped_total + vecOut.idx.skipped_total} 份（bin ${vecOut.bin.total} 份按设计不扫）`)
  out.vectors = vecOut
  return out
}

// ---------------------------------------------------------------------------
// raw（.jsonl）、evidenceRef、raw 副本
// ---------------------------------------------------------------------------

function scanRawFiles(files, opts) {
  const { patterns, maxFiles, maxBytes, maxFileBytes, samples } = opts
  const out = {
    total_files: files.length,
    total_bytes: files.reduce((n, f) => n + f.bytes, 0),
    scanned_files: 0, scanned_bytes: 0,
    skipped_total: 0, skipped_bytes: 0, skipped: [], skipped_summary: {},
    hit_lines: 0, hit_files: 0, unique_texts: 0,
    files_with_hits: [], samples: [],
    at_first: null, at_last: null,
    limits: { max_files: maxFiles, max_bytes: maxBytes, max_file_bytes: maxFileBytes },
  }
  const unique = new Set()
  let atMin = null
  let atMax = null
  const skip = (f, reason) => {
    out.skipped_total++
    out.skipped_bytes += f.bytes
    out.skipped_summary[reason] = (out.skipped_summary[reason] || 0) + 1
    if (out.skipped.length < 20) out.skipped.push({ file: f.name, bytes: f.bytes, reason })
  }
  for (const f of files) {
    if (out.scanned_files >= maxFiles) { skip(f, 'file_budget'); continue }
    if (f.bytes > maxFileBytes) { skip(f, 'file_too_large'); continue }
    if (out.scanned_bytes + f.bytes > maxBytes) { skip(f, 'byte_budget'); continue }
    let buf
    try { buf = readFileSync(f.path) } catch (e) { skip(f, 'read_error'); continue }
    if (buf.includes(0)) { skip(f, 'binary'); continue }
    out.scanned_files++
    out.scanned_bytes += f.bytes
    if (!patterns.length) continue
    const text = buf.toString('utf8')
    const fileHasAny = patterns.some((pat) => text.includes(pat.text))
    if (!fileHasAny) continue
    const lines = text.split('\n')
    let lineNo = 0
    let fileHits = 0
    for (const rawLine of lines) {
      const trimmed = rawLine.trim()
      if (!trimmed) continue
      lineNo++
      const rawMatched = patterns.filter((pat) => trimmed.includes(pat.text)).map((pat) => pat.label)
      if (!rawMatched.length) continue
      let j = null
      try { j = JSON.parse(trimmed) } catch {}
      let matched = rawMatched
      if (j && typeof j.text === 'string') {
        const dec = patterns.filter((pat) => j.text.includes(pat.text)).map((pat) => pat.label)
        matched = [...new Set([...dec, ...rawMatched])]
      }
      out.hit_lines++
      fileHits++
      const decoded = j && typeof j.text === 'string' ? j.text : trimmed
      unique.add(shortHash(decoded))
      const atNum = j && Number.isFinite(Number(j.at)) ? Number(j.at) : null
      if (atNum !== null) {
        if (atMin === null || atNum < atMin) atMin = atNum
        if (atMax === null || atNum > atMax) atMax = atNum
      }
      if (out.samples.length < samples) {
        out.samples.push({
          file: f.name, line: lineNo, at: toIso(atNum), at_ms: atNum,
          who: j && j.who != null ? String(j.who) : null,
          matched, textPreview: clip(decoded, 60), raw_parse_ok: !!j,
        })
      }
    }
    if (fileHits) {
      out.hit_files++
      out.files_with_hits.push({ file: f.name, hit_lines: fileHits })
    }
  }
  out.unique_texts = unique.size
  out.at_first = toIso(atMin)
  out.at_last = toIso(atMax)
  return out
}

function resolveEvidenceRef(cfg, target, patterns, skipped) {
  const ref = target && target.evidenceRef && typeof target.evidenceRef === 'object' ? target.evidenceRef : null
  if (!ref || !ref.file) return { present: false }
  const base = {
    present: true,
    file: String(ref.file),
    line: Number(ref.line) || 0,
    quote_length: typeof ref.quote === 'string' ? ref.quote.length : 0,
    path: join(cfg.rawDir, String(ref.file)),
  }
  if (skipped) return { ...base, skipped: true, resolved: false, reason: '--no-raw' }
  const st = safeStat(base.path)
  if (!st) return { ...base, file_exists: false, resolved: false, reason: 'file_missing' }
  base.file_exists = true
  base.file_bytes = st.size
  if (st.size > cfg.limits.rawFileBytes) return { ...base, resolved: false, reason: 'file_too_large', limit_bytes: cfg.limits.rawFileBytes }
  const r = readTextBounded(base.path, cfg.limits.rawFileBytes)
  if (!r.ok) return { ...base, resolved: false, reason: r.reason || 'read_error', error: r.error || null }
  // 与 lib/evidence.js readRaw 同口径：行号按「非空行」数，不是物理行号
  const lines = r.text.split('\n').filter((x) => x.trim())
  base.lines_total = lines.length
  const rawLine = lines[base.line - 1]
  if (!rawLine) return { ...base, resolved: false, reason: 'line_out_of_range' }
  let j = null
  try { j = JSON.parse(rawLine) } catch {}
  const decoded = j && typeof j.text === 'string' ? j.text : rawLine
  const quote = typeof ref.quote === 'string' ? ref.quote : ''
  let quoteMatch = 'no_quote'
  if (quote) {
    if (j && typeof j.text === 'string') {
      if (j.text.startsWith(quote)) quoteMatch = 'startsWith'
      else if (j.text.includes(quote)) quoteMatch = 'contains'
      else if (quote.startsWith(j.text)) quoteMatch = 'text_prefix_of_quote'
      else quoteMatch = 'mismatch'
    } else {
      quoteMatch = rawLine.includes(quote) ? 'raw_contains' : 'mismatch'
    }
  }
  const labels = patterns.filter((pat) => decoded.includes(pat.text)).map((pat) => pat.label)
  return {
    ...base,
    resolved: true,
    raw_parse_ok: !!j,
    who: j && j.who != null ? String(j.who) : null,
    at: toIso(j && j.at),
    at_ms: j && Number.isFinite(Number(j.at)) ? Number(j.at) : null,
    line_matches_patterns: labels,
    quote_match: quoteMatch,
    textPreview: clip(decoded, 80),
  }
}

function auditRaw(cfg, patterns, target, warnings) {
  const dir = cfg.rawDir
  const out = {
    dir, exists: existsSync(dir), skipped_layer: false, reason: null,
    files_total: 0, bytes_total: 0, files_scanned: 0, bytes_scanned: 0,
    skipped_total: 0, skipped_bytes: 0, skipped: [], skipped_summary: {},
    evidence_ref: { present: !!(target && target.evidenceRef) },
    snippet_search: {
      patterns: patterns.map((p) => p.label), scanned: false, note: '',
      hit_lines: 0, hit_files: 0, unique_texts: 0, files_with_hits: [], samples: [],
      at_first: null, at_last: null,
    },
    alt_backups: {
      dir, exists: false, files: [], total_files: 0, total_bytes: 0,
      scanned_files: 0, scanned_bytes: 0, skipped_total: 0, skipped_bytes: 0, skipped: [],
      hit_lines: 0, hit_files: 0, unique_texts: 0, files_with_hits: [], samples: [],
      at_first: null, at_last: null,
    },
  }
  if (cfg.noRaw) {
    out.skipped_layer = true
    out.reason = '--no-raw'
    out.evidence_ref = resolveEvidenceRef(cfg, target, patterns, true)
    out.snippet_search.note = '--no-raw'
    out.alt_backups.note = '--no-raw'
    return out
  }
  out.evidence_ref = resolveEvidenceRef(cfg, target, patterns, false)
  if (out.evidence_ref.present && !out.evidence_ref.resolved) {
    warnings.push(`evidenceRef 指向的 raw 未能解析：${out.evidence_ref.file}:${out.evidence_ref.line}（${out.evidence_ref.reason || '未知原因'}）`)
  }

  let names = []
  try { names = readdirSync(dir) } catch {}
  const jsonl = []
  const rawAlt = []
  for (const n of names) {
    const fp = join(dir, n)
    const st = safeStat(fp)
    if (!st || !st.isFile()) continue
    if (/\.lock$/i.test(n)) continue
    if (n.endsWith('.jsonl')) jsonl.push({ name: n, path: fp, bytes: st.size, mtimeMs: st.mtimeMs })
    else rawAlt.push({ name: n, path: fp, bytes: st.size, mtimeMs: st.mtimeMs, from: 'raw/' })
  }
  // raw 副本还包括海目录里的 raw-clean-*.bak / raw-*.bak（12-26 清理产物）
  try {
    for (const n of readdirSync(cfg.seaDir)) {
      const fp = join(cfg.seaDir, n)
      const st = safeStat(fp)
      if (!st || !st.isFile()) continue
      if (/^raw[-.]/i.test(n) || /^raw-clean/i.test(n)) rawAlt.push({ name: n, path: fp, bytes: st.size, mtimeMs: st.mtimeMs, from: 'sea/' })
    }
  } catch {}
  jsonl.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  rawAlt.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  out.files_total = jsonl.length
  out.bytes_total = jsonl.reduce((n, f) => n + f.bytes, 0)

  // evidenceRef 指向的文件优先扫；其余按文件名升序（旧文件里的证据更多）
  const refFile = out.evidence_ref.present ? out.evidence_ref.file : null
  let ordered = jsonl
  if (refFile) {
    const first = jsonl.find((f) => f.name === refFile)
    if (first) ordered = [first, ...jsonl.filter((f) => f.name !== refFile)]
  }
  if (ordered.length) {
    if (!patterns.length) {
      out.snippet_search.scanned = false
      out.snippet_search.note = '没有可用关键片段（目标正文为空或主库不可读），未做文本扫描'
    } else {
      const r = scanRawFiles(ordered, {
        patterns, samples: cfg.samples,
        maxFiles: 1000, maxBytes: cfg.limits.rawBytes, maxFileBytes: cfg.limits.rawFileBytes,
      })
      out.files_scanned = r.scanned_files
      out.bytes_scanned = r.scanned_bytes
      out.skipped_total = r.skipped_total
      out.skipped_bytes = r.skipped_bytes
      out.skipped = r.skipped
      out.skipped_summary = r.skipped_summary
      out.snippet_search = { ...out.snippet_search, ...r, patterns: patterns.map((p) => p.label), scanned: true, note: '' }
    }
  } else if (!out.exists) {
    out.snippet_search.note = 'raw 目录不存在'
  }
  if (out.skipped_total > 0) warnings.push(`raw 超预算/超限：扫 ${out.files_scanned}/${out.files_total} 个文件，跳过 ${out.skipped_total} 个（${fmtBytes(out.skipped_bytes)}）`)

  // raw 副本（.bak-echo、raw-clean、raw-*.bak）
  const altDedup = []
  const seenAlt = new Set()
  for (const f of rawAlt) {
    if (seenAlt.has(f.path)) continue
    seenAlt.add(f.path)
    altDedup.push(f)
  }
  out.alt_backups.exists = altDedup.length > 0
  out.alt_backups.files = altDedup.map((f) => ({ name: f.name, from: f.from, bytes: f.bytes }))
  if (altDedup.length) {
    if (!patterns.length) {
      out.alt_backups.total_files = altDedup.length
      out.alt_backups.total_bytes = altDedup.reduce((n, f) => n + f.bytes, 0)
      out.alt_backups.note = '没有可用关键片段，未做文本扫描'
    } else {
      const ar = scanRawFiles(altDedup, {
        patterns, samples: cfg.samples,
        maxFiles: 100, maxBytes: cfg.limits.rawAltBytes, maxFileBytes: cfg.limits.rawFileBytes,
      })
      out.alt_backups = {
        ...out.alt_backups,
        ...ar,
        files: altDedup.map((f) => ({ name: f.name, from: f.from, bytes: f.bytes })),
        exists: true,
      }
      if (ar.skipped_total > 0) warnings.push(`raw 副本超预算/超限：扫 ${ar.scanned_files}/${ar.total_files} 个文件，跳过 ${ar.skipped_total} 个`)
    }
  } else {
    out.alt_backups.note = '没有发现 raw 副本（.bak-echo / raw-clean 等）'
  }
  return out
}

// ---------------------------------------------------------------------------
// SQLite 镜像
// ---------------------------------------------------------------------------

async function auditSqlite(cfg, patterns, target, warnings) {
  const dbPath = cfg.dbPath
  const out = {
    path: dbPath, exists: existsSync(dbPath), mode: cfg.sqliteMode, skipped: cfg.sqliteMode === 'off',
    ok: false, error: null,
    db: { bytes: 0, mtimeMs: null, mtime: null },
    sidecars: {},
    row: { found: false }, row_found: false,
    snippet_matches: { count: 0, ids: [], samples: [], by_pattern: [] },
    pragmas: null, quick_check: null,
    byte_scan: {
      scanned: false, complete: false, bytes: 0, files: [], counts: {},
      total_hits: 0, id_pattern: { pattern: '"id":' + cfg.id, count: 0 },
      skipped: [], note: '',
    },
    side_effects: { sea_files_touched: false, temp_copy: false, temp_cleaned: null, note: '' },
  }
  const st = safeStat(dbPath)
  if (!st) {
    out.error = 'memory.db 不存在'
    out.byte_scan.note = 'memory.db 不存在'
    out.side_effects.note = '未打开数据库'
    return out
  }
  out.db = { bytes: st.size, mtimeMs: st.mtimeMs, mtime: localTime(st.mtimeMs) }
  for (const suf of ['-wal', '-shm']) {
    const s = safeStat(dbPath + suf)
    out.sidecars[suf] = s ? { exists: true, bytes: s.size, mtimeMs: s.mtimeMs } : { exists: false }
  }

  // 1) 字节扫描：在原始文件里找正文片段与 `"id":<id>`，用来发现空闲页/旧页残留
  const byteFiles = [dbPath]
  const walStat = safeStat(dbPath + '-wal')
  if (walStat && walStat.size > 0) byteFiles.push(dbPath + '-wal')
  let scanLeft = cfg.limits.sqliteBytes
  let byteComplete = true
  const patBytes = patterns.map((pat) => ({ label: pat.label, buf: Buffer.from(pat.text, 'utf8') }))
  const idNeedle = Buffer.from('"id":' + cfg.id, 'utf8')
  for (const f of byteFiles) {
    const s = safeStat(f)
    if (!s || s.size === 0) continue
    if (s.size > scanLeft) {
      out.byte_scan.skipped.push({ file: basename(f), bytes: s.size, reason: 'byte_budget' })
      byteComplete = false
      continue
    }
    let buf
    try { buf = readFileSync(f) } catch (e) {
      out.byte_scan.skipped.push({ file: basename(f), bytes: s.size, reason: 'read_error' })
      byteComplete = false
      continue
    }
    scanLeft -= s.size
    out.byte_scan.bytes += s.size
    out.byte_scan.files.push({ file: basename(f), bytes: s.size })
    for (const pb of patBytes) {
      let idx = -1
      let n = 0
      while ((idx = buf.indexOf(pb.buf, idx + 1)) !== -1) {
        n++
        if (n >= 100000) break
      }
      if (n) {
        out.byte_scan.counts[pb.label] = (out.byte_scan.counts[pb.label] || 0) + n
        out.byte_scan.total_hits += n
      }
    }
    let idIdx = -1
    let idCount = 0
    while ((idIdx = buf.indexOf(idNeedle, idIdx + 1)) !== -1) {
      // `"id":7` 后面应是 , 或 }；粗查时允许空白
      const tail = buf.slice(idIdx + idNeedle.length, idIdx + idNeedle.length + 6).toString('latin1')
      if (/^\s*[,}]/.test(tail)) idCount++
      if (idCount >= 100000) break
    }
    out.byte_scan.id_pattern.count += idCount
  }
  out.byte_scan.scanned = out.byte_scan.files.length > 0
  out.byte_scan.complete = byteComplete && out.byte_scan.scanned
  out.byte_scan.total_with_id = out.byte_scan.total_hits + out.byte_scan.id_pattern.count
  if (!patterns.length) out.byte_scan.note = '无正文片段可扫（仍按 `"id":<id>` 做了 id 粗查）'
  if (!out.byte_scan.complete && out.byte_scan.skipped.length) out.byte_scan.note = (out.byte_scan.note ? out.byte_scan.note + '；' : '') + '有文件超预算/读取失败，字节扫描不完整'

  if (cfg.sqliteMode === 'off') {
    out.error = '--sqlite-mode off：跳过只读查询'
    out.side_effects.note = '未打开数据库'
    return out
  }

  // 2) 只读查询。temp：复制到系统临时目录再查，避免 WAL 读标记改写 memory.db-shm。
  let DatabaseSync = null
  try {
    const mod = await import('node:sqlite')
    DatabaseSync = mod.DatabaseSync
  } catch (e) {
    out.error = 'node:sqlite 不可用：' + errMsg(e)
    warnings.push('SQLite 查询降级：' + out.error)
    return out
  }
  if (typeof DatabaseSync !== 'function') {
    out.error = 'node:sqlite 没有导出 DatabaseSync'
    warnings.push('SQLite 查询降级：' + out.error)
    return out
  }

  const runQueries = async (dbFile) => {
    const db = new DatabaseSync(dbFile, { readOnly: true })
    const q = { ok: true, queried: true, tables: [], has_points: false, row: { found: false }, snippet_matches: { count: 0, ids: [], samples: [], by_pattern: [] }, pragmas: null, quick_check: null, error: null }
    try {
      try { q.tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => String(r.name)).slice(0, 30) } catch (e) { q.table_error = errMsg(e) }
      q.has_points = q.tables.includes('points')
      if (!q.has_points) { q.ok = false; q.error = '没有 points 表（可能是别的库/加密/损坏）'; return q }
      try {
        const row = db.prepare('SELECT id, title, kind, dead, merged_into, length(text) AS text_len, text, raw FROM points WHERE id = ?').get(cfg.id)
        if (row) {
          let rawObj = null
          try { rawObj = row.raw ? JSON.parse(row.raw) : null } catch {}
          const rowText = row.text == null ? '' : String(row.text)
          q.row = {
            found: true,
            id: Number(row.id),
            title: clip(row.title, 60),
            kind: row.kind == null ? null : String(row.kind),
            dead: row.dead === true || Number(row.dead) === 1,
            archived: rawObj ? rawObj.archived === true : null,
            merged_into: row.merged_into == null ? null : Number(row.merged_into),
            text_len: Number.isFinite(Number(row.text_len)) ? Number(row.text_len) : rowText.length,
            text_preview: clip(rowText, 80),
            text_sha256: rowText ? sha256(rowText) : null,
            text_matches_data: !!(target && typeof target.text === 'string' && rowText === target.text),
            evidence_ref: rawObj && rawObj.evidenceRef && rawObj.evidenceRef.file
              ? { file: String(rawObj.evidenceRef.file), line: Number(rawObj.evidenceRef.line) || 0 } : null,
          }
        }
      } catch (e) { q.row_error = errMsg(e) }

      try {
        if (patterns.length) {
          const where = []
          const params = []
          for (const pat of patterns) {
            for (const col of ['text', 'title', 'alias', 'raw']) {
              where.push(`instr(coalesce(${col},''), ?) > 0`)
              params.push(pat.text)
            }
          }
          const wsql = where.join(' OR ')
          const c = db.prepare(`SELECT COUNT(*) AS n FROM points WHERE ${wsql}`).get(...params)
          const rows = c && c.n ? db.prepare(`SELECT id, title, dead FROM points WHERE ${wsql} ORDER BY id LIMIT 50`).all(...params) : []
          q.snippet_matches.count = c ? Number(c.n) || 0 : 0
          q.snippet_matches.ids = rows.map((r) => Number(r.id))
          q.snippet_matches.samples = rows.slice(0, 10).map((r) => ({ id: Number(r.id), title: clip(r.title, 40), dead: Number(r.dead) === 1 }))
          for (const pat of patterns) {
            try {
              const pc = db.prepare("SELECT COUNT(*) AS n FROM points WHERE instr(coalesce(text,''),?) > 0 OR instr(coalesce(title,''),?) > 0 OR instr(coalesce(alias,''),?) > 0 OR instr(coalesce(raw,''),?) > 0").get(pat.text, pat.text, pat.text, pat.text)
              const prs = pc && pc.n ? db.prepare("SELECT id FROM points WHERE instr(coalesce(text,''),?) > 0 OR instr(coalesce(title,''),?) > 0 OR instr(coalesce(alias,''),?) > 0 OR instr(coalesce(raw,''),?) > 0 ORDER BY id LIMIT 30").all(pat.text, pat.text, pat.text, pat.text) : []
              q.snippet_matches.by_pattern.push({ label: pat.label, count: pc ? Number(pc.n) || 0 : 0, ids: prs.map((r) => Number(r.id)) })
            } catch (e) { q.snippet_matches.by_pattern.push({ label: pat.label, error: errMsg(e) }) }
          }
        }
      } catch (e) { q.snippet_error = errMsg(e) }

      try {
        const pc = db.prepare('PRAGMA page_count').get()
        const fl = db.prepare('PRAGMA freelist_count').get()
        const jm = db.prepare('PRAGMA journal_mode').get()
        const sd = db.prepare('PRAGMA secure_delete').get()
        const pageCount = pc ? Number(pc.page_count) || 0 : 0
        const freelist = fl ? Number(fl.freelist_count) || 0 : 0
        q.pragmas = {
          page_count: pageCount,
          freelist_count: freelist,
          freelist_ratio: pageCount ? Number((freelist / pageCount).toFixed(3)) : null,
          journal_mode: jm ? String(jm.journal_mode) : null,
          secure_delete: sd ? Number(sd.secure_delete) : null,
        }
      } catch (e) { q.pragma_error = errMsg(e) }
      try {
        const qc = db.prepare('PRAGMA quick_check').get()
        q.quick_check = qc ? (qc.quick_check === undefined ? Object.values(qc)[0] : qc.quick_check) : null
      } catch (e) { q.quick_check = 'error: ' + errMsg(e) }
      return q
    } finally {
      try { db.close() } catch {}
    }
  }

  let query = null
  if (cfg.sqliteMode === 'direct') {
    out.side_effects.note = '只读直连：不写主库，但 WAL 模式可能刷新 memory.db-shm 的读标记（readonly_check 会如实记录）'
    try { query = await runQueries(dbPath) } catch (e) { query = { ok: false, error: errMsg(e) } }
    query.mode = 'direct'
  } else {
    // temp：复制 db + 必要 sidecar 到系统临时目录；不碰识海目录
    const sizeGuard = cfg.limits.sqliteBytes
    if (st.size > sizeGuard) {
      out.error = `memory.db 过大（${fmtBytes(st.size)} > 上限 ${fmtBytes(sizeGuard)}），跳过只读查询`
      warnings.push('SQLite ' + out.error)
      out.side_effects.note = '未建立临时副本（超上限）'
      return out
    }
    let tmpDir = null
    try {
      tmpDir = mkdtempSync(join(tmpdir(), 'forget-audit-sqlite-'))
      const tmpDb = join(tmpDir, 'memory.db')
      copyFileSync(dbPath, tmpDb)
      let walBytes = 0
      let shmBytes = 0
      const ws = safeStat(dbPath + '-wal')
      if (ws && ws.size > 0) {
        if (ws.size > sizeGuard) throw new Error('WAL 过大（' + fmtBytes(ws.size) + '）')
        copyFileSync(dbPath + '-wal', tmpDb + '-wal')
        walBytes = ws.size
      }
      const ss = safeStat(dbPath + '-shm')
      if (ss && ss.size > 0) {
        try { copyFileSync(dbPath + '-shm', tmpDb + '-shm'); shmBytes = ss.size } catch {}
      }
      out.side_effects.temp_copy = true
      try {
        query = await runQueries(tmpDb)
        query.mode = 'temp-copy'
        query.temp_copy = { db_bytes: st.size, wal_bytes: walBytes, shm_bytes: shmBytes, cleaned: false }
      } catch (e) {
        // 带 WAL 的临时副本打不开时，退回仅主库快照再试一次（会漏掉未 checkpoint 的写入，需明确提示）
        if (walBytes > 0) {
          warnings.push('SQLite 带 WAL 的临时副本查询失败，退回主库快照（可能漏未 checkpoint 行）：' + errMsg(e))
          try {
            const dir2 = mkdtempSync(join(tmpDir, 'main-only-'))
            copyFileSync(dbPath, join(dir2, 'memory.db'))
            query = await runQueries(join(dir2, 'memory.db'))
            query.mode = 'temp-copy-main-only'
          } catch (e2) { query = { ok: false, error: errMsg(e) + '；主库快照重试也失败：' + errMsg(e2) } }
        } else {
          query = { ok: false, error: errMsg(e) }
        }
      }
    } catch (e) {
      query = { ok: false, error: errMsg(e) }
      out.side_effects.note = '临时副本建立/查询失败'
    } finally {
      if (tmpDir) {
        try {
          rmSync(tmpDir, { recursive: true, force: true })
          out.side_effects.temp_cleaned = true
          if (query && query.temp_copy) query.temp_copy.cleaned = true
        } catch (e) {
          out.side_effects.temp_cleaned = false
          warnings.push('SQLite 临时副本清理失败（系统临时目录 ' + tmpDir + '）：' + errMsg(e))
        }
      }
    }
  }

  if (query) {
    out.query = query
    out.ok = query.ok === true
    out.error = query.error || null
    if (query.row && query.row.found) { out.row = query.row; out.row_found = true }
    if (query.snippet_matches) out.snippet_matches = query.snippet_matches
    if (query.pragmas) out.pragmas = query.pragmas
    if (query.quick_check !== undefined) out.quick_check = query.quick_check
    if (!out.ok) warnings.push('SQLite 只读查询失败（已降级）：' + (out.error || '未知错误'))
  } else {
    out.error = out.error || '查询未执行'
  }
  return out
}

// ---------------------------------------------------------------------------
// 海内向量（vectors.json / idx / bin / queue / sent / vectors2-3）
// ---------------------------------------------------------------------------

function auditVectors(cfg, patterns, warnings) {
  const dir = cfg.seaDir
  const idStr = String(cfg.id)
  const out = {
    dir, hit: false, complete: true, hits: [], notes: [],
    files: {
      vectors_json: null, vectors_idx: null, vectors_bin: null,
      vectors_queue: null, sent_json: null, vectors2_json: null, vectors3_json: null,
    },
  }
  const idRe = idKeyRegex(cfg.id)
  const mark = (name) => { if (!out.hits.includes(name)) out.hits.push(name) }

  // vectors.json：id -> 向量条目（不含正文；不需要文本扫描）
  {
    const p = join(dir, 'vectors.json')
    const st = safeStat(p)
    const info = { path: p, exists: !!st, bytes: st ? st.size : 0, mtime: st ? localTime(st.mtimeMs) : null, scanned: false, keys: null, has_id: false, entry: null, error: null, skipped: null, text_search: 'not_applicable（只存 id→向量，不含正文）' }
    if (st) {
      const r = readTextBounded(p, cfg.limits.binCoarseBytes)
      if (r.ok) {
        try {
          const obj = JSON.parse(r.text)
          info.scanned = true
          info.keys = obj && typeof obj === 'object' ? Object.keys(obj).length : 0
          if (obj && typeof obj === 'object' && Object.prototype.hasOwnProperty.call(obj, idStr)) {
            info.has_id = true
            const e = obj[idStr]
            info.entry = { model: e && e.m ? String(e.m) : null, dim: e && Array.isArray(e.v) ? e.v.length : null, at: e && e.at ? e.at : null }
          }
        } catch (e) { info.error = errMsg(e); info.skipped = 'parse_error' }
      } else { info.skipped = r.reason || 'read_error'; info.error = r.error || null }
    }
    if (info.has_id) mark('vectors.json')
    out.files.vectors_json = info
  }

  // vectors.idx.json：id -> {h, off, len, ...}；bin 的偏移账本
  let idxEntry = null
  {
    const p = join(dir, 'vectors.idx.json')
    const st = safeStat(p)
    const info = { path: p, exists: !!st, bytes: st ? st.size : 0, mtime: st ? localTime(st.mtimeMs) : null, scanned: false, ids: null, mapped: false, entry: null, error: null, skipped: null }
    if (st) {
      const r = readTextBounded(p, cfg.limits.binCoarseBytes)
      if (r.ok) {
        try {
          const obj = JSON.parse(r.text)
          info.scanned = true
          info.ids = obj && obj.ids && typeof obj.ids === 'object' ? Object.keys(obj.ids).length : 0
          if (obj && obj.ids && Object.prototype.hasOwnProperty.call(obj.ids, idStr)) {
            info.mapped = true
            info.entry = obj.ids[idStr]
            idxEntry = obj.ids[idStr]
          }
        } catch (e) { info.error = errMsg(e); info.skipped = 'parse_error' }
      } else { info.skipped = r.reason || 'read_error'; info.error = r.error || null }
    }
    if (info.mapped) mark('vectors.idx.json')
    out.files.vectors_idx = info
  }

  // vectors.bin：Float32 裸拼接；用 idx 的 off/len 判断映射，并对 id 字面做粗查（仅参考）
  let idxExists = out.files.vectors_idx.exists
  {
    const p = join(dir, 'vectors.bin')
    const st = safeStat(p)
    const info = { path: p, exists: !!st, bytes: st ? st.size : 0, mtime: st ? localTime(st.mtimeMs) : null, mapped: false, off: null, len: null, bytes_available: false, coarse: { pattern: '"' + cfg.id + '"', hits: 0, offsets: [], note: '二进制里按 ASCII 字面粗查，仅供旁证；向量值本身无法按正文检索' }, text_search: 'not_searchable（Float32 向量，没有正文）', skipped: null }
    if (st) {
      if (idxEntry && idxEntry.off !== undefined && idxEntry.len !== undefined) {
        info.off = Number(idxEntry.off)
        info.len = Number(idxEntry.len)
        info.mapped = true
        info.bytes_available = Number.isFinite(info.off) && Number.isFinite(info.len) && info.off >= 0 && info.len > 0 && info.off + info.len <= st.size
      }
      if (info.mapped) mark('vectors.bin（账本映射）')
      if (st.size <= cfg.limits.binCoarseBytes) {
        try {
          const buf = readFileSync(p)
          const needle = Buffer.from('"' + idStr + '"', 'latin1')
          let idx2 = -1
          while ((idx2 = buf.indexOf(needle, idx2 + 1)) !== -1) {
            info.coarse.hits++
            if (info.coarse.offsets.length < 10) info.coarse.offsets.push(idx2)
          }
        } catch (e) { info.coarse.error = errMsg(e); info.skipped = 'read_error' }
      } else {
        info.skipped = 'too_large_for_coarse'
        out.notes.push(`vectors.bin 超过粗查上限（${fmtBytes(st.size)} > ${fmtBytes(cfg.limits.binCoarseBytes)}），未做字面粗查`)
      }
    }
    out.files.vectors_bin = info
  }

  // vectors.queue.json
  {
    const p = join(dir, 'vectors.queue.json')
    const st = safeStat(p)
    const info = { path: p, exists: !!st, bytes: st ? st.size : 0, scanned: false, queued: null, has_id: false, error: null, skipped: null }
    if (st) {
      const r = readTextBounded(p, 8 * MB)
      if (r.ok) {
        try {
          const obj = JSON.parse(r.text)
          info.scanned = true
          const ids = Array.isArray(obj && obj.ids) ? obj.ids.map(Number) : []
          info.queued = ids.length
          info.has_id = ids.includes(cfg.id)
        } catch (e) { info.error = errMsg(e); info.skipped = 'parse_error' }
      } else { info.skipped = r.reason || 'read_error'; info.error = r.error || null }
    }
    if (info.has_id) mark('vectors.queue.json')
    out.files.vectors_queue = info
  }

  // sent.json（句向量侧车；可能带句子文本，能扫片段）
  {
    const p = join(dir, 'sent.json')
    const st = safeStat(p)
    const info = { path: p, exists: !!st, bytes: st ? st.size : 0, scanned: false, keys: null, has_id: false, snippet_hits: {}, total_snippet_hits: 0, error: null, skipped: null }
    if (st) {
      const r = readTextBounded(p, 32 * MB)
      if (r.ok) {
        info.scanned = true
        try { const obj = JSON.parse(r.text); info.keys = obj && typeof obj === 'object' ? Object.keys(obj).length : 0; info.has_id = !!(obj && typeof obj === 'object' && Object.prototype.hasOwnProperty.call(obj, idStr)) } catch { info.keys = null }
        for (const pat of patterns) {
          const n = countOccurrences(r.text, pat.text)
          if (n) { info.snippet_hits[pat.label] = n; info.total_snippet_hits += n }
        }
      } else { info.skipped = r.reason || 'read_error'; info.error = r.error || null }
    }
    if (info.has_id || info.total_snippet_hits > 0) mark('sent.json')
    out.files.sent_json = info
  }

  // vectors2.json / vectors3.json（新模型侧车；有就顺手查 key）
  for (const [name, file] of [['vectors2_json', 'vectors2.json'], ['vectors3_json', 'vectors3.json']]) {
    const p = join(dir, file)
    const st = safeStat(p)
    const info = { path: p, exists: !!st, bytes: st ? st.size : 0, scanned: false, keys: null, has_id: false, error: null, skipped: null }
    if (st) {
      const r = readTextBounded(p, cfg.limits.binCoarseBytes)
      if (r.ok) {
        info.scanned = true
        try {
          const obj = JSON.parse(r.text)
          info.keys = obj && typeof obj === 'object' ? Object.keys(obj).length : 0
          info.has_id = !!(obj && typeof obj === 'object' && Object.prototype.hasOwnProperty.call(obj, idStr))
        } catch (e) { info.error = errMsg(e); info.skipped = 'parse_error' }
      } else { info.skipped = r.reason || 'read_error'; info.error = r.error || null }
    }
    if (info.has_id) mark(file)
    out.files[name] = info
  }

  // 完整性：有跳过的文件/粗查未做/有 bin 但没有 idx 账本 => 不能判「干净」
  for (const info of Object.values(out.files)) {
    if (info && (info.skipped || info.error)) out.complete = false
  }
  if (out.files.vectors_bin.exists && !idxExists) out.complete = false
  out.hit = out.hits.length > 0
  return out
}

// ---------------------------------------------------------------------------
// HTML / 导出镜像 / 桌面导出
// ---------------------------------------------------------------------------

function discoverExportCandidates(cfg) {
  const html = []
  const add = (label, p) => { if (p && !html.some((x) => x.path === p)) html.push({ label, path: p }) }
  add('touch_html', cfg.touchHtml)
  add('touch_html_sea', cfg.touchHtmlSea)
  // 2026-12-28：新根为主时，旧根的触屏版 HTML 仍可能带旧数据——一起查（只读）。
  add('legacy_touch_html', cfg.legacyTouchHtml)
  let deskNames = []
  try { deskNames = readdirSync(cfg.desktopDir) } catch {}
  const deskHtml = deskNames.filter((n) => /^(意识海|识海).*\.html$/i.test(n)).sort().slice(0, 20)
  for (const n of deskHtml) add(n === '意识海.html' ? 'desktop_html' : 'desktop_html:' + n, join(cfg.desktopDir, n))
  let strayNames = []
  try { strayNames = readdirSync(cfg.strayDir).filter((n) => /\.html?$/i.test(n)).sort().slice(0, 20) } catch {}
  for (const n of strayNames) add('stray_html', join(cfg.strayDir, n))
  const exportRe = new RegExp('^识海-' + escapeRegExp(cfg.sea) + '-.*\\.json$')
  const desktopExports = deskNames.filter((n) => exportRe.test(n)).sort().slice(0, 50).map((n) => join(cfg.desktopDir, n))
  return {
    html,
    desktopExports,
    desktopHtmlCandidates: deskHtml.map((n) => join(cfg.desktopDir, n)),
    strayHtml: strayNames.map((n) => join(cfg.strayDir, n)),
    desktopExportPattern: `识海-${cfg.sea}-*.json`,
  }
}

function scanExportFile(p, label, opts) {
  const { patterns, id, title, maxBytes } = opts
  const st = safeStat(p)
  const info = {
    label, path: p, exists: !!st, bytes: st ? st.size : 0,
    mtime: st ? localTime(st.mtimeMs) : null, scanned: false,
    matched_labels: [], text_hits: 0, title_hit: false, id_hit: false,
    hit: false, skipped: null, error: null,
  }
  if (!st) return info
  if (st.size > maxBytes) { info.skipped = 'too_large'; return info }
  let buf
  try { buf = readFileSync(p) } catch (e) { info.skipped = 'read_error'; info.error = errMsg(e); return info }
  if (buf.includes(0)) { info.skipped = 'binary'; return info }
  const text = buf.toString('utf8')
  info.scanned = true
  for (const pat of patterns) {
    const n = countOccurrences(text, pat.text)
    if (n) { info.matched_labels.push(pat.label); info.text_hits += n }
  }
  if (title && title.length >= 2) {
    if (text.includes(title)) info.title_hit = true
    else {
      const esc = JSON.stringify(title).slice(1, -1)
      if (esc && esc !== title && text.includes(esc)) info.title_hit = true
    }
  }
  info.id_hit = idRegex(id).test(text)
  info.hit = info.matched_labels.length > 0 || info.title_hit || info.id_hit
  return info
}

/**
 * 结构化看一份导出 JSON 里有没有引用目标 id：
 *   - data 形状：points[].id、edges/relations 端点
 *   - 纯边文件（_edges.json）：数组元素 {a,b} / {from,to}
 * 文本片段由 scanExportFile 负责；这里补「只出现在边/合并字段里的 id」。
 */
function jsonIdRefs(p, id, maxBytes = 128 * MB) {
  const out = { parsed: false, point_matches: 0, edge_matches: 0, relation_matches: 0, hits: 0, error: null }
  const r = readTextBounded(p, maxBytes)
  if (!r.ok) { out.error = r.reason || 'read_error'; return out }
  let obj
  try { obj = JSON.parse(r.text) } catch { out.error = 'parse_error'; return out }
  out.parsed = true
  const isEdgeLike = (e) => e && typeof e === 'object' && (e.a !== undefined || e.from !== undefined)
  const pts = Array.isArray(obj) ? (obj.some(isEdgeLike) ? [] : obj) : (obj && Array.isArray(obj.points) ? obj.points : [])
  for (const x of pts) if (x && Number(x.id) === id) out.point_matches++
  const edges = Array.isArray(obj) ? (obj.some(isEdgeLike) ? obj : []) : (obj && Array.isArray(obj.edges) ? obj.edges : [])
  for (const e of edges) {
    const ends = edgeEnds(e)
    if (ends && (ends.a === id || ends.b === id)) out.edge_matches++
  }
  const rels = Array.isArray(obj) ? [] : (obj && Array.isArray(obj.relations) ? obj.relations : [])
  for (const r2 of rels) {
    const ends = edgeEnds(r2)
    if (ends && (ends.a === id || ends.b === id)) out.relation_matches++
  }
  out.hits = out.point_matches + out.edge_matches + out.relation_matches
  return out
}

function auditExports(cfg, discovery, patterns, target, warnings) {
  const title = target ? String(target.title || '') : ''
  const maxBytes = cfg.limits.htmlBytes
  const opts = { patterns, id: cfg.id, title, maxBytes }
  const out = {
    hit: false, complete: true,
    files_total: 0, files_scanned: 0, files_hit: 0,
    text_hit_files: 0, title_hit_files: 0, id_hit_files: 0,
    hit_files: [], skipped: [],
    html: { entries: [], samples: [], files_total: 0, scanned: 0, hit: 0, hit_files: [] },
    mirror: { dir: cfg.mirrorDir, exists: false, md_total: 0, md_scanned: 0, md_hit: 0, md_samples: [], hit_files: [], data_full: null, edges: null, other_json: [], hit: false },
    desktop_export: { dir: cfg.desktopDir, pattern: discovery.desktopExportPattern, files_total: 0, scanned: 0, hit: 0, samples: [], hit_files: [], skipped: [] },
  }
  // 1) HTML 候选（触屏版 / 桌面 / stray）
  for (const cand of discovery.html) {
    const info = scanExportFile(cand.path, cand.label, opts)
    if (!info.exists) continue
    out.html.entries.push(info)
  }
  for (const e of out.html.entries) {
    out.files_total++
    if (e.skipped) {
      out.skipped.push({ path: relTo(cfg.home, e.path), reason: e.skipped })
      out.complete = false
      continue
    }
    out.files_scanned++
    if (e.hit) {
      out.html.hit++
      out.html.samples.push(e)
      out.html.hit_files.push(relTo(cfg.home, e.path))
      out.files_hit++
      out.hit_files.push(relTo(cfg.home, e.path))
      if (e.matched_labels.length) out.text_hit_files++
      if (e.title_hit) out.title_hit_files++
      if (e.id_hit) out.id_hit_files++
    }
  }

  // 2) mirror 目录：md + _data.full.json + _edges.json + 其它 json
  const md = []
  let mnames = []
  try { mnames = readdirSync(cfg.mirrorDir) } catch {}
  out.mirror.exists = existsSync(cfg.mirrorDir)
  for (const n of mnames) {
    const fp = join(cfg.mirrorDir, n)
    const st = safeStat(fp)
    if (!st || !st.isFile()) continue
    if (/^\d{4}-.+\.md$/.test(n)) md.push({ name: n, path: fp, bytes: st.size, mtimeMs: st.mtimeMs })
  }
  md.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  out.mirror.md_total = md.length
  let mdBytes = 0
  for (const f of md) {
    if (out.mirror.md_scanned >= cfg.limits.mirrorFiles) {
      out.skipped.push({ path: relTo(cfg.home, f.path), reason: 'file_budget' })
      out.complete = false
      continue
    }
    if (mdBytes + f.bytes > cfg.limits.mirrorBytes) {
      out.skipped.push({ path: relTo(cfg.home, f.path), reason: 'byte_budget' })
      out.complete = false
      continue
    }
    mdBytes += f.bytes
    const info = scanExportFile(f.path, 'mirror_md', opts)
    if (info.skipped) { out.skipped.push({ path: relTo(cfg.home, f.path), reason: info.skipped }); out.complete = false; continue }
    out.mirror.md_scanned++
    out.files_total++
    out.files_scanned++
    // 文件名本身也是残留：0007-标题.md 里带目标 id / 标题，哪怕正文已被清掉
    const nameIdHit = Number((f.name.match(/^(\d+)-/) || [])[1]) === cfg.id
    const nameTitleHit = title.length >= 2 && f.name.includes(title)
    if (info.hit || nameIdHit || nameTitleHit) {
      out.mirror.md_hit++
      out.mirror.hit_files.push(f.name)
      if (out.mirror.md_samples.length < cfg.samples) out.mirror.md_samples.push({ file: f.name, bytes: f.bytes, matched_labels: info.matched_labels, title_hit: info.title_hit || nameTitleHit, id_hit: info.id_hit || nameIdHit, file_name_id_hit: nameIdHit, file_name_title_hit: nameTitleHit, text_hits: info.text_hits })
      out.files_hit++
      out.hit_files.push(relTo(cfg.home, f.path))
      if (info.matched_labels.length) out.text_hit_files++
      if (info.title_hit || nameTitleHit) out.title_hit_files++
      if (info.id_hit || nameIdHit) out.id_hit_files++
    } else {
      // 未命中的 md 也计入 files_scanned/files_total；上面已计
    }
  }
  for (const n of ['_data.full.json', '_edges.json']) {
    const fp = join(cfg.mirrorDir, n)
    const info = scanExportFile(fp, 'mirror:' + n, opts)
    const key = n === '_data.full.json' ? 'data_full' : 'edges'
    if (info.exists) {
      out.files_total++
      if (info.skipped) { out.skipped.push({ path: relTo(cfg.home, fp), reason: info.skipped }); out.complete = false; continue }
      out.files_scanned++
      const extra = jsonIdRefs(fp, cfg.id)
      if (extra.hits > 0) { info.id_hit = true; info.hit = true }
      info.structural_refs = extra
      if (info.hit) {
        out.files_hit++
        out.hit_files.push(relTo(cfg.home, fp))
        if (info.matched_labels.length) out.text_hit_files++
        if (info.title_hit) out.title_hit_files++
        if (info.id_hit) out.id_hit_files++
      }
    }
    out.mirror[key] = info.exists ? info : null
  }
  const otherJson = mnames.filter((n) => n.endsWith('.json') && !['_data.full.json', '_edges.json'].includes(n)).sort().slice(0, 30)
  for (const n of otherJson) {
    const fp = join(cfg.mirrorDir, n)
    const info = scanExportFile(fp, 'mirror:' + n, opts)
    if (!info.exists) continue
    out.mirror.other_json.push(info)
    out.files_total++
    if (info.skipped) { out.skipped.push({ path: relTo(cfg.home, fp), reason: info.skipped }); out.complete = false; continue }
    out.files_scanned++
    const extra = jsonIdRefs(fp, cfg.id)
    if (extra.hits > 0) { info.id_hit = true; info.hit = true }
    info.structural_refs = extra
    if (info.hit) {
      out.files_hit++
      out.hit_files.push(relTo(cfg.home, fp))
      if (info.matched_labels.length) out.text_hit_files++
      if (info.title_hit) out.title_hit_files++
      if (info.id_hit) out.id_hit_files++
    }
  }
  out.mirror.hit = out.mirror.md_hit > 0 || !!(out.mirror.data_full && out.mirror.data_full.hit) || !!(out.mirror.edges && out.mirror.edges.hit) || out.mirror.other_json.some((x) => x.hit)

  // 3) 桌面导出 JSON
  out.desktop_export.files_total = discovery.desktopExports.length
  for (const fp of discovery.desktopExports) {
    const info = scanExportFile(fp, 'desktop_export', opts)
    if (!info.exists) continue
    if (info.skipped) { out.desktop_export.skipped.push({ file: basename(fp), reason: info.skipped }); out.skipped.push({ path: relTo(cfg.home, fp), reason: info.skipped }); out.complete = false; continue }
    out.desktop_export.scanned++
    out.files_total++
    out.files_scanned++
    const extra = jsonIdRefs(fp, cfg.id)
    if (extra.hits > 0) { info.id_hit = true; info.hit = true }
    info.structural_refs = extra
    if (info.hit) {
      out.desktop_export.hit++
      out.desktop_export.hit_files.push(basename(fp))
      if (out.desktop_export.samples.length < cfg.samples) out.desktop_export.samples.push({ file: basename(fp), bytes: info.bytes, matched_labels: info.matched_labels, title_hit: info.title_hit, id_hit: info.id_hit, text_hits: info.text_hits, structural_refs: extra })
      out.files_hit++
      out.hit_files.push(relTo(cfg.home, fp))
      if (info.matched_labels.length) out.text_hit_files++
      if (info.title_hit) out.title_hit_files++
      if (info.id_hit) out.id_hit_files++
    }
  }
  if (!patterns.length && out.files_total > 0 && out.text_hit_files === 0) out.complete = false
  out.hit = out.files_hit > 0
  if (out.skipped.length) warnings.push(`HTML/导出层有 ${out.skipped.length} 个文件未扫（超限/二进制/读失败），结论不完整`)
  return out
}

// ---------------------------------------------------------------------------
// 汇总与输出
// ---------------------------------------------------------------------------

function buildReferencesLayer(cfg, dataLayer, points, edges, relations, target, patterns) {
  if (!dataLayer.ok) {
    return { available: true, graph_readable: false, error: dataLayer.error || 'data.json 不可读', target: null }
  }
  const anchor = target && target.evidenceRef && target.evidenceRef.file
    ? { file: String(target.evidenceRef.file), line: Number(target.evidenceRef.line) || 0 } : null
  const a = analyzeGraph(points, edges, relations, cfg.id, anchor, patterns)
  return {
    available: true,
    graph_readable: true,
    error: null,
    target: target ? {
      mergedFrom: target.mergedFrom == null ? null : target.mergedFrom,
      mergedInto: target.mergedInto == null ? null : target.mergedInto,
      conflictWith: target.conflictWith || [],
      evidenceRef: target.evidenceRef || null,
    } : null,
    edges: a.edges,
    relations: a.relations,
    mergedFrom: a.mergedFrom,
    mergedInto: a.mergedInto,
    conflictWith: a.conflictWith,
    evidenceRef_to_id: a.evidenceRef_to_id,
    evidenceRef_same_anchor: a.evidenceRef_same_anchor,
    other_text_copies: a.other_text_copies,
    unique_other_ids: a.unique_other_ids,
    matched_text_points: a.matched_text_points,
    matched_text_labels: a.matched_text_labels,
  }
}

function buildSummary(result) {
  const L = result.layers || {}
  const r = result
  const items = []
  const add = (key, label, status, detail) => items.push({ key, label, status, hit: status === 'hit', detail })

  // 1) 主库
  {
    const d = L.data || {}
    if (!d.ok) add('data', '主库 data.json', 'unknown', d.error || '主库不可读，无法确认目标状态')
    else if (d.target_found) add('data', '主库 data.json', 'hit', `目标点仍在主库（${r.target?.state?.label || '?'}）`)
    else add('data', '主库 data.json', 'clean', '主库未找到该 id')
  }
  // 2) data 备份
  {
    const b = L.backups?.data
    if (!b || b.skipped_layer) add('backup_data', 'data 备份', 'unknown', b?.reason || '未扫描')
    else if ((b.hits || 0) > 0) add('backup_data', 'data 备份', 'hit', `命中 ${b.hits}/${b.scanned_files}（共 ${b.total_files}；跳过 ${b.skipped_total || 0}）`)
    else if ((b.skipped_total || 0) > 0 || (b.unparsed || 0) > 0) add('backup_data', 'data 备份', 'unknown', `扫 ${b.scanned_files}/${b.total_files}，跳过 ${b.skipped_total || 0}，未解析 ${b.unparsed || 0}；未命中但扫描不完整`)
    else add('backup_data', 'data 备份', 'clean', `扫 ${b.scanned_files}/${b.total_files}，未命中`)
  }
  // 3) 海内杂备
  {
    const b = L.backups?.sea_misc
    if (!b || b.skipped_layer) add('backup_sea_misc', '海内杂备', 'unknown', b?.reason || '未扫描')
    else if ((b.hits || 0) > 0) add('backup_sea_misc', '海内杂备', 'hit', `命中 ${b.hits}/${b.scanned_files}（共 ${b.total_files}；跳过 ${b.skipped_total || 0}）`)
    else if ((b.skipped_total || 0) > 0 || (b.unparsed || 0) > 0) add('backup_sea_misc', '海内杂备', 'unknown', `扫 ${b.scanned_files}/${b.total_files}，跳过 ${b.skipped_total || 0}，未解析 ${b.unparsed || 0}；未命中但扫描不完整`)
    else add('backup_sea_misc', '海内杂备', 'clean', `扫 ${b.scanned_files}/${b.total_files}，未命中`)
  }
  // 4) 向量备份
  {
    const bv = L.backups?.vectors
    if (!bv || bv.skipped_layer) add('backup_vectors', '向量备份', 'unknown', bv?.reason || '未扫描')
    else {
      // bin 是 Float32 裸缓存，不含 id/正文，无法按 id 归属；json/idx 全扫过即可判这一层
      const incomplete = (bv.json?.skipped_total || 0) > 0 || (bv.idx?.skipped_total || 0) > 0
      if (bv.hit) add('backup_vectors', '向量备份', 'hit', `vectors.json 命中 ${bv.json?.hits || 0}/${bv.json?.scanned || 0}、idx 命中 ${bv.idx?.hits || 0}/${bv.idx?.scanned || 0}（bin ${bv.bin?.total || 0} 份未扫）`)
      else if (incomplete) add('backup_vectors', '向量备份', 'unknown', `json 扫 ${bv.json?.scanned || 0}/${bv.json?.total || 0}、idx 扫 ${bv.idx?.scanned || 0}/${bv.idx?.total || 0}（超预算/超限）；未命中但未穷尽`)
      else add('backup_vectors', '向量备份', 'clean', `json/idx 全扫未命中；bin ${bv.bin?.total || 0} 份（二进制裸缓存，无 id/正文，按设计不扫）`)
    }
  }
  // 5) raw
  {
    const rw = L.raw || {}
    if (rw.skipped_layer) add('raw', 'raw', 'unknown', rw.reason || '未扫描')
    else {
      const hit = (rw.snippet_search?.hit_lines || 0) > 0 || !!rw.evidence_ref?.resolved
      const partial = (rw.skipped_total || 0) > 0 ||
        (rw.evidence_ref?.present && !rw.evidence_ref?.resolved) ||
        ((rw.files_total || 0) > 0 && rw.snippet_search?.scanned === false)
      if (hit) add('raw', 'raw', 'hit', `片段命中 ${rw.snippet_search?.hit_lines || 0} 行 / ${rw.snippet_search?.hit_files || 0} 文件；evidenceRef ${rw.evidence_ref?.present ? (rw.evidence_ref.resolved ? '已解析' : '未解析') : '无'}；跳过 ${rw.skipped_total || 0}`)
      else if (partial) add('raw', 'raw', 'unknown', `未命中但扫描不完整（跳过 ${rw.skipped_total || 0}；patterns=${rw.snippet_search?.patterns?.length || 0}；evidenceRef ${rw.evidence_ref?.present ? '未解析' : '无'}）`)
      else add('raw', 'raw', 'clean', `扫 ${rw.files_scanned}/${rw.files_total} 个文件，未命中；evidenceRef ${rw.evidence_ref?.present ? '已解析' : '无'}`)
    }
  }
  // 6) raw 副本
  {
    const ra = L.raw?.alt_backups || {}
    if (L.raw?.skipped_layer) add('raw_alt', 'raw 副本', 'unknown', L.raw.reason || '未扫描')
    else {
      const hit = (ra.hit_lines || 0) > 0
      const partial = (ra.skipped_total || 0) > 0 || ((ra.total_files || 0) > 0 && (ra.scanned_files || 0) === 0)
      if (hit) add('raw_alt', 'raw 副本', 'hit', `命中 ${ra.hit_lines || 0} 行 / ${ra.hit_files || 0} 文件（共 ${ra.total_files || 0} 份）`)
      else if ((ra.total_files || 0) === 0) add('raw_alt', 'raw 副本', 'clean', '没有 raw 副本')
      else if (partial) add('raw_alt', 'raw 副本', 'unknown', `未命中但扫描不完整（${ra.scanned_files || 0}/${ra.total_files || 0}；跳过 ${ra.skipped_total || 0}）`)
      else add('raw_alt', 'raw 副本', 'clean', `扫 ${ra.scanned_files || 0}/${ra.total_files || 0}，未命中`)
    }
  }
  // 7) SQLite
  {
    const sq = L.sqlite || {}
    if (sq.skipped || sq.mode === 'off') add('sqlite', 'SQLite 镜像', 'unknown', sq.error || '--sqlite-mode off')
    else if (!sq.exists) add('sqlite', 'SQLite 镜像', 'clean', 'memory.db 不存在')
    else {
      const byteAll = (sq.byte_scan?.total_hits || 0) + (sq.byte_scan?.id_pattern?.count || 0)
      const hit = sq.row_found || (sq.snippet_matches?.count || 0) > 0 || byteAll > 0
      if (hit) add('sqlite', 'SQLite 镜像', 'hit', `行命中 ${sq.row_found ? 1 : 0}；片段命中 ${sq.snippet_matches?.count || 0} 行；字节残留 ${byteAll} 次（片段 ${sq.byte_scan?.total_hits || 0} + id 字面 ${sq.byte_scan?.id_pattern?.count || 0}）；空闲页 ${sq.pragmas?.freelist_count ?? '?'}/${sq.pragmas?.page_count ?? '?'}`)
      else if (sq.ok && sq.byte_scan?.complete) add('sqlite', 'SQLite 镜像', 'clean', `只读查询与字节扫描完成，未命中；空闲页 ${sq.pragmas?.freelist_count ?? '?'}/${sq.pragmas?.page_count ?? '?'}`)
      else add('sqlite', 'SQLite 镜像', 'unknown', `存在但无法完整验证：${sq.error || '字节扫描不完整/查询降级'}`)
    }
  }
  // 8) 海内向量
  {
    const v = L.vectors || {}
    if (v.hit) add('vectors', '海内向量', 'hit', `命中：${(v.hits || []).join('、')}`)
    else if (v.complete) add('vectors', '海内向量', 'clean', 'vectors.json/idx/bin/queue/sent 未发现该 id')
    else add('vectors', '海内向量', 'unknown', `未发现该 id，但有未扫/跳过的向量文件：${(v.notes || []).join('；') || '见 layers.vectors'}`)
  }
  // 9) HTML/导出
  {
    const ex = L.exports || {}
    if (ex.hit) add('exports', 'HTML/导出镜像', 'hit', `命中 ${ex.files_hit} 个文件（正文 ${ex.text_hit_files}、标题 ${ex.title_hit_files}、id ${ex.id_hit_files}）`)
    else if (ex.complete) add('exports', 'HTML/导出镜像', 'clean', `扫 ${ex.files_scanned}/${ex.files_total}，未命中`)
    else add('exports', 'HTML/导出镜像', 'unknown', `未命中但扫描不完整（跳过 ${(ex.skipped || []).length} 个；或无可用片段）`)
  }
  // 10) 其它引用
  {
    const rf = L.references || {}
    if (!rf.graph_readable) add('references', '其它引用', 'unknown', rf.error || '主库不可读')
    else {
      const total = (rf.edges?.count || 0) + (rf.relations?.count || 0) + (rf.mergedFrom?.count || 0) + (rf.mergedInto?.count || 0) +
        (rf.conflictWith?.count || 0) + (rf.evidenceRef_to_id?.count || 0) + (rf.evidenceRef_same_anchor?.count || 0) + (rf.other_text_copies?.count || 0)
      if (total > 0) add('references', '其它引用', 'hit', `边 ${rf.edges?.count || 0}、关系 ${rf.relations?.count || 0}、mergedFrom ${rf.mergedFrom?.count || 0}、mergedInto ${rf.mergedInto?.count || 0}、evidenceRef 直指 ${rf.evidenceRef_to_id?.count || 0}、同锚点 ${rf.evidenceRef_same_anchor?.count || 0}、正文副本 ${rf.other_text_copies?.count || 0}`)
      else add('references', '其它引用', 'clean', '没有发现其它记忆引用该 id')
    }
  }

  const residue = items.filter((x) => x.status === 'hit').map((x) => x.key)
  const clean = items.filter((x) => x.status === 'clean').map((x) => x.key)
  const unknown = items.filter((x) => x.status === 'unknown').map((x) => x.key)
  const verdict = residue.length
    ? `发现 ${residue.length} 层仍有目标痕迹：当前最多只能算 D0/D1，不能称「已删除」。`
    : (unknown.length
      ? `已扫层未发现目标，但仍有 ${unknown.length} 层未验证/跳过；补齐前不能称「已删除」。`
      : '本次扫描的各层均未发现目标痕迹；仍不等于取证级销毁（D3）。')
  const nextStep = residue.length
    ? `下一步：停写并生成 manifest（只存 id/计数/哈希，不存正文），按 docs/真删除.md 的 D2 顺序清理这 ${residue.length} 层，最后跑 V1–V7 与残留复查。`
    : (unknown.length
      ? `下一步：先补扫未验证层（见 layers 与 warnings），确认无残留后再走 D2 收据。`
      : '下一步：若要做 D2，先完成 lock/manifest 与宿主层未覆盖声明；若只做 D0/D1，按现有入口并改文案。')

  return {
    target_found: !!(r.target && r.target.found),
    target_state: r.target?.state?.label || null,
    residue_layers: residue,
    residue_count: residue.length,
    clean_layers: clean,
    clean_count: clean.length,
    unverified_layers: unknown,
    unverified_count: unknown.length,
    layer_status: items,
    verdict,
    next_step: nextStep,
  }
}

function publicLimits(cfg) {
  const l = cfg.limits
  return {
    data_max_bytes: l.dataBytes,
    backup_data_max_files: l.backupFiles,
    backup_data_max_bytes: l.backupBytes,
    backup_data_max_file_bytes: l.backupFileBytes,
    sea_misc_max_files: l.seaMiscFiles,
    sea_misc_max_bytes: l.seaMiscBytes,
    sea_misc_max_file_bytes: l.seaMiscFileBytes,
    raw_max_bytes: l.rawBytes,
    raw_max_file_bytes: l.rawFileBytes,
    raw_alt_max_bytes: l.rawAltBytes,
    vector_backup_max_bytes: l.vectorBackupBytes,
    vector_backup_max_file_bytes: l.vectorBackupFileBytes,
    html_max_bytes: l.htmlBytes,
    mirror_max_bytes: l.mirrorBytes,
    mirror_max_files: l.mirrorFiles,
    sqlite_max_bytes: l.sqliteBytes,
    bin_coarse_max_bytes: l.binCoarseBytes,
    snapshot_max_files: l.snapshotFiles,
    samples: cfg.samples,
    snippets: cfg.snippets,
  }
}

function describeScope(r) {
  const L = r.layers || {}
  const l = r.limits || {}
  const out = []
  const bd = L.backups?.data
  if (bd && !bd.skipped_layer) out.push(`data 备份：预算 ${l.backup_data_max_files} 份 / ${fmtBytes(l.backup_data_max_bytes)} / 单份 ${fmtBytes(l.backup_data_max_file_bytes)}；实际扫 ${bd.scanned_files}/${bd.total_files} 份 ${fmtBytes(bd.scanned_bytes)}${bd.skipped_total ? '，跳过 ' + bd.skipped_total + ' 份' : ''}`)
  else out.push('data 备份：' + (bd?.reason || '未扫'))
  const sm = L.backups?.sea_misc
  if (sm && !sm.skipped_layer) out.push(`海内杂备：扫 ${sm.scanned_files}/${sm.total_files} 份 ${fmtBytes(sm.scanned_bytes)}${sm.skipped_total ? '，跳过 ' + sm.skipped_total + ' 份' : ''}`)
  if (L.backups?.vectors && !L.backups.vectors.skipped_layer) {
    const v = L.backups.vectors
    out.push(`向量备份：idx ${v.idx.scanned}/${v.idx.total}、json ${v.json.scanned}/${v.json.total}（预算 ${fmtBytes(l.vector_backup_max_bytes)}）；bin ${v.bin.total} 份（${fmtBytes(v.bin.bytes)}）按设计不逐份扫（二进制缓存）`)
  }
  const rw = L.raw
  if (rw && !rw.skipped_layer) {
    out.push(`raw：预算 ${fmtBytes(l.raw_max_bytes)} / 单文件 ${fmtBytes(l.raw_max_file_bytes)}；扫 ${rw.files_scanned}/${rw.files_total} 个 .jsonl ${fmtBytes(rw.bytes_scanned)}${rw.skipped_total ? '，跳过 ' + rw.skipped_total + ' 个' : ''}`)
    const ra = rw.alt_backups || {}
    if (ra.total_files) out.push(`raw 副本：扫 ${ra.scanned_files || 0}/${ra.total_files} 份 ${fmtBytes(ra.scanned_bytes || 0)}${ra.skipped_total ? '，跳过 ' + ra.skipped_total + ' 份' : ''}`)
  }
  const sq = L.sqlite
  if (sq) out.push(`SQLite：mode=${sq.mode}，上限 ${fmtBytes(l.sqlite_max_bytes)}；temp 模式复制到系统临时目录只读查询，识海目录零写入${sq.side_effects?.temp_copy ? '（临时副本已清理）' : ''}`)
  const v = L.vectors
  if (v) out.push(`海内向量：vectors.bin 粗查上限 ${fmtBytes(l.bin_coarse_max_bytes)}（二进制只做 id 字面粗查 + idx 偏移映射，不能按正文检索）`)
  const ex = L.exports
  if (ex) out.push(`HTML/导出：只扫固定候选（触屏版、桌面 意识海/识海*.html、consciousness-mirror/<sea>、桌面 识海-<sea>-*.json、consciousness-stray/*.html），单文件上限 ${fmtBytes(l.html_max_bytes)}，mirror 上限 ${l.mirror_max_files} 份 / ${fmtBytes(l.mirror_max_bytes)}`)
  out.push(`快照自检：跟踪 ${r.readonly_check?.tracked_files ?? '?'} 个文件（上限 ${l.snapshot_max_files}），只比 size+mtime，不哈希大文件`)
  return out
}

function formatHuman(r) {
  const L = []
  const line = (s = '') => L.push(s)
  const t = r.target || {}
  const layers = r.layers || {}
  line('== forget-audit · 真删除前只读盘点 ==')
  line(`识海：${r.sea} · 目标：#${r.id} · 时间：${localTime(Date.now())} · 版本 ${r.version}（只读：不删/不改/不建锁/不写审计/不建备份）`)
  if (t.found) {
    line(`目标：${clip(t.title, 60) || '（无标题）'}`)
    line(`  状态：${t.state.label}（dead=${t.state.dead}, archived=${t.state.archived}）· kind=${t.kind || '?'} · 正文 ${t.textLength} 字 · sha256=${String(t.textSha256 || '').slice(0, 16)}…`)
    const c = t.copies || {}
    line(`  正文副本：evidence=${c.evidence?.present ? (c.evidence.same_as_text ? '与正文同文' : c.evidence.length + ' 字') : '无'} · quote=${c.quote?.present ? c.quote.length + ' 字' : '无'}${(c.other_fields || []).length ? ' · 其它字段：' + c.other_fields.map((f) => f.field).join('/') : ''}`)
    line(`  evidenceRef：${t.evidenceRef && t.evidenceRef.file ? `${t.evidenceRef.file}:${t.evidenceRef.line}` : '无'}`)
    if (t.mergedFrom != null || t.mergedInto != null) line(`  合并字段：mergedFrom=${JSON.stringify(t.mergedFrom ?? null)} · mergedInto=${JSON.stringify(t.mergedInto ?? null)}`)
  } else {
    line(`目标：data.json 未找到 #${r.id}${layers.data?.error ? '（' + layers.data.error + '）' : ''}`)
  }
  if (r.patterns && r.patterns.length) {
    line('关键片段（正文 12–20 字 / 标题 / 原话）：')
    for (const p of r.patterns) line(`  · [${p.label}] ${p.text}${p.short ? '（短文本例外）' : ''}${p.verbatim === false ? '（非连续原文，可能漏）' : ''}`)
  } else line('关键片段：无（无法提取安全片段，文本层结论不完整）')
  line('')
  line('-- 逐层盘点 --')

  // [1] data
  {
    const d = layers.data || {}
    const st = d.ok ? (d.target_found ? '命中' : '未命中') : '不可读/缺文件（' + (d.error || '?') + '）'
    line(`[1] 主库 data.json：${st} · ${d.points ?? '?'} 点 / ${d.edges ?? '?'} 边 / ${d.relations ?? '?'} 关系 · 活 ${d.counts?.alive ?? '?'} / 沉底 ${d.counts?.dead ?? '?'} / 归档 ${d.counts?.archived ?? '?'}${d.structure ? ` · max_id=${d.structure.max_id} · nextId=${d.structure.next_id_present ? d.structure.next_id : '无'}` : ''}`)
    if (d.sha256) line(`    sha256=${d.sha256} · mtime=${d.mtime}`)
  }
  // [2] data 备份
  {
    const b = layers.backups?.data
    if (!b || b.skipped_layer) line(`[2] data 备份：${b?.reason || '未扫描'}`)
    else {
      line(`[2] data 备份：${b.total_files} 份（${fmtBytes(b.total_bytes)}）→ 扫 ${b.scanned_files} 份 ${fmtBytes(b.scanned_bytes)}，跳过 ${b.skipped_total} 份；命中 ${b.hits} 份（id ${b.id_hits} / 正文 ${b.text_hits}${b.unparsed ? ' / 粗查 ' + b.unparsed : ''}）`)
      for (const s of (b.samples || []).slice(0, 3)) {
        const ts = s.target_state ? `，${[s.target_state.dead ? '沉底' : '', s.target_state.archived ? '归档' : ''].filter(Boolean).join('+') || '活'}` : ''
        const rf = s.refs ? `，边${s.refs.edges}/关系${s.refs.relations}/mergedFrom${s.refs.mergedFrom}/同锚${s.refs.evidenceRefSameAnchor}` : ''
        line(`    例：${s.file}（${s.id_hit ? 'id' : '-'}${s.id_hit && s.text_hit ? '+' : ''}${s.text_hit ? '正文' : ''}${s.coarse ? '，粗查' : ''}${ts}${rf}）`)
      }
      if (b.skipped?.length) line(`    跳过例：${b.skipped.slice(0, 3).map((x) => `${x.file}(${x.reason})`).join('、')}`)
    }
  }
  // [3] 海内杂备 + 向量备份
  {
    const s = layers.backups?.sea_misc
    if (!s || s.skipped_layer) line(`[3] 海内杂备：${s?.reason || '未扫描'}`)
    else {
      line(`[3] 海内杂备：${s.total_files} 份（${fmtBytes(s.total_bytes)}）→ 扫 ${s.scanned_files} 份，跳过 ${s.skipped_total} 份；命中 ${s.hits} 份（id ${s.id_hits} / 正文 ${s.text_hits}${s.unparsed ? ' / 粗查 ' + s.unparsed : ''}）${s.locks?.count ? ` · 锁残留 ${s.locks.count}` : ''}`)
      if (s.samples?.length) line(`    例：${s.samples.slice(0, 3).map((x) => x.file + (x.coarse ? '(粗查)' : '')).join('、')}`)
      if (s.skipped?.length) line(`    跳过例：${s.skipped.slice(0, 3).map((x) => `${x.file}(${x.reason})`).join('、')}`)
    }
    const v = layers.backups?.vectors
    if (!v || v.skipped_layer) line(`    向量备份：${v?.reason || '未扫描'}`)
    else line(`    向量备份：idx ${v.idx.hits}/${v.idx.scanned} 命中（共 ${v.idx.total}，${fmtBytes(v.idx.bytes)}）· json ${v.json.hits}/${v.json.scanned} 命中（共 ${v.json.total}，${fmtBytes(v.json.bytes)}）· bin ${v.bin.total} 份（${fmtBytes(v.bin.bytes)}）按设计不扫`)
  }
  // [4] raw
  {
    const rw = layers.raw || {}
    if (rw.skipped_layer) line(`[4] raw：${rw.reason || '未扫描'}`)
    else {
      const ss = rw.snippet_search || {}
      line(`[4] raw：${rw.files_total} 个 .jsonl（${fmtBytes(rw.bytes_total)}）→ 扫 ${rw.files_scanned} 个（${fmtBytes(rw.bytes_scanned)}），跳过 ${rw.skipped_total}；片段命中 ${ss.hit_lines || 0} 行 / ${ss.hit_files || 0} 文件，去重 ${ss.unique_texts || 0} 条${ss.at_first ? ` · 时间 ${ss.at_first} ～ ${ss.at_last}` : ''}`)
      const er = rw.evidence_ref || {}
      if (er.present) line(`    evidenceRef ${er.file}:${er.line} → ${er.resolved ? `已解析（who=${er.who ?? '?'}, at=${er.at || '?'}, quote=${er.quote_match}）` : `未解析（${er.reason || '?'}）`}${er.line_matches_patterns?.length ? ' · 片段：' + er.line_matches_patterns.join(',') : ''}`)
      else line('    evidenceRef：无')
      if (ss.files_with_hits?.length) line(`    命中文件：${ss.files_with_hits.slice(0, 8).map((x) => `${x.file}×${x.hit_lines}`).join('、')}${ss.files_with_hits.length > 8 ? ' …' : ''}`)
      if (ss.samples?.length) {
        const x = ss.samples[0]
        line(`    样例行：${x.file}:${x.line}（${x.at || '?'} · ${x.who || '?'}）${clip(x.textPreview, 42)}`)
      }
      if (ss.note) line(`    备注：${ss.note}`)
      const ra = rw.alt_backups || {}
      if (ra.total_files) line(`    raw 副本：${ra.total_files} 份 → 扫 ${ra.scanned_files || 0}；命中 ${ra.hit_lines || 0} 行 / ${ra.hit_files || 0} 文件${ra.files?.length ? '（' + ra.files.slice(0, 3).map((f) => f.name).join('、') + (ra.files.length > 3 ? ' …' : '') + '）' : ''}`)
      else line(`    raw 副本：${ra.note || '无'}`)
    }
  }
  // [5] SQLite
  {
    const sq = layers.sqlite || {}
      if (sq.skipped || sq.mode === 'off') line(`[5] SQLite memory.db：${sq.error || '已跳过（--sqlite-mode off）'}`)
    else if (!sq.exists) line('[5] SQLite memory.db：不存在（跳过）')
    else {
      const pr = sq.pragmas
      const flags = pr ? `空闲页 ${pr.freelist_count}/${pr.page_count}（${Math.round((pr.freelist_ratio || 0) * 100)}%）` : 'PRAGMA 未取到'
      if (sq.ok) {
        line(`[5] SQLite memory.db：${fmtBytes(sq.db.bytes)} · 行命中 ${sq.row_found ? '1（dead=' + sq.row.dead + ', archived=' + sq.row.archived + '）' : '0'} · 片段命中 ${sq.snippet_matches?.count || 0} 行 · 字节残留 ${sq.byte_scan?.total_with_id ?? ((sq.byte_scan?.total_hits || 0) + (sq.byte_scan?.id_pattern?.count || 0))} 次（片段 ${sq.byte_scan?.total_hits || 0} / id 字面 ${sq.byte_scan?.id_pattern?.count || 0}）· ${flags}`)
      } else {
        line(`[5] SQLite memory.db：${fmtBytes(sq.db.bytes)} · 查询降级（${sq.error || '失败'}）· 字节残留 ${sq.byte_scan?.total_with_id ?? ((sq.byte_scan?.total_hits || 0) + (sq.byte_scan?.id_pattern?.count || 0))} 次（片段 ${sq.byte_scan?.total_hits || 0} / id 字面 ${sq.byte_scan?.id_pattern?.count || 0}）· ${flags}`)
      }
      if (sq.side_effects?.temp_copy) line(`    查询方式：临时副本只读（temp）；识海目录零写入；临时副本${sq.side_effects.temp_cleaned ? '已清理' : '未确认清理'}`)
    }
  }
  // [6] 海内向量
  {
    const v = layers.vectors || {}
    const f = v.files || {}
    line(`[6] 海内向量：${v.hit ? '有 id 痕迹（' + (v.hits || []).join('、') + '）' : '未发现 id'} · vectors.json ${f.vectors_json?.exists ? (f.vectors_json.has_id ? '命中' : '未命中') + `/${f.vectors_json.keys ?? '?'} keys` : '缺'} · idx ${f.vectors_idx?.exists ? (f.vectors_idx.mapped ? `映射 off=${f.vectors_idx.entry?.off} len=${f.vectors_idx.entry?.len}` : '未映射') + `/${f.vectors_idx.ids ?? '?'} ids` : '缺'} · bin ${f.vectors_bin?.exists ? fmtBytes(f.vectors_bin.bytes) + (f.vectors_bin.mapped ? '（有账本映射）' : '（无账本映射）') + `，id 字面粗查×${f.vectors_bin.coarse?.hits ?? 0}` : '缺'} · queue ${f.vectors_queue?.exists ? (f.vectors_queue.has_id ? '含 id' : '无') : '缺'}${f.sent_json?.exists ? ' · sent.json ' + (f.sent_json.total_snippet_hits ? '片段命中×' + f.sent_json.total_snippet_hits : '未命中') : ''}`)
    if (v.notes?.length) for (const n of v.notes) line(`    备注：${n}`)
  }
  // [7] HTML/导出
  {
    const ex = layers.exports || {}
    line(`[7] HTML/导出镜像：${ex.hit ? '有命中' : '未命中'} · 扫 ${ex.files_scanned ?? 0}/${ex.files_total ?? 0} 文件 · 正文 ${ex.text_hit_files ?? 0} / 标题 ${ex.title_hit_files ?? 0} / id ${ex.id_hit_files ?? 0}`)
    for (const e of (ex.html?.entries || [])) line(`    ${e.label}: ${e.skip || e.skipped ? '跳过(' + (e.skip || e.skipped) + ')' : e.hit ? `命中（正文=${e.matched_labels.length} 标题=${e.title_hit ? '✓' : '✗'} id=${e.id_hit ? '✓' : '✗'}）` : '未命中'} · ${relTo(r.home, e.path)}`)
    const m = ex.mirror || {}
    if (m.exists) line(`    mirror：md ${m.md_hit}/${m.md_scanned} 命中（共 ${m.md_total}）· _data.full.json ${m.data_full ? (m.data_full.hit ? '命中' : '未命中') : '无'} · _edges.json ${m.edges ? (m.edges.hit ? '含 id/片段' : '未命中') : '无'}`)
    else line('    mirror：目录不存在')
    const de = ex.desktop_export || {}
    if (de.files_total) line(`    桌面导出 JSON：${de.hit}/${de.scanned} 命中（模式 ${de.pattern}）`)
    else line(`    桌面导出 JSON：无（模式 ${de.pattern}）`)
    if (ex.skipped?.length) line(`    跳过：${ex.skipped.slice(0, 3).map((x) => x.path + '(' + x.reason + ')').join('、')}`)
  }
  // [8] 其它引用
  {
    const rf = layers.references || {}
    if (!rf.graph_readable) line(`[8] 其它引用：主库不可读，无法统计（${rf.error || '?'}）`)
    else {
      const ev = rf.evidenceRef_to_id || {}
      const sa = rf.evidenceRef_same_anchor || {}
      line(`[8] 其它引用：edges ${rf.edges.count}（入 ${rf.edges.inbound} / 出 ${rf.edges.outbound}）· relations ${rf.relations.count} · mergedFrom→${rf.mergedFrom.count} · mergedInto→${rf.mergedInto.count} · conflictWith ${rf.conflictWith.count} · evidenceRef 直指 id ${ev.count} · 同 raw 锚点 ${sa.count} · 正文副本 ${rf.other_text_copies.count}`)
      if (rf.unique_other_ids?.count) line(`    涉及其它记忆：${rf.unique_other_ids.ids.slice(0, 15).join(',')}${rf.unique_other_ids.count > 15 ? ' …' : ''}（共 ${rf.unique_other_ids.count} 条）`)
      if (rf.mergedFrom?.ids?.length) line(`    mergedFrom 指向它的记忆：${rf.mergedFrom.ids.slice(0, 15).join(',')}${rf.mergedFrom.count > 15 ? ' …' : ''}`)
      if (rf.evidenceRef_same_anchor?.ids?.length) line(`    同锚点记忆：${rf.evidenceRef_same_anchor.ids.slice(0, 15).join(',')}`)
      if (rf.other_text_copies?.ids?.length) line(`    带相同正文片段的记忆：${rf.other_text_copies.ids.slice(0, 15).join(',')}`)
    }
  }

  // 结论
  const s = r.summary || {}
  line('')
  line('-- 结论 --')
  const labelOf = (key) => (s.layer_status || []).find((x) => x.key === key)?.label || key
  line(`残留层（${s.residue_count}）：${s.residue_layers?.length ? s.residue_layers.map(labelOf).join(' / ') : '无'}`)
  line(`干净层（${s.clean_count}）：${s.clean_layers?.length ? s.clean_layers.map(labelOf).join(' / ') : '无'}`)
  line(`未验证/跳过层（${s.unverified_count}）：${s.unverified_layers?.length ? s.unverified_layers.map(labelOf).join(' / ') : '无'}`)
  line(s.verdict)
  line(s.next_step)

  // 只读自检
  const rc = r.readonly_check || {}
  line('')
  line('-- 只读自检 --')
  if (rc.unchanged) line(`通过：扫描前后 ${rc.tracked_files} 个文件 size/mtime 未变，无新增/删除${rc.truncated ? '（快照超上限，部分文件未纳入）' : ''}`)
  else line(`注意：扫描期间 ${(rc.changed?.length || 0) + (rc.created?.length || 0) + (rc.removed?.length || 0)} 个文件有变化（可能来自 live 写入；本工具不写任何文件）`)
  if (rc.changed?.length) line('  变化：' + rc.changed.slice(0, 6).map((x) => `${x.path}(${x.before.size}→${x.after.size}B)`).join('、'))
  if (rc.created?.length) line('  新增：' + rc.created.slice(0, 6).join('、'))
  if (rc.removed?.length) line('  删除：' + rc.removed.slice(0, 6).join('、'))
  if (rc.note) line('  ' + rc.note)

  // 范围与限制
  line('')
  line('-- 扫描范围与限制 --')
  for (const x of describeScope(r)) line('  · ' + x)
  line('  · 不扫：宿主层 ~/.dsh/sessions、~/.dsh/记忆、回收站/VSS/云同步；日志侧车（audit/search/inject/pick/replay 等）；桌面其它文件；旧 trash/stray 以外的目录。D2 收据里必须逐项列为「未覆盖」。')

  // 提示
  if (r.warnings?.length) {
    line('')
    line('-- 提示 --')
    for (const w of r.warnings.slice(0, 20)) line('  · ' + w)
    if (r.warnings.length > 20) line(`  · …另有 ${r.warnings.length - 20} 条，见 --json`)
  }
  return L.join('\n')
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

async function runAudit(cfg, discovery, snapshotBefore) {
  const warnings = []
  let dataLayer, points = [], edges = [], relations = [], target = null
  try {
    const d = auditData(cfg, warnings)
    dataLayer = d.layer
    points = d.points; edges = d.edges; relations = d.relations; target = d.target || null
  } catch (e) {
    dataLayer = { path: cfg.dataPath, exists: existsSync(cfg.dataPath), ok: false, error: '内部错误：' + errMsg(e), points: 0, edges: 0, relations: 0, counts: {}, structure: {}, target_found: false, target_state: null }
    warnings.push('主库层内部错误：' + errMsg(e))
  }
  let patterns = []
  {
    const bp = buildPatterns(target, cfg)
    patterns = bp.patterns
    for (const w of bp.warnings) warnings.push(w)
    if (target) {
    if (!target.state.dead && !target.state.archived) warnings.push('目标仍是活点（dead=false, archived=false）：真删除前先确认是否应走 D0/D1，或明确 D2 范围')
    if (dataLayer.structure && dataLayer.structure.target_is_max && !dataLayer.structure.next_id_present) warnings.push('目标 id 是当前最大 id，且 data.json 没有 nextId：D2 删除前必须先补单调 id，否则下一条新记忆会复用这个 id')
    if (target.evidenceRef && target.evidenceRef.file) warnings.push(`目标带 evidenceRef（${target.evidenceRef.file}:${target.evidenceRef.line}）：删点后该 raw 行会成为孤儿；D2 需同步重映射/脱敏 raw 与同锚点证据`)
    if (target.state.dead && target.state.archived) warnings.push('目标同时带 dead 与 archived 标记：口径见 docs/research/05-delete-forget.md')
    } else {
      warnings.push(`data.json 未找到 id=${cfg.id}${dataLayer.error ? '（' + dataLayer.error + '）' : ''}：` + ((cfg.extraPatterns || []).length
        ? `已用 --patterns-file 的 ${cfg.extraPatterns.length} 条一次性片段做文本复查（标题/quote 未知）`
        : '正文/标题片段未知，文本层只能按 id 粗查，结论不完整'))
    }
  }
  const mainAnchor = target && target.evidenceRef && target.evidenceRef.file
    ? { file: String(target.evidenceRef.file), line: Number(target.evidenceRef.line) || 0 } : null

  let backups, raw, sqlite, vectors, exports
  try {
    backups = auditBackups(cfg, patterns, mainAnchor, warnings)
  } catch (e) {
    warnings.push('备份层内部错误：' + errMsg(e))
    backups = { backupDir: cfg.backupDir, exists: false, skipped_layer: true, reason: '内部错误：' + errMsg(e), data: { skipped_layer: true, reason: '内部错误' }, sea_misc: { skipped_layer: true, reason: '内部错误' }, vectors: { skipped_layer: true, reason: '内部错误' } }
  }
  try {
    raw = auditRaw(cfg, patterns, target, warnings)
  } catch (e) {
    warnings.push('raw 层内部错误：' + errMsg(e))
    raw = { dir: cfg.rawDir, exists: false, skipped_layer: true, reason: '内部错误：' + errMsg(e), files_total: 0, bytes_total: 0, files_scanned: 0, bytes_scanned: 0, skipped_total: 0, evidence_ref: { present: !!(target && target.evidenceRef) }, snippet_search: { patterns: patterns.map((p) => p.label), scanned: false, hit_lines: 0, hit_files: 0, unique_texts: 0, files_with_hits: [], samples: [], note: '内部错误' }, alt_backups: { total_files: 0, files: [], hit_lines: 0, hit_files: 0, scanned_files: 0, skipped_total: 0, samples: [], note: '内部错误' } }
  }
  try {
    sqlite = await auditSqlite(cfg, patterns, target, warnings)
  } catch (e) {
    warnings.push('SQLite 层内部错误：' + errMsg(e))
    sqlite = { path: cfg.dbPath, exists: existsSync(cfg.dbPath), mode: cfg.sqliteMode, ok: false, error: '内部错误：' + errMsg(e), db: { bytes: 0 }, sidecars: {}, row: { found: false }, row_found: false, snippet_matches: { count: 0, ids: [], samples: [], by_pattern: [] }, pragmas: null, byte_scan: { scanned: false, complete: false, bytes: 0, files: [], counts: {}, total_hits: 0, id_pattern: { count: 0 }, skipped: [], note: '内部错误' }, side_effects: {} }
  }
  try {
    vectors = auditVectors(cfg, patterns, warnings)
  } catch (e) {
    warnings.push('向量层内部错误：' + errMsg(e))
    vectors = { dir: cfg.seaDir, hit: false, complete: false, hits: [], notes: ['内部错误：' + errMsg(e)], files: {} }
  }
  try {
    exports = auditExports(cfg, discovery, patterns, target, warnings)
  } catch (e) {
    warnings.push('HTML/导出层内部错误：' + errMsg(e))
    exports = { hit: false, complete: false, files_total: 0, files_scanned: 0, files_hit: 0, text_hit_files: 0, title_hit_files: 0, id_hit_files: 0, hit_files: [], skipped: [], html: { entries: [] }, mirror: { exists: false, md_total: 0, md_scanned: 0, md_hit: 0 }, desktop_export: { files_total: 0, scanned: 0, hit: 0 } }
  }
  let references
  try {
    references = buildReferencesLayer(cfg, dataLayer, points, edges, relations, target, patterns)
  } catch (e) {
    warnings.push('引用层内部错误：' + errMsg(e))
    references = { available: false, graph_readable: false, error: errMsg(e) }
  }

  const layers = { data: dataLayer, backups, raw, sqlite, vectors, exports, references }
  const result = {
    tool: 'forget-audit',
    version: VERSION,
    generatedAt: new Date().toISOString(),
    readonly: true,
    sea: cfg.sea,
    id: cfg.id,
    home: cfg.home,
    root_kind: cfg.rootKind || 'old',
    seas_root: cfg.seasRoot,
    other_root: { kind: cfg.rootKind === 'new' ? 'old' : 'new', seas_root: cfg.otherSeasRoot, sea_dir: cfg.otherSeaDir, scanned: false },
    patterns_file: cfg.patternsFile ? { used: true, count: (cfg.extraPatterns || []).length, redacted: true } : { used: false, count: 0 },
    target: target || { found: false, id: cfg.id, title: '', state: null, evidenceRef: null },
    patterns: cfg.patternsFile ? patterns.map((p) => ({ ...p, text: '<from patterns-file: redacted>' })) : patterns,
    layers,
    summary: null,
    limits: publicLimits(cfg),
    warnings: [],
    readonly_check: null,
  }
  result.summary = buildSummary(result)
  return { result, warnings }
}

function buildHelp() {
  return USAGE.trimEnd()
}

async function main() {
  const { out: args, errs } = parseArgs(process.argv.slice(2))
  if (args.help) { process.stdout.write(buildHelp() + '\n'); return 0 }
  if (args.version) { process.stdout.write(VERSION + '\n'); return 0 }
  if (errs.length) {
    process.stderr.write('forget-audit: ' + errs.join('；') + '\n\n' + USAGE + '\n')
    return 2
  }
  let cfg
  try { cfg = buildConfig(args) } catch (e) {
    process.stderr.write('forget-audit: ' + errMsg(e) + '\n\n' + USAGE + '\n')
    return 2
  }

  // 导出候选要先发现，才能纳入只读自检快照（桌面导出的文件名带日期）
  let discovery
  try { discovery = discoverExportCandidates(cfg) } catch (e) {
    discovery = { html: [], desktopExports: [], desktopHtmlCandidates: [], strayHtml: [], desktopExportPattern: '识海-' + cfg.sea + '-*.json' }
  }
  const snapTargets = {
    dirs: [cfg.seaDir, cfg.otherSeaDir, cfg.rawDir, cfg.backupDir, cfg.mirrorDir, cfg.strayDir, cfg.seasRoot],
    files: [cfg.touchHtml, cfg.touchHtmlSea, ...discovery.desktopHtmlCandidates, ...discovery.desktopExports],
  }
  const before = snapshotState(snapTargets, cfg.limits.snapshotFiles)

  let result = null
  let warnings = []
  let fatal = null
  try {
    const r = await runAudit(cfg, discovery, before)
    result = r.result
    warnings = r.warnings
  } catch (e) {
    fatal = e
  }
  const after = snapshotState(snapTargets, cfg.limits.snapshotFiles)
  const diff = diffState(before, after, cfg.home)

  if (!result) {
    const msg = 'forget-audit 内部错误：' + errMsg(fatal)
    process.stderr.write(msg + '\n')
    if (cfg.json) process.stdout.write(JSON.stringify({ tool: 'forget-audit', version: VERSION, readonly: true, error: msg, readonly_check: { ...diff, note: '内部错误；只读自检仍已记录' }, warnings: [msg] }, null, 2) + '\n')
    return 3
  }

  result.warnings = [...new Set(warnings)]
  result.readonly_check = {
    ...diff,
    note: '只对比 size+mtime（不哈希大文件）；覆盖识海目录、raw、备份目录、mirror、stray、触屏 HTML 与桌面候选；不覆盖桌面其它文件、宿主会话与日志侧车',
  }
  if (!diff.unchanged) {
    result.warnings.push(`只读自检发现 ${diff.changed.length + diff.created.length + diff.removed.length} 个文件在扫描期间变化（changed=${diff.changed.length}, created=${diff.created.length}, removed=${diff.removed.length}）：可能来自 live 写入；本工具不写任何文件`)
    result.readonly_check.note += '；扫描期间检测到外部变化，详见 changed/created/removed'
  }
  if (diff.created.length) result.warnings.push('扫描期间出现新文件（不是本工具创建）：' + diff.created.slice(0, 5).join('、'))
  if (cfg.rootKind === 'new' && existsSync(cfg.otherSeaDir)) result.warnings.push('旧根也存在（' + relTo(cfg.home, cfg.otherSeaDir) + '）：本次只扫新根；要查旧根残留请再跑 --root old（不清旧根不能称全清）')
  if (cfg.rootKind === 'old' && existsSync(cfg.otherSeaDir)) result.warnings.push('新根也存在（' + relTo(cfg.home, cfg.otherSeaDir) + '）：本次只扫旧根；--root auto/new 会扫新根')
  result.warnings = [...new Set(result.warnings)]
  // summary 里 next_step/verdict 不受 readonly 影响；保持原样

  // 2026-12-28：--verify（V1–V7 映射；未覆盖清单如实）；--emit-manifest（不落正文；HMAC；基线）。
  if (cfg.verify) result.verify = buildVerify(result, { allowMissing: cfg.allowMissing })
  let manifestInfo = null
  if (cfg.emitManifest) {
    const now = new Date()
    const mid = cfg.manifestId || manifestIdFor({ sea: cfg.sea, id: cfg.id, now })
    const keyInfo = resolveHmacKey({ env: process.env, forgetDir: cfg.forgetDir, write: true })
    let m = buildManifest({ result, cfg, manifestId: mid, rootInfo: { rootKind: cfg.rootKind }, now })
    if (result.verify) {
      m.verify = {
        allClear: result.verify.allClear, blocking: result.verify.blocking,
        rows: result.verify.rows.map((x) => ({ id: x.id, status: x.status, blocking: x.blocking })),
        uncovered: result.verify.uncovered,
      }
    }
    if (keyInfo && keyInfo.key) m = signManifest(m, { key: keyInfo.key, keyId: keyInfo.keyId, source: keyInfo.source })
    else result.warnings.push('manifest 未签名：拿不到 HMAC 密钥（C2_FORGET_HMAC_KEY / .hmac-key）')
    const outPath = cfg.manifestOut || join(cfg.forgetDir, mid, 'manifest.json')
    mkdirSync(dirname(outPath), { recursive: true })
    writeFileSync(outPath, JSON.stringify(m, null, 2) + '\n', 'utf8')
    let fileSha = null
    try { fileSha = sha256(readFileSync(outPath)) } catch {}
    for (const d of [cfg.seaDir, cfg.otherSeaDir, cfg.rawDir, cfg.backupDir, cfg.mirrorDir, cfg.strayDir, cfg.seasRoot]) {
      try { if (resolve(outPath).startsWith(resolve(d) + sep)) { result.warnings.push('manifest 写在被扫描目录内（' + relTo(cfg.home, outPath) + '）：只读自检可能把它当外部新文件；建议写到 --forget-dir 或 --manifest-out 指到扫描范围外'); break } } catch {}
    }
    manifestInfo = {
      manifestId: mid, path: outPath, sha256: fileSha,
      hmac: m.hmac ? { alg: m.hmac.alg, key_id: m.hmac.key_id, value: m.hmac.value } : null,
      hmac_key_source: keyInfo ? keyInfo.source : null, hmac_key_file: keyInfo && keyInfo.keyFile ? relTo(cfg.home, keyInfo.keyFile) : null,
      files: m.files.length, no_plaintext: m.no_plaintext,
    }
    result.manifest = manifestInfo
    result.warnings = [...new Set(result.warnings)]
  }

  if (cfg.json) process.stdout.write(JSON.stringify(result, null, 2) + '\n')
  else {
    process.stdout.write(formatHuman(result) + '\n')
    if (result.verify) process.stdout.write(formatVerify(result.verify) + '\n')
    if (manifestInfo) process.stdout.write('\nmanifest: ' + manifestInfo.path + '（id=' + manifestInfo.manifestId + '，files=' + manifestInfo.files + '，hmac=' + (manifestInfo.hmac ? manifestInfo.hmac.key_id + '…' : 'none') + '）\n')
  }
  if (cfg.verify) return result.verify.exitCode
  return result.target && result.target.found ? 0 : 1
}

main().then((code) => { process.exitCode = code }).catch((e) => {
  process.stderr.write('forget-audit 致命错误：' + errMsg(e) + '\n')
  process.exitCode = 3
})
