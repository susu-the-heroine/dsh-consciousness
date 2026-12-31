#!/usr/bin/env node
/**
 * G12 P1-4 路径隔离测试（2026-12-28）
 * =====================================
 * 真 HOME 只用临时目录模拟；断言：
 *   1) 外部 root（不在模拟 HOME 下）→ 旧全局/旧根/日志/配置全部落 <root>/.dsh/...，模拟 HOME 逐文件哈希不变；
 *   2) C2_LEGACY_HOME 显式覆盖（旧 HOME 仍不动）；
 *   3) HOME=临时 且 root=HOME/.dsh/consciousness → 旧行为不变（落临时 HOME）；
 *   4) HOME=临时 且 root=HOME/newroot（HOME 下）→ 旧行为不变（落临时 HOME）；
 *   5) 无显式 root 默认形状不变。
 * 写法：每个模式一个子进程（env 在 import 前设好）。绝不读写真实 HOME；跑完核对 live 哈希在 guard 里另做。
 * 跑法：node tests/paths-isolation.mjs
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(HERE, '..')
const LIB = join(REPO, 'lib')
const homes = []

function inventory(root) {
  const out = {}
  const walk = (d) => { let es = []; try { es = readdirSync(d, { withFileTypes: true }) } catch { return } for (const e of es) { const p = join(d, e.name); if (e.isDirectory()) walk(p); else { try { out[relative(root, p).replace(/\\/g, '/')] = createHash('sha256').update(readFileSync(p)).digest('hex') } catch {} } } }
  if (existsSync(root)) walk(root)
  return out
}
function seedHome(h) {
  for (const [n, v] of [
    ['heart', JSON.stringify({ mood: 'old-heart', sentinel: 'REAL-HOME' })],
    ['quality', JSON.stringify({ quality: 'low', sentinel: 'REAL-HOME' })],
    ['selfmode', JSON.stringify({ level: 'low', sentinel: 'REAL-HOME' })],
    ['audit', '{"k":"old-audit","sentinel":"REAL-HOME"}\n'],
    ['selfmind', JSON.stringify({ thoughts: [], sentinel: 'REAL-HOME' })],
  ]) writeFileSync(join(h, '.dsh', n === 'heart' ? 'consciousness-heart.json' : n === 'quality' ? 'consciousness-quality.json' : n === 'selfmode' ? 'consciousness-selfmode.json' : n === 'audit' ? 'consciousness-audit.log' : 'consciousness-self.json'), v)
  writeFileSync(join(h, '.dsh', 'sentinel-keep.txt'), 'keep\n')
}
const CHILD = `
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
const lib = process.env.G12_LIB
const u = (f) => pathToFileURL(join(lib, f)).href
const root = process.env.CONSCIOUSNESS_HOME || ''
try {
  const P = await import(u('paths.js'))
  const HF = await import(u('fusion-heart.js'))
  const Q = await import(u('quality.js'))
  const SM = await import(u('selfmode.js'))
  const LG = await import(u('log.js'))
  const SELF = await import(u('selfmind.js'))
  const out = {
    HOME: P.HOME, LEGACY_HOME: P.LEGACY_HOME, LEGACY_ROOT: P.LEGACY_ROOT, LEGACY_ID: P.LEGACY_ID,
    HEART_FILE: P.HEART_FILE, AUDIT_FILE: P.AUDIT_FILE, QUALITY_FILE: P.QUALITY_FILE,
    SEARCH_LOG_FILE: P.SEARCH_LOG_FILE, REFUSAL_LOG_FILE: P.REFUSAL_LOG_FILE, ROLES_FILE: P.ROLES_FILE, SEA_LINKS: P.SEA_LINKS,
    ACTIVE_ROOT: P.ACTIVE_ROOT, USING_NEW_ROOT: P.USING_NEW_ROOT, ROOT_SOURCE: P.ROOT_SOURCE,
    self_path: SELF.selfPath('main'), mode_path: SM.modePath(null),
  }
  out.w_heart = HF.writeSeaHeart(root || P.ACTIVE_ROOT, 'main', { mood: 'calm', probe: 'G12' })
  out.w_quality = Q.setQuality('max')
  out.w_selfmode = SM.writeMode({ level: 'high' }, null)
  out.w_audit = (LG.audit('g12-probe', { probe: true }), true)
  out.w_self = SELF.writeSelf({ thoughts: [], probe: 'G12' }, 'main')
  process.stdout.write('__G12__' + JSON.stringify(out) + '\\n')
} catch (e) { process.stdout.write('__G12ERR__' + String((e && e.stack) || e) + '\\n'); process.exit(1) }
`
function runChild(env) {
  const base = {}
  for (const [k, v] of Object.entries(process.env)) if (!/^(G12_|HOME|USERPROFILE|CONSCIOUSNESS_|C2_|DSH_|APPDATA|LOCALAPPDATA)/.test(k)) base[k] = v
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', CHILD], {
    env: { ...base, G12_LIB: LIB, TMP: join(env.USERPROFILE, 'tmp'), TEMP: join(env.USERPROFILE, 'tmp'), ...env },
    encoding: 'utf8', timeout: 120000, windowsHide: true, maxBuffer: 8 * 1024 * 1024,
  })
  const line = String(r.stdout || '').split(/\r?\n/).filter((x) => x.startsWith('__G12__')).pop()
  let j = null
  try { j = JSON.parse(String(line || '').slice('__G12__'.length)) } catch {}
  return { code: r.status, json: j, stderr: String(r.stderr || '').slice(-400), stdout: String(r.stdout || '').slice(-400) }
}
function under(p, root) { const rp = resolve(p); const rr = resolve(root); return rp === rr || rp.startsWith(rr + (process.platform === 'win32' ? '\\' : '/')) }

async function main() {
  let passed = 0
  const ok = (m) => { passed++; console.log('ok ' + passed + ' - ' + m) }

  // 1) 外部 root：模拟真实 HOME 不动，全部落 <root>/.dsh/...
  {
    const base = mkdtempSync(join(tmpdir(), 'g12-ext-')); homes.push(base)
    const simHome = join(base, 'realhome'); const extRoot = join(base, 'external-root')
    mkdirSync(join(simHome, '.dsh'), { recursive: true }); mkdirSync(extRoot, { recursive: true })
    seedHome(simHome)
    // 把模拟真实 HOME 置为只读近似：哈希+文件清单足够抓「被写就变」；再放 sentinel 文件。
    const invBefore = inventory(simHome)
    const r = runChild({ HOME: simHome, USERPROFILE: simHome, CONSCIOUSNESS_HOME: extRoot })
    assert.equal(r.code, 0, '子进程失败：' + (r.json ? '' : (r.stderr || r.stdout)))
    const j = r.json
    const exp = (n) => join(extRoot, '.dsh', n)
    assert.equal(j.HOME, extRoot, '外部 root 时 HOME 应指到 root（旧全局落 root/.dsh）')
    assert.equal(j.HEART_FILE, exp('consciousness-heart.json'))
    assert.equal(j.AUDIT_FILE, exp('consciousness-audit.log'))
    assert.equal(j.QUALITY_FILE, exp('consciousness-quality.json'))
    assert.equal(j.SEARCH_LOG_FILE, exp('consciousness-search-log.jsonl'))
    assert.equal(j.REFUSAL_LOG_FILE, exp('consciousness-refusal-log.jsonl'))
    assert.equal(j.ROLES_FILE, exp('consciousness-roles.json'))
    assert.equal(j.SEA_LINKS, exp('consciousness-links.json'))
    assert.equal(j.LEGACY_ROOT, join(extRoot, '.dsh', 'consciousness-seas'), '旧根应落 root/.dsh/consciousness-seas')
    assert.equal(j.LEGACY_ID, join(extRoot, '.shitai'), '旧胎应落 root/.shitai')
    assert.equal(j.self_path, exp('consciousness-self.json'))
    assert.equal(j.mode_path, exp('consciousness-selfmode.json'))
    for (const f of ['consciousness-heart.json', 'consciousness-quality.json', 'consciousness-selfmode.json', 'consciousness-audit.log', 'consciousness-self.json']) {
      assert.equal(existsSync(exp(f)), true, '应写到 root 下：' + f)
      assert.equal(under(exp(f), extRoot), true)
    }
    assert.equal(readFileSync(exp('consciousness-heart.json'), 'utf8').includes('G12'), true, 'heart 内容来自本次探针')
    assert.equal(JSON.parse(readFileSync(exp('consciousness-quality.json'), 'utf8')).quality, 'max', 'quality 写到 root')
    assert.equal(JSON.parse(readFileSync(exp('consciousness-selfmode.json'), 'utf8')).level, 'high', 'selfmode 写到 root')
    assert.equal(readFileSync(exp('consciousness-audit.log'), 'utf8').includes('g12-probe'), true, 'audit 写到 root')
    assert.equal(readFileSync(j.self_path, 'utf8').includes('G12'), true, 'self 写到 root')
    const invAfter = inventory(simHome)
    assert.deepEqual(invAfter, invBefore, '模拟真实 HOME 必须逐文件哈希不变（heart/quality/selfmode/audit/self/其它都不能变）')
    assert.equal(existsSync(join(extRoot, 'newroot')), false)
    ok('外部 root：heart/quality/selfmode/self/audit/旧根/旧胎/日志全落 <root>/.dsh（或 <root>/.shitai），模拟真实 HOME 哈希不变')
  }

  // 2) C2_LEGACY_HOME 显式覆盖
  {
    const base = mkdtempSync(join(tmpdir(), 'g12-legacy-')); homes.push(base)
    const simHome = join(base, 'realhome'); const extRoot = join(base, 'root2'); const legacyDir = join(base, 'legacy-home')
    mkdirSync(join(simHome, '.dsh'), { recursive: true }); mkdirSync(extRoot, { recursive: true }); mkdirSync(join(legacyDir, '.dsh'), { recursive: true })
    seedHome(simHome)
    const invBefore = inventory(simHome)
    const r = runChild({ HOME: simHome, USERPROFILE: simHome, CONSCIOUSNESS_HOME: extRoot, C2_LEGACY_HOME: legacyDir })
    assert.equal(r.code, 0, '子进程失败：' + r.stderr)
    const j = r.json
    assert.equal(j.HOME, legacyDir, 'C2_LEGACY_HOME 覆盖旧全局 HOME')
    assert.equal(j.HEART_FILE, join(legacyDir, '.dsh', 'consciousness-heart.json'))
    assert.equal(j.LEGACY_ROOT, join(legacyDir, '.dsh', 'consciousness-seas'))
    assert.equal(j.LEGACY_ID, join(legacyDir, '.shitai'))
    for (const f of ['consciousness-heart.json', 'consciousness-quality.json', 'consciousness-selfmode.json', 'consciousness-audit.log', 'consciousness-self.json']) assert.equal(existsSync(join(legacyDir, '.dsh', f)), true, '覆盖 HOME 下应有：' + f)
    assert.deepEqual(inventory(simHome), invBefore, 'C2_LEGACY_HOME 下模拟真实 HOME 也不能变')
    assert.equal(existsSync(join(extRoot, '.dsh')), false, 'root 下不应再建 .dsh（旧全局已被 C2_LEGACY_HOME 接管）')
    ok('C2_LEGACY_HOME 显式覆盖：旧全局落覆盖目录，模拟真实 HOME 不动、root 下不建 .dsh')
  }

  // 3) HOME=临时 且 root=HOME/.dsh/consciousness → 旧行为不变（落临时 HOME）
  {
    const base = mkdtempSync(join(tmpdir(), 'g12-tempdefault-')); homes.push(base)
    const tempHome = join(base, 'home'); const defRoot = join(tempHome, '.dsh', 'consciousness')
    mkdirSync(join(tempHome, '.dsh'), { recursive: true }); mkdirSync(defRoot, { recursive: true })
    seedHome(tempHome)
    const r = runChild({ HOME: tempHome, USERPROFILE: tempHome, CONSCIOUSNESS_HOME: defRoot })
    assert.equal(r.code, 0, '子进程失败：' + r.stderr)
    const j = r.json
    assert.equal(j.HOME, tempHome, '默认 root 下 HOME 保持原 HOME')
    assert.equal(j.HEART_FILE, join(tempHome, '.dsh', 'consciousness-heart.json'), 'heart 仍落 HOME/.dsh（旧形状）')
    assert.equal(j.LEGACY_ROOT, join(tempHome, '.dsh', 'consciousness-seas'))
    assert.equal(j.LEGACY_ID, join(tempHome, '.shitai'))
    for (const f of ['consciousness-heart.json', 'consciousness-quality.json', 'consciousness-selfmode.json', 'consciousness-audit.log', 'consciousness-self.json']) assert.equal(existsSync(join(tempHome, '.dsh', f)), true)
    ok('HOME=临时 且 root=HOME/.dsh/consciousness：旧全局落临时 HOME/.dsh，形状不变')
  }

  // 4) HOME=临时 且 root=HOME/newroot（HOME 下）→ 旧行为不变（现有 tool-sea 等测试根）
  {
    const base = mkdtempSync(join(tmpdir(), 'g12-tempunder-')); homes.push(base)
    const tempHome = join(base, 'home'); const rootUnder = join(tempHome, 'newroot')
    mkdirSync(join(tempHome, '.dsh'), { recursive: true }); mkdirSync(rootUnder, { recursive: true })
    const r = runChild({ HOME: tempHome, USERPROFILE: tempHome, CONSCIOUSNESS_HOME: rootUnder })
    assert.equal(r.code, 0, '子进程失败：' + r.stderr)
    assert.equal(r.json.HOME, tempHome, 'HOME 下的显式 root 仍用临时 HOME 作旧全局（旧测试形状不变）')
    assert.equal(r.json.LEGACY_ROOT, join(tempHome, '.dsh', 'consciousness-seas'))
    assert.equal(existsSync(join(tempHome, '.dsh', 'consciousness-heart.json')), true)
    ok('HOME=临时 且 root=HOME/newroot（HOME 下）：仍落临时 HOME/.dsh（旧 CLI/测试不变）')
  }

  // 5) 无显式 root 默认形状（HOME=临时）
  {
    const base = mkdtempSync(join(tmpdir(), 'g12-default-')); homes.push(base)
    const tempHome = join(base, 'home'); mkdirSync(join(tempHome, '.dsh'), { recursive: true })
    const r = runChild({ HOME: tempHome, USERPROFILE: tempHome })
    assert.equal(r.code, 0, '子进程失败：' + r.stderr)
    const j = r.json
    assert.equal(j.HOME, tempHome)
    assert.equal(j.LEGACY_ROOT, join(tempHome, '.dsh', 'consciousness-seas'))
    assert.equal(j.HEART_FILE, join(tempHome, '.dsh', 'consciousness-heart.json'))
    ok('无显式 root（默认 live 形状）：HOME/HEART_FILE/旧根不变')
  }

  console.log(`\n全部通过：${passed} 项`)
}
let failed = false
try { await main() } catch (e) { failed = true; console.error('\n测试失败：', e && e.stack ? e.stack : e) } finally { for (const h of homes) { try { rmSync(h, { recursive: true, force: true }) } catch {} } }
process.exitCode = failed ? 1 : 0
