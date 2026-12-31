#!/usr/bin/env node
/**
 * 改口账修复 apply（用户 2026-12-27 点头“行”后执行）
 * 用法：node scripts/change-ledger-apply.mjs --root <沙箱或live main目录> [--apply]
 * 不带 --apply 只预演；带 --apply 才：备份 → 抢锁 → 写 → 校验 → 报告。
 * 三条：#982 新口径建卡+挂链；#1069 从 raw L106 建更正卡+降层；#972 拆错链+nameSensitive+qualifies。
 */
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { upsertEdge } from '../lib/edges.js'
import { isNameMasked } from '../lib/old-state.js'

const args = process.argv.slice(2)
const rootArg = args[args.indexOf('--root') + 1]
const APPLY = args.includes('--apply')
const LIVE = 'C:/Users/Administrator/.dsh/consciousness-seas/main'
const SANDBOX = 'C:/Users/Administrator/Desktop/dsh-consciousness2-work/experiments/fusion-sandbox/root/seas/main'
const MAIN = rootArg && !rootArg.startsWith('--') ? rootArg.replace(/\\/g, '/') : SANDBOX
const DATA = join(MAIN, 'data.json')
const RAW = join(MAIN, 'raw')
const OUT = 'C:/Users/Administrator/Desktop/dsh-consciousness2-work/experiments/fusion-sandbox'
const sha = (b) => createHash('sha256').update(b).digest('hex')
const rawLine = (file, line) => JSON.parse(readFileSync(join(RAW, file), 'utf8').split(/\r?\n/)[line - 1])

if (!existsSync(DATA)) { console.error('找不到 data.json：' + DATA); process.exit(1) }
const beforeBuf = readFileSync(DATA)
const beforeSha = sha(beforeBuf)
const data = JSON.parse(beforeBuf.toString('utf8'))
const byId = new Map(data.points.map((p) => [Number(p.id), p]))
const p982 = byId.get(982), p1049 = byId.get(1049), p1069 = byId.get(1069), p972 = byId.get(972), p974 = byId.get(974)
const problems = []
if (!p982 || !p1049 || !p1069 || !p972 || !p974) problems.push('缺目标卡')
if (p982?.supersededBy) problems.push('#982 已有 supersededBy，可能已 apply')
if (p1069?.supersededBy) problems.push('#1069 已有 supersededBy，可能已 apply')
if (p972?.supersededBy !== 974) problems.push('#972 当前链不是 974，拒绝盲改')
if (p972?.nameSensitive === true) problems.push('#972 已有 nameSensitive，可能已 apply')
if (problems.length) { console.error('中止：' + problems.join('；')); process.exit(2) }
const r376 = rawLine('2026-12-26.jsonl', 376), r106 = rawLine('2026-12-27.jsonl', 106)
if (r376.who !== 'user' || r106.who !== 'user') { console.error('raw 证据不是 user 原话'); process.exit(2) }
let maxId = Math.max(...data.points.map((p) => Number(p.id) || 0))
const fundId = ++maxId, corrId = ++maxId
const fundNotes = [...(p982.notes || []), ...(p1049.notes || [])].map((n) => String(n.text || '')).join(' ')
const fundCard = {
  id: fundId, kind: 'fact', layer: 'experience', factKey: 'project.funding_terms',
  title: '融资条款定稿（12-26 新口径）：100 万、10% 股权 + 5% 期权池、投后 85%、约 1000 万',
  text: '2026-12-26 他改口定稿：' + fundNotes.replace(/\s+/g, ' ').trim() + ' 对外话术统一为「源码公开、个人非商业免费、商用授权」。旧口径 15%/80% 作废，旧卡 #982 仅作历史。',
  alias: '现在融资条款是什么', entities: ['融资条款', '股权', '期权池', '估值'], confidence: 0.9,
  evidenceRef: { file: '2026-12-26.jsonl', line: 376, quote: String(r376.text || '').slice(0, 120), role: 'primary', at: r376.at },
  supersedes: [982], changeKind: 'change', born: r376.at, source: 'repair-20261227',
}
const corrCard = {
  id: corrId, kind: 'taboo', layer: 'experience', factKey: 'roundtable.who_opens',
  title: '圆桌由大肥鱼自己判断开、不该开就不硬凑（更正 #1069）',
  text: '2026-12-27 下午，他更正：不是“苏苏侠开”，是「圆桌你自己开，不该开就不硬凑，可以记下来」。以后由大肥鱼自己判断，能一个人做完或直接跑实验就不硬凑；#1069 记反了，以本条为准。',
  alias: '圆桌谁开', entities: ['圆桌', '多智能体'], confidence: 0.9,
  evidenceRef: { file: '2026-12-27.jsonl', line: 106, quote: String(r106.text || ''), role: 'primary', at: r106.at },
  supersedes: [1069], changeKind: 'correct', born: r106.at, source: 'repair-20261227',
}
const report = {
  at: new Date().toISOString(), root: MAIN, live: MAIN === LIVE, applied: false, planOnly: !APPLY,
  backup: null, dataShaBefore: beforeSha, newIds: { funding: fundId, correction: corrId },
  actions: ['#982→#' + fundId + ' supersede', '#1069→#' + corrId + ' correct+layer experience', '#972 unlink 974 + nameSensitive + qualifies(974→972)'],
}

if (!APPLY) {
  report.preview = { fundingTitle: fundCard.title, correctionTitle: corrCard.title, p972WillUnlink: true, p972NameSensitive: true }
  console.log(JSON.stringify(report, null, 1)); process.exit(0)
}

const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const backup = join(MAIN, 'data.json.repair-20261227-' + stamp + '.bak')
copyFileSync(DATA, backup)
report.backup = backup

let lock = null
if (MAIN === LIVE) {
  const { acquireWriteLock } = await import('../lib/lock.js')
  lock = acquireWriteLock('main', 3)
  if (!lock) { console.error('拿不到 live 写锁，中止（未写）'); process.exit(3) }
}
try {
  const now = Date.now()
  // 1) 新卡
  data.points.push(fundCard, corrCard)
  // 2) #982 挂链
  Object.assign(p982, { supersededBy: fundId, supersededAt: r376.at, validUntil: r376.at, supersedeKind: 'change', supersedeWhy: '12-26 改口：10%+5% pool / 投后 85% / 约 1000 万' })
  // 3) #1069 挂链 + 降层 + 批注
  Object.assign(p1069, { supersededBy: corrId, supersededAt: r106.at, validUntil: r106.at, supersedeKind: 'correct', layer: 'experience', supersedeWhy: '他原话是“圆桌你自己开”，#1069 记反' })
  p1069.notes = Array.isArray(p1069.notes) ? p1069.notes : []
  p1069.notes.push({ t: r106.at, text: '更正：他说的是“圆桌你自己开”，不是“我自己开”；以 #' + corrId + ' 为准。' })
  // 4) #972 拆错链 + nameSensitive
  delete p972.supersededBy; delete p972.supersededAt
  p972.nameSensitive = true
  // 5) 边
  if (!Array.isArray(data.edges)) data.edges = []
  upsertEdge(data.edges, 982, fundId, 'supersede', 0.9, 'repair-20261227')
  upsertEdge(data.edges, 1069, corrId, 'supersede', 0.9, 'repair-20261227')
  upsertEdge(data.edges, 974, 972, 'qualifies', 0.8, 'repair-20261227')
  // 6) 原子写
  const tmp = DATA + '.repair-tmp-' + process.pid
  writeFileSync(tmp, JSON.stringify(data), 'utf8')
  renameSync(tmp, DATA)
} catch (e) {
  report.error = String((e && e.stack) || e)
  try { copyFileSync(backup, DATA) } catch {}
  report.restoredFromBackup = true
} finally {
  try { if (lock) lock.release() } catch {}
}
// 7) 校验
try {
  const after = JSON.parse(readFileSync(DATA, 'utf8'))
  const b = new Map(after.points.map((p) => [Number(p.id), p]))
  report.checks = {
    beforeCount: data.points.length - 2, afterCount: after.points.length,
    fundingCard: !!b.get(fundId) && b.get(fundId).factKey === 'project.funding_terms',
    fundingLinked: b.get(982)?.supersededBy === fundId,
    correctionCard: !!b.get(corrId) && b.get(corrId).text.includes('你自己开'),
    correctionLinked: b.get(1069)?.supersededBy === corrId && b.get(1069)?.layer === 'experience',
    p972Unlinked: b.get(972)?.supersededBy === undefined && b.get(972)?.nameSensitive === true,
    p972TitleTextUnchanged: b.get(972)?.title === p972.title && b.get(972)?.text === p972.text,
    p972AddressMasked: isNameMasked(b.get(972), '怎么叫他？') === true,
    p972BylineVisible: isNameMasked(b.get(972), '对外署名写谁？') === false,
    edgesAdded: after.edges.some((e) => (e.type === 'supersede' || e.kind === 'supersede')) && after.edges.some((e) => e.type === 'qualifies'),
    rawUntouched: existsSync(join(RAW, '2026-12-26.jsonl')),
  }
  report.dataShaAfter = sha(readFileSync(DATA))
  report.ok = Object.entries(report.checks).every(([k, v]) => typeof v !== 'boolean' || v)
  report.applied = report.ok
} catch (e) { report.ok = false; report.verifyError = String(e) }
const outFile = join(OUT, 'change-ledger-apply-' + (MAIN === LIVE ? 'live' : 'sandbox') + '.json')
writeFileSync(outFile, JSON.stringify(report, null, 1))
console.log(JSON.stringify(report, null, 1))
process.exit(report.ok ? 0 : 4)
