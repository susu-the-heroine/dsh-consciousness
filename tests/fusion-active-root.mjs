/** 统一活动根（2026-12-28）：resolveActiveRoot 规则、live binding、旧引擎迁移后读新根、
 *  deferred/未迁移回退旧根、session 绑定表/自述/身份档跟着根走。
 * 全部用临时 HOME/root；不读真 HOME、不写 live。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  resolveActiveRoot, resolveRoot, hasNewRootData, hasLegacyData, isSampleSea,
  ensureLayout, writeJsonAtomic, layoutFor,
} from '../lib/fusion-root.js'
import {
  refreshActiveRoot, SEAS_DIR, BACKUP_DIR, NEW_ROOT, USING_NEW_ROOT, ROOT_SOURCE, ACTIVE_ROOT, FALLBACK_SEAS_DIR,
} from '../lib/paths.js'
import { seaOfSession, bindSession } from '../lib/session.js'
import { selfForInject } from '../lib/self-note.js'
import { buildIdentityContext } from '../lib/fusion-identity-context.js'
import { readSea } from '../lib/store.js'
import { startupBootstrap } from '../lib/fusion-bootstrap.js'

const temp = () => mkdtempSync(join(tmpdir(), 'c2-active-root-'))
const jw = (f, o) => { mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, JSON.stringify(o), 'utf8') }
const w = (f, t) => { mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, t, 'utf8') }
const ENV_KEYS = ['USERPROFILE', 'HOME', 'CONSCIOUSNESS_HOME']

function useHome(home) {
  const saved = {}; for (const k of ENV_KEYS) saved[k] = process.env[k]
  process.env.USERPROFILE = home; process.env.HOME = home
  delete process.env.CONSCIOUSNESS_HOME
  refreshActiveRoot()
  return () => {
    for (const k of ENV_KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k] }
    refreshActiveRoot({ ...process.env, CONSCIOUSNESS_HOME: join(home, '__c2_reset_nonexistent__') })
  }
}

test('resolveActiveRoot：显式 env 永远优先且不回退；新根有数据 → 新根；只旧根有数据 → 旧根；两边空 → 旧根起步', () => {
  const home = temp()
  try {
    const oldRoot = join(home, '.dsh', 'consciousness-seas')
    const newRoot = join(home, '.dsh', 'consciousness')
    const legacyId = join(home, '.shitai')
    // 两边空
    let a = resolveActiveRoot({}, { home })
    assert.equal(a.source, 'empty')
    assert.equal(a.root, oldRoot)
    assert.equal(a.seasDir, oldRoot)
    assert.equal(a.backupDir, join(home, '.dsh', 'consciousness-backups'))
    assert.equal(a.identityDir, legacyId)
    assert.equal(a.usingNew, false)
    assert.equal(a.explicit, false)
    assert.equal(a.fallbackSeasDir, join(newRoot, 'seas'))

    // 旧根有数据 → 回退旧根
    jw(join(oldRoot, 'main', 'data.json'), { points: [{ id: 1, title: '老卡' }], edges: [] })
    a = resolveActiveRoot({}, { home })
    assert.equal(a.source, 'legacy')
    assert.equal(a.root, oldRoot)
    assert.equal(a.seasDir, oldRoot)
    assert.equal(a.usingNew, false)
    assert.equal(a.fallbackSeasDir, join(newRoot, 'seas'))

    // 新根有数据 → 新根优先
    jw(join(newRoot, 'seas', 'main', 'data.json'), { points: [{ id: 1, title: '新卡' }], edges: [] })
    a = resolveActiveRoot({}, { home })
    assert.equal(a.source, 'new')
    assert.equal(a.root, newRoot)
    assert.equal(a.seasDir, join(newRoot, 'seas'))
    assert.equal(a.backupDir, join(newRoot, 'backups'))
    assert.equal(a.identityDir, join(newRoot, 'identity'))
    assert.equal(a.usingNew, true)
    assert.equal(a.fallbackSeasDir, oldRoot, '新根找不到某片海时可回退旧根')

    // 显式 CONSCIOUSNESS_HOME → 永远用它，不回退（沙箱隔离）
    const sandbox = join(home, 'sandbox-root')
    a = resolveActiveRoot({ CONSCIOUSNESS_HOME: sandbox }, { home })
    assert.equal(a.source, 'env')
    assert.equal(a.explicit, true)
    assert.equal(a.root, sandbox)
    assert.equal(a.seasDir, join(sandbox, 'seas'))
    assert.equal(a.backupDir, join(sandbox, 'backups'))
    assert.equal(a.fallbackSeasDir, '', '显式 env 沙箱不回退真 HOME')

    // resolveRoot 仍只指“新根”（显式 env 或当前 HOME 的默认新根）
    assert.match(resolveRoot({}).replace(/\\/g, '/'), /\.dsh\/consciousness$/)
    assert.equal(resolveRoot({ CONSCIOUSNESS_HOME: sandbox }), sandbox)
  } finally { rmSync(home, { recursive: true, force: true }) }
})

test('sample-* 不算“已有数据”：新根只有 sample 不判新根；旧根只有 sample 不算老用户', () => {
  const home = temp()
  try {
    const oldRoot = join(home, '.dsh', 'consciousness-seas')
    const newRoot = join(home, '.dsh', 'consciousness')
    assert.equal(isSampleSea('sample-demo'), true)
    assert.equal(isSampleSea('main'), false)
    jw(join(newRoot, 'seas', 'sample-demo', 'data.json'), { points: [], edges: [] })
    assert.equal(hasNewRootData(newRoot), false, '新根只有 sample-* 不算有数据')
    assert.equal(resolveActiveRoot({}, { home }).source, 'empty')
    jw(join(oldRoot, 'sample-demo', 'data.json'), { points: [], edges: [] })
    assert.equal(hasLegacyData(home), false, '旧根只有 sample-* 不算老用户数据')
    assert.equal(resolveActiveRoot({}, { home }).source, 'empty')
    // 旧根有 main（或旧胎）才算老用户
    jw(join(oldRoot, 'main', 'data.json'), { points: [{ id: 1 }], edges: [] })
    assert.equal(hasLegacyData(home), true)
    assert.equal(resolveActiveRoot({}, { home }).source, 'legacy')
  } finally { rmSync(home, { recursive: true, force: true }) }
})

test('live binding：refreshActiveRoot 后 SEAS_DIR/BACKUP_DIR/NEW_ROOT/USING_NEW_ROOT 同步切；老引擎 readSea 跟着走', () => {
  const home = temp()
  const restore = useHome(home)
  try {
    const oldRoot = join(home, '.dsh', 'consciousness-seas')
    const newRoot = join(home, '.dsh', 'consciousness')
    jw(join(oldRoot, 'main', 'data.json'), { version: 3, points: [{ id: 1, title: '旧根卡', text: '旧' }], edges: [] })
    refreshActiveRoot()
    assert.equal(ROOT_SOURCE, 'legacy')
    assert.equal(SEAS_DIR, oldRoot)
    assert.equal(BACKUP_DIR, join(home, '.dsh', 'consciousness-backups'))
    assert.equal(USING_NEW_ROOT, false)
    assert.equal(NEW_ROOT, '')
    assert.equal(readSea('main').points[0].title, '旧根卡', '未迁移时老引擎读旧根')

    // 模拟 autoBootstrap：旧根静默、新根建好
    const rep = startupBootstrap({ env: { ...process.env, USERPROFILE: home, HOME: home, CONSCIOUSNESS_HOME: '' }, home, force: true })
    assert.equal(rep.mode, 'migrated')
    refreshActiveRoot()
    assert.equal(ROOT_SOURCE, 'new')
    assert.equal(ACTIVE_ROOT, newRoot)
    assert.equal(SEAS_DIR, join(newRoot, 'seas'))
    assert.equal(BACKUP_DIR, join(newRoot, 'backups'))
    assert.equal(USING_NEW_ROOT, true)
    assert.equal(NEW_ROOT, newRoot)
    assert.equal(FALLBACK_SEAS_DIR, oldRoot)
    assert.equal(readSea('main').points[0].title, '旧根卡', '迁移后老引擎读新根（数据是迁过来的）')

    // 迁移后老引擎新写：落新根，旧根不动
    jw(join(newRoot, 'seas', 'main', 'data.json'), { version: 3, points: [{ id: 1, title: '旧根卡', text: '旧' }, { id: 2, title: '新根新写卡', text: '新' }], edges: [] })
    assert.equal(readSea('main').points.length, 2)
    assert.equal(readFileSync(join(oldRoot, 'main', 'data.json'), 'utf8').includes('新根新写卡'), false, '旧根不能再被写')
  } finally { restore(); rmSync(home, { recursive: true, force: true }) }
})

test('deferred（旧根刚被写）→ 不回退新根：startupBootstrap deferred，活动根仍旧根、旧数据可读', () => {
  const home = temp()
  const restore = useHome(home)
  try {
    const oldRoot = join(home, '.dsh', 'consciousness-seas')
    jw(join(oldRoot, 'main', 'data.json'), { version: 3, points: [{ id: 1, title: '刚写的旧卡', text: 'x' }], edges: [] })
    const rep = startupBootstrap({ env: { ...process.env, USERPROFILE: home, HOME: home, CONSCIOUSNESS_HOME: '' }, home })
    assert.equal(rep.mode, 'deferred')
    assert.equal(rep.deferred, true)
    refreshActiveRoot()
    assert.equal(USING_NEW_ROOT, false)
    assert.equal(SEAS_DIR, oldRoot)
    assert.equal(readSea('main').points[0].title, '刚写的旧卡')
    assert.equal(existsSync(join(home, '.dsh', 'consciousness', 'seas', 'main', 'data.json')), false)
  } finally { restore(); rmSync(home, { recursive: true, force: true }) }
})

test('session 绑定表跟着活动根走：新根 state/bindings.json vs 旧根 consciousness-bindings.json（不再顶层钉死）', () => {
  const home = temp()
  const restore = useHome(home)
  try {
    const oldRoot = join(home, '.dsh', 'consciousness-seas')
    const newRoot = join(home, '.dsh', 'consciousness')
    // 旧根绑定表 + 旧数据（让活动根先落在旧根）
    jw(join(oldRoot, 'main', 'data.json'), { points: [{ id: 1 }], edges: [] })
    jw(join(home, '.dsh', 'consciousness-bindings.json'), { bySid: { 'w-old': { sea: 'old-sea', at: Date.now() } } })
    refreshActiveRoot()
    assert.equal(seaOfSession('w-old'), 'old-sea', '旧根模式读旧绑定表')
    // 迁移后切新根：绑定表在新根 state/bindings.json
    ensureLayout(newRoot)
    jw(join(newRoot, 'seas', 'main', 'data.json'), { points: [{ id: 1 }], edges: [] })
    jw(join(newRoot, 'state', 'bindings.json'), { v: 1, bySid: { 'w-new': { sea: 'new-sea', at: Date.now() } } })
    refreshActiveRoot()
    assert.equal(USING_NEW_ROOT, true)
    assert.equal(seaOfSession('w-new'), 'new-sea', '新根模式读新根绑定表')
    assert.equal(seaOfSession('w-old'), 'main', '旧绑定表里的窗口在新根模式不再命中')
    // 写绑定也落新根
    assert.equal(bindSession('xiaoming', 'w-bind'), true)
    const b = JSON.parse(readFileSync(join(newRoot, 'state', 'bindings.json'), 'utf8'))
    assert.equal(b.bySid['w-bind'].sea, 'xiaoming')
    assert.equal(existsSync(join(home, '.dsh', 'consciousness-bindings.json')) && JSON.parse(readFileSync(join(home, '.dsh', 'consciousness-bindings.json'), 'utf8')).bySid['w-bind'], undefined, '不能再写旧绑定表')
  } finally { restore(); rmSync(home, { recursive: true, force: true }) }
})

test('自述注入跟着活动根：迁移后不需要 CONSCIOUSNESS_HOME 也读新根 identity/self.jsonl', () => {
  const home = temp()
  const restore = useHome(home)
  try {
    const oldRoot = join(home, '.dsh', 'consciousness-seas')
    const newRoot = join(home, '.dsh', 'consciousness')
    jw(join(oldRoot, 'main', 'data.json'), { points: [{ id: 1, kind: 'self', text: '旧海自述', born: 1700000000000 }], edges: [] })
    refreshActiveRoot()
    assert.equal(selfForInject('main').text, '旧海自述', '未迁移时读旧海')
    ensureLayout(newRoot)
    jw(join(newRoot, 'identity', 'identity.json'), { version: 1, name: '新根' })
    w(join(newRoot, 'identity', 'self.jsonl'), JSON.stringify({ id: 's1', text: '新根自述', selfAt: '2026-12-28T00:00:00Z' }) + '\n')
    refreshActiveRoot()
    assert.equal(USING_NEW_ROOT, true)
    assert.equal(selfForInject('main').text, '新根自述', '迁移后无 env 也读新根自述')
  } finally { restore(); rmSync(home, { recursive: true, force: true }) }
})

test('身份档回退：默认新根没有胎、旧根 ~/.shitai 有 → 只读回退；显式 root / 显式 CONSCIOUSNESS_HOME 不回退', () => {
  const home = temp()
  const restore = useHome(home)
  try {
    const oldId = join(home, '.shitai')
    jw(join(oldId, 'identity.json'), { version: 2, name: '老胎名', tone: { address: '老称呼' } })
    w(join(oldId, 'persona.json'), JSON.stringify({ text: '老胎人格档' }))
    // 新根（默认）还没有 identity
    const def = buildIdentityContext({ sea: 'main' })
    assert.equal(def.source, 'old-id-fallback')
    assert.ok(def.text.includes('老胎名') || def.text.includes('老称呼'), '默认根缺失时应回退读 ~/.shitai: ' + def.text.slice(0, 80))
    assert.ok(def.text.includes('老胎人格档'))

    // 显式传另一个 root（测试隔离）：绝不回退到真 HOME / 老胎
    const other = temp()
    try {
      ensureLayout(other)
      const ex = buildIdentityContext({ root: other, sea: 'main' })
      assert.notEqual(ex.source, 'old-id-fallback')
      assert.ok(!ex.text.includes('老胎名'))
    } finally { rmSync(other, { recursive: true, force: true }) }

    // 显式 CONSCIOUSNESS_HOME（沙箱）：不回退
    const sandbox = temp()
    try {
      ensureLayout(sandbox)
      process.env.CONSCIOUSNESS_HOME = sandbox
      const sb = buildIdentityContext({ sea: 'main' })
      assert.notEqual(sb.source, 'old-id-fallback')
      assert.ok(!sb.text.includes('老胎名'))
    } finally {
      delete process.env.CONSCIOUSNESS_HOME
      rmSync(sandbox, { recursive: true, force: true })
    }
  } finally { restore(); rmSync(home, { recursive: true, force: true }) }
})

test('身份档回退：新根有胎 → 读新根（不回退）；旧胎只作 deferred/未迁兜底', () => {
  const home = temp()
  const restore = useHome(home)
  try {
    const newRoot = join(home, '.dsh', 'consciousness')
    const oldId = join(home, '.shitai')
    jw(join(oldId, 'identity.json'), { version: 1, name: '老胎' })
    jw(join(newRoot, 'identity', 'identity.json'), { version: 3, name: '新胎', tone: { address: '新称呼' } })
    const r = buildIdentityContext({ sea: 'main' })
    assert.equal(r.source, 'new-root/identity')
    assert.ok(r.text.includes('新胎'), '新根有胎就不回退')
    assert.ok(!r.text.includes('老胎'))
  } finally { restore(); rmSync(home, { recursive: true, force: true }) }
})
