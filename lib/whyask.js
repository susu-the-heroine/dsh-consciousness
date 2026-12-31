/**
 * 「他在问原因吗」——这一个判据原来在四个地方各写一份正则，字表还不一样。
 * ==========================================================================
 * 用处：问「为什么…」的时候，别把它当「在找一个没记过的值/东西」去拒答。
 * 实测那条被拒 58 次的话：「他问我几点的时候我为什么答不上来」——它在问缘由。
 *
 * 两档：
 *   isWhyAsk    核心问法（为什么/为啥/怎么会/咋会/什么原因/是怎么回事/咋回事）
 *   isWhySoft   更宽（多认「怎么/咋」），只给「要数值」那道闸用——那一档本来就该更宽松
 * 开关沿用原来的：C2_WHY_OPEN / C2_WHY_SOFT，设成 0 就退回旧行为。
 */

const WHY_CORE = /为什么|为啥|怎么会|咋会|什么原因|是怎么回事|咋回事/
const WHY_BROAD = /为什么|为啥|怎么会|咋会|什么原因|是怎么回事|咋回事|怎么|咋/

/** 核心问法：问缘由的句子不该被当成「没记过」。C2_WHY_OPEN=0 可关。 */
export function isWhyAsk(q) {
  if (String(process.env.C2_WHY_OPEN || '1') === '0') return false
  return WHY_CORE.test(String(q || ''))
}

/** 更宽的问法（多认「怎么/咋」）：只给「问数值」那道闸用。C2_WHY_SOFT=0 可关。 */
export function isWhySoft(q) {
  if (String(process.env.C2_WHY_SOFT || '1') === '0') return false
  return WHY_BROAD.test(String(q || ''))
}
