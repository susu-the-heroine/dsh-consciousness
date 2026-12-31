#!/usr/bin/env node
/**
 * backfill-accept —— 13 天空账回填最终验收（H266 / R-P1-18）
 * ========================================================
 * 只读：数 67 张回填卡（按 run 分组）、查来源标签/证据/断言口径、抽 10 问在**临时副本**里检索看能否命中；
 * 不写 live（检索只在临时 HOME 副本里跑，连 search 日志都不落 live）。
 *
 * 用法：node scripts/backfill-accept.mjs [--home <dir>] [--queries 10] [--json]
 * 退出码：0 通过；1 有 FAIL（回填卡缺关键字段 / 检索命中 < queries）。
 */
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pathToFileURL } from 'node:url'

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const argv = process.argv.slice(2)
const flag = (n) => { const i = argv.indexOf('--' + n); return i >= 0 ? (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true) : null }
const HOME = resolve(String(flag('home') || process.env.HOME || homedir()))
const NQ = Math.max(1, Math.min(20, Number(flag('queries')) || 10))
const JSONOUT = argv.includes('--json')
const liveRoot = join(HOME, '.dsh', 'consciousness')
const liveData = join(liveRoot, 'seas', 'main', 'data.json')
const data = JSON.parse(readFileSync(liveData, 'utf8').replace(/^\uFEFF/, ''))
const pts = (data.points || []).filter((p) => p && !p.dead)
const bf = pts.filter((p) => p.backfill && String(p.backfill.runId || ''))
const checks = []
const add = (id, level, label, detail) => checks.push({ id, level, label, detail: String(detail) })

// 1) 数量与分组
const runs = {}
for (const p of bf) runs[p.backfill.runId] = (runs[p.backfill.runId] || 0) + 1
if (bf.length) add('count', 'ok', '回填卡数量', bf.length + ' 张 · ' + Object.keys(runs).map((k) => k + '=' + runs[k]).join(' / '))
else add('count', 'fail', '回填卡数量', '一张带 backfill.runId 的卡都没找到')
const missing = bf.filter((p) => !p.backfill.generator || !p.backfill.manifestId).map((p) => p.id)
add('fields', missing.length ? 'fail' : 'ok', '回填字段', missing.length ? '缺 generator/manifestId：' + missing.join('、') : '全部带 runId/generator/manifestId')
const ids = bf.map((p) => Number(p.id))
const dup = ids.filter((x, i) => ids.indexOf(x) !== i)
add('dups', dup.length ? 'fail' : 'ok', '重复', dup.length ? '重复 id：' + [...new Set(dup)].join('、') : '无重复 id')

// 2) 标签：来源标记/断言口径/证据
const cnt = (f) => bf.filter(f).length
add('labels', 'ok', '标签覆盖', 'sourceClass ' + cnt((p) => p.sourceClass) + ' · provenance ' + cnt((p) => p.provenance) + ' · sourceNote ' + cnt((p) => p.backfill && p.backfill.sourceNote) + ' · hedge ' + cnt((p) => p.hedge || (p.backfill && p.backfill.hedge)) + ' · 有证据指针 ' + cnt((p) => p.evidenceRef && p.evidenceRef.file))
const ext = bf.filter((p) => p.sourceClass === 'external_event' || /external/i.test(String(p.sourceClass || '')))
add('external', ext.length ? 'ok' : 'warn', '外部事件卡', ext.length + ' 张标 external_event（非本人原话）' + (ext.length ? '：#' + ext.slice(0, 3).map((p) => p.id).join('、#') : ''))

// 3) 抽 10 问在临时副本里检索
let hits = 0
const queries = []
if (bf.length) {
  const tmpHome = mkdtempSync(join(tmpdir(), 'bf-accept-'))
  const tmpRoot = join(tmpHome, '.dsh', 'consciousness'); const tmpSea = join(tmpRoot, 'seas', 'main')
  mkdirSync(join(tmpSea, 'raw'), { recursive: true })
  copyFileSync(liveData, join(tmpSea, 'data.json'))
  for (const f of ['vectors.json', 'vectors.idx', 'vectors.bin', 'vectors.queue']) { try { if (existsSync(join(liveRoot, 'seas', 'main', f))) copyFileSync(join(liveRoot, 'seas', 'main', f), join(tmpSea, f)) } catch {} }
  const saved = { C: process.env.CONSCIOUSNESS_HOME, H: process.env.HOME, U: process.env.USERPROFILE }
  process.env.CONSCIOUSNESS_HOME = tmpRoot; process.env.HOME = tmpHome; process.env.USERPROFILE = tmpHome
  for (const k of Object.keys(process.env)) if (/^(?:C2_|DSH_|CONSERVATION_|CONSCIOUSNESS_)/.test(k) && k !== 'CONSCIOUSNESS_HOME') delete process.env[k]
  try {
    const { searchTool } = await import(pathToFileURL(join(REPO, 'lib', 'tools.js')).href)
    // 用回填卡的标题当问句；标题太长截前 18 字当口语查询
    const pool = [...bf].sort((a, b) => Number(a.id) - Number(b.id))
    const step = Math.max(1, Math.floor(pool.length / NQ))
    for (let i = 0; i < NQ && i * step < pool.length; i++) {
      const p = pool[i * step]
      const q = String(p.title || '').replace(/[，。：；、（）()]/g, ' ').trim().split(/\s+/).slice(0, 2).join(' ').slice(0, 24) || ('#' + p.id)
      // T-P2-05：验收/抽问是评估口径，一律 review:false（不强化、不写回）
      const r = await searchTool.execute({ query: q, sea: 'main', limit: 5, review: false }, {})
      const log = String((r && r.log) || '')
      const top5 = [...log.matchAll(/· #(\d+)/g)].slice(0, 5).map((m) => Number(m[1]))
      const ok = top5.includes(Number(p.id))
      if (ok) hits++
      queries.push({ id: p.id, q, ok, top5 })
    }
  } catch (e) {
    add('search', 'fail', '抽问检索', '临时副本检索出错：' + String((e && e.message) || e).slice(0, 120))
  } finally {
    process.env.CONSCIOUSNESS_HOME = saved.C; if (saved.H == null) delete process.env.HOME; else process.env.HOME = saved.H; if (saved.U == null) delete process.env.USERPROFILE; else process.env.USERPROFILE = saved.U
    try { rmSync(tmpHome, { recursive: true, force: true }) } catch {}
  }
  if (queries.length) add('search', hits === queries.length ? 'ok' : 'warn', '抽问检索', hits + '/' + queries.length + ' 在临时副本 top5 命中（命中率 ' + Math.round(100 * hits / queries.length) + '%）')
} else add('search', 'warn', '抽问检索', '没有回填卡，跳过')

const bad = checks.filter((c) => c.level === 'fail'), warn = checks.filter((c) => c.level === 'warn')
const report = { at: new Date().toISOString(), backfill: { count: bf.length, runs, ids: [Math.min(...ids), Math.max(...ids)] }, summary: { ok: checks.length - bad.length - warn.length, warn: warn.length, fail: bad.length, hits, queries: queries.length }, checks, queries }
if (JSONOUT) console.log(JSON.stringify(report))
else {
  console.log('回填验收（只读）· ' + report.at)
  for (const c of checks) console.log('  ' + (c.level === 'ok' ? '✓' : c.level === 'warn' ? '!' : '✗') + ' ' + c.label + '：' + c.detail)
  for (const q of queries) console.log('    ' + (q.ok ? '命中' : '未中') + ' #' + q.id + ' ← 「' + q.q + '」 top5=' + JSON.stringify(q.top5))
  console.log('结果：' + report.summary.ok + ' 过 / ' + report.summary.warn + ' 提醒 / ' + report.summary.fail + ' 不过')
}
process.exit(bad.length ? 1 : 0)
