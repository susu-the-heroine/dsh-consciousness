/**
 * H145（C11c）· 真删除侧车清理：我们自己的日志侧车（audit/search/refusal/inject/pick）
 * 原文里可能带查询词/标题/id；默认只扫描报告（不静默改日志），--include-sidecars 才把命中行替换为删除占位。
 * 不进 HOST_UNCOVERED 的宿主层（~/.dsh/sessions、~/.dsh/记忆、桌面其它文件、回收站/VSS）仍不删、如实列未覆盖。
 * 不落正文：占位行只写 {erased:true,t,id}。
 */
import { existsSync, readFileSync, writeFileSync, renameSync, statSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { ERASED } from './forget-execute.js'

const sha = (b) => createHash('sha256').update(b).digest('hex')
const safeSea = (s) => { const t = String(s == null || s === '' ? 'main' : s); return /^[\w\u4e00-\u9fff.-]{1,40}$/.test(t) ? t : 'main' }
const MAX_BYTES = 64 * 1024 * 1024

export function sidecarTargets({ home, sea = 'main' } = {}) {
  const h = String(home || '')
  if (!h) return []
  const dsh = join(h, '.dsh')
  const s = safeSea(sea)
  const out = new Map()
  const add = (p, kind) => { if (p && !out.has(p)) out.set(p, { path: p, kind }) }
  // 全局日志（含 audit 轮转 .1..5）
  const base = ['consciousness-audit.log', 'consciousness-search-log.jsonl', 'consciousness-refusal-log.jsonl', 'consciousness-inject.log', 'consciousness-pick-log.jsonl']
  for (const n of base) add(join(dsh, n), 'sidecar')
  try {
    for (const f of readdirSync(dsh)) if (/^consciousness-audit\.log\.\d+$/.test(f)) add(join(dsh, f), 'sidecar')
  } catch {}
  // 每海日志（新根 + 旧根）
  for (const root of [join(dsh, 'consciousness', 'seas', s), join(dsh, 'consciousness-seas', s)]) {
    for (const n of ['audit.log', 'pick-log.jsonl', 'inject.log', 'search-log.jsonl', 'refusal-log.jsonl']) add(join(root, n), 'sidecar')
  }
  return [...out.values()].filter((x) => { try { return existsSync(x.path) && statSync(x.path).isFile() } catch { return false } })
}

const idRe = (id) => { const n = Number(id); return Number.isFinite(n) && n > 0 ? new RegExp('(?:#[0-9]+|"id"\\s*:\\s*|"j"\\s*:\\s*|\\bid\\s*=\\s*)' + n + '\\b') : null }

export function scanSidecars({ home, sea = 'main', patterns = [], id = 0 } = {}) {
  const pats = (Array.isArray(patterns) ? patterns : []).map((x) => String(x || '')).filter((x) => x.length >= 2)
  const re = idRe(id)
  const files = []
  let totalHits = 0
  for (const t of sidecarTargets({ home, sea })) {
    try {
      const st = statSync(t.path)
      if (st.size > MAX_BYTES) { files.push({ path: t.path, kind: t.kind, skipped: 'too_large', bytes: st.size, hits: 0 }); continue }
      const lines = readFileSync(t.path, 'utf8').split(/\r?\n/)
      let hits = 0
      for (const line of lines) { if (!line || line.includes('"erased":true')) continue; if (pats.some((p) => line.includes(p)) || (re && re.test(line))) hits++ }
      if (hits) { totalHits += hits; files.push({ path: t.path, kind: t.kind, bytes: st.size, hits }) }
    } catch {}
  }
  return { checked: sidecarTargets({ home, sea }).length, totalHits, files }
}

export function scrubSidecars({ home, sea = 'main', patterns = [], id = 0, now = Date.now() } = {}) {
  const pats = (Array.isArray(patterns) ? patterns : []).map((x) => String(x || '')).filter((x) => x.length >= 2)
  const re = idRe(id)
  const files = []
  let totalHits = 0
  for (const t of sidecarTargets({ home, sea })) {
    try {
      const st = statSync(t.path)
      if (st.size > MAX_BYTES) continue
      const buf = readFileSync(t.path)
      const beforeSha = sha(buf)
      const lines = buf.toString('utf8').split(/\r?\n/)
      let hits = 0
      const next = lines.map((line) => {
        if (line && !line.includes('"erased":true') && (pats.some((p) => line.includes(p)) || (re && re.test(line)))) { hits++; return JSON.stringify({ erased: true, t: now, id: Number(id) || 0 }) }
        return line
      })
      if (!hits) continue
      const tmp = t.path + '.tmp'
      writeFileSync(tmp, next.join('\n'), 'utf8')
      try { renameSync(tmp, t.path) } catch { writeFileSync(t.path, next.join('\n'), 'utf8') }
      const afterSha = sha(readFileSync(t.path))
      totalHits += hits
      files.push({ path: t.path, kind: t.kind, layer: 'sidecar', op: 'scrub-sidecar', linesHit: hits, beforeSha256: beforeSha, afterSha256: afterSha })
    } catch {}
  }
  return { totalHits, files }
}
