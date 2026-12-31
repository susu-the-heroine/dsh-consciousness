#!/usr/bin/env node
/**
 * server/mcp.mjs —— MCP stdio 服务（第 3 步）
 *
 * 传输：一行一条 JSON-RPC 2.0（MCP 的 stdio 约定）。
 * 方法：initialize / notifications/initialized / ping /
 *       tools/list / tools/call / shutdown
 *
 * 工具不重写：tools/list 的 name/description/inputSchema 由 core/schema.mjs
 * 从 lib/tools*.js 生成；tools/call 直接打 core.callTool。所以通用版和
 * DSH 版共用同一份参数与执行函数，差不了。
 *
 * 用法：在客户端里配 command: node, args: [<此文件绝对路径>]
 */
import { createInterface } from 'node:readline'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { callTool } from '../core/index.mjs'
import { toolListPayload, toNativeName } from '../core/schema.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const VERSION = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version

const send = (msg) => process.stdout.write(JSON.stringify(msg) + '\n')
const ok = (id, result) => send({ jsonrpc: '2.0', id, result })
const err = (id, code, message) => send({ jsonrpc: '2.0', id, error: { code, message } })

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity })

// 按到达顺序串行处理：写和查挨着发的时候，查不会跑在写前面
let chain = Promise.resolve()

rl.on('line', (line) => {
  const text = line.trim()
  if (!text) return
  chain = chain.then(() => handleLine(text)).catch((e) => err(null, -32603, String((e && e.message) || e)))
})

async function handleLine(text) {
  let msg
  try { msg = JSON.parse(text) } catch { return err(null, -32700, '解析失败：不是 JSON') }

  const { id, method, params } = msg || {}

  try {
    if (method === 'initialize') {
      return ok(id, {
        protocolVersion: '2024-11-05',
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'shihai', version: VERSION },
      })
    }
    if (method === 'notifications/initialized' || method === 'initialized') return
    if (method === 'ping') return ok(id, {})
    if (method === 'tools/list') {
      return ok(id, { tools: toolListPayload() })
    }
    if (method === 'tools/call') {
      const name = params && params.name
      const args = (params && params.arguments) || {}
      if (!name) return err(id, -32602, '缺 name')
      const native = toNativeName(name)
      let result
      try {
        result = await callTool(native, args)
      } catch (e) {
        // 2026-12-04：报错原来只带**原生名**（客户端喊 `shihai_xxx`，回「没有这个工具：memory_xxx」），
        // 用的人拿这个名字去搜代码，一个都搜不到。谁调的就报谁的名字，顺手把原生名括一下。
        const msg = String((e && e.message) || e)
        if (msg.indexOf('没有这个工具') === 0) {
          return err(id, -32602, '没有这个工具：' + name + (name !== native ? '（原生名 ' + native + '）' : ''))
        }
        throw e
      }
      return ok(id, {
        content: [{ type: 'text', text: JSON.stringify(result) }],
        isError: result && result.ok === false ? true : false,
      })
    }
    if (method === 'shutdown') { ok(id, {}); process.exit(0) }
    return err(id, -32601, `不认识的方法：${method}`)
  } catch (e) {
    return err(id, -32603, String((e && e.message) || e))
  }
}

// stdin 关了也要等队列跑完再退，否则写记忆写到一半被切断
rl.on('close', () => { chain.finally(() => process.exit(0)) })
