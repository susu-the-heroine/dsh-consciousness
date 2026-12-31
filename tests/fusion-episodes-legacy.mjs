/**
 * H13 P1-1/P1-5/P2：旧根 episodes 路径 + autoextract sea + sample 回填 + assistant 映射（2026-12-28）
 * ================================================================================================
 * 旧根/deferred 场景：不设 CONSCIOUSNESS_HOME，新根没有数据，旧根 ~/.dsh/consciousness-seas 有数据，
 * 旧胎 main 在 ~/.shitai；raw 写 <旧根>/<sea>/raw。验证：
 *  - tap 写 main → <旧根>/.shitai/episodes.jsonl（旧胎实际位置；不再写 <旧根>/identity），raw 在 <旧根>/main/raw；
 *  - 非 main 旧海：raw <旧根>/<sea>/raw，episodes <旧根>/<sea>/identity/episodes.jsonl；
 *  - sync-episodes 默认按 active root（旧根）扫 <旧根>/<sea>/raw（兼容新布局），不再只扫 <旧根>/seas/<sea>/raw；
 *  - --all 默认跳过 sample-*，--include-samples 才包含；
 *  - 实时 tap 认 assistant（与 CLI 统一）；memory 跳过；
 *  - auto-extract-skip/err 审计行带 sea（静态核对当前 autoextract.js）。
 * 全程临时 HOME；不写 live。
 */
if (!process.env.H13_CASE) await import('./helpers/test-isolation.mjs')
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const SELF = fileURLToPath(import.meta.url)
const WORK = fileURLToPath(new URL('..', import.meta.url))
const CASE = process.env.H13_CASE || ''

function runChild() {
  const base = mkdtempSync(join(tmpdir(), 'h13-legacy-'))
  const home = join(base, 'home')
  mkdirSync(home, { recursive: true })
  mkdirSync(join(base, 'tmp'), { recursive: true })
  const env = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(DSH_|C2_|CONSCIOUSNESS_|SHITAI_|FUSE_|H13_)/.test(k)) continue
    env[k] = v
  }
  Object.assign(env, {
    USERPROFILE: home, HOME: home, TMP: join(base, 'tmp'), TEMP: join(base, 'tmp'),
    H13_CASE: 'legacy', H13_TEMP_ROOT: base,
    C2_KERNEL: 'off', C2_NO_MONITOR: '1', C2_NO_WARM: '1', C2_NO_EMBED: '1',
  })
  try {
    const r = spawnSync(process.execPath, [SELF], { cwd: WORK, env, encoding: 'utf8', timeout: 90000 })
    const out = String(r.stdout || '') + '\n' + String(r.stderr || '')
    if (r.status !== 0) assert.fail(`H13 legacy 失败（status=${r.status}）：\n${out.slice(-2400)}`)
    const line = out.split(/\r?\n/).find((x) => x.startsWith('__H13__'))
    assert.ok(line, `H13 没输出结果：\n${out.slice(-1200)}`)
    return JSON.parse(line.slice('__H13__'.length))
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
}

async function childMain() {
  const base = String(process.env.H13_TEMP_ROOT || '')
  const home = String(process.env.USERPROFILE || process.env.HOME || '')
  const under = (p) => p && base && resolve(p).toLowerCase().startsWith(resolve(base).toLowerCase())
  if (!base || !home || process.env.CONSCIOUSNESS_HOME || !under(home) || !under(homedir())) {
    process.stderr.write('H13 隔离/旧根模式失败：必须是临时 HOME 且不设 CONSCIOUSNESS_HOME\n')
    process.exit(2)
  }
  const legacyRoot = join(home, '.dsh', 'consciousness-seas')
  const legacyId = join(home, '.shitai')
  const newRoot = join(home, '.dsh', 'consciousness')
  mkdirSync(join(legacyRoot, 'main', 'raw'), { recursive: true })
  mkdirSync(join(legacyRoot, 'beta', 'raw'), { recursive: true })
  mkdirSync(join(legacyRoot, 'sample-demo', 'raw'), { recursive: true })
  mkdirSync(legacyId, { recursive: true })
  const t0 = Date.now()
  const t2 = t0 - 86400000
  const read = (p) => { try { return readFileSync(p, 'utf8') } catch { return '' } }
  const rows = (p) => read(p).trim() ? read(p).trim().split(/\r?\n/).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean) : []
  const writeLines = (p, arr) => { mkdirSync(join(p, '..'), { recursive: true }); writeFileSync(p, arr.map((x) => JSON.stringify(x)).join('\n') + '\n', 'utf8') }

  const oldRow = {
    id: 'keep-old', ts: new Date(t2).toISOString(), session: '', role: 'user', text: '旧根旧句', raw: '旧根旧句',
    mood: null, intent: null, entities: [], aliases: [], supersedes: [], importance: 0, lastSeen: null, archived: false, replyTo: null, confidence: null,
  }
  writeLines(join(legacyId, 'episodes.jsonl'), [oldRow])

  const fr = await import('../lib/fusion-root.js')
  const { rawDir, rawFileFor, appendRaw } = await import('../lib/evidence.js')
  const tap = await import('../lib/episodes-tap.js')
  const active = fr.resolveActiveRoot(process.env)
  const out = { case: 'h13-legacy', active: { root: active.root, usingNew: active.usingNew, legacyRoot, legacyId } }
  out.paths = {
    rawDirMain: rawDir('main'), rawDirBeta: rawDir('beta'),
    epMain: tap.episodesPath('main'), epBeta: tap.episodesPath('beta'),
    rawCandsMain: tap.rawDirsFor('main'), rawCandsBeta: tap.rawDirsFor('beta', { root: legacyRoot }),
    newRootExists: existsSync(newRoot),
  }

  // 实时 tap：main user + assistant（旧 raw 口径）+ memory 跳过；beta 本海
  appendRaw('main', 'user', '旧根用户一句', t0, { sid: 'old-sess' })
  appendRaw('main', 'assistant', '旧根助手一句', t0 + 1000, { sid: 'old-sess' })
  appendRaw('main', 'memory', '旧根记忆不进流水', t0 + 2000)
  appendRaw('beta', 'user', '旧根乙海一句', t0 + 3000)
  const mainEp = rows(join(legacyId, 'episodes.jsonl'))
  const betaEp = rows(join(legacyRoot, 'beta', 'identity', 'episodes.jsonl'))
  const rawMainFile = rawFileFor('main', t0).path
  out.tap = {
    mainN: mainEp.length, mainRoles: mainEp.map((x) => x.role), mainTexts: mainEp.map((x) => x.text),
    oldKept: mainEp.some((x) => x.id === 'keep-old'),
    betaN: betaEp.length, betaTexts: betaEp.map((x) => x.text),
    rawMainHasAssistant: read(rawMainFile).includes('旧根助手一句'),
    rawDirCreated: existsSync(join(legacyRoot, 'main', 'raw')),
    wrongLegacyIdentity: existsSync(join(legacyRoot, 'identity', 'episodes.jsonl')),
    wrongOldSeasBeta: existsSync(join(legacyRoot, 'seas', 'beta', 'identity', 'episodes.jsonl')),
    newRootIdentity: existsSync(join(newRoot, 'identity', 'episodes.jsonl')),
  }

  // 回填素材：2026-12-27 旧根 raw（main / beta / sample-demo）
  writeLines(join(legacyRoot, 'main', 'raw', '2026-12-27.jsonl'), [
    { at: t2, who: 'user', text: '旧根旧句' },
    { at: t2 + 1000, who: 'user', text: '旧根待补用户' },
    { at: t2 + 2000, who: 'me', text: '旧根待补助手' },
    { at: t2 + 3000, who: 'memory', text: '旧根记忆跳过' },
    { at: t2 + 4000, who: 'user', text: '旧根待补用户' },
  ])
  writeLines(join(legacyRoot, 'beta', 'raw', '2026-12-27.jsonl'), [
    { at: t2 + 10000, who: 'user', text: '乙海待补' },
    { at: t2 + 11000, who: 'assistant', text: '乙海待补回' },
  ])
  writeLines(join(legacyRoot, 'sample-demo', 'raw', '2026-12-27.jsonl'), [
    { at: t2 + 20000, who: 'user', text: '示例一句' },
  ])

  const sync = join(WORK, 'scripts', 'sync-episodes.mjs')
  const runSync = (args) => {
    const r = spawnSync(process.execPath, [sync, ...args], { cwd: WORK, env: { ...process.env }, encoding: 'utf8', timeout: 60000 })
    if (r.status !== 0) throw new Error(`sync ${args.join(' ')} 失败：${String(r.stderr || r.stdout || '').slice(-1200)}`)
    return JSON.parse(String(r.stdout || ''))
  }
  const dry = runSync(['--all', '--json'])
  const dryMain = dry.perSea.find((x) => x.sea === 'main')
  const dryBeta = dry.perSea.find((x) => x.sea === 'beta')
  out.dry = {
    seas: dry.perSea.map((x) => x.sea), root: dry.root, wouldAdd: dry.wouldAdd,
    main: dryMain && { would: dryMain.wouldAdd, dup: dryMain.duplicates, skip: dryMain.skippedWho, file: dryMain.episodesFile },
    beta: dryBeta && { would: dryBeta.wouldAdd, file: dryBeta.episodesFile },
  }
  const drySamples = runSync(['--all', '--include-samples', '--json'])
  out.samples = { defaultSeas: dry.perSea.map((x) => x.sea), withSeas: drySamples.perSea.map((x) => x.sea), sampleWould: (drySamples.perSea.find((x) => x.sea === 'sample-demo') || {}).wouldAdd }
  const apply1 = runSync(['--all', '--apply', '--json'])
  const mainAfter = rows(join(legacyId, 'episodes.jsonl'))
  const betaAfter = rows(join(legacyRoot, 'beta', 'identity', 'episodes.jsonl'))
  const apply2 = runSync(['--all', '--apply', '--json'])
  const mainAfter2 = rows(join(legacyId, 'episodes.jsonl'))
  out.apply = {
    added: apply1.added, perSea: Object.fromEntries(apply1.perSea.map((x) => [x.sea, x.added])),
    mainN: mainAfter.length, betaN: betaAfter.length, mainNAfter2: mainAfter2.length,
    mainTexts: mainAfter.map((x) => x.text), keepOld: mainAfter.some((x) => x.id === 'keep-old'),
    betaTexts: betaAfter.map((x) => x.text), secondAdded: apply2.added,
  }
  const byRoot = runSync(['--root', legacyRoot, '--sea', 'main', '--json'])
  out.explicitRoot = { root: byRoot.root, wouldAdd: byRoot.wouldAdd, file: byRoot.perSea[0] && byRoot.perSea[0].episodesFile }
  const dry2 = runSync(['--all', '--json'])
  out.idem = { wouldAdd: dry2.wouldAdd }

  assert.equal(out.active.usingNew, false, '旧根模式 active 应是旧根')
  assert.equal(out.paths.rawDirMain, join(legacyRoot, 'main', 'raw'), 'rawDir(main) 走 SEAS_DIR=旧根')
  assert.equal(out.paths.epMain, join(legacyId, 'episodes.jsonl'), 'main tap 写旧胎 ~/.shitai')
  assert.equal(out.paths.epBeta, join(legacyRoot, 'beta', 'identity', 'episodes.jsonl'), 'beta tap 写旧海 identity')
  assert.ok(out.paths.rawCandsMain.includes(out.paths.rawDirMain), 'sync raw 候选包含 evidence.rawDir()')
  assert.equal(out.paths.newRootExists, false, '旧根 fixture 不应建新根')
  assert.equal(out.tap.mainN, 3, '旧行保留 + user + assistant；memory 跳过')
  assert.equal(out.tap.oldKept, true)
  assert.deepEqual(out.tap.mainRoles, ['user', 'user', 'assistant'])
  assert.equal(out.tap.betaN, 1, 'beta 旧海写本海 1 条')
  assert.equal(out.tap.wrongLegacyIdentity, false, '不再写 <旧根>/identity')
  assert.equal(out.tap.wrongOldSeasBeta, false, '不再写 <旧根>/seas/beta/identity')
  assert.equal(out.tap.newRootIdentity, false, '旧根模式不写新根')
  assert.equal(out.tap.rawMainHasAssistant, true, 'assistant raw 照写')
  assert.deepEqual(out.dry.seas, ['main', 'beta'], '--all 默认跳过 sample-*')
  assert.equal(out.samples.withSeas.includes('sample-demo'), true, '--include-samples 才包含示例海')
  assert.equal(out.samples.sampleWould, 1)
  assert.equal(out.dry.main.file, join(legacyId, 'episodes.jsonl'), 'sync main 目标=旧胎')
  assert.equal(out.dry.main.would, 2, 'main 补 user+assistant 两条')
  assert.equal(out.dry.main.dup, 4, '实时 user/assistant+旧句+重复用户句去重')
  assert.equal(out.dry.main.skip, 2, '两处 memory 跳过')
  assert.equal(out.dry.beta.would, 2, 'beta 补两条')
  assert.equal(out.dry.beta.file, join(legacyRoot, 'beta', 'identity', 'episodes.jsonl'))
  assert.equal(out.apply.added, 4, 'apply 补 main2+beta2')
  assert.equal(out.apply.mainN, 5, '旧行1 + tap2 + 回填2')
  assert.equal(out.apply.betaN, 3, 'tap1 + 回填2')
  assert.equal(out.apply.keepOld, true)
  assert.equal(out.apply.mainNAfter2, 5, '二次幂等')
  assert.equal(out.apply.secondAdded, 0)
  assert.equal(out.explicitRoot.file, join(legacyId, 'episodes.jsonl'), '--root 旧根也写旧胎')
  assert.equal(out.explicitRoot.wouldAdd, 0, '旧根显式 root 回填幂等')
  assert.equal(out.idem.wouldAdd, 0, '全量回填后无可补')

  process.stdout.write('__H13__' + JSON.stringify(out) + '\n')
}

if (CASE) {
  await childMain()
} else {
  test('H13 P1-1 旧根：raw/episodes 路径同源、按海、回填幂等、sample 跳过、assistant 映射', () => {
    const r = runChild()
    assert.equal(r.active.usingNew, false)
    assert.equal(r.paths.epMain, join(r.active.legacyId, 'episodes.jsonl'))
    assert.equal(r.apply.added, 4)
    assert.equal(r.apply.secondAdded, 0)
    assert.equal(r.samples.withSeas.includes('sample-demo'), true)
    assert.equal(r.samples.defaultSeas.includes('sample-demo'), false)
  })

  test('H13 P1-5/P2 静态：autoextract skip/err 审计带 sea；tap 认 assistant；CLI 兼容新旧 raw/sample', () => {
    const ae = readFileSync(join(WORK, 'lib', 'autoextract.js'), 'utf8')
    const ev = readFileSync(join(WORK, 'lib', 'evidence.js'), 'utf8')
    const tap = readFileSync(join(WORK, 'lib', 'episodes-tap.js'), 'utf8')
    const cli = readFileSync(join(WORK, 'scripts', 'sync-episodes.mjs'), 'utf8')
    // auto-extract-skip/err（含 llm-err）逐行核对带 sea
    const lines = ae.split(/\r?\n/).filter((l) => /audit\('auto-extract-(skip|err|llm-err)'/.test(l))
    assert.ok(lines.length >= 6, 'autoextract skip/err 审计行应 >=6，实得 ' + lines.length)
    for (const l of lines) assert.match(l, /sea:\s*String\(sea\)|sea:\s*sea\b/, '审计行缺 sea：' + l.trim().slice(0, 80))
    assert.match(ev, /w === 'user' \|\| w === 'me' \|\| w === 'assistant'/)
    assert.match(ev, /w === 'me' \|\| w === 'assistant' \? 'assistant'/)
    assert.match(tap, /LEGACY_ID/)
    assert.match(tap, /rawDirsFor/)
    assert.match(tap, /USING_NEW_ROOT/)
    assert.match(cli, /rawDirsFor\(sea, \{ root \}\)/)
    assert.match(cli, /--include-samples/)
    assert.match(cli, /resolveActiveRoot\(process\.env\)\.root/)
    assert.match(cli, /sample-/)
    assert.equal(cli.includes("layoutFor(root, sea).raw"), false, '不再只扫 <root>/seas/<sea>/raw')
  })
}
