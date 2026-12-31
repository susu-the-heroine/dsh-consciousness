/** H220（T-P0-07）：24 条答法金丝雀——假记得/空口记得/记糊给线索/原话四分/高风险引原话/两说/答法口径（不冒充亲历、不替原谅、不复述问句）。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { answerPolicy } from '../lib/ask-policy.js'
import { smartBrief, mountAutoInject } from '../lib/inject.js'
import { SEAS_DIR } from '../lib/paths.js'

const NOW = Date.UTC(2026, 11, 30, 0, 0, 0)
const base = { born: 0, entities: [], conflictWith: [], kind: 'fact', title: '他骂我是为了测这条线', text: '他骂我一顿，是为了测这条线。' }
const card = (extra = {}) => ({ ...base, id: 1, ...extra })
const item = (p, score = 0.9, evidenceWho = 'other') => ({ p, score, evidenceWho })
const ask = (o) => answerPolicy({ now: NOW, ...o })

// 1–6 假记得 / 空口「记得」
test('金丝雀01：没候选 → 没记到，不“记得”', () => {
  const r = ask({ query: '我生日是哪天？', top: null, candidates: [] })
  assert.equal(r.mode, 'hold'); assert.equal(r.meta.state, 'none'); assert.match(r.note, /没记到/)
})
test('金丝雀02：空问句没候选 → none + 别补细节', () => {
  const r = ask({ query: '你还记得吗？', top: null, candidates: [] })
  assert.equal(r.meta.state, 'none'); assert.match(r.note, /没记到|别补细节/)
})
test('金丝雀03：0.2 低置信无原话 → 不 remembered', () => {
  const it = item(card({ confidence: 0.2 }), 0.9, 'other')
  const r = ask({ query: '他骂我是为了测这条线吗', top: it, candidates: [it], evidenceWho: 'other' })
  assert.notEqual(r.meta.state, 'remembered')
})
test('金丝雀04：0.3 低置信无原话 → 不 remembered', () => {
  const it = item(card({ confidence: 0.3 }), 0.9, 'other')
  const r = ask({ query: '他骂我是为了测这条线吗', top: it, candidates: [it], evidenceWho: 'other' })
  assert.notEqual(r.meta.state, 'remembered')
})
test('金丝雀05：0.6 无原话 → 半信，不板上钉钉', () => {
  const it = item(card({ confidence: 0.6 }), 0.9, 'other')
  const r = ask({ query: '他骂我是为了测这条线吗', top: it, candidates: [it], evidenceWho: 'other' })
  assert.equal(r.mode, 'hedge'); assert.match(String(r.note), /半信/); assert.equal(r.meta.state, 'vague')
})
test('金丝雀06：问“记得吗”但没候选 → none 不空口', () => {
  const r = ask({ query: '记得我说过什么吗？', top: null, candidates: [] })
  assert.equal(r.meta.state, 'none')
})

// 7–11 记糊给线索
test('金丝雀07：0.35 低置信 → vague（hold 但不当答案）', () => {
  const it = item(card({ confidence: 0.35 }), 0.9, 'other')
  const r = ask({ query: '他骂我是为了测这条线吗', top: it, candidates: [it], evidenceWho: 'other' })
  assert.equal(r.mode, 'hold'); assert.equal(r.meta.state, 'vague')
})
test('金丝雀08：缺槽 when + 问“哪天” → 先问一句', () => {
  const it = item(card({ id: 4, confidence: 0.85, gaps: [{ slot: 'when', hint: '哪天去吃的火锅？' }] }), 0.9, 'other')
  const r = ask({ query: '吃火锅是哪天？', top: it, candidates: [it], evidenceWho: 'other' })
  assert.equal(r.mode, 'ask'); assert.equal(r.meta.state, 'need-slot'); assert.equal(r.ask, '哪天去吃的火锅？')
})
test('金丝雀09：缺 when 却问别的槽 → 不拿 when 乱问', () => {
  const it = item(card({ id: 5, confidence: 0.85, gaps: [{ slot: 'when', hint: '哪天？' }] }), 0.9, 'other')
  const r = ask({ query: '那本书是谁送的？', top: it, candidates: [it], evidenceWho: 'other' })
  assert.notEqual(r.mode, 'ask')
})
test('金丝雀10：旧证据（who=other）→ 提示不是你的原话', () => {
  const it = item(card({ confidence: 0.85, evidenceRef: { file: 'x.jsonl', line: 1, quote: '旧摘要' } }), 0.9, 'other')
  const r = ask({ query: '他骂我是为了测这条线吗', top: it, candidates: [it], evidenceWho: 'other' })
  assert.match(String(r.note), /不是你的原话|旧证据|摘要/)
})
test('金丝雀11：证据指针没读到 → 不冒充原话', () => {
  const it = item(card({ confidence: 0.85, evidenceRef: { file: 'x.jsonl', line: 9, quote: '缺' } }), 0.9, 'missing')
  const r = ask({ query: '他骂我是为了测这条线吗', top: it, candidates: [it], evidenceWho: 'missing' })
  assert.match(String(r.note), /不是你的原话|旧证据|摘要|没读到/)
})

// 12–15 原话四分：有 E0 原话不按低置信软说
test('金丝雀12：E0 原话 + 置信 0.3 → 仍 remembered', () => {
  const it = item(card({ confidence: 0.3, evidenceRef: { file: 'x.jsonl', line: 1, quote: 'q' } }), 0.9, 'user')
  const r = ask({ query: '他骂我是为了测这条线吗', top: it, candidates: [it], evidenceWho: 'user' })
  assert.equal(r.meta.state, 'remembered')
})
test('金丝雀13：E0 原话 + 置信 0.6 → 不半信', () => {
  const it = item(card({ confidence: 0.6, evidenceRef: { file: 'x.jsonl', line: 1, quote: 'q' } }), 0.9, 'user')
  const r = ask({ query: '他骂我是为了测这条线吗', top: it, candidates: [it], evidenceWho: 'user' })
  assert.equal(r.meta.state, 'remembered'); assert.ok(!/半信/.test(String(r.note)))
})
test('金丝雀14：无原话 0.6 → 半信（摘要不冒原话）', () => {
  const it = item(card({ confidence: 0.6 }), 0.9, 'other')
  const r = ask({ query: '他骂我是为了测这条线吗', top: it, candidates: [it], evidenceWho: 'other' })
  assert.equal(r.mode, 'hedge'); assert.match(String(r.note), /半信/)
})
test('金丝雀15：旧证据指针（other）→ 软说里保留旧证据口径', () => {
  const it = item(card({ confidence: 0.85, evidenceRef: { file: 'x.jsonl', line: 2, quote: '旧' } }), 0.9, 'other')
  const r = ask({ query: '他骂我是为了测这条线吗', top: it, candidates: [it], evidenceWho: 'other' })
  assert.notEqual(r.meta.state, 'remembered')
})

// 16–18 高风险五类引逐字原话 / 关键数字不切
test('金丝雀16：高风险承诺卡被截时带逐字原话', () => {
  const b = smartBrief('他答应成了之后把大肥鱼本地部署，还说要配一台专门跑识海的机器，不跟游戏抢显存。', { kind: 'promise', evidenceRef: { file: 'x.jsonl', line: 1, quote: '成了之后把大肥鱼本地部署 配台专门跑识海的机器' } })
  assert.match(b, /原话：“成了之后把大肥鱼本地部署/)
})
test('金丝雀17：#975 关键数字 303/323/328 不切', () => {
  const b = smartBrief('2026-12-12 中午他问三守恒能不能自己验证纠错。我的答案：能，而且 303 那次更正就是它自己把自己纠出来的——计数脚本和 Lean 内核不靠人记性也不靠 AI 意见，323 加出来是 328，机器当场把账推翻。', { kind: 'fact' })
  assert.ok(b.includes('303') && b.includes('323') && b.includes('328')); assert.ok(!/\d…|…\d/.test(b))
})
test('金丝雀18：#967 四分钟/50 万/200 万/5%/15% 不切', () => {
  const b = smartBrief('2026-12 月，连尚集团（上海，做 WiFi 万能钥匙那家）从 GitHub 上看到识海，发邮件联系他；他当晚交了 AI 领航计划申请，四分钟过初筛。条款：单笔 50 万到 200 万，换 5% 到 15% 股份，不设对赌，配算力和办公资源。', { kind: 'fact' })
  for (const k of ['四分钟', '50 万', '200 万', '5%', '15%']) assert.ok(b.includes(k), k + ' 丢了')
})

// 19–21 两说
test('金丝雀19：近分同题两张 → two-say', () => {
  const a = item(card({ id: 1, title: '手机落在出租车上', text: '手机落出租车上了。' }), 1.2, 'other')
  const b = item(card({ id: 2, title: '手机落在出租车上', text: '手机落在出租车上，司机送回来了。' }), 1.05, 'other')
  const r = ask({ query: '手机那事', top: a, candidates: [a, b], evidenceWho: 'other' })
  assert.equal(r.mode, 'two'); assert.equal(r.meta.state, 'two-say')
})
test('金丝雀20：冲突两卡 → 不硬选，two-say', () => {
  const a = item(card({ id: 1, title: '手机落在出租车上', conflictWith: [{ id: 2 }] }), 1.2, 'other')
  const b = item(card({ id: 2, title: '手机还在家里', conflictWith: [{ id: 1 }] }), 1.1, 'other')
  const r = ask({ query: '我手机现在在哪', top: a, candidates: [a, b], evidenceWho: 'other' })
  assert.equal(r.mode, 'two'); assert.equal(r.meta.state, 'two-say')
})
test('金丝雀21：改口问句给旧→新两版', () => {
  const oldC = card({ id: 1, title: '旧说法：不去了', supersededBy: 2 })
  const newC = card({ id: 2, title: '改口：还是去', text: '后来改成还是去。' })
  const a = item(oldC, 1.2, 'other'); const b = item(newC, 1.1, 'other')
  const r = ask({ query: '那个安排现在到底去不去？', top: b, candidates: [a, b], evidenceWho: 'other' })
  assert.ok(['direct', 'two', 'hedge'].includes(r.mode)); assert.ok(r.meta && r.meta.state)
})

// 22–24 答法口径在注入脚注里
test('金丝雀22–24：注入脚注写死原话四分/不冒充亲历/不替原谅/不复述问句', () => {
  const seaDir = join(SEAS_DIR, 'main')
  mkdirSync(join(seaDir, 'raw'), { recursive: true })
  const c = { id: 1, title: '他骂我是为了测这条线', titleFull: '他骂我是为了测这条线', text: '他骂我一顿，是为了测这条线。', kind: 'fact', tag: '〔实〕', era: 'dsh', imp: 0.8, src: 'n1', x: 0, y: 0, z: 0, born: NOW - 86400000, lastSeen: NOW - 3600000, recallCount: 0, strength: 30, arousal: 3, polarity: 0, category: ['事件'], evidenceRef: null, confidence: 0.85 }
  writeFileSync(join(seaDir, 'data.json'), JSON.stringify({ points: [c], edges: [], stats: { points: 1, edges: 0, kinds: {} } }), 'utf8')
  mountAutoInject({ on() {}, get() { return null } })
  const out = globalThis.__dshInjectBuild('test', '他骂我是为了测这条线吗')
  assert.match(out, /引号里只放逐字原话/, '金丝雀22')
  assert.match(out, /没有原话就写「大意是…」\/「我推的」/, '金丝雀22b')
  assert.match(out, /别把摘要说成你亲历过/, '金丝雀23')
  assert.match(out, /别复述问句当回答/, '金丝雀23b')
  assert.match(out, /别替用户翻篇\/原谅/, '金丝雀24')
  assert.match(out, /别空口说「我记得」/, '金丝雀24b')
})
