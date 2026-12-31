#!/usr/bin/env node
/** 证据档位问句：按当前库现算体检回答；普通查事不误触发。 */
import assert from 'node:assert/strict'
import { isEvidenceMetaQuery, evidenceMetaReply } from '../lib/evidence-meta.js'

const data = {
  points: [
    { id: 1, imp: 0.9, evidenceRef: { file: 'a.jsonl', line: 1 } }, // user
    { id: 2, imp: 0.8, evidenceRef: { file: 'a.jsonl', line: 2 } }, // other
    { id: 3, imp: 0.9, evidenceRef: { file: 'a.jsonl', line: 3 } }, // missing raw
    { id: 4, imp: 0.9 }, // no ref
    { id: 5, imp: 0.3, evidenceRef: { file: 'a.jsonl', line: 1 } }, // user
  ],
}
const rawOf = (ref) => {
  if (ref.line === 1) return { who: 'user', text: '这是他的原话' }
  if (ref.line === 2) return { who: 'memory', text: '转写' }
  return null
}
assert.equal(isEvidenceMetaQuery('旧证据 who=memory 当成他的原话会错在哪'), true)
assert.equal(isEvidenceMetaQuery('他原话是怎么说的'), false, '普通查事不该走体检回答')
assert.equal(evidenceMetaReply('他原话是怎么说的', data, rawOf), '')
const out = evidenceMetaReply('旧证据能当原话吗', data, rawOf)
assert.match(out, /活卡 5 条/)
assert.match(out, /有证据指针 4 条（你原话 2、旧证据\/二手 1、指针读不到 1 条）/)
assert.match(out, /没绑原话 1 条/)
assert.match(out, /高重要（≥0\.7）4 条：你原话 1、旧证据\/二手 1、指针读不到 1、没绑 1/)
assert.match(out, /不是你的原话/)
console.log('PASS 证据体检：现算原话/旧证据/指针失效/未绑，普通查事不误触发')
