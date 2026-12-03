// 单模型编码 worker：一个 worker 揣一个模型，八个并行才真并行。
import { parentPort, workerData } from 'node:worker_threads'

process.env.C2_FUSE_MODELS = workerData.model + '@' + workerData.len + '@1'
process.env.C2_FUSE_WORKERS = '0'
const { embedConcat } = await import('./embed-multi.js')
await embedConcat(['预热'])
parentPort.postMessage({ ready: true })
parentPort.on('message', async (msg) => {
  try {
    const r = await embedConcat([msg.text])
    parentPort.postMessage({ id: msg.id, vec: Array.from(r.vecs[0]) })
  } catch (e) {
    parentPort.postMessage({ id: msg.id, err: String((e && e.message) || e) })
  }
})
