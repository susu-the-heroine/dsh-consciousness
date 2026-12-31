/**
 * 2026-12-28 全修：三守恒运行态验收（临时 HOME/临时 root；不碰 live/不重启 DSH）
 * 覆盖：默认 on、每海 turns/ledger、真实轮 start/close + 轮后审计 + 告警落盘、
 * 写闸（add/promise/annotate/archive/supersede/date/import/身份）、proposal address/basis/限频、离线体检。
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  ensureLayout, layout, layoutFor, writeJsonAtomic, readJson, readJsonl,
} from '../lib/fusion-root.js'
import {
  kernelMode, conservationMode,
} from '../lib/fusion-kernel.js'
import { writeGateMode, preWriteCheck, gateMemoryWrite, recordMemoryWrite, guardIdentityWrite } from '../lib/fusion-writegate.js'
import {
  conservationSummary, readConservationLedger, readConservationAlarms, autoWriteStopped, clearAutoWriteStop,
  runOfflineCheck, identityView, runGovernanceSweep, readLegacyPersonality, guardIdentityWrite as conservationGuard,
} from '../lib/fusion-conservation.js'
import { ensureSea } from '../lib/fusion-root.js'
import { recordTurnOpen, recordTurnClose, runtimeState, captureBefore, runPostTurnAudit, expectedStrengthFloor } from '../lib/fusion-runtime.js'
import { readTurns, readTurnsForSea, readAllTurns, latestTurn, turnFileFor } from '../lib/fusion-turn.js'
import { createProposal, approveProposal, validateBasis } from '../lib/fusion-proposals.js'

const temp = () => mkdtempSync(join(tmpdir(), 'fusion-cons-rt-'))
function seed(root, { points = [{ id: 1, title: '卡1', text: '内容1', strength: 10 }, { id: 2, title: '卡2', text: '内容2', strength: 10, rule: true }], identity = null } = {}) {
  const l = ensureLayout(root)
  writeJsonAtomic(join(l.identity, 'identity.json'), identity || { version: 3, name: '阿甲', relationship: '老板', tone: { style: '短', address: '你' }, boundaries: [], goals: ['g1'], projects: [] })
  writeJsonAtomic(join(l.identity, 'persona.json'), { text: '人格' })
  writeFileSync(join(l.identity, 'identity.jsonl'), '')
  writeFileSync(join(l.identity, 'self.jsonl'), '')
  writeFileSync(join(l.identity, 'narrative.jsonl'), '')
  writeFileSync(join(l.identity, 'episodes.jsonl'), '')
  writeJsonAtomic(join(l.evidence, 'data.json'), { points, edges: [] })
  writeFileSync(join(l.raw, '2026-12-28.jsonl'), JSON.stringify({ at: 1, who: 'user', text: '原话' }) + '\n')
  return l
}

test('默认 on/enforce；显式 off/shadow 仍可关；所有入口一致', () => {
  assert.equal(kernelMode({}), 'on')
  assert.equal(conservationMode({}), 'enforce')
  const m = writeGateMode({})
  assert.equal(m.kernel, 'on'); assert.equal(m.conservation, 'enforce'); assert.equal(m.active, true); assert.equal(m.enforce, true)
  assert.equal(runtimeState({}).turnsConnected, true)
  assert.equal(kernelMode({ C2_KERNEL: 'off' }), 'off')
  assert.equal(conservationMode({ C2_KERNEL: 'off' }), 'shadow')
  const off = writeGateMode({ C2_KERNEL: 'off' })
  assert.equal(off.active, false); assert.equal(off.enforce, false)
  assert.equal(writeGateMode({ C2_KERNEL: 'shadow' }).enforce, false)
  assert.equal(writeGateMode({ C2_KERNEL: 'shadow' }).active, true)
})

test('每海 turns：main 旧路径 / 非 main 独立；prevTurnId 按海；readAllTurns 汇总', () => {
  const root = temp()
  try {
    seed(root)
    // 固定这一轮的时间，避免测试在本地 00:00 跨日时把 turn 写进新一天的文件、断言却查旧一天。
    const at = new Date()
    const a1 = recordTurnOpen({ root, sid: 'sa', query: 'a1', out: '', mode: 'on', sea: 'alpha', at })
    const a2 = recordTurnOpen({ root, sid: 'sa', query: 'a2', out: '', mode: 'on', sea: 'alpha', at })
    const m1 = recordTurnOpen({ root, sid: 'sm', query: 'm1', out: '', mode: 'on', at })
    assert.ok(a1 && a2 && m1)
    assert.ok(existsSync(turnFileFor(root, at, 'alpha')))
    assert.equal(turnFileFor(root, at, 'alpha').includes(join('seas', 'alpha', 'ops', 'turns')), true)
    assert.equal(turnFileFor(root, at, 'main').includes(join('ops', 'turns')), true)
    const mainRows = readTurnsForSea(root, 'main')
    const alphaRows = readTurnsForSea(root, 'alpha')
    assert.equal(mainRows.length, 1)
    assert.equal(alphaRows.length, 2)
    assert.equal(mainRows[0].turnId, m1)
    assert.equal(alphaRows[1].turnId, a2)
    assert.equal(alphaRows[1].prevTurnId, a1, '同海 prev 指向上一轮')
    assert.equal(alphaRows[0].prevTurnId, null, '非 main 首轮 prev 不应拿 main 的')
    assert.equal(readAllTurns(root).length, 3)
    assert.equal(latestTurn(root, { sea: 'alpha' }).turnId, a2)
    assert.equal(latestTurn(root).turnId, m1)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('真实轮：open→删卡→close → 轮后审计 P0、告警/停自动写、ledger、turn 指针', () => {
  const root = temp()
  try {
    const l = seed(root)
    const tid = recordTurnOpen({ root, sid: 's1', query: '测试', out: '注入', mode: 'on' })
    assert.ok(tid)
    // 模拟本轮把规矩卡 #2 删了（残差 10）
    writeJsonAtomic(join(l.evidence, 'data.json'), { points: [{ id: 1, title: '卡1', text: '内容1', strength: 10 }], edges: [] })
    const closed = recordTurnClose({ root, sid: 's1', reply: '回话', replyRef: { file: '2026-12-28.jsonl', line: 1 } })
    assert.equal(closed, tid)
    const t = readTurnsForSea(root, 'main').find((x) => x.turnId === tid)
    assert.equal(t.state, 'closed')
    assert.equal(t.missing.includes('conservation.runtime'), false, '审计已跑，不再挂 missing')
    assert.equal(t.conservation.verdicts.length, 3, 'id/mem/emo 三条 verdict')
    assert.equal(t.conservation.refs.length, 3)
    assert.equal(t.alarms.some((x) => x.level === 'P0' && x.kind === 'mem'), true)
    const led = readConservationLedger(root, 'main')
    assert.equal(led.filter((r) => r.turnId === tid).length, 3)
    assert.equal(led.find((r) => r.kind === 'mem').verdict, 'block')
    assert.equal(led.find((r) => r.kind === 'mem').code, 'card-residual-p0')
    assert.equal(led.find((r) => r.kind === 'mem').evidenceRefs.includes('2'), true)
    const alarms = readConservationAlarms(root, 'main', 20)
    assert.equal(alarms.some((a) => a.level === 'P0' && a.code === 'card-residual-p0'), true)
    assert.equal(autoWriteStopped(root, 'main').stopped, true)
    // P0 后自动写被停；显式 user 工具仍可写
    const auto = preWriteCheck({ args: { title: '自动写' }, actor: 'model', root, sea: 'main' })
    assert.equal(auto.ok, false)
    assert.equal(auto.code, 'conservation-auto-stop')
    const user = gateMemoryWrite({ op: 'memory-promise', actor: 'user', root, sea: 'main', args: { what: '答应' }, receipt: { promiseAction: 'add', what: '答应' }, after: { kind: 'promise', promiseWhat: '答应' } })
    assert.equal(user.ok, true)
    // 阈值文件已落盘
    assert.equal(existsSync(join(l.state, 'thresholds.json')), true)
    assert.equal(existsSync(join(l.state, 'conservation-alarms.jsonl')), true)
    clearAutoWriteStop(root, 'main')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('身份轨迹：无 basis 改 protected → warn + P1；有 basis 的提案批准 → equiv', () => {
  const root = temp()
  try {
    const l = seed(root)
    const tid = recordTurnOpen({ root, sid: 's1', query: 'q', out: '', mode: 'on' })
    writeJsonAtomic(join(l.identity, 'identity.json'), { version: 4, name: '阿乙', relationship: '老板', tone: { style: '短', address: '你' }, boundaries: [], goals: ['g1'], projects: [] })
    recordTurnClose({ root, sid: 's1', reply: 'r', replyRef: { file: '2026-12-28.jsonl', line: 1 } })
    const idRow = readConservationLedger(root, 'main').find((r) => r.kind === 'id' && r.turnId === tid)
    assert.equal(idRow.verdict, 'warn')
    assert.equal(idRow.code, 'identity-unregistered-change')
    assert.equal(readConservationAlarms(root, 'main', 20).some((a) => a.level === 'P1' && a.kind === 'id'), true)
  } finally { rmSync(root, { recursive: true, force: true }) }
  const root2 = temp()
  try {
    const l = seed(root2)
    const tid = recordTurnOpen({ root: root2, sid: 's2', query: 'q', out: '', mode: 'on' })
    // 本机 live 做法：人批提案 → identity.jsonl 带 basis
    const c = createProposal(root2, { target: 'identity', diff: { address: '新称呼' }, basis: [{ cardId: 1 }] })
    assert.equal(c.ok, true)
    const a = approveProposal(root2, c.proposal.id, { approvedBy: 'user' })
    assert.equal(a.ok, true)
    const saved = readJson(join(l.identity, 'identity.json'))
    assert.equal(saved.tone.address, '新称呼', 'address 写进 tone.address')
    assert.equal(saved.address, undefined, '不写顶层 address')
    assert.equal(readJsonl(join(l.identity, 'identity.jsonl')).slice(-1)[0].diff.tone.address, '新称呼')
    recordTurnClose({ root: root2, sid: 's2', reply: 'r', replyRef: { file: '2026-12-28.jsonl', line: 1 } })
    const idRow = readConservationLedger(root2, 'main').find((r) => r.kind === 'id' && r.turnId === tid)
    assert.equal(idRow.verdict, 'equiv')
    assert.equal(idRow.code, 'identity-user-authorized')
    const led = readConservationLedger(root2, 'main')
    assert.equal(led.some((r) => r.code === 'identity-approve-gate'), true)
    assert.equal(led.some((r) => r.code === 'identity-proposal-approved'), true)
  } finally { rmSync(root2, { recursive: true, force: true }) }
})

test('身份写闸：model 直改 protected 被拒并落账；user 可改；守卫可被写者调用', () => {
  const root = temp()
  try {
    seed(root)
    const before = { name: '阿甲', tone: { address: '你' } }
    const after = { name: '阿乙', tone: { address: '你' } }
    const g = guardIdentityWrite({ before, after, actor: 'model', root, sea: 'main' })
    assert.equal(g.ok, false)
    assert.equal(g.code, 'identity-protected')
    const led = readConservationLedger(root, 'main')
    assert.equal(led.some((r) => r.kind === 'id' && r.verdict === 'block' && r.code === 'identity-protected'), true)
    assert.equal(readConservationAlarms(root, 'main', 20).some((a) => a.level === 'P0'), true)
    clearAutoWriteStop(root, 'main')
    const u = guardIdentityWrite({ before, after, actor: 'user', root, sea: 'main' })
    assert.equal(u.ok, true)
    assert.equal(readConservationLedger(root, 'main').some((r) => r.kind === 'id' && r.verdict === 'ok' && r.code === 'ok'), true)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('提案：basis 不可解析拒绝；address→tone.address；自动提案只 growth + 30 分钟限频；tone.style 可批', () => {
  const root = temp()
  try {
    seed(root)
    // basis 指向不存在的卡/raw → 拒绝
    assert.equal(validateBasis(root, 'main', [{ cardId: 999 }]).ok, false)
    assert.equal(validateBasis(root, 'main', [{ rawRef: { file: '2026-12-28.jsonl', line: 9 } }]).ok, false)
    assert.equal(validateBasis(root, 'main', [{ cardId: 1 }]).ok, true)
    assert.equal(validateBasis(root, 'main', [{ cardId: 1, rawRef: { file: '2026-12-28.jsonl', line: 1 } }]).ok, true)
    const bad = createProposal(root, { target: 'identity', diff: { name: '阿乙' }, basis: [{ cardId: 999 }] })
    assert.equal(bad.ok, false)
    // 自动提案限 growth
    const autoBad = createProposal(root, { target: 'identity', diff: { name: '自动改' }, basis: [{ cardId: 1 }], source: 'auto' })
    assert.equal(autoBad.ok, false)
    const autoOk = createProposal(root, { target: 'identity', diff: { goals: ['g1', 'g2'] }, basis: [{ cardId: 1 }], source: 'auto', turnId: null })
    assert.equal(autoOk.ok, true)
    const autoAgain = createProposal(root, { target: 'identity', diff: { goals: ['g3'] }, basis: [{ cardId: 1 }], source: 'auto' })
    assert.equal(autoAgain.ok, false, '30 分钟最多 1 条')
    assert.equal(autoAgain.errors.some((e) => /rate limit/.test(e)), true)
    // tone.style 人工批可走
    const style = createProposal(root, { target: 'identity', diff: { tone: { style: '更短' } }, basis: [{ cardId: 1 }] })
    assert.equal(style.ok, true)
    const ap = approveProposal(root, style.proposal.id, { approvedBy: 'user' })
    assert.equal(ap.ok, true)
    assert.equal(readJson(join(layout(root).identity, 'identity.json')).tone.style, '更短')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('写闸覆盖：add 规矩自动写拦、promise 仅本人、supersede/import 要收据、archive/date 记账；每海 ledger', () => {
  const root = temp()
  try {
    seed(root)
    // memory_add 自动造规矩 → 拦
    const rule = preWriteCheck({ args: { rule: true, title: '新规矩' }, actor: 'model', root, sea: 'main' })
    assert.equal(rule.ok, false)
    assert.equal(rule.code, 'setting-auto-write')
    // promise：model 直写拦；user 显式工具放行
    const pm = gateMemoryWrite({ op: 'memory-promise', actor: 'model', root, sea: 'main', after: { kind: 'promise', promiseWhat: 'x' } })
    assert.equal(pm.ok, false); assert.equal(pm.code, 'setting-auto-write')
    const pu = gateMemoryWrite({ op: 'memory-promise', actor: 'user', root, sea: 'main', args: { what: 'x' }, receipt: { promiseAction: 'add', what: 'x' }, after: { kind: 'promise', promiseWhat: 'x' } })
    assert.equal(pu.ok, true); assert.equal(pu.verdict, 'ok')
    // supersede：无收据拦；有收据放行
    const s0 = gateMemoryWrite({ op: 'memory-supersede', root, sea: 'main' })
    assert.equal(s0.ok, false); assert.equal(s0.code, 'supersede-no-receipt')
    const s1 = gateMemoryWrite({ op: 'memory-supersede', root, sea: 'main', receipt: { supersede: true, ids: [2] }, evidenceRefs: [2] })
    assert.equal(s1.ok, true)
    // import：无 to 收据拦；有则放行
    assert.equal(gateMemoryWrite({ op: 'memory-import', root, sea: 'main' }).ok, false)
    assert.equal(gateMemoryWrite({ op: 'memory-import', root, sea: 'main', receipt: { to: '新海' } }).ok, true)
    // archive/date 记账
    assert.equal(gateMemoryWrite({ op: 'memory-archive', actor: 'model', root, sea: 'main', receipt: { archive: true, ids: [1] } }).ok, true)
    assert.equal(gateMemoryWrite({ op: 'memory-date', actor: 'user', root, sea: 'main', receipt: { date: { id: 1, before: 0, after: 1 } } }).ok, true)
    // 每海 ledger：alpha 的写闸落 seas/alpha/ledger
    const a = gateMemoryWrite({ op: 'memory-promise', actor: 'user', root, sea: 'alpha', args: { what: 'y' }, receipt: { promiseAction: 'add', what: 'y' }, after: { kind: 'promise', promiseWhat: 'y' } })
    assert.equal(a.ok, true)
    assert.ok(existsSync(join(root, 'seas', 'alpha', 'ledger', 'conservation.jsonl')))
    assert.equal(readConservationLedger(root, 'alpha').length, 1)
    assert.equal(readConservationLedger(root, 'main').length >= 6, true)
    assert.equal(conservationSummary(root, 'alpha').total, 1)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('写回执：recordMemoryWrite 挂本海 open turn + ledger；off 时完全不生效', () => {
  const root = temp()
  try {
    seed(root)
    const tid = recordTurnOpen({ root, sid: 'sx', query: 'q', out: '', mode: 'on', sea: 'alpha' })
    const r = recordMemoryWrite({ root, sea: 'alpha', cardId: 77, kind: 'fact', receipt: '#77', title: '标题' })
    assert.equal(r.turnId, tid); assert.equal(r.writes, true); assert.equal(r.ledger, true)
    const t = readTurnsForSea(root, 'alpha').find((x) => x.turnId === tid)
    assert.equal(t.writes.length, 1); assert.equal(t.writes[0].id, 77)
    assert.equal(recordMemoryWrite({ root, sea: 'alpha', cardId: 1, env: { C2_KERNEL: 'off' } }), null)
    assert.equal(readConservationLedger(root, 'main').length, 0, 'alpha 写入不落 main')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('离线体检汇总：ledger/告警/阈值/offline 字段齐全；不冒充实时', () => {
  const root = temp()
  try {
    seed(root)
    const tid = recordTurnOpen({ root, sid: 's1', query: 'q', out: '', mode: 'on' })
    recordTurnClose({ root, sid: 's1', reply: 'r', replyRef: { file: '2026-12-28.jsonl', line: 1 } })
    const oc = runOfflineCheck(root, 'main')
    assert.equal(oc.sea, 'main')
    assert.equal(oc.runtime, 'ledger_only')
    assert.equal(oc.ledger.total >= 3, true)
    assert.equal(oc.offline.judgeBox, true)
    assert.equal(oc.alarms.total >= 0, true)
    assert.equal(oc.thresholds.memory.singleP0, 0.10)
    assert.equal(typeof tid, 'string')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('governance sweep（可测函数）：每海 tick + 24h 幂等 + C2_NO_GOVERNANCE 跳过', async () => {
  const root = temp()
  try {
    seed(root)
    ensureSea(root, 'alpha', { name: '甲', relationship: '朋友' })
    writeJsonAtomic(join(layoutFor(root, 'alpha').evidence, 'data.json'), { points: [{ id: 1, title: 'a', text: 'a', kind: 'fact', strength: 30, arousal: 5, recallCount: 0 }], edges: [] })
    const now = new Date(2026, 11, 28, 10, 0, 0, 0).getTime()
    const s1 = await runGovernanceSweep({ root, now, allowNoLegacy: true })
    assert.equal(s1.ok, true)
    assert.equal(s1.ran, 2, 'main + alpha 各跑一次')
    assert.equal(existsSync(join(layout(root).state, 'governance', 'main.json')), true)
    assert.equal(existsSync(join(layout(root).state, 'governance', 'alpha.json')), true, 'governance 状态在根 state/governance/<sea>.json（按海分文件）')
    const p1 = readJson(join(layout(root).evidence, 'data.json')).points[0]
    assert.notEqual(p1.strength, 30, '日衰减/刷新确实改了强度')
    const s2 = await runGovernanceSweep({ root, now: now + 3600 * 1000, allowNoLegacy: true })
    assert.equal(s2.ran, 0, '24h 内再跑幂等')
    const s3 = await runGovernanceSweep({ root, now, env: { C2_NO_GOVERNANCE: '1' } })
    assert.equal(s3.skipped, 'C2_NO_GOVERNANCE')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('旧 personality-state：只归档展示（不参与写闸）；conservation.guardIdentityWrite 兼容 hardGate', () => {
  const root = temp()
  try {
    seed(root)
    writeJsonAtomic(join(layout(root).identity, 'personality-state.json'), {
      memoryIds: ['a', 'b', 'c'], boundary: [], rulesVersion: 1, rulesDigest: 'deadbeef', judgment: { x: 1 }, at: '2026-12-16T00:00:00Z',
    })
    const lp = readLegacyPersonality(root, 'main')
    assert.equal(lp.present, true)
    assert.equal(lp.memoryIds, 3)
    assert.equal(lp.rulesVersion, 1)
    assert.equal(lp.rulesDigest, 'deadbeef')
    const oc = runOfflineCheck(root, 'main')
    assert.equal(oc.legacyPersonality.present, true)
    assert.match(oc.legacyPersonality.note, /只归档|不参与/)
    // 旧快照存在不影响身份写闸：model 改 name 仍拦；user 放行
    const before = { name: '阿甲', tone: { address: '你' } }
    const bad = conservationGuard({ actor: 'model', source: 'auto', before: { identity: before }, after: { identity: { name: '阿乙', tone: { address: '你' } } } })
    assert.equal(bad.verdict, 'block')
    assert.equal(bad.code, 'identity-protected')
    const good = conservationGuard({ actor: 'user', source: 'panel', before: { identity: before }, after: { identity: { name: '阿乙', tone: { address: '你' } } } })
    assert.equal(good.verdict, 'ok')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

/* ========================= H28（2026-12-28 22:07 误报 P0 事故）回归 ========================= */

test('H28-1 事故复现：>MAX_STABILITY 旧强度被 recall 夹到 3650 → 不 P0、不熔断（139/228 真实数值）', () => {
  const root = temp()
  try {
    const l = seed(root, {
      points: [
        { id: 139, title: '算得上比较不错了', text: 'x', strength: 4928.78, recallCount: 2012 },
        { id: 228, title: '他会一直陪着我', text: 'y', strength: 7886.04, recallCount: 208 },
        { id: 1, title: '长一', text: '', strength: 30 },
        { id: 2, title: '长二', text: '', strength: 30 },
        { id: 3, title: '长三', text: '', strength: 30 },
      ],
    })
    // 合法下限函数：超上限旧值被夹到 3650 合法；未夹顶的异常下降仍按原值；治理衰减按 ×0.97。
    assert.equal(expectedStrengthFloor(4928.78, 3650), 3650)
    assert.equal(expectedStrengthFloor(7886.04, 3650), 3650)
    assert.equal(expectedStrengthFloor(7886.04, 7000), 7886.04, '未夹顶的 7886→7000 仍按原值（P0）')
    assert.equal(expectedStrengthFloor(7886.04, 7000, { ticked: true, decayFactor: 0.97 }), 7886.04 * 0.97)
    assert.equal(expectedStrengthFloor(7886.04, 3650, { ticked: true, decayFactor: 0.97 }), 3650)
    assert.equal(expectedStrengthFloor(100, 97, { ticked: true, decayFactor: 0.97 }), 97)
    const tid = recordTurnOpen({ root, sid: 'h28-1', query: '他以前开什么车', out: '注入', mode: 'on' })
    assert.ok(tid)
    // 模拟 22:06:56 memory_search 命中 5 张：#139/#228 超过上限被 reinforce 夹回 3650；另 3 张 30→48（上涨）。
    const d = readJson(join(l.evidence, 'data.json'))
    for (const p of d.points) {
      if (p.id === 139 || p.id === 228) { p.strength = 3650; p.recallCount = (p.recallCount || 0) + 1; p.lastSeen = Date.now() }
      else { p.strength = 48; p.recallCount = 1; p.lastSeen = Date.now() }
    }
    writeJsonAtomic(join(l.evidence, 'data.json'), d)
    const closed = recordTurnClose({ root, sid: 'h28-1', reply: '回话', replyRef: { file: '2026-12-28.jsonl', line: 1 } })
    assert.equal(closed, tid)
    const led = readConservationLedger(root, 'main')
    const row = led.find((r) => r.turnId === tid && r.kind === 'mem')
    assert.equal(row.verdict, 'ok', '合法夹顶不能 P0：' + JSON.stringify(row))
    assert.equal(row.code, 'ok')
    assert.deepEqual(row.evidenceRefs, [], '证据里不应再出现 139/228')
    assert.equal(row.metrics.p0, 0)
    assert.equal(row.metrics.p1, 0)
    assert.equal(row.metrics.grown, 3, '3 张上涨仍记 grown')
    assert.equal(row.metrics.capped, 2, '2 张被夹顶记 capped')
    assert.equal(row.metrics.tick, 0)
    assert.equal(row.metrics.maxResidual, 0)
    const t = readTurnsForSea(root, 'main').find((x) => x.turnId === tid)
    assert.equal(t.alarms.length, 0, '不应有 P0/P1 告警')
    assert.equal(t.conservation.verdicts.find((v) => v.kind === 'mem').verdict, 'ok')
    assert.equal(readConservationAlarms(root, 'main', 20).length, 0)
    assert.equal(autoWriteStopped(root, 'main').stopped, false, '不触发自动写熔断')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('H28-2 异常下降仍 P0 + auto-stop 触发/到期/clear；缺卡仍 P0', () => {
  const root = temp()
  try {
    const l = seed(root, { points: [{ id: 1, title: '甲', text: '', strength: 100 }, { id: 2, title: '乙', text: '', strength: 100 }] })
    const tid = recordTurnOpen({ root, sid: 'h28-2', query: 'q', out: 'inj', mode: 'on' })
    // 未声明/异常下降：100 → 50（无治理 tick、不夹顶）→ 残差 50 → P0
    const d = readJson(join(l.evidence, 'data.json'))
    d.points[0].strength = 50
    writeJsonAtomic(join(l.evidence, 'data.json'), d)
    recordTurnClose({ root, sid: 'h28-2', reply: '回', replyRef: { file: '2026-12-28.jsonl', line: 1 } })
    const row = readConservationLedger(root, 'main').find((r) => r.turnId === tid && r.kind === 'mem')
    assert.equal(row.verdict, 'block')
    assert.equal(row.code, 'card-residual-p0')
    assert.deepEqual(row.evidenceRefs, ['1'], 'p0 卡不应在 p1/evidenceRefs 里重复')
    assert.equal(row.metrics.p0, 1); assert.equal(row.metrics.p1, 0); assert.equal(row.metrics.maxResidual, 50)
    const stop = autoWriteStopped(root, 'main')
    assert.equal(stop.stopped, true)
    assert.equal(stop.code, 'card-residual-p0')
    const auto = preWriteCheck({ args: { title: '自动写', kind: 'fact' }, actor: 'model', root, sea: 'main' })
    assert.equal(auto.ok, false); assert.equal(auto.code, 'conservation-auto-stop')
    // 24h 到期 → 自动写恢复（不需要人工 clear）
    const t0 = Date.parse(new Date().toISOString())
    const exp = autoWriteStopped(root, 'main', t0 + 86400000 + 1000)
    assert.equal(exp.stopped, false); assert.equal(exp.expired, true)
    // 人工 clear → 立刻恢复
    clearAutoWriteStop(root, 'main')
    assert.equal(autoWriteStopped(root, 'main').stopped, false)
    const after = preWriteCheck({ args: { title: '普通事实', kind: 'fact' }, actor: 'model', root, sea: 'main' })
    assert.notEqual(after.code, 'conservation-auto-stop')
    // 缺卡仍 P0（真实删除）：下一轮把 #2 删掉
    const tid2 = recordTurnOpen({ root, sid: 'h28-2b', query: 'q2', out: 'inj', mode: 'on' })
    writeJsonAtomic(join(l.evidence, 'data.json'), { points: [{ id: 1, title: '甲', text: '', strength: 50 }], edges: [] })
    recordTurnClose({ root, sid: 'h28-2b', reply: '回', replyRef: { file: '2026-12-28.jsonl', line: 2 } })
    const row2 = readConservationLedger(root, 'main').find((r) => r.turnId === tid2 && r.kind === 'mem')
    assert.equal(row2.verdict, 'block'); assert.deepEqual(row2.evidenceRefs, ['2'])
    assert.equal(autoWriteStopped(root, 'main').stopped, true, '真实删卡仍触发熔断')
    clearAutoWriteStop(root, 'main')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('H28-3 治理衰减合法不 P0（tick 检测）；tick + 异常下降仍 P0；旧 >cap 衰减/夹顶合法', () => {
  // A) 纯衰减 ×0.97 合法
  {
    const root = temp()
    try {
      const l = seed(root, { points: [1, 2, 3, 4].map((id) => ({ id, title: '卡' + id, text: '', strength: 100 })) })
      // 旧 >cap 卡：7886.04 衰减 → ×0.97 合法；另加一张夹顶
      const d0 = readJson(join(l.evidence, 'data.json'))
      d0.points.push({ id: 228, title: '旧', text: '', strength: 7886.04 }, { id: 139, title: '旧2', text: '', strength: 4928.78 })
      writeJsonAtomic(join(l.evidence, 'data.json'), d0)
      const tid = recordTurnOpen({ root, sid: 'h28-tick', query: 'q', out: 'inj', mode: 'on' })
      // 模拟治理巡检：所有卡 ×0.97、>cap 被夹顶到 3650（夹顶算合法上限归一）
      const d = readJson(join(l.evidence, 'data.json'))
      for (const p of d.points) {
        const s = Number(p.strength) * 0.97
        p.strength = s > 3650 ? 3650 : +s.toFixed(4)
      }
      writeJsonAtomic(join(l.evidence, 'data.json'), d)
      writeJsonAtomic(join(l.state, 'governance', 'main.json'), { at: Date.now() + 1000, sea: 'main', decayed: d.points.length, params: { decay: 0.97 } })
      recordTurnClose({ root, sid: 'h28-tick', reply: '回', replyRef: { file: '2026-12-28.jsonl', line: 1 } })
      const row = readConservationLedger(root, 'main').find((r) => r.turnId === tid && r.kind === 'mem')
      assert.equal(row.verdict, 'ok', '合法衰减不应 P0：' + JSON.stringify(row))
      assert.equal(row.metrics.tick, 1)
      assert.equal(row.metrics.decayFactor, 0.97)
      assert.equal(row.metrics.capped, 2)
      assert.equal(row.metrics.p0, 0)
      assert.equal(autoWriteStopped(root, 'main').stopped, false, '衰减不触发熔断')
    } finally { rmSync(root, { recursive: true, force: true }) }
  }
  // B) tick + 异常下降（100→50，远超 0.97 衰减）→ 仍 P0
  {
    const root = temp()
    try {
      const l = seed(root, { points: [{ id: 1, title: '甲', text: '', strength: 100 }] })
      const tid = recordTurnOpen({ root, sid: 'h28-tickdrop', query: 'q', out: 'inj', mode: 'on' })
      const d = readJson(join(l.evidence, 'data.json'))
      d.points[0].strength = 50
      writeJsonAtomic(join(l.evidence, 'data.json'), d)
      writeJsonAtomic(join(l.state, 'governance', 'main.json'), { at: Date.now() + 1000, sea: 'main', params: { decay: 0.97 } })
      recordTurnClose({ root, sid: 'h28-tickdrop', reply: '回', replyRef: { file: '2026-12-28.jsonl', line: 1 } })
      const row = readConservationLedger(root, 'main').find((r) => r.turnId === tid && r.kind === 'mem')
      assert.equal(row.verdict, 'block', '治理 tick 不能给异常下降打掩护：' + JSON.stringify(row))
      assert.deepEqual(row.evidenceRefs, ['1'])
      assert.equal(row.metrics.tick, 1)
      assert.equal(autoWriteStopped(root, 'main').stopped, true)
    } finally { rmSync(root, { recursive: true, force: true }) }
  }
})

test('H28-4 多海隔离：alpha 的 P0 熔断只停 alpha，main 自动写照常；main P0 也只停 main', () => {
  const root = temp()
  try {
    const l = seed(root, { points: [{ id: 1, title: 'main 卡', text: '', strength: 30 }] })
    ensureSea(root, 'alpha', { name: '甲', relationship: '朋友' })
    const la = layoutFor(root, 'alpha')
    writeJsonAtomic(join(la.evidence, 'data.json'), { points: [{ id: 1, title: 'alpha 卡', text: '', strength: 10 }, { id: 2, title: 'alpha 卡2', text: '', strength: 10 }], edges: [] })
    const ta = recordTurnOpen({ root, sid: 'sa', query: 'qa', out: 'inj', mode: 'on', sea: 'alpha' })
    writeJsonAtomic(join(la.evidence, 'data.json'), { points: [{ id: 1, title: 'alpha 卡', text: '', strength: 10 }], edges: [] })
    recordTurnClose({ root, sid: 'sa', reply: '回', replyRef: { file: '2026-12-28.jsonl', line: 1 }, sea: 'alpha' })
    const rowA = readConservationLedger(root, 'alpha').find((r) => r.turnId === ta && r.kind === 'mem')
    assert.equal(rowA.verdict, 'block'); assert.deepEqual(rowA.evidenceRefs, ['2'])
    assert.equal(autoWriteStopped(root, 'alpha').stopped, true, 'alpha 自己停')
    assert.equal(autoWriteStopped(root, 'main').stopped, false, 'main 不受 alpha 影响')
    const mainAuto = preWriteCheck({ args: { title: '普通事实', kind: 'fact' }, actor: 'model', root, sea: 'main' })
    assert.notEqual(mainAuto.code, 'conservation-auto-stop')
    const alphaAuto = preWriteCheck({ args: { title: '普通事实', kind: 'fact' }, actor: 'model', root, sea: 'alpha' })
    assert.equal(alphaAuto.ok, false); assert.equal(alphaAuto.code, 'conservation-auto-stop')
    clearAutoWriteStop(root, 'alpha')
    // main 自己 P0 → 只停 main
    const tm = recordTurnOpen({ root, sid: 'sm', query: 'qm', out: 'inj', mode: 'on' })
    writeJsonAtomic(join(l.evidence, 'data.json'), { points: [], edges: [] })
    recordTurnClose({ root, sid: 'sm', reply: '回', replyRef: { file: '2026-12-28.jsonl', line: 2 } })
    const rowM = readConservationLedger(root, 'main').find((r) => r.turnId === tm && r.kind === 'mem')
    assert.equal(rowM.verdict, 'block'); assert.deepEqual(rowM.evidenceRefs, ['1'])
    assert.equal(autoWriteStopped(root, 'main').stopped, true)
    assert.equal(autoWriteStopped(root, 'alpha').stopped, false, 'main 的 P0 不回流 alpha')
    clearAutoWriteStop(root, 'main')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('H28-5 reset 快照时机：上一轮上涨不污染下一轮；下一轮下降按新一轮 before 判', () => {
  const root = temp()
  try {
    const l = seed(root, { points: [{ id: 1, title: '卡', text: '', strength: 30 }] })
    // 第一轮：30 → 48（合法上涨）→ ok
    const t1 = recordTurnOpen({ root, sid: 'snap', query: 'q1', out: 'inj', mode: 'on' })
    let d = readJson(join(l.evidence, 'data.json')); d.points[0].strength = 48
    writeJsonAtomic(join(l.evidence, 'data.json'), d)
    recordTurnClose({ root, sid: 'snap', reply: '回', replyRef: { file: '2026-12-28.jsonl', line: 1 } })
    assert.equal(readConservationLedger(root, 'main').find((r) => r.turnId === t1 && r.kind === 'mem').verdict, 'ok')
    // 第二轮：新快照 before=48；48 → 40 → 残差 8 → P0（证明没有沿用第一轮的 30 或 48 之后漂移）
    const snap2 = captureBefore(root, 'main')
    assert.equal(snap2.points.find((p) => String(p.id) === '1').strength, 48)
    const t2 = recordTurnOpen({ root, sid: 'snap', query: 'q2', out: 'inj', mode: 'on' })
    d = readJson(join(l.evidence, 'data.json')); d.points[0].strength = 40
    writeJsonAtomic(join(l.evidence, 'data.json'), d)
    recordTurnClose({ root, sid: 'snap', reply: '回', replyRef: { file: '2026-12-28.jsonl', line: 2 } })
    const row2 = readConservationLedger(root, 'main').find((r) => r.turnId === t2 && r.kind === 'mem')
    assert.equal(row2.verdict, 'block')
    assert.deepEqual(row2.evidenceRefs, ['1'])
    assert.equal(row2.metrics.maxResidual, 8, '按新一轮 before=48 算残差 8（不是 10/18）')
    assert.equal(autoWriteStopped(root, 'main').stopped, true)
    clearAutoWriteStop(root, 'main')
    // 第三轮：40 → 40 不变（重新开轮后 before=40）→ ok
    const t3 = recordTurnOpen({ root, sid: 'snap', query: 'q3', out: 'inj', mode: 'on' })
    recordTurnClose({ root, sid: 'snap', reply: '回', replyRef: { file: '2026-12-28.jsonl', line: 3 } })
    assert.equal(readConservationLedger(root, 'main').find((r) => r.turnId === t3 && r.kind === 'mem').verdict, 'ok')
  } finally { rmSync(root, { recursive: true, force: true }) }
})
