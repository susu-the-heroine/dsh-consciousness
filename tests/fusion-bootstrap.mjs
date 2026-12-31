import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, readdirSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { autoBootstrap, startupBootstrap } from '../lib/fusion-bootstrap.js'
import { buildData } from '../lib/fusion-v04.js'

const jw = (f, o) => { mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, JSON.stringify(o), 'utf8') }
const w = (f, t) => { mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, t, 'utf8') }
const hashTree = (dir) => { let h = ''; const walk = (p) => { for (const n of readdirSync(p).sort()) { const f = join(p, n); const st = statSync(f); if (st.isDirectory()) walk(f); else h += n + ':' + st.size + ':' + readFileSync(f, 'utf8').length + ';' } }; walk(dir); return h }
const listFiles = (dir, base = dir) => {
  const out = []
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name)
      if (e.isDirectory()) walk(p)
      else out.push(p.slice(base.length + 1).replace(/\\/g, '/'))
    }
  }
  walk(dir)
  return out.sort()
}

test('新用户：自动建白板 main，中性名，不带私人记忆', () => {
  const home = mkdtempSync(join(tmpdir(), 'c2-boot-fresh-'))
  try {
    const rep = autoBootstrap({ home })
    assert.equal(rep.mode, 'fresh')
    const V = buildData({
      root: join(home, '.dsh', 'consciousness'), sea: 'main',
      proposalRoot: join(home, '.dsh', 'consciousness'), turnRoot: join(home, '.dsh', 'consciousness'),
      heart: join(home, '.dsh', 'no-heart.json'), injectLog: join(home, '.dsh', 'no-inject.log'),
      pickLog: join(home, '.dsh', 'no-pick.jsonl'), auditLog: join(home, '.dsh', 'no-audit.log'), auditReceipts: join(home, '.dsh', 'no-audit.jsonl'),
    })
    assert.equal(V.IDENT.name, '未命名')
    assert.equal(V.cards.total, 0)
    assert.equal(V.HEART.blank, false); assert.equal(V.HEART.fresh, false)
    assert.equal(V.TURN_REAL.blank, false); assert.equal(V.TURN_REAL.writes.n, 0)
    assert.ok(!JSON.stringify(V).includes('大肥鱼'))
    assert.equal(autoBootstrap({ home }).mode, 'already')
  } finally { try { rmSync(home, { recursive: true, force: true }) } catch {} }
})

test('老用户：自动迁移全部海、旧胎、绑定；旧根不动；可重复启动不重复迁', () => {
  const home = mkdtempSync(join(tmpdir(), 'c2-boot-upgrade-'))
  try {
    const oldRoot = join(home, '.dsh', 'consciousness-seas'), oldId = join(home, '.shitai')
    jw(join(oldRoot, 'main', 'data.json'), { points: [{ id: 1, title: '老主海记忆', text: 'x', born: 1700000000000 }], edges: [] })
    jw(join(oldRoot, 'main', 'meta.json'), { name: '主识海', colorIndex: 0 })
    w(join(oldRoot, 'main', 'raw', 'a.jsonl'), '{"text":"raw"}\n'); w(join(oldRoot, 'main', 'raw', 'x.bak'), 'no')
    jw(join(oldRoot, 'old-two', 'data.json'), { points: [{ id: 2, title: '旧二海记忆', text: 'y' }], edges: [] })
    jw(join(oldRoot, 'old-two', 'meta.json'), { name: '演示沙箱', colorIndex: 2, createdAt: '2026-01-01T00:00:00Z' })
    jw(join(oldId, 'identity.json'), { version: 2, name: '老用户胎', relationship: '并肩' })
    w(join(oldId, 'episodes.jsonl'), '{"role":"user","text":"hi"}\n')
    w(join(oldId, 'self.jsonl'), ''); w(join(oldId, 'narrative.jsonl'), ''); w(join(oldId, 'identity.jsonl'), '')
    jw(join(oldId, 'persona.json'), { text: '老用户人格' })
    jw(join(home, '.dsh', 'consciousness-bindings.json'), { bySid: { 'win-1': 'main', 'win-2': 'old-two' } })
    const before = hashTree(oldRoot) + '|' + hashTree(oldId)
    const rep = autoBootstrap({ home, force: true })
    assert.equal(rep.mode, 'migrated')
    assert.deepEqual(rep.migrated.sort(), ['main', 'old-two'])
    assert.ok(rep.backup && existsSync(rep.backup))
    assert.equal(hashTree(oldRoot) + '|' + hashTree(oldId), before, '旧根必须原样不动')
    const newRoot = join(home, '.dsh', 'consciousness')
    const V = buildData({ proposalRoot: newRoot, turnRoot: newRoot, root: newRoot, sea: 'main' })
    assert.ok(V.CARDS.some((c) => c.title === '老主海记忆'))
    assert.equal(V.IDENT.name, '老用户胎')
    const V2 = buildData({ proposalRoot: newRoot, turnRoot: newRoot, root: newRoot, sea: 'old-two' })
    assert.ok(V2.CARDS.some((c) => c.title === '旧二海记忆'))
    // 2026-12-28 多海隔离：旧全局胎只归 main；其他旧海没有自己的本海胎 → 空白独立胎（中性名=metaName），不抄 main 私密
    assert.equal(V2.IDENT.name, '演示沙箱', '非 main 旧海用 metaName 起中性空白胎，不继承 main 的旧胎名')
    assert.notEqual(V2.IDENT.name, '老用户胎')
    assert.equal(V2.IDENT.episodes, 0, '非 main 旧海 episodes 必须为空')
    assert.equal(V2.SHITAI.counts.selfVersions, 0, '非 main 旧海 self 必须为空')
    assert.equal(V2.SHITAI.counts.narrative, 0, '非 main 旧海 narrative 必须为空')
    assert.equal(V2.SHITAI.counts.personaChars, 0, '非 main 旧海 persona 必须为空')
    assert.deepEqual(V2.SHITAI.episodes, [])
    assert.deepEqual(V2.SHITAI.self, [])
    assert.equal(V2.SHITAI.identity.name, '演示沙箱', 'old-two 胎名用 metaName（中性）')
    const own2 = JSON.stringify({ id: V2.IDENT, sh: V2.SHITAI })
    assert.ok(!own2.includes('老用户胎') && !own2.includes('老用户人格') && !own2.includes('"text":"hi"'), 'old-two 不得带 main 的私密胎内容')
    const b = JSON.parse(readFileSync(join(newRoot, 'state', 'bindings.json'), 'utf8'))
    assert.equal(b.bySid['win-2'], 'old-two')
    assert.ok(!readdirSync(join(newRoot, 'seas', 'main', 'raw')).includes('x.bak'), '非 jsonl raw 不迁')
    assert.equal(autoBootstrap({ home, force: true }).mode, 'already')
  } finally { try { rmSync(home, { recursive: true, force: true }) } catch {} }
})

test('非 main 旧海若有自己的本海胎 → 迁本海胎；main 仍拿旧全局胎；互不串私密', () => {
  const home = mkdtempSync(join(tmpdir(), 'c2-boot-own-id-'))
  try {
    const oldRoot = join(home, '.dsh', 'consciousness-seas'), oldId = join(home, '.shitai')
    jw(join(oldRoot, 'main', 'data.json'), { points: [{ id: 1, title: '主卡', text: '主' }], edges: [] })
    jw(join(oldRoot, 'own', 'data.json'), { points: [{ id: 2, title: '自己的海卡', text: '二' }], edges: [] })
    jw(join(oldRoot, 'own', 'meta.json'), { name: '自己的海' })
    jw(join(oldRoot, 'own', 'identity', 'identity.json'), { version: 3, name: '二海自己的胎', relationship: '搭档' })
    jw(join(oldRoot, 'own', 'identity', 'persona.json'), { text: '二海自己的人格档' })
    w(join(oldRoot, 'own', 'identity', 'self.jsonl'), JSON.stringify({ id: 'o1', text: '二海自述', selfAt: '2026-12-01T00:00:00Z' }) + '\n')
    jw(join(oldId, 'identity.json'), { version: 2, name: '主海旧胎', relationship: '并肩' })
    jw(join(oldId, 'persona.json'), { text: '主海私密人格档' })
    w(join(oldId, 'episodes.jsonl'), '{"role":"user","text":"主海私密对话"}\n')
    autoBootstrap({ home, force: true })
    const newRoot = join(home, '.dsh', 'consciousness')
    const Vm = buildData({ proposalRoot: newRoot, turnRoot: newRoot, root: newRoot, sea: 'main' })
    assert.equal(Vm.IDENT.name, '主海旧胎')
    const Vo = buildData({ proposalRoot: newRoot, turnRoot: newRoot, root: newRoot, sea: 'own' })
    assert.equal(Vo.IDENT.name, '二海自己的胎', '有本海胎就迁本海胎')
    assert.equal(Vo.SHITAI.counts.episodes, 0, '本海胎没 episodes 就保持空')
    assert.ok(Vo.SHITAI.self.some((s) => s.text === '二海自述'))
    assert.ok(!JSON.stringify(Vo).includes('主海私密'), '本海胎不串 main 的私密')
    assert.ok(!JSON.stringify(Vm).includes('二海自述'), 'main 不串本海胎')
  } finally { try { rmSync(home, { recursive: true, force: true }) } catch {} }
})

test('旧 pins：全局 ~/.dsh/consciousness-pins.json + 旧 main/pins.json 合并进新根 pins.json；非 main 各读各的；旧文件不动', () => {
  const home = mkdtempSync(join(tmpdir(), 'c2-boot-pins-'))
  try {
    const oldRoot = join(home, '.dsh', 'consciousness-seas')
    jw(join(oldRoot, 'main', 'data.json'), { points: [{ id: 1, title: '主卡', text: '主' }], edges: [] })
    jw(join(oldRoot, 'main', 'pins.json'), { pins: [{ id: 2, note: '旧 main 本海钉' }] })
    jw(join(oldRoot, 'old-two', 'data.json'), { points: [{ id: 7, title: '二卡', text: '二' }], edges: [] })
    jw(join(oldRoot, 'old-two', 'meta.json'), { name: '演示沙箱' })
    jw(join(oldRoot, 'old-two', 'pins.json'), { pins: [{ id: 7 }] })
    const gpin = join(home, '.dsh', 'consciousness-pins.json')
    jw(gpin, { pins: [{ id: 1, until: '明天该拔' }, { id: 2, note: '全局钉覆盖同 id' }] })
    const beforeMain = readFileSync(join(oldRoot, 'main', 'pins.json'), 'utf8')
    const beforeTwo = readFileSync(join(oldRoot, 'old-two', 'pins.json'), 'utf8')
    const beforeGlobal = readFileSync(gpin, 'utf8')
    autoBootstrap({ home, force: true })
    const newRoot = join(home, '.dsh', 'consciousness')
    const rootPins = JSON.parse(readFileSync(join(newRoot, 'pins.json'), 'utf8'))
    const ids = rootPins.pins.map((x) => Number(x.id)).sort((a, b) => a - b)
    assert.deepEqual(ids, [1, 2], '全局 pins 与旧 main pins 合并到新根 pins.json（按 id 去重）')
    assert.equal(rootPins.pins.find((x) => Number(x.id) === 2).note, '全局钉覆盖同 id', '同 id 全局钉在后、覆盖旧 main 本海钉')
    assert.deepEqual(JSON.parse(readFileSync(join(newRoot, 'seas', 'old-two', 'pins.json'), 'utf8')).pins.map((x) => Number(x.id)), [7], '非 main pins 按海各自迁')
    assert.equal(buildData({ proposalRoot: newRoot, turnRoot: newRoot, root: newRoot, sea: 'main' }).cards.pins, 2, 'main 面板读新根 pins.json')
    assert.equal(buildData({ proposalRoot: newRoot, turnRoot: newRoot, root: newRoot, sea: 'old-two' }).cards.pins, 1, '非 main 面板读本海 pins.json')
    assert.equal(readFileSync(join(oldRoot, 'main', 'pins.json'), 'utf8'), beforeMain, '旧 main pins 不动')
    assert.equal(readFileSync(join(oldRoot, 'old-two', 'pins.json'), 'utf8'), beforeTwo, '旧二海 pins 不动')
    assert.equal(readFileSync(gpin, 'utf8'), beforeGlobal, '旧全局 pins 不动')
  } finally { try { rmSync(home, { recursive: true, force: true }) } catch {} }
})

test('旧进程还在写：先 deferred 不迁，不碰新根', () => {
  const home = mkdtempSync(join(tmpdir(), 'c2-boot-defer-'))
  try {
    const oldRoot = join(home, '.dsh', 'consciousness-seas')
    jw(join(oldRoot, 'main', 'data.json'), { points: [{ id: 1, title: '刚刚写的', text: 'x' }], edges: [] })
    const rep = autoBootstrap({ home, quietMs: 60000 })
    assert.equal(rep.mode, 'deferred'); assert.equal(rep.deferred, true)
    assert.ok(!existsSync(join(home, '.dsh', 'consciousness', 'seas', 'main', 'data.json')))
  } finally { try { rmSync(home, { recursive: true, force: true }) } catch {} }
})

test('示例海（sample-*）不算老用户数据：旧根只有 sample → fresh，白板根里只有 main、没有 sample-*', () => {
  const home = mkdtempSync(join(tmpdir(), 'c2-boot-samples-only-'))
  try {
    const oldRoot = join(home, '.dsh', 'consciousness-seas')
    jw(join(oldRoot, 'sample-demo', 'data.json'), { points: [{ id: 1, title: '示例卡', text: 'x' }], edges: [] })
    jw(join(oldRoot, 'sample-two', 'data.json'), { points: [{ id: 1, title: '示例卡2', text: 'y' }], edges: [] })
    const rep = autoBootstrap({ home, force: true })
    assert.equal(rep.mode, 'fresh', '旧根只有 sample-* 要按新用户白板处理')
    assert.deepEqual(rep.migrated, [], '不应把示例当老用户数据迁')
    const newRoot = join(home, '.dsh', 'consciousness')
    assert.deepEqual(readdirSync(join(newRoot, 'seas')).sort(), ['main'], '白板根里只有 main，没有 sample-*')
    assert.equal(autoBootstrap({ home, force: true }).mode, 'already')
  } finally { try { rmSync(home, { recursive: true, force: true }) } catch {} }
})

test('老用户旧根带 sample-*：照常迁移（main + sample 都在新根）；新根只有 sample-* 时不算 already', () => {
  const home = mkdtempSync(join(tmpdir(), 'c2-boot-samples-old-'))
  try {
    const oldRoot = join(home, '.dsh', 'consciousness-seas')
    jw(join(oldRoot, 'main', 'data.json'), { points: [{ id: 1, title: '老主海', text: 'x' }], edges: [] })
    jw(join(oldRoot, 'sample-demo', 'data.json'), { points: [{ id: 2, title: '示例卡', text: 'y' }], edges: [] })
    // 模拟旧版启动先把 sample 装进了新根：这时不能被判 already
    const newRoot = join(home, '.dsh', 'consciousness')
    jw(join(newRoot, 'seas', 'sample-demo', 'data.json'), { points: [{ id: 9, title: '孤零零的示例', text: 'z' }], edges: [] })
    const rep = autoBootstrap({ home, force: true })
    assert.equal(rep.mode, 'migrated')
    assert.deepEqual(rep.migrated.sort(), ['main', 'sample-demo'])
    const V = buildData({ proposalRoot: newRoot, turnRoot: newRoot, root: newRoot, sea: 'main' })
    assert.ok(V.CARDS.some((c) => c.title === '老主海'))
    assert.equal(existsSync(join(newRoot, 'seas', 'sample-demo', 'data.json')), true, '老用户的 sample-* 仍照常迁移')
    assert.ok(readFileSync(join(newRoot, 'seas', 'sample-demo', 'data.json'), 'utf8').includes('示例卡'), '旧根 sample 内容被迁入')
  } finally { try { rmSync(home, { recursive: true, force: true }) } catch {} }
})

test('startupBootstrap：默认新根自动跑；C2_AUTO_BOOTSTRAP=0 / 显式 CONSCIOUSNESS_HOME / 非默认 root 都不碰', () => {
  const home = mkdtempSync(join(tmpdir(), 'c2-boot-startup-'))
  try {
    const oldRoot = join(home, '.dsh', 'consciousness-seas')
    jw(join(oldRoot, 'main', 'data.json'), { points: [{ id: 1, title: '老主海', text: 'x' }], edges: [] })
    const baseEnv = { ...process.env, USERPROFILE: home, HOME: home, CONSCIOUSNESS_HOME: '' }
    delete baseEnv.C2_AUTO_BOOTSTRAP

    // 显式 CONSCIOUSNESS_HOME（沙箱/预览）→ 跳过
    const sandbox = join(home, 'sandbox-root')
    const s1 = startupBootstrap({ env: { ...baseEnv, CONSCIOUSNESS_HOME: sandbox } })
    assert.equal(s1.mode, 'skipped'); assert.equal(s1.reason, 'explicit-root')
    assert.equal(existsSync(join(home, '.dsh', 'consciousness')), false)

    // C2_AUTO_BOOTSTRAP=0 → 跳过
    const s2 = startupBootstrap({ env: { ...baseEnv, C2_AUTO_BOOTSTRAP: '0' } })
    assert.equal(s2.mode, 'skipped'); assert.equal(s2.reason, 'C2_AUTO_BOOTSTRAP=0')
    assert.equal(existsSync(join(home, '.dsh', 'consciousness')), false)

    // 非默认 root → 跳过
    const s3 = startupBootstrap({ env: baseEnv, home, root: join(home, 'other-root') })
    assert.equal(s3.mode, 'skipped'); assert.equal(s3.reason, 'non-default-root')
    assert.equal(existsSync(join(home, '.dsh', 'consciousness')), false)

    // 默认新根 + 强制迁 → 跑
    const rep = startupBootstrap({ env: baseEnv, home, force: true })
    assert.equal(rep.mode, 'migrated')
    assert.ok(existsSync(join(home, '.dsh', 'consciousness', 'seas', 'main', 'data.json')))
    assert.equal(startupBootstrap({ env: baseEnv, home }).mode, 'already')
  } finally { try { rmSync(home, { recursive: true, force: true }) } catch {} }
})

test('备份白名单：旧海 data/meta/pins/raw + 旧胎白名单 + 绑定/pins 进备份；provider/key/token/lease/缓存/bak 绝不进备份', () => {
  const home = mkdtempSync(join(tmpdir(), 'c2-boot-backup-'))
  try {
    const oldRoot = join(home, '.dsh', 'consciousness-seas'), oldId = join(home, '.shitai')
    const dsh = join(home, '.dsh')
    // 旧海：main（+ 各种缓存/非白名单/诱饵）、old-two（无本海胎）、old-sandbox（有本海胎）
    jw(join(oldRoot, 'main', 'data.json'), { points: [{ id: 1, title: '主卡', text: '主' }], edges: [] })
    jw(join(oldRoot, 'main', 'meta.json'), { name: '主识海' })
    jw(join(oldRoot, 'main', 'pins.json'), { pins: [{ id: 1 }] })
    jw(join(oldRoot, 'main', 'handoff.json'), { note: '交接' })
    w(join(oldRoot, 'main', 'raw', '2026-12-28.jsonl'), '{"text":"原话"}\n')
    w(join(oldRoot, 'main', 'raw', 'skip.bak'), 'not-jsonl')
    w(join(oldRoot, 'main', 'vectors.json'), '{"1":[0.1]}')
    w(join(oldRoot, 'main', 'vectors.bin'), 'BIN')
    w(join(oldRoot, 'main', 'memory.db'), 'SQLITE')
    w(join(oldRoot, 'main', 'data.json.bak-old'), '{"points":[]}')
    jw(join(oldRoot, 'main', 'provider.json'), { apiKey: 'sk-SECRET-root-provider' })
    w(join(oldRoot, 'main', 'deepseek.key'), 'sk-SECRET-root-key')
    jw(join(oldRoot, 'old-two', 'data.json'), { points: [{ id: 7, title: '二卡', text: '二' }], edges: [] })
    jw(join(oldRoot, 'old-two', 'meta.json'), { name: '旧二海' })
    w(join(oldRoot, 'old-two', 'raw', '2026-12-12.jsonl'), '{"text":"二原话"}\n')
    jw(join(oldRoot, 'old-sandbox', 'data.json'), { points: [{ id: 8, title: '沙卡', text: '沙' }], edges: [] })
    jw(join(oldRoot, 'old-sandbox', 'meta.json'), { name: '旧沙箱' })
    jw(join(oldRoot, 'old-sandbox', 'identity', 'identity.json'), { version: 3, name: '沙箱自己的胎' })
    jw(join(oldRoot, 'old-sandbox', 'identity', 'persona.json'), { text: '沙箱人格' })
    w(join(oldRoot, 'old-sandbox', 'identity', 'self.jsonl'), JSON.stringify({ id: 's', text: '沙箱自述' }) + '\n')
    jw(join(oldRoot, 'old-sandbox', 'identity', 'provider.json'), { apiKey: 'sk-SECRET-sea-provider' })
    // 旧全局胎：白名单 + 提案 + 一堆绝不该进备份的密钥/缓存
    jw(join(oldId, 'identity.json'), { version: 2, name: '大肥鱼' })
    jw(join(oldId, 'persona.json'), { text: '旧人格档' })
    w(join(oldId, 'self.jsonl'), JSON.stringify({ id: 's1', text: '旧自述' }) + '\n')
    w(join(oldId, 'narrative.jsonl'), JSON.stringify({ at: '2026-12-01T00:00:00Z', text: '旧叙事' }) + '\n')
    w(join(oldId, 'identity.jsonl'), JSON.stringify({ version: 1 }) + '\n')
    w(join(oldId, 'episodes.jsonl'), JSON.stringify({ id: 'e1', role: 'user', text: '旧对话' }) + '\n')
    w(join(oldId, 'audit.jsonl'), JSON.stringify({ action: 'audit' }) + '\n')
    w(join(oldId, 'proposals.jsonl'), JSON.stringify({ id: 'p1', status: 'pending' }) + '\n')
    jw(join(oldId, 'provider.json'), { apiKey: 'sk-SECRET-provider' })
    jw(join(oldId, 'provider-claude.json'), { key: 'sk-SECRET-claude' })
    w(join(oldId, 'deepseek.key'), 'sk-SECRET-deepseek')
    w(join(oldId, 'token'), 'SECRET-TOKEN')
    jw(join(oldId, 'lease.json'), { holder: 'x' })
    jw(join(oldId, 'private-seed.json'), { seed: 'x' })
    w(join(oldId, 'identity.json.bak'), '{"old":1}')
    w(join(oldId, 'shitai.pid'), '12345')
    jw(join(dsh, 'consciousness-bindings.json'), { v: 1, bySid: { 'win-1': { sea: 'main', at: 1 } } })
    jw(join(dsh, 'consciousness-pins.json'), { pins: [{ id: 2 }] })

    const before = hashTree(oldRoot) + '|' + hashTree(oldId)
    const rep = autoBootstrap({ home, force: true })
    assert.equal(rep.mode, 'migrated')
    assert.ok(rep.backup && existsSync(rep.backup), '要生成备份目录')
    const b = rep.backup
    assert.ok(rep.backupFiles > 0, 'backupFiles 应 > 0')

    // 备份里有：旧海 data/meta/pins/handoff/raw、本海胎白名单、旧全局胎白名单、绑定、旧 pins
    for (const rel of [
      'consciousness-seas/main/data.json', 'consciousness-seas/main/meta.json', 'consciousness-seas/main/pins.json',
      'consciousness-seas/main/handoff.json', 'consciousness-seas/main/raw/2026-12-28.jsonl',
      'consciousness-seas/old-two/data.json', 'consciousness-seas/old-two/meta.json', 'consciousness-seas/old-two/raw/2026-12-12.jsonl',
      'consciousness-seas/old-sandbox/data.json', 'consciousness-seas/old-sandbox/identity/identity.json',
      'consciousness-seas/old-sandbox/identity/persona.json', 'consciousness-seas/old-sandbox/identity/self.jsonl',
      'shitai/identity.json', 'shitai/persona.json', 'shitai/self.jsonl', 'shitai/narrative.jsonl',
      'shitai/identity.jsonl', 'shitai/episodes.jsonl', 'shitai/audit.jsonl', 'shitai/proposals.jsonl',
      'consciousness-bindings.json', 'consciousness-pins.json',
    ]) assert.ok(existsSync(join(b, rel)), '备份缺：' + rel)
    assert.equal(readFileSync(join(b, 'consciousness-seas/main/data.json'), 'utf8'), readFileSync(join(oldRoot, 'main', 'data.json'), 'utf8'), '备份 data 与旧根一致')
    assert.equal(readFileSync(join(b, 'shitai/identity.json'), 'utf8'), readFileSync(join(oldId, 'identity.json'), 'utf8'), '备份旧胎与旧胎一致')
    assert.equal(readFileSync(join(b, 'consciousness-pins.json'), 'utf8'), readFileSync(join(dsh, 'consciousness-pins.json'), 'utf8'), '备份旧 pins 一致')
    assert.equal(readFileSync(join(b, 'consciousness-bindings.json'), 'utf8'), readFileSync(join(dsh, 'consciousness-bindings.json'), 'utf8'), '备份旧绑定一致')

    // 备份里绝不能有：provider/deepseek.key/token/lease/诱饵、raw 非 jsonl、vectors/memory.db/.bak/.pid
    const files = listFiles(b)
    const bad = files.filter((f) => /(^|\/)(provider[^/]*\.json|deepseek\.key|token|lease\.json|private-seed\.json|identity\.json\.bak|shitai\.pid|vectors\.[^/]*|memory\.db|.*\.bak)$/i.test(f))
    assert.deepEqual(bad, [], '备份混入敏感/缓存文件：' + bad.join(', '))
    assert.ok(!files.some((f) => f.endsWith('raw/skip.bak')), 'raw 只备份 *.jsonl')
    const allText = files.map((f) => readFileSync(join(b, f), 'latin1')).join('\n')
    assert.ok(!/sk-SECRET|SECRET-TOKEN/.test(allText), '备份内容里不能出现密钥/令牌')

    // 旧根/旧胎本身不动；新根照常迁
    assert.equal(hashTree(oldRoot) + '|' + hashTree(oldId), before, '旧根/旧胎必须原样不动')
    assert.ok(existsSync(join(home, '.dsh', 'consciousness', 'seas', 'main', 'data.json')), '迁移照常完成')
  } finally { try { rmSync(home, { recursive: true, force: true }) } catch {} }
})
