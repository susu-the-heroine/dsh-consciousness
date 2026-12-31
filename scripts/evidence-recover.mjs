#!/usr/bin/env node
/**
 * 老卡证据回挂（保守）：只从 raw 的 who=user 行里找；只补没有 evidenceRef 的活跃卡。
 *   node scripts/evidence-recover.mjs --sea main            # dry-run
 *   node scripts/evidence-recover.mjs --sea main --apply --yes
 * 规则：精确命中优先；否则卡正文/标题/evidence 的 ≥20 字连续片段出现在 user 原话里。
 * 绝不挂 who=memory 的二次转写；写前备份、锁内复核、原子写。
 */
import { copyFileSync, readFileSync, readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { readSea, writeSea, lockSea, unlockSea, seaDir } from '../lib/store-js.js'
import { isAutomatedMessage } from '../lib/autoextract.js'

const arg = (name, dft = '') => {
  const i = process.argv.indexOf(name)
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : dft
}
const has = (x) => process.argv.includes(x)
const sea = arg('--sea', 'main')
const APPLY = has('--apply')
const YES = has('--yes')
const INCLUDE_PARTIAL = has('--include-partial')

const hasEv = (p) => !!(p.evidenceRef && p.evidenceRef.file)
  || (Array.isArray(p.evidenceRefs) && p.evidenceRefs.some((x) => x && x.file))
const norm = (s) => String(s || '').replace(/\s+/g, '')

function indexUserRaw(dataDir) {
  const rawDir = join(dataDir, 'raw')
  if (!existsSync(rawDir)) return { exact: new Map(), rows: [] }
  const files = readdirSync(rawDir).filter((f) => /\.jsonl$/.test(f)).sort()
  const exact = new Map()
  const rows = []
  for (const f of files) {
    let ln = 0
    for (const line of readFileSync(join(rawDir, f), 'utf8').split(/\r?\n/)) {
      ln++
      if (!line.trim()) continue
      let j
      try { j = JSON.parse(line) } catch { continue }
      if (j.who !== 'user') continue
      const t = String(j.text || j.content || '').trim()
      if (t.length < 8) continue
      // 2026-12-26：dry-run 撞到过假命中——raw 里 who=user 的一行其实是宿主塞进来的
      // 「Current working directory / system-reminder / 规则列表」，会把规矩卡全匹配到它。
      // 自动消息和带宿主上下文标记的行一律不当作他的原话证据。
      if (isAutomatedMessage(t)) continue
      if (/Current working directory|working-directory|system-reminder|goal_round|The available skill catalog|Time sampled|Available skills/i.test(t)) continue
      const r = { file: f, line: ln, at: Number(j.at) || 0, text: t, n: norm(t) }
      rows.push(r)
      if (!exact.has(r.n)) exact.set(r.n, r)
    }
  }
  return { exact, rows }
}

function plan(data, idx) {
  const alive = (data.points || []).filter((p) => p && !p.dead && !p.archived)
  const targets = []
  for (const p of alive) {
    if (hasEv(p)) continue
    const cands = [p.evidence, p.text, p.title].map((x) => String(x || '').trim()).filter((x) => x.length >= 8)
    let hit = null
    let mode = ''
    for (const c of cands) {
      const r = idx.exact.get(norm(c))
      if (r) { hit = r; mode = 'exact'; break }
    }
    if (!hit) {
      let best = null
      for (const c of cands) {
        const cn = norm(c)
        if (cn.length < 20) continue
        for (const r of idx.rows) {
          if (r.n.includes(cn) && (!best || cn.length > best.len)) best = { ...r, len: cn.length }
        }
      }
      // 不反向匹配「卡里含一小段 raw」——卡本身可能抄了规则表/系统提醒，会把整张卡挂到假原话上。
      if (best) { hit = best; mode = 'partial' }
    }
    if (hit) targets.push({ p, hit, mode })
  }
  targets.sort((a, b) => (Number(b.p.imp) || 0) - (Number(a.p.imp) || 0) || Number(a.p.id) - Number(b.p.id))
  return targets
}

function apply(data, targets) {
  const byId = new Map((data.points || []).map((p) => [Number(p.id), p]))
  let n = 0
  for (const t of targets) {
    const p = byId.get(Number(t.p.id))
    if (!p || hasEv(p)) continue
    p.evidenceRef = {
      file: t.hit.file,
      line: t.hit.line,
      at: t.hit.at,
      quote: String(t.hit.text).slice(0, 400),
      role: 'primary',
    }
    p.evidenceSource = 'user'
    p.evidenceRecoveredAt = Date.now()
    p.evidenceRecoveredBy = 'raw-user-match-' + t.mode
    n++
  }
  return n
}

const data0 = readSea(sea)
if (!data0) { console.error('读不到海：' + sea); process.exit(2) }
const idx = indexUserRaw(seaDir(sea))
const targets = plan(data0, idx)
console.log(JSON.stringify({
  mode: APPLY ? 'apply' : 'dry-run', sea,
  userRawRows: idx.rows.length,
  targets: targets.length,
  exact: targets.filter((t) => t.mode === 'exact').length,
  partial: targets.filter((t) => t.mode === 'partial').length,
  highImp: targets.filter((t) => Number(t.p.imp) >= 0.7).length,
  sample: targets.slice(0, 8).map((t) => ({
    id: t.p.id, imp: t.p.imp, mode: t.mode,
    title: String(t.p.title || '').slice(0, 30),
    file: t.hit.file, line: t.hit.line,
    raw: String(t.hit.text || '').slice(0, 80),
  })),
}, null, 1))
if (!APPLY) process.exit(0)
if (!YES) { console.error('要真写必须带 --apply --yes'); process.exit(2) }

const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const backup = join(seaDir(sea), 'data.json.evidence-' + stamp + '.bak')
copyFileSync(join(seaDir(sea), 'data.json'), backup)
const lock = lockSea(sea)
try {
  const data = readSea(sea)
  if (!data) throw new Error('锁内读不到海')
  // 保守默认：只写精确命中；长片段命中要显式 --include-partial 才写。
  const planned = plan(data, idx).filter((t) => t.mode === 'exact' || INCLUDE_PARTIAL)
  const n = apply(data, planned)
  const w = writeSea(sea, data, lock)
  if (!w || !w.ok) throw new Error('writeSea 失败：' + ((w && w.err) || ''))
  const alive = (data.points || []).filter((p) => p && !p.dead && !p.archived)
  console.log(JSON.stringify({
    ok: true, backup, recovered: n,
    withEvidenceAfter: alive.filter(hasEv).length,
    highImpNoEvidenceAfter: alive.filter((p) => !hasEv(p) && Number(p.imp) >= 0.7).length,
  }, null, 2))
} catch (e) {
  try { unlockSea(lock) } catch {}
  console.error('证据回挂失败：' + (e && e.message ? e.message : e))
  process.exit(1)
}
