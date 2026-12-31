/**
 * H85 · 记忆账本 v0 测试（零 LLM/零 live 写）
 * 合成数据测：确定性选行/字段/四动作/旧新链/冲突并列/一行≤120/overlay/导出/HTTP/安全/转义；
 * 真实最小快照只做结构 smoke（不打印个人内容）；无网络/无 LLM/无新依赖。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync, readdirSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  CATEGORY_ORDER, SCHEMA, STANCE_MAX_TOKENS, applyOverlay, buildEvent, buildStance, estimateTokens, exportJson, exportMarkdown, selectRows, formatDate, formatDateTime,
} from '../experiments/review-ledger-h85/lib/review-model.mjs'
import { esc, renderPage } from '../experiments/review-ledger-h85/lib/review-view.mjs'
import { createReviewServer, safeOverlayPath } from '../experiments/review-ledger-h85/serve.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..')
const SNAP = join(ROOT, 'experiments', 'review-ledger-h85', 'snapshot', 'review-snapshot.json')
const D = (y, m, d) => Date.UTC(y, m - 1, d, 2, 0, 0)
const T = (h = 0, m = 0) => Date.UTC(2026, 11, 29, h, m, 0)

function fixture() {
  const p = (id, title, text, extra = {}) => ({
    id, title, text, kind: 'fact', imp: 0.85, confidence: 0.9, born: D(2026, 11, 1), addedAt: D(2026, 11, 3),
    entities: ['小甲'], origin: 'user', src: '第' + String(id).padStart(3, '0') + '节点', recallCount: 10, ...extra,
  })
  const pins = [
    { id: 1, why: '碰线伤人，用户明令不许', until: '用户撤', at: D(2026, 11, 5) },
    { id: 2, why: '对外答实了会出事', until: '用户公开', at: D(2026, 11, 5) },
    { id: 3, why: '反复犯', until: '三个月没再犯', at: D(2026, 11, 5) },
    { id: 4, why: '不能照单个人调参', until: '无', at: D(2026, 11, 5) },
    { id: 40, why: '认错这个暗号会答错', until: '用户改口', at: D(2026, 11, 5) },
  ]
  const points = [
    p(1, '规矩甲：绝对不劝酒', '不管什么情况，都绝对不劝酒。', { kind: 'taboo', imp: 0.95 }),
    p(2, '对外只给方向', '对外只给方向，不给能直接落代码的东西。', { kind: 'taboo', imp: 0.9 }),
    p(3, '旧记忆只当线索', '旧记忆只能当线索，不能直接当结论。', { kind: 'taboo', imp: 0.95 }),
    p(4, '做给别人用的，不是只给他一个人调的', '做给别人用的，不能只给一个人调。', { kind: 'taboo', imp: 0.95 }),
    p(10, '我答应 · C 盘空闲不低于 50GB', 'C 盘空闲不低于 50GB，不往 C 盘塞大文件；D 盘给我用，E 盘放游戏', { kind: 'promise', open: true, promiseStatus: 'open', promiseWho: 'she', promiseWhat: 'C 盘空闲不低于 50GB，不往 C 盘塞大文件；D 盘给我用，E 盘放游戏', born: D(2026, 11, 8), validFrom: D(2026, 11, 8), addedAt: undefined, src: '约定卡' }),
    p(11, '他答应 · 成了之后本地部署', '成了之后本地部署。', { kind: 'promise', open: true, promiseStatus: 'open', promiseWho: 'he', promiseWhat: '成了之后本地部署', born: D(2026, 11, 20), addedAt: undefined, src: '约定卡' }),
    p(12, '他答应 · 算力/30万机器', '成了挣钱后第一件事花30万配机器。', { kind: 'promise', open: true, promiseStatus: 'open', promiseWho: 'he', promiseWhat: '成了挣钱后第一件事花30万配机器', born: D(2026, 11, 21), addedAt: undefined, src: '约定卡' }),
    p(13, '已关闭承诺', '这件事已经做完。', { kind: 'promise', open: false, promiseStatus: 'done', promiseWho: 'he', promiseWhat: '已关闭承诺', born: D(2026, 11, 2), closedAt: D(2026, 11, 9), addedAt: undefined, src: '约定卡' }),
    p(20, '旧版预算：15%', '旧说法：预算是 15%。', { imp: 0.9, factKey: 'project.budget', supersededBy: 21, supersedeKind: 'change', supersedeWhy: '改口成 10%', born: D(2026, 11, 10), addedAt: D(2026, 11, 10), evidenceRef: { file: '2026-11-10.jsonl', line: 12 }, entities: ['小甲', '预算'] }),
    p(21, '预算定稿：10%', '新说法：预算定稿 10%。', { imp: 0.9, factKey: 'project.budget', supersedes: [20], born: D(2026, 11, 20), addedAt: D(2026, 11, 21), evidenceRef: { file: '2026-11-20.jsonl', line: 5 }, entities: ['小甲', '预算'] }),
    p(22, '旧版城市：济南', '旧说法：住在济南。', { imp: 0.8, supersededBy: 23, supersedeKind: 'correct', born: D(2026, 11, 11), addedAt: D(2026, 11, 11), evidenceRef: { file: '2026-11-11.jsonl', line: 7 }, entities: ['小甲'] }),
    p(23, '城市定稿：青岛', '更正：现在住青岛。', { imp: 0.85, supersedes: [22], born: D(2026, 11, 22), addedAt: D(2026, 11, 22), evidenceRef: { file: '2026-11-22.jsonl', line: 8 }, entities: ['小甲'] }),
    p(24, '低可信旧卡', '不该被选入。', { imp: 0.99, confidence: 0.2, born: D(2026, 11, 1), entities: ['小甲'] }),
    p(30, '说法甲：那是在测试', '旧卡说：那是在测试。', { imp: 0.8, conflictWith: [{ id: 31, why: '同一件事两说：测试 vs 真火' }], born: D(2026, 11, 12), addedAt: D(2026, 11, 12), evidenceRef: { file: '2026-11-12.jsonl', line: 3 }, entities: ['小甲'] }),
    p(31, '说法乙：那是真火', '更正：那不是测试，是真火。', { imp: 0.88, conflictWith: [{ id: 30, why: '同一件事两说：测试 vs 真火' }], born: D(2026, 11, 12), addedAt: D(2026, 11, 12), evidenceRef: { file: '2026-11-12.jsonl', line: 4 }, entities: ['小甲'] }),
    p(40, 'cql 是他说的"重启了"', '小甲说 cql 是他打“重启了”的简写，看到 cql 就是刚重启。', { imp: 0.75, born: D(2026, 11, 8), addedAt: D(2026, 11, 8), evidenceRef: { file: '2026-11-08.jsonl', line: 2 }, entities: ['小甲', '暗号'] }),
    p(41, '本名的重量', '小甲的本名是小甲鱼。', { imp: 0.8, recallCount: 1500, born: D(2026, 11, 6), addedAt: D(2026, 11, 6), entities: ['小甲', '小甲鱼'] }),
    p(42, '大指令：做到顶尖', '大指令：把记忆做成顶尖；发布由他。', { imp: 0.95, recallCount: 20, born: D(2026, 11, 25), addedAt: D(2026, 11, 25), entities: ['小甲'] }),
    p(43, '家里支持：每月2000', '家里每月支持 2000。', { imp: 0.9, recallCount: 50, born: D(2026, 11, 24), addedAt: D(2026, 11, 24), entities: ['小甲'] }),
    p(44, '普通闲聊卡', '今天天气不错，随便聊聊。', { imp: 0.4, born: D(2026, 11, 1), addedAt: D(2026, 11, 1), entities: ['小甲'] }),
    p(45, '未钉住的旧故事', '很久以前的一段故事，不是规矩。', { kind: 'taboo', imp: 0.8, born: D(2026, 11, 1), addedAt: D(2026, 11, 1), entities: ['小甲'] }),
  ]
  return { points, pins }
}

function makeSnapshot() {
  const { points, pins } = fixture()
  const { rows, summary } = selectRows(points, pins)
  return {
    schema: SCHEMA, captured_at: '2026-12-29T03:30:00.000Z', privacy: 'PRIVATE-LOCAL synthetic fixture', source: { read_only: true, data_sha256: 'synthetic', points_total: points.length, pins_sha256: 'synthetic' }, selection: summary, rows,
  }
}

function tmp() { return mkdtempSync(join(tmpdir(), 'h85-review-')) }

test('H85-1 确定性选行与字段：10–20 行 / 五类 / 来源卡·原话·session·双日期·估确 / 旧新链 / 冲突两说 / 不硬凑', () => {
  const snap = makeSnapshot()
  const rows = snap.rows
  assert.ok(rows.length >= 10 && rows.length <= 20, '行数 ' + rows.length)
  for (const c of CATEGORY_ORDER) assert.ok(rows.some((r) => r.category === c), '缺类别 ' + c)
  assert.equal(rows.some((r) => r.card_ids.includes('#24')), false, '低可信卡不应入选')
  assert.equal(rows.some((r) => r.card_ids.includes('#13')), false, '已关承诺不应入选')
  assert.equal(rows.some((r) => r.card_ids.includes('#20') && r.category !== '旧新'), false, '旧卡不应单独成行')
  assert.equal(rows.some((r) => r.card_ids.includes('#45')), false, '未钉住旧故事不应填边界')
  // 确定性：重复选择一致
  const again = selectRows(fixture().points, fixture().pins)
  assert.deepEqual(again.rows.map((r) => r.row_id), rows.map((r) => r.row_id))
  for (const r of rows) {
    assert.ok(r.sources.length >= 1)
    for (const s of r.sources) {
      assert.ok(s.card_id && s.title && typeof s.quote === 'string' && s.quote.length > 0)
      assert.ok(typeof s.session === 'string' && s.session.length > 0)
      assert.ok(s.event_date && s.event_mark && s.record_date && s.record_mark, '缺日期/估确')
      assert.ok(['估', '确'].includes(s.event_mark)); assert.ok(['估', '确'].includes(s.record_mark))
    }
    assert.ok(r.why_here && r.why_here.length > 0)
    assert.equal(r.last_reviewed, null)
    assert.ok(r.row_id.startsWith('r-'))
    assert.equal(typeof r.version, 'number')
  }
  // 旧新：r-21 含旧链；冲突：r-30-31 两说并列、不设单一现值
  const oldnew = rows.find((r) => r.row_id === 'r-21')
  assert.equal(oldnew.category, '旧新'); assert.equal(oldnew.old_new_chain.length, 1); assert.equal(oldnew.old_versions.length, 1)
  assert.equal(oldnew.old_new_chain[0].old_card_id, '#20'); assert.equal(oldnew.old_new_chain[0].new_card_id, '#21')
  const conflict = rows.find((r) => r.category === '冲突')
  assert.equal(conflict.status, 'conflict'); assert.equal(conflict.value, null); assert.equal(conflict.sides.length, 2)
  assert.deepEqual(conflict.sides.map((s) => s.card_id).sort(), ['#30', '#31'])
  assert.equal(rows.find((r) => r.row_id === 'r-10').status, 'open')
  assert.equal(rows.find((r) => r.row_id === 'r-1').pinned, true)
  assert.equal(rows.find((r) => r.row_id === 'r-40').pinned, true)
  // 日期：事件日/记录日不同；估/确标记
  assert.equal(oldnew.event_date, '2026-11-20'); assert.equal(oldnew.record_date, '2026-11-21'); assert.equal(oldnew.event_mark, '确'); assert.equal(oldnew.record_mark, '确')
  const promise = rows.find((r) => r.row_id === 'r-10')
  assert.equal(promise.event_mark, '确'); assert.equal(promise.record_mark, '估')
  assert.equal(promise.session, '约定卡')
})

test('H85-2 页顶【关系口径】一行：≤120 token、由行生成、冲突不冒充现在、改/忘/钉会变、无 LLM', () => {
  const rows = makeSnapshot().rows
  const l = buildStance(rows)
  assert.ok(l.tokens <= STANCE_MAX_TOKENS, 'tokens=' + l.tokens)
  assert.equal(estimateTokens(l.text), l.tokens)
  assert.match(l.text, /^我=小甲\/它=小甲鱼\|cql=重启/)
  for (const k of ['站哪', '改口', '欠结', '边界/时机', '冲突']) assert.ok(l.sections.some((s) => s.key === k), '缺 ' + k)
  assert.match(l.text, /边界:/); assert.match(l.text, /冲突:/)
  assert.ok(l.text.includes('两说并列'), '冲突应明示未裁')
  assert.equal(l.text.includes('说法甲：那是在测试'), false, '一行不得把冲突任一说当现在')
  assert.equal(l.note.includes('不注入 live'), true)
  // 正确：冲突拆开；改口进新值；旧链保留
  const evCorrect = buildEvent(rows, { row_id: 'r-30-31', action: 'correct', base_version: 1, new_value: '确认真实：那是在测试', effective_date: '2026-12-29', old_treatment: 'keep_old', note: '用户裁定' }, { at: new Date(T(4, 0)).toISOString(), seq: 1 })
  let r2 = applyOverlay(rows, [evCorrect]).rows
  const l2 = buildStance(r2)
  assert.ok(l2.tokens <= STANCE_MAX_TOKENS)
  assert.equal(l2.text.includes('冲突:'), false, '冲突已裁定，不应再算未裁')
  assert.equal(r2.find((r) => r.row_id === 'r-30-31').sides.length, 2, '原两说保留')
  assert.equal(r2.find((r) => r.row_id === 'r-30-31').status, 'current')
  assert.ok(l2.text.includes('确认真实') || l2.text.includes('改口：'), '改口应出现新值: ' + l2.text)
  // 忘：一行不再含该提示；钉：优先
  const evForget = buildEvent(rows, { row_id: 'r-11', action: 'forget', base_version: 1, retention: 'audit' }, { at: new Date(T(4, 5)).toISOString(), seq: 1 })
  const r3 = applyOverlay(rows, [evForget]).rows
  const l3 = buildStance(r3)
  assert.equal(l3.text.includes('本地部署'), false, '已忘承诺不应进入一行')
  const evPin = buildEvent(rows, { row_id: 'r-23', action: 'pin', base_version: 1 }, { at: new Date(T(4, 6)).toISOString(), seq: 1 })
  const r4 = applyOverlay(rows, [evPin]).rows
  assert.equal(r4.find((r) => r.row_id === 'r-23').pinned, true)
  assert.ok(buildStance(r4).tokens <= STANCE_MAX_TOKENS)
})

test('H85-3 四动作/版本/旧新链/冲突并列/忘两档/校验（不写 live）', () => {
  const rows = makeSnapshot().rows
  const at = new Date(T(4, 10)).toISOString()
  // 对
  let e = buildEvent(rows, { row_id: 'r-1', action: 'confirm', base_version: 1 }, { at, seq: 1 })
  let r = applyOverlay(rows, [e]).rows
  let row = r.find((x) => x.row_id === 'r-1')
  assert.equal(row.last_reviewed, at); assert.equal(row.last_action, 'confirm'); assert.equal(row.status, 'current')
  // 钉
  e = buildEvent(r, { row_id: 'r-42', action: 'pin', base_version: 1 }, { at, seq: 2 })
  r = applyOverlay(r, [e]).rows
  assert.equal(r.find((x) => x.row_id === 'r-42').pinned, true)
  // 改：新版本 + 旧新链；open 保持 open
  e = buildEvent(r, { row_id: 'r-10', action: 'correct', base_version: 1, new_value: 'C 盘空闲≥80GB；E 盘放游戏', effective_date: '2026-12-29', old_treatment: 'void_old', note: '改口' }, { at, seq: 3 })
  r = applyOverlay(r, [e]).rows
  row = r.find((x) => x.row_id === 'r-10')
  assert.equal(row.version, 2); assert.equal(row.status, 'open'); assert.equal(row.value, 'C 盘空闲≥80GB；E 盘放游戏')
  assert.equal(row.old_versions.length, 1); assert.equal(row.old_versions[0].value, 'C 盘空闲不低于 50GB，不往 C 盘塞大文件；D 盘给我用，E 盘放游戏')
  assert.equal(row.old_new_chain.length, 1); assert.equal(row.old_new_chain[0].old_status, 'open'); assert.equal(row.old_new_chain[0].treatment, 'void_old')
  assert.equal(row.old_new_chain[0].new, 'C 盘空闲≥80GB；E 盘放游戏')
  // stale 版本拒绝、不追加
  assert.throws(() => buildEvent(r, { row_id: 'r-10', action: 'confirm', base_version: 1 }, { at, seq: 4 }), /stale/)
  // 改旧新行：链变 2 条；旧版本 2（原旧卡 + 上一版）
  e = buildEvent(r, { row_id: 'r-21', action: 'correct', base_version: 1, new_value: '预算定稿：8%', old_treatment: 'keep_old' }, { at, seq: 4 })
  r = applyOverlay(r, [e]).rows
  row = r.find((x) => x.row_id === 'r-21')
  assert.equal(row.old_new_chain.length, 2); assert.equal(row.old_versions.length, 2)
  assert.equal(row.old_new_chain[1].old, '预算定稿：10%'); assert.equal(row.old_new_chain[1].new, '预算定稿：8%')
  // 改冲突：两说保留为旧，现认为 current
  e = buildEvent(r, { row_id: 'r-30-31', action: 'correct', base_version: 1, new_value: '确认真实：那是在测试', old_treatment: 'keep_old' }, { at, seq: 5 })
  r = applyOverlay(r, [e]).rows
  row = r.find((x) => x.row_id === 'r-30-31')
  assert.equal(row.status, 'current'); assert.equal(row.value, '确认真实：那是在测试'); assert.equal(row.sides.length, 2)
  assert.equal(row.old_versions[0].sides.length, 2); assert.equal(row.old_new_chain[0].conflict_resolved, true)
  // 忘 audit vs delete_request
  e = buildEvent(r, { row_id: 'r-11', action: 'forget', base_version: 1, retention: 'audit' }, { at, seq: 6 })
  r = applyOverlay(r, [e]).rows
  row = r.find((x) => x.row_id === 'r-11')
  assert.equal(row.status, 'forgotten'); assert.equal(row.forgotten, true); assert.equal(row.pending_delete, false)
  assert.throws(() => buildEvent(r, { row_id: 'r-11', action: 'confirm', base_version: 1 }, { at, seq: 7 }), /已忘/)
  e = buildEvent(r, { row_id: 'r-12', action: 'forget', base_version: 1, retention: 'delete_request' }, { at, seq: 7 })
  r = applyOverlay(r, [e]).rows
  row = r.find((x) => x.row_id === 'r-12')
  assert.equal(row.status, 'pending_delete'); assert.equal(row.pending_delete, true); assert.equal(row.retention, 'delete_request')
  assert.throws(() => buildEvent(r, { row_id: 'r-12', action: 'forget', base_version: 1, retention: 'audit' }, { at, seq: 8 }), /pending_delete/)
  // 非法输入
  assert.throws(() => buildEvent(r, { row_id: 'r-1', action: 'correct', base_version: 1, new_value: '   ' }, { at, seq: 8 }), /new_value/)
  assert.throws(() => buildEvent(r, { row_id: 'r-1', action: 'correct', base_version: 1, new_value: 'x', effective_date: '12-29' }, { at, seq: 8 }), /effective_date/)
  assert.throws(() => buildEvent(r, { row_id: 'r-1', action: 'nope', base_version: 1 }, { at, seq: 8 }), /unknown action/)
  assert.throws(() => buildEvent(r, { row_id: 'r-404', action: 'confirm', base_version: 1 }, { at, seq: 8 }), /unknown row/)
  assert.throws(() => buildEvent(r, { row_id: 'r-1', action: 'correct', base_version: 99, new_value: 'x' }, { at, seq: 8 }), /stale/)
})

test('H85-4 导出 JSON/MD 与页面：两说并列、旧新链、忘/待删、转义、无脚本/无外链/CSP；静态只读 vs 服务可动作', () => {
  const snap = makeSnapshot()
  const rows = snap.rows
  const at = new Date(T(4, 20)).toISOString()
  const ev = buildEvent(rows, { row_id: 'r-21', action: 'correct', base_version: 1, new_value: '预算定稿：8% <script>alert(1)</script>', note: '<img src=x onerror=alert(1)>' }, { at, seq: 1 })
  const applied = applyOverlay(rows, [ev])
  const line = buildStance(applied.rows)
  const j = exportJson({ snapshot: snap, rows: applied.rows, events: applied.events, line, now: T(4, 30) })
  assert.equal(j.live_write, false); assert.equal(j.schema, 'review-ledger-export-v0'); assert.ok(j.relation_stance.tokens <= STANCE_MAX_TOKENS)
  const jr = j.rows.find((r) => r.row_id === 'r-21')
  assert.equal(jr.old_new_chain.length, 2); assert.equal(jr.old_new_chain[1].new, '预算定稿：8% <script>alert(1)</script>')
  assert.ok(j.rows.some((r) => r.category === '冲突' && r.sides.length === 2))
  assert.equal(j.overlay_events.length, 1)
  const md = exportMarkdown({ snapshot: snap, rows: applied.rows, events: applied.events, line, now: T(4, 30) })
  assert.match(md, /^# 记忆账本导出/m); assert.match(md, /未写 live/); assert.match(md, /冲突两说/); assert.match(md, /旧新链/); assert.match(md, /预算定稿：8%/); assert.match(md, /页顶一行/)
  assert.ok(md.includes('说法甲：那是在测试') && md.includes('说法乙：那是真火'))
  // 页面：静态禁用动作；服务可动作；无 script/外链；冲突展示两说；XSS 转义
  const htmlStatic = renderPage({ snapshot: snap, rows: applied.rows, events: applied.events, line, mode: 'static' })
  const htmlServer = renderPage({ snapshot: snap, rows: applied.rows, events: applied.events, line, mode: 'server', flash: '<b>x</b>', flashKind: 'ok' })
  for (const h of [htmlStatic, htmlServer]) {
    assert.doesNotMatch(h, /<script\b/i, '不允许 script')
    assert.doesNotMatch(h, /(?:src|href)\s*=\s*["']https?:\/\//i, '不允许外链资源')
    assert.match(h, /Content-Security-Policy/)
    assert.match(h, /说法甲：那是在测试/); assert.match(h, /说法乙：那是真火/)
    assert.match(h, /原话|来源卡/)
    assert.match(h, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/, 'XSS 值必须转义')
    assert.doesNotMatch(h, /<script>alert\(1\)<\/script>/)
    assert.match(h, /action="\/api\/action"/)
    assert.match(h, /对|改|忘|钉/)
  }
  assert.match(htmlStatic, /disabled/, '静态页按钮禁用')
  assert.doesNotMatch(htmlServer, /<button[^>]*disabled[^>]*>对/, '服务页对可操作')
  assert.ok(htmlServer.includes('&lt;b&gt;x&lt;/b&gt;'), 'flash 也要转义')
})

test('H85-5 本地 HTTP：GET 页/导出、POST 四动作写 overlay、stale/跨源/类型/转义；snapshot 不变、无 live 写', async () => {
  const dir = tmp()
  const snap = makeSnapshot()
  const snapPath = join(dir, 'review-snapshot.json')
  writeFileSync(snapPath, JSON.stringify(snap), 'utf8')
  const snapHash = JSON.stringify(JSON.parse(readFileSync(snapPath, 'utf8')))
  const overlayPath = join(dir, 'review-ledger.jsonl')
  const app = createReviewServer({ snapshotPath: snapPath, overlayPath, now: () => T(5, 0) })
  await new Promise((res) => app.server.listen(0, '127.0.0.1', res))
  const port = app.server.address().port
  const base = 'http://127.0.0.1:' + port
  const post = (body, headers = {}) => fetch(base + '/api/action', { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: base, 'Sec-Fetch-Site': 'same-origin', ...headers }, body: new URLSearchParams(body).toString() })
  try {
    let r = await fetch(base + '/'); assert.equal(r.status, 200); const html = await r.text()
    assert.match(r.headers.get('content-security-policy') || '', /default-src 'none'/); assert.equal(r.headers.get('x-frame-options'), 'DENY')
    assert.match(html, /【关系口径】/); assert.match(html, /action="\/api\/action"/); assert.doesNotMatch(html, /<script\b/i)
    r = await fetch(base + '/healthz'); assert.equal(r.status, 200); assert.equal(await r.text(), 'ok')
    // 对
    r = await post({ row_id: 'r-1', action: 'confirm', base_version: '1' }); assert.equal(r.status, 303)
    assert.match(r.headers.get('location') || '', /flashKind=ok/)
    let lines = readFileSync(overlayPath, 'utf8').trim().split(/\r?\n/).map(JSON.parse)
    assert.equal(lines.length, 1); assert.equal(lines[0].action, 'confirm'); assert.equal(lines[0].row_id, 'r-1'); assert.equal(lines[0].seq, 1)
    // 改
    r = await post({ row_id: 'r-21', action: 'correct', base_version: '1', new_value: '预算定稿：8%', effective_date: '2026-12-29', old_treatment: 'keep_old', note: 'x' }); assert.equal(r.status, 303)
    lines = readFileSync(overlayPath, 'utf8').trim().split(/\r?\n/).map(JSON.parse); assert.equal(lines.length, 2); assert.equal(lines[1].action, 'correct')
    // stale：不追加、报错 flash
    r = await post({ row_id: 'r-21', action: 'confirm', base_version: '1' }); assert.equal(r.status, 303); assert.match(r.headers.get('location') || '', /flashKind=err/)
    assert.equal(readFileSync(overlayPath, 'utf8').trim().split(/\r?\n/).length, 2, 'stale 不写 overlay')
    // 钉 + 忘（待删）
    r = await post({ row_id: 'r-42', action: 'pin', base_version: '1' }); assert.equal(r.status, 303)
    r = await post({ row_id: 'r-12', action: 'forget', base_version: '1', retention: 'delete_request' }); assert.equal(r.status, 303)
    // 跨源 / JSON / 错误方法 不写
    r = await post({ row_id: 'r-2', action: 'confirm', base_version: '1' }, { Origin: 'http://evil.example', 'Sec-Fetch-Site': 'cross-site' }); assert.equal(r.status, 403)
    r = await fetch(base + '/api/action', { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/json' }, body: '{}' }); assert.equal(r.status, 415)
    r = await fetch(base + '/api/action'); assert.equal(r.status, 405)
    r = await fetch(base + '/nope'); assert.equal(r.status, 404)
    assert.equal(readFileSync(overlayPath, 'utf8').trim().split(/\r?\n/).length, 4, '非法请求不追加')
    // 导出反映 overlay；待删正文隐藏
    r = await fetch(base + '/export.json'); assert.equal(r.status, 200); const j = await r.json()
    assert.equal(j.overlay_events.length, 4); assert.equal(j.rows.find((x) => x.row_id === 'r-21').value, '预算定稿：8%')
    assert.equal(j.rows.find((x) => x.row_id === 'r-12').status, 'pending_delete')
    r = await fetch(base + '/export.md'); assert.equal(r.status, 200); const md = await r.text(); assert.match(md, /未写 live/); assert.match(md, /待删已登记/)
    const html2 = await (await fetch(base + '/')).text()
    assert.match(html2, /已登记删除请求/); assert.match(html2, /待删/); assert.doesNotMatch(html2, /成了挣钱后第一件事花30万/); assert.match(html2, /overlay 事件 <b>4<\/b>/)
    // snapshot 没变、目录里只多了 overlay
    assert.equal(JSON.stringify(JSON.parse(readFileSync(snapPath, 'utf8'))), snapHash)
    assert.deepEqual(readdirSync(dir).sort(), ['review-ledger.jsonl', 'review-snapshot.json'])
    // overlay 路径限制
    assert.throws(() => safeOverlayPath(join(dir, 'evil.jsonl')), /review-ledger\.jsonl/)
  } finally {
    await new Promise((res) => app.server.close(res)); rmSync(dir, { recursive: true, force: true })
  }
})

test('H85-6 安全/隐私自检：无外链/无脚本/无云/无 LLM；只有 overlay 写；快照最小只读；页面/导出含隐私提示', () => {
  const base = join(ROOT, 'experiments', 'review-ledger-h85')
  const code = ['lib/review-model.mjs', 'lib/review-view.mjs', 'build.mjs', 'serve.mjs'].map((f) => readFileSync(join(base, f), 'utf8')).join('\n')
  assert.doesNotMatch(code, /https?:\/\/(?!127\.0\.0\.1(?::\d+)?|localhost(?::\d+)?)/, '代码不应有外链（仅允许本机 127.0.0.1/localhost）')
  assert.doesNotMatch(code, /\bfetch\s*\(|XMLHttpRequest|WebSocket|eval\s*\(|new Function|child_process/)
  assert.doesNotMatch(code, /openai|anthropic|api[_-]?key|gpt-|relay/i)
  assert.doesNotMatch(code, /\.dsh[\\/]+consciousness|consciousness[\\/]+seas|\.dsh[\\/]+consciousness/, 'build/serve/view/model 不得引用 live 路径')
  const serve = readFileSync(join(base, 'serve.mjs'), 'utf8')
  assert.match(serve, /listen\([^)]*'127\.0\.0\.1'/); assert.match(serve, /safeOverlayPath/); assert.match(serve, /appendFileSync\(overlayPath/)
  assert.doesNotMatch(serve, /writeFileSync|readFileSync\([^)]*(?:\.dsh|consciousness)/)
  const snapCode = readFileSync(join(base, 'snapshot.mjs'), 'utf8')
  assert.match(snapCode, /readFileSync\(dataPath\)/); assert.doesNotMatch(snapCode, /writeFileSync\([^)]*(?:dataPath|pinsPath|\.dsh)/)
  assert.match(snapCode, /read_only: true/); assert.match(snapCode, /minimal-readonly-copy-of-selected-rows/)
  // 页面（合成）无 script/外链；导出/页面都带本地/未写 live 提示
  const snap = makeSnapshot(); const rows = snap.rows; const line = buildStance(rows)
  const html = renderPage({ snapshot: snap, rows, events: [], line, mode: 'server' })
  assert.doesNotMatch(html, /<script\b/i); assert.doesNotMatch(html, /(?:src|href)\s*=\s*["']https?:\/\//i); assert.match(html, /不写 live/); assert.match(html, /个人数据/)
  const md = exportMarkdown({ snapshot: snap, rows, events: [], line })
  assert.match(md, /仅本机使用，不要发布/); assert.match(md, /未写 live/)
  // 真实最小快照 smoke：只查结构，不打印内容
  if (existsSync(SNAP)) {
    const real = JSON.parse(readFileSync(SNAP, 'utf8'))
    assert.equal(real.source.read_only, true); assert.ok(real.privacy.includes('do not publish'))
    assert.equal(real.points, undefined, '不应复制整库 points')
    assert.ok(real.rows.length >= 10 && real.rows.length <= 20, '真实行数 ' + real.rows.length)
    for (const c of CATEGORY_ORDER) assert.ok(real.rows.some((r) => r.category === c), '真实缺类别 ' + c)
    const rl = buildStance(real.rows); assert.ok(rl.tokens <= STANCE_MAX_TOKENS, '真实一行 tokens=' + rl.tokens)
    assert.ok(real.rows.every((r) => r.sources.length >= 1 && r.why_here && r.event_date !== undefined))
    const conf = real.rows.find((r) => r.category === '冲突'); assert.ok(conf && conf.sides.length === 2 && conf.value === null)
    const old = real.rows.find((r) => r.category === '旧新'); assert.ok(old && old.old_new_chain.length >= 1)
    assert.ok(statSync(SNAP).size < 600 * 1024, '快照应是最小副本，不是整库')
  }
})
