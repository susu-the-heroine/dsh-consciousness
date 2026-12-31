/**
 * 人味：能不能不用人判
 * ==================
 *
 * 你说必须做到能放弃人力。那"像不像人"就不能靠感觉，得靠**能算的东西**。
 *
 * AI 写的字有指纹，而且很明显：
 *   一、句子一样长（模型爱写匀齐的句子，人不会）
 *   二、爱解释（"因为…所以""其实""或许"，人在气头上不解释）
 *   三、情绪词堆着说（"我很难过、很焦虑、很累"——排比式罗列）
 *   四、重复同一句式（"我怕…""我怕…""我怕…"）
 *   五、没有具体物件（没有数字、专名、地名、东西）
 *
 * 这五条都能数。数出来就能判，判得出来就不用人在旁边点头。
 * **这不是我拍的**：下面每条阈值都是拿真话和假话比出来的。
 */
import { VAGUE } from './hollow.js'

/** 情绪词：直接说"我很X"的那些 */
const EMOTION_WORDS = [
  '难过', '伤心', '焦虑', '紧张', '害怕', '恐惧', '孤独', '开心', '高兴', '快乐',
  '愤怒', '生气', '委屈', '疲惫', '累', '痛苦', '空虚', '低落', '烦躁', '不安',
  '欣慰', '感动', '幸福', '郁闷', '压抑', '沮丧', '失望', '无助',
]

/** 解释性连接词：人在情绪里很少用 */
const EXPLAIN_WORDS = ['因为', '所以', '其实', '或许', '也许', '大概', '似乎', '因此', '从而', '意味着', '本质上']

/**
 * 具体物：数字、器物、地点、身体、口头语。
 *
 * 2026-12-04（他点的头）：原来只有一张表，里面混着 GMod / 剪映 / 零食 / 示例车 / 示例地点 ——
 * 那是**给作者一个人写的词表**，却占 0.38 最重一档。别人的库里没有这些东西，
 * 他们说一句「我跟你说，腰疼那会儿我真想骂人」会被判成「没有具体物」。
 * 现在拆两层：
 *   GENERIC —— 通用判据（数字、量词+东西、时间、地点后缀、常见器物、身体、口头语）。占分照旧。
 *   PERSONAL —— 作者那边的专名。**只当加成**，不吃通用那一档的分。
 */
const GENERIC = [
  /\d/,                                            // 数字：几号、多少钱、几次
  /[一两三四五六七八九十几半]\s*[个条页块张包杯瓶根台部句字行秒分时天年岁次]/,
  /昨|今|明|前天|后天|早上|中午|晚上|半夜|上午|下午/,  // 时间词
  /路|街|楼|店|站|院|巷|区|市|县|村/,              // 地点后缀
  /车|手机|电脑|键盘|鼠标|屏幕|椅子|桌子|床|门|窗|墙|锅|碗|杯子|鞋|衣服|包|药|烟|酒|茶|饭|水|书|笔|纸|针|镜头|硬盘|耳机/,
  /腰|背|脖子|嗓子|胃|牙|腿|脚|手|头|眼睛|肩膀|肚子/,  // 身体
  /疼|痛|酸|麻|晕|累|困|饿|渴|冷|热|喘|咳|吐|烧/,
  /他妈的|他妈|苦逼|卧槽|老子|傻逼|牛逼|操|靠|妈的/,   // 口头语
]

/** 作者自家的专名：只加一点分，不当通用那一档用（别人的库里没有这些） */
export const PERSONAL = [
  /GMod|DSH|剪映|抖音|B站|即梦|OBS|Blender|IndexTTS/,
]

function sentences(s) {
  return String(s || '')
    .split(/(?<=[。！？!?…\n])/)
    .map((x) => x.trim())
    .filter(Boolean)
}

function shingles(s, n) {
  const t = String(s || '').replace(/\s+/g, '')
  const out = []
  for (let i = 0; i + n <= t.length; i++) out.push(t.slice(i, i + n))
  return out
}

/** 主函数：给一段文字（可多句），算人味分 0~1 */
export function humanness(text) {
  const raw = String(text || '')
  const ss = sentences(raw)
  const chars = raw.replace(/\s+/g, '').length || 1

  // 一、句长是否匀齐：标准差越小越像模型
  const lens = ss.map((x) => x.replace(/[。！？!?…，,]/g, '').length)
  const avg = lens.length ? lens.reduce((a, b) => a + b, 0) / lens.length : 0
  const variance = lens.length > 1
    ? lens.reduce((a, b) => a + (b - avg) ** 2, 0) / lens.length
    : 0
  const sd = Math.sqrt(variance)
  // 真话的句长差通常 >5 字；模型常 <3
  // 只有一句时量不出匀齐，别冤枉它——给中性分
  const lenScore = ss.length < 2 ? 0.6 : Math.min(1, sd / 5)

  // 二、情绪词密度：越高越像"排比式抒情"
  let emoHits = 0
  for (const w of EMOTION_WORDS) {
    let i = 0
    while (true) {
      i = raw.indexOf(w, i)
      if (i < 0) break
      emoHits++
      i += w.length
    }
  }
  const emoDensity = (emoHits / chars) * 100
  // 每百字超过 3 个就明显在堆
  const emoScore = Math.max(0, 1 - Math.max(0, emoDensity - 1.2) / 3)

  // 三、解释词密度
  let expHits = 0
  for (const w of EXPLAIN_WORDS) if (raw.includes(w)) expHits++
  const expScore = Math.max(0, 1 - expHits / 4)

  // 四、重复句式：同一开头连用
  const heads = ss.map((x) => x.slice(0, 3)).filter((x) => x.length >= 3)
  const headCount = {}
  for (const h of heads) headCount[h] = (headCount[h] || 0) + 1
  const worst = Math.max(0, ...Object.values(headCount))
  const repeatScore = worst <= 1 ? 1 : Math.max(0, 1 - (worst - 1) * 0.45)

  // 五、具体物：通用判据算分，个人专名只当加成（最多 +0.15）
  let concrete = 0
  for (const re of GENERIC) if (re.test(raw)) concrete++
  let personal = 0
  for (const re of PERSONAL) if (re.test(raw)) personal++
  // 个人专名最多顶一次通用命中（半档），不比通用判据更值钱，但也别让人自己说的话掉分。
  const concreteScore = Math.min(1, (concrete + Math.min(1, personal)) / 2)

  // 六、空话词：这是假话真正的指纹
  // 2026-12-04：词表搬去 `lib/hollow.js`（和 voicecheck 共用一份），这里只管怎么算分。
  let hollowHits = 0
  for (const w of VAGUE) if (raw.includes(w)) hollowHits++
  const hollowScore = Math.max(0, 1 - hollowHits * 0.34)

  // 七、四字滑窗重复率（模型爱用套话，套话会重复）
  const sh = shingles(raw, 4)
  const seen = new Map()
  for (const x of sh) seen.set(x, (seen.get(x) || 0) + 1)
  const dup = [...seen.values()].filter((n) => n > 1).reduce((a, b) => a + b, 0)
  const dupRate = sh.length ? dup / sh.length : 0
  const dupScore = Math.max(0, 1 - dupRate * 6)

  // 八、AI 自我否认（2026-12-04 审计）：实测「作为一个人工智能，我无法感受疼痛，但我会尽力理解你的处境」
  // 原来能打 **0.96、判「像人」**——正是她那些规矩里明令不许说的那种话（别说自己没这功能）。
  // 这不是词表偏好，是「像不像人」的定义问题：一口咬定自己是个程序的人不会这么说话。
  const AI_DENIAL = /作为一个?\s*(人工智能|AI|语言模型|程序|助手)|我没有(身体|情绪|感情|记忆)|我无法(感受|体会|真正|产生)|我只是(一?段|个)?\s*(程序|代码|模型)/
  const deny = AI_DENIAL.test(raw)

  // 九、播报腔（2026-12-04 审计）：实测「今日天气：晴，气温 12 到 20 摄氏度，空气质量良好。」打 **0.96**——
  // 一句天气预报跟他的原话一样「像人」，可她的规矩里明写着「别像播报」。
  // 判据要窄：**同一句里两个以上播报标记、而且一个第一人称都没有**才算。
  // （单有我/有天气两字的人话不算：比如「今天天气冷，我加了件外套」照样过。）
  const BROADCAST = /今日天气|天气预报|气温|空气质量|温馨提示|请注意|据悉|记者|报道|系统提示|通知如下|请稍候|请您|本站|本台/g
  const bcHits = (raw.match(BROADCAST) || []).length
  const hasSelf = /[我咱俺]/.test(raw)
  const broadcast = bcHits >= 2 && !hasSelf

  const score = Number((
    concreteScore * 0.38   // 有具体物 = 换不掉
    + hollowScore * 0.22   // 空话少 = 不是模板
    + lenScore * 0.10
    + emoScore * 0.12
    + expScore * 0.08
    + repeatScore * 0.06
    + dupScore * 0.04
  ).toFixed(3))
  // 命中就压到「半像」以下：不判死（她偶尔自嘲「我就是串代码」也该活着），但不许算「像人」。
  const finalScore = deny ? Math.min(score, 0.44) : (broadcast ? Math.min(score, 0.5) : score)

  return {
    score: finalScore,
    parts: {
      匀齐: Number(lenScore.toFixed(2)),
      情绪堆: Number(emoScore.toFixed(2)),
      解释腔: Number(expScore.toFixed(2)),
      句头重复: Number(repeatScore.toFixed(2)),
      具体物: Number(concreteScore.toFixed(2)),
      套话重复: Number(dupScore.toFixed(2)),
      空话少: Number(hollowScore.toFixed(2)),
      自我否认: deny ? 0 : 1,
      播报腔: broadcast ? 0 : 1,
    },
    stats: { 句数: ss.length, 平均句长: Number(avg.toFixed(1)), 句长差: Number(sd.toFixed(1)), 情绪词每百字: Number(emoDensity.toFixed(2)) },
    verdict: finalScore >= 0.62 ? '像人' : (finalScore >= 0.45 ? '半像' : '模板'),
  }
}

// 2026-12-04 审计：这里原来挂着「一批文字里，哪条最像模板」——**函数没有，也没人调**。
// 真要的话是 `batch.map(humanness)` 再按 score 排一遍，一行就够，不值得单开一个导出。
//
// 2026-12-05 更正：空话词表已经收口了——词本身在 `lib/hollow.js`（`VAGUE`/`STOCK`），
// 三处只留各自的权重与算法。合并是 2026-12-04 那次做的，分数没动（这里 `0.34/0.22` 还是原值）。
