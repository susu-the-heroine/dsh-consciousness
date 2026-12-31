// 查一件事：同一句单独出向量 和 混在大批里出向量，结果一样吗
import { embedBatch } from '../lib/embed-onnx.js'

const s = '这做的什么玩意'
const a = (await embedBatch([s]))[0]
const big = ['你确定吗', '是不是哪儿漏了', '这个要多久', s, '我不满意', '这算什么']
const b = (await embedBatch(big))[3]

let dot = 0, na = 0, nb = 0
for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i] }
const cos = dot / (Math.sqrt(na) * Math.sqrt(nb))
let maxDiff = 0
for (let i = 0; i < a.length; i++) maxDiff = Math.max(maxDiff, Math.abs(a[i] - b[i]))
console.log('  单独 vs 批内：余弦 ' + cos.toFixed(6) + '，最大分量差 ' + maxDiff.toFixed(6))
console.log('  单独前 5 维：' + a.slice(0, 5).map(x => x.toFixed(4)).join(' '))
console.log('  批内前 5 维：' + b.slice(0, 5).map(x => x.toFixed(4)).join(' '))

// 再测：同一批里，长度不同的句子会不会互相影响
const p1 = (await embedBatch(['好']))[0]
const p2 = (await embedBatch(['好', '这是一句很长很长很长很长很长很长很长很长很长的测试句子用来撑长度']))[0]
let d2 = 0, n1 = 0, n2 = 0
for (let i = 0; i < p1.length; i++) { d2 += p1[i] * p2[i]; n1 += p1[i] * p1[i]; n2 += p2[i] * p2[i] }
console.log('')
console.log('  短句单独 vs 和长句同批：余弦 ' + (d2 / (Math.sqrt(n1) * Math.sqrt(n2))).toFixed(6))
