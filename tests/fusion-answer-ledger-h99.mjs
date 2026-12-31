import test from 'node:test'
import assert from 'node:assert/strict'
import { isDateQuestion, isCountQuestion, buildDateLedger, rankSecondHop, planAnswerEvidence, qNames, splitSentences } from '../lib/answer-ledger.js'

const S = (n, date, speaker, text) => ({ n, date, ms: n * 1000, speakers: [speaker], turns: [{ dia: 'D' + n + ':1', speaker, text }] })

test('H99 日期/计数问型判定', () => {
  assert.equal(isDateQuestion('When did John start playing professionally?'), true)
  assert.equal(isDateQuestion('What are the names of Andrew\'s dogs?'), false)
  assert.equal(isDateQuestion('How long did Jolene work on the robotics project?'), true, 'H110：时长题（how long did … work）也触发台账')
  assert.equal(isDateQuestion('How many days ago did I go on a whitewater rafting trip?'), true, 'H110：how many days 触发')
  assert.equal(isDateQuestion('What is the order of the six museums I visited from earliest to latest?'), true, 'H110：排序题触发')
  assert.equal(isDateQuestion('What is the weather today?'), false)
  assert.equal(isCountQuestion('How many children does Melanie have?'), true)
  assert.equal(isCountQuestion('What are the names of Andrew\'s dogs?'), false)
  assert.deepEqual(qNames("What are the names of Andrew's dogs?"), ['Andrew'])
})

test('H99 日期台账：明确签约日优先，带槽位提示；非 date 题不生成', () => {
  const turns = [
    { session: 1, date: '2023-05-21', dia: 'D1:1', speaker: 'John', text: 'I just signed with a new team - excited for the season!' },
    { session: 21, date: '2023-12-06', dia: 'D21:4', speaker: 'John', text: "I've been playing professionally for just under a year now." },
    { session: 7, date: '2023-08-01', dia: 'D7:2', speaker: 'John', text: 'It is a nice reminder of why I started playing basketball.' }
  ]
  const led = buildDateLedger(turns, 'When did John start playing professionally?')
  assert.match(led, /事实台账｜日期槽位/)
  assert.match(led, /优先明确事件\/签约\/开始\/结束日期/)
  assert.match(led, /\[s1\|2023-05-21\|John\]/)
  assert.match(led, /signed with a new team/)
  assert.ok(led.split('\n').filter((l) => l.startsWith('- [s')).length <= 5)
  assert.equal(buildDateLedger([], 'When did John start?'), '')
  assert.equal(planAnswerEvidence({ sessions: [S(1, '2023-05-21', 'John', 'I just signed with a new team today.')], topSessions: [1], question: 'What are the names of his dogs?', probes: ['dogs'] }).ledger, '')
})

test('H99 第二跳：probes 稀有词把非 top10 的 Scout 句捞进 4 块（X098 型）', () => {
  const sessions = [
    S(1, '2023-03-27', 'Audrey', 'So I got these new collars and tags for my dogs - so cute!'),
    S(12, '2023-07-11', 'Andrew', 'So much has changed since last time we talked - meet Toby, my puppy.'),
    S(24, '2023-10-19', 'Andrew', 'I named him Buddy because he is my buddy and I hope him and Toby become buddies!'),
    S(28, '2023-11-22', 'Andrew', "We're gonna take Scout, Toby, and Buddy to a nearby park."),
    S(5, '2023-05-04', 'Audrey', 'We also meet other dog owners in the park and have a doggie playdate.')
  ]
  const q = "What are the names of Andrew's dogs?"
  const r = rankSecondHop({ sessions, topSessions: [1, 12], question: q, probes: ['dog names', 'named', 'Scout', 'Toby', 'Buddy'], names: ['Audrey', 'Andrew'] })
  assert.equal(r.blocks.length, 4)
  assert.equal(new Set(r.picked.map((p) => p.session)).size, 4, '每会话最多 1 块')
  assert.ok(r.picked.some((p) => p.session === 28 && p.text.includes('Scout')), 'Scout 句必须进证据')
  assert.ok(r.picked.some((p) => !p.top), '至少 1 块来自非 top10')
  assert.ok(r.blocks.every((b) => b.quote.length <= 240))
  // 确定性：再跑一次逐字段相同
  const r2 = rankSecondHop({ sessions, topSessions: [1, 12], question: q, probes: ['dog names', 'named', 'Scout', 'Toby', 'Buddy'], names: ['Audrey', 'Andrew'] })
  assert.deepEqual(r2.blocks.map((b) => b.id), r.blocks.map((b) => b.id))
})

test('H99 第二跳：不传 probes 也能跑（纯词面），空 sessions 安全', () => {
  const sessions = [S(1, '2023-01-01', 'A', 'My dog Toby loves hiking in the park every weekend.'), S(2, '2023-01-02', 'B', 'I like reading books about history and science.')]
  const r = rankSecondHop({ sessions, topSessions: [1], question: 'What is the name of the dog?', probes: [], names: ['A', 'B'] })
  assert.ok(r.picked.length >= 1 && r.picked.length <= 4)
  assert.ok(r.picked[0].text.includes('Toby'))
  assert.deepEqual(rankSecondHop({ sessions: [], topSessions: [], question: 'x', probes: [] }).blocks, [])
})

test('H99 planAnswerEvidence：date 题出 ledger + blocks；非 date 题只出 blocks', () => {
  const sessions = [S(1, '2023-05-21', 'John', 'I just signed with a new team - excited for the season!'), S(2, '2023-12-06', 'John', "I've been playing professionally for just under a year now.")]
  const plan = planAnswerEvidence({ sessions, topSessions: [1], question: 'When did John start playing professionally?', probes: ['signed', 'professional', 'started'], names: ['John'] })
  assert.match(plan.ledger, /事实台账｜日期槽位/)
  assert.ok(plan.blocks.length >= 1)
  assert.equal(plan.probesUsed.length, 3)
  assert.ok(splitSentences('Hey! This is a real sentence with enough length to count.').length >= 1)
})

test('H114 rareFallback：稀有 token（childhood）捞回 s13；默认不加', () => {
  const S2 = (n, speaker, text) => ({ n, date: '2023-08-10', ms: n * 1000, speakers: [speaker], turns: [{ dia: 'D1', speaker, text }] })
  const sessions = [
    S2(1, 'Audrey', 'My dog loves long walks in the park every morning.'),
    S2(2, 'Andrew', 'My dog is loud but very friendly to everyone.'),
    S2(3, 'Andrew', 'My dog is cute and loves treats every day.'),
    S2(4, 'Audrey', 'My dog is happy and playful today.'),
    S2(5, 'Audrey', 'My dog is sweet and calm today.'),
    S2(6, 'Andrew', 'My dog is funny and gentle today.'),
    S2(13, 'Audrey', 'Thanks! That one is Max, my childhood dog.'),
  ]
  const q = 'Did Audrey and Andrew grow up with a pet dog?'
  const probes = ['Audrey', 'Andrew', 'pet dog', 'grew up', 'family dog', 'childhood pet', 'had a dog', 'puppy', 'named', 'dog']
  const a = rankSecondHop({ sessions, topSessions: [1, 2], question: q, probes, names: ['Audrey', 'Andrew'] })
  const b = rankSecondHop({ sessions, topSessions: [1, 2], question: q, probes, names: ['Audrey', 'Andrew'], rareFallback: 3 })
  assert.ok(!a.picked.some((p) => p.session === 13), '默认：短语 childhood pet 匹配不到 childhood dog')
  assert.ok(b.picked.some((p) => p.session === 13 && /childhood/.test(p.text)), 'rareFallback 后应捞到 s13')
})

test('H115 中文：日期/时长/排序问型、中文台账（probes 选句）、中文切句', () => {
  assert.equal(isDateQuestion('苏苏侠什么时候签约的？'), true)
  assert.equal(isDateQuestion('苏苏侠签了哪支球队？'), false)
assert.equal(isDateQuestion('两件事的先后顺序是什么？'), true)
assert.equal(isDateQuestion('上次打游戏是多久以前？'), true)
// H137 语用修正：裸"之前/第一次/签约/上次"不触发；"啥时候/星期几/多会儿"要触发
assert.equal(isDateQuestion('我之前说过这件事，你还记得吗？'), false)
assert.equal(isDateQuestion('第一次去北京是什么时候？'), true)
assert.equal(isDateQuestion('我是不是签约了？'), false)
assert.equal(isDateQuestion('咱们啥时候做过星图？'), true)
assert.equal(isDateQuestion('今天星期几？'), true)
assert.equal(isDateQuestion('多会儿开始做这个的？'), true)
  const turns = [
    { session: 1, date: '2024-01-10', dia: 'D1', speaker: '苏苏侠', text: '今天去看了场地，还没定下来。' },
    { session: 2, date: '2024-03-05', dia: 'D2', speaker: '苏苏侠', text: '苏苏侠在这天签了合同，正式签约。' },
    { session: 3, date: '2024-06-01', dia: 'D3', speaker: '王哥', text: '王哥说合同要留一份复印件。' },
  ]
  const led = buildDateLedger(turns, '苏苏侠什么时候签约的？', { probes: ['签约', '合同', '苏苏侠'] })
  assert.match(led, /^【事实台账｜日期槽位】/)
  assert.match(led, /优先明确事件\/签约\/开始\/结束日期/)
  assert.match(led, /2024-03-05/)
  assert.match(led, /正式签约/)
  const ord = buildDateLedger(turns, '这两件事的先后顺序是什么？', { probes: ['签约', '场地'] })
  assert.match(ord, /排序题/)
  assert.ok(ord.indexOf('2024-01-10') < ord.indexOf('2024-03-05'), '排序题台账按日期升序')
  assert.deepEqual(splitSentences('今天天气不错，我出门走了走。下午看了会儿文档，心情很好。晚上早点睡觉。'), ['今天天气不错，我出门走了走。', '下午看了会儿文档，心情很好。', '晚上早点睡觉。'])
})
