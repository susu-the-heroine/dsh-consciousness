#!/usr/bin/env node
/**
 * H461（T-P2-02）：带预取向量（qv 有值）的 50k 注入基准。
 * ==================================================
 * 和 experiments/h450-50k-inject.mjs 同一套 50k 合成卡与 10 问；
 * 区别：临时沙箱里真的写一份 50k × 512 维向量账本（vectors.bin + vectors.idx.json），
 * 每轮注入前用 __dshInjectSetVec 预置本窗查询向量（等价于 embedQuery 预取成功后的 lastVec），
 * 从而走到 buildText 的向量分支（_rareOk / _fuseEntIdx / vmap 累加）。
 *
 * 用法：
 *   node tests/h450-vec-50k.mjs [--tier 50000] [--mode few|all|allpass] [--out file.json] [--extra]
 *   --mode few（默认）：查询向量只和 ~100 张卡过 vecMin（0.4），接近真实库的命中分布；
 *   --mode all：原始点积 50k 卡都 ≥0.64；但 rareOk 会把非稀有卡 ×0.55（0.64→0.352 <0.4），
 *               本数据实际过线集合仍是稀有词命中的 ~97 张（与 few 相同），用来验高 sim 分支不改输出；
 *   --mode allpass：沙箱 tuning 把 vecMin 调到 0.2，50k 张全部过线，压候选/合并/排序最坏情况。
 * 输出：每轮耗时 + inject 文本 sha256/长度 + monitor 六问；供改前/改后逐字比对。
 */
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'

const argv = process.argv.slice(2)
const argOf = (k, d) => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] != null ? argv[i + 1] : d }
const tier = Number(argOf('--tier', 50000))
const mode = String(argOf('--mode', 'few'))
const outPath = argOf('--out', '')
const root = mkdtempSync(join(tmpdir(), 'h450-vec-'))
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
if (mode === 'allpass') writeFileSync(join(root, '.dsh', 'consciousness-tuning.json'), JSON.stringify({ vecMin: 0.2 }), 'utf8')

// 固定基准时刻（2026-12-30 12:00 +08:00）：日期题会把 born 渲染成 [MM-DD HH:mm]，
// 用 Date.now() 时改前/改后跑在不同分钟会对不上；固定后两次运行可逐字 hash 对比。
const now = Date.UTC(2026, 11, 30, 4, 0, 0)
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

// 50k × 512 维向量：每张卡 [0.8 at dim0, 0.6 at dim(1+i%511)]，L2 归一。
// few：qv=[0.45,0.893,0...] → 只有 i%511===0 的 ~98 张卡点积 0.896，其余 0.36 < 0.4；
// all：qv=[0.8,0.6,0...] → 全部 50k 卡点积 ≥0.64 > 0.4。
const VX = await import('../lib/vecidx.js')
const tVec = performance.now()
const entries = new Array(tier)
for (let i = 1; i <= tier; i++) {
  const v = new Float32Array(512)
  v[0] = 0.8
  v[1 + (i % 511)] = 0.6
  entries[i - 1] = { id: i, h: '', v }
}
VX.appendVectors('main', entries)
writeFileSync(join(seaDir, 'vectors.json'), JSON.stringify({ 1: { m: 'bag-512', v: [] } }), 'utf8')
const vecBuildMs = Math.round(performance.now() - tVec)

const qv = new Float32Array(512)
if (mode === 'all' || mode === 'allpass') { qv[0] = 0.8; qv[1] = 0.6 } else { qv[0] = 0.45; qv[1] = Math.sqrt(1 - 0.45 * 0.45) }

const { mountAutoInject } = await import('../lib/inject.js')
const { monitorSix } = await import('../lib/monitor.js')
mountAutoInject({ on() {}, get() { return null } })
if (typeof globalThis.__dshInjectSetVec !== 'function') throw new Error('缺少 __dshInjectSetVec 测试钩子（当前 inject.js 不支持向量基准）')
const qs = argv.includes('--extra')
  ? ['最近在做什么项目', '他答应过什么', '上次路演是什么时候', '识海现在有多少条记忆', '他喜欢吃什么', '那个授权是给谁的', '三守恒发布在哪天', '他为什么改口融资条款', '插件市场过审了吗', '他最近在忙什么',
    'GMod 教程在哪', 'AI 是什么', '路演', '识海有多少条记忆', '三守恒', '插件市场', '那个授权', '路虎', '钱', '死', 'abc',
    '合成记忆 123', '他喜欢喝什么', '为什么', '项目进度', '人物', '日期', '约定', '美式咖啡', '周末打游戏', '为什么改口', '融资条款']
  : ['最近在做什么项目', '他答应过什么', '上次路演是什么时候', '识海现在有多少条记忆', '他喜欢吃什么', '那个授权是给谁的', '三守恒发布在哪天', '他为什么改口融资条款', '插件市场过审了吗', '他最近在忙什么']
const ms = []; let chars = 0; const outs = []
for (const q of qs) {
  globalThis.__dshInjectSetVec('s450', qv)
  const t = performance.now()
  const s = String(globalThis.__dshInjectBuild('s450', q) || '')
  ms.push(+(performance.now() - t).toFixed(1)); chars += [...s].length
  outs.push({ q, len: [...s].length, sha: createHash('sha256').update(s).digest('hex'), text: s })
}
const sorted = [...ms].sort((a, b) => a - b)
const p95 = sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)]
const warm = ms.slice(1)
const out = {
  tier, mode, rounds: ms.length, vecBuildMs,
  p50: sorted[Math.floor(sorted.length / 2)], p95, max: Math.max(...ms),
  avg: +(ms.reduce((a, b) => a + b, 0) / ms.length).toFixed(1),
  ms, warmP50: [...warm].sort((a, b) => a - b)[Math.floor(warm.length / 2)],
  warmP95: [...warm].sort((a, b) => a - b)[Math.min(warm.length - 1, Math.ceil(warm.length * 0.95) - 1)],
  warmMax: Math.max(...warm),
  injectCharsAvg: Math.round(chars / ms.length),
  monitor: monitorSix({}), outs,
}
if (outPath) writeFileSync(outPath, JSON.stringify(out, null, 1), 'utf8')
const brief = { ...out, outs: outs.map((x) => ({ q: x.q, len: x.len, sha: x.sha })) }
console.log(JSON.stringify(brief, null, 1))
try { rmSync(root, { recursive: true, force: true }) } catch {}
