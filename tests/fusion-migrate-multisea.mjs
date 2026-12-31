#!/usr/bin/env node
/**
 * 迁移多海：旧根 main + 其它旧海（含中文名）一起迁进新根；每海独立胎/色位；绑定/旧根/幂等/守卫。
 * 全部在临时 HOME 的假旧根上跑（USERPROFILE/HOME 指到临时目录），不读不写真实 live/新根。
 * 用法：node --test tests/fusion-migrate-multisea.mjs
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
import { listSeas, loadIdentity, isSafeSeaName } from '../lib/fusion-root.js'
import { bindWindow, seaForWindow, seasWithWindows, windowsOfSea, createSea } from '../lib/fusion-bindings.js'

const WORK = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SCRIPT = join(WORK, 'scripts', 'fusion-dryrun.mjs')

const shaFile = (p) => createHash('sha256').update(readFileSync(p)).digest('hex')
function writeJson(p, obj) { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, JSON.stringify(obj, null, 1), 'utf8') }
function writeRaw(dir, file, rows) { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, file), rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8') }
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
  const hash = createHash('sha256').update([...files.entries()].map(([k, v]) => k + ':' + v).join('\n')).digest('hex')
  return { hash, files }
}
const samePath = (a, b) => resolve(String(a)).toLowerCase() === resolve(String(b)).toLowerCase()

test('迁移多海：main+old-two+演示沙箱 全迁、每海胎/色位、绑定保留、旧根不变、幂等/守卫', () => {
  const tempBase = mkdtempSync(join(tmpdir(), 'fusion-migrate-multisea-'))
  try {
    const fakeHome = join(tempBase, 'home')
    const oldSeasRoot = join(fakeHome, '.dsh', 'consciousness-seas')
    const oldShitai = join(fakeHome, '.shitai')
    const oldBindings = join(fakeHome, '.dsh', 'consciousness-bindings.json')
    const targetRoot = join(fakeHome, '.dsh', 'consciousness-multi-drill')
    const fakeNewRoot = join(fakeHome, '.dsh', 'consciousness')
    const outDir = join(tempBase, 'out')
    mkdirSync(join(fakeHome, '.dsh'), { recursive: true })
    mkdirSync(oldSeasRoot, { recursive: true })

    // ---- 旧根：main / old-two / 演示沙箱 + 空壳 + 非法名 + 非目录文件 ----
    const MAIN_RAW = '2026-12-28.jsonl'
    const OLD2_RAW = '2026-12-12.jsonl'
    const CN_RAW = '2026-12-10.jsonl'
    const mainPoints = [
      { id: 1, title: '主海卡1', text: '主海卡一', kind: 'fact', born: 1798000000000, strength: 5, evidenceRef: { file: MAIN_RAW, line: 1 } },
      { id: 2, title: '主海卡2', text: '主海卡二', kind: 'fact', born: 1798000001000, strength: 4, rule: true },
      { id: 3, title: '主海卡3', text: '主海卡三', kind: 'promise', promiseWhat: '把旧海迁完', promiseStatus: 'open', born: 1798000002000, strength: 3 },
    ]
    writeJson(join(oldSeasRoot, 'main', 'data.json'), { points: mainPoints, edges: [{ a: 1, b: 2, w: 0.5, type: 'related' }, { a: 2, b: 3, w: 0.4, type: 'temporal' }], schemaVersion: 3 })
    writeRaw(join(oldSeasRoot, 'main', 'raw'), MAIN_RAW, [
      { at: '2026-12-28T01:00:00Z', who: 'user', text: '主海原话一：今天把旧海迁过来。', hash: 'mh1' },
      { at: '2026-12-28T01:01:00Z', who: 'me', text: '主海回话一：好，我先对账。', hash: 'mh2' },
    ])
    writeJson(join(oldSeasRoot, 'main', 'meta.json'), { name: '主识海', workspace: 'C:/work', count: 3, mtime: '2026-12-28 14:44', session: 'sess-main' })
    writeJson(join(oldSeasRoot, 'main', 'handoff.json'), { v: 1, note: 'main handoff' })

    const OLD2_MTIME = 1797000000000
    const old2Dir = join(oldSeasRoot, 'old-two')
    writeJson(join(old2Dir, 'data.json'), {
      points: [
        { id: 1, title: '旧二卡1', text: '旧二的事', kind: 'fact', born: 1797000000000, strength: 2, evidenceRef: { file: OLD2_RAW, line: 1 } },
        { id: 2, title: '旧二卡2', text: '旧二第二件', kind: 'feeling', born: 1797000001000, strength: 3 },
      ],
      edges: [{ a: 1, b: 2, w: 0.3, type: 'related' }], schemaVersion: 3,
    })
    writeRaw(join(old2Dir, 'raw'), OLD2_RAW, [{ at: '2026-12-12T02:00:00Z', who: 'user', text: '旧二原话：这个海是十二月的。', hash: 'o1' }])
    writeJson(join(old2Dir, 'handoff.json'), { v: 1, note: 'old-two handoff' })
    // old-two 没有 meta：色位按目录 mtime 兜底；mtime 设为 1797000000000（晚于演示沙箱）
    try { utimesSync(old2Dir, new Date(OLD2_MTIME), new Date(OLD2_MTIME)) } catch { writeJson(join(old2Dir, 'meta.json'), { name: 'old-two', createdAt: OLD2_MTIME }) }

    const CN_CREATED = 1796000000000
    const cnDir = join(oldSeasRoot, '演示沙箱')
    writeJson(join(cnDir, 'data.json'), {
      points: [
        { id: 1, title: '演示卡1', text: '演示：先别上 int4。', kind: 'fact', born: CN_CREATED, strength: 2, evidenceRef: { file: CN_RAW, line: 1 }, supersededBy: 2 },
        { id: 2, title: '演示卡2', text: '演示：周五交付。', kind: 'fact', born: CN_CREATED + 1000, strength: 2, evidenceRef: { file: CN_RAW, line: 2 } },
      ],
      edges: [{ a: 1, b: 2, w: 0.2, type: 'related' }], schemaVersion: 3,
    })
    writeRaw(join(cnDir, 'raw'), CN_RAW, [
      { at: '2026-12-10T10:00:00Z', who: 'user', text: '演示沙箱原话：先别上 int4。', hash: 'c1' },
      { at: '2026-12-10T10:01:00Z', who: 'me', text: '演示沙箱回话：明白。', hash: 'c2' },
    ])
    writeJson(join(cnDir, 'meta.json'), { name: '演示沙箱', createdAt: CN_CREATED, count: 2, mtime: '2026-12-10 18:59' })

    mkdirSync(join(oldSeasRoot, 'autowrite-selftest'), { recursive: true })
    mkdirSync(join(oldSeasRoot, 'bad..name'), { recursive: true })
    writeJson(join(oldSeasRoot, 'bad..name', 'data.json'), { points: [{ id: 1 }], edges: [] })
    writeFileSync(join(oldSeasRoot, '.samples-installed'), 'x', 'utf8')
    writeFileSync(join(oldSeasRoot, '意识海_触屏版.html'), '<html></html>', 'utf8')

    // ---- 旧识胎（白名单 + 敏感诱饵） ----
    writeJson(join(oldShitai, 'identity.json'), { version: 2, name: '大肥鱼', relationship: '并肩', aliases: ['鱼'], tone: { style: '短句', address: '苏苏侠', bannedWords: [], catchphrases: [] }, boundaries: ['不劝烟酒'], goals: [], projects: [], updatedAt: '2026-12-27T00:00:00Z' })
    writeJson(join(oldShitai, 'persona.json'), { text: '旧人格档：大肥鱼，脾气爆，护短。', updatedAt: '2026-12-27T00:00:00Z' })
    writeFileSync(join(oldShitai, 'identity.jsonl'), [
      JSON.stringify({ version: 1, basis: ['1', 'ep-m1'], at: '2026-12-01T00:00:00Z' }),
      JSON.stringify({ version: 2, basis: ['2', 'ep-c1'], at: '2026-12-02T00:00:00Z' }),
    ].join('\n') + '\n', 'utf8')
    writeFileSync(join(oldShitai, 'self.jsonl'), [
      JSON.stringify({ id: 's1', text: '旧自述一', selfAt: '2026-12-01T00:00:00Z', superseded: true }),
      JSON.stringify({ id: 's2', text: '旧自述二', selfAt: '2026-12-02T00:00:00Z', basis: ['1'] }),
    ].join('\n') + '\n', 'utf8')
    writeFileSync(join(oldShitai, 'narrative.jsonl'), [
      JSON.stringify({ at: '2026-12-01T00:00:00Z', text: '叙事一' }),
      JSON.stringify({ at: '2026-12-02T00:00:00Z', text: '叙事二' }),
    ].join('\n') + '\n', 'utf8')
    writeFileSync(join(oldShitai, 'audit.jsonl'), JSON.stringify({ at: '2026-12-01T00:00:00Z', action: 'test' }) + '\n', 'utf8')
    writeFileSync(join(oldShitai, 'episodes.jsonl'), [
      { id: 'ep-m1', role: 'user', at: '2026-12-28T01:00:00Z', text: '主海原话一：今天把旧海迁过来。' },
      { id: 'ep-m2', role: 'assistant', at: '2026-12-28T01:01:00Z', text: '主海回话一：好，我先对账。' },
      { id: 'ep-o1', role: 'user', at: '2026-12-12T02:00:00Z', text: '旧二原话：这个海是十二月的。' },
      { id: 'ep-c1', role: 'user', at: '2026-12-10T10:00:00Z', text: '演示沙箱原话：先别上 int4。' },
      { id: 'ep-x1', role: 'user', at: '2026-12-09T00:00:00Z', text: '没有对应原话的一条。' },
    ].map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8')
    // 敏感/非白名单：绝不能进目标
    writeJson(join(oldShitai, 'provider.json'), { apiKey: 'sk-SECRET-provider' })
    writeJson(join(oldShitai, 'provider-claude.json'), { key: 'sk-claude' })
    writeJson(join(oldShitai, 'provider.json.qwen3.bak'), { key: 'sk-bak' })
    writeFileSync(join(oldShitai, 'deepseek.key'), 'sk-SECRET-deepseek', 'utf8')
    writeFileSync(join(oldShitai, 'token'), 'SECRET-TOKEN', 'utf8')
    writeJson(join(oldShitai, 'lease.json'), { holder: 'x' })
    writeJson(join(oldShitai, 'personality-state.json'), { state: 'x' })
    writeJson(join(oldShitai, 'private-seed.json'), { seed: 'x' })
    writeJson(join(oldShitai, 'decay-tick.json'), { tick: 1 })
    writeJson(join(oldShitai, 'sea-scan.json'), { scan: 1 })
    writeJson(join(oldShitai, 'identity.json.bak'), { old: 1 })
    writeFileSync(join(oldShitai, 'shitai.pid'), '12345', 'utf8')
    mkdirSync(join(oldShitai, 'logs'), { recursive: true })
    writeFileSync(join(oldShitai, 'logs', 'a.log'), 'log', 'utf8')

    // ---- 旧绑定表：main / old-two / 中文海 / 缺 sea→main 保留；ghost、空壳海丢弃 ----
    const now = Date.now()
    writeJson(oldBindings, { v: 1, bySid: {
      'win-main-1': { sea: 'main', at: now - 1000 },
      'win-old2': { sea: 'old-two', at: now - 2000 },
      'win-cn': { sea: '演示沙箱', at: now - 3000 },
      'win-nosea': { at: now - 4000 },
      'win-ghost': { sea: 'ghost-sea', at: now - 5000 },
      'win-empty': { sea: 'autowrite-selftest', at: now - 6000 },
    } })
    // 旧状态（main 全局，按旧版语义复制）
    writeJson(join(fakeHome, '.dsh', 'consciousness-heart.json'), { mood: '晴' })
    writeJson(join(fakeHome, '.dsh', 'consciousness-pins.json'), { pins: [{ id: 1 }] })

    // ---- 源快照（用于“旧根未变”） ----
    const oldRootBefore = scanTree(oldSeasRoot)
    const oldShitaiBefore = scanTree(oldShitai)
    const oldBindingsBefore = shaFile(oldBindings)

    const baseEnv = (overrides = {}) => {
      const env = { ...process.env }
      for (const k of ['FUSION_MIGRATE_ROOT', 'FUSION_MIGRATE_APPLY', 'FUSION_MIGRATE_REPLACE', 'FUSION_MIGRATE_SRC', 'FUSION_MIGRATE_OUT']) delete env[k]
      Object.assign(env, {
        USERPROFILE: fakeHome, HOME: fakeHome,
        FUSION_MIGRATE_SRC: oldSeasRoot, FUSION_MIGRATE_ROOT: targetRoot, FUSION_MIGRATE_OUT: outDir, FUSION_MIGRATE_APPLY: '1',
      }, overrides)
      for (const [k, v] of Object.entries(overrides)) if (v === undefined) delete env[k]
      return env
    }
    const run = (overrides = {}) => spawnSync(process.execPath, [SCRIPT], { cwd: WORK, env: baseEnv(overrides), encoding: 'utf8', timeout: 180000, maxBuffer: 64 * 1024 * 1024 })
    const reportPath = join(outDir, 'migrate-report.json')
    const readReport = () => JSON.parse(readFileSync(reportPath, 'utf8'))
    const targetSnapshot = () => {
      const map = {}
      for (const [rel, h] of scanTree(targetRoot).files) {
        if (rel === 'manifest.json' || /(^|\/)basis-map\.json$/.test(rel)) continue // 含 createdAt/generatedAt
        // 空白独立胎的 identity.json / persona.json 带 updatedAt=本次迁移时刻（每次重建不同）；
        // 比幂等时先剔掉这个易失字段，其余内容仍逐字节对账（胎内容有专门断言）。
        if (/(^|\/)(identity|persona)\.json$/.test(rel)) {
          try {
            const j = JSON.parse(readFileSync(join(targetRoot, rel), 'utf8'))
            delete j.updatedAt
            map[rel] = createHash('sha256').update(JSON.stringify(j)).digest('hex')
            continue
          } catch {}
        }
        map[rel] = h
      }
      return map
    }

    // ---- 第一次迁移 ----
    const r1 = run()
    assert.equal(r1.status, 0, '迁移应 exit 0\nstdout:\n' + r1.stdout + '\nstderr:\n' + r1.stderr)
    assert.ok(existsSync(reportPath), '要写 migrate-report.json')
    const report = readReport()
    assert.equal(report.pass, true, '迁移机制应通过')
    assert.equal(report.cutoverReady, true, '切窗就绪应为 true')
    assert.equal(report.liveFrozenGate.ok, true, '冻结门禁应 PASS')
    assert.equal(report.mode, 'prod')
    assert.ok(samePath(report.target, targetRoot), '报告 target 应在临时目标')
    const liveRoots = report.manifest.liveRoots
    assert.ok(samePath(liveRoots.seasRoot, oldSeasRoot), 'liveRoots.seasRoot 应是 FUSION_MIGRATE_SRC 假旧根')
    assert.ok(samePath(liveRoots.identity, oldShitai), '旧识胎应来自假 HOME/.shitai（没读真 HOME）')
    assert.ok(resolve(liveRoots.identity).toLowerCase().startsWith(resolve(fakeHome).toLowerCase()), 'identity 路径必须落在临时 HOME 内')
    assert.ok(samePath(liveRoots.evidence, join(oldSeasRoot, 'main')))

    // 断言：19 条 = 18 条核心 + baseline_recorded（只记录基线状态）；除 baseline_recorded 外全 PASS
    const byName = Object.fromEntries(report.assertions.map((a) => [a.name, a]))
    const expectedAssertions = [
      'copy_integrity', 'evidence_counts', 'raw_counts', 'episodes_mapping', 'basis_no_fabrication',
      'no_key_or_lease_in_sandbox', 'identity_dirty_flagged', 'tools_31_map', 'bindings_migrated', 'baseline_recorded',
      'seas_migrated', 'seas_copy_integrity', 'seas_identity_cloned', 'seas_identity_per_sea',
      'seas_chinese_name_readable', 'seas_skipped', 'bindings_seas_preserved', 'pins_merged', 'old_root_unchanged',
    ]
    for (const n of expectedAssertions) assert.ok(byName[n], '缺少断言：' + n)
    assert.equal(report.assertions.length, 19, '断言条数应为 19（新增 seas_identity_per_sea / pins_merged），实际 ' + report.assertions.length)
    for (const a of report.assertions) if (a.name !== 'baseline_recorded') assert.equal(a.ok, true, `${a.name} 应 PASS：${a.detail}`)

    // 旧海清单 / cards / raw / 胎 / 色位
    assert.deepEqual(report.seas_migrated.map((s) => s.sea), ['main', '演示沙箱', 'old-two'], '顺序：main + createdAt/mtime 升序')
    const sm = Object.fromEntries(report.seas_migrated.map((s) => [s.sea, s]))
    assert.equal(sm.main.colorIndex, 0)
    assert.equal(sm['演示沙箱'].colorIndex, 1, '演示沙箱 createdAt 更早 → 色位 1')
    assert.equal(sm['old-two'].colorIndex, 2, 'old-two 按 mtime 兜底 → 色位 2')
    assert.equal(sm.main.cards, 3)
    assert.equal(sm['演示沙箱'].cards, 2)
    assert.equal(sm['old-two'].cards, 2)
    assert.equal(sm.main.raw.files, 1); assert.equal(sm.main.raw.lines, 2)
    assert.equal(sm['演示沙箱'].raw.files, 1); assert.equal(sm['演示沙箱'].raw.lines, 2)
    assert.equal(sm['old-two'].raw.files, 1); assert.equal(sm['old-two'].raw.lines, 1)
    assert.equal(sm.main.meta.name, '主识海', 'main meta.name 保留')
    assert.equal(sm['演示沙箱'].meta.name, '演示沙箱', '旧 meta.name 保留，不写成大肥鱼')
    assert.equal(sm['演示沙箱'].meta.createdAt, CN_CREATED, '旧 meta.createdAt 保留')
    assert.equal(sm['old-two'].meta.name, 'old-two')
    assert.equal(sm['old-two'].meta.createdAt, OLD2_MTIME, 'old-two 无旧 meta → 用 mtime 兜底')
    assert.equal(sm.main.meta.colorIndex, 0)
    for (const s of report.seas_migrated) {
      assert.ok(s.identity.files.includes('episodes.jsonl') && s.identity.files.includes('basis-map.json'), s.sea + ' 胎应含 episodes/basis-map')
      if (s.sea === 'main') {
        assert.deepEqual(s.identity.files.slice(-4), ['personality-state.json', 'audit.jsonl', 'episodes.jsonl', 'basis-map.json'], 'main 胎应含 episodes/audit/personality-state/basis-map')
        assert.equal(s.identity.copied.includes('audit.jsonl'), true, 'main 应迁旧全局 audit.jsonl')
        assert.equal(s.identity.copied.includes('personality-state.json'), true, 'main 应迁旧全局 personality-state.json')
      }
      else assert.equal(s.identity.copied.includes('audit.jsonl'), false, s.sea + ' 非 main 不得克隆旧全局 audit.jsonl')
    }
    // 多海隔离语义（2026-12-28）：main 拿旧全局胎；非 main 没有本海胎 → 空白独立胎
    assert.equal(sm.main.identity.source, 'global')
    assert.equal(sm['演示沙箱'].identity.source, 'blank', '演示沙箱没有本海胎 → 空白')
    assert.equal(sm['old-two'].identity.source, 'blank', 'old-two 没有本海胎 → 空白')
    assert.equal(sm.main.identity.dir, 'identity')
    assert.equal(sm['演示沙箱'].identity.dir, 'seas/演示沙箱/identity')
    assert.equal(sm['old-two'].identity.dir, 'seas/old-two/identity')

    // sees_skipped / ignored
    const skipNames = report.seas_skipped.map((s) => s.sea).sort()
    assert.deepEqual(skipNames, ['autowrite-selftest', 'bad..name'], '空壳 + 非法名要跳过并报告')
    assert.match(byName.seas_skipped.detail, /autowrite-selftest/)
    assert.match(byName.seas_chinese_name_readable.detail, /演示沙箱/)
    assert.match(byName.seas_migrated.detail, /演示沙箱\(cards=2/)
    assert.match(byName.bindings_seas_preserved.detail, /演示沙箱×1/)
    assert.deepEqual(report.manifest.seas_ignored.map((x) => x.name).sort(), ['.samples-installed', '意识海_触屏版.html'].sort())

    // 新根布局：三海在；空壳/非法名不在；每个非 main 海有独立胎；根 identity 仍在
    for (const n of ['main', 'old-two', '演示沙箱']) {
      assert.ok(existsSync(join(targetRoot, 'seas', n, 'data.json')), n + ' data.json')
      assert.ok(existsSync(join(targetRoot, 'seas', n, 'raw')), n + ' raw')
      assert.ok(existsSync(join(targetRoot, 'seas', n, 'meta.json')), n + ' meta')
    }
    assert.equal(existsSync(join(targetRoot, 'seas', 'autowrite-selftest')), false, '空壳不应迁入')
    assert.equal(existsSync(join(targetRoot, 'seas', 'bad..name')), false, '非法名不应迁入')
    assert.ok(existsSync(join(targetRoot, 'identity', 'identity.json')))
    assert.ok(existsSync(join(targetRoot, 'seas', 'old-two', 'identity', 'identity.json')))
    assert.ok(existsSync(join(targetRoot, 'seas', '演示沙箱', 'identity', 'identity.json')))
    assert.ok(existsSync(join(targetRoot, 'seas', 'old-two', 'handoff.json')), 'old-two handoff 应复制')
    assert.ok(existsSync(join(targetRoot, 'seas', 'main', 'handoff.json')))

    // 数据/raw 逐海哈希对账（源 vs 目标）
    for (const [name, rawFile] of [['main', MAIN_RAW], ['old-two', OLD2_RAW], ['演示沙箱', CN_RAW]]) {
      assert.equal(shaFile(join(targetRoot, 'seas', name, 'data.json')), shaFile(join(oldSeasRoot, name, 'data.json')), name + ' data sha')
      assert.equal(shaFile(join(targetRoot, 'seas', name, 'raw', rawFile)), shaFile(join(oldSeasRoot, name, 'raw', rawFile)), name + ' raw sha')
    }

    // 胎（2026-12-28 多海隔离）：main = 旧全局胎白名单克隆；非 main（无本海胎）= 空白独立胎（中性名=metaName；
    // persona/self/episodes/narrative 留空，绝不再把 main 私密克隆给每个旧海）；两边都无 key/provider/token/lease。
    const mainIdFiles = ['audit.jsonl', 'basis-map.json', 'episodes.jsonl', 'identity.json', 'identity.jsonl', 'narrative.jsonl', 'persona.json', 'personality-state.json', 'self.jsonl']
    const blankIdFiles = ['basis-map.json', 'episodes.jsonl', 'identity.json', 'identity.jsonl', 'narrative.jsonl', 'persona.json', 'self.jsonl']
    const mainIdDir = join(targetRoot, 'identity')
    assert.deepEqual(readdirSync(mainIdDir).sort(), mainIdFiles, 'main 胎文件白名单（含旧全局 audit.jsonl）')
    assert.equal(JSON.parse(readFileSync(join(mainIdDir, 'identity.json'), 'utf8')).name, '大肥鱼', 'main 拿旧全局胎')
    assert.equal(readFileSync(join(mainIdDir, 'persona.json'), 'utf8'), readFileSync(join(oldShitai, 'persona.json'), 'utf8'), 'main persona 原样克隆')
    assert.equal(readFileSync(join(mainIdDir, 'self.jsonl'), 'utf8'), readFileSync(join(oldShitai, 'self.jsonl'), 'utf8'), 'main self 原样克隆')
    assert.equal(JSON.parse(readFileSync(join(mainIdDir, 'basis-map.json'), 'utf8')).stats.numericResolved, 3, 'main basis 3 个 numeric 都解析到本海卡')
    for (const [name, metaName] of [['old-two', 'old-two'], ['演示沙箱', '演示沙箱']]) {
      const dir = join(targetRoot, 'seas', name, 'identity')
      assert.deepEqual(readdirSync(dir).sort(), blankIdFiles, name + ' 空白独立胎文件集合（无 audit.jsonl）')
      assert.equal(JSON.parse(readFileSync(join(dir, 'identity.json'), 'utf8')).name, metaName, name + ' 空白胎名用 metaName/海名')
      assert.equal(JSON.parse(readFileSync(join(dir, 'persona.json'), 'utf8')).text, '', name + ' persona 留空')
      for (const f of ['identity.jsonl', 'self.jsonl', 'narrative.jsonl', 'episodes.jsonl']) {
        assert.equal(readFileSync(join(dir, f), 'utf8').trim(), '', name + ' ' + f + ' 必须为空（不克隆 main 私密）')
      }
      assert.notEqual(readFileSync(join(dir, 'persona.json'), 'utf8'), readFileSync(join(oldShitai, 'persona.json'), 'utf8'), name + ' 不得克隆旧全局 persona')
      assert.notEqual(readFileSync(join(dir, 'self.jsonl'), 'utf8'), readFileSync(join(oldShitai, 'self.jsonl'), 'utf8'), name + ' 不得克隆旧全局 self')
      const bm = JSON.parse(readFileSync(join(dir, 'basis-map.json'), 'utf8'))
      assert.equal(bm.identitySource, 'blank', name + ' basis 标记来源 blank')
      assert.equal(bm.stats.numericResolved, 0, name + ' 空白胎无 basis 解析')
    }
    // 全目标无敏感文件
    const sensitive = [...scanTree(targetRoot).files.keys()].filter((f) => /provider|deepseek\.key|(^|\/)token$|lease\.json|private-seed|decay-tick|sea-scan|\.bak|\.pid/i.test(f)).filter((f) => !/manifest\.json$/.test(f))
    assert.deepEqual(sensitive, [], '目标不能有任何 key/provider/token/lease/敏感文件')

    // episodes（2026-12-28 隔离）：只有 main 用旧全局 episodes 按 main raw 重新映射；
    // 非 main 空白胎 = 空文件（不复制 main / 别的海的原话流水）。
    const epsOf = (rel) => { const t = readFileSync(join(targetRoot, rel), 'utf8').trim(); return t ? t.split('\n').map((l) => JSON.parse(l)) : [] }
    const mainEps = epsOf('identity/episodes.jsonl')
    assert.equal(mainEps.length, 5, 'main 拿到旧全局 5 条 episodes（映射）')
    assert.deepEqual(mainEps.find((e) => e.epId === 'ep-m1').rawRef, { file: MAIN_RAW, line: 1 })
    assert.deepEqual(mainEps.find((e) => e.epId === 'ep-m2').rawRef, { file: MAIN_RAW, line: 2 })
    assert.equal(mainEps.find((e) => e.epId === 'ep-o1').rawRef, null, 'main 海不认 old-two 的 raw')
    assert.equal(mainEps.find((e) => e.epId === 'ep-c1').legacy, true, '无匹配保留 legacyText')
    assert.equal(mainEps.find((e) => e.epId === 'ep-x1').legacy, true)
    assert.deepEqual(epsOf('seas/old-two/identity/episodes.jsonl'), [], 'old-two 空白胎 episodes 为空（不复制 main 私密流水）')
    assert.deepEqual(epsOf('seas/演示沙箱/identity/episodes.jsonl'), [], '演示沙箱空白胎 episodes 为空')
    assert.equal(sm.main.identity.episodesSource, 'mapped-global')
    assert.equal(sm.main.identity.episodesRawRef, 2)
    assert.equal(sm['演示沙箱'].identity.episodesSource, 'blank')
    assert.equal(sm['演示沙箱'].identity.episodesRawRef, 0)
    assert.equal(sm['old-two'].identity.episodesSource, 'blank')
    assert.equal(sm['old-two'].identity.episodesRawRef, 0)

    // 绑定：保留 main/old-two/中文海/缺 sea；丢弃 ghost 与空壳海；计数 4
    const bindNew = JSON.parse(readFileSync(join(targetRoot, 'state', 'bindings.json'), 'utf8'))
    assert.equal(bindNew.v, 1)
    assert.deepEqual(Object.keys(bindNew.bySid).sort(), ['win-cn', 'win-main-1', 'win-nosea', 'win-old2'])
    assert.equal(bindNew.bySid['win-cn'].sea, '演示沙箱')
    assert.equal(bindNew.bySid['win-old2'].sea, 'old-two')
    assert.equal(bindNew.bySid['win-nosea'].sea, 'main')
    assert.equal(report.bindings_migrated, 4)
    assert.equal(report.manifest.bindings.total, 6)
    assert.equal(report.manifest.bindings.dropped, 2)
    assert.deepEqual(report.manifest.bindings.droppedEntries.map((d) => d.sea).sort(), ['autowrite-selftest', 'ghost-sea'])
    assert.match(byName.bindings_migrated.detail, /迁入 4 个/)
    assert.equal(report.manifest.bindings.keptSeaCounts.main, 2)
    assert.equal(report.manifest.bindings.keptSeaCounts['演示沙箱'], 1)

    // 旧状态按旧版语义复制（heart）；pins 按新语义：旧全局 pins + 旧 main pins 合并进新根 pins.json（main），
    // state/pins.json 留兼容镜像；非 main 不再串全局/main pins。新根（假）仍不存在。
    assert.equal(JSON.parse(readFileSync(join(targetRoot, 'state', 'consciousness-heart.json'), 'utf8')).mood, '晴')
    const rootPins = JSON.parse(readFileSync(join(targetRoot, 'pins.json'), 'utf8'))
    assert.deepEqual(rootPins.pins.map((x) => Number(x.id)), [1], '旧全局 pins 合并进新根 pins.json')
    assert.deepEqual(JSON.parse(readFileSync(join(targetRoot, 'state', 'pins.json'), 'utf8')).pins.map((x) => Number(x.id)), [1], 'state/pins.json 兼容镜像与根一致')
    assert.equal(report.manifest.pins.rootFile, 'pins.json')
    assert.equal(report.manifest.pins.legacyStateMirror, 'state/pins.json')
    assert.deepEqual(report.manifest.pins.mergedIds.map(Number), [1])
    assert.deepEqual(report.manifest.pins.globalIds.map(Number), [1])
    assert.deepEqual(report.manifest.pins.mainIds, [], '夹具无旧 main/pins.json')
    assert.deepEqual(report.manifest.pins.perSea, {}, '夹具中各海没有自己的 pins.json → 不凭空生成')
    assert.equal(report.pins.rootFile, 'pins.json')
    assert.equal(existsSync(join(targetRoot, 'seas', 'old-two', 'pins.json')), false, '非 main 不得串全局/main pins')
    assert.equal(existsSync(join(targetRoot, 'seas', '演示沙箱', 'pins.json')), false)
    assert.equal(existsSync(join(targetRoot, 'seas', 'main', 'pins.json')), false, '旧 main 无本海 pins → 不生成')
    assert.equal(existsSync(fakeNewRoot), false, '不得写假新根 ~/.dsh/consciousness')

    // 旧根 / 旧识胎 / 旧绑定表未变
    assert.equal(scanTree(oldSeasRoot).hash, oldRootBefore.hash, '旧海根整树（含空壳/非法名）应未变')
    assert.equal(scanTree(oldShitai).hash, oldShitaiBefore.hash, '旧识胎整树应未变')
    assert.equal(shaFile(oldBindings), oldBindingsBefore, '旧绑定表未变')
    const snap1 = targetSnapshot()

    // ---- 守卫：无 APPLY / 目标越界 / 目标是旧根 → 拒绝且不写 ----
    const targetHashBeforeGuard = scanTree(targetRoot).hash
    const gNoApply = run({ FUSION_MIGRATE_APPLY: undefined })
    assert.equal(gNoApply.status, 2, '无 APPLY 应拒绝')
    assert.match(gNoApply.stderr, /FUSION_MIGRATE_APPLY/)
    assert.equal(scanTree(targetRoot).hash, targetHashBeforeGuard, '无 APPLY 不应动目标')
    const gEvil = run({ FUSION_MIGRATE_ROOT: join(tempBase, 'evil-target') })
    assert.equal(gEvil.status, 2, '目标在 ~/.dsh/consciousness* 之外应拒绝')
    assert.equal(existsSync(join(tempBase, 'evil-target')), false, '越界目标不应被创建')
    const gOld = run({ FUSION_MIGRATE_ROOT: oldSeasRoot })
    assert.equal(gOld.status, 2, '目标是旧根应拒绝')
    assert.equal(scanTree(oldSeasRoot).hash, oldRootBefore.hash, '拒绝时旧根不变')

    // ---- 不覆盖：目标非空且无 REPLACE → 拒绝；canary 与目标都不动 ----
    writeFileSync(join(targetRoot, 'CANARY.txt'), 'keep-me', 'utf8')
    const withCanaryHash = scanTree(targetRoot).hash
    const gNoReplace = run()
    assert.equal(gNoReplace.status, 2, '目标非空无 REPLACE 应拒绝')
    assert.match(gNoReplace.stderr, /目标非空/)
    assert.equal(existsSync(join(targetRoot, 'CANARY.txt')), true, '无 REPLACE 不得覆盖')
    assert.equal(scanTree(targetRoot).hash, withCanaryHash, '无 REPLACE 目标不应变')

    // ---- REPLACE 重建：canary 清掉；非易失文件与第一次逐字节一致（幂等） ----
    const r2 = run({ FUSION_MIGRATE_REPLACE: '1' })
    assert.equal(r2.status, 0, '带 REPLACE 重建应成功\n' + r2.stderr)
    assert.equal(existsSync(join(targetRoot, 'CANARY.txt')), false, 'REPLACE 应重建目标')
    assert.deepEqual(targetSnapshot(), snap1, 'REPLACE 后非易失文件应与第一次逐字节一致（幂等）')
    const report2 = readReport()
    assert.equal(report2.pass, true)
    assert.equal(report2.liveFrozenGate.ok, true, '重建后旧根仍未被写')
    assert.deepEqual(report2.seas_migrated, report.seas_migrated, 'seas_migrated 两次一致')
    assert.deepEqual(report2.seas_skipped, report.seas_skipped)
    assert.equal(report2.bindings_migrated, 4)
    assert.equal(scanTree(oldSeasRoot).hash, oldRootBefore.hash, 'REPLACE 后旧根仍应未变')
    assert.equal(shaFile(oldBindings), oldBindingsBefore)
    assert.equal(existsSync(fakeNewRoot), false)

    // ---- 读名端到端：listSeas / seasWithWindows / 中文海 / metaName ----
    const seas = listSeas(targetRoot)
    assert.deepEqual(seas.map((s) => s.sea).sort(), ['main', 'old-two', '演示沙箱'].sort(), 'listSeas 要列出全部旧海')
    const cn = seas.find((s) => s.sea === '演示沙箱')
    assert.equal(cn.metaName, '演示沙箱')
    assert.equal(cn.identityName, '演示沙箱', '非 main 空白胎名 = metaName（不再克隆大肥鱼）')
    assert.equal(cn.cards, 2)
    assert.equal(cn.colorIndex, 1)
    assert.equal(cn.accent.name, '月白')
    assert.equal(seas.find((s) => s.sea === 'old-two').metaName, 'old-two')
    assert.equal(seas.find((s) => s.sea === 'old-two').identityName, 'old-two', 'old-two 空白胎名 = 海名')
    assert.equal(seas.find((s) => s.sea === 'old-two').colorIndex, 2)
    assert.equal(seas.find((s) => s.sea === 'old-two').accent.name, '胭脂')
    assert.equal(seas.find((s) => s.sea === 'main').metaName, 'main')
    assert.equal(seas.find((s) => s.sea === 'main').identityName, '大肥鱼')
    assert.equal(loadIdentity(targetRoot, '演示沙箱').identity.name, '演示沙箱', '中文旧海读到的应是自己的空白胎，不是 main 旧胎')
    assert.equal(loadIdentity(targetRoot, 'main').identity.name, '大肥鱼')
    assert.equal(isSafeSeaName('演示沙箱'), true)
    assert.equal(isSafeSeaName('../x'), false)
    const sww = Object.fromEntries(seasWithWindows(targetRoot).map((x) => [x.sea, x.windows]))
    assert.deepEqual(sww, { main: 2, 'old-two': 1, '演示沙箱': 1 }, '每海窗口数跟着绑定表')

    // ---- 窗口绑定：中文旧海可绑/可读；非法名仍拒绝 ----
    const bCn = bindWindow(targetRoot, '演示沙箱', 'win-cn2')
    assert.equal(bCn.ok, true)
    assert.equal(seaForWindow(targetRoot, 'win-cn2'), '演示沙箱')
    assert.equal(windowsOfSea(targetRoot, '演示沙箱').length, 2)
    assert.equal(bindWindow(targetRoot, '../x', 'w').ok, false)
    assert.equal(bindWindow(targetRoot, 'Bad Name', 'w').ok, false)
    assert.equal(createSea(targetRoot, 'Bad Name').ok, false, '新建仍严格小写短名')
    assert.equal(createSea(targetRoot, '演示沙箱').ok, false, '旧海读/绑放宽，但新建不放宽')

    // ---- 子进程：session.js 的 seaForSession + buildData + 注入身份，中文海整条链路 ----
    const probe = join(tempBase, 'probe.mjs')
    const importUrl = (rel) => JSON.stringify(pathToFileURL(join(WORK, rel)).href)
    writeFileSync(probe, `
import { seaForSession, seaOfSession } from ${importUrl('lib/session.js')};
import { buildData } from ${importUrl('lib/fusion-v04.js')};
import { buildIdentityContext, identityContextForSession } from ${importUrl('lib/fusion-identity-context.js')};
const root = process.env.CONSCIOUSNESS_HOME;
const V = buildData({ proposalRoot: root, turnRoot: root, root, sea: '演示沙箱' });
const ctx = buildIdentityContext({ root, sea: '演示沙箱' });
const via = identityContextForSession('win-cn', { root, seaForSession });
console.log(JSON.stringify({
  s1: seaForSession('win-cn'), s2: seaOfSession('win-old2'), s3: seaForSession('win-main-1'),
  data: { sea: V.sea, cards: V.cards.total, header: V.header.name, bindings: V.bindings.length,
    seas: (V.seas || []).map((x) => ({ sea: x.sea, metaName: x.metaName, identityName: x.identityName, cards: x.cards, colorIndex: x.colorIndex, windows: x.windows })) },
  ctx: { ok: ctx.ok, name: ctx.name, chars: ctx.chars, text: ctx.text, error: ctx.error },
  via: { ok: via.ok, resolvedSea: via.resolvedSea, name: via.name, text: via.text, error: via.error },
}));
`, 'utf8')
    const probeRun = spawnSync(process.execPath, [probe], {
      cwd: WORK, encoding: 'utf8', timeout: 120000, maxBuffer: 32 * 1024 * 1024,
      env: { ...baseEnv({ FUSION_MIGRATE_APPLY: undefined }), CONSCIOUSNESS_HOME: targetRoot },
    })
    assert.equal(probeRun.status, 0, '探测子进程失败\nstdout:\n' + probeRun.stdout + '\nstderr:\n' + probeRun.stderr)
    const pj = JSON.parse(probeRun.stdout.trim().split(/\r?\n/).pop())
    assert.equal(pj.s1, '演示沙箱', 'seaForSession 要读到中文海')
    assert.equal(pj.s2, 'old-two', 'seaOfSession 要读到 old-two')
    assert.equal(pj.s3, 'main')
    assert.equal(pj.data.sea, '演示沙箱', 'buildData 不能回落 main')
    assert.equal(pj.data.cards, 2, 'buildData 卡片数应是演示沙箱的 2，不是 main 的 3')
    assert.equal(pj.data.header, '演示沙箱', '演示沙箱是空白独立胎 → 标题用本海胎名，不串 main 的大肥鱼')
    assert.equal(pj.data.bindings, 5, '绑定表 4 + 新绑 win-cn2')
    const cnRow = pj.data.seas.find((x) => x.sea === '演示沙箱')
    assert.equal(cnRow.metaName, '演示沙箱')
    assert.equal(cnRow.identityName, '演示沙箱')
    assert.equal(cnRow.windows, 2)
    assert.equal(cnRow.colorIndex, 1)
    assert.equal(pj.ctx.ok, true, '中文海注入身份应可读：' + pj.ctx.error)
    assert.equal(pj.ctx.name, '演示沙箱', '中文海注入的是自己的空白胎名')
    assert.ok(!pj.ctx.text.includes('旧人格档') && !pj.ctx.text.includes('旧自述二'), '空白胎不得注入 main 的旧人格/旧自述')
    assert.equal(pj.via.ok, true, '窗口→中文海注入链应可读：' + pj.via.error)
    assert.equal(pj.via.resolvedSea, '演示沙箱', 'session 绑定中文海要能解析，不回落 main')
    assert.ok(!pj.via.text.includes('旧人格档') && !pj.via.text.includes('旧自述二'), '窗口→中文海也不得注入 main 私密')

    // 最后再确认旧根 / 旧识胎 / 旧绑定 / 假新根：全程只读
    assert.equal(scanTree(oldSeasRoot).hash, oldRootBefore.hash, '全流程后旧海根仍应未变')
    assert.equal(scanTree(oldShitai).hash, oldShitaiBefore.hash, '全流程后旧识胎仍应未变')
    assert.equal(shaFile(oldBindings), oldBindingsBefore, '全流程后旧绑定表仍应未变')
    assert.equal(existsSync(fakeNewRoot), false, '全流程后假新根仍不存在')
  } finally {
    rmSync(tempBase, { recursive: true, force: true })
  }
})
