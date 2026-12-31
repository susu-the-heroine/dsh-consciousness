/**
 * 路径与常量
 * ==========
 *
 * 原先这些都写在 index.js 开头。拆出来是因为：
 *   · 五个模块都要用 SEAS_DIR / HOME / ASSETS
 *   · 它们散在 5209 行的文件头，改一个路径要翻半天
 *
 * 注意 HERE 的语义：这里是插件的**根目录**（index.js 那一层），
 * 不是 lib/ 这一层。所以用 '..' 往上退一级。
 */
import { existsSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { resolveActiveRoot, homeFromEnv } from './fusion-root.js'

const LIB_DIR = dirname(fileURLToPath(import.meta.url))

/** 插件根目录（index.js 所在的那层） */
export const HERE = join(LIB_DIR, '..')

/** 用户主目录
 * 2026-11-20：原来优先读 USERPROFILE——那是 Windows 的变量。mac/Linux 上要是环境里碰巧留了一个
 * USERPROFILE，整个数据目录就指到别处去了，看起来就像「记忆全丢了」。
 * homedir() 在 Windows 上本来就返回 USERPROFILE，改用它，口径跟其他文件一致。
 */
/**
 * 2026-12-28 G12 P1-4：显式 root 隔离旧全局/旧根/日志/配置。
 * - 默认 live（无 CONSCIOUSNESS_HOME）：HOME = 真实用户主目录（行为不变）。
 * - HOME 已是临时目录且 root 在 HOME 下（含 HOME/.dsh/consciousness、HOME/newroot 等测试根）：HOME 保持该临时 HOME（旧测试/CLI 不变）。
 * - 任意外部 root（不在当前 HOME 下，如 C:\tmp\newroot）：旧全局/旧根/日志/配置全部落到 <root>/.dsh/...（HOME=root），绝不碰真实 HOME。
 * - `C2_LEGACY_HOME` 显式覆盖旧全局 HOME（任何模式都生效）。
 */
export function legacyHomeFor(env = process.env, info = null) {
  const override = String((env && env.C2_LEGACY_HOME) || '').trim()
  if (override) return resolve(override)
  const base = resolve(String(homeFromEnv(env)))
  const i = info || resolveActiveRoot(env)
  if (!i.explicit) return base
  const root = resolve(String(i.root || ''))
  const win = process.platform === 'win32'
  const same = win ? root.toLowerCase() === base.toLowerCase() : root === base
  const inside = win ? root.toLowerCase().startsWith(base.toLowerCase() + sep) : root.startsWith(base + sep)
  return (same || inside) ? base : root
}

/** 旧全局/旧根/日志/配置的挂载 HOME（显式外部 root 时 = root；默认/临时 HOME 时 = 原 HOME）。 */
const _initialRootInfo = resolveActiveRoot(process.env)
export const LEGACY_HOME = legacyHomeFor(process.env, _initialRootInfo)
export const HOME = LEGACY_HOME

/** 2026-12-28 H5：加载致命错误兜底文件；跟 paths.HOME（隔离 HOME / 显式 root 后）走，不直接 homedir。 */
export function loadErrorFilePath() {
  return join(HOME, '.dsh', 'consciousness-load-error.txt')
}

/** 写加载致命错误兜底文件；返回路径（写失败返回空串，不抛）。 */
export function writeLoadError(err) {
  try {
    const p = loadErrorFilePath()
    mkdirSync(dirname(p), { recursive: true })
    writeFileSync(p, new Date().toISOString() + '\n' + String((err && err.stack) || err) + '\n', 'utf8')
    return p
  } catch {
    return ''
  }
}

/** 用隔离后的 legacy home 修正 ROOT_INFO 里的旧根/旧胎/home（不改 root/seasDir/backupDir）。 */
export function patchRootInfo(info, legacyHome) {
  const base = resolve(String(legacyHome || homeFromEnv(process.env)))
  const legacyRoot = join(base, '.dsh', 'consciousness-seas')
  const legacyId = join(base, '.shitai')
  const sameHome = resolve(String(info.home || '')) === base
  const sameLegacy = resolve(String(info.legacyRoot || '')) === legacyRoot && resolve(String(info.legacyId || '')) === legacyId
  if (sameHome && sameLegacy) return info
  return {
    ...info,
    home: base,
    legacyRoot,
    legacyId,
    fallbackSeasDir: info.explicit ? '' : (info.usingNew ? legacyRoot : info.fallbackSeasDir),
  }
}

/** 插件自带的 assets */
export const ASSETS = join(HERE, 'assets')

/** 老环境可以用环境变量指过去，代码里不写死任何人的路径 */
export const LEGACY = String(process.env.CONSCIOUSNESS_ASSETS || '').trim()

/** 真正用的脚本目录：优先插件自带，其次环境变量 */
export const BASE = existsSync(join(ASSETS, 'add_memory.py')) ? ASSETS : LEGACY || ASSETS

/** 识海页面 */
export const HTML = join(BASE, '意识海.html')

/** 写入脚本 */
export const SCRIPT = join(BASE, 'add_memory.py')

/** 分词词典 */
export const DICT_PATH = join(ASSETS, '词典.txt')

/* ---------- 活动根（2026-12-28 统一） ----------
 * 老引擎（注入 / 写入 / 旧星图 / 检索）不再各自算根，统一由 resolveActiveRoot() 决定：
 *   · 显式 CONSCIOUSNESS_HOME → 永远用它（预览 / 沙箱 / 测试隔离）
 *   · 否则新根 ~/.dsh/consciousness 有数据 → 新根（迁移完成 / 建过白板）
 *   · 否则旧根 ~/.dsh/consciousness-seas + ~/.shitai 有数据 → 旧根（还没迁 / 迁移 deferred，不丢数据）
 *   · 两边都空 → 启动最早期先按旧根；autoBootstrap 建完白板后 refreshActiveRoot() 切新根
 * 下面这些是 ESM live binding（export let）：`import { SEAS_DIR }` 的模块在调用时自动读到刷新后的值。
 * 千万不要在模块顶层把 SEAS_DIR 抄进 const（会钉死在刷新前的值）——要用就在函数里现读。
 */
export let ROOT_INFO = patchRootInfo(_initialRootInfo, LEGACY_HOME)
export let ACTIVE_ROOT = ROOT_INFO.root
export let SEAS_DIR = ROOT_INFO.seasDir
export let BACKUP_DIR = ROOT_INFO.backupDir
/** 当前是否按新根布局读写：显式 env / 新根已有数据 / 建过白板后为 true；回退旧根时为 false。 */
export let USING_NEW_ROOT = ROOT_INFO.usingNew
/** 活动新根路径；回退旧根时为空串（老代码里 `if (root)` 的写法照旧成立）。 */
export let NEW_ROOT = ROOT_INFO.usingNew ? ROOT_INFO.root : ''
export let LEGACY_ROOT = ROOT_INFO.legacyRoot
export let LEGACY_ID = ROOT_INFO.legacyId
/** 活动根找不到某片海时可回退的另一个根（显式 env 的沙箱为空串，不回退）。 */
export let FALLBACK_SEAS_DIR = ROOT_INFO.fallbackSeasDir
export let ROOT_SOURCE = ROOT_INFO.source

/** 重新解析活动根。启动自迁移 / 建白板之后，以及换 HOME / env 的测试里调。返回新 ROOT_INFO。 */
export function refreshActiveRoot(env = process.env, opts = {}) {
  const info = patchRootInfo(resolveActiveRoot(env, opts), legacyHomeFor(env, resolveActiveRoot(env, opts)))
  ROOT_INFO = info
  ACTIVE_ROOT = info.root
  SEAS_DIR = info.seasDir
  BACKUP_DIR = info.backupDir
  USING_NEW_ROOT = info.usingNew
  NEW_ROOT = info.usingNew ? info.root : ''
  LEGACY_ROOT = info.legacyRoot
  LEGACY_ID = info.legacyId
  FALLBACK_SEAS_DIR = info.fallbackSeasDir
  ROOT_SOURCE = info.source
  return info
}

/** 当前活动根信息（不重新探测，只读上一次解析结果）。 */
export function activeRootInfo() {
  return ROOT_INFO
}

/** v0.4 新面板默认开；设 C2_FUSION_PANEL=0 关回旧行为（/consciousness 仍旧星图）。 */
export function fusionPanelEnabled(env = process.env) {
  return String(env.C2_FUSION_PANEL == null ? '' : env.C2_FUSION_PANEL).trim() !== '0'
}

/** 心脏状态（情绪、能量、疲惫） */
export const HEART_FILE = join(HOME, '.dsh', 'consciousness-heart.json')

/** 审计日志 */
export const AUDIT_FILE = join(HOME, '.dsh', 'consciousness-audit.log')
export const AUDIT_MAX_BYTES = 2 * 1024 * 1024

/** 档位配置 */
export const QUALITY_FILE = join(HOME, '.dsh', 'consciousness-quality.json')

/** 检索日志（append-only）。每次 memory_search 一行，标注再一行 */
export const SEARCH_LOG_FILE = join(HOME, '.dsh', 'consciousness-search-log.jsonl')
/** 拒答账本（2026-11-19）：每次说"没记过"记一行，按天统计用——用来抓误伤 */
export const REFUSAL_LOG_FILE = join(HOME, '.dsh', 'consciousness-refusal-log.jsonl')

/** 多角色配置 */
export const ROLES_FILE = join(HOME, '.dsh', 'consciousness-roles.json')

/** 识海之间的桥 */
export const SEA_LINKS = join(HOME, '.dsh', 'consciousness-links.json')

/** 向量查询服务 */
export const EMBED_URL = 'http://127.0.0.1:8931'

/** Python 候选路径
 *  顺序：环境变量 → DSH 自带运行时 → 老本机环境 → 系统 PATH
 *  DSH 装完就自带一个 python，不必让用户另装。两种布局都扫：
 *    <LOCALAPPDATA>\Programs\DeepSeek Harness\resources\runtime\<名字>\dependencies\python\python.exe
 *    ~\.dsh\dsh-runtimes\<名字>\dependencies\python\python.exe
 */
function scanRuntimePython() {
  const out = []
  const roots = []
  const la = process.env.LOCALAPPDATA || ''
  if (la) roots.push(join(la, 'Programs', 'DeepSeek Harness', 'resources', 'runtime'))
  roots.push(join(HOME, '.dsh', 'dsh-runtimes'))
  for (const root of roots) {
    try {
      if (!existsSync(root)) continue
      for (const d of readdirSync(root)) {
        // 2026-11-20：只认 python.exe——这是给 Windows 写的。装到 mac/Linux 上，
        // 这里一个都扫不到，就退回系统 PATH，等于「自带运行时白装了」。
        // 顺手把另外两个常见名字也扫一遍；Windows 上后两个不存在，只是多两次 exists。
        for (const c of [
          join(root, d, 'dependencies', 'python', 'python.exe'),
          join(root, d, 'python', 'python.exe'),
          join(root, d, 'dependencies', 'python', 'bin', 'python3'),
          join(root, d, 'python', 'bin', 'python3'),
        ]) {
          if (existsSync(c)) out.push(c)
        }
      }
    } catch {
      /* 忽略，继续找下一个根 */
    }
  }
  return out
}

export const PY_CANDIDATES = [
  process.env.MEMORY_PYTHON,
  ...scanRuntimePython(),
  // 2026-12-05：候选表里谁在前，pickPython 就返回谁（命令名不查存在）——
  // 原来 Windows 也先返回 python3，可 Windows 上通常只有 python，Python 那条路就白断。
  // 按平台排：Windows 先 python，别的先 python3。
  ...(process.platform === 'win32' ? ['python', 'python3'] : ['python3', 'python']),
].filter(Boolean)

/** 临时目录（备份时用） */
export const TMP_DIR = tmpdir()

/** 写入锁的存活时间 */
export const LOCK_TTL = 60 * 1000

/** 归档判据 */
export const ARCHIVE_DAYS = 120
export const ARCHIVE_IMP = 0.5
export const ARCHIVE_R = 0.18

/** 绝对路径 → file:// URL。2026-12-04：全仓原来有 13 处手拼 `'file:///' + p.replace(/\\/g,'/')`，
 *  Windows 盘符、空格、中文目录都会各栽一次。统一走这一处。 */
export const fileUrl = (p) => pathToFileURL(String(p)).href
