/** H397（T-P0-02）：C2_ANSWER_V2=on + C2_EVENT_DATE=on 时也落 event-date-ledger 审计（真海可观测）。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { addTool, searchTool } from '../lib/tools.js'
import { AUDIT_FILE } from '../lib/paths.js'

test('H397：ANSWER_V2=on 时 memory_search 仍落 event-date-ledger 审计', async () => {
  process.env.C2_ANSWER_V2 = 'on'
  process.env.C2_EVENT_DATE = 'on'
  try {
    const r = await addTool.execute({ title: '签约日', text: '2026-11-03 苏苏侠签约了。', kind: 'fact', born: '2026-11-03', imp: 0.8 }, {})
    assert.equal(r.ok, true, r.log)
    const s = await searchTool.execute({ query: '苏苏侠什么时候签约的？' }, {})
    assert.equal(s.ok, true, s.log)
    assert.ok(existsSync(AUDIT_FILE), 'audit 文件不在：' + AUDIT_FILE)
    const rows = readFileSync(AUDIT_FILE, 'utf8').trim().split(/\r?\n/).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
    const hit = rows.find((x) => x.k === 'event-date-ledger' && x.src === 'tool')
    assert.ok(hit, 'ANSWER_V2=on 时没有 event-date-ledger 审计行')
    assert.equal(hit.mode, 'on')
    assert.equal(typeof hit.dateQ, 'boolean')
  } finally {
    delete process.env.C2_ANSWER_V2
    delete process.env.C2_EVENT_DATE
  }
})
