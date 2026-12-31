#!/usr/bin/env node
/**
 * 对话流水回填 CLI（2026-12-28 H7）
 * =================================
 * 从 raw/YYYY-MM-DD.jsonl 回填缺失的 identity/episodes.jsonl 行；只追加、保留旧行、幂等。
 * 默认 --dry-run（只算不写）；要真写加 --apply。
 *
 * 用法：
 *   node scripts/sync-episodes.mjs --root <root> --sea main
 *   node scripts/sync-episodes.mjs --root <root> --all --dry-run --json
 *   node scripts/sync-episodes.mjs --root <root> --all --apply
 *   node scripts/sync-episodes.mjs --root <root> --sea main,beta --since 2026-12-28T09:14:00Z --apply
 *
 * 口径：
 *   who user→user、me→assistant；memory/system/其它跳过；
 *   按 role + |Δt|<5s + 文本前 80 字去重（回填扫全量，保证重复跑不涨行）；
 *   旧行原样保留，新行用旧 schema（id/ts/session/role/text/raw/...）；不写 live 除非显式 --root 指到 live 且加 --apply。
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { resolveActiveRoot, isSafeSeaName } from '../lib/fusion-root.js'
import { appendEpisodes, buildEpisode, episodesPath, findDuplicate, rawDirsFor, readEpisodes } from '../lib/episodes-tap.js'

function parseArgs(argv) {
  const out = { root: '', seas: [], all: false, apply: false, since: null, json: false, help: false, includeSamples: false }
  for (let i = 0; i < argv.length; i++) {
    const a = String(argv[i] || '')
    const next = () => String(argv[++i] || '')
    if (a === '--root') out.root = next()
    else if (a.startsWith('--root=')) out.root = a.slice(7)
    else if (a === '--sea') out.seas.push(...next().split(',').map((x) => x.trim()).filter(Boolean))
    else if (a.startsWith('--sea=')) out.seas.push(...a.slice(6).split(',').map((x) => x.trim()).filter(Boolean))
    else if (a === '--all') out.all = true
    else if (a === '--include-samples') out.includeSamples = true
    else if (a === '--apply') out.apply = true
    else if (a === '--dry-run') out.apply = false
    else if (a === '--since') out.since = next()
    else if (a.startsWith('--since=')) out.since = a.slice(8)
    else if (a === '--json') out.json = true
    else if (a === '--help' || a === '-h') out.help = true
    else if (a) throw new Error('不认识的参数：' + a)
  }
  return out
}

function parseSince(raw) {
  if (raw == null || String(raw).trim() === '') return null
  const s = String(raw).trim()
  if (/^\d+$/.test(s)) return Number(s)
  const n = Date.parse(s)
  if (!Number.isFinite(n)) throw new Error('--since 解析不了：' + s + '（用 ISO 或毫秒时间戳）')
  return n
}

function listRawFiles(root, sea) {
  // 2026-12-28 H13 P1-1：兼容新旧 raw 布局——<root>/seas/<sea>/raw 与 <root>/<sea>/raw。
  // active 旧根回退时 rawDir 落在 SEAS_DIR=<旧根>/<sea>/raw；新根在 <root>/seas/<sea>/raw。
  const files = []
  for (const dir of rawDirsFor(sea, { root })) {
    if (!existsSync(dir)) continue
    try {
      for (const name of readdirSync(dir)) if (/^\d{4}-\d{2}-\d{2}\.jsonl$/.test(name)) files.push(join(dir, name))
    } catch {}
  }
  return [...new Set(files)].sort()
}

function readRawRecords(root, sea, sinceMs) {
  const out = []
  let bytes = 0
  for (const file of listRawFiles(root, sea)) {
    let raw = ''
    try { raw = readFileSync(file, 'utf8') } catch { continue }
    bytes += Buffer.byteLength(raw)
    const lines = raw.split(/\r?\n/).filter((x) => x.trim())
    for (let i = 0; i < lines.length; i++) {
      let j = null
      try { j = JSON.parse(lines[i]) } catch { continue }
      if (!j || typeof j !== 'object') continue
      let at = j.at
      if (typeof at !== 'number') at = Date.parse(String(at || ''))
      if (!Number.isFinite(at)) continue
      if (sinceMs != null && at < sinceMs) continue
      out.push({ at, who: j.who, text: j.text, file: file.split(/[\\/]/).pop(), line: i + 1 })
    }
  }
  out.sort((a, b) => (a.at - b.at) || String(a.file).localeCompare(String(b.file)) || (a.line - b.line))
  return { records: out, bytes }
}

function discoverSeas(root, includeSamples = false) {
  const out = ['main']
  const add = (name) => {
    if (!isSafeSeaName(name) || out.includes(name)) return
    if (!includeSamples && /^sample-/i.test(name)) return
    out.push(name)
  }
  try {
    // 新布局：<root>/seas/<sea>/...
    for (const name of readdirSync(join(root, 'seas'))) add(name)
  } catch {}
  try {
    // 旧布局：<root>/<sea>/raw 或 <root>/<sea>/identity（旧根回退时 root=旧根）
    for (const name of readdirSync(root)) {
      if (!isSafeSeaName(name)) continue
      try {
        if (existsSync(join(root, name, 'raw')) || existsSync(join(root, name, 'identity'))) add(name)
      } catch {}
    }
  } catch {}
  return out
}

function runSea(root, sea, { apply, sinceMs }) {
  const started = Date.now()
  const epFile = episodesPath(sea, { root })
  const existing = readEpisodes(sea, { root })
  const rows = existing.slice()
  const { records, bytes } = readRawRecords(root, sea, sinceMs)
  let skippedWho = 0
  let skippedEmpty = 0
  let duplicates = 0
  const candidates = []
  for (const r of records) {
    const ep = buildEpisode({ who: r.who, text: r.text, ts: r.at, raw: r.text })
    if (!ep) {
      if (String(r.who || '').trim().toLowerCase() === 'memory' || String(r.who || '').trim().toLowerCase() === 'system') skippedWho++
      else skippedEmpty++
      continue
    }
    // 回填必须跨全量幂等：每次重跑时旧 raw 可能在尾 30 条之外，所以扫全量。
    if (findDuplicate(rows, ep.role, r.at, ep.text, { tail: rows.length })) { duplicates++; continue }
    rows.push(ep)
    candidates.push({ who: r.who, text: r.text, at: r.at, role: ep.role })
  }
  let added = 0
  const errors = []
  if (apply && candidates.length) {
    // 批量一次读改写：全量回填上万条时，逐条 appendEpisode 是 O(N²)。
    const r = appendEpisodes(sea, candidates.map((c) => ({ who: c.who, text: c.text, ts: c.at, raw: c.text })), { root, tail: Number.MAX_SAFE_INTEGER })
    if (r && r.ok) { added += Number(r.added) || 0; duplicates += Number(r.duplicates) || 0 }
    else errors.push(String((r && r.error) || 'append failed'))
  }
  const existingAfter = apply ? readEpisodes(sea, { root }).length : existing.length
  return {
    sea, root, episodesFile: epFile, apply, dryRun: !apply,
    existingBefore: existing.length, existingAfter,
    rawFiles: listRawFiles(root, sea).length, rawLines: records.length, rawBytes: bytes,
    wouldAdd: candidates.length, added, duplicates, skippedWho, skippedEmpty, errors,
    durationMs: Date.now() - started,
  }
}

function main() {
  let args
  try { args = parseArgs(process.argv.slice(2)) } catch (e) {
    console.error(String((e && e.message) || e))
    process.exit(2)
  }
  if (args.help) {
    console.log('用法：node scripts/sync-episodes.mjs [--root <root>] [--sea a,b | --all] [--include-samples] [--since <ISO|ms>] [--apply] [--json]')
    console.log('默认 --dry-run；只追加缺失 episodes、保留旧行；--apply 才写盘；--all 默认跳过 sample-*（--include-samples 才包含）。')
    return
  }
  let root
  try {
    // 2026-12-28 H13：不给 --root 时跟 active root（旧根/deferred 回退时=旧根），不再写死新根。
    root = args.root ? resolve(args.root) : resolveActiveRoot(process.env).root
  } catch (e) {
    console.error('根解析失败：' + String((e && e.message) || e)); process.exit(2)
  }
  let sinceMs
  try { sinceMs = parseSince(args.since) } catch (e) {
    console.error(String((e && e.message) || e)); process.exit(2)
  }
  let seas
  if (args.all) seas = discoverSeas(root, args.includeSamples)
  else seas = args.seas.length ? [...new Set(args.seas)] : ['main']
  const bad = seas.filter((s) => !isSafeSeaName(s))
  if (bad.length) { console.error('海名不合法：' + bad.join(', ')); process.exit(2) }

  const t0 = Date.now()
  const results = seas.map((sea) => runSea(root, sea, { apply: args.apply, sinceMs }))
  const summary = {
    ok: results.every((r) => r.errors.length === 0),
    root, apply: args.apply, dryRun: !args.apply, since: sinceMs == null ? null : new Date(sinceMs).toISOString(),
    seas: seas.length, includeSamples: args.includeSamples, rawBytes: results.reduce((n, r) => n + r.rawBytes, 0),
    rawLines: results.reduce((n, r) => n + r.rawLines, 0),
    existingBefore: results.reduce((n, r) => n + r.existingBefore, 0),
    existingAfter: results.reduce((n, r) => n + r.existingAfter, 0),
    wouldAdd: results.reduce((n, r) => n + r.wouldAdd, 0),
    added: results.reduce((n, r) => n + r.added, 0),
    duplicates: results.reduce((n, r) => n + r.duplicates, 0),
    skippedWho: results.reduce((n, r) => n + r.skippedWho, 0),
    durationMs: Date.now() - t0,
    perSea: results,
  }
  if (args.json) {
    process.stdout.write(JSON.stringify(summary, null, 2) + '\n')
  } else {
    console.log(`[sync-episodes] root=${root} ${args.apply ? 'APPLY' : 'DRY-RUN'} seas=${seas.join(',')} since=${summary.since || '-'}`)
    for (const r of results) {
      console.log(`  ${r.sea}: episodes ${r.existingBefore}→${r.existingAfter}；raw ${r.rawFiles} 文件/${r.rawLines} 行/${(r.rawBytes / 1024).toFixed(1)}KB；`
        + `${args.apply ? '新增 ' + r.added : '可补 ' + r.wouldAdd}；重复 ${r.duplicates}；跳过 who ${r.skippedWho}；${r.durationMs}ms`)
      if (r.errors.length) console.log('    errors: ' + r.errors.slice(0, 3).join('; '))
    }
    console.log(`总计：raw ${summary.rawLines} 行 / ${(summary.rawBytes / 1024).toFixed(1)}KB；`
      + `episodes ${summary.existingBefore}→${summary.existingAfter}；${args.apply ? '新增 ' + summary.added : '可补 ' + summary.wouldAdd}；重复 ${summary.duplicates}；${summary.durationMs}ms`)
    if (!args.apply && summary.wouldAdd > 0) console.log('（DRY-RUN 没写盘；确认后加 --apply）')
  }
  process.exitCode = summary.ok ? 0 : 1
}

main()
