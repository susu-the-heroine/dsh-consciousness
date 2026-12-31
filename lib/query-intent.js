/**
 * 问句意图重排（通用规则；不写私人称呼、卡号、评测题号）。
 *
 * 只做几件可解释的小事：
 * - 给“后来/兑现/作废/旧账/为什么不能”类问句里的更正卡加一个小分，并把“改口/作废”标进 why；
 * - 问“认人/识别口径”时，把标题写着“输入痕迹/不能叫认得人”的口径边界卡抬一点；
 * - 问“称呼/真名”时，只标旗不加分，排序题排除；
 * - 问“第一笔 + 首日”时只标旗不加分，让同组数据卡留在直答上下文里；
 * - 问“谁先谁后/排序”，且问句带日期或真名/署名/定律时，把标题里同日期的发布/上线事件卡顶上来；
 * - 问“两个日期上线的两个项目分别是什么”时，把生日落在问句日期的项目卡顶上来。
 *
 * 私人称呼从 lib/personal-terms.js 的配置读取（C2_PERSONAL_TERMS / C2_PERSONAL_NAMES / 配置文件）；
 * 没配时只认通用的「叫我/叫他 <任意称呼>」，不把某个人名写死在代码里。
 */
import { nameTerms } from './personal-terms.js'

const QUERY_RE = [
  /后来.*(?:兑现|作废|改口|怎么样了)/,
  /兑现了吗|什么时候作废|作废的/,
  /旧账.*(?:催|按|翻|提)/,
  /为什么现在.*不能/,
  /现在.*(?:怎么处理|还能按|还能催|还能叫)/,
  /为什么.*不能.*(?:说|算).*(?:公开|流量|验证|市场)/,
  /能(?:算|说明).*(?:公开|流量|验证|市场)/,
  /算不算|能不能算|算得上|是否算/,
]

// 只认“明确更正/作废”的卡；不许拿“已经/后来/不再/别叫”这种泛词撒网。
const CARD_RE = /作废|改口|更正|纠正|改拍|旧账|没兑现|不是[^。；，]{0,10}(?:公开|测试|流量|真名)/

export function isCorrectionQuery(query) {
  const q = String(query || '')
  return QUERY_RE.some((re) => re.test(q))
}

export function correctionBoost(query, p) {
  if (!isCorrectionQuery(query)) return { boost: 0, why: '' }
  // 只看标题：标题里写“更正/作废/改拍”的才是更正卡；
  // 正文里顺带出现“后来/不再”的老卡不能吃加分。
  const s = String((p && p.title) || '')
  if (!CARD_RE.test(s)) return { boost: 0, why: '' }
  return { boost: 0.4, why: '改口/作废' }
}

// 认人/识别口径：问“认人/认得人/怎么认”时，把讲“输入痕迹/口径边界”的卡抬一点。
const RECOG_Q = /认人|认得人|认脸|识人|认输入痕迹/
const RECOG_T = /输入痕迹|不能叫.*认|认人.*(?:口径|边界|不能|不算)/

// 称呼/真名：只标旗、不加分，不动排序；排序题排除。
const NAME_Q = /称呼|真名|怎么叫|叫他什么|叫什么/
const ORDER_Q = /谁先|先后|排序|先.*还是/

const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// 称呼卡标题：认「叫我/叫他 + 称呼」或「别叫…真名」。
// 私人称呼不写死在代码里：配置了就只认配置里的名字；没配时仍认通用的「叫我/叫他 <任意称呼>」。
let _nameTRe = null
let _nameTKey = ''
function nameTitleRe() {
  const names = nameTerms()
  const key = names.join('\u0001')
  if (_nameTRe && key === _nameTKey) return _nameTRe
  _nameTKey = key
  const who = names.length ? `(?:${names.map(escapeRe).join('|')})` : '[^\\s，。；、]{1,12}'
  _nameTRe = new RegExp(`(?:叫我|叫他)${who}|别叫.*真名`)
  return _nameTRe
}

// 两笔钱：问“第一笔和首日各多少”时，只标旗不加分，让同组数据卡一起留在直答上下文里。
const MONEY_Q = /第一笔.*(?:和|与|跟).*首日|首日.*(?:和|与|跟).*第一笔|第一笔和首日|各多少/
const MONEY_T = /第一笔|首日/

// 排序事件：问“谁先谁后/排序”且带日期（或真名/署名/定律，或配置的称呼）时，
// 把标题里同日期的“发布/上线/正式发布”事件卡顶上来。
const ORDER_EVENT_Q = /谁先|先后|排序|先.*还是/
const ORDER_EVENT_WORDS = /真名|署名|定律/
const EVENT_TITLE_WORDS = /正式发布|发布|上线|揭晓|定律/
const EVENT_DATE_TITLE = /^\s*(?:(\d{4})[-/年]\s*)?(\d{1,2})[-/月]\s*(\d{1,2})\s*日?/
const QUERY_DATE_RE = /(?:(\d{4})\s*[-/年]\s*)?(\d{1,2})\s*[-/月]\s*(\d{1,2})\s*日?/g

function queryMonthDays(query) {
  const out = []
  const q = String(query || '')
  for (const m of q.matchAll(QUERY_DATE_RE)) {
    const mo = Number(m[2])
    const da = Number(m[3])
    if (mo >= 1 && mo <= 12 && da >= 1 && da <= 31) out.push(`${mo}-${da}`)
  }
  return [...new Set(out)]
}

function titleMonthDay(title) {
  const m = String(title || '').match(EVENT_DATE_TITLE)
  if (!m) return ''
  const mo = Number(m[2])
  const da = Number(m[3])
  if (mo < 1 || mo > 12 || da < 1 || da > 31) return ''
  return `${mo}-${da}`
}

export function isOrderEventQuery(query) {
  const q = String(query || '')
  if (!ORDER_EVENT_Q.test(q)) return false
  if (ORDER_EVENT_WORDS.test(q)) return true
  if (queryMonthDays(q).length > 0) return true
  const names = nameTerms()
  return names.length > 0 && names.some((n) => q.includes(n))
}

/**
 * 事件卡：标题带事件词；问句有日期时，标题日期必须和问句里某一天相同；
 * 问句没日期时只认“正式发布/揭晓”这种明确事件卡。第二个参数供“同日”判断，缺省按旧口径。
 */
export function isOrderEventCard(p, query = '') {
  const title = String((p && p.title) || '')
  if (!EVENT_TITLE_WORDS.test(title)) return false
  const qds = queryMonthDays(query)
  if (qds.length) {
    const td = titleMonthDay(title)
    return !!td && qds.includes(td)
  }
  return /正式发布|揭晓/.test(title)
}

// 双日期/双项目：问“12 月 8 日和 12 月 12 日上线的两个项目分别是什么”，
// 把生日落在问句日期、标题是上线/发布/定律的项目卡顶上来。
const TWO_DATE_TITLE = /上线|发布|定律/
export function twoDateBoost(query, p) {
  const q = String(query || '')
  if (!/(?:项目|上线|发布|定律)/.test(q) || !/(?:分别|各|两个)/.test(q)) return { boost: 0, why: '' }
  const ds = queryMonthDays(q)
  if (ds.length < 2) return { boost: 0, why: '' }
  const title = String((p && p.title) || '')
  const born = Number(p && p.born) || 0
  if (!born || !TWO_DATE_TITLE.test(title)) return { boost: 0, why: '' }
  const d = new Date(born)
  const md = (d.getMonth() + 1) + '-' + d.getDate()
  if (!ds.includes(md)) return { boost: 0, why: '' }
  return { boost: 0.9, why: '双日期/双项目' }
}

export function intentBoost(query, p) {
  const q = String(query || '')
  const c = correctionBoost(q, p)
  if (c.boost) return c
  const title = String((p && p.title) || '')
  if (RECOG_Q.test(q) && RECOG_T.test(title)) return { boost: 0.4, why: '认人/输入痕迹' }
  if (NAME_Q.test(q) && !ORDER_Q.test(q) && nameTitleRe().test(title)) return { boost: 0, why: '称呼/真名', flag: true }
  if (MONEY_Q.test(q) && MONEY_T.test(title)) return { boost: 0, why: '第一笔/首日', flag: true }
  if (isOrderEventQuery(q) && isOrderEventCard(p, q)) return { boost: 2.2, why: '顺序事件' }
  const td = twoDateBoost(q, p)
  if (td.boost) return td
  return { boost: 0, why: '' }
}

export function isCorrectionWhy(why) {
  return Array.isArray(why) && why.some((w) => String(w).includes('改口/作废'))
}
