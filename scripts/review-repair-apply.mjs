#!/usr/bin/env node
// T-P1-06 单条修复 apply（默认只预览；--apply --signoff "<人>" 才落盘；先备份、写后回读校验）
// 目前只支持「清 needsReview」：把钉住的规则/禁区卡上误挂的待复核清掉（如 #12）。
// 也支持「补关系边」：--link 778:976[:qualifies]（新卡 b 限定/接替旧卡 a；默认 qualifies）。
// 用法：
//   node scripts/review-repair-apply.mjs --clear 12                 # 预览
//   node scripts/review-repair-apply.mjs --clear 12 --apply --signoff "苏苏侠"
//   node scripts/review-repair-apply.mjs --clear 12 --home <临时HOME> --apply --signoff "test"   # 沙箱/副本演练
//   node scripts/review-repair-apply.mjs --link 778:976:qualifies --link 973:975:qualifies --apply --signoff "苏苏侠"
import { existsSync, readFileSync, writeFileSync, copyFileSync, renameSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

const argv = process.argv.slice(2)
const flag = (n) => { const i = argv.indexOf('--' + n); return i >= 0 ? (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true) : null }
const HOME = resolve(String(flag('home') || process.env.HOME || homedir()))
const APPLY = argv.includes('--apply')
const SIGN = String(flag('signoff') || '').trim()
const CLEAR = String(flag('clear') || '').split(',').map((s) => Number(s.trim())).filter((n) => Number.isFinite(n) && n > 0)
const LINKS = argv.reduce((arr, cur, i) => { if (cur === '--link' && argv[i + 1]) arr.push(String(argv[i + 1])); return arr }, []).map((s) => {
  const [a, b, type = 'qualifies'] = s.split(':')
  return { a: Number(a), b: Number(b), type: String(type || 'qualifies') }
}).filter((x) => Number.isFinite(x.a) && x.a > 0 && Number.isFinite(x.b) && x.b > 0 && /^(qualifies|supersede|corrects)$/.test(x.type))
const dataPath = join(HOME, '.dsh', 'consciousness', 'seas', 'main', 'data.json')
const stamp = () => { const d = new Date(); const z = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}` }

if (!CLEAR.length && !LINKS.length) { console.error('用法：--clear <id[,id...]> 或 --link a:b[:qualifies|supersede|corrects] [--apply --signoff "<人>"] [--home <dir>]'); process.exit(2) }
if (APPLY && !SIGN) { console.error('拒绝：--apply 必须带 --signoff "<签字人>"'); process.exit(2) }
if (!existsSync(dataPath)) { console.error('读不到 ' + dataPath); process.exit(1) }
// H365：活上安全写——和插件共用 store-js 写锁，拿不到锁整批不执行；写后仍回读校验/失败回滚。
let _lock = null
if (APPLY) {
  try {
    const S = await import('../lib/store-js.js')
    _lock = S.lockSea('main')
    if (!_lock || _lock.ok === false) { console.error('拿不到写锁（别的写入在进行），整批不执行'); process.exit(1) }
    process.on('exit', () => { try { S.unlockSea(_lock) } catch {} })
  } catch (e) { console.error('加锁失败，整批不执行：' + String((e && e.message) || e)); process.exit(1) }
}
const data = JSON.parse(readFileSync(dataPath, 'utf8').replace(/^\uFEFF/, ''))
const pts = data.points || []
const by = new Map(pts.map((p) => [Number(p && p.id), p]))
const plan = []
for (const id of CLEAR) {
  const p = by.get(id)
  if (!p) { plan.push({ id, ok: false, why: '不存在' }); continue }
  if (p.dead || p.archived) { plan.push({ id, ok: false, why: '已删/已归档' }); continue }
  if (!p.needsReview) { plan.push({ id, ok: false, why: '本来就没有待复核' }); continue }
  plan.push({ id, ok: true, title: String(p.title || '').slice(0, 30), kind: String(p.kind || ''), why: String((p.needsReview && p.needsReview.why) || p.reviewWhy || '').slice(0, 50) })
}
const edges = Array.isArray(data.edges) ? data.edges : (data.edges = [])
const linkPlan = []
for (const l of LINKS) {
  const pa = by.get(l.a), pb = by.get(l.b)
  if (!pa || !pb) { linkPlan.push({ ...l, ok: false, why: '端点不存在' }); continue }
  if (pa.dead || pa.archived || pb.dead || pb.archived) { linkPlan.push({ ...l, ok: false, why: '端点已删/已归档' }); continue }
  const ex = edges.find((e) => Number(e.a) === l.a && Number(e.b) === l.b && String(e.type) === l.type)
  linkPlan.push({ ...l, ok: true, exists: !!ex, titleA: String(pa.title || '').slice(0, 24), titleB: String(pb.title || '').slice(0, 24) })
}
const bad = [...plan.filter((x) => !x.ok), ...linkPlan.filter((x) => !x.ok)]
console.log(`review-repair-apply ${APPLY ? 'APPLY' : 'DRY-RUN'} · ${dataPath}`)
for (const x of plan) console.log(`  ${x.ok ? '清' : '跳过'} #${x.id} ${x.ok ? x.title + '（' + x.kind + '）' : x.why}`)
for (const x of linkPlan) console.log(`  ${x.ok ? (x.exists ? '已有' : '连') : '跳过'} ${x.a}→${x.b}:${x.type}${x.ok ? '（' + x.titleA + ' → ' + x.titleB + '）' : ' ' + x.why}`)
if (bad.length) { console.error('有不可清的项，整批不执行'); process.exit(1) }
if (!APPLY) { console.log('（预览，不落盘；加 --apply --signoff "<签字人>" 才执行）'); process.exit(0) }

const raw = readFileSync(dataPath, 'utf8')
const bak = dataPath + '.bak-review-' + stamp()
copyFileSync(dataPath, bak)
for (const x of plan) {
  const p = by.get(x.id)
  delete p.needsReview
  delete p.reviewWhy
  delete p.needsReviewWhy
  delete p.doubtWhy
  delete p.needsReviewAt
  p.reviewRepairedAt = new Date().toISOString()
  p.reviewRepairedBy = SIGN
}
let addedEdges = 0
for (const l of linkPlan) {
  if (l.exists) continue
  edges.push({ a: l.a, b: l.b, w: 0.8, type: l.type, origin: 'repair-20261230' })
  addedEdges++
}
const tmp = dataPath + '.tmp-apply-' + process.pid
writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8')
renameSync(tmp, dataPath)
// 回读校验：文件能 parse、总条数不变、目标卡无 needsReview；失败则用备份硬回滚
let ok = false, err = ''
try {
  const chk = JSON.parse(readFileSync(dataPath, 'utf8').replace(/^\uFEFF/, ''))
  const cby = new Map((chk.points || []).map((p) => [Number(p && p.id), p]))
  const cedges = chk.edges || []
  const edgesOk = linkPlan.every((l) => cedges.some((e) => Number(e.a) === l.a && Number(e.b) === l.b && String(e.type) === l.type))
  ok = chk.points.length === pts.length && plan.every((x) => cby.get(x.id) && !cby.get(x.id).needsReview) && edgesOk
  if (chk.points.length !== pts.length) err = '总条数变了'
  if (!ok) err = err || '目标卡仍有 needsReview'
  if (!edgesOk) err = err || '关系边没落上'
} catch (e) { err = String((e && e.message) || e) }
if (!ok) {
  copyFileSync(bak, dataPath)
  console.error('校验失败，已用备份回滚：' + err)
  process.exit(1)
}
console.log(`已落盘；备份 → ${bak}；回读校验通过：${plan.length} 张清掉 needsReview、补 ${addedEdges} 条关系边，总条数 ${pts.length} 不变。`)
