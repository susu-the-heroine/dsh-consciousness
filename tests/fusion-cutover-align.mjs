#!/usr/bin/env node
/**
 * 真迁移 / cutover 对齐 autoBootstrap（2026-12-28）
 *
 * 语义合同（以 lib/fusion-bootstrap.js 的 autoBootstrap 为准）：
 *   - main 拿旧全局胎 ~/.shitai；
 *   - 非 main 旧海只迁本海胎 <旧根>/<海>/identity/；没有就空白独立胎（名 = meta.name || 海名）；
 *   - 旧全局 pins + 旧 main/pins.json 合并进新根 pins.json；非 main 各迁 seas/<海>/pins.json；
 *   - cards/raw/bindings 保留；旧根（旧海根、旧识胎、旧绑定、旧 pins）只读不变；
 *   - sample-* 不算老用户数据：旧根只有 sample 时按 fresh；老用户旧根带 sample 照常迁；
 *   - fusion-dryrun --plan 只读不写任何根；cutover-execute 可在临时 HOME/临时目标里完整演练并保留回滚依据。
 *
 * 全部在临时 HOME/临时目录跑；不读不写真实 live/~/.dsh/consciousness。
 * 用法：node --test tests/fusion-cutover-align.mjs
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { autoBootstrap } from '../lib/fusion-bootstrap.js'
import { planMigration } from '../scripts/fusion-migrate-plan.mjs'
import { listSeas, loadIdentity } from '../lib/fusion-root.js'

const WORK = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DRYRUN = join(WORK, 'scripts', 'fusion-dryrun.mjs')
const CUTOVER = join(WORK, 'scripts', 'cutover-execute.mjs')

const MAIN_RAW = '2026-12-28.jsonl'
const OLD2_RAW = '2026-12-12.jsonl'
const SB_RAW = '2026-12-20.jsonl'
const SAMPLE_RAW = '2026-12-01.jsonl'

const shaBuf = (b) => createHash('sha256').update(b).digest('hex')
const shaFile = (p) => shaBuf(readFileSync(p))
const readJson = (p, d = null) => { try { return JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, '')) } catch { return d } }
const jsonl = (p) => { try { return readFileSync(p, 'utf8').replace(/^\uFEFF/, '').trim().split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l)) } catch { return [] } }
const writeText = (p, t) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, t, 'utf8') }
const writeJson = (p, o) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, JSON.stringify(o, null, 1), 'utf8') }
const writeJsonl = (p, rows) => writeText(p, rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : ''))

function scanTree(dir) {
  const files = new Map()
  const walk = (d) => {
    let ents; try { ents = readdirSync(d, { withFileTypes: true }) } catch { return }
    for (const e of ents.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const p = join(d, e.name)
      if (e.isDirectory()) walk(p)
      else if (e.isFile()) files.set(relative(dir, p).replace(/\\/g, '/'), shaFile(p))
    }
  }
  walk(dir)
  return { hash: createHash('sha256').update([...files.entries()].map(([k, v]) => k + ':' + v).join('\n')).digest('hex'), files }
}

function cleanEnv(home, extra = {}) {
  const env = { ...process.env, USERPROFILE: home, HOME: home }
  for (const k of [
    'CONSCIOUSNESS_HOME', 'FUSION_MIGRATE_ROOT', 'FUSION_MIGRATE_APPLY', 'FUSION_MIGRATE_REPLACE',
    'FUSION_MIGRATE_SRC', 'FUSION_MIGRATE_OUT', 'FUSION_MIGRATE_PLAN',
    'CUTOVER_HOME', 'CUTOVER_BASELINE_DIR', 'CUTOVER_SANDBOX_DIR',
  ]) delete env[k]
  for (const [k, v] of Object.entries(extra)) if (v === undefined) delete env[k]; else env[k] = v
  return env
}

/** 造一份完整旧根：main + old-two（无本海胎）+ old-sandbox（有本海胎）+ sample-demo + 空壳/非法名 + 全局胎/pins/绑定。 */
function buildLegacyHome(home) {
  const dsh = join(home, '.dsh')
  const oldRoot = join(dsh, 'consciousness-seas')
  const oldId = join(home, '.shitai')
  const now = 1798100000000

  // main：3 卡 2 边；raw 2 行与全局 episodes 的 ep-m1/ep-m2 对得上
  writeJson(join(oldRoot, 'main', 'data.json'), {
    schemaVersion: 3,
    points: [
      { id: 1, title: '主海卡1', text: '主海卡一', kind: 'fact', born: 1798000000000, strength: 5, evidenceRef: { file: MAIN_RAW, line: 1 } },
      { id: 2, title: '主海卡2', text: '主海卡二', kind: 'fact', born: 1798000001000, strength: 4, rule: true },
      { id: 3, title: '主海卡3', text: '主海卡三', kind: 'promise', promiseWhat: '把旧海迁完', promiseStatus: 'open', born: 1798000002000, strength: 3 },
    ],
    edges: [{ a: 1, b: 2, w: 0.5, type: 'related' }, { a: 2, b: 3, w: 0.4, type: 'temporal' }],
  })
  writeJsonl(join(oldRoot, 'main', 'raw', MAIN_RAW), [
    { at: '2026-12-28T01:00:00Z', who: 'user', text: '主海原话一：今天把旧海迁过来。', hash: 'mh1' },
    { at: '2026-12-28T01:01:00Z', who: 'me', text: '主海回话一：好，我先对账。', hash: 'mh2' },
  ])
  writeJson(join(oldRoot, 'main', 'meta.json'), { name: '主识海', workspace: 'C:/work', createdAt: 1798000000000 })
  writeJson(join(oldRoot, 'main', 'handoff.json'), { v: 1, note: 'main handoff' })
  writeJson(join(oldRoot, 'main', 'pins.json'), { pins: [{ id: 1, note: '旧 main 钉1' }, { id: 2, note: '旧 main 钉2' }] })

  // old-two：无本海胎 → 应得空白独立胎（名=meta.name=旧二海）
  writeJson(join(oldRoot, 'old-two', 'data.json'), {
    schemaVersion: 3,
    points: [
      { id: 1, title: '旧二卡1', text: '旧二的事', kind: 'fact', born: 1797000000000, strength: 2 },
      { id: 2, title: '旧二卡2', text: '旧二第二件', kind: 'feeling', born: 1797000001000, strength: 3 },
    ],
    edges: [{ a: 1, b: 2, w: 0.3, type: 'related' }],
  })
  writeJsonl(join(oldRoot, 'old-two', 'raw', OLD2_RAW), [{ at: '2026-12-12T02:00:00Z', who: 'user', text: '旧二原话：这个海是十二月的。', hash: 'o1' }])
  writeJson(join(oldRoot, 'old-two', 'meta.json'), { name: '旧二海', createdAt: 1797000000000 })
  writeJson(join(oldRoot, 'old-two', 'handoff.json'), { v: 1, note: 'old-two handoff' })
  writeJson(join(oldRoot, 'old-two', 'pins.json'), { pins: [{ id: 7, note: '二海钉' }] })

  // old-sandbox：有本海胎 → 应迁本海胎（名=沙箱自己的胎），不碰全局胎
  writeJson(join(oldRoot, 'old-sandbox', 'data.json'), {
    schemaVersion: 3,
    points: [
      { id: 1, title: '沙箱卡1', text: '沙箱：先别上 int4。', kind: 'fact', born: 1796000000000, strength: 2, evidenceRef: { file: SB_RAW, line: 1 } },
      { id: 2, title: '沙箱卡2', text: '沙箱：周五交付。', kind: 'fact', born: 1796000001000, strength: 2 },
    ],
    edges: [{ a: 1, b: 2, w: 0.2, type: 'related' }],
  })
  writeJsonl(join(oldRoot, 'old-sandbox', 'raw', SB_RAW), [
    { at: '2026-12-20T10:00:00Z', who: 'user', text: '沙箱原话：先别上 int4。', hash: 's1' },
    { at: '2026-12-20T10:01:00Z', who: 'me', text: '沙箱回话：明白。', hash: 's2' },
  ])
  writeJson(join(oldRoot, 'old-sandbox', 'meta.json'), { name: '旧沙箱', createdAt: 1796000000000 })
  writeJson(join(oldRoot, 'old-sandbox', 'pins.json'), { pins: [{ id: 8, note: '沙箱钉' }] })
  writeJson(join(oldRoot, 'old-sandbox', 'identity', 'identity.json'), {
    version: 3, name: '沙箱自己的胎', relationship: '搭档', address: '小沙',
    tone: { style: '', bannedWords: [], address: '小沙', catchphrases: [] },
    boundaries: ['不替主人做主'], goals: [], projects: [], updatedAt: '2026-12-20T00:00:00Z',
  })
  writeJson(join(oldRoot, 'old-sandbox', 'identity', 'persona.json'), { text: '沙箱自己的人格档', updatedAt: '2026-12-20T00:00:00Z' })
  writeJsonl(join(oldRoot, 'old-sandbox', 'identity', 'identity.jsonl'), [{ version: 3, basis: ['1', 'ep-sb1'], at: '2026-12-20T00:00:00Z' }])
  writeJsonl(join(oldRoot, 'old-sandbox', 'identity', 'self.jsonl'), [{ id: 'sb-s1', text: '沙箱自述', selfAt: '2026-12-20T00:00:00Z' }])
  writeJsonl(join(oldRoot, 'old-sandbox', 'identity', 'narrative.jsonl'), [{ at: '2026-12-20T00:00:00Z', text: '沙箱叙事' }])
  writeJsonl(join(oldRoot, 'old-sandbox', 'identity', 'episodes.jsonl'), [
    { id: 'ep-sb1', role: 'user', at: '2026-12-20T10:00:00Z', text: '沙箱原话：先别上 int4。' },
    { id: 'ep-sb2', role: 'assistant', at: '2026-12-20T10:01:00Z', text: '沙箱回话：明白。' },
  ])

  // sample-demo：示例海；老根有真实数据时照常迁（空白独立胎，名=示例海）
  writeJson(join(oldRoot, 'sample-demo', 'data.json'), {
    points: [{ id: 1, title: '旧根示例卡', text: '旧根的示例', kind: 'fact', born: 1795000000000 }], edges: [],
  })
  writeJsonl(join(oldRoot, 'sample-demo', 'raw', SAMPLE_RAW), [{ at: '2026-12-01T00:00:00Z', who: 'user', text: '示例原话', hash: 'x1' }])
  writeJson(join(oldRoot, 'sample-demo', 'meta.json'), { name: '示例海', createdAt: 1795000000000 })

  // 空壳 / 非法名 / 非目录：跳过并报告
  mkdirSync(join(oldRoot, 'empty-shell'), { recursive: true })
  writeJson(join(oldRoot, 'bad..name', 'data.json'), { points: [{ id: 1 }], edges: [] })
  writeText(join(oldRoot, '.marker'), 'x')

  // 旧全局胎（main 专享）+ 敏感诱饵（绝不能进目标）
  writeJson(join(oldId, 'identity.json'), {
    version: 2, name: '大肥鱼', relationship: '并肩', aliases: ['鱼'],
    tone: { style: '短句', address: '苏苏侠', bannedWords: [], catchphrases: [] },
    boundaries: ['不劝烟酒'], goals: [], projects: [], updatedAt: '2026-12-27T00:00:00Z',
  })
  writeJson(join(oldId, 'persona.json'), { text: '旧全局人格档：大肥鱼，护短。', updatedAt: '2026-12-27T00:00:00Z' })
  writeJsonl(join(oldId, 'identity.jsonl'), [
    { version: 1, basis: ['1', 'ep-m1'], at: '2026-12-01T00:00:00Z' },
    { version: 2, basis: ['2', 'ep-sb1'], at: '2026-12-02T00:00:00Z' },
  ])
  writeJsonl(join(oldId, 'self.jsonl'), [
    { id: 's1', text: '旧全局自述一', selfAt: '2026-12-01T00:00:00Z', superseded: true },
    { id: 's2', text: '旧全局自述二', selfAt: '2026-12-02T00:00:00Z', basis: ['1'] },
  ])
  writeJsonl(join(oldId, 'narrative.jsonl'), [{ at: '2026-12-01T00:00:00Z', text: '旧全局叙事一' }, { at: '2026-12-02T00:00:00Z', text: '旧全局叙事二' }])
  writeJsonl(join(oldId, 'audit.jsonl'), [{ at: '2026-12-01T00:00:00Z', action: 'audit-test' }])
  writeJsonl(join(oldId, 'episodes.jsonl'), [
    { id: 'ep-m1', role: 'user', at: '2026-12-28T01:00:00Z', text: '主海原话一：今天把旧海迁过来。' },
    { id: 'ep-m2', role: 'assistant', at: '2026-12-28T01:01:00Z', text: '主海回话一：好，我先对账。' },
    { id: 'ep-o1', role: 'user', at: '2026-12-12T02:00:00Z', text: '旧二原话：这个海是十二月的。' },
    { id: 'ep-sb1', role: 'user', at: '2026-12-20T10:00:00Z', text: '沙箱原话：先别上 int4。' },
    { id: 'ep-x1', role: 'user', at: '2026-12-09T00:00:00Z', text: '没有对应原话的一条。' },
  ])
  writeJson(join(oldId, 'provider.json'), { apiKey: 'sk-SECRET-provider' })
  writeText(join(oldId, 'deepseek.key'), 'sk-SECRET-deepseek')
  writeText(join(oldId, 'token'), 'SECRET-TOKEN')
  writeJson(join(oldId, 'lease.json'), { holder: 'x' })
  writeJson(join(oldId, 'private-seed.json'), { seed: 'x' })
  writeText(join(oldId, 'identity.json.bak'), '{"old":1}')
  writeText(join(oldId, 'shitai.pid'), '12345')

  // 旧全局 pins：id 2 覆盖旧 main 的 id 2；id 9 只应在 main 新根；7/8 是非 main 本海钉，不能串进新根
  writeJson(join(dsh, 'consciousness-pins.json'), { pins: [{ id: 2, note: '全局钉覆盖2' }, { id: 9, note: '全局钉9' }] })
  // 旧绑定表：已迁海 + 缺 sea→main + 幽灵/空壳海（应被过滤并报告）
  writeJson(join(dsh, 'consciousness-bindings.json'), {
    v: 1, bySid: {
      'win-main': { sea: 'main', at: now - 1000 },
      'win-old2': { sea: 'old-two', at: now - 2000 },
      'win-sandbox': { sea: 'old-sandbox', at: now - 3000 },
      'win-sample': { sea: 'sample-demo', at: now - 3500 },
      'win-nosea': { at: now - 4000 },
      'win-ghost': { sea: 'ghost-sea', at: now - 5000 },
      'win-empty': { sea: 'empty-shell', at: now - 6000 },
    },
  })
  return { home, dsh, oldRoot, oldId }
}

function snapshotHome(h) {
  return {
    oldRoot: scanTree(h.oldRoot).hash,
    oldId: scanTree(h.oldId).hash,
    bindings: shaFile(join(h.dsh, 'consciousness-bindings.json')),
    globalPins: shaFile(join(h.dsh, 'consciousness-pins.json')),
  }
}

function runDryrun(h, { target, out, args = [], apply = false, extra = {} } = {}) {
  const homeDir = typeof h === 'string' ? h : h.home
  const oldRoot = typeof h === 'string' ? join(h, '.dsh', 'consciousness-seas') : h.oldRoot
  return spawnSync(process.execPath, [DRYRUN, ...args], {
    cwd: WORK,
    env: cleanEnv(homeDir, {
      FUSION_MIGRATE_SRC: oldRoot,
      FUSION_MIGRATE_ROOT: target,
      FUSION_MIGRATE_OUT: out,
      ...(apply ? { FUSION_MIGRATE_APPLY: '1', FUSION_MIGRATE_REPLACE: '1' } : {}),
      ...extra,
    }),
    encoding: 'utf8', timeout: 180000, maxBuffer: 64 * 1024 * 1024,
  })
}

const sameSea = (a, b) => [...a].sort().join('|') === [...b].sort().join('|')

test('真迁移对齐 autoBootstrap：main 旧全局胎 / 旧二海空白 / 沙箱本海胎 / sample 照迁 / pins 合并 / 绑定 / 旧根不变 / 备份可回滚', () => {
  const base = mkdtempSync(join(tmpdir(), 'c2-align-full-'))
  try {
    const hA = buildLegacyHome(join(base, 'home-auto'))
    const hB = buildLegacyHome(join(base, 'home-dry'))
    const beforeA = snapshotHome(hA)
    const beforeB = snapshotHome(hB)
    const newRootA = join(hA.dsh, 'consciousness')
    const targetB = join(hB.dsh, 'consciousness-align-drill')
    const outB = join(base, 'out-dry')

    // 1) autoBootstrap（参照实现）
    const rep = autoBootstrap({ home: hA.home, force: true })
    assert.equal(rep.mode, 'migrated', 'autoBootstrap 应完成迁移')
    assert.ok(rep.backup && existsSync(rep.backup), 'autoBootstrap 应先备份旧根')
    assert.equal(shaFile(join(rep.backup, 'consciousness-seas', 'main', 'data.json')), shaFile(join(hA.oldRoot, 'main', 'data.json')), '备份含旧 main data（回滚不丢旧根）')
    assert.equal(shaFile(join(rep.backup, 'shitai', 'identity.json')), shaFile(join(hA.oldId, 'identity.json')), '备份含旧全局胎')
    assert.equal(shaFile(join(rep.backup, 'consciousness-pins.json')), shaFile(join(hA.dsh, 'consciousness-pins.json')), '备份含旧全局 pins')
    assert.deepEqual(snapshotHome(hA), beforeA, 'autoBootstrap 后旧根/旧胎/绑定/旧 pins 必须原样未动')

    // 2) fusion-dryrun 真迁移到临时根
    const r = runDryrun(hB, { target: targetB, out: outB, apply: true })
    assert.equal(r.status, 0, 'fusion-dryrun 应 exit 0\nstdout:\n' + r.stdout.slice(-4000) + '\nstderr:\n' + r.stderr.slice(-4000))
    assert.ok(existsSync(join(outB, 'migrate-report.json')), '应生成 migrate-report.json')
    const report = readJson(join(outB, 'migrate-report.json'))
    assert.equal(report.pass, true, '迁移机制应通过：' + JSON.stringify(report.assertions.filter((a) => !a.ok)))
    assert.equal(report.cutoverReady, true, '切窗就绪应为 true')
    assert.equal(report.liveFrozenGate.ok, true, '冻结门禁应 PASS')
    assert.equal(report.mode, 'prod')
    assert.ok(existsSync(targetB))
    assert.equal(existsSync(join(hB.dsh, 'consciousness')), false, 'dryrun 不得写真实新根 ~/.dsh/consciousness')
    assert.deepEqual(snapshotHome(hB), beforeB, 'dryrun 后旧根/旧胎/绑定/旧 pins 必须原样未动（旧根哈希不变）')

    // 3) 迁移海集合与 autoBootstrap 一致（sample-* 在老用户旧根里照常迁）
    const expectedSeas = ['main', 'old-sandbox', 'old-two', 'sample-demo']
    assert.equal(sameSea(rep.migrated, expectedSeas), true, 'autoBootstrap 迁入海：' + rep.migrated.join(','))
    assert.equal(sameSea(report.seas_migrated.map((s) => s.sea), expectedSeas), true, 'dryrun 迁入海：' + report.seas_migrated.map((s) => s.sea).join(','))
    const byName = Object.fromEntries(report.seas_migrated.map((s) => [s.sea, s]))
    assert.equal(byName.main.identity.source, 'global', 'main 拿旧全局胎')
    assert.equal(byName['old-two'].identity.source, 'blank', 'old-two 无本海胎 → 空白独立胎')
    assert.equal(byName['old-sandbox'].identity.source, 'own', 'old-sandbox 有本海胎 → 迁本海胎')
    assert.equal(byName['sample-demo'].identity.source, 'blank', 'sample-demo 非 main 且无本海胎 → 空白独立胎')
    const byAssertion = Object.fromEntries(report.assertions.map((a) => [a.name, a]))
    for (const a of report.assertions) if (a.name !== 'baseline_recorded') assert.equal(a.ok, true, `${a.name} 应 PASS：${a.detail}`)
    for (const n of ['seas_identity_per_sea', 'pins_merged', 'old_root_unchanged', 'bindings_seas_preserved']) assert.ok(byAssertion[n], '缺少断言 ' + n)

    // 4) main：旧全局胎（5 个原样 + audit 兼容 cutover-execute；episodes 映射仍来自旧全局）
    for (const f of ['identity.json', 'identity.jsonl', 'persona.json', 'self.jsonl', 'narrative.jsonl']) {
      assert.equal(shaFile(join(targetB, 'identity', f)), shaFile(join(hB.oldId, f)), 'dryrun main identity/' + f + ' 应原样来自旧全局胎')
      assert.equal(shaFile(join(newRootA, 'identity', f)), shaFile(join(hA.oldId, f)), 'autoBootstrap main identity/' + f + ' 应原样来自旧全局胎')
    }
    assert.equal(shaFile(join(targetB, 'identity', 'audit.jsonl')), shaFile(join(hB.oldId, 'audit.jsonl')), 'dryrun main 另带 audit.jsonl（cutover-execute 对账兼容；autoBootstrap 不带）')
    assert.equal(readJson(join(targetB, 'identity', 'identity.json')).name, '大肥鱼')
    assert.equal(readJson(join(newRootA, 'identity', 'identity.json')).name, '大肥鱼')
    const epsA = jsonl(join(newRootA, 'identity', 'episodes.jsonl'))
    const epsB = jsonl(join(targetB, 'identity', 'episodes.jsonl'))
    assert.equal(epsA.length, 5, 'autoBootstrap main episodes = 旧全局 5 行')
    assert.equal(epsB.length, 5, 'dryrun main episodes = 旧全局 5 行（映射）')
    assert.deepEqual(epsA.map((e) => e.id), ['ep-m1', 'ep-m2', 'ep-o1', 'ep-sb1', 'ep-x1'])
    assert.deepEqual(epsB.find((e) => e.epId === 'ep-m1').rawRef, { file: MAIN_RAW, line: 1 })
    assert.deepEqual(epsB.find((e) => e.epId === 'ep-m2').rawRef, { file: MAIN_RAW, line: 2 })
    assert.equal(epsB.find((e) => e.epId === 'ep-o1').rawRef, null, 'main 不认 old-two 的 raw')
    assert.equal(epsB.find((e) => e.epId === 'ep-o1').legacy, true)
    assert.equal(byName.main.identity.episodesRawRef, 2)

    // 5) old-two：空白独立胎（名字=meta.name=旧二海），不串 main 私密
    for (const [root, label] of [[newRootA, 'auto'], [targetB, 'dryrun']]) {
      const dir = join(root, 'seas', 'old-two', 'identity')
      const id = readJson(join(dir, 'identity.json'))
      assert.equal(id.name, '旧二海', label + ' old-two 空白胎名应为 meta.name')
      assert.equal(Number(id.version), 1, label + ' old-two 空白胎 version=1')
      assert.equal(String((readJson(join(dir, 'persona.json')) || {}).text || ''), '', label + ' old-two persona 空')
      for (const f of ['self.jsonl', 'episodes.jsonl', 'identity.jsonl', 'narrative.jsonl']) assert.equal(jsonl(join(dir, f)).length, 0, `${label} old-two ${f} 应为空`)
      assert.equal(existsSync(join(dir, 'audit.jsonl')), false, label + ' old-two 不应有旧全局 audit')
      for (const f of readdirSync(dir)) {
        const txt = readFileSync(join(dir, f), 'utf8')
        assert.ok(!txt.includes('大肥鱼') && !txt.includes('旧全局人格档') && !txt.includes('旧全局自述') && !txt.includes('主海原话'), `${label} old-two/${f} 串了 main 私密`)
      }
    }

    // 6) old-sandbox：本海胎原样迁（auto/dryrun 都与旧本海胎一致），不串 main
    for (const [root, label] of [[newRootA, 'auto'], [targetB, 'dryrun']]) {
      const dir = join(root, 'seas', 'old-sandbox', 'identity')
      for (const f of ['identity.json', 'identity.jsonl', 'persona.json', 'self.jsonl', 'narrative.jsonl', 'episodes.jsonl']) {
        assert.equal(shaFile(join(dir, f)), shaFile(join(hB.oldRoot, 'old-sandbox', 'identity', f)), `${label} old-sandbox 本海胎 ${f} 应原样迁入`)
      }
      assert.equal(readJson(join(dir, 'identity.json')).name, '沙箱自己的胎')
      const eps = jsonl(join(dir, 'episodes.jsonl'))
      assert.equal(eps.length, 2, label + ' old-sandbox episodes 用本海 2 行，不是全局 5 行')
      assert.equal(eps[0].id, 'ep-sb1')
      for (const f of readdirSync(dir)) {
        const txt = readFileSync(join(dir, f), 'utf8')
        assert.ok(!txt.includes('大肥鱼') && !txt.includes('旧全局人格档') && !txt.includes('旧全局自述'), `${label} old-sandbox/${f} 串了 main 私密`)
      }
    }

    // 7) sample-demo：空白独立胎（示例海），不是全局胎
    for (const [root, label] of [[newRootA, 'auto'], [targetB, 'dryrun']]) {
      const dir = join(root, 'seas', 'sample-demo', 'identity')
      assert.equal(readJson(join(dir, 'identity.json')).name, '示例海', label + ' sample-demo 空白胎名=meta.name')
      assert.equal(String((readJson(join(dir, 'persona.json')) || {}).text || ''), '')
      assert.equal(jsonl(join(dir, 'episodes.jsonl')).length, 0)
      assert.equal(jsonl(join(dir, 'self.jsonl')).length, 0)
    }

    // 8) cards / raw / bindings / 列表读取
    for (const sea of expectedSeas) {
      for (const [root, label, oldRoot] of [[newRootA, 'auto', hA.oldRoot], [targetB, 'dryrun', hB.oldRoot]]) {
        assert.equal(shaFile(join(root, 'seas', sea, 'data.json')), shaFile(join(oldRoot, sea, 'data.json')), `${label} ${sea} data.json 原样`)
        const raws = readdirSync(join(oldRoot, sea, 'raw')).filter((f) => f.endsWith('.jsonl')).sort()
        for (const f of raws) assert.equal(shaFile(join(root, 'seas', sea, 'raw', f)), shaFile(join(oldRoot, sea, 'raw', f)), `${label} ${sea} raw/${f} 原样`)
      }
    }
    const listed = Object.fromEntries(listSeas(targetB).map((x) => [x.sea, x]))
    assert.equal(listed.main.identityName, '大肥鱼')
    assert.equal(listed['old-two'].identityName, '旧二海')
    assert.equal(listed['old-sandbox'].identityName, '沙箱自己的胎')
    assert.equal(listed['sample-demo'].identityName, '示例海')
    assert.equal(listed['old-two'].metaName, '旧二海')
    assert.equal(listed['old-sandbox'].metaName, '旧沙箱')
    assert.equal(listed['old-sandbox'].cards, 2)
    assert.equal(listed['old-two'].cards, 2)
    assert.equal(listed['sample-demo'].cards, 1)
    assert.equal(loadIdentity(targetB, 'old-sandbox').identity.name, '沙箱自己的胎')
    assert.equal(loadIdentity(newRootA, 'old-sandbox').identity.name, '沙箱自己的胎')
    const bindA = readJson(join(newRootA, 'state', 'bindings.json')).bySid
    const bindB = readJson(join(targetB, 'state', 'bindings.json')).bySid
    for (const sid of ['win-main', 'win-old2', 'win-sandbox', 'win-sample', 'win-nosea']) {
      assert.ok(bindB[sid], 'dryrun 保留绑定 ' + sid)
      const aSea = String((bindA[sid] && bindA[sid].sea) || 'main')
      assert.equal(bindB[sid].sea, aSea, '绑定 ' + sid + ' 海与 autoBootstrap 一致')
    }
    assert.equal(bindB['win-nosea'].sea, 'main', '缺 sea → main')
    assert.equal(bindB['win-ghost'], undefined, '幽灵海绑定丢弃')
    assert.equal(bindB['win-empty'], undefined, '空壳海绑定丢弃')
    assert.deepEqual(report.manifest.bindings.droppedEntries.map((d) => d.sea).sort(), ['empty-shell', 'ghost-sea'])
    assert.equal(report.bindings_migrated, 5)

    // 9) pins：旧全局 + 旧 main 合并到新根 pins.json；非 main 各迁本海；不串
    const rootPinsA = readJson(join(newRootA, 'pins.json'))
    const rootPinsB = readJson(join(targetB, 'pins.json'))
    assert.deepEqual(rootPinsA.pins.map((x) => Number(x.id)).sort((a, b) => a - b), [1, 2, 9], 'autoBootstrap 新根 pins 合并')
    assert.deepEqual(rootPinsB.pins.map((x) => Number(x.id)).sort((a, b) => a - b), [1, 2, 9], 'dryrun 新根 pins 合并')
    assert.equal(rootPinsB.pins.find((x) => Number(x.id) === 2).note, '全局钉覆盖2', '同 id 全局 pin 覆盖旧 main pin')
    assert.equal(rootPinsA.pins.find((x) => Number(x.id) === 2).note, '全局钉覆盖2')
    assert.equal(rootPinsB.pins.some((x) => [7, 8].includes(Number(x.id))), false, '非 main 本海 pins 不能串进新根 pins.json')
    for (const [sea, rel] of [['main', 'seas/main/pins.json'], ['old-two', 'seas/old-two/pins.json'], ['old-sandbox', 'seas/old-sandbox/pins.json']]) {
      assert.equal(shaFile(join(targetB, rel)), shaFile(join(hB.oldRoot, sea, 'pins.json')), `dryrun ${sea} 本海 pins 原样`)
      assert.equal(shaFile(join(newRootA, rel)), shaFile(join(hA.oldRoot, sea, 'pins.json')), `auto ${sea} 本海 pins 原样`)
    }
    assert.equal(existsSync(join(targetB, 'seas', 'sample-demo', 'pins.json')), false, '无本海 pins 的非 main 不应有 pins.json')
    assert.equal(existsSync(join(newRootA, 'seas', 'sample-demo', 'pins.json')), false)
    assert.deepEqual(readJson(join(targetB, 'state', 'pins.json')), rootPinsB, 'state/pins.json 兼容镜像=新根 pins.json')
    assert.deepEqual(report.manifest.pins.mergedIds, [1, 2, 9])
    assert.deepEqual(report.manifest.pins.globalIds, [2, 9])
    assert.deepEqual(report.manifest.pins.mainIds, [1, 2])

    // 10) 备份/回滚材料：旧根本身未动；dryrun 不写备份（cutover-execute 负责备份与回滚清单，见下一条测试）
    assert.equal(scanTree(hB.oldRoot).hash, beforeB.oldRoot, 'dryrun 后旧海根哈希不变')
    assert.equal(scanTree(hB.oldId).hash, beforeB.oldId, 'dryrun 后旧识胎哈希不变')
    assert.equal(shaFile(join(hB.dsh, 'consciousness-bindings.json')), beforeB.bindings)
    assert.equal(shaFile(join(hB.dsh, 'consciousness-pins.json')), beforeB.globalPins)
    assert.equal(report.manifest.sourceSnapshot.oldRootSha256.unchanged, true)
    assert.equal(report.manifest.sourceSnapshot.oldIdentityRootSha256.unchanged, true)
  } finally { try { rmSync(base, { recursive: true, force: true }) } catch {} }
})

test('只读计划与 fresh：--plan 不写任何根；旧根只有 sample-* → fresh（与 autoBootstrap 一致）；deferred 同判；新根只有 sample 不算 already', () => {
  const base = mkdtempSync(join(tmpdir(), 'c2-align-plan-'))
  try {
    // ---- 全量旧根：--plan 只打印，不写目标/报告/新根 ----
    const hP = buildLegacyHome(join(base, 'home-plan'))
    const beforeP = snapshotHome(hP)
    const targetP = join(hP.dsh, 'consciousness-align-drill')
    const outP = join(base, 'out-plan')
    const planRun = runDryrun(hP, { target: targetP, out: outP, args: ['--plan'] })
    assert.equal(planRun.status, 0, '--plan 应 exit 0\n' + planRun.stderr)
    const planJson = JSON.parse(planRun.stdout)
    assert.equal(planJson.planOnly, true)
    assert.equal(planJson.mode, 'migrate')
    assert.equal(planJson.canMigrate, true)
    assert.equal(planJson.identity.main.source, 'global')
    assert.equal(planJson.identity['old-two'].source, 'blank')
    assert.equal(planJson.identity['old-two'].name, '旧二海')
    assert.equal(planJson.identity['old-sandbox'].source, 'own')
    assert.equal(planJson.identity['sample-demo'].source, 'blank')
    assert.equal(planJson.identity['sample-demo'].name, '示例海')
    assert.deepEqual(planJson.migrateSeas.slice().sort(), ['main', 'old-sandbox', 'old-two', 'sample-demo'])
    assert.deepEqual(planJson.pins.mergedIds, [1, 2, 9])
    assert.deepEqual(Object.keys(planJson.pins.perSea).sort(), ['main', 'old-sandbox', 'old-two'])
    assert.equal(planJson.bindings.keptCount, undefined) // 计划字段 kept 是对象
    assert.equal(Object.keys(planJson.bindings.kept).length, 5)
    assert.deepEqual(planJson.bindings.dropped.map((d) => d.sea).sort(), ['empty-shell', 'ghost-sea'])
    assert.equal(existsSync(targetP), false, '--plan 不得创建目标根')
    assert.equal(existsSync(outP), false, '--plan 不得写报告目录')
    assert.equal(existsSync(join(hP.dsh, 'consciousness')), false, '--plan 不得创建真实新根')
    assert.deepEqual(snapshotHome(hP), beforeP, '--plan 后旧根哈希不变')

    // ---- 旧根只有 sample-* + 无旧胎：plan/autoBootstrap 都判 fresh ----
    const sampleOnly = (home) => {
      writeJson(join(home, '.dsh', 'consciousness-seas', 'sample-demo', 'data.json'), { points: [{ id: 1, title: '示例1' }], edges: [] })
      writeJson(join(home, '.dsh', 'consciousness-seas', 'sample-demo', 'meta.json'), { name: '示例一' })
      writeJson(join(home, '.dsh', 'consciousness-seas', 'sample-two', 'data.json'), { points: [{ id: 1, title: '示例2' }], edges: [] })
      writeJson(join(home, '.dsh', 'consciousness-seas', 'sample-two', 'meta.json'), { name: '示例二' })
    }
    const hSP = join(base, 'home-sample-plan'); sampleOnly(hSP)
    const beforeSP = scanTree(join(hSP, '.dsh', 'consciousness-seas')).hash
    const planS = planMigration({ home: hSP })
    assert.equal(planS.mode, 'fresh', 'sample-* 不算老数据 → fresh')
    assert.equal(planS.oldRealData, false)
    assert.deepEqual(planS.migrateSeas, [])
    assert.deepEqual(planS.oldSeas.map((s) => s.sea).sort(), ['sample-demo', 'sample-two'])
    const spTarget = join(hSP, '.dsh', 'consciousness-align-drill')
    const spOut = join(base, 'out-sp')
    const spPlanRun = runDryrun(hSP, { target: spTarget, out: spOut, args: ['--plan'] })
    assert.equal(spPlanRun.status, 0, 'sample-only --plan 应 exit 0\n' + spPlanRun.stderr)
    const spPlan = JSON.parse(spPlanRun.stdout)
    assert.equal(spPlan.mode, 'fresh'); assert.equal(spPlan.wouldMigrate.length, 0)
    assert.equal(existsSync(spTarget), false); assert.equal(existsSync(spOut), false)
    assert.equal(scanTree(join(hSP, '.dsh', 'consciousness-seas')).hash, beforeSP)
    // fresh apply：只写报告、不写目标根
    const spApply = runDryrun(hSP, { target: spTarget, out: spOut, apply: true })
    assert.equal(spApply.status, 0, 'sample-only fresh 应 exit 0\n' + spApply.stderr)
    const freshReport = readJson(join(spOut, 'migrate-report.json'))
    assert.equal(freshReport.fresh, true)
    assert.equal(freshReport.pass, true)
    assert.equal(freshReport.cutoverReady, false)
    assert.deepEqual(freshReport.seas_migrated, [])
    assert.equal(existsSync(spTarget), false, 'fresh 不写目标根')
    assert.equal(existsSync(join(hSP, '.dsh', 'consciousness')), false, 'fresh 不写真实新根')
    assert.equal(scanTree(join(hSP, '.dsh', 'consciousness-seas')).hash, beforeSP)
    // autoBootstrap 参照：sample-only → fresh，白板根只有 main，没有 sample-*
    const hSA = join(base, 'home-sample-auto'); sampleOnly(hSA)
    const repS = autoBootstrap({ home: hSA, force: true })
    assert.equal(repS.mode, 'fresh', 'autoBootstrap sample-only → fresh')
    assert.deepEqual(repS.migrated, [])
    assert.deepEqual(readdirSync(join(hSA, '.dsh', 'consciousness', 'seas')).sort(), ['main'], '白板根里只有 main')

    // ---- 新根只有 sample-* 不算 already；老用户旧根带 sample 照常迁 ----
    const hN = buildLegacyHome(join(base, 'home-newroot-sample'))
    writeJson(join(hN.dsh, 'consciousness', 'seas', 'sample-demo', 'data.json'), { points: [{ id: 9, title: '孤零零示例' }], edges: [] })
    const planN = planMigration({ home: hN })
    assert.equal(planN.newRootHasData, false, '新根只有 sample-* 不算已有数据')
    const repN = autoBootstrap({ home: hN.home, force: true })
    assert.equal(repN.mode, 'migrated', '新根只有 sample 不应挡住迁移')
    assert.equal(sameSea(repN.migrated, ['main', 'old-sandbox', 'old-two', 'sample-demo']), true)
    assert.equal(shaFile(join(hN.dsh, 'consciousness', 'seas', 'sample-demo', 'data.json')), shaFile(join(hN.oldRoot, 'sample-demo', 'data.json')), '旧根 sample 内容迁入')

    // ---- 旧根刚写过：deferred 同判（autoBootstrap 不迁；plan 标 deferred；force 后迁） ----
    const hD = buildLegacyHome(join(base, 'home-defer'))
    const repD = autoBootstrap({ home: hD.home, quietMs: 60000 })
    assert.equal(repD.mode, 'deferred')
    assert.equal(repD.deferred, true)
    assert.equal(existsSync(join(hD.dsh, 'consciousness')), false, 'deferred 不碰新根')
    const planD = planMigration({ home: hD.home, quietMs: 60000 })
    assert.equal(planD.deferred, true, '迁移计划同判 deferred')
    assert.equal(planD.mode, 'migrate')
    assert.equal(autoBootstrap({ home: hD.home, force: true }).mode, 'migrated', 'force 后正常迁')
  } finally { try { rmSync(base, { recursive: true, force: true }) } catch {} }
})

test('cutover-execute 在临时 HOME/临时目标完整演练：execute 走对齐后的 dryrun、对账/胎/pins/绑定全过、回滚清单+恢复演练可用、旧根不变', () => {
  const base = mkdtempSync(join(tmpdir(), 'c2-align-exec-'))
  try {
    const h = buildLegacyHome(join(base, 'home'))
    const before = snapshotHome(h)
    const baseline = join(base, 'baseline')
    const sandbox = join(base, 'sandbox')
    const target = join(h.dsh, 'consciousness-cutover-drill')
    const env = cleanEnv(h.home, { CUTOVER_HOME: h.home, CUTOVER_BASELINE_DIR: baseline, CUTOVER_SANDBOX_DIR: sandbox })
    const run = spawnSync(process.execPath, [CUTOVER, '--rehearsal', '--target', target, '--keep-target'], {
      cwd: WORK, env, encoding: 'utf8', timeout: 180000, maxBuffer: 64 * 1024 * 1024,
    })
    assert.equal(run.status, 0, 'cutover-execute --rehearsal 应 exit 0\nstdout:\n' + run.stdout.slice(-6000) + '\nstderr:\n' + run.stderr.slice(-4000))
    assert.match(run.stdout, /机制 PASS/, '演练结论应为机制 PASS')
    // 报告落在临时 baseline，不写工作区
    const reports = existsSync(baseline) ? readdirSync(baseline).filter((f) => /^cutover-run-.*\.json$/.test(f)) : []
    assert.equal(reports.length, 1, '临时 baseline 应有 1 份演练报告，实际：' + reports.join(','))
    const report = readJson(join(baseline, reports[0]))
    assert.equal(report.pass, true, '演练总 pass 应为 true')
    assert.equal(report.mode, 'rehearsal')
    assert.equal(report.cutoverReady, false)
    const byA = Object.fromEntries((report.assertions || []).map((a) => [a.name, a]))
    for (const a of report.assertions || []) if (a.hard !== false) assert.equal(a.ok, true, `硬断言 ${a.name} 应 PASS：${a.detail}`)
    for (const n of [
      'backup_readback_verified', 'rollback_restore_drill', 'rollback_manifest_complete',
      'migration_exit_0', 'migration_report_pass', 'migration_copy_integrity', 'migration_multi_sea_identity',
      'migration_internal_counts', 'target_structure', 'target_no_keys', 'reconcile_cards', 'reconcile_data_sha',
      'reconcile_raw', 'reconcile_identity_version', 'reconcile_identity_files', 'reconcile_episodes', 'reconcile_bindings',
    ]) assert.ok(byA[n], '缺少断言 ' + n)
    assert.equal(byA.migration_multi_sea_identity.ok, true, '多海胎/pins 对齐断言应 PASS')

    // fusion-dryrun 报告也在临时 sandbox 下，且是每海独立胎语义
    const mtg = join(sandbox, 'migrate-rehearsal', 'migrate-report.json')
    assert.ok(existsSync(mtg), 'fusion 报告应落在临时 sandbox（FUSION_MIGRATE_OUT 已显式传）')
    const fr = readJson(mtg)
    assert.equal(fr.pass, true)
    const fMap = Object.fromEntries(fr.seas_migrated.map((s) => [s.sea, s]))
    assert.equal(fMap.main.identity.source, 'global')
    assert.equal(fMap['old-two'].identity.source, 'blank')
    assert.equal(fMap['old-sandbox'].identity.source, 'own')
    assert.equal(fMap['sample-demo'].identity.source, 'blank')
    assert.equal(Object.keys(fr.pins.perSea).length, 3)

    // 目标保留（--keep-target）：胎/pins 落盘正确；真实新根未写
    assert.ok(existsSync(target), '--keep-target 应保留演练目标')
    assert.equal(existsSync(join(h.dsh, 'consciousness')), false, '演练绝不能写真实新根 ~/.dsh/consciousness')
    assert.equal(readJson(join(target, 'identity', 'identity.json')).name, '大肥鱼')
    assert.equal(readJson(join(target, 'seas', 'old-two', 'identity', 'identity.json')).name, '旧二海')
    assert.equal(readJson(join(target, 'seas', 'old-sandbox', 'identity', 'identity.json')).name, '沙箱自己的胎')
    assert.equal(jsonl(join(target, 'seas', 'old-two', 'identity', 'episodes.jsonl')).length, 0)
    assert.equal(jsonl(join(target, 'seas', 'old-sandbox', 'identity', 'episodes.jsonl')).length, 2)
    assert.deepEqual((readJson(join(target, 'pins.json')).pins || []).map((x) => Number(x.id)).sort((a, b) => a - b), [1, 2, 9])
    assert.equal(shaFile(join(target, 'seas', 'old-sandbox', 'pins.json')), shaFile(join(h.oldRoot, 'old-sandbox', 'pins.json')))
    assert.equal(existsSync(join(target, 'seas', 'sample-demo', 'pins.json')), false)

    // 回滚材料：备份在临时 baseline，sha 可核，旧根未动
    const rb = report.rollback
    assert.ok(rb && Array.isArray(rb.files) && rb.files.length > 0, '应有回滚清单')
    assert.ok(rb.backupDir && rb.backupDir.startsWith(baseline), '备份目录应在临时 baseline')
    assert.ok(existsSync(rb.backupDir), '--keep-target 应保留备份')
    assert.equal(rb.verify.dataSha256, shaFile(join(h.oldRoot, 'main', 'data.json')), '回滚基准 data sha = 旧根 data')
    for (const f of rb.files) {
      assert.ok(existsSync(f.backup), '回滚文件应仍在备份里：' + f.rel)
      assert.equal(shaFile(f.backup), f.sha256, '回滚文件 sha 应可核：' + f.rel)
    }
    assert.equal(report.restoreDrill.ok, true, '回滚恢复演练应 PASS')
    assert.ok(report.restoreDrill.files > 0)
    assert.deepEqual(snapshotHome(h), before, '整链演练后旧根/旧胎/旧绑定/旧 pins 必须原样未动')
    assert.equal(report.cleanup.keepTarget, true)
    assert.equal(report.cleanup.targetRemoved, false, '--keep-target 不删目标')

    // 回滚：只校验（不写盘）→ --go 缺确认拒绝 → 真正回滚（写回旧根，不丢旧根、不删新根）
    const manifestPath = join(baseline, reports[0])
    const rbVerify = spawnSync(process.execPath, [CUTOVER, '--rollback', '--manifest', manifestPath], {
      cwd: WORK, env, encoding: 'utf8', timeout: 120000, maxBuffer: 32 * 1024 * 1024,
    })
    assert.equal(rbVerify.status, 0, '--rollback 只校验应 exit 0\n' + rbVerify.stdout + rbVerify.stderr)
    assert.match(rbVerify.stdout, /校验通过（未写盘）/)
    assert.deepEqual(snapshotHome(h), before, '回滚只校验不得写旧根')
    const rbNoConfirm = spawnSync(process.execPath, [CUTOVER, '--rollback', '--manifest', manifestPath, '--go'], {
      cwd: WORK, env, encoding: 'utf8', timeout: 120000, maxBuffer: 32 * 1024 * 1024,
    })
    assert.equal(rbNoConfirm.status, 2, '--rollback --go 缺 --confirm-rollback 必须拒绝')
    assert.deepEqual(snapshotHome(h), before, '回滚被拒时不得写旧根')
    const rbGo = spawnSync(process.execPath, [CUTOVER, '--rollback', '--manifest', manifestPath, '--go', '--confirm-rollback'], {
      cwd: WORK, env, encoding: 'utf8', timeout: 120000, maxBuffer: 32 * 1024 * 1024,
    })
    assert.equal(rbGo.status, 0, '--rollback --go --confirm-rollback 应 exit 0\n' + rbGo.stdout + rbGo.stderr)
    assert.match(rbGo.stdout, /回滚完成：PASS/)
    const rbReports = readdirSync(baseline).filter((f) => /^cutover-rollback-.*\.json$/.test(f))
    assert.equal(rbReports.length, 1, '应写 1 份回滚执行报告，实际：' + rbReports.join(','))
    const rbReport = readJson(join(baseline, rbReports[0]))
    assert.equal(rbReport.pass, true, '回滚校验应 PASS')
    assert.equal(rbReport.verify.dataSha, true)
    assert.equal(rbReport.verify.raw, true)
    assert.equal(rbReport.verify.identityFiles, true)
    assert.ok(rbReport.preRollbackBackup?.files?.length > 0, '回滚写前应留快照')
    assert.deepEqual(snapshotHome(h), before, '回滚写回后旧根/旧胎/旧绑定/旧 pins 仍与切窗前逐字节一致（不丢旧根）')
    assert.equal(existsSync(join(h.dsh, 'consciousness')), false, '回滚不动新根，更不能在演练里创建真实新根')
  } finally { try { rmSync(base, { recursive: true, force: true }) } catch {} }
})

test('绑定回退 <旧根>/bindings.json；旧式字符串值归一', () => {
  const base = mkdtempSync(join(tmpdir(), 'c2-align-bind-'))
  try {
    const h = buildLegacyHome(join(base, 'home'))
    // 删掉 HOME 下的旧绑定表，改放旧根 bindings.json（autoBootstrap 回退口径）；含一个旧式字符串值
    rmSync(join(h.dsh, 'consciousness-bindings.json'), { force: true })
    writeJson(join(h.oldRoot, 'bindings.json'), { bySid: { 'b-main': { sea: 'main', at: 11 }, 'b-old2': { sea: 'old-two', at: 12 }, 'b-str': 'old-sandbox', 'b-ghost': { sea: 'ghost', at: 13 } } })
    const plan = planMigration({ home: h.home })
    assert.equal(plan.bindings.source, join(h.oldRoot, 'bindings.json'), '缺 HOME 绑定表时回退 <旧根>/bindings.json')
    assert.equal(plan.bindings.total, 4)
    assert.deepEqual(Object.keys(plan.bindings.kept).sort(), ['b-main', 'b-old2', 'b-str'])
    assert.deepEqual(plan.bindings.kept['b-str'], { sea: 'old-sandbox', at: 0 }, '旧式字符串值归一成 {sea, at}')
    assert.deepEqual(plan.bindings.dropped.map((d) => d.sea), ['ghost'])
    // 参照：autoBootstrap 同回退（原样保留 bySid，不归一字符串——旧数据兼容由 dryrun 做）
    const rep = autoBootstrap({ home: h.home, force: true })
    assert.equal(rep.mode, 'migrated')
    const autoBind = readJson(join(h.dsh, 'consciousness', 'state', 'bindings.json')).bySid
    assert.deepEqual(Object.keys(autoBind).sort(), ['b-ghost', 'b-main', 'b-old2', 'b-str'])
    // dryrun（另一份同构 HOME）走计划：只留已迁海，字符串归一
    const h2 = buildLegacyHome(join(base, 'home2'))
    rmSync(join(h2.dsh, 'consciousness-bindings.json'), { force: true })
    writeJson(join(h2.oldRoot, 'bindings.json'), { bySid: { 'b-main': { sea: 'main', at: 11 }, 'b-old2': { sea: 'old-two', at: 12 }, 'b-str': 'old-sandbox', 'b-ghost': { sea: 'ghost', at: 13 } } })
    const target = join(h2.dsh, 'consciousness-align-drill')
    const out = join(base, 'out')
    const r = runDryrun(h2, { target, out, apply: true })
    assert.equal(r.status, 0, r.stderr)
    const repDry = readJson(join(out, 'migrate-report.json'))
    assert.equal(repDry.bindings_migrated, 3)
    const dryBind = readJson(join(target, 'state', 'bindings.json')).bySid
    assert.deepEqual(Object.keys(dryBind).sort(), ['b-main', 'b-old2', 'b-str'])
    assert.deepEqual(dryBind['b-str'], { sea: 'old-sandbox', at: 0 })
    assert.deepEqual(readJson(join(out, 'migrate-report.json')).manifest.bindings.droppedEntries.map((d) => d.sea), ['ghost'])
  } finally { try { rmSync(base, { recursive: true, force: true }) } catch {} }
})

test('失败守卫与只读 dry-run：缺 main / data 损坏 / 目标非空无 REPLACE / --go 缺确认都拒绝且不写根；execute --dry-run 只写临时报告', () => {
  const base = mkdtempSync(join(tmpdir(), 'c2-align-fail-'))
  try {
    // 1) 旧根有真实老海但缺 main → dryrun 拒绝，目标/旧根不变
    const h1 = join(base, 'no-main')
    writeJson(join(h1, '.dsh', 'consciousness-seas', 'old-two', 'data.json'), { points: [{ id: 1, title: 'x' }], edges: [] })
    writeJson(join(h1, '.dsh', 'consciousness-seas', 'old-two', 'meta.json'), { name: '旧二海' })
    writeJson(join(h1, '.shitai', 'identity.json'), { version: 2, name: '大肥鱼' })
    const oldRoot1 = scanTree(join(h1, '.dsh', 'consciousness-seas')).hash
    const t1 = join(h1, '.dsh', 'consciousness-align-drill')
    const r1 = runDryrun(h1, { target: t1, out: join(base, 'out1'), apply: true })
    assert.equal(r1.status, 2, '缺 main 应拒绝：' + r1.stderr)
    assert.match(r1.stderr, /没有合法 main/)
    assert.equal(existsSync(t1), false, '缺 main 拒绝时不得创建目标')
    assert.equal(scanTree(join(h1, '.dsh', 'consciousness-seas')).hash, oldRoot1, '拒绝时旧根不变')

    // 2) data.json 损坏 → 在清目标前拒绝，旧根/目标不变
    const h2 = buildLegacyHome(join(base, 'corrupt'))
    writeText(join(h2.oldRoot, 'old-two', 'data.json'), '{not-json')
    const before2 = snapshotHome(h2)
    const t2 = join(h2.dsh, 'consciousness-align-drill')
    const out2 = join(base, 'out2')
    const r2 = runDryrun(h2, { target: t2, out: out2, apply: true })
    assert.equal(r2.status, 2, 'data.json 解析失败应拒绝：' + r2.stderr)
    assert.match(r2.stderr, /解析失败/)
    assert.equal(existsSync(t2), false, '解析失败不得清/建目标')
    assert.equal(existsSync(out2), false, '解析失败不得写报告')
    assert.deepEqual(snapshotHome(h2), before2, '解析失败旧根不变')

    // 3) 目标非空且没带 REPLACE → 拒绝，目标 canary 与旧根都不动
    const h3 = buildLegacyHome(join(base, 'nonempty'))
    const t3 = join(h3.dsh, 'consciousness-align-drill')
    writeText(join(t3, 'CANARY.txt'), 'keep-me')
    const t3Before = scanTree(t3).hash
    const before3 = snapshotHome(h3)
    const r3 = runDryrun(h3, { target: t3, out: join(base, 'out3'), apply: false, extra: { FUSION_MIGRATE_APPLY: '1' } })
    assert.equal(r3.status, 2, '目标非空无 REPLACE 应拒绝：' + r3.stderr)
    assert.match(r3.stderr, /目标非空/)
    assert.equal(scanTree(t3).hash, t3Before, '无 REPLACE 不得覆盖目标')
    assert.deepEqual(snapshotHome(h3), before3, '无 REPLACE 旧根不变')

    // 4) execute --go 缺 --confirm-cut → 拒绝，不写旧根/新根/报告
    const h4 = buildLegacyHome(join(base, 'go-guard'))
    const before4 = snapshotHome(h4)
    const base4 = join(base, 'base4')
    const env4 = cleanEnv(h4.home, { CUTOVER_HOME: h4.home, CUTOVER_BASELINE_DIR: base4, CUTOVER_SANDBOX_DIR: join(base, 'sb4') })
    const g1 = spawnSync(process.execPath, [CUTOVER, '--go'], { cwd: WORK, env: env4, encoding: 'utf8', timeout: 60000 })
    assert.equal(g1.status, 2, '--go 单独出现必须拒绝')
    assert.match(g1.stderr, /--confirm-cut/)
    assert.deepEqual(snapshotHome(h4), before4, '拒绝时旧根不变')
    assert.equal(existsSync(join(h4.dsh, 'consciousness')), false, '拒绝时不得写真实新根')
    assert.equal(existsSync(base4), false, '拒绝时不得建报告/备份目录')

    // 5) execute --dry-run：只读 live、只写临时 baseline 报告；不备份、不搬、不写 drill 目标/真实新根
    const t5 = join(h4.dsh, 'consciousness-cutover-drill')
    const base5 = join(base, 'base5')
    const env5 = cleanEnv(h4.home, { CUTOVER_HOME: h4.home, CUTOVER_BASELINE_DIR: base5, CUTOVER_SANDBOX_DIR: join(base, 'sb5') })
    const d5 = spawnSync(process.execPath, [CUTOVER, '--dry-run', '--target', t5], { cwd: WORK, env: env5, encoding: 'utf8', timeout: 120000, maxBuffer: 32 * 1024 * 1024 })
    assert.equal(d5.status, 0, '--dry-run 应 exit 0\n' + d5.stdout.slice(-4000) + '\n' + d5.stderr.slice(-2000))
    assert.match(d5.stdout, /机制 PASS/)
    assert.equal(existsSync(t5), false, '--dry-run 不得创建演练目标')
    assert.equal(existsSync(join(h4.dsh, 'consciousness')), false, '--dry-run 不得写真实新根')
    assert.deepEqual(snapshotHome(h4), before4, '--dry-run 不得写旧根')
    const dryReports = readdirSync(base5).filter((f) => /^cutover-run-.*\.json$/.test(f))
    assert.equal(dryReports.length, 1, '--dry-run 应在临时 baseline 留 1 份报告')
    assert.equal(readdirSync(base5).some((f) => f.startsWith('cutover-backup-')), false, '--dry-run 不得建备份目录')
    const dRep = readJson(join(base5, dryReports[0]))
    assert.equal(dRep.mode, 'dry-run')
    assert.equal(dRep.pass, true)
    assert.equal(dRep.backup, null, 'dry-run 不实际备份')
    assert.equal(dRep.migration, null, 'dry-run 不调迁移')
  } finally { try { rmSync(base, { recursive: true, force: true }) } catch {} }
})
