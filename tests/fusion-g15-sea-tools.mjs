/**
 * G15 工具链按海（2026-12-28）
 * =============================
 * 覆盖：
 *  - P0-2 memory_add/memory_search 的 heart/checkVoice 按 sea；beta 写/搜不碰 main heart；
 *          memory_list 不串海；searchlog sea/tier 按海；
 *  - P1-1 qualityRank/qOn/tuning/rerank/moodTone 的 sea 接线；beta quality=low、tuning 覆盖、voice-user 生效；
 *  - G13 routes visitorInject 传 sea；
 *  - P1-7 memory_render 新根不写旧根/不写桌面，明确 deprecated+指引；memory_add 不再自动跑旧根 touch。
 *
 * 隔离：临时 HOME + 临时 root（root 放 HOME/root，与真实默认根同布局）；子进程开头硬闸断言
 * homedir()/root 都在 G8 同款临时目录下；父进程只 mkdtemp+spawn。
 */
if (!process.env.G15_CASE) await import('./helpers/test-isolation.mjs')
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const SELF = fileURLToPath(import.meta.url)
const WORK = fileURLToPath(new URL('..', import.meta.url))
const CASE = process.env.G15_CASE || ''

function runChildCase() {
  const base = mkdtempSync(join(tmpdir(), 'g15-test-'))
  const home = join(base, 'home')
  const root = join(home, 'root')
  mkdirSync(home, { recursive: true })
  mkdirSync(join(base, 'tmp'), { recursive: true })
  mkdirSync(root, { recursive: true })
  const env = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(DSH_|C2_|CONSCIOUSNESS_|SHITAI_|FUSE_|G15_)/.test(k)) continue
    env[k] = v
  }
  Object.assign(env, {
    USERPROFILE: home, HOME: home, TMP: join(base, 'tmp'), TEMP: join(base, 'tmp'),
    CONSCIOUSNESS_HOME: root, G15_CASE: 'g15', G15_TEMP_ROOT: base,
    C2_KERNEL: 'off', C2_FUSION_PANEL: '0', DSH_AUTO_WRITE: '0', DSH_AUTO_EXTRACT: '0',
    C2_NO_MONITOR: '1', C2_NO_WARM: '1', C2_NO_EMBED: '1', C2_NO_VECTOR_BACKFILL: '1',
  })
  try {
    const r = spawnSync(process.execPath, [SELF], { cwd: WORK, env, encoding: 'utf8', timeout: 90000 })
    const out = String(r.stdout || '') + '\n' + String(r.stderr || '')
    if (r.status !== 0) assert.fail(`G15 case 失败（status=${r.status}）：\n${out.slice(-2200)}`)
    const line = out.split(/\r?\n/).find((x) => x.startsWith('__G15__'))
    assert.ok(line, `G15 没输出结果：\n${out.slice(-1200)}`)
    return JSON.parse(line.slice('__G15__'.length))
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
}

async function childMain() {
  const base = String(process.env.G15_TEMP_ROOT || '')
  const home = String(process.env.USERPROFILE || process.env.HOME || '')
  const root = String(process.env.CONSCIOUSNESS_HOME || '')
  const under = (p) => p && base && resolve(p).toLowerCase().startsWith(resolve(base).toLowerCase())
  if (!base || !home || !root || !under(home) || !under(root) || !under(homedir())) {
    process.stderr.write('G15 隔离失败：HOME/root 不在临时目录下，拒绝运行\n')
    process.exit(2)
  }
  const dsh = join(home, '.dsh')
  mkdirSync(dsh, { recursive: true })
  const read = (p) => { try { return readFileSync(p, 'utf8') } catch { return '' } }
  const write = (p, s) => { mkdirSync(join(p, '..'), { recursive: true }); writeFileSync(p, typeof s === 'string' ? s : JSON.stringify(s), 'utf8') }

  const { ensureLayout, ensureSea, layoutFor, writeJsonAtomic } = await import('../lib/fusion-root.js')
  ensureLayout(root)
  ensureSea(root, 'beta', { name: '乙' })
  const P = (id, title, text) => ({ id, title, text, kind: 'fact', imp: 0.8, arousal: 4, strength: 45, born: Date.now() - 86400000, lastSeen: Date.now() - 3600000, entities: ['旧实体'] })
  writeJsonAtomic(join(layoutFor(root, 'main').evidence, 'data.json'), { points: [P(1, '主海的旧事', '主海正文')], edges: [] })
  writeJsonAtomic(join(layoutFor(root, 'beta').evidence, 'data.json'), { points: [P(1, '乙海的旧事', '乙海正文')], edges: [] })

  // 全局默认 high；beta 覆盖 low / tuning 覆盖；me 用全局 user.json、beta 用本海 voice-user.json
  write(join(dsh, 'consciousness-quality.json'), { quality: 'high' })
  write(join(root, 'seas', 'beta', 'state', 'quality.json'), { quality: 'low' })
  write(join(root, 'seas', 'beta', 'state', 'tuning.json'), { weakCov: 0.99, weakHit: 9999, dupMin: 0.99, divMax: 1, gatePool: 1, valueWin: 5, freshBoost: 0, freshDays: 1, confHigh: 0.99, confMid: 0.99 })
  write(join(dsh, 'consciousness-user.json'), { name: '主海私称甲' })
  write(join(root, 'seas', 'beta', 'state', 'voice-user.json'), { name: '乙海私称乙' })
  write(join(root, 'state', 'bindings.json'), { v: 1, bySid: { 'w-beta': { sea: 'beta', at: Date.now() }, 'w-main': { sea: 'main', at: Date.now() } } })

  const mood = await import('../lib/mood.js')
  const { qualityRank } = await import('../lib/quality.js')
  const { tuning } = await import('../lib/tuning.js')
  const { checkVoice } = await import('../lib/voicecheck.js')
  const { moodTone } = await import('../lib/moodtone.js')
  const { addTool, searchTool, listTool, renderTool } = await import('../lib/tools.js')

  const mainHeartPath = join(dsh, 'consciousness-heart.json')
  const betaHeartPath = join(root, 'seas', 'beta', 'heart.json')
  mood.writeHeart({ mood: 'happy', moodText: '主海初始', mix: { joy: 0.7 }, energy: 0.8, fatigue: 0.1, pad: { v: 0.5, a: 0.4 }, updated: 1 }, {})
  const mainHeart0 = read(mainHeartPath)

  const out = { case: 'g15' }
  // 1) beta 写一条含 main 私称的卡：checkVoice 必须按 beta（0 分→flat），main heart 不动
  const a1 = await addTool.execute({ title: '主海私称甲', text: '主海私称甲', kind: 'fact', entity: ['乙实体'] }, { sid: 'w-beta' })
  const betaData1 = JSON.parse(read(join(root, 'seas', 'beta', 'data.json')))
  const c1 = (betaData1.points || []).find((p) => p.title === '主海私称甲')
  out.addBetaMainName = { ok: a1.ok, flat: c1 && c1.flat, voice: c1 && c1.quality && c1.quality.voice, mainSame: read(mainHeartPath) === mainHeart0, betaHeart: existsSync(betaHeartPath), log: String(a1.log || '').slice(0, 120) }
  // 2) beta 写一条含本海私称的卡：本海 voice-user 生效（具体物 0.30）
  const a2 = await addTool.execute({ title: '乙海的事', text: '乙海私称乙来了', kind: 'fact' }, { sid: 'w-beta' })
  out.addBetaOwnName = { ok: a2.ok, log: String(a2.log || '').slice(0, 160), mainSame: read(mainHeartPath) === mainHeart0 }
  // 3) main 写一条含 main 私称的卡：main heart 变，beta heart 先记下后不动
  const betaHeart0 = read(betaHeartPath)
  const a3 = await addTool.execute({ title: '主海新事', text: '主海私称甲来了', kind: 'fact' }, { sid: 'w-main' })
  out.addMain = { ok: a3.ok, mainChanged: read(mainHeartPath) !== mainHeart0, betaSame: read(betaHeartPath) === betaHeart0, log: String(a3.log || '').slice(0, 140) }

  // 4) beta 搜：结果只出 beta；main heart 不动；beta heart 变；searchlog sea=beta tier=low
  const mainHeartBeforeSearch = read(mainHeartPath)
  const betaHeartBeforeSearch = read(betaHeartPath)
  const s1 = await searchTool.execute({ query: '乙海的旧事', limit: 5 }, { sid: 'w-beta' })
  const logRows = (p) => read(p).trim() ? read(p).trim().split(/\r?\n/).filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean) : []
  const sl1 = logRows(join(dsh, 'consciousness-search-log.jsonl')).slice(-1)[0] || {}
  out.searchBeta = {
    ok: s1.ok, hasBeta: String(s1.log || '').includes('乙海的旧事'), hasMain: String(s1.log || '').includes('主海的旧事'),
    mainSame: read(mainHeartPath) === mainHeartBeforeSearch, betaChanged: read(betaHeartPath) !== betaHeartBeforeSearch,
    logSea: sl1.sea, logTier: sl1.tier, logId: !!s1.logId,
  }
  // 5) main 搜：只出 main；main heart 变（search 记 lastThought）；beta heart 不动；searchlog sea=main tier=high
  const betaHeartBeforeMainSearch = read(betaHeartPath)
  const mainHeartBeforeMainSearch = read(mainHeartPath)
  const s2 = await searchTool.execute({ query: '主海的旧事', limit: 5 }, { sid: 'w-main' })
  const sl2 = logRows(join(dsh, 'consciousness-search-log.jsonl')).slice(-1)[0] || {}
  out.searchMain = {
    ok: s2.ok, hasMain: String(s2.log || '').includes('主海的旧事'), hasBeta: String(s2.log || '').includes('乙海的旧事'),
    mainChanged: read(mainHeartPath) !== mainHeartBeforeMainSearch, betaSame: read(betaHeartPath) === betaHeartBeforeMainSearch,
    logSea: sl2.sea, logTier: sl2.tier,
  }
  // 6) memory_list 分海
  const l1 = await listTool.execute({ limit: 10 }, { sid: 'w-beta' })
  const l2 = await listTool.execute({ limit: 10 }, { sid: 'w-main' })
  out.list = {
    betaHasOwn: String(l1.log || '').includes('乙海'),
    betaHasMain: String(l1.log || '').includes('主海的旧事') || String(l1.log || '').includes('主海新事'),
    mainHasOwn: String(l2.log || '').includes('主海'),
    mainHasBeta: String(l2.log || '').includes('乙海'),
  }

  // 7) 档位/tuning/moodTone/checkVoice 直查（证明 helper 覆盖生效 + tools 接线基础）
  out.cfg = {
    qBeta: qualityRank('beta'), qMain: qualityRank('main'),
    tBeta: tuning('beta').weakCov, tMain: tuning('main').weakCov,
    vcBetaMain: checkVoice('主海私称甲来了', 'beta').score, vcBetaOwn: checkVoice('乙海私称乙来了', 'beta').score,
    vcMain: checkVoice('主海私称甲来了', 'main').score,
  }
  mood.writeHeart({ mood: 'low', mix: { sad: 0.5 }, updated: 2 }, { sea: 'beta' })
  mood.writeHeart({ mood: 'happy', mix: { joy: 0.7 }, updated: 2 }, {})
  out.moodTone = { beta: moodTone('beta'), main: moodTone('main') }

  // 8) P1-7 render：新根明确 deprecated、不写旧根/桌面；add 自动重画也不应产旧根/桌面
  const r1 = await renderTool.execute({}, { sid: 'w-beta' })
  out.render = {
    ok: r1.ok, log: String(r1.log || '').slice(0, 220),
    desktop: existsSync(join(home, 'Desktop', '意识海.html')),
    oldTouch: existsSync(join(dsh, 'consciousness-seas', '意识海_触屏版.html')),
  }

  assert.equal(a1.ok, true, 'beta memory_add 应成功')
  assert.equal(out.addBetaMainName.flat, true, 'beta 含 main 私称的卡应判泛（不吃 main 私称）')
  assert.equal(out.addBetaMainName.voice, 0, 'beta checkVoice 应 0 分')
  assert.equal(out.addBetaMainName.mainSame, true, 'beta 写后 main heart 逐字节不变')
  assert.equal(out.addBetaMainName.betaHeart, true, 'beta 写后 beta heart 生成')
  assert.equal(out.addBetaOwnName.mainSame, true, 'beta 第二条写后 main heart 不变')
  assert.match(out.addBetaOwnName.log, /0\.30/, 'beta 本海私称应命中（0.30）')
  assert.equal(out.addMain.ok, true, 'main memory_add 应成功')
  assert.equal(out.addMain.mainChanged, true, 'main 写后 main heart 变')
  assert.equal(out.addMain.betaSame, true, 'main 写后 beta heart 不变')
  assert.equal(out.searchBeta.ok, true)
  assert.equal(out.searchBeta.hasBeta, true, 'beta 搜得到乙海')
  assert.equal(out.searchBeta.hasMain, false, 'beta 搜不出 main')
  assert.equal(out.searchBeta.mainSame, true, 'beta 搜后 main heart 逐字节不变')
  assert.equal(out.searchBeta.betaChanged, true, 'beta 搜后 beta heart 变')
  assert.equal(out.searchBeta.logSea, 'beta', 'searchlog sea=beta')
  assert.equal(out.searchBeta.logTier, 'low', 'searchlog tier 按 beta quality=low')
  assert.equal(out.searchMain.ok, true)
  assert.equal(out.searchMain.hasMain, true)
  assert.equal(out.searchMain.hasBeta, false, 'main 搜不出 beta')
  assert.equal(out.searchMain.mainChanged, true)
  assert.equal(out.searchMain.betaSame, true, 'main 搜后 beta heart 不动')
  assert.equal(out.searchMain.logSea, 'main')
  assert.equal(out.searchMain.logTier, 'high', 'main tier=high')
  assert.equal(out.list.betaHasOwn, true); assert.equal(out.list.betaHasMain, false)
  assert.equal(out.list.mainHasOwn, true); assert.equal(out.list.mainHasBeta, false)
  assert.equal(out.cfg.qBeta, 1, 'beta quality=low')
  assert.equal(out.cfg.qMain, 2, 'main quality=high')
  assert.equal(out.cfg.tBeta, 0.99, 'beta tuning 覆盖生效')
  assert.notEqual(out.cfg.tMain, 0.99, 'main tuning 不被 beta 覆盖')
  assert.equal(out.cfg.vcBetaMain, 0, '非 main 不吃 main 私称')
  assert.equal(out.cfg.vcBetaOwn, 0.3, 'beta 本海私称生效')
  assert.equal(out.cfg.vcMain, 0.3, 'main 全局私称生效')
  assert.equal(out.moodTone.beta, -1, 'moodTone(beta) 读 beta 低情绪')
  assert.equal(out.moodTone.main, 1, 'moodTone(main) 读 main 开心')
  assert.equal(out.render.ok, false, '新根 memory_render 应明确 deprecated')
  assert.match(out.render.log, /deprecated/, 'render 明说 deprecated')
  assert.match(out.render.log, /memory_export/, 'render 给 memory_export 指引')
  assert.equal(out.render.desktop, false, 'render 不写桌面')
  assert.equal(out.render.oldTouch, false, 'render 不写旧根触屏版')

  process.stdout.write('__G15__' + JSON.stringify(out) + '\n')
}

if (CASE) {
  await childMain()
} else {
  test('G15 工具链按海：heart/checkVoice/tier/searchlog/tuning/list/render 不串海', () => {
    const r = runChildCase()
    assert.equal(r.addBetaMainName.mainSame, true)
    assert.equal(r.searchBeta.logSea, 'beta')
    assert.equal(r.searchBeta.logTier, 'low')
    assert.equal(r.searchMain.logTier, 'high')
    assert.equal(r.cfg.qBeta, 1)
    assert.equal(r.render.ok, false)
    assert.equal(r.render.desktop, false)
  })

  test('G15 静态接线：tools.js 不留无 sea 的 heart/quality/tuning/checkVoice/rerank/moodTone 调用；routes visitor 传 sea', () => {
    const tools = readFileSync(join(WORK, 'lib', 'tools.js'), 'utf8')
    const routes = readFileSync(join(WORK, 'lib', 'routes.js'), 'utf8')
    assert.equal(/checkVoice\(body\)/.test(tools), false, 'checkVoice 必须带 sea')
    assert.equal(/readHeart\(\)/.test(tools), false, 'readHeart 必须带 sea')
    assert.equal(/writeHeart\(h\)/.test(tools), false, 'writeHeart 必须带 sea')
    assert.equal(/qualityRank\(\)/.test(tools), false, 'qualityRank 必须带 sea')
    assert.equal(/qOn\('[a-z-]+'\)/.test(tools), false, 'qOn 必须带 sea')
    assert.equal(/tuning\(\)/.test(tools), false, 'tuning 必须带 sea')
    assert.equal(/rerank\(scored, query\)/.test(tools), false, 'rerank 必须带 sea')
    assert.equal(/moodTone\(\)/.test(tools), false, 'moodTone 必须带 sea')
    assert.match(tools, /rerank\(scored, query, sea\)/)
    assert.match(tools, /moodTone\(sea\)/)
    assert.match(tools, /checkVoice\(body, sea\)/)
    assert.equal(tools.includes('await copyDesktop()'), false, 'renderTool 不再拷桌面')
    assert.equal(tools.includes('.then(() => copyDesktop())'), false, 'memory_add 不再自动拷桌面')
    assert.match(routes, /visitorInject\(who, said, sea\)/)
    assert.match(routes, /const sea = entrySeaFor\(req\.url \|\| '\/'\)/)
    assert.match(routes, /\/consciousness\/visitor/)
  })
}
