/**
 * 情绪运行时
 * ==========
 *
 * emotion.js 是「怎么算」，这里是「怎么活」：
 *   readHeart  —— 读心跳（能量、疲惫、情绪 mix）
 *   writeHeart —— 写回去
 *   tickHeart  —— 按时间结算：回能量、退疲惫
 *   applyMood  —— 把新情绪叠进 mix，算主调、PAD、一句话
 *   defaultMood—— 兜底，缺字段就补默认值
 *   judgeEmotion — 一句话判成情绪（用 cheapAppraise 的兜底规则）
 *
 * 注意：老的「六状态」接口全留着（MOODS / MOOD_LABEL / EMO_TO_MOOD），
 * 球上那五个器官还认 mood，别把老的拆了。
 */
import { writeJsonAtomic } from './json-file.js'
import { HEART_FILE } from './paths.js'
import { audit } from './log.js'
// 2026-12-28：每海心跳。路径/读/写/当前海解析都在 fusion-heart.js；这里只用它的写镜像和解析。
// 顺手转出去，index 以后接的时候在原 mood.js 的导入行加名字就能拿到。
import { activeSeaFor, mirrorHeartToSea, readSeaHeart, writeSeaHeart } from './fusion-heart.js'
import { isSafeSeaName, resolveRoot } from './fusion-root.js'
export { activeSeaFor, mirrorHeartToSea }
// 2026-12-04 审计：EMOTIONS / emptyState / tierOf 三个从头到尾没被用到，删掉。
import {
  feel, decayMix, dominant, padOf, octantOf,
  say, pairOf, describe, CALIBRATION,
} from '../assets/emotion.js'
import { appraise } from './appraise.js'
// 2026-11-24 夜：整句话只从这一张表出（以前 describe/say 会拼出「挺急得不行」）
import { sentenceOf } from './moodword.js'
import { project as projectDims } from './emotion-lexicon.js'

/** 没情绪时的「这会儿」底色：平静，不是 dazed 基线。 */
const CALM_PAD = { v: 0.35, a: 0.10, d: 0.20 }

/**
 * 2026-12-26：内观八维条也跟当前情绪走；空 mix 画平静，不再永远画基线「发空」。
 */
export function currentDimsOf(h) {
  const mix = (h && h.mix && typeof h.mix === 'object') ? h.mix : {}
  const active = Object.entries(mix).filter(([, v]) => Number(v) > 0.02)
  if (!active.length) return projectDims(CALM_PAD)
  const pad = (h && h.pad && typeof h.pad === 'object')
    ? h.pad
    : padOf({ mix, grudge: Number(h && h.grudge) || 0, at: Date.now() })
  return projectDims(pad)
}

/** 没文件 / 坏文件时的心跳缺省值（与旧 catch 路同一套键）。 */
function defaultHeart() {
  // 2026-11-20：这条兜底路的字段比正路少一截（念头、摄入、八维、被勾住、阻尼、挂念都没给）——
  // 正是上面 47 行那句「白名单这毛病栽过两次」说的同一个坑。补齐成同一套键。
  return {
    energy: 1, fatigue: 0, updated: Date.now(),
    lastThought: null, thoughts: [], intake: null, lastAdd: 0,
    mix: {}, mixAt: 0, grudge: 0,
    mood: 'calm', moodStrength: 0.3, moodSince: 0,
    moodText: '', moodPair: '',
    dims: null, dimsAt: 0, beingDrawn: null, damp: null, dampText: '',
    absence: null, pad: null, octant: '',
  }
}

function normalizeHeart(j) {
  return {
    energy: Number.isFinite(j.energy) ? Math.max(0, Math.min(1, j.energy)) : 1,
    fatigue: Number.isFinite(j.fatigue) ? Math.max(0, Math.min(1, j.fatigue)) : 0,
    updated: Number(j.updated) || Date.now(),
    lastThought: j.lastThought && j.lastThought.title ? j.lastThought : null,
    thoughts: Array.isArray(j.thoughts) ? j.thoughts.slice(0, 30) : [],
    intake: (j.intake && typeof j.intake === 'object') ? j.intake : null,
    lastAdd: Number(j.lastAdd) || 0,

    // 情绪这五样之前被这里丢掉了 —— 于是每次推情绪都从空开始叠，
    // 上一条的情绪永远留不住，heart 文件里写了也读不回来。
    mix: (j.mix && typeof j.mix === 'object' && !Array.isArray(j.mix)) ? j.mix : {},
    mixAt: Number(j.mixAt) || 0,
    grudge: Number(j.grudge) || 0,
    mood: typeof j.mood === 'string' ? j.mood : 'calm',
    moodStrength: Number(j.moodStrength) || 0.3,
    moodSince: Number(j.moodSince) || 0,
    moodText: typeof j.moodText === 'string' ? j.moodText : '',
    moodPair: typeof j.moodPair === 'string' ? j.moodPair : '',
    // 自心模式的三样：八维快照、"被勾住"的线索、记录时间。
    // 白名单这毛病栽过两次了——以后新增字段记得在这儿补一行。
    dims: (j.dims && typeof j.dims === 'object' && !Array.isArray(j.dims)) ? j.dims : null,
    dimsAt: Number(j.dimsAt) || 0,
    beingDrawn: (j.beingDrawn && typeof j.beingDrawn === 'object') ? j.beingDrawn : null,
    damp: Number.isFinite(j.damp) ? j.damp : null,
    dampText: typeof j.dampText === 'string' ? j.dampText : '',
    absence: (j.absence && typeof j.absence === 'object') ? j.absence : null,
    pad: (j.pad && typeof j.pad === 'object') ? j.pad : null,
    octant: typeof j.octant === 'string' ? j.octant : '',
  }
}

/** 心跳文件用哪个根：显式 root > opts.env.CONSCIOUSNESS_HOME > 活动新根（与 fusion-heart 同口径）。 */
function heartRootFor(o) {
  try {
    if (o && o.root != null && o.root !== '') return String(o.root)
    const env = (o && o.env && typeof o.env === 'object') ? o.env : process.env
    const ch = String((env && env.CONSCIOUSNESS_HOME) || '').trim()
    if (ch) return ch
    return resolveRoot(env)
  } catch {
    return ''
  }
}

/**
 * 解析心跳用的是哪个海。
 *   readHeart(sea, opts) / readHeart({ sea, root, sid, env, seaForSession })
 * 不给 sea 且没给会话上下文（sid/env 里的海标记）→ main，保持旧行为。
 * 给了 sid / env 海标记 → 走 fusion-heart.activeSeaFor（显式 > env > 窗口绑定）。
 * 非法海名返回 { invalid:true }，调用方降级，不抛。
 */
function heartContext(sea, opts) {
  let o = (opts && typeof opts === 'object') ? opts : (typeof opts === 'string' && opts ? { root: opts } : {})
  let s = sea
  if (s && typeof s === 'object') { o = s; s = o.sea }
  if ((s == null || String(s).trim() === '') && o.sea != null) s = o.sea
  const explicit = s != null && String(s).trim() !== ''
  if (explicit) {
    const name = String(s).trim()
    if (!isSafeSeaName(name)) return { invalid: true, sea: name, root: null, opts: o }
    return { invalid: false, sea: name, root: heartRootFor(o), opts: o }
  }
  const hasCtx = o.sid != null || o.windowId != null || o.sessionId != null || o.seaForSession
    || (o.env && (o.env.C2_CURRENT_SEA || o.env.DSH_SEA || o.env.DSH_SESSION_ID || o.env.C2_SESSION_ID))
  if (!hasCtx) return { invalid: false, sea: 'main', root: heartRootFor(o), opts: o }
  let name = 'main'
  try {
    name = activeSeaFor({
      root: o.root,
      sid: o.sid || o.windowId || o.sessionId,
      env: o.env,
      seaForSession: o.seaForSession,
    }) || 'main'
  } catch { name = 'main' }
  return { invalid: false, sea: name, root: heartRootFor(o), opts: o }
}

/**
 * 心脏状态：能量、疲惫。没文件就新建一个满的。
 *
 * 2026-12-28 每海心跳：
 *   main → 全局 HEART_FILE（旧行为不变）
 *   非 main → <root>/seas/<sea>/heart.json；文件没有就是白板缺省，绝不回退去读 main 的全局心跳。
 * sea 可传字符串，也可直接传 { sea, root, sid, env, seaForSession }；旧调用 readHeart() 照旧读全局。
 */
export function readHeart(sea, opts) {
  try {
    const c = heartContext(sea, opts)
    if (c.invalid) return defaultHeart()
    const j = readSeaHeart(c.root, c.sea)
    if (!j || typeof j !== 'object' || Array.isArray(j)) return defaultHeart()
    return normalizeHeart(j)
  } catch {
    return defaultHeart()
  }
}

/* ---------- 情绪状态机 ----------
 * 她有自己的心情，不是一个回合一个回合重新算的。
 * 六个状态，会变、会衰减、会抵抗。
 * 风险文档：「情绪状态机数值溢出；会话休眠后台持续衰减」→ 数值截断 + 闲置冻结。
 */
export const MOODS = ['calm', 'happy', 'low', 'irritated', 'tired', 'holding']

export const MOOD_LABEL = {
  calm: '平静',
  happy: '高兴',
  low: '低落',
  irritated: '烦躁',
  tired: '累',
  holding: '绷着',
}

/**
 * 31 种情绪 → 六个老状态。
 * 为什么要映射：球上那五个器官、心跳条、右栏的颜色都还认 mood。
 * 不破坏老接口，把新的叠上去。
 */
export const EMO_TO_MOOD = {
  fierce: 'irritated', angry: 'irritated', disdain: 'irritated', jealous: 'irritated', disgusted: 'irritated',
  hurt: 'low', sad: 'low', lonely: 'low', dejected: 'low', guilty: 'low',
  ashamed: 'low', numb: 'low', drained: 'low', bored: 'low',
  tired: 'tired',
  anxious: 'holding', nervous: 'holding', scared: 'holding', worried: 'holding', tense: 'holding',
  impatient: 'irritated', restless: 'irritated',
  joy: 'happy', happy: 'happy', moved: 'happy', eager: 'happy', curious: 'happy',
  proud: 'happy', shy: 'happy', soft: 'happy', tender: 'happy', calm: 'calm', fond: 'happy',
  // 2026-12-26：51 个情绪键里有 19 个以前没映射，全落到 calm——
  // 于是「侥幸/上头/憋着」时 mix 有值、mood 却是 calm，页面和注入各说各话。
  irritated: 'irritated', sour: 'irritated', queasy: 'irritated', defy: 'irritated',
  jittery: 'holding', pent: 'holding', dread: 'holding', awkward: 'holding',
  stuffed: 'low', tastebad: 'low', hollow: 'low', sore: 'low', stung: 'low', resigned: 'low', bittersweet: 'low',
  heady: 'happy', pumped: 'happy', light: 'happy', lucky: 'happy', concede: 'calm',
}

/** 情绪键的效价，给 applyMood 的怨气累积用（appraise 不再带 11 维）。 */
const GRUDGE_VALENCE = {
  angry: -0.6, irritated: -0.4, impatient: -0.35, dejected: -0.5, sad: -0.5,
  drained: -0.45, anxious: -0.4, scared: -0.5, hurt: -0.55, stung: -0.55,
  curious: 0.1, tender: 0.35, moved: 0.4, joy: 0.6, happy: 0.5,
}

/** 情绪判断：appraise 四路合议 + 口语覆盖层。
 *  2026-12-26：live 原来用 cheapAppraise，300 条真人金标只有 18.3% 细档 / 41% 粗档；
 *  仓库里已有 appraise（68.7% / 84%），却一直没接进 live。现在以 appraise 为主，
 *  口语规则只补它漏掉的常见说法（太开心/不开心/资金断裂/这很重要/有件事告诉你/谢谢…）。 */
export function judgeEmotion(text, hour) {
  text = sanitizeDeath(text)
  const s = String(text || '')
  const h = Number.isFinite(hour) ? hour : new Date().getHours()

  // appraise：字面/结构/事由/基线四路合议；纯本地、不调模型
  const ap = appraise({ text: s })

  // 纯天气句不点燃（2026-11-08 实测：「今天天气不错」被判高兴 48%，等于一句闲聊翻了方向）。
  // 验收表第二组要求：闲聊不该大动，最多挪一点。
  if (/天气(不错|挺好|真好|可以)/.test(s) && s.length < 12) {
    return { mood: 'calm', emoKey: 'flat', intensity: 0.08, confidence: 0.5, dims: {} }
  }

  // 口语覆盖层。
  // 词表是按书面语建的，人嘴里说的话不在表里——
  // 实测：气死我了 / 想哭 / 吓死我了 / 真开心 / 火大 / 委屈 / 憋屈 / 崩溃
  // 全被判成 calm 0，等于她听不见这些话。这层专治这个。
  const COLLOQUIAL = [
    // 2026-12-26：红圈里的情绪不会变——线上连续 20 多条全判 calm 0，实测漏了这些常用说法。
    // 顺序：先否定/坏事，再正面词，别让「不开心」被「开心」吃掉。
    [/资金(?:链)?断|没钱了|缺钱|周转不开|断粮|揭不开锅|交不起/, 'anxious', 0.58],
    [/(?:不|没|不太|不怎么|一点不|一点也不)(?:开心|高兴|快乐)|开心不起|开心不来|高兴不起|乐不起/, 'sad', 0.5],
    [/(?:太|真|好|很|特别|超级|挺|蛮)?(?:开心|高兴|快乐)(?:了|啊|呀|！|!|，|,|$)/, 'joy', 0.6],
    [/这很重要|很重要|要紧|成败|最后机会|必须拿到|怕不投|会投吗|投吗|紧张|忐忑/, 'tense', 0.35],
    [/有件事(?:我)?(?:要|想)?(?:告诉你|跟你说|和你说)|跟你说个事|告诉你件事/, 'curious', 0.35],
    [/不够震撼|不够牛|不够好|不够满意|还差点|差口气/, 'dejected', 0.35],
    [/谢谢|多谢|辛苦了|麻烦你了|感谢/, 'moved', 0.3],
    [/气死|气炸|火大|来气|冒火|气得/, 'angry', 0.65],
    [/想哭|要哭|哭出来|鼻子酸|眼睛涩/, 'sad', 0.55],
    [/吓死|吓人|发毛|后怕|心惊/, 'scared', 0.6],
    [/真开心|好开心|高兴坏|乐死|太爽|舒服死/, 'joy', 0.65],
    // 「我不想干了」「不干了」是最常见的撑不住，不是平静。
    // 2026-11-08 实测：这句判 calm 0，注入里「他不好受，别讲道理」整块消失，
    // 她于是拿"哪个环节最难受"去追细节——不是她不会安慰，是系统没告诉她该安慰。
    [/不想干了?|不想弄了?|干不下去|做不下去|不想做|撂挑子|说撂就撂|收摊不干/, 'dejected', 0.58],
    [/顶不住|扛不住|撑不住(?:了)?|快崩溃了|眼泪快下来/, 'dejected', 0.6],
    // 2026-12-26：口语层只留高精度显式覆盖，不再用裸「委屈/崩溃/烦死/每次都…」盖掉 appraise。
    // 子代理在 600 句上验过：口语规则通吃反而让真人粗档 84.3→83.7；窄覆盖才是净增益。
  ]
  for (const [re, k, v] of COLLOQUIAL) {
    if (!re.test(s)) continue
    return {
      mood: EMO_TO_MOOD[k] || 'calm',
      emoKey: k,
      intensity: v,
      confidence: 0.6,
      dims: { conduciveness: GRUDGE_VALENCE[k] ?? 0 },
    }
  }

  // appraise 桶 → 53 词 mix 键 + 六状态；强度按「桶的份量 × appraise 强度」压一档。
  // 关键：urge/curious/declared 是行为/提问/自陈，不是情绪——默认不点燃；
  // 否则 300 句真人金标里 108 句 curious + 71 句 urge 会让一半工作话都着火。
  const APPRAISE_MAP = {
    angry: ['angry', 0.55, 0.45],
    displeased: ['irritated', 0.35, 0.50],
    low: ['dejected', 0.30, 0.40],
    collapse: ['drained', 0.50, 0.45],
    dejected: ['sad', 0.30, 0.35],
    anxious: ['anxious', 0.35, 0.50],
    tender: ['tender', 0.25, 0.40],
    happy: ['happy', 0.35, 0.50],
  }
  let key = 'calm'
  let intensity = 0
  let confidence = Number(ap.confidence) || 0.5
  const raw = Number(ap.intensity) || 0.5
  if (APPRAISE_MAP[ap.bucket]) {
    const [k, lo, span] = APPRAISE_MAP[ap.bucket]
    key = k
    intensity = Math.round(Math.max(lo, Math.min(0.9, lo + span * raw)) * 100) / 100
  } else if (ap.bucket === 'urge') {
    // 只有真急迫才点「急」；普通派活（给我套提示词/继续改）不点燃。
    if (/快点|赶紧|马上|别拖|急死|等半天|还有多久|立刻/.test(s)) {
      key = 'impatient'
      intensity = 0.35
    } else {
      key = 'urge'      // 保留行为桶给人/共情看；强度 0，不写 mix
      intensity = 0
    }
  } else if (ap.bucket === 'curious') {
    // 提问不是情绪：保留 curious 桶，强度 0；只有显式「有件事告诉你」等口语才点燃。
    key = 'curious'
    intensity = 0
  } else if (ap.bucket === 'declared') {
    // 自陈只出桶，不写 mix；别拿宽泛「我觉得…」把她点着。
    key = 'declared'
    intensity = 0
  }

  // 短句 + 深夜 + 没标点 = 绷着。这条是经验，但不能乱套。
  // 「重启了」「继续」「好了」是操作陈述，不是情绪。判成绷着就假了。
  // 2026-12-27：以前只锚开头，像「哦对咱们的意识海属于开源吗」「可以 先做我看看」
  // 「重启了 你继续」这种整句都被当成操作陈述吞成 calm。必须整句就是短操作/应答才算；
  // 带后续内容的交给下面正常判，避免错过问句/派活。
  const OPERATIONAL = /^(?:重启|继续|好了|可以|行|嗯|哦|对|是|ok|OK|收到|明白|知道|完成|done|开始|停了|试试|测一下)(?:了|吧|啊|呀|哈|啦|好)?[。.!！~]*$/i
  // 两个字的应答：「没有」「是」「不是」「对」——这是回答，不是情绪。
  // 之前它们被「短句+深夜=绷着」那条规则吃进去，一路堆到 98%。
  const SHORT_ACK = /^(有|没有|是|不是|对|不对|好|不好|行|不行|嗯|哦|啊|哈|可以|不可以|知道了|收到|明白|懂|没有啊|也就|还行)$/
  const isOperational = OPERATIONAL.test(s.trim()) || SHORT_ACK.test(s.trim())
  if (isOperational) {
    // 操作陈述：不带情绪。「重启了」就是重启了，不该被读成「有点满足」。
    return { mood: 'calm', emoKey: 'calm', intensity: 0, confidence: 0.9, dims: {} }
  }
  if (s.length > 0 && s.length < 8 && h >= 1 && h <= 4 && !/[！!]/.test(s)) {
    if (key === 'calm' && ap.bucket === 'calm') { key = 'tense'; intensity = 0.42 }   // 只在 appraise 也判 calm 时兜底
  }

  // 省略号多 = 犹豫
  const ell = (s.match(/……|\.\.\./g) || []).length
  if (ell >= 2) intensity = Math.min(1, intensity + 0.15)

  return {
    mood: intensity > 0 ? (EMO_TO_MOOD[key] || 'calm') : 'calm',
    emoKey: key,
    intensity,
    confidence,
    dims: { conduciveness: GRUDGE_VALENCE[key] ?? 0 },
  }
}

export const MOOD_TONE = {
  calm: 0, happy: 0.6, low: -0.7,
  irritated: -0.5, tired: -0.4, holding: -0.3,
}

/**
 * 2026-12-26：mood/moodStrength/pad/octant/moodText/moodPair 全从当前 mix 派生。
 * 任何改过 mix 的地方（applyMood 的 0 强度分支、tickHeart 的时间衰减）都必须过这里；
 * 否则会出现「mix 已空、mood 还是 low」「mix 换了主调、pad 还是旧的」。
 */
function syncMoodFromMix(h, now = Date.now()) {
  if (!h || typeof h !== 'object') return h
  const mix = (h.mix && typeof h.mix === 'object' && !Array.isArray(h.mix)) ? h.mix : {}
  const st = { mix, grudge: Number(h.grudge) || 0, at: Number(h.mixAt) || now }
  const active = Object.keys(mix).filter((k) => Number(mix[k]) > 0.02)
  if (active.length) {
    const dom = dominant(st)
    h.mood = EMO_TO_MOOD[dom.key] || 'calm'
    h.moodStrength = Math.max(0.05, Math.min(1, Number(dom.strength) || 0.05))
    if (!h.moodSince) h.moodSince = now
    h.pad = padOf(st)
    h.octant = octantOf(h.pad)
    try {
      h.moodText = describe(st) || sentenceOf(dom.key)
      const p2 = pairOf(st)
      h.moodPair = p2 ? p2.label : ''
    } catch {
      h.moodText = sentenceOf(dom.key)
      h.moodPair = ''
    }
  } else {
    h.mood = 'calm'
    h.moodStrength = 0.3
    h.moodText = '没什么起伏'
    h.moodPair = ''
    h.pad = null
    h.octant = ''
    h.moodSince = now
  }
  return h
}

/**
 * 推进情绪。她的心情不会因为你一句话就变，要走几个回合。
 *
 * 旧版是「六状态机」：一次只能是一种，强的一方吃掉弱的一方。
 * 新版是 mix：31 种并行，各自半衰，相克互吃，相近互喂。
 * h.mood 还留着（球上五个器官认它），由 mix 里最强的那条映射回来。
 */
export function applyMood(h, judged) {
  if (!judged) return h

  // 1) 先让旧的退一退（按时间）
  const _at0 = Number(h.mixAt) || Date.now()   // 先记住原来的时间，decayMix 会把它刷成现在
  const st = { mix: h.mix || {}, grudge: Number(h.grudge) || 0, at: _at0 }
  decayMix(st, Date.now())

  // 怨气也得随时间自己消。
  // 今晚实测：只攒不消，攒到 94% 就永远挂着——那不像人，像记账本。
  // 半衰期十二个钟头：隔一夜，气消一半；没人哄也能过去。
  try {
    const _gone = Math.max(0, Date.now() - _at0)
    if (_gone > 60000 && st.grudge > 0) {
      st.grudge = st.grudge * Math.exp(-_gone / (12 * 3600 * 1000))
      // 强度为 0 的时候下面会提前 return，所以这里先写回心脏，
      // 不然算出来的衰减白算。
      h.grudge = st.grudge
      h.mixAt = st.at
    }
  } catch {}

  // 2) 再把新的叠上去
  const key = judged.emoKey || 'calm'
  const inten = Math.max(0, Math.min(1, judged.intensity || 0))
  // 强度 0 = 中性陈述，不产生任何情绪。
  // 2026-11-20：但上面「按时间退一退」已经算过了——原来这里直接 return，退掉的那份被丢掉，
  // 结果一句话就能把衰减抹掉（h.mix 还是旧的）。所以先把它写回，再走。
  if (inten <= 0.001) {
    h.mix = st.mix
    h.mixAt = st.at
    h.grudge = st.grudge
    return syncMoodFromMix(h, Date.now())
  }
  // 她的情绪有惯性：刚被带起来的时候，新的一下打不了满分
  const inertia = 0.55 + 0.45 * (1 - (Number(h.moodStrength) || 0.3))
  feel(st, key, inten * inertia, { now: Date.now() })

  /* 怨气累积
   * 原来这里只看 judged.grudge —— 那是模型判定时才有的字段。
   * 而兜底的 cheapAppraise 从来不返回它，所以 grudge 永远是 0，
   * CALIBRATION 里 grudgeUp / grudgeDown 两条常数白写。
   *
   * 现在从效价推：负性事件攒，正性事件消，强度越大动得越多。
   * 不对称是故意的：攒起来容易，消下去要靠好事。
   */
  // 只有「记仇型」的情绪攒怨气。累了、麻木了不算——那是状态，不是过节。
  const GRUDGE_KINDS = new Set(['angry', 'hurt', 'stung', 'sour', 'jealous', 'disdain', 'fierce'])
  const val = Number(judged && judged.dims && judged.dims.conduciveness)
  if (Number.isFinite(val) && inten > 0.15) {
    // 骂活、纠错、催进度，不算结仇。
    // 只有骂人（废物/滚/傻…）、或者真把他伤到了，才往怨气里记。
    const _said = String((judged && judged.text) || '')
    const _personal = /废物|垃圾|滚|傻|没救|蠢|闭嘴|去死|丢人|你就这|你他妈就是/.test(_said)
    if (GRUDGE_KINDS.has(key) && (_personal || key === 'hurt')) {
      st.grudge = Math.min(1, st.grudge + CALIBRATION.grudgeUp * inten)
    } else if (val > 0.2) {
      // 好事消怨气：不用挑种类，只要它是好事
      st.grudge = Math.max(0, st.grudge - CALIBRATION.grudgeDown * inten)
    }
  }

  h.mix = st.mix
  h.grudge = st.grudge
  h.mixAt = st.at

  // 3) 映射回六状态（给老接口用）
  const dom = dominant(st)
  h.mood = EMO_TO_MOOD[dom.key] || 'calm'
  h.moodStrength = Math.max(0.05, Math.min(1, dom.strength))
  if (!h.moodSince) h.moodSince = Date.now()

  // 4) 顺带把 PAD 也存下来，界面上能画
  const pad = padOf(st)
  h.pad = pad
  h.octant = octantOf(pad)

  // 5) 一句人话。「又气又舍不得」比「angry 0.6」有用得多。
  try {
    h.moodText = describe(st)
    const p2 = pairOf(st)
    h.moodPair = p2 ? p2.label : ''
  } catch {
    h.moodText = MOOD_LABEL[h.mood] || '平静'
  }

  return h
}

/** 按过了多少时间结算：能量慢慢回来，太累的时候疲惫也慢慢退 */
export function defaultMood(h) {
  if (!h) return h
  if (!h.mood || !MOODS.includes(h.mood)) h.mood = 'calm'
  if (!Number.isFinite(h.moodStrength)) h.moodStrength = 0.3
  if (!h.moodSince) h.moodSince = Date.now()
  // 51 种情绪的容器
  if (!h.mix || typeof h.mix !== 'object') h.mix = {}
  if (!Number.isFinite(h.mixAt)) h.mixAt = Date.now()
  if (!Number.isFinite(h.grudge)) h.grudge = 0
  // 一句人话（没被推过也有）
  // 2026-11-24 夜：改走 moodword 那张整句表。以前走 describe()，它会拼出
  // 「挺急得不行」这种加程度的碎片，跟注入里那句话对不上。
  if (!h.moodText) {
    try {
      const _dom = dominant({ mix: h.mix, grudge: h.grudge, at: h.mixAt })
      h.moodText = _dom && _dom.key ? sentenceOf(_dom.key) : (MOOD_LABEL[h.mood] || '平静')
    } catch {
      h.moodText = MOOD_LABEL[h.mood] || '平静'
    }
  }
  return h
}

export function tickHeart(h, idleSec) {
  const now = Date.now()
  const mins = Math.max(0, (now - (h.updated || now)) / 60000)
  // 2026-12-26：情绪必须按真实时间退，不能靠「有空算一次」。
  // 页面每 6 秒轮询 /consciousness/heart 会把 updated 刷成现在，旧逻辑下
  // mix 永远不衰、moodStrength 每轮只退 0.00006 → 情绪能卡一整天。
  try {
    const st = {
      mix: (h.mix && typeof h.mix === 'object' && !Array.isArray(h.mix)) ? { ...h.mix } : {},
      grudge: Number(h.grudge) || 0,
      at: Number(h.mixAt) || Number(h.updated) || now,
    }
    if (st.at > now) st.at = now
    decayMix(st, now)
    h.mix = st.mix
    h.grudge = st.grudge
    h.mixAt = st.at
    syncMoodFromMix(h, now)
  } catch {}
  if (mins <= 0) {
    h.updated = now
    return h
  }
  // 闲着回得快，有人在动就回得慢——像真的在休息
  let pace = 1
  if (Number.isFinite(idleSec)) {
    if (idleSec > 300) pace = 1.7        // 五分钟没人：躺着回
    else if (idleSec > 30) pace = 1.0    // 刚离开
    else pace = 0.35                     // 正在被看着：先不动
  }
  // 原来 rec 0.0004 / burn 0.00055：净支出，写十几条记忆就永久 0 电，
  // 再也回不来——她从此一直"累瘫"，检索永久缩水。
  // 2026-11-08 实测到 energy = -0.00001，才发现的。
  const rec = mins * 0.0024 * pace               // 闲着五小时能睡满
  const burn = mins * 0.0004                     // 活着就在耗
  // 2026-12-04 审计：这两个数原来是直接 `h.energy + rec`——传进来的心脏对象要是缺字段
  // （老文件、手写的、被别的模块拼出来的），加法立刻变 NaN，然后整条心跳永远死掉。
  // readHeart 会补，但 tickHeart 不只被 readHeart 的产物调用。
  const _e0 = Number.isFinite(h.energy) ? h.energy : 1
  const _f0 = Number.isFinite(h.fatigue) ? h.fatigue : 0
  h.energy = Math.max(0, Math.min(1, _e0 + rec - burn))
  // 能量低的时候疲惫涨得慢，恢复了才退
  if (h.energy < 0.35) h.fatigue = Math.min(1, _f0 + mins * 0.0008)
  else h.fatigue = Math.max(0, _f0 - mins * 0.0005)
  h.updated = now
  return h
}

/**
 * 写心跳。返回 undefined、写不进去也不抛（旧契约不变）。
 *
 * 两种口径：
 *   1) 显式给了 sea：写端也按海走——main 只写全局 HEART_FILE；非 main 只写
 *      <root>/seas/<sea>/heart.json，不再碰全局。注入层（inject.js）一律传显式 sea，
 *      所以非 main 的注入不再改 main 的心跳。
 *   2) 没给 sea（旧调用 writeHeart(h) / writeHeart(h, { root, sid, ... })）：保持旧行为——
 *      写全局 HEART_FILE，成功后镜像到 activeSeaFor 解析出的当前海（融合测试与旧调用靠这个口径）。
 *   非法显式海名不写、不抛，只记一条 audit。
 * opts 可选：{ root, sea, sid, env, seaForSession }。
 */
export function writeHeart(h, opts = {}) {
  const o = (opts && typeof opts === 'object') ? opts : (typeof opts === 'string' ? { sea: opts } : {})
  const explicitSea = o.sea != null && String(o.sea).trim() !== '' ? String(o.sea).trim() : ''
  if (explicitSea) {
    if (!isSafeSeaName(explicitSea)) {
      try { audit('heart-write-bad-sea', { sea: explicitSea }) } catch {}
      return
    }
    if (explicitSea === 'main') {
      try { writeJsonAtomic(HEART_FILE, h) } catch {}
      return
    }
    try { writeSeaHeart(heartRootFor(o), explicitSea, h) } catch {}
    return
  }

  let ok = false
  try {
    ok = writeJsonAtomic(HEART_FILE, h) === true
  } catch {
    /* 心脏状态写不进去不影响别的 */
  }
  // 只在主写入成功后镜像；失败由 mirrorHeartToSea 记 audit，绝不让镜像拖垮主写入。
  if (!ok) return
  try {
    const sea = activeSeaFor({
      root: o.root,
      sea: o.sea,
      sid: o.sid || o.windowId || o.sessionId,
      env: o.env,
      seaForSession: o.seaForSession,
    })
    if (!sea || sea === 'main') return
    // root 与实际解析时保持一致：显式 root 优先；其次 opts.env 里的 CONSCIOUSNESS_HOME；都不给就回默认根。
    const root = o.root != null && o.root !== ''
      ? o.root
      : (o.env && o.env.CONSCIOUSNESS_HOME ? o.env.CONSCIOUSNESS_HOME : undefined)
    mirrorHeartToSea(root, sea, h)
  } catch (e) {
    try { audit('heart-mirror-fail', { err: String((e && e.message) || e).slice(0, 160) }) } catch {}
  }
}

/**
 * 「死一段」「笑死」「累死」「死机」都不是死。
 * 实测：他剪视频说「死一段」，她被触发成"怕得要死 85%"。
 */
export function sanitizeDeath(text) {
  return String(text || '')
    .replace(/死一段|死一截|死机|笑死|累死|热死|忙死|困死|饿死|死磕|死线/g, '…')
}
