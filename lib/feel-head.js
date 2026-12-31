// 十二桶情绪头：在插件自带的 bge 向量上训的一层线性分类，纯 JS 点积，无依赖
// 头文件 assets/feel/head.json 支持两种格式：
//   单头 {dim, buckets, W, b}
//   集成 {dim, buckets, heads:[{W,b}...]} —— 概率相加再平均
import { readFileSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { embedLocal } from './embed-onnx.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const HEAD = join(HERE, '..', 'assets', 'feel', 'head.json')

// 2026-11-24 夜：从「首次读一次就永久缓存」改成按 mtime 热重载。
// 实测：换了 head.json 必须重启才生效——训完一个头还得让他关窗口，来回折腾。
// 现在文件一改下次调用就用新的；文件坏了就沿用上一份，不许把判定搞挂。
let cache = null
let cacheAt = 0

export function getHead() {
  try {
    const st = statSync(HEAD)
    if (!cache || st.mtimeMs !== cacheAt) {
      cache = JSON.parse(readFileSync(HEAD, 'utf8'))
      cacheAt = st.mtimeMs
    }
  } catch {
    /* 文件读不到或坏了：保留旧的那份 */
  }
  if (!cache) throw new Error('head.json 读不到')
  return cache
}

export function isAvailable() {
  try { getHead(); return true } catch { return false }
}

function headsOf(h) {
  if (Array.isArray(h.heads) && h.heads.length) return h.heads
  return [{ W: h.W, b: h.b }]
}

// 2026-11-24 夜：支持两层（ReLU 隐藏层）。
// 实测两层在同一个留出集上细桶 76.5，纯线性只有 74.5——那 2 个点就在 ReLU 上，
// 所以这里补一个能算 ReLU 的路径；没给 W1 的头照旧走纯线性，向后兼容。
function logits(hd, vec, dim, n) {
  let x = vec
  if (Array.isArray(hd.W1) && hd.W1.length) {
    const hid = hd.W1.length
    const a = new Array(hid)
    for (let i = 0; i < hid; i++) {
      let s = hd.b1 ? hd.b1[i] : 0
      const row = hd.W1[i]
      for (let k = 0; k < dim; k++) s += vec[k] * row[k]
      a[i] = s > 0 ? s : 0          // ReLU
    }
    x = a
    // 第二层的输入维度是 hid，不是 dim
    const out = new Array(n)
    for (let j = 0; j < n; j++) {
      let s = hd.b2 ? hd.b2[j] : 0
      const row = hd.W2[j]
      for (let k = 0; k < hid; k++) s += x[k] * row[k]
      out[j] = s
    }
    return out
  }
  const out = new Array(n)
  for (let j = 0; j < n; j++) {
    let s = hd.b[j]
    const row = hd.W[j]
    for (let k = 0; k < dim; k++) s += vec[k] * row[k]
    out[j] = s
  }
  return out
}

function softmax(a) {
  let m = -Infinity
  for (const x of a) if (x > m) m = x
  if (!Number.isFinite(m)) return a.map(() => 0)   // 全是 NaN 时别除出 NaN 去
  let sum = 0
  const e = a.map(x => { const v = Math.exp(x - m); sum += v; return v })
  if (!sum) return a.map(() => 0)
  return e.map(v => v / sum)
}

// 单句判定：逐条出向量，不用批量——批量 pad 会让同一句的向量随邻居变（余弦 0.99），
// 训练和推理必须是同一种算法。
export async function judge(text) {
  const v = await embedLocal(String(text || ''))
  return judgeVec(v)
}

export function judgeVec(vec) {
  const h = getHead()
  const n = h.buckets.length
  // 2026-12-04 审计：这里原来不查维度。向量维度对不上时（换过模型、传错数组），
  // 内积全是 NaN → softmax 出 NaN → 比较 NaN 时全不成立 → **静默判成 buckets[0]（neg/displeased）**，
  // conf 也是 NaN，调用方 `Number(r.conf) || 0` 一兜就成了「conf 0 的否定情绪」，看着像正常结果。
  // 宁可抛，让调用方那条 catch 接住——别把「算不出来」伪装成一个情绪。
  if (!Array.isArray(vec) || vec.length !== Number(h.dim)) {
    throw new Error('情绪头维度不符：向量 ' + (Array.isArray(vec) ? vec.length : typeof vec) + ' vs 头 ' + h.dim)
  }
  const hs = headsOf(h)
  const prob = new Array(n).fill(0)
  for (const hd of hs) {
    const p = softmax(logits(hd, vec, h.dim, n))
    for (let i = 0; i < n; i++) prob[i] += p[i] / hs.length
  }
  let bi = 0
  for (let i = 1; i < n; i++) if (prob[i] > prob[bi]) bi = i
  const all = {}
  for (let i = 0; i < n; i++) all[h.buckets[i]] = Math.round(prob[i] * 10000) / 10000
  const raw = h.buckets[bi]
  // 2026-11-24 夜：公开语料只到 3 类粗档（neg/neutral/pos），细桶在公开语料里没有，
  // 所以这里把粗档铺回 10 类接口：负 → 默认 displeased、正 → tender、中性 → calm。
  // 真正细分交给 appraise 的规则和 empathyOf 那层——模型只负责「有没有情绪、正还是负」。
  const COARSE_TO_FINE = { neg: 'displeased', neutral: 'calm', pos: 'tender' }
  const fine = COARSE_TO_FINE[raw] || raw
  return {
    bucket: fine,
    conf: Math.round(prob[bi] * 10000) / 10000,
    coarse: raw,
    coarseScores: all,
    scores: all,
  }
}

export const BUCKETS = ['calm', 'curious', 'displeased', 'urge', 'anxious', 'angry', 'tender', 'dejected', 'low', 'collapse']
