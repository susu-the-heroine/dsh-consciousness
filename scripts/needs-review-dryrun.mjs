#!/usr/bin/env node
/** 剩余数据修复 dry-run（只读 live；只写计划）：清 8 张 #1069 连坐待复核；#132/#970 补 validUntil/supersedeKind/supersede 边。 */
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'

const FILE = 'C:/Users/Administrator/.dsh/consciousness-seas/main/data.json'
const OUT = 'C:/Users/Administrator/Desktop/dsh-consciousness2-work/experiments/fusion-sandbox'
const sha = (b) => createHash('sha256').update(b).digest('hex')
const beforeBuf = readFileSync(FILE)
const data = JSON.parse(beforeBuf.toString('utf8'))
const by = new Map(data.points.map((p) => [Number(p.id), p]))
const flags = data.points.filter((p) => !p.dead && !p.archived && p.needsReview)
// 2026-12-27 23:55 复核：这 8 张当前只剩 needsReview 标记（原 reviewReason 指向 #1069 的连坐记录）；按诊断名单认。
const KNOWN_COLLATERAL = new Set([1, 3, 4, 6, 118, 345, 604, 784])
const collateral = flags.filter((p) => KNOWN_COLLATERAL.has(Number(p.id)) || (p.reviewReason && Number(p.reviewReason.fromId) === 1069))
const otherFlags = flags.filter((p) => !collateral.includes(p))
const edgePair = (a, b) => (data.edges || []).find((e) => { const x = Number(e.a ?? e.from); const y = Number(e.b ?? e.to); return (x === a && y === b) || (x === b && y === a) })
const plan = []
for (const p of collateral) plan.push({ kind: 'unflag_needs_review', id: p.id, title: p.title, why: '连坐旗来自 #1069 记反（fromId=1069, reason=doubt）；#1069 已更正，本卡内容未动' })
for (const [id, kind] of [[132, 'abandon'], [970, 'correct']]) {
  const p = by.get(id); const newId = Number(p && p.supersededBy)
  const target = by.get(newId)
  const validUntil = target && Number(target.born) ? Number(target.born) : null
  plan.push({ kind: 'patch_old_chain', id, newId, set: { validUntil, supersedeKind: kind, ...(kind === 'abandon' ? { abandonedBy: newId } : {}) }, hasSupersedeEdge: !!edgePair(id, newId), why: kind === 'abandon' ? '真作废：补 validUntil/supersedeKind/abandonedBy' : '真更正：补 validUntil/supersedeKind' })
}
// 内存演算
const sim = JSON.parse(JSON.stringify(data)); const sb = new Map(sim.points.map((p) => [Number(p.id), p]))
for (const p of collateral) { delete sb.get(p.id).needsReview; delete sb.get(p.id).reviewReason }
for (const [id, kind] of [[132, 'abandon'], [970, 'correct']]) {
  const p = sb.get(id); const newId = Number(p.supersededBy); const target = sb.get(newId)
  p.validUntil = Number(target.born) || p.validUntil; p.supersedeKind = kind; if (kind === 'abandon') p.abandonedBy = newId
}
const checks = [
  ['collateral_count_8', collateral.length === 8],
  ['no_other_flags', otherFlags.length === 0],
  ['flags_zero_after', sim.points.filter((p) => !p.dead && !p.archived && p.needsReview).length === 0],
  ['132_abandon', sb.get(132).supersedeKind === 'abandon' && sb.get(132).abandonedBy === 212 && !!sb.get(132).validUntil],
  ['970_correct', sb.get(970).supersedeKind === 'correct' && !!sb.get(970).validUntil],
  ['content_untouched', collateral.every((p) => sb.get(p.id).title === p.title && sb.get(p.id).text === p.text)],
]
const afterBuf = readFileSync(FILE)
const report = {
  generatedAt: new Date().toISOString(), dryRun: true, applied: false, awaitingUserNod: true,
  sourceUnchanged: sha(beforeBuf) === sha(afterBuf), dataSha256: sha(beforeBuf),
  flagsBefore: flags.length, collateral: collateral.map((p) => ({ id: p.id, title: p.title })), otherFlags: otherFlags.map((p) => p.id),
  plan, checks: checks.map(([name, ok]) => ({ name, ok })), failed: checks.filter(([, ok]) => !ok).map(([n]) => n),
  notes: ['只读 live；未 apply；旧卡 #132/#970 只补字段，不改正文；边按现有 upsertEdge 语义处理（同对端点只留一条）。'],
}
writeFileSync(OUT + '/needs-review-plan.json', JSON.stringify(report, null, 1))
const md = ['# 剩余数据修复 dry-run 计划', `生成：${report.generatedAt}`, `dryRun=true / applied=false / 等用户点头=true`, `源 sha 未变：**${report.sourceUnchanged}**`, '', '## 一、清 8 张连坐待复核（只摘旗，不改内容）', ...collateral.map((p) => `- #${p.id} ${p.title}`), `说明：#1069 记反那次连坐挂了 8 张；#1069 已更正并降层，#1069 已挂链；这 8 张的旗不是它们自己的错。`, '', '## 二、#132 / #970 补真链接字段', ...plan.filter((x) => x.kind === 'patch_old_chain').map((x) => `- #${x.id} → #${x.newId}：${x.why}；有 supersede 边=${x.hasSupersedeEdge}`), '', '## 断言', ...report.checks.map((c) => `- ${c.ok ? 'PASS' : 'FAIL'} ${c.name}`), '', '> 只读 live，未写；等用户点头后另写 apply。'].join('\n')
writeFileSync(OUT + '/needs-review-plan.md', md)
console.log(md)
process.exit(report.failed.length ? 1 : 0)
