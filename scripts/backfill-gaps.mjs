#!/usr/bin/env node
/**
 * R-P0-03（2026-12-31）：缺槽回填——给「日期是估的、正文又没写日期」的旧事件卡补 when 缺槽。
 *
 * 为什么需要：缺槽反问的入口只在写卡时（memory_add / autoextract）；旧导入卡 1038 张
 * bornEstimated=true，正文没日期，用户问「那次是什么时候」时只能软说，不会反问一句。
 * 这些卡的日期是真缺的（不是编的），补 when 坑 = 把已存在的不确定标出来，让反问闭环有输入。
 *
 * 用法（默认 dry-run，不写盘）：
 *   node scripts/backfill-gaps.mjs --sea main [--ids 36,38,125,9,16] [--limit 5] [--json]
 *   node scripts/backfill-gaps.mjs --sea main --ids 36,38,125,9,16 --apply
 *
 * 写盘走 lib/store-js.js 的 withSea：抢写锁 → backupSea 备份 → 写 tmp → fsync → rename → meta 更新；
 * 写后逐项校验（条数不变、目标卡多 gaps、其它卡逐字不变、备份存在）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { readSeaRaw, readSea, withSea } from '../lib/store-js.js'
import { BACKUP_DIR } from '../lib/paths.js'
import { audit } from '../lib/log.js'

const HINT = '这条是哪天的事？'
const DATE_RE = /\d{4}年|\d{1,2}月\d{1,2}|\d{1,2}日|\d{4}-\d{2}-\d{2}|\b\d{1,2}-\d{1,2}\b|20\d{2}|昨天|今天|明天|上周|去年|\d+月/
const KINDS = new Set(['fact', 'feeling', 'event'])
const BAD_LAYERS = new Set(['core', 'rule', 'taboo'])

function parseArgs(argv) {
  const out = { sea: 'main', apply: false, json: false, ids: null, limit: 5 }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--apply') out.apply = true
    else if (a === '--json') out.json = true
    else if (a === '--sea') out.sea = String(argv[++i] || 'main')
    else if (a === '--ids') out.ids = String(argv[++i] || '').split(/[,\s]+/).map((x) => Number(x)).filter((x) => Number.isFinite(x) && x > 0)
    else if (a === '--limit') out.limit = Math.max(1, Number(argv[++i]) || 5)
    else if (a === '--help' || a === '-h') { console.log(fs.readFileSync(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'), 'utf8').split('*/')[0]); process.exit(0) }
  }
  return out
}

function eligible(p) {
  if (!p || !p.id) return { ok: false, why: '无 id' }
  if (p.dead || p.archived || p.quarantined) return { ok: false, why: '沉底/归档/隔离' }
  if (p.pinned || p.pin) return { ok: false, why: '钉住' }
  if (!p.bornEstimated) return { ok: false, why: '日期不是估的（有真日期）' }
  if (!KINDS.has(p.kind)) return { ok: false, why: 'kind 不是 fact/feeling/event' }
  if (BAD_LAYERS.has(p.layer)) return { ok: false, why: 'core/rule/taboo 不问日期' }
  if (Array.isArray(p.gaps) && p.gaps.some((g) => String((g && g.slot) || g) === 'when')) return { ok: false, why: '已有 when 坑' }
  if (DATE_RE.test(String(p.title || '') + ' ' + String(p.text || ''))) return { ok: false, why: '正文/标题已写日期' }
  return { ok: true, why: '' }
}

function pick(data, args) {
  const pts = (data.points || [])
  if (args.ids && args.ids.length) {
    return args.ids.map((id) => {
      const p = pts.find((x) => Number(x.id) === Number(id))
      return { p, chk: p ? eligible(p) : { ok: false, why: 'live 无此卡' } }
    })
  }
  return pts
    .filter((p) => Number(p.id) < 1049)
    .map((p) => ({ p, chk: eligible(p) }))
    .filter((x) => x.chk.ok)
    .sort((a, b) => (Number(b.p.imp) || 0) - (Number(a.p.imp) || 0) || Number(a.p.id) - Number(b.p.id))
    .slice(0, args.limit)
}

function normPoint(p) {
  const o = { ...p }
  delete o._py
  return o
}
function keyOf(p) { return String(p.id) }

function verify(beforeRaw, afterRaw, targetIds) {
  const errs = []
  const b = beforeRaw.points || []
  const a = afterRaw.points || []
  if (b.length !== a.length) errs.push(`条数变了：${b.length}→${a.length}`)
  const byBefore = new Map(b.map((p) => [keyOf(p), normPoint(p)]))
  const byAfter = new Map(a.map((p) => [keyOf(p), normPoint(p)]))
  for (const id of targetIds) {
    const p = byAfter.get(String(id))
    if (!p) { errs.push(`#${id} 丢了`); continue }
    if (!Array.isArray(p.gaps) || !p.gaps.some((g) => g && g.slot === 'when')) errs.push(`#${id} 没有 when 坑`)
    const bp = byBefore.get(String(id))
    if (bp) {
      const { gaps: _g1, ...restB } = bp
      const { gaps: _g2, ...restA } = p
      if (JSON.stringify(restB) !== JSON.stringify(restA)) errs.push(`#${id} 除 gaps 外被改了`)
    }
  }
  for (const [id, p] of byBefore) {
    if (targetIds.map(String).includes(id)) continue
    const q = byAfter.get(id)
    if (!q) { errs.push(`非目标卡 #${id} 丢了`); continue }
    if (JSON.stringify(p) !== JSON.stringify(q)) errs.push(`非目标卡 #${id} 被改了`)
  }
  // 顶层字段（points 以外）不变
  for (const k of new Set([...Object.keys(beforeRaw), ...Object.keys(afterRaw)])) {
    if (k === 'points') continue
    if (JSON.stringify(beforeRaw[k]) !== JSON.stringify(afterRaw[k])) errs.push(`顶层字段 ${k} 变了`)
  }
  return errs
}

function latestBackups(sea, sinceMs) {
  try {
    const dir = path.join(BACKUP_DIR, sea)
    return fs.readdirSync(dir).map((f) => ({ f, p: path.join(dir, f), m: fs.statSync(path.join(dir, f)).mtimeMs }))
      .filter((x) => x.m >= sinceMs - 2000).sort((x, y) => y.m - x.m).slice(0, 3).map((x) => x.p)
  } catch { return [] }
}

const args = parseArgs(process.argv.slice(2))
const rawBefore = readSeaRaw(args.sea)
if (!rawBefore) { console.error(`读不到海 ${args.sea} 的 data.json`); process.exit(2) }
const picked = pick(rawBefore, args).filter((x) => x.p)
const chosen = picked.filter((x) => x.chk.ok).map((x) => x.p)
const skipped = picked.filter((x) => !x.chk.ok).map((x) => ({ id: x.p.id, why: x.chk.why }))

const report = {
  sea: args.sea, mode: args.apply ? 'apply' : 'dry-run',
  candidates: chosen.length,
  targets: chosen.map((p) => ({ id: p.id, title: String(p.title || '').slice(0, 36), hint: HINT })),
  skipped,
  written: false, backup: [], verifyErrs: [],
}
if (!args.apply) {
  console.log(JSON.stringify(report, null, 2))
  process.exit(0)
}
if (!chosen.length) { console.error('没有可回填的目标卡（全部被资格检查挡下）：' + JSON.stringify(skipped)); process.exit(3) }

const before = readSeaRaw(args.sea) // 写前快照（逐字比对用）
const t0 = Date.now()
let writeErr = ''
let res = null
try {
  res = withSea(args.sea, (data) => {
    let n = 0
    for (const p of data.points || []) {
      if (!chosen.some((c) => Number(c.id) === Number(p.id))) continue
      const chk = eligible(p)
      if (!chk.ok) throw new Error(`#${p.id} 写前复核失败：${chk.why}`)
      const add = [{ slot: 'when', hint: HINT }]
      p.gaps = Array.isArray(p.gaps) ? [...p.gaps, ...add] : add
      n++
    }
    if (n !== chosen.length) throw new Error(`只改了 ${n}/${chosen.length} 张，放弃写入`)
    return true
  })
  if (!res || res.ok === false) writeErr = String((res && res.err) || '写盘被拒')
} catch (e) { writeErr = String((e && e.message) || e) }

if (writeErr) {
  report.writeErr = writeErr
  console.error(JSON.stringify(report, null, 2))
  process.exit(4)
}
const after = readSeaRaw(args.sea)
report.written = true
report.backup = latestBackups(args.sea, t0)
report.verifyErrs = verify(before, after, chosen.map((p) => p.id))
try { audit('gap-backfill', { src: 'script', sea: args.sea, ids: chosen.map((p) => p.id), n: chosen.length }) } catch {}
console.log(JSON.stringify(report, null, 2))
if (report.verifyErrs.length) process.exit(5)
