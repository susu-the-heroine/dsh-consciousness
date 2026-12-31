#!/usr/bin/env node
/**
 * H1（公开基准 v2 修复）回归单测：
 *   1) 写前近重复闸保跨日期/跨会话：同事实不同日期/会话 → 两张都落卡（dupBypass）；
 *      同会话同日期的重复 → 仍被近重复闸拦；同标题同正文 → 60s 重试闸仍 deduped；
 *   2) 幽灵闸 + 20 卡阈值：19 卡英文小海走 fusion-search，英文问句不再被 gate:ghost-detail 整题吞；
 *      19 卡中文小海「没记过」仍 hold（答前总闸/拒答不回归）；
 *   3) 纯函数 identityOf/differentIdentity 口径。
 *
 * 隔离：临时 HOME + 临时 CONSCIOUSNESS_HOME；只写临时沙箱，不碰 live。
 * 用法：node --test tests/fusion-h1-public-v2.mjs
 *
 * 注意：
 *   - lib/paths.js 在首次 import 时缓存 HOME/SEARCH_LOG 路径，所以本文件只在最上面建一次
 *     临时沙箱、设一次环境，再 import lib；多个 test 共用沙箱（不同海），不在 test 之间换 HOME。
 *   - memory_search 的按海参数走 `args.sea`（只塞 exec 里没有 agent session 时 resolveToolSea 会回 main）。
 */
import './helpers/test-isolation.mjs'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const base = mkdtempSync(join(tmpdir(), 'fusion-h1-'))
const home = join(base, 'home')
mkdirSync(home, { recursive: true })
mkdirSync(join(home, '.dsh'), { recursive: true })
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
  for (const k of Object.keys(env)) {
    if (prev[k] === undefined) delete process.env[k]
    else process.env[k] = prev[k]
  }
  try { rmSync(base, { recursive: true, force: true }) } catch {}
})

const { default: DI, identityOf, differentIdentity } = await import('../lib/dedup-identity.js')
const rootPaths = await import('../lib/fusion-root.js')
const store = await import('../lib/store.js')
const T = await import('../lib/tools.js')
const EXEC = { agent: { session: { header: { id: 'w-h1' } } } }
rootPaths.ensureLayout(root)
rootPaths.ensureSea(root, 'main', { name: '主', relationship: '' })
rootPaths.ensureSea(root, 'h1', { name: 'H1', relationship: '' })
rootPaths.ensureSea(root, 'zh', { name: '中文', relationship: '' })

const NOW = Date.parse('2026-12-28T00:00:00Z')
const P = (id, title, text, extra = {}) => ({
  id, title, text, alias: '', entities: [], born: NOW - id * 60000, lastSeen: NOW - id * 60000,
  strength: 30, layer: 'core', category: ['事实'], evidenceRef: null, confidence: 0.9, ...extra,
})
function lastAp(sea) {
  try {
    const f = join(home, '.dsh', 'consciousness-search-log.jsonl')
    if (!existsSync(f)) return { ap: '', apWhy: '' }
    const rows = readFileSync(f, 'utf8').trim().split(/\r?\n/).map((l) => JSON.parse(l)).filter((x) => x && x.k === 's' && x.sea === sea)
    const row = rows[rows.length - 1] || {}
    return { ap: String(row.ap || ''), apWhy: String(row.apWhy || '') }
  } catch { return { ap: '', apWhy: '' } }
}
const apOf = (r, sea) => {
  const row = lastAp(sea)
  return { ap: String((r && r.ap) || row.ap || ''), apWhy: String((r && r.apWhy) || row.apWhy || '') }
}

test('H1 identity：同事实不同日期/会话 → 不同身份；同日期同会话 → 同身份', () => {
  const body = 'user: I have been playing tennis every Saturday with my friends at the local club.\nassistant: That sounds like a great routine. Keep it up!'
  const a = { t: '[lme q1 s answer_abc_1] 2023-05-21 23:08', x: '[session answer_abc_1 | 2023/05/21 (Sun) 23:08]\n' + body }
  const b = { t: '[lme q1 s answer_abc_2] 2023-05-27 05:31', x: '[session answer_abc_2 | 2023/05/27 (Sat) 05:31]\n' + body }
  const a2 = { t: '[lme q1 s answer_abc_1] 2023-05-21 23:09', x: '[session answer_abc_1 | 2023/05/21 (Sun) 23:08]\n' + body }
  assert.equal(differentIdentity(a.t, a.x, b.t, b.x), true, '不同日期+不同会话应放行')
  assert.equal(differentIdentity(a.t, a.x, a2.t, a2.x), false, '同日期+同会话应仍判重')
  assert.equal(differentIdentity('随手记', '2023-05-21 去打球了', '随手记', '2023-05-27 去打球了'), true)
  assert.equal(differentIdentity('随手记', '2023年5月21日 去打球了', '随手记', '2023年5月21日 去打球了'), false)
  assert.equal(differentIdentity('随手记', '2023年5月21日 去打球了', '随手记', '2023年5月27日 去打球了'), true)
  assert.equal(differentIdentity('[locomo conv-26 s1] 2023-05-08 13:56', '[D1:3] Caroline: hi', '[locomo conv-26 s2] 2023-05-25 13:14', '[D2:2] Caroline: hi'), true)
  assert.equal(differentIdentity('[locomo conv-26 s1] 2023-05-08 13:56', '[D1:3] Caroline: hi', '[locomo conv-26 s1] 2023-05-08 13:58', '[D1:4] Caroline: hi'), false)
  assert.equal(differentIdentity('他真名叫陈默', '他说「我叫陈默」', '他真名叫陈默', '他说「我叫陈默」，亲口说的'), false)
  const id = identityOf('[lme q1 s answer_abc_1] 2023-05-21 23:08', '[session answer_abc_1 | 2023/05/21 (Sun) 23:08]\nbody')
  assert.ok(id.dates.includes('2023-05-21') && id.sessions.includes('sid:answer_abc_1'), JSON.stringify(id))
  assert.equal(typeof DI.differentIdentity, 'function')
})

test('H1 写入：跨日期/跨会话放行；同会话同日期仍判重；60s 重试闸不破', async () => {
  const body = 'user: I have been playing tennis every Saturday with my friends at the local club, and I really enjoy the routine.\nassistant: That sounds like a great routine. Keep it up and remember to stretch!'
  const mk = (sid, dateSlash, dateIso) => ({
    sea: 'h1', kind: 'fact', category: ['事实'], imp: 0.5,
    title: `[lme h1test s ${sid}] ${dateIso.replace('/', '-')} 23:08`,
    text: `[session ${sid} | ${dateSlash} 23:08]\n${body}`,
  })
  const count = () => ((store.readSea('h1') || { points: [] }).points || []).length

  const rA = await T.addTool.execute(mk('answer_abc_1', '2023/05/21 (Sun)', '2023/05/21'), EXEC)
  assert.equal(rA.ok, true, 'A 应写入：' + JSON.stringify(rA).slice(0, 200))
  assert.equal(count(), 1)

  // 同正文、不同日期+不同会话 → 不能被近重复闸吞（H1 核心）
  const rB = await T.addTool.execute(mk('answer_abc_2', '2023/05/27 (Sat)', '2023/05/27'), EXEC)
  assert.equal(rB.ok, true, 'B 应写入：' + JSON.stringify(rB).slice(0, 300))
  assert.equal(count(), 2, '跨日期/会话应两条都落卡；实际 ' + count() + ' | log=' + String(rB.log || '').slice(0, 200))
  assert.ok(rB.dupBypass, '应走 dupBypass（字面/语义相近但日期/会话不同）')
  assert.match(String(rB.log), /日期或会话不同/)

  // 同会话同日期、正文几乎相同 → 仍被近重复闸拦（不破坏保真去重）
  const c = mk('answer_abc_1', '2023/05/21 (Sun)', '2023/05/21')
  c.title = '[lme h1test s answer_abc_1] 2023-05-21 23:09'
  const rC = await T.addTool.execute(c, EXEC)
  assert.equal(rC.ok, true)
  assert.equal(rC.dupBypass, undefined, '同日期同会话不该走旁路')
  assert.match(String(rC.log), /像同一件事|没写进库里/)
  assert.equal(count(), 2, '同会话同日期不应新增卡')

  // 60s 重试闸（同标题同正文）：force 绕过写前闸后仍由 write-js 兜住 → deduped
  const bAgain = mk('answer_abc_2', '2023/05/27 (Sat)', '2023/05/27')
  bAgain.force = true
  const rD = await T.addTool.execute(bAgain, EXEC)
  assert.equal(rD.ok, true)
  assert.equal(rD.deduped, true, '同标题同正文在 60s 内应 deduped（60s 重试闸不破）')
  assert.equal(count(), 2)
})

test('H1 检索：19 卡英文小海不再被 ghost 整题吞；中文小海「没记过」仍 hold', async () => {
  // 19 卡英文小海（<20 → 旧版不接 fusion-search；H1 降到 10 卡后走 fusion）
  const en = []
  for (let i = 1; i <= 18; i++) {
    en.push(P(i, `[locomo conv-26 s${i}] 2023-05-${String(i).padStart(2, '0')} 12:00`, `Caroline and Melanie talked about their week, work, family and relationship updates, plus hobby number ${i}.`))
  }
  en.push(P(19, '[locomo conv-26 s19] 2023-06-01 12:00', 'Caroline: I finally went to the LGBTQ support group on 7 May 2023 and it helped me a lot. Melanie: That is wonderful news!'))
  writeFileSync(join(root, 'seas', 'main', 'data.json'), JSON.stringify({ points: en, edges: [] }), 'utf8')
  writeFileSync(join(root, 'seas', 'main', 'meta.json'), JSON.stringify({ name: '主海', relationship: '并肩' }), 'utf8')
  writeFileSync(join(root, 'identity', 'identity.json'), JSON.stringify({ version: 1, name: '主', relationship: '并肩' }), 'utf8')

  // 19 卡中文小海：有猫卡；没有蜥蜴
  const zh = []
  for (let i = 1; i <= 18; i++) zh.push(P(i, `日常碎片 ${i}`, `今天聊了剪辑、素材、文件、天气和别的第 ${i} 件小事。`))
  zh.push(P(19, '他养了一只橘猫叫年糕', '他养了一只橘猫，叫年糕，今年三岁。', { alias: '他养的猫叫什么', entities: ['年糕', '猫'] }))
  writeFileSync(join(root, 'seas', 'zh', 'data.json'), JSON.stringify({ points: zh, edges: [] }), 'utf8')

  // 注意：按海必须走 args.sea（只塞 exec 的 {sea} 没有 agent session，resolveToolSea 会回 main）
  const rEn = await T.searchTool.execute({ query: 'When did Caroline go to the LGBTQ support group?', sea: 'main', review: false, limit: 10 }, {})
  const logEn = String((rEn && rEn.log) || '')
  const idsEn = [...logEn.matchAll(/· #(\d+)/g)].map((m) => Number(m[1]))
  const apEn = apOf(rEn, 'main')
  assert.notEqual(apEn.apWhy, 'gate:ghost-detail', '英文 19 卡小海不应被 ghost-detail 整题吞')
  assert.ok(idsEn.length > 0, '英文 19 卡小海应展示候选；ap=' + apEn.ap + '/' + apEn.apWhy + ' log=' + logEn.slice(0, 160))
  assert.ok(idsEn.slice(0, 5).includes(19), '金标会话（#19）应进 top5；实际 ' + idsEn.slice(0, 6).join(',') + ' ap=' + apEn.ap + '/' + apEn.apWhy)

  const rEn2 = await T.searchTool.execute({ query: "What is Caroline's relationship status?", sea: 'main', review: false, limit: 10 }, {})
  const idsEn2 = [...String(rEn2.log || '').matchAll(/· #(\d+)/g)].map((m) => Number(m[1]))
  const apEn2 = apOf(rEn2, 'main')
  assert.notEqual(apEn2.apWhy, 'gate:ghost-detail', '英文问句不应 ghost-detail')
  assert.ok(idsEn2.length > 0, '英文问句应有候选；ap=' + apEn2.ap + '/' + apEn2.apWhy)

  const rBad = await T.searchTool.execute({ query: '他养过蜥蜴吗', sea: 'zh', review: false, limit: 10 }, {})
  const idsBad = [...String(rBad.log || '').matchAll(/· #(\d+)/g)].map((m) => Number(m[1]))
  const apBad = apOf(rBad, 'zh')
  assert.equal(apBad.ap, 'hold', '中文小海无答案问句仍应 hold；实际 ' + apBad.ap + '/' + apBad.apWhy)
  assert.equal(idsBad.length, 0, 'hold 不应展示卡')

  const rOk = await T.searchTool.execute({ query: '他养的猫叫什么', sea: 'zh', review: false, limit: 10 }, {})
  const idsOk = [...String(rOk.log || '').matchAll(/· #(\d+)/g)].map((m) => Number(m[1]))
  assert.ok(idsOk.includes(19), '猫卡应被找到；实际 ' + idsOk.slice(0, 6).join(',') + ' ap=' + apOf(rOk, 'zh').apWhy)
})
