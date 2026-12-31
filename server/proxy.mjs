#!/usr/bin/env node
/**
 * server/proxy.mjs —— OpenAI 兼容反代（第 4 步：满血注入）
 *
 * 客户端把 base URL 指到 http://127.0.0.1:7789/v1，请求进来先按最后一条
 * 用户消息取注入块，塞成 system 的第一段，再原样转发给上游。
 * 流式（stream:true）直接管道回传，不改一个字节。
 *
 * 环境变量：
 *   SHIHAI_UPSTREAM   上游地址，例 https://api.deepseek.com/v1（必填）
 *   SHIHAI_PROXY_PORT 监听端口，默认 7789
 *   SHIHAI_SEA        用哪片海，默认 main
 *
 * 用法：SHIHAI_UPSTREAM=... node server/proxy.mjs
 */
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildBootstrap } from '../core/inject.mjs'
import { isLoopbackRequest, remoteAddressOf } from '../lib/api-guard.js'
import { auditAccess, makeWho } from '../lib/access-audit.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const VERSION = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version
const UPSTREAM = (process.env.SHIHAI_UPSTREAM || '').replace(/\/$/, '')
const PORT = Number(process.env.SHIHAI_PROXY_PORT || 7789)
const SEA = process.env.SHIHAI_SEA || 'main'

if (!UPSTREAM) {
  console.error('  缺 SHIHAI_UPSTREAM。例：SHIHAI_UPSTREAM=https://api.deepseek.com/v1 node server/proxy.mjs')
  process.exit(2)
}

const readBody = async (req) => {
  const chunks = []
  for await (const c of req) chunks.push(c)
  return Buffer.concat(chunks).toString('utf8')
}

const lastUserText = (messages) => {
  if (!Array.isArray(messages)) return ''
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (m && m.role === 'user') {
      if (typeof m.content === 'string') return m.content
      if (Array.isArray(m.content)) return m.content.map((x) => x && x.text ? x.text : '').join(' ')
    }
  }
  return ''
}

const server = createServer(async (req, res) => {
  // T-P2-13：非回环一律 403，并进访问审计（来源地址只记 peer，不记正文/上游 key）。
  if (!isLoopbackRequest(req)) {
    try { auditAccess({ a: 'denied', who: makeWho({ via: 'proxy' }), via: 'proxy', path: req.url || '/', method: req.method || 'GET', status: 403, peer: remoteAddressOf(req) || 'unknown', reason: 'non-loopback', denied: true }) } catch {}
    res.writeHead(403); return res.end('只允许本机')
  }

  const url = new URL(req.url || '/', 'http://127.0.0.1')

  if (req.method === 'GET' && url.pathname === '/v1/models') {
    try {
      const r = await fetch(UPSTREAM + '/models', { headers: { authorization: String(req.headers.authorization || '') } })
      const text = await r.text()
      res.writeHead(r.status, { 'content-type': 'application/json; charset=utf-8' })
      return res.end(text)
    } catch (e) {
      res.writeHead(502, { 'content-type': 'application/json; charset=utf-8' })
      return res.end(JSON.stringify({ error: { message: String(e.message || e) } }))
    }
  }

  if (req.method === 'POST' && /\/v1\/(chat\/completions|completions|responses)$/.test(url.pathname)) {
    let body
    try { body = JSON.parse(await readBody(req)) } catch {
      res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' })
      return res.end(JSON.stringify({ error: { message: '不是合法 JSON' } }))
    }

    const legacy = /\/completions$/.test(url.pathname) && !/chat\/completions$/.test(url.pathname)
    if (!legacy) {
      const q = lastUserText(body.messages)
      const { block } = await buildBootstrap({ sea: SEA, query: q, host: 'proxy' })
      if (block) {
        body.messages = Array.isArray(body.messages) ? body.messages : []
        body.messages.unshift({ role: 'system', content: block })
      }
    }

    const headers = {
      'content-type': 'application/json; charset=utf-8',
      accept: String(req.headers.accept || 'application/json'),
    }
    if (req.headers.authorization) headers.authorization = String(req.headers.authorization)
    if (req.headers['x-api-key']) headers['x-api-key'] = String(req.headers['x-api-key'])

    try {
      const upstream = await fetch(UPSTREAM + url.pathname.replace(/^\/v1/, ''), {
        method: 'POST', headers, body: JSON.stringify(body),
      })
      const ct = upstream.headers.get('content-type') || 'application/json; charset=utf-8'
      res.writeHead(upstream.status, { 'content-type': ct, 'cache-control': 'no-store' })
      if (upstream.body) {
        for await (const chunk of upstream.body) res.write(chunk)
      }
      return res.end()
    } catch (e) {
      res.writeHead(502, { 'content-type': 'application/json; charset=utf-8' })
      return res.end(JSON.stringify({ error: { message: '上游连不上：' + String(e.message || e) } }))
    }
  }

  if (url.pathname === '/health') {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
    return res.end(JSON.stringify({ ok: true, app: 'shihai-proxy', version: VERSION, upstream: UPSTREAM, sea: SEA }))
  }

  res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify({ error: { message: '没有这个路径：' + url.pathname } }))
})

// 2026-12-04 审计：端口被占时这里原来直接抛栈（server.on('error') 一个都没有），
// 和 server/main.mjs 那边「给一句人话 + 退出码」的做法不一致。补齐。
server.on('error', (e) => {
  if (e && e.code === 'EADDRINUSE') {
    console.error(`  端口 ${PORT} 被占了：可能已经开着一个反代。换个端口：SHIHAI_PROXY_PORT=7790 node server/proxy.mjs`)
    process.exit(3)
  }
  console.error('  反代起不来：' + String((e && e.message) || e))
  process.exit(2)
})

server.listen(PORT, '127.0.0.1', () => {
  console.log(`  识海反代起在 http://127.0.0.1:${PORT}/v1 · 上游 ${UPSTREAM} · 海 ${SEA}`)
})
