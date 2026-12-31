/**
 * int8 量化存向量：侧车文件里那一串 base64 就是它。
 *
 * 2026-12-04：`vectors2.js` 和 `vectors3.js` 里各有一份一模一样的 `packInt8` / `unpackInt8`
 * （除 127 还原成浮点、夹在 ±127）。同一个格式两处实现，改一处忘一处就是两份向量对不上。
 */

/** 浮点数组 → ±127 的 int8 base64 */
export function packInt8(arr) {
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

/** int8 base64 → 浮点数组（除 127） */
export function unpackInt8(b64) {
  const buf = Buffer.from(String(b64), 'base64')
  const q = new Int8Array(buf.buffer, buf.byteOffset, buf.length)
  const f = new Float32Array(q.length)
  for (let i = 0; i < q.length; i++) f[i] = q[i] / 127
  return f
}
