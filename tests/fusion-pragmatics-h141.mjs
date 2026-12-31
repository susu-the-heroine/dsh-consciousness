// H141（C9 语用修正）：_ANA/resolveRef 填充 guard + 唯一才接；asktype 记得吗归 exist。
import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveRef } from '../lib/context.js'
import { classifyAsk } from '../lib/asktype.js'
import { buildAnswerPrefix } from '../lib/answer-path.js'
const mk = (id, title, text, born = Date.UTC(2024, 4, 20)) => ({ id, title, text, kind: 'fact', born, entities: [] })

test('H141 resolveRef：起头"那个"是填充，不接上一句', () => {
  const prev = '我买了那台旧相机，镜头有点问题。'
  assert.equal(resolveRef('那个，后来咋样了？', prev), '那个，后来咋样了？')
  assert.equal(resolveRef('那个啥，你帮我看看', prev), '那个啥，你帮我看看')
  assert.equal(resolveRef('那个就是上次说的那个', prev), '那个就是上次说的那个')
})

test('H141 resolveRef：明确回指且唯一才接；点名/另一件/多候选弃权', () => {
  const prev = '我买了那台旧相机，镜头有点问题。'
  assert.equal(resolveRef('那个东西后来咋样了？', prev), '那台旧相机后来咋样了？')
  assert.equal(resolveRef('那个叫索尼的后来咋样了？', prev), '那个叫索尼的后来咋样了？')
  assert.equal(resolveRef('其他那件事呢？', prev), '其他那件事呢？')
  const multi = '我买了那台旧相机，还买了那辆车。'
  assert.equal(resolveRef('那个后来咋样了？', multi), '那个后来咋样了？', '多候选应弃权，不乱接')
})

test('H141 asktype：记得吗/还记得归 exist；啥时候归 time', () => {
  assert.equal(classifyAsk('你还记得吗？'), 'exist')
  assert.equal(classifyAsk('还记得那次签约吗？'), 'exist')
  assert.equal(classifyAsk('咱们啥时候做过星图？'), 'time')
})

test('H141 预设无解：账上没翻到就明说，不顺着编', () => {
  const cards = [mk(1, '近况', '今天出门走了走，看了会儿文档，心情还不错。'), mk(2, '别的', '晚上看了会儿剧，顺手把房间收拾了一下，挺充实。')]
  const r = buildAnswerPrefix({ query: '你不是说过要发版吗？', probes: ['发版'], cards, topCards: cards, today: '2024-06-01' })
  assert.equal(r.audit.presupposition, 'unmet')
  assert.match(r.text, /账上没翻到这条/)
  const ok = buildAnswerPrefix({ query: '今天心情怎么样？', probes: [], cards, topCards: cards, today: '2024-06-01' })
  assert.equal(ok.audit.presupposition, null)
})
