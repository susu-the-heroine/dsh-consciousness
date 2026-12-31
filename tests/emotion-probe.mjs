// 留出探针：这 60 句我改规则时没看过，专门用来量真实水平
import { readFileSync } from 'node:fs'
import { appraise } from '../lib/appraise.js'

const probe = [
  ['irritated', '你这活儿干得也太糙了'],
  ['irritated', '我让你改的是这个吗'],
  ['irritated', '又给我整这出'],
  ['irritated', '别在这儿混时间'],
  ['irritated', '我说了多少次了'],
  ['urge', '能不能快一点'],
  ['urge', '都几点了'],
  ['urge', '我等着呢'],
  ['low', '今天啥也没干成'],
  ['low', '脑子是糊的'],
  ['low', '没一点劲头'],
  ['low', '干完这个就想躺下'],
  ['collapse', '我真快撑不住了'],
  ['collapse', '别问了 我想静静'],
  ['dejected', '你说啥就是啥吧'],
  ['dejected', '本来也没指望'],
  ['dejected', '行 我少说两句'],
  ['anxious', '这玩意儿真不会挂吧'],
  ['anxious', '你确定这样发没事'],
  ['anxious', '我总觉得哪儿不对'],
  ['curious', '这块是怎么跑起来的'],
  ['curious', '给我说说思路'],
  ['curious', '还有别的写法没'],
  ['curious', '这数字咋来的'],
  ['tender', '你早点弄完歇着'],
  ['tender', '我给你倒杯水'],
  ['tender', '别急 我一直在这儿'],
  ['tender', '你腰还撑得住吗'],
  ['happy', '这次是真成了'],
  ['happy', '嘿嘿 不错'],
  ['happy', '总算没白折腾'],
  ['happy', '这波值了'],
  ['calm', '嗯 那就这样'],
  ['calm', '行 我看着'],
  ['calm', '你先弄 我不催'],
  ['calm', '收到 等我回'],
  ['declared', '我这两天有点低落'],
  ['declared', '我这会儿挺烦的'],
  ['declared', '我状态不太好'],
  ['irritated', '你是不是根本没看'],
  ['irritated', '这也能叫完成'],
  ['low', '有点提不起兴趣'],
  ['low', '干啥都没意思'],
  ['anxious', '万一发出去被拒呢'],
  ['curious', '它凭什么这么判'],
  ['tender', '别一个人闷着'],
  ['tender', '有我呢 别慌'],
  ['happy', '这版看着就舒服'],
  ['dejected', '说了你也不听'],
  ['dejected', '就这样吧 随它去'],
  ['collapse', '眼泪差点下来'],
  ['urge', '还有几分钟'],
  ['urge', '别磨了 快点'],
  ['calm', '不急 你慢慢来'],
  ['calm', '好 我知道了'],
  ['irritated', '你脑子里装的什么'],
  ['low', '累得不想说话'],
  ['tender', '记得吃点东西'],
  ['curious', '这功能怎么关'],
  ['anxious', '会不会崩啊'],
]

const ACC = { irritated: ['angry', 'displeased', 'urge'], low: ['low', 'collapse', 'dejected'], dejected: ['dejected', 'low'] }
const ok = (b, g) => (ACC[b] || [b]).includes(g)

let hit = 0
const wrong = []
for (const [b, t] of probe) {
  const r = appraise({ text: t })
  if (ok(b, r.bucket)) hit++
  else wrong.push({ b, t, g: r.bucket, why: r.reasons })
}
console.log('  留出探针：' + hit + '/' + probe.length + ' = ' + (100 * hit / probe.length).toFixed(1) + '%')
console.log('  错例：')
for (const w of wrong) console.log('    ' + w.b.padEnd(9) + '→ ' + w.g.padEnd(10) + w.t + '  ' + (w.why || []).join('/'))
