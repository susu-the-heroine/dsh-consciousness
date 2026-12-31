import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { childEnv, TEST_HOME } from './helpers/test-isolation.mjs'

/**
 * guard 入口：把独立验收脚本 tests/sleep-consolidate.mjs 挂进 fusion 全量 guard。
 * 真正的断言在 tests/sleep-consolidate.mjs；这里只负责在隔离 HOME 下跑它并转发结果。
 */
const WORK = fileURLToPath(new URL('..', import.meta.url))
const SCRIPT = fileURLToPath(new URL('./sleep-consolidate.mjs', import.meta.url))

test('sleep-consolidate E6（合成 1k）：指标 + 旧句 0 改动 + 幂等/回滚 + 按海独立', () => {
  const r = spawnSync(process.execPath, [SCRIPT], {
    cwd: WORK,
    env: childEnv({ home: TEST_HOME }),
    encoding: 'utf8',
    timeout: 240000,
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
  })
  assert.equal(r.status, 0, 'sleep-consolidate 子进程失败：\n' + String(r.stdout || '').slice(-2500) + '\n' + String(r.stderr || '').slice(-2500))
  assert.match(String(r.stdout || ''), /PASS 休眠巩固 E6/)
  assert.match(String(r.stdout || ''), /"recall":0\.98|"recall":0\.9|"recall":1/)
})
