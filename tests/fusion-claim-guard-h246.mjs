/** H246（R-P1-14）：自动写断言强度闸——8 类高危句不写成"已发生"（强制 hedge+claimGuard）；真落地句不误伤。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { guardClaim } from '../lib/claim-guard.js'
import { writeCandidates } from '../lib/autoextract.js'
import { readSea } from '../lib/store.js'

const RISKY = [
  ['money', '他说融资要到钱了，下周就能动'], // 要到钱 ≠ 到账
  ['investment', '他投了那个项目，投了 20 万'], // 投了 ≠ 已投资
  ['talked', '他和那边谈了合作，聊得挺好'], // 谈了 ≠ 已办
  ['goal', '他的目标是今年把号做到十万粉'], // 目标 ≠ 已发生
  ['salary', '他领工资了，这个月发了工资'], // 领工资 ≠ 到账
  ['agreement', '对方已同意合作，答应了'], // 已同意 → 口头
  ['draft', '合同草案他看了，初稿还没定'], // 草案 ≠ 定稿
  ['signed', '他说已签了，签约了'], // 已签没凭据 → 先口头
]
const OK = [
  '融资款已到账，回执也收到了',
  '投资款已投，协议签了，钱到账了',
  '合作谈定了，合同签了，办完了',
  '项目已经做完了，验收完成',
  '工资已发到账了，收到入账短信',
  '合同盖章了，书面回执已拿到',
  '方案定稿了，盖章发布了',
  '合同签了，盖章回执拿到了',
]

// 20 条验收集（R-P1-14 验收）：12 应拦 + 8 应放行，逐条对预期
const SET20 = [
  { text: '他说融资要到钱了，下周就能动', guard: 'money' },
  { text: '他投了那个项目，投了 20 万', guard: 'investment' },
  { text: '他和那边谈了合作，聊得挺好', guard: 'talked' },
  { text: '他的目标是今年把号做到十万粉', guard: 'goal' },
  { text: '他领工资了，这个月发了工资', guard: 'salary' },
  { text: '对方已同意合作，答应了', guard: 'agreement' },
  { text: '合同草案他看了，初稿还没定', guard: 'draft' },
  { text: '他说已签了，签约了', guard: 'signed' },
  { text: '对方答应了，下周再签', guard: 'agreement' },
  { text: '方案还是草稿，先放着', guard: 'draft' },
  { text: '他说这个月发工资了', guard: 'salary' },
  { text: '投资人那边聊了，还没定', guard: 'talked' },
  { text: '融资款已到账，回执也收到了', guard: null },
  { text: '投资款已投，协议签了，钱到账了', guard: null },
  { text: '合作谈定了，合同签了，办完了', guard: null },
  { text: '项目已经做完了，验收完成', guard: null },
  { text: '工资已发到账了，收到入账短信', guard: null },
  { text: '合同盖章了，书面回执已拿到', guard: null },
  { text: '方案定稿了，盖章发布了', guard: null },
  { text: '今天吃了火锅，特别辣', guard: null },
]

test('H246：20 条验收集 20/20（12 拦 8 放行，误拦 0）', () => {
  let ok = 0
  const misses = []
  for (const c of SET20) {
    const g = guardClaim(c.text)
    const got = g ? g.kind : null
    if (got === c.guard) ok++
    else misses.push({ text: c.text, want: c.guard, got })
  }
  assert.equal(ok, 20, '20 条只对 ' + ok + '：' + JSON.stringify(misses))
  const normals = SET20.filter((c) => c.guard === null)
  const falsePos = normals.filter((c) => guardClaim(c.text)).length
  assert.equal(falsePos, 0, '误拦正常句 ' + falsePos + ' 条（>0 即超 5%）')
})

test('H246：8 类高危句都判 hedge；已有落地凭据的 8 句不误伤', () => {
  for (const [kind, text] of RISKY) {
    const g = guardClaim(text)
    assert.ok(g && g.hedge === true, '没拦住：' + text)
    assert.equal(g.kind, kind, text + ' 判成 ' + g.kind)
    assert.ok(['unconfirmed', 'planned', 'talked', 'draft'].includes(g.strength), text + ' strength 不对')
  }
  for (const text of OK) {
    assert.equal(guardClaim(text), null, '误伤完成句：' + text)
  }
  assert.equal(guardClaim('今天吃了火锅，特别辣'), null)
})

test('H246：自动写入的卡带 hedge 置信 0.55 + claimGuard/claimStrength；正常完成句不标', async () => {
  const out = await writeCandidates([
    { title: '融资进展', text: '他说融资要到钱了，下周就能动', kind: 'fact', imp: 0.7 },
    { title: '项目落地', text: '融资款已到账，回执也收到了', kind: 'fact', imp: 0.7 },
  ], { sea: 'main' })
  assert.equal(out.filter((x) => x.ok).length, 2, JSON.stringify(out))
  const pts = readSea('main').points || []
  const a = pts.find((p) => String(p.title).includes('融资进展'))
  const b = pts.find((p) => String(p.title).includes('项目落地'))
  assert.ok(a && b, '两张卡没进库')
  assert.equal(a.claimGuard, 'money', '高危句没标 kind：' + a.claimGuard)
  assert.equal(a.claimStrength, 'unconfirmed')
  assert.equal(a.confidence, 0.55, '高危句置信应压到 0.55：' + a.confidence)
  assert.equal(a.hedge, true, '高危句没带 hedge')
  assert.equal(b.claimGuard, undefined, '已到账句被误标：' + b.claimGuard)
  assert.equal(b.confidence, 0.65, '正常句置信不该被压')
})
