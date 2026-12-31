#!/usr/bin/env node
/** 剩余数据修复 apply（live，可回滚）：清 8 张 #1069 连坐待复核 + #132/#970 补真链接字段与 supersede 边。 */
import { createHash } from 'node:crypto'
import { copyFileSync, readFileSync, renameSync, writeFileSync } from 'node:fs'

const FILE = 'C:/Users/Administrator/.dsh/consciousness-seas/main/data.json'
const OUT = 'C:/Users/Administrator/Desktop/dsh-consciousness2-work/experiments/fusion-sandbox'
const MARK = 'repair-20261228'
const sha = (b) => createHash('sha256').update(b).digest('hex')
const ts = new Date().toISOString().replace(/[:.]/g, '-')
const backup = FILE + '.repair2-' + ts + '.bak'
const beforeBuf = readFileSync(FILE); const beforeSha = sha(beforeBuf)
copyFileSync(FILE, backup)
const data = JSON.parse(beforeBuf.toString('utf8'))
const byId = new Map(data.points.map((p) => [Number(p.id), p]))
const flags = data.points.filter((p) => !p.dead && !p.archived && p.needsReview)
const collateral = flags.filter((p) => [1, 3, 4, 6, 118, 345, 604, 784].includes(Number(p.id)))
const otherFlags = flags.filter((p) => !collateral.includes(p))
const plan = []
const contentBefore = new Map(collateral.map((p) => [p.id, sha(JSON.stringify({ title: p.title, text: p.text }))]))
for (const p of collateral) plan.push({ kind: 'unflag_needs_review', id: p.id, title: p.title })
for (const [oldId, kind] of [[132, 'abandon'], [970, 'correct']]) {
  const p = byId.get(oldId); const newId = Number(p.supersededBy); const target = byId.get(newId)
  p.validUntil = Number(target.born); p.supersedeKind = kind
  if (kind === 'abandon') p.abandonedBy = newId
  const es = data.edges || (data.edges = [])
  let e = es.find((x) => { const a = Number(x.a ?? x.from); const b = Number(x.b ?? x.to); return (a === oldId && b === newId) || (a === newId && b === oldId) })
  if (e) { e.type = 'supersede'; e.w = 0.9; e.origin = MARK }
  else { e = { a: oldId, b: newId, w: 0.9, type: 'supersede', origin: MARK }; es.push(e) }
  plan.push({ kind: 'patch_old_chain', id: oldId, newId, edgeExisted: true, set: { validUntil: p.validUntil, supersedeKind: kind, ...(kind === 'abandon' ? { abandonedBy: newId } : {}) } })
}
for (const p of collateral) { delete p.needsReview; delete p.reviewReason }
const tmp = FILE + '.tmp-' + process.pid
writeFileSync(tmp, JSON.stringify(data), 'utf8'); renameSync(tmp, FILE)
const afterBuf = readFileSync(FILE); const after = JSON.parse(afterBuf.toString('utf8')); const ab = new Map(after.points.map((p) => [Number(p.id), p]))
const flagsAfter = after.points.filter((p) => !p.dead && !p.archived && p.needsReview)
const edgeOf = (a0, b0) => (after.edges || []).find((x) => { const a = Number(x.a ?? x.from); const b = Number(x.b ?? x.to); return (a === a0 && b === b0) || (a === b0 && b === a0) })
const checks = [
  ['collateral_8', collateral.length === 8],
  ['no_other_flags', otherFlags.length === 0],
  ['flags_before_8', flags.length === 8],
  ['flags_after_0', flagsAfter.length === 0],
  ['content_unchanged_8', collateral.every((p) => sha(JSON.stringify({ title: ab.get(p.id).title, text: ab.get(p.id).text })) === contentBefore.get(p.id))],
  ['132_fields', ab.get(132).validUntil === byId.get(212).born && ab.get(132).supersedeKind === 'abandon' && ab.get(132).abandonedBy === 212],
  ['970_fields', ab.get(970).validUntil === byId.get(971).born && ab.get(970).supersedeKind === 'correct'],
  ['132_edge_supersede', edgeOf(132, 212)?.type === 'supersede'],
  ['970_edge_supersede', edgeOf(970, 971)?.type === 'supersede'],
  ['card_count_same', after.points.length === data.points.length],
  ['backup_sha_before', sha(readFileSync(backup)) === beforeSha],
]
const failed = checks.filter(([, ok]) => !ok).map(([n]) => n)
const report = {
  generatedAt: new Date().toISOString(), applied: true, mode: 'live', backup, beforeSha, afterSha: sha(afterBuf),
  cards: after.points.length, edges: (after.edges || []).length, flagsBefore: flags.length, flagsAfter: flagsAfter.length,
  plan, checks: checks.map(([name, ok]) => ({ name, ok })), failed, rolledBack: false,
}
if (failed.length) {
  copyFileSync(backup, FILE); report.rolledBack = true; report.applied = false
}
writeFileSync(OUT + '/needs-review-apply.json', JSON.stringify(report, null, 1))
const md = ['# 剩余数据修复 apply', `时间：${report.generatedAt}`, `备份：${backup}`, `卡 ${report.cards} / 边 ${report.edges} / 待复核 ${report.flagsBefore}→${report.flagsAfter}`, `结果：${failed.length ? '失败，已回滚：' + failed.join(',') : '全部通过'}`, '', ...report.checks.map((c) => `- ${c.ok ? 'PASS' : 'FAIL'} ${c.name}`)].join('\n')
writeFileSync(OUT + '/needs-review-apply.md', md)
console.log(md)
process.exit(failed.length ? 1 : 0)
