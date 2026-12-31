/**
 * H7 对话流水 tap + 回填 CLI（2026-12-28）
 * ========================================
 * 覆盖：
 *  - appendRaw(user/me) → identity/episodes.jsonl 增；who=memory 不写流水；
 *  - who user→user、me→assistant；id uuid、ts ISO、session 取 attribution.sid；旧 schema 字段齐；
 *  - 尾 N 条同 role + |Δt|<5s + 前 80 字相同 → 跳过；raw 仍照写；
 *  - 非 main 写 seas/<sea>/identity/episodes.jsonl，不串 main；
 *  - buildData / panelEpisodes 计数能看到新增；
 *  - scripts/sync-episodes.mjs：--all dry-run/apply、保旧行、全量去重、二次跑幂等、--since；
 *  - live 4 海不动（本测试全程临时 HOME+root；live 核对另做）。
 */
if (!process.env.H7_CASE) await import('./helpers/test-isolation.mjs')
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const SELF = fileURLToPath(import.meta.url)
const WORK = fileURLToPath(new URL('..', import.meta.url))
const CASE = process.env.H7_CASE || ''

function runChildCase() {
  const base = mkdtempSync(join(tmpdir(), 'h7-test-'))
  const home = join(base, 'home')
  const root = join(home, 'root')
  mkdirSync(home, { recursive: true })
  mkdirSync(join(base, 'tmp'), { recursive: true })
  mkdirSync(root, { recursive: true })
  const env = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(DSH_|C2_|CONSCIOUSNESS_|SHITAI_|FUSE_|H7_)/.test(k)) continue
    env[k] = v
  }
  Object.assign(env, {
    USERPROFILE: home, HOME: home, TMP: join(base, 'tmp'), TEMP: join(base, 'tmp'),
    CONSCIOUSNESS_HOME: root, H7_CASE: 'h7', H7_TEMP_ROOT: base,
    C2_KERNEL: 'off', C2_NO_MONITOR: '1', C2_NO_WARM: '1', C2_NO_EMBED: '1',
  })
  try {
    const r = spawnSync(process.execPath, [SELF], { cwd: WORK, env, encoding: 'utf8', timeout: 90000 })
    const out = String(r.stdout || '') + '\n' + String(r.stderr || '')
    if (r.status !== 0) assert.fail(`H7 case 失败（status=${r.status}）：\n${out.slice(-2400)}`)
    const line = out.split(/\r?\n/).find((x) => x.startsWith('__H7__'))
    assert.ok(line, `H7 没输出结果：\n${out.slice(-1200)}`)
    return JSON.parse(line.slice('__H7__'.length))
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
}

async function childMain() {
  const base = String(process.env.H7_TEMP_ROOT || '')
  const home = String(process.env.USERPROFILE || process.env.HOME || '')
  const root = String(process.env.CONSCIOUSNESS_HOME || '')
  const under = (p) => p && base && resolve(p).toLowerCase().startsWith(resolve(base).toLowerCase())
  if (!base || !home || !root || !under(home) || !under(root) || !under(homedir())) {
    process.stderr.write('H7 隔离失败：HOME/root 不在临时目录下，拒绝运行\n')
    process.exit(2)
  }
  const { ensureLayout, ensureSea, writeJsonAtomic } = await import('../lib/fusion-root.js')
  ensureLayout(root)
  ensureSea(root, 'main', { name: '主海' })
  ensureSea(root, 'beta', { name: '乙海' })
  ensureSea(root, 'gamma', { name: '伽海' })
  ensureSea(root, 'delta', { name: '丁海' })
  const { appendRaw } = await import('../lib/evidence.js')
  const tap = await import('../lib/episodes-tap.js')
  const { panelEpisodes } = await import('../lib/fusion-panel.js')
  const { buildData } = await import('../lib/fusion-v04.js')

  const read = (p) => { try { return readFileSync(p, 'utf8') } catch { return '' } }
  const rowsOf = (sea) => tap.readEpisodes(sea, { root })
  const t0 = Date.now()
  const out = { case: 'h7' }

  // 1) user/me 追加：raw + episodes 都写；session/role/schema
  const rawU = appendRaw('main', 'user', '主海用户第一句', t0, { sid: 'sess-main' })
  const rawM = appendRaw('main', 'me', '主海助手回一句', t0 + 1000, { sid: 'sess-main' })
  const ep1 = rowsOf('main')
  out.hook = {
    rawULine: rawU && rawU.line, rawMLine: rawM && rawM.line,
    n: ep1.length, roles: ep1.map((x) => x.role), texts: ep1.map((x) => x.text),
    session: ep1.map((x) => x.session), uuid: ep1.map((x) => /^[0-9a-f-]{36}$/i.test(String(x.id || ''))),
    iso: ep1.map((x) => /^\d{4}-\d{2}-\d{2}T/.test(String(x.ts || ''))),
    keys: ep1[0] ? Object.keys(ep1[0]) : [],
    rawField: ep1.map((x) => x.raw), file: tap.episodesPath('main', { root }),
  }
  // 2) memory 不写流水；raw 仍写
  const rawMem = appendRaw('main', 'memory', '记忆正文不进流水', t0 + 2000)
  out.memory = { rawLine: rawMem && rawMem.line, n: rowsOf('main').length, exists: existsSync(tap.episodesPath('main', { root })) }
  // 3) 去重：同 role、1s 后、同文本 → 跳过；raw 仍加；换文本则加
  const rawDup = appendRaw('main', 'user', '主海用户第一句', t0 + 3000)
  const rawNew = appendRaw('main', 'user', '主海用户第二句', t0 + 3200)
  const ep3 = rowsOf('main')
  out.dedupe = { rawDupLine: rawDup && rawDup.line, n: ep3.length, texts: ep3.map((x) => x.text), rawLines: read(join(root, 'seas', 'main', 'raw', rawU.file)).trim().split(/\r?\n/).length }

  // 4) 非 main 按海
  const rawB = appendRaw('beta', 'user', '乙海用户说一句', t0 + 5000, { sid: 'sess-beta' })
  const rawBM = appendRaw('beta', 'me', '乙海助手答一句', t0 + 6000, { sid: 'sess-beta' })
  out.beta = {
    n: rowsOf('beta').length, mainN: rowsOf('main').length,
    file: tap.episodesPath('beta', { root }), mainFile: tap.episodesPath('main', { root }),
    session: rowsOf('beta').map((x) => x.session), roles: rowsOf('beta').map((x) => x.role),
  }

  // 5) panel / buildData 计数
  const pe = panelEpisodes(root, { limit: 20, sea: 'main' })
  const peB = panelEpisodes(root, { limit: 20, sea: 'beta' })
  let bd = null
  try { bd = buildData({ root, sea: 'main' }) } catch (e) { bd = { error: String((e && e.message) || e) } }
  out.counts = {
    panelTotal: pe.total, panelUser: pe.counts && pe.counts.user, panelAssistant: pe.counts && pe.counts.assistant, betaTotal: peB.total,
    buildEpisodes: bd && bd.SHITAI && bd.SHITAI.counts ? bd.SHITAI.counts.episodes : (bd && bd.cards ? bd.cards.episodes : null),
    buildErr: bd && bd.error,
  }

  // 6) 回填 gamma：已有旧行（保留）+ raw 4 行（含 memory/重复）
  const gammaRawDir = join(root, 'seas', 'gamma', 'raw')
  mkdirSync(gammaRawDir, { recursive: true })
  const t2 = t0 - 3600000
  const rg = [
    { at: t2, who: 'user', text: '旧海第一句' },
    { at: t2 + 1000, who: 'me', text: '旧海回复' },
    { at: t2 + 2000, who: 'memory', text: '记忆跳过' },
    { at: t2 + 3000, who: 'user', text: '旧海第一句' },
  ]
  writeFileSync(join(gammaRawDir, '2026-12-28.jsonl'), rg.map((x) => JSON.stringify(x)).join('\n') + '\n', 'utf8')
  const oldRow = {
    id: 'keep-old', ts: new Date(t2).toISOString(), session: '', role: 'user', text: '旧海第一句', raw: '旧海第一句',
    mood: null, intent: null, entities: [], aliases: [], supersedes: [], importance: 0, lastSeen: null, archived: false, replyTo: null, confidence: null,
  }
  writeFileSync(join(root, 'seas', 'gamma', 'identity', 'episodes.jsonl'), JSON.stringify(oldRow) + '\n', 'utf8')

  // delta：给 --since 用
  const dRawDir = join(root, 'seas', 'delta', 'raw'); mkdirSync(dRawDir, { recursive: true })
  writeFileSync(join(dRawDir, '2026-12-28.jsonl'), [
    { at: t2, who: 'user', text: '丁海早一句' },
    { at: t2 + 10000, who: 'user', text: '丁海晚一句' },
  ].map((x) => JSON.stringify(x)).join('\n') + '\n', 'utf8')

  const syncScript = join(WORK, 'scripts', 'sync-episodes.mjs')
  const runSync = (args) => {
    const r = spawnSync(process.execPath, [syncScript, '--root', root, ...args], {
      cwd: WORK, env: { ...process.env }, encoding: 'utf8', timeout: 60000,
    })
    if (r.status !== 0) throw new Error(`sync-episodes ${args.join(' ')} 失败(${r.status})：${String(r.stderr || r.stdout || '').slice(-1200)}`)
    return JSON.parse(String(r.stdout || ''))
  }
  const dry1 = runSync(['--all', '--json'])
  const dryG = dry1.perSea.find((x) => x.sea === 'gamma')
  out.backfillDry = {
    ok: dry1.ok, dryRun: dry1.dryRun, wouldAdd: dry1.wouldAdd, added: dry1.added,
    perSea: Object.fromEntries(dry1.perSea.map((x) => [x.sea, { would: x.wouldAdd, dup: x.duplicates, skip: x.skippedWho }])),
    gammaWould: dryG && dryG.wouldAdd, gammaDup: dryG && dryG.duplicates, gammaSkipWho: dryG && dryG.skippedWho,
    gammaExistingBefore: dryG && dryG.existingBefore, gammaExistingAfter: dryG && dryG.existingAfter,
  }
  const since1 = runSync(['--sea', 'delta', '--since', String(t2 + 5000), '--json'])
  out.since = { rawLines: since1.rawLines, wouldAdd: since1.wouldAdd, deltaWould: (since1.perSea.find((x) => x.sea === 'delta') || {}).wouldAdd }
  const apply1 = runSync(['--all', '--apply', '--json'])
  const gRows1 = rowsOf('gamma')
  const apply2 = runSync(['--all', '--apply', '--json'])
  const gRows2 = rowsOf('gamma')
  out.backfillApply = {
    firstAdded: apply1.added, secondAdded: apply2.added,
    perSea: Object.fromEntries(apply1.perSea.map((x) => [x.sea, { added: x.added, would: x.wouldAdd, dup: x.duplicates }])),
    gammaN: gRows1.length, gammaNAfter2: gRows2.length,
    keepOld: gRows1.some((x) => x.id === 'keep-old'),
    roles: gRows1.map((x) => x.role), texts: gRows1.map((x) => x.text),
  }
  const dry2 = runSync(['--all', '--json'])
  out.backfillIdem = { dryWould: dry2.wouldAdd, gammaWould: (dry2.perSea.find((x) => x.sea === 'gamma') || {}).wouldAdd }

  // 7) appendEpisode 直查：memory 跳过、去重
  const sk1 = tap.appendEpisode('main', 'memory', '直调 memory 跳过', t0 + 9000, { root })
  const a1 = tap.appendEpisode('main', 'user', '直调同句', t0 + 10000, { root })
  const a2 = tap.appendEpisode('main', 'user', '直调同句', t0 + 11000, { root })
  out.direct = { memSkipped: !!sk1.skipped, firstOk: a1.ok && !a1.skipped, secondDup: !!(a2.skipped && a2.duplicate) }

  assert.equal(out.hook.n, 2, 'user/me 各一条')
  assert.deepEqual(out.hook.roles, ['user', 'assistant'], 'who 映射 user/assistant')
  assert.deepEqual(out.hook.session, ['sess-main', 'sess-main'], 'session 取 attribution.sid')
  assert.equal(out.hook.uuid.every(Boolean), true, 'id uuid')
  assert.equal(out.hook.iso.every(Boolean), true, 'ts ISO')
  for (const k of ['id', 'ts', 'session', 'role', 'text', 'raw', 'mood', 'intent', 'entities', 'aliases', 'supersedes', 'importance', 'lastSeen', 'archived']) {
    assert.ok(out.hook.keys.includes(k), '旧 schema 缺字段 ' + k)
  }
  assert.equal(out.hook.rawField[0], '主海用户第一句', 'raw 保原文')
  assert.equal(out.memory.n, 2, 'memory 不写流水')
  assert.equal(out.memory.rawLine > 0, true, 'memory raw 照写')
  assert.equal(out.dedupe.n, 3, '重复 5s 内同文本跳过；换文本才加')
  assert.equal(out.dedupe.rawLines, 5, 'raw 一行不少（user/me/memory/重复/新句）')
  assert.equal(out.beta.n, 2, 'beta 写本海两条')
  assert.equal(out.beta.mainN, 3, 'beta 不写 main')
  assert.ok(out.beta.file.toLowerCase().includes(join('seas', 'beta', 'identity', 'episodes.jsonl')), 'beta 路径按海')
  assert.equal(out.counts.panelTotal, 3, 'panel 计数看到 main 新增')
  assert.equal(out.counts.panelUser, 2); assert.equal(out.counts.panelAssistant, 1)
  assert.equal(out.counts.betaTotal, 2, 'panel beta 独立')
  assert.equal(out.counts.buildEpisodes, 3, 'buildData 计数看到 main 新增')
  assert.equal(out.backfillDry.ok, true); assert.equal(out.backfillDry.dryRun, true)
  assert.equal(out.backfillDry.gammaWould, 1, 'gamma 只补 1 条（回复）；旧行/重复/memory 不补')
  assert.equal(out.backfillDry.gammaDup, 2, 'gamma 两条重复用户句被去重')
  assert.equal(out.backfillDry.gammaSkipWho, 1, 'gamma memory 跳过')
  assert.equal(out.backfillDry.added, 0, 'dry-run 不写')
  assert.equal(out.backfillApply.firstAdded, 3, 'apply 新增 3（gamma 1 + delta 2）')
  assert.equal(out.backfillApply.secondAdded, 0, '二次 apply 幂等')
  assert.equal(out.backfillApply.gammaN, 2, 'gamma 旧行保留 + 1 新行')
  assert.equal(out.backfillApply.gammaNAfter2, 2, '二次后仍 2')
  assert.equal(out.backfillApply.keepOld, true, '旧行 id 保留')
  assert.deepEqual(out.backfillApply.roles, ['user', 'assistant'])
  assert.equal(out.backfillIdem.dryWould, 0, '回填后 dry-run 无可补')
  assert.equal(out.backfillIdem.gammaWould, 0)
  assert.equal(out.since.rawLines, 1, '--since 只扫 1 行')
  assert.equal(out.since.deltaWould, 1, '--since 后只补晚一句')
  assert.equal(out.direct.memSkipped, true, 'appendEpisode memory 跳过')
  assert.equal(out.direct.firstOk, true, 'appendEpisode 直调可写')
  assert.equal(out.direct.secondDup, true, 'appendEpisode 直调去重')

  process.stdout.write('__H7__' + JSON.stringify(out) + '\n')
}

if (CASE) {
  await childMain()
} else {
  test('H7 episodes tap：appendRaw→episodes、memory 跳过、去重、按海、panel/buildData 计数、回填幂等', () => {
    const r = runChildCase()
    assert.equal(r.hook.n, 2)
    assert.equal(r.beta.mainN, 3)
    assert.equal(r.backfillApply.firstAdded, 3)
    assert.equal(r.backfillApply.secondAdded, 0)
    assert.equal(r.backfillIdem.dryWould, 0)
  })

  test('H7 静态：appendRaw 只在 raw 成功后挂 episodes（user/me/assistant），memory 不写；episodes-tap/CLI 在', () => {
    const ev = readFileSync(join(WORK, 'lib', 'evidence.js'), 'utf8')
    const tapSrc = readFileSync(join(WORK, 'lib', 'episodes-tap.js'), 'utf8')
    const cli = readFileSync(join(WORK, 'scripts', 'sync-episodes.mjs'), 'utf8')
    assert.match(ev, /import \{ appendEpisode \} from '\.\/episodes-tap\.js'/)
    assert.match(ev, /appendFileSync\(f\.path, rec/)
    assert.match(ev, /if \(w === 'user' \|\| w === 'me' \|\| w === 'assistant'\)/)
    assert.ok(ev.indexOf('appendFileSync(f.path, rec') < ev.indexOf('appendEpisode(sea, w, s, now'), '必须先写 raw 再写流水')
    assert.match(tapSrc, /export function appendEpisode/)
    assert.match(tapSrc, /DEDUPE_TAIL = 30/)
    assert.match(tapSrc, /DEDUPE_WINDOW_MS = 5000/)
    assert.match(tapSrc, /roleOfWho/)
    assert.match(cli, /--apply/)
    assert.match(cli, /--dry-run/)
    assert.match(cli, /--all/)
    assert.match(cli, /--since/)
    assert.match(cli, /--json/)
    assert.match(cli, /findDuplicate\(rows, ep\.role, r\.at, ep\.text, \{ tail: rows\.length \}\)/)
  })
}
