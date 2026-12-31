#!/usr/bin/env node
/**
 * tests/bench-public-schema.mjs — 公开基准适配器/子集/判分/隔离测试（不进包）
 *
 * 覆盖：
 *   1) 预注册子集确定性：LoCoMo-200 / LME-S-100 的题号、分层、指纹（固定常量 + 留档文件一致）
 *   2) 卡 schema：日期/会话 id/原文 dia_id 保留；金标映射；数据质量已知点（LoCoMo 1 坏 dia、LME 重复 session id）
 *   3) 判分口径：recall@k / hit / all / MRR / dia 覆盖 / 空结果 / gold-in-pool / 缺卡全题口径
 *   4) 隔离：临时 HOME（helpers/test-isolation.mjs）+ CLI 自建临时 HOME/root；跑前跑后 live 4 海 + 全局文件快照
 *   5) 确定性：同参数连跑两次，逐题 topIds/ap/empty 与指纹 0 差异
 *   6) 负控：--mode=answer 不跑（退出 2）；数据/脚本不进 npm 包；脚本无网络调用
 *
 * 用法：node tests/bench-public-schema.mjs
 */
import './helpers/test-isolation.mjs'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { userInfo } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(HERE, '..')
const DATA_DIR = join(REPO, 'experiments', 'bench-public', 'data')
const RESULTS_DIR = join(REPO, 'experiments', 'bench-public', 'results')
const CLI = join(REPO, 'scripts', 'bench-public.mjs')
const TMP = mkdtempSync(join(process.env.TEMP || process.env.TMP || REPO, 'bench-public-test-'))
const T = (name) => join(TMP, name)
let failed = 0
let passed = 0
function check(name, fn) {
  try { fn(); passed++; console.log(`  ok   ${name}`) } catch (e) {
    failed++; console.log(`  FAIL ${name}\n       ${String(e && e.message || e).split('\n').slice(0, 4).join('\n       ')}`)
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/* ------------------------------ live 快照（测试自己的，只读） ------------------------------ */
const SYSTEM_HOME = (() => { try { return userInfo().homedir } catch { return '' } })()
const DSH_DIR = join(SYSTEM_HOME, '.dsh')
const LIVE_ROOTS = [join(DSH_DIR, 'consciousness'), join(DSH_DIR, 'consciousness-seas')]
const LIVE_MARKERS = ['bench-public', '[lme ', '[locomo ', 'gpt4_', 'sharegpt_', 'ultrachat_']
function shaFile(p) { try { return createHash('sha256').update(readFileSync(p)).digest('hex').slice(0, 16) } catch { return null } }
function snapshotLive() {
  const snap = { at: Date.now(), roots: {}, global: {} }
  for (const root of LIVE_ROOTS) {
    const info = { seas: {} }
    for (const base of [join(root, 'seas'), root]) {
      try {
        for (const n of readdirSync(base).sort()) {
          const f = join(base, n, 'data.json')
          if (!existsSync(f)) continue
          const st = statSync(f)
          info.seas[n] = { size: st.size, mtimeMs: Math.round(st.mtimeMs), sha: shaFile(f) }
        }
      } catch {}
    }
    snap.roots[root] = info
  }
  try {
    for (const n of readdirSync(DSH_DIR).sort()) {
      if (!/^consciousness/.test(n)) continue
      const p = join(DSH_DIR, n)
      let st
      try { st = statSync(p) } catch { continue }
      if (!st.isFile()) continue
      snap.global[n] = { size: st.size, mtimeMs: Math.round(st.mtimeMs), sha: shaFile(p) }
    }
  } catch {}
  return snap
}
function diffLive(a, b) {
  const out = { seas: [], global: [] }
  const seasOf = (s) => {
    const m = new Map()
    for (const [root, info] of Object.entries(s.roots)) for (const [n, v] of Object.entries(info.seas)) m.set(root + '/' + n, v)
    return m
  }
  const aS = seasOf(a), bS = seasOf(b)
  for (const [k, v] of bS) if (!aS.has(k) || aS.get(k).sha !== v.sha || aS.get(k).size !== v.size) out.seas.push(k)
  for (const k of aS.keys()) if (!bS.has(k)) out.seas.push(k)
  for (const [k, v] of Object.entries(b.global)) if (!(k in a.global) || a.global[k].sha !== v.sha || a.global[k].size !== v.size) out.global.push(k)
  for (const k of Object.keys(a.global)) if (!(k in b.global)) out.global.push(k)
  return out
}
function markersInChangedGlobals(names) {
  const hits = []
  for (const n of names) {
    try {
      const txt = readFileSync(join(DSH_DIR, n), 'utf8')
      for (const m of LIVE_MARKERS) if (txt.includes(m)) { hits.push(`${n}~${m}`); break }
    } catch {}
  }
  return hits
}
const liveBefore = snapshotLive()

/* ------------------------------ 工具 ------------------------------ */
const { cleanEnv } = await import('./helpers/test-isolation.mjs')
function runCli(args, timeout = 180000) {
  return spawnSync(process.execPath, [CLI, ...args], {
    cwd: REPO,
    env: cleanEnv({ C2_TEST_ISOLATED: '1' }),
    encoding: 'utf8',
    timeout,
    maxBuffer: 32 * 1024 * 1024,
  })
}

/* ------------------------------ 1. 子集 / 卡 / 判分 schema ------------------------------ */
const LOC_HASH = '9e2ef96354d929848d417f6c84df0eabd4f32a1341a10325df63cf1e75f1aaa4'
const LME_HASH = '625829211bfe7d21947d004ebaf56e0b24804a9562b211fb552552e6960f746d'

console.log('\n[1] 预注册子集 / 卡 schema / 判分')

const { buildSubset: buildLocomo, buildWorld: buildLocomoWorld, load: loadLocomo, parseLocomoDate } = await import('../scripts/bench-public/adapters/locomo.mjs')
const { buildSubset: buildLme, load: loadLme } = await import('../scripts/bench-public/adapters/lme.mjs')
const { aggregate, scoreQuestion } = await import('../scripts/bench-public/metrics.mjs')
const { subsetHash } = await import('../scripts/bench-public/subset.mjs')

const dsL = loadLocomo(DATA_DIR)
const subL1 = buildLocomo(dsL, { n: 200, seed: 20261228 })
const subL2 = buildLocomo(dsL, { n: 200, seed: 20261228 })
const worldL = buildLocomoWorld(dsL, subL1)

check('LoCoMo 子集固定：200 题 / 每类 50 / 指纹写死', () => {
  assert.equal(subL1.questions.length, 200)
  assert.equal(subL1.selection.hash, LOC_HASH)
  assert.equal(subL2.selection.hash, LOC_HASH)
  assert.deepEqual(subL2.selection.keys, subL1.selection.keys)
  assert.deepEqual(subL1.selection.byCategory, { 'multi-hop': 50, temporal: 50, 'open-domain': 50, 'single-hop': 50 })
  assert.equal(Object.keys(subL1.selection.byConversation).length, 10)
})
check('LoCoMo 子集与预注册留档文件一致', () => {
  const f = JSON.parse(readFileSync(join(RESULTS_DIR, 'locomo-200-subset.json'), 'utf8'))
  assert.equal(f.selection.hash, LOC_HASH)
  assert.deepEqual(f.selection.keys, subL1.selection.keys)
  assert.equal(f.questions.length, 200)
  assert.equal(subsetHash(subL1.questions.map((q) => q.key)), LOC_HASH)
})
check('LoCoMo 世界：10 海 / 272 卡 / 金标映射 200/200', () => {
  assert.equal(worldL.seas.length, 10)
  assert.equal(worldL.seas.reduce((a, s) => a + s.cards.length, 0), 272)
  assert.equal(worldL.questions.length, 200)
  assert.equal(worldL.questions.filter((q) => q.goldInPool).length, 200)
  const badDia = worldL.questions.filter((q) => !q.diaInPool)
  assert.equal(badDia.length, 1)
  assert.equal(badDia[0].key, 'conv-42#58')
  assert.ok(badDia[0].goldMissing.dias.includes('D10:19'))
  // 金标单位都能在该海卡里找到
  for (const q of worldL.questions) {
    const w = worldL.bySea.get(q.sea)
    for (const u of q.goldUnits) assert.ok(w.cardByKey.has(u), `${q.key} 缺 ${u}`)
    for (const d of q.goldDiaIds) {
      const ok = w.cards.some((c) => c.meta.diaSet.has(d))
      if (!ok) assert.equal(q.key, 'conv-42#58')
    }
  }
})
check('LoCoMo 卡 schema：日期 / 会话 id / dia_id 原文保留 / 不泄漏题面', () => {
  const w = worldL.seas.find((s) => s.sampleId === 'conv-26')
  const c = w.cards[0]
  for (const k of ['key', 'title', 'text', 'born', 'dateRaw', 'dateLabel', 'entity', 'meta']) assert.ok(k in c, '缺字段 ' + k)
  assert.equal(c.key, 'session_1')
  assert.match(c.title, /^\[locomo conv-26 s1\] \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/)
  assert.match(c.text, /^\[session_1 \| 1:56 pm on 8 May, 2023\]\n\[D1:1\] Caroline: /)
  assert.equal(c.born, Date.UTC(2023, 4, 8, 13, 56))
  assert.ok(Array.isArray(c.meta.diaIds) && c.meta.diaIds.length >= 5)
  // 卡里不能有题面（防把测试问句写进卡里）
  const qset = new Set(subL1.questions.map((q) => q.query))
  for (const card of w.cards) assert.equal(qset.has(card.text.trim()), false)
  // 所有题号在原数据里可回溯
  for (const q of subL1.questions) {
    const s = dsL.samples.get(q.sampleId)
    const raw = s.qa[q.qaIndex]
    assert.equal(raw.question, q.query)
    assert.deepEqual(raw.evidence, q.evidenceRaw)
  }
  assert.equal(parseLocomoDate('1:56 pm on 8 May, 2023').ms, Date.UTC(2023, 4, 8, 13, 56))
  assert.equal(parseLocomoDate('12:05 am on 1 Jan, 2024').ms, Date.UTC(2024, 0, 1, 0, 5))
  assert.equal(parseLocomoDate('12:05 pm on 1 Jan, 2024').ms, Date.UTC(2024, 0, 1, 12, 5))
})

let dsM = loadLme(DATA_DIR)
const subM1 = buildLme(dsM, { n: 100, seed: 20261228 })
const subM2 = buildLme(dsM, { n: 100, seed: 20261228 })
dsM = null // 释放 277MB 原始 JSON；LME 世界校验交给子进程 dry-run（避免测试进程驻留 50M 字符世界）

check('LME-S 子集固定：100 题 / 按题型分层 / 指纹写死 / _abs=1', () => {
  assert.equal(subM1.questions.length, 100)
  assert.equal(subM1.selection.hash, LME_HASH)
  assert.equal(subM2.selection.hash, LME_HASH)
  assert.deepEqual(subM2.selection.keys, subM1.selection.keys)
  assert.deepEqual(subM1.selection.byType, {
    'single-session-user': 14,
    'single-session-assistant': 11,
    'single-session-preference': 6,
    'multi-session': 27,
    'temporal-reasoning': 27,
    'knowledge-update': 15,
  })
  assert.equal(subM1.selection.nAbs, 1)
  assert.equal(subM1.questions.filter((q) => q.isAbs).length, 1)
})
check('LME-S 子集与预注册留档文件一致', () => {
  const f = JSON.parse(readFileSync(join(RESULTS_DIR, 'lme-s-100-subset.json'), 'utf8'))
  assert.equal(f.selection.hash, LME_HASH)
  assert.deepEqual(f.selection.keys, subM1.selection.keys)
  assert.equal(f.questions.length, 100)
  assert.equal(subsetHash(subM1.questions.map((q) => q.key)), LME_HASH)
  assert.ok(f.questions.every((q) => Array.isArray(q.goldUnits) && q.goldUnits.length > 0))
})
check('LME-S 世界（dry-run 子进程）：100 海 / 4731 卡 / gold-in-pool 100/100 / 重复 session warning', () => {
  const r = runCli(['--dataset=lme', '--dry-run', '--subset-out', T('lme-dry-subset.json')])
  assert.equal(r.status, 0, r.stderr || r.stdout)
  assert.match(r.stdout, /gold-in-pool（结构）：100\/100/)
  assert.match(r.stdout, /海 100，卡 4731/)
  assert.match(r.stdout, /重复 session_id 001be529\/sharegpt_SYbLHTK_0/)
  assert.match(r.stdout, /最大卡 42939/)
  const sub = JSON.parse(readFileSync(T('lme-dry-subset.json'), 'utf8'))
  assert.equal(sub.selection.hash, LME_HASH)
  assert.equal(sub.questions.length, 100)
})

check('判分口径：recall@k / hit / all / MRR / dia 覆盖 / 空结果', () => {
  const idToKey = new Map([[1, 's1'], [2, 's2'], [3, 's3'], [4, 's4']])
  const keyToDia = new Map([['s1', new Set(['D1:1'])], ['s2', new Set(['D2:2', 'D2:3'])], ['s3', new Set(['D3:4'])]])
  // 金标 2 条：s1 在第 3 位、s2 不在；dia D1:1 命中、D2:2 未命中
  const q1 = { key: 'q1', goldUnits: ['s1', 's2'], goldDiaIds: ['D1:1', 'D2:2'], goldInPool: true, diaInPool: true }
  const r1 = scoreQuestion(q1, [4, 3, 1], { idToKey, keyToDia, ks: [5, 10] })
  assert.equal(r1.metrics['recall@5'], 0.5)
  assert.equal(r1.metrics['hit@5'], 1)
  assert.equal(r1.metrics['all@5'], 0)
  assert.equal(r1.metrics.mrr, 1 / 3)
  assert.equal(r1.top1Hit, false)
  assert.equal(r1.metrics['dia_coverage@5'], 0.5)
  assert.equal(r1.empty, false)
  // 全命中
  const q2 = { key: 'q2', goldUnits: ['s1'], goldInPool: true }
  const r2 = scoreQuestion(q2, [1, 2], { idToKey, keyToDia, ks: [5, 10] })
  assert.equal(r2.metrics['recall@5'], 1)
  assert.equal(r2.metrics.mrr, 1)
  assert.equal(r2.top1Hit, true)
  // 空结果 / 无命中
  const r3 = scoreQuestion({ key: 'q3', goldUnits: ['s3'], goldInPool: true }, [], { idToKey, keyToDia, ks: [5, 10] })
  assert.equal(r3.empty, true)
  assert.equal(r3.metrics['recall@5'], 0)
  assert.equal(r3.metrics.mrr, 0)
  // 聚合：q1(0.5) + q2(1) 均值 0.75；abs/缺卡不进主分母
  const rows = [
    { ...r1, refuseOrHold: false },
    { ...r2, refuseOrHold: false },
    scoreQuestion({ key: 'q4', goldUnits: ['s9'], goldInPool: false }, [1], { idToKey, keyToDia, ks: [5, 10] }),
    scoreQuestion({ key: 'q5', goldUnits: [], isAbs: true }, [1], { idToKey, keyToDia, ks: [5, 10] }),
    { ...r3, refuseOrHold: true },
  ]
  const ag = aggregate(rows, [5, 10])
  assert.equal(ag.nScored, 3) // q1 q2 q3（缺卡 q4 与 abs q5 不进主分母）
  assert.equal(ag.recall['recall@5'], (0.5 + 1 + 0) / 3)
  assert.equal(ag.empty_n, 1)
  assert.equal(ag.refuse_or_hold_n, 1)
  assert.equal(ag.gold_in_pool_rate_nonabs, 3 / 4)
  const agAll = aggregate(rows, [5, 10], { includeMissing: true })
  assert.equal(agAll.nScored, 4)
  assert.equal(agAll.recall['recall@5'], (0.5 + 1 + 0 + 0) / 4)
})

/* ------------------------------ 2. 负控 / 不进包 / 零网络 ------------------------------ */
console.log('\n[2] 负控：answer 不跑 / 不进包 / 零网络')

check('--mode=answer 未跑：退出码 2 + 明确说明（不冒充端到端）', () => {
  const r = runCli(['--mode=answer', '--dataset=locomo'])
  assert.equal(r.status, 2)
  assert.match(r.stderr, /未跑/)
  assert.match(r.stderr, /reader\/judge/)
  assert.match(r.stderr, /不把检索-only 冒充端到端/)
})
check('未知 mode/dataset：退出码 2', () => {
  assert.equal(runCli(['--mode=nope']).status, 2)
  assert.equal(runCli(['--dataset=nope']).status, 2)
})
check('基准脚本/数据不进 npm 包（不含 bench-public / experiments / tests；公开基准预注册与 E1 报告随 docs 发布）', () => {
  const pkg = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8'))
  const files = pkg.files || []
  assert.equal(files.some((f) => f.startsWith('scripts/bench-public') || f.startsWith('experiments/') || f.startsWith('tests/')), false)
  assert.equal(files.some((f) => f.startsWith('scripts/bench-public.mjs')), false)
  // 预注册与 E1 报告是给用户看的公开文档，随包；脚本/数据/题目集不随包
  assert.equal(files.includes('docs/公开基准-预注册-20261228.md'), true)
  assert.equal(files.includes('docs/公开基准-E1-20261228.md'), true)
  // 数据目录确实不在 lib/assets 下
  assert.equal(existsSync(join(REPO, 'lib', 'assets', 'bench-public')), false)
})
check('零网络调用（源码无 fetch / node:http / https.request；不调模型）', () => {
  const files = [
    join(REPO, 'scripts', 'bench-public.mjs'),
    join(REPO, 'scripts', 'bench-public', 'subset.mjs'),
    join(REPO, 'scripts', 'bench-public', 'metrics.mjs'),
    join(REPO, 'scripts', 'bench-public', 'adapters', 'locomo.mjs'),
    join(REPO, 'scripts', 'bench-public', 'adapters', 'lme.mjs'),
  ]
  for (const f of files) {
    const src = readFileSync(f, 'utf8')
    assert.equal(/\bfetch\s*\(/.test(src), false, f + ' 含 fetch')
    assert.equal(/node:https?\b/.test(src), false, f + ' 含 node:http')
    assert.equal(/https?\.request\s*\(/.test(src), false, f + ' 含 http.request')
    assert.equal(/from\s+['"](openai|@anthropic|undici)/.test(src), false, f + ' 含模型/网络依赖')
  }
})

/* ------------------------------ 3. 端到端小跑：隔离 / 确定性 / live 自证 ------------------------------ */
console.log('\n[3] CLI 小跑（LoCoMo n=4 × 2）：临时 HOME / 确定性 / live 自证')

const beforeRun = snapshotLive()
const run1 = runCli(['--dataset=locomo', '--n=4', '--tag=test-r1', '--out', T('run1.json'), '--subset-out', T('sub1.json')])
const run2 = runCli(['--dataset=locomo', '--n=4', '--tag=test-r2', '--out', T('run2.json'), '--subset-out', T('sub2.json')])
const afterRun = snapshotLive()
const liveDiff1 = diffLive(beforeRun, afterRun)
const parentMarkers = markersInChangedGlobals(liveDiff1.global)

let r1 = null, r2 = null
check('CLI 退出 0 且结果文件可读', () => {
  assert.equal(run1.status, 0, run1.stderr || run1.stdout)
  assert.equal(run2.status, 0, run2.stderr || run2.stdout)
  r1 = JSON.parse(readFileSync(T('run1.json'), 'utf8'))
  r2 = JSON.parse(readFileSync(T('run2.json'), 'utf8'))
})
check('结果 schema：题数/海/卡/metrics/digest/perf/live 字段齐', () => {
  for (const k of ['tool', 'mode', 'dataset', 'run', 'meta', 'isolation', 'live', 'subset', 'world', 'build', 'perf', 'summary', 'digest', 'rows']) assert.ok(k in r1, '缺 ' + k)
  assert.equal(r1.mode, 'retrieval')
  assert.equal(r1.dataset, 'locomo')
  assert.equal(r1.rows.length, 4)
  assert.equal(r1.world.seas, 3)
  assert.equal(r1.world.cards, 91)
  assert.equal(r1.build.failures.length, 0)
  assert.equal(r1.build.missingCards.length, 0)
  assert.equal(r1.summary.overall.nScored, 4)
  for (const k of ['recall@5', 'recall@10', 'hit@5', 'hit@10', 'all@5', 'all@10']) assert.ok(k in r1.summary.overall.recall)
  assert.equal(typeof r1.summary.overall.mrr, 'number')
  assert.equal(typeof r1.digest.resultDigest, 'string')
  assert.equal(r1.digest.resultDigest.length, 64)
  assert.equal(r1.digest.subsetHash, JSON.parse(readFileSync(T('sub1.json'), 'utf8')).selection.hash)
  assert.match(r1.rows[0].id, /^conv-\d+#\d+$/)
  assert.ok(Array.isArray(r1.rows[0].topIds))
  assert.ok(Array.isArray(r1.rows[0].topKeys))
  assert.equal(typeof r1.rows[0].ms, 'number')
  assert.ok(r1.perf.rssPeakMB > 0)
  assert.equal(r1.meta.env.C2_NO_EMBED, '1')
  assert.equal(r1.preregistration, 'docs/公开基准-预注册-20261228.md')
})
check('沙箱自证：临时 HOME / root 在 HOME 下 / 不在真实用户目录', () => {
  const iso = r1.isolation
  assert.equal(iso.homeIsTemp, true)
  assert.equal(iso.rootUnderHome, true)
  assert.equal(iso.rootOutsideSystemHome, true)
  assert.notEqual(resolve(iso.home).toLowerCase(), resolve(SYSTEM_HOME).toLowerCase())
})
check('确定性：两次逐题 topIds/topKeys/ap/empty 与指纹 0 差异', () => {
  const pick = (r) => r.rows.map((x) => ({ id: x.id, topIds: x.topIds, topKeys: x.topKeys, ap: x.ap, empty: x.empty, m: x.metrics }))
  assert.deepEqual(pick(r1), pick(r2))
  assert.equal(r1.digest.resultDigest, r2.digest.resultDigest)
  assert.equal(r1.digest.metricsDigest, r2.digest.metricsDigest)
  assert.equal(r1.digest.subsetHash, r2.digest.subsetHash)
  assert.deepEqual(r1.summary.overall, r2.summary.overall)
})
check('CLI live 自证：4 海未变 + 全局文件无本基准标记（ourLeak=false）', () => {
  for (const r of [r1, r2]) {
    assert.equal(r.live.seasUnchanged, true, 'live 海被改：' + JSON.stringify(r.live.diff))
    assert.equal(r.live.ourLeak, false, '检出本基准标记：' + JSON.stringify(r.live.globalLeakMarkers))
    assert.equal(r.live.unchanged, r.live.globalUnchanged, 'unchanged 与 globalUnchanged 不一致')
  }
})
check('父进程 live 自证：4 海严格未变；全局文件未变或仅其它 live 会话并发写（无标记）', () => {
  assert.equal(liveDiff1.seas.length, 0, '4 个 live 海的 data.json 变了：' + JSON.stringify(liveDiff1.seas))
  assert.equal(parentMarkers.length, 0, '变更的全局文件里检出本基准标记：' + JSON.stringify(parentMarkers))
})

/* ------------------------------ 汇总 ------------------------------ */
const strictClean = [r1, r2].filter((r) => r && r.live.unchanged).length
const liveAfter = snapshotLive()
const liveDiff2 = diffLive(afterRun, liveAfter)
const lateMarkers = markersInChangedGlobals(liveDiff2.global)
console.log(`\n—— 测试汇总 ——`)
console.log(`检查项：${passed} 过 / ${failed} 挂（临时目录 ${TMP}）`)
console.log(`live 4 海：严格未变=${liveDiff1.seas.length === 0}；全局文件：CLI 两跑严格未变 ${strictClean}/2 次；父进程快照严格未变=${liveDiff1.global.length === 0 && liveDiff2.global.length === 0}`)
if (liveDiff1.global.length || liveDiff2.global.length) {
  console.log(`全局运行文件变化（同机其它 live 会话并发写；无本基准标记 ${parentMarkers.length + lateMarkers.length} 个）：${JSON.stringify([...new Set([...liveDiff1.global, ...liveDiff2.global])])}`)
  console.log(`归属：CLI 内 selfProof + 无标记 + 4 海未变 + 父进程临时 HOME（homeIsTemp）→ 本基准未写 live 全局文件。`)
}
if (failed) { console.log(`\n结果：失败 ${failed} 项`); process.exit(1) }
console.log(`\n结果：全过（schema/子集/判分/隔离/确定性）`)
