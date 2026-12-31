#!/usr/bin/env node
/**
 * 2026-12-31 · 旧 11 张自动卡日期修正（H471 日期守卫之前的臆造 2026-12-27）。
 * 默认 dry-run；--apply 先备份 data.json 再原子写；只动指定 11 张卡的 title/text 日期。
 * 真海执行前必须停写窗口（或确保无进程在写）；本脚本不碰 raw/证据/金标。
 */
import { readFileSync, writeFileSync, copyFileSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { homedir } from 'node:os'

const args = process.argv.slice(2)
const apply = args.includes('--apply')
const dataArg = args.find((x) => x.startsWith('--data='))
const dataFile = dataArg ? dataArg.slice(7) : join(homedir(), '.dsh', 'consciousness', 'seas', 'main', 'data.json')
const MAP = {
  1100: '2026-12-28', 1101: '2026-12-28',
  1112: '2026-12-29', 1113: '2026-12-29', 1116: '2026-12-29', 1118: '2026-12-29', 1120: '2026-12-29', 1191: '2026-12-29',
  1208: '2026-12-30', 1212: '2026-12-30', 1213: '2026-12-30',
}

function rewrite(id, s) {
  let out = String(s || '')
  if (id === 1213) out = out.replace(/^2026-12-27\s*说要去打针/, '2026-12-30 他说要去打针')
  return out.replace(/2026-12-27/g, MAP[id])
}

if (!existsSync(dataFile)) { console.error('缺 data.json：' + dataFile); process.exit(1) }
const data = JSON.parse(readFileSync(dataFile, 'utf8').replace(/^\uFEFF/, ''))
const pts = Array.isArray(data.points) ? data.points : []
const changes = []
for (const p of pts) {
  const id = Number(p.id)
  if (!MAP[id]) continue
  const beforeT = String(p.title || ''); const beforeX = String(p.text || '')
  const afterT = rewrite(id, beforeT); const afterX = rewrite(id, beforeX)
  if (afterT !== beforeT || afterX !== beforeX) changes.push({ id, beforeT, afterT, beforeX, afterX })
}
const wrong = pts.filter((p) => MAP[Number(p.id)] && (String(p.title || '') + String(p.text || '')).includes('2026-12-27')).length
console.log(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', dataFile, planned: changes.length, stillWrong: wrong, changes: changes.map((c) => ({ id: c.id, title: c.afterT, text: c.afterX.slice(0, 90) })) }, null, 1))
if (!apply) process.exit(0)
if (!changes.length) { console.log('没有可改的卡；不动'); process.exit(0) }
const bak = dataFile + '.pre-datefix-' + Date.now() + '.bak'
copyFileSync(dataFile, bak)
for (const c of changes) {
  const p = pts.find((x) => Number(x.id) === c.id)
  p.title = c.afterT; p.text = c.afterX; p.editedAt = Date.now()
}
const tmp = dataFile + '.tmp-' + process.pid
writeFileSync(tmp, JSON.stringify(data), 'utf8')
const { renameSync } = await import('node:fs')
renameSync(tmp, dataFile)
const re = JSON.parse(readFileSync(dataFile, 'utf8'))
const left = (re.points || []).filter((p) => MAP[Number(p.id)] && (String(p.title || '') + String(p.text || '')).includes('2026-12-27')).length
console.log(JSON.stringify({ applied: changes.length, backup: bak, leftWrong: left }))
if (left) process.exit(2)
