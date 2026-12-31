#!/usr/bin/env node
/**
 * bin/shibai.mjs —— 通用版命令行（第 7 步）
 *
 *   shihai start [--port 7788]   起独立服务（页面 + 全部路由 + /api/*；路由数现场算，别在这儿抄数字）
 *   shihai proxy                 起 OpenAI 兼容反代（要 SHIHAI_UPSTREAM）
 *   shihai mcp                   起 MCP stdio（给 Claude Desktop / Cursor）
 *   shihai restore <源海> <新海> [--with-fetus]  从导出/全量 JSON 装回识海（无损；可带胎）
 *   shihai print [--q 关键词]     打印一次注入块，自己看
 *   shihai schema                 打印库版本号
 *   shihai version                打印包版本号（原来漏在头注外，实际有这条）
 *
 * 这些子命令都只是把 server/ 与 core/ 里的东西转出去，不实现业务。
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const cmd = args[0] || 'help'
const argOf = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null }

// 起服务前先看关键件在不在：缺了就说人话，别让用户对着 Node 堆栈发愣
const REQUIRED = [
  'core/index.mjs', 'core/inject.mjs', 'core/schema.mjs', 'core/data.mjs',
  'lib/store.js', 'lib/tools.js', 'lib/routes.js', 'lib/inject.js',
  'server/main.mjs', 'server/mcp.mjs', 'server/proxy.mjs',
  'assets/意识海.html',
]

function preflight() {
  const miss = REQUIRED.filter((f) => !existsSync(join(ROOT, f)))
  if (miss.length) {
    console.error('  包里缺东西，跑不起来：' + miss.join('、'))
    console.error('  这个包可能没解压完整，重新解压一次；还缺就是包坏了。')
    process.exit(4)
  }
}

const run = (file, extra = []) => {
  preflight()
  const p = spawn(process.execPath, [join(ROOT, file), ...extra], { stdio: 'inherit' })
  p.on('close', (c) => process.exit(c ?? 0))
}

switch (cmd) {
  case 'start': {
    const port = argOf('--port')
    run('server/main.mjs', port ? ['--port', port] : [])
    break
  }
  case 'proxy':
    run('server/proxy.mjs')
    break
  case 'mcp':
    run('server/mcp.mjs')
    break
  case 'restore': {
    // 从导出的全量 JSON 装回一个新海。源可以是识海名（读 ~/.dsh/consciousness-mirror/<名>/_data.full.json），
    // 也可以直接给 bin/sea-export.mjs 的整包 JSON 路径。目标不空就拒绝——绝不覆盖。
    // 2026-12-28：--with-fetus 等参数原样透传；胎只补缺、不覆盖已有。
    const a = args[1]
    const b = args[2]
    if (!a || !b) {
      console.error('  用法：shihai restore <源识海名或json路径> <新识海名> [--with-fetus]')
      process.exit(2)
    }
    run('bin/sea-restore.mjs', args.slice(1))
    break
  }
  case 'print': {
    const q = argOf('--q') || ''
    const { buildBootstrap } = await import(pathToFileURL(join(ROOT, 'core/inject.mjs')).href)
    const r = await buildBootstrap({ sea: argOf('--sea') || 'main', query: q, host: 'cli' })
    process.stdout.write(r.block + '\n')
    break
  }
  case 'schema': {
    const { SCHEMA_VERSION } = await import(pathToFileURL(join(ROOT, 'core/data.mjs')).href)
    console.log('  库版本 ' + SCHEMA_VERSION)
    break
  }
  case 'version': {
    const { readFileSync } = await import('node:fs')
    console.log('  ' + JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version)
    break
  }
  default:
    if (cmd !== 'help' && cmd !== '--help' && cmd !== '-h') {
      console.error('  不认识这个命令：' + cmd)
      console.error('  能用的就这几个，直接敲 shihai 看用法。')
      process.exit(2)
    }
    console.log(`识海通用版

  shihai start [--port 7788]   起独立服务
  shihai proxy                 起 OpenAI 兼容反代（要 SHIHAI_UPSTREAM）
  shihai mcp                   起 MCP stdio
  shihai restore <源> <新海> [--with-fetus]   从导出/全量 JSON 装回识海（可带胎）
  shihai print [--q 词]        打印一次注入块
  shihai schema                打印库版本号
  shihai version               打印包版本
`)
}
