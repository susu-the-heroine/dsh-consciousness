import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { TEST_HOME, tempRoot, childEnv } from './helpers/test-isolation.mjs'

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..')

function runChild() {
  const root = tempRoot('answer-v2-h108')
  const r = spawnSync(process.execPath, ['--no-warnings', join(REPO, 'tests', 'helpers', 'h108-child.mjs')], {
    env: childEnv({ home: TEST_HOME, root, extra: { C2_NO_EMBED: '1', C2_FUSE_MINPTS: '10' } }),
    encoding: 'utf8', timeout: 120000, windowsHide: true,
  })
  const line = String(r.stdout || '').split(/\r?\n/).filter((x) => x.startsWith('__H108__')).pop()
  assert.ok(line, 'child 无输出：' + String(r.stderr || '').slice(-900))
  return JSON.parse(line.slice(8))
}

test('H108 答案层 v2 真实工具路径：off 零改动 / shadow 只审计 / on 才前置 / 日期台账', () => {
  const o = runChild()
  const norm = (s) => String(s || '').replace(/logId=[^；\s]+/g, 'logId=X')
  // off：无 answer_v2、log 无台账/证据；传 probes 也不生效
  assert.equal(o.off.answer_v2, null, '默认 off 不应返回 answer_v2')
  assert.doesNotMatch(o.off.log, /【事实台账|\[E#/)
  assert.equal(norm(o.offNoProbes.log), norm(o.off.log), 'off 时传 probes 不得改动 log（除 logId）')
  // shadow：log 逐字不变；审计里能看到第二跳选到 Scout 句
  assert.equal(norm(o.shadow.log), norm(o.off.log), 'shadow 只审计：log 必须逐字不变（除 logId）')
  assert.equal(o.shadow.answer_v2.mode, 'shadow')
  assert.ok(o.shadow.answer_v2.blocks >= 1)
  assert.ok((o.shadow.answer_v2.picked || []).some((p) => /Scout/.test(p.text)), 'shadow 审计应见 Scout 句')
  // on：证据块前置进 log（含 Scout），且 answer_v2.mode=on
  assert.equal(o.on.answer_v2.mode, 'on')
  assert.match(o.on.log, /\[E#\d+\][^\n]*Scout/, 'on 才把证据块（含 Scout）前置进 log')
  assert.notEqual(o.on.log, o.off.log)
  // 日期题：台账前缀 + 签约日
  assert.equal(o.onDate.answer_v2.ledger, true)
  assert.match(o.onDate.log, /^【事实台账｜日期槽位】/)
  assert.match(o.onDate.log, /2023-05-21/)
  // 不传 probes：不抛；日期题仍出台账
  assert.equal(o.onNoProbes.answer_v2.mode, 'on')
  assert.match(o.onNoProbes.log, /^【事实台账｜日期槽位】/)
  assert.ok(o.onNoProbes.answer_v2.terms === 0 || o.onNoProbes.answer_v2.terms >= 0)
  // H118：shadow 审计落盘（工具路径）；只存 32 字片段；off 不写
  assert.ok(Array.isArray(o.audit) && o.audit.length >= 1, 'shadow 应写 answer-v2-shadow 审计')
  assert.ok(o.audit.every((a) => a.src === 'tool' && a.mode === 'shadow'))
  assert.ok(o.audit.some((a) => a.picked && a.picked.some((p) => /Scout/.test(p.text))), '审计应见 Scout 片段')
  assert.ok(o.audit.every((a) => a.picked.every((p) => typeof p.text === 'string' && p.text.length <= 32)))
})
