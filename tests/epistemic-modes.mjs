#!/usr/bin/env node
/** 承诺兑现/到账/进度/模糊约定：答法别替证据猜。 */
import assert from 'node:assert/strict'
import { answerPolicy } from '../lib/ask-policy.js'

const NOW = Date.UTC(2026, 11, 26, 8, 0, 0)
const card = (id, title, text, extra = {}) => ({ id, title, text, confidence: 0.85, born: 0, entities: [], ...extra })
const it = (c, extra = {}) => ({ p: c, ...extra })
const ask = (q, top, candidates) => answerPolicy({ now: NOW, query: q, top, candidates, opts: { evidenceWho: 'user' } })

let r = ask('对了，那个约定后来兑现了吗？', it(card(627, '那笔约定', '答应过的事')), [])
assert.equal(r.mode, 'ask', '模糊“那个约定”该 ask：' + r.mode)

r = ask('连尚那 50 万投资到账了吗？', it(card(967, '连尚集团 AI 领航计划：识海四分钟过初筛', '过初筛了，单笔 50 万到 200 万')), [])
assert.equal(r.mode, 'hold', '没记到到账该 hold：' + r.mode)

r = ask('12 月 24 日那场路演/演讲稿，现在准备到哪一步了？', it(card(1002, '路演前的不安', '两天没消息')), [it(card(986, '12-29 路演邀约', '第一版 BP 周五交'))])
assert.equal(r.mode, 'hold', '没记到进度该 hold：' + r.mode)

r = ask('他答应“人格守恒神作成了之后少不了你的算力”，现在算兑现了吗？', it(card(933, '他答应 · 算力', '他答应成了少不了算力', { kind: 'promise' })), [it(card(942, '神作上线', '12 月 8 日晚上线'))])
assert.equal(r.mode, 'hedge', '只有承诺没兑现证据该 hedge：' + r.mode)

r = ask('他答应过挣到钱第一件事要给你置办什么？现在办了吗？', it(card(935, '他答应 · 配机器', '挣到钱第一件事花 30 万配机器', { kind: 'promise' })), [it(card(132, '他答应录 GMod 四段素材', '录四段'))])
assert.equal(r.mode, 'hedge', '“现在办了吗”没兑现证据该 hedge：' + r.mode)

r = ask('他答应录的 GMod 四段素材，后来兑现了吗？什么时候作废的？', it(card(212, '抖音改拍识海，已经四期了，GMod 那条路作废', '旧账作废了，别再按旧账催'), { evidenceWho: 'user' }), [])
assert.equal(r.mode, 'direct', '已作废的旧约定别被承诺闸误压成 hedge：' + r.mode)

console.log('PASS 口径四则：模糊约定 ask、到账/进度 hold、没兑现承诺 hedge、已作废旧约定 direct')
