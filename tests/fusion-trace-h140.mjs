/**
 * T-P2-03 / C19 · 可回放证据链 trace（沙箱）
 * ------------------------------------------
 * 覆盖：C2_TRACE=off|shadow|on；turnId=traceId；六账挂 tr；trace ≤8KB；正文 ≤40 字；
 * 哈希链 0 问题；join ≥99.9%；replay 20/20；数据变更→not-replayable（给快照可回放）；
 * 篡改→hash_mismatch；尾行半截可恢复；shadow 不改原账/不改注入；10k overhead p95 ≤5ms。
 * 只碰临时 HOME/ROOT；不碰 live。10k 全链路开销另见 experiments/trace-replay/run.mjs。
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { TEST_HOME } from './helpers/test-isolation.mjs'
import * as trace from '../lib/trace.js'
import { recordTurnOpen, recordTurnClose } from '../lib/fusion-runtime.js'
import { recordInjectShadow } from '../lib/fusion-shadow.js'
import { logSearch } from '../lib/searchlog.js'
import { appendOp, verifyOps } from '../lib/write-ops.js'
import { appendConservationLedger } from '../lib/fusion-conservation.js'
import { audit } from '../lib/log.js'
import { activeSeaFor } from '../lib/fusion-heart.js'
import { seaForSession } from '../lib/session.js'
import { verifyAuditChain } from '../lib/audit-chain.js'
import { HOME as PATHS_HOME, AUDIT_FILE, SEARCH_LOG_FILE } from '../lib/paths.js'

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DAY = trace.localDay(Date.now())
const sha16 = (s) => createHash('sha256').update(String(s || '')).digest('hex').slice(0, 16)
const ROUNDS = 20
const LEDGERS = ['audit', 'search', 'turns', 'shadow-inject', 'write-ops', 'conservation']

process.env.C2_AUDIT_HMAC_KEY = 'c2-trace-h140-key'
process.env.C2_KERNEL = 'on'

const cards = []
for (let i = 1; i <= 5; i++) {
  cards.push({ id: i, title: '测试卡' + i, text: '测试卡' + i + '的正文：用于验证 trace 不落正文、搜索可回放。', kind: 'fact', category: ['生活'], createdAt: 1767000000000 + i * 1000, lastSeen: 1767000000000 + i * 1000 })
}
const readJsonl = (p) => {
  const out = []
  try {
    for (const ln of readFileSync(p, 'utf8').split(/\r?\n/)) {
      if (!ln.trim()) continue
      try { const j = JSON.parse(ln); if (j && typeof j === 'object') out.push(j) } catch {}
    }
  } catch {}
  return out
}
const sizeOf = (p) => { try { return statSync(p).size } catch { return 0 } }
const parseLines = (text) => {
  const out = []
  for (const ln of String(text || '').split(/\r?\n/)) {
    if (!ln.trim()) continue
    try { const j = JSON.parse(ln); if (j && typeof j === 'object') out.push(j) } catch {}
  }
  return out
}
const appended = (file, off) => {
  try { return parseLines(readFileSync(file).subarray(off).toString('utf8')) } catch { return [] }
}

const baseRoot = mkdtempSync(join(PATHS_HOME, 'trace-test-'))

/** 跑一轮真实写入点（与 inject.js 的调用顺序一致：hint → 注入期审计 → 影子注入 → 开轮 → 工具检索 → 写入 → 关轮）。 */
function runPhase(mode, tag) {
  const root = mkdtempSync(join(baseRoot, tag + '-'))
  mkdirSync(join(root, 'seas', 'main'), { recursive: true })
  writeFileSync(join(root, 'seas', 'main', 'data.json'), JSON.stringify({ v: 2, points: cards, edges: [] }, null, 1), 'utf8')
  const auditOff = sizeOf(AUDIT_FILE)
  const searchOff = sizeOf(SEARCH_LOG_FILE)
  process.env.C2_TRACE = mode
  // 真实运行时 live root 就是默认根；测试里把 CONSCIOUSNESS_HOME 指到本阶段沙箱根，
  // 让「没有活动 trace 的 boot 审计」的 standalone trace 也落在同一个沙箱根（不落默认根）。
  const prevCH = process.env.CONSCIOUSNESS_HOME
  process.env.CONSCIOUSNESS_HOME = root
  trace.resetTraceContext()
  const t0 = Date.now() - 2
  audit('boot-0-webServer', { phase: tag, wbType: 'test' })
  const traceIds = []
  let hintEq = 0
  const outHashes = []
  for (let i = 1; i <= ROUNDS; i++) {
    const sid = `h140-${tag}-${i}`
    const q = `第${i}轮：烟和酒还记得吗`
    activeSeaFor({ sid, root, env: process.env, seaForSession })
    const hint = trace.traceCurrentId()
    audit('answer-v2-shadow', {
      src: 'inject', mode: 'shadow', blocks: 1,
      picked: [{ s: 1, top: true, date: DAY, score: 0.91, hits: ['烟酒'], text: '这一段超过四十个字的正文片段，用来检查 trace 不落正文超过四十个字' }],
    })
    const out = '【识海 · 记忆上下文】\n' + `第${i}轮：烟和酒都记着。`.repeat(6)
    outHashes.push(sha16(out))
    recordInjectShadow({
      root, sid, query: q, out,
      core: [{ id: 1, title: '测试卡1' }, { id: 2, title: '测试卡2' }],
      related: [{ id: 3, title: '测试卡3' }],
      cap: { truncated: false, used: out.length, dropped: 0 }, mode: 'on',
    })
    const turnId = recordTurnOpen({
      root, sid, query: q, out,
      core: [{ id: 1, title: '测试卡1' }, { id: 2, title: '测试卡2' }],
      related: [{ id: 3, title: '测试卡3' }],
      cap: { truncated: false, used: out.length, dropped: 0 }, mode: 'on',
      rawRef: { file: DAY + '.jsonl', line: i },
    })
    if (hint && hint === turnId) hintEq++
    traceIds.push(hint || turnId)
    audit('inject', { sid: String(sid).slice(0, 24), chars: out.length, core: 2, related: 1 })
    const apMode = i % 3 === 0 ? 'two' : 'direct'
    const logId = logSearch({
      sea: 'main', query: q, tier: 'high', limit: 5,
      results: [{ id: 1, title: '测试卡1', score: 0.91, rel: 0.9, hit: 2, why: ['字面'] }, { id: 2, title: '测试卡2', score: 0.7, rel: 0.6, hit: 1 }, { id: 3, title: '测试卡3', score: 0.4, rel: 0.3 }],
      src: 'tool', ap: apMode, apWhy: 'ok', pair: apMode === 'two' ? [1, 2] : [],
    })
    audit('write', { n: 1, ids: [1], q })
    const op = appendOp(root, 'main', { opId: `wo-${tag}-${i}`, ts: Date.now(), source: 'model', action: 'ADD', subtype: 'new-fact', newId: 100 + i, targetIds: [], state: 'applied' }, { allowLive: false })
    appendConservationLedger(root, { id: `c-manual-${tag}-${i}`, kind: 'mem', tier: 'audit', verdict: 'ok', code: 'post-turn', turnId, sea: 'main' })
    recordTurnClose({ root, sid, reply: `记得。第${i}轮回话。`, replyRef: { file: DAY + '.jsonl', line: 1000 + i }, model: { name: 'host' }, sea: 'main' })
    assert.ok(logId, 'logSearch 应返回 logId')
    assert.ok(op.ok, 'appendOp 应成功')
  }
  const t1 = Date.now()
  if (prevCH == null) delete process.env.CONSCIOUSNESS_HOME
  else process.env.CONSCIOUSNESS_HOME = prevCH
  const auditRows = appended(AUDIT_FILE, auditOff)
  const searchRows = appended(SEARCH_LOG_FILE, searchOff)
  const files = {
    audit: auditRows, search: searchRows,
    turns: readJsonl(join(root, 'ops', 'turns', DAY + '.jsonl')),
    'shadow-inject': readJsonl(join(root, 'ops', 'shadow-inject.jsonl')),
    'write-ops': readJsonl(join(root, 'state', 'write-ops', 'main.jsonl')),
    conservation: readJsonl(join(root, 'ledger', 'conservation.jsonl')),
  }
  const ledgers = {}
  for (const k of LEDGERS) {
    const rows = files[k]
    const keys = new Set()
    let withTr = 0
    for (const r of rows) { for (const x of Object.keys(r)) keys.add(x); if (r.tr) withTr++ }
    ledgers[k] = { count: rows.length, withTr, keys: [...keys].sort(), rows }
  }
  return { mode, root, t0, t1, traceIds, hintEq, outHash: sha16(outHashes.join('|')), ledgers }
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const off = runPhase('off', 'off')
await wait(12)
const sh = runPhase('shadow', 'shadow')
await wait(12)
const on = runPhase('on', 'on')
process.env.C2_TRACE = 'off'
trace.resetTraceContext()

test('C19 trace：开关默认 off；C2_TRACE=1 仍是旧调试口径，不当作 on', () => {
  assert.equal(trace.traceMode({}), 'off')
  assert.equal(trace.traceMode({ C2_TRACE: '1' }), 'off')
  assert.equal(trace.traceMode({ C2_TRACE: 'off' }), 'off')
  assert.equal(trace.traceMode({ C2_TRACE: 'shadow' }), 'shadow')
  assert.equal(trace.traceMode({ C2_TRACE: 'on' }), 'on')
  assert.equal(trace.traceMode({ C2_TRACE: 'ON' }), 'on')
  assert.equal(trace.traceOn({ C2_TRACE: '1' }), false)
})

test('off：零 trace 文件；六账都有行、都不带 tr', () => {
  assert.equal(trace.traceFiles(off.root).length, 0)
  assert.equal(existsSync(join(off.root, 'seas', 'main', 'ops', 'trace')), false)
  for (const k of LEDGERS) {
    assert.ok(off.ledgers[k].count > 0, `${k} 应有行`)
    assert.equal(off.ledgers[k].withTr, 0, `${k} off 不应带 tr`)
  }
  assert.equal(off.hintEq, 0, 'off 不领 hint')
})

test('shadow：只多 trace；六账行数/字段集合与 off 一致、无 tr；注入字符串一致；链 0 问题；replay 20/20', () => {
  const files = trace.traceFiles(sh.root)
  assert.ok(files.length > 0, 'shadow 应写 trace 文件')
  // 六账行数/字段集合与 off 一致（不改原 log），且无 tr
  for (const k of LEDGERS) {
    assert.equal(sh.ledgers[k].count, off.ledgers[k].count, `${k} 行数应与 off 一致`)
    assert.deepEqual(sh.ledgers[k].keys, off.ledgers[k].keys, `${k} 字段集合应与 off 一致`)
    assert.equal(sh.ledgers[k].withTr, 0, `${k} shadow 不应带 tr`)
  }
  assert.equal(sh.outHash, off.outHash, 'shadow 注入字符串应与 off 一致')
  assert.equal(sh.hintEq, ROUNDS, 'shadow 也要 turnId=traceId（hint 复用）')
  const v = trace.verifyTraces({ root: sh.root })
  assert.equal(v.ok, true, JSON.stringify(v.problems))
  assert.equal(v.badTail, 0)
  assert.deepEqual(v.problems, [])
  const sz = trace.traceSizeStats({ root: sh.root })
  assert.ok(sz.bytes.max <= trace.MAX_TRACE_BYTES, `trace 最大 ${sz.bytes.max}B 应 ≤ ${trace.MAX_TRACE_BYTES}B`)
  assert.equal(sz.overCap, 0)
  assert.equal(sz.over40.length, 0, '正文类字符串不应超过 40 字：' + JSON.stringify(sz.over40.slice(0, 3)))
  const rep = sh.traceIds.map((tr) => trace.replayTrace({ root: sh.root, tr, sea: 'main' }))
  assert.equal(rep.filter((r) => r.ok).length, ROUNDS, 'shadow replay 应 20/20：' + JSON.stringify(rep.filter((r) => !r.ok).map((r) => ({ tr: r.tr, nr: r.notReplayable, p: r.problems }))))
  // shadow 原账行仍不带 tr；joinStats 现在按 trace span 的引用对齐（turnId=traceId / audit k+t / inject at+hash / cons id），
  // 不再要求原账行有显式 tr；on 的"带 tr"语义仍由下面的 on 用例单独验。
  const js = trace.joinStats({ root: sh.root, sea: 'main', since: sh.t0, until: sh.t1 })
  assert.ok(js.withTr > 0, 'shadow 应按 ref 对齐出可 join 行')
  // 影子下仍有少量后台审计/账行没有 trace span（设计上 on 才给它们单 span），ref 对齐后允许 1 条未覆盖。
  assert.ok(js.joinRate >= 0.99, `shadow join 应 ≥99%（实际 ${(js.joinRate * 100).toFixed(2)}%）`)
})

test('on：六账全挂 tr（只多 tr 字段）；turnId=traceId；注入不变；链 0 问题；≤8KB/≤40 字；join 100%；replay 20/20', () => {
  for (const k of LEDGERS) {
    assert.ok(on.ledgers[k].count > 0, `${k} 应有行`)
    assert.equal(on.ledgers[k].withTr, on.ledgers[k].count, `${k} 应全带 tr`)
    const want = [...new Set([...off.ledgers[k].keys, 'tr'])].sort()
    assert.deepEqual(on.ledgers[k].keys, want, `${k} on 只应多一个 tr 字段`)
  }
  assert.equal(on.outHash, off.outHash, 'on 不应改注入字符串')
  assert.equal(on.hintEq, ROUNDS, 'on 应 turnId=traceId')
  const v = trace.verifyTraces({ root: on.root })
  assert.equal(v.ok, true, JSON.stringify(v.problems))
  assert.equal(v.badTail, 0)
  assert.deepEqual(v.problems, [])
  const sz = trace.traceSizeStats({ root: on.root })
  assert.ok(sz.bytes.max <= trace.MAX_TRACE_BYTES, `trace 最大 ${sz.bytes.max}B 应 ≤ ${trace.MAX_TRACE_BYTES}B`)
  assert.equal(sz.overCap, 0)
  assert.equal(sz.over40.length, 0, '正文类字符串不应超过 40 字：' + JSON.stringify(sz.over40.slice(0, 3)))
  assert.ok(sz.maxStr <= 40, `最长字符串 ${sz.maxStr} 应 ≤40`)
  const js = trace.joinStats({ root: on.root, sea: 'main', since: on.t0, until: on.t1 })
  assert.ok(js.total > 0)
  assert.ok(js.joinRate >= 0.999, `joinRate=${js.joinRate}（${js.joined}/${js.total}）by=${JSON.stringify(js.byLedger)}`)
  assert.equal(js.withTr, js.total, 'on 窗内六账行都应带 tr')
  assert.equal(js.tracedRate, 1)
  for (const k of LEDGERS) assert.equal(js.byLedger[k].spanJoined, js.byLedger[k].total, `${k} 应有对应 span`)
  const rep = on.traceIds.map((tr) => trace.replayTrace({ root: on.root, tr, sea: 'main' }))
  assert.equal(rep.filter((r) => r.ok).length, ROUNDS, 'on replay 应 20/20：' + JSON.stringify(rep.filter((r) => !r.ok).map((r) => ({ tr: r.tr, nr: r.notReplayable, p: r.problems }))))
  assert.ok(rep.every((r) => r.status === 'replayable' && r.spans >= 10))
  assert.ok(rep.every((r) => r.data && r.data.mode === 'unchanged'))
})

test('数据变了不猜：改 data.json → not-replayable；给冻结快照 → replayable', () => {
  const root = on.root
  const dataP = join(root, 'seas', 'main', 'data.json')
  const before = readFileSync(dataP, 'utf8')
  const tr = on.traceIds[0]
  writeFileSync(dataP, before.replace('"v": 2', '"v": 2, "changed": true'), 'utf8')
  const bad = trace.replayTrace({ root, tr, sea: 'main' })
  assert.equal(bad.ok, false)
  assert.equal(bad.status, 'not-replayable')
  assert.ok(bad.notReplayable.includes('data-changed'), JSON.stringify(bad.notReplayable))
  assert.deepEqual(bad.problems, [], '数据变了不是链坏')
  const snap = join(baseRoot, 'data-snapshot.json')
  writeFileSync(snap, before, 'utf8')
  const good = trace.replayTrace({ root, tr, sea: 'main', snapshotPath: snap })
  assert.equal(good.ok, true, JSON.stringify({ nr: good.notReplayable, p: good.problems }))
  assert.equal(good.status, 'replayable')
  assert.equal(good.data.mode, 'snapshot')
  writeFileSync(dataP, before, 'utf8')
})

test('单条 trace 触顶：累计 ≤8KB；写 trace.cap 标记；后续 span 丢弃不撑爆；链仍 0 问题', () => {
  const root = mkdtempSync(join(baseRoot, 'cap-'))
  mkdirSync(join(root, 'seas', 'main'), { recursive: true })
  process.env.C2_TRACE = 'on'
  trace.resetTraceContext()
  const ctx = trace.traceEnsureActive({ root, sea: 'main', src: 'cap-test' })
  const tr = ctx.tr
  let okN = 0, dropN = 0
  for (let i = 0; i < 80; i++) {
    const r = trace.appendSpan({ root, sea: 'main', tr, sp: 'audit', t: Date.now(), d: { k: 'cap-test', i, note: 'x'.repeat(20) } })
    if (r.ok) okN++
    else if (r.dropped) dropN++
  }
  process.env.C2_TRACE = 'off'
  trace.resetTraceContext()
  assert.ok(okN > 0 && dropN > 0, `应有写入也有丢弃：ok=${okN} drop=${dropN}`)
  const sz = trace.traceSizeStats({ root, sea: 'main' })
  assert.ok(sz.bytes.max <= trace.MAX_TRACE_BYTES, `触顶后最大 ${sz.bytes.max}B 应 ≤ ${trace.MAX_TRACE_BYTES}B`)
  assert.equal(sz.overCap, 0)
  const rows = trace.readTraceFile(trace.traceFiles(root)[0].file).rows
  assert.ok(rows.some((r) => r.sp === 'trace.cap'), '应写 trace.cap 标记')
  assert.ok(rows.some((r) => r.tr === tr && r.sp === 'trace.open'))
  assert.equal(trace.verifyTraces({ root }).ok, true)
})

test('篡改 trace → hash_mismatch；尾行半截可恢复；既有 write-ops/audit 链仍通过', () => {
  const src = trace.traceFiles(on.root)[0].file
  const tmp = join(baseRoot, 'tamper.jsonl')
  copyFileSync(src, tmp)
  const lines = readFileSync(tmp, 'utf8').split('\n').filter(Boolean)
  const j = JSON.parse(lines[0])
  j.d = { ...(j.d || {}), k: 'tampered' }
  lines[0] = JSON.stringify(j)
  writeFileSync(tmp, lines.join('\n') + '\n', 'utf8')
  const tv = trace.verifyTraceFile(tmp)
  assert.equal(tv.ok, false)
  assert.ok(tv.problems.some((p) => p.reason === 'hash_mismatch'), JSON.stringify(tv.problems))

  const tmp2 = join(baseRoot, 'tail.jsonl')
  copyFileSync(src, tmp2)
  const good = readFileSync(tmp2, 'utf8')
  writeFileSync(tmp2, good + '{"v":1,"tr":"half","sp":"sea', 'utf8')
  const before = trace.verifyTraceFile(tmp2)
  assert.equal(before.ok, true, '半截尾行不算链断')
  assert.equal(before.badTail, 1)
  const rec = trace.recoverTraceTail(tmp2)
  assert.equal(rec.ok, true)
  assert.ok(rec.removed > 0)
  const afterRec = trace.verifyTraceFile(tmp2)
  assert.equal(afterRec.ok, true)
  assert.equal(afterRec.badTail, 0)
  assert.equal(afterRec.rows.length, trace.readTraceFile(src).rows.length)

  assert.equal(verifyOps(on.root, 'main').ok, true, 'write-ops 链应仍通过（tr 参与 hash）')
  const av = verifyAuditChain({ file: AUDIT_FILE, env: process.env })
  assert.equal(av.ok, true, JSON.stringify(av.problems))
})

test('CLI：trace-replay --trace 能回放 on 的第一条（真实 round trace，不靠基准）', () => {
  const env = {}
  for (const [k, v] of Object.entries(process.env)) if (!/^(C2_|DSH_|CONSCIOUSNESS_)/.test(k)) env[k] = v
  env.USERPROFILE = PATHS_HOME
  env.HOME = PATHS_HOME
  env.CONSCIOUSNESS_HOME = on.root
  env.C2_TEST_ISOLATED = '1'
  const r = spawnSync(process.execPath, [join(REPO, 'scripts', 'trace-replay.mjs'), '--root', on.root, '--trace', on.traceIds[0], '--json'], { cwd: REPO, env, encoding: 'utf8', timeout: 60_000 })
  assert.equal(r.status, 0, r.stdout + r.stderr)
  const j = JSON.parse(r.stdout)
  assert.equal(j.ok, true)
  assert.equal(j.status, 'replayable')
  assert.ok(j.spans >= 10)
})

test('10k trace overhead p95 ≤5ms；单 trace 仍 ≤8KB', () => {
  const root = mkdtempSync(join(baseRoot, 'bench-'))
  mkdirSync(join(root, 'seas', 'main'), { recursive: true })
  writeFileSync(join(root, 'seas', 'main', 'data.json'), JSON.stringify({ v: 2, points: cards, edges: [] }, null, 1), 'utf8')
  const N = 10000
  const p95 = (arr) => { const s = Float64Array.from(arr).sort(); return s[Math.min(s.length - 1, Math.floor(0.95 * (s.length - 1)))] }
  function run(onOff) {
    process.env.C2_TRACE = onOff ? 'on' : 'off'
    trace.resetTraceContext()
    const arr = new Float64Array(N)
    for (let i = 0; i < N; i++) {
      const a = process.hrtime.bigint()
      trace.resetTraceContext()
      const ctx = trace.traceEnsureActive({ root, sea: 'main', src: 'bench' })
      trace.appendSpan({ root, sea: 'main', tr: (ctx && ctx.tr) || '', sp: 'bench', t: Date.now(), d: { i, note: 'x'.repeat(80) } })
      const b = process.hrtime.bigint()
      arr[i] = Number(b - a) / 1e6
    }
    return arr
  }
  run(true) // warmup
  const onArr = run(true)
  const offArr = run(false)
  process.env.C2_TRACE = 'off'
  const onP95 = p95(onArr)
  const offP95 = p95(offArr)
  // 预热条 trace 也计入文件；单条仍应 ≤8KB
  const sz = trace.traceSizeStats({ root, sea: 'main' })
  assert.equal(sz.overCap, 0)
  assert.ok(sz.bytes.max <= trace.MAX_TRACE_BYTES)
  const overhead = onP95 - offP95
  assert.ok(overhead <= 5, `trace overhead p95=${overhead.toFixed(3)}ms（on p95=${onP95.toFixed(3)}ms / off p95=${offP95.toFixed(3)}ms）`)
  assert.ok(onP95 <= 5, `trace 单次 span+open p95=${onP95.toFixed(3)}ms > 5ms`)
})
