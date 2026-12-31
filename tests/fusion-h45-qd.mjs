#!/usr/bin/env node
/**
 * H45（QD 查询扩展：gated；默认关）回归单测：
 *   1) qd-expand：开关/门控/请求体只含 question/模型固定 deepseek-flash/解析/超时与失败回退/LRU 缓存；
 *   2) fusion-search：_enQdRerank 别名+子问能把词面差卡捞进 top；时态/空扩展返回 null；实体不参与打分；
 *   3) 开关：C2_EN_QD 默认关 → 传 qd 也不生效；=1 或 H45_EN_QD=1 才生效；C2_EN_QD=0 优先于旁路。
 * 用法：node --test tests/fusion-h45-qd.mjs
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const qd = await import('../lib/qd-expand.js')
const { _enQdRerank } = await import('../lib/fusion-search.js')
const { searchCards } = await import('../lib/fusion-search.js')

const ENV_KEYS = ['C2_EN_QD', 'H45_EN_QD', 'C2_EN_QD_TIMEOUT_MS', 'C2_EN_QD_A', 'C2_EN_QD_B', 'C2_EN_QD_C', 'C2_EN_QD_MAXPTS', 'H45_QD_CRED_FILE', 'C2_EN_QD_CRED_FILE']
const saved = {}
for (const k of ENV_KEYS) saved[k] = process.env[k]
function resetEnv(v = {}) {
  for (const k of ENV_KEYS) delete process.env[k]
  for (const [k, x] of Object.entries(v)) process.env[k] = String(x)
}
test.after(() => { for (const k of ENV_KEYS) { if (saved[k] == null) delete process.env[k]; else process.env[k] = saved[k] } })

const OK_RESP = (obj) => ({ ok: true, text: async () => JSON.stringify({ content: [{ type: 'text', text: typeof obj === 'string' ? obj : JSON.stringify(obj) }], model: 'deepseek-flash', usage: { input_tokens: 10, output_tokens: 5 } }) })
const CREDS = { token: 'test-token-not-real-0123456789', anon: 'anon-test' }

test('qd-expand：默认关；C2_EN_QD=1 开；H45_EN_QD=1 评测旁路；C2_EN_QD=0 优先', () => {
  resetEnv()
  assert.equal(qd.qdEnabled(), false, '默认关')
  resetEnv({ C2_EN_QD: 1 })
  assert.equal(qd.qdEnabled(), true, 'C2_EN_QD=1 开')
  resetEnv({ H45_EN_QD: 1 })
  assert.equal(qd.qdEnabled(), true, 'H45_EN_QD=1 旁路开')
  resetEnv({ C2_EN_QD: 0, H45_EN_QD: 1 })
  assert.equal(qd.qdEnabled(), false, 'C2_EN_QD=0 优先（产品关 > 旁路）')
  resetEnv({ C2_EN_QD: 1, H45_EN_QD: 0 })
  assert.equal(qd.qdEnabled(), true, 'C2_EN_QD=1 优先')
  resetEnv()
})

test('qd-expand：门控 = 英文纯非中文 + 非时态；中文/混排/时态/空 拒绝', () => {
  for (const q of ['Where has Melanie camped?', "What is Caroline's relationship status?", 'Would Melanie be more interested in a national park?']) assert.equal(qd.qdEligibleQuery(q), true, q)
  for (const q of ['他住在哪', 'Where did 小明 go?', 'When did Caroline go to the LGBTQ parade?', 'How long ago did Evan visit Japan?', 'What year did Tim travel?', 'How many days ago was it?', '', '   ']) assert.equal(qd.qdEligibleQuery(q), false, JSON.stringify(q))
})

test('qd-expand：请求体只含 question；模型固定 deepseek-flash（禁 pro）；无记忆内容', () => {
  const body = qd.buildQdRequestBody('Where has Melanie camped?')
  assert.equal(body.model, 'deepseek-flash', '模型固定 deepseek-flash')
  assert.equal(body.thinking.type, 'disabled')
  assert.equal(body.temperature, 0)
  assert.equal(body.messages.length, 1)
  assert.match(body.messages[0].content, /^Question: Where has Melanie camped\?$/)
  assert.equal(body.system, qd.QD_SYSTEM, 'system 固定')
  const s = JSON.stringify(body)
  assert.ok(!/pro/i.test(body.model), '不出现 pro 模型')
  assert.ok(!s.includes('Yosemite') && !s.includes('Caroline:'), '请求体不含记忆/卡片内容（只有题面）')
  assert.ok(body.max_tokens <= 512, 'max_tokens 受控')
})

test('qd-expand：parseQd 宽松解析/容错/截断', () => {
  const a = qd.parseQd('```json\n{"subqueries":["a b"],"entities":["X"],"aliases":["y","z","y"]}\n```')
  assert.deepEqual(a.aliases, ['y', 'z'], '去重')
  assert.deepEqual(a.subqueries, ['a b'])
  assert.equal(qd.parseQd('not json'), null, '垃圾→null')
  assert.equal(qd.parseQd('{"aliases":[],"subqueries":[]}'), null, '空扩展→null')
  const cap = qd.parseQd(JSON.stringify({ aliases: Array.from({ length: 20 }, (_, i) => 'a' + i), subqueries: Array.from({ length: 9 }, (_, i) => 's' + i) }))
  assert.equal(cap.aliases.length, 8); assert.equal(cap.subqueries.length, 4)
})

test('qd-expand：expandQuery 成功解析；非 2xx/异常/缺凭证 → null（不抛）', async () => {
  let seen = null
  const fetchImpl = async (url, opts) => { seen = { url, headers: opts.headers, body: JSON.parse(opts.body) }; return OK_RESP({ aliases: ['dating', 'partner'], subqueries: ['Caroline relationship'], entities: ['Caroline'] }) }
  const r = await qd.expandQuery('What is Caroline\'s relationship status?', { fetchImpl, credentials: CREDS, timeoutMs: 500 })
  assert.equal(r.model, 'deepseek-flash')
  assert.deepEqual(r.aliases, ['dating', 'partner'])
  assert.equal(seen.url, qd.QD_ENDPOINT)
  assert.equal(seen.body.model, 'deepseek-flash')
  assert.equal(seen.headers['x-dsh-auth-token'], CREDS.token)
  assert.equal(seen.body.messages[0].content, "Question: What is Caroline's relationship status?", '出网只有题面')
  assert.ok(!JSON.stringify(seen.body).includes('Yosemite'), '出网不含记忆内容')
  assert.equal(await qd.expandQuery('Where has Melanie camped?', { fetchImpl: async () => ({ ok: false, text: async () => 'err' }), credentials: CREDS }), null, 'HTTP 失败→null')
  assert.equal(await qd.expandQuery('Where has Melanie camped?', { fetchImpl: async () => { throw new Error('abort/timeout') }, credentials: CREDS }), null, '超时/异常→null')
  assert.equal(await qd.expandQuery('Where has Melanie camped?', { fetchImpl, credentials: null }), null, '缺凭证→null')
  assert.equal(await qd.expandQuery('Where has Melanie camped?', { fetchImpl: async () => OK_RESP('bad json {'), credentials: CREDS }), null, '解析失败→null')
})

test('qd-expand：qdForQuery LRU 缓存（二次命中不再请求）；非英文不请求', async () => {
  qd.clearQdCache()
  let calls = 0
  const fetchImpl = async () => { calls++; return OK_RESP({ aliases: ['camping'], subqueries: ['Melanie camping locations'], entities: ['Melanie'] }) }
  const q = 'Where has Melanie camped?'
  const a = await qd.qdForQuery(q, { fetchImpl, credentials: CREDS })
  assert.ok(a && a.aliases[0] === 'camping')
  const b = await qd.qdForQuery(q, { fetchImpl, credentials: CREDS })
  assert.deepEqual(b, a)
  assert.equal(calls, 1, '第二次命中缓存，不再请求')
  assert.equal(qd.qdStats().hits, 1)
  const zh = await qd.qdForQuery('他住在哪', { fetchImpl, credentials: CREDS })
  assert.equal(zh, null); assert.equal(calls, 1, '中文不请求')
  qd.clearQdCache()
})

test('凭证：默认沙箱 HOME 无凭证→null；H45_QD_CRED_FILE 显式指真实文件才可读（仅路径，不打印/不复制 token）', async () => {
  resetEnv()
  let called = 0
  const fakeFetch = async () => { called++; return OK_RESP({ aliases: ['x'], subqueries: ['y'] }) }
  const none = await qd.expandQuery('Where has Melanie camped?', { fetchImpl: fakeFetch })
  assert.equal(none, null, '临时 HOME 无凭证 → 回退 null，不请求')
  assert.equal(called, 0)
  const dir = mkdtempSync(join(tmpdir(), 'h45-cred-'))
  try {
    const file = join(dir, '.credentials.yaml')
    writeFileSync(file, 'deepseek-account-platform/default:\n  token: "test-token-abcdefghijklmnop"\n', 'utf8')
    resetEnv({ H45_QD_CRED_FILE: file })
    const r = await qd.expandQuery('Where has Melanie camped?', { fetchImpl: fakeFetch })
    assert.ok(r && r.aliases[0] === 'x', '显式凭证路径 → 成功')
    assert.equal(called, 1)
  } finally {
    resetEnv()
    try { rmSync(dir, { recursive: true, force: true }) } catch {}
  }
})

const P = (id, title, text) => ({ id, title, text, entities: [], strength: 30, lastSeen: 1, dead: false, archived: false })
const ptsQ = [
  P(1, '[s1] 2023-05-01', 'Caroline: Hey Mel! I am in a relationship with a guy named Tom.'),
  P(2, '[s2] 2023-05-08', 'Melanie: I went camping at Yosemite last weekend.'),
  P(3, '[s3] 2023-05-15', 'Caroline: I started dating someone new this spring.'),
  P(4, '[s4] 2023-05-22', 'Caroline: My partner and I are planning a trip to Italy.'),
  P(5, '[s5] 2023-05-29', 'Melanie: I baked a cake for my sister.'),
  P(8, '[s8] 2023-06-05', 'Caroline: My boyfriend thinks I should adopt a cat.'),
]
const Q = "What is Caroline's relationship status?"
const brQ = new Map([[1, 1.0], [2, 0.2], [3, 0.4], [4, 0.1], [5, 0.05], [8, 0.3]])

test('_enQdRerank：别名 dating/partner/boyfriend 把词面差卡（3/4/8）拉进 top；实体不参与打分', () => {
  resetEnv({ C2_EN_QD: 1 })
  const r = _enQdRerank(ptsQ, ptsQ, Q, { aliases: ['relationship status', 'dating', 'partner', 'boyfriend'], subqueries: ['Caroline personal life and romantic history'], entities: ['Caroline'] }, brQ)
  assert.ok(r && r.order.length >= 4, '应有重排结果')
  assert.equal(r.meta.qd, 'en-qd-v1')
  assert.ok(r.order.slice(0, 5).includes(3), 'dating 卡应进 top5')
  assert.ok(r.order.slice(0, 5).includes(4), 'partner 卡应进 top5')
  // 实体单独（无 aliases/subqueries）→ 不接受
  assert.equal(_enQdRerank(ptsQ, ptsQ, Q, { aliases: [], subqueries: [], entities: ['Caroline'] }, brQ), null, '实体不单独算扩展')
  // 时态问句 → 不扩
  assert.equal(_enQdRerank(ptsQ, ptsQ, 'When did Caroline start dating?', { aliases: ['dating'], subqueries: ['Caroline dating timeline'] }, brQ), null, '时态返回 null')
  resetEnv()
})

test('searchCards：C2_EN_QD 默认关 → 传 qd 也不生效；=1 / H45_EN_QD=1 生效且 bm25.qd 可见', () => {
  const qdObj = { aliases: ['dating', 'partner', 'boyfriend'], subqueries: ['Caroline romantic history'], entities: ['Caroline'] }
  const basePts = ptsQ.map((x) => ({ ...x }))
  resetEnv() // 默认关
  const off1 = searchCards(basePts, Q, { limit: 5, qd: qdObj })
  assert.equal(off1.bm25 && off1.bm25.qd, undefined, '默认关：即使传 qd 也不走 QD')
  const off2 = searchCards(basePts, Q, { limit: 5 })
  assert.deepEqual(off1.results.map((x) => x.id), off2.results.map((x) => x.id), '默认关：传不传 qd 结果一致')
  // 开（产品开关）：用新数组避开索引缓存
  resetEnv({ C2_EN_QD: 1 })
  const onPts = ptsQ.map((x) => ({ ...x }))
  const on = searchCards(onPts, Q, { limit: 5, qd: qdObj })
  assert.equal(on.bm25 && on.bm25.qd, 'en-qd-v1', 'C2_EN_QD=1：走 QD 臂')
  assert.ok(on.results.slice(0, 5).some((x) => [3, 4, 8].includes(Number(x.id))), 'QD 开：别名卡进 top5')
  // 评测旁路
  resetEnv({ H45_EN_QD: 1 })
  const byPts = ptsQ.map((x) => ({ ...x }))
  const by = searchCards(byPts, Q, { limit: 5, qd: qdObj })
  assert.equal(by.bm25 && by.bm25.qd, 'en-qd-v1', 'H45_EN_QD=1 旁路生效')
  // 时态：即使开 + 传 qd 也不生效
  resetEnv({ C2_EN_QD: 1 })
  const tPts = ptsQ.map((x) => ({ ...x }))
  const t = searchCards(tPts, 'When did Melanie go camping?', { limit: 5, qd: { aliases: ['camping'], subqueries: ['Melanie camping time'] } })
  assert.equal(t.bm25 && t.bm25.qd, undefined, '时态门控：不走 QD')
  resetEnv()
})

test('权重可覆盖：C2_EN_QD_A/B/C 进入 meta；默认 0.55/0.30/0.20', () => {
  resetEnv({ C2_EN_QD: 1 })
  const r0 = _enQdRerank(ptsQ, ptsQ, Q, { aliases: ['dating'], subqueries: ['Caroline dating'] }, brQ)
  assert.equal(r0.meta.qdA, 0.55); assert.equal(r0.meta.qdB, 0.30); assert.equal(r0.meta.qdC, 0.20)
  resetEnv({ C2_EN_QD: 1, C2_EN_QD_A: 0.5, C2_EN_QD_B: 0.35, C2_EN_QD_C: 0.15 })
  const r1 = _enQdRerank(ptsQ, ptsQ, Q, { aliases: ['dating'], subqueries: ['Caroline dating'] }, brQ)
  assert.equal(r1.meta.qdA, 0.5); assert.equal(r1.meta.qdB, 0.35); assert.equal(r1.meta.qdC, 0.15)
  resetEnv()
})
