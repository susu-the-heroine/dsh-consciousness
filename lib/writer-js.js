import { existsSync, readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { HOME } from './paths.js'
import { strictBigrams } from './text.js'
import { edgeEnds } from './edges.js'
import { piiKinds } from './privacy.js'
import { buildAssertions } from './assertions.js'
import { looksLikeInjection } from './semantic-injection.js'
import {
  attachNewCardEvidence, cardSupersedeGate, markAssertionsStale, partialSupersedeReason,
} from './provenance.js'
import { stakesFieldsFromInput } from './stakes.js'
import { premiseFieldsFromInput } from './premise.js'
export { partialSupersedeReason }
/**
 * 写入 · JS 版
 * ============
 *
 * 2026-12-04 审计：头注释还写着「影子实现，只写沙箱库，不碰真库」——那是搬家时的状态。
 * 现在 memory_add 和 MCP 写入走的就是这个文件（经 write-js.js 串起 store-js 的锁和原子写），
 * 它早就是**正式写入口**，不是影子。注释和实现对不上，会让人以为改坏了没风险。
 *
 * 规矩（来自实测规格 识海_写入规格_实测版.md）：
 *   1. 四十个字段一个不许少，少一个检索那边就静默失效。
 *   2. 坐标按 id 播种，同一 id 必须落同一处。
 *   3. strength 的算法沿用原版，但**不再照抄那个错位**：原版算 strength 时 imp 走 0.5 兜底、
 *      而点里存的是 0.6，同一个数在两处打架。十一月十二日改成「存什么数就用什么数」——
 *      代价是同样重要度下，新记忆的初始稳定度比以前高一档（.6 与唤醒 5：23 → 28.5），沉得慢一点。
 *      （原先这句注释写着「先照抄，等两边跑齐再统一」，实现早改过了，注释没跟上。）
 *
 * 用法（影子）：node scripts/writer-shadow.mjs
 */

const MIN_STABILITY = 0.25
const MAX_STABILITY = 3650.0

const TAGS = { fact: '〔实〕', feeling: '〔情〕', taboo: '〔实·禁〕', setting: '〔设〕', style: '〔风〕', self: '〔我〕' }
const SETTING_KINDS = ['taboo', 'setting', 'promise', 'profile']
const SELF_WORDS = ['我', '她', '识海', '意识海']
const MILESTONE_WORDS = ['第一次亮', '搬进', '上线', '诞生', '醒来', '活过来']
const TIME_WORDS = ['那天', '那晚', '那天晚上', '第一次', '上个月', '昨天', '今天', '凌晨', '几点', '那年', '那次', '下午', '晚上']
const ALWAYS_WORDS = ['永远', '以后', '再也', '别再', '不许', '不准', '绝对不', '记住', '一直']
const PERSON_RE = /(你就是|你这人|你是那种|你从来|你永远|你不是那种)/

const EMO_KEYS = ['anger', 'grievance', 'shame', 'anxiety', 'excitement', 'tenderness', 'fatigue', 'numbness']
const EMO_LEX = {
  anger: ['气', '烦', '滚', '他妈', '傻逼', '凶', '吵', '骂', '火', '恼'],
  grievance: ['委屈', '算了', '凭什么', '我算什么', '难过', '不值', '忍'],
  shame: ['丢人', '丢脸', '不好意思', '别说了', '尴尬', '别提'],
  anxiety: ['万一', '要是', '怕', '担心', '慌', '不确定'],
  excitement: ['爽', '牛逼', '太好了', '冲', '干', '笑死', '厉害'],
  tenderness: ['谢谢', '记得', '早点', '别累', '想你', '爱你', '陪我'],
  fatigue: ['累', '困', '撑不住', '不想', '没力气', '歇', '喘'],
  numbness: ['随便', '无所谓', '都行', '算了吧', '麻木'],
}

const CAT_RULES = [
  ['关系', ['你', '咱', '兄弟', '朋友', '他', '她', '我们']],
  ['偏好', ['喜欢', '讨厌', '爱', '不爱', '习惯', '偏好']],
  ['承诺', ['答应', '说好', '保证', '不做', '必须', '绝不']],
  ['工作', ['项目', '代码', '插件', '视频', '剪辑', '抖音', '上线']],
  ['生活', ['吃', '喝', '睡', '身体', '体重', '烟', '酒', '腰']],
  ['情绪', ['难受', '开心', '委屈', '生气', '哭', '笑', '怕']],
  ['事件', ['那天', '昨天', '今天', '当时', '后来', '那次']],
]

/** 固定种子伪随机：与 Python random.Random(n) 不同，但同 id 必得同一序列 */
function seeded(n) {
  let s = (Number(n) || 1) * 2654435761 % 4294967296
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296
    return s / 4294967296
  }
}

function guessEmotion(text, polarity = 0) {
  const s = String(text || '')
  const e = {}
  for (const k of EMO_KEYS) e[k] = 0
  for (const [dim, words] of Object.entries(EMO_LEX)) {
    let hit = 0
    for (const w of words) if (s.includes(w)) hit++
    if (hit) e[dim] = Math.min(1, 0.25 * hit)
  }
  const sum = EMO_KEYS.reduce((a, k) => a + e[k], 0)
  if (sum === 0) {
    if (polarity === -1) e.grievance = 0.45
    else if (polarity === 1) e.tenderness = 0.40
    else e.numbness = 0.15
  }
  const top = Object.entries(e).sort((a, b) => b[1] - a[1]).slice(0, 2)
  const out = {}
  for (const k of EMO_KEYS) out[k] = 0
  for (const [k, v] of top) out[k] = Math.round(v * 100) / 100
  return out
}

function guessArousal(text, polarity = 0, kind = 'feeling', imp = 0.6) {
  const s = String(text || '')
  const base0 = kind === 'taboo' ? 7.0 : kind === 'feeling' ? 5.0 : 3.0
  let base = base0
  let hits = 0
  for (const words of Object.values(EMO_LEX)) for (const w of words) if (s.includes(w)) hits++
  base += Math.min(3.0, hits * 0.5)
  base += Math.abs(Number(polarity) || 0) * 1.5
  base += ((Number(imp) || 0.6) - 0.6) * 2.5
  return Math.max(1, Math.min(10, Math.round(base)))
}

function guessCategories(text, kind = 'feeling') {
  const s = String(text || '')
  const cats = []
  if (kind === 'taboo') cats.push('承诺')
  for (const [name, words] of CAT_RULES) {
    if (words.some((w) => s.includes(w)) && !cats.includes(name)) cats.push(name)
  }
  if (!cats.length) return kind === 'fact' ? ['事实'] : ['情绪']
  return cats.slice(0, 3)
}


/** 实体：先认名单（用户自己的 entities.txt），再抽大写英文，最多六个。
 *  名单放文件里而不是代码里——出门的包里不带私人名字。 */
function loadEntitySeeds() {
  const cands = [
    join(HOME, '.dsh', 'entities.txt'),
    join(dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'entities.txt'),
  ]
  for (const f of cands) {
    try {
      if (!existsSync(f)) continue
      return readFileSync(f, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/)
        .map((x) => x.trim()).filter((x) => x && !x.startsWith('#'))
    } catch {}
  }
  return []
}
let _seeds = null
function entitySeeds() {
  if (!_seeds) _seeds = loadEntitySeeds()
  return _seeds
}

export function extractEntities(text) {
  const s = String(text || '')
  const out = []
  for (const name of entitySeeds()) {
    if (name && s.includes(name) && !out.includes(name)) out.push(name)
  }
  for (const m of s.match(/[A-Z][A-Za-z0-9]{1,15}/g) || []) {
    if (!out.includes(m)) out.push(m)
  }
  return out.slice(0, 6)
}

function guessConfidence(text) {
  const s = String(text || '')
  if (['气话', '开玩笑', '玩笑', '瞎说', '骗你', '随口'].some((w) => s.includes(w))) return 0.40
  if (['可能', '大概', '好像', '也许', '估计'].some((w) => s.includes(w))) return 0.60
  return 0.85
}

function decideLayer(kind, imp, gold, text, title) {
  const s = String(title || '') + ' ' + String(text || '')
  if (SETTING_KINDS.includes(kind)) return ['core', '类型：规矩/承诺/画像']
  if (gold) return ['core', '显式里程碑']
  if (SELF_WORDS.some((w) => s.includes(w)) && MILESTONE_WORDS.some((w) => s.includes(w))) return ['core', '里程碑：她自己的节点']
  const hasTime = TIME_WORDS.some((w) => s.includes(w))
  const hasAlways = ALWAYS_WORDS.some((w) => s.includes(w))
  if (hasTime && !hasAlways) return ['experience', '时间锚：某一次']
  if (hasAlways) return ['core', '长期约束']
  if (PERSON_RE.test(s)) return ['core', '对人的定性']
  return ['experience', '默认：经历']
}

function initialStability(imp = 0.3, arousal = 5.0, affect = 0.0) {
  const i2 = Math.max(0, Math.min(1, Number(imp) || 0.3))
  const sal = Math.max(0, Math.min(1, (Number(arousal) || 5.0) / 10))
  const base = 0.5 + 50.0 * i2 * i2 + 20.0 * sal + 8.0 * Math.abs(Number(affect) || 0)
  return Math.max(MIN_STABILITY, Math.min(MAX_STABILITY, base))
}

function initialDifficulty(imp = 0.3, errors = 0) {
  const i2 = Math.max(0, Math.min(1, Number(imp) || 0.3))
  return Math.max(0, Math.min(1, 0.7 - 0.35 * i2 + 0.15 * Math.min(errors, 2)))
}

/** 坐标：空库第一条固定落点；否则按 id 播种在同类质心附近散开 */
function pickXyz(points, era, kind, id) {
  if (!points.length) return [1.9, 0.0, 0.0]
  const same = points.filter((p) => p.era === era && p.kind === kind)
  const pool = same.length ? same : points.filter((p) => p.era === era)
  const src = pool.length ? pool : points
  const cx = src.reduce((a, p) => a + (Number(p.x) || 0), 0) / src.length
  const cy = src.reduce((a, p) => a + (Number(p.y) || 0), 0) / src.length
  const cz = src.reduce((a, p) => a + (Number(p.z) || 0), 0) / src.length
  const rnd = seeded(id)
  for (let t = 0; t < 200; t++) {
    const r = 0.62 * Math.cbrt(rnd())
    const th = rnd() * 2 * Math.PI
    const ph = (rnd() - 0.5) * Math.PI
    const x = cx + r * Math.cos(th) * Math.cos(ph)
    const y = cy + r * Math.sin(ph)
    const z = cz + r * Math.sin(th) * Math.cos(ph)
    const clash = points.some((p) => (x - p.x) ** 2 + (y - p.y) ** 2 + (z - p.z) ** 2 < 0.02 ** 2)
    if (!clash) return [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000, Math.round(z * 1000) / 1000]
  }
  return [Math.round(cx * 1000) / 1000, Math.round(cy * 1000) / 1000, Math.round(cz * 1000) / 1000]
}

/**
 * 造一条记忆。参数与 Python 的 CLI 对齐，返回 40 个字段的完整对象。
 * points 传当前库的既有条目（决定 id、坐标、连边）。
 */
export function buildPoint(input, points = [], opts = {}) {
  // opts.fixStrength：按存的 imp 算强度（原版用 0.5 兜底，两个数对不上）
  // opts.fixDedupe：同标题同正文的，不新增条目，只把旧的想起一次（在 mergeInstead 里给）
  const title = String(input.title || '').trim().slice(0, 60)
  const text = String(input.text || '').trim()
  // 实测：脚本不传 kind 时默认 feeling（不是 fact）——影子日志抓到的第一条差异
  const kind = TAGS[input.kind] ? input.kind : 'feeling'
  // 2026-12-05：这几个数原来照收不误——实测 `imp:5` 落盘就是 5、`arousal:99` 落盘 99、
  // `polarity:7` 落盘 7。说明写着 0~1 / 1~10 / -1..1，越界了强度、颜色、排序全跟着歪。
  // 这里统一夹紧（不是拒：数字给得离谱，用户多半是手滑）。
  const _cl = (v, lo, hi, dft) => {
    const n = Number(v)
    if (!Number.isFinite(n)) return dft
    return Math.min(hi, Math.max(lo, n))
  }
  const imp = _cl(input.imp, 0, 1, 0.6)
  const polarity = _cl(input.polarity, -1, 1, 0)
  // 实测：不传 arousal 时原版直接用 5，不猜（猜出来会和原版差两档）
  const arousal = _cl(input.arousal, 1, 10, 5)
  const gold = input.gold === true

  // 别用 Math.max(...数组)：三十万条时参数铺满栈，直接 Maximum call stack size exceeded（2026-11-12 三十万条压测踩到）
  let maxId = 0
  for (const p of points) {
    const id = Number(p.id) || 0
    if (id > maxId) maxId = id
  }
  // H197（P0-09）：D2 真删会写 nextId + tombstones；新 id 必须越过它们，不能只取 max(points.id)+1，
  // 否则删掉最大 id 后新写会复用旧 id（旧引用/边/审计就串到新卡上）。
  const _nextHint = Number(opts && opts.nextId) || 0
  if (_nextHint - 1 > maxId) maxId = _nextHint - 1
  for (const t of ((opts && opts.tombstones) || [])) {
    const tid = Number(t && (t.id != null ? t.id : t)) || 0
    if (tid > maxId) maxId = tid
  }
  const nid = maxId + 1
  const now = Date.now()
  // 时间来源：调用方明确给了用给的；没给就是"写入这一刻"，不许冒充"这事发生的时间"。
  // 2026-11-14 审计挖出：原来一律 born=now，等于每条新记忆的时间轴都是写入时刻，
  // memory_date 那个手工补钉的工具，其实一直在给这个 bug 打补丁。
  const _bornIn = Number(input.born) || 0
  const born = _bornIn > 0 ? _bornIn : now
  const bornEstimated = !(_bornIn > 0)
  // 「什么时候知道」和「事情什么时候发生」分两本账：
  // 有原话就记原话那行的时间（raw.at），没有就记写入这一刻。
  const learnedAt = Number(input.learnedAt) || Number(input.evidenceRef && input.evidenceRef.at) || now
  // H202（T-P0-06）：置信先算出来——核心层准入要用它；也避免 return 里再算一遍两处打架
  const _conf = (() => { const c = Number(input.confidence); return Number.isFinite(c) ? Math.min(1, Math.max(0, c)) : guessConfidence(text) })()
  const [x, y, z] = pickXyz(points, 'dsh', kind, nid)
  let [layer, layerWhy] = decideLayer(kind, imp, gold, text, title)
  // 2026-12-27 圆桌 P0 #7：自动写只落“经历”，默认不进核心层；核心由人或显式提升。
  if (opts && opts.noCore === true) { layer = 'experience'; layerWhy = '自动写：不进核心层' }
  // H202（T-P0-06）：核心层准入收严——词面命中不再直接升 core；短命令/元消息/低置信一律留 experience。
  // 规矩/承诺/禁区/设定仍在类型层直接 core（边界不能降级）；显式 gold 里程碑保留。
  if (layer === 'core' && !gold && !SETTING_KINDS.includes(kind)) {
    const _txt = String(text || '').trim()
    const _meta = /^(?:goal_round|system-reminder|Objective|Round:|Continue working|Current runtime context|Updated instructions)/i.test(String(title || '') + ' ' + _txt)
      || /^(?:请|帮我|给我|去|把|继续|好的|收到|嗯|行|开始|停|重启|现在|先|你)/.test(_txt)
    if (_conf < 0.6 || [..._txt].length < 12 || _meta) {
      layer = 'experience'
      layerWhy = '核心层准入：' + (_meta ? '命令/元消息' : ([..._txt].length < 12 ? '过短' : '置信<0.6')) + ' → 留经历层'
    }
  }
  // 2026-11-21：这几项原来一律写死 null——工具收下了「她的感受／他的话／她的回话／后来」，
  // 走到这条默认的 JS 写入路就全丢了。用户看得见的字段，不能收下就扔。
  const _s = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null)
  const _her = {
    felt: _s(input.herFelt), wanted: _s(input.herWanted),
    did: _s(input.herDid), regret: _s(input.herRegret),
  }
  const herSide = (_her.felt || _her.wanted || _her.did || _her.regret) ? _her : null

  // H209（R-P0-10）：来源标记落到每张新卡——自动/主模型/回填/转贴分得开；自证不叫原话。
  const _writer = String(input.writer || (opts && opts.writer) || 'main')
  const _evSource = input.evidenceSource || (input.evidenceRef && input.evidenceRef.file ? 'user' : 'memory')
  const _hedge = input.hedge === true || (input.hedge === undefined && _conf < 0.6)
  const _prov = String(input.provenance || (_writer === 'auto-extract' ? 'inferred' : (_evSource === 'user' ? 'quote' : 'memory')))
  const _sourceClass = String(input.sourceClass || (_writer === 'auto-extract' ? 'inference' : (_evSource === 'user' ? 'user' : 'memory')))
  const _attribution = String(input.attribution || (input.evidenceRef && input.evidenceRef.attribution) || (_writer === 'auto-extract' ? 'automated' : (_evSource === 'user' ? 'user' : 'unknown')))
  const _assertionMode = String(input.assertionMode || (_hedge ? 'hypothesis' : 'statement'))
  const _sourceQuote = input.sourceQuote || (input.evidenceRef && input.evidenceRef.quote) || null
  // H275（R-P1-03）：新卡写 assertions[]（span/hash/state；多句卡逐句可确认/怀疑）；旧卡不迁移，读时懒拆
  const _as = buildAssertions(text)
  // H280（R-P1-14）：语义注入只标不可信，不删不改写；注入里明说只当转述
  const _inj = looksLikeInjection(String(title || '') + ' ' + text)

  const out = {
    after: _s(input.after),
    // 真库里 alias 有过数组；字符串当别名，别的当没有（2026-11-19）
    alias: (typeof input.alias === 'string' ? input.alias : '').trim() || null,
    arousal,
    born,
    ...(bornEstimated ? { bornEstimated: true } : {}),
    learnedAt,
    // E2 双时态：recordedAt = 「记于」这本账（= learnedAt）；validFrom 已按 born 落。
    // 只加可选字段，不升 schema、不改正文。
    recordedAt: learnedAt,
    ...(bornEstimated ? { validFromEstimated: true } : {}),
    // 2026-12-05：`category` 一路收着，可这条默认写库**从来不接**——实测传 ['事实'] 落盘是 ["情绪"]，
    // 旧的 Python 路反倒会 `--category` 传下去。用户给的分类优先，没给才按文本猜。
    category: (Array.isArray(input.category) && input.category.map((x) => String(x).trim()).filter(Boolean).length)
      ? input.category.map((x) => String(x).trim()).filter(Boolean).slice(0, 3)
      : guessCategories(text, kind),
    // 2026-12-05：工具收着 `confidence`（气话/玩笑给 0.4），走 Python 那条路会 `--confidence` 传下去，
    // 可走默认的 JS 这条路**直接丢了**，一律按文本猜——实测传 5/-3/"x" 都落 0.85。
    // 用户明说的可信度优先，且夹到 0..1。
    confidence: _conf,
    conflictWith: [],  // 由 findConflict 在调用侧填（需要 points）
    cost: null,
    // 2026-11-12：原来照抄了原版的错位——算强度、难度都用 0.5 兜底，可存进去的 imp 是 0.6。
    // 现在一律按真实 imp 算：存什么数就用什么数，别让两个数打架。
    // 代价：同样重要度，新记忆的初始稳定性比以前高一档（imp .6、唤醒 5：23 → 28.5），沉得慢一点。
    difficulty: Math.round(initialDifficulty(imp) * 1000) / 1000,
    emotion: guessEmotion(text, polarity),
    entities: Array.isArray(input.entities) ? input.entities.slice(0, 6) : extractEntities(text),
    era: 'dsh',
    evidence: text,
    // 证据指针由写入口按会话传入：指向 raw 里用户那句原话。
    // 没有原话指针就保持 null——evidence 只是记忆正文，不冒充原话。
    evidenceRef: (input.evidenceRef && typeof input.evidenceRef === 'object' && input.evidenceRef.file)
      ? {
      file: String(input.evidenceRef.file),
      line: Number(input.evidenceRef.line) || 0,
      quote: String(input.evidenceRef.quote || ''),
      ...(input.evidenceRef.attribution ? { attribution: String(input.evidenceRef.attribution) } : {}),
        }
      : null,
    evidenceSource: input.evidenceSource || (input.evidenceRef && input.evidenceRef.file ? 'user' : 'memory'),
    writer: _writer,
    provenance: _prov,
    sourceClass: _sourceClass,
    attribution: _attribution,
    assertionMode: _assertionMode,
  sourceQuote: _sourceQuote,
  hedge: _hedge,
  // H246（R-P1-14）：自动写的断言强度标记（计划/口头/草案…不算已发生）
  ...(input.claimGuard ? { claimGuard: String(input.claimGuard), claimStrength: String(input.claimStrength || 'unconfirmed') } : {}),
  ...(_as.length ? { assertions: _as } : {}),
  ...(_inj ? { untrusted: true, untrustedWhy: _inj } : {}),
  // H232（T-P1-15）：PII/凭据位置默认标 sensitive（不拒收；正文与 raw 由 mask/拒收各自处理）
  ...(() => {
    try {
      const _auto = piiKinds([title, text, input.said, input.replied, input.after, _sourceQuote].filter(Boolean).join(' '))
      const _tags = [...new Set([...(Array.isArray(input.sensitiveTags) ? input.sensitiveTags.map(String) : []), ..._auto])]
      return (_tags.length || input.sensitive === true) ? { sensitive: true, sensitiveTags: _tags } : {}
    } catch { return {} }
  })(),
    factKey: input.factKey || null,
    falsifier: null,
    herSide,
    id: nid,
    imp,
    kind,
    lastSeen: now,
    layer,
    layerWhy,
    open: input.open === true,
    ...(Array.isArray(input.gaps) && input.gaps.length ? { gaps: input.gaps.slice(0, 6) } : {}),
    // H211（T-P0-04）：改口/修复写到卡上——changeKind=correct|change；repair={status,oldIds,basis,closedBy}
    ...(input.changeKind ? { changeKind: String(input.changeKind) } : {}),
    // H276（R-P1-08）：人工确认的更正/限定关系 + 范围（不自动推断；旧卡不删）
    ...(Array.isArray(input.corrects) && input.corrects.length ? { corrects: input.corrects.map(Number).filter((n) => Number.isFinite(n) && n > 0) } : {}),
    ...(Array.isArray(input.qualifies) && input.qualifies.length ? { qualifies: input.qualifies.map(Number).filter((n) => Number.isFinite(n) && n > 0) } : {}),
    ...(input.relationScope ? { relationScope: String(input.relationScope).slice(0, 120) } : {}),
    ...(input.repair && typeof input.repair === 'object' ? { repair: input.repair } : {}),
    rule: input.rule === true ? true : undefined,  // 只有显式标了才进「不许忘」
    origin: String(input.origin || 'user') === 'external' ? 'external' : 'user',
    polarity,
    recallCount: 0,
    replied: _s(input.replied),
    said: _s(input.said),
    // T-P2-06：只有显式给了 stakes 才落盘（旧写入/旧卡完全不变；不自动猜、不回填）。
    ...stakesFieldsFromInput(input),
    // T-P2-06：前提字段同样只透传显式给的；旧卡/旧写入不变。
    ...premiseFieldsFromInput(input),
    src: '第' + String(nid).padStart(3, '0') + '节点',
    // 按真实 imp 算（不再走 0.5 兜底）
    strength: Math.round(initialStability(imp, arousal) * 100) / 100,
    tag: TAGS[kind],
    target: _s(input.target),
    text,
    title,
    titleFull: title,
    triggers: extractTriggers(text, nid),
    validFrom: born,
    validUntil: null,
    x,
    y,
    z,
  }
  // R-P2-09：新卡证据档可计算（E0–E5）+ 断言级证据项（写时快照，不复制正文）；旧卡不迁移。
  attachNewCardEvidence(out)
  return out
}


/** 钉子词：一条记忆里出现这些词，就钉一个钉子在它身上 */
const TRIGGER_WORDS = ['随便你', '我不干了', '你要走', '别管我', '你别管', '我不管了']

// 2026-12-04 审计：这段切片原来在这个文件里私有，跟 text.js 的 gramsOf 是两种东西
// （那个滤停用词、这个一字不改），收进 text.js 的 strictBigrams，口径只留一处。
const bigrams = strictBigrams

/** 相似度：两字片段交集 / 较短那侧的数量。原版就是这么算的。 */
export function sim(a, b) {
  const A = bigrams(a)
  const B = bigrams(b)
  if (!A.size || !B.size) return 0
  let hit = 0
  for (const g of A) if (B.has(g)) hit++
  return hit / Math.min(A.size, B.size)
}

export function extractTriggers(text, id) {
  const s = String(text || '')
  return TRIGGER_WORDS.filter((w) => s.includes(w)).map((w) => ({ word: w, id }))
}

/** 矛盾：共实体 + 同分类 + 极性相反 + 内容像。只找一条——多了没法处理。 */
export function findConflict(points, np) {
  const shared = new Set(np.entities || [])
  if (!shared.size) return null
  const npol = Number(np.polarity) || 0
  if (npol === 0) return null
  const cats = new Set(np.category || [])
  for (const p of points) {
    if (p === np || p.dead || p.validUntil) continue
    const pol = Number(p.polarity) || 0
    if (pol === 0 || pol === npol) continue
    if (!(p.entities || []).some((e) => shared.has(e))) continue
    if (!(p.category || []).some((c) => cats.has(c))) continue
    if (sim(p.text, np.text) < 0.3) continue
    return p
  }
  return null
}


/** 冲突落库：两边互相记 id（原版就是这么存的，不是单向）。
 *  返回被改到的旧条目，调用方负责把它写回去。 */
export function applyConflict(point, points) {
  const c = findConflict(points, point)
  if (!c) return null
  point.conflictWith = Array.isArray(point.conflictWith) ? point.conflictWith : []
  if (!point.conflictWith.includes(c.id)) point.conflictWith.push(c.id)
  c.conflictWith = Array.isArray(c.conflictWith) ? c.conflictWith : []
  if (!c.conflictWith.includes(point.id)) c.conflictWith.push(point.id)
  // R-P2-09：整卡 supersededBy 只在「全卡实质断言 stale」时写；否则只 partialStaleBy。
  const _gate = cardSupersedeGate(c, point, { mode: 'auto', now: Date.now() })
  if (_gate.allow) {
    c.prevSupersededBy = c.supersededBy ?? null
    c.supersededBy = Number(point.id)
    c.supersededAt = Date.now()
    markAssertionsStale(c, _gate.staleAids, { at: c.supersededAt, newId: Number(point.id), validUntil: c.validUntil })
  } else if (_gate.partial) {
    c.partialStaleBy = Number(point.id)
    c.needsReview = c.needsReview || { at: Date.now(), fromId: Number(point.id), reason: 'partial-stale', via: 'conflict', why: _gate.reason }
  }
  return c
}

/**
 * 连边：按正文相似度挑前四条（同类型的加 0.08）。
 * 权重 = min(0.36, 0.06 + 0.30 × 相似度)；边分三种：related / same_entity / temporal。
 * 有共同实体且相似度 ≥ 0.25 升为 same_entity；再有两天内的时差就是 temporal。
 * 边的 a/b 按数组下标排序后取 id，且同一对只留一条——这些细节原版踩过坑（下标当 id 会出坏边）。
 */
/** 时间字段统一成毫秒：数字原样（秒级补成毫秒），字符串按年月日解析，读不出就 0。 */
function _msOf(v) {
  if (v == null || v === '') return 0
  if (typeof v === 'number') return v > 1e11 ? v : v * 1000
  const str = String(v).trim()
  const m = str.match(/^(\d{4})[-/年]?(\d{1,2})?[-/月]?(\d{1,2})?/)
  if (m) {
    const y = Number(m[1]); const mo = Number(m[2] || 1); const d = Number(m[3] || 1)
    if (y > 1900 && y < 2200) return Date.UTC(y, mo - 1, d)
  }
  const n = Number(str)
  if (Number.isFinite(n) && n > 0) return n > 1e11 ? n : n * 1000
  return 0
}
const HUB_ID = 119
export function linkEdges(point, points, edges = [], simFn = sim) {
  const newIdx = points.length
  const all = [...points, point]
  const isHub = point.id === HUB_ID
  const scored = []
  // 2026-12-31（T-P2-01 写 p95）：50k 写路径里每张旧卡都调一次 sim(point.text, p.text)，
  // 等于把新卡正文反复切 5 万遍。这里切成一次复用 A 集合，hit/min(|A|,|B|) 与 sim 完全同值；
  // 传了自定义 simFn 的调用方仍走原函数，不动语义。
  let _newBig = null
  if (simFn === sim) _newBig = bigrams(point.text)
  const _simWith = (text) => {
    if (!_newBig) return simFn(point.text, text || '')
    const B = bigrams(text || '')
    if (!_newBig.size || !B.size) return 0
    let hit = 0
    for (const g of _newBig) if (B.has(g)) hit++
    return hit / Math.min(_newBig.size, B.size)
  }
  all.forEach((p, i) => {
    if (i === newIdx) return
    if (p.id === HUB_ID) return
    if (isHub && p.era === 'dsh') return
    let s = _simWith(p.text || '')
    if (p.kind === point.kind) s += 0.08
    scored.push([s, i])
  })
  // 相似度打平时按数组下标倒序——原版 sort(reverse=True) 排的是 (相似度, 下标) 元组
  scored.sort((a, b) => (b[0] - a[0]) || (b[1] - a[1]))

  let picked = scored.slice(0, 4).filter(([s]) => s > 0).map(([, i]) => i)
  if (!picked.length) {
    picked = all
      .map((p, i) => i)
      .filter((i) => i !== newIdx && all[i].id !== HUB_ID)
      .sort((i, j) => ((all[i].x - point.x) ** 2 + (all[i].y - point.y) ** 2 + (all[i].z - point.z) ** 2)
        - ((all[j].x - point.x) ** 2 + (all[j].y - point.y) ** 2 + (all[j].z - point.z) ** 2))
      .slice(0, 4)
  }

  const added = []
  const out = []
  // 2026-11-21：查重只看 a/b，可库里还有另一套写法的边（from/to）——
  // 同一对会被写第二遍。实测：已有一条 from 一 to 二，再连第二号，又写出一条 a 一 b 二。
  // 先把两套写法都收进一张「已有配对」的表，再按对去重。
  const _pair = new Set()
  for (const e of (edges || [])) {
    // 端点取法收在 edges.js（这段判断原来在四个文件里各一份）
    const en = edgeEnds(e)
    if (en) _pair.add(Math.min(en.a, en.b) + '-' + Math.max(en.a, en.b))
  }
  for (const [s, i] of scored) {
    if (!picked.includes(i)) continue
    const aIdx = Math.min(newIdx, i)
    const bIdx = Math.max(newIdx, i)
    const a = all[aIdx].id
    const b = all[bIdx].id
    // 2026-12-26：反向端点漏判（#1021–#1036 重复）——_pair 按 min-max 归一，
    // 这里也必须归一，否则 a>b 时拼出反序键，查不到已有边，会再写一条反向边。
    if (_pair.has(Math.min(a, b) + '-' + Math.max(a, b))) continue
    const w = Math.round(Math.min(0.36, 0.06 + 0.30 * Math.max(0, s)) * 1000) / 1000
    const other = all[i]
    const shared = (point.entities || []).some((x) => (other.entities || []).includes(x))
    let etype = 'related'
    if (shared && s >= 0.25) etype = 'same_entity'
    // 2026-12-04 审计：born 在库里可能是字符串（"2022-05-12"）——Number() 得 NaN，
    // gap 变 NaN，`gap < 两天` 永远假，temporal 这类边一次都长不出来。先统一成毫秒。
    const gap = Math.abs(_msOf(point.born) - _msOf(other.born))
    if (shared && gap < 86400000 * 2) etype = 'temporal'
    out.push({ a, b, w, type: etype })
    added.push([other.id, w])
  }
  return { edges: out, added }
}

/** 找同标题同正文的旧条目。fixDedupe 打开时，写入端应该合并而不是新增。 */
export function findDuplicate(point, points = []) {
  const nt = String(point.title || '').trim()
  const nx = String(point.text || '').trim()
  for (const p of points) {
    if (p.dead) continue
    if (String(p.title || '').trim() !== nt) continue
    const px = String(p.text || '').trim()
    if (px === nx) return { p, exact: true, ratio: 1 }
    const shorter = px.length <= nx.length ? px : nx
    const longer = px.length <= nx.length ? nx : px
    if (shorter.length >= 6 && longer.includes(shorter) && shorter.length / longer.length >= 0.8) {
      return { p, exact: false, ratio: shorter.length / longer.length }
    }
  }
  return null
}

/** 合并：不新增条目。T-P2-05：合并不是“被想起”，不涨 recallCount，只记 mergeCount。 */
export function mergeInto(oldPoint, point, now = Date.now()) {
  return {
    ...oldPoint,
    lastSeen: now,
    mergeCount: (Number(oldPoint.mergeCount) || 0) + 1,
    lastMergedAt: now,
    imp: Math.min(1, Math.max(Number(oldPoint.imp) || 0, Number(point.imp) || 0)),
    arousal: Math.max(Number(oldPoint.arousal) || 0, Number(point.arousal) || 0),
  }
}

/**
 * 同一个 factKey 来了新值：把还活着的旧版本标失效，但不删。
 * 2026-12-03：原来 validUntil 永远写 null，全库 0 条——机制在、没人拉闸。
 * 现在写入时自动拉：旧条留档（查「以前是啥」还翻得到），检索默认不给。
 * 返回被改动的旧条，调用方负责写回。
 */
export function supersedeByFactKey(points, np, nowMs = Date.now()) {
  const key = String((np && np.factKey) || '').trim()
  if (!key) return []
  const out = []
  for (const p of points) {
    if (!p || p === np || p.dead) continue
    if (p.validUntil) continue
    if (String(p.factKey || '').trim() !== key) continue
    // R-P2-09：同 factKey 也只 stale 同键对应断言；多句卡未全旧 → 不整卡盖。
    const gate = cardSupersedeGate(p, np, { mode: 'factKey', now: nowMs })
    if (!gate.allow) {
      if (gate.partial) {
        p.partialStaleBy = np.id
        p.needsReview = p.needsReview || { at: nowMs, fromId: Number(np.id), reason: 'partial-stale', via: 'factKey', why: gate.reason }
      }
      continue
    }
    // 旧卡什么时候不再为真：优先用新卡的「事在时间」（validFrom/born），
    // 未来的时间或拿不到时退回 now——旧卡的 validUntil 不能晚于现在（还没发生的事不能算已失效）。
    const _nf = Number(np && (np.validFrom != null ? np.validFrom : np.born)) || 0
    const _until = _nf > 0 && _nf <= nowMs ? _nf : nowMs
    p.validUntil = _until
    p.prevSupersededBy = p.supersededBy ?? null
    // 同时记下「被谁盖过」：检索那边靠 supersededBy 出那句提示，
    // 只标 validUntil 的话，搜到旧条看不出它已经不作数了（2026-12-03）。
    p.supersededBy = np.id
    markAssertionsStale(p, gate.staleAids, { at: nowMs, newId: Number(np.id), validUntil: _until, why: 'factKey ' + key })
    out.push(p)
  }
  return out
}
