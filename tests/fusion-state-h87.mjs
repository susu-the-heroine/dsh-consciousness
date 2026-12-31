/**
 * H87 · C2_STATE=shadow 接线测试（零 LLM/零 live 写/不接默认注入）
 * off 逐字不变；shadow 只在 tools 挂 state/verify 审计字段、inject 只写 audit；
 * on 写死为 off（不注入）；不改 log/parts/prompt/排序；H86 state/verify 仍绿。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { TEST_HOME, tempRoot, childEnv } from './helpers/test-isolation.mjs'
import { stateMode, stateShadowAudit, evidenceFromCards, STATE_ON_SUPPORTED, STATE_SWITCH } from '../lib/state-shadow.js'
import { auditState } from '../lib/read-verify.js'
import { buildPersonState } from '../lib/person-state.js'

const HERE = dirname(fileURLToPath(import.meta.url)); const ROOT = resolve(HERE, '..')
const SELF = join(HERE, 'helpers', 'h87-child.mjs')
const norm = (s) => String(s || '').replace(/logId=[^；\s]+/g, 'logId=<id>').replace(/（[^）]{0,10}前）/g, '（<t>前）')

function runChild(kind) {
  const root = tempRoot('state-h87-' + kind)
  const r = spawnSync(process.execPath, ['--no-warnings', SELF], {
    env: childEnv({ home: TEST_HOME, root, extra: { H87_CASE: kind, C2_NO_EMBED: '1', C2_FUSE_MINPTS: '10' } }),
    encoding: 'utf8', timeout: 120000, windowsHide: true,
  })
  const line = String(r.stdout || '').split(/\r?\n/).filter((x) => x.startsWith('__H87__')).pop()
  assert.ok(line, 'child 无输出：' + String(r.stderr || '').slice(-800))
  return JSON.parse(line.slice(7))
}

test('H87-1 开关：默认 off；shadow 才审计；on 写死不注入（等同 off）；无 event/deep/LLM/写', () => {
  assert.equal(STATE_SWITCH, 'C2_STATE'); assert.equal(STATE_ON_SUPPORTED, false)
  assert.equal(stateMode({}), ''); assert.equal(stateMode({ C2_STATE: 'off' }), '')
  assert.equal(stateMode({ C2_STATE: 'shadow' }), 'shadow'); assert.equal(stateMode({ C2_STATE: 'SHADOW' }), 'shadow')
  assert.equal(stateMode({ C2_STATE: 'on' }), '', 'on 写死不注入/不审计（等同 off）')
  assert.equal(stateMode({ C2_STATE: '1' }), ''); assert.equal(stateMode({ C2_STATE: 'true' }), '')
  const base = join(ROOT, 'lib')
  const ss = readFileSync(join(base, 'state-shadow.js'), 'utf8')
  const ps = readFileSync(join(base, 'person-state.js'), 'utf8')
  const rv = readFileSync(join(base, 'read-verify.js'), 'utf8')
  const imports = (ss + '\n' + ps + '\n' + rv).split('\n').filter((l) => /^\s*import\s/.test(l)).join('\n')
  assert.doesNotMatch(imports, /event-cards|deep-evidence|deep-context|from '\.\/tools|from '\.\/inject/)
  assert.match(ss, /from '\.\/person-state\.js'/); assert.match(ss, /from '\.\/read-verify\.js'/)
  assert.doesNotMatch(ss + ps + rv, /node:fs|node:http|node:https|\bfetch\s*\(|axios|openai|anthropic|child_process|writeFile|appendFile/)
  // tools/inject 才引用 C2_STATE / state-shadow；H86 两 lib 不被 tools/inject 直接引用
  const tools = readFileSync(join(base, 'tools.js'), 'utf8'); const inject = readFileSync(join(base, 'inject.js'), 'utf8')
  assert.match(tools, /state-shadow/); assert.match(inject, /state-shadow/); assert.match(tools, /C2_STATE/); assert.match(inject, /stateMode/)
  assert.match(tools, /process\.env\.C2_STATE/); assert.match(inject, /stateMode\(\) === 'shadow'/)
  // 写死：无 state 注入块/无 parts.unshift state/无 log 拼接
  assert.doesNotMatch(tools, /statePrefix|stateBlock|_stateBlock|parts\.unshift\([^)]*state/i)
  assert.doesNotMatch(inject, /parts\.unshift\([^)]*state|stateBlock|_stateBlock/i)
})

test('H87-2 tools：off/on 无 state/verify、log 不变；shadow 只挂审计字段（log 逐字不变）', () => {
  const o = runChild('tools'); const m = o.modes
  assert.equal(m.off.state, null); assert.equal(m.off.verify, null)
  assert.equal(m.on.state, null, 'on 写死不注入/不审计'); assert.equal(m.on.verify, null)
  assert.equal(m.offAgain.state, null); assert.equal(m.offAgain.verify, null)
  assert.equal(norm(m.shadow.log), norm(m.off.log), 'shadow 不得改 log（除 logId）')
  assert.equal(norm(m.on.log), norm(m.off.log), 'on 不得改 log')
  assert.equal(norm(m.offAgain.log), norm(m.off.log), 'off 重复一致')
  assert.doesNotMatch(m.shadow.log, /"state"|"verify"|关系口径|state-shadow/)
  assert.ok(m.shadow.state && m.shadow.verify, 'shadow 挂 state/verify 审计字段')
  assert.equal(m.shadow.state.mode, 'shadow'); assert.equal(m.shadow.state.injected, false); assert.equal(m.shadow.state.on_supported, false)
  assert.equal(m.shadow.verify.mode, 'shadow'); assert.equal(m.shadow.verify.answer_checked, false); assert.equal(m.shadow.verify.verdict, null)
  assert.equal(m.shadow.state.claims.length, 2); assert.equal(m.shadow.state.conflicts.length, 1)
  assert.equal(m.shadow.state.source_ids.length, 2)
  const kinds = m.shadow.state.claims.map((c) => c.kind).sort(); assert.deepEqual(kinds, ['event', 'relative'])
  assert.equal(m.shadow.state.audit.verdict, 'ok'); assert.equal(m.shadow.verify.flags.length, 0)
  assert.equal(m.shadow.verify.checks.find((c) => c.name === 'conflict_two_sided').status, 'pass')
  assert.equal(m.shadow.verify.checks.find((c) => c.name === 'conflict_not_current').status, 'pass')
  assert.equal(m.shadow.state.conflicts[0].summary.includes('just under a year'), true)
  assert.equal(o.auditShadowCount, 0, 'tools 不写 audit 日志（只挂字段）')
})

test('H87-3 inject：off=shadow=on 输出逐字一致；shadow 只写 state-shadow 审计（state/verify 字段），不拼任何文本', () => {
  const o = runChild('inject'); const m = o.modes
  assert.equal(m.off.out, m.shadow.out, 'shadow 不得改 parts/prompt（逐字一致）')
  assert.equal(m.shadow.out, m.on.out, 'on 不得改 parts/prompt')
  assert.equal(m.off.out, m.offAgain.out)
  assert.equal(m.off.audit, null); assert.equal(m.on.audit, null); assert.equal(m.offAgain.audit, null)
  assert.ok(m.shadow.audit && m.shadow.audit.state && m.shadow.audit.verify, 'shadow 审计带 state/verify')
  assert.equal(m.shadow.audit.state.mode, 'shadow'); assert.equal(m.shadow.audit.state.injected, false)
  assert.equal(m.shadow.audit.verify.answer_checked, false); assert.equal(m.shadow.audit.verify.verdict, null)
  assert.equal(m.shadow.audit.state.claims.length, 2); assert.equal(m.shadow.audit.state.conflicts.length, 1)
  assert.equal(o.auditShadowCount, 1, '仅 shadow 写 1 条 state-shadow 审计')
  assert.doesNotMatch(m.shadow.out, /state-shadow|"state"|"verify"|关系口径/)
})

test('H87-4 state 审计（无答案）：两说/视图/来源/日期/旧新；tamper 能抓到；不冒充答案判定', () => {
  const cards = [
    { id: 1, speaker: 'John', text: 'John: I just signed with a new team!', born: Date.parse('2023-05-21T12:00:00+08:00'), addedAt: Date.parse('2023-05-21T12:00:00+08:00') },
    { id: 2, speaker: 'John', text: "John: I've been playing professionally for just under a year now.", born: Date.parse('2023-12-06T12:00:00+08:00'), addedAt: Date.parse('2023-12-06T12:00:00+08:00') },
  ]
  const ev = evidenceFromCards(cards); assert.equal(ev.length, 2); assert.ok(ev[0].born > 0)
  const sa = stateShadowAudit({ query: 'When did John start playing professionally?', cards })
  assert.equal(sa.mode, 'shadow'); assert.equal(sa.injected, false); assert.equal(sa.on_supported, false)
  assert.equal(sa.state.claims.length, 2); assert.equal(sa.state.conflicts.length, 1)
  assert.equal(sa.state.audit.verdict, 'ok'); assert.equal(sa.state.audit.flags.length, 0)
  assert.equal(sa.verify.answer_checked, false); assert.equal(sa.verify.verdict, null)
  const names = sa.verify.checks.map((c) => c.name)
  for (const n of ['views_disjoint', 'source_refs', 'conflict_two_sided', 'conflict_not_current', 'date_semantics', 'old_new_pairs']) assert.ok(names.includes(n), '缺检查 ' + n)
  for (const key of ['subject', 'predicate', 'date_question', 'claims', 'conflicts', 'views', 'source_ids', 'audit']) assert.ok(key in sa.state, 'state 审计缺 ' + key)
  // 篡改：把 conflict claim 塞进 current → audit 应 fail（不是答案判定）
  const tampered = JSON.parse(JSON.stringify(buildPersonState({ question: 'When did John start playing professionally?', evidence: ev })))
  tampered.claims[0].status = 'current'; tampered.views.current = [tampered.claims[0]]
  const bad = auditState(tampered)
  assert.equal(bad.verdict, 'warn'); assert.ok(bad.flags.some((f) => /conflict_not_current|views_disjoint|conflict_two_sided/.test(f)))
  assert.equal(bad.answer_checked, false)
  // 普通问句/无 claims 不报错；verify 仍只做 state 审计
  const plain = stateShadowAudit({ query: '今天天气怎么样？', cards: cards.slice(0, 1) })
  assert.equal(plain.state.claims.length, 0); assert.equal(plain.verify.answer_checked, false); assert.equal(plain.verify.verdict, null)
  assert.equal(plain.state.audit.verdict, 'ok')
  // 默认/边界：stateShadowAudit 是纯函数；不带 C2_STATE 状态
  assert.equal(typeof stateShadowAudit, 'function'); assert.equal(stateMode({ C2_STATE: 'on' }), '')
})

test('H87-5 门禁/边界：H86 仍绿、默认路径未变、不碰 40 题/H58/80 题；guard 计数说明', () => {
  const h86 = readFileSync(join(ROOT, 'docs', '状态读证-H86-20261229.md'), 'utf8')
  assert.match(h86, /H55 `incorrect`/); assert.match(h86, /H83 `correct`/); assert.match(h86, /H57 负控/)
  const tools = readFileSync(join(ROOT, 'lib', 'tools.js'), 'utf8'); const inject = readFileSync(join(ROOT, 'lib', 'inject.js'), 'utf8')
  // 默认路径：无 C2_STATE 时分支不进；不新增默认审计/注入
  assert.match(tools, /if \(process\.env\.C2_STATE\)/); assert.match(inject, /if \(stateMode\(\) === 'shadow'\)/)
  assert.doesNotMatch(tools + inject, /C2_STATE\s*\?\?|C2_STATE\s*\|\||default.*C2_STATE/)
  // 不接 40 题/H58/H50/80 题：H87 代码不引用评测产物
  const ss = readFileSync(join(ROOT, 'lib', 'state-shadow.js'), 'utf8')
  assert.doesNotMatch(ss, /H50|H58|H80|X089|answer_text|reader|judge|locomo/i)
  assert.match(ss, /answer_checked: false/)
})
