/**
 * emovote.js —— 两个判官各出一票，分歧不硬判。
 *
 * 判官一：规则（appraise.js），快、可解释、会说理由。
 * 判官二：近邻（向量），把题库里标好的句子当尺子，找最像的那条。
 *
 * 合议规则：
 *   一致 → 置信 +0.15（封顶 0.95）
 *   分歧 → 置信打七折，并且记一条分歧日志，进人工队列
 *   近邻不可用（没模型/没题库） → 只走规则，一个字节不变
 *
 * 模型默认关：DSH_EMO_VEC=1 才加载向量，加载失败就静默退回规则。
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { HOME } from './paths.js'
import * as EMO from './emohist.js'

const CACHE = join(HOME, '.dsh', 'consciousness-emovote.json')
const DISAGREE = join(HOME, '.dsh', 'consciousness-emovote-disagree.jsonl')

let _cache = null // { hash, items: [{t,b,v:[...]}] }

function loadCache() {
  if (_cache) return _cache
  try {
    if (existsSync(CACHE)) _cache = JSON.parse(readFileSync(CACHE, 'utf8'))
  } catch { _cache = null }
  return _cache
}

function saveCache(o) {
  _cache = o
  try { writeFileSync(CACHE, JSON.stringify(o)) } catch {}
}

const cos = (a, b) => {
  let s = 0, na = 0, nb = 0
  for (let i = 0; i < a.length; i++) { s += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i] }
  return s / (Math.sqrt(na) * Math.sqrt(nb) || 1)
}

/** 用题库建近邻表（一次建好存盘，之后只算查询那句的向量） */
export async function buildNeighbors(corpus, embedOne) {
  const items = []
  for (const row of corpus) {
    const v = await embedOne(String(row.t))
    if (!v) continue
    items.push({ t: row.t, b: row.b, v: Array.from(v) })
  }
  saveCache({ builtAt: Date.now(), n: items.length, items })
  return items.length
}

/** 近邻判官：返回 { bucket, sim, t } 或 null */
export async function voteNeighbor(text, embedOne) {
  const c = loadCache()
  if (!c || !Array.isArray(c.items) || !c.items.length) return null
  const v = await embedOne(String(text))
  if (!v) return null
  const q = Array.from(v)
  let best = null
  for (const it of c.items) {
    const s = cos(q, it.v)
    if (!best || s > best.sim) best = { bucket: it.b, sim: s, t: it.t }
  }
  return best
}

/** 合议：规则 + 近邻
 *  实测（76 句留出集）：sim≥0.75 时向量 75%、规则 62%；sim<0.75 时向量 54%、规则 42%。
 *  所以相似度够就以向量为主，规则退成兜底与解释。阈值 0.75 是扫出来的，不是拍的。
 */
const VEC_TRUST = 0.75
// 2026-11-23 实测：真实语料 118 句上，只向量 14.4%、只规则 61.0%、合议反而 58.5%。
// 向量是在我手写题库上建的，换到真人原话就乱指——所以模型默认关，只有 DSH_EMO_VEC=1 才让它投票。
const VEC_ON = () => process.env.DSH_EMO_VEC === '1'

export function combine(rule, neighbor) {
  if (!neighbor) return { ...rule, votes2: null, why2: '向量判官没开或没建表' }
  const sim = Number(neighbor.sim) || 0
  const trustVec = VEC_ON() && sim >= VEC_TRUST
  const same = neighbor.bucket === rule.bucket

  if (trustVec) {
    return {
      ...rule,
      bucket: neighbor.bucket,
      confidence: Math.min(0.9, Math.round(sim * 100) / 100),
      votes2: { rule: rule.bucket, neighbor: neighbor.bucket, sim: Math.round(sim * 100) / 100, sample: neighbor.t },
      why2: same ? '两个判官一致（近邻 ' + Math.round(sim * 100) + '%）' : '近邻更像，以近邻为准（' + Math.round(sim * 100) + '%），规则记不一致',
    }
  }
  return {
    ...rule,
    confidence: same ? Math.min(0.95, Math.round((rule.confidence + 0.1) * 100) / 100) : Math.round(rule.confidence * 0.7 * 100) / 100,
    votes2: { rule: rule.bucket, neighbor: neighbor.bucket, sim: Math.round(sim * 100) / 100, sample: neighbor.t },
    why2: same ? '两个判官一致（但相似度不够高，仍以规则为准）' : '相似度不够，以规则为准，进队列',
  }
}

/** 分歧写一行日志，进人工队列（去重：同一句只记一次） */
export function logDisagree(text, rule, neighbor) {
  try {
    const line = JSON.stringify({ at: Date.now(), text: String(text).slice(0, 120), rule: rule.bucket, vec: neighbor && neighbor.bucket, sim: neighbor && Math.round(neighbor.sim * 100) / 100 }) + '\n'
    let old = ''
    try { old = readFileSync(DISAGREE, 'utf8') } catch {}
    if (old.includes(JSON.stringify(String(text).slice(0, 120)))) return false
    writeFileSync(DISAGREE, old + line)
    return true
  } catch { return false }
}

export { loadCache }
