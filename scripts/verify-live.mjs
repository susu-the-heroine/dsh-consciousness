#!/usr/bin/env node
/**
 * verify-live —— 重启后/上线前真海只读验收（H261 / 交付自检）
 * ==========================================================
 * 不写任何东西：核对「装的是哪包、live 根长什么样、新日志还漏不漏明文 q、承诺链/待办/原话覆盖对不对」。
 * 用法：node scripts/verify-live.mjs [--home <dir>] [--pkg-dir <已装插件目录>] [--json]
 * 退出码：0 全过或有提醒；1 有 FAIL（数据读不出/安装与候选对不上）。
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url)); const REPO = resolve(HERE, '..')
const argv = process.argv.slice(2)
const flag = (n) => { const i = argv.indexOf('--' + n); return i >= 0 ? (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true) : null }
const HOME = resolve(String(flag('home') || process.env.HOME || homedir()))
const PKG = resolve(String(flag('pkg-dir') || join(HOME, '.dsh', 'profiles', 'desktop', 'node_modules', 'dsh-consciousness2')))
const JSONOUT = argv.includes('--json')
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex')
const readJson = (p) => { try { return JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, '')) } catch { return null } }
const checks = []
const add = (id, level, label, detail) => checks.push({ id, level, label, detail: String(detail) })

// 1) 装的是不是最新候选
const manifestPath = String(flag('manifest') || join(REPO, 'experiments', 'full-fix-sandbox', 'h74-candidate-manifest.json'))
const manifest = readJson(manifestPath)
const candSha = manifest && manifest.candidate ? String(manifest.candidate.sha256) : ''
if (manifest && Array.isArray(manifest.overlay)) {
  const bad = []
  for (const o of manifest.overlay) {
    const ip = join(PKG, o.f)
    if (!existsSync(ip)) { bad.push(o.f + '(缺)'); continue }
    try { if (sha(ip) !== o.sha) bad.push(o.f) } catch { bad.push(o.f) }
  }
  if (!bad.length) add('installed', 'ok', '已装插件 = 最新候选', 'overlay ' + manifest.overlay.length + ' 个文件哈希一致 · sha ' + candSha.slice(0, 12))
  else add('installed', 'fail', '已装插件 ≠ 最新候选', bad.length + ' 个文件不一致：' + bad.slice(0, 6).join('、'))
} else add('installed', 'warn', '候选清单', '没找到 h74-candidate-manifest.json，跳过比对')

// 2) live 数据
const root = join(HOME, '.dsh', 'consciousness')
const data = readJson(join(root, 'seas', 'main', 'data.json'))
if (data && Array.isArray(data.points)) {
  const pts = data.points.filter((p) => p && !p.dead)
  const n = (f) => pts.filter(f).length
  add('data', 'ok', 'live 数据', 'main ' + pts.length + ' 活卡 · 待复核 ' + n((p) => p.needsReview) + ' · 隔离 ' + n((p) => p.quarantined) + ' · 自动卡 ' + n((p) => String(p.writer || '') === 'auto-extract'))
  add('quotes', n((p) => p.quotes && p.quotes.length) ? 'ok' : 'warn', '逐字原话', n((p) => p.quotes && p.quotes.length) + ' 张带 quotes · ' + n((p) => p.sourceQuote) + ' 张 sourceQuote')
  add('claim', 'ok', '断言强度', n((p) => p.claimGuard) + ' 张带 claimGuard · ' + n((p) => p.sensitive === true) + ' 张标 sensitive')
  // 承诺链真海回填：#132 作罢由 #212 了结；#982→#1088
  const p132 = pts.find((p) => Number(p.id) === 132)
  const p982 = pts.find((p) => Number(p.id) === 982)
  const ok132 = !!(p132 && Number(p132.resolvedBy) === 212 && /forget|作罢/.test(String(p132.promiseStatus || '')))
  const ok982 = !!(p982 && Number(p982.supersededBy) === 1088)
  if (ok132 && ok982) add('promise-chain', 'ok', '承诺/改口链', '#132 作罢由 #212 了结；#982→#1088')
  else add('promise-chain', 'warn', '承诺/改口链', '#132 ' + (ok132 ? '对' : '未回填') + '；#982 ' + (ok982 ? '对' : '未挂 1088'))
} else add('data', 'fail', 'live 数据', '读不到 ' + join(root, 'seas', 'main', 'data.json'))

// 3) 日志明文 q：看最近 200 行
const logDefs = [['consciousness-audit.log', ['q', 'query', 'rawPreview']], ['consciousness-search-log.jsonl', ['q']], ['consciousness-inject.log', ['q']], ['consciousness-pick-log.jsonl', ['q']], ['consciousness-refusal-log.jsonl', ['q']]]
let plain = 0, hashed = 0, files = 0
for (const [fn, keys] of logDefs) {
  const p = join(HOME, '.dsh', fn)
  if (!existsSync(p)) continue
  files++
  let lines = []
  try { lines = readFileSync(p, 'utf8').trim().split(/\r?\n/).slice(-200) } catch { continue }
  for (const l of lines) { try { const j = JSON.parse(l); if (keys.some((k) => typeof j[k] === 'string' && j[k])) plain++; if ('qh' in j) hashed++ } catch {} }
}
if (!files) add('logs', 'warn', '日志', '还没看到日志')
else if (plain) add('logs', 'warn', '日志明文 q', '最近 200×' + files + ' 行里 ' + plain + ' 行仍带明文 q（老行，停写后 log-hash-old --apply）· ' + hashed + ' 行已有 qh')
else add('logs', 'ok', '日志明文 q', '最近 ' + files + ' 个日志 0 行明文 q · ' + hashed + ' 行带 qh')

// 4) 最近 boot / 待办回执
try {
  const ap = join(HOME, '.dsh', 'consciousness-audit.log')
  const txt = existsSync(ap) ? readFileSync(ap, 'utf8') : ''
  // T-P2-13：审计行现在带防篡改链字段（_seq/_prev/_hash/_hmac），旧正则要求行尾紧跟 `}` 会漏掉新行。
  // 改成逐行 JSON 解析，只认 k === 'boot-1-before-samples'；老行/新行都能认。
  let bootAt = 0
  for (const ln of txt.split(/\r?\n/)) {
    if (!ln.trim()) continue
    try { const j = JSON.parse(ln); if (j && j.k === 'boot-1-before-samples' && Number(j.t)) bootAt = Math.max(bootAt, Number(j.t)) } catch {}
  }
  add('boot', bootAt ? 'ok' : 'warn', '最近启动', bootAt ? new Date(bootAt).toLocaleString('zh-CN', { hour12: false }) : '审计里没看到 boot 行')
} catch {}
const failFile = join(HOME, '.dsh', 'consciousness-state', 'auto-fail-main.json')
if (existsSync(failFile)) {
  const fj = readJson(failFile)
  if (fj && Date.now() - Number(fj.at || 0) < 6 * 3600 * 1000) add('auto-fail', 'warn', '自动写失败', '最近失败：' + String(fj.why || '').slice(0, 50))
  else add('auto-fail', 'ok', '自动写失败', '没有 6 小时内的失败回执')
} else add('auto-fail', 'ok', '自动写失败', '没有失败回执')

const bad = checks.filter((c) => c.level === 'fail'), warn = checks.filter((c) => c.level === 'warn')
const report = { at: new Date().toISOString(), home: HOME.split(HOME).join('<HOME>') ? '<HOME>' : '<HOME>', candidate: { sha: candSha, files: manifest && manifest.candidate ? manifest.candidate.files : null }, summary: { ok: checks.length - bad.length - warn.length, warn: warn.length, fail: bad.length }, checks }
if (JSONOUT) console.log(JSON.stringify(report))
else {
  console.log('真海只读验收 · ' + report.at)
  for (const c of checks) console.log('  ' + (c.level === 'ok' ? '✓' : c.level === 'warn' ? '!' : '✗') + ' ' + c.label + '：' + c.detail)
  console.log('结果：' + report.summary.ok + ' 过 / ' + report.summary.warn + ' 提醒 / ' + report.summary.fail + ' 不过')
}
process.exit(bad.length ? 1 : 0)
