/**
 * 句子级候选重排（2026-11-28 凌晨）
 *
 * 为什么在这里、不在打分通道：把「文档取最像那句」塞进融合打分，实测掉 2 个点；
 * 只在前 6 到 8 名候选里重排，实测 top1 +1.5、top5 +0.5（T2 200 条，同口径）。
 *
 * 开关：SENT_RERANK_K（默认 6 名）、SENT_RERANK_W（默认 0.6）、SENT_JSON（索引路径）
 * 句向量来源：优先本海 sent.json，退回 SENT_JSON 指定的文件。
 */
import { readFileSync, existsSync } from 'node:fs'
import { readSeaCached } from './store.js'

let _SENT = null
let _SENT_AT = 0

async function loadIndex(sea) {
  try {
    const V = await import('./vectors.js')
    const m = V.loadSentVecs(sea)
    if (m && m.size) { _SENT = m; _SENT_AT = Date.now(); return m }
  } catch {}
  const now = Date.now()
  if (_SENT && now - _SENT_AT < 60000) return _SENT
  const cands = []
  const ext = String(process.env.SENT_JSON || '')
  if (ext) cands.push(ext)
  for (const p of cands) {
    if (!p || !existsSync(p)) continue
    try {
      const raw = JSON.parse(readFileSync(p, 'utf8'))
      const map = new Map()
      for (const [id, arr] of Object.entries(raw || {})) {
        const vs = []
        for (const b64 of arr) {
          const buf = Buffer.from(String(b64), 'base64')
          const q = new Int8Array(buf.buffer, buf.byteOffset, buf.length)
          const f = new Float32Array(q.length)
          for (let i = 0; i < q.length; i++) f[i] = q[i] / 127
          vs.push(f)
        }
        if (vs.length) map.set(Number(id), vs)
      }
      if (map.size) {
        _SENT = map
        _SENT_AT = now
        return map
      }
    } catch {}
  }
  return null
}

const dot = (a, b) => {
  let s = 0
  for (let i = 0; i < a.length; i++) s += a[i] * b[i]
  return s
}

// 每条候选是一个整块：`· #id` 标题行 + 紧随的缩进正文行（可能多行）。
// 2026-12-28：rerankLog 以前只按标题行重排，正文行留在原位 → title/body 会话错位
// （H8 实测 LME 20.8% / LoCoMo 10.7%）。这里统一按块取，重排时标题和正文一起搬。
function candidateBlocks(lines) {
  const out = []
  for (let i = 0; i < lines.length; i++) {
    const m = String(lines[i] || '').match(/^·\s*#(\d+)/)
    if (!m) continue
    let j = i + 1
    while (j < lines.length) {
      const cur = String(lines[j] || '')
      if (/^·\s*#\d+/.test(cur)) break
      if (/^\s/.test(cur)) { j++; continue }
      // 正文里偶尔有空的续行；只有下一行仍缩进时才当正文，不吞尾部答法/提示。
      if (cur === '' && /^\s/.test(String(lines[j + 1] || ''))) { j++; continue }
      break
    }
    out.push({ i, span: j - i, id: Number(m[1]) })
    i = j - 1
  }
  return out
}

// 2026-12-04 审计：这里原来有 `sizeOf` 和 `avgLenOf` 两个函数，**算的是同一件事**（条数、平均长度），
// 各自把整份 data.json 解析一遍；`avgLenOf` 一个调用方都没有。合成一个。
//
// 2026-12-31（T-P2-01）：原来按 data.json 的 mtime 缓存。review=true 的搜索每问写回一次整库，
// mtime 必变 → 下一问 sizeOf 又把 40MB 重新 readFile+JSON.parse（50k 实测 ~220–270ms），
// 解析完才因为 n>maxDocs 早退——这是「写后缓存失效重解析」的第二处。
// 现在复用 store.readSeaCached 的同一份缓存对象，并按对象 WeakMap 缓存统计：
//   - 同进程写回写透后对象不变 → 0 解析、0 重扫；
//   - 别的进程改了盘 → readSeaCached 按 mtime+size 换新对象 → 重新统计，不读旧值；
//   - 50k 超 maxDocs 时 avg 用不到，不再逐卡累加正文长度（口径与旧实现一致：只统计活卡）。
const _SZ = new WeakMap()
function sizeOf(sea) {
  try {
    const d = readSeaCached(String(sea || 'main'))
    if (!d || !Array.isArray(d.points)) return { n: 0, avg: 0 }
    const hit = _SZ.get(d)
    if (hit) return hit
    const maxDocs = Number(process.env.SENT_RERANK_MAXDOCS || process.env.SENT_MAXDOCS || 5000)
    let n = 0
    let total = 0
    for (const x of d.points) {
      if (!x || x.dead || x.archived) continue
      n++
      if (n <= maxDocs) total += String(x.text || '').length
    }
    const out = { n, avg: n && n <= maxDocs ? total / n : 0 }
    _SZ.set(d, out)
    return out
  } catch {
    return { n: 0, avg: 0 }
  }
}

export async function rerankLog(sea, query, log) {
  // 2026-11-28：只在文档库上用。记忆库实测 top1 掉 9.1 个点（60.8→51.7），
  // 原因是记忆一条就是一件事，切句把它切碎了。门限默认 400 字。
  const minLen = Number(process.env.SENT_RERANK_MINLEN || 400)
  const st = sizeOf(sea)
  // 库太大就不做：一万档实测 top1 掉 1.0、只换回 top3 +1.0，速度还慢 2.5 倍（241→597ms）
  const maxDocs = Number(process.env.SENT_RERANK_MAXDOCS || process.env.SENT_MAXDOCS || 5000)
  if (st.n > maxDocs) return log
  if (st.avg && st.avg < minLen) return log
  const K = Math.max(2, Number(process.env.SENT_RERANK_K || 6))
  const W = Number(process.env.SENT_RERANK_W || 0.65)
  const SENT = await loadIndex(sea)
  if (!SENT || !query) return log
  const lines = String(log || '').split('\n')
  const allBlocks = candidateBlocks(lines)
  if (allBlocks.length < 2) return log
  const head = allBlocks.slice(0, K)
  const E = await import('./embed-onnx.js')
  let qv = null
  try { qv = await E.embedLocal(String(query)) } catch { return log }
  if (!qv) return log
  const N = head.length
  const scored = head.map((h, i) => {
    const base = 1 - 0.9 * (i / Math.max(1, N - 1))
    let mx = 0
    const arr = SENT.get(h.id)
    if (arr) for (const sv of arr) { const c = dot(qv, sv); if (c > mx) mx = c }
    return { ...h, s: (1 - W) * base + W * mx }
  })
  scored.sort((a, b) => b.s - a.s)
  const blockAt = (b) => lines.slice(b.i, b.i + b.span)
  const headBlocks = head.map(blockAt)
  const sortedBlocks = scored.map(blockAt)
  // 没有换序就返回原串（保留调用方原来的引用/空白）。
  if (sortedBlocks.map((b) => b.join('\n')).join('\n\u0000') === headBlocks.map((b) => b.join('\n')).join('\n\u0000')) return log
  // 按原槽位回填整块；非候选行（头部、其余候选、答法、aside、记录号）原样保留。
  const out = []
  let cursor = 0
  for (let i = 0; i < head.length; i++) {
    const h = head[i]
    for (let k = cursor; k < h.i; k++) out.push(lines[k])
    out.push(...sortedBlocks[i])
    cursor = h.i + h.span
  }
  for (let k = cursor; k < lines.length; k++) out.push(lines[k])
  return out.join('\n')
}


/**
 * 只动前两名（2026-11-28，一万条档）。
 * 一万档的错题里 19 条是「正解排第 2」，第一名几乎同题。整段重排会把稳定分打散
 * （实测 81.5 → 76.5~81.0），所以改成只在前两名之间做一次「句子证据够不够」的判决：
 * 第二名的最佳句相似度比第一名高出一截，才换位；差不够，什么也不做。
 */
export async function rerankTop2Margin(sea, query, log, opts = {}) {
  const margin = Number(opts.margin ?? 0.03)
  if (!query) return log
  // 2026-12-31 T-P2-02：sent>5000 跳过（这里以前漏了 size 门，50k 会把 sent.json 读进内存）
  const st = sizeOf(sea)
  const maxDocs = Number(process.env.SENT_RERANK_MAXDOCS || process.env.SENT_MAXDOCS || 5000)
  if (st.n > maxDocs) return log
  const SENT = await loadIndex(sea)
  if (!SENT) return log
  const lines = String(log || '').split('\n')
  const blocks = []
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^·\s*#(\d+)/)
    if (!m) continue
    const span = /^\s/.test(lines[i + 1] || '') ? 2 : 1
    blocks.push({ at: i, span, id: Number(m[1]) })
    if (blocks.length >= 2) break
  }
  if (blocks.length < 2) return log
  const a = blocks[0], b = blocks[1]
  const E = await import('./embed-onnx.js')
  let qv = null
  try { qv = await E.embedLocal(String(query)) } catch { return log }
  if (!qv) return log
  const best = (id) => {
    let mx = 0
    const arr = SENT.get(id)
    if (arr) for (const sv of arr) { const c = dot(qv, sv); if (c > mx) mx = c }
    return mx
  }
  const sa = best(a.id), sb = best(b.id)
  if (!(sb - sa > margin)) return log
  // 换位置：把第二块的内容搬到第一块的位置上
  const out = lines.slice()
  const aLines = lines.slice(a.at, a.at + a.span)
  const bLines = lines.slice(b.at, b.at + b.span)
  for (let k = 0; k < bLines.length; k++) out[a.at + k] = bLines[k]
  if (a.span === b.span) {
    for (let k = 0; k < aLines.length; k++) out[b.at + k] = aLines[k]
  }
  return out.join('\n')
}
