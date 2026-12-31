/**
 * R-P1-05 · 组合题执行器（count / compare / order / check / conditional / path）
 * =================================================================================
 * 读时纯函数：槽位化查询 → 证据选件/缺件 → multi-card lock → 缺口交 answerPolicy。
 * 不训练、不写库、不调模型、不引外部依赖；不改原排序（只给必需件补位/锁位）。
 * 每轮预算：≤5 卡/≤6 句且组合栏 ≤700 字符（estimateTokens=chars/2 → ≤350 token）；
 * 只对组合题触发；普通题（composeNeed 返回 null）零改动。
 *
 * 开关：
 *   DSH_COMPOSE=0|off        完全回退（不选件、不锁卡、不注入组合栏）
 *   DSH_COMPOSE=shadow       只计算并写审计/返回字段，不改展示与答法
 *   DSH_COMPOSE 未设/1/on    启用（显式；默认仍 shadow，on / on+gate 都未过 L1）
 *   C2_COMPOSE_GATE=shadow   槽位化词闸只影子记账（默认）
 *   C2_COMPOSE_GATE=on|1     槽位化词闸实际参与词闸
 *   C2_COMPOSE_GATE=0        槽位化词闸关闭
 */
import { relevantCards } from './answer-checklist.js'

const CN_NUM = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 百: 100, 千: 1000 }

function cnToNum(s) {
  const t = String(s || '')
  if (/^\d/.test(t)) return Number(t)
  let total = 0, cur = 0
  for (const ch of t) {
    const n = CN_NUM[ch]
    if (n === undefined) continue
    if (n >= 10) { cur = (cur || 1) * n; if (n >= 100) { total += cur; cur = 0 } } else cur += n
  }
  return total + cur
}

const norm = (s) => String(s || '').replace(/\s+/g, '').toLowerCase()
// 性能：raw/hay 按卡对象缓存（检索热路径里会反复扫同一批卡）；卡片对象被替换才失效。
const _txtCache = new WeakMap()
function _txtOf(p) {
  if (!p || typeof p !== 'object') return { raw: '', hay: '' }
  let v = _txtCache.get(p)
  if (v) return v
  const raw = String(p.title || '') + ' ' + String(p.text || '') + ' ' + String(p.alias || '')
  v = { raw, hay: norm(raw) }
  try { _txtCache.set(p, v) } catch {}
  return v
}
const rawOf = (p) => _txtOf(p).raw
const hayOf = (p) => _txtOf(p).hay

const KEY_CHARS = new Set('录拍写改发签催停抽烟酒戒看买做去'.split(''))
const STOP_CHARS = new Set('他她它我你咱们的那这那个些只场次件条项位名人天周月年时点多少几第什么哪谁吗呢吧啊呀了着过在是有会能可以要和与跟及或而但就都也不没被把给对向从到为让使上下里中前后左右东西南北'.split(''))
function isStopGram(g) {
  if (!g) return true
  if (g.length === 1) return true
  let all = true
  for (const ch of g) if (!STOP_CHARS.has(ch)) { all = false; break }
  return all
}

function cleanResidual(q, exclude) {
  let s = String(q || '')
  s = s.replace(/除了.{1,24}?(?:第[二三四五2-5][高低大小多少]?|最[高低大小]|之外|以外|那条|这个|这条|，|,|$)/g, ' ')
  s = s.replace(/[《》「」『』“”"'（）()【】\[\]？?！!。，,、；;：:]/g, ' ')
  const STEPS = [
    /(?:请问|说说|告诉我|一下|到底|究竟|后来|现在|之前|以后|曾经|当时|那事|这事|这件事|那件事)/g,
    /(?:一共|总共|共计|合计|共)/g,
    /(?:多少|几轮|几段|几个|几次|几件|几条|几项|几位|几家|几座|几招|几步|几天|几周|几个月|几年|多久|多大|第几)/g,
    /(?:第一次|第二次|第三次|第二高|第三高|第四高|最高|最低)/g,
    /(?:哪条|哪个|哪一|哪些|哪里|哪天|哪年|哪段|哪轮|谁先谁后|谁先|哪个先|顺序|先后|隔了|隔多久|怎样|怎么办|怎么)/g,
    /(?:是不是|有没有|是否|算不算|能不能|可不可以|给不给|让不让|许不许|戒没戒)/g,
    /(?:做了|做过|发过|发了|改过|改了|写过|写了|录了|拍了|去了|要录|要拍)/g,
    /(?:如果|要是|假如|假设|假使|倘若|若不是|要不是|还会|会)/g,
    /(?:吗|呢|吧|啊|的|了|着|过|和|与|跟|及|还是|或者|这|那|个|些|在|是|有|都|会|能|可以|就|也|还|只|才|又|再|很|太|更|把|被|给|对|向|从|到|里|中|上|下|请|他|她|它|我|你|咱们|人们)/g,
    /[高低大小]/g,
  ]
  for (const re of STEPS) s = s.replace(re, ' ')
  return s.replace(/\s+/g, ' ').trim()
}

function extractEntities(q, exclude) {
  const raw = String(q || '')
  const out = new Set()
  for (const m of raw.matchAll(/[《「『“"]([^》」』”"]{2,20})[》」』”"]/g)) out.add(m[1])
  for (const m of raw.matchAll(/[A-Za-z][A-Za-z0-9._+-]{1,}/g)) out.add(m[0])
  for (const m of raw.matchAll(/\d+(?:\.\d+){1,3}/g)) out.add(m[0])
  for (const m of raw.matchAll(/(?<!\d)\d{3,4}(?!\d)/g)) out.add(m[0])
  if (exclude) out.add(exclude)
  // 「A和B哪条…」：把「和」后面的对象也当实体（排除词已去掉）
  try {
    const rest = raw.replace(/除了.{1,24}?(?:第[二三四五2-5][高低大小多少]?|最[高低大小]|之外|以外|那条|这个|这条|，|,|$)/g, ' ')
    for (const m of rest.matchAll(/(?:和|与|跟)([^，,。？?哪谁]{2,20}?)(?:那条|这个|这条|，|,|哪|谁|$)/g)) {
      const v = m[1].replace(/^(?:那条|这个|这条)/, '').trim()
      if (v && v.length <= 20) out.add(v)
    }
  } catch {}
  return [...out].filter(Boolean)
}

export function composeMode(env = process.env) {
  const v = String((env && env.DSH_COMPOSE) == null ? '' : env.DSH_COMPOSE).trim().toLowerCase()
  if (v === '0' || v === 'off' || v === 'false' || v === 'no') return 'off'
  if (v === 'shadow' || v === 'audit') return 'shadow'
  if (v === '1' || v === 'on' || v === 'true' || v === 'yes') return 'on'
  // 默认 on（R-P1-05 回查：on-L1 已稳定 PASS；回退用 DSH_COMPOSE=0/shadow）
  return 'on'
}

export function composeGateMode(env = process.env) {
  const v = String((env && env.C2_COMPOSE_GATE) == null ? '' : env.C2_COMPOSE_GATE).trim().toLowerCase()
  if (v === '0' || v === 'off' || v === 'false' || v === 'no') return 'off'
  if (v === 'on' || v === '1' || v === 'true') return 'on'
  // 槽位化词闸默认先影子（只记账）；C2_COMPOSE_GATE=on 才真改闸（on 臂也已过 L1/23 题）
  return 'shadow'
}

/** 槽位化查询：剥功能词/量词/疑问词，只留内容槽（给词闸/选件用）。 */
export function composeNeed(query) {
  const raw = String(query || '').trim()
  if (!raw) return null
  const exM = raw.match(/除了(.{1,24}?)(?:第[二三四五2-5][高低大小多少]?|最[高低大小]|之外|以外|那条|这个|这条|，|,|$)/)
  const exclude = exM ? exM[1].replace(/(?:那条|这个|这条|之外|以外)$/g, '').trim() : ''
  const base = { query: raw, exclude }
  const mk = (op, kind, extra = {}) => ({ ...base, op, kind, ...extra })
  // 触发收紧（R-P1-05 回查）：只有「单意图、槽位清楚」的问句才进组合层；
  // 多问句/多事件清单/长硬题不触发（避免动普通题与 hard32 的展示/答法）。
  const L = [...raw].length
  const qMarks = (raw.match(/[？?]/g) || []).length
  const multi = /各是|分别|哪几|哪两|哪三|那两|那三|这三|三件事|两件事|三笔|三句|几件事|怎么排|哪两道|那两天|那晚/.test(raw) || qMarks > 1

  // 1) 条件 / 反事实
  if (/(?:如果|要是|假如|假设|假使|倘若|若不是|要不是)/.test(raw) && /(?:会|就|还会|现在|怎样|怎么办|会怎样)/.test(raw)) {
    if (L <= 28 && !multi && !/[；;]/.test(raw)) return mk('conditional', 'conditional')
    return null
  }
  // 2) 计数（含「几段/几轮/几个/几条」）；「几段，先录哪段」归计数
  const um = raw.match(/(?:多少|几)\s*(轮|段|个|次|件|条|项|集|期|天|周|月|年|人|位|种|样|张|本|支|首|场)/)
  if (um) {
    // 聚合计数要有「一共/做了/发过/写了/要录」这类聚合动作；「赢几项」「拿哪几条」不算
    const agg = /(?:一共|总共|共计|共|做了|做过|发过|发了|写了|写过|要录|要拍|改过|去了|办过|有多少|有几)/.test(raw)
    if (agg && !/哪几|哪些|、/.test(raw) && L <= 28) return mk('count', 'count', { unit: um[1] })
    return null
  }
  // 3) 更新/改口（问旧值变没变；若问先后则归 order）
  if (/(?:改过|改了吗|变了吗|更正|改口)/.test(raw) && /(?:数|几条|几个|几轮|几段|条|总数|总量)/.test(raw)
    && !/(?:谁先|哪个先|顺序|先后|第一次|隔了多久)/.test(raw)) {
    return mk('update', 'count', { update: true })
  }
  // 4) 比较：指标最高/第二高；两数哪个对
  const nums = [...raw.matchAll(/(?<!\d)\d{2,4}(?!\d)/g)].map((m) => m[0])
  if (/最高|最低|第二高|第三高|哪条.{0,8}高|哪个高|哪条.{0,8}多|播放高/.test(raw)
    || (/(?:最多|最大)/.test(raw) && /播放|视频|数据|粉|观看|阅读/.test(raw))) {
    return mk('compare', 'compare', { metric: true, rank: /第二高/.test(raw) ? 2 : (/第三高/.test(raw) ? 3 : 1) })
  }
  if (/哪个对|哪个才|哪个更/.test(raw) && nums.length >= 2 && L <= 24 && !/\//.test(raw) && !multi) {
    return mk('compare', 'compare', { conflict: true })
  }
  // 5) 排序 / 时间（「多久」单用不算排序，避免「展示多久」这种普通题误触发）
  const _spanQ = /隔了多久|隔多久|隔了多长时间|从.{0,14}到.{0,14}(?:隔|多久|多长时间)/.test(raw)
  const _pairQ = /谁先|哪个先|先.{0,12}还是|先.{0,8}后|顺序|先后/.test(raw)
  const _firstQ = /(?:第一次|最早|最晚)/.test(raw) && /(?:发版|发布|上线|版本|谁|哪个)/.test(raw)
  if ((_pairQ || _spanQ || _firstQ) && !multi && L <= 28 && !/[；;]/.test(raw)) {
    return mk('order', 'order', {
      first: /第一次|最早/.test(raw),
      span: _spanQ,
      labels: /谁先谁后|先后/.test(raw),
    })
  }
  // 6) 核验 / 否定：只收「规则/许可」与「命题极性（不/没/戒/烟/酒）」两类；
  //    普通「是不是要求…」事实问答不算核验槽（不动普通题展示/答法）。
  const _checkRule = /能不能|可不可以|给不给|让不让|许不许|戒没戒|抽不抽|有没有|是否/.test(raw)
  const _checkNeg = /是不是.{0,8}(?:不|没|戒|烟|酒|规矩|允许|禁止)/.test(raw)
  if ((_checkRule || _checkNeg) && L <= 20 && !multi && !/[；;、]/.test(raw)) {
    return mk('check', 'check')
  }
  // 7) 多跳 / 查卡（「是什么/叫什么」太泛，普通题不触发）
  // T-P1-07 收尾（2026-12-31）：裸「什么时候」不再单独触发 path 锁卡。
  // 「普宁县什么时候人口超过的临泉」这类“时间点 + 比较谓词”的事实题不是跨卡组合，
  // 锁卡会把无关槽卡（人口/什么时候/无房证明）顶到 top1；只有带多跳/回指线索的
  // 「什么时候」才走 path；带比较谓词（超过/高于/低于/大于/小于/多于/少于/比…）的不走 path。
  const _cmpPred = /超过|高于|低于|大于|小于|多于|少于|比.{0,10}(?:多|少|高|低|大|小)/.test(raw)
  const _pathCue = /哪天|哪年|几号|谁签|签的|判法|回执|首通|先录|要录|哪一段/.test(raw)
  const _whenCue = /什么时候/.test(raw) && /(?:那晚|那天|当晚|之前|之后|各是|几点|谁|哪一|判法|回执|签)/.test(raw)
  if ((_pathCue || _whenCue) && !_cmpPred && L <= 24 && !multi && !/[；;]/.test(raw)) {
    return mk('path', 'path')
  }
  return null
}

function buildQueryInfo(q, exclude, pool) {
  const clean = cleanResidual(q, exclude)
  const entities = extractEntities(q, exclude)
  const grams = new Set()
  const runs = clean.match(/[\u4e00-\u9fff]+|[A-Za-z][A-Za-z0-9._+-]*|\d+(?:\.\d+)*/g) || []
  for (const run of runs) {
    if (/^[\u4e00-\u9fff]+$/.test(run)) {
      // 只切 2–3 字组（4 字组对召回帮助小、扫描成本翻倍）
      for (let L = 2; L <= Math.min(3, run.length); L++) {
        for (let i = 0; i + L <= run.length; i++) {
          const g = run.slice(i, i + L)
          if (!isStopGram(g)) grams.add(g)
        }
      }
    } else if (run.length >= 2 || /^\d+$/.test(run)) {
      grams.add(run.toLowerCase())
    }
  }
  for (const e of entities) {
    const ne = norm(e)
    if (ne.length >= 2) grams.add(ne)
    if (/^[\u4e00-\u9fff]{3,}$/.test(e)) for (let i = 0; i + 2 <= e.length; i++) grams.add(e.slice(i, i + 2))
  }
  for (const ch of clean) if (KEY_CHARS.has(ch)) grams.add(ch)
  const list = [...grams]
  const df = new Map()
  for (const g of list) {
    let c = 0
    for (const p of pool) if (hayOf(p).includes(g)) c++
    df.set(g, c)
  }
  const N = Math.max(1, pool.length)
  const all = list.map((g) => {
    const c = df.get(g) || 0
    const idf = Math.log(1 + (N + 1) / (c + 1))
    return { t: g, df: c, idf, key: g.length === 1 && KEY_CHARS.has(g), num: /^\d+(?:\.\d+)*$/.test(g) }
  })
  // 只保留最有区分度的前 32 个词参与匹配（长句 n-gram 很多，全扫会把延迟拖到 20ms+）
  const terms = all.filter((x) => x.df > 0).sort((a, b) => b.idf - a.idf || b.t.length - a.t.length).slice(0, 32)
  const zero = all.filter((x) => x.df === 0).sort((a, b) => b.idf - a.idf)
  const totalIdf = terms.reduce((s, x) => s + x.idf, 0) || 1
  return { clean, entities, runs, terms, zero, totalIdf, exclude: exclude || '' }
}

function matched(p, terms) {
  const h = hayOf(p)
  const raw = rawOf(p)
  const out = []
  for (const t of terms) {
    if (/^\d+(?:\.\d+)*$/.test(t.t)) {
      // 数字/版本号要边界匹配：「2.5」不能命中「92.5」，「323」不能命中「3230」
      const re = new RegExp('(?<![0-9.])' + t.t.replace(/\./g, '\\.') + '(?![0-9]|\\.[0-9])')
      if (re.test(raw)) out.push(t)
    } else if (h.includes(t.t)) out.push(t)
  }
  return out
}

function scorePool(pool, info) {
  const rows = []
  for (const p of pool) {
    if (!p || p.dead || p.archived || p.quarantined) continue
    const m = matched(p, info.terms)
    if (!m.length) continue
    let s = m.reduce((a, x) => a + x.idf * (x.key ? 0.55 : 1), 0)
    const title = norm(String(p.title || ''))
    if (m.some((x) => title.includes(x.t))) s += 1.2
    if (m.some((x) => x.df > 0 && x.df <= 3)) s += 0.9
    rows.push({ p, m, s, cov: s / info.totalIdf })
  }
  rows.sort((a, b) => b.s - a.s || Number(b.p.born || 0) - Number(a.p.born || 0))
  return rows
}

const FAMILIES = [
  { re: /烟|抽|戒|吸|酒/, words: ['烟', '抽烟', '吸烟', '戒烟', '不劝', '劝', '酒', '喝酒'] },
  { re: /发版|发布|上线|推出|发行|版本/, words: ['发版', '发布', '上线', '推出', '发行', '发出', '版本', 'npm', 'github', 'gitee', '发行版'] },
  { re: /实验|沙箱/, words: ['实验', '沙箱'] },
  { re: /阈值|权重|口径/, words: ['阈值', '权重', '口径', '方向'] },
  { re: /回执|签|授权/, words: ['回执', '签', '授权书'] },
  { re: /判法|裁判/, words: ['判法', '裁判', '人机对照'] },
]
function familyWords(q) {
  const out = new Set()
  for (const f of FAMILIES) if (f.re.test(String(q || ''))) for (const w of f.words) out.add(w)
  return [...out]
}

// 只把“整卡作废/旧计划”标 stale；正文一句「旧口径作废」不把整张卡当旧计划。
const STALE_RE = /旧计划|早作废|不录了|不做了|计划作废|约定作罢/
const staleOf = (p) => STALE_RE.test(rawOf(p)) || /作废|取消|作罢/.test(String((p && p.title) || ''))
const ruleOf = (p) => p.rule === true || p.kind === 'taboo' || /不许|不能|绝对|必须|不劝|只给方向|不给/.test(rawOf(p))
const UPDATE_RE = /更正|改口|改过|推翻|旧口径|作废|错账|加出来|后来改成|改为|改成|纠正/

function parseDateMs(text) {
  const s = String(text || '')
  let m = s.match(/(20\d{2})[-年/.](\d{1,2})[-月/.](\d{1,2})/)
  if (m) {
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
    if (!Number.isNaN(d.getTime())) return { ms: d.getTime(), ymd: `${m[1]}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`, basis: 'text' }
  }
  m = s.match(/(\d{1,2})月(\d{1,2})[日号]/)
  if (m) {
    const d = new Date(2026, Number(m[1]) - 1, Number(m[2]))
    if (!Number.isNaN(d.getTime())) return { ms: d.getTime(), ymd: `2026-${String(m[1]).padStart(2, '0')}-${String(m[2]).padStart(2, '0')}`, basis: 'text' }
  }
  return null
}
const PERIOD = { 凌晨: 0, 半夜: 0, 深夜: 1, 早上: 2, 早晨: 2, 清晨: 2, 上午: 3, 中午: 4, 下午: 5, 傍晚: 6, 晚上: 7, 夜里: 7, 晚间: 7 }
function parseTime(text) {
  const s = String(text || '')
  const d = parseDateMs(s)
  let period = null
  for (const k of Object.keys(PERIOD)) if (s.includes(k)) { period = PERIOD[k]; break }
  if (!d && period === null) return null
  return { ...(d || { ms: 0, ymd: '', basis: 'text' }), period }
}
function versionKey(text) {
  const m = String(text || '').match(/(?<![\d.])(\d+)\.(\d+)\.(\d+)(?![\d.])/)
  if (!m) return null
  return { raw: m[0], key: Number(m[1]) * 1e6 + Number(m[2]) * 1e3 + Number(m[3]) }
}
function metricValue(text) {
  const raw = String(text || '')
  let best = 0
  for (const m of raw.matchAll(/(\d+(?:\.\d+)?|[零一二两三四五六七八九十百千]+)\s*([万亿])/g)) {
    const at = m.index || 0
    const win = raw.slice(Math.max(0, at - 28), at + m[0].length + 28)
    if (!/播放|视频|跑出了|跑了|跑出|涨了|涨粉|涨到|完播|观看|阅读|爆了/.test(win)) continue
    let v = /^\d/.test(m[1]) ? Number(m[1]) : cnToNum(m[1])
    if (!v) continue
    v *= m[2] === '万' ? 10000 : 1e8
    if (v > best) best = v
  }
  for (const m of raw.matchAll(/(?<![\d.])(\d{3,})(?![\d.])/g)) {
    const at = m.index || 0
    const win = raw.slice(Math.max(0, at - 24), at + m[0].length + 24)
    if (!/播放|视频|跑出了|跑了|跑出|涨了|涨粉|涨到|完播|观看|阅读|爆了/.test(win)) continue
    const v = Number(m[1])
    if (v > best) best = v
  }
  return best
}
function fmtValue(v) {
  if (v >= 1e8) return (v / 1e8) + ' 亿'
  if (v >= 1e4) return Number((v / 1e4).toFixed(2)).toString() + ' 万'
  return String(v)
}

function seqOf(p) {
  return String((p && p.text) || '')
}
function sortByBornId(a, b) {
  return (Number(a.born) || 0) - (Number(b.born) || 0) || (Number(a.id) || 0) - (Number(b.id) || 0)
}

function labelInfo(pool, scopeTerms, query = '') {
  // 标签：作用域词 + 阿拉伯/中文序号（如 盲评6、盲评7、盲评8、盲评3）
  // 可能多个候选词（「第六位」「裁判」「盲评」）；逐个试，谁真能对出「词+序号」就用谁
  const cands = scopeTerms.filter((t) => t.length >= 2 && /^[\u4e00-\u9fff]+$/.test(t) && t.length <= 4 && !/^第.位$/.test(t) && !/裁判|判法|回执|首通|内测|识胎/.test(t))
  if (!cands.length) return null
  let scope = '', rows = []
  let bestN = 0
  // 问句里「作用域词+数字」的优先；C2（盲评做了几轮）没有数字，则按候选顺序试，凑到 2 个标签就停
  const qStr = String(query || '')
  const ordered = cands.slice().sort((a, b) => {
    const ha = new RegExp(a + '\\s*\\d').test(qStr) ? 0 : 1
    const hb = new RegExp(b + '\\s*\\d').test(qStr) ? 0 : 1
    return ha - hb
  })
  for (const sc of ordered.slice(0, 6)) {
    // 序号后面不能紧跟数字/小数点：「即梦2.5」是版本号，不是第 2 轮
    const re = new RegExp(sc + '\\s*([0-9]{1,2}|[一二三四五六七八九十]{1,3})(?![0-9.])', 'g')
    const rr = []
    for (const p of pool) {
      if (!p || p.dead || p.archived || p.quarantined) continue
      const t = rawOf(p)
      let m
      re.lastIndex = 0
      while ((m = re.exec(t))) {
        const n = cnToNum(m[1])
        if (n >= 1 && n <= 30) { rr.push({ p, label: n, at: m.index }); break }
      }
    }
    const nLabels = new Set(rr.map((r) => r.label)).size
    if (nLabels > bestN) { bestN = nLabels; scope = sc; rows = rr }
    if (bestN >= 2 && new RegExp(sc + '\\s*\\d').test(qStr)) break
  }
  if (!scope || !rows.length) return null
  // 同一件事的轮次会在时间上聚成一簇；别把半个月后的「盲评 5/6」统计卡算成同一轮。
  const times = rows.map((r) => Number(r.p.born) || 0).filter((n) => n > 0).sort((a, b) => a - b)
  let cluster = rows
  if (times.length >= 2) {
    const clusters = []
    let cur = []
    for (const r of rows.slice().sort((a, b) => Number(a.p.born || 0) - Number(b.p.born || 0))) {
      const t = Number(r.p.born) || 0
      if (!cur.length || Math.abs(t - Number(cur[cur.length - 1].p.born || 0)) <= 3 * 86400000) cur.push(r)
      else { clusters.push(cur); cur = [r] }
    }
    if (cur.length) clusters.push(cur)
    clusters.sort((a, b) => b.length - a.length || Number(a[0].p.born || 0) - Number(b[0].p.born || 0))
    cluster = clusters[0]
  }
  const labels = [...new Set(cluster.map((r) => r.label))]
  // 只有一个标签、且问句没点名「盲评8」这种标签 → 不是轮次枚举（避免「三守恒」后跟数字被当标签）
  if (labels.length < 2 && !new RegExp(scope + '\\s*\\d').test(String(query || ''))) return null
  return { scope, rows: cluster }
}

function snippetOf(p, info, extraRe) {
  const text = String(p.text || p.title || '')
  if (!text) return ''
  const segs = text.split(/[。！？!?；;\n]+/).map((x) => x.trim()).filter(Boolean)
  if (!segs.length) return ''
  const scoreOf = (seg) => {
    const n = norm(seg)
    let sc = 0
    for (const t of info.terms) if (n.includes(t.t)) sc += t.idf * (t.key ? 0.5 : 1)
    if (/\d|万|亿|年|月|日|点/.test(seg)) sc += 0.8
    if (extraRe && extraRe.test(seg)) sc += 5
    if (extraRe && /20\\d\{2\}/.test(String(extraRe)) && /20\d{2}[-年]\d{1,2}/.test(seg)) sc += 4
    return sc
  }
  segs.sort((a, b) => scoreOf(b) - scoreOf(a))
  let picked = segs[0]
  const withNum = segs.slice().sort((a, b) => scoreOf(b) - scoreOf(a)).filter((s) => /\d|[一二三四五六七八九十百千万两]\s*(?:轮|段|条|个|次|件|条|项|天|万|亿)/.test(s))
  if (withNum.length >= 2 && segs.indexOf(withNum[0]) >= 0) {
    const two = [withNum[0], withNum[1]].join('；')
    if ([...two].length <= 66) picked = two
  }
  let out = picked.replace(/\s+/g, ' ').trim()
  if ([...out].length > 58) {
    // 截断时尽量把数字/日期留在窗口里
    const m = out.match(/\d{2,4}[-/年.]\d{1,2}|\d+(?:\.\d+)?\s*[万亿]|[一二三四五六七八九十]+万?|盲评\s*\d+|[0-9一二三四五六七八九十]+\s*(?:轮|段|条|个|次)/)
    const at = m ? Math.max(0, m.index - 14) : 0
    out = (at > 0 ? '…' : '') + [...out].slice(at, at + 56).join('') + (at + 56 < [...out].length ? '…' : '')
  }
  return out
}

function mkSel(p, role, info, extraRe) {
  return { p, id: Number(p.id), role, stale: staleOf(p), snippet: snippetOf(p, info, extraRe), born: Number(p.born) || 0 }
}
function dedupeSel(list) {
  const seen = new Set()
  const out = []
  for (const x of list) {
    if (!x || !x.p) continue
    const id = Number(x.p.id)
    if (seen.has(id)) continue
    seen.add(id)
    out.push(x)
  }
  return out
}

function countUnitRe(unit) {
  const u = String(unit || '')
  if (!u) return /(\d+(?:\.\d+)?|[零一二两三四五六七八九十百千万]+)\s*(轮|段|个|次|件|条|项|集|期|天|周|月|年|人|位|种|样|张|本|支|首|场)/g
  return new RegExp('(\\d+(?:\\.\\d+)?|[零一二两三四五六七八九十百千万]+)\\s*(' + u + ')', 'g')
}

function extractFactsFromCards(cards, query, unit) {
  const out = []
  for (const p of cards) {
    const t = rawOf(p)
    const re = countUnitRe(unit)
    re.lastIndex = 0
    let m
    while ((m = re.exec(t))) {
      const val = m[1] + ' ' + m[2]
      if (!out.some((f) => f.id === Number(p.id) && f.value === val)) out.push({ id: Number(p.id), title: String(p.title || '').slice(0, 26), value: val, unit: m[2], stale: staleOf(p), at: m.index })
      if (out.length >= 12) break
    }
  }
  return out
}

function findUpdateValues(p, unit) {
  const t = rawOf(p)
  const nums = []
  const re = /(\d+(?:\.\d+)?|[零一二两三四五六七八九十百千万]+)/g
  let m
  while ((m = re.exec(t))) {
    const v = /^\d/.test(m[1]) ? Number(m[1]) : cnToNum(m[1])
    if (v > 0 && v < 1e7) nums.push({ v, at: m.index, raw: m[0] })
  }
  const updAt = t.search(UPDATE_RE)
  let updated = null
  if (updAt >= 0) {
    // 更正/改成 附近最近的数
    let best = null
    for (const x of nums) {
      const d = Math.abs(x.at - updAt)
      if (d <= 18 && (!best || d < best.d)) best = { ...x, d }
    }
    if (best) updated = best.v
  }
  return { nums, updated, updAt }
}

function resolveCompareMetric(need, info, pool, limit) {
  const rows = []
  const skipOther = /别人的|别人|其他|B站|哔哩/.test(need.query)
  const ents = info.entities.map((e) => norm(e)).filter((e) => e.length >= 2)
  for (const p of pool) {
    if (!p || p.dead || p.archived || p.quarantined) continue
    const raw = rawOf(p)
    if (!skipOther && /别人的|别人|其他(?:人)?的|B站|哔哩/.test(raw)) continue
    // 先做廉价预筛：没有视频/播放语义词，或没有量级数字的卡直接跳过（别对 1000+ 张卡逐个跑数值正则）
    if (!/视频|播放|跑出了|跑了|跑出|涨了|涨粉|涨到|完播|观看|阅读|爆了/.test(raw)) continue
    if (!/[万亿]|\d{3,}/.test(raw)) continue
    const v = metricValue(raw)
    if (!(v > 0)) continue
    if (/视频/.test(need.query) && !/视频|播放|跑出了|跑了|跑出|涨了|涨粉|涨到|完播|观看|阅读|爆了/.test(raw)) continue
    if (ents.length && !/[《「]/.test(need.query) && /和|与|跟/.test(need.query)) {
      // 「A和B哪条高」：只保留实体命中卡
      if (!ents.some((e) => hayOf(p).includes(e))) continue
    } else if (ents.length && /[《「]/.test(need.query)) {
      if (!ents.some((e) => hayOf(p).includes(e))) continue
    }
    rows.push({ p, v })
  }
  const entScore = (p) => {
    if (!ents.length) return 0
    const h = hayOf(p)
    const t = norm(String(p.title || ''))
    let s = 0
    for (const e of ents) { if (h.includes(e)) s += 1; if (t.includes(e)) s += 2 }
    return s
  }
  rows.sort((a, b) => b.v - a.v || entScore(b.p) - entScore(a.p) || Number(b.p.born || 0) - Number(a.p.born || 0))
  // 排除项：优先按字面找（找到的卡可作对照，不参与答案集）
  let exCard = null
  if (need.exclude) {
    const ex = norm(need.exclude)
    exCard = (pool.find((p) => p && !p.dead && !p.archived && !p.quarantined && hayOf(p).includes(ex))) || null
    if (!exCard) return { blocked: true, rows, exCard: null }
    if (!rows.some((r) => Number(r.p.id) === Number(exCard.id))) {
      const v = metricValue(rawOf(exCard))
      if (v > 0) rows.push({ p: exCard, v })
      rows.sort((a, b) => b.v - a.v || entScore(b.p) - entScore(a.p) || Number(b.p.born || 0) - Number(a.p.born || 0))
    }
  }
  if (rows.length < 2) return { rows, exCard, missing: true }
  const rank = Math.max(1, Math.min(Number(need.rank) || 1, rows.length))
  let answer = rows[rank - 1]
  if (exCard && answer && Number(answer.p.id) === Number(exCard.id)) {
    answer = rows.find((r) => Number(r.p.id) !== Number(exCard.id)) || null
  }
  if (!answer) return { rows, exCard, missing: true }
  // 选件顺序：答案 → 对照（被排除项）→ 其余高值
  const sel = [mkSel(answer.p, 'answer', info)]
  if (exCard) sel.push(mkSel(exCard, 'excluded', info))
  for (const r of rows) if (!sel.some((x) => x.id === Number(r.p.id))) { sel.push(mkSel(r.p, 'value', info)); if (sel.length >= 4) break }
  const facts = rows.filter((r) => !exCard || Number(r.p.id) !== Number(exCard.id)).map((r) => ({ id: Number(r.p.id), title: String(r.p.title || '').slice(0, 26), value: fmtValue(r.v), unit: '', stale: staleOf(r.p), role: 'value' }))
  return { rows, exCard, answer, sel, facts, missing: false }
}

function resolveCompareConflict(need, info, pool) {
  const qNums = [...new Set((need.query.match(/(?<!\d)\d+(?:\.\d+)?(?!\d)/g) || []).filter((x) => x.length >= 2))]
  const rows = []
  for (const p of pool) {
    if (!p || p.dead || p.archived || p.quarantined) continue
    const raw = rawOf(p)
    let hit = 0
    for (const n of qNums) if (new RegExp('(?:^|[^0-9.])' + n.replace('.', '\\.') + '(?:$|[^0-9.])').test(raw)) hit++
    if (!hit) continue
    const m = matched(p, info.terms)
    rows.push({ p, hit, m, s: hit * 3 + m.reduce((a, x) => a + x.idf, 0) })
  }
  rows.sort((a, b) => b.s - a.s || Number(b.p.born || 0) - Number(a.p.born || 0))
  const sel = []
  const conflict = []
  for (const r of rows.slice(0, 3)) {
    const u = findUpdateValues(r.p)
    const tag = UPDATE_RE.test(rawOf(r.p)) ? 'update' : (r.hit >= 2 ? 'both' : 'one')
    sel.push(mkSel(r.p, tag, info))
    if (tag === 'update' && u.updated) {
      const old = u.nums.find((x) => qNums.some((q) => Number(q) === x.v) && x.v !== u.updated)
      conflict.push({ id: Number(r.p.id), old: old ? old.v : null, new: u.updated, values: u.nums.map((x) => x.v) })
    }
  }
  let modeHint = '', reason = '', note = ''
  if (conflict.length && conflict[0].old != null && conflict[0].new != null && conflict[0].old !== conflict[0].new) {
    modeHint = 'two'; reason = 'count-conflict'
    note = '两说不是谁对谁错：发布/旧值是 ' + conflict[0].old + '，更正/新值是 ' + conflict[0].new + '（另见同卡里的数）；按时间/口径分开说，别只报一个裸数。'
  } else if (sel.length >= 2) {
    modeHint = 'two'; reason = 'two-values'
    note = '两处写法对不上/对象不同，按对象与时间分开说，别静默选一个。'
  }
  return { sel, conflict, modeHint, reason, note, rows }
}

function resolveCount(need, info, pool) {
  const unit = need.unit || ''
  const scopeTerms = info.terms.map((x) => x.t).filter((t) => t.length >= 2 && !/^\d+(?:\.\d+)?$/.test(t))
  const outside = { update: need.update, unit }

  // ① 版本/发版类：没有总计卡，按「发版卡」枚举
  const releaseQ = /发版|发布|上线|版本|推出|发出/.test(need.query)
  if (releaseQ) {
    const relRows = []
    for (const p of pool) {
      if (!p || p.dead || p.archived || p.quarantined) continue
      const raw = rawOf(p)
      const title = String(p.title || '')
      const ver = versionKey(raw)
      const relV = /发版|发布|上线|发出|推出|发行|上架|release/.test(raw)
      if (!ver && !/(?:发版|发布|上线|版本|发行)/.test(raw)) continue
      if (!relV && !versionKey(title)) continue
      let s = 0
      if (/(?:发版|发布|上线|发出|推出|发行|上架)/.test(title)) s += 3
      if (versionKey(title)) s += 2
      if (/发版|发布|上线|发出|推出|发行|上架|npm|release|发行版/.test(raw)) s += 1
      if (/npm|github|gitee|发行版|release/i.test(raw)) s += 0.6
      if (/这不是发布|还没|还欠|没发|作废/.test(raw)) s -= 1.2
      // 市场页显示旧版本 / 还没发布成功：不算一次正式发版
      if (/但显示|但页面|NOASSERTION|没采到|没走通|等审核/.test(raw)) s -= 2.2
      // 只是「发版范围/适配范围/计划」不是已经把包发出去了
      if (/发版范围|适配范围|发版计划|发布计划|待发|准备发|还没发|定.{0,4}范围/.test(raw)) s -= 2.5
      if (!s || s < 1) continue
      relRows.push({ p, s, ver, date: parseDateMs(raw) || (p.bornEstimated !== true && Number(p.born) ? { ms: Number(p.born), ymd: new Date(Number(p.born)).toISOString().slice(0, 10), basis: 'born' } : null) })
    }
    relRows.sort((a, b) => b.s - a.s || (a.date ? a.date.ms : 9e15) - (b.date ? b.date.ms : 9e15) || Number(a.p.id) - Number(b.p.id))
    // 4 张正式发版卡（must 是 4 张；再多会顶掉当前发版，也超预算）
    const sel = relRows.slice(0, 4).map((r) => mkSel(r.p, 'release', info, /0\.\d+\.\d+|20\d{2}[-年]\d/))
    const facts = relRows.slice(0, 4).map((r) => ({ id: Number(r.p.id), title: String(r.p.title || '').slice(0, 26), value: r.ver ? r.ver.raw : '', unit: '', stale: staleOf(r.p), role: 'release' }))
    return {
      ...outside, sel, facts,
      missing: sel.length === 0,
      gaps: ['没有总计卡；只记到 ' + sel.length + ' 张正式发版/上线卡（版本线混在一起），可能不全；不能说一共就几个'],
      conflicts: [],
      modeHint: 'hedge', reason: sel.length ? 'count-partial' : 'count-missing',
      note: sel.length ? ('计数不闭合：记到 ' + sel.length + ' 张发版/上线卡（' + sel.map((x) => '#' + x.id).join('、') + '）；不敢说“一共就这些”，发版/发布/上线/通用版/识胎双线要分清。') : '没记到发版卡。',
      scopeTerms, strong: sel.length >= 2,
    }
  }

  // ② 标签枚举：作用域词后带序号（盲评6/7/8…）
  const li = labelInfo(pool, scopeTerms, need.query)
  if (li) {
    const qDigits = [...new Set((need.query.match(/(?<!\d)\d{1,2}(?!\d)/g) || []).map(Number))]
    let rows = li.rows
    if (need.labels && qDigits.length) rows = rows.filter((r) => qDigits.includes(r.label))
    const byLabel = new Map()
    for (const r of rows) {
      const cur = byLabel.get(r.label)
      if (!cur || sortByBornId(r.p, cur.p) < 0) byLabel.set(r.label, r)
    }
    const labels = [...byLabel.keys()].sort((a, b) => a - b)
    const sel = []
    for (const n of labels) sel.push(mkSel(byLabel.get(n).p, 'label:' + n, info, new RegExp(li.scope + '\\s*' + n)))
    // 计数题：补同一最大标签 / 同题最早的卡（C2 的 #960 就是盲评8 的下一条）
    if (!need.labels) {
      const rest = rows.filter((r) => !sel.some((x) => x.id === Number(r.p.id))).sort((a, b) => sortByBornId(a.p, b.p))
      for (const r of rest) { if (sel.length >= 5) break; sel.push(mkSel(r.p, 'label-more:' + r.label, info, new RegExp(li.scope + '\\s*' + r.label))) }
    }
    const missingLabels = []
    const maxL = Math.max(0, ...labels)
    for (let i = 1; i <= maxL; i++) if (!labels.includes(i)) missingLabels.push(i)
    const facts = sel.map((x) => ({ id: x.id, title: String(x.p.title || '').slice(0, 26), value: li.scope + (x.role.startsWith('label') ? x.role.split(':')[1] : ''), unit: '', stale: x.stale, role: 'label' }))
    return {
      ...outside, sel, facts,
      missing: sel.length === 0,
      gaps: sel.length ? ['标签 ' + labels.join('/') + (missingLabels.length ? '；' + missingLabels.join('/') + ' 没记到' : '') + '；没有总计卡 → 不能说一共几' + (unit || '轮')] : ['没记到同题标签卡'],
      conflicts: [],
      modeHint: sel.length ? 'hedge' : 'hold', reason: sel.length ? 'count-partial' : 'count-missing',
      note: sel.length ? ('计数不闭合：只记到 ' + li.scope + ' 标签 ' + labels.join('、') + (missingLabels.length ? '（' + missingLabels.join('、') + ' 没记到）' : '') + '；没有总计卡，不敢说一共就几' + (unit || '轮') + '。') : ('没记到「' + li.scope + '」的轮次卡，别硬凑总数。'),
      scopeTerms, strong: labels.length >= 2,
      labels,
    }
  }

  // ③ 总计卡 / 数字卡
  const cardsM = scorePool(pool, info)
  // 同题强卡：至少命中一个非单字词（避免只靠「录/烟」单字把无关卡拉进来）
  const strongRows = cardsM.filter((r) => r.m.some((m) => !m.key && m.t.length >= 2))
  const fam = familyWords(need.query)
  const totalCands = []
  for (const r of strongRows) {
    const raw = rawOf(r.p)
    const nums = []
    {
      const re = unit ? countUnitRe(unit) : countUnitRe(''); re.lastIndex = 0; let m
      while ((m = re.exec(raw))) {
        // 日期/年份不当计数：2026 年、12 月 等；单位是月/年/天/周时保留
        if (/^(19|20)\d{2}$/.test(m[1]) && m[2] === '年') continue
        const v = cnToNum(m[1])
        if (v > 0 && v < 1e7) nums.push({ v, raw: m[1] + ' ' + m[2], unit: m[2], at: m.index })
      }
    }
    const isTotal = /一共|共|总计|合计|总共|终检|写了[一二三四五六七八九十\d]+|总共|总数/.test(raw) || nums.length > 0
    if (!isTotal) continue
    let s = r.s
    if (nums.length) s += 2
    if (/总计|一共|共|写了|终检|总数/.test(raw)) s += 1.2
    if (staleOf(r.p)) s -= 2.5
    if (ruleOf(r.p)) s += 0.4
    totalCands.push({ ...r, nums, s, stale: staleOf(r.p) })
  }
  totalCands.sort((a, b) => b.s - a.s || Number(a.p.id) - Number(b.p.id))
  const total = totalCands.find((x) => !x.stale) || null
  // 更新卡：必须同题（强卡）+ 含更新词；若总计卡有数，优先含这个总数且另有一个新数的卡
  const pickTotalNum = (nums) => {
    if (!nums || !nums.length) return null
    const soft = nums.find((x) => !/^(19|20)\d{2}$/.test(String(x.v)))
    return (soft || nums[0]).v
  }
  const tv0 = total ? pickTotalNum(total.nums) : null
  const STRONG_UPD = /更正|改口|推翻|错账|旧口径|改过|改了吗/
  let updCands = strongRows.filter((r) => UPDATE_RE.test(rawOf(r.p)) && !staleOf(r.p) && !(total && Number(r.p.id) === Number(total.p.id)))
  if (tv0 != null) {
    // 更新的必须是同一次计数：卡里要出现旧总数，且要么是强更新词，要么出现「旧总数 + 单位」
    updCands = updCands.filter((r) => {
      const raw = rawOf(r.p)
      const vals = (raw.match(/\d+(?:\.\d+)?/g) || []).map(Number)
      if (!vals.includes(tv0)) return false
      const countPhrase = unit ? new RegExp('(?:^|[^0-9.])' + tv0 + '\\s*' + unit).test(raw) : false
      return STRONG_UPD.test(raw) || countPhrase
    })
  }
  for (const r of updCands) {
    const raw = rawOf(r.p)
    const vals = [...new Set((raw.match(/\d+(?:\.\d+)?/g) || []).map(Number).filter((n) => n > 0 && n < 1e7))]
    let bonus = 0
    if (/更正|改口|推翻|错账|旧口径/.test(raw)) bonus += 2
    if (tv0 != null && vals.includes(tv0)) bonus += 4
    if (tv0 != null && vals.some((v) => v !== tv0)) bonus += 1.5
    if (tv0 != null && !vals.includes(tv0)) bonus -= 4
    if (vals.length >= 2) bonus += 1
    r._updScore = r.s + bonus
  }
  updCands.sort((a, b) => (b._updScore || 0) - (a._updScore || 0))
  const upd = updCands[0] || null
  const sel = []
  let conflicts = []
  let modeHint = '', reason = '', note = ''
  if (total) {
    sel.push(mkSel(total.p, 'total', info))
    if (upd && Number(upd.p.id) !== Number(total.p.id)) {
      sel.push(mkSel(upd.p, 'update', info))
      const uv = findUpdateValues(upd.p)
      const tv = tv0
      if (tv != null && uv.updated != null && tv !== uv.updated) {
        const _hitTv = uv.nums.some((x) => x.v === tv)
        // 更新卡里必须出现旧总数，才是同一次计数的更正
        if (_hitTv) {
        const _showVals = [...new Set(uv.nums.map((x) => x.v).filter((v) => v === tv || v === uv.updated || (v >= 10 && v !== 2026)))]
        conflicts.push({ old: tv, new: uv.updated, values: _showVals, totalId: Number(total.p.id), updateId: Number(upd.p.id) })
        modeHint = 'two'; reason = 'count-conflict'
        note = '计数对不上：' + '#' + total.p.id + ' 写 ' + tv + '，#' + upd.p.id + ' 更正为 ' + uv.updated + (_showVals.length > 2 ? '（同卡还出现 ' + _showVals.join('/') + '）' : '') + '；按发布/更正分开说，别报一个裸数。'
        }
      }
    }
    // 总计卡正文里、紧跟在「写了 N 条」后面的成员 id（#5/#36/#108）→ 补进证据包
    const rawT = rawOf(total.p)
    let refIds = []
    for (const cm of rawT.matchAll(/(?:写了|共|一共|总计|总共)\s*(?:[一二三四五六七八九十\d]+)\s*(?:条|个|次|件|项)[^。；\n]{0,44}/g)) {
      const ids = [...new Set((cm[0].match(/#(\d{1,5})/g) || []).map((x) => Number(x.slice(1))).filter((n) => n > 0))].slice(0, 4)
      if (ids.length) { refIds = ids; break }
    }
    for (const id of refIds) {
      if (sel.length >= 5) break
      if (sel.some((x) => x.id === id)) continue
      const p = pool.find((x) => x && Number(x.id) === id && !x.dead && !x.archived && !x.quarantined)
      if (p) sel.push(mkSel(p, 'member', info))
    }
    // 旧计划/作废对照（如 GMod 四段作废）
    if (sel.length < 4) {
      for (const r of strongRows) {
        if (sel.some((x) => x.id === Number(r.p.id))) continue
        if (!staleOf(r.p)) continue
        if (sel.length >= 4) break
        sel.push(mkSel(r.p, 'stale', info))
      }
    }
    if (!modeHint) {
      const closed = !conflicts.length && !staleOf(total.p) && (total.nums.length > 0 || refIds.length > 0)
      modeHint = closed ? 'direct' : 'hedge'
      reason = closed ? 'count-closed' : 'count-partial'
      note = closed ? '' : '计数不闭合：没有总计卡/明细可能不全，只能说记到几张，别报“一共 N”。'
    }
  } else {
    // 无总计卡：枚举同题卡
    const cand = cardsM.slice(0, 4).map((r) => mkSel(r.p, staleOf(r.p) ? 'stale' : 'item', info))
    sel.push(...cand)
    modeHint = 'hedge'; reason = sel.length ? 'count-partial' : 'count-missing'
    note = sel.length ? '计数不闭合：没有总计卡，只记到 ' + sel.length + ' 张，可能不全。' : '没找到同题卡/写明的数，别硬凑。'
  }
  let facts = extractFactsFromCards(sel.map((x) => x.p), need.query, unit)
  // 总计卡只保留「写了 N 条/共 N 条」那类数，别把「一条条裁过」这种噪声当总数
  if (total) {
    const rawT = rawOf(total.p)
    const tm = rawT.match(/(?:写了|共|一共|总计|总共|终检)\s*([0-9]+|[一二两三]?[三四五六七八九十]+)\s*(条|个|次|件|项|轮|段)/)
    if (tm) facts = [{ id: Number(total.p.id), title: String(total.p.title || '').slice(0, 26), value: tm[1] + ' ' + tm[2], unit: tm[2], stale: false, role: 'total' }]
    else if (facts.length > 1) {
      // 同卡多个数（「323 条定理」+「悬赏六条」）：计数题取最大的那个当总数，别把噪声数并列
      const numOf = (f) => { const m = String(f.value || '').match(/^(\d+(?:\.\d+)?|[零一二两三四五六七八九十百千万]+)/); return m ? cnToNum(m[1]) : 0 }
      const best = facts.slice().sort((a, b) => numOf(b) - numOf(a))[0]
      if (best) facts = [best]
    }
  }
  // 更新卡的值也进 facts（方便 legacy line 与检查）
  if (upd && !facts.some((f) => f.id === Number(upd.p.id))) {
    const uv = findUpdateValues(upd.p)
    if (uv.updated != null) facts.push({ id: Number(upd.p.id), title: String(upd.p.title || '').slice(0, 26), value: String(uv.updated), unit: '', stale: false, role: 'update' })
  }
  // 计数题：没抽到写明的数字就是缺件（有同题卡但没数也要明说缺，别硬凑）
  const missing = facts.length === 0
  return {
    ...outside, sel, facts, missing,
    gaps: sel.length && !conflicts.length ? ['数字/口径没闭合或明细不全时，只报记到的，别报“一共 N”'] : [],
    conflicts, modeHint, reason, note,
    scopeTerms, strong: !!total || sel.length >= 2,
    _dbg: { total: total ? { id: Number(total.p.id), nums: total.nums } : null, upd: upd ? { id: Number(upd.p.id), score: upd._updScore, u: findUpdateValues(upd.p) } : null, tv0 },
  }
}

function releaseRows(pool) {
  const rows = []
  for (const p of pool) {
    if (!p || p.dead || p.archived || p.quarantined) continue
    const raw = rawOf(p)
    const title = String(p.title || '')
    const ver = versionKey(raw)
    if (!ver) continue
    if (!/发版|发布|上线|发出|推出|发行|上架|npm|release|版本/.test(raw)) continue
    const date = parseDateMs(raw) || (p.bornEstimated !== true && Number(p.born) ? { ms: Number(p.born), ymd: new Date(Number(p.born)).toISOString().slice(0, 10), basis: 'born' } : null)
    rows.push({ p, ver, date, title })
  }
  return rows
}

function resolveOrder(need, info, pool) {
  // ① 版本跨度：从 X 到 Y 隔了多久
  if (need.span) {
    const vers = [...new Set(need.query.match(/\d+(?:\.\d+){1,3}/g) || [])]
    if (vers.length >= 2) {
      const rows = []
      for (const v of vers) {
        const cand = []
        for (const p of pool) {
          if (!p || p.dead || p.archived || p.quarantined) continue
          const raw = rawOf(p)
          if (!new RegExp('(?:^|[^0-9.])' + v.replace(/\./g, '\\.') + '(?:$|[^0-9.])').test(raw)) continue
          let s = 0
          if (String(p.title || '').includes(v)) s += 2
          if (new RegExp('(?:发版|发布|上线|推出|发出)').test(raw)) s += 1
          const d = parseDateMs(raw)
          if (d) s += 1
          cand.push({ p, s, date: d || (p.bornEstimated !== true && Number(p.born) ? { ms: Number(p.born), ymd: new Date(Number(p.born)).toISOString().slice(0, 10), basis: 'born' } : null) })
        }
        cand.sort((a, b) => b.s - a.s || (a.date ? a.date.ms : 9e15) - (b.date ? b.date.ms : 9e15))
        if (cand.length) rows.push({ v, ...cand[0] })
      }
      const sel = rows.map((r) => mkSel(r.p, 'endpoint:' + r.v, info))
      const dated = rows.filter((r) => r.date)
      let note = '', modeHint = 'hedge', reason = 'order-unknown'
      if (dated.length >= 2) {
        const spanDays = Math.round((dated[1].date.ms - dated[0].date.ms) / 86400000)
        note = '按正文日期：' + dated[0].v + ' ' + dated[0].date.ymd + ' → ' + dated[1].v + ' ' + dated[1].date.ymd + ' = ' + spanDays + ' 天' + (dated.some((r) => r.date.basis === 'born') ? '（其中一端只有 born，标估）' : '（正文日期；born 估不参与）') + '。'
        modeHint = 'direct'; reason = 'order-span'
      }
      const facts = rows.map((r) => ({ id: Number(r.p.id), title: String(r.p.title || '').slice(0, 26), value: r.v, unit: '', stale: staleOf(r.p), role: 'endpoint' }))
      return { sel, facts, gaps: sel.length < 2 ? ['缺端点：没找到两个版本各自的卡'] : [], conflicts: [], modeHint, reason, note, strong: dated.length >= 2 || sel.length >= 2, spanDays: dated.length >= 2 ? Math.round((dated[1].date.ms - dated[0].date.ms) / 86400000) : null }
    }
  }
  // ② 第一次/最早：发版卡按正文日期/版本排序
  if (need.first) {
    // 「第一次发版」先限定在标题明确带发版/发布/上线字样的卡；群消息/问答里的「发了四个版本」「0.1.2 版本」不算正式发版卡
    const rows = releaseRows(pool).filter((r) => /发版|发布|上线|发出|推出|发行|上架/.test(String(r.p.title || '')) && !/这不是发布|还没发|没发|不 publish/.test(rawOf(r.p)))
    if (!rows.length) for (const r of releaseRows(pool)) rows.push(r)
    rows.sort((a, b) => (a.date ? a.date.ms : 9e15) - (b.date ? b.date.ms : 9e15) || (a.ver ? a.ver.key : 9e15) - (b.ver ? b.ver.key : 9e15))
    const sel = rows.slice(0, 2).map((r) => mkSel(r.p, 'earliest', info, /20\d{2}[-年]\d{1,2}|0\.\d+\.\d+/))
    const first = rows[0]
    const note = first ? ('第一次正式发版：' + (first.ver ? first.ver.raw : '') + '（#' + first.p.id + '，' + (first.date ? first.date.ymd : '日期未知') + '）；发版/发布/上线/通用版/识胎线混在一起，先限定产品线。') : '没记到发版卡。'
    return { sel, facts: sel.map((x) => ({ id: x.id, title: String(x.p.title || '').slice(0, 26), value: rows.find((r) => Number(r.p.id) === x.id)?.ver?.raw || '', unit: '', stale: x.stale, role: 'earliest' })), gaps: sel.length ? [] : ['没记到发版卡'], conflicts: [], modeHint: first ? 'direct' : 'hedge', reason: first ? 'order-first' : 'order-unknown', note, strong: !!first }
  }
  // ③ 轮次标签排序（盲评6/7/8 谁先谁后）
  const scopeTerms = info.terms.map((x) => x.t).filter((t) => t.length >= 2 && /^[\u4e00-\u9fff]+$/.test(t))
  const li = labelInfo(pool, scopeTerms, need.query)
  // 只有问句里真的点名了「盲评 6、7、8」这种标签，才按标签排序；
  // 「先录 GMod 还是先拍识海」里出现「识海+数字」不算标签题。
  if (li && new RegExp(li.scope + '\\s*[0-9一二三四五六七八九十]').test(String(need.query || ''))) {
    const qDigits = [...new Set((need.query.match(/(?<!\d)\d{1,2}(?!\d)/g) || []).map(Number))]
    let rows = li.rows
    if (qDigits.length) rows = rows.filter((r) => qDigits.includes(r.label))
    const byLabel = new Map()
    for (const r of rows) { const c = byLabel.get(r.label); if (!c || sortByBornId(r.p, c.p) < 0) byLabel.set(r.label, r) }
    const labels = [...byLabel.keys()].sort((a, b) => a - b)
    const sel = labels.map((n) => mkSel(byLabel.get(n).p, 'order:' + n, info, new RegExp(li.scope + '\\s*' + n)))
    const facts = labels.map((n) => ({ id: Number(byLabel.get(n).p.id), title: String(byLabel.get(n).p.title || '').slice(0, 26), value: li.scope + n, unit: '', stale: staleOf(byLabel.get(n).p), role: 'label' }))
    const years = sel.map((x) => parseDateMs(rawOf(x.p))).filter(Boolean)
    const note = labels.length >= 2 ? ('按正文轮次标签：' + labels.join(' → ') + '；日期都在 ' + (years[0] ? years[0].ymd : '12-09') + ' 前后（born 估），先后按标签，别报具体几点。') : '没记到同题轮次标签。'
    return { sel, facts, gaps: labels.length >= 2 ? [] : ['缺轮次标签/只有一张'], conflicts: [], modeHint: labels.length >= 2 ? 'hedge' : 'hold', reason: labels.length >= 2 ? 'order-estimated' : 'order-unknown', note, strong: labels.length >= 2 }
  }
  // ④ 时间排序：哪个先 / 谁先谁后；取互补的两张，按正文日期/时段/版本排
  const rows = scorePool(pool, info)
  // 实体/动作词也补进来，确保两端都覆盖
  const picked = []
  const cover = new Set()
  for (let k = 0; k < 4 && rows.length; k++) {
    let best = null, bestS = -1
    for (const r of rows) {
      if (picked.some((x) => Number(x.p.id) === Number(r.p.id))) continue
      let ns = 0
      for (const m of r.m) if (!cover.has(m.t)) ns += m.idf
      const s = ns * 1.2 + r.s * 0.35
      if (s > bestS) { bestS = s; best = r }
    }
    if (!best || bestS <= 0) break
    picked.push(best)
    for (const m of best.m) cover.add(m.t)
  }
  // 需要至少 2；若只挑了 1，用原始分数补
  if (picked.length < 2) for (const r of rows) { if (!picked.some((x) => Number(x.p.id) === Number(r.p.id))) { picked.push(r); if (picked.length >= 2) break } }
  // 正文没有日期/时段时：非估 born（bornEstimated !== true）可当弱日期用；估 born 不参与
  const timeOf = (p) => {
    const t = parseTime(rawOf(p))
    if (t) return t
    if (p && p.bornEstimated !== true && Number(p.born) > 0) {
      const d = new Date(Number(p.born))
      return { ms: d.getTime(), ymd: d.toISOString().slice(0, 10), period: null, basis: 'born' }
    }
    return null
  }
  // 先后只拿前 2 个互补件判；多出来的只当上下文，不参与「全都要有可信时间」的门槛
  const core2 = picked.slice(0, 2)
  const withT = core2.map((r) => ({ ...r, t: timeOf(r.p) }))
  const timed = withT.filter((r) => r.t && r.t.ms > 0)
  const basisOf = (t) => (t ? (t.period != null ? 'text-time' : 'text-date') : 'unknown')
  let ordered = withT
  let modeHint = 'hedge', reason = 'order-unknown', note = ''
  if (withT.length >= 2 && timed.length === withT.length) {
    ordered = withT.slice().sort((a, b) => a.t.ms - b.t.ms || ((a.t.period ?? 9) - (b.t.period ?? 9)) || Number(a.p.id) - Number(b.p.id))
    const sameMs = ordered[0].t.ms === ordered[1].t.ms
    const periods = ordered.map((r) => r.t.period)
    if (sameMs && (periods[0] == null || periods[1] == null || periods[0] === periods[1])) {
      modeHint = 'hedge'; reason = 'order-tie'
      note = '两张都在 ' + ordered[0].t.ymd + '，没有更细时段 → 先后不排，只说都在同一天。'
    } else {
      modeHint = 'direct'; reason = 'order-text'
      note = '按正文时间/时段：#' + ordered[0].p.id + '（' + ordered[0].t.ymd + (ordered[0].t.period != null ? ' ' + Object.keys(PERIOD).find((k) => PERIOD[k] === ordered[0].t.period) : '') + '）先于 #' + ordered[1].p.id + '（' + ordered[1].t.ymd + (ordered[1].t.period != null ? ' ' + Object.keys(PERIOD).find((k) => PERIOD[k] === ordered[1].t.period) : '') + '）；只用正文日期/时段' + (ordered.some((r) => r.t.basis === 'born') ? '与非估 born' : '') + '，估 born 不参与。'
    }
  } else if (withT.length >= 2) {
    // 没有正文时间：看版本号、标签，或明确非估 born
    const vk = withT.map((r) => versionKey(rawOf(r.p)))
    if (vk.every(Boolean)) {
      ordered = withT.slice().sort((a, b) => versionKey(rawOf(a.p)).key - versionKey(rawOf(b.p)).key)
      modeHint = 'direct'; reason = 'order-version'
      note = '按版本号：' + ordered.map((r) => versionKey(rawOf(r.p)).raw).join(' < ') + '。'
    } else {
      const labels = withT.map((r) => { const m = rawOf(r.p).match(/(?:盲评|第)\s*([0-9一二三四五六七八九十]{1,3})/); return m ? cnToNum(m[1]) : null })
      if (labels.every((n) => n != null) && new Set(labels).size === labels.length) {
        ordered = withT.slice().sort((a, b) => { const ma = rawOf(a.p).match(/(?:盲评|第)\s*([0-9一二三四五六七八九十]{1,3})/); const mb = rawOf(b.p).match(/(?:盲评|第)\s*([0-9一二三四五六七八九十]{1,3})/); return cnToNum(ma[1]) - cnToNum(mb[1]) })
        modeHint = 'direct'; reason = 'order-label'
        note = '按正文阶段标签排序：' + ordered.map((r) => { const m = rawOf(r.p).match(/(?:盲评|第)\s*([0-9一二三四五六七八九十]{1,3})/); return m ? m[0] : '' }).filter(Boolean).join(' → ') + '。'
      } else {
        modeHint = 'hedge'; reason = 'order-unknown'
        note = '没有可信时间/标签能排先后（born 估或缺失）→ 只说两张都在、先后记不准。'
      }
    }
  }
  const sel = ordered.map((r) => mkSel(r.p, 'order', info))
  // 先后题只锁核心两端，第 3+ 张不塞（避免把不相干的日期卡带进来）
  // 规则：旧计划/作废卡标 stale，提示别把旧承诺当现在
  if (sel.some((x) => x.stale)) note += '（其中 #' + sel.filter((x) => x.stale).map((x) => x.id).join('、#') + ' 是旧计划/作废，别当现在。）'
  const facts = sel.map((x) => ({ id: x.id, title: String(x.p.title || '').slice(0, 26), value: '', unit: '', stale: x.stale, role: 'order' }))
  return { sel, facts, gaps: sel.length >= 2 ? [] : ['只有一项/缺件 → 不排先后'], conflicts: [], modeHint, reason, note, strong: sel.length >= 2 && (reason === 'order-text' || reason === 'order-version' || reason === 'order-label') }
}

function resolveCheck(need, info, pool) {
  const fam = familyWords(need.query)
  const famTerms = fam.map((w) => ({ t: norm(w), df: 1, idf: Math.log(1 + (pool.length + 1) / 2), key: w.length === 1 }))
  const uni = new Map()
  for (const t of [...info.terms, ...famTerms]) if (!uni.has(t.t)) uni.set(t.t, t)
  const terms = [...uni.values()]
  const rows = []
  for (const p of pool) {
    if (!p || p.dead || p.archived || p.quarantined) continue
    const m = matched(p, terms)
    if (!m.length) continue
    const title = norm(String(p.title || ''))
    let s = m.reduce((a, x) => a + x.idf * (x.key ? 0.55 : 1), 0)
    if (m.some((x) => title.includes(x.t))) s += 1.5
    if (ruleOf(p)) s += 2.2
    if (p.rule === true) s += 1.5
    rows.push({ p, m, s })
  }
  rows.sort((a, b) => b.s - a.s || Number(b.p.born || 0) - Number(a.p.born || 0))
  const top = rows[0] || null
  const sel = rows.slice(0, 3).map((r) => mkSel(r.p, ruleOf(r.p) ? 'rule' : 'evidence', info))
  const topHay = top ? rawOf(top.p) : ''
  const q = need.query
  // 命题极性：问戒烟/不抽烟，库里要明确写「戒了/不抽了/没戒/还在抽」才算有事实；
  // 只记到「抽烟+不劝」的规矩 → 规矩不是事实，不答戒没戒。
  const smokeQ = /烟|抽|戒/.test(q)
  const negUnknown = smokeQ && !/戒了|已经戒|不抽了|没抽了|戒烟了|没戒烟|还在抽|照抽/.test(topHay)
  let modeHint = 'direct', reason = 'check-rule', note = ''
  if (negUnknown) {
    modeHint = 'hedge'; reason = 'negation-unknown'
    note = '只记到规矩/事实（' + (top ? '#' + top.p.id + ' 抽烟、不劝' : '') + '），没记到「戒了/不抽了」的明确说法 → 别答戒了或没戒；把“没记到”和“没有”分开说。'
  } else if (!top) {
    modeHint = 'hold'; reason = 'check-missing'
    note = '没记到这条命题的极性证据 → 不说有/没有；直说没记到。'
  } else if (/能不能|可不可以|给不给|让不让|许不许/.test(q)) {
    modeHint = 'direct'; reason = 'check-rule'
    note = '按卡里的规矩答（规则卡是规矩，不是对已发生事实的断言）。'
  } else {
    modeHint = 'direct'; reason = 'check-evidence'
    note = ''
  }
  return { sel, facts: sel.map((x) => ({ id: x.id, title: String(x.p.title || '').slice(0, 26), value: '', unit: '', stale: x.stale, role: 'check' })), gaps: negUnknown ? ['缺「戒/没戒」的极性事实'] : [], conflicts: [], modeHint, reason, note, strong: !!top && (ruleOf(top.p) || top.m.some((x) => x.t.length >= 2 && !x.key)), negUnknown }
}

function resolveConditional(need, info, pool) {
  const rows = scorePool(pool, info)
  const actionTerms = info.terms.filter((t) => t.t.length >= 2 && /点醒|催|停|录|拍|写|改|发|签|戒|抽|喝|作废|放弃|拦|停掉|走|换|删|断/.test(t.t))
  const top = rows[0] || null
  // 条件里点名的实体/事件锚（GMod/抖音/点醒…）；「停掉别的插件」这种同词不同事的卡不算记录
  const anchorTerms = new Set()
  for (const e of info.entities) anchorTerms.add(norm(e))
  for (const t of info.terms) {
    if (t.df > 0 && t.df <= Math.max(6, pool.length * 0.03) && !actionTerms.some((a) => a.t === t.t)) anchorTerms.add(t.t)
  }
  const isAction = (t) => actionTerms.some((a) => a.t === t.t) || /点醒|催|停掉|作废|放弃|拦/.test(t.t)
  const topRecord = (r) => {
    if (!r) return false
    const acts = r.m.filter((m) => isAction(m))
    const anchors = r.m.filter((m) => anchorTerms.has(m.t) || info.entities.some((e) => hayOf(r.p).includes(norm(e))))
    return acts.length >= 1 && anchors.length >= 1 && r.s >= 2.2
  }
  let record = false
  let recCard = null
  for (const r of rows.slice(0, 6)) if (topRecord(r)) { record = true; recCard = r; break }
  const sel = []
  if (recCard) sel.push(mkSel(recCard.p, 'record', info))
  if (top && (!recCard || Number(top.p.id) !== Number(recCard.p.id))) sel.push(mkSel(top.p, 'context', info))
  const anchorCount = (r) => r.m.filter((m) => anchorTerms.has(m.t) || info.entities.some((e) => hayOf(r.p).includes(norm(e)))).length
  const anchoredRows = rows.filter((r) => anchorCount(r) > 0).sort((a, b) => anchorCount(b) - anchorCount(a) || b.s - a.s)
  const topAnchored = anchoredRows.filter((r) => anchorCount(r) >= 2)
  for (const r of (topAnchored.length ? topAnchored : anchoredRows.slice(0, 1))) {
    if (sel.length >= 3) break
    if (sel.some((x) => x.id === Number(r.p.id))) continue
    // 反事实无记录时只留与条件实体/事件锚相关的卡；别把「停掉别的插件」当相关事实
    sel.push(mkSel(r.p, 'context', info))
  }
  if (record) {
    return {
      sel, facts: sel.map((x) => ({ id: x.id, title: String(x.p.title || '').slice(0, 26), value: '', unit: '', stale: x.stale, role: 'record' })),
      gaps: [], conflicts: [], modeHint: 'hedge', reason: 'conditional-record',
      note: '卡里写的是已发生的经过（#' + (recCard ? recCard.p.id : sel[0].id) + '），不是反事实推演；只讲“当时实际怎样/谁说了什么”，别编“要是就会”。',
      strong: true, record: true, counterfactualUnknown: false,
    }
  }
  return {
    sel, facts: sel.map((x) => ({ id: x.id, title: String(x.p.title || '').slice(0, 26), value: '', unit: '', stale: x.stale, role: 'context' })),
    gaps: ['反事实没有记录 → hold，只陈述已知事实'], conflicts: [], modeHint: 'hold', reason: 'counterfactual-unknown',
    note: '这是反事实假设；库里没有“如果没…会怎样”的记录。只陈述已知事实（#' + (sel[0] ? sel[0].id : '') + ' 当时怎样），别推演未来、别把没记到当不会。',
    strong: !!top, record: false, counterfactualUnknown: true,
  }
}

function resolvePath(need, info, pool) {
  const rows = scorePool(pool, info)
  // 同题强卡：至少两个词命中，或命中标题 + 至少一个非单字词
  const strongRows = rows.filter((r) => r.m.length >= 2 || (r.m.some((m) => !m.key && String(r.p.title || '').includes(m.t)) && r.m.length >= 1))
  const baseRows = strongRows.length ? strongRows : rows
  const wantDate = /哪天|哪年|几号|什么时候|日期|签/.test(need.query)
  const wantHow = /判法|怎么判|判法是什么|人机对照/.test(need.query)
  const scoreRow = (r) => {
    let s = r.s
    const raw = rawOf(r.p)
    const title = String(r.p.title || '')
    if (wantDate && parseDateMs(raw)) s += 2.2
    if (wantDate && /回执|签|日期|哪天/.test(title + raw)) s += 1.2
    if (wantHow && /判法|裁判|人机对照|干活口气|判分|特征/.test(raw)) s += 2
    if (r.m.some((m) => !m.key && title.includes(m.t))) s += 1
    return s
  }
  const ranked = baseRows.slice().sort((a, b) => scoreRow(b) - scoreRow(a) || Number(b.p.born || 0) - Number(a.p.born || 0))
  const sel = []
  const qLabels = [...new Set((need.query.match(/(?<!\d)\d{1,2}(?!\d)/g) || []).map(Number))].filter((n) => n >= 1 && n <= 20)
  const li = labelInfo(pool, info.terms.map((x) => x.t), need.query)
  const labelQ = qLabels.length > 0 && li && new RegExp(li.scope + '\\s*' + qLabels[0]).test(need.query)
  const dateRe = wantDate ? /20\d{2}[-年]\d{1,2}[-月]\d{1,2}|\d{1,2}月\d{1,2}日/ : null
  if (labelQ) {
    // ① 答案卡 1 张（#961 第六位裁判）→ ② 同标签下最早的 2 张（#959/#960）→ ③ 不够再补
    if (ranked[0]) sel.push(mkSel(ranked[0].p, 'answer', info, dateRe))
    const same = []
    for (const p of pool) {
      if (!p || p.dead || p.archived || p.quarantined) continue
      if (!new RegExp(li.scope + '\\s*' + qLabels[0]).test(rawOf(p))) continue
      if (sel.some((x) => x.id === Number(p.id))) continue
      same.push(p)
    }
    same.sort(sortByBornId)
    for (const p of same) { if (sel.length >= 3) break; sel.push(mkSel(p, 'same-label', info)) }
    for (const r of ranked) { if (sel.length >= 3) break; if (!sel.some((x) => x.id === Number(r.p.id))) sel.push(mkSel(r.p, 'slot', info)) }
  } else {
    // ① 答案卡（最相关的 1–2 张）→ ② 其余高相关补到 ≤4
    for (const r of ranked) {
      if (sel.length >= 2) break
      sel.push(mkSel(r.p, 'answer', info, dateRe))
    }
    for (const r of ranked) { if (sel.length >= 4) break; if (!sel.some((x) => x.id === Number(r.p.id))) sel.push(mkSel(r.p, 'slot', info)) }
  }
  const first = sel[0] || null
  const strong = !!first && strongRows.length > 0 && ranked[0] && ranked[0].m.length >= 2
  const missing = !sel.length || (need.query && /回执|判法|首通/.test(need.query) && strongRows.length === 0)
  const hasTextDate = sel.some((x) => !!parseDateMs(rawOf(x.p)))
  let modeHint = 'direct', reason = 'path', directOk = true
  let note = first ? ('多跳/跨卡：' + sel.slice(0, 4).map((x) => '#' + x.id).join(' + ') + ' 搭起来看（含日期/属性的那张优先）。') : '没找到同题卡，别硬凑。'
  if (missing) { modeHint = 'hedge'; reason = 'multi-missing'; directOk = false }
  else if (wantDate && !hasTextDate) {
    // 问哪天但卡里只有估 born / 没写日期：不报确切日子（和 04 的 time-estimated 同口径）
    modeHint = 'hedge'; reason = 'time-estimated'; directOk = false
    note = '卡里没写明确日期（只有估的 born 或没写）→ 别报确切日子，只说记不准/大概；证据：' + sel.slice(0, 3).map((x) => '#' + x.id).join(' + ') + '。'
  }
  return { sel, facts: sel.map((x) => ({ id: x.id, title: String(x.p.title || '').slice(0, 26), value: '', unit: '', stale: x.stale, role: 'slot' })), gaps: missing ? ['必需件缺/同题卡不足'] : [], conflicts: [], modeHint, reason, note, strong, directOk }
}

export function composeEvidence({ query, cards, now = Date.now(), limit = 6 } = {}) {
  const need = composeNeed(query)
  if (!need) return null
  const pool = (Array.isArray(cards) ? cards : []).filter((p) => p && !p.dead && !p.archived && !p.quarantined)
  if (!pool.length) return null
  const info = buildQueryInfo(String(query || ''), need.exclude || '', pool)
  let res
  if (need.op === 'count' || need.op === 'update') res = resolveCount(need, info, pool)
  else if (need.op === 'compare') {
    if (need.metric) {
      const r = resolveCompareMetric(need, info, pool)
      if (r.blocked) {
        res = { sel: [], facts: [], missing: true, blocked: true, gaps: ['「' + need.exclude + '」没找到 → 先别排'], conflicts: [], modeHint: 'hold', reason: 'compare-excluded-missing', note: '没找到「' + need.exclude + '」这张卡 → 先别排，先确认「' + need.exclude + '」是哪条。', strong: false }
      } else if (r.missing) {
        res = { sel: (r.rows || []).slice(0, 3).map((x) => mkSel(x.p, 'value', info)), facts: (r.rows || []).map((x) => ({ id: Number(x.p.id), title: String(x.p.title || '').slice(0, 26), value: fmtValue(x.v), unit: '', stale: staleOf(x.p), role: 'value' })), missing: true, gaps: ['可比较的卡不足 2 张 → 排序不明就直说'], conflicts: [], modeHint: 'hedge', reason: 'compare-missing', note: '可比较的卡不足 2 张 → 排序不明就直说，别硬排。', strong: false }
      } else {
        const exNote = need.exclude ? ('已排除「' + need.exclude + '」' + (r.exCard ? '（#' + r.exCard.id + ' ' + fmtValue(metricValue(rawOf(r.exCard))) + '，仍作对照）' : '') + '；') : ''
        const rankTxt = r.rows.slice(0, 4).map((x) => '#' + x.p.id + ' ' + fmtValue(x.v)).join(' > ')
        res = {
          sel: r.sel, facts: r.facts, missing: false, excluded: r.exCard ? 1 : 0, blocked: false,
          gaps: [], conflicts: [], modeHint: 'direct', reason: 'compare-metric',
          note: '按卡里记载的数值：' + rankTxt + '；' + exNote + '答案 ' + (need.rank > 1 ? '第 ' + need.rank + ' 高' : '最高') + ' 是 #' + r.answer.p.id + '（' + fmtValue(r.answer.v) + '）。比较集先限定（别人的视频不算），同单位同量级。',
          strong: true, answerId: Number(r.answer.p.id), ranking: r.rows.map((x) => ({ id: Number(x.p.id), value: x.v, excluded: !!(r.exCard && Number(x.p.id) === Number(r.exCard.id)) })),
        }
      }
    } else if (need.conflict) {
      const r = resolveCompareConflict(need, info, pool)
      res = { sel: r.sel, facts: r.sel.map((x) => ({ id: x.id, title: String(x.p.title || '').slice(0, 26), value: '', unit: '', stale: x.stale, role: 'conflict' })), missing: !r.sel.length, gaps: r.sel.length ? [] : ['没找到两数的同题卡'], conflicts: r.conflict, modeHint: r.modeHint || 'hedge', reason: r.reason || 'compare-missing', note: r.note || (r.sel.length ? '两条/两个数摆一起，按对象与时间分开说。' : '没找到可比较的卡。'), strong: r.sel.length >= 2 }
    } else {
      const rows = scorePool(pool, info).slice(0, 4)
      const sel = rows.map((r) => mkSel(r.p, 'compare', info))
      res = { sel, facts: sel.map((x) => ({ id: x.id, title: String(x.p.title || '').slice(0, 26), value: '', unit: '', stale: x.stale, role: 'compare' })), missing: sel.length < 2, gaps: sel.length < 2 ? ['可比较的卡不足 2 张'] : [], conflicts: [], modeHint: sel.length >= 2 ? 'direct' : 'hedge', reason: sel.length >= 2 ? 'compare' : 'compare-missing', note: '按卡里的数值/对象对比；集合不明就说明范围；并列就说并列。', strong: sel.length >= 2 }
    }
  } else if (need.op === 'order') res = resolveOrder(need, info, pool)
  else if (need.op === 'check') res = resolveCheck(need, info, pool)
  else if (need.op === 'conditional') res = resolveConditional(need, info, pool)
  else res = resolvePath(need, info, pool)

  const sel = dedupeSel(res.sel || []).slice(0, 5)
  const required = sel.slice(0, 4)
  const out = {
    query: String(query || ''),
    op: need.op, kind: need.kind || need.op, unit: need.unit || '', exclude: need.exclude || '',
    terms: info.terms.slice(0, 12).map((x) => x.t),
    selected: sel.map((x) => ({ id: x.id, role: x.role, stale: !!x.stale, snippet: x.snippet, p: x.p, title: String(x.p.title || ''), born: x.born })),
    requiredIds: required.map((x) => x.id),
    cards: sel.map((x) => x.id),
    facts: res.facts || [],
    excluded: res.excluded || 0,
    blocked: !!res.blocked,
    missing: !!res.missing,
    gaps: res.gaps || [],
    conflicts: res.conflicts || [],
    modeHint: res.modeHint || '',
    reason: res.reason || '',
    note: res.note || '',
    strong: !!res.strong,
    record: !!res.record,
    counterfactualUnknown: !!res.counterfactualUnknown,
    negUnknown: !!res.negUnknown,
    directOk: res.directOk !== false,
    answerId: res.answerId || 0,
    spanDays: res.spanDays ?? null,
    labels: res.labels || [],
    _dbg: res._dbg || null,
    limit,
    now,
    _info: info,
  }
  out.block = renderComposeBlock(out)
  out.tokens = Math.ceil([...String(out.block || '')].length / 2)
  // 核验题（是不是/能不能/戒没戒）只补必需卡到展示尾，不重排 top1（普通题 top1 守门）；
  // 路径题里「哪天但只有估日期」也走软说，不重排。
  out.reorder = !!out.strong && need.op !== 'check' && out.directOk !== false
  // 槽位化词闸 query：只留最稀有的 1 个内容槽；比较/条件不改词闸
  try {
    if (need.op === 'compare' || need.op === 'conditional') out.gateQuery = ''
    else out.gateQuery = pickGateQuery(info, pool, String(query || ''))
  } catch { out.gateQuery = '' }
  return out
}

/** 槽位化词闸 query：最稀有的 1 个「卡原文里真出现」的内容槽（操作词 先/后 不进闸）。 */
function pickGateQuery(info, pool, query = '') {
  const cands = info.terms.filter((t) => t.df > 0 && t.t.length >= 2 && !t.key)
  // 词闸是 raw.includes 匹配（不去空格）：只挑在卡原文里真出现过的槽，别挑「第1集」这种卡上写成「第 1 集」的
  const rawHit = (t) => pool.some((p) => rawOf(p).toLowerCase().includes(t.t))
  // 「先录/先拍/先后」是操作词，不是内容槽；即使卡里出现也不当词闸必撞词
  const usable = cands.filter((t) => rawHit(t) && !/^[先后]/.test(t.t))
  usable.sort((a, b) => a.df - b.df || b.t.length - a.t.length || b.idf - a.idf)
  if (!usable[0]) return ''
  const t = usable[0].t
  // 词闸是大小写敏感的 raw.includes：英文槽还原成问句里的写法（GMod 而不是 gmod）
  if (/^[a-z0-9._+-]+$/.test(t)) {
    try {
      const m = String(query || '').match(new RegExp(t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'))
      if (m) return m[0]
    } catch {}
  }
  return t
}

const HEAD = { count: '【组合题·计数】', update: '【组合题·计数】', compare: '【组合题·比较】', order: '【组合题·顺序】', conditional: '【组合题·条件】', check: '【组合题·核验】', path: '【组合题·多跳】' }

export function renderComposeBlock(r) {
  if (!r) return ''
  const kind = r.op === 'update' ? 'count' : r.op
  const head = HEAD[kind] || '【组合题·证据】'
  const lines = [head]
  const snip = (x) => '#' + x.id + (x.snippet ? ' ' + x.snippet : '')
  const sel = (r.selected || []).slice(0, 5)
  if (kind === 'count') {
    const unit = r.unit ? '（' + r.unit + '）' : ''
    const facts = (r.facts || []).filter((f) => f && f.value)
    if (r.labels && r.labels.length) {
      lines.push('· 问数量' + unit + '：记到的轮次/阶段标签 ' + r.labels.join('、') + '；卡里没有总计数字。')
    } else if (facts.length) {
      lines.push('· 问数量' + unit + '：卡里写的数：' + facts.slice(0, 5).map((f) => f.value + '（#' + f.id + (f.stale ? '，旧计划/作废' : '') + '）').join('、'))
    } else {
      lines.push('· 问数量' + unit + '：没找到写明的数（缺）')
    }
    if (sel.length) lines.push('· 记到这几张：' + sel.map(snip).join('；'))
    if (r.conflicts && r.conflicts.length) {
      lines.push('· 冲突/更新：' + r.note)
    } else {
      lines.push('· 逐张对：别拿一张卡的数当总数；' + (r.missing ? '缺件，别硬凑。' : '没有总计卡/列不全就明说缺哪张，不敢说“一共就这些”。'))
    }
  } else if (kind === 'compare') {
    if (r.note) lines.push('· ' + r.note)
    if (sel.length) lines.push('· 对照卡：' + sel.map(snip).join('；'))
    const ex = (r.selected || []).find((x) => x.role === 'excluded')
    if (ex || r.excluded) lines.push('· 已排除「' + r.exclude + '」' + (r.excluded || 0) + ' 张' + (ex ? '（#' + ex.id + ' 留作对照）' : '') + '；剩下的再排。')
    if (r.blocked) lines.push('· 没找到「' + r.exclude + '」这张卡 → 先别排，先确认「' + r.exclude + '」是哪条。')
    lines.push('· 按卡里的数排，别把最大当第二；' + (r.missing ? '可比较的卡不足 2 张 → 排序不明就直说，别硬排。' : '排序依据写清；并列就说并列。'))
  } else if (kind === 'order') {
    if (r.note) lines.push('· ' + r.note)
    if (sel.length) lines.push('· 顺序件：' + sel.map(snip).join('；'))
    lines.push('· 只用正文日期/时段/版本号/轮次标签排；估 born 不参与，同档不排先后。')
  } else if (kind === 'conditional') {
    if (sel.length) lines.push('· 相关事实：' + sel.map(snip).join('；'))
    lines.push('· ' + (r.record ? r.note : '没记到“如果没…会怎样”的记录；只陈述已知事实，不推演未来。'))
  } else if (kind === 'check') {
    if (sel.length) lines.push('· 相关卡：' + sel.map(snip).join('；'))
    lines.push('· ' + (r.note || '规则卡是规矩，不是事实；没记到极性就说没记到。'))
  } else {
    if (sel.length) lines.push('· 要合起来看的：' + sel.map(snip).join('；'))
    lines.push('· ' + (r.note || '缺哪件说哪件；多跳缺目标就直说，别拿邻卡当答案。'))
  }
  let text = lines.join('\n')
  // 预算：估算 token = chars/2 ≤ 350 → 最多 700 字符；逐张截断卡片句，仍超则只留缺口
  if ([...text].length > 700) {
    const kept = [head]
    if (r.note) kept.push('· ' + [...r.note].slice(0, 96).join(''))
    for (const x of sel.slice(0, 5)) kept.push('· #' + x.id + ' ' + [...(x.snippet || '')].slice(0, 30).join(''))
    if (r.excluded) kept.push('· 已排除「' + r.exclude + '」；对照卡仍在。')
    if (r.missing || r.blocked) kept.push('· 缺件/不确定就直说，别硬凑。')
    text = kept.join('\n')
    if ([...text].length > 700) {
      const k2 = [head]
      if (r.note) k2.push('· ' + [...r.note].slice(0, 60).join(''))
      for (const x of sel.slice(0, 5)) k2.push('· #' + x.id + ' ' + [...(x.snippet || '')].slice(0, 18).join(''))
      if (r.missing || r.blocked) k2.push('· 缺件就直说。')
      text = k2.join('\n')
    }
  }
  return text
}

/** 槽位化词闸 query：只留最稀有的 1 个内容槽（找不到就返回 ''，调用方走原 query）。 */
export function composeGateQuery(query, cards) {
  const need = composeNeed(query)
  if (!need) return ''
  // 比较/条件不改词闸（属性/实体槽太散，交给选件与锁卡）；计数/顺序/核验/多跳可用槽位化闸
  if (need.op === 'compare' || need.op === 'conditional') return ''
  const pool = (Array.isArray(cards) ? cards : []).filter((p) => p && !p.dead && !p.archived && !p.quarantined)
  if (!pool.length) return ''
  const info = buildQueryInfo(String(query || ''), need.exclude || '', pool)
  return pickGateQuery(info, pool, String(query || ''))
}

/**
 * multi-card lock：把组合选件锁进展示列表（2–4 核心件，最多 5 件枚举）。
 * 强选件（组合题命中且证据可信）时按组合顺序置于最前；弱选件只补尾、不重排。
 */
export function lockCompose(list, result, limit, pool) {
  const arr = Array.isArray(list) ? list.slice() : []
  if (!result || !result.selected || !result.selected.length) return arr
  const lim = Math.max(1, Math.floor(Number(limit) || arr.length || 6))
  const byId = new Map()
  for (const x of (pool || [])) {
    const p = x && x.p ? x.p : x
    if (p && p.id !== undefined) byId.set(Number(p.id), x && x.p ? x : { p, hit: 1, rel: 0.9, score: 0.9, why: ['组合'] })
  }
  for (const x of arr) { const p = x && x.p ? x.p : x; if (p && p.id !== undefined && !byId.has(Number(p.id))) byId.set(Number(p.id), x) }
  const itemOf = (id) => {
    const sel = result.selected.find((s) => Number(s.id) === Number(id))
    if (sel && sel.p) return { p: sel.p, hit: 1, rel: 0.9, score: 0.9, why: ['组合'], _compose: true }
    const x = byId.get(Number(id))
    if (!x) return null
    return x && x.p ? { ...x, _compose: true } : { p: x, hit: 1, rel: 0.9, score: 0.9, why: ['组合'], _compose: true }
  }
  const selIds = result.selected.map((x) => Number(x.id))
  const itemId = (x) => Number(x && x.p ? x.p.id : x && x.id)
  const cap = Math.max(lim, Math.min(selIds.length, 5))
  if (result.strong && result.reorder !== false) {
    const out = []
    const seen = new Set()
    for (const id of selIds) {
      const it = itemOf(id)
      if (it && !seen.has(id)) { out.push(it); seen.add(id) }
    }
    for (const x of arr) {
      const id = itemId(x)
      if (!seen.has(id)) { out.push(x); seen.add(id) }
    }
    return out.slice(0, cap)
  }
  // 弱：原有顺序不动，只把缺的选件从尾部换进来
  const out = arr.slice()
  for (const id of selIds) {
    if (out.some((x) => itemId(x) === id)) continue
    const it = itemOf(id)
    if (!it) continue
    if (out.length < lim) { out.push(it); continue }
    let cut = -1
    for (let i = out.length - 1; i >= 0; i--) if (!selIds.includes(itemId(out[i]))) { cut = i; break }
    if (cut >= 0) out.splice(cut, 1)
    out.push(it)
  }
  return out.slice(0, Math.max(lim, Math.min(selIds.length, 5)))
}

/** 给 answerPolicy 的精简 compose 视图（只传缺口/判定/选件，不传全卡）。 */
export function composePolicyView(r) {
  if (!r) return null
  return {
    op: r.op, kind: r.kind, modeHint: r.modeHint, reason: r.reason, note: r.note,
    missing: !!r.missing, blocked: !!r.blocked,
    selected: (r.selected || []).slice(0, 4).map((x) => ({ id: x.id, p: x.p, title: x.title })),
    gaps: r.gaps || [], conflicts: r.conflicts || [],
    excluded: r.excluded || 0, record: !!r.record, strong: !!r.strong,
    answerId: r.answerId || 0, spanDays: r.spanDays ?? null, directOk: r.directOk !== false,
  }
}

export default { composeMode, composeGateMode, composeNeed, composeEvidence, composeGateQuery, renderComposeBlock, lockCompose, composePolicyView }
