#!/usr/bin/env node
/**
 * 只读审计：拿现行库里的冲突标记，用 v2 改口判定重新过一遍。
 * 不改任何文件。默认查 ~/.dsh/consciousness-seas/main/data.json。
 *
 * 用法：
 *   node scripts/audit-conflicts.mjs
 *   node scripts/audit-conflicts.mjs "C:\path\to\data.json"
 */
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { conflictBetween } from '../lib/contradict.js'

const dataPath = process.argv[2] || join(homedir(), '.dsh', 'consciousness-seas', 'main', 'data.json')
const data = JSON.parse(readFileSync(dataPath, 'utf8').replace(/^\uFEFF/, ''))
const pts = data.points || []
const byId = new Map(pts.map((p) => [Number(p.id), p]))
const seen = new Set()
const pairs = []
for (const p of pts) {
  for (const c of (p.conflictWith || [])) {
    const id = Number(c && c.id ? c.id : c)
    if (!id) continue
    const k = [Number(p.id), id].sort((a, b) => a - b).join('-')
    if (seen.has(k)) continue
    seen.add(k)
    const q = byId.get(id)
    if (q) pairs.push({ a: p, b: q })
  }
}

let flagged = 0
for (const { a, b } of pairs) if (conflictBetween(a, b).conflict) flagged++

let superseded = 0
let supersededOk = 0
for (const p of pts) {
  if (!p.supersededBy) continue
  superseded++
  const q = byId.get(Number(p.supersededBy))
  if (q && conflictBetween(p, q).conflict) supersededOk++
}

console.log(JSON.stringify({
  data: dataPath,
  points: pts.length,
  alive: pts.filter((p) => !p.dead).length,
  conflictPoints: pts.filter((p) => Array.isArray(p.conflictWith) && p.conflictWith.length).length,
  conflictPairs: pairs.length,
  v2StillFlags: flagged,
  supersededMarked: superseded,
  v2SupportsSuperseded: supersededOk,
}, null, 2))
