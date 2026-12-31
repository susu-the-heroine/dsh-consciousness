/** H267（R-P1-13）：外部事件/外部建议归因——邀约写成 external_event，别的 AI 建议写成 other_ai+hedge+低置信，不写成他的事/他的决定。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { classifySource } from '../lib/source-class.js'
import { writeCandidates } from '../lib/autoextract.js'
import { readSea } from '../lib/store.js'

test('H267：邀约=external_event；AI建议=other_ai/hedge/≤0.58；普通话仍是普通推断', async () => {
  const ev = classifySource('主办方发来邀请，12月29日路演 8 分钟展示 BP')
  assert.equal(ev.sourceClass, 'external_event'); assert.equal(ev.assertionMode, 'external_event'); assert.equal(ev.origin, 'external')
  const ad = classifySource('ChatGPT 建议他做知识付费，先录 10 条')
  assert.equal(ad.sourceClass, 'other_ai'); assert.equal(ad.hedge, true); assert.ok(ad.confidence <= 0.58)
  assert.equal(classifySource('他喜欢喝美式咖啡'), null)

  const out = await writeCandidates([
    { title: '路演邀约 12月29日 8分钟', text: '主办方发来邀请，12月29日路演 8 分钟展示 BP。', kind: 'fact', imp: 0.7 },
    { title: 'ChatGPT 建议做知识付费', text: 'ChatGPT 建议他做知识付费，先录 10 条。', kind: 'fact', imp: 0.6 },
    { title: '他喜欢喝美式咖啡', text: '他喜欢喝美式咖啡，不加糖。', kind: 'fact', imp: 0.6 },
  ], { sea: 'main', userText: '今天聊了不少' })
  assert.equal(out.filter((x) => x.ok).length, 3, '有没写进去的：' + JSON.stringify(out))
  const pts = (readSea('main') || {}).points || []
  const pe = pts.find((p) => String(p.title).includes('路演邀约'))
  assert.ok(pe, '事件卡没写'); assert.equal(pe.sourceClass, 'external_event'); assert.equal(pe.assertionMode, 'external_event'); assert.equal(pe.origin, 'external'); assert.ok(Number(pe.confidence) <= 0.72)
  const pa = pts.find((p) => String(p.title).includes('知识付费'))
  assert.ok(pa, '建议卡没写'); assert.equal(pa.sourceClass, 'other_ai'); assert.equal(pa.assertionMode, 'advice'); assert.equal(pa.hedge, true); assert.ok(Number(pa.confidence) <= 0.58, '建议卡置信太高：' + pa.confidence)
  const pn = pts.find((p) => String(p.title).includes('美式'))
  assert.ok(pn, '普通卡没写'); assert.notEqual(pn.sourceClass, 'external_event'); assert.notEqual(pn.sourceClass, 'other_ai'); assert.ok(!pn.hedge)
})
