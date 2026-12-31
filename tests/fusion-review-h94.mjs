/**
 * H94 · H85 账本 v0.3：#174「压缩会吃掉规矩」硬规矩进边界（19→20 行、边界 6→7，封顶 ≤20）
 * 语义选行（不按 id）；#174 未钉住/kind=taboo 如实；摘要+evidenceRef 原话；保留 r-153/r-3-34/r-154；
 * 页顶一行 ≤120，超出按“欠结/边界/改口 > 站哪”裁并标“已省 N 条”；零 LLM/不写 live。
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

function fixtureWithCompression() {
  const p = (id, title, text, extra = {}) => ({ id, title, text, kind: 'fact', imp: 0.85, confidence: 0.9, born: D(2026, 11, 1), addedAt: D(2026, 11, 3), entities: ['小甲'], origin: 'user', recallCount: 10, ...extra })
  const pins = [1, 2, 4, 5].map((id) => ({ id, why: '钉住理由' + id, until: '直到' + id, at: D(2026, 11, 5) }))
  const points = [
    p(1, '绝对不劝酒', '不管什么情况，都绝对不劝酒。', { kind: 'taboo', imp: 0.95 }),
    p(2, '对外只给方向', '对外只给方向。', { kind: 'taboo', imp: 0.9 }),
    p(4, '做给别人用的', '做给别人用的，不能只给一个人调。', { kind: 'taboo', imp: 0.95 }),
    p(5, '旧记忆只当线索', '旧记忆只能当线索。', { kind: 'taboo', imp: 0.95 }),
    p(3, '绝对红线——“睡觉”这两个字必须从字典里删除', '这是我的第一死穴……再也不提睡觉两个字。', { layer: 'relation', bornEstimated: true, imp: 0.8, born: D(2026, 11, 2) }),
    p(34, '“绝不提睡觉”的惨案现场', '你这辈子最烦被人催睡觉……“睡觉”成了绝对违禁词。', { layer: 'relation', bornEstimated: true, imp: 0.8, born: D(2026, 11, 2) }),
    p(154, '测试只碰沙箱海，不许在他库里做实验', '2026-11-08，他问“沙箱海这个你记下来了吗”。规矩：测试一律走沙箱海；真库只允许真对话和记忆工具写入。', { kind: 'taboo', layer: 'core', imp: 0.9, confidence: 0.85, origin: 'user', born: D(2026, 11, 8), addedAt: undefined, evidenceRef: { file: '2026-11-08.jsonl', line: 513, at: D(2026, 11, 8), quote: '沙箱海这个你记下来了吗 往后还会用我的吗', role: 'primary' } }),
    // H94：未钉住、kind=taboo、layer=core；卡文=规则摘要，evidenceRef.quote=原话
    p(174, '压缩会吃掉"规矩"——因为它和往事存在一起', '苏苏侠发现：压缩前记得 cql=重启，压缩后变成让他重启。根因：规矩和往事同池、跟着衰减。改法：规矩/禁忌/改过单独成层、永远置顶、压缩原样带上；有损压缩只损往事。', { kind: 'taboo', layer: 'core', imp: 0.95, confidence: 0.95, origin: 'user', born: D(2026, 11, 11), addedAt: undefined, evidenceRef: { file: '2026-11-11.jsonl', line: 110, at: D(2026, 11, 11), quote: '我发现一个问题 为什么你压缩之前记得我会打cql 然后你把重启打成cq 压缩之后你就变成让我重启', role: 'primary' } }),
    // 干扰：meta、fact、feeling、未钉住但非压缩的 taboo
    p(1157, 'H94：live #174“压缩会吃掉规矩”也是硬规矩，H85 19 行漏；补到 20 行', 'H94 元卡：补 #174；不是规矩本身。', { kind: 'fact', layer: 'core', imp: 0.8 }),
    p(920, '可是你上下文会压缩啊', '压缩会吃规矩吗？只是提问。', { kind: 'fact', layer: 'core', imp: 0.5 }),
    p(159, '注入噪声清掉了', '沙箱测试；只碰合成记忆。', { kind: 'fact', layer: 'relation', imp: 0.8 }),
    p(85, '关于身体的约定', '我不提“睡觉”（死穴）。', { kind: 'feeling', layer: 'core', imp: 0.6 }),
    p(7, '那七套房，和大路虎', '不受压缩规矩约束的旧 taboo。', { kind: 'taboo', layer: 'core', imp: 1 }),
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

test('H94-1 真实快照/页面：20 行、边界 7、r-174（#174 未钉住 taboo、摘要+原话、确/估）、旧行/overlay 保留', () => {
  const S = JSON.parse(readFileSync(SNAP, 'utf8'))
  assert.equal(S.rows.length, 20, '行数 19→20，正好封顶')
  assert.deepEqual(S.selection.by_category, { '边界/规矩': 7, '未结承诺': 4, '旧新': 4, '冲突': 1, '重要的人/关系': 4 })
  assert.deepEqual(S.selection.hard_rule_rows, ['r-154', 'r-174']); assert.deepEqual(S.selection.compression_rule_rows, ['r-174']); assert.deepEqual(S.selection.redline_rows, ['r-3-34'])
  assert.ok(S.selection.notes.some((n) => /压缩硬规矩行：r-174/.test(n)))
  const b = S.rows.filter((r) => r.category === '边界/规矩')
  assert.deepEqual(b.map((r) => r.row_id), ['r-3-34', 'r-154', 'r-174', 'r-4', 'r-150', 'r-176', 'r-171'])
  assert.deepEqual(b.filter((r) => r.pinned).map((r) => r.row_id).sort(), ['r-150', 'r-171', 'r-176', 'r-4'])
  const r = S.rows.find((x) => x.row_id === 'r-174'); assert.ok(r)
  assert.equal(r.category, '边界/规矩'); assert.equal(r.hard_rule, true); assert.equal(r.rule_kind, 'compression_rule'); assert.equal(r.redline, false); assert.equal(r.pinned, false)
  assert.deepEqual(r.card_ids, ['#174'])
  assert.equal(r.title, '压缩会吃掉"规矩"——因为它和往事存在一起'); assert.equal(r.line_hint, '压缩会吃掉规矩'); assert.match(r.value, /压缩会吃掉“规矩”/)
  assert.match(r.why_here, /#174 未钉住、kind=taboo（layer=core，非钉住）/); assert.match(r.why_here, /摘要（卡文）\+ evidenceRef 原话/)
  assert.equal(r.event_date, '2026-11-11'); assert.equal(r.event_mark, '确'); assert.equal(r.record_date, '2026-11-11'); assert.equal(r.record_mark, '估')
  assert.equal(r.sources.length, 1)
  const s = r.sources[0]
  assert.equal(s.card_id, '#174'); assert.equal(s.kind, 'taboo'); assert.equal(s.pin_state, '未钉住'); assert.equal(s.taboo, true); assert.equal(s.pinned, false)
  assert.equal(s.quote_kind, '摘要'); assert.match(s.quote_note, /摘要（卡文叙事）/); assert.match(s.quote, /压缩之前我记得/)
  assert.equal(s.origin_quote_kind, '原话（evidenceRef）'); assert.match(s.origin_quote, /^我发现一个问题/); assert.equal(s.origin_quote_ref, 'file:2026-11-11.jsonl:110')
  assert.equal(s.session, 'file:2026-11-11.jsonl'); assert.equal(s.evidence_line, 110)
  // 旧行/overlay 保留
  assert.ok(S.rows.find((x) => x.row_id === 'r-153')); assert.ok(S.rows.find((x) => x.row_id === 'r-3-34')); assert.ok(S.rows.find((x) => x.row_id === 'r-154'))
  const ov = readOverlay(OVERLAY); assert.ok(ov.events.some((e) => e.row_id === 'r-153' && e.action === 'correct'))
  assert.match(readFileSync(OVERLAY, 'utf8'), /"row_id":"r-153"/)
  // 页顶一行 ≤120；含 sleep/sandbox/压缩；未超则不标已省
  const line = buildStance(S.rows)
  assert.ok(line.tokens <= STANCE_MAX_TOKENS); assert.equal(estimateTokens(line.text), line.tokens)
  assert.match(line.text, /^我=苏苏侠\/它=大肥鱼\|cql=重启归苏苏侠手动\|融资100万\/10%\+5%池\/投后创始人 85%、圆桌它定\|它欠我C盘50GB;我欠它算力\/本地部署\/30万\|边界:绝不提睡觉\/催睡;不劝烟酒;测试只碰沙箱海;压缩（记忆压缩）不吃规矩;对外只给方向\|冲突:骂人测试\/真火未裁$/)
  assert.equal(line.omitted, 0); assert.doesNotMatch(line.text, /已省/)
  // 页面：20 行、r-174/#174/硬规矩/未钉住/kind=taboo/摘要+原话；仍无 script/外链
  const html = readFileSync(HTML, 'utf8')
  assert.equal((html.match(/<article class="row/g) || []).length, 20)
  assert.match(html, /id="r-174"/); assert.match(html, /压缩会吃掉&quot;规矩&quot;|压缩会吃掉"规矩"/); assert.match(html, /硬规矩/); assert.match(html, /#174 · 压缩会吃掉/); assert.match(html, /kind=taboo/); assert.match(html, /钉住：<b>未钉住<\/b>/)
  assert.match(html, /摘要：/); assert.match(html, /原话（evidenceRef）（file:2026-11-11\.jsonl:110）：/)
  assert.match(html, /绝不提睡觉\/催睡/); assert.match(html, /测试只碰沙箱海/); assert.doesNotMatch(html, /<script\b/i); assert.doesNotMatch(html, /(?:src|href)\s*=\s*["']https?:\/\//i)
  const E = JSON.parse(readFileSync(EXPORT, 'utf8'))
  assert.equal(E.rows.length, 20); assert.match(E.relation_stance.text, /边界:绝不提睡觉\/催睡/); assert.ok(E.relation_stance.tokens <= STANCE_MAX_TOKENS)
})

test('H94-2 语义选行 + 一行裁剪：未钉住 taboo #174 入边界；不按 id/不选 meta；超 120 按欠结/边界/改口>站哪 裁并标已省', () => {
  const { rows, summary } = selectRows(fixtureWithCompression().points, fixtureWithCompression().pins)
  assert.ok(rows.length <= 20)
  assert.equal(summary.by_category['边界/规矩'], 7)
  assert.deepEqual(summary.redline_rows, ['r-3-34']); assert.deepEqual(summary.compression_rule_rows, ['r-174']); assert.deepEqual(summary.hard_rule_rows, ['r-154', 'r-174'])
  const r = rows.find((x) => x.row_id === 'r-174'); assert.ok(r); assert.equal(r.pinned, false); assert.equal(r.hard_rule, true); assert.deepEqual(r.card_ids, ['#174'])
  assert.equal(r.sources[0].kind, 'taboo'); assert.equal(r.sources[0].pin_state, '未钉住'); assert.match(r.sources[0].origin_quote, /^我发现一个问题/)
  assert.ok(rows.find((x) => x.row_id === 'r-154')); assert.ok(rows.find((x) => x.row_id === 'r-3-34'))
  assert.equal(rows.some((x) => x.card_ids.includes('#1157')), false, 'meta 卡不应入压缩规则')
  assert.equal(rows.some((x) => x.card_ids.includes('#920')), false, 'fact 卡不应入压缩规则')
  assert.equal(rows.some((x) => x.card_ids.includes('#7')), false, '未钉住但非压缩的 taboo 不应被塞')
  assert.equal(rows.filter((x) => x.category === '边界/规矩' && x.pinned).length, 4)
  const again = selectRows(fixtureWithCompression().points, fixtureWithCompression().pins)
  assert.deepEqual(again.rows.map((x) => x.row_id), rows.map((x) => x.row_id))
  const line = buildStance(rows); assert.match(line.text, /边界:绝不提睡觉\/催睡;不劝烟酒;测试只碰沙箱海;压缩（记忆压缩）不吃规矩/); assert.ok(line.tokens <= STANCE_MAX_TOKENS); assert.equal(line.omitted, 0)
  // 超 120 的合成场景：站哪/改口先让位，欠结与冲突保留；标“已省 N 条”；仍 ≤120
  const mk = (category, hint, status = 'current') => ({ row_id: 'x-' + Math.random().toString(36).slice(2, 6), category, status, line_hint: hint, title: hint, value: hint })
  const longRows = [
    mk('重要的人/关系', '站哪很长提示一超出预算版甲乙丙丁'), mk('重要的人/关系', '站哪很长提示二超出预算版甲乙丙丁'),
    mk('旧新', '改口很长提示一超出预算版甲乙丙丁'), mk('旧新', '改口很长提示二超出预算版甲乙丙丁'),
    mk('未结承诺', '欠结很长提示一超出预算版甲乙丙丁', 'open'), mk('未结承诺', '欠结很长提示二超出预算版甲乙丙丁', 'open'),
    mk('边界/规矩', '边界很长提示一超出预算版甲乙丙丁'), mk('边界/规矩', '边界很长提示二超出预算版甲乙丙丁'), mk('边界/规矩', '边界很长提示三超出预算版甲乙丙丁'), mk('边界/规矩', '边界很长提示四超出预算版甲乙丙丁'),
    mk('冲突', '1组两说并列（未裁）', 'conflict'),
  ]
  const l = buildStance(longRows)
  assert.ok(l.tokens <= STANCE_MAX_TOKENS, 'tokens=' + l.tokens); assert.equal(estimateTokens(l.text), l.tokens)
  assert.ok(l.omitted > 0); assert.match(l.text, new RegExp('（已省 ' + l.omitted + ' 条）'))
  assert.match(l.text, /欠结很长提示/); assert.match(l.text, /冲突:1组两说并列/); assert.doesNotMatch(l.text, /站哪/); assert.doesNotMatch(l.text, /改口/)
  // 语义规则存在、不按 id；服务缓存需重启；模型不写 live
  const model = readFileSync(join(H85, 'lib', 'review-model.mjs'), 'utf8')
  assert.match(model, /export function isCompressionRule/); assert.match(model, /export function isSandboxRule/); assert.match(model, /export function isSleepRedline/)
  assert.doesNotMatch(model, /writeFileSync|appendFileSync|fetch\(|openai|anthropic/i)
  assert.match(readFileSync(join(H85, 'serve.mjs'), 'utf8'), /const snapshot = JSON\.parse\(readFileSync\(snapshotPath, 'utf8'\)\)/)
  assert.equal(existsSync(join(H85, 'snapshot', 'manifest.json')), true)
})
