#!/usr/bin/env node
/**
 * T-P2-01 · 写后缓存一致性回归（2026-12-31）
 * ============================================
 * 修的是「写完整库 → 下一问重解析 40MB」：
 *   1) writeSea 写透 readSeaCached（同进程下一问 0 解析、读到新值，不是旧值）；
 *   2) memory_add 同一条写路（store-js writeSea）写后也写透（不重解析）；
 *   3) 别的进程/外部直接改 data.json → mtime/size 变 → readSeaCached 必须重解析并读到新值；
 *   4) 缓存对象与 readSea 口径一致（style/self/_py 过滤后才会写透）；
 *   5) 缩水闸不能因为跳过解析而失效：100→10 拒写、50→500 正常写；
 *   6) 坏库 + 小写入（≤2 条）仍拒写，不把坏库盖掉；
 *   7) 写失败不留下「没落盘却写透」的缓存。
 * 全部在临时 HOME/root；不碰 live。
 *
 * 跑法：node --test tests/tp201-cache-consistency.mjs
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const SEA = 'cachetest'
const P = await import('../lib/paths.js')
const seaDir = join(P.SEAS_DIR, SEA)
const backupSeaDir = join(P.BACKUP_DIR, SEA)
mkdirSync(seaDir, { recursive: true })

function card(id, title, extra = {}) {
  return { id, title, titleFull: title, text: title + ' 的正文。', kind: 'fact', era: 'dsh', imp: 0.5, x: 0, y: 0, z: 0, born: 1767000000000 + id * 1000, lastSeen: 1767000000000, recallCount: 0, strength: 10, arousal: 2, polarity: 0, category: ['生活'], entities: [], confidence: 0.9, ...extra }
}
function writeSeaFile(points, extra = {}) {
  const data = { version: 3, points, edges: [], stats: { points: points.length, edges: 0 }, ...extra }
  writeFileSync(join(seaDir, 'data.json'), JSON.stringify(data), 'utf8')
  writeFileSync(join(seaDir, 'meta.json'), JSON.stringify({ count: points.length, mtime: '2026-12-31 00:00' }), 'utf8')
  return data
}
async function freshSea(points) {
  rmSync(backupSeaDir, { recursive: true, force: true })
  writeSeaFile(points)
  const S = await import('../lib/store.js')
  S.invalidateSeaCache(SEA)
  S.seaCacheStats(true)
  return S
}

const S = await import('../lib/store.js')
const SJ = await import('../lib/store-js.js')
const { acquireWriteLock } = await import('../lib/lock.js')
const { writeOneLocked } = await import('../lib/write-js.js')

test('writeSea 写后写透缓存：下一问 0 解析、读到新值', async () => {
  await freshSea([card(1, '旧标题'), card(2, '第二条')])
  const d0 = S.readSeaCached(SEA)
  assert.equal(d0.points.length, 2)
  let st = S.seaCacheStats()
  assert.equal(st.parses, 1)
  d0.points[0].title = '新标题-写回'
  const ok = S.writeSea(SEA, d0, { backup: false, noDup: true })
  assert.ok(ok === true || (ok && ok.ok === true), 'writeSea 应成功')
  st = S.seaCacheStats()
  assert.equal(st.writes, 1, '写透次数 +1')
  const d1 = S.readSeaCached(SEA)
  assert.equal(d1.points[0].title, '新标题-写回', '写后读到新值')
  assert.equal(d1.points.length, 2)
  st = S.seaCacheStats()
  assert.equal(st.parses, 1, '写后读缓存不应再解析整库')
  assert.equal(st.hits, 1, '写后那一次应命中缓存（预热那次是 miss）')
})

test('memory_add 同一写路（store-js）写后也写透：不重解析、新卡可见', async () => {
  await freshSea([card(1, '种子一'), card(2, '种子二')])
  const before = S.readSeaCached(SEA)
  assert.equal(before.points.length, 2)
  const lock = acquireWriteLock(SEA, 3)
  assert.ok(lock, '应拿到写锁')
  let r
  try {
    r = writeOneLocked(SEA, { title: 'memory_add 新卡', text: '通过 write-js 写入的新卡，验证写后不重解析。', kind: 'fact', entities: ['测试'] }, { retryGuard: false })
  } finally { try { lock.release() } catch {} }
  assert.ok(r && r.ok === true, 'writeOneLocked 应成功：' + JSON.stringify(r))
  const st = S.seaCacheStats()
  assert.equal(st.parses, 1, '写后不应重解析')
  assert.ok(st.writes >= 1, 'store-js 应写透共享缓存')
  const after = S.readSeaCached(SEA)
  assert.equal(after.points.length, 3)
  assert.ok(after.points.some((p) => p.title === 'memory_add 新卡'), '新卡可读')
  assert.equal(S.seaCacheStats().parses, 1, '再读仍不解析')
  // 落盘也真有
  const disk = JSON.parse(readFileSync(join(seaDir, 'data.json'), 'utf8'))
  assert.equal(disk.points.length, 3)
})

test('外部直接改 data.json → mtime/size 变 → 重解析读到新值（不读旧值）', async () => {
  await freshSea([card(1, '内部一'), card(2, '内部二')])
  assert.equal(S.readSeaCached(SEA).points.length, 2)
  assert.equal(S.seaCacheStats().parses, 1)
  await sleep(25) // 避开同毫秒 mtime
  writeSeaFile([card(1, '外部改的一'), card(2, '外部改的二'), card(3, '外部改的三')])
  const d = S.readSeaCached(SEA)
  assert.equal(d.points.length, 3, '必须读到外部写的新库')
  assert.equal(d.points[0].title, '外部改的一')
  const st = S.seaCacheStats()
  assert.equal(st.parses, 2, '外部改过后必须重解析一次')
})

test('缓存口径与 readSea 一致：含 style/self 或 _py 的 data 不写透', async () => {
  await freshSea([card(1, '正常卡')])
  const data = {
    version: 3,
    points: [card(1, '正常卡'), card(2, '风格卡', { kind: 'style' }), card(3, '带缓存卡', { _py: { bad: 1 } })],
    edges: [], stats: { points: 3, edges: 0 },
  }
  const w = S.writeSea(SEA, data, { backup: false, noDup: true, allowShrink: true })
  assert.ok(w === true || (w && w.ok === true))
  // 写透被拒绝；下一次读走 readSea，过滤 style/self/_py
  const d = S.readSeaCached(SEA)
  assert.equal(d.points.length, 2, 'style 应被 readSea 口径过滤；_py 只删字段不删卡')
  assert.equal(d.points[0].title, '正常卡')
  assert.equal(d.points[1].title, '带缓存卡')
  assert.ok(!('_py' in d.points[0]))
  assert.ok(!('_py' in d.points[1]))
})

test('缩水闸仍有效：100→10 拒写；50→500 正常写（且不解析）', async () => {
  const pts100 = Array.from({ length: 100 }, (_, i) => card(i + 1, '缩水测试-' + (i + 1)))
  await freshSea(pts100)
  assert.equal(S.readSeaCached(SEA).points.length, 100)
  const small = { version: 3, points: pts100.slice(0, 10), edges: [], stats: { points: 10, edges: 0 } }
  const w1 = S.writeSea(SEA, small, { backup: false, noDup: true })
  assert.equal(w1, false, '100→10 应被缩水闸拒写')
  assert.equal(JSON.parse(readFileSync(join(seaDir, 'data.json'), 'utf8')).points.length, 100, '盘上仍是 100 条')
  // 50→500：放宽缩水闸不触发，且跳过缩水闸解析（meta 可信）
  await freshSea(Array.from({ length: 50 }, (_, i) => card(i + 1, '扩容-' + (i + 1))))
  assert.equal(S.readSeaCached(SEA).points.length, 50)
  const p0 = S.seaCacheStats().parses
  const bigger = { version: 3, points: Array.from({ length: 500 }, (_, i) => card(i + 1, '扩容-' + (i + 1))), edges: [], stats: { points: 500, edges: 0 } }
  const w2 = S.writeSea(SEA, bigger, { backup: false, noDup: true })
  assert.ok(w2 === true || (w2 && w2.ok === true), '50→500 应正常写')
  assert.equal(S.seaCacheStats().parses, p0, '普通写不应重解析整库')
})

test('坏库 + 小写入（≤2 条）仍拒写，不拿空库盖掉坏库', async () => {
  rmSync(backupSeaDir, { recursive: true, force: true })
  writeFileSync(join(seaDir, 'data.json'), '{"points":[{"id":1', 'utf8')
  writeFileSync(join(seaDir, 'meta.json'), JSON.stringify({ count: 50, mtime: '2026-12-31 00:00' }), 'utf8')
  const lock = acquireWriteLock(SEA, 3)
  assert.ok(lock)
  let r
  try {
    r = writeOneLocked(SEA, { title: '坏库上的小写入', text: '坏库不应该被一条新卡盖掉。', kind: 'fact' }, { retryGuard: false })
  } finally { try { lock.release() } catch {} }
  assert.equal(r && r.ok, false, '坏库 + 1 条写入必须拒写')
  assert.equal(readFileSync(join(seaDir, 'data.json'), 'utf8'), '{"points":[{"id":1', '盘上坏库没被覆盖')
})

test('写被拒（缩水闸）不写透：缓存仍是盘上旧值', async () => {
  await freshSea(Array.from({ length: 100 }, (_, i) => card(i + 1, '旧值-' + (i + 1))))
  const d0 = S.readSeaCached(SEA)
  assert.equal(d0.points.length, 100)
  const before = S.seaCacheStats()
  const bad = { version: 3, points: d0.points.slice(0, 10).map((p) => ({ ...p, title: '不该落盘-' + p.id })), edges: [], stats: { points: 10, edges: 0 } }
  const r = S.writeSea(SEA, bad, { backup: false, noDup: true })
  assert.equal(r, false, '100→10 应被拒')
  const d = S.readSeaCached(SEA)
  assert.equal(d.points.length, 100, '缓存仍是盘上旧库')
  assert.ok(!d.points.some((p) => String(p.title || '').startsWith('不该落盘-')), '失败写入不得写透')
  assert.equal(S.seaCacheStats().writes, before.writes, '失败写入不计写透')
})
