#!/usr/bin/env node
/**
 * T-P2-05 · 评估 review:false 口径审计（只读）
 * 扫 scripts/ + experiments/ + tests/ 里的检索调用：`review:false` 才算评估口径；
 * 明确测“默认路径/性能”的脚本进 allowlist（它们故意不传 review，测的就是 review=true 写回成本）。
 * 另报 lib/tools.js memory_search 的参数默认（工具默认；本轮该文件被并行任务占用未改）。
 * 用法：node scripts/audit-review-defaults.mjs [--json]
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SKIP_DIR = /(?:^|[\\/])(?:node_modules|p0-backups|full-fix-sandbox|vibe-motion|independent-audit|installed-h|pkg-extract|rollback|backup|backups)(?:[\\/]|$)/i
// 故意测默认路径（review=true 写回成本/默认行为）的脚本：不算“评估”
const ALLOW = [
  /scale-gate-/, /scale-50k/, /h139-default-path/, /profile-write/, /perf-default/, /perf-10k/, /perf-1200/,
  /default-path-bench/, /default-cost/, /ablate\.mjs/, /ab-compare\.mjs/, /cpuprobe\.mjs/, /h139-default-10k/,
  /search-eval\.mjs/, /h139/, /probe-default/,
  /t2-05-signals\/replay\/arm-runner\.mjs/, // 命中回放臂故意 review=true（旧/新口径对照）；评估段仍 review:false
]
// 这些文件里的“检索调用”是工具实现/测试替身，不是评估
const SKIP_FILE = /(?:lib[\\/]|tools\.js$|answer-path\.js$|inject\.js$)/i
const CALL_RE = /(?:searchTool|T\.searchTool|searchToolInline)\.execute(?:Inline)?\s*\(/

function walk(dir, out = []) {
  let ents = []
  try { ents = readdirSync(dir, { withFileTypes: true }) } catch { return out }
  for (const e of ents) {
    const p = join(dir, e.name)
    if (SKIP_DIR.test(p)) continue
    if (e.isDirectory()) walk(p, out)
    else if (/\.(?:mjs|js)$/.test(e.name) && !SKIP_FILE.test(p)) out.push(p)
  }
  return out
}

function isAllow(rel) { return ALLOW.some((re) => re.test(rel.replace(/\\/g, '/'))) }

const files = [...walk(join(ROOT, 'scripts')), ...walk(join(ROOT, 'experiments'))]
const rows = []
for (const f of files) {
  let txt = ''
  try { txt = readFileSync(f, 'utf8') } catch { continue }
  if (!/searchTool|memory_search/.test(txt)) continue
  const lines = txt.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!CALL_RE.test(line)) continue
    const trimmed = line.trim()
    if (/^(?:\/\/|\*|\/\*)/.test(trimmed)) continue // 注释行不算调用
    const win = lines.slice(i, Math.min(lines.length, i + 6)).join(' ')
    const call = lines.slice(i, Math.min(lines.length, i + 12)).join(' ')
    // 动态 args：前面 60 行里有 `const args = { ... review: false ... }`，且调用传的是 args
    const before = lines.slice(Math.max(0, i - 60), i + 1).join(' ')
    const argObjFalse = /\bconst\s+args\s*=\s*\{[^}]*review\s*:\s*(?:false|EVAL_REVIEW|0)\b/.test(before) && /\.execute(?:Inline)?\(\s*args\b/.test(call)
    const hasFalse = /review\s*:\s*(?:false|EVAL_REVIEW|0)\b/.test(call) || argObjFalse
    const hasTrue = /review\s*:\s*true\b/.test(call)
    const rel = relative(ROOT, f).replace(/\\/g, '/')
    const allow = isAllow(rel)
    rows.push({ file: rel, line: i + 1, state: hasFalse ? 'review:false' : (allow ? 'allowlist-default' : (hasTrue ? 'missing(review:true)' : 'missing(default-true)')), snippet: trimmed.slice(0, 120) })
  }
}
// tests 单独统计（单测常故意测默认/写回行为，不当“评估”卡）
const testCalls = []
for (const f of walk(join(ROOT, 'tests'))) {
  let txt = ''
  try { txt = readFileSync(f, 'utf8') } catch { continue }
  if (!/searchTool/.test(txt)) continue
  const lines = txt.split(/\r?\n/)
  let n = 0, nf = 0
  for (let i = 0; i < lines.length; i++) {
    if (!CALL_RE.test(lines[i]) || /^(?:\/\/|\*|\/\*)/.test(lines[i].trim())) continue
    n++
    const call = lines.slice(i, Math.min(lines.length, i + 8)).join(' ')
    if (/review\s*:\s*false\b/.test(call)) nf++
  }
  if (n) testCalls.push({ file: relative(ROOT, f).replace(/\\/g, '/'), calls: n, withReviewFalse: nf })
}
const bad = rows.filter((r) => /^missing/.test(r.state))
const allow = rows.filter((r) => r.state === 'allowlist-default')
const ok = rows.filter((r) => r.state === 'review:false')

// 工具默认（lib/tools.js memory_search 参数与执行分支）
let toolDefault = 'unknown'
try {
  const t = readFileSync(join(ROOT, 'lib', 'tools.js'), 'utf8')
  // T-P2-05：memory_search 默认改为 review:false；只有显式 review:true 才记 hit / 才做 open-close。
  const schemaSaysDefaultFalse = /review:\s*\{[^}]*默认\s*false/.test(t)
  const schemaSaysDefaultTrue = /review:\s*\{[^}]*默认\s*true/.test(t)
  const execOnlyTrue = /if \(args\.review === true\)/.test(t)
  const skipWithoutTrue = /if \(args\.review !== true\) throw new Error\('skip'\)/.test(t)
  const legacyDefaultTrue = /if \(args\.review !== false\)/.test(t)
  toolDefault = {
    schemaDefault: schemaSaysDefaultFalse ? 'false' : (schemaSaysDefaultTrue ? 'true' : 'unknown'),
    executeOnlyExplicitTrue: execOnlyTrue,
    skipOpenCloseWithoutTrue: skipWithoutTrue,
    oldDefaultTrueBranches: legacyDefaultTrue,
    ok: !!(schemaSaysDefaultFalse && execOnlyTrue && skipWithoutTrue && !legacyDefaultTrue),
    note: (schemaSaysDefaultFalse && execOnlyTrue && skipWithoutTrue && !legacyDefaultTrue)
      ? 'memory_search 默认 review:false；显式 review:true 才 reinforce(hit)/open-close；评估口径与工具默认一致'
      : '工具默认未对齐：需 schema 默认 false + `args.review === true` 分支',
  }
} catch {}

const out = {
  generatedAt: new Date().toISOString(),
  scanned: files.length,
  calls: rows.length,
  reviewFalse: ok.length,
  allowlistDefault: allow.length,
  missing: bad.length,
  missingRows: bad,
  allowRows: allow.map((r) => ({ file: r.file, line: r.line, snippet: r.snippet })),
  tests: { files: testCalls.length, calls: testCalls.reduce((a, x) => a + x.calls, 0), withReviewFalse: testCalls.reduce((a, x) => a + x.withReviewFalse, 0), note: '单测里的 review 默认调用是测默认/写回行为，不算评估；新测试只用 review:false 或直调 reinforcePoint' },
  toolDefault,
  note: '评估/回放/验收一律 review:false；allowlist = 故意测默认路径（review=true 写回成本）的性能脚本。工具默认（tools.js）不在本轮修改范围（T-P1-08 占用），已在报告列为待接 1 行。',
}
if (process.argv.includes('--json')) process.stdout.write(JSON.stringify(out, null, 1) + '\n')
else {
  console.log(`评估 review:false 审计：扫 ${out.scanned} 文件 / ${out.calls} 处检索调用`)
  console.log(`  review:false ${out.reviewFalse} 处；allowlist（故意测默认路径）${out.allowlistDefault} 处；缺 review ${out.missing} 处`)
  for (const r of bad.slice(0, 30)) console.log('  MISSING ' + r.file + ':' + r.line + ' · ' + r.snippet)
  if (allow.length) console.log('  allowlist: ' + [...new Set(allow.map((r) => r.file))].join(', '))
  console.log('  工具默认：' + JSON.stringify(out.toolDefault))
}
process.exitCode = bad.length ? 1 : 0
