#!/usr/bin/env node
/**
 * T-P2-01 / R-P2-02 · 备份字节上限回归（2026-12-31）
 * ===================================================
 * 验证 lib/backup-retention.js + backupSea 的「按字节动态保留」：
 *   1) 纯 pruneBackupDir：最新 + 近 30 天每天头份 + 最后 200 份；40/31 天前整组删、10 天前保留、
 *      向量副档与主备份同生共死；
 *   2) 字节上限：默认 4,000,000,000 B/海；调小后按整组从最旧回删，总字节 ≤ 上限；
 *      最新一份永不删；`C2_BACKUP_MAX_BYTES=0` 关闭字节上限；
 *   3) 单组本身 > 上限：保留最新组并如实标 overCap（不假装达标）；
 *   4) backupSea 端到端（store.js 路径）：写入前备份后目录总字节 ≤ 上限，副档同组删；
 *   5) `C2_BACKUP_PRUNE=0` 一份都不删；`C2_BACKUP_KEEP_RECENT` 仍生效；
 *   6) store-js 的 backupSea 走同一策略（写前备份也受上限约束）。
 * 全部在临时 HOME/root；不碰 live。
 *
 * 跑法：node --test tests/tp201-backup-cap.mjs
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const P = await import('../lib/paths.js')
const BR = await import('../lib/backup-retention.js')
const S = await import('../lib/store.js')
const SJ = await import('../lib/store-js.js')

const SEA = 'bakcap'
const seaDir = join(P.SEAS_DIR, SEA)
const bakDir = join(P.BACKUP_DIR, SEA)
function reset() {
  rmSync(seaDir, { recursive: true, force: true })
  rmSync(bakDir, { recursive: true, force: true })
  mkdirSync(seaDir, { recursive: true })
  mkdirSync(bakDir, { recursive: true })
}
const pad = (n) => String(n).padStart(2, '0')
function stamp(daysAgo, sec = 120000) {
  const d = new Date(Date.now() - daysAgo * 86400000)
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(Math.floor(sec / 3600))}${pad(Math.floor((sec % 3600) / 60))}${pad(sec % 60)}`
}
function put(name, bytes) {
  writeFileSync(join(bakDir, name), 'x'.repeat(bytes), 'utf8')
}
function dirBytes() {
  return readdirSync(bakDir).reduce((a, f) => a + statSync(join(bakDir, f)).size, 0)
}
function groupBytes(key) {
  return readdirSync(bakDir).filter((f) => f === key + '.json' || f.startsWith(key + '.')).reduce((a, f) => a + statSync(join(bakDir, f)).size, 0)
}

test('份数/天数保留：40/31 天前删、10 天前留、同日 230 份留 200、副档同生共死', () => {
  reset()
  const old40 = stamp(40), old31 = stamp(31), mid10 = stamp(10)
  for (const k of [old40, old31, mid10]) { put(k + '.json', 100); put(k + '.vectors.json', 50); put(k + '.vectors.bin', 50); put(k + '.vectors.idx.json', 30) }
  const today = stamp(0, 0).slice(0, 8)
  for (let i = 1; i <= 230; i++) put(`${today}-235959-${i}.json`, 100)
  // 让「最新」是刚备的一份
  put(`${today}-235959-999.json`, 100)
  const pr = BR.pruneBackupDir(bakDir, { env: { ...process.env, C2_BACKUP_KEEP_DAYS: '30', C2_BACKUP_KEEP_RECENT: '200' }, maxBytes: 0 })
  const after = readdirSync(bakDir)
  assert.equal(after.includes(old40 + '.json'), false, '40 天前主备份应删')
  assert.equal(after.includes(old40 + '.vectors.json'), false, '40 天前向量副档应同删')
  assert.equal(after.includes(old40 + '.vectors.bin'), false, '40 天前 bin 副档应同删')
  assert.equal(after.includes(old31 + '.json'), false, '31 天前主备份应删')
  assert.equal(after.includes(mid10 + '.json'), true, '10 天前主备份应留')
  assert.equal(after.includes(mid10 + '.vectors.idx.json'), true, '10 天前 idx 副档应留')
  const sameDay = after.filter((f) => f.startsWith(today + '-235959-')).length
  assert.equal(sameDay, 201, '同日保留：最后 200 份（含最新）+ 当天头一份 = 201')
  // 主备份共 3（old40/old31/mid10）+ 231（今日 1..230 + 999）。
  // 保留 = 最新 999 + 今日头份 1 + 最后 200（32..230 + 999）+ mid10 = 202 组；删 234-202=32 组。
  assert.equal(pr.removedGroups, 32, '应删 30 组同日 + old40/old31 = 32 组')
  assert.equal(pr.latestKept, true)
  assert.equal(pr.overCap, false)
})

test('字节上限：按整组从最旧回删，总字节 ≤ 上限，最新一份永不删，副档同组删', () => {
  reset()
  const keys = []
  for (let d = 8; d >= 1; d--) {
    const k = stamp(d)
    keys.push(k)
    put(k + '.json', 30000)
    put(k + '.vectors.idx.json', 10000)
    put(k + '.vectors.json', 2000)
  }
  const before = dirBytes()
  assert.equal(before, 8 * 42000)
  const cap = 130000 // 42KB/组 → 最多 3 组
  const pr = BR.pruneBackupDir(bakDir, { env: { ...process.env, C2_BACKUP_KEEP_DAYS: '30', C2_BACKUP_KEEP_RECENT: '200', C2_BACKUP_MAX_BYTES: String(cap) } })
  const after = readdirSync(bakDir)
  assert.ok(pr.afterBytes <= cap, `afterBytes ${pr.afterBytes} 应 ≤ ${cap}`)
  assert.equal(dirBytes(), pr.afterBytes, '返回值与目录实际字节一致')
  assert.equal(after.includes(keys[keys.length - 1] + '.json'), true, '最新一份必须保留')
  assert.equal(after.includes(keys[0] + '.json'), false, '最旧一份应被字节上限删掉')
  assert.equal(after.includes(keys[0] + '.vectors.idx.json'), false, '被删组的副档应同删')
  assert.equal(after.includes(keys[keys.length - 1] + '.vectors.idx.json'), true, '最新组的副档应留')
  assert.ok(pr.removedGroups >= 5, '至少回删 5 组')
  assert.equal(pr.overCap, false)
  assert.ok(after.filter((f) => /^\d{8}-\d{6}(-\d+)?\.json$/.test(f)).length <= 3, '最多 3 组')
})

test('单组本身 > 上限：保留最新组并如实标 overCap', () => {
  reset()
  const k = stamp(0, 100)
  put(k + '.json', 5000)
  const pr = BR.pruneBackupDir(bakDir, { env: { ...process.env, C2_BACKUP_MAX_BYTES: '1000', C2_BACKUP_KEEP_DAYS: '30', C2_BACKUP_KEEP_RECENT: '200' } })
  assert.equal(existsSync(join(bakDir, k + '.json')), true, '最新组不删')
  assert.equal(pr.overCap, true, '单组超上限必须如实标 overCap')
  assert.ok(pr.afterBytes > 1000)
})

test('C2_BACKUP_MAX_BYTES=0 关闭字节上限（保留旧份数行为）', () => {
  reset()
  for (let d = 5; d >= 1; d--) put(stamp(d) + '.json', 30000)
  const pr = BR.pruneBackupDir(bakDir, { env: { ...process.env, C2_BACKUP_MAX_BYTES: '0', C2_BACKUP_KEEP_DAYS: '30', C2_BACKUP_KEEP_RECENT: '200' } })
  assert.equal(readdirSync(bakDir).length, 5, '0 = 不按字节删')
  assert.equal(pr.overCap, false)
})

test('backupSea 端到端（store.js）：写前备份后目录 ≤ 上限；副档同组删；C2_BACKUP_PRUNE=0 不删', () => {
  reset()
  writeFileSync(join(seaDir, 'data.json'), JSON.stringify({ version: 3, points: [{ id: 1, title: 'x', text: 'x' }], edges: [] }), 'utf8')
  const dataBytes = statSync(join(seaDir, 'data.json')).size
  writeFileSync(join(seaDir, 'vectors.idx.json'), 'y'.repeat(5000), 'utf8')
  const group = dataBytes + 5000
  // 先铺 6 组「旧备份」
  for (let d = 6; d >= 1; d--) { const k = stamp(d); put(k + '.json', dataBytes); put(k + '.vectors.idx.json', 5000) }
  const cap = group * 2 + 1000 // 只能放 2 组
  process.env.C2_BACKUP_KEEP_DAYS = '30'
  process.env.C2_BACKUP_KEEP_RECENT = '200'
  process.env.C2_BACKUP_MAX_BYTES = String(cap)
  process.env.C2_BACKUP_PRUNE = '1'
  const r = S.backupSea(SEA)
  assert.ok(r && r.ok === true, 'backupSea 应成功：' + JSON.stringify(r))
  assert.ok(r.prune, '应返回 prune 统计')
  assert.ok(dirBytes() <= cap, `目录 ${dirBytes()} 应 ≤ ${cap}`)
  assert.equal(r.prune.afterBytes, dirBytes())
  assert.equal(r.prune.overCap, false)
  assert.ok(r.prune.removedGroups >= 4, '应删掉旧组')
  // 最新组应有副档
  const latest = r.prune.latest.replace(/\.json$/, '')
  assert.equal(existsSync(join(bakDir, latest + '.vectors.idx.json')), true, '最新组副档在')
  // C2_BACKUP_PRUNE=0：新备一份、不删
  process.env.C2_BACKUP_PRUNE = '0'
  const countBefore = readdirSync(bakDir).length
  const r2 = S.backupSea(SEA)
  assert.ok(r2 && r2.ok === true)
  assert.equal(readdirSync(bakDir).length, countBefore + 2, 'prune=0 时只新增 data+idx 两份，不删旧')
  delete process.env.C2_BACKUP_PRUNE
})

test('store-js backupSea 走同一策略（写前备份也受 ≤ 上限约束）', () => {
  reset()
  writeFileSync(join(seaDir, 'data.json'), JSON.stringify({ version: 3, points: [{ id: 1, title: 'x', text: 'x' }], edges: [] }), 'utf8')
  const dataBytes = statSync(join(seaDir, 'data.json')).size
  writeFileSync(join(seaDir, 'vectors.idx.json'), 'z'.repeat(4000), 'utf8')
  const group = dataBytes + 4000
  for (let d = 5; d >= 1; d--) { const k = stamp(d); put(k + '.json', dataBytes); put(k + '.vectors.idx.json', 4000) }
  const cap = group + 500
  process.env.C2_BACKUP_KEEP_DAYS = '30'
  process.env.C2_BACKUP_KEEP_RECENT = '200'
  process.env.C2_BACKUP_MAX_BYTES = String(cap)
  process.env.C2_BACKUP_PRUNE = '1'
  const dst = SJ.backupSea(SEA)
  assert.ok(typeof dst === 'string' && dst.endsWith('.json'), 'store-js backupSea 返回最新文件路径')
  assert.ok(dirBytes() <= cap, `目录 ${dirBytes()} 应 ≤ ${cap}`)
  assert.equal(readdirSync(bakDir).filter((f) => /^\d{8}-\d{6}(-\d+)?\.json$/.test(f)).length, 1, '只留最新一组')
  delete process.env.C2_BACKUP_MAX_BYTES
  delete process.env.C2_BACKUP_PRUNE
})
