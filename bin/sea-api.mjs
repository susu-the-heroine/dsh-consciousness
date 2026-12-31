#!/usr/bin/env node
/**
 * 识海 · 本地 HTTP 接口（v1）
 * ==========================
 *
 * 别的程序不用装 DSH 也能查这套记忆。用的是同一套工具实现（memory_search /
 * memory_list / memory_add / memory_sea），不是另写一套检索——避免「两套答案」。
 *
 *   node bin/sea-api.mjs --port 8765
 *
 * 鉴权：本机回环 + Bearer token。token 自动生成在
 *   ~/.dsh/consciousness-api-token
 * 端口：默认 8765，只绑 127.0.0.1。非回环来源 403（T-P2-13：即使将来被反代/隧道接进来也拒）。
 * 写入：默认只读；要写入设 SEA_API_WRITE=1（或 --allow-write）。
 * T-P2-13：token 文件 0600（POSIX）+ mtime 热加载——scripts/rotate-token.mjs 换完 token，
 *          旧 token 下一次请求就失效，不用重启。访问/导出/写入/拒绝都进审计链，不落正文/令牌。
 *
 * 端点：
 *   GET  /health                    -> { ok, version, write }（不带鉴权，给探活）
 *   GET  /seas                      -> 识海列表
 *   POST /search  {query, sea, limit, review}
 *   POST /list    {sea, limit}
 *   POST /write   {title, text, sea, ...}   （需写入开关）
 */
import http from 'node:http'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const LIB = join(HERE, '..', 'lib')

// 2026-12-04 审计：同一个 tools.js 被 import 了两次（第二次只为拿 addTool），
// 手拼的 `file:///` 还绕过了 paths 那套；HOME 也是自己拼的。三样一起收。
const { fileUrl, HOME } = await import('../lib/paths.js')
const { searchTool, listTool, seaTool, addTool } = await import(fileUrl(join(LIB, 'tools.js')))
const { readSea } = await import(fileUrl(join(LIB, 'store-js.js')))
const { isLoopbackRequest, remoteAddressOf, ensureTokenFile, createTokenWatcher, authOk, bearerOf, tokenFingerprint } = await import(fileUrl(join(LIB, 'api-guard.js')))
const { auditAccess, auditDeniedAccess, makeWho } = await import(fileUrl(join(LIB, 'access-audit.js')))

const TOKEN_FILE = join(HOME, '.dsh', 'consciousness-api-token')

const argv = process.argv.slice(2)
const arg = (name, fallback) => {
  const i = argv.indexOf('--' + name)
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback
}
const PORT = Number(arg('port', process.env.SEA_API_PORT || 8765))
const WRITE = argv.includes('--allow-write') || process.env.SEA_API_WRITE === '1'

function loadToken() {
  // T-P2-13：mkdir + 0600（POSIX）+ 老文件收权限，统一走 api-guard。
  return ensureTokenFile(TOKEN_FILE, { create: true }).token
}
const TOKEN = loadToken()
const _tokenWatch = createTokenWatcher(TOKEN_FILE, { initial: TOKEN })
const currentToken = () => _tokenWatch.current()

const json = (res, code, obj) => {
  const body = JSON.stringify(obj)
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(body), 'cache-control': 'no-store' })
  res.end(body)
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = ''
    req.on('data', (c) => {
      raw += c
      if (raw.length > 1024 * 1024) reject(new Error('body too large'))
    })
    req.on('end', () => {
      if (!raw.trim()) return resolve({})
      try { resolve(JSON.parse(raw)) } catch { reject(new Error('bad json')) }
    })
    req.on('error', reject)
  })
}

const auth = (req) => authOk(req, currentToken(), { allowCustomHeader: true })

const server = http.createServer(handler)

/** 给测试用：不 listen，自己决定端口 */
export { server, TOKEN, loadToken, handler }
export function createServer() {
  return http.createServer(handler)
}

async function handler(req, res) {
  try {
    // T-P2-13：非回环 403（即使只绑 127.0.0.1，反代/隧道打进来也拒），并记一条拒绝审计。
    if (!isLoopbackRequest(req)) {
      try { auditAccess({ a: 'denied', who: makeWho({ via: 'sea-api' }), via: 'sea-api', path: req.url || '/', method: req.method || 'GET', status: 403, peer: remoteAddressOf(req) || 'unknown', reason: 'non-loopback', denied: true }) } catch {}
      return json(res, 403, { ok: false, error: '只允许本机访问' })
    }
    const url = new URL(req.url, 'http://127.0.0.1')
    const tokFp = () => tokenFingerprint(bearerOf(req))
    if (url.pathname === '/health') {
      // 2026-11-21：版本原先是写死的「0.4.8」，包早到 0.4.11 了——健康检查报的号是假的。
      // 改成读包清单，别再手写。
      let _ver = 'unknown'
      try {
        const _pkg = JSON.parse(readFileSync(join(HERE, '..', 'package.json'), 'utf8'))
        _ver = String(_pkg.version || 'unknown')
      } catch {}
      return json(res, 200, { ok: true, version: _ver, write: WRITE })
    }
    if (!auth(req)) {
      try { auditDeniedAccess({ req, via: 'sea-api', status: 401, reason: 'bad-token', actor: { who: makeWho({ via: 'sea-api', tokenFp: tokFp() }), peer: 'loopback' } }) } catch {}
      return json(res, 401, { ok: false, error: 'unauthorized' })
    }
    const who = () => makeWho({ via: 'sea-api', tokenFp: tokFp() })
    if (url.pathname === '/memories' && req.method === 'GET') {
      // 只读全量列表：给别的程序做一次性 bootstrap。不写、不删、不碰检索。
      const sea = String(url.searchParams.get('sea') || 'main')
      const limit = Math.max(1, Math.min(500, Number(url.searchParams.get('limit')) || 200))
      const offset = Math.max(0, Math.max(0, Number(url.searchParams.get('cursor') || url.searchParams.get('offset')) || 0))
      const d = readSea(sea)
      if (!d || !Array.isArray(d.points)) return json(res, 404, { ok: false, error: '没有这个识海：' + sea })
      const alive = d.points.filter((p) => p && !p.dead && !p.archived)
      const slice = alive.slice(offset, offset + limit).map((p) => ({
        id: String(p.id ?? ''),
        text: String(p.text || p.body || p.content || p.title || ''),
        title: String(p.title || ''),
        ts: p.born || p.ts || null,
        kind: p.kind || 'fact',
        importance: p.imp ?? null,
      }))
      const next = offset + limit < alive.length ? String(offset + limit) : ''
      try { auditAccess({ a: 'read', who: who(), via: 'sea-api', sea, path: '/memories', method: 'GET', status: 200, n: slice.length, ids: slice.map((x) => Number(x.id)) }) } catch {}
      return json(res, 200, { ok: true, result: { items: slice, next, total: alive.length } })
    }
    if (url.pathname === '/seas' && req.method === 'GET') {
      const r = await seaTool.execute({ action: 'list' })
      try { auditAccess({ a: 'read', who: who(), via: 'sea-api', path: '/seas', method: 'GET', status: 200, target: 'seas' }) } catch {}
      return json(res, 200, { ok: true, result: r })
    }
    if (req.method === 'POST') {
      const body = await readBody(req)
      if (url.pathname === '/search') {
        const r = await searchTool.execute({
          query: String(body.query || ''),
          sea: body.sea,
          limit: body.limit,
          review: body.review === undefined ? false : !!body.review,
        })
        // 检索访问由 logSearch 落（a:search + 命中 ids/qh）；这里不再重复记。
        return json(res, 200, { ok: true, result: r })
      }
      if (url.pathname === '/list') {
        const r = await listTool.execute({ sea: body.sea, limit: body.limit, open: body.open, rule: body.rule })
        try { auditAccess({ a: 'list', who: who(), via: 'sea-api', sea: body.sea, path: '/list', method: 'POST', status: 200, tool: 'memory_list' }) } catch {}
        return json(res, 200, { ok: true, result: r })
      }
      if (url.pathname === '/write') {
        if (!WRITE) {
          try { auditAccess({ a: 'denied', who: who(), via: 'sea-api', sea: body.sea, path: '/write', method: 'POST', status: 403, reason: 'write-disabled', denied: true }) } catch {}
          return json(res, 403, { ok: false, error: 'write disabled' })
        }
        const r = await addTool.execute({ ...body })
        try { auditAccess({ a: 'write', who: who(), via: 'sea-api', sea: body.sea, path: '/write', method: 'POST', status: 200, tool: 'memory_add', n: 1, target: body.sea ? 'sea/' + String(body.sea).slice(0, 40) : '' }) } catch {}
        return json(res, 200, { ok: true, result: r })
      }
    }
    return json(res, 404, { ok: false, error: 'not found' })
  } catch (e) {
    return json(res, 500, { ok: false, error: String((e && e.message) || e) })
  }
}

// 只有直接跑这个文件时才监听；被测试 import 时不动端口
const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]
if (isMain) {
  server.listen(PORT, '127.0.0.1', () => {
    console.log(`识海接口: http://127.0.0.1:${PORT}`)
    console.log(`token 文件: ${TOKEN_FILE}`)
    console.log(`写入: ${WRITE ? '开' : '关（只读）'}`)
  })
}
