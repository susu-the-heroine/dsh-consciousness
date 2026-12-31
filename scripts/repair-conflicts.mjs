#!/usr/bin/env node
/**
 * 清理旧判据留下的改口/冲突误标（默认只报告，不改）。
 *
 *   node scripts/repair-conflicts.mjs [data.json]            # 只看，不写
 *   node scripts/repair-conflicts.mjs [data.json] --apply --yes  # 写回（先自动备份）
 *
 * 规则：拿 v2 conflictBetween 复核每一对。
 *   - 不成立的 conflictWith 两边都摘掉；摘空就删字段
 *   - 不成立的 supersededBy / supersededAt 摘掉
 * 只动这两个冲突字段，不动正文、边、证据、归档、时间。
 * 写入前自动在同目录留一份 data.json.repair-<时间>.bak。
 * 这是离线修复：跑之前先停掉写入，或者先拷一份库来跑。
 */
import { copyFileSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { conflictBetween } from '../lib/contradict.js'
import { acquireWriteLock } from '../lib/lock.js'

const args = process.argv.slice(2)
const apply = args.includes('--apply')
const yes = args.includes('--yes')
const lockAt = args.indexOf('--lock')
const lockName = lockAt >= 0 ? args[lockAt + 1] : null
if (lockAt >= 0 && (!lockName || lockName.startsWith('--'))) {
  console.error('--lock 后面要跟识海名，比如 --lock main')
  process.exit(2)
}
const positional = args.filter((x, i) => !x.startsWith('--') && !(lockAt >= 0 && i === lockAt + 1))
const dataPath = positional[0] || join(homedir(), '.dsh', 'consciousness-seas', 'main', 'data.json')

if (apply && !yes) {
  console.error('要写回就同时带 --apply --yes；只带 --apply 不会动文件。')
  process.exit(2)
}

const data = JSON.parse(readFileSync(dataPath, 'utf8').replace(/^\uFEFF/, ''))
const pts = data.points || []
const byId = new Map(pts.map((p) => [Number(p.id), p]))
const pairKey = (a, b) => [Number(a), Number(b)].sort((x, y) => x - y).join('-')

const before = {
  conflictPoints: pts.filter((p) => Array.isArray(p.conflictWith) && p.conflictWith.length).length,
  conflictEntries: pts.reduce((n, p) => n + (Array.isArray(p.conflictWith) ? p.conflictWith.length : 0), 0),
  superseded: pts.filter((p) => p.supersededBy).length,
}

const keepPairs = new Set()
const dropPairs = new Set()

for (const p of pts) {
  if (!p.supersededBy) continue
  const q = byId.get(Number(p.supersededBy))
  if (!q) { dropPairs.add(pairKey(p.id, p.supersededBy)); continue }
  const k = pairKey(p.id, q.id)
  if (keepPairs.has(k) || dropPairs.has(k)) continue
  if (conflictBetween(p, q).conflict) keepPairs.add(k)
  else dropPairs.add(k)
}

for (const p of pts) {
  for (const c of (p.conflictWith || [])) {
    const id = Number(c && c.id ? c.id : c)
    const q = byId.get(id)
    const k = pairKey(p.id, id)
    if (!q) { dropPairs.add(k); continue }
    if (keepPairs.has(k) || dropPairs.has(k)) continue
    if (conflictBetween(p, q).conflict) keepPairs.add(k)
    else dropPairs.add(k)
  }
}

let removedConflict = 0
let removedSuperseded = 0
for (const p of pts) {
  if (p.supersededBy && dropPairs.has(pairKey(p.id, p.supersededBy))) {
    delete p.supersededBy
    delete p.supersededAt
    removedSuperseded++
  }
  if (Array.isArray(p.conflictWith)) {
    const beforeN = p.conflictWith.length
    p.conflictWith = p.conflictWith.filter((c) => {
      const id = Number(c && c.id ? c.id : c)
      if (!byId.has(id) || dropPairs.has(pairKey(p.id, id))) return false
      return true
    })
    removedConflict += beforeN - p.conflictWith.length
    if (!p.conflictWith.length) delete p.conflictWith
  }
}

const after = {
  conflictPoints: pts.filter((p) => Array.isArray(p.conflictWith) && p.conflictWith.length).length,
  conflictEntries: pts.reduce((n, p) => n + (Array.isArray(p.conflictWith) ? p.conflictWith.length : 0), 0),
  superseded: pts.filter((p) => p.supersededBy).length,
}

const out = { data: dataPath, dryRun: !apply, before, after, removedConflict, removedSuperseded, keptPairs: keepPairs.size, droppedPairs: dropPairs.size }

if (apply) {
  let lock = null
  if (lockName) {
    lock = acquireWriteLock(lockName, 3)
    if (!lock) {
      console.error('拿不到写锁：' + lockName + ' 正在被别的窗口写，先停手，过几秒再试。')
      process.exit(3)
    }
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const bak = dataPath + '.repair-' + stamp + '.bak'
  try {
    copyFileSync(dataPath, bak)
    const tmp = dataPath + '.repair-tmp-' + process.pid
    writeFileSync(tmp, JSON.stringify(data), 'utf8')
    renameSync(tmp, dataPath)
    out.backup = bak
  } finally {
    try { lock && lock.release && lock.release() } catch {}
  }
}

console.log(JSON.stringify(out, null, 2))
