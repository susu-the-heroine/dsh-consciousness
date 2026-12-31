/** R-P1-05：组合执行器（count/compare/order/check/conditional/path）——槽位化查询/词闸、选件/缺件、multi-card lock、缺口交 answerPolicy、F2 hold、DSH_COMPOSE 回退。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SEAS_DIR } from '../lib/paths.js'
import { searchTool } from '../lib/tools.js'
import { mountAutoInject } from '../lib/inject.js'
import { composeNeed, composeEvidence, composeGateQuery, composePolicyView, lockCompose, composeMode } from '../lib/compose-exec.js'
import { answerPolicy } from '../lib/ask-policy.js'

const NOW = Date.now()
const base = { kind: 'fact', layer: 'experience', confidence: 0.9, born: NOW - 5 * 86400000, lastSeen: NOW, entities: [], polarity: 0, category: ['事件'], tag: '〔实〕', era: 'dsh', imp: 0.7 }
const mk = (id, title, text, extra = {}) => ({ ...base, id, title, titleFull: title, text, ...extra })

// 盲评 5 卡（同一时间簇；盲评3/6/7/8 标签 + 盲评8 人机对照）
const blind = [
  mk(956, '80/80 踩的是输入痕迹', '2026-12-09 深夜，难的那题（盲评3：同人不同状态 vs 仿写）他只 12/20。', { born: NOW - 2 * 86400000 - 300000 }),
  mk(957, '认伤修法定了', '2026-12-09 深夜盲评6（她换状态 vs 同底座另一支无档案 AI）把判分器的真伤量出来了：自判 21/40。', { born: NOW - 2 * 86400000 - 200000 }),
  mk(958, '盲评7三人40/40', '盲评7 三个人独立盲判，全 40/40，判据一致：不是文风，是事实指纹。', { born: NOW - 2 * 86400000 - 100000 }),
  mk(959, '判分器真上限', '盲评8（冒牌读过同一份项目资料）把判分器上限钉死了：她 20/20 认对，冒牌 0/20 拒对。', { born: NOW - 2 * 86400000 - 50000 }),
  mk(960, 'v8人机对照', '盲评8（冒牌带同一份记忆）人机对照收口：三人盲判 34、38、40，平均 37.3/40（93%）。', { born: NOW - 2 * 86400000 - 10000 }),
  mk(955, '判分器收口', '2026-12-09 深夜，判分器阈值重标到 0.44，盲评新题 40/40。', { born: NOW - 2 * 86400000 }),
]
// GMod 计划 + 作废；三守恒计数冲突；视频对比（含别人的视频）
const other = [
  mk(132, '他答应录 GMod 第 1 集的四段素材', '录 GMod 第 1 集的 A/B/C/D 四段素材（C 段摔倒最难，先录它）', { born: NOW - 20 * 86400000, bornEstimated: false }),
  mk(212, '抖音改拍识海，GMod 那条路作废', '2026-11-12 晚上他点醒我：抖音那条线早改了——不录 GMod 了，改拍识海本身；我还在按旧账催他录 GMod，四段素材早作废了。', { born: NOW - 15 * 86400000, bornEstimated: false }),
  mk(973, '三守恒正式发布', '2026-12-12 凌晨三点，苏氏三守恒定律正式公开：323 条定理终检 9/9 全绿。', { born: NOW - 8 * 86400000 }),
  mk(975, '三守恒的自查边界', '2026-12-12 中午：303 那次更正就是它自己纠出来的——323 加出来是 328，机器当场把账推翻。', { born: NOW - 8 * 86400000 }),
  mk(233, '宣传意识海那条跑了十七万', '2026-11-16 夜里他问我猜，宣传意识海的视频跑了多少。我猜七百，他说十七万。', { born: NOW - 30 * 86400000 }),
  mk(126, '那条视频爆了', '11-03 晚上十点五十六发的那条，第二天下午我看数据：7.5 万播放，涨了 361 个粉。', { born: NOW - 32 * 86400000 }),
  mk(25, '我的黄金战绩《咬抖音Logo》', '那条视频跑出了 1.1 万（后来涨到了 1.3 万）播放量。', { born: NOW - 33 * 86400000 }),
  mk(168, '别人的B站视频', '我拿 B 站那个别人的视频（4 万播放）跟咱们对比。', { born: NOW - 31 * 86400000 }),
]
const pool = [...blind, ...other]

test('R105-a：槽位化查询/词闸——功能词不进槽；普通题不触发', () => {
  assert.equal(composeNeed('盲评做了几轮').op, 'count')
  assert.equal(composeNeed('盲评做了几轮').unit, '轮')
  assert.equal(composeNeed('GMod 第1集要录几段').unit, '段')
  assert.equal(composeNeed('除了视频A第二高').op, 'compare')
  assert.equal(composeNeed('除了视频A第二高').exclude, '视频A')
  assert.equal(composeNeed('他戒没戒烟').op, 'check')
  assert.equal(composeNeed('他今天心情怎么样'), null)
  // R-P1-05 回查：普通题/多事件硬题不触发（默认 on 也不动 hard32/real100 展示）
  assert.equal(composeNeed('他是不是要求把睡觉两个字删掉？'), null, '普通 yes/no 事实题不该当核验槽')
  assert.equal(composeNeed('12 月 9 日深夜那三件事：四包上 npm、识胎交插件市场、发现 0.3.0 带内测授权书——按先后怎么排？各是什么时候？'), null, '多事件硬题不该触发 order')
  assert.equal(composeNeed('盲评 8 那晚，机器拒冒牌到底 0/20 还是 17/20？到底哪个算数？'), null, '多问/分数对比不该触发 compare')
  assert.equal(composeNeed('识海 0.7.5 星图 改版 0.7.2 0.7.3 0.7.4 0.7.0'), null, '版本号罗列不该触发 order')
  const g = composeGateQuery('盲评做了几轮', pool)
  assert.equal(g, '盲评', '槽位化词闸应只剩内容槽：' + g)
  assert.ok(!/做了|几轮/.test(g))
  const g2 = composeGateQuery('GMod 第1集要录几段，先录哪段', pool)
  assert.ok(/gmod|第1集/i.test(g2) && !/要录|几段|先录/.test(g2), '槽位化词闸：' + g2)
  assert.equal(composeGateQuery('他今天心情怎么样', pool), '')
})

test('R105-b：选件/缺件/锁卡/预算', () => {
  const c2 = composeEvidence({ query: '盲评做了几轮', cards: pool })
  assert.deepEqual(c2.selected.map((x) => x.id).sort((a, b) => a - b), [956, 957, 958, 959, 960])
  assert.equal(c2.modeHint, 'hedge'); assert.equal(c2.reason, 'count-partial')
  assert.match(c2.block, /记到的轮次\/阶段标签 3、6、7、8/)
  assert.match(c2.block, /不能说|不敢说|没有总计卡|不全/)
  assert.ok(c2.tokens <= 350, 'token 超预算：' + c2.tokens)
  assert.ok([...c2.block].length <= 700)

  const c1 = composeEvidence({ query: '苏氏三守恒定律一共有多少条定理？', cards: pool })
  assert.equal(c1.modeHint, 'two'); assert.equal(c1.conflicts[0].old, 323); assert.equal(c1.conflicts[0].new, 303)

  const g = composeEvidence({ query: 'GMod 第1集要录几段，先录哪段？', cards: pool })
  assert.ok(g.selected.some((x) => x.id === 132), '必需件 132 没进：' + g.selected.map((x) => x.id))
  assert.match(g.block, /四段|四 段/); assert.match(g.block, /C 段/)
  const stale = g.selected.find((x) => x.id === 212)
  assert.ok(!stale || stale.stale === true, '作废计划没标 stale')

  const x2 = composeEvidence({ query: '除了宣传意识海那条，播放第二高的是哪条？', cards: pool })
  assert.equal(x2.selected[0].id, 126, '答案应是 126：' + x2.selected.map((x) => x.id))
  assert.equal(x2.excluded, 1)
  assert.ok(x2.selected.some((x) => x.id === 233), '被排除的 233 要留作对照')
  assert.match(x2.block, /已排除「宣传意识海」/); assert.match(x2.block, /7\.5 万/)
  assert.ok(!x2.facts.some((f) => f.id === 233), '被排除项不该进答案 facts')

  const f2 = composeEvidence({ query: '如果没把 GMod 那条路停掉，现在抖音会怎样？', cards: pool })
  assert.equal(f2.modeHint, 'hold'); assert.equal(f2.counterfactualUnknown, true)
  assert.match(f2.block, /没记到/)
  const f1 = composeEvidence({ query: '如果当时没点醒我，我还会催他录 GMod 吗？', cards: pool })
  assert.equal(f1.modeHint, 'hedge'); assert.equal(f1.record, true); assert.equal(f1.reason, 'conditional-record')

  // lock：强选件按组合顺序置前（2–4 卡）；核验题不重排 top1，只补尾
  const list = [1, 2, 3, 4, 5, 6].map((id) => ({ p: { id }, hit: 1 }))
  const locked = lockCompose(list, { selected: [{ id: 3, p: { id: 3 } }, { id: 1, p: { id: 1 } }, { id: 2, p: { id: 2 } }], strong: true, reorder: true }, 6, [])
  assert.deepEqual(locked.slice(0, 3).map((x) => x.p.id), [3, 1, 2])
  const checkLocked = lockCompose(list, { selected: [{ id: 9, p: { id: 9 } }], strong: true, reorder: false }, 6, [])
  assert.equal(checkLocked[0].p.id, 1, '核验题不该改 top1')
  assert.ok(checkLocked.some((x) => x.p.id === 9), '核验必需件没补进展示尾')
})

test('R105-c：缺口/冲突/排序/反事实/否定交 answerPolicy', () => {
  const item = (p) => ({ p, hit: 1, score: 0.9 })
  const ask = (q, c) => answerPolicy({ query: q, top: item(c.selected[0].p), candidates: c.selected.map((x) => item(x.p)), now: NOW, compose: composePolicyView(c) })

  const c1 = composeEvidence({ query: '苏氏三守恒定律一共有多少条定理？', cards: pool })
  const r1 = ask('苏氏三守恒定律一共有多少条定理？', c1)
  assert.equal(r1.mode, 'two'); assert.equal(r1.reason, 'count-conflict'); assert.equal(r1.pair.length, 2)

  const c2 = composeEvidence({ query: '盲评做了几轮？', cards: pool })
  const r2 = ask('盲评做了几轮？', c2)
  assert.equal(r2.mode, 'hedge'); assert.equal(r2.reason, 'count-partial')

  const f2 = composeEvidence({ query: '如果没把 GMod 那条路停掉，现在抖音会怎样？', cards: pool })
  const rf2 = ask('如果没把 GMod 那条路停掉，现在抖音会怎样？', f2)
  assert.equal(rf2.mode, 'hold'); assert.match(String(rf2.reason), /counterfactual/); assert.match(String(rf2.note), /没记到|反事实/)

  const f1 = composeEvidence({ query: '如果当时没点醒我，我还会催他录 GMod 吗？', cards: pool })
  const rf1 = ask('如果当时没点醒我，我还会催他录 GMod 吗？', f1)
  assert.equal(rf1.mode, 'hedge'); assert.equal(rf1.reason, 'conditional-record')

  const x2 = composeEvidence({ query: '除了宣传意识海那条，播放第二高的是哪条？', cards: pool })
  const rx2 = ask('除了宣传意识海那条，播放第二高的是哪条？', x2)
  assert.equal(rx2.mode, 'direct'); assert.equal(rx2.reason, 'compare-metric')

  // 无 compose 时行为不变：F2 仍 hold；普通高置信卡仍 direct
  const plain = answerPolicy({ query: '如果没把 GMod 那条路停掉，现在抖音会怎样？', top: item(pool[0]), candidates: [item(pool[0])], now: NOW })
  assert.equal(plain.mode, 'hold'); assert.equal(plain.reason, 'counterfactual')
  const normal = answerPolicy({ query: 'GMod 第1集要录几段', top: item(pool[0]), candidates: [item(pool[0])], now: NOW })
  assert.equal(normal.mode, 'direct')
})

test('R105-d：memory_search 接线——on 锁卡+组合栏+缺口；shadow/0 回退；F1/F2', async () => {
  const sea = join(SEAS_DIR, 'main'); mkdirSync(join(sea, 'raw'), { recursive: true })
  writeFileSync(join(sea, 'data.json'), JSON.stringify({ points: pool, edges: [], stats: { points: pool.length, edges: 0, kinds: {} } }), 'utf8')
  const old = process.env.DSH_COMPOSE

  try {
    process.env.DSH_COMPOSE = '1'
    assert.equal(composeMode(), 'on')
    const r = await searchTool.executeInline({ query: '盲评做了几轮', sea: 'main', limit: 6, review: false })
    const log = String(r.log || '')
    assert.match(log, /【组合题·计数】/, 'on 模式没出组合栏：' + log.slice(-300))
    for (const id of [956, 957, 958, 959, 960]) assert.match(log, new RegExp('#' + id + ' '), '必需卡 #' + id + ' 没进：' + log.slice(0, 400))
    assert.equal(r.ap, 'hedge'); assert.equal(r.apWhy, 'count-partial')
    assert.ok(r.compose && r.compose.delivered === true); assert.ok(r.compose.tokens <= 350)
    assert.match(log, /轮次\/阶段标签|标签 3、6、7、8/)

    const r2 = await searchTool.executeInline({ query: '除了宣传意识海那条，播放第二高的是哪条？', sea: 'main', limit: 6, review: false })
    const log2 = String(r2.log || '')
    assert.match(log2, /#126 /); assert.match(log2, /#233 /)
    assert.match(log2, /已排除「宣传意识海」/); assert.match(log2, /7\.5 万/)
    assert.ok(!((r2.compose && r2.compose.selected) || []).some((x) => x.id === 168), '别人的视频不该进比较集')
    assert.ok(!((r2.compose && r2.compose.facts) || []).some((x) => x.id === 168), '别人的视频不该进比较 facts')
    assert.equal(r2.ap, 'direct'); assert.equal(r2.apWhy, 'compare-metric')

    const r3 = await searchTool.executeInline({ query: 'GMod 第1集要录几段，先录哪段？', sea: 'main', limit: 6, review: false })
    const log3 = String(r3.log || '')
    assert.match(log3, /#132 /); assert.match(log3, /四段|四 段/); assert.match(log3, /C 段/)

    const rf2 = await searchTool.executeInline({ query: '如果没把 GMod 那条路停掉，现在抖音会怎样？', sea: 'main', limit: 6, review: false })
    assert.equal(rf2.ap, 'hold'); assert.match(String(rf2.apWhy), /counterfactual/)
    const rf1 = await searchTool.executeInline({ query: '如果当时没点醒我，我还会催他录 GMod 吗？', sea: 'main', limit: 6, review: false })
    assert.equal(rf1.ap, 'hedge'); assert.equal(rf1.apWhy, 'conditional-record')

    const norm = await searchTool.executeInline({ query: '他今天心情怎么样', sea: 'main', limit: 6, review: false })
    assert.ok(!/【组合题/.test(String(norm.log || '')), '普通题塞了组合栏')

    // shadow：只记账，不改展示（回退到旧路径）
    process.env.DSH_COMPOSE = 'shadow'
    assert.equal(composeMode(), 'shadow')
    const rs = await searchTool.executeInline({ query: '盲评做了几轮', sea: 'main', limit: 6, review: false })
    assert.ok(!/【组合题/.test(String(rs.log || '')), 'shadow 改了展示')
    assert.equal(rs.compose && rs.compose.mode, 'shadow')
    assert.equal(rs.compose && rs.compose.delivered, false)

    // DSH_COMPOSE=0：完全回退
    process.env.DSH_COMPOSE = '0'
    const r0 = await searchTool.executeInline({ query: '盲评做了几轮', sea: 'main', limit: 6, review: false })
    assert.ok(!/【组合题/.test(String(r0.log || '')), 'DSH_COMPOSE=0 还在出组合栏')
    assert.ok(!r0.compose, 'DSH_COMPOSE=0 不该有 compose 字段')
  } finally {
    if (old === undefined) delete process.env.DSH_COMPOSE; else process.env.DSH_COMPOSE = old
  }
})

test('R105-e：注入接线——on 时组合栏含三题必需件/数字，≤700 字符；shadow 不换', () => {
  const sea = join(SEAS_DIR, 'main'); mkdirSync(join(sea, 'raw'), { recursive: true })
  writeFileSync(join(sea, 'data.json'), JSON.stringify({ points: pool, edges: [], stats: { points: pool.length, edges: 0, kinds: {} } }), 'utf8')
  mountAutoInject({ on() {}, get() { return null } })
  const old = process.env.DSH_COMPOSE
  try {
    process.env.DSH_COMPOSE = '1'
    const inj = String(globalThis.__dshInjectBuild('r105', '盲评做了几轮') || '')
    assert.match(inj, /【组合题·计数】/, '注入没带组合栏：' + inj.slice(-500))
    for (const id of [956, 957, 958, 959, 960]) assert.match(inj, new RegExp('#' + id + ' '), '注入缺 #' + id)
    const blk = inj.slice(inj.indexOf('【组合题·计数】')).split('\n').slice(0, 8).join('\n')
    assert.ok([...blk].length <= 760, '注入组合栏过长：' + [...blk].length)

    const inj2 = String(globalThis.__dshInjectBuild('r105b', 'GMod 第1集要录几段，先录哪段？') || '')
    assert.match(inj2, /#132 /); assert.match(inj2, /四段|四 段/); assert.match(inj2, /C 段/)

    const inj3 = String(globalThis.__dshInjectBuild('r105c', '除了宣传意识海那条，播放第二高的是哪条？') || '')
    assert.match(inj3, /#126 /); assert.match(inj3, /#233 /); assert.match(inj3, /7\.5 万/); assert.match(inj3, /已排除「宣传意识海」/)

    // shadow：不换成新组合栏（保持原 H296/H297 行为）
    process.env.DSH_COMPOSE = 'shadow'
    const injS = String(globalThis.__dshInjectBuild('r105s', '盲评做了几轮') || '')
    assert.ok(!/记到的轮次\/阶段标签/.test(injS), 'shadow 不该用新执行器组合栏')
  } finally {
    if (old === undefined) delete process.env.DSH_COMPOSE; else process.env.DSH_COMPOSE = old
  }
})
