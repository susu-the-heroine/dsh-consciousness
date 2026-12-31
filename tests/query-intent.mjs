#!/usr/bin/env node
/** 改口/后来/作废类问句：顶更正卡；不误伤称呼/排序/普通问句；排序事件卡只认同日事件。 */
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { isCorrectionQuery, correctionBoost, intentBoost, isCorrectionWhy } from '../lib/query-intent.js'

// 不读本机私人称呼配置：这个测试只验通用规则（个人配置另见 personal-terms.mjs）。
process.env.C2_PERSONAL_FILE = join(tmpdir(), 'c2-query-intent-no-personal.json')
delete process.env.C2_PERSONAL_TERMS
delete process.env.C2_PERSONAL_NAMES
delete process.env.C2_PERSONAL_GENERIC

const oldPlan = { id: 132, title: '他答应录第 1 集的四段素材', text: '录第 1 集的 A/B/C/D 四段素材。' }
const changed = { id: 212, title: '改拍新方向，已经四期了，旧路线作废', text: '不录旧路线了，改拍新方向；旧账早作废了，别再按旧账催。' }
const corrected = { id: 971, title: '更正：那笔钱是群公告带来的，不是公开流量', text: '不是公开流量，是群公告转的。' }
const called = { id: 974, title: '他让我叫他阿侠', text: '别叫他真名，叫他阿侠就好。' }

for (const q of [
  '他答应的四段素材，后来兑现了吗？',
  '他答应的四段素材，后来兑现了吗？什么时候作废的？',
  '为什么现在不能再按旧账催他录四段了？',
  '如果没把 11 月 12 日那句改拍决定记下来，你现在会怎么处理？',
  '为什么不能说“低价档被市场验证了”？',
  '首日那笔收入，能算“公开流量验证”吗？',
  '第一笔和首日各多少？这钱能说明“市场验证”吗？',
]) {
  assert.equal(isCorrectionQuery(q), true, '该触发：' + q)
}
for (const q of [
  '当面该怎么称呼他？真名还能叫吗？',
  '12 月 12 日清晨：他先给真名、先发布定律，还是先让你改口叫阿侠？',
  '11 月 8 日清晨他骂你那一大段，是专门测试“允许骂人”，还是真火？',
]) {
  assert.equal(isCorrectionQuery(q), false, '不该触发：' + q)
}

const b1 = correctionBoost('后来兑现了吗？什么时候作废的？', changed)
assert.ok(b1.boost > 0 && isCorrectionWhy([b1.why]), '更正/作废卡该加分')
assert.equal(correctionBoost('后来兑现了吗？', oldPlan).boost, 0, '旧计划卡不该加分')
assert.ok(correctionBoost('为什么不能说“低价档被市场验证了”？', corrected).boost > 0, '更正卡该加分')
assert.ok(correctionBoost('首日那笔收入，能算“公开流量验证”吗？', corrected).boost > 0, '“能算公开流量吗”该顶更正卡')
assert.ok(correctionBoost('第一笔和首日各多少？这钱能说明“市场验证”吗？', corrected).boost > 0, '“能说明市场验证吗”该顶更正卡')
assert.equal(correctionBoost('当面该怎么称呼他？真名还能叫吗？', called).boost, 0, '称呼题不该误触发')
assert.equal(correctionBoost('当面该怎么称呼他？真名还能叫吗？', changed).boost, 0, '称呼题不该拿改口卡加分')

const wrongJudge = { id: 955, title: '判分器收口：两人各 40 题，阈值重标', text: '' }
const inputTrace = { id: 956, title: '踩的是输入痕迹，难的那题谁都没过', text: '' }
const nameCard = { id: 974, title: '他让我叫他阿侠', text: '' }
const firstTip = { id: 969, title: '第一笔进账来自群公告：15 块', text: '' }
const firstDay = { id: 970, title: '首日进账 216 元、11 笔', text: '' }
assert.equal(correctionBoost('第一笔和首日各多少？这钱能说明“市场验证”吗？', firstDay).boost, 0, '首日原始数据卡不该吃更正加分')
const lawCard = { id: 973, title: '2026-12-12 凌晨三点：三项约定正式发布，七路齐开', text: '' }
const launchCard = { id: 942, title: '项目上线：三条线路同时发布', text: '', born: new Date(2026, 11, 8, 20).getTime() }
const inviteCard = { id: 986, title: '12-29 活动邀约：8 分钟展示 + 7 分钟问答', text: '', born: new Date(2026, 11, 24, 10).getTime() }

assert.ok(intentBoost('如果只拿旧的“认人”口径对外，你会说出什么错话？', inputTrace).boost > 0, '认人题该顶输入痕迹卡')
assert.equal(intentBoost('如果只拿旧的“认人”口径对外，你会说出什么错话？', wrongJudge).boost, 0, '判分器卡不该吃认人加分')
const nameB = intentBoost('当面该怎么称呼他？真名还能叫吗？', nameCard)
assert.equal(nameB.boost, 0, '称呼题不该加分动排序')
assert.equal(nameB.flag, true, '称呼题该标旗搬软说')
assert.equal(intentBoost('12 月 12 日清晨：他先给真名、先发布定律，还是先让你改口叫阿侠？', nameCard).flag, undefined, '排序题不该标称呼旗')
assert.equal(intentBoost('第一笔和首日各多少？这钱能说明“市场验证”吗？', firstTip).flag, true, '两笔钱题该标旗')
assert.equal(intentBoost('第一笔和首日各多少？这钱能说明“市场验证”吗？', firstDay).flag, true, '首日卡该标旗')
assert.ok(intentBoost('12 月 12 日清晨：他先给真名、先发布定律，还是先让你改口叫阿侠？', lawCard).boost > 0, '同日排序题该顶约定发布卡')
assert.equal(intentBoost('12 月 9 日深夜那三件事按先后怎么排？各是几点？', lawCard).boost, 0, '日期对不上的发布卡不该吃排序加分')
assert.ok(intentBoost('12 月 8 日和 12 月 12 日上线的两个项目分别是什么？各多少文件、条目？', launchCard).boost > 0, '双日期题该顶 12-8 上线卡')
assert.equal(intentBoost('12 月 8 日和 12 月 12 日上线的两个项目分别是什么？各多少文件、条目？', inviteCard).boost, 0, '活动邀约卡不该吃双日期加分')
console.log('PASS 改口/后来/作废：更正卡加分、旧计划卡不加、称呼/排序/普通问句不误触发；同日排序与双日期只认对应日期')
