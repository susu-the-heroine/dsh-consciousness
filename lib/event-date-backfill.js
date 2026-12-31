/**
 * H175（C16d）· 事件日候选回填（默认干跑；--apply 才写；写前备份、原子替换、幂等）。
 * 只给 alive 卡挂 `eventDateHint`（不写 eventDate 定论、不覆盖 born、不改正文）；已有 hint 的跳过。
 */
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { eventDateOfCard } from './event-date.js'

const p2 = (n) => String(n).padStart(2, '0')
const dayOf = (ms) => { if (!ms) return ''; const d = new Date(Number(ms)); return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) }
const daysBetween = (a, b) => { try { return Math.round((Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / 86400000) } catch { return null } }

export function backfillEventDates({ root, sea = 'main', dryRun = true, now = Date.now() } = {}) {
  const R = resolve(root); const S = String(sea || 'main')
  const file = join(R, 'seas', S, 'data.json')
  if (!existsSync(file)) throw new Error('data.json not found: ' + file)
  // H180（独立审查 P2-07）：--apply 先拿 data.json.lock（与 store-js 的 lockSea 同路径），拿不到就拒绝；
  // 读后写前比对 mtime（粗 CAS），变了就放弃；写完 fsync 再 rename；finally 释放锁。
  let lockFd = null
  const lockFile = file + '.lock'
  let mtime0 = 0
  try {
    if (!dryRun) {
      for (let i = 0; i < 30; i++) {
        try { lockFd = openSync(lockFile, 'wx'); break } catch (e) {
          if (e && e.code !== 'EEXIST') throw e
          try { const st = statSync(lockFile); if (Date.now() - st.mtimeMs > 30000) { unlinkSync(lockFile); continue } } catch {}
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100)
        }
      }
      if (lockFd == null) throw new Error('data.json 正被写（锁占用：' + lockFile + '），拒绝 --apply；请等写结束/停写窗口再跑')
      writeFileSync(lockFd, JSON.stringify({ pid: process.pid, at: Date.now(), who: 'event-date-backfill' }))
      mtime0 = statSync(file).mtimeMs
    }
  const data = JSON.parse(readFileSync(file, 'utf8'))
  const pts = Array.isArray(data.points) ? data.points : []
  const out = { root: R, sea: S, dryRun: !!dryRun, cards: pts.length, alive: 0, already: 0, eligible: 0, skippedNoDate: 0, byKind: {}, drift: { same: 0, diff1: 0, diff2to7: 0, gt7: 0 }, samples: [], backup: null }
  const updates = []
  for (const p of pts) {
    if (!p || p.dead) continue
    out.alive++
    if (p.eventDateHint && p.eventDateHint.date) { out.already++; continue }
    const c = eventDateOfCard(p, { now })
    if (!c || !c.date) { out.skippedNoDate++; continue }
    if (c.scheduled) { out.skippedScheduled = (out.skippedScheduled || 0) + 1; continue }
    if (c.suspicious) { out.skippedSuspicious = (out.skippedSuspicious || 0) + 1; continue }
    out.eligible++
    out.byKind[c.kind] = (out.byKind[c.kind] || 0) + 1
    const bornDay = dayOf(p.born)
    if (bornDay) {
      const dd = daysBetween(c.date, bornDay)
      if (dd === 0) out.drift.same++; else if (Math.abs(dd) === 1) out.drift.diff1++; else if (Math.abs(dd) <= 7) out.drift.diff2to7++; else out.drift.gt7++
    }
    if (out.samples.length < 8) out.samples.push({ id: Number(p.id), bornDay, date: c.date, kind: c.kind, raw: c.raw, conf: c.confidence })
    updates.push({ p, c })
  }
  if (!dryRun && updates.length) {
    // 粗 CAS：读完后若 data.json 被别的写者动过（mtime 变），放弃并让重跑；避免覆盖并发写。
    try { if (statSync(file).mtimeMs !== mtime0) throw new Error('data.json 在回填期间被改写（mtime 变化），已放弃写入；请重跑') } catch (e) { if (String(e && e.message).includes('mtime')) throw e }
    const bakDir = join(R, 'backups', S); mkdirSync(bakDir, { recursive: true })
    out.backup = join(bakDir, 'event-date-backfill-' + now + '.json')
    writeFileSync(out.backup, JSON.stringify(data), 'utf8')
    for (const { p, c } of updates) p.eventDateHint = { date: c.date, kind: c.kind, raw: c.raw, confidence: c.confidence, at: now }
    const tmp = file + '.tmp-' + process.pid
    const fd = openSync(tmp, 'w'); writeFileSync(fd, JSON.stringify(data, null, 1), 'utf8'); try { fsyncSync(fd) } catch {} closeSync(fd)
    renameSync(tmp, file)
  }
  out.written = dryRun ? 0 : updates.length
  return out
  } finally {
    if (lockFd != null) { try { closeSync(lockFd) } catch {}; try { unlinkSync(lockFile) } catch {} }
  }
}
