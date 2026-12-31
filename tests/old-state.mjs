#!/usr/bin/env node
/** 旧状态渲染：当前态问句不展开旧值；问当时/反事实才展开。 */
import assert from 'node:assert/strict'
import { isHistoricalQuery, oldValueSuppressedBy, oldValuePlaceholder, oldValueTitle } from '../lib/old-state.js'

const oldCard = { id: 970, supersededBy: 971 }
const currentQ = '爱发电首日那笔收入，能算“公开流量验证”吗？'
assert.equal(oldValueSuppressedBy(oldCard, currentQ), 971, '当前态问句：旧卡该屏蔽')
assert.equal(oldValueSuppressedBy(oldCard, '当时那笔收入算什么？'), 0, '问当时：旧卡该展开')
assert.equal(oldValueSuppressedBy(oldCard, '如果没把 11 月 12 日那句改拍识海记下来，你现在会怎么处理 GMod？'), 0, '反事实：旧卡该展开')
assert.equal(oldValueSuppressedBy({ id: 141 }, currentQ), 0, '没有 supersededBy 的卡（两说冲突）不屏蔽')
assert.equal(oldValueSuppressedBy({ id: 1, supersededBy: 2 }, '手机现在在哪'), 2, '简单当前态问句也屏蔽')
assert.ok(oldValuePlaceholder(971).includes('#971'), '占位符要带新卡号')
assert.ok(!oldValueTitle(974).includes('苏圣杰'), '旧标题不能把旧真名带出来')
assert.ok(oldValueTitle(974).includes('#974'), '旧标题要带新卡号')
// 2026-12-27 QA P1-3：旧值里含旧真名时，问“怎么叫”要藏；问“署名/真名”才展开。
const oldWithName = { id: 970, title: '旧真名：测试真名', text: '他告诉我真名：测试真名', born: 1797000000000, bornEstimated: true }
assert.ok(!oldValuePlaceholder(974, oldWithName, '怎么叫他？').includes('测试真名'), '问怎么称呼不能露旧真名')
assert.ok(oldValuePlaceholder(974, oldWithName, '他真名是什么，对外署名写谁？').includes('测试真名'), '问署名/真名应展开旧值')
assert.ok(oldValuePlaceholder(974, oldWithName, '他真名是什么，对外署名写谁？').includes('（估）'), 'bornEstimated 要标估')
assert.equal(isHistoricalQuery('后来兑现了吗？'), false, '“后来兑现”不是问当时，不展开旧值')
assert.equal(isHistoricalQuery('为什么现在不能再按旧账催？'), false, '“为什么现在不能”不展开旧值')
console.log('PASS 旧状态渲染：当前态屏蔽旧值、当时/反事实展开、两说卡不误伤')
