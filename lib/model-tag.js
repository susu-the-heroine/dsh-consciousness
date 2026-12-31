/**
 * 模型指纹的唯一来源
 * ==================
 *
 * 今晚（2026-12-04）一条链上查出五处「没记住是哪套模型算的」：
 * 向量文件、账本、查询缓存、句向量侧车、同名不同模型的 embedBatch。
 * 每次出问题都是同一个形状——两套空间的向量被当成一套。
 *
 * 所以把「指纹」收成一处，谁都别再自己拼字符串：
 *
 *   fileId()  按模型文件本身算（大小 + 修改时间）。文件一换，整库自动判陈旧。
 *   vecTag()  按「这一批向量实际走哪条路」算：词袋 bag-512 / 双塔 dual-512。
 *
 * 两个都要用：fileId 管「换模型」，vecTag 管「同一台上两条路混用」。
 */
import { existsSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const MODEL_DIM = 512

const HERE = dirname(fileURLToPath(import.meta.url))
const EMBED_DIR = join(HERE, '..', 'assets', 'embed')

/** 主模型（词袋，model_shihai）的文件指纹。换文件 = 换模型 = 旧向量作废。 */
export function fileId() {
  try {
    const f = join(EMBED_DIR, 'model_shihai.onnx')
    if (!existsSync(f)) return 'shihai-unknown-512'
    const st = statSync(f)
    return 'shihai-' + Number(st.size) + '-' + Math.floor(Number(st.mtimeMs)) + '-512'
  } catch {
    return 'shihai-unknown-512'
  }
}

/** 这一批向量实际是哪个模型算的：词袋还是双塔。 */
export function vecTag(dual) {
  const isDual = dual === undefined
    ? String(process.env.C2_EMBED_QUERY || 'bag') === 'dual'
    : !!dual
  return isDual ? 'dual-512' : 'bag-512'
}

/** 两个模型文件一起的指纹，给「缓存要不要失效」这种粗判用。 */
export function filesTag() {
  const parts = []
  for (const f of ['model_shihai.onnx', 'model_dual.onnx']) {
    const p = join(EMBED_DIR, f)
    if (!existsSync(p)) continue
    try {
      const st = statSync(p)
      parts.push(f + ':' + Number(st.size) + ':' + Math.floor(Number(st.mtimeMs)))
    } catch {}
  }
  return parts.join('|') || 'no-model'
}
