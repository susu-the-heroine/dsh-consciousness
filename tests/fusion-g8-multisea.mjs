/**
 * G8 多海独立回归（2026-12-28）
 * ==============================
 * 覆盖：
 *  - P0-1 memory_think 按窗口绑定海写念头（乙海低档拒绝 / 乙海 max 允许 / 不写 main；main 仍旧全局）
 *  - P1-2 runSelfmindBackground 按海遍历（本海 selfmode / tickOnce(sea) / readHeart(sea)；main 不重复）
 *  - P1-5 voicecheck 非 main 不回退读 main 私称；本海实体 / 本海 voice-user 覆盖生效
 *  - P2-2 fusion-tools 口径（注册可见、无 hidden、要隐藏用 toolFilter.deny；index 后台无 main-only 残留）
 *
 * 隔离硬闸：所有 case 都在**临时 HOME + 临时 CONSCIOUSNESS_HOME** 的子进程里跑；
 * 父进程只 mkdtemp + spawn，不 import 任何会写盘的产品模块。子进程开头断言
 * homedir()/root 都在 G8_TEMP_ROOT 下，否则 exit 2（防止重演只改 CONSCIOUSNESS_HOME 误写 live）。
 */
// 父进程：在任何产品模块之前把 HOME 挪到临时目录（D1 隔离 helper）。
// 子进程分支（G8_CASE）由父进程显式传临时 HOME/root，不走 helper，避免二次改 env。
if (!process.env.G8_CASE) await import('./helpers/test-isolation.mjs')
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const SELF = fileURLToPath(import.meta.url)
const WORK = fileURLToPath(new URL('..', import.meta.url))
const CASE = process.env.G8_CASE || ''
const tempBase = () => mkdtempSync(join(tmpdir(), 'g8-test-'))

function childEnv({ caseName, base, home, root }) {
  const env = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(DSH_|C2_|CONSCIOUSNESS_|SHITAI_|FUSE_|G8_)/.test(k)) continue
    env[k] = v
  }
  return {
    ...env, USERPROFILE: home, HOME: home, TMP: join(base, 'tmp'), TEMP: join(base, 'tmp'),
    CONSCIOUSNESS_HOME: root, G8_CASE: caseName, G8_TEMP_ROOT: base, G8_ROOT: root,
    C2_KERNEL: 'off', C2_FUSION_PANEL: '0', DSH_AUTO_WRITE: '0', DSH_AUTO_EXTRACT: '0',
    C2_NO_MONITOR: '1', C2_NO_WARM: '1', C2_NO_VECTOR_BACKFILL: '1',
  }
}

function runCase(caseName) {
  const base = tempBase()
  const home = join(base, 'home')
  // 根放在临时 HOME 里（HOME/.dsh/consciousness 同款布局）：paths.legacyHomeFor 对外部 root
  // 会把 HOME 切到 root；放 HOME 下，全局 selfmode/user/heart 才落在临时 HOME，测试口径=真实默认根。
  const root = join(home, 'root')
  mkdirSync(home, { recursive: true })
  mkdirSync(join(base, 'tmp'), { recursive: true })
  mkdirSync(root, { recursive: true })
  try {
    const r = spawnSync(process.execPath, [SELF], { cwd: WORK, env: childEnv({ caseName, base, home, root }), encoding: 'utf8', timeout: 60000 })
    if (r.status !== 0) {
      const out = String(r.stdout || '') + '\n' + String(r.stderr || '')
      assert.fail(`G8 case ${caseName} 失败（status=${r.status}）：\n${out.slice(-1800)}`)
    }
    const line = String(r.stdout || '').split(/\r?\n/).find((x) => x.startsWith('__G8__'))
    assert.ok(line, `${caseName} 没输出 __G8__ 结果\n${r.stdout}\n${r.stderr}`)
    return JSON.parse(line.slice('__G8__'.length))
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
}

/* ============================== 子进程 ============================== */
async function runChild(caseName) {
  const base = String(process.env.G8_TEMP_ROOT || '')
  const home = String(process.env.USERPROFILE || process.env.HOME || '')
  const root = String(process.env.CONSCIOUSNESS_HOME || '')
  const under = (p) => p && base && resolve(p).toLowerCase().startsWith(resolve(base).toLowerCase())
  // 硬闸：临时 HOME + 临时 root（只设 CONSCIOUSNESS_HOME 不够）
  if (!base || !home || !root || !under(home) || !under(root) || !under(homedir())) {
    process.stderr.write('G8 隔离失败：HOME/root 不在临时目录下，拒绝运行\n')
    process.exit(2)
  }
  const dsh = join(home, '.dsh')
  mkdirSync(dsh, { recursive: true })
  const out = { case: caseName, home, root }
  const fs = await import('node:fs')
  const read = (p) => { try { return fs.readFileSync(p, 'utf8') } catch { return '' } }
  const write = (p, s) => { fs.mkdirSync(join(p, '..'), { recursive: true }); fs.writeFileSync(p, typeof s === 'string' ? s : JSON.stringify(s), 'utf8') }
  const rows = (p) => read(p).trim() ? read(p).trim().split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l)) : []

  if (caseName === 'p0') {
    const { ensureLayout, ensureSea } = await import('../lib/fusion-root.js')
    ensureLayout(root)
    ensureSea(root, 'beta', { name: '乙' })
    const { thinkTool } = await import('../lib/tools-think.js')
    const mainThoughts = join(dsh, 'consciousness-self.json')
    const betaThoughts = join(root, 'seas', 'beta', 'thoughts.json')
    const bindings = join(root, 'state', 'bindings.json')
    write(bindings, { v: 1, bySid: { 'w-beta': { sea: 'beta', at: Date.now() }, 'w-main': { sea: 'main', at: Date.now() } } })
    const setMode = (which, level) => {
      if (which === 'main') write(join(dsh, 'consciousness-selfmode.json'), { version: 1, level, day: '', thoughtsToday: 0, tokensToday: 0 })
      else write(join(root, 'seas', 'beta', 'state', 'selfmode.json'), { version: 1, level, day: '', thoughtsToday: 0, tokensToday: 0 })
    }
    // 1) 全局 main=max，beta=low → 乙海窗口写念头必须被拒，且不落 main
    setMode('main', 'max'); setMode('beta', 'low')
    const r1 = await thinkTool.execute({ text: '乙海窗口里的一句私念头。' }, { sid: 'w-beta' })
    out.step1 = { ok: r1.ok, mainExists: existsSync(mainThoughts), betaExists: existsSync(betaThoughts), log: String(r1.log || '').slice(0, 80) }
    // 2) main 窗口 max → 写 main 旧全局
    const m1 = await thinkTool.execute({ text: '主海窗口里的一句念头。' }, { sid: 'w-main' })
    out.step2 = { ok: m1.ok, mainCount: rows(mainThoughts).length, mainText: rows(mainThoughts)[0] && rows(mainThoughts)[0].text }
    const mainBefore = read(mainThoughts)
    // 3) 反着来：全局 main=low，beta=max → 乙海允许、写乙海；main 原样不动
    setMode('main', 'low'); setMode('beta', 'max')
    const p2 = await thinkTool.execute({}, { sid: 'w-beta' })
    const b1 = await thinkTool.execute({ text: '乙海窗口里的一句私念头。' }, { sid: 'w-beta' })
    out.step3 = {
      planOk: p2.ok, ok: b1.ok, betaCount: rows(betaThoughts).length,
      betaText: rows(betaThoughts)[0] && rows(betaThoughts)[0].text,
      mainSame: read(mainThoughts) === mainBefore, mainCount: rows(mainThoughts).length,
      betaFile: betaThoughts,
    }
    // 4) 乙海回到 low → 再问「该想什么」被拒；写也不落
    setMode('beta', 'low')
    const p3 = await thinkTool.execute({}, { sid: 'w-beta' })
    const b2 = await thinkTool.execute({ text: '乙海低档不该写进去。' }, { sid: 'w-beta' })
    out.step4 = { planOk: p3.ok, planLog: String(p3.log || '').slice(0, 80), finishOk: b2.ok, betaCount: rows(betaThoughts).length, mainSame: read(mainThoughts) === mainBefore }
    // 5) 断言（子进程里先自检，失败直接非 0）
    assert.equal(out.step1.ok, false, 'beta low 必须拒绝')
    assert.equal(out.step1.mainExists, false, 'beta 被拒时不该写 main')
    assert.equal(out.step1.betaExists, false, 'beta 被拒时不该写 beta')
    assert.equal(out.step2.ok, true, 'main max 应允许')
    assert.equal(out.step2.mainCount, 1)
    assert.equal(out.step3.ok, true, 'beta max 应允许')
    assert.equal(out.step3.betaCount, 1, '乙海念头落乙海 thoughts.json')
    assert.equal(out.step3.mainSame, true, '乙海写念头后 main 念头池逐字节不变')
    assert.equal(out.step3.mainCount, 1, 'main 仍只有自己那一条')
    assert.equal(out.step4.planOk, false, 'beta low 时 plan 应拒绝')
    assert.equal(out.step4.finishOk, false, 'beta low 时 finish 应拒绝')
    assert.equal(out.step4.betaCount, 1, 'beta low 不再新增')
    assert.equal(out.step4.mainSame, true, 'beta 低档不写 main')
  }

  if (caseName === 'p1') {
    const { ensureLayout, ensureSea, layoutFor, writeJsonAtomic } = await import('../lib/fusion-root.js')
    const mood = await import('../lib/mood.js')
    const { runSelfmindBackground } = await import('../lib/thinkauto.js')
    ensureLayout(root); ensureSea(root, 'beta', { name: '乙' })
    const P = (id, title, text) => ({ id, title, text, kind: 'fact', imp: 0.7, arousal: 4, strength: 45, born: Date.now() - 86400000, lastSeen: Date.now() - 3600000, entities: ['测试实体'] })
    writeJsonAtomic(join(layoutFor(root, 'main').evidence, 'data.json'), { points: [P(1, '主海事', '主海正文')], edges: [] })
    writeJsonAtomic(join(layoutFor(root, 'beta').evidence, 'data.json'), { points: [P(1, '乙海事', '乙海正文')], edges: [] })
    const setMode = (which, level) => {
      if (which === 'main') write(join(dsh, 'consciousness-selfmode.json'), { version: 1, level, day: '', thoughtsToday: 0, tokensToday: 0, failures: 0 })
      else write(join(root, 'seas', 'beta', 'state', 'selfmode.json'), { version: 1, level, day: '', thoughtsToday: 0, tokensToday: 0, failures: 0 })
    }
    const mainHeart = join(dsh, 'consciousness-heart.json')
    const betaHeart = join(root, 'seas', 'beta', 'heart.json')
    mood.writeHeart({ mood: 'low', moodText: '主海初始', mix: { sad: 0.4 }, energy: 0.5, updated: 1 }, {})
    const mainBefore = read(mainHeart)
    setMode('main', 'low'); setMode('beta', 'high')
    const r1 = await runSelfmindBackground({ env: process.env, now: Date.now() })
    out.first = {
      ok: r1.ok, seas: r1.seas,
      mainOn: (r1.results || []).find((x) => x.sea === 'main')?.on,
      betaOn: (r1.results || []).find((x) => x.sea === 'beta')?.on,
      mainResCount: (r1.results || []).filter((x) => x.sea === 'main').length,
      mainSame: read(mainHeart) === mainBefore, betaExists: existsSync(betaHeart),
    }
    const betaAfterFirst = read(betaHeart)
    // 反过来：main=high / beta=low → 只跑 main，beta 心跳不动
    setMode('main', 'high'); setMode('beta', 'low')
    const r2 = await runSelfmindBackground({ env: process.env, now: Date.now() + 1000 })
    out.second = {
      ok: r2.ok,
      mainOn: (r2.results || []).find((x) => x.sea === 'main')?.on,
      betaOn: (r2.results || []).find((x) => x.sea === 'beta')?.on,
      mainChanged: read(mainHeart) !== mainBefore, betaSame: read(betaHeart) === betaAfterFirst,
    }
    const auditLog = read(join(dsh, 'consciousness-audit.log'))
    out.audit = { hasBetaTick: /"sea":"beta"/.test(auditLog), hasSelfmindTick: /selfmind-tick/.test(auditLog) }
    assert.equal(out.first.ok, true)
    assert.equal(out.first.mainOn, false, 'main 低档不跑')
    assert.equal(out.first.betaOn, true, 'beta 高档要跑')
    assert.equal(out.first.mainResCount, 1, 'main 只出现一次')
    assert.equal(out.first.mainSame, true, 'main 低档时全局心跳不动')
    assert.equal(out.first.betaExists, true, 'beta 心跳落本海')
    assert.equal(out.second.mainOn, true, 'main 高档要跑')
    assert.equal(out.second.betaOn, false, 'beta 低档不跑')
    assert.equal(out.second.mainChanged, true, 'main 高档跑完全局心跳变化')
    assert.equal(out.second.betaSame, true, 'beta 低档时本海心跳不动')
    assert.equal(out.audit.hasBetaTick, true, '审计带 sea=beta')
  }

  if (caseName === 'voice') {
    const { ensureLayout, ensureSea, layoutFor, writeJsonAtomic } = await import('../lib/fusion-root.js')
    const { checkVoice } = await import('../lib/voicecheck.js')
    ensureLayout(root); ensureSea(root, 'beta', { name: '乙' }); ensureSea(root, 'gamma', { name: '伽' })
    write(join(dsh, 'consciousness-user.json'), { name: '主海私称甲', aliases: ['主海别名乙'] })
    const entPts = Array.from({ length: 5 }, (_, i) => ({ id: i + 1, title: '卡' + i, text: '正文', entities: ['乙海实体'] }))
    writeJsonAtomic(join(layoutFor(root, 'beta').evidence, 'data.json'), { points: entPts, edges: [] })
    writeJsonAtomic(join(layoutFor(root, 'gamma').evidence, 'data.json'), { points: [], edges: [] })
    write(join(root, 'seas', 'gamma', 'state', 'voice-user.json'), { name: '伽海私称' })
    const rMain = checkVoice('主海私称甲来了', 'main')
    const rBetaMain = checkVoice('主海私称甲来了', 'beta')
    const rBetaOwn = checkVoice('乙海实体来了', 'beta')
    const rGammaOwn = checkVoice('伽海私称来了', 'gamma')
    const rGammaMain = checkVoice('主海私称甲来了', 'gamma')
    out.r = {
      main: { score: rMain.score, anchors: rMain.anchors },
      betaMain: { score: rBetaMain.score, anchors: rBetaMain.anchors },
      betaOwn: { score: rBetaOwn.score, anchors: rBetaOwn.anchors },
      gammaOwn: { score: rGammaOwn.score, anchors: rGammaOwn.anchors },
      gammaMain: { score: rGammaMain.score, anchors: rGammaMain.anchors },
    }
    assert.ok(rMain.anchors.includes('她的私称'), 'main 读全局 user.json 私称')
    assert.equal(rBetaMain.anchors.includes('她的私称'), false, 'beta 无本海覆盖时不得吃 main 私称')
    assert.equal(rBetaMain.score, 0, 'beta 对 main 私称应 0 分')
    assert.ok(rBetaOwn.anchors.includes('她的私称'), 'beta 回退本海实体学私称')
    assert.ok(rGammaOwn.anchors.includes('她的私称'), 'gamma 读本海 voice-user.json 覆盖')
    assert.equal(rGammaMain.anchors.includes('她的私称'), false, 'gamma 不吃 main 私称')
  }

  process.stdout.write('__G8__' + JSON.stringify(out) + '\n')
}

/* ============================== 父进程 ============================== */
if (CASE) {
  await runChild(CASE)
} else {
  test('P0-1 memory_think 按窗口绑定海：beta 低档拒写、beta max 写乙海 thoughts.json、不写 main、main 仍旧全局', () => {
    const r = runCase('p0')
    assert.equal(r.step1.ok, false)
    assert.equal(r.step1.mainExists, false)
    assert.equal(r.step3.mainSame, true)
    assert.equal(r.step3.betaCount, 1)
    assert.equal(r.step4.betaCount, 1)
  })

  test('P1-2 自心后台按海：本海 selfmode 控制、tick/心跳/审计带 sea、main 只跑一次且低档不动全局心跳', () => {
    const r = runCase('p1')
    assert.equal(r.first.mainOn, false)
    assert.equal(r.first.betaOn, true)
    assert.equal(r.first.mainResCount, 1)
    assert.equal(r.first.mainSame, true)
    assert.equal(r.second.mainOn, true)
    assert.equal(r.second.betaOn, false)
    assert.equal(r.second.mainChanged, true)
    assert.equal(r.second.betaSame, true)
    assert.equal(r.audit.hasBetaTick, true)
  })

  test('P1-5 voicecheck：非 main 无本海覆盖时不读 main user.json；本海实体 / 本海 voice-user 覆盖生效', () => {
    const r = runCase('voice')
    assert.equal(r.r.betaMain.anchors.includes('她的私称'), false)
    assert.equal(r.r.betaMain.score, 0)
    assert.equal(r.r.betaOwn.anchors.includes('她的私称'), true)
    assert.equal(r.r.gammaOwn.anchors.includes('她的私称'), true)
    assert.equal(r.r.gammaMain.anchors.includes('她的私称'), false)
  })

  test('P2-2 口径：fusion-tools 不再写“默认隐藏”，写注册可见/toolFilter.deny；index 后台无 main-only 残留', () => {
    const tools = readFileSync(join(WORK, 'lib', 'fusion-tools.js'), 'utf8')
    const idx = readFileSync(join(WORK, 'index.js'), 'utf8')
    assert.equal(/默认隐藏/.test(tools), false, 'fusion-tools 不应再出现“默认隐藏”')
    assert.match(tools, /注册即可见/)
    assert.match(tools, /toolFilter\.deny/)
    assert.match(idx, /runSelfmindBackground/)
    assert.equal(idx.includes("tickOnce('main')"), false, 'index 后台不应再写死 tickOnce(main)')
    assert.equal(idx.includes("syncVectors('main'"), false, 'index 向量回填不应再只跑 main')
    assert.match(idx, /syncVectors\(sea,/)
    assert.match(idx, /listSeas\(\)/)
  })
}
