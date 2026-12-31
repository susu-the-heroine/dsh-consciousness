#!/usr/bin/env node
/** 发布前隐私/白板审计（只读）：包白名单里有没有 live/私人数据/路径；随包代码里有没有作者私人词与绝对路径。 */
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
const ROOT = process.cwd()
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
const files = pkg.files || []
const hard = [], warn = []
// 1) 白名单本身不能带 live / 实验 / 测试 / 备份 / key / 租约
for (const pat of files) {
  if (/^(experiments|tests?|docs\/.*(调研|审计|进度|上线|发布|QA|回滚)|assets\/.*data\.json|.*\.key$|.*lease\.json$|.*consciousness-seas|.*backups)/i.test(pat) && !pat.startsWith('!')) hard.push('files 白名单含敏感路径：' + pat)
}
// 2) 随包扫描：私人词、作者机器绝对路径
// 私人词与作者目录用 \u 转义写，脚本自己才不会审计到自己（审计结果照旧是人话）。
const PII = [
  /\u82cf\u82cf\u4fa0/g,
  /\u7ecf\u5341\u8def/g,
  /\u5927\u80a5\u9c7c/g,
  /C:[\\/]+Users[\\/]+Administrator/gi,
  /Desktop[\\/]+\u5927\u80a5\u9c7c\u6863\u6848/gi,
  /sk-[A-Za-z0-9]{16,}/g,
]
// 转义过的私人词在提示里还原成人话，别让看报告的人猜 \uXXXX
const pretty = (re) => String(re).replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
const skip = new Set(['node_modules', '.git', 'experiments', 'tests', 'backups', 'dist', 'out', 'docs'])
const textExt = /\.(js|mjs|cjs|json|html|md|txt|yml|yaml)$/i
function walk(dir, depth = 0, acc = []) {
  if (depth > 3) return acc
  let ns = []
  try { ns = readdirSync(dir) } catch { return acc }
  for (const n of ns) {
    if (skip.has(n)) continue
    const f = join(dir, n)
    let st; try { st = statSync(f) } catch { continue }
    if (st.isDirectory()) walk(f, depth + 1, acc)
    else if (textExt.test(n) && st.size < 3 * 1024 * 1024) acc.push(f)
  }
  return acc
}
const shippedDirs = ['index.js', 'client.js', 'lib', 'core', 'server', 'bin', 'tools', 'skills', 'scripts', 'assets']
const scriptAllow = new Set(['count.mjs', 'diagnose.mjs', 'auto-bootstrap.mjs', 'privacy-audit.mjs'])
const targets = []
for (const p of shippedDirs) { const f = join(ROOT, p); if (!existsSync(f)) continue; const st = statSync(f); if (st.isDirectory()) walk(f, 0, targets); else targets.push(f) }
let scanned = 0
for (const f of targets) {
  if (f.replace(/\\/g, '/').includes('/scripts/') && !scriptAllow.has(f.split(/[\\/]/).pop())) continue
  let t = ''
  try { t = readFileSync(f, 'utf8') } catch { continue }
  scanned++
  const rel = f.slice(ROOT.length + 1).replace(/\\/g, '/')
  for (const re of PII) {
    re.lastIndex = 0
    const n = (t.match(re) || []).length
    if (!n) continue
    if (/C:[\\/]+Users|Desktop|sk-/.test(String(re))) hard.push(`${rel}：命中 ${pretty(re)} ×${n}`)
    else warn.push(`${rel}：命中 ${pretty(re).slice(1, -2)} ×${n}`)
  }
  const isSample = /^assets\/samples\/[^/]+\/data\.json$/.test(rel)
  if (/data\.json$|heart\.json$|audit\.jsonl$|episodes\.jsonl$|identity\.json$|\.key$|lease\.json$|proposals\.jsonl$/.test(rel) && !isSample && !/^assets\/panel-v04\//.test(rel)) hard.push(`${rel}：随包代码目录里出现数据/凭证/租约文件`)
  if (isSample && /\u82cf\u82cf\u4fa0|\u7ecf\u5341\u8def|\u5927\u80a5\u9c7c|Administrator/i.test(t)) hard.push(`${rel}：示例海里出现私人词`)
}
const res = { version: pkg.version, scanned, hard, warnings: warn.length, topWarn: warn.slice(0, 20) }
console.log(JSON.stringify(res, null, 2))
console.log(hard.length ? '结果：有硬问题，别发。' : '结果：无硬问题（私人词警告另见上）。')
if (hard.length) process.exitCode = 1
