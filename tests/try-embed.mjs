// 试跑：用包里自带的 bge-small-zh 量化 ONNX 在 Node 里出向量（不装任何东西）
import { embedBatch, DIM, isAvailable } from '../lib/embed-onnx.js'

console.log('  模型可用：' + (await isAvailable()) + '，维度 ' + DIM)
const t0 = Date.now()
const vecs = await embedBatch(['还是没有', '你先说说有什么', '重启了'])
console.log('  出了 ' + vecs.length + ' 条向量，每条 ' + vecs[0].length + ' 维，耗时 ' + (Date.now() - t0) + 'ms')
// 打印余弦，确认不是废向量
const cos = (a, b) => {
  let d = 0, na = 0, nb = 0
  for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i] }
  return d / Math.sqrt(na * nb)
}
console.log('  「还是没有」vs「你先说说有什么」余弦 ' + cos(vecs[0], vecs[1]).toFixed(3))
console.log('  「还是没有」vs「重启了」余弦 ' + cos(vecs[0], vecs[2]).toFixed(3))
