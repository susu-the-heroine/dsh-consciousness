/**
 * 答前总闸：主体-谓词覆盖（G17，2026-12-28）
 * =========================================
 * 问题（内部 118 题评测 N01-N08，无答案 2/8）：
 *   「他养过蜥蜴吗」靠「养」撞到猫卡；「他最喜欢的乐队是哪支」靠「喜欢」撞到民谣卡；
 *   「他有没有当过兵」靠「有没有」撞到熬夜卡。闸门只在候选=0/形状对不上时才拒，
 *   于是“沾边但主体根本不在库里”的问句会硬答。
 *
 * 判据（保守）：
 *   1) 问句切成「内容段」：去掉代词/语气词/疑问词/时间词/泛动词/改口元词；
 *      每个剩余段若≥2字且整段不在库里，且它的相邻二字切片也不在库里 → 记一个 unknown 内容词；
 *   2) 只要问句里还有任何一个**库里能对上的实词**（内容段命中、或 unknown 段里包含命中的二字切片、
 *      或问句同义扩展里有命中），就算“有内容词对上”，不拦；
 *   3) 只有「有 unknown 内容词」且「一个能对上的实词都没有」→ 判没记过（hold）。
 *
 * 例子：
 *   他养过蜥蜴吗 → 段：养(泛) / 蜥蜴(unknown)；无实词命中 → hold
 *   他最喜欢的乐队是哪支 → 喜欢(泛) / 乐队(unknown)；无实词命中 → hold
 *   他养的猫叫什么 → 养(泛) / 猫(命中)；unknown=[] → 放行
 *   他手机尾号多少 → 手机尾号(整段unknown，但 手机/尾号 命中) → 算有实词 → 放行
 *   他有什么忌口 → 忌口(unknown)；同义扩展「不吃」命中 → 放行（配合 SYNONYMS）
 *
 * 只给个人记忆库、且库不大时用（大库/外来文档库不走；调用方控制）。
 * 纯函数、不读写盘；hay 可按 points 数组身份缓存。
 */
import { expandQuery } from './text.js'

/** 语气/结构助词：切段符（切掉不当前后内容） */
const SPLIT_CHARS = new Set('的了吗呢啊吧嘛呀哦着过得地之其')
/** 代词：切段符（单独出现时无内容） */
const PRONOUN_CHARS = new Set('他她我你它咱')
/** 单字泛动词/副词/指示/量词：整段只剩它时忽略；不切段（避免拆坏“上海/下午”这类词） */
// 注意：不把「上/下/前/后/里/外/中/内」当可剥的泛字——「上线/下午/前台/后面/里面」这些是实词开头，
// 剥掉会变成「线日期」这种残词（U03「上线日期改过吗」因此被答前闸误拦过一次）。
// 注：不把「名」当可剥泛字——「真名」剥成「真」会撞出一堆无关卡（F02/F04 的 叫什么 问法）。
const GENERIC_SINGLE = new Set('是有在叫做去来说要会能想爱看听吃喝买穿用开住打玩学干换搬养当过给让把被和跟与对从到这那个只条张件位次种样点些多少几好坏大小新旧最很太都就也还又再才刚已曾每哪谁啥怎')
/** 多字功能词/泛词/时间词/改口元词：整段替换为空格（先长后短） */
const FUNC_WORDS = [
  '什么时候', '为什么', '怎么样', '可不可以', '有没有', '是不是', '会不会', '能不能', '要不要', '是不是',
  '什么', '怎么', '为什么', '为啥', '哪里', '哪儿', '哪个', '哪些', '哪支', '哪件', '哪天', '哪年', '哪句',
  '多少', '几个', '几点', '几号', '几时', '如何', '咋样', '怎样', '干嘛', '对吗', '啥',
  '咱们', '我们', '你们', '他们', '对方', '用户', '自己', '一下', '一些', '一般', '平时', '经常', '总是', '已经',
  '现在', '目前', '以前', '之前', '原来', '后来', '最后', '上次', '那次', '今天', '昨天', '明天', '刚才',
  '去年', '前年', '今年', '明年', '上周', '上个月', '这个月', '每天', '每年', '每周', '当时', '那时候',
  '改口', '改过', '改了吗', '改没改', '更正', '作废', '旧说法', '旧值', '旧卡', '旧口径', '接替', '旧计划',
  '还算数', '算数', '兑现', '做到', '完成', '有没有做到', '算不算', '能不能算', '是不是', '到底',
  '为什么', '多久', '多长时间', '几点钟', '哪个', '哪一', '哪件', '哪次',
  '喜欢', '讨厌', '最爱', '最喜欢', '最', '很', '太', '都', '就', '也', '还', '又', '再', '才', '刚',
  '那个', '这个', '这些', '那些', '一个', '一样', '一点',
]
const FUNC_SORTED = [...new Set(FUNC_WORDS)].sort((a, b) => b.length - a.length)
const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const FUNC_RE = new RegExp(FUNC_SORTED.map(esc).join('|'), 'g')

/** 日期/时间字面（12月20日、11月11日、去年十月、3月14日、10:30）不参与内容判断 */
const DATE_RE = /\d{1,4}\s*[年月日号点时分秒]|\d{1,2}\s*[:：]\s*\d{2}|[一二三四五六七八九十]+\s*[月日号点]|双十一/g

/**
 * 把问句切成内容段。
 * @returns {string[]} 内容段（保留单字段，调用方判断是否泛词/未知）
 */
export function contentRuns(query) {
  let s = String(query || '')
  s = s.replace(DATE_RE, ' ')
  s = s.replace(FUNC_RE, ' ')
  // 标点、空白、ASCII 分隔符 → 切段
  s = s.replace(/[\s，。、！？；：""''（）()《》【】\[\],.!?;:'"`~·…—\-_/\\|+&<>@#￥$%^*=]+/g, ' ')
  // 代词/助词也当切段符；单字泛词不切（避免拆坏合成词）
  let out = ''
  for (const ch of s) out += (SPLIT_CHARS.has(ch) || PRONOUN_CHARS.has(ch)) ? ' ' : ch
  // 保留 ASCII 单词（App/int4/RVC/3B…）与中文段；再把纯泛单字段删掉
  const runs = []
  for (const raw of out.split(/\s+/)) {
    let t = raw.trim()
    // 去掉段首/段尾的泛单字（会弹钢琴→弹钢琴、初恋叫→初恋、搬去哪→空、说要把书房…→书房…）
    while (t.length >= 2 && (GENERIC_SINGLE.has(t[0]) || SPLIT_CHARS.has(t[0]) || PRONOUN_CHARS.has(t[0]))) t = t.slice(1)
    while (t.length >= 2 && (GENERIC_SINGLE.has(t[t.length - 1]) || SPLIT_CHARS.has(t[t.length - 1]) || PRONOUN_CHARS.has(t[t.length - 1]))) t = t.slice(0, -1)
    t = t.trim()
    if (!t) continue
    if (t.length === 1 && (GENERIC_SINGLE.has(t) || SPLIT_CHARS.has(t) || PRONOUN_CHARS.has(t))) continue
    // 纯数字段（含 3B 这类字母数字混排保留；纯数字忽略）
    if (/^[0-9]+$/.test(t)) continue
    runs.push(t)
  }
  return [...new Set(runs)]
}

/** 按 points 数组身份缓存 hay（title+text+alias+entities 拼接）。 */
const _hayCache = new WeakMap()
export function hayOf(points) {
  if (!Array.isArray(points)) return ''
  const hit = _hayCache.get(points)
  if (hit != null) return hit
  let hay = ''
  try {
    for (const p of points) {
      if (!p || p.dead || p.archived) continue
      hay += String(p.title || '') + '\u0001' + String(p.text || '') + '\u0001' + String(p.alias || '') + '\u0001' + (Array.isArray(p.entities) ? p.entities.join(' ') : '') + '\u0002'
    }
  } catch {}
  _hayCache.set(points, hay)
  return hay
}

/**
 * 答前覆盖判定。
 * @param {string} query
 * @param {string[]} points 原始 points 数组（内部跳过 dead/archived）
 * @param {object} [opts] { hay?: string, noExpand?: boolean }
 * @returns {{hold:boolean, unknown:string[], present:string[], strong:boolean, runs:string[]}}
 */
export function answerability(query, points, opts = {}) {
  const q = String(query || '').trim()
  const empty = { hold: false, unknown: [], present: [], strong: false, runs: [] }
  if (!q) return empty
  const hay = opts.hay != null ? String(opts.hay) : hayOf(points)
  if (!hay) return empty
  const runs = contentRuns(q)
  if (!runs.length) return { ...empty, runs }
  const unknown = []
  const present = []
  let strong = false
  for (const r of runs) {
    if (r.length === 1 && GENERIC_SINGLE.has(r)) continue
    if (hay.includes(r)) {
      present.push(r); strong = true
      continue
    }
    // 整段不在库里：看它的连续二字切片（≥2 字）有没有命中的
    let partial = ''
    if (r.length >= 3) {
      for (let i = 0; i + 1 < r.length; i++) {
        const bg = r.slice(i, i + 2)
        if (GENERIC_SINGLE.has(bg[0]) && GENERIC_SINGLE.has(bg[1])) continue
        if (hay.includes(bg)) { partial = bg; break }
      }
    }
    if (partial) { present.push(partial); strong = true }
    else unknown.push(r)
  }
  // 同义扩展：问句里的同义词（如 忌口→不吃）也算内容命中
  if (!opts.noExpand) {
    try {
      for (const x of expandQuery(q)) {
        if (String(x).length >= 2 && hay.includes(x)) { strong = true; break }
      }
    } catch {}
  }
  return { hold: unknown.length > 0 && !strong, unknown, present, strong, runs }
}

export default { contentRuns, hayOf, answerability }
