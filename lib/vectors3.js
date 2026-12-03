// 2026-12-02：多模型（八路）向量侧车，给「N 路名次合并」用。
//
// 为什么是拼接：每个模型对同一条记忆各出一段向量，首尾拼成一条长向量存一次。
// 取用时按 dims 切开分别算余弦，再按名次加权合并。
// 一份文件搞定八路，不用八份。
//
// 文件：<SEAS_DIR>/<sea>/vectors3.json
// 格式：{ "dims": [1792,...], "weights": [3,3,...], "ids": { "<id>": "<int8 base64>" } }
import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { SEAS_DIR } from './paths.js'

const _MEM = new Map()

export function vec3Path(sea) {
  return join(SEAS_DIR, sea, 'vectors3.json')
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

/** 读多模型向量；没有就返回空 Map。 */
export function loadVec3(sea) {
  const hit = _MEM.get(sea)
  if (hit && Date.now() - hit.at < 1800000) return hit
  const out = { dims: [], weights: [], map: new Map(), sig: '' }
  const p = vec3Path(sea)
  // 2026-12-02 深夜：侧车要和当前配置对得上。换了路数（比如从八模换两模），
  // 旧文件里的向量维度跟现在的查询对不上，算出来的分会变成噪声。
  let want = ''
  try {
    const raw = process.env.C2_FUSE_MODELS || ''
    want = raw.split(',').map((x) => x.trim()).filter(Boolean).join('|')
  } catch { want = '' }
  try {
    if (existsSync(p)) {
      const raw = JSON.parse(readFileSync(p, 'utf8'))
      if (!raw || (raw.sig || '') !== want) {
        _MEM.set(sea, { at: Date.now(), ...out })
        return _MEM.get(sea)
      }
      out.sig = raw.sig || ''
      out.dims = Array.isArray(raw.dims) ? raw.dims : []
      out.weights = Array.isArray(raw.weights) ? raw.weights : []
      for (const [id, b64] of Object.entries((raw && raw.ids) || {})) {
        out.map.set(Number(id), unpackInt8(b64))
      }
    }
  } catch { /* 侧车坏了就当没有 */ }
  _MEM.set(sea, { at: Date.now(), ...out })
  return _MEM.get(sea)
}

/** 补多模型向量。只有配了 C2_FUSE_MODELS 才跑。 */
const _DONE = new Set()
export async function syncVec3(sea, data, limit) {
  // 同一进程里只补建一次：每问都跑会重算全库，慢到不可用。
  if (_DONE.has(sea)) return 0
  const { embedConcat, fuseReady } = await import('file:///' + new URL('./embed-multi.js', import.meta.url).pathname.replace(/^\//, '') + '?v=' + Date.now())
  if (!fuseReady()) return 0
  try {
    const pts = ((data && data.points) || []).filter((p) => p && !p.dead && !p.archived)
    if (!pts.length) return 0
    const p = vec3Path(sea)
    let raw = {}
    try { raw = JSON.parse(readFileSync(p, 'utf8')) } catch { raw = {} }
    // 配置换了就把旧侧车整份作废，别拿八模的向量去喂两模的查询。
    const wantSig = String(process.env.C2_FUSE_MODELS || '')
      .split(',').map((x) => x.trim()).filter(Boolean).join('|')
    if (!raw || typeof raw !== 'object' || !raw.ids || (raw.sig || '') !== wantSig) {
      raw = { sig: wantSig, dims: [], weights: [], ids: {} }
    }

    const missing = pts.filter((x) => !raw.ids[String(x.id)]).slice(0, Math.max(1, Number(limit) || pts.length))
    if (!missing.length) return 0

    // 2026-12-03：分批编码。一次喂 1500 条会把内存顶到 13G（八路 × 1500 条向量全留在内存里），
    // 一批 48 条，边算边写。
    const CH = 48
    for (let st = 0; st < missing.length; st += CH) {
      const part = missing.slice(st, st + CH)
      const texts = part.map((x) => String(x.title || '') + ' ' + String(x.text || ''))
      const res = await embedConcat(texts)
      if (!res || !res.vecs || res.vecs.length !== texts.length) return 0
      raw.sig = wantSig
      raw.dims = res.dims
      raw.weights = res.weights
      for (let i = 0; i < part.length; i++) {
        raw.ids[String(part[i].id)] = packInt8(res.vecs[i])
      }
    }
    const tmp = p + '.tmp'
    writeFileSync(tmp, JSON.stringify(raw))
    renameSync(tmp, p)
    _MEM.delete(sea)
    _DONE.add(sea)
    return missing.length
  } catch (e) {
    console.error('[识海] 多模型向量补建失败：' + ((e && e.message) || e))
    return 0
  }
}
