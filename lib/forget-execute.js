/**
 * 真删除 D2 执行器核心（v1）——离线、原子替换、只删指定 id 的痕迹
 * ============================================================
 * 设计底线：
 *   - 不新建任何含被删正文的备份；安全快照只记 sha256 到 journal/receipt（不落正文）。
 *   - 所有写文件走同目录 tmp + rename（原子替换）；删除前先拿 forget.lock。
 *   - 收据/journal 只含 id/计数/哈希/文件/未覆盖；绝不落 title/text/quote。
 *   - 做不干净的层（如 vectors.bin 备份）如实进 uncovered，不冒充全清。
 * 由 scripts/forget-execute.mjs 编排（pre-audit → clean → post-audit → receipt）。
 */
import {
  existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync, unlinkSync, openSync, closeSync, copyFileSync,
} from 'node:fs'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { edgeEnds } from './edges.js'

export const D2_VERSION = '1.1.0'
export const ERASED = '[已删除]'

/** 宿主层/日志侧车未覆盖声明（收据/输出必须原样带出；D2≠D3）。 */
export const HOST_UNCOVERED = Object.freeze([
  { layer: 'host', path: '~/.dsh/sessions', reason: 'DSH 会话日志/上下文，不删' },
  { layer: 'host', path: '~/.dsh/记忆', reason: '档案库/记忆文档，不删' },
  { layer: 'host', path: '~/Desktop（其它文件）', reason: '桌面其它 HTML/文档/截图，不删' },
  { layer: 'host', path: '回收站 / VSS 卷影 / 云同步', reason: '系统级副本不在本工具范围，不可作取证级承诺' },
  { layer: 'sidecar', path: 'consciousness-audit.log / search-log / inject.log / pick-log / refusal-log 等', reason: '日志侧车不删（可能含查询词/标题/id）' },
  { layer: 'host', path: 'trash / stray 非 HTML 文件', reason: '未纳入 D4 审计白名单，不删' },
])

/** 子进程 V2 语义探针（stdin: {queries, id, sea}；stdout: __PROBE__<json>）。只读；env 已由父进程设临时根。 */
export async function probeCli() {
  let input = ''
  try { for await (const chunk of process.stdin) input += chunk } catch {}
  let req = {}
  try { req = JSON.parse(input || '{}') } catch {}
  const queries = (Array.isArray(req.queries) ? req.queries : []).map((x) => String(x || '')).filter((x) => x.length >= 2)
  const sea = String(req.sea || 'main')
  const id = Number(req.id)
  const containsAny = (s, list) => { const t = String(s || ''); return list.some((q) => q && t.includes(q)) }
  const idShown = (s) => new RegExp('#' + Number(id) + '\\b').test(String(s || ''))
  // 只认「卡片行」（含 #id 的行）：工具在没命中时可能回显查询词，不能把查询回显当命中。
  const cardLines = (s) => String(s || '').split(/\r?\n/).filter((l) => /#\d+\b/.test(l))
  const hitCards = (s) => { const cl = cardLines(s); return cl.some((l) => containsAny(l, queries) || idShown(l)) }
  const out = { ok: true, probes: [], checks: [], note: 'V2 语义探针：memory_list / memory_search / story / archive list / trace / composeInject（只读）' }
  const add = (name, p) => { out.probes.push({ name, ...p }) }
  try {
    const T = await import('./tools.js')
    const { composeInject } = await import('./fusion-inject.js')
    // 1) memory_list
    try {
      const r = await T.listTool.execute({ sea, limit: 50 }, {})
      const log = String((r && r.log) || '')
      add('memory_list', { hit: hitCards(log), chars: log.length, cards: cardLines(log).length })
    } catch (e) { add('memory_list', { hit: false, error: String((e && e.message) || e).slice(0, 80) }) }
    // 2) memory_search（每条查询一次；review:false 不改库）
    let memText = ''
    for (let i = 0; i < queries.length; i++) {
      try {
        const r = await T.searchTool.execute({ query: queries[i], sea, review: false, limit: 10 }, {})
        const log = String((r && r.log) || '')
        const cl = cardLines(log)
        memText += '\n' + cl.join('\n')
        add('memory_search#' + (i + 1), { hit: hitCards(log), chars: log.length, cards: cl.length, query_len: queries[i].length })
      } catch (e) { add('memory_search#' + (i + 1), { hit: false, error: String((e && e.message) || e).slice(0, 80) }) }
    }
    // 3) 故事线
    try {
      const r = await T.storyTool.execute({ sea }, {})
      const log = String((r && r.log) || '')
      add('story', { hit: containsAny(log, queries) || idShown(log), chars: log.length })
    } catch (e) { add('story', { hit: false, error: String((e && e.message) || e).slice(0, 80) }) }
    // 4) 归档证据
    try {
      const r = await T.archiveTool.execute({ action: 'list', sea }, {})
      const log = String((r && r.log) || '')
      add('archive_list', { hit: containsAny(log, queries) || idShown(log), chars: log.length })
    } catch (e) { add('archive_list', { hit: false, error: String((e && e.message) || e).slice(0, 80) }) }
    // 5) trace 目标 id（应“没有编号/不存在”）
    try {
      const r = await T.traceTool.execute({ id, sea }, {})
      const log = String((r && r.log) || '')
      const found = idShown(log) && !/(没有|不存在|找不到|已删|沉底)/.test(log)
      add('trace_id', { hit: containsAny(log, queries) || found, chars: log.length })
    } catch (e) { add('trace_id', { hit: false, error: String((e && e.message) || e).slice(0, 80) }) }
    // 6) 注入组装（用检索到的片段拼内存块，再 composeInject；不启 DSH/不调模型）
    try {
      const inj = composeInject({ identity: null, norms: '', memory: memText.slice(0, 6000), conservation: { refs: [], verdicts: [] }, legacy: false })
      const txt = String((inj && inj.text) || '')
      add('compose_inject', { hit: containsAny(txt, queries) || idShown(txt), chars: txt.length, mem_cards: memText.trim() ? memText.trim().split('\n').length : 0 })
    } catch (e) { add('compose_inject', { hit: false, error: String((e && e.message) || e).slice(0, 80) }) }
    out.ok = out.probes.every((p) => !p.hit && !p.error)
    out.hit = out.probes.some((p) => p.hit)
    out.errors = out.probes.filter((p) => p.error).length
  } catch (e) {
    out.ok = false; out.hit = false; out.error = String((e && e.message) || e).slice(0, 160)
  }
  process.stdout.write('__PROBE__' + JSON.stringify(out) + '\n')
  return out
}

export function sha256(buf) { return createHash('sha256').update(buf).digest('hex') }
export function sha256File(p) { try { return sha256(readFileSync(p)) } catch { return null } }
const toPosix = (p) => String(p || '').replace(/\\/g, '/')
export function relHome(home, p) {
  try { const r = relative(resolve(home), resolve(p)); return r && !r.startsWith('..') && !isAbsolute(r) ? toPosix(r) : toPosix(resolve(p)) } catch { return toPosix(String(p || '')) }
}
export function isPidAlive(pid) {
  const n = Number(pid)
  if (!Number.isInteger(n) || n <= 0) return false
  try { process.kill(n, 0); return true } catch (e) { return e && e.code === 'EPERM' }
}

/** 同目录 tmp + rename 原子替换（失败清理 tmp；不碰原文件）。 */
export function atomicWrite(p, data, { mode } = {}) {
  mkdirSync(dirname(p), { recursive: true })
  const tmp = p + '.forget-tmp-' + process.pid + '-' + Math.random().toString(36).slice(2, 8)
  try {
    writeFileSync(tmp, data, mode != null ? { mode } : undefined)
    renameSync(tmp, p)
    return true
  } catch (e) { try { rmSync(tmp, { force: true }) } catch {}; throw e }
}
export function atomicWriteJson(p, obj) { return atomicWrite(p, JSON.stringify(obj, null, 1) + '\n') }
export function atomicWriteText(p, s) { return atomicWrite(p, String(s), { encoding: 'utf8' }) }

/** 与 forget-audit 同口径的路径解析（新根 / 旧根）。 */
export function resolveExecPaths({ home = homedir(), sea = 'main', rootKind = 'new' } = {}) {
  const h = resolve(String(home))
  const dshDir = join(h, '.dsh')
  const newSeasRoot = join(dshDir, 'consciousness', 'seas')
  const oldSeasRoot = join(dshDir, 'consciousness-seas')
  const seasRoot = rootKind === 'new' ? newSeasRoot : oldSeasRoot
  const seaDir = join(seasRoot, sea)
  const newBackupRoot = join(dshDir, 'consciousness', 'backups')
  const legacyBackupRoot = join(dshDir, 'consciousness-backups')
  const backupRoot = rootKind === 'new' && existsSync(newBackupRoot) ? newBackupRoot : legacyBackupRoot
  const mirrorRoot = join(dshDir, 'consciousness-mirror')
  const desktopDir = join(h, 'Desktop')
  const strayDir = join(dshDir, 'consciousness-stray')
  return {
    home: h, dshDir, sea, rootKind, newSeasRoot, oldSeasRoot, seasRoot, seaDir,
    backupRoot, backupDir: join(backupRoot, sea),
    mirrorRoot, mirrorDir: join(mirrorRoot, sea), desktopDir, strayDir,
    dataPath: join(seaDir, 'data.json'), rawDir: join(seaDir, 'raw'), dbPath: join(seaDir, 'memory.db'),
    vectorsJson: join(seaDir, 'vectors.json'), vectorsIdx: join(seaDir, 'vectors.idx.json'), vectorsBin: join(seaDir, 'vectors.bin'),
    touchHtml: rootKind === 'new' ? join(dshDir, 'consciousness', '意识海_触屏版.html') : join(oldSeasRoot, '意识海_触屏版.html'),
    legacyTouchHtml: join(oldSeasRoot, '意识海_触屏版.html'),
    touchHtmlSea: join(seaDir, '意识海_触屏版.html'),
    writeLock: join(dshDir, 'consciousness', 'ops', 'write-lock.json'),
    lockGlobs: [join(seaDir, '.lock-'), join(dshDir, 'consciousness', 'seas', sea, '.lock-'), join(dshDir, 'consciousness-seas', sea, '.lock-')],
  }
}

/** 活动写锁 / 残留锁检查（只读）。返回 blockers。 */
export function detectLocks({ paths, now = Date.now() } = {}) {
  const blockers = []
  try {
    if (existsSync(paths.writeLock)) {
      let j = null
      try { j = JSON.parse(readFileSync(paths.writeLock, 'utf8')) } catch {}
      if (j && Number.isFinite(Number(j.expiresAt)) && Number(j.expiresAt) > now && isPidAlive(j.pid)) {
        blockers.push({ code: 'live-write-lock', detail: `ops/write-lock.json 被 pid=${j.pid} 持有（${j.clientId || '?'}，expires ${new Date(Number(j.expiresAt)).toISOString()}）` })
      } else blockers.push({ code: 'write-lock-file', detail: 'ops/write-lock.json 存在（可能陈旧/不可解析）；停写确认后再 apply' })
    }
  } catch {}
  for (const base of paths.lockGlobs || []) {
    try {
      const dir = dirname(base); const pre = basename(base)
      if (!existsSync(dir)) continue
      for (const n of readdirSync(dir)) {
        if (n === 'data.json.lock' || (pre === '.lock-' && n.startsWith('.lock-'))) blockers.push({ code: 'data-lock', detail: '发现写锁残留：' + relHome(paths.home, join(dir, n)) })
      }
    } catch {}
  }
  return blockers
}

/** 真删除锁：wx 创建；已有则拒绝（陈旧锁需人工清）。 */
export function acquireForgetLock(lockPath, { manifestId = '', now = Date.now(), ttlMs = 2 * 3600 * 1000 } = {}) {
  mkdirSync(dirname(lockPath), { recursive: true })
  const body = JSON.stringify({ pid: process.pid, manifestId, at: new Date(now).toISOString(), expiresAt: now + ttlMs })
  try {
    const fd = openSync(lockPath, 'wx')
    try { writeFileSync(fd, body + '\n') } finally { closeSync(fd) }
    return { ok: true, path: lockPath }
  } catch (e) {
    if (e && e.code === 'EEXIST') {
      let j = null; try { j = JSON.parse(readFileSync(lockPath, 'utf8')) } catch {}
      return { ok: false, code: 'forget-lock-held', detail: '已有 forget.lock：' + JSON.stringify(j || {}) }
    }
    return { ok: false, code: 'forget-lock-error', detail: String((e && e.message) || e) }
  }
}
export function releaseForgetLock(lockPath) { try { unlinkSync(lockPath) } catch {} }

/* ---------------- 清理：通用字符串 / JSON ---------------- */

export function patternsOf(result) {
  const out = []
  const seen = new Set()
  const add = (s) => { const t = String(s || ''); if (t.length >= 4 && !seen.has(t)) { seen.add(t); out.push(t) } }
  for (const p of (result && Array.isArray(result.patterns) ? result.patterns : [])) add(p && p.text)
  const tg = result && result.target
  if (tg) { add(tg.title); add(tg.titleFull); if (tg.evidenceRef) add(tg.evidenceRef.quote) }
  return out
}
export function hitsPatterns(s, patterns = []) {
  const t = String(s || '')
  if (!t) return false
  for (const p of patterns) if (p && t.includes(p)) return true
  return false
}
export function sanitizeTextValue(s, patterns = []) {
  let t = String(s ?? '')
  let changed = false
  for (const p of patterns) {
    if (!p || !t.includes(p)) continue
    t = t.split(p).join(ERASED)
    changed = true
  }
  return { value: t, changed }
}

const REF_ARRAY_KEYS = new Set(['mergedFrom', 'supersedes', 'conflictWith', 'supersededBy', 'dupOf', 'mergedInto', 'conflicts', 'oldValues', 'aliases'])
const REF_SCALAR_KEYS = new Set(['mergedInto', 'supersededBy', 'dupOf', 'conflictWith', 'conflictsWith', 'corrects', 'replaces'])
function isRefObj(o) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return false
  return ('a' in o && 'b' in o) || ('from' in o && 'to' in o) || ('src' in o && 'dst' in o)
}
function endpoints(o) {
  const a = o.a !== undefined ? Number(o.a) : (o.from !== undefined ? Number(o.from) : Number(o.src))
  const b = o.b !== undefined ? Number(o.b) : (o.to !== undefined ? Number(o.to) : Number(o.dst))
  return [a, b]
}

/**
 * 递归清洗任意 JSON：删掉 id 记录/端点含 id 的边关系/指向 id 的引用；字符串命中片段 → [已删除]。
 * 用于 data 备份 / 海内杂备 / mirror JSON / 桌面导出 / 其他侧车。
 */
export function scrubJson(input, { id, patterns = [] } = {}) {
  const stats = { removedRecords: 0, removedEdges: 0, removedRefs: 0, sanitizedStrings: 0 }
  const isTargetRecord = (o) => o && typeof o === 'object' && !Array.isArray(o) && (
    Number(o.id) === Number(id) || Number(o.pointId) === Number(id) || Number(o.memoryId) === Number(id)
  )
  const walk = (v) => {
    if (Array.isArray(v)) {
      const out = []
      for (const it of v) {
        if (it && typeof it === 'object' && !Array.isArray(it)) {
          if (isTargetRecord(it)) { stats.removedRecords++; continue }
          if (isRefObj(it) && endpoints(it).includes(Number(id))) { stats.removedEdges++; continue }
        }
        if (typeof it === 'number' && Number(it) === Number(id)) { stats.removedRefs++; continue }
        if (typeof it === 'string') {
          const r = sanitizeTextValue(it, patterns)
          if (r.changed) stats.sanitizedStrings++
          out.push(r.value); continue
        }
        out.push(walk(it))
      }
      return out
    }
    if (v && typeof v === 'object') {
      const out = {}
      for (const [k, val] of Object.entries(v)) {
        if (REF_ARRAY_KEYS.has(k) && Array.isArray(val)) {
          const before = val.length
          const kept = val.filter((x) => Number(x) !== Number(id) && String(x) !== String(id))
          if (kept.length !== before) stats.removedRefs += before - kept.length
          out[k] = kept.map((x) => (typeof x === 'string' ? sanitizeTextValue(x, patterns) : x))
          continue
        }
        if (REF_SCALAR_KEYS.has(k) && (Number(val) === Number(id) || String(val) === String(id))) { stats.removedRefs++; continue }
        if (typeof val === 'number' && Number(val) === Number(id) && /(id|point|memory|target|ref)$/i.test(k) && !/^(a|b|from|to|src|dst)$/i.test(k)) { stats.removedRefs++; continue }
        if (typeof val === 'string') {
          const r = sanitizeTextValue(val, patterns)
          if (r.changed) stats.sanitizedStrings++
          out[k] = r.value; continue
        }
        out[k] = walk(val)
      }
      return out
    }
    if (typeof v === 'string') {
      const r = sanitizeTextValue(v, patterns)
      if (r.changed) { stats.sanitizedStrings++; return r.value }
    }
    return v
  }
  const value = walk(input)
  return { value, stats }
}

/* ---------------- 清理：data.json / raw / vectors / backups / exports / sqlite ---------------- */

/** data.json：删点/边/relations/引用；写 nextId + 墓碑（防 id 复用）；原子替换。 */
export function cleanDataJson({ dataPath, id, manifestId = '', now = Date.now(), patterns = [] } = {}) {
  const before = readFileSync(dataPath)
  const beforeSha = sha256(before)
  const j = JSON.parse(before.toString('utf8').replace(/^\uFEFF/, ''))
  const stats = { removedPoints: 0, removedEdges: 0, removedRelations: 0, fixedRefs: 0, sanitizedStrings: 0 }
  if (Array.isArray(j.points)) {
    const kept = []
    for (const p of j.points) { if (Number(p && p.id) === Number(id)) stats.removedPoints++; else kept.push(p) }
    j.points = kept
  }
  if (Array.isArray(j.edges)) {
    const kept = []
    for (const e of j.edges) {
      const en = edgeEnds(e)
      if ((en && (en.a === Number(id) || en.b === Number(id))) || (isRefObj(e) && endpoints(e).includes(Number(id)))) { stats.removedEdges++; continue }
      kept.push(e)
    }
    j.edges = kept
  }
  if (Array.isArray(j.relations)) {
    const kept = []
    for (const r of j.relations) {
      if ((isRefObj(r) && endpoints(r).includes(Number(id))) || Number(r && (r.id ?? r.a)) === Number(id)) { stats.removedRelations++; continue }
      kept.push(r)
    }
    j.relations = kept
  }
  // 其余点里指向 id 的引用
  for (const p of (j.points || [])) {
    if (!p || typeof p !== 'object') continue
    for (const k of REF_ARRAY_KEYS) if (Array.isArray(p[k])) { const b = p[k].length; p[k] = p[k].filter((x) => Number(x) !== Number(id) && String(x) !== String(id)); if (p[k].length !== b) stats.fixedRefs += b - p[k].length }
    for (const k of REF_SCALAR_KEYS) if (p[k] !== undefined && (Number(p[k]) === Number(id) || String(p[k]) === String(id))) { delete p[k]; stats.fixedRefs++ }
  }
  // nextId / 墓碑：防 id 复用
  const maxPoint = (j.points || []).reduce((m, p) => Math.max(m, Number(p && p.id) || 0), 0)
  const maxTomb = (Array.isArray(j.tombstones) ? j.tombstones : []).reduce((m, t) => Math.max(m, Number(t && t.id) || 0), 0)
  const prevNext = Number(j.nextId) || 0
  const nextId = Math.max(prevNext, maxPoint, maxTomb, Number(id)) + 1
  j.nextId = nextId
  if (!Array.isArray(j.tombstones)) j.tombstones = []
  if (!j.tombstones.some((t) => Number(t && t.id) === Number(id))) j.tombstones.push({ id: Number(id), at: new Date(now).toISOString(), by: 'forget-d2', manifestId: manifestId || null })
  if (j.tombstones.length > 500) j.tombstones = j.tombstones.slice(-500)
  if (j.stats && typeof j.stats === 'object') { j.stats.points = (j.points || []).length; j.stats.edges = (j.edges || []).length }
  const after = JSON.stringify(j, null, 1) + '\n'
  atomicWrite(dataPath, after)
  return { stats, beforeSha, afterSha: sha256(Buffer.from(after)), nextId, tombstone: Number(id), points: (j.points || []).length }
}

/** raw / raw 副本：**保行数**；命中行把正文置空为 [已删除]；JSON 结构尽量保留（at/who/prev/hash）。 */
export function cleanRawFile({ path, patterns = [], id = 0 } = {}) {
  const raw = readFileSync(path)
  const text = raw.toString('utf8')
  const beforeSha = sha256(raw)
  const lines = text.split('\n')
  let changed = 0
  const out = lines.map((line) => {
    if (!line.trim()) return line
    if (!hitsPatterns(line, patterns)) return line
    changed++
    try {
      const j = JSON.parse(line)
      if (j && typeof j === 'object' && !Array.isArray(j)) {
        for (const k of ['text', 'title', 'titleFull', 'quote', 'content', 'answer', 'reply']) if (typeof j[k] === 'string' && hitsPatterns(j[k], patterns)) j[k] = ERASED
        if (typeof j.text !== 'string' || !hitsPatterns(JSON.stringify(j), patterns)) {
          // 整行还有残余（例如 quote 在其他字段）→ 整行文本置空
          j.text = ERASED
        }
        j.erased = 'forget-d2'
        j.erasedAt = new Date().toISOString()
        // 再兜底：递归把任何命中字符串替换掉（不删 at/who/prev/hash）
        const sc = scrubJson(j, { id, patterns })
        return JSON.stringify(sc.value)
      }
    } catch {}
    return JSON.stringify({ at: null, who: 'erased', text: ERASED, erased: 'forget-d2', erasedAt: new Date().toISOString() })
  })
  const after = out.join('\n')
  if (changed) atomicWrite(path, after)
  return { changed, lines: out.length, beforeSha, afterSha: changed ? sha256(Buffer.from(after)) : beforeSha }
}

/** vectors.json/idx/bin/queue/sent + 向量备份：json/idx 删 key；bin 能安全重建就重建，否则列 uncovered。 */
export function cleanVectors({ paths, id, patterns = [], files = null } = {}) {
  const out = { actions: [], uncovered: [], rebuiltBin: false, files: [] }
  const doJson = (p, label, { rebuild = false } = {}) => {
    if (!existsSync(p)) return
    const before = readFileSync(p); const beforeSha = sha256(before)
    let j; try { j = JSON.parse(before.toString('utf8').replace(/^\uFEFF/, '')) } catch { out.uncovered.push({ layer: 'vectors', file: relHome(paths.home, p), reason: 'unparseable' }); return }
    let changed = false, removed = 0
    if (j && typeof j === 'object' && !Array.isArray(j) && j.ids && typeof j.ids === 'object' && /idx/.test(label)) {
      if (Object.prototype.hasOwnProperty.call(j.ids, String(id))) { delete j.ids[String(id)]; removed = 1; changed = true }
    } else if (j && typeof j === 'object' && !Array.isArray(j)) {
      if (Object.prototype.hasOwnProperty.call(j, String(id))) { delete j[String(id)]; removed = 1; changed = true }
    }
    const sc = scrubJson(j, { id, patterns })
    if (sc.stats.removedRecords || sc.stats.removedEdges || sc.stats.removedRefs || sc.stats.sanitizedStrings) changed = true
    let rebuilt = null
    if (changed) {
      // 重建 bin：仅对当前海 vectors.idx.json + vectors.bin
      if (rebuild && j && j.ids && typeof j.ids === 'object' && existsSync(paths.vectorsBin)) {
        try {
          const oldBin = readFileSync(paths.vectorsBin)
          const entries = Object.entries(j.ids).map(([k, v]) => ({ k, off: Number(v && v.off), len: Number(v && v.len), v }))
            .sort((x, y) => x.off - y.off)
          let ok = true
          for (const e of entries) if (!Number.isFinite(e.off) || !Number.isFinite(e.len) || e.off < 0 || e.len <= 0 || e.off + e.len > oldBin.length) { ok = false; break }
          if (ok) {
            const parts = []
            let cursor = 0
            for (const e of entries) {
              const slice = oldBin.subarray(e.off, e.off + e.len)
              e.off = cursor; cursor += e.len
              parts.push(slice)
            }
            const newBin = Buffer.concat(parts)
            const newIds = {}
            for (const e of entries) newIds[e.k] = { ...e.v, off: e.off, len: e.len }
            j.ids = newIds
            const newIdx = JSON.stringify(j, null, 1) + '\n'
            atomicWrite(paths.vectorsBin, newBin)
            atomicWrite(p, newIdx)
            out.rebuiltBin = true; rebuilt = { binBytes: newBin.length, entries: entries.length }
            out.files.push({ path: relHome(paths.home, paths.vectorsBin), op: 'rebuild', beforeSha256: sha256(oldBin), afterSha256: sha256(newBin) })
            changed = false // 已写
          }
        } catch (e) { out.uncovered.push({ layer: 'vectors', file: 'vectors.bin', reason: 'rebuild-failed: ' + String((e && e.message) || e).slice(0, 80) }) }
      }
      if (changed || !rebuilt) { atomicWriteJson(p, sc.value); changed = true }
      out.files.push({ path: relHome(paths.home, p), op: 'rewrite', beforeSha256: beforeSha, afterSha256: sha256File(p) })
    }
    out.actions.push({ label, changed, removed, rebuilt })
  }
  doJson(paths.vectorsJson, 'vectors.json')
  doJson(paths.vectorsIdx, 'vectors.idx.json', { rebuild: true })
  for (const n of ['vectors.queue.json', 'sent.json', 'vectors2.json', 'vectors3.json']) doJson(join(paths.seaDir, n), n)
  // 向量备份：json/idx 删 key；bin 备份若能按 idx 安全重建就重建（物理移除目标向量字节、offset 重算），否则列 uncovered。
  try {
    if (existsSync(paths.backupDir)) {
      const names = readdirSync(paths.backupDir)
      for (const n of names) {
        if (/\.vectors\.bin$/.test(n)) continue
        const p = join(paths.backupDir, n)
        if (/\.vectors\.json$/.test(n) || /\.vectors\.idx\.json$/.test(n)) doJson(p, 'backup:' + n)
      }
      for (const n of names) {
        if (!/\.vectors\.bin$/.test(n)) continue
        const binPath = join(paths.backupDir, n)
        const idxName = n.replace(/\.bin$/, '.idx.json')
        const idxPath = join(paths.backupDir, idxName)
        if (!existsSync(idxPath)) { out.uncovered.push({ layer: 'backup_vectors', file: relHome(paths.home, binPath), reason: 'bin 备份无对应 idx，无法定位目标向量；按未覆盖列' }); continue }
        try {
          const oldBin = readFileSync(binPath)
          const beforeSha = sha256(oldBin)
          const idxObj = JSON.parse(readFileSync(idxPath, 'utf8').replace(/^\uFEFF/, ''))
          if (!idxObj || !idxObj.ids || typeof idxObj.ids !== 'object') { out.uncovered.push({ layer: 'backup_vectors', file: relHome(paths.home, binPath), reason: 'idx 无 ids 映射，无法安全重建 bin' }); continue }
          const entries = Object.entries(idxObj.ids).map(([k, v]) => ({ k, off: Number(v && v.off), len: Number(v && v.len), v })).sort((x, y) => x.off - y.off)
          let ok = true
          for (const e of entries) if (!Number.isFinite(e.off) || !Number.isFinite(e.len) || e.off < 0 || e.len <= 0 || e.off + e.len > oldBin.length) { ok = false; break }
          if (!ok) { out.uncovered.push({ layer: 'backup_vectors', file: relHome(paths.home, binPath), reason: 'idx offset/len 与 bin 不匹配，拒绝重建（列未覆盖）' }); continue }
          const parts = []; let cursor = 0; const newIds = {}
          for (const e of entries) { parts.push(oldBin.subarray(e.off, e.off + e.len)); newIds[e.k] = { ...e.v, off: cursor, len: e.len }; cursor += e.len }
          const newBin = Buffer.concat(parts)
          idxObj.ids = newIds
          atomicWrite(binPath, newBin)
          atomicWriteJson(idxPath, idxObj)
          out.rebuiltBin = true
          out.files.push({ path: relHome(paths.home, binPath), op: 'rebuild', beforeSha256: beforeSha, afterSha256: sha256(newBin) })
          out.files.push({ path: relHome(paths.home, idxPath), op: 'rewrite', beforeSha256: null, afterSha256: sha256File(idxPath) })
          out.actions.push({ label: 'backup:' + n, rebuilt: true, entries: entries.length })
        } catch (e) { out.uncovered.push({ layer: 'backup_vectors', file: relHome(paths.home, binPath), reason: 'bin 备份重建失败：' + String((e && e.message) || e).slice(0, 80) }) }
      }
    }
  } catch {}
  return out
}

/** 备份/杂备/镜像/导出 JSON 或文本：能结构化清洗就洗；坏/二进制 → 覆盖为无正文标记；raw 副本走 cleanRawFile。 */
export function cleanGenericFile({ path, home, id, patterns = [], layer = 'backup', now = Date.now() } = {}) {
  const st = statSync(path)
  const before = readFileSync(path); const beforeSha = sha256(before)
  const name = basename(path)
  const isRawCopy = /\.jsonl/.test(name) || /raw-clean|raw-.*\.bak/i.test(name)
  if (isRawCopy && !before.includes(0)) {
    const r = cleanRawFile({ path, patterns, id })
    return { op: r.changed ? 'rewrite-raw' : 'unchanged', changed: r.changed, beforeSha256: beforeSha, afterSha256: r.afterSha, layer, lines: r.lines }
  }
  if (/vectors\.bin$/.test(name)) return { op: 'uncovered', changed: false, beforeSha256: beforeSha, afterSha256: beforeSha, layer, reason: 'vectors.bin（二进制裸缓存）' }
  // JSON / 文本
  const text = before.toString('utf8')
  let j = null
  try { j = JSON.parse(text.replace(/^\uFEFF/, '')) } catch {}
  if (j !== null && typeof j === 'object') {
    const sc = scrubJson(j, { id, patterns })
    const touched = !!(sc.stats.removedRecords || sc.stats.removedEdges || sc.stats.removedRefs || sc.stats.sanitizedStrings)
    if (!touched) return { op: 'unchanged', changed: false, beforeSha256: beforeSha, afterSha256: beforeSha, layer }
    atomicWriteJson(path, sc.value)
    return { op: 'rewrite-json', changed: true, beforeSha256: beforeSha, afterSha256: sha256File(path), layer, stats: sc.stats }
  }
  // 文本：md/html/坏 JSON/杂备
  if (before.includes(0)) {
    atomicWriteJson(path, { redacted: 'forget-d2', layer, at: new Date(now).toISOString(), note: '二进制/损坏备份，无法结构化；整文件覆盖为无正文标记' })
    return { op: 'overwrite-marker', changed: true, beforeSha256: beforeSha, afterSha256: sha256File(path), layer, reason: 'binary' }
  }
  if (/\.md$/i.test(name) || /\.html?$/i.test(name)) {
    if (!hitsPatterns(text, patterns)) return { op: 'unchanged', changed: false, beforeSha256: beforeSha, afterSha256: beforeSha, layer }
    // 导出/镜像可再生成：命中即整文件重写为脱敏占位（保留文件名/id 层由复扫判定；如仍有 id 会被 post-verify 标出）
    let out = text
    for (const p of patterns) out = out.split(p).join(ERASED)
    // 去掉目标 id 的嵌入记录（简单结构：把 `"id":<id>` 对象整段替换困难；命中后尽量再替换 id 字面）
    atomicWrite(path, out.replace(new RegExp('"id"\\s*:\\s*' + Number(id) + '\\b', 'g'), '"id":0'))
    return { op: 'redact-text', changed: true, beforeSha256: beforeSha, afterSha256: sha256File(path), layer }
  }
  // 其它文本（例如坏 JSON 明文）：命中片段 → 替换
  if (hitsPatterns(text, patterns)) {
    let out = text
    for (const p of patterns) out = out.split(p).join(ERASED)
    atomicWrite(path, out)
    return { op: 'redact-text', changed: true, beforeSha256: beforeSha, afterSha256: sha256File(path), layer }
  }
  return { op: 'unchanged', changed: false, beforeSha256: beforeSha, afterSha256: beforeSha, layer }
}

/** SQLite：删目标行/边，checkpoint + VACUUM，删侧车；内存/磁盘都走同库。 */
export async function cleanSqlite({ dbPath, id, patterns = [], home = '', now = Date.now() } = {}) {
  if (!existsSync(dbPath)) return { ok: true, exists: false, actions: [], uncovered: [] }
  let DatabaseSync
  try { ({ DatabaseSync } = await import('node:sqlite')) } catch (e) {
    return { ok: false, exists: true, actions: [], uncovered: [{ layer: 'sqlite', file: relHome(home, dbPath), reason: 'node:sqlite 不可用：' + String((e && e.message) || e) }] }
  }
  const beforeSha = sha256File(dbPath)
  const out = { ok: true, exists: true, actions: [], uncovered: [], beforeSha, deletedRows: 0, tables: [] }
  let db = null
  try {
    db = new DatabaseSync(dbPath)
    try { db.exec('PRAGMA busy_timeout = 5000') } catch {}
    // 先 checkpoint 把 WAL 合进主库（若有）
    try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)') } catch {}
    const tables = db.prepare("SELECT name, sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all()
    for (const t of tables) {
      const name = String(t.name)
      const cols = db.prepare(`PRAGMA table_info(${JSON.stringify(name)})`).all().map((c) => String(c.name))
      let where = null, params = []
      if (name === 'points' || cols.includes('point_id') || cols.includes('memory_id')) {
        if (name === 'points') { where = 'id = ?'; params = [Number(id)] }
        else if (cols.includes('point_id')) { where = 'point_id = ?'; params = [Number(id)] }
        else if (cols.includes('memory_id')) { where = 'memory_id = ?'; params = [Number(id)] }
      }
      if (!where && name === 'edges') {
        const ep = ['src', 'dst', 'a', 'b', 'from_id', 'to_id', 'from', 'to'].filter((c) => cols.includes(c))
        if (ep.length) { where = ep.map((c) => `${JSON.stringify(c)} = ?`).join(' OR '); params = ep.map(() => Number(id)) }
      }
      if (!where) { out.tables.push({ name, skipped: true }); continue }
      try {
        const r = db.prepare(`DELETE FROM ${JSON.stringify(name)} WHERE ${where}`).run(...params)
        const n = Number(r && r.changes) || 0
        out.deletedRows += n
        out.actions.push({ table: name, deleted: n })
      } catch (e) { out.uncovered.push({ layer: 'sqlite', table: name, reason: 'delete-failed: ' + String((e && e.message) || e).slice(0, 100) }) }
    }
    // 其它表若有文本列命中片段/目标 id → 如实列 uncovered（不盲删未知表）
    for (const t of out.tables.filter((x) => x.skipped)) {
      const name = t.name
      try {
        const cols = db.prepare(`PRAGMA table_info(${JSON.stringify(name)})`).all().map((c) => String(c.name))
        const textCols = cols.filter((c) => !/^(id|rowid|at|ts|born|last_seen|strength|arousal|imp|polarity|dead|archived|recall_count|flag)$/i.test(c))
        if (!textCols.length) continue
        const rows = db.prepare(`SELECT * FROM ${JSON.stringify(name)} LIMIT 5000`).all()
        const hit = rows.some((row) => textCols.some((c) => { const v = row[c]; if (v == null) return false; const s = typeof v === 'string' ? v : JSON.stringify(v); return hitsPatterns(s, patterns) || new RegExp('"id"\\s*:\\s*' + Number(id) + '\\b').test(s) }))
        if (hit) out.uncovered.push({ layer: 'sqlite', table: name, reason: '未知表含目标文本/id；v1 不盲删，需人工/扩展 schema' })
      } catch {}
    }
    try { db.exec('VACUUM') } catch (e) { out.uncovered.push({ layer: 'sqlite', file: relHome(home, dbPath), reason: 'VACUUM 失败：' + String((e && e.message) || e).slice(0, 100) }) }
    try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)') } catch {}
    try { db.close() } catch {}
    db = null
    for (const sc of [dbPath + '-wal', dbPath + '-shm']) { try { if (existsSync(sc)) unlinkSync(sc) } catch {} }
    out.afterSha = sha256File(dbPath)
    out.actions.push({ table: '_vacuum', ok: true })
    return out
  } catch (e) {
    try { if (db) db.close() } catch {}
    return { ok: false, exists: true, actions: out.actions, uncovered: [{ layer: 'sqlite', file: relHome(home, dbPath), reason: 'sqlite 清理失败：' + String((e && e.message) || e).slice(0, 120) }], beforeSha }
  }
}

/** 从 audit 结果提取待处理文件（按层），供编排器调用对应 cleaner。 */
export function planFromAudit(result, paths) {
  const L = (result && result.layers) || {}
  const files = new Set()
  const add = (p) => { if (p) files.add(resolve(p)) }
  // 备份 data/杂备
  for (const k of ['data', 'sea_misc']) for (const n of (L.backups?.[k]?.hit_files || [])) add(join(paths.backupDir, String(n)))
  // 备份向量（bin 除外）
  for (const k of ['json', 'idx']) for (const n of (L.backups?.vectors?.[k]?.hit_files || [])) add(join(paths.backupDir, String(n)))
  // raw / raw 副本
  for (const f of [...(L.raw?.snippet_search?.files_with_hits || []), ...(L.raw?.alt_backups?.files_with_hits || [])]) add(join(paths.rawDir, String(f.file || f)))
  for (const s of [...(L.raw?.snippet_search?.samples || []), ...(L.raw?.alt_backups?.samples || [])]) if (s && s.file) add(join(paths.rawDir, String(s.file)))
  if (L.raw?.evidence_ref?.file) add(join(paths.rawDir, String(L.raw.evidence_ref.file)))
  // exports/mirror/desktop HTML（hit_files 是相对 home 的）
  for (const p of (L.exports?.hit_files || [])) add(isAbsolute(String(p)) ? String(p) : resolve(paths.home, String(p)))
  for (const n of (L.exports?.mirror?.hit_files || [])) add(join(paths.mirrorDir, String(n)))
  for (const n of (L.exports?.html?.hit_files || [])) add(isAbsolute(String(n)) ? String(n) : resolve(paths.home, String(n)))
  for (const n of (L.exports?.desktop_export?.hit_files || [])) add(isAbsolute(String(n)) ? String(n) : resolve(paths.home, String(n)))
  // 海内杂备里 data.* 可能不在 hit_files（如坏 JSON 粗查）——由 audit hit_files 已覆盖；再补 data.json 与 sqlite。
  return { files: [...files], hasDataTarget: !!L.data?.target_found, hasSqlite: !!L.sqlite?.exists && (!!L.sqlite?.row_found || (L.sqlite?.byte_scan?.total_hits || 0) > 0 || (L.sqlite?.byte_scan?.id_pattern?.count || 0) > 0), hasVectors: !!(L.vectors?.hit), layers: result?.summary?.layer_status || [] }
}

/** 写 journal 一行（只状态/计数/哈希；不落正文）。 */
export function journalAppend(journalPath, row) {
  try { mkdirSync(dirname(journalPath), { recursive: true }); writeFileSync(journalPath, JSON.stringify({ at: new Date().toISOString(), ...row }) + '\n', { flag: 'a' }); return true } catch { return false }
}
