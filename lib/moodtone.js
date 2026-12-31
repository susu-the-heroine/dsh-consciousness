/**
 * 残温：上一轮的火气或暖意还挂在身上。
 *
 * 只读心跳文件里的 mood，给一个 -1 / 0 / 1 的口气值。
 * 读不到就当 0——不许因为读不到情绪把检索搞挂。
 */
// 2026-12-04 审计：这里自己把心脏文件解析了一遍——同一件事 mood.js 的 readHeart() 已经做了，
// 而且那份还负责补默认值、裁字段。收成一处：读心只走 readHeart。
import { readHeart } from './mood.js'

/** sea 可传识海名；不传仍读 main 旧全局（旧调用不变）。 */
export function moodTone(sea = null) {
  try {
    const h = readHeart(sea)
    const m = String((h && (h.mood || h.state)) || '')
    if (m === 'irritated' || m === 'low' || m === 'tired') return -1
    if (m === 'happy') return 1
    return 0
  } catch {
    return 0
  }
}
