#!/usr/bin/env node
import './helpers/test-isolation.mjs'
/**
 * 识海 · 证据绑定自检（P0）
 * ============================
 * 查三件事：
 *   1. inject 记下的会话原话指针，memory_add 能按同一个 sid 取到；
 *   2. 有原话指针时，新记忆的 evidenceRef 指向 raw 里的用户那句，摘要仍是记忆正文；
 *   3. 没有原话指针时，evidenceRef 保持 null，不能把记忆正文冒充成原话。
 */
import assert from 'node:assert/strict'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { buildPoint } from '../lib/writer-js.js'
import { rememberUserRawRef, userRawRefOf, clearUserRawRef } from '../lib/rawref.js'
import { appendRaw, readRaw, evidenceSourceOf } from '../lib/evidence.js'
import { SEAS_DIR } from '../lib/paths.js'

const now = Date.now()
const fakeRef = { file: '2026-12-26.jsonl', line: 7, quote: '他当时说的原话', at: now }

// 1. 会话级指针：只给这个 sid，别的 sid 取不到
rememberUserRawRef('sid-a', fakeRef, 'sea-a')
assert.deepEqual(userRawRefOf('sid-a'), { ...fakeRef, sea: 'sea-a', attribution: 'user' })
assert.equal(userRawRefOf('sid-b'), null)
assert.equal(userRawRefOf(''), null)
clearUserRawRef('sid-a')
assert.equal(userRawRefOf('sid-a'), null)
// 2026-12-26：evidenceSource 按 attribution 收口；只有本人原话才叫 user。
assert.equal(evidenceSourceOf({ attribution: 'self' }), 'user')
assert.equal(evidenceSourceOf({ attribution: 'user' }), 'user')
assert.equal(evidenceSourceOf({}), 'user')
assert.equal(evidenceSourceOf({ attribution: 'relay' }), 'relay')
assert.equal(evidenceSourceOf({ attribution: 'other-ai' }), 'other-ai')

// 2. 有指针：evidenceRef 指原话，evidence 仍是摘要
const linked = buildPoint({
  title: '证据测试',
  text: '这是模型写的摘要，不是原话。',
  evidenceRef: fakeRef,
  evidenceSource: 'user',
}, [], {})
assert.deepEqual(linked.evidenceRef, { file: fakeRef.file, line: fakeRef.line, quote: fakeRef.quote })
assert.equal(linked.evidenceSource, 'user')
assert.equal(linked.evidence, '这是模型写的摘要，不是原话。')

// 3. 没有指针：绝不给它安一个“原话”
const unlinked = buildPoint({ title: '没有原话', text: '只有记忆正文。' }, [], {})
assert.equal(unlinked.evidenceRef, null)
assert.equal(unlinked.evidenceSource, 'memory')

// 4. raw 落盘/读回/指针三件对得上（只在沙箱海，跑完删）
const sea = '__evidence_test_' + process.pid + '_' + Date.now()
const dir = join(SEAS_DIR, sea)
try {
  mkdirSync(join(dir, 'raw'), { recursive: true })
  const ref = appendRaw(sea, 'user', '今晚我有件事想说')
  assert.ok(ref && ref.file && ref.line === 1 && ref.at > 0, '原始话语没有落盘')
  const raw = readRaw(sea, ref)
  assert.equal(raw && raw.who, 'user')
  assert.equal(raw && raw.text, '今晚我有件事想说')
  rememberUserRawRef('sid-raw', ref, sea)
  const got = userRawRefOf('sid-raw')
  assert.equal(got.file, ref.file)
  assert.equal(got.line, 1)
  const p = buildPoint({ title: '原话绑定', text: '摘要一句', evidenceRef: got, evidenceSource: 'user' }, [], {})
  assert.equal(p.evidenceRef.file, ref.file)
  assert.equal(readRaw(sea, p.evidenceRef).text, '今晚我有件事想说')
  clearUserRawRef('sid-raw')
} finally {
  try { rmSync(dir, { recursive: true, force: true }) } catch {}
}

console.log('PASS 证据指针：有原话挂原话，没原话不冒充')
