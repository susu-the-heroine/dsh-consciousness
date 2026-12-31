/**
 * 档位
 * ====
 *
 * 三档，决定开几层检索、注入几条：
 *   low  —— 字面 + 注入 3 条。省 token，慢机器用
 *   high —— 加向量、实体。默认
 *   max  —— 全开：加图游走，注入 7 条
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { writeJsonAtomic } from './json-file.js'
import { QUALITY_FILE } from './paths.js'
import { audit } from './log.js'
import { readSeaOverride, writeSeaOverride } from './sea-config.js'

/* 档位状态。启动时从文件读一次，之后只改内存 + 回写文件。
 * 全局单一状态源——所有模块读同一个，不会出现「Max 假放开」。 */
let _QUALITY = (function () {
  try {
    if (existsSync(QUALITY_FILE)) {
      const o = JSON.parse(readFileSync(QUALITY_FILE, 'utf8'))
      if (o && (o.quality === 'low' || o.quality === 'high' || o.quality === 'max')) return o.quality
    }
  } catch {}
  return 'high'
})()

const VALID = ['low', 'high', 'max']
function valid(v) { return VALID.includes(v) ? v : '' }
function seaOverride(sea) {
  try {
    const o = readSeaOverride(sea, 'quality.json')
    if (o && typeof o === 'object') return valid(o.quality)
    if (typeof o === 'string') return valid(o)
  } catch {}
  return ''
}
/** 全局默认档位（旧全局文件/内存；main 与无 sea 用）。 */
export function globalQualityOf() { return _QUALITY }
/** 当前档位字符串：非 main 海有覆盖就用覆盖，否则回全局默认（旧调用无 sea 不变）。 */
export function qualityOf(sea = null) {
  const s = String(sea == null ? '' : sea).trim()
  if (s && s !== 'main') { const o = seaOverride(s); if (o) return o }
  return _QUALITY
}

/* 换档。写文件 + 立刻生效，不用重启。
 * {sea} 非 main → 只写本海覆盖（seas/<sea>/state/quality.json），不改全局默认；
 * 无 sea / main → 写旧全局文件（旧 /consciousness/quality 行为不变）。 */
export function setQuality(q, { sea = null, root = null } = {}) {
  if (!valid(q)) return false
  const s = String(sea == null ? '' : sea).trim()
  if (s && s !== 'main') {
    const _saved = writeSeaOverride(s, 'quality.json', { quality: q, updatedAt: new Date().toISOString() }, root)
    audit('quality', { q, saved: _saved, sea: s, scope: 'sea' })
    return _saved
  }
  _QUALITY = q
  // 2026-11-20：写盘失败原来也回成功——这一轮看着是换了档，重启又回旧档。
  // 内存照改（立刻生效），但要把「没存住」说出来。
  const _saved = writeJsonAtomic(QUALITY_FILE, { quality: q })
  audit('quality', { q, saved: _saved, scope: 'global' })
  return _saved
}

export function qualityRank(sea = null) {
  const q = qualityOf(sea)
  return q === 'max' ? 3 : (q === 'high' ? 2 : 1)
}

/* 这一档开不开某个东西 */
export function qOn(feature, sea = null) {
  const r = qualityRank(sea)
  if (feature === 'vector') return r >= 2
  if (feature === 'entity') return r >= 2
  if (feature === 'graph') return r >= 3
  if (feature === 'inject-full') return r >= 3
  return true
}
