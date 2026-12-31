#!/usr/bin/env node
/**
 * T-P2-12 工具面收窄：默认全量 31（2026-12-31 苏苏侠拍板改回全量）；C2_TOOL_SURFACE=core 可收窄到 6 个高频；能力不砍；可配置。
 *
 * 验的是「模型可见面」：DSH 注册用 listModelTools()；MCP/HTTP/全量能力仍是 listTools() 的 31 个。
 * 选择错误率没有真人实验，这里只量工具面本身（6 vs 31 的 schema 字符数），不当人评结论。
 */
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { CORE_TOOL_NAMES, toolSurfaceSpec, selectSurfaceTools, toolSurfaceInfo } from '../lib/tool-surface.js'

// 1) 纯函数：默认全量、core 收窄 6、full 全开、自定义核心+指定、拼错不放大。
assert.equal(CORE_TOOL_NAMES.length, 6, '核心工具应为 6 个')
assert.equal(new Set(CORE_TOOL_NAMES).size, 6, '核心工具名不应重复')
assert.deepEqual(toolSurfaceSpec({}).mode, 'full')
assert.deepEqual(toolSurfaceSpec({ C2_TOOL_SURFACE: 'core' }).mode, 'core')
assert.deepEqual(toolSurfaceSpec({ C2_TOOL_SURFACE: 'default' }).mode, 'full')
assert.equal(toolSurfaceSpec({ C2_TOOL_SURFACE: 'full' }).mode, 'full')
assert.equal(toolSurfaceSpec({ C2_TOOL_SURFACE: 'all' }).mode, 'full')
assert.equal(toolSurfaceSpec({ C2_TOOL_SURFACE: 'memory_trace,memory_date' }).mode, 'custom')
assert.equal(toolSurfaceSpec({ C2_TOOL_SURFACE: 'fulll' }).mode, 'core', '拼错不能静默放大')
assert.equal(toolSurfaceSpec({ C2_TOOL_SURFACE: 'full' }).mode, 'full')

const fakeAll = [...CORE_TOOL_NAMES, 'memory_trace', 'memory_date', 'memory_export', 'shitai_status'].map((name) => ({ name }))
const coreSel = selectSurfaceTools(fakeAll, { C2_TOOL_SURFACE: 'core' })
assert.equal(coreSel.tools.length, 6)
assert.deepEqual(coreSel.tools.map((t) => t.name), [...CORE_TOOL_NAMES])
assert.equal(selectSurfaceTools(fakeAll, {}).tools.length, fakeAll.length, '默认应全量')
assert.equal(selectSurfaceTools(fakeAll, { C2_TOOL_SURFACE: 'full' }).tools.length, fakeAll.length)
const customSel = selectSurfaceTools(fakeAll, { C2_TOOL_SURFACE: 'memory_trace,memory_export' })
assert.deepEqual(customSel.tools.map((t) => t.name), [...CORE_TOOL_NAMES, 'memory_trace', 'memory_export'])
const missSel = selectSurfaceTools(fakeAll, { C2_TOOL_SURFACE: 'memory_not_exist' })
assert.deepEqual(missSel.missing, ['memory_not_exist'], '自定义里不存在的工具要如实报缺失')

// 2) 真实全量：C2_KERNEL=on 时 31 个（23 memory_* + 8 shitai_*），默认全量可见；C2_TOOL_SURFACE=core 才收窄 6；能力一个没删。
const core = await import('../core/index.mjs')
const all = core.listTools()
assert.equal(all.length, 31, 'C2_KERNEL 默认 on 时全量应为 31 个')
assert.equal(all.filter((t) => t.name.startsWith('memory_')).length, 23)
assert.equal(all.filter((t) => t.name.startsWith('shitai_')).length, 8)
const def = core.listModelTools({})
assert.equal(def.length, 31, '默认 DSH 模型可见面应为全量 31')
const coreOnly = core.listModelTools({ C2_TOOL_SURFACE: 'core' })
assert.equal(coreOnly.length, 6, 'C2_TOOL_SURFACE=core 应只可见 6')
assert.deepEqual(coreOnly.map((t) => t.name), [...CORE_TOOL_NAMES])
for (const n of CORE_TOOL_NAMES) assert.ok(all.some((t) => t.name === n), '核心工具必须在全量里')
assert.equal(core.listModelTools({ C2_TOOL_SURFACE: 'full' }).length, 31, 'C2_TOOL_SURFACE=full 应一次全开')
const adv = all.filter((t) => !CORE_TOOL_NAMES.includes(t.name))
assert.equal(adv.length, 25, '其余 25 个是高级工具')
for (const t of adv) assert.ok(core.getTool(t.name), `高级工具 ${t.name} 仍可经 getTool/callTool 到达`)
assert.ok(core.getTool('memory_trace') && core.getTool('memory_export') && core.getTool('memory_promises') === null)
const customReal = core.listModelTools({ C2_TOOL_SURFACE: 'memory_trace,memory_date' })
assert.equal(customReal.length, 8, '自定义 = 6 核心 + 2 指定高级')
assert.ok(customReal.some((t) => t.name === 'memory_trace') && customReal.some((t) => t.name === 'memory_date'))

// 3) 写路径（自动写）依赖的入口仍在 core 6 里；承诺卡入口也在（自动提取不抽约定）。
assert.ok(CORE_TOOL_NAMES.includes('memory_add'), '默认面必须含 memory_add（自动写/主模型写入口）')
assert.ok(CORE_TOOL_NAMES.includes('memory_promise'), '默认面必须含 memory_promise（约定入口）')
assert.ok(CORE_TOOL_NAMES.includes('memory_search'), '默认面必须含 memory_search（显式检索入口）')

// 4) DSH 注册处真的用了模型面，且审计记录可见数；不是只导出个函数没人用。
const idx = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
assert.match(idx, /listModelTools/, 'index.js 应导入 listModelTools')
assert.match(idx, /listModelTools\(\)\.map/, 'index.js 注册应走 listModelTools()')
assert.match(idx, /modelToolSurface\(\)/, 'index.js 启动审计应带工具面摘要')
assert.match(idx, /surface:\s*_surface\.mode/, '启动审计应记 surface 模式')

// 5) C2_KERNEL=off：全量 23，默认面 23（默认全量），core 收窄 6（核心全是 memory_*），full=23。
const offOut = execFileSync(process.execPath, ['--input-type=module', '-e', `
  import { listTools, listModelTools } from './core/index.mjs'
  console.log(JSON.stringify({ all: listTools().length, def: listModelTools({}).length, core: listModelTools({ C2_TOOL_SURFACE: 'core' }).length, full: listModelTools({ C2_TOOL_SURFACE: 'full' }).length }))
`], { cwd: new URL('..', import.meta.url), env: { ...process.env, C2_KERNEL: 'off' }, encoding: 'utf8' })
const off = JSON.parse(offOut.trim().split(/\r?\n/).pop())
assert.deepEqual(off, { all: 23, def: 23, core: 6, full: 23 }, 'C2_KERNEL=off 时全量 23、默认面 23、core 6、full=23')

// 6) 工具面规模（不是人评选择错误率）：6 个工具的 schema 字符数 vs 31 个。
const schemaSize = (tools) => JSON.stringify(tools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters }))).length
const sizeCore = schemaSize(coreOnly)
const sizeAll = schemaSize(all)
assert.ok(sizeCore < sizeAll / 2, 'core 6 个的工具 schema 应明显小于全量 31 个')

// 7) T-P2-12：query-intent / tools 清掉作者昵称、评测题号、卡号启发式；install.ps1 不留作者本机路径。
const toolsSrc = readFileSync(new URL('../lib/tools.js', import.meta.url), 'utf8')
const qiSrc = readFileSync(new URL('../lib/query-intent.js', import.meta.url), 'utf8')
const installSrc = readFileSync(new URL('../install.ps1', import.meta.url), 'utf8')
const authorRe = /苏苏侠|大肥鱼|大魔王|GMod|Lean|元宝|三守恒|三事排序/
const evalRe = /\b(?:A0\d|B0\d|C0\d|D0\d|M0\d|T0\d|U0\d|P0\d|X0\d|W0\d|I0\d)\b|hard32|real100|H-[A-Z]\d{2}/
for (const [name, src] of [['lib/tools.js', toolsSrc], ['lib/query-intent.js', qiSrc]]) {
  assert.equal(authorRe.test(src), false, `${name} 不应再出现作者昵称/作者项目词`)
  assert.equal(evalRe.test(src), false, `${name} 不应再出现评测题号/基准名`)
  assert.equal(/#\d+/.test(src), false, `${name} 不应再出现卡号启发式`)
  assert.equal(/C:[\\/]+Users|D:\\AISong|E:\\SteamLibrary|Administrator|[\\/]Users[\\/]|[\\/]home[\\/]/.test(src), false, `${name} 不应再出现本机绝对路径`)
}
assert.equal(/C:\\AI-DDSP|C:\\Users\\Administrator|D:\\AISong/.test(installSrc), false, 'install.ps1 不应写死作者本机路径')
assert.equal(/苏苏侠|大肥鱼|GMod/.test(installSrc), false, 'install.ps1 不应写死作者昵称/项目词')

// 8) README / README.en / INSTALL 口径一致：31 总 / 默认 6 / 包体 537 文件 144.1MB / 仓库 292·85·384；旧数字与作者路径清零。
const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8')
const readmeEn = readFileSync(new URL('../README.en.md', import.meta.url), 'utf8')
const installMd = readFileSync(new URL('../INSTALL.md', import.meta.url), 'utf8')
const actualLib = (await import('node:fs')).readdirSync(new URL('../lib', import.meta.url)).filter((f) => f.endsWith('.js')).length
const actualScripts = (await import('node:fs')).readdirSync(new URL('../scripts', import.meta.url)).filter((f) => f.endsWith('.mjs')).length
const actualTests = (await import('node:fs')).readdirSync(new URL('../tests', import.meta.url)).filter((f) => f.endsWith('.mjs')).length
for (const [name, src] of [['README.md', readme], ['README.en.md', readmeEn], ['INSTALL.md', installMd]]) {
  assert.match(src, /144\.3\s*MB/, `${name} 包体大小应为 144.1MB`)
  assert.match(src, /537\s*(?:文件|files)/, `${name} 包文件数应为 537`)
  assert.match(src, /C2_TOOL_SURFACE=full/, `${name} 应写清全开开关`)
  assert.equal(/143\.9|496 files|496 文件|19\/19|20\/28|57\/69|C:\\Users\\Administrator|D:\\AISong|AI-DDSP/.test(src), false, `${name} 仍有旧数字或作者路径`)
}
assert.ok(readme.includes(`292 个 \`lib\` 模块`) && readme.includes('86 个运维/审计脚本') && readme.includes('384 个测试文件'), 'README 仓库规模应为 292/85/384')
assert.ok(readmeEn.includes('292 `lib` modules') && readmeEn.includes('86 ops/audit scripts') && readmeEn.includes('384 test files'), 'README.en 仓库规模应为 292/86/384')
assert.equal(actualLib, 292, `lib/*.js 实际 ${actualLib} 个，README 写 292`)
assert.equal(actualScripts, 86, `scripts/*.mjs 实际 ${actualScripts} 个，README 写 86`)
assert.equal(actualTests, 384, `tests/*.mjs 实际 ${actualTests} 个，README 写 384`)
assert.match(readme, /C2_TOOL_SURFACE=core[^\n]{0,60}6 个高频/, 'README 应写清 core 收窄到 6 个高频')
assert.match(readmeEn, /core[^\n]{0,60}6 high-frequency|6 high-frequency[^\n]{0,60}core/, 'README.en 应写清 core 收窄到 6 个高频')
const pkgJson = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const pkgDocs = pkgJson.files.filter((f) => f.startsWith('docs/') && existsSync(new URL('../' + f, import.meta.url)))
for (const f of pkgDocs) {
  const src = readFileSync(new URL('../' + f, import.meta.url), 'utf8')
  assert.equal(/C:[\\/]+Users[\\/]+Administrator|D:[\\/]+AISong|E:[\\/]+SteamLibrary|AI-DDSP|Desktop[\\/]+大肥鱼档案/.test(src), false, `${f} 不应含作者本机绝对路径`)
}

console.log(`PASS 工具面：默认全量 ${def.length} 个 / core ${coreOnly.length} 个（高级 ${adv.length} 个仍可达；C2_TOOL_SURFACE=full 全开）；默认 schema ${sizeCore} 字符 vs 全量 ${sizeAll} 字符（${(100 * (1 - sizeCore / sizeAll)).toFixed(1)}% 缩减）`)
console.log('PASS 作者启发式清理：query-intent / tools 0 作者词、0 评测题号、0 卡号；install.ps1 0 作者路径')
console.log(`PASS README/README.en/INSTALL 口径：31 总 / 默认 6 / 537 文件 144.1MB / 292·85·384；旧数字 0；随包 ${pkgDocs.length} 份 docs 作者路径 0`)
