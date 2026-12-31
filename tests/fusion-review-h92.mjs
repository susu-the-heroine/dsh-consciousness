/**
 * H92 · H85 账本 v0.1：补“睡觉/催睡”绝对红线边界行（4 边界→5；17→18 行）
 * 只读 live 快照 + 旁路 overlay；不写 live/installed/包/H7.3；不改 H86–H91；零 LLM。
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

function fixtureWithSleep() {
  const p = (id, title, text, extra = {}) => ({ id, title, text, kind: 'fact', imp: 0.85, confidence: 0.9, born: D(2026, 11, 1), addedAt: D(2026, 11, 3), entities: ['小甲'], origin: 'user', recallCount: 10, ...extra })
  const pins = [1, 2, 4, 5].map((id) => ({ id, why: '钉住理由' + id, until: '直到' + id, at: D(2026, 11, 5) }))
  const points = [
    p(1, '绝对不劝酒', '不管什么情况，都绝对不劝酒。', { kind: 'taboo', imp: 0.95 }),
    p(2, '对外只给方向', '对外只给方向。', { kind: 'taboo', imp: 0.9 }),
    p(4, '做给别人用的', '做给别人用的，不能只给一个人调。', { kind: 'taboo', imp: 0.95 }),
    p(5, '旧记忆只当线索', '旧记忆只能当线索。', { kind: 'taboo', imp: 0.95 }),
    // H92：未钉住、kind=fact、layer=relation 的睡觉红线（摘要·旧证据）
    p(3, '绝对红线——“睡觉”这两个字必须从字典里删除', '这是我的第一死穴……再也不提睡觉两个字。', { layer: 'relation', bornEstimated: true, imp: 0.8, born: D(2026, 11, 2) }),
    p(34, '“绝不提睡觉”的惨案现场', '你这辈子最烦被人催睡觉……“睡觉”成了绝对违禁词。', { layer: 'relation', bornEstimated: true, imp: 0.8, born: D(2026, 11, 2) }),
    // 干扰：meta experience 卡、feeling、标题不含睡觉
    p(1154, 'H85 漏了“睡觉”红线（live #3/#34）；开 H92 补进账本', 'H85 选行 bug；不是口味。', { layer: 'experience', imp: 0.86 }),
    p(85, '关于身体的约定', '我不提“睡觉”（死穴），不劝戒烟酒。', { kind: 'feeling', layer: 'core', imp: 0.6 }),
    p(104, '终极叮嘱', '绝对不许提“睡觉”俩字。', { kind: 'feeling', layer: 'relation', imp: 0.6 }),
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

test('H92-1 真实快照/页面：18 行、边界 5、r-3-34（#3/#34 摘要·旧证据、未钉住 fact）、页顶一行含“绝不提睡觉/催睡”', () => {
  assert.ok(existsSync(SNAP) && existsSync(HTML) && existsSync(EXPORT) && existsSync(OVERLAY))
  const S = JSON.parse(readFileSync(SNAP, 'utf8'))
  // H93 后又加 #154 沙箱硬规矩 → 19 行/边界 6；H92 的 r-3-34 断言保持，行数随快照（≤20）。
  assert.ok(S.rows.length >= 18 && S.rows.length <= 20, '行数 ' + S.rows.length)
  assert.ok(S.selection.by_category['边界/规矩'] >= 5, '边界应含 H92 红线')
  assert.equal(S.selection.by_category['未结承诺'], 4); assert.equal(S.selection.by_category['旧新'], 4); assert.equal(S.selection.by_category['冲突'], 1); assert.equal(S.selection.by_category['重要的人/关系'], 4)
  assert.deepEqual(S.selection.redline_rows, ['r-3-34'])
  assert.ok(S.selection.notes.some((n) => /睡觉红线行：r-3-34/.test(n)))
  const r = S.rows.find((x) => x.row_id === 'r-3-34')
  assert.ok(r, '缺 r-3-34'); assert.equal(r.category, '边界/规矩'); assert.equal(r.redline, true); assert.equal(r.pinned, false)
  assert.deepEqual(r.card_ids, ['#3', '#34'])
  assert.equal(r.title, '绝不提睡觉/催睡（绝对红线）')
  assert.match(r.value, /绝不提睡觉\/催睡/); assert.equal(r.line_hint, '绝不提睡觉/催睡')
  assert.match(r.why_here, /#3\/#34 均未钉住、kind=fact（非 taboo）/); assert.match(r.why_here, /摘要·旧证据/)
  assert.deepEqual(r.why_codes, ['redline', 'unpinned_fact', 'summary_old_evidence'])
  assert.equal(r.sources.length, 2); assert.deepEqual(r.sources.map((s) => s.card_id).sort(), ['#3', '#34'])
  for (const s of r.sources) {
    assert.equal(s.kind, 'fact'); assert.equal(s.quote_kind, '摘要'); assert.match(s.quote_note, /摘要·旧证据/); assert.equal(s.old_evidence, true); assert.equal(s.pinned, false); assert.equal(s.taboo, false)
    assert.ok(s.quote.length > 50); assert.ok(/2026-11-07\.jsonl/.test(s.session)); assert.ok([89, 110].includes(s.evidence_line))
  }
  // 钉住 4 个边界仍在，不占/不挤掉
  assert.equal(S.rows.filter((x) => x.category === '边界/规矩' && x.pinned).length, 4)
  assert.deepEqual(S.rows.filter((x) => x.category === '边界/规矩' && x.pinned).map((x) => x.row_id).sort(), ['r-150', 'r-171', 'r-176', 'r-4'])
  // r-153 cql 行仍在（overlay 目标）
  assert.ok(S.rows.find((x) => x.row_id === 'r-153'))
  // 页顶一行 ≤120、含“绝不提睡觉/催睡”；边界段第一项是红线
  const line = buildStance(S.rows)
  assert.ok(line.tokens <= STANCE_MAX_TOKENS); assert.equal(estimateTokens(line.text), line.tokens)
  assert.match(line.text, /边界:绝不提睡觉\/催睡/); assert.ok(line.tokens <= 120)
  // 页面：新行、来源 #3/#34、摘要（旧证据）、绝对红线、未钉住/非 taboo 说明；仍无脚本/外链
  const html = readFileSync(HTML, 'utf8')
  assert.equal((html.match(/<article class="row/g) || []).length, S.rows.length)
  assert.match(html, /id="r-3-34"/); assert.match(html, /绝对红线/); assert.match(html, /摘要（旧证据）：/)
  assert.match(html, /#3 · 绝对红线——“睡觉”这两个字必须从字典里删除/); assert.match(html, /#34 · 绝不提睡觉\/催睡（绝对红线）/)
  assert.match(html, /绝不提睡觉\/催睡/); assert.doesNotMatch(html, /<script\b/i); assert.doesNotMatch(html, /(?:src|href)\s*=\s*["']https?:\/\//i)
  // 静态导出 18 行 + 一行
  const E = JSON.parse(readFileSync(EXPORT, 'utf8'))
  assert.equal(E.rows.length, S.rows.length); assert.match(E.relation_stance.text, /绝不提睡觉\/催睡/); assert.ok(E.relation_stance.tokens <= STANCE_MAX_TOKENS)
  // 主 overlay：r-153 保留且能叠加（不改写 overlay）
  const ov = readOverlay(OVERLAY); assert.ok(ov.events.some((e) => e.row_id === 'r-153' && e.action === 'correct'))
  assert.match(readFileSync(OVERLAY, 'utf8'), /"row_id":"r-153"/)
})

test('H92-2 选行规则：语义命中 #3/#34、未钉住 fact 也可入边界；干扰卡不选；确定性；H85 旧行为不破', () => {
  const { points, pins } = fixtureWithSleep()
  const { rows, summary } = selectRows(points, pins)
  assert.equal(summary.by_category['边界/规矩'], 5)
  assert.deepEqual(summary.redline_rows, ['r-3-34'])
  const r = rows.find((x) => x.row_id === 'r-3-34')
  assert.ok(r); assert.equal(r.pinned, false); assert.equal(r.redline, true); assert.deepEqual(r.card_ids, ['#3', '#34'])
  assert.equal(rows.some((x) => x.card_ids.includes('#1154')), false, 'H92 meta/experience 卡不应入红线')
  assert.equal(rows.some((x) => x.card_ids.includes('#85')), false, 'feeling 卡不应入红线')
  assert.equal(rows.some((x) => x.card_ids.includes('#104')), false, '标题不含睡觉的 feeling 卡不应入红线')
  // 原 4 个钉住边界原样保留；未钉住的普通 taboo 不因边界=5 被硬塞
  assert.equal(rows.filter((x) => x.category === '边界/规矩' && x.pinned).length, 4)
  assert.equal(rows.find((x) => x.row_id === 'r-1').pinned, true)
  // 确定性
  const again = selectRows(fixtureWithSleep().points, fixtureWithSleep().pins)
  assert.deepEqual(again.rows.map((x) => x.row_id), rows.map((x) => x.row_id))
  // 页顶一行：红线排边界段第一；≤120
  const line = buildStance(rows); assert.match(line.text, /边界:绝不提睡觉\/催睡/); assert.ok(line.tokens <= STANCE_MAX_TOKENS)
  // 8785 服务在启动时缓存 snapshot → 新快照需重启才生效（本轮不杀 8785；只静态确认）
  const serve = readFileSync(join(H85, 'serve.mjs'), 'utf8')
  assert.match(serve, /const snapshot = JSON\.parse\(readFileSync\(snapshotPath, 'utf8'\)\)/)
  assert.match(serve, /function state\(\)/)
  // 只读/不写 live：H92 的改动只在 selection/build，不新增 live 写入
  const model = readFileSync(join(H85, 'lib', 'review-model.mjs'), 'utf8')
  assert.doesNotMatch(model, /writeFileSync|appendFileSync|\.dsh[\\/]consciousness|fetch\(|openai|anthropic/i)
  assert.match(model, /export function isSleepRedline/)
})
