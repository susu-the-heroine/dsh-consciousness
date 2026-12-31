/** H239（R-P0-06 尾）：慢查询日志也去明文 q——新行写 qh+qLen；C2_LOG_RAW=1 才留原文。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { noteSlow, slowPath, readSlow } from '../lib/slowlog.js'
import { qHash } from '../lib/log-min.js'

test('H239：慢查询日志默认只存 qh+qLen；raw 模式才留原文', () => {
  process.env.C2_SLOW_MS = '1'
  delete process.env.C2_LOG_RAW
  const q = '慢查询明文测试-紫薯团子'
  noteSlow({ ms: 200, sea: 'main', q })
  const f = slowPath()
  assert.ok(existsSync(f), '慢查询日志没落盘')
  const row = JSON.parse(readFileSync(f, 'utf8').trim().split(/\r?\n/).pop())
  assert.equal(row.q, undefined, '默认还存明文 q：' + JSON.stringify(row))
  assert.equal(row.qh, qHash(q))
  assert.equal(row.qLen, [...q].length)
  let rep = ''
  try { rep = JSON.stringify(readSlow(10)) } catch {}
  assert.ok(!rep.includes(q), '慢查询报表还带明文 q')
  // raw 模式：排障时才留原文
  process.env.C2_LOG_RAW = '1'
  noteSlow({ ms: 240, sea: 'main', q: q + '-raw' })
  const last = JSON.parse(readFileSync(f, 'utf8').trim().split(/\r?\n/).pop())
  assert.equal(last.q, q + '-raw')
  delete process.env.C2_LOG_RAW
})
