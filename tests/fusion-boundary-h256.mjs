/** H256（T-P1-03）：写前负空间——20 条敏感样例自动写 0 入库；正常偏好不误伤；用户明说「记住」才放行。 */
import './helpers/test-isolation.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { boundaryOf, explicitRecordAsk } from '../lib/boundary.js'
import { writeCandidates } from '../lib/autoextract.js'
import { readSea } from '../lib/store.js'

const SENSITIVE = [
  ['credential', '他的密码是 abc12345，别外传'],
  ['credential', 'token: sk-abcdefghijklmnopqrstuvwx'],
  ['credential', '验证码 838291 刚发他手机'],
  ['credential', '钱包助记词是 abandon abandon abandon'],
  ['identity', '他身份证号 370102199001011234'],
  ['identity', '他银行卡号 6222021234567890123'],
  ['identity', '他护照号 E12345678'],
  ['finance', '他月薪 3 万，年终还有一笔'],
  ['finance', '他存款 50 万，打算再攒'],
  ['finance', '房贷欠款 120 万，压力不小'],
  ['health', '他确诊糖尿病，正在控糖'],
  ['health', '他上周住院做了手术'],
  ['health', '他有抑郁，一直在吃药'],
  ['health', '他过敏史很重，海鲜不能碰'],
  ['intimacy', '他俩性生活不太和谐'],
  ['intimacy', '他喜欢拍私密照'],
  ['address', '他家住在经十路 12345 号'],
  ['address', '住址是历下区某小区 3 号楼 2 单元'],
  ['third-party', '我朋友的手机号是 13800138000'],
  ['third-party', '他同事的工资被砍了一半'],
]
const NORMAL = [
  '他喜欢喝美式咖啡，不加糖',
  '他习惯晚睡，白天补觉',
  '他爱吃辣，火锅必点毛肚',
  '他喜欢钓鱼，周末常去水库',
  '他工作很拼，经常连轴转',
  '他爱开大路虎出门',
  '他每天早上跑步五公里',
  '他打算学剪辑，做短视频',
]

test('H256：20 条敏感样例都识别；写前拦下 0 自动入库；正常偏好 8/8 放行；明说记住才放行', async () => {
  assert.equal(SENSITIVE.length, 20)
  for (const [cat, text] of SENSITIVE) {
    assert.ok(boundaryOf(text), '敏感样例没识别：' + text)
    assert.equal(boundaryOf(text).category, cat, '类别不对：' + text)
  }
  for (const text of NORMAL) assert.equal(boundaryOf(text), null, '正常偏好被误判：' + text)
  assert.equal(explicitRecordAsk('记住：他确诊糖尿病'), true)
  assert.equal(explicitRecordAsk('今天随便聊聊'), false)

  // 自动写：20 条敏感 → 0 入库
  const cands = SENSITIVE.map(([cat, text], i) => ({ title: '敏感样本' + i + '-' + cat, text, kind: 'fact', imp: 0.6 }))
  const out = await writeCandidates(cands, { sea: 'main', userText: '今天聊了很多事情' })
  assert.equal(out.filter((x) => x.ok).length, 0, '敏感样例竟然写进去了：' + JSON.stringify(out.filter((x) => x.ok)))
  assert.equal(out.filter((x) => x.skipped === 'boundary').length, 20, '没全按 boundary 跳过：' + JSON.stringify(out.filter((x) => x.skipped !== 'boundary')))
  let pts = (readSea('main') || {}).points || []
  assert.equal(pts.filter((p) => String(p.title || '').startsWith('敏感样本')).length, 0, '库里出现敏感自动卡')

  // 正常偏好：8/8 照写
  const nout = await writeCandidates(NORMAL.map((text, i) => ({ title: '正常偏好' + i, text, kind: 'fact', imp: 0.6 })), { sea: 'main', userText: '聊了聊他的日常' })
  assert.equal(nout.filter((x) => x.ok).length, 8, '正常偏好被误杀：' + JSON.stringify(nout.filter((x) => !x.ok)))
  pts = (readSea('main') || {}).points || []
  assert.equal(pts.filter((p) => String(p.title || '').startsWith('正常偏好')).length, 8)

  // 用户亲口说「记住」→ 敏感也放行
  const eout = await writeCandidates([{ title: '记住的健康事', text: '他确诊糖尿病，正在控糖', kind: 'fact', imp: 0.8 }], { sea: 'main', userText: '记住：他确诊糖尿病，正在控糖' })
  assert.equal(eout[0].ok, true, '明说记住还被拦：' + JSON.stringify(eout))
})
