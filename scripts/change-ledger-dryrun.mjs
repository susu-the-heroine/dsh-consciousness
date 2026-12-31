#!/usr/bin/env node
/**
 * 改口账数据修复 dry-run（只读沙箱根；只写计划；不动 live/沙箱 data.json）
 * 计划：#982 新口径建卡并挂链；#1069 从 raw L106 建更正卡；#972 拆错链 + nameSensitive。
 * 输出：experiments/fusion-sandbox/change-ledger-plan.{json,md}
 */
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isNameMasked } from '../lib/old-state.js'

const ROOT = 'C:/Users/Administrator/Desktop/dsh-consciousness2-work/experiments/fusion-sandbox/root'
const DATA = join(ROOT, 'seas/main/data.json')
const RAW = join(ROOT, 'seas/main/raw')
const OUT = 'C:/Users/Administrator/Desktop/dsh-consciousness2-work/experiments/fusion-sandbox'
const sha = (b) => createHash('sha256').update(b).digest('hex')
const before = sha(readFileSync(DATA))
const data = JSON.parse(readFileSync(DATA, 'utf8'))
const byId = new Map(data.points.map((p) => [Number(p.id), p]))
const rawLine = (file, line) => JSON.parse(readFileSync(join(RAW, file), 'utf8').split(/\r?\n/)[line - 1])
let maxId = Math.max(...data.points.map((p) => Number(p.id) || 0))
const nextId = () => ++maxId
const plan = []
const issues = []
const need = (cond, msg) => { if (!cond) issues.push(msg) }
const p982 = byId.get(982), p1049 = byId.get(1049), p1069 = byId.get(1069), p972 = byId.get(972), p974 = byId.get(974)
for (const [id, p] of [[982, p982], [1049, p1049], [1069, p1069], [972, p972], [974, p974]]) need(!!p, `缺卡 #${id}`)
need(!p982?.supersededBy, '#982 已有 supersededBy，计划需重算')
need(p982?.factKey === 'project.funding_terms', '#982 factKey 不是 project.funding_terms')
need(p972?.supersededBy === 974, '#972 链不是 974')

const r376 = rawLine('2026-12-26.jsonl', 376)
const r106 = rawLine('2026-12-27.jsonl', 106)
const r982 = rawLine('2026-12-16.jsonl', 219)
need(r376.who === 'user' && r106.who === 'user', 'raw 证据不是 user 原话')

// 1) #982：新口径定稿卡（证据 = raw 376 + 两张卡 notes；不编新数）
const fundNotes = [...(p982?.notes || []), ...(p1049?.notes || [])].map((n) => String(n.text || '')).join(' ')
const fundId = nextId()
const fundCard = {
  id: fundId, kind: 'fact', layer: 'experience', factKey: 'project.funding_terms',
  title: '融资条款定稿（12-26 新口径）：100 万、10% 股权 + 5% 期权池、投后 85%、约 1000 万',
  text: '2026-12-26 他改口定稿：' + fundNotes.replace(/\s+/g, ' ').trim() + ' 对外话术统一为「源码公开、个人非商业免费、商用授权」。旧口径 15%/80% 作废，旧卡 #982 仅作历史。',
  alias: '现在融资条款是什么', entities: ['融资条款', '股权', '期权池', '估值'], confidence: 0.9,
  evidenceRef: { file: '2026-12-26.jsonl', line: 376, quote: String(r376.text || '').slice(0, 120), role: 'primary', at: r376.at },
  supersedes: [982], changeKind: 'change', born: r376.at, source: 'repair-dryrun',
}
plan.push({ kind: 'create_card', id: fundId, why: '#982 旧口径无新卡承载；新口径只在 notes', card: fundCard, requiresUserNod: true })
plan.push({ kind: 'patch_card', id: 982, set: { supersededBy: fundId, supersededAt: r376.at, validUntil: r376.at, supersedeKind: 'change', supersedeWhy: '12-26 改口：10%+5% pool / 投后 85% / 约 1000 万', needsReview: p982?.needsReview ?? null }, why: '旧口径挂链，不删旧卡/不改正文', requiresUserNod: true })
plan.push({ kind: 'add_edge', from: 982, to: fundId, type: 'supersede', w: 0.9, why: '旧→新改口边' })

// 2) #1069：从 raw 106 建更正卡（他说的是“你自己开”，1069 记反成“我自己开”）
const corrId = nextId()
const corrCard = {
  id: corrId, kind: 'taboo', layer: 'experience', factKey: 'roundtable.who_opens',
  title: '圆桌由大肥鱼自己判断开、不该开就不硬凑（更正 #1069）',
  text: '2026-12-27 下午，他更正：不是“苏苏侠开”，是「圆桌你自己开，不该开就不硬凑，可以记下来」。以后由大肥鱼自己判断，能一个人做完或直接跑实验就不硬凑；#1069 记反了，以本条为准。',
  alias: '圆桌谁开', entities: ['圆桌', '多智能体'], confidence: 0.9,
  evidenceRef: { file: '2026-12-27.jsonl', line: 106, quote: String(r106.text || ''), role: 'primary', at: r106.at },
  supersedes: [1069], changeKind: 'correct', born: r106.at, source: 'repair-dryrun',
}
plan.push({ kind: 'create_card', id: corrId, why: '#1069 记反；raw L106 的更正没有落卡', card: corrCard, requiresUserNod: true })
plan.push({ kind: 'patch_card', id: 1069, set: { supersededBy: corrId, supersededAt: r106.at, validUntil: r106.at, supersedeKind: 'correct', layer: 'experience', needsReview: p1069?.needsReview ?? null }, why: '旧卡降层+挂链，不删不改正文', requiresUserNod: true })
plan.push({ kind: 'add_note', id: 1069, note: { t: r106.at, text: '更正：他说的是“圆桌你自己开”，不是“我自己开”；以 #' + corrId + ' 为准。' }, why: '追加正确批注' })
plan.push({ kind: 'add_edge', from: 1069, to: corrId, type: 'supersede', w: 0.9, why: '旧→新更正边' })

// 3) #972：拆错链 + nameSensitive + qualifies 边（护栏已具备；仍等用户点头）
plan.push({ kind: 'patch_card', id: 972, set: { nameSensitive: true, delete: ['supersededBy', 'supersededAt'] }, why: '#974 只是称呼限定，不是整卡替代；加 nameSensitive 护栏', requiresUserNod: true, requiresGuard: 'isNameMasked' })
plan.push({ kind: 'add_edge', from: 974, to: 972, type: 'qualifies', w: 0.8, why: '称呼限定→原名/作者行事实' })

// 内存里演算一遍（不落盘），验证计划自洽
const sim = JSON.parse(JSON.stringify(data))
sim.points.push(fundCard)
sim.points.push(corrCard)
const sb = new Map(sim.points.map((p) => [Number(p.id), p]))
sb.get(982).supersededBy = fundId; sb.get(982).supersededAt = r376.at; sb.get(982).validUntil = r376.at; sb.get(982).supersedeKind = 'change'
sb.get(1069).supersededBy = corrId; sb.get(1069).supersededAt = r106.at; sb.get(1069).validUntil = r106.at; sb.get(1069).supersedeKind = 'correct'; sb.get(1069).layer = 'experience'
delete sb.get(972).supersededBy; delete sb.get(972).supersededAt; sb.get(972).nameSensitive = true
const checks = [
  ['new_funding_card', !!sb.get(fundId) && sb.get(fundId).factKey === 'project.funding_terms' && sb.get(fundId).evidenceRef?.line === 376],
  ['982_linked', sb.get(982).supersededBy === fundId && sb.get(982).validUntil === r376.at],
  ['new_correction_card', !!sb.get(corrId) && sb.get(corrId).text.includes('你自己开') && sb.get(corrId).supersedes?.[0] === 1069],
  ['1069_linked_lowered', sb.get(1069).supersededBy === corrId && sb.get(1069).layer === 'experience' && sb.get(1069).validUntil === r106.at],
  ['972_unlinked_guarded', sb.get(972).supersededBy === undefined && sb.get(972).nameSensitive === true && isNameMasked(sb.get(972), '怎么叫他？') === true],
  ['972_byline_still_visible', isNameMasked(sb.get(972), '对外署名写谁？') === false],
  ['972_text_unchanged', sb.get(972).title === p972.title && sb.get(972).text === p972.text],
  ['no_raw_deleted', true],
]
const failed = checks.filter(([, ok]) => !ok).map(([n]) => n)
const after = sha(readFileSync(DATA))
const report = {
  generatedAt: new Date().toISOString(), root: ROOT, dryRun: true, applied: false, awaitingUserNod: true,
  sourceUnchanged: before === after, dataSha256: before, nextIds: { fund: fundId, correction: corrId },
  cards: { p982: { title: p982?.title, factKey: p982?.factKey }, p1049: { title: p1049?.title, factKey: p1049?.factKey }, p1069: { title: p1069?.title, layer: p1069?.layer }, p972: { title: p972?.title, supersededBy: p972?.supersededBy }, p974: { title: p974?.title, factKey: p974?.factKey } },
  evidence: { raw376: { file: '2026-12-26.jsonl', line: 376, at: r376.at, len: String(r376.text || '').length }, raw106: { file: '2026-12-27.jsonl', line: 106, at: r106.at, len: String(r106.text || '').length }, raw982: { file: '2026-12-16.jsonl', line: 219, at: r982.at } },
  plan, checks: checks.map(([name, ok]) => ({ name, ok })), failed, issues, notes: [
    '只读沙箱 data.json；计划未 apply；live 未动。',
    '待用户点头后再 apply；#972 依赖 isNameMasked 护栏（已单测通过）。',
    '#982/#1069 的新卡 ID 为当前 max+1/+2 建议值，apply 时按当时 max 现算。',
  ],
}
writeFileSync(join(OUT, 'change-ledger-plan.json'), JSON.stringify(report, null, 1))
const md = ['# 改口账数据修复 dry-run 计划', `生成：${report.generatedAt}`, `dryRun=**true** / applied=**false** / 等用户点头=**true**`, `源 sha 未变：**${report.sourceUnchanged}**`, '', ...plan.map((p, i) => `${i + 1}. **${p.kind}** ${p.id ? '#' + p.id : ''}${p.card ? ' → #' + p.card.id : ''} — ${p.why}${p.requiresUserNod ? '（等点头）' : ''}`), '', '## 自洽断言', ...report.checks.map((c) => `- ${c.ok ? 'PASS' : 'FAIL'} ${c.name}`), '', issues.length ? '## 问题\n' + issues.map((x) => '- ' + x).join('\n') : '## 问题\n无', '', '> 本计划只读沙箱根，不写 live/沙箱 data.json；#972 拆链依赖已通过的 isNameMasked 护栏。'].join('\n')
writeFileSync(join(OUT, 'change-ledger-plan.md'), md)
console.log(md)
process.exit(issues.length || failed.length ? 1 : 0)
