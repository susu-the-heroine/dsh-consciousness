// H175（C16d 回填）：默认干跑不写；apply 备份+原子写+幂等；已有 hint/无日期跳过；不覆盖 born/eventDate。
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
const { backfillEventDates } = await import('../lib/event-date-backfill.js')
const root = mkdtempSync(join(tmpdir(), 'h175-backfill-'))
const seaDir = join(root, 'seas', 'main'); mkdirSync(seaDir, { recursive: true })
const T = Date.UTC(2026, 11, 28, 4, 0, 0)
const data = { points: [
  { id: 1, title: '签约', text: '2026-12-10 签了工作室合同。', kind: 'fact', born: T },
  { id: 2, title: '今天', text: '今天跑了三公里。', kind: 'fact', born: T },
  { id: 3, title: '没日期', text: '普通的一段话。', kind: 'fact', born: T },
  { id: 4, title: '已有', text: '2026-12-09 已有 hint。', kind: 'fact', born: T, eventDateHint: { date: '2026-12-09', kind: 'explicit', confidence: 0.85 } },
  { id: 5, title: '死卡', text: '2026-12-08 死的。', kind: 'fact', born: T, dead: true },
  { id: 6, title: '明天路演', text: '明天去路演。', kind: 'fact', born: T },
  { id: 7, title: '生日', text: '他生日是 2008-12-25。', kind: 'fact', born: T },
] }
const file = join(seaDir, 'data.json'); writeFileSync(file, JSON.stringify(data, null, 1), 'utf8')
test('H175 干跑不写；apply 备份+写入；二次 apply 幂等', () => {
  const d1 = backfillEventDates({ root, sea: 'main', dryRun: true, now: T })
  assert.equal(d1.eligible, 2); assert.equal(d1.already, 1); assert.equal(d1.skippedNoDate, 1); assert.equal(d1.skippedScheduled, 1, '明天路演是计划，不回填'); assert.equal(d1.skippedSuspicious, 1, '生日不回填')
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).points.find((p) => p.id === 1).eventDateHint, undefined, '干跑不写')
  const a1 = backfillEventDates({ root, sea: 'main', dryRun: false, now: T })
  assert.equal(a1.written, 2); assert.ok(existsSync(a1.backup), '写前备份')
  const d = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(d.points.find((p) => p.id === 1).eventDateHint.date, '2026-12-10')
  assert.equal(d.points.find((p) => p.id === 1).eventDateHint.kind, 'explicit')
  assert.equal(d.points.find((p) => p.id === 2).eventDateHint.date, '2026-12-28', '相对日锚 born')
  assert.equal(d.points.find((p) => p.id === 1).eventDate, undefined, '不写 eventDate 定论')
  assert.equal(d.points.find((p) => p.id === 1).born, T, 'born 不动')
  assert.equal(d.points.find((p) => p.id === 4).eventDateHint.date, '2026-12-09', '已有 hint 不改')
  assert.equal(d.points.find((p) => p.id === 5).eventDateHint, undefined, '死卡不管')
  assert.equal(d.points.find((p) => p.id === 6).eventDateHint, undefined, '计划日不回填')
  assert.equal(d.points.find((p) => p.id === 7).eventDateHint, undefined, '生日不回填')
  const a2 = backfillEventDates({ root, sea: 'main', dryRun: false, now: T })
  assert.equal(a2.eligible, 0); assert.equal(a2.written, 0); assert.equal(a2.backup, null, '幂等：无需再写/备份')
})
test('H180 写锁：持锁时拒绝 --apply；正常 apply 后锁已释放', () => {
  const lockFile = file + '.lock'
  writeFileSync(lockFile, JSON.stringify({ pid: 99999, at: Date.now() }), 'utf8')
  assert.throws(() => backfillEventDates({ root, sea: 'main', dryRun: false, now: T }), /锁占用|正被写/, '持锁应拒绝')
  unlinkSync(lockFile)
  const r = backfillEventDates({ root, sea: 'main', dryRun: false, now: T })
  assert.equal(r.written, 0, '已幂等（前面写过）')
  assert.equal(existsSync(lockFile), false, 'apply 结束释放锁')
})
