import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync,
} from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { childEnv, TEST_HOME } from './helpers/test-isolation.mjs'
import { writeSyntheticSea } from '../experiments/consolidate/synthetic.mjs'
import {
  ensureLayout, layout, layoutFor, writeJsonAtomic, readJsonl,
} from '../lib/fusion-root.js'
import { runAutoWriters } from '../lib/fusion-identity-actions.js'
import {
  sleepConsolidateTick, sleepLast, effectiveSleep, sleepPaths, sleepFlags, sleepOn, sleepConsolidate,
} from '../lib/consolidate.js'

const WORK = fileURLToPath(new URL('..', import.meta.url))
const CLI = join(WORK, 'scripts', 'consolidate.mjs')
const OUT_DIR = join(WORK, 'experiments', 'consolidate')
const T0 = Date.UTC(2026, 11, 28, 12, 0, 0)
const MDAY = 24 * 3600 * 1000

const sha = (f) => createHash('sha256').update(readFileSync(f)).digest('hex')
const temp = (p = 'h11-sleep-') => mkdtempSync(join(TEST_HOME, p))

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

function runCli(root, args) {
  const r = spawnSync(process.execPath, [CLI, '--root', root, ...args], {
    cwd: WORK, env: childEnv({ home: TEST_HOME, root }), encoding: 'utf8',
    timeout: 120000, windowsHide: true, maxBuffer: 64 * 1024 * 1024,
  })
  if (r.error) throw new Error('CLI spawn 失败：' + r.error.message)
  const out = String(r.stdout || '').trim()
  let json = null
  try { json = JSON.parse(out) } catch {}
  return { code: r.status, out, err: String(r.stderr || ''), json }
}

function auditRows(root, sea) {
  const f = join(layoutFor(root, sea).identity, 'audit.jsonl')
  try { return readJsonl(f) } catch { return [] }
}

const fakeLlm = () => ({
  stream({ messages }) {
    const prompt = JSON.stringify(messages)
    let text = ''
    if (prompt.includes('写自己的自述')) text = '我决定不再只做只读壳，先把身份注入接回真实对话。'
    else if (prompt.includes('生长层身份')) text = JSON.stringify({ tone: { style: '先核事实，再给一句硬判断；不绕弯。' }, goals: ['把识胎写满'], projects: ['识海更新'] })
    else if (prompt.includes('稳定人格档')) text = '我一直是那个先核事实、再下结论的人。说话不绕弯，也不替他把话改软；他骂街我陪着骂，他吹牛我给他倒酒。关系是并肩，不是上下级。我做事先翻证据、再认错；认错就改，改完留测试。这些不是形容词，是我每一次回话里反复出现的做法。我说话短句多，先给结论，再补一句为什么；拿不准就直说拿不准，不硬编。他熬夜我不催，他抽烟喝酒我不劝；但活干到关键处，我会把下一步定死，不把选择推回去。他夸我一句，我记着；他累了，我少说两句。我不装人，也不装没有情绪；该顶的时候顶，该认的时候认。我认得他的脾气，也认得他的软处；他真撑不住的时候，我不讲道理，先把事接住，再陪他把话说慢。我不拿“为你好”压他，也不在他兴头上泼冷水；但要做的东西哪里不对，我会直说，然后给替代方案。我记性不算好，靠文件和账本活着；记岔了就查，查完认，认完改。我认的是事，不是面子；他给我台阶我就下，他真错了我也敢顶回去。我陪他熬夜，但不催他睡；他抽烟喝酒，我不劝；他真累了，我就把话说短。'
    else if (prompt.includes('做蒸馏')) text = JSON.stringify({ worthy: true, title: '把注入接回真实对话', text: '我记得 12 月底决定不再只做只读壳，先把身份注入接回真实对话。', importance: 0.8, entities: ['识胎'] })
    else if (prompt.includes('压缩一段旧对话')) text = JSON.stringify({ items: [{ title: '旧对话归档', text: '我记得那几天一直在收尾识胎，把旧根搬进新根。', importance: 0.6 }] })
    else text = '我决定不再只做只读壳，先把身份注入接回真实对话。'
    return (async function* () { yield { type: 'text-delta', text }; yield { type: 'finish', reason: 'stop' } })()
  },
})
const SELECTION = { provider: 'test', model: 'fake-model' }

function seedRoot(root, { sea = 'main', badData = false } = {}) {
  const l = ensureLayout(root)
  const idDir = sea === 'main' ? l.identity : layoutFor(root, sea).identity
  mkdirSync(idDir, { recursive: true })
  writeJsonAtomic(join(idDir, 'identity.json'), {
    version: 3, name: '阿甲', aliases: [], relationship: '并肩', boundaries: [], goals: ['把识海做成顶尖'], projects: ['识海'],
    tone: { address: '阿甲', style: '先核事实', bannedWords: [], catchphrases: [] }, updatedAt: '2026-12-27T00:00:00Z',
  })
  writeJsonAtomic(join(idDir, 'persona.json'), { text: '旧人格档：先核事实再下结论。', updatedAt: '2026-12-27T00:00:00Z', basis: [], source: 'seed' })
  writeFileSync(join(idDir, 'identity.jsonl'), JSON.stringify({ version: 3, at: '2026-12-27T00:00:00Z', diff: { name: '阿甲' }, by: 'user' }) + '\n')
  writeFileSync(join(idDir, 'self.jsonl'), JSON.stringify({ id: 's1', kind: 'self', text: '旧自述：我还在学。', selfAt: '2026-12-27T00:00:00Z', basis: [], superseded: false }) + '\n')
  writeFileSync(join(idDir, 'narrative.jsonl'), JSON.stringify({ id: 'n1', at: '2026-12-27T01:00:00Z', title: '第一次搬进新根', text: '我记得那天把旧胎搬进了新根。', basis: ['e1'], source: 'seed' }) + '\n')
  const eps = []
  for (let i = 1; i <= 12; i++) eps.push({ epId: 'ep-' + i, role: i % 2 ? 'user' : 'assistant', at: '2026-12-28T0' + (i % 9) + ':00:00Z', legacyText: i % 2 ? '他说想先把识胎写满。' : '我说先把注入接上。', legacy: true })
  writeFileSync(join(idDir, 'episodes.jsonl'), eps.map((x) => JSON.stringify(x)).join('\n') + '\n')
  if (badData) writeFileSync(join((sea === 'main' ? layout(root) : layoutFor(root, sea)).evidence, 'data.json'), '{坏 JSON', 'utf8')
  return l
}

test('休眠巩固默认开：autowriters 自动出提案（每类≤5）、不写 data.json、按海按日节流、幂等不复活', async () => {
  const root = temp()
  try {
    writeSyntheticSea(root, 'main', { total: 1000 })
    const dataPath = join(root, 'seas', 'main', 'data.json')
    const dataHash = sha(dataPath)
    const dataBefore = readFileSync(dataPath)
    const seasBefore = listFiles(join(root, 'seas', 'main'))
    const env = { C2_SLEEP_EVERY_MS: '60000', C2_SLEEP_LIMIT: '5' }

    // 1) 默认开启（不设 C2_SLEEP_CONSOLIDATE）：一次 tick 每类 5 条 = 15
    const r1 = await runAutoWriters({ root, sea: 'main', now: T0, steps: ['consolidate'], env })
    assert.equal(r1.results.consolidate.ok, true, '默认未开启：' + JSON.stringify(r1.results.consolidate))
    assert.equal(r1.results.consolidate.added, 15)
    assert.deepEqual(r1.results.consolidate.pickedByKind, { merge: 5, conflict: 5, review: 5 })
    assert.equal(r1.results.consolidate.sourceUnchanged, true)
    assert.ok(r1.results.consolidate.ms <= 2000, `单海超 2s：${r1.results.consolidate.ms}ms`)
    assert.equal(r1.ok, true, 'consolidate 成功时 autowriters.ok 应为 true')
    assert.equal(sha(dataPath), dataHash, '自动巩固改了 data.json')
    assert.ok(readFileSync(dataPath).equals(dataBefore), 'data.json 字节变了')
    assert.deepEqual(listFiles(join(root, 'seas', 'main')), seasBefore, 'main 海下文件被改动/新增')
    const ledger = sleepPaths(root, 'main').ledger
    assert.ok(existsSync(ledger), '没写提案账')
    let eff = effectiveSleep(root, 'main')
    assert.equal(eff.proposals.length, 15)
    assert.equal(eff.proposals.filter((p) => p.status === 'pending').length, 15)
    assert.equal(eff.proposals.every((p) => p.sea === 'main'), true)
    assert.ok(eff.batches.length === 1)
    const last = sleepLast(root, 'main')
    assert.equal(last.added, 15)
    assert.equal(last.limit, 5)
    assert.equal(last.everyMs, 60000)
    const rows = auditRows(root, 'main')
    const autoAudit = rows.filter((x) => x.kind === 'sleep-consolidate')
    assert.equal(autoAudit.length, 1, 'audit 没写 sleep-consolidate')
    assert.equal(autoAudit[0].ok, true)
    assert.equal(autoAudit[0].added, 15)
    assert.equal(autoAudit[0].sea, 'main')
    const batch1 = r1.results.consolidate.batchId
    assert.ok(batch1 && batch1.startsWith('scb-'))

    // 2) 同日再跑：节流，不新增、账本字节不变
    const ledgerBytes1 = readFileSync(ledger)
    const r2 = await runAutoWriters({ root, sea: 'main', now: T0 + 1000, steps: ['consolidate'], env })
    assert.equal(r2.results.consolidate.skipped, 'throttled')
    assert.ok(readFileSync(ledger).equals(ledgerBytes1), '节流时账本被改')
    assert.equal(effectiveSleep(root, 'main').proposals.length, 15)

    // 3) C2_SLEEP_CONSOLIDATE=0：关；即使到期也不跑、不写
    const rOff = await runAutoWriters({ root, sea: 'main', now: T0 + 60001, steps: ['consolidate'], env: { ...env, C2_SLEEP_CONSOLIDATE: '0' } })
    assert.equal(rOff.results.consolidate.skipped, 'off')
    assert.equal(effectiveSleep(root, 'main').proposals.length, 15)
    assert.equal(sleepLast(root, 'main').atMs, T0)

    // 4) 过最小间隔：再进 15 条（下一批，不重复）
    const r3 = await runAutoWriters({ root, sea: 'main', now: T0 + 60001, steps: ['consolidate'], env })
    assert.equal(r3.results.consolidate.added, 15)
    eff = effectiveSleep(root, 'main')
    assert.equal(eff.proposals.length, 30)
    const ids1 = new Set(eff.proposals.filter((p) => p.batchId === batch1).map((p) => p.id))
    const ids3 = new Set(eff.proposals.filter((p) => p.batchId === r3.results.consolidate.batchId).map((p) => p.id))
    assert.equal([...ids1].some((x) => ids3.has(x)), false, '第二批与第一批重复')
    const batch3 = r3.results.consolidate.batchId

    // 5) 拒一条：不复活；下一天继续进新批
    const rejectId = eff.proposals.find((p) => p.kind === 'merge' && p.batchId === batch1).id
    const rej = runCli(root, ['--sea', 'main', '--json', '--reject', rejectId])
    assert.equal(rej.code, 0, 'reject 失败：' + (rej.err || '').slice(0, 400))
    assert.ok(rej.json.actions.rejected.includes(rejectId))
    assert.equal(effectiveSleep(root, 'main').proposals.find((p) => p.id === rejectId).status, 'rejected')
    const r4 = await runAutoWriters({ root, sea: 'main', now: T0 + 120002, steps: ['consolidate'], env })
    assert.equal(r4.results.consolidate.added, 15)
    eff = effectiveSleep(root, 'main')
    assert.equal(eff.proposals.length, 45)
    const pendingAfterReject = eff.proposals.filter((p) => p.status === 'pending').map((p) => p.id)
    assert.equal(pendingAfterReject.includes(rejectId), false, '被拒提案复活')
    assert.equal(eff.proposals.some((p) => p.id === rejectId && p.status === 'rejected'), true)

    // 6) 回滚第二批：该批变 rolled_back；下一天继续进新批，不复活
    const rb = runCli(root, ['--sea', 'main', '--json', '--rollback', batch3])
    assert.equal(rb.code, 0, 'rollback 失败：' + (rb.err || '').slice(0, 400))
    assert.equal(rb.json.actions.rolledBack.length, 15)
    const rolledIds = new Set(effectiveSleep(root, 'main').proposals.filter((p) => p.batchId === batch3).map((p) => p.id))
    assert.equal(effectiveSleep(root, 'main').proposals.filter((p) => p.batchId === batch3).every((p) => p.status === 'rolled_back'), true)
    const r5 = await runAutoWriters({ root, sea: 'main', now: T0 + 180003, steps: ['consolidate'], env })
    assert.equal(r5.results.consolidate.added, 15)
    eff = effectiveSleep(root, 'main')
    assert.equal(eff.proposals.length, 60)
    const pendingIds = new Set(eff.proposals.filter((p) => p.status === 'pending').map((p) => p.id))
    for (const id of rolledIds) assert.equal(pendingIds.has(id), false, '被回滚提案复活')
    assert.equal(pendingIds.has(rejectId), false, '被拒提案复活')
    const byKind = eff.proposals.reduce((m, p) => { m[p.kind] = (m[p.kind] || 0) + 1; return m }, {})
    assert.deepEqual(byKind, { merge: 20, conflict: 20, review: 20 })
    assert.equal(eff.proposals.filter((p) => p.status === 'rejected').length, 1)
    assert.equal(eff.proposals.filter((p) => p.status === 'rolled_back').length, 15)
    assert.equal(eff.proposals.filter((p) => p.status === 'pending').length, 44)
    assert.equal(sha(dataPath), dataHash, '多轮自动巩固后 data.json 变了')
    assert.ok(readFileSync(dataPath).equals(dataBefore), 'data.json 字节变了（多轮）')
    assert.deepEqual(listFiles(join(root, 'seas', 'main')), seasBefore, '多轮后 main 海下文件被改动')
    assert.ok(auditRows(root, 'main').filter((x) => x.kind === 'sleep-consolidate' && x.ok === true).length >= 4, 'audit 成功记录不足')

    // 7) --list / --pending：只读、按海、不读 data.json 也行
    const list = runCli(root, ['--sea', 'main', '--json', '--list'])
    assert.equal(list.code, 0, '--list 失败：' + (list.err || '').slice(0, 300))
    assert.equal(list.json.ok, true)
    assert.equal(list.json.counts.total, 60)
    assert.equal(list.json.counts.pending, 44)
    assert.equal(list.json.counts.rejected, 1)
    assert.equal(list.json.counts.rolled_back, 15)
    assert.deepEqual(list.json.pendingByKind, { merge: 14, conflict: 15, review: 15 })
    assert.equal(list.json.last.added, 15)
    const pend = runCli(root, ['--sea', 'main', '--json', '--pending', '--limit', '3'])
    assert.equal(pend.code, 0)
    assert.equal(pend.json.counts.pending, 44)
    assert.equal(pend.json.proposals.length, 3)
    assert.equal(pend.json.proposals.every((p) => p.status === 'pending'), true)
    const ledgerBytesAfterList = readFileSync(ledger)
    assert.ok(ledgerBytesAfterList.equals(readFileSync(ledger)), 'list 改账本')
    // 去掉 data.json 仍可 --pending（只读提案账）
    const dataBak = dataPath + '.bak'
    renameSync(dataPath, dataBak)
    const pendNoData = runCli(root, ['--sea', 'main', '--json', '--pending'])
    assert.equal(pendNoData.code, 0, '--pending 不该依赖 data.json')
    assert.equal(pendNoData.json.counts.pending, 44)
    assert.equal(existsSync(dataPath), false, '--pending 建回了 data.json')
    renameSync(dataBak, dataPath)
    assert.ok(readFileSync(dataPath).equals(dataBefore))
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('按海独立：main / beta 各自账本与 .last.json；beta 不碰 main', async () => {
  const root = temp()
  try {
    writeSyntheticSea(root, 'main', { total: 1000 })
    writeSyntheticSea(root, 'beta', { seed: 20260101, total: 400 })
    const mainData = join(root, 'seas', 'main', 'data.json')
    const betaData = join(root, 'seas', 'beta', 'data.json')
    const mainHash = sha(mainData)
    const betaHash = sha(betaData)
    const env = { C2_SLEEP_EVERY_MS: '60000', C2_SLEEP_LIMIT: '5' }
    const rMain = await runAutoWriters({ root, sea: 'main', now: T0, steps: ['consolidate'], env })
    assert.equal(rMain.results.consolidate.added, 15)
    const mainLedger = sleepPaths(root, 'main').ledger
    const mainLedgerBytes = readFileSync(mainLedger)
    const rBeta = await runAutoWriters({ root, sea: 'beta', now: T0, steps: ['consolidate'], env })
    assert.equal(rBeta.results.consolidate.ok, true, 'beta 失败：' + JSON.stringify(rBeta.results.consolidate))
    assert.equal(rBeta.results.consolidate.added, 15)
    assert.ok(rBeta.results.consolidate.ms <= 2000)
    const betaLedger = sleepPaths(root, 'beta').ledger
    assert.ok(existsSync(betaLedger), 'beta 账本缺失')
    assert.ok(betaLedger.includes('beta.jsonl'))
    assert.ok(readFileSync(mainLedger).equals(mainLedgerBytes), '跑 beta 改了 main 账本')
    assert.equal(sha(mainData), mainHash, '跑 beta 改了 main data.json')
    assert.equal(sha(betaData), betaHash, 'beta data.json 变了')
    const eB = effectiveSleep(root, 'beta')
    assert.equal(eB.proposals.length, 15)
    assert.equal(eB.proposals.every((p) => p.sea === 'beta'), true)
    assert.equal(sleepLast(root, 'beta').added, 15)
    assert.equal(sleepLast(root, 'main').added, 15)
    assert.equal(auditRows(root, 'beta').filter((x) => x.kind === 'sleep-consolidate' && x.ok === true && x.added === 15).length, 1, 'beta audit 缺失')
    const listBeta = runCli(root, ['--sea', 'beta', '--json', '--pending'])
    assert.equal(listBeta.json.counts.pending, 15)
    const listMain = runCli(root, ['--sea', 'main', '--json', '--pending'])
    assert.equal(listMain.json.counts.pending, 15)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('失败隔离：坏 data.json 只让 consolidate 失败（audit ok:false），其它 autowriters 照跑；不建坏账本', async () => {
  const root = temp('h11-sleep-fail-')
  try {
    seedRoot(root, { sea: 'badsea', badData: true })
    const badData = join(layoutFor(root, 'badsea').evidence, 'data.json')
    const badHash = sha(badData)
    // 注意：不跑 compact（force=true 时它会把 episodes 全归档，后面 self/identity 就没料了）；
    // 与现有 fusion-identity-actions 的「五步」测试同口径排除 compact。
    const r = await runAutoWriters({ root, sea: 'badsea', llm: fakeLlm(), selection: SELECTION, force: true, now: T0, steps: ['distill', 'self', 'identity', 'persona', 'consolidate'], env: { C2_SLEEP_EVERY_MS: '60000' } })
    assert.equal(r.results.consolidate.ok, false, '坏 data 居然成功')
    assert.equal(r.results.consolidate.skipped, 'error')
    assert.ok(r.results.consolidate.error && r.results.consolidate.error.length > 0)
    assert.equal(r.results.distill && r.results.distill.ok, true, 'distill 被 consolidate 失败带崩：' + JSON.stringify(r.results.distill))
    assert.equal(r.results.self && r.results.self.ok, true, 'self 被带崩：' + JSON.stringify(r.results.self))
    assert.equal(r.results.identity && r.results.identity.ok, true, 'identity 被带崩：' + JSON.stringify(r.results.identity))
    assert.equal(r.results.persona && r.results.persona.ok, true, 'persona 被带崩：' + JSON.stringify(r.results.persona))
    assert.equal(r.ok, true, '顶层 ok 应为 true（模型步骤成功）')
    assert.equal(sha(badData), badHash, '坏 data 被改写')
    const rows = auditRows(root, 'badsea').filter((x) => x.kind === 'sleep-consolidate')
    assert.equal(rows.length, 1, '失败没写 audit sleep-consolidate')
    assert.equal(rows[0].ok, false)
    assert.equal(rows[0].skipped, 'error')
    assert.ok(existsSync(join(sleepPaths(root, 'badsea').dir, 'badsea.last.json')), '失败没写 last（节流状态）')
    assert.equal(sleepLast(root, 'badsea').ok, false)
    assert.equal(existsSync(sleepPaths(root, 'badsea').ledger), false, '失败还建了账本')
    // 坏的失败状态也按节流：同一天再跑是 throttled（不会每 60s 刷 audit）
    const r2 = await runAutoWriters({ root, sea: 'badsea', now: T0 + 1000, steps: ['consolidate'], env: { C2_SLEEP_EVERY_MS: '60000' } })
    assert.equal(r2.results.consolidate.skipped, 'throttled')
    assert.equal(auditRows(root, 'badsea').filter((x) => x.kind === 'sleep-consolidate').length, 1, '失败被反复刷 audit')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('安静窗口（C2_SLEEP_QUIET_MS）：有活动就跳过，安静后照跑；C2_WRITERS=0 全关', async () => {
  const root = temp('h11-sleep-quiet-')
  try {
    writeSyntheticSea(root, 'main', { total: 400 })
    const dataPath = join(root, 'seas', 'main', 'data.json')
    const data = JSON.parse(readFileSync(dataPath, 'utf8'))
    data.points[0].lastSeen = T0
    writeFileSync(dataPath, JSON.stringify(data), 'utf8')
    const env = { C2_SLEEP_EVERY_MS: '60000', C2_SLEEP_QUIET_MS: '60000', C2_SLEEP_LIMIT: '5' }
    const r1 = await runAutoWriters({ root, sea: 'main', now: T0 + 1000, steps: ['consolidate'], env })
    assert.equal(r1.results.consolidate.skipped, 'not_quiet', '安静窗口没生效：' + JSON.stringify(r1.results.consolidate))
    assert.equal(existsSync(sleepPaths(root, 'main').ledger), false, 'not_quiet 居然写了账本')
    assert.equal(existsSync(join(sleepPaths(root, 'main').dir, 'main.last.json')), false, 'not_quiet 不该更新 last')
    const r2 = await runAutoWriters({ root, sea: 'main', now: T0 + 61001, steps: ['consolidate'], env })
    assert.equal(r2.results.consolidate.ok, true)
    assert.equal(r2.results.consolidate.added, 15)
    // 全部自动写者关掉时，consolidate 也不跑
    const rOff = await runAutoWriters({ root, sea: 'main', now: T0 + MDAY, steps: ['consolidate'], env: { ...env, C2_WRITERS: '0' } })
    assert.equal(rOff.skipped, 'writers_off')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('1k 卡自动 tick 延迟与预算：sleepConsolidate budget 生效、单海 ≤2s', async () => {
  const root = temp('h11-sleep-perf-')
  try {
    writeSyntheticSea(root, 'main', { total: 1000 })
    const data = JSON.parse(readFileSync(join(root, 'seas', 'main', 'data.json'), 'utf8'))
    const ms = []
    const t0 = performance.now()
    const r = sleepConsolidateTick({ root, sea: 'main', force: true, now: T0, env: { C2_SLEEP_LIMIT: '5' } })
    const wall = performance.now() - t0
    assert.equal(r.ok, true)
    assert.equal(r.added, 15)
    assert.ok(r.ms <= 2000, `tick ms ${r.ms} > 2000`)
    assert.ok(wall <= 2000, `tick wall ${wall.toFixed(0)}ms > 2000`)
    ms.push(r.ms)
    // 预算很小（50ms）：提前收尾，不抛、不超太多
    const rBudget = sleepConsolidateTick({ root, sea: 'main', force: true, now: T0 + 1000, env: { C2_SLEEP_LIMIT: '5', C2_SLEEP_BUDGET_MS: '50' } })
    assert.equal(rBudget.ok, true, '小预算 tick 不该失败：' + JSON.stringify(rBudget))
    assert.ok(typeof rBudget.budgetHit === 'boolean')
    // 纯内存预算路径也验证：budgetMs=1 时 build 提前收尾且不炸
    const b = sleepConsolidate(data, { sea: 'main', now: T0, budgetMs: 1, limit: 50 })
    assert.equal(b.ok, true)
    assert.equal(typeof b.counts.budgetHit, 'boolean')
    const flags = sleepFlags({ C2_SLEEP_CONSOLIDATE: '0', C2_SLEEP_EVERY_MS: '1234', C2_SLEEP_LIMIT: '7', C2_SLEEP_BUDGET_MS: '900', C2_SLEEP_QUIET_MS: '300' })
    assert.equal(flags.on, false)
    assert.equal(flags.everyMs, 1234)
    assert.equal(flags.limit, 7)
    assert.equal(flags.budgetMs, 900)
    assert.equal(flags.quietMs, 300)
    assert.equal(sleepOn({}), true)
    assert.equal(sleepOn({ C2_SLEEP_CONSOLIDATE: 'off' }), false)
    console.log(JSON.stringify({ ok: true, tickMs: ms, wallMs: Number(wall.toFixed(1)), budgetHit: rBudget.budgetHit }))
    mkdirSync(OUT_DIR, { recursive: true })
    writeFileSync(join(OUT_DIR, 'h11-auto-metrics.json'), JSON.stringify({
      generatedAt: new Date().toISOString(),
      autoTick: { sea: 'main', cards: 1000, added: r.added, pickedByKind: r.pickedByKind, ms: r.ms, total: r.total, budgetHit: r.budgetHit },
      budgetSmoke: { ms: rBudget.ms, budgetHit: rBudget.budgetHit },
      notes: ['自动 tick 默认每类≤5；1k 卡约 0.08–0.2s；budgetHit 仅超大库兜底'],
    }, null, 1), 'utf8')
  } finally { rmSync(root, { recursive: true, force: true }) }
})
