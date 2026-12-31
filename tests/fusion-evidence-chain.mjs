#!/usr/bin/env node
/**
 * H9（E3 安全档集成）回归单测：
 *   - 问型路由：7 类分流 + 内部多跳样例 + 防误触发；
 *   - 证据链纯函数：有界 2 跳、链准入、shadow/safe/boost 三档、C2_CHAIN=0 回退；
 *   - 真实 memory_search 集成：默认 shadow 与基线逐字一致；safe 保 top5 只补空位/6–10；
 *     boost 才可能动 top5；非多跳问句不受影响；不跨海；只读（无写盘副作用）。
 * 隔离：临时 HOME + 临时 CONSCIOUSNESS_HOME；只写临时沙箱，不碰 live。
 * 用法：node --test tests/fusion-evidence-chain.mjs
 */
import './helpers/test-isolation.mjs'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const base = mkdtempSync(join(tmpdir(), 'fusion-chain-'))
const home = join(base, 'home')
mkdirSync(join(home, '.dsh'), { recursive: true })
mkdirSync(join(home, 'tmp'), { recursive: true })
const root = join(home, 'root')
mkdirSync(root, { recursive: true })
const prev = {}
const env = {
  USERPROFILE: home, HOME: home, TMP: join(home, 'tmp'), TEMP: join(home, 'tmp'), CONSCIOUSNESS_HOME: root,
  C2_NO_MONITOR: '1', C2_NO_WARM: '1', C2_NO_VECTOR_BACKFILL: '1', C2_NO_EMBED: '1', C2_NO_REFUSAL_LOG: '1',
  C2_KERNEL: 'off', C2_FUSION_PANEL: '0', DSH_AUTO_WRITE: '0', DSH_AUTO_EXTRACT: '0',
  DSH_SQLITE_MIRROR: '0', DSH_WRITER: 'js', C2_BACKUP_PRUNE: '1', C2_BACKUP_KEEP_RECENT: '2',
}
for (const k of Object.keys(env)) { prev[k] = process.env[k]; process.env[k] = env[k] }
after(() => {
  for (const k of Object.keys(env)) { if (prev[k] === undefined) delete process.env[k]; else process.env[k] = prev[k] }
  for (const k of ['C2_CHAIN', 'C2_CHAIN_MODE', 'E3_CHAIN', 'E3_CHAIN_MODE']) { if (prev[k] === undefined) delete process.env[k]; else process.env[k] = prev[k] }
  try { rmSync(base, { recursive: true, force: true }) } catch {}
})

const { classifyQuery, ROUTE_TYPES } = await import('../lib/query-router.js')
const EC = await import('../lib/evidence-chain.js')
const rootPaths = await import('../lib/fusion-root.js')
const T = await import('../lib/tools.js')
const mood = await import('../lib/mood.js')
const EXEC = { agent: { session: { header: { id: 'w-chain' } } } }
rootPaths.ensureLayout(root)
rootPaths.ensureSea(root, 'main', { name: '主', relationship: '' })
rootPaths.ensureSea(root, 'ch', { name: '链', relationship: '' })
rootPaths.ensureSea(root, 'other', { name: '别海', relationship: '' })
rootPaths.ensureSea(root, 'en', { name: 'EN', relationship: '' })

const NOW = Date.parse('2026-12-10T10:00:00+08:00')
const P = (id, title, text, entities) => ({ id, title, text, entities, born: NOW, lastSeen: NOW, strength: 30, layer: 'core', category: ['事实'], confidence: 0.9 })

/* ---------------- 1. 问型路由 ---------------- */
test('router：7 类 + 多跳样例命中 + 普通题不误触发', () => {
  assert.equal(ROUTE_TYPES.length, 7)
  for (const q of ['他姐姐开的书店叫什么', '他姐姐的书店在哪条路', '他合伙人的书店叫什么', '云栖书店是谁开的', '陈岚的弟弟叫什么', '周野和谁一起做青柚', '青柚记账的负责人是谁']) {
    assert.equal(classifyQuery(q).type, 'multi-hop-relational', q + ' 应进多跳')
  }
  // 保守：单属性/存在问句不进多跳
  assert.notEqual(classifyQuery('他养的猫叫什么').type, 'multi-hop-relational')
  assert.notEqual(classifyQuery('乙海负责人').type, 'multi-hop-relational')
  assert.notEqual(classifyQuery('他有没有妹妹').type, 'multi-hop-relational')
  assert.equal(classifyQuery('他养的猫叫什么').chain, false)
  // 非多跳问型基本归位
  assert.equal(classifyQuery('他答应过什么').type, 'meta')
  assert.equal(classifyQuery('他以前住在哪').type, 'change-old')
  assert.equal(classifyQuery('他什么时候去面试的').type, 'temporal')
  assert.equal(classifyQuery('他吃香菜吗').type, 'preference-profile')
  assert.equal(classifyQuery('他真名叫什么').type, 'single-fact')
})

/* ---------------- 2. 证据链纯函数 ---------------- */
test('planChain：有界 2 跳、三档、C2_CHAIN=0 完全回退、跨海不串', () => {
  const points = [
    P(1, '他姐姐陈岚在临江开书店', '他姐姐叫陈岚，在临江开了一家书店。', ['陈岚', '姐姐', '临江']),
    P(2, '周野在临江开云栖书店', '周野在临江开了一家云栖书店。', ['周野', '云栖书店', '临江']),
    P(3, '云栖书店在梧桐路18号', '云栖书店在临江梧桐路 18 号。', ['云栖书店', '梧桐路']),
    P(4, '周野是他的合伙人', '周野是他多年的合伙人，两个人一起做青柚。', ['周野', '合伙人', '青柚']),
    P(5, '他养了一只橘猫叫年糕', '他养了一只橘猫，叫年糕。', ['年糕', '猫']),
    P(6, '他在青柚做产品经理', '他在青柚做产品经理。', ['青柚', '产品经理']),
    P(7, '他在做青柚记账 App', '他在做青柚记账 App。', ['青柚记账']),
  ]
  const baseIds = [1, 3, 2, 5, 6]
  const q = '他姐姐开的书店叫什么'
  const shadow = EC.planChain({ query: q, points, edges: [], baseIds, limit: 6, mode: 'shadow', env: { C2_CHAIN: '1' } })
  assert.equal(shadow.enabled, true)
  assert.deepEqual(shadow.orderedIds, baseIds, 'shadow 不改展示')
  assert.deepEqual(shadow.seedIds, [1, 3, 2], '种子只取 top-3')
  assert.ok(shadow.stats.expanded <= EC.CHAIN_DEFAULTS.maxNodes, '节点有界')
  assert.ok(shadow.added.length <= EC.CHAIN_DEFAULTS.maxAdded, '补卡有界')
  assert.ok(shadow.added.every((x) => x.why.length > 0), '链卡必须有准入理由')

  const safe = EC.planChain({ query: q, points, edges: [], baseIds, limit: 6, mode: 'safe', env: { C2_CHAIN: '1' } })
  assert.deepEqual(safe.orderedIds.slice(0, 5), baseIds.slice(0, 5), 'safe 保 top5 原样')
  assert.ok(safe.orderedIds.length <= 6, '不超 limit')
  assert.equal(new Set(safe.orderedIds).size, safe.orderedIds.length, '去重')

  const boost = EC.planChain({ query: q, points, edges: [], baseIds, limit: 6, mode: 'boost', env: { C2_CHAIN: '1' } })
  assert.ok(boost.orderedIds.includes(baseIds[0]) && boost.orderedIds[0] !== undefined)

  const off = EC.planChain({ query: q, points, edges: [], baseIds, limit: 6, mode: 'boost', env: { C2_CHAIN: '0', C2_CHAIN_MODE: 'boost' } })
  assert.equal(off.enabled, false)
  assert.deepEqual(off.orderedIds, baseIds, 'C2_CHAIN=0 完全回退')

  // 非多跳问型：即使 boost 也不动
  const plain = EC.planChain({ query: '他养的猫叫什么', points, edges: [], baseIds, limit: 6, mode: 'boost', env: { C2_CHAIN: '1' } })
  assert.equal(plain.enabled, false)
  assert.deepEqual(plain.orderedIds, baseIds)

  // 跨海：只吃传入的 points，别的海 id 不在其中
  const other = EC.planChain({ query: q, points: points.slice(0, 3), edges: [], baseIds: [1, 2, 3], limit: 6, mode: 'safe', env: { C2_CHAIN: '1' } })
  assert.ok(other.orderedIds.every((id) => [1, 2, 3].includes(id)), '不越出入参卡')
})

/* ---------------- 3. 真实 memory_search 集成 ---------------- */
const cards = [
  ['他姐姐陈岚在临江开书店', '他姐姐叫陈岚，在临江开了一家书店。', ['陈岚', '姐姐', '临江']],
  ['周野在临江开云栖书店', '周野在临江开了一家云栖书店。', ['周野', '云栖书店', '临江']],
  ['云栖书店在梧桐路18号', '云栖书店在临江梧桐路 18 号，门口有棵大银杏。', ['云栖书店', '梧桐路']],
  ['周野是他的合伙人', '周野是他多年的合伙人，两个人一起做青柚。', ['周野', '合伙人', '青柚']],
  ['他养了一只橘猫叫年糕', '他养了一只橘猫，叫年糕，今年三岁。', ['年糕', '猫']],
  ['他真名叫陈默', '他说「我叫陈默」，这是他亲口告诉我的真名。', ['陈默', '真名']],
  ['他在青柚做产品经理', '他在青柚做产品经理，主要盯青柚记账 App。', ['青柚', '产品经理']],
  ['他在做青柚记账 App', '他在做青柚记账 App，已经做到 2.0。', ['青柚记账']],
  ['他改住青岚了', '他改住青岚了，上个月刚搬过去。', ['青岚', '住处']],
  ['他每天早上一杯冰美式', '他每天早上一杯冰美式，不加糖。', ['冰美式', '咖啡']],
  ['他平时喜欢听民谣', '他喜欢听民谣，尤其是宋冬野那种。', ['民谣']],
  ['他每周三晚上打羽毛球', '他每周三晚上打羽毛球，雷打不动。', ['羽毛球']],
]
const ids = []
for (const [title, text, entities] of cards) {
  const before = (await import('../lib/store.js')).readSea('ch')
  const old = new Set(((before && before.points) || []).map((p) => Number(p.id)))
  const r = await T.addTool.execute({ sea: 'ch', title, text, kind: 'fact', entity: entities, category: ['事实'], imp: 0.6 }, EXEC)
  const after = (await import('../lib/store.js')).readSea('ch')
  const found = ((after && after.points) || []).find((p) => !old.has(Number(p.id)))
  if (!r || !r.ok || !found) throw new Error('建卡失败：' + title + ' ' + JSON.stringify(r))
  ids.push(Number(found.id))
}
// 补 born（同一天），让实体/同日口径可控
{
  const f = join(root, 'seas', 'ch', 'data.json')
  if (existsSync(f)) {
    const d = JSON.parse(readFileSync(f, 'utf8'))
    for (const p of d.points || []) { p.born = NOW; p.bornEstimated = false; p.lastSeen = NOW }
    const { writeFileSync } = await import('node:fs')
    writeFileSync(f, JSON.stringify(d), 'utf8')
  }
}
// 别海放一张同样关键词的卡，验证不跨海
await T.addTool.execute({ sea: 'other', title: '别海姐姐书店', text: '别海的周野在临江开了另一家书店。', kind: 'fact', entity: ['周野', '临江'], category: ['事实'] }, EXEC)

// 英文海（H18）：LoCoMo 风格：会话卡、entity 只有说话人（泛实体）→ 走正文抽词+稀疏词关联
const enCards = [
  ['[locomo en1 s1] 2023-05-01 10:00', '[session_1 | 2023-05-01]\nCaroline: I went to the pottery class and painted a landscape with Melanie.\nMelanie: We both painted a landscape; the pottery studio was lovely.', ['Caroline', 'Melanie']],
  ['[locomo en1 s2] 2023-05-08 10:00', '[session_2 | 2023-05-08]\nCaroline: My relationship status changed after the pottery class; Melanie knows.\nMelanie: I booked a camping trip to the national park.', ['Caroline', 'Melanie']],
  ['[locomo en1 s3] 2023-05-15 10:00', '[session_3 | 2023-05-15]\nMelanie: I painted a sunset with watercolors; painting keeps me calm.\nCaroline: The LGBTQ community center is putting on a talent show.', ['Caroline', 'Melanie']],
  ['[locomo en1 s4] 2023-05-22 10:00', '[session_4 | 2023-05-22]\nCaroline: I researched pottery and landscape painting for my pottery course.\nMelanie: I camped near the river with the camping club.', ['Caroline', 'Melanie']],
  ['[locomo en1 s5] 2023-06-01 10:00', '[session_5 | 2023-06-01]\nMelanie: My daughter has a pottery birthday party; we painted mugs.\nCaroline: I visited the national park and painted a landscape.', ['Caroline', 'Melanie']],
  ['[locomo en1 s6] 2023-06-08 10:00', '[session_6 | 2023-06-08]\nMelanie: The pottery studio offers a landscape painting class.\nCaroline: I plan to join the LGBTQ support group at the community center.', ['Caroline', 'Melanie']],
  ['[locomo en1 s7] 2023-06-15 10:00', '[session_7 | 2023-06-15]\nCaroline: My pottery teacher praised the landscape; Melanie laughed.\nMelanie: I went camping with friends near the lake.', ['Caroline', 'Melanie']],
  ['[locomo en1 s8] 2023-06-22 10:00', '[session_8 | 2023-06-22]\nMelanie: I painted a landscape for the pottery studio sale.\nCaroline: I run a pottery workshop for the LGBTQ community.', ['Caroline', 'Melanie']],
  ['[locomo en1 s9] 2023-07-01 10:00', '[session_9 | 2023-07-01]\nCaroline: I went camping with Melanie and painted a landscape.\nMelanie: The national park camping trip was memorable.', ['Caroline', 'Melanie']],
  ['[locomo en1 s10] 2023-07-08 10:00', '[session_10 | 2023-07-08]\nCaroline: I taught pottery to kids and painted a landscape mural.\nMelanie: I support Caroline at the talent show.', ['Caroline', 'Melanie']],
  ['[locomo en1 s11] 2023-07-15 10:00', '[session_11 | 2023-07-15]\nMelanie: I researched landscape painting for the pottery class.\nCaroline: I camped by the lake and painted a landscape.', ['Caroline', 'Melanie']],
  ['[locomo en1 s12] 2023-07-22 10:00', '[session_12 | 2023-07-22]\nCaroline: My landlord fixed the pottery studio roof.\nMelanie: I painted a landscape of the lake.', ['Caroline', 'Melanie']],
]
const enIds = []
for (const [title, text, entities] of enCards) {
  const store = await import('../lib/store.js')
  const before = (store.readSea('en') || { points: [] }).points || []
  const old = new Set(before.map((p) => Number(p.id)))
  const r = await T.addTool.execute({ sea: 'en', title, text, kind: 'fact', entity: entities, category: ['事实'], imp: 0.5 }, EXEC)
  const after = (store.readSea('en') || { points: [] }).points || []
  const found = after.find((p) => !old.has(Number(p.id)))
  if (!r || !r.ok || !found) throw new Error('英文建卡失败：' + title + ' ' + JSON.stringify(r))
  enIds.push(Number(found.id))
}

const freshHeart = () => ({ energy: 0.99, fatigue: 0, updated: Date.now(), mood: 'calm', moodStrength: 0.3, moodSince: Date.now(), mix: {}, mixAt: Date.now(), grudge: 0, moodText: '平静', dims: {}, damp: 0.45 })
const search = async (query, limit = 6) => {
  try { mood.writeHeart(freshHeart(), { sea: 'ch', root }); mood.writeHeart(freshHeart()) } catch {}
  const r = await T.searchTool.execute({ query, sea: 'ch', limit, review: false }, EXEC)
  const log = String((r && r.log) || '')
  const top = [...log.matchAll(/· #(\d+)/g)].map((m) => Number(m[1]))
  return { log, top, r }
}
const searchIn = async (sea, query, limit = 10) => {
  try { mood.writeHeart(freshHeart(), { sea, root }); mood.writeHeart(freshHeart()) } catch {}
  const r = await T.searchTool.execute({ query, sea, limit, review: false }, EXEC)
  const log = String((r && r.log) || '')
  const top = [...log.matchAll(/· #(\d+)/g)].map((m) => Number(m[1]))
  return { log, top, r }
}
// 日志里的「检索记录号 …」每次不同（logId 唯一），比较内容时剔掉；其余必须逐字一致。
const normLog = (log) => String(log || '').replace(/（检索记录号[^）]*）/g, '（检索记录号 <id>）')
// 英文集里同一问句连查两次会改 lastSeen/被想起次数（「连着/最近」那行会变）；比较卡行（展示内容）更准。
const cardLines = (log) => String(log || '').split('\n').filter((l) => l.startsWith('· #')).join('\n')
const setEnv = (mode, chain = '1') => {
  if (mode === null) { delete process.env.C2_CHAIN_MODE; delete process.env.C2_CHAIN }
  else { process.env.C2_CHAIN = chain; process.env.C2_CHAIN_MODE = mode }
}
const auditHas = (tag) => {
  for (const name of ['consciousness-audit.log', 'consciousness-audit.jsonl']) {
    const f = join(home, '.dsh', name)
    if (existsSync(f) && readFileSync(f, 'utf8').includes('"' + tag + '"')) return true
  }
  return false
}

test('集成：C2_CHAIN=0 与默认 shadow 逐字一致；shadow 只记审计', async () => {
  setEnv(null, '0')
  const baseR = await search('他姐姐开的书店叫什么', 6)
  setEnv('shadow')
  const shR = await search('他姐姐开的书店叫什么', 6)
  assert.ok(baseR.top.length >= 3, '基线要有结果：' + baseR.log.slice(0, 120))
  assert.deepEqual(shR.top, baseR.top, 'shadow 不得改展示')
  assert.equal(normLog(shR.log), normLog(baseR.log), 'shadow 日志应逐字一致（除 logId）')
  assert.ok(auditHas('chain-shadow'), 'shadow 应写 chain-shadow 审计')
  setEnv(null)
})

test('集成：safe 保 top5 原样、只补空位/6–10；链卡是补充不改主答', async () => {
  setEnv(null, '0')
  const baseL = await search('他姐姐开的书店叫什么', 10)
  setEnv('safe')
  const safeL = await search('他姐姐开的书店叫什么', 10)
  assert.ok(baseL.top.length >= 3, '基线要有结果')
  // safe 的硬约束：base 已展示的 top5 前缀原样保留；base 不足 5 条时只往后补空位（不挤、不换序）。
  const keepN = Math.min(5, baseL.top.length)
  assert.deepEqual(safeL.top.slice(0, keepN), baseL.top.slice(0, keepN), 'safe 不得动 base top5 前缀')
  if (baseL.top.length < 5) assert.ok(safeL.top.length >= baseL.top.length, 'base 不足 5 条时应补齐/不减少')
  for (const id of baseL.top.slice(0, 5)) assert.ok(safeL.top.includes(id), 'base top5 的卡不得被挤掉：#' + id)
  assert.ok(safeL.top.length <= 10, '不超 limit')
  assert.equal(new Set(safeL.top).size, safeL.top.length, '不重复卡')
  // 别海卡绝不出现
  assert.ok(!safeL.log.includes('别海姐姐书店'), '不得跨海')
  for (const id of safeL.top) assert.ok(ids.includes(id), '链卡必须来自本海')
  // 追加的链卡带「证据链」理由
  const extra = safeL.top.filter((id) => !baseL.top.includes(id))
  if (extra.length) {
    for (const id of extra) {
      const line = safeL.log.split('\n').find((l) => l.startsWith('· #' + id + ' '))
      assert.ok(line && line.includes('证据链'), '链卡应标证据链：' + line)
    }
  }
  // 非多跳问句：safe 也不能碰
  setEnv(null, '0')
  const b2 = await search('他养的猫叫什么', 6)
  setEnv('safe')
  const s2 = await search('他养的猫叫什么', 6)
  assert.deepEqual(s2.top, b2.top, '非多跳问句 safe 不应改展示')
  setEnv(null)
})

test('集成：boost 仅实验档；C2_CHAIN=0 回退；boost 不改答法字段', async () => {
  setEnv(null, '0')
  const baseL = await search('他姐姐开的书店叫什么', 6)
  setEnv('boost')
  const boostL = await search('他姐姐开的书店叫什么', 6)
  assert.ok(boostL.top.length >= 3)
  assert.ok(boostL.top.every((id) => ids.includes(id)), 'boost 卡来自本海')
  // 答法不能因为补链卡被改（_ap 在链之前按 scored 算好）
  assert.equal(String(boostL.r.ap || ''), String(baseL.r.ap || ''), 'boost 不应改 ap')
  assert.equal(String(boostL.r.apWhy || ''), String(baseL.r.apWhy || ''), 'boost 不应改 apWhy')
  setEnv(null, '0')
  const offL = await search('他姐姐开的书店叫什么', 6)
  assert.deepEqual(offL.top, baseL.top, 'C2_CHAIN=0 回退后与基线一致')
  assert.equal(normLog(offL.log), normLog(baseL.log), 'C2_CHAIN=0 回退后日志逐字一致（除 logId）')
  setEnv(null)
})

test('开关：chainConfig 默认 shadow；C2_CHAIN=0 off；兼容评测旁路 E3_*', () => {
  assert.equal(EC.chainConfig({}).mode, 'shadow')
  assert.equal(EC.chainConfig({ C2_CHAIN: '0', C2_CHAIN_MODE: 'safe' }).enabled, false)
  assert.equal(EC.chainConfig({ C2_CHAIN: '1', C2_CHAIN_MODE: 'safe' }).mode, 'safe')
  assert.equal(EC.chainConfig({ C2_CHAIN: '1', C2_CHAIN_MODE: 'bogus' }).mode, 'shadow')
  assert.equal(EC.chainConfig({ E3_CHAIN_MODE: 'safe' }).mode, 'safe')
  assert.equal(EC.chainConfig({ C2_CHAIN: '1', C2_CHAIN_MODE: 'safe', E3_CHAIN_MODE: 'boost' }).mode, 'safe')
})

test('英文问型路由：多跳/推断/时间/偏好/单跳 + 防误触发', () => {
  assert.equal(classifyQuery('What subject have Caroline and Melanie both painted?').type, 'multi-hop-relational')
  assert.equal(classifyQuery("What is Caroline's relationship status?").type, 'multi-hop-relational')
  assert.equal(classifyQuery('Would Melanie likely enjoy the song "The Four Seasons" by Vivaldi?').type, 'multi-hop-relational')
  assert.equal(classifyQuery('What personality traits might Melanie say Caroline has?').type, 'multi-hop-relational')
  assert.equal(classifyQuery('How many children does Melanie have?').type, 'multi-hop-relational')
  assert.equal(classifyQuery('What are some changes Caroline has faced during her transition journey?').type, 'multi-hop-relational')
  assert.equal(classifyQuery('What does Jon\'s dance studio offer?').type, 'multi-hop-relational')
  assert.equal(classifyQuery('When did Caroline give a speech at a school?').type, 'temporal')
  assert.equal(classifyQuery('How many days had passed between the Hindu festival and the Sunday mass?').type, 'temporal')
  assert.equal(classifyQuery('Can you suggest some accessories that would complement my current photography setup?').type, 'preference-profile')
  assert.equal(classifyQuery('What was my previous frequent flyer status on United Airlines?').type, 'change-old')
  assert.equal(classifyQuery('I was going through our previous conversation; could you remind me of the deli?').type, 'meta')
  assert.equal(classifyQuery('What book am I currently reading?').type, 'change-old')
  assert.equal(classifyQuery('他姐姐开的书店叫什么').type, 'multi-hop-relational', '中文规则不回退')
  assert.equal(classifyQuery('他养的猫叫什么').type, 'single-fact')
})

test('英文安全档：真实 memory_search 下英文多跳触发；off=shadow 逐字一致；safe 保 top5 前缀、只补位；回退一致', async () => {
  const Q = 'What subject have Caroline and Melanie both painted?'
  setEnv(null, '0')
  const off = await searchIn('en', Q, 10)
  assert.ok(off.top.length >= 3, '英文基线应有结果：' + off.log.slice(0, 120))
  setEnv('shadow')
  const sh = await searchIn('en', Q, 10)
  assert.deepEqual(sh.top, off.top, '英文 shadow 不得改展示')
  assert.equal(cardLines(sh.log), cardLines(off.log), '英文 shadow 卡行应逐字一致')
  // 审计里应有英文 chain-shadow（证明英文路由触发）
  let auditTxt = ''
  for (const name of ['consciousness-audit.log', 'consciousness-audit.jsonl']) {
    const f = join(home, '.dsh', name)
    if (existsSync(f)) auditTxt += readFileSync(f, 'utf8')
  }
  assert.ok(auditTxt.includes('chain-shadow'), '应写 chain-shadow 审计')
  // H216（R-P0-06）：audit 默认把 q 最小化成 qh（短哈希）+ qLen；测试认原文或哈希任一，证明问了这句
  const _chainLine = auditTxt.split(/\r?\n/).find((l) => l.includes('chain-shadow') && (l.includes('What subject have Caroline and Melanie') || /"qh":"[0-9a-f]{12}"/.test(l)))
  assert.ok(_chainLine, '英文多跳应触发链（审计带问句原文或 qh 哈希）')
  setEnv('safe')
  const sf = await searchIn('en', Q, 10)
  const keepN = Math.min(5, off.top.length)
  assert.deepEqual(sf.top.slice(0, keepN), off.top.slice(0, keepN), '英文 safe 不得动 base top5 前缀')
  assert.ok(sf.top.length <= 10, '不超 limit')
  assert.equal(new Set(sf.top).size, sf.top.length, '不重复')
  for (const id of sf.top) assert.ok(enIds.includes(id), '英文链卡必须来自英文本海')
  const extra = sf.top.filter((id) => !off.top.includes(id))
  for (const id of extra) {
    const line = sf.log.split('\n').find((l) => l.startsWith('· #' + id + ' '))
    assert.ok(line && line.includes('证据链'), '英文链卡应标证据链：' + line)
  }
  setEnv(null, '0')
  const off2 = await searchIn('en', Q, 10)
  assert.deepEqual(off2.top, off.top, 'C2_CHAIN=0 回退后与英文基线一致')
  assert.equal(cardLines(off2.log), cardLines(off.log), 'C2_CHAIN=0 回退后卡行逐字一致')
  setEnv(null)
})
