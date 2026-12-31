import test from 'node:test'
import assert from 'node:assert/strict'
import { answerV2Mode, cardsToSessions, buildAnswerPrefix } from '../lib/answer-path.js'

const card = (id, title, text, born) => ({ id, title, text, born: born || Date.UTC(2023, 6, 1) })

test('H104 开关：默认 off；shadow/on 才生效', () => {
  assert.equal(answerV2Mode({}), '')
  assert.equal(answerV2Mode({ C2_ANSWER_V2: '' }), '')
  assert.equal(answerV2Mode({ C2_ANSWER_V2: 'off' }), '')
  assert.equal(answerV2Mode({ C2_ANSWER_V2: 'shadow' }), 'shadow')
  assert.equal(answerV2Mode({ C2_ANSWER_V2: 'audit' }), 'shadow')
  assert.equal(answerV2Mode({ C2_ANSWER_V2: 'on' }), 'on')
  assert.equal(answerV2Mode({ C2_ANSWER_V2: '1' }), 'on')
})

test('H104 卡片→伪 session：保留说话人/日期；空卡安全', () => {
  const sessions = cardsToSessions([
    card(11, '安德鲁的狗', 'D1:2 Andrew: We\'re gonna take Scout, Toby, and Buddy to a nearby park.\nD1:3 Audrey: That is so cute!', Date.UTC(2023, 10, 22)),
    card(12, '随手记', '今天天气不错，出门走了走，心情好。', Date.UTC(2023, 4, 1)),
  ])
  assert.equal(sessions.length, 2)
  assert.equal(sessions[0].n, 11)
  assert.equal(sessions[0].date, '2023-11-22')
  assert.ok(sessions[0].turns.some((t) => t.speaker === 'Andrew' && t.text.includes('Scout')))
  assert.equal(sessions[1].n, 12)
  assert.deepEqual(cardsToSessions([]), [])
})

test('H104 第二跳：probes 把非 top 卡里的 Scout 句捞进证据块（X098 型）', () => {
  const cards = [
    card(1, '狗标签', 'Audrey: So I got these new collars and tags for my dogs - so cute!', Date.UTC(2023, 2, 27)),
    card(12, 'Toby 来了', 'Andrew: So much has changed since last time we talked - meet Toby, my puppy.', Date.UTC(2023, 6, 11)),
    card(28, '去公园', 'Andrew: We\'re gonna take Scout, Toby, and Buddy to a nearby park.', Date.UTC(2023, 10, 22)),
    card(5, '遛狗', 'Audrey: We meet other dog owners in the park every weekend and have a doggie playdate.', Date.UTC(2023, 4, 4)),
  ]
  const res = buildAnswerPrefix({
    query: "What are the names of Andrew's dogs?",
    probes: ['dog names', 'named', 'Scout', 'Toby', 'Buddy'],
    cards,
    topCards: [cards[0], cards[1]],
  })
  assert.ok(res.text.includes('[E#'), '应出现证据块')
  assert.ok(res.text.includes('Scout'), 'Scout 句应进证据')
  assert.ok(res.audit.blocks >= 3)
  assert.ok(res.audit.picked.some((x) => x.s === 28 && /Scout/.test(x.text)))
  assert.equal(res.audit.ledger, false)
  // 不改原卡
  assert.equal(cards[2].text.includes('Scout'), true)
})

test('H104 日期题：台账进前缀（明确签约日优先）', () => {
  const cards = [
    card(1, '签约', 'John: I just signed with a new team - excited for the season!', Date.UTC(2023, 4, 21)),
    card(21, '职业一年', "John: I've been playing professionally for just under a year now.", Date.UTC(2023, 11, 6)),
  ]
  const res = buildAnswerPrefix({ query: 'When did John start playing professionally?', probes: ['signed', 'professional', 'started'], cards, topCards: [cards[0], cards[1]] })
  assert.ok(res.text.includes('【事实台账｜日期槽位】'))
  assert.ok(res.text.includes('2023-05-21'))
  assert.equal(res.audit.ledger, true)
  assert.equal(res.audit.dateQ, true)
})

test('H104 边界：空卡/空 top 安全；无 probes 不抛；确定性', () => {
  assert.equal(buildAnswerPrefix({ query: 'x', cards: [], topCards: [] }).text, '')
  const cards = [card(1, '狗', 'Andrew: My dog Toby is a German Shepherd and loves sweaters.', Date.UTC(2023, 9, 13))]
  const a = buildAnswerPrefix({ query: 'What is the name of the dog?', probes: [], cards, topCards: cards })
  assert.equal(typeof a.text, 'string')
  const b = buildAnswerPrefix({ query: 'What is the name of the dog?', probes: [], cards, topCards: cards })
  assert.deepEqual(a.audit.picked.map((x) => x.s), b.audit.picked.map((x) => x.s))
})

test('H113 ledgerOnly（自动注入用）：date 题只出台账、不做第二跳；非 date 题空', () => {
  const cards = [
    card(1, '签约', 'John: I just signed with a new team - excited for the season!', Date.UTC(2023, 4, 21)),
    card(2, '职业一年', "John: I've been playing professionally for just under a year now.", Date.UTC(2023, 11, 6)),
  ]
  const r = buildAnswerPrefix({ query: 'When did John start playing professionally?', cards, topCards: cards, ledgerOnly: true })
  assert.match(r.text, /^【事实台账｜日期槽位】/)
  assert.ok(r.text.includes('2023-05-21'))
  assert.equal(r.audit.blocks, 0)
  assert.equal(r.audit.ledger, true)
  assert.equal(r.audit.mode, 'h97-ledger-only')
  const n = buildAnswerPrefix({ query: '今天天气怎么样？', cards, topCards: cards, ledgerOnly: true })
  assert.equal(n.text, '')
  assert.equal(n.audit.ledger, false)
})

test('H120 标题/实体只参与匹配，不进引用正文', () => {
  const cards = [
    { ...card(1, '签约日', '今天把手续办完了，正式加入了新团队，一切很顺利。', Date.UTC(2024, 4, 20)) },
    { ...card(2, '日常', '今天出门散了散步，买了一点水果，看了会儿文档。', Date.UTC(2024, 4, 21)) },
    { ...card(3, '日常二', '下午整理了房间，顺手把旧书装箱，晚上做了饭。', Date.UTC(2024, 4, 22)) },
  ]
  // probes 只命中标题「签约日」，正文没有「签约」二字 → 仍应被第二跳看到
  const r = buildAnswerPrefix({ query: '签约进展如何？', probes: ['签约'], cards, topCards: [cards[1], cards[2]] })
  const hit = r.audit.picked.find((p) => p.s === 1)
  assert.ok(hit, '标题含 probe 的卡应进第二跳')
  assert.match(hit.text, /手续办完了/)
  assert.ok(!/签约日/.test(hit.text), '引用正文不能掺标题')
  // entities 也参与匹配（正文/标题都没有 probe 词）
  const cards2 = [
    { ...card(1, '近况', '今天把手续办完了，正式加入了新团队，一切很顺利。', Date.UTC(2024, 4, 20)), entities: ['签约'] },
    { ...card(2, '日常', '今天出门散了散步，买了一点水果，看了会儿文档。', Date.UTC(2024, 4, 21)) },
    { ...card(3, '日常二', '下午整理了房间，顺手把旧书装箱，晚上做了饭。', Date.UTC(2024, 4, 22)) },
  ]
  const r2 = buildAnswerPrefix({ query: '签约进展如何？', probes: ['签约'], cards: cards2, topCards: [cards2[1], cards2[2]] })
  assert.ok(r2.audit.picked.some((p) => p.s === 1 && /手续办完了/.test(p.text)), 'entities 含 probe 也应命中')
})

test('H131 H120 修正：整 turn 命中不得引第一句；应引命中的那句', () => {
  const cards = [
    { ...card(1, '日常', '今天天气很好，出门散了散步。今天把手续办完了，正式加入了新团队，一切很顺利。', Date.UTC(2024, 4, 20)) },
    { ...card(2, '别的事', '下午整理了房间，顺手把旧书装箱，晚上做了饭。', Date.UTC(2024, 4, 21)) },
    { ...card(3, '另一件', '晚上看了会儿文档，又给朋友回了几条消息，挺充实。', Date.UTC(2024, 4, 22)) },
  ]
  const r = buildAnswerPrefix({ query: '手续办得怎么样？', probes: ['手续'], cards, topCards: [cards[1], cards[2]] })
  const hit = r.audit.picked.find((p) => p.s === 1)
  assert.ok(hit, '应选到卡 1')
  assert.match(hit.text, /手续/)
  assert.ok(!/天气很好/.test(hit.text), '不能因为整 turn 命中就引第一句')
})

test('H133 提问日锚定：日期台账带「今天（提问日期）」行；可传题面日期', () => {
  const cards = [
    card(1, '签约日', '苏苏侠在这天签了合同，正式签约，团队都很高兴。', Date.UTC(2024, 4, 20)),
    card(2, '日常', '今天出门走了走，看了会儿文档，心情还不错。', Date.UTC(2024, 4, 21)),
  ]
  const r = buildAnswerPrefix({ query: '苏苏侠什么时候签约的？', probes: ['签约'], cards, topCards: cards, ledgerOnly: true, today: '2024-06-01' })
  assert.match(r.text, /今天（提问日期）：2024-06-01/)
  const r2 = buildAnswerPrefix({ query: 'When did John sign with the team?', probes: ['signed'], cards: [card(1, '签约', 'John: I just signed with a new team - excited for the season!', Date.UTC(2023, 4, 21))], topCards: [card(1, '签约', 'John: I just signed with a new team - excited for the season!', Date.UTC(2023, 4, 21))], today: '2023-06-20' })
  assert.match(r2.text, /今天（提问日期）：2023-06-20/)
})

test('H137 年龄槽缺口补证：非 top10 的当前年龄句进候选块', () => {
  const cards = [
    card(1, '毕业', 'I completed my degree at the age of 25, and it was a great time in my life.', Date.UTC(2023, 4, 26)),
    card(2, '工作', 'Today I spent the whole afternoon organizing files and planning next week.', Date.UTC(2023, 4, 25)),
    card(3, '近况', 'As a 32-year-old Digital Marketing Specialist, I have been learning a lot recently.', Date.UTC(2023, 4, 27)),
  ]
  const r = buildAnswerPrefix({ query: 'How many years older am I than when I graduated from college?', probes: ['graduated', 'college', 'age'], cards, topCards: [cards[0], cards[1]], today: '2023-05-30' })
  assert.ok(r.audit.gap >= 1, '应触发年龄槽全海候选')
  assert.match(r.text, /32-year-old/, '非 top10 的当前年龄句应进入候选块')
})
