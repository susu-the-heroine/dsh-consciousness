/**
 * H98 · H85 v0.5：价值归因派生视图 + 复核到期/软归档（只读、规则、无 LLM）
 * 20 行不加、四动作不改、不重选行；value=风险+证据+在场（不看点击/使用次数）；
 * 边界/钉住永不自动退；软归档仅提案、不改 current；无自动忘/合并/反思；不做真删（H99）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, rmSync, copyFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ACTIONS, applyOverlay, deriveReviewView, H98_NOW } from '../experiments/review-ledger-h85/lib/review-model.mjs'
import { createReviewServer, readOverlay } from '../experiments/review-ledger-h85/serve.mjs'

const HERE = dirname(fileURLToPath(import.meta.url)); const ROOT = resolve(HERE, '..')
const H85 = join(ROOT, 'experiments', 'review-ledger-h85')
const SNAP = join(H85, 'snapshot', 'review-snapshot.json')
const OVERLAY = join(H85, 'var', 'review-ledger.jsonl')
const S = JSON.parse(readFileSync(SNAP, 'utf8')); const ov = readOverlay(OVERLAY); const A = applyOverlay(S.rows, ov.events).rows
const D = deriveReviewView(A, { now: H98_NOW })
const by = (id) => D.rows.find((x) => x.row_id === id)
const html = readFileSync(join(H85, 'review.html'), 'utf8')
const md = readFileSync(join(H85, 'exports', 'review-export.md'), 'utf8')
const ej = JSON.parse(readFileSync(join(H85, 'exports', 'review-export.json'), 'utf8'))

test('H98-1 派生字段/到期/软归档：20 行、9 到期+1 临期、提案 r-1/r-32、边界/钉住永不退、不看点击', () => {
  assert.equal(A.length, 20); assert.equal(D.rows.length, 20); assert.equal(D.schema, 'review-derived-view-v0'); assert.equal(D.mode, 'read-only-derived')
  for (const x of D.rows) {
    for (const k of ['row_id', 'value_reason', 'risk_if_forgotten', 'evidence_strength', 'review_due', 'review_due_state', 'review_overdue', 'archive_candidate', 'archive_reason']) assert.ok(k in x, '缺 ' + k)
    assert.match(x.value_reason, /风险.+证据.+在场/); assert.match(x.value_reason, /不看点击\/使用次数/); assert.ok(x.risk_if_forgotten.length >= 6); assert.ok(['strong', 'medium', 'weak', 'mixed'].includes(x.evidence_strength)); assert.match(x.review_due, /^\d{4}-\d{2}-\d{2}$/)
    assert.equal(typeof x.archive_candidate, 'boolean'); assert.equal(x.soft_archive_effect.startsWith('none'), true)
  }
  assert.equal(D.summary.overdue_count, 9); assert.deepEqual([...D.summary.overdue].sort(), ['r-1', 'r-141-142', 'r-150', 'r-154', 'r-171', 'r-174', 'r-176', 'r-32', 'r-4'].sort())
  assert.deepEqual(D.summary.due_soon, ['r-263']); assert.equal(D.summary.archive_proposal_count, 2); assert.deepEqual([...D.summary.archive_proposals].sort(), ['r-1', 'r-32'])
  assert.equal(D.summary.never_auto_retire_count, 8); assert.deepEqual([...D.summary.never_auto_retire].sort(), ['r-150', 'r-153', 'r-154', 'r-171', 'r-174', 'r-176', 'r-3-34', 'r-4'].sort())
  // 规则校验
  assert.equal(by('r-4').components.risk, 'high'); assert.equal(by('r-4').evidence_strength, 'weak'); assert.equal(by('r-4').components.presence, '钉住'); assert.equal(by('r-4').archive_candidate, false); assert.equal(by('r-4').archive_reason, '边界/钉住永不自动退')
  assert.equal(by('r-174').evidence_strength, 'strong'); assert.equal(by('r-174').review_due, '2026-12-11'); assert.equal(by('r-174').review_due_state, 'overdue'); assert.equal(by('r-174').archive_candidate, false); assert.equal(by('r-174').archive_reason, '边界/钉住永不自动退')
  assert.equal(by('r-154').evidence_strength, 'medium'); assert.equal(by('r-154').archive_candidate, false)
  assert.equal(by('r-141-142').evidence_strength, 'mixed'); assert.equal(by('r-141-142').review_due, '2026-11-15'); assert.equal(by('r-141-142').archive_candidate, false); assert.equal(by('r-141-142').archive_reason, '未结/冲突不归档')
  assert.equal(by('r-263').review_due_state, 'due_soon'); assert.equal(by('r-263').archive_candidate, false)
  assert.equal(by('r-1').evidence_strength, 'weak'); assert.equal(by('r-1').archive_candidate, true); assert.match(by('r-1').archive_reason, /仅提案：不改 current\/status/); assert.equal(by('r-1').review_due, '2026-12-17')
  assert.equal(by('r-32').archive_candidate, true); assert.match(by('r-32').archive_reason, /仅提案/); assert.equal(by('r-971').archive_candidate, false); assert.equal(by('r-971').review_due_state, 'scheduled'); assert.equal(by('r-1088').evidence_strength, 'strong'); assert.equal(by('r-3-34').archive_candidate, false); assert.equal(by('r-153').archive_candidate, false)
  // 不自动退/不改当前：四动作不变；proof 无 auto/真删/点击
  assert.deepEqual(ACTIONS, ['confirm', 'correct', 'forget', 'pin']); assert.deepEqual(D.summary.proof, { actions: ['confirm', 'correct', 'forget', 'pin'], auto_forget: false, auto_merge: false, auto_reflect: false, true_delete: false, clicks_or_usage_used: false })
  assert.equal(A.length, 20) // 派生不改行（行数/动作不变）
  // 不看点击/使用次数：改 recallCount/lastSeen/strength/usage 不影响派生
  const mutated = A.map((r) => ({ ...r, recallCount: 99999, lastSeen: 1, strength: 1, usage: 999, clicks: 999 }))
  const D2 = deriveReviewView(mutated, { now: H98_NOW }); assert.deepEqual(D2.rows, D.rows)
  // 软归档仅提案：不改 current/status；边界/钉住永不自动退（即使到期）
  for (const x of D.rows) if (x.archive_candidate) { const r = A.find((z) => z.row_id === x.row_id); assert.equal(r.status, 'current'); assert.equal(r.pinned, false) }
  for (const x of D.rows) if (x.pinned || x.category === '边界/规矩') assert.equal(x.archive_candidate, false)
})

test('H98-2 页面/导出/服务：派生视图与到期可见；静态 11 到期（无 overlay）→ 服务 9 到期；导出 200；v0.5', async () => {
  // 静态（snapshot，无 overlay）：r-3-34/r-153 未复核 → 11 到期
  assert.match(html, /H85 v0\.[5-9]/); assert.match(html, /id="derived-view"/); assert.match(html, /价值=风险\+证据\+在场（不看点击\/使用次数）/); assert.match(html, /到期：<\/b>11 行/); assert.match(html, /软归档提案：<\/b>2 行（r-1、r-32）/); assert.match(html, /永不自动退：<\/b>8 行/); assert.match(html, /仅提案，不改当前/); assert.match(html, /不做真删（H99）/); assert.match(html, /不劝烟酒/); assert.match(html, /r-141-142/); assert.match(html, /r-1<\/b> 本名的重量/); assert.match(html, /r-32<\/b> 最后的羁绊/); assert.match(html, /2026-12-02（overdue/); assert.match(html, /2026-11-15（overdue/)
  assert.match(html, /派生（只读）：/); assert.equal(html.includes('酒量'), false); assert.equal(html.includes('心理阴影'), false)
  // 导出 JSON/MD 含派生视图
  assert.equal(ej.derived_view.schema, 'review-derived-view-v0'); assert.equal(ej.derived_view.rows.length, 20); assert.equal(ej.derived_view.summary.archive_proposal_count, 2); assert.equal(ej.derived_view.now, H98_NOW)
  assert.match(md, /## 价值归因派生视图（只读 · H98）/); assert.match(md, /到期 11 行/); assert.match(md, /软归档提案 2 行（r-1、r-32）/); assert.match(md, /- 派生（只读）：价值=/); assert.match(md, /# 记忆账本导出（H85 v0\.9 \/ H102）/); assert.equal(md.includes('酒量'), false)
  // 服务（带 overlay）：r-3-34/r-153 已复核 → 9 到期；提案仍 2；导出 200 带 derived_view
  const tmp = mkdtempSync(join(tmpdir(), 'h98-serve-')); const ovp = join(tmp, 'review-ledger.jsonl'); copyFileSync(OVERLAY, ovp)
  const app = createReviewServer({ snapshotPath: SNAP, overlayPath: ovp }); await new Promise((res) => app.server.listen(0, '127.0.0.1', res)); const base = 'http://127.0.0.1:' + app.server.address().port
  try {
    const h = await (await fetch(base + '/')).text(); assert.match(h, /H85 v0\.[5-9]/); assert.match(h, /到期：<\/b>9 行/); assert.match(h, /临期：<\/b>1 行（r-263）/); assert.match(h, /软归档提案：<\/b>2 行（r-1、r-32）/); assert.match(h, /r-3-34<\/b> 绝不提睡觉\/催睡（绝对红线）｜<b>价值：<\/b>风险高（边界\/红线）/); assert.match(h, /2027-01-27（scheduled/); assert.match(h, /2027-02-11（scheduled/); assert.match(h, /软归档：<\/b>否（边界\/钉住永不自动退）/)
    const rj = await fetch(base + '/review-export.json'); assert.equal(rj.status, 200); const j = await rj.json(); assert.equal(j.derived_view.summary.overdue_count, 9); assert.equal(j.derived_view.summary.archive_proposal_count, 2); assert.deepEqual(j.overlay_events.map((e) => e.action), ['correct', 'pin'])
    const rm = await fetch(base + '/review-export.md'); assert.equal(rm.status, 200); const m = await rm.text(); assert.match(m, /到期 9 行/); assert.match(m, /软归档提案 2 行（r-1、r-32）/); assert.match(m, /2027-01-27（scheduled）/); assert.equal(m.includes('真删已做'), false)
  } finally { await new Promise((res) => app.server.close(res)); rmSync(tmp, { recursive: true, force: true }) }
  // 文档版本/字段/规则
  const doc = readFileSync(join(ROOT, 'docs', '记忆账本v06-H98-20261229.md'), 'utf8')
  for (const k of ['v0.5', 'value_reason', 'risk_if_forgotten', 'evidence_strength', 'review_due', 'archive_candidate', '边界/钉住永不自动退', '仅提案', '真删', 'H99', '9 到期', 'r-1', 'r-32']) assert.ok(doc.includes(k), 'v06 缺 ' + k)
  assert.match(readFileSync(join(ROOT, 'docs', '记忆账本v0-H85-20261229.md'), 'utf8'), /v0\.[5-9]/); assert.match(readFileSync(join(ROOT, 'docs', '记忆账本外部试用人-H85-20261229.md'), 'utf8'), /v0\.[5-9]/)
})
