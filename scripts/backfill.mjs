#!/usr/bin/env node
/**
 * 历史空账回填（不走 memory_add / memory_promise：不写 raw、不读 rawref、不制造 who=memory）。
 * 证据显式挂 evidenceRefs；一次锁、一份命名备份、一次原子写。
 *
 *   node scripts/backfill.mjs --samples --dry-run
 *   node scripts/backfill.mjs --samples --apply --yes
 *   node scripts/backfill.mjs --batch p0 --dry-run          # 剩余 19 张 P0（需 meta）
 *   node scripts/backfill.mjs --batch p1p2 --dry-run        # P1+P2 20 张（需 meta）
 */
import { readFileSync, writeFileSync, existsSync, copyFileSync, readdirSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { buildPoint, linkEdges, sim } from '../lib/writer-js.js'
import { lockSea, unlockSea, readSea, writeSea, seaDir } from '../lib/store-js.js'
import { syncVectors } from '../lib/vectors.js'

function arg(name, dft = '') {
  const i = process.argv.indexOf(name)
  return i >= 0 ? (process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : '1') : dft
}
const has = (name) => process.argv.includes(name)
const HOME = process.env.C2_BACKFILL_HOME || homedir()
const SEA = arg('--sea', 'main')
const RUN = arg('--run', 'bf-20261226-01')
const SAMPLE_DIR = arg('--samples-dir', join(process.cwd(), 'experiments/backfill/samples'))
const MANIFEST = arg('--manifest', join(process.cwd(), 'experiments/backfill/data/manifest-preview.json'))
const META_DIR = arg('--meta-dir', join(process.cwd(), 'experiments/backfill/meta'))
const APPLY = has('--apply')
const YES = has('--yes')
const OUT_DIR = join(process.cwd(), 'experiments/backfill/runs')

const SAMPLE_FILES = ['BF-20261226-C15-01.json', 'BF-20261226-C18-01.json', 'BF-20261226-C35-01.json', 'BF-20261226-C38-01.json', 'BF-20261226-E01-01.json']
const SAMPLE_KEYS = new Set(['BF-20261226-C15-01', 'BF-20261226-C18-01', 'BF-20261226-C35-01', 'BF-20261226-C38-01', 'BF-20261226-E01-01'])

async function undoRun() {
  const run = arg('--run', '')
  if (!run) { console.error('--undo 需要 --run <runId>'); process.exit(2) }
  if (!existsSync(OUT_DIR)) { console.error('没有 ledger 目录'); process.exit(2) }
  const ledgerFiles = readdirSync(OUT_DIR).filter((f) => f.startsWith(run + '-') && /\.json$/.test(f) && !f.startsWith('undo-')).sort()
  if (!ledgerFiles.length) { console.error('找不到 ledger：' + run); process.exit(2) }
  const ledger = JSON.parse(readFileSync(join(OUT_DIR, ledgerFiles[ledgerFiles.length - 1]), 'utf8'))
  const keys = new Set((ledger.added || []).map((x) => x.key))
  if (!keys.size) { console.error('ledger 里没有 added keys'); process.exit(2) }
  if (!YES) { console.error('回滚也要带 --yes'); process.exit(2) }
  const data0 = readSea(SEA)
  if (!data0) { console.error('读不到海'); process.exit(2) }
  const present = (data0.points || []).filter((p) => keys.has(p.backfillKey))
  if (!present.length) { console.error('库里没有这些回填卡，可能已回滚'); process.exit(1) }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const backup = join(seaDir(SEA), 'data.json.backfill-undo-' + run + '-' + stamp + '.bak')
  copyFileSync(join(seaDir(SEA), 'data.json'), backup)
  const lock = lockSea(SEA)
  let removed = []
  try {
    const data = readSea(SEA)
    const keep = (data.points || []).filter((p) => !keys.has(p.backfillKey))
    removed = present.map((p) => ({ id: p.id, key: p.backfillKey, title: p.title }))
    const r = writeSea(SEA, { ...data, points: keep }, lock)
    if (!r || !r.ok) throw new Error('writeSea 失败：' + ((r && r.err) || ''))
  } catch (e) {
    try { unlockSea(lock) } catch {}
    console.error('UNDO FAIL：' + (e && e.message ? e.message : e))
    process.exit(1)
  }
  try { await syncVectors(SEA, readSea(SEA)) } catch {}
  try {
    writeFileSync(join(OUT_DIR, 'undo-' + run + '-' + stamp + '.json'), JSON.stringify({ undo: run, at: new Date().toISOString(), backup, removed }, null, 2), 'utf8')
  } catch {}
  const after = readSea(SEA)
  console.log(JSON.stringify({ ok: true, undo: run, removed: removed.length, total: (after.points || []).length, backup, removedIds: removed.map((x) => x.id) }, null, 2))
}

if (has('--undo')) {
  await undoRun()
  process.exit(0)
}

function loadManifest() {
  if (!existsSync(MANIFEST)) throw new Error('manifest 不存在：' + MANIFEST)
  return JSON.parse(readFileSync(MANIFEST, 'utf8'))
}

function loadMeta() {
  const out = {}
  if (!existsSync(META_DIR)) return out
  for (const f of readdirSync(META_DIR).filter((x) => x.endsWith('.json'))) {
    const j = JSON.parse(readFileSync(join(META_DIR, f), 'utf8'))
    for (const [k, v] of Object.entries(j || {})) out[k] = v
  }
  return out
}

function fromSlot(s, meta, allSlots) {
  const refs = (s.evidenceRefs || []).map((r) => ({ ...r, who: r.who || 'user' }))
  const pri = refs.find((r) => r.role === 'primary') || s.evidenceRef || {}
  const at = Number(pri.at || (s.evidenceRef && s.evidenceRef.at) || 0)
  const metaObj = meta || {}
  const attribution = metaObj.attribution || (
    s.sourceClass === 'external_event' ? '外部事件/组织方（' + String(pri.time || '') + '）'
      : s.sourceClass === 'user_confirm' ? '本人确认（' + String(pri.time || '') + '）'
        : '本人原话（' + String(pri.time || '') + '）'
  )
  const siblings = allSlots.filter((x) => x.clusterId === s.clusterId && x.backfillKey !== s.backfillKey).map((x) => x.backfillKey)
  return {
    backfillKey: s.backfillKey,
    title: s.title,
    text: s.points,
    kind: s.kind,
    cardType: s.cardType,
    category: s.category,
    entities: metaObj.entities || [],
    alias: metaObj.alias || '',
    imp: metaObj.imp,
    arousal: metaObj.arousal,
    polarity: metaObj.polarity,
    confidence: metaObj.confidence,
    open: false,
    factKey: s.factKey || null,
    sourceClass: s.sourceClass,
    attribution,
    evidenceRef: s.evidenceRef,
    evidenceRefs: refs,
    eventAt: s.eventAt || null,
    eventAtText: s.eventAtText || null,
    dueAt: s.dueAt || null,
    dueAtText: s.dueAtText || null,
    hedge: s.hedge || null,
    born: at,
    bornEstimated: false,
    learnedAt: at,
    origin: 'user',
    backfill: {
      runId: RUN, generator: 'backfill-v2', manifestId: s.clusterId, slot: s.slot,
      hedge: s.hedge || null, siblingKeys: siblings, sourceNote: s.guard || '',
    },
  }
}

function pickCards() {
  const batch = arg('--batch', '')
  if (!batch || batch === 'samples') {
    const cards = SAMPLE_FILES.map((f) => JSON.parse(readFileSync(join(SAMPLE_DIR, f), 'utf8')))
    return { mode: 'samples', cards }
  }
  if (batch === 'd13') {
    const dir = arg('--d13-dir', join(process.cwd(), 'experiments/backfill/d13'))
    const files = existsSync(dir) ? readdirSync(dir).filter((f) => /^manifest.*\.json$/.test(f)).sort() : []
    if (!files.length) throw new Error('没有 d13 manifest：' + dir)
    let cards = []
    for (const f of files) {
      const j = JSON.parse(readFileSync(join(dir, f), 'utf8'))
      const arr = Array.isArray(j) ? j : (Array.isArray(j.cards) ? j.cards : [])
      cards.push(...arr)
    }
    cards = cards.map((c) => {
      const refs = (c.evidenceRefs || []).map((r) => ({ ...r, who: r.who || 'user' }))
      const pri = refs.find((r) => r.role === 'primary') || c.evidenceRef || {}
      const at = Number(pri.at || (c.evidenceRef && c.evidenceRef.at) || c.learnedAt || c.born || 0)
      return {
        ...c,
        evidenceRefs: refs,
        evidenceRef: c.evidenceRef || { file: pri.file, line: pri.line, quote: pri.quote || '' },
        entities: c.entities || [],
        alias: c.alias || '',
        kind: c.kind || 'fact',
        category: c.category || [],
        cardType: c.cardType || 'fact',
        sourceClass: c.sourceClass || 'user_quote',
        attribution: c.attribution || ('本人原话（' + String(pri.time || '') + '）'),
        born: Number(c.born) || at,
        learnedAt: Number(c.learnedAt) || at,
        bornEstimated: false,
        origin: 'user',
        open: false,
        hedge: c.hedge || null,
        eventAt: c.eventAt || null,
        dueAt: c.dueAt || null,
        backfill: c.backfill || { runId: RUN, generator: 'backfill-d13', manifestId: c.clusterId, slot: c.slot, sourceNote: '' },
      }
    })
    return { mode: 'batch:d13', cards }
  }
  const pr = batch === 'p0' ? ['P0'] : batch === 'p1' ? ['P1'] : batch === 'p2' ? ['P2'] : batch === 'p1p2' ? ['P1', 'P2'] : []
  if (!pr.length) throw new Error('--batch 只支持 samples|p0|p1|p2|p1p2')
  const m = loadManifest()
  const meta = loadMeta()
  const slots = m.slots.filter((s) => pr.includes(s.priority) && !SAMPLE_KEYS.has(s.backfillKey))
  const missing = slots.filter((s) => !meta[s.backfillKey]).map((s) => s.backfillKey)
  if (missing.length) throw new Error('缺元数据（' + missing.length + '）：' + missing.join(', '))
  return { mode: 'batch:' + batch, cards: slots.map((s) => fromSlot(s, meta[s.backfillKey], m.slots)), batch }
}

function rawLine(file, line) {
  const p = join(HOME, '.dsh', 'consciousness-seas', SEA, 'raw', file)
  if (!existsSync(p)) return null
  const lines = readFileSync(p, 'utf8').split(/\r?\n/)
  try { return JSON.parse(lines[line - 1]) } catch { return null }
}

function validate(cards, data) {
  const errs = []
  const have = new Set((data.points || []).map((p) => p.backfillKey).filter(Boolean))
  for (const s of cards) {
    if (have.has(s.backfillKey)) errs.push(s.backfillKey + ' 已在库里')
    if (!s.title || !s.text) errs.push(s.backfillKey + ' 缺 title/text')
    if (!s.evidenceRef || !s.evidenceRef.file) errs.push(s.backfillKey + ' 缺 primary evidenceRef')
    for (const r of (s.evidenceRefs || [])) {
      const j = rawLine(r.file, r.line)
      if (!j) { errs.push(s.backfillKey + ' 证据行读不到 ' + r.file + ':' + r.line); continue }
      if (j.who !== 'user') errs.push(s.backfillKey + ' 证据行 who=' + j.who + ' ' + r.file + ':' + r.line)
      if (r.quote && !String(j.text || '').includes(r.quote)) errs.push(s.backfillKey + ' quote 不是原文子串 ' + r.file + ':' + r.line)
    }
    const pri = (s.evidenceRefs || []).find((r) => r.role === 'primary')
    if (!pri) errs.push(s.backfillKey + ' 没有 primary 证据')
    else if (Number(pri.at) !== Number(s.learnedAt)) errs.push(s.backfillKey + ' learnedAt 不等于 primary.at')
    if (Number(s.born) !== Number(s.learnedAt)) errs.push(s.backfillKey + ' born 不等于 learnedAt')
    if (s.sourceClass === 'external_event' && !s.eventAt) errs.push(s.backfillKey + ' 外部事件缺 eventAt')
    if (s.alias === '' || !Array.isArray(s.entities)) errs.push(s.backfillKey + ' 缺 alias/entities 元数据')
    if (!(Number(s.imp) >= 0 && Number(s.imp) <= 1)) errs.push(s.backfillKey + ' imp 不在 0-1')
    if (!(Number(s.arousal) >= 1 && Number(s.arousal) <= 10)) errs.push(s.backfillKey + ' arousal 不在 1-10')
    if (!(-1 <= Number(s.polarity) && Number(s.polarity) <= 1)) errs.push(s.backfillKey + ' polarity 不在 -1..1')
    if (!(Number(s.confidence) >= 0 && Number(s.confidence) <= 1)) errs.push(s.backfillKey + ' confidence 不在 0-1')
    if (s.sourceClass === 'external_event' && !/external_event|组织方|转贴|外部/.test(String(s.attribution || ''))) errs.push(s.backfillKey + ' 外部事件 attribution 不像外部来源')
  }
  return errs
}

function toPoint(s, points) {
  const pt = buildPoint({
    title: s.title, text: s.text, kind: s.kind, category: s.category,
    entities: s.entities, alias: s.alias, imp: s.imp, arousal: s.arousal,
    polarity: s.polarity, confidence: s.confidence, factKey: s.factKey,
    born: s.born, learnedAt: s.learnedAt, evidenceRef: s.evidenceRef,
    open: s.open,
  }, points)
  Object.assign(pt, {
    cardType: s.cardType || null,
    sourceClass: s.sourceClass,
    attribution: s.attribution || '',
    evidenceSource: 'explicit',
    provenance: s.sourceClass === 'external_event' ? 'quote' : 'original',
    evidenceRefs: s.evidenceRefs || [],
    eventAt: s.eventAt || null,
    dueAt: s.dueAt || null,
    hedge: s.hedge || null,
    origin: 'user',
    bornEstimated: false,
    backfill: s.backfill || { runId: RUN, generator: 'backfill-v2' },
    backfillKey: s.backfillKey,
  })
  return pt
}

function plan(cards, data) {
  let pts = [...(data.points || [])]
  const edges = [...(data.edges || [])]
  const added = []
  for (const s of cards) {
    const p = toPoint(s, pts)
    // 2026-12-26：回填原来只写点不连线，67 张补卡全成了孤岛（70 孤岛里 65 张高重要）。
    // 写入前照正常写入口的规则连边：文本相似前 4，同实体/两天内升 same_entity/temporal。
    const link = linkEdges(p, pts, edges, sim)
    edges.push(...link.edges)
    pts.push(p)
    added.push({ id: p.id, key: s.backfillKey, title: s.title, edges: link.edges.length })
  }
  return { data: { ...data, points: pts, edges }, added }
}

let picked
try { picked = pickCards() } catch (e) { console.error('LOAD FAIL：' + (e && e.message ? e.message : e)); process.exit(2) }
const cards = picked.cards
const data0 = readSea(SEA)
if (!data0) { console.error('读不到海：' + SEA); process.exit(2) }
const errs = validate(cards, data0)
if (errs.length) { console.error('DRY-RUN FAIL\n' + errs.join('\n')); process.exit(1) }
const planned = plan(cards, data0)
console.log(JSON.stringify({ mode: APPLY ? 'apply' : 'dry-run', batch: picked.mode, sea: SEA, run: RUN, cards: planned.added.length, ids: planned.added.map((x) => x.id), keys: planned.added.map((x) => x.key), backup: APPLY ? 'pending' : 'none' }, null, 2))

if (!APPLY) process.exit(0)
if (!YES) { console.error('要真写必须带 --apply --yes'); process.exit(2) }

const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const backup = join(seaDir(SEA), 'data.json.backfill-' + RUN + '-' + stamp + '.bak')
copyFileSync(join(seaDir(SEA), 'data.json'), backup)

const lock = lockSea(SEA)
let out = null
try {
  const data = readSea(SEA)
  const errs2 = validate(cards, data)
  if (errs2.length) throw new Error('锁内复核失败：' + errs2.join('；'))
  const p2 = plan(cards, data)
  const r = writeSea(SEA, p2.data, lock)
  if (!r || !r.ok) throw new Error('writeSea 失败：' + ((r && r.err) || ''))
  out = p2.added
} catch (e) {
  try { unlockSea(lock) } catch {}
  console.error('APPLY FAIL：' + (e && e.message ? e.message : e))
  process.exit(1)
}
try {
  const d2 = readSea(SEA)
  await syncVectors(SEA, d2)
} catch (e) {
  console.error('向量同步失败（卡已写入）：' + (e && e.message ? e.message : e))
}
try {
  if (!existsSync(OUT_DIR)) mkdirSync(OUT_DIR, { recursive: true })
  writeFileSync(join(OUT_DIR, RUN + '-' + stamp + '.json'), JSON.stringify({ run: RUN, batch: picked.mode, sea: SEA, at: new Date().toISOString(), backup, added: out }, null, 2), 'utf8')
} catch {}
const after = readSea(SEA)
const ok = out.every((x) => (after.points || []).some((p) => Number(p.id) === Number(x.id) && p.backfillKey === x.key))
console.log(JSON.stringify({ ok, written: out.length, backup, total: (after.points || []).length, ids: out.map((x) => x.id) }, null, 2))
if (!ok) process.exit(1)
