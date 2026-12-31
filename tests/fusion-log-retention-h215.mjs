/** H215（R-P0-06）：侧车日志 7–14 天时长轮转——过期行删、新行留、没时间戳的保留；按天节流。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { HOME } from '../lib/paths.js'
import { pruneSidecarLogs, pruneOncePerDay } from '../lib/log-retention.js'

const NOW = Date.UTC(2026, 11, 30, 0, 0, 0)
const DAY = 86400000
const line = (t, k, x = '') => JSON.stringify({ t, k, x })
const write = (p, rows) => { mkdirSync(join(p, '..'), { recursive: true }); writeFileSync(p, rows.join('\n') + '\n', 'utf8') }
const dsh = join(HOME, '.dsh')

test('H215：超 14 天的删掉、14 天内留着、没时间戳/坏行不误删；按海日志也轮到', () => {
  const audit = join(dsh, 'consciousness-audit.log')
  write(audit, [line(NOW - 20 * DAY, 'old'), line(NOW - 2 * DAY, 'new'), 'not-json-line', JSON.stringify({ k: 'no-ts' })])
  const searchRot = join(dsh, 'consciousness-search-log.jsonl.1')
  write(searchRot, [line(NOW - 30 * DAY, 's-old'), line(NOW - 1 * DAY, 's-new')])
  const alpha = join(dsh, 'consciousness', 'seas', 'alpha', 'inject.log')
  write(alpha, [line(NOW - 15 * DAY, 'a-old'), line(NOW - 3 * DAY, 'a-new')])
  const r = pruneSidecarLogs({ home: HOME, days: 14, now: NOW })
  assert.equal(r.days, 14)
  assert.ok(r.removed >= 3, '过期行没删够：' + JSON.stringify(r))
  const a = readFileSync(audit, 'utf8')
  assert.ok(!a.includes('"old"'), '过期 audit 行还在')
  assert.ok(a.includes('"new"'), '新 audit 行被删')
  assert.ok(a.includes('not-json-line'), '坏行被误删')
  assert.ok(a.includes('no-ts'), '没时间戳的行被误删')
  const s = readFileSync(searchRot, 'utf8')
  assert.ok(!s.includes('s-old') && s.includes('s-new'), '轮转文件 .1 没轮到')
  const al = readFileSync(alpha, 'utf8')
  assert.ok(!al.includes('a-old') && al.includes('a-new'), '按海 inject.log 没轮到')
})

test('H215：days 夹在 7–14；按天节流第二次跳过', () => {
  const f = join(dsh, 'consciousness-inject.log')
  write(f, [line(NOW - 8 * DAY, '8d'), line(NOW - 6 * DAY, '6d')])
  const r = pruneSidecarLogs({ home: HOME, days: 1, now: NOW })
  assert.equal(r.days, 7, 'days 下限应是 7')
  const t = readFileSync(f, 'utf8')
  assert.ok(!t.includes('"8d"') && t.includes('"6d"'), '7 天口径不对')
  const p1 = pruneOncePerDay({ home: HOME, days: 14, now: NOW })
  assert.ok(!p1.skipped, '第一次不该跳过')
  const p2 = pruneOncePerDay({ home: HOME, days: 14, now: NOW + 3600000 })
  assert.equal(p2.skipped, true, '当天第二次应跳过')
})
