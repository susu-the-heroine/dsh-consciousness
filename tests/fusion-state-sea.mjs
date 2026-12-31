#!/usr/bin/env node
/**
 * 每海运行态独立 · relation / moodline / thinkauto / 心跳 / 定时器 / 注入（2026-12-28）
 * ==============================================================================
 *
 * 收口「每海运行态独立」里真实会串内容的运行态：
 *   1) relationlog：main 旧全局 ~/.dsh/consciousness-relation.json；非 main=<root>/seas/<sea>/relation.json。
 *      readHistory / recordToday / recentHistory 按海；main 旧调用不变；sid 绑定能解析。
 *   2) moodline：main 旧全局 ~/.dsh/consciousness-moodline.json；非 main=<root>/seas/<sea>/moodline.json。
 *      linePath / readLine / recordDims / recentDays / recentSeries 按海；main 旧调用不变。
 *   3) thinkauto：pending 念头/题面与"该不该想"的闸门按海：
 *      main 旧全局 consciousness-thoughts.json / consciousness-thinkgate.json；
 *      非 main=<root>/seas/<sea>/thinkauto.json / thinkgate.json。非 main 不读写 main 的念头/闸门。
 *   4) tick / think：tickOnce(sea) 把心跳、折线、待成文念头落本海；planThink/finishThink 按 sea 挑/写本海念头池。
 *   5) 定时器：decayHeartsOnce / autoRecallAllSeas / autoThinkAllSeas 逐海跑（main + seas/*），
 *      不把 main 的心跳/想起/念头灌给别海；非 main 也不会被漏掉。
 *   6) inject 全链路（真 mountAutoInject + 真 __dshInjectBuild）：alpha / beta / main 三窗口，
 *      注入文本里的关系（【咱们】走势）、pending 念头、心情（【她这会儿】/心跳）各认各的；
 *      inject 写入的关系日格、moodline、pending 已递标记都只落本海；main 仍读写旧全局。
 *      备注：注入文本本身不直接渲染 moodline 折线，心情来自本海心跳；moodline 落盘另测。
 *
 * 隔离：每个用例一个子进程 + 临时 HOME + 临时 CONSCIOUSNESS_HOME；先断言 homedir 落在临时目录再 import lib。
 *       不读、不写 live / 真新根。只读真实 lib 函数，不造假通过。
 *
 * 用法：node --test tests/fusion-state-sea.mjs
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const SELF = fileURLToPath(import.meta.url)
const WORK = fileURLToPath(new URL('..', import.meta.url))
const CASE = 'FUSE_STATE_SEA_CASE'

const CASE_EXPECT = {
  relation: 24,
  moodline: 24,
  thinkauto: 34,
  tick: 20,
  timers: 18,
  inject: 40,
}

/* ============================== 父进程 ============================== */

function childEnv(home, root) {
  const env = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(DSH_|C2_|CONSCIOUSNESS_|FUSE_STATE_SEA_)/.test(k)) continue
    env[k] = v
  }
  return {
    ...env,
    USERPROFILE: home,
    HOME: home,
    // 2026-12-28 G12：这些用例按「旧全局在临时 HOME」断言 → 显式指回（C2_LEGACY_HOME）。
    C2_LEGACY_HOME: home,
    TMP: join(home, 'tmp'),
    TEMP: join(home, 'tmp'),
    CONSCIOUSNESS_HOME: root,
    C2_NO_MONITOR: '1',
    C2_NO_WARM: '1',
    C2_NO_VECTOR_BACKFILL: '1',
    C2_NO_REFUSAL_LOG: '1',
    C2_KERNEL: 'off',
    C2_FUSION_PANEL: '0',
    DSH_AUTO_WRITE: '0',
    DSH_AUTO_EXTRACT: '0',
    DSH_SQLITE_MIRROR: '0',
    DSH_WRITER: 'js',
    C2_BACKUP_PRUNE: '0',
  }
}

function runCase(name) {
  const base = mkdtempSync(join(tmpdir(), `c2-state-sea-${name}-`))
  const home = join(base, 'home')
  const root = join(base, 'newroot')
  mkdirSync(home, { recursive: true })
  mkdirSync(join(home, 'tmp'), { recursive: true })
  try {
    const r = spawnSync(process.execPath, [SELF], {
      cwd: WORK,
      env: { ...childEnv(home, root), [CASE]: name },
      encoding: 'utf8',
      timeout: 180000,
      windowsHide: true,
    })
    const line = String(r.stdout || '').split(/\r?\n/).filter((x) => x.startsWith('__RESULT__')).pop()
    let res = null
    try { res = JSON.parse(String(line || '').slice('__RESULT__'.length)) } catch {}
    if (r.status !== 0 || !res || res.ok !== true) {
      throw new Error(`${name} 子进程失败（status=${r.status}）：\n${String(r.stderr || r.stdout || '').slice(-3500)}`)
    }
    return res
  } finally {
    try { rmSync(base, { recursive: true, force: true }) } catch {}
  }
}

if (!process.env[CASE]) {
  test('relationlog 按海：alpha/beta/main 各写各的，main 旧全局兼容，sid 绑定可解析', () => {
    const r = runCase('relation')
    assert.ok(r.assertions >= CASE_EXPECT.relation, `断言数过少：${r.assertions}`)
  })

  test('moodline 按海：linePath/recordDims/recentDays/recentSeries 互不串，main 旧全局兼容', () => {
    const r = runCase('moodline')
    assert.ok(r.assertions >= CASE_EXPECT.moodline, `断言数过少：${r.assertions}`)
  })

  test('thinkauto 按海：pending 念头/题面与闸门落本海，非 main 不读写 main；planThink/finishThink 按 sea', () => {
    const r = runCase('thinkauto')
    assert.ok(r.assertions >= CASE_EXPECT.thinkauto, `断言数过少：${r.assertions}`)
  })

  test('tickOnce(sea)：心跳、moodline、待成文念头各落本海；main 旧全局行为不变', () => {
    const r = runCase('tick')
    assert.ok(r.assertions >= CASE_EXPECT.tick, `断言数过少：${r.assertions}`)
  })

  test('定时器逐海：心跳衰减/自动想起/自动想处理 alpha+beta+main，不互相灌也不漏非 main', () => {
    const r = runCase('timers')
    assert.ok(r.assertions >= CASE_EXPECT.timers, `断言数过少：${r.assertions}`)
  })

  test('注入全链路：alpha/beta/main 的关系走势、pending 念头、心情互不串；关系/折线/题面只写本海', () => {
    const r = runCase('inject')
    assert.ok(r.assertions >= CASE_EXPECT.inject, `断言数过少：${r.assertions}`)
  })
} else {
  try {
    await child()
  } catch (e) {
    console.error('FAIL ' + (e && e.stack ? e.stack : e))
    process.exitCode = 1
  }
}

/* ============================== 子进程 ============================== */

async function child() {
  const name = process.env[CASE]
  const home = process.env.USERPROFILE
  const root = process.env.CONSCIOUSNESS_HOME || ''
  assert.ok(home && resolve(home) === resolve(homedir()), 'homedir() 没落到临时 HOME：' + homedir())
  assert.ok(root && resolve(root) !== resolve(home), 'CONSCIOUSNESS_HOME 必须是临时 HOME 下的新根')

  let n = 0
  const ok = (cond, msg) => { n++; assert.ok(cond, msg) }
  const eq = (a, b, msg) => { n++; assert.equal(a, b, msg) }
  const has = (s, x) => String(s).includes(x)
  const no = (s, x, msg) => ok(!String(s).includes(x), msg || `不该出现「${x}」`)

  const jread = (f, fallback = null) => {
    try { return JSON.parse(readFileSync(f, 'utf8').replace(/^\uFEFF/, '')) } catch { return fallback }
  }
  const jw = (f, o) => { mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, JSON.stringify(o), 'utf8') }
  const wl = (f, t) => { mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, t, 'utf8') }
  const snap = (f) => { try { return readFileSync(f, 'utf8') } catch { return null } }
  const dayKey = (ts) => {
    const d = new Date(Number(ts) || Date.now())
    const p = (x) => String(x).padStart(2, '0')
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate())
  }
  const today = dayKey(Date.now())

  if (name === 'relation') await caseRelation({ home, root, ok, eq, no, has, jw, jread, snap, dayKey, today })
  else if (name === 'moodline') await caseMoodline({ home, root, ok, eq, no, has, jw, jread, snap, dayKey, today })
  else if (name === 'thinkauto') await caseThinkauto({ home, root, ok, eq, no, has, jw, jread, snap, dayKey, today })
  else if (name === 'tick') await caseTick({ home, root, ok, eq, no, has, jw, jread, snap, dayKey, today })
  else if (name === 'timers') await caseTimers({ home, root, ok, eq, no, has, jw, jread, snap, dayKey, today })
  else if (name === 'inject') await caseInject({ home, root, ok, eq, no, has, jw, jread, snap, wl, dayKey, today })
  else throw new Error('未知用例：' + name)

  console.log('__RESULT__' + JSON.stringify({ ok: true, case: name, assertions: n }))
}

function P(id, title, text, extra = {}) {
  return {
    id, title, titleFull: title, text, kind: 'fact', tag: '【实】', era: 'dsh', layer: 'core',
    imp: 0.8, src: 'fixture', x: 0, y: 0, z: 0, born: Date.now() - 20 * 86400000, lastSeen: Date.now() - 3600000,
    recallCount: 0, strength: 45, arousal: 6, polarity: 0, category: ['事件'], evidenceRef: null, confidence: 0.9,
    ...extra,
  }
}

/* ---------------- 1) relationlog ---------------- */
async function caseRelation({ home, root, ok, eq, no, has, jw, jread, snap, dayKey, today }) {
  const { ensureLayout, ensureSea } = await import('../lib/fusion-root.js')
  const fb = await import('../lib/fusion-bindings.js')
  const rel = await import('../lib/relationlog.js')
  ensureLayout(root)
  ensureSea(root, 'alpha', { name: '甲' }); ensureSea(root, 'beta', { name: '乙' }); ensureSea(root, 'empty', { name: '空' })

  const globalRel = join(home, '.dsh', 'consciousness-relation.json')
  const alphaRel = join(root, 'seas', 'alpha', 'relation.json')
  const betaRel = join(root, 'seas', 'beta', 'relation.json')

  eq(rel.relationPath(), globalRel, 'relationPath() 默认仍走 main 旧全局')
  eq(rel.relationPath('main', { root }), globalRel, '显式 main 也走旧全局')
  eq(rel.relationPath('alpha', { root }), alphaRel, 'alpha 走本海 seas/alpha/relation.json')
  eq(rel.relationPath('alpha', root), alphaRel, '第二参直接传 root 也认')
  eq(rel.relationPath({ sea: 'beta', root }), betaRel, '对象形式也认')
  eq(rel.relationPath('../evil', { root }), '', '非法海名不拼路径')
  eq(rel.relationPath('Bad Name', { root }), '', '带空格海名不拼路径')

  const now = Date.now()
  const y = now - 86400000
  // alpha：昨天陌生 → 今天熟人（真的走 recordToday 落盘）
  ok(rel.recordToday({ events: 1, kept: 0, broken: 0, days: 1 }, y, { sea: 'alpha', root }), 'alpha 昨天写成功')
  ok(rel.recordToday({ events: 10, kept: 2, broken: 0, days: 10 }, now, { sea: 'alpha', root }), 'alpha 今天写成功')
  ok(existsSync(alphaRel), 'alpha 关系历史落本海 relation.json')
  ok(!existsSync(betaRel), 'alpha 写完不碰 beta 的 relation.json')
  ok(!existsSync(globalRel), 'alpha 写完不碰 main 旧全局')
  const alphaSnap = snap(alphaRel)

  // beta：今天并肩（比 alpha 高一档，用来验不串）
  ok(rel.recordToday({ events: 6, kept: 4, broken: 0, days: 12 }, now, { sea: 'beta', root }), 'beta 今天写成功')
  ok(existsSync(betaRel), 'beta 关系历史落本海 relation.json')
  eq(snap(alphaRel), alphaSnap, 'beta 写今天不改 alpha 的 relation.json')
  ok(!existsSync(globalRel), 'beta 写完不碰 main 旧全局')
  const betaSnap = snap(betaRel)

  // main：不传 sea 的旧调用仍写旧全局
  ok(rel.recordToday({ events: 30, kept: 6, broken: 0, days: 20 }, now), 'main 不传 sea 写成功（旧行为）')
  ok(existsSync(globalRel), 'main 关系历史仍写旧全局')
  eq(snap(alphaRel), alphaSnap, 'main 写今天不改 alpha')
  eq(snap(betaRel), betaSnap, 'main 写今天不改 beta')
  ok(!existsSync(join(root, 'seas', 'main', 'relation.json')), 'main 不额外落 seas/main/relation.json')

  // 读端：各读各的
  const ah = rel.recentHistory(14, { sea: 'alpha', root })
  const bh = rel.recentHistory(14, { sea: 'beta', root })
  const mh = rel.recentHistory(14)
  eq(ah.length, 2, 'alpha 两周内 2 格')
  eq(rel.describeHistory(ah), '从陌生走到了熟人', 'alpha 走势：从陌生走到了熟人')
  eq(bh.length, 1, 'beta 两周内 1 格')
  eq(bh[0].stage, '并肩', 'beta 今天算出来是并肩')
  eq(rel.describeHistory(bh), '', 'beta 只有一格 → 没有走势')
  eq(mh.length, 1, 'main 两周内 1 格')
  eq(mh[0].events, 30, 'main 那格是 main 自己的 events=30')
  no(JSON.stringify(ah), '并肩', 'alpha 历史里没有 beta 的并肩')
  no(JSON.stringify(bh), '熟人', 'beta 历史里没有 alpha 的熟人')
  eq(rel.readHistory('alpha', { root }).days[dayKey(now)].stage, '熟人', 'readHistory(alpha) 读本海')
  eq(rel.readHistory({ sea: 'beta', root }).days[dayKey(now)].stage, '并肩', 'readHistory({sea:beta}) 读本海')
  eq(Object.keys(rel.readHistory('empty', { root }).days).length, 0, '空海读不到任何关系历史')
  eq(rel.readHistory().days[dayKey(now)].events, 30, 'readHistory() 默认读 main 旧全局')

  // 绑定解析：显式 sid 绑到 alpha → 读 alpha
  eq(fb.bindWindow(root, 'alpha', 'w-alpha').ok, true, '绑窗口 w-alpha → alpha')
  const viaSid = rel.recentHistory(14, { sid: 'w-alpha', root })
  eq(viaSid.length, 2, 'recentHistory({sid}) 按窗口绑定读 alpha')
  ok(has(JSON.stringify(viaSid), '熟人') && !has(JSON.stringify(viaSid), '并肩'), '绑定解析只出 alpha')

  // 非法海名：不读、不写
  eq(rel.recordToday({ events: 1 }, now, { sea: '../evil', root }), false, '非法海名写失败')
  eq(Object.keys(rel.readHistory('../evil', { root }).days).length, 0, '非法海名读出空账')
  eq(existsSync(join(root, 'seas', 'alpha', 'relation.json.lock')), false, '写完不留锁文件')
}

/* ---------------- 2) moodline ---------------- */
async function caseMoodline({ home, root, ok, eq, no, has, jw, jread, snap, dayKey, today }) {
  const { ensureLayout, ensureSea } = await import('../lib/fusion-root.js')
  const fb = await import('../lib/fusion-bindings.js')
  const ml = await import('../lib/moodline.js')
  ensureLayout(root)
  ensureSea(root, 'alpha', { name: '甲' }); ensureSea(root, 'beta', { name: '乙' }); ensureSea(root, 'empty', { name: '空' })

  const globalMl = join(home, '.dsh', 'consciousness-moodline.json')
  const alphaMl = join(root, 'seas', 'alpha', 'moodline.json')
  const betaMl = join(root, 'seas', 'beta', 'moodline.json')

  eq(ml.linePath(), globalMl, 'linePath() 默认仍走 main 旧全局')
  eq(ml.linePath('main', { root }), globalMl, '显式 main 走旧全局')
  eq(ml.linePath('alpha', { root }), alphaMl, 'alpha 走本海 moodline.json')
  eq(ml.linePath('alpha', root), alphaMl, '第二参直接传 root 也认')
  eq(ml.linePath({ sea: 'beta', root }), betaMl, '对象形式也认')
  eq(ml.linePath('../evil', { root }), '', '非法海名不拼路径')

  const now = Date.now()
  const A1 = { calm: 0.9, flutter: 0.2, lonely: 0, weary: 0.1 }
  const B1 = { calm: 0.1, flutter: 0, lonely: 0.8, weary: 0.7 }
  const M1 = { calm: 0.5, flutter: 0.5, lonely: 0.2, weary: 0.2 }

  ok(ml.recordDims(A1, now, { sea: 'alpha', root }), 'alpha 折线写成功')
  ok(existsSync(alphaMl), 'alpha 折线落本海 moodline.json')
  ok(!existsSync(betaMl), 'alpha 写完不碰 beta 折线')
  ok(!existsSync(globalMl), 'alpha 写完不碰 main 旧全局')
  const alphaSnap = snap(alphaMl)

  ok(ml.recordDims(B1, now, { sea: 'beta', root }), 'beta 折线写成功')
  ok(existsSync(betaMl), 'beta 折线落本海 moodline.json')
  eq(snap(alphaMl), alphaSnap, 'beta 写今天不改 alpha 折线')
  ok(!existsSync(globalMl), 'beta 写完不碰 main 旧全局')
  const betaSnap = snap(betaMl)

  ok(ml.recordDims(M1, now), 'main 不传 sea 写成功（旧行为）')
  ok(existsSync(globalMl), 'main 折线仍写旧全局')
  eq(snap(alphaMl), alphaSnap, 'main 写今天不改 alpha')
  eq(snap(betaMl), betaSnap, 'main 写今天不改 beta')
  ok(!existsSync(join(root, 'seas', 'main', 'moodline.json')), 'main 不额外落 seas/main/moodline.json')

  // 读端：只认本海
  const ad = ml.recentDays(14, { sea: 'alpha', root })
  const bd = ml.recentDays(14, { sea: 'beta', root })
  const md = ml.recentDays(14)
  eq(ad.length, 1, 'alpha 近 14 天 1 格')
  eq(ad[0].avg.calm, 0.9, 'alpha calm=0.9')
  eq(bd[0].avg.lonely, 0.8, 'beta lonely=0.8')
  eq(md[0].avg.calm, 0.5, 'main calm=0.5')
  eq(ml.readLine('alpha', { root }).days[dayKey(now)].n, 1, 'readLine(alpha) 读本海')
  eq(ml.readLine({ sea: 'beta', root }).days[dayKey(now)].n, 1, 'readLine({sea:beta}) 读本海')
  eq(Object.keys(ml.readLine('empty', { root }).days).length, 0, '空海读不到折线')
  eq(ml.recentSeries(72, { sea: 'beta', root }).length, 1, 'recentSeries(beta) 只出本海当天序列')
  ok(ml.recentSeries(72, { sea: 'beta', root })[0].s < 0, 'beta 冷热分为负（lonely/weary 主导）')
  ok(ml.recentSeries(72, { sea: 'alpha', root })[0].s > 0, 'alpha 冷热分为正（calm/flutter 主导）')

  // 再采一次 alpha：只动 alpha 的 n，beta/main 不动
  ok(ml.recordDims({ calm: 0.7, flutter: 0.2, lonely: 0, weary: 0.1 }, now + 1000, 'alpha', { root }), 'alpha 第二次采样成功（海名直传）')
  eq(ml.readLine('alpha', { root }).days[dayKey(now)].n, 2, 'alpha 当天 n 滚到 2')
  eq(ml.readLine('beta', { root }).days[dayKey(now)].n, 1, 'beta 当天 n 仍是 1')
  eq(ml.readLine().days[dayKey(now)].n, 1, 'main 当天 n 仍是 1')

  // 绑定解析
  eq(fb.bindWindow(root, 'beta', 'w-beta').ok, true, '绑窗口 w-beta → beta')
  const viaSid = ml.recentDays(14, { sid: 'w-beta', root })
  eq(viaSid.length, 1, 'recentDays({sid}) 按窗口绑定读 beta')
  eq(viaSid[0].avg.lonely, 0.8, '绑定解析读到的确是 beta 的折线')

  // 非法海名：不读、不写，不留锁
  eq(ml.recordDims({ calm: 1 }, now, { sea: '../evil', root }), false, '非法海名写失败')
  eq(Object.keys(ml.readLine('../evil', { root }).days).length, 0, '非法海名读出空账')
  eq(existsSync(alphaMl + '.lock'), false, '写完不留锁文件')
}

/* ---------------- 3) thinkauto + think ---------------- */
async function caseThinkauto({ home, root, ok, eq, no, has, jw, jread, snap, dayKey, today }) {
  const dsh = join(home, '.dsh')
  mkdirSync(dsh, { recursive: true })
  // planThink 需要自模式 max 才出题面（selfmode 是全局档位，本任务不动它）
  writeFileSync(join(dsh, 'consciousness-selfmode.json'), JSON.stringify({ version: 1, level: 'max', day: today, thoughtsToday: 0, tokensToday: 0, failures: 0 }), 'utf8')
  const { ensureLayout, ensureSea, layoutFor } = await import('../lib/fusion-root.js')
  const ta = await import('../lib/thinkauto.js')
  const sm = await import('../lib/selfmind.js')
  ensureLayout(root)
  ensureSea(root, 'alpha', { name: '甲' }); ensureSea(root, 'beta', { name: '乙' })

  const globalTh = join(dsh, 'consciousness-thoughts.json')
  const globalGate = join(dsh, 'consciousness-thinkgate.json')
  const alphaTh = join(root, 'seas', 'alpha', 'thinkauto.json')
  const betaTh = join(root, 'seas', 'beta', 'thinkauto.json')
  const alphaGate = join(root, 'seas', 'alpha', 'thinkgate.json')
  const betaGate = join(root, 'seas', 'beta', 'thinkgate.json')

  eq(ta.thoughtsPath(), globalTh, 'thoughtsPath() 默认仍走 main 旧全局')
  eq(ta.thoughtsPath('alpha', { root }), alphaTh, 'alpha 题面/念头落 seas/alpha/thinkauto.json')
  eq(ta.thoughtsPath({ sea: 'beta', root }), betaTh, '对象形式也认')
  eq(ta.gatePath(), globalGate, 'gatePath() 默认仍走 main 旧全局')
  eq(ta.gatePath('alpha', { root }), alphaGate, 'alpha 闸门落 seas/alpha/thinkgate.json')
  eq(ta.thoughtsPath('../evil', { root }), '', '非法海名不拼路径')
  eq(ta.gatePath('Bad Name', { root }), '', '非法海名不拼闸门路径')

  const now = Date.now()
  const pA = { id: 11, title: '甲海种子', text: '在甲海等了 8 天，还是没等到回信。', imp: 0.9, arousal: 6, lastSeen: now - 3 * 86400000, category: ['事件'], entities: ['甲海'] }
  const pB = { id: 21, title: '乙海种子', text: '在乙海等了 9 天，还是没等到回信。', imp: 0.9, arousal: 6, lastSeen: now - 3 * 86400000, category: ['事件'], entities: ['乙海'] }
  const pM = { id: 31, title: 'main种子', text: '在main等了 7 天，还是没等到回信。', imp: 0.9, arousal: 6, lastSeen: now - 3 * 86400000, category: ['事件'], entities: ['main'] }

  // --- 真跑 autoThinkOnce：三海各一次 ---
  const ra = await ta.autoThinkOnce([pA], { sea: 'alpha', root, now })
  ok(ra.ok === true && ra.thought && ra.thought.seedId === 11, 'alpha autoThinkOnce 成功且种子是本海的')
  ok(String(ra.thought.prompt || '').length > 0, 'alpha 题面已备好（selfmode=max）')
  ok(ra.thought.ops.length >= 1, 'alpha 想到至少一种动作（8 天 → 外推）')
  ok(existsSync(alphaTh), 'alpha 念头/题面落本海 thinkauto.json')
  ok(existsSync(alphaGate), 'alpha 闸门落本海 thinkgate.json')
  ok(!existsSync(globalTh), 'alpha 想一次不创建 main 旧全局念头文件')
  ok(!existsSync(globalGate), 'alpha 想一次不创建 main 旧全局闸门')
  eq(jread(alphaGate).count, 1, 'alpha 闸门 count=1')
  eq(jread(alphaGate).last, now, 'alpha 闸门 last=now')

  const rb = await ta.autoThinkOnce([pB], { sea: 'beta', root, now: now + 1 })
  ok(rb.ok === true && rb.thought.seedId === 21, 'beta autoThinkOnce 成功且种子是本海的')
  eq(jread(alphaTh).items.length, 1, 'beta 想一次不改 alpha 念头文件')
  eq(jread(alphaGate).count, 1, 'beta 想一次不改 alpha 闸门')
  ok(!existsSync(globalTh) && !existsSync(globalGate), 'beta 想一次也不碰 main 旧全局')

  const rm = await ta.autoThinkOnce([pM], { now: now + 2 })
  ok(rm.ok === true && rm.thought.seedId === 31, 'main autoThinkOnce 成功（不传 sea 旧行为）')
  ok(existsSync(globalTh) && existsSync(globalGate), 'main 念头/闸门仍写旧全局')
  ok(!existsSync(join(root, 'seas', 'main', 'thinkauto.json')), 'main 不额外落 seas/main/thinkauto.json')
  ok(!existsSync(join(root, 'seas', 'main', 'thinkgate.json')), 'main 不额外落 seas/main/thinkgate.json')
  eq(jread(globalGate).count, 1, 'main 闸门 count=1')
  eq(jread(alphaTh).items.length, 1, 'main 想一次不改 alpha 念头文件')
  eq(jread(betaTh).items.length, 1, 'main 想一次不改 beta 念头文件')

  // 文件内容互不串
  ok(has(JSON.stringify(jread(alphaTh)), '甲海种子'), 'alpha 文件里只有甲海种子')
  no(JSON.stringify(jread(alphaTh)), '乙海种子', 'alpha 文件没有乙海种子')
  no(JSON.stringify(jread(alphaTh)), 'main种子', 'alpha 文件没有 main 种子')
  ok(has(JSON.stringify(jread(betaTh)), '乙海种子') && !has(JSON.stringify(jread(betaTh)), '甲海种子'), 'beta 文件只有乙海种子')
  ok(has(JSON.stringify(jread(globalTh)), 'main种子') && !has(JSON.stringify(jread(globalTh)), '甲海种子') && !has(JSON.stringify(jread(globalTh)), '乙海种子'), 'main 旧全局只有 main 种子')

  // 读端
  eq(ta.readThoughts({ sea: 'alpha', root })[0].seedTitle, '甲海种子', 'readThoughts({sea:alpha}) 只读本海')
  eq(ta.readThoughts('beta', { root })[0].seedTitle, '乙海种子', 'readThoughts(beta,{root}) 只读本海')
  eq(ta.readThoughts()[0].seedTitle, 'main种子', 'readThoughts() 默认读 main 旧全局')

  // --- 闸门/该不该想：按海 ---
  jw(join(layoutFor(root, 'alpha').evidence, 'data.json'), { points: [pA], edges: [] })
  jw(join(layoutFor(root, 'beta').evidence, 'data.json'), { points: [pB], edges: [] })
  jw(join(layoutFor(root, 'main').evidence, 'data.json'), { points: [pM], edges: [] })
  const gate = (count) => ({ day: today, count, last: 0, failed: {} })
  jw(alphaGate, gate(20)); jw(betaGate, gate(0)); jw(globalGate, gate(20))
  const ga = ta.shouldThinkNow([pA], null, now, 'alpha', { root })
  const gb = ta.shouldThinkNow([pB], null, now, 'beta', { root })
  const gm = ta.shouldThinkNow([pM], null, now)
  eq(ga.ok, false, 'alpha 闸门 count=20 → 不想')
  ok(has(ga.why, '兜底上限'), 'alpha 拒绝原因是本海闸门兜底上限')
  eq(gb.ok, true, 'beta 闸门 count=0 且有新料 → 想')
  eq(gb.mode, 'chat', 'beta 判定为刚说过话但库里有新东西')
  eq(gm.ok, false, 'main 不传 sea 仍读旧全局闸门 count=20 → 不想')
  eq(ta.shouldThinkNow([pB], null, now, 'beta').ok, true, 'shouldThinkNow 不带 opts 也按海读（SEAS_DIR）')

  // --- 死种子冷却也按海 ---
  const pLow = { id: 12, title: '低分种子', text: '嗯', imp: 0.1, arousal: 1, lastSeen: now }
  jw(alphaGate, { day: today, count: 0, last: 0, failed: { 11: now } })
  jw(betaGate, { day: today, count: 0, last: 0, failed: {} })
  jw(globalGate, { day: today, count: 0, last: 0, failed: {} })
  eq(ta.pickSeed([pA, pLow], now, { sea: 'alpha', root }).id, 12, 'alpha 冷却 11 → 挑 12')
  eq(ta.pickSeed([pA, pLow], now, { sea: 'beta', root }).id, 11, 'beta 没冷却 → 仍挑 11')
  eq(ta.pickSeed([pA, pLow], now).id, 11, 'main 旧调用仍读旧全局闸门 → 挑 11')

  // --- markThought 按海 ---
  jw(alphaGate, gate(0)); jw(betaGate, gate(0)); jw(globalGate, gate(0))
  ta.markThought(now, { sea: 'alpha', root })
  eq(jread(alphaGate).count, 1, 'markThought(alpha) 只加 alpha')
  eq(jread(betaGate).count, 0, 'markThought(alpha) 不动 beta')
  eq(jread(globalGate).count, 0, 'markThought(alpha) 不动 main 旧全局')

  // --- 题面 offered/written 按海 ---
  const aOffBefore = snap(alphaTh); const bOffBefore = snap(betaTh); const mOffBefore = snap(globalTh)
  ta.markPromptOffered(now, { sea: 'alpha', root })
  eq(jread(alphaTh).items[0].offered, now, 'alpha 题面标已递')
  eq(snap(betaTh), bOffBefore, 'alpha 标已递不改 beta 题面')
  eq(snap(globalTh), mOffBefore, 'alpha 标已递不改 main 题面')
  ta.markPromptWritten(now + 1, { sea: 'alpha', root })
  eq(jread(alphaTh).items[0].written, now + 1, 'alpha 题面标已写')
  eq(snap(betaTh), bOffBefore, 'alpha 标已写不改 beta 题面')
  eq(snap(globalTh), mOffBefore, 'alpha 标已写不改 main 题面')
  ta.markPromptOffered(now + 2)
  eq(jread(globalTh).items[0].offered, now + 2, '不传 sea 的 markPromptOffered 旧调用仍标 main 旧全局')
  no(JSON.stringify(jread(globalTh).items), '甲海种子', 'main 题面文件里没有 alpha 的种子')

  // --- 想不出动作的种子：失败冷却只写本海 ---
  const dead = { id: 99, title: '死种子', text: '嗯', imp: 0.5, arousal: 2, lastSeen: now }
  jw(alphaGate, gate(0)); jw(betaGate, gate(0)); jw(globalGate, gate(0))
  const rd = await ta.autoThinkOnce([dead], { sea: 'alpha', root, now: now + 10 })
  eq(rd.ok, false, '死种子 autoThinkOnce 失败')
  eq(Number(jread(alphaGate).failed['99']) > 0, true, 'alpha 闸门记下死种子失败')
  eq(jread(betaGate).failed && jread(betaGate).failed['99'], undefined, 'beta 闸门没被写死种子')
  eq(jread(globalGate).failed && jread(globalGate).failed['99'], undefined, 'main 旧全局闸门没被写死种子')
  eq(ta.pickSeed([dead, pLow], now, { sea: 'alpha', root }).id, 12, 'alpha 挑种子时跳过冷却中的死种子')

  // --- think.js：planThink 按海挑种子，finishThink 按海写念头池 ---
  const th = await import('../lib/think.js')
  const A_THOUGHT = '在甲海等了 8 天，还是没等到回信。'
  const ft = th.finishThink(A_THOUGHT, 12, now + 20, { sea: 'alpha', root })
  ok(ft.ok === true, 'finishThink(alpha) 写进本海念头池')
  ok(existsSync(join(root, 'seas', 'alpha', 'thoughts.json')), 'alpha 念头池在 seas/alpha/thoughts.json')
  ok(!existsSync(join(home, '.dsh', 'consciousness-self.json')), 'finishThink(alpha) 不写 main 旧全局念头池')
  ok(!existsSync(join(root, 'seas', 'beta', 'thoughts.json')), 'finishThink(alpha) 不写 beta 念头池')
  ok(sm.readSelf('alpha', { root }).thoughts.some((x) => x.text === A_THOUGHT), 'alpha 念头池里确实是甲海那句')
  const planA = th.planThink(now + 30, null, { sea: 'alpha', root })
  ok(planA.ok === true, 'planThink(alpha) 可出题面')
  ok(planA.seed && has(String(planA.seed.text), '甲海'), 'planThink(alpha) 从本海念头池挑到种子')
  const planM = th.planThink(now + 31, null)
  eq(planM.seed, null, 'planThink() 不传 sea 时 main 池空 → 不借 alpha 的念头')
}

/* ---------------- 4) tickOnce ---------------- */
async function caseTick({ home, root, ok, eq, no, has, jw, jread, snap, dayKey, today }) {
  const dsh = join(home, '.dsh')
  mkdirSync(dsh, { recursive: true })
  const { ensureLayout, ensureSea, layoutFor } = await import('../lib/fusion-root.js')
  const { tickOnce } = await import('../lib/tick.js')
  const sm = await import('../lib/selfmind.js')
  const ml = await import('../lib/moodline.js')
  ensureLayout(root)
  ensureSea(root, 'alpha', { name: '甲' }); ensureSea(root, 'beta', { name: '乙' })

  const now = Date.now()
  const pA = P(1, '甲海被勾住的卡', '甲海的事，等了 8 天。', { born: now - 30 * 86400000 })
  const pB = P(2, '乙海被勾住的卡', '乙海的事，等了 9 天。', { born: now - 30 * 86400000 })
  const pM = P(3, 'main被勾住的卡', 'main 的事，等了 7 天。', { born: now - 30 * 86400000 })
  jw(join(layoutFor(root, 'alpha').evidence, 'data.json'), { points: [pA], edges: [] })
  jw(join(layoutFor(root, 'beta').evidence, 'data.json'), { points: [pB], edges: [] })
  jw(join(layoutFor(root, 'main').evidence, 'data.json'), { points: [pM], edges: [] })

  const alphaHeart = join(root, 'seas', 'alpha', 'heart.json')
  const betaHeart = join(root, 'seas', 'beta', 'heart.json')
  const mainHeart = join(dsh, 'consciousness-heart.json')
  const globalThoughts = join(dsh, 'consciousness-self.json')
  const alphaThoughts = join(root, 'seas', 'alpha', 'thoughts.json')
  const betaThoughts = join(root, 'seas', 'beta', 'thoughts.json')
  const globalMl = join(dsh, 'consciousness-moodline.json')
  const alphaMl = join(root, 'seas', 'alpha', 'moodline.json')
  const betaMl = join(root, 'seas', 'beta', 'moodline.json')

  jw(alphaHeart, { energy: 0.5, fatigue: 0.1, updated: now, mix: { joy: 0.8 }, mixAt: now, grudge: 0, mood: 'happy' })
  jw(mainHeart, { energy: 0.3, fatigue: 0.6, updated: now, mix: { sad: 0.8 }, mixAt: now, grudge: 0, mood: 'low', moodText: 'main 的心' })
  const oldDay = dayKey(now - 8 * 86400000)
  jw(alphaMl, { version: 1, days: { [oldDay]: { n: 1, avg: { calm: 0.1111, flutter: 0, lonely: 0, weary: 0 }, peak: null, series: [] } } })
  jw(betaMl, { version: 1, days: { [oldDay]: { n: 1, avg: { calm: 0.9999, flutter: 0, lonely: 0, weary: 0 }, peak: null, series: [] } } })
  jw(globalMl, { version: 1, days: { [oldDay]: { n: 1, avg: { calm: 0.5555, flutter: 0, lonely: 0, weary: 0 }, peak: null, series: [] } } })
  const mainHeartSnap = snap(mainHeart)
  const betaMlSnap = snap(betaMl)

  // alpha 第一次：被勾一次，还不够「待成文」
  const t1 = tickOnce('alpha', now + 1000)
  eq(t1.drawn && t1.drawn.id, 1, 'alpha tick 勾到甲海自己的卡')
  eq(t1.seeded, false, '第一次被勾还不够待成文')
  ok(existsSync(alphaHeart), 'alpha tick 写本海 heart.json')
  ok(existsSync(alphaMl), 'alpha tick 写本海 moodline.json')
  ok(!existsSync(betaHeart), 'alpha tick 不创建 beta 心跳')
  ok(!existsSync(betaThoughts), 'alpha tick 不创建 beta 念头')
  ok(!existsSync(globalThoughts), 'alpha tick 不创建 main 旧全局念头')
  eq(snap(mainHeart), mainHeartSnap, 'alpha tick 不改 main 旧全局心跳')
  eq(snap(betaMl), betaMlSnap, 'alpha tick 不改 beta 折线')
  ok(existsSync(alphaMl) && has(snap(alphaMl), '0.1111') && !has(snap(alphaMl), '0.9999'), 'alpha 折线只含本海旧格')
  ok(has(snap(alphaMl), today), 'alpha 折线补上了今天一格')

  // alpha 第二次：同一条再勾一次 → 待成文念头进 alpha 念头池
  const t2 = tickOnce('alpha', now + 2000)
  eq(t2.seeded, true, '第二次被勾 → 记成待成文')
  ok(existsSync(alphaThoughts), 'alpha 待成文念头落本海 thoughts.json')
  ok(has(snap(alphaThoughts), '甲海被勾住的卡'), 'alpha 念头池里是甲海那条')
  no(snap(alphaThoughts), '乙海被勾住的卡', 'alpha 念头池没有乙海那条')
  no(snap(alphaThoughts), 'main被勾住的卡', 'alpha 念头池没有 main 那条')
  ok(!existsSync(globalThoughts), 'alpha tick 不写 main 旧全局念头池')
  eq(sm.listThoughts(5, true, { sea: 'alpha', root, includePlaceholders: true }).filter((x) => x.origin === 'pending').length, 1, 'alpha 池里待成文 1 条')
  eq(sm.listThoughts(5, true).length, 0, 'main 旧全局池仍是空')

  // beta 两次：各自落本海
  const alphaThoughtsSnap = snap(alphaThoughts)
  const alphaMlSnap = snap(alphaMl)
  tickOnce('beta', now + 3000)
  const bt2 = tickOnce('beta', now + 4000)
  eq(bt2.seeded, true, 'beta 两次被勾也待成文')
  ok(existsSync(betaHeart) && existsSync(betaMl) && existsSync(betaThoughts), 'beta tick 落本海心跳/折线/念头')
  ok(has(snap(betaThoughts), '乙海被勾住的卡') && !has(snap(betaThoughts), '甲海被勾住的卡'), 'beta 念头池只有乙海那条')
  eq(snap(alphaThoughts), alphaThoughtsSnap, 'beta tick 不改 alpha 念头池')
  eq(snap(alphaMl), alphaMlSnap, 'beta tick 不改 alpha 折线')
  ok(has(snap(betaMl), '0.9999') && !has(snap(betaMl), '0.1111'), 'beta 折线只含本海旧格')
  ok(has(snap(mainHeart), 'main 的心'), 'beta tick 不改 main 旧全局心跳')

  // main 两次：旧全局行为不变
  const main1 = tickOnce('main', now + 5000)
  const main2 = tickOnce('main', now + 6000)
  eq(main1.drawn && main1.drawn.id, 3, 'main tick 勾到 main 自己的卡')
  eq(main2.seeded, true, 'main 两次被勾也待成文')
  ok(existsSync(globalThoughts), 'main 待成文念头写旧全局 consciousness-self.json')
  ok(has(snap(globalThoughts), 'main被勾住的卡') && !has(snap(globalThoughts), '甲海被勾住的卡'), 'main 念头池只有 main 那条')
  ok(existsSync(globalMl) && has(snap(globalMl), '0.5555') && !has(snap(globalMl), '0.1111'), 'main 折线写旧全局且只含 main 旧格')
  ok(snap(mainHeart) !== mainHeartSnap, 'main tick 后旧全局心跳已被重写（含本海 beingDrawn）')
  ok(has(snap(mainHeart), 'beingDrawn'), 'main 心跳里记上了 main 的被勾住')
  ok(existsSync(mainHeart), 'main 心跳旧全局仍在')
  eq(snap(alphaThoughts), alphaThoughtsSnap, 'main tick 不改 alpha 念头池')

  // tick 后读端：各读各的
  const aPend = sm.listThoughts(5, true, { sea: 'alpha', root, includePlaceholders: true }).map((x) => x.title || x.text).join('|')
  const bPend = sm.listThoughts(5, true, { sea: 'beta', root, includePlaceholders: true }).map((x) => x.title || x.text).join('|')
  ok(has(aPend, '甲海') && !has(aPend, '乙海') && !has(aPend, 'main'), 'alpha 读端只读甲海念头')
  ok(has(bPend, '乙海') && !has(bPend, '甲海'), 'beta 读端只读乙海念头')
  eq(ml.recentDays(14, { sea: 'alpha', root }).length, 2, 'alpha 折线 2 格（旧格+今天）')
  eq(ml.recentDays(14, { sea: 'beta', root }).length, 2, 'beta 折线 2 格（旧格+今天）')
  eq(ml.recentDays(14).length, 2, 'main 折线 2 格（旧格+今天）')
  ok(has(JSON.stringify(ml.recentDays(14, { sea: 'alpha', root })), '0.1111') && !has(JSON.stringify(ml.recentDays(14, { sea: 'alpha', root })), '0.9999'), 'alpha 读端不含 beta 旧格')
}

/* ---------------- 5) 定时器 ---------------- */
async function caseTimers({ home, root, ok, eq, no, has, jw, jread, snap, dayKey, today }) {
  const dsh = join(home, '.dsh')
  mkdirSync(dsh, { recursive: true })
  writeFileSync(join(dsh, 'consciousness-selfmode.json'), JSON.stringify({ version: 1, level: 'max', day: today, thoughtsToday: 0, tokensToday: 0, failures: 0 }), 'utf8')
  const { ensureLayout, ensureSea, layoutFor } = await import('../lib/fusion-root.js')
  const { timerSeas, decayHeartsOnce, autoRecallAllSeas, autoThinkAllSeas } = await import('../lib/inject.js')
  const ta = await import('../lib/thinkauto.js')
  ensureLayout(root)
  ensureSea(root, 'alpha', { name: '甲' }); ensureSea(root, 'beta', { name: '乙' }); ensureSea(root, 'empty', { name: '空' })
  // 非法名字目录：timerSeas 要跳过
  try { mkdirSync(join(root, 'seas', 'Bad Name'), { recursive: true }) } catch {}

  const now = Date.now()
  const pA = { id: 1, title: '甲海想起的卡', text: '甲海的事，等了 8 天。', imp: 0.9, arousal: 7, polarity: 0, lastSeen: now - 2 * 86400000, born: now - 30 * 86400000, category: ['事件'] }
  const pB = { id: 2, title: '乙海想起的卡', text: '乙海的事，等了 9 天。', imp: 0.9, arousal: 7, polarity: 0, lastSeen: now - 2 * 86400000, born: now - 30 * 86400000, category: ['事件'] }
  const pM = { id: 3, title: 'main想起的卡', text: 'main 的事，等了 7 天。', imp: 0.9, arousal: 7, polarity: 0, lastSeen: now - 2 * 86400000, born: now - 30 * 86400000, category: ['事件'] }
  jw(join(layoutFor(root, 'alpha').evidence, 'data.json'), { points: [pA], edges: [] })
  jw(join(layoutFor(root, 'beta').evidence, 'data.json'), { points: [pB], edges: [] })
  jw(join(layoutFor(root, 'main').evidence, 'data.json'), { points: [pM], edges: [] })

  const alphaHeart = join(root, 'seas', 'alpha', 'heart.json')
  const betaHeart = join(root, 'seas', 'beta', 'heart.json')
  const mainHeart = join(dsh, 'consciousness-heart.json')
  jw(alphaHeart, { energy: 0.5, fatigue: 0.1, updated: now, mix: { joy: 0.8 }, mixAt: now - 3 * 3600 * 1000, grudge: 0, mood: 'happy', moodText: '甲的心' })
  jw(betaHeart, { energy: 0.4, fatigue: 0.2, updated: now, mix: { sad: 0.8 }, mixAt: now - 3 * 3600 * 1000, grudge: 0, mood: 'low', moodText: '乙的心' })
  jw(mainHeart, { energy: 0.3, fatigue: 0.5, updated: now, mix: { tired: 0.8 }, mixAt: now - 3 * 3600 * 1000, grudge: 0, mood: 'tired', moodText: 'main 的心' })

  // --- timerSeas：main + 合法海目录；非法名跳过 ---
  const seas = timerSeas()
  ok(seas.includes('main'), 'timerSeas 含 main')
  ok(seas.includes('alpha') && seas.includes('beta'), 'timerSeas 含 alpha/beta')
  ok(seas.includes('empty'), 'timerSeas 含空海（没有文件时下面不写）')
  ok(!seas.includes('Bad Name'), 'timerSeas 跳过非法目录名')

  // --- 15s 心跳衰减：逐海各衰各的 ---
  const written = decayHeartsOnce(now)
  ok(written.includes('alpha') && written.includes('beta') && written.includes('main'), '衰减一轮覆盖 alpha/beta/main')
  ok(!written.includes('empty'), '空海没心跳 → 衰减不写文件')
  ok(!existsSync(join(root, 'seas', 'empty', 'heart.json')), '空海不会被衰减创建 heart.json')
  const aH = jread(alphaHeart), bH = jread(betaHeart), mH = jread(mainHeart)
  ok(Object.keys(aH.mix).includes('joy') && !Object.keys(aH.mix).includes('sad') && !Object.keys(aH.mix).includes('tired'), 'alpha 心跳只衰自己的 joy，不混 beta/main')
  ok(aH.mix.joy < 0.8 && aH.mix.joy > 0.02, 'alpha joy 确实衰减了（0.8→' + aH.mix.joy + '）')
  ok(Object.keys(bH.mix).includes('sad') && !Object.keys(bH.mix).includes('joy'), 'beta 心跳只衰自己的 sad')
  ok(Object.keys(mH.mix).includes('tired') && !Object.keys(mH.mix).includes('joy') && !Object.keys(mH.mix).includes('sad'), 'main 旧全局心跳只衰自己的 tired')
  eq(aH.energy, 0.5, '衰减只动 mix/grudge，不动 alpha 能量')
  ok(!existsSync(join(root, 'seas', 'main', 'heart.json')), 'main 衰减仍只写旧全局')

  // --- 20min 自动想起：逐海挑、逐海写心跳 ---
  const rec = autoRecallAllSeas()
  ok(rec.some((x) => x.sea === 'alpha' && x.picked), 'autoRecall 唤到 alpha 并挑到卡')
  ok(rec.some((x) => x.sea === 'beta' && x.picked), 'autoRecall 唤到 beta 并挑到卡')
  ok(rec.some((x) => x.sea === 'main' && x.picked), 'autoRecall 仍唤到 main（旧行为）')
  ok(!rec.some((x) => x.sea === 'empty' && x.picked), '空海不会被想起')
  const aH2 = jread(alphaHeart), bH2 = jread(betaHeart), mH2 = jread(mainHeart)
  eq(aH2.lastThought && aH2.lastThought.title, '甲海想起的卡', 'alpha 心跳记下甲海自己的想起')
  eq(bH2.lastThought && bH2.lastThought.title, '乙海想起的卡', 'beta 心跳记下乙海自己的想起')
  eq(mH2.lastThought && mH2.lastThought.title, 'main想起的卡', 'main 旧全局心跳记下 main 的想起')
  no(JSON.stringify(aH2), '乙海想起的卡', 'alpha 心跳不串 beta 的想起')
  no(JSON.stringify(bH2), '甲海想起的卡', 'beta 心跳不串 alpha 的想起')
  no(JSON.stringify(mH2), '甲海想起的卡', 'main 心跳不串 alpha 的想起')
  no(JSON.stringify(aH2), 'main想起的卡', 'alpha 心跳不串 main 的想起')

  // 数据文件：各自 lastSeen 被更新，不串
  const aD = jread(join(layoutFor(root, 'alpha').evidence, 'data.json'))
  const bD = jread(join(layoutFor(root, 'beta').evidence, 'data.json'))
  const mD = jread(join(layoutFor(root, 'main').evidence, 'data.json'))
  ok(aD.points.length === 1 && aD.points[0].title === '甲海想起的卡' && aD.points[0].lastSeen > now - 60000, 'alpha 数据库只更新自己的卡')
  ok(bD.points.length === 1 && bD.points[0].title === '乙海想起的卡' && bD.points[0].lastSeen > now - 60000, 'beta 数据库只更新自己的卡')
  ok(mD.points.length === 1 && mD.points[0].title === 'main想起的卡' && mD.points[0].lastSeen > now - 60000, 'main 数据库只更新自己的卡')

  // --- 1min 自动想：逐海判断、逐海写 pending 念头/题面 ---
  const gate = { day: today, count: 0, last: 0, failed: {} }
  jw(join(root, 'seas', 'alpha', 'thinkgate.json'), gate)
  jw(join(root, 'seas', 'beta', 'thinkgate.json'), gate)
  jw(join(dsh, 'consciousness-thinkgate.json'), gate)
  const th = await autoThinkAllSeas(now)
  ok(th.some((x) => x.sea === 'alpha' && x.ok && x.thought), 'autoThink 唤到 alpha 并想成')
  ok(th.some((x) => x.sea === 'beta' && x.ok && x.thought), 'autoThink 唤到 beta 并想成')
  ok(th.some((x) => x.sea === 'main' && x.ok && x.thought), 'autoThink 仍唤到 main（旧行为）')
  const alphaTh = join(root, 'seas', 'alpha', 'thinkauto.json')
  const betaTh = join(root, 'seas', 'beta', 'thinkauto.json')
  const globalTh = join(dsh, 'consciousness-thoughts.json')
  ok(existsSync(alphaTh) && existsSync(betaTh) && existsSync(globalTh), '三海 pending 念头/题面各落各的文件')
  ok(has(snap(alphaTh), '甲海想起的卡') && !has(snap(alphaTh), '乙海想起的卡') && !has(snap(alphaTh), 'main想起的卡'), 'alpha 题面文件只记甲海种子')
  ok(has(snap(betaTh), '乙海想起的卡') && !has(snap(betaTh), '甲海想起的卡'), 'beta 题面文件只记乙海种子')
  ok(has(snap(globalTh), 'main想起的卡') && !has(snap(globalTh), '甲海想起的卡'), 'main 旧全局题面只记 main 种子')
  eq(jread(join(root, 'seas', 'alpha', 'thinkgate.json')).count, 1, 'alpha 闸门 count=1')
  eq(jread(join(root, 'seas', 'beta', 'thinkgate.json')).count, 1, 'beta 闸门 count=1')
  eq(jread(join(dsh, 'consciousness-thinkgate.json')).count, 1, 'main 旧全局闸门 count=1')
  ok(ta.readThoughts({ sea: 'alpha', root })[0].prompt.length > 0, 'alpha pending 题面带 prompt（planThink 按海出题）')
  ok(!ta.readThoughts({ sea: 'beta', root }).some((x) => x.seedTitle === '甲海想起的卡'), 'beta 读端看不到 alpha 的念头')
  ok(!ta.readThoughts().some((x) => x.seedTitle === '甲海想起的卡'), 'main 读端看不到 alpha 的念头')
}

/* ---------------- 6) inject 全链路 ---------------- */
async function caseInject({ home, root, ok, eq, no, has, jw, jread, snap, wl, dayKey, today }) {
  const dsh = join(home, '.dsh')
  mkdirSync(dsh, { recursive: true })
  // 配置必须在 import tuning/selfmode 之前落盘（它们在模块加载时钉死 FILE）。
  writeFileSync(join(dsh, 'consciousness-tuning.json'), JSON.stringify({ voiceOn: 1, styleOn: 0 }), 'utf8')
  writeFileSync(join(dsh, 'consciousness-selfmode.json'), JSON.stringify({ version: 1, level: 'high' }), 'utf8')

  const { ensureLayout, ensureSea, layoutFor } = await import('../lib/fusion-root.js')
  const fb = await import('../lib/fusion-bindings.js')
  const { mountAutoInject } = await import('../lib/inject.js')
  const rel = await import('../lib/relationlog.js')
  const ml = await import('../lib/moodline.js')
  const ta = await import('../lib/thinkauto.js')
  const mood = await import('../lib/mood.js')

  ensureLayout(root)
  ensureSea(root, 'alpha', { name: '甲' }); ensureSea(root, 'beta', { name: '乙' })

  const now = Date.now()
  const dayKey10 = (() => { const d = new Date(now - 10 * 86400000); const p = (x) => String(x).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) })()
  const dayKey5 = (() => { const d = new Date(now - 5 * 86400000); const p = (x) => String(x).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) })()
  eq(dayKey10 !== dayKey5, true, '两个历史日键不同')

  // 记忆卡：alpha 的统计能算成「熟人」，beta/main 算成「陌生」
  const dataOf = (sea, points) => jw(join(layoutFor(root, sea).evidence, 'data.json'), { points, edges: [] })
  dataOf('alpha', [
    P(1, '甲海记忆：只有甲知道', '甲海记忆正文', { born: now - 10 * 86400000, lastSeen: now, strength: 90 }),
    P(2, '甲海的老事', '甲海老事正文', { born: now - 20 * 86400000 }),
    P(3, '甲海的约定', '甲海约定正文', { kind: 'promise', promiseStatus: 'done', born: now - 20 * 86400000 }),
    P(4, '甲海的第二个约定', '甲海约定2正文', { kind: 'promise', promiseStatus: 'done', born: now - 15 * 86400000 }),
  ])
  dataOf('beta', [P(1, '乙海普通卡', '乙海普通正文', { born: now - 2 * 86400000 })])
  dataOf('main', [P(1, '主海的记忆卡', '主海记忆正文', { born: now - 5 * 86400000 })])

  // 关系历史：只铺过去（今天由 inject 自己 recordToday 算）
  const alphaRel = join(root, 'seas', 'alpha', 'relation.json')
  const betaRel = join(root, 'seas', 'beta', 'relation.json')
  const globalRel = join(dsh, 'consciousness-relation.json')
  jw(alphaRel, { version: 1, days: {
    [dayKey10]: { score: 1, stage: '陌生', trust: 0.6, events: 1, kept: 0, broken: 0, at: now - 10 * 86400000 },
    [dayKey5]: { score: 4, stage: '陌生', trust: 0.6, events: 4, kept: 0, broken: 0, at: now - 5 * 86400000 },
  } })
  jw(betaRel, { version: 1, days: {
    [dayKey10]: { score: 20, stage: '并肩', trust: 0.9, events: 20, kept: 5, broken: 0, at: now - 10 * 86400000 },
    [dayKey5]: { score: 18, stage: '并肩', trust: 0.9, events: 18, kept: 5, broken: 0, at: now - 5 * 86400000 },
  } })
  jw(globalRel, { version: 1, days: {
    [dayKey10]: { score: 0.5, stage: '陌生', trust: 0.6, events: 1, kept: 0, broken: 0, at: now - 10 * 86400000 },
  } })

  // 折线：各海铺一条不同的旧格
  const alphaMl = join(root, 'seas', 'alpha', 'moodline.json')
  const betaMl = join(root, 'seas', 'beta', 'moodline.json')
  const globalMl = join(dsh, 'consciousness-moodline.json')
  const oldDay = (() => { const d = new Date(now - 8 * 86400000); const p = (x) => String(x).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) })()
  jw(alphaMl, { version: 1, days: { [oldDay]: { n: 1, avg: { calm: 0.1111, flutter: 0, lonely: 0, weary: 0 }, peak: null, series: [] } } })
  jw(betaMl, { version: 1, days: { [oldDay]: { n: 1, avg: { calm: 0.9999, flutter: 0, lonely: 0, weary: 0 }, peak: null, series: [] } } })
  jw(globalMl, { version: 1, days: { [oldDay]: { n: 1, avg: { calm: 0.5555, flutter: 0, lonely: 0, weary: 0 }, peak: null, series: [] } } })

  // pending 念头/题面：各海一个，标题互不串
  const alphaTh = join(root, 'seas', 'alpha', 'thinkauto.json')
  const betaTh = join(root, 'seas', 'beta', 'thinkauto.json')
  const globalTh = join(dsh, 'consciousness-thoughts.json')
  const pendingItem = (title) => ({ at: now - 120000, prompt: '写一句关于「' + title + '」的真话', seedTitle: title, seedId: 1, ops: [] })
  jw(alphaTh, { at: now - 120000, items: [pendingItem('甲海那句还没写')] })
  jw(betaTh, { at: now - 120000, items: [pendingItem('乙海那句还没写')] })
  jw(globalTh, { at: now - 120000, items: [pendingItem('main 那句还没写')] })

  // 心跳：各海不同情绪 + 一条近期想起（待写题面块靠它进门）
  const alphaHeart = join(root, 'seas', 'alpha', 'heart.json')
  const betaHeart = join(root, 'seas', 'beta', 'heart.json')
  const mainHeart = join(dsh, 'consciousness-heart.json')
  mood.writeHeart({
    energy: 0.7, fatigue: 0.1, updated: now, mix: { joy: 0.8 }, mixAt: now, grudge: 0, mood: 'happy', moodStrength: 0.8,
    thoughts: [{ title: '甲海想起的卡', at: now - 60000, src: 'auto' }],
  }, { sea: 'alpha', root })
  mood.writeHeart({
    energy: 0.3, fatigue: 0.5, updated: now, mix: { sad: 0.8 }, mixAt: now, grudge: 0, mood: 'low', moodStrength: 0.8,
    thoughts: [{ title: '乙海想起的卡', at: now - 60000, src: 'auto' }],
  }, { sea: 'beta', root })
  mood.writeHeart({
    energy: 0.4, fatigue: 0.4, updated: now, mix: { sad: 0.8 }, mixAt: now, grudge: 0, mood: 'low', moodStrength: 0.8,
    thoughts: [{ title: 'main 想起的卡', at: now - 60000, src: 'auto' }],
  }, { sea: 'main' })
  ok(existsSync(alphaHeart), 'alpha 心跳写到本海 heart.json')
  ok(existsSync(mainHeart), 'main 心跳写到旧全局')

  // 窗口绑定
  eq(fb.bindWindow(root, 'alpha', 'w-alpha').ok, true, '绑 w-alpha → alpha')
  eq(fb.bindWindow(root, 'beta', 'w-beta').ok, true, '绑 w-beta → beta')
  eq(fb.bindWindow(root, 'main', 'w-main').ok, true, '绑 w-main → main')

  const makeWindow = (sid) => {
    const contexts = []
    const agent = {
      session: { header: { id: sid }, snapshotEvents: () => [] },
      ctx: {
        on() { return () => {} },
        get(name) {
          if (name === 'systemPrompt') return { context(def) { contexts.push(def); return () => {} } }
          return null
        },
      },
    }
    return { sid, agent, contexts }
  }
  const windows = ['w-alpha', 'w-beta', 'w-main'].map(makeWindow)
  const ctx = {
    get(name) { if (name === 'agents') return { list: () => windows.map((w) => w.agent) }; return null },
    on() { return () => {} },
  }
  mountAutoInject(ctx)
  await new Promise((r) => setTimeout(r, 700)) // 等 hottext.js 热加载完
  ok(typeof globalThis.__dshInjectBuild === 'function', 'mountAutoInject 挂上了 __dshInjectBuild')

  const Q = '今天天气不错 随便聊聊'
  const mainHeartBefore = snap(mainHeart)
  const mainRelBefore = snap(globalRel)
  const betaRelBefore = snap(betaRel)
  const betaMlBefore = snap(betaMl)
  const betaThBefore = snap(betaTh)

  // ---------- 第一轮：alpha 注入 ----------
  const outA = String(globalThis.__dshInjectBuild('w-alpha', Q) || '')
  ok(outA.length > 80, 'alpha 注入非空（' + outA.length + ' 字）')
  ok(has(outA, '甲海记忆：只有甲知道'), 'alpha 注入带甲海记忆')
  no(outA, '乙海普通卡', 'alpha 注入不串 beta 记忆')
  no(outA, '主海的记忆卡', 'alpha 注入不串 main 记忆')
  ok(has(outA, '【咱们】关系：熟人'), 'alpha 注入的关系档位来自甲海统计')
  ok(has(outA, '从陌生走到了熟人'), 'alpha 注入带甲海自己的关系走势')
  no(outA, '从并肩退回了陌生', 'alpha 注入不串 beta 的关系走势')
  no(outA, '还是陌生，但比前几天近了一点', 'alpha 注入不串 main 的关系走势')
  ok(has(outA, '【有一句还没写下来】'), 'alpha 注入出现待写题面块')
  ok(has(outA, '甲海那句还没写'), 'alpha 注入带甲海自己的 pending 题面')
  no(outA, '乙海那句还没写', 'alpha 注入不串 beta 的 pending 题面')
  no(outA, 'main 那句还没写', 'alpha 注入不串 main 的 pending 题面')
  ok(has(outA, '【她这会儿】高兴'), 'alpha 注入的心情来自甲海心跳')
  no(outA, '【她这会儿】难受', 'alpha 注入不串 beta/main 的心跳心情')
  no(outA, '乙海', 'alpha 注入不串 beta 任何内容')
  no(outA, '主海', 'alpha 注入不串 main 任何内容')
  no(outA, 'main 想起的卡', 'alpha 注入不串 main 的近期想起')
  no(outA, '乙海想起的卡', 'alpha 注入不串 beta 的近期想起')

  // alpha 注入的落盘：只写本海
  eq(snap(mainHeart), mainHeartBefore, 'alpha 注入不改 main 旧全局心跳')
  eq(snap(globalRel), mainRelBefore, 'alpha 注入不改 main 旧全局关系历史')
  eq(snap(betaRel), betaRelBefore, 'alpha 注入不改 beta 关系历史')
  eq(snap(betaMl), betaMlBefore, 'alpha 注入不改 beta 折线')
  eq(snap(betaTh), betaThBefore, 'alpha 注入不改 beta 题面/念头文件')
  eq(jread(alphaTh).items[0].offered > 0, true, 'alpha 注入把甲海 pending 题面标成已递')
  eq(jread(betaTh).items[0].offered, undefined, 'alpha 注入没动 beta 题面已递标记')
  eq(jread(globalTh).items[0].offered, undefined, 'alpha 注入没动 main 题面已递标记')
  const aRelAfter = jread(alphaRel)
  eq(aRelAfter.days[dayKey10].score, 1, 'alpha 关系历史旧格保留自己的 score=1')
  no(JSON.stringify(aRelAfter), '"score":20', 'alpha 关系历史没有 beta 的 score=20')
  eq(aRelAfter.days[today] && aRelAfter.days[today].stage, '熟人', 'alpha 注入把今天记进本海关系历史（熟人）')
  const aMlAfter = jread(alphaMl)
  eq(aMlAfter.days[oldDay].avg.calm, 0.1111, 'alpha 折线旧格保留自己的 0.1111')
  ok(aMlAfter.days[today] && aMlAfter.days[today].n >= 1, 'alpha 注入把今天写进本海 moodline')
  no(JSON.stringify(aMlAfter), '0.9999', 'alpha 折线没有 beta 的 0.9999')

  // alpha 注入后快照，供 beta 注入对照
  const alphaHeartAfterA = snap(alphaHeart)
  const alphaRelAfterA = snap(alphaRel)
  const alphaMlAfterA = snap(alphaMl)
  const alphaThAfterA = snap(alphaTh)

  // ---------- 第二轮：beta 注入 ----------
  const outB = String(globalThis.__dshInjectBuild('w-beta', Q) || '')
  ok(outB.length > 80, 'beta 注入非空（' + outB.length + ' 字）')
  ok(has(outB, '乙海普通卡'), 'beta 注入带乙海记忆')
  no(outB, '甲海记忆', 'beta 注入不串 alpha 记忆')
  no(outB, '主海的记忆卡', 'beta 注入不串 main 记忆')
  ok(has(outB, '【咱们】关系：陌生'), 'beta 注入的关系档位来自乙海统计')
  ok(has(outB, '从并肩退回了陌生'), 'beta 注入带乙海自己的关系走势')
  no(outB, '从陌生走到了熟人', 'beta 注入不串 alpha 的关系走势')
  no(outB, '还是陌生，但比前几天近了一点', 'beta 注入不串 main 的关系走势')
  ok(has(outB, '乙海那句还没写'), 'beta 注入带乙海自己的 pending 题面')
  no(outB, '甲海那句还没写', 'beta 注入不串 alpha 的 pending 题面')
  no(outB, 'main 那句还没写', 'beta 注入不串 main 的 pending 题面')
  ok(has(outB, '【她这会儿】难受'), 'beta 注入的心情来自乙海心跳')
  no(outB, '【她这会儿】高兴', 'beta 注入不串 alpha 心跳心情')
  no(outB, '甲海', 'beta 注入不串 alpha 任何内容')
  no(outB, '主海', 'beta 注入不串 main 任何内容')
  no(outB, '甲海想起的卡', 'beta 注入不串 alpha 的近期想起')
  no(outB, 'main 想起的卡', 'beta 注入不串 main 的近期想起')

  eq(snap(alphaHeart), alphaHeartAfterA, 'beta 注入不改 alpha 心跳')
  eq(snap(alphaRel), alphaRelAfterA, 'beta 注入不改 alpha 关系历史')
  eq(snap(alphaMl), alphaMlAfterA, 'beta 注入不改 alpha 折线')
  eq(snap(alphaTh), alphaThAfterA, 'beta 注入不改 alpha 题面/念头文件')
  eq(snap(mainHeart), mainHeartBefore, 'beta 注入不改 main 旧全局心跳')
  eq(snap(globalRel), mainRelBefore, 'beta 注入不改 main 旧全局关系历史')
  eq(jread(betaTh).items[0].offered > 0, true, 'beta 注入把乙海 pending 题面标成已递')
  eq(jread(globalTh).items[0].offered, undefined, 'beta 注入没动 main 题面已递标记')
  const bRelAfter = jread(betaRel)
  eq(bRelAfter.days[dayKey10].score, 20, 'beta 关系历史旧格保留自己的 score=20')
  no(JSON.stringify(bRelAfter), '"score":1,', 'beta 关系历史没有 alpha 的 score=1')
  eq(bRelAfter.days[today] && bRelAfter.days[today].stage, '陌生', 'beta 注入把今天记进乙海关系历史（陌生）')
  const bMlAfter = jread(betaMl)
  eq(bMlAfter.days[oldDay].avg.calm, 0.9999, 'beta 折线旧格保留自己的 0.9999')
  ok(bMlAfter.days[today] && bMlAfter.days[today].n >= 1, 'beta 注入把今天写进乙海 moodline')
  no(JSON.stringify(bMlAfter), '0.1111', 'beta 折线没有 alpha 的 0.1111')

  const betaHeartAfterB = snap(betaHeart)
  const betaRelAfterB = snap(betaRel)
  const betaMlAfterB = snap(betaMl)
  const betaThAfterB = snap(betaTh)

  // ---------- 第三轮：main 注入（旧全局兼容） ----------
  const outM = String(globalThis.__dshInjectBuild('w-main', Q) || '')
  ok(outM.length > 80, 'main 注入非空（' + outM.length + ' 字）')
  ok(has(outM, '主海的记忆卡'), 'main 注入带 main 记忆')
  no(outM, '甲海记忆', 'main 注入不串 alpha 记忆')
  no(outM, '乙海普通卡', 'main 注入不串 beta 记忆')
  ok(has(outM, '还是陌生，但比前几天近了一点'), 'main 注入带 main 自己的关系走势（旧全局关系历史）')
  no(outM, '从陌生走到了熟人', 'main 注入不串 alpha 关系走势')
  no(outM, '从并肩退回了陌生', 'main 注入不串 beta 关系走势')
  ok(has(outM, 'main 那句还没写'), 'main 注入带 main 自己的 pending 题面（旧全局）')
  no(outM, '甲海那句还没写', 'main 注入不串 alpha 题面')
  no(outM, '乙海那句还没写', 'main 注入不串 beta 题面')
  ok(has(outM, '【她这会儿】难受'), 'main 注入的心情来自 main 旧全局心跳')
  no(outM, '【她这会儿】高兴', 'main 注入不串 alpha 心跳心情')
  no(outM, '甲海', 'main 注入不串 alpha 任何内容')
  no(outM, '乙海', 'main 注入不串 beta 任何内容')

  eq(snap(alphaHeart), alphaHeartAfterA, 'main 注入不改 alpha 心跳')
  eq(snap(betaHeart), betaHeartAfterB, 'main 注入不改 beta 心跳')
  eq(snap(alphaRel), alphaRelAfterA, 'main 注入不改 alpha 关系历史')
  eq(snap(betaRel), betaRelAfterB, 'main 注入不改 beta 关系历史')
  eq(snap(alphaMl), alphaMlAfterA, 'main 注入不改 alpha 折线')
  eq(snap(betaMl), betaMlAfterB, 'main 注入不改 beta 折线')
  eq(snap(alphaTh), alphaThAfterA, 'main 注入不改 alpha 题面')
  eq(snap(betaTh), betaThAfterB, 'main 注入不改 beta 题面')
  ok(snap(mainHeart) !== mainHeartBefore, 'main 注入按旧行为更新了旧全局心跳')
  eq(jread(globalTh).items[0].offered > 0, true, 'main 注入把 main pending 题面标成已递')
  const mainRelAfter = jread(globalRel)
  ok(mainRelAfter.days[today] && mainRelAfter.days[today].stage === '陌生', 'main 注入把今天记进旧全局关系历史')
  eq(mainRelAfter.days[dayKey10].score, 0.5, 'main 旧全局关系历史旧格保留')
  no(JSON.stringify(mainRelAfter), '"score":20', 'main 旧全局关系历史没有 beta 的 score=20')
  const mainMlAfter = jread(globalMl)
  eq(mainMlAfter.days[oldDay].avg.calm, 0.5555, 'main 旧全局折线旧格保留')
  ok(mainMlAfter.days[today] && mainMlAfter.days[today].n >= 1, 'main 注入把今天写进旧全局 moodline')
  no(JSON.stringify(mainMlAfter), '0.1111', 'main 旧全局折线没有 alpha 的 0.1111')

  // 读端收口：直接按海读，三边互不串
  eq(rel.recentHistory(14, { sea: 'alpha', root }).length, 3, 'alpha 关系历史：旧 2 格 + 今天')
  eq(rel.recentHistory(14, { sea: 'beta', root }).length, 3, 'beta 关系历史：旧 2 格 + 今天')
  eq(rel.recentHistory(14).length, 2, 'main 旧全局关系历史：旧 1 格 + 今天')
  eq(ml.recentDays(14, { sea: 'alpha', root }).length, 2, 'alpha 折线：旧格 + 今天')
  eq(ml.recentDays(14, { sea: 'beta', root }).length, 2, 'beta 折线：旧格 + 今天')
  eq(ml.recentDays(14).length, 2, 'main 旧全局折线：旧格 + 今天')
  ok(ta.readThoughts({ sea: 'alpha', root }).every((x) => x.seedTitle === '甲海那句还没写'), 'alpha 题面文件仍只含甲海题面')
  ok(ta.readThoughts({ sea: 'beta', root }).every((x) => x.seedTitle === '乙海那句还没写'), 'beta 题面文件仍只含乙海题面')
  ok(ta.readThoughts().every((x) => x.seedTitle === 'main 那句还没写'), 'main 旧全局题面文件仍只含 main 题面')
}
