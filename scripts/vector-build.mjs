#!/usr/bin/env node
/**
 * 向量离线/后台建库（T-P2-02，2026-12-31）
 * ========================================
 * 把「50k 冷建」从请求路径里拿出来：
 *   - 离线：node scripts/vector-build.mjs --sea=main            （前台跑，可放后台窗口）
 *   - 后台：node scripts/vector-build.mjs --sea=main --bg       （spawn 一个 detached 子进程后立刻返回）
 *   - 产品内：lib/vector-build.js 在「大库冷库 + 交互式小批量」时自动 spawn 本脚本，首问不等它。
 *
 * 只写 bin + idx + tag（vectors.bin / vectors.idx.json / vectors.tag.json），
 * 不写 vectors.json；状态写 vectors.build.json（done/total/state/pid/ms）。
 * 回退：C2_VEC_BG=0（不自动后台）；本脚本本身随时可单独跑，不影响默认读路。
 *
 * 参数：
 *   --sea=<name>       海名（默认 main）
 *   --root=<dir>       可选：显式沙箱 root（同时设置 HOME/USERPROFILE/CONSCIOUSNESS_HOME）
 *   --batch=<n>        每轮补多少条（默认 5000；50k 冷建轮数 26→11，实测 12.3→9.2s）
 *   --budget-ms=<ms>   预算；到点停，状态 partial（默认 0=不限）
 *   --max-items=<n>    本次最多算多少条（默认 0=不限；测试/增量用）
 *   --bg               后台跑（spawn 自己，打印 pid 后退出）
 *   --json             输出 JSON 摘要
 */
import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const argv = process.argv.slice(2)
const argOf = (k, d) => { const p = argv.find((a) => a.startsWith('--' + k + '=')); return p ? p.slice(k.length + 3) : d }
const hasFlag = (k) => argv.includes('--' + k)
const sea = argOf('sea', 'main')
const rootArg = argOf('root', '')
const batch = Math.max(1, Number(argOf('batch', process.env.C2_VEC_BG_BATCH || 5000)) || 5000)
const budgetMs = Math.max(0, Number(argOf('budget-ms', process.env.C2_VEC_BG_BUDGET_MS || 0)) || 0)
const maxItems = Math.max(0, Number(argOf('max-items', process.env.C2_VEC_BG_MAX_ITEMS || 0)) || 0)
const asJson = hasFlag('json')
const self = fileURLToPath(import.meta.url)

// --bg：spawn 一个 detached 自己，立刻返回
if (hasFlag('bg')) {
  const args = [self, '--sea=' + sea, '--batch=' + batch]
  if (rootArg) args.push('--root=' + rootArg)
  if (budgetMs) args.push('--budget-ms=' + budgetMs)
  if (maxItems) args.push('--max-items=' + maxItems)
  const child = spawn(process.execPath, args, { cwd: process.cwd(), env: { ...process.env, C2_VEC_BG: '0' }, detached: true, stdio: 'ignore', windowsHide: true })
  child.unref()
  const out = { spawned: true, pid: child.pid || 0, sea }
  console.log(asJson ? JSON.stringify(out) : `[vector-build] 后台已启动 pid=${out.pid} sea=${sea}`)
  process.exit(0)
}

// 显式沙箱 root：必须在 import 产品模块之前钉好（paths.js 加载时解析）
if (rootArg) {
  process.env.USERPROFILE = rootArg
  process.env.HOME = rootArg
  process.env.CONSCIOUSNESS_HOME = rootArg
}
process.env.C2_VEC_BG = '0' // 子进程只走同步路径，别再递归拉后台
for (const k of ['DSH_SQLITE_MIRROR']) if (process.env[k] == null) process.env[k] = '0'

const { SEAS_DIR } = await import('../lib/paths.js')
const V = await import('../lib/vectors.js')
const VB = await import('../lib/vector-build.js')

const t0 = Date.now()
const dataPath = join(SEAS_DIR, sea, 'data.json')
const base = { sea, pid: process.pid, batch, budgetMs, maxItems, startedAt: new Date(t0).toISOString() }
let lastHave = 0
let lastTotal = 0
const finish = (state, extra = {}) => {
  const summary = { ...base, state, ms: Date.now() - t0, done: lastHave, total: lastTotal, ...extra }
  if (asJson) console.log(JSON.stringify(summary, null, 1))
  else console.log(`[vector-build] sea=${sea} state=${state} done=${lastHave}/${lastTotal} ms=${summary.ms}${extra.error ? ' err=' + extra.error : ''}`)
  process.exit(state === 'error' ? 1 : 0)
}

if (!existsSync(dataPath)) {
  VB.writeBuildState(sea, { state: 'error', pid: process.pid, source: 'offline', error: 'data.json 不存在', startedAt: t0 })
  console.error('[vector-build] data.json 不存在：' + dataPath)
  finish('error', { error: 'data.json 不存在' })
}

let data = null
try { data = JSON.parse(readFileSync(dataPath, 'utf8')) } catch (e) {
  const msg = String((e && e.message) || e).slice(0, 160)
  VB.writeBuildState(sea, { state: 'error', pid: process.pid, source: 'offline', error: 'data.json 解析失败：' + msg, startedAt: t0 })
  finish('error', { error: msg })
}
const alive = ((data && data.points) || []).filter((p) => p && !p.dead && !p.archived)
const total = alive.length
lastTotal = total
let doneThis = 0
let rounds = 0
// 2026-12-31 T-P2-02 加速：原先每轮 reconcile 两次（每次 50k 全量 sha256 + parse 3MB 账本）。
// 改成开场 reconcile 一次、之后按「本轮新增 n」推进；只在收尾核对一次。
// 数据在子进程里是只读快照，build 期间文本不会变，所以不会漏掉 stale。
const VX = await import('../lib/vecidx.js')
let have0 = 0
try { have0 = VX.reconcile(sea, data).fresh } catch { have0 = 0 }
let haveNow = have0
lastHave = haveNow
VB.writeBuildState(sea, { state: 'building', pid: process.pid, source: 'offline', total, done: haveNow, startedAt: t0, error: '' })

try {
  for (;;) {
    // 收尾核对：账本 + 活卡指纹都齐了才算 done（fresh 才算数；stale/h-only 会继续补）。
    if (haveNow >= total) {
      let r = null
      try { r = VX.reconcile(sea, data) } catch {}
      if (r) {
        haveNow = r.fresh
        lastHave = haveNow
        if (r.missing + r.stale <= 0) {
          VB.writeBuildState(sea, { state: 'done', done: haveNow, total, rounds, ms: Date.now() - t0 })
          break
        }
      } else {
        VB.writeBuildState(sea, { state: 'done', done: haveNow, total, rounds, ms: Date.now() - t0 })
        break
      }
    }
    if (budgetMs > 0 && Date.now() - t0 >= budgetMs) { VB.writeBuildState(sea, { state: 'partial', done: haveNow, total, rounds, ms: Date.now() - t0, partialReason: 'budget' }); break }
    if (maxItems > 0 && doneThis >= maxItems) { VB.writeBuildState(sea, { state: 'partial', done: haveNow, total, rounds, ms: Date.now() - t0, partialReason: 'max-items' }); break }
    let want = batch
    if (maxItems > 0) want = Math.min(batch, maxItems - doneThis)
    const n = await V.syncVectors(sea, data, Math.max(1, want))
    rounds++
    if (!n) {
      // 没进展：核对一下真实覆盖度，避免把「其实已齐」误报成 partial
      let r = null
      try { r = VX.reconcile(sea, data) } catch {}
      if (r) haveNow = r.fresh
      lastHave = haveNow
      if (haveNow >= total && r && r.missing + r.stale <= 0) {
        VB.writeBuildState(sea, { state: 'done', done: haveNow, total, rounds, ms: Date.now() - t0 })
        break
      }
      VB.writeBuildState(sea, { state: 'partial', done: haveNow, total, rounds, ms: Date.now() - t0, partialReason: 'no-progress' })
      break
    }
    doneThis += n
    haveNow = Math.min(total, haveNow + n)
    lastHave = haveNow
    VB.writeBuildState(sea, { state: 'building', pid: process.pid, source: 'offline', total, done: haveNow, rounds, ms: Date.now() - t0, error: '' })
  }
  const st = VB.readBuildState(sea) || {}
  finish(String(st.state || 'done'), { rounds })
} catch (e) {
  const msg = String((e && e.stack) || e).slice(0, 400)
  VB.writeBuildState(sea, { state: 'error', pid: process.pid, source: 'offline', total, error: msg, ms: Date.now() - t0 })
  finish('error', { error: msg })
}
