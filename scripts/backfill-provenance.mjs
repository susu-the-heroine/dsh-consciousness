#!/usr/bin/env node
/**
 * H404（R-P0-10）+ R-P2-09：给旧卡补来源字段；给 126 条自证卡补 E5 证据档。
 * - 只补缺、不覆盖；不动正文/证据指针/时间/raw；
 * - 自证 = evidenceRef 指向 who=memory 的旧回写（含 5 张已沉底，共 126 张）；读时也会推导为 E5；
 * - 默认 dry-run；--apply 先 backupSea 再写，写后只读复核；
 * 用法：node scripts/backfill-provenance.mjs [--sea main] [--apply] [--json]
 */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { readSea, backupSea, mutateSea } from '../lib/store.js'
import { rawDir } from '../lib/evidence.js'
import { evidenceTierOf } from '../lib/provenance.js'

const argv = process.argv.slice(2)
const arg = (name, def = '') => {
  const i = argv.indexOf(name)
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : def
}
const sea = arg('--sea', 'main')
const apply = argv.includes('--apply')
const asJson = argv.includes('--json')

const data = readSea(sea)
if (!data || !Array.isArray(data.points)) {
  console.error('读不到识海：' + sea)
  process.exit(1)
}
const dataPath = join(rawDir(sea), '..', 'data.json')
const shaFile = (p) => { try { return createHash('sha256').update(readFileSync(p)).digest('hex') } catch { return '' } }
const dataShaBefore = shaFile(dataPath)

// raw 缓存：只读；按 file 缓存非空行（与 evidence.js 同口径）。
const rawCache = new Map()
const rawFor = (ref) => {
  if (!ref || !ref.file) return null
  const f = String(ref.file)
  if (!rawCache.has(f)) {
    try {
      const rows = readFileSync(join(rawDir(sea), f), 'utf8').split(/\r?\n/).filter((x) => x.trim())
      rawCache.set(f, rows)
    } catch { rawCache.set(f, []) }
  }
  const ln = Number(ref.line) || 0
  const row = rawCache.get(f)[ln - 1]
  if (!row) return null
  try { return JSON.parse(row) } catch { return null }
}

const tierOf = (p) => evidenceTierOf(p, { rawOf: rawFor })
const tierDist = { all: {}, alive: {} }
const tierInfoById = new Map()
for (const p of data.points) {
  if (!p) continue
  const ti = tierOf(p)
  tierInfoById.set(Number(p.id), ti)
  tierDist.all[ti.tierKind] = (tierDist.all[ti.tierKind] || 0) + 1
  if (!p.dead) tierDist.alive[ti.tierKind] = (tierDist.alive[ti.tierKind] || 0) + 1
}

const alive = data.points.filter((p) => p && !p.dead)
const missing = (p) => !p.provenance || !p.sourceClass || !p.attribution || !p.assertionMode
const plan = alive.filter(missing).map((p) => {
  const writer = String(p.writer || (p.evidenceRef && p.evidenceRef.file ? 'main' : 'legacy'))
  const evSource = String(p.evidenceSource || (p.evidenceRef && p.evidenceRef.file ? 'user' : 'memory'))
  const hedge = p.hedge === true || (p.hedge === undefined && Number(p.confidence) < 0.6)
  return {
    id: p.id,
    provenance: p.provenance || (writer === 'auto-extract' ? 'inferred' : (evSource === 'user' ? 'quote' : 'memory')),
    sourceClass: p.sourceClass || (writer === 'auto-extract' ? 'inference' : (evSource === 'user' ? 'user' : 'memory')),
    attribution: p.attribution || (p.evidenceRef && p.evidenceRef.attribution) || (writer === 'auto-extract' ? 'automated' : (evSource === 'user' ? 'user' : 'unknown')),
    assertionMode: p.assertionMode || (hedge ? 'hypothesis' : 'statement'),
  }
})

// R-P2-09：126 条自证（evidenceRef -> raw who=memory，或 evidenceRef.self）标 E5。
const selfAll = data.points.filter((p) => {
  if (!p) return false
  const ti = tierInfoById.get(Number(p.id))
  return ti && ti.tierKind === 'E5-echo'
})
const selfPlan = selfAll.filter((p) => p.evidenceTier !== 'E5' || p.evidenceTierKind !== 'E5-echo')
const selfAlive = selfAll.filter((p) => !p.dead).length
const selfDead = selfAll.length - selfAlive
const selfPlanAll = selfPlan.map((p) => ({
  id: Number(p.id),
  alive: !p.dead,
  evidenceTier: 'E5',
  evidenceTierKind: 'E5-echo',
  rawWho: 'memory',
}))

const out = {
  at: new Date().toISOString(),
  sea, apply,
  dataShaBefore,
  active: alive.length,
  tierDist,
  missing: plan.length,
  plan: plan.slice(0, 50),
  self: {
    total: selfAll.length,
    alive: selfAlive,
    dead: selfDead,
    alreadyTiered: selfAll.length - selfPlan.length,
    planTotal: selfPlan.length,
    planIds: selfPlanAll.map((x) => x.id),
    plan: selfPlanAll,
  },
  note: 'dry-run 不写盘；126 条自证 = evidenceRef 指向 who=memory 的旧回写（含 5 张沉底）；读时 evidenceTierOf 也会推导为 E5',
}

if (!apply) {
  out.dataShaAfter = shaFile(dataPath)
  out.dataUnchanged = out.dataShaAfter === dataShaBefore
  if (asJson) console.log(JSON.stringify(out, null, 2))
  else {
    console.log('dry-run：126 自证待标 E5 = ' + selfPlan.length + ' 张（活 ' + selfAlive + ' / 沉底 ' + selfDead + '）；来源字段缺 ' + plan.length + ' 张（' + alive.length + ' 活卡）；data 未改=' + out.dataUnchanged)
    console.log('档位分布（活卡）：' + JSON.stringify(tierDist.alive))
    console.log('加 --apply 才写（会先 backupSea）；本脚本不碰 raw/正文/时间')
  }
  process.exit(0)
}

if (!plan.length && !selfPlan.length) {
  out.dataShaAfter = shaFile(dataPath)
  out.ok = true
  out.written = 0
  out.left = 0
  out.selfLeft = 0
  if (asJson) console.log(JSON.stringify(out, null, 2))
  else console.log('PASS：没有要补的字段（来源字段缺 0；自证已全标 E5）')
  process.exit(0)
}

let backup = null
try { backup = backupSea(sea) } catch (e) { console.error('备份失败，拒写：' + e.message); process.exit(1) }
const byId = new Map(plan.map((x) => [Number(x.id), x]))
const tierById = new Map(selfPlanAll.map((x) => [Number(x.id), x]))
mutateSea(sea, (d) => {
  for (const p of d.points || []) {
    if (!p) continue
    const x = byId.get(Number(p.id))
    if (x && !p.dead) {
      if (!p.provenance) p.provenance = x.provenance
      if (!p.sourceClass) p.sourceClass = x.sourceClass
      if (!p.attribution) p.attribution = x.attribution
      if (!p.assertionMode) p.assertionMode = x.assertionMode
    }
    const t = tierById.get(Number(p.id))
    if (t) {
      // 只补证据档元数据；不动正文/raw/时间/evidenceRef。
      p.evidenceTier = 'E5'
      p.evidenceTierKind = 'E5-echo'
    }
  }
  return d
})
const after = readSea(sea)
const left = (after.points || []).filter((p) => p && !p.dead && missing(p))
const afterTier = new Map()
for (const p of after.points || []) if (p) afterTier.set(Number(p.id), tierOf(p))
const selfLeft = (after.points || []).filter((p) => {
  if (!p) return false
  const ti = afterTier.get(Number(p.id))
  return ti && ti.tierKind === 'E5-echo' && (p.evidenceTier !== 'E5' || p.evidenceTierKind !== 'E5-echo')
})
const res = {
  ...out,
  sourcePlan: undefined,
  backup: backup && typeof backup === 'object' ? (backup.file || backup.path || JSON.stringify(backup)) : String(backup || ''),
  written: plan.length,
  writtenTier: selfPlan.length,
  left: left.length,
  selfLeft: selfLeft.length,
  dataShaAfter: shaFile(dataPath),
  ok: left.length === 0 && selfLeft.length === 0,
}
if (asJson) console.log(JSON.stringify(res, null, 2))
else console.log((res.ok ? 'PASS' : 'FAIL') + '：补来源字段 ' + plan.length + ' 张；补 E5 ' + selfPlan.length + ' 张；剩余缺字段 ' + left.length + ' / 自证未标 ' + selfLeft.length + '；备份 ' + res.backup)
process.exit(res.ok ? 0 : 1)
