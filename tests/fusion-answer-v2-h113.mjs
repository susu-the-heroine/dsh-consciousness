import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { TEST_HOME, tempRoot, childEnv } from './helpers/test-isolation.mjs'

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..')

function runChild() {
  const root = tempRoot('answer-v2-h113-inject')
  const r = spawnSync(process.execPath, ['--no-warnings', join(REPO, 'tests', 'helpers', 'h113-child.mjs')], {
    env: childEnv({ home: TEST_HOME, root, extra: { C2_NO_EMBED: '1', C2_FUSE_MINPTS: '10' } }),
    encoding: 'utf8', timeout: 120000, windowsHide: true,
  })
  const line = String(r.stdout || '').split(/\r?\n/).filter((x) => x.startsWith('__H113__')).pop()
  assert.ok(line, 'child 无输出：' + String(r.stderr || '').slice(-900))
  return JSON.parse(line.slice(8))
}

test('H113 inject 自动注入：off 零改动 / shadow 不改上下文 / on 才出台账（仅日期题）', () => {
  const o = runChild()
  assert.doesNotMatch(o.offDate, /【事实台账/)
  assert.equal(o.shadowDate, o.offDate, 'shadow 不得改注入上下文')
  assert.match(o.onDate, /【事实台账｜日期槽位】/, 'on 且日期题才注入台账')
  assert.match(o.onDate, /2023-05-21/)
  assert.match(o.onDate, /优先明确事件\/签约\/开始\/结束日期/)
  assert.doesNotMatch(o.onDate, /\[E#/, 'inject 无 probes：不做第二跳证据块')
  assert.equal(o.onNon, o.offNon, '非日期题 on 也不改上下文')
  // H118：shadow 审计落盘（inject 路径）；只存 32 字片段，不存整句
  assert.ok(Array.isArray(o.audit) && o.audit.length >= 1, 'shadow 应写 answer-v2-shadow 审计')
  assert.ok(o.audit.every((a) => a.src === 'inject' && a.mode === 'shadow'))
  const d = o.audit.find((a) => a.ledger === true)
  assert.ok(d, '日期题 shadow 审计 ledger=true')
  assert.equal(d.dateQ, true, '审计标 dateQ')
  assert.ok(Array.isArray(d.picked), 'ledgerOnly 审计 picked 为数组（无第二跳可为空）')
  assert.ok(d.picked.every((p) => typeof p.text === 'string' && p.text.length <= 32), '审计只存 32 字片段')
})
