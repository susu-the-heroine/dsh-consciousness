/**
 * 每海可覆盖配置/学习状态（2026-12-28 全修 C2）
 * =================================================
 * 旧全局文件继续是 main 的默认值；非 main 海可在 `<root>/seas/<sea>/state/<file>` 放一份覆盖。
 * 读取顺序：本海覆盖 → 全局旧文件；写入：main/无 sea 写旧全局，非 main 写本海覆盖。
 * 不新建目录除非确实写；读不到/坏 JSON 回 null，调用方回落全局，不抛。
 */
import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { resolveRoot, isSafeSeaName } from './fusion-root.js'
import { readJsonSafe, writeJsonAtomic } from './json-file.js'

export function seaConfigRoot(root = null) {
  if (root) return String(root)
  try { return resolveRoot() } catch { return '' }
}

/** 非 main 海的覆盖文件路径；main/非法海返回空串。 */
export function seaOverridePath(sea, file, root = null) {
  const s = String(sea == null ? '' : sea).trim()
  if (!s || s === 'main' || !isSafeSeaName(s)) return ''
  if (!/^[A-Za-z0-9._-]+$/.test(String(file || ''))) return ''
  const r = seaConfigRoot(root)
  return r ? join(r, 'seas', s, 'state', file) : ''
}

/** 读本海覆盖（没有/坏 JSON → null）。 */
export function readSeaOverride(sea, file, root = null) {
  try {
    const p = seaOverridePath(sea, file, root)
    if (!p || !existsSync(p)) return null
    const j = readJsonSafe(p, null)
    return j == null ? null : j
  } catch { return null }
}

/** 写本海覆盖；成功 true。main/非法海返回 false（不默默写全局）。 */
export function writeSeaOverride(sea, file, value, root = null) {
  try {
    const p = seaOverridePath(sea, file, root)
    if (!p) return false
    mkdirSync(dirname(p), { recursive: true })
    return writeJsonAtomic(p, value) === true
  } catch { return false }
}

/** 合并：本海覆盖对象覆盖全局对象（浅合并；数组/标量直接替换）。 */
export function mergeOverride(base, over) {
  if (over == null) return base
  if (base && typeof base === 'object' && !Array.isArray(base) && over && typeof over === 'object' && !Array.isArray(over)) {
    return { ...base, ...over }
  }
  return over
}
