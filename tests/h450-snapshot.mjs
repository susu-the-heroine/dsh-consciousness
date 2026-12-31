#!/usr/bin/env node
/**
 * 50k 注入输出快照 / 计时（H458 性能对比用）。
 * 用法：node tests/h450-snapshot.mjs [--tier 50000] [--out file.json] [--extra] [--huge-audit]
 *   --extra       跑 32 问（默认 10 问），用于更广的输出一致性对比
 *   --huge-audit  设 C2_HUGE_AUDIT=1（恢复 >20k 的 auto-probes / 开轮审计）
 * 输出每轮耗时 + inject 文本 sha256/原文，供改动前后逐字比对（同机连续跑，输出可复现）。
 */
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'

const argv = process.argv.slice(2)
const argOf = (k, d) => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] != null ? argv[i + 1] : d }
const tier = Number(argOf('--tier', 50000))
const outPath = argOf('--out', '')
const root = mkdtempSync(join(tmpdir(), 'h450-inject-'))
const croot = join(root, '.dsh', 'consciousness')
const seaDir = join(croot, 'seas', 'main')
mkdirSync(join(seaDir, 'raw'), { recursive: true })
process.env.USERPROFILE = root
process.env.HOME = root
process.env.CONSCIOUSNESS_HOME = croot
for (const k of Object.keys(process.env)) if (/^(DSH_|C2_|CONSERVATION_|SHITAI_)/.test(k)) delete process.env[k]
process.env.C2_ANSWER_V2 = 'on'
process.env.C2_QUOTE_SIDECAR = 'on'
process.env.C2_EVENT_DATE = 'on'
process.env.C2_DIALOG = 'on'
process.env.C2_AUTO_PROBES = 'on'
process.env.C2_PROMISE = 'on'
process.env.C2_WE = 'on'
process.env.C2_KERNEL = 'on'
process.env.C2_SOURCE_BAR = 'off'
if (argv.includes('--huge-audit')) process.env.C2_HUGE_AUDIT = '1'

const now = argv.includes('--fixed-now') ? Date.UTC(2026, 11, 30, 4, 0, 0) : Date.now()
const points = []
for (let i = 1; i <= tier; i++) {
  points.push({
    id: i, title: '合成记忆 ' + i + '：关于项目和生活', titleFull: '合成记忆 ' + i,
    text: '这是第 ' + i + ' 条合成记忆，用于量注入耗时。项目进度、人物、日期、约定都在这里；他喜欢喝美式咖啡，周末打游戏。',
    kind: i % 17 === 0 ? 'feeling' : 'fact', layer: 'experience', born: now - i * 60000,
    lastSeen: now - i * 60000, confidence: 0.8, entities: ['合成' + (i % 100)], category: ['生活'],
  })
}
writeFileSync(join(seaDir, 'data.json'), JSON.stringify({ points, edges: [], stats: {}, nextId: tier + 1 }), 'utf8')

const { mountAutoInject } = await import('../lib/inject.js')
const { monitorSix } = await import('../lib/monitor.js')
mountAutoInject({ on() {}, get() { return null } })
const qs = argv.includes('--extra')
  ? ['最近在做什么项目', '他答应过什么', '上次路演是什么时候', '识海现在有多少条记忆', '他喜欢吃什么', '那个授权是给谁的', '三守恒发布在哪天', '他为什么改口融资条款', '插件市场过审了吗', '他最近在忙什么',
    'GMod 教程在哪', 'AI 是什么', '路演', '识海有多少条记忆', '三守恒', '插件市场', '那个授权', '路虎', '钱', '死', 'abc',
    '合成记忆 123', '他喜欢喝什么', '为什么', '项目进度', '人物', '日期', '约定', '美式咖啡', '周末打游戏', '为什么改口', '融资条款']
  : ['最近在做什么项目', '他答应过什么', '上次路演是什么时候', '识海现在有多少条记忆', '他喜欢吃什么', '那个授权是给谁的', '三守恒发布在哪天', '他为什么改口融资条款', '插件市场过审了吗', '他最近在忙什么']
const ms = []; let chars = 0; const outs = []
for (const q of qs) {
  const t = performance.now()
  const s = String(globalThis.__dshInjectBuild('s450', q) || '')
  ms.push(+(performance.now() - t).toFixed(1)); chars += [...s].length
  outs.push({ q, len: [...s].length, sha: createHash('sha256').update(s).digest('hex'), text: s })
}
const sorted = [...ms].sort((a, b) => a - b)
const p95 = sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)]
const out = { tier, rounds: ms.length, p50: sorted[Math.floor(sorted.length / 2)], p95, max: Math.max(...ms), avg: +(ms.reduce((a, b) => a + b, 0) / ms.length).toFixed(1), ms, injectCharsAvg: Math.round(chars / ms.length), monitor: monitorSix({}), outs }
if (outPath) writeFileSync(outPath, JSON.stringify(out, null, 1), 'utf8')
const brief = { ...out, outs: outs.map((x) => ({ q: x.q, len: x.len, sha: x.sha })) }
console.log(JSON.stringify(brief, null, 1))
try { rmSync(root, { recursive: true, force: true }) } catch {}
