#!/usr/bin/env node
/**
 * T-P2-02 冷首问词面兜底回归（2026-12-31）
 * ==========================================
 * 覆盖：
 *   1. 判定 coldVectorState：无向量/建库中/部分建 → 走词面；向量齐/外来库/时间题/关开关 → 不走；
 *   2. 词面候选：目标卡进候选 top；只读（不写 vectors.*）；
 *   3. 冷库首问（2200 条、无向量）：走词面兜底，top1 正确、返回 ≥10 条、不落向量文件、data.json 不变；
 *   4. 建库中首问（只建了 600/2200，目标卡没向量）：仍 top1 正确、≥10 条（不再只回 12 条错卡）；
 *   5. 建完热切回向量：coldVectorState=warm；建完后的结果与「一开始就有向量」的对照库逐条一致；
 *   6. 回退：C2_VEC_COLD=0 / C2_VECTOR_COLD=0 关闭兜底（返回旧路径，仍可查）。
 * 隔离：只使用临时 HOME/USERPROFILE/CONSCIOUSNESS_HOME；断言 root 在 tmpdir 且不在真实 HOME 下；不碰 live。
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join, resolve } from 'node:path'

const realHome = resolve(homedir())
const tmpBase = resolve(tmpdir())
const root = mkdtempSync(join(tmpBase, 't202-cold-'))
if (!root.startsWith(tmpBase) || root.toLowerCase().startsWith(realHome.toLowerCase() + '\\') || root.toLowerCase() === realHome.toLowerCase()) {
  console.error('[t202-cold] 临时 root 不安全：' + root)
  process.exit(9)
}
process.env.USERPROFILE = root
process.env.HOME = root
process.env.CONSCIOUSNESS_HOME = root
for (const k of Object.keys(process.env)) if (/^(DSH_|C2_|CONSERVATION_|SHITAI_|SENT_)/.test(k)) delete process.env[k]
process.env.C2_NO_REFUSAL_LOG = '1'
process.env.DSH_SQLITE_MIRROR = '0'
process.env.C2_BACKUP_PRUNE = '0'
process.env.C2_VEC_BG = '0'

const { SEAS_DIR } = await import('../lib/paths.js')
if (resolve(SEAS_DIR) !== resolve(join(root, 'seas'))) { console.error('[t202-cold] SEAS_DIR 隔离失败：' + SEAS_DIR); process.exit(9) }
const V = await import('../lib/vectors.js')
const VX = await import('../lib/vecidx.js')
const C = await import('../lib/candidates.js')
const T = await import('../lib/tools.js')

const results = []
async function t(name, fn) {
  try { await fn(); results.push({ name, ok: true }); console.log('ok  ' + name) } catch (e) {
    results.push({ name, ok: false, err: String((e && e.stack) || e) })
    console.error('FAIL ' + name + ': ' + String((e && e.stack) || e))
    process.exitCode = 1
  }
}

const seaDir = (sea) => join(SEAS_DIR, sea)
const N_FRIENDS = ['老陆', '阿澄', '阿遥', '小宋', '阿青', '老周']
const N_FOODS = ['火锅', '面条', '烧烤', '寿司', '饺子', '粥']
const N_CITIES = ['贵阳', '苏州', '合肥', '郑州', '成都', '杭州']
const mkPoints = (n) => {
  const points = []
  for (let i = 1; i <= n; i++) {
    // 400 个互不重名的人（目标 #8 的“赵知夏”全库唯一），模拟真实记忆库「一个人 8 类事实」的结构。
    const nm = i <= 8 ? '赵知夏' : '测试人物' + (i % 400)
    if (i === 8) {
      points.push({
        id: i, title: '赵知夏最好的朋友是老陆', alias: '赵知夏最好的朋友',
        text: '赵知夏最好的朋友是老陆，认识快十年了。10月那次赵知夏心情差，是老陆连夜从贵阳赶过来陪着。',
        kind: 'fact', polarity: 1, entities: ['赵知夏', '老陆'], arousal: 4, imp: 0.6,
        born: 1798000000000 + i * 1000, lastActive: 1798000000000 + i * 1000,
      })
      continue
    }
    // 目标 #8 是“最好的朋友”这一类；赵知夏的另外 7 张卡只放别的类型，避免自己人撞自己的题面。
    const tpl = i <= 7 ? (i - 1) % 5 : i % 6
    const ttl = tpl === 0 ? nm + '喜欢吃什么？' : tpl === 1 ? nm + '答应过什么事？' : tpl === 2 ? nm + '的哥哥叫什么？' : tpl === 3 ? nm + '现在在哪个城市？' : tpl === 4 ? nm + '身体怎么样？' : nm + '最好的朋友叫什么？'
    const txt = tpl === 0 ? nm + '爱吃' + N_FOODS[i % N_FOODS.length] + '，每次去' + N_CITIES[i % N_CITIES.length] + '都会点。'
      : tpl === 1 ? nm + '答应过：等忙完就去' + N_CITIES[i % N_CITIES.length] + '把项目做完。'
        : tpl === 2 ? nm + '的哥哥叫' + N_FRIENDS[i % N_FRIENDS.length] + '，性子比自己稳。'
          : tpl === 3 ? nm + '这两年在' + N_CITIES[i % N_CITIES.length] + '做项目，手底下固定三个人。'
            : tpl === 4 ? nm + '有老毛病，犯起来整夜睡不好，医生交代少熬夜。'
              : nm + '最好的朋友是' + N_FRIENDS[i % N_FRIENDS.length] + '，认识快十年了。'
    points.push({
      id: i, title: ttl, alias: ttl,
      text: txt, kind: 'fact', polarity: i % 2 ? 1 : -1, entities: [nm], arousal: 3, imp: 0.5,
      born: 1798000000000 + i * 1000, lastActive: 1798000000000 + i * 1000,
    })
  }
  return points
}
const mkSea = (sea, n = 2200) => {
  const dir = seaDir(sea)
  mkdirSync(dir, { recursive: true })
  const points = mkPoints(n)
  const data = { points, edges: [] }
  writeFileSync(join(dir, 'data.json'), JSON.stringify(data), 'utf8')
  return { dir, points, data }
}
const shaOf = (f) => createHash('sha256').update(readFileSync(f)).digest('hex')
const Q = '赵知夏最好的朋友叫什么？'
const search = async (sea, limit = 20) => {
  const r = await T.searchTool.execute({ query: Q, sea, limit, review: false }, {})
  const ids = [...String((r && r.log) || '').matchAll(/· #(\d+)/g)].map((m) => Number(m[1]))
  return { r, ids, log: String((r && r.log) || '') }
}

/* 1) 判定：无向量 → 词面；外来库/时间题/关开关 → 不走 */
await t('coldVectorState：无向量/外来库/时间题/关开关判定', async () => {
  const { data } = mkSea('unit', 2200)
  let st = await C.coldVectorState('unit', data, { personal: true })
  assert.equal(st.active, true, '无向量应激活词面兜底：' + JSON.stringify(st))
  assert.equal(st.reason, 'no-vectors')
  assert.equal(st.total, 2200)
  st = await C.coldVectorState('unit', data, { personal: false })
  assert.equal(st.active, false, '外来文档库不应走记忆库兜底')
  assert.equal(st.reason, 'foreign')
  st = await C.coldVectorState('unit', data, { personal: true, timeOnly: true })
  assert.equal(st.active, false, '纯时间问句不走（时间列卡片要用全库）')
  assert.equal(st.reason, 'time-only')
  process.env.C2_VEC_COLD = '0'
  st = await C.coldVectorState('unit', data, { personal: true })
  assert.equal(st.active, false, 'C2_VEC_COLD=0 应关闭')
  assert.equal(st.reason, 'disabled')
  delete process.env.C2_VEC_COLD
  process.env.C2_VECTOR_COLD = '0'
  st = await C.coldVectorState('unit', data, { personal: true })
  assert.equal(st.active, false, 'C2_VECTOR_COLD=0 别名也应关闭')
  delete process.env.C2_VECTOR_COLD
  process.env.C2_VEC_COLD_MIN = '999999'
  st = await C.coldVectorState('unit', data, { personal: true })
  assert.equal(st.active, false, '小库（< C2_VEC_COLD_MIN）不启用')
  assert.equal(st.reason, 'small')
  delete process.env.C2_VEC_COLD_MIN
  assert.equal(existsSync(join(seaDir('unit'), 'vectors.bin')), false, '判定不应写向量文件')
})

/* 2) 词面候选：目标卡进候选；只读 */
await t('lexicalCandidates：目标卡进候选 top；不写向量文件', async () => {
  const { data, dir } = mkSea('lexc', 2200)
  const q = (await import('../lib/text.js')).gramsOf(Q, { single: false })
  const r = await C.lexicalCandidates('lexc', Q, { n: 250, min: 20, data, q })
  assert.ok(r.ids.includes(8), '候选应含目标 #8；实际 top=' + r.ids.slice(0, 10).join(','))
  assert.ok(r.ids.indexOf(8) < 5, '目标应在候选前 5；实际 rank=' + (r.ids.indexOf(8) + 1))
  assert.equal(existsSync(join(dir, 'vectors.bin')), false, '候选不应写 bin')
  assert.equal(existsSync(join(dir, 'vectors.json')), false, '候选不应写 vectors.json')
})

/* 3) 冷库首问：无向量、无 FTS（无 memory.db）→ 词面兜底；top1 对、≥10 条、不落向量 */
await t('冷库首问：无向量 → 词面兜底 top1 正确、≥10 条、无向量副作用', async () => {
  const { dir, data } = mkSea('coldfull', 2200)
  const dataSha0 = shaOf(join(dir, 'data.json'))
  const t0 = Date.now()
  const { r, ids, log } = await search('coldfull', 20)
  const ms = Date.now() - t0
  assert.equal(r.ok, true, '应返回 ok')
  assert.ok(ids.length >= 10, '应返回 ≥10 条，实际 ' + ids.length + '（log 头：' + log.slice(0, 40) + '）')
  assert.equal(ids[0], 8, 'top1 应是 #8，实际 ' + ids.slice(0, 6).join(','))
  for (const f of ['vectors.bin', 'vectors.idx.json', 'vectors.tag.json', 'vectors.build.json', 'vectors.json']) {
    assert.equal(existsSync(join(dir, f)), false, '冷首问不应写 ' + f)
  }
  assert.equal(shaOf(join(dir, 'data.json')), dataSha0, '冷首问不应改 data.json')
  console.log('   cold first query: ' + ms + 'ms, ids=' + ids.length + ', top=' + ids.slice(0, 3).join(','))
})

/* 4) 建库中：只建了最新 600 条（目标 #8 没有向量）→ 仍走词面，top1 对且 ≥10 条 */
let buildSea = null
await t('建库中首问：部分向量（目标卡没向量）→ 词面兜底 top1 正确、≥10 条', async () => {
  const { dir, data } = mkSea('buildingsea', 2200)
  buildSea = { dir, data }
  const n = await V.syncVectors('buildingsea', data, 600)
  assert.equal(n, 600, '应先建 600 条向量')
  const idx = VX.readIdx('buildingsea')
  assert.equal(Object.keys(idx.ids).length, 600)
  assert.equal(idx.ids['8'] === undefined, true, '目标 #8 必须还没有向量')
  // 模拟后台建库中：state=building + pid 活着（用当前进程 pid）
  writeFileSync(join(dir, 'vectors.build.json'), JSON.stringify({
    v: 1, sea: 'buildingsea', state: 'building', pid: process.pid, total: 2200, done: 600,
    startedAt: Date.now(), updatedAt: Date.now(), source: 'offline', error: '',
  }), 'utf8')
  let st = await C.coldVectorState('buildingsea', data, { personal: true })
  assert.equal(st.active, true, '建库中应激活词面兜底：' + JSON.stringify(st))
  assert.equal(st.reason, 'building')
  assert.ok(st.build_state === 'building')
  const t0 = Date.now()
  const { r, ids, log } = await search('buildingsea', 20)
  const ms = Date.now() - t0
  assert.equal(r.ok, true)
  assert.equal(ids[0], 8, '建库中 top1 应是 #8（不是半截向量里的填充卡），实际 ' + ids.slice(0, 6).join(','))
  assert.ok(ids.length >= 10, '建库中应返回 ≥10 条，实际 ' + ids.length + '（log 头：' + log.slice(0, 40) + '）')
  console.log('   building-phase query: ' + ms + 'ms, ids=' + ids.length + ', top=' + ids.slice(0, 3).join(','))
})

/* 5) 建完热切回向量：状态 warm；结果与「一开始就建齐」的对照库一致 */
await t('建完热切回向量：coldVectorState=warm；与全量预建对照库结果逐条一致', async () => {
  const b = buildSea
  // 补完剩余向量；建库状态落 done
  for (let i = 0; i < 20; i++) { const n = await V.syncVectors('buildingsea', b.data, 5000); if (!n) break }
  const vh = V.vectorHealth('buildingsea', b.data)
  assert.equal(vh.coverage, 100, '补完应 100% 覆盖')
  writeFileSync(join(b.dir, 'vectors.build.json'), JSON.stringify({
    v: 1, sea: 'buildingsea', state: 'done', pid: 0, total: 2200, done: 2200,
    startedAt: Date.now() - 5000, updatedAt: Date.now(), source: 'offline', error: '',
  }), 'utf8')
  let st = await C.coldVectorState('buildingsea', b.data, { personal: true })
  assert.equal(st.active, false, '建完应回向量路：' + JSON.stringify(st))
  assert.equal(st.reason, 'warm')
  const r1 = await search('buildingsea', 20)
  // 对照：一开始就全量建好的库
  const ctl = mkSea('warmctl', 2200)
  for (let i = 0; i < 20; i++) { const n = await V.syncVectors('warmctl', ctl.data, 5000); if (!n) break }
  assert.equal(V.vectorHealth('warmctl', ctl.data).coverage, 100)
  const st2 = await C.coldVectorState('warmctl', ctl.data, { personal: true })
  assert.equal(st2.active, false, '对照库应走向量路')
  const r2 = await search('warmctl', 20)
  assert.ok(r1.ids.length >= 10, '建完应返回 ≥10 条，实际 ' + r1.ids.length)
  assert.equal(r1.ids[0], 8, '建完 top1 应仍是 #8，实际 ' + r1.ids.slice(0, 6).join(','))
  assert.deepEqual(r1.ids, r2.ids, '建完后的结果应与全量预建对照逐条一致')
  assert.equal(existsSync(join(b.dir, 'vectors.json')), false, '全程不写 vectors.json')
  console.log('   warm after build: ids=' + r1.ids.length + ', top=' + r1.ids.slice(0, 3).join(','))
})

/* 6) 回退开关：C2_VEC_COLD=0 时判定关闭；旧路径仍可查（小库整库扫） */
await t('回退：C2_VEC_COLD=0 关闭兜底，查询仍可用', async () => {
  const { data } = mkSea('offsea', 2200)
  process.env.C2_VEC_COLD = '0'
  try {
    const st = await C.coldVectorState('offsea', data, { personal: true })
    assert.equal(st.active, false, '关开关后不应走词面兜底')
    assert.equal(st.reason, 'disabled')
    const { r, ids } = await search('offsea', 20)
    assert.equal(r.ok, true, '关开关后查询仍应 ok')
    assert.ok(ids.length >= 1, '关开关后仍应有结果')
    assert.equal(existsSync(join(seaDir('offsea'), 'vectors.bin')), false, '回退路径也不写向量文件')
  } finally { delete process.env.C2_VEC_COLD }
})

/* 收尾：清理临时根；确认没碰真实 HOME */
try { rmSync(root, { recursive: true, force: true }) } catch {}
const failed = results.filter((r) => !r.ok)
console.log(`\nT2-02 cold: ${results.length - failed.length}/${results.length} pass`)
if (failed.length) { console.error('FAILED: ' + failed.map((f) => f.name).join(' | ')); process.exitCode = 1 }
