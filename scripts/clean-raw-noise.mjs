#!/usr/bin/env node
/**
 * 清理 raw 噪声：自动消息（goal_round/system-reminder）与重复的 user/me 行。
 * 默认 dry-run；带 --apply --yes 才写。写前备份 raw 和 data.json；
 * 保住有 evidenceRef 指向的行，重排后更新 evidenceRef.line，重建 hash 链。
 *
 * 用法：node scripts/clean-raw-noise.mjs --sea main --file 2026-12-26.jsonl [--apply --yes]
 */
import { existsSync, mkdirSync, openSync, closeSync, readFileSync, writeFileSync, renameSync, unlinkSync, statSync, copyFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { SEAS_DIR } from '../lib/paths.js'
import { planRawNoise } from '../lib/raw-noise.js'
import { verifyRaw } from '../lib/evidence.js'

const args = process.argv.slice(2)
const opt = (name, def) => {
  const i = args.indexOf('--' + name)
  return i >= 0 && args[i + 1] ? args[i + 1] : def
}
const sea = opt('sea', 'main')
const day = opt('file', new Date().toISOString().slice(0, 10) + '.jsonl')
const apply = args.includes('--apply') && args.includes('--yes')
const dir = join(SEAS_DIR, sea, 'raw')
const file = join(dir, day)
const dataPath = join(SEAS_DIR, sea, 'data.json')
const sleep = (ms) => { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms) } catch {} }
// 和 appendRaw / verifyRaw 同一公式：有 attribution 就入链，没有就不加。
const hashOf = (prev, at, who, text, attribution) => createHash('sha256')
  .update(String(prev || '') + '|' + String(at) + '|' + String(who) + '|' + String(text) + (attribution ? '|' + String(attribution) : ''))
  .digest('hex').slice(0, 32)

if (!existsSync(file)) { console.error('文件不存在：' + file); process.exit(2) }
let data = null
try { data = JSON.parse(readFileSync(dataPath, 'utf8')) } catch {}
const points = (data && data.points) || []
const protectedOld = new Set()
const _refsOf = (p) => [p && p.evidenceRef, ...(p && Array.isArray(p.evidenceRefs) ? p.evidenceRefs : [])].filter((r) => r && r.file === day && Number(r.line) > 0)
for (const p of points) {
  for (const er of _refsOf(p)) protectedOld.add(Number(er.line))
}

function plan(lines) {
  const parsed = lines.map((s) => { try { return JSON.parse(s) } catch { return null } })
  return planRawNoise(parsed, protectedOld)
}

const orig = readFileSync(file, 'utf8').split('\n').filter((x) => x.trim())
const p = plan(orig)
const keep = p.filter((x) => x.keep)
const removed = p.filter((x) => !x.keep)
const oldToNew = new Map()
keep.forEach((x, i) => oldToNew.set(x.line, i + 1))
const refsWillMove = []
for (const pt of points) {
  for (const er of _refsOf(pt)) {
    if (oldToNew.has(Number(er.line))) {
      if (oldToNew.get(Number(er.line)) !== Number(er.line)) refsWillMove.push({ id: pt.id, from: Number(er.line), to: oldToNew.get(Number(er.line)) })
    }
  }
}
const summary = {
  sea, file: day, lines: orig.length,
  keep: keep.length, remove: removed.length,
  removeByKind: { auto: removed.filter((x) => x.kind === 'auto').length, duplicate: removed.filter((x) => x.kind === 'duplicate').length },
  evidenceRefs: protectedOld.size,
  evidenceRefsWillMove: refsWillMove.length,
  backup: apply ? join(SEAS_DIR, sea, `raw-clean-${day}.${Date.now()}.bak`) : '',
}
if (!apply) { console.log(JSON.stringify({ ...summary, dryRun: true }, null, 2)); process.exit(0) }

// 拿 raw 锁，防旧监听在清理时继续追加；拿不到就停，不硬来。
const lockPath = file + '.lock'
let fd = -1
const t0 = Date.now()
while (true) {
  try { fd = openSync(lockPath, 'wx'); break } catch (e) {
    if (!e || e.code !== 'EEXIST' || Date.now() - t0 > 4000) { console.error('拿不到 raw 锁，没清。'); process.exit(3) }
    try { if (Date.now() - statSync(lockPath).mtimeMs > 10000) { try { unlinkSync(lockPath) } catch {}; continue } } catch {}
    sleep(20)
  }
}
try {
  const stamp = Date.now()
  const rawBak = join(SEAS_DIR, sea, `raw-clean-${day}.${stamp}.bak`)
  const dataBak = join(SEAS_DIR, sea, `data.json.raw-clean-${stamp}.bak`)
  copyFileSync(file, rawBak)
  if (existsSync(dataPath)) copyFileSync(dataPath, dataBak)

  let prev = ''
  const rebuilt = []
  for (const x of keep) {
    const j = JSON.parse(orig[x.line - 1])
    const hash = hashOf(prev, j.at, j.who, j.text, j.attribution || '')
    rebuilt.push(JSON.stringify({ ...j, prev, hash }))
    prev = hash
  }
  const tmp = file + '.clean.tmp'
  writeFileSync(tmp, rebuilt.join('\n') + '\n', 'utf8')
  renameSync(tmp, file)

  // data.json：只在确实有 evidenceRef 行号移动时改，并备份；只动 evidenceRef.line。
  let dataChanged = false
  for (const pt of points) {
    for (const er of _refsOf(pt)) {
      if (oldToNew.has(Number(er.line))) {
        const to = oldToNew.get(Number(er.line))
        if (to !== Number(er.line)) { er.line = to; dataChanged = true }
      }
    }
  }
  if (dataChanged) {
    const dtmp = dataPath + '.clean.tmp'
    writeFileSync(dtmp, JSON.stringify(data, null, 2), 'utf8')
    renameSync(dtmp, dataPath)
  }
  const v = verifyRaw(sea, day)
  const report = { ...summary, applied: true, backup: rawBak, dataBackup: dataChanged ? dataBak : '', dataChanged, verify: { ok: v.ok, linear: v.linear, hashed: v.hashed, problems: v.problems.length, forks: v.forks, legacyHashed: v.legacyHashed } }
  console.log(JSON.stringify(report, null, 2))
} finally {
  try { closeSync(fd) } catch {}
  try { unlinkSync(lockPath) } catch {}
}
