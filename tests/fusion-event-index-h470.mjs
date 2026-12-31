// T-P2-15（H470）· 事件时间层验收：提取扩展 + 每海 eventIndex + [lo,hi] 先过滤再打分 + as-of/顺序/算差
// + 计划/实际分开 + eventMissing + 换提问日/时区一致 + 50k 建 ≤50ms/≤5MB + answer-path 接入（off/shadow/on）。
// 只碰临时夹具与内存；不写 live、不调 LLM。
import test from 'node:test'
import assert from 'node:assert/strict'
const E = await import('../lib/event-date.js')
const EI = await import('../lib/event-index.js')
const AP = await import('../lib/answer-path.js')

const T = (iso) => Date.parse(iso + 'T12:00:00+08:00')
const TODAY = '2026-12-30'
const NOW = Date.UTC(2026, 11, 30, 4, 0, 0) // 2026-12-30 12:00 CST

function withEnv(vars, fn) {
  const old = {}
  for (const k of Object.keys(vars)) { old[k] = process.env[k]; if (vars[k] == null) delete process.env[k]; else process.env[k] = vars[k] }
  try { return fn() } finally { for (const k of Object.keys(vars)) { if (old[k] == null) delete process.env[k]; else process.env[k] = old[k] } }
}

test('H470 提取扩展：MM-DD / M月D号 / 昨晚 / N天前 / 上周 / 上个月 / 去年 / YYYY年M月；精度与生日范围', () => {
  const mmdd = E.extractEventDate('11-03 晚上九点多，苏苏侠把 118 条记忆塞进一个 html', { now: NOW })
  assert.equal(mmdd.date, '2026-11-03'); assert.equal(mmdd.prec, 'day'); assert.equal(mmdd.src, 'explicit')
  assert.equal(E.extractEventDate('12月8号凌晨，他刷了40块', { now: NOW }).date, '2026-12-08', 'M月D号')
  const yst = E.extractEventDate('昨晚十点多，你说腰疼', { now: NOW })
  assert.equal(yst.date, '2026-12-29'); assert.equal(yst.prec, 'day'); assert.equal(yst.src, 'relative')
  assert.equal(E.extractEventDate('前晚去喝酒', { now: NOW }).date, '2026-12-28')
  assert.equal(E.extractEventDate('两天前发生的事', { now: NOW }).date, '2026-12-28')
  const wk = E.extractEventDate('上周去爬山', { now: NOW })
  assert.equal(wk.prec, 'week'); assert.deepEqual(wk.range, ['2026-12-21', '2026-12-27'])
  const mo = E.extractEventDate('上个月签合同', { now: NOW })
  assert.equal(mo.prec, 'month'); assert.equal(mo.date, '2026-11-01'); assert.equal(mo.end, '2026-11-30')
  const yr = E.extractEventDate('去年公司成立', { now: NOW })
  assert.equal(yr.prec, 'year'); assert.equal(yr.date, '2025-01-01'); assert.equal(yr.end, '2025-12-31')
  const ym = E.extractEventDate('2026年11月，你因为急性阑尾炎', { now: NOW })
  assert.equal(ym.prec, 'month'); assert.equal(ym.date, '2026-11-01'); assert.equal(ym.end, '2026-11-30')
  // 精度：年月/约不算精确日；非法日历日不认；闰日按年
  assert.notEqual(wk.prec, 'day'); assert.notEqual(mo.prec, 'day')
  assert.equal(E.extractEventDate('2026-02-30 开会', { now: NOW }), null)
  assert.equal(E.extractEventDate('2月29日 生日', { now: NOW }), null)
  assert.equal(E.extractEventDate('2月29日 出门', { now: Date.UTC(2024, 1, 1, 4, 0, 0) }).date, '2024-02-29')
  // 生日/远古 suspicious 只看日期附近：正文别处出现"出生"不再误杀（live #273/#286/#296/#873）
  const far = E.extractEventDate('【2026-11-03】他说：那你他妈咋知道我要做手机版。用不上就当它没出生。', { now: Date.UTC(2026, 11, 7, 4, 0, 0) })
  assert.equal(far.date, '2026-11-03'); assert.equal(far.suspicious, false, '远处"出生"不误杀')
  const bd = E.extractEventDate('他生日是 2008-12-25。', { now: T('2026-12-26') })
  assert.equal(bd.suspicious, true, '生日仍标 suspicious')
  const metaBd = E.eventMetaOfCard({ title: '生日', text: '他生日是 2008-12-25。', born: T('2026-12-26') })
  assert.equal(metaBd.eventMissing, true, 'suspicious 不当事件日 → eventMissing')
  // 计划 vs 实际
  assert.equal(E.extractEventDate('明天去路演', { now: NOW }).plan, true)
  assert.equal(E.extractEventDate('2026-12-20 计划路演', { now: T('2026-11-02') }).scheduled, true)
  assert.equal(E.extractEventDate('2026-12-24 路演前定 BP 策略：要 100 万', { now: T('2026-12-24') }).plan, false, '路演前定策略是已发生')
  assert.equal(E.extractEventDate('2026-12-29 有什么安排', { now: NOW }).plan, true, '安排是计划词')
  // MM-DD 排除比例/版本/区间
  assert.equal(E.extractEventDate('top1 达到 89.5，15/16 条通过', { now: NOW }), null, '比例不当日期')
  assert.equal(E.extractEventDate('v0.8.0-h74-0802 版本', { now: NOW }), null, '版本号不当日期')
  assert.equal(E.extractEventDate('等 2-3 天再说', { now: NOW }), null, '区间不当日期')
  // MM-DD 后跟"下午"是时刻词，不是量词"下"（live #995/#1003/#1004 曾被误杀）
  assert.equal(E.extractEventDate('12-18 下午：资金断裂，至少 25 号才有新钱', { now: T('2026-12-18') }).date, '2026-12-18')
  assert.equal(E.extractEventDate('12-26 下午方向定调：商业化先放放', { now: T('2026-12-26') }).date, '2026-12-26')
  assert.equal(E.extractEventDate('打了 12-18 下才停', { now: T('2026-12-18') }), null, '量词"下"仍排除')
})

test('H554 对话行补事件日：只认带 at 的原始对话行；旧批量卡/无 at/时间戳与文件日不符不认；生日卡不回退', () => {
  const q = E.eventDateFromDialogueRows({ born: T('2026-11-08'), quotes: [{ at: T('2026-11-08'), rawFile: '2026-11-08.jsonl', line: 85, role: 'user', text: '你做的真的已经算得上比较不错了' }] })
  assert.equal(q.date, '2026-11-08'); assert.equal(q.src, 'quote'); assert.equal(q.prec, 'day'); assert.equal(q.kind, 'quote')
  // 旧批量导入卡：只有 evidenceRef.file（导入/整理日 11-07）、没有 at → 不认，不拿导入日或记录日（born=11-02）顶
  assert.equal(E.eventDateFromDialogueRows({ born: T('2026-11-02'), evidenceRef: { file: '2026-11-07.jsonl', line: 88, quote: '我的底层数据封顶在2024年' } }), null)
  // 时间戳与 rawFile 日期不一致 → 不认
  assert.equal(E.eventDateFromDialogueRows({ born: T('2026-11-08'), quotes: [{ at: T('2026-11-09'), rawFile: '2026-11-08.jsonl' }] }), null)
  // eventMetaOfCard：标题/正文无日期 → 对话行给日（quote）；生日被拒的卡不回退到对话行
  const m = E.eventMetaOfCard({ title: '他骂我一顿，是为了测这条线', text: '凌晨一点四十，他专门骂了我一大段', born: T('2026-11-08'), quotes: [{ at: T('2026-11-08'), rawFile: '2026-11-08.jsonl', line: 105 }] }, { now: T('2026-11-08') })
  assert.equal(m.eventMissing, false); assert.equal(m.date, '2026-11-08'); assert.equal(m.src, 'quote'); assert.equal(m.prec, 'day')
  const bd = E.eventMetaOfCard({ title: '现实里的苏苏侠', text: '苏苏侠现实档案：2008-12-25生，山东济南人', born: T('2026-12-27'), quotes: [{ at: T('2026-12-27'), rawFile: '2026-12-27.jsonl', line: 10 }] }, { now: T('2026-12-27') })
  assert.equal(bd.eventMissing, true, '生日/出生日期不是事件日；不回退到同天对话行（不拿记录日顶）')
  // eventIndex：quote 日进 dayActual（src=quote）；旧批量无 at 卡仍 eventMissing
  const cards = [
    { id: 1, title: 'a', text: '他说算得上比较不错了', born: T('2026-11-08'), quotes: [{ at: T('2026-11-08'), rawFile: '2026-11-08.jsonl', line: 85 }] },
    { id: 2, title: 'b', text: '老古董的降维震撼', born: T('2026-11-02'), evidenceRef: { file: '2026-11-07.jsonl', line: 88 } },
  ]
  const ix = EI.buildEventIndex(cards, { now: T('2026-11-10'), extractMissing: true })
  assert.equal(ix.coverage.dayActual, 1); assert.equal(ix.coverage.missing, 1)
  assert.equal(ix.src[ix.ids.indexOf(1)], 4, '对话行 → src=quote(4)')
  // 50k 快路径（extractMissing:false）也读带 at 的对话行（结构化证据，不跑正则）
  const ix2 = EI.buildEventIndex(cards, { now: T('2026-11-10'), extractMissing: false })
  assert.equal(ix2.coverage.dayActual, 1); assert.equal(ix2.coverage.missing, 1)
})

// 事件夹具：签约(11-01 实际) / 路演(11-02 计划) / 11-03 两件实际 / 11-04 计划 / 缺日期 / 旧值与新值
const CARDS = [
  { id: 1, title: '签约工作室', text: '2026-11-01 签了工作室合同，正式加入新团队。', born: T('2026-11-01'), eventDate: '2026-11-01', validFrom: T('2026-11-01'), strength: 90 },
  { id: 2, title: '路演计划', text: '2026-11-02 计划去路演，准备讲 8 分钟。', born: T('2026-11-01'), eventDateHint: { date: '2026-11-02', kind: 'explicit', confidence: 0.85, scheduled: true } },
  { id: 3, title: '意识海第一次亮起来', text: '2026-11-03 晚上九点多，他把 118 条记忆塞进一个 html，手写旋转投影，第一次亮起来。', born: T('2026-11-03'), eventDate: '2026-11-03', strength: 95 },
  { id: 4, title: '吃洋葱圈', text: '2026-11-03 中午吃了洋葱圈，舌头划破了。', born: T('2026-11-04'), eventDate: '2026-11-03' },
  { id: 5, title: '改口计划', text: '2026-11-04 计划把方案改一版，准备明天交。', born: T('2026-11-03'), eventDateHint: { date: '2026-11-04', kind: 'explicit', confidence: 0.85, scheduled: true } },
  { id: 6, title: '没有日期', text: '他喜欢在深夜写代码，薯片渣掉在裤腿上。', born: T('2026-11-05') },
  { id: 7, title: '旧看法', text: '2026-10-01 他觉得方案 A 最好。', born: T('2026-10-01'), eventDate: '2026-10-01', validFrom: T('2026-10-01'), validUntil: T('2026-10-15') },
  { id: 8, title: '新看法', text: '2026-10-16 他改成方案 B 了。', born: T('2026-10-16'), eventDate: '2026-10-16', validFrom: T('2026-10-16') },
  { id: 9, title: '生日', text: '他生日是 2008-12-25。', born: T('2026-12-26') },
]
const idx = EI.buildEventIndex(CARDS, { now: NOW, extractMissing: true })

test('H470 eventIndex 建索引：按事件日排序、validUntil/prec/src/conf/alive、eventMissing；50k ≤50ms/≤5MB', () => {
  assert.equal(idx.n, CARDS.length)
  // 排序按事件日；缺日期/生日不进 order
  let prev = -1
  let ordered = 0
  for (const i of idx.order) {
    assert.ok(idx.eLo[i] > 0)
    assert.ok(idx.eLo[i] >= prev, '按事件日升序')
    prev = idx.eLo[i]
    ordered++
  }
  assert.equal(ordered, 7, '7 张有事件日（含 2 计划）；缺日期 + 生日不进 order')
  // 字段：prec/src/conf/alive/plan
  const pos = (id) => idx.ids.indexOf(id)
  assert.equal(idx.prec[pos(1)], 1); assert.equal(idx.src[pos(1)], 1, 'eventDate 字段 → src=field')
  assert.equal(idx.conf[pos(1)], 100)
  assert.equal(idx.flags[pos(2)] & 2, 2, '计划卡有 plan 位')
  assert.equal(idx.flags[pos(6)] & 4, 4, '缺日期有 missing 位')
  assert.equal(idx.flags[pos(9)] & 32, 32, '生日/远古 suspicious')
  assert.equal(idx.eLo[pos(7)] > 0 && idx.vUntil[pos(7)] > 0, true, 'validUntil 入索引')
  assert.equal(idx.flags[pos(7)] & 8, 8, 'validUntil 位')
  assert.equal(idx.flags[pos(6)] & 1, 1, 'alive 位')
  // 覆盖：明确事件日 = 日级（含计划）；其余 eventMissing；月/年精度单列
  const c = idx.coverage
  assert.equal(c.alive, 9)
  assert.equal(c.dayActual, 5, '实际日级：1,3,4,7,8')
  assert.equal(c.dayPlan, 2, '计划日级：2,5')
  assert.equal(c.missing, 2, '缺日期 6 + 生日 9')
  assert.equal(c.eventMissing, 2)
  assert.equal(c.coverageAll, +(7 / 9 * 100).toFixed(1))
  assert.equal(c.coverageDatedDayPrecision, 100, '有日期的都到日精度')
  // 50k 基准（合成）
  let s = 20261231
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 }
  const base = Date.UTC(2023, 0, 1)
  const big = new Array(50000)
  for (let i = 0; i < 50000; i++) {
    const day = Math.floor(rnd() * 1000); const d = new Date(base + day * 86400000)
    big[i] = { id: i + 1, title: '卡' + i, text: '正文' + i, born: d.getTime(), eventDate: d.toISOString().slice(0, 10) }
  }
  build: {
    const t0 = performance.now()
    const bigIdx = EI.buildEventIndex(big, { extractMissing: false })
    const ms = performance.now() - t0
    assert.ok(ms <= 50, `50k 建索引 ${ms.toFixed(1)}ms ≤ 50ms`)
    assert.ok(bigIdx.bytes <= 5 * 1024 * 1024, `50k 索引 ${(bigIdx.bytes / 1048576).toFixed(2)}MB ≤ 5MB`)
    assert.equal(bigIdx.order.length, 50000, '50k 全部进排好序的 order')
    assert.equal(bigIdx.eLo[bigIdx.order[0]] <= bigIdx.eLo[bigIdx.order[49999]], true)
  }
})

test('H470 日期问 [lo,hi] 先过滤再打分；eventMissing 不拿记录日顶；最近一件事', () => {
  const r = EI.queryEventIndex(idx, '11月3日发生了什么', { cards: CARDS, today: TODAY })
  assert.equal(r.lo, '2026-11-03'); assert.equal(r.hi, '2026-11-03')
  assert.deepEqual(r.matched.map((m) => m.id).sort((a, b) => a - b), [3, 4], '只要 11-03 当天；别的日期/计划/缺日期都被过滤')
  assert.equal(r.missingCount, 2, 'eventMissing 计数保留')
  assert.equal(r.planMode, 'actual')
  // 排序按事件日
  assert.equal(r.matched[0].date, '2026-11-03')
  // 最近一件事：按事件日从近到远，只取最近几条
  const rec = EI.queryEventIndex(idx, '最近一件事', { cards: CARDS, today: TODAY })
  assert.equal(rec.timeline, true); assert.equal(rec.orderMode, 'desc')
  assert.equal(rec.matched.length, 3)
  assert.deepEqual(rec.matched.map((m) => m.date), ['2026-11-03', '2026-11-03', '2026-11-01'], '按事件日从近到远（缺日期的卡不拿记录日顶）')
  assert.ok(rec.matched.every((m) => m.id !== 6 && m.id !== 9), '缺日期/生日不进 recent')
  // 那天（带上下文 anchor）→ 精确到 11-03
  const that = EI.queryEventIndex(idx, '那天他做了什么', { cards: CARDS, today: TODAY, anchor: '2026-11-03' })
  assert.deepEqual(that.matched.map((m) => m.id).sort((a, b) => a - b), [3, 4])
  // 那天（没给日期）：不猜那天，按最近事件列并标注
  const that2 = EI.queryEventIndex(idx, '那天他做了什么', { cards: CARDS, today: TODAY })
  assert.equal(that2.thatDayFallback, true); assert.equal(that2.timeline, true)
  const txt2 = EI.buildEventTimelineText(that2, { cards: CARDS })
  assert.match(txt2, /没给具体日期，不猜哪天/)
})

test('H470 计划/实际分开：默认只列已发生；计划题/未来窗才列计划；时间线里标 [计划]', () => {
  // 11-03 只列实际（不列 11-02/11-04 计划）
  const r = EI.queryEventIndex(idx, '11月3日发生了什么', { cards: CARDS, today: TODAY })
  assert.equal(r.matched.some((m) => m.plan), false)
  // 今天(11-01)问 11-02 有什么安排 → 计划档
  const p = EI.queryEventIndex(idx, '11月2日有什么安排', { cards: CARDS, today: '2026-11-01' })
  assert.equal(p.planMode, 'plan'); assert.equal(p.timeline, true)
  assert.deepEqual(p.matched.map((m) => m.id), [2], '只列计划卡')
  assert.equal(p.matched[0].plan, true)
  const txt = EI.buildEventTimelineText(p, { cards: CARDS })
  assert.match(txt, /\[计划\]/); assert.match(txt, /只列计划\/安排/)
  // 过去的日期问"有什么安排" → 按已发生列（不是被计划档吞掉）
  const past = EI.queryEventIndex(idx, '11月3日有什么安排', { cards: CARDS, today: TODAY })
  assert.equal(past.planMode, 'actual')
  assert.deepEqual(past.matched.map((m) => m.id).sort((a, b) => a - b), [3, 4])
  // 明确"计划/打算"问题仍走计划档
  assert.equal(EI.parseEventQuery('12月1日的计划是什么', { today: TODAY }).planMode, 'plan')
})

test('H470 as-of / 当时：截至日只采当时有效；旧值（validUntil）不冒充当前；「当时」带 anchor', () => {
  // 截至 2026-10-10：方案 A 当时有效（validUntil 10-15），方案 B 10-16 才生效 → 不采
  const asof = EI.queryEventIndex(idx, '截至2026-10-10他怎么看', { cards: CARDS, today: TODAY })
  assert.equal(asof.validityStrict, true); assert.equal(asof.lo, ''); assert.equal(asof.hi, '2026-10-10')
  assert.deepEqual(asof.matched.map((m) => m.id), [7], '当时有效：旧值 7 在；新值 8 未生效被过滤')
  // 「当时」带上下文 anchor
  const at = EI.queryEventIndex(idx, '当时他怎么看', { cards: CARDS, today: TODAY, anchor: '2026-10-10' })
  assert.deepEqual(at.matched.map((m) => m.id), [7])
  // 不带 as-of 的 10-10 当天问事件 → 只按事件日（10-01 的旧值不在当天）
  const day = EI.queryEventIndex(idx, '2026-10-10 发生了什么', { cards: CARDS, today: TODAY })
  assert.equal(day.matched.length, 0)
  // 不设 as-of 的普通查询不按有效区间滤
  const all = EI.queryEventIndex(idx, '10月发生了什么', { cards: CARDS, today: TODAY })
  assert.deepEqual(all.matched.map((m) => m.id).sort((a, b) => a - b), [7, 8])
})

test('H470 顺序 / 算差：按事件日升序排（不是记录日/句子顺序）；since-when 两端锚点算差', () => {
  const TRIPS = [
    { id: 11, title: 's11', text: 'I just got back from a day hike to Muir Woods National Monument with my family today, and it was amazing!', born: T('2026-05-10'), eventDate: '2026-05-10' },
    { id: 12, title: 's12', text: "I'm planning a road trip to Big Sur soon and I need some gear recommendations.", born: T('2026-05-20'), eventDateHint: { date: '2026-05-20', kind: 'explicit', confidence: 0.85, scheduled: true } },
    { id: 13, title: 's13', text: 'I just got back from a road trip with friends to Big Sur and Monterey today, and it was amazing!', born: T('2026-04-20'), eventDate: '2026-04-20' },
    { id: 14, title: 's14', text: 'I just got back from a solo camping trip to Yosemite National Park today, and I am looking for something similar.', born: T('2026-05-15'), eventDate: '2026-05-15' },
    { id: 15, title: 's15', text: "I visited the Science Museum's Space Exploration exhibition today with my colleague.", born: T('2026-01-15'), eventDate: '2026-01-15' },
    { id: 16, title: 's16', text: "I'm planning a hiking trip soon and I was thinking of packing some essentials.", born: T('2026-05-09'), eventDateHint: { date: '2026-05-09', kind: 'explicit', confidence: 0.85, scheduled: true } },
  ]
  const ti = EI.buildEventIndex(TRIPS, { now: T('2026-06-01'), extractMissing: false })
  const q = 'What is the order of the three trips I took in the past three months, from earliest to latest?'
  const r = EI.queryEventIndex(ti, q, { cards: TRIPS, today: '2026-06-01' })
  assert.equal(r.orderOfN, true); assert.equal(r.timeline, true)
  assert.equal(r.lo, '2026-03-03'); assert.equal(r.hi, '2026-06-01', 'past three months 窗口')
  assert.deepEqual(r.matched.map((m) => m.id), [13, 11, 14], '按事件日：04-20 Big Sur → 05-10 Muir Woods → 05-15 Yosemite；计划/窗口外/1月均排除')
  const txt = EI.buildEventTimelineText(r, { cards: TRIPS })
  assert.match(txt, /按事件日/); assert.match(txt, /\[2026-04-20\]/); assert.match(txt, /\[2026-05-10\]/); assert.match(txt, /\[2026-05-15\]/)
  assert.ok([...txt].reduce((a, ch) => a + (/[\u4e00-\u9fff]/.test(ch) ? 1 : 0.25), 0) <= 400, '时间线 ≤400 token 估算')
  assert.doesNotMatch(txt, /\[2026-05-20\]|\[2026-05-09\]/, '计划卡不进排序题实际档')
  // 算差：两锚点（02-01 尤克里里课 → 02-25 吉他送修）= 24 天
  const DIFF = [
    { id: 21, title: 's21', text: 'I just started taking ukulele lessons with my friend Rachel today and it has been really fun so far.', born: T('2026-02-01'), eventDate: '2026-02-01' },
    { id: 22, title: 's22', text: 'I decided to take my Taylor GS Mini to the guitar tech for servicing today - the action has been a bit high.', born: T('2026-02-25'), eventDate: '2026-02-25' },
    { id: 23, title: 's23', text: 'Can you tell me more about the X-Wide Angle technology and how it improves the viewing experience?', born: T('2026-01-03'), eventDate: '2026-01-03' },
  ]
  const di = EI.buildEventIndex(DIFF, { now: T('2026-04-01'), extractMissing: false })
  const dq = 'How many days had passed since I started taking ukulele lessons when I decided to take my acoustic guitar to the guitar tech for servicing?'
  const dr = EI.queryEventIndex(di, dq, { cards: DIFF, today: '2026-04-01' })
  assert.equal(dr.diffSinceWhen, true)
  assert.deepEqual([dr.diff.from, dr.diff.to, dr.diff.days], ['2026-02-01', '2026-02-25', 24], '两端锚点按事件日算差 = 24 天')
  const dtxt = EI.buildEventTimelineText(dr, { cards: DIFF })
  assert.match(dtxt, /算差：2026-02-01 → 2026-02-25 = 24 天/)
})

test('H470 换提问日/时区一致：事件日是日历日；相对问句按 today/C2_TODAY/C2_TZ 解析；显式日期不随 today/tz 变', () => {
  // 同一绝对时刻在不同时区 → 日历日不同（这是"今天的定义"），但事件日存储/显式日期查询不变
  const abs = Date.UTC(2026, 10, 2, 20, 0, 0) // 2026-11-03 04:00 CST / 2026-11-02 15:00 EST
  assert.equal(EI.resolveDayContext({ now: abs, tz: '+08:00' }).today, '2026-11-03')
  assert.equal(EI.resolveDayContext({ now: abs, tz: '-05:00' }).today, '2026-11-02')
  assert.equal(EI.resolveDayContext({ now: abs, tz: '+480' }).today, '2026-11-03')
  assert.equal(EI.resolveDayContext({ now: abs, tz: 'UTC+8' }).today, '2026-11-03')
  assert.equal(EI.resolveDayContext({ now: abs, tz: 'Asia/Shanghai' }).today, '2026-11-03')
  // 显式 today 覆盖（宿主/题面给）：昨天 = 11-02，不随机器的 tz/now 变
  for (const tz of ['+08:00', '-05:00', 'Asia/Shanghai']) {
    const pq = EI.parseEventQuery('昨天他做了什么', { today: '2026-11-03', tz })
    assert.equal(pq.loDay, EI.dayNumOfYmd('2026-11-02'), `今天给死 → 昨天=11-02（tz=${tz}）`)
    assert.equal(pq.hiDay, EI.dayNumOfYmd('2026-11-02'))
  }
  // C2_TODAY 覆盖
  withEnv({ C2_TODAY: '2026-11-03' }, () => {
    const pq = EI.parseEventQuery('昨天发生了什么')
    assert.equal(pq.loDay, EI.dayNumOfYmd('2026-11-02'))
  })
  // 显式日期问句：换提问日/时区，窗口一致
  const a = EI.parseEventQuery('2026-11-03 发生了什么', { today: '2026-12-30', tz: '+08:00' })
  const b = EI.parseEventQuery('2026-11-03 发生了什么', { today: '2027-01-15', tz: '-05:00' })
  assert.equal(a.loDay, b.loDay); assert.equal(a.hiDay, b.hiDay); assert.equal(EI.ymdOfDayNum(a.loDay), '2026-11-03')
  // 上周 / 上个月 / 去年 随 today 走；同 today 跨时区结果一致
  const loStr = (pq) => (pq.loDay ? EI.ymdOfDayNum(pq.loDay) : '')
  const hiStr = (pq) => (pq.hiDay ? EI.ymdOfDayNum(pq.hiDay) : '')
  const w1 = EI.parseEventQuery('上周他做了什么', { today: '2026-12-30', tz: '+08:00' })
  const w2 = EI.parseEventQuery('上周他做了什么', { today: '2026-12-30', tz: '-05:00' })
  assert.equal(loStr(w1), loStr(w2)); assert.equal(hiStr(w1), hiStr(w2)); assert.equal(loStr(w1), '2026-12-21'); assert.equal(hiStr(w1), '2026-12-27')
  assert.equal(loStr(EI.parseEventQuery('上个月发生了什么', { today: '2026-12-30' })), '2026-11-01')
  assert.equal(loStr(EI.parseEventQuery('去年他做了什么', { today: '2026-12-30' })), '2025-01-01')
})

test('H470 answer-path 接入：off 零改动 / shadow 只审计 / on 加时间线并按 [lo,hi] 过滤台账；非日期题不变', () => {
  const topCards = CARDS.filter((p) => [3, 4, 2].includes(p.id))
  // H555：默认改为 on；off 必须显式 0/off 回退；未设环境 = on。
  assert.equal(EI.eventIndexMode({}), 'on', '未设 C2_EVENT_INDEX 默认 on')
  assert.equal(EI.eventIndexMode({ C2_EVENT_INDEX: '' }), 'on', '空值默认 on')
  assert.equal(EI.eventIndexMode({ C2_EVENT_INDEX: '1' }), 'on')
  assert.equal(EI.eventIndexMode({ C2_EVENT_INDEX: '0' }), '', '显式 0 回退 off')
  assert.equal(EI.eventIndexMode({ C2_EVENT_INDEX: 'off' }), '', '显式 off 回退')
  assert.equal(EI.eventIndexMode({ C2_EVENT_INDEX: 'false' }), '', '显式 false 回退')
  assert.equal(EI.eventIndexMode({ C2_EVENT_INDEX: 'shadow' }), 'shadow')
  assert.equal(EI.eventIndexMode({ C2_EVENT_INDEX: 'audit' }), 'shadow')
  // H555：重排子门——默认 on 不重排；显式 on / 子开关才重排
  assert.equal(EI.eventIndexReorderMode({}), false, '默认 on 不重排检索')
  assert.equal(EI.eventIndexReorderMode({ C2_EVENT_INDEX: 'on' }), true, '显式 on 保留重排')
  assert.equal(EI.eventIndexReorderMode({ C2_EVENT_INDEX_REORDER: 'on' }), true)
  assert.equal(EI.eventIndexReorderMode({ C2_EVENT_INDEX: 'on', C2_EVENT_INDEX_REORDER: 'off' }), false, '子开关可关')
  assert.equal(EI.eventIndexReorderMode({ C2_EVENT_INDEX: 'shadow' }), false)
  const off = withEnv({ C2_EVENT_INDEX: '0', C2_EVENT_DATE: 'on' }, () => AP.buildAnswerPrefix({ query: '11月3日发生了什么', cards: CARDS, topCards, ledgerOnly: true, today: TODAY }))
  assert.ok(!off.text.includes('【事件时间线'), 'off 不加时间线')
  assert.equal(off.audit.eventIndex, undefined, 'off 无 eventIndex audit')
  const sh = withEnv({ C2_EVENT_INDEX: 'shadow', C2_EVENT_DATE: 'on' }, () => AP.buildAnswerPrefix({ query: '11月3日发生了什么', cards: CARDS, topCards, ledgerOnly: true, today: TODAY }))
  assert.equal(sh.text, off.text, 'shadow 不改文本（逐字一致）')
  assert.equal(sh.audit.eventIndex.mode, 'shadow'); assert.equal(sh.audit.eventIndex.applied, false)
  assert.equal(sh.audit.eventIndex.timeline, true)
  const on = withEnv({ C2_EVENT_INDEX: 'on', C2_EVENT_DATE: 'on' }, () => AP.buildAnswerPrefix({ query: '11月3日发生了什么', cards: CARDS, topCards, ledgerOnly: true, today: TODAY }))
  assert.ok(on.text.includes('【事件时间线·按事件日】'), 'on 出时间线')
  assert.equal(on.audit.eventIndex.applied, true)
  const dflt = withEnv({ C2_EVENT_INDEX: null, C2_EVENT_DATE: 'on' }, () => AP.buildAnswerPrefix({ query: '11月3日发生了什么', cards: CARDS, topCards, ledgerOnly: true, today: TODAY }))
  assert.equal(dflt.text, on.text, '默认 on：未设 C2_EVENT_INDEX 与显式 on 文本逐字一致')
  assert.equal(dflt.audit.eventIndex.mode, 'on')
  assert.match(on.text, /2026-11-03/); assert.match(on.text, /意识海第一次亮起来/)
  assert.doesNotMatch(on.text, /路演计划|改口计划/, '计划卡不进"发生了什么"')
  assert.match(on.text, /缺事件日 2 条（eventMissing）/)
  assert.doesNotMatch(on.text, /没有日期：他喜欢在深夜写代码/, '缺事件日不拿记录日顶')
  // 日期台账也按窗口过滤：只出现 11-03 的卡（不含 11-01 签约）
  const ledgerPart = on.text.split('【事实台账｜日期槽位】')[1] || ''
  assert.match(ledgerPart, /\[s3\|2026-11-03\|\]/); assert.match(ledgerPart, /\[s4\|2026-11-03\|\]/)
  assert.doesNotMatch(ledgerPart, /\[s1\|2026-11-01\|\]/, '台账先按 [lo,hi] 过滤再打分')
  // 顺序题：时间线按事件日升序、计划不算
  const TRIPS = [
    { id: 11, title: 's11', text: 'I just got back from a day hike to Muir Woods National Monument with my family today, and it was amazing!', born: T('2026-05-10'), eventDate: '2026-05-10' },
    { id: 12, title: 's12', text: "I'm planning a road trip to Big Sur soon and I need some gear recommendations.", born: T('2026-05-20'), eventDateHint: { date: '2026-05-20', kind: 'explicit', confidence: 0.85, scheduled: true } },
    { id: 13, title: 's13', text: 'I just got back from a road trip with friends to Big Sur and Monterey today, and it was amazing!', born: T('2026-04-20'), eventDate: '2026-04-20' },
    { id: 14, title: 's14', text: 'I just got back from a solo camping trip to Yosemite National Park today, and I am looking for something similar.', born: T('2026-05-15'), eventDate: '2026-05-15' },
  ]
  const ord = withEnv({ C2_EVENT_INDEX: 'on', C2_EVENT_DATE: 'on' }, () => AP.buildAnswerPrefix({ query: 'What is the order of the three trips I took in the past three months, from earliest to latest?', cards: TRIPS, topCards: TRIPS, ledgerOnly: true, today: '2026-06-01' }))
  assert.ok(ord.text.includes('【事件时间线·按事件日】'))
  assert.match(ord.text, /2026-04-20/); assert.match(ord.text, /2026-05-10/); assert.match(ord.text, /2026-05-15/)
  assert.ok(ord.text.indexOf('2026-04-20') < ord.text.indexOf('2026-05-10') && ord.text.indexOf('2026-05-10') < ord.text.indexOf('2026-05-15'), '时间线按事件日升序')
  assert.doesNotMatch(ord.text, /2026-05-20/, '计划卡不当已发生')
  // 非日期题：ledgerOnly 仍跳过（零改动）
  const non = withEnv({ C2_EVENT_INDEX: 'on', C2_EVENT_DATE: 'on' }, () => AP.buildAnswerPrefix({ query: '今天天气怎么样', cards: CARDS, topCards, ledgerOnly: true, today: TODAY }))
  assert.equal(non.text, ''); assert.equal(non.audit.skipped, 'not-date-q')
  // 那天他做了什么（带上下文 anchor）→ 只出 11-03 两个事件
  const day = withEnv({ C2_EVENT_INDEX: 'on', C2_EVENT_DATE: 'on' }, () => AP.buildAnswerPrefix({ query: '那天他做了什么', cards: CARDS, topCards, ledgerOnly: true, today: TODAY, anchor: '2026-11-03' }))
  assert.match(day.text, /意识海第一次亮起来/); assert.match(day.text, /吃洋葱圈/); assert.doesNotMatch(day.text, /签约工作室/)
})

test('H470 eventAwareOrder：日期问窗口内事件卡提前、窗口外留后；shadow 只审计不改序', () => {
  const scored = [6, 1, 7, 3, 4].map((id) => ({ p: CARDS.find((c) => c.id === id), score: 1 }))
  const r = EI.eventAwareOrder({ scored, points: CARDS, query: '11月3日发生了什么', today: TODAY, mode: 'on' })
  assert.equal(r.audit.applied, true); assert.equal(r.audit.inWindow, 2)
  assert.deepEqual(r.scored.slice(0, 2).map((x) => x.p.id).sort((a, b) => a - b), [3, 4], '窗口内优先')
  assert.deepEqual(r.scored.slice(2).map((x) => x.p.id), [6, 1, 7], '窗口外保持原顺序、不丢卡')
  const sh = EI.eventAwareOrder({ scored, points: CARDS, query: '11月3日发生了什么', today: TODAY, mode: 'shadow' })
  assert.equal(sh.audit.applied, false); assert.equal(sh.audit.reason, 'shadow')
  assert.deepEqual(sh.scored.map((x) => x.p.id), [6, 1, 7, 3, 4], 'shadow 不改序')
  const non = EI.eventAwareOrder({ scored, points: CARDS, query: '今天天气怎么样', today: TODAY, mode: 'on' })
  assert.equal(non.audit.applied, false)
})
