#!/usr/bin/env node
/** C23b + T-P2-05 · 记忆数学 / 成功信号只读审计（不改 live、不写库）。
 * 用法：node scripts/audit-memory-math.mjs [--home <dir>] [--sea main] [--json] [--no-logs] [--since <ms|ISO>] */
import { readFileSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { signalsReport, TICK_EXPECTED_DAILY_FACTOR, TICK_EXPECTED_DAILY_FACTOR_CURRENT } from '../lib/signals.js'
const arg = (k, d = '') => { const i = process.argv.indexOf('--' + k); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : d }
const home = arg('home', homedir())
const sea = arg('sea', 'main')
const root = join(home, '.dsh', 'consciousness')
const p = join(root, 'seas', sea, 'data.json')
if (!existsSync(p)) { console.error('no data.json at ' + p); process.exit(2) }
const d = JSON.parse(readFileSync(p, 'utf8')); const pts = Array.isArray(d.points) ? d.points : []
const alive = pts.filter((x) => !x.dead && !x.archived)
const S = alive.map((x) => Number(x.strength) || 0)
const rc = alive.map((x) => Number(x.recallCount) || 0)
const over = alive.filter((x) => (Number(x.strength) || 0) > 3650)
const DECAY = 0.97, REFRESH = 1.6, PROB = 0.08
const factor = TICK_EXPECTED_DAILY_FACTOR
const sinceRaw = arg('since', '')
const since = sinceRaw ? (Number.isFinite(Number(sinceRaw)) ? Number(sinceRaw) : (Date.parse(sinceRaw) || 0)) : 0
const rep = signalsReport({ points: pts, root, sea, home, includeLogs: !process.argv.includes('--no-logs'), includeClocks: true, now: Date.now() })
const out = {
  generatedAt: new Date().toISOString(), path: p, total: pts.length, alive: alive.length,
  dead: pts.filter((x) => x.dead).length, archived: pts.filter((x) => !x.dead && x.archived).length,
  strength: { gt3650: over.length, max: Math.max(0, ...S), median: S.slice().sort((a, b) => a - b)[Math.floor(S.length / 2)] || 0, zero: S.filter((x) => !x).length },
  strengthGt3650Ids: over.slice(0, 12).map((x) => ({ id: Number(x.id), s: Number(x.strength), rc: Number(x.recallCount) || 0, born: x.born || 0 })),
  recallCount: {
    max: Math.max(0, ...rc), gt40: rc.filter((x) => x > 40).length,
    top: alive.map((x) => ({ id: Number(x.id), rc: Number(x.recallCount) || 0, s: Number(x.strength) || 0 })).sort((a, b) => b.rc - a.rc).slice(0, 8),
    note: 'T-P2-05：尚是旧混合值（命中+refresh）；报告里 legacyRecall 给出拆分预览，新事件不再进 recallCount',
  },
  tick: {
    decay: DECAY, refresh: REFRESH, refreshProb: PROB,
    modeDefault: String(process.env.C2_TICK_MODE || 'pure').toLowerCase() === 'current' ? 'current' : 'pure',
    expectedDailyFactor: +factor.toFixed(5),
    expectedDailyFactorCurrent: +TICK_EXPECTED_DAILY_FACTOR_CURRENT.toFixed(5),
    note: 'T-P2-05：默认 pure 纯衰减 strength×0.97/日（旧口径 1.01656/日，C2_TICK_MODE=current 可回退）；refresh 只写 refreshCount / 访问热度，不再改 recallCount 也不抬 strength（pure）',
  },
  signals: rep.signals,
  cardsWith: rep.cardsWith,
  legacyRecall: rep.legacyRecall,
  logDerived: rep.logDerived,
  clocks: rep.clocks,
  math: rep.math,
  codeFindings: {
    lapseStability: 'assets/retention.js 导出 → lib/reinforce.js lapsePoint（memory_doubt / 改口纠正走 lapse）',
    reinforceAlwaysSuccess: '已拆：hit/used 不改 strength；confirmed 走 success:true；lapsePoint 走 success:false（默认 shadow，C2_SIGNAL_LAPSE=on 才改 strength）',
    arousalUses: ['reinforce.js：hit/confirmed 不再给 arousal +0.1', 'decay.js/ageAndStability：strength 缺失时用 30+(arousal||5)*6', 'inject.js：mood = arousal/10（心境，未动）', 'fusion-governance 情绪回落另算'],
    recallCountClean: 'refresh 只写 refreshCount；old recallCount → legacyRecallCount（C2_SIGNAL_SPLIT=0 可关）',
    reviewHit: 'review=true 只记 hit（访问热度）；不再当“记住”/不动 strength',
    fsrs: '仍不启用完整 FSRS 调度；只借 S/D/R 与失败分支',
  },
  review: {
    evalDefault: 'research/回放/验收一律 review:false（scripts/backfill-accept + 抽问探针已改）',
    toolDefault: 'lib/tools.js memory_search 参数默认仍 true（该文件 T-P1-08 并行修改，本轮未动）；待接手者改为默认 false',
  },
}
if (since) { out.noteSince = since; }
if (process.argv.includes('--json')) process.stdout.write(JSON.stringify(out, null, 1) + '\n')
else {
  console.log(`记忆数学审计  alive=${out.alive}  dead=${out.dead}  archived=${out.archived}  strength>3650=${out.strength.gt3650}  max=${out.strength.max}  median=${out.strength.median}`)
  console.log(`旧 recallCount max=${out.recallCount.max}  >40=${out.recallCount.gt40}（混合值）`)
  console.log(`五信号：exposure=${out.signals.exposure}  hit=${out.signals.hit}  used=${out.signals.used}  confirmed=${out.signals.confirmed}  lapse=${out.signals.lapse}`)
  console.log(`legacy 拆分预览：${out.legacyRecall.wouldSplit} 张待拆；legacy>40=${out.legacyRecall.legacyGt40}  max=${out.legacyRecall.legacyMax}；拆后 recallCount>1 的卡 ${out.legacyRecall.recallGt1After}（拆前 ${out.legacyRecall.recallGt1Before}）`)
  if (out.logDerived) console.log(`日志回补：exposure ${out.logDerived.exposure.total}/${out.logDerived.exposure.cards}卡  used ${out.logDerived.used.total}/${out.logDerived.used.cards}卡  confirmed ${out.logDerived.confirmed.total}/${out.logDerived.confirmed.cards}卡  lapse ${out.logDerived.lapse.total}/${out.logDerived.lapse.cards}卡`)
  if (out.clocks) console.log(`四时钟：复核SLA ${out.clocks.reviewSla.total}（内部；overdue ${out.clocks.reviewSla.overdue}）  承诺due ${out.clocks.promiseDue.total}（urgent ${out.clocks.promiseDue.urgent}）  旧卡重遇 ${out.clocks.oldCardReencounter.total}  身份更新 ${out.clocks.identityUpdate.total}  → 用户侧本次可冒 ${out.clocks.surfaces.length}`)
  console.log(`tick: 默认 ${out.tick.modeDefault} = ×${out.tick.expectedDailyFactor}/日（旧口径 ×${out.tick.expectedDailyFactorCurrent}/日，C2_TICK_MODE=current 回退）；refresh 不再进 recallCount；lapseStability 已接失败分支`)
}
