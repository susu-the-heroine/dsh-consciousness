// 2026-11-30：第二路向量侧车（给「两模型名次合并」用）。
//
// 为什么单独一个文件、不改 vectors.json：
// vectors.json 有一份二进制快存（VX.*），加字段就要动格式，老库全得迁移。
// 侧车是可选件：没有它，检索照旧单模型跑；有它才做名次合并。
//
// 文件：<SEAS_DIR>/<sea>/vectors2.json
// 格式：{ "dim": 512, "ids": { "<id>": "<int8 base64>" } }，读出来除 127 还原成浮点。
import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { SEAS_DIR } from './paths.js'

const _MEM = new Map()   // sea -> { at, map }

export function vec2Path(sea) {
  return join(SEAS_DIR, sea, 'vectors2.json')
}

function packInt8(arr) {
  const n = arr.length
  const q = new Int8Array(n)
  for (let i = 0; i < n; i++) {
    let x = Math.round(Number(arr[i]) * 127)
    if (x > 127) x = 127
    if (x < -127) x = -127
    q[i] = x
  }
  return Buffer.from(q.buffer, q.byteOffset, q.byteLength).toString('base64')
}

function unpackInt8(b64) {
  const buf = Buffer.from(String(b64), 'base64')
  const q = new Int8Array(buf.buffer, buf.byteOffset, buf.length)
  const f = new Float32Array(q.length)
  for (let i = 0; i < q.length; i++) f[i] = q[i] / 127
  return f
}

/** 读第二路向量；没有就返回空 Map（单模型模式）。 */
export function loadVec2(sea) {
  const hit = _MEM.get(sea)
  if (hit && Date.now() - hit.at < 60000) return hit.map
  const map = new Map()
  const p = vec2Path(sea)
  try {
    if (existsSync(p)) {
      const raw = JSON.parse(readFileSync(p, 'utf8'))
      for (const [id, b64] of Object.entries((raw && raw.ids) || {})) {
        map.set(Number(id), unpackInt8(b64))
      }
    }
  } catch { /* 侧车坏了就当没有 */ }
  _MEM.set(sea, { at: Date.now(), map })
  return map
}

/** 补第二路向量。只有显式开 C2_DUAL2=1 才跑，拿不到就安静返回 0。 */
export async function syncVec2(sea, data, limit) {
  if (String(process.env.C2_DUAL2 || '0') !== '1') return 0
  try {
    const pts = ((data && data.points) || []).filter((p) => p && !p.dead && !p.archived)
    if (!pts.length) return 0
    const p = vec2Path(sea)
    let raw = {}
    try { raw = JSON.parse(readFileSync(p, 'utf8')) } catch { raw = {} }
    if (!raw || typeof raw !== 'object' || !raw.ids) raw = { dim: 0, ids: {} }

    const { embedBatch2 } = await import('file:///' + new URL('./embed-onnx.js', import.meta.url).pathname.replace(/^\//, '') + '?v=' + Date.now())
    const missing = pts.filter((x) => !raw.ids[String(x.id)]).slice(0, Math.max(1, Number(limit) || pts.length))
    if (!missing.length) return 0

    const texts = missing.map((x) => String(((x.title || '') + ' ' + (x.text || '')).trim() || x.text || ''))
    const B = Math.max(1, Math.min(32, Number(process.env.C2_EMBED_BATCH) || 16))
    let added = 0
    for (let i = 0; i < texts.length; i += B) {
      const chunk = texts.slice(i, i + B)
      let vs = null
      try { vs = await embedBatch2(chunk) } catch { vs = null }
      if (!vs || !vs.length) break
      for (let k = 0; k < chunk.length; k++) {
        const v = vs[k]
        if (!v || !v.length) continue
        const id = String(missing[i + k].id)
        raw.ids[id] = packInt8(v)
        raw.dim = v.length
        added++
      }
    }
    if (added) {
      const tmp = p + '.tmp'
      writeFileSync(tmp, JSON.stringify(raw), 'utf8')
      renameSync(tmp, p)
      _MEM.delete(sea)
    }
    return added
  } catch { return 0 }
}
