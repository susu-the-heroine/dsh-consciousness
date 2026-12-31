#!/usr/bin/env node
/** 2026-12-27 P0 #2b：注入分三层（人格/规范/记忆）分组单测。 */
import assert from 'node:assert/strict'
import { groupInjectParts } from '../lib/inject.js'

const parts = [
  '【写记忆·自动】x',
  '【上轮没写进识海】y',
  '（如果值得记，这轮开头直接写）',
  '【她这会儿】高兴',
  '（他这句，我心里当：好）',
  '【她的底子】',
  '她的底子：x',
  '【还没兑现的约定】',
  '· 他答应：x',
  '【接上上次】',
  '· 3 小时前，他最后说的是：「x」',
  '· 那会儿她：累',
  '【规矩·不许忘】\n· r1',
  '【钉住的】1/2：r1',
  '【她一直记着的】',
  '· [记忆1] x',
  '【跟这句有关的】',
  '· [记忆2] y',
  '【答法·软说】别当定论',
  '【证据体检·直接照这个说】',
  '【她在纠错】x',
  '【档案变了】',
  '（这些文档刚动过）',
  '【她最近想起过】',
  '· z',
]
const g = groupInjectParts(parts, [])
const inI = (s) => g.instr.some((x) => x.includes(s))
const inM = (s) => g.memory.some((x) => x.includes(s))
const inP = (s) => g.persona.some((x) => x.includes(s))
assert.ok(inI('【写记忆·自动】') && inI('【接上上次】') && inI('【规矩·不许忘】') && inI('【答法·软说】') && inI('【证据体检') && inI('【档案变了】'), '规范块缺项')
assert.ok(inM('【还没兑现的约定】') && inM('【她一直记着的】') && inM('【跟这句有关的】') && inM('【她最近想起过】'), '记忆块缺项')
assert.ok(inP('【她这会儿】') && inP('【她的底子】') && inP('· 那会儿她：累'), '人格块缺项')
assert.ok(!inM('【规矩·不许忘】') && !inM('【答法·软说】') && !inM('【她这会儿】'), '记忆块混进指令/人格')
assert.ok(!inI('【她这会儿】') && !inI('【还没兑现的约定】'), '规范块混进人格/记忆')
// 跨块顺序：人格→规范→记忆 已由 inject 组装；这里核各块内部条目没串。
console.log('PASS 注入三层分组：人格/规范/记忆各归位，记忆块不含指令/人格')
