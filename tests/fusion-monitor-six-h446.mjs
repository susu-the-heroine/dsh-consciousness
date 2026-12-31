/** H446（R-P2-03）：监控六问字段进快照；整条 search/inject/write p95 分开记；阈值告警可触发。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { noteOp, opP95, monitorSix, recordSnapshot, readSnapshots, alertsFor } from '../lib/monitor.js'

test('H446：六问字段进快照；vload/search/inject/write p95 分开；阈值能触发', () => {
  mkdirSync(join(homedir(), '.dsh'), { recursive: true })
  noteOp('search', 300)
  noteOp('inject', 260)
  noteOp('write', 900)
  assert.equal(opP95('search'), 300)
  assert.equal(opP95('inject'), 260)
  assert.equal(opP95('write'), 900)
  const health = { coverage: 0.99, stale_rate: 0, queued: 0, p95_ms: 50, garbage_ratio: 0.3, fallback_rate: 0.6, model: 'm1', dim: 8, total: 3, bytes: 100 }
  const six = monitorSix(health)
  for (const k of ['search_p95', 'inject_p95', 'write_p95', 'rss_mb', 'garbage_ratio', 'backup_dir_bytes', 'fallback_rate', 'embed_src', 'vload_p95']) {
    assert.ok(k in six, '缺六问字段 ' + k)
  }
  assert.equal(six.vload_p95, 50, 'vload_p95 没单列')
  const r = recordSnapshot('main', health)
  assert.equal(r.added, true)
  const snap = readSnapshots('main', 1).pop()
  assert.equal(snap.search_p95, 300)
  assert.equal(snap.inject_p95, 260)
  assert.equal(snap.write_p95, 900)
  assert.equal(snap.vload_p95, 50)
  assert.equal(snap.garbage_ratio, 0.3)
  assert.equal(snap.fallback_rate, 0.6)
  assert.equal(snap.embed_src, 'm1:8')
  const al = alertsFor('main').map((x) => x.code)
  for (const code of ['search-slow', 'inject-slow', 'write-slow', 'garbage-high', 'fallback-high']) {
    assert.ok(al.includes(code), '没触发告警 ' + code + '：' + al.join(','))
  }
})
