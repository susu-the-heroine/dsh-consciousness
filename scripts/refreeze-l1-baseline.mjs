#!/usr/bin/env node
// L1 基线重冻工具（默认只预览；必须 --apply --signoff <人> 才落盘）
// 依据 experiments/l1-guard/baselines.json 的规矩：更新基线必须人工签字并保留旧文件，不能为了让门禁变绿而改数。
// 用法：
//   node scripts/refreeze-l1-baseline.mjs                       # 预览两套
//   node scripts/refreeze-l1-baseline.mjs --only real100         # 只预览 real100
//   node scripts/refreeze-l1-baseline.mjs --apply --signoff "苏苏侠" --only real100
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..')
const args = process.argv.slice(2)
const has = (f) => args.includes(f)
const opt = (f, d = '') => { const i = args.indexOf(f); return i >= 0 && i + 1 < args.length ? args[i + 1] : d }
const APPLY = has('--apply')
const SIGN = opt('--signoff', '').trim()
const ONLY = opt('--only', '').trim()
const SNAP_DIR = path.join(ROOT, 'experiments', 'l1-guard', 'snapshots')
const BASE_JSON = path.join(ROOT, 'experiments', 'l1-guard', 'baselines.json')
const STAMP_NOW = (() => { const d = new Date(); const z = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}` })()
const realQPath = path.join(ROOT, 'experiments', 'graph-retrieval-eval', 'sandbox', 'hard32-current', 'real-regress-queries.json')
const hardQPath = path.join(ROOT, 'experiments', 'memory-bench', 'hard', 'hard32.json')

const sha256 = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')
const readJsonl = (p) => fs.readFileSync(p, 'utf8').split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l))
const jline = (rows) => rows.map((r) => JSON.stringify(r)).join('\n') + '\n'
const stamp = () => { const d = new Date(); const z = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}` }
const lat = (ms) => { const a = ms.slice().sort((x, y) => x - y); const q = (p) => a.length ? a[Math.min(a.length - 1, Math.max(0, Math.ceil(a.length * p) - 1))] : 0; return { p50: q(0.5), p95: q(0.95), max: a.length ? a[a.length - 1] : 0 } }
const apCount = (rows) => { const o = {}; for (const r of rows) { const k = r.ap || ''; o[k] = (o[k] || 0) + 1 } return o }

if (APPLY && !SIGN) { console.error('拒绝：--apply 必须带 --signoff "<签字人>"（基线更新要人工签字）'); process.exit(2) }
const baselines = JSON.parse(fs.readFileSync(BASE_JSON, 'utf8'))
const plan = []

function buildReal100() {
  const snap = JSON.parse(fs.readFileSync(path.join(SNAP_DIR, 'real100-last.json'), 'utf8'))
  const qs = JSON.parse(fs.readFileSync(realQPath, 'utf8'))
  const cur = new Map((snap.rows || []).map((r) => [r.id, r]))
  const rows = qs.map((q) => {
    const r = cur.get(q.id) || {}
    return {
      id: q.id, kind: q.kind || q.category || '', q: q.q || q.question || '', target: q.target || q.target_cards || [],
      tier: q.tier || 'high', limit: q.limit || 10, ok: r.ok === true, err: '', ap: r.ap || '', apWhy: r.ap || '',
      conf: q.conf || 'low', logId: '', ms: Number(r.ms) || 0, displayIds: r.displayIds || [],
    }
  })
  return { rows, meta: { n: rows.length, baselineAllOk: rows.every((r) => r.ok), baselineEmptyCount: rows.filter((r) => !r.displayIds.length).length, baselineLatencyMs: lat(rows.map((r) => r.ms)), baselineAp: apCount(rows) } }
}

function buildHard32() {
  const snap = JSON.parse(fs.readFileSync(path.join(SNAP_DIR, 'hard32-last.json'), 'utf8'))
  const qs = JSON.parse(fs.readFileSync(hardQPath, 'utf8'))
  const cur = new Map((snap.rows || []).map((r) => [r.id, r]))
  const rows = qs.map((q) => {
    const r = cur.get(q.id) || {}
    return {
      id: q.id, kind: q.category || '', q: q.question || '', target: q.target_cards || [], tier: 'high', limit: 10,
      ok: r.ok === true, err: '', ap: r.ap || '', apWhy: r.ap || '', conf: 'low', logId: '', ms: Number(r.ms) || 0, displayIds: r.displayIds || [],
    }
  })
  // 指标取 snapshot 的 metrics（由 l1-guard 用同一套 computeHard32 算出；rows 里没带 best）
  const m = snap.metrics || {}
  const srows = snap.rows || []
  const bestOf = (r) => Number(r.best) || 0
  const hit = (n) => srows.filter((r) => bestOf(r) > 0 && bestOf(r) <= n).length
  const qWithTargets = Number(m.qWithTargets ?? 28)
  const targets = Number(m.targets ?? qs.reduce((s, q) => s + (q.target_cards || []).length, 0))
  const covered = Number(m.covered ?? srows.reduce((s, r) => s + (r.targetHits || []).length, 0))
  return {
    rows,
    meta: {
      qWithTargets, targets, hit1: Number(m.hit1 ?? hit(1)), hit2: Number(m.hit2 ?? hit(2)), hit3: Number(m.hit3 ?? hit(3)),
      hit6: Number(m.hit6 ?? hit(6)), hit10: Number(m.hit10 ?? hit(10)), coverage: covered,
      miss: Number(m.miss ?? Math.max(0, qWithTargets - hit(10))), ap: m.ap || apCount(rows),
    },
  }
}

for (const which of ['real100', 'hard32']) {
  if (ONLY && ONLY !== which) continue
  const b = baselines[which]
  if (!b || !b.baseline) { console.error('缺少基线配置：' + which); process.exit(2) }
  const built = which === 'real100' ? buildReal100() : buildHard32()
  const basePath = path.join(ROOT, b.baseline)
  const newSha = crypto.createHash('sha256').update(jline(built.rows)).digest('hex')
  const altPath = which === 'real100' && b.altBaseline ? path.join(ROOT, b.altBaseline) : null
  plan.push({ which, b, built, basePath, altPath, newSha, oldSha: sha256(basePath), oldAltSha: altPath && fs.existsSync(altPath) ? sha256(altPath) : null })
}

for (const p of plan) {
  console.log(`\n[${p.which}] ${path.relative(ROOT, p.basePath)}`)
  console.log(`  旧 sha256 ${p.oldSha.slice(0, 16)}…  →  新 sha256 ${p.newSha.slice(0, 16)}…`)
  if (p.altPath) console.log(`  alt: ${path.relative(ROOT, p.altPath)}（旧 ${String(p.oldAltSha || '').slice(0, 16)}… → 同步 p0；旧 alt 留 .old-*）`)
  if (p.which === 'real100') console.log(`  n=${p.built.meta.n} ok=${p.built.meta.baselineAllOk} empty=${p.built.meta.baselineEmptyCount} lat=${JSON.stringify(p.built.meta.baselineLatencyMs)} ap=${JSON.stringify(p.built.meta.baselineAp)}`)
  else console.log(`  hit1=${p.built.meta.hit1} hit2=${p.built.meta.hit2} hit3=${p.built.meta.hit3} hit6=${p.built.meta.hit6} hit10=${p.built.meta.hit10} coverage=${p.built.meta.coverage}/${p.built.meta.targets} ap=${JSON.stringify(p.built.meta.ap)}`)
  if (!APPLY) { console.log('  （预览，不落盘；加 --apply --signoff "<签字人>" 才执行）'); continue }
  if (p.which === 'hard32' && p.built.meta.hit1 == null) { console.error('  缺 hard32.metrics，请先跑 node scripts/l1-guard.mjs --with-hard32 生成快照'); process.exit(2) }
  const oldPath = p.basePath + '.old-' + STAMP_NOW
  fs.copyFileSync(p.basePath, oldPath)
  fs.writeFileSync(p.basePath, jline(p.built.rows), 'utf8')
  console.log(`  已保留旧基线 → ${path.relative(ROOT, oldPath)}`)
  if (p.altPath) {
    if (fs.existsSync(p.altPath)) fs.copyFileSync(p.altPath, p.altPath + '.old-' + STAMP_NOW)
    fs.copyFileSync(p.basePath, p.altPath)
    console.log(`  alt 已同步（旧 alt 保留 → ${path.relative(ROOT, p.altPath)}.old-${STAMP_NOW}）`)
  }
}

if (!APPLY) { console.log('\n预览结束：baselines.json 未改，基线文件未动。'); process.exit(0) }
for (const p of plan) {
  const b = p.b
  b.baselineSha256 = p.newSha
  if (p.which === 'real100') {
    Object.assign(b, p.built.meta)
    b.expectedDisplayMatch = p.built.meta.n
    b.maxUnexplainedDisplayDiffs = Number(b.maxUnexplainedDisplayDiffs ?? 5)
    b.altBaselineSha256 = p.newSha
    b.altBaselineNote = '2026-12-30 重冻时与 p0 同步（旧 alt 已留 .old-*）；旧 p0/on 两版 display 原本一致'
    b.note = `无金标、单用户、稳定性回归不是正确率；与 ${path.basename(p.basePath)} 逐条 displayIds 比对；>5 条未解释差异阻断，1–5 条告警；空结果/ok 变 false 阻断。重冻 2026-12-30，签字：${SIGN}（旧基线已留 .old-*）`
  } else {
    Object.assign(b, p.built.meta)
    b.note = `hard32 是自建调参集/开发集，不是确认集；hit@1/2/3/6/10 与 target coverage 均不允许低于基线；任一基线命中题变丢阻断；ap 里 hold/ask 被改成 direct 阻断；display 变化只要求逐条解释。重冻 2026-12-30，签字：${SIGN}（旧基线已留 .old-*）`
  }
}
baselines.frozenAt = '2026-12-30'
baselines['refrozenAt'] = new Date().toISOString()
baselines['refrozenBy'] = SIGN
fs.writeFileSync(BASE_JSON, JSON.stringify(baselines, null, 2) + '\n', 'utf8')
console.log(`\n已落盘：baselines.json 更新（签字：${SIGN}）。旧基线文件以 .old-* 保留；下次 l1-guard 应在此基线上跑。`)
