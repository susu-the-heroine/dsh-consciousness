#!/usr/bin/env node
/**
 * forget-audit 沙箱测试
 * =====================
 *
 * 运行：node tests/forget-audit.mjs
 *
 * 只碰临时 HOME（mkdtemp），不读不写真库、不碰 ~/.dsh。
 * 用最小样本覆盖：data 命中、备份命中（正式/海内杂备/向量）、raw 命中（evidenceRef 行 + 片段）、
 * 证据指针、SQLite 行/字节残留、向量、HTML/镜像/桌面导出、缺失/损坏/二进制/预算降级、--json、
 * 只用 id 的删后残留复查、零写入自检。
 */

import assert from 'node:assert/strict'
import { createHash, createHmac } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(HERE, '..')
const CLI = join(REPO, 'scripts', 'forget-audit.mjs')

// ---------------------------------------------------------------------------
// 样本常量
// ---------------------------------------------------------------------------

const TARGET_TITLE = '被删测试标题：薯片与阑尾炎'
// 59 字；前 16 字 / 中间 16 字 / 末尾 16 字都会被取成片段
const TARGET_TEXT = '这是给真删除盘点用的测试正文。阑尾炎连着打了八天吊针，洋葱圈又划伤了舌头，哮喘老毛病还在。记得把这张旧纸条收进盒子里。'
const TARGET_QUOTE = '阑尾炎连着打了八天吊针，洋葱圈又划伤了舌头'
const ARCHIVED_TITLE = '归档测试：窗台上的旧钥匙'
const ARCHIVED_TEXT = '归档正文只讲窗台上的旧钥匙，和七号完全无关。'
const RAW_DAY = '2026-12-01.jsonl'
const T_1201 = 1796100000000
const T_1201B = 1796100060000
const T_1201C = 1796100120000
const T_1130 = 1796000000000
const T_DEAD = 1796100000000

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

// ---------------------------------------------------------------------------
// 工具
// ---------------------------------------------------------------------------

function writeFile(p, data) {
  mkdirSync(dirname(p), { recursive: true })
  writeFileSync(p, data)
}

function writeJson(p, obj) {
  writeFile(p, JSON.stringify(obj, null, 2))
}

function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex')
}

function runCli(args, { env = {}, cwd = REPO } = {}) {
  const base = { ...process.env }
  delete base.C2_FORGET_HOME
  const r = spawnSync(process.execPath, [CLI, ...args], {
    cwd,
    env: { ...base, ...env },
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  return { code: r.status, stdout: r.stdout || '', stderr: r.stderr || '', error: r.error || null }
}

function runJson(args, expectCode = 0, opts = {}) {
  const r = runCli(args, opts)
  assert.equal(r.code, expectCode, `退出码应为 ${expectCode}，实际 ${r.code}；stderr=${r.stderr.slice(0, 400)}`)
  let j
  try { j = JSON.parse(r.stdout) } catch (e) {
    assert.fail('stdout 不是纯 JSON：' + e.message + '\n' + r.stdout.slice(0, 500))
  }
  return { ...r, json: j }
}

function inventory(root) {
  const out = new Map()
  const walk = (d) => {
    let ents = []
    try { ents = readdirSync(d, { withFileTypes: true }) } catch { return }
    for (const e of ents) {
      const fp = join(d, e.name)
      if (e.isDirectory()) walk(fp)
      else if (e.isFile()) out.set(relative(root, fp).replace(/\\/g, '/'), { size: statSync(fp).size, sha256: sha256(readFileSync(fp)) })
    }
  }
  walk(root)
  return out
}

function assertSameInventory(a, b, label) {
  assert.deepEqual([...a.keys()].sort(), [...b.keys()].sort(), label + '：文件清单变了')
  for (const k of a.keys()) assert.deepEqual(a.get(k), b.get(k), label + '：文件内容变了 ' + k)
}

function tmpAuditDirs() {
  try { return readdirSync(tmpdir()).filter((n) => n.startsWith('forget-audit-sqlite-')) } catch { return [] }
}

function statusOf(json, key) {
  return json.summary.layer_status.find((x) => x.key === key)
}

function assertReadonly(json, label) {
  assert.equal(json.readonly, true, label + '：readonly 标记')
  const rc = json.readonly_check
  assert.ok(rc, label + '：缺 readonly_check')
  assert.equal(rc.unchanged, true, label + '：只读自检应未变化（' + JSON.stringify(rc.changed) + JSON.stringify(rc.created) + JSON.stringify(rc.removed) + '）')
  assert.deepEqual(rc.changed, [], label + '：changed 应为空')
  assert.deepEqual(rc.created, [], label + '：created 应为空')
  assert.deepEqual(rc.removed, [], label + '：removed 应为空')
  assert.ok(rc.tracked_files >= 1, label + '：应至少跟踪到 1 个文件')
}

// ---------------------------------------------------------------------------
// 样本仓库
// ---------------------------------------------------------------------------

function targetPoint() {
  return {
    id: 7,
    title: TARGET_TITLE,
    titleFull: TARGET_TITLE,
    alias: '七号测试别名',
    text: TARGET_TEXT,
    kind: 'feeling',
    evidence: TARGET_TEXT,
    evidenceRef: { file: RAW_DAY, line: 2, quote: TARGET_QUOTE, backfill: true },
    dead: true,
    deadAt: T_DEAD,
    mergedFrom: [2],
    mergedInto: 8,
    born: T_DEAD - 10000,
    lastSeen: T_DEAD,
    entities: ['测试实体'],
    category: ['事件'],
  }
}

function basePoints({ withArchived = false } = {}) {
  const pts = [
    { id: 1, title: '无关一', text: '普通记忆，跟七号没有关系。', kind: 'fact', born: 1, evidenceRef: null },
    { id: 2, title: '被合并的旧点', text: '旧点正文，跟目标正文不重合。', kind: 'fact' },
    targetPoint(),
    { id: 8, title: '合并后的活点', text: '合并后的活点正文，讲窗台和钥匙，不含目标片段。', kind: 'fact', mergedFrom: [7] },
    { id: 9, title: '共用锚点', text: '另一个记忆，引用同一句原话，不抄目标正文。', kind: 'fact', evidenceRef: { file: RAW_DAY, line: 2, quote: TARGET_QUOTE, backfill: true } },
    { id: 10, title: '非标准指针', text: '只在 evidenceRef.pointId 里提了七号。', kind: 'fact', evidenceRef: { file: RAW_DAY, line: 3, quote: '另一句原话，不与目标重合', pointId: 7 } },
  ]
  if (withArchived) {
    pts.push({ id: 11, title: ARCHIVED_TITLE, text: ARCHIVED_TEXT, kind: 'fact', archived: true, archivedAt: T_DEAD + 1000, archiveReason: 'test-archive' })
  }
  return pts
}

const EDGES = [
  { a: 7, b: 8, w: 0.5, type: 'related' },
  { a: 9, b: 7, w: 0.4, type: 'temporal' },
  { a: 1, b: 2, w: 0.2, type: 'related' },
]
const RELATIONS = [
  { a: 7, b: 9, kind: 'same-entity', w: 0.5, why: '测试' },
  { a: 1, b: 2, kind: 'same-entity', w: 0.1, why: '无关' },
]

function dataObj({ withArchived = true, points } = {}) {
  return {
    points: points || basePoints({ withArchived }),
    edges: EDGES,
    relations: RELATIONS,
    stats: { points: 6, edges: 3 },
    schemaVersion: 2,
  }
}

function backupObj() {
  // 备份里只留 7/8/9/10：没有 1/2/11
  return {
    points: basePoints().filter((p) => [7, 8, 9, 10].includes(p.id)),
    edges: EDGES.filter((e) => [7, 8, 9].includes(e.a) && [7, 8, 9].includes(e.b)),
    relations: RELATIONS.filter((r) => [7, 9].includes(r.a)),
    stats: { points: 4, edges: 2 },
    schemaVersion: 2,
  }
}

function rawLinesForDay() {
  const l1 = { at: T_1201, who: 'user', text: '开场白，跟七号无关。', prev: '', hash: 'h1' }
  // 第二行：先以这段原话开头（quote startsWith），后面接完整正文（片段全中）；上一行与它之间留一个空物理行，验证「非空行」口径
  const l2 = { at: T_1201B, who: 'memory', text: TARGET_QUOTE + '，' + TARGET_TEXT, prev: 'h1', hash: 'h2' }
  const l3 = { at: T_1201C, who: 'user', text: TARGET_TITLE + ' 出现在这里', prev: 'h2', hash: 'h3' }
  return [l1, l2, l3].map((x) => JSON.stringify(x)).join('\n') + '\n'
}

function rawLineForPrevDay() {
  const l = { at: T_1130, who: 'memory', text: '另一天的原话片段：' + TARGET_TEXT.slice(43), prev: '', hash: 'p1' }
  return JSON.stringify(l) + '\n'
}

function htmlForTarget() {
  const data = { points: basePoints().filter((p) => [7, 8].includes(p.id)), edges: EDGES.slice(0, 2), relations: [] }
  return '<!doctype html><html><head><meta charset="utf-8"><title>识海</title></head><body><script>window.__SEA__ = ' + JSON.stringify(data) + ';</script></body></html>\n'
}

function buildFixture(home) {
  const dsh = join(home, '.dsh')
  const seasRoot = join(dsh, 'consciousness-seas')
  const seaDir = join(seasRoot, 'main')
  const rawDir = join(seaDir, 'raw')
  const mirrorDir = join(dsh, 'consciousness-mirror', 'main')
  const strayDir = join(dsh, 'consciousness-stray')
  const backupDir = join(dsh, 'consciousness-backups', 'main')
  const desktop = join(home, 'Desktop')
  const info = { home, dsh, seasRoot, seaDir, rawDir, mirrorDir, strayDir, backupDir, desktop }
  for (const d of [seaDir, rawDir, mirrorDir, strayDir, backupDir, desktop]) mkdirSync(d, { recursive: true })

  // 1) 主库
  writeJson(join(seaDir, 'data.json'), dataObj({ withArchived: true }))

  // 2) raw
  writeFile(join(rawDir, RAW_DAY), rawLinesForDay())
  writeFile(join(rawDir, '2026-11-30.jsonl'), rawLineForPrevDay())
  // raw 副本：.bak-echo 与海目录 raw-clean
  writeFile(join(rawDir, RAW_DAY + '.bak-echo-20261202-000000'), JSON.stringify({ at: T_1201B + 1, who: 'memory', text: '回放：' + TARGET_TEXT }) + '\n')
  writeFile(join(seaDir, 'raw-clean-2026-12-02.jsonl.999.bak'), JSON.stringify({ at: T_1201B + 2, who: 'memory', text: TARGET_TITLE }) + '\n')

  // 3) 备份目录：两份 data（一命中一未命中）、向量三件套、一个杂项
  writeJson(join(backupDir, '20261201-000001.json'), backupObj())
  writeJson(join(backupDir, '20261202-000002.json'), { points: [{ id: 8, title: '无关备份', text: '完全无关的正文，没有目标内容。', kind: 'fact' }], edges: [], relations: [] })
  writeFile(join(backupDir, '20261201-000001.vectors.json'), JSON.stringify({ 7: { m: 'test-model', at: T_1201, v: [0.1, 0.2] }, 8: { m: 'test-model', at: T_1201, v: [0.3, 0.4] } }))
  writeJson(join(backupDir, '20261201-000001.vectors.idx.json'), { v: 1, model: 'test-model', dim: 2, ids: { 7: { h: 'hh7', off: 0, len: 8 }, 8: { h: 'hh8', off: 8, len: 8 } } })
  writeFile(join(backupDir, '20261201-000001.vectors.bin'), Buffer.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]))
  writeFile(join(backupDir, 'notes.txt'), '非标准命名，不参与扫描\n')

  // 4) 海内杂备：一份正常命中、一份损坏但粗查命中、一份二进制；外加一个残留锁
  writeJson(join(seaDir, 'data.json.decay_2026-12-01T00-00-00.bak'), backupObj())
  writeFile(join(seaDir, 'data.json.bad-text'), '{"id":7, "points": [ 截断的 JSON，含片段 ' + TARGET_TEXT.slice(0, 16) + ' 和 ' + TARGET_TITLE)
  writeFile(join(seaDir, 'data.json.bad-binary'), Buffer.concat([Buffer.from([0x00, 0x01, 0x02]), Buffer.from(TARGET_TEXT), Buffer.from([0x00])]))
  writeFile(join(seaDir, '.lock-test-1'), 'lock marker')

  // 5) 海内向量
  writeFile(join(seaDir, 'vectors.json'), JSON.stringify({ 7: { m: 'test-model', at: T_1201, v: [0.1, 0.2] }, 8: { m: 'test-model', at: T_1201, v: [0.3, 0.4] } }))
  writeJson(join(seaDir, 'vectors.idx.json'), { v: 1, model: 'test-model', dim: 2, ids: { 7: { h: 'hh7', off: 0, len: 8 }, 8: { h: 'hh8', off: 8, len: 8 } } })
  writeFile(join(seaDir, 'vectors.bin'), Buffer.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]))
  writeJson(join(seaDir, 'vectors.queue.json'), { at: T_1201, ids: [7] })

  // 6) HTML / 镜像 / 桌面导出 / stray
  writeFile(join(seasRoot, '意识海_触屏版.html'), htmlForTarget())
  writeFile(join(desktop, '意识海.html'), htmlForTarget())
  writeFile(join(strayDir, '触屏版-2026-11-16.html'), htmlForTarget())
  writeFile(join(desktop, '无关页面.html'), '<html><body>' + TARGET_TEXT + '</body></html>\n') // 不在候选名单里，不应被扫
  writeFile(join(mirrorDir, `0007-${TARGET_TITLE}.md`), `# ${TARGET_TITLE}\n\n${TARGET_TEXT}\n`)
  writeFile(join(mirrorDir, '0008-无关.md'), '# 无关\n\n这篇 md 跟目标没有关系。\n')
  writeJson(join(mirrorDir, '_data.full.json'), dataObj({ withArchived: false }))
  writeFile(join(mirrorDir, '_edges.json'), JSON.stringify(EDGES))
  writeJson(join(desktop, '识海-main-2026-12-01.json'), { app: 'shihai-mobile', ver: 1, memories: basePoints().filter((p) => [7, 8, 9, 10].includes(p.id)).map((p) => ({ ...p, born: '2026-12-01' })) })
  info.desktopExport = join(desktop, '识海-main-2026-12-01.json')
  return info
}

async function makeDb(dbPath, { points = [], edges = [], deleteIds = [], wal = false } = {}) {
  const { DatabaseSync } = await import('node:sqlite')
  mkdirSync(dirname(dbPath), { recursive: true })
  const db = new DatabaseSync(dbPath)
  db.exec(`
    CREATE TABLE points (
      id INTEGER PRIMARY KEY, title TEXT, alias TEXT, text TEXT,
      kind TEXT, imp REAL, arousal REAL, polarity REAL,
      born INTEGER, strength REAL, layer TEXT, era TEXT,
      category TEXT, entities TEXT, open_flag INTEGER, rule_flag INTEGER,
      dead INTEGER, merged_into INTEGER, raw TEXT
    );
    CREATE TABLE edges (src INTEGER, dst INTEGER, sim REAL);
  `)
  if (wal) db.exec('PRAGMA journal_mode = WAL;')
  try { db.exec('PRAGMA secure_delete = OFF;') } catch {}
  const ins = db.prepare(`INSERT INTO points
    (id,title,alias,text,kind,imp,arousal,polarity,born,strength,layer,era,category,entities,open_flag,rule_flag,dead,merged_into,raw)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
  for (const p of points) {
    ins.run(Number(p.id), String(p.title || ''), String(p.alias || ''), String(p.text || ''), String(p.kind || ''),
      0, 0, 0, Number(p.born) || 0, 0, '', '', '', '', 0, 0,
      (p.dead === true || p.archived === true) ? 1 : 0, Number(p.mergedInto) || 0, JSON.stringify(p))
  }
  const insE = db.prepare('INSERT INTO edges (src,dst,sim) VALUES (?,?,?)')
  for (const e of edges) insE.run(Number(e.a != null ? e.a : e.from) || 0, Number(e.b != null ? e.b : e.to) || 0, Number(e.w) || 0)
  if (deleteIds.length) {
    const del = db.prepare('DELETE FROM points WHERE id = ?')
    for (const id of deleteIds) del.run(id)
  }
  db.close()
}

// ---------------------------------------------------------------------------
// 测试主体
// ---------------------------------------------------------------------------

let passed = 0
function ok(name) { passed++; console.log(`ok ${passed} - ${name}`) }

const homes = []
async function main() {
  const tmpBefore = tmpAuditDirs()

  // ===== 主场景：完整沙箱 =====
  const home = mkdtempSync(join(tmpdir(), 'shihai-forget-audit-'))
  homes.push(home)
  const F = buildFixture(home)
  await makeDb(join(F.seaDir, 'memory.db'), {
    points: basePoints().filter((p) => [7, 8, 9].includes(p.id)),
    edges: EDGES.filter((e) => [7, 8, 9].includes(e.a) && [7, 8, 9].includes(e.b)),
    wal: true,
  })
  const invBefore = inventory(home)

  // --- 1. 人话输出 ---
  {
    const r = runCli(['--home', home, '--id', '7'])
    assert.equal(r.code, 0, '人话模式退出码应为 0；stderr=' + r.stderr)
    assert.ok(!r.stdout.trimStart().startsWith('{'), '人话模式不应输出 JSON')
    for (const needle of ['forget-audit', '只读', TARGET_TITLE, 'data 备份', '命中 1 份', 'evidenceRef', 'SQLite memory.db', 'HTML/导出镜像', '只读自检', '通过：', '残留层', '扫描范围与限制']) {
      assert.ok(r.stdout.includes(needle), '人话输出缺少：' + needle + '\n---\n' + r.stdout.slice(0, 1200))
    }
    ok('人话摘要：关键层、命中、只读自检与限制都在')
  }

  // --- 2. --json 全量断言 ---
  {
    const r = runJson(['--home', home, '--id', '7', '--json'])
    const j = r.json
    assertReadonly(j, 'id=7 json')
    assert.equal(j.tool, 'forget-audit')
  assert.equal(j.version, '1.1.0')
    assert.equal(j.sea, 'main')
    assert.equal(j.id, 7)
    assert.equal(j.home, resolve(home))

    // 目标
    assert.equal(j.target.found, true)
    assert.equal(j.target.id, 7)
    assert.equal(j.target.title, TARGET_TITLE)
    assert.equal(j.target.kind, 'feeling')
    assert.equal(j.target.state.dead, true)
    assert.equal(j.target.state.archived, false)
    assert.equal(j.target.state.label, '沉底')
    assert.equal(j.target.text, TARGET_TEXT)
    assert.equal(j.target.textLength, TARGET_TEXT.length)
    assert.equal(j.target.copies.evidence.same_as_text, true)
    assert.equal(j.target.copies.quote.length, TARGET_QUOTE.length)
    assert.deepEqual(j.target.mergedFrom, [2])
    assert.equal(j.target.mergedInto, 8)
    assert.equal(j.target.evidenceRef.file, RAW_DAY)
    assert.equal(j.target.evidenceRef.line, 2)

    // 片段：≥3 条 12–20 字正文（文本级片段长度都在 12–20）+ 标题 + quote
    const textPats = j.patterns.filter((p) => p.kind === 'text')
    assert.ok(textPats.length >= 3, '应至少取 3 条正文片段')
    for (const p of textPats) assert.ok(p.length >= 12 && p.length <= 20, '正文片段长度应在 12–20：' + p.text)
    assert.ok(j.patterns.some((p) => p.kind === 'title' && p.text === TARGET_TITLE), '应有标题模式')
    assert.ok(j.patterns.some((p) => p.kind === 'quote'), '应有 quote 模式')

    // 主库
    const d = j.layers.data
    assert.equal(d.ok, true)
    assert.equal(d.target_found, true)
    assert.equal(d.points, 7)
    assert.equal(d.edges, 3)
    assert.equal(d.relations, 2)
    assert.equal(d.counts.dead, 1)
    assert.equal(d.counts.archived, 1)
    assert.equal(d.structure.max_id, 11)
    assert.equal(d.structure.target_is_max, false)
    assert.equal(d.structure.next_id_present, false)
    assert.match(d.sha256, /^[0-9a-f]{64}$/)

    // data 备份
    const bd = j.layers.backups.data
    assert.equal(bd.total_files, 2)
    assert.equal(bd.scanned_files, 2)
    assert.equal(bd.hits, 1)
    assert.equal(bd.id_hits, 1)
    assert.equal(bd.text_hits, 1)
    assert.equal(bd.unparsed, 0)
    assert.equal(bd.skipped_total, 0)
    assert.deepEqual(bd.hit_files, ['20261201-000001.json'])
    assert.equal(bd.samples.length, 1)
    assert.equal(bd.samples[0].file, '20261201-000001.json')
    assert.equal(bd.samples[0].id_hit, true)
    assert.equal(bd.samples[0].text_hit, true)
    assert.equal(bd.samples[0].target_state.dead, true)
    assert.equal(bd.samples[0].refs.edges, 2)
    assert.equal(bd.samples[0].refs.relations, 1)
    assert.equal(bd.samples[0].refs.mergedFrom, 1)
    assert.equal(bd.samples[0].refs.evidenceRefToId, 1)
    assert.equal(bd.samples[0].refs.evidenceRefSameAnchor, 1)
    assert.equal(bd.samples[0].refs.otherTextCopies, 1)

    // 备份杂项 + 向量备份
    const bo = j.layers.backups.other
    assert.equal(bo.count, 1)
    assert.deepEqual(bo.samples, ['notes.txt'])
    const bv = j.layers.backups.vectors
    assert.equal(bv.hit, true)
    assert.equal(bv.json.total, 1)
    assert.equal(bv.json.hits, 1)
    assert.equal(bv.idx.total, 1)
    assert.equal(bv.idx.hits, 1)
    assert.equal(bv.bin.total, 1)
    assert.equal(bv.bin.scanned, 0)
    assert.ok(bv.samples.some((s) => s.kind === 'vectors.json'))
    assert.ok(bv.samples.some((s) => s.kind === 'vectors.idx.json'))

    // 海内杂备：正常/粗查/二进制跳过 + 残留锁
    const bm = j.layers.backups.sea_misc
    assert.equal(bm.total_files, 3)
    assert.equal(bm.scanned_files, 2)
    assert.equal(bm.hits, 2)
    assert.equal(bm.id_hits, 2)
    assert.equal(bm.text_hits, 2)
    assert.equal(bm.unparsed, 1)
    assert.equal(bm.skipped_total, 1)
    assert.equal(bm.skipped[0].file, 'data.json.bad-binary')
    assert.equal(bm.skipped[0].reason, 'binary')
    assert.deepEqual(bm.hit_files, ['data.json.decay_2026-12-01T00-00-00.bak', 'data.json.bad-text'])
    assert.equal(bm.samples.find((s) => s.file === 'data.json.bad-text').coarse, true)
    assert.equal(bm.locks.count, 1)
    assert.deepEqual(bm.locks.samples, ['.lock-test-1'])

    // raw 主扫描
    const rw = j.layers.raw
    assert.equal(rw.files_total, 2)
    assert.equal(rw.files_scanned, 2)
    assert.equal(rw.skipped_total, 0)
    assert.equal(rw.snippet_search.scanned, true)
    assert.equal(rw.snippet_search.hit_lines, 3)
    assert.equal(rw.snippet_search.hit_files, 2)
    assert.equal(rw.snippet_search.unique_texts, 3)
    // evidenceRef 指向的文件优先扫，所以 12-01 排前；之后按文件名升序
    assert.deepEqual(rw.snippet_search.files_with_hits, [{ file: '2026-12-01.jsonl', hit_lines: 2 }, { file: '2026-11-30.jsonl', hit_lines: 1 }])
    assert.equal(rw.snippet_search.at_first, new Date(T_1130).toISOString())
    assert.equal(rw.snippet_search.at_last, new Date(T_1201C).toISOString())
    assert.equal(rw.snippet_search.samples.length, 3)
    assert.equal(rw.snippet_search.samples[0].file, '2026-12-01.jsonl')
    assert.equal(rw.snippet_search.samples[0].line, 2) // 非空行口径：物理第 3 行
    assert.equal(rw.snippet_search.samples[0].who, 'memory')
    assert.ok(rw.snippet_search.samples[0].matched.includes('text#1'))
    assert.equal(rw.snippet_search.samples[1].line, 3)
    assert.ok(rw.snippet_search.samples[1].matched.includes('title'))
    assert.equal(rw.snippet_search.samples[2].file, '2026-11-30.jsonl')
    assert.equal(rw.snippet_search.samples[2].line, 1)

    // evidenceRef 解析（非空行口径 + quote 命中）
    const er = rw.evidence_ref
    assert.equal(er.present, true)
    assert.equal(er.file, RAW_DAY)
    assert.equal(er.line, 2)
    assert.equal(er.resolved, true)
    assert.equal(er.who, 'memory')
    assert.equal(er.at_ms, T_1201B)
    assert.equal(er.quote_match, 'startsWith')
    assert.equal(er.lines_total, 3)
    for (const lab of ['text#1', 'text#2', 'text#3', 'quote#1']) assert.ok(er.line_matches_patterns.includes(lab), 'evidence 行应命中的片段：' + lab)

    // raw 副本
    const ra = rw.alt_backups
    assert.equal(ra.total_files, 2)
    assert.equal(ra.scanned_files, 2)
    assert.equal(ra.hit_lines, 2)
    assert.equal(ra.hit_files, 2)
    assert.equal(ra.skipped_total, 0)
    assert.ok(ra.files.some((f) => f.name.includes('.bak-echo-')))
    assert.ok(ra.files.some((f) => f.name.startsWith('raw-clean-')))

    // SQLite
    const sq = j.layers.sqlite
    assert.equal(sq.exists, true)
    assert.equal(sq.ok, true)
    assert.equal(sq.row_found, true)
    assert.equal(sq.row.id, 7)
    assert.equal(sq.row.dead, true)
    assert.equal(sq.row.archived, false)
    assert.equal(sq.row.text_matches_data, true)
    assert.equal(sq.row.text_len, TARGET_TEXT.length)
    assert.equal(String(sq.quick_check).toLowerCase(), 'ok')
    assert.equal(sq.snippet_matches.count, 2)
    assert.deepEqual(sq.snippet_matches.ids, [7, 9])
    assert.ok(sq.byte_scan.scanned)
    assert.equal(sq.byte_scan.complete, true)
    assert.ok(sq.byte_scan.total_hits > 0, 'DB 原始字节里应能找到正文片段（含空闲页/记录）')
    assert.ok(sq.byte_scan.id_pattern.count >= 1, 'DB 原始字节里应能找到 "id":7')
    assert.ok(sq.byte_scan.counts['text#1'] >= 1)
    assert.equal(sq.side_effects.temp_copy, true)
    assert.equal(sq.side_effects.temp_cleaned, true)
    assert.ok(sq.pragmas && Number(sq.pragmas.page_count) > 0)

    // 海内向量
    const v = j.layers.vectors
    assert.equal(v.hit, true)
    assert.equal(v.complete, true)
    assert.equal(v.files.vectors_json.has_id, true)
    assert.equal(v.files.vectors_json.keys, 2)
    assert.equal(v.files.vectors_idx.mapped, true)
    assert.equal(v.files.vectors_idx.entry.off, 0)
    assert.equal(v.files.vectors_idx.entry.len, 8)
    assert.equal(v.files.vectors_bin.exists, true)
    assert.equal(v.files.vectors_bin.mapped, true)
    assert.equal(v.files.vectors_bin.coarse.hits, 0)
    assert.equal(v.files.vectors_queue.exists, true)
    assert.equal(v.files.vectors_queue.has_id, true)
    assert.equal(v.files.sent_json.exists, false)
    for (const h of ['vectors.json', 'vectors.idx.json', 'vectors.bin（账本映射）', 'vectors.queue.json']) assert.ok(v.hits.includes(h), '向量命中应含：' + h)

    // HTML / 镜像 / 桌面导出
    const ex = j.layers.exports
    assert.equal(ex.hit, true)
    assert.equal(ex.complete, true)
    assert.equal(ex.files_total, 8) // 3 HTML + 2 md + _data.full + _edges + 1 桌面导出
    assert.equal(ex.files_scanned, 8)
    assert.equal(ex.files_hit, 7)
    assert.equal(ex.text_hit_files, 6)
    assert.equal(ex.title_hit_files, 6)
    assert.equal(ex.id_hit_files, 7)
    const htmlEntries = ex.html.entries
    assert.equal(htmlEntries.length, 3, '只扫候选 HTML；桌面 无关页面.html 不应进入')
    for (const label of ['touch_html', 'desktop_html', 'stray_html']) {
      const e = htmlEntries.find((x) => x.label === label)
      assert.ok(e, '缺 HTML 候选：' + label)
      assert.equal(e.hit, true, label + ' 应命中')
      assert.equal(e.title_hit, true)
      assert.equal(e.id_hit, true)
      assert.ok(e.matched_labels.includes('text#1'))
      assert.ok(e.text_hits >= 3)
    }
    assert.equal(ex.mirror.exists, true)
    assert.equal(ex.mirror.md_total, 2)
    assert.equal(ex.mirror.md_scanned, 2)
    assert.equal(ex.mirror.md_hit, 1)
    assert.equal(ex.mirror.hit_files[0], `0007-${TARGET_TITLE}.md`)
    assert.equal(ex.mirror.data_full.hit, true)
    assert.equal(ex.mirror.edges.hit, true)
    assert.equal(ex.mirror.edges.structural_refs.edge_matches, 2)
    assert.equal(ex.mirror.hit, true)
    assert.equal(ex.desktop_export.files_total, 1)
    assert.equal(ex.desktop_export.scanned, 1)
    assert.equal(ex.desktop_export.hit, 1)
    assert.equal(ex.desktop_export.hit_files[0], '识海-main-2026-12-01.json')

    // 其它引用
    const rf = j.layers.references
    assert.equal(rf.graph_readable, true)
    assert.equal(rf.edges.count, 2)
    assert.equal(rf.edges.inbound, 1)
    assert.equal(rf.edges.outbound, 1)
    assert.equal(rf.relations.count, 1)
    assert.deepEqual(rf.mergedFrom, { count: 1, ids: [8] })
    assert.deepEqual(rf.mergedInto, { count: 0, ids: [] })
    assert.equal(rf.conflictWith.count, 0)
    // 「其它记忆 evidenceRef 指向该 id」：非标准字段 1 条；同 raw 锚点 1 条
    assert.deepEqual(rf.evidenceRef_to_id.ids, [10])
    assert.equal(rf.evidenceRef_to_id.fields[0].field, 'pointId')
    assert.deepEqual(rf.evidenceRef_same_anchor.ids, [9])
    assert.deepEqual(rf.evidenceRef_same_anchor.anchor, { file: RAW_DAY, line: 2 })
    assert.deepEqual(rf.other_text_copies.ids, [9])
    assert.deepEqual(rf.unique_other_ids.ids, [8, 9, 10])

    // 汇总
    assert.equal(j.summary.target_found, true)
    assert.equal(j.summary.residue_count, 10)
    assert.deepEqual(j.summary.residue_layers, ['data', 'backup_data', 'backup_sea_misc', 'backup_vectors', 'raw', 'raw_alt', 'sqlite', 'vectors', 'exports', 'references'])
    assert.deepEqual(j.summary.clean_layers, [])
    assert.deepEqual(j.summary.unverified_layers, [])
    for (const item of j.summary.layer_status) assert.equal(item.status, 'hit', '完整样本里每层都应命中：' + item.key)
    assert.ok(j.summary.verdict.includes('不能称'))
    assert.ok(j.summary.next_step.includes('manifest'))

    // 限制与提示
    assert.ok(j.limits && j.limits.backup_data_max_files === 400)
    assert.ok(j.warnings.some((w) => w.includes('evidenceRef')))
    assert.ok(j.warnings.some((w) => w.includes('锁文件残留')))
    assert.ok(!j.warnings.some((w) => w.includes('只读自检发现')), '沙箱不应出现只读自检失败提示')
    ok('--json：data/备份/raw/证据指针/SQLite/向量/HTML引用 + 汇总全命中')
  }

  // --- 3. 归档目标：只命中主库，其余层应为干净（或未验证）---
  {
    const r = runJson(['--home', home, '--id', '11', '--json'])
    const j = r.json
    assertReadonly(j, 'id=11 json')
    assert.equal(j.target.found, true)
    assert.equal(j.target.state.archived, true)
    assert.equal(j.target.state.dead, false)
    assert.equal(j.target.state.label, '归档')
    assert.equal(j.layers.data.target_found, true)
    assert.equal(j.layers.data.structure.target_is_max, true)
    assert.ok(j.warnings.some((w) => w.includes('最大 id')), '目标为最大 id 且无 nextId 应提示复用风险')
    assert.deepEqual(j.summary.residue_layers, ['data'])
    assert.equal(j.summary.residue_count, 1)
    assert.equal(j.layers.backups.data.hits, 0)
    assert.equal(j.layers.backups.data.scanned_files, 2)
    assert.equal(statusOf(j, 'backup_data').status, 'clean')
    assert.equal(j.layers.raw.snippet_search.hit_lines, 0)
    assert.equal(j.layers.raw.evidence_ref.present, false)
    assert.equal(statusOf(j, 'raw').status, 'clean')
    assert.equal(j.layers.sqlite.row_found, false)
    assert.equal(j.layers.sqlite.snippet_matches.count, 0)
    assert.equal(j.layers.sqlite.byte_scan.total_with_id, 0)
    assert.equal(statusOf(j, 'sqlite').status, 'clean')
    assert.equal(j.layers.vectors.hit, false)
    assert.equal(statusOf(j, 'vectors').status, 'clean')
    assert.equal(j.layers.exports.hit, false)
    assert.equal(statusOf(j, 'exports').status, 'clean')
    assert.equal(j.layers.references.edges.count, 0)
    assert.equal(statusOf(j, 'references').status, 'clean')
    assert.equal(statusOf(j, 'backup_vectors').status, 'clean')
    // 海内杂备里有一份坏 JSON（粗查无命中），如实报 unknown
    assert.equal(statusOf(j, 'backup_sea_misc').status, 'unknown')
    ok('归档目标：主库命中、其它层判干净；坏 JSON 让杂备层如实标 unknown')
  }

  // --- 4. 目标不在 data.json：退出 1、仍能给出残留/未验证层 ---
  {
    const r = runJson(['--home', home, '--id', '999', '--json'], 1)
    const j = r.json
    assertReadonly(j, 'id=999 json')
    assert.equal(j.target.found, false)
    assert.equal(j.summary.target_found, false)
    assert.equal(j.layers.data.ok, true)
    assert.equal(j.layers.data.target_found, false)
    assert.equal(j.layers.data.structure.target_is_max, false)
    assert.deepEqual(j.summary.residue_layers, [])
    assert.equal(j.summary.residue_count, 0)
    assert.equal(statusOf(j, 'data').status, 'clean')
    assert.equal(statusOf(j, 'backup_data').status, 'clean')
    // 没有片段可用：raw / raw 副本 / 导出层不能假装干净
    assert.equal(j.layers.raw.snippet_search.hit_lines, 0)
    assert.equal(j.layers.raw.evidence_ref.present, false)
    assert.equal(j.layers.raw.snippet_search.scanned, false)
    assert.equal(statusOf(j, 'raw').status, 'unknown')
    assert.equal(statusOf(j, 'raw_alt').status, 'unknown')
    assert.equal(statusOf(j, 'exports').status, 'unknown')
    assert.ok(j.warnings.some((w) => w.includes('未找到 id=999')))
    ok('目标不在主库：退出 1，按 id 扫描并诚实标出无法文本验证的层')
  }

  // --- 5. 预算/超限降级 + 跳过开关 ---
  {
    const r = runJson([
      '--home', home, '--id', '7', '--json',
      '--max-backup-files', '0', '--max-sea-misc-files', '0',
      '--max-raw-mb', '0', '--max-raw-alt-mb', '0',
      '--max-vector-backup-mb', '0', '--max-html-mb', '0', '--max-mirror-mb', '0',
      '--sqlite-mode', 'off',
    ])
    const j = r.json
    assertReadonly(j, '预算降级')
    assert.equal(j.layers.backups.data.scanned_files, 0)
    assert.equal(j.layers.backups.data.skipped_total, 2)
    assert.equal(j.layers.backups.data.hits, 0)
    assert.equal(j.layers.backups.data.skipped[0].reason, 'file_budget')
    assert.equal(j.layers.backups.sea_misc.scanned_files, 0)
    assert.equal(j.layers.backups.sea_misc.skipped_total, 3)
    assert.equal(j.layers.raw.files_scanned, 0)
    assert.equal(j.layers.raw.skipped_total, 2)
    assert.equal(j.layers.raw.skipped[0].reason, 'byte_budget')
    assert.equal(j.layers.raw.alt_backups.scanned_files, 0)
    assert.equal(j.layers.raw.alt_backups.skipped_total, 2)
    assert.equal(j.layers.backups.vectors.idx.scanned, 0)
    assert.equal(j.layers.backups.vectors.json.scanned, 0)
    assert.equal(j.layers.sqlite.skipped, true)
    assert.equal(j.layers.sqlite.error, '--sqlite-mode off：跳过只读查询')
    assert.equal(j.layers.exports.hit, false)
    assert.equal(j.layers.exports.complete, false)
    assert.equal(statusOf(j, 'backup_data').status, 'unknown')
    assert.equal(statusOf(j, 'backup_sea_misc').status, 'unknown')
    assert.equal(statusOf(j, 'backup_vectors').status, 'unknown')
    // raw 文件预算为 0，但 evidenceRef 锚点仍解析成功 → raw 层仍有残留，报 hit；片段扫描本身是 0 行
    assert.equal(j.layers.raw.snippet_search.hit_lines, 0)
    assert.equal(j.layers.raw.evidence_ref.resolved, true)
    assert.equal(statusOf(j, 'raw').status, 'hit')
    assert.equal(statusOf(j, 'raw_alt').status, 'unknown')
    assert.equal(statusOf(j, 'sqlite').status, 'unknown')
    assert.equal(statusOf(j, 'exports').status, 'unknown')
    // data / vectors / references 不依赖被砍的预算
    assert.equal(statusOf(j, 'data').status, 'hit')
    assert.equal(statusOf(j, 'vectors').status, 'hit')
    assert.equal(statusOf(j, 'references').status, 'hit')
    assert.ok(j.summary.unverified_count >= 6)
    assert.ok(j.warnings.some((w) => w.includes('超预算')))
    assert.ok(j.warnings.some((w) => w.includes('raw 超预算')))
    ok('预算/超限降级：跳过原因、预算数、unknown 状态都如实报出')
  }
  {
    const r = runJson(['--home', home, '--id', '7', '--json', '--no-backups', '--no-raw'])
    const j = r.json
    assertReadonly(j, '跳过开关')
    assert.equal(j.layers.backups.skipped_layer, true)
    assert.equal(j.layers.raw.skipped_layer, true)
    assert.equal(j.layers.raw.evidence_ref.skipped, true)
    assert.equal(statusOf(j, 'backup_data').status, 'unknown')
    assert.equal(statusOf(j, 'raw').status, 'unknown')
    assert.equal(statusOf(j, 'data').status, 'hit')
    assert.equal(statusOf(j, 'sqlite').status, 'hit')
    assert.equal(statusOf(j, 'exports').status, 'hit')
    assert.equal(statusOf(j, 'vectors').status, 'hit')
    ok('--no-backups / --no-raw：跳过层标 unknown，其余层照常扫')
  }

  // --- 6. 默认 HOME 解析（不传 --home，只靠 USERPROFILE/HOME 环境变量）---
  {
    const r = runJson(['--id', '7', '--json'], 0, { env: { USERPROFILE: home, HOME: home } })
    const j = r.json
    assert.equal(j.home, resolve(home))
    assert.equal(j.target.found, true)
    assert.equal(j.layers.data.ok, true)
    assertReadonly(j, '默认 HOME')
    ok('默认数据根：不传 --home 时从 os.homedir()/环境变量落到沙箱')
  }

  // --- 7. 参数校验 ---
  {
    const cases = [
      [[], '缺 --id'],
      [['--id', 'abc'], '--id 非正整数'],
      [['--id', '0'], '--id 0'],
      [['--id', '7', '--sea', '../main'], '非法识海名'],
      [['--id', '7', '--wat'], '未知参数'],
      [['--id', '7', '--sqlite-mode', 'weird'], '非法 sqlite-mode'],
    ]
    for (const [args, why] of cases) {
      const r = runCli(args)
      assert.equal(r.code, 2, why + ' 应退出 2，实际 ' + r.code)
      assert.ok(r.stderr.length > 0, why + ' 应有 stderr 提示')
      assert.ok(!r.stdout.trim().startsWith('{'), why + ' 不应输出 JSON')
    }
    const h = runCli(['--help'])
    assert.equal(h.code, 0)
    assert.ok(h.stdout.includes('forget-audit') && h.stdout.includes('--id'))
    const v = runCli(['--version'])
    assert.equal(v.code, 0)
  assert.equal(v.stdout.trim(), '1.1.0')
    ok('参数校验：缺参/非法值/未知参数退出 2；--help/--version 正常')
  }

  // --- 8. 完整沙箱零写入 ---
  {
    const invAfter = inventory(home)
    assertSameInventory(invBefore, invAfter, '完整沙箱跑完所有命令后')
    ok('零写入：所有命令跑完后沙箱逐文件大小+sha256 未变、文件清单未变')
  }

  // ===== 场景 B：损坏 DB + 缺层降级 =====
  {
    const degHome = mkdtempSync(join(tmpdir(), 'shihai-forget-audit-degraded-'))
    homes.push(degHome)
    const seaDir = join(degHome, '.dsh', 'consciousness-seas', 'main')
    mkdirSync(seaDir, { recursive: true })
    writeJson(join(seaDir, 'data.json'), { points: basePoints({ withArchived: false }), edges: [], relations: [] })
    // 不是 SQLite，像加密/损坏文件；里面故意含目标正文片段，字节扫描仍能发现
    writeFile(join(seaDir, 'memory.db'), Buffer.concat([Buffer.from('ENCRYPTED-NOT-A-SQLITE-DB\n'), Buffer.from(TARGET_TEXT), Buffer.from([0x00])]))
    const invA = inventory(degHome)
    const r = runJson(['--home', degHome, '--id', '7', '--json'])
    const j = r.json
    assertReadonly(j, '损坏 DB 降级')
    assert.equal(j.target.found, true)
    assert.equal(j.layers.sqlite.exists, true)
    assert.equal(j.layers.sqlite.ok, false)
    assert.ok(j.layers.sqlite.error, '损坏 DB 应报 error')
    assert.equal(j.layers.sqlite.row_found, false)
    assert.ok(j.layers.sqlite.byte_scan.scanned)
    assert.ok(j.layers.sqlite.byte_scan.total_hits > 0, '损坏 DB 里的正文片段应被字节扫描发现')
    assert.equal(statusOf(j, 'sqlite').status, 'hit')
    assert.ok(j.warnings.some((w) => w.includes('SQLite')))
    // 缺文件层安全降级
    assert.equal(j.layers.backups.exists, false)
    assert.equal(j.layers.backups.data.total_files, 0)
    assert.equal(statusOf(j, 'backup_data').status, 'clean')
    assert.equal(j.layers.raw.exists, false)
    // 目标带 evidenceRef，但 raw 目录缺失 → 锚点无法解析，raw 层不能判干净
    assert.equal(j.layers.raw.evidence_ref.present, true)
    assert.equal(j.layers.raw.evidence_ref.resolved, false)
    assert.equal(j.layers.raw.evidence_ref.reason, 'file_missing')
    assert.equal(statusOf(j, 'raw').status, 'unknown')
    assert.ok(j.warnings.some((w) => w.includes('evidenceRef 指向的 raw 未能解析')))
    assert.equal(j.layers.vectors.files.vectors_json.exists, false)
    assert.equal(statusOf(j, 'vectors').status, 'clean')
    assert.equal(j.layers.exports.files_total, 0)
    assert.equal(statusOf(j, 'exports').status, 'clean')
    // 缺文件 + 不可读主库：也要有输出，不崩
    const missing = runJson(['--home', join(degHome, 'nope'), '--id', '7', '--json'], 1)
    assert.equal(missing.json.target.found, false)
    assert.equal(missing.json.layers.data.ok, false)
    assert.ok(missing.json.layers.data.error)
    assert.equal(statusOf(missing.json, 'data').status, 'unknown')
    assert.equal(statusOf(missing.json, 'sqlite').status, 'clean')
    assertSameInventory(invA, inventory(degHome), '损坏 DB 沙箱')
    ok('损坏/加密 DB + 缺层降级：不崩、字节扫描仍报残留、缺文件层标干净')
  }

  // ===== 场景 C：删行后的 SQLite 空闲页残留（只按 id 也能查到）=====
  {
    const resHome = mkdtempSync(join(tmpdir(), 'shihai-forget-audit-residue-'))
    homes.push(resHome)
    const seaDir = join(resHome, '.dsh', 'consciousness-seas', 'main')
    mkdirSync(seaDir, { recursive: true })
    // 主库已经没有 7（模拟 D1 清点后）；DB 里行也删了，但空闲页没擦
    writeJson(join(seaDir, 'data.json'), { points: [{ id: 8, title: '留下的点', text: '无关正文。', kind: 'fact' }], edges: [], relations: [] })
    await makeDb(join(seaDir, 'memory.db'), {
      points: basePoints().filter((p) => [7, 8].includes(p.id)),
      edges: [],
      deleteIds: [7],
      wal: false,
    })
    const invA = inventory(resHome)
    const r = runJson(['--home', resHome, '--id', '7', '--json'], 1)
    const j = r.json
    assertReadonly(j, '空闲页残留')
    assert.equal(j.target.found, false)
    assert.equal(j.layers.sqlite.row_found, false)
    assert.equal(j.layers.sqlite.snippet_matches.count, 0)
    assert.ok(j.layers.sqlite.byte_scan.id_pattern.count >= 1, '删行后 DB 字节里应还能找到 "id":7（空闲页）')
    assert.equal(j.layers.sqlite.byte_scan.total_hits, 0, '没有正文片段可用时只做 id 粗查')
    assert.equal(statusOf(j, 'sqlite').status, 'hit')
    assert.deepEqual(j.summary.residue_layers, ['sqlite'])
    assert.equal(j.summary.residue_count, 1)
    assert.ok(j.warnings.some((w) => w.includes('未找到 id=7')))
    assertSameInventory(invA, inventory(resHome), '空闲页残留沙箱')
    ok('删行后的 SQLite 残留：无正文片段也能靠 id 字面+字节扫描抓到')
  }

  // ===== 场景 D：数据库 WAL 侧车存在时 temp 模式不碰 -shm =====
  {
    // 在完整沙箱里再单独验证一次：给 memory.db 加非空 -wal/-shm 的只读读取最简单的方式
    // 是复制一份独立 DB 并保持一个连接开着（WAL 不 checkpoint），audit 走 temp 副本应能读到最新行。
    const walHome = mkdtempSync(join(tmpdir(), 'shihai-forget-audit-wal-'))
    homes.push(walHome)
    const seaDir = join(walHome, '.dsh', 'consciousness-seas', 'main')
    mkdirSync(seaDir, { recursive: true })
    writeJson(join(seaDir, 'data.json'), { points: basePoints({ withArchived: false }), edges: [], relations: [] })
    const { DatabaseSync } = await import('node:sqlite')
    const dbPath = join(seaDir, 'memory.db')
    const db = new DatabaseSync(dbPath)
    db.exec(`CREATE TABLE points (id INTEGER PRIMARY KEY, title TEXT, alias TEXT, text TEXT, kind TEXT, imp REAL, arousal REAL, polarity REAL, born INTEGER, strength REAL, layer TEXT, era TEXT, category TEXT, entities TEXT, open_flag INTEGER, rule_flag INTEGER, dead INTEGER, merged_into INTEGER, raw TEXT); CREATE TABLE edges (src INTEGER, dst INTEGER, sim REAL);`)
    db.exec('PRAGMA journal_mode = WAL;')
    const tp = targetPoint()
    db.prepare('INSERT INTO points (id,title,alias,text,kind,imp,arousal,polarity,born,strength,layer,era,category,entities,open_flag,rule_flag,dead,merged_into,raw) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(7, tp.title, '', tp.text, tp.kind, 0, 0, 0, 0, 0, '', '', '', '', 0, 0, 1, 0, JSON.stringify(tp))
    // 不 close：让 -wal 里保留这条记录，-shm 存在；audit 不应改动这两个文件
    const invA = inventory(walHome)
    const r = runJson(['--home', walHome, '--id', '7', '--json'])
    const j = r.json
    assert.equal(j.layers.sqlite.ok, true, 'WAL 副本应能只读查询：' + (j.layers.sqlite.error || ''))
    assert.equal(j.layers.sqlite.row_found, true, '应从 -wal 副本里读到 id=7')
    assert.equal(j.layers.sqlite.side_effects.temp_copy, true)
    assert.equal(j.layers.sqlite.side_effects.temp_cleaned, true)
    assert.equal(j.layers.sqlite.byte_scan.complete, true)
    assert.ok(j.layers.sqlite.byte_scan.total_hits > 0, 'WAL 文件里的正文片段应被字节扫描发现')
    assertReadonly(j, 'WAL 侧车')
    // 关连接前比对：确保 audit 没动过 -wal/-shm（关连接后 SQLite 自己会收掉这两个文件）
    assertSameInventory(invA, inventory(walHome), 'WAL 沙箱（audit 前后）')
    db.close()
    ok('WAL 侧车：temp 副本能读到未 checkpoint 的行；-wal/-shm 未被修改')
  }

  // ===== 场景 E：主库 data.json 加密/二进制损坏，仍能按 id 扫其它层 =====
  {
    const encHome = mkdtempSync(join(tmpdir(), 'shihai-forget-audit-encdata-'))
    homes.push(encHome)
    const seaDir = join(encHome, '.dsh', 'consciousness-seas', 'main')
    mkdirSync(seaDir, { recursive: true })
    writeFile(join(seaDir, 'data.json'), Buffer.concat([Buffer.from('ENCRYPTED-NOT-JSON\n'), Buffer.from(TARGET_TEXT), Buffer.from([0x00])]))
    writeJson(join(encHome, '.dsh', 'consciousness-backups', 'main', '20261201-000001.json'), backupObj())
    writeFile(join(seaDir, 'raw', RAW_DAY), rawLinesForDay())
    writeFile(join(seaDir, 'vectors.json'), JSON.stringify({ 7: { m: 'test-model', at: T_1201, v: [0.1, 0.2] } }))
    writeJson(join(seaDir, 'vectors.idx.json'), { v: 1, model: 'test-model', dim: 2, ids: { 7: { h: 'hh7', off: 0, len: 8 } } })
    writeFile(join(seaDir, 'vectors.bin'), Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]))
    writeFile(join(encHome, '.dsh', 'consciousness-seas', '意识海_触屏版.html'), htmlForTarget())
    await makeDb(join(seaDir, 'memory.db'), { points: basePoints().filter((p) => [7, 8].includes(p.id)), edges: [] })
    const invA = inventory(encHome)
    const r = runJson(['--home', encHome, '--id', '7', '--json'], 1)
    const j = r.json
    assertReadonly(j, '主库损坏')
    assert.equal(j.target.found, false)
    assert.equal(j.layers.data.ok, false)
    assert.ok(String(j.layers.data.error).includes('NUL') || String(j.layers.data.error).includes('加密'), '主库损坏原因应说明')
    assert.ok(j.warnings.some((w) => w.includes('data.json')))
    // 没有片段可用，但按 id 仍能发现：备份、SQLite 行、向量键、HTML 内嵌 id
    assert.equal(j.layers.backups.data.hits, 1)
    assert.equal(j.layers.backups.data.id_hits, 1)
    assert.equal(j.layers.backups.data.text_hits, 0)
    assert.equal(statusOf(j, 'backup_data').status, 'hit')
    assert.equal(j.layers.sqlite.row_found, true)
    assert.equal(statusOf(j, 'sqlite').status, 'hit')
    assert.equal(j.layers.vectors.hit, true)
    assert.equal(statusOf(j, 'vectors').status, 'hit')
    assert.equal(j.layers.exports.hit, true)
    assert.equal(statusOf(j, 'exports').status, 'hit')
    // 文本层无片段可查 / 引用层主库不可读 → 如实 unknown
    assert.equal(statusOf(j, 'raw').status, 'unknown')
    assert.equal(statusOf(j, 'references').status, 'unknown')
    assert.equal(statusOf(j, 'data').status, 'unknown')
    assert.ok(j.summary.residue_layers.includes('backup_data'))
    assert.ok(j.summary.residue_layers.includes('sqlite'))
    assert.ok(j.summary.residue_layers.includes('exports'))
    assertSameInventory(invA, inventory(encHome), '主库损坏沙箱')
    ok('主库加密/二进制损坏：不崩，回退到按 id 扫备份/SQLite/向量/HTML，文本层标 unknown')
  }

  // ===== 场景 F：新根（~/.dsh/consciousness/seas/<sea>）默认识别；旧根兼容 =====
  {
    const newHome = mkdtempSync(join(tmpdir(), 'shihai-forget-audit-newroot-'))
    homes.push(newHome)
    const newSea = join(newHome, '.dsh', 'consciousness', 'seas', 'main')
    mkdirSync(join(newSea, 'raw'), { recursive: true })
    mkdirSync(join(newHome, '.dsh', 'consciousness', 'backups', 'main'), { recursive: true })
    writeJson(join(newSea, 'data.json'), dataObj({ withArchived: true }))
    writeFile(join(newSea, 'raw', RAW_DAY), rawLinesForDay())
    writeJson(join(newHome, '.dsh', 'consciousness', 'backups', 'main', '20261201-000001.json'), backupObj())
    writeFile(join(newHome, '.dsh', 'consciousness', '意识海_触屏版.html'), htmlForTarget())
    const invA = inventory(join(newHome, '.dsh', 'consciousness'))
    const r = runJson(['--home', newHome, '--id', '7', '--json'], 0)
    const j = r.json
    assertReadonly(j, '新根')
    assert.equal(j.root_kind, 'new', '默认应认新根')
    assert.ok(j.seas_root.endsWith(join('consciousness', 'seas')), 'seas_root 指向新根 seas')
    assert.equal(j.target.found, true)
    assert.equal(j.layers.data.target_found, true)
    assert.equal(j.layers.backups.data.hits, 1, '新根 backups 默认扫描 <root>/backups')
    assert.ok(j.layers.raw.snippet_search.hit_lines >= 2, '新根 raw 应命中')
    assert.equal(j.layers.exports.hit, true, '新根 意识海_触屏版.html 应命中')
    assertSameInventory(invA, inventory(join(newHome, '.dsh', 'consciousness')), '新根沙箱')
    ok('新根默认识别：data/raw/backups/触屏版 HTML 全扫，只读自检 unchanged')

    // 旧根仍兼容：只有旧根时 auto → old；两套都在时 auto 优先新根，--root old 可显式查旧根
    const oldHome = mkdtempSync(join(tmpdir(), 'shihai-forget-audit-oldroot-'))
    homes.push(oldHome)
    buildFixture(oldHome)
    const rOld = runJson(['--home', oldHome, '--id', '7', '--json'], 0)
    assert.equal(rOld.json.root_kind, 'old', '只有旧根时 auto 应回落旧根')
    assert.equal(rOld.json.target.found, true)
    // 再放一个新根（只有 id=8）：auto → 新根（找不到 7）；--root old → 旧根（找到 7）
    const n2 = join(oldHome, '.dsh', 'consciousness', 'seas', 'main')
    mkdirSync(join(n2, 'raw'), { recursive: true })
    writeJson(join(n2, 'data.json'), { points: [{ id: 8, title: '新根里的八号', text: '无关正文。', kind: 'fact' }], edges: [], relations: [] })
    const rAuto = runJson(['--home', oldHome, '--id', '7', '--json'], 1)
    assert.equal(rAuto.json.root_kind, 'new', '新根存在时 auto 优先新根')
    assert.equal(rAuto.json.target.found, false)
    assert.equal(rAuto.json.layers.exports.hit, true, '旧根触屏版 HTML 仍会被 exports 层查到（legacy_touch_html）')
    assert.ok(rAuto.json.warnings.some((w) => w.includes('旧根也存在')), '旧根存在时如实警告未扫旧根')
    const rOverride = runJson(['--home', oldHome, '--id', '7', '--json', '--root', 'old'], 0)
    assert.equal(rOverride.json.root_kind, 'old')
    assert.equal(rOverride.json.target.found, true)
    ok('旧根兼容：新根优先 + --root old 可切；未扫的旧根有警告')
  }

  // ===== 场景 G：--emit-manifest（不落正文；文件 sha256/基线/HMAC；默认路径与 --manifest-out） =====
  {
    const mhHome = mkdtempSync(join(tmpdir(), 'shihai-forget-audit-manifest-'))
    homes.push(mhHome)
    const mhSea = join(mhHome, '.dsh', 'consciousness', 'seas', 'main')
    mkdirSync(join(mhSea, 'raw'), { recursive: true })
    writeJson(join(mhSea, 'data.json'), dataObj({ withArchived: true }))
    writeFile(join(mhSea, 'raw', RAW_DAY), rawLinesForDay())
    const dataPath = join(mhSea, 'data.json')
    const outPath = join(mhHome, 'forget-out', 'manifest.json')
    const r = runJson(['--home', mhHome, '--id', '7', '--emit-manifest', '--manifest-out', outPath, '--json'], 0, { env: { C2_FORGET_HMAC_KEY: 'test-hmac-key' } })
    const j = r.json
    assert.equal(j.manifest.path, outPath)
    assert.equal(j.manifest.hmac_key_source, 'env')
    assert.equal(existsSync(outPath), true)
    const raw = readFileSync(outPath, 'utf8')
    const m = JSON.parse(raw)
    for (const secret of [TARGET_TEXT, TARGET_TITLE, TARGET_QUOTE, TARGET_TEXT.slice(0, 12)]) {
      assert.equal(raw.includes(secret), false, 'manifest 不应含正文/标题/quote：' + secret.slice(0, 8))
    }
    assert.equal(m.kind, 'forget-manifest')
    assert.equal(m.target.id, 7)
    assert.equal(m.target.found_in_data, true)
    assert.equal(m.counts.data.sha256, sha256(readFileSync(dataPath)), '基线 data sha256 要对上')
    const df = m.files.find((f) => f.path.endsWith('.dsh/consciousness/seas/main/data.json'))
    assert.ok(df, 'files 应含 data.json')
    assert.equal(df.sha256, sha256(readFileSync(dataPath)), '文件 sha256 要对上')
    const rf = m.files.find((f) => f.path.endsWith('raw/' + RAW_DAY))
    assert.ok(rf && rf.sha256, 'raw 命中文件也应有 sha256')
    const lineNos = m.line_numbers.raw[RAW_DAY] || []
    assert.ok(lineNos.includes(2) && lineNos.includes(3), '行号（非空行口径）应含 2/3：' + JSON.stringify(lineNos))
    assert.equal(m.hmac.alg, 'hmac-sha256')
    assert.equal(m.hmac.value.length, 64)
    const body = { ...m }; delete body.hmac
    const want = createHmac('sha256', 'test-hmac-key').update(JSON.stringify(body)).digest('hex')
    assert.equal(m.hmac.value, want, 'HMAC 应对 manifest 全部字段（不含 hmac）可复算')
    ok('--emit-manifest：不落正文；目标/层计数/行号/文件 sha256/基线/HMAC 可复算')

    // 默认路径 + 自动生成 .hmac-key（env 置空）
    const r2 = runJson(['--home', mhHome, '--id', '7', '--emit-manifest', '--json'], 0, { env: { C2_FORGET_HMAC_KEY: '' } })
    const j2 = r2.json
    assert.ok(j2.manifest.path.includes(join('consciousness-forget', j2.manifest.manifestId, 'manifest.json')), '默认写 ~/.dsh/consciousness-forget/<manifestId>/manifest.json')
    const keyFile = join(mhHome, '.dsh', 'consciousness-forget', '.hmac-key')
    assert.equal(existsSync(keyFile), true, '无 env key 时应生成 .hmac-key')
    assert.equal(j2.manifest.hmac_key_source, 'generated')
    const m2 = JSON.parse(readFileSync(j2.manifest.path, 'utf8'))
    const key = readFileSync(keyFile, 'utf8').trim()
    const body2 = { ...m2 }; delete body2.hmac
    assert.equal(m2.hmac.value, createHmac('sha256', key).update(JSON.stringify(body2)).digest('hex'), 'key 文件可复算 HMAC')
    ok('manifest 默认路径 + 自动 key 文件：可离线复算 HMAC')
  }

  // ===== 场景 H：--patterns-file（删后 V3 文本复查）+ --verify（V1–V7 / 未覆盖 / 全清 exit 0） =====
  {
    const vHome = mkdtempSync(join(tmpdir(), 'shihai-forget-audit-verify-'))
    homes.push(vHome)
    const vSea = join(vHome, '.dsh', 'consciousness', 'seas', 'main')
    mkdirSync(join(vSea, 'raw'), { recursive: true })
    mkdirSync(join(vHome, '.dsh', 'consciousness', 'backups', 'main'), { recursive: true })
    mkdirSync(join(vHome, '.dsh', 'consciousness-mirror', 'main'), { recursive: true })
    const patFile = join(vHome, 'patterns.txt')
    writeFile(patFile, TARGET_TEXT.slice(0, 16) + '\n')
    // 删后：data.json 已无 7；raw 里仍留旧行 → V3 应 hit → 不全清、exit 1
    writeJson(join(vSea, 'data.json'), { points: [{ id: 8, title: '留下的点', text: '无关正文。', kind: 'fact' }], edges: [], relations: [] })
    writeFile(join(vSea, 'raw', RAW_DAY), rawLinesForDay())
    const r = runJson(['--home', vHome, '--id', '7', '--patterns-file', patFile, '--verify', '--json'], 1)
    const j = r.json
    assert.equal(j.root_kind, 'new')
    assert.equal(j.patterns_file.used, true)
    assert.equal(j.patterns_file.count, 1)
    assert.ok(j.patterns.some((p) => String(p.text).includes('redacted')), 'patterns-file 原文不在 JSON 回显')
    assert.ok(j.layers.raw.snippet_search.hit_lines >= 1, 'patterns-file 片段应命中 raw')
    assert.equal(j.verify.allClear, false)
    assert.ok(j.verify.blocking.includes('V3'), 'V3 应因 raw 残留阻断：' + JSON.stringify(j.verify.blocking))
    assert.equal(j.verify.rows.find((x) => x.id === 'V3').status, 'hit')
    assert.ok(j.verify.rows.find((x) => x.id === 'V2').status === 'missing', 'V2 语义探针如实标 missing')
    assert.ok(j.verify.uncovered.some((u) => u.id === 'V2' || u.id === 'V7'), '未覆盖清单列出 V2/V7')
    ok('--patterns-file + --verify：删后 raw 残留 → V3 hit、阻断、exit 1，未覆盖清单如实')

    // 干净删后：raw 无命中；V2/V7 未覆盖 → 不带 --allow-missing exit 1；带 --allow-missing exit 0
    writeFile(join(vSea, 'raw', RAW_DAY), JSON.stringify({ at: T_1201, who: 'user', text: '这条跟目标没关系。', prev: '', hash: 'x' }) + '\n')
    const r2 = runJson(['--home', vHome, '--id', '7', '--patterns-file', patFile, '--verify', '--json'], 1)
    assert.equal(r2.json.verify.allClear, false, 'V2/V7 未覆盖时不能算全清')
    assert.deepEqual(r2.json.verify.blocking.sort(), ['V2', 'V7'], '只有未覆盖项阻断：' + JSON.stringify(r2.json.verify.blocking))
    const r3 = runJson(['--home', vHome, '--id', '7', '--patterns-file', patFile, '--verify', '--allow-missing', '--json'], 0)
    const j3 = r3.json
    assert.equal(j3.verify.allClear, true, '无 hit/unknown + --allow-missing 放过 missing → 全清')
    assert.equal(j3.verify.exitCode, 0)
    assert.equal(j3.verify.rows.find((x) => x.id === 'V2').status, 'missing')
    assert.equal(j3.verify.rows.find((x) => x.id === 'V2').blocking, false)
    assert.ok(j3.verify.uncovered.length >= 3, '未覆盖清单仍如实列出（含宿主层）')
    assertReadonly(j3, 'V1–V7 干净')
    ok('--verify：无 hit 无 unknown + --allow-missing → exit 0；未覆盖清单仍列出')
  }

  // 临时副本不残留
  {
    const after = tmpAuditDirs()
    const leaked = after.filter((n) => !tmpBefore.includes(n))
    assert.deepEqual(leaked, [], '不应在系统临时目录留下 forget-audit-sqlite-* 目录')
    ok('临时目录：SQLite 临时副本已清理，无残留')
  }

  console.log(`\n全部通过：${passed} 项`)
}

let failed = false
try {
  await main()
} catch (e) {
  failed = true
  console.error('\n测试失败：', e && e.stack ? e.stack : e)
} finally {
  for (const h of homes) {
    try { rmSync(h, { recursive: true, force: true }) } catch {}
  }
}
process.exitCode = failed ? 1 : 0
