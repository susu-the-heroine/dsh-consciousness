/**
 * 工具面（模型可见面）配置：只决定 DSH 默认给模型注册哪几个工具。
 *
 * 能力不砍：全部工具仍在 lib/tools*.js、core/index.mjs 的 listTools()、MCP 与 HTTP 接口里；
 * 本模块只影响 index.js 调 ctx.tools.register() 时注册哪些（DSH 模型能直接看到的那些）。
 *
 * 开关 C2_TOOL_SURFACE（不设 = full；2026-12-31 苏苏侠拍板默认改回全量）：
 *   core / 6 / high      收窄：6 个高频工具（CORE_TOOL_NAMES）
 *   full / all / on / default 默认：全部已注册工具（C2_KERNEL=on 时 31 个；off 时 23 个）
 *   memory_x,memory_y    自定义：6 个核心 + 指定高级工具（逗号/空格分隔）
 *   其它值                按 core 处理（不因为拼错把工具面放大）
 *
 * 默认 6 个来自近 10 天 312 个会话的 DSH 工具调用统计（memory_* 267 次）与默认注入提示：
 *   memory_add / memory_search / memory_list / memory_promise / memory_annotate / memory_doubt。
 * 其中 add/search/promise/annotate/doubt 是默认注入会点名让模型调的入口；list 是“翻一下记过什么”的入口。
 * 其余 25 个（trace/date/count/archive/export/import/识胎等）作为高级工具，按需用 full 或自定义打开。
 */

export const CORE_TOOL_NAMES = Object.freeze([
  'memory_add',
  'memory_search',
  'memory_list',
  'memory_promise',
  'memory_annotate',
  'memory_doubt',
])

const FULL_RE = /^(?:|full|all|on|complete|31|23|default)$/i
const CORE_RE = /^(?:core|high|freq|6)$/i
const TOOL_NAME_RE = /^(?:memory|shitai)_[a-z_]+$/

function parseRequested(env) {
  const raw = env && env.C2_TOOL_SURFACE != null ? String(env.C2_TOOL_SURFACE).trim() : ''
  return { raw, low: raw.toLowerCase() }
}

/** 解析开关；返回值只描述“想要什么”，不依赖当前有哪些工具。 */
export function toolSurfaceSpec(env = process.env) {
  const { raw, low } = parseRequested(env)
  if (CORE_RE.test(low)) return { mode: 'core', requested: raw, extras: [] }
  if (FULL_RE.test(low)) return { mode: 'full', requested: raw, extras: [] }
  const tokens = raw.split(/[,\s]+/).map((s) => s.trim()).filter(Boolean)
  if (tokens.length && tokens.every((t) => TOOL_NAME_RE.test(t))) {
    return { mode: 'custom', requested: raw, extras: tokens }
  }
  return { mode: 'core', requested: raw, extras: [] }
}

/**
 * 从全量工具里选出模型可见面。
 * @param {Array<{name:string}>} allTools 全量已注册工具（listTools()）
 * @param {object} env
 * @returns {{mode:'core'|'full'|'custom', tools:Array, extras:string[], missing:string[], requested:string}}
 */
export function selectSurfaceTools(allTools, env = process.env) {
  const all = Array.isArray(allTools) ? allTools.filter((t) => t && typeof t.name === 'string') : []
  const spec = toolSurfaceSpec(env)
  if (spec.mode === 'full') {
    return { mode: 'full', tools: all.slice(), extras: [], missing: [], requested: spec.requested }
  }
  const byName = new Map(all.map((t) => [t.name, t]))
  const wanted = []
  const seen = new Set()
  for (const n of [...CORE_TOOL_NAMES, ...spec.extras]) {
    if (seen.has(n)) continue
    seen.add(n)
    wanted.push(n)
  }
  const tools = []
  const missing = []
  for (const n of wanted) {
    const t = byName.get(n)
    if (t) tools.push(t)
    else if (spec.extras.includes(n)) missing.push(n)
  }
  // 核心工具若在当前全量里不存在（比如 C2_KERNEL=off 只影响 shitai_*，核心全是 memory_*），
  // 也如实记进 missing，别静默少注册。
  for (const n of CORE_TOOL_NAMES) {
    if (!byName.has(n) && !missing.includes(n)) missing.push(n)
  }
  return { mode: spec.mode, tools, extras: spec.extras.slice(), missing, requested: spec.requested }
}

/** 给审计/诊断用的一行摘要（不含工具对象）。 */
export function toolSurfaceInfo(allTools, env = process.env) {
  const sel = selectSurfaceTools(allTools, env)
  const full = Array.isArray(allTools) ? allTools.length : 0
  return {
    mode: sel.mode,
    requested: sel.requested,
    registered: sel.tools.length,
    total: full,
    extras: sel.extras,
    missing: sel.missing,
    core: CORE_TOOL_NAMES.slice(),
  }
}
