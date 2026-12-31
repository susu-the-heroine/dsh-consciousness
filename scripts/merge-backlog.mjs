#!/usr/bin/env node
/** H200：把研究批/圆桌批两份改进条目合并为一张产品总账（不丢条目；统一 R-/T- 编号）。 */
import { readFileSync, writeFileSync } from 'node:fs'
const files = [['R', 'docs/改进条目-研究批-20261230.md'], ['T', 'docs/改进条目-圆桌批-20261230.md']]
const rows = []
for (const [pre, f] of files) {
  const t = readFileSync(f, 'utf8')
  for (const ln of t.split(/\r?\n/)) {
    const m = ln.match(/^- (?:\*\*)?\[(P[012])\](?:\*\*)?\s*(P[012]-\d+)\s*·\s*(.+)$/)
    if (m) rows.push({ pre, pri: m[1], old: m[2], body: m[3].trim() })
  }
}
const by = { P0: [], P1: [], P2: [] }
for (const r of rows) by[r.pri].push(r)
const done = [
  '- **R-P0-05** 自动写观测指回新根 + 缺口巡检：`scripts/autoextract-report.mjs` 读新根（旧根兜底）；live 输出 audit rows 43 / calls 25 / wrote 6 / auto cards 6（含 #1191/#1201）/ main 1200 点 maxId 1203 / gap humanAfterLastCard=4 worth=2。',
  '- **R-P0-09** ID 防复用：`writer-js` 取 max(points.id, nextId-1, tombstones)+1；`write-js` 写入后推 nextId；`tests/fusion-writer-id-h197.mjs` 4/4。',
  '- **R-P0-02** 改口不整卡盖旧：`partialSupersedeReason`（旧卡 ≥2 数字未被新卡覆盖 → 只 partialStaleBy+needsReview，不 supersede）+ `tools.js` 冲突自动路径接入；#970 恢复（去整卡 supersededBy/validUntil，挂 #970↔#971 conflictWith；备份 `pre-P0-02-970-repair-…json`）；测试 4/4；live 复核 #970 无 supersededBy/validUntil。',
  '- **T-P0-02** 日期台账进默认路径：`inject.js`/`tools.js` 在 `C2_EVENT_DATE=on` 时直接注入/前置日期台账（不再等 `C2_ANSWER_V2=on`），加 `event-date-ledger` 审计；answer-path 10/10；**待重载/重启验收**。',
  '- **T-P0-05** 承诺提醒替代每轮 4 条：`C2_PROMISE=on` 时跳过无条件`【还没兑现的约定】`块，改用触发式`【承诺提醒】`；实测触发：算力→#933、本地部署→#934、30万配机器→#935，无关问句 0；**待切 on + 重载验收**。',
  '- **T-P0-01（部分）** 面板「别再提」按钮接线：`v04-actions.js` mute → 服务端 mute；**自然语言「别再提 X」与本窗不记入口未做**；浏览器点测待做。',
  '- **H196（C18 收尾）** inject 接 rawIndex + 缓存：derive 8.0s→0.17s；live n=200/A=1/B=55/C=144/canWe=1/inlineRescued=7；测试 3/3；**待重载验收**。',
]
const out = []
out.push('# 产品改进总账（2026-12-30，H200）')
out.push('')
out.push('> 来源：`docs/改进条目-研究批-20261230.md`（46 条：P0 10/P1 22/P2 14）+ `docs/改进条目-圆桌批-20261230.md`（39 条：P0 7/P1 17/P2 15），共 85 条原始条目；统一编号 **R-***（研究批）/ **T-***（圆桌批）。')
out.push('> 原则：产品优先；每条 = 改完→测试或真海复核→查副作用；高风险独立复核；不拿文档数交差。C20/榜单/商业化/合规不在本账。')
out.push('')
out.push('## 本轮已完成（H195–H200，含证据）')
out.push(...done)
out.push('')
for (const pri of ['P0', 'P1', 'P2']) {
  out.push('## ' + pri + '（' + (pri === 'P0' ? '不修用户明显感到不好' : pri === 'P1' ? '明显增强' : '长跑/规模/优化') + '）')
  out.push('')
  for (const r of by[pri]) out.push('- [' + pri + '] **' + r.pre + '-' + r.old + '** · ' + r.body)
  out.push('')
}
out.push('## 怎么销号')
out.push('- 每完成一条：标题前加 `[x]`，本文件顶部“本轮已完成”加一行证据（改了什么/测试或真海/副作用）；P0 全部完成后再开新 P1。')
out.push('- 自审清单：测试通过？真海（活数据只读或沙箱）复核？副作用（旧行为/性能/隐私）？高风险是否独立复核？文档/台账写回？')
writeFileSync('docs/产品改进总账-20261230.md', out.join('\n') + '\n', 'utf8')
console.log('parsed', rows.length, JSON.stringify(Object.fromEntries(Object.entries(by).map(([k, v]) => [k, v.length]))), '-> docs/产品改进总账-20261230.md', out.length, 'lines')
