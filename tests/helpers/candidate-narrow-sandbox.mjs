#!/usr/bin/env node
/**
 * 候选缩库沙箱场景（G5 / 接 F1）。由 tests/fusion-candidate-narrow.mjs 起子进程跑。
 * 为什么起子进程：本机系统 node (v22.14) 的 node:sqlite 没有 FTS5 模块，
 * 而 DSH 运行时的 node (v24.22) 有；缩库的 FTS 路只有在有 FTS5 的 node 里才能真跑。
 * 本脚本自带临时 HOME/临时根；跑法：node tests/helpers/candidate-narrow-sandbox.mjs
 * 成功打印 `NARROW_OK ...` 并退出 0；失败打印 `NARROW_FAIL ...` 并退出 1。
 */
import './test-isolation.mjs'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const fail = (msg) => { console.log('NARROW_FAIL ' + msg); process.exit(1) }

// 0) 当前 node 是否支持 FTS5（不支持就别装缩库已跑）
{
  let ok = false
  try {
    const db = new DatabaseSync(':memory:')
    db.exec('CREATE VIRTUAL TABLE t USING fts5(x)')
    db.close(); ok = true
  } catch {}
  if (!ok) fail('node:sqlite 无 FTS5 模块（换有 FTS5 的 node，如 DSH 运行时 node 24）')
}

const base = mkdtempSync(join(tmpdir(), 'fusion-cand-narrow-'))
const home = join(base, 'home')
mkdirSync(home, { recursive: true })
const root = join(home, 'newroot')
mkdirSync(join(root, 'seas', 'main'), { recursive: true })
mkdirSync(join(root, 'identity'), { recursive: true })
const NOW = Date.parse('2026-12-28T00:00:00Z')
const P = (id, title, text, extra = {}) => ({
  id, title, text, born: NOW - id * 60000, lastSeen: NOW - id * 60000,
  strength: 30, layer: 'core', category: ['生活'], entities: ['测试'], polarity: 0,
  evidenceRef: null, confidence: 0.9, ...extra,
})
const points = []
for (let i = 1; i <= 569; i++) points.push(P(i, '日常碎片 ' + i, '今天聊了剪辑、素材、文件、天气和别的第 ' + i + ' 件小事。'))
// 30 张干扰卡也带「快递/签收单」：让 FTS 候选够 20 条，缩库才会真触发；目标卡 #600 命中全部词。
for (let i = 570; i <= 599; i++) points.push(P(i, '快递签收单的琐事 ' + i, '他提过快递签收单的事，说改天再看第 ' + i + ' 件。'))
points.push(P(600, '星际快递的签收单', '他把星际快递的签收单塞进蓝色箱子，说月底再拆。'))
writeFileSync(join(root, 'seas', 'main', 'data.json'), JSON.stringify({ points, edges: [] }), 'utf8')
writeFileSync(join(root, 'seas', 'main', 'meta.json'), JSON.stringify({ name: '主海', relationship: '并肩' }), 'utf8')
writeFileSync(join(root, 'identity', 'identity.json'), JSON.stringify({ version: 1, name: '主', relationship: '并肩' }), 'utf8')

const env = {
  USERPROFILE: home, HOME: home, TMP: join(home, 'tmp'), TEMP: join(home, 'tmp'),
  CONSCIOUSNESS_HOME: root,
  C2_NO_MONITOR: '1', C2_NO_WARM: '1', C2_NO_VECTOR_BACKFILL: '1', C2_NO_EMBED: '1', C2_NO_REFUSAL_LOG: '1',
  C2_KERNEL: 'off', C2_FUSION_PANEL: '0', DSH_AUTO_WRITE: '0', DSH_AUTO_EXTRACT: '0',
  DSH_SQLITE_MIRROR: '1', DSH_WRITER: 'js', C2_BACKUP_PRUNE: '0',
  C2_TRACE: '1', C2_FUSE: '0', C2_FOREIGN_RANK: '0',
  // 2026-12-28（G14）：默认 <=2000 条不缩库（1k 真库回旧全库热路径）；本沙箱专门验证「缩库真的执行」，
  // 所以显式强制缩库。C2_CAND_N 不设 → 600 条公式给 80/趟，两趟并集 20..599。
  C2_CAND_MIN_PTS: '0',
}
for (const k of Object.keys(env)) process.env[k] = env[k]

const errs = []
const origErr = process.stderr.write.bind(process.stderr)
process.stderr.write = (chunk, ...rest) => { errs.push(String(chunk)); return true }
try {
  const M = await import('../../lib/sqlite-mirror.js')
  const r0 = M.replaceAll('main', points, [])
  if (!r0 || r0.ok !== true) fail('镜像没建好：' + JSON.stringify(r0).slice(0, 200))
  const T = await import('../../lib/tools.js')
  const r = await T.searchTool.execute({ query: '星际快递 签收单 蓝色箱子', review: false, limit: 5 }, { sea: 'main' })
  const log = String((r && r.log) || '')
  const trace = errs.join('')
  if (!r || r.ok !== true) fail('search 没返回 ok：' + log.slice(0, 300))
  if (/\[trace\] cand-err/.test(trace)) fail('候选层报错：' + trace.slice(0, 600))
  const candM = trace.match(/\[trace\] cand ids=(\d+)/)
  if (!candM) fail('没有 cand ids 行：' + trace.slice(0, 800))
  const candN = Number(candM[1] || 0)
  if (candN < 20) fail('候选数 ' + candN + ' < 20（缩库会退回整库）：' + trace.slice(0, 800))
  const narM = trace.match(/\[trace\] narrow total=600 ids=\d+ personal=true via=data sub=(\d+)/)
  if (!narM) fail('narrow 行缺失（缩库没真执行）：' + trace.slice(0, 800))
  const subN = Number(narM[1] || 0)
  if (subN < 20 || subN >= 600) fail('缩库子集大小异常：' + subN)
  const ids = [...log.matchAll(/· #(\d+)/g)].map((m) => Number(m[1]))
  if (!ids.includes(600)) fail('目标卡 #600 没被搜到：' + ids.slice(0, 8).join(',') + ' | log=' + log.slice(0, 400))
  console.log(`NARROW_OK cand=${candN} sub=${subN} top=${ids.slice(0, 5).join(',')}`)
  process.exitCode = 0
} catch (e) {
  fail('抛出异常：' + String((e && e.stack) || e).slice(0, 800))
} finally {
  process.stderr.write = origErr
  try { rmSync(base, { recursive: true, force: true }) } catch {}
}
