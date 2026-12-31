/**
 * 向量 · 自研双塔版（1024→512 维，与现有存储同宽）
 * ================================================
 *
 * 跟 embed-onnx.js 并排存在，不默认加载；只有 model_dual.onnx 存在、
 * 并且上层显式选它时才用。老模型一个字节都不动。
 *
 * 差别：
 *   · 词表用 BERT 那套 21128（tok-bert.js），不是 xiaohai 的 1 万
 *   · 序列 200（老模型 96）
 *   · 输出已是 L2 归一化的 512 维（PCA 烘在模型里）
 *
 * 输入：input_ids [B, 200]，pad=0，[CLS]=1，[SEP]=2
 * 输出：vec [B, 512]
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { fileUrl } from './paths.js'

const HERE = dirname(fileURLToPath(import.meta.url))
export const EMBED_DIR = join(HERE, '..', 'assets', 'embed')
export const DIM = 512
export const MAX_LEN = Number((() => { try { const g = globalThis.process; return (g && g.env && g.env.C2_DUAL_LEN) || 200 } catch { return 200 } })())
const MODEL_FILE = 'model_dual.onnx'

/**
 * 换模型只换这一个开关：C2_DUAL_MODEL=model_dual_bert.onnx 就用 BERT 那版（768 维、mean pool、
 * 需要 attention_mask）。不设就是原来那个 512 维的，任何时候都能一键回去。
 */
function modelFile() {
  try {
    const g = globalThis.process
    const v = g && g.env ? String(g.env.C2_DUAL_MODEL || '').trim() : ''
    if (v) return v
  } catch {}
  return MODEL_FILE
}

let _sess = null
let _sessP = null
let _ort = null
let _native = false
let _tok = null

export function exists() {
  return existsSync(join(EMBED_DIR, modelFile()))
}

async function engine() {
  if (_ort) return _ort
  const p = join(EMBED_DIR, 'native', 'onnxruntime-node', 'dist', 'index.js')
  if (existsSync(p)) {
    const m = await import(fileUrl(p))
    if (m && m.InferenceSession) { _ort = m; _native = true; return _ort }
  }
  const cands = [join(EMBED_DIR, 'ort.wasm.min.mjs'), join(EMBED_DIR, 'ort.min.mjs')]
  for (const c of cands) {
    if (!existsSync(c)) continue
    try { _ort = await import(fileUrl(c)); break } catch {}
  }
  if (!_ort) throw new Error('加载推理引擎失败')
  return _ort
}

export async function session() {
  if (_sess) return _sess
  if (_sessP) return _sessP
  _sessP = (async () => {
    const ort = await engine()
    const f = join(EMBED_DIR, modelFile())
    if (!existsSync(f)) throw new Error('缺双塔模型：' + f)
    // 2026-12-04 审计：这里原来拿「有没有 create」当判据，可 native 和 wasm 都有 create——
    // 于是**native 引擎也被塞了 `executionProviders: ['wasm']`**，直接报
    // 「no available backend found. ERR: [wasm] backend not found」，双塔这条路整条废掉。
    // 跟 rerank-cross 一个写法：native 传路径 + cpu，wasm 传 Buffer + wasm。
    _sess = _native
      ? await ort.InferenceSession.create(f, { executionProviders: ['cpu'] })
      : await ort.InferenceSession.create(readFileSync(f), { executionProviders: ['wasm'] })
    return _sess
  })()
  try {
    return await _sessP
  } catch (e) {
    // 2026-12-04 审计：原来失败也把 `_sessP` 留着——下一次调用拿到的是同一个失败的 promise，
    // 这个模块就永久死了（模型后补进来也不认）。失败就清掉，下次重试。
    _sessP = null
    throw e
  }
}

/** 用插件里现成的 BERT 分词（和训练时那份词表一致） */
async function tokenizer() {
  if (_tok) return _tok
  const m = await import(new URL('./tok-bert.js', import.meta.url).href)
  _tok = m
  return _tok
}

/** 把一批文本编成 512 维向量 */
export async function embedBatch(texts) {
  const list = (texts || []).map((t) => String(t == null ? '' : t))
  if (!list.length) return []
  const sess = await session()
  const tb = await tokenizer()
  const pack = tb.encodeBertBatch(list, MAX_LEN)   // { ids, mask, len, n }
  const ort = await engine()
  const Tensor = ort.Tensor || (ort.default && ort.default.Tensor)
  // 2026-12-04 审计：`encodeBertBatch` 给的 len 是「这一批里最长的那句」，不是 MAX_LEN——
  // 而这个 onnx 的序列维是**写死的 200**，喂 [1, 12] 进去会在模型内部 Reshape 上炸
  // （实测：Non-zero status code returned while running Reshape node ... /base/blocks.0/att/Reshape）。
  // 所以自己补零到 MAX_LEN 再喂。
  const fixed = new BigInt64Array(pack.n * MAX_LEN)
  for (let i = 0; i < pack.n; i++) {
    for (let j = 0; j < pack.len && j < MAX_LEN; j++) fixed[i * MAX_LEN + j] = BigInt(pack.ids[i * pack.len + j])
  }
  const feeds = {
    input_ids: new Tensor('int64', fixed, [pack.n, MAX_LEN]),
  }
  // BERT 那版导出的模型要多一个 attention_mask；老模型没有这个输入，所以按名字判断，不写死
  const inNames = sess.inputNames || []
  if (inNames.includes('attention_mask') && pack.mask) {
    const mfixed = new BigInt64Array(pack.n * MAX_LEN)
    for (let i = 0; i < pack.n; i++) {
      for (let j = 0; j < pack.len && j < MAX_LEN; j++) mfixed[i * MAX_LEN + j] = BigInt(pack.mask[i * pack.len + j])
    }
    feeds.attention_mask = new Tensor('int64', mfixed, [pack.n, MAX_LEN])
  }
  const out = await sess.run(feeds)
  const name = sess.outputNames ? sess.outputNames[0] : Object.keys(out)[0]
  const data = out[name].data
  const dim = (out[name].dims && out[name].dims[1]) ? Number(out[name].dims[1]) : 512
  const res = []
  for (let i = 0; i < pack.n; i++) {
    res.push(Array.from(data.slice(i * dim, (i + 1) * dim)))
  }
  return res
}
