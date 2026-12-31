#!/usr/bin/env node
/**
 * 全量 fusion 测试 guard（2026-12-28 收尾 D1）
 *
 * 用途：跑 `node --test tests/fusion-*.mjs` 前后快照真实 live 根（~/.dsh/consciousness），
 * 证明测试套件没有向 live 写 fixture 海 / 新增海目录 / 改关键文件。
 *
 * 用法：
 *   node scripts/run-fusion-tests-guard.mjs
 *   node scripts/run-fusion-tests-guard.mjs --allow-seas main,promo-demo,sandbox-carry,演示沙箱
 *   node scripts/run-fusion-tests-guard.mjs --list          # 只打印当前快照
 *   node scripts/run-fusion-tests-guard.mjs --no-run        # 只做前后快照对比（不跑测试，验证脚本本身）
 *
 * 守卫口径：
 *   - live seas 顶层列表必须 == 允许的 4 个真海（默认 main / promo-demo / sandbox-carry / 演示沙箱）；
 *   - seas 下文件清单前后完全一致（不得多出/少掉文件）；
 *   - 关键文件哈希前后一致：seas/<海>/meta.json、identity/identity.json、identity/persona.json、
 *     data.json、pins.json；另加根级 pins.json、identity/identity.json；
 *   - state/identity-life 文件名清单前后一致（不得多出 alpha.jsonl 这类 fixture 状态文件）；
 *   - 任何 fixture 海名（alpha/beta/blank/fresh/old-two/own/xiaohong）出现在 seas 或 identity-life 即失败。
 *   运行时文件（raw/*.jsonl、audit*、ops/、ledger/、memory.db*、state 内容等）不比较内容，
 *   因为 live 插件本身会持续写；但 seas 下新增文件仍会被文件清单抓到。
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const WORK = fileURLToPath(new URL('..', import.meta.url))
const DEFAULT_ALLOW_SEAS = ['main', 'promo-demo', 'sandbox-carry', '演示沙箱']
const FIXTURE_NAMES = ['alpha', 'beta', 'blank', 'fresh', 'old-two', 'own', 'xiaohong']
const KEY_FILES = ['meta.json', 'identity/identity.json', 'identity/persona.json', 'data.json', 'pins.json']
const KEY_ROOT_FILES = ['pins.json', 'identity/identity.json']

function parseArgs(argv) {
  const out = { allow: DEFAULT_ALLOW_SEAS.slice(), list: false, noRun: false }
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--list') out.list = true
    else if (a === '--no-run') out.noRun = true
    else if (a === '--allow-seas') out.allow = String(argv[++i] || '').split(',').map((x) => x.trim()).filter(Boolean)
    else if (a.startsWith('--allow-seas=')) out.allow = a.slice('--allow-seas='.length).split(',').map((x) => x.trim()).filter(Boolean)
  }
  return out
}

function liveRoot() {
  const explicit = String(process.env.CONSCIOUSNESS_HOME || '').trim()
  return explicit ? resolve(explicit) : join(homedir(), '.dsh', 'consciousness')
}

function listDir(dir) {
  try { return readdirSync(dir, { withFileTypes: true }) } catch { return [] }
}

function walkFiles(dir, base = dir) {
  const out = []
  for (const e of listDir(dir)) {
    const p = join(dir, e.name)
    if (e.isDirectory()) out.push(...walkFiles(p, base))
    else out.push(relative(base, p).replace(/\\/g, '/'))
  }
  return out.sort()
}

function sha256(file) {
  try { return createHash('sha256').update(readFileSync(file)).digest('hex') } catch { return 'MISSING' }
}

function snapshot(root, allow) {
  const seasDir = join(root, 'seas')
  const lifeDir = join(root, 'state', 'identity-life')
  const seas = listDir(seasDir).map((e) => e.name).sort()
  const seaFiles = walkFiles(seasDir)
  const keyHashes = {}
  for (const sea of seas) {
    for (const rel of KEY_FILES) {
      const p = join(seasDir, sea, rel)
      if (existsSync(p)) keyHashes[`seas/${sea}/${rel}`] = sha256(p)
    }
  }
  for (const rel of KEY_ROOT_FILES) {
    const p = join(root, rel)
    if (existsSync(p)) keyHashes[rel] = sha256(p)
  }
  const lifeFiles = listDir(lifeDir).filter((e) => e.isFile()).map((e) => e.name).sort()
  const fixtureHits = []
  for (const sea of seas) if (FIXTURE_NAMES.includes(sea)) fixtureHits.push(`seas/${sea}`)
  for (const f of lifeFiles) {
    const sea = f.replace(/\.pending\.jsonl$/, '').replace(/\.jsonl$/, '')
    if (FIXTURE_NAMES.includes(sea)) fixtureHits.push(`state/identity-life/${f}`)
  }
  return {
    root, seas, seaFiles, keyHashes, lifeFiles, fixtureHits,
    allow, allowedOk: seas.length === allow.length && seas.every((s) => allow.includes(s)),
  }
}

function diffSnap(before, after) {
  const problems = []
  // 1) seas 顶层
  const addSeas = after.seas.filter((s) => !before.seas.includes(s))
  const delSeas = before.seas.filter((s) => !after.seas.includes(s))
  if (addSeas.length) problems.push(`live seas 新增：${addSeas.join(', ')}（测试写脏了 live 根）`)
  if (delSeas.length) problems.push(`live seas 消失：${delSeas.join(', ')}`)
  if (!after.allowedOk) {
    const extra = after.seas.filter((s) => !after.allow.includes(s))
    const missing = after.allow.filter((s) => !after.seas.includes(s))
    problems.push(`live seas 与允许清单不符：多出 [${extra.join(', ')}] 缺少 [${missing.join(', ')}]`)
  }
  // 2) seas 文件清单
  const addFiles = after.seaFiles.filter((f) => !before.seaFiles.includes(f))
  const delFiles = before.seaFiles.filter((f) => !after.seaFiles.includes(f))
  if (addFiles.length) problems.push(`seas 下新增文件：${addFiles.slice(0, 20).join(', ')}${addFiles.length > 20 ? ` …共 ${addFiles.length} 个` : ''}`)
  if (delFiles.length) problems.push(`seas 下删除文件：${delFiles.slice(0, 20).join(', ')}${delFiles.length > 20 ? ` …共 ${delFiles.length} 个` : ''}`)
  // 3) 关键文件哈希
  const changed = []
  for (const [k, h] of Object.entries(after.keyHashes)) if (before.keyHashes[k] !== h) changed.push(k + (k in before.keyHashes ? '' : '（新增）'))
  for (const k of Object.keys(before.keyHashes)) if (!(k in after.keyHashes)) changed.push(k + '（丢失）')
  if (changed.length) problems.push(`关键文件哈希变化：${changed.join(', ')}`)
  // 4) identity-life 文件名
  const addLife = after.lifeFiles.filter((f) => !before.lifeFiles.includes(f))
  const delLife = before.lifeFiles.filter((f) => !after.lifeFiles.includes(f))
  if (addLife.length) problems.push(`state/identity-life 新增：${addLife.join(', ')}`)
  if (delLife.length) problems.push(`state/identity-life 减少：${delLife.join(', ')}`)
  // 5) fixture 名
  if (after.fixtureHits.length) problems.push(`live 根里出现 fixture 海痕迹：${after.fixtureHits.join(', ')}`)
  return problems
}

function main() {
  const args = parseArgs(process.argv)
  const root = liveRoot()
  const before = snapshot(root, args.allow)
  console.log(`[guard] live 根：${root}`)
  console.log(`[guard] 跑前 seas：${before.seas.join(', ')}`)
  console.log(`[guard] 跑前 identity-life：${before.lifeFiles.join(', ') || '(空)'}`)
  if (args.list) return 0
  if (!before.allowedOk) {
    console.error(`[guard] 跑前 live seas 就不干净，拒绝开跑。多出：${before.seas.filter((s) => !before.allow.includes(s)).join(', ') || '(无)'}；缺少：${before.allow.filter((s) => !before.seas.includes(s)).join(', ') || '(无)'}`)
    console.error('[guard] 请先备份并清理多余测试海再运行（备份目录 ~/.dsh/consciousness-backups/）。')
    return 2
  }
  if (before.fixtureHits.length) {
    console.error(`[guard] 跑前 live 根已有 fixture 痕迹：${before.fixtureHits.join(', ')}；请先清理再跑。`)
    return 2
  }

  let testCode = 0
  if (!args.noRun) {
    const files = listDir(join(WORK, 'tests'))
      .filter((e) => e.isFile() && /^fusion-.*\.mjs$/.test(e.name))
      .map((e) => join('tests', e.name))
      .sort()
    const missingIso = files.filter((f) => {
      try { return !readFileSync(join(WORK, f), 'utf8').includes('helpers/test-isolation.mjs') } catch { return true }
    })
    if (missingIso.length) console.warn(`[guard] 注意：以下测试未 import 隔离 helper（确认其自带临时 HOME/根，否则可能写 live）：${missingIso.join(', ')}`)
    console.log(`[guard] 运行 ${files.length} 个 fusion 测试文件：node --test tests/fusion-*.mjs`)
    const t0 = Date.now()
    // T-P2-13：给测试子进程统一临时 HOME + 剥宿主 C2_/DSH_ 开关。guard 自身仍在真实 HOME 下快照 live 根；
    // 没自带 test-isolation 的老测试也只会在临时 HOME 里写，不再把链式审计行/状态写进 live（之前实测漏过 panel-card-action）。
    const _gHome = mkdtempSync(join(tmpdir(), 'fusion-guard-'))
    try { mkdirSync(join(_gHome, 'tmp'), { recursive: true }) } catch {}
    const _strip = /^(?:C2_|SHIHAI_|EVAL_|QA_|L1_|DSH_|BLIND_|HOLD_|FEEL_|MOOD_|CONSCIOUSNESS_|USERPROFILE|HOME|TMP|TEMP)$/i
    const _childEnv = { USERPROFILE: _gHome, HOME: _gHome, TMP: join(_gHome, 'tmp'), TEMP: join(_gHome, 'tmp'), C2_TEST_LIVE_ROOT: root }
    for (const [k, v] of Object.entries(process.env)) if (!_strip.test(k)) _childEnv[k] = v
    const r = spawnSync(process.execPath, ['--test', ...files], {
      cwd: WORK,
      env: _childEnv,
      encoding: 'utf8',
      timeout: 30 * 60 * 1000,
      windowsHide: true,
    })
    try { rmSync(_gHome, { recursive: true, force: true }) } catch {}
    testCode = r.status == null ? 1 : r.status
    const out = String(r.stdout || '')
    const err = String(r.stderr || '')
    const summary = out.split(/\r?\n/).filter((l) => /^# (tests|suites|pass|fail|cancelled|skipped|todo|duration_ms)\b/.test(l))
    console.log(summary.join('\n'))
    if (testCode !== 0) {
      console.error('[guard] 测试失败，输出尾部：')
      console.error((out + '\n' + err).split(/\r?\n/).slice(-120).join('\n'))
    }
    console.log(`[guard] 测试耗时 ${((Date.now() - t0) / 1000).toFixed(1)}s，exit=${testCode}`)
  } else {
    console.log('[guard] --no-run：跳过测试，只比快照')
  }

  const after = snapshot(root, args.allow)
  console.log(`[guard] 跑后 seas：${after.seas.join(', ')}`)
  console.log(`[guard] 跑后 identity-life：${after.lifeFiles.join(', ') || '(空)'}`)
  const problems = diffSnap(before, after)
  if (problems.length) {
    console.error('\n[guard] FAIL：live 根被测试写了：')
    for (const p of problems) console.error('  - ' + p)
    return 1
  }
  console.log('\n[guard] PASS：live seas 列表、文件清单、关键文件哈希、identity-life 清单前后一致；无 fixture 海痕迹。')
  return testCode
}

process.exitCode = main()
