/** H396（R-P0-03）：自动写缺槽产生者——自动抽的卡也能落 gaps（when），反问闭环才有输入。 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { buildPrompt, parseCandidates } from '../lib/autoextract.js'

test('H396：pipeline prompt 要求 missing，但别为填空槽编时间', () => {
  const p = buildPrompt('他昨天去了北京，见了一个客户。', '好的')
  assert.ok(p.includes('"missing"') && p.includes('missingAsk'), 'prompt 没写 missing 字段')
  assert.ok(p.includes('别为了填槽编时间'), 'prompt 没写反编造')
})
test('H396：模型显式给 missing/missingAsk，原样进候选', () => {
  const c = parseCandidates('[{"title":"去北京见客户","text":"他去了北京，见了一个客户。","kind":"fact","category":["事件"],"missing":["when"],"missingAsk":"这是哪天去的？"}]')[0]
  assert.deepEqual(c.missing, ['when'])
  assert.equal(c.missingAsk, '这是哪天去的？')
})
test('H396：模型没给 missing 时，无日期的经过/决定补 when；静态偏好/情绪/带日期不补', () => {
  const ev = parseCandidates('[{"title":"去北京见客户","text":"他去了北京，见了一个客户。","kind":"fact","category":["事件"]}]')[0]
  assert.deepEqual(ev.missing, ['when'], '无日期经过应补 when')
  assert.equal(ev.missingAsk, '这条是哪天的事？')
  const pref = parseCandidates('[{"title":"爱吃薯片","text":"他喜欢吃红烩味薯片，一直没变。","kind":"fact","category":["偏好"]}]')[0]
  assert.equal(pref.missing, undefined, '静态偏好不该补 when')
  const dated = parseCandidates('[{"title":"去北京见客户","text":"2026-12-30 他去了北京，见了一个客户。","kind":"fact","category":["事件"]}]')[0]
  assert.equal(dated.missing, undefined, '已写日期不该补 when')
  const feel = parseCandidates('[{"title":"今天有点累","text":"他今天有点累，说想早点回去。","kind":"feeling","category":["情绪"]}]')[0]
  assert.equal(feel.missing, undefined, '情绪不该补 when')
})
test('H396：模型显式给空 missing=[] 时尊重，不强行补', () => {
  const c = parseCandidates('[{"title":"去北京见客户","text":"他去了北京，见了一个客户。","kind":"fact","category":["事件"],"missing":[]}]')[0]
  assert.equal(c.missing, undefined)
})
test('H396：非法槽过滤；对象式 missingAsk 取对应句', () => {
  const c = parseCandidates('[{"title":"去北京见客户","text":"他去了北京，见了一个客户。","kind":"fact","missing":["banana","when"],"missingAsk":{"when":"哪天去的北京？"}}]')[0]
  assert.deepEqual(c.missing, ['when'])
  assert.equal(c.missingAsk, '哪天去的北京？')
})
