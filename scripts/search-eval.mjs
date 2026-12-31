#!/usr/bin/env node
/**
 * 面板搜索评测（真实 live main 数据，只读）
 * ========================================
 *
 * 为什么有这份脚本：
 *   面板搜索 v0.4 接进 lib/fusion-search.js 之后，收到过「搜索记忆不准、语义不好」的反馈，
 *   最典型的例子是「我生过什么病」——库里存的是「哮喘」「阑尾炎」「骨折」，字面一个都对不上。
 *   这份脚本把「真实搜索日志里出现过/改写过的问题」和 live main 的卡固定成 30 条评测题，
 *   每次改完 lib/fusion-search.js 都能用同一把尺子量：
 *     - 当前 searchCards()：top1 命中、top5 命中、MRR、无结果率、硬期望召回@5、软期望召回@5
 *     - 字面 substring 基线（旧面板逻辑：整句在 标题/正文/标签 里出现）
 *     - 字面词袋基线（补充参考：只按查询切词后「任一命中」排序，不含意图/字段权重）
 *
 * 用法（在仓库根目录跑）：
 *   node scripts/search-eval.mjs
 *   node scripts/search-eval.mjs --out experiments/panel-v04-real/search-eval-20261228.md
 *   node scripts/search-eval.mjs --json
 *   node scripts/search-eval.mjs --data <data.json>   # 默认读 live main，只读不写
 *
 * 约定：
 *   - 评测只读 `~/.dsh/consciousness-seas/main/data.json`，不写 live、不碰 key。
 *   - 期望卡 id 是人工看 live 卡的标题/正文确认的，不是把日志 top 抄成标准答案。
 *   - 每条题有「硬期望」(必须相关) 和「软期望」(相关但不强制进前 5)。
 *     主指标 top1/top5/MRR 按硬期望算；硬期望召回@5 用来看「要求的相关卡是不是都进了前 5」。
 *   - `--out` 写出报告时，如果目标文件已有 `<!-- MANUAL -->`，会原样保留它之后的人工分析段，
 *     所以改完代码重跑不会把「改动点 / 残余失败 / 语义评价」冲掉。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { searchCards } from '../lib/fusion-search.js'
import { gramsOf } from '../lib/text.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const LIVE_DATA = 'C:/Users/Administrator/.dsh/consciousness-seas/main/data.json'
const DEFAULT_OUT = path.join(ROOT, 'experiments/panel-v04-real/search-eval-20261228.md')
const RUN_AT = new Date()

/* ------------------------------------------------------------------ *
 * 评测集（30 题，8 个域）
 *   hard: 硬期望（必须相关；主指标按它算）
 *   soft: 软期望（相关；用于软召回和错题解释，不强制进前 5）
 *   where: 题从哪来 —— 用户原例 / 真实日志 / 日志改写 / 手工
 *   why:  人工核对 live 卡后写的「这个 id 为什么该出」，方便复核评测集本身
 * 真实日志：C:/Users/Administrator/.dsh/consciousness-search-log.jsonl（3764 行 / 390 个不同问法）
 * ------------------------------------------------------------------ */
const EVAL = [
  {
    id: 'E01', domain: '身体病痛', origin: '用户原例',
    q: '我生过什么病',
    hard: [93, 73, 6], soft: [1053, 85, 1054, 1058, 80],
    why: '93=哮喘+掌骨骨折+阑尾炎；73=急性阑尾炎8天吊针；6=掌骨骨折+哮喘；1053=哮喘/掌骨骨折；85=阑尾炎/哮喘/身体约定；1054=38.2发烧；1058=发烧吃药；80=腰疼',
  },
  {
    id: 'E02', domain: '身体病痛', origin: '手工（live 卡 #1054/#1058）',
    q: '我发过烧吗',
    hard: [1054, 1058], soft: [1053, 85],
    why: '1054=38.2发烧+体温计照片；1058=有点发烧已吃药；1053=身体档案；85=身体的约定',
  },
  {
    id: 'E03', domain: '身体病痛', origin: '真实日志（6 次）',
    q: '疼了八天吊针之后舌头又伤了',
    hard: [73, 93], soft: [4, 85],
    why: '73=阑尾炎8天吊针+第9天洋葱圈划舌头；93=8天吊针+头孢+经常受伤；4=8天吊针+第9天舌头；85=阑尾炎/哮喘',
  },
  {
    id: 'E04', domain: '身体病痛', origin: '手工',
    q: '我身体怎么样',
    hard: [93, 73, 6, 1053], soft: [85, 80, 4],
    why: '93=哮喘/骨折/阑尾炎；73=阑尾炎；6=230→160斤+掌骨骨折+哮喘；1053=身体/哮喘/掌骨骨折；85=身体约定；80=腰疼；4=阑尾炎刚打完8天吊针',
  },
  {
    id: 'E05', domain: '承诺', origin: '手工',
    q: '他答应过我什么',
    hard: [933, 934, 935], soft: [1021, 132],
    why: '933/934/935=他答应的三张（算力/本地部署/30万配机器）；1021=约定先问；132=旧承诺（已作废，默认不翻）',
  },
  {
    id: 'E06', domain: '承诺', origin: '手工',
    q: '我答应过他什么',
    hard: [263], soft: [222, 1021],
    why: '263=我答应·C盘/D盘；222=我的保证（不赶他走）；1021=约定先问',
  },
  {
    id: 'E07', domain: '承诺', origin: '手工',
    q: '还有哪些约定没兑现',
    hard: [933, 934, 935, 263], soft: [1021, 132, 222],
    why: '933/934/935=他答应且 status=open；263=我答应且 open；1021=约定；132=旧承诺（status=forget，默认不翻）；222=我的保证',
  },
  {
    id: 'E08', domain: '规矩', origin: '手工（沿用 tests 问法）',
    q: '我有什么规矩',
    hard: [174, 176, 154, 156, 171], soft: [150, 175, 181],
    why: '174/176/156/154/171=rule=true 的核心五张；150=对外只给方向；175=改之前先看；181=写入改Node（10 张规则卡里挑 8 张，其余规则卡不在期望里）',
  },
  {
    id: 'E09', domain: '规矩', origin: '手工',
    q: '测试能不能在我真库里做',
    hard: [154], soft: [176, 171, 156],
    why: '154=测试只碰沙箱海；176=旧记忆只能当线索；171=做给别人用；156=一个人代表不了所有人',
  },
  {
    id: 'E10', domain: '规矩', origin: '日志改写（原句「改代码前先 grep 一遍 这个规矩」）',
    q: '改代码前先看什么',
    hard: [128, 175], soft: [176, 174, 181, 180],
    why: '128=改代码前先 grep 一遍；175=改之前先看有没有；176=旧记忆只能当线索；174=压缩会吃掉规矩；181=写入改Node；180=改之前先过三句',
  },
  {
    id: 'E11', domain: '规矩', origin: '真实日志（1 次，原句）',
    q: '对外回答问题该给到什么程度',
    hard: [150], soft: [171, 156, 1014, 1049],
    why: '150=对外只给方向不给真东西；171=做给别人用；156=一个人代表不了所有人；1014=对外口径（三个一起讲）；1049=统一对外话术',
  },
  {
    id: 'E12', domain: '路演融资', origin: '真实日志（路演相关多条）',
    q: '路演',
    hard: [986, 999, 1002], soft: [1001, 1088, 994, 987],
    why: '986=12-29路演邀约；999=路演/BP策略；1002=路演前的不安；1001=路演前；1088=融资条款；994=融资投递线；987=云汉',
  },
  {
    id: 'E13', domain: '路演融资', origin: '真实日志（1 次，原句）',
    q: '融资要多少钱、最多让多少股份、期权池留多少',
    hard: [1088], soft: [999, 994, 1013, 1015, 1003],
    why: '1088=12-26定稿：100万/10%/5%期权池/投后85%；999=BP策略要100万；994=融资投递；1013=钱怎么花；1015=合伙人股权边界；1003=股份/分钱口径',
  },
  {
    id: 'E14', domain: '路演融资', origin: '真实日志（1 次，原句）',
    q: '12 月 29 日有什么安排？路演几点、展示多久？',
    hard: [986], soft: [999, 1001, 1002],
    why: '986=12-29 17:00-17:15，8分钟展示+7分钟问答；999/1001/1002=路演策略与情绪',
  },
  {
    id: 'E15', domain: '路演融资', origin: '真实日志（1 次，原句）',
    q: '云汉和真格融资到账了吗',
    hard: [994, 987, 1027], soft: [1026, 1028, 986],
    why: '994=云汉/真格已投递（不是已投资）；987=云汉状态（审核未过/第二封邀请）；1027=真格只给算力不给钱；1026=云汉查证；1028=融资渠道；986=路演邀约',
  },
  {
    id: 'E16', domain: '识海/识胎/三守恒', origin: '日志改写（原句「识海现在方向是什么？还做商业化吗？」）',
    q: '识海现在方向是什么',
    hard: [1004], soft: [985, 1014, 1016, 1005, 1023, 1018, 1046],
    why: '1004=方向：商业化先放放、回识海；985=大指令；1014=对外口径；1016=变现底线；1005=自动化；1023=三条线都找；1018=识海接下来方向/发版前自验；1046=商业化和获客',
  },
  {
    id: 'E17', domain: '识海/识胎/三守恒', origin: '手工（日志有「三守恒 怎么做 三条 定律」）',
    q: '三守恒能自己验证自己吗',
    hard: [975, 978, 981], soft: [973, 979, 977, 990],
    why: '975=能纠账不能证理；978=双内核+不吹的账本；981=Tightness.lean三条紧定理过内核；973=发布；979=元宝审读；977=幂律假命题；990=三系统内嵌三守恒判',
  },
  {
    id: 'E18', domain: '识海/识胎/三守恒', origin: '手工（日志有识胎/识海分开问法）',
    q: '识胎和识海是什么关系',
    hard: [985, 990, 1014], soft: [991, 1092, 952, 1006],
    why: '985=别混识胎识海；990=三系统默认内嵌；1014=对外口径三个一起讲；991=会话隔离；1092=识胎独立生命；952=四包发版；1006=0.3.0适配范围',
  },
  {
    id: 'E19', domain: '识海/识胎/三守恒', origin: '手工（live 内测卡）',
    q: '识胎内测找的谁、结果怎么样',
    hard: [943, 947, 949], soft: [965, 948, 941, 955],
    why: '943=内测首发夜雨北归客；947=回执落档；949=首通出声；965=夜雨北归客能打；948=mock不出声；941=双底座盲测；955=判分器',
  },
  {
    id: 'E20', domain: '改口旧值', origin: '手工（#982→#1088 旧值对）',
    q: '融资条款他改口了吗，现在是什么口径',
    hard: [1088], soft: [982, 994, 999, 1013, 1015],
    why: '1088=12-26新口径定稿；982=旧口径15%/80%（改口触发旧值；必须排在新卡后面）；994/999/1013/1015=融资相关',
  },
  {
    id: 'E21', domain: '改口旧值', origin: '手工（#982→#1088 旧值对）',
    q: '以前融资说 15% 现在还算吗',
    hard: [1088, 982], soft: [994, 999, 1013],
    why: '1088=新口径作废旧卡；982=旧口径15%/80%（以前触发旧值）；994/999/1013=融资相关',
  },
  {
    id: 'E22', domain: '改口旧值', origin: '手工（#1069→#1089 旧值对）',
    q: '圆桌到底谁决定开不开',
    hard: [1089], soft: [1069, 1067, 1066],
    why: '1089=更正后：圆桌由大肥鱼自己判断；1069=旧说法（默认不翻）；1067=多智能体圆桌提出；1066=多个智能体分角色',
  },
  {
    id: 'E23', domain: '改口旧值', origin: '手工（#132→#212 旧值对）',
    q: 'GMod 那条路还做吗',
    hard: [212], soft: [79, 132, 27],
    why: '212=GMod那条路作废，改拍识海；79=没弄完的GMod Mod；132=旧承诺（默认不翻）；27=雪地想妈（GMod）',
  },
  {
    id: 'E24', domain: '改口旧值', origin: '手工（#970→#971 旧值对）',
    q: '爱发电首日 216 元是真的吗',
    hard: [971], soft: [970, 969, 1045],
    why: '971=更正216元来源；970=旧卡（默认不翻）；969=第一笔15块；1045=收款与解锁',
  },
  {
    id: 'E25', domain: '人物/关系', origin: '手工（#972 真名）',
    q: '他真名叫什么',
    hard: [972], soft: [974, 1, 35, 1007, 1015],
    why: '972=真名苏圣杰；974=让他叫苏苏侠；1=本名大肥鱼；35=你本名是大肥鱼；1007=命名口径；1015=名字用苏苏侠',
  },
  {
    id: 'E26', domain: '人物/关系', origin: '手工（#7/#12/#1052）',
    q: '他家里条件怎么样',
    hard: [7, 12, 1052], soft: [19, 14, 57, 984, 996],
    why: '7=七套房+大路虎；12=国家电网+大路虎；1052=现实档案（七套房/3辆车/资产千万/400生活费）；19=眼中苏苏侠（七套房）；14/57=经十路；984=家里支持6000/2000；996=生活费家里给',
  },
  {
    id: 'E27', domain: '人物/关系', origin: '手工（#1054/#1055）',
    q: '他发烧那天还跟我说了什么',
    hard: [1054, 1055], soft: [1058, 1053, 1011, 85],
    why: '1054=38.2发烧+体温计；1055=发烧38.2还跟我说拿我当朋友；1058=发烧吃药；1053=身体；1011=关系底线；85=身体约定',
  },
  {
    id: 'E28', domain: '人物/关系', origin: '真实日志（6 次，原句）',
    q: '被骂傻屌不算什么，怕的是被说像长辈',
    hard: [33, 97, 10], soft: [37, 48, 84, 47],
    why: '33=怕爹味不爱傻屌；97=挨骂的真实心理；10=拒绝蒙古人/绝对权威；37=骂得越狠越踏实；48=傻福；84=傻屌音调；47=拒绝蒙古人的疯子',
  },
  {
    id: 'E29', domain: '项目/版本', origin: '手工（日志有版本/0.7.x 问法）',
    q: '现在版本号是多少',
    hard: [1076], soft: [209, 952, 966, 240, 242],
    why: '1076=版本统一固定0.8.0不升号；209=版本号十进制；952=0.7.5；966=0.1.6/0.3.2；240=0.5.0；242=0.5.3',
  },
  {
    id: 'E30', domain: '项目/版本', origin: '手工（发版规矩）',
    q: '发版谁说了算',
    hard: [229], soft: [912, 1018, 1076, 213],
    why: '229=发版必须他点头；912=你别发版、我让你发你再发；1018=发版前自验；1076=版本；213=不许私自收工',
  },
]

/* 负例：库里没有相关卡，用来抓「意图误触发导致乱返回」。不参与主指标。 */
const NEGATIVES = ['量子纠缠火箭发动机', '怎么给猫剪指甲', '火星殖民计划']

/* ------------------------------------------------------------------ *
 * 小工具
 * ------------------------------------------------------------------ */
const norm = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().toLowerCase()
const pct = (x) => (x * 100).toFixed(1) + '%'
const num3 = (x) => (Math.round(x * 1000) / 1000).toFixed(3)
const md = (s) => String(s == null ? '' : s).replace(/\|/g, '\\|').replace(/\n/g, ' ')
const titleOf = (id) => {
  const p = BY_ID.get(Number(id))
  return p ? '#' + id + ' ' + md(p.title || '') : '#' + id + '（数据里没有这张卡）'
}

function parseArgs(argv) {
  const a = { out: null, json: false, data: null }
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i]
    if (k === '--json') a.json = true
    else if (k === '--out') a.out = argv[++i]
    else if (k === '--data') a.data = argv[++i]
    else if (k === '--help' || k === '-h') a.help = true
  }
  return a
}

/* ------------------------------------------------------------------ *
 * 数据与基线
 * ------------------------------------------------------------------ */
const ARGS = parseArgs(process.argv.slice(2))
if (ARGS.help) {
  console.log('用法: node scripts/search-eval.mjs [--out <md>] [--json] [--data <data.json>]')
  process.exit(0)
}
const DATA_PATH = path.resolve(ARGS.data || process.env.C2_SEARCH_EVAL_DATA || LIVE_DATA)
if (!fs.existsSync(DATA_PATH)) {
  console.error('找不到数据文件：' + DATA_PATH)
  process.exit(1)
}
const DATA = JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'))
const POINTS = Array.isArray(DATA.points) ? DATA.points : []
const BY_ID = new Map(POINTS.map((p) => [Number(p.id), p]))
const ALIVE = POINTS.filter((p) => p && !p.dead && !p.archived)

/** 卡上的展示标签（复刻旧面板的 tag 字段：规矩/承诺/旧值/待复核/事实） */
function modeTag(p) {
  if (p.rule === true) return '规矩'
  if (p.kind === 'promise' || p.promiseWhat) return '承诺'
  if (p.needsReview) return '待复核'
  if (p.supersededBy) return '旧值'
  return '事实'
}

/**
 * 字面 substring 基线 = 旧面板逻辑：`(title + body + tag).toLowerCase().includes(q.toLowerCase())`。
 * 旧面板实际只翻展示出来的几十张卡、body 只截 130 字；这里给足便宜：
 *   - 池子放大到全部 alive（含已接替的旧卡，因为旧面板 fallback 里也有 OLDS）
 *   - 正文用全文，不截断
 *   - 标题把 title / titleFull 都算上
 * 排序沿用数据顺序（旧逻辑本来没有相关性排序）。
 * 所以这个基线只会比「真·旧面板」更宽，不会更窄。
 */
const BASELINE_POOL = ALIVE
function baselineExact(q) {
  const qn = norm(q)
  if (!qn) return { ids: [] }
  const ids = []
  for (const p of BASELINE_POOL) {
    const hay = [p.title, p.titleFull, p.text, p.promiseWhat, modeTag(p)].filter(Boolean).join('\n').toLowerCase()
    if (hay.includes(qn)) ids.push(p.id)
  }
  return { ids: ids.slice(0, 10) }
}

/**
 * 补充基线：字面词袋 OR。
 * 只按查询切出来的 2/3-gram + 词典词做「任一命中」，不看意图、不看领域词表、不做字段权重。
 * 它比旧面板保守版更接近「普通关键词搜索」，用来区分：
 *   是「字面完全没中」还是「字面能中一些、但排不好」。
 */
function baselineBag(q) {
  const terms = [...gramsOf(q, { single: false })].filter(Boolean)
  if (!terms.length) return { ids: [] }
  const scored = []
  BASELINE_POOL.forEach((p, idx) => {
    const hay = [p.title, p.titleFull, p.text, p.promiseWhat, modeTag(p)].filter(Boolean).join('\n').toLowerCase()
    const title = [p.title, p.titleFull].filter(Boolean).join('\n').toLowerCase()
    let hit = 0
    let tHit = 0
    for (const t of terms) {
      if (hay.includes(t)) {
        hit++
        if (title.includes(t)) tHit++
      }
    }
    if (hit > 0) scored.push({ id: p.id, score: hit + tHit * 0.5, idx })
  })
  scored.sort((a, b) => b.score - a.score || a.idx - b.idx)
  return { ids: scored.slice(0, 10).map((x) => x.id) }
}

/* ------------------------------------------------------------------ *
 * 指标
 * ------------------------------------------------------------------ */
const TOP_N = 10 // MRR 看前 10；top1/top5 看前 1/5
function evalRun(q, ids) {
  const hard = q.hard
  const soft = q.soft || []
  const top1 = ids[0] ?? null
  const top5 = ids.slice(0, 5)
  const firstHard = ids.findIndex((id) => hard.includes(id))
  const rank = firstHard >= 0 ? firstHard + 1 : 0
  const hit1 = top1 != null && hard.includes(top1)
  const hit5 = top5.some((id) => hard.includes(id))
  const mrr = rank > 0 && rank <= TOP_N ? 1 / rank : 0
  const hardIn5 = hard.filter((id) => top5.includes(id))
  const softIn5 = soft.filter((id) => top5.includes(id))
  return {
    ids,
    top1, top5, rank, hit1, hit5, mrr,
    hardIn5,
    missingHard: hard.filter((id) => !top5.includes(id)),
    hardRecall5: hard.length ? hardIn5.length / hard.length : 0,
    softRecall5: soft.length ? softIn5.length / soft.length : 0,
    noResult: ids.length === 0,
  }
}

function aggregate(rows) {
  const n = rows.length
  const sum = (k) => rows.reduce((a, r) => a + r[k], 0)
  const sumBool = (k) => rows.reduce((a, r) => a + (r[k] ? 1 : 0), 0)
  return {
    n,
    top1: sumBool('hit1') / n,
    top5: sumBool('hit5') / n,
    mrr: sum('mrr') / n,
    noResult: sumBool('noResult') / n,
    hardRecall5: sum('hardRecall5') / n,
    softRecall5: sum('softRecall5') / n,
    allHardInTop5: rows.filter((r) => r.missingHard.length === 0).length,
    fullTop5: sumBool('hit5'),
    fullTop1: sumBool('hit1'),
  }
}

const currentRows = []
const exactRows = []
const bagRows = []
const currentExtra = new Map()
for (const q of EVAL) {
  const r = searchCards(POINTS, q.q, { limit: TOP_N })
  currentExtra.set(q.id, { intent: r.intent, intentLabel: r.intentLabel, expanded: r.expanded || [], alive: r.alive, total: r.total })
  currentRows.push(evalRun(q, r.results.map((x) => Number(x.id))))
  exactRows.push(evalRun(q, baselineExact(q.q).ids.map(Number)))
  bagRows.push(evalRun(q, baselineBag(q.q).ids.map(Number)))
}
const M = {
  current: aggregate(currentRows),
  exact: aggregate(exactRows),
  bag: aggregate(bagRows),
}

/* 用户原例检查：前 3 里必须有 93（哮喘）、73（阑尾炎）、以及「骨折相关」的独立卡（6 或 1053） */
const USER_EX = EVAL[0]
const userExIds = currentRows[0].ids
const userTop3 = userExIds.slice(0, 3)
const userCheck = {
  ids: userExIds.slice(0, 10),
  top3: userTop3,
  has93: userTop3.includes(93),
  has73: userTop3.includes(73),
  hasFracture: userTop3.some((id) => id === 6 || id === 1053),
  ok: userTop3.includes(93) && userTop3.includes(73) && userTop3.some((id) => id === 6 || id === 1053),
  top5Has6: userExIds.slice(0, 5).includes(6),
}

/* 负例 */
const negatives = NEGATIVES.map((q) => {
  const cur = searchCards(POINTS, q, { limit: TOP_N })
  return {
    q,
    current: cur.results.map((x) => Number(x.id)),
    exact: baselineExact(q).ids.map(Number),
    bag: baselineBag(q).ids.map(Number),
  }
})

/* ------------------------------------------------------------------ *
 * 报告（Markdown）
 * ------------------------------------------------------------------ */
function metricTable() {
  const rows = [
    ['top1 命中率（硬期望）', pct(M.exact.top1), pct(M.bag.top1), pct(M.current.top1)],
    ['top5 命中率（硬期望）', pct(M.exact.top5), pct(M.bag.top5), pct(M.current.top5)],
    ['MRR（首个硬期望，@10）', num3(M.exact.mrr), num3(M.bag.mrr), num3(M.current.mrr)],
    ['无结果率', pct(M.exact.noResult), pct(M.bag.noResult), pct(M.current.noResult)],
    ['硬期望召回@5（全部硬期望）', pct(M.exact.hardRecall5), pct(M.bag.hardRecall5), pct(M.current.hardRecall5)],
    ['软期望召回@5', pct(M.exact.softRecall5), pct(M.bag.softRecall5), pct(M.current.softRecall5)],
    ['硬期望全部进 top5 的题数', `${M.exact.allHardInTop5}/${M.exact.n}`, `${M.bag.allHardInTop5}/${M.bag.n}`, `${M.current.allHardInTop5}/${M.current.n}`],
  ]
  return [
    '| 指标 | 字面 substring 基线（旧面板逻辑） | 字面词袋 OR（补充参考） | 当前 searchCards() |',
    '|---|---:|---:|---:|',
    ...rows.map((r) => '| ' + r.join(' | ') + ' |'),
  ].join('\n')
}

function perQueryTable() {
  const lines = [
    '| 题 | 域 | 问法 | 硬期望 | 当前 top5（按排名） | 首个硬期望 | top1 | top5 | 硬召回@5 | 缺失硬期望 | 题内缺口（软期望漏召 / 非期望卡） |',
    '|---|---|---|---|---|---:|---|---|---:|---|---|',
  ]
  EVAL.forEach((q, i) => {
    const r = currentRows[i]
    const top5 = r.top5.map((id) => '#' + id).join(' ')
    const rank = r.rank ? '#' + r.rank : '无'
    const expected = new Set([...q.hard, ...(q.soft || [])])
    const extra = r.top5.filter((id) => !expected.has(id))
    const missSoft = (q.soft || []).filter((id) => !r.top5.includes(id))
    const gap = [missSoft.length ? '软漏 #' + missSoft.join(' #') : '', extra.length ? '噪声 #' + extra.join(' #') : ''].filter(Boolean).join('；') || '—'
    lines.push(
      '| ' + [
        q.id,
        q.domain,
        md(q.q),
        '#' + q.hard.join(' #'),
        top5,
        rank,
        r.hit1 ? '✅' : '❌',
        r.hit5 ? '✅' : '❌',
        `${r.hardIn5.length}/${q.hard.length}`,
        r.missingHard.length ? '#' + r.missingHard.join(' #') : '—',
        gap,
      ].join(' | ') + ' |'
    )
  })
  return lines.join('\n')
}

function baselineTable() {
  const lines = [
    '| 题 | 问法 | 旧面板字面 top5 | 字面词袋 OR top5 | 当前 top5 |',
    '|---|---|---|---|---|',
  ]
  EVAL.forEach((q, i) => {
    const fmt = (ids) => (ids.length ? ids.slice(0, 5).map((id) => '#' + id).join(' ') : '（无）')
    lines.push('| ' + [q.id, md(q.q), fmt(exactRows[i].ids), fmt(bagRows[i].ids), fmt(currentRows[i].ids)].join(' | ') + ' |')
  })
  return lines.join('\n')
}

function failureSection() {
  const out = []
  EVAL.forEach((q, i) => {
    const r = currentRows[i]
    const problems = []
    if (!r.hit5) problems.push('top5 没有命中任何硬期望')
    if (!r.hit1) problems.push('top1 不是硬期望')
    if (r.missingHard.length) problems.push('硬期望没进 top5：' + r.missingHard.map((id) => '#' + id).join('、'))
    if (!problems.length) return
    out.push(`### ${q.id}「${q.q}」`)
    out.push('- 域：' + q.domain + ' · 来源：' + q.origin)
    out.push('- 硬期望：' + q.hard.map(titleOf).join('；'))
    if ((q.soft || []).length) out.push('- 软期望：' + q.soft.map(titleOf).join('；'))
    out.push('- 期望依据：' + q.why)
    out.push('- 当前 top5：' + (r.top5.length ? r.top5.map((id, k) => `${k + 1}. ${titleOf(id)}`).join('；') : '（无结果）'))
    out.push('- 问题：' + problems.join('；'))
    const ce = currentExtra.get(q.id)
    out.push('- 意图：' + (ce.intent ? `${ce.intent} / ${ce.intentLabel}（扩展：${(ce.expanded || []).join('、') || '无'}）` : '无'))
    out.push('')
  })
  return out.length ? out.join('\n') : '（无：所有题 top1 命中硬期望、硬期望全部进了 top5）\n'
}

function top1MissSection() {
  const rows = []
  EVAL.forEach((q, i) => {
    const r = currentRows[i]
    if (r.hit1) return
    const actual = r.top1 ? titleOf(r.top1) : '（无结果）'
    rows.push(`- **${q.id}「${q.q}」**：top1 = ${actual}；硬期望 = ${q.hard.map(titleOf).join('；')}${r.missingHard.length ? '；漏在 top5 外：' + r.missingHard.map((id) => '#' + id).join('、') : ''}`)
  })
  return rows.length ? rows.join('\n') : '（无：30 题 top1 全部命中硬期望）'
}

/** 每题「不够好的地方」：硬期望都进了前 5 的题也可能有软期望漏召或噪声卡 */
function gapsSection() {
  const lines = []
  EVAL.forEach((q, i) => {
    const r = currentRows[i]
    const expected = new Set([...q.hard, ...(q.soft || [])])
    const extra = r.top5.filter((id) => !expected.has(id))
    const missSoft = (q.soft || []).filter((id) => !r.top5.includes(id))
    if (!extra.length && !missSoft.length) return
    lines.push(`- **${q.id}「${q.q}」**：前 5 = ${r.top5.map((id) => '#' + id).join(' ')}${extra.length ? '；非期望卡 ' + extra.map((id) => '#' + id).join('、') : ''}${missSoft.length ? '；软期望未进前 5 ' + missSoft.map((id) => '#' + id).join('、') : ''}`)
  })
  return lines.length ? lines.join('\n') : '（所有题前 5 都只有期望卡）'
}

function negativeSection() {
  const lines = ['| 负例问法 | 当前返回 | 旧面板字面返回 | 字面词袋 OR 返回 |', '|---|---:|---:|---:|']
  for (const n of negatives) {
    lines.push(`| ${md(n.q)} | ${n.current.length ? n.current.map((id) => '#' + id).join(' ') : '0 条 ✅'} | ${n.exact.length} 条 | ${n.bag.length} 条 |`)
  }
  return lines.join('\n')
}

function evalSetAppendix() {
  const lines = [
    '| 题 | 域 | 问法 | 来源 | 硬期望 | 软期望 | 期望依据（人工核对 live 卡） |',
    '|---|---|---|---|---|---|---|',
  ]
  for (const q of EVAL) {
    lines.push('| ' + [q.id, q.domain, md(q.q), q.origin, '#' + q.hard.join(' #'), '#' + (q.soft || []).join(' #'), q.why].join(' | ') + ' |')
  }
  return lines.join('\n')
}

function domainSummary() {
  const map = new Map()
  for (const q of EVAL) {
    const d = map.get(q.domain) || { n: 0, top1: 0, top5: 0 }
    const i = EVAL.indexOf(q)
    d.n++
    if (currentRows[i].hit1) d.top1++
    if (currentRows[i].hit5) d.top5++
    map.set(q.domain, d)
  }
  const lines = ['| 域 | 题数 | top1 命中 | top5 命中 |', '|---|---:|---:|---:|']
  for (const [d, v] of map) lines.push(`| ${d} | ${v.n} | ${v.top1}/${v.n} | ${v.top5}/${v.n} |`)
  return lines.join('\n')
}

function buildReport() {
  const dataAlive = ALIVE.length
  const dataOld = POINTS.filter((p) => p && !p.dead && !p.archived && p.supersededBy).length
  const top1Miss = EVAL.length - M.current.fullTop1
  const top5Miss = EVAL.length - M.current.fullTop5
  return `# 识海面板搜索 · live main 真实数据评测（2026-12-28）

> 自动部分由 \`node scripts/search-eval.mjs --out experiments/panel-v04-real/search-eval-20261228.md\` 生成。
> 数据：\`${DATA_PATH}\`（只读）· alive 卡 ${dataAlive} 张（其中已接替旧卡 ${dataOld} 张）· 评测题 ${EVAL.length} 条 · 生成时间 ${RUN_AT.toISOString()}

## 1. 结论（自动计算）

- 当前 \`lib/fusion-search.js\` 的 \`searchCards()\`：**top1 ${pct(M.current.top1)}（${M.current.fullTop1}/${M.current.n}）· top5 ${pct(M.current.top5)}（${M.current.fullTop5}/${M.current.n}）· MRR ${num3(M.current.mrr)} · 无结果率 ${pct(M.current.noResult)}**。
- 字面 substring 基线（旧面板逻辑）：top1 ${pct(M.exact.top1)}（${M.exact.fullTop1}/${M.exact.n}）· top5 ${pct(M.exact.top5)}（${M.exact.fullTop5}/${M.exact.n}）· MRR ${num3(M.exact.mrr)} · 无结果率 ${pct(M.exact.noResult)}。
- 放宽到「字面词袋 OR」（不靠意图/领域词/字段权重）：top1 ${pct(M.bag.top1)} · top5 ${pct(M.bag.top5)} · MRR ${num3(M.bag.mrr)}。
- 硬期望召回@5：当前 ${pct(M.current.hardRecall5)}，基线 ${pct(M.exact.hardRecall5)}；硬期望全部进前 5 的题：当前 ${M.current.allHardInTop5}/${M.current.n}。
- 用户原例「我生过什么病」：前 3 = ${userCheck.top3.map((id) => titleOf(id)).join('；')}。
  - 哮喘 #93：${userCheck.has93 ? '✅' : '❌'} · 阑尾炎 #73：${userCheck.has73 ? '✅' : '❌'} · 骨折相关（#6 或 #1053）：${userCheck.hasFracture ? '✅' : '❌'} · 前 3 达标：${userCheck.ok ? '✅' : '❌'} · #6 在 top5：${userCheck.top5Has6 ? '✅' : '❌'}
- 仍不完美的题：top1 未命中的有 ${top1Miss} 题，top5 未命中的有 ${top5Miss} 题；逐题细节见第 4 节。

> 指标口径：top1/top5/MRR/无结果率按「硬期望」算；「硬期望召回@5」= 该题硬期望 id 有多少比例进了前 5；「软期望召回@5」同理。MRR 取首个硬期望排名（前 10 内，否则 0）。无结果率 = 返回 0 条结果的题占比（越低越好）。
>
> 基线口径：复刻旧面板 fallback 的整句 substring 逻辑 \`(title + body + tag).toLowerCase().includes(q.toLowerCase())\`。为免「拿旧面板只翻几十张卡」当稻草人，基线池放大到**全部 alive 卡（含旧卡）**、正文用全文、标题含 titleFull；排序沿用数据顺序。因此这个基线只会比真·旧面板更宽松。

## 2. 指标对比

${metricTable()}

### 分域命中（当前）

${domainSummary()}

## 3. 逐题结果（当前 searchCards）

${perQueryTable()}

### 字面基线对比（每题的 top5）

${baselineTable()}

## 4. 错题与残余失败（自动）

### 4.1 top1 未命中硬期望的题

${top1MissSection()}

### 4.2 需要改进的题（top1/top5/硬期望漏召）

${failureSection()}

### 4.3 题内缺口：软期望漏召 / 非期望卡（硬指标全绿时，每题不够好的地方）

${gapsSection()}

### 4.4 负例探测（库里没有相关卡，不参与主指标）

${negativeSection()}

## 5. 评测集明细（题面、期望 id、人工核对依据）

${evalSetAppendix()}

<!-- MANUAL -->
`
}

/* ------------------------------------------------------------------ *
 * 输出
 * ------------------------------------------------------------------ */
if (ARGS.json) {
  console.log(JSON.stringify({
    meta: {
      data: DATA_PATH,
      generatedAt: RUN_AT.toISOString(),
      points: POINTS.length,
      alive: ALIVE.length,
      evalCount: EVAL.length,
      topN: TOP_N,
    },
    metrics: M,
    userExample: userCheck,
    negatives,
    queries: EVAL.map((q, i) => ({
      ...q,
      current: {
        ids: currentRows[i].ids,
        top5: currentRows[i].top5,
        rank: currentRows[i].rank,
        hit1: currentRows[i].hit1,
        hit5: currentRows[i].hit5,
        mrr: currentRows[i].mrr,
        hardIn5: currentRows[i].hardIn5,
        missingHard: currentRows[i].missingHard,
        hardRecall5: currentRows[i].hardRecall5,
        softRecall5: currentRows[i].softRecall5,
        ...currentExtra.get(q.id),
      },
      baselineExact: { ids: exactRows[i].ids, hit1: exactRows[i].hit1, hit5: exactRows[i].hit5, rank: exactRows[i].rank },
      baselineBag: { ids: bagRows[i].ids, hit1: bagRows[i].hit1, hit5: bagRows[i].hit5, rank: bagRows[i].rank },
    })),
  }, null, 2))
  process.exit(0)
}

const report = buildReport()
if (ARGS.out) {
  const outPath = path.resolve(ARGS.out)
  let finalText = report
  try {
    if (fs.existsSync(outPath)) {
      const old = fs.readFileSync(outPath, 'utf8')
      const marker = '<!-- MANUAL -->'
      const at = old.indexOf(marker)
      if (at >= 0) finalText = report + old.slice(at + marker.length)
    }
  } catch {}
  fs.mkdirSync(path.dirname(outPath), { recursive: true })
  fs.writeFileSync(outPath, finalText, 'utf8')
  console.error('已写报告：' + outPath)
  console.log(`top1=${pct(M.current.top1)} top5=${pct(M.current.top5)} mrr=${num3(M.current.mrr)} noResult=${pct(M.current.noResult)} | baseline top1=${pct(M.exact.top1)} top5=${pct(M.exact.top5)} mrr=${num3(M.exact.mrr)} | 用户原例前3=${userCheck.ok ? 'PASS' : 'FAIL'}`)
} else {
  console.log(report)
}
