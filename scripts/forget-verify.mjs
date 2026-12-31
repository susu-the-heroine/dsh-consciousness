#!/usr/bin/env node
/**
 * forget-verify —— 真删后的独立复扫器（H245 / T-P1-02）
 * ====================================================
 * 不读回执、不认“已删”文案：递归扫 HOME（或 --root）下所有 ≤8MB 文本文件，找金丝雀/敏感串。
 * 和 forget-audit 分开实现（不走同一套清单解析），当第二双眼睛互校。
 *
 * 用法：
 *   node scripts/forget-verify.mjs --canary "CANARY-..." [--home <dir>] [--root <dir>] [--json]
 * 退出码：0 = 0 命中；1 = 有命中；2 = 参数错。
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

const argv = process.argv.slice(2)
const flag = (name) => { const i = argv.indexOf('--' + name); return i >= 0 ? (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true) : null }
const has = (name) => argv.includes('--' + name)
if (has('help') || has('h')) {
  console.log('用法：node scripts/forget-verify.mjs --canary "CANARY-..." [--home <dir>] [--root <dir>] [--json]')
  process.exit(0)
}
const canary = String(flag('canary') || '').trim()
if (!canary || canary.length < 4) { console.error('得给 --canary <至少 4 字的唯一串>'); process.exit(2) }
const home = resolve(String(flag('home') || process.env.HOME || homedir()))
const rootArg = flag('root')
const root = rootArg && rootArg !== true ? resolve(String(rootArg)) : home
const SKIP = new Set(['node_modules', '.git', '.cache', 'Cache', 'Code Cache', 'GPUCache'])
const MAX = 8 * 1024 * 1024
const hits = []
let scanned = 0, skippedBig = 0, skippedBin = 0
const walk = (dir) => {
  let es = []
  try { es = readdirSync(dir, { withFileTypes: true }) } catch { return }
  for (const e of es) {
    if (SKIP.has(e.name)) continue
    const p = join(dir, e.name)
    if (e.isDirectory()) { walk(p); continue }
    let st
    try { st = statSync(p) } catch { continue }
    if (!st.isFile()) continue
    if (st.size > MAX) { skippedBig++; continue }
    let t
    try { t = readFileSync(p, 'utf8') } catch { continue }
    if (t.includes('\u0000')) { skippedBin++; continue }
    scanned++
    if (t.includes(canary)) hits.push(p)
  }
}
walk(root)
const out = { ok: hits.length === 0, canaryLen: [...canary].length, root, scanned, skippedBig, skippedBin, hits }
if (has('json')) console.log(JSON.stringify(out))
else {
  console.log('独立复扫：' + root)
  console.log('  扫描文本文件 ' + scanned + ' 个（跳过超大 ' + skippedBig + ' / 二进制 ' + skippedBin + '）')
  console.log('  命中：' + hits.length)
  for (const h of hits) console.log('    - ' + h)
  if (!hits.length) console.log('  0 命中（只证明本工具扫到的文本层；宿主层/回收站/VSS 不在范围，见 docs/停机真删清单.md）')
}
process.exit(hits.length === 0 ? 0 : 1)
