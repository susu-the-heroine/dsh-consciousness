#!/usr/bin/env node
/**
 * 每日衰减 / 情绪回落 runner（governance-tick）
 * =============================================
 * 独立于 DSH 进程跑：每海最多 24h 一次，把旧识胎 daemon 的 decayTick 语义搬进新根。
 * 不调模型、不联网、不读密钥/凭据/租约；只写显式传入的新根（seas/<sea>/data.json、state/governance/）。
 * 不默认写 live 根：--root 必填；旧 decay-tick.json 只在显式给 --legacy-root / --legacy-state 时读。
 *
 * 用法：
 *   node scripts/governance-tick.mjs --root <新根> --once [--sea <海>] [--dry-run]
 *   node scripts/governance-tick.mjs --root <新根> --once --legacy-root <旧根>   # 先迁旧时间戳，再 tick
 *   node scripts/governance-tick.mjs --root <新根> [--interval 3600000]         # 常驻，每小时查一次
 *
 * 也可在代码里用：
 *   import { startGovernanceLoop } from './scripts/governance-tick.mjs'
 *   const loop = startGovernanceLoop({ root, intervalMs: 3600000 })
 *   loop.stop()
 */
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  tickGovernance, listGovernanceSeas,
} from '../lib/fusion-governance.js'
import { isSafeSeaName } from '../lib/fusion-root.js'

const DEFAULT_INTERVAL = 60 * 60 * 1000
const MIN_INTERVAL = 10
const USAGE = [
  '用法：node scripts/governance-tick.mjs --root <新根> [--once] [--sea <海>] [选项]',
  '',
  '  --root <目录>         新根（必填；先建海/迁移好；不会自动写 live 根）',
  '  --once                只 tick 一次，输出 JSON 后退出',
  '  --sea <海名>          只跑这个海（默认跑 main + seas/ 发现的所有海）',
  '  --dry-run             只算不写：不备份、不改 data.json、不写状态',
  '  --force               24h 内也强跑一次（一般不用）',
  '  --interval <ms>       常驻循环间隔，默认 3600000（每小时查一次；实际仍 24h 一次）',
  '  --legacy-root <目录>  旧根（含 decay-tick.json；也可指到 .shitai 或旧数据根）——只读，不写旧根',
  '  --legacy-state <路径> 直接指定旧 decay-tick.json（文件或目录；默认只用于 main，给本参数可用于指定海）',
  '  --first-run           确认这是首跑：旧 decay-tick.json 找不到时也允许按 now 起步（不加则拒绝衰减）',
  '  --now <时间>          --once 时指定“现在”（毫秒/ISO；测试/演练用）',
  '  --help                看这段',
  '',
  '位置：<root>/seas/<sea>/data.json（+ 写前 .decay_*.bak）；<root>/state/governance/<sea>.json；',
  '      main 另写兼容镜像 <root>/state/decay-tick.json。不调模型、不联网、不读密钥。',
].join('\n')

/** 解析 CLI 参数；返回 {root, once, sea, ...}。 */
export function parseArgs(argv = process.argv.slice(2)) {
  const out = {
    root: '', once: false, sea: '', force: false, dryRun: false, intervalMs: DEFAULT_INTERVAL,
    legacyRoot: '', legacyStatePath: '', allowNoLegacy: false, now: '', help: false,
  }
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
    else if (a === '--once') out.once = true
    else if (a === '--sea') out.sea = take()
    else if (a === '--force') out.force = true
    else if (a === '--dry-run') out.dryRun = true
    else if (a === '--interval') out.intervalMs = Number(take())
    else if (a === '--legacy-root') out.legacyRoot = take()
    else if (a === '--legacy-state') out.legacyStatePath = take()
    else if (a === '--first-run') out.allowNoLegacy = true
    else if (a === '--now') out.now = take()
    else if (a === '--help' || a === '-h') out.help = true
    else return { ...out, error: '未知参数：' + raw }
  }
  return out
}

function tickOptions(opt, sea) {
  const o = {
    root: opt.root, sea, force: opt.force === true, dryRun: opt.dryRun === true,
    allowNoLegacy: opt.allowNoLegacy === true,
  }
  if (opt.legacyRoot) o.legacyRoot = opt.legacyRoot
  if (opt.legacyStatePath) o.legacyStatePath = opt.legacyStatePath
  if (opt.now !== '' && opt.now != null) o.now = opt.now
  return o
}

/**
 * 启动治理循环：立即 tick 一次，然后按 intervalMs 定时 tick（每海仍由 24h 状态兜底幂等）。
 * 定时器 unref；CLI 常驻自己保活。
 * @param {{root:string, intervalMs?:number, sea?:string, force?:boolean, dryRun?:boolean,
 *   legacyRoot?:string, legacyStatePath?:string, allowNoLegacy?:boolean, now?:string|number,
 *   immediate?:boolean, onTick?:Function}} opt
 */
export function startGovernanceLoop({
  root, intervalMs = DEFAULT_INTERVAL, sea = '', force = false, dryRun = false,
  legacyRoot = '', legacyStatePath = '', allowNoLegacy = false, immediate = true, onTick = null,
} = {}) {
  const r = String(root == null ? '' : root).trim()
  if (!r) throw new Error('root 必填（拒绝默认写 live 根）')
  const s = String(sea == null ? '' : sea).trim()
  if (s && !isSafeSeaName(s)) throw new Error('非法海名：' + s)
  const n = Number(intervalMs)
  const ms = Number.isFinite(n) && n >= MIN_INTERVAL ? Math.floor(n) : DEFAULT_INTERVAL
  let stopped = false
  let last = null
  let timer = null
  const opt = { root: r, sea: '', force, dryRun, legacyRoot, legacyStatePath, allowNoLegacy, now: '' }

  const tickOnce = () => {
    if (stopped) return last
    const seas = s ? [s] : listGovernanceSeas(r)
    const results = seas.map((x) => tickGovernance(tickOptions(opt, x)))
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
  if (!res || !res.ok) return '[governance] ' + (res && res.sea ? 'sea=' + res.sea + ' ' : '') + '失败：' + String((res && res.error) || '未知错误')
  if (res.idempotent) return '[governance] ' + res.at + ' sea=' + res.sea + ' 24h 内已跑过，跳过（上次 ' + (res.lastAt || '') + '）'
  if (res.skipped) return '[governance] ' + res.at + ' sea=' + res.sea + ' 跳过：' + String(res.reason || '')
  if (res.dryRun) return '[governance] ' + res.at + ' sea=' + res.sea + ' dry-run：会衰 ' + res.decayed + ' 条（强度变 ' + (res.changed && res.changed.strength) + '、情绪变 ' + (res.changed && res.changed.arousal) + '），不落盘'
  return '[governance] ' + res.at + ' sea=' + res.sea + ' 衰减 ' + res.decayed + ' 条（强度变 ' + (res.changed && res.changed.strength) + '、情绪变 ' + (res.changed && res.changed.arousal) + '）备份 ' + String(res.backup || '')
}

/** --once：跑一遍并输出 JSON；返回退出码。 */
function runOnce(opt) {
  const r = resolve(opt.root)
  if (!existsSync(r)) {
    process.stderr.write('新根不存在：' + r + '（先建/迁移；不会自动写 live 根）\n')
    return 2
  }
  if (opt.now !== '' && !Number.isFinite(Number(opt.now)) && !Number.isFinite(Date.parse(opt.now))) {
    process.stderr.write('--now 非法：' + String(opt.now) + '（要毫秒或 ISO）\n')
    return 2
  }
  const seas = opt.sea ? [opt.sea] : listGovernanceSeas(r)
  if (!seas.length) {
    process.stderr.write('新根里没有可跑的海：' + r + '\n')
    return 2
  }
  const results = seas.map((sea) => tickGovernance(tickOptions(opt, sea)))
  const ok = results.every((x) => x && x.ok)
  process.stdout.write(JSON.stringify({ ok, root: r, generatedAt: new Date().toISOString(), seas: results }, null, 1) + '\n')
  return ok ? 0 : 1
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
    process.stderr.write('--sea 非法：' + opt.sea + '\n')
    return 2
  }
  let loop = null
  try {
    loop = startGovernanceLoop({
      root: r, intervalMs, sea: opt.sea, force: opt.force === true, dryRun: opt.dryRun === true,
      legacyRoot: opt.legacyRoot, legacyStatePath: opt.legacyStatePath, allowNoLegacy: opt.allowNoLegacy === true,
      onTick: (res) => {
        for (const x of res.seas) process.stdout.write(lineForResult(x) + '\n')
        if (!res.ok) process.stderr.write('[governance] 本轮有海失败；循环继续\n')
      },
    })
  } catch (e) {
    process.stderr.write('[governance] 启动失败：' + String((e && e.message) || e) + '\n')
    return 1
  }
  process.stdout.write('[governance] 已启动 root=' + loop.root + ' interval=' + loop.intervalMs + 'ms sea=' + (loop.sea || '全部海') + '\n')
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
    process.stderr.write('--sea 非法：' + opt.sea + '（小写字母/数字/-/_，≤32）\n')
    return 2
  }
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
