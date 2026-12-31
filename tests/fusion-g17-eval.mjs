#!/usr/bin/env node
/**
 * G17 端到端回归：跑内部 118 题评测，锁住本轮修好的线。
 * - 无答案 ≥7/8（本轮 8/8）、时态 8/8、归档回声 2/2、旧值无标记泄漏 0；
 * - 承诺/边界/证据/冲突旧卡 全绿；总通过 ≥110/118（本轮 115）。
 * 评测自身在临时 HOME + 临时 root 跑；本测试只读结果 JSON，不写 live。
 * 用法：node --test tests/fusion-g17-eval.mjs
 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const REPO = join(HERE, '..')
const RUN = join(REPO, 'experiments', 'memory-eval', 'run.mjs')
const OUT = join(REPO, 'experiments', 'memory-eval', 'results', 'g17-eval-test.json')

test('G17 端到端：118 题 ≥110/118；无答案≥7/8、时态8/8、归档回声2/2、旧值无标记0、承诺/边界/证据/冲突全绿', () => {
  const r = spawnSync(process.execPath, ['--no-warnings', RUN, '--tag=g17-eval-test'], {
    cwd: REPO, encoding: 'utf8', timeout: 180000, windowsHide: true, maxBuffer: 16 * 1024 * 1024,
  })
  assert.ok(existsSync(OUT), '评测没产出结果：' + String(r.stderr || r.stdout || '').slice(-800))
  const j = JSON.parse(readFileSync(OUT, 'utf8'))
  const s = j.summary
  const cat = s.categories
  assert.ok(s.total === 118, '题数应为 118，实际 ' + s.total)
  assert.ok(s.passed >= 110, `总通过应 ≥110/118，实际 ${s.passed}/118；失败=${JSON.stringify(Object.values(cat).flatMap((c) => c.failures))}`)
  assert.ok(cat.no_answer.passed >= 7, `无答案应 ≥7/8，实际 ${cat.no_answer.passed}/8（${cat.no_answer.failures}）`)
  assert.equal(cat.no_answer.failures.length, 0, '本轮无答案目标 8/8，不应回退：' + cat.no_answer.failures)
  assert.equal(cat.time_tense.passed, 8, '时态 8/8 不许掉：' + cat.time_tense.failures)
  assert.equal(cat.archive_restore.passed, 8, '归档/恢复 8/8（含回声 2/2）：' + cat.archive_restore.failures)
  assert.equal(cat.evidence.passed, 8, '原话/证据 8/8：' + cat.evidence.failures)
  assert.equal(cat.promise.passed, 8, '承诺 8/8：' + cat.promise.failures)
  assert.equal(cat.boundary_taboo.passed, 8, '边界/禁区 8/8：' + cat.boundary_taboo.failures)
  assert.equal(cat.conflict_old.passed, 8, '冲突/旧卡 8/8：' + cat.conflict_old.failures)
  assert.equal(cat.injection_assembly.passed, 10, '注入组装 10/10：' + cat.injection_assembly.failures)
  assert.equal(cat.sea_isolation.passed, 8, '每海隔离 8/8：' + cat.sea_isolation.failures)
  assert.equal(cat.blank_sea.passed, 8, '白板海 8/8：' + cat.blank_sea.failures)
  // 旧值纪律：任何 oldGuarded 判据失败 = 旧值无标记/旧在新前，必须 0
  const oldBad = []
  for (const q of j.questions) for (const c of q.checks || []) if (String(c.name).startsWith('oldGuarded:') && !c.ok) oldBad.push(q.id + ':' + c.name)
  assert.deepEqual(oldBad, [], '旧值无标记/旧在新前 必须 0：' + oldBad.join(' '))
  // 归档回声：AR01/AR02 不仅通过，还要真的带“沉下去了”
  for (const id of ['AR01', 'AR02']) {
    const q = j.questions.find((x) => x.id === id)
    assert.ok(q && q.pass, `归档回声 ${id} 应过`)
    assert.match(String(q.actual.log), /沉下去了/, `${id} 应带归档回声`)
  }
  // 注入：禁区在 B01/B04 必须出现
  for (const id of ['B01', 'B04']) {
    const q = j.questions.find((x) => x.id === id)
    assert.ok(q && q.pass, `禁区常驻 ${id} 应过`)
  }
  // 时态专项（G16）未被本轮的“答前总闸/幽灵旁路”误伤
  assert.ok(cat.time_tense.passed === 8, 'G16 时态 8/8 保持')
})
