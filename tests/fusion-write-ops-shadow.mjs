/**
 * H21 · E4 写时操作账影子接线（autoextract shadow）guard 测试
 * ==========================================================
 * 临时 HOME + 临时 root；不碰 live。覆盖：
 *   1) 默认 shadow：每个候选记一条 ADD/UPDATE/NOOP 影子账，主写照常、旧卡/raw 不动；
 *   2) UPDATE 候选只记账不盖卡（review 不执行，主写仍按 autoextract 现有逻辑）；
 *   3) 影子零副作用（ADDigest/raw/文件清单不变；直接调 shadowAutoWriteOps）；
 *   4) 开关：C2_WRITE_OPS=0 零写入；C2_WRITE_OPS=1/enforce 降级 shadow、不阻塞；
 *   5) 按海分片、不跨海；
 *   6) 重复/幂等：第二次被既有闸跳过 → 影子记 NOOP、不重复写卡、哈希链不破；
 *   7) 失败隔离：写账失败不影响自动写；审计不吐绝对路径；
 *   8) live 快照不被测试碰：临时 HOME+root、live 无测试海/无测试 marker。
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import {
  existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync,
} from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { TEST_HOME, realLiveRoot } from './helpers/test-isolation.mjs'

const ROOT = join(TEST_HOME, 'roots', 'write-ops-shadow')
process.env.CONSCIOUSNESS_HOME = ROOT
for (const k of ['C2_WRITE_OPS', 'C2_WRITE_OPS_ALLOW_LIVE']) delete process.env[k]

// 动态 import：保证 paths.js 在 CONSCIOUSNESS_HOME 设定后才求值（ACTIVE_ROOT=ROOT）
const { runAutoExtract, shadowAutoWriteOps, sanitizeShadowErr } = await import('../lib/autoextract.js')
const W = await import('../lib/write-ops.js')
const { AUDIT_FILE, ACTIVE_ROOT } = await import('../lib/paths.js')
const { readSea } = await import('../lib/store-js.js')

const TAG = randomBytes(3).toString('hex')
const MARKET = 'E4SHADOW-' + TAG
const RAW_DATE = '2026-12-29.jsonl'
const OLD_DATE = '2026-12-28.jsonl'
const LIVE = realLiveRoot()
const LIVE_SEAS_BEFORE = (() => {
  try { return readdirSync(join(LIVE, 'seas')).sort() } catch { return [] }
})()
const TEST_SEAS = ['wo-main', 'wo-upd', 'wo-helper', 'wo-legacy', 'wo-off', 'wo-enf', 'wo-a', 'wo-b', 'wo-dup', 'wo-fail']

const shaBuf = (b) => createHash('sha256').update(b).digest('hex')
const shaFile = (p) => {
  try { return shaBuf(readFileSync(p)) } catch { return 'MISSING' }
}
/** data.json 摘要（测试/报告里记作 ADDigest）。 */
const adDigest = (sea) => shaFile(join(ROOT, 'seas', sea, 'data.json'))

function listFiles(dir, base = dir) {
  const out = []
  let entries = []
  try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return out }
  for (const e of entries) {
    const p = join(dir, e.name)
    if (e.isDirectory()) out.push(...listFiles(p, base))
    else out.push(relative(base, p).replace(/\\/g, '/'))
  }
  return out.sort()
}

function auditRows(kind) {
  if (!existsSync(AUDIT_FILE)) return []
  const out = []
  for (const ln of readFileSync(AUDIT_FILE, 'utf8').split(/\r?\n/)) {
    if (!ln.trim()) continue
    try {
      const r = JSON.parse(ln)
      if (!kind || r.k === kind) out.push(r)
    } catch {}
  }
  return out
}

function assertNoAbsPath(obj, label) {
  const txt = JSON.stringify(obj)
  assert.equal(txt.includes(ROOT), false, label + ' 吐了测试 root 绝对路径：' + txt.slice(0, 200))
  assert.equal(/(?:[A-Za-z]:[\\/]|\\\\[A-Za-z0-9_.-]+\\|\/(?:Users|home|tmp|var|etc)\/)/.test(txt), false, label + ' 吐了绝对路径：' + txt.slice(0, 200))
}

function seedSea(sea, { oldCards = [], rawFiles = {} } = {}) {
  const dir = join(ROOT, 'seas', sea)
  mkdirSync(join(dir, 'raw'), { recursive: true })
  for (const [file, rows] of Object.entries(rawFiles)) {
    const lines = rows.map((r) => JSON.stringify(typeof r === 'string'
      ? { at: Date.now() - 3600 * 1000, who: 'user', text: r, attribution: 'self' }
      : r))
    writeFileSync(join(dir, 'raw', file), lines.join('\n') + (lines.length ? '\n' : ''), 'utf8')
  }
  const points = oldCards.map((p) => JSON.parse(JSON.stringify(p)))
  const nextId = points.reduce((m, p) => Math.max(m, Number(p.id) || 0), 0) + 1
  writeFileSync(join(dir, 'data.json'), JSON.stringify({ version: 1, points, edges: [], nextId }), 'utf8')
  return dir
}

function oldCard(id, title, text, { cat = ['事实'], file = OLD_DATE, line = 1, quote = text, kind = 'fact' } = {}) {
  return {
    id, title, text, kind, category: cat, cat,
    born: Date.now() - 2 * 86400 * 1000,
    evidenceRef: { file, line, quote, attribution: 'self' },
  }
}

function makeCtx(llmText) {
  const llm = {
    stream() {
      return (async function* () {
        yield { type: 'text-delta', text: llmText }
        yield { type: 'finish', reason: 'stop' }
      })()
    },
  }
  return {
    get(name) {
      if (name === 'llm') return llm
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'fake', model: 'fake' }) }
      return null
    },
  }
}

let seq = 0
async function runAE({ sea, userText, llmText, reply = '好，我记着。', evidenceRef = null, env = null } = {}) {
  const sid = `sid-wo-${++seq}`
  const prev = {}
  if (env) {
    for (const [k, v] of Object.entries(env)) {
      prev[k] = process.env[k]
      if (v == null) delete process.env[k]
      else process.env[k] = String(v)
    }
  }
  try {
    return await runAutoExtract({
      ctx: makeCtx(llmText),
      agent: { session: { header: { id: sid } } },
      sid, sea, userText, reply, evidenceRef,
    })
  } finally {
    if (env) {
      for (const [k, v] of Object.entries(prev)) {
        if (v === undefined) delete process.env[k]
        else process.env[k] = v
      }
    }
  }
}

const candJson = (cands) => JSON.stringify(Array.isArray(cands) ? cands : [cands])

test('H21 默认 shadow：每个候选记一条 ADD 账，主写/旧卡/raw 不变，账本可控', async () => {
  const sea = 'wo-main'
  const text = `我决定从明天起每天晨跑三公里，晚上十点前必须睡觉。${MARKET}`
  const cand = {
    title: '晨跑计划-' + MARKET,
    text: '他决定从明天起每天晨跑三公里，晚上十点前睡觉。',
    kind: 'fact', category: ['决定'], imp: 0.7,
    quote: '我决定从明天起每天晨跑三公里，晚上十点前必须睡觉',
  }
  const old = oldCard(1, '旧卡-别动', '他以前在周末去爬山。', { cat: ['生活'] })
  seedSea(sea, { oldCards: [old], rawFiles: { [OLD_DATE]: ['我周末去爬山。'], [RAW_DATE]: [text] } })
  const ref = { file: RAW_DATE, line: 1, quote: text.slice(0, 200) }
  const dataBefore = readFileSync(join(ROOT, 'seas', sea, 'data.json'))
  const rawHashBefore = shaFile(join(ROOT, 'seas', sea, 'raw', RAW_DATE))
  const oldHashBefore = shaFile(join(ROOT, 'seas', sea, 'raw', OLD_DATE))

  const r = await runAE({ sea, userText: text, llmText: candJson([cand]), evidenceRef: ref })
  assert.equal(r.written, 1, '影子模式不该挡自动写：' + JSON.stringify(r))
  const wo = r.writeOps
  assert.ok(wo, '默认 shadow 应返回 writeOps 摘要')
  assert.equal(wo.mode, 'shadow')
  assert.equal(wo.enforce, false)
  assert.equal(wo.requested, 'default')
  assert.equal(wo.n, 1)
  assert.equal(wo.ops, 1)
  assert.equal(wo.errors, 0)
  assert.equal(wo.actions.ADD, 1)
  assert.equal(wo.gates.allow, 1)
  assert.equal(wo.blocked, 0)
  assert.equal(wo.quotePresent, 1)
  assert.equal(wo.quoteGrounded, 1)
  assert.equal(wo.quoteFabricated, 0)
  assert.equal(wo.rawResolved, 1)
  assert.equal(wo.userBacked, 1)
  assert.equal(wo.outcomes.written, 1)
  assert.ok(wo.ms >= 0 && wo.ms < 5000, '影子记账耗时异常：' + wo.ms)

  // 账本：按海分片、哈希链、无正文/无绝对路径
  const ledger = W.opsFile(ROOT, sea)
  assert.equal(existsSync(ledger), true, '没写 state/write-ops/<sea>.jsonl')
  const v = W.verifyOps(ROOT, sea)
  assert.equal(v.ok, true, '账本哈希链破了：' + JSON.stringify(v.broken))
  assert.equal(v.count, 1)
  const ops = W.readOps(ROOT, sea)
  const op = ops[0]
  assert.equal(op.sea, sea)
  assert.equal(op.mode, 'shadow')
  assert.equal(op.state, 'shadow')
  assert.equal(op.action, 'ADD')
  assert.equal(op.source, 'autoextract')
  assert.equal(op.actor, 'auto')
  assert.equal(op.shadow.applied, false, '影子不得标记为已应用')
  assert.equal(op.shadow.wouldBlock, false)
  assert.equal(op.shadow.wouldApply, true)
  assert.equal(op.gate.decision, 'allow')
  assert.equal(op.evidence.file, RAW_DATE)
  assert.equal(op.evidence.line, 1)
  assert.equal(op.evidence.who, 'user')
  assert.equal(op.evidence.userBacked, true)
  assert.ok(op.evidence.rawHash, 'evidence 缺 rawHash')
  assert.ok(op.evidence.quoteHash, 'evidence 缺 quoteHash')
  assert.ok(op.evidence.quoteLen > 0, 'evidence 缺 quoteLen')
  const fp = W.fingerprintCandidate(cand)
  assert.equal(op.titleHash, fp.titleHash, 'titleHash 不可追溯')
  assert.equal(op.textHash, fp.textHash, 'textHash 不可追溯')
  assert.equal(op.actual.outcome, 'written')
  assert.equal(op.actual.wrote, true)
  assert.equal(op.actual.writeOk, true)
  assert.deepEqual(op.actual.existingGate, { nearDup: false, threadCovered: false, updateHits: [] })
  assert.ok(op.opId && /^wo-/.test(op.opId), '缺 opId')

  // 主写结果：只多一张新卡；旧卡原样；raw 一字节不动
  const data = JSON.parse(readFileSync(join(ROOT, 'seas', sea, 'data.json'), 'utf8'))
  assert.equal(data.points.length, 2, '影子和主写合起来应正好 +1 张卡')
  const newCard = data.points.find((p) => p.id !== 1)
  assert.ok(newCard, '自动写的新卡不在')
  assert.equal(newCard.title, cand.title)
  assert.equal(newCard.evidenceRef.file, RAW_DATE)
  assert.equal(newCard.evidenceRef.line, 1)
  assert.equal(op.newId, newCard.id, 'op.newId 应指向新卡 id')
  assert.equal(op.actual.cardId, newCard.id, 'actual.cardId 应指向新卡 id')
  const oldAfter = data.points.find((p) => p.id === 1)
  assert.deepEqual(oldAfter, old, '影子/自动写改动了旧卡')
  const rawHashAfter = shaFile(join(ROOT, 'seas', sea, 'raw', RAW_DATE))
  assert.equal(rawHashAfter, rawHashBefore, 'raw 被影子改了')
  assert.equal(shaFile(join(ROOT, 'seas', sea, 'raw', OLD_DATE)), oldHashBefore, '旧 raw 被改了')
  assert.notEqual(shaBuf(dataBefore), adDigest(sea), '正常自动写应写入新卡（摘要变化只来自主写）')

  // 状态面：只新增 state/write-ops/<sea>.jsonl；seas 下无影子文件
  assert.deepEqual(listFiles(join(ROOT, 'state')), [`write-ops/${sea}.jsonl`], '影子写了 state/write-ops 之外的 state 文件')
  assert.equal(listFiles(join(ROOT, 'seas', sea)).some((f) => /write-ops/.test(f)), false, '影子把账本写进 seas 了')
  const ledgerText = readFileSync(ledger, 'utf8')
  assert.equal(ledgerText.includes(MARKET), false, '账本泄漏 title/text/quote 正文')
  assert.equal(ledgerText.includes('晨跑计划'), false, '账本泄漏标题')
  assert.equal(ledgerText.includes('每天晨跑三公里'), false, '账本泄漏正文/引文')
  assert.equal(ledgerText.includes(ROOT), false, '账本泄漏绝对路径')

  // audit：只记计数，不吐路径/正文
  const rows = auditRows('auto-extract-write-ops').filter((x) => x.sea === sea)
  assert.equal(rows.length, 1, '影子审计行数不对')
  const a = rows[0]
  assert.equal(a.shadow, true)
  assert.equal(a.requested, 'default')
  assert.equal(a.enforceDowngraded, false)
  assert.equal(a.n, 1)
  assert.equal(a.ops, 1)
  assert.equal(a.errors, 0)
  assert.equal(a.actions.ADD, 1)
  assert.equal(a.gates.allow, 1)
  assert.equal(a.quoteGrounded, 1)
  assert.equal(a.rawResolved, 1)
  assert.equal(a.userBacked, 1)
  assert.equal(a.outcomes.written, 1)
  assert.equal(a.opIds[0], op.opId)
  assertNoAbsPath(a, 'audit')
})

test('H21 UPDATE 候选只记账不盖卡：影子 UPDATE/review 不执行，主写仍按现有逻辑', async () => {
  const sea = 'wo-upd'
  const oldText = '融资条款：100 万、15%，期权池 5%。'
  const newText = '融资条款改成 100 万、10% 股权 + 5% 期权池，投后创始人 85%。'
  const old = oldCard(1, '融资条款口径', oldText, { file: OLD_DATE, line: 1, quote: oldText })
  seedSea(sea, { oldCards: [old], rawFiles: { [OLD_DATE]: [oldText], [RAW_DATE]: [newText] } })
  const cand = {
    title: '融资条款口径', text: newText, kind: 'fact', category: ['事实'], imp: 0.8,
    quote: '融资条款改成 100 万、10% 股权',
  }
  const ref = { file: RAW_DATE, line: 1, quote: newText.slice(0, 200) }
  const r = await runAE({ sea, userText: newText, llmText: candJson([cand]), evidenceRef: ref })
  assert.equal(r.written, 1, '数字更新候选应照常主写：' + JSON.stringify(r))
  const wo = r.writeOps
  assert.equal(wo.actions.UPDATE, 1)
  assert.equal(wo.gates.review, 1)
  assert.equal(wo.requiresReview, 1)
  assert.equal(wo.blocked, 0)
  assert.equal(wo.outcomes.written, 1)
  assert.equal(wo.quoteGrounded, 1)

  const data = JSON.parse(readFileSync(join(ROOT, 'seas', sea, 'data.json'), 'utf8'))
  assert.equal(data.points.length, 2, '主写应新增一张卡')
  const oldAfter = data.points.find((p) => p.id === 1)
  const newCard = data.points.find((p) => p.id !== 1)
  assert.ok(newCard, '新口径卡不在')
  // 影子没有盖旧卡：旧卡不 dead / 不 supersededBy / 不 archived；notes 是 autoextract 原有「新口径见 #」逻辑。
  assert.equal(oldAfter.dead, undefined, '影子把旧卡标死了')
  assert.equal(oldAfter.supersededBy, undefined, '影子替旧卡写了 supersededBy')
  assert.equal(oldAfter.archived, undefined, '影子归档了旧卡')
  assert.equal(oldAfter.title, old.title)
  assert.equal(oldAfter.text, old.text)
  assert.ok((oldAfter.notes || []).some((n) => /新口径见/.test(String(n && n.text || ''))), '既有「新口径见」批注丢失（与影子无关）')

  const ops = W.readOps(ROOT, sea)
  assert.equal(ops.length, 1)
  const op = ops[0]
  assert.equal(op.action, 'UPDATE')
  assert.equal(op.subtype, 'numeric-update')
  assert.deepEqual(op.targetIds, [1])
  assert.equal(op.requiresReview, true)
  assert.equal(op.gate.decision, 'review')
  assert.equal(op.gate.applyAllowed, false)
  assert.equal(op.shadow.applied, false)
  assert.equal(op.shadow.wouldApply, false)
  assert.equal(op.shadow.wouldBlock, false)
  assert.equal(op.shadow.requiresReview, true)
  assert.equal(op.actual.outcome, 'written')
  assert.equal(op.actual.cardId, newCard.id)
  assert.equal(op.newId, newCard.id)
  assert.deepEqual(op.actual.existingGate.updateHits, [1], '影子没对上 autoextract 现有的数字更新旧卡')
  assert.equal(op.before.cards[0].id, 1, '缺旧卡 before 快照（回滚/复核要）')
  assert.equal(W.verifyOps(ROOT, sea).ok, true)
  assert.equal(readFileSync(W.opsFile(ROOT, sea), 'utf8').includes('融资条款'), false, '账本泄漏正文')
  assertNoAbsPath(auditRows('auto-extract-write-ops').filter((x) => x.sea === sea), 'audit')
})

test('H21 影子零副作用：shadowAutoWriteOps 前后 ADDigest/raw/文件清单不变；legacy raw 回退与开关矩阵', () => {
  const sea = 'wo-helper'
  const oldText = '融资条款：100 万、15%，期权池 5%。'
  const newText = '融资条款改成 100 万、10% 股权 + 5% 期权池，投后创始人 85%。'
  const old = oldCard(1, '融资条款口径', oldText, { file: OLD_DATE, line: 1, quote: oldText })
  seedSea(sea, { oldCards: [old], rawFiles: { [OLD_DATE]: [oldText], [RAW_DATE]: [newText] } })
  // legacy 布局：<root>/<海>/raw（旧根/未迁移）
  mkdirSync(join(ROOT, 'wo-legacy', 'raw'), { recursive: true })
  writeFileSync(join(ROOT, 'wo-legacy', 'raw', RAW_DATE),
    JSON.stringify({ at: Date.now(), who: 'user', text: newText, attribution: 'self' }) + '\n', 'utf8')
  const legacyRaw = W.resolveRaw(ROOT, 'wo-legacy', { file: RAW_DATE, line: 1, quote: newText.slice(0, 200) })
  assert.equal(legacyRaw.ok, true, 'legacy raw 布局回退失败：' + legacyRaw.why)
  assert.equal(legacyRaw.userBacked, true, 'legacy raw 用户原话判定失败')
  const newRaw = W.resolveRaw(ROOT, sea, { file: RAW_DATE, line: 1, quote: newText.slice(0, 200) })
  assert.equal(newRaw.ok, true, '新根 raw 布局解析失败')

  const dataBefore = adDigest(sea)
  const rawBefore = shaFile(join(ROOT, 'seas', sea, 'raw', RAW_DATE))
  const seasBefore = listFiles(join(ROOT, 'seas'))
  const stateBefore = listFiles(join(ROOT, 'state'))
  const cand = {
    title: '融资条款口径', text: newText, kind: 'fact', category: ['事实'], imp: 0.8,
    quote: '融资条款改成 100 万、10% 股权',
  }
  const T0 = Date.now()
  const summary = shadowAutoWriteOps({
    sea,
    cands: [cand],
    outcomes: [{ outcome: 'written', wrote: true, cardId: 42, writeOk: true, existingGate: { nearDup: false, threadCovered: false, updateHits: [1] } }],
    oldCards: [old],
    beforeData: { points: [old] },
    evidenceRef: { file: RAW_DATE, line: 1, quote: newText.slice(0, 200) },
    root: ROOT, now: T0,
  })
  assert.equal(summary.mode, 'shadow')
  assert.equal(summary.n, 1)
  assert.equal(summary.ops, 1)
  assert.equal(summary.errors, 0)
  assert.equal(summary.actions.UPDATE, 1)
  assert.equal(summary.gates.review, 1)
  assert.equal(summary.requiresReview, 1)
  assert.equal(summary.blocked, 0)
  assert.equal(summary.quoteGrounded, 1)
  assert.equal(summary.rawResolved, 1)
  assert.equal(summary.userBacked, 1)
  assert.equal(summary.outcomes.written, 1)

  // 影子本身不写 data/raw/其它状态：摘要/字节/文件清单完全不变
  assert.equal(adDigest(sea), dataBefore, 'ADDigest 被影子改了（影子不应写 data.json）')
  assert.equal(shaFile(join(ROOT, 'seas', sea, 'raw', RAW_DATE)), rawBefore, '影子改了 raw')
  assert.equal(JSON.stringify(listFiles(join(ROOT, 'seas'))), JSON.stringify(seasBefore), '影子在 seas 下新增/删了文件')
  const stateAfter = listFiles(join(ROOT, 'state'))
  assert.deepEqual(stateAfter, [...stateBefore, `write-ops/${sea}.jsonl`].sort(), '影子写了 state/write-ops 之外的文件')

  const ops = W.readOps(ROOT, sea)
  assert.equal(ops.length, 1)
  const op = ops[0]
  assert.equal(op.action, 'UPDATE')
  assert.deepEqual(op.targetIds, [1])
  assert.equal(op.actual.outcome, 'written')
  assert.equal(op.actual.cardId, 42, '影子只记账：cardId 应原样记下调用方给的写入回执，不验证/不改卡')
  assert.equal(op.newId, 42)
  assert.equal(op.before.cards[0].id, 1)
  assert.equal(op.state, 'shadow')
  assert.equal(W.verifyOps(ROOT, sea).ok, true)

  // 影子 helper 自己关掉：不写账、不写审计
  const auditBefore = auditRows('auto-extract-write-ops').length
  const offSummary = shadowAutoWriteOps({
    sea: 'wo-off2', cands: [cand], outcomes: [{ outcome: 'written', cardId: 43 }],
    oldCards: [old], beforeData: { points: [old] }, evidenceRef: { file: RAW_DATE, line: 1, quote: newText },
    root: ROOT, env: { C2_WRITE_OPS: '0' },
  })
  assert.equal(offSummary.skipped, 'off')
  assert.equal(existsSync(W.opsFile(ROOT, 'wo-off2')), false, 'helper 关闭时仍写了账本')
  assert.equal(auditRows('auto-extract-write-ops').length, auditBefore, 'helper 关闭时仍写了审计')

  // 开关矩阵
  const dflt = W.writeOpsFlags({})
  assert.equal(dflt.mode, 'shadow')
  assert.equal(dflt.shadow, true)
  assert.equal(dflt.enforce, false)
  assert.equal(dflt.allowLive, true)
  assert.equal(W.writeOpsFlags({ C2_WRITE_OPS: 'shadow' }).mode, 'shadow')
  assert.equal(W.writeOpsFlags({ C2_WRITE_OPS: '0' }).mode, 'off')
  for (const v of ['1', 'enforce', 'on', 'true']) {
    const f = W.writeOpsFlags({ C2_WRITE_OPS: v })
    assert.equal(f.mode, 'shadow', `${v} 不应变成 enforce`)
    assert.equal(f.enforce, false, `${v} 不允许启用严闸执行`)
    assert.equal(f.requestedEnforce, true)
    assert.equal(f.downgradedEnforce, true)
  }
  assert.equal(W.writeOpsFlags({ C2_WRITE_OPS: 'shadow', C2_WRITE_OPS_ALLOW_LIVE: '0' }).allowLive, false)

  // 错误摘要去掉绝对路径
  const s1 = sanitizeShadowErr(new Error('EISDIR: open ' + join(ROOT, 'state', 'write-ops', 'x.jsonl') + ' failed'), ROOT)
  assert.equal(s1.includes(ROOT), false, '错误摘要泄漏 root：' + s1)
  assert.equal(/(?:[A-Za-z]:[\\/])/.test(s1), false, '错误摘要泄漏盘符路径：' + s1)
  assert.match(s1, /EISDIR/)
  const s2 = sanitizeShadowErr('failed at C:\\Users\\Somebody\\secret\\file.jsonl and /home/x/y', '')
  assert.equal(/(?:[A-Za-z]:[\\/]|\/home\/)/.test(s2), false, '错误摘要泄漏绝对路径：' + s2)
})

test('H21 开关：C2_WRITE_OPS=0 零写入；C2_WRITE_OPS=1 降级 shadow 且不阻塞', async () => {
  // 1) 关：自动写照常写卡，但不写账本、不写影子审计
  const seaOff = 'wo-off'
  const textOff = `我决定以后每周三晚上去游泳。${MARKET}`
  const candOff = { title: '游泳计划-' + MARKET, text: '他决定以后每周三晚上去游泳。', kind: 'fact', category: ['决定'], imp: 0.7, quote: '我决定以后每周三晚上去游泳' }
  seedSea(seaOff, { rawFiles: { [RAW_DATE]: [textOff] } })
  const auditOffBefore = auditRows('auto-extract-write-ops').filter((x) => x.sea === seaOff).length
  const rOff = await runAE({ sea: seaOff, userText: textOff, llmText: candJson([candOff]), evidenceRef: { file: RAW_DATE, line: 1, quote: textOff.slice(0, 200) }, env: { C2_WRITE_OPS: '0' } })
  assert.equal(rOff.written, 1, 'C2_WRITE_OPS=0 不该影响自动写：' + JSON.stringify(rOff))
  assert.equal(rOff.writeOps, undefined, '关开关不应返回 writeOps 摘要')
  assert.equal(existsSync(W.opsFile(ROOT, seaOff)), false, 'C2_WRITE_OPS=0 仍写了账本')
  assert.equal(auditRows('auto-extract-write-ops').filter((x) => x.sea === seaOff).length, auditOffBefore, 'C2_WRITE_OPS=0 仍写了影子审计')
  assert.equal(listFiles(join(ROOT, 'state')).some((f) => f.includes(seaOff)), false, 'C2_WRITE_OPS=0 仍写了 state')
  assert.equal(readSea(seaOff).points.length, 1, '关开关时自动写没落卡')

  // 2) 1/enforce：任务明确不做严闸执行——降级为 shadow，只记账，绝不拦自动写
  const seaEnf = 'wo-enf'
  const textEnf = `我决定把闹钟调到六点半，这样早上就能多出半小时跑步。${MARKET}`
  const candEnf = { title: '闹钟计划-' + MARKET, text: '他决定把闹钟调到六点半，早上多出半小时跑步。', kind: 'fact', category: ['决定'], imp: 0.6, quote: '我决定把闹钟调到六点半' }
  seedSea(seaEnf, { rawFiles: { [RAW_DATE]: [textEnf] } })
  // 故意不给 evidenceRef：严闸在这个候选上会 block；若真执行 enforce 就会把自动写拦掉。
  const rEnf = await runAE({ sea: seaEnf, userText: textEnf, llmText: candJson([candEnf]), evidenceRef: null, env: { C2_WRITE_OPS: '1' } })
  assert.equal(rEnf.written, 1, 'C2_WRITE_OPS=1 不该阻塞自动写：' + JSON.stringify(rEnf))
  const wo = rEnf.writeOps
  assert.ok(wo)
  assert.equal(wo.mode, 'shadow')
  assert.equal(wo.enforce, false)
  assert.equal(wo.requested, '1')
  assert.equal(wo.enforceDowngraded, true)
  assert.equal(wo.blocked, 1, '无原话候选应被影子严闸标 block')
  assert.equal(wo.gates.block, 1)
  assert.equal(wo.outcomes.written, 1, '自动写仍应成功')
  const ops = W.readOps(ROOT, seaEnf)
  assert.equal(ops.length, 1)
  assert.equal(ops[0].gate.decision, 'block')
  assert.equal(ops[0].shadow.wouldBlock, true)
  assert.equal(ops[0].shadow.wouldApply, false)
  assert.equal(ops[0].shadow.applied, false)
  assert.equal(ops[0].shadow.enforceDowngraded, true)
  assert.equal(ops[0].actual.outcome, 'written')
  const newCard = readSea(seaEnf).points[0]
  assert.ok(newCard, 'enforce 降级时自动写没落卡')
  assert.equal(ops[0].newId, newCard.id)
  const audit = auditRows('auto-extract-write-ops').filter((x) => x.sea === seaEnf)
  assert.equal(audit.length, 1)
  assert.equal(audit[0].enforceDowngraded, true)
  assert.equal(audit[0].blocked, 1)
  assert.equal(audit[0].outcomes.written, 1)
  assertNoAbsPath(audit[0], 'audit')
})

test('H21 按海分片、不跨海：两个海各记各的账，互不出现对方记录', async () => {
  const seaA = 'wo-a'
  const seaB = 'wo-b'
  const textA = `我决定以后每天早上喝一杯温水。${MARKET}`
  const textB = `我决定以后每天晚上十点关手机。${MARKET}`
  const candA = { title: '晨起喝水-' + MARKET, text: '他决定以后每天早上喝一杯温水。', kind: 'fact', category: ['习惯'], imp: 0.6, quote: '我决定以后每天早上喝一杯温水' }
  const candB = { title: '十点关手机-' + MARKET, text: '他决定以后每天晚上十点关手机。', kind: 'fact', category: ['习惯'], imp: 0.6, quote: '我决定以后每天晚上十点关手机' }
  seedSea(seaA, { rawFiles: { [RAW_DATE]: [textA] } })
  seedSea(seaB, { rawFiles: { [RAW_DATE]: [textB] } })
  const rA = await runAE({ sea: seaA, userText: textA, llmText: candJson([candA]), evidenceRef: { file: RAW_DATE, line: 1, quote: textA.slice(0, 200) } })
  const rB = await runAE({ sea: seaB, userText: textB, llmText: candJson([candB]), evidenceRef: { file: RAW_DATE, line: 1, quote: textB.slice(0, 200) } })
  assert.equal(rA.written, 1)
  assert.equal(rB.written, 1)
  assert.equal(rA.writeOps.ops, 1)
  assert.equal(rB.writeOps.ops, 1)

  const fA = W.opsFile(ROOT, seaA)
  const fB = W.opsFile(ROOT, seaB)
  assert.notEqual(fA, fB)
  assert.equal(existsSync(fA), true)
  assert.equal(existsSync(fB), true)
  const opsA = W.readOps(ROOT, seaA)
  const opsB = W.readOps(ROOT, seaB)
  assert.equal(opsA.length, 1)
  assert.equal(opsB.length, 1)
  assert.equal(opsA[0].sea, seaA)
  assert.equal(opsB[0].sea, seaB)
  assert.equal(opsA[0].titleHash, W.fingerprintCandidate(candA).titleHash)
  assert.equal(opsB[0].titleHash, W.fingerprintCandidate(candB).titleHash)
  const ledgerA = readFileSync(fA, 'utf8')
  const ledgerB = readFileSync(fB, 'utf8')
  assert.equal(ledgerA.includes(MARKET), false)
  assert.equal(ledgerB.includes(MARKET), false)
  assert.equal(ledgerA.includes(W.fingerprintCandidate(candB).titleHash), false, 'A 海账本出现 B 海候选')
  assert.equal(ledgerB.includes(W.fingerprintCandidate(candA).titleHash), false, 'B 海账本出现 A 海候选')
  assert.equal(W.verifyOps(ROOT, seaA).ok, true)
  assert.equal(W.verifyOps(ROOT, seaB).ok, true)
  // 数据也不跨海
  assert.equal(readSea(seaA).points.length, 1)
  assert.equal(readSea(seaB).points.length, 1)
  assert.match(readSea(seaA).points[0].title, /晨起喝水/)
  assert.match(readSea(seaB).points[0].title, /十点关手机/)
  // 审计按海
  const aA = auditRows('auto-extract-write-ops').filter((x) => x.sea === seaA)
  const aB = auditRows('auto-extract-write-ops').filter((x) => x.sea === seaB)
  assert.equal(aA.length, 1)
  assert.equal(aB.length, 1)
  assert.equal(aA[0].actions.ADD, 1)
  assert.equal(aB[0].actions.ADD, 1)
  assertNoAbsPath([aA[0], aB[0]], 'audit')
})

test('H21 重复/幂等：第二次被既有闸跳过 → 影子记 NOOP，不重复写卡，不破链', async () => {
  const sea = 'wo-dup'
  const text = `我决定以后每周日给家里打一次电话。${MARKET}`
  const cand = { title: '周日打电话-' + MARKET, text: '他决定以后每周日给家里打一次电话。', kind: 'fact', category: ['决定'], imp: 0.7, quote: '我决定以后每周日给家里打一次电话' }
  seedSea(sea, { rawFiles: { [RAW_DATE]: [text] } })
  const ref = { file: RAW_DATE, line: 1, quote: text.slice(0, 200) }
  const r1 = await runAE({ sea, userText: text, llmText: candJson([cand]), evidenceRef: ref })
  assert.equal(r1.written, 1)
  const digest1 = adDigest(sea)
  assert.equal(W.readOps(ROOT, sea).length, 1)
  const op1 = W.readOps(ROOT, sea)[0]
  assert.equal(op1.action, 'ADD')

  // 换一个 sid 再跑同一句：自动写的既有去重闸会跳过；影子应记 NOOP，不重复写卡
  const r2 = await runAE({ sea, userText: text, llmText: candJson([cand]), evidenceRef: ref })
  assert.equal(r2.written, 0, '同一候选第二次不该再写卡：' + JSON.stringify(r2))
  assert.ok(['near-dup', 'thread-covered'].includes(r2.skipped), '第二次应按既有去重闸跳过：' + JSON.stringify(r2))
  assert.equal(adDigest(sea), digest1, '第二次重复跑改了 data.json 摘要')
  assert.equal(readSea(sea).points.length, 1, '重复跑写了第二张卡')
  const ops = W.readOps(ROOT, sea)
  assert.equal(ops.length, 2, '影子应把被跳过的那次也记一条 NOOP')
  const op2 = ops[1]
  assert.equal(op2.action, 'NOOP', '影子没把重复候选判成 NOOP：' + op2.action + '/' + op2.subtype)
  assert.match(op2.subtype, /same-session/, 'NOOP 应带同会话子类')
  assert.equal(op2.actual.outcome.startsWith('skipped-'), true, 'actual.outcome 应记被既有闸跳过：' + op2.actual.outcome)
  assert.equal(op2.actual.wrote, false)
  assert.equal(op2.actual.cardId, null)
  assert.equal(op2.shadow.applied, false)
  assert.equal(op2.state, 'shadow')
  assert.equal(op2.gate.blocked, false)
  assert.equal(op2.gate.decision, 'allow', 'NOOP 的严闸应为 allow（不是 block/review）')
  assert.equal(W.verifyOps(ROOT, sea).ok, true, '追加 NOOP 后哈希链破了')
  const wo2 = r2.writeOps
  assert.equal(wo2.actions.NOOP, 1)
  assert.equal(wo2.outcomes[op2.actual.outcome], 1)
  const aud = auditRows('auto-extract-write-ops').filter((x) => x.sea === sea)
  assert.equal(aud.length, 2)
  assert.equal(aud[1].actions.NOOP, 1)
  assert.equal(aud[1].outcomes[op2.actual.outcome], 1)
  assertNoAbsPath(aud, 'audit')
})

test('H21 失败隔离：写账失败不影响自动写；审计不吐绝对路径', async () => {
  const sea = 'wo-fail'
  const text = `我决定以后每天晚上读二十页书。${MARKET}`
  const cand = { title: '睡前读书-' + MARKET, text: '他决定以后每天晚上读二十页书。', kind: 'fact', category: ['习惯'], imp: 0.7, quote: '我决定以后每天晚上读二十页书' }
  seedSea(sea, { rawFiles: { [RAW_DATE]: [text] } })
  const ledger = W.opsFile(ROOT, sea)
  // 故意把账本路径占成目录：appendOp 必失败（EISDIR），验证只记审计/计数、不拖垮主写。
  mkdirSync(ledger, { recursive: true })
  try {
    const r = await runAE({ sea, userText: text, llmText: candJson([cand]), evidenceRef: { file: RAW_DATE, line: 1, quote: text.slice(0, 200) } })
    assert.equal(r.written, 1, '影子写账失败拖垮了自动写：' + JSON.stringify(r))
    assert.equal(r.error, undefined, '影子写账失败让 autoextract 报错了')
    const wo = r.writeOps
    assert.ok(wo, '失败时也应返回计数摘要')
    assert.equal(wo.mode, 'shadow')
    assert.equal(wo.n, 1)
    assert.equal(wo.ops, 0)
    assert.equal(wo.errors, 1)
    assert.equal(wo.ok, false)
    assert.equal(wo.actions.ADD, 1, '分类仍应计入摘要（样本不丢）')
    assert.equal(wo.outcomes.written, 1)
    assert.ok(wo.errorSamples.length >= 1)
    assertNoAbsPath(wo.errorSamples, 'writeOps.errorSamples')
    assert.equal(wo.errorSamples.join(' ').includes(ROOT), false)

    // 主写与数据照常；旧卡没有；新卡在；seas 下没被影子污染
    const d = readSea(sea)
    assert.equal(d.points.length, 1, '失败隔离下自动写没落卡')
    assert.equal(d.points[0].title, cand.title)
    assert.equal(existsSync(ledger), true)
    assert.equal(statSync(ledger).isDirectory(), true)

    const aud = auditRows('auto-extract-write-ops').filter((x) => x.sea === sea)
    assert.equal(aud.length, 1, '失败时也应留一条审计计数')
    assert.equal(aud[0].shadow, true)
    assert.equal(aud[0].n, 1)
    assert.equal(aud[0].ops, 0)
    assert.equal(aud[0].errors, 1)
    assert.equal(aud[0].outcomes.written, 1)
    assert.ok(Array.isArray(aud[0].errorSamples) && aud[0].errorSamples.length >= 1)
    assertNoAbsPath(aud[0], 'audit')
  } finally {
    try { rmSync(ledger, { recursive: true, force: true }) } catch {}
  }
})

test('H21 live 快照不被测试碰：临时 HOME+root，live 无测试海/无测试 marker', () => {
  assert.equal(resolve(ACTIVE_ROOT), resolve(ROOT), 'ACTIVE_ROOT 没落在测试 root（测试会写 live）')
  assert.equal(resolve(ROOT).toLowerCase() === resolve(LIVE).toLowerCase(), false, '测试 root 指向了 live')
  assert.equal(resolve(ROOT).toLowerCase().startsWith(resolve(TEST_HOME).toLowerCase()), true, '测试 root 不在临时 HOME 下')

  // 测试海绝不进 live
  const liveSeasAfter = (() => {
    try { return readdirSync(join(LIVE, 'seas')).sort() } catch { return [] }
  })()
  for (const s of TEST_SEAS) {
    assert.equal(liveSeasAfter.includes(s), false, `测试海 ${s} 出现在 live seas`)
    assert.equal(existsSync(join(LIVE, 'state', 'write-ops', s + '.jsonl')), false, `测试海 ${s} 的影子账出现在 live`)
  }
  // live seas 列表（目录级）不应因测试多/少（live 对话只写已有海里的文件）
  assert.deepEqual(liveSeasAfter, LIVE_SEAS_BEFORE, 'live seas 列表在测试期间变了')

  // 更硬的泄漏判据：live 的 data/raw/影子账里不许出现测试唯一 marker 或 titleHash
  const titleHashes = [
    W.fingerprintCandidate({ title: '晨跑计划-' + MARKET }).titleHash,
    W.fingerprintCandidate({ title: '周日打电话-' + MARKET }).titleHash,
  ].filter(Boolean)
  const hits = []
  const scan = (file, label) => {
    try {
      const txt = readFileSync(file, 'utf8')
      if (txt.includes(MARKET) || titleHashes.some((h) => txt.includes(h))) hits.push(label)
    } catch {}
  }
  for (const sea of liveSeasAfter) {
    scan(join(LIVE, 'seas', sea, 'data.json'), `seas/${sea}/data.json`)
    const rawDir = join(LIVE, 'seas', sea, 'raw')
    try {
      for (const f of readdirSync(rawDir)) if (/\.jsonl$/.test(f)) scan(join(rawDir, f), `seas/${sea}/raw/${f}`)
    } catch {}
  }
  const woDir = join(LIVE, 'state', 'write-ops')
  try {
    for (const f of readdirSync(woDir)) scan(join(woDir, f), `state/write-ops/${f}`)
  } catch {}
  assert.deepEqual(hits, [], '测试 marker/titleHash 漏进 live：' + hits.join(', '))

  // 测试账本都在临时 root 里
  assert.equal(existsSync(W.opsFile(ROOT, 'wo-main')), true)
  assert.equal(existsSync(W.opsFile(ROOT, 'wo-dup')), true)
  assert.equal(W.verifyOps(ROOT, 'wo-main').ok, true)
  assert.equal(W.verifyOps(ROOT, 'wo-dup').ok, true)
})
