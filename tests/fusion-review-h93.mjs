/**
 * H93 · H85 账本 v0.2：#154「测试只碰沙箱海」硬规矩进边界（18→19 行、边界 5→6）
 * 语义选行（不按 id 硬编码）；#154 未钉住/kind=taboo 如实；摘要+evidenceRef 原话；保留 r-3-34/cql r-153；零 LLM/不写 live。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildStance, estimateTokens, selectRows, STANCE_MAX_TOKENS } from '../experiments/review-ledger-h85/lib/review-model.mjs'
import { readOverlay } from '../experiments/review-ledger-h85/serve.mjs'

const HERE = dirname(fileURLToPath(import.meta.url)); const ROOT = resolve(HERE, '..')
const H85 = join(ROOT, 'experiments', 'review-ledger-h85')
const SNAP = join(H85, 'snapshot', 'review-snapshot.json')
const HTML = join(H85, 'review.html')
const OVERLAY = join(H85, 'var', 'review-ledger.jsonl')
const EXPORT = join(H85, 'exports', 'review-export.json')
const D = (y, m, d) => Date.UTC(y, m - 1, d, 2, 0, 0)

function fixtureWithSandbox() {
  const p = (id, title, text, extra = {}) => ({ id, title, text, kind: 'fact', imp: 0.85, confidence: 0.9, born: D(2026, 11, 1), addedAt: D(2026, 11, 3), entities: ['小甲'], origin: 'user', recallCount: 10, ...extra })
  const pins = [1, 2, 4, 5].map((id) => ({ id, why: '钉住理由' + id, until: '直到' + id, at: D(2026, 11, 5) }))
  const points = [
    p(1, '绝对不劝酒', '不管什么情况，都绝对不劝酒。', { kind: 'taboo', imp: 0.95 }),
    p(2, '对外只给方向', '对外只给方向。', { kind: 'taboo', imp: 0.9 }),
    p(4, '做给别人用的', '做给别人用的，不能只给一个人调。', { kind: 'taboo', imp: 0.95 }),
    p(5, '旧记忆只当线索', '旧记忆只能当线索。', { kind: 'taboo', imp: 0.95 }),
    p(3, '绝对红线——“睡觉”这两个字必须从字典里删除', '这是我的第一死穴……再也不提睡觉两个字。', { layer: 'relation', bornEstimated: true, imp: 0.8, born: D(2026, 11, 2) }),
    p(34, '“绝不提睡觉”的惨案现场', '你这辈子最烦被人催睡觉……“睡觉”成了绝对违禁词。', { layer: 'relation', bornEstimated: true, imp: 0.8, born: D(2026, 11, 2) }),
    // H93：未钉住、kind=taboo、layer=core；卡文是叙事摘要，evidenceRef.quote 是原话
    p(154, '测试只碰沙箱海，不许在他库里做实验', '2026-11-08，他问“沙箱海这个你记下来了吗 往后还会用我的吗”。规矩：测试一律走沙箱海；真库只允许真对话和记忆工具写入。', { kind: 'taboo', layer: 'core', imp: 0.9, confidence: 0.85, origin: 'user', born: D(2026, 11, 8), addedAt: undefined, evidenceRef: { file: '2026-11-08.jsonl', line: 513, at: D(2026, 11, 8), quote: '沙箱海这个你记下来了吗 往后还会用我的吗', role: 'primary' } }),
    // 干扰：meta、fact、feeling、未钉住但非沙箱的 taboo
    p(1156, 'H93：live 又有 #154 沙箱规矩，H85 18 行漏了；补进账本', 'H93 元卡：补 #154；不是规矩本身。', { kind: 'fact', layer: 'core', imp: 0.82 }),
    p(159, '注入噪声清掉了', '沙箱测试；只碰合成记忆。', { kind: 'fact', layer: 'relation', imp: 0.8 }),
    p(85, '关于身体的约定', '我不提“睡觉”（死穴）。', { kind: 'feeling', layer: 'core', imp: 0.6 }),
    p(7, '那七套房，和大路虎', '不受沙箱规矩约束的旧 tabooo。', { kind: 'taboo', layer: 'core', imp: 1 }),
    p(10, 'C 盘承诺', 'C 盘不低于 50GB。', { kind: 'promise', open: true, promiseStatus: 'open', promiseWho: 'she', promiseWhat: 'C 盘不低于 50GB' }),
    p(20, '预算 15%', '旧预算 15%。', { imp: 0.9, factKey: 'x', supersededBy: 21, born: D(2026, 11, 10), addedAt: D(2026, 11, 10) }),
    p(21, '预算 10%', '新预算 10%。', { imp: 0.9, factKey: 'x', supersedes: [20], born: D(2026, 11, 20), addedAt: D(2026, 11, 21) }),
    p(30, '说法甲', '那是测试。', { imp: 0.88, conflictWith: [{ id: 31, why: '两说' }] }),
    p(31, '说法乙', '那是真火。', { imp: 0.88, conflictWith: [{ id: 30, why: '两说' }] }),
    p(40, 'cql 是重启', 'cql 是重启。', { imp: 0.75 }),
    p(41, '本名', '本名是小甲鱼。', { imp: 0.8, recallCount: 1500 }),
  ]
  return { points, pins }
}

test('H93-1 真实快照/页面：19 行、边界 6、r-154（#154 未钉住 taboo、摘要+原话、确/估）、r-3-34/r-153 保留', () => {
  const S = JSON.parse(readFileSync(SNAP, 'utf8'))
  // H94 后又加 #174 压缩规矩 → 20 行/边界 7；H93 的 #154/r-154 断言保持，行数随快照（≤20）。
  assert.ok(S.rows.length >= 19 && S.rows.length <= 20, '行数 ' + S.rows.length)
  assert.ok(S.selection.by_category['边界/规矩'] >= 6, '边界应含 H93 沙箱')
  assert.equal(S.selection.by_category['未结承诺'], 4); assert.equal(S.selection.by_category['旧新'], 4); assert.equal(S.selection.by_category['冲突'], 1); assert.equal(S.selection.by_category['重要的人/关系'], 4)
  assert.ok(S.selection.hard_rule_rows.includes('r-154')); assert.deepEqual(S.selection.redline_rows, ['r-3-34'])
  assert.ok(S.selection.notes.some((n) => /沙箱硬规矩行：r-154/.test(n)))
  const b = S.rows.filter((r) => r.category === '边界/规矩')
  assert.ok(b.length >= 6); assert.deepEqual(b.filter((r) => r.pinned).map((r) => r.row_id).sort(), ['r-150', 'r-171', 'r-176', 'r-4'])
  assert.deepEqual(b.slice(0, 2).map((r) => r.row_id), ['r-3-34', 'r-154'])
  const r = S.rows.find((x) => x.row_id === 'r-154'); assert.ok(r)
  assert.equal(r.category, '边界/规矩'); assert.equal(r.hard_rule, true); assert.equal(r.redline, false); assert.equal(r.pinned, false)
  assert.deepEqual(r.card_ids, ['#154'])
  assert.equal(r.title, '测试只碰沙箱海，不许在他库里做实验'); assert.equal(r.line_hint, '测试只碰沙箱海'); assert.match(r.value, /测试只碰沙箱海/)
  assert.match(r.why_here, /#154 未钉住、kind=taboo（layer=core，非钉住）/); assert.match(r.why_here, /摘要（卡文）\+ evidenceRef 原话/)
  assert.deepEqual(r.why_codes, ['hard_rule', 'unpinned_taboo', 'summary_with_origin_quote'])
  assert.equal(r.event_date, '2026-11-08'); assert.equal(r.event_mark, '确'); assert.equal(r.record_date, '2026-11-08'); assert.equal(r.record_mark, '估')
  assert.equal(r.sources.length, 1)
  const s = r.sources[0]
  assert.equal(s.card_id, '#154'); assert.equal(s.kind, 'taboo'); assert.equal(s.pin_state, '未钉住'); assert.equal(s.taboo, true); assert.equal(s.pinned, false)
  assert.equal(s.quote_kind, '摘要'); assert.match(s.quote_note, /摘要（卡文叙事）/); assert.match(s.quote, /沙箱海这个你记下来了吗/)
  assert.equal(s.origin_quote_kind, '原话（evidenceRef）'); assert.equal(s.origin_quote, '沙箱海这个你记下来了吗 往后还会用我的吗'); assert.equal(s.origin_quote_ref, 'file:2026-11-08.jsonl:513')
  assert.equal(s.session, 'file:2026-11-08.jsonl'); assert.equal(s.evidence_line, 513)
  // 旧行保留：sleep r-3-34、cql r-153；overlay r-153 事件仍在
  assert.ok(S.rows.find((x) => x.row_id === 'r-3-34')); assert.ok(S.rows.find((x) => x.row_id === 'r-153'))
  const ov = readOverlay(OVERLAY); assert.ok(ov.events.some((e) => e.row_id === 'r-153' && e.action === 'correct'))
  assert.match(readFileSync(OVERLAY, 'utf8'), /"row_id":"r-153"/)
  // 页顶一行：sleep + sandbox + 老子；≤120
  const line = buildStance(S.rows)
  assert.ok(line.tokens <= STANCE_MAX_TOKENS); assert.equal(estimateTokens(line.text), line.tokens)
  assert.match(line.text, /边界:绝不提睡觉\/催睡/)
  // 页面：19 行、r-154/#154/硬规矩/未钉住/kind=taboo/摘要+原话；仍无 script/外链
  const html = readFileSync(HTML, 'utf8')
  assert.equal((html.match(/<article class="row/g) || []).length, S.rows.length)
  assert.match(html, /id="r-154"/); assert.match(html, /测试只碰沙箱海，不许在他库里做实验/); assert.match(html, /硬规矩/); assert.match(html, /#154 · 测试只碰沙箱海/); assert.match(html, /kind=taboo/); assert.match(html, /钉住：<b>未钉住<\/b>/)
  assert.match(html, /摘要：/); assert.match(html, /原话（evidenceRef）\(file:2026-11-08\.jsonl:513\)|原话（evidenceRef）（file:2026-11-08\.jsonl:513）/)
  assert.match(html, /绝不提睡觉\/催睡/); assert.match(html, /摘要（旧证据）：/); assert.doesNotMatch(html, /<script\b/i); assert.doesNotMatch(html, /(?:src|href)\s*=\s*["']https?:\/\//i)
  const E = JSON.parse(readFileSync(EXPORT, 'utf8'))
  assert.equal(E.rows.length, S.rows.length); assert.match(E.relation_stance.text, /边界:绝不提睡觉\/催睡/); assert.ok(E.relation_stance.tokens <= STANCE_MAX_TOKENS)
})

test('H93-2 语义选行：未钉住 taboo #154 入边界；不按 id/不选 meta/不挤掉旧行；确定性；8785 缓存需重启', () => {
  const { rows, summary } = selectRows(fixtureWithSandbox().points, fixtureWithSandbox().pins)
  assert.equal(summary.by_category['边界/规矩'], 6)
  assert.deepEqual(summary.redline_rows, ['r-3-34']); assert.deepEqual(summary.hard_rule_rows, ['r-154'])
  const r = rows.find((x) => x.row_id === 'r-154'); assert.ok(r); assert.equal(r.pinned, false); assert.equal(r.hard_rule, true); assert.deepEqual(r.card_ids, ['#154'])
  assert.equal(r.sources[0].kind, 'taboo'); assert.equal(r.sources[0].pin_state, '未钉住'); assert.equal(r.sources[0].origin_quote, '沙箱海这个你记下来了吗 往后还会用我的吗')
  assert.equal(rows.some((x) => x.card_ids.includes('#1156')), false, 'meta 卡不应入沙箱规则')
  assert.equal(rows.some((x) => x.card_ids.includes('#159')), false, 'fact 卡不应入沙箱规则')
  assert.equal(rows.some((x) => x.card_ids.includes('#7')), false, '未钉住但非沙箱的 taboo 不应被硬塞')
  assert.equal(rows.filter((x) => x.category === '边界/规矩' && x.pinned).length, 4)
  assert.equal(rows.find((x) => x.row_id === 'r-1').pinned, true)
  assert.ok(rows.find((x) => x.row_id === 'r-3-34'))
  const again = selectRows(fixtureWithSandbox().points, fixtureWithSandbox().pins)
  assert.deepEqual(again.rows.map((x) => x.row_id), rows.map((x) => x.row_id))
  const line = buildStance(rows); assert.match(line.text, /边界:绝不提睡觉\/催睡/); assert.ok(line.tokens <= STANCE_MAX_TOKENS)
  // 服务启动时缓存 snapshot（overlay 才按请求读）→ H93 后 8785 需重启；本轮不杀
  const serve = readFileSync(join(H85, 'serve.mjs'), 'utf8')
  assert.match(serve, /const snapshot = JSON\.parse\(readFileSync\(snapshotPath, 'utf8'\)\)/)
  // 语义规则存在；不按 id 硬编码；只读/live 不写
  const model = readFileSync(join(H85, 'lib', 'review-model.mjs'), 'utf8')
  assert.match(model, /export function isSandboxRule/); assert.match(model, /export function isSleepRedline/)
  assert.doesNotMatch(model, /writeFileSync|appendFileSync|fetch\(|openai|anthropic/i)
  assert.equal(existsSync(join(H85, 'snapshot', 'manifest.json')), true)
})
