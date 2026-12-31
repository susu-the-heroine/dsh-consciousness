#!/usr/bin/env node
/** 记忆用法标签：一条记忆该按什么用，别把摘要/情绪/旧话说成现在。 */
import assert from 'node:assert/strict'
import { usageOf, usageTag } from '../lib/usage.js'

const base = { kind: 'fact', category: ['事件'], confidence: 0.85, evidenceRef: null }
const tag = (x, o) => usageTag({ ...base, ...x }, o)

assert.equal(tag({ rule: true }), '〔规矩·必须守·旧记录〕')
assert.equal(tag({ kind: 'taboo' }), '〔规矩·必须守·旧记录〕')
assert.equal(tag({ rule: true, evidenceRef: { file: 'x.jsonl', line: 1 } }, { evidenceWho: 'user' }), '〔规矩·必须守〕')
assert.equal(tag({ supersededBy: 9 }), '〔旧说法·别当现在〕')
assert.equal(tag({ validUntil: 123 }), '〔旧说法·别当现在〕')
assert.equal(tag({ conflictWith: [{ id: 2 }] }), '〔有冲突·别当定论〕')
assert.equal(tag({ kind: 'promise', promiseStatus: 'open', open: true }), '〔约定·还没兑现〕')
assert.equal(tag({ kind: 'promise', promiseStatus: 'done', open: false }), '〔约定·已兑现〕')
assert.equal(tag({ kind: 'promise', promiseStatus: 'forget', open: false }), '〔约定·已作罢〕')
assert.equal(tag({ open: true }), '〔还没说清·只作线索〕')
assert.equal(tag({ open: true, gaps: [{ slot: 'time' }] }), '〔还没说清·可反问〕')
assert.equal(tag({ open: true, loop: { ask: true } }), '〔还没说清·可反问〕')
assert.equal(tag({ kind: 'setting' }), '〔设定·一直有效·旧记录〕')
assert.equal(tag({ kind: 'setting', evidenceRef: { file: 'x.jsonl', line: 1 } }, { evidenceWho: 'user' }), '〔设定·一直有效〕')
assert.equal(tag({ kind: 'feeling' }), '〔当时情绪·只作背景〕')
assert.equal(tag({ category: ['情绪'] }), '〔当时情绪·只作背景〕')
assert.equal(tag({ category: ['偏好'] }), '〔偏好·可参考〕')
assert.equal(tag({ factKey: 'he.weight' }), '〔定下的·摘要〕')
assert.equal(tag({ factKey: 'he.weight', evidenceRef: { file: 'x.jsonl', line: 1 } }, { evidenceWho: 'user' }), '〔定下的·有原话〕')
assert.equal(tag({ evidenceRef: { file: 'x.jsonl', line: 1 } }, { evidenceWho: 'user' }), '〔事实·有原话〕')
// 旧证据：有指针但 raw 行不是用户原话，绝不能打成「有原话」
assert.equal(tag({ evidenceRef: { file: 'x.jsonl', line: 1 } }), '〔摘要·旧证据·非原话〕')
assert.equal(tag({ evidenceRef: { file: 'x.jsonl', line: 1 } }, { evidenceWho: 'memory' }), '〔摘要·旧证据·非原话〕')
assert.equal(tag({ evidenceRef: { file: 'x.jsonl', line: 1 } }, { evidenceWho: 'missing' }), '〔摘要·旧证据·没读到〕')
assert.equal(tag({ factKey: 'he.weight', evidenceRef: { file: 'x.jsonl', line: 1 } }, { evidenceWho: 'memory' }), '〔定下的·旧证据·非原话〕')
assert.equal(tag({}), '〔摘要·未绑原话〕')
assert.equal(tag({ imp: 0.92, kind: 'fact', evidenceRef: null }), '〔摘要·未绑原话〕')
assert.equal(tag({ imp: 0.9, kind: 'setting', evidenceRef: { file: 'x.jsonl', line: 1 } }, { evidenceWho: 'user' }), '〔设定·一直有效〕')
assert.equal(tag({ confidence: 0.25 }), '〔摘要·未绑原话·存疑〕')
assert.equal(tag({ evidenceRef: { file: 'x.jsonl', line: 1 }, confidence: 0.4 }, { evidenceWho: 'user' }), '〔事实·有原话·存疑〕')

// 优先级：旧 > 冲突 > 规矩 > 约定……
assert.equal(tag({ rule: true, supersededBy: 3 }), '〔旧说法·别当现在〕')
assert.equal(tag({ kind: 'promise', conflictWith: [{ id: 1 }] }), '〔有冲突·别当定论〕')
assert.equal(tag({ kind: 'feeling', open: true }), '〔还没说清·只作线索〕')
assert.equal(tag({ needsReview: { fromId: 7, reason: 'doubt' } }), '〔摘要·未绑原话·待复核〕')
assert.equal(tag({ rule: true, needsReview: { fromId: 7, reason: 'doubt' } }), '〔规矩·必须守·旧记录·待复核〕')

console.log('PASS 用法标签：规矩/约定/旧说法/冲突/情绪/原话/摘要/存疑分得开')
