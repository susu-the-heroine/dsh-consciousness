/**
 * 真删除（D2）只读前置：manifest / V1–V7 verify 纯函数
 * =====================================================
 * 给 scripts/forget-audit.mjs 用；不写 live、不删数据。
 * 硬规矩：
 *   - manifest 只存 id / 层计数 / 行号 / 文件 sha256 / 基线 / HMAC；
 *     **绝不落 title / text / quote / textPreview / 片段原文**。
 *   - HMAC 密钥来源：env C2_FORGET_HMAC_KEY，或 <forgetDir>/.hmac-key（首次 emit 时生成，0600）。
 *   - --verify 把 audit 的 hit/clean/unknown 映射成 V1–V7；未覆盖项如实列出；
 *     只有「无 hit 且无 unknown，missing 已用 --allow-missing 放过」才 allClear。
 */
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { default as path } from 'node:path'

const { dirname, isAbsolute, join, relative, resolve } = path

export const MANIFEST_VERSION = 1

export function sha256(buf) { return createHash('sha256').update(buf).digest('hex') }
export function sha256Text(s) { return sha256(Buffer.from(String(s ?? ''), 'utf8')) }

function toPosix(p) { return String(p || '').replace(/\\/g, '/') }
export function relToHome(home, p) {
  try {
    const r = relative(resolve(home), resolve(p))
    if (r && !r.startsWith('..') && !isAbsolute(r)) return toPosix(r)
    return toPosix(resolve(p))
  } catch { return toPosix(String(p || '')) }
}

/** 安全读：不存在/目录/过大/失败返回 null。 */
export function fileInfo(p, { maxBytes = 512 * 1024 * 1024 } = {}) {
  try {
    if (!p || !existsSync(p)) return null
    const st = statSync(p)
    if (!st.isFile()) return null
    if (st.size > maxBytes) return { path: p, bytes: st.size, sha256: null, mtimeMs: st.mtimeMs, note: 'too_large_for_manifest_hash' }
    const buf = readFileSync(p)
    return { path: p, bytes: buf.length, sha256: sha256(buf), mtimeMs: st.mtimeMs }
  } catch (e) { return { path: String(p || ''), bytes: null, sha256: null, error: String((e && e.message) || e).slice(0, 120) } }
}

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null)
const arr = (v) => (Array.isArray(v) ? v : [])

/**
 * 从 audit result 收集「命中/基线文件」并计算 sha256（只读）。
 * 不读正文内容进 manifest；只记录相对路径、字节数、sha256。
 */
export function collectManifestFiles(result, cfg) {
  const L = (result && result.layers) || {}
  const out = new Map()
  // manifest 不落正文/标题：文件路径里若带标题（如 mirror 的 `0007-标题.md`）也要打码。
  const _pats = []
  for (const p of (result && result.patterns) || []) if (p && p.text && p.text.length >= 4 && !_pats.includes(p.text)) _pats.push(p.text)
  if (result && result.target && result.target.title) _pats.push(String(result.target.title))
  const red = (s) => {
    let t = String(s || '')
    for (const p of _pats) if (p && t.includes(p)) t = t.split(p).join('[已删除]')
    return t
  }
  const add = (p, layer) => {
    if (!p) return
    const abs = isAbsolute(String(p)) ? resolve(String(p)) : resolve(cfg.home, String(p))
    if (out.has(abs)) return
    const info = fileInfo(abs)
    if (!info) return
    out.set(abs, { path: red(relToHome(cfg.home, abs)), layer, bytes: info.bytes, sha256: info.sha256 || null, ...(info.note ? { note: info.note } : {}), ...(info.error ? { error: info.error } : {}) })
  }
  // 主库 / 基线
  add(cfg.dataPath, 'data')
  // SQLite + 侧车
  add(cfg.dbPath, 'sqlite'); add(cfg.dbPath + '-wal', 'sqlite'); add(cfg.dbPath + '-shm', 'sqlite')
  // data 备份 / 海内杂备（hit_files 是文件名，相对 cfg.backupDir / cfg.seaDir）
  for (const k of ['data', 'sea_misc']) {
    for (const n of arr(L.backups && L.backups[k] && L.backups[k].hit_files)) add(join(cfg.backupDir, String(n)), 'backup_' + k)
  }
  // 向量备份命中文件（文件名相对 backupDir）
  const bv = (L.backups && L.backups.vectors) || {}
  for (const k of ['json', 'idx']) for (const n of arr(bv[k] && bv[k].hit_files)) add(join(cfg.backupDir, String(n)), 'backup_vectors')
  // raw / raw 副本
  const rw = L.raw || {}
  const alt = rw.alt_backups || {}
  for (const f of [...arr(rw.snippet_search && rw.snippet_search.files_with_hits), ...arr(alt.files_with_hits)]) {
    const n = f && (f.file || f.name || f)
    if (n) add(join(cfg.rawDir, String(n)), 'raw')
  }
  for (const s of [...arr(rw.snippet_search && rw.snippet_search.samples), ...arr(alt.samples)]) {
    if (s && (s.file || s.name)) add(join(cfg.rawDir, String(s.file || s.name)), 'raw')
  }
  if (rw.evidence_ref && rw.evidence_ref.file) add(join(cfg.rawDir, String(rw.evidence_ref.file)), 'raw')
  // 导出 / 镜像 / 桌面
  for (const p of arr(L.exports && L.exports.hit_files)) add(isAbsolute(String(p)) ? String(p) : resolve(cfg.home, String(p)), 'exports')
  for (const n of arr(L.exports && L.exports.mirror && L.exports.mirror.hit_files)) add(join(cfg.mirrorDir, String(n)), 'exports')
  // 海内向量当前文件
  for (const n of ['vectors.json', 'vectors.idx.json', 'vectors.bin', 'vectors.queue.json', 'sent.json']) add(join(cfg.seaDir, n), 'vectors')
  return [...out.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}

/** 从 result 提层计数（只数字/状态/文件数；不含正文）。 */
export function manifestCounts(result) {
  const L = (result && result.layers) || {}
  const bk = L.backups || {}
  const rw = L.raw || {}
  const alt = rw.alt_backups || {}
  const sq = L.sqlite || {}
  const ex = L.exports || {}
  const rf = L.references || {}
  const vec = L.vectors || {}
  const bd = bk.data || {}, bm = bk.sea_misc || {}, bv = bk.vectors || {}
  const refCounts = (o) => ({
    count: num(o && o.count), ...(o && Array.isArray(o.ids) ? { ids: o.ids.slice(0, 50) } : {}),
  })
  return {
    data: {
      ok: !!L.data?.ok, target_found: !!L.data?.target_found, points: num(L.data?.points), edges: num(L.data?.edges), relations: num(L.data?.relations),
      bytes: num(L.data?.bytes), sha256: L.data?.sha256 || null,
    },
    backup_data: { skipped: !!bd.skipped_layer, total_files: num(bd.total_files), scanned_files: num(bd.scanned_files), hits: num(bd.hits), skipped_total: num(bd.skipped_total), unparsed: num(bd.unparsed) },
    backup_sea_misc: { skipped: !!bm.skipped_layer, total_files: num(bm.total_files), scanned_files: num(bm.scanned_files), hits: num(bm.hits), skipped_total: num(bm.skipped_total), unparsed: num(bm.unparsed), locks: num((bm.locks || []).length) },
    backup_vectors: {
      skipped: !!bv.skipped_layer,
      json: { total: num(bv.json?.total), scanned: num(bv.json?.scanned), hits: num(bv.json?.hits) },
      idx: { total: num(bv.idx?.total), scanned: num(bv.idx?.scanned), hits: num(bv.idx?.hits) },
      bin: { total: num(bv.bin?.total) },
    },
    raw: {
      skipped: !!rw.skipped_layer, files_total: num(rw.files_total), files_scanned: num(rw.files_scanned), hit_lines: num(rw.snippet_search?.hit_lines), hit_files: num(rw.snippet_search?.hit_files),
      patterns: num((rw.snippet_search?.patterns || []).length),
      evidence_ref: { present: !!rw.evidence_ref?.present, resolved: !!rw.evidence_ref?.resolved, file: rw.evidence_ref?.file || null, line: num(rw.evidence_ref?.line), skipped: !!rw.evidence_ref?.skipped },
      alt_backups: { total_files: num(alt.total_files), scanned_files: num(alt.scanned_files), hit_lines: num(alt.hit_lines), hit_files: num(alt.hit_files) },
    },
    sqlite: {
      exists: !!sq.exists, skipped: !!sq.skipped, mode: sq.mode || null, ok: !!sq.ok, row_found: !!sq.row_found,
      snippet_count: num(sq.snippet_matches?.count), byte_total_hits: num(sq.byte_scan?.total_hits), id_pattern_count: num(sq.byte_scan?.id_pattern?.count),
      byte_scan_complete: !!sq.byte_scan?.complete,
      page_count: num(sq.pragmas?.page_count), freelist_count: num(sq.pragmas?.freelist_count),
      quick_check: sq.pragmas?.quick_check ?? null, wal: !!sq.sidecars?.wal, shm: !!sq.sidecars?.shm,
    },
    vectors: { hit: !!vec.hit, complete: !!vec.complete, hits: arr(vec.hits) },
    exports: { hit: !!ex.hit, complete: !!ex.complete, files_total: num(ex.files_total), files_scanned: num(ex.files_scanned), files_hit: num(ex.files_hit), text_hit_files: num(ex.text_hit_files), title_hit_files: num(ex.title_hit_files), id_hit_files: num(ex.id_hit_files) },
    references: {
      graph_readable: !!rf.graph_readable,
      edges: refCounts(rf.edges), relations: refCounts(rf.relations), mergedFrom: refCounts(rf.mergedFrom), mergedInto: refCounts(rf.mergedInto),
      conflictWith: refCounts(rf.conflictWith), evidenceRef_to_id: refCounts(rf.evidenceRef_to_id), evidenceRef_same_anchor: refCounts(rf.evidenceRef_same_anchor),
      other_text_copies: { count: num(rf.other_text_copies?.count) },
      unique_other_ids: arr(rf.unique_other_ids),
    },
  }
}

/** 行号（只数字；raw 行号口径=非空行 1-based；evidence_ref 行号原样）。 */
export function manifestLineNumbers(result) {
  const rw = (result && result.layers && result.layers.raw) || {}
  const alt = rw.alt_backups || {}
  const pick = (samples) => {
    const byFile = {}
    for (const s of arr(samples)) {
      if (!s || s.line == null) continue
      const f = String(s.file || s.name || '?')
      if (!byFile[f]) byFile[f] = []
      if (!byFile[f].includes(Number(s.line))) byFile[f].push(Number(s.line))
    }
    for (const k of Object.keys(byFile)) byFile[k].sort((a, b) => a - b)
    return byFile
  }
  return {
    note: 'raw/raw 副本行号按非空行 1-based（与 lib/evidence.js:readRaw 同口径）；备份 JSON 无行号；sqlite 行/页见 counts.sqlite',
    raw: pick(rw.snippet_search && rw.snippet_search.samples),
    raw_alt: pick(alt.samples),
    evidence_ref: rw.evidence_ref && rw.evidence_ref.file ? { file: String(rw.evidence_ref.file), line: Number(rw.evidence_ref.line) || 0 } : null,
  }
}

export function manifestIdFor({ sea = 'main', id, now = new Date() } = {}) {
  const d = now instanceof Date ? now : new Date(now)
  const p = (n) => String(n).padStart(2, '0')
  const stamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
  const rand = randomBytes(2).toString('hex')
  const safeSea = String(sea || 'main').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 32) || 'main'
  return `fm-${stamp}-${safeSea}-${id}-${rand}`
}

/**
 * 生成 manifest（不含 hmac 字段）。**绝不包含 title/text/quote/片段/预览**。
 * @param {object} p { result, cfg, manifestId, rootInfo, now }
 */
export function buildManifest({ result, cfg, manifestId, rootInfo = {}, now = new Date() } = {}) {
  const r = result || {}
  const sum = r.summary || {}
  const L = r.layers || {}
  const dataLayer = L.data || {}
  const files = collectManifestFiles(r, cfg)
  const counts = manifestCounts(r)
  const lines = manifestLineNumbers(r)
  const at = (now instanceof Date ? now : new Date(now)).toISOString()
  return {
    v: MANIFEST_VERSION,
    kind: 'forget-manifest',
    manifestId,
    generatedAt: at,
    tool: { name: 'forget-audit', version: r.version || null },
    target: {
      id: cfg.id, sea: cfg.sea, root_kind: rootInfo.rootKind || cfg.rootKind || 'old',
      found_in_data: !!sum.target_found, state: sum.target_state || null,
      data_path: relToHome(cfg.home, cfg.dataPath),
      data_sha256: dataLayer.sha256 || null,
    },
    baseline: {
      home: toPosix(resolve(cfg.home)),
      sea_dir: relToHome(cfg.home, cfg.seaDir),
      backup_dir: relToHome(cfg.home, cfg.backupDir),
      mirror_dir: relToHome(cfg.home, cfg.mirrorDir),
      raw_dir: relToHome(cfg.home, cfg.rawDir),
      tool_version: r.version || null,
      generated_at: r.generatedAt || at,
      limits: r.limits || null,
      readonly_check: r.readonly_check ? { unchanged: !!r.readonly_check.unchanged, changed: (r.readonly_check.changed || []).length, created: (r.readonly_check.created || []).length, removed: (r.readonly_check.removed || []).length } : null,
      patterns: { count: arr(r.patterns).length, from_file: !!(cfg.patternsFile), note: '片段原文不落 manifest' },
    },
    verdict: sum.verdict || null,
    layers: arr(sum.layer_status).map((x) => ({ key: x.key, status: x.status })),
    counts,
    line_numbers: lines,
    files,
    references: counts.references,
    warnings_count: arr(r.warnings).length,
    no_plaintext: ['title', 'text', 'quote', 'snippet', 'preview', 'patterns_text'],
    hmac: null,
  }
}

/** 密钥：env C2_FORGET_HMAC_KEY 优先；否则 <forgetDir>/.hmac-key（emit 时生成）。 */
export function resolveHmacKey({ env = process.env, forgetDir, write = false } = {}) {
  const fromEnv = String(env.C2_FORGET_HMAC_KEY || '').trim()
  if (fromEnv) return { key: fromEnv, source: 'env', keyId: sha256Text(fromEnv).slice(0, 12), keyFile: null }
  const keyFile = join(forgetDir, '.hmac-key')
  try {
    if (existsSync(keyFile)) {
      const k = readFileSync(keyFile, 'utf8').trim()
      if (k) return { key: k, source: 'file', keyId: sha256Text(k).slice(0, 12), keyFile }
    }
    if (!write) return null
    mkdirSync(forgetDir, { recursive: true })
    const k = randomBytes(32).toString('hex')
    writeFileSync(keyFile, k + '\n', { encoding: 'utf8', mode: 0o600 })
    return { key: k, source: 'generated', keyId: sha256Text(k).slice(0, 12), keyFile }
  } catch (e) { return { key: null, source: 'error', error: String((e && e.message) || e).slice(0, 120), keyFile } }
}

/** 对 manifest 的规范 JSON（去掉 hmac）算 HMAC-SHA256，返回带 hmac 的新对象。 */
export function signManifest(manifest, { key, keyId, source } = {}) {
  const body = { ...manifest }
  delete body.hmac
  const value = createHmac('sha256', String(key)).update(JSON.stringify(body)).digest('hex')
  return { ...body, hmac: { alg: 'hmac-sha256', key_id: keyId || sha256Text(key).slice(0, 12), key_source: source || null, value, covers: 'manifest 全部字段（不含 hmac 本身）' } }
}

/** 校验 manifest HMAC（读回用；不写）。 */
export function verifyManifestHmac(manifest, key) {
  try {
    const h = manifest && manifest.hmac
    if (!h || !h.value) return { ok: false, error: 'no hmac' }
    const body = { ...manifest }
    delete body.hmac
    const want = createHmac('sha256', String(key)).update(JSON.stringify(body)).digest('hex')
    return { ok: want === h.value, keyId: h.key_id || null }
  } catch (e) { return { ok: false, error: String((e && e.message) || e) } }
}

/** 从 audit result 建 V1–V7 验证表（hit/clean/unknown/missing；不冒充已删）。 */
export function buildVerify(result, { allowMissing = false } = {}) {
  const st = Object.fromEntries((result?.summary?.layer_status || []).map((x) => [x.key, x.status]))
  const L = result?.layers || {}
  const worst = (...keys) => {
    const vals = keys.map((k) => st[k] || 'missing')
    if (vals.some((x) => x === 'hit')) return 'hit'
    if (vals.some((x) => x === 'unknown')) return 'unknown'
    if (vals.some((x) => x === 'clean')) return 'clean'
    return 'missing'
  }
  const rows = []
  const push = (id, name, status, sources, detail, notes = []) => rows.push({
    id, name, status,
    blocking: status === 'hit' || status === 'unknown' || (status === 'missing' && !allowMissing),
    sources, detail, notes: notes.filter(Boolean),
  })
  // V1 结构
  {
    const sq = L.sqlite || {}
    const qc = sq.pragmas && sq.pragmas.quick_check != null ? String(sq.pragmas.quick_check) : ''
    let s = worst('data', 'references')
    const notes = []
    if (sq.exists && qc && qc !== 'ok') { if (s === 'clean') s = 'unknown'; notes.push('SQLite quick_check=' + qc) }
    if (result?.target?.found) notes.push('目标仍在 data.json（预检应删前跑；删后应为 clean）')
    push('V1', '结构（data.json/引用/SQLite integrity）', s, ['data', 'references', 'sqlite'], '主库目标/其它引用/图健康；删后要求 data clean + references clean + SQLite quick_check=ok', notes)
  }
  // V2 语义
  push('V2', '语义（搜索/注入/归档/故事线/evidence 探针）', 'missing', [], '不在 forget-audit 范围：需 D2 执行器或人工探针（检索/注入/故事线各跑一次，确认搜不到）', ['未覆盖：语义探针未执行'])
  // V3 字节
  {
    const s = worst('raw', 'raw_alt', 'sqlite', 'exports', 'vectors')
    push('V3', '字节（raw/raw 副本/SQLite 字节/导出/向量 文本复查）', s, ['raw', 'raw_alt', 'sqlite', 'exports', 'vectors'], '用 audit 同一扫描器按片段/标题/quote/id 扫当前根所有文本层；删后需 --patterns-file 提供一次性片段，否则文本层可能 unknown', [result?.patterns?.length ? 'patterns=' + result.patterns.length : '无片段（删后需 --patterns-file）'])
  }
  // V4 镜像
  {
    const sq = L.sqlite || {}
    const wal = !!(sq.sidecars && sq.sidecars.wal), shm = !!(sq.sidecars && sq.sidecars.shm)
    let s = st.sqlite || 'missing'
    const notes = []
    if (wal || shm) { if (s === 'clean') s = 'unknown'; notes.push('仍有 -wal/-shm 侧车') }
    const fl = sq.pragmas && sq.pragmas.freelist_count
    if (Number(fl) > 0) notes.push('freelist_count=' + fl + '（空闲页仍可能含旧字节，需 VACUUM/重建）')
    push('V4', '镜像（memory.db 行数/空闲页/字节/侧车）', s, ['sqlite'], 'SQLite 行/字节/空闲页/侧车；VACUUM 后 freelist 应≈0 且字节 0', notes)
  }
  // V5 备份
  {
    const s = worst('backup_data', 'backup_sea_misc', 'backup_vectors', 'raw_alt')
    push('V5', '备份（data 备份/海内杂备/向量备份/raw 副本）', s, ['backup_data', 'backup_sea_misc', 'backup_vectors', 'raw_alt'], '全部备份/杂备/raw 副本 0 命中；trash/stray 非 HTML 与「备份恢复沙箱再搜」不在本 CLI，需 D2/人工补', ['未覆盖：trash/stray 全量、最新/随机旧备份恢复沙箱复搜'])
  }
  // V6 导出
  {
    const s = worst('exports')
    push('V6', '导出（触屏版/桌面 HTML/mirror/桌面 JSON）', s, ['exports'], '当前已有导出 0 命中；「重跑 --touch/memory_render/memory_export/sea-export 后 0 命中」需 D2 触发后重跑 --verify', ['未覆盖：重生成导出后的复扫'])
  }
  // V7 恢复测试
  push('V7', '恢复测试（最新+随机旧备份 → 沙箱恢复 → 搜不到）', 'missing', [], '不在 forget-audit 范围：需 D2 在临时沙箱恢复备份再搜', ['未覆盖：恢复测试未执行'])
  const uncovered = [
    ...rows.filter((r) => r.status === 'missing').map((r) => ({ id: r.id, name: r.name, why: 'not_covered' })),
    { id: 'host', name: '宿主层/侧车', why: '~/.dsh/sessions、~/.dsh/记忆、桌面其它文件、回收站/VSS/云同步；consciousness-audit.log/search-log/inject.log/pick-log/refusal-log 等侧车；trash/stray 非 HTML 文件' },
  ]
  const blocking = rows.filter((r) => r.blocking)
  const allClear = blocking.length === 0
  return {
    rows, allClear, allowMissing, blocking: blocking.map((r) => r.id),
    uncovered,
    exitCode: allClear ? 0 : 1,
    note: 'V1–V7 只从本 CLI 能扫的层映射；hit 必须清零、unknown 必须补扫；missing 是未覆盖项，--allow-missing 才不阻断。不等于取证级销毁（D3）。',
  }
}

export function formatVerify(v) {
  const lines = ['', '== V1–V7 验证（--verify）==']
  for (const r of v.rows) {
    const tag = r.status === 'clean' ? 'PASS' : r.status === 'hit' ? 'FAIL(hit)' : r.status === 'unknown' ? 'BLOCK(unknown)' : (r.blocking ? 'BLOCK(missing)' : 'SKIP(missing)')
    lines.push(`- ${r.id} ${tag} · ${r.name}`)
    lines.push(`    ${r.detail}`)
    for (const n of r.notes || []) lines.push(`    · ${n}`)
  }
  lines.push(`结论：${v.allClear ? '全清（可进入 D2 收据；仍非 D3）' : '未全清：' + (v.blocking.length ? '阻断项 ' + v.blocking.join('/') : '?')}`)
  if (v.uncovered.length) {
    lines.push('未覆盖清单（如实，不冒充全清）：')
    for (const u of v.uncovered) lines.push(`  - ${u.id} ${u.name}：${u.why}`)
  }
  return lines.join('\n')
}

export { dirname as _dirname, join as _join, isAbsolute as _isAbsolute }
