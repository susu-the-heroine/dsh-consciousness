#!/usr/bin/env node
/**
 * forget-execute D2 执行器 沙箱测试（只碰临时 HOME；绝不碰 live/真库）
 * 覆盖：dry-run 零写、错 confirm、写锁拒绝、旧根阻断/--include-legacy、全层清洗、收据无明文/HMAC、
 *       复扫全清 exit 0、未清（未知表）exit 1、vectors.bin 备份列 uncovered。
 * 跑法：node tests/forget-execute.mjs
 */
import assert from 'node:assert/strict'
import { createHash, createHmac } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(HERE, '..')
const CLI = join(REPO, 'scripts', 'forget-execute.mjs')
const TITLE = '被删测试标题：薯片与阑尾炎'
const TEXT = '这是给真删除盘点用的测试正文。阑尾炎连着打了八天吊针，洋葱圈又划伤了舌头，哮喘老毛病还在。记得把这张旧纸条收进盒子里。'
const QUOTE = '阑尾炎连着打了八天吊针，洋葱圈又划伤了舌头'
const RAW_DAY = '2026-12-01.jsonl'
const T = 1796100000000
const KEY = 'test-forget-exec-key'
const homes = []
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
const writeFile = (p, d) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, d) }
const writeJson = (p, o) => writeFile(p, JSON.stringify(o, null, 1))
function runCli(args, { env = {} } = {}) {
  const base = { ...process.env }
  for (const k of ['C2_FORGET_HOME', 'C2_FORGET_ROOT', 'C2_FORGET_HMAC_KEY', 'C2_FORGET_ALLOW_DSH', 'C2_FORGET_ALLOW_DRIFT']) delete base[k]
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: REPO, env: { ...base, ...env }, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 240000 })
  let json = null
  try { json = JSON.parse(r.stdout) } catch {}
  return { code: r.status, stdout: r.stdout || '', stderr: r.stderr || '', json }
}
const text = (p) => readFileSync(p, 'utf8')
const bytes = (p) => readFileSync(p)
const sha = (b) => createHash('sha256').update(b).digest('hex')
function inventory(root) {
  const out = {}
  const walk = (d) => { let es = []; try { es = readdirSync(d, { withFileTypes: true }) } catch { return } for (const e of es) { const p = join(d, e.name); if (e.isDirectory()) walk(p); else { try { out[relative(root, p).replace(/\\/g, '/')] = sha(readFileSync(p)) } catch {} } } }
  if (existsSync(root)) walk(root)
  return out
}
const sameInv = (a, b, label) => assert.deepEqual(b, a, label + '：沙箱文件应完全不变')

function basePoint(id, title, body, extra = {}) {
  return { id, title, titleFull: title, text: body, kind: 'fact', imp: 0.7, arousal: 2, polarity: 0, born: T, lastSeen: T, strength: 40, recallCount: 0, ...extra }
}
function rawLines() {
  const l1 = { at: T, who: 'user', text: '开场白，跟七号无关。', prev: '', hash: 'h1' }
  const l2 = { at: T + 1000, who: 'memory', text: QUOTE + '，' + TEXT, prev: 'h1', hash: 'h2' }
  const l3 = { at: T + 2000, who: 'user', text: TITLE + ' 出现在这里', prev: 'h2', hash: 'h3' }
  return [l1, l2, l3].map((x) => JSON.stringify(x)).join('\n') + '\n'
}
function backupObj() {
  return { points: [basePoint(7, TITLE, TEXT, { evidenceRef: { file: RAW_DAY, line: 2, quote: QUOTE } }), basePoint(8, '留下的八号', '八号正文，无关。')], edges: [{ a: 7, b: 8, w: 0.5 }], relations: [{ a: 7, b: 8 }], stats: { points: 2, edges: 1 }, schemaVersion: 2 }
}
function dataObj() {
  return {
    points: [
      basePoint(7, TITLE, TEXT, { evidenceRef: { file: RAW_DAY, line: 2, quote: QUOTE }, conflictWith: [8] }),
      basePoint(8, '留下的八号', '八号正文，无关。', { mergedFrom: [7], mergedInto: 7, conflictWith: [7], dupOf: 7 }),
      basePoint(9, '留下的九号', '九号正文，无关。'),
    ],
    edges: [{ a: 7, b: 8, w: 0.5 }, { a: 8, b: 9, w: 0.3 }],
    relations: [{ a: 7, b: 9, type: 'related' }, { a: 8, b: 9, type: 'related' }],
    stats: { points: 3, edges: 2 }, schemaVersion: 2,
  }
}
async function makeDb(dbPath, { target = true, unknownTable = false } = {}) {
  const { DatabaseSync } = await import('node:sqlite')
  mkdirSync(dirname(dbPath), { recursive: true })
  const db = new DatabaseSync(dbPath)
  db.exec(`CREATE TABLE points (id INTEGER PRIMARY KEY, title TEXT, alias TEXT, text TEXT, kind TEXT, dead INTEGER); CREATE TABLE edges (src INTEGER, dst INTEGER, sim REAL);`)
  if (target) {
    db.prepare('INSERT INTO points (id,title,alias,text,kind,dead) VALUES (?,?,?,?,?,?)').run(7, TITLE, '', TEXT, 'fact', 0)
    db.prepare('INSERT INTO edges (src,dst,sim) VALUES (?,?,?)').run(7, 8, 0.5)
  }
  db.prepare('INSERT INTO points (id,title,alias,text,kind,dead) VALUES (?,?,?,?,?,?)').run(8, '留下的八号', '', '八号正文，无关。', 'fact', 0)
  if (unknownTable) { db.exec('CREATE TABLE notes (k TEXT, v TEXT)'); db.prepare('INSERT INTO notes (k,v) VALUES (?,?)').run('x', '未知表里藏着 ' + TITLE + ' 和 ' + TEXT) }
  db.close()
}

/** 新根全层夹具：data/raw/raw 副本/vectors(json+idx+bin+queue)/sqlite/backups/杂备/mirror/桌面/touch HTML。 */
async function buildNewRoot(home, { withOld = false, unknownTable = false } = {}) {
  const newRoot = join(home, '.dsh', 'consciousness')
  const seaDir = join(newRoot, 'seas', 'main')
  const rawDir = join(seaDir, 'raw')
  const backupDir = join(newRoot, 'backups', 'main')
  const mirrorDir = join(home, '.dsh', 'consciousness-mirror', 'main')
  const desktop = join(home, 'Desktop')
  for (const d of [rawDir, backupDir, mirrorDir, desktop, join(newRoot, 'ops')]) mkdirSync(d, { recursive: true })
  // 语义探针（memory_list/search/story/archive/trace/composeInject）需要最小身份档；新根真实布局也总有 identity/
  mkdirSync(join(newRoot, 'identity'), { recursive: true })
  writeJson(join(newRoot, 'identity', 'identity.json'), { version: 1, name: '主', relationship: '并肩', tone: { address: '主', style: '' }, boundaries: [], goals: [], projects: [] })
  writeJson(join(newRoot, 'identity', 'persona.json'), { text: '' })
  for (const f of ['self.jsonl', 'narrative.jsonl', 'episodes.jsonl', 'identity.jsonl']) writeFile(join(newRoot, 'identity', f), '')
  writeJson(join(seaDir, 'data.json'), dataObj())
  writeFile(join(rawDir, RAW_DAY), rawLines())
  writeFile(join(rawDir, RAW_DAY + '.bak-echo'), JSON.stringify({ at: T + 1, who: 'memory', text: '回放：' + TEXT }) + '\n')
  writeFile(join(seaDir, 'raw-clean-2026-12-02.jsonl.999.bak'), JSON.stringify({ at: T + 2, who: 'memory', text: TITLE }) + '\n')
  writeFile(join(seaDir, 'vectors.json'), JSON.stringify({ 7: { m: 'm', at: T, v: [1, 2] }, 8: { m: 'm', at: T, v: [3, 4] } }))
  writeJson(join(seaDir, 'vectors.idx.json'), { v: 1, model: 'm', dim: 2, ids: { 7: { h: 'h7', off: 0, len: 8 }, 8: { h: 'h8', off: 8, len: 8 } } })
  writeFile(join(seaDir, 'vectors.bin'), Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8]))
  writeJson(join(seaDir, 'vectors.queue.json'), { at: T, ids: [7, 8] })
  writeJson(join(seaDir, 'sent.json'), { 7: { text: TEXT }, 8: { text: '无关' } })
  await makeDb(join(seaDir, 'memory.db'), { unknownTable })
  writeJson(join(backupDir, '20261201-000001.json'), backupObj())
  writeJson(join(backupDir, '20261202-000002.json'), { points: [basePoint(8, '无关备份', '完全无关的正文。')], edges: [], relations: [] })
  writeJson(join(backupDir, '20261201-000001.vectors.json'), { 7: { v: [1, 2] }, 8: { v: [3, 4] } })
  writeJson(join(backupDir, '20261201-000001.vectors.idx.json'), { v: 1, model: 'm', dim: 2, ids: { 7: { h: 'h7', off: 0, len: 8 }, 8: { h: 'h8', off: 8, len: 8 } } })
  writeFile(join(backupDir, '20261201-000001.vectors.bin'), Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8]))
  writeFile(join(backupDir, '20261203-000003.vectors.bin'), Buffer.from([9, 9, 9, 9, 9, 9, 9, 9])) // 无 idx 的 bin 备份 → 只能列 uncovered
  writeJson(join(seaDir, 'data.json.decay_2026-12-01T00-00-00.bak'), backupObj())
  writeFile(join(mirrorDir, '0007-' + TITLE + '.md'), '# ' + TITLE + '\n\n' + TEXT + '\n')
  writeFile(join(mirrorDir, '0008-无关.md'), '# 无关\n\n这篇跟目标没关系。\n')
  writeJson(join(mirrorDir, '_data.full.json'), dataObj())
  writeJson(join(mirrorDir, '_edges.json'), [{ a: 7, b: 8, w: 0.5 }, { a: 8, b: 9, w: 0.3 }])
  writeJson(join(desktop, '识海-main-2026-12-01.json'), { memories: [basePoint(7, TITLE, TEXT), basePoint(8, '八号', '无关')] })
  writeFile(join(desktop, '意识海.html'), '<html><body><script>window.__SEA__=' + JSON.stringify(dataObj()) + ';</script></body></html>\n')
  writeFile(join(newRoot, '意识海_触屏版.html'), '<html><body><script>window.__SEA__=' + JSON.stringify(dataObj()) + ';</script></body></html>\n')
  if (withOld) buildOldRoot(home)
  return { newRoot, seaDir, rawDir, backupDir, mirrorDir, desktop }
}
function buildOldRoot(home) {
  const oldSea = join(home, '.dsh', 'consciousness-seas', 'main')
  mkdirSync(join(oldSea, 'raw'), { recursive: true })
  writeJson(join(oldSea, 'data.json'), dataObj())
  writeFile(join(oldSea, 'raw', RAW_DAY), rawLines())
  writeJson(join(home, '.dsh', 'consciousness-backups', 'main', '20261201-000001.json'), backupObj())
  return oldSea
}

function assertNoPlain(obj, where) {
  const s = typeof obj === 'string' ? obj : JSON.stringify(obj)
  for (const secret of [TEXT, TITLE, QUOTE, TEXT.slice(0, 16)]) assert.equal(s.includes(secret), false, where + ' 不应含明文：' + secret.slice(0, 10))
}

async function main() {
  let passed = 0
  const ok = (m) => { passed++; console.log('ok ' + passed + ' - ' + m) }

  // 1) dry-run 零写 + 计划/manifestId
  {
    const home = mkdtempSync(join(tmpdir(), 'forget-exec-dry-')); homes.push(home)
    const fx = await buildNewRoot(home)
    const invData = inventory(join(home, '.dsh', 'consciousness'))
    const invHome = inventory(home)
    const r = runCli(['--home', home, '--id', '7', '--json'])
    assert.equal(r.code, 0, 'dry-run 应 exit 0：' + r.stderr.slice(0, 300))
    assert.equal(r.json.mode, 'dry-run')
    assert.equal(r.json.target.found_in_data, true)
    assert.equal(r.json.can_apply, true, '干净新根应可 apply：' + JSON.stringify(r.json.blockers))
    assert.match(r.json.manifestId, /^fm-/)
    assert.equal(r.json.confirm_expected, 'FORGET ' + r.json.manifestId)
    assert.ok(r.json.plan.files.length >= 7, '计划清单应列命中文件：' + r.json.plan.files.length)
    sameInv(invHome, inventory(home), 'dry-run 零写（整个 home）')
    assert.equal(existsSync(join(home, '.dsh', 'consciousness-forget')), false, 'dry-run 默认不写 forget-dir')
    assert.ok((r.json.host_uncovered || []).some((u) => /sessions/.test(u.path || '')), 'dry-run 输出明确宿主层未覆盖（sessions）')
    assert.ok((r.json.host_uncovered || []).some((u) => /回收站|VSS|云同步/.test(u.path || '')), 'dry-run 输出明确宿主层未覆盖（回收站/VSS/云同步）')
    assert.ok((r.json.host_uncovered || []).some((u) => /记忆/.test(u.path || '')), 'dry-run 输出明确宿主层未覆盖（记忆）')
    ok('dry-run：默认零写（data 根 + 整个 home 不变）、出计划/manifestId/confirm 串')
  }

  // 2) 错 confirm / 缺 confirm → exit 2，零写
  {
    const home = mkdtempSync(join(tmpdir(), 'forget-exec-confirm-')); homes.push(home)
    await buildNewRoot(home)
    const inv = inventory(home)
    const r1 = runCli(['--home', home, '--id', '7', '--apply', '--manifest-id', 'fm-test-1', '--confirm', 'FORGET wrong', '--json'], { env: { C2_FORGET_HMAC_KEY: KEY } })
    assert.equal(r1.code, 2, '错 confirm 应 exit 2：' + r1.stderr)
    sameInv(inv, inventory(home), '错 confirm 零写')
    const r2 = runCli(['--home', home, '--id', '7', '--apply', '--manifest-id', 'fm-test-1', '--json'], { env: { C2_FORGET_HMAC_KEY: KEY } })
    assert.equal(r2.code, 2, '缺 confirm 应 exit 2')
    ok('apply 错 confirm/缺 confirm：exit 2，数据根零写')
  }

  // 3) 写锁拒绝 → exit 4，零写
  {
    const home = mkdtempSync(join(tmpdir(), 'forget-exec-lock-')); homes.push(home)
    await buildNewRoot(home)
    writeJson(join(home, '.dsh', 'consciousness', 'ops', 'write-lock.json'), { pid: process.pid, clientId: 'live', expiresAt: Date.now() + 3600000 })
    const inv = inventory(home)
    const r = runCli(['--home', home, '--id', '7', '--apply', '--manifest-id', 'fm-lock-1', '--confirm', 'FORGET fm-lock-1', '--json'], { env: { C2_FORGET_HMAC_KEY: KEY } })
    assert.equal(r.code, 4, '写锁应在 exit 4：' + r.stdout.slice(0, 200) + r.stderr.slice(0, 200))
    assert.ok((r.json?.blockers || []).some((b) => b.code === 'live-write-lock'))
    sameInv(inv, inventory(home), '写锁拒绝零写')
    ok('live 写锁：apply 拒绝 exit 4，零写')
  }

  // 4) 旧根命中：默认阻断 exit 4；--include-legacy 才同规则清；全层清洗 + 复扫全清 exit 0 + 收据无明文/HMAC
  {
    const home = mkdtempSync(join(tmpdir(), 'forget-exec-full-')); homes.push(home)
    await buildNewRoot(home, { withOld: true })
    // 先 dry-run --emit-manifest 拿 plan + manifestId
    const dr = runCli(['--home', home, '--id', '7', '--emit-manifest', '--include-legacy', '--json'], { env: { C2_FORGET_HMAC_KEY: KEY } })
    assert.equal(dr.code, 0)
    assert.equal(dr.json.can_apply, true, '带 --include-legacy 应可 apply：' + JSON.stringify(dr.json.blockers))
    const mid = dr.json.manifestId
    const mpath = dr.json.plan_manifest.path
    assert.equal(existsSync(mpath), true)
    assertNoPlain(text(mpath), 'plan manifest')
    // 不带 --include-legacy：旧根命中 → exit 4，数据不动
    const invBlocked = inventory(home)
    const rb = runCli(['--home', home, '--id', '7', '--apply', '--manifest', mpath, '--confirm', 'FORGET ' + mid, '--json'], { env: { C2_FORGET_HMAC_KEY: KEY } })
    assert.equal(rb.code, 4, '旧根命中应阻断 exit 4：' + rb.stdout.slice(0, 300))
    assert.ok((rb.json?.blockers || []).some((b) => b.code === 'legacy-root-residue'))
    sameInv(invBlocked, inventory(home), '旧根阻断零写')
    // 带 --include-legacy：apply
    const ra = runCli(['--home', home, '--id', '7', '--apply', '--manifest', mpath, '--confirm', 'FORGET ' + mid, '--include-legacy', '--json'], { env: { C2_FORGET_HMAC_KEY: KEY } })
    assert.equal(ra.code, 0, 'apply 应全清 exit 0：verify=' + JSON.stringify(ra.json?.verify) + ' probes=' + JSON.stringify(ra.json?.probes) + ' legacy=' + JSON.stringify(ra.json?.verify_legacy) + ' stderr=' + ra.stderr.slice(0, 300))
    const j = ra.json
    assert.equal(j.applied, true)
    assert.equal(j.all_clear, true, '复扫应 all_clear：' + JSON.stringify(j.verify?.blocking))
    assert.equal(j.verify.rows.find((x) => x.id === 'V2').status, 'clean', 'V2 语义探针应 clean')
    assert.equal(j.verify.rows.find((x) => x.id === 'V7').status, 'clean', 'V7 恢复测试应 clean')
    assert.equal(j.verify.rows.find((x) => x.id === 'V2').probed, true)
    assert.equal(j.verify.rows.find((x) => x.id === 'V7').probed, true)
    // 新根 data.json：7 没了、引用清、边/关系清、nextId/墓碑
    const seaDir = join(home, '.dsh', 'consciousness', 'seas', 'main')
    const dataTxt = text(join(seaDir, 'data.json'))
    const data = JSON.parse(dataTxt)
    assert.equal(data.points.some((p) => p.id === 7), false)
    assert.equal(data.points.some((p) => p.id === 8), true)
    const p8 = data.points.find((p) => p.id === 8)
    assert.equal((p8.mergedFrom || []).includes(7), false, 'mergedFrom 应清掉 7')
    assert.equal((p8.conflictWith || []).includes(7), false, 'conflictWith 应清掉 7')
    assert.equal(p8.mergedInto, undefined, 'mergedInto=7 应删')
    assert.equal(p8.dupOf, undefined, 'dupOf=7 应删')
    assert.equal(p8.supersededBy, undefined, 'supersededBy=7 应删')
    assert.equal(data.edges.some((e) => e.a === 7 || e.b === 7), false, '边应清')
    assert.equal(data.relations.some((e) => e.a === 7 || e.b === 7), false, 'relations 应清')
    assert.equal(data.tombstones.some((t) => t.id === 7), true, '应留墓碑')
    assert.ok(Number(data.nextId) >= 8, 'nextId 应推进防复用：' + data.nextId)
    assertNoPlain(dataTxt, 'data.json')
    // raw：保行数 + 行号；命中行置空；evidenceRef 行可解析
    const rawTxt = text(join(seaDir, 'raw', RAW_DAY))
    const rawLinesAfter = rawTxt.split('\n').filter((x) => x.trim())
    assert.equal(rawLinesAfter.length, 3, 'raw 应保行数 3')
    assertNoPlain(rawTxt, 'raw 主文件')
    const line2 = JSON.parse(rawLinesAfter[1])
    assert.equal(line2.text, '[已删除]', 'raw 第 2 行正文应置空')
    assert.equal(line2.at, T + 1000, 'raw 行结构（at）应保留')
    assert.equal(existsSync(join(seaDir, 'raw', RAW_DAY + '.bak-echo')), true)
    assertNoPlain(text(join(seaDir, 'raw', RAW_DAY + '.bak-echo')), 'raw 副本')
    assertNoPlain(text(join(seaDir, 'raw-clean-2026-12-02.jsonl.999.bak')), 'raw-clean 杂备')
    // vectors：json/idx 删 key；bin 重建（只剩 8 的 8 字节）；queue 清
    const vj = JSON.parse(text(join(seaDir, 'vectors.json')))
    assert.equal('7' in vj, false); assert.equal('8' in vj, true)
    const vi = JSON.parse(text(join(seaDir, 'vectors.idx.json')))
    assert.equal('7' in vi.ids, false); assert.equal(vi.ids['8'].off, 0, 'bin 重建后 8 的 off 应归零')
    assert.equal(bytes(join(seaDir, 'vectors.bin')).length, 8, 'bin 应只留 8 的 8 字节')
    assertNoPlain(text(join(seaDir, 'vectors.queue.json')), 'vectors.queue')
    assertNoPlain(text(join(seaDir, 'sent.json')), 'sent.json')
    // 备份/杂备/向量备份：无明文；bin 备份列 uncovered
    assertNoPlain(text(join(home, '.dsh', 'consciousness', 'backups', 'main', '20261201-000001.json')), 'data 备份')
    assertNoPlain(text(join(seaDir, 'data.json.decay_2026-12-01T00-00-00.bak')), '海内杂备')
    assertNoPlain(text(join(home, '.dsh', 'consciousness', 'backups', 'main', '20261201-000001.vectors.json')), '向量备份 json')
    assert.equal(bytes(join(home, '.dsh', 'consciousness', 'backups', 'main', '20261201-000001.vectors.bin')).length, 8, '有 idx 的 bin 备份应安全重建（只剩 8 的 8 字节）')
    assert.equal(bytes(join(home, '.dsh', 'consciousness', 'backups', 'main', '20261203-000003.vectors.bin')).length, 8, '无 idx 的 bin 备份保留')
    // SQLite：行/边删、VACUUM、无侧车
    const { DatabaseSync } = await import('node:sqlite')
    const db = new DatabaseSync(join(seaDir, 'memory.db'))
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM points WHERE id=7').get().n, 0)
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM points WHERE id=8').get().n, 1)
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM edges WHERE src=7 OR dst=7').get().n, 0)
    const fl = db.prepare('PRAGMA freelist_count').get()
    db.close()
    assert.equal(Number(fl.freelist_count), 0, 'VACUUM 后 freelist 应为 0')
    assert.equal(existsSync(join(seaDir, 'memory.db-wal')), false)
    // 导出：mirror md 删除；_data.full/_edges/桌面导出/HTML 无明文
    assert.equal(existsSync(join(home, '.dsh', 'consciousness-mirror', 'main', '0007-' + TITLE + '.md')), false, '带标题的 mirror md 应删除')
    assertNoPlain(text(join(home, '.dsh', 'consciousness-mirror', 'main', '_data.full.json')), 'mirror _data.full')
    assertNoPlain(text(join(home, '.dsh', 'consciousness-mirror', 'main', '_edges.json')), 'mirror _edges')
    assertNoPlain(text(join(home, 'Desktop', '识海-main-2026-12-01.json')), '桌面导出')
    assertNoPlain(text(join(home, '.dsh', 'consciousness', '意识海_触屏版.html')), '触屏版 HTML')
    assertNoPlain(text(join(home, 'Desktop', '意识海.html')), '桌面 HTML')
    // 旧根也清了
    assertNoPlain(text(join(home, '.dsh', 'consciousness-seas', 'main', 'data.json')), '旧根 data')
    assertNoPlain(text(join(home, '.dsh', 'consciousness-seas', 'main', 'raw', RAW_DAY)), '旧根 raw')
    assertNoPlain(text(join(home, '.dsh', 'consciousness-backups', 'main', '20261201-000001.json')), '旧根备份')
    // 收据：无明文；HMAC 可复算；V2 语义探针 + V7 恢复测试已跑（primary clean）；旧根 V2 未跑 → legacy:V2 missing；未覆盖含无 idx 的 bin 备份/宿主层；journal 无明文
    const rp = join(home, '.dsh', 'consciousness-forget', mid, 'receipt.json')
    assert.equal(existsSync(rp), true)
    const rpTxt = text(rp)
    const rc = JSON.parse(rpTxt)
    assertNoPlain(rpTxt, 'receipt')
    assert.equal(rc.id, 7); assert.equal(rc.verify.all_clear, true)
    assert.equal(rc.confirm_verified, true)
    const rowOf = (id) => rc.verify.primary.rows.find((x) => x.id === id)
    assert.equal(rowOf('V2').status, 'clean', 'V2 语义探针应通过：' + JSON.stringify(rc.verify.primary.rows))
    assert.equal(rowOf('V7').status, 'clean', 'V7 恢复测试应通过：' + JSON.stringify(rc.verify.primary.rows))
    assert.equal(rc.verify.missing.includes('V2'), false, 'primary V2 已探针，不再 missing')
    assert.equal(rc.verify.missing.includes('V7'), false, 'primary V7 已恢复测试，不再 missing')
    assert.equal(rc.verify.missing.includes('legacy:V2'), true, '旧根 V2 未跑 → 如实列 legacy:V2 missing')
    assert.equal(rc.probes.v2.status, 'clean')
    assert.ok((rc.probes.v2.probes || []).some((p) => p.name === 'memory_search#1') && (rc.probes.v2.probes || []).some((p) => p.name === 'compose_inject'), 'V2 跑了 memory_search + composeInject：' + JSON.stringify((rc.probes.v2.probes || []).map((p) => p.name)))
    assert.ok((rc.probes.v2.probes || []).every((p) => !p.hit), 'V2 所有探针不应命中目标')
    assert.equal(rc.probes.v7.status, 'clean')
    assert.ok((rc.probes.v7.restored || []).length >= 1, 'V7 应从备份恢复到临时根（最新+随机旧）')
    assert.ok(rc.uncovered.some((u) => u.layer === 'backup_vectors' && /20261203-000003\.vectors\.bin/.test(u.file || '')), '无 idx 的 bin 备份应列 uncovered：' + JSON.stringify(rc.uncovered.filter((u) => u.layer === 'backup_vectors')))
    assert.equal(rc.uncovered.some((u) => /20261201-000001\.vectors\.bin/.test(u.file || '')), false, '已重建的 bin 备份不应再列 uncovered')
    assert.ok((rc.host_uncovered || []).some((u) => /sessions/.test(u.path || '')) && (rc.host_uncovered || []).some((u) => /回收站|VSS|云同步/.test(u.path || '')), '收据明确宿主层未覆盖声明')
    const body = { ...rc }; delete body.hmac
    assert.equal(rc.hmac.value, createHmac('sha256', KEY).update(JSON.stringify(body)).digest('hex'), 'receipt HMAC 可复算')
    const jp = join(home, '.dsh', 'consciousness-forget', mid, 'journal.jsonl')
    assertNoPlain(text(jp), 'journal')
    assert.ok(text(jp).includes('verified-clear'), 'journal 记 verified-clear')
    assert.equal(existsSync(join(home, '.dsh', 'consciousness-forget', mid, 'forget.lock')), false, '锁应释放')
    assert.ok(text(join(home, '.dsh', 'consciousness-forget-log.jsonl')).includes(mid), '收据日志追加')
    ok('全层清洗（data/raw/vectors+bin/SQLite VACUUM/备份/杂备/mirror/导出/HTML/旧根）：复扫全清 exit 0，收据无明文+HMAC')
  }

  // 5) 未清项（未知 SQLite 表藏正文）→ 复扫 V3/V4 命中 → exit 1（不冒充全清）
  {
    const home = mkdtempSync(join(tmpdir(), 'forget-exec-residual-')); homes.push(home)
    await buildNewRoot(home, { unknownTable: true })
    const r = runCli(['--home', home, '--id', '7', '--apply', '--manifest-id', 'fm-resid-1', '--confirm', 'FORGET fm-resid-1', '--json'], { env: { C2_FORGET_HMAC_KEY: KEY } })
    assert.equal(r.code, 1, '有未知表残留应 exit 1：' + r.stdout.slice(0, 500))
    const j = r.json
    assert.equal(j.applied, true)
    assert.equal(j.all_clear, false)
    assert.ok((j.verify.blocking || []).length > 0, '复扫应有阻断项：' + JSON.stringify(j.verify))
    assert.ok(j.cleaned.primary.uncovered.some((u) => u.layer === 'sqlite'), '未知表应列 uncovered')
    const rc = JSON.parse(text(join(home, '.dsh', 'consciousness-forget', 'fm-resid-1', 'receipt.json')))
    assert.equal(rc.verify.all_clear, false)
    assertNoPlain(text(join(home, '.dsh', 'consciousness-forget', 'fm-resid-1', 'receipt.json')), '残留收据')
    ok('未清项：未知 SQLite 表残留 → 列 uncovered、复扫阻断、exit 1（不冒充全清）')
  }

  // 6) 缺目标（不在 data）默认拒绝 exit 4；--allow-orphan 才允许
  {
    const home = mkdtempSync(join(tmpdir(), 'forget-exec-orphan-')); homes.push(home)
    await buildNewRoot(home)
    writeJson(join(home, '.dsh', 'consciousness', 'seas', 'main', 'data.json'), { points: [basePoint(8, '八号', '无关')], edges: [], relations: [] })
    const inv = inventory(home)
    const r = runCli(['--home', home, '--id', '7', '--apply', '--manifest-id', 'fm-orphan-1', '--confirm', 'FORGET fm-orphan-1', '--json'], { env: { C2_FORGET_HMAC_KEY: KEY } })
    assert.equal(r.code, 4, '目标缺失应拒绝 exit 4：' + r.stdout.slice(0, 300))
    sameInv(inv, inventory(home), '目标缺失拒绝零写')
    ok('目标不在 data.json：apply 拒绝 exit 4（可显式 --allow-orphan）')
  }

  // 7) manifest HMAC 被改 / 基线漂移 → exit 4
  {
    const home = mkdtempSync(join(tmpdir(), 'forget-exec-tamper-')); homes.push(home)
    await buildNewRoot(home)
    const dr = runCli(['--home', home, '--id', '7', '--emit-manifest', '--json'], { env: { C2_FORGET_HMAC_KEY: KEY } })
    assert.equal(dr.code, 0)
    const mpath = dr.json.plan_manifest.path; const mid = dr.json.manifestId
    const m = JSON.parse(text(mpath)); m.target.id = 8
    writeJson(mpath, m)
    const r = runCli(['--home', home, '--id', '7', '--apply', '--manifest', mpath, '--confirm', 'FORGET ' + mid, '--json'], { env: { C2_FORGET_HMAC_KEY: KEY } })
    assert.equal(r.code, 4, '被改的 manifest 应拒绝：' + r.stdout.slice(0, 300))
    assert.ok((r.json.blockers || []).some((b) => b.code === 'manifest-hmac-mismatch' || b.code === 'manifest-target-mismatch'))
    ok('manifest 被改：HMAC/目标校验拒绝 exit 4，零写')
  }

  // 8) V2 语义探针真能抓到残留：另一张卡（#9）保留目标标题/正文 → 检索/注入仍命中 → V2 hit、exit 1
  {
    const home = mkdtempSync(join(tmpdir(), 'forget-exec-v2hit-')); homes.push(home)
    await buildNewRoot(home)
    const dp = join(home, '.dsh', 'consciousness', 'seas', 'main', 'data.json')
    const d = JSON.parse(text(dp))
    d.points.push(basePoint(9, TITLE + ' 的副本', '另一张卡复述了：' + TEXT))
    writeJson(dp, d)
    const r = runCli(['--home', home, '--id', '7', '--apply', '--manifest-id', 'fm-v2hit-1', '--confirm', 'FORGET fm-v2hit-1', '--json'], { env: { C2_FORGET_HMAC_KEY: KEY } })
    assert.equal(r.code, 1, 'V2 命中应 exit 1：' + r.stdout.slice(0, 300))
    const j = r.json
    assert.equal(j.all_clear, false)
    assert.equal(j.verify.rows.find((x) => x.id === 'V2').status, 'hit', 'V2 探针应判 hit：' + JSON.stringify(j.verify.rows.find((x) => x.id === 'V2')))
    assert.ok(j.verify.blocking.includes('V2'), 'V2 应阻断：' + JSON.stringify(j.verify.blocking))
    assert.ok((j.probes.v2.probes || []).some((p) => p.hit), 'V2 探针里应有 hit 项')
    assertNoPlain(text(join(home, '.dsh', 'consciousness-forget', 'fm-v2hit-1', 'receipt.json')), 'V2 命中收据')
    ok('V2 语义探针：另一张卡保留目标标题/正文 → 检索/注入命中 → V2 hit、阻断、exit 1（不冒充全清）')
  }

  console.log(`\n全部通过：${passed} 项`)
}

let failed = false
try { await main() } catch (e) { failed = true; console.error('\n测试失败：', e && e.stack ? e.stack : e) } finally { for (const h of homes) { try { rmSync(h, { recursive: true, force: true }) } catch {} } }
process.exitCode = failed ? 1 : 0
