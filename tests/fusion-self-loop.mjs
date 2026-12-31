#!/usr/bin/env node
/**
 * 自述闭环测试（P0-2）
 * ====================
 * 验三件事：
 *   1) lib/fusion-self.js：writeSelf → identity/self.jsonl（main 在根，其他海在 seas/<海>/identity/），
 *      旧条 superseded、新条 supersedes、latestSelf/loadIdentity 看到同一条；写完清 self-due 待办。
 *   2) memory_add kind='self'（新根模式）同时写海 data.json 与 identity/self.jsonl；
 *      fusion-life 的 selfDue/takePending 与它读同一条（心跳 selfId 同步、到点不再催）。
 *   3) 不设 CONSCIOUSNESS_HOME 时保持旧行为：只写旧根 data.json，不新增 identity/self.jsonl。
 *
 * 只碰 mkdtemp 临时根；不写 live、不碰真 ~/.dsh / ~/.shitai；不联网、不调模型。
 * 跑法：node --test tests/fusion-self-loop.mjs
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  existsSync, readFileSync, writeFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { ensureLayout, ensureSea, layoutFor, writeJsonAtomic, loadIdentity } from '../lib/fusion-root.js'
import { localDay } from '../lib/day.js'
import {
  writeSelf, latestSelf, readSelfs, selfPaths, clearSelfDuePending,
} from '../lib/fusion-self.js'
import { tickLife, takePending, readPending } from '../lib/fusion-life.js'

const SELF = fileURLToPath(import.meta.url)
const CHILD_ENV = 'FUSION_SELF_LOOP_CHILD'
const FALLBACK_ENV = 'FUSION_SELF_LOOP_FALLBACK'

const temp = () => mkdtempSync(join(tmpdir(), 'fusion-self-loop-'))
const NOW = new Date(2026, 11, 28, 10, 0, 0, 0).getTime()
const iso = (ms) => new Date(ms).toISOString()
const readText = (p) => readFileSync(p, 'utf8')
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'))
const readLines = (p) => {
  if (!existsSync(p)) return []
  return readText(p).split(/\r?\n/).filter((x) => x.trim()).map((x) => JSON.parse(x))
}

const TEXT1 = '我原以为自述写得越长越像反省，后来才认：一句能对上今天的事，就够了。'
const TEXT2 = '今天被一句“先给人看能看懂的三条”点醒，我把自述收短了，也不拿清单当交代。'
const TEXT_X = '小明这片海的自述只写小明的事，不碰大肥鱼那一份。'
const TITLE1 = '自述测试：第一版'
const TITLE2 = '自述测试：第二版'
const TITLE_X = '自述测试：小明'

function baselinePoint(id, title, text) {
  const t = NOW - 86400000
  return {
    id, title, titleFull: title, text, kind: 'fact', tag: '〔实〕', era: 'dsh',
    imp: 0.7, src: 'node', x: 0, y: 0, z: 0,
    born: t, lastSeen: t + 3600000, recallCount: 0, strength: 30,
    arousal: 3, polarity: 0, category: ['事件'], evidenceRef: null, entities: [],
    conflictWith: [], confidence: 0.9, schemaVersion: 3,
  }
}

function seedNewRoot(root) {
  ensureLayout(root)
  ensureSea(root, 'xiaoming', { name: '小明', relationship: '朋友' })
  const ml = layoutFor(root, 'main')
  const xl = layoutFor(root, 'xiaoming')
  writeJsonAtomic(join(ml.identity, 'identity.json'), {
    version: 2, name: '大肥鱼', relationship: '并肩', tone: { address: '苏苏侠' },
    boundaries: [], goals: [], projects: [], updatedAt: iso(NOW - 86400000),
  })
  writeFileSync(join(ml.identity, 'self.jsonl'), '', 'utf8')
  writeJsonAtomic(join(ml.evidence, 'data.json'), { version: 3, points: [baselinePoint(1, '新根主海基线', '主海基线。')], edges: [] })
  writeJsonAtomic(join(xl.identity, 'identity.json'), {
    version: 1, name: '小明', relationship: '朋友', tone: { address: '小明' },
    boundaries: [], goals: [], projects: [], updatedAt: iso(NOW - 86400000),
  })
  writeFileSync(join(xl.identity, 'self.jsonl'), '', 'utf8')
  writeJsonAtomic(join(xl.evidence, 'data.json'), { version: 3, points: [baselinePoint(11, '新根小明基线', '小明基线。')], edges: [] })
  mkdirSync(join(root, 'state'), { recursive: true })
  writeFileSync(join(root, 'state', 'bindings.json'), JSON.stringify({ v: 1, bySid: { 'w-xm': { sea: 'xiaoming', at: 0 } } }), 'utf8')
  return { ml, xl }
}

function seedOldRoot(home) {
  const oldMain = join(home, '.dsh', 'consciousness-seas', 'main')
  mkdirSync(oldMain, { recursive: true })
  const data = JSON.stringify({ version: 3, points: [baselinePoint(1, '旧根基线', '旧根基线，不许动。')], edges: [] }, null, 2)
  writeFileSync(join(oldMain, 'data.json'), data, 'utf8')
  return { oldMain, oldData: join(oldMain, 'data.json'), oldText: data }
}

async function runChild() {
  const paths = await import('../lib/paths.js')
  const { ensureLayout, loadIdentity } = await import('../lib/fusion-root.js')
  const { addTool } = await import('../lib/tools.js')
  const { tickLife, takePending, readPending } = await import('../lib/fusion-life.js')
  const { latestSelf } = await import('../lib/fusion-self.js')
  const { selfForInject, selfDue } = await import('../lib/self-note.js')
  const root = process.env.CONSCIOUSNESS_HOME
  ensureLayout(root)
  const out = { paths: { usingNewRoot: paths.USING_NEW_ROOT, seasDir: paths.SEAS_DIR } }

  // 1) 到点 → 待办 → 取走（takePending 可取）
  const t0 = Date.now()
  const tick0 = tickLife({ root, sea: 'main', now: t0 })
  const taken = takePending(root, 'main')
  out.tick0 = { ok: tick0.ok, dueSelf: tick0.dueSelf, why: tick0.due && tick0.due.why }
  out.taken = taken.map((x) => ({ kind: x.kind, why: x.why }))
  out.pendingAfterTake = readPending(root, 'main').length

  // 2) memory_add kind='self'（main，显式 sea，force 跳过去重）
  const add1 = await addTool.execute(
    { title: TITLE1, text: TEXT1, kind: 'self', sea: 'main', force: true },
    { agent: { session: { header: { id: 'w-main' } } } },
  )
  const after1 = latestSelf(root, 'main')
  const tick1 = tickLife({ root, sea: 'main', now: Date.now() + 1000 })
  out.add1 = { ok: !!(add1 && add1.ok), log: String((add1 && add1.log) || '').slice(0, 500) }
  out.after1 = after1 && { id: after1.id, text: after1.text, cardId: after1.cardId }
  out.tick1 = { selfId: tick1.heartbeat && tick1.heartbeat.selfId, dueSelf: tick1.dueSelf, pending: (tick1.pending || []).length }
  out.take1 = takePending(root, 'main').length

  // 3) 第二条：旧条 superseded、新条接替；心跳 selfId 跟着变
  const add2 = await addTool.execute(
    { title: TITLE2, text: TEXT2, kind: 'self', sea: 'main', force: true },
    { agent: { session: { header: { id: 'w-main' } } } },
  )
  const after2 = latestSelf(root, 'main')
  const tick2 = tickLife({ root, sea: 'main', now: Date.now() + 2000 })
  out.add2 = { ok: !!(add2 && add2.ok), log: String((add2 && add2.log) || '').slice(0, 500) }
  out.after2 = after2 && { id: after2.id, text: after2.text, cardId: after2.cardId }
  out.tick2 = { selfId: tick2.heartbeat && tick2.heartbeat.selfId, dueSelf: tick2.dueSelf, pending: (tick2.pending || []).length }
  out.take2 = takePending(root, 'main').length

  // 4) 小明：走窗口绑定（w-xm → xiaoming），只落小明的 self.jsonl
  const addX = await addTool.execute(
    { title: TITLE_X, text: TEXT_X, kind: 'self', force: true },
    { agent: { session: { header: { id: 'w-xm' } } } },
  )
  const afterX = latestSelf(root, 'xiaoming')
  const tickX = tickLife({ root, sea: 'xiaoming', now: Date.now() + 3000 })
  out.addX = { ok: !!(addX && addX.ok), log: String((addX && addX.log) || '').slice(0, 500) }
  out.afterX = afterX && { id: afterX.id, text: afterX.text, cardId: afterX.cardId }
  out.tickX = { selfId: tickX.heartbeat && tickX.heartbeat.selfId, dueSelf: tickX.dueSelf, pending: (tickX.pending || []).length }
  out.takeX = takePending(root, 'xiaoming').length

  // 5) 旧读口也看到同一条（self-note：listSelf/selfForInject/selfDue 都读新根 self.jsonl）
  const note = selfForInject('main')
  const noteDue = selfDue('main')
  const noteX = selfForInject('xiaoming')
  const noteXDue = selfDue('xiaoming')
  out.note = { text: note && note.text, id: note && note.id }
  out.noteDue = { due: !!(noteDue && noteDue.due), why: noteDue && noteDue.why }
  out.noteX = { text: noteX && noteX.text, id: noteX && noteX.id }
  out.noteXDue = { due: !!(noteXDue && noteXDue.due), why: noteXDue && noteXDue.why }

  // 6) 身份档现行自述与 latestSelf 一致（loadIdentity.activeSelf）
  const idn = loadIdentity(root, 'main')
  out.identity = {
    version: idn.version,
    selfCount: (idn.selfs || []).length,
    activeSelfId: idn.activeSelf && idn.activeSelf.id,
    activeSelfText: idn.activeSelf && idn.activeSelf.text,
  }
  out.now = Date.now()
  process.stdout.write('__RESULT__' + JSON.stringify(out) + '\n')
}

async function runFallbackChild() {
  const paths = await import('../lib/paths.js')
  const { addTool } = await import('../lib/tools.js')
  const root = join(process.env.USERPROFILE, '.dsh', 'consciousness')
  const oldData = join(paths.SEAS_DIR, 'main', 'data.json')
  const add = await addTool.execute(
    { title: '旧根自述卡', text: '不设新根时，自述只按旧行为落海 data.json。', kind: 'self', sea: 'main', force: true },
    { agent: { session: { header: { id: 'w-main' } } } },
  )
  let oldDataJson = null
  try { oldDataJson = JSON.parse(readFileSync(oldData, 'utf8')) } catch {}
  process.stdout.write('__RESULT__' + JSON.stringify({
    usingNewRoot: paths.USING_NEW_ROOT,
    seasDir: paths.SEAS_DIR,
    newRootExists: existsSync(root),
    oldData,
    oldPointCount: oldDataJson && Array.isArray(oldDataJson.points) ? oldDataJson.points.length : -1,
    oldSelfCount: oldDataJson && Array.isArray(oldDataJson.points) ? oldDataJson.points.filter((p) => p && p.kind === 'self').length : -1,
    add: { ok: !!(add && add.ok), log: String((add && add.log) || '').slice(0, 500) },
  }) + '\n')
}

if (process.env[CHILD_ENV] === '1') {
  await runChild()
} else if (process.env[FALLBACK_ENV] === '1') {
  await runFallbackChild()
} else {
  // ---------- 1) writeSelf / latestSelf 单模块（不依赖 env） ----------
  test('writeSelf：只叠不盖、latestSelf/loadIdentity 同一条、重试去重、清 self-due、多海隔离、参数校验', () => {
    const root = temp()
    try {
      ensureLayout(root)
      ensureSea(root, 'xiaoming', { name: '小明', relationship: '朋友' })
      const ml = layoutFor(root, 'main')
      const xl = layoutFor(root, 'xiaoming')
      writeJsonAtomic(join(ml.identity, 'identity.json'), { version: 2, name: '大肥鱼', relationship: '并肩', tone: { address: '苏苏侠' }, boundaries: [], goals: [], projects: [] })
      writeFileSync(join(ml.identity, 'self.jsonl'), '', 'utf8')
      writeJsonAtomic(join(xl.identity, 'identity.json'), { version: 1, name: '小明', relationship: '朋友', tone: { address: '小明' }, boundaries: [], goals: [], projects: [] })
      writeFileSync(join(xl.identity, 'self.jsonl'), '', 'utf8')
      writeJsonAtomic(join(ml.evidence, 'data.json'), { points: [] })

      // 还没自述 → 今天到点；tick 写 self-due
      const t0 = tickLife({ root, sea: 'main', now: NOW })
      assert.equal(t0.dueSelf, true)
      assert.deepEqual(readPending(root, 'main').map((x) => x.kind), ['self-due'])

      // writeSelf 支持清待办（默认清）——写 self 就是消费 self-due
      const w1 = writeSelf({ root, sea: 'main', text: '第一版自述', selfAt: NOW, id: 'self-1', cardId: 101, basis: ['101'], title: '测试', source: 'test' })
      assert.equal(w1.ok, true, 'writeSelf 失败：' + (w1.error || ''))
      assert.equal(w1.appended, true)
      assert.equal(w1.id, 'self-1')
      assert.equal(w1.clearedPending, 1, 'writeSelf 应清掉 self-due 待办')
      assert.equal(readPending(root, 'main').length, 0, '待办没清空（会自激循环）')
      assert.equal(selfPaths(root, 'main').file, join(root, 'identity', 'self.jsonl'))
      assert.equal(selfPaths(root, 'xiaoming').file, join(root, 'seas', 'xiaoming', 'identity', 'self.jsonl'))

      let rows = readSelfs(root, 'main')
      assert.equal(rows.length, 1)
      assert.equal(rows[0].kind, 'self')
      assert.equal(rows[0].text, '第一版自述')
      assert.equal(rows[0].superseded, false)
      assert.equal(rows[0].cardId, '101')
      assert.deepEqual(rows[0].basis, ['101'])
      assert.equal(rows[0].source, 'test')
      assert.equal(latestSelf(root, 'main').id, 'self-1')
      assert.equal(loadIdentity(root, 'main').activeSelf.id, 'self-1')
      assert.equal(latestSelf(root, 'xiaoming'), null, '小明的自述不该被 main 的 writeSelf 写出来')

      // tick 后心跳 selfId 同步、今天不再到点、不再塞 self-due
      const t1 = tickLife({ root, sea: 'main', now: NOW + 1000 })
      assert.equal(t1.dueSelf, false, '今天已自述，不该再到点')
      assert.equal(t1.heartbeat.selfId, 'self-1')
      assert.deepEqual(readPending(root, 'main'), [])
      // takePending 仍可用（清空后返回空）；
      assert.deepEqual(takePending(root, 'main'), [])

      // 第二条：旧条标 superseded，新条 supersedes；旧正文不动
      const w2 = writeSelf({ root, sea: 'main', text: '第二版自述', selfAt: NOW + 2000, id: 'self-2', cardId: 102, basis: ['102'] })
      assert.equal(w2.ok, true)
      assert.deepEqual(w2.superseded, ['self-1'])
      rows = readSelfs(root, 'main')
      assert.equal(rows.length, 2)
      assert.equal(rows[0].text, '第一版自述', '旧正文被改了')
      assert.equal(rows[0].superseded, true, '旧条没标 superseded')
      assert.equal(rows[1].text, '第二版自述')
      assert.deepEqual(rows[1].supersedes, ['self-1'])
      assert.equal(rows[1].superseded, false)
      assert.equal(latestSelf(root, 'main').id, 'self-2')
      const idn = loadIdentity(root, 'main')
      assert.equal(idn.activeSelf.id, 'self-2')
      assert.equal(idn.activeSelf.text, '第二版自述')
      assert.equal(idn.selfs.length, 2, '旧行必须保留')
      const t2 = tickLife({ root, sea: 'main', now: NOW + 3000 })
      assert.equal(t2.heartbeat.selfId, 'self-2')

      // 同一张卡重试：不写第二份自述（deduped），文件行数不变
      const w2again = writeSelf({ root, sea: 'main', text: '第二版自述', cardId: '102', selfAt: NOW + 4000 })
      assert.equal(w2again.ok, true)
      assert.equal(w2again.deduped, true)
      assert.equal(w2again.appended, false)
      assert.equal(readSelfs(root, 'main').length, 2, '重试写了重复自述')
      assert.equal(latestSelf(root, 'main').id, 'self-2')

      // 60 秒内同正文重试（没带 cardId）：也不写第二行
      const w2retry = writeSelf({ root, sea: 'main', text: '第二版自述', selfAt: NOW + 4500 })
      assert.equal(w2retry.ok, true)
      assert.equal(w2retry.deduped, true)
      assert.equal(w2retry.appended, false)
      assert.equal(w2retry.id, 'self-2')
      assert.equal(readSelfs(root, 'main').length, 2, '同正文重试写了第二行')

      // 小明独立：main 不动
      const wx = writeSelf({ root, sea: 'xiaoming', text: '小明自述', selfAt: NOW + 5000, id: 'xm-1' })
      assert.equal(wx.ok, true)
      assert.equal(wx.file, join(root, 'seas', 'xiaoming', 'identity', 'self.jsonl'))
      assert.equal(readSelfs(root, 'xiaoming').length, 1)
      assert.equal(readSelfs(root, 'main').length, 2, '小明写入动了 main 的 self.jsonl')
      assert.equal(latestSelf(root, 'main').id, 'self-2')
      assert.equal(latestSelf(root, 'xiaoming').id, 'xm-1')
      const tx = tickLife({ root, sea: 'xiaoming', now: NOW + 6000 })
      assert.equal(tx.dueSelf, false)
      assert.equal(tx.heartbeat.selfId, 'xm-1')

      // 参数校验：不落盘、不抛
      assert.equal(writeSelf({ root: '', sea: 'main', text: 'x' }).ok, false)
      assert.equal(writeSelf({ root, sea: '../evil', text: 'x' }).ok, false)
      assert.equal(writeSelf({ root, sea: 'main', text: '   ' }).ok, false)
      assert.equal(writeSelf({ root, sea: 'nope', text: 'x' }).ok, false, '不存在的海不该被悄悄写出来')
      assert.equal(existsSync(join(root, 'seas', 'nope')), false)
      assert.equal(writeSelf({ root: join(root, 'no-such-root'), sea: 'main', text: 'x' }).ok, false)
      assert.equal(clearSelfDuePending(root, 'main'), 0, '没有待办时清 0')
    } finally { rmSync(root, { recursive: true, force: true }) }
  })

  // ---------- 2) memory_add kind='self' 端到端（子进程：env 在建进程时设好） ----------
  test('memory_add kind=self（新根）：只写 identity/self.jsonl（data.json 不动）；fusion-life 心跳/待办、selfForInject/selfDue 读同一条；旧根不动', { timeout: 180000 }, () => {
    const base = mkdtempSync(join(tmpdir(), 'fusion-self-loop-e2e-'))
    const home = join(base, 'home')
    const root = join(base, 'newroot')
    try {
      const { ml } = seedNewRoot(root)
      const old = seedOldRoot(home)
      const beforeMainData = readText(join(ml.evidence, 'data.json'))
      const beforeXmData = readText(join(root, 'seas', 'xiaoming', 'data.json'))
      const env = {
        ...process.env,
        [CHILD_ENV]: '1',
        USERPROFILE: home,
        HOME: home,
        CONSCIOUSNESS_HOME: root,
        DSH_WRITER: 'js',
        C2_KERNEL: 'off',
        C2_BACKUP_PRUNE: '0',
        DSH_SQLITE_MIRROR: '0',
        C2_NO_REFUSAL_LOG: '1',
      }
      const r = spawnSync(process.execPath, [SELF], { env, encoding: 'utf8', timeout: 150000, windowsHide: true })
      assert.equal(r.status, 0, '子进程失败：' + String(r.stderr || r.stdout || '').slice(-2500))
      const line = String(r.stdout || '').split(/\r?\n/).filter((x) => x.startsWith('__RESULT__')).pop()
      assert.ok(line, '子进程没吐结果行；stdout=' + String(r.stdout || '').slice(-1500))
      const child = JSON.parse(line.slice('__RESULT__'.length))

      // 沙箱自证 + 到点/待办
      assert.equal(child.paths.usingNewRoot, true)
      assert.equal(child.paths.seasDir, join(root, 'seas'))
      assert.equal(child.tick0.ok, true)
      assert.equal(child.tick0.dueSelf, true)
      assert.match(child.tick0.why, /还没有一条/)
      assert.deepEqual(child.taken.map((x) => x.kind), ['self-due'])
      assert.equal(child.pendingAfterTake, 0, 'takePending 没清空待办')
      assert.equal(child.add1.ok, true, 'memory_add 1 失败：' + child.add1.log)
      assert.equal(child.add2.ok, true, 'memory_add 2 失败：' + child.add2.log)
      assert.equal(child.addX.ok, true, 'memory_add 小明失败：' + child.addX.log)
      assert.match(child.add1.log, /自述记下了/, 'memory_add 回执没说是自述：' + child.add1.log)
      assert.match(child.add1.log, /identity[\\/]self\.jsonl/, '回执没指明 identity/self.jsonl：' + child.add1.log)

      // 新根 main：单源——自述只进 identity/self.jsonl；海 data.json 一字不动（不再混入 self 卡）
      assert.equal(readText(join(root, 'seas', 'main', 'data.json')), beforeMainData, '新根 main data.json 被 kind=self 改了')
      const mainData = readJson(join(root, 'seas', 'main', 'data.json'))
      assert.equal((mainData.points || []).filter((p) => p.kind === 'self').length, 0, 'self 不该写进海 data.json（会被 readSea 剔掉）')
      assert.ok((mainData.points || []).some((p) => p.title === '新根主海基线'), '基线卡被顶掉了')

      const mainSelfFile = join(root, 'identity', 'self.jsonl')
      const mainRows = readLines(mainSelfFile)
      assert.equal(mainRows.length, 2, 'identity/self.jsonl 应有 2 行')
      assert.equal(mainRows[0].text, TEXT1)
      assert.equal(mainRows[0].superseded, true, '第一版自述没标 superseded')
      assert.equal(mainRows[0].kind, 'self')
      assert.equal(typeof mainRows[0].id, 'string')
      assert.ok(mainRows[0].id.length >= 8, '第一版自述缺 id')
      assert.ok(Number.isFinite(Date.parse(mainRows[0].selfAt)), '第一版 selfAt 不是合法时间')
      assert.equal(mainRows[1].text, TEXT2)
      assert.equal(mainRows[1].superseded, false)
      assert.equal(mainRows[1].kind, 'self')
      assert.equal(typeof mainRows[1].id, 'string')
      assert.ok(mainRows[1].id.length >= 8, '第二版自述缺 id')
      assert.deepEqual(mainRows[1].supersedes, [mainRows[0].id])
      assert.equal(mainRows[1].source, 'memory_add')
      assert.equal(mainRows[1].title, TITLE2)
      assert.ok(Array.isArray(mainRows[1].basis), 'basis 应是数组')
      assert.ok(Number.isFinite(Date.parse(mainRows[1].selfAt)), 'selfAt 不是合法时间')
      assert.equal(localDay(Date.parse(mainRows[1].selfAt)), localDay(Date.now()), 'selfAt 不在今天（心跳到点判断会错）')
      assert.equal(mainRows[0].text, TEXT1, '旧自述正文被改了')

      // 心跳/待办与自述同一条：selfId = 最新自述 id，dueSelf=false，待办清空、takePending 为空
      assert.equal(child.after1.id, mainRows[0].id)
      assert.equal(child.after2.id, mainRows[1].id)
      assert.equal(child.tick1.selfId, mainRows[0].id, '第一版写后心跳 selfId 没同步')
      assert.equal(child.tick1.dueSelf, false)
      assert.equal(child.tick1.pending, 0)
      assert.equal(child.tick2.selfId, mainRows[1].id, '第二版写后心跳 selfId 没同步')
      assert.equal(child.tick2.dueSelf, false, '今天已自述，心跳还判到点')
      assert.equal(child.tick2.pending, 0, '自述写完了 self-due 待办还挂着')
      assert.equal(child.take1, 0, '写自述后 takePending 还能取到 self-due（待办没清）')
      assert.equal(child.take2, 0, '写自述后 takePending 还能取到 self-due（待办没清）')
      assert.equal(child.identity.version, 2)
      assert.equal(child.identity.selfCount, 2, '旧自述行被删了')
      assert.equal(child.identity.activeSelfId, mainRows[1].id, 'loadIdentity.activeSelf 没更新')
      assert.equal(child.identity.activeSelfText, TEXT2)
      assert.equal(child.note.text, TEXT2, '旧读口 selfForInject 没看到同一条')
      assert.equal(child.note.id, mainRows[1].id, 'selfForInject 读到的不是同一条')
      assert.equal(child.noteDue.due, false, 'selfDue 还判到点（读写不是同一条）')

      // 小明：走绑定落 seas/xiaoming/identity/self.jsonl；main 不受影响；小明 data.json 也不动
      assert.equal(readText(join(root, 'seas', 'xiaoming', 'data.json')), beforeXmData, '新根 xiaoming data.json 被 kind=self 改了')
      const xmSelfFile = join(root, 'seas', 'xiaoming', 'identity', 'self.jsonl')
      const xmRows = readLines(xmSelfFile)
      assert.equal(xmRows.length, 1, '小明 self.jsonl 应有 1 行')
      assert.equal(xmRows[0].text, TEXT_X)
      assert.equal(xmRows[0].superseded, false)
      assert.equal(xmRows[0].kind, 'self')
      assert.equal(typeof xmRows[0].id, 'string')
      assert.equal(addXLogHasXiaoming(child), true)
      assert.equal(child.afterX.id, xmRows[0].id)
      assert.equal(child.tickX.selfId, xmRows[0].id, '小明心跳 selfId 没同步')
      assert.equal(child.tickX.dueSelf, false)
      assert.equal(child.takeX, 0, '小明写自述后 takePending 还能取到 self-due')
      assert.equal(child.noteX.text, TEXT_X, '小明 selfForInject 没读到小明的自述')
      assert.equal(child.noteX.id, xmRows[0].id)
      assert.equal(child.noteXDue.due, false, '小明 selfDue 还判到点')
      assert.equal(mainRows.length, 2, '小明写入不动 main 自述')
      assert.equal(readLines(mainSelfFile).length, 2)
      assert.equal(readLines(mainSelfFile)[1].text, TEXT2, '小明写入串改 main 自述')

      // 旧根一字不动；旧根没多出 identity/self.jsonl
      assert.equal(readText(old.oldData), old.oldText, '旧根 data.json 被改了')
      assert.deepEqual(readdirSync(old.oldMain).sort(), ['data.json'], '旧根多出了文件：' + readdirSync(old.oldMain).join(','))
      assert.equal(existsSync(join(home, '.dsh', 'consciousness', 'identity', 'self.jsonl')), false)
      assert.equal(existsSync(join(root, 'seas', 'xiaoming', 'identity', 'self.jsonl')), true)

      // 自述档只写新根：新根里没有旧路径残影
      assert.equal(existsSync(join(root, 'seas', 'main', 'identity', 'self.jsonl')), false, 'main 自述不该写到 seas/main/identity/')
      assert.equal(existsSync(join(root, 'seas', 'main', 'self.jsonl')), false)
    } finally { rmSync(base, { recursive: true, force: true }) }
  })

  // ---------- 3) 不设 CONSCIOUSNESS_HOME：保持旧行为（只写旧根 data.json） ----------
  test('不设 CONSCIOUSNESS_HOME：memory_add kind=self 保持旧行为，不往旧根/新根新增 identity/self.jsonl', { timeout: 120000 }, () => {
    const home = mkdtempSync(join(tmpdir(), 'fusion-self-loop-legacy-'))
    try {
      const old = seedOldRoot(home)
      const env = { ...process.env, [FALLBACK_ENV]: '1', USERPROFILE: home, HOME: home, DSH_WRITER: 'js', C2_KERNEL: 'off', C2_BACKUP_PRUNE: '0', DSH_SQLITE_MIRROR: '0', C2_NO_REFUSAL_LOG: '1' }
      delete env.CONSCIOUSNESS_HOME
      const r = spawnSync(process.execPath, [SELF], { env, encoding: 'utf8', timeout: 90000, windowsHide: true })
      assert.equal(r.status, 0, '子进程失败：' + String(r.stderr || r.stdout || '').slice(-2000))
      const line = String(r.stdout || '').split(/\r?\n/).filter((x) => x.startsWith('__RESULT__')).pop()
      assert.ok(line, '子进程没吐结果行；stdout=' + String(r.stdout || '').slice(-1200))
      const child = JSON.parse(line.slice('__RESULT__'.length))

      assert.equal(child.usingNewRoot, false, '没设 env 却走了新根')
      assert.equal(child.seasDir, join(home, '.dsh', 'consciousness-seas'))
      assert.equal(child.add.ok, true, '旧根下 memory_add 失败：' + child.add.log)
      // 旧路确实走了：旧根 data.json 被写前备份到旧根 backups（新根没被创建）
      const oldBk = join(home, '.dsh', 'consciousness-backups', 'main')
      assert.equal(existsSync(oldBk), true, '旧根 backups 没生成——旧写路没走')
      assert.ok(readdirSync(oldBk).some((f) => f.endsWith('.json')), '旧根 backups 里没有备份')
      // 旧根不新增 identity/self.jsonl；新根根本没被创建
      assert.equal(existsSync(join(old.oldMain, 'identity', 'self.jsonl')), false, '不设 env 时往旧根新增了 identity/self.jsonl')
      assert.equal(existsSync(join(home, '.dsh', 'consciousness')), false, '不设 env 时创建了新根目录')
      assert.equal(child.newRootExists, false)
      // 不设 env 时 self 仍走旧海 data.json（旧行为；旧代码读海会剔 self，这里只确认旧路跑过且没改道新根）
      assert.ok(child.oldSelfCount >= 0, '旧根 data.json 读不出来')
    } finally { rmSync(home, { recursive: true, force: true }) }
  })
}

function addXLogHasXiaoming(child) {
  return /xiaoming/.test(String(child.addX.log || ''))
}
