import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { buildData } from '../lib/fusion-v04.js'
import { ensureLayout, ensureSea, layoutFor, writeJsonAtomic } from '../lib/fusion-root.js'
import { HEART_FILE } from '../lib/paths.js'
import {
  heartPathFor, readSeaHeart, writeSeaHeart, mirrorHeartToSea, activeSeaFor,
} from '../lib/fusion-heart.js'

const WORK = fileURLToPath(new URL('..', import.meta.url))
const MOOD_URL = pathToFileURL(join(WORK, 'lib', 'mood.js')).href

const P = (id, title, text) => ({ id, title, text, strength: 5, born: 1700000000000 })
const jread = (f) => { try { return JSON.parse(readFileSync(f, 'utf8').replace(/^\uFEFF/, '')) } catch { return null } }
const jw = (f, o) => { mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, JSON.stringify(o), 'utf8') }
const mkTmp = (tag) => mkdtempSync(join(tmpdir(), `c2-sea-heart-${tag}-`))
const rmTmp = (p) => { try { rmSync(p, { recursive: true, force: true }) } catch {} }

/** 给一个海放好身份 + 一张卡，让 buildData 走真实读取路径。 */
function seedSea(root, sea, name, points) {
  ensureSea(root, sea, { name, relationship: '同事' })
  jw(join(layoutFor(root, sea).evidence, 'data.json'), { points, edges: [] })
}
/** 非 main 的 buildData 选项：提案/轮次也指到沙箱根，不碰 live。 */
const seaOpts = (root, sea, extra = {}) => ({ root, sea, proposalRoot: root, turnRoot: root, ...extra })
/** main 的 buildData 选项：所有日志/心跳都可以显式指到沙箱，避免读 live。 */
const mainOpts = (root, extra = {}) => ({
  root, sea: 'main',
  main: join(root, 'seas', 'main'),
  idRoot: join(root, 'identity'),
  injectLog: join(root, 'seas', 'main', 'inject.log'),
  pickLog: join(root, 'seas', 'main', 'pick-log.jsonl'),
  auditLog: join(root, 'seas', 'main', 'audit.log'),
  auditReceipts: join(root, 'seas', 'main', 'audit.jsonl'),
  proposalRoot: root, turnRoot: root,
  ...extra,
})

/** 子进程：换一个假 HOME 跑真实 mood.js，验证 writeHeart 默认路径（不碰本机 live）。 */
function runMoodChild({ home, root, envExtra = {}, body = '' }) {
  const code = `
const m = await import(${JSON.stringify(MOOD_URL)})
const now = Date.now()
${body}
`
    const env = { ...process.env, USERPROFILE: home, HOME: home, C2_LEGACY_HOME: home, CONSCIOUSNESS_HOME: root } // G12：旧全局按临时 HOME
  for (const k of ['C2_CURRENT_SEA', 'DSH_SEA', 'C2_SESSION_ID', 'DSH_SESSION_ID', 'C2_PROPOSAL_ROOT', 'C2_TURN_ROOT']) delete env[k]
  Object.assign(env, envExtra)
  return spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    cwd: WORK, env, encoding: 'utf8', timeout: 60000,
  })
}

test('心跳路径：main 走全局，非 main 走 seas/<sea>/heart.json；非法海名不抛', () => {
  const root = mkTmp('path')
  try {
    ensureLayout(root)
    assert.equal(heartPathFor(root, 'main'), HEART_FILE, 'main 仍认全局 ~/.dsh/consciousness-heart.json')
    assert.equal(heartPathFor(root, 'alpha'), join(root, 'seas', 'alpha', 'heart.json'))
    assert.equal(heartPathFor(root, '演示沙箱'), join(root, 'seas', '演示沙箱', 'heart.json'), '旧海里的中文名也要能写')
    assert.equal(heartPathFor(root, '../evil'), null)
    assert.equal(heartPathFor(root, 'Bad Name'), null)
    assert.equal(writeSeaHeart(root, '../evil', { mood: 'calm' }), false, '非法海名写失败但不抛')
    // mirror 对 main 跳过，不落 seas/main/heart.json，也不重复写全局
    const m = mirrorHeartToSea(root, 'main', { mood: 'happy' })
    assert.equal(m.ok, true); assert.equal(m.skipped, 'main'); assert.equal(m.path, HEART_FILE)
    assert.equal(existsSync(join(root, 'seas', 'main', 'heart.json')), false)
    // mirror 非 main：显式 updated 保留；writeSeaHeart 缺 updated 时补上
    const r = mirrorHeartToSea(root, 'alpha', { mood: 'calm', moodText: '镜像写', updated: 1700000000000 })
    assert.equal(r.ok, true); assert.equal(r.path, join(root, 'seas', 'alpha', 'heart.json'))
    assert.equal(readSeaHeart(root, 'alpha').updated, 1700000000000)
    assert.equal(writeSeaHeart(root, 'alpha', { mood: 'calm' }), true)
    const stamped = readSeaHeart(root, 'alpha')
    assert.ok(Number.isFinite(stamped.updated) && stamped.updated > 0, '写时补 updated')
    // 路径被文件占住：写失败返回 false，不抛
    const root2 = mkTmp('badpath')
    try {
      ensureLayout(root2)
      writeFileSync(join(root2, 'seas', 'alpha'), 'not a dir', 'utf8')
      assert.equal(writeSeaHeart(root2, 'alpha', { mood: 'calm' }), false)
      assert.equal(readSeaHeart(root2, 'alpha'), null)
    } finally { rmTmp(root2) }
  } finally { rmTmp(root) }
})

test('两海各写各的心跳：buildData 的 HEART/CONS emo 各自命中、互不串；非 main 未写是白板', () => {
  const root = mkTmp('twosea')
  try {
    ensureLayout(root)
    seedSea(root, 'alpha', '甲胎', [P(1, '甲的卡', 'alpha 自己的记忆')])
    seedSea(root, 'beta', '乙胎', [P(2, '乙的卡', 'beta 自己的记忆')])
    seedSea(root, 'blank', '空白胎', [P(3, '白板的卡', 'blank 自己的记忆')])

    assert.equal(writeSeaHeart(root, 'alpha', {
      mood: 'happy', moodText: '甲这会儿挺高兴', moodStrength: 0.88, moodPct: 88, octant: '高兴', mix: { joy: 0.8 },
    }), true)
    assert.equal(writeSeaHeart(root, 'beta', {
      mood: 'low', moodText: '乙这会儿有点低', moodStrength: 0.22, moodPct: 22, octant: '低落', mix: { sad: 0.6 },
    }), true)

    // 文件落点各归各的；main 没被带着写
    assert.ok(readSeaHeart(root, 'alpha')); assert.ok(readSeaHeart(root, 'beta'))
    assert.equal(existsSync(join(root, 'seas', 'blank', 'heart.json')), false)
    assert.equal(existsSync(join(root, 'seas', 'main', 'heart.json')), false)

    const A = buildData(seaOpts(root, 'alpha'))
    const B = buildData(seaOpts(root, 'beta'))
    const C = buildData(seaOpts(root, 'blank'))

    // HEART 各认各的
    assert.equal(A.HEART.sea, 'alpha'); assert.equal(A.HEART.fresh, true)
    assert.equal(A.HEART.mood, 'happy'); assert.equal(A.HEART.text, '甲这会儿挺高兴')
    assert.equal(A.HEART.pct, 88); assert.equal(A.HEART.octant, '高兴')
    assert.equal(B.HEART.sea, 'beta'); assert.equal(B.HEART.fresh, true)
    assert.equal(B.HEART.mood, 'low'); assert.equal(B.HEART.text, '乙这会儿有点低')
    assert.equal(B.HEART.pct, 22); assert.equal(B.HEART.octant, '低落')
    assert.notEqual(A.HEART.text, B.HEART.text)

    // 三守恒情绪条各认各的
    const ae = A.CONS.find((x) => x.key === 'emo')
    const be = B.CONS.find((x) => x.key === 'emo')
    const ce = C.CONS.find((x) => x.key === 'emo')
    assert.equal(ae.badge, '心跳在线'); assert.equal(ae.gv, '88%'); assert.equal(ae.p, 88); assert.equal(ae.cls, 'ok')
    assert.equal(ae.rows[0][1], '甲这会儿挺高兴 · 高兴'); assert.equal(ae.rows[1][1], '88%')
    assert.equal(be.badge, '心跳在线'); assert.equal(be.gv, '22%'); assert.equal(be.p, 22)
    assert.equal(be.rows[0][1], '乙这会儿有点低 · 低落')
    // 非 main 没写心跳：白板起步，不借用别的海（v04 对缺心跳的 HEART.text 现给 '—'，CONS 行写「未写」）
    assert.equal(C.HEART.fresh, false); assert.ok(['—', '未写'].includes(C.HEART.text)); assert.equal(C.HEART.pct, 0)
    assert.equal(ce.badge, '白板起步'); assert.equal(ce.gv, '未接'); assert.equal(ce.p, 0); assert.equal(ce.cls, 'wait')
    assert.ok(['未写', '—'].includes(ce.rows[0][1])); assert.match(ce.rows[1][1], /还没接自己的心跳/)
    assert.ok(ce.note.includes('独立白板'))

    // 互不串：一个海的整页数据里不该出现另一个海的心跳文本
    assert.ok(!JSON.stringify(A).includes('乙这会儿有点低'), 'alpha 页面串进 beta 心跳')
    assert.ok(!JSON.stringify(B).includes('甲这会儿挺高兴'), 'beta 页面串进 alpha 心跳')
    assert.ok(!JSON.stringify(C).includes('甲这会儿挺高兴'))
    assert.ok(!JSON.stringify(C).includes('乙这会儿有点低'))
    // 记忆也不串
    assert.ok(A.CARDS.some((c) => c.title === '甲的卡')); assert.ok(!A.CARDS.some((c) => c.title === '乙的卡'))
    assert.ok(B.CARDS.some((c) => c.title === '乙的卡')); assert.ok(!B.CARDS.some((c) => c.title === '甲的卡'))
  } finally { rmTmp(root) }
})

test('坏文件降级：坏 JSON / 数组 / 缺文件都不抛；带 BOM 能读；写回能修好', () => {
  const root = mkTmp('badfile')
  try {
    ensureLayout(root)
    // 坏 JSON
    mkdirSync(join(root, 'seas', 'bad1'), { recursive: true })
    writeFileSync(join(root, 'seas', 'bad1', 'heart.json'), '{not json', 'utf8')
    assert.equal(readSeaHeart(root, 'bad1'), null)
    assert.deepEqual(readSeaHeart(root, 'bad1', { fallback: true }), { fallback: true })
    const V1 = buildData(seaOpts(root, 'bad1'))
    assert.equal(V1.HEART.fresh, false); assert.ok(['—', '未写'].includes(V1.HEART.text))
    assert.equal(V1.CONS.find((x) => x.key === 'emo').badge, '白板起步')

    // 是合法 JSON 但不是对象
    mkdirSync(join(root, 'seas', 'bad2'), { recursive: true })
    writeFileSync(join(root, 'seas', 'bad2', 'heart.json'), '[1,2,3]', 'utf8')
    assert.equal(readSeaHeart(root, 'bad2'), null)
    const V2 = buildData(seaOpts(root, 'bad2'))
    assert.equal(V2.HEART.fresh, false); assert.equal(V2.CONS.find((x) => x.key === 'emo').badge, '白板起步')

    // 带 BOM 的合法心跳要能读
    mkdirSync(join(root, 'seas', 'bom'), { recursive: true })
    writeFileSync(join(root, 'seas', 'bom', 'heart.json'), '\uFEFF' + JSON.stringify({
      updated: Date.now(), mood: 'calm', moodText: '带BOM也认', moodStrength: 0.4, moodPct: 40,
    }), 'utf8')
    assert.equal(readSeaHeart(root, 'bom').moodText, '带BOM也认')
    const VB = buildData(seaOpts(root, 'bom'))
    assert.equal(VB.HEART.fresh, true); assert.equal(VB.HEART.text, '带BOM也认'); assert.equal(VB.HEART.pct, 40)

    // 坏文件被原子写覆盖后恢复
    assert.equal(writeSeaHeart(root, 'bad1', { mood: 'happy', moodText: '写回修好了', moodPct: 66 }), true)
    const V1b = buildData(seaOpts(root, 'bad1'))
    assert.equal(V1b.HEART.fresh, true); assert.equal(V1b.HEART.text, '写回修好了'); assert.equal(V1b.HEART.pct, 66)

    // 整个海没建过目录：也不抛，白板
    const VG = buildData(seaOpts(root, 'ghost'))
    assert.equal(VG.HEART.fresh, false); assert.equal(VG.CONS.find((x) => x.key === 'emo').badge, '白板起步')
  } finally { rmTmp(root) }
})

test('main 仍读 opts.heart 全局：不读 seas/main/heart.json', () => {
  const root = mkTmp('main')
  try {
    ensureLayout(root)
    jw(join(root, 'seas', 'main', 'data.json'), { points: [P(1, 'main 卡', 'main 记忆')], edges: [] })
    jw(join(root, 'identity', 'identity.json'), { name: '主胎', version: 1, relationship: '并肩', updatedAt: '2026-12-28T00:00:00Z' })
    // 对面板来说这是“不该读”的那份；main 必须忽略它，走 opts.heart
    writeJsonAtomic(join(root, 'seas', 'main', 'heart.json'), {
      updated: Date.now(), mood: 'low', moodText: '不该读seas/main', moodPct: 11, octant: '低落',
    })
    const globalFile = join(root, 'opts-heart-global.json')
    writeJsonAtomic(globalFile, {
      updated: Date.now(), mood: 'happy', moodText: '全局心情', moodPct: 77, octant: '高兴',
    })

    const M = buildData(mainOpts(root, { heart: globalFile }))
    assert.equal(M.HEART.fresh, true); assert.equal(M.HEART.text, '全局心情')
    assert.equal(M.HEART.mood, 'happy'); assert.equal(M.HEART.pct, 77); assert.equal(M.HEART.octant, '高兴')
    assert.equal(M.HEART.blank, false)
    const me = M.CONS.find((x) => x.key === 'emo')
    assert.equal(me.badge, '心跳在线'); assert.equal(me.gv, '77%')
    assert.ok(!JSON.stringify(M.HEART).includes('不该读seas/main'))

    // 不传 opts.heart 时走本机默认全局文件（只读），同样不认 seas/main/heart.json
    const M2 = buildData(mainOpts(root))
    assert.equal(M2.HEART.sea, 'main'); assert.equal(M2.HEART.blank, false)
    assert.ok(!JSON.stringify(M2.HEART).includes('不该读seas/main'))
    assert.notEqual(M2.CONS.find((x) => x.key === 'emo').badge, '白板起步')
    // 那份 seas/main/heart.json 仍原样躺着，没被 main 的读取改掉
    assert.equal(jread(join(root, 'seas', 'main', 'heart.json')).moodText, '不该读seas/main')
  } finally { rmTmp(root) }
})

test('activeSeaFor：显式 > env > 绑定窗口；非法值 / 坏表降级回 main', () => {
  const root = mkTmp('active')
  try {
    ensureLayout(root)
    jw(join(root, 'state', 'bindings.json'), {
      v: 1,
      bySid: {
        'win-a': { sea: 'alpha', at: 1 },
        'win-main': { sea: 'main', at: 2 },
        'win-bad': { sea: '../evil', at: 3 },
      },
    })
    // 显式 opts.sea 最优先
    assert.equal(activeSeaFor({ sea: 'beta', root, env: { C2_CURRENT_SEA: 'alpha', DSH_SEA: 'gamma', DSH_SESSION_ID: 'win-a' } }), 'beta')
    // env C2_CURRENT_SEA 压 DSH_SEA 和绑定
    assert.equal(activeSeaFor({ root, env: { C2_CURRENT_SEA: 'alpha', DSH_SEA: 'beta', DSH_SESSION_ID: 'win-b' } }), 'alpha')
    // env DSH_SEA 压绑定
    assert.equal(activeSeaFor({ root, env: { DSH_SEA: 'beta', DSH_SESSION_ID: 'win-a' } }), 'beta')
    // env DSH_SESSION_ID + 新根绑定表
    assert.equal(activeSeaFor({ root, env: { DSH_SESSION_ID: 'win-a' } }), 'alpha')
    // 显式 sid + 空 env（不读宿主环境）
    assert.equal(activeSeaFor({ root, sid: 'win-a', env: {} }), 'alpha')
    assert.equal(activeSeaFor({ root, windowId: 'win-a', env: {} }), 'alpha')
    assert.equal(activeSeaFor({ root, sid: 'win-main', env: {} }), 'main')
    // 没绑的窗口默认 main
    assert.equal(activeSeaFor({ root, sid: 'win-none', env: {} }), 'main')
    assert.equal(activeSeaFor({ root, env: {} }), 'main')
    // 非法海名当没写，继续找下一个来源
    assert.equal(activeSeaFor({ root, env: { C2_CURRENT_SEA: '../evil', DSH_SEA: 'Bad Name', DSH_SESSION_ID: 'win-a' } }), 'alpha')
    assert.equal(activeSeaFor({ root, sea: '../evil', env: { DSH_SEA: 'beta' } }), 'beta')
    assert.equal(activeSeaFor({ root, sid: 'win-bad', env: {} }), 'main')
    // 注入的解析器优先于绑定表；它抛错就退回绑定表
    assert.equal(activeSeaFor({ root, sid: 'win-a', env: {}, seaForSession: (sid) => (sid === 'win-a' ? 'beta' : '') }), 'beta')
    assert.equal(activeSeaFor({ root, sid: 'win-a', env: {}, seaForSession: () => { throw new Error('boom') } }), 'alpha')
    // 坏绑定表：不抛，降级 main
    writeFileSync(join(root, 'state', 'bindings.json'), '{broken', 'utf8')
    assert.equal(activeSeaFor({ root, sid: 'win-a', env: {} }), 'main')
    writeJsonAtomic(join(root, 'state', 'bindings.json'), { v: 1, bySid: { 'win-x': { sea: 'alpha', at: 1 } } })
    // 绑定值直接是字符串也认
    writeJsonAtomic(join(root, 'state', 'bindings.json'), { v: 1, bySid: { 'win-str': 'beta' } })
    assert.equal(activeSeaFor({ root, sid: 'win-str', env: {} }), 'beta')
  } finally { rmTmp(root) }
})

test('writeHeart 接入（子进程沙箱 HOME）：绑定海镜像、旧绑定表兜底、未绑只写全局、镜像失败只记 audit', () => {
  // A. 新根 state/bindings.json 绑到 alpha：全局 + seas/alpha 各一份
  {
    const home = mkTmp('home-a'); const root = mkTmp('root-a')
    try {
      ensureLayout(root)
      jw(join(root, 'state', 'bindings.json'), { v: 1, bySid: { 'win-a': { sea: 'alpha', at: Date.now() } } })
      const r = runMoodChild({
        home, root, envExtra: { DSH_SESSION_ID: 'win-a' },
        body: `
const h = { energy: 0.7, fatigue: 0.2, mood: 'happy', moodText: '绑定海镜像', moodPct: 83, octant: '高兴', mix: { joy: 0.8 }, updated: now }
const ret = m.writeHeart(h)
console.log(JSON.stringify({ sea: m.activeSeaFor(), retUndefined: ret === undefined }))
`,
      })
      assert.equal(r.status, 0, `child A 失败: ${r.stderr}`)
      const out = JSON.parse(r.stdout.trim().split(/\r?\n/).pop())
      assert.equal(out.sea, 'alpha'); assert.equal(out.retUndefined, true, 'writeHeart 返回结构不变（undefined）')
      const g = jread(join(home, '.dsh', 'consciousness-heart.json'))
      assert.ok(g, '全局心跳仍照旧写'); assert.equal(g.moodText, '绑定海镜像')
      const a = readSeaHeart(root, 'alpha')
      assert.ok(a, '非 main 海收到镜像'); assert.equal(a.moodText, '绑定海镜像'); assert.equal(a.mood, 'happy')
      assert.ok(Number.isFinite(a.updated))
      assert.equal(existsSync(join(root, 'seas', 'main', 'heart.json')), false, '不给 main 多写一份')
      assert.equal(existsSync(join(home, '.dsh', 'consciousness-audit.log')), false, '成功镜像不该记失败审计')
    } finally { rmTmp(home); rmTmp(root) }
  }

  // B. 没迁新根绑定表、只有旧表（~/.dsh/consciousness-bindings.json）：旧表也能解析出 beta
  {
    const home = mkTmp('home-b'); const root = mkTmp('root-b')
    try {
      ensureLayout(root)
      jw(join(home, '.dsh', 'consciousness-bindings.json'), { v: 1, bySid: { 'win-legacy': { sea: 'beta', at: Date.now() } } })
      const r = runMoodChild({
        home, root, envExtra: { DSH_SESSION_ID: 'win-legacy' },
        body: `
const h = { energy: 0.6, fatigue: 0.1, mood: 'low', moodText: '旧表绑的海', moodPct: 30 }
m.writeHeart(h)
console.log(JSON.stringify({ sea: m.activeSeaFor() }))
`,
      })
      assert.equal(r.status, 0, `child B 失败: ${r.stderr}`)
      assert.equal(JSON.parse(r.stdout.trim().split(/\r?\n/).pop()).sea, 'beta')
      assert.equal(readSeaHeart(root, 'beta').moodText, '旧表绑的海')
      assert.equal(existsSync(join(root, 'seas', 'main', 'heart.json')), false)
    } finally { rmTmp(home); rmTmp(root) }
  }

  // C. 没绑定的窗口：默认 main，只写全局，不落 seas/main/heart.json
  {
    const home = mkTmp('home-c'); const root = mkTmp('root-c')
    try {
      ensureLayout(root)
      const r = runMoodChild({
        home, root, envExtra: { DSH_SESSION_ID: 'win-unbound' },
        body: `
const h = { energy: 0.9, fatigue: 0.05, mood: 'calm', moodText: '没人认领的窗口', moodPct: 45 }
m.writeHeart(h)
console.log(JSON.stringify({ sea: m.activeSeaFor() }))
`,
      })
      assert.equal(r.status, 0, `child C 失败: ${r.stderr}`)
      assert.equal(JSON.parse(r.stdout.trim().split(/\r?\n/).pop()).sea, 'main')
      const g = jread(join(home, '.dsh', 'consciousness-heart.json'))
      assert.ok(g); assert.equal(g.moodText, '没人认领的窗口')
      assert.equal(existsSync(join(root, 'seas', 'main', 'heart.json')), false, 'main 不双写 seas/main')
    } finally { rmTmp(home); rmTmp(root) }
  }

  // D. 镜像写失败：主写入照常成功，只记 audit('heart-mirror-fail')，进程不抛
  {
    const home = mkTmp('home-d'); const root = mkTmp('root-d')
    try {
      ensureLayout(root)
      writeFileSync(join(root, 'seas', 'alpha'), 'blocked by a file', 'utf8')
      const r = runMoodChild({
        home, root, envExtra: { C2_CURRENT_SEA: 'alpha' },
        body: `
const h = { energy: 0.5, fatigue: 0.4, mood: 'tired', moodText: '写不进去也得活', moodPct: 20 }
m.writeHeart(h)
console.log(JSON.stringify({ sea: m.activeSeaFor() }))
`,
      })
      assert.equal(r.status, 0, `child D 失败: ${r.stderr}`)
      assert.equal(JSON.parse(r.stdout.trim().split(/\r?\n/).pop()).sea, 'alpha')
      const g = jread(join(home, '.dsh', 'consciousness-heart.json'))
      assert.ok(g, '镜像失败不影响主写入'); assert.equal(g.moodText, '写不进去也得活')
      assert.equal(existsSync(join(root, 'seas', 'alpha', 'heart.json')), false)
      const log = readFileSync(join(home, '.dsh', 'consciousness-audit.log'), 'utf8')
      assert.ok(log.includes('heart-mirror-fail'), '镜像失败要留审计')
      assert.ok(log.includes('"sea":"alpha"'), '审计里带上是哪个海')
      assert.equal((log.match(/heart-mirror-fail/g) || []).length, 1, '一次失败只记一条')
    } finally { rmTmp(home); rmTmp(root) }
  }
})
