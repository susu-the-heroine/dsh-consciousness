/**
 * H90 · 离线经验卡 v0 冻结/边界测试（零 LLM/零新题/不接产品）
 * episodes=12（6 build + 6 holdout，时间切分）；cards=11（3 active/8 candidate）；回放=agent self-eval；
 * 停损自评未触发但需 lead/人盲评；无敏感原文/无工具接线/不改旧结果。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url)); const ROOT = resolve(HERE, '..')
const DIR = join(ROOT, 'experiments', 'experience-cards-h90')
const eps = readFileSync(join(DIR, 'episodes.jsonl'), 'utf8').trim().split(/\r?\n/).map(JSON.parse)
const cards = readFileSync(join(DIR, 'cards.jsonl'), 'utf8').trim().split(/\r?\n/).map(JSON.parse)
const rep = JSON.parse(readFileSync(join(DIR, 'replay.json'), 'utf8'))
const blind = readFileSync(join(DIR, 'replay-blind.md'), 'utf8')

test('H90-1 episodes/cards：12=6+6 时间切分、11 卡非重复非摘要、schema/证据/停损自评', () => {
  assert.equal(eps.length, 12); assert.equal(cards.length, 11)
  const build = eps.filter((e) => e.time_note === 'build'); const holdout = eps.filter((e) => e.time_note === 'holdout')
  assert.equal(build.length, 6); assert.equal(holdout.length, 6)
  const maxBuild = Math.max(...build.map((e) => Date.parse(e.time))); const minHold = Math.min(...holdout.map((e) => Date.parse(e.time)))
  assert.ok(maxBuild < minHold, 'holdout 必须全部晚于 build（时间外）')
  for (const e of eps) {
    for (const k of ['ep_id', 'task', 'request', 'env', 'trace_refs', 'outcome', 'failures', 'corrections', 'time']) assert.ok(k in e, 'episode 缺 ' + k)
    for (const k of ['result', 'metric', 'verification']) assert.ok(k in e.outcome, 'outcome 缺 ' + k)
    assert.ok(Array.isArray(e.trace_refs) && e.trace_refs.length >= 2, 'trace_refs 应含 trace+报告/信号')
    assert.ok(e.trace_refs.some((x) => /^sess:/.test(x)), 'trace 应含 session 引用')
  }
  const ids = new Set(cards.map((c) => c.exp_id)); assert.equal(ids.size, 11)
  const titles = new Set(cards.map((c) => c.title)); assert.equal(titles.size, 11)
  for (const c of cards) {
    for (const k of ['exp_id', 'kind', 'title', 'task', 'trigger', 'body', 'result', 'reuse_if', 'invalid_if', 'status', 'authority', 'support', 'evidence']) assert.ok(k in c, 'card 缺 ' + k)
    assert.ok(['decision', 'pitfall', 'workflow', 'retro'].includes(c.kind))
    assert.ok(['candidate', 'active', 'stale', 'contested', 'retired'].includes(c.status))
    assert.ok(c.trigger.when.length >= 2 && c.trigger.not_when.length >= 1)
    assert.ok(c.body.length >= 40 && c.body.includes('→') || c.body.includes('if'), 'body 应为条件→动作/避免，不是摘要')
    assert.ok(c.invalid_if.length >= 1 && c.reuse_if.length >= 1)
    for (const eid of c.result.ep_ids) assert.ok(eps.some((e) => e.ep_id === eid), 'card 指向不存在 episode ' + eid)
  }
  assert.equal(rep.summary.episodes.total, 12); assert.equal(rep.summary.episodes.build, 6); assert.equal(rep.summary.episodes.holdout, 6)
  assert.equal(rep.summary.cards.total, 11); assert.equal(rep.summary.cards.active, 3); assert.equal(rep.summary.cards.candidate, 8)
  assert.equal(rep.summary.cards.summary_only, 0); assert.equal(rep.summary.cards.rule_dup_strict, 0)
  assert.ok(rep.summary.cards.rule_dup_broad <= 0.30, 'broad rule-dup 应 ≤30%')
  assert.equal(rep.summary.llm_calls, 0); assert.equal(rep.summary.new_questions, 0); assert.equal(rep.summary.live_writes, 0); assert.equal(rep.summary.product_changes, 0)
})

test('H90-2 回放/停损/盲评：self-eval 6/6 actionable、0 irrelevant/harmful/rule-dup；停损未触发但必须自评 caveat+盲评包', () => {
  const rr = rep.summary.replay
  assert.equal(rr.mode, 'agent-self-eval (not blind/human)')
  assert.equal(rr.holdout, 6); assert.equal(rr.actionable_holdout_count, 6)
  assert.deepEqual(rr.actionable_holdouts.sort(), ['EP-H81', 'EP-H83', 'EP-H85', 'EP-H86', 'EP-H87', 'EP-H88'])
  assert.equal(rr.irrelevant_cards, 0); assert.equal(rr.irrelevant_rate, 0); assert.equal(rr.harmful, 0); assert.equal(rr.rule_dup, 0)
  assert.ok(rr.retrieved_cards >= 6 && rr.retrieved_cards <= 18)
  for (const ep of rep.replay) {
    assert.ok(ep.top.length >= 1 && ep.top.length <= 3, 'top 1–3')
    assert.ok(ep.judgments.some((j) => j.actionable), ep.ep_id + ' 应有 actionable')
    for (const j of ep.judgments) assert.equal(j.harmful, false)
  }
  const s = rep.summary.stop_loss
  assert.equal(s.triggered, false)
  assert.equal(s.cards_lt_8, false); assert.equal(s.rule_dup_over_30, false); assert.equal(s.holdout_actionable_lt_3_of_6, false); assert.equal(s.irrelevant_over_one_third, false); assert.equal(s.leakage, false); assert.equal(s.over_2_days, false)
  assert.equal(s.self_eval_caveat, true); assert.equal(s.blind_pack, 'replay-blind.md')
  assert.match(s.decision, /待 lead\/人盲评/); assert.match(s.decision, /不接 tools\/inject/); assert.match(s.decision, /不 product|不产品|不 shadow/)
  // 盲评包：6 题、无自评标签、未泄露 judgments
  for (const id of ['EP-H81', 'EP-H83', 'EP-H85', 'EP-H86', 'EP-H87', 'EP-H88']) assert.match(blind, new RegExp('## ' + id))
  assert.match(blind, /盲评: actionable ____/); assert.doesNotMatch(blind, /actionable: true|"judgments":|reason:/)
  assert.equal(existsSync(join(DIR, 'cards.jsonl')), true); assert.ok(statSync(join(DIR, 'cards.jsonl')).size < 200 * 1024)
})

test('H90-3 脱敏/边界：无真实人名/原始日志/原话字段；不接 tools/inject、不复用 state/verify/event/deep；未写旧结果', () => {
  const all = [readFileSync(join(DIR, 'episodes.jsonl'), 'utf8'), readFileSync(join(DIR, 'cards.jsonl'), 'utf8'), readFileSync(join(DIR, 'replay.json'), 'utf8'), blind].join('\n')
  for (const bad of ['苏苏侠', '大肥鱼', '大魔王', '路虎', '徽商', '经十路', 'sourceEventSeqs', 'toolCallId', 'assistant/message']) assert.equal(all.includes(bad), false, '脱敏失败：' + bad)
  assert.doesNotMatch(all, /"(?:quote|raw|tool_output|user_message)"\s*:/)
  assert.ok(all.length < 300 * 1024, '输出应是摘要，不是日志副本')
  const build = readFileSync(join(DIR, 'build.mjs'), 'utf8')
  assert.doesNotMatch(build, /~\/\.dsh|\.dsh[\\/]sessions|readFileSync\([^)]*session|child_process|fetch\(|openai|anthropic/)
  const imports = [...build.matchAll(/^import .*$/gm)].map((m) => m[0])
  assert.ok(imports.length >= 2 && imports.every((x) => /from ['"]node:/.test(x)), 'build 只应 import node 标准库')
  assert.match(build, /llm_calls: 0/); assert.match(build, /new_questions: 0/); assert.match(build, /live_writes: 0/)
  // H85/H7.3 未动；本实验只在自有目录+cookie 文档
  assert.ok(!build.includes('review-ledger-h85') && !build.includes('H7.3 live'))
  // 行数/字段边界
  assert.ok(eps.every((e) => ['EP-H81', 'EP-H83', 'EP-H85', 'EP-H86', 'EP-H87', 'EP-H88'].includes(e.ep_id) === (e.time_note === 'holdout')))
})
