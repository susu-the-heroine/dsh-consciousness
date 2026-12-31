// H159（E4b 汇总）：审计行 → inject 触发率/热词 + tool would 选块；since 过滤；无记录空态。
import test from 'node:test'
import assert from 'node:assert/strict'
const { summarizeAutoProbesAudit } = await import('../lib/e4b-summary.js')
const T = Date.UTC(2026, 11, 29, 12, 0, 0)
const lines = [
  JSON.stringify({ t: T, k: 'auto-probes-shadow', src: 'inject', factQ: true, gap: true, trigger: true, probes: ['GMod', '测试版'], nonTopHit: 2 }),
  JSON.stringify({ t: T + 1000, k: 'auto-probes-shadow', src: 'inject', factQ: true, gap: false, trigger: false, probes: [], nonTopHit: 0 }),
  JSON.stringify({ t: T + 2000, k: 'auto-probes-shadow', src: 'inject', factQ: false, gap: false, trigger: false, probes: [] }),
  JSON.stringify({ t: T + 3000, k: 'auto-probes-shadow', src: 'inject', factQ: true, gap: true, trigger: true, probes: ['GMod', 'H72'], nonTopHit: 1 }),
  JSON.stringify({ t: T + 4000, k: 'answer-v2-shadow', src: 'tool', autoProbes: { mode: 'shadow', trigger: true, gap: true, probes: ['GMod'], nonTopHit: 1, used: false, would: { blocks: 2, nonTop: 2, picked: [{ s: 11, top: false }, { s: 12, top: false }] } } }),
  JSON.stringify({ t: T + 5000, k: 'answer-v2-shadow', src: 'tool', autoProbes: { mode: 'shadow', trigger: false, probes: [], used: false, would: null } }),
  JSON.stringify({ t: T - 86400000, k: 'auto-probes-shadow', src: 'inject', factQ: true, gap: true, trigger: true, probes: ['旧日志'] }),
  JSON.stringify({ t: T, k: 'search', q: 'x' }),
]
test('H159 汇总：触发率/热词/tool would/since/空态', () => {
  const r = summarizeAutoProbesAudit(lines)
  assert.equal(r.inject.n, 5)
  assert.equal(r.inject.factQ, 4)
  assert.equal(r.inject.trigger, 3)
  assert.equal(r.inject.triggerRate, 0.6)
  assert.equal(r.inject.probesTop[0][0], 'GMod'); assert.equal(r.inject.probesTop[0][1], 2)
  assert.equal(r.tool.n, 2); assert.equal(r.tool.withAutoProbes, 2); assert.equal(r.tool.trigger, 1)
  assert.equal(r.tool.wouldPicks, 2); assert.equal(r.tool.wouldNonTop, 2)
  const f = summarizeAutoProbesAudit(lines, { since: T })
  assert.equal(f.inject.n, 4, 'since 过滤掉昨天那条')
  assert.equal(f.inject.trigger, 2)
  const empty = summarizeAutoProbesAudit([])
  assert.equal(empty.inject.n, 0); assert.equal(empty.tool.n, 0)
})
