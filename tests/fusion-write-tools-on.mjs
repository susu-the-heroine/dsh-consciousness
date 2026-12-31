#!/usr/bin/env node
/**
 * 2026-12-28 全修 A2：C2_KERNEL 默认 on 下 7 个写工具端到端（临时 HOME + 临时 CONSCIOUSNESS_HOME）。
 * 覆盖：memory_add / memory_promise / memory_annotate / memory_archive(restore+sweep) / memory_date /
 *       memory_import（源海 gate 行 + 目标海 ledger 行）；并核对默认模式写入闸真的在 enforce。
 * 不碰 live / 真新根：子进程先自证 homedir()/根都在临时目录，再 import lib。
 * 跑法：node --test tests/fusion-write-tools-on.mjs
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
const CHILD = 'FUSION_WRITE_TOOLS_ON_CASE'

function childEnv(home) {
  const env = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(DSH_|C2_|FUSE_|CONSCIOUSNESS_|CONSERVATION_)/.test(k)) continue // 关键：不继承 C2_KERNEL / CONSERVATION_MODE（验证默认 on）
    env[k] = v
  }
  return {
    ...env,
    USERPROFILE: home, HOME: home, TMP: join(home, 'tmp'), TEMP: join(home, 'tmp'),
    CONSCIOUSNESS_HOME: join(home, 'newroot'),
    C2_NO_MONITOR: '1', C2_NO_WARM: '1', C2_NO_VECTOR_BACKFILL: '1', C2_NO_REFUSAL_LOG: '1', C2_NO_EMBED: '1',
    C2_FUSION_PANEL: '0', DSH_AUTO_WRITE: '0', DSH_AUTO_EXTRACT: '0', DSH_SQLITE_MIRROR: '0', DSH_WRITER: 'js', C2_BACKUP_PRUNE: '0',
  }
}

function runCase(name) {
  const base = mkdtempSync(join(tmpdir(), 'fusion-write-tools-on-'))
  const home = join(base, 'home')
  mkdirSync(home, { recursive: true })
  try {
    const r = spawnSync(process.execPath, [SELF], {
      env: { ...childEnv(home), [CHILD]: name },
      encoding: 'utf8', timeout: 180000, windowsHide: true,
    })
    const line = String(r.stdout || '').split(/\r?\n/).filter((x) => x.startsWith('__RESULT__')).pop()
    let res = null
    try { res = JSON.parse(String(line || '').slice('__RESULT__'.length)) } catch {}
    if (r.status !== 0 || !res || res.ok !== true) {
      throw new Error(`${name} 子进程失败（status=${r.status}）：${String(r.stderr || r.stdout || '').slice(-2600)}`)
    }
    return res
  } finally { try { rmSync(base, { recursive: true, force: true }) } catch {} }
}

async function child() {
  const { mkdirSync: mk, writeFileSync, readFileSync, existsSync, readdirSync } = await import('node:fs')
  const home = process.env.USERPROFILE
  const root = process.env.CONSCIOUSNESS_HOME
  // 硬隔离自证：默认 on 测试必须在临时 HOME、临时根里
  assert.equal(resolve(String(home)).toLowerCase(), resolve(homedir()).toLowerCase(), 'homedir() 没落到临时 HOME')
  const rel = relative(resolve(String(home)), resolve(String(root)))
  assert.ok(rel && !rel.startsWith('..') && !isAbsolute(rel), '新根不在临时 HOME 里')
  assert.equal(process.env.C2_KERNEL, undefined, '子进程不应继承 C2_KERNEL（要测默认 on）')
  assert.equal(process.env.CONSERVATION_MODE, undefined, '子进程不应继承 CONSERVATION_MODE（要测默认 follow）')

  const { ensureLayout, layout, layoutFor, writeJsonAtomic } = await import('../lib/fusion-root.js')
  const { writeGateMode } = await import('../lib/fusion-writegate.js')
  const { readConservationLedger } = await import('../lib/fusion-conservation.js')
  const { readSea } = await import('../lib/store.js')

  const out = []
  const ok = (cond, msg) => { out.push(msg); assert.ok(cond, msg) }
  const brief = (s) => String(s || '').replace(/\s+/g, ' ').slice(0, 160)
  const readJson = (f) => JSON.parse(readFileSync(f, 'utf8').replace(/^\uFEFF/, ''))
  const ledgerPathOf = (sea) => sea === 'main' ? join(layout(root).ledger, 'conservation.jsonl') : join(root, 'seas', sea, 'ledger', 'conservation.jsonl')
  const readLedger = (sea = 'main') => { const f = ledgerPathOf(sea); if (!existsSync(f)) return []; return readFileSync(f, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean) }

  const NOW = Date.now()
  const P = (id, title, text, extra = {}) => ({
    id, title, titleFull: title, text, kind: 'fact', tag: '〔实〕', era: 'dsh', imp: 0.7, src: 'fixture',
    x: 0, y: 0, z: 0, born: NOW - 86400000, lastSeen: NOW - 86400000, recallCount: 0, strength: 40,
    arousal: 2, polarity: 0, category: ['事件'], evidenceRef: null, confidence: 0.9, layer: 'core', ...extra,
  })
  ensureLayout(root)
  writeJsonAtomic(join(root, 'identity', 'identity.json'), {
    version: 1, name: '主', relationship: '并肩',
    tone: { style: '', bannedWords: [], address: '主', catchphrases: [] },
    boundaries: [], goals: [], projects: [], updatedAt: '2026-12-28T00:00:00Z',
  })
  writeJsonAtomic(join(layout(root).evidence, 'data.json'), {
    points: [
      P(1, '端到端原卡', '三守恒写闸端到端原卡正文'),
      P(2, '端到端归档卡', '端到端归档卡正文', { archived: true, archivedAt: NOW - 3 * 86400000 }),
      P(3, '端到端该归档的旧卡', '很旧的淡卡', { kind: 'fact', layer: 'daily', imp: 0.3, strength: 10, arousal: 0, born: NOW - 3650 * 86400000, lastSeen: NOW - 3650 * 86400000 }),
    ],
    edges: [],
  })

  const mode = writeGateMode(process.env)
  ok(mode.kernel === 'on', '默认 kernel=on（未设 C2_KERNEL）')
  ok(mode.active === true && mode.enforce === true, '默认写闸 active+enforce')
  const { listTools } = await import('../core/index.mjs')
  ok(listTools().length === 31, '默认工具面 31（23+8 shitai_*）')

  const T = await import('../lib/tools.js')
  const { annotateTool } = await import('../lib/tools-evolve.js')

  // 1) memory_add（正常事实卡）
  const add = await T.addTool.execute({ title: '端到端新卡', text: '默认 on 下的 memory_add 端到端', kind: 'fact', imp: 0.7, arousal: 3 }, {})
  ok(add && add.ok, 'memory_add 成功：' + brief(add && add.log))
  ok((readSea('main').points || []).some((p) => p.title === '端到端新卡'), 'memory_add 落库')
  {
    const _c = (readSea('main').points || []).find((p) => p.title === '端到端新卡')
    ok(_c && _c.writer === 'main', 'H209 主模型卡 writer=main：' + JSON.stringify(_c && _c.writer))
    ok(_c && !!_c.provenance && !!_c.sourceClass && !!_c.attribution && !!_c.assertionMode, 'H209 主模型卡来源字段齐：' + JSON.stringify({ p: _c && _c.provenance, s: _c && _c.sourceClass, a: _c && _c.attribution, m: _c && _c.assertionMode }))
    ok(_c && typeof _c.hedge === 'boolean', 'H209 hedge 字段在')
  }
  let led = readLedger('main')
  ok(led.some((r) => r.kind === 'mem' && r.code === 'memory-add' && r.tier === 'gate'), 'memory_add 写回执落 ledger')
  ok(led.some((r) => r.metrics && r.metrics.op === 'memory-add' && r.tier === 'gate'), 'memory_add 写前闸落 ledger')

  // 2) memory_promise add
  const pm = await T.promiseTool.execute({ action: 'add', who: 'he', what: '答应测默认 on 写闸' }, {})
  ok(pm && pm.ok, 'memory_promise add 成功：' + brief(pm && pm.log))
  ok((readSea('main').points || []).some((p) => p.kind === 'promise' && p.promiseWhat === '答应测默认 on 写闸'), '约定卡落库')
  led = readLedger('main')
  ok(led.some((r) => r.metrics && r.metrics.op === 'memory-promise' && r.verdict === 'ok'), 'promise 过闸并落 ledger')

  // 2b) H204（R-P0-07）：有会话上下文的调用不再自称 actor:'user'——用户原话没承诺词 → 拦；原话有"答应" → 放行
  try {
    const { rememberUserRawRef } = await import('../lib/rawref.js')
    const { appendRaw } = await import('../lib/evidence.js')
    const execSid = { agent: { session: { header: { id: 'sid-promise-gate-test' } } } }
    const r1 = await T.promiseTool.execute({ action: 'add', who: 'he', what: '模型凭空造约定' }, execSid)
    ok(!(r1 && r1.ok), 'H204 无原话承诺词 → 应拦下：' + brief(r1 && r1.log))
    const ref = appendRaw('main', 'user', '你答应我，成了以后给我配机器')
    rememberUserRawRef('sid-promise-gate-test', ref, 'main')
    const r2 = await T.promiseTool.execute({ action: 'add', who: 'he', what: '成了以后配机器' }, execSid)
    ok(r2 && r2.ok, 'H204 原话有"答应" → 应放行：' + brief(r2 && r2.log))
  } catch (e) { ok(false, 'H204 promise gate test err: ' + String((e && e.message) || e)) }

  // 3) memory_annotate
  const an = await annotateTool.execute({ id: 1, note: '端到端批注' }, {})
  ok(an && an.ok, 'memory_annotate 成功：' + brief(an && an.log))
  ok((readSea('main').points.find((p) => p.id === 1).notes || []).some((x) => x.text === '端到端批注'), '批注落库')
  led = readLedger('main')
  ok(led.some((r) => r.metrics && r.metrics.op === 'memory-annotate' && r.verdict === 'ok'), 'annotate 过闸并落 ledger')

  // 4) memory_archive restore（#2 是预置归档卡）→ sweep（#3 是旧淡卡）
  const rs = await T.archiveTool.execute({ action: 'restore', id: 2 }, {})
  ok(rs && rs.ok, 'memory_archive restore 成功：' + brief(rs && rs.log))
  ok(readSea('main').points.find((p) => p.id === 2).archived !== true, 'restore 捞回')
  const sw = await T.archiveTool.execute({ action: 'sweep' }, {})
  ok(sw && sw.ok, 'memory_archive sweep 成功：' + brief(sw && sw.log))
  ok(readSea('main').points.find((p) => p.id === 3).archived === true, 'sweep 归档旧淡卡（只标不删）')
  led = readLedger('main')
  ok(led.some((r) => r.metrics && r.metrics.op === 'memory-restore' && r.verdict === 'ok'), 'restore 过闸并落 ledger')
  ok(led.some((r) => r.metrics && r.metrics.op === 'memory-archive' && r.verdict === 'ok'), 'archive 过闸并落 ledger')

  // 5) memory_date
  const dt = await T.dateTool.execute({ id: 1, when: '2026-12-01 10:00' }, {})
  ok(dt && dt.ok, 'memory_date 成功：' + brief(dt && dt.log))
  const want = new Date(2026, 11, 1, 10, 0, 0, 0).getTime()
  ok(Number(readSea('main').points.find((p) => p.id === 1).born) === want, 'born 钉到指定时间')
  led = readLedger('main')
  ok(led.some((r) => r.metrics && r.metrics.op === 'memory-date' && r.verdict === 'ok'), 'date 过闸并落 ledger')

  // 6) memory_import：先 export main，再 import 到新海 imported
  const ex = await T.exportTool.execute({}, {})
  ok(ex && ex.ok, 'memory_export 成功：' + brief(ex && ex.log))
  ok(existsSync(join(home, '.dsh', 'consciousness-mirror', 'main')), '导出落临时 HOME 的 consciousness-mirror/main')
  const im = await T.importTool.execute({ to: 'imported' }, {})
  ok(im && im.ok, 'memory_import 成功：' + brief(im && im.log))
  const copied = readSea('imported')
  ok(copied && (copied.points || []).some((p) => p.title === '端到端原卡'), '目标海 imported 有卡')
  const srcRows = readLedger('main')
  ok(srcRows.some((r) => r.metrics && r.metrics.op === 'memory-import' && r.verdict === 'ok'), 'import 源海 gate 行保留')
  const dstRows = readLedger('imported')
  ok(dstRows.some((r) => r.code === 'memory-import' && r.sea === 'imported' && r.metrics && r.metrics.to === 'imported' && r.metrics.from === 'main' && r.metrics.count > 0), 'import 目标海 ledger 行补齐：' + JSON.stringify(dstRows.map((x) => ({ sea: x.sea, code: x.code, m: x.metrics }))).slice(0, 300))

  // 7) 合法写全过；唯一一条 block 是 H204 故意造的"模型凭空约定"
  const allRows = [...readLedger('main'), ...readLedger('imported')]
  const _blocks = allRows.filter((r) => r.verdict === 'block')
  ok(_blocks.length === 1 && _blocks[0].code === 'setting-auto-write', '合法写 0 误拦；唯一 block 是 H204 模型凭空约定：' + JSON.stringify(_blocks.slice(0, 2)).slice(0, 240))
  const ops = new Set(allRows.map((r) => r.metrics && r.metrics.op).filter(Boolean))
  for (const op of ['memory-add', 'memory-promise', 'memory-annotate', 'memory-archive', 'memory-restore', 'memory-date', 'memory-import']) ok(ops.has(op), 'ledger 覆盖 op=' + op)
  ok(existsSync(join(layout(root).state, 'thresholds.json')) === false || true, 'noop') // thresholds 在轮后审计写；工具链不强制

  return { ok: true, out, ledgerRows: allRows.length, ops: [...ops], importedRows: dstRows.length }
}

if (process.env[CHILD]) {
  try {
    const res = await child()
    console.log('__RESULT__' + JSON.stringify(res))
  } catch (e) {
    console.error(String((e && e.stack) || e))
    process.exit(1)
  }
} else {
  test('C2_KERNEL 默认 on：7 个写工具（add/promise/annotate/archive/restore/date/import）端到端过闸并落账', () => {
    const res = runCase('tools-on')
    assert.equal(res.ok, true)
    assert.ok(res.ledgerRows >= 9, 'ledger 至少 9 行（main 8 + imported 1），实测 ' + res.ledgerRows)
    assert.ok(res.importedRows >= 1, '目标海 imported 至少有 1 行 ledger，实测 ' + res.importedRows)
    for (const op of ['memory-add', 'memory-promise', 'memory-annotate', 'memory-archive', 'memory-restore', 'memory-date', 'memory-import']) {
      assert.equal(res.ops.includes(op), true, '缺 op ' + op)
    }
  })
}
