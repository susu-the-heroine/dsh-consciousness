#!/usr/bin/env node
/** raw 隔离口径：自动消息不算原话；sidecar 只索引，不改 raw。 */
import assert from 'node:assert/strict'
import { rawTrustOf } from '../lib/raw-trust.js'
import { planQuarantine, isQuarantined } from '../lib/raw-quarantine.js'

assert.equal(rawTrustOf({ who: 'user', text: '我回来了' }), 'user')
assert.equal(rawTrustOf({ who: 'user', text: '<goal_round>Round: 1/2</goal_round>' }), 'auto')
assert.equal(rawTrustOf({ who: 'memory', text: '回写' }), 'other')
assert.equal(rawTrustOf(null), 'missing')

const files = [{
  file: '2026-12-26.jsonl',
  rows: [
    { line: 1, who: 'user', auto: false, clean: true },
    { line: 2, who: 'me', auto: false, clean: false },
    { line: 3, who: 'user', auto: true, clean: false },
    { line: 4, who: 'user', auto: false, clean: true },
  ],
}]
const idx = planQuarantine(files)
assert.equal(idx.totals.userRows, 3)
assert.equal(idx.totals.autoUserRows, 1)
assert.equal(idx.totals.cleanUserRows, 2)
assert.equal(isQuarantined(idx, '2026-12-26.jsonl', 3), true)
assert.equal(isQuarantined(idx, '2026-12-26.jsonl', 1), false)
assert.equal(idx.files['2026-12-26.jsonl'].autoUser.includes(3), true)
console.log('PASS raw 隔离：自动行判 auto、非 user 判 other；sidecar 索引 3 user/1 auto/2 clean，不改 raw')
