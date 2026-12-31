#!/usr/bin/env node
/** 无原话事实卡：被问「做没做/现在/有没有」时软说；陈述句/规矩/有原话不受影响。 */
import assert from 'node:assert/strict'
import { answerPolicy } from '../lib/ask-policy.js'

const card = (x = {}) => ({
  id: 1, kind: 'fact', title: '测试事实', text: '他做完了这件事。',
  category: ['事件'], confidence: 0.9, evidenceRef: null, imp: 0.9, ...x,
})
const ask = (query, top, evidenceWho = '') => answerPolicy({ query, top, opts: { evidenceWho } })

const noEv = ask('那件事他做没做？', card())
assert.equal(noEv.mode, 'hedge', '无原话事实卡问做没做，没软说：' + JSON.stringify(noEv))
assert.equal(noEv.reason, 'no-evidence')

const withUser = ask('那件事他做没做？', card(), 'user')
assert.equal(withUser.mode, 'direct', '有用户原话还软说：' + JSON.stringify(withUser))

const withOther = ask('那件事他做没做？', card(), 'memory')
assert.equal(withOther.mode, 'hedge', '旧记录被当成有原话')
assert.equal(withOther.reason, 'no-evidence')

const statement = ask('苹果的颜色是红色', card())
assert.equal(statement.mode, 'direct', '陈述句被误伤：' + JSON.stringify(statement))

const setting = ask('这条规矩现在还算吗？', card({ kind: 'setting', rule: true }))
assert.equal(setting.mode, 'direct', '规矩卡被按事实软说：' + JSON.stringify(setting))

const quoteNoEv = ask('他当时原话是哪句？', card())
assert.equal(quoteNoEv.mode, 'hedge')
assert.equal(quoteNoEv.reason, 'no-quote', '问原话应走 no-quote')
console.log('PASS 无原话事实答法：做没做/旧记录软说；有原话直答；陈述/规矩不误伤；问原话仍走 no-quote')
