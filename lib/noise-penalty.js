/**
 * 网页抓取残留段降权（2026-11-28）
 *
 * 为什么有这东西：一万条档 200 条查询里，19 条正解排第 2，排第一的多半是
 * 从网页里抓下来的导航栏残留——「个人VIP / 登录丨注册 / 下载试题 / 来源: 编辑:」。
 * 这类段落在「对上字数」和「形近」两项上都赢，但它不是答案。
 *
 * 只降权、不删除：命中的段照常留在结果里，只是往后挪。
 * 默认关（NOISE_PEN=1 才开），验证过了再改默认。
 */

const NOISE = [
  /个人\s*VIP/i,
  /登录\s*[丨|]\s*注册/,
  /下载试题/,
  /试题详情/,
  /来源\s*[:：]/,
  /编辑\s*[:：]/,
  /版权所有/,
  /上一页|下一页/,
  /扫码|二维码/,
  /关注公众号/,
  /免责声明/,
]

export function noiseLevel(text) {
  const t = String(text || '')
  if (!t) return 0
  let n = 0
  for (const re of NOISE) if (re.test(t)) n++
  return n
}

/** 按噪声条数给一个乘数：0 条 1.0，1 条 0.88，2 条 0.78，3 条以上 0.7 */
export function noiseFactor(text) {
  const n = noiseLevel(text)
  if (!n) return 1
  if (n === 1) return 0.88
  if (n === 2) return 0.78
  return 0.7
}

/**
 * 重排日志。日志里每条是两行：
 *   · #8088 标题…（日期，对上 32） 〔… 形近 0.72〕
 *     （正文预览）
 * 只在 headK 名以内动，别动后面的。
 */
export function rerankLogNoise(log, opts = {}) {
  const headK = Math.max(2, Number(opts.headK || 8))
  const wMatch = Number(opts.wMatch ?? 0.5)
  const wVec = Number(opts.wVec ?? 0.5)
  const lines = String(log || '').split('\n')

  // 日志第一行是开场白（「你问…我想起 N 件：」），不是条目。
  // 这里扫全篇，把每条的「首行 + 正文行」当块，只在前 headK 块里换位置。
  const blocks = []
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^·\s*#(\d+)/)
    if (!m) continue
    const meta = lines[i].match(/对上\s*(\d+).*?形近\s*([\d.]+)/)
    const body = /^\s/.test(lines[i + 1] || '') ? lines[i + 1] : ''
    const hit = meta ? Number(meta[1]) : 0
    const sim = meta ? Number(meta[2]) : 0
    let score = (hit / 100) * wMatch + sim * wVec
    score *= noiseFactor(lines[i] + ' ' + body)
    blocks.push({ at: i, span: body ? 2 : 1, id: Number(m[1]), score })
  }
  if (blocks.length < 2) return log

  const K = Math.min(headK, blocks.length)
  const winners = [...blocks].sort((a, b) => b.score - a.score).slice(0, K)
  const unchanged = winners.every((w, k) => w.at === blocks[k].at)
  if (unchanged) return log

  // 把前 K 个位置换成分数最高的那 K 个块
  const out = []
  let pos = 0
  for (let i = 0; i < lines.length; ) {
    const b = blocks.find((x) => x.at === i)
    if (!b) { out.push(lines[i]); i++; continue }
    const src = pos < K ? winners[pos] : blocks[blocks.indexOf(b)]
    pos++
    out.push(lines[src.at])
    if (src.span === 2) out.push(lines[src.at + 1])
    i += b.span
  }
  return out.join('\n')
}
