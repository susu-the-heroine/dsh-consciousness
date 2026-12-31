/** H272（R-P1-19）：子会话不写主海 raw/不触发自动写；跨代共享自动提取去重；skip 有原因（ineligible/subsession）。 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isSubSessionMessage } from '../lib/session-origin.js'

const REPO = dirname(dirname(fileURLToPath(import.meta.url)))
const src = readFileSync(join(REPO, 'lib', 'inject.js'), 'utf8')
test('H272：子会话判定；注入有子会话闸、跨代共享去重、skip 原因', () => {
  assert.equal(isSubSessionMessage({ source: { kind: 'user', origin: 'subagent' } }), true)
  assert.equal(isSubSessionMessage({ source: { kind: 'user', delegationDepth: 2 } }), true)
  assert.equal(isSubSessionMessage({ source: { kind: 'user' } }, { DSH_DELEGATION_DEPTH: '1' }), true)
  assert.equal(isSubSessionMessage({ source: { kind: 'user', origin: 'web' } }, {}), false)
  assert.equal(isSubSessionMessage(null, {}), false)
  // 注入层接线：子会话闸在 raw 之前、skip 审计、跨代共享 map
  assert.match(src, /isSubSessionMessage\(msg\)/, '没接子会话闸')
  assert.ok(src.indexOf('isSubSessionMessage(msg)') < src.indexOf('appendRaw(seaOfSid, \'user\''), '子会话闸应在写 raw 之前')
  assert.match(src, /inbox-skip-subsession/, '子会话跳过没留审计')
  assert.match(src, /__dshAutoExtractSeen/, '自动提取去重没跨代共享')
  assert.match(src, /auto-extract-skip[\s\S]{0,120}ineligible/, '不可提取没留 skip 原因')
})
