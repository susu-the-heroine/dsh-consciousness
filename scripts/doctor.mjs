#!/usr/bin/env node
/**
 * doctor —— 首装体检（H251 / T-P1-17）
 * ====================================
 * 一键检查：Node/平台、DSH 侧安装、live 配置、数据根、备份、向量、日志是否还有明文 q、
 * 自动写失败回执、自动卡/待复核/隔离/认识数量、Python（导入旧库才要）。
 * 只读；输出不印正文、不印用户名（HOME 替换成 <HOME>）。
 *
 * 用法：
 *   node scripts/doctor.mjs [--home <dir>] [--json] [--out <诊断包.json>]
 * 退出码：0 全过或只有 WARN；1 有 FAIL。
 */
import { existsSync, readdirSync, readFileSync, statSync, statfsSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url)); const REPO = resolve(HERE, '..')
const argv = process.argv.slice(2)
const flag = (n) => { const i = argv.indexOf('--' + n); return i >= 0 ? (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true) : null }
const HOME = resolve(String(flag('home') || process.env.HOME || homedir()))
const JSONOUT = argv.includes('--json')
const outArg = flag('out')
const redact = (s) => String(s == null ? '' : s).split(HOME).join('<HOME>')
const readJson = (p) => { try { return JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, '')) } catch { return null } }
const checks = []
const add = (id, level, label, detail, hint) => checks.push({ id, level, label, detail: redact(detail), ...(hint ? { hint: redact(hint) } : {}) })

// 1) 运行时
const major = Number(String(process.version).replace(/^v/, '').split('.')[0])
add('node', major >= 18 ? 'ok' : 'fail', 'Node 运行时', process.version + ' · ' + process.platform + '-' + process.arch, major >= 18 ? '' : '装 Node 18 以上')

// 2) DSH 侧安装
const pkg = join(HOME, '.dsh', 'profiles', 'desktop', 'node_modules', 'dsh-consciousness2', 'package.json')
const pj = existsSync(pkg) ? readJson(pkg) : null
if (pj) add('installed', 'ok', 'DSH 插件安装', 'dsh-consciousness2@' + String(pj.version || '?'))
else add('installed', 'fail', 'DSH 插件安装', '没在 ~/.dsh/profiles/desktop 找到 dsh-consciousness2', '在 DSH 里装一次插件，或确认 profile 是 desktop')

// 3) live 热配置
const liveCfg = join(HOME, '.dsh', 'consciousness-live.json')
if (existsSync(liveCfg)) add('live-config', 'ok', '热配置', 'consciousness-live.json 在')
else add('live-config', 'warn', '热配置', '没有 consciousness-live.json（会用默认 cap）', '需要热调参再建：{"capMax":3200}')

// 4) 数据根 + 卡片
const root = join(HOME, '.dsh', 'consciousness')
const mainData = join(root, 'seas', 'main', 'data.json')
const data = existsSync(mainData) ? readJson(mainData) : null
if (data && Array.isArray(data.points)) {
  const pts = data.points.filter((p) => p && !p.dead)
  const n = (f) => pts.filter(f).length
  add('data-root', 'ok', '数据根', 'main ' + pts.length + ' 张活卡 · 待复核 ' + n((p) => p.needsReview) + ' · 隔离 ' + n((p) => p.quarantined) + ' · 自动卡 ' + n((p) => String(p.writer || '') === 'auto-extract'))
  // 5) 备份
  const bkDir = join(root, 'backups', 'main')
  let bks = []
  try { bks = readdirSync(bkDir).filter((f) => f.endsWith('.json')) } catch {}
  if (bks.length) add('backup', 'ok', '备份', 'backups/main 有 ' + bks.length + ' 份')
  else add('backup', 'warn', '备份', 'backups/main 还没备份', '写几条记忆/确认后会自然产生；重要操作前先备份')
  // 6) 原话/证据覆盖
  add('evidence', n((p) => p.quotes && p.quotes.length) ? 'ok' : 'warn', '逐字原话', n((p) => p.quotes && p.quotes.length) + ' 张卡带 quotes · ' + n((p) => p.sourceQuote) + ' 张有 sourceQuote')
  // 7) 自动写失败
  const failFile = join(HOME, '.dsh', 'consciousness-state', 'auto-fail-main.json')
  const fj = existsSync(failFile) ? readJson(failFile) : null
  if (fj && Date.now() - Number(fj.at || 0) < 6 * 3600 * 1000) add('auto-fail', 'warn', '自动写', '最近失败：' + String(fj.why || '').slice(0, 40), '看注入里的【上轮自动记没成】；可手动“记一下”补')
  else add('auto-fail', 'ok', '自动写', '没有新的失败回执')
} else {
  add('data-root', 'fail', '数据根', '没找到可读的 ' + mainData, '先启动 DSH 识别海插件，或确认数据根在 ~/.dsh/consciousness；新装先发一句话初始化')
}

// 8) 向量
const vec = join(root, 'seas', 'main', 'vectors.json')
if (existsSync(vec)) {
  let sz = 0; try { sz = statSync(vec).size } catch {}
  add('vectors', 'ok', '向量索引', 'vectors.json ' + Math.round(sz / 1024) + ' KB')
} else add('vectors', 'warn', '向量索引', '还没 vectors.json', '检索第一次会补；缺太多会后台同步')

// 9) 日志里还有多少明文 q
const logNames = ['consciousness-audit.log', 'consciousness-search-log.jsonl', 'consciousness-inject.log', 'consciousness-pick-log.jsonl', 'consciousness-refusal-log.jsonl']
let plain = 0, rows = 0, files = 0
for (const fn of logNames) {
  const p = join(HOME, '.dsh', fn)
  if (!existsSync(p)) continue
  files++
  let lines = []
  try { lines = readFileSync(p, 'utf8').trim().split(/\r?\n/).slice(-200) } catch { continue }
  for (const l of lines) { try { const j = JSON.parse(l); if (j && (j.q || j.query || j.rawPreview)) plain++ ; rows++ } catch {} }
}
if (files === 0) add('logs', 'warn', '日志', '还没看到日志文件（新装正常）')
else if (plain) add('logs', 'warn', '日志', '最近 200×' + files + ' 行里还有 ' + plain + ' 行带明文 q', '停写后跑：node scripts/log-hash-old.mjs --apply（会先备份）')
else add('logs', 'ok', '日志', '最近日志没看到明文 q（' + rows + ' 行样本）')

// 10) Python（旧库导入/批量才用）
let py = null
try { const r = spawnSync('python', ['--version'], { encoding: 'utf8', timeout: 4000 }); py = /Python\s+(\d+\.\d+)/.exec(String(r.stdout || r.stderr || '')) } catch {}
if (py) add('python', 'ok', 'Python（可选）', py[0] + '（旧库导入/批量才用）')
else add('python', 'warn', 'Python（可选）', '命令 python 不可用', '日常写入/检索不需要；只有旧库导入/批量要')

// 11) 磁盘（主盘）
let disk = null
try { if (typeof statfsSync === 'function') { const s = statfsSync(HOME); const gb = (s.bavail * s.bsize) / 1024 ** 3; disk = gb; add('disk', gb >= 2 ? 'ok' : 'warn', '磁盘余量', gb.toFixed(1) + ' GB 可用', gb >= 2 ? '' : '给备份/向量留点空间') } } catch {}
const bad = checks.filter((c) => c.level === 'fail')
const warn = checks.filter((c) => c.level === 'warn')
const report = {
  at: new Date().toISOString(), home: '<HOME>', version: (() => { try { return readJson(join(REPO, 'package.json')).version || '' } catch { return '' } })(),
  summary: { ok: checks.length - bad.length - warn.length, warn: warn.length, fail: bad.length },
  checks,
}
const out = outArg && outArg !== true ? resolve(String(outArg)) : ''
if (out) { try { writeFileSync(out, JSON.stringify(report, null, 1), 'utf8') } catch (e) { console.error('诊断包写不出：' + String(e.message || e)) } }
if (JSONOUT) console.log(JSON.stringify(report))
else {
  console.log('识海体检 · v' + report.version + ' · ' + report.at)
  for (const c of checks) console.log('  ' + (c.level === 'ok' ? '✓' : c.level === 'warn' ? '!' : '✗') + ' ' + c.label + '：' + c.detail + (c.hint ? '  →  ' + c.hint : ''))
  console.log('结果：' + report.summary.ok + ' 过 / ' + report.summary.warn + ' 提醒 / ' + report.summary.fail + ' 不过' + (out ? ' · 诊断包：' + out : ''))
}
process.exit(bad.length ? 1 : 0)
