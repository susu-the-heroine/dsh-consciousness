#!/usr/bin/env node
/**
 * server/main.mjs —— 识海独立服务（第 2 步起点）
 *
 * 本轮先立三样，够冒烟就停：
 *   GET /api/health   版本、工具数、海列表
 *   GET /             页面（assets/意识海.html，原文件直出）
 *   其余路径          404，并说明「路由还没挂」
 *
 * 鉴权：读 ~/.shihai/token（没有就生成，0600），除 /api/health 与页面外都要 Bearer。
 * 只监听 127.0.0.1；非本机来源一律 403。
 *
 * 用法：node server/main.mjs [--port 7788]
 */
import { createServer } from 'node:http'
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, statSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { listTools, callTool, TOOL_COUNT } from '../core/index.mjs'
import { toolListPayload } from '../core/schema.mjs'
import { findHandler, routeCount, toLegacyPath } from './routes.mjs'
import { HOME, SEAS_DIR } from '../lib/paths.js'
import { isLoopbackRequest, remoteAddressOf, ensureTokenFile, createTokenWatcher, authOk, bearerOf, tokenFingerprint } from '../lib/api-guard.js'
import { auditAccess, auditDeniedAccess, auditExportAccess, makeWho } from '../lib/access-audit.js'
import { createHash } from 'node:crypto'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const argv = process.argv.slice(2)
const portArg = argv.indexOf('--port')
const PORT = portArg >= 0 ? Number(argv[portArg + 1]) : 7788

const STATE_DIR = join(HOME, '.shihai')
const TOKEN_FILE = join(STATE_DIR, 'token')
const PID_FILE = join(STATE_DIR, 'pid')
const PORT_FILE = join(STATE_DIR, 'port')

mkdirSync(STATE_DIR, { recursive: true })
// T-P2-13：统一走 api-guard——0600（POSIX）、旧文件收权限、mtime 热加载（rotate-token 后旧 token 立即失效）。
const _tokInit = ensureTokenFile(TOKEN_FILE)
const _tokenWatch = createTokenWatcher(TOKEN_FILE, { initial: _tokInit.token })
const currentToken = () => _tokenWatch.current()
writeFileSync(PID_FILE, String(process.pid))
writeFileSync(PORT_FILE, String(PORT))

const version = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version

function seasList() {
  const dir = SEAS_DIR
  try {
    return readdirSync(dir).filter((n) => statSync(join(dir, n)).isDirectory())
  } catch { return [] }
}

const json = (res, code, obj) => {
  const body = JSON.stringify(obj)
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(body)
}

const server = createServer(async (req, res) => {
  if (!isLoopbackRequest(req)) {
    // T-P2-13：非回环 403，并进访问审计（记来源地址/路径，不记正文/令牌）。
    try { auditAccess({ a: 'denied', who: makeWho({ via: 'server' }), via: 'server', path: req.url || '/', method: req.method || 'GET', status: 403, peer: remoteAddressOf(req) || 'unknown', reason: 'non-loopback', denied: true }) } catch {}
    return json(res, 403, { ok: false, error: '只允许本机访问' })
  }

  const url = new URL(req.url || '/', 'http://127.0.0.1')
  const p = url.pathname
  const tokFp = () => tokenFingerprint(bearerOf(req))
  const deny = (code) => {
    try {
      if (code === 401) auditDeniedAccess({ req, via: 'server', status: 401, reason: 'bad-token', actor: { who: makeWho({ via: 'server', tokenFp: tokFp() }), peer: 'loopback' } })
      else auditAccess({ a: 'denied', who: makeWho({ via: 'server', tokenFp: tokFp() }), via: 'server', path: p, method: req.method || 'GET', status: code, peer: 'loopback', denied: true, reason: 'http-' + code })
    } catch {}
    return json(res, code, { ok: false, error: code === 401 ? '要 token' : '拒绝' })
  }

  if (p === '/api/health') {
    return json(res, 200, {
      ok: true, app: 'shihai', version, tools: TOOL_COUNT, seas: seasList(),
      pid: process.pid, host: '127.0.0.1', port: PORT,
    })
  }

  if (p === '/api/tools') {
    if (!authOk(req, currentToken(), { allowCustomHeader: false })) return deny(401)
    if (req.method === 'POST') {
      const chunks = []
      for await (const c of req) chunks.push(c)
      let body = {}
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') } catch {}
      const name = String(body.name || body.tool || '').replace(/^shihai_/, 'memory_')
      if (!name) return json(res, 400, { ok: false, error: '缺 name' })
      try {
        const out = await callTool(name, body.arguments || body.args || {})
        return json(res, 200, out)
      } catch (e) {
        return json(res, 200, { ok: false, error: String((e && e.message) || e) })
      }
    }
    return json(res, 200, { ok: true, tools: toolListPayload() })
  }

  if (p === '/api/bootstrap') {
    if (!authOk(req, currentToken(), { allowCustomHeader: false })) return deny(401)
    const { buildBootstrap } = await import('../core/inject.mjs')
    const sea = url.searchParams.get('sea') || 'main'
    const out = await buildBootstrap({
      sea,
      query: url.searchParams.get('q') || '',
      host: 'http',
    })
    try { auditAccess({ a: 'read', who: makeWho({ via: 'server', tokenFp: tokFp() }), via: 'server', sea, path: p, method: req.method || 'GET', status: 200 }) } catch {}
    return json(res, 200, out)
  }

  if (p === '/api/export.jsonl') {
    if (!authOk(req, currentToken(), { allowCustomHeader: false })) return deny(401)
    const { exportJSONL } = await import('../core/data.mjs')
    const sea = url.searchParams.get('sea') || 'main'
    const out = exportJSONL(sea)
    try {
      const body = String(out.jsonl || '')
      const n = body.split(/\r?\n/).filter(Boolean).length
      auditExportAccess({ sea, n, target: 'export-jsonl/' + sea, sha: createHash('sha256').update(body).digest('hex').slice(0, 16), via: 'server' })
    } catch {}
    res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8' })
    return res.end(out.jsonl)
  }

  if (p === '/api/schema') {
    const { SCHEMA_VERSION } = await import('../core/data.mjs')
    return json(res, 200, { ok: true, schemaVersion: SCHEMA_VERSION })
  }

  // 64 个路由：/api/x 找到就交给原 handler，找不到再往下走
  const handler = findHandler(p)
  if (handler) {
    if (req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH') {
      const chunks = []
      for await (const c of req) chunks.push(c)
      const raw = Buffer.concat(chunks).toString('utf8')
      req.rawBody = raw
      try { req.body = raw ? JSON.parse(raw) : {} } catch { req.body = {} }
      // 2026-12-04：上面这一读把流读空了。可 lib/routes.js 里有十来个 POST handler
      // 还是自己 `for await (const chunk of req)` 读体——到这儿只能读到空，于是
      // 「按备份恢复」在独立服务里永远回 400「备份名不合法」。把体接回流里，谁爱读谁读。
      req[Symbol.asyncIterator] = async function* () {
        if (raw) yield Buffer.from(raw)
      }
    }
    try {
      return await handler(req, res)
    } catch (e) {
      return json(res, 500, { ok: false, error: String((e && e.message) || e), route: p })
    }
  }

  if (p.startsWith('/api/')) {
    return json(res, 404, {
      ok: false,
      error: `没有这个接口：${p}`,
      hint: `共挂 ${routeCount()} 个路由；旧前缀 ${toLegacyPath(p)} 也认`,
    })
  }

  if (p === '/' || p === '/index.html') {
    const html = join(ROOT, 'assets', '意识海.html')
    if (!existsSync(html)) return json(res, 500, { ok: false, error: '页面文件不在' })
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
    return res.end(readFileSync(html))
  }

  return json(res, 404, {
    ok: false,
    error: `路由还没挂：${p}`,
    // 2026-12-04 审计：这句还是「64 个路由在下一步挂」的老话——上面第 120 行早挂上了（routeCount() 个）。
    // 挂着的话就该说挂了几个，别让调接口的人以为只能打三个。
    hint: `共挂 ${routeCount()} 个路由（/api/ 前缀），另外 /api/health、/api/tools、/ 也认`,
  })
})

server.on('error', (e) => {
  if (e && e.code === 'EADDRINUSE') {
    console.error(`  端口 ${PORT} 被占了：可能已经开着一个识海，或者别的程序在用它。`)
    // 2026-12-05：用户装的是命令 `shihai`，不是仓库里的 `node bin/shibai.mjs`——提示给能直接敲的那条。
    console.error(`  换个端口：shihai start --port 7789`)
    process.exit(3)
  }
  console.error('  服务起不来：' + String((e && e.message) || e))
  process.exit(2)
})

server.listen(PORT, '127.0.0.1', () => {
  console.log(`  识海服务起在 http://127.0.0.1:${PORT}`)
  console.log(`  版本 ${version} · 工具 ${TOOL_COUNT} 个 · token 在 ${TOKEN_FILE}`)
  console.log(`  pid ${process.pid} · 健康检查 /api/health`)
})

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => { try { server.close() } catch {} ; process.exit(0) })
}
