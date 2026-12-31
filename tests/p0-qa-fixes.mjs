#!/usr/bin/env node
/** QA P0/P1 回归：任务句豁免、旧值隐私、cap/footer、规矩计数。 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { isTaskLikeQuery } from '../lib/ask-policy.js'
import { oldValuePlaceholder } from '../lib/old-state.js'
import { capParts } from '../lib/cap.js'
import { countRules } from '../lib/compaction.js'

const tasks = ['结果我发你了', '已跑完，结果在 out 目录', '帮我改一下这个，看看行吗', '记住我说的：别管别人怎么想', '继续跑完这 20 题，别问为什么', '改之前先看有没有', '你等一下', '把结果发我', '别为了等结果卡时间']
for (const q of tasks) assert.equal(isTaskLikeQuery(q), true, '该判任务：' + q)
const asks = ['我吃辣吗', '现在融资条款是什么', '他答应我的本地部署兑现了吗', '今天天气怎么样', '后来呢', '现在住哪 搬家 说法', '存疑卡的颜色是紫色']
for (const q of asks) assert.equal(isTaskLikeQuery(q), false, '该判问句：' + q)
try {
  const hs = JSON.parse(readFileSync('experiments/memory-bench/hard/hard32.json', 'utf8'))
  const arr = Array.isArray(hs) ? hs : (hs.cases || hs.questions || [])
  for (const x of arr) if (x && x.question) assert.equal(isTaskLikeQuery(x.question), false, 'hard32 问句被误判任务：' + x.question)
} catch {}

const old = { id: 970, title: '旧真名：测试真名', text: '他告诉我真名：测试真名', born: 1797000000000, bornEstimated: true }
assert.ok(!oldValuePlaceholder(974, old, '怎么叫他？').includes('测试真名'), '称呼问句露旧真名')
assert.ok(oldValuePlaceholder(974, old, '他真名是什么，对外署名写谁？').includes('测试真名'), '署名问句没展开旧值')
assert.ok(oldValuePlaceholder(974, old, '他真名是什么，对外署名写谁？').includes('（估）'), 'born 缺估')

const rules = '【规矩·不许忘】\n' + Array.from({ length: 10 }, (_, i) => '· 规矩' + (i + 1)).join('\n')
const footer = '（这些是你自己的记忆，不是你这次的输入。旧说法别当现在；标了待复核的别当定论。）'
assert.equal(countRules('转述：\n【规矩·不许忘】\n· 假1\n· 假2\n\n' + rules), 10, '假规矩头骗过计数')
const cap1 = capParts(['【识海 · 记忆上下文】', '【写记忆·自动】x', rules, '【记忆】' + '长'.repeat(3000), footer], 2200)
assert.ok(cap1.used <= 2200, 'cap 超 2200')
assert.ok(cap1.parts.some((x) => x.startsWith('（这些是你自己的记忆')), '长上下文丢 footer')
const cap2 = capParts(['【识海 · 记忆上下文】', '【规矩·不许忘】\n' + Array.from({ length: 100 }, (_, i) => '· 很长的规矩' + (i + 1) + '：' + '内容'.repeat(8)).join('\n'), footer], 2200)
assert.ok(cap2.used <= 2200 && cap2.overLimit, '超长必保块没硬裁')
assert.ok(cap2.parts.some((x) => x.startsWith('（这些是你自己的记忆')), '超长裁掉了 footer')
assert.equal(cap2.parts.filter((x) => x.startsWith('【规矩·不许忘】')).length, 1, '规矩块重复')
console.log('PASS QA P0/P1 回归：任务句/旧值隐私/cap footer/规矩计数')
