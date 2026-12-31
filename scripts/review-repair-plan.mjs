#!/usr/bin/env node
/**
 * review-repair-plan —— T-P1-06 数据修复 dry-run 清单（只读）
 * ========================================================
 * 不写任何东西：把 needsReview 卡分成「建议清（钉住的规则/禁区不再挂待复核）」「保留（用户标不对/局部改口未结）」
 * 「待人工复核」，并核几条旧链（970→971、972/974、778/976、973/975）有没有关系落盘。
 * 用：node scripts/review-repair-plan.mjs [--home <dir>] [--json]
 * 全部要清/要补的，逐项由苏苏侠点头后另跑修复（本脚本不 apply）。
 */
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

const argv = process.argv.slice(2)
const flag = (n) => { const i = argv.indexOf('--' + n); return i >= 0 ? (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true) : null }
const HOME = resolve(String(flag('home') || process.env.HOME || homedir()))
const JSONOUT = argv.includes('--json')
const dataPath = join(HOME, '.dsh', 'consciousness', 'seas', 'main', 'data.json')
if (!existsSync(dataPath)) { console.error('读不到 ' + dataPath); process.exit(1) }
const data = JSON.parse(readFileSync(dataPath, 'utf8').replace(/^\uFEFF/, ''))
const pts = (data.points || []).filter((p) => p && !p.dead)
const by = new Map(pts.map((p) => [Number(p.id), p]))
const nr = pts.filter((p) => p.needsReview)
const clear = [], keep = [], manual = []
for (const p of nr) {
  const why = String(p.reviewWhy || p.needsReviewWhy || p.doubtWhy || '')
  const item = { id: Number(p.id), title: String(p.title || '').slice(0, 28), kind: String(p.kind || ''), why: why.slice(0, 50) }
  if (p.rule === true || p.kind === 'taboo') { item.action = 'clear'; item.reason = '钉住的规则/禁区不挂待复核'; clear.push(item) }
  else if (p.partialStaleBy || /来源条|这条不对|怀疑|错/.test(why)) { item.action = 'keep'; item.reason = p.partialStaleBy ? '局部改口未结（partialStaleBy）' : '用户标过不对/怀疑，保留待复核'; keep.push(item) }
  else { item.action = 'manual'; item.reason = '无明确依据，留给人工复核'; manual.push(item) }
}
// 旧链核对：只读
const EDGE = ['supersedes', 'supersededBy', 'corrects', 'qualifies', 'partialStaleBy']
const edges = (data.edges || []).filter((e) => e && Number(e.a) > 0 && Number(e.b) > 0)
const chain = []
const pairs = [[970, 971, '更正（来源与 20 元档结论）'], [972, 974, '称呼：真名→叫苏苏侠'], [778, 976, '改口：踩肩膀→当巨人'], [973, 975, '三守恒：定律→自查边界']]
for (const [a, b, label] of pairs) {
  const pa = by.get(a), pb = by.get(b)
  const rel = []
  if (pb && Array.isArray(pb.supersedes) && pb.supersedes.map(Number).includes(a)) rel.push(b + '.supersedes→' + a)
  if (pa && Number(pa.supersededBy) === b) rel.push(a + '.supersededBy→' + b)
  if (pb && Array.isArray(pb.corrects) && pb.corrects.map(Number).includes(a)) rel.push(b + '.corrects→' + a)
  if (pb && Array.isArray(pb.qualifies) && pb.qualifies.map(Number).includes(a)) rel.push(b + '.qualifies→' + a)
  if (pa && Number(pa.partialStaleBy) === b) rel.push(a + '.partialStaleBy→' + b)
  // 关系边也要算（972→974 的 qualifies 边 12-27 就落了，卡字段上没写）
  for (const e of edges) {
    if (Number(e.a) === a && Number(e.b) === b && /^(qualifies|supersede|corrects|next|rel)$/.test(String(e.type || ''))) rel.push('edge:' + e.type + ' ' + a + '→' + b)
  }
  chain.push({ pair: a + '→' + b, label, exists: !!pa && !!pb, relation: rel, linked: rel.length > 0 })
}
const report = { at: new Date().toISOString(), needsReview: nr.length, plan: { clear: clear.length, keep: keep.length, manual: manual.length }, clear, keep, manual, chain }
if (JSONOUT) console.log(JSON.stringify(report))
else {
  console.log('T-P1-06 修复 dry-run（只读，不 apply）· 待复核 ' + nr.length + ' 张：建议清 ' + clear.length + ' / 保留 ' + keep.length + ' / 待人工 ' + manual.length)
  for (const x of clear) console.log('  [清] #' + x.id + ' ' + x.title + '（' + x.reason + '）')
  for (const x of keep) console.log('  [留] #' + x.id + ' ' + x.title + '（' + x.reason + '）')
  for (const x of manual) console.log('  [看] #' + x.id + ' ' + x.title + '（' + x.reason + '）')
  for (const c of chain) console.log('  链 ' + c.pair + ' ' + c.label + '：' + (c.linked ? '已连 ' + c.relation.join(',') : '未落关系'))
}
process.exit(0)
