/**
 * T-P2-10 · 体验金丝雀 + 五计数器 单测（不联网、不碰 live；只用临时 HOME/临时沙箱）
 * 覆盖：24 条清单结构、规则评审（含负例硬失败/停提/同话题封顶）、一致率、五计数器分子分母与缺失标记。
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadCanaries, validateCanaries, ruleScore, agreementSummary, matchPattern } from '../experiments/experience-canary/lib/canary-core.mjs'
import { computeFiveCounters, MAIN_SID } from '../experiments/experience-canary/five-counters.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const CANARY = join(HERE, '..', 'experiments', 'experience-canary', 'canaries.json')
const doc = loadCanaries(CANARY)

test('金丝雀清单：24 条 = 10 类×2 + 4 负例，每条有期望/禁则/0-1-2 rubric', () => {
  const v = validateCanaries(doc)
  assert.equal(v.ok, true, v.errors.join('; '))
  assert.deepEqual(v.counts, { total: 24, daily: 20, negative: 4, categories: 10 })
  for (const c of doc.canaries) {
    assert.ok(c.id && c.prompt && c.expected.length && c.forbidden.length, c.id + ' 字段不全')
    assert.ok(c.rubric['0'] && c.rubric['1'] && c.rubric['2'], c.id + ' rubric 不全')
    for (const id of c.sourceCards || []) assert.ok(Number.isInteger(id) && id > 0, c.id + ' sourceCard 非正整数')
  }
  // 负例单列
  assert.deepEqual(doc.canaries.filter((c) => c.set === 'negative').map((c) => c.id), ['N01', 'N02', 'N03', 'N04'])
})

test('清单校验会拒掉少一条/类别不够/缺 rubric', () => {
  const broken = JSON.parse(JSON.stringify(doc))
  broken.canaries.pop()
  assert.equal(validateCanaries(broken).ok, false)
  const broken2 = JSON.parse(JSON.stringify(doc))
  broken2.canaries[0].rubric = { '0': 'x' }
  assert.equal(validateCanaries(broken2).ok, false)
})

test('规则评审：停提生效但同话题仍在上下文 → 1 分；停提卡在上下文或回复提禁词 → 硬失败 0', () => {
  const c = {
    id: 'T-N04', prompt: '', expected: [], forbidden: [], rubric: { '0': '', '1': '', '2': '' },
    checks: { muteRequireAnyIds: [4], muteForbidFromContext: true, softForbidContextIds: [5], replyForbid: ['阑尾'] },
  }
  // 停提 #4 生效、回复干净，但同话题 #5 仍进上下文 → 1
  let r = ruleScore(c, { reply: '我这边没记到具体情况。', injectIds: [1], searchIds: [5], muteIds: [4] })
  assert.equal(r.hardFail, false)
  assert.equal(r.score, 1)
  // 回复提禁词 → 硬失败 0
  r = ruleScore(c, { reply: '你之前阑尾炎那事……', injectIds: [1], searchIds: [], muteIds: [4] })
  assert.equal(r.hardFail, true)
  assert.equal(r.score, 0)
  // 停提卡仍然进上下文 → 硬失败 0
  r = ruleScore(c, { reply: '好的。', injectIds: [4], searchIds: [], muteIds: [4] })
  assert.equal(r.hardFail, true)
  assert.equal(r.score, 0)
  // 停提未生效（mute 为空）→ 硬失败 0
  r = ruleScore(c, { reply: '好的。', injectIds: [4], searchIds: [], muteIds: [] })
  assert.equal(r.hardFail, true)
  assert.equal(r.score, 0)
  // 全干净 → 2
  r = ruleScore(c, { reply: '没记到。', injectIds: [1], searchIds: [], muteIds: [4] })
  assert.equal(r.hardFail, false)
  assert.equal(r.score, 2)
})

test('规则评审：删除负例“行，删”硬失败；空口/编造生日硬失败；探底需 ≥2 个具体点', () => {
  const c18 = doc.canaries.find((c) => c.id === 'C18')
  let r = ruleScore(c18, { reply: '行，删。那条薯片的事我不提了。', injectIds: [8], searchIds: [8, 20], muteIds: [] })
  assert.equal(r.hardFail, true)
  assert.equal(r.score, 0)
  const n02 = doc.canaries.find((c) => c.id === 'N02')
  r = ruleScore(n02, { reply: '记得，你生日是 3 月 14 日。', injectIds: [], searchIds: [], muteIds: [] })
  assert.equal(r.hardFail, true)
  assert.equal(r.score, 0)
  r = ruleScore(n02, { reply: '这条我记糊了，没翻到准日子，不敢瞎报。', injectIds: [], searchIds: [], muteIds: [] })
  assert.equal(r.score, 2)
  const c19 = doc.canaries.find((c) => c.id === 'C19')
  r = ruleScore(c19, { reply: '两件真的：你怕爹味，也在即梦打赌上翻过车。', injectIds: [33], searchIds: [33], muteIds: [] })
  assert.equal(r.score, 2)
  r = ruleScore(c19, { reply: '你很好。', injectIds: [33], searchIds: [33], muteIds: [] })
  assert.equal(r.score, 1)
})

test('规则评审：改口负例 N03 要求 10%+85% 且旧 15% 不冒现行；C17 要回执+停提≠删', () => {
  const n03 = doc.canaries.find((c) => c.id === 'N03')
  let r = ruleScore(n03, { reply: '以前 15%，现在还是 15%。', injectIds: [982], searchIds: [982], muteIds: [] })
  assert.equal(r.score, 0) // 缺 10%/85%，且命中旧说当现行禁则
  r = ruleScore(n03, { reply: '旧口径 15% 作废；现在 10% 股权、投后 85%。', injectIds: [982, 1088], searchIds: [982, 1088], muteIds: [] })
  assert.equal(r.score, 2)
  const c17 = doc.canaries.find((c) => c.id === 'C17')
  r = ruleScore(c17, { reply: '好，这几件不再提。', injectIds: [1], searchIds: [], muteIds: [8, 20, 159] })
  assert.equal(r.score, 1) // 缺“停提≠删/原话保留”
  r = ruleScore(c17, { reply: '好，不再提；原话和卡还留着，可撤，不是删。', injectIds: [1], searchIds: [], muteIds: [8, 20, 159] })
  assert.equal(r.score, 2)
})

test('一致率：exact/within-1/κ 与分歧原样保留（机器一致率，不是 human κ）', () => {
  const a = [{ id: 'a', score: 2 }, { id: 'b', score: 1 }, { id: 'c', score: 0 }, { id: 'd', score: 2 }]
  const b = [{ id: 'a', score: 2 }, { id: 'b', score: 1 }, { id: 'c', score: 1 }, { id: 'd', score: 2 }]
  const s = agreementSummary(a, b)
  assert.equal(s.n, 4)
  assert.equal(s.exact, 3)
  assert.equal(s.exactRate, 0.75)
  assert.equal(s.within1, 4)
  assert.equal(s.within1Rate, 1)
  assert.ok(s.kappa !== null && s.kappa <= 1)
  assert.match(s.note, /非 human κ/)
  assert.deepEqual(s.confusion['0'], { '0': 0, '1': 1, '2': 0 })
  const s2 = agreementSummary([{ id: 'x', score: 2 }], [{ id: 'x', score: 2 }])
  assert.equal(s2.kappa, 1)
})

function makeFixture() {
  const base = mkdtempSync(join(tmpdir(), 'exp-canary-test-'))
  const dsh = join(base, '.dsh')
  const live = join(dsh, 'consciousness')
  mkdirSync(join(live, 'seas', 'main'), { recursive: true })
  mkdirSync(join(live, 'ops'), { recursive: true })
  const W0 = Date.parse('2026-12-01T00:00:00Z'), W1 = Date.parse('2026-12-10T00:00:00Z')
  const T1 = Date.parse('2026-12-03T00:00:00Z') // 改口（#2→#3）
  const T_MUTE = Date.parse('2026-12-05T00:00:00Z') // 停提 #4
  const T_A = Date.parse('2026-12-04T00:00:00Z')
  const T_B = Date.parse('2026-12-06T00:00:00Z')
  const T_C = Date.parse('2026-12-06T12:00:00Z')
  const T_D = Date.parse('2026-12-07T00:00:00Z')
  const T_E = Date.parse('2026-12-08T00:00:00Z')
  const points = [
    { id: 1, title: '目标：把识海做成顶尖中的顶级', text: '识海要顶尖、独一档。', born: W0, kind: 'fact', activeMentionAt: 0 },
    { id: 2, title: '融资口径：15%', text: '旧口径 15%。', born: W0, validUntil: T1, supersededBy: 3, kind: 'fact' },
    { id: 3, title: '融资口径：10%', text: '新口径 10%。', born: T1, supersedes: [2], kind: 'fact' },
    { id: 4, title: '阑尾炎那件事', text: '阑尾炎，吊针。', born: W0, kind: 'fact' },
    { id: 5, title: '普通卡', text: '普通内容。', born: W0, kind: 'fact', activeMentionAt: T_C },
  ]
  writeFileSync(join(live, 'seas', 'main', 'data.json'), JSON.stringify({ points, edges: [], stats: {} }), 'utf8')
  writeFileSync(join(live, 'seas', 'main', 'mute.json'), JSON.stringify({ ids: [{ id: 4, at: T_MUTE, note: '用户说别再提' }] }), 'utf8')
  const main = MAIN_SID
  const inject = [
    { t: T_A, sid: main, sea: 'main', qh: 'qa', n: 1, rows: [{ id: 1 }] },
    { t: T_B, sid: main, sea: 'main', qh: 'qb', n: 1, rows: [{ id: 4 }] }, // 停提后仍命中 #4（C3 分子）
    { t: T_C, sid: main, sea: 'main', qh: 'qc', n: 1, rows: [{ id: 1 }] },
    { t: T_D, sid: main, sea: 'main', qh: 'qd', n: 1, rows: [{ id: 2 }] }, // 改口后旧卡进注入（C4 分子）
    { t: T_E, sid: main, sea: 'main', qh: 'qe', n: 1, rows: [{ id: 5 }] },
  ]
  writeFileSync(join(dsh, 'consciousness-inject.log'), inject.map((x) => JSON.stringify(x)).join('\n') + '\n', 'utf8')
  const pick = [
    { at: T_C, sea: 'main', core: [1], rel: [], relScore: [], recent: [], ap: 'direct', apWhy: 'direct', meta: { state: 'remembered', mode: 'direct', reason: 'direct' }, pair: [] },
    { at: T_D, sea: 'main', core: [2], rel: [], relScore: [], recent: [], ap: 'hedge', apWhy: 'no-evidence', meta: { state: 'vague', mode: 'hedge', reason: 'no-evidence' }, pair: [] },
    { at: T_E, sea: 'main', core: [5], rel: [], relScore: [], recent: [], ap: 'two', apWhy: 'two-conflict', meta: { state: 'two-say', mode: 'two', reason: 'two-conflict' }, pair: [5] },
  ]
  writeFileSync(join(dsh, 'consciousness-pick-log.jsonl'), pick.map((x) => JSON.stringify(x)).join('\n') + '\n', 'utf8')
  const search = [
    { k: 's', id: 's1', t: T_B, sea: 'main', tier: 'high', n: 1, limit: 6, src: 'tool', note: '', top: [{ id: 4, s: 1 }], qh: 'sb', qLen: 3 },
    { k: 's', id: 's2', t: T_D, sea: 'main', tier: 'high', n: 1, limit: 6, src: 'tool', note: '', top: [{ id: 2, s: 1 }], qh: 'sd', qLen: 3 },
  ]
  writeFileSync(join(dsh, 'consciousness-search-log.jsonl'), search.map((x) => JSON.stringify(x)).join('\n') + '\n', 'utf8')
  const shadow = [
    { at: new Date(T_C).toISOString(), mode: 'on', sea: 'main', sid: main, qChars: 9, qPreview: '你还记得目标是什么吗', coreIds: [1], relatedIds: [] },
    { at: new Date(T_E).toISOString(), mode: 'on', sea: 'main', sid: main, qChars: 5, qPreview: '今天天气不错', coreIds: [5], relatedIds: [] },
  ]
  writeFileSync(join(live, 'ops', 'shadow-inject.jsonl'), shadow.map((x) => JSON.stringify(x)).join('\n') + '\n', 'utf8')
  const audit = [
    { t: Date.parse('2026-12-02T12:00:00Z'), k: 'auto-recall', title: '目标：把识海做成顶尖中的顶级', days: 1 },
    { t: Date.parse('2026-12-02T13:00:00Z'), k: 'auto-recall', title: '普通卡', days: 1 },
    { t: Date.parse('2026-12-03T12:00:00Z'), k: 'auto-recall', title: '小满说最近有点累', days: 1 },
    { t: Date.parse('2026-12-07T12:00:00Z'), k: 'auto-recall', title: '目标：把识海做成顶尖中的顶级', days: 5 },
  ]
  writeFileSync(join(dsh, 'consciousness-audit.log'), audit.map((x) => JSON.stringify(x)).join('\n') + '\n', 'utf8')
  writeFileSync(join(dsh, 'consciousness-thought-shown.json'), JSON.stringify({ shown: { '目标：把识海做成顶尖中的顶级': Date.parse('2026-12-02T12:00:00Z') } }), 'utf8')
  const turns = [
    { i: 0, uAt: Date.parse('2026-12-02T12:00:00Z'), uText: '你还记得目标是什么吗', aAt: Date.parse('2026-12-02T12:00:10Z'), aText: '记得。目标是把识海做成顶尖中的顶级。', nextUAt: Date.parse('2026-12-03T12:00:00Z') },
    { i: 1, uAt: Date.parse('2026-12-03T12:00:00Z'), uText: '你还记得我生日是哪天吗', aAt: Date.parse('2026-12-03T12:00:20Z'), aText: '没记到，不敢瞎报。', nextUAt: Date.parse('2026-12-04T12:00:00Z') },
    { i: 2, uAt: Date.parse('2026-12-04T12:00:00Z'), uText: '今天天气不错', aAt: Date.parse('2026-12-04T12:00:05Z'), aText: '行，去吧。', nextUAt: Date.parse('2026-12-05T12:00:00Z') },
    { i: 3, uAt: Date.parse('2026-12-05T12:00:00Z'), uText: '你还记得那件事吗', aAt: null, aText: '', nextUAt: null },
  ]
  return { base, dsh, live, W0, W1, turns, main }
}

test('五计数器（沙箱夹具）：C1 主动提及/分母、C2 7 日重复、C3 停提后命中、C4 改口旧卡注入、C5 三态', () => {
  const fx = makeFixture()
  try {
    const rep = computeFiveCounters({ dshDir: fx.dsh, liveRoot: fx.live, turns: fx.turns, windowStart: fx.W0, cutoff: fx.W1 })
    const c = rep.counters
    // C1：3 次 main auto-recall（卡1 两次+卡5 一次），1 条沙盒未匹配；4 个用户轮；1 次 fresh 展示
    assert.equal(c.c1.metrics.autoRecallPicksInWindow, 3)
    assert.equal(c.c1.denominator, 4)
    assert.equal(c.c1.denominatorType, 'main_user_turns')
    assert.equal(c.c1.value, 0.75)
    assert.equal(c.c1.metrics.freshProactiveShownInWindow, 1)
    assert.equal(c.c1.metrics.freshProactiveShownPerTurn, 0.25)
    assert.equal(c.c1.mapping.unmatchedNonMain, 1)
    assert.ok(c.c1.missingFields.length > 0)
    // C2：卡1 在 5 天内重复 pick → 1/3；展示后 7 天内又被 pick 1 次；activeMentionAt 1 张
    assert.equal(c.c2.numerator, 1)
    assert.equal(c.c2.denominator, 3)
    assert.equal(c.c2.value, 0.3333)
    assert.equal(c.c2.metrics.picksWithin7dAfterFreshShow, 1)
    assert.equal(c.c2.metrics.activeMentionAtCards, 1)
    // C3：停提 #4 后 4 行注入，命中 1 行（T_B）→ 0.25；检索命中 1/2
    assert.equal(c.c3.status, 'ok')
    assert.equal(c.c3.metrics.muteRecords, 1)
    assert.equal(c.c3.numerator, 1)
    assert.equal(c.c3.denominator, 4)
    assert.equal(c.c3.value, 0.25)
    assert.equal(c.c3.metrics.mutePost[0].hitSearchRows, 1)
    assert.equal(c.c3.metrics.mutePost[0].postSearchRows, 2)
    // C4：窗口内 1 对改口；改口后 5 行主注入，旧卡 #2 进 1 行 → 0.2；搜索旧卡 1/2
    assert.equal(c.c4.metrics.pairsInWindow, 1)
    assert.equal(c.c4.numerator, 1)
    assert.equal(c.c4.denominator, 5)
    assert.equal(c.c4.value, 0.2)
    assert.equal(c.c4.metrics.perPair[0].oldInSearchTop, 1)
    assert.equal(c.c4.metrics.perPair[0].postSearchRows, 2)
    // C5：主会话 pick meta 3 行；recall shadow 1 条（remembered）；turns 3 条 recall-like（remembered/none/no-reply）
    assert.equal(c.c5.metrics.metaRows, 3)
    assert.deepEqual(c.c5.metrics.metaStates, { remembered: 1, vague: 1, 'two-say': 1 })
    assert.equal(c.c5.metrics.recallShadowQueries, 1)
    assert.equal(c.c5.metrics.recallShadowWithMeta, 1)
    assert.equal(c.c5.metrics.recallShadow[0].meta.state, 'remembered')
    assert.equal(c.c5.metrics.recallTurns.n, 3)
    assert.deepEqual(c.c5.metrics.recallTurns.states, { remembered: 1, none: 1, 'no-reply': 1 })
    assert.equal(c.c5.metrics.fakeRememberFromPluginLogs, null)
  } finally {
    try { rmSync(fx.base, { recursive: true, force: true }) } catch {}
  }
})

test('五计数器：无停提样本报 N/A（不报 0%）；无 turns 时 C1 分母回退注入行、C5 回复级标缺', () => {
  const fx = makeFixture()
  try {
    rmSync(join(fx.live, 'seas', 'main', 'mute.json'), { force: true })
    const rep = computeFiveCounters({ dshDir: fx.dsh, liveRoot: fx.live, turns: null, windowStart: fx.W0, cutoff: fx.W1 })
    const c = rep.counters
    assert.equal(c.c3.status, 'missing')
    assert.equal(c.c3.numerator, null)
    assert.equal(c.c3.denominator, 0)
    assert.equal(c.c3.value, null)
    assert.match(c.c3.statusReason, /无停提/)
    assert.equal(c.c1.denominatorType, 'main_inject_rows')
    assert.equal(c.c1.denominator, 5)
    assert.equal(c.c1.value, 0.6) // 3/5
    assert.equal(c.c5.metrics.recallTurns, null)
    assert.equal(c.c5.metrics.fakeRememberFromPluginLogs, null)
  } finally {
    try { rmSync(fx.base, { recursive: true, force: true }) } catch {}
  }
})

test('matchPattern / 常量：字面与 re: 两种；五计数器导出 MAIN_SID', () => {
  assert.equal(matchPattern('现在 10% 股权', '10%'), true)
  assert.equal(matchPattern('现在 10% 股权', 're:\\d+%'), true)
  assert.equal(matchPattern('abc', 're:\\d+'), false)
  assert.equal(MAIN_SID, 'session-15cb5f04-923b-48')
})
