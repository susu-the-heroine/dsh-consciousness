// 把多轮用例补到 120+ 组：模板要能覆盖「同一句、两种意思」
import { writeFileSync } from 'node:fs'

const bad = ['发版崩了，抱歉', '提交弄丢了', '又忘了你说的', '把库改坏了', '测试没过', '脚本报错', '漏了一个文件', '回滚失败了', '日志没找到', '部署挂了']
const ok = ['全绿了，你看', '三处都改完', '跑完 300 句', '备份做好了', '市场提交成功了', '包发出去了', '测试都过了', '已经推上去了', '文档写完了', '数据对齐了']
const short = ['行', '嗯', '知道了', '好', '可以', '就这样']

const out = []
for (const b of bad) for (const s of short) out.push({ turns: [{ who: 'me', text: b }, { who: 'him', text: s }], b: 'displeased' })
for (const o of ok) for (const s of short) out.push({ turns: [{ who: 'me', text: o }, { who: 'him', text: s }], b: 'calm' })

const extra = [
  [['这个已经跑通了', '真的假的'], 'curious'],
  [['我保证不会再挂', '真的假的'], 'anxious'],
  [['还有两分钟', '快点'], 'urge'],
  [['已经好了', '快点'], 'urge'],
  [['我把表删了', '你行不行'], 'displeased'],
  [['都测过了', '你行不行'], 'displeased'],
  [['还没弄完', '算了'], 'dejected'],
  [['弄完了你看', '算了'], 'dejected'],
  [['这个方案行', '会崩吗'], 'anxious'],
  [['我没测过', '会崩吗'], 'anxious'],
  [['全部通过了', '漂亮'], 'happy'],
  [['又挂了', '漂亮'], 'calm'],
  [['今晚干完了', '辛苦'], 'tender'],
  [['我先去忙', '辛苦'], 'tender'],
  [['都弄好了', '我生气了'], 'declared'],
  [['我搞砸了', '我生气了'], 'declared'],
]
for (const [pair, b] of extra) {
  out.push({ turns: [{ who: 'me', text: pair[0] }, { who: 'him', text: pair[1] }], b })
}

writeFileSync('tests/emotion-multiturn.jsonl', out.map((o) => JSON.stringify(o)).join('\n') + '\n', 'utf8')
console.log('  多轮用例：' + out.length + ' 组')
