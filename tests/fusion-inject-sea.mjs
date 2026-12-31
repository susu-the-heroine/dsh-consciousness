#!/usr/bin/env node
/**
 * 注入层按海隔离（2026-12-28，P0「注入层全局共享」）
 * ==================================================
 *
 * 覆盖：
 *   1) selfmind 念头池：main=旧全局 ~/.dsh/consciousness-self.json；非 main=<root>/seas/<sea>/thoughts.json。
 *      addThought / listThoughts / touchThought / pickForRecall / selfPath 按 sea/sid 互不串，main 旧行为不变。
 *   2) preoccupations 心事账：main=旧全局；非 main=<root>/seas/<sea>/preoccupations.json。
 *      collect / markInjected / touchByQuery / preoccPath 按海；旧调用 markInjected(item) 不传 sea 也改对账本。
 *   3) hottext / review 的 pins：非 main 读本海 pins.json；main 读 root/pins.json 或旧全局；
 *      显式 root 隔离时不回退 HOME 旧全局；review 的「钉住保护」按海。
 *   4) 注入全链路（真 mountAutoInject + 真 __dshInjectBuild）：alpha / beta / main / ghost 四窗口，
 *      各自写念头、心事、心跳、pins，断言注入文本、心跳文件、心跳读端、inject.log 互不串；
 *      main 仍走全局心跳/旧全局心事/旧全局念头/root pins；alpha/beta 注入不改 main 全局心跳。
 *   5) 旧根回退（不设 CONSCIOUSNESS_HOME）：main pins 读旧全局 ~/.dsh/consciousness-pins.json。
 *
 * 隔离：每个用例一个子进程 + 临时 HOME + 临时 CONSCIOUSNESS_HOME；先断言 homedir 落在临时目录再 import lib。
 *       不读、不写 live / 真新根。只读真实 lib 函数，不造假通过。
 *
 * 用法：node --test tests/fusion-inject-sea.mjs
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { qHash } from '../lib/log-min.js'

const qhOf = (s) => qHash(s)

const SELF = fileURLToPath(import.meta.url)
const WORK = fileURLToPath(new URL('..', import.meta.url))
const CASE = 'FUSE_INJECT_SEA_CASE'
const CASE_EXPECT = {
  selfmind: 24,
  preoccupations: 28,
  pins: 22,
  inject: 45,
  oldpins: 8,
}

/* ============================== 父进程 ============================== */

function childEnv(home, root) {
  const env = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(DSH_|C2_|CONSCIOUSNESS_|FUSE_INJECT_SEA_)/.test(k)) continue
    env[k] = v
  }
  const out = {
    ...env,
    USERPROFILE: home,
    HOME: home,
    // 2026-12-28 G12：外部 root 默认会把旧全局落 root；这些用例的断言按「旧全局在临时 HOME」→ 显式指回来（同时验 C2_LEGACY_HOME）。
    C2_LEGACY_HOME: home,
    TMP: join(home, 'tmp'),
    TEMP: join(home, 'tmp'),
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
  if (root) out.CONSCIOUSNESS_HOME = root
  return out
}

function runCase(name, { withRoot = true } = {}) {
  const base = mkdtempSync(join(tmpdir(), `c2-inject-sea-${name}-`))
  const home = join(base, 'home')
  const root = join(base, 'newroot')
  mkdirSync(home, { recursive: true })
  mkdirSync(join(home, 'tmp'), { recursive: true })
  try {
    const r = spawnSync(process.execPath, [SELF], {
      cwd: WORK,
      env: { ...childEnv(home, withRoot ? root : ''), [CASE]: name },
      encoding: 'utf8',
      timeout: 120000,
      windowsHide: true,
    })
    const line = String(r.stdout || '').split(/\r?\n/).filter((x) => x.startsWith('__RESULT__')).pop()
    let res = null
    try { res = JSON.parse(String(line || '').slice('__RESULT__'.length)) } catch {}
    if (r.status !== 0 || !res || res.ok !== true) {
      throw new Error(`${name} 子进程失败（status=${r.status}）：\n${String(r.stderr || r.stdout || '').slice(-3000)}`)
    }
    return res
  } finally {
    try { rmSync(base, { recursive: true, force: true }) } catch {}
  }
}

if (!process.env[CASE]) {
  test('selfmind 念头池按海存：alpha/beta/main/空海互不串，main 旧全局不变', () => {
    const r = runCase('selfmind')
    assert.ok(r.assertions >= CASE_EXPECT.selfmind, `断言数过少：${r.assertions}`)
  })

  test('preoccupations 心事账按海存：collect/markInjected/touchByQuery 互不串，main 旧账不变', () => {
    const r = runCase('preoccupations')
    assert.ok(r.assertions >= CASE_EXPECT.preoccupations, `断言数过少：${r.assertions}`)
  })

  test('pins 按海：hottext pinsLine/rulesBlock 与 review 钉住保护只认本海；显式 root 隔离，默认/旧根回退旧全局', () => {
    const r = runCase('pins')
    assert.ok(r.assertions >= CASE_EXPECT.pins, `断言数过少：${r.assertions}`)
  })

  test('注入全链路按海：alpha/beta/main/ghost 的念头、心事、心跳、pins、inject.log 互不串；非 main 不改 main 心跳', () => {
    const r = runCase('inject')
    assert.ok(r.assertions >= CASE_EXPECT.inject, `断言数过少：${r.assertions}`)
  })

  test('主海旧全局 pins 回退：无 CONSCIOUSNESS_HOME 时 main 读 ~/.dsh/consciousness-pins.json，非 main 不读它', () => {
    const r = runCase('oldpins', { withRoot: false })
    assert.ok(r.assertions >= CASE_EXPECT.oldpins, `断言数过少：${r.assertions}`)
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
  if (root) {
    assert.ok(resolve(root) !== resolve(home), 'CONSCIOUSNESS_HOME 必须是临时 HOME 下的新根')
  }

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

  if (name === 'selfmind') await caseSelfmind({ home, root, ok, eq, no, has, jw, jread })
  else if (name === 'preoccupations') await casePreoccupations({ home, root, ok, eq, no, has, jread, wl })
  else if (name === 'pins') await casePins({ home, root, ok, eq, no, has, jw })
  else if (name === 'inject') await caseInject({ home, root, ok, eq, no, has, jread, jw, wl, snap })
  else if (name === 'oldpins') await caseOldPins({ home, ok, eq, has, no, jw })
  else throw new Error('未知用例：' + name)

  console.log('__RESULT__' + JSON.stringify({ ok: true, case: name, assertions: n }))
}

/* ---------------- 1) selfmind ---------------- */
async function caseSelfmind({ home, root, ok, eq, no, has, jw, jread }) {
  const { ensureLayout, ensureSea } = await import('../lib/fusion-root.js')
  const sm = await import('../lib/selfmind.js')
  ensureLayout(root)
  ensureSea(root, 'alpha', { name: '甲' })
  ensureSea(root, 'beta', { name: '乙' })
  ensureSea(root, 'empty', { name: '空' })

  const globalSelf = join(home, '.dsh', 'consciousness-self.json')
  const alphaPath = join(root, 'seas', 'alpha', 'thoughts.json')
  const betaPath = join(root, 'seas', 'beta', 'thoughts.json')

  eq(sm.selfPath(), globalSelf, 'main 默认仍是旧全局文件')
  eq(sm.selfPath('main', { root }), globalSelf, '显式 main 也走旧全局')
  eq(sm.selfPath('alpha', { root }), alphaPath, 'alpha 走本海 thoughts.json')
  eq(sm.selfPath('alpha', root), alphaPath, '第二参直接传 root 字符串也认')
  eq(sm.selfPath({ sea: 'alpha', root }), alphaPath, '对象形式也要认')
  eq(sm.selfPath('../evil', { root }), '', '非法海名不拼路径')
  eq(sm.selfPath('Bad Name', { root }), '', '带空格海名不拼路径')

  const now = Date.now()
  const A = '凌晨四点在经十路便利店买了甲海的烟'
  const B = '凌晨三点在经十路买了乙海的烟'
  const M = '凌晨两点在经十路买了main的烟'

  const ra = sm.addThought({ text: A, origin: 'assoc' }, now, { sea: 'alpha', root })
  ok(ra.ok === true, 'alpha 写念头成功：' + (ra.reason || ''))
  ok(existsSync(alphaPath), 'alpha 念头文件落在本海目录')
  const rb = sm.addThought({ text: B, origin: 'assoc' }, now + 1, { sea: 'beta', root })
  ok(rb.ok === true, 'beta 写念头成功')
  ok(existsSync(betaPath), 'beta 念头文件落在本海目录')
  const rm = sm.addThought({ text: M, origin: 'assoc' }, now + 2)
  ok(rm.ok === true, 'main 写念头成功（不传 sea，旧行为）')
  ok(existsSync(globalSelf), 'main 念头仍写旧全局文件')
  ok(!existsSync(join(root, 'seas', 'main', 'thoughts.json')), 'main 不额外落 seas/main/thoughts.json')
  eq(jread(alphaPath).thoughts[0].text, A, 'alpha 文件里只有甲海的念头')
  eq(jread(betaPath).thoughts[0].text, B, 'beta 文件里只有乙海的念头')
  eq(jread(globalSelf).thoughts[0].text, M, 'main 文件里只有 main 的念头')

  const listTexts = (sea, opts = {}) => sm.listThoughts(10, false, { sea, root, ...opts }).map((x) => x.text)
  eq(listTexts('alpha').join('|'), A, 'listThoughts(alpha) 只出甲海念头')
  eq(listTexts('beta').join('|'), B, 'listThoughts(beta) 只出乙海念头')
  eq(sm.listThoughts(10, false).map((x) => x.text).join('|'), M, 'listThoughts() 默认只出 main 旧全局念头')
  eq(listTexts('empty').length, 0, '空海读不到任何别的海的念头')
  eq(sm.readSelf('alpha', { root }).thoughts[0].text, A, 'readSelf(alpha) 只认本海')
  eq(sm.readSelf('empty', { root }).thoughts.length, 0, '空海 readSelf 为空')
  eq(sm.readSelf().thoughts[0].text, M, 'readSelf() 默认旧全局')

  // 被想起：只动 alpha 的强度
  const touched = sm.touchThought(ra.thought.id, now + 100, { sea: 'alpha', root })
  ok(touched && touched.text === A, 'touchThought(alpha) 命中本海那条')
  eq(sm.readSelf('alpha', { root }).thoughts[0].strength, 52, 'alpha 强度 40→52')
  eq(sm.readSelf('beta', { root }).thoughts[0].strength, 40, 'beta 强度不动')
  eq(sm.readSelf().thoughts[0].strength, 40, 'main 强度不动')

  // 挑一条被想起：各海挑各的
  eq(sm.pickForRecall(() => 0, now + 200, { sea: 'alpha', root }).text, A, 'pickForRecall(alpha) 只挑甲海')
  eq(sm.pickForRecall(() => 0, now + 200, { sea: 'beta', root }).text, B, 'pickForRecall(beta) 只挑乙海')
  eq(sm.pickForRecall(() => 0, now + 200).text, M, 'pickForRecall() 默认 main')
  eq(sm.pickForRecall(() => 0, now + 200, { sea: 'empty', root }), null, '空海挑不到念头')

  // 窗口绑定解析（不靠猜）：w-a -> alpha
  jw(join(root, 'state', 'bindings.json'), { v: 1, bySid: { 'w-a': { sea: 'alpha', at: now } } })
  eq(sm.selfPath({ sid: 'w-a', root }), alphaPath, 'selfPath 按 sid 解析到 alpha')
  eq(sm.listThoughts(10, false, { sid: 'w-a', root }).map((x) => x.text).join('|'), A, 'listThoughts({sid}) 解析到 alpha')

  // input.sea 也认（旧调用可在 input 上带海）
  const re = sm.addThought({ text: '凌晨六点在经十路买了空海的烟', origin: 'assoc', sea: 'empty', root }, now + 300)
  ok(re.ok === true, 'addThought 认 input.sea / input.root')
  eq(listTexts('empty').join('|'), '凌晨六点在经十路买了空海的烟', 'input.sea 写到空海')
  eq(listTexts('alpha').join('|'), A, '写空海不动 alpha')

  // 非法海名：拒写、读空
  const bad = sm.addThought({ text: '凌晨七点在经十路买了坏海的烟', origin: 'assoc' }, now + 400, { sea: '../evil', root })
  ok(bad.ok === false, '非法海名拒写')
  eq(sm.listThoughts(10, false, { sea: '../evil', root }).length, 0, '非法海名读不到东西')
}

/* ---------------- 2) preoccupations ---------------- */
async function casePreoccupations({ home, root, ok, eq, no, has, jread, wl }) {
  const { ensureLayout, ensureSea } = await import('../lib/fusion-root.js')
  const pr = await import('../lib/preoccupations.js')
  ensureLayout(root)
  ensureSea(root, 'alpha', { name: '甲' })
  ensureSea(root, 'beta', { name: '乙' })
  ensureSea(root, 'gamma', { name: '丙' })

  const globalFile = join(home, '.dsh', 'consciousness-preoccupations.json')
  const alphaFile = join(root, 'seas', 'alpha', 'preoccupations.json')
  const betaFile = join(root, 'seas', 'beta', 'preoccupations.json')
  const gammaFile = join(root, 'seas', 'gamma', 'preoccupations.json')

  eq(pr.preoccPath(), globalFile, 'main 默认旧全局账本')
  eq(pr.preoccPath('alpha', { root }), alphaFile, 'alpha 账本在 seas/alpha')
  eq(pr.preoccPath({ sea: 'beta', root }), betaFile, '对象形式也要认')
  eq(pr.preoccPath('../evil', { root }), '', '非法海名不拼路径')

  const ledger = (f) => { const j = jread(f, null); return Array.isArray(j && j.items) ? j.items : [] }
  const texts = (f) => ledger(f).map((x) => x.text)
  const countOf = (f, text) => {
    const it = ledger(f).find((x) => x.text === text)
    return it ? Number(it.injectedCount) || 0 : -1
  }

  const now = Date.now()
  const MAIN_T = 'main约定：给main买猫粮'
  const ALPHA_T = '甲海约定：给甲买猫粮'
  const BETA_T = '乙海约定：带乙去散步'
  const GAMMA_T = '潮汐约定：给灯塔换灯泡'

  // 1) main 旧全局
  const m0 = pr.collect({ promises: [MAIN_T], query: '' }, now)
  eq(m0.length, 1, 'main collect 出一条')
  eq(m0[0].text, MAIN_T, 'main 心事来自旧全局账本')
  ok(existsSync(globalFile), 'main 账本落旧全局文件')

  // 2) alpha 只写本海
  const a0 = pr.collect({ promises: [ALPHA_T], query: '' }, now + 1, { sea: 'alpha', root })
  eq(a0.length, 1, 'alpha collect 出一条')
  eq(a0[0].text, ALPHA_T, 'alpha 心事来自甲海账本')
  ok(existsSync(alphaFile), 'alpha 账本落本海目录')
  eq(texts(globalFile).join('|'), MAIN_T, 'alpha collect 不往 main 旧全局写')

  // 3) beta 空账：绝不带出 main / alpha
  const b0 = pr.collect({ promises: [], lastAsked: '', thoughts: [], query: '随便问问' }, now + 2, { sea: 'beta', root })
  eq(b0.length, 0, 'beta 空账 collect 不出东西')
  ok(!texts(betaFile).some((x) => x.includes('main') || x.includes('甲海')), 'beta 账本不含 main/alpha')
  ok(!texts(globalFile).some((x) => x.includes('甲海')), 'main 账本不含 alpha')

  // 4) 第三参字符串海名 + 默认根（CONSCIOUSNESS_HOME）
  const b1 = pr.collect({ promises: [BETA_T], query: '' }, now + 3, 'beta')
  eq(b1.length, 1, '字符串海名也认')
  eq(b1[0].text, BETA_T, 'beta 写本海账本')
  ok(texts(betaFile).includes(BETA_T), 'beta 账本里有乙海约定')
  ok(!texts(globalFile).includes(BETA_T), 'beta 不写 main')

  // 5) main 默认（不传 sea）仍读旧全局、只出 main
  const md = pr.collect({ promises: [], thoughts: [], query: '' }, now + 4)
  eq(md.length, 1, 'main 默认 collect 只出一条')
  eq(md[0].text, MAIN_T, 'main 默认只出 main 约定')
  ok(!md.some((x) => x.text === ALPHA_T || x.text === BETA_T), 'main 默认不串 alpha/beta')

  // 6) markInjected：不传 sea 时，collect 返回的对象也能改回自己海的账本
  const aRank = pr.topItems(pr.collect({ promises: [], thoughts: [], query: '' }, now + 5, { sea: 'alpha', root }), 1, now + 5)
  eq(aRank.length, 1, 'alpha 重读一条')
  pr.markInjected(aRank[0])
  eq(countOf(alphaFile, ALPHA_T), 1, 'markInjected(不传 sea) 改 alpha 账本')
  eq(countOf(globalFile, MAIN_T), 0, 'alpha 注入不改 main 账本')
  eq(countOf(betaFile, BETA_T), 0, 'alpha 注入不改 beta 账本')

  const bRank = pr.topItems(pr.collect({ promises: [], thoughts: [], query: '' }, now + 6, { sea: 'beta', root }), 1, now + 6)
  pr.markInjected(bRank[0], { sea: 'beta', root })
  eq(countOf(betaFile, BETA_T), 1, 'markInjected(显式 beta) 改 beta 账本')
  eq(countOf(alphaFile, ALPHA_T), 1, 'beta 注入不改 alpha 账本')
  eq(countOf(globalFile, MAIN_T), 0, 'beta 注入不改 main 账本')

  // 7) touchByQuery：按海只碰本海
  const ta = pr.touchByQuery('给甲买猫粮', now + 7, { sea: 'alpha', root })
  ok(ta && ta.text === ALPHA_T, 'touchByQuery(alpha) 命中甲海')
  eq(countOf(alphaFile, ALPHA_T), 2, 'alpha 被问一次 1→2')
  eq(countOf(globalFile, MAIN_T), 0, 'alpha 问句不碰 main')
  eq(countOf(betaFile, BETA_T), 1, 'alpha 问句不碰 beta')

  const tm = pr.touchByQuery('给main买猫粮', now + 8)
  ok(tm && tm.text === MAIN_T, 'touchByQuery() 默认 main')
  eq(countOf(globalFile, MAIN_T), 1, 'main 被问一次 0→1')
  eq(countOf(alphaFile, ALPHA_T), 2, 'main 问句不碰 alpha')

  // 8) 同一轮：collect(query) 碰到 → markInjected 不重复加数（按海记 justTouched）
  pr.collect({ promises: [GAMMA_T], query: '' }, now + 9, { sea: 'gamma', root })
  const gRank = pr.collect({ promises: [], thoughts: [], query: '给灯塔换灯泡' }, now + 10, { sea: 'gamma', root })
  eq(gRank.length, 1, 'gamma collect(query) 出一条')
  eq(countOf(gammaFile, GAMMA_T), 1, 'collect(query) 先按「说出口」记一次')
  ok(pr.wasJustTouched(gRank[0], now + 10), 'wasJustTouched 认得出 gamma 刚被问过')
  pr.markInjected(gRank[0])
  eq(countOf(gammaFile, GAMMA_T), 1, '同一轮注入不重复加数')
  ok(!pr.wasJustTouched(gRank[0], now + 10), '消费后 justTouched 清掉')
  pr.markInjected(gRank[0])
  eq(countOf(gammaFile, GAMMA_T), 2, '下一轮正常注入 +1')

  // 9) 账本互不交叉
  ok(!texts(alphaFile).some((x) => x === MAIN_T || x === BETA_T || x === GAMMA_T), 'alpha 账本无别的海')
  ok(!texts(betaFile).some((x) => x === MAIN_T || x === ALPHA_T || x === GAMMA_T), 'beta 账本无别的海')
  ok(!texts(gammaFile).some((x) => x === MAIN_T || x === ALPHA_T || x === BETA_T), 'gamma 账本无别的海')
  ok(!texts(globalFile).some((x) => x === ALPHA_T || x === BETA_T || x === GAMMA_T), 'main 旧全局无别的海')
}

/* ---------------- 3) pins / review ---------------- */
async function casePins({ home, root, ok, eq, no, has, jw }) {
  const { ensureLayout, ensureSea } = await import('../lib/fusion-root.js')
  const ht = await import('../lib/hottext.js')
  const rv = await import('../lib/review.js')
  ensureLayout(root)
  ensureSea(root, 'alpha', { name: '甲' })
  ensureSea(root, 'beta', { name: '乙' })

  const oldPins = join(home, '.dsh', 'consciousness-pins.json')
  const rootPins = join(root, 'pins.json')
  const alphaPins = join(root, 'seas', 'alpha', 'pins.json')
  jw(alphaPins, { pins: [{ id: 2, until: '明天该拔' }] })
  jw(rootPins, { pins: [{ id: 2, until: '后天该拔' }] })
  jw(oldPins, { pins: [{ id: 14, until: '旧全局该拔' }] })

  eq(ht.pinsFileFor('alpha', { root }), alphaPins, 'alpha pins 路径')
  eq(ht.pinsFileFor('main', { root }), rootPins, 'main pins 路径 root/pins.json')
  ok(!ht.pinsFileFor('alpha', { root }).includes('seas\\main'), 'alpha pins 不落 main')
  eq(ht.readPins('alpha', { root }).length, 1, 'readPins(alpha)=1')
  eq(ht.readPins('beta', { root }).length, 0, 'readPins(beta)=0')
  eq(ht.readPins('main', { root })[0].until, '后天该拔', 'readPins(main) 读 root/pins.json')

  const alphaPts = [
    { id: 1, title: '甲海规矩：不碰甲海禁区', rule: true },
    { id: 2, title: '甲海的钉卡' },
    { id: 3, title: '甲海普通卡' },
  ]
  const betaPts = [
    { id: 1, title: '乙海规矩：不碰乙海禁区', rule: true },
    { id: 2, title: '乙海普通卡' },
  ]
  const mainPts = [
    { id: 1, title: '主海规矩：不碰主海禁区', rule: true },
    { id: 2, title: '主海的钉卡' },
  ]
  // pinsLine 按 id 对：alpha 自己的钉卡 id=2，main 的钉卡 id=2；各读各的 until
  const pinPtsA = [{ id: 2, title: '甲海的钉卡' }]
  const lineA = ht.pinsLine(pinPtsA, 'alpha', { root })
  ok(has(lineA, '甲海的钉卡（明天该拔该拔）'), 'pinsLine(alpha) 读本海 pins：' + JSON.stringify(lineA))
  no(lineA, '后天该拔', 'alpha 不读 root/pins.json')
  no(lineA, '旧全局该拔', 'alpha 不读 HOME 旧全局 pins')
  eq(ht.pinsLine(pinPtsA, { sea: 'alpha', root }), lineA, 'pinsLine 对象形式与海名字符串一致')
  eq(ht.pinsLine(pinPtsA, 'alpha', root), lineA, 'pinsLine 第三参直接传 root 也认')

  eq(ht.pinsLine([{ id: 2, title: '乙的钉卡' }], 'beta', { root }), '', 'beta 没有 pins → 不出钉住行（即使 main 有同 id）')

  const lineM = ht.pinsLine([{ id: 2, title: '主海的钉卡' }], 'main', { root })
  ok(has(lineM, '主海的钉卡（后天该拔该拔）'), 'pinsLine(main) 读 root/pins.json：' + JSON.stringify(lineM))
  no(lineM, '旧全局该拔', 'root/pins.json 优先，不被 HOME 旧全局顶替')
  ok(has(ht.pinsLine([{ id: 2, title: '主海的钉卡' }], { root }), '主海的钉卡'), 'pinsLine 不传 sea 时默认 main，也读 root/pins.json')
  eq(ht.pinsLine([{ id: 2, title: '甲的钉卡' }], '../evil', { root }), '', '非法海名 pinsLine 为空')

  // 显式 root = 沙箱：main 缺 root/pins.json 也不回退 HOME 旧全局；非 main 更不回退
  const root2 = join(home, 'root2-no-pins')
  const oldPts = [{ id: 14, title: '主旧全局钉卡' }]
  eq(ht.pinsLine(oldPts, 'main', { root: root2 }), '', '显式 root 下 main 缺 root/pins.json 时不回退旧全局')
  eq(ht.pinsFileFor('main', { root: root2 }), join(root2, 'pins.json'), '显式 root 下 pinsFileFor(main) 只认 root/pins.json')
  eq(ht.pinsLine(oldPts, 'alpha', { root: root2 }), '', '非 main 缺本海 pins 时不回退旧全局')

  const blkA = ht.rulesBlock(alphaPts, { sea: 'alpha', root })
  ok(has(blkA, '甲海规矩：不碰甲海禁区') && has(blkA, '甲海的钉卡'), 'rulesBlock(alpha) 带规矩 + 本海钉子')
  no(blkA, '主海规矩', 'rulesBlock(alpha) 不带 main 规矩')
  no(blkA, '主海的钉卡', 'rulesBlock(alpha) 不带 main 钉子')
  const blkB = ht.rulesBlock(betaPts, { sea: 'beta', root })
  ok(has(blkB, '乙海规矩：不碰乙海禁区'), 'rulesBlock(beta) 带乙海规矩')
  no(blkB, '【钉住的】', 'beta 没钉子 → 不出现钉住行（main pin id 相同也不串）')

  // review：钉住保护按海。alpha pins id 2；root pins id 2；旧全局 id 14。
  const alphaData = { points: [
    { id: 10, title: '源卡', entities: ['甲实体'] },
    { id: 2, title: '甲被钉卡', entities: ['甲实体'] },
    { id: 12, title: '甲规矩卡', rule: true, entities: ['甲实体'] },
    { id: 13, title: '甲普通卡', entities: ['甲实体'] },
    { id: 14, title: '甲旧全局候选', entities: ['甲实体'] },
  ] }
  const ra = rv.markNeedsReview(alphaData, 10, { sea: 'alpha', root })
  ok(ra.skippedProtected.includes(2), 'alpha 的 pins #2 被保护')
  ok(ra.skippedProtected.includes(12), 'alpha 的 rule #12 被保护')
  ok(ra.marked.some((x) => x.id === 13), 'alpha 普通卡 #13 挂待复核')
  ok(ra.marked.some((x) => x.id === 14), 'alpha #14 不被 HOME 旧全局 pins 保护')
  no(JSON.stringify(ra.skippedProtected), '14', '旧全局 pins #14 不参与 alpha 保护')

  const betaData = { points: [
    { id: 10, title: '源卡', entities: ['乙实体'] },
    { id: 2, title: '乙同号卡', entities: ['乙实体'] },
    { id: 13, title: '乙普通卡', entities: ['乙实体'] },
  ] }
  const rb = rv.markNeedsReview(betaData, 10, { sea: 'beta', root })
  ok(rb.marked.some((x) => x.id === 2), 'beta 没 pins：同号 #2 不被 main 的 pins 保护')
  eq(rb.skippedProtected.length, 0, 'beta 没有受保护卡')

  const mainData = { points: [
    { id: 10, title: '源卡', entities: ['主实体'] },
    { id: 2, title: '主被钉卡', entities: ['主实体'] },
    { id: 12, title: '主规矩卡', rule: true, entities: ['主实体'] },
    { id: 13, title: '主普通卡', entities: ['主实体'] },
  ] }
  const rmMain = rv.markNeedsReview(mainData, 10, { root })
  ok(rmMain.skippedProtected.includes(2), 'main 的 root/pins #2 被保护')
  ok(rmMain.marked.some((x) => x.id === 13), 'main 普通卡挂待复核')

  // sid 绑定解析：w-a -> alpha
  jw(join(root, 'state', 'bindings.json'), { v: 1, bySid: { 'w-a': { sea: 'alpha', at: Date.now() } } })
  const alphaData2 = { points: [
    { id: 10, title: '源卡', entities: ['甲实体2'] },
    { id: 2, title: '甲被钉卡2', entities: ['甲实体2'] },
    { id: 13, title: '甲普通卡2', entities: ['甲实体2'] },
  ] }
  const rsid = rv.markNeedsReview(alphaData2, 10, { sid: 'w-a', root })
  ok(rsid.skippedProtected.includes(2), 'review 按 sid 解析到 alpha 的 pins')
  ok(rsid.marked.some((x) => x.id === 13), 'review(sid=alpha) 普通卡挂待复核')
}

/* ---------------- 4) 注入全链路 ---------------- */
async function caseInject({ home, root, ok, eq, no, has, jread, jw, wl, snap }) {
  const dsh = join(home, '.dsh')
  mkdirSync(dsh, { recursive: true })
  // 配置必须在 import tuning/selfmode 之前落盘（它们在模块加载时钉死 FILE）。
  writeFileSync(join(dsh, 'consciousness-tuning.json'), JSON.stringify({ voiceOn: 1, styleOn: 0 }), 'utf8')
  writeFileSync(join(dsh, 'consciousness-selfmode.json'), JSON.stringify({ version: 1, level: 'high' }), 'utf8')
  // 2026-12-28 全修 B2：非 main 本海覆盖（tuning/selfmode/temperament/quality）。
  // 全局 voiceOn=1 / selfmode=high / temperament=sharp；alpha 覆盖 temperament=gentle，
  // gamma 覆盖 tuning.voiceOn=0，ghost 覆盖 quality=low，delta 覆盖 selfmode=low。
  // 用来证明注入链按窗口绑定海读配置，main/无覆盖回全局。
  mkdirSync(join(root, 'seas', 'alpha', 'state'), { recursive: true })
  writeFileSync(join(root, 'seas', 'alpha', 'state', 'temperament.json'), JSON.stringify({ temperament: 'gentle', updatedAt: '2026-12-28T00:00:00Z' }), 'utf8')
  mkdirSync(join(root, 'seas', 'gamma', 'state'), { recursive: true })
  writeFileSync(join(root, 'seas', 'gamma', 'state', 'tuning.json'), JSON.stringify({ voiceOn: 0 }), 'utf8')
  mkdirSync(join(root, 'seas', 'ghost', 'state'), { recursive: true })
  writeFileSync(join(root, 'seas', 'ghost', 'state', 'quality.json'), JSON.stringify({ quality: 'low', updatedAt: '2026-12-28T00:00:00Z' }), 'utf8')
  mkdirSync(join(root, 'seas', 'delta', 'state'), { recursive: true })
  writeFileSync(join(root, 'seas', 'delta', 'state', 'selfmode.json'), JSON.stringify({ version: 1, level: 'low' }), 'utf8')

  const { ensureLayout, ensureSea, layoutFor } = await import('../lib/fusion-root.js')
  const sm = await import('../lib/selfmind.js')
  const pr = await import('../lib/preoccupations.js')
  const mood = await import('../lib/mood.js')
  const tn = await import('../lib/tuning.js')
  const tp = await import('../lib/temperament.js')
  const qm = await import('../lib/quality.js')
  const { mountAutoInject } = await import('../lib/inject.js')

  ensureLayout(root)
  ensureSea(root, 'alpha', { name: '甲' })
  ensureSea(root, 'beta', { name: '乙' })
  ensureSea(root, 'ghost', { name: '幽' })
  ensureSea(root, 'delta', { name: '丁' })
  ensureSea(root, 'gamma', { name: '伽' })

  const P = (id, title, text, extra = {}) => ({
    id, title, titleFull: title, text, kind: 'fact', tag: '【实】', era: 'dsh', layer: 'core',
    imp: 0.8, src: 'fixture', x: 0, y: 0, z: 0, born: Date.now() - 2 * 86400000, lastSeen: Date.now() - 3600000,
    recallCount: 0, strength: 45, arousal: 2, polarity: 0, category: ['生活'], evidenceRef: null, confidence: 0.9, ...extra,
  })
  const dataOf = (sea, points) => jw(join(layoutFor(root, sea).evidence, 'data.json'), { points, edges: [] })

  dataOf('alpha', [
    P(1, '甲海规矩：不碰甲海禁区', '甲海规矩正文', { rule: true }),
    P(2, '甲海的钉卡', '甲海钉卡正文'),
    P(3, '甲海记忆：只有甲知道', '甲海记忆正文'),
  ])
  dataOf('beta', [
    P(1, '乙海规矩：不碰乙海禁区', '乙海规矩正文', { rule: true }),
    P(2, '乙海普通卡', '乙海普通正文'),
  ])
  dataOf('main', [
    P(1, '主海规矩：不碰主海禁区', '主海规矩正文', { rule: true }),
    P(2, '主海的钉卡', '主海钉卡正文'),
    P(3, '主海记忆：只有主知道', '主海记忆正文'),
  ])
  dataOf('ghost', [
    P(1, '幽灵规矩：不碰幽灵禁区', '幽灵规矩正文', { rule: true }),
    P(2, '幽灵记忆：只有幽灵知道', '幽灵记忆正文'),
  ])
  dataOf('delta', [
    P(1, '丁海规矩：不碰丁海禁区', '丁海规矩正文', { rule: true }),
    P(2, '丁海记忆：只有丁知道', '丁海记忆正文'),
  ])
  dataOf('gamma', [
    P(1, '伽海规矩：不碰伽海禁区', '伽海规矩正文', { rule: true }),
    P(2, '伽海记忆：只有伽知道', '伽海记忆正文'),
  ])
  ok(tn.tuning('gamma').voiceOn === 0, 'tuning(gamma).voiceOn=0 读本海覆盖')
  ok(tn.tuning('alpha').voiceOn === 1 && tn.tuning('main').voiceOn === 1, 'tuning(alpha/main) 回退全局 voiceOn=1')
  ok(tp.temperamentOf('alpha') === 'gentle', 'temperamentOf(alpha)=gentle 读本海覆盖')
  ok(tp.temperamentOf('main') === 'sharp', 'temperamentOf(main)=sharp 保持全局默认')
  ok(qm.qualityRank('ghost') === 1, 'qualityRank(ghost)=1 读本海 quality=low')
  ok(qm.qualityRank('alpha') === 2 && qm.qualityRank('main') === 2, 'qualityRank(alpha/main)=2 回退全局 high')
  jw(join(root, 'seas', 'alpha', 'pins.json'), { pins: [{ id: 2, until: '明天该拔' }] })
  jw(join(root, 'pins.json'), { pins: [{ id: 2, until: '后天该拔' }] })
  jw(join(dsh, 'consciousness-pins.json'), { pins: [{ id: 2, until: '旧全局该拔' }] })

  const now = Date.now()
  const SELF_A = '凌晨四点在经十路便利店买了甲海的烟'
  const SELF_B = '凌晨三点在经十路买了乙海的烟'
  const SELF_M = '凌晨两点在经十路买了main的烟'
  const RA = sm.addThought({ text: SELF_A, origin: 'assoc' }, now, { sea: 'alpha', root })
  const RB = sm.addThought({ text: SELF_B, origin: 'assoc' }, now + 1, { sea: 'beta', root })
  const RM = sm.addThought({ text: SELF_M, origin: 'assoc' }, now + 2)
  ok(RA.ok && RB.ok && RM.ok, '三海念头写入成功')

  const MAIN_T = 'main约定：给main买猫粮'
  const ALPHA_T = '甲海约定：给甲买猫粮'
  const BETA_T = '乙海约定：带乙去散步'
  pr.collect({ promises: [MAIN_T], query: '' }, now + 3) // main 旧全局先挂一件
  ok(existsSync(join(dsh, 'consciousness-preoccupations.json')), 'main 心事落旧全局账本')

  const alphaHeartFile = join(root, 'seas', 'alpha', 'heart.json')
  const betaHeartFile = join(root, 'seas', 'beta', 'heart.json')
  const ghostHeartFile = join(root, 'seas', 'ghost', 'heart.json')
  const mainHeartFile = join(dsh, 'consciousness-heart.json')
  mood.writeHeart({ mood: 'happy', moodText: '甲这会儿挺高兴', moodStrength: 0.8, mix: { joy: 0.8 }, energy: 0.7, updated: now }, { sea: 'alpha', root })
  mood.writeHeart({ mood: 'low', moodText: '主这会儿有点低', moodStrength: 0.8, mix: { sad: 0.8 }, energy: 0.3, updated: now })
  ok(existsSync(alphaHeartFile), 'alpha 心跳落本海')
  ok(existsSync(mainHeartFile), 'main 心跳落旧全局')
  ok(!existsSync(betaHeartFile), 'beta 没写心跳 → 白板')

  // 注入前的读端隔离
  eq(mood.readHeart('alpha', { root }).moodText, '甲这会儿挺高兴', 'readHeart(alpha) 读本海')
  eq(mood.readHeart('alpha', root).moodText, '甲这会儿挺高兴', 'readHeart(sea, root) 也认')
  eq(mood.readHeart('main').moodText, '主这会儿有点低', 'readHeart() 默认旧全局')
  const betaPre = mood.readHeart('beta', { root })
  eq(betaPre.moodText, '', 'readHeart(beta) 白板，不借 main')
  eq(betaPre.energy, 1, 'beta 缺省能量 1')
  no(JSON.stringify(betaPre), '主这会儿有点低', 'beta 心跳里没有 main 的内容')
  eq(sm.listThoughts(10, false, { sea: 'beta', root }).map((x) => x.text).join('|'), SELF_B, 'beta 念头只有乙海')
  eq(pr.preoccPath('beta', { root }), join(root, 'seas', 'beta', 'preoccupations.json'), 'beta 心事账路径')
  eq(JSON.stringify(jread(join(root, 'seas', 'beta', 'preoccupations.json'), { items: [] }).items), '[]', 'beta 心事账初始为空')

  jw(join(root, 'state', 'bindings.json'), { v: 1, bySid: {
    'w-alpha': { sea: 'alpha', at: now },
    'w-beta': { sea: 'beta', at: now },
    'w-main': { sea: 'main', at: now },
    'w-ghost': { sea: 'ghost', at: now },
    'w-delta': { sea: 'delta', at: now },
    'w-gamma': { sea: 'gamma', at: now },
  } })

  const makeWindow = (sid) => {
    const contexts = []
    const agent = {
      session: { header: { id: sid }, snapshotEvents: () => [] },
      ctx: {
        on() { return () => {} },
        get(name) {
          if (name === 'systemPrompt') {
            return { context(def) { contexts.push(def); return () => {} } }
          }
          return null
        },
      },
    }
    return { sid, agent, contexts }
  }
  const windows = ['w-alpha', 'w-beta', 'w-main', 'w-ghost', 'w-delta', 'w-gamma'].map(makeWindow)
  const ctx = {
    get(name) { if (name === 'agents') return { list: () => windows.map((w) => w.agent) }; return null },
    on() { return () => {} },
  }
  mountAutoInject(ctx)
  await new Promise((r) => setTimeout(r, 700)) // 等 hottext.js 热加载完
  ok(typeof globalThis.__dshInjectBuild === 'function', 'mountAutoInject 挂上了 __dshInjectBuild')

  const mainHeartBefore = snap(mainHeartFile)
  ok(has(mainHeartBefore, '主这会儿有点低'), 'main 注入前全局心跳仍是 main 的')
  const alphaThoughtsFile = join(root, 'seas', 'alpha', 'thoughts.json')
  const mainThoughtsFile = join(dsh, 'consciousness-self.json')
  const alphaThoughtsBefore = snap(alphaThoughtsFile)
  const mainThoughtsBefore = snap(mainThoughtsFile)

  const Q1 = '今天天气不错 随便聊聊'
  const Q2 = Q1 + '。'
  const alphaLog = join(root, 'seas', 'alpha', 'inject.log')
  const betaLog = join(root, 'seas', 'beta', 'inject.log')
  const mainLog = join(dsh, 'consciousness-inject.log')
  const rowsOf = (f) => {
    try {
      return readFileSync(f, 'utf8').trim().split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l))
    } catch { return [] }
  }

  // ---------- 第一轮：心事账还是空的，念头经 listThoughts → collect → 注入 ----------
  const outA1 = String(globalThis.__dshInjectBuild('w-alpha', Q1) || '')
  const alphaHeartAfterA1 = snap(alphaHeartFile)
  eq(snap(mainHeartFile), mainHeartBefore, 'alpha 注入不改 main 全局心跳')
  const outB1 = String(globalThis.__dshInjectBuild('w-beta', Q1) || '')
  eq(snap(mainHeartFile), mainHeartBefore, 'beta 注入不改 main 全局心跳')
  eq(snap(alphaHeartFile), alphaHeartAfterA1, 'beta 注入不改 alpha 心跳')
  ok(existsSync(betaHeartFile), 'beta 注入后才有自己的心跳文件')
  const betaHeartAfterB1 = snap(betaHeartFile)
  no(betaHeartAfterB1, '主这会儿有点低', 'beta 心跳文件里没有 main 内容')
  no(betaHeartAfterB1, '甲这会儿挺高兴', 'beta 心跳文件里没有 alpha 内容')
  eq(mood.readHeart('alpha', { root }).mix.joy > 0.1, true, 'alpha 心跳仍带 joy')
  ok(!mood.readHeart('beta', { root }).mix.sad && !mood.readHeart('beta', { root }).mix.joy, 'beta 心跳不带 main/alpha 的情绪')

  const outM1 = String(globalThis.__dshInjectBuild('w-main', Q1) || '')
  const outG1 = String(globalThis.__dshInjectBuild('w-ghost', Q1) || '')
  const outD1 = String(globalThis.__dshInjectBuild('w-delta', Q1) || '')
  const outGa1 = String(globalThis.__dshInjectBuild('w-gamma', Q1) || '')

  // 注入文本：各认各的
  ok(outA1.length > 80, 'alpha 注入非空（' + outA1.length + ' 字）')
  ok(has(outA1, '甲海规矩：不碰甲海禁区'), 'alpha 注入带甲海规矩')
  ok(has(outA1, '甲海的钉卡（明天该拔该拔）'), 'alpha 注入带甲海钉子（明天该拔）')
  ok(has(outA1, '甲海记忆：只有甲知道'), 'alpha 注入带甲海记忆卡')
  ok(has(outA1, '凌晨四点在经十路便利店买了甲海的烟'), 'alpha 注入带甲海念头（listThoughts→collect）')
  ok(has(outA1, '【她这会儿】高兴'), 'alpha 注入的「她这会儿」来自甲海心跳')
  no(outA1, '乙海', 'alpha 注入不串 beta')
  no(outA1, '主海', 'alpha 注入不串 main')
  no(outA1, 'main约定', 'alpha 注入不串 main 心事')
  no(outA1, '凌晨三点在经十路买了乙海的烟', 'alpha 注入不串 beta 念头')
  no(outA1, '凌晨两点在经十路买了main的烟', 'alpha 注入不串 main 念头')
  no(outA1, '主海的钉卡', 'alpha 注入不串 main 钉子')
  no(outA1, '旧全局该拔', 'alpha 注入不读 HOME 旧全局 pins')
  no(outA1, '难受，想一个人待着', 'alpha 注入不串 main 心跳')

  ok(outB1.length > 80, 'beta 注入非空（' + outB1.length + ' 字）')
  ok(has(outB1, '乙海规矩：不碰乙海禁区'), 'beta 注入带乙海规矩')
  ok(has(outB1, '乙海普通卡'), 'beta 注入带乙海记忆卡')
  ok(has(outB1, '凌晨三点在经十路买了乙海的烟'), 'beta 注入带乙海念头')
  ok(has(outB1, '【她这会儿】没什么起伏'), 'beta 注入的「她这会儿」是白板平静，不是 main 的难受')
  no(outB1, '【钉住的】', 'beta 没有 pins → 注入里不出现钉住行')
  no(outB1, '甲海', 'beta 注入不串 alpha')
  no(outB1, '主海', 'beta 注入不串 main')
  no(outB1, 'main约定', 'beta 注入不串 main 心事')
  no(outB1, '甲的钉卡', 'beta 注入不串 alpha 钉子')
  no(outB1, '主海的钉卡', 'beta 注入不串 main 钉子')
  no(outB1, '旧全局该拔', 'beta 注入不读 HOME 旧全局 pins')
  no(outB1, '高兴，话会变多', 'beta 注入不串 alpha 心跳')
  no(outB1, '难受，想一个人待着', 'beta 注入不串 main 心跳')

  ok(outM1.length > 80, 'main 注入非空（' + outM1.length + ' 字）')
  ok(has(outM1, '主海规矩：不碰主海禁区'), 'main 注入带主海规矩')
  ok(has(outM1, '主海的钉卡（后天该拔该拔）'), 'main 注入读 root/pins.json（后天该拔）')
  ok(has(outM1, 'main约定：给main买猫粮'), 'main 注入带旧全局心事')
  ok(has(outM1, '【她这会儿】难受'), 'main 注入的「她这会儿」来自旧全局心跳')
  ok(has(outA1, '（他高兴，接一句真的。）'), 'alpha 按本海 temperament=gentle 给 joy 语气')
  no(outA1, '别敷衍', 'alpha 没吃 main 的 sharp 语气')
  ok(has(outA1, '【咱们】'), 'alpha 无 selfmode 覆盖 → 回退全局 high，自心块开')
  ok(tp.toneFor('low', 0.8, 'sharp') === '（话少一点，别硬撑，不用装没事。）'
    && tp.toneFor('low', 0.8, 'gentle') === '（话少一点没关系。可以说累，不用装没事。）', 'toneFor 按性格返回 sharp/gentle 不同措辞')
  no(outM1, '（他高兴，接一句真的。）', 'main 不吃 alpha 的 gentle 语气')
  ok(has(outM1, '【咱们】'), 'main 自心块按全局 selfmode=high 开')
  no(outM1, '旧全局该拔', 'main 显式 root 下不读 HOME 旧全局 pins')
  no(outM1, '甲海', 'main 注入不串 alpha')
  no(outM1, '乙海', 'main 注入不串 beta')
  no(outM1, '甲海的钉卡', 'main 注入不串 alpha 钉子')
  no(outM1, '乙海规矩', 'main 注入不串 beta 规矩')
  no(outM1, '高兴，话会变多', 'main 注入不串 alpha 心跳')

  eq(outG1, '', 'ghost 本海 quality=low → 注入空，不吃 main 的 high')
  no(outG1, '幽灵规矩', 'ghost 低档不注入本海规矩')
  ok(outD1.length > 50, 'delta 注入非空')
  ok(has(outD1, '丁海规矩：不碰丁海禁区'), 'delta 注入带本海规矩')
  no(outD1, '【咱们】', 'delta 本海 selfmode=low → 自心块不出（不吃全局 high）')
  no(outD1, '主海', 'delta 注入不串 main')
  ok(outGa1.length > 20, 'gamma 注入非空（voiceOn=0 仍给记忆/规矩）')
  ok(has(outGa1, '伽海规矩：不碰伽海禁区'), 'gamma 注入带本海规矩')
  ok(has(outGa1, '伽海记忆：只有伽知道'), 'gamma 注入带本海记忆')
  no(outGa1, '【她这会儿】', 'gamma 本海 tuning.voiceOn=0 → 不注入「她这会儿」（不吃 main 的 voiceOn=1）')
  no(outGa1, '【咱们】', 'gamma voiceOn=0 → 自心块也不出')
  no(outG1, '主海', 'ghost 注入不串 main')
  no(outG1, '甲海', 'ghost 注入不串 alpha')
  no(outG1, '乙海', 'ghost 注入不串 beta')
  no(outG1, 'main约定', 'ghost 注入不串 main 心事')
  no(outG1, '甲海的钉卡', 'ghost 注入不串 alpha 钉子')
  no(outG1, '主海的钉卡', 'ghost 注入不串 main 钉子')
  no(outG1, '旧全局该拔', 'ghost 注入不读 HOME 旧全局 pins')
  no(outG1, '难受，想一个人待着', 'ghost 注入不串 main 心跳')
  if (existsSync(ghostHeartFile)) no(snap(ghostHeartFile), '主这会儿有点低', 'ghost 心跳不串 main')

  // 注入日志：各写各的文件、行里带 sea；非 main 不写全局
  const aRows1 = rowsOf(alphaLog)
  eq(aRows1.length, 1, 'alpha inject.log 第一轮一行')
  eq(aRows1[0].sea, 'alpha', 'alpha 日志行带 sea=alpha')
  eq(aRows1[0].qh, qhOf(Q1), 'alpha 日志 qh 正确')
  ok(aRows1[0].q === undefined, 'H218：inject.log 不再存明文 q')
  const bRows1 = rowsOf(betaLog)
  eq(bRows1.length, 1, 'beta inject.log 第一轮一行')
  eq(bRows1[0].sea, 'beta', 'beta 日志行带 sea=beta')
  eq(bRows1[0].qh, qhOf(Q1), 'beta 日志 qh 正确')
  const mRows1 = rowsOf(mainLog)
  eq(mRows1.length, 1, 'main 全局 inject.log 只有 main 一行（alpha/beta 没写进来）')
  eq(mRows1[0].sea, 'main', 'main 日志行带 sea=main')
  eq(mRows1[0].qh, qhOf(Q1), 'main 日志 qh 正确')
  ok(!existsSync(join(root, 'seas', 'main', 'inject.log')), 'main 不另写 seas/main/inject.log')

  // ---------- 第二轮：先往 alpha/beta 账本各挂一件约定，再注入 ----------
  const pa2 = pr.collect({ promises: [ALPHA_T], query: '' }, now + 20, { sea: 'alpha', root })
  const pb2 = pr.collect({ promises: [BETA_T], query: '' }, now + 21, { sea: 'beta', root })
  ok(pa2.some((x) => x.text === ALPHA_T), 'alpha 账本挂上约定')
  ok(pb2.some((x) => x.text === BETA_T), 'beta 账本挂上约定')

  const mainHeartAfterM1 = snap(mainHeartFile)
  ok(has(mainHeartAfterM1, '主这会儿有点低') || has(mainHeartAfterM1, '难受'), 'main 注入后全局心跳仍是 main 的')
  const outA2 = String(globalThis.__dshInjectBuild('w-alpha', Q2) || '')
  const alphaHeartAfterA2 = snap(alphaHeartFile)
  eq(snap(mainHeartFile), mainHeartAfterM1, 'alpha 第二轮注入不改 main 全局心跳')
  const outB2 = String(globalThis.__dshInjectBuild('w-beta', Q2) || '')
  eq(snap(mainHeartFile), mainHeartAfterM1, 'beta 第二轮注入不改 main 全局心跳')
  eq(snap(alphaHeartFile), alphaHeartAfterA2, 'beta 第二轮注入不改 alpha 心跳')
  const outM2 = String(globalThis.__dshInjectBuild('w-main', Q2) || '')

  ok(has(outA2, ALPHA_T), 'alpha 第二轮注入读本海账本约定')
  ok(!has(outA2, BETA_T) && !has(outA2, MAIN_T), 'alpha 第二轮不串 beta/main 约定')
  ok(has(outB2, BETA_T), 'beta 第二轮注入读本海账本约定')
  ok(!has(outB2, ALPHA_T) && !has(outB2, MAIN_T), 'beta 第二轮不串 alpha/main 约定')
  ok(has(outM2, MAIN_T), 'main 第二轮注入仍读旧全局约定')
  ok(!has(outM2, ALPHA_T) && !has(outM2, BETA_T), 'main 第二轮不串 alpha/beta 约定')

  // 注入日志第二轮
  const aRows2 = rowsOf(alphaLog)
  eq(aRows2.length, 2, 'alpha inject.log 第二轮后两行')
  ok(aRows2.every((x) => x.sea === 'alpha'), 'alpha 日志全是 alpha 行')
  eq(aRows2[1].qh, qhOf(Q2), 'alpha 第二轮日志 qh 正确')
  const bRows2 = rowsOf(betaLog)
  eq(bRows2.length, 2, 'beta inject.log 第二轮后两行')
  ok(bRows2.every((x) => x.sea === 'beta'), 'beta 日志全是 beta 行')
  eq(bRows2[1].qh, qhOf(Q2), 'beta 第二轮日志 qh 正确')
  const mRows2 = rowsOf(mainLog)
  eq(mRows2.length, 2, 'main 全局 inject.log 只有 main 两行')
  ok(mRows2.every((x) => x.sea === 'main'), 'main 日志全是 main 行')
  eq(mRows2[1].qh, qhOf(Q2), 'main 第二轮日志 qh 正确')

  // 账本落点：每海只有自己的念头 + 自己的约定
  const ledgerTexts = (f) => {
    const j = jread(f, null)
    return Array.isArray(j && j.items) ? j.items.map((x) => x.text) : []
  }
  const alphaLedger = ledgerTexts(join(root, 'seas', 'alpha', 'preoccupations.json'))
  const betaLedger = ledgerTexts(join(root, 'seas', 'beta', 'preoccupations.json'))
  const mainLedger = ledgerTexts(join(dsh, 'consciousness-preoccupations.json'))
  ok(alphaLedger.includes(ALPHA_T) && alphaLedger.includes(SELF_A), 'alpha 账本含甲海约定 + 甲海念头')
  ok(!alphaLedger.some((x) => x === BETA_T || x === MAIN_T || x === SELF_B || x === SELF_M), 'alpha 账本无 beta/main')
  ok(betaLedger.includes(BETA_T) && betaLedger.includes(SELF_B), 'beta 账本含乙海约定 + 乙海念头')
  ok(!betaLedger.some((x) => x === ALPHA_T || x === MAIN_T || x === SELF_A || x === SELF_M), 'beta 账本无 alpha/main')
  ok(mainLedger.includes(MAIN_T) && mainLedger.includes(SELF_M), 'main 账本含 main 约定 + main 念头')
  ok(!mainLedger.some((x) => x === ALPHA_T || x === BETA_T || x === SELF_A || x === SELF_B), 'main 账本无 alpha/beta')

  // 注入不该改念头池
  eq(snap(alphaThoughtsFile), alphaThoughtsBefore, '注入不改 alpha 念头池文件')
  eq(snap(mainThoughtsFile), mainThoughtsBefore, '非 main 注入不改 main 旧全局念头池')
}

/* ---------------- 5) 旧根回退：旧全局 pins ---------------- */
async function caseOldPins({ home, ok, eq, has, no, jw }) {
  // 不设 CONSCIOUSNESS_HOME：新根无数据、旧根无数据 → resolveActiveRoot 回退旧根/空根；main pins 读旧全局。
  const ht = await import('../lib/hottext.js')
  const oldPins = join(home, '.dsh', 'consciousness-pins.json')
  jw(oldPins, { pins: [{ id: 2, until: '老全局该拔' }] })

  const mainPts = [
    { id: 1, title: '主海规矩：不碰主海禁区', rule: true },
    { id: 2, title: '主海的钉卡' },
  ]
  const alphaPts = [
    { id: 1, title: '甲海规矩：不碰甲海禁区', rule: true },
    { id: 2, title: '甲海的钉卡' },
  ]
  const fMain = ht.pinsFileFor('main')
  eq(fMain, oldPins, '旧根回退：main pins 文件是旧全局 ~/.dsh/consciousness-pins.json')
  const lineM = ht.pinsLine(mainPts)
  ok(has(lineM, '主海的钉卡（老全局该拔该拔）'), 'main 不传 sea 时读旧全局 pins：' + JSON.stringify(lineM))
  ok(has(ht.rulesBlock(mainPts), '【钉住的】') && has(ht.rulesBlock(mainPts), '主海的钉卡'), 'rulesBlock 旧根回退也带旧全局钉子')
  eq(ht.readPins('main').length, 1, 'readPins(main) 读旧全局')

  // 非 main 在旧根下不读旧全局（走旧布局 <root>/<sea>/pins.json，没有就是空）
  eq(ht.pinsLine(alphaPts, 'alpha'), '', '旧根下 alpha 无本海 pins → 不拿旧全局顶')
  no(ht.pinsLine(alphaPts, 'alpha'), '老全局该拔', 'alpha 不读旧全局 pins')
  ok(has(ht.pinsFileFor('alpha'), join('consciousness-seas', 'alpha')), '旧根下 alpha pins 落旧海目录')
  // 旧布局里 alpha 若真有 pins，应能读到
  jw(join(home, '.dsh', 'consciousness-seas', 'alpha', 'pins.json'), { pins: [{ id: 2, until: '旧海甲该拔' }] })
  ok(has(ht.pinsLine(alphaPts, 'alpha'), '旧海甲该拔'), '旧根下 alpha 读自己旧布局的 pins')
  no(ht.pinsLine(alphaPts, 'alpha'), '老全局该拔', 'alpha 仍不读旧全局 pins')
}
