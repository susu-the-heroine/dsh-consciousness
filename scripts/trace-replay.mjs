#!/usr/bin/env node
/**
 * T-P2-03 · 可回放证据链 trace 命令行
 * -----------------------------------
 * 只读；不写数据、不调模型、不联网。
 *
 * 用法：
 *   node scripts/trace-replay.mjs --trace <id> [--root <数据根>] [--sea main] [--snapshot <data.json 冻结副本>] [--json]
 *   node scripts/trace-replay.mjs --verify [--root <数据根>] [--sea main] [--json]
 *   node scripts/trace-replay.mjs --join [--root <数据根>] [--sea main] [--since <ms>] [--until <ms>] [--json]
 *   node scripts/trace-replay.mjs [--root <数据根>] [--sea main] [--json]     # verify + join + size
 *
 * 回放口径（不猜）：
 *   - trace 链必须 0 问题；哈希/seq/prev 重算；
 *   - 用 trace span 里的 ref 回查六账原行：search 按 logId 重算 pick；write-ops 按 opId；conservation 按 id；
 *     shadow-inject 按 at+hash；audit 在 on 按 tr、在 shadow 按 k+t；turns 按 turnId=traceId；
 *   - data.json 与 trace 记录不一致且没给 --snapshot → status=not-replayable（不硬说能回放）；
 *   - 原账行被 TTL 删掉 → not-replayable；trace 被改/决策对不上 → broken。
 *
 * 退出码：0 = 回放/校验通过；1 = 回放不可/链坏；2 = 参数错误。
 */
import { replayTrace, verifyTraces, joinStats, traceSizeStats, traceFiles } from '../lib/trace.js'

const argv = process.argv.slice(2)
const has = (k) => argv.includes('--' + k)
const arg = (k, d = '') => {
  const i = argv.indexOf('--' + k)
  return i >= 0 && argv[i + 1] != null ? argv[i + 1] : d
}
const JSON_OUT = has('json')
const root = arg('root', '')
const sea = arg('sea', '')
const searchLog = arg('search-log', '')
const auditLog = arg('audit-log', '')
const snapshot = arg('snapshot', '')
const since = arg('since', '') !== '' ? Number(arg('since')) : undefined
const until = arg('until', '') !== '' ? Number(arg('until')) : undefined

function printProblems(obj) {
  if (obj.problems && obj.problems.length) {
    console.log('问题：')
    for (const p of obj.problems.slice(0, 12)) console.log('  - ' + JSON.stringify(p))
  }
  if (obj.notReplayable && obj.notReplayable.length) console.log('不可回放原因：' + obj.notReplayable.join(' / '))
}

function verifyObj() {
  const v = verifyTraces({ root, sea })
  const pass = v.ok && v.badTail === 0
  if (!JSON_OUT) {
    console.log(`== trace 链校验 ==  ${pass ? 'PASS' : 'FAIL'}`)
    console.log(`文件 ${v.files.length} / 行 ${v.rows} / 尾行半截 ${v.badTail} / 链问题 ${v.problems.length}`)
    for (const f of v.files) console.log(`  ${f.sea} ${f.day}: ${f.rows} 行 ${f.ok ? 'ok' : 'BROKEN'}${f.badTail ? ' (半截尾行 ' + f.badTail + ')' : ''}`)
    printProblems(v)
  }
  return { pass, ...v }
}

function joinObj() {
  const j = joinStats({ root, sea: sea || 'main', since, until, searchLogPath: searchLog, auditLog })
  const pass = j.total === 0 ? true : j.joinRate >= 0.999
  if (!JSON_OUT) {
    console.log(`== 六账 join ==  ${pass ? 'PASS' : 'FAIL'}`)
    console.log(`窗内行 ${j.total} / 带 tr ${j.withTr} / 可 join ${j.joined}（${(j.joinRate * 100).toFixed(2)}%）/ span 对齐 ${j.spanJoined}（${(j.spanJoinRate * 100).toFixed(2)}%）`)
    for (const [k, v] of Object.entries(j.byLedger)) console.log(`  ${k}: 行 ${v.total} / tr ${v.withTr} / join ${v.joined} / span ${v.spanJoined}`)
  }
  return { pass, ...j }
}

const tr = arg('trace', '')

if (tr) {
  if (!traceFiles(root).length) {
    const r = { ok: false, status: 'not-replayable', tr, notReplayable: ['no-trace-files'], problems: [] }
    if (JSON_OUT) console.log(JSON.stringify(r, null, 1))
    else { console.log('回放：FAIL（没找到 trace 文件）'); printProblems(r) }
    process.exit(1)
  }
  const r = replayTrace({ root, tr, sea, snapshotPath: snapshot, searchLogPath: searchLog, auditLog })
  if (JSON_OUT) console.log(JSON.stringify(r, null, 1))
  else {
    console.log(`回放：${r.ok ? 'PASS' : 'FAIL'}（status=${r.status}）`)
    console.log(`trace：${r.tr} / sea=${r.sea} / spans=${r.spans} / bytes=${r.bytes || 0}`)
    console.log(`核对：通过 ${r.matched} 项${r.capped ? ' / 触顶被截（trace.cap）' : ''}`)
    if (r.data) console.log(`data：${r.data.mode}（trace=${r.data.traceDh || '-'}，当前=${r.data.currentDh || '-'}）`)
    printProblems(r)
  }
  process.exit(r.ok ? 0 : 1)
}

const wantVerify = has('verify') || has('all') || argv.length === 0
const wantJoin = has('join') || has('all') || argv.length === 0
const wantSize = has('size') || argv.length === 0
const out = {}
let ok = true
if (wantVerify) { const v = verifyObj(); out.verify = v; if (!v.pass) ok = false }
if (wantJoin) { const j = joinObj(); out.join = j; if (!j.pass) ok = false }
if (wantSize) {
  const s = traceSizeStats({ root, sea })
  out.size = s
  if (!JSON_OUT) {
    console.log(`== trace 尺寸/正文 ==  traces ${s.traces} / rows ${s.rows} / 最大 ${s.bytes.max}B（p95 ${s.bytes.p95}B，上限 ${s.cap}B，超限 ${s.overCap}）`)
    console.log(`非哈希/非时间字符串最大 ${s.maxStr} 字（上限 ${s.bodyCap}，超 ${s.over40.length} 处）`)
  }
  if (s.overCap !== 0 || s.over40.length) ok = false
}
if (JSON_OUT) console.log(JSON.stringify(out, null, 1))
process.exit(ok ? 0 : 1)
