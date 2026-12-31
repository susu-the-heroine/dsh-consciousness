#!/usr/bin/env node
/**
 * 识海 · 发版前必跑（preflight）
 * =============================
 * 把「守恒自检 + 自动写关键闸 + 情绪面板回归」串成一条命令；
 * 任一测试非零退出，整条 preflight 失败，不许带着红账发版。
 *
 * 跑法：npm run preflight   （或 node scripts/preflight.mjs）
 * 只碰各测试自己的沙箱 HOME，不读真实识海、不联网。
 */
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
// T-P2-13：preflight 里有一批老测试没自带 test-isolation（直接跑会把审计/状态写进真实 HOME）。
// 这里统一给子进程临时 HOME + 清掉宿主 C2_/DSH_/CONSCIOUSNESS_ 开关——直接 `node scripts/preflight.mjs`
// 也不会再碰到 live，且不依赖调用者环境（L1 里再套一层临时 HOME 也无害）。
const _preHome = mkdtempSync(join(tmpdir(), 'shihai-preflight-'))
try { mkdirSync(join(_preHome, 'tmp'), { recursive: true }) } catch {}
const _STRIP = /^(?:C2_|SHIHAI_|EVAL_|QA_|L1_|DSH_|BLIND_|HOLD_|FEEL_|MOOD_|CONSCIOUSNESS_)/
const _HOMEKEY = /^(?:USERPROFILE|HOME|TMP|TEMP)$/i
function preflightEnv() {
  const env = { USERPROFILE: _preHome, HOME: _preHome, TMP: join(_preHome, 'tmp'), TEMP: join(_preHome, 'tmp') }
  for (const [k, v] of Object.entries(process.env)) if (!_STRIP.test(k) && !_HOMEKEY.test(k)) env[k] = v
  return env
}
const TESTS = [
  ['守恒·记忆', 'conservation-mem.mjs'],
  ['守恒·情绪', 'conservation-emo.mjs'],
  ['自动写·写入闸', 'write-gates.mjs'],
  ['自动写·候选与端到端', 'auto-extract.mjs'],
  ['自动写·多消息回合', 'auto-extract-multiturn.mjs'],
  ['自动写·状态与提醒', 'auto-write.mjs'],
  ['重启兜底', 'inbox-backfill.mjs'],
  ['证据指针', 'evidence-binding.mjs'],
  ['证据链完整性', 'raw-integrity.mjs'],
  ['读路径来源', 'sourceclass-read.mjs'],
  ['raw 归属', 'raw-attribution.mjs'],
  ['答法进检索', 'answer-policy-search.mjs'],
  ['答法进注入', 'answer-policy-inject.mjs'],
  ['用法进注入', 'usage-inject.mjs'],
  ['注入卫生', 'injection-hygiene.mjs'],
  ['问法路由', 'ask-policy.mjs'],
  ['口径四则', 'epistemic-modes.mjs'],
  ['旧状态渲染', 'old-state.mjs'],
  ['改口断言', 'contradiction-assertions.mjs'],
  ['改口端到端', 'contradiction-e2e.mjs'],
  ['更正排序', 'correction-ranking.mjs'],
  ['改口问句重排', 'query-intent.mjs'],
  ['信任回写', 'trust-feedback.mjs'],
  ['纠错传播', 'review-propagation.mjs'],
  ['遗忘审计', 'forget-audit.mjs'],
  ['两本账', 'two-clocks.mjs'],
  ['念头卫生', 'thoughts-hygiene.mjs'],
  ['生命周期', 'lifecycle-reload.mjs'],
  ['挂载回滚', 'mount-rollback.mjs'],
  ['工具契约', 'tool-contract.mjs'],
  ['情绪面板', 'mood-judge.mjs'],
  ['情绪判断基准', 'emotion-judge-bench.mjs'],
  ['共情闸', 'empathy-gate.mjs'],
  ['图健康', 'graph-health.mjs'],
  ['边类型', 'graph-edges.mjs'],
  ['raw 隔离', 'raw-quarantine.mjs'],
  ['无原话答法', 'answer-evidence-policy.mjs'],
  ['用法标签', 'usage-labels.mjs'],
  ['顺带想起', 'aside-quality.mjs'],
  ['缺口闸', 'gap-shape-probes.mjs'],
  ['沉底回声', 'archived-recall.mjs'],
  ['证据体检', 'evidence-meta.mjs'],
  ['证据体检进注入', 'evidence-meta-inject.mjs'],
]

const t0 = Date.now()
const failed = []
console.log(`== 识海 preflight · ${TESTS.length} 项 ==`)
for (let i = 0; i < TESTS.length; i++) {
  const [label, file] = TESTS[i]
  const t = Date.now()
  console.log(`\n[${i + 1}/${TESTS.length}] ${label} (${file})`)
  const r = spawnSync(process.execPath, [join(ROOT, 'tests', file)], {
    cwd: ROOT,
    stdio: 'inherit',
    env: preflightEnv(),
    timeout: 180000,
  })
  const ok = r.status === 0 && !r.error
  const ms = Date.now() - t
  if (!ok) failed.push({ label, file, code: r.status, signal: r.signal, err: r.error ? String(r.error.message || r.error) : '' })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label} · ${(ms / 1000).toFixed(1)}s`)
}

const secs = ((Date.now() - t0) / 1000).toFixed(1)
try { rmSync(_preHome, { recursive: true, force: true }) } catch {}
if (failed.length) {
  console.log(`\nPREFLIGHT FAIL · ${failed.length}/${TESTS.length} 项失败 · ${secs}s`)
  for (const f of failed) console.log(`  - ${f.label} (${f.file}) code=${f.code} signal=${f.signal || ''} ${f.err || ''}`)
  process.exitCode = 1
} else {
  console.log(`\nPREFLIGHT PASS · ${TESTS.length}/${TESTS.length} · ${secs}s`)
}
