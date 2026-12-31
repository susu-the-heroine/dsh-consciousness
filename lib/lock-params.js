/**
 * 写锁参数（2026-12-31 · T-P2-01 规模门禁）
 * ==========================================
 *
 * 背景：`store-js.js`（memory_add / lock.js 走这条）原来把等待写死 3 秒，
 * `store.js` 却读 `C2_LOCK_WAIT_MS`——两套锁口径不一致。10k 种子 × 8 并发 × 5 笔
 * 实测 38/40（2 笔显式 lock-busy，没有静默丢）。这里把等待收成一处：
 *
 *   - 默认 **8 秒**（与验收建议一致）；8 路各写 5 笔、单笔几百毫秒时够排队。
 *   - `C2_LOCK_WAIT_MS` 可以覆盖（下限 100ms、上限 60000ms=TTL，别让等待超过陈锁寿命）。
 *   - 只在调用时读 env：测试/脚本可以在 import 之后再改 `C2_LOCK_WAIT_MS`。
 *
 * 超过等待时间仍然按原语义拒写并返回 `lock-busy`（不静默丢、不硬写）。
 */
export const DEFAULT_LOCK_WAIT_MS = 8 * 1000
export const MAX_LOCK_WAIT_MS = 60 * 1000
export const MIN_LOCK_WAIT_MS = 100

export function lockWaitMs(env = process.env) {
  const raw = env && env.C2_LOCK_WAIT_MS
  const n = Number(raw)
  if (raw == null || raw === '' || !Number.isFinite(n) || n <= 0) return DEFAULT_LOCK_WAIT_MS
  return Math.max(MIN_LOCK_WAIT_MS, Math.min(MAX_LOCK_WAIT_MS, Math.floor(n)))
}

/** 给人看的等待秒数（错误文案用；不足 1 秒保留一位小数） */
export function lockWaitSeconds(env = process.env) {
  const ms = lockWaitMs(env)
  return ms >= 1000 ? String(Math.round(ms / 1000)) : (ms / 1000).toFixed(1)
}
