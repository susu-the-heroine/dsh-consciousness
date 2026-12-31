/**
 * 识海整包导出/恢复 · 胎文件（2026-12-28 多海）
 * ================================================
 * 背景：`bin/sea-export.mjs` 过去只导记忆卡；`bin/sea-restore.mjs` 只装回 data.json。
 * 换机/迁移时 identity / persona / self / narrative / episodes / proposals 这些胎会丢。
 *
 * 这里只做四件事（零依赖、只碰传进来的 root，不碰 live、不联网、不调模型）：
 *   1) 按白名单读/写一个海的胎（identity 7 件；路径走 layoutFor，不接受任意文件名）；
 *   2) 导出时把胎原文 + 清单带出去（不写本机绝对路径）；
 *   3) 恢复时只补缺、默认不覆盖已有；写入前校验文件名/内容类型；
 *   4) 归一化恢复载荷：mirror 全量 / 新版整包 / 旧版只有 memories 三种都认。
 *
 * 白名单与 `ensureSea(from)` / 迁移的胎口径一致：
 *   identity.json / identity.jsonl / persona.json / self.jsonl / narrative.jsonl /
 *   episodes.jsonl / proposals.jsonl
 */

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { isSafeSeaName, layoutFor, SEA_IDENTITY_FILES } from './fusion-root.js'

/** 胎白名单（顺序稳定；导出/恢复/克隆共用）。 */
export const FETUS_FILES = SEA_IDENTITY_FILES

/** 一个海的胎目录（main=根 identity；别的海=seas/<海>/identity）。 */
export function fetusDirFor(root, sea = 'main') {
  const s = String(sea || 'main')
  if (!isSafeSeaName(s)) return ''
  return layoutFor(root, s).identity
}

function lineCount(text) {
  const t = String(text || '').replace(/^\uFEFF/, '')
  if (!t.trim()) return 0
  // 与 readJsonl 同口径：空行不算一条记录
  return t.split(/\r?\n/).filter((l) => l.trim()).length
}

/**
 * 读一个目录里的胎白名单（只读）。
 * withText=false 时只统计字节/行数，不把大文件读进内存（给状态接口用）。
 */
export function inspectFetusDir(dir, { withText = true } = {}) {
  const d = String(dir || '')
  const files = {}
  const bytes = {}
  const lines = {}
  const present = []
  const missing = []
  if (!d) return { ok: true, dir: '', files, bytes, lines, present, missing: [...FETUS_FILES] }
  for (const f of FETUS_FILES) {
    const p = join(d, f)
    if (!existsSync(p)) { missing.push(f); continue }
    try {
      const st = statSync(p)
      if (!st.isFile()) { missing.push(f); continue }
      present.push(f)
      bytes[f] = st.size
      if (withText) {
        const text = readFileSync(p, 'utf8')
        files[f] = text
        if (f.endsWith('.jsonl')) lines[f] = lineCount(text)
      }
    } catch {
      missing.push(f)
    }
  }
  return { ok: true, dir: d, files, bytes, lines, present, missing }
}

/** 读一个海的胎（只读）。sea 不合法直接返回缺清单，不抛。 */
export function inspectFetus(root, sea = 'main', opts = {}) {
  const s = String(sea || 'main')
  if (!isSafeSeaName(s)) {
    return { ok: false, error: '非法海名：' + s, sea: s, files: {}, bytes: {}, lines: {}, present: [], missing: [...FETUS_FILES] }
  }
  const r = inspectFetusDir(fetusDirFor(root, s), opts)
  return { ...r, sea: s }
}

/**
 * 导出的胎字段：{ source, files, present, missing, bytes?, lines? }。
 * `source` 只是相对位置标签（'identity' / 'seas/<海>/identity'），不写本机绝对路径。
 */
export function fetusForExport(root, sea = 'main', { withText = true } = {}) {
  const s = String(sea || 'main')
  const r = inspectFetus(root, s, { withText })
  const out = {
    source: s === 'main' ? 'identity' : 'seas/' + s + '/identity',
    present: r.present,
    missing: r.missing,
    bytes: r.bytes,
  }
  if (Object.keys(r.lines || {}).length) out.lines = r.lines
  if (withText) out.files = r.files
  return out
}

/**
 * 归一化胎载荷：只认白名单文件名 + 字符串内容；非白名单/非字符串忽略并报告。
 * 支持 `{ files: { ... } }`（导出格式）或直接 `{ 'identity.json': '...' }`。
 */
export function normalizeFetusFiles(raw) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw)
    ? (raw.files && typeof raw.files === 'object' && !Array.isArray(raw.files) ? raw.files : raw)
    : null
  const files = {}
  const ignored = []
  if (!src) return { files, ignored }
  for (const [k, v] of Object.entries(src)) {
    if (!FETUS_FILES.includes(k)) { ignored.push(k); continue }
    if (typeof v !== 'string') { ignored.push(k); continue }
    files[k] = v
  }
  return { files, ignored }
}

/**
 * 写一个目录的胎。默认 `overwrite:false`：只补缺，已有文件一律不碰（恢复的安全底线）。
 * `dryRun:true` 只算不写（给预览/测试用）。
 */
export function writeFetusDir(dir, raw, { overwrite = false, dryRun = false } = {}) {
  const d = String(dir || '')
  if (!d) return { ok: false, error: '缺胎目录', written: [], skipped: [], ignored: [], errors: [] }
  const { files, ignored } = normalizeFetusFiles(raw)
  const written = []
  const skipped = []
  const errors = []
  for (const f of FETUS_FILES) {
    if (!(f in files)) continue
    const p = join(d, f)
    const existed = existsSync(p)
    if (existed && !overwrite) { skipped.push({ file: f, reason: 'exists' }); continue }
    try {
      if (!dryRun) {
        mkdirSync(dirname(p), { recursive: true })
        writeFileSync(p, files[f], 'utf8')
      }
      written.push(f)
    } catch (e) {
      errors.push({ file: f, error: String((e && e.message) || e) })
    }
  }
  return { ok: errors.length === 0, dir: d, written, skipped, ignored, errors }
}

/** 写一个海的胎（路径由 layoutFor 决定）。 */
export function writeFetus(root, sea = 'main', raw, opts = {}) {
  const s = String(sea || 'main')
  if (!isSafeSeaName(s)) return { ok: false, error: '非法海名：' + s, written: [], skipped: [], ignored: [], errors: [] }
  return writeFetusDir(fetusDirFor(root, s), raw, opts)
}

/**
 * 恢复载荷归一化。三种来源都认：
 *   - mirror：`_data.full.json`（顶层 points）→ data 原样
 *   - 新版 sea-export：有 `data.points`（整份 data.json）→ data 原样（无损）
 *   - 旧版/手机 sea-export：只有 `memories` → 兜底成 {points: memories, edges: []}（有损，warnings 说明）
 * 胎字段（`fetus`）只要有就一并取出；没有则 null。
 *
 * 返回：{ ok, kind, data, fetus, from, warnings }；失败带 error。
 */
export function parseRestorePayload(pkg) {
  const out = { ok: false, kind: '', data: null, fetus: null, from: '', warnings: [] }
  if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)) { out.error = '不是 JSON 对象'; return out }
  out.from = typeof pkg.from === 'string' ? pkg.from : ''
  if (pkg.fetus && typeof pkg.fetus === 'object') {
    const { files, ignored } = normalizeFetusFiles(pkg.fetus)
    if (Object.keys(files).length) out.fetus = { files, ignored, source: String(pkg.fetus.source || '') }
    else if (ignored.length) out.warnings.push('fetus 里没有白名单文件，已忽略：' + ignored.join(', '))
  }
  if (Array.isArray(pkg.points)) {
    out.kind = 'mirror'
    out.data = pkg
    out.ok = true
    return out
  }
  if (pkg.data && typeof pkg.data === 'object' && Array.isArray(pkg.data.points)) {
    out.kind = 'full'
    out.data = pkg.data
    out.ok = true
    return out
  }
  if (Array.isArray(pkg.memories)) {
    out.kind = 'memories'
    out.data = { version: 3, points: pkg.memories, edges: [] }
    out.ok = true
    out.warnings.push('这份导出只有 memories（旧格式/手机版）：能装回记忆卡，但 dead/archived/连线/胎以外字段不全')
    return out
  }
  out.error = '这份 JSON 里没有 points / data.points / memories，不像识海数据。'
  return out
}
