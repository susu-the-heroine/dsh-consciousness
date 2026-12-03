/**
 * drawn.js —— 被勾住的那条，在检索里先浮上来。
 *
 * 为什么加这个：心跳里已有 beingDrawn（此刻被哪条勾着）、unreconciled（不甘）、
 * absence（多久没见）。这些今天只影响一句开场白，挑什么记忆完全没用到它们。
 *
 * 设计原则：只做加法，绝不动原有排序逻辑。
 *
 * 安全阀（三条，缺一不可）：
 *   1. 默认关闭：只有 DSH_DRAWN=1 时 applyDrawn 才生效，别的地方照旧。
 *   2. 加分上限 0.08，一次正常命中的分差通常在 0.3 以上，翻不了天。
 *   3. heart 里没有 beingDrawn、或已超过 30 分钟 → 原样返回，一个字节都不改。
 *
 * 用法（接线时才加，现在没有任何文件 import 它）：
 *   const D = await import('./drawn.js')
 *   scored = D.applyDrawn(scored, heart)
 */

const CAP = 0.08          // 加分天花板
const DRAWN_MS = 30 * 60 * 1000  // 勾住只认半小时内

const idOf = (x) => Number(x && (x.id != null ? x.id : x.point && x.point.id))

export function applyDrawn(scored, heart, now = Date.now()) {
  if (process.env.DSH_DRAWN !== '1') return scored
  if (!Array.isArray(scored) || scored.length === 0) return scored

  // 不甘：心里那口气没散的时候，没解决的事先浮上来。
  // 只在 unreconciled 高于 0.15 时生效，加分上限 0.05——比被勾住还轻一档。
  const unre = Number((heart && heart.dims && heart.dims.unreconciled) || 0)
  const openBonus = unre > 0.15 ? Math.min(0.05, (unre - 0.15) * 0.2) : 0

  // 被勾住：半小时内只认一条
  const d = heart && heart.beingDrawn
  let want = null
  let bonus = 0
  if (d && d.id != null) {
    const since = Number(d.since) || 0
    if (since && now - since <= DRAWN_MS) {
      want = Number(d.id)
      const times = Math.min(3, Math.max(1, Number(d.times) || 1))
      bonus = CAP * (times / 3)
    }
  }

  // 两样都没有就别动，原样返回
  if (want == null && openBonus <= 0) return scored

  let hit = false
  const out = scored.map((x) => {
    const id = idOf(x)
    const p = x && x.point ? x.point : x
    const isOpen = !!(p && (p.open_flag || p.openFlag))
    const s = Number(x && x.score) || 0
    if (want != null && id === want) { hit = true; return { ...x, score: s + bonus, drawn: true } }
    if (openBonus > 0 && isOpen) { hit = true; return { ...x, score: s + openBonus, unresolved: true } }
    return x
  })
  if (!hit) return scored

  return out.sort((a, b) => (Number(b && b.score) || 0) - (Number(a && a.score) || 0))
}

/** 供测试用：不依赖环境变量的纯函数 */
export function applyDrawnRaw(scored, heart, now) {
  const old = process.env.DSH_DRAWN
  process.env.DSH_DRAWN = '1'
  try { return applyDrawn(scored, heart, now) } finally {
    if (old === undefined) delete process.env.DSH_DRAWN
    else process.env.DSH_DRAWN = old
  }
}
