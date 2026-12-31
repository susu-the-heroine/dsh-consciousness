/**
 * 主动想起 · 频率档
 * ================
 *
 * 「她刚才忽然想起」多久冒一次，由用户自己定。
 *
 * 起因（2026-11-09 群里提的）：频率是替所有人做的决定，可每个人想要的节奏不一样。
 * 有人嫌不主动，有人嫌太主动。而我调高，是所有人一起被抬高。
 *
 * 四个档：
 *   off   不冒。心跳那边也不记念头（省一次写盘）
 *   low   少（默认，等于改之前的行为）：45 分钟才允许冒一条；带出最近 3 条
 *   mid   中：15 分钟一条
 *   high  多：每轮都可以冒，带出最近 5 条
 *
 * 存本机 ~/.dsh/consciousness-spontaneous.json，不进记忆库，不影响检索。
 *
 * 2026-12-28 H5 口径：**这是全局（用户/机器级）档位，不按识海分。**
 * 「她多久冒一次」是用户对节奏的偏好，不是某个海的人设；多海共用同一个档。
 * 想给不同海不同节奏，另行设计「按海覆盖」并保留本全局默认（当前未实现，别在调用处猜）。
 * 测试/脚本用 DSH_SPONTANEOUS_FILE 指到临时文件，别写真实 ~/.dsh。
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { HOME } from './paths.js'
import { renameRetry } from './rename-retry.js'   // Windows 上目标被占用会 EPERM

// 2026-11-20：跟别的模块对齐——测试可以指到别处去，别让测试改到用户的真实档位。
// 2026-12-28 H5：全局单文件；不接 sea 参数（默认行为不变），避免多海各一套档位造成「同一台机器两个节奏」。
const FILE = String(process.env.DSH_SPONTANEOUS_FILE || '').trim()
  || join(HOME, '.dsh', 'consciousness-spontaneous.json')

export const LEVELS = {
  off: { key: 'off', label: '关', gapMin: Infinity, limit: 0, windowMin: 0 },
  low: { key: 'low', label: '少', gapMin: 45, limit: 3, windowMin: 40 },
  mid: { key: 'mid', label: '中', gapMin: 15, limit: 4, windowMin: 80 },
  high: { key: 'high', label: '多', gapMin: 0, limit: 5, windowMin: 180 },
}

const ORDER = ['off', 'low', 'mid', 'high']
const DEFAULT = 'low'

/** 读当前档。文件坏了、没写过，都回默认，不抛。 */
export function spontaneousLevel() {
  try {
    if (!existsSync(FILE)) return DEFAULT
    // 2026-12-04：剥 BOM——Windows 记事本改出来的文件带 BOM 就解析失败，
    // 一声不响退回默认档，用户以为改成了「多」，其实一直是「少」。
    const j = JSON.parse(readFileSync(FILE, 'utf8').replace(/^\uFEFF/, ''))
    const k = String(j && j.level || '').trim()
    return LEVELS[k] ? k : DEFAULT
  } catch {
    return DEFAULT
  }
}

/** 当前档的参数 */
export function spontaneousOf() {
  return LEVELS[spontaneousLevel()] || LEVELS[DEFAULT]
}

/** 改档。只认四个键，别的一律不写。 */
export function setSpontaneousLevel(k) {
  const key = String(k || '').trim()
  if (!LEVELS[key]) return { ok: false, error: '档位只有 off / low / mid / high' }
  try {
    mkdirSync(dirname(FILE), { recursive: true })
    // 2026-12-04：改成 tmp + rename（跟别的模块一致）。直接盖写，写一半崩了就是坏文件。
    const tmp = FILE + '.tmp'
    writeFileSync(tmp, JSON.stringify({ level: key, at: Date.now() }, null, 2), 'utf8')
    renameRetry(tmp, FILE)
    return { ok: true, level: key, label: LEVELS[key].label }
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) }
  }
}

/** 下一档（按 off → low → mid → high 循环），给按钮用 */
export function nextSpontaneousLevel() {
  const i = ORDER.indexOf(spontaneousLevel())
  return ORDER[(i + 1) % ORDER.length]
}

/** 现在允不允许冒一个新的念头 */
export function canThinkNow(lastAt) {
  const lv = spontaneousOf()
  if (!isFinite(lv.gapMin)) return false
  if (!lv.gapMin) return true
  const gap = Date.now() - (Number(lastAt) || 0)
  return gap >= lv.gapMin * 60000
}
