#!/usr/bin/env node
/**
 * R-P2-09 · 回滚演练（只在临时沙箱；不碰 live）
 * =================================================
 * 演练两件事：
 *   A) L6 整卡旧：过「全卡实质断言 stale」闸 → 写 supersededBy/validUntil + supersedes 指针；
 *      按 revId 回滚 → data.json 逐字节回到修订前；raw 一字节不动；重复回滚被拒。
 *   B) L5 断言级：只把命中句标 stale，兄弟句保持 active、卡级 supersededBy/validUntil 不写；
 *      回滚后逐字节复原。
 *   C) live 根写守卫：appendRevision / applyBeliefRevision / rollbackRevision 对 live 根默认拒写。
 *
 * 用法：node scripts/belief-rollback-drill.mjs [--json]
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildAssertions } from '../lib/assertions.js'
import { cardSupersedeGate, planBeliefRevision } from '../lib/provenance.js'
import {
  appendRevision, applyBeliefRevision, isLiveRoot, readRevisionLog, rollbackRevision, verifyRevisionLog,
} from '../lib/belief-revisions.js'

const argv = process.argv.slice(2)
const asJson = argv.includes('--json')
const sha = (b) => createHash('sha256').update(b).digest('hex')
const T1 = Date.UTC(2026, 11, 28, 10, 0, 0)
const T2 = Date.UTC(2026, 11, 30, 10, 0, 0)
const sea = 'main'
const root = mkdtempSync(join(tmpdir(), 'shihai-belief-rollback-'))
const checks = []

function check(name, ok, detail = '') {
  checks.push({ name, ok: !!ok, detail: String(detail || '').slice(0, 160) })
}

function buildBase() {
  const oldPrice = {
    id: 1, kind: 'fact', title: '旧价格', text: '价格 100 元。', imp: 0.7, arousal: 3, polarity: 0,
    born: T1, bornEstimated: false, learnedAt: T1, validFrom: T1, validUntil: null,
    factKey: 'test.price', entities: ['价格'], category: ['事实'],
    evidenceRef: { file: '2026-12-30.jsonl', line: 1, quote: '价格 100 元', attribution: 'user' },
    evidenceSource: 'user', provenance: 'quote', sourceClass: 'user', writer: 'main',
    assertions: buildAssertions('价格 100 元。'),
  }
  const newPrice = {
    id: 2, kind: 'fact', title: '新价格', text: '价格改成 120 元。', imp: 0.7, arousal: 3, polarity: 0,
    born: T2, bornEstimated: false, learnedAt: T2, validFrom: T2, validUntil: null,
    factKey: 'test.price', entities: ['价格'], category: ['事实'],
    evidenceRef: { file: '2026-12-30.jsonl', line: 2, quote: '价格改成 120 元', attribution: 'user' },
    evidenceSource: 'user', provenance: 'quote', sourceClass: 'user', writer: 'main',
    assertions: buildAssertions('价格改成 120 元。'),
  }
  const oldMulti = {
    id: 3, kind: 'fact', title: '住处与习惯', text: '他住在济南。他每天抽两包烟。', imp: 0.7, arousal: 3, polarity: 0,
    born: T1, bornEstimated: false, learnedAt: T1, validFrom: T1, validUntil: null,
    factKey: 'he.city', entities: ['济南', '烟'], category: ['事实'],
    evidenceRef: { file: '2026-12-30.jsonl', line: 3, quote: '他住在济南', attribution: 'user' },
    evidenceSource: 'user', provenance: 'quote', sourceClass: 'user', writer: 'main',
    assertions: buildAssertions('他住在济南。他每天抽两包烟。'),
  }
  const newCity = {
    id: 4, kind: 'fact', title: '搬到青岛', text: '他搬到青岛了。', imp: 0.7, arousal: 3, polarity: 0,
    born: T2, bornEstimated: false, learnedAt: T2, validFrom: T2, validUntil: null,
    factKey: 'he.city', entities: ['青岛'], category: ['事实'],
    evidenceRef: { file: '2026-12-30.jsonl', line: 4, quote: '他搬到青岛了', attribution: 'user' },
    evidenceSource: 'user', provenance: 'quote', sourceClass: 'user', writer: 'main',
    assertions: buildAssertions('他搬到青岛了。'),
  }
  return { version: 1, points: [oldPrice, newPrice, oldMulti, newCity], edges: [], stats: { points: 4, edges: 0 } }
}

const rawRows = [
  { at: T1, who: 'user', text: '价格 100 元。', attribution: 'user' },
  { at: T2, who: 'user', text: '价格改成 120 元。', attribution: 'user' },
  { at: T1, who: 'user', text: '他住在济南。他每天抽两包烟。', attribution: 'user' },
  { at: T2, who: 'user', text: '他搬到青岛了。', attribution: 'user' },
  { at: T2, who: 'memory', text: '旧证据回写。', attribution: 'memory' },
]
const rawOf = (ref) => {
  const r = rawRows[Number(ref && ref.line) - 1]
  return r ? { ...r } : null
}

let result = null
try {
  const dataPath = join(root, 'seas', sea, 'data.json')
  const rawDir = join(root, 'seas', sea, 'raw')
  mkdirSync(rawDir, { recursive: true })
  const rawFile = join(rawDir, '2026-12-30.jsonl')
  writeFileSync(rawFile, rawRows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8')
  const base = buildBase()
  writeFileSync(dataPath, JSON.stringify(base, null, 1), 'utf8')
  const rawSha0 = sha(readFileSync(rawFile))
  const dataSha0 = sha(readFileSync(dataPath))

  // ---- 影子评估：先确认自动层 0 写入 ----
  const shadow = planBeliefRevision({
    newCard: base.points[1], oldCards: [base.points[0]], now: T2, rawOf,
    env: { DSH_BELIEF_MODE: 'auto' },
  })
  check('shadow: 即使 env=auto 也降级 shadow', shadow.mode === 'shadow' && shadow.downgraded === true, JSON.stringify({ mode: shadow.mode, requested: shadow.requestedMode }))
  check('shadow: writes=0', shadow.writes === 0, String(shadow.writes))
  check('shadow: 不会改 data（字节不变）', sha(readFileSync(dataPath)) === dataSha0)

  // ---- A) L6 整卡旧 + 回滚 ----
  const gate = cardSupersedeGate(base.points[0], base.points[1], { mode: 'manual', now: T2 })
  check('L6 gate: 单断言旧卡全旧 → 允许整卡盖', gate.allow === true && gate.action === 'L6', gate.reason)
  const revA = applyBeliefRevision({
    root, sea, newId: 2, oldId: 1, now: T2, backup: false, mode: 'manual', cardLevel: true, gate,
    why: '演练：价格 100→120（明确 E0 改口，全卡唯一断言 stale）',
    gates: ['G0', 'G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7'], ev: ['2026-12-30.jsonl#L2:user:0-0'],
    revId: 'rev-drill-A',
  })
  check('L6 apply: 成功', revA.ok === true, revA.error || revA.revId)
  let d1 = JSON.parse(readFileSync(dataPath, 'utf8'))
  const p1 = d1.points.find((p) => p.id === 1), p2 = d1.points.find((p) => p.id === 2)
  check('L6 apply: 旧卡 supersededBy/validUntil 落盘', p1.supersededBy === 2 && Number(p1.validUntil) === T2, JSON.stringify({ sb: p1.supersededBy, vu: p1.validUntil }))
  check('L6 apply: 新卡 supersedes 指回旧卡', Array.isArray(p2.supersedes) && p2.supersedes.includes(1), JSON.stringify(p2.supersedes))
  check('L6 apply: 旧卡断言标 stale', Array.isArray(p1.assertions) && p1.assertions.every((a) => a.state === 'stale'))
  const dataShaAfterA = sha(readFileSync(dataPath))
  check('L6 apply: raw 未动', sha(readFileSync(rawFile)) === rawSha0)

  const dryA = rollbackRevision({ root, sea, revId: 'rev-drill-A', apply: false, now: T2 + 1 })
  check('rollback A dry-run: 不写盘', dryA.ok === true && sha(readFileSync(dataPath)) === dataShaAfterA, dryA.error || '')
  const rbA = rollbackRevision({ root, sea, revId: 'rev-drill-A', apply: true, now: T2 + 2 })
  check('rollback A: 成功', rbA.ok === true, rbA.error || rbA.rollbackId)
  const dataShaAfterRbA = sha(readFileSync(dataPath))
  check('rollback A: data.json 逐字节回到修订前', dataShaAfterRbA === dataSha0, dataSha0.slice(0, 12) + ' → ' + dataShaAfterRbA.slice(0, 12))
  check('rollback A: raw 仍未动', sha(readFileSync(rawFile)) === rawSha0)
  let rbAgain = rollbackRevision({ root, sea, revId: 'rev-drill-A', apply: true, now: T2 + 3 })
  check('rollback A: 重复回滚被拒', rbAgain.ok === false && rbAgain.error === 'already-rolled-back', rbAgain.error || '')

  // ---- B) L5 断言级（只标命中句）+ 回滚 ----
  let d2 = JSON.parse(readFileSync(dataPath, 'utf8'))
  const oldM = d2.points.find((p) => p.id === 3)
  const a1 = oldM.assertions[0].aid, a2 = oldM.assertions[1].aid
  const revB = applyBeliefRevision({
    root, sea, newId: 4, oldId: 3, now: T2 + 10, backup: false, mode: 'manual', cardLevel: false,
    staleAids: [a1], why: '演练：只改「他住在济南」这一句；烟那句不动',
    gates: ['G0', 'G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7'], ev: ['2026-12-30.jsonl#L4:user:0-0'], revId: 'rev-drill-B',
  })
  check('L5 apply: 成功', revB.ok === true, revB.error || revB.revId)
  let d3 = JSON.parse(readFileSync(dataPath, 'utf8'))
  const oldM2 = d3.points.find((p) => p.id === 3), newC2 = d3.points.find((p) => p.id === 4)
  check('L5 apply: 只命中句 stale、兄弟句 active', oldM2.assertions[0].state === 'stale' && oldM2.assertions[1].state === 'active', JSON.stringify(oldM2.assertions.map((a) => a.state)))
  check('L5 apply: 不写卡级 supersededBy/validUntil', oldM2.supersededBy === undefined && oldM2.validUntil == null && newC2.supersedes === undefined, JSON.stringify({ sb: oldM2.supersededBy, vu: oldM2.validUntil }))
  const dataShaAfterB = sha(readFileSync(dataPath))
  const rbB = rollbackRevision({ root, sea, revId: 'rev-drill-B', apply: true, now: T2 + 11 })
  check('rollback B: 成功', rbB.ok === true, rbB.error || rbB.rollbackId)
  const dataShaAfterRbB = sha(readFileSync(dataPath))
  check('rollback B: data.json 逐字节回到修订前', dataShaAfterRbB === dataSha0, dataSha0.slice(0, 12) + ' → ' + dataShaAfterRbB.slice(0, 12))
  check('rollback B: raw 仍未动', sha(readFileSync(rawFile)) === rawSha0)

  // ---- C) 账本链 + live 守卫 ----
  const log = readRevisionLog(root, sea)
  const verify = verifyRevisionLog(root, sea)
  check('账本: 2 revise + 2 rollback，哈希链完整', log.lines.length === 4 && verify.ok === true, JSON.stringify({ n: log.lines.length, ok: verify.ok, broken: verify.broken.length }))
  check('账本: 不存正文（只状态快照）', !log.lines.some((r) => JSON.stringify(r).includes('他每天抽两包烟') || JSON.stringify(r).includes('价格改成')))
  const live = join(homedir(), '.dsh', 'consciousness')
  const liveGuard = isLiveRoot(live) &&
    appendRevision(live, 'main', { type: 'revise', revId: 'x' }, { allowLive: false }).error === 'live-root-guard' &&
    applyBeliefRevision({ root: live, sea: 'main', oldId: 1, newId: 2, cardLevel: true }).error === 'live-root-guard' &&
    rollbackRevision({ root: live, sea: 'main', revId: 'rev-drill-A', apply: true, allowLive: false }).error === 'live-root-guard'
  check('live 根守卫: append/apply/rollback 默认拒写', liveGuard)

  const pass = checks.every((c) => c.ok)
  result = { ok: pass, at: new Date().toISOString(), root, sea, dataPath: 'seas/main/data.json', rawTouched: false, checks }
} catch (e) {
  result = { ok: false, error: String((e && e.stack) || e), checks }
  process.exitCode = 1
} finally {
  try { rmSync(root, { recursive: true, force: true }) } catch {}
}

if (asJson) console.log(JSON.stringify(result, null, 2))
else {
  for (const c of (result.checks || [])) console.log((c.ok ? 'PASS ' : 'FAIL ') + c.name + (c.detail ? '  [' + c.detail + ']' : ''))
  console.log((result.ok ? 'PASS' : 'FAIL') + ' 回滚演练：' + (result.checks || []).filter((c) => c.ok).length + '/' + (result.checks || []).length + ' 项通过；临时沙箱已清理，live 未写')
}
process.exit(result && result.ok ? 0 : 1)
