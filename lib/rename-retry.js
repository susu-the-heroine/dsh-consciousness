/**
 * 换名重试
 * =========
 *
 * 2026-12-04：MCP 一口气写十条的实测里，**每十几轮就有一次**第 5 条挂在
 * `EPERM: operation not permitted, rename data.json.tmp -> data.json`——
 * Windows 上这几乎都是「目标文件此刻被另一个句柄开着」（读缓存、镜像、杀毒软件扫盘），
 * 不是真写不了。等几十毫秒再来一次基本就过。
 *
 * 只重试「看起来是占用」的错误，别的错（路径不存在、磁盘满）立刻抛，别拖时间。
 * 用法：`renameRetry(tmp, target)`，行为和 `renameSync` 一样，成功返回 undefined。
 */
import { renameSync } from 'node:fs'

const BUSY = new Set(['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY'])
const TRIES = 8
const wait = (ms) => { const t = Date.now(); while (Date.now() - t < ms) { /* 小文件写入，忙等几十毫秒可以接受 */ } }

export function renameRetry(from, to, tries = TRIES) {
  let last = null
  for (let i = 0; i < tries; i++) {
    try {
      renameSync(from, to)
      return undefined
    } catch (e) {
      last = e
      const code = String((e && e.code) || '')
      if (!BUSY.has(code)) throw e
      wait(15 + i * 10)
    }
  }
  throw last
}

/** 异步版：给不能忙等的地方用（现在主链路都是同步的，留着备用） */
export async function renameRetryAsync(from, to, tries = TRIES) {
  let last = null
  for (let i = 0; i < tries; i++) {
    try {
      renameSync(from, to)
      return undefined
    } catch (e) {
      last = e
      const code = String((e && e.code) || '')
      if (!BUSY.has(code)) throw e
      await new Promise((r) => setTimeout(r, 15 + i * 10))
    }
  }
  throw last
}
