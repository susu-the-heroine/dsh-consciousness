import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import * as W from '../lib/write-ops.js'
import { oldCards, writeSandboxRaw, CLASSIFY_CASES, GROUND_CASES } from '../experiments/write-ops/fixtures.mjs'
import { runRollbackDrill } from '../experiments/write-ops/rollback-drill.mjs'

function sandbox() {
  const root = mkdtempSync(join(tmpdir(), 'e4-wo-test-'))
  writeSandboxRaw(root, 'main')
  return root
}
function cleanup(root) { try { rmSync(root, { recursive: true, force: true }) } catch {} }

test('E4 文本工具：引号/括号内不断句、带单位数字、实词二字片段', () => {
  const s = '他说：“我不吃辣。”下一句。他体重 230 斤，现在 150 斤。'
  const parts = W.splitSentences(s)
  assert.equal(parts.length, 2)
  assert.match(parts[0], /我不吃辣/)
  assert.match(parts[0], /下一句/)
  assert.deepEqual(W.keyNumbers('融资 100 万、15%，减到 160 斤'), new Set(['100万', '15%', '160斤']))
  const nd = W.numericDiff('融资条款新口径：100 万、10%', '融资条款口径：100 万、15%')
  assert.equal(nd.changed, true)
  assert.deepEqual(nd.added, ['10%'])
  assert.equal(W.numericDiff('体重 230 斤', '体重 230 斤').changed, false)
  assert.ok(W.jaccard('他每天抽两包烟，还没戒。', '他每天抽两包烟，还没戒。') === 1)
  assert.equal(W.isAutomatedUserText('[SCHEDULE REMINDER BATCH] 继续'), true)
  assert.equal(W.isAutomatedUserText('我回来了 要到钱了'), false)
})

test('E4 原话落地矩阵：autoextract 严拦 / model 降级 / 人工标 noQuote 不硬拦', () => {
  const root = sandbox()
  try {
    let n = 0
    for (const c of GROUND_CASES) {
      const want = { autoextract: c.expect.autoextract, model: c.expect.model, user: c.expect.user }
      for (const source of ['autoextract', 'model', 'user']) {
        if (!want[source]) continue
        const g = W.groundWrite({ ...c.candidate, source }, { root, sea: 'main', rawRoot: root })
        const e = want[source]
        assert.equal(g.decision, e.decision, `${c.name} / ${source} decision=${g.decision} reasons=${g.reasons}`)
        if (e.uncertainty) assert.equal(g.uncertainty, e.uncertainty, `${c.name} / ${source} uncertainty`)
        if (e.confidenceCap != null) assert.equal(g.confidenceCap, e.confidenceCap, `${c.name} / ${source} cap`)
        if (e.verbatim != null) assert.equal(g.stats.verbatim, e.verbatim, `${c.name} / ${source} verbatim`)
        if (e.paraphrase != null) assert.equal(g.stats.paraphrase, e.paraphrase, `${c.name} / ${source} paraphrase`)
        if (e.ungrounded != null) assert.equal(g.stats.ungrounded, e.ungrounded, `${c.name} / ${source} ungrounded`)
        if (e.userBacked != null) assert.equal(g.userBacked, e.userBacked, `${c.name} / ${source} userBacked`)
        if (e.noQuote != null) assert.equal(g.noQuote, e.noQuote, `${c.name} / ${source} noQuote`)
        if (e.quoteFabricated != null) assert.equal(g.fabricatedQuote, e.quoteFabricated, `${c.name} / ${source} fabricated`)
        if (e.quoteGrounded !== undefined) assert.equal(g.quoteGrounded, e.quoteGrounded, `${c.name} / ${source} quoteGrounded`)
        if (source === 'autoextract' && e.decision === 'block') {
          assert.equal(g.noQuote || g.fabricatedQuote || g.stats.ungrounded > 0, true, `${c.name}: block without reason`)
          if (g.evidenceRef && g.fabricatedQuote) assert.equal(g.evidenceRef.quote, '', `${c.name}: fabricated quote must be cleared`)
        }
        if (e.quoteFabricated) assert.equal(g.evidenceRef.quote, '', `${c.name}: quote must be cleared`)
        n++
      }
    }
    assert.ok(n >= 25, 'ground cases too few: ' + n)
  } finally { cleanup(root) }
})

test('E4 分类矩阵：ADD / UPDATE / NOOP + 改口候选必须复核 + 负例不误判', () => {
  const root = sandbox()
  try {
    const cards = oldCards()
    let n = 0
    for (const c of CLASSIFY_CASES) {
      const plan = W.planWrite(c.candidate, { root, sea: 'main', oldCards: cards, rawRoot: root })
      const e = c.expect
      assert.equal(plan.action, e.action, `${c.name}: action=${plan.action}/${plan.subtype}`)
      if (e.subtype) assert.equal(plan.subtype, e.subtype, `${c.name}: subtype=${plan.subtype}`)
      assert.deepEqual([...plan.targetIds].sort((a, b) => a - b), [...e.targetIds].sort((a, b) => a - b), `${c.name}: targets`)
      assert.equal(plan.requiresReview, e.requiresReview, `${c.name}: requiresReview`)
      assert.equal(plan.gate.applyAllowed, e.applyAllowed, `${c.name}: applyAllowed=${plan.gate.applyAllowed} gate=${JSON.stringify(plan.gate)}`)
      if (e.invalidSupersedes != null) assert.equal(plan.invalidSupersedes, e.invalidSupersedes, `${c.name}: invalidSupersedes`)
      if (e.action === 'UPDATE') assert.ok(plan.targetIds.length >= 1, `${c.name}: UPDATE must carry old id`)
      n++
    }
    assert.ok(n >= 14, 'classify cases too few: ' + n)
  } finally { cleanup(root) }
})

test('E4 写入闸：autoextract 无原话/编 quote 拦住；model 降级；改口候选 review 不放行', () => {
  const root = sandbox()
  try {
    const cards = oldCards()
    const noEv = W.planWrite({ title: '无原话', text: '他今天戒烟了。', source: 'autoextract' }, { root, sea: 'main', oldCards: cards, rawRoot: root })
    assert.equal(noEv.action, 'ADD')
    assert.equal(noEv.gate.decision, 'block')
    assert.equal(noEv.gate.blocked, true)
    assert.equal(noEv.gate.applyAllowed, false)
    const modelNoEv = W.planWrite({ title: '无原话', text: '他今天戒烟了。', source: 'model' }, { root, sea: 'main', oldCards: cards, rawRoot: root })
    assert.equal(modelNoEv.gate.decision, 'downgrade')
    assert.equal(modelNoEv.grounding.uncertainty, 'noQuote')
    assert.equal(modelNoEv.confidenceCap, 0.65)
    assert.equal(modelNoEv.gate.applyAllowed, true)
    const fabricated = W.planWrite({ title: '编 quote', text: '他今天戒烟了。', source: 'autoextract', evidence: { file: '2026-12-20.jsonl', line: 11, quote: '他给了小林 5000 元' } }, { root, sea: 'main', oldCards: cards, rawRoot: root })
    assert.equal(fabricated.gate.blocked, true)
    assert.equal(fabricated.grounding.fabricatedQuote, true)
    const change = CLASSIFY_CASES.find((x) => x.name.startsWith('改口候选'))
    const pChange = W.planWrite(change.candidate, { root, sea: 'main', oldCards: cards, rawRoot: root })
    assert.equal(pChange.action, 'UPDATE')
    assert.equal(pChange.requiresReview, true)
    assert.equal(pChange.gate.decision, 'review')
    assert.equal(pChange.gate.applyAllowed, false)
  } finally { cleanup(root) }
})

test('E4 resolveRaw：行号、basename、repost/echo/定时不算用户原话', () => {
  const root = sandbox()
  try {
    const ok = W.resolveRaw(root, 'main', { file: '2026-12-20.jsonl', line: 11, quote: '他今天戒烟了' })
    assert.equal(ok.ok, true)
    assert.equal(ok.userBacked, true)
    const echo = W.resolveRaw(root, 'main', { file: '2026-12-20.jsonl', line: 9 })
    assert.equal(echo.userBacked, false)
    assert.equal(echo.raw.who, 'memory')
    const repost = W.resolveRaw(root, 'main', { file: '2026-12-20.jsonl', line: 8 })
    assert.equal(repost.userBacked, false)
    const scheduled = W.resolveRaw(root, 'main', { file: '2026-12-20.jsonl', line: 13 })
    assert.equal(scheduled.userBacked, false)
    assert.equal(W.resolveRaw(root, 'main', { file: '../data.json', line: 1 }).ok, false)
    assert.equal(W.resolveRaw(root, 'main', { file: 'nope.jsonl', line: 1 }).ok, false)
    assert.equal(W.resolveRaw(root, 'main', { file: '2026-12-20.jsonl', line: 999 }).ok, false)
  } finally { cleanup(root) }
})

test('E4 操作账：按海 append-only、哈希链、篡改可查、控制面不存正文', () => {
  const root = sandbox()
  try {
    const fMain = W.opsFile(root, 'main')
    const fAlpha = W.opsFile(root, 'alpha')
    assert.notEqual(fMain, fAlpha)
    for (let i = 0; i < 3; i++) {
      const r = W.appendOp(root, 'main', { action: ['ADD', 'UPDATE', 'NOOP'][i], source: 'autoextract', targetIds: i === 1 ? [1] : [], newId: i === 0 ? 100 : null, titleHash: 'ab12', textHash: 'cd34', grounding: { decision: 'allow', stats: { verbatim: 1 } } })
      assert.equal(r.ok, true)
    }
    assert.equal(W.appendOp(root, 'alpha', { action: 'ADD', source: 'autoextract', targetIds: [] }).ok, true)
    assert.equal(W.readOps(root, 'main').length, 3)
    assert.equal(W.readOps(root, 'alpha').length, 1)
    const v = W.verifyOps(root, 'main')
    assert.equal(v.ok, true)
    assert.equal(v.byAction.ADD, 1)
    const txt = readFileSync(fMain, 'utf8')
    assert.equal(txt.includes('"text"'), false, 'ledger must not store card body')
    assert.equal(txt.includes('"title"'), false, 'ledger must not store title body')
    // 篡改一行 hash → verify 必须报破链
    const lines = txt.split('\n').filter(Boolean)
    const j = JSON.parse(lines[1])
    j.hash = '0'.repeat(32)
    lines[1] = JSON.stringify(j)
    writeFileSync(fMain, lines.join('\n') + '\n', 'utf8')
    const bad = W.verifyOps(root, 'main')
    assert.equal(bad.ok, false)
    assert.ok(bad.broken.some((b) => b.why === 'hash-mismatch'))
    // 非法海名
    assert.throws(() => W.opsFile(root, '../x'))
    assert.equal(W.appendOp(root, 'bad/sea', { action: 'ADD' }).error, 'bad-sea')
  } finally { cleanup(root) }
})

test('E4 回滚演练：UPDATE 精确恢复、ADD 标 dead 不删、NOOP 不写、冲突拒绝、raw 不动、审计保留', () => {
  const r = runRollbackDrill()
  assert.equal(r.ok, true, r.error || 'drill failed')
  assert.equal(r.steps.updateConflict, 'state-conflict')
  assert.equal(r.steps.updateRollback, 'exact-restore')
  assert.equal(r.steps.doubleUndo, 'rejected')
  assert.equal(r.steps.addRollback, 'dead-kept')
  assert.equal(r.steps.noop, 'noop-no-write')
  assert.equal(r.steps.seaIsolated, true)
  assert.equal(r.steps.chain, 'ok')
  assert.equal(r.rawUnchanged, true)
  assert.equal(r.bodyLeak, false)
  assert.equal(r.backupCreated, true)
  assert.equal(r.liveGuard, true)
  assert.equal(r.liveUntouched, true)
  assert.ok(r.ledgerOps >= 5)
})

test('E4 live 根守卫：默认拒绝写/回滚 live 根，且不新建任何文件', () => {
  const liveRoot = join(homedir(), '.dsh', 'consciousness')
  if (!existsSync(liveRoot)) return
  const f = W.opsFile(liveRoot, 'main')
  const before = existsSync(f) ? statSync(f).size : -1
  const r = W.appendOp(liveRoot, 'main', { action: 'ADD', source: 'autoextract' })
  assert.equal(r.ok, false)
  assert.equal(r.error, 'live-root-guard')
  assert.equal(existsSync(f) ? statSync(f).size : -1, before)
  const rb = W.rollbackOp({ root: liveRoot, sea: 'main', opId: 'wo-x', apply: true })
  assert.equal(rb.ok, false)
  assert.equal(rb.error, 'live-root-guard')
})

test('E4 边界：只以 shadow 接进 autoextract；memory_add / inject / write-js 仍未接，也没有引入第三方依赖', () => {
  const root = join(process.cwd())
  // H21（2026-12-29）：autoextract 已以影子模式接入（只记账/审计，不拦截/不改卡/不回滚）；
  // 其它写入口仍未接，continue 保持「不扩面」。
  for (const rel of ['lib/tools.js', 'lib/inject.js', 'lib/write-js.js']) {
    const p = join(root, rel)
    if (!existsSync(p)) continue
    const s = readFileSync(p, 'utf8')
    assert.equal(/write-ops/.test(s), false, rel + ' 不应 import write-ops（H21 只接 autoextract shadow）')
  }
  const ae = readFileSync(join(root, 'lib/autoextract.js'), 'utf8')
  assert.equal(/write-ops/.test(ae), true, 'autoextract 应已接 write-ops（shadow）')
  assert.equal(/shadowAutoWriteOps/.test(ae), true, 'autoextract 缺 shadowAutoWriteOps 入口')
  assert.equal(/rollbackOp|undoOpOnData|markSuperseded/.test(ae), false, 'autoextract 影子接线不应执行回滚/盖卡')
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  assert.equal(Boolean(pkg.dependencies && Object.keys(pkg.dependencies).some((k) => /write-ops/i.test(k))), false)
})
