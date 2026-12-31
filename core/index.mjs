/**
 * core/index.mjs —— 内核门面（第 1 步）
 *
 * 宿主从这里拿两样东西：
 *   listTools()      全量工具对象（23 个 memory_* + 8 个 shitai_*；MCP tools/list 与 HTTP 用这份）
 *   listModelTools() DSH 模型可见面（默认全量 31；C2_TOOL_SURFACE=core 可收窄到 6 个高频工具）
 *   callTool()       按名字调一个工具（MCP tools/call 与 HTTP 共用同一条路；全量可达）
 *   store            存储门面（core/store.mjs）
 *
 * 这里没有业务逻辑。工具对象直接从 lib/tools*.js 取，参数表、描述、
 * 执行函数都是原件——所以通用版不可能「少一个参数」或「换一种返回」。
 */
import * as store from './store.mjs'
import {
  addTool, listTool, searchTool, judgeTool, analogyTool, storyTool, sedimentTool,
  rhythmTool, traceTool, askTool, archiveTool, renderTool, countTool, dateTool,
  promiseTool, seaTool, synthTool, exportTool, importTool,
} from '../lib/tools.js'
import { confirmTool, doubtTool } from '../lib/tools-uncertain.js'
import { annotateTool } from '../lib/tools-evolve.js'
import { thinkTool } from '../lib/tools-think.js'
import { listFusionTools } from '../lib/fusion-tools.js'
import { auditToolAccess } from '../lib/access-audit.js'
import { selectSurfaceTools, toolSurfaceInfo } from '../lib/tool-surface.js'

const BASE_TOOLS = [
  addTool, listTool, searchTool, traceTool, countTool, exportTool, importTool,
  thinkTool, askTool, analogyTool, storyTool, synthTool, promiseTool, rhythmTool,
  sedimentTool, archiveTool, confirmTool, doubtTool, dateTool, annotateTool,
  judgeTool, renderTool, seaTool,
]
// 识海更新（0.8.0）：C2_KERNEL=shadow|on 时并入识胎 8 工具（23+8=31）；off 保持 23。
// 2026-12-28 全修：默认 on（不设时 31 个）；显式 off 才 23。
// 能力面 = 全量（MCP/HTTP/脚本用）；DSH 模型可见面默认收窄到 6 个高频工具（见 lib/tool-surface.js）。
const TOOLS = String(process.env.C2_KERNEL || 'on').toLowerCase() === 'off'
  ? BASE_TOOLS
  : [...BASE_TOOLS, ...listFusionTools()]

const BY_NAME = new Map(TOOLS.map((t) => [t.name, t]))

export function listTools() {
  return TOOLS
}

/** DSH 模型默认可见面：默认 6 个高频工具；C2_TOOL_SURFACE=full 时全量。 */
export function listModelTools(env = process.env) {
  return selectSurfaceTools(TOOLS, env).tools
}

/** 当前工具面摘要（审计/诊断用；不改变任何注册）。 */
export function modelToolSurface(env = process.env) {
  return toolSurfaceInfo(TOOLS, env)
}

export function getTool(name) {
  return BY_NAME.get(name) || null
}

/** 调一个工具；name 不存在时抛错，不静默返回空。 */
// 同一进程里的工具调用排队跑：DSH 那边本来就是一轮一个，串行；
// 通用版改用 HTTP/MCP 之后客户端可能并发打进来，抢文件锁会直接失败。
// 在门面这里排一下队，写入就不会因为抢锁丢掉。
let _chain = Promise.resolve()

export function callTool(name, args = {}) {
  const t0 = Date.now()
  let result
  let error = null
  const run = _chain.then(async () => {
    try {
      result = await _callToolOnce(name, args)
      return result
    } catch (e) {
      error = e
      throw e
    } finally {
      // T-P2-13：访问审计——独立服务/MCP 走这条口时，读类工具（list/story/trace/…）记谁/何时/哪片海/几张卡。
      try { auditToolAccess({ name, args, result, error, ms: Date.now() - t0, via: 'core' }) } catch {}
    }
  })
  _chain = run.then(() => undefined, () => undefined)
  return run
}

async function _callToolOnce(name, args = {}) {
  const tool = BY_NAME.get(name)
  if (!tool) throw new Error(`没有这个工具：${name}`)
  return tool.execute(args)
}

export { store }
export const TOOL_COUNT = TOOLS.length
