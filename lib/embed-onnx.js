/**
 * 向量 · 本地推理版（不依赖 Python）
 * =================================
 *
 * 现状（文件都在 assets/embed/，用户装完就有，不联网、不装 Python、不装 torch）：
 *
 *   model_shihai.onnx   20.5 MB  5.4M 参数  22 个算子  词袋+线性（Gather 10000×512 → 求和取均值 → 512×512 → L2）
 *                               —— MODEL_FILE 默认就是它，单条查向量走这条
 *   shihai_core.onnx    17.4 MB  18.1M 参数 608 个算子  4 层 512 的小 transformer，备用，默认不加载
 *   model_dual.onnx     98.9 MB  102.8M 参数 2648 个算子 25 层 LayerNorm 的双塔，建库/批量优先
 *
 * 上面第三份才是「双塔」；第一份不是 transformer，别把两个混着说成「4 层 int8 17.2 MB」。
 * 早先那份 22.9 MB 的 bge-small 已经拆干净了，见 docs/模型清单.md 的哈希表。
 *
 * 说清楚这个代价，别让人看一半就以为整个系统退了：
 *   · 26.1 → 13.0 说的是「单模型、纯语义、换说法」这一档的绝对分（138 条），
 *     只衡量向量这一层，不代表检索效果。
 *   · 检索主链路不靠它（lib/shihai-fuse.js 走字面+实体+结构的名次融合），
 *     向量只服务自动注入和图扩展。
 *   · 对外该报的是链路分：3371 档 89.5，不是那两个数。
 *
 * 输入：input_ids [B, 96]，pad=0（训练时 m = idx != 0）
 * 输出：vec [B, 512]，已 L2 归一化
 *
 * 与模型版必须逐句对得上：同一句话，这里算的向量跟 torch 算的余弦要 ≥0.999。
 * 对不上就是分词或池化错了，宁可报错也不许悄悄给出一套偏的向量。
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tokenize as tokenizeOwn } from './tok-xiaohai.js'
import { encodeBertBatch } from './tok-bert.js'

const HERE = dirname(fileURLToPath(import.meta.url))
export const EMBED_DIR = join(HERE, '..', 'assets', 'embed')
export const DIM = 512
const MAX_LEN = 96
const MODEL_FILE = 'model_shihai.onnx'

let _vocab = null
let _session = null
let _ort = null

// 给实验脚本用：拿到底层推理引擎去自己建 Tensor（池化方式要比对时用）
export function getOrt() { return _ort }

function loadVocab() {
  if (_vocab) return _vocab
  const f = join(EMBED_DIR, 'vocab.txt')
  if (!existsSync(f)) throw new Error('缺 vocab.txt：' + f)
  const lines = readFileSync(f, 'utf8').split(/\r?\n/)
  const m = new Map()
  lines.forEach((w, i) => {
    if (w !== '' || i === 0) m.set(w, i)
  })
  _vocab = m
  return m
}

const isCJK = (c) => {
  const code = c.codePointAt(0)
  return (
    (code >= 0x4e00 && code <= 0x9fff) ||
    (code >= 0x3400 && code <= 0x4dbf) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0x3040 && code <= 0x30ff) ||
    (code >= 0xac00 && code <= 0xd7af)
  )
}

/** BERT 的分词：中文按字切、英文按词再 WordPiece、标点单独成 token */
export function tokenize(text) {
  const vocab = loadVocab()
  const s = String(text || '').normalize('NFKC').toLowerCase()
  const basic = []
  let buf = ''
  const flush = () => {
    if (buf) { basic.push(buf); buf = '' }
  }
  for (const ch of s) {
    if (/\s/.test(ch)) { flush(); continue }
    if (isCJK(ch)) { flush(); basic.push(ch); continue }
    // 标点与符号单独成 token
    if (/[\u0021-\u002f\u003a-\u0040\u005b-\u0060\u007b-\u007e\u3000-\u303f\uff00-\uffef]/.test(ch)) {
      flush(); basic.push(ch); continue
    }
    buf += ch
  }
  flush()

  const ids = []
  for (const w of basic) {
    if (vocab.has(w)) { ids.push(vocab.get(w)); continue }
    if (isCJK(w) || [...w].length === 1) {
      const unk = vocab.get('[UNK]') ?? 100
      ids.push(vocab.get(w) ?? unk)
      continue
    }
    // WordPiece 贪心
    const chars = [...w]
    let start = 0
    let ok = true
    const pieces = []
    while (start < chars.length) {
      let end = chars.length
      let found = null
      while (start < end) {
        const sub = (start > 0 ? '##' : '') + chars.slice(start, end).join('')
        if (vocab.has(sub)) { found = sub; break }
        end--
      }
      if (!found) { ok = false; break }
      pieces.push(found)
      start = end
    }
    if (ok) for (const p of pieces) ids.push(vocab.get(p))
    else ids.push(vocab.get('[UNK]') ?? 100)
  }
  return ids
}

export function encode(text) {
  // 自研模型是 BPE 分词（词表 10000），没有 [CLS]/[SEP]，pad=0。
  // 长度固定 96，和导出 onnx 时一致——形状一变，ONNX 会直接报错。
  const ids = tokenizeOwn(String(text || ''))
  const out = new Array(MAX_LEN).fill(0)
  const n = Math.min(ids.length, MAX_LEN)
  for (let i = 0; i < n; i++) out[i] = ids[i]
  return { ids: out }
}

const _sessions = []
/** 融合用的外部会话缓存：同一路径只建一次，否则每批重建会把 CPU 转死。 */
const _fuseSess = new Map()
let _native = null
let _nativeTried = false

/** 原生推理：有就用，没有再退回 WASM。包里自带，不联网。 */
async function getNative() {
  if (_nativeTried) return _native
  _nativeTried = true
  try {
    const p = join(EMBED_DIR, 'native', 'onnxruntime-node', 'dist', 'index.js')
    if (!existsSync(p)) return (_native = null)
    const m = await import('file:///' + p.replace(/\\/g, '/'))
    if (!m || !m.InferenceSession) return (_native = null)
    _native = m
    return _native
  } catch {
    return (_native = null)
  }
}
let _rr = 0

export async function getSession(idx = 0) {
  const slot = Math.max(0, Math.min(1, Number(idx) || 0))
  if (_sessions[slot]) return _sessions[slot]
  // 可用 EMBED_MODEL 指定模型文件名（量 fp32 与量化差别时用）
  const modelPath = join(EMBED_DIR, process.env.EMBED_MODEL || MODEL_FILE)
  if (!existsSync(modelPath)) throw new Error('缺模型文件：' + modelPath)
  if (!_ort) {
    // 优先用 Node 专用入口；拿不到就退回通用入口
    // 只用 WASM 后端的那份入口：自带通用入口会去找 jsep 那一套，多带十几兆还用不上
    const cands = [join(EMBED_DIR, 'ort.wasm.min.mjs'), join(EMBED_DIR, 'ort.min.mjs')]
    let lastErr = null
    for (const c of cands) {
      if (!existsSync(c)) continue
      try {
        _ort = await import('file:///' + c.replace(/\\/g, '/'))
        break
      } catch (e) { lastErr = e }
    }
    if (!_ort) throw new Error('加载推理引擎失败：' + (lastErr ? lastErr.message : '文件不在'))
    // WASM 文件就在同目录
    // Node 里不要去 fetch file://（会 fetch failed），直接把 wasm 读成字节喂进去。
    // 2026-11-12 踩了三次：反斜杠路径 → 缺胶水 mjs → fetch file://。
    const wasmName = join(EMBED_DIR, 'ort-wasm-simd-threaded.wasm')
    if (!existsSync(wasmName)) throw new Error('缺 wasm：' + wasmName)
    try {
      _ort.env.wasm.wasmBinary = readFileSync(wasmName)
      _ort.env.wasm.numThreads = 1
      _ort.env.wasm.proxy = false
    } catch {}
  }
  // 网页版引擎把字符串当 URL 去 fetch，file:// 会 fetch failed——所以喂字节，不喂路径
  const modelBytes = readFileSync(modelPath)
  _sessions[slot] = await _ort.InferenceSession.create(modelBytes, { executionProviders: ['wasm'] })
  return _sessions[slot]
}

/** 一句话 → 512 维单位向量（模型自己做的 mean pool + L2 归一） */
export async function embedLocal(text) {
  const sess = await getSession(0)
  const { ids } = encode(text)
  const ort = _ort
  const feeds = {
    input_ids: new ort.Tensor('int64', BigInt64Array.from(ids.map((x) => BigInt(x))), [1, ids.length]),
  }
  const out = await sess.run(feeds)
  const key = Object.keys(out)[0]
  const t = out[key]
  const data = t.data
  const dim = DIM
  const v = new Array(dim)
  for (let i = 0; i < dim; i++) v[i] = Math.round(Number(data[i]) * 1e6) / 1e6
  return v
}

/**
 * 批量算向量：把多条文本 pad 成同一长度，一次推理。
 * 逐条跑 13 ms，批量跑能省掉大部分调度开销——2026-11-12 加，为了压三十万条。
 */
let _natSess = null
async function nativeBatch(ort, list) {
  if (!_natSess) _natSess = await ort.InferenceSession.create(join(EMBED_DIR, process.env.EMBED_MODEL || MODEL_FILE))
  const encs = list.map((x) => encode(x))
  const maxLen = Math.max(...encs.map((e) => e.ids.length), 1)
  const n = encs.length
  const ids = new BigInt64Array(n * maxLen)
  for (let r = 0; r < n; r++) {
    const e = encs[r]
    for (let i = 0; i < e.ids.length; i++) ids[r * maxLen + i] = BigInt(e.ids[i])
  }
  const out = await _natSess.run({
    input_ids: new ort.Tensor('int64', ids, [n, maxLen]),
  })
  const t = out[Object.keys(out)[0]]
  const dim = t.dims[t.dims.length - 1]
  const res = []
  // 自研模型的输出已经是 [n, 512] 且做过 L2 归一，直接按行取，不用再池化/归一
  for (let r = 0; r < n; r++) {
    const base = r * dim
    const v = new Array(dim)
    for (let i = 0; i < dim; i++) v[i] = Math.round(Number(t.data[base + i]) * 1e6) / 1e6
    res.push(v)
  }
  return res
}

/**
 * 2026-11-28：换引擎——bge-small 量化成 int8 只有 22.8 MB（自研那版 20.5 MB），
 * 单打 top1 86.5 对 76.0，差 10.5 个点。发布包只涨 2%。
 * 输出同样是 512 维，所以存储格式、余弦计算全不用改，只换「怎么算出来」。
 *
 * 三个必须对齐的地方（都验过）：
 *   1. 分词：WordPiece，lib/tok-bert.js，26/26 和官方 tokenizer 的 id 完全一致
 *   2. 输入：要三个（input_ids / attention_mask / token_type_ids），type_ids 全零
 *   3. 输出：last_hidden_state，取第 0 个 token（CLS）再 L2 归一
 */

/**
 * 自研双塔（2026-11-26 云端训）：1024 维按 PCA 烘成 512，输出已 L2 归一化。
 * 只要 assets/embed/model_dual.onnx 在，就优先用它；
 * 不在就退回原来的路——一个文件都不删、不改，随时能退。
 *   输入：input_ids [n, 200]（[CLS]=1 [SEP]=2，pad=0）
 *   输出：vec [n, 512]
 */
const DUAL_FILE = 'model_dual.onnx'
const DUAL_LEN = 200
let _dualSess = null
let _dualTried = false

async function dualReady(ort) {
  if (_dualTried) return _dualSess
  _dualTried = true
  try {
    const f = join(EMBED_DIR, DUAL_FILE)
    // 2026-11-30：硬指标第 4 条要求「加载失败显式告警」。
    // 以前这里缺文件就静默 return null，检索悄悄退回纯词面，用户只觉得「变笨了」查不出原因。
    // 现在只打一次清楚的警告，不抛错——检索还得能用，但不能让它悄悄降级。
    if (!existsSync(f)) {
      console.error('[识海] 双塔模型不在：' + f + '　→ 本次只用词面检索，语义分不参与。重装或补回该文件即可。')
      return null
    }
    _dualSess = await ort.InferenceSession.create(f, {
      executionProviders: ['cpu'],
      enableCpuMemArena: false,
      enableMemPattern: false,
    })
    return _dualSess
  } catch (e) {
    // 同上：加载失败必须说出来，别让人以为还带着语义在跑。
    console.error('[识海] 双塔模型加载失败：' + ((e && e.message) || e) + '　→ 本次只用词面检索。')
    if (process.env.C2_TRACE === '1') console.error('[dual-ready] ' + ((e && e.stack) || ''))
    _dualSess = null
    return null
  }
}

async function dualBatch(ort, list) {
  const sess = await dualReady(ort)
  if (!sess) return null
  const res = await runDualModel(ort, sess, list, DUAL_LEN)
  // 2026-11-29 他授权：把多个「我们自己训练」的双塔做向量级融合。
  // FUSE_MODELS="路径:长度[:权重],路径:长度[:权重]"；只收自研模型，bge 一律不进。
  const fus = (process.env.FUSE_MODELS || '').trim()
  if (fus && res) {
    let acc = null
    let wsum = 0
    for (const spec of fus.split(',')) {
      const [p0, len0, w0] = spec.trim().split('@')
      if (!p0) continue
      const fp = /^[A-Za-z]:[\\/]/.test(p0) || p0.startsWith('/') ? p0 : join(EMBED_DIR, p0)
      if (!existsSync(fp)) continue
      // 2026-11-29：原来每批都重建会话，CPU 空转到死；改成缓存。
      let s2 = _fuseSess.get(fp)
      if (!s2) {
      try {
        s2 = await ort.InferenceSession.create(fp, { executionProviders: ['cpu'], enableCpuMemArena: false, enableMemPattern: false })
        _fuseSess.set(fp, s2)
      } catch { continue }
      }
      const vv = await runDualModel(ort, s2, list, Number(len0) || DUAL_LEN)
      const w = Number(w0) || 1
      if (!acc) acc = new Array(res.length).fill(0).map(() => null)
      for (let r = 0; r < res.length; r++) {
        if (!acc[r]) acc[r] = new Float64Array(vv[r].length)
        for (let i = 0; i < vv[r].length; i++) acc[r][i] += w * vv[r][i]
      }
      wsum += w
    }
    if (acc && wsum > 0) {
      for (let r = 0; r < res.length; r++) {
        const v = new Array(res[r].length)
        let n2 = 0
        for (let i = 0; i < res[r].length; i++) { v[i] = acc[r][i] / wsum; n2 += v[i] * v[i] }
        n2 = Math.sqrt(n2) || 1
        for (let i = 0; i < v.length; i++) v[i] = v[i] / n2
        res[r] = v
      }
    }
  }
  return res
}

/** 用给定会话把一批文本算成向量（长度由模型自己定死）。 */
async function runDualModel(ort, sess, list, len) {
  const res = []
  const CH = 16
  const tb = await import('file:///' + new URL('./tok-bert.js', import.meta.url).pathname.replace(/^\//, ''))
  for (let s = 0; s < list.length; s += CH) {
    const chunk = list.slice(s, s + CH)
    const n = chunk.length
    const ids = new Array(n * len).fill(0)
    for (let r = 0; r < n; r++) {
      const one = tb.encodeBert(chunk[r], len)
      for (let i = 0; i < one.length && i < len; i++) ids[r * len + i] = one[i]
    }
    const t = new ort.Tensor('int64', BigInt64Array.from(ids.map((x) => BigInt(x))), [n, len])
    const out = await sess.run({ input_ids: t })
    const key = sess.outputNames[0]
    const o = out[key]
    const dim = o.dims[o.dims.length - 1]
    for (let r = 0; r < n; r++) {
      const base = r * dim
      const v = new Array(dim)
      for (let i = 0; i < dim; i++) v[i] = Number(o.data[base + i])
      res.push(v)
    }
  }
  return res
}





// 2026-11-30：第二个自研双塔（只给「两模型名次合并」用）。
// 为什么不做向量平均：实测平均会把两个模型对/错的方向抵掉，top1 掉 2 点。
// 名次合并才是对的融合方式（纯向量口径 37.0 → 39.0，天花板 48.0）。
const DUAL2_FILE = process.env.C2_DUAL2_FILE || 'model_dual2.onnx'
const DUAL2_LEN = Number(process.env.C2_DUAL2_LEN) || 384
let _dual2Sess = null
let _dual2Tried = false

async function dual2Ready(ort) {
  if (_dual2Tried) return _dual2Sess
  _dual2Tried = true
  try {
    const f = join(EMBED_DIR, DUAL2_FILE)
    if (!existsSync(f)) {
      // 第二模型是可选的：没有就只用第一路，但要说一声，别让人以为合并在跑。
      console.error('[识海] 第二个双塔不在：' + f + '　→ 只用单模型检索，名次合并未生效。')
      return null
    }
    _dual2Sess = await ort.InferenceSession.create(f, {
      executionProviders: ['cpu'],
      enableCpuMemArena: false,
      enableMemPattern: false,
    })
    return _dual2Sess
  } catch (e) {
    console.error('[识海] 第二个双塔加载失败：' + ((e && e.message) || e) + '　→ 只用单模型检索。')
    _dual2Sess = null
    return null
  }
}

async function dual2Batch(ort, list) {
  const sess = await dual2Ready(ort)
  if (!sess) return null
  return await runDualModel(ort, sess, list, DUAL2_LEN)
}

/** 第二路向量：给「两模型名次合并」用。拿不到就返回 null（不是空数组）。 */
export async function embedBatch2(texts) {
  const list = (texts || []).map((x) => String(x || ''))
  if (!list.length) return []
  if (String(process.env.C2_DUAL2 || '0') !== '1') return null
  const native = await getNative()
  if (!native) return null
  try {
    const du = await dual2Batch(native, list)
    if (du && du.length === list.length) return du
  } catch (e) {
    if (process.env.C2_TRACE === '1') console.error('[vec2] 抛错 ' + ((e && e.message) || e))
  }
  return null
}

export async function embedBatch(texts) {
  const list = (texts || []).map((x) => String(x || ''))
  if (!list.length) return []
  const native = await getNative()
  if (native) {
    try {
      const du = await dualBatch(native, list)
      if (du && du.length === list.length) {
        if (process.env.C2_TRACE === '1') console.error('[vec] dual 命中')
        return du
      }
      if (process.env.C2_TRACE === '1') console.error('[vec] dual 没给向量')
    } catch (e) {
      if (process.env.C2_TRACE === '1') console.error('[vec] dual 抛错 ' + ((e && e.message) || e))
    }
    try {
      const nat = await nativeBatch(native, list)
      if (nat && nat.length === list.length) return nat
    } catch {}
  }
  const sess = await getSession(0)
  const ort = _ort
  const encs = list.map((x) => encode(x))
  const maxLen = Math.max(...encs.map((e) => e.ids.length))
  const n = encs.length
  const ids = new BigInt64Array(n * maxLen).fill(0n)
  for (let r = 0; r < n; r++) {
    const e = encs[r]
    for (let i = 0; i < e.ids.length; i++) ids[r * maxLen + i] = BigInt(e.ids[i])
  }
  const out = await sess.run({
    input_ids: new ort.Tensor('int64', ids, [n, maxLen]),
  })
  const t = out[Object.keys(out)[0]]
  const dim = t.dims[t.dims.length - 1]
  const res = []
  // 自研模型输出 [n, 512]，已归一化，直接按行取
  for (let r = 0; r < n; r++) {
    const base = r * dim
    const v = new Array(dim)
    for (let i = 0; i < dim; i++) v[i] = Math.round(Number(t.data[base + i]) * 1e6) / 1e6
    res.push(v)
  }
  return res
}

export async function isAvailable() {
  try {
    await getSession()
    return true
  } catch {
    return false
  }
}