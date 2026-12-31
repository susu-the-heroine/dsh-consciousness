/**
 * H159（E4b）· 自动 probes 真海 shadow 审计汇总（纯函数；读 audit 行，不改任何数据）。
 * 输入：audit 日志行（{t,k,...}）；统计 inject 的 auto-probes-shadow（触发率/探针词/缺口）与 tool 的 answer-v2-shadow.autoProbes（would 选块）。
 * 只输出计数/词/id，不输出正文。
 */
const norm = (s) => String(s == null ? '' : s).trim()
export function summarizeAutoProbesAudit(lines = [], { since = 0 } = {}) {
  const rows = []
  for (const l of lines) {
    const s = typeof l === 'string' ? l : JSON.stringify(l)
    if (!s) continue
    let r = null
    try { r = typeof l === 'string' ? JSON.parse(l) : l } catch { continue }
    if (!r || !r.k) continue
    if (since && Number(r.t || 0) < since) continue
    if (r.k === 'auto-probes-shadow') rows.push(r)
    else if (r.k === 'answer-v2-shadow' && r.autoProbes) rows.push(r)
  }
  const inject = rows.filter((r) => r.k === 'auto-probes-shadow')
  const tool = rows.filter((r) => r.k === 'answer-v2-shadow')
  const probeCount = new Map(); const day = new Map()
  for (const r of inject) {
    for (const p of (Array.isArray(r.probes) ? r.probes : [])) probeCount.set(p, (probeCount.get(p) || 0) + 1)
    const d = new Date(Number(r.t || 0)).toISOString().slice(0, 10)
    const x = day.get(d) || { injectN: 0, triggerN: 0, toolN: 0 }; x.injectN++; if (r.trigger) x.triggerN++; day.set(d, x)
  }
  for (const r of tool) {
    const d = new Date(Number(r.t || 0)).toISOString().slice(0, 10)
    const x = day.get(d) || { injectN: 0, triggerN: 0, toolN: 0 }; x.toolN++; day.set(d, x)
  }
  const trig = inject.filter((r) => r.trigger)
  const used = tool.filter((r) => r.autoProbes && r.autoProbes.used)
  const wouldPicked = tool.filter((r) => r.autoProbes && r.autoProbes.would && Array.isArray(r.autoProbes.would.picked))
  const nonTop = wouldPicked.reduce((n, r) => n + (r.autoProbes.would.picked || []).filter((p) => !p.top).length, 0)
  const picks = wouldPicked.reduce((n, r) => n + (r.autoProbes.would.picked || []).length, 0)
  return {
    inject: {
      n: inject.length, factQ: inject.filter((r) => r.factQ).length, gap: inject.filter((r) => r.gap).length,
      trigger: trig.length, triggerRate: inject.length ? +(trig.length / inject.length).toFixed(3) : 0,
      factQTriggerRate: inject.filter((r) => r.factQ).length ? +(trig.length / inject.filter((r) => r.factQ).length).toFixed(3) : 0,
      probesTop: [...probeCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20),
      triggerSamples: trig.slice(-20).map((r) => ({ t: r.t, q: norm(r.q || r.qh || '').slice(0, 60), probes: r.probes || [], nonTopHit: r.nonTopHit || 0 })),
    },
    tool: {
      n: tool.length, withAutoProbes: tool.filter((r) => r.autoProbes).length, trigger: tool.filter((r) => r.autoProbes && r.autoProbes.trigger).length,
      used: used.length, wouldPicks: picks, wouldNonTop: nonTop,
    },
    byDay: Object.fromEntries([...day.entries()].sort()),
  }
}
