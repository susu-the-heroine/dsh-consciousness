/**
 * 坏库判定：盘上有 data.json、但读不出来（坏了 / 半截 JSON）。
 * ==========================================================
 *
 * 2026-12-05：这个判断原来只写在 `tools.js` 里，于是列表/检索/约定/归档箱修好了，
 * 追溯、类比、合成、改时间、确认、怀疑、批注这些口还在说「还没有这个海」——把坏库说成空库。
 * 收到一处，谁要报「读不出来」都调这里。
 */
import { existsSync } from 'node:fs'
import { readSea, seaDataPath } from './store.js'

/** 盘上有文件、但 readSea 读不出来 */
export function dbBroken(sea) {
  try {
    const p = seaDataPath(sea)
    return !!p && existsSync(p) && !readSea(sea)
  } catch {
    return false
  }
}

export const BROKEN_DB_HINT = '这个识海的数据读不出来（可能坏了），我没动它。\n'
  + '别往里写新的；可以用备份恢复：页面「历史版本」，或者 shihai restore <源> <新识海名>。'
