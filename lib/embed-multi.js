import { fileUrl } from './paths.js'
/**
 * 多模型向量（八路名次合并用）
 * ==============================
 * 2026-12-02：把「两路名次合并」扩到 N 路。
 *
 * 配置：环境变量 C2_FUSE_MODELS="文件@长度@权重,文件@长度@权重,..."
 *   文件相对 assets/embed/，也可写绝对路径；长度是喂给模型的 token 数；
 *   权重参与名次加权（离线调出来的是 3,3,1,1,1,1,1,1）。
 *
 * 只收自研模型。bge 一律不进——这条是硬规矩，代码里也不留口子。
 *
 * 存储形态：把每个模型对同一条文本的向量首尾拼成一个长向量，
 * 存一次、读一次，取用时按各段长度切开分别算余弦，再按名次合并。
 * 这样只要一份向量文件，不用八个。
 */
import { existsSync, readFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EMBED_DIR } from './embed-onnx.js'
import { encodeBertBatch } from './tok-bert.js'

let _ort = null
const _sess = new Map()

export function fuseSpecs() {
  const raw = String(process.env.C2_FUSE_MODELS || '').trim()
  if (!raw) return []
  const out = []
  for (const part of raw.split(',')) {
    const [f0, len0, w0] = part.trim().split('@')
    if (!f0) continue
    const file = isAbsolute(f0) ? f0 : join(EMBED_DIR, f0)
    out.push({ file, len: Number(len0) || 200, w: Number(w0) || 1 })
  }
  return out
}

async function getOrt() {
  if (_ort) return _ort
  const bundled = join(EMBED_DIR, 'native', 'onnxruntime-node', 'dist', 'index.js')
  try {
    if (existsSync(bundled)) {
      const m = await import(fileUrl(bundled))
      _ort = m.default || m
      return _ort
    }
  } catch { /* 落回系统包 */ }
  const m = await import('onnxruntime-node')
  _ort = m.default || m
  return _ort
}

async function getSess(file) {
  if (_sess.has(file)) return _sess.get(file)
  const ort = await getOrt()
  // 2026-12-02：每个会话只给 1 条线程。八个会话一起跑时，
  // 每个都开满线程会互相抢，实测比单线程还慢（2.7 秒 → 目标 400ms 内）。
  const s = await ort.InferenceSession.create(file, {
    executionProviders: ['cpu'],
    enableCpuMemArena: false,
    enableMemPattern: false,
    intraOpNumThreads: 1,
    interOpNumThreads: 1,
  })
  _sess.set(file, s)
  return s
}

/** worker 池：一个模型一个线程，八个才真并行。 */
let _pool = null
let _poolKey = ''
// 2026-12-04 审计：原来换配置（C2_FUSE_MODELS 变了）时直接 `_pool = 新池`，
// **旧 worker 线程没人 terminate**——测试里改几次配置就多几组线程在后台空转。
let _poolWorkers = []
function _killPool() {
  for (const w of _poolWorkers) { try { w.terminate() } catch {} }
  _poolWorkers = []
  _pool = null
  _poolKey = ''
}
async function getPool(usable) {
  const key = usable.map((s) => s.file + '@' + s.len).join('|')
  if (_pool && _poolKey === key) return _pool
  _killPool()
  try {
    const { Worker } = await import('node:worker_threads')
    const workerFile = fileURLToPath(new URL('./embed-worker.mjs', import.meta.url))
    const ws = usable.map((s) => {
      const base = s.file.replace(/\\/g, '/').split('/').pop()
      const w = new Worker(workerFile, { workerData: { model: base, len: s.len } })
      w._seq = 0
      w._wait = new Map()
      w.on('message', (m) => {
        if (m && m.ready) return
        const cb = w._wait.get(m.id)
        if (cb) {
          w._wait.delete(m.id)
          cb(m.err ? Promise.reject(new Error(m.err)) : m.vec)
        }
      })
      return w
    })
    await Promise.all(ws.map((w) => new Promise((r) => w.once('message', r))))
    _poolWorkers = ws
    // 进程推不出去，是因为这些线程没 unref——池子是常驻的，unref 掉，不挡脚本退出
    for (const w of ws) { try { w.unref && w.unref() } catch {} }
    _pool = ws.map((w) => ({
      run(text) {
        return new Promise((resolve, reject) => {
          const id = ++w._seq
          w._wait.set(id, (v) => (v instanceof Promise ? v.then(resolve, reject) : resolve(v)))
          w.postMessage({ id, text })
        })
      },
    }))
    _poolKey = key
    return _pool
  } catch (e) {
    console.error('[识海] worker 池起不来，退回同进程：' + ((e && e.message) || e))
    _pool = null
    return null
  }
}

/** 一条文本的向量，返回 Float32Array（已 L2 归一化） */
async function one(sess, ort, text, len) {
  // 这两个模型的注意力在导出时把长度写死了（legacy 导出器对 MultiheadAttention
  // 的动态轴处理有问题），所以这里必须严格喂 len 个 token，多退少补。
  // 另外导出时 dummy 是 batch=2，图里的 batch 也写死了，必须喂两行、取第一行。
  const enc = encodeBertBatch([String(text || '')], len)
  const ids = new BigInt64Array(len * 2)
  for (let i = 0; i < len; i++) {
    const v = BigInt(i < enc.ids.length ? enc.ids[i] : 0)
    ids[i] = v
    ids[len + i] = v
  }
  const t = new ort.Tensor('int64', ids, [2, len])
  const out = await sess.run({ input_ids: t })
  const o = out[Object.keys(out)[0]]
  const d = o.dims[o.dims.length - 1]
  const v = new Float32Array(d)
  let n = 0
  for (let i = 0; i < d; i++) {
    const x = Number(o.data[i])
    v[i] = x
    n += x * x
  }
  n = Math.sqrt(n) || 1
  for (let i = 0; i < d; i++) v[i] = v[i] / n
  return v
}

/** 所有配置模型对同一批文本的拼接向量；返回 { dims, weights, vecs } */
export async function embedConcat(texts) {
  const specs = fuseSpecs()
  const list = (texts || []).map((x) => String(x || ''))
  if (!specs.length || !list.length) return null
  const ort = await getOrt()
  // 2026-12-02 深夜：八个模型并行编码。串行时单条 2770ms，目标 400ms 内。
  const usable = specs.filter((sp) => {
    if (!existsSync(sp.file)) {
      console.error('[识海] 融合模型缺失：' + sp.file + '　→ 这一路跳过。')
      return false
    }
    return true
  })
  if (!usable.length) return null
  // 2026-12-03：八个模型真并行——每个模型一个 worker 线程。
  // 同进程里 Promise.all 并不并行（ORT 调用把主线程占住），实测八模 600ms；
  // 拆到 worker 后 199ms。设 C2_FUSE_WORKERS=0 可退回同进程（调试用）。
  const useWorkers = String(process.env.C2_FUSE_WORKERS || '1') !== '0'
  if (useWorkers) {
    const pool = await getPool(usable)
    if (pool) {
      // 批量也走池子：一条一条喂（每条八路并行），索引时 3371 条也就几分钟。
      const dimsW = []
      const rowsAll = [] // rowsAll[i] = [vecPerModel...]
      for (let i = 0; i < list.length; i++) {
        const cols = await Promise.all(pool.map((w) => w.run(list[i])))
        if (!dimsW.length) for (const c of cols) dimsW.push(c.length)
        rowsAll.push(cols)
      }
      const weightsW = usable.map((s) => s.w)
      const totalW = dimsW.reduce((a, b) => a + b, 0)
      const vecsW = []
      for (const cols of rowsAll) {
        const v = new Float32Array(totalW)
        let off = 0
        for (let b = 0; b < cols.length; b++) {
          v.set(cols[b], off)
          off += dimsW[b]
        }
        vecsW.push(v)
      }
      return { dims: dimsW, weights: weightsW, vecs: vecsW }
    }
  }
  const blocks = await Promise.all(
    usable.map(async (sp) => {
      const sess = await getSess(sp.file)
      return await Promise.all(list.map((t) => one(sess, ort, t, sp.len)))
    })
  )
  if (!blocks.length) return null
  const dims = blocks.map((b) => b[0].length)
  const weights = usable.map((s) => s.w)
  const total = dims.reduce((a, b) => a + b, 0)
  const vecs = []
  for (let i = 0; i < list.length; i++) {
    const v = new Float32Array(total)
    let off = 0
    for (let b = 0; b < blocks.length; b++) {
      v.set(blocks[b][i], off)
      off += dims[b]
    }
    vecs.push(v)
  }
  return { dims, weights, vecs }
}

/** 拼接向量按块切出来算余弦，返回每个模型的分数 Map 数组 */
export function splitScores(qv, docVec, dims) {
  const out = []
  let off = 0
  for (let b = 0; b < dims.length; b++) {
    const d = dims[b]
    let dot = 0
    let nq = 0
    let nd = 0
    for (let i = 0; i < d; i++) {
      const a = qv[off + i]
      const c = docVec[off + i]
      dot += a * c
      nq += a * a
      nd += c * c
    }
    out.push(dot / (Math.sqrt(nq * nd) + 1e-9))
    off += d
  }
  return out
}

/** 名次加权（RRF）：传入若干 Map(id → 分数)，返回合并后的 Map(id → 分) */
export function rrfMerge(scoreMaps, weights, K = 60) {
  const keys = new Set()
  for (const m of scoreMaps) for (const k of m.keys()) keys.add(k)
  const ranks = scoreMaps.map((m) => {
    const sorted = [...m.entries()].sort((a, b) => b[1] - a[1])
    const r = new Map()
    sorted.forEach(([id], i) => r.set(id, i))
    return r
  })
  const fused = new Map()
  for (const id of keys) {
    let s = 0
    for (let i = 0; i < ranks.length; i++) {
      const w = weights[i] || 1
      if (!w) continue
      const r = ranks[i].has(id) ? ranks[i].get(id) : 1e9
      s += w / (K + r)
    }
    fused.set(id, s)
  }
  return fused
}

export function fuseReady() {
  return fuseSpecs().length > 0
}
