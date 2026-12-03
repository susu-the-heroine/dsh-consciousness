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
let _tok = null

export function exists() {
  return existsSync(join(EMBED_DIR, modelFile()))
}

async function engine() {
  if (_ort) return _ort
  const p = join(EMBED_DIR, 'native', 'onnxruntime-node', 'dist', 'index.js')
  if (existsSync(p)) {
    const m = await import('file:///' + p.replace(/\\/g, '/'))
    if (m && m.InferenceSession) { _ort = m; return _ort }
  }
  const cands = [join(EMBED_DIR, 'ort.wasm.min.mjs'), join(EMBED_DIR, 'ort.min.mjs')]
  for (const c of cands) {
    if (!existsSync(c)) continue
    try { _ort = await import('file:///' + c.replace(/\\/g, '/')); break } catch {}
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
    _sess = ort.InferenceSession && ort.InferenceSession.create
      ? await ort.InferenceSession.create(readFileSync(f), { executionProviders: ['wasm'] })
      : await ort.InferenceSession.create(f, { executionProviders: ['cpu'] })
    return _sess
  })()
  return _sessP
}

/** 用插件里现成的 BERT 分词（和训练时那份词表一致） */
async function tokenizer() {
  if (_tok) return _tok
  const m = await import('file:///' + new URL('./tok-bert.js', import.meta.url).pathname.replace(/^\//, ''))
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
  const feeds = {
    input_ids: new Tensor('int64', BigInt64Array.from(pack.ids.map((x) => BigInt(x))), [pack.n, pack.len]),
  }
  // BERT 那版导出的模型要多一个 attention_mask；老模型没有这个输入，所以按名字判断，不写死
  const inNames = sess.inputNames || []
  if (inNames.includes('attention_mask') && pack.mask) {
    feeds.attention_mask = new Tensor('int64', BigInt64Array.from(pack.mask.map((x) => BigInt(x))), [pack.n, pack.len])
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
