#!/usr/bin/env node
/**
 * T-P2-02 向量存储/建库/加载回归（2026-12-31）
 * ============================================
 * 覆盖：
 *   1. 新建库：syncVectors 只写 bin+idx+tag，不写 vectors.json；loadVectors 读 bin；
 *   2. 增量：ensureVectorFor 追加 bin+idx（不写 vectors.json），旧向量仍在；
 *   3. 老库迁移：vectors.json → bin+idx+tag，一次；迁完删掉 JSON 仍能读；陈旧 h 由 sync 重算；
 *   4. 标签：bag / dual 落 vectors.tag.json + idx.tag（小文件，不解析 245MB JSON）；
 *   5. sent>5000 跳过：5001 条长文不建 sent.json；
 *   6. int8 影子：只写影子、默认读路不变；反量化 top1/余弦近似；C2_VEC_INT8=1 才读影子；
 *   7. 50k 冷建后台：大库冷库 + 交互式小批量 → syncVectors 立即返回 0、子进程补写、状态文件；
 *      C2_VEC_BG=0 回退同步。
 * 只用临时 HOME + 临时 root；不碰 live。
 */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, renameSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = mkdtempSync(join(tmpdir(), 't202-storage-'))
process.env.USERPROFILE = root
process.env.HOME = root
process.env.CONSCIOUSNESS_HOME = root
for (const k of Object.keys(process.env)) if (/^(DSH_|C2_|CONSERVATION_|SHITAI_|SENT_)/.test(k)) delete process.env[k]
process.env.C2_NO_REFUSAL_LOG = '1'
process.env.DSH_SQLITE_MIRROR = '0'
process.env.C2_BACKUP_PRUNE = '0'
// 隔离自检：必须锁在临时 HOME/root，不能落到真环境（R-P2-05 / T-P2-06 事故后立的规矩）
assert.ok(root.startsWith(tmpdir()), '测试 root 必须在系统临时目录：' + root)
assert.equal(process.env.HOME, root, 'HOME 应指向临时 root')
assert.equal(process.env.USERPROFILE, root, 'USERPROFILE 应指向临时 root')
assert.equal(process.env.CONSCIOUSNESS_HOME, root, 'CONSCIOUSNESS_HOME 应指向临时 root')

const { SEAS_DIR } = await import('../lib/paths.js')
const V = await import('../lib/vectors.js')
const VX = await import('../lib/vecidx.js')
const VB = await import('../lib/vector-build.js')

const results = []
async function t(name, fn) {
  try { await fn(); results.push({ name, ok: true }); console.log('ok  ' + name) } catch (e) {
    results.push({ name, ok: false, err: String((e && e.stack) || e) })
    console.error('FAIL ' + name + ': ' + String((e && e.stack) || e))
    process.exitCode = 1
  }
}
const seaDir = (sea) => join(SEAS_DIR, sea)
const mkSea = (sea, n, opt = {}) => {
  const dir = seaDir(sea)
  mkdirSync(dir, { recursive: true })
  const points = []
  for (let i = 1; i <= n; i++) {
    points.push({
      id: i,
      title: (opt.title || '测试记忆 ') + i + '：关于' + ((i % 5) + 1) + '号主题',
      alias: '第' + i + '条',
      text: (opt.text || '这是第 ') + i + ' 条测试记忆，用来验证向量落盘与加载；内容包括项目、人物、日期与约定。' + (opt.suffix || ''),
      kind: 'fact', polarity: opt.polarity ?? 1, entities: opt.entities === false ? [] : ['实体' + i],
      born: 1798000000000 + i * 1000, lastActive: 1798000000000 + i * 1000,
    })
  }
  writeFileSync(join(dir, 'data.json'), JSON.stringify({ points, edges: [] }), 'utf8')
  return { dir, points, data: { points, edges: [] } }
}
const vecOfSeed = (seed, n = 512) => {
  const v = []
  for (let i = 0; i < n; i++) v.push(Number((Math.sin(seed * 7.13 + i * 0.37) * 0.09).toFixed(6)))
  return v
}
const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s }
const norm = (a) => Math.sqrt(dot(a, a)) || 1

/* 1) 新建库：只写 bin+idx+tag，不写 vectors.json */
await t('新建库 syncVectors 只写 bin+idx+tag（不写 vectors.json），loadVectors 读 bin', async () => {
  const { dir, data } = mkSea('fresh', 6)
  const n = await V.syncVectors('fresh', data, 5000)
  assert.equal(n, 6, '应补 6 条，实际 ' + n)
  assert.equal(existsSync(join(dir, 'vectors.json')), false, '不应写 vectors.json')
  assert.ok(existsSync(join(dir, 'vectors.bin')), '缺 vectors.bin')
  assert.ok(existsSync(join(dir, 'vectors.idx.json')), '缺 vectors.idx.json')
  assert.ok(existsSync(join(dir, 'vectors.tag.json')), '缺 vectors.tag.json')
  const tag = JSON.parse(readFileSync(join(dir, 'vectors.tag.json'), 'utf8'))
  assert.equal(tag.m, 'bag-512', '个人库标签应为 bag-512')
  const idx = VX.readIdx('fresh')
  assert.equal(Object.keys(idx.ids).length, 6, 'idx 应 6 条')
  assert.equal(idx.tag, 'bag-512', 'idx 冗余标签应为 bag-512')
  for (const [id, e] of Object.entries(idx.ids)) assert.ok(e.off !== undefined && e.len === 2048, 'idx ' + id + ' 应有 off/len=2048')
  const map = V.loadVectors('fresh')
  assert.equal(map.size, 6, 'loadVectors 应读到 6 条')
  assert.equal(map.get(1).length, 512, '维度应 512')
  const vs = V.vectorStats('fresh', data)
  assert.equal(vs.coverage, 1)
  assert.equal(vs.status, 'healthy')
  assert.equal(vs.tag, 'bag-512')
  assert.equal(vs.bin_bytes, 6 * 2048)
  assert.equal(vs.vector_count, 6)
  const vh = V.vectorHealth('fresh', data)
  assert.equal(vh.fresh, 6)
  assert.ok(vh.build && vh.build.state, 'vectorHealth 应带 build 状态')
  assert.equal(vh.int8_shadow.exists, false, '默认不应有 int8 影子')
})

/* 2) 增量 ensureVectorFor：追加 bin+idx，不写 vectors.json，旧向量保留 */
await t('ensureVectorFor 追加 bin+idx（不写 vectors.json），旧向量保留', async () => {
  const { dir } = mkSea('inc', 3)
  const d = JSON.parse(readFileSync(join(dir, 'data.json'), 'utf8'))
  assert.equal(await V.syncVectors('inc', d, 5000), 3)
  const before = V.loadVectors('inc').size
  const np = { id: 99, title: '新写入的一条', alias: '新的', text: '新写进来的记忆，马上就该能语义召回。', born: 1798000099000, polarity: 0, entities: [] }
  const ok = await V.ensureVectorFor('inc', np)
  assert.equal(ok, true, 'ensureVectorFor 应成功')
  assert.equal(existsSync(join(dir, 'vectors.json')), false, 'ensure 不应写 vectors.json')
  const idx = VX.readIdx('inc')
  assert.ok(idx.ids['99'] && idx.ids['99'].off !== undefined, 'idx 应含新 id #99 且带 offset')
  assert.equal(Object.keys(idx.ids).length, before + 1, 'idx 应 +1')
  assert.equal(JSON.parse(readFileSync(join(dir, 'vectors.tag.json'), 'utf8')).m, 'bag-512')
  const map = V.loadVectors('inc')
  assert.equal(map.size, before + 1, 'loadVectors 应含新向量')
  assert.ok(map.has(99))
  const d2 = { points: d.points.concat([np]), edges: [] }
  assert.equal(V.vectorStats('inc', d2).coverage, 1)
})

/* 3) 老库迁移：vectors.json → bin+idx+tag；迁完删 JSON 仍可读；陈旧 h 由 sync 重算 */
await t('老库 vectors.json 一次性迁移到 bin+idx+tag；删 JSON 后仍可读；陈旧项被 sync 重算', async () => {
  const { dir, points, data } = mkSea('legacy', 3)
  const v1 = vecOfSeed(1)
  const v2 = vecOfSeed(2)
  const h1 = VX.fpOf(points[0])
  const raw = {
    1: { fp: points[0].born, h: h1, at: 1, m: 'bag-512', v: v1 },
    2: { fp: points[1].born, h: 'deadbeefdeadbeef', at: 1, m: 'bag-512', v: v2 },
  }
  writeFileSync(join(dir, 'vectors.json'), JSON.stringify(raw), 'utf8')
  const m0 = V.loadVectors('legacy')
  assert.equal(m0.size, 2, '迁移后应能读到 2 条旧向量')
  assert.ok(existsSync(join(dir, 'vectors.bin')), '迁移应写 vectors.bin')
  assert.ok(existsSync(join(dir, 'vectors.idx.json')), '迁移应写 vectors.idx.json')
  assert.equal(JSON.parse(readFileSync(join(dir, 'vectors.tag.json'), 'utf8')).m, 'bag-512', '迁移应落标签')
  assert.equal(VX.readIdx('legacy').tag, 'bag-512')
  // 迁完不再依赖 JSON：删掉 JSON、清缓存，仍能读
  renameSync(join(dir, 'vectors.json'), join(dir, 'vectors.json.legacy-bak'))
  V.clearVectorCache('legacy')
  const m1 = V.loadVectors('legacy')
  assert.equal(m1.size, 2, '删掉 JSON 后仍应从 bin 读到 2 条')
  // 陈旧 id=2 的 h 对不上：sync 只补它，并把 h 写对；id=1 不重算
  const before1 = VX.readIdx('legacy').ids['1']
  const n = await V.syncVectors('legacy', data, 5000)
  // 3 张卡：id1 旧向量指纹对得上（不重算）；id2 指纹陈旧（重算）；id3 本来就没有（补）
  assert.equal(n, 2, '应重算陈旧 #2 + 补缺 #3（实际 ' + n + '）')
  const idx = VX.readIdx('legacy')
  assert.equal(idx.ids['2'].h, VX.fpOf(points[1]), '#2 的 h 应重算成当前指纹')
  assert.equal(VX.hOf(idx.ids['1']), VX.hOf(before1), '#1 指纹不应变')
  assert.equal(idx.ids['1'].off, before1.off, '#1 的 bin 偏移不应变（没被重算覆盖）')
  assert.ok(idx.ids['3'] && idx.ids['3'].off !== undefined, '#3 应补上')
  assert.equal(V.vectorStats('legacy', data).coverage, 1)
  assert.equal(existsSync(join(dir, 'vectors.json')), false, 'sync 不该把已删的 vectors.json 写回来')
})

/* 4) 标签小文件：dual 库迁移识别 + 新双塔库写 dual-512 */
await t('标签：旧 dual 库迁移后 tag=dual-512；外来库 C2_EMBED_BATCH=32 建库 tag=dual-512', async () => {
  const { dir, points } = mkSea('legacyDual', 2)
  const raw = {
    1: { h: '', m: 'dual-512', v: vecOfSeed(3) },
    2: { h: '', m: 'bag-512', v: vecOfSeed(4) },
  }
  writeFileSync(join(dir, 'vectors.json'), JSON.stringify(raw), 'utf8')
  const m = V.loadVectors('legacyDual')
  assert.equal(m.size, 1, '只迁 dual-512 的 1 条（bag 那条跳过）')
  assert.equal(JSON.parse(readFileSync(join(dir, 'vectors.tag.json'), 'utf8')).m, 'dual-512', '双塔标签应落盘')
  assert.equal(V.vectorStats('legacyDual', { points, edges: [] }).tag, 'dual-512')
  // 新外来库（polarity=0 / entities=[]），C2_EMBED_BATCH=32 → 自动双塔
  const f = mkSea('foreignDual', 4, { polarity: 0, entities: false })
  process.env.C2_EMBED_BATCH = '32'
  try {
    const n = await V.syncVectors('foreignDual', f.data, 5000)
    assert.equal(n, 4, '应补 4 条，实际 ' + n)
  } finally { delete process.env.C2_EMBED_BATCH }
  const ft = JSON.parse(readFileSync(join(f.dir, 'vectors.tag.json'), 'utf8'))
  assert.equal(ft.m, 'dual-512', '外来库批量建库应标 dual-512（不再回退词袋却标 dual）')
  assert.equal(V.vectorStats('foreignDual', f.data).tag, 'dual-512')
  // 显式 C2_EMBED_BATCH=1 → 词袋，标签 bag-512
  const g = mkSea('foreignBag', 4, { polarity: 0, entities: false })
  process.env.C2_EMBED_BATCH = '1'
  try { assert.equal(await V.syncVectors('foreignBag', g.data, 5000), 4) } finally { delete process.env.C2_EMBED_BATCH }
  assert.equal(JSON.parse(readFileSync(join(g.dir, 'vectors.tag.json'), 'utf8')).m, 'bag-512', 'B=1 应标 bag-512')
})

/* 5) sent>5000 跳过 */
await t('sent>5000 跳过：5001 条长文不建 sent.json、不嵌句', async () => {
  const dir = seaDir('sentBig')
  mkdirSync(dir, { recursive: true })
  const points = []
  for (let i = 1; i <= 5001; i++) points.push({ id: i, title: '长文档 ' + i, text: ('这是一个很长的文档，用来触发 sent 侧车的长度门限。' + '补').repeat(20) })
  const data = { points, edges: [] }
  const t0 = Date.now()
  const n = await V.syncSentSidecar('sentBig', data)
  const ms = Date.now() - t0
  assert.equal(n, 0, '>5000 应直接跳过')
  assert.equal(existsSync(join(dir, 'sent.json')), false, '不应生成 sent.json')
  assert.ok(ms < 1500, '跳过长库不应逐条嵌句（实际 ' + ms + 'ms）')
})

/* 6) int8 影子：默认读路不变；影子 ≈25% 体积；反量化 top1 一致；C2_VEC_INT8=1 才读 */
await t('int8 影子：只写影子不切默认；体积≈25%；反量化 top1 一致；C2_VEC_INT8=1 才读', async () => {
  const { dir, points, data } = mkSea('i8', 30)
  assert.equal(await V.syncVectors('i8', data, 5000), 30)
  const floatMap = V.loadVectors('i8')
  const floatIds = [...floatMap.keys()].sort((a, b) => a - b)
  const floatDigest = floatIds.map((id) => dot(floatMap.get(id), floatMap.get(id)).toFixed(4)).join(',')
  const shadow = VX.buildInt8Shadow('i8')
  assert.ok(shadow && shadow.entries === 30, '影子应 30 条')
  assert.equal(shadow.bytes, 30 * 516, '影子字节 = 30×516')
  assert.equal(existsSync(join(dir, 'vectors.i8.bin')), true)
  assert.equal(existsSync(join(dir, 'vectors.i8.idx.json')), true)
  const st = VX.int8ShadowStats('i8')
  assert.ok(st.ratio > 0.24 && st.ratio < 0.27, '影占比应约 25.2%，实际 ' + st.ratio)
  // 默认（没开 C2_VEC_INT8）读路不变：仍是 float 原值
  V.clearVectorCache('i8')
  const again = V.loadVectors('i8')
  const againDigest = [...again.keys()].sort((a, b) => a - b).map((id) => dot(again.get(id), again.get(id)).toFixed(4)).join(',')
  assert.equal(againDigest, floatDigest, '默认读路不应被影子改变')
  // 影子读：C2_VEC_INT8=1 → 反量化，维度 512，每条近似 float（余弦 > 0.999）
  process.env.C2_VEC_INT8 = '1'
  try {
    V.clearVectorCache('i8')
    const i8map = V.loadVectors('i8')
    assert.equal(i8map.size, 30, '影子应读到 30 条')
    let minCos = 1
    for (const id of floatIds) {
      const a = floatMap.get(id)
      const b = i8map.get(id)
      assert.equal(b.length, 512)
      const c = dot(a, b) / (norm(a) * norm(b))
      if (c < minCos) minCos = c
    }
    assert.ok(minCos > 0.999, '反量化余弦应 >0.999，最小 ' + minCos.toFixed(6))
    // 用 id=7 的向量当查询：float 与 int8 下 top1 都应是 7（30 条里自相似）
    const q = floatMap.get(7)
    const top1 = (map) => {
      let best = -1, bid = -1
      for (const [id, v] of map) { const s = dot(q, v) / (norm(q) * norm(v)); if (s > best) { best = s; bid = id } }
      return bid
    }
    assert.equal(top1(floatMap), 7)
    assert.equal(top1(i8map), 7, 'int8 反量化后 top1 仍应是 7')
  } finally { delete process.env.C2_VEC_INT8; V.clearVectorCache('i8') }
  // 影子建完后 vectorHealth 能看到影子统计
  const vh = V.vectorHealth('i8', data)
  assert.equal(vh.int8_shadow.exists, true)
  assert.equal(vh.int8_shadow.entries, 30)
})

/* 6b) int8 非对称影子（R-P2-05 快速量化改进）：per-vector min/max，520B/条；双开关才读 */
await t('int8 非对称影子：只写影子不切默认；520B/条；per-vector min/max；C2_VEC_INT8_ASYM=1 才读；top1 一致', async () => {
  const { dir, data } = mkSea('i8a', 30)
  assert.equal(await V.syncVectors('i8a', data, 5000), 30)
  const floatMap = V.loadVectors('i8a')
  const shadow = VX.buildInt8AsymShadow('i8a')
  assert.ok(shadow && shadow.entries === 30, '非对称影子应 30 条')
  assert.equal(shadow.bytes, 30 * 520, '非对称影子字节 = 30×520')
  assert.equal(shadow.stride, 520)
  assert.equal(existsSync(join(dir, 'vectors.i8a.bin')), true)
  assert.equal(existsSync(join(dir, 'vectors.i8a.idx.json')), true)
  const st = VX.int8AsymStats('i8a')
  assert.ok(st.ratio > 0.25 && st.ratio < 0.27, '影占比应约 25.4%，实际 ' + st.ratio)
  // 默认不读；只开 C2_VEC_INT8 不读非对称影子（仍读 float）
  V.clearVectorCache('i8a')
  const again = V.loadVectors('i8a')
  assert.deepEqual([...again.keys()].sort((a, b) => a - b), [...floatMap.keys()].sort((a, b) => a - b), '默认读路不应被非对称影子改变')
  process.env.C2_VEC_INT8 = '1'
  process.env.C2_VEC_INT8_ASYM = '1'
  try {
    V.clearVectorCache('i8a')
    const amap = V.loadVectors('i8a')
    assert.equal(amap.size, 30, '非对称影子应读到 30 条')
    let minCos = 1
    for (const id of floatMap.keys()) {
      const a = floatMap.get(id)
      const b = amap.get(id)
      assert.equal(b.length, 512)
      const c = dot(a, b) / (norm(a) * norm(b))
      if (c < minCos) minCos = c
    }
    assert.ok(minCos > 0.999, '非对称反量化余弦应 >0.999，最小 ' + minCos.toFixed(6))
    const q = floatMap.get(7)
    const top1 = (map) => {
      let best = -1, bid = -1
      for (const [id, v] of map) { const s = dot(q, v) / (norm(q) * norm(v)); if (s > best) { best = s; bid = id } }
      return bid
    }
    assert.equal(top1(floatMap), 7)
    assert.equal(top1(amap), 7, '非对称 int8 反量化后 top1 仍应是 7')
  } finally { delete process.env.C2_VEC_INT8; delete process.env.C2_VEC_INT8_ASYM; V.clearVectorCache('i8a') }
})

/* 7) 50k 冷建后台：大库冷库 + 小批量 → 立即返回 0、子进程补写、状态文件；C2_VEC_BG=0 回退同步 */
await t('50k 冷建后台：大库冷库小批量 → 立即 0 + 子进程补写 + 状态；C2_VEC_BG=0 回退同步', async () => {
  // 12 条小库，门槛压到 10 条；maxItems=2 保证子进程很快结束（测试用）
  const { dir, data } = mkSea('bgcold', 12)
  process.env.C2_VEC_BG = '1'
  process.env.C2_VEC_BG_MIN = '10'
  process.env.C2_VEC_BG_MAX_LIMIT = '10'
  process.env.C2_VEC_BG_BATCH = '2'
  process.env.C2_VEC_BG_MAX_ITEMS = '2'
  process.env.C2_VEC_BG_BUDGET_MS = '4000'
  try {
    const t0 = Date.now()
    const n = await V.syncVectors('bgcold', data, 5)
    const ms = Date.now() - t0
    assert.equal(n, 0, '冷库后台触发时应立即返回 0（本轮不算向量）')
    assert.ok(ms < 1500, '不应挡首问（实际 ' + ms + 'ms）')
    const st0 = VB.readBuildState('bgcold')
    assert.ok(st0 && ['spawning', 'queued', 'building', 'partial', 'done'].includes(st0.state), '应写建库状态：' + JSON.stringify(st0))
    assert.equal(existsSync(join(dir, 'vectors.json')), false, '后台也不写 vectors.json')
    // 等子进程跑完（最多 20s）
    const deadline = Date.now() + 20000
    let st = st0
    while (Date.now() < deadline) {
      st = VB.readBuildState('bgcold') || st
      if (st && ['partial', 'done', 'error'].includes(st.state)) {
        // 确认 pid 已退出（或状态已终态）
        if (!VB.pidAlive(st.pid)) break
      }
      await new Promise((r) => setTimeout(r, 250))
    }
    assert.ok(st && ['partial', 'done'].includes(st.state), '子进程应跑到 partial/done，当前：' + JSON.stringify(st))
    const binAfter = VX.binBytes('bgcold')
    assert.ok(binAfter > 0, '子进程应已写 bin')
    const idxAfter = Object.keys(VX.readIdx('bgcold').ids).length
    assert.ok(idxAfter >= 2, '子进程应至少补 2 条（实际 ' + idxAfter + '）')
    assert.ok(existsSync(join(dir, 'vectors.tag.json')), '子进程应写 tag')
    const vh = V.vectorHealth('bgcold', data)
    assert.ok(vh.build && vh.build.state, 'vectorHealth 应能读到建库状态')
    // 剩下的用同步路径补完（回退 C2_VEC_BG=0）
    process.env.C2_VEC_BG = '0'
    for (let i = 0; i < 10; i++) { const m = await V.syncVectors('bgcold', data, 10); if (!m) break }
    assert.equal(V.vectorStats('bgcold', data).coverage, 1, '同步补完后应 100% 覆盖')
    assert.equal(existsSync(join(dir, 'vectors.json')), false, '全程不写 vectors.json')
  } finally {
    process.env.C2_VEC_BG = '0'
    delete process.env.C2_VEC_BG_MIN; delete process.env.C2_VEC_BG_MAX_LIMIT; delete process.env.C2_VEC_BG_BATCH
    delete process.env.C2_VEC_BG_MAX_ITEMS; delete process.env.C2_VEC_BG_BUDGET_MS
  }
  // C2_VEC_BG=0 回退：冷库小批量直接同步补，返回 >0、不拉后台
  const off = mkSea('bgoff', 12)
  process.env.C2_VEC_BG = '0'
  process.env.C2_VEC_BG_MIN = '10'
  const n2 = await V.syncVectors('bgoff', off.data, 5)
  delete process.env.C2_VEC_BG_MIN
  assert.equal(n2, 5, '回退开关下应同步补 5 条（实际 ' + n2 + '）')
  assert.equal(VB.readBuildState('bgoff'), null, '回退开关下不应写建库状态')
  assert.ok(VX.binBytes('bgoff') > 0, '同步路径应写 bin')
  assert.equal(existsSync(join(off.dir, 'vectors.json')), false, '同步路径也不写 vectors.json')
})

/* 收尾：清理临时根 */
try { rmSync(root, { recursive: true, force: true }) } catch {}
const failed = results.filter((r) => !r.ok)
console.log(`\nT2-02 storage: ${results.length - failed.length}/${results.length} pass`)
if (failed.length) { console.error('FAILED: ' + failed.map((f) => f.name).join(' | ')); process.exitCode = 1 }
