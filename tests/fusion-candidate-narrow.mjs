#!/usr/bin/env node
/**
 * 候选缩库回归（2026-12-28 G5，接 F1）
 *
 * F1 修的坑：lib/tools.js 调 candidatesFor / pointsByIds 却没 import，ReferenceError 被外层 catch 吞掉，
 * 「>500 条候选缩库」这段死代码从来没执行过（每问全库扫）。
 * 两层锁：
 *   1) 静态：tools.js 必须真的 import 这两个名字；缩库调用点 / _idxKey 标记必须还在。
 *   2) 运行：tests/helpers/candidate-narrow-sandbox.mjs 在临时 HOME/临时根造 600 条 + SQLite 镜像，
 *      走真实 memory_search，断言 C2_TRACE 打出 `cand ids=` 与 `narrow total=600 ... via=data sub=...`，
 *      且目标卡 #600 搜得到。若 import 再丢，narrow 行不会出现（只剩 cand-err），子进程会红。
 *
 * 注意（本机环境事实，2026-12-28 G5 实测）：
 *   - 系统 node v22.14 的 node:sqlite 没有 FTS5 模块（`no such module: fts5`）；
 *   - DSH 运行时 node v24.22 有 FTS5；live 的 memory.db 里也确实有 points_fts 表。
 *   所以运行层优先用「有 FTS5 的 node」：当前进程有就直接跑，没有就找 DSH 运行时 node；
 *   两者都没有才 skip（不会假绿：skip 会明确写原因）。
 * 隔离：临时 HOME + 临时 CONSCIOUSNESS_HOME，不碰 live。
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SANDBOX = join(ROOT, 'tests', 'helpers', 'candidate-narrow-sandbox.mjs')

function hasFts5() {
  try {
    const db = new DatabaseSync(':memory:')
    db.exec('CREATE VIRTUAL TABLE t USING fts5(x)')
    db.close()
    return true
  } catch { return false }
}

function pickRuntimeNode() {
  if (hasFts5()) return { node: process.execPath, why: '当前 node（有 FTS5）' }
  const cands = []
  if (process.env.G5_NODE) cands.push(process.env.G5_NODE)
  if (process.env.LOCALAPPDATA) {
    cands.push(join(process.env.LOCALAPPDATA, 'Programs', 'DeepSeek Harness', 'resources', 'runtime', 'primary-runtime', 'dependencies', 'node', 'bin', 'node.exe'))
  }
  for (const c of cands) {
    if (!c || !existsSync(c)) continue
    try {
      const r = spawnSync(c, ['-e', "const{DatabaseSync}=require('node:sqlite');const d=new DatabaseSync(':memory:');d.exec('CREATE VIRTUAL TABLE t USING fts5(x)');console.log('FTS5_OK')"], { encoding: 'utf8', timeout: 20000 })
      if (r.status === 0 && /FTS5_OK/.test(r.stdout || '')) return { node: c, why: 'DSH 运行时 node（有 FTS5）：' + c }
    } catch {}
  }
  return null
}

test('静态：tools.js 真的 import 了 candidatesFor / pointsByIds，缩库调用仍在', () => {
  const src = readFileSync(join(ROOT, 'lib', 'tools.js'), 'utf8')
  assert.ok(/import\s*\{[^}]*\bcandidatesFor\b[^}]*\}\s*from\s*['"]\.\/candidates\.js['"]/.test(src),
    'tools.js 缺 `import { candidatesFor } from ./candidates.js`（F1 静默失效会复发）')
  assert.ok(/import\s*\{[^}]*\bpointsByIds\b[^}]*\}\s*from\s*['"]\.\/sqlite-mirror\.js['"]/.test(src),
    'tools.js 缺 `import { pointsByIds } from ./sqlite-mirror.js`（回退分支会 ReferenceError）')
  assert.ok(/await\s+candidatesFor\(/.test(src), 'tools.js 里缩库调用 candidatesFor 不见了')
  assert.ok(/pointsByIds\(sea,\s*_ids\)/.test(src), 'tools.js 里 pointsByIds 回退调用不见了')
  assert.ok(/_idxKey:\s*'sub:'/.test(src), '缩库后的 _idxKey 标记不见了（缓存会串味）')
})

test('运行：600 条记忆走 memory_search，缩库真的执行且目标卡搜得到', (t) => {
  const rt = pickRuntimeNode()
  if (!rt) {
    t.skip('系统 node 的 node:sqlite 无 FTS5，且未找到 DSH 运行时 node（可设 G5_NODE 指向带 FTS5 的 node）；跳过运行层（静态锁仍生效）')
    return
  }
  const r = spawnSync(rt.node, [SANDBOX], { encoding: 'utf8', timeout: 120000, cwd: ROOT, env: { ...process.env } })
  const out = String((r.stdout || '') + '\n' + (r.stderr || '')).replace(/ExperimentalWarning[^\n]*\n?/g, '').replace(/\(Use `node --trace-warnings[^\n]*\n?/g, '')
  assert.equal(r.status, 0, `缩库沙箱应通过（${rt.why}）：\n` + out.slice(-1500))
  const m = out.match(/NARROW_OK cand=(\d+) sub=(\d+) top=([^\s]+)/)
  assert.ok(m, '应打印 NARROW_OK，实际：\n' + out.slice(-1200))
  assert.ok(Number(m[1]) >= 20, '候选数应 ≥20，实际 ' + m[1])
  assert.ok(Number(m[2]) >= 20 && Number(m[2]) < 600, '缩库子集应在 20..599，实际 ' + m[2])
  assert.ok(m[3].split(',').includes('600'), '目标卡 #600 应在 top 里，实际 ' + m[3])
})
