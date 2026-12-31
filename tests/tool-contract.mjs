#!/usr/bin/env node
/** 工具说明/参数和实际行为对得上的小检查。 */
import assert from 'node:assert/strict'
import { listTool, searchTool } from '../lib/tools.js'
import { CORE_TOOL_NAMES } from '../lib/tool-surface.js'
import { listTools, listModelTools } from '../core/index.mjs'

assert.ok(searchTool.parameters.properties.asOf, 'memory_search 的参数里没有 asOf')
assert.equal(searchTool.parameters.additionalProperties, false)
assert.ok(searchTool.description.includes('memory_list'), 'memory_search 说明没提 list')

assert.ok(listTool.description.includes('自动注入'), 'memory_list 说明没提每轮自动注入')
assert.ok(!listTool.description.includes('不会自己进上下文'), 'memory_list 还写着旧规则：识海不会自己进上下文')
assert.match(listTool.description, /主动查/)

// T-P2-12：工具面默认全量 31；C2_TOOL_SURFACE=core 收窄到 6；能力不砍。
const all = listTools()
assert.equal(all.filter((t) => t.name.startsWith('memory_')).length, 23, 'memory_* 应始终 23 个')
assert.equal(all.length, 23 + all.filter((t) => t.name.startsWith('shitai_')).length, '全量 = 23 memory_* + 识胎工具')
const def = listModelTools({})
assert.equal(def.length, all.length, '默认模型可见面 = 全量')
assert.deepEqual(listModelTools({ C2_TOOL_SURFACE: 'core' }).map((t) => t.name), [...CORE_TOOL_NAMES], 'core 模式 = 6 个核心工具')
assert.equal(listModelTools({ C2_TOOL_SURFACE: 'full' }).length, all.length, 'C2_TOOL_SURFACE=full 应等于全量')
for (const n of CORE_TOOL_NAMES) assert.ok(all.some((t) => t.name === n), `核心工具 ${n} 不在全量里`)

console.log(`PASS 工具契约：memory_search 暴露 asOf；memory_list 说明与自动注入一致；默认模型面 ${def.length} 个 / 全量 ${all.length} 个`)
