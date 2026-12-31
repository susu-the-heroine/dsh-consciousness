#!/usr/bin/env node
/**
 * 识海 · 公开基准检索-only 首跑（零依赖 / 确定性 / 临时 HOME 沙箱）
 * =====================================================================
 * 协议：docs/公开基准-预注册-20261228.md（先预注册，后跑分；跑后不改题/不调参）
 * 数据：experiments/bench-public/data/（不随包、不入 lib/assets、不重新分发）
 *
 * 做什么：
 *   1) 读 LoCoMo / LongMemEval-S cleaned；按固定 seed 取预注册子集；
 *   2) 临时 HOME + 临时 CONSCIOUSNESS_HOME 沙箱，一对话/一题一个海；
 *      每个 session 一张卡（保留日期、会话 id、逐轮原文/dia_id），走真实 memory_add；
 *   3) 走真实 memory_search（默认路径；不传 asOf/prev/sea 改写；limit=10；review=false）；
 *   4) 只认 log 里「· #id」真正展示的卡，算 evidence recall@5/@10、hit/all、MRR、gold-in-pool、空/拒答；
 *   5) 跑前跑后 live 快照（4 海 data.json + ~/.dsh/consciousness* 全局文件）比对；
 *   6) 结果落 experiments/bench-public/results/<tag>.json；不调模型、不联网。
 *
 * 用法：
 *   node scripts/bench-public.mjs --dataset=locomo --dry-run
 *   node scripts/bench-public.mjs --dataset=locomo --tag=locomo-200-retrieval
 *   node scripts/bench-public.mjs --dataset=lme --tag=lme-s-100-retrieval
 *   node scripts/bench-public.mjs --mode=answer          # 只留接口，本次不跑（退出码 2）
 *
 * 不做什么：--mode=answer 不跑（无固定 reader/judge 端点）；不开向量；不改产品代码/live/profile/DSH。
 */
import {
  mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync, existsSync, readdirSync, statSync,
} from 'node:fs'
import { tmpdir, userInfo } from 'node:os'
import { join, resolve, relative, dirname, extname } from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { performance } from 'node:perf_hooks'
import { aggregate, aggregateBy, scoreQuestion, percentile, mean } from './bench-public/metrics.mjs'
import { sha256Hex } from './bench-public/subset.mjs'

const T0 = Date.now()
const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(HERE, '..')
const DEFAULT_DATA = join(REPO, 'experiments', 'bench-public', 'data')
const RESULTS_DIR = join(REPO, 'experiments', 'bench-public', 'results')
const argv = process.argv.slice(2)
const arg = (name, dft = '') => {
  const i = argv.indexOf('--' + name)
  if (i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--')) return argv[i + 1]
  const eq = argv.find((x) => x.startsWith('--' + name + '='))
  return eq ? eq.slice(name.length + 3) : dft
}
const flag = (name) => argv.includes('--' + name)

const MODE = String(arg('mode', 'retrieval')).toLowerCase()
const DATASET = String(arg('dataset', 'locomo')).toLowerCase()
const N = Number(arg('n', DATASET === 'lme' ? 100 : 200))
const SEED = Number(arg('seed', 20261228))
const LIMIT = Math.max(1, Math.min(10, Number(arg('limit', 10)) || 10))
const KS = [...new Set([5, Math.min(10, LIMIT)])].sort((a, b) => a - b)
const TAG = arg('tag', `${DATASET}-${N}-retrieval`)
const DRY = flag('dry-run')
const KEEP = flag('keep')
const INGEST = String(arg('ingest', 'plain')).toLowerCase() // plain=真实 memory_add；force=绕过写前近重复闸（补充臂）
const ABS_ONLY = flag('abs-only') // LME-S 补充观察：只跑全部 _abs 题；不进主指标/目标线
if (!['plain', 'force'].includes(INGEST)) {
  console.error(`[bench-public] 未知 --ingest=${INGEST}（plain | force）`)
  process.exit(2)
}
const OUT = arg('out', '')
const SUBSET_OUT = arg('subset-out', '')
const DATA_DIR = resolve(arg('data-dir', DEFAULT_DATA))

/* ------------------------------ 0. 模式闸门 ------------------------------ */
if (MODE === 'answer') {
  console.error('[bench-public] --mode=answer 未跑：没有配置固定的 reader/judge 端点（模型/温度/prompt 哈希），')
  console.error('               不把检索-only 冒充端到端，也不报 QA accuracy / J / F1。')
  console.error('               预注册接口保留；要跑需先拍板 reader/judge、预算与出网许可，另起协议文档。')
  process.exit(2)
}
if (MODE !== 'retrieval') {
  console.error(`[bench-public] 未知 --mode=${MODE}（只支持 retrieval；answer 为保留接口）`)
  process.exit(2)
}
if (!['locomo', 'lme', 'all'].includes(DATASET)) {
  console.error(`[bench-public] 未知 --dataset=${DATASET}（locomo | lme | all）`)
  process.exit(2)
}

/* ------------------------------ 0.5 all：分进程跑，避免两份大数据同时驻留 ------------------------------ */
if (DATASET === 'all') {
  const pass = []
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--dataset') { i++; continue }
    if (a.startsWith('--dataset=')) continue
    if (a === '--tag' || a.startsWith('--tag=')) { if (a === '--tag') i++; continue }
    pass.push(a)
  }
  let code = 0
  for (const d of ['locomo', 'lme']) {
    const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), `--dataset=${d}`, ...pass], { stdio: 'inherit', cwd: REPO, env: process.env })
    if (r.status !== 0) { code = r.status || 1; break }
  }
  process.exit(code)
}

/* ------------------------------ 1. 选适配器 / 读数据 / 子集 ------------------------------ */
const adapter = await import(DATASET === 'locomo' ? './bench-public/adapters/locomo.mjs' : './bench-public/adapters/lme.mjs')
const loadT0 = Date.now()
const ds = adapter.load(DATA_DIR)
const loadMs = Date.now() - loadT0
const subset = adapter.buildSubset(ds, { n: N, seed: SEED })
let world = adapter.buildWorld(ds, subset)
if (ABS_ONLY) {
  if (DATASET !== 'lme') { console.error('[bench-public] --abs-only 只用于 --dataset=lme'); process.exit(2) }
  const qs = world.questions.filter((q) => q.isAbs)
  const need = new Set(qs.map((q) => q.sea))
  const seas = world.seas.filter((s) => need.has(s.sea))
  world = {
    ...world,
    questions: qs,
    seas,
    totals: {
      seas: seas.length,
      cards: seas.reduce((a, s) => a + s.cards.length, 0),
      chars: seas.reduce((a, s) => a + s.cards.reduce((b, c) => b + c.text.length, 0), 0),
      maxCardChars: Math.max(0, ...seas.flatMap((s) => s.cards.map((c) => c.text.length))),
    },
  }
  subset.questions = qs
  subset.name = `LongMemEval-S-ABS-${qs.length}`
  subset.selection = {
    ...subset.selection,
    hash: subsetHash(qs.map((q) => q.key)),
    keys: qs.map((q) => q.key),
    byType: Object.fromEntries([...new Set(qs.map((q) => q.type))].sort().map((t) => [t, qs.filter((q) => q.type === t).length])),
    byAbility: { ABS: qs.length },
    nAbs: qs.length,
    note: '补充观察（跑前声明）：全部 _abs；不进主指标/目标线，只看检索端空结果/拒答/相关会话。',
  }
}
const buildMetaT0 = Date.now()

const subsetName = DATASET === 'locomo' ? `locomo-${subset.questions.length}-subset.json` : ABS_ONLY ? `lme-s-abs-${subset.questions.length}-subset.json` : `lme-s-${subset.questions.length}-subset.json`
const subsetFile = SUBSET_OUT ? resolve(SUBSET_OUT) : join(RESULTS_DIR, subsetName)
const subsetArtifact = {
  tool: 'bench-public',
  role: 'pre-registered-subset',
  generatedAt: new Date().toISOString(),
  dataset: subset.dataset,
  name: subset.name,
  seed: subset.seed,
  meta: subset.meta,
  selection: subset.selection,
  worldTheoretical: DATASET === 'lme'
    ? world.totals
    : {
        seas: world.seas.length,
        cards: world.seas.reduce((a, s) => a + s.cards.length, 0),
        chars: world.seas.reduce((a, s) => a + s.cards.reduce((b, c) => b + c.text.length, 0), 0),
        maxCardChars: Math.max(0, ...world.seas.flatMap((s) => s.cards.map((c) => c.text.length))),
      },
  questions: world.questions.map((q) => ({
    key: q.key,
    sampleId: q.sampleId,
    category: q.category,
    categoryName: q.categoryName || q.type,
    ...(q.ability ? { ability: q.ability, isAbs: q.isAbs } : {}),
    query: q.query,
    goldUnits: q.goldUnits,
    ...(q.goldDiaIds ? { goldDiaIds: q.goldDiaIds } : {}),
    ...(q.evidenceRaw ? { evidenceRaw: q.evidenceRaw } : {}),
    goldInPool: q.goldInPool,
  })),
  note: '预注册子集：写于跑分前；跑后不改题。题集指纹见 selection.hash。',
}
try { mkdirSync(dirname(subsetFile), { recursive: true }); writeFileSync(subsetFile, JSON.stringify(subsetArtifact, null, 2), 'utf8') } catch (e) {
  console.error('[bench-public] 写子集留档失败：' + e.message)
}

if (DRY) {
  console.log(`[dry-run] ${subset.name}：${subset.questions.length} 题；指纹 ${subset.selection.hash.slice(0, 16)}…`)
  console.log(`[dry-run] 子集留档：${subsetFile}`)
  console.log(`[dry-run] 世界：海 ${world.seas.length}，卡 ${DATASET === 'lme' ? world.totals.cards : subsetArtifact.worldTheoretical.cards}，字符 ${DATASET === 'lme' ? world.totals.chars : subsetArtifact.worldTheoretical.chars}，最大卡 ${DATASET === 'lme' ? world.totals.maxCardChars : subsetArtifact.worldTheoretical.maxCardChars}`)
  console.log(`[dry-run] 子集构成：${JSON.stringify(subset.selection.byCategory || subset.selection.byType)}`)
  if (DATASET === 'lme') console.log(`[dry-run] 能力：${JSON.stringify(subset.selection.byAbility)}；_abs=${subset.selection.nAbs}`)
  const miss = world.questions.filter((q) => !q.goldInPool)
  console.log(`[dry-run] gold-in-pool（结构）：${world.questions.length - miss.length}/${world.questions.length}${miss.length ? '；缺：' + miss.map((q) => q.key).slice(0, 5).join(', ') : ''}`)
  if (world.warnings && world.warnings.length) console.log(`[dry-run] warnings：${world.warnings.slice(0, 3).join(' | ')}${world.warnings.length > 3 ? ` …共 ${world.warnings.length}` : ''}`)
  console.log(`[dry-run] 读完数据 ${loadMs}ms；构建 ${Date.now() - buildMetaT0}ms；未起沙箱、未检索。`)
  process.exit(0)
}

/* ------------------------------ 2. live 快照（只读） ------------------------------ */
const SYSTEM_HOME = (() => { try { return userInfo().homedir } catch { return '' } })()
const DSH_DIR = join(SYSTEM_HOME, '.dsh')
const LIVE_ROOTS = [join(DSH_DIR, 'consciousness'), join(DSH_DIR, 'consciousness-seas')]
function shaFile(p) {
  try { return createHash('sha256').update(readFileSync(p)).digest('hex').slice(0, 16) } catch { return null }
}
function snapshotLive() {
  const snap = { at: new Date().toISOString(), roots: {}, global: {} }
  for (const root of LIVE_ROOTS) {
    const key = root.replace(SYSTEM_HOME, '~')
    const info = { exists: existsSync(root), seas: {} }
    if (info.exists) {
      for (const base of [join(root, 'seas'), root]) {
        try {
          for (const n of readdirSync(base).sort()) {
            const f = join(base, n, 'data.json')
            if (!existsSync(f)) continue
            const s = statSync(f)
            info.seas[n] = { size: s.size, mtimeMs: Math.round(s.mtimeMs), sha: shaFile(f) }
          }
        } catch {}
      }
    }
    snap.roots[key] = info
  }
  try {
    for (const n of readdirSync(DSH_DIR).sort()) {
      if (!/^consciousness/.test(n)) continue
      const p = join(DSH_DIR, n)
      let st
      try { st = statSync(p) } catch { continue }
      if (!st.isFile()) continue
      snap.global[n] = { size: st.size, mtimeMs: Math.round(st.mtimeMs), sha: shaFile(p) }
    }
  } catch {}
  return snap
}
function diffSnap(a, b) {
  const diff = { seasChanged: [], seasAdded: [], seasRemoved: [], globalChanged: [], globalAdded: [], globalRemoved: [] }
  const seasOf = (s) => {
    const m = new Map()
    for (const [root, info] of Object.entries(s.roots || {})) for (const [n, v] of Object.entries(info.seas || {})) m.set(root + '/' + n, v)
    return m
  }
  const aS = seasOf(a), bS = seasOf(b)
  for (const [k, v] of bS) {
    if (!aS.has(k)) diff.seasAdded.push(k)
    else if (aS.get(k).sha !== v.sha || aS.get(k).size !== v.size) diff.seasChanged.push(k)
  }
  for (const k of aS.keys()) if (!bS.has(k)) diff.seasRemoved.push(k)
  for (const [k, v] of Object.entries(b.global || {})) {
    if (!(k in (a.global || {}))) diff.globalAdded.push(k)
    else if (a.global[k].sha !== v.sha || a.global[k].size !== v.size) diff.globalChanged.push(k)
  }
  for (const k of Object.keys(a.global || {})) if (!(k in (b.global || {}))) diff.globalRemoved.push(k)
  const changed = Object.values(diff).some((x) => x.length > 0)
  return { unchanged: !changed, diff }
}
const liveBefore = snapshotLive()

/* ------------------------------ 3. 临时沙箱 env（必须在 import lib 之前） ------------------------------ */
const BASE = mkdtempSync(join(tmpdir(), 'bench-public-'))
const HOME = join(BASE, 'home')
const ROOT = join(HOME, 'root')
const TMP = join(HOME, 'tmp')
mkdirSync(TMP, { recursive: true })
mkdirSync(join(HOME, '.dsh'), { recursive: true })
for (const k of Object.keys(process.env)) {
  if (/^(DSH_|C2_|CONSERVATION_|CONSCIOUSNESS_|SHITAI_|FUSION_|FUSE_)/.test(k)) delete process.env[k]
}
const ENV_FIXED = {
  USERPROFILE: HOME, HOME, TMP, TEMP: TMP,
  CONSCIOUSNESS_HOME: ROOT,
  C2_NO_MONITOR: '1', C2_NO_WARM: '1', C2_NO_VECTOR_BACKFILL: '1', C2_NO_EMBED: '1',
  C2_NO_REFUSAL_LOG: '1', C2_KERNEL: 'off', C2_FUSION_PANEL: '0',
  DSH_AUTO_WRITE: '0', DSH_AUTO_EXTRACT: '0', DSH_SQLITE_MIRROR: '0', DSH_WRITER: 'js',
  C2_BACKUP_PRUNE: '1', C2_BACKUP_KEEP_RECENT: '2', C2_BACKUP_KEEP_DAYS: '1',
  C2_SEARCH_POOL: '0',
}
Object.assign(process.env, ENV_FIXED)

const { homedir } = await import('node:os')
const rootPaths = await import('../lib/fusion-root.js')
const store = await import('../lib/store.js')
const T = await import('../lib/tools.js')
const mood = await import('../lib/mood.js')

const selfProof = {
  home: HOME,
  homedir: homedir(),
  root: ROOT,
  tempBase: BASE,
  homeIsTemp: resolve(HOME).toLowerCase() === resolve(homedir()).toLowerCase(),
  rootUnderHome: (() => { const r = relative(resolve(HOME), resolve(ROOT)); return !!r && !r.startsWith('..') })(),
  rootOutsideSystemHome: !resolve(ROOT).toLowerCase().startsWith(resolve(SYSTEM_HOME || HOME).toLowerCase()),
  liveRoot: LIVE_ROOTS[0],
}
if (!selfProof.homeIsTemp || !selfProof.rootUnderHome || !selfProof.rootOutsideSystemHome) {
  console.error('沙箱自证失败，停手：', JSON.stringify(selfProof))
  try { rmSync(BASE, { recursive: true, force: true }) } catch {}
  process.exit(2)
}

/* ------------------------------ 4. RSS 采样 ------------------------------ */
let rssPeak = 0
try { rssPeak = process.memoryUsage().rss } catch {}
const rssTimer = setInterval(() => {
  try { const r = process.memoryUsage().rss; if (r > rssPeak) rssPeak = r } catch {}
}, 100)
rssTimer.unref?.()
const memNow = () => {
  try {
    const m = process.memoryUsage()
    return { rssMB: Math.round(m.rss / 1048576), heapUsedMB: Math.round(m.heapUsed / 1048576), externalMB: Math.round(m.external / 1048576) }
  } catch { return {} }
}

/* ------------------------------ 5. 建沙箱：一对话/一题一个海；一会话一卡（真实 memory_add） ------------------------------ */
const EXEC = { agent: { session: { header: { id: 'bench-public' } } } }
const freshHeart = () => ({
  energy: 0.99, fatigue: 0, updated: Date.now(), mood: 'calm', moodStrength: 0.3, moodSince: Date.now(),
  mix: {}, mixAt: Date.now(), grudge: 0, moodText: '平静', dims: {}, damp: 0.45,
})

rootPaths.ensureLayout(ROOT)
try { rootPaths.ensureSea(ROOT, 'main', { name: 'main', relationship: '' }) } catch {}
const buildT0 = Date.now()
const seaRuntime = []
const buildFailures = []
const ingestNotes = { dupGate: [], deduped60: [], merged: [], nearDupWarn: [] }
for (const w of world.seas) {
  const seaT0 = Date.now()
  try { rootPaths.ensureSea(ROOT, w.sea, { name: w.sea, relationship: '' }) } catch (e) {
    buildFailures.push({ sea: w.sea, stage: 'ensureSea', error: String(e && e.message || e) })
  }
  // 5.1 写卡
  const writeT0 = Date.now()
  for (const c of w.cards) {
    const args = { sea: w.sea, title: c.title, text: c.text, kind: 'fact', imp: 0.5, category: ['事实'] }
    if (Array.isArray(c.entity) && c.entity.length) args.entity = c.entity
    if (INGEST === 'force') args.force = true
    let r = null
    let err = null
    try { r = await T.addTool.execute(args, EXEC) } catch (e) { err = String(e && e.message || e) }
    const rlog = String((r && r.log) || '')
    if (err || !r || !r.ok) {
      buildFailures.push({ sea: w.sea, key: c.key, stage: 'add', error: err || (r && r.log) || 'not-ok', result: r ? { ok: r.ok, deduped: r.deduped || false, similarId: r.similarId || null } : null })
    } else if (r.deduped) {
      // 六十秒重试闸（同标题同正文）——不是失败，是写闸；记下来
      ingestNotes.deduped60.push({ sea: w.sea, key: c.key, similarId: r.similarId || null })
    } else if (!/记进|记下了/.test(rlog) && /像同一件事|没写进库里/.test(rlog)) {
      // 写前近重复闸（字面 Jaccard>=0.8 或语义>=0.92）返回 ok:true 但没落卡——必须记，不能当成写入成功。
      // 注意：force 写成功后 log 也会追加「这条跟 #x 像同一件事」的提醒（有「记进…那片了」），不能误判成没写。
      ingestNotes.dupGate.push({ sea: w.sea, key: c.key, log: rlog.slice(0, 240) })
    } else if (/像同一件事/.test(rlog)) {
      ingestNotes.nearDupWarn.push({ sea: w.sea, key: c.key, log: rlog.slice(0, 240) })
    } else if (r.merged || /并在了一起/.test(rlog)) {
      ingestNotes.merged.push({ sea: w.sea, key: c.key, log: rlog.slice(0, 240) })
    }
  }
  const writeMs = Date.now() - writeT0
  // 5.2 写后映射 id + born/lastSeen 补丁（同内部评测 v1 的 fixture 写法）；只补时间，不改正文
  const patchT0 = Date.now()
  const keyToId = new Map()
  const idToKey = new Map()
  const missingCards = []
  try {
    const f = join(rootPaths.layoutFor(ROOT, w.sea).evidence, 'data.json')
    const data = JSON.parse(readFileSync(f, 'utf8'))
    const points = Array.isArray(data.points) ? data.points : []
    const seen = new Set()
    for (const p of points) {
      const k = adapter.titleKey(p.title)
      if (!k || !w.cardByKey.has(k.key) || seen.has(k.key)) continue
      if (DATASET === 'locomo' && k.sampleId !== w.sampleId) continue
      if (DATASET === 'lme' && k.questionId !== w.questionId) continue
      seen.add(k.key)
      const id = Number(p.id)
      if (!Number.isFinite(id)) continue
      keyToId.set(k.key, id)
      idToKey.set(id, k.key)
      const card = w.cardByKey.get(k.key)
      p.born = card.born
      p.lastSeen = card.born
      p.bornEstimated = false
    }
    for (const c of w.cards) if (!seen.has(c.key)) missingCards.push(c.key)
    writeFileSync(f, JSON.stringify(data), 'utf8')
  } catch (e) {
    buildFailures.push({ sea: w.sea, stage: 'patch', error: String(e && e.message || e) })
  }
  const patchMs = Date.now() - patchT0
  // 5.3 心跳回满（量检索本身，不量连续写卡后的疲劳；同内部评测 v1）
  try { mood.writeHeart(freshHeart(), { sea: w.sea, root: ROOT }) } catch {}
  const keyToDia = new Map()
  if (DATASET === 'locomo') for (const c of w.cards) keyToDia.set(c.key, c.meta.diaSet)
  seaRuntime.push({
    sea: w.sea,
    sampleId: w.sampleId || null,
    questionId: w.questionId || null,
    cards: w.cards.length,
    keyToId, idToKey, keyToDia,
    missingCards,
    writeMs, patchMs, buildMs: Date.now() - seaT0,
    cardsMapped: keyToId.size,
    // H1：memory_search 接 fusion-search 的阈值默认 10 卡（C2_FUSE_MINPTS 可调）；标签按实际阈值写，别写死 20
    searchPath: w.cards.length >= Number(process.env.C2_FUSE_MINPTS || 10) ? 'fusion-search' : 'lexical-only',
  })
}
// 心跳统一回满：memory_search 读的是全局/main 心跳（readHeart() 无参），非 main 海另写各自心跳。
// 不重置就会像 LME 首测那样「有点累，只翻得动 5 条」——那是写卡疲劳，不是检索能力。
try { mood.writeHeart(freshHeart(), { sea: 'main', root: ROOT }) } catch {}
try { mood.writeHeart(freshHeart()) } catch {}
const buildMs = Date.now() - buildT0
const seaByKey = new Map(seaRuntime.map((s) => [s.sea, s]))

/* ------------------------------ 6. 预热 + 跑题 ------------------------------ */
const SEARCH_LOG = join(HOME, '.dsh', 'consciousness-search-log.jsonl')
function readRows(file) {
  try {
    if (!existsSync(file)) return []
    return readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
  } catch { return [] }
}
let warmupMs = 0
try {
  const t = Date.now()
  const firstSea = seaRuntime[0] && seaRuntime[0].sea
  if (firstSea) await T.searchTool.execute({ query: '预热不存在的查询', sea: firstSea, limit: 3, review: false }, EXEC)
  warmupMs = Date.now() - t
} catch {}

const rows = []
const emptyGoldMissing = []
for (const q of world.questions) {
  const rt = seaByKey.get(q.sea)
  if (!rt) throw new Error('缺海运行时：' + q.sea)
  const goldUnits = q.goldUnits.map(String)
  const goldInPool = goldUnits.length > 0 && goldUnits.every((u) => rt.keyToId.has(u))
  // 分类名用于报告/聚合（LoCoMo: multi-hop/temporal/open-domain/single-hop；LME: question_type）
  const qq = { ...q, goldInPool, category: q.categoryName || q.type || String(q.category), categoryId: q.category, isAbs: q.isAbs === true || goldUnits.length === 0 }
  if (!goldInPool) emptyGoldMissing.push({ key: q.key, missing: goldUnits.filter((u) => !rt.keyToId.has(u)) })
  const logRowsBefore = readRows(SEARCH_LOG).length
  const t0 = performance.now()
  let r = null
  let err = null
  try {
    r = await T.searchTool.execute({ query: q.query, sea: q.sea, limit: LIMIT, review: false }, EXEC)
  } catch (e) { err = String(e && e.message || e) }
  const ms = performance.now() - t0
  const log = String((r && r.log) || '')
  const displayed = [...log.matchAll(/· #(\d+)/g)].map((m) => Number(m[1]))
  const topIds = displayed.slice(0, LIMIT)
  const newRows = readRows(SEARCH_LOG).slice(logRowsBefore).filter((x) => x && x.k === 's' && x.sea === q.sea)
  const logRow = newRows[newRows.length - 1] || null
  const rowTopIds = logRow && Array.isArray(logRow.top) ? logRow.top.map((x) => Number(x.id)).filter(Number.isFinite) : []
  const rowTopKeys = rowTopIds.map((id) => rt.idToKey.get(id)).filter(Boolean)
  const score = scoreQuestion(qq, topIds, { idToKey: rt.idToKey, keyToDia: rt.keyToDia, ks: KS })
  const ap = String((r && r.ap) || (logRow && logRow.ap) || '')
  const apWhy = String((r && r.apWhy) || (logRow && logRow.apWhy) || '')
  const refuseOrHold = ap === 'hold' || ap === 'ask' || (r && r.ok === false)
  const rec = {
    ...score,
    categoryId: q.category,
    ability: q.ability || null,
    query: q.query,
    sea: q.sea,
    goldUnits,
    ...(q.goldDiaIds ? { goldDiaIds: q.goldDiaIds } : {}),
    topIds,
    topKeys: score.topKeys,
    rowTopKeys: rowTopKeys.slice(0, 10),
    ap, apWhy,
    refuseOrHold,
    ok: !!(r && r.ok),
    error: err,
    ms: Math.round(ms * 1000) / 1000,
    log: (score.metrics['hit@5'] === 1 ? log.slice(0, 500) : log.slice(0, 3000)),
  }
  rows.push(rec)
}
const queryT0 = Date.now()
const totalQueryMs = rows.reduce((a, r) => a + r.ms, 0)
const searchMsSorted = rows.map((r) => r.ms).sort((a, b) => a - b)
const searchPerf = {
  n: rows.length,
  mean: Math.round((totalQueryMs / Math.max(1, rows.length)) * 1000) / 1000,
  p50: Math.round(percentile(searchMsSorted, 0.5) * 1000) / 1000,
  p95: Math.round(percentile(searchMsSorted, 0.95) * 1000) / 1000,
  max: Math.round((searchMsSorted[searchMsSorted.length - 1] || 0) * 1000) / 1000,
  min: Math.round((searchMsSorted[0] || 0) * 1000) / 1000,
}

/* ------------------------------ 7. 汇总 ------------------------------ */
const rowsScored = rows.map((r) => ({ ...r, category: r.category, group: r.group }))
const overall = aggregate(rowsScored, KS)
const byCategory = aggregateBy(rowsScored, (r) => r.category, KS)
const byType = DATASET === 'lme' ? aggregateBy(rowsScored, (r) => r.category, KS) : null
const byAbility = DATASET === 'lme' ? aggregateBy(rowsScored, (r) => r.ability || r.category, KS) : null
// 端到端 ingest+retrieval 口径：gold 缺失题也放回分母（缺卡记 0）；与预注册主口径（in-pool）并列，不替代
const hasMissingGold = rowsScored.some((r) => !r.isAbs && !r.goldInPool)
const overallAllNonAbs = aggregate(rowsScored, KS, { includeMissing: true })
const byCategoryAllNonAbs = aggregateBy(rowsScored, (r) => r.category, KS, { includeMissing: true })
const absRows = rowsScored.filter((r) => r.isAbs)
const absSummary = absRows.length
  ? {
      n: absRows.length,
      empty_n: absRows.filter((r) => r.empty).length,
      empty_rate: absRows.filter((r) => r.empty).length / absRows.length,
      any_gold_top5_n: absRows.filter((r) => r.metrics['hit@5'] === 1).length,
      any_gold_top5_rate: absRows.filter((r) => r.metrics['hit@5'] === 1).length / absRows.length,
      refuse_or_hold_n: absRows.filter((r) => r.refuseOrHold).length,
      note: '拒答题（_abs）没有"答案轮次"；检索-only 只观测空结果/拒答/是否翻到相关会话，不当答对率。',
    }
  : null

/* ------------------------------ 8. live 快照（跑后） + 收尾 ------------------------------ */
const liveAfter = snapshotLive()
const liveDiff = diffSnap(liveBefore, liveAfter)
// live 全局运行文件（audit/heart/inject/pick-log/...）会被同机其它 live 会话并发写；
// 判"本基准有没有越界"看两条：① 4 个 live 海的 data.json 是否变了；② 变了的全局文件里有没有本基准的标记。
const LIVE_MARKERS = ['bench-public', '[lme ', '[locomo ', 'gpt4_', 'sharegpt_', 'ultrachat_']
const liveGlobalMarkers = []
for (const name of [...liveDiff.diff.globalChanged, ...liveDiff.diff.globalAdded]) {
  try {
    const txt = readFileSync(join(DSH_DIR, name), 'utf8')
    for (const m of LIVE_MARKERS) if (txt.includes(m)) { liveGlobalMarkers.push({ file: name, marker: m }); break }
  } catch {}
}
const liveSeasUnchanged = !liveDiff.diff.seasChanged.length && !liveDiff.diff.seasAdded.length && !liveDiff.diff.seasRemoved.length
const liveGlobalUnchanged = !liveDiff.diff.globalChanged.length && !liveDiff.diff.globalAdded.length && !liveDiff.diff.globalRemoved.length
const liveOurLeak = !liveSeasUnchanged || liveGlobalMarkers.length > 0
const totalWallMs = Date.now() - T0
clearInterval(rssTimer)
let resourceMaxRSSMB = 0
try { resourceMaxRSSMB = Math.round((process.resourceUsage().maxRSS || 0) / 1024) } catch {}
const rssPeakMB = Math.max(Math.round(rssPeak / 1048576), resourceMaxRSSMB || 0)

const resultDigest = sha256Hex(JSON.stringify({
  subset: subset.selection.hash,
  rows: rows.map((r) => ({ id: r.id, topIds: r.topIds, topKeys: r.topKeys, ap: r.ap, empty: r.empty })),
}))
const metricsDigest = sha256Hex(JSON.stringify({ overall, byCategory, byType, byAbility, absSummary }))

const targetMap = DATASET === 'locomo'
  ? { metric: 'evidence_recall@5', target: 0.70, note: 'G1 §6 E1：LoCoMo 200 题 ≥70%' }
  : { metric: 'evidence_recall@5', target: 0.75, note: 'G1 §6 E1：LME-S 100 题 ≥75%（主分母为非 _abs）' }
const targetActual = overall.recall[`recall@5`] ?? null

const out = {
  tool: 'bench-public',
  version: '1',
  mode: 'retrieval',
  dataset: DATASET,
  generatedAt: new Date().toISOString(),
  run: { tag: TAG, n: subset.questions.length, nRequested: N, seed: SEED, limit: LIMIT, ks: KS, ingest: INGEST, absOnly: ABS_ONLY, dataDir: DATA_DIR },
  preregistration: 'docs/公开基准-预注册-20261228.md',
  meta: {
    ...subset.meta,
    env: { ...ENV_FIXED },
    engine: {
      searchTool: 'lib/tools.js memory_search（默认路径；H1 起普通问句在 points>=10（默认，C2_FUSE_MINPTS）时接 fusion-search）',
      fuseMinPts: Number(process.env.C2_FUSE_MINPTS || 10),
      ghostSkipNonCJK: true,
      ghostSkipStrong: true,
      dupKeepCrossDateSession: true,
      addTool: 'lib/tools.js memory_add',
      noEmbed: true,
      paramsTuned: false,
      answerModeRun: false,
    },
    node: process.version,
    platform: process.platform,
  },
  isolation: selfProof,
  live: {
    unchanged: liveDiff.unchanged,
    seasUnchanged: liveSeasUnchanged,
    globalUnchanged: liveGlobalUnchanged,
    ourLeak: liveOurLeak,
    globalLeakMarkers: liveGlobalMarkers,
    globalChangedByOther: liveGlobalUnchanged ? [] : [...liveDiff.diff.globalChanged, ...liveDiff.diff.globalAdded, ...liveDiff.diff.globalRemoved],
    diff: liveDiff.diff,
    before: liveBefore,
    after: liveAfter,
    note: liveOurLeak
      ? '检出本基准标记/海变化：越界，必须停手排查'
      : liveDiff.unchanged
        ? '4 个 live 海 data.json + ~/.dsh/consciousness* 全局文件均未变'
        : '4 个 live 海 data.json 未变；~/.dsh/consciousness* 全局运行文件被同机其它 live 会话并发写（变了的文件里无本基准标记）',
  },
  subset: {
    name: subset.name,
    seed: subset.seed,
    hash: subset.selection.hash,
    file: subsetFile,
    selection: subset.selection,
  },
  world: {
    seas: world.seas.length,
    cards: DATASET === 'lme' ? world.totals.cards : seaRuntime.reduce((a, s) => a + s.cards, 0),
    chars: DATASET === 'lme' ? world.totals.chars : seaRuntime.reduce((a, s) => a + s.cards, 0) && world.seas.reduce((a, s) => a + s.cards.reduce((b, c) => b + c.text.length, 0), 0),
    maxCardChars: DATASET === 'lme' ? world.totals.maxCardChars : Math.max(0, ...world.seas.flatMap((s) => s.cards.map((c) => c.text.length))),
    warnings: world.warnings || [],
  },
  build: {
    totalMs: buildMs,
    writeMs: seaRuntime.reduce((a, s) => a + s.writeMs, 0),
    patchMs: seaRuntime.reduce((a, s) => a + s.patchMs, 0),
    perSea: seaRuntime.map((s) => ({ sea: s.sea, cards: s.cards, cardsMapped: s.cardsMapped, writeMs: s.writeMs, patchMs: s.patchMs, buildMs: s.buildMs, searchPath: s.searchPath, missingCards: s.missingCards.length })),
    failures: buildFailures,
    missingCards: seaRuntime.flatMap((s) => s.missingCards.map((k) => `${s.sea}/${k}`)),
    ingestNotes,
  },
  perf: {
    loadMs,
    buildMs,
    buildMetaMs: buildT0 - buildMetaT0,
    warmupMs,
    search: searchPerf,
    rssPeakMB,
    resourceMaxRSSMB,
    mem: { afterLoad: null, afterBuild: memNow(), afterQuery: memNow() },
    totalWallMs,
    totalQueryMs: Math.round(totalQueryMs * 1000) / 1000,
    queryLoopMs: Date.now() - queryT0,
  },
  summary: {
    overall,
    ...(hasMissingGold ? { overallAllNonAbs, byCategoryAllNonAbs } : {}),
    byCategory,
    ...(byType ? { byType } : {}),
    ...(byAbility ? { byAbility } : {}),
    abs: absSummary,
    goldMissing: { struct: world.questions.filter((q) => !q.goldInPool).map((q) => q.key), actual: emptyGoldMissing },
    target: { ...targetMap, actual: targetActual, met: targetActual != null ? targetActual >= targetMap.target : null },
  },
  digest: { resultDigest, metricsDigest, subsetHash: subset.selection.hash },
  rows,
}

const outFile = OUT ? resolve(OUT) : join(RESULTS_DIR, `${TAG}.json`)
try { mkdirSync(dirname(outFile), { recursive: true }); writeFileSync(outFile, JSON.stringify(out, null, 2), 'utf8') } catch (e) {
  console.error('[bench-public] 写结果失败：' + e.message)
}

/* ------------------------------ 9. 控制台摘要 ------------------------------ */
const pct = (v) => (typeof v === 'number' ? (v * 100).toFixed(1) + '%' : 'n/a')
console.log(`\n=== 公开基准 · 检索-only · ${subset.name}（${DATASET}，ingest=${INGEST}）===`)
console.log(`题数 ${rows.length}（可计分 ${overall.nScored}，_abs ${overall.nAbs}，gold 缺失 ${overall.nGoldMissing}）；limit=${LIMIT}；seed=${SEED}；子集指纹 ${subset.selection.hash.slice(0, 16)}…`)
console.log(`overall  evidence_recall@5=${pct(overall.recall['recall@5'])}  recall@10=${pct(overall.recall['recall@10'])}  hit@5=${pct(overall.recall['hit@5'])}  hit@10=${pct(overall.recall['hit@10'])}  all@5=${pct(overall.recall['all@5'])}  MRR=${overall.mrr.toFixed(3)}  top1=${pct(overall.top1_hit)}`)
if (hasMissingGold) console.log(`全题（缺卡记 0）  recall@5=${pct(overallAllNonAbs.recall['recall@5'])}  recall@10=${pct(overallAllNonAbs.recall['recall@10'])}  hit@5=${pct(overallAllNonAbs.recall['hit@5'])}  MRR=${overallAllNonAbs.mrr.toFixed(3)}（n=${overallAllNonAbs.nScored}）`)
if (Object.keys(overall.dia).length) console.log(`LoCoMo dia  evidence 覆盖：${Object.entries(overall.dia).map(([k, v]) => `${k}=${pct(v)}`).join('  ')}`)
console.log(`gold_in_pool=${pct(overall.gold_in_pool_rate)}  empty=${overall.empty_n}/${overall.n}（${pct(overall.empty_rate)}）  refuse/hold=${overall.refuse_or_hold_n}`)
for (const [cat, s] of Object.entries(byCategory)) {
  console.log(`  [${cat}] n=${s.n}（计分 ${s.nScored}） recall@5=${pct(s.recall['recall@5'])} recall@10=${pct(s.recall['recall@10'])} hit@5=${pct(s.recall['hit@5'])} MRR=${s.mrr.toFixed(3)} empty=${s.empty_n}`)
}
if (byAbility) for (const [ab, s] of Object.entries(byAbility)) console.log(`  <${ab}> n=${s.n}（计分 ${s.nScored}） recall@5=${pct(s.recall['recall@5'])} hit@5=${pct(s.recall['hit@5'])} MRR=${s.mrr.toFixed(3)}`)
if (absSummary) console.log(`  [_abs] n=${absSummary.n} empty=${absSummary.empty_n}（${pct(absSummary.empty_rate)}） any_gold_top5=${absSummary.any_gold_top5_n} refuse/hold=${absSummary.refuse_or_hold_n}`)
console.log(`目标（G1）：${targetMap.metric} ≥ ${pct(targetMap.target)}；本次 ${pct(targetActual)} → ${targetActual != null && targetActual >= targetMap.target ? '达标' : '未达标（照实报）'}`)
console.log(`性能：build=${buildMs}ms（write=${out.build.writeMs}ms patch=${out.build.patchMs}ms） search p50=${searchPerf.p50}ms p95=${searchPerf.p95}ms max=${searchPerf.max}ms warmup=${warmupMs}ms RSS峰值=${rssPeakMB}MB wall=${totalWallMs}ms`)
console.log(`写入/映射：卡 ${out.world.cards}；失败 ${buildFailures.length}；缺失卡 ${out.build.missingCards.length}；海 ${world.seas.length}`)
console.log(`写闸记录：写前近重复闸(未落卡) ${ingestNotes.dupGate.length}；写后近重复提醒 ${ingestNotes.nearDupWarn.length}；60s 重试闸 ${ingestNotes.deduped60.length}；合并 ${ingestNotes.merged.length}`)
console.log(`live 前后：${liveOurLeak ? '⚠ 检出本基准标记/海变化：' + JSON.stringify(liveDiff.diff) : liveDiff.unchanged ? '4 海 + 全局文件未变' : '4 海未变；全局运行文件被其它 live 会话并发写（无本基准标记）：' + JSON.stringify([...liveDiff.diff.globalChanged, ...liveDiff.diff.globalAdded, ...liveDiff.diff.globalRemoved])}`)
console.log(`结果：${outFile}`)
console.log(`子集留档：${subsetFile}`)
console.log(`确定性指纹：result=${resultDigest.slice(0, 16)}… metrics=${metricsDigest.slice(0, 16)}…`)

if (!KEEP) { try { rmSync(BASE, { recursive: true, force: true }) } catch {} }
process.exit(0)
