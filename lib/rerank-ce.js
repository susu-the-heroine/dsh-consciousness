/**
 * 交叉编码器重排（2026-11-27）。
 *
 * 为什么不塞进 fuse()：fusion 是同步函数，ONNX 推理是异步的。
 * 所以放在检索出口做「二次重排」：拿最终次序的候选，让重排器重新打分，
 * 再按 blend 权重和原序混合（0.4 是实测最优点）。
 *
 * 模型：assets/embed/ce_t2_int8.onnx（22.8 MB，从零训 + 蒸馏老师 bge-large 的软分）。
 * 口径：训练时 [CLS] 问句 [SEP] 填到 48 位，[CLS] 记忆 [SEP] 填到 160 位，总长 208。
 */
import { readFileSync, existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {SEAS_DIR, fileUrl } from './paths.js'

const MAXQ = 48
const MAXD = 160
// 2026-11-27 实测：这个 22.4M 重排器的技能是负的——把 base 改成缓降之后
// （旧 base 用 1/(i+1)，重排器在数学上根本翻不动名次，等于没装），
// 权重 0.2→0.6 让 top1 从 88.0 一路掉到 69.0。所以默认关掉，等训出真有效的再开。
const CE_W = Number(process.env.CE_RERANK_W || 0)

let _sess = null
let _ort = null
let _tok = null
let _mapCache = new Map()

function modelDir() {
  const here = fileURLToPath(new URL('.', import.meta.url))
  return join(here, '..', 'assets', 'embed')
}

function modelPath() {
  return join(modelDir(), 'ce_t2_int8.onnx')
}

function modelPathB() {
  return join(modelDir(), 'ce_t2b_int8.onnx')
}

/** 第二路重排器（可选）。两路分数各自归一再平均，尺子不一样不能直接加。 */
const CE_B_W = Math.max(0, Number(process.env.CE_RERANK_BW || 0.5))
let _sessB

async function getSessB() {
  if (_sessB) return _sessB
  const p = modelPathB()
  if (!existsSync(p)) return null
  const ort = await getOrt()
  if (!ort) return null
  _sessB = await ort.InferenceSession.create(p)
  return _sessB
}

function minmax(a) {
  let lo = Infinity, hi = -Infinity
  for (const v of a) { if (v < lo) lo = v; if (v > hi) hi = v }
  const d = hi - lo
  if (!(d > 1e-9)) return a.map(() => 0.5)
  return a.map((v) => (v - lo) / d)
}


async function getOrt() {
  if (_ort) return _ort
  // 先走包里自带的那份（和 embed-onnx 同一个位置），没有再退回裸包名
  try {
    const p = join(modelDir(), 'native', 'onnxruntime-node', 'dist', 'index.js')
    if (existsSync(p)) {
      _ort = await import(fileUrl(p))
      return _ort
    }
  } catch {}
  try { _ort = await import('onnxruntime-node') } catch { _ort = null }
  return _ort
}

async function getSess() {
  if (_sess) return _sess
  const ort = await getOrt()
  if (!ort) return null
  const p = modelPath()
  if (!existsSync(p)) return null
  _sess = await ort.InferenceSession.create(p)
  return _sess
}

async function getTok() {
  if (_tok) return _tok
  const m = await import('./embed-onnx.js')
  _tok = m
  return _tok
}

function seaTexts(sea) {
  // 2026-12-04 审计：这里原来自己拼 homedir() 的路径（第十一处绕过 paths）——测试改家目录时它照样读真库。
  const p = join(SEAS_DIR, String(sea || 'main'), 'data.json')
  try {
    const st = statSync(p)
    const c = _mapCache.get(p)
    if (c && c.mtime === st.mtimeMs) return c.map
    const d = JSON.parse(readFileSync(p, 'utf8'))
    const map = new Map()
    for (const pt of d.points || []) {
      const t = (String(pt.title || '') + '。' + String(pt.text || '')).slice(0, 400)
      map.set(Number(pt.id), t)
    }
    if (_mapCache.size > 6) _mapCache.clear()
    _mapCache.set(p, { mtime: st.mtimeMs, map })
    return map
  } catch {
    return null
  }
}

/** 给 (query, [text]) 打分，返回同序的分数数组 */
export async function scoreBatch(query, texts) {
  const sess = await getSess()
  if (!sess) return null
  const T = await getTok()
  // 2026-12-04 审计：这里要的是 **BERT 式分词**（`tokenize`：加 [CLS]/[SEP]、按词表切）。
  // 可 2026-12 那轮清理把 embed-onnx 里的 BERT 分词删了，现在那边只剩自研 BPE 的 `encode`
  // （固定 96 位、没有 [CLS]/[SEP]）——形状和这个 CE 模型训练时用的完全不是一套。
  // 所以这里拿不到 `tokenize` 时**必须**返回 null，让重排整层跳过；
  // 硬塞 `encode` 的 id 进去，等于拿两种语言的词表喂同一个模型，分数是噪音。
  // 现状：这条重排默认关（CE_RERANK_W=0），而且 11-27 实测它会把 top1 从 88 掉到 69。
  // 真要重新启用，得先按 BPE 分词重训这个 CE，或者把 BERT 分词单独做回来。
  const enc = T.tokenize || null
  if (!enc) return null
  const q0 = [1].concat(enc(String(query || '')).slice(0, MAXQ - 2)).concat([2])
  const rows = []
  for (const t of texts) {
    const d0 = [1].concat(enc(String(t || '')).slice(0, MAXD - 2)).concat([2])
    const q = q0.concat(new Array(Math.max(0, MAXQ - q0.length)).fill(0))
    const d = d0.concat(new Array(Math.max(0, MAXD - d0.length)).fill(0))
    rows.push(q.concat(d))
  }
  const n = rows.length
  const flat = new BigInt64Array(n * (MAXQ + MAXD))
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < MAXQ + MAXD; j++) flat[i * (MAXQ + MAXD) + j] = BigInt(rows[i][j] | 0)
  }
  const feeds = { input_ids: new _ort.Tensor('int64', flat, [n, MAXQ + MAXD]) }
  const out = await sess.run(feeds)
  const key = Object.keys(out)[0]
  const a = Array.from(out[key].data, Number)

  // 第二路（可选）：两路归一后加权平均
  let b = null
  if (CE_B_W > 0) {
    try {
      const sessB = await getSessB()
      if (sessB) {
        const outB = await sessB.run(feeds)
        const kB = Object.keys(outB)[0]
        b = Array.from(outB[kB].data, Number)
      }
    } catch { b = null }
  }
  if (!b) return a
  const na = minmax(a), nb = minmax(b)
  const wa = 1 - CE_B_W
  return na.map((v, i) => wa * v + CE_B_W * nb[i])
}

/** 给候选算向量余弦。拿不到就返回 null（不影响主流程） */
async function vecScores(sea, query, ids) {
  try {
    const V = await import('./vectors.js')
    const E = await import('./embed-onnx.js')
    const m = V.loadVectors(sea)
    if (!m || !m.size) return null
    const q = await E.embedLocal(String(query || ''))
    if (!q) return null
    const out = []
    for (const id of ids) {
      const v = m.get(id)
      if (!v) return null
      let s = 0
      for (let i = 0; i < q.length; i++) s += q[i] * v[i]
      out.push(s)
    }
    return out
  } catch {
    return null
  }
}

/** 把 log 里以「· #id」开头的行按混合分重排；失败就原样返回 */
export async function rerankLog(sea, query, log, w = CE_W) {
  try {
    if (!(w > 0)) return log
    const lines = String(log || '').split('\n')
    const idx = []
    const ids = []
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^· #(\d+)/)
      if (m) { idx.push(i); ids.push(Number(m[1])) }
    }
    if (ids.length < 3 || ids.length > 60) return log
    // CE_RERANK_N：只在前 N 条里重排，后面的保持原序。默认 8。
    // 实测前 5 / 前 8 / 全量在 T2 上四个指标完全一样，但前 8 的耗时只有全量的四成。
    const _nRaw = Number(process.env.CE_RERANK_N || 8) || 8
    const N = _nRaw > 0 ? Math.max(3, Math.min(ids.length, _nRaw)) : ids.length
    const headIds = ids.slice(0, N)
    const map = seaTexts(sea)
    if (!map) return log
    const texts = headIds.map((id) => map.get(id) || '')
    if (texts.some((t) => !t)) return log
    // 2026-11-27：库类型门。实测重排在记忆库上帮倒忙（3037 条库 top20 86.2→82.0），
    // 而且慢（853ms）。记忆库条目短，拿平均长度当闸门：短条目库直接不重排。
    const avgLen = texts.reduce((a, t) => a + t.length, 0) / texts.length
    const minLen = Number(process.env.CE_RERANK_MINLEN) || 120
    if (avgLen < minLen) return log
    const sc = await scoreBatch(query, texts)
    if (!sc) return log
    const mx = Math.max(...sc)
    const mn = Math.min(...sc)
    const span = mx - mn > 1e-6 ? mx - mn : 1
    // 2026-11-27 修：原来 base 用 1/(i+1)，第 6 名只有 0.167，权重 0.3 的重排器
    // 数学上永远翻不上来（最多补 0.3，要翻得补 0.58），等于白装。
    // 改成缓降的线性先验：第 1 名 1.0，最后一名 0.4，给重排器留出真正的发言权。
    const base = headIds.map((_x, i) => 1 - 0.6 * (i / Math.max(1, N - 1)))
    const bmx = base[0]
    // 第三个信号：向量余弦（可选）。权重 CE_VEC_W，拿不到就退化成两路混合。
    const vw = Math.max(0, Math.min(0.6, Number(process.env.CE_VEC_W) || 0))
    let vs = vw > 0 ? await vecScores(sea, query, headIds) : null
    let vnorm = null
    if (vs) {
      const vmx = Math.max(...vs)
      const vmn = Math.min(...vs)
      const vspan = vmx - vmn > 1e-6 ? vmx - vmn : 1
      vnorm = vs.map((x) => (x - vmn) / vspan)
    }
    const wCE = vnorm ? Math.max(0, w * (1 - vw)) : w
    const mixed = headIds.map((_x, i) => (1 - wCE - (vnorm ? vw : 0)) * (base[i] / bmx)
      + wCE * ((sc[i] - mn) / span)
      + (vnorm ? vw * vnorm[i] : 0))
    const order = headIds.map((_x, i) => i).sort((a, b) => mixed[b] - mixed[a])
    const sorted = order.map((i) => lines[idx[i]])
    for (let k = 0; k < order.length; k++) lines[idx[k]] = sorted[k]
    return lines.join('\n')
  } catch {
    return log
  }
}
