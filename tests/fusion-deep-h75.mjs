/**
 * H75 · 深答模式 v0（零 LLM/零写库/零评测）
 * 覆盖：deepRoute 触发/不触发；有界第二跳/子问并集/预算回退；evidence 前置 vs chrono；
 *       无 deep 逐字不变；shadow 只审计（log/上下文不变）；on 才拼；预算不足回退。
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { TEST_HOME, tempRoot, childEnv } from './helpers/test-isolation.mjs'
import { deepRoute } from '../lib/query-router.js'
import { buildDeepEvidence, deepAudit, deepMode, deepOrder, splitSubqueries } from '../lib/deep-evidence.js'
import { buildDeepContext } from '../lib/deep-context.js'

const SELF = fileURLToPath(import.meta.url)
const REPO = join(SELF, '..', '..')
const Q = '为什么林舟和苏苏侠一起做茶具？'

function fixture() {
  const D = (y, m, d) => new Date(y, m - 1, d, 10).getTime()
  const p = (id, title, text, extra = {}) => ({
    id, title, titleFull: title, text, kind: 'fact', era: 'dsh', imp: 0.9, src: 'n' + id, x: 0, y: 0, z: 0,
    born: D(2026, 11, 1), lastSeen: Date.now(), recallCount: 10, strength: 100, arousal: 3, polarity: 0,
    category: ['事件'], confidence: 0.9, entities: [], ...extra,
  })
  return [
    p(1, '林舟和苏苏侠做茶具', '林舟和苏苏侠一起做茶具，还一起去了景德镇。', { born: D(2026, 11, 1), entities: ['林舟', '苏苏侠', '茶具'] }),
    p(2, '林舟喜欢喝茶', '林舟喜欢喝乌龙茶。', { born: D(2026, 10, 20), entities: ['林舟', '乌龙茶'] }),
    p(3, '景德镇之行', '那次去景德镇，苏苏侠买了瓷土，林舟画了杯子。', { born: D(2026, 11, 2), entities: ['苏苏侠', '林舟', '景德镇', '瓷土'] }),
    ...Array.from({ length: 9 }, (_, i) => p(10 + i, '日常记录' + (i + 1), '今天天气不错，出门散步，买了点水果，看了会儿文档，编号' + (i + 1) + '。', { born: D(2026, 9, 1 + i), entities: ['天气', '散步'] })),
    p(13, '杯子与瓷土', '苏苏侠买了瓷土，林舟画了杯子，那趟景德镇带回来的。', { born: D(2026, 11, 2), entities: ['苏苏侠', '林舟', '景德镇', '瓷土'] }),
  ]
}

test('H75-1 deepRoute / 子问 / 开关：多跳/开放/聚合触发；纯 when/单跳/元问法不触发', () => {
  for (const q of [Q, '他姐姐的书店在哪条路？', 'A 和 B 分别多少？', '列举他做过的视频', 'Why did X and Y go together?']) {
    assert.equal(deepRoute(q).deep, true, '应触发：' + q)
  }
  for (const q of ['他哪天去的？', 'When did X go?', '他有没有妹妹？', 'What did X do?', '他今天去了吗？']) {
    assert.equal(deepRoute(q).deep, false, '不应触发：' + q)
  }
  assert.deepEqual(deepMode({}), '', '默认 off')
  assert.equal(deepMode({ C2_DEEP: 'shadow' }), 'shadow')
  assert.equal(deepMode({ C2_DEEP: 'on' }), 'on')
  assert.equal(deepMode({ C2_DEEP: 'off' }), '')
  assert.equal(deepOrder({}), 'evidence'); assert.equal(deepOrder({ C2_DEEP_ORDER: 'chrono' }), 'chrono')
  const subs = splitSubqueries('A 和 B 分别多少？')
  assert.ok(subs.length >= 2 && subs.length <= 3)
  assert.ok(subs.includes('A') && subs.some((x) => x.includes('B')))
  const bs = splitSubqueries('除了茶具，他还喜欢什么？')
  assert.ok(bs.some((x) => /喜欢什么/.test(x)))
})

test('H75-2 有界第二跳/证据块/预算回退 + evidence 前置 vs 时间升序', () => {
  const points = fixture()
  const top10 = points.slice(0, 2)
  const extra = points.slice(2)
  const pkt = buildDeepEvidence({ query: Q, top10, extra, points: [], mode: 'on' })
  assert.equal(pkt.triggered, true); assert.equal(pkt.fallback, null)
  assert.ok(pkt.added.length >= 1 && pkt.added.length <= 8)
  assert.ok(pkt.added.some((x) => x.id === 3), '缺的第二跳证据 #3 应补回')
  assert.equal(pkt.added.some((x) => x.id === 4 || x.id === 10), false, '无关/已在 top10 的不混入')
  assert.ok(pkt.evidenceBlocks.length <= 6)
  assert.ok(pkt.tokenEstimate > 0 && pkt.tokenEstimate <= pkt.budgetTokens)
  const d = deepAudit(pkt)
  assert.equal(d.mode, 'on'); assert.ok(d.added.includes(3)); assert.equal(d.fallback, null)
  // 预算回退：base 超预算 / 追加超预算 / 无新增 / 非深答路由
  assert.equal(buildDeepEvidence({ query: Q, top10, extra, mode: 'on', budgetTokens: 1 }).fallback, 'base-over-budget')
  const over = buildDeepEvidence({ query: Q, top10, extra, mode: 'on', budgetTokens: pkt.baseTokenEstimate + 10 })
  assert.equal(over.fallback, 'over-budget')
  assert.equal(buildDeepEvidence({ query: Q, top10, extra: [], points: [], mode: 'on' }).fallback, 'no-new-evidence')
  assert.equal(buildDeepEvidence({ query: '他哪天去的？', top10, extra, mode: 'on' }).fallback, 'not-deep-route')
  // 上下文：evidence 前置；chrono 升序
  const ce = buildDeepContext({ evidenceBlocks: pkt.evidenceBlocks, top10, order: 'evidence' })
  assert.equal(ce.fallback, null); assert.match(ce.text, /^【深答·证据前置】/); assert.ok(ce.text.indexOf('[E#3]') < ce.text.indexOf('[T#1]'))
  const cc = buildDeepContext({ evidenceBlocks: pkt.evidenceBlocks, top10, order: 'chrono' })
  assert.match(cc.text, /^【深答·时间升序】/)
  const i2 = cc.text.indexOf('[T#2]'), i1 = cc.text.indexOf('[T#1]'), i3 = cc.text.indexOf('[E#3]')
  assert.ok(i2 >= 0 && i1 > i2 && i3 > i1, 'chrono 应按日期升序：10-20 → 11-01 → 11-02')
  assert.equal(buildDeepContext({ evidenceBlocks: [], top10, order: 'evidence' }).fallback, 'no-evidence')
  assert.equal(buildDeepContext({ evidenceBlocks: pkt.evidenceBlocks, top10, order: 'evidence', budgetTokens: 10 }).fallback, 'context-over-budget')
})

function runChild(kind) {
  const root = tempRoot('deep-h75-' + kind)
  const r = spawnSync(process.execPath, ['--no-warnings', join(REPO, 'tests', 'helpers', 'h75-child.mjs')], {
    env: childEnv({ home: TEST_HOME, root, extra: { H75_CASE: kind, C2_NO_EMBED: '1', C2_FUSE_MINPTS: '10' } }),
    encoding: 'utf8', timeout: 120000, windowsHide: true,
  })
  const line = String(r.stdout || '').split(/\r?\n/).filter((x) => x.startsWith('__H75__')).pop()
  assert.ok(line, 'child 无输出：' + String(r.stderr || '').slice(-800))
  return JSON.parse(line.slice(7))
}

test('H75-3 inject：无 deep 逐字不变；shadow 只审计；on 才拼；预算回退等于 off', () => {
    const o = runChild('inject')
    assert.equal(o.off, o.shadow, 'shadow 不得改上下文（逐字一致）')
    assert.doesNotMatch(o.off, /【深答·/)
    assert.match(o.on, /【深答·证据前置】/, 'on 才拼深答块')
    assert.match(o.on, /\[E#3\] 景德镇之行/, '第二跳证据 #3 应进上下文')
    assert.equal(o.budget, o.off, '预算不足/回退时 on 必须退回原上下文（逐字一致）')
    assert.doesNotMatch(o.budget, /【深答·/)
})
test('H75-4 tools：无 deep 无字段/逐字不变；shadow 只审计（log 不变）；on 才拼；预算回退', () => {
    const o = runChild('tools')
    assert.equal(o.off.deep, null, '默认 off 不应有 deep 内容（序列化为 null）')
    assert.doesNotMatch(o.off.log, /【深答·/)
    assert.equal(o.shadow.log, o.off.log, 'shadow 只审计：log 逐字不变')
    assert.equal(o.shadow.deep.mode, 'shadow')
    assert.equal(o.shadow.deep.audit.triggered, true)
    assert.ok(o.shadow.deep.audit.added.includes(2), 'shadow 审计应看到第二跳新增 #2')
    assert.equal(o.shadow.deep.context, undefined, 'shadow 不拼 context')
    assert.match(o.on.log, /^【深答·证据前置】/, 'on 才把证据前置拼进 log')
    assert.match(o.on.log, /\[E#2\] 林舟喜欢喝茶/, '第二跳证据 #2 应进 log')
    assert.ok(o.on.deep && o.on.deep.context && o.on.deep.evidenceBlocks.length >= 1)
    assert.equal(o.budget.log, o.off.log, '预算不足时 on 的 log 与 off 逐字一致')
    assert.equal(o.budget.deep.fallback, 'base-over-budget')
})
test('H75-5 默认/关闭：不设 C2_DEEP 与 C2_DEEP=off 行为一致（无深答、无额外字段）', () => {
    const o = runChild('tools')
    assert.equal(o.off.deep, null)
    assert.doesNotMatch(o.off.log, /【深答·/)
    assert.equal(deepMode({}), '')
})
