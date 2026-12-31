/**
 * core/schema.mjs —— 工具的 JSON Schema（第 1 步，给 MCP 与 HTTP 共用）
 *
 * 参数表不重写：直接读 lib/tools*.js 里每个工具的 parameters，转成
 * MCP 要的 inputSchema 形状。转错了两边一起错，转对了两边一起对——
 * 这就是「零分叉」在参数上的落点。
 *
 * 识海里 parameters 的写法是 { 字段名: '说明' } 或 { 字段名: {type, ...} }，
 * 两种都兼容：字符串当描述、对象原样保留，缺 type 的补 string。
 */
import { listTools } from './index.mjs'

function normalizeOne(name, spec) {
  if (typeof spec === 'string') return { type: 'string', description: spec }
  if (spec && typeof spec === 'object') {
    const out = { ...spec }
    if (!out.type) out.type = 'string'
    return out
  }
  return { type: 'string', description: '' }
}

/** 把 parameters 转成 { type:'object', properties, required } */
export function inputSchemaOf(tool) {
  const params = tool.parameters || {}
  // 2026-12-04 审计（**真 bug**）：`lib/tools*.js` 里的 `parameters` 本来就是一份完整的 JSON Schema
  // ——`{ type:'object', properties:{...}, required:[...] }`。这里却当成「字段名→说明」的扁平表去遍历，
  // 于是 23 个工具在 MCP/HTTP 上的参数表全变成：
  //   properties: { type:{description:'object'}, properties:{...}, required:{...}, additionalProperties:{...} }
  // 真正的参数被塞进一个叫 `properties` 的属性里，客户端看到的全是假的四个参数。先认成品、再走老扁平表。
  if (params && params.type === 'object' && params.properties && typeof params.properties === 'object') {
    const out = { type: 'object', properties: params.properties }
    if (Array.isArray(params.required) && params.required.length) out.required = params.required
    if (params.additionalProperties !== undefined) out.additionalProperties = params.additionalProperties
    return out
  }
  const properties = {}
  const required = []
  for (const [k, v] of Object.entries(params)) {
    properties[k] = normalizeOne(k, v)
    // 约定：描述里带「必填」或参数对象标 required 时才必填，其余都可选
    const isRequired =
      (v && typeof v === 'object' && v.required === true) ||
      (typeof v === 'string' && v.includes('必填'))
    if (isRequired) required.push(k)
  }
  return { type: 'object', properties, ...(required.length ? { required } : {}) }
}

/** MCP tools/list 的完整回应体 */
export function toolListPayload() {
  return listTools().map((t) => ({
    name: t.name.replace(/^memory_/, 'shihai_'),
    description: String(t.description || ''),
    inputSchema: inputSchemaOf(t),
    // 原名字留住，翻译回去用，不靠字符串猜
    _original: t.name,
  }))
}

/** shihai_x → memory_x */
export function toNativeName(name) {
  return String(name || '').replace(/^shihai_/, 'memory_')
}
