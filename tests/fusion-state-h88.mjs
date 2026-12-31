/**
 * H88 · 离线泛化审计的冻结结果/边界测试（零 LLM；不跑新 reader/新题；不改旧结果）
 * 结果由 experiments/state-verify-h88/run.mjs 只读既有 H50/H58 H55 答案生成。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url)); const ROOT = resolve(HERE, '..')
const r = JSON.parse(readFileSync(join(ROOT, 'experiments/state-verify-h88/results.json'), 'utf8'))

test('H88-1 冻结统计：80 既有 H55 答案、触发 15、FP 11、TP 2、X089 TP、停损高误报触发', () => {
  assert.equal(r.schema, 'h88-generalization-v0')
  assert.equal(r.read_only, true); assert.equal(r.llm_calls, 0); assert.equal(r.new_reader_runs, 0); assert.equal(r.new_questions, 0); assert.equal(r.live_writes, 0)
  const a = r.summary.all, h50 = r.summary.H50, h58 = r.summary.H58
  assert.equal(a.total, 80); assert.equal(h50.total, 40); assert.equal(h58.total, 40)
  assert.equal(a.triggered, 15); assert.equal(h50.triggered, 9); assert.equal(h58.triggered, 6); assert.equal(a.not_applicable, 65)
  assert.equal(a.false_positives, 11); assert.equal(h50.false_positives, 7); assert.equal(h58.false_positives, 4)
  assert.equal(a.true_positives, 2); assert.equal(a.true_negatives, 2); assert.equal(a.misses, 0)
  assert.equal(a.verifier_correct, 2); assert.equal(a.verifier_incorrect, 13)
  assert.equal(a.existing_correct, 66); assert.equal(a.existing_incorrect, 14)
  assert.equal(a.coverage, 0.188); assert.equal(a.fp_rate_on_triggered, 0.733); assert.equal(a.agreement_on_triggered, 0.267)
  // 误报清单冻结；无题号/答案硬编码（脚本只按既有 packet id 载入）
  assert.deepEqual(r.false_positives.map((x) => x.set + ':' + x.packet_id).sort(), ['H50:X091', 'H50:X113', 'H50:X120', 'H50:Y059', 'H50:Y070', 'H50:Y097', 'H50:Y099', 'H58:I019', 'H58:I029', 'H58:I031', 'H58:I032'])
  assert.deepEqual(r.misses, [])
  // X089：H55 既有错 → verifier incorrect（TP）；两说/来源保留
  assert.equal(r.x089.existing, 'incorrect'); assert.equal(r.x089.verifier, 'incorrect'); assert.equal(r.x089.verifier_result, 'true_positive')
  assert.equal(r.x089.main_date, '2023-01-15'); assert.equal(r.x089.state.claims, 2); assert.equal(r.x089.state.conflicts, 1)
  assert.deepEqual(r.x089.state.source_ids.sort(), ['D1:3', 'D21:4'])
  assert.ok(r.x089.flags.some((f) => f.startsWith('date:'))); assert.ok(r.x089.flags.some((f) => f.startsWith('conflict:')))
  // 停损：误报高 → 停；不是硬编码/分不出 H55-H83/超时
  assert.equal(r.stop_loss.high_false_positives, true)
  assert.equal(r.stop_loss.hardcoded_question_or_answer_in_libs, false)
  assert.equal(r.stop_loss.cannot_separate_h55_vs_h83, false)
  assert.equal(r.stop_loss.over_2_days, false)
})

test('H88-2 边界/回归：H86/H87/H54/H57 未回退；离线只读；不接 tools/inject、不复用 event/deep；不改旧结果', () => {
  assert.equal(r.regression.H57.no_false_positive, true); assert.equal(r.regression.H57.failure_point_count, 5)
  assert.deepEqual(r.regression.H57.failure_points_fp, []); assert.deepEqual(r.regression.H57.controls_fp, [])
  assert.match(r.regression.H86, /H55\/H80\/H72 incorrect, H83 correct/)
  assert.match(r.regression.H54, /15\/15/)
  const libs = ['lib/person-state.js', 'lib/read-verify.js'].map((f) => readFileSync(join(ROOT, f), 'utf8')).join('\n')
  for (const bad of ['H50', 'H58', 'X089', 'I036', 'X091', 'Y062', 'H55', 'H83', 'answer_text']) assert.equal(libs.includes(bad), false, 'lib 不应按题号/答案硬编码：' + bad)
  const runSrc = readFileSync(join(ROOT, 'experiments/state-verify-h88/run.mjs'), 'utf8')
  assert.match(runSrc, /buildPersonState/); assert.match(runSrc, /verifyAnswer/)
  assert.doesNotMatch(runSrc, /tools\.js|inject\.js|event-cards|deep-evidence|fetch\(|openai|anthropic|child_process/)
  assert.doesNotMatch(runSrc, /writeFileSync\([^)]*(?:h55|h58|gold|results\/)/)
  // 旧结果/gold 不写：run 只写本实验 results.json
  const writes = [...runSrc.matchAll(/writeFileSync\(([^)]*)/g)].map((m) => m[1])
  assert.equal(writes.length, 1); assert.match(writes[0], /outPath/)
  // H86/H87 源码仍在、H88 没有改工具默认路径
  const tools = readFileSync(join(ROOT, 'lib/tools.js'), 'utf8'); const inject = readFileSync(join(ROOT, 'lib/inject.js'), 'utf8')
  assert.match(tools, /C2_STATE/); assert.match(inject, /stateMode\(\) === 'shadow'/)
  assert.doesNotMatch(libs, /node:fs|node:http|fetch\(|writeFile|appendFile/)
})
