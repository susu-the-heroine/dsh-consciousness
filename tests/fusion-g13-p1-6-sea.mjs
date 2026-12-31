#!/usr/bin/env node
/**
 * G13 · P1-6 子集按海收口回归（2026-12-28）
 * =========================================
 * 覆盖（对应 task-186）：
 *   1. rerank.js：qualityRank(sea) 可选海；beta 覆盖 low 时低档不重排，main/无 sea 仍按全局。
 *   2. moodtone.js：moodTone(sea) 读本海心跳（main 生气 ≠ beta 高兴）。
 *   3. visitor.js：visitorInject(...,'beta') 读本海 heart，不串 main 情绪，也不写任何心跳。
 *   4. style-tick.js：tuning(sea) 按海开关（global styleOn=0 + beta 覆盖 1 能采；beta 覆盖 0 关）；
 *      观察/落库只落 beta（main 风格库不出现、main raw 不被扫）。
 *   5. autoextract.js：skip / llm-err 审计行带 sea；文件里每条 auto-extract* 审计调用都带 sea。
 *   6. live 守卫：跑前跑后真实 live 4 海 data.json + heart/quality/selfmode 哈希一致。
 *
 * 隔离：本文件第一行引 helper（临时 HOME），再显式把 CONSCIOUSNESS_HOME 指到临时 HOME 下的临时根；
 *      **不设置真实 HOME，不只设 CONSCIOUSNESS_HOME**（G3 事故教训）。live 只读快照，不写。
 *
 * 用法：node --test tests/fusion-g13-p1-6-sea.mjs
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { TEST_HOME, tempRoot, realLiveRoot } from './helpers/test-isolation.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const LIB_DIR = join(HERE, '..', 'lib')

/* ---------------- live 守卫（只读哈希；跑前/跑后各一次） ---------------- */
const LIVE_ROOT = realLiveRoot()
const LIVE_DSH = dirname(LIVE_ROOT)
const sha = (p) => {
  try { return createHash('sha256').update(readFileSync(p)).digest('hex') } catch { return null }
}
function snapshotLive() {
  const out = { seas: {}, globals: {}, missing: false }
  if (!existsSync(LIVE_ROOT)) { out.missing = true; return out }
  try {
    for (const name of readdirSync(join(LIVE_ROOT, 'seas'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort()) {
      out.seas[name] = sha(join(LIVE_ROOT, 'seas', name, 'data.json'))
    }
  } catch {}
  for (const g of ['consciousness-heart.json', 'consciousness-quality.json', 'consciousness-selfmode.json']) {
    out.globals[g] = sha(join(LIVE_DSH, g))
  }
  return out
}
const LIVE_BEFORE = snapshotLive()

/* ---------------- 临时 HOME + 临时 root（绝不用真实 HOME） ---------------- */
const HOME = TEST_HOME
const ROOT = tempRoot('g13-p1-6')
const DSH = join(HOME, '.dsh')
mkdirSync(DSH, { recursive: true })
mkdirSync(join(ROOT, 'seas', 'beta', 'raw'), { recursive: true })
mkdirSync(join(ROOT, 'seas', 'main', 'raw'), { recursive: true })
mkdirSync(join(ROOT, 'seas', 'beta', 'state'), { recursive: true })
process.env.CONSCIOUSNESS_HOME = ROOT
// 硬闸：临时 HOME 必须在临时目录、且不是真实 live 根；否则直接不跑。
assert.notEqual(HOME, dirname(LIVE_DSH), 'HOME 不得是真实用户目录')
assert.ok(ROOT.startsWith(HOME), 'root 必须在临时 HOME 下')

const NOW = Date.now()
const jw = (p, o) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, JSON.stringify(o), 'utf8') }

// 全局配置先写盘，再 import 读这些文件的 lib（quality/tuning 在模块加载时读一次）。
jw(join(DSH, 'consciousness-quality.json'), { quality: 'high' })
jw(join(DSH, 'consciousness-tuning.json'), { styleOn: 0 })
// main 心跳：生气 80%；beta 心跳：高兴 80%。
jw(join(DSH, 'consciousness-heart.json'), {
  energy: 0.5, fatigue: 0.1, updated: NOW, mix: { irritated: 0.8 }, mixAt: NOW, grudge: 0,
  mood: 'irritated', moodStrength: 0.8, moodSince: NOW,
})
jw(join(ROOT, 'seas', 'beta', 'heart.json'), {
  energy: 0.5, fatigue: 0.1, updated: NOW, mix: { happy: 0.8 }, mixAt: NOW, grudge: 0,
  mood: 'happy', moodStrength: 0.8, moodSince: NOW,
})
// beta 本海 styleOn=1；全局 styleOn=0 → 只有按海 tuning 生效时才会采。
jw(join(ROOT, 'seas', 'beta', 'state', 'tuning.json'), { styleOn: 1 })
// raw：beta 三条（带语气词/不点标点），main 一条（不应被 beta 扫描写进 main 风格库）。
const day = new Date(NOW).toLocaleDateString('sv-SE') // YYYY-MM-DD（本地日）
const rawRow = (who, text, at) => JSON.stringify({ who, text, at })
writeFileSync(join(ROOT, 'seas', 'beta', 'raw', day + '.jsonl'), [
  rawRow('user', '今天天气真好哈哈哈哈哈', NOW - 3000),
  rawRow('user', '晚上吃啥好呢哈哈哈哈', NOW - 2000),
  rawRow('user', '这事儿就这样吧哈哈哈', NOW - 1000),
].join('\n') + '\n', 'utf8')
writeFileSync(join(ROOT, 'seas', 'main', 'raw', day + '.jsonl'), rawRow('user', '主线这边也有个消息哈哈哈哈，但不能被乙海扫到', NOW - 1000) + '\n', 'utf8')

const Q = await import('../lib/quality.js')
const { rerank } = await import('../lib/rerank.js')
const { moodTone } = await import('../lib/moodtone.js')
const { visitorInject } = await import('../lib/visitor.js')
const { tuning } = await import('../lib/tuning.js')
const { maybeHarvest } = await import('../lib/style-tick.js')
const { runAutoExtract, extractMemories } = await import('../lib/autoextract.js')

/* ---------------- 1. rerank 按海档位 ---------------- */
test('rerank：beta 覆盖 low 时不跑重排；main/无 sea 仍按全局 high', () => {
  assert.equal(Q.globalQualityOf(), 'high')
  assert.equal(Q.setQuality('low', { sea: 'beta' }), true)
  assert.equal(Q.qualityRank('beta'), 1)
  assert.equal(Q.qualityRank(), 2)

  process.env.C2_RERANK_RULES = '1'
  const mk = () => [
    { p: { title: '今天天气很好', text: '今天天气很好，适合出门' }, score: 0.5, why: [] },
    { p: { title: '别的事', text: '无关' }, score: 0.5, why: [] },
  ]
  const beta = rerank(mk(), '今天天气很好', 'beta')
  assert.equal(beta[0].score, 0.5, 'beta low 档不该被重排加分')
  assert.deepEqual(beta[0].why, [], 'beta low 档不该挂重排理由')
  assert.equal(beta[0].__i, undefined, 'beta low 档不该走到重排分支')

  const main = rerank(mk(), '今天天气很好')
  assert.ok(main[0].score > 0.5, 'main high 档应被重排加分：' + main[0].score)
  assert.ok((main[0].why || []).some((x) => String(x).includes('重排+')), 'main 应挂重排理由')
  delete process.env.C2_RERANK_RULES
})

/* ---------------- 2. moodtone 按海 ---------------- */
test('moodtone：moodTone(sea) 读本海心跳，main 与 beta 不互串', () => {
  assert.equal(moodTone(), -1, 'main（irritated）应为 -1')
  assert.equal(moodTone('main'), -1)
  assert.equal(moodTone('beta'), 1, 'beta（happy）应为 +1')
})

/* ---------------- 3. visitor 读本海 heart ---------------- */
test('visitor：visitorInject(...,"beta") 只读 beta 本海情绪，不串 main，也不写心跳', () => {
  const mainHeart = join(DSH, 'consciousness-heart.json')
  const betaHeart = join(ROOT, 'seas', 'beta', 'heart.json')
  const hMain = sha(mainHeart)
  const hBeta = sha(betaHeart)

  const vb = visitorInject('访客甲', '你好，在吗', 'beta')
  assert.match(vb, /【她这会儿】高兴/, 'beta 应显示本海高兴：' + vb.split('\n')[1])
  assert.doesNotMatch(vb, /不耐烦/, 'beta 不能带 main 的生气/不耐烦')

  const vm = visitorInject('访客甲', '你好，在吗')
  assert.match(vm, /【她这会儿】不耐烦/, 'main/无 sea 仍读 main：' + vm.split('\n')[1])
  assert.doesNotMatch(vm, /高兴/, 'main 不能带 beta 的高兴')

  assert.equal(sha(mainHeart), hMain, 'visitor 不应写 main 心跳')
  assert.equal(sha(betaHeart), hBeta, 'visitor 不应写 beta 心跳')
})

/* ---------------- 4. style-tick：tuning(sea) + 落库按海 ---------------- */
test('style-tick：beta 覆盖 styleOn=1 才采（global=0）；只落 beta；beta 覆盖 0 关', () => {
  assert.equal(tuning().styleOn, 0, '全局 styleOn 应保持 0')
  assert.equal(tuning('beta').styleOn, 1, 'beta 本海覆盖应为 1')

  const r = maybeHarvest('beta', { force: true })
  assert.equal(r.skipped, false, 'beta 应采：' + JSON.stringify(r))
  assert.ok(r.scanned >= 1, 'beta 应扫到消息：' + JSON.stringify(r))
  assert.ok(r.created >= 1, 'beta 应新建风格条目：' + JSON.stringify(r))

  const style = JSON.parse(readFileSync(join(DSH, 'consciousness-style.json'), 'utf8'))
  assert.ok(Array.isArray(style.beta) && style.beta.length >= 1, '风格库应落 beta 键')
  assert.equal(style.main, undefined, '风格库不应出现 main 键（main 没采）')

  // 全局关闭时 main 不采（main 没本海覆盖）。注意 force 会连开关一起绕过，这里不能传 force。
  const rm = maybeHarvest('main')
  assert.equal(rm.skipped, true)
  assert.equal(rm.why, '开关没开')

  // beta 本海覆盖改成 0 → 关
  jw(join(ROOT, 'seas', 'beta', 'state', 'tuning.json'), { styleOn: 0 })
  assert.equal(tuning('beta').styleOn, 0)
  const rOff = maybeHarvest('beta')
  assert.equal(rOff.skipped, true, 'beta 覆盖 0 应关：' + JSON.stringify(rOff))
  assert.equal(rOff.why, '开关没开')

  // 再扫一遍：main 风格库仍无键（证明 main raw 没被 beta 扫描写进来）
  const style2 = JSON.parse(readFileSync(join(DSH, 'consciousness-style.json'), 'utf8'))
  assert.equal(style2.main, undefined)
})

/* ---------------- 5. autoextract 审计行带 sea ---------------- */
test('autoextract：skip / llm-err 审计行带 sea；源文件每条 auto-extract* 审计都带 sea', async () => {
  const auditPath = join(DSH, 'consciousness-audit.log')
  const readAudit = () => readFileSync(auditPath, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)

  // 5a. short/自述不足 → skip 行带 sea
  const r = await runAutoExtract({ userText: '测试', reply: '', sid: 'g13-skip', sea: 'beta', ctx: null, agent: null })
  assert.ok(r && typeof r === 'object')
  const rows = readAudit()
  const skipRows = rows.filter((j) => j.k === 'auto-extract-skip' && j.sid === 'g13-skip')
  assert.ok(skipRows.length >= 1, '应有 auto-extract-skip 行')
  assert.equal(skipRows[skipRows.length - 1].sea, 'beta', 'skip 行应带 sea=beta：' + JSON.stringify(skipRows[skipRows.length - 1]))

  // 5b. llm 抛错 → llm-err 行带 sea
  const badLlm = { stream() { throw new Error('g13-boom') } }
  const out = await extractMemories({ llm: badLlm, selection: { provider: 'p', model: 'm' }, userText: '我今天决定以后每天去楼下跑步三公里', reply: '', sea: 'beta' })
  assert.deepEqual(out, [])
  const errRows = readAudit().filter((j) => j.k === 'auto-extract-llm-err' && String(j.err || '').includes('g13-boom'))
  assert.ok(errRows.length >= 1, '应有 auto-extract-llm-err 行')
  assert.equal(errRows[errRows.length - 1].sea, 'beta', 'llm-err 行应带 sea=beta：' + JSON.stringify(errRows[errRows.length - 1]))

  // 5c. 静态接线：文件里每条 audit('auto-extract…') 的调用块都必须出现 sea 字段。
  const src = readFileSync(join(LIB_DIR, 'autoextract.js'), 'utf8').split(/\r?\n/)
  const misses = []
  for (let i = 0; i < src.length; i++) {
    if (!/audit\('auto-extract/.test(src[i])) continue
    const block = src.slice(i, Math.min(src.length, i + 10)).join('\n')
    if (!/\bsea\s*:/.test(block)) misses.push((i + 1) + ': ' + src[i].trim())
  }
  assert.deepEqual(misses, [], '这些 auto-extract 审计调用没带 sea：\n' + misses.join('\n'))
})

/* ---------------- 6. live 守卫（最后跑） ---------------- */
test('live 守卫：真实 live 4 海 data + heart/quality/selfmode 跑前跑后哈希一致', (t) => {
  if (LIVE_BEFORE.missing) return t.skip('没有 live 根（非本机/新装环境）')
  const after = snapshotLive()
  assert.deepEqual(after.seas, LIVE_BEFORE.seas, 'live 4 海 data.json 哈希变了')
  assert.deepEqual(after.globals, LIVE_BEFORE.globals, 'live heart/quality/selfmode 哈希变了')
})
