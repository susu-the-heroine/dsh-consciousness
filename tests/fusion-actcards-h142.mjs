// H142（C10 答法卡）：act 分类 + 考记忆不走 probes + 提示按 act 走。
import test from 'node:test'
import assert from 'node:assert/strict'
import { classifyAct, actGuide } from '../lib/act-cards.js'
import { buildAnswerPrefix } from '../lib/answer-path.js'
const mk = (id, title, text, born = Date.UTC(2024, 4, 20)) => ({ id, title, text, kind: 'fact', born, entities: [] })

test('H142 classifyAct：五类 act 分得开', () => {
  assert.equal(classifyAct('你还记得吗？'), 'recall_quiz')
  assert.equal(classifyAct('考考你，上次签约是哪天？'), 'recall_quiz')
  assert.equal(classifyAct('你怎么又忘了？'), 'grievance')
  assert.equal(classifyAct('不是说过要发版吗？'), 'grievance')
  assert.equal(classifyAct('后来呢？'), 'continue')
  assert.equal(classifyAct('你也觉得不错吧？'), 'backing')
  assert.equal(classifyAct('苏苏侠什么时候签约的？'), 'fact')
})

test('H142 actGuide：五张卡都有字，事实卡保留用法提示', () => {
  for (const a of ['recall_quiz', 'grievance', 'continue', 'backing']) assert.match(actGuide(a), /^【答法·/)
  assert.match(actGuide('fact'), /\[E#\]/)
  assert.match(actGuide('fact'), /引原话/)
})

test('H142 考记忆不拿 probes 去第二跳，改带"考记忆"答法', () => {
  const cards = [
    mk(1, '签约日', '苏苏侠在 2024-05-20 签了工作室的合同，正式签约，团队都很高兴。'),
    mk(2, '日常', '今天出门走了走，看了会儿文档，心情还不错。'),
    mk(3, '别的', '晚上看了会儿剧，顺手把房间收拾了一下，挺充实。'),
  ]
  const r = buildAnswerPrefix({ query: '你还记得签约那天吗？', probes: ['签约', '合同', '工作室'], cards, topCards: cards, today: '2024-06-01' })
  assert.equal(r.audit.act, 'recall_quiz')
  assert.equal(r.audit.probes, 0, '考记忆不应用 probes')
  assert.match(r.text, /答法·考记忆/)
  const f = buildAnswerPrefix({ query: '苏苏侠什么时候签约的？', probes: ['签约'], cards, topCards: cards, today: '2024-06-01' })
  assert.equal(f.audit.act, 'fact')
  assert.match(f.text, /今天（提问日期）：2024-06-01/)
})
