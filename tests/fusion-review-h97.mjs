/**
 * H97 · H85 v0.4 收尾（U1–U5 复测反馈）
 * 页顶一行含 cql/测试只碰沙箱海/投后创始人 85%/压缩（记忆压缩）不吃规矩 ≤120 不截断；
 * r-3-34 元数据/去创伤/元题随 overlay 重算；r-153 keep_old 旧/保留 + audit by/confirmed_by + line_hint 不截断；
 * r-141 主日期 11-08（两说）；MD #3/#34 摘要（旧证据）；chain 字段统一；r-1088 why 创始人；版本 v0.4/5 条钉；8785 需重启。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, rmSync, copyFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { applyOverlay, buildStance, estimateTokens, isoTime, STANCE_MAX_TOKENS } from '../experiments/review-ledger-h85/lib/review-model.mjs'
import { createReviewServer, readOverlay } from '../experiments/review-ledger-h85/serve.mjs'

const HERE = dirname(fileURLToPath(import.meta.url)); const ROOT = resolve(HERE, '..')
const H85 = join(ROOT, 'experiments', 'review-ledger-h85')
const SNAP = join(H85, 'snapshot', 'review-snapshot.json')
const OVERLAY = join(H85, 'var', 'review-ledger.jsonl')
const S = JSON.parse(readFileSync(SNAP, 'utf8'))
const ov = readOverlay(OVERLAY)
const A = applyOverlay(S.rows, ov.events).rows
const R = (id) => A.find((r) => r.row_id === id)
const html = readFileSync(join(H85, 'review.html'), 'utf8')
const md = readFileSync(join(H85, 'exports', 'review-export.md'), 'utf8')
const TOP = '我=苏苏侠/它=大肥鱼|cql=重启归苏苏侠手动|融资100万/10%+5%池/投后创始人 85%、圆桌它定|它欠我C盘50GB;我欠它算力/本地部署/30万|边界:绝不提睡觉/催睡;不劝烟酒;测试只碰沙箱海;压缩（记忆压缩）不吃规矩;对外只给方向|冲突:骂人测试/真火未裁'

test('H97-1 一行/元数据/audit/日期/导出：119 token 全要素；r-3-34 已钉重算；r-153 旧保留+audit；r-141 11-08（两说）；MD 标签/chain/r-1088', () => {
  // 1) 页顶一行：119 ≤120；含 cql 完整、测试只碰沙箱海、投后创始人 85%、压缩（记忆压缩）不吃规矩；不截断
  const line = buildStance(S.rows)
  assert.equal(line.text, TOP); assert.equal(line.tokens, 119); assert.ok(line.tokens <= STANCE_MAX_TOKENS); assert.equal(estimateTokens(line.text), line.tokens); assert.equal(line.omitted, 0)
  assert.equal(line.text.includes('…'), false); assert.match(line.text, /cql=重启归苏苏侠手动/); assert.match(line.text, /测试只碰沙箱海/); assert.match(line.text, /投后创始人 85%/); assert.match(line.text, /压缩（记忆压缩）不吃规矩/); assert.match(line.text, /冲突:骂人测试\/真火未裁/)
  // 2) r-3-34：随 overlay 重算（已钉、kind=fact 按红线选入）；#34 标题/行题去戏剧化；last_reviewed
  const rs = R('r-3-34'); assert.equal(rs.pinned, true); assert.match(rs.last_reviewed, /^\d{4}-\d{2}-\d{2}T/); assert.equal(rs.title, '绝不提睡觉/催睡（绝对红线）'); assert.equal(rs.title.includes('第一死穴'), false)
  assert.match(rs.why_here, /已钉（overlay pin）/); assert.match(rs.why_here, /kind=fact（按红线规则选入，非 taboo）/); assert.match(rs.why_here, /摘要·旧证据/); assert.equal(rs.sources.every((s) => s.pin_state === '已钉' && s.pinned === true), true)
  assert.equal(rs.sources.some((s) => s.title.includes('惨案现场')), false); assert.match(rs.sources[0].quote, /绝不提睡觉\/催睡/); assert.equal(rs.sources[0].quote.includes('心理阴影'), false)
  // 3) r-153：keep_old 链=旧/保留；audit by=lead(代改)/confirmed_by=rule；line_hint 不截断；old 保留
  const r153 = R('r-153'); assert.equal(r153.status, 'current'); assert.equal(r153.pinned, true); assert.equal(r153.line_hint, 'cql=重启，归苏苏侠手动')
  assert.equal(r153.old_new_chain.length, 1); const c153 = r153.old_new_chain[0]
  assert.equal(c153.treatment, 'keep_old'); assert.equal(c153.old_title, 'cql 是他说的"重启了"'); assert.match(c153.new_title, /^cql = 重启/); assert.equal(c153.by, 'lead(代改)'); assert.equal(c153.confirmed_by, 'rule'); assert.equal(c153.at, '2026-12-28T20:11:35.844Z')
  assert.equal(r153.old_versions.length, 1); assert.equal(r153.old_versions[0].treatment, 'keep_old'); assert.ok(r153.old_versions[0].value.includes('cql 是他说的'))
  const ev153 = ov.events.find((e) => e.row_id === 'r-153'); assert.equal(ev153.by, 'lead(代改)'); assert.equal(ev153.confirmed_by, 'rule'); assert.equal(ev153.payload.by, 'lead(代改)'); assert.equal(ev153.payload.confirmed_by, 'rule'); assert.equal(ev153.payload.old_treatment, 'keep_old'); assert.equal(JSON.stringify(ev153).includes('待确认'), false)
  // 4) r-141 主日期显示“11-08（两说）”
  const rc = R('r-141-142'); assert.equal(rc.status, 'conflict'); assert.equal(rc.event_date, '2026-11-08'); assert.equal(rc.date_note, '11-08（两说）'); assert.match(html, /11-08（两说）/); assert.equal(rc.sides[0].confidence, 0.95); assert.equal(rc.sides[1].confidence, 0.25); assert.equal(rc.sides[1].correction, true)
  // 5) r-1088 why 补创始人；MD #3/#34 摘要（旧证据）；#154/#174 原话（evidenceRef）；chain 字段统一
  const r8 = R('r-1088'); assert.match(r8.why_here, /投后创始人 85%/); assert.match(r8.title, /投后创始人 85%/); assert.match(md, /投后创始人 85%/)
  assert.match(md, /#3 绝对红线——“睡觉”这两个字必须从字典里删除｜摘要（旧证据）：/); assert.match(md, /#34 绝不提睡觉\/催睡（绝对红线）｜摘要（旧证据）：/); assert.match(md, /#154 测试只碰沙箱海，不许在他库里做实验｜摘要（卡文\/叙事）：/); assert.match(md, /原话（evidenceRef）：沙箱海这个你记下来了吗 往后还会用我的吗/)
  const keys = ['old_card_id', 'new_card_id', 'old_title', 'new_title', 'kind', 'why', 'effective_date', 'at', 'treatment']
  for (const r of A) for (const ch of r.old_new_chain || []) { for (const k of keys) assert.ok(k in ch, r.row_id + ' chain 缺 ' + k); assert.match(ch.at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/) }
  assert.equal(c153.old_card_id, '#153'); assert.equal(c153.new_card_id, 'overlay:r-153:v2'); assert.equal(c153.kind, 'correct')
  // 6) 版本/文档一致：H85 v0.4；5 条钉（边界 5；总 6 含 r-153）；实际 119 token
  assert.match(html, /H85 v0\.[4-9]/); assert.match(html, /我=苏苏侠\/它=大肥鱼\|cql=重启归苏苏侠手动/); assert.match(html, /旧\/作废<\/span> 旧：融资条款口径/); assert.match(html, /11-08（两说）/); assert.match(html, /测试只碰沙箱海；压缩（记忆压缩）不吃规矩|测试只碰沙箱海;压缩（记忆压缩）不吃规矩/)
  const docs = ['docs/记忆账本v0-H85-20261229.md', 'docs/记忆账本外部试用人-H85-20261229.md', 'docs/记忆账本v04-H96-20261229.md', 'docs/记忆账本v05-H97-20261229.md'].map((p) => readFileSync(join(ROOT, p), 'utf8'))
  for (const d of docs) { assert.match(d, /v0\.[4-9]/); assert.match(d, /5 条钉|5 钉/); assert.match(d, /119 token|token.*119/); assert.equal(d.includes('17 行'), false) }
  assert.equal(R('r-3-34').pinned && R('r-153').pinned, true)
  assert.equal(A.filter((r) => r.category === '边界/规矩' && r.pinned).length, 5)
  assert.equal(A.filter((r) => r.pinned).length, 6)
})

test('H97-2 服务/导出：8785 新进程显示旧/保留+audit+已钉+两说日期；导出 200 带 overlay；H97 2/2 契约', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'h97-serve-')); const ovp = join(tmp, 'review-ledger.jsonl'); copyFileSync(OVERLAY, ovp)
  const app = createReviewServer({ snapshotPath: SNAP, overlayPath: ovp })
  await new Promise((res) => app.server.listen(0, '127.0.0.1', res)); const base = 'http://127.0.0.1:' + app.server.address().port
  try {
    const h = await (await fetch(base + '/')).text()
    assert.match(h, /旧\/保留<\/span> 旧：cql 是他说的/); assert.match(h, /by=lead\(代改\)/); assert.match(h, /confirmed_by=rule/); assert.match(h, /已钉（overlay pin）/); assert.match(h, /11-08（两说）/); assert.match(h, /H85 v0\.[4-9]/)
    assert.equal(h.includes('旧/作废</span> 旧：cql 是他说的'), false); assert.equal(h.includes('惨案现场'), false); assert.equal(h.includes('第一死穴'), false); assert.equal(h.includes('阑尾炎'), false); assert.equal(h.includes('心理阴影'), false)
    assert.equal((h.match(/<article class="row/g) || []).length, 20)
    const rj = await fetch(base + '/review-export.json'); assert.equal(rj.status, 200); const j = await rj.json(); assert.equal(j.overlay_events.find((e) => e.row_id === 'r-153').by, 'lead(代改)'); assert.equal(j.rows.find((r) => r.row_id === 'r-3-34').pinned, true)
    const rm = await fetch(base + '/review-export.md'); assert.equal(rm.status, 200); const m = await rm.text(); assert.match(m, /\[旧\/保留\] 旧：cql 是他说的/); assert.match(m, /by=lead\(代改\)；confirmed_by=rule/); assert.match(m, /#34 绝不提睡觉\/催睡（绝对红线）｜摘要（旧证据）：/); assert.equal(m.includes('待确认'), false)
  } finally { await new Promise((res) => app.server.close(res)); rmSync(tmp, { recursive: true, force: true }) }
  // 8785 由 lead 重启；本轮不杀（只确认 serve 缓存 snapshot → 需重启）
  assert.match(readFileSync(join(H85, 'serve.mjs'), 'utf8'), /const snapshot = JSON\.parse\(readFileSync\(snapshotPath, 'utf8'\)\)/)
  assert.equal(isoTime(1798292804984), '2026-12-26T13:46:44.984Z')
})
