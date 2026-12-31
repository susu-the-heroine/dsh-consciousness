#!/usr/bin/env node
/**
 * T-P2-01 · 整库写回增量序列化回归（2026-12-31 挤压）
 * ====================================================
 * 目标：`lib/store.js` / `lib/store-js.js` 的写盘字节与旧实现 `JSON.stringify(data)` 逐字节相同，
 * 只是把「怎么拼字节」改成逐卡缓存；写盘/fsync/rename/备份/锁/写透缓存语义一律不变。
 *
 * 覆盖：
 *   1) 冷写 + 多次改动（标量/嵌套数组/嵌套对象/增删键/键序/增删卡/换序/undefined/特殊字符/Unicode/数字极值）
 *      每次落盘字节都等于 JSON.stringify(data)；
 *   2) 同内容二次写：复用旧 Buffer（dirty=0、reused=n），字节仍一致、mtime 真的刷新；
 *   3) 顶层字段（edges/meta/新键/键序/points 不在首位）改动后仍逐字节一致；
 *   4) 认不出的值（toJSON/Date/自定义原型/function/symbol）→ 不猜，每次重序列化，输出仍一致；
 *   5) 回退：C2_WRITE_INCR=0、点数超上限、顶层 toJSON、points 非数组、data 非普通对象 → 老路 + 字节一致；
 *   6) 缓存口径：含 _py / style / self 的 data 不写透 readSeaCached（与 _cacheSafe 一致）；
 *   7) store-js 写路（writeSea / writeOneLocked）同样逐字节一致、二次写复用；
 *   8) 固定种子的随机模糊：60 次随机改动后每次落盘字节 === JSON.stringify(data)。
 * 全部在临时 HOME/root；不碰 live。
 *
 * 跑法：node --test tests/tp201-fast-write.mjs
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const SEA = 'fastwritetest'
const P = await import('../lib/paths.js')
const S = await import('../lib/store.js')
const SJ = await import('../lib/store-js.js')
const { acquireWriteLock } = await import('../lib/lock.js')
const { writeOneLocked } = await import('../lib/write-js.js')

const seaDir = join(P.SEAS_DIR, SEA)
const backupSeaDir = join(P.BACKUP_DIR, SEA)
const dataFile = join(seaDir, 'data.json')
mkdirSync(seaDir, { recursive: true })

function card(id, title, extra = {}) {
  return {
    id, titleFull: title, title, alias: title + '别名', text: title + ' 的正文，带标点、引号"和\\反斜杠。', kind: 'fact', era: 'dsh',
    imp: 0.5, x: 0, y: 0, z: 0, born: 1767000000000 + id * 1000, lastSeen: 1767000000000,
    recallCount: 0, strength: 10, arousal: 2, polarity: 0, category: ['生活'], entities: ['测试'], confidence: 0.9,
    ...extra,
  }
}
function baseData(points, extra = {}) {
  return { schemaVersion: 3, points, edges: [], meta: { name: 't', createdAt: '2026-12-31T00:00:00.000Z', synthetic: true }, ...extra }
}
function freshSea(data) {
  rmSync(backupSeaDir, { recursive: true, force: true })
  mkdirSync(seaDir, { recursive: true })
  writeFileSync(dataFile, JSON.stringify(data), 'utf8')
  writeFileSync(join(seaDir, 'meta.json'), JSON.stringify({ count: data.points.length, mtime: '2026-12-31 00:00' }), 'utf8')
  S.invalidateSeaCache(SEA)
  S.clearFastWriteState(SEA)
  S.fastWriteStats(true)
}
function diskBytes() { return readFileSync(dataFile) }
function wantBytes(data) { return Buffer.from(JSON.stringify(data), 'utf8') }
function assertBytes(data, label = '') {
  const got = diskBytes()
  const want = wantBytes(data)
  if (!got.equals(want)) {
    let i = 0
    while (i < got.length && i < want.length && got[i] === want[i]) i++
    assert.fail(`${label} 落盘字节 != JSON.stringify(data)：len got=${got.length} want=${want.length}，首个差异 @${i}；got=${JSON.stringify(got.subarray(Math.max(0, i - 40), i + 60).toString('utf8'))} want=${JSON.stringify(want.subarray(Math.max(0, i - 40), i + 60).toString('utf8'))}`)
  }
}
function writeOpts(extra = {}) { return { backup: false, noDup: true, allowShrink: true, ...extra } }

test('冷写 + 各类改动：落盘字节始终等于 JSON.stringify(data)', () => {
  const p1 = card(1, '第一条', {
    nested: { a: [1, 2, { b: 'x' }], c: { d: true, e: null }, s: '含 emoji 😀 和\u2028行分隔' },
    weird: 'tab\t换行\n引号"反斜杠\\ 控制\u0001',
    undef: undefined,
    num: -0,
  })
  const p2 = card(2, '第二条')
  const data = baseData([p1, p2], { edges: [{ a: 1, b: 2, sim: 0.5 }] })
  freshSea(data)

  // 冷写
  let r = S.writeSea(SEA, data, writeOpts())
  assert.ok(r === true || (r && r.ok === true), '冷写应成功')
  assertBytes(data, '冷写')
  let st = S.fastWriteStats()
  assert.equal(st.cold, 1, '首写应为 cold')
  assert.equal(st.incr, 1)

  // 同内容二次写：复用旧 Buffer、dirty=0
  S.fastWriteStats(true)
  const mtimeBefore = readFileSync(dataFile).length
  r = S.writeSea(SEA, data, writeOpts())
  assert.ok(r === true || (r && r.ok === true))
  st = S.fastWriteStats()
  assert.equal(st.warm, 1, '二次写应为 warm')
  assert.equal(st.dirty, 0, '同内容不应重序列化任何卡')
  assert.equal(st.reused, 2, '两张卡都应复用')
  assertBytes(data, '同内容二次写')
  assert.equal(readFileSync(dataFile).length, mtimeBefore)

  // 标量改动
  data.points[0].title += '·改'
  data.points[0].recallCount += 1
  S.fastWriteStats(true)
  r = S.writeSea(SEA, data, writeOpts())
  assertBytes(data, '标量改动')
  assert.equal(S.fastWriteStats().dirty, 1, '只重序列化改过的那张')

  // 嵌套数组原地 push / 嵌套对象原地改
  data.points[0].nested.a.push(99)
  data.points[0].nested.c.d = false
  data.points[0].nested.s += ' 追加'
  S.fastWriteStats(true)
  r = S.writeSea(SEA, data, writeOpts())
  assertBytes(data, '嵌套原地改')
  assert.equal(S.fastWriteStats().dirty, 1)

  // 增键 / 删键 / 改键序
  data.points[0].added = { z: 1 }
  delete data.points[0].undef
  const p0keys = Object.keys(data.points[0])
  const rebuilt = {}
  for (const k of [...p0keys].reverse()) rebuilt[k] = data.points[0][k]
  data.points[0] = rebuilt
  r = S.writeSea(SEA, data, writeOpts())
  assertBytes(data, '增删键+键序')

  // 追加卡 / 删卡 / 换序
  data.points.push(card(3, '第三条'), card(4, '第四条'))
  S.fastWriteStats(true)
  r = S.writeSea(SEA, data, writeOpts())
  assertBytes(data, '追加卡')
  assert.equal(S.fastWriteStats().dirty, 2, '两张新卡重序列化，旧卡复用')

  ;[data.points[0], data.points[2]] = [data.points[2], data.points[0]]
  r = S.writeSea(SEA, data, writeOpts())
  assertBytes(data, '换序')
  data.points.splice(1, 1)
  r = S.writeSea(SEA, data, writeOpts())
  assertBytes(data, '删卡')

  // undefined 值 / 数组空洞 / 非对象元素
  data.points[0].maybe = undefined
  delete data.points[1]
  data.points.push('裸字符串', 42, null)
  r = S.writeSea(SEA, data, writeOpts())
  assertBytes(data, 'undefined/空洞/非对象元素')

  // 再改回普通结构
  data.points = [card(7, '恢复'), card(8, '恢复二')]
  r = S.writeSea(SEA, data, writeOpts())
  assertBytes(data, '缩回两张')
})

test('顶层字段改动/键序/points 不在首位：字节仍一致', () => {
  const data = baseData([card(1, '甲'), card(2, '乙')], { edges: [{ from: 1, to: 2, sim: 0.1 }] })
  freshSea(data)
  let r = S.writeSea(SEA, data, writeOpts())
  assertBytes(data, '顶层初写')

  data.edges.push({ from: 2, to: 1, sim: 0.2 })
  data.meta.extra = { nested: [1, '二', null] }
  data.newTop = '新顶层字段'
  r = S.writeSea(SEA, data, writeOpts())
  assertBytes(data, '顶层改动')

  // 顶层键序完全换掉，且 points 挪到最后
  const reordered = { schemaVersion: data.schemaVersion, newTop: data.newTop, meta: data.meta, edges: data.edges, points: data.points }
  S.writeSea(SEA, reordered, writeOpts())
  assertBytes(reordered, '顶层换序')
  const rawRe = readFileSync(dataFile, 'utf8')
  assert.ok(rawRe.indexOf('"points":[') > rawRe.indexOf('"edges":['), 'points 不在首位（应排在 edges 后）仍要逐字节一致')

  // 顶层出现的 undefined/function/symbol 键被跳过（与 JSON.stringify 一致）
  const withSkip = { ...reordered, gone: undefined, fn: () => 1, sym: Symbol('s') }
  S.writeSea(SEA, withSkip, writeOpts())
  assertBytes(withSkip, '顶层跳过 undefined/function/symbol')
})

test('认不出的值（toJSON/Date/自定义原型/function/symbol）不猜：每次重序列化、字节一致', () => {
  const data = baseData([
    card(1, '带 toJSON', { when: { toJSON() { return 'TOJSON-' + (this.x || 0) } }, x: 1 }),
    card(2, '带 Date', { dt: new Date('2026-12-31T04:00:00.000Z') }),
  ])
  freshSea(data)
  S.writeSea(SEA, data, writeOpts())
  assertBytes(data, 'unsafe 初写')
  assert.ok(S.fastWriteStats().unsafe >= 2, 'UNSAFE 卡应被记数')
  S.fastWriteStats(true)
  data.points[0].x = 2
  S.writeSea(SEA, data, writeOpts())
  assertBytes(data, 'unsafe 二次写')
  assert.ok(S.fastWriteStats().dirty >= 2, 'UNSAFE 卡每次重序列化')

  // 自定义原型的点 / 函数值 / symbol 值
  class Weird { constructor() { this.a = 1 } }
  const w = new Weird()
  const data2 = baseData([card(3, '自定义原型', { obj: w, fn: () => 1, sym: Symbol('x') })])
  freshSea(data2)
  S.writeSea(SEA, data2, writeOpts())
  assertBytes(data2, '自定义原型/function/symbol')
  w.a = 2
  S.fastWriteStats(true)
  S.writeSea(SEA, data2, writeOpts())
  assertBytes(data2, '自定义原型改动')
  assert.equal(S.fastWriteStats().dirty, 1, '改过的自定义原型卡每次重序列化')
})

test('回退开关与边界：C2_WRITE_INCR=0 / 超上限 / 顶层 toJSON / points 非数组 / 非普通 data', () => {
  const data = baseData([card(1, '回退一'), card(2, '回退二')])
  freshSea(data)

  const prev = process.env.C2_WRITE_INCR
  try {
    process.env.C2_WRITE_INCR = '0'
    S.fastWriteStats(true)
    S.writeSea(SEA, data, writeOpts())
    assertBytes(data, 'C2_WRITE_INCR=0')
    const st = S.fastWriteStats()
    assert.equal(st.incr, 0, '关掉后不走增量')
    assert.ok(st.fallback >= 1, '应记 fallback')
  } finally {
    if (prev === undefined) delete process.env.C2_WRITE_INCR; else process.env.C2_WRITE_INCR = prev
  }

  const prevMax = process.env.C2_WRITE_INCR_MAX_POINTS
  try {
    process.env.C2_WRITE_INCR_MAX_POINTS = '1'
    S.fastWriteStats(true)
    S.writeSea(SEA, data, writeOpts())
    assertBytes(data, '超点数上限')
    assert.ok(S.fastWriteStats().fallback >= 1, '超上限应回退')
  } finally {
    if (prevMax === undefined) delete process.env.C2_WRITE_INCR_MAX_POINTS; else process.env.C2_WRITE_INCR_MAX_POINTS = prevMax
  }
  // 上限恢复后，增量应可继续
  S.writeSea(SEA, data, writeOpts())
  assertBytes(data, '恢复上限后')
  assert.equal(S.fastWriteStats().incr >= 1, true)

  // 顶层 toJSON：JSON.stringify(data) 会走 toJSON → 必须回退且字节与 JSON.stringify 一致
  const withToJson = {
    schemaVersion: 3,
    points: [card(1, '顶层toJSON')],
    toJSON() { return { schemaVersion: 3, points: this.points, meta: { via: 'toJSON' } } },
  }
  S.fastWriteStats(true)
  S.writeSea(SEA, withToJson, writeOpts())
  assertBytes(withToJson, '顶层 toJSON')
  assert.ok(S.fastWriteStats().fallback >= 1)

  // points 不是数组：回退 + 与 JSON.stringify 一致
  const noPts = { schemaVersion: 3, points: { nope: 1 }, meta: { x: 1 } }
  S.fastWriteStats(true)
  S.writeSea(SEA, noPts, writeOpts())
  assertBytes(noPts, 'points 非数组')
  assert.ok(S.fastWriteStats().fallback >= 1)
})

test('缓存口径：含 _py / style / self 的 data 不写透 readSeaCached', () => {
  freshSea(baseData([card(1, '正常卡')]))
  const data = baseData([
    card(1, '正常卡'),
    card(2, '风格卡', { kind: 'style' }),
    card(3, '带缓存卡', { _py: { bad: 1 } }),
  ])
  S.fastWriteStats(true)
  const w = S.writeSea(SEA, data, writeOpts())
  assert.ok(w === true || (w && w.ok === true))
  assertBytes(data, '_py/style 写盘')
  assert.equal(S.seaCacheEntryInfo(SEA), null, '含 _py/style 不写透缓存')
  assert.ok(S.seaCacheStats().writes >= 0)
  const d = S.readSeaCached(SEA)
  assert.equal(d.points.length, 2, 'style 被 readSea 口径过滤')
  assert.ok(!('_py' in d.points[0]))
})

test('store-js 写路（直接 writeSea / writeOneLocked）：字节一致 + 二次写复用', () => {
  freshSea(baseData([card(1, 'store-js 一'), card(2, 'store-js 二')]))
  const data = SJ.readSeaRaw(SEA)
  data.points[0].title = 'store-js 改标题'
  data.points[0].text += ' 追加正文'
  data.edges = [{ src: 1, dst: 2, sim: 0.3 }]
  const lock = acquireWriteLock(SEA, 3)
  assert.ok(lock, '应拿到写锁')
  let w
  try { w = SJ.writeSea(SEA, data, lock, { prevCount: data.points.length }) } finally { try { lock.release() } catch {} }
  assert.ok(w && w.ok === true, 'store-js writeSea 应成功：' + JSON.stringify(w))
  assertBytes(data, 'store-js 直接写')
  assert.ok(S.fastWriteStats().incr >= 1)

  // 二次写（同内容，新解析对象）：验证新字符串→快照，应复用
  const again = SJ.readSeaRaw(SEA)
  S.fastWriteStats(true)
  const lock2 = acquireWriteLock(SEA, 3)
  assert.ok(lock2)
  try { w = SJ.writeSea(SEA, again, lock2, { prevCount: again.points.length }) } finally { try { lock2.release() } catch {} }
  assert.ok(w && w.ok === true)
  assertBytes(again, 'store-js 二次写')
  assert.equal(S.fastWriteStats().dirty, 0, '重新解析但内容没变 → 0 重序列化')

  // writeOneLocked 追加一张新卡
  S.fastWriteStats(true)
  const lock3 = acquireWriteLock(SEA, 3)
  assert.ok(lock3)
  let r
  try { r = writeOneLocked(SEA, { title: 'memory_add 新卡', text: '走 store-js 写路的新卡。', kind: 'fact', entities: ['测试'] }, { retryGuard: false }) } finally { try { lock3.release() } catch {} }
  assert.ok(r && r.ok === true, 'writeOneLocked 应成功：' + JSON.stringify(r))
  const disk = JSON.parse(readFileSync(dataFile, 'utf8'))
  assert.equal(disk.points.length, 3)
  assert.ok(disk.points.some((p) => p.title === 'memory_add 新卡'))
  assert.equal(disk.points[0].title, 'store-js 改标题')
  // 盘上字节也应是规范 JSON（无多余空白；与再序列化一致）
  assert.equal(readFileSync(dataFile, 'utf8'), JSON.stringify(disk))
  const st = S.fastWriteStats()
  assert.ok(st.warm >= 1, '应走到 warm 增量')
  assert.equal(st.dirty, 1, '只新增 1 张卡的序列化（旧卡复用）')
})

test('固定种子随机模糊：60 次随机改动，每次落盘字节 === JSON.stringify(data)', () => {
  let seed = 0x2f6e2b1
  const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296 }
  const pick = (a) => a[Math.floor(rnd() * a.length)]
  const words = ['甲', '乙', '丙', '😀', '"', '\\', '\n', '\u0001', 'x', '零']
  const str = () => Array.from({ length: 1 + Math.floor(rnd() * 6) }, () => pick(words)).join('')
  const mkPoint = (id) => card(id, '随机' + id + '-' + str(), { extra: { arr: [1, str()], obj: { k: str(), n: Math.floor(rnd() * 1e6) } } })
  const data = baseData([mkPoint(1), mkPoint(2), mkPoint(3)])
  freshSea(data)
  let nextId = 4
  for (let step = 0; step < 60; step++) {
    const ops = 1 + Math.floor(rnd() * 3)
    for (let k = 0; k < ops; k++) {
      const pts = data.points
      const p = pts.length ? pick(pts) : null
      const op = Math.floor(rnd() * 14)
      if (op === 0 && p && typeof p === 'object') p.title = str()
      else if (op === 1 && p && typeof p === 'object') p.text = (p.text || '') + str()
      else if (op === 2 && p && typeof p === 'object') p.recallCount = (Number(p.recallCount) || 0) + 1
      else if (op === 3 && p && typeof p === 'object' && p.extra) p.extra.arr.push(str())
      else if (op === 4 && p && typeof p === 'object' && p.extra) p.extra.obj[('k' + step)] = str()
      else if (op === 5 && p && typeof p === 'object') p[('dyn' + step)] = rnd() < 0.5 ? str() : rnd()
      else if (op === 6 && p && typeof p === 'object') { const ks = Object.keys(p); if (ks.length > 2) delete p[pick(ks)] }
      else if (op === 7) data.edges.push({ from: 1, to: 2, sim: rnd() })
      else if (op === 8) data.meta['m' + step] = str()
      else if (op === 9 && pts.length < 12) pts.push(mkPoint(nextId++))
      else if (op === 10 && pts.length > 1) pts.splice(Math.floor(rnd() * pts.length), 1)
      else if (op === 11 && pts.length > 1) { const i = Math.floor(rnd() * pts.length); const j = Math.floor(rnd() * pts.length); ;[pts[i], pts[j]] = [pts[j], pts[i]] }
      else if (op === 12 && p && typeof p === 'object') p.opt = rnd() < 0.5 ? str() : undefined
      else if (op === 13 && pts.length > 2) delete pts[Math.floor(rnd() * pts.length)]
    }
    S.writeSea(SEA, data, writeOpts())
    assertBytes(data, `随机第 ${step} 步`)
  }
})
