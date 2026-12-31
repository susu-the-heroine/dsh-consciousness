/**
 * 测试隔离 helper（2026-12-28 收尾 D1）
 *
 * 背景：DSH 会话里跑 `node --test tests/fusion-*.mjs` 曾把 fixture 海（alpha/beta/blank/fresh/
 * old-two/own/xiaohong）写进真实 live 根 ~/.dsh/consciousness/seas。根因有两层：
 *   1) lib/fusion-v04.js 的 buildData() 在显式传 root 时 proposalRoot 仍默认 resolveRoot()；
 *   2) 测试在 import lib 之后才设置临时 HOME，模块级 HOME/默认根缓存了真实路径。
 *
 * 用法：在测试文件最前面（lib import 之前）加一行
 *     import './helpers/test-isolation.mjs'
 * 本模块在 lib 之前求值：把 USERPROFILE/HOME/TMP/TEMP 指到临时目录，并清掉从 DSH 会话继承的
 * DSH_ / C2_ / CONSERVATION_ 等环境变量；默认根因此落在临时 HOME 下，不会再打到 live。
 * 已隔离的父进程 spawn 的子进程会继承 C2_TEST_ISOLATED=1，本模块不再二次改 env，保留父进程
 * 显式传入的临时 HOME/CONSCIOUSNESS_HOME；子进程 env 由 childEnv() 统一清继承 + 设临时根。
 *
 * 注意：本模块只清 CONSCIOUSNESS_HOME、不主动设它（默认根 = 临时 HOME/.dsh/consciousness）；
 * 需要显式沙箱根的子进程用 childEnv({ home, root }) 生成 env。
 */
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { homedir, tmpdir, userInfo } from 'node:os'
import { join, resolve } from 'node:path'

const ENV_CLEAR_RE = /^(DSH_|C2_|CONSERVATION_|CONSCIOUSNESS_|SHITAI_|FUSION_|FUSE_)/

/** 操作系统真实用户目录：不随 USERPROFILE/HOME 环境变量漂移（guard 判断 live 用）。 */
const SYSTEM_HOME = (() => {
  try { return userInfo().homedir || '' } catch { return '' }
})()

const CURRENT_HOME = process.platform === 'win32'
  ? (process.env.USERPROFILE || process.env.HOME || '')
  : (process.env.HOME || process.env.USERPROFILE || '')
const EXPLICIT_ROOT = String(process.env.CONSCIOUSNESS_HOME || '').trim()
const LIVE_DEFAULT_ROOT = SYSTEM_HOME ? resolve(join(SYSTEM_HOME, '.dsh', 'consciousness')) : ''
/** 显式 CONSCIOUSNESS_HOME 是临时沙箱根（不是真实 live 默认根）才保留；指向 live 的一律不认。 */
const EXPLICIT_IS_TEMP = !!EXPLICIT_ROOT && (!LIVE_DEFAULT_ROOT || resolve(EXPLICIT_ROOT).toLowerCase() !== LIVE_DEFAULT_ROOT.toLowerCase())

/**
 * 是否已经处在隔离环境里：
 *  - 父进程 helper 已经换过临时 HOME（USERPROFILE/HOME 与系统真实用户目录不同）；
 * 已隔离时不再二次改 env，保留父进程/测试显式传入的临时 HOME/CONSCIOUSNESS_HOME。
 */
const ALREADY_ISOLATED = (() => {
  if (process.env.C2_TEST_ISOLATED === '1') return true
  if (CURRENT_HOME && SYSTEM_HOME && resolve(CURRENT_HOME).toLowerCase() !== resolve(SYSTEM_HOME).toLowerCase()) return true
  return false
})()

/** 从 env 里移除所有继承自宿主的 DSH_ / C2_ / CONSERVATION_ 等开关（保留其它变量）。 */
export function cleanEnv(extra = {}) {
  const env = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (ENV_CLEAR_RE.test(k)) continue
    env[k] = v
  }
  env.C2_TEST_ISOLATED = '1'
  return { ...env, ...extra }
}

/**
 * 子进程 env：清掉继承的 DSH_ / C2_ / CONSERVATION_；USERPROFILE/HOME/TMP/TEMP 指到临时 HOME；
 * 传了 root 就显式设 CONSCIOUSNESS_HOME（临时根），否则不带 CONSCIOUSNESS_HOME（走默认根）。
 */
export function childEnv({ home, root = '', extra = {} } = {}) {
  const h = home || TEST_HOME
  try { mkdirSync(join(h, 'tmp'), { recursive: true }) } catch {}
  const env = cleanEnv({
    USERPROFILE: h,
    HOME: h,
    TMP: join(h, 'tmp'),
    TEMP: join(h, 'tmp'),
    ...extra,
  })
  if (root) env.CONSCIOUSNESS_HOME = root
  else delete env.CONSCIOUSNESS_HOME
  for (const k of ['C2_PROPOSAL_ROOT', 'C2_TURN_ROOT', 'C2_CURRENT_SEA', 'C2_SESSION_ID', 'DSH_SEA', 'DSH_SESSION_ID']) {
    if (!(k in extra)) delete env[k]
  }
  return env
}

/** 当前进程的临时 HOME（lib 的默认根 = <home>/.dsh/consciousness）与临时根。 */
export const TEST_HOME = (() => {
  if (ALREADY_ISOLATED) return CURRENT_HOME || homedir()
  for (const k of Object.keys(process.env)) {
    if (ENV_CLEAR_RE.test(k)) delete process.env[k]
  }
  const base = mkdtempSync(join(tmpdir(), 'c2-test-isolation-'))
  const home = join(base, 'home')
  try { mkdirSync(join(home, 'tmp'), { recursive: true }) } catch {}
  process.env.USERPROFILE = home
  process.env.HOME = home
  process.env.TMP = join(home, 'tmp')
  process.env.TEMP = join(home, 'tmp')
  process.env.C2_TEST_ISOLATED = '1'
  // 显式临时沙箱根保留；其余（含指向真实 live 的 CONSCIOUSNESS_HOME）一律不认。
  if (EXPLICIT_IS_TEMP) process.env.CONSCIOUSNESS_HOME = resolve(EXPLICIT_ROOT)
  // 退出时清掉临时 HOME；Windows 上偶发占用，失败不抛。
  process.once('exit', () => { try { rmSync(base, { recursive: true, force: true }) } catch {} })
  return home
})()

/** 临时默认根：<临时 HOME>/.dsh/consciousness。 */
export const TEST_ROOT = EXPLICIT_IS_TEMP ? resolve(EXPLICIT_ROOT) : join(TEST_HOME, '.dsh', 'consciousness')

/** 显式沙箱根（建在临时 HOME 下）；用于需要 CONSCIOUSNESS_HOME 的用例。 */
export function tempRoot(name = 'root') {
  return join(TEST_HOME, 'roots', String(name).replace(/[^a-zA-Z0-9_.-]/g, '_'))
}

/** 真实 live 根（只算路径，不读写）；C2_TEST_LIVE_ROOT 供 guard 脚本/子进程覆盖。 */
export function realLiveRoot() {
  return resolve(join(process.env.C2_TEST_LIVE_ROOT || SYSTEM_HOME || CURRENT_HOME || homedir(), '.dsh', 'consciousness'))
}

export default { cleanEnv, childEnv, TEST_HOME, TEST_ROOT, tempRoot, realLiveRoot }
