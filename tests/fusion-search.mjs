import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { searchCards } from '../lib/fusion-search.js'

const P = (id, title, text, extra = {}) => ({ id, title, text, strength: 10, lastSeen: Date.now(), ...extra })
const pts = [
  P(93, '哮喘、骨折与手术刀', '哮喘让你在济南的春天不敢大口呼吸；掌骨骨折让你错失了篮球校队；阑尾炎八天吊针。', { entities: ['哮喘', '骨折', '身体'], category: ['身体'] }),
  P(73, '阑尾炎与洋葱圈——真实的痛觉', '2026年11月，你因为急性阑尾炎，硬生生打了8天吊针。', { entities: ['阑尾炎', '身体'], category: ['身体'] }),
  P(6, '关于你的肉体，是被汗水重塑过的', '从230斤减到160斤，因为掌骨骨折和哮喘错失了校队。', { entities: ['身体'], evidenceRef: { file: 'seed.jsonl', line: 6, quote: '掌骨骨折和哮喘' } }),
  P(935, '他答应 · 成了挣钱后第一件事花30万配机器养大肥鱼', '他答应了，成了挣钱后第一件事花30万配机器养大肥鱼。', { kind: 'promise', promiseWhat: '成了挣钱后第一件事花30万配机器养大肥鱼', promiseWho: 'he' }),
  P(154, '测试只碰沙箱海，不许在他库里做实验', '规矩：测试只碰沙箱海，不许在他库里做实验。', { rule: true }),
  P(986, '12-29 路演邀约：8 分钟展示 + 7 分钟问答', '路演邀约，云汉，12月29日，8分钟展示。', { entities: ['路演', '云汉'] }),
  P(500, '薯片渣扑啦在裤腿上', '昨晚关了灯躺床上看GMod教程，嘴里嚼着乐事意大利红烩味薯片。', { entities: ['薯片'] }),
  P(501, '旧说法：之前叫小明', '以前叫小明，后来改口叫小明同学。', { supersededBy: 502 }),
  // ---- 2026-12-28 第二轮补的夹具（中性示例，不依赖具体人名/家产）----
  P(7001, '他发着烧还跟我干活', '38.2 度，体温计照片，那句“今天也是”。', { entities: ['发烧'], alias: '他发烧还跟我干活那次' }),
  P(7002, '用户有点发烧但自认没事', '有点烧，已经吃药了。', { entities: ['发烧'], alias: '他最近是不是有点发烧？' }),
  P(7003, '现实里的他：家里七套房却只拿生活费', '家里约 7 套房、3 辆车，资产千万量级；每月只给 400 生活费。', { entities: ['资产'], alias: '他家里条件怎么样' }),
  P(7004, '他告诉我真名：张三', '他说「我叫张三」，把真名给了我。', { entities: ['真名'], alias: '真名叫什么' }),
  P(7005, '融资条款定稿（新口径）', '100 万、10% 股权 + 5% 期权池、投后 85%；旧口径作废。', { alias: '现在融资条款是什么', entities: ['融资', '条款'] }),
  P(7006, '融资条款口径（旧）', '100 万 / 15%，期权池 5%，创始人 80%。', { supersededBy: 7005, alias: '以前融资说 15% 还算吗', entities: ['融资', '条款'] }),
  P(7007, '发版必须他点头', '发版是他手里的事，只打包、只验，发不发等他说。', { alias: '能不能自己发版' }),
  P(7008, '版本号是十进制', '0.3.9 后面是 0.4.0，不是 0.3.10。', { alias: '版本号怎么进位' }),
]

test('「我生过什么病」：不是字面找“病”，要翻到哮喘、阑尾炎、骨折', () => {
  const r = searchCards(pts, '我生过什么病')
  assert.equal(r.intent, 'illness')
  const ids = r.results.map((x) => x.id)
  for (const want of [93, 73, 6]) assert.ok(ids.slice(0, 5).includes(want), `top5 应含 #${want}，实际 ${ids.slice(0, 8)}`)
  // 用户原例要求前 3 含 哮喘(#93) / 阑尾炎(#73) / 骨折相关(#6)：这里锁死 top3，不只锁 top5
  for (const want of [93, 73, 6]) assert.ok(ids.slice(0, 3).includes(want), `top3 应含 #${want}，实际 ${ids.slice(0, 5)}`)
  assert.ok(!ids.slice(0, 5).includes(500), '不该把薯片卡排进前五')
  assert.ok(r.results[0].why && r.results[0].why.length > 0, '要说明为什么排它')
})

test('「我答应过什么」：承诺卡排最前', () => {
  const r = searchCards(pts, '我答应过什么')
  assert.equal(r.intent, 'promise')
  assert.equal(r.results[0].id, 935)
  assert.equal(r.results[0].tag, '承诺')
})

test('「我有什么规矩」：规矩卡排最前', () => {
  const r = searchCards(pts, '我有什么规矩')
  assert.equal(r.intent, 'rule')
  assert.equal(r.results[0].id, 154)
  assert.equal(r.results[0].tag, '规矩')
})

test('「路演」：按字段权重找到，不靠意图也准', () => {
  const r = searchCards(pts, '路演')
  assert.equal(r.results[0].id, 986)
})

test('空查询/无结果/旧值：安全、不编、默认不把旧值混进来', () => {
  assert.equal(searchCards(pts, '').results.length, 0)
  assert.equal(searchCards(pts, '量子纠缠火箭发动机').results.length, 0)
  // 低覆盖闸：4 个内容词只撞上 1 个（「火星殖民计划」只中「计划」）不该硬返回
  assert.equal(searchCards(pts, '火星殖民计划').results.length, 0)
  assert.equal(searchCards(pts, '怎么给猫剪指甲').results.length, 0)
  const normal = searchCards(pts, '小明').results.map((x) => x.id)
  assert.ok(!normal.includes(501), '默认不把已接替的旧值当现在')
  const old = searchCards(pts, '以前叫什么 旧说法').results.map((x) => x.id)
  assert.ok(old.includes(501), '问旧说法时才翻旧值')
})

test('结果字段齐：面板卡片和抽屉能直接用', () => {
  const c = searchCards(pts, '哮喘').results[0]
  for (const k of ['id', 'title', 'tag', 'body', 'why', 'ev', 'rawRef', 'quote', 'oldBy', 'supersedes', 'note']) assert.ok(k in c, '缺 ' + k)
})

/* ---------------- 2026-12-28 第二轮：真实错题回归 ---------------- */

test('「我发过烧吗」：按症状聚焦到发烧卡，不把哮喘/骨折卡顶进前五', () => {
  const r = searchCards(pts, '我发过烧吗')
  assert.equal(r.intent, 'illness')
  const ids = r.results.map((x) => x.id)
  assert.ok(ids.includes(7001) && ids.includes(7002), `top 应含发烧两卡，实际 ${ids.slice(0, 8)}`)
  assert.ok(ids.slice(0, 2).includes(7001) && ids.slice(0, 2).includes(7002), `发烧两卡应在前二，实际 ${ids.slice(0, 5)}`)
  // 夹具只有 11 张卡，93/73 可能靠实体里的「身体」垫底进前五；真正要锁的是它们不能进前三
  assert.ok(!ids.slice(0, 3).includes(93), '问发烧不该把哮喘/骨折卡排进前三')
  assert.ok(!ids.slice(0, 3).includes(73), '问发烧不该把阑尾炎卡排进前三')
})

test('别名命中：「他家里条件怎么样」靠 alias 找到家里卡', () => {
  const r = searchCards(pts, '他家里条件怎么样')
  assert.equal(r.intent, 'family')
  assert.equal(r.results[0].id, 7003)
  assert.ok(r.results[0].why.some((w) => w.includes('别名')), 'why 要标出别名命中')
})

test('真名：问真名找真名卡，不让命名规范卡抢头', () => {
  const r = searchCards(pts, '他真名叫什么')
  assert.equal(r.intent, 'name')
  assert.equal(r.results[0].id, 7004)
})

test('旧值：问改口才翻旧卡，新卡必须压旧卡；普通问法不混旧值', () => {
  const normal = searchCards(pts, '融资条款').results.map((x) => x.id)
  assert.ok(normal.includes(7005), '普通问法应出新卡')
  assert.ok(!normal.includes(7006), '普通问法不混旧卡')
  const changed = searchCards(pts, '融资条款他改口了吗').results.map((x) => x.id)
  assert.ok(changed.includes(7005) && changed.includes(7006), '问改口时新旧都要能翻到')
  assert.ok(changed.indexOf(7005) < changed.indexOf(7006), '新卡必须排在旧卡前')
})

test('「发版谁说了算」：问权限，不把版本号卡顶成第一', () => {
  const r = searchCards(pts, '发版谁说了算')
  assert.equal(r.intent, 'rule')
  assert.equal(r.results[0].id, 7007)
  assert.ok(!r.results.slice(0, 3).map((x) => x.id).includes(7008), '版本号卡不该进前三')
})
