#!/usr/bin/env node
/** 全自动启动 CLI（和插件启动时跑的是同一个 autoBootstrap）：新用户白板；老用户先按白名单备份（旧海 data/meta/pins/handoff/raw/*.jsonl + 旧胎白名单 + 绑定/旧 pins；不含 provider/key/token/lease/bak/pid/vectors/memory.db 等密钥/缓存），再迁；旧根只读不删。 */
import { autoBootstrap } from '../lib/fusion-bootstrap.js'

const args = new Set(process.argv.slice(2))
if (args.has('--help') || args.has('-h')) {
  console.log('用法：node scripts/auto-bootstrap.mjs [--force] [--quiet-ms=30000]')
  console.log('  --force      旧根刚刚还在写也强制迁（默认先等 30 秒；旧进程没停时别用）')
  console.log('  默认只读旧根、先按白名单备份（旧海 data/meta/pins/handoff/raw/*.jsonl + 旧胎白名单 + 绑定/旧 pins；不含密钥/缓存），再迁；旧根一条不删')
  process.exit(0)
}
const quietArg = [...args].find((a) => a.startsWith('--quiet-ms='))
const quietMs = quietArg ? Number(quietArg.split('=')[1]) : undefined
const rep = autoBootstrap({ force: args.has('--force'), ...(Number.isFinite(quietMs) ? { quietMs } : {}) })
console.log(JSON.stringify(rep, null, 2))
if (rep.mode === 'partial' || (rep.migrated.length === 0 && rep.mode === 'migrated')) process.exitCode = 1
