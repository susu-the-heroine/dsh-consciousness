/**
 * 交叉编码器重排：query 和候选拼成一条序列，出一个分。
 *
 * 双塔是各自压成一个向量再比，压的那一下就丢了细节。这个不压，
 * 48 个字直接对 48 个字。代价是每个候选都要算一次前向，
 * 所以只能做终判——召回还走双塔，取前 K 个进来重排。
 *
 * 实测（3000 组干净切分，每组 1 正 1 负）：
 *   双塔 55.6  →  交叉编码器 76.7
 *
 * 只出标量分，不吐字。
 */
import { readFileSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pairEncode, SEQ_LEN } from './tok-xiaohai.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const EMBED_DIR = join(HERE, '..', 'assets', 'embed')
const MODEL = join(EMBED_DIR, 'xiaohai_cross.onnx')
const MAX_LEN = 32

let _ort = null
let _sess = null
let _native = false

/**
 * 优先用原生绑定（onnxruntime.dll + .node，包里自带），拿不到再退回 wasm。
 * 原生比 wasm 快一个档，插件里 bge 那条路本来也是这么干的。
 */
async function engine() {
  if (_ort) return _ort
  try {
    const p = join(EMBED_DIR, 'native', 'onnxruntime-node', 'dist', 'index.js')
    if (existsSync(p)) {
      const m = await import('file:///' + p.replace(/\\/g, '/'))
      if (m && m.InferenceSession) {
        _ort = m
        _native = true
        return _ort
      }
    }
  } catch {}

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
  const wasmName = join(EMBED_DIR, 'ort-wasm-simd-threaded.wasm')
  if (!existsSync(wasmName)) throw new Error('缺 wasm：' + wasmName)
  try {
    _ort.env.wasm.wasmBinary = readFileSync(wasmName)
    _ort.env.wasm.numThreads = 1
    _ort.env.wasm.proxy = false
  } catch {}
  return _ort
}

// 只建一次。并发调用时共用同一个 promise——
// 不然 50 个请求同时进来会各建一个 session，wasm 那边直接报
// "Can't create a session"，整个调用链挂掉。
let _sessP = null
async function session() {
  if (_sess) return _sess
  if (_sessP) return _sessP
  _sessP = (async () => {
    const ort = await engine()
    if (!existsSync(MODEL)) throw new Error('缺交叉编码器：' + MODEL)
    _sess = _native
      ? await ort.InferenceSession.create(MODEL, { executionProviders: ['cpu'] })
      : await ort.InferenceSession.create(readFileSync(MODEL), { executionProviders: ['wasm'] })
    return _sess
  })()
  try {
    return await _sessP
  } catch (e) {
    _sessP = null
    throw e
  }
}

export function backendName() {
  return _native ? 'native' : 'wasm'
}

/**
 * 串行闸：wasm 后端是单线程的，多个 run 并发会互相踩。
 * 排队比开多线程稳，77 ms 一组够快。
 */
let _chain = Promise.resolve()
function lock(fn) {
  const p = _chain.then(fn, fn)
  _chain = p.then(() => {}, () => {})
  return p
}

/**
 * 给一个 query 和一批候选打分。
 * @param {string} query
 * @param {string[]} passages
 * @returns {Promise<number[]>} 每个候选一个分，越大越像
 */
export async function scorePairs(query, passages) {
  if (!passages.length) return []
  return lock(async () => {
    const sess = await session()
    const ort = await engine()
    const n = passages.length
    const flat = new BigInt64Array(n * SEQ_LEN)
    for (let i = 0; i < n; i++) {
      const ids = pairEncode(query, passages[i], MAX_LEN)
      for (let j = 0; j < SEQ_LEN; j++) flat[i * SEQ_LEN + j] = BigInt(ids[j])
    }
    const out = await sess.run({
      input_ids: new ort.Tensor('int64', flat, [n, SEQ_LEN]),
    })
    return Array.from(out.score.data)
  })
}

/**
 * 重排：返回按分数从高到低的下标。
 * @param {string} query
 * @param {string[]} passages
 */
export async function rerank(query, passages) {
  const scores = await scorePairs(query, passages)
  return scores
    .map((s, i) => ({ i, s }))
    .sort((a, b) => b.s - a.s)
    .map((x) => x.i)
}

export async function isAvailable() {
  try {
    if (!existsSync(MODEL)) return false
    await session()
    return true
  } catch {
    return false
  }
}
