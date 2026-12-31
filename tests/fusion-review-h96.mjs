/**
 * H96 · H85 v0.4：AI 代用户 U1–U5 反馈修复（P0/P1 + U5 四点）
 * 导出 200/带 overlay；旧新链 old_title/new_title + ISO + 旧/作废；页顶一行单独可复述 ≤120；
 * r-153 已确认（去待确认/留 old）；r-141-142 显示 confidence+.95/.25+自称更正+日期；r-4 脱敏；r-1088 标题/去重；
 * r-3-34 去创伤原文 + overlay pin；原话/摘要如实；真删口径与 AI 代用户归属；文档同步 20 行/边界 7/119 token。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdtempSync, rmSync, existsSync, copyFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { applyOverlay, buildStance, estimateTokens, STANCE_MAX_TOKENS } from '../experiments/review-ledger-h85/lib/review-model.mjs'
import { createReviewServer, readOverlay } from '../experiments/review-ledger-h85/serve.mjs'

const HERE = dirname(fileURLToPath(import.meta.url)); const ROOT = resolve(HERE, '..')
const H85 = join(ROOT, 'experiments', 'review-ledger-h85')
const SNAP = join(H85, 'snapshot', 'review-snapshot.json')
const HTML = join(H85, 'review.html')
const OVERLAY = join(H85, 'var', 'review-ledger.jsonl')
const EXP_JSON = join(H85, 'exports', 'review-export.json')
const EXP_MD = join(H85, 'exports', 'review-export.md')
const S = JSON.parse(readFileSync(SNAP, 'utf8'))
const R = (id) => S.rows.find((r) => r.row_id === id)
const html = readFileSync(HTML, 'utf8')
const md = readFileSync(EXP_MD, 'utf8')
const ej = readFileSync(EXP_JSON, 'utf8')

test('H96-1 数据/页面：20 行、r-4 脱敏、r-3-34 无创伤、r-1088 标题+链 ISO、r-141-142 confidence、r-153/r-3-34 overlay、一行 119', () => {
  assert.equal(S.rows.length, 20)
  // r-4：只留不劝烟酒规则，不展示酒量/手术/药物细节
  const r4 = R('r-4'); assert.equal(r4.title, '不劝烟酒（绝对不劝）'); assert.equal(r4.line_hint, '不劝烟酒'); assert.equal(r4.alcohol_redacted, true); assert.equal(r4.pinned, true)
  assert.match(r4.value, /不劝烟酒/); assert.equal(r4.sources[0].quote_kind, '规则'); assert.equal(r4.sources[0].redacted, true); assert.match(r4.sources[0].quote, /已脱敏/)
  for (const bad of ['酒量', '阑尾炎', '头孢', '徽商', '白酒', '啤酒', '19瓶', '185+']) {
    assert.equal(readFileSync(SNAP, 'utf8').includes(bad), false, 'snapshot 不应含 ' + bad); assert.equal(html.includes(bad), false, '页面不应含 ' + bad); assert.equal(md.includes(bad), false, '导出 MD 不应含 ' + bad)
  }
  // r-3-34：只留规则，无创伤原文（overlay pin 后才 pinned；snapshot pinned=false 仍如实）
  const rs = R('r-3-34'); assert.equal(rs.title, '绝不提睡觉/催睡（绝对红线）'); assert.match(rs.sources[0].quote, /绝不提睡觉\/催睡/); assert.equal(rs.sources[0].redacted, true); assert.equal(rs.pinned, false)
  for (const bad of ['心理阴影', '狗血', '满屏的脏话', '甩给我一张截图']) { assert.equal(html.includes(bad), false, '页面不应含创伤原文：' + bad); assert.equal(md.includes(bad), false, 'MD 不应含创伤原文：' + bad) }
  // r-1088：标题补投后创始人 85%；链 old/new title；ISO；去重复引文；页面旧/作废
  const r8 = R('r-1088'); assert.match(r8.title, /投后创始人 85%/); assert.match(r8.value, /投后创始人 85%/); assert.match(r8.why_here, /投后创始人 85%|投后 85%/)
  const ch = r8.old_new_chain[0]; assert.equal(ch.old_title, '融资条款口径：100 万 / 15%，期权池 5%，创始人 80%'); assert.match(ch.new_title, /投后创始人 85%/); assert.match(ch.at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/); assert.equal(ch.at.includes('1798292804984'), false)
  assert.match(r8.sources[0].quote, /^2026-12-26 他改口定稿：100 万/); assert.equal(r8.sources[0].quote.includes('他改口定稿：12-26 他改口定稿'), false); assert.equal(r8.sources[0].quote.includes('同一条原话里'), false)
  assert.match(html, /旧\/作废<\/span> 旧：融资条款口径/); assert.match(html, /新：融资条款定稿/); assert.equal(html.includes('1798292804984'), false); assert.equal(md.includes('1798292804984'), false); assert.equal(JSON.stringify(r8.old_new_chain).includes('1798292804984'), false); assert.equal(ej.includes('"at": 1798292804984'), false)
  for (const id of ['r-1088', 'r-1089', 'r-212', 'r-971']) { const r = R(id); assert.ok(r.old_new_chain[0].old_title && r.old_new_chain[0].new_title, id + ' 缺 old/new title'); assert.match(html, new RegExp('旧/作废</span> 旧：' + r.old_new_chain[0].old_title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').slice(0, 8))) }
  // r-141-142：两说并列，但显示 confidence .95/.25 + 自称更正 + 两说日期
  const rc = R('r-141-142'); assert.equal(rc.status, 'conflict'); assert.equal(rc.sides[0].confidence, 0.95); assert.equal(rc.sides[1].confidence, 0.25); assert.equal(rc.sides[0].correction, false); assert.equal(rc.sides[1].correction, true)
  assert.match(html, /confidence 0\.95/); assert.match(html, /confidence 0\.25/); assert.match(html, /自称更正/); assert.match(html, /事件日 2026-11-08/); assert.match(md, /confidence 0\.95/); assert.match(md, /confidence 0\.25/); assert.match(md, /自称更正/)
  // overlay：r-153 已确认（无待确认、留 old、current+钉住+页顶）；r-3-34 pin
  const ov = readOverlay(OVERLAY)
  assert.equal(ov.events.length, 2); assert.equal(ov.events[0].row_id, 'r-153'); assert.equal(ov.events[0].payload.old_treatment, 'keep_old'); assert.equal(ov.events[0].payload.note.includes('待确认'), false)
  assert.equal(ov.events[1].row_id, 'r-3-34'); assert.equal(ov.events[1].action, 'pin')
  assert.equal(readFileSync(OVERLAY, 'utf8').includes('待确认'), false)
  const applied = applyOverlay(S.rows, ov.events).rows
  const r153 = applied.find((r) => r.row_id === 'r-153'); assert.equal(r153.pinned, true); assert.equal(r153.status, 'current'); assert.match(r153.value, /cql = 重启/); assert.equal(r153.old_versions.length, 1); assert.match(r153.old_versions[0].value, /cql 是他说的/); assert.equal(r153.last_action, 'correct')
  assert.equal(applied.find((r) => r.row_id === 'r-3-34').pinned, true)
  // 页顶一行 119 ≤120：身份、cql 完整、4 条欠结带方向、边界对象、冲突组；无截断/无已省
  const line = buildStance(S.rows)
  assert.equal(line.tokens, 119); assert.ok(line.tokens <= STANCE_MAX_TOKENS); assert.equal(estimateTokens(line.text), line.tokens); assert.equal(line.omitted, 0); assert.doesNotMatch(line.text, /已省/)
  assert.match(line.text, /^我=苏苏侠\/它=大肥鱼\|cql=重启归苏苏侠手动\|融资100万\/10%\+5%池\/投后创始人 85%、圆桌它定\|它欠我C盘50GB;我欠它算力\/本地部署\/30万\|边界:绝不提睡觉\/催睡;不劝烟酒;测试只碰沙箱海;压缩（记忆压缩）不吃规矩;对外只给方向\|冲突:骂人测试\/真火未裁$/)
  assert.match(html, /边界:绝不提睡觉\/催睡;不劝烟酒;测试只碰沙箱海;压缩（记忆压缩）不吃规矩;对外只给方向/)
})

test('H96-2 导出/HTTP：review-export.json/.md 200 下载、带 overlay、r-153/r-3-34 生效；页面链接不再是 404', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'h96-export-'))
  const ov = join(tmp, 'review-ledger.jsonl'); copyFileSync(OVERLAY, ov)
  const app = createReviewServer({ snapshotPath: SNAP, overlayPath: ov })
  await new Promise((res) => app.server.listen(0, '127.0.0.1', res))
  const base = 'http://127.0.0.1:' + app.server.address().port
  try {
    const home = await fetch(base + '/'); assert.equal(home.status, 200); const h = await home.text()
    const hrefs = [...h.matchAll(/href="([^"]+review-export\.(?:json|md))"/g)].map((m) => m[1])
    assert.ok(hrefs.length >= 2, '页面应有导出链接，实际：' + hrefs.join(','))
    for (const href of ['/review-export.json', '/review-export.md']) assert.ok(hrefs.includes(href), '缺链接 ' + href + '；实际 ' + hrefs.join(','))
    const rj = await fetch(base + '/review-export.json'); assert.equal(rj.status, 200); assert.match(rj.headers.get('content-disposition') || '', /attachment; filename="review-export\.json"/)
    const j = await rj.json(); assert.equal(j.rows.length, 20); assert.equal(j.overlay_events.length, 2); assert.match(j.rows.find((r) => r.row_id === 'r-153').value, /cql = 重启/); assert.equal(j.rows.find((r) => r.row_id === 'r-3-34').pinned, true)
    const rm = await fetch(base + '/review-export.md'); assert.equal(rm.status, 200); assert.match(rm.headers.get('content-disposition') || '', /attachment; filename="review-export\.md"/); const m = await rm.text()
    assert.match(m, /旧\/作废\] 旧：融资条款口径/); assert.match(m, /投后创始人 85%/); assert.match(m, /confidence 0\.95/); assert.match(m, /自称更正/); assert.equal(m.includes('待确认'), false); assert.equal(m.includes('1798292804984'), false)
    assert.match(m, /原话（evidenceRef）：/); assert.equal(m.includes('酒量'), false); assert.equal(m.includes('心理阴影'), false)
    // 旧别名仍 200；未知 404
    assert.equal((await fetch(base + '/export.json')).status, 200); assert.equal((await fetch(base + '/export.md')).status, 200); assert.equal((await fetch(base + '/nope')).status, 404)
  } finally { await new Promise((res) => app.server.close(res)); rmSync(tmp, { recursive: true, force: true }) }
})

test('H96-3 U5 四点 + 文档同步：原话只给证据行；真删口径；AI 代用户归属；20 行/边界 7/119 token', () => {
  // ① 原话标签：默认摘要；只有 evidenceRef 逐字（#154/#174）标原话；规则/脱敏单列；无 source.quote_kind='原话'
  for (const r of S.rows) for (const s of r.sources || []) { assert.ok(['摘要', '规则'].includes(s.quote_kind), r.row_id + ' ' + s.card_id + ' quote_kind=' + s.quote_kind); assert.notEqual(s.quote_kind, '原话') }
  assert.match(html, /摘要（卡文\/叙事）：/); assert.match(html, /摘要：/); assert.match(html, /原话（evidenceRef）（file:2026-11-08\.jsonl:513）：/); assert.match(html, /原话（evidenceRef）（file:2026-11-11\.jsonl:110）：/)
  assert.doesNotMatch(html, /原话：2026-12-26 他改口定稿/); assert.match(html, /摘要（卡文\/叙事）：2026-12-26 他改口定稿/)
  // ② 真删口径 + ③ AI 代用户/共享快照/非真人/不计入 κ：页脚 + 文档 + 试用包
  assert.match(html, /v0 不删 live/); assert.match(html, /真删入口 v0\.[6789]（H99[–\/]H10[012]）|真删入口 v0\.7（H99\/H100）/); assert.match(html, /本机快照与 overlay（及 exports）可删|快照与 overlay 可删|本机快照与 overlay 可删/); assert.match(html, /AI 代用户 U1–U5 共用同一快照/); assert.match(html, /非真人/); assert.match(html, /不计入人工 κ/)
  const trial = readFileSync(join(ROOT, 'docs', '记忆账本外部试用人-H85-20261229.md'), 'utf8')
  assert.match(trial, /20 行/); assert.match(trial, /边界 7|7 条边界/); assert.match(trial, /119 token/); assert.match(trial, /AI 代用户/); assert.match(trial, /非真人/); assert.match(trial, /非独立数据/); assert.match(trial, /不计入人工 κ/); assert.match(trial, /v0 不删 live/); assert.match(trial, /真删入口 v0\.[6789]（H99[–\/]H10[012]）|真删入口 v0\.7（H99\/H100）/); assert.equal(trial.includes('可随时删'), false); assert.equal(trial.includes('17 行'), false); assert.equal(trial.includes('101 token'), false)
  const h85doc = readFileSync(join(ROOT, 'docs', '记忆账本v0-H85-20261229.md'), 'utf8')
  assert.match(h85doc, /20 行/); assert.match(h85doc, /边界 7|7 条边界/); assert.match(h85doc, /119 token/); assert.equal(h85doc.includes('17 行'), false); assert.equal(h85doc.includes('101 token'), false)
  // ④ r-3-34 只留规则 + overlay pin（在 sh 测试已验）；U*-fixes 五份存在且各列已修/未修
  for (const u of ['U1', 'U2', 'U3', 'U4', 'U5']) { const f = join(H85, 'ai-users', u + '-fixes.md'); assert.ok(existsSync(f), '缺 ' + u + '-fixes.md'); const t = readFileSync(f, 'utf8'); assert.match(t, /已修/); assert.match(t, /未修|另议|仍差/); assert.match(t, /AI 代用户/) }
  assert.ok(existsSync(join(ROOT, 'docs', '记忆账本v04-H96-20261229.md')))
})
