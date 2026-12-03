// 人话打分器：判一段字像不像人写的，还是报告体。
//
// 训练数据全是公开语料（微博口语 6000 条当正、技术文档 3000 条当负），
// 留出 1800 条准确率 97.2%，人话召回 99.2%、报告体召回 93.3%。
// 一条他的话都没进训练。
//
// 分越大越像人话，0 是分界。实测他的记忆库均值 -0.22，微博口语均值 +3.24。
import { readFileSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { embedLocal } from './embed-onnx.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const HEAD = join(HERE, '..', 'assets', 'feel', 'human_score.json')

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
    /* 读不到就沿用旧的 */
  }
  if (!cache) throw new Error('human_score.json 读不到')
  return cache
}

export function isAvailable() {
  try { getHead(); return true } catch { return false }
}

/** 给一个 512 维向量打分：越大越像人话，0 是分界。 */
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

/** 给一段文字打分。要跑向量，异步。 */
export async function score(text) {
  const v = await embedLocal(String(text || ''))
  return scoreVec(v)
}

/** 判它是不是报告体。threshold 默认 0，低于它算报告体。 */
export function verdict(sc, threshold = 0) {
  return sc < threshold ? 'report' : 'human'
}
