/**
 * 向量存储（兼容壳）
 * ==================
 *
 * 2026-12-04 收口：真正的存储只剩 lib/vecidx.js 一个写入口。
 *
 * 这里原来还有一整套自己写账、自己算指纹（sha1 取 8 位转数字）的代码，
 * 和 vecidx 的 sha256 字符串指纹打架——同一个偏移 bug 要修两遍，
 * 谁哪天把两边的写路径接上，账本立刻互判陈旧。现在只做转出。
 *
 * 新代码请直接 import './vecidx.js'；这个文件只为老脚本和 tools.js 保留名字。
 */
import { join } from 'node:path'
import { SEAS_DIR } from './paths.js'
// 2026-12-04：这里原先是**手抄的一张导出清单**——vecidx 后来加的
// `bytesOf / hOf / reconcile / record / recordMany / loadAllVectors / latencyP95` 都没跟上来，
// 谁哪天从这把尺子拿新名字就是 undefined。改成整体转发，清单不用再维护。
export * from './vecidx.js'
export { appendVectors as append } from './vecidx.js'
export { binBytes } from './vecidx.js'

/** 二进制文件路径 */
export const binPath = (sea) => join(SEAS_DIR, sea, 'vectors.bin')

/** 账本路径 */
export const idxPath = (sea) => join(SEAS_DIR, sea, 'vectors.idx.json')

/** 队列路径 */
export const queuePath = (sea) => join(SEAS_DIR, sea, 'vectors.queue.json')
