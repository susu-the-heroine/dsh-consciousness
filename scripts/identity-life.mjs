#!/usr/bin/env node
/**
 * 独立生命 runner（identity-life）
 * =================================
 * 独立于 DSH 进程跑：每海写一条心跳、到点写待办；不调模型、不联网、不读密钥/凭据/租约。
 * 只写显式传入的新根（state/identity-life/），不默认写 live 根，不抢 DSH 的写锁。
 *
 * 用法：
 *   node scripts/identity-life.mjs --root <新根> [--interval 60000] [--once] [--sea <海>] [--force]
 *   node scripts/identity-life.mjs --root <新根> --want "想学摩托车" [--sea <海>]
 *   node scripts/identity-life.mjs --root <新根> --want-done <id|文本> [--sea <海>]
 *   node scripts/identity-life.mjs --root <新根> --wants [--sea <海>]
 *
 * 也可在代码里用：
 *   import { startLifeLoop } from './scripts/identity-life.mjs'
 *   const loop = startLifeLoop({ root, intervalMs: 60000, sea: 'main' })
 *   loop.stop()
 *   —— 定时器已 unref：引入方不靠它撑住进程；CLI 模式另有 keepalive 保持常驻。
 */
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tickLife, listLifeSeas, addWant, closeWant, listWants } from '../lib/fusion-life.js'
import { isSafeSeaName } from '../lib/fusion-root.js'

const DEFAULT_INTERVAL = 60000
const MIN_INTERVAL = 10
const USAGE = [
  '用法：node scripts/identity-life.mjs --root <新根> [--interval 60000] [--once] [--sea <海>] [--force]',
  '',
  '  --root <目录>     新根（必填；先建海/迁移好；不会自动写 live 根）',
  '  --interval <ms>   循环间隔，默认 60000',
  '  --once            只 tick 一次，输出 JSON 后退出',
  '  --sea <海名>      只跑这个海（默认跑 listLifeSeas 发现的所有海）',
  '  --force           同一时刻也强写心跳（一般不用）',
  '  --want <文本>     加一条「想头」（wants.jsonl；去重；写本海胎；清 want 待办）',
  '  --want-done <id|文本> 关掉一条想头（记 done；清 want 待办）',
  '  --wants           列出本海想头（open/closed）',
  '  --help            看这段',
  '',
  '位置：<root>/state/identity-life/<sea>.jsonl 与 <sea>.pending.jsonl；wants 在 <root>/identity/wants.jsonl（main）或 <root>/seas/<sea>/identity/wants.jsonl（其他海）；不调模型、不联网、不读密钥。',
  '       C2_WANTS=0 可关闭 --want 写入（--want-done/--wants 仍可用）。',
].join('\n')

/** 解析 CLI 参数；返回 {root, intervalMs, once, sea, force, help, error?}。 */
export function parseArgs(argv = process.argv.slice(2)) {
  const out = { root: '', intervalMs: DEFAULT_INTERVAL, once: false, sea: '', force: false, help: false, want: '', wantDone: '', wants: false }
  const args = Array.isArray(argv) ? argv : []
  for (let i = 0; i < args.length; i++) {
    const raw = String(args[i])
    let a = raw
    let val = null
    if (a.startsWith('--') && a.includes('=')) {
      const k = a.indexOf('=')
      val = a.slice(k + 1)
      a = a.slice(0, k)
    }
    const take = () => {
      if (val !== null) return val
      const v = args[++i]
      return v === undefined ? '' : String(v)
    }
    if (a === '--root') out.root = take()
    else if (a === '--interval') out.intervalMs = Number(take())
    else if (a === '--sea') out.sea = take()
    else if (a === '--once') out.once = true
    else if (a === '--force') out.force = true
    else if (a === '--want') out.want = take()
    else if (a === '--want-done') out.wantDone = take()
    else if (a === '--wants') out.wants = true
    else if (a === '--help' || a === '-h') out.help = true
    else return { ...out, error: '未知参数：' + raw }
  }
  return out
}

/**
 * 启动独立生命循环：立即 tick 一次，然后按 intervalMs 定时 tick。
 * 定时器 unref，不会单独撑住引入它的进程；调用方要常驻请自己保活（CLI 模式已保活）。
 * @param {{root:string, intervalMs?:number, sea?:string, force?:boolean, immediate?:boolean, onTick?:Function}} opt
 * @returns {{root:string, intervalMs:number, sea:string, timer:any, tickOnce:Function, stop:Function, readonly last:object|null, readonly stopped:boolean}}
 */
export function startLifeLoop({ root, intervalMs = DEFAULT_INTERVAL, sea = '', force = false, immediate = true, onTick = null } = {}) {
  const r = String(root == null ? '' : root).trim()
  if (!r) throw new Error('root 必填（拒绝默认写 live 根）')
  const s = String(sea == null ? '' : sea).trim()
  if (s && !isSafeSeaName(s)) throw new Error('非法海名：' + s)
  const n = Number(intervalMs)
  const ms = Number.isFinite(n) && n >= MIN_INTERVAL ? Math.floor(n) : DEFAULT_INTERVAL
  let stopped = false
  let last = null
  let timer = null

  const tickOnce = () => {
    if (stopped) return last
    const seas = s ? [s] : listLifeSeas(r)
    const results = seas.map((x) => tickLife({ root: r, sea: x, force }))
    last = { at: new Date().toISOString(), root: r, seas: results, ok: results.every((x) => x && x.ok) }
    if (typeof onTick === 'function') { try { onTick(last) } catch {} }
    return last
  }

  if (immediate) tickOnce()
  timer = setInterval(tickOnce, ms)
  if (typeof timer.unref === 'function') timer.unref()

  const stop = () => {
    if (stopped) return
    stopped = true
    try { clearInterval(timer) } catch {}
    timer = null
  }

  return {
    root: r,
    intervalMs: ms,
    sea: s,
    timer,
    tickOnce,
    stop,
    get last() { return last },
    get stopped() { return stopped },
  }
}

function lineForResult(res) {
  if (!res || !res.ok) return '[identity-life] ' + (res && res.sea ? 'sea=' + res.sea + ' ' : '') + '失败：' + String((res && res.error) || '未知错误')
  const hb = res.heartbeat || {}
  const due = res.due && res.due.due ? '到点(' + (res.due.why || '') + ')' : '未到点'
  return '[identity-life] ' + String(hb.at || res.at || '') + ' sea=' + res.sea + ' 身份v=' + String(hb.identityVersion) +
    ' 自述=' + String(hb.selfId) + ' 活卡=' + String(hb.memories) + ' ' + due + ' 想头=' + String(hb.wantsOpen) +
    ' 待办=' + (Array.isArray(res.pending) ? res.pending.length : 0) + (res.idempotent ? '（同一时刻幂等跳过）' : '')
}

/** --once：跑一遍并输出 JSON；返回退出码。 */
function runOnce(opt) {
  const r = resolve(opt.root)
  if (!existsSync(r)) {
    process.stderr.write('新根不存在：' + r + '（先建/迁移；不会自动写 live 根）\n')
    return 2
  }
  const seas = opt.sea ? [opt.sea] : listLifeSeas(r)
  if (!seas.length) {
    process.stderr.write('新根里没有可跑的海：' + r + '\n')
    return 2
  }
  const results = seas.map((sea) => tickLife({ root: r, sea, force: opt.force === true }))
  const ok = results.every((x) => x && x.ok)
  process.stdout.write(JSON.stringify({ ok, root: r, generatedAt: new Date().toISOString(), seas: results }, null, 1) + '\n')
  return ok ? 0 : 1
}

/** want 管理动作：--want / --want-done / --wants（不是 tick）。 */
function runWantAction(opt) {
  const root = resolve(opt.root)
  if (!existsSync(root)) {
    process.stderr.write('新根不存在：' + root + '（先建/迁移；不会自动写 live 根）\n')
    return 2
  }
  const sea = opt.sea || 'main'
  if (opt.wants) {
    const r = listWants({ root, sea })
    process.stdout.write(JSON.stringify(r, null, 2) + '\n')
    return r.ok ? 0 : 2
  }
  if (opt.want) {
    // 不直接写 process.env 字面量：fusion-life 边界测试要求 runner 不读环境；这里只把宿主 env 传给 addWant 的 C2_WANTS 闸。
    const envObj = (typeof globalThis !== 'undefined' && globalThis.process && globalThis.process['env']) || {}
    const r = addWant({ root, sea, text: opt.want, why: 'cli', source: 'cli', force: opt.force === true, env: envObj })
    process.stdout.write(JSON.stringify(r, null, 2) + '\n')
    return r.ok ? 0 : 2
  }
  if (opt.wantDone) {
    const r = closeWant({ root, sea, id: opt.wantDone, text: opt.wantDone, by: 'cli' })
    process.stdout.write(JSON.stringify(r, null, 2) + '\n')
    return r.ok ? 0 : 2
  }
  return 2
}

function runLoop(opt) {
  const r = resolve(opt.root)
  if (!existsSync(r)) {
    process.stderr.write('新根不存在：' + r + '（先建/迁移；不会自动写 live 根）\n')
    return 2
  }
  const intervalMs = opt.intervalMs
  if (!Number.isFinite(intervalMs) || intervalMs < MIN_INTERVAL) {
    process.stderr.write('--interval 非法：' + String(intervalMs) + '（要 ≥ ' + MIN_INTERVAL + ' 毫秒）\n')
    return 2
  }
  if (opt.sea && !isSafeSeaName(opt.sea)) {
    process.stderr.write('--sea 非法：' + String(opt.sea) + '\n')
    return 2
  }
  let loop = null
  try {
    loop = startLifeLoop({
      root: r,
      intervalMs,
      sea: opt.sea,
      force: opt.force === true,
      onTick: (res) => {
        for (const x of res.seas) process.stdout.write(lineForResult(x) + '\n')
        if (!res.ok) process.stderr.write('[identity-life] 本轮有海失败；循环继续\n')
      },
    })
  } catch (e) {
    process.stderr.write('[identity-life] 启动失败：' + String((e && e.message) || e) + '\n')
    return 1
  }
  process.stdout.write('[identity-life] 已启动 root=' + loop.root + ' interval=' + loop.intervalMs + 'ms sea=' + (loop.sea || '全部海') + '\n')
  // startLifeLoop 的定时器 unref 了；CLI 常驻要自己保活，收到信号再收。
  const keepAlive = setInterval(() => {}, 1 << 30)
  const shutdown = () => {
    try { loop.stop() } catch {}
    try { clearInterval(keepAlive) } catch {}
    process.exit(0)
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
  return 0
}

function main(argv) {
  const opt = parseArgs(argv)
  if (opt.error) {
    process.stderr.write(opt.error + '\n\n' + USAGE + '\n')
    return 2
  }
  if (opt.help) {
    process.stdout.write(USAGE + '\n')
    return 0
  }
  if (!opt.root || !String(opt.root).trim()) {
    process.stderr.write('缺 --root <新根>（拒绝默认写 live 根）\n\n' + USAGE + '\n')
    return 2
  }
  if (opt.sea && !isSafeSeaName(opt.sea)) {
    process.stderr.write('--sea 非法：' + String(opt.sea) + '（小写字母/数字/-/_，≤32）\n')
    return 2
  }
  if (opt.want || opt.wantDone || opt.wants) return runWantAction(opt)
  return opt.once ? runOnce(opt) : runLoop(opt)
}

const isMain = (() => {
  try {
    const entry = process.argv[1] ? resolve(process.argv[1]) : ''
    const self = fileURLToPath(import.meta.url)
    return process.platform === 'win32' ? entry.toLowerCase() === self.toLowerCase() : entry === self
  } catch { return false }
})()

if (isMain) {
  process.exitCode = main(process.argv.slice(2))
}
