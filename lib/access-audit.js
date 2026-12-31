/**
 * 访问审计（T-P2-13）
 * ==================
 *
 * 回答四个问题：谁、何时、读了/导出了/删了什么、走哪个口。
 *
 * 落点（都写进防篡改审计链，k:'access'；不落正文/查询词/令牌）：
 *   · 检索      lib/searchlog.js 的 logSearch() 落 a:'search'（ids=返回的卡号、qh=查询哈希、n=条数）
 *   · 导出      lib/mirror-export.js / bin/sea-export.mjs 落 a:'export'（n/归档数/脱敏档/目标/载荷 sha）
 *   · 导入恢复  bin/sea-restore.mjs、memory_import 落 a:'import'
 *   · 路由      index.js 挂的 webServer.register 统一包一层（lib/routes.js + fusion-mount 面板）：
 *               GET 读记忆=read、删/清=delete、导入/恢复=import、写=write；状态码/来源/海；
 *               /consciousness 旧星图页（整份 data 注进页面）与 /consciousness/home/real-v04-data.js 也记 read。
 *   · 工具      index.js 的 DSH 工具注册 + core/index.mjs 的 callTool：memory_list/story/trace/count/date/
 *               rhythm/analogy/ask/render/synthesize/... 记 read；memory_import 记 import；软藏记 archive。
 *               memory_search 由 logSearch 记，memory_export 由 exportMirror 记，避免一条动作记两遍。
 *   · 独立 API  server/main.mjs、bin/sea-api.mjs：每次工具/读取/导出/写入 + 401/403（peer 只记回环/来源地址）。
 *   · 边界拒绝  非回环 403、坏 token 401 记 a:'denied'，reason 只写 non-loopback / bad-token。
 *
 * 不记录：查询原文、卡片标题/正文、令牌、口令、绝对路径（目标只写逻辑名，如 mirror/main）。
 * "谁" = 本机 OS 账号 + 入口（via）+ 令牌指纹（可选）+ 会话 id 短哈希（可选）；单机单用户模型下
 * 它不是强身份认证，只是可对账的 actor 串。
 */
import { userInfo } from 'node:os'
import { createHash } from 'node:crypto'
import { audit } from './log.js'
import { qHash } from './log-min.js'
import { isLoopbackAddress, remoteAddressOf, tokenFingerprint } from './api-guard.js'

const SEA_RE = /^[\w\u4e00-\u9fa5-]{1,40}$/
const ACTION_RE = /^[a-z][a-z0-9_-]{0,29}$/
const HEX_RE = /^[0-9a-f]{12,64}$/

export function osUser() {
  try { return String(userInfo().username || '').slice(0, 40) || 'unknown' } catch { return 'unknown' }
}

const shortHash = (s, n = 8) => createHash('sha256').update(String(s || '')).digest('hex').slice(0, n)
const cleanText = (s, max = 80) => String(s == null ? '' : s).replace(/[\r\n\t]/g, ' ').slice(0, max)

/** actor 串：u:<OS 用户>;tok:<指纹>;sid:<会话短哈希>;via:<入口>。不落原始 token / 会话 id。 */
export function makeWho({ via = '', token = '', tokenFp = '', sid = '', user = '', tool = '' } = {}) {
  const parts = [`u:${cleanText(user || osUser(), 40)}`]
  const fp = tokenFp || (token ? tokenFingerprint(token) : '')
  if (fp) parts.push(`tok:${cleanText(fp, 16)}`)
  if (sid) parts.push(`sid:${shortHash(sid, 8)}`)
  if (tool) parts.push(`tool:${cleanText(tool, 30)}`)
  if (via) parts.push(`via:${cleanText(via, 20)}`)
  return parts.join(';')
}

export function actorFromReq(req, { via = 'http', token = '' } = {}) {
  const addr = remoteAddressOf(req)
  const loop = isLoopbackAddress(addr)
  return {
    who: makeWho({ via, token }),
    peer: loop ? 'loopback' : cleanText(addr || 'unknown', 40),
    loopback: loop,
  }
}

function safeSea(v) {
  const s = String(v == null ? '' : v).trim()
  return SEA_RE.test(s) ? s : ''
}

function safeIds(v) {
  if (!Array.isArray(v)) return undefined
  const out = []
  const seen = new Set()
  for (const x of v) {
    const n = Number(x)
    if (!Number.isFinite(n) || n <= 0 || seen.has(n)) continue
    seen.add(n); out.push(n)
    if (out.length >= 20) break
  }
  return out.length ? out : undefined
}

function pickNum(...vals) {
  for (const v of vals) {
    const n = Number(v)
    if (Number.isFinite(n) && n >= 0) return Math.min(1e9, Math.floor(n))
  }
  return undefined
}

function pickSha(v) {
  const s = String(v || '')
  return HEX_RE.test(s) ? s.slice(0, 16) : undefined
}

function cleanPath(p) {
  let s = String(p || '')
  const q = s.indexOf('?')
  if (q >= 0) s = s.slice(0, q)
  if (!s.startsWith('/')) s = '/' + s
  return cleanText(s, 80)
}

/**
 * 记一条访问事件。所有字段都过白名单；不认识的/超长的直接丢，不把正文带进来。
 * 返回实际落下的明细（给测试/调用方对账用），不代表写盘成功。
 */
export function auditAccess(ev = {}) {
  try {
    const action = ACTION_RE.test(String(ev.a || ev.action || '')) ? String(ev.a || ev.action) : 'access'
    const d = { a: action }
    const who = cleanText(ev.who, 100)
    d.who = who || makeWho({ via: ev.via || '' })
    if (ev.via) d.via = cleanText(ev.via, 20)
    const sea = safeSea(ev.sea)
    if (sea) d.sea = sea
    if (ev.tool) d.tool = cleanText(ev.tool, 40)
    if (ev.path) d.path = cleanPath(ev.path)
    if (ev.method) d.method = cleanText(String(ev.method).toUpperCase(), 10)
    if (ev.status != null) d.status = pickNum(ev.status)
    const n = pickNum(ev.n)
    if (n != null) d.n = n
    const ids = safeIds(ev.ids)
    if (ids) d.ids = ids
    if (ev.qh && /^[0-9a-f]{12}$/.test(String(ev.qh))) d.qh = String(ev.qh)
    const qLen = pickNum(ev.qLen)
    if (qLen != null) d.qLen = qLen
    const target = cleanText(ev.target, 80)
    if (target) d.target = target
    const sha = pickSha(ev.sha)
    if (sha) d.sha = sha
    if (ev.strong === true) d.strong = true
    if (ev.peer) d.peer = cleanText(ev.peer, 40)
    if (ev.denied === true || ev.ok === false || ev.err === true) d.denied = true
    if (ev.reason) d.reason = cleanText(ev.reason, 40)
    if (ev.note) d.note = cleanText(ev.note, 40)
    const ms = pickNum(ev.ms)
    if (ms != null && ms > 0) d.ms = ms
    audit('access', d)
    return d
  } catch {
    return null
  }
}

/** 检索访问（由 logSearch 调；查询词只进 qh/qLen，不落明文）。 */
export function auditSearchAccess({ sea, query, results, src, limit, actor } = {}) {
  try {
    const list = Array.isArray(results) ? results : []
    return auditAccess({
      a: 'search',
      who: actor && actor.who ? actor.who : makeWho({ via: src || 'tool', sid: actor && actor.sid }),
      via: src || 'tool',
      sea,
      n: list.length,
      ids: list.slice(0, 8).map((x) => x && x.id),
      qh: qHash(query),
      qLen: [...String(query || '')].length,
    })
  } catch { return null }
}

/** 导出访问。sha 是导出载荷的 sha256 前 16 位（用于「哪次导出」对账），不是正文。 */
export function auditExportAccess({ sea, n, archived, strong, target, sha, via, actor } = {}) {
  return auditAccess({
    a: 'export',
    who: actor && actor.who ? actor.who : makeWho({ via: via || 'tool', tokenFp: actor && actor.tokenFp }),
    via: via || 'tool',
    sea, n, target, sha, strong: strong === true,
    ...(archived != null ? { note: 'archived:' + pickNum(archived) } : {}),
  })
}

export function auditImportAccess({ sea, to, n, target, sha, via, actor, denied, reason } = {}) {
  return auditAccess({
    a: 'import',
    who: actor && actor.who ? actor.who : makeWho({ via: via || 'tool' }),
    via: via || 'tool',
    sea, n, target: target || (to ? 'sea/' + safeSea(to) : ''), sha,
    denied, reason,
  })
}

export function auditDeleteAccess({ sea, ids, n, target, via, actor, path, method, status } = {}) {
  return auditAccess({
    a: 'delete',
    who: actor && actor.who ? actor.who : makeWho({ via: via || 'http' }),
    via: via || 'http',
    sea, ids, n, target, path, method, status,
  })
}

export function auditDeniedAccess({ req, via, status = 403, reason = '', actor } = {}) {
  const a = actor || actorFromReq(req || {}, { via: via || 'http' })
  return auditAccess({
    a: 'denied', who: a.who, via: via || 'http', peer: a.peer, status,
    reason: reason || (status === 401 ? 'bad-token' : 'non-loopback'),
    denied: true,
  })
}

/* ------------------------------ 工具访问（DSH 注册 + core callTool） ------------------------------ */

const TOOL_ACTIONS = {
  memory_list: 'list',
  memory_story: 'read',
  memory_trace: 'read',
  memory_count: 'read',
  memory_date: 'read',
  memory_rhythm: 'read',
  memory_analogy: 'read',
  memory_ask: 'read',
  memory_render: 'read',
  memory_synthesize: 'read',
  memory_sediment: 'read',
  memory_sea: 'read',
  memory_promise: 'read',
  memory_archive: 'archive',
  memory_import: 'import',
}
export const AUDITED_TOOLS = new Set(Object.keys(TOOL_ACTIONS))

/** 动作归类；返回空串表示不在这里记（search 由 logSearch 记、export 由 exportMirror 记）。 */
export function toolActionOf(name, args = {}) {
  const a = String((args && args.action) || '').toLowerCase()
  if (name === 'memory_promise' && a && a !== 'list') return ''
  if (name === 'memory_sediment' && a && a !== 'list') return ''
  if (name === 'memory_sea' && a && a !== 'list') return ''
  return TOOL_ACTIONS[name] || ''
}

/** 从工具返回里只抠数量/卡号，不碰正文/标题。 */
export function extractResultAccess(result) {
  const out = {}
  if (!result || typeof result !== 'object') return out
  const arrs = [
    Array.isArray(result.items) ? result.items : null,
    Array.isArray(result.cards) ? result.cards : null,
    Array.isArray(result.ids) ? result.ids : null,
    result.data && Array.isArray(result.data.items) ? result.data.items : null,
    result.data && Array.isArray(result.data.cards) ? result.data.cards : null,
    result.data && Array.isArray(result.data.ids) ? result.data.ids : null,
    Array.isArray(result.top) ? result.top : null,
  ].filter(Boolean)
  const ids = []
  for (const a of arrs) {
    for (const x of a) {
      const id = x && typeof x === 'object' ? Number(x.id) : Number(x)
      if (Number.isFinite(id) && id > 0) ids.push(id)
      if (ids.length >= 20) break
    }
    if (ids.length) break
  }
  if (ids.length) out.ids = ids
  const n = pickNum(
    result.n, result.count, result.total, result.size,
    result.data && result.data.total, result.data && result.data.count,
    arrs.length ? arrs[0].length : undefined,
  )
  if (n != null) out.n = n
  if (result.sea && safeSea(result.sea)) out.sea = safeSea(result.sea)
  if (result.ok === false) out.ok = false
  return out
}

/** 记一次工具访问（谁调了哪个工具、哪片海、读了几条/哪几张卡）。审计失败不影响工具返回。 */
export function auditToolAccess({ name, args = {}, exec = {}, result, error, ms, via = 'tool' } = {}) {
  try {
    const action = toolActionOf(name, args)
    if (!action) return null
    const sea = safeSea(args && args.sea) || safeSea(exec && exec.sea) || safeSea(result && result.sea)
    const sid = (exec && (exec.sessionId || exec.sid || exec.session)) || ''
    const ra = extractResultAccess(result)
    const isImport = action === 'import'
    return auditAccess({
      a: action,
      who: makeWho({ via, sid, tool: name }),
      via,
      tool: name,
      sea: sea || (isImport ? '' : ''),
      n: ra.n,
      ids: ra.ids,
      target: isImport && args && args.to ? 'sea/' + safeSea(args.to) : '',
      denied: !!error || ra.ok === false,
      ms,
    })
  } catch { return null }
}

/** 给工具对象套一层访问审计（只包需要记的；不改 name/description/parameters）。 */
export function wrapToolForAudit(tool, { via = 'tool' } = {}) {
  if (!tool || !AUDITED_TOOLS.has(tool.name) || typeof tool.execute !== 'function') return tool
  return {
    ...tool,
    execute: async (args = {}, exec = {}) => {
      const t0 = Date.now()
      let res
      let err = null
      try {
        res = await tool.execute(args, exec)
        return res
      } catch (e) {
        err = e
        throw e
      } finally {
        try { auditToolAccess({ name: tool.name, args, exec, result: res, error: err, ms: Date.now() - t0, via }) } catch {}
      }
    },
  }
}

/* ------------------------------ 路由访问（index.js 的 webServer.register 包一层） ------------------------------ */

const POLL_OR_META_RE = /^\/consciousness\/(?:body-tick|body-data|body|heart(?:\.png)?|core(?:\/|$)|spontaneous|update-check|health|inner\/mood|rhythm-data|slow-data|skin|voice|speak|visitor|fake-dsh|temperament|quality)/
const STATIC_EXT_RE = /\.(?:css|map|png|jpe?g|webp|gif|svg|ico|woff2?|ttf|mp4|webm)$/i
const DATA_JS_RE = /\/(?:real-v04-data|data)\.js$/
// 面板主题脚本/样式（不含数据）——这些都是纯前端代码，不记
const PANEL_STATIC_JS_RE = /^\/consciousness\/home\/(?:v04-|proposals|sea-ui|cine-orb|stage-art|cinema|clean|calm)/

/** 该不该记这条路由；纯轮询/静态资源/模板页不记，旧星图页与数据 js 要记（含整份记忆）。 */
export function shouldAuditRoute(path) {
  const p = cleanPath(path)
  if (!p.startsWith('/consciousness') && !p.startsWith('/sea-demo')) return false
  if (p.startsWith('/sea-demo')) return false
  if (p === '/consciousness/home' || p === '/consciousness/home/') return false
  if (p === '/consciousness/heart.png') return false
  if (POLL_OR_META_RE.test(p)) return false
  if (STATIC_EXT_RE.test(p)) return false
  if (p.endsWith('.js') && !DATA_JS_RE.test(p) && !p.startsWith('/consciousness/home/api/')) return false
  if (PANEL_STATIC_JS_RE.test(p)) return false
  return true
}

/** 路由 → 动作。 */
export function classifyRoute(path, method = 'GET') {
  const p = cleanPath(path)
  const m = String(method || 'GET').toUpperCase()
  if (/\/api\/search$/.test(p)) return 'search'
  if (/(?:\/delete|\/purge|\/card\/action)/.test(p)) return m === 'GET' ? 'read' : 'delete'
  if (/(?:\/import|\/restore|identity\/import)/.test(p)) return 'import'
  if (/identity\/export/.test(p)) return 'export'
  if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS') return 'read'
  return 'write'
}

export function seaFromReq(req, fallback = '') {
  try {
    const u = new URL(String((req && req.url) || fallback || '/'), 'http://x')
    const s = safeSea(u.searchParams.get('sea') || u.searchParams.get('id'))
    if (s) return s
  } catch {}
  try { const s = safeSea(req && req.body && req.body.sea); if (s) return s } catch {}
  return ''
}

/**
 * 包一个 webServer.register 的 spec：进入时记谁/何时/哪个口/哪片海，结束时补状态码。
 * 不改处理函数语义；审计写失败绝不拖垮请求。
 */
export function withAccessAudit(spec, { via = 'route' } = {}) {
  if (!spec || typeof spec.handler !== 'function') return spec
  const path = String(spec.path || '')
  if (!shouldAuditRoute(path)) return spec
  const orig = spec.handler
  return {
    ...spec,
    handler: (req, res) => {
      const method = String((req && req.method) || 'GET').toUpperCase()
      const action = classifyRoute(path, method)
      const actor = actorFromReq(req, { via })
      const sea = seaFromReq(req, path)
      let status = 0
      let done = false
      const finish = () => {
        if (done) return
        done = true
        try {
          auditAccess({
            a: action, who: actor.who, via, sea, path, method, status: status || undefined,
            peer: actor.peer,
            denied: status === 401 || status === 403,
          })
        } catch {}
      }
      try {
        if (res && typeof res.writeHead === 'function') {
          const wh = res.writeHead
          res.writeHead = function (code, ...rest) { if (!status) status = Number(code) || 0; return wh.apply(this, [code, ...rest]) }
        }
        if (res && typeof res.end === 'function') {
          const ed = res.end
          res.end = function (...args) { try { finish() } catch {} ; return ed.apply(this, args) }
        }
      } catch {}
      try {
        const r = orig.call(this, req, res)
        if (r && typeof r.then === 'function') r.then(() => { if (!done) finish() }, () => { try { finish() } catch {} })
        return r
      } catch (e) {
        if (!status) status = 500
        finish()
        throw e
      }
    },
  }
}

export default {
  auditAccess, auditSearchAccess, auditExportAccess, auditImportAccess, auditDeleteAccess, auditDeniedAccess,
  auditToolAccess, wrapToolForAudit, toolActionOf, extractResultAccess, withAccessAudit,
  shouldAuditRoute, classifyRoute, seaFromReq, makeWho, actorFromReq, osUser,
}
