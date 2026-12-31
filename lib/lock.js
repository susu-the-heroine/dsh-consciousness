/**
 * 写锁
 * ====
 *
 * 同一个识海同时只能有一个写。进程内锁管不了两个 DSH 窗口，必须落盘。
 * 过期 60 秒——进程被杀留下的锁不会永久卡住。
 *
 * 2026-12-04 审计：这个文件原来是**第三套**锁实现（`wx` 独占创建 + 忙等循环 + 不记 tok），
 * 而 store-js.js 那套（唯一临时文件 + 硬链接 + 判死主 + tok 归属）是最耐打的。
 * 三套各写各的，谁先放锁谁就可能拆掉别人的锁。这里不再自己实现，直接借用那一套。
 */
import { join } from 'node:path'
import { SEAS_DIR } from './paths.js'
import { lockSea, unlockSea } from './store-js.js'

export function lockPath(sea) {
  return join(SEAS_DIR, sea, 'data.json.lock')
}

/**
 * 抢锁。拿到返回 { release() }，拿不到返回 null。
 * retries 只为兼容老调用点保留：真正的等待在 lockSea 里——2026-12-31 起默认 8 秒
 * （C2_LOCK_WAIT_MS 可调，见 lib/lock-params.js；与 store.js 同一口径）。
 * 等不到仍返回 null（调用方必须当失败处理/可重试），不硬写。
 */
export function acquireWriteLock(sea, retries = 2) {
  const lock = lockSea(sea)
  if (!lock || lock.ok === false) return null
  // 记账给 store.js 看：同进程另一层拿到的是同一把锁，别两秒后当陈锁拆了
  try {
    if (!globalThis.__C2_LOCKED__) globalThis.__C2_LOCKED__ = new Set()
    globalThis.__C2_LOCKED__.add(lock.path)
  } catch {}
  return {
    path: lock.path,
    tok: lock.tok,
    release: () => {
      try { unlockSea(lock) } catch {}
      try { if (globalThis.__C2_LOCKED__) globalThis.__C2_LOCKED__.delete(lock.path) } catch {}
    },
  }
}
