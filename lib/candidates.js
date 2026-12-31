/**
 * 候选：两路合起来，把该看的记忆缩小到一两百条
 * ============================================
 *
 * 拆开量过：只靠全文索引能带回 93%（四道纯语义题永远进不来）；索引 ∪ 向量近邻是 100%。
 * 所以这个模块干一件事：给一句话，回一批编号。
 *
 * 规矩：
 *   - 只读不写；
 *   - 任何一路出错都不许让整体失败（另一路照样给）；
 *   - 候选太少就返回空数组，让上层的"整库扫"兜底。
 *
 * 2026-11-12 起，还没接进检索——先有零件、有自测，再接。
 */
import { createRequire } from 'node:module'
import { readFileSync, existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { ftsGrams } from './sqlite-mirror.js'
import { SEAS_DIR } from './paths.js'
import { audit } from './log.js'
import { gramsOf, expandQuery } from './text.js'

const require = createRequire(import.meta.url)

let _dbs = new Map()
function dbOf(sea) {
  if (_dbs.has(sea)) return _dbs.get(sea)
  let db = null
  try {
    const f = join(SEAS_DIR, sea, 'memory.db')
    if (existsSync(f)) db = new (require('node:sqlite').DatabaseSync)(f, { readOnly: true })
  } catch { db = null }
  _dbs.set(sea, db)
  return db
}

/** 全文那一路：两字/三字切片进 FTS */
// 2026-12-28（G14）：FTS5 缺失/表坏时不再静默退化成「纯向量候选」——每个海 audit 一次 + C2_TRACE 打一行。
// 背景：PATH 的 Node 22.14 `node:sqlite` 无 fts5，DSH 宿主 Node 24 有；静默会让候选从 80∪80 掉成纯向量 80。
const _ftsWarned = new Set()
function noteFtsProblem(sea, err) {
  const k = String(sea)
  if (_ftsWarned.has(k)) return
  _ftsWarned.add(k)
  const msg = String((err && err.message) || err || '').slice(0, 160)
  try { audit('fts-unavailable', { sea: k, err: msg }) } catch {}
  try { if (process.env.C2_TRACE === '1') console.error('[trace] fts-unavailable sea=' + k + ' err=' + msg) } catch {}
}
export function ftsCandidates(sea, query, n = 60) {
  try {
    const db = dbOf(sea)
    if (!db) return []
    const g = ftsGrams(query).split(' ').filter(Boolean).slice(0, 12)
    if (!g.length) return []
    const expr = g.map((x) => '"' + x + '"').join(' OR ')
    return db.prepare('SELECT rowid FROM points_fts WHERE points_fts MATCH ? LIMIT ?').all(expr, n).map((r) => Number(r.rowid))
  } catch (e) {
    noteFtsProblem(sea, e)
    return []
  }
}

/** 向量那一路：拿问句跟库里向量比，取最近的 n 条 */
// 2026-12-28（F1 50k 修复）：不再每问 parse / 遍历 vectors.json 里的 JS 数组。
// 一次读成扁平 Float32Array（N×512；50k≈98MiB），之后每问只做点积 + 取 top n；
// 缓存按 `loadVectors()` 的 map 身份失效——写库/补向量后 loadVectors 重读，矩阵跟着重建。
// 另：查询向量改走 `embedQuery`，跟 loadVectors 判定的 bag/dual 同一条路（旧版固定 embedLocal）。
let _matCache = { sea: '', map: null, ids: null, mat: null, dim: 0, n: 0 }

async function vecMatrixOf(sea, V) {
  let map = null
  try { map = V.loadVectors(sea) } catch { map = null }
  if (!map || !map.size) return null
  if (_matCache.sea === sea && _matCache.map === map && _matCache.mat) return _matCache
  try {
    let dim = 0
    for (const v of map.values()) { if (v && v.length) { dim = v.length; break } }
    if (!dim) return null
    const ids = new Int32Array(map.size)
    const mat = new Float32Array(map.size * dim)
    let k = 0
    for (const [id, v] of map) {
      if (!v || v.length !== dim) continue
      ids[k] = Number(id)
      mat.set(v, k * dim)
      k++
    }
    if (!k) return null
    _matCache = { sea, map, ids: ids.subarray(0, k), mat: mat.subarray(0, k * dim), dim, n: k }
    return _matCache
  } catch { return null }
}

export async function vectorCandidates(sea, query, n = 60) {
  try {
    const V = await import('./vectors.js')
    const m = await vecMatrixOf(sea, V)
    if (!m) return []
    // 跟库同一条嵌入路（bag/dual 由 loadVectors 识别）；失败再退回本地词袋
    let qv = null
    try { qv = await V.embedQuery(query, sea) } catch { qv = null }
    if (!qv || qv.length !== m.dim) {
      try { const E = await import('./embed-onnx.js'); qv = await E.embedLocal(query) } catch { qv = null }
    }
    if (!qv || qv.length !== m.dim) return []
    const qf = qv instanceof Float32Array ? qv : Float32Array.from(qv)
    const { ids, mat, dim, n: N } = m
    const scores = new Float32Array(N)
    for (let k = 0, off = 0; k < N; k++, off += dim) {
      let s = 0
      for (let i = 0; i < dim; i++) s += qf[i] * mat[off + i]
      scores[k] = s
    }
    const want = Math.max(1, Math.min(Number(n) || 60, N))
    if (want >= N) return Array.from(ids)
    const asc = scores.slice().sort()
    const thr = asc[N - want]
    const picked = []
    for (let k = 0; k < N && picked.length < want * 2; k++) if (scores[k] >= thr) picked.push([scores[k], ids[k]])
    picked.sort((a, b) => b[0] - a[0])
    return picked.slice(0, want).map((x) => x[1])
  } catch { return [] }
}

/** 两路合并去重；少于 min 条就返回空，让上层整库扫 */
export async function candidatesFor(sea, query, opts = {}) {
  const n = Number(opts.n) || 60
  const min = Number(opts.min) || 20
  const f = ftsCandidates(sea, query, n)
  const v = await vectorCandidates(sea, query, n)
  const set = new Set([...f, ...v])
  if (set.size < min) return []
  return [...set]
}

/* ==========================================================
 * T-P2-02（2026-12-31）：无向量 / 建库中的词面候选兜底
 * ==========================================================
 * 病根：50k 个人库没有向量（或后台只建了一部分）时，candidatesFor 的两路
 * （FTS + 向量）要么为空、要么只覆盖部分库 → 候选层失效 → 整库扫 11–14.6s；
 * 建库中只拿已建的部分向量当候选 → 候选不全，结果被多样性切成 12 条。
 *
 * 这里补一条只读的词面候选路：复用 getIndex 的倒排（标题+别名 / 正文的二元组），
 * 按 idf 加权挑 top n 候选；建完/向量齐了自动不再走（coldVectorState 判 warm）。
 * 只读：不写库、不写向量、不触发建库。回退：C2_VEC_COLD=0（或 C2_VECTOR_COLD=0）。
 */
const _flagOff = (v) => {
  const s = String(v == null ? '' : v).trim().toLowerCase()
  return s === '0' || s === 'off' || s === 'false' || s === 'no'
}

/** 向量层够不够用：不够（无向量/建库中/只建了一部分）就回词面候选。只读。 */
export async function coldVectorState(sea, data, opts = {}) {
  try {
    const raw = process.env.C2_VEC_COLD !== undefined
      ? process.env.C2_VEC_COLD
      : (process.env.C2_VECTOR_COLD !== undefined ? process.env.C2_VECTOR_COLD : process.env.C2_VEC_LEXFALLBACK)
    if (raw !== undefined && _flagOff(raw)) return { active: false, reason: 'disabled' }
    if (opts.personal === false) return { active: false, reason: 'foreign' }
    if (opts.timeOnly) return { active: false, reason: 'time-only' }
    const pts = ((data && data.points) || []).filter((p) => p && !p.dead && !p.archived).length
    const min = Math.max(1, Number(process.env.C2_VEC_COLD_MIN || 2000) || 2000)
    if (pts < min) return { active: false, reason: 'small', total: pts, min }
    let bin = 0
    try { const VX = await import('./vecidx.js'); bin = VX.binBytes(sea) } catch {}
    let buildState = ''
    let building = false
    try {
      const VB = await import('./vector-build.js')
      const st = VB.readBuildState(sea)
      buildState = st ? String(st.state || '') : ''
      building = !!VB.buildRunning(sea)
    } catch {}
    let dim = 512
    try { const MT = await import('./model-tag.js'); dim = Number(MT.MODEL_DIM) || 512 } catch {}
    // bin 每条 float32×dim；用字节数估「建了多少条」，比每问 parse 3MB 账本便宜。
    const haveEst = bin > 0 ? Math.floor(bin / (dim * 4)) : 0
    const cover = pts ? Math.min(1, haveEst / pts) : 0
    const coverMin = Math.min(1, Math.max(0, Number(process.env.C2_VEC_COLD_COVER ?? 0.9)))
    const base = {
      total: pts, bin_bytes: bin, have_est: haveEst, cover: Number(cover.toFixed(3)),
      cover_min: coverMin, build_state: buildState, building,
    }
    if (bin === 0) return { active: true, reason: 'no-vectors', ...base }
    if (building) return { active: true, reason: 'building', ...base }
    if (cover < coverMin) return { active: true, reason: 'partial', ...base }
    return { active: false, reason: 'warm', ...base }
  } catch {
    return { active: false, reason: 'error' }
  }
}

/**
 * 词面候选：从 getIndex 的倒排里挑 top n 个 id。
 * opts: { data, q?, n?, min? }；q 不传就用 gramsOf(expandQuery(query)) 现切。
 * 返回 { ids, via:'lex-cold', total, grams_hit, fts, idxMs, ms }。
 */
export async function lexicalCandidates(sea, query, opts = {}) {
  const t0 = Date.now()
  const data = opts.data
  const qs = String(query || '')
  const n = Math.max(1, Number(opts.n) || 250)
  const min = Math.max(1, Number(opts.min) || 20)
  let q = opts.q instanceof Set ? opts.q : gramsOf(qs, { single: qs.length <= 1 })
  if (!(opts.q instanceof Set)) {
    try { for (const w of expandQuery(qs)) for (const g of gramsOf(w, { single: true })) q.add(g) } catch {}
  }
  let idx = null
  let idxMs = 0
  try {
    const V = await import('./vectors.js')
    const t1 = Date.now()
    idx = V.getIndex(sea, data)
    idxMs = Date.now() - t1
  } catch { idx = null }
  if (!idx || !idx.post) return { ids: [], via: 'lex-cold', total: 0, grams_hit: 0, fts: 0, idxMs, ms: Date.now() - t0, error: 'no-index' }
  const N = Math.max(1, idx.N || 1)
  const scores = new Map()
  let gramsHit = 0
  for (const w of q) {
    const post = idx.post.get(w)
    if (!post || !post.length) continue
    gramsHit++
    const df = idx.df.get(w) || 1
    const idf = Math.log(1 + N / df)
    // 太常见的二元组（>40% 卡都含）只当弱证据，免得候选被泛词灌满
    const wgt = df > N * 0.4 ? idf * 0.35 : idf
    for (const id of post) {
      const g = idx.grams.get(id)
      const inT = !!(g && g.t && g.t.has(w))
      scores.set(id, (scores.get(id) || 0) + wgt * (inT ? 2.2 : 1))
    }
  }
  // 实体补充：问句里点了名（实体），该实体的卡直接进候选；人名比二元组更硬。
  try {
    for (const [ent, ids] of idx.entMap) {
      if (!ent || String(ent).length < 2 || !qs.includes(String(ent))) continue
      for (const id of ids) scores.set(id, (scores.get(id) || 0) + 4)
    }
  } catch {}
  // 候选太少（罕见词/全新说法）：再用标题+别名与正文整句兜一遍。只在候选不足 min 时跑。
  if (scores.size < min) {
    try {
      const terms = qs.split(/[\s,，、；;]+/).map((x) => x.trim()).filter((x) => x.length >= 2)
      if (qs.length >= 2) terms.push(qs)
      const seen = new Set()
      for (const p of (data && data.points) || []) {
        if (!p || p.dead || p.archived || seen.has(p.id)) continue
        const hayT = String(p.title || '') + ' ' + String(p.alias || '')
        let hit = 0
        for (const t of terms) if (hayT.includes(t)) hit += 3
        if (!hit && qs.length >= 2 && (hayT + ' ' + String(p.text || '')).includes(qs)) hit = 1
        if (hit) { seen.add(p.id); scores.set(p.id, (scores.get(p.id) || 0) + hit) }
      }
    } catch {}
  }
  const arr = [...scores.entries()].sort((a, b) => b[1] - a[1])
  let ids = arr.slice(0, n).map((x) => x[0])
  // FTS 那一路若可用，并进来（与 candidatesFor 的 FTS∪向量 口径一致；没有 FTS 就是空）
  let ftsN = 0
  try {
    const f = ftsCandidates(sea, qs, n)
    ftsN = f.length
    if (f.length) {
      const have = new Set(ids)
      for (const id of f) if (!have.has(id)) { ids.push(id); have.add(id) }
    }
  } catch {}
  // 只留还活着、在 data 里的卡
  const alive = new Set()
  for (const p of (data && data.points) || []) if (p && !p.dead && !p.archived) alive.add(Number(p.id))
  ids = ids.filter((id) => alive.has(Number(id)))
  return { ids, via: 'lex-cold', total: scores.size, grams_hit: gramsHit, fts: ftsN, idxMs, ms: Date.now() - t0 }
}

export function closeCandidates(sea) {
  // 2026-12-05：删海前要把这个海的只读库关掉——Windows 上句柄不关，目录删不掉，
  // 页面就会收到「还有别的窗口开着」的 409（其实是我们自己缓存的那条连接）。
  if (sea !== undefined && sea !== null) {
    const k = String(sea)
    const db = _dbs.get(k)
    try { db && db.close() } catch {}
    _dbs.delete(k)
    return
  }
  for (const [, db] of _dbs) { try { db && db.close() } catch {} }
  _dbs = new Map()
}
