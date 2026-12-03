// 写入闸：这句话值不值得记。
//
// 训练数据全是公开语料（`pub/write_gate.json` 那版）：
//   正 = 微博里带第一人称、讲具体事的句子 5942 条
//   负 = 微博通稿/广告/通知体 2441 条
// 留出 1676 条准确率 89.5%（该记的认成该记 93.2%、通稿认成通稿 80.6%）。
//
// **标签是规则造的，不是人工标注**——所以这个数只说明「模型学会了那条规则」，
// 不等于它真懂什么叫值得记。这件事写进 docs，别当金标准用。
//
// 分越大越值得记，0 是分界。
import { readFileSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { embedLocal } from './embed-onnx.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const HEAD = join(HERE, '..', 'assets', 'feel', 'write_gate.json')

let cache = null
let cacheAt = 0

export function getHead() {
  try {
    const st = statSync(HEAD)
    if (!cache || st.mtimeMs !== cacheAt) {
      cache = JSON.parse(readFileSync(HEAD, 'utf8'))
      cacheAt = st.mtimeMs
    }
  } catch { /* 沿用旧的那份 */ }
  if (!cache) throw new Error('write_gate.json 读不到')
  return cache
}

export function isAvailable() {
  try { getHead(); return true } catch { return false }
}

export function scoreVec(vec) {
  const h = getHead()
  const heads = Array.isArray(h.heads) && h.heads.length ? h.heads : [{ W: h.W, b: h.b || 0 }]
  const n = vec.length
  let sum = 0
  for (const hd of heads) {
    const row = hd.W
    let s = Number(hd.b) || 0
    for (let k = 0; k < n; k++) s += vec[k] * row[k]
    sum += s
  }
  return sum / heads.length
}

export async function score(text) {
  const v = await embedLocal(String(text || ''))
  return scoreVec(v)
}

/** 判这条值不值得记。threshold 默认 0，低于它算「不值得」。 */
export function verdict(sc, threshold = 0) {
  return sc < threshold ? 'skip' : 'keep'
}
