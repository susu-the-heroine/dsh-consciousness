/**
 * 回写：她写下的念头，反过来推她自己的情绪
 * ========================================
 *
 * 2026-12-04（他点的头）：文件头一直写着「只做情绪→念头是投影，不是活」，
 * 可 `step()` 里那条「回写：情绪往那句的方向偏 0.12」**从来不存在**。
 * 现在补上，做法是最窄的一种：
 *
 *   · 念头落库之后，用 `judgeEmotion` 判它是哪种情绪、多强；
 *   · 记一条「余味」（dim + 强度 + 时间），不做一次性的硬改——
 *     因为 pad 是三维、八维是投影，硬改 pad 等于凭空发明一套反投影；
 *   · 注入时读余味，按半衰期 6 小时衰减后叠到八维上，单次最多 0.12，
 *     累计最多 0.20。写完一句气话，半小时后还带着一点，睡一觉就散。
 *
 * 一句话：不是把「她想了想」伪装成「她被想起来了」——这条只动情绪，不动记忆的任何计数。
 */
import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { HOME } from './paths.js'
import { DIM_KEYS, KEY_TO_DIM } from './emotion-lexicon.js'
import { judgeEmotion } from './mood.js'
import { audit } from './log.js'
import { renameRetry } from './rename-retry.js'   // Windows 上目标被占用会 EPERM
import { seaOverridePath } from './sea-config.js'

const FILE = join(HOME, '.dsh', 'consciousness-writeback.json')
const HALF_LIFE_MS = 6 * 3600 * 1000
const MAX_ONE = 0.12
const MAX_TOTAL = 0.20

function fileFor(sea = null) {
  const s = String(sea == null ? '' : sea).trim()
  return s && s !== 'main' ? (seaOverridePath(s, 'writeback.json') || FILE) : FILE
}
function readAll(sea = null) {
  const file = fileFor(sea)
  try {
    if (!existsSync(file)) return []
    const j = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
    return Array.isArray(j && j.items) ? j.items : []
  } catch { return [] }
}

function writeAll(items, sea = null) {
  try {
    const file = fileFor(sea)
    mkdirSync(dirname(file), { recursive: true })
    const tmp = file + '.tmp'
    writeFileSync(tmp, JSON.stringify({ at: Date.now(), items }), 'utf8')
    renameRetry(tmp, file)
    return true
  } catch { return false }
}

/**
 * 念头写完调一次：记一条余味。
 * @returns {{ok:boolean, dim?:string, w?:number, reason?:string}}
 */
export function noteThought(text, now, opts = {}) {
  const t = Number(now) || Date.now()
  const s = String(text || '').trim()
  if (!s) return { ok: false, reason: '空句子' }
  // 太泛的那句不推情绪：`finishThink` 已经用两把尺子判过 flat（没具体物 / 有模板味），
  // 这里直接采信。光看 intensity 分不出来——实测「还行吧」和一句真火都是 0.45。
  if (opts.flat) return { ok: false, reason: '太泛' }
  let emo = null
  try { emo = judgeEmotion(s, new Date(t).getHours()) } catch { emo = null }
  if (!emo) return { ok: false, reason: '判不出情绪' }
  const dim = KEY_TO_DIM[emo.emoKey] || ''
  if (!DIM_KEYS.includes(dim)) return { ok: false, reason: '对不上八维：' + String(emo.emoKey || '') }
  const intensity = Math.max(0, Math.min(1, Number(emo.intensity) || 0))
  // 太淡的不记：一句「还行吧」不该推她的情绪
  if (intensity < 0.2) return { ok: false, reason: '太淡' }
  const w = Number((MAX_ONE * Math.min(1, intensity / 0.6)).toFixed(4))
  const sea = opts && opts.sea != null ? String(opts.sea) : null
  const items = readAll(sea).slice(-19)
  items.push({ at: t, dim, w, emoKey: String(emo.emoKey || ''), text: s.slice(0, 40) })
  writeAll(items, sea)
  try { audit('thought-writeback', { dim, w, emoKey: emo.emoKey, ...(sea && sea !== 'main' ? { sea } : {}) }) } catch {}
  return { ok: true, dim, w }
}

/** 现在还剩多少余味（dim → 0~MAX_ONE，累计不超过 MAX_TOTAL） */
export function residue(now, sea = null) {
  const t = Number(now) || Date.now()
  const out = {}
  let total = 0
  for (const it of readAll(sea)) {
    const age = Math.max(0, t - (Number(it.at) || t))
    const fade = Math.pow(0.5, age / HALF_LIFE_MS)
    const w = (Number(it.w) || 0) * fade
    if (w < 0.005) continue
    const dk = String(it.dim || '')
    if (!DIM_KEYS.includes(dk)) continue
    out[dk] = (out[dk] || 0) + w
    total += w
  }
  if (total > MAX_TOTAL) {
    const k = MAX_TOTAL / total
    for (const dk of Object.keys(out)) out[dk] = Number((out[dk] * k).toFixed(4))
  }
  return out
}

/** 把余味叠到八维上（在注入那条链上调用；没有余味就原样返回） */
export function applyResidue(dims, now, sea = null) {
  const res = residue(now, sea)
  const keys = Object.keys(res)
  if (!keys.length) return dims
  const out = { ...(dims || {}) }
  for (const dk of keys) out[dk] = Number((Number(out[dk]) || 0) + res[dk])
  // 归一化回 0~1（八维加起来约等于 1，和 project 的口径一致）
  let sum = 0
  for (const dk of DIM_KEYS) sum += Math.max(0, Number(out[dk]) || 0)
  if (sum > 0) for (const dk of DIM_KEYS) out[dk] = Number(((Math.max(0, Number(out[dk]) || 0)) / sum).toFixed(4))
  return out
}
