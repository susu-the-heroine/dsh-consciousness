/**
 * 独立生命心跳（lib/fusion-life.js + scripts/identity-life.mjs）测试。
 * 只碰 mkdtemp 临时根；不写 live、不读密钥、不联网、不调模型。
 * 跑法：node --test tests/fusion-life.mjs
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  existsSync, readFileSync, writeFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync,
} from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
import { ensureLayout, ensureSea, layoutFor, writeJsonAtomic, loadIdentity } from '../lib/fusion-root.js'
import { localDay } from '../lib/day.js'
import {
  tickLife, lifeStatus, listLifeSeas, takePending, readPending, identityLockStatus, lifePaths,
} from '../lib/fusion-life.js'

const WORK = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SCRIPT = join(WORK, 'scripts', 'identity-life.mjs')

const temp = () => mkdtempSync(join(tmpdir(), 'fusion-life-'))
const local = (d, h, m = 0) => new Date(2026, 11, d, h, m, 0, 0) // 2026-12-28 本地时间
const NOW = local(28, 10).getTime()
const ISO_NOW = new Date(NOW).toISOString()
const iso = (ms) => new Date(ms).toISOString()
const readLines = (p) => {
  if (!existsSync(p)) return []
  return readFileSync(p, 'utf8').split(/\r?\n/).filter((x) => x.trim()).map((x) => JSON.parse(x))
}

/** 建 main + xiaoming 两海；main 胎在根 identity/，xiaoming 胎在 seas/xiaoming/identity/。 */
function seedBase(root, { main = {}, xiaoming = {} } = {}) {
  ensureLayout(root)
  ensureSea(root, 'xiaoming', { name: '小明', relationship: '朋友' })
  const ml = layoutFor(root, 'main')
  writeJsonAtomic(join(ml.identity, 'identity.json'), {
    version: main.version == null ? 2 : main.version,
    name: main.name || '大肥鱼', relationship: '并肩', tone: { address: '苏苏侠' },
    boundaries: [], goals: [], projects: [], updatedAt: iso(NOW - 86400000),
  })
  writeFileSync(join(ml.identity, 'self.jsonl'), Array.isArray(main.selfs) ? main.selfs.map((s) => JSON.stringify(s)).join('\n') + (main.selfs.length ? '\n' : '') : '')
  writeJsonAtomic(join(ml.evidence, 'data.json'), { points: main.points || [], edges: [] })

  const xl = layoutFor(root, 'xiaoming')
  writeJsonAtomic(join(xl.identity, 'identity.json'), {
    version: xiaoming.version == null ? 1 : xiaoming.version,
    name: '小明', relationship: '朋友', tone: { address: '小明' },
    boundaries: [], goals: [], projects: [], updatedAt: iso(NOW - 86400000),
  })
  writeFileSync(join(xl.identity, 'self.jsonl'), Array.isArray(xiaoming.selfs) ? xiaoming.selfs.map((s) => JSON.stringify(s)).join('\n') + (xiaoming.selfs.length ? '\n' : '') : '')
  writeJsonAtomic(join(xl.evidence, 'data.json'), { points: xiaoming.points || [], edges: [] })
  if (Array.isArray(xiaoming.wants)) writeFileSync(join(xl.identity, 'wants.jsonl'), xiaoming.wants.map((w) => JSON.stringify(w)).join('\n') + '\n')
  return { ml, xl }
}

test('tickLife：心跳 8 字段、同刻幂等、force、pending 去重与 takePending', () => {
  const root = temp()
  try {
    seedBase(root, {
      main: { points: [{ id: 1, title: 'a' }, { id: 2, title: 'b' }, { id: 3, title: 'dead', dead: true }] },
    })
    const r1 = tickLife({ root, sea: 'main', now: NOW })
    assert.equal(r1.ok, true)
    assert.equal(r1.appended, true)
    assert.equal(r1.idempotent, false)
    assert.equal(r1.paths.heartbeat, join(root, 'state', 'identity-life', 'main.jsonl'))
    assert.equal(r1.paths.pending, join(root, 'state', 'identity-life', 'main.pending.jsonl'))

    const hbPath = join(root, 'state', 'identity-life', 'main.jsonl')
    const pPath = join(root, 'state', 'identity-life', 'main.pending.jsonl')
    let rows = readLines(hbPath)
    assert.equal(rows.length, 1)
    const row = rows[0]
    assert.deepEqual(Object.keys(row).sort(), ['at', 'dueSelf', 'identityVersion', 'memories', 'sea', 'selfId', 'wantsOpen'].sort())
    assert.equal(row.at, ISO_NOW)
    assert.equal(row.sea, 'main')
    assert.equal(row.identityVersion, 2)
    assert.equal(row.selfId, null)
    assert.equal(row.memories, 2, '只数活卡（dead 不算）')
    assert.equal(row.dueSelf, true)
    assert.equal(row.wantsOpen, 0)

    let pending = readLines(pPath)
    assert.equal(pending.length, 1)
    assert.deepEqual(pending[0], { kind: 'self-due', at: ISO_NOW, why: '还没有一条' })
    assert.deepEqual(Object.keys(pending[0]).sort(), ['at', 'kind', 'why'])

    // 同一时刻重放：整次 tick 幂等（心跳不重写、pending 不重塞）
    const r2 = tickLife({ root, sea: 'main', now: NOW })
    assert.equal(r2.ok, true)
    assert.equal(r2.appended, false)
    assert.equal(r2.idempotent, true)
    assert.deepEqual(r2.pendingAdded, [])
    assert.equal(readLines(hbPath).length, 1)
    assert.equal(readLines(pPath).length, 1)

    // force:true 才在同一时刻强写心跳；pending 仍按 kind 去重
    const r3 = tickLife({ root, sea: 'main', now: NOW, force: true })
    assert.equal(r3.appended, true)
    assert.equal(readLines(hbPath).length, 2)
    assert.equal(readLines(pPath).length, 1)
    assert.equal(r3.pending.length, 1)

    // 时间推进：每条新心跳；pending 未被取走前不重复
    const r4 = tickLife({ root, sea: 'main', now: NOW + 60000 })
    assert.equal(r4.appended, true)
    assert.equal(readLines(hbPath).length, 3)
    assert.equal(readLines(pPath).length, 1)

    // takePending 取走并清空；再取为空
    const taken = takePending(root, 'main')
    assert.equal(taken.length, 1)
    assert.equal(taken[0].kind, 'self-due')
    assert.equal(taken[0].why, '还没有一条')
    assert.deepEqual(takePending(root, 'main'), [])
    assert.equal(readPending(root, 'main').length, 0)

    // 仍到点 → 下一次 tick 重新写 pending（直到她写 self）
    const r5 = tickLife({ root, sea: 'main', now: NOW + 120000 })
    assert.ok(r5.pendingAdded.includes('self-due'))
    assert.equal(readPending(root, 'main').length, 1)
    assert.equal(readLines(hbPath).length, 4)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('多海各归各：main / xiaoming 心跳、待办、想头、自述、身份版本互不串', () => {
  const root = temp()
  try {
    seedBase(root, {
      main: { points: [{ id: 1 }, { id: 2 }] },
      xiaoming: {
        version: 1,
        points: [{ id: 11 }, { id: 12 }, { id: 13 }],
        selfs: [{ id: 'xm-self-1', text: '我是小明', selfAt: iso(local(28, 8)) }],
        wants: [
          { id: 'w1', text: '想去看海', status: 'open' },
          { id: 'w2', text: '想学做饭' },
          { id: 'w3', text: '想早睡', status: 'done' },
        ],
      },
    })
    assert.deepEqual(listLifeSeas(root), ['main', 'xiaoming'])
    assert.deepEqual(listLifeSeas(join(root, 'no-such-root')), [])

    const a = tickLife({ root, sea: 'main', now: NOW })
    const b = tickLife({ root, sea: 'xiaoming', now: NOW })
    assert.equal(a.ok, true)
    assert.equal(b.ok, true)
    assert.equal(a.heartbeat.memories, 2)
    assert.equal(a.heartbeat.dueSelf, true)
    assert.equal(a.heartbeat.wantsOpen, 0)
    assert.equal(a.heartbeat.selfId, null)
    assert.equal(b.heartbeat.memories, 3)
    assert.equal(b.heartbeat.dueSelf, false, '小明今天已经自述过')
    assert.equal(b.heartbeat.wantsOpen, 2, '2 条 open + 1 条 done')
    assert.equal(b.heartbeat.selfId, 'xm-self-1')
    assert.equal(b.heartbeat.identityVersion, 1)

    // 心跳落各自文件
    const mainHb = readLines(join(root, 'state', 'identity-life', 'main.jsonl'))
    const xmHb = readLines(join(root, 'state', 'identity-life', 'xiaoming.jsonl'))
    assert.equal(mainHb.length, 1)
    assert.equal(xmHb.length, 1)
    assert.equal(mainHb[0].sea, 'main')
    assert.equal(xmHb[0].sea, 'xiaoming')

    // pending：main 只有 self-due；xiaoming 只有 want（想头）
    assert.deepEqual(readPending(root, 'main').map((x) => x.kind), ['self-due'])
    const xmP = readPending(root, 'xiaoming')
    assert.deepEqual(xmP.map((x) => x.kind), ['want'])
    assert.equal(xmP[0].why, '有 2 条没做的想头')

    // 取 main 的不动 xiaoming
    takePending(root, 'main')
    assert.equal(readPending(root, 'main').length, 0)
    assert.equal(readPending(root, 'xiaoming').length, 1)

    // lifeStatus 各看各的
    const sm = lifeStatus({ root, sea: 'main', now: NOW + 1000 })
    const sx = lifeStatus({ root, sea: 'xiaoming', now: NOW + 1000 })
    assert.equal(sm.ok, true)
    assert.equal(sx.ok, true)
    assert.equal(sm.fresh, true)
    assert.equal(sx.fresh, true)
    assert.equal(sm.selfId, null)
    assert.equal(sx.selfId, 'xm-self-1')
    assert.equal(sm.identityLock.locked, true)
    assert.equal(sx.identityLock.locked, true)
    assert.equal(sm.identityLock.identityVersion, 2)
    assert.equal(sx.identityLock.identityVersion, 1)
    assert.match(sm.paths.heartbeat, /state[\\/]identity-life[\\/]main\.jsonl$/)
    assert.match(sx.paths.heartbeat, /state[\\/]identity-life[\\/]xiaoming\.jsonl$/)
    assert.match(sm.paths.self, /identity[\\/]self\.jsonl$/)
    assert.match(sx.paths.self, /seas[\\/]xiaoming[\\/]identity[\\/]self\.jsonl$/)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('到点口径：今天没自述 / 每 100 轮 / 轮账按海分', () => {
  const root = temp()
  try {
    seedBase(root, {
      main: { selfs: [{ id: 'm-old', text: '昨天的自述', selfAt: iso(local(27, 20)) }] },
      xiaoming: { selfs: [{ id: 'xm', text: '今天自述', selfAt: iso(local(28, 8)) }] },
    })
    // 昨天自述 → 今天还没自述
    const r1 = tickLife({ root, sea: 'main', now: NOW })
    assert.equal(r1.dueSelf, true)
    assert.equal(r1.due.why, '今天还没自述')
    assert.equal(r1.heartbeat.selfId, 'm-old')
    assert.equal(readPending(root, 'main')[0].why, '今天还没自述')

    // 小明今天已自述、没轮 → 不到点
    const x0 = tickLife({ root, sea: 'xiaoming', now: NOW })
    assert.equal(x0.dueSelf, false)

    // main 今天 08:30 写了一条自述；之后 99 轮 → 不到点
    const ml = layoutFor(root, 'main')
    writeFileSync(join(ml.identity, 'self.jsonl'), JSON.stringify({ id: 'm-new', text: '今天写的', selfAt: iso(local(28, 8, 30)) }) + '\n')
    const turnsDir = join(root, 'ops', 'turns')
    mkdirSync(turnsDir, { recursive: true })
    const dayFile = join(turnsDir, localDay(NOW) + '.jsonl')
    const turnRow = (i, sea = 'main') => JSON.stringify({
      turnId: 't' + sea + i, state: 'closed', sea, startedAt: iso(local(28, 9).getTime() + i * 1000),
      closedAt: iso(local(28, 9).getTime() + i * 1000 + 500),
    })
    writeFileSync(dayFile, Array.from({ length: 99 }, (_, i) => turnRow(i)).join('\n') + '\n')
    takePending(root, 'main')
    const r99 = tickLife({ root, sea: 'main', now: NOW + 60000 })
    assert.equal(r99.dueSelf, false)
    assert.equal(r99.due.turnsSinceSelf, 99)
    assert.equal(r99.heartbeat.selfId, 'm-new')
    assert.equal(takePending(root, 'main').length, 0)

    // 第 100 轮（另加 5 条小明的轮，不能算到 main 头上）
    writeFileSync(dayFile,
      Array.from({ length: 100 }, (_, i) => turnRow(i)).join('\n') + '\n' +
      Array.from({ length: 5 }, (_, i) => turnRow(1000 + i, 'xiaoming')).join('\n') + '\n')
    const r100 = tickLife({ root, sea: 'main', now: NOW + 120000 })
    assert.equal(r100.dueSelf, true)
    assert.equal(r100.due.why, '满 100 轮')
    assert.equal(r100.due.turnsSinceSelf, 100)
    assert.equal(r100.heartbeat.dueSelf, true)
    assert.deepEqual(readPending(root, 'main').map((x) => x.why), ['满 100 轮'])

    const x1 = tickLife({ root, sea: 'xiaoming', now: NOW + 120000 })
    assert.equal(x1.dueSelf, false)
    assert.equal(x1.due.turnsSinceSelf, 5)
    assert.equal(readPending(root, 'xiaoming').length, 0)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('lifeStatus / identityLockStatus：新鲜度、身份版本对齐与漂移、没有身份档', () => {
  const root = temp()
  try {
    seedBase(root, {
      main: {
        points: [{ id: 1 }, { id: 2 }, { id: 3, dead: true }, { id: 4, archived: true }],
        selfs: [{ id: 'm1', text: '今天', selfAt: iso(local(28, 8)) }],
      },
      xiaoming: { selfs: [{ id: 'x1', text: '今天', selfAt: iso(local(28, 8)) }] },
    })
    // 还没有心跳
    const pre = identityLockStatus(root, 'main')
    assert.equal(pre.ok, true)
    assert.equal(pre.hasIdentity, true)
    assert.equal(pre.hasHeartbeat, false)
    assert.equal(pre.locked, false)
    assert.equal(pre.reason, '还没有心跳')
    const st0 = lifeStatus({ root, sea: 'main', now: NOW })
    assert.equal(st0.ok, true)
    assert.equal(st0.heartbeat, null)
    assert.equal(st0.at, null)
    assert.equal(st0.fresh, false)
    assert.equal(st0.memories, 2, 'dead + archived 不算')
    assert.equal(st0.dueSelf, false)

    // tick 后新鲜
    tickLife({ root, sea: 'main', now: NOW })
    const s1 = lifeStatus({ root, sea: 'main', now: NOW + 1000 })
    assert.equal(s1.fresh, true)
    assert.equal(s1.ageMs, 1000)
    assert.equal(s1.at, ISO_NOW)
    assert.equal(s1.dueSelf, false)
    assert.equal(s1.pending, 0)
    assert.equal(s1.identityLock.locked, true)
    assert.equal(s1.identityLock.version, 2)
    assert.equal(s1.identityLock.selfIdMatch, true)
    assert.equal(s1.paths.heartbeat, join(root, 'state', 'identity-life', 'main.jsonl'))

    // 超过 5 分钟算陈旧；staleMs 可调
    const s2 = lifeStatus({ root, sea: 'main', now: NOW + 10 * 60 * 1000 })
    assert.equal(s2.fresh, false)
    assert.equal(s2.ageMs, 600000)
    const s3 = lifeStatus({ root, sea: 'main', now: NOW + 10 * 60 * 1000, staleMs: 20 * 60 * 1000 })
    assert.equal(s3.fresh, true)

    // 身份档升到 v3、心跳还钉 v2 → 漂移
    const ml = layoutFor(root, 'main')
    const cur = loadIdentity(root, 'main').identity
    writeJsonAtomic(join(ml.identity, 'identity.json'), { ...cur, version: 3, updatedAt: iso(NOW + 2000) })
    const lock2 = identityLockStatus(root, 'main')
    assert.equal(lock2.locked, false)
    assert.equal(lock2.drift, true)
    assert.equal(lock2.identityVersion, 3)
    assert.equal(lock2.heartbeatVersion, 2)
    assert.match(lock2.reason, /心跳 v2 \/ 当前 v3/)

    // 再 tick → 钉到 v3，恢复一致
    tickLife({ root, sea: 'main', now: NOW + 3000 })
    const lock3 = identityLockStatus(root, 'main')
    assert.equal(lock3.locked, true)
    assert.equal(lock3.drift, false)
    assert.equal(lock3.heartbeatVersion, 3)
    assert.equal(lock3.selfIdMatch, true)

    // 小明独立：还没心跳 → 不串 main；tick 后锁 v1
    const xl = identityLockStatus(root, 'xiaoming')
    assert.equal(xl.hasHeartbeat, false)
    assert.equal(xl.locked, false)
    tickLife({ root, sea: 'xiaoming', now: NOW + 3000 })
    const xl2 = identityLockStatus(root, 'xiaoming')
    assert.equal(xl2.locked, true)
    assert.equal(xl2.identityVersion, 1)
    assert.equal(xl2.heartbeatVersion, 1)

    // 没有身份档（只 ensureLayout）
    const bare = temp()
    try {
      ensureLayout(bare)
      const b = identityLockStatus(bare, 'main')
      assert.equal(b.hasIdentity, false)
      assert.equal(b.hasHeartbeat, false)
      assert.equal(b.locked, false)
      assert.equal(b.reason, '还没有身份档和心跳')
      const tb = tickLife({ root: bare, sea: 'main', now: NOW })
      assert.equal(tb.ok, true)
      assert.equal(tb.identityVersion, null)
      assert.equal(tb.heartbeat.identityVersion, null)
      assert.equal(tb.heartbeat.dueSelf, true)
      const bs = lifeStatus({ root: bare, sea: 'main', now: NOW })
      assert.equal(bs.identityLock.locked, false)
      assert.equal(bs.identityLock.drift, false)
      assert.equal(bs.fresh, true)
    } finally { rmSync(bare, { recursive: true, force: true }) }
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('边界：不读密钥/环境/旧根、不碰真 ~/.dsh/consciousness、非法参数不落盘', () => {
  // 1) 静态扫源码（去注释）：不出现 env / homedir / 旧根 / 密钥 / 网络 / 子进程
  const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
  const forbidden = [
    /process\.env/, /\bhomedir\s*\(/, /CONSCIOUSNESS_HOME/, /consciousness-seas/, /\.shitai/, /\.dsh/,
    /deepseek/i, /\bprovider\b/i, /\btoken\b/i, /\blease\b/i, /fetch\s*\(/, /node:(?:https?|net|tls|dns)/,
    /child_process/, /worker_threads/,
  ]
  for (const rel of ['lib/fusion-life.js', 'scripts/identity-life.mjs']) {
    const src = strip(readFileSync(join(WORK, rel), 'utf8'))
    for (const re of forbidden) assert.equal(re.test(src), false, rel + ' 的代码里不该出现 ' + re)
  }

  const root = temp()
  const decoys = temp()
  const decoyNew = join(decoys, 'consciousness')
  const decoyOld = join(decoys, 'consciousness-seas')
  mkdirSync(join(decoyOld, 'main'), { recursive: true })
  const oldSentinel = join(decoyOld, 'main', 'data.json')
  writeFileSync(oldSentinel, '{"points":[]}')
  // 把"看着像密钥"的文件放在新根里：tick 不该读进输出、也不该改它们
  const secretMark = 'SECRET-MARKER-9f3a7c'
  const secretFiles = {
    deepseek: join(root, 'deepseek.key'),
    provider: join(root, 'provider.json'),
    token: join(root, 'token'),
    lease: join(root, 'lease.json'),
  }
  ensureLayout(root)
  ensureSea(root, 'xiaoming')
  writeFileSync(secretFiles.deepseek, secretMark)
  writeFileSync(secretFiles.provider, JSON.stringify({ key: secretMark }))
  writeFileSync(secretFiles.token, secretMark)
  writeFileSync(secretFiles.lease, JSON.stringify({ token: secretMark, holder: 'ghost' }))

  const realNew = join(homedir(), '.dsh', 'consciousness')
  const realOld = join(homedir(), '.dsh', 'consciousness-seas')
  const snap = (dir) => {
    const lifeDir = join(dir, 'state', 'identity-life')
    if (!existsSync(dir)) return { dir: false }
    if (!existsSync(lifeDir)) return { dir: true, life: null }
    return {
      dir: true,
      life: readdirSync(lifeDir).sort().map((f) => {
        const p = join(lifeDir, f)
        let st = null
        try { st = statSync(p) } catch {}
        return { f, size: st ? st.size : null, mtimeMs: st ? st.mtimeMs : null }
      }),
    }
  }
  const beforeRealNew = snap(realNew)
  const beforeRealOld = snap(realOld)

  const envKeys = ['CONSCIOUSNESS_HOME', 'SHITAI_HOME', 'SHITAI_DIR']
  const saved = {}
  for (const k of envKeys) { saved[k] = process.env[k]; delete process.env[k] }
  try {
    // 无 env：只写显式传入的 temp 根
    const r = tickLife({ root, sea: 'main', now: NOW })
    assert.equal(r.ok, true)
    // env 全指到诱饵：仍然只写 temp 根
    process.env.CONSCIOUSNESS_HOME = decoyNew
    process.env.SHITAI_HOME = join(decoys, 'shitai')
    process.env.SHITAI_DIR = decoyOld
    const r2 = tickLife({ root, sea: 'main', now: NOW + 60000 })
    assert.equal(r2.ok, true)
    assert.equal(existsSync(decoyNew), false, 'env 指的新根不该被写')
    assert.equal(existsSync(join(decoys, 'shitai')), false, 'env 指的旧 daemon 目录不该被写')
    assert.equal(existsSync(join(decoyOld, 'state')), false, '旧根不该被写')
    assert.equal(readFileSync(oldSentinel, 'utf8'), '{"points":[]}')

    // 心跳/pending/状态里都没有密钥标记
    for (const p of [r.paths.heartbeat, r.paths.pending]) assert.equal(readFileSync(p, 'utf8').includes(secretMark), false)
    const st = JSON.stringify(lifeStatus({ root, sea: 'main', now: NOW + 120000 }))
    assert.equal(st.includes(secretMark), false)
    // 密钥文件原样未动
    for (const p of Object.values(secretFiles)) assert.equal(readFileSync(p, 'utf8').includes(secretMark), true)

    // 真实新根 / 旧根的 state/identity-life 没被动过
    assert.deepEqual(snap(realNew), beforeRealNew, '真 ~/.dsh/consciousness/state/identity-life 不该被动')
    assert.deepEqual(snap(realOld), beforeRealOld, '真旧根不该被动')

    // 缺 root：绝不默认写 live
    const noRoot = tickLife({ sea: 'main', now: NOW })
    assert.equal(noRoot.ok, false)
    assert.match(noRoot.error, /root/)
    assert.equal(lifeStatus({ sea: 'main', now: NOW }).ok, false)
    assert.deepEqual(listLifeSeas(''), [])
    assert.equal(identityLockStatus(undefined, 'main').ok, false)

    // 非法海名 / 不存在的海：不建目录、不落盘
    const bare = temp()
    try {
      const bad = tickLife({ root: bare, sea: '../evil', now: NOW })
      assert.equal(bad.ok, false)
      const bad2 = tickLife({ root: bare, sea: 'Bad Name', now: NOW })
      assert.equal(bad2.ok, false)
      const noSea = tickLife({ root: bare, sea: 'ghost', now: NOW })
      assert.equal(noSea.ok, false)
      assert.equal(existsSync(join(bare, 'state')), false)
      assert.equal(lifePaths(bare, '../evil'), null)
      assert.deepEqual(takePending(bare, '../evil'), [])
    } finally { rmSync(bare, { recursive: true, force: true }) }
  } finally {
    for (const k of envKeys) {
      if (saved[k] === undefined) delete process.env[k]
      else process.env[k] = saved[k]
    }
    rmSync(root, { recursive: true, force: true })
    rmSync(decoys, { recursive: true, force: true })
  }
})

test('runner：--once JSON、--sea、缺 --root；startLifeLoop 循环/停止/unref/import 不执行 CLI', async () => {
    const root = temp()
  try {
    seedBase(root, {
      // runner 用真实时钟；selfAt 取“现在”，避免本地 00:00 跨日后被合法判成“今天还没自述”而多出 self-due。
      main: { selfs: [{ id: 'm1', text: '今天', selfAt: iso(Date.now()) }], points: [{ id: 1 }] },
      xiaoming: { selfs: [{ id: 'x1', text: '今天', selfAt: iso(Date.now()) }], wants: [{ text: '想去看海', status: 'open' }] },
    })
    // --once：跑所有海，stdout 是 JSON
    const r = spawnSync(process.execPath, [SCRIPT, '--root', root, '--once'], { cwd: WORK, encoding: 'utf8', timeout: 15000 })
    assert.equal(r.status, 0, r.stderr || r.stdout)
    const out = JSON.parse(r.stdout)
    assert.equal(out.ok, true)
    assert.deepEqual(out.seas.map((x) => x.sea), ['main', 'xiaoming'])
    assert.ok(out.seas.every((x) => x.ok))
    assert.equal(readLines(join(root, 'state', 'identity-life', 'main.jsonl')).length, 1)
    assert.equal(readLines(join(root, 'state', 'identity-life', 'xiaoming.jsonl')).length, 1)
    const xmKinds = readPending(root, 'xiaoming').map((x) => x.kind)
    assert.ok(xmKinds.includes('want'), 'want 必须排进 pending：' + JSON.stringify(xmKinds))
    assert.ok(xmKinds.every((k) => k === 'want' || k === 'self-due'), '不应出现别的 pending kind：' + JSON.stringify(xmKinds))

    // --once --sea main：只跑 main
    const rSea = spawnSync(process.execPath, [SCRIPT, '--root', root, '--once', '--sea', 'main'], { cwd: WORK, encoding: 'utf8', timeout: 15000 })
    assert.equal(rSea.status, 0, rSea.stderr || rSea.stdout)
    assert.deepEqual(JSON.parse(rSea.stdout).seas.map((x) => x.sea), ['main'])
    assert.ok(readLines(join(root, 'state', 'identity-life', 'main.jsonl')).length >= 2)
    assert.equal(readLines(join(root, 'state', 'identity-life', 'xiaoming.jsonl')).length, 1)

    // 缺 --root：非零退出，不写 live
    const noRoot = spawnSync(process.execPath, [SCRIPT, '--once'], { cwd: WORK, encoding: 'utf8', timeout: 15000 })
    assert.notEqual(noRoot.status, 0)
    assert.match(noRoot.stderr, /--root/)

    // --help
    const help = spawnSync(process.execPath, [SCRIPT, '--help'], { cwd: WORK, encoding: 'utf8', timeout: 15000 })
    assert.equal(help.status, 0)
    assert.match(help.stdout, /--root/)
    assert.match(help.stdout, /--once/)

    // startLifeLoop：循环写心跳；stop 后不再写
    const loopRoot = temp()
    try {
      seedBase(loopRoot, { main: { selfs: [{ id: 'm1', text: '今天', selfAt: iso(local(28, 8)) }] } })
      const mod = await import(pathToFileURL(SCRIPT).href)
      assert.equal(typeof mod.startLifeLoop, 'function')
      const loop = mod.startLifeLoop({ root: loopRoot, intervalMs: 25, sea: 'main' })
      assert.equal(loop.last.seas.length, 1)
      await new Promise((res) => setTimeout(res, 140))
      loop.stop()
      const hb = readLines(join(loopRoot, 'state', 'identity-life', 'main.jsonl')).length
      assert.ok(hb >= 2, '循环应产生多条心跳，实际 ' + hb)
      await new Promise((res) => setTimeout(res, 80))
      assert.equal(readLines(join(loopRoot, 'state', 'identity-life', 'main.jsonl')).length, hb, 'stop 后不应再写')
      loop.stop() // 重复 stop 不报错
    } finally { rmSync(loopRoot, { recursive: true, force: true }) }

    // timer unref：子进程只调 startLifeLoop 就应自然退出（若 timer 被 ref 会挂到 timeout）
    const unrefRoot = temp()
    try {
      seedBase(unrefRoot, { main: {} })
      const code = [
        'const m = await import(' + JSON.stringify(pathToFileURL(SCRIPT).href) + ')',
        'm.startLifeLoop({ root: ' + JSON.stringify(unrefRoot) + ', intervalMs: 60000, sea: "main" })',
        'console.log("started")',
      ].join('; ')
      const t0 = Date.now()
      const child = spawnSync(process.execPath, ['--input-type=module', '-e', code], { cwd: WORK, encoding: 'utf8', timeout: 6000 })
      const elapsed = Date.now() - t0
      assert.equal(child.status, 0, '子进程应自然退出：' + (child.stderr || child.stdout || 'timeout'))
      assert.match(child.stdout, /started/)
      assert.ok(elapsed < 4000, 'unref 后进程应很快退出，实际 ' + elapsed + 'ms')
      assert.equal(readLines(join(unrefRoot, 'state', 'identity-life', 'main.jsonl')).length, 1)
    } finally { rmSync(unrefRoot, { recursive: true, force: true }) }
  } finally { rmSync(root, { recursive: true, force: true }) }
})
