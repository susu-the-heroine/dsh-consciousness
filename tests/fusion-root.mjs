import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  resolveRoot, layout, ensureLayout, acquireWriteLock, heartbeatWriteLock, releaseWriteLock,
  lockState, loadIdentity, coreDiff, writeJsonAtomic, readJson, LOCK_TTL_MS, CORE_IDENTITY_FIELDS,
  layoutFor, listSeas, isSafeSeaName,
} from '../lib/fusion-root.js'

const temp = () => mkdtempSync(join(tmpdir(), 'fusion-root-'))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

test('resolveRoot: explicit CONSCIOUSNESS_HOME wins; default is new root not legacy', () => {
  const r = resolveRoot({ CONSCIOUSNESS_HOME: 'X:/sandbox-root' })
  assert.match(r, /sandbox-root/)
  const d = resolveRoot({})
  assert.match(d.replace(/\\/g, '/'), /\.dsh\/consciousness$/)
  assert.ok(!/consciousness-seas|\.shitai/.test(d))
})

test('layout/ensureLayout: three namespaces + ops + state', () => {
  const root = temp()
  try {
    ensureLayout(root)
    const l = layout(root)
    assert.match(l.evidence.replace(/\\/g, '/'), /seas\/main$/)
    assert.match(l.identity.replace(/\\/g, '/'), /identity$/)
    assert.match(l.ledger.replace(/\\/g, '/'), /ledger$/)
    assert.match(l.turns.replace(/\\/g, '/'), /ops\/turns$/)
    assert.match(l.lock.replace(/\\/g, '/'), /ops\/write-lock\.json$/)
    assert.match(l.state.replace(/\\/g, '/'), /state$/)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('多海读名：中文旧海可读/可列，路径穿越与非法名拒绝', () => {
  const root = temp()
  try {
    ensureLayout(root)
    const l = layoutFor(root, '演示沙箱')
    assert.match(l.evidence.replace(/\\/g, '/'), /seas\/演示沙箱$/)
    assert.match(l.identity.replace(/\\/g, '/'), /seas\/演示沙箱\/identity$/)
    mkdirSync(l.evidence, { recursive: true }); mkdirSync(l.identity, { recursive: true })
    writeJsonAtomic(join(l.evidence, 'data.json'), { points: [{ id: 1 }, { id: 2 }], edges: [] })
    writeJsonAtomic(join(l.evidence, 'meta.json'), { name: '演示沙箱', createdAt: 1796000000000, colorIndex: 1 })
    writeJsonAtomic(join(l.identity, 'identity.json'), { version: 1, name: '大肥鱼' })
    const seas = listSeas(root)
    const cn = seas.find((s) => s.sea === '演示沙箱')
    assert.ok(cn, '中文海要出现在 listSeas')
    assert.equal(cn.cards, 2)
    assert.equal(cn.metaName, '演示沙箱')
    assert.equal(cn.identityName, '大肥鱼')
    assert.equal(cn.colorIndex, 1)
    assert.equal(cn.accent.name, '月白')
    assert.equal(seas.find((s) => s.sea === 'main').metaName, 'main')
    assert.equal(loadIdentity(root, '演示沙箱').identity.name, '大肥鱼')

    // 宽判定：中文/大写合法；空、空白、点、穿越、非法字符、控制字符、设备名、超长非法
    for (const ok of ['演示沙箱', 'Promo-Demo', 'old-two', '旧海_2', 'A1']) assert.equal(isSafeSeaName(ok), true, ok)
    for (const bad of ['', ' ', '..', '../x', 'a/b', 'a\\b', 'a:b', 'a*b', 'a?b', 'a"b', 'a<b', 'a>b', 'a|b', 'bad..name', 'Bad Name', '.hidden', 'trail.', 'x'.repeat(65), 'CON', 'a\u0000b', 'a\nb']) assert.equal(isSafeSeaName(bad), false, JSON.stringify(bad))
    // layoutFor 的 '' 沿用旧 API 默认回 main，不在“非法”列表；其余非法名必须抛
    assert.equal(layoutFor(root, '').evidence, layout(root).evidence)
    for (const bad of ['../x', 'a/b', '..', 'bad..name', 'x'.repeat(65)]) assert.throws(() => layoutFor(root, bad), /非法海名/)

    // listSeas 不列非法名目录
    mkdirSync(join(root, 'seas', 'bad..name'), { recursive: true })
    writeJsonAtomic(join(root, 'seas', 'bad..name', 'data.json'), { points: [{ id: 1 }], edges: [] })
    assert.equal(listSeas(root).some((s) => s.sea === 'bad..name'), false)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('write lock: active exclusive, second readonly/refused, stale takeover, release', () => {
  const root = temp()
  try {
    ensureLayout(root)
    const a = acquireWriteLock(root, { pid: process.pid, clientId: 'dsh' })
    assert.equal(a.ok, true)
    assert.equal(a.mode, 'active')
    assert.equal(lockState(root).held, true)

    const b = acquireWriteLock(root, { pid: process.pid + 999999, clientId: 'other' })
    assert.equal(b.ok, false)
    assert.equal(b.mode, 'readonly')
    assert.equal(b.reason, 'lock-held')

    const ro = acquireWriteLock(root, { pid: process.pid + 999999, clientId: 'other', mode: 'readonly' })
    assert.equal(ro.ok, true)
    assert.equal(ro.mode, 'readonly')

    // stale lock: expired timestamp + dead pid
    const expired = acquireWriteLock(root, { pid: process.pid + 999999, clientId: 'ghost', takeover: true, now: 1000 })
    assert.equal(expired.ok, true)
    const staleCheck = lockState(root, 1000 + LOCK_TTL_MS + 1)
    assert.equal(staleCheck.held, false)
    assert.equal(staleCheck.stale, true)
    const take = acquireWriteLock(root, { pid: process.pid, clientId: 'dsh', takeover: true, now: 1000 + LOCK_TTL_MS + 2 })
    assert.equal(take.ok, true)
    assert.equal(take.mode, 'active')

    // wrong pid cannot heartbeat/release; holder can
    const bad = heartbeatWriteLock(root, { pid: process.pid + 12345 })
    assert.equal(bad.ok, false)
    const hb = heartbeatWriteLock(root, { pid: process.pid })
    assert.equal(hb.ok, true)
    assert.equal(hb.lock.pid, process.pid)
    const rel = releaseWriteLock(root, { pid: process.pid })
    assert.equal(rel.ok, true)
    assert.equal(lockState(root).held, false)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('loadIdentity: reads identity/persona/history/current self without provider/key', () => {
  const root = temp()
  try {
    const l = ensureLayout(root)
    writeJsonAtomic(join(l.identity, 'identity.json'), { version: 3, name: '阿甲', goals: ['g1'], updatedAt: '2026-12-27T00:00:00Z' })
    writeJsonAtomic(join(l.identity, 'persona.json'), { text: '人格档文本', updatedAt: '2026-12-27T00:00:00Z' })
    writeFileSync(join(l.identity, 'identity.jsonl'), [
      JSON.stringify({ version: 1, basis: ['e1'], at: '2026-12-01T00:00:00Z' }),
      JSON.stringify({ version: 2, basis: ['e2'], at: '2026-12-02T00:00:00Z' }),
    ].join('\n') + '\n')
    writeFileSync(join(l.identity, 'self.jsonl'), [
      JSON.stringify({ id: 's1', text: '旧自述', selfAt: '2026-12-01T00:00:00Z', superseded: true }),
      JSON.stringify({ id: 's2', text: '现行自述', selfAt: '2026-12-02T00:00:00Z' }),
    ].join('\n') + '\n')
    const out = loadIdentity(root)
    assert.equal(out.identity.name, '阿甲')
    assert.equal(out.version, 3)
    assert.equal(out.history.length, 2)
    assert.equal(out.persona.text, '人格档文本')
    assert.equal(out.selfs.length, 2)
    assert.equal(out.activeSelf.text, '现行自述')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('coreDiff: protected identity changes detected; tone.style is not core', () => {
  const before = { name: '阿甲', relationship: '老板', goals: ['a'], tone: { style: '短', address: '你' } }
  assert.deepEqual(coreDiff(before, { ...before, name: '阿乙' }), ['name'])
  assert.deepEqual(coreDiff(before, { ...before, tone: { ...before.tone, style: '更短' } }), [])
  assert.deepEqual(coreDiff(before, { ...before, goals: ['a', 'b'] }), ['goals'])
  assert.deepEqual(coreDiff(before, { ...before, name: '阿乙', boundaries: ['不劝烟'] }), ['name', 'boundaries'])
  assert.equal(CORE_IDENTITY_FIELDS.includes('tone'), false)
})

test('atomic json roundtrip', () => {
  const root = temp()
  try {
    const p = join(root, 'x', 'y.json')
    writeJsonAtomic(p, { a: 1, b: '中文' })
    assert.deepEqual(readJson(p), { a: 1, b: '中文' })
    assert.equal(readJson(join(root, 'missing.json'), 'fallback'), 'fallback')
  } finally { rmSync(root, { recursive: true, force: true }) }
})
