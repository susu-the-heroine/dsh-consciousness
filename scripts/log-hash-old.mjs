#!/usr/bin/env node
/**
 * log-hash-old —— 把历史日志里的明文 q / rawPreview 洗成 qh+qLen（H248 / R-P0-06 尾）
 * ==============================================================================
 * 新写入早就只存 qh+qLen；老行还留着查询原文。这个脚本只做一件事：逐行 JSON 解析，
 * 把 q / query / rawPreview 换成 qh / qLen / rawPreviewLen，其余字段原样保留，坏行不动。
 * 默认 dry-run；--apply 先备份到 <home>/.dsh/consciousness-log-backups/<时间>/ 再原子写。
 *
 * 用法：
 *   node scripts/log-hash-old.mjs [--home <dir>] [--apply] [--json]
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, copyFileSync, renameSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve, relative } from 'node:path'
import { qHash } from '../lib/log-min.js'

const argv = process.argv.slice(2)
const flag = (n) => { const i = argv.indexOf('--' + n); return i >= 0 ? (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true) : null }
const APPLY = argv.includes('--apply')
const JSONOUT = argv.includes('--json')
const home = resolve(String(flag('home') || process.env.HOME || homedir()))
const dsh = join(home, '.dsh')
const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const bkDir = join(dsh, 'consciousness-log-backups', stamp)
// H405（R-P0-06）：连老备份/归档侧车一起洗（.bak-* / .before-*），否则 q 与标题还留在旧文件里。
const NAME_RE = /^(?:consciousness-(?:audit\.log|search-log(?:\.jsonl)?|inject\.log|pick-log\.jsonl|refusal-log\.jsonl)(?:\.\d+)?(?:\.(?:bak|before)[^/]*)?|inject\.log|pick\.log)$/i
const files = []
const walk = (d, depth = 0) => {
  if (depth > 3) return
  let es = []
  try { es = readdirSync(d, { withFileTypes: true }) } catch { return }
  for (const e of es) {
    // 旧备份目录不动：动它就等于改了备份件，留档/对账会说不清
    if (e.name === 'consciousness-log-backups' || e.name.startsWith('consciousness-backups') || e.name === 'node_modules') continue
    const p = join(d, e.name)
    if (e.isDirectory()) { walk(p, depth + 1); continue }
    if (NAME_RE.test(e.name)) files.push(p)
  }
}
walk(dsh)

const one = (s) => [...String(s || '')].length
const out = { dryRun: !APPLY, home, files: 0, lines: 0, changed: 0, badLines: 0, chainedSkipped: 0, items: [] }
for (const p of files) {
  let t = ''
  try { t = readFileSync(p, 'utf8') } catch { continue }
  const eol = t.includes('\r\n') ? '\r\n' : '\n'
  const lines = t.split(/\r?\n/)
  let changed = 0, bad = 0
  const next = lines.map((line) => {
    if (!line.trim()) return line
    let j
    try { j = JSON.parse(line) } catch { bad++; return line }
    if (!j || typeof j !== 'object' || Array.isArray(j)) return line
    // T-P2-13：链式审计行带 _hash/_hmac，改一个字链就断；这里一律不碰（新行本来也不存明文 q）。
    if (j._hash) { out.chainedSkipped++; return line }
    let did = false
    if (typeof j.q === 'string' && j.q) { j.qh = qHash(j.q); j.qLen = one(j.q); delete j.q; did = true }
    if (typeof j.query === 'string' && j.query) { j.qh = qHash(j.query); j.qLen = one(j.query); delete j.query; did = true }
    if (typeof j.rawPreview === 'string') { j.rawPreviewLen = one(j.rawPreview); delete j.rawPreview; did = true }
    // H405（R-P0-06）：检索日志 top[] 只留 id/分/命中说明，旧行里的标题 t 去掉；新写入本就不带 t。
    if (Array.isArray(j.top)) {
      for (const x of j.top) {
        if (x && typeof x === 'object' && !Array.isArray(x) && Object.prototype.hasOwnProperty.call(x, 't')) { delete x.t; did = true }
      }
    }
    if (!did) return line
    changed++
    return JSON.stringify(j)
  })
  out.files++; out.lines += lines.filter((l) => l.trim()).length; out.changed += changed; out.badLines += bad
  if (changed) out.items.push({ file: relative(home, p).replace(/\\/g, '/'), changed, bad })
  if (APPLY && changed) {
    mkdirSync(bkDir, { recursive: true })
    const dst = join(bkDir, relative(home, p).replace(/[\\/]/g, '__'))
    try { copyFileSync(p, dst) } catch {}
    const tmp = p + '.tmp-hash'
    writeFileSync(tmp, next.join(eol), 'utf8')
    try { renameSync(tmp, p) } catch { writeFileSync(p, next.join(eol), 'utf8') }
  }
}
if (JSONOUT) console.log(JSON.stringify(out))
else {
  console.log((APPLY ? '已洗' : '试跑（没写）') + '：扫 ' + out.files + ' 个日志，' + out.lines + ' 行，需改 ' + out.changed + ' 行' + (out.badLines ? '（坏行 ' + out.badLines + ' 保留）' : ''))
  for (const x of out.items) console.log('  - ' + x.file + '：' + x.changed + ' 行')
  if (APPLY && out.changed) console.log('备份：' + bkDir)
  if (!APPLY && out.changed) console.log('加 --apply 才写；写前会备份。')
}
