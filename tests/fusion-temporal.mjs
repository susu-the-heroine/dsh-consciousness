#!/usr/bin/env node
/**
 * E2 双时态 + 时间意图回归（2026-12-28）
 * --------------------------------------
 * 1) 解析 ≥40 条（复用 tests/temporal-cases.mjs；单独文件是 tests/temporal-parse.mjs）
 * 2) 区间重叠 / as-of / 旧值（cardTimeFit 单测）
 * 3) memory_search 接 timeScope：某日/之前/之后/现在/当时/上周/上个月/from-to/无解
 * 4) C2_TEMPORAL=0 关闭时间层（对照）
 * 5) 写入路径：factKey 自动关旧、显式 supersedes、annotate、memory_date
 * 6) 迁移脚本：dry-run 不写、apply 备份、幂等、不改旧文、rollback 逐字节还原
 * 7) 注入层：问句带时间意图时按 timeScope 筛池子并标旧
 * 全部在临时 HOME/root 里跑，不碰 live。
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { parseTemporal, cardTimeFit, resolveNow } from '../lib/temporal.js'
import { PARSE_CASES, NOW_FIXED } from './temporal-cases.mjs'
import { buildSyntheticPoints, D, OLD_IDS } from '../experiments/temporal/fixture.mjs'

const SELF = fileURLToPath(import.meta.url)
const WORK = resolve(dirname(SELF), '..')
const WORKER = join(WORK, 'tests', 'helpers', 'temporal-worker.mjs')
const MIGRATE = join(WORK, 'scripts', 'migrate-temporal.mjs')

function cleanEnv(extra = {}) {
  const env = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(DSH_|C2_|CONSERVATION_|CONSCIOUSNESS_|SHITAI_|FUSION_|FUSE_)/.test(k)) continue
    env[k] = v
  }
  return { ...env, ...extra }
}

function makeRoot(tag = 'temporal') {
  const base = mkdtempSync(join(tmpdir(), 'c2-' + tag + '-'))
  const home = join(base, 'home')
  const root = join(base, 'root')
  mkdirSync(join(home, 'tmp'), { recursive: true })
  mkdirSync(join(root, 'seas', 'temporal-eval'), { recursive: true })
  mkdirSync(join(root, 'seas', 'main'), { recursive: true })
  mkdirSync(join(root, 'identity'), { recursive: true })
  const pts = buildSyntheticPoints()
  for (const sea of ['temporal-eval', 'main']) {
    writeFileSync(join(root, 'seas', sea, 'data.json'), JSON.stringify({ points: pts, edges: [], stats: { points: pts.length, edges: 0 } }), 'utf8')
    writeFileSync(join(root, 'seas', sea, 'meta.json'), JSON.stringify({ name: sea, relationship: '并肩' }), 'utf8')
  }
  writeFileSync(join(root, 'identity', 'identity.json'), JSON.stringify({ version: 1, name: '评测', relationship: '并肩' }), 'utf8')
  return { base, home, root, pts }
}

function worker(mode, sandbox, extra = {}) {
  const env = cleanEnv({
    USERPROFILE: sandbox.home, HOME: sandbox.home, TMP: join(sandbox.home, 'tmp'), TEMP: join(sandbox.home, 'tmp'),
    CONSCIOUSNESS_HOME: sandbox.root,
    C2_NO_MONITOR: '1', C2_NO_WARM: '1', C2_NO_VECTOR_BACKFILL: '1', C2_NO_EMBED: '1', C2_NO_REFUSAL_LOG: '1',
    C2_KERNEL: 'off', C2_FUSION_PANEL: '0', DSH_AUTO_WRITE: '0', DSH_AUTO_EXTRACT: '0',
    DSH_SQLITE_MIRROR: '0', DSH_WRITER: 'js', C2_BACKUP_PRUNE: '0',
    C2_TEMPORAL_NOW: String(NOW_FIXED), FT_MODE: mode, FT_SEA: 'temporal-eval',
    ...extra,
  })
  const r = spawnSync(process.execPath, [WORKER], { cwd: WORK, env, encoding: 'utf8', timeout: 180000, windowsHide: true })
  if (r.status !== 0) throw new Error('worker(' + mode + ') 失败：' + String(r.stderr || r.stdout || '').slice(0, 1800))
  const line = String(r.stdout || '').trim().split(/\r?\n/).filter(Boolean).pop() || ''
  return JSON.parse(line)
}

function mig(sandbox, args) {
  const r = spawnSync(process.execPath, [MIGRATE, '--root', sandbox.root, ...args], { cwd: WORK, encoding: 'utf8', timeout: 120000, windowsHide: true })
  let json = null
  try { json = JSON.parse(String(r.stdout || '').trim()) } catch {}
  return { status: r.status, json, stdout: String(r.stdout || ''), stderr: String(r.stderr || '') }
}

test('E2 解析：' + PARSE_CASES.length + ' 条（≥40，含边界/歧义/无效日期/不触发）', () => {
  assert.ok(PARSE_CASES.length >= 40)
  const fails = []
  for (const c of PARSE_CASES) {
    const opts = { now: NOW_FIXED }
    if (c.anchor != null) opts.anchor = c.anchor
    if (c.prev != null) opts.prev = c.prev
    const s = parseTemporal(c.q, opts)
    if (c.k === 'none') { if (s.active) fails.push(c.q + ' 不该触发'); continue }
    if (!s.active) { fails.push(c.q + ' 没触发'); continue }
    if (s.kind !== c.k) fails.push(c.q + ' kind=' + s.kind + '≠' + c.k)
    if (c.rest !== undefined && s.rest !== c.rest) fails.push(c.q + ' rest=' + JSON.stringify(s.rest) + '≠' + JSON.stringify(c.rest))
    if (c.asOf !== undefined) {
      const got = s.asOf ? new Date(s.asOf).toLocaleString('sv-SE').slice(0, 16) : ''
      if (got !== c.asOf) fails.push(c.q + ' asOf=' + got + '≠' + c.asOf)
    }
  }
  assert.deepEqual(fails, [], fails.join('\n'))
})

test('E2 区间重叠 / as-of / 旧值：cardTimeFit 一条口径', () => {
  const pts = buildSyntheticPoints()
  const oldA = pts.find((p) => p.id === 9001)
  const newA = pts.find((p) => p.id === 9002)
  const repl = new Set(pts.filter((p) => p.supersededBy).map((p) => Number(p.supersededBy)))
  const ctx = { now: NOW_FIXED, replacementIds: repl }
  const fit = (p, q, extra = {}) => cardTimeFit(p, { ...parseTemporal(q, { now: NOW_FIXED }), ...extra }, ctx)

  // 某日：12-20 旧值有效、新值还没到；12-22 反过来
  assert.equal(fit(oldA, '12月20日他住哪').match, true)
  assert.equal(fit(oldA, '12月20日他住哪').old, true, '12-20 看旧卡应标旧')
  assert.equal(fit(newA, '12月20日他住哪').match, false, '12-20 新卡还没生效')
  assert.equal(fit(newA, '12月22日他住哪').match, true)
  assert.equal(fit(oldA, '12月22日他住哪').match, false, '12-22 旧卡已失效')
  // 现在：旧值不出，新值出
  assert.equal(fit(oldA, '现在他住哪').match, false)
  assert.equal(fit(newA, '现在他住哪').match, true)
  // 当时：两版都能出，旧卡标旧
  const pastOld = fit(oldA, '当时他住哪')
  assert.equal(pastOld.match, true)
  assert.equal(pastOld.old, true)
  assert.ok(pastOld.bonus > 0)
  // 区间：上周（12-21~12-27）新值在窗口末尾有效；上个月（11月）旧值有效
  assert.equal(fit(newA, '上周他住哪').match, true)
  assert.equal(fit(oldA, '上周他住哪').match, false)
  assert.equal(fit(oldA, '上个月他住哪').match, true)
  assert.equal(fit(newA, '上个月他住哪').match, false)
  // 之前 / 之后
  assert.equal(fit(oldA, '12月21日之前他住哪').match, true)
  assert.equal(fit(newA, '12月21日之前他住哪').match, false)
  assert.equal(fit(newA, '12月21日之后他住哪').match, true)
  assert.equal(fit(oldA, '12月21日之后他住哪').match, false)
  // 无解：2019 年两张都不在
  assert.equal(fit(oldA, '2019年他住在青石巷吗').match, false)
  assert.equal(fit(newA, '2019年他住在青石巷吗').match, false)
  // 时间估的纯经历卡：as-of 不硬卡（沿用旧引擎口径）；区间仍按窗口（避免大范围误放）
  const est = { id: 7701, title: '估时间的事', text: '估的', born: D(2026, 12, 10), bornEstimated: true }
  assert.equal(cardTimeFit(est, parseTemporal('2026年3月他做了什么', { now: NOW_FIXED }), ctx).match, false)
  assert.equal(cardTimeFit(est, parseTemporal('12月10日他做了什么', { now: NOW_FIXED }), ctx).match, true)
})

test('E2 memory_search：as-of / 前后 / 相对 / 当时旧值 / 现在 / 无解（开时间层）', () => {
  const sb = makeRoot('temporal-search')
  try {
    const on = worker('search', sb, { C2_TEMPORAL: '1' })
    const m = new Map(on.out.map((x) => [x.q, x]))
    for (const x of on.out) {
      if (x.expect == null) assert.equal(x.empty, true, '无解应返回空：' + x.q + '（实际 top1 #' + x.top1 + '；' + x.log.slice(0, 240) + '）')
      else assert.equal(x.top1, x.expect, x.q + ' top1 应 #' + x.expect + '，实际 #' + x.top1 + '（' + x.ids.join(',') + '）；ap=' + x.ap + '/' + x.apWhy + '；' + x.log.slice(0, 300))
    }
    assert.equal(m.get('当时他住哪').oldFlag, true, '当时：旧值要标旧')
    assert.equal(m.get('现在他住哪').oldFlag, false, '现在：不该把旧值端上来')
    assert.equal(m.get('上周他住哪').oldFlag, false, '上周窗口末尾是新值')
    assert.equal(m.get('上个月他住哪').oldFlag, true, '上个月：旧值应标旧')
    for (const t of on.argsTests) assert.equal(t.top1, t.expect, '显式时间参数 ' + t.label + ' 应 #' + t.expect + '，实际 #' + t.top1 + '；' + t.log.slice(0, 240))
  } finally { rmSync(sb.base, { recursive: true, force: true }) }
})

test('E2 对照：C2_TEMPORAL=0 关闭时间层（某日/旧值不按区间走）', () => {
  const sb = makeRoot('temporal-off')
  try {
    const on = worker('search', sb, { C2_TEMPORAL: '1' })
    const off = worker('search', sb, { C2_TEMPORAL: '0' })
    const onMap = new Map(on.out.map((x) => [x.q, x]))
    const offMap = new Map(off.out.map((x) => [x.q, x]))
    // 12-20 问旧住址：开时间层命中旧值；关掉后没有 as-of 过滤，旧卡被当前路径压住/排除
    assert.equal(onMap.get('12月20日他住哪').top1, 9001)
    assert.notEqual(offMap.get('12月20日他住哪').top1, 9001, '关掉时间层后不该还能按 12-20 命中旧住址')
    // 12-21 之前：开=旧；关=不按时间卡
    assert.equal(onMap.get('12月21日之前他住哪').top1, 9001)
    assert.notEqual(offMap.get('12月21日之前他住哪').top1, 9001, '关掉时间层后不该按「之前」命中旧值')
    // 显式 from/to 在关掉时也不生效：12-22 本该给新值 9002；关掉后按默认路径（旧卡未过滤，top1 是旧值）
    assert.equal(on.argsTests.find((x) => x.label === 'from/to=12-22').top1, 9002, '开时间层：from/to=12-22 应给新值')
    assert.notEqual(off.argsTests.find((x) => x.label === 'from/to=12-22').top1, 9002, 'C2_TEMPORAL=0 时 from/to 不该生效')
    // 普通/现状题在两种模式下都得出新值
    assert.equal(offMap.get('现在他住哪').top1, 9002, '关掉时间层，现在题仍应给新值（当前路径）')
    assert.equal(onMap.get('现在他住哪').top1, 9002)
  } finally { rmSync(sb.base, { recursive: true, force: true }) }
})

test('E2 写入路径：factKey 自动关旧 / 显式 supersedes / annotate / memory_date', () => {
  const sb = makeRoot('temporal-write')
  try {
    // 写测试专用海
    const sea = 'write'
    const t0 = D(2026, 1, 1)
    const base = { kind: 'fact', category: ['事实'], entities: [], strength: 30, polarity: 0, arousal: 3, era: 'dsh', tag: '〔实〕', evidenceRef: null, layer: 'experience', x: 0, y: 0, z: 0 }
    const points = [
      { ...base, id: 1, title: '他在济南', titleFull: '他在济南', text: '他住在济南。', born: t0, bornEstimated: false, learnedAt: t0, validFrom: t0, validUntil: null, factKey: 'he.city', entities: ['济南'] },
      { ...base, id: 2, title: '旧说法', titleFull: '旧说法', text: '旧说法原文 ABC。', born: t0, bornEstimated: false, learnedAt: t0, validFrom: t0, validUntil: null },
      { ...base, id: 3, title: '待批注', titleFull: '待批注', text: '批注前原文。', born: t0, bornEstimated: false },
    ]
    mkdirSync(join(sb.root, 'seas', sea), { recursive: true })
    writeFileSync(join(sb.root, 'seas', sea, 'data.json'), JSON.stringify({ points, edges: [], stats: { points: 3, edges: 0 } }), 'utf8')
    writeFileSync(join(sb.root, 'seas', sea, 'meta.json'), JSON.stringify({ name: 'write', relationship: '并肩' }), 'utf8')
    const w = worker('write', sb, { FT_SEA: sea, C2_TEMPORAL: '1' })
    assert.equal(w.ok, true)
    assert.ok(w.ids.newFactKey > 3 && w.ids.newSupersede > 3, '新卡 id 不对：' + JSON.stringify(w.ids))
    assert.equal(w.recordedAt, w.learnedAt, 'recordedAt 应等于 learnedAt')
  } finally { rmSync(sb.base, { recursive: true, force: true }) }
})

test('E2 迁移脚本：dry-run / apply / 幂等 / 备份 / 不改旧文 / rollback 逐字节还原', () => {
  const base = mkdtempSync(join(tmpdir(), 'c2-mig-'))
  try {
    const root = join(base, 'root')
    const sea = 'mig'
    mkdirSync(join(root, 'seas', sea), { recursive: true })
    const origPoints = [
      { id: 1, title: '有 born 无 validFrom', text: '旧文一，不许改。', born: D(2026, 3, 1), bornEstimated: true },
      { id: 2, title: '没 born', text: '既没 born 也没 validFrom。' },
      { id: 3, title: '有 learnedAt', text: '有记于时间。', born: D(2026, 4, 1), learnedAt: D(2026, 4, 2) },
      { id: 4, title: '已迁移', text: '已有 validFrom/recordedAt。', born: D(2026, 5, 1), validFrom: D(2026, 5, 1), recordedAt: D(2026, 5, 1) },
    ]
    const origRaw = JSON.stringify({ version: 1, points: origPoints, edges: [], stats: { points: 4, edges: 0 } }, null, 1) + '\n'
    const dataPath = join(root, 'seas', sea, 'data.json')
    writeFileSync(dataPath, origRaw, 'utf8')
    const sandbox = { root }

    // dry-run：只报数、不写盘、不建备份
    const dry = mig(sandbox, ['--sea', sea, '--json'])
    assert.equal(dry.status, 0, dry.stderr)
    assert.equal(dry.json.action, 'dry-run')
    assert.equal(dry.json.totals.changed, 3, 'dry-run 应看到 3 条要改')
    assert.equal(dry.json.totals.filledValidFrom, 2, '两条有 born 的补 validFrom')
    assert.equal(dry.json.totals.missingBorn, 1, '没 born 的标缺省')
    assert.equal(dry.json.totals.filledRecordedAt, 1, '有 learnedAt 的补 recordedAt')
    assert.equal(readFileSync(dataPath, 'utf8'), origRaw, 'dry-run 不该写盘')

    // apply：备份 + 落盘
    const ap = mig(sandbox, ['--sea', sea, '--apply', '--json'])
    assert.equal(ap.status, 0, ap.stderr)
    assert.equal(ap.json.totals.changed, 3)
    assert.equal(ap.json.totals.textChanged, 0, '迁移改了旧文')
    assert.ok(ap.json.backupDir && existsSync(join(ap.json.backupDir, 'manifest.json')), '没建备份 manifest')
    const after1 = JSON.parse(readFileSync(dataPath, 'utf8'))
    const p = (id) => after1.points.find((x) => x.id === id)
    assert.equal(p(1).validFrom, D(2026, 3, 1))
    assert.equal(p(1).validFromEstimated, true, 'born 是估的，validFrom 也要标估')
    assert.equal(p(1).validFromMissing, undefined)
    assert.equal(p(2).validFromMissing, true, '没 born 要标缺省，不瞎编')
    assert.equal(p(2).recordedAtMissing, true)
    assert.equal(p(3).validFrom, D(2026, 4, 1))
    assert.equal(p(3).recordedAt, D(2026, 4, 2))
    assert.equal(p(4).temporalMigratedAt, undefined, '已齐的卡不该被打标')
    for (const id of [1, 2, 3, 4]) {
      assert.equal(p(id).title, origPoints.find((x) => x.id === id).title, '标题被改了')
      assert.equal(p(id).text, origPoints.find((x) => x.id === id).text, '正文被改了')
    }
    // 幂等：再 apply 一次改动 0、不新建备份
    const ap2 = mig(sandbox, ['--sea', sea, '--apply', '--json'])
    assert.equal(ap2.status, 0, ap2.stderr)
    assert.equal(ap2.json.totals.changed, 0, '第二次 apply 应幂等')
    assert.equal(ap2.json.backupDir, '', '幂等时不该再建备份')
    assert.deepEqual(JSON.parse(readFileSync(dataPath, 'utf8')), after1, '第二次 apply 改了内容')

    // rollback latest：逐字节还原到迁移前
    const rb = mig(sandbox, ['--rollback', 'latest', '--json'])
    assert.equal(rb.status, 0, rb.stderr)
    assert.equal(rb.json.ok, true)
    assert.equal(readFileSync(dataPath, 'utf8'), origRaw, 'rollback 没还原回迁移前的字节')

    // 海筛选：指定不存在的海 → 警告、不改任何东西
    const miss = mig(sandbox, ['--sea', '不存在', '--json'])
    assert.equal(miss.status, 0)
    assert.ok((miss.json.missingSeas || []).includes('不存在'))
  } finally { rmSync(base, { recursive: true, force: true }) }
})

test('E2 注入层：问句带时间意图时传 timeScope、池子按区间筛、旧值标旧', () => {
  const sb = makeRoot('temporal-inject')
  try {
    const on = worker('inject', sb, { C2_TEMPORAL: '1' })
    const nowOut = on.out['现在他住哪']
    const pastOut = on.out['当时他住哪']
    const weekOut = on.out['上周他住哪']
    const beforeOut = on.out['12月20日之前他住哪']
    assert.match(nowOut, /【时间口径】/, '现在：注入里没有时间口径')
    assert.match(nowOut, /北岸公寓/, '现在：新值应进注入')
    assert.doesNotMatch(nowOut, /青石巷 7 号/, '现在：旧值不该进注入')
    assert.match(weekOut, /北岸公寓/, '上周：新值应进注入')
    assert.match(pastOut, /【时间口径】/, '当时：注入里没有时间口径')
    assert.match(pastOut, /青石巷/, '当时：旧值应能进注入')
    assert.match(beforeOut, /青石巷/, '12-20 之前：旧值应能进注入')
    assert.doesNotMatch(beforeOut, /北岸公寓/, '12-20 之前：新值还没生效，不该进注入')

    const off = worker('inject', sb, { C2_TEMPORAL: '0' })
    assert.doesNotMatch(off.out['现在他住哪'], /【时间口径】/, '关掉时间层后不该有【时间口径】')
  } finally { rmSync(sb.base, { recursive: true, force: true }) }
})
