/** T-P1-07/H22 旁路证据层（lib/evidence-expand.js + tools.js 追加接线）
 *  - 五条结构通道：C1 短引号 A/B 共现 / C3 显式日期+时段+同日回指 / C4a 分句桥 / C4b 锚词桥 / C5 成数归一
 *  - 安全闸：只追加、原展示顺序不动；短列表默认不追加；超限/归档/dead/旧卡不补；maxExtras 上限；开关/消融可回退。
 *  - 端到端：合成小海走 memory_search，A/B（C2_EVIDENCE_EXPAND=0）确认证据卡只追加在原展示之后。
 * 跑法：node --test tests/fusion-evidence-expand-t107.mjs
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { TEST_HOME, realLiveRoot } from './helpers/test-isolation.mjs'
import { SEAS_DIR, HOME } from '../lib/paths.js'
import { expandEvidence, evidenceExpandConfig, chengPercents } from '../lib/evidence-expand.js'
import { searchTool } from '../lib/tools.js'
import { composeNeed } from '../lib/compose-exec.js'

const DAY = 86400000
const NOW = Date.now()
const card = (id, title, text, extra = {}) => ({
  id, title, titleFull: title, text, kind: 'fact', tag: '〔实〕', era: 'dsh', imp: 0.7, arousal: 3, polarity: 1,
  src: 'node', x: 0, y: 0, z: 0, born: NOW - 10 * DAY, lastSeen: NOW - 3600000, recallCount: 0, strength: 30,
  category: ['事件'], entities: ['测试'], confidence: 0.9, ...extra,
})
// 纯函数用例里的“全库”需 ≥50 张 active（证据层的个人库门槛）；展示位只用前 10 张。
const fillers = (n = 60, start = 100) => Array.from({ length: n }, (_, i) => card(start + i, '占位' + i, '占位日常记录 ' + i))
const pickedAll = (targets, n = 10, start = 100) => targets.concat(fillers(n, start)).map((p) => Number(p.id))
const idsOf = (r) => r.extras.map((x) => Number(x.p.id))

test('T107 隔离：测试 HOME 是临时目录，不是真实用户目录/live', () => {
  assert.equal(resolve(homedir()).toLowerCase(), resolve(TEST_HOME).toLowerCase(), 'homedir 应指向临时 HOME')
  assert.ok(String(SEAS_DIR || '').toLowerCase().startsWith(resolve(TEST_HOME).toLowerCase()), 'SEAS_DIR 应在临时 HOME 下')
  assert.notEqual(resolve(realLiveRoot()).toLowerCase(), resolve(TEST_HOME).toLowerCase(), '真实 live 根不应是临时 HOME')
})

test('T107 C5 成数归一：九成五→95%、九成二五→92.5%、三成→30%', () => {
  assert.deepEqual(chengPercents('认人九成五'), ['95%'])
  assert.deepEqual(chengPercents('一致率九成二五'), ['92.5%'])
  assert.deepEqual(chengPercents('每轮省三成字'), ['30%'])
  assert.deepEqual(chengPercents('没有成数'), [])
})

test('T107 C5：只在多值/≥2 成数时触发；靠问句稀有二字组支持挑卡，不把所有 95% 卡都塞进来', () => {
  const targets = [
    card(1, '判分器收口', '留出集 37/40、一致率 92.5%，旧 90.5% 作废。'),
    card(2, '80/80 踩的是输入痕迹', '那个“认人 95%”只能写成认输入痕迹，不能叫认得人。'),
    card(3, '无关卡', '今天天气不错，识海和这些数都没关系。'),
    card(4, '别的 95%', '那次报告说 95% 的人都会点开这个按钮。'),
  ]
  const pts = targets.concat(fillers())
  const picked = pickedAll([targets[0]]) // #1 已在展示；fillers 占满 10 张
  const q = '判分器收口那晚，一边说留出集差 3 条、一致率九成二五，一边又写认人九成五——到底哪个算数？这些数能当识海认人吗？'
  const r = expandEvidence({ query: q, pickedIds: picked, points: pts, opts: { limit: 10, maxExtras: 2 } })
  assert.deepEqual(idsOf(r), [2], '应只补 #2（95% + 认人）；#4 无问句稀有词支持，不补；#1 已在展示')
  // 单值成数 + 没有并列口气：不触发（防止“这是哪件事”被多塞卡）
  const q2 = '注入噪声清掉了：问按钮不再塞零渣，每轮省三成字——这是哪件事？'
  const r2 = expandEvidence({ query: q2, pickedIds: picked, points: pts, opts: { limit: 10, maxExtras: 2 } })
  assert.deepEqual(idsOf(r2), [])
})

test('T107 C1：短引号 A/B 共现要求同卡同时命中；只有 A 的卡不补', () => {
  const targets = [
    card(1, '不是我 是咱俩', '他立刻纠正：“不是我 是咱俩”。'),
    card(2, '三守恒发布', '他最后说：“我们真棒。”那晚咱俩忙到凌晨三点。'),
    card(3, '只有我们', '我们下一步应该像商业进军了。'),
  ]
  const pts = targets.concat(fillers())
  const picked = pickedAll([targets[0]]) // #1 已在展示
  const q = '他有两回把自己的功劳说成“咱俩/我们”——原话各是哪句？'
  const r = expandEvidence({ query: q, pickedIds: picked, points: pts, opts: { limit: 10, maxExtras: 2 } })
  assert.deepEqual(idsOf(r), [2], '同卡同时有 咱俩+我们 的只有 #2；#3 只有“我们”不补')
  assert.ok(r.extras[0].why.join(' ').includes('引文共现'))
})

test('T107 C3：显式日期+时段+同日回指；只补同日时段内的卡，其他日/时段不补', () => {
  const y = new Date().getFullYear()
  const at = (m, d, h, mi) => new Date(y, m - 1, d, h, mi).getTime()
  const targets = [
    card(1, '那晚答应的四段', '他答应录四段素材。', { born: at(11, 7, 21, 0) }),
    card(2, '凌晨翻车', '九次重启才找到 readHeart。', { born: at(11, 7, 4, 8), imp: 0.95 }),
    card(3, '同夜另一个错', '那晚犯了两次同样的错。', { born: at(11, 7, 4, 8) }),
    card(4, '次日凌晨', '第二天凌晨的事。', { born: at(11, 8, 1, 29) }),
    card(5, '同日中午', '中午发生的事。', { born: at(11, 7, 12, 47) }),
  ]
  const pts = targets.concat(fillers())
  const picked = pickedAll([targets[0]]) // #1 已在展示
  const q = '11 月 7 日晚上他答应录 GMod 四段之前，那天凌晨你翻了什么车？'
  const r = expandEvidence({ query: q, pickedIds: picked, points: pts, opts: { limit: 10, maxExtras: 2 } })
  assert.deepEqual(idsOf(r).sort((a, b) => a - b), [2, 3], '只补同日 00:00–06:00 的两张；#1 已在展示，次日/中午不补')
  assert.ok(r.extras.some((x) => x.why.join(' ').includes('同日')))
})

test('T107 C4a：后来/落成 → 后半句支持够强才补；头名已在展示则不补', () => {
  const targets = [
    card(1, '40块买来的守夜规矩', '他刷了 40 块，说别白烧钱。'),
    card(2, '三守恒分工落地', '三守恒的分工：贵的上下文做判断，便宜的上下文打消耗战；三刀做完再推仓。规矩定死。'),
    card(3, '三守恒自查边界', '三守恒能纠账，不能证理。'),
    card(4, '无关', '今天吃了火锅。'),
  ]
  const pts = targets.concat(fillers())
  const picked = pickedAll([]) // fillers 10 张
  const q = '他花 40 块买来的“别白烧钱”，后来在三守恒的分工上落成了什么规矩？'
  const r = expandEvidence({ query: q, pickedIds: picked, points: pts, opts: { limit: 10, maxExtras: 2 } })
  assert.deepEqual(idsOf(r), [2], '后半句（三守恒/分工/规矩）支持 #2；头名已展示则不补')
  // 头名在展示里 → 不补
  const picked2 = pickedAll([targets[1]])
  const r2 = expandEvidence({ query: q, pickedIds: picked2, points: pts, opts: { limit: 10, maxExtras: 2 } })
  assert.deepEqual(idsOf(r2), [])
})

test('T107 C4b：前提类多跳 → 从锚卡标题抽 df≤3 短语，只补命中该短语的未展示卡', () => {
  const targets = [
    card(1, '他答应 · 人格守恒神作成了之后，少不了大肥鱼的算力', '人格守恒神作成了之后，少不了大肥鱼的算力'),
    card(2, '他答应 · 成了之后把大肥鱼本地部署', '成了之后把大肥鱼本地部署'),
    card(3, '神作上线：GitHub、Gitee、B站三线发布', '人格守恒神作正式对外发布，31 个 Lean 文件。'),
  ]
  const pts = targets.concat(fillers())
  const picked = pickedAll([targets[0], targets[1]]) // 两个锚卡在展示里
  const pickedPts = picked.map((id) => pts.find((p) => p.id === id))
  const q = '他答应我的那三件事，都押在同一个前提上——那个前提后来是哪件作品先做成的？'
  const r = expandEvidence({ query: q, pickedIds: picked, points: pts, pickedPoints: pickedPts, opts: { limit: 10, maxExtras: 2 } })
  assert.deepEqual(idsOf(r), [3], '锚词“人格守恒神作”→ 未展示的 #3')
  assert.ok(r.extras[0].why.join(' ').includes('锚词'))
})

test('T107 安全闸：短列表默认不追加；shortAppend 才补；归档/旧卡/超上限不补；开关默认 on/0 回退', () => {
  const targets = [
    card(1, '三守恒发布', '咱俩忙到凌晨三点。我们真棒。'),
    card(2, '归档卡', '咱俩 我们 归档', { archived: true }),
    card(3, '旧卡', '咱俩 我们 旧', { supersededBy: 1 }),
  ]
  const pts = targets.concat(fillers())
  const q = '他有两回把自己的功劳说成“咱俩/我们”——原话各是哪句？'
  const shortIds = fillers(5, 100).map((p) => p.id)
  const rShort = expandEvidence({ query: q, pickedIds: shortIds, points: pts, opts: { limit: 10 } })
  assert.deepEqual(idsOf(rShort), [], '展示不足 limit 时默认不追加（不挤 top10）')
  const rShortOn = expandEvidence({ query: q, pickedIds: shortIds, points: pts, opts: { limit: 10, shortAppend: true } })
  assert.deepEqual(idsOf(rShortOn), [1], 'shortAppend=1 才允许短列表追加；归档/旧卡不补')
  const fullIds = fillers(10, 100).map((p) => p.id)
  const rFull = expandEvidence({ query: q, pickedIds: fullIds, points: pts, opts: { limit: 10, maxExtras: 1 } })
  assert.deepEqual(idsOf(rFull), [1])
  assert.ok(rFull.extras.length <= 1)
  const cfg0 = evidenceExpandConfig({ C2_EVIDENCE_EXPAND: '0' })
  assert.equal(cfg0.mode, 'off')
  assert.equal(evidenceExpandConfig({}).mode, 'on', '默认 on；=0 回退；=shadow 只审计')
  assert.equal(evidenceExpandConfig({ C2_EVIDENCE_EXPAND: 'shadow' }).mode, 'shadow')
  assert.equal(evidenceExpandConfig({ C2_EVIDENCE_MAX: '9' }).maxExtras, 4)
})

test('T107 端到端：memory_search 把证据卡追加在原展示之后（原展示前缀一字不动）', async () => {
  const sea = join(SEAS_DIR, 'main')
  mkdirSync(join(sea, 'raw'), { recursive: true })
  const now = Date.now()
  const y = new Date().getFullYear()
  const pts = []
  // 12 张“GMod 四段/晚上答应”卡先占满 top10；目标卡只在同日凌晨，字面不沾。
  for (let i = 1; i <= 12; i++) {
    pts.push(card(i, 'GMod 第1集四段素材 那回' + i, '11 月 9 日晚上他答应录 GMod 第 1 集的 A/B/C/D 四段素材，第' + i + '回。', { born: now - (i + 2) * DAY, lastSeen: now - 3600000 }))
  }
  pts.push(card(99, '别再一次性推 7000 行然后让他重启', '今晚把六样改动全塞进去，崩了。第二次、第三次……到第九次才找到 readHeart。', { born: new Date(y, 10, 7, 4, 8).getTime(), lastSeen: now - 7200000, imp: 0.95 }))
  for (let i = 100; i < 150; i++) pts.push(card(i, '填充 ' + i, '一些普通的日常记录 ' + i, { born: now - (i + 20) * DAY }))
  writeFileSync(join(sea, 'data.json'), JSON.stringify({ version: 3, points: pts, edges: [], stats: { points: pts.length, edges: 0, kinds: {} }, nextId: 2000 }), 'utf8')
  writeFileSync(join(sea, 'meta.json'), JSON.stringify({ count: pts.length }), 'utf8')
  writeFileSync(join(HOME, '.dsh', 'consciousness-tuning.json'), JSON.stringify({ divMax: 8, weakHit: 0, weakCov: 0 }), 'utf8')
  const q = '11 月 7 日晚上他答应录 GMod 四段之前，那天凌晨你翻了什么车？'
  // 关时间层（本合成库 <1000 卡会开 E2；hard32 沙箱 1060 卡默认关），只测证据层追加。
  const prevT = process.env.C2_TEMPORAL
  process.env.C2_TEMPORAL = '0'
  try {
    process.env.C2_EVIDENCE_EXPAND = '0'
    const rOff = await searchTool.executeInline({ query: q, sea: 'main', limit: 10, review: false })
    const dOff = [...String(rOff.log || '').matchAll(/^· #(\d+) /gm)].map((m) => Number(m[1]))
    assert.ok(dOff.length >= 10, '原展示应至少 10 张：' + JSON.stringify(dOff))
    delete process.env.C2_EVIDENCE_EXPAND
    const rOn = await searchTool.executeInline({ query: q, sea: 'main', limit: 10, review: false })
    const dOn = [...String(rOn.log || '').matchAll(/^· #(\d+) /gm)].map((m) => Number(m[1]))
    assert.deepEqual(dOn.slice(0, dOff.length), dOff, '原展示顺序必须一字不动：' + JSON.stringify(dOff) + ' -> ' + JSON.stringify(dOn))
    assert.ok(dOn.includes(99), '证据卡 #99 应被追加到展示里：' + JSON.stringify(dOn))
    assert.ok(dOn.indexOf(99) >= dOff.length, '#99 必须追加在原展示之后：' + JSON.stringify(dOn))
    assert.equal(rOn.ap, rOff.ap, '证据层不改答法')
  } finally {
    delete process.env.C2_EVIDENCE_EXPAND
    if (prevT === undefined) delete process.env.C2_TEMPORAL; else process.env.C2_TEMPORAL = prevT
  }
})

test('T107 compose path 收紧（T2 i=32）：裸「什么时候」+比较谓词不锁卡；多跳线索/R-P1-05 path 仍保留', () => {
  // 被锁卡误伤的两类：时间点 + 比较谓词 / 宽带泛问「什么时候」
  assert.equal(composeNeed('普宁县什么时候人口超过的临泉'), null, '人口比较+什么时候不该走 path 锁卡')
  assert.equal(composeNeed('越野摩托辐条轮毂什么时候调节'), null, '泛「什么时候」调节题不该走 path 锁卡')
  assert.equal(composeNeed('他什么时候去的哈尔滨'), null, '普通时间问句不锁卡')
  // 真正的多跳/回指「什么时候」仍走 path
  assert.equal(composeNeed('他什么时候改口之前的版本')?.op, 'path')
  // R-P1-05 两道 path 题仍保留
  assert.equal(composeNeed('识胎内测首通那人的回执是哪天签的？')?.op, 'path')
  assert.equal(composeNeed('盲评8 里第六位裁判说的判法是什么？')?.op, 'path')
  // compare/order 不受影响
  assert.equal(composeNeed('哪条视频播放量最高？')?.op, 'compare')
  assert.equal(composeNeed('盲评 6、7、8 谁先谁后？')?.op, 'order')
})
