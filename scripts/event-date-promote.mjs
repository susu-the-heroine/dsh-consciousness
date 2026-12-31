#!/usr/bin/env node
/**
 * event-date-promote —— 把高置信 eventDateHint 转正为 eventDate（H274 / R-P1-06）
 * ==========================================================================
 * 只认 `eventDateHint`：date=YYYY-MM-DD、confidence≥0.8、非 scheduled/suspicious、且还没有 eventDate 的活卡；
 * 写成 `eventDate`（YYYY-MM-DD 字符串，answer-path/台账优先用它），同时保留 born/learnedAt/eventDateHint 三钟不动。
 * 默认 dry-run，只读；--apply 才写：先备份到 backups/<sea>/event-date-promote-<ts>.json → 拿写锁 → 写前重读 → 原子写 → 回读校验 → audit。
 * 幂等：已有 eventDate 的跳过；重复 apply 应为 0。
 *
 * 用法：node scripts/event-date-promote.mjs [--home <dir>] [--sea main] [--min-conf 0.8] [--apply] [--json]
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const modUrl = (rel) => pathToFileURL(join(REPO, rel)).href
const argv = process.argv.slice(2)
const flag = (n) => { const i = argv.indexOf('--' + n); return i >= 0 ? (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true) : null }
const HOME = resolve(String(flag('home') || process.env.HOME || homedir()))
const SEA = String(flag('sea') || 'main')
const _mc = flag('min-conf')
const MIN = _mc != null && Number.isFinite(Number(_mc)) ? Number(_mc) : 0.8
const APPLY = argv.includes('--apply')
const JSONOUT = argv.includes('--json')
const root = join(HOME, '.dsh', 'consciousness')
const dataPath = join(root, 'seas', SEA, 'data.json')
const backupDir = join(root, 'backups', SEA)

function planOf(data) {
  const pts = (data && Array.isArray(data.points)) ? data.points : []
  const eligible = []; let already = 0, low = 0, blocked = 0, noHint = 0
  for (const p of pts) {
    if (!p || p.dead) continue
    const h = p.eventDateHint
    if (p.eventDate && /^\d{4}-\d{2}-\d{2}$/.test(String(p.eventDate))) { already++; continue }
    if (!h || !h.date) { noHint++; continue }
    if (h.scheduled || h.suspicious) { blocked++; continue }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(h.date))) { blocked++; continue }
    if (!(Number(h.confidence || 0) >= MIN)) { low++; continue }
    eligible.push(p)
  }
  return { eligible, already, low, blocked, noHint, total: pts.length }
}

if (!existsSync(dataPath)) { console.error('读不到 ' + dataPath); process.exit(1) }
const data = JSON.parse(readFileSync(dataPath, 'utf8').replace(/^\uFEFF/, ''))
const plan = planOf(data)
const sample = plan.eligible.slice(0, 5).map((p) => ({ id: p.id, date: p.eventDateHint.date, conf: p.eventDateHint.confidence, bornEstimated: !!p.bornEstimated }))
const base = { at: new Date().toISOString(), sea: SEA, dryRun: !APPLY, minConf: MIN, total: plan.total, eligible: plan.eligible.length, already: plan.already, lowConf: plan.low, blocked: plan.blocked, noHint: plan.noHint, sample }
if (!APPLY) {
  console.log(JSONOUT ? JSON.stringify({ ok: true, ...base }) : ('event-date-promote dry-run：可转正 ' + plan.eligible.length + '（已在 ' + plan.already + ' / 低置信 ' + plan.low + ' / 阻断 ' + plan.blocked + ' / 无 hint ' + plan.noHint + '）；加 --apply 才写。'))
  process.exit(0)
}
// apply：备份 + 锁 + 锁内重读 + 原子写 + 回读
let lock = null
try {
  const { lockSea, unlockSea } = await import(modUrl('lib/store-js.js'))
  lock = lockSea(SEA)
  if (lock && lock.ok === false) { console.error('写锁被占（' + String(lock.holder || lock.reason || '别的窗口在写') + '），稍后再试'); process.exit(2) }
} catch (e) { console.error('拿锁失败：' + String((e && e.message) || e)); process.exit(2) }
try {
  const raw0 = readFileSync(dataPath, 'utf8'); const data2 = JSON.parse(raw0.replace(/^\uFEFF/, ''))
  const plan2 = planOf(data2)
  if (!plan2.eligible.length) { console.log(JSONOUT ? JSON.stringify({ ok: true, ...base, applied: 0, idempotent: true }) : '没有需要转正的（幂等，0 改动）'); process.exit(0) }
  mkdirSync(backupDir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const backup = join(backupDir, 'event-date-promote-' + stamp + '.json')
  copyFileSync(dataPath, backup)
  const now = Date.now()
  for (const p of plan2.eligible) { p.eventDate = String(p.eventDateHint.date); p.eventDateSource = 'hint-promoted'; p.eventDatePromotedAt = now }
  const { writeJsonAtomic } = await import(modUrl('lib/fusion-root.js'))
  writeJsonAtomic(dataPath, data2)
  const back = JSON.parse(readFileSync(dataPath, 'utf8').replace(/^\uFEFF/, ''))
  const got = (back.points || []).filter((p) => p && !p.dead && p.eventDate && /^\d{4}-\d{2}-\d{2}$/.test(String(p.eventDate))).length
  if (got !== plan2.already + plan2.eligible.length) { console.error('回读校验不一致：期望 ' + (plan2.already + plan2.eligible.length) + ' 实际 ' + got + '；备份在 ' + backup); process.exit(3) }
  try {
    // H284：只有 --home 与当前 env HOME 同根时才记 audit（避免 --home 沙箱写到 env 根）
    const _envHome = resolve(String(process.env.HOME || process.env.USERPROFILE || homedir()))
    if (_envHome.toLowerCase() === HOME.toLowerCase()) {
      const { audit } = await import(modUrl('lib/log.js')); audit('event-date-promote', { sea: SEA, n: plan2.eligible.length, before: plan2.already, after: got, backup: backup.split(/[\\/]/).slice(-3).join('/') })
    }
  } catch {}
  console.log(JSONOUT ? JSON.stringify({ ok: true, ...base, applied: plan2.eligible.length, after: got, backup }) : ('已转正 ' + plan2.eligible.length + ' 张（现有 eventDate ' + got + '）；备份 ' + backup))
} catch (e) { console.error('apply 失败：' + String((e && e.message) || e)); process.exit(4) } finally { try { lock && unlockSea && unlockSea(lock) } catch {} }
