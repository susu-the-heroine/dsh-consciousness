#!/usr/bin/env node
/**
 * T-P2-05 收尾两刀：
 *   ① inject 四时钟接线（承诺 due / 旧卡自然重遇 / 身份更新；reviewSla 只内部不注入）
 *      - 每会话 ≤1、同卡 7 天冷却（走 roundClocks/canSurfaceClock/markClockSurfaced）
 *      - 无到点时钟时输出不变（C2_CLOCKS=on vs off 逐字相同）
 *   ② memory_search 工具默认 review:false；只有显式 review:true 才记 hit
 * 只碰临时 HOME/沙箱；不碰 live。子进程逐场景跑（避免模块级 HOME 缓存串场）。
 * 跑法：node --test tests/t2-05-clocks-inject.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const SELF = fileURLToPath(import.meta.url)
const DAY = 86400000
const HEADERS = ['【承诺提醒】', '【旧事回声·可选】', '【身份口径·只确认】']

// 子进程模式：先跑场景并退出，绝不注册 node:test（否则会递归跑整份测试）
if (process.env.T205_CHILD === '1') {
  try { await child() } catch (e) { console.error('FAIL ' + (e && e.stack ? e.stack : e)); process.exit(1) }
  process.exit(0)
}

function card(id, title, text, extra = {}) {
  const now = Date.now()
  return {
    id, title, titleFull: title, text, kind: 'fact', tag: '〔实〕', era: 'dsh', imp: 0.7, arousal: 3, polarity: 0,
    src: 'node', x: 0, y: 0, z: 0, born: now - 2 * DAY, lastSeen: now - 3600000, recallCount: 0, strength: 30,
    category: ['事件'], evidenceRef: null, entities: [], conflictWith: [], confidence: 0.85, ...extra,
  }
}

/* ------------------------------ 子进程场景 ------------------------------ */
async function child() {
  const home = process.env.T205_HOME
  const scenario = process.env.T205_SCENARIO
  const seaDir = join(home, '.dsh', 'consciousness-seas', 'main')
  mkdirSync(join(seaDir, 'raw'), { recursive: true })
  const now = Date.now()
  let points = []
  if (scenario === 'no-clock') {
    points = [
      card(100, '海边计划', '他昨天说想去海边走走，还问要不要带上相机。', { entities: ['海边', '相机'], lastSeen: now - 3600000, imp: 0.85 }),
      card(101, '换工作想法', '他说这周如果还改不完，就先把项目放一放。', { entities: ['项目'], lastSeen: now - 2 * 3600000 }),
      card(102, '日常小事', '那天聊了很久，从项目到评测都过了一遍。', { lastSeen: now - 3 * 3600000 }),
    ]
  } else if (scenario === 'promise') {
    points = [
      card(201, '他答应 · 明天交稿', '他答应明天交稿。', {
        kind: 'promise', promiseWhat: '明天交稿', promiseWho: 'he', promiseStatus: 'open',
        promiseDue: now + 2 * 3600 * 1000, born: now - 3 * DAY, lastSeen: now - 3600000, imp: 0.8,
      }),
      card(202, '无关的日常', '今天天气一般，随便聊聊。', { lastSeen: now - 3600000 }),
    ]
  } else if (scenario === 'oldcard') {
    points = [
      card(301, '海边捡贝壳', '那天在海边捡了一兜贝壳，还捡到一只小螃蟹。', {
        imp: 0.85, born: now - 40 * DAY, lastSeen: now - 20 * DAY,
        evidenceRef: { file: '2026-12-01.jsonl', line: 3, quote: '海边捡贝壳' },
      }),
      card(302, '最近的一件事', '昨天刚说完的事，还热乎。', { lastSeen: now - 3600000 }),
    ]
  } else if (scenario === 'identity') {
    points = [
      // 旧引擎 readSea 会把 kind=self 的卡从普通记忆里剔掉（store.js:125），所以 inject 能看到的身份卡走 kind=setting + 显式 identityUpdateAt
      card(401, '我是大肥鱼', '我是大肥鱼，不是助手。', { kind: 'setting', imp: 0.9, identityUpdateAt: now - DAY, born: now - 100 * DAY, lastSeen: now - 50 * DAY }),
      card(403, '被确认过的规矩', '这是一条确认过的规矩，不是身份变更。', { kind: 'taboo', rule: true, verifiedAt: now - DAY, born: now - 100 * DAY, lastSeen: now - 3600000 }),
      card(402, '最近的一件事', '昨天刚说完的事。', { lastSeen: now - 3600000 }),
    ]
  } else if (scenario === 'reviewsla') {
    points = [
      card(501, '海边旧事', '待复核的那条海边旧事。', {
        imp: 0.9, born: now - 40 * DAY, lastSeen: now - DAY,
        needsReview: { at: now - 10 * DAY, fromId: 1, reason: 'doubt' },
      }),
      card(502, '最近的一件事', '昨天刚说完的事。', { lastSeen: now - 3600000 }),
    ]
  } else if (scenario === 'search') {
    points = [
      card(601, '海边捡贝壳', '那天在海边捡了一兜贝壳，还捡到一只小螃蟹。', { imp: 0.8, recallCount: 7, strength: 30, arousal: 4, lastSeen: now - 2 * DAY, entities: ['海边'] }),
      card(602, '海边露营', '海边露营那晚风很大。', { lastSeen: now - 3600000, entities: ['海边'] }),
    ]
  }
  writeFileSync(join(seaDir, 'data.json'), JSON.stringify({ version: 3, points, edges: [], stats: { points: points.length, edges: 0, kinds: {} }, nextId: 900 }), 'utf8')
  writeFileSync(join(seaDir, 'meta.json'), JSON.stringify({ count: points.length }), 'utf8')

  const out = { scenario }
  if (scenario === 'search') {
    const { searchTool } = await import('../lib/tools.js')
    const { readSea } = await import('../lib/store.js')
    const get = (id) => (readSea('main').points || []).find((p) => Number(p.id) === Number(id))
    out.schemaDesc = String(searchTool.parameters && searchTool.parameters.properties && searchTool.parameters.properties.review && searchTool.parameters.properties.review.description || '')
    const r0 = await searchTool.executeInline({ query: '海边捡贝壳', sea: 'main', limit: 3 })
    const p0 = get(601)
    out.defaultRun = { ok: r0.ok, hit: p0.hitCount || 0, recallCount: p0.recallCount, strength: p0.strength, arousal: p0.arousal, schema: p0.signalSchema || 0 }
    const r1 = await searchTool.executeInline({ query: '海边捡贝壳', sea: 'main', limit: 3, review: true })
    const p1 = get(601)
    out.reviewTrue1 = { ok: r1.ok, hit: p1.hitCount || 0, recallCount: p1.recallCount, legacy: p1.legacyRecallCount, strength: p1.strength, arousal: p1.arousal, schema: p1.signalSchema }
    await searchTool.executeInline({ query: '海边捡贝壳', sea: 'main', limit: 3, review: true })
    const p2 = get(601)
    out.reviewTrue2 = { hit: p2.hitCount || 0, recallCount: p2.recallCount, strength: p2.strength }
    await searchTool.executeInline({ query: '海边捡贝壳', sea: 'main', limit: 3 })
    const p3 = get(601)
    out.afterDefaultAgain = { hit: p3.hitCount || 0, recallCount: p3.recallCount, strength: p3.strength }
    console.log(JSON.stringify(out))
    return
  }

  const { mountAutoInject } = await import('../lib/inject.js')
  mountAutoInject({ on() { return null }, get() { return null } })
  await new Promise((r) => setTimeout(r, 1500))
  const build = (sid, q) => { try { return String(globalThis.__dshInjectBuild(sid, q) || '') } catch (e) { return 'ERR:' + String((e && e.message) || e) } }
  const hasAnyHeader = (s) => HEADERS.filter((h) => s.includes(h))
  const statePath = join(home, '.dsh', 'consciousness', 'seas', 'main', 'clock-state.json')
  const readState = () => { try { return JSON.parse(readFileSync(statePath, 'utf8')) } catch { return null } }
  const writeState = (st) => { mkdirSync(join(home, '.dsh', 'consciousness', 'seas', 'main'), { recursive: true }); writeFileSync(statePath, JSON.stringify(st), 'utf8') }
  const ageClock = (clock, key, days) => {
    const st = readState() || { v: 1, clocks: {} }
    if (!st.clocks) st.clocks = {}
    if (!st.clocks[clock]) st.clocks[clock] = { sessions: {}, cards: {} }
    if (!st.clocks[clock].cards) st.clocks[clock].cards = {}
    st.clocks[clock].cards[String(key)] = Date.now() - days * DAY
    if (st.clocks[clock].sessions) st.clocks[clock].sessions = {}
    if (st.clocks._user && st.clocks._user.sessions) st.clocks._user.sessions = {}
    writeState(st)
  }

  if (scenario === 'no-clock') {
    const q = '他昨天说想去海边走走，现在还记得吗？'
    build('nc-warm', q) // 预热：等热措辞/规则块加载完，避免首调与次调差异被误算成钟块差异
    const on = build('nc-s1', q)
    process.env.C2_CLOCKS = 'off'
    const off = build('nc-s1', q)
    delete process.env.C2_CLOCKS
    out.onChars = [...on].length; out.offChars = [...off].length
    out.same = on === off
    out.headersOn = hasAnyHeader(on)
    out.stateWritten = !!readState()
    console.log(JSON.stringify(out))
    return
  }
  if (scenario === 'promise') {
    const q = '今天天气怎么样'
    const s1 = build('p-s1', q)
    const s1b = build('p-s1', q)
    const s2 = build('p-s2', q)
    out.s1 = { has: s1.includes('【承诺提醒】'), id201: s1.includes('#201') }
    out.s1b = { has: s1b.includes('【承诺提醒】') }
    out.s2 = { has: s2.includes('【承诺提醒】') }
    console.log(JSON.stringify(out))
    return
  }
  if (scenario === 'oldcard') {
    const q = '海边那次'
    const s1 = build('o-s1', q)
    const s2 = build('o-s2', q)
    out.s1 = { has: s1.includes('【旧事回声·可选】'), id301: s1.includes('#301') }
    out.s2 = { has: s2.includes('【旧事回声·可选】') }
    ageClock('oldCardReencounter', 301, 8)
    const s3 = build('o-s3', q)
    out.s3 = { has: s3.includes('【旧事回声·可选】'), id301: s3.includes('#301') }
    console.log(JSON.stringify(out))
    return
  }
  if (scenario === 'identity') {
    const q = '今天天气怎么样'
    const s1 = build('i-s1', q)
    const s2 = build('i-s2', q)
    out.s1 = { has: s1.includes('【身份口径·只确认】'), id401: s1.includes('#401'), id403: s1.includes('#403') }
    out.s2 = { has: s2.includes('【身份口径·只确认】') }
    ageClock('identityUpdate', 401, 8)
    const s3 = build('i-s3', q)
    out.s3 = { has: s3.includes('【身份口径·只确认】'), id401: s3.includes('#401') }
    console.log(JSON.stringify(out))
    return
  }
  if (scenario === 'reviewsla') {
    const s1 = build('r-s1', '海边旧事')
    out.headers = hasAnyHeader(s1)
    out.focus = s1.includes('【复核') || s1.includes('复核 SLA')
    out.stateWritten = !!readState()
    console.log(JSON.stringify(out))
    return
  }
  console.log(JSON.stringify({ scenario, err: 'unknown-scenario' }))
}

/* ------------------------------ 父进程 ------------------------------ */
function runScenario(scenario) {
  const home = mkdtempSync(join(tmpdir(), 'c2-t205-c-' + scenario + '-'))
  mkdirSync(join(home, 'tmp'), { recursive: true })
  const env = { USERPROFILE: home, HOME: home, TMP: join(home, 'tmp'), TEMP: join(home, 'tmp'), T205_CHILD: '1', T205_HOME: home, T205_SCENARIO: scenario }
  for (const [k, v] of Object.entries(process.env)) if (!/^(C2_|DSH_|CONSERVATION_|SHITAI_|FUSION_|FUSE_|CONSCIOUSNESS_|T205_)/i.test(k) && !/^(USERPROFILE|HOME|TMP|TEMP)$/i.test(k)) env[k] = v
  try {
    const r = spawnSync(process.execPath, [SELF], { env, encoding: 'utf8', timeout: 180000, maxBuffer: 32 * 1024 * 1024 })
    const lines = String(r.stdout || '').trim().split(/\r?\n/).filter(Boolean)
    let j = null
    try { j = JSON.parse(lines[lines.length - 1] || '') } catch {}
    if (!j) throw new Error('子进程无 JSON：exit=' + r.status + ' stderr=' + String(r.stderr || '').slice(-1200) + ' stdout=' + String(r.stdout || '').slice(-500))
    return j
  } finally { try { rmSync(home, { recursive: true, force: true }) } catch {} }
}

test('① inject 四时钟：无到点时钟时输出不变（C2_CLOCKS on=off 逐字同；无钟块、不写 state）', () => {
  const r = runScenario('no-clock')
  assert.equal(r.headersOn.length, 0, '无到点时钟却出了钟块：' + JSON.stringify(r.headersOn))
  assert.equal(r.same, true, '有钟/无钟输出不一致：on=' + r.onChars + ' off=' + r.offChars)
  assert.equal(r.stateWritten, false, '无到点时钟不该写 clock-state')
})

test('① 承诺 due 钟：到期出【承诺提醒】；同会话第二次不再出；新会话可再出', () => {
  const r = runScenario('promise')
  assert.equal(r.s1.has, true, '到点承诺没出提醒：' + JSON.stringify(r))
  assert.equal(r.s1.id201, true)
  assert.equal(r.s1b.has, false, '同会话第二次又出承诺（每会话 ≤1 没生效）')
  assert.equal(r.s2.has, true, '新会话应可再出（due 豁免卡冷却）')
})

test('① 旧卡自然重遇钟：语境命中出【旧事回声·可选】；同卡 7 天冷却；8 天后可再出', () => {
  const r = runScenario('oldcard')
  assert.equal(r.s1.has, true, '旧卡重遇没出：' + JSON.stringify(r))
  assert.equal(r.s1.id301, true)
  assert.equal(r.s2.has, false, '同卡 7 天内又出（冷却没生效）')
  assert.equal(r.s3.has, true, '8 天后应可再出')
  assert.equal(r.s3.id301, true)
})

test('① 身份更新钟：自述更新出【身份口径·只确认】；被确认的规矩不冒充身份变更；同卡 7 天冷却', () => {
  const r = runScenario('identity')
  assert.equal(r.s1.has, true, '身份更新没出：' + JSON.stringify(r))
  assert.equal(r.s1.id401, true)
  assert.equal(r.s1.id403, false, '被确认的规矩不该冒充身份更新')
  assert.equal(r.s2.has, false, '同卡 7 天内又出（冷却没生效）')
  assert.equal(r.s3.has, true, '8 天后应可再出')
})

test('① 复核 SLA 只内部：needsReview 卡不注入任何钟块，也不写 clock-state', () => {
  const r = runScenario('reviewsla')
  assert.deepEqual(r.headers, [], '复核 SLA 漏进注入：' + JSON.stringify(r.headers))
  assert.equal(r.focus, false, '注入里出现了复核块')
  assert.equal(r.stateWritten, false, 'reviewSla 不该落用户侧 state')
})

test('② memory_search 默认 review:false：不传不改卡；显式 review:true 只记 hit（strength/arousal/recallCount 不动）', () => {
  const r = runScenario('search')
  assert.match(r.schemaDesc, /默认\s*false/, 'schema 没写默认 false：' + r.schemaDesc.slice(0, 80))
  assert.equal(r.defaultRun.ok, true)
  assert.deepEqual({ hit: r.defaultRun.hit, recallCount: r.defaultRun.recallCount, strength: r.defaultRun.strength, arousal: r.defaultRun.arousal, schema: r.defaultRun.schema }, { hit: 0, recallCount: 7, strength: 30, arousal: 4, schema: 0 }, '不传 review 时改了卡')
  assert.equal(r.reviewTrue1.hit, 1, '显式 review:true 没记 hit')
  assert.equal(r.reviewTrue1.recallCount, 0, 'review:true 不该涨 recallCount')
  assert.equal(r.reviewTrue1.legacy, 7, '旧 recallCount 应拆到 legacy')
  assert.equal(r.reviewTrue1.strength, 30, 'review:true 不该涨 strength')
  assert.equal(r.reviewTrue1.arousal, 4, 'review:true 不该涨 arousal')
  assert.equal(r.reviewTrue1.schema, 2)
  assert.equal(r.reviewTrue2.hit, 2)
  assert.equal(r.reviewTrue2.recallCount, 0)
  assert.equal(r.afterDefaultAgain.hit, 2, '默认调用又记了 hit')
  assert.equal(r.afterDefaultAgain.recallCount, 0)
  assert.equal(r.afterDefaultAgain.strength, 30)
})
