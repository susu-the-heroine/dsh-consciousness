#!/usr/bin/env node
/**
 * R-P1-09 回归：语义有向边（causes/next/fulfills/abandons/supersedes/contradicts）+ why/later/promise/stance 沿链路由。
 * 覆盖：规则正/负例、意图分类、预算（≤2 链/≤3 卡/≤250 token）、shadow/off 回退、
 *       写时 shadow 不落库 / on 才落 edges、memory_search 独立链栏（含早返回路径）、开放承诺不推断失信。
 * 隔离：临时 HOME + 临时 CONSCIOUSNESS_HOME；不碰 live。
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const base = mkdtempSync(join(tmpdir(), 'rp109-sem-'))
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
  C2_CHAIN: '0', C2_CHAIN_MODE: 'shadow', C2_SEMANTIC_EDGES: 'shadow',
}
for (const k of Object.keys(env)) { prev[k] = process.env[k]; process.env[k] = env[k] }
for (const k of ['C2_CHAIN', 'C2_CHAIN_MODE', 'C2_SEMANTIC_EDGES', 'E3_CHAIN', 'E3_CHAIN_MODE', 'E3_SEMANTIC_EDGES']) prev[k] = process.env[k]
const setEnv = (o) => { for (const k of Object.keys(o)) process.env[k] = o[k] }

const SE = await import('../lib/semantic-edges.js')
const T = await import('../lib/tools.js')
const rootPaths = await import('../lib/fusion-root.js')
const store = await import('../lib/store.js')
import('node:fs') // keep fs import tree for cleanup
const { after } = await import('node:test')
after(() => {
  for (const k of Object.keys(env)) { if (prev[k] === undefined) delete process.env[k]; else process.env[k] = prev[k] }
  try { rmSync(base, { recursive: true, force: true }) } catch {}
})

const C = (id, title, text, entities, extra = {}) => ({
  id, title, text, entities, kind: 'fact', category: ['事实'],
  born: Date.parse('2026-12-01T10:00:00+08:00'), bornEstimated: false, ...extra,
})
const pairKey = (a, b) => { const A = Number(a), B = Number(b); return A < B ? A + ':' + B : B + ':' + A }
const genWith = (cards, type) => {
  const r = SE.generateSemanticEdges({ points: cards, edges: [] })
  return r.candidates.filter((e) => e.type === type)
}

/* ---------------- 1. 意图路由 ---------------- */
test('意图路由：why/later/promise/stance + 非链问句不误触发', () => {
  assert.equal(SE.classifyChainIntent('为什么后来不录 GMod 了？').intent, 'why')
  assert.equal(SE.classifyChainIntent('融资条款 15%/80% 后来改成什么了？').intent, 'later')
  assert.equal(SE.classifyChainIntent('他答应录四段素材，兑现了吗？').intent, 'promise')
  assert.equal(SE.classifyChainIntent('融资条款现在是什么口径？').intent, 'stance')
  assert.equal(SE.classifyChainIntent('你以前不是说要站在巨人的肩膀上吗？现在呢？').intent, 'stance')
  assert.equal(SE.classifyChainIntent('他养的猫叫什么').intent, '')
  assert.equal(SE.classifyChainIntent('今天天气怎么样').intent, '')
})

/* ---------------- 2. 规则正/负例 ---------------- */
test('causes：事件名+对象+因果句+指代才连；卡内自述/只共享主题不连', () => {
  const a = C(1, '「青柠计划」封面第一版被否', '2026-12-01 青柠计划的封面第一版被否，他嫌太花。', ['青柠计划', '封面'])
  const b = C(2, '「青柠计划」因为封面被否改定手绘版', '2026-12-03 因为上次青柠计划的封面被否，他直接改定手绘封面。', ['青柠计划', '封面', '手绘版'])
  assert.equal(genWith([a, b], 'causes').length, 1, '正例应连')
  const a2 = C(3, '「松果计费」价格初版', '2026-12-01 松果计费的价格初版先放着。', ['松果计费', '价格'])
  const b2 = C(4, '「松果计费」因为自己手慢返工', '2026-12-03 因为自己手慢，松果计费的价格初版返工了，跟别人无关。', ['松果计费', '价格'])
  assert.equal(genWith([a2, b2], 'causes').length, 0, '卡内自述（无指代）不应连')
  const bad = C(5, '「银杏海报」主视觉定手绘版', '2026-12-03 银杏海报的主视觉也定手绘版。', ['银杏海报', '主视觉', '手绘版'])
  assert.equal(genWith([a, bad], 'causes').length, 0, '只共享“手绘版”不算因果')
})

test('next：同事件+相邻阶段才连；同天/无阶段信号/不同事件不连', () => {
  const a = C(1, '「雾港地图」关卡初稿', '2026-12-01 雾港地图的关卡先出了一版初稿。', ['雾港地图', '关卡'])
  const b = C(2, '「雾港地图」第二版：重排关卡', '2026-12-04 后来雾港地图的关卡进了第二版，重排过关卡。', ['雾港地图', '关卡', '第二版'])
  const nx = genWith([a, b], 'next')
  assert.equal(nx.length, 1, '同事件相邻阶段应连')
  assert.equal(nx[0].from, 1); assert.equal(nx[0].to, 2)
  const sameDay = C(3, '「雾港地图」另一版', '2026-12-01 后来又看了另一版雾港地图关卡。', ['雾港地图', '关卡'])
  assert.equal(genWith([a, sameDay], 'next').length, 0, '同天不连')
  const noCue = C(4, '「雾港地图」关卡备份', '2026-12-04 雾港地图的关卡做了备份。', ['雾港地图', '关卡'])
  assert.equal(genWith([a, noCue], 'next').length, 0, '晚卡无阶段信号不连')
  // 不同事件只共享一个对象词（手绘版）→ 不连；共享两个对象词是已知难点（见评测 P075 的 1 个假阳）。
  const otherEv = C(5, '「青柠计划」第二版改手绘版', '2026-12-04 后来青柠计划的第二版也改手绘版。', ['青柠计划', '手绘版'])
  const a2 = C(6, '「银杏海报」主视觉定手绘版', '2026-12-01 银杏海报的主视觉定手绘版。', ['银杏海报', '主视觉', '手绘版'])
  assert.equal(genWith([a2, otherEv], 'next').length, 0, '不同事件专名不连')
  // P075 型硬负：不同事件专名，但共享两个对象词（主视觉+手绘版）→ 也不能连
  const evB = C(7, '「霜叶活动」主视觉也改手绘版', '2026-12-03 后来霜叶活动的主视觉也改手绘版。', ['霜叶活动', '主视觉', '手绘版'])
  assert.equal(genWith([a2, evB], 'next').length, 0, '不同事件共享对象/版本也不连（P075）')
})

test('fulfills/abandons：承诺→兑现/作罢；计划态/对象不同不连', () => {
  const p = C(1, '他答应：青柠计划四段封面录完', '他答應：「青柠计划 的四段封面 录完四段封面」。', ['青柠计划', '四段封面'], { kind: 'promise', promiseWho: 'he', promiseWhat: '青柠计划 的四段封面 录完四段封面', promiseStatus: 'done', promiseMadeAt: Date.parse('2026-12-01T10:00:00+08:00'), born: Date.parse('2026-12-01T10:00:00+08:00'), open: false })
  const o = C(2, '青柠计划：录完了四段封面', '2026-12-04 青柠计划这边录完了四段封面，四段封面都齐了。', ['青柠计划', '四段封面', '完成'])
  assert.equal(genWith([p, o], 'fulfills').length, 1, '正文完成态+对象重合应连')
  const plan = C(3, '青柠计划：准备录四段封面', '2026-12-04 青柠计划四段封面准备开录，还没动。', ['青柠计划', '四段封面'])
  const p2 = { ...p, id: 4, promiseStatus: 'open', open: true }
  assert.equal(genWith([p2, plan], 'fulfills').length, 0, '计划态不算兑现')
  const wrongObj = C(5, '青柠计划：片尾录完了', '2026-12-04 青柠计划的片尾录完了。', ['青柠计划', '片尾'])
  assert.equal(genWith([p2, wrongObj], 'fulfills').length, 0, '对象不同不算兑现')
  const pf = C(6, '他答应：风铃菜单二级菜单不做', '他答應：「风铃菜单 的二级菜单 不做二级菜单了」。', ['风铃菜单', '二级菜单'], { kind: 'promise', promiseWho: 'he', promiseWhat: '风铃菜单 的二级菜单 不做二级菜单了', promiseStatus: 'forget', promiseMadeAt: Date.parse('2026-12-01T10:00:00+08:00'), born: Date.parse('2026-12-01T10:00:00+08:00'), open: false })
  const of = C(7, '风铃菜单：二级菜单不做了', '2026-12-04 风铃菜单这边二级菜单不做了；原来那条约定也标成作罢了。', ['风铃菜单', '二级菜单', '作废'])
  assert.equal(genWith([pf, of], 'abandons').length, 1, '作罢线索+约定应连')
  const noCue = C(8, '风铃菜单：二级菜单进度', '2026-12-04 风铃菜单二级菜单还在排队。', ['风铃菜单', '二级菜单'])
  assert.equal(genWith([pf, noCue], 'abandons').length, 0, '无作罢线索不连')
})

test('supersedes/contradicts：改口/更正才旧→新；两说未定才 contradicts', () => {
  const old = C(1, '融资条款口径：15%/80%', '2026-12-16 融资条款口径：100 万、15%、创始人 80%。', ['融资条款', '15%', '80%'], { factKey: 'project.funding_terms', born: Date.parse('2026-12-16T10:00:00+08:00') })
  const nw = C(2, '融资条款定稿（新口径）：10%/85%', '2026-12-26 他改口定稿：100 万、10%、投后 85%；旧口径 15%/80% 作废，以本条为准。', ['融资条款', '10%', '85%'], { factKey: 'project.funding_terms', supersedes: [1], born: Date.parse('2026-12-26T10:00:00+08:00') })
  assert.equal(genWith([old, nw], 'supersedes').length, 1, '字段/同键改口应连旧→新')
  const oldT = C(3, '他骂我一顿，是为了测这条线', '2026-12-01 凌晨他骂我，是为了测这条线。', ['测试', '骂人'], { born: Date.parse('2026-12-01T10:00:00+08:00') })
  const newT = C(4, '更正：那不是测试，他是真火', '2026-12-02 更正 #3：不是专门来测这条线，是他真火了。', ['真火', '骂人'], { born: Date.parse('2026-12-02T10:00:00+08:00'), conflictWith: [{ id: 3, why: '测试 vs 真火' }] })
  assert.equal(genWith([oldT, newT], 'supersedes').length, 1, '显式更正应连 supersedes')
  // 同一事实两说、无更正 → contradicts 而非 supersedes（conflictWith 双向）
  const t1 = C(5, '当天说法一：只是测试', '2026-12-01 那天他发火，朋友说只是测试。', ['发火', '测试'], { conflictWith: [{ id: 6, why: '测试 vs 真火' }] })
  const t2 = C(6, '当天说法二：是真火', '2026-12-01 那天他发火，另一个人说不是测试，是真火。', ['发火', '真火'], { conflictWith: [{ id: 5, why: '测试 vs 真火' }] })
  const cs = genWith([t1, t2], 'contradicts')
  assert.equal(cs.length, 1, '两说未定应连 contradicts')
  assert.equal(genWith([t1, t2], 'supersedes').length, 0, '无更正线索不连 supersedes')
  // 限定/补充（真名 vs 称呼）不连 supersedes
  const n1 = C(7, '他告诉我真名：苏圣杰', '2026-12-12 他说「我叫苏圣杰」，把真名给了我。', ['真名', '苏圣杰'])
  const n2 = C(8, '他让我叫他苏苏侠', '2026-12-12 他纠正我：别叫他真名，叫他苏苏侠就好。真名他告诉过我，但那是对外署名用的。', ['苏苏侠', '真名'])
  assert.equal(genWith([n1, n2], 'supersedes').length, 0, '称呼限定不是旧新替代')
  // #1121→#1186 型：新卡引号「pro 停、key 撤」，旧卡写「停 pro、撤 key」；按引号关键词组桥 + 事件序补边
  const pOld = C(9, 'H62 打脸怪模型：pro=flash 82.5%；停 pro、先审 gold', '2026-12-29 02:1x H62 之后停 pro、撤 key。', ['pro', 'flash', 'H62', 'key'], { born: Date.parse('2026-12-29T02:15:00+08:00'), learnedAt: Date.parse('2026-12-29T02:15:00+08:00') })
  const pNew = C(10, '他纠正：日常研究用 Pro，不是全 Flash', '2026-12-29 晚 苏苏侠纠正我：三守恒、Lean 都是 Pro 那档啃出来的。H62 的“pro 停、key 撤”只是那条 reader 评测停了 Pro，不是他日常不用 Pro。', ['三守恒', 'Lean'], { born: Date.parse('2026-12-29T20:00:00+08:00'), learnedAt: Date.parse('2026-12-29T20:00:00+08:00') })
  assert.equal(genWith([pOld, pNew], 'supersedes').length, 1, '引号关键词组桥应补上 #1121→#1186 型改口')
  const pOld2 = C(11, '授权用 pro 做 reader（仅 reader；判官仍 flash）', '2026-12-29 凌晨 授权 deepseek-v4-pro 做 reader；仅 reader，判官仍 flash。', ['pro', 'reader', 'H62'], { born: Date.parse('2026-12-29T01:00:00+08:00'), learnedAt: Date.parse('2026-12-29T01:00:00+08:00') })
  assert.equal(genWith([pOld2, pNew], 'supersedes').length, 0, '旧卡只有 pro 没有 key，不应误连（#1119）')
})

/* ---------------- 3. 沿链预算 / shadow / off ---------------- */
test('沿链块：≤2 链/≤3 卡/≤250 token；off 不回退；shadow 只算不改 log；开放承诺报还挂着', () => {
  const pts = [
    C(101, '他答应录四段素材', '录四段素材，C 段最难。', ['四段素材'], { kind: 'promise', promiseWho: 'he', promiseWhat: '录四段素材', promiseStatus: 'forget', resolvedBy: 102, promiseMadeAt: Date.parse('2026-11-07T10:00:00+08:00'), born: Date.parse('2026-11-07T10:00:00+08:00') }),
    C(102, '改拍识海，四段素材作废', '2026-11-12 后来改拍识海，四段素材那条路作废了。', ['识海', '四段素材'], { born: Date.parse('2026-11-12T10:00:00+08:00') }),
    C(103, '他答应本地部署', '成了之后把大肥鱼本地部署。', ['本地部署', '大肥鱼'], { kind: 'promise', promiseWho: 'he', promiseWhat: '本地部署', promiseStatus: 'open', promiseMadeAt: Date.parse('2026-12-07T10:00:00+08:00'), born: Date.parse('2026-12-07T10:00:00+08:00'), open: true }),
    C(104, '融资条款旧口径 15%', '2026-12-16 融资条款 15%/80%。', ['融资条款', '15%'], { factKey: 'f.funding', born: Date.parse('2026-12-16T10:00:00+08:00') }),
    C(105, '融资条款新口径 10%', '2026-12-26 改口：融资条款 10%/85%，旧口径作废。', ['融资条款', '10%'], { factKey: 'f.funding', supersedes: [104], born: Date.parse('2026-12-26T10:00:00+08:00') }),
  ]
  const edges = []
  SE.applySemanticEdges({ edges }, SE.generateSemanticEdges({ points: pts, edges: [] }).candidates.filter((e) => !e.existingEquivalent))
  const pktP = SE.planSemanticChain({ query: '他答应录四段素材，后来兑现了吗？', points: pts, edges, baseIds: [102, 101], mode: 'safe', env: { C2_CHAIN: '1', C2_CHAIN_MODE: 'safe' } })
  assert.equal(pktP.intent, 'promise')
  assert.ok(pktP.block.includes('【沿链找到的】'))
  assert.ok(pktP.block.includes('作废'))
  assert.ok(pktP.tokens <= 250 && pktP.cards.length <= 3 && pktP.chains.length <= 2, JSON.stringify({ tok: pktP.tokens, cards: pktP.cards, chains: pktP.chains.length }))
  assert.equal(SE.estimateTokens(pktP.block), pktP.tokens, 'token 口径=ceil(chars/2)')
  const pktO = SE.planSemanticChain({ query: '他答应本地部署的事兑现了吗？', points: pts, edges, baseIds: [103], mode: 'safe', env: { C2_CHAIN: '1', C2_CHAIN_MODE: 'safe' } })
  assert.ok(pktO.block.includes('还挂着') && !/失信/.test(pktO.block), '开放承诺只报还挂着，不推断失信')
  const pktS = SE.planSemanticChain({ query: '融资条款现在是什么口径？', points: pts, edges, baseIds: [105, 104], mode: 'safe', env: { C2_CHAIN: '1', C2_CHAIN_MODE: 'safe' } })
  assert.equal(pktS.intent, 'stance'); assert.ok(pktS.block.includes('旧→新'))
  const off = SE.planSemanticChain({ query: '融资条款现在是什么口径？', points: pts, edges, baseIds: [105, 104], mode: 'safe', env: { C2_CHAIN: '0', C2_CHAIN_MODE: 'safe' } })
  assert.equal(off.enabled, false); assert.equal(off.block, ''); assert.deepEqual(off.cards, [])
  const shadow = SE.planSemanticChain({ query: '融资条款现在是什么口径？', points: pts, edges, baseIds: [105, 104], mode: 'shadow', env: { C2_CHAIN: '1', C2_CHAIN_MODE: 'shadow' } })
  assert.equal(shadow.enabled, true); assert.ok(shadow.block.includes('【沿链找到的】'), 'shadow 也计算（给审计/评测看）')
})

test('锚选择：短语重合把「测这条线」锚到更正卡，不被「那条线」拖走（Q066）', () => {
  const pts = [
    C(201, '他答应录四段素材', '录四段素材，C 段最难。', ['四段素材'], { kind: 'promise', promiseWho: 'he', promiseWhat: '录四段素材', promiseStatus: 'forget', resolvedBy: 202, supersededBy: 202, promiseMadeAt: Date.parse('2026-11-07T10:00:00+08:00'), born: Date.parse('2026-11-07T10:00:00+08:00') }),
    C(202, '改拍识海，四段素材作废', '2026-11-12 抖音那条线早改了，四段素材作废。', ['识海', '四段素材'], { born: Date.parse('2026-11-12T10:00:00+08:00') }),
    C(203, '他骂我一顿，是为了测这条线', '2026-12-01 凌晨他骂我，是为了测这条线。', ['测试', '骂人'], { born: Date.parse('2026-12-01T10:00:00+08:00') }),
    C(204, '更正：那不是测试，他是真火', '2026-12-02 更正 #203：不是专门来测这条线，是他真火了。', ['真火', '骂人'], { born: Date.parse('2026-12-02T10:00:00+08:00'), conflictWith: [{ id: 203, why: '测试 vs 真火' }] }),
  ]
  const edges = []
  SE.applySemanticEdges({ edges }, SE.generateSemanticEdges({ points: pts, edges: [] }).candidates.filter((e) => !e.existingEquivalent))
  const pkt = SE.planSemanticChain({ query: '你以前不是说他是在测这条线吗，现在呢？', points: pts, edges, baseIds: [202, 201, 203, 204], mode: 'safe', env: { C2_CHAIN: '1', C2_CHAIN_MODE: 'safe' } })
  assert.equal(pkt.intent, 'stance')
  assert.ok(pkt.chains.some((c) => c.path.includes('#203') && c.path.includes('#204')), '应链到 #203→#204：' + JSON.stringify(pkt.chains))
  assert.ok(!pkt.chains.some((c) => c.path.includes('#201') || c.path.includes('#202')), '不应被抖音线 #201→#202 拖走：' + JSON.stringify(pkt.chains))
})

/* ---------------- 4. memory_search 集成 + 写时 shadow/on ---------------- */
rootPaths.ensureLayout(root)
rootPaths.ensureSea(root, 'main', { name: '主', relationship: '' })
rootPaths.ensureSea(root, 'shadow', { name: '影子', relationship: '' })
const EXEC = { agent: { session: { header: { id: 'rp109-test' } } } }
const add = (sea, o) => T.addTool.execute({ sea, kind: 'fact', category: ['事实'], ...o }, EXEC)
const fresh = () => ({ energy: 0.99, fatigue: 0, updated: Date.now(), mood: 'calm', moodStrength: 0.3, moodSince: Date.now(), mix: {}, mixAt: Date.now(), grudge: 0, moodText: '平静', dims: {}, damp: 0.45 })
const search = async (sea, query) => {
  try { const m = await import('../lib/mood.js'); m.writeHeart(fresh(), { sea, root }); m.writeHeart(fresh()) } catch {}
  const r = await T.searchTool.execute({ query, sea, limit: 8, review: false }, EXEC)
  const log = String((r && r.log) || '')
  const cut = log.indexOf('【沿链找到的】')
  const main = cut >= 0 ? log.slice(0, cut) : log
  return { r, log, top: [...main.matchAll(/^· #(\d+)/gm)].map((m) => Number(m[1])).slice(0, 8) }
}

test('写时边：C2_SEMANTIC_EDGES=on 落 causes；shadow 只审计不写；search 链栏独立、C2_CHAIN=0 回退、shadow 不改展示', async () => {
  setEnv({ C2_SEMANTIC_EDGES: 'on', C2_CHAIN: '0' })
  const a = await add('main', { title: '「青柠计划」封面第一版被否', text: '2026-12-01 青柠计划的封面第一版被否，他嫌太花。', entity: ['青柠计划', '封面'], born: '2026-12-01' })
  const b = await add('main', { title: '「青柠计划」因为封面被否改定手绘版', text: '2026-12-03 因为上次青柠计划的封面被否，他直接改定手绘封面。', entity: ['青柠计划', '封面', '手绘版'], born: '2026-12-03' })
  assert.equal(a.ok, true, a.log); assert.equal(b.ok, true, b.log)
  let d = store.readSea('main')
  const aId = Number((d.points || []).find((p) => p.title === '「青柠计划」封面第一版被否')?.id)
  const bId = Number((d.points || []).find((p) => p.title === '「青柠计划」因为封面被否改定手绘版')?.id)
  assert.ok(aId > 0 && bId > 0, '应找到两张新卡')
  const causes = (d.edges || []).filter((e) => e.type === 'causes' && e.from === aId && e.to === bId)
  assert.equal(causes.length, 1, 'on 模式应落 causes：' + JSON.stringify((d.edges || []).filter((e) => e.type === 'causes')))
  assert.ok(causes[0].why && causes[0].source === 'rule' && Array.isArray(causes[0].evidence) && causes[0].evidence.length >= 2, '边要带 why/证据')

  // shadow：同结构另写一对，不应落 causes
  setEnv({ C2_SEMANTIC_EDGES: 'shadow' })
  const c = await add('shadow', { title: '「星砂面板」配色初版被否', text: '2026-12-01 星砂面板的配色初版被否。', entity: ['星砂面板', '配色'], born: '2026-12-01' })
  const e = await add('shadow', { title: '「星砂面板」因为配色被否改定深色版', text: '2026-12-03 因为上次星砂面板的配色被否，他改定深色版。', entity: ['星砂面板', '配色', '深色版'], born: '2026-12-03' })
  const sd = store.readSea('shadow')
  assert.equal((sd.edges || []).filter((x) => x.type === 'causes').length, 0, 'shadow 不写 causes')
  assert.equal(c.ok, true); assert.equal(e.ok, true)

  // 链栏：搜索 why 应出现独立一栏 + chain packet；C2_CHAIN=0 无链栏/无 chain
  setEnv({ C2_SEMANTIC_EDGES: 'on', C2_CHAIN: '0', C2_CHAIN_MODE: 'safe' })
  const off = await search('main', '为什么「青柠计划」的封面后来改定成手绘版了？')
  assert.ok(!off.log.includes('【沿链找到的】'), 'C2_CHAIN=0 不得出现链栏')
  assert.equal(off.r.chain, undefined, 'C2_CHAIN=0 不返回 chain')
  setEnv({ C2_CHAIN: '1', C2_CHAIN_MODE: 'shadow' })
  const sh = await search('main', '为什么「青柠计划」的封面后来改定成手绘版了？')
  assert.ok(sh.r.chain && sh.r.chain.intent === 'why', 'shadow 返回 chain packet')
  assert.ok(!sh.log.includes('【沿链找到的】'), 'shadow 不改展示（不拼链栏）')
  assert.deepEqual(sh.top.slice(0, 5), off.top.slice(0, 5), 'shadow 不改 base top5')
  setEnv({ C2_CHAIN: '1', C2_CHAIN_MODE: 'safe' })
  const on = await search('main', '为什么「青柠计划」的封面后来改定成手绘版了？')
  assert.ok(on.log.includes('【沿链找到的】'), 'safe 模式应拼独立链栏')
  assert.ok(on.r.chain && on.r.chain.tokens <= 250 && on.r.chain.cards.length <= 3 && on.r.chain.chains.length <= 2, '链栏预算')
  assert.ok(on.r.chain.cards.includes(aId), '链栏应带出原因卡 #' + aId + '：' + JSON.stringify(on.r.chain.cards))
  // 链栏不挤掉 base top5
  assert.deepEqual(on.top.slice(0, 5), off.top.slice(0, 5), 'safe 不得改 base top5')
  setEnv({ C2_CHAIN: '0', C2_CHAIN_MODE: 'shadow' })
})

/* ---------------- 9. 产品默认 safe + 显示护栏 ---------------- */
test('产品默认 safe：不设 C2_CHAIN_MODE 即展示；shadow 可退回；弱 supersedes/零主题锚/同旧卡多更正被护栏挡住', () => {
  const cfg = SE.semanticChainConfig({})
  assert.equal(cfg.mode, 'safe')
  assert.equal(cfg.show, true)
  assert.equal(cfg.guards, true)
  assert.equal(SE.semanticChainConfig({ C2_CHAIN_MODE: 'shadow' }).show, false)
  assert.equal(SE.semanticChainConfig({ C2_CHAIN_MODE: 'shadow' }).mode, 'shadow')
  assert.equal(SE.semanticChainConfig({ C2_CHAIN: '0' }).enabled, false)
  assert.equal(SE.semanticChainConfig({ C2_CHAIN_GUARD: '0' }).guards, false)
  // 时间问句不再被当成 stance
  assert.equal(SE.classifyChainIntent('现在几点').intent, '')
  assert.equal(SE.classifyChainIntent('现在几点了').intent, '')
  // 带主题的“现在定在几月”仍是 stance（Q071）
  assert.equal(SE.classifyChainIntent('灰鲸计划的排期现在定在几月？').intent, 'stance')

  const p201 = C(201, '三守恒的自查边界：能纠账，不能证理', '2026-12-12 中午他问三守恒能不能自己验证纠错。答案：能纠账不能证理；Lean 内核。', ['三守恒', 'Lean'], { born: Date.parse('2026-12-12T12:00:00+08:00') })
  const p202 = C(202, 'H62 打脸“怪模型”：pro=flash 82.5%；停 pro、先审 gold', '2026-12-29 02:1x H62 用 pro 跑 40 题 82.5%，与 flash verdict 相同；停 pro、撤 key。', ['pro', 'flash', 'H62'], { born: Date.parse('2026-12-29T02:10:00+08:00') })
  const p203 = C(203, '他纠正：日常研究用 Pro，不是全 Flash', '2026-12-29 晚，苏苏侠纠正我：三守恒、Lean、深度研究都是 Pro 啃出来的；H62 的“pro 停、key 撤”只是 reader 评测停了 Pro。', ['pro', 'flash', '三守恒', 'Lean', 'H62'], { born: Date.parse('2026-12-29T22:00:00+08:00') })
  const edges = [
    { type: 'supersedes', from: 201, to: 203, rule: 'correction-text', conf: 0.8, w: 0.88, orderBasis: 'event', why: '更正线索+共享三守恒/Lean' },
    { type: 'supersedes', from: 202, to: 203, rule: 'correction-text', conf: 0.8, w: 0.88, orderBasis: 'learned', why: '更正线索+共享 H62/pro' },
  ]
  const q = 'H62 停 pro 撤 key 那事后来怎么了？'
  const safe = SE.planSemanticChain({ query: q, points: [p201, p202, p203], edges, baseIds: [202, 203], mode: 'safe', env: { C2_CHAIN: '1', C2_CHAIN_MODE: 'safe' } })
  const paths = safe.chains.map((c) => c.path.join('>'))
  assert.ok(paths.includes('#202>#203'), '保留 #202→#203（H62 与更正是同一件事）：' + JSON.stringify(paths))
  assert.ok(!paths.some((p) => p.includes('#201')), '弱边 #201→#203 不展示：' + JSON.stringify(paths))
  assert.equal(safe.stats.guardHiddenSupersedes, 1)
  // 护栏关可复现旧行为（#201 那一版冒出来）
  const noguard = SE.planSemanticChain({ query: q, points: [p201, p202, p203], edges, baseIds: [202, 203], mode: 'safe', env: { C2_CHAIN: '1', C2_CHAIN_MODE: 'safe', C2_CHAIN_GUARD: '0' } })
  assert.ok(noguard.chains.some((c) => c.path.join('>').includes('#201')), '护栏关应能看到 #201→#203：' + JSON.stringify(noguard.chains.map((c) => c.path)))
  // S3：旧卡也得沾题——「还学 Lean 吗」不能把 H62/pro 的 #202→#203 当沿链答案；点名 H62/pro 时仍显示。
  const lean = SE.planSemanticChain({ query: '现在还学 Lean 吗？', points: [p201, p202, p203], edges, baseIds: [201, 202, 203], mode: 'safe', env: { C2_CHAIN: '1', C2_CHAIN_MODE: 'safe' } })
  assert.ok(!lean.chains.some((c) => c.path.join('>').includes('#202>#203')), 'S3 旧卡不沾题应挡住 #202→#203：' + JSON.stringify(lean.chains.map((c) => c.path)))
  assert.ok(lean.stats.guardDroppedOldTopic >= 1, '应记录 S3 丢弃')
  const leanNg = SE.planSemanticChain({ query: '现在还学 Lean 吗？', points: [p201, p202, p203], edges, baseIds: [201, 202, 203], mode: 'safe', env: { C2_CHAIN: '1', C2_CHAIN_MODE: 'safe', C2_CHAIN_GUARD: '0' } })
  assert.equal(leanNg.stats.guards, false, '护栏关时 guards=false（S3 不参与）')
  assert.equal(leanNg.stats.guardDroppedOldTopic || 0, 0, '护栏关时 S3 不丢链')

  // 同旧卡多更正版：只留事在最新（#1069 → #1089 12-27 / #1106 12-29，只显示 #1106）
  const p301 = C(301, '圆桌由他自己开，不该开就不硬凑', '2026-12-27 圆桌由他自己开，不该开就不硬凑。', ['圆桌'], { born: Date.parse('2026-12-27T10:00:00+08:00') })
  const p302 = C(302, '圆桌由大肥鱼自己判断开、不该开就不硬凑（更正 #1069）', '2026-12-27 更正圆桌由谁开。', ['圆桌'], { born: Date.parse('2026-12-27T10:05:00+08:00') })
  const p303 = C(303, '圆桌由大肥鱼自己判断开，不该开就不硬凑（规矩·写对版）', '2026-12-29 圆桌写对版。', ['圆桌'], { born: Date.parse('2026-12-29T10:00:00+08:00') })
  const e2 = [
    { type: 'supersedes', from: 301, to: 302, rule: 'correction-text', conf: 0.9, w: 0.88, orderBasis: 'event', why: '圆桌更正' },
    { type: 'supersedes', from: 301, to: 303, rule: 'correction-text', conf: 0.8, w: 0.88, orderBasis: 'event', why: '圆桌写对版' },
  ]
  const dedup = SE.planSemanticChain({ query: '圆桌后来怎么定了？', points: [p301, p302, p303], edges: e2, baseIds: [302, 303], mode: 'safe', env: { C2_CHAIN: '1', C2_CHAIN_MODE: 'safe' } })
  const dp = dedup.chains.map((c) => c.path.join('>'))
  assert.deepEqual(dp, ['#301>#303'], '同旧卡只留最新更正：' + JSON.stringify(dp))

  // 零主题重合锚：非记忆问句不借 base-top 出链
  const p401 = C(401, '识海 0.3.0 发布与推广这一晚', '2026-11-08 识海 0.3.0 发布，写了一晚推广文案。', ['识海'])
  const p402 = C(402, '识海 0.5.4 上线', '2026-11-22 识海 0.5.4 上线。', ['识海'])
  const e3 = [{ type: 'next', from: 401, to: 402, rule: 'next-event', conf: 0.6, w: 0.6, orderBasis: 'event', why: '同轨项目相邻' }]
  const rain = SE.planSemanticChain({ query: '为什么会下雨？', points: [p401, p402], edges: e3, baseIds: [401, 402], mode: 'safe', env: { C2_CHAIN: '1', C2_CHAIN_MODE: 'safe' } })
  assert.equal(rain.chains.length, 0, '零主题重合不出链：' + JSON.stringify(rain.chains.map((c) => c.path)))
  assert.ok(rain.stats.guardDroppedAnchors >= 1, '应记录被丢掉的零重合锚')
  const rainNg = SE.planSemanticChain({ query: '为什么会下雨？', points: [p401, p402], edges: e3, baseIds: [401, 402], mode: 'safe', env: { C2_CHAIN: '1', C2_CHAIN_MODE: 'safe', C2_CHAIN_GUARD: '0' } })
  assert.equal(rainNg.chains.length, 1, '护栏关时旧行为（应出链）')
})
