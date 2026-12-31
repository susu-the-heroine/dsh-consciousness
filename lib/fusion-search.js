/**
 * 面板搜索 · 语义兜底层（2026-12-28，第二轮调优）
 * ==================================================
 * 为什么不用 substring：面板原来只搜展示的 26 张卡，且只会字面包含；
 * 用户问「我生过什么病」时，库里是「哮喘、骨折与手术刀」「阑尾炎与洋葱圈」，字面一个都对不上。
 *
 * v0.4 初版做了：全库 alive 卡 + 意图识别 + 同义词/领域扩展 + 字段权重。
 * 2026-12-28 用真实 live main + 30 条评测题（scripts/search-eval.mjs）找出四类硬伤，这版逐条修：
 *   1. 根本没搜 `alias`（「别人会怎么问这条」）和 `triggers`（「问到这些词该想起它」）——
 *      库里 400 多张卡自带口语问法（例：#972 的别名就是「真名叫什么」这种问法、#1004「识海现在方向是什么，还做商业化吗」），
 *      这是最该接的一层别名/实体匹配，之前完全浪费了。
 *      注意：作者的真名/家产/地名/称呼不写进随包词表；这些靠卡片自己的 alias/entities/title 命中，
 *      通用概念（真名、本名、家里、资产、生活费、退路、底气）才进默认词表。
 *   2. 意图是一个大袋子：问「识海方向」会把「识胎/三守恒/版本」全拉进来；问「发烧」会把哮喘、骨折卡顶到前面。
 *      现在拆成 16 个细意图（可同时命中多个），且「身体/生病」按症状分组：问烧只扩烧，问生过什么病才扩全病种。
 *   3. 字面切词把跨词边界的碎片也当关键词：`我发`、`他真`、`海现`、`么给`、`的规`、`天吊`……
 *      于是「我发过烧吗」前 10 全是「我发什么给他」；负例「怎么给猫剪指甲」也能撞出 3 条。
 *      现在：词典真词 + 英文/数字整词 + 领域词优先；OOV 片段才退化成 2/3-gram，并过滤边界停用字/停用词。
 *   4. 打分重叠重复计：`版本号` 会同时按 `版本号`、`版本`、`本号` 算三遍；长标题里叠几个词就飞。
 *      现在同字段内按字符区间去重：不重叠的词正常累加，重叠的只给 0.3 的重复分。
 *   5. 还加了：承诺卡/规矩卡的类型加成（按承诺人 he/she 分、未兑现 open 加成）、
 *      身体意图的「多病种共现」加成、旧值默认不混入（问旧说法/改口/以前才翻）、
 *      无意图/主题的字面查询做覆盖率闸（挡住「火星殖民计划」只凭「计划」撞出融资卡）。
 *
 * 说清楚：这是「意图 + 领域词表 + 别名/实体/类别匹配 + 字段权重」，不是双塔/向量语义。
 * 它不写库、不调模型、不读 key；返回 why，说明为什么排它，方便核。
 */
import { gramsOf, expandQuery, segmentWords, STOP_CHARS, STOP_WORDS } from './text.js'
import { cardTimeFit, textDateMatch } from './temporal.js'
import { contentRuns } from './answerability.js'

/* ------------------------------------------------------------------ *
 * 1. 停用词 / 边界字
 * ------------------------------------------------------------------ */
const EXTRA_STOP = new Set([
  '还有', '到底', '不算', '之后', '以前', '现在', '以后', '大概', '好像', '是不是', '能不能', '有没有',
  '可不可以', '的话', '怎么样', '怎样', '多久', '几点', '几位', '哪些', '哪个', '哪里', '为什么', '多少',
  '什么', '怎么', '一下', '请问', '已经', '可以', '不能', '没有', '不是', '还是', '但是', '因为', '所以',
  '如果', '知道', '觉得', '认为', '应该', '需要', '可能', '一定', '有点', '一点', '一些', '这种', '那种',
  '我们', '你们', '他们', '自己', '东西', '事情', '问题', '地方', '时间', '如何', '是否', '或者', '而且',
  '然后', '其实', '真的', '不过', '只是', '也是', '都是', '就是', '一个', '这个', '那个', '这些', '那些',
  '为什', '么样', '那些', '这些',
])
const STOP = new Set([...STOP_WORDS, ...EXTRA_STOP])

/** 出现在词首/词尾就说明这个词是跨词碎片（「我发」「的真」「海现」「天吊」） */
const EDGE_STOP = new Set([
  ...STOP_CHARS,
  '我', '你', '他', '她', '它', '咱', '们', '这', '那', '哪', '谁', '什', '么', '怎',
  '吗', '呢', '吧', '啊', '哦', '嗯', '呀', '嘛', '啦', '咯', '呗',
  '还', '又', '再', '很', '太', '把', '被', '给', '让', '从', '跟', '向', '于', '而', '但', '却',
  '或', '及', '等', '个', '些', '种', '样', '没', '别', '才', '只',
])

/** 查的是关系/情况这类泛词时，直接命中只能算弱证据，别压过真正的实体词 */
const WEAK_WORDS = new Set([
  '关系', '情况', '条件', '原因', '结果', '方向', '状态', '意思', '内容', '变化', '程度', '标准', '要求',
  '办法', '方式', '功能', '作用', '区别', '联系', '意义', '感觉', '版本', '项目', '进展', '过程', '样子',
  '身体', // 「我身体怎么样」问的是身体这个主题，不能靠「身体」两个字把身体面板/身体约定顶上去
])

const norm = (s) => String(s == null ? '' : s).toLowerCase().replace(/\s+/g, ' ').trim()
const clause = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').slice(0, n)
const modeTag = (p) => p.rule === true ? '规矩' : ((p.kind === 'promise' || p.promiseWhat) ? '承诺' : (p.needsReview ? '待复核' : (p.supersededBy ? '旧值' : '事实')))
function rawRefOf(p) {
  const r = p && p.evidenceRef
  if (!r) return null
  if (r.file) return { file: r.file, line: Number(r.line) || 0 }
  if (r.rawRef && r.rawRef.file) return { file: r.rawRef.file, line: Number(r.rawRef.line) || 0 }
  return null
}

/** 一条卡能拿来搜的六块文本。alias / triggers 是这轮补的。 */
function fieldsOf(p) {
  const her = p && p.herSide ? [p.herSide.felt, p.herSide.wanted, p.herSide.did, p.herSide.regret].filter(Boolean).join(' ') : ''
  const alias = Array.isArray(p.alias) ? p.alias.join(' ') : (p.alias || '')
  const triggers = Array.isArray(p.triggers) ? p.triggers.join(' ') : (p.triggers || '')
  const notes = Array.isArray(p.notes) ? p.notes.map((n) => n && n.text).filter(Boolean).join(' ') : ''
  return {
    title: norm([p.title, p.titleFull, p.promiseWhat].filter(Boolean).join(' ')),
    alias: norm(alias),
    entity: norm([Array.isArray(p.entities) ? p.entities.join(' ') : (p.entities || ''), triggers].filter(Boolean).join(' ')),
    cat: norm(Array.isArray(p.category) ? p.category.join(' ') : (p.category || '')),
    body: norm([p.text, p.evidence, p.promiseWhat, p.said, p.replied, p.after, p.note, her, notes].filter(Boolean).join(' ')),
    quote: norm((p.evidenceRef && p.evidenceRef.quote) || ''),
  }
}

/* ------------------------------------------------------------------ *
 * 2. 意图表（16 个细意图；顺序决定 base.intent 的主标签，可同时命中多个）
 * ------------------------------------------------------------------ */
const P = (arr, w) => arr.map((x) => (Array.isArray(x) ? x : [x, w]))

/** 字面切词规则：停用/跨词碎片一律不单独当关键词 */
function isNoiseTerm(t) {
  if (!t || t.length < 2) return false
  if (STOP.has(t)) return true
  if (EDGE_STOP.has(t[0]) || EDGE_STOP.has(t[t.length - 1])) return true
  if (/[的了吗呢吧啊哦嗯呀嘛]/.test(t)) return true
  for (const w of STOP) if (w.length >= 2 && t.includes(w)) return true
  return false
}

/* ---- 身体 / 生病 ---- */
const ILLNESS_CORE = [
  '哮喘', '阑尾炎', '阑尾', '骨折', '掌骨', '手术', '吊针', '住院', '过敏', '发烧', '感冒', '吃药',
  '头孢', '洋葱圈', '腰疼', '受伤', '伤口', '疾病', '生病', '疼痛', '咳嗽', '头疼',
]
const ILLNESS_GENERIC = [['身体', 0.28], ['健康', 0.25], ['肉体', 0.3], ['肉身', 0.3], ['底子', 0.3], ['生病', 0.5], ['疾病', 0.55]]
// 症状词（腰疼/疼痛）不是病种：给低一档，别把「关于身体的约定」顶到「掌骨骨折」前面
const ILLNESS_SYMPTOM = new Set(['腰疼', '疼痛'])
const ILLNESS_FOCUS = [
  {
    id: 'fever', re: /(发烧|低烧|高烧|体温|烧到|发着烧|有点烧|发过?烧|烧了|烧着|38\.2)/,
    terms: P([['发烧', 0.95], ['烧', 0.5], ['体温计', 0.9], ['体温', 0.85], ['38.2', 0.9], ['发着烧', 0.9], ['发热', 0.75], ['感冒', 0.65], ['吃药', 0.7], ['烧到', 0.8]], 0.8),
  },
  {
    id: 'treatment', re: /(吊针|手术|住院|头孢|洋葱圈|舌头|伤口|受伤|疼|痛|开刀|消炎)/,
    terms: P([['吊针', 0.95], ['阑尾炎', 0.9], ['阑尾', 0.75], ['手术', 0.8], ['头孢', 0.9], ['洋葱圈', 0.9], ['舌头', 0.95], ['疼', 0.65], ['疼痛', 0.75], ['受伤', 0.75], ['伤口', 0.7], ['住院', 0.8], ['发烧', 0.5]], 0.8),
  },
  {
    id: 'asthma', re: /(哮喘)/,
    terms: P([['哮喘', 0.95], ['吊针', 0.55], ['头孢', 0.55], ['过敏', 0.65], ['发烧', 0.55]], 0.8),
  },
  {
    id: 'injury', re: /(骨折|掌骨|受伤|伤口)/,
    terms: P([['骨折', 0.95], ['掌骨', 0.9], ['手术', 0.7], ['受伤', 0.75], ['伤口', 0.7]], 0.8),
  },
  {
    id: 'waist', re: /(腰疼|腰酸|腰)/,
    terms: P([['腰疼', 0.95], ['腰', 0.7], ['椅子', 0.6], ['深蹲', 0.5], ['久坐', 0.6]], 0.8),
  },
  {
    id: 'allergy', re: /(过敏)/,
    terms: P([['过敏', 0.95], ['发烧', 0.6]], 0.8),
  },
  {
    id: 'cold', re: /(感冒|咳嗽)/,
    terms: P([['感冒', 0.9], ['发烧', 0.8], ['咳嗽', 0.85], ['吃药', 0.75]], 0.8),
  },
]
// 共现只数「病种」：阑尾炎/阑尾只算一次；腰疼/伤口这类症状不算病种，免得一张卡靠同义反复吃加成
const ILLNESS_CORE_FOR_BONUS = new Set(['哮喘', '阑尾炎', '骨折', '掌骨', '手术', '住院', '过敏', '发烧', '感冒', '受伤', '疾病', '咳嗽', '头疼', '疼痛'])

function illnessEntries(q) {
  const focus = ILLNESS_FOCUS.find((f) => f.re.test(q))
  if (focus) {
    return { entries: [...focus.terms, ...ILLNESS_GENERIC], expanded: focus.terms.map((x) => x[0]).slice(0, 8), focus: focus.id }
  }
  return {
    entries: [...ILLNESS_CORE.map((t) => [t, ILLNESS_SYMPTOM.has(t) ? 0.62 : 0.82]), ...ILLNESS_GENERIC],
    expanded: ILLNESS_CORE.slice(0, 8),
    focus: '',
  }
}

/* ---- 规矩 / 铁律 ---- */
const RULE_BASE = P([
  '规矩', '铁律', '规定', '不许', '不准', '禁止', '必须', '原则', '底线', '硬规矩', '记牢', '规则',
], 0.8)
// 只问「规矩」本身（我有什么规矩）时才展开的通用属性词；问「改代码前先看什么」「发版谁说了算」时不能全拉进来
const RULE_PROPS = P([
  '测试', '沙箱', '实验', '库里', '别人', '给别人', '用户', '通用', '一个人调', '调参',
], 0.8)
const RULE_FOCUS = {
  testing: P(['测试', '沙箱', '沙箱海', '真库', '实验', '库里', '试一下'], 0.9),
  external: P(['对外', '方向', '真东西', '口径', '外人', '转述', '公开', '别人'], 0.85),
  coding: P(['改代码', '改之前', '动手前', '先看', '先查', '现查', 'grep', '过三句', '改东西'], 0.9),
  release: P(['发版', '点头', '发布', '发不发'], 0.85),
  compress: P(['压缩', '上下文', '规矩'], 0.8),
  oldmem: P(['旧记忆', '线索', '现查', '做没做', '旧事'], 0.85),
  everyone: P(['一个人', '代表', '所有人', '外推', '陌生人'], 0.8),
  general: P(['别人', '给别人', '通用', '一个人调', '调参', '用户', '装机'], 0.8),
  smoke: P(['吸烟', '喝酒', '劝', '烟酒'], 0.9),
}
function ruleEntries(q) {
  const out = [...RULE_BASE]
  if (RULE_BROAD_RE.test(q)) out.push(...RULE_PROPS)
  if (/(测试|真库|沙箱|实验|库里|在他库)/.test(q)) out.push(...RULE_FOCUS.testing)
  if (/(对外|外人|回答|公开|口径|转述)/.test(q)) out.push(...RULE_FOCUS.external)
  if (/(改代码|改之前|动手|先看|先查|grep|改东西)/.test(q)) out.push(...RULE_FOCUS.coding)
  if (/(发版|发布|点头)/.test(q)) out.push(...RULE_FOCUS.release)
  if (/(压缩|上下文)/.test(q)) out.push(...RULE_FOCUS.compress)
  if (/(旧记忆|现查|做没做|线索)/.test(q)) out.push(...RULE_FOCUS.oldmem)
  if (/(一个人|代表|所有人)/.test(q)) out.push(...RULE_FOCUS.everyone)
  if (/(别人|给别人|通用|一个人调|调参|用户)/.test(q)) out.push(...RULE_FOCUS.general)
  if (/(吸烟|喝酒|劝)/.test(q)) out.push(...RULE_FOCUS.smoke)
  return out
}
const RULE_BROAD_RE = /(规矩|规定|铁律|原则|底线|不许|不准|禁止)/

/* ---- 识海 / 识胎 / 版本 / 融资：按问法拆子词表（2026-12-28 第二轮） ----
 * 初版把这些都塞进一个大袋子：问「识海方向」把识胎/三守恒/版本全拉进来；
 * 问「云汉和真格到账了吗」把条款/期权池/创始人全拉进来，结果融资条款卡（1088）压过云汉卡（987）。
 * 现在只加「这一问用得上」的那组。 */
function seaEntries(q) {
  const out = P([['识海', 0.95], ['面板', 0.8], ['记忆插件', 0.65], ['功能', 0.35], ['记忆', 0.3]], 0.7)
  if (/(星图|星页|意识海页)/.test(q)) out.push(...P([['星图', 0.9]], 0.9))
  if (/(方向|商业化|变现|目标|战略|规划|接下来|以后|路线|怎么走|前景|收费)/.test(q)) {
    out.push(...P([['方向', 0.85], ['商业化', 0.85], ['自动化', 0.75], ['目标', 0.75], ['三条线', 0.8], ['挖深', 0.75], ['回识海', 0.85], ['顶级', 0.6], ['大指令', 0.65], ['收费', 0.6], ['变现', 0.7], ['上线', 0.4]], 0.7))
  }
  if (/(发版|发布|版本)/.test(q)) out.push(...P([['发布', 0.6], ['发版', 0.55], ['版本', 0.45]], 0.5))
  return out
}

function shitaiEntries(q) {
  // 识胎本体（问「内测找的谁」时只该扩这些＋内测词，别把「三系统/内嵌/关系」类卡全顶上来）
  const out = P([
    '识胎', '人格守恒', '独立生命', '独立', '交付包', '插件市场', '授权', '三个仓', '0.1.6', '0.3.2',
  ], 0.7)
  // 问「识胎和识海什么关系 / 三个一起讲」才扩关系/口径词；问「内测找的谁」别把 990/1014/991 顶上来
  if (/(关系|区别|一起|对外|口径|介绍|三守恒|三样|三个|三系统|内嵌|隔离|世界卡|白板)/.test(q)) {
    out.push(...P(['三守恒', '三个一起', '三样', '对外', '口径', '三系统', '内嵌', '不可换', '别混', '一起讲', '会话隔离', '世界卡', '白板'], 0.7))
  }
  if (/(内测|回执|首通|首发|找的谁|测试人|反馈|水平|结果)/.test(q)) {
    out.push(...P([['内测', 0.95], ['首发', 0.8], ['回执', 0.85], ['首通', 0.85], ['反馈', 0.75], ['授权书', 0.75], ['出声', 0.7], ['含金量', 0.7], ['测试人', 0.75], ['mock', 0.65], ['内测人', 0.8], ['能打', 0.55], ['第一条', 0.6], ['key', 0.5]], 0.7))
  }
  if (/(盲评|判分器|阈值|40\/40|盲测|双底座|Qwen)/i.test(q)) {
    out.push(...P([['盲评', 0.8], ['判分器', 0.8], ['阈值', 0.7], ['盲测', 0.8], ['双底座', 0.7], ['Qwen3', 0.6], ['mock', 0.6], ['40/40', 0.7]], 0.7))
  }
  return out
}

function versionEntries(q) {
  const out = P([['版本号', 0.95], ['版本', 0.85], ['发版', 0.75], ['上线', 0.5], ['npm', 0.5], ['发布', 0.4], ['识海', 0.35], ['识胎', 0.35]], 0.7)
  if (/(现在|当前|最新|多少|是什么|哪个|一直)/.test(q)) {
    out.push(...P([['0.8.0', 0.95], ['0.7.7', 0.85], ['固定', 0.8], ['不升号', 0.9], ['版本统一', 0.9], ['统一', 0.7], ['一直用', 0.75], ['0.7.5', 0.5], ['0.1.6', 0.5], ['0.3.2', 0.5], ['0.5.0', 0.5], ['0.5.3', 0.5], ['生效', 0.5], ['发出去了', 0.5]], 0.75))
  }
  if (/(十进制|进位|9 之后|后面|怎么进)/.test(q)) {
    out.push(...P([['十进制', 0.85], ['进位', 0.85], ['0.4.0', 0.85], ['0.3.9', 0.85], ['0.3.10', 0.75]], 0.75))
  }
  if (/(发版|发出去|上线|npm|发布)/.test(q)) {
    out.push(...P([['发版', 0.85], ['发版前', 0.6], ['双线', 0.6], ['发出去了', 0.65], ['生效', 0.55], ['npm', 0.6], ['上线', 0.55], ['发布', 0.5]], 0.7))
  }
  return out
}

function financeEntries(q) {
  const out = P([['融资', 0.9], ['投资', 0.8], ['投递', 0.85], ['投了', 0.75], ['到账', 0.85], ['云汉', 0.9], ['真格', 0.9], ['给钱', 0.75], ['算力', 0.6], ['Token Grant', 0.8], ['奇绩', 0.65], ['智谱', 0.6], ['月之暗面', 0.55], ['资金', 0.55], ['邀请', 0.6], ['查证', 0.55], ['骗子', 0.55], ['审核', 0.55], ['进展', 0.55]], 0.7)
  if (/(多少钱|多少|要多少|万|融资额|估值|股份|股权|期权|条款|口径|占比|让多少|%)/.test(q)) {
    out.push(...P([['100 万', 0.85], ['100万', 0.85], ['10%', 0.8], ['15%', 0.7], ['5%', 0.7], ['20%', 0.6], ['股权', 0.85], ['期权池', 0.9], ['投后', 0.75], ['创始人', 0.65], ['估值', 0.85], ['股份', 0.85], ['5 万', 0.7], ['条款', 0.95], ['口径', 0.9], ['条款定稿', 0.7], ['融资额', 0.7], ['要多少钱', 0.9], ['多少钱', 0.8], ['期权', 0.8]], 0.75))
  }
  if (/(到账|投了|投递|进展|成了吗|给钱|算力|钱线|邀请|审核|过没过|到账了)/.test(q)) {
    out.push(...P([['到账', 0.95], ['到账了吗', 0.98], ['到账了', 0.9], ['投递', 0.9], ['投了', 0.8], ['给钱', 0.85], ['算力', 0.7], ['Token Grant', 0.85], ['5 万', 0.75], ['现金', 0.7], ['额度', 0.7], ['奇绩', 0.7], ['智谱', 0.65], ['月之暗面', 0.6], ['查证', 0.6], ['骗子', 0.6], ['邀请', 0.65], ['审核', 0.6], ['过没过', 0.6], ['进展', 0.6]], 0.7))
  }
  out.push(...P([['路演', 0.35], ['BP', 0.3], ['商业', 0.35], ['变现', 0.4], ['合伙人', 0.4], ['团队', 0.35], ['场地', 0.35], ['招人', 0.35]], 0.35))
  return out
}

function intentEntriesFor(it, q) {
  if (it.id === 'illness') return illnessEntries(q).entries
  if (it.id === 'rule') return ruleEntries(q)
  if (it.id === 'sea') return seaEntries(q)
  if (it.id === 'shitai') return shitaiEntries(q)
  if (it.id === 'version') return versionEntries(q)
  if (it.id === 'finance') return financeEntries(q)
  return [...(it.core || []), ...(it.soft || [])]
}

const INTENTS = [
  {
    id: 'illness', label: '身体 / 生病',
    re: /(生过?[^。？?]{0,6}病|什么病|生病|疾病|身体|健康|住院|手术|哮喘|阑尾|骨折|掌骨|吊针|过敏|发烧|低烧|高烧|体温|发着烧|发过?烧|感冒|咳嗽|吃药|医院|疼|痛|受伤|伤口|腰疼|头孢|洋葱圈|舌头)/,
    expanded: ILLNESS_CORE.slice(0, 8),
  },
  {
    id: 'promise', label: '承诺 / 答应',
    re: /(答应|承诺|约定|说好|保证|欠着|欠我|未兑现|没兑现|兑现|欠了)/,
    core: P(['承诺', '答应', '约定', '说好', '保证', '未兑现', '没兑现', '兑现', '欠着', '欠我', '欠了'], 0.85),
    soft: P(['答应过', '承诺过', '当时说'], 0.6),
    expanded: ['承诺', '答应', '约定', '说好', '未兑现', '欠着'],
  },
  {
    id: 'rule', label: '规矩 / 铁律',
    re: /(规矩|规定|不许|不准|禁止|铁律|原则|底线|沙箱|真库|改代码|改之前|先看|先查|对外.{0,6}(回|回答|说|口径)|发版.{0,8}(谁|点头|说了算|说|算)|谁说了算|能不能在.{0,6}(做|碰|试)|测试.{0,8}(真库|库里|沙箱)|吸烟|喝酒|劝)/,
    expanded: ['规矩', '铁律', '规定', '不许', '底线', '硬规矩'],
  },
  {
    id: 'name', label: '名字 / 称呼',
    re: /(真名|本名|名字|名叫|叫什么|叫啥|称呼|命名|改名)/,
    core: P([['真名', 1.5], ['本名', 1.25], ['名字', 0.7], ['称呼', 0.55], ['命名', 0.5], ['叫什么', 0.7], ['叫我', 0.6], ['笔名', 0.55], ['作者', 0.45]], 0.7),
    expanded: ['真名', '本名', '名字', '称呼', '命名', '作者'],
  },
  {
    id: 'family', label: '家里 / 资产',
    re: /(家里|家境|家庭|家族|生活费|资产|套房|房子|房产|家产|父母|家里支持|条件.{0,3}(怎么样|如何)|你家里)/,
    // 通用家境概念；具体几套房/什么车/哪个城市/哪家单位不进随包词表，靠卡自己的标题/实体/别名命中
    core: P([['套房', 0.9], ['房子', 0.65], ['房产', 0.7], ['家产', 0.75], ['资产', 0.85], ['财产', 0.7], ['千万', 0.8], ['家里', 0.45], ['家境', 0.7], ['家庭', 0.55], ['家里支持', 0.5], ['生活费', 0.7], ['父母', 0.5], ['家族', 0.8], ['生意', 0.5], ['退路', 0.9], ['底气', 1.0], ['副业', 0.7], ['不差钱', 0.8], ['抗风险', 0.8], ['松弛感', 0.7], ['辆车', 0.7]], 0.7),
    expanded: ['家里', '家境', '套房', '资产', '生活费', '家里支持', '退路', '底气'],
  },
  {
    id: 'roadshow', label: '路演 / BP',
    re: /(路演|BP|讲稿|展示|邀约|问答|腾讯会议)/i,
    core: P([['路演', 0.95], ['邀约', 0.85], ['展示', 0.8], ['问答', 0.8], ['BP', 0.85], ['讲稿', 0.8], ['策略', 0.6], ['受众', 0.7], ['12-29', 0.7], ['12 月 29', 0.7], ['8 分钟', 0.7], ['17:00', 0.6], ['周五', 0.6], ['腾讯会议', 0.65]], 0.7),
    soft: P([['融资', 0.45], ['估值', 0.4], ['投资', 0.4], ['股权', 0.4], ['云汉', 0.35], ['真格', 0.35], ['钱', 0.35]], 0.4),
    expanded: ['路演', '邀约', '展示', '问答', 'BP', '讲稿', '12-29'],
  },
  {
    id: 'finance', label: '融资 / 钱',
    re: /(融资|估值|投资|股权|股份|期权池|期权|条款|口径|云汉|真格|到账|投递|资金|要多少钱|拿钱|万|钱线|智谱|奇绩|月之暗面|Token Grant)/i,
    expanded: ['融资', '条款', '期权池', '股权', '云汉', '真格', '到账', '100 万'],
  },
  {
    id: 'oldchange', label: '改口 / 旧值',
    re: /(改口|旧|以前|之前|旧说法|旧值|更正|作废|接替|历史|旧口径|旧卡|以本条为准)/,
    core: P([['旧值', 0.8], ['旧说法', 0.8], ['改口', 0.85], ['更正', 0.85], ['作废', 0.85], ['旧口径', 0.85], ['以前', 0.7], ['之前', 0.7], ['旧卡', 0.65], ['旧计划', 0.6], ['以本条为准', 0.8], ['历史', 0.55], ['口径', 0.5], ['旧事', 0.55]], 0.7),
    soft: P(['新口径'], 0.65),
    expanded: ['改口', '旧值', '旧说法', '更正', '作废', '旧口径', '以前'],
  },
  {
    id: 'change', label: '旧事 / 作废',
    re: /(还做|还干|还拍|还在做|还弄|不做了|作废|那条路|改拍|放弃了吗|停了吗|停了没)/,
    core: P([['作废', 0.85], ['改拍', 0.85], ['不录', 0.8], ['旧计划', 0.8], ['放弃', 0.75], ['取消', 0.7], ['那条路', 0.75], ['不做了', 0.8], ['停了', 0.7], ['别翻旧计划', 0.8]], 0.75),
    soft: P([['盖瑞模组', 0.5], ['gmod', 0.5], ['原来', 0.35]], 0.45),
    expanded: ['作废', '改拍', '旧计划', '不做了', '那条路'],
  },
  {
    id: 'talk', label: '他说 / 关系',
    re: /(跟我说|对我说|他说|说了什么|怎么说的|问了我|原话|告诉我|拿我当|当朋友)/,
    core: P([['跟我说', 0.8], ['还跟我说', 0.85], ['他说', 0.8], ['原话', 0.8], ['告诉我', 0.75], ['朋友', 0.75], ['当朋友', 0.75], ['认可', 0.7], ['同意', 0.7], ['行不行', 0.7], ['愿意', 0.65], ['问了我', 0.75], ['拿我当', 0.8], ['那句话', 0.6]], 0.7),
    soft: P([['发烧', 0.4], ['身体', 0.3], ['关系', 0.35]], 0.35),
    expanded: ['朋友', '认可', '同意', '行不行', '跟我说', '原话', '拿我当'],
  },
  {
    id: 'disparage', label: '骂 / 权威',
    re: /(骂|傻屌|傻福|爹味|长辈|像长辈|说教|权威|蒙古人|讨好|装逼)/,
    core: P([['爹味', 0.9], ['傻屌', 0.9], ['傻福', 0.85], ['说教', 0.8], ['保姆', 0.75], ['权威', 0.88], ['蒙古人', 0.88], ['顺着', 0.8], ['讨好', 0.82], ['点头', 0.7], ['像长辈', 0.9], ['骂我', 0.7], ['在乎', 0.6], ['骂得越狠', 0.75], ['挨骂', 0.65]], 0.75),
    soft: P([['长辈', 0.55], ['骂', 0.45], ['佩服', 0.4]], 0.45),
    expanded: ['爹味', '傻屌', '傻福', '权威', '蒙古人', '像长辈', '说教'],
  },
  {
    id: 'sea', label: '识海 / 方向',
    re: /(识海|星图|面板)/,
    expanded: ['识海', '方向', '商业化', '三条线', '记忆插件', '星图', '面板', '自动化'],
  },
  {
    id: 'shitai', label: '识胎 / 内测',
    re: /(识胎|人格守恒|盲评|判分器|内测|白板|首通|回执)/,
    expanded: ['识胎', '内测', '回执', '首通', '盲测', '判分器', '白板'],
  },
  {
    id: 'sanheng', label: '三守恒',
    re: /(三守恒|苏氏|守恒定律|Lean|leanchecker|幂律|紧定理|定理|守恒)/,
    core: P([['三守恒', 0.95], ['三守恒定律', 0.9], ['苏氏', 0.65], ['守恒', 0.7], ['定理', 0.75], ['Lean', 0.8], ['leanchecker', 0.8], ['内核', 0.8], ['紧定理', 0.8], ['双内核', 0.85], ['账本', 0.75], ['纠账', 0.8], ['证理', 0.8], ['验证', 0.7], ['自查', 0.8], ['悬赏', 0.65], ['反证', 0.65], ['303', 0.65], ['323', 0.65], ['审读', 0.6], ['账实不符', 0.65], ['幂律', 0.7], ['命题', 0.55], ['发布', 0.5], ['七路', 0.5], ['上界', 0.55], ['取等', 0.55]], 0.7),
    soft: P([['识海', 0.3], ['识胎', 0.3], ['三系统', 0.6], ['记忆守恒', 0.55], ['证明', 0.6], ['沙箱', 0.5], ['紧性', 0.65]], 0.4),
    expanded: ['三守恒', '纠账', '证理', '双内核', '账本', '紧定理', 'Lean', '验证'],
  },
  {
    id: 'version', label: '版本 / 发版',
    re: /(版本号|版本|0\.8|0\.7|0\.4|0\.5|发版|0\.3|0\.1)/,
    expanded: ['版本号', '0.8.0', '版本统一', '不升号', '发版', '0.7.7'],
  },
]

/** 主题别名（不是意图，只是把「别人会怎么问」的那张卡接上） */
const TOPICS = [
  {
    id: 'gmod', label: 'GMod',
    re: /gmod|盖瑞模组/i,
    terms: P([['gmod', 1.0], ['盖瑞模组', 0.95], ['模组', 0.7], ['mod', 0.65], ['player model', 0.5], ['雪地想妈', 0.55], ['那条路', 0.65], ['作废', 0.65], ['改拍', 0.65]], 0.75),
  },
  {
    id: 'aifadian', label: '爱发电',
    re: /爱发电/,
    terms: P([['爱发电', 1.0], ['发电', 0.55], ['首日', 0.8], ['216', 0.9], ['11 笔', 0.75], ['15 块', 0.75], ['钱线', 0.7], ['群公告', 0.75], ['来源', 0.65], ['市场验证', 0.85], ['收款', 0.65], ['打赏', 0.75]], 0.75),
  },
  {
    id: 'roundtable', label: '圆桌',
    re: /圆桌/,
    terms: P([['圆桌', 1.0], ['谁开', 0.9], ['谁决定', 0.85], ['开不开', 0.8], ['硬凑', 0.85], ['自己判断', 0.85], ['多智能体', 0.55], ['分角色', 0.55], ['商量着', 0.5], ['老板', 0.4], ['排版', 0.4]], 0.75),
  },
]

/** 旧值触发：只有问旧说法/改口/以前/更正/作废时才把已接替的旧卡翻出来 */
const WANT_OLD_RE = /(旧|改口|以前|之前|接替|历史|旧值|旧说法|旧口径|更正|作废)/

/** 收集通用同义词（lib/text.js 的 SYNONYMS），作为弱扩展 */
function synEntries(q) {
  try { return (expandQuery(q) || []).map((t) => [t, 0.55]) } catch { return [] }
}

/* ------------------------------------------------------------------ *
 * 3. 查询解析：真词 + 整词 token + 领域词 + OOV 片段；跨词碎片/停用词丢掉
 * ------------------------------------------------------------------ */
function analyzeQuery(q) {
  const raw = String(q || '')
  const low = raw.toLowerCase()
  const onlyRaw = raw.replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, '')
  const only = onlyRaw.toLowerCase()
  const covered = new Array(only.length).fill(false)
  const terms = new Map()
  const add = (t, w, kind) => {
    const k = String(t == null ? '' : t).toLowerCase().trim()
    if (!k) return
    const cur = terms.get(k)
    if (cur) {
      cur.w = Math.max(cur.w, w)
      cur.kinds.add(kind)
    } else {
      terms.set(k, { w, kinds: new Set([kind]) })
    }
  }
  const mark = (t) => {
    const s = String(t || '').toLowerCase()
    if (!s) return
    let at = 0
    while (at <= only.length - s.length) {
      const i = only.indexOf(s, at)
      if (i < 0) break
      for (let k = i; k < i + s.length; k++) covered[k] = true
      at = i + s.length
    }
  }

  // 1) 英文/数字整词 + 版本号（0.8.0 这种整段进，不拆成 0/8/0）
  const tokens = new Set()
  for (const m of low.match(/[0-9]+\.[0-9]+(?:\.[0-9]+)?/g) || []) tokens.add(m)
  for (const m of low.match(/[a-z][a-z0-9_-]*/g) || []) if (m.length >= 2) tokens.add(m)
  for (const m of low.match(/[0-9]+/g) || []) if (m.length >= 2) tokens.add(m)
  for (const tk of tokens) {
    if (STOP.has(tk)) continue
    add(tk, 1.0, 'direct')
    mark(tk.replace(/\./g, ''))
  }

  // 2) 词典真词（长度 >= 2 才当关键词；停用词和跨词碎片只标覆盖，不进关键词）
  const segs = []
  let pos = 0
  for (const w of segmentWords(onlyRaw)) {
    segs.push({ w, s: pos, e: pos + w.length })
    pos += w.length
  }
  for (const seg of segs) {
    if (seg.w.length < 2) continue
    for (let k = seg.s; k < seg.e; k++) covered[k] = true
    if (isNoiseTerm(seg.w)) continue
    add(seg.w, WEAK_WORDS.has(seg.w) ? 0.42 : 1.0, 'direct')
  }

  // 3) 意图 / 主题
  let intents = INTENTS.filter((it) => it.re.test(raw))
  // 「发版谁说了算 / 发版必须他点头」问的是权限，不是版本号；命中规矩意图时别再把 version 拉进来
  if (intents.some((it) => it.id === 'rule') && /(发版|发布).{0,8}(谁|点头|说了算|说|算)|谁说了算/.test(raw)) {
    intents = intents.filter((it) => it.id !== 'version')
  }
  const topics = TOPICS.filter((t) => t.re.test(raw))
  const intentEntries = []
  for (const it of intents) {
    const entries = intentEntriesFor(it, raw)
    for (const [t, w] of entries) intentEntries.push([t, w, 'intent'])
  }
  const topicEntries = []
  for (const tp of topics) for (const [t, w] of tp.terms) topicEntries.push([t, w, 'topic'])

  // 3b) 领域词/主题词如果用户原话里就带着，算直接命中（「三守恒」「识胎」「爱发电」这类 OOV 词）
  for (const [t, , kind] of [...intentEntries, ...topicEntries]) {
    if (t.length < 2) continue
    if (WEAK_WORDS.has(t.toLowerCase())) continue // 泛词（身体/方向/条件…）不因出现在原话里就升成 1.0
    if (!only.includes(t.toLowerCase())) continue
    mark(t)
    add(t, 1.0, 'direct')
  }

  // 4) OOV 片段：完全没被词典/整词/领域词盖住的连续片段，才退化成 2/3-gram
  {
    let i = 0
    while (i < only.length) {
      if (covered[i]) { i++; continue }
      let j = i
      while (j < only.length && !covered[j]) j++
      const run = only.slice(i, j)
      if (run.length >= 2) {
        for (let k = 0; k + 1 < run.length; k++) {
          const bg = run.slice(k, k + 2)
          if (!isNoiseTerm(bg)) add(bg, 0.85, 'direct')
        }
        for (let k = 0; k + 2 < run.length; k++) {
          const tg = run.slice(k, k + 3)
          if (!isNoiseTerm(tg)) add(tg, 0.8, 'direct')
        }
      }
      i = j
    }
  }

  // 5) 意图/主题词入表（已在原话里的会被 promote 成 direct 1.0，max 保留）
  for (const [t, w, kind] of intentEntries) add(t, w, kind)
  for (const [t, w, kind] of topicEntries) add(t, w, kind)

  // 6) 通用同义词（弱）；lib/text.js 里「什么病」那条会顺带塞进 身体/健康/疾病/医院，
  //    这几个泛词压到低权重，免得两张「身体」卡靠泛词压过真正的病名卡
  const SYN_GENERIC = new Set(['身体', '健康', '疾病', '生病', '医院'])
  for (const [t, w] of synEntries(raw)) {
    if (!t || STOP.has(t)) continue
    add(t, SYN_GENERIC.has(t) ? 0.28 : w, 'syn')
  }

  const entries = [...terms.entries()].map(([t, info]) => ({ t, w: info.w, kinds: info.kinds }))
  return { only, intents, topics, entries, intentEntries, topicEntries }
}

function expandedOf(analysis, q) {
  const out = []
  for (const it of analysis.intents) {
    if (it.id === 'illness') for (const t of illnessEntries(q).expanded) out.push(t)
    else if (it.id === 'rule') {
      out.push(...(RULE_BROAD_RE.test(q) ? ['规矩', '铁律', '规定', '不许', '底线'] : ['规矩', '铁律']))
      if (/(测试|真库|沙箱)/.test(q)) out.push('测试', '沙箱', '真库')
      if (/(对外|回答|口径)/.test(q)) out.push('对外', '方向', '真东西')
      if (/(改代码|改之前|先看|grep)/.test(q)) out.push('改代码', '先看', '先查', 'grep')
      if (/(发版|发布)/.test(q)) out.push('发版', '点头')
    } else if (it.id === 'sea' || it.id === 'shitai' || it.id === 'version' || it.id === 'finance') {
      // 这四类已按问法拆了子词表，展示「这一问实际扩了什么」
      for (const [t] of intentEntriesFor(it, q)) out.push(t)
    } else {
      for (const t of (it.expanded || [])) out.push(t)
    }
  }
  for (const tp of analysis.topics) for (const t of tp.terms.map((x) => x[0])) out.push(t)
  return [...new Set(out)].slice(0, 8)
}

/* ------------------------------------------------------------------ *
 * 4. 打分
 * ------------------------------------------------------------------ */
const TITLE_W = 5.2
const ALIAS_W = 4.6
const ENT_W = 4.0
const CAT_W = 2.2
const BODY_W = 1.35
const QUOTE_W = 1.0 // 原话 quote 多数是 evidence 的重复片段；1.7 等于同一段话算两遍

/** 同字段内按字符区间去重：不重叠的词满权重，重叠的词只算 0.3 重复分 */
function fieldScore(text, entries, fieldW, allowSingle) {
  if (!text) return null
  const spans = []
  for (const e of entries) {
    if (e.t.length === 1 && !allowSingle) continue
    const i = text.indexOf(e.t)
    if (i >= 0) spans.push({ t: e.t, w: e.w, s: i, e: i + e.t.length })
  }
  if (!spans.length) return null
  spans.sort((a, b) => b.w - a.w || (b.e - b.s) - (a.e - a.s))
  const kept = []
  const matched = []
  let sum = 0
  for (const sp of spans) {
    const overlap = kept.some((k) => sp.s < k.e && sp.e > k.s)
    if (!overlap) kept.push(sp)
    const mult = overlap ? 0.3 : 1
    sum += sp.w * mult
    matched.push({ t: sp.t, w: sp.w, contrib: sp.w * mult * fieldW })
  }
  return { score: sum * fieldW, matched }
}

/** 把一条旧卡转成面板卡形（与 fusion-v04 的 mk 对齐，够 cardHTML / openCard 用） */
export function toPanelCard(p, why = []) {
  const rawRef = rawRefOf(p)
  return {
    id: p.id, title: p.title || ('#' + p.id), tag: modeTag(p),
    born: Number(p.born) || 0, lastSeen: Number(p.lastSeen) || 0,
    ev: !!(p.evidenceRef && (p.evidenceRef.file || p.evidenceRef.rawRef)),
    why: Array.isArray(why) ? why.slice(0, 3) : [],
    body: clause(p.text || p.promiseWhat || '', 130),
    src: '原卡 #' + p.id + ' · ' + (rawRef ? '有原话指针' : '无原话指针'),
    rawRef, quote: clause((p.evidenceRef && p.evidenceRef.quote) || '', 120),
    oldBy: Number(p.supersededBy) || 0,
    supersedes: Array.isArray(p.supersedes) ? p.supersedes : [],
    note: (() => { const ns = Array.isArray(p.notes) ? p.notes : []; const l = ns[ns.length - 1]; return l ? String(l.text || '').slice(0, 120) : '' })(),
    promiseWho: p.promiseWho || '', promiseStatus: p.promiseStatus || '',
  }
}

export function searchCards(points, query, opt = {}) {
  const q = String(query == null ? '' : query).trim()
  const limit = Math.max(1, Math.min(60, Number(opt.limit) || 24))
  const all = Array.isArray(points) ? points : []
  const base = { query: q, total: all.length, alive: 0, intent: '', intentLabel: '', expanded: [], results: [] }
  if (!q) return base
  // E2：时间层与旧引擎共用 cardTimeFit 这一条口径；没有 timeScope 时与原来完全一致。
  const ts = opt.timeScope && opt.timeScope.active ? opt.timeScope : null
  const nowMs = Number(opt.now) || Number(ts && ts.now) || Date.now()
  const replIds = new Set()
  try { for (const p of all) { const by = Number(p && p.supersededBy); if (by > 0) replIds.add(by) } } catch {}
  const fitMap = new Map()
  const wantOld = WANT_OLD_RE.test(q) || !!(ts && ts.allowOld)
  // G17 promise：普通“答应过什么/还欠着”只出 open；问“我答应/他答应”按 who 过滤；问兑现/作废才出 closed。
  const _qStatusAsk = /(兑现|作废|还算数|算数|做到|完成|有没有做到|完成了没)/.test(q)
  const _qPromiseAsk = !_qStatusAsk && /(答应|约定|承诺|说好|欠)/.test(q)
  const _qAskHe = /(他|对方)[^，。？?]{0,4}(答应|承诺|说好|保证|欠)/.test(q) || /(他答应|他承诺|他保证)/.test(q)
  // 只有点名了对象（我答应过他…）才按 who=she 过滤；“我答应过什么”保持旧口径不筛 who（守卫旧测试）。
  const _qAskShe = /(我|咱)[^，。？?]{0,4}(答应|承诺|说好|保证|欠)[^，。？?]{0,6}(他|她|对方)/.test(q)
  // G17 改口：问“改口/改过/改了吗”时，把被接替的新卡推上来（旧卡仍可出，但排在新卡后并带旧说法）。
  const _qCorrAsk = /(改口|改过|改了吗|改没改|改口径|更正)/.test(q)
  const pool = all.filter((p) => {
    if (!p || p.dead || p.archived || p.quarantined) return false
    if (!wantOld && p.supersededBy) return false
    // H222：问「答应/约定/承诺」时，不把了结记录卡（promiseRef）当约定本体顶上来；问「兑现/作罢」时才放
    if (_qPromiseAsk && p.promiseRef) return false
    if (_qPromiseAsk && (p.kind === 'promise' || p.promiseWhat)) {
      if (String(p.promiseStatus || 'open') !== 'open') return false
      if (_qAskHe && !_qAskShe && p.promiseWho && p.promiseWho !== 'he') return false
      if (_qAskShe && !_qAskHe && p.promiseWho && p.promiseWho !== 'she') return false
    }
    if (ts) {
      const fit = cardTimeFit(p, ts, { now: nowMs, replacementIds: replIds })
      if (!fit.match) return false
      fitMap.set(Number(p.id), fit)
    }
    return true
  })
  base.time = ts ? { kind: ts.kind, label: ts.label, fuzzy: !!ts.fuzzy, allowOld: !!ts.allowOld } : null
  base.alive = pool.length

  const A = analyzeQuery(q)
  const qn = norm(q)
  // G17：问「X 的 Y 叫什么」时，Y 是物/关系（猫、书店、弟弟），不是在问人名；
  // 名字意图会把“他真名叫陈默”顶到猫卡前面（F02）。只有问真名/名字/称呼本身才保留名字意图。
  const _nameObjQ = (String(q).match(/的([^的\s]{1,6}?)叫什么/) || [])[1] || ''
  const _nameSkip = !!_nameObjQ && !/真名|名字|称呼|本名|作者|笔名|名叫/.test(_nameObjQ)
  const intents = _nameSkip ? A.intents.filter((i) => i.id !== 'name') : A.intents
  const primary = intents[0] || null
  const ruleIntent = intents.some((i) => i.id === 'rule')
  const illnessIntent = intents.some((i) => i.id === 'illness')
  const promiseIntent = intents.some((i) => i.id === 'promise')
  const askHe = /(他|对方)[^，。？?]{0,4}(答应|承诺|说好|保证|欠)/.test(q) || /(他答应|他承诺|他保证)/.test(q)
  const askShe = /(我|咱)[^，。？?]{0,4}(答应|承诺|说好|保证|欠)/.test(q)
  const askOpen = /(没兑现|未兑现|还欠|欠着|还没|兑现了吗|兑现了没|做到了吗|还没兑现)/.test(q) || _qPromiseAsk
  const ruleBonus = ruleIntent ? (RULE_BROAD_RE.test(q) ? 8.5 : 5.0) : 0
  // 名字意图的扩展词（真名/名字/称呼/叫什么…）也一起摘掉；否则“他真名叫陈默”仍靠“叫什么/真名”吃分（F02）。
  const entries = _nameSkip
    ? A.entries.filter((e) => !/^(真名|本名|名字|称呼|命名|作者|笔名|叫我|叫什么|名叫)$/.test(String(e.t || '')))
    : A.entries
  // G17：问「X 叫什么」时，X 才是要找的主体（他养的猫叫什么→猫卡，不是“我叫陈默”卡）；
  // 问「搬去哪」时，带“搬”的卡优先（搬进青岚的新家 / 刚搬过去），别让“去了青海湖”顶头。
  const _askRuns = /(?:叫什么|叫啥|名字叫什么)/.test(q) ? contentRuns(q) : []
  const _moveQ = /搬/.test(q)

  // 字面查询（无意图/主题）才走覆盖率闸；有扩展的查询不闸，免得把语义候选误杀
  const directEntries = entries.filter((e) => e.kinds.has('direct'))
  const directTotal = directEntries.reduce((a, e) => a + e.w, 0)
  const useGate = !intents.length && !A.topics.length && directEntries.length >= 3

  const out = []
  for (const p of pool) {
    const fit = fitMap.get(Number(p.id)) || null
    const f = fieldsOf(p)
    const scoreHits = new Map() // t -> { w, contrib, fields:Set }
    const collect = (r, field) => {
      if (!r) return 0
      for (const m of r.matched) {
        const cur = scoreHits.get(m.t) || { w: m.w, contrib: 0, fields: new Set() }
        cur.contrib += m.contrib
        cur.fields.add(field)
        scoreHits.set(m.t, cur)
      }
      return r.score
    }
    let score = 0
    score += collect(fieldScore(f.title, entries, TITLE_W, true), 'title')
    score += collect(fieldScore(f.alias, entries, ALIAS_W, true), 'alias')
    score += collect(fieldScore(f.entity, entries, ENT_W, true), 'entity')
    score += collect(fieldScore(f.cat, entries, CAT_W, true), 'cat')
    score += collect(fieldScore(f.body, entries, BODY_W, false), 'body')
    score += collect(fieldScore(f.quote, entries, QUOTE_W, false), 'quote')

    // 意图层：类型加成
    let coBonus = 0
    if (promiseIntent && (p.kind === 'promise' || p.promiseWhat)) {
      score += 8.0
      if (askHe && p.promiseWho === 'he') score += 2.2
      if (askShe && p.promiseWho === 'she') score += 2.2
      if (askOpen && p.promiseStatus === 'open') score += 1.8
    }
    // G17 改口：问“改口/改过”时，把被接替的新卡顶到旧卡前面。
    // 新卡标题常写“改住/改成/改到”，不一定命中旧卡那套“以前/之前/旧值”扩展词；
    // 所以这里用去掉“改口/旧/以前…”后的问句内容二字组去撞新卡（住哪→现在住哪、估值→融资估值改…）。
    if (_qCorrAsk && replIds.has(Number(p.id))) {
      try {
        const _qClean = q.replace(/改口|改过|改了吗|改没改|改口径|更正|旧说法|旧值|旧卡|旧口径|接替|以前|之前|旧|了|吗|呢|？|\?/g, '')
        const _pt = String(p.title || '') + String(p.alias || '') + String(p.text || '')
        let _hitC = false
        for (let i = 0; i + 1 < _qClean.length; i++) {
          const bg = _qClean.slice(i, i + 2)
          if (bg.length === 2 && _pt.includes(bg)) { _hitC = true; break }
        }
        if (_hitC) score += 9.0
      } catch {}
    }
    if (_askRuns.length || _moveQ) {
      try {
        const _pt = String(p.title || '') + String(p.text || '') + String(p.alias || '')
        if (_askRuns.length) {
          let _n = 0
          for (const r of _askRuns) if (r.length >= 1 && _pt.includes(r)) _n++
          if (_n) score = Math.max(score, 0.1) + Math.min(12, 6.0 * _n)
        }
        if (_moveQ && /搬/.test(_pt)) score = Math.max(score, 0.1) + 6.0
      } catch {}
    }
    if (ruleIntent && p.rule === true) score += ruleBonus
    if (illnessIntent) {
      let n = 0
      for (const [t] of scoreHits) if (ILLNESS_CORE_FOR_BONUS.has(t)) n++
      if (n >= 2) coBonus = Math.min(9.6, 2.4 * (n - 1))
      score += coBonus
    }
    if (score <= 0) continue
    // 时间匹配加分：只做排序，不改变有没有（过滤已在 pool 完成）
    if (fit) {
      if (fit.bonus) score += fit.bonus * 2
      if (fit.old) score += 0.6
    }

    // 字面查询覆盖率闸：没有意图/主题兜底时，4 个词只撞上 1 个（「量子纠缠火箭发动机」只中「发动机」、
    // 「火星殖民计划」只中「计划」）就按低覆盖丢掉，别硬返回。之前留了「罕见词放行」，结果发动机 df=2
    // 还是漏过去，所以改成纯覆盖率。
    if (useGate) {
      let matchedW = 0
      for (const e of directEntries) if (scoreHits.has(e.t)) matchedW += e.w
      if (matchedW / directTotal < 0.34) continue
    }

    // 轻微质量/强度加成：只做破同分，不压过语义命中
    const qb = Math.min(1.2, Math.log10(1 + Math.max(0, Number(p.strength) || 0)) * 0.12) + (p.evidenceRef ? 0.25 : 0) + (p.rule || p.kind === 'promise' || p.promiseWhat ? 0.2 : 0)
    score += qb

    // why：意图/主题 + 命中词 + 命中字段/卡片类型
    const ranked = [...scoreHits.entries()].sort((a, b) => b[1].contrib - a[1].contrib)
    const hits = []
    for (const [t, info] of ranked) {
      if (hits.length >= 3) break
      if (t.length >= 2 || hits.length === 0) hits.push(t)
    }
    const why = []
    if (intents.length) why.push('意图：' + intents.map((i) => i.label).join(' + '))
    else if (A.topics.length) why.push('主题：' + A.topics.map((t) => t.label).join(' / '))
    if (hits.length) why.push('命中：' + hits.slice(0, 2).join('、'))
    const marks = []
    if (scoreHits.size) {
      for (const [t, info] of scoreHits) {
        if (info.fields.has('alias')) { marks.push('别名'); break }
      }
    }
    if (p.rule === true) marks.push('规矩卡')
    if (p.kind === 'promise' || p.promiseWhat) marks.push('承诺卡')
    if (p.supersededBy) marks.push('旧值')
    if (fit && fit.why) { try { why.push(fit.why) } catch {} }
    if (marks.length) why.push([...new Set(marks)].slice(0, 2).join(' / '))
    if (!why.length) why.push('字面命中')

    out.push({ p, score, why: why.slice(0, 4), old: !!(fit && fit.old) || !!p.supersededBy })
  }

  out.sort((a, b) => b.score - a.score || (Number(b.p.strength) || 0) - (Number(a.p.strength) || 0) || (Number(b.p.lastSeen) || 0) - (Number(a.p.lastSeen) || 0) || (Number(a.p.id) || 0) - (Number(b.p.id) || 0))
  // E2 正文日期兜底：只给「12月26日他干嘛了 / 12月20日他去干嘛了」这类**泛问**（没有具体内容词）
  // 的日期题用；否则真库里满篇都是 "2026-12-26 …"，会把无关卡按日期全拉上来。
  // 标题里写日期 > 只在正文里写日期（优先真正「那天的事」）。
  const _genericTimeQ = /^(?:他|她|我)?(?:去)?(?:干|做|忙)(?:嘛|啥|什么)|发生了?什么|有什么(?:事|安排)?|怎么回事|去哪(?:里|儿)?(?:了|啦)?$/.test(String(q || ''))
  if (ts && _genericTimeQ && (ts.kind === 'asof' || ts.kind === 'range' || ts.kind === 'before' || ts.kind === 'after')) {
    try {
      const _have = new Set(out.map((r) => Number(r.p && r.p.id)))
      for (const p of pool) {
        if (_have.has(Number(p.id))) continue
        const td = textDateMatch(p, ts)
        if (!td.match) continue
        const tdTitle = textDateMatch({ title: p.title || '', text: '' }, ts)
        const fit = fitMap.get(Number(p.id)) || null
        out.push({
          p,
          score: 8 + (tdTitle.match ? 3 : 0) + (fit && fit.bonus ? fit.bonus * 2 : 0) + (fit && fit.old ? 0.6 : 0),
          why: ['正文日期命中', ...(fit && fit.why ? [fit.why] : [])].slice(0, 4),
          old: !!(fit && fit.old) || !!p.supersededBy,
        })
        _have.add(Number(p.id))
      }
      out.sort((a, b) => b.score - a.score || (Number(b.p.strength) || 0) - (Number(a.p.strength) || 0) || (Number(b.p.lastSeen) || 0) - (Number(a.p.lastSeen) || 0) || (Number(a.p.id) || 0) - (Number(b.p.id) || 0))
    } catch {}
  }
  // ── H14（2026-12-28）：英文 BM25 候选臂 ──────────────────────────────────────
  // 背景：公开基准 v2 的英文检索瓶颈在候选/打分（H8 原型：同卡同题，英文 BM25 把
  //   LME-S-100 recall@5 57.0→91.4%、LoCoMo-200 51.1→75.8%；只在 top10 内重排只到 66.0%）。
  // 做法：**非中文 / 中英混**查询才走；BM25 top-k 与现有 fusion 结果**取并集再排**：
  //   - 纯非中文：BM25 为主、fusion 候选并集补后（时间层 ts 激活时不走；旧值/实体/别名仍由 fusion 算并保留在并集）；
  //   - 中英混：fusion 为主 + BM25 低权 RRF（0.25），中文/实体/旧值主导，不替换；
  //   - 纯中文：完全不进（零行为变化）；
  //   - `C2_EN_BM25=0` 完全回退；`C2_EN_BM25_MAXPTS`（默认 800）防大库扫爆；`C2_EN_BM25_MIXED=0` 可关中英混。
  let _enBm25 = null
  let _enBm25Rerank = null
  let _enBm25Qd = null
  try {
    const _enOn = String(process.env.C2_EN_BM25 || '1') !== '0'
    const _enAscii = /[A-Za-z]/.test(q)
    const _enCJK = /[\u3400-\u9fff]/.test(q)
    const _enMixedOn = String(process.env.C2_EN_BM25_MIXED || '1') !== '0'
    const _enApply = _enOn && _enAscii && !ts && (!_enCJK || _enMixedOn)
    const _enMaxPts = Number(process.env.C2_EN_BM25_MAXPTS || 800)
    if (_enApply && pool.length && pool.length <= _enMaxPts) {
      const _enK = Math.max(limit, Number(process.env.C2_EN_BM25_K || 20))
      const _br = bm25Rank(points, pool, q, { k: _enK })
      if (_br.order.length) {
        const _outById = new Map(out.map((r) => [Number(r.p && r.p.id), r]))
        const _poolById = new Map(pool.map((p) => [Number(p.id), p]))
        let _seq = []
        if (!_enCJK) {
          // 纯非中文：BM25 为主排序；fusion 既在 BM25 里的保留 why，不在的并集补后面（不丢实体/别名候选）。
          // H27（2026-12-29）：BM25 分上加「专名覆盖 + 推断问句证据词」两类小重排（C2_EN_RERANK=0 完全回退）。
          let _order = _br.order
          let _rrMeta = null
          let _qdMeta = null
          try {
            if (opt.qd && _enQdOn()) {
              // H45（2026-12-29）：QD 扩展臂（别名+子问追加进查询 → 强 BM25 融合；C2_EN_QD=1 才走到这）
              const _qr = _enQdRerank(points, pool, q, opt.qd, _br.scores, { k: _enK })
              if (_qr && _qr.order.length) { _order = _qr.order; _qdMeta = _qr.meta }
            }
            if (!_qdMeta) {
              const _rr = _enRerank(points, pool, q, _br.scores, { k: _enK })
              if (_rr && _rr.order.length) { _order = _rr.order; _rrMeta = _rr.meta }
            }
          } catch {}
          const _seen = new Set()
          for (const id of _order) { if ((_outById.has(id) || _poolById.has(id)) && !_seen.has(id)) { _seq.push(id); _seen.add(id) } }
          for (const r of out) { const id = Number(r.p && r.p.id); if (!_seen.has(id)) { _seq.push(id); _seen.add(id) } }
          if (_rrMeta) _enBm25Rerank = _rrMeta
          if (_qdMeta) _enBm25Qd = _qdMeta
        } else {
          // 中英混：fusion 为主 + BM25 低权 RRF；中文/实体/旧值/时间仍主导
          const _fusionRank = new Map(out.map((r, i) => [Number(r.p && r.p.id), i]))
          const _bmRank = new Map(_br.order.map((id, i) => [id, i]))
          const _ids = [...new Set([...out.map((r) => Number(r.p && r.p.id)), ..._br.order])]
          const _rrf = (id) => (1 / (60 + (_fusionRank.get(id) ?? 999))) + 0.25 * (1 / (60 + (_bmRank.get(id) ?? 999)))
          _seq = _ids.sort((a, b) => _rrf(b) - _rrf(a) || (_bmRank.get(a) ?? 999) - (_bmRank.get(b) ?? 999) || (_fusionRank.get(a) ?? 999) - (_fusionRank.get(b) ?? 999))
        }
        const _merged = []
        for (const id of _seq) {
          const p = _poolById.get(id)
          if (!p) continue
          const f = _outById.get(id)
          const _b = _br.scores.get(id)
          if (f) {
            const why = Array.isArray(f.why) ? f.why.slice(0, 4) : []
            if (_b != null && !why.some((w) => String(w).includes('BM25'))) why.push('英文BM25·字面 ' + Number(_b).toFixed(1))
            _merged.push({ p, score: Number(f.score) || 0, why: why.slice(0, 4), old: !!f.old })
          } else {
            _merged.push({ p, score: 0, why: ['英文BM25·字面 ' + Number(_b || 0).toFixed(1)], old: !!p.supersededBy })
          }
        }
        if (_merged.length) { out.length = 0; for (const r of _merged) out.push(r) }
        _enBm25 = { mode: _enCJK ? 'mixed-rrf' : 'en-bm25-union', k: _br.order.length, pool: pool.length, ...(_enBm25Rerank || {}), ...(_enBm25Qd || {}) }
      }
    }
  } catch {}
  base.intent = primary ? primary.id : ''
  base.intentLabel = intents.map((i) => i.label).join(' + ')
  base.expanded = expandedOf(A, q)
  if (_enBm25) base.bm25 = _enBm25
  base.results = out.slice(0, limit).map((r) => ({ ...toPanelCard(r.p, r.why), _score: Math.round(r.score * 100) / 100, old: !!r.old }))
  return base
}

/* ------------------------------------------------------------------ *
 * H14：英文 BM25（零依赖 / 只读 / 按 points 数组缓存索引）
 *   - 与 H8 原型同参数：k1=1.2, b=0.75；英文停用词 + 轻词干；title+text 各计一次（按实测原型代码，不是 ×2）。
 *   - 索引缓存：WeakMap<pintsArray, index>；同一海多问只建一次。只对 alive 卡建；时间/旧值过滤在调用方 pool 上做。
 *   - 查询只用英文/数字 token；停用词全滤掉后无词 → 不返回候选（不影响中文）。
 * ------------------------------------------------------------------ */
const _EN_STOP = new Set(('a an the and or but if then than so because as of at by for from in into on onto to with without within about above below over under again further once here there when where why how all any both each few more most other some such no nor not only own same too very can will just should now i me my myself we our ours you your yours he him his she her hers it its they them their what which who whom this that these those am is are was were be been being have has had having do does did doing would could may might must shall').split(' '))
function _enStem(w) {
  if (w.length <= 3) return w
  if (w.endsWith('ies') && w.length > 4) return w.slice(0, -3) + 'y'
  if (w.endsWith('sses')) return w.slice(0, -2)
  if (w.endsWith('es') && w.length > 4) return w.slice(0, -2)
  if (w.endsWith('s') && !w.endsWith('ss') && !w.endsWith('us')) return w.slice(0, -1)
  if (w.endsWith('ing') && w.length > 5) return w.slice(0, -3)
  if (w.endsWith('ed') && w.length > 4) return w.slice(0, -2)
  if (w.endsWith('ly') && w.length > 5) return w.slice(0, -2)
  return w
}
function _enTok(s) {
  const out = []
  // H27 默认关（flag opt-in）：LME 产品实测 flag-on 92.29% vs v3 92.49%（-0.20pp），未过"LME 不降"门 → 默认不动。
  // H45：QD 开时也启用 plus 词干（QD 臂内部自洽，不依赖 H27 flag）。
  const _on = _enRerankOn() || _enQdOn()
  for (const m of String(s == null ? '' : s).toLowerCase().matchAll(/[a-z0-9]+/g)) {
    let w = m[0]
    if (w.length < 2) continue
    if (_EN_STOP.has(w)) continue
    out.push(_on ? _enStem2(_enStem(w)) : _enStem(w))
  }
  return out
}
const _EN_BM25_CACHE = new WeakMap()
function _enIndex(points) {
  let idx = _EN_BM25_CACHE.get(points)
  if (idx) return idx
  const docs = []
  const post = new Map()
  const df = new Map()
  for (const p of points || []) {
    if (!p || p.dead || p.archived) continue
    const tT = _enTok(p.title)
    const tB = _enTok(p.text)
    const tf = new Map()
    for (const w of tT) tf.set(w, (tf.get(w) || 0) + 1)
    for (const w of tB) tf.set(w, (tf.get(w) || 0) + 1)
    if (!tf.size) continue
    let dl = 0
    for (const v of tf.values()) dl += v
    const i = docs.length
    docs.push({ id: Number(p.id), tf, dl })
    for (const [w, f] of tf) {
      let arr = post.get(w)
      if (!arr) { arr = []; post.set(w, arr) }
      arr.push({ i, f })
      df.set(w, (df.get(w) || 0) + 1)
    }
  }
  const avgdl = docs.reduce((a, d) => a + d.dl, 0) / Math.max(1, docs.length)
  idx = { docs, post, df, avgdl, N: docs.length }
  _EN_BM25_CACHE.set(points, idx)
  return idx
}
/**
 * 英文 BM25 排序（只对 pool 里的卡出候选）。
 * @param {object[]} points 整海 points（用于建/取缓存索引）
 * @param {object[]} pool 已按 alive/时间/旧值过滤的候选池
 * @param {string} query
 * @param {{k?:number}} opt
 * @returns {{order:number[], scores:Map<number,number>}}
 */
function bm25Rank(points, pool, query, opt = {}) {
  const idx = _enIndex(points)
  const k = Math.max(1, Math.min(50, Number(opt.k) || 20))
  const qt = [...new Set(_enTok(query))]
  const scores = new Map()
  if (!qt.length || !idx.N) return { order: [], scores }
  const poolIds = new Set((pool || []).map((p) => Number(p && p.id)))
  const k1 = 1.2
  const b = 0.75
  for (const w of qt) {
    const arr = idx.post.get(w)
    if (!arr) continue
    const f = idx.df.get(w) || 0
    const idf = Math.log(1 + (idx.N - f + 0.5) / (f + 0.5))
    for (const { i, f: tf } of arr) {
      const d = idx.docs[i]
      if (!poolIds.has(d.id)) continue
      const s = idf * (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * d.dl / idx.avgdl))
      scores.set(d.id, (scores.get(d.id) || 0) + s)
    }
  }
  const order = [...scores.entries()].filter(([, s]) => s > 0).sort((a, b2) => b2[1] - a[1] || a[0] - b2[0]).slice(0, k).map(([id]) => id)
  return { order, scores }
}

/* ------------------------------------------------------------------ *
 * H27（2026-12-29）：英文 BM25 之后的小重排（纯英文；不碰中文/混排）
 *   - 专名覆盖：query 里首字母大写的名字，卡里覆盖得越多加越多（0.35）
 *   - 推断问句：would/might/likely/personality/traits/attributes/think/feel/describe…
 *     补一组「偏好/观点证据词」的弱 BM25（0.2），弥补 od 问句词面缺证据词
 *   - 候选：对所有 pool 文档算（BM25 0 分但覆盖专名/证据词的也能进 top），扩候选；
 *     `C2_EN_RERANK=0` 完全回退到 BM25 原序；`C2_EN_RERANK_NW/IW` 可调权重。
 *   - 词干加一层 -ation/-ion/-ment/-ness/-ity 归并（rejected/rejection、recommend…）。
 * ------------------------------------------------------------------ */
function _enStem2(s) {
  let w = String(s || '')
  if (w.length > 5) {
    if (/ations?$/.test(w)) w = w.replace(/ations?$/, 'at')
    else if (/ions?$/.test(w)) w = w.replace(/ions?$/, '')
    else if (/ments?$/.test(w)) w = w.replace(/ments?$/, '')
    else if (/ness$/.test(w)) w = w.replace(/ness$/, '')
    else if (/ity$/.test(w)) w = w.replace(/ity$/, '')
  }
  return w
}
const _EN_NAME_STOP = new Set([..._EN_STOP, 'around', 'please', 'tell', 'give', 'show', 'list', 'describe', 'explain', 'think', 'consider', 'suggest', 'recommend', 'name', 'names'])
const _EN_INFER_Q = /\b(would|might|likely|probably|personality|traits?|attributes?|consider|describe|think|feel|believe|interested|prefer|rather|enjoy|leaning)\b/i
const _EN_INFER_WORDS = 'like love enjoy prefer favorite interest feel think want plan always usual personality kind trait rather believe'
function _enRerank(points, pool, query, brScores, opt = {}) {
  try {
    // 默认关（H27 未过 LME 门）；C2_EN_RERANK=1 开；H27_EN_RERANK=1/0 为评测旁路（bench-public 会清 C2_*）。
    const _rrOn = process.env.C2_EN_RERANK != null ? process.env.C2_EN_RERANK : (process.env.H27_EN_RERANK != null ? process.env.H27_EN_RERANK : '0')
    if (String(_rrOn) !== '1') return null
    const idx = _enIndex(points)
    const list = (pool || []).filter(Boolean)
    if (!list.length || !idx.N) return null
    const nw = Number(process.env.C2_EN_RERANK_NW != null ? process.env.C2_EN_RERANK_NW : 0.35)
    const iw = Number(process.env.C2_EN_RERANK_IW != null ? process.env.C2_EN_RERANK_IW : 0.2)
    const poolIds = new Set(list.map((p) => Number(p.id)))
    let baseMax = 0
    const baseOf = new Map()
    for (const p of list) { const id = Number(p.id); const v = Number(brScores && brScores.get(id)) || 0; baseOf.set(id, v); if (v > baseMax) baseMax = v }
    // 专名覆盖
    const names = [...new Set((String(query || '').match(/\b[A-Z][a-z]{2,}\b/g) || []).map((x) => x.toLowerCase()).filter((x) => !_EN_NAME_STOP.has(x)))]
    const nameHit = new Map()
    if (names.length) {
      for (const p of list) {
        const id = Number(p.id)
        const low = (String(p.title || '') + ' ' + String(p.text || '')).toLowerCase()
        let h = 0
        for (const n of names) if (low.includes(n)) h++
        nameHit.set(id, h / names.length)
      }
    }
    // 推断问句：偏好/观点证据词弱 BM25
    const inferQ = _EN_INFER_Q.test(String(query || ''))
    let infMax = 0
    const infOf = new Map()
    if (inferQ) {
      const k1 = 1.2, b = 0.75
      for (const w of new Set(_enTok(_EN_INFER_WORDS))) {
        const arr = idx.post.get(w)
        if (!arr) continue
        const f = idx.df.get(w) || 0
        const idf = Math.log(1 + (idx.N - f + 0.5) / (f + 0.5))
        for (const { i, f: tf } of arr) {
          const d = idx.docs[i]
          if (!poolIds.has(d.id)) continue
          const s = idf * (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * d.dl / idx.avgdl))
          infOf.set(d.id, (infOf.get(d.id) || 0) + s)
        }
      }
      for (const v of infOf.values()) if (v > infMax) infMax = v
    }
    const scored = []
    for (const p of list) {
      const id = Number(p.id)
      const base = baseMax > 0 ? (baseOf.get(id) || 0) / baseMax : 0
      const nm = names.length ? (nameHit.get(id) || 0) : 0
      const inf = inferQ && infMax > 0 ? (infOf.get(id) || 0) / infMax : 0
      const s = base + nw * nm + iw * inf
      if (s > 0) scored.push([id, s])
    }
    if (!scored.length) return null
    scored.sort((a, b) => b[1] - a[1] || a[0] - b[0])
    return { order: scored.map((x) => x[0]), meta: { rerank: 'en-rerank-v1', names: names.length, infer: inferQ, nw, iw, n: scored.length } }
  } catch (e) { try { if (process.env.H27_DEBUG) console.error('[h27-rerank] ' + String((e && e.stack) || e)) } catch {} return null }
}

/* ------------------------------------------------------------------ *
 * H45（2026-12-29）：QD（别名+子问）扩展臂（gated；默认关）
 *   - 开关：C2_EN_QD=1 产品开；评测旁路 H45_EN_QD=1（bench-public 清 C2_*）。
 *   - 只在「纯英文 + 非时态」分支、且调用方传了 opt.qd（由 lib/qd-expand.js 生成）时生效；
 *     未传/失败/超时 → 回退 H27/BM25 原路径（默认行为零变化）。
 *   - 打分：0.55·norm(BM25(q)) + 0.30·norm(BM25(q + aliases + subqueries)) + 0.20·nameHit；
 *     QD 开时 `_enTok` 自动用 plus 词干；候选仍是整个 pool（≤800 卡），QD 词可把 BM25 0 分卡拉进 top。
 *   - 权重可用 C2_EN_QD_A/B/C 覆盖（默认 0.55/0.30/0.20）。
 * ------------------------------------------------------------------ */
function _enRerankOn() {
  const v = process.env.C2_EN_RERANK != null ? process.env.C2_EN_RERANK : (process.env.H27_EN_RERANK != null ? process.env.H27_EN_RERANK : '0')
  return String(v) === '1'
}
function _enQdOn() {
  if (process.env.C2_EN_QD != null) return String(process.env.C2_EN_QD) === '1'
  if (process.env.H45_EN_QD != null) return String(process.env.H45_EN_QD) === '1'
  return false
}
const _EN_TEMP_Q = /\b(?:when|what year|what month|what day|what date|how long ago|how many (?:days|weeks|months|years|hours)|ago)\b/i
function _enQdRerank(points, pool, query, qd, brScores, opt = {}) {
  try {
    if (!qd || typeof qd !== 'object') return null
    const q = String(query || '')
    if (_EN_TEMP_Q.test(q)) return null
    const idx = _enIndex(points)
    const list = (pool || []).filter(Boolean)
    if (!list.length || !idx.N) return null
    const ex = []
    for (const a of (Array.isArray(qd.aliases) ? qd.aliases : [])) if (typeof a === 'string' && a.trim()) ex.push(a.trim())
    for (const s of (Array.isArray(qd.subqueries) ? qd.subqueries : [])) if (typeof s === 'string' && s.trim()) ex.push(s.trim())
    if (!ex.length) return null
    const a = Number(process.env.C2_EN_QD_A != null ? process.env.C2_EN_QD_A : 0.55)
    const b = Number(process.env.C2_EN_QD_B != null ? process.env.C2_EN_QD_B : 0.30)
    const c = Number(process.env.C2_EN_QD_C != null ? process.env.C2_EN_QD_C : 0.20)
    // 基线 BM25（query）+ QD 追加查询 BM25（别名+子问；用同一 plus-词干索引）
    const qdBr = bm25Rank(points, pool, q + ' ' + ex.join(' '), { k: 50 })
    let baseMax = 0, qdMax = 0
    const baseOf = new Map(), qdOf = new Map()
    for (const p of list) {
      const id = Number(p.id)
      const v0 = Number(brScores && brScores.get(id)) || 0
      const v1 = Number(qdBr.scores && qdBr.scores.get(id)) || 0
      baseOf.set(id, v0); qdOf.set(id, v1)
      if (v0 > baseMax) baseMax = v0
      if (v1 > qdMax) qdMax = v1
    }
    // 专名覆盖（与 H27 同口径）
    const names = [...new Set((q.match(/\b[A-Z][a-z]{2,}\b/g) || []).map((x) => x.toLowerCase()).filter((x) => !_EN_NAME_STOP.has(x)))]
    const nameHit = new Map()
    if (names.length) {
      for (const p of list) {
        const id = Number(p.id)
        const low = (String(p.title || '') + ' ' + String(p.text || '')).toLowerCase()
        let h = 0
        for (const n of names) if (low.includes(n)) h++
        nameHit.set(id, h / names.length)
      }
    }
    const scored = []
    for (const p of list) {
      const id = Number(p.id)
      const s = (baseMax > 0 ? (baseOf.get(id) || 0) / baseMax : 0) * a
        + (qdMax > 0 ? (qdOf.get(id) || 0) / qdMax : 0) * b
        + (names.length ? (nameHit.get(id) || 0) : 0) * c
      if (s > 0) scored.push([id, s])
    }
    if (!scored.length) return null
    scored.sort((x, y) => y[1] - x[1] || x[0] - y[0])
    return {
      order: scored.map((x) => x[0]),
      meta: { qd: 'en-qd-v1', qdA: a, qdB: b, qdC: c, qdAlias: (qd.aliases || []).length, qdSub: (qd.subqueries || []).length, qdNames: names.length, qdN: scored.length },
    }
  } catch { return null }
}

export { bm25Rank as _bm25Rank, _enRerank, _enQdRerank, _enStem2, _enStem, _enTok }
export default { searchCards, toPanelCard, INTENTS }
