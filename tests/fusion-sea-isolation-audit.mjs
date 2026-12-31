#!/usr/bin/env node
/**
 * 每海独立审计 · 回归测试（2026-12-28）
 * ============================================
 * 对应报告：experiments/panel-v04-real/每海独立审计-20261228.md
 *
 * 本文件把「当前已经独立」的模块面钉成回归；当前实现还不独立的点写成
 * skip 用例（用例体是真的断言，修好后把 skip 去掉即可）。不造假通过。
 *
 * 覆盖模块面（至少 8 个）：
 *   bindings / data+raw+backup+vector / proposals / self+episodes / pins /
 *   search / export / audit+pick+inject 读端 / heart 读端 / 新海白板
 * 2026-12-28 收口口径（lead 16:2x）：
 *   - main 的旧全局只属 main（heart/pins/旧全局胎）；非 main 每海独立；无信号默认 main 是规格。
 *   - 全局账本带 sea、读取按海过滤；旧的无 sea 行按历史遗留（main 兼容）处理，不当 P0 红。
 *   - heart/preoccupations/audit 断言改行为口径；hottext pins、panel 搜索 root、旧迁移克隆、
 *     工具层默认 main、kernel/shitai_memory 已修，从 skip 转 PASS。
 *   - state-sea 已按海收 relation/moodline/thinkauto（含 inject 调用点），gap-real-state 转 PASS。
 *
 * 隔离：每个用例一个子进程 + 临时 HOME + 临时 CONSCIOUSNESS_HOME；
 *       子进程先断言 homedir() 落在临时目录、新根不在 HOME 外，再 import lib。
 * 只读 live / 真新根：不读不写。
 *
 * 用法：
 *   node --test tests/fusion-sea-isolation-audit.mjs        # 回归（skip 的为未修项）
 *   FUSE_AUDIT_PROBE=1 node tests/fusion-sea-isolation-audit.mjs  # 实跑 skip 的 gap 用例，看当前是否真的不过
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join, resolve, relative, isAbsolute } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const SELF = fileURLToPath(import.meta.url)
const CHILD = 'FUSE_AUDIT_CASE'
const PROBE = 'FUSE_AUDIT_PROBE'

const PASS_CASES = [
  ['bindings · 窗口绑定按海、多窗口同海、跨海不串、绑定表落新根', 'bindings'],
  ['data/raw/backup/vector · memory_add 只落本海，向量/备份/raw 同根', 'data'],
  ['proposals · 提案按海读写、批提案只改本海胎', 'proposals'],
  ['self/episodes · 自述与对话流水按海，写 self 不碰别海', 'self-episodes'],
  ['pins · 非 main 只读本海 pins.json，main 读根 pins.json', 'pins'],
  ['search · 面板/检索按海取卡，跨海卡不混入', 'search'],
  ['export · 导出按海分目录，别海内容不混入', 'export'],
  ['audit/pick/inject 读端 · 带 sea 不串读；旧无 sea 行归 main（历史兼容）', 'logs-reader'],
  ['heart 读端 · 每海心跳/心跳空白不回落 main', 'heart-reader'],
  ['新海白板 · autoBootstrap fresh + createSea 不带 main 记忆/人格', 'blank'],
  ['inject.log 读端按海 · main 只收 sea=main 行；乙海读本海 inject.log，不串 main', 'gap-inject-log-main'],
  ['createSea({from}) 克隆胎带 episodes.jsonl（与迁移白名单一致）', 'gap-clone-episodes'],
  ['heart 行为隔离 · main 旧全局只属 main；非 main 只读写本海 heart.json', 'gap-heart-runtime'],
  ['心事账按海 · 非 main 不带 main 心事；无信号/不传 sea 仍读 main 旧账（规格）', 'gap-preoccupations'],
  ['audit 读端按海 · 带 sea 行不串主海；旧无 sea 行归 main 兼容', 'gap-audit-unsealed-main'],
  ['pins 注入按海 · 非 main 不读全局 main pins，不显示 main 钉住卡', 'gap-hottext-pins'],
  ['面板搜索按传入 root 读（不绑死进程级 SEAS_DIR）', 'gap-panel-search-root'],
  ['旧迁移不克隆全局胎 · 非 main 无本海胎则空白独立胎', 'gap-migrate-clone'],
  ['工具层按窗口绑定取海 · memory_search/list 不传 sea 也读本海', 'gap-tools-main'],
  ['识胎工具按窗口 · shitai_memory 从乙海窗口写乙海，不写 main', 'gap-kernel-main'],
  ['已接受·全局账本/主海配置：audit/search/refusal/quality/roles/SEA_LINKS 保持全局，带 sea 不串读', 'accepted-globals'],
  ['relation/moodline/thinkauto 按海 · 读本海、写本海不污染全局；inject 调用点带 sea', 'gap-real-state'],
]

const GAP_CASES = []

const inProbe = process.env[PROBE] === '1'

function childEnv(home) {
  const env = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(DSH_|C2_|FUSE_AUDIT_|CONSCIOUSNESS_)/.test(k)) continue
    env[k] = v
  }
  return {
    ...env,
    USERPROFILE: home, HOME: home,
    TMP: join(home, 'tmp'), TEMP: join(home, 'tmp'),
    CONSCIOUSNESS_HOME: join(home, 'newroot'),
    C2_NO_MONITOR: '1', C2_NO_WARM: '1', C2_NO_VECTOR_BACKFILL: '1',
    C2_NO_REFUSAL_LOG: '1', C2_KERNEL: 'off', C2_FUSION_PANEL: '0',
    DSH_AUTO_WRITE: '0', DSH_AUTO_EXTRACT: '0', DSH_SQLITE_MIRROR: '0',
    DSH_WRITER: 'js', C2_BACKUP_PRUNE: '0',
  }
}

function runCase(name) {
  const base = mkdtempSync(join(tmpdir(), 'fuse-audit-'))
  const home = join(base, 'home')
  mkdirSync(home, { recursive: true })
  try {
    const r = spawnSync(process.execPath, [SELF], {
      env: { ...childEnv(home), [CHILD]: name },
      encoding: 'utf8', timeout: 120000, windowsHide: true,
    })
    const line = String(r.stdout || '').split(/\r?\n/).filter((x) => x.startsWith('__RESULT__')).pop()
    let res = null
    try { res = JSON.parse(String(line || '').slice('__RESULT__'.length)) } catch {}
    if (r.status !== 0 || !res || res.ok !== true) {
      throw new Error(`${name} 子进程失败（status=${r.status}）：${String(r.stderr || r.stdout || '').slice(-2400)}`)
    }
    return res
  } finally {
    try { rmSync(base, { recursive: true, force: true }) } catch {}
  }
}

/* ============================== 子进程实现 ============================== */
async function child() {
  const fs = await import('node:fs')
  const { mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync } = fs
  const name = process.env[CHILD]
  const home = process.env.USERPROFILE
  const root = process.env.CONSCIOUSNESS_HOME
  // 硬隔离自证
  assert.equal(resolve(String(home)).toLowerCase(), resolve(homedir()).toLowerCase(), 'homedir() 没落到临时 HOME')
  const rel = relative(resolve(String(home)), resolve(String(root)))
  assert.ok(rel && !rel.startsWith('..') && !isAbsolute(rel), '新根不在临时 HOME 里')

  const P = (id, title, text, extra = {}) => ({ id, title, titleFull: title, text, kind: 'fact', tag: '〔实〕', era: 'dsh', imp: 0.7, src: 'fixture', x: 0, y: 0, z: 0, born: 1700000000000, lastSeen: 1700000000000, recallCount: 0, strength: 30, arousal: 2, polarity: 0, category: ['事件'], evidenceRef: null, confidence: 0.9, ...extra })
  const jw = (f, o) => { mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, JSON.stringify(o), 'utf8') }
  const jlw = (f, rows) => { mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, rows.map((x) => JSON.stringify(x)).join('\n') + '\n', 'utf8') }
  const wl = (f, t) => { mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, t, 'utf8') }
  const readJson = (f) => JSON.parse(readFileSync(f, 'utf8').replace(/^\uFEFF/, ''))
  const out = []
  const ok = (cond, msg) => { out.push(msg); assert.ok(cond, msg) }

  const { ensureLayout, ensureSea, layoutFor, createSea: _unused, isSafeSeaName } = await import('../lib/fusion-root.js')
  const fb = await import('../lib/fusion-bindings.js')
  const { buildData } = await import('../lib/fusion-v04.js')
  const { searchCards } = await import('../lib/fusion-search.js')

  if (name === 'bindings') {
    ensureLayout(root)
    ensureSea(root, 'alpha', { name: '甲', relationship: '同事' })
    ensureSea(root, 'beta', { name: '乙', relationship: '朋友' })
    assert.equal(fb.bindWindow(root, 'alpha', 'session-aaa').ok, true)
    assert.equal(fb.bindWindow(root, 'alpha', 'session-aab').ok, true)
    assert.equal(fb.bindWindow(root, 'beta', 'session-bbb').ok, true)
    ok(fb.seaForWindow(root, 'session-aaa') === 'alpha', '窗口 aaa → alpha')
    ok(fb.seaForWindow(root, 'session-aab') === 'alpha', '同一海可被多个窗口认领（aab → alpha）')
    ok(fb.seaForWindow(root, 'session-bbb') === 'beta', '窗口 bbb → beta')
    ok(fb.windowsOfSea(root, 'alpha').length === 2 && fb.windowsOfSea(root, 'beta').length === 1, 'windowsOfSea 按海计数 2/1')
    ok(existsSync(join(root, 'state', 'bindings.json')), '绑定表落新根 state/bindings.json')
    ok(!existsSync(join(home, '.dsh', 'consciousness-bindings.json')), '绑定表不写旧根')
    assert.equal(fb.unbindWindow(root, 'session-aab').ok, true)
    ok(fb.windowsOfSea(root, 'alpha').length === 1, '解绑一个窗口后 alpha 剩 1 窗口，beta 不受影响')
    ok(fb.ensureWindowSea(root, 'session-new', 'main') === 'main', '没绑过的新窗口默认 main')
    ok(fb.seaForWindow(root, 'session-bbb') === 'beta', '新窗口登记不改已有 beta 绑定')
    // session.js 在新根下读同一张表
    const sess = await import('../lib/session.js')
    ok(sess.seaForSession('session-aaa') === 'alpha', 'session.js 读新根绑定表：aaa → alpha')
    ok(sess.seaOfSession('session-bbb') === 'beta', 'session.js：bbb → beta')
    ok(sess.seaOfSession('session-unknown') === 'main', 'session.js：未绑定窗口回 main')
    // createSea 新海白板：不带 main 的卡/胎
    jw(join(layoutFor(root, 'main').evidence, 'data.json'), { points: [P(9, 'main 私卡', '不该进新海')], edges: [] })
    jw(join(layoutFor(root, 'main').identity, 'identity.json'), { version: 1, name: 'main 胎', relationship: '并肩' })
    const cr = fb.createSea(root, 'fresh', { name: '新用户', relationship: '新用户' })
    ok(cr.ok === true, 'createSea fresh 成功')
    const F = buildData({ proposalRoot: root, turnRoot: root, root, sea: 'fresh' })
    ok(F.CARDS.length === 0, '新海无 main 记忆')
    ok(F.IDENT.name === '新用户', '新海胎名是中性名，不是 main 胎名')
    ok(!JSON.stringify(F).includes('main 私卡'), '新海数据不含 main 私有记忆')
    ok(F.HEART.blank === true && F.TURN_REAL.blank === true, '新海心/轮次白板起步')
    ok(!existsSync(join(root, 'seas', 'fresh', 'pins.json')), '新海不继承 pins')
    // 非法名/跨海名
    ok(fb.bindWindow(root, '../evil', 's-x').ok === false, '非法海名拒绝绑定')
    ok(fb.seaForWindow(root, 'session-aaa') === 'alpha', 'bad bind 不影响已有绑定')
  } else if (name === 'data') {
    ensureLayout(root)
    ensureSea(root, 'alpha', { name: '甲' }); ensureSea(root, 'beta', { name: '乙' })
    jw(join(layoutFor(root, 'alpha').evidence, 'data.json'), { points: [P(1, '甲基线', '甲基线正文')], edges: [] })
    jw(join(layoutFor(root, 'beta').evidence, 'data.json'), { points: [P(1, '乙基线', '乙基线正文')], edges: [] })
    const oldRoot = join(home, '.dsh', 'consciousness-seas')
    jw(join(oldRoot, 'alpha', 'data.json'), { points: [P(1, '旧根甲', '旧根甲')], edges: [] })
    jw(join(oldRoot, 'beta', 'data.json'), { points: [P(1, '旧根乙', '旧根乙')], edges: [] })
    fb.bindWindow(root, 'alpha', 'w-a')
    fb.bindWindow(root, 'beta', 'w-b')
    // raw 按海
    const { appendRaw } = await import('../lib/evidence.js')
    const rref = appendRaw('alpha', 'user', '甲的原话：今天喝豆浆')
    ok(rref && rref.file, 'appendRaw(alpha) 返回指针')
    ok(existsSync(join(root, 'seas', 'alpha', 'raw', rref.file)), 'raw 落 seas/alpha/raw')
    ok(!existsSync(join(root, 'seas', 'beta', 'raw', rref.file)), 'raw 不落 beta')
    // memory_add 按窗口绑定落本海
    const { addTool } = await import('../lib/tools.js')
    const beforeB = readFileSync(join(root, 'seas', 'beta', 'data.json'), 'utf8')
    const beforeOldA = readFileSync(join(oldRoot, 'alpha', 'data.json'), 'utf8')
    const beforeOldB = readFileSync(join(oldRoot, 'beta', 'data.json'), 'utf8')
    const r = await addTool.execute(
      { title: '甲的新事', text: '这件事只该落进甲海。', kind: 'fact', force: true, category: ['事件'] },
      { agent: { session: { header: { id: 'w-a' } } } },
    )
    ok(r && r.ok, 'memory_add 成功：' + String(r && r.log || '').slice(0, 120))
    const dA = readJson(join(root, 'seas', 'alpha', 'data.json'))
    const added = (dA.points || []).find((p) => p.title === '甲的新事')
    ok(!!added, '新卡落进 alpha（不是 main/beta）')
    ok(readFileSync(join(root, 'seas', 'beta', 'data.json'), 'utf8') === beforeB, 'beta data.json 一字不动')
    ok(readFileSync(join(oldRoot, 'alpha', 'data.json'), 'utf8') === beforeOldA, '旧根 alpha 一字不动')
    ok(readFileSync(join(oldRoot, 'beta', 'data.json'), 'utf8') === beforeOldB, '旧根 beta 一字不动')
    ok(!existsSync(join(root, 'seas', 'main', 'data.json')) || !JSON.parse(readFileSync(join(root, 'seas', 'main', 'data.json'), 'utf8')).points.some((p) => p.title === '甲的新事'), '新卡不进 main')
    // 备份按海、落新根
    ok(existsSync(join(root, 'backups', 'alpha')), '写前备份落新根 backups/alpha')
    ok(!existsSync(join(root, 'backups', 'beta')), 'beta 没有备份（没写它）')
    ok(!existsSync(join(home, '.dsh', 'consciousness-backups', 'alpha')), '备份不落旧根')
    // 向量按海、与 data 同根（T-P2-02：bin+idx+tag 权威，vectors.json 退场）
    const vDirA = join(root, 'seas', 'alpha')
    ok(existsSync(join(vDirA, 'vectors.bin')), 'alpha 向量 bin 在新根')
    ok(existsSync(join(vDirA, 'vectors.idx.json')), 'alpha 向量 idx 在新根')
    ok(existsSync(join(vDirA, 'vectors.tag.json')), 'alpha 向量标签在新根')
    const vIdxA = readJson(join(vDirA, 'vectors.idx.json'))
    ok(!!(vIdxA.ids && vIdxA.ids[String(added.id)]), 'alpha vectors.idx.json 含新卡 id')
    ok(!existsSync(join(root, 'seas', 'beta', 'vectors.bin')), 'beta 没被写向量')
    ok(!existsSync(join(root, 'seas', 'beta', 'vectors.idx.json')), 'beta 没被写向量账本')
    ok(!existsSync(join(root, 'seas', 'beta', 'vectors.json')), 'beta 没被写 vectors.json')
    ok(!existsSync(join(oldRoot, 'alpha', 'vectors.bin')), '旧根没被写向量')
    ok(!existsSync(join(oldRoot, 'alpha', 'vectors.json')), '旧根没被写 vectors.json')
    // 路径函数按海
    const vecstore = await import('../lib/vecstore.js')
    ok(vecstore.binPath('alpha') !== vecstore.binPath('beta') && vecstore.binPath('alpha').startsWith(root), 'vecstore.binPath 按海且在新根')
    // 向量读端按海；老库只有 vectors.json 时仍可读（一次性迁移/降级读）
    jw(join(root, 'seas', 'beta', 'vectors.json'), { 1: { v: [1, 0], m: 'bag-512', h: 'beta-h' } })
    const { loadVectors } = await import('../lib/vectors.js')
    const vBeta = loadVectors('beta')
    ok(vBeta instanceof Map && vBeta.has(1), 'loadVectors(beta) 只读 beta 自己的旧 vectors.json（兼容读）')
    ok(!vBeta.has(added.id), 'loadVectors(beta) 不含 alpha 的新卡向量')
    // 备份内容属于本海
    const bdir = join(root, 'backups', 'alpha')
    const bfiles = readdirSync(bdir).filter((f) => f.endsWith('.json')).sort()
    ok(bfiles.length >= 1, 'backups/alpha 有快照')
    const snap = readJson(join(bdir, bfiles[0]))
    ok((snap.points || []).every((p) => p.title !== '乙基线'), 'alpha 备份里没有 beta 的卡')
  } else if (name === 'proposals') {
    ensureLayout(root)
    ensureSea(root, 'alpha', { name: '甲' }); ensureSea(root, 'beta', { name: '乙' })
    jw(join(layoutFor(root, 'alpha').identity, 'identity.json'), { version: 1, name: '甲', relationship: '同事' })
    jw(join(layoutFor(root, 'beta').identity, 'identity.json'), { version: 1, name: '乙', relationship: '朋友' })
    const fp = await import('../lib/fusion-proposals.js')
    const cp = fp.createProposal(root, { target: 'identity', diff: { name: '甲改' }, basis: ['#1'], sea: 'alpha' })
    ok(cp.ok === true, 'alpha 建提案成功')
    ok(existsSync(join(root, 'seas', 'alpha', 'identity', 'proposals.jsonl')), '提案落 seas/alpha/identity/proposals.jsonl')
    ok(!existsSync(join(root, 'identity', 'proposals.jsonl')), '提案不落 main identity')
    ok(fp.listProposals(root, { sea: 'alpha' }).length === 1, 'alpha 能列到自己的提案')
    ok(fp.listProposals(root, { sea: 'beta' }).length === 0, 'beta 看不到 alpha 的提案')
    const cross = fp.approveProposal(root, cp.proposal.id, { approvedBy: 'user', sea: 'beta' })
    ok(cross.ok === false, '拿 alpha 的提案 id 去 beta 批，批不到')
    const ap = fp.approveProposal(root, cp.proposal.id, { approvedBy: 'user', sea: 'alpha' })
    ok(ap.ok === true && ap.identity.name === '甲改' && ap.version === 2, 'alpha 批提案后本海胎改名、版本 +1')
    const aId = readJson(join(layoutFor(root, 'alpha').identity, 'identity.json'))
    const bId = readJson(join(layoutFor(root, 'beta').identity, 'identity.json'))
    ok(aId.name === '甲改' && aId.version === 2, 'alpha identity.json 更新')
    ok(bId.name === '乙' && Number(bId.version) === 1, 'beta identity.json 没动')
    const aHist = readFileSync(join(root, 'seas', 'alpha', 'identity', 'identity.jsonl'), 'utf8')
    const bHist = existsSync(join(root, 'seas', 'beta', 'identity', 'identity.jsonl')) ? readFileSync(join(root, 'seas', 'beta', 'identity', 'identity.jsonl'), 'utf8') : ''
    ok(aHist.includes('甲改') && !bHist.includes('甲改'), '身份历史只记 alpha，beta 历史不含 alpha 的改动')
    // 过期/拒绝也按海
    const cp2 = fp.createProposal(root, { target: 'goals', diff: { goals: ['目标甲'] }, basis: ['#2'], sea: 'alpha' })
    ok(fp.rejectProposal(root, cp2.proposal.id, { by: 'user', sea: 'alpha' }).ok === true, 'alpha 拒绝自己的提案')
    ok(fp.listProposals(root, { status: 'pending', sea: 'beta' }).length === 0, 'beta 的 pending 仍为空')
  } else if (name === 'self-episodes') {
    ensureLayout(root)
    ensureSea(root, 'alpha', { name: '甲' }); ensureSea(root, 'beta', { name: '乙' })
    for (const [sea, nm] of [['alpha', '甲'], ['beta', '乙']]) {
      jw(join(layoutFor(root, sea).identity, 'identity.json'), { version: 1, name: nm, relationship: '同名' })
      jlw(join(layoutFor(root, sea).identity, 'self.jsonl'), [{ id: sea + '-self-1', text: '我是旧的' + nm, selfAt: '2026-12-01T00:00:00Z' }])
      jlw(join(layoutFor(root, sea).identity, 'episodes.jsonl'), [{ id: sea + '-e1', role: 'user', text: nm + '的对话一', at: '2026-12-01T00:00:00Z' }, { id: sea + '-e2', role: 'assistant', text: nm + '的回话二', at: '2026-12-01T00:01:00Z' }])
    }
    const self = await import('../lib/fusion-self.js')
    const wr = self.writeSelf({ root, sea: 'alpha', text: '我是甲的新自述', selfAt: '2026-12-28T00:00:00Z', cardId: 'c-1', basis: ['#1'] })
    ok(wr.ok === true && wr.appended === true, 'writeSelf(alpha) 成功')
    ok(self.latestSelf(root, 'alpha').text === '我是甲的新自述', 'alpha 最新自述是新写的')
    ok(self.latestSelf(root, 'beta').text === '我是旧的乙', 'beta 最新自述没被 alpha 写坏')
    const aRows = readFileSync(join(root, 'seas', 'alpha', 'identity', 'self.jsonl'), 'utf8').trim().split(/\r?\n/).map((x) => JSON.parse(x))
    ok(aRows.filter((r) => r.text === '我是甲的新自述').length === 1, 'alpha self.jsonl 只多一条')
    ok(aRows.some((r) => r.text === '我是旧的甲' && r.superseded === true), '旧自述被标 superseded，正文不动')
    ok(!readFileSync(join(root, 'seas', 'beta', 'identity', 'self.jsonl'), 'utf8').includes('甲的新自述'), 'beta self.jsonl 不含 alpha 新自述')
    const dedupe = self.writeSelf({ root, sea: 'alpha', text: '我是甲的新自述', selfAt: '2026-12-28T00:00:00Z', cardId: 'c-1' })
    ok(dedupe.ok === true && dedupe.deduped === true, '同 cardId 重试去重')
    const A = buildData({ proposalRoot: root, turnRoot: root, root, sea: 'alpha' }), B = buildData({ proposalRoot: root, turnRoot: root, root, sea: 'beta' })
    ok(A.SHITAI.episodes.length === 2 && A.SHITAI.episodes.every((e) => String(e.text).startsWith('甲')), 'alpha 面板只读甲 episodes')
    ok(B.SHITAI.episodes.length === 2 && B.SHITAI.episodes.every((e) => String(e.text).startsWith('乙')), 'beta 面板只读乙 episodes')
    ok(!JSON.stringify(A.SHITAI).includes('乙的对话'), 'alpha 面板不含乙的 episodes')
    ok(A.SHITAI.self.some((s) => s.text === '我是甲的新自述') && !JSON.stringify(B.SHITAI.self).includes('甲的新自述'), '面板 self 按海')
    // blank 新海：episodes 为空、self 空
    ensureSea(root, 'blank', { name: '白板' })
    const C = buildData({ proposalRoot: root, turnRoot: root, root, sea: 'blank' })
    ok(C.SHITAI.episodes.length === 0 && C.SHITAI.self.length === 0, '新海 episodes/self 为空')
  } else if (name === 'pins') {
    ensureLayout(root)
    ensureSea(root, 'alpha', { name: '甲' }); ensureSea(root, 'beta', { name: '乙' })
    jw(join(layoutFor(root, 'alpha').evidence, 'data.json'), { points: [P(1, '甲一', 'a'), P(2, '甲二', 'b')], edges: [] })
    jw(join(layoutFor(root, 'beta').evidence, 'data.json'), { points: [P(1, '乙一', 'c'), P(2, '乙二', 'd')], edges: [] })
    jw(join(root, 'seas', 'main', 'data.json'), { points: [P(3, '主一', 'e')], edges: [] })
    jw(join(layoutFor(root, 'alpha').evidence, 'pins.json'), { pins: [{ id: 1 }, { id: 2 }] })
    jw(join(layoutFor(root, 'beta').evidence, 'pins.json'), { pins: [{ id: 2 }] })
    jw(join(root, 'pins.json'), { pins: [{ id: 3 }] })
    const A = buildData({ proposalRoot: root, turnRoot: root, root, sea: 'alpha' }), B = buildData({ proposalRoot: root, turnRoot: root, root, sea: 'beta' }), M = buildData({ proposalRoot: root, turnRoot: root, root, sea: 'main' })
    ok(A.cards.pins === 2 && B.cards.pins === 1 && M.cards.pins === 1, '每海 pins 数各读各的：2/1/1')
    ok(!JSON.stringify(A).includes('乙一') && !JSON.stringify(B).includes('甲一'), 'alpha/beta 卡片互不串')
    // pins 文件路径不交叉
    ok(existsSync(join(root, 'seas', 'alpha', 'pins.json')) && existsSync(join(root, 'seas', 'beta', 'pins.json')), '非 main 的 pins 各在本海目录')
    ok(!readFileSync(join(root, 'seas', 'alpha', 'pins.json'), 'utf8').includes('"id": 3') && !readFileSync(join(root, 'seas', 'beta', 'pins.json'), 'utf8').includes('"id": 3'), 'root/pins.json（main）不写进非 main 海目录')
  } else if (name === 'search') {
    ensureLayout(root)
    ensureSea(root, 'alpha', { name: '甲' }); ensureSea(root, 'beta', { name: '乙' })
    jw(join(layoutFor(root, 'alpha').evidence, 'data.json'), { points: [P(1, '甲海豆浆', '甲海每天早上必喝热豆浆'), P(2, '甲海路演', '甲海周五路演')], edges: [] })
    jw(join(layoutFor(root, 'beta').evidence, 'data.json'), { points: [P(1, '乙海奶茶', '乙海下午三点必喝奶茶'), P(2, '乙海路演', '乙海周六路演')], edges: [] })
    const { readSea } = await import('../lib/store.js')
    const da = readSea('alpha'), db = readSea('beta')
    ok(da.points.some((p) => p.title === '甲海豆浆') && !da.points.some((p) => p.title === '乙海奶茶'), 'readSea(alpha) 只读甲')
    const ra = searchCards(da.points, '豆浆', { limit: 24 })
    ok(ra.results.length > 0 && ra.results.every((r) => !String(r.title).includes('乙海')), '搜索 alpha 不串 beta 卡')
    ok(ra.results.some((r) => r.title === '甲海豆浆'), '搜索 alpha 命中本海卡')
    const rb = searchCards(db.points, '奶茶', { limit: 24 })
    ok(rb.results.some((r) => r.title === '乙海奶茶') && !rb.results.some((r) => r.title === '甲海豆浆'), '搜索 beta 命中本海卡')
    // 面板搜索接口：用进程级 SEAS_DIR（CONSCIOUSNESS_HOME）时按 sea 取
    const { handlePanelRequest } = await import('../lib/fusion-mount.js')
    const resp = handlePanelRequest(root, '/consciousness/home/api/search?sea=alpha&q=' + encodeURIComponent('路演'))
    const body = JSON.parse(resp.body)
    ok(body.ok === true && body.results.some((x) => x.title === '甲海路演') && !body.results.some((x) => x.title === '乙海路演'), '面板搜索 ?sea=alpha 只回甲海路演')
    // searchlog 读端按海（recalledBefore）
    const { recalledBefore } = await import('../lib/searchlog.js')
    const rows = [{ k: 's', sea: 'alpha', q: '豆浆', t: Date.now() - 2 * 86400000 }, { k: 's', sea: 'beta', q: '奶茶', t: Date.now() - 2 * 86400000 }]
    ok(recalledBefore('豆浆', 'alpha', Date.now(), rows).includes('问过一次'), '搜索历史按海命中 alpha')
    ok(recalledBefore('奶茶', 'alpha', Date.now(), rows) === '', 'alpha 不把 beta 的搜索历史当自己的')
  } else if (name === 'export') {
    ensureLayout(root)
    ensureSea(root, 'alpha', { name: '甲' }); ensureSea(root, 'beta', { name: '乙' })
    jw(join(layoutFor(root, 'alpha').evidence, 'data.json'), { points: [P(1, '导出甲一', '甲海导出正文一'), P(2, '导出甲二', '甲海导出正文二')], edges: [] })
    jw(join(layoutFor(root, 'beta').evidence, 'data.json'), { points: [P(1, '导出乙一', '乙海导出正文一')], edges: [] })
    const { exportMirror } = await import('../lib/mirror-export.js')
    const ea = exportMirror('alpha')
    ok(ea.ok === true && ea.n === 2, 'exportMirror(alpha) 导出 2 条')
    const dirA = join(home, '.dsh', 'consciousness-mirror', 'alpha')
    ok(existsSync(dirA), '导出目录按海：consciousness-mirror/alpha')
    const filesA = readdirSync(dirA).filter((f) => f.endsWith('.md'))
    const textA = filesA.map((f) => readFileSync(join(dirA, f), 'utf8')).join('\n')
    ok(filesA.length === 2 && textA.includes('甲海导出正文一') && !textA.includes('乙海导出正文一'), 'alpha 导出只含 alpha 的卡')
    ok(existsSync(join(dirA, '_data.full.json')), '导出带完整 JSON')
    ok(!existsSync(join(home, '.dsh', 'consciousness-mirror', 'beta')), '导出 alpha 不碰 beta 目录')
    const eb = exportMirror('beta')
    ok(eb.ok === true && eb.n === 1 && readdirSync(join(home, '.dsh', 'consciousness-mirror', 'beta')).filter((f) => f.endsWith('.md')).length === 1, 'beta 导出 1 条，各自成目录')
    ok(!existsSync(join(home, '.dsh', 'consciousness-mirror', 'main')), '没有 main 导出目录')
  } else if (name === 'logs-reader') {
    ensureLayout(root)
    ensureSea(root, 'alpha', { name: '甲' }); ensureSea(root, 'beta', { name: '乙' })
    jw(join(layoutFor(root, 'alpha').evidence, 'data.json'), { points: [P(1, '甲卡', '甲'), P(2, '甲卡二', '甲2')], edges: [] })
    jw(join(layoutFor(root, 'beta').evidence, 'data.json'), { points: [P(1, '乙卡', '乙')], edges: [] })
    jw(join(layoutFor(root, 'main').evidence, 'data.json'), { points: [P(1, '主卡', '主')], edges: [] })
    // 每海运行态文件
    jlw(join(root, 'seas', 'alpha', 'audit.log'), [{ t: Date.now(), k: 'write', sea: 'alpha', title: '甲写', kind: 'fact', mood: 'calm' }])
    jlw(join(root, 'seas', 'alpha', 'pick-log.jsonl'), [{ at: Date.now() - 1000, sea: 'alpha', q: '甲的问题', core: [1], rel: [2], ap: 'direct', apWhy: 'direct' }])
    jlw(join(root, 'seas', 'alpha', 'inject.log'), [{ t: Date.now() - 2000, sea: 'alpha', q: '甲的问题', rows: [{ id: 1, w: ['甲卡'] }] }])
    // 全局日志：main 与 beta 混在一起
    jlw(join(home, '.dsh', 'consciousness-audit.log'), [
      { t: 2000, k: 'write', sea: 'main', title: '主写', kind: 'fact' },
      { t: 2100, k: 'write', sea: 'beta', title: '乙写', kind: 'fact' },
      { t: 2200, k: 'write', title: '无海写', kind: 'fact' },
    ])
    jlw(join(home, '.dsh', 'consciousness-pick-log.jsonl'), [
      { at: Date.now() - 5000, sea: 'main', q: '主的问题', core: [1], rel: [], ap: 'hedge', apWhy: 'no-evidence' },
      { at: Date.now() - 4000, sea: 'beta', q: '乙的问题', core: [1], rel: [], ap: 'direct', apWhy: 'direct' },
    ])
    jlw(join(home, '.dsh', 'consciousness-inject.log'), [
      { t: Date.now() - 5000, q: '主的问题', rows: [{ id: 1, w: ['主卡'] }] },
      { t: Date.now() - 4000, q: '主的问题', rows: [{ id: 1, w: ['主卡'] }] },
    ])
    const A = buildData({ proposalRoot: root, turnRoot: root, root, sea: 'alpha' }), B = buildData({ proposalRoot: root, turnRoot: root, root, sea: 'beta' }), M = buildData({ proposalRoot: root, turnRoot: root, root, sea: 'main' })
    ok(A.TURN_REAL.writes.n === 1 && A.TURN_REAL.recentWrites[0].title === '甲写', 'alpha 面板读本海 audit.log（甲写）')
    ok(B.TURN_REAL.recentWrites[0] && B.TURN_REAL.recentWrites[0].title === '乙写' && B.TURN_REAL.totals.write === 1, 'beta 没本海日志 → 回退全局带 sea=beta 的写入（乙写），不读 main/alpha')
    ok(M.TURN_REAL.recentWrites.every((w) => w.title !== '乙写'), 'main 面板的写入不串 beta（按 sea 过滤）')
    ok(M.TURN_REAL.recentWrites.some((w) => w.title === '主写'), 'main 面板读到自己的写入')
    ok(M.TURN_REAL.recentWrites.some((w) => w.title === '无海写'), '旧无 sea 的 write 行按历史兼容归 main（口径明确，不当 P0 红）')
    ok(A.TURN_REAL.q === '甲的问题' && A.TURN_REAL.ap === '直答', 'alpha 面板读本海 pick/inject')
    ok(M.TURN_REAL.q === '主的问题', 'main 面板读 main 的 inject.log（本 fixture 下）')
    ok(!M.TURN_REAL.rows.some((r) => r.id === 2), 'main 面板候选不含 alpha 的卡 id')
    ok(B.TURN_REAL.blank === false && B.TURN_REAL.q === '乙的问题' && B.TURN_REAL.ap === '直答', 'beta 没本海 pick/inject → 回退全局带 sea=beta 的轮次（不假装白板）')
  } else if (name === 'heart-reader') {
    ensureLayout(root)
    ensureSea(root, 'alpha', { name: '甲' }); ensureSea(root, 'beta', { name: '乙' }); ensureSea(root, 'blank', { name: '白板' })
    for (const [s, nm] of [['alpha', '甲'], ['beta', '乙'], ['blank', '白板']]) jw(join(layoutFor(root, s).evidence, 'data.json'), { points: [P(1, nm + '卡', nm)], edges: [] })
    jw(join(root, 'seas', 'alpha', 'heart.json'), { updated: Date.now(), mood: 'calm', moodText: '甲的心境', moodPct: 61, octant: '平静' })
    jw(join(root, 'seas', 'beta', 'heart.json'), { updated: Date.now(), mood: 'low', moodText: '乙的心境', moodPct: 22, octant: '低落' })
    const A = buildData({ proposalRoot: root, turnRoot: root, root, sea: 'alpha' }), B = buildData({ proposalRoot: root, turnRoot: root, root, sea: 'beta' }), C = buildData({ proposalRoot: root, turnRoot: root, root, sea: 'blank' })
    ok(A.HEART.text === '甲的心境' && A.HEART.pct === 61, 'alpha 读本海心跳')
    ok(B.HEART.text === '乙的心境' && B.HEART.pct === 22, 'beta 读本海心跳')
    ok(C.HEART.blank === true && C.HEART.text !== A.HEART.text && C.HEART.text !== B.HEART.text, '白板海没有心跳 → 不回落别海')
    ok(A.HEART.fresh === true, '心跳 24h 内 = fresh')
  } else if (name === 'blank') {
    const { autoBootstrap } = await import('../lib/fusion-bootstrap.js')
    const rep = autoBootstrap({ home })
    ok(rep.mode === 'fresh', '空 HOME → autoBootstrap fresh')
    const newRoot = join(home, '.dsh', 'consciousness')
    const V = buildData({ proposalRoot: newRoot, turnRoot: newRoot, root: newRoot, sea: 'main' })
    ok(V.IDENT.name === '未命名', 'fresh main 中性名「未命名」')
    ok(V.cards.total === 0 && V.SHITAI.episodes.length === 0 && V.SHITAI.self.length === 0, 'fresh main 空记忆/空 episodes/空 self')
    ok(!JSON.stringify(V).includes('大肥鱼') && !JSON.stringify(V).includes('苏苏侠'), 'fresh 不出现私人词')
    ok(V.HEART.fresh === false, 'fresh 没有心跳')
    ok(autoBootstrap({ home }).mode === 'already', '二次启动 already')
  } else if (name === 'gap-heart-runtime') {
    const paths = await import('../lib/paths.js')
    const mood = await import('../lib/mood.js')
    ensureLayout(root)
    ensureSea(root, 'beta', { name: '乙' })
    // 验收口径：main 旧全局只属 main（~/.dsh/consciousness-heart.json）；非 main 只读写 seas/<sea>/heart.json。
    jw(paths.HEART_FILE, { energy: 0.11, fatigue: 0.7, updated: Date.now(), mood: 'calm', moodText: 'main 的心' })
    jw(join(root, 'seas', 'beta', 'heart.json'), { energy: 0.77, fatigue: 0.2, updated: Date.now(), mood: 'low', moodText: 'beta 的心' })
    const main0 = mood.readHeart()
    const beta0 = mood.readHeart('beta', { root })
    ok(Math.abs(Number(main0.energy) - 0.11) < 1e-6 && main0.moodText === 'main 的心', '无信号 readHeart() 仍读 main 旧全局心跳（规格）')
    ok(Math.abs(Number(beta0.energy) - 0.77) < 1e-6 && beta0.moodText === 'beta 的心', 'readHeart(beta,{root}) 只读本海 heart.json，不读 main')
    ok(String(paths.HEART_FILE).startsWith(home) && !String(paths.HEART_FILE).startsWith(root), 'main 心跳保留旧全局路径（按验收口径，不再要求进新根）')
    // 显式写 beta：只写 seas/beta/heart.json，不动 main 全局
    mood.writeHeart({ ...beta0, energy: 0.55, moodText: 'beta 新写的心' }, { sea: 'beta', root })
    ok(Math.abs(Number(mood.readHeart('beta', { root }).energy) - 0.55) < 1e-6, 'writeHeart(...,{sea:beta}) 写进本海 heart.json')
    ok(Math.abs(Number(mood.readHeart().energy) - 0.11) < 1e-6, 'beta 写心跳不动 main 旧全局')
    // 显式写 main：只写全局，不动 beta
    mood.writeHeart({ ...main0, energy: 0.22, moodText: 'main 新写的心' }, { sea: 'main' })
    ok(Math.abs(Number(mood.readHeart().energy) - 0.22) < 1e-6, 'writeHeart(...,{sea:main}) 写 main 旧全局')
    ok(Math.abs(Number(mood.readHeart('beta', { root }).energy) - 0.55) < 1e-6, 'main 写心跳不动 beta heart.json')
  } else if (name === 'gap-inject-log-main') {
    ensureLayout(root)
    ensureSea(root, 'beta', { name: '乙' })
    jw(join(layoutFor(root, 'main').evidence, 'data.json'), { points: [P(1, '主卡', '主')], edges: [] })
    jw(join(layoutFor(root, 'beta').evidence, 'data.json'), { points: [P(1, '乙卡', '乙')], edges: [] })
    // 写端（inject.js）现在每行带 sea：main 写全局（sea:'main'），非 main 写 seas/<sea>/inject.log（sea:<sea>）。
    jlw(join(home, '.dsh', 'consciousness-inject.log'), [
      { t: 1, sea: 'main', q: '主的问题', rows: [{ id: 1, w: ['主卡'] }] },
      { t: 2, sea: 'beta', q: '乙的问题（不该出现在 main）', rows: [{ id: 1, w: ['乙卡'] }] },
    ])
    jlw(join(root, 'seas', 'beta', 'inject.log'), [
      { t: 3, sea: 'beta', q: '乙的问题（不该出现在 main）', rows: [{ id: 1, w: ['乙卡'] }] },
    ])
    const M = buildData({ proposalRoot: root, turnRoot: root, root, sea: 'main' })
    const B = buildData({ proposalRoot: root, turnRoot: root, root, sea: 'beta' })
    ok(M.TURN_REAL.q === '主的问题', '期望：main 只收 sea=main 的 inject 行（实际 q=' + M.TURN_REAL.q + '）')
    ok(M.TURN_REAL.q !== '乙的问题（不该出现在 main）', '期望：main 不把乙海的 inject.log 当自己的最近一轮（实际 q=' + M.TURN_REAL.q + '）')
    ok(M.TURN_REAL.rows.length === 1 && M.TURN_REAL.rows[0].id === 1, '期望：main 候选行只来自本海那行（实际 ' + JSON.stringify(M.TURN_REAL.rows) + '）')
    ok(B.TURN_REAL.q === '乙的问题（不该出现在 main）', '期望：乙海面板读本海 seas/beta/inject.log（实际 q=' + B.TURN_REAL.q + '）')
    ok(B.TURN_REAL.blank === false, '期望：乙海有自己的轮次记录，不再白板起步')
  } else if (name === 'gap-audit-unsealed-main') {
    ensureLayout(root)
    ensureSea(root, 'main', { name: '主' }); ensureSea(root, 'beta', { name: '乙' })
    jw(join(layoutFor(root, 'main').evidence, 'data.json'), { points: [P(1, '主卡', '主')], edges: [] })
    jw(join(layoutFor(root, 'beta').evidence, 'data.json'), { points: [P(1, '乙卡', '乙')], edges: [] })
    const now = Date.now()
    // 验收口径：新写入端已带 sea；全局账本读取按 sea 过滤；旧的无 sea 行按历史遗留归 main（保留兼容）。
    jlw(join(home, '.dsh', 'consciousness-audit.log'), [
      { t: now - 1000, k: 'write', sea: 'main', title: '主写', kind: 'fact' },
      { t: now - 950, k: 'write', sea: 'beta', title: '乙写', kind: 'fact' },
      { t: now - 900, k: 'write-gate', sea: 'beta', sc: 0.3, t: '乙海自动写被挡' },
      { t: now - 850, k: 'memory-flat', sea: 'beta', id: 2, human: 0.2 },
      { t: now - 800, k: 'write-gate', sc: 0.4, t: '旧账无海行' },
      { t: now - 750, k: 'memory-flat', id: 9, human: 0.1 },
      { t: now - 700, k: 'write', title: '旧无海写', kind: 'fact' },
    ])
    jlw(join(root, 'seas', 'beta', 'audit.log'), [
      { t: now - 700, k: 'write', sea: 'beta', title: '乙写', kind: 'fact' },
      { t: now - 650, k: 'write-gate', sea: 'beta', sc: 0.2, t: '乙海自动写被挡' },
      { t: now - 600, k: 'memory-flat', sea: 'beta', id: 2, human: 0.2 },
    ])
    const M = buildData({ proposalRoot: root, turnRoot: root, root, sea: 'main' })
    const B = buildData({ proposalRoot: root, turnRoot: root, root, sea: 'beta' })
    ok(M.TURN_REAL.recentWrites.some((w) => w.title === '主写') && !M.TURN_REAL.recentWrites.some((w) => w.title === '乙写'), '带 sea 的 write 行按海过滤：main 只收 sea=main')
    ok(M.TURN_REAL.recentWrites.some((w) => w.title === '旧无海写'), '旧的无 sea write 行按历史兼容归 main（口径明确）')
    ok(M.TURN_REAL.totals.gate === 1 && B.TURN_REAL.totals.gate === 1, 'write-gate 按 sea 过滤：main 只计旧无 sea 1 条 / beta 只计本海 1 条（实际 main=' + M.TURN_REAL.totals.gate + ' beta=' + B.TURN_REAL.totals.gate + '）')
    ok(!M.TURN_REAL.writes.flat.some((f) => Number(f.id) === 2), '带 sea=beta 的 memory-flat 不落 main 面板')
    ok(M.TURN_REAL.writes.flat.some((f) => Number(f.id) === 9), '旧的无 sea memory-flat 行按历史兼容归 main（口径明确）')
    ok(B.TURN_REAL.writes.n === 1 && B.TURN_REAL.recentWrites[0].title === '乙写', 'beta 面板读本海 seas/beta/audit.log（乙写）')
    ok(B.TURN_REAL.writes.flat.some((f) => Number(f.id) === 2), 'beta 面板读本海 memory-flat')
  } else if (name === 'gap-hottext-pins') {
    ensureLayout(root)
    ensureSea(root, 'alpha', { name: '甲' })
    jw(join(home, '.dsh', 'consciousness-pins.json'), { pins: [{ id: 1, until: '明天该拔' }] })
    const { pinsLine } = await import('../lib/hottext.js')
    const pts = [P(1, '甲海的卡', '甲')]
    ok(pinsLine(pts) === '', '期望：非 main 的 pinsLine 不读全局 main pins（实际 ' + JSON.stringify(pinsLine(pts)) + '）')
  } else if (name === 'gap-preoccupations') {
    ensureLayout(root)
    ensureSea(root, 'beta', { name: '乙' }); ensureSea(root, 'alpha', { name: '甲' })
    fb.bindWindow(root, 'beta', 'w-b')
    const now = Date.now()
    jw(join(home, '.dsh', 'consciousness-preoccupations.json'), { at: now, items: [{ id: 'p-main', kind: 'promise', text: 'main 的私有约定：给苏苏侠买烟', born: now - 1000, injectedCount: 0, done: false }] })
    jw(join(root, 'seas', 'beta', 'preoccupations.json'), { at: now, items: [{ id: 'p-beta', kind: 'promise', text: 'beta 自己的约定：周五交稿', born: now - 1000, injectedCount: 0, done: false }] })
    const pre = await import('../lib/preoccupations.js')
    const got = pre.collect({ promises: [], lastAsked: '', thoughts: [], query: '随便问问' }, now, { sea: 'beta', root })
    ok(got.some((x) => String(x.text).includes('beta 自己的约定')), 'collect({sea:beta}) 读到本海心事账（beta 自己的约定）')
    ok(!got.some((x) => String(x.text).includes('main 的私有约定')), 'collect({sea:beta}) 不带入 main 心事/约定（实际 ' + JSON.stringify(got.map((x) => x.text)) + '）')
    // 窗口绑定解析也能定位到 beta（不强制 callers 都显式传 sea）
    const gotSid = pre.collect({ promises: [], lastAsked: '', thoughts: [], query: '再问问' }, now, { root, sid: 'w-b' })
    ok(!gotSid.some((x) => String(x.text).includes('main 的私有约定')), 'collect({sid:w-b}) 按窗口绑定读 beta，不带 main 心事')
    // 规格：无信号（不传 sea/sid）默认 main，旧全局账本仍可读（旧行为不变）
    const gotMain = pre.collect({ promises: [], lastAsked: '', thoughts: [], query: '' }, now)
    ok(gotMain.some((x) => String(x.text).includes('main 的私有约定')), '无信号/不传 sea 仍读 main 旧账本（规格"无信号=main"）')
  } else if (name === 'gap-panel-search-root') {
    ensureLayout(root)
    ensureSea(root, 'alpha', { name: '甲' })
    jw(join(layoutFor(root, 'alpha').evidence, 'data.json'), { points: [P(1, '环境root甲卡', '甲')], edges: [] })
    const other = join(home, 'other-root')
    ensureLayout(other)
    ensureSea(other, 'other', { name: '另外的根' })
    jw(join(layoutFor(other, 'other').evidence, 'data.json'), { points: [P(1, '自定义root卡', '只该从传入 root 读到')], edges: [] })
    const { handlePanelRequest } = await import('../lib/fusion-mount.js')
    const resp = handlePanelRequest(other, '/consciousness/home/api/search?sea=other&q=' + encodeURIComponent('自定义'))
    const body = JSON.parse(resp.body)
    ok(body.results.some((x) => x.title === '自定义root卡'), '期望：面板搜索按传入 root 读（实际 ' + JSON.stringify(body.results.map((x) => x.title)) + '）')
  } else if (name === 'gap-migrate-clone') {
    const oldRoot = join(home, '.dsh', 'consciousness-seas')
    const oldId = join(home, '.shitai')
    jw(join(oldRoot, 'main', 'data.json'), { points: [P(1, '主海卡', '主')], edges: [] })
    jw(join(oldRoot, 'old-two', 'data.json'), { points: [P(1, '旧二卡', '二')], edges: [] })
    jw(join(oldId, 'identity.json'), { version: 2, name: '大肥鱼', relationship: '并肩', boundaries: ['不劝烟酒'] })
    jw(join(oldId, 'persona.json'), { text: '旧人格档：大肥鱼的私有自述' })
    wl(join(oldId, 'self.jsonl'), JSON.stringify({ id: 's1', text: '我是大肥鱼的私密自述', selfAt: '2026-12-01T00:00:00Z' }) + '\n')
    wl(join(oldId, 'episodes.jsonl'), JSON.stringify({ id: 'e1', role: 'user', text: '主海的私密对话', at: '2026-12-01T00:00:00Z' }) + '\n')
    const { autoBootstrap } = await import('../lib/fusion-bootstrap.js')
    autoBootstrap({ home, force: true })
    const newRoot = join(home, '.dsh', 'consciousness')
    const V2 = buildData({ proposalRoot: newRoot, turnRoot: newRoot, root: newRoot, sea: 'old-two' })
    const dump = JSON.stringify(V2)
    ok(!dump.includes('大肥鱼的私密自述') && !dump.includes('主海的私密对话'), '期望：旧迁移不把 main/旧全局胎的私密自述/episodes 克隆给 old-two（实际胎名=' + V2.IDENT.name + '）')
    ok(V2.IDENT.name !== '大肥鱼', '期望：old-two 不继承全局旧胎名「大肥鱼」')
  } else if (name === 'gap-clone-episodes') {
    ensureLayout(root)
    ensureSea(root, 'alpha', { name: '甲' })
    jlw(join(layoutFor(root, 'alpha').identity, 'episodes.jsonl'), [{ id: 'e1', role: 'user', text: '甲的历史对话', at: '2026-12-01T00:00:00Z' }])
    const cr = fb.createSea(root, 'clone', { from: 'alpha', name: '甲克隆' })
    ok(cr.ok === true, 'clone 建海成功')
    ok(existsSync(join(root, 'seas', 'clone', 'identity', 'episodes.jsonl')), '期望：克隆胎带上 episodes.jsonl')
    const V = buildData({ proposalRoot: root, turnRoot: root, root, sea: 'clone' })
    ok(V.SHITAI.episodes.length === 1, '期望：克隆胎 episodes 计数 = 1（实际 ' + V.SHITAI.episodes.length + '）')
  } else if (name === 'accepted-globals') {
    // 验收口径（lead 16:2x）：audit/search-log/refusal/quality/roles/SEA_LINKS 等全局账本/主海配置
    // 保持全局（不要求迁新根）；但「带 sea 的行按海过滤、不串读」必须成立。旧的无 sea 行归 main 兼容。
    const paths = await import('../lib/paths.js')
    const { recalledBefore } = await import('../lib/searchlog.js')
    const accepted = [
      ['AUDIT_FILE', paths.AUDIT_FILE], ['SEARCH_LOG_FILE', paths.SEARCH_LOG_FILE],
      ['REFUSAL_LOG_FILE', paths.REFUSAL_LOG_FILE], ['QUALITY_FILE', paths.QUALITY_FILE],
      ['ROLES_FILE', paths.ROLES_FILE], ['SEA_LINKS', paths.SEA_LINKS],
    ]
    ok(accepted.every(([, p]) => !String(p).startsWith(root)), '已接受：全局账本/主海配置保持在 $HOME/.dsh（不要求迁新根）')
    // audit 全局账本：main 只读 sea=main 行，不串 beta
    ensureLayout(root)
    ensureSea(root, 'main', { name: '主' }); ensureSea(root, 'beta', { name: '乙' })
    jw(join(layoutFor(root, 'main').evidence, 'data.json'), { points: [P(1, '主卡', '主')], edges: [] })
    jw(join(layoutFor(root, 'beta').evidence, 'data.json'), { points: [P(1, '乙卡', '乙')], edges: [] })
    const now = Date.now()
    jlw(paths.AUDIT_FILE, [
      { t: now - 1000, k: 'write', sea: 'main', title: '主写', kind: 'fact' },
      { t: now - 900, k: 'write', sea: 'beta', title: '乙写', kind: 'fact' },
    ])
    const M = buildData({ proposalRoot: root, turnRoot: root, root, sea: 'main' })
    ok(M.TURN_REAL.recentWrites.some((w) => w.title === '主写') && !M.TURN_REAL.recentWrites.some((w) => w.title === '乙写'), '全局 audit：带 sea 的行按海过滤，main 不读 beta 写入')
    // search-log 全局账本：recalledBefore 按 sea 过滤
    const rows = [
      { k: 's', sea: 'alpha', q: '豆浆', t: Date.now() - 2 * 86400000 },
      { k: 's', sea: 'beta', q: '奶茶', t: Date.now() - 2 * 86400000 },
    ]
    ok(recalledBefore('豆浆', 'alpha', Date.now(), rows).includes('问过一次'), '全局 search-log：alpha 命中本海历史')
    ok(recalledBefore('奶茶', 'alpha', Date.now(), rows) === '', '全局 search-log：alpha 不读 beta 历史')
  } else if (name === 'gap-real-state') {
    // 必须修：relation / moodline / thinkauto 仍是全局单文件，且注入/路由按全局读
    // （inject.js:883 recordDims / :1792 recordToday / :1795 recentHistory / :2111 readThoughts）。
    // state-sea 收口后复跑；以下按「按海 API + 文件不串」验收，未收口时这些断言就是 GAP 证据。
    ensureLayout(root)
    ensureSea(root, 'alpha', { name: '甲' }); ensureSea(root, 'beta', { name: '乙' })
    const now = Date.now()
    const rel = await import('../lib/relationlog.js')
    const ml = await import('../lib/moodline.js')
    const ta = await import('../lib/thinkauto.js')
    // --- relation ---
    const relGlobal = join(home, '.dsh', 'consciousness-relation.json')
    const relBeta = join(root, 'seas', 'beta', 'relation.json')
    jw(relGlobal, { version: 1, days: { '2026-12-27': { score: 1, stage: 'main 关系', trust: 1, events: 1, kept: 0, broken: 0, at: now - 86400000 } } })
    jw(relBeta, { version: 1, days: { '2026-12-27': { score: 2, stage: 'beta 关系', trust: 2, events: 2, kept: 1, broken: 0, at: now - 86400000 } } })
    const histB = rel.recentHistory(14, { sea: 'beta', root })
    ok(JSON.stringify(histB).includes('beta 关系') && !JSON.stringify(histB).includes('main 关系'), 'relation：recentHistory(14,{sea:beta}) 只读本海（实际 ' + JSON.stringify(histB).slice(0, 100) + '）')
    ok(JSON.stringify(rel.recentHistory(14)).includes('main 关系'), 'relation：无信号/不传 sea 仍读 main 旧全局（规格）')
    const beforeRel = readFileSync(relGlobal, 'utf8')
    try { rel.recordToday({ events: 1, kept: 1, broken: 0 }, now, { sea: 'beta', root }) } catch {}
    ok(readFileSync(relGlobal, 'utf8') === beforeRel, 'relation：beta 写今天不污染全局 main 账本')
    // --- moodline ---
    const mlGlobal = join(home, '.dsh', 'consciousness-moodline.json')
    const mlBeta = join(root, 'seas', 'beta', 'moodline.json')
    jw(mlGlobal, { version: 1, days: { '2026-12-27': { n: 1, avg: { calm: 0.1, flutter: 0, lonely: 0, weary: 0 }, peak: null, series: [] } } })
    jw(mlBeta, { version: 1, days: { '2026-12-27': { n: 2, avg: { calm: 0.9, flutter: 0, lonely: 0, weary: 0 }, peak: null, series: [] } } })
    const daysB = ml.recentDays(14, { sea: 'beta', root })
    ok(JSON.stringify(daysB).includes('0.9') && !JSON.stringify(daysB).includes('0.1'), 'moodline：recentDays(14,{sea:beta}) 只读本海（实际 ' + JSON.stringify(daysB).slice(0, 100) + '）')
    const beforeMl = readFileSync(mlGlobal, 'utf8')
    ml.recordDims({ calm: 0.55, flutter: 0.2, lonely: 0.1, weary: 0.1 }, now + 1000, { sea: 'beta', root })
    ok(readFileSync(mlGlobal, 'utf8') === beforeMl, 'moodline：beta recordDims 不污染全局 main 折线')
    const _d = new Date(now + 1000)
    const _todayKey = _d.getFullYear() + '-' + String(_d.getMonth() + 1).padStart(2, '0') + '-' + String(_d.getDate()).padStart(2, '0')
    ok(ml.recentDays(14, { sea: 'beta', root }).some((x) => x.day === _todayKey), 'moodline：beta 今天写进本海折线')
    // --- thinkauto ---
    const taGlobal = join(home, '.dsh', 'consciousness-thoughts.json')
    jw(taGlobal, { at: now, items: [{ id: 't-main', seedId: 1, seedTitle: 'main 的想', at: now - 1000 }] })
    const thoughtsB = ta.readThoughts({ sea: 'beta', root })
    ok(!JSON.stringify(thoughtsB).includes('main 的想'), 'thinkauto：readThoughts({sea:beta}) 不读全局 main 念头（实际 ' + JSON.stringify(thoughtsB).slice(0, 100) + '）')
    ok(JSON.stringify(ta.readThoughts()).includes('main 的想'), 'thinkauto：无信号/不传 sea 仍读 main 旧全局（规格）')
    // --- 生产调用点接线（静态契约；防止模块按海但 inject 仍按全局调）---
    const injectSrc = readFileSync(new URL('../lib/inject.js', import.meta.url), 'utf8')
    ok(/recordDims\(_d8,\s*Date\.now\(\),\s*sea\)/.test(injectSrc), 'inject.js：recordDims 传 sea')
    ok(/recordToday\(_st,\s*Date\.now\(\),\s*sea\)/.test(injectSrc), 'inject.js：recordToday 传 sea')
    ok(/recentHistory\(14,\s*sea\)/.test(injectSrc), 'inject.js：recentHistory 传 sea')
    ok(/readThoughts\(sea\)/.test(injectSrc), 'inject.js：readThoughts 传 sea')
  } else if (name === 'gap-tools-main') {
    ensureLayout(root)
    ensureSea(root, 'main', { name: '主' }); ensureSea(root, 'beta', { name: '乙' })
    jw(join(layoutFor(root, 'main').evidence, 'data.json'), { points: [P(1, '主海独有秘密', '主海独有秘密：主海私事')], edges: [] })
    jw(join(layoutFor(root, 'beta').evidence, 'data.json'), { points: [P(1, '乙海独有秘密', '乙海独有秘密：乙海私事')], edges: [] })
    fb.bindWindow(root, 'beta', 'w-b')
    const T = await import('../lib/tools.js')
    const exec = { agent: { session: { header: { id: 'w-b' } } } }
    const r = await T.searchTool.execute({ query: '独有秘密', review: false }, exec)
    const log = String((r && r.log) || '')
    ok(log.includes('乙海独有秘密') && !log.includes('主海独有秘密'), '期望：memory_search 不传 sea 时按窗口绑定读乙海（实际：' + log.replace(/\s+/g, ' ').slice(0, 120) + '）')
    const l = await T.listTool.execute({}, exec)
    const llog = String((l && l.log) || '')
    ok(llog.includes('乙海独有秘密') && !llog.includes('主海独有秘密'), '期望：memory_list 不传 sea 时按窗口绑定读乙海（实际：' + llog.replace(/\s+/g, ' ').slice(0, 120) + '）')
  } else if (name === 'gap-kernel-main') {
    ensureLayout(root)
    ensureSea(root, 'main', { name: '主' }); ensureSea(root, 'beta', { name: '乙' })
    jw(join(layoutFor(root, 'main').evidence, 'data.json'), { points: [P(1, '主卡', '主')], edges: [] })
    jw(join(layoutFor(root, 'beta').evidence, 'data.json'), { points: [P(1, '乙卡', '乙')], edges: [] })
    fb.bindWindow(root, 'beta', 'w-b')
    const { listFusionTools } = await import('../lib/fusion-tools.js')
    const mem = listFusionTools().find((t) => t.name === 'shitai_memory')
    const r = await mem.execute({ title: '内核写测试', text: '从乙海窗口调 shitai_memory，本该落乙海。' })
    ok(r && r.ok, 'shitai_memory 调用成功：' + String(r && r.log || '').slice(0, 160))
    const B = buildData({ proposalRoot: root, turnRoot: root, root, sea: 'beta' }), M = buildData({ proposalRoot: root, turnRoot: root, root, sea: 'main' })
    ok(B.CARDS.some((c) => c.title === '内核写测试') && !M.CARDS.some((c) => c.title === '内核写测试'),
      '期望：shitai_memory 在乙海窗口写乙海（实际 beta=' + B.CARDS.some((c) => c.title === '内核写测试') + ' main=' + M.CARDS.some((c) => c.title === '内核写测试') + '）')
  } else {
    throw new Error('未知用例：' + name)
  }

  const result = { ok: true, case: name, assertions: out.length, root, home }
  console.log('__RESULT__' + JSON.stringify(result))
}

/* ============================== 父进程 ============================== */
if (process.env[CHILD]) {
  try {
    await child()
  } catch (e) {
    console.error('FAIL ' + (e && e.stack ? e.stack : e))
    process.exitCode = 1
  }
} else if (inProbe) {
  // 实跑全部用例（PASS + GAP）：看当前实现到底过不过；不造假
  const results = []
  const allProbe = [
    ...PASS_CASES.map(([label, name]) => ({ label, name })),
    ...GAP_CASES.map(([label, name]) => ({ label, name })),
  ]
  for (const { label, name } of allProbe) {
    const base = mkdtempSync(join(tmpdir(), 'fuse-audit-gap-'))
    const home = join(base, 'home')
    mkdirSync(home, { recursive: true })
    let r = null
    try {
      const p = spawnSync(process.execPath, [SELF], { env: { ...childEnv(home), [CHILD]: name }, encoding: 'utf8', timeout: 120000, windowsHide: true })
      const line = String(p.stdout || '').split(/\r?\n/).filter((x) => x.startsWith('__RESULT__')).pop()
      r = { case: name, pass: p.status === 0 && !!line, fail: p.status === 0 ? null : String(p.stderr || '').split(/\r?\n/).filter((x) => x.includes('AssertionError') || x.includes('FAIL'))[0] || String(p.stderr || '').slice(-400) }
    } finally { try { rmSync(base, { recursive: true, force: true }) } catch {} }
    results.push({ label, ...r })
    console.log((r.pass ? 'PASS ' : 'FAIL ') + name + (r.fail ? ' :: ' + r.fail : ''))
  }
  console.log('__PROBE__' + JSON.stringify(results))
} else {
  for (const [label, name] of PASS_CASES) {
    test(label, () => {
      const r = runCase(name)
      assert.ok(r.assertions >= 1, '断言数过少：' + r.assertions)
    })
  }
  for (const [label, name, why] of GAP_CASES) {
    test(label, { skip: why }, () => {
      runCase(name)
    })
  }
}
