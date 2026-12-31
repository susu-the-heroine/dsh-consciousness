#!/usr/bin/env node
/** 沉底回声：整句对不上时，归档独有的 4 字稀短语仍能让人想起「这块有过东西」。 */
import assert from 'node:assert/strict'
import { archivedEcho } from '../lib/tools.js'

const points = [
  { id: 1, title: 'profile 里 bundles 被抹，插件整个消失', text: '凌晨两点半，苏苏侠说「插件全没了」。', archived: true, archivedAt: 1000, archivedWhy: '工单不是记忆：没有人和感情在里面' },
  { id: 2, title: '识海整站 404 的真凶', text: '2026-11-10 晚上：所有插件路由全没了。', archived: false },
  { id: 3, title: '无关活卡', text: '今天天气很好。', archived: false },
]
const hit = archivedEcho('11 月 8 日“插件全没了”那次，根因到底是什么？', points)
assert.equal(hit && hit.id, 1, '应该找到归档卡 #1：' + JSON.stringify(hit))
assert.equal(archivedEcho('今天天气很好', points), null, '活卡里也有的短语不该当归档回声')
assert.equal(archivedEcho('没有这件事', points), null, '无关问题不该乱回')
console.log('PASS 沉底回声：归档独有稀短语能找回「有过东西」；活卡共有/无关问题不乱提')
