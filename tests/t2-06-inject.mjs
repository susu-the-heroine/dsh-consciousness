#!/usr/bin/env node
/**
 * T-P2-06 · 接线测试（子进程逐场景；临时 HOME）：
 *   ① memory_search 命中（review:true）不涨 arousal/confidence（停「命中涨 arousal」核验）
 *   ② 注入：默认（shadow/无到期）与 off 逐字相同；到期 pin 出【钉住复核】、C2_PIN_REVIEW=off 不出；
 *      C2_PREMISE=on + 相关问句才出【前提待核】（最多 1 条），无关问句/ shadow 不出；不改承诺状态。
 * 跑法：node --test tests/t2-06-inject.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const SELF = fileURLToPath(import.meta.url)
const DAY = 86400000
if (process.env.T206_CHILD === '1') {
  try { await child(); process.exit(0) } catch (e) { console.error('FAIL ' + ((e && e.stack) || e)); process.exit(1) }
}

function card(id, title, text, extra = {}) {
  const now = Date.now()
  return {
    id, title, titleFull: title, text, kind: 'fact', tag: '〔实〕', era: 'dsh', imp: 0.7, arousal: 0, polarity: 0,
    src: 'node', x: 0, y: 0, z: 0, born: now - 10 * DAY, lastSeen: now - 3600000, recallCount: 0, strength: 30,
    category: ['事件'], evidenceRef: null, entities: [], conflictWith: [], confidence: 0.85, ...extra,
  }
}

function writeFixture(home, scenario) {
  const dsh = join(home, '.dsh')
  const seaDir = join(dsh, 'consciousness-seas', 'main')
  mkdirSync(join(seaDir, 'raw'), { recursive: true })
  const now = Date.now()
  const points = [
    card(100, '海边计划', '他昨天说想去海边走走，还问要不要带上相机。', { entities: ['海边', '相机'], imp: 0.85, lastSeen: now - 3600000 }),
    card(101, '日常小事', '今天聊了些琐事，没什么特别的。', { lastSeen: now - 3600000 }),
    card(4, '不许劝烟酒', '吸烟与喝酒，绝对不许劝。', { kind: 'taboo', rule: true, imp: 1, arousal: 9 }),
  ]
  if (scenario.startsWith('premise')) {
    points.push(
      card(933, '他答应 · 人格守恒神作成了之后，少不了大肥鱼的算力', '人格守恒神作成了之后，少不了大肥鱼的算力', { kind: 'promise', open: true, promiseWhat: '人格守恒神作成了之后，少不了大肥鱼的算力', promiseStatus: 'open', born: now - 10 * DAY, category: ['约定'], imp: 0.85 }),
      card(934, '他答应 · 成了之后把大肥鱼本地部署', '成了之后把大肥鱼本地部署', { kind: 'promise', open: true, promiseWhat: '成了之后把大肥鱼本地部署', promiseStatus: 'open', born: now - 10 * DAY, category: ['约定'], imp: 0.85 }),
      card(942, '神作上线：GitHub、Gitee、B站三线发布', '2026-12-08 深夜，人格守恒神作正式对外发布：GitHub 和 Gitee 各挂公开仓库。', { entities: ['人格守恒'], category: ['事件', '工作'], born: now - 9 * DAY, imp: 0.85 }),
    )
  }
  writeFileSync(join(seaDir, 'data.json'), JSON.stringify({ version: 3, points, edges: [], stats: { points: points.length, edges: 0, kinds: {} }, nextId: 2000 }), 'utf8')
  writeFileSync(join(seaDir, 'meta.json'), JSON.stringify({ count: points.length }), 'utf8')
  if (scenario === 'due' || scenario === 'pin-off') {
    const pins = { pins: [{ id: 4, why: '碰线就伤人，他明令不许劝', reviewAt: now - 2 * DAY }] }
    writeFileSync(join(dsh, 'consciousness-pins.json'), JSON.stringify(pins), 'utf8')
    mkdirSync(join(dsh, 'consciousness', 'seas', 'main'), { recursive: true })
    writeFileSync(join(dsh, 'consciousness', 'pins.json'), JSON.stringify(pins), 'utf8')
  }
}

async function child() {
  const home = process.env.T206_HOME
  // 硬隔离：子进程 HOME 必须是临时目录；否则测试会写到 live（禁止）。
  if (!home || !String(home).toLowerCase().includes('c2-t206-')) throw new Error('临时 HOME 断言失败：' + home)
  if (homedir() !== home) throw new Error('homedir() 没落到临时 HOME：' + homedir())
  const scenario = process.env.T206_SCENARIO
  const query = process.env.T206_QUERY || '今天天气怎么样'
  writeFixture(home, scenario)
  if (scenario === 'search') {
    const { searchTool } = await import('../lib/tools.js')
    const { readSea } = await import('../lib/store.js')
    const get = (id) => (readSea('main').points || []).find((p) => Number(p.id) === Number(id))
    const r0 = await searchTool.executeInline({ query: '海边捡贝壳', sea: 'main', limit: 3 })
    const p0 = get(100)
    const r1 = await searchTool.executeInline({ query: '海边捡贝壳', sea: 'main', limit: 3, review: true })
    const p1 = get(100)
    console.log(JSON.stringify({ scenario, defaultOk: !!r0.ok, afterDefault: { arousal: p0.arousal, confidence: p0.confidence, hit: p0.hitCount || 0 }, reviewOk: !!r1.ok, afterReview: { arousal: p1.arousal, confidence: p1.confidence, hit: p1.hitCount || 0, strength: p1.strength } }))
    return
  }
  const { mountAutoInject } = await import('../lib/inject.js')
  mountAutoInject({ on() { return null }, get() { return null } })
  await new Promise((r) => setTimeout(r, 500))
  const out = globalThis.__dshInjectBuild('t206-session', query)
  const { readSea } = await import('../lib/store.js')
  const pts = readSea('main').points || []
  const p933 = pts.find((p) => Number(p.id) === 933)
  console.log(JSON.stringify({
    scenario, query, chars: [...String(out || '')].length,
    hasPinReview: String(out || '').includes('【钉住复核】'),
    hasPremise: String(out || '').includes('【前提待核】'),
    premiseLines: (String(out || '').match(/【前提待核】/g) || []).length,
    p933: p933 ? { open: p933.open, promiseStatus: p933.promiseStatus, validUntil: p933.validUntil || null, dead: !!p933.dead } : null,
    text: String(out || ''),
  }))
}

test('memory_search review:true 不涨 arousal/confidence', () => {
  const home = mkdtempSync(join(tmpdir(), 'c2-t206-search-'))
  try {
    const r = spawnSync(process.execPath, [SELF], { env: { ...process.env, T206_CHILD: '1', T206_SCENARIO: 'search', T206_HOME: home, HOME: home, USERPROFILE: home }, encoding: 'utf8', timeout: 120000 })
    assert.equal(r.status, 0, r.stderr || r.stdout)
    const last = r.stdout.trim().split(/\r?\n/).filter(Boolean).pop()
    const j = JSON.parse(last)
    assert.equal(j.afterDefault.arousal, 0, '默认 review:false 不动 arousal')
    assert.equal(j.afterReview.arousal, 0, 'review:true 命中也不涨 arousal')
    assert.equal(j.afterDefault.confidence, 0.85)
    assert.equal(j.afterReview.confidence, 0.85)
    assert.equal(j.afterReview.hit, 1, 'hit 应记 1 次')
  } finally { try { rmSync(home, { recursive: true, force: true }) } catch {} }
})

function runInject(scenario, extraEnv = {}, query = '今天天气怎么样') {
  const home = mkdtempSync(join(tmpdir(), 'c2-t206-inj-'))
  try {
    const env = { ...process.env, T206_CHILD: '1', T206_SCENARIO: scenario, T206_HOME: home, T206_QUERY: query, HOME: home, USERPROFILE: home }
    for (const k of ['C2_STAKES', 'C2_PREMISE', 'C2_PIN_REVIEW']) delete env[k]
    Object.assign(env, extraEnv)
    const r = spawnSync(process.execPath, [SELF], { env, encoding: 'utf8', timeout: 120000 })
    assert.equal(r.status, 0, r.stderr || r.stdout)
    return JSON.parse(r.stdout.trim().split(/\r?\n/).filter(Boolean).pop())
  } finally { try { rmSync(home, { recursive: true, force: true }) } catch {} }
}

test('注入：默认/无到期与 off 逐字相同；到期 pin 只提示不自动拔；C2_PIN_REVIEW=off 可关', () => {
  const base = runInject('base', { C2_PREMISE: 'shadow', C2_PIN_REVIEW: 'off', C2_STAKES: 'off' })
  const dflt = runInject('base', {}, '今天天气怎么样')
  assert.equal(dflt.hasPinReview, false)
  assert.equal(dflt.hasPremise, false)
  assert.equal(dflt.text, base.text, '默认 shadow/无到期应与 off 逐字相同')
  assert.equal(base.text, dflt.text)

  const due = runInject('due', { C2_PREMISE: 'shadow' }, '今天天气怎么样')
  assert.equal(due.hasPinReview, true, '到期 pin 应出一行【钉住复核】')
  assert.ok(/不自动拔/.test(due.text))
  assert.equal(due.p933, null)
  // 到期 pin 不被自动拔：pins 文件不动（重新读临时 HOME 已销毁，这里用 pinReviewLine 单测覆盖；注入只读）
  const off = runInject('pin-off', { C2_PIN_REVIEW: 'off' }, '今天天气怎么样')
  assert.equal(off.hasPinReview, false, 'C2_PIN_REVIEW=off 不出')
})

test('注入：C2_PREMISE=on + 相关问句才出【前提待核】；shadow/无关问句不出；不自动改承诺状态', () => {
  const relQ = '人格守恒神作成了之后答应我的还算数吗'
  const onRel = runInject('premise', { C2_PREMISE: 'on' }, relQ)
  assert.equal(onRel.hasPremise, true, '相关问句应出前提提示')
  assert.equal(onRel.premiseLines, 1, '最多 1 条')
  assert.ok(/不自动结案/.test(onRel.text))
  assert.ok(onRel.p933 && onRel.p933.open === true && onRel.p933.promiseStatus === 'open' && !onRel.p933.validUntil && !onRel.p933.dead, '不得自动改承诺状态/关掉')
  const onUnrel = runInject('premise', { C2_PREMISE: 'on' }, '今天天气怎么样')
  assert.equal(onUnrel.hasPremise, false, '无关问句不出')
  const shadow = runInject('premise', { C2_PREMISE: 'shadow' }, relQ)
  assert.equal(shadow.hasPremise, false, 'shadow 不进注入')
  const off = runInject('premise', { C2_PREMISE: 'off' }, relQ)
  assert.equal(off.hasPremise, false, 'off 不进注入')
})
