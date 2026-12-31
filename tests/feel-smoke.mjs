import { judgeBatch, isAvailable, getHead } from '../lib/feel-head.js'
console.log("  可用：" + isAvailable() + "，桶数 " + getHead().buckets.length)
const t0 = Date.now()
const cases = ["还是没有", "你给我弄", "接下来呢", "这什么破玩意儿", "我都快哭了", "笑死我了"]
const r = await judgeBatch(cases)
for (let i = 0; i < cases.length; i++) {
  const top = Object.entries(r[i].scores).sort((a,b)=>b[1]-a[1]).slice(0,3)
  console.log("    " + cases[i] + "  →  " + r[i].bucket + " (" + (r[i].conf*100).toFixed(0) + "%)   前3: " + top.map(([k,v])=>k+":"+(v*100).toFixed(0)).join(" "))
}
console.log("  六句共 " + (Date.now()-t0) + " ms")
