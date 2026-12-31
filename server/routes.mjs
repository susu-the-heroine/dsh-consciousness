/**
 * server/routes.mjs —— 把 lib/routes.js 的全部路由挂到独立服务上
 *
 * （2026-12-04：这里原来写死「64 个路由」，实际早就不止——路由数一律现场算（`routeCount()`），别抄数字。）
 *
 * 做法：造一个最小宿主桩（只实现 routes.js 用到的 ctx.effect 与
 * ctx.webServer.register），调一次 mountRoutes，把 path→handler 收进表里。
 * 路由体一行不改——这是「零分叉」在 HTTP 上的落点。
 *
 * 路径映射：/consciousness/x → /api/x；根 /consciousness → /。
 * 旧前缀收到就 301 到新前缀，页面里的老链接不断。
 */
import { mountRoutes } from '../lib/routes.js'
import { withAccessAudit } from '../lib/access-audit.js'

const table = new Map()
// 2026-12-04：这个数组只往里 push、从来没被读过（没有卸挂逻辑）——留着当「以后要卸载」的接口位，
// 别以为它在生效。真要卸载，得给服务加一个 close 时遍历 effects() 的出口。
const effects = []

const ctx = {
  effect(fn) {
    const off = fn()
    if (typeof off === 'function') effects.push(off)
    return off
  },
  on() { return () => {} },
  webServer: {
    // 2026-12-04（真 bug）：`lib/routes.js` 里有一处是**一次调注册四个**
    //   ctx.webServer.register(spec1, spec2, spec3, spec4)
    // 这个桩只认第一个参数，于是 /consciousness/flavorstyle、/consciousness/flavor、/consciousness/heart
    // 三条在独立服务里全 404（页面还在轮询 /api/heart，等于一直空转）。
    // 改成收全部参数：有 path + handler 的都挂上，和宿主那边行为一致。
    register(...specs) {
      let n = 0
      for (const spec of specs) {
        if (!spec || !spec.path || typeof spec.handler !== 'function') continue
        // T-P2-13：独立服务也走同一层访问审计（路径仍按 /consciousness/x 归类，req.url 是 /api/x 只影响取 sea 的 query）。
        const audited = withAccessAudit(spec, { via: 'server' })
        table.set(spec.path, { handler: audited.handler, kind: spec.kind || 'exact' })
        n++
      }
      if (!n) return () => {}
      return () => {}
    },
  },
  tools: { register: () => () => {} },
  workspaceRegistry: { get: () => null, list: () => [] },
  sessions: { get: () => null, list: () => [] },
  logger: { info() {}, warn() {}, error() {} },
}

let mounted = false
export function ensureMounted() {
  if (mounted) return table
  mounted = true
  mountRoutes(ctx)
  return table
}

export function routeTable() {
  return ensureMounted()
}

/** 旧路径 → 新路径：/consciousness/a/b → /api/a/b；/consciousness → / */
export function toApiPath(p) {
  if (p === '/consciousness' || p === '/consciousness/') return '/'
  if (p.startsWith('/consciousness/')) return '/api/' + p.slice('/consciousness/'.length)
  return p
}

/** 新路径 → 旧路径：/api/a → /consciousness/a */
export function toLegacyPath(p) {
  if (p === '/api' || p === '/api/') return '/consciousness'
  if (p.startsWith('/api/')) return '/consciousness/' + p.slice('/api/'.length)
  return p
}

/** 按新路径找 handler；找不到返回 null。 */
export function findHandler(apiPath) {
  const t = ensureMounted()
  const legacy = toLegacyPath(apiPath)
  const hit = t.get(legacy)
  return hit ? hit.handler : null
}

export function routeCount() {
  return ensureMounted().size
}
