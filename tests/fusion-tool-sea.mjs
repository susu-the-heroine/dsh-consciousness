#!/usr/bin/env node
/**
 * 工具层按窗口绑定解析识海 · 回归测试（2026-12-28 P0-1）
 * =====================================================
 * 对应审计：experiments/panel-v04-real/每海独立审计-20261228.md P0-1「工具层默认 main」。
 *
 * 覆盖：
 *   1. resolveToolSea 优先级：args.sea > 窗口绑定（exec session/sid）> main；非法海名降级 main。
 *   2. memory_search/list/story/trace/promise/export/archive/import 不传 sea 时只读窗口绑定的
 *      乙海；主海/甲海卡不混入。
 *   3. 显式 args.sea 优先；未绑定窗口默认 main；非法 args.sea / 非法绑定降级 main。
 *   4. 写入类工具（memory_date / memory_archive restore / memory_promise add）按窗口绑定落乙海。
 *   5. shitai_memory 写窗口绑定海；支持 args.sea / args.sid；shitai_status 只读该海。
 *      memory_add 的 write-gate / memory-flat 审计行带 sea。
 *   6. auto-extract 未传 sea 时按窗口绑定落乙海；auto-extract-write 审计行带 sea。
 *   7. 检索子线程池（C2_SEARCH_POOL=1）同样按窗口绑定读乙海。
 *
 * 隔离：每个用例一个子进程 + 临时 HOME + 临时 CONSCIOUSNESS_HOME；子进程先断言
 *       homedir()/新根都落在临时目录里，再 import lib。只读/不碰 live 与真新根。
 *
 * 用法：node --test tests/fusion-tool-sea.mjs
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join, resolve, relative, isAbsolute } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const SELF = fileURLToPath(import.meta.url)
const CHILD = 'FUSION_TOOL_SEA_CASE'

const CASES = [
  ['resolveToolSea：显式 sea > 窗口绑定 > main；非法海名/绑定降级 main', 'resolve-priority'],
  ['memory_search/list/story/trace/promise/export/archive/import 默认只读绑定海（beta）', 'read-tools-beta'],
  ['显式 args.sea 优先；未绑定窗口默认 main；非法海名降级 main', 'explicit-unbound-invalid'],
  ['写入类工具（date/archive/promise/confirm/doubt/annotate）按窗口绑定落 beta，不碰 main/alpha', 'write-tools-beta'],
  ['shitai_memory 写绑定海（exec/sid/sea/单窗口无上下文）；shitai_status 只读该海；审计带 sea', 'shitai-beta'],
  ['auto-extract 未传 sea 时按绑定写 beta；auto-extract-write 审计带 sea', 'autoextract-beta'],
  ['检索子线程池 C2_SEARCH_POOL=1 同样按绑定读 beta', 'search-pool-beta'],
]

function childEnv(home) {
  const env = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(DSH_|C2_|FUSE_|CONSCIOUSNESS_)/.test(k)) continue
    env[k] = v
  }
  return {
    ...env,
    USERPROFILE: home,
    HOME: home,
    TMP: join(home, 'tmp'),
    TEMP: join(home, 'tmp'),
    CONSCIOUSNESS_HOME: join(home, 'newroot'),
    C2_NO_MONITOR: '1', C2_NO_WARM: '1', C2_NO_VECTOR_BACKFILL: '1',
    C2_NO_REFUSAL_LOG: '1', C2_NO_EMBED: '1',
    C2_KERNEL: 'off', C2_FUSION_PANEL: '0',
    DSH_AUTO_WRITE: '0', DSH_AUTO_EXTRACT: '0', DSH_SQLITE_MIRROR: '0',
    DSH_WRITER: 'js', C2_BACKUP_PRUNE: '0',
  }
}

function runCase(name, extraEnv = {}) {
  const base = mkdtempSync(join(tmpdir(), 'fusion-tool-sea-'))
  const home = join(base, 'home')
  mkdirSync(home, { recursive: true })
  try {
    const r = spawnSync(process.execPath, [SELF], {
      env: { ...childEnv(home), ...extraEnv, [CHILD]: name },
      encoding: 'utf8',
      timeout: 180000,
      windowsHide: true,
    })
    const line = String(r.stdout || '').split(/\r?\n/).filter((x) => x.startsWith('__RESULT__')).pop()
    let res = null
    try { res = JSON.parse(String(line || '').slice('__RESULT__'.length)) } catch {}
    if (r.status !== 0 || !res || res.ok !== true) {
      throw new Error(`${name} 子进程失败（status=${r.status}）：${String(r.stderr || r.stdout || '').slice(-2600)}`)
    }
    return res
  } finally {
    try { rmSync(base, { recursive: true, force: true }) } catch {}
  }
}

/* ============================== 子进程实现 ============================== */
async function child() {
  const { mkdirSync: mk, writeFileSync, readFileSync, existsSync, readdirSync } = await import('node:fs')
  const name = process.env[CHILD]
  const home = process.env.USERPROFILE
  const root = process.env.CONSCIOUSNESS_HOME

  // 硬隔离自证
  assert.equal(resolve(String(home)).toLowerCase(), resolve(homedir()).toLowerCase(), 'homedir() 没落到临时 HOME')
  const rel = relative(resolve(String(home)), resolve(String(root)))
  assert.ok(rel && !rel.startsWith('..') && !isAbsolute(rel), '新根不在临时 HOME 里')

  const { ensureLayout, ensureSea, layoutFor, writeJsonAtomic } = await import('../lib/fusion-root.js')
  const fb = await import('../lib/fusion-bindings.js')
  const { readSea } = await import('../lib/store.js')

  const out = []
  const ok = (cond, msg) => { out.push(msg); assert.ok(cond, msg) }
  const brief = (s) => String(s || '').replace(/\s+/g, ' ').slice(0, 140)
  // 卡片行匹配：list/search 的卡都长成 `· #<id> <标题>`；心跳那行「它最近想起：…」不算卡（全局心跳是 P0-2 的另一件事）。
  const cardOf = (log, title) => new RegExp('#\\d+\\s+' + title).test(String(log || ''))
  const jw = (f, o) => { mk(join(f, '..'), { recursive: true }); writeFileSync(f, JSON.stringify(o), 'utf8') }
  const readJson = (f) => JSON.parse(readFileSync(f, 'utf8').replace(/^\uFEFF/, ''))

  const NOW = Date.now()
  const P = (id, title, text, extra = {}) => ({
    id, title, titleFull: title, text, kind: 'fact', tag: '〔实〕', era: 'dsh', imp: 0.7, src: 'fixture',
    x: 0, y: 0, z: 0, born: NOW - 86400000, lastSeen: NOW - 86400000, recallCount: 0, strength: 40,
    arousal: 2, polarity: 0, category: ['事件'], evidenceRef: null, confidence: 0.9, layer: 'core', ...extra,
  })

  /** 三个海各放：独有秘密卡、未兑现约定、归档卡；main 另有身份档「主」。 */
  function seedAll() {
    ensureLayout(root)
    ensureSea(root, 'alpha', { name: '甲', relationship: '同事' })
    ensureSea(root, 'beta', { name: '乙', relationship: '朋友' })
    writeJsonAtomic(join(root, 'identity', 'identity.json'), {
      version: 1, name: '主', relationship: '并肩',
      tone: { style: '', bannedWords: [], address: '主', catchphrases: [] },
      boundaries: [], goals: [], projects: [], updatedAt: '2026-12-28T00:00:00Z',
    })
    for (const [sea, prefix] of [['main', '主'], ['alpha', '甲'], ['beta', '乙']]) {
      const pts = [
        P(1, prefix + '海独有秘密', prefix + '海独有秘密：' + prefix + '海私事'),
        P(2, '他答应 · ' + prefix + '海约定', prefix + '海约定', {
          kind: 'promise', promiseStatus: 'open', promiseWho: 'he',
          promiseWhat: prefix + '海约定', promiseMadeAt: NOW - 2 * 86400000, open: true,
        }),
        P(3, prefix + '海归档卡', prefix + '海归档卡正文', { archived: true, archivedAt: NOW - 3 * 86400000 }),
      ]
      jw(join(layoutFor(root, sea).evidence, 'data.json'), { points: pts, edges: [] })
    }
  }

  function bind(sea, sid) {
    const r = fb.bindWindow(root, sea, sid)
    assert.equal(r.ok, true, 'bindWindow 失败：' + JSON.stringify(r))
    return r
  }

  const execBeta = { agent: { session: { header: { id: 'w-beta' } } } }
  const execNone = { agent: { session: { header: { id: 'w-none' } } } }
  const execBad = { agent: { session: { header: { id: 'w-bad' } } } }

  const auditFile = join(home, '.dsh', 'consciousness-audit.log')
  const readAudit = () => {
    try {
      return readFileSync(auditFile, 'utf8').split(/\r?\n/).filter(Boolean)
        .map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
    } catch { return [] }
  }
  const extra = {}

  if (name === 'resolve-priority') {
    seedAll()
    bind('beta', 'w-beta')
    const { resolveToolSea } = await import('../lib/tools.js')
    const sess = await import('../lib/session.js')
    // 直接往绑定表写一条非法海名（模拟坏绑定/手改表）：session.js 不校验，解析时必须降级。
    assert.equal(sess.bindSession('../evil', 'w-bad'), true, '写入非法绑定失败')
    ok(resolveToolSea({}, execBeta) === 'beta', '窗口绑定 beta 生效')
    ok(resolveToolSea({ sea: 'alpha' }, execBeta) === 'alpha', '显式 args.sea=alpha 压过窗口绑定')
    ok(resolveToolSea({ sea: 'main' }, execBeta) === 'main', '显式 args.sea=main 压过窗口绑定')
    ok(resolveToolSea({}, { session: { header: { id: 'w-beta' } } }) === 'beta', 'exec.session.header.id 也认')
    ok(resolveToolSea({}, { sid: 'w-beta' }) === 'beta', 'exec.sid 也认')
    ok(resolveToolSea({ sid: 'w-beta' }, {}) === 'beta', 'args.sid（非 exec 入口）也认')
    ok(resolveToolSea({}, execNone) === 'main', '未绑定窗口默认 main')
    ok(resolveToolSea({}, execBad) === 'main', '绑定表里是非法海名 → 降级 main')
    ok(resolveToolSea({ sea: '../evil' }, execBeta) === 'main', '显式非法海名 → 降级 main')
    ok(resolveToolSea({ sea: '  ' }, execBeta) === 'beta', '空白 args.sea 视为没传，走绑定')
  } else if (name === 'read-tools-beta') {
    seedAll()
    bind('beta', 'w-beta')
    const T = await import('../lib/tools.js')

    const s = await T.searchTool.execute({ query: '独有秘密', review: false }, execBeta)
    const slog = String((s && s.log) || '')
    ok(slog.includes('乙海独有秘密'), 'memory_search 默认命中乙海：' + brief(slog))
    ok(!slog.includes('主海独有秘密') && !slog.includes('甲海独有秘密'), 'memory_search 不串主海/甲海：' + brief(slog))

    const l = await T.listTool.execute({}, execBeta)
    const llog = String((l && l.log) || '')
    ok(llog.includes('乙海独有秘密'), 'memory_list 默认列乙海：' + brief(llog))
    ok(!llog.includes('主海独有秘密') && !llog.includes('甲海独有秘密'), 'memory_list 不串主海/甲海：' + brief(llog))
    // exec 的另一种挂法（exec.session.header.id）同样生效
    const l2 = await T.listTool.execute({}, { session: { header: { id: 'w-beta' } } })
    ok(String((l2 && l2.log) || '').includes('乙海独有秘密'), 'memory_list 认 exec.session.header.id')

    const st = await T.storyTool.execute({}, execBeta)
    const stlog = String((st && st.log) || '')
    ok(stlog.includes('乙海独有秘密'), 'memory_story 默认串乙海：' + brief(stlog))
    ok(!stlog.includes('主海独有秘密') && !stlog.includes('甲海独有秘密'), 'memory_story 不串主海/甲海：' + brief(stlog))

    const tr = await T.traceTool.execute({ id: 1 }, execBeta)
    const trlog = String((tr && tr.log) || '')
    ok(trlog.includes('乙海独有秘密'), 'memory_trace 默认查乙海：' + brief(trlog))
    ok(!trlog.includes('主海独有秘密') && !trlog.includes('甲海独有秘密'), 'memory_trace 不串主海/甲海：' + brief(trlog))

    const pr = await T.promiseTool.execute({ action: 'list' }, execBeta)
    const prlog = String((pr && pr.log) || '')
    ok(prlog.includes('乙海约定'), 'memory_promise list 默认读乙海：' + brief(prlog))
    ok(!prlog.includes('主海约定') && !prlog.includes('甲海约定'), 'memory_promise 不串主海/甲海：' + brief(prlog))

    const ar = await T.archiveTool.execute({ action: 'list' }, execBeta)
    const arlog = String((ar && ar.log) || '')
    ok(arlog.includes('乙海归档卡'), 'memory_archive list 默认读乙海：' + brief(arlog))
    ok(!arlog.includes('主海归档卡') && !arlog.includes('甲海归档卡'), 'memory_archive 不串主海/甲海：' + brief(arlog))

    const ex = await T.exportTool.execute({}, execBeta)
    ok(ex && ex.ok, 'memory_export 成功：' + brief(ex && ex.log))
    const dirB = join(home, '.dsh', 'consciousness-mirror', 'beta')
    ok(existsSync(dirB), '导出目录按绑定海：consciousness-mirror/beta')
    const md = readdirSync(dirB).filter((f) => f.endsWith('.md'))
      .map((f) => readFileSync(join(dirB, f), 'utf8')).join('\n')
    ok(md.includes('乙海独有秘密'), 'beta 导出含乙海卡')
    ok(!md.includes('主海独有秘密') && !md.includes('甲海独有秘密'), 'beta 导出不含主海/甲海卡')
    ok(!existsSync(join(home, '.dsh', 'consciousness-mirror', 'main')), '导出不落 main 目录')
    ok(!existsSync(join(home, '.dsh', 'consciousness-mirror', 'alpha')), '导出不落 alpha 目录')

    // import 源海同样走绑定：从乙海导出的 md 装进新海 beta-copy
    const im = await T.importTool.execute({ to: 'beta-copy' }, execBeta)
    ok(im && im.ok, 'memory_import 从绑定海导入成功：' + brief(im && im.log))
    const copy = readSea('beta-copy')
    ok(copy && (copy.points || []).some((p) => p.title === '乙海独有秘密'), 'beta-copy 含乙海卡')
    ok(copy && !(copy.points || []).some((p) => p.title === '主海独有秘密' || p.title === '甲海独有秘密'), 'beta-copy 不含主海/甲海卡')
  } else if (name === 'explicit-unbound-invalid') {
    seedAll()
    bind('beta', 'w-beta')
    const T = await import('../lib/tools.js')

    // 显式 sea 优先（窗口绑着 beta，也读 alpha）
    const al = await T.listTool.execute({ sea: 'alpha' }, execBeta)
    const allog = String((al && al.log) || '')
    ok(allog.includes('甲海独有秘密'), '显式 sea=alpha 读甲海：' + brief(allog))
    ok(!allog.includes('乙海独有秘密') && !allog.includes('主海独有秘密'), '显式 sea=alpha 不串乙海/主海')
    const as = await T.searchTool.execute({ query: '独有秘密', sea: 'alpha', review: false }, execBeta)
    const aslog = String((as && as.log) || '')
    ok(aslog.includes('甲海独有秘密') && !aslog.includes('乙海独有秘密') && !aslog.includes('主海独有秘密'), '显式 sea 检索只出甲海')
    const ap = await T.promiseTool.execute({ action: 'list', sea: 'alpha' }, execBeta)
    ok(String((ap && ap.log) || '').includes('甲海约定') && !String((ap && ap.log) || '').includes('乙海约定'), '显式 sea 承诺 list 只出甲海')

    // 未绑定窗口默认 main
    const ml = await T.listTool.execute({}, execNone)
    const mllog = String((ml && ml.log) || '')
    ok(mllog.includes('主海独有秘密'), '未绑定窗口默认 main：' + brief(mllog))
    ok(!cardOf(mllog, '乙海独有秘密') && !cardOf(mllog, '甲海独有秘密'), '未绑定窗口不读别海：' + brief(mllog))
    const ms = await T.searchTool.execute({ query: '独有秘密', review: false }, execNone)
    const mslog = String((ms && ms.log) || '')
    ok(mslog.includes('主海独有秘密') && !cardOf(mslog, '乙海独有秘密') && !cardOf(mslog, '甲海独有秘密'), '未绑定窗口检索默认 main')

    // 非法显式海名 → 降级 main（不报错、不读乙海）
    const bad = await T.listTool.execute({ sea: '../evil' }, execBeta)
    const badlog = String((bad && bad.log) || '')
    ok(bad && bad.ok, '非法海名不抛错：' + brief(badlog))
    ok(badlog.includes('主海独有秘密') && !cardOf(badlog, '乙海独有秘密'), '非法显式海名降级 main：' + brief(badlog))
  } else if (name === 'write-tools-beta') {
    seedAll()
    bind('beta', 'w-beta')
    const T = await import('../lib/tools.js')

    const d = await T.dateTool.execute({ id: 1, when: '2026-12-01' }, execBeta)
    ok(d && d.ok, 'memory_date 成功：' + brief(d && d.log))
    const want = new Date(2026, 11, 1, 12, 0, 0, 0).getTime()
    const b1 = readJson(join(layoutFor(root, 'beta').evidence, 'data.json')).points.find((p) => p.id === 1)
    ok(Number(b1 && b1.born) === want, 'memory_date 改的是乙海 #1 的 born')
    for (const sea of ['main', 'alpha']) {
      const p = readJson(join(layoutFor(root, sea).evidence, 'data.json')).points.find((x) => x.id === 1)
      ok(Number(p && p.born) !== want, 'memory_date 没动 ' + sea + ' 海')
    }

    const ar = await T.archiveTool.execute({ action: 'restore', id: 3 }, execBeta)
    ok(ar && ar.ok, 'memory_archive restore 成功：' + brief(ar && ar.log))
    const b3 = readJson(join(layoutFor(root, 'beta').evidence, 'data.json')).points.find((p) => p.id === 3)
    ok(b3 && b3.archived === false, 'memory_archive 捞回的是乙海 #3')
    for (const sea of ['main', 'alpha']) {
      const p = readJson(join(layoutFor(root, sea).evidence, 'data.json')).points.find((x) => x.id === 3)
      ok(p && p.archived === true, 'memory_archive 没动 ' + sea + ' 海归档卡')
    }

    const pr = await T.promiseTool.execute({ action: 'add', who: 'he', what: '乙海新约定' }, execBeta)
    ok(pr && pr.ok, 'memory_promise add 成功：' + brief(pr && pr.log))
    const bd = readJson(join(layoutFor(root, 'beta').evidence, 'data.json'))
    ok((bd.points || []).some((p) => String(p.promiseWhat || '') === '乙海新约定'), 'memory_promise add 落乙海')
    for (const sea of ['main', 'alpha']) {
      const d2 = readJson(join(layoutFor(root, sea).evidence, 'data.json'))
      ok(!(d2.points || []).some((p) => String(p.promiseWhat || '') === '乙海新约定'), 'memory_promise add 没落 ' + sea + ' 海')
    }

    // 同属工具层的 confirm / doubt / annotate 也按窗口绑定走（原来也是 args.sea || 'main'）
    const { confirmTool, doubtTool } = await import('../lib/tools-uncertain.js')
    const { annotateTool } = await import('../lib/tools-evolve.js')
    const cf = await confirmTool.execute({ id: 1 }, execBeta)
    ok(cf && cf.ok, 'memory_confirm 成功：' + brief(cf && cf.log))
    const db = await doubtTool.execute({ id: 2, why: '乙海怀疑' }, execBeta)
    ok(db && db.ok, 'memory_doubt 成功：' + brief(db && db.log))
    const an = await annotateTool.execute({ id: 1, note: '乙海批注' }, execBeta)
    ok(an && an.ok, 'memory_annotate 成功：' + brief(an && an.log))
    const cbd = readJson(join(layoutFor(root, 'beta').evidence, 'data.json'))
    const c1 = cbd.points.find((p) => p.id === 1)
    const c2 = cbd.points.find((p) => p.id === 2)
    ok(Number(c1 && c1.confidence) === 0.95, 'memory_confirm 改的是乙海 #1 置信度')
    ok((c1 && Array.isArray(c1.notes) && c1.notes.some((n) => n && n.text === '乙海批注')), 'memory_annotate 批在乙海 #1 上')
    ok(Number(c2 && c2.confidence) === 0.25, 'memory_doubt 改的是乙海 #2 置信度')
    for (const sea of ['main', 'alpha']) {
      const d3 = readJson(join(layoutFor(root, sea).evidence, 'data.json'))
      const p1 = (d3.points || []).find((x) => x.id === 1)
      const p2 = (d3.points || []).find((x) => x.id === 2)
      ok(Number(p1 && p1.confidence) === 0.9 && !(p1 && Array.isArray(p1.notes) && p1.notes.length), 'confirm/annotate 没动 ' + sea + ' 海 #1')
      ok(Number(p2 && p2.confidence) === 0.9, 'doubt 没动 ' + sea + ' 海 #2')
    }
  } else if (name === 'shitai-beta') {
    seedAll()
    bind('beta', 'w-beta')
    const { listFusionTools } = await import('../lib/fusion-tools.js')
    const tools = listFusionTools()
    const by = Object.fromEntries(tools.map((t) => [t.name, t]))
    const mem = by.shitai_memory
    assert.ok(mem, '缺 shitai_memory')

    // 1) 窗口绑 beta：不带 sea 写 shitai_memory → 乙海；审计 write-gate/memory-flat 带 sea
    const before = readAudit().length
    const r1 = await mem.execute({ title: '窗口内核写', text: '从乙海窗口调 shitai_memory，这本该落进乙海。' }, execBeta)
    ok(r1 && r1.ok, 'shitai_memory（exec）成功：' + brief(r1 && r1.log))
    const rows1 = readAudit().slice(before)
    for (const row of rows1.filter((x) => x.k === 'write-gate')) ok(row.sea === 'beta', 'write-gate 审计带 sea=beta：' + JSON.stringify(row))
    for (const row of rows1.filter((x) => x.k === 'memory-flat')) ok(row.sea === 'beta', 'memory-flat 审计带 sea=beta：' + JSON.stringify(row))
    extra.auditGateRows = rows1.filter((x) => x.k === 'write-gate').length
    extra.auditFlatRows = rows1.filter((x) => x.k === 'memory-flat').length

    // 2) 显式 sea 优先：窗口绑 beta，显式 alpha → 甲海
    const before2 = readAudit().length
    const r2 = await mem.execute({ title: '显式写甲海', text: '显式 sea=alpha：写进甲海，不落乙海也不落主海。', sea: 'alpha' }, execBeta)
    ok(r2 && r2.ok, 'shitai_memory（显式 sea）成功：' + brief(r2 && r2.log))
    const rows2 = readAudit().slice(before2)
    for (const row of rows2.filter((x) => x.k === 'write-gate' || x.k === 'memory-flat')) ok(row.sea === 'alpha', '审计带 sea=alpha：' + JSON.stringify(row))

    // 3) 只给 sid（没有 exec）：同样按绑定写乙海
    const r3 = await mem.execute({ title: 'sid 写乙海', text: '只传 sid=w-beta，也应写进乙海。', sid: 'w-beta' }, {})
    ok(r3 && r3.ok, 'shitai_memory（sid）成功：' + brief(r3 && r3.log))

    // 3b) 旧调用完全没上下文：绑定表里只有一个窗口（w-beta）时按它走，不落 main
    const r4 = await mem.execute({ title: '无上下文内核写', text: '没给 exec/sid/sea，单窗口绑定表里只有乙海窗口，应落乙海。' })
    ok(r4 && r4.ok, 'shitai_memory（无上下文单窗口）成功：' + brief(r4 && r4.log))

    const bd = readJson(join(layoutFor(root, 'beta').evidence, 'data.json'))
    const md = readJson(join(layoutFor(root, 'main').evidence, 'data.json'))
    const ad = readJson(join(layoutFor(root, 'alpha').evidence, 'data.json'))
    const titlesB = (bd.points || []).map((p) => p.title)
    const titlesM = (md.points || []).map((p) => p.title)
    const titlesA = (ad.points || []).map((p) => p.title)
    ok(titlesB.includes('窗口内核写') && titlesB.includes('sid 写乙海') && titlesB.includes('无上下文内核写'), 'shitai_memory（绑定/sid/单窗口兼容）写进乙海')
    ok(!titlesM.includes('窗口内核写') && !titlesM.includes('sid 写乙海') && !titlesM.includes('无上下文内核写'), '绑定/sid/单窗口兼容写入不落 main')
    ok(!titlesB.includes('显式写甲海'), '显式 sea=alpha 不落乙海')
    ok(titlesA.includes('显式写甲海'), '显式 sea=alpha 落甲海')
    ok(!titlesM.includes('显式写甲海'), '显式 sea=alpha 不落 main')

    // 4) shitai_status 只读绑定海：beta 窗口看到乙海胎名，未绑定窗口看到主海
    const sb = await by.shitai_status.execute({}, execBeta)
    const jb = JSON.parse(String((sb && sb.log) || '{}'))
    ok(jb.sea === 'beta', 'shitai_status 报当前海 beta：' + String(jb.sea))
    ok(jb.identity && jb.identity.name === '乙', 'shitai_status（beta）读到乙海胎名：' + JSON.stringify(jb.identity))
    const sm = await by.shitai_status.execute({}, execNone)
    const jm = JSON.parse(String((sm && sm.log) || '{}'))
    ok(jm.sea === 'main' && jm.identity && jm.identity.name === '主', 'shitai_status（未绑定）读 main 胎名：' + JSON.stringify(jm.identity))
  } else if (name === 'autoextract-beta') {
    seedAll()
    bind('beta', 'w-ae')
    const { runAutoExtract } = await import('../lib/autoextract.js')
    const json = '[{"title":"乙海自动写","text":"苏苏侠决定以后每天六点起床跑步。","kind":"fact","category":["偏好"],"imp":0.8,"alias":"他几点起床"}]'
    const fakeLlm = {
      stream() {
        return (async function* () {
          yield { type: 'text-delta', text: json }
          yield { type: 'finish', reason: { kind: 'stop' } }
        })()
      },
    }
    const ctx = {
      get(k) {
        if (k === 'llm') return fakeLlm
        if (k === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'fake', model: 'fake' }) }
        return null
      },
    }
    // 故意不传 sea：autoextract 应按窗口绑定（w-ae → beta）取海并落盘/记账。
    const r = await runAutoExtract({
      ctx,
      agent: { session: { header: { id: 'w-ae' } } },
      sid: 'w-ae',
      userText: '我决定以后每天六点起床跑步。',
      reply: '好，我记着。',
    })
    ok(Number(r && r.written) >= 1, 'auto-extract 写入成功：' + JSON.stringify(r).slice(0, 200))
    const bd = readJson(join(layoutFor(root, 'beta').evidence, 'data.json'))
    const md = readJson(join(layoutFor(root, 'main').evidence, 'data.json'))
    ok((bd.points || []).some((p) => String(p.text || '').includes('每天六点起床跑步')), '自动写候选落乙海')
    ok(!(md.points || []).some((p) => String(p.text || '').includes('每天六点起床跑步')), '自动写候选不落 main')
    const rows = readAudit().filter((x) => x.k === 'auto-extract-write')
    const row = rows[rows.length - 1]
    ok(!!row, '有 auto-extract-write 审计行')
    ok(row.sea === 'beta', 'auto-extract-write 审计带 sea=beta：' + JSON.stringify(row).slice(0, 200))
    ok(String(row.sid || '').startsWith('w-ae'), 'auto-extract-write 审计带 sid')
  } else if (name === 'search-pool-beta') {
    seedAll()
    bind('beta', 'w-beta')
    const T = await import('../lib/tools.js')
    const pool = await import('../lib/searchpool.js')
    const r = await T.searchTool.execute({ query: '独有秘密', review: false }, execBeta)
    const log = String((r && r.log) || '')
    ok(log.includes('乙海独有秘密'), '子线程池检索命中乙海：' + brief(log))
    ok(!log.includes('主海独有秘密') && !log.includes('甲海独有秘密'), '子线程池检索不串主海/甲海：' + brief(log))
    const st = pool.stats()
    ok(st.workers >= 1, '检索确实走了子线程池（workers=' + st.workers + '）')
  } else {
    throw new Error('未知用例：' + name)
  }

  const result = { ok: true, case: name, assertions: out.length, ...extra }
  console.log('__RESULT__' + JSON.stringify(result))
}

/* ============================== 父进程 ============================== */
if (process.env[CHILD]) {
  try {
    await child()
  } catch (e) {
    console.error('FAIL ' + (e && e.stack ? e.stack : e))
    process.exitCode = 1
  }
} else {
  for (const [label, name] of CASES) {
    test(label, () => {
      const r = runCase(name, name === 'search-pool-beta' ? { C2_SEARCH_POOL: '1' } : {})
      assert.ok(r.assertions >= 3, '断言数过少：' + r.assertions)
    })
  }
}
