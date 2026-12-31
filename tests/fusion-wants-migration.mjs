import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import {
  ensureLayout, ensureSea, layout, layoutFor, readJson, readJsonl, writeJsonAtomic,
} from '../lib/fusion-root.js'
import { addWant, closeWant, listWants, wantsOff, clearWantPending } from '../lib/fusion-life.js'
import { buildIdentityContext } from '../lib/fusion-identity-context.js'
import { autoBootstrap } from '../lib/fusion-bootstrap.js'

const WORK = fileURLToPath(new URL('..', import.meta.url))
const SCRIPT = join(WORK, 'scripts', 'identity-life.mjs')
const temp = (p = 'fusion-wants-') => mkdtempSync(join(tmpdir(), p))
const pendingPath = (root, sea = 'main') => join(root, 'state', 'identity-life', sea + '.pending.jsonl')
const writePending = (root, sea, rows) => {
  mkdirSync(join(root, 'state', 'identity-life'), { recursive: true })
  writeFileSync(pendingPath(root, sea), rows.map((x) => JSON.stringify(x)).join('\n') + '\n')
}

function childEnv(home) {
  const env = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(DSH_|C2_|CONSCIOUSNESS_|SHITAI_|FUSE_)/.test(k)) continue
    env[k] = v
  }
  return { ...env, USERPROFILE: home, HOME: home, TMP: join(home, 'tmp'), TEMP: join(home, 'tmp'), C2_KERNEL: 'off', C2_FUSION_PANEL: '0' }
}

test('addWant: main 写 identity/wants.jsonl、去重、清 want pending（保留 self-due）、读端身份块可见', () => {
  const root = temp()
  try {
    ensureLayout(root)
    writeJsonAtomic(join(layout(root).identity, 'identity.json'), { version: 2, name: '甲', relationship: '并肩', tone: { address: '甲', style: 'x' }, boundaries: [], goals: [] })
    writePending(root, 'main', [{ kind: 'want', at: '2026-12-28T00:00:00Z', why: '旧待办' }, { kind: 'self-due', at: '2026-12-28T00:00:00Z', why: '今天还没自述' }])
    const r1 = addWant({ root, text: '想学摩托车', why: '一直想', source: 'test' })
    assert.equal(r1.ok, true)
    assert.equal(r1.deduped, false)
    assert.equal(r1.open, 1)
    assert.equal(r1.file, join(root, 'identity', 'wants.jsonl'))
    const rows = readJsonl(join(root, 'identity', 'wants.jsonl'))
    assert.equal(rows.length, 1)
    assert.equal(rows[0].text, '想学摩托车')
    assert.equal(rows[0].open, true)
    assert.equal(rows[0].done, false)
    // 清 want pending；self-due 保留
    const pend = readJsonl(pendingPath(root))
    assert.equal(pend.some((x) => x.kind === 'want'), false, 'want 待办被清')
    assert.equal(pend.some((x) => x.kind === 'self-due'), true, 'self-due 保留')
    // 去重：空白/尾标点不同也算同一条
    const r2 = addWant({ root, text: '  想学摩托车。 ' })
    assert.equal(r2.ok, true)
    assert.equal(r2.deduped, true)
    assert.equal(readJsonl(join(root, 'identity', 'wants.jsonl')).length, 1)
    // 读端：身份块列出未兑现想要
    const ctx = buildIdentityContext({ root, sea: 'main' })
    assert.match(ctx.text, /未兑现的想要/)
    assert.match(ctx.text, /想学摩托车/)
    assert.equal(ctx.wantsOpen, 1)
    // 列表
    const l = listWants({ root, sea: 'main' })
    assert.equal(l.ok, true)
    assert.equal(l.openCount, 1)
    assert.equal(l.total, 1)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('closeWant: 按 id/文本关闭 → open:false/done:true；读端不再列；清 want pending；可再次添加同文本', () => {
  const root = temp()
  try {
    ensureLayout(root)
    writeJsonAtomic(join(layout(root).identity, 'identity.json'), { version: 2, name: '甲', tone: { address: '甲', style: 'x' }, boundaries: [], goals: [] })
    const a = addWant({ root, text: '想学摩托车' })
    assert.equal(a.ok, true)
    writePending(root, 'main', [{ kind: 'want', at: '2026-12-28T00:00:00Z', why: '旧' }])
    const c = closeWant({ root, id: a.id, by: 'test' })
    assert.equal(c.ok, true)
    assert.equal(c.open, 0)
    const rows = readJsonl(join(root, 'identity', 'wants.jsonl'))
    assert.equal(rows[0].open, false)
    assert.equal(rows[0].done, true)
    assert.equal(rows[0].status, 'done')
    assert.equal(readJsonl(pendingPath(root)).some((x) => x.kind === 'want'), false, '关闭也清 want pending')
    const ctx = buildIdentityContext({ root, sea: 'main' })
    assert.equal(ctx.wantsOpen, 0)
    assert.equal(/想学摩托车/.test(ctx.text), false)
    // 已关闭后再添加同文本：允许（dedupe 只看 open）
    const a2 = addWant({ root, text: '想学摩托车' })
    assert.equal(a2.ok, true)
    assert.equal(a2.deduped, false)
    assert.equal(readJsonl(join(root, 'identity', 'wants.jsonl')).filter((w) => w.open !== false && w.done !== true).length, 1)
    // 按文本关闭（忽略尾标点）
    const c2 = closeWant({ root, text: '想学摩托车。' })
    assert.equal(c2.ok, true)
    assert.equal(listWants({ root }).openCount, 0)
    // 不存在返回错误
    assert.equal(closeWant({ root, text: '不存在' }).ok, false)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('addWant: 非 main 写 seas/<sea>/identity/wants.jsonl，不串 main；main 仍全局', () => {
  const root = temp()
  try {
    ensureLayout(root)
    ensureSea(root, 'beta', { name: '乙' })
    writeJsonAtomic(join(layout(root).identity, 'identity.json'), { version: 2, name: '甲', tone: { address: '甲', style: 'x' }, boundaries: [], goals: [] })
    writeJsonAtomic(join(layoutFor(root, 'beta').identity, 'identity.json'), { version: 1, name: '乙', tone: { address: '乙', style: 'x' }, boundaries: [], goals: [] })
    const b = addWant({ root, sea: 'beta', text: '带乙去海边' })
    assert.equal(b.ok, true)
    assert.equal(b.file, join(root, 'seas', 'beta', 'identity', 'wants.jsonl'))
    assert.equal(existsSync(join(root, 'seas', 'beta', 'identity', 'wants.jsonl')), true)
    assert.equal(existsSync(join(root, 'identity', 'wants.jsonl')), false, 'beta want 不写 main')
    const m = addWant({ root, text: '给 main 买猫粮' })
    assert.equal(m.ok, true)
    assert.equal(existsSync(join(root, 'identity', 'wants.jsonl')), true)
    const mb = buildIdentityContext({ root, sea: 'beta' })
    assert.match(mb.text, /带乙去海边/)
    assert.equal(/给 main 买猫粮/.test(mb.text), false)
    const mm = buildIdentityContext({ root, sea: 'main' })
    assert.match(mm.text, /给 main 买猫粮/)
    assert.equal(/带乙去海边/.test(mm.text), false)
    // 非 main 海不存在 → 拒绝
    assert.equal(addWant({ root, sea: 'ghost', text: 'x' }).ok, false)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('addWant: C2_WANTS=0 可关；force 可绕过；空/过长拒绝；close 不受关闸影响', () => {
  const root = temp()
  try {
    ensureLayout(root)
    ensureSea(root, 'beta', { name: '乙' })
    assert.equal(wantsOff({ C2_WANTS: '0' }), true)
    assert.equal(wantsOff({ SHITAI_WANTS: 'off' }), true)
    assert.equal(wantsOff({}), false)
    const a = addWant({ root, text: '被关掉', env: { C2_WANTS: '0' } })
    assert.equal(a.ok, false)
    assert.equal(a.skipped, 'wants_off')
    assert.equal(existsSync(join(root, 'identity', 'wants.jsonl')), false)
    const b = addWant({ root, text: '绕过', env: { C2_WANTS: '0' }, force: true })
    assert.equal(b.ok, true)
    assert.equal(addWant({ root, text: '' }).ok, false)
    assert.equal(addWant({ root, text: 'x'.repeat(501) }).ok, false)
    // close 在关闸下仍可执行
    const c = closeWant({ root, text: '绕过' })
    assert.equal(c.ok, true)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('CLI: identity-life.mjs --want / --wants / --want-done（临时 HOME + 显式 root，不碰 live）', () => {
  const home = temp('fusion-wants-home-')
  try {
    const root = join(home, 'newroot')
    ensureLayout(root)
    writeJsonAtomic(join(layout(root).identity, 'identity.json'), { version: 2, name: '甲', tone: { address: '甲', style: 'x' }, boundaries: [], goals: [] })
    const env = childEnv(home)
    const run = (...args) => spawnSync(process.execPath, [SCRIPT, '--root', root, ...args], { cwd: WORK, env, encoding: 'utf8', timeout: 30000 })
    const r1 = run('--want', '学一首新歌')
    assert.equal(r1.status, 0, 'stdout=' + r1.stdout + ' stderr=' + r1.stderr)
    const j1 = JSON.parse(r1.stdout)
    assert.equal(j1.ok, true)
    assert.equal(j1.want.text, '学一首新歌')
    assert.equal(readJsonl(join(root, 'identity', 'wants.jsonl')).length, 1)
    const r2 = run('--want', '学一首新歌。')
    assert.equal(r2.status, 0)
    assert.equal(JSON.parse(r2.stdout).deduped, true)
    const r3 = run('--wants')
    assert.equal(r3.status, 0)
    const j3 = JSON.parse(r3.stdout)
    assert.equal(j3.openCount, 1)
    const r4 = run('--want-done', '学一首新歌')
    assert.equal(r4.status, 0, r4.stdout + r4.stderr)
    assert.equal(JSON.parse(r4.stdout).open, 0)
    assert.equal(listWants({ root }).openCount, 0)
  } finally { rmSync(home, { recursive: true, force: true }) }
})

test('migration: 已迁移根 backfill 补 decay-tick/sea-scan 到 identity/；不覆盖 state/decay-tick；不迁敏感', () => {
  const home = temp('fusion-mig-d2-')
  try {
    const oldId = join(home, '.shitai')
    const oldRoot = join(home, '.dsh', 'consciousness-seas')
    const newRoot = join(home, '.dsh', 'consciousness')
    mkdirSync(join(oldRoot, 'main'), { recursive: true })
    mkdirSync(oldId, { recursive: true })
    writeJsonAtomic(join(oldRoot, 'main', 'data.json'), { points: [], edges: [] })
    writeFileSync(join(oldRoot, 'main', 'meta.json'), JSON.stringify({ name: 'main' }))
    // 旧身份基本文件 + 本轮两项
    writeFileSync(join(oldId, 'identity.json'), JSON.stringify({ version: 2, name: '甲', tone: { address: '甲' }, goals: [] }))
    writeFileSync(join(oldId, 'persona.json'), JSON.stringify({ text: '人格' }))
    writeFileSync(join(oldId, 'self.jsonl'), '')
    writeFileSync(join(oldId, 'narrative.jsonl'), '')
    writeFileSync(join(oldId, 'episodes.jsonl'), '')
    writeFileSync(join(oldId, 'identity.jsonl'), '')
    const oldDecay = JSON.stringify({ at: 1798417831536, decayed: 1088, backup: 'old.bak' })
    const oldScan = JSON.stringify({ fingerprint: 'abc123', at: '2026-12-16T03:34:30.260Z' })
    writeFileSync(join(oldId, 'decay-tick.json'), oldDecay)
    writeFileSync(join(oldId, 'sea-scan.json'), oldScan)
    // 敏感文件：一律不得迁
    writeFileSync(join(oldId, 'deepseek.key'), 'sk-secret')
    writeFileSync(join(oldId, 'token'), 'tok')
    writeFileSync(join(oldId, 'lease.json'), '{}')
    writeFileSync(join(oldId, 'provider.json'), '{}')
    writeFileSync(join(oldId, 'private-seed.json'), '{}')
    mkdirSync(join(oldId, 'private-home'), { recursive: true }); writeFileSync(join(oldId, 'private-home', 'identity.json'), '{}')
    mkdirSync(join(oldId, 'public-A'), { recursive: true }); writeFileSync(join(oldId, 'public-A', 'identity.json'), '{}')
    // 模拟已迁移的 new root：已有 main 数据/identity 和治理层 state/decay-tick.json（不同内容）
    const nl = ensureLayout(newRoot)
    writeJsonAtomic(join(nl.evidence, 'data.json'), { points: [], edges: [] })
    writeJsonAtomic(join(nl.identity, 'identity.json'), { version: 2, name: '甲', tone: { address: '甲' }, goals: [] })
    writeJsonAtomic(join(nl.identity, 'persona.json'), { text: '人格' })
    for (const f of ['self.jsonl', 'narrative.jsonl', 'episodes.jsonl', 'identity.jsonl']) writeFileSync(join(nl.identity, f), '')
    writeJsonAtomic(join(newRoot, 'state', 'decay-tick.json'), { governance: true, at: 1 })
    const govBefore = readFileSync(join(newRoot, 'state', 'decay-tick.json'), 'utf8')
    const rep = autoBootstrap({ home, oldRoot, oldId, newRoot, force: true, quietMs: 0 })
    assert.equal(rep.mode, 'already')
    assert.equal(readFileSync(join(nl.identity, 'decay-tick.json'), 'utf8'), oldDecay, '旧 decay-tick 补到 identity/')
    assert.equal(readFileSync(join(nl.identity, 'sea-scan.json'), 'utf8'), oldScan, '旧 sea-scan 补到 identity/')
    assert.equal(readFileSync(join(newRoot, 'state', 'decay-tick.json'), 'utf8'), govBefore, '治理层 state/decay-tick 不被覆盖')
    for (const f of ['deepseek.key', 'token', 'lease.json', 'provider.json', 'private-seed.json']) {
      assert.equal(existsSync(join(nl.identity, f)), false, f + ' 不得进新根 identity')
    }
    assert.equal(existsSync(join(newRoot, 'private-home')), false)
    assert.equal(existsSync(join(newRoot, 'public-A')), false)
    // 不覆盖已有：改 identity/decay-tick 后再跑，仍是改后的
    writeFileSync(join(nl.identity, 'decay-tick.json'), '{"already":"new"}')
    autoBootstrap({ home, oldRoot, oldId, newRoot, force: true, quietMs: 0 })
    assert.equal(readFileSync(join(nl.identity, 'decay-tick.json'), 'utf8'), '{"already":"new"}', '已有 identity/decay-tick 不覆盖')
  } finally { rmSync(home, { recursive: true, force: true }) }
})

test('migration: 首次全量迁移也带 decay-tick/sea-scan；备份白名单含两项', () => {
  const home = temp('fusion-mig-d2b-')
  try {
    const oldId = join(home, '.shitai')
    const oldRoot = join(home, '.dsh', 'consciousness-seas')
    const newRoot = join(home, '.dsh', 'consciousness')
    mkdirSync(join(oldRoot, 'main'), { recursive: true })
    mkdirSync(oldId, { recursive: true })
    writeJsonAtomic(join(oldRoot, 'main', 'data.json'), { points: [], edges: [] })
    writeFileSync(join(oldRoot, 'main', 'meta.json'), JSON.stringify({ name: 'main' }))
    for (const [f, v] of Object.entries({
      'identity.json': JSON.stringify({ version: 2, name: '甲', tone: { address: '甲' }, goals: [] }),
      'persona.json': JSON.stringify({ text: '人格' }),
      'self.jsonl': '', 'narrative.jsonl': '', 'episodes.jsonl': '', 'identity.jsonl': '',
      'decay-tick.json': '{"at":1}', 'sea-scan.json': '{"fingerprint":"f"}',
    })) writeFileSync(join(oldId, f), v)
    const rep = autoBootstrap({ home, oldRoot, oldId, newRoot, force: true, quietMs: 0 })
    assert.equal(rep.mode, 'migrated')
    assert.equal(readFileSync(join(newRoot, 'identity', 'decay-tick.json'), 'utf8'), '{"at":1}')
    assert.equal(readFileSync(join(newRoot, 'identity', 'sea-scan.json'), 'utf8'), '{"fingerprint":"f"}')
    const bk = join(rep.backup, 'shitai')
    assert.equal(existsSync(join(bk, 'decay-tick.json')), true)
    assert.equal(existsSync(join(bk, 'sea-scan.json')), true)
  } finally { rmSync(home, { recursive: true, force: true }) }
})
