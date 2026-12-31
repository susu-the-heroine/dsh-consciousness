#!/usr/bin/env node
/**
 * R-P2-09 · 证据档/整卡失效/自动改口 shadow 只读审计
 * ====================================================
 * 只读 data.json + raw，不写任何文件：
 *   1) 证据档 E0–E5 分布；126 条自证（含 5 张沉底）是否全 E5；是否已落 evidenceTier；
 *   2) 现有 supersededBy 是否满足「全卡实质断言 stale」闸；列出 partialStaleBy；
 *   3) 自动改口 shadow 回放：按新卡（E0 变更/冲突/同 factKey）+ 同 factKey/同实体/既有冲突候选，
 *      跑 beliefEval + G0–G7；writes 恒 0；核对 data/raw sha 前后不变。
 *
 * 用法：node scripts/belief-audit.mjs [--sea main] [--root <dir>] [--json]
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { SEAS_DIR } from '../lib/paths.js'
import {
  beliefMode, cardSupersedeGate, evidenceTierOf, planBeliefRevision,
} from '../lib/provenance.js'

const argv = process.argv.slice(2)
const arg = (name, def = '') => {
  const i = argv.indexOf(name)
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : def
}
const sea = arg('--sea', 'main')
const rootArg = arg('--root', '')
const asJson = argv.includes('--json')
const seaDir = rootArg ? join(resolve(rootArg), 'seas', sea) : join(SEAS_DIR, sea)
const dataPath = join(seaDir, 'data.json')
const rawDir = join(seaDir, 'raw')

const shaFile = (p) => { try { return createHash('sha256').update(readFileSync(p)).digest('hex') } catch { return '' } }
const rawState = () => {
  try {
    const fs = readdirSync(rawDir).filter((f) => f.endsWith('.jsonl')).sort()
    let bytes = 0
    for (const f of fs) bytes += statSync(join(rawDir, f)).size
    return { files: fs.length, bytes }
  } catch { return { files: 0, bytes: 0 } }
}
const dataStat = () => { try { const st = statSync(dataPath); return { size: st.size, mtimeMs: st.mtimeMs } } catch { return null } }

if (!existsSync(dataPath)) {
  console.error('读不到 data.json：' + dataPath)
  process.exit(1)
}
const data = JSON.parse(readFileSync(dataPath, 'utf8'))
const points = Array.isArray(data.points) ? data.points : []
const alive = points.filter((p) => p && !p.dead)
const dataShaBefore = shaFile(dataPath)
const rawBefore = rawState()
const statBefore = dataStat()

// raw 缓存（只读）
const rawCache = new Map()
const rawFor = (ref) => {
  if (!ref || !ref.file) return null
  const f = String(ref.file)
  if (!rawCache.has(f)) {
    try { rawCache.set(f, readFileSync(join(rawDir, f), 'utf8').split(/\r?\n/).filter((x) => x.trim())) } catch { rawCache.set(f, []) }
  }
  const row = rawCache.get(f)[Number(ref.line) - 1]
  if (!row) return null
  try { return JSON.parse(row) } catch { return null }
}
const tierOf = (p) => evidenceTierOf(p, { rawOf: rawFor })

// 1) 证据档
const tiers = { alive: {}, all: {} }
const tierInfo = new Map()
for (const p of points) {
  if (!p) continue
  const ti = tierOf(p)
  tierInfo.set(Number(p.id), ti)
  tiers.all[ti.tierKind] = (tiers.all[ti.tierKind] || 0) + 1
  if (!p.dead) tiers.alive[ti.tierKind] = (tiers.alive[ti.tierKind] || 0) + 1
}
const selfCards = points.filter((p) => p && tierInfo.get(Number(p.id)) && tierInfo.get(Number(p.id)).tierKind === 'E5-echo')
const selfAlive = selfCards.filter((p) => !p.dead).length
const selfMissingTier = selfCards.filter((p) => p.evidenceTier !== 'E5' || p.evidenceTierKind !== 'E5-echo').length
const self = {
  total: selfCards.length, alive: selfAlive, dead: selfCards.length - selfAlive,
  e5: selfCards.filter((p) => tierInfo.get(Number(p.id)).tier === 'E5').length,
  materialized: selfCards.length - selfMissingTier,
  missingTier: selfMissingTier,
}
const refs = { total: 0, user: 0, memory: 0, other: 0 }
for (const p of points) {
  const ti = p ? tierInfo.get(Number(p.id)) : null
  if (!ti || !ti.ref) continue
  refs.total++
  if (ti.rawWho === 'user') refs.user++
  else if (ti.rawWho === 'memory') refs.memory++
  else refs.other++
}

// 2) 现有 supersededBy / partialStaleBy
const byId = new Map(points.map((p) => [Number(p.id), p]))
const existingSupersede = []
for (const p of points) {
  if (!p || !(Number(p.supersededBy) > 0)) continue
  const nw = byId.get(Number(p.supersededBy)) || null
  const gate = cardSupersedeGate(p, nw || { id: Number(p.supersededBy), title: '', text: '' }, { mode: 'manual', explicit: true, now: Date.now() })
  existingSupersede.push({
    id: Number(p.id), by: Number(p.supersededBy), newExists: !!nw,
    allow: gate.allow, action: gate.action, reason: gate.reason,
    substantiveCount: gate.substantiveCount, staleAids: gate.staleAids ? gate.staleAids.length : 0,
    partialReason: gate.partialReason || '', protectedCard: !!gate.protectedCard,
  })
}
const partialStale = points.filter((p) => p && Number(p.partialStaleBy) > 0 && !(Number(p.supersededBy) > 0)).map((p) => Number(p.id))

// 3) shadow 回放（只读）
const CHANGE_RE = /(?:不再|戒(?:了|掉|烟|酒)|停(?:了|更|用)|取消|作废|改(?:了|拍|为|成|做|住|用|名|口)|换(?:了|成|号|住|工作|手机|城市)|搬到|搬去|搬走|搬家|辞职|删了|拉黑|退了|放弃|决定不|分手|离婚|清了|结了|离开了|彻底不|以后不|从此不|现在不|以后别(?:叫|提|说|问)|不(?:再)?(?:吃|喝|抽|录|拍|做|干|玩|养|去|写|发|接|要|用|开|看|学|练|加|办|搞|弄|住|来|联系)[^，。；！？\s]{0,8}了|(?:现在|已经|后来|目前|如今)[^，。；！？]{0,12}了)/
const bm = beliefMode(process.env)
const now = Date.now()
const aliveSorted = alive.slice().sort((a, b) => Number(a.id) - Number(b.id))
const byFactKey = new Map()
const byEntity = new Map()
for (const p of aliveSorted) {
  const fk = String(p.factKey || '').trim()
  if (fk) { if (!byFactKey.has(fk)) byFactKey.set(fk, []); byFactKey.get(fk).push(Number(p.id)) }
  for (const e of (Array.isArray(p.entities) ? p.entities : []).slice(0, 3)) {
    const k = String(e || '').trim()
    if (!k) continue
    if (!byEntity.has(k)) byEntity.set(k, [])
    byEntity.get(k).push(Number(p.id))
  }
}
const shadowPlans = []
const would = {}
const gateCounts = {}
const blockedCounts = {}
const replayInputs = []
for (const nw of aliveSorted) {
  const nid = Number(nw.id)
  const ti = tierInfo.get(nid) || tierOf(nw)
  const fk = String(nw.factKey || '').trim()
  const looksChange = nw.assertionMode === 'change' || CHANGE_RE.test(String(nw.title || '') + String(nw.text || ''))
  const hasCw = Array.isArray(nw.conflictWith) && nw.conflictWith.length > 0
  if (!(fk || hasCw || (ti.tier === 'E0' && looksChange))) continue
  const candIds = new Set()
  if (fk) for (const id of (byFactKey.get(fk) || [])) if (id < nid) candIds.add(id)
  for (const e of (Array.isArray(nw.entities) ? nw.entities : []).slice(0, 3)) {
    const list = byEntity.get(String(e || '').trim()) || []
    let added = 0
    for (let i = list.length - 1; i >= 0 && added < 12; i--) { if (list[i] < nid) { candIds.add(list[i]); added++ } }
  }
  for (const c of (Array.isArray(nw.conflictWith) ? nw.conflictWith : [])) {
    const id = Number(c && c.id ? c.id : c)
    if (id && id < nid) candIds.add(id)
  }
  if (!candIds.size) continue
  const oldCards = [...candIds].map((id) => byId.get(id)).filter((p) => p && !p.dead && !p.archived)
  if (!oldCards.length) continue
  replayInputs.push(nid)
  const plan = planBeliefRevision({
    newCard: nw, oldCards, now, rawOf: rawFor,
    env: { ...process.env, DSH_BELIEF_MODE: 'shadow' },
  })
  for (const c of plan.candidates) {
    const w = c.wouldDo || c.action
    would[w] = (would[w] || 0) + 1
    for (const g of c.gates || []) {
      const id = g.id
      if (!gateCounts[id]) gateCounts[id] = { pass: 0, fail: 0 }
      if (g.ok) gateCounts[id].pass++
      else { gateCounts[id].fail++; blockedCounts[id] = (blockedCounts[id] || 0) + 1 }
    }
    shadowPlans.push({ newId: nid, oldId: c.oldId, action: c.action, wouldDo: w, conflict: c.conflict, relation: c.relation, blocked: c.blockedGates || [], targetAid: c.targetAid || null })
  }
}
const shadow = {
  requested: bm.requested, mode: bm.mode, autoReviseEnabled: false, autoReviseClosed: true,
  downgradedFromAuto: bm.downgradedFromAuto,
  writes: 0,
  replayInputs: replayInputs.length,
  candidates: shadowPlans.length,
  would,
  gates: gateCounts,
  blocked: blockedCounts,
  sample: shadowPlans.slice(0, 12),
}

// 只读核对：data/raw 前后一致
const dataShaAfter = shaFile(dataPath)
const rawAfter = rawState()
const statAfter = dataStat()
const sideEffects = {
  dataUnchanged: dataShaAfter === dataShaBefore,
  dataStatUnchanged: !!statBefore && !!statAfter && statBefore.size === statAfter.size && statBefore.mtimeMs === statAfter.mtimeMs,
  rawUnchanged: rawBefore.files === rawAfter.files && rawBefore.bytes === rawAfter.bytes,
  writes: 0,
}
const ok = sideEffects.dataUnchanged && sideEffects.rawUnchanged && self.e5 === self.total && self.total > 0
const report = {
  ok, at: new Date().toISOString(), sea,
  dataSha256: dataShaAfter, alive: alive.length, total: points.length,
  tiers, refs, self,
  existingSupersede, partialStale,
  shadow, sideEffects,
  notes: [
    '只读：不写 data.json / raw / 备份 / audit；sha 前后一致',
    'shadow 回放范围 = 新卡（E0 变更 / 同 factKey / 既有 conflictWith）+ 同 factKey/同实体/既有冲突候选（≤5）；不是全库两两扫',
    '自动改口层恒 shadow（autoReviseEnabled=false）；writes=0；现有 supersededBy 若 allow=false 属 H406 之前的人工历史记录，本脚本只读列出、不改 live',
  ],
}
if (asJson) console.log(JSON.stringify(report, null, 2))
else {
  console.log((ok ? 'PASS' : 'FAIL') + ' R-P2-09 只读审计（' + sea + '）')
  console.log('证据档（活卡）：' + JSON.stringify(tiers.alive))
  console.log('自证：' + self.total + ' 张（活 ' + self.alive + ' / 沉底 ' + self.dead + '）；E5=' + self.e5 + '/' + self.total + '；已落 evidenceTier=' + self.materialized + '，待补=' + self.missingTier)
  console.log('现有 supersededBy：' + existingSupersede.length + ' 张；过全旧闸=' + existingSupersede.filter((x) => x.allow).length + '；不过=' + existingSupersede.filter((x) => !x.allow).length + (existingSupersede.filter((x) => !x.allow).length ? '（' + existingSupersede.filter((x) => !x.allow).map((x) => '#' + x.id + ':' + x.reason).join('、') + '）' : ''))
  console.log('shadow：requested=' + shadow.requested + ' mode=' + shadow.mode + '；回放输入 ' + shadow.replayInputs + '、候选 ' + shadow.candidates + '；would=' + JSON.stringify(would) + '；writes=' + shadow.writes)
  console.log('门通过/失败：' + Object.entries(gateCounts).map(([k, v]) => k + ' ' + v.pass + '/' + v.fail).join(' · '))
  console.log('副作用：' + JSON.stringify(sideEffects))
}
process.exit(ok ? 0 : 1)
