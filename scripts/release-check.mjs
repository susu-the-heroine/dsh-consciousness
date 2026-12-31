#!/usr/bin/env node
/**
 * 0.8.0 发布收口检查（只读，不发布）
 * =================================
 * 一次跑完三件事：
 *   1. `npm pack --dry-run --json` 拿真实清单；必需文件在不在、禁带文件/个人素材有没有混进来。
 *   2. `scripts/privacy-audit.mjs`：硬问题必须为 0；私人词警告只报告，不挡（需人工过目）。
 *   3. `scripts/auto-bootstrap.mjs --help`：随包 CLI 能跑。
 *
 * 用法：node scripts/release-check.mjs [--json]
 * 退出码：0 = 全过；1 = 有硬失败（别发）。
 * 注意：这个脚本只读，不改 package.json、不打包、不发布；测试与发版工具不随包。
 */
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'

const ROOT = process.cwd()
const jsonOnly = process.argv.includes('--json')
const run = (cmd, args) => spawnSync(cmd, args, {
  cwd: ROOT,
  encoding: 'utf8',
  shell: process.platform === 'win32',
  maxBuffer: 64 * 1024 * 1024,
})

const fail = []
const warn = []
const notes = []

// ---------- 1) 真实 pack 清单 ----------
const packRun = run('npm', ['pack', '--dry-run', '--json'])
if (packRun.status !== 0) {
  console.error('npm pack --dry-run 失败：')
  console.error((packRun.stderr || packRun.stdout || '').slice(0, 2000))
  process.exit(1)
}
let pack
try {
  const raw = String(packRun.stdout || '')
  pack = JSON.parse(raw.slice(raw.indexOf('[')))[0]
} catch (e) {
  console.error('解析 npm pack JSON 失败：' + (e && e.message))
  process.exit(1)
}
const fileSet = new Set((pack.files || []).map((f) => f.path))
const list = [...fileSet]

// 必需文件
const need = [
  'index.js', 'client.js', 'cordis.patch.yml', 'selfupdate.mjs', 'package.json',
  'README.md', 'README.en.md', 'INSTALL.md', 'CHANGELOG.md', 'LICENSE',
  'install.ps1', 'llms.txt',
  'docs/口径总账-2026-12-27.md', 'docs/离网边界-2026-12-27.md', 'docs/全自动启动-2026-12-28.md',
  'docs/真删除.md', 'docs/断网证书-2026-12-28.md', 'docs/工具面-隐藏能力-20261228.md', 'docs/50k-链路-20261228.md',
  'docs/公开基准-预注册-20261228.md', 'docs/公开基准-E1-20261228.md', 'docs/记忆评测-v1-20261228.md', 'docs/时间层-E2-20261228.md',
  'docs/休眠巩固-E6-20261228.md', 'docs/对话流水-修复-H7-20261228.md',
  'docs/公开基准-E1-v3-20261228.md', 'docs/证据链-E3-集成-20261228.md', 'docs/写时操作账-E4-原型-20261228.md', 'docs/休眠巩固-自动接入-H11-20261228.md', 'docs/英文BM25集成-H14-20261228.md',
  'docs/休眠巩固-提案箱-H16-20261228.md', 'docs/证据链-E3-英文多跳-H18-20261228.md', 'docs/检索清理-H19-20261228.md', 'docs/公开基准-E1-v4-留出集-20261228.md',
  'docs/答案级评测-预注册-20261229.md', 'docs/答案级评测-试点-20261229.md', 'docs/写时操作账-E4-影子接线-20261229.md', 'docs/50k-p95与T2-50k-20261229.md', 'docs/休眠巩固-批准合并-H23-20261229.md',
  'docs/答案级评测-LLM-reader-20261229.md', 'docs/T2-50k-产品层-H25-20261229.md', 'docs/多跳与开放域-H27-20261229.md', 'docs/回轮残差P0误报-H28-20261229.md',
  'docs/商用化缺口-多租户权限合规-20261229.md', 'docs/H5验收与故障演练-H38-20261229.md', 'docs/安全应答包-20261229.md', 'docs/商用许可-选项-20261229.md', 'docs/销售路演-10问10答-20261229.md', 'docs/备份恢复-加密-20261229.md',
  'docs/多跳开放域-H45-20261229.md', 'docs/中文事实用法修-H54-20261229.md', 'docs/H54影子验证-H57-20261229.md',
  'docs/承诺范围多断言-H70-20261229.md',
  'docs/列表多断言-H71-20261229.md',
  'scripts/count.mjs', 'scripts/diagnose.mjs', 'scripts/auto-bootstrap.mjs',
'scripts/forget-audit.mjs', 'scripts/forget-execute.mjs', 'scripts/identity-life.mjs', 'scripts/migrate-temporal.mjs',
'scripts/consolidate.mjs', 'scripts/sync-episodes.mjs', 'scripts/backup-full.mjs', 'scripts/restore-full.mjs',
'scripts/forget-verify.mjs', 'scripts/log-hash-old.mjs', 'scripts/doctor.mjs', 'scripts/verify-live.mjs',
'scripts/backfill-accept.mjs', 'scripts/event-date-promote.mjs', 'scripts/review-repair-plan.mjs',
'scripts/quote-sidecar-backfill.mjs', 'scripts/e4b-shadow-summary.mjs', 'scripts/autoextract-report.mjs',
'scripts/evidence-label-audit.mjs',
'scripts/flags-health.mjs', 'scripts/audit-safety.mjs', 'scripts/backfill-provenance.mjs',
'scripts/audit-chain-verify.mjs', 'scripts/rotate-token.mjs', 'scripts/h40-stopwrite-drill.mjs',
'scripts/plaintext-backup-inventory.mjs', 'scripts/plaintext-backup-clean.mjs', 'scripts/tenant-isolation-check.mjs',
  'docs/信任页-20261231.md',
  'docs/防篡改链与访问留痕-T-P2-13-20261231.md', 'docs/H40停写演练与明文备份清理-T-P2-13-20261231.md', 'docs/B端一客一部署-SOP-T-P2-13-20261231.md',
  'docs/工具面-收窄-T-P2-12-20261231.md',
'assets/panel-v04/index.html',
  'assets/panel-home.html', 'assets/意识海.html', 'assets/词典.txt', 'assets/add_memory.py',
  'assets/embed/model_dual.onnx', 'assets/embed/model_shihai.onnx',
  'assets/embed/shihai_core.onnx', 'assets/embed/xiaohai_cross.onnx',
  'assets/embed/native/onnxruntime-node/bin/napi-v6/win32/x64/onnxruntime.dll',
  'assets/embed/native/onnxruntime-node/dist/index.js',
  'assets/embed/native/onnxruntime-node/node_modules/onnxruntime-common/dist/cjs/index.js',
  'assets/samples/sample-decay/data.json',
  'core/index.mjs', 'server/main.mjs', 'bin/sea-check.mjs', 'bin/sea-api.mjs',
  'skills/shihai-memory/SKILL.md', 'tools/judge-box.mjs',
]
for (const p of need) if (!fileSet.has(p)) fail.push('缺少必需文件：' + p)

// 目录规模（防整目录被误删/误带）
const countPrefix = (prefix) => list.filter((f) => f.startsWith(prefix)).length
for (const [prefix, min] of [['lib/', 150], ['assets/', 80], ['core/', 4], ['server/', 3], ['bin/', 4], ['tools/', 2], ['skills/', 1]]) {
  const n = countPrefix(prefix)
  if (n < min) fail.push(`目录文件数异常：${prefix} 只有 ${n} 个（至少要 ${min}）`)
}
const sampleDirs = new Set(list.filter((f) => f.startsWith('assets/samples/')).map((f) => f.split('/')[2]))
if (sampleDirs.size !== 8) fail.push(`示例海应为 8 个，实际 ${sampleDirs.size}：${[...sampleDirs].join(',')}`)

// docs 只允许随包的白名单（发布/调研/审计/上线记录等只留仓库）
const allowedDocs = new Set(['docs/T-P2-15-事件索引-20261231.md', 'docs/R-P2-08-图式叙事只读投影-20261231.md', 'docs/口径总账-2026-12-27.md', 'docs/离网边界-2026-12-27.md', 'docs/全自动启动-2026-12-28.md', 'docs/真删除.md', 'docs/断网证书-2026-12-28.md', 'docs/工具面-隐藏能力-20261228.md', 'docs/工具面-收窄-T-P2-12-20261231.md', 'docs/50k-链路-20261228.md', 'docs/公开基准-预注册-20261228.md', 'docs/公开基准-E1-20261228.md', 'docs/记忆评测-v1-20261228.md', 'docs/时间层-E2-20261228.md', 'docs/休眠巩固-E6-20261228.md', 'docs/对话流水-修复-H7-20261228.md', 'docs/公开基准-E1-v3-20261228.md', 'docs/证据链-E3-集成-20261228.md', 'docs/写时操作账-E4-原型-20261228.md', 'docs/休眠巩固-自动接入-H11-20261228.md', 'docs/英文BM25集成-H14-20261228.md', 'docs/休眠巩固-提案箱-H16-20261228.md', 'docs/证据链-E3-英文多跳-H18-20261228.md', 'docs/检索清理-H19-20261228.md', 'docs/公开基准-E1-v4-留出集-20261228.md', 'docs/答案级评测-预注册-20261229.md', 'docs/答案级评测-试点-20261229.md', 'docs/写时操作账-E4-影子接线-20261229.md', 'docs/50k-p95与T2-50k-20261229.md', 'docs/休眠巩固-批准合并-H23-20261229.md', 'docs/答案级评测-LLM-reader-20261229.md', 'docs/T2-50k-产品层-H25-20261229.md', 'docs/多跳与开放域-H27-20261229.md', 'docs/回轮残差P0误报-H28-20261229.md', 'docs/商用化缺口-多租户权限合规-20261229.md', 'docs/H5验收与故障演练-H38-20261229.md', 'docs/安全应答包-20261229.md', 'docs/商用许可-选项-20261229.md', 'docs/销售路演-10问10答-20261229.md', 'docs/备份恢复-加密-20261229.md', 'docs/多跳开放域-H45-20261229.md', 'docs/中文事实用法修-H54-20261229.md', 'docs/H54影子验证-H57-20261229.md', 'docs/承诺范围多断言-H70-20261229.md', 'docs/列表多断言-H71-20261229.md', 'docs/信任页-20261231.md', 'docs/防篡改链与访问留痕-T-P2-13-20261231.md', 'docs/H40停写演练与明文备份清理-T-P2-13-20261231.md', 'docs/B端一客一部署-SOP-T-P2-13-20261231.md', 'docs/工具面-收窄-T-P2-12-20261231.md',])
for (const f of list.filter((x) => x.startsWith('docs/'))) if (!allowedDocs.has(f)) fail.push('随包 docs 超出白名单：' + f)

// 禁带：测试/实验/输出/备份/数据根/私钥/租约/个人素材/中间产物
for (const f of list) {
  if (/^(tests?|experiments?|out|promo|backups?|_retired)(\/|$)/i.test(f)) fail.push('禁带目录：' + f)
  if (/(^|\/)(sk-[A-Za-z0-9]{16,}|[^/]+\.key|lease\.json|.*\.tgz|.*\.bak[^/]*)$/i.test(f)) fail.push('禁带凭证/包/备份：' + f)
  if (/data\.json$/i.test(f) && !/^assets\/samples\/sample-[^/]+\/data\.json$/.test(f)) fail.push('非示例数据混入：' + f)
  if (/(^|\/)(raw|backups|mirror|sessions|ledger)\//i.test(f) && !f.startsWith('assets/')) fail.push('运行态/数据目录混入：' + f)
  if (f.startsWith('scripts/') && !['scripts/count.mjs', 'scripts/diagnose.mjs', 'scripts/auto-bootstrap.mjs', 'scripts/forget-audit.mjs', 'scripts/forget-execute.mjs', 'scripts/identity-life.mjs', 'scripts/migrate-temporal.mjs', 'scripts/consolidate.mjs', 'scripts/sync-episodes.mjs', 'scripts/backup-full.mjs', 'scripts/restore-full.mjs', 'scripts/forget-verify.mjs', 'scripts/log-hash-old.mjs', 'scripts/doctor.mjs', 'scripts/verify-live.mjs', 'scripts/backfill-accept.mjs', 'scripts/event-date-promote.mjs', 'scripts/review-repair-plan.mjs', 'scripts/quote-sidecar-backfill.mjs', 'scripts/e4b-shadow-summary.mjs', 'scripts/autoextract-report.mjs', 'scripts/evidence-label-audit.mjs', 'scripts/flags-health.mjs', 'scripts/audit-safety.mjs', 'scripts/backfill-provenance.mjs', 'scripts/audit-chain-verify.mjs', 'scripts/rotate-token.mjs', 'scripts/h40-stopwrite-drill.mjs', 'scripts/plaintext-backup-inventory.mjs', 'scripts/plaintext-backup-clean.mjs', 'scripts/tenant-isolation-check.mjs'].includes(f)) fail.push('脚本不在白名单：' + f)
  if (/^assets\/(background\.mp4|sprite\.webp|feiyu\.png|skin\.js|heart\.png|amy_cut\.png|hippo_cut\.png|liver_cut\.png|lung_cut\.png)$/.test(f)) fail.push('个人主题素材混入：' + f)
  if (/^assets\/embed\/native\/.*(\.d\.ts|\.map)$/.test(f) || /^assets\/embed\/native\/.*\/(lib|esm)\//.test(f)) fail.push('native 开发中间产物混入：' + f)
}
if (list.some((f) => f === 'scripts/privacy-audit.mjs')) fail.push('发版工具 scripts/privacy-audit.mjs 不应随包')

// ---------- 2) 隐私审计 ----------
let privacy = null
const pa = run(process.execPath, ['scripts/privacy-audit.mjs'])
try {
  const out = String(pa.stdout || '')
  const a = out.indexOf('{')
  const b = out.lastIndexOf('}')
  if (a >= 0 && b > a) privacy = JSON.parse(out.slice(a, b + 1))
} catch { /* 下面按失败处理 */ }
if (pa.status !== 0 || !privacy) fail.push('privacy-audit 跑失败')
else {
  if ((privacy.hard || []).length) fail.push('隐私审计有硬问题：' + privacy.hard.length + ' 条')
  if (privacy.warnings) warn.push(`隐私审计私人词警告 ${privacy.warnings} 条（需人工过目，不自动挡）`)
}

// ---------- 3) 随包 CLI 冒烟 ----------
const help = run(process.execPath, ['scripts/auto-bootstrap.mjs', '--help'])
if (help.status !== 0 || !String(help.stdout || '').includes('auto-bootstrap.mjs')) fail.push('auto-bootstrap --help 跑失败')

// ---------- 汇报 ----------
const result = {
  at: new Date().toISOString(),
  version: pack.version,
  files: pack.files.length,
  sizeBytes: pack.size,
  sizeMB: Number((pack.size / 1048576).toFixed(2)),
  unpackedMB: Number((pack.unpackedSize / 1048576).toFixed(2)),
  breakdown: Object.fromEntries([...new Set(list.map((f) => f.includes('/') ? f.split('/')[0] : '(root)'))].sort().map((d) => [d, d === '(root)' ? list.filter((f) => !f.includes('/')).length : countPrefix(d + '/')])),
  privacy: privacy ? { scanned: privacy.scanned, hard: (privacy.hard || []).length, warnings: privacy.warnings || 0 } : null,
  fail,
  warn,
  notes,
  verdict: fail.length ? 'FAIL（别发）' : 'PASS（清单与隐私硬门通过；仍需过 tests/陌生 HOME 验收/live 切窗）',
}
if (jsonOnly) console.log(JSON.stringify(result, null, 2))
else {
  console.log(`包：dsh-consciousness2@${result.version} · ${result.files} 文件 · ${result.sizeMB} MB（解包 ${result.unpackedMB} MB）`)
  console.log('目录：' + Object.entries(result.breakdown).map(([k, v]) => `${k} ${v}`).join(' · '))
  if (result.privacy) console.log(`隐私审计：scanned=${result.privacy.scanned} hard=${result.privacy.hard} warnings=${result.privacy.warnings}`)
  if (warn.length) console.log('警告：\n  - ' + warn.join('\n  - '))
  if (fail.length) { console.log('失败：\n  - ' + fail.join('\n  - ')); console.log('结论：FAIL（别发）') }
  else console.log('结论：PASS（清单与隐私硬门通过；仍需过 tests/陌生 HOME 验收/live 切窗）')
}
process.exitCode = fail.length ? 1 : 0
