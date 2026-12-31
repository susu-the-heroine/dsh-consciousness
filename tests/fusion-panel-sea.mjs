#!/usr/bin/env node
/**
 * 面板按海 · 建海 · 导出恢复 回归（2026-12-28）
 * ================================================
 * 覆盖 task-154（P0-4 面板读 inject.log / P1-4 克隆胎漏 episodes / P1-6 导出恢复只带记忆）
 * 以及迁移 deferred 时非 main 旧海的只读回退：
 *
 *   1. inject.log 读端按海：显式 sea 只收当前海；无 sea 老行只 main 收；
 *      main 读本机全局 inject.log；非 main 只读 seas/<sea>/inject.log；alpha/beta 不串 main。
 *   2. createSea({from}) 白名单补齐 episodes.jsonl / proposals.jsonl；非白名单不复制；
 *      无 from 仍是空白胎；from main 也只带白名单。
 *   3. 导出/恢复最小闭环：bin/sea-export.mjs 旧字段不变，新增 data（整份 data.json）+
 *      fetus（7 个胎文件原文）；bin/sea-restore.mjs 认 mirror / 整包 / 旧 memories；
 *      --with-fetus 只补缺、不覆盖已有；额外私有文件不导出。
 *   4. 迁移 deferred：默认新根没有旧非 main 海数据/胎、active source=legacy 时，
 *      v04 只读回退旧根 ~/.dsh/consciousness-seas/<海>；旧非 main 海没有本海胎就显示
 *      旧海名做中性空白胎，不继承旧全局胎；显式 root / CONSCIOUSNESS_HOME 不回退；
 *      旧根全程不写。
 *
 * 隔离：子进程用临时 HOME（+ 临时 CONSCIOUSNESS_HOME 时显式指定），不读 live/真新根；
 *       CLI 测试也只在临时目录里跑。
 *
 * 用法：node --test tests/fusion-panel-sea.mjs
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const SELF = fileURLToPath(import.meta.url)
const WORK = resolve(fileURLToPath(new URL('..', import.meta.url)))
const CHILD = 'FUSE_PANEL_SEA_CASE'
const ID_FILES = ['identity.json', 'identity.jsonl', 'persona.json', 'self.jsonl', 'narrative.jsonl', 'episodes.jsonl', 'proposals.jsonl']

const P = (id, title, text, extra = {}) => ({ id, title, text, kind: 'fact', strength: 5, born: 1700000000000, ...extra })
const jw = (f, o) => { mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, JSON.stringify(o), 'utf8') }
const jlw = (f, rows) => { mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, rows.map((x) => JSON.stringify(x)).join('\n') + '\n', 'utf8') }
const wt = (f, t) => { mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, t, 'utf8') }
const treeHash = (dir) => {
  let h = ''
  const walk = (p) => {
    for (const n of readdirSync(p).sort()) {
      const f = join(p, n)
      let st = null
      try { st = statSync(f) } catch { continue }
      if (st.isDirectory()) walk(f)
      else h += n + ':' + readFileSync(f, 'utf8').length + ':' + readFileSync(f, 'utf8') + ';'
    }
  }
  walk(dir)
  return h
}

function cleanEnv(home, extra = {}) {
  const env = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(DSH_|C2_|CONSCIOUSNESS_|FUSE_PANEL_SEA_)/.test(k)) continue
    env[k] = v
  }
  return {
    ...env,
    USERPROFILE: home, HOME: home,
    C2_LEGACY_HOME: home, // 2026-12-28 G12：这些用例按「旧全局在临时 HOME」断言
    TMP: join(home, 'tmp'), TEMP: join(home, 'tmp'),
    C2_NO_MONITOR: '1', C2_NO_WARM: '1', C2_NO_VECTOR_BACKFILL: '1',
    C2_NO_REFUSAL_LOG: '1', C2_KERNEL: 'off', C2_FUSION_PANEL: '0',
    DSH_AUTO_WRITE: '0', DSH_AUTO_EXTRACT: '0', DSH_SQLITE_MIRROR: '0',
    DSH_WRITER: 'js', C2_BACKUP_PRUNE: '0',
    ...extra,
  }
}

function runNode(args, { home, root, extra = {} } = {}) {
  const env = cleanEnv(home, { ...(root ? { CONSCIOUSNESS_HOME: root } : {}), ...extra })
  return spawnSync(process.execPath, args, { cwd: WORK, env, encoding: 'utf8', timeout: 120000, windowsHide: true, maxBuffer: 64 * 1024 * 1024 })
}

function runCase(name, { home, extra = {} } = {}) {
  const h = home || mkdtempSync(join(tmpdir(), 'fps-case-'))
  mkdirSync(join(h, 'tmp'), { recursive: true })
  const r = spawnSync(process.execPath, [SELF], {
    cwd: WORK, env: cleanEnv(h, { [CHILD]: name, ...extra }), encoding: 'utf8', timeout: 120000, windowsHide: true, maxBuffer: 64 * 1024 * 1024,
  })
  const line = String(r.stdout || '').split(/\r?\n/).filter((x) => x.startsWith('__RESULT__')).pop()
  let res = null
  try { res = JSON.parse(String(line || '').slice('__RESULT__'.length)) } catch {}
  if (r.status !== 0 || !res || res.ok !== true) {
    throw new Error(name + ' 子进程失败（status=' + r.status + '）：' + String(r.stderr || r.stdout || '').slice(-3000))
  }
  return res
}

/* ============================== 子进程实现 ============================== */
async function child() {
  const name = process.env[CHILD]
  const home = process.env.USERPROFILE
  const root = process.env.CONSCIOUSNESS_HOME || ''
  assert.equal(resolve(String(home)).toLowerCase(), resolve(homedir()).toLowerCase(), 'homedir() 没落到临时 HOME')
  const out = []
  const ok = (cond, msg) => { out.push(msg); assert.ok(cond, msg) }

  if (name === 'inject-log') {
    const { ensureLayout, ensureSea, layoutFor } = await import('../lib/fusion-root.js')
    const { buildData } = await import('../lib/fusion-v04.js')
    const newRoot = join(home, '.dsh', 'consciousness')
    ensureLayout(newRoot)
    ensureSea(newRoot, 'alpha', { name: '甲' })
    ensureSea(newRoot, 'beta', { name: '乙' })
    jw(join(layoutFor(newRoot, 'main').evidence, 'data.json'), { points: [P(1, '主卡', '主')], edges: [] })
    jw(join(layoutFor(newRoot, 'alpha').evidence, 'data.json'), { points: [P(1, '甲卡', '甲')], edges: [] })
    jw(join(layoutFor(newRoot, 'beta').evidence, 'data.json'), { points: [P(1, '乙卡', '乙')], edges: [] })

    // 全局 inject.log：main 显式 + main 老行（无 sea）+ alpha/beta 显式；最后一条是 beta（不该被 main 收）
    jlw(join(home, '.dsh', 'consciousness-inject.log'), [
      { t: 1000, sea: 'main', q: 'main 显式问题', rows: [{ id: 1, w: ['主卡'] }] },
      { t: 4000, sea: 'alpha', q: 'alpha 写进全局的问题', rows: [{ id: 1, w: ['甲卡'] }] },
      { t: 5000, q: 'main 老行问题', rows: [{ id: 1, w: ['主卡'] }] },
      { t: 9000, sea: 'beta', q: 'beta 写进全局的问题', rows: [{ id: 1, w: ['乙卡'] }] },
    ])
    const M = buildData({ root: newRoot, sea: 'main', proposalRoot: newRoot, turnRoot: newRoot })
    ok(M.TURN_REAL.q === 'main 老行问题', 'main 收自己显式/无 sea 老行，且不把更晚的 beta 行当自己的（实际 q=' + M.TURN_REAL.q + '）')
    ok(!M.TURN_REAL.q.includes('beta') && !M.TURN_REAL.q.includes('alpha'), 'main 面板不串 alpha/beta 的 inject 行')
    ok(M.TURN_REAL.rows.length === 1 && M.TURN_REAL.rows[0].id === 1, 'main 候选行来自 main 自己那条')

    // 非 main 只读本海 inject.log；显式别的海/无 sea 老行都不收
    jlw(join(newRoot, 'seas', 'alpha', 'inject.log'), [
      { t: 6000, sea: 'alpha', q: 'alpha 自己的问题', rows: [{ id: 1, w: ['甲卡'] }] },
      { t: 7000, sea: 'main', q: 'main 混进 alpha 文件', rows: [{ id: 1, w: ['主卡'] }] },
      { t: 8000, q: '无 sea 混进 alpha 文件', rows: [{ id: 1, w: ['甲卡'] }] },
      { t: 9000, sea: 'beta', q: 'beta 混进 alpha 文件', rows: [{ id: 1, w: ['乙卡'] }] },
    ])
    const A = buildData({ root: newRoot, sea: 'alpha', proposalRoot: newRoot, turnRoot: newRoot })
    ok(A.TURN_REAL.q === 'alpha 自己的问题', 'alpha 只收显式 sea=alpha 的本海行（实际 q=' + A.TURN_REAL.q + '）')
    ok(!A.TURN_REAL.q.includes('main') && !A.TURN_REAL.q.includes('无 sea') && !A.TURN_REAL.q.includes('beta'), 'alpha 面板不串 main/旧无 sea/beta 行')

    // beta 的本海文件里只有无 sea 老行 → 非 main 一律不收，白板起步（不假装有轮次）
    jlw(join(newRoot, 'seas', 'beta', 'inject.log'), [{ t: 10000, q: 'beta 无 sea 行', rows: [{ id: 1, w: ['乙卡'] }] }])
    const B = buildData({ root: newRoot, sea: 'beta', proposalRoot: newRoot, turnRoot: newRoot })
    ok(B.TURN_REAL.q === '' && B.TURN_REAL.blank === true, 'beta 只有无 sea 老行 → 不收、白板起步（实际 q=' + JSON.stringify(B.TURN_REAL.q) + '）')

    // 自定义 injectLog：显式 main 行优先于更晚的 beta 行
    const extraMain = join(home, '.dsh', 'extra-inject-main.log')
    jlw(extraMain, [
      { t: 1, sea: 'beta', q: 'beta 自定义文件', rows: [{ id: 1, w: ['乙卡'] }] },
      { t: 2, sea: 'main', q: 'main 自定义文件', rows: [{ id: 1, w: ['主卡'] }] },
      { t: 3, sea: 'alpha', q: 'alpha 自定义文件', rows: [{ id: 1, w: ['甲卡'] }] },
    ])
    const M2 = buildData({ root: newRoot, sea: 'main', injectLog: extraMain, proposalRoot: newRoot, turnRoot: newRoot })
    ok(M2.TURN_REAL.q === 'main 自定义文件', '自定义 injectLog 也按 sea 过滤，只认 sea=main（实际 q=' + M2.TURN_REAL.q + '）')

    const extraAlpha = join(home, '.dsh', 'extra-inject-alpha.log')
    jlw(extraAlpha, [
      { t: 1, sea: 'alpha', q: 'alpha 自定义文件', rows: [{ id: 1, w: ['甲卡'] }] },
      { t: 2, sea: 'main', q: 'main 在 alpha 自定义文件', rows: [{ id: 1, w: ['主卡'] }] },
    ])
    const A2 = buildData({ root: newRoot, sea: 'alpha', injectLog: extraAlpha, proposalRoot: newRoot, turnRoot: newRoot })
    ok(A2.TURN_REAL.q === 'alpha 自定义文件', '非 main 自定义 injectLog 只认 sea=alpha（实际 q=' + A2.TURN_REAL.q + '）')
  } else if (name === 'legacy-fallback') {
    const { resolveActiveRoot } = await import('../lib/fusion-root.js')
    const { buildData, v04AutoText, v04RawLine, v04SelfHistory, v04Persona } = await import('../lib/fusion-v04.js')
    ok(String(root) === '', 'legacy-fallback 用例不应带 CONSCIOUSNESS_HOME（要 default root + source=legacy）')
    const oldRoot = join(home, '.dsh', 'consciousness-seas')
    const oldId = join(home, '.shitai')
    const newRoot = join(home, '.dsh', 'consciousness')
    // 旧根：main + old-two（无本海胎）+ old-own（有本海胎）
    jw(join(oldRoot, 'main', 'data.json'), { points: [P(1, '老主海记忆', '主海正文')], edges: [] })
    jw(join(oldRoot, 'main', 'meta.json'), { name: '主识海' })
    wt(join(oldRoot, 'main', 'raw', '2026-12-26.jsonl'), JSON.stringify({ who: 'user', at: '2026-12-26T10:00:00Z', text: '主海原话' }) + '\n')
    jw(join(oldId, 'identity.json'), { version: 2, name: '旧全局胎', relationship: '并肩' })
    jw(join(oldId, 'persona.json'), { text: '旧全局私密人格' })
    jlw(join(oldId, 'self.jsonl'), [{ id: 'ms1', text: '旧全局私密自述', selfAt: '2026-12-01T00:00:00Z' }])
    jlw(join(oldId, 'episodes.jsonl'), [{ id: 'me1', role: 'user', text: '旧全局私密对话', at: '2026-12-01T00:00:00Z' }])
    jw(join(oldRoot, 'old-two', 'data.json'), { points: [P(2, '旧二海记忆', '旧二海正文')], edges: [] })
    jw(join(oldRoot, 'old-two', 'meta.json'), { name: '演示沙箱' })
    wt(join(oldRoot, 'old-two', 'raw', '2026-12-26.jsonl'), JSON.stringify({ who: 'user', at: '2026-12-26T11:00:00Z', text: '旧二海原话' }) + '\n')
    jw(join(oldRoot, 'old-two', 'pins.json'), { pins: [{ id: 2 }] })
    // 旧引擎按活动根（旧根）把非 main 的 inject.log 写在本海目录；行带 sea（inject.js 2026-12-28 新口径）
    jlw(join(oldRoot, 'old-two', 'inject.log'), [
      { t: 1000, sea: 'old-two', q: '旧二海最近一轮', rows: [{ id: 2, w: ['旧二海'] }] },
      { t: 2000, sea: 'main', q: 'main 混进旧二海日志', rows: [{ id: 1, w: ['主卡'] }] },
    ])
    jw(join(oldRoot, 'old-own', 'data.json'), { points: [P(3, '本海自己的记忆', '自己的正文')], edges: [] })
    jw(join(oldRoot, 'old-own', 'meta.json'), { name: '本海' })
    jw(join(oldRoot, 'old-own', 'identity', 'identity.json'), { version: 3, name: '自己的胎', relationship: '搭档' })
    jw(join(oldRoot, 'old-own', 'identity', 'persona.json'), { text: '自己的人格档' })
    jlw(join(oldRoot, 'old-own', 'identity', 'self.jsonl'), [{ id: 'os1', text: '自己的自述', selfAt: '2026-12-01T00:00:00Z' }])
    jlw(join(oldRoot, 'old-own', 'identity', 'episodes.jsonl'), [{ id: 'oe1', role: 'user', text: '自己的对话', at: '2026-12-01T00:00:00Z' }])
    // 旧全局 pins（2 条，只归 main）；old-two 自己的 pins 1 条
    jw(join(home, '.dsh', 'consciousness-pins.json'), { pins: [{ id: 1 }, { id: 2, until: '明天该拔' }] })

    const before = treeHash(oldRoot) + '|' + treeHash(oldId) + '|' + readFileSync(join(home, '.dsh', 'consciousness-pins.json'), 'utf8')
    const info = resolveActiveRoot()
    ok(info.source === 'legacy', '默认新根空 + 旧根有数据 → source=legacy（实际 ' + info.source + '）')
    ok(!existsSync(newRoot), '迁移 deferred 期间新根还没数据/目录')
    ok(!existsSync(join(oldRoot, 'old-two', 'identity')), '夹具：old-two 确实没有本海胎')

    // --- 非 main 旧海：数据/钉子回退旧根；没有本海胎 → 旧海名中性空白胎，不继承旧全局胎
    const T = buildData({ proposalRoot: newRoot, turnRoot: newRoot, root: newRoot, sea: 'old-two' })
    ok(T.LEGACY_FALLBACK === true, 'old-two 走旧根只读回退')
    ok(T.CARDS.some((c) => c.title === '旧二海记忆') && !T.CARDS.some((c) => c.title === '老主海记忆'), '回退只读 old-two 自己的卡')
    ok(T.IDENT.name === '演示沙箱', '无本海胎 → 用旧海名（meta.name）做中性空白胎（实际 ' + T.IDENT.name + '）')
    ok(T.IDENT.episodes === 0 && T.SHITAI.self.length === 0 && T.SHITAI.counts.personaChars === 0, '不继承旧全局 episodes/self/persona')
    const tOwn = JSON.stringify({ id: T.IDENT, sh: T.SHITAI, cards: T.CARDS, props: T.PROPOSALS })
    ok(!tOwn.includes('旧全局胎') && !tOwn.includes('旧全局私密'), '旧全局胎的私密内容不进非 main 面板')
    ok(!JSON.stringify(T.TURN_REAL).includes('旧全局私密'), '运行态字段也不带旧全局私密内容')
    ok(T.cards.pins === 1, 'pins 读 old-two 自己的 pins.json（1 条；实际 ' + T.cards.pins + '）')
    ok(!JSON.stringify(T).includes('明天该拔'), '旧全局 pins 不读给非 main')
    ok(T.TURN_REAL.blank === false && T.TURN_REAL.q === '旧二海最近一轮', '回退读旧海自己的 inject.log（只收 sea=old-two；实际 q=' + T.TURN_REAL.q + '）')
    ok(!T.TURN_REAL.q.includes('main') && !JSON.stringify(T.TURN_REAL).includes('main 混进旧二海日志'), '旧 inject.log 里的 main 行不进非 main 面板')
    ok(v04Persona({ root: newRoot, sea: 'old-two' }).text === '', '回退空胎：persona 为空')
    ok(v04SelfHistory({ root: newRoot, sea: 'old-two' }).count === 0, '回退空胎：self 为空')
    ok(v04AutoText({ root: newRoot, sea: 'old-two' }).text === '', '回退空胎：自传为空')
    ok(T.PROPOSALS.total === 0, '回退海里没有提案箱 → 0（读路径不建新海）')
    const raw = v04RawLine({ root: newRoot, sea: 'old-two' }, '2026-12-26.jsonl', 1)
    ok(raw.ok === true && raw.text === '旧二海原话', '旧非 main 海 raw 回退旧海 raw（实际 ok=' + raw.ok + ' err=' + raw.error + '）')

    // --- 非 main 旧海若有本海胎：读本海胎（不读旧全局胎）
    const O = buildData({ proposalRoot: newRoot, turnRoot: newRoot, root: newRoot, sea: 'old-own' })
    ok(O.LEGACY_FALLBACK === true, 'old-own 也走旧根只读回退')
    ok(O.CARDS.some((c) => c.title === '本海自己的记忆'), '回退读 old-own 自己的卡')
    ok(O.IDENT.name === '自己的胎', '有本海胎 → 用本海胎名（实际 ' + O.IDENT.name + '）')
    ok(O.IDENT.episodes === 1 && O.SHITAI.episodes.some((e) => String(e.text).includes('自己的对话')), '本海 episodes 可读')
    ok(O.SHITAI.self.some((s) => s.text === '自己的自述'), '本海 self 可读')
    ok(v04Persona({ root: newRoot, sea: 'old-own' }).text === '自己的人格档', '本海 persona 可读')
    ok(v04SelfHistory({ root: newRoot, sea: 'old-own' }).count === 1, '本海自述历史 1 条')
    ok(O.cards.pins === 0, 'old-own 没有 own pins → 0（不读旧全局 pins）')
    ok(!JSON.stringify(O).includes('旧全局私密'), '本海胎不串旧全局胎私密')
    ok(O.TURN_REAL.blank === true, 'old-own 没有本海 inject.log → 白板起步，不借用别海轮次')
    ok(!existsSync(newRoot), '非 main 只读回退读取不创建新根/不写盘')

    // --- 显式 root / CONSCIOUSNESS_HOME 沙箱：不回退旧根（隔离）
    const other = join(home, 'sandbox-root')
    const X = buildData({ root: other, sea: 'old-two', proposalRoot: other, turnRoot: other })
    ok(X.LEGACY_FALLBACK === false && X.cards.total === 0, '显式 root 不回退旧根（沙箱隔离）')
    process.env.CONSCIOUSNESS_HOME = other
    const E = buildData({ root: other, sea: 'old-two', proposalRoot: other, turnRoot: other })
    ok(E.LEGACY_FALLBACK === false && E.cards.total === 0, '显式 CONSCIOUSNESS_HOME（source=env）不回退旧根')
    delete process.env.CONSCIOUSNESS_HOME

    // --- main 仍走既有旧根只读回退（不受非 main 回退影响）
    const M = buildData({ root: newRoot, sea: 'main', proposalRoot: newRoot, turnRoot: newRoot })
    ok(M.CARDS.some((c) => c.title === '老主海记忆') && M.IDENT.name === '旧全局胎', 'main 仍读旧根主海 + 旧全局胎')
    ok(M.LEGACY_FALLBACK === false, 'LEGACY_FALLBACK 只标非 main 回退')
    ok(M.cards.pins === 2, 'main 读旧全局 pins（2 条；实际 ' + M.cards.pins + '）')
    ok(!JSON.stringify(M).includes('本海自己的记忆') && !JSON.stringify(M).includes('旧二海记忆'), 'main 不串非 main 旧海')

    // 旧根全程只读
    const after = treeHash(oldRoot) + '|' + treeHash(oldId) + '|' + readFileSync(join(home, '.dsh', 'consciousness-pins.json'), 'utf8')
    ok(after === before, '回退读取全程不改旧根/旧胎/旧全局 pins')

    // --- 迁移完成（新根有了 old-two 的数据+胎）→ 自动改读新根，不再回退旧根
    jw(join(newRoot, 'seas', 'old-two', 'data.json'), { points: [P(2, '迁完的新根卡', '新根正文')], edges: [] })
    jw(join(newRoot, 'seas', 'old-two', 'identity', 'identity.json'), { version: 1, name: '迁完胎' })
    const T2 = buildData({ root: newRoot, sea: 'old-two', proposalRoot: newRoot, turnRoot: newRoot })
    ok(T2.LEGACY_FALLBACK === false, '新根有该海数据/胎后不再回退旧根')
    ok(T2.CARDS.some((c) => c.title === '迁完的新根卡') && !T2.CARDS.some((c) => c.title === '旧二海记忆'), '迁完读新根卡，不再读旧根')
    ok(T2.IDENT.name === '迁完胎', '迁完读新根胎')
  } else {
    throw new Error('未知用例：' + name)
  }

  console.log('__RESULT__' + JSON.stringify({ ok: true, case: name, assertions: out.length }))
}

/* ============================== 父进程测试 ============================== */
if (process.env[CHILD]) {
  try {
    await child()
  } catch (e) {
    console.error('FAIL ' + (e && e.stack ? e.stack : e))
    process.exitCode = 1
  }
} else {
  test('inject.log 读端按海：显式 sea 精确匹配；无 sea 只 main 收；非 main 不串 main', () => {
    const home = mkdtempSync(join(tmpdir(), 'fps-inject-'))
    try {
      const r = runCase('inject-log', { home })
      assert.ok(r.assertions >= 8, '断言数过少：' + r.assertions)
    } finally { try { rmSync(home, { recursive: true, force: true }) } catch {} }
  })

  test('createSea({from}) 克隆胎补齐 episodes/proposals；非白名单不复制；无 from 仍空白', async () => {
    const { ensureLayout, ensureSea, layoutFor } = await import('../lib/fusion-root.js')
    const { createSea } = await import('../lib/fusion-bindings.js')
    const { buildData } = await import('../lib/fusion-v04.js')
    const root = mkdtempSync(join(tmpdir(), 'fps-clone-'))
    try {
      ensureLayout(root)
      ensureSea(root, 'alpha', { name: '甲' })
      const a = layoutFor(root, 'alpha')
      const texts = {
        'identity.json': JSON.stringify({ version: 4, name: '甲胎', relationship: '同事', updatedAt: '2026-12-27T00:00:00Z' }, null, 1),
        'identity.jsonl': JSON.stringify({ version: 1, basis: ['e1'], at: '2026-12-01T00:00:00Z' }) + '\n',
        'persona.json': JSON.stringify({ text: '甲的人格档' }, null, 1),
        'self.jsonl': JSON.stringify({ id: 's1', text: '甲的自述', selfAt: '2026-12-02T00:00:00Z' }) + '\n',
        'narrative.jsonl': JSON.stringify({ at: '2026-12-02T00:00:00Z', text: '甲的叙事' }) + '\n',
        'episodes.jsonl': [JSON.stringify({ id: 'e1', role: 'user', text: '甲的对话一', at: '2026-12-01T00:00:00Z' }), JSON.stringify({ id: 'e2', role: 'assistant', text: '甲的回话二', at: '2026-12-01T00:01:00Z' })].join('\n') + '\n',
        'proposals.jsonl': JSON.stringify({ id: 'prop-1', at: '2026-12-20T00:00:00Z', target: 'identity', diff: { name: '甲改' }, basis: ['#1'], status: 'pending', expiresAt: '2026-12-27T00:00:00Z' }) + '\n',
      }
      for (const [f, t] of Object.entries(texts)) wt(join(a.identity, f), t)
      // 私有/非白名单：绝不能被克隆胎带走
      wt(join(a.identity, 'token'), 'SECRET-TOKEN')
      wt(join(a.identity, 'deepseek.key'), 'SECRET-KEY')
      wt(join(a.identity, 'lease.json'), '{"lease":"x"}')
      wt(join(a.identity, 'persona.json.bak'), 'old persona backup')
      jw(join(a.evidence, 'data.json'), { points: [P(1, '甲卡', '甲')], edges: [] })
      // main 的旧胎（测 from=main）
      const m = layoutFor(root, 'main')
      wt(join(m.identity, 'identity.json'), JSON.stringify({ version: 2, name: '主胎', relationship: '并肩' }))
      wt(join(m.identity, 'persona.json'), JSON.stringify({ text: '主的人格档' }))
      wt(join(m.identity, 'episodes.jsonl'), JSON.stringify({ id: 'me1', role: 'user', text: '主对话', at: '2026-12-01T00:00:00Z' }) + '\n')

      // from alpha：7 件全复制，非白名单不复制，episodes 计数 > 0
      const cr = createSea(root, 'clone', { from: 'alpha', name: '克隆' })
      assert.equal(cr.ok, true)
      assert.equal(cr.existed, false)
      const c1 = layoutFor(root, 'clone')
      for (const f of ID_FILES) assert.equal(readFileSync(join(c1.identity, f), 'utf8'), texts[f], '克隆胎应原样复制 ' + f)
      for (const extra of ['token', 'deepseek.key', 'lease.json', 'persona.json.bak']) {
        assert.equal(existsSync(join(c1.identity, extra)), false, '非白名单文件不应进克隆胎：' + extra)
      }
      const V = buildData({ root, sea: 'clone', proposalRoot: root, turnRoot: root })
      assert.equal(V.IDENT.name, '甲胎')
      assert.equal(V.IDENT.episodes, 2, '克隆胎 episodes 计数应为 2')
      assert.equal(V.SHITAI.counts.episodes, 2)
      assert.equal(V.SHITAI.episodes.length, 2, '克隆胎面板 episodes 应有 2 条')
      assert.ok(V.SHITAI.episodes.some((e) => String(e.text).includes('甲的对话一')))
      assert.ok(V.SHITAI.self.some((s) => s.text === '甲的自述'), '克隆胎 self 可读')
      assert.equal(V.PROPOSALS.total, 1, '克隆胎 proposals 1 条')
      assert.equal(V.PROPOSALS.pending.length, 1)
      assert.ok(!JSON.stringify(V).includes('主的人格档') && !JSON.stringify(V).includes('SECRET-TOKEN'), '克隆胎不串 main / 不带私钥')
      assert.equal(existsSync(join(c1.evidence, 'data.json')), false, '克隆胎只复制胎，不复制记忆卡')

      // from main：也走白名单，带入 main 的 episodes；不复制 bak 之类
      const cm = createSea(root, 'clone-main', { from: 'main', name: '克隆主' })
      assert.equal(cm.ok, true)
      const cmL = layoutFor(root, 'clone-main')
      assert.equal(readFileSync(join(cmL.identity, 'identity.json'), 'utf8'), JSON.stringify({ version: 2, name: '主胎', relationship: '并肩' }))
      assert.ok(readFileSync(join(cmL.identity, 'episodes.jsonl'), 'utf8').includes('主对话'))
      assert.equal(existsSync(join(cmL.identity, 'persona.json.bak')), false)
      const Vm = buildData({ root, sea: 'clone-main', proposalRoot: root, turnRoot: root })
      assert.equal(Vm.IDENT.name, '主胎')
      assert.equal(Vm.SHITAI.episodes.length, 1)

      // 无 from：空白胎（不复制任何旧胎/episodes/proposals）
      const cb = createSea(root, 'blank', { name: '空白', relationship: '新用户' })
      assert.equal(cb.ok, true)
      const bL = layoutFor(root, 'blank')
      assert.equal(existsSync(join(bL.identity, 'identity.json')), true)
      assert.equal(existsSync(join(bL.identity, 'episodes.jsonl')), false, '无 from 不建/不复制 episodes')
      assert.equal(existsSync(join(bL.identity, 'proposals.jsonl')), false, '无 from 不复制 proposals')
      const B = buildData({ root, sea: 'blank', proposalRoot: root, turnRoot: root })
      assert.equal(B.IDENT.name, '空白')
      assert.equal(B.IDENT.episodes, 0)
      assert.equal(B.SHITAI.self.length, 0)
      assert.equal(B.cards.total, 0)
      const ownB = JSON.stringify({ id: B.IDENT, sh: B.SHITAI, cards: B.CARDS, props: B.PROPOSALS })
      assert.ok(!ownB.includes('甲胎') && !ownB.includes('甲的对话'), '无 from 海不带克隆内容')

      // 已存在的海再调 createSea(from) 不重抄/不覆盖
      const again = createSea(root, 'clone', { from: 'main' })
      assert.equal(again.ok, true)
      assert.equal(again.existed, true)
      assert.equal(JSON.parse(readFileSync(join(c1.identity, 'identity.json'), 'utf8')).name, '甲胎', '已存在的克隆海不被 from=main 覆盖')
    } finally { try { rmSync(root, { recursive: true, force: true }) } catch {} }
  })

  test('panel-export 库：白名单、非覆盖、载荷归一化（mirror/整包/旧 memories）', async () => {
    const { inspectFetusDir, fetusForExport, writeFetusDir, normalizeFetusFiles, parseRestorePayload, fetusDirFor, FETUS_FILES } = await import('../lib/panel-export.js')
    const root = mkdtempSync(join(tmpdir(), 'fps-pe-'))
    try {
      assert.deepEqual([...FETUS_FILES], ID_FILES)
      assert.equal(fetusDirFor(root, 'main').replace(/\\/g, '/'), join(root, 'identity').replace(/\\/g, '/'), 'main 胎目录=根 identity')
      assert.equal(fetusDirFor(root, 'alpha').replace(/\\/g, '/'), join(root, 'seas', 'alpha', 'identity').replace(/\\/g, '/'), '非 main 胎目录=seas/<海>/identity')
      const dir = join(root, 'seas', 'alpha', 'identity')
      wt(join(dir, 'identity.json'), '{"name":"甲"}')
      wt(join(dir, 'episodes.jsonl'), '{"id":"e1"}\n\n{"id":"e2"}\n')
      const r = inspectFetusDir(dir, { withText: false })
      assert.deepEqual(r.present.sort(), ['episodes.jsonl', 'identity.json'])
      assert.equal(r.missing.length, 5)
      assert.equal(r.lines['episodes.jsonl'], undefined, 'withText=false 不读大文件（也不数行）')
      assert.equal(r.files['identity.json'], undefined, 'withText=false 不把大文件读进内存')
      const r2 = inspectFetusDir(dir)
      assert.equal(r2.files['identity.json'], '{"name":"甲"}')
      assert.equal(r2.lines['episodes.jsonl'], 2)

      // 导出字段不含本机绝对路径，只给相对 source
      const exp = fetusForExport(root, 'alpha')
      assert.equal(exp.source, 'seas/alpha/identity')
      assert.equal(exp.files['identity.json'], '{"name":"甲"}')
      assert.equal(exp.present.length, 2)
      assert.ok(!JSON.stringify(exp).includes(root), '导出胎不写本机绝对路径')

      // 载荷白名单：路径穿越/非白名单/非字符串都忽略
      const bad = normalizeFetusFiles({ files: { '../evil': 'x', 'identity.json': 'ok', 'deepseek.key': 'x', 'persona.json': 123 } })
      assert.deepEqual(Object.keys(bad.files), ['identity.json'])
      assert.ok(bad.ignored.includes('../evil') && bad.ignored.includes('deepseek.key') && bad.ignored.includes('persona.json'))

      // 恢复：只补缺，不覆盖已有；穿越文件不落盘
      const dst = join(root, 'seas', 'beta', 'identity')
      const w1 = writeFetusDir(dst, exp, { overwrite: false })
      assert.deepEqual(w1.written.sort(), ['episodes.jsonl', 'identity.json'])
      wt(join(dst, 'identity.json'), 'KEEP-ME')
      const w2 = writeFetusDir(dst, exp, { overwrite: false })
      assert.deepEqual(w2.written, [])
      assert.ok(w2.skipped.some((x) => x.file === 'identity.json' && x.reason === 'exists'))
      assert.equal(readFileSync(join(dst, 'identity.json'), 'utf8'), 'KEEP-ME', '已有胎不被覆盖')
      const w3 = writeFetusDir(dst, { files: { '../evil': 'x' } }, { overwrite: false })
      assert.deepEqual(w3.written, [])
      assert.equal(existsSync(join(root, 'seas', 'beta', 'evil')), false)
      assert.equal(existsSync(join(root, 'seas', 'evil')), false)

      // 载荷归一化：整包 > mirror > 旧 memories
      const full = parseRestorePayload({ app: 'shihai-mobile', ver: 1, memories: [{ id: 1 }], data: { points: [{ id: 1 }, { id: 2 }], edges: [] }, fetus: exp })
      assert.equal(full.ok, true)
      assert.equal(full.kind, 'full')
      assert.equal(full.data.points.length, 2)
      assert.ok(full.fetus && full.fetus.files['identity.json'])
      const old = parseRestorePayload({ app: 'shihai-mobile', ver: 1, memories: [{ id: 1 }, { id: 2 }] })
      assert.equal(old.ok, true)
      assert.equal(old.kind, 'memories')
      assert.equal(old.data.points.length, 2)
      assert.equal(old.fetus, null)
      assert.ok(old.warnings.length >= 1, '旧 memories 载荷要明确警告有损')
      const mirror = parseRestorePayload({ points: [{ id: 1 }], edges: [{ from: 1, to: 1 }] })
      assert.equal(mirror.ok, true)
      assert.equal(mirror.kind, 'mirror')
      assert.equal(mirror.data.edges.length, 1)
      assert.equal(parseRestorePayload({ hello: 1 }).ok, false)
    } finally { try { rmSync(root, { recursive: true, force: true }) } catch {} }
  })

  test('导出/恢复 CLI：整包带 data+fetus；旧字段不变；--with-fetus 只补缺不覆盖；旧 mirror 仍可恢复', async () => {
    const base = mkdtempSync(join(tmpdir(), 'fps-cli-'))
    const home = join(base, 'home')
    const root = join(base, 'root')
    mkdirSync(join(home, 'tmp'), { recursive: true })
    mkdirSync(join(home, 'Desktop'), { recursive: true })
    try {
      const alphaDir = join(root, 'seas', 'alpha')
      const betaDir = join(root, 'seas', 'beta')
      const alphaId = join(alphaDir, 'identity')
      const alphaTexts = {
        'identity.json': JSON.stringify({ version: 4, name: '甲胎', relationship: '同事', updatedAt: '2026-12-27T00:00:00Z' }, null, 1),
        'identity.jsonl': JSON.stringify({ version: 1, basis: ['e1'], at: '2026-12-01T00:00:00Z' }) + '\n',
        'persona.json': JSON.stringify({ text: '甲的人格档' }, null, 1),
        'self.jsonl': JSON.stringify({ id: 's1', text: '甲的自述', selfAt: '2026-12-02T00:00:00Z' }) + '\n',
        'narrative.jsonl': JSON.stringify({ at: '2026-12-02T00:00:00Z', text: '甲的叙事' }) + '\n',
        'episodes.jsonl': [JSON.stringify({ id: 'e1', role: 'user', text: '甲的对话一', at: '2026-12-01T00:00:00Z' }), JSON.stringify({ id: 'e2', role: 'assistant', text: '甲的回话二', at: '2026-12-01T00:01:00Z' })].join('\n') + '\n',
        'proposals.jsonl': JSON.stringify({ id: 'prop-1', at: '2026-12-20T00:00:00Z', target: 'identity', diff: { name: '甲改' }, basis: ['#1'], status: 'pending', expiresAt: '2026-12-27T00:00:00Z' }) + '\n',
      }
      for (const [f, t] of Object.entries(alphaTexts)) wt(join(alphaId, f), t)
      wt(join(alphaId, 'token'), 'SECRET-TOKEN')
      wt(join(alphaId, 'deepseek.key'), 'SECRET-KEY')
      const alphaData = {
        version: 3,
        points: [
          P(1, '导出甲一', '甲海正文一'),
          P(2, '导出甲二', '甲海正文二'),
          P(3, '导出甲三沉底', '沉底不该进 memories', { dead: true }),
          P(4, '导出甲四归档', '归档应进 memories', { archived: true }),
        ],
        edges: [{ from: 1, to: 2 }],
      }
      jw(join(alphaDir, 'data.json'), alphaData)
      // beta：只有 identity.json + episodes.jsonl，其余缺失；数据一条
      jw(join(betaDir, 'data.json'), { points: [P(9, '导出乙一', '乙海正文一')], edges: [] })
      wt(join(betaDir, 'identity', 'identity.json'), JSON.stringify({ version: 1, name: '乙胎' }))
      wt(join(betaDir, 'identity', 'episodes.jsonl'), JSON.stringify({ id: 'be1', role: 'user', text: '乙的对话', at: '2026-12-01T00:00:00Z' }) + '\n')

      // 1) 导出 alpha（默认带胎 + 整份 data）
      const expFile = join(base, 'alpha-export.json')
      const p1 = runNode([join(WORK, 'bin', 'sea-export.mjs'), '--sea', 'alpha', '--out', expFile], { home, root })
      assert.equal(p1.status, 0, 'sea-export 失败：\n' + p1.stdout + '\n' + p1.stderr)
      const pkg = JSON.parse(readFileSync(expFile, 'utf8'))
      // 旧格式字段原样保留
      assert.equal(pkg.app, 'shihai-mobile')
      assert.equal(pkg.ver, 1)
      assert.equal(pkg.from, 'alpha')
      assert.ok(Array.isArray(pkg.sessions) && pkg.sessions.length === 0)
      assert.ok(Array.isArray(pkg.messages) && pkg.messages.length === 0)
      assert.ok(Array.isArray(pkg.memories))
      assert.deepEqual(pkg.memories.map((x) => x.id), [1, 2, 4], 'memories 排除 dead、保留 archived（旧口径）')
      // 新字段：整份 data（含 dead/归档/连线）
      assert.ok(pkg.data && Array.isArray(pkg.data.points))
      assert.equal(pkg.data.points.length, 4, 'data 应带整份 data.json（含沉底）')
      assert.equal(pkg.data.edges.length, 1)
      assert.ok(pkg.data.points.some((x) => x.id === 3 && x.dead === true))
      assert.equal(pkg.dataSource, 'data.json')
      // 新字段：胎白名单原文
      assert.ok(pkg.fetus && pkg.fetus.files)
      assert.equal(pkg.fetus.source, 'seas/alpha/identity')
      assert.deepEqual(pkg.fetus.present.sort(), [...ID_FILES].sort())
      assert.deepEqual(pkg.fetus.missing, [])
      for (const f of ID_FILES) assert.equal(pkg.fetus.files[f], alphaTexts[f], '导出胎应带原文：' + f)
      assert.ok(!JSON.stringify(pkg.fetus).includes('SECRET-TOKEN') && !JSON.stringify(pkg.fetus).includes('SECRET-KEY'), '私有文件不进胎')
      assert.ok(!JSON.stringify(pkg.fetus).includes(base), '胎字段不写本机绝对路径')

      // 2) --no-fetus：回旧小文件，旧字段仍完整
      const expNo = join(base, 'alpha-nofetus.json')
      const p2 = runNode([join(WORK, 'bin', 'sea-export.mjs'), '--sea', 'alpha', '--no-fetus', '--out', expNo], { home, root })
      assert.equal(p2.status, 0, p2.stderr)
      const pkg2 = JSON.parse(readFileSync(expNo, 'utf8'))
      assert.equal(pkg2.fetus, undefined)
      assert.deepEqual(pkg2.memories.map((x) => x.id), [1, 2, 4])
      assert.ok(pkg2.data && pkg2.data.points.length === 4)

      // 3) --all：各海各导一份，胎不串海
      const p3 = runNode([join(WORK, 'bin', 'sea-export.mjs'), '--all'], { home, root })
      assert.equal(p3.status, 0, p3.stderr)
      const desk = readdirSync(join(home, 'Desktop')).filter((f) => /^识海-(alpha|beta)-\d{4}-\d{2}-\d{2}\.json$/.test(f))
      assert.equal(desk.length, 2, '--all 应导出 alpha/beta 两份：' + JSON.stringify(desk))
      const allBeta = JSON.parse(readFileSync(join(home, 'Desktop', desk.find((f) => f.includes('-beta-'))), 'utf8'))
      assert.equal(allBeta.from, 'beta')
      assert.deepEqual(allBeta.fetus.present.sort(), ['episodes.jsonl', 'identity.json'])
      assert.equal(allBeta.fetus.missing.length, 5)
      assert.equal(allBeta.fetus.files['identity.json'].includes('乙胎'), true)
      assert.ok(!JSON.stringify(allBeta.fetus).includes('甲胎'), 'beta 导出不串 alpha 胎')

      // 4) 恢复整包到新海：data 无损 + 胎只补缺
      const r1 = runNode([join(WORK, 'bin', 'sea-restore.mjs'), expFile, 'restored', '--with-fetus'], { home, root })
      assert.equal(r1.status, 0, 'sea-restore 失败：\n' + r1.stdout + '\n' + r1.stderr)
      assert.ok(/胎：写入 7 个/.test(r1.stdout), '应打印胎写入 7 个：\n' + r1.stdout)
      const restoredData = JSON.parse(readFileSync(join(root, 'seas', 'restored', 'data.json'), 'utf8'))
      assert.equal(restoredData.points.length, 4, '恢复含沉底卡的整份 data（不是 memories 的 3 条）')
      assert.deepEqual(restoredData.points.map((x) => x.id).sort((a, b) => a - b), [1, 2, 3, 4])
      assert.ok(restoredData.points.find((x) => x.id === 3).dead === true, '沉底卡要回来')
      assert.ok(restoredData.points.find((x) => x.id === 4).archived === true, '归档卡要回来')
      assert.equal(restoredData.edges.length, 1)
      for (const f of ID_FILES) {
        assert.equal(readFileSync(join(root, 'seas', 'restored', 'identity', f), 'utf8'), alphaTexts[f], '恢复胎应与导出一致：' + f)
      }
      assert.equal(existsSync(join(root, 'seas', 'restored', 'identity', 'token')), false, '私有文件不恢复')

      // 用 v04 读回来：胎/自述/episodes/卡片/提案都对
      const { buildData, v04Persona } = await import('../lib/fusion-v04.js')
      const V = buildData({ root, sea: 'restored', proposalRoot: root, turnRoot: root, injectLog: join(root, 'no-inject.log') })
      assert.equal(V.LEGACY_FALLBACK, false)
      assert.equal(V.IDENT.name, '甲胎')
      assert.equal(V.IDENT.episodes, 2)
      assert.ok(V.SHITAI.episodes.some((e) => String(e.text).includes('甲的对话一')))
      assert.ok(V.SHITAI.self.some((s) => s.text === '甲的自述'))
      assert.equal(v04Persona({ root, sea: 'restored' }).text, '甲的人格档')
      assert.ok(V.CARDS.some((c) => c.title === '导出甲一'))
      assert.equal(V.PROPOSALS.total, 1)
      assert.equal(V.PROPOSALS.pending.length, 1)

      // 5) 目标已有胎（无记忆）：--with-fetus 只补缺、不覆盖已有
      const existDir = join(root, 'seas', 'existing')
      jw(join(existDir, 'data.json'), { points: [], edges: [] })
      wt(join(existDir, 'identity', 'identity.json'), JSON.stringify({ version: 9, name: '已有胎' }))
      const r2 = runNode([join(WORK, 'bin', 'sea-restore.mjs'), expFile, 'existing', '--with-fetus'], { home, root })
      assert.equal(r2.status, 0, r2.stdout + r2.stderr)
      assert.equal(JSON.parse(readFileSync(join(existDir, 'identity', 'identity.json'), 'utf8')).name, '已有胎', '已有 identity.json 不被覆盖')
      assert.ok(/跳过已存在 1 个/.test(r2.stdout) && /identity\.json/.test(r2.stdout), '应报告跳过已存在的 identity.json：\n' + r2.stdout)
      assert.equal(existsSync(join(existDir, 'identity', 'episodes.jsonl')), true, '缺的 episodes 要补上')
      assert.equal(JSON.parse(readFileSync(join(existDir, 'data.json'), 'utf8')).points.length, 4)

      // 6) 不加 --with-fetus：只装记忆，不装胎，并给提示
      const r3 = runNode([join(WORK, 'bin', 'sea-restore.mjs'), expFile, 'dataonly'], { home, root })
      assert.equal(r3.status, 0, r3.stdout + r3.stderr)
      assert.ok(/提示：这份导出带胎 7 个文件/.test(r3.stdout), '应提示可加 --with-fetus：\n' + r3.stdout)
      assert.equal(existsSync(join(root, 'seas', 'dataonly', 'identity', 'identity.json')), false, '不加 --with-fetus 不写胎')
      assert.equal(JSON.parse(readFileSync(join(root, 'seas', 'dataonly', 'data.json'), 'utf8')).points.length, 4)

      // 7) 旧 mirror 源（_data.full.json，只有 points）仍能按旧方式恢复
      const mirrorDir = join(home, '.dsh', 'consciousness-mirror', 'legacy')
      jw(join(mirrorDir, '_data.full.json'), { version: 3, points: [P(7, '旧mirror卡', '旧mirror正文')], edges: [] })
      const r4 = runNode([join(WORK, 'bin', 'sea-restore.mjs'), 'legacy', 'mirror-restored'], { home, root })
      assert.equal(r4.status, 0, r4.stdout + r4.stderr)
      assert.equal(JSON.parse(readFileSync(join(root, 'seas', 'mirror-restored', 'data.json'), 'utf8')).points.length, 1)
      assert.equal(existsSync(join(root, 'seas', 'mirror-restored', 'identity')), false, '旧 mirror 源没有胎，不写胎')
    } finally { try { rmSync(base, { recursive: true, force: true }) } catch {} }
  })

  test('迁移 deferred：非 main 旧海只读回退旧根；不继承旧全局胎；显式 root/沙箱不回退；旧根不写', () => {
    const home = mkdtempSync(join(tmpdir(), 'fps-legacy-'))
    try {
      const r = runCase('legacy-fallback', { home })
      assert.ok(r.assertions >= 20, '断言数过少：' + r.assertions)
    } finally { try { rmSync(home, { recursive: true, force: true }) } catch {} }
  })
}
