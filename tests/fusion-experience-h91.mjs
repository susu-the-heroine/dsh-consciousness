/**
 * H91 · H90 经验卡 offline shadow 审计（只审计不注入）冻结/边界测试。
 * 5 个新真实任务全晚于 H90 holdout；H90 11 卡 top1–3；命中 0/5、irrelevant 7/7、停损触发；不改 H90/H85/H7.3/产品。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url)); const ROOT = resolve(HERE, '..')
const DIR = join(ROOT, 'experiments', 'experience-shadow-h91')
const J = JSON.parse(readFileSync(join(DIR, 'shadow-audit.json'), 'utf8'))
const tasks = readFileSync(join(DIR, 'tasks.jsonl'), 'utf8').trim().split(/\r?\n/).map(JSON.parse)
const auditMd = readFileSync(join(DIR, 'shadow-audit.md'), 'utf8')

test('H91-1 5 个新任务（全晚于 H90 holdout）+ 0 命中/0 想用/7 张全 irrelevant/停损触发', () => {
  const s = J.summary
  const H90_HOLDOUT_MAX = 1798487281808 // H88 holdout 最大时间
  assert.equal(s.tasks.n, 5); assert.equal(s.tasks.all_after_h90_holdout, true)
  assert.deepEqual(s.tasks.ids, ['T-H89-SOTA', 'T-H89-DESIGN', 'T-H90-BUILD', 'T-H90-REVIEW', 'T-H91-AUDIT'])
  for (const t of J.audit) { assert.ok(Date.parse(t.time) > H90_HOLDOUT_MAX, t.task_id + ' 必须晚于 H90 holdout'); assert.equal(t.after_h90_holdout, true) }
  assert.equal(s.source.cards_n, 11); assert.match(s.source.cards, /experience-cards-h90\/cards\.jsonl/)
  assert.equal(s.retrieval.retrieved_cards, 7)
  assert.equal(s.retrieval.tasks_with_top, 3); assert.equal(s.retrieval.tasks_without_top.length, 2)
  assert.ok(s.retrieval.tasks_without_top.includes('T-H89-SOTA') && s.retrieval.tasks_without_top.includes('T-H90-REVIEW'))
  const top = Object.fromEntries(J.audit.map((t) => [t.task_id, t.top.map((x) => x.exp_id)]))
  assert.deepEqual(top['T-H89-SOTA'], []); assert.deepEqual(top['T-H89-DESIGN'], ['EXP-09'])
  assert.deepEqual(top['T-H90-BUILD'], ['EXP-06', 'EXP-08', 'EXP-09'])
  assert.deepEqual(top['T-H90-REVIEW'], []); assert.deepEqual(top['T-H91-AUDIT'], ['EXP-08', 'EXP-09', 'EXP-06'])
  const a = s.audit
  assert.equal(a.mode, 'agent single audit (conservative; not human/blind)')
  assert.equal(a.hit_task_count, 0); assert.deepEqual(a.hit_tasks, [])
  assert.equal(a.want_task_count, 0); assert.deepEqual(a.want_tasks, [])
  assert.equal(a.actionable_cards, 0); assert.equal(a.irrelevant_cards, 7); assert.equal(a.irrelevant_rate, 1)
  assert.equal(a.false_apply, 0); assert.equal(a.harmful, 0); assert.equal(a.rule_dup, 0)
  for (const t of J.audit) { assert.equal(t.task.actionable, false); assert.equal(t.task.false_apply, false); assert.equal(t.task.harmful, false); assert.equal(t.task.want_to_use, false) }
  const st = s.stop_loss
  assert.equal(st.zero_use, true); assert.equal(st.irrelevant_over_one_third, true); assert.equal(st.harmful_ge_1, false); assert.equal(st.leakage_or_hardcode, false); assert.equal(st.triggered, true)
  assert.match(s.recommendation, /stop-loss 触发|不建议下一步 shadow 注入/)
  assert.equal(s.source.h90_lead_blind.actionable, '5/6'); assert.equal(s.source.h90_lead_blind.irrelevant, '2/6'); assert.equal(s.source.h90_lead_blind.harmful, 0); assert.equal(s.source.h90_lead_blind.rule_dup, 0)
  assert.ok(s.diagnostics.length >= 2 && s.diagnostics.some((x) => /否定/.test(x)) && s.diagnostics.some((x) => /EXP-10/.test(x)))
  assert.match(auditMd, /hit（有 actionable）：无（0\/5）/); assert.match(auditMd, /不建议下一步 shadow 注入/)
})

test('H91-2 边界：只读 H90、只审计不注入；不接 tools/inject/LLM/库/产品；脱敏；不改 H85/H7.3/旧结果', () => {
  assert.equal(tasks.length, 5)
  for (const t of tasks) { assert.ok(t.trace_refs.some((x) => /^sess:/.test(x))); assert.ok(t.request && t.outcome) }
  assert.equal(J.summary.read_only, true); assert.equal(J.summary.llm_calls, 0); assert.equal(J.summary.product_changes, 0); assert.equal(J.summary.live_writes, 0); assert.equal(J.summary.new_questions, 0); assert.equal(J.summary.tools_inject, 0)
  const src = readFileSync(join(DIR, 'run.mjs'), 'utf8')
  assert.doesNotMatch(src, /from ['"]node:(http|https|child_process)|fetch\(|openai|anthropic|axios|websocket/i)
  assert.doesNotMatch(src, /tools\.js|inject\.js|person-state|read-verify|event-cards|deep-evidence|writeFileSync\([^)]*experience-cards-h90/)
  const imports = [...src.matchAll(/^import .*$/gm)].map((m) => m[0])
  assert.ok(imports.length >= 2 && imports.every((x) => /from ['"]node:/.test(x)))
  assert.match(src, /readFileSync\(join\(H90, 'cards\.jsonl'\)/); assert.match(src, /readFileSync\(join\(H90, 'replay\.json'\)/)
  const writes = [...src.matchAll(/writeFileSync\(([^)]*)/g)].map((m) => m[1])
  assert.equal(writes.length, 3); assert.ok(writes.every((w) => /join\(HERE/.test(w)), 'run 只写 H91 自己目录')
  // H90 交付/lead 盲评原样存在；H91 未写 H90
  assert.ok(existsSync(join(ROOT, 'experiments/experience-cards-h90/replay-blind-lead.md')))
  assert.match(readFileSync(join(ROOT, 'experiments/experience-cards-h90/replay-blind-lead.md'), 'utf8'), /actionable：5\/6/)
  // 脱敏：无真实人名/原始日志/原话字段
  const all = [readFileSync(join(DIR, 'tasks.jsonl'), 'utf8'), readFileSync(join(DIR, 'shadow-audit.json'), 'utf8'), auditMd].join('\n')
  for (const bad of ['苏苏侠', '大肥鱼', '大魔王', '路虎', '徽商', '经十路', 'sourceEventSeqs', 'toolCallId']) assert.equal(all.includes(bad), false, '脱敏失败：' + bad)
  assert.doesNotMatch(all, /"(?:quote|raw|tool_output|user_message)"\s*:/)
  assert.ok(all.length < 250 * 1024)
  assert.ok(statSync(join(DIR, 'shadow-audit.json')).size < 100 * 1024)
  // 未出题/未跑评测：仅 5 个既有任务；H90-review/H91 是真实后续任务
  assert.ok(tasks.every((t) => /^T-H(89|90|91)-/.test(t.task_id)))
  assert.deepEqual(tasks.map((t) => t.task_id), ['T-H89-SOTA', 'T-H89-DESIGN', 'T-H90-BUILD', 'T-H90-REVIEW', 'T-H91-AUDIT'])
})
