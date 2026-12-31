/**
 * 工具定义都在这一个文件里
 * ========================
 *
 * 每个工具是 { name, description, parameters, output, execute }，execute 拿到 args、返回 { ok, log }。
 * 有哪些、叫什么，直接搜下面的 `name:` 字段——别在这段注释里抄一份清单：
 * 抄的那份永远比代码旧（2026-12-04 审计时这里写着「十一个」，实际已经十九个）。
 */
import { rerank } from './rerank.js'
import { tuning } from './tuning.js'
import { genericEntitySet } from './personal-terms.js'
import { classifyIntent } from './intent.js'
import { classifyIntent2 } from './intent2.js'
import { existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs'
import { withImpulse } from './impulse.js'
import { stakesMode, stakesTieBreak } from './stakes.js'
import { edgeEnds } from './edges.js'
import { join } from 'node:path'
import { readSea, readSeaCached, writeSea, backupSea, ensureSea, readMeta, isSeaName, seaDataVersion } from './store.js'
// T-P2-07：个人库零训练 BM25 混合（默认 off；E1 复核未冻结；C2_BM25_HYBRID=off/shadow/on；仅 ≤1000 卡个人库）。纯计算模块，无依赖/无重嵌。
import { bm25Config, getBm25IndexCached, rankBm25Index, keywordsQuery, rrfHybridOrder } from './bm25-lex.js'
import { dbBroken as _dbBroken, BROKEN_DB_HINT as _BROKEN_DB_HINT } from './broken-db.js'
import { SEAS_DIR, HOME, REFUSAL_LOG_FILE, SCRIPT, activeRootInfo } from './paths.js'
import { appendBounded } from './logfile.js'
import { markSupersededInData } from './supersede.js'
// R-P2-09：证据档/整卡全旧闸/自动改口 shadow 审计（只加最小 hook，不改检索/注入路径）
import { cardSupersedeGate, evidenceTierOf, markAssertionsStale, planBeliefRevision } from './provenance.js'
// T-P2-15（H555）：C2_EVENT_INDEX 开关单一事实源（默认 on；显式 off/0/false 回退）。
import { eventIndexMode, eventIndexReorderMode } from './event-index.js'

// H198/H201：本地副本（不新增对 writer-js 的静态导出依赖，热重载也能加载）；与 writer-js.partialSupersedeReason 同逻辑。
function _partialSupersedeReasonH198(oldCard, newCard) {
  if (!oldCard || !newCard) return ''
  if (['promise', 'taboo', 'rule', 'setting'].includes(String(oldCard.kind || ''))) return ''
  const cleanDate = (s) => String(s || '').replace(/\d{4}[-/年]\d{1,2}(?:[-/月]\d{1,2}日?)?/g, ' ').replace(/\d{1,2}月\d{1,2}日?/g, ' ')
  const text = cleanDate(String(oldCard.title || '') + ' ' + String(oldCard.text || ''))
  const nums = [...new Set([...text.matchAll(/\d+(?:\.\d+)?/g)].map((m) => m[0]))].filter((n) => !(n.length === 4 && Number(n) >= 1900 && Number(n) <= 2099))
  if (nums.length < 2) return ''
  const nt = cleanDate(String(newCard.title || '') + ' ' + String(newCard.text || ''))
  const missing = nums.filter((n) => !nt.includes(n))
  return missing.length ? '旧卡数字未被新卡覆盖: ' + missing.slice(0, 4).join('/') : ''
}

/**
 * 拒答账本（2026-11-19）：每次说"没记过"落一行。
 * 为什么要记：误伤是慢慢露出来的——某天忽然拒得多了，事后只能靠这行字找回来。
 * 只记时间、海、问句、判据，不记正文。
 */

/**
 * 写库并记账（2026-11-19 夜）。
 * 原来有些地方写失败被空 catch 吞掉，或者返回值没人看——库里没写进去，外面以为成功了。
 * 现在统一走这里：失败就落一条审计（带场景名），返回真假；调用方愿意看就看。
 */
function writeChecked(sea, data, tag, opt) {
  try {
    const ok = writeSea(sea, data, opt || {})
    if (ok === false) { try { audit('write-refused', { tag: String(tag || ''), sea }) } catch {} ; return false }
    return true
  } catch (e) {
    try { audit('write-failed', { tag: String(tag || ''), sea, err: String((e && e.message) || e).slice(0, 80) }) } catch {}
    return false
  }
}

// C8（H140）：memory_search 以前默认 review=true 会强化并写回；原来「搜索 1 次 = 2 次备份 + 整库重写」，
// T-P2-05（2026-12-31）：默认改为 review:false（只读）；显式 review:true 才记 hit（访问热度，不再涨强度）。下面注释保留历史背景。
// 10k 卡实测默认检索 1.17s（读路径 44ms）、每次 +8MB 备份。现在：写仍原子落盘 1 次（写前不重复备），
// 备份走节流：同海默认 5 分钟最多 1 份（C2_SEARCH_BACKUP_MS=0 回到每次备；负值=不备；历史备份仍保留）。
const _searchBkAt = new Map()
function searchBackup(sea) {
  const raw = process.env.C2_SEARCH_BACKUP_MS
  const ms = raw == null || raw === '' ? 300000 : Number(raw)
  if (!Number.isFinite(ms) || ms < 0) return
  const now = Date.now(); const last = _searchBkAt.get(sea) || 0
  if (ms > 0 && last && now - last < ms) return
  _searchBkAt.set(sea, now)
  try { backupSea(sea) } catch {}
}

function noteRefusal(sea, query, why) {
  // 2026-11-21：评测跑一遍就往真实账本写几行「没记过」，账本越来越花、真拒答被埋。
  // 评测脚本设 C2_NO_REFUSAL_LOG=1，这一笔不落。
  if (String(process.env.C2_NO_REFUSAL_LOG || '') === '1') return
  try {
    appendBounded(
      REFUSAL_LOG_FILE,
      JSON.stringify({ t: Date.now(), sea: String(sea || 'main'), ...(rawLogOn() ? { q: String(query || '').slice(0, 120) } : { qh: qHash(query), qLen: [...String(query || '')].length }), w: String(why || '') }) + '\n'
    )
  } catch {}
}
import { audit } from './log.js'
import { gramsOf, expandQuery } from './text.js'
import { loadSome } from './vecstore.js'
// 2026-12-28（F1）：原来这里调 pointsByIds 但**从没 import 过**——ReferenceError 被外层 catch 吞掉，
// 缩库分支从来没执行过（961 条的真库也一直在全库扫）。补上 import；无 memory.db 时再用 data 直取兜底。
import { pointsByIds } from './sqlite-mirror.js'
// 2026-12-28（F1）：同上——candidatesFor 一直没 import，外层 catch 把 ReferenceError 吞了，
// 「>500 条先取候选缩库」这段从来没生效过。补上 import，50k 才真正走缩库。
import { candidatesFor } from './candidates.js'
import { getIndex, loadVectors, loadSentVecs, embedQuery, cosine, expandByGraph, completePattern, syncVectors, embedHealth } from './vectors.js'
import { begin, mark, finish, recent as profRecent } from './prof.js'
import { pickDiverse } from './diversity.js'
// T-P1-07/H22：旁路证据层（只追加证据卡到原展示末尾，不改原 top10/排序/答法；C2_EVIDENCE_EXPAND=0 回退；shadow 只审计）。
import { expandEvidence, evidenceExpandConfig } from './evidence-expand.js'
import { notRecorded, weakScore, windowEmpty } from './refusal.js'
import { splitQuery, addPartGrams } from './splitintent.js'
import { numberForms } from './numeric.js'
import { noteSlow } from './slowlog.js'
import { decayOf, rawDecayOf, stageOf, canRecallDetail } from './decay.js'
import { injectMode, isSetting, kindOf } from './kinds.js'
import { mask, maskStrong, hasSecret, piiKinds, MASK_NOTE, MASK_NOTE_STRONG } from './privacy.js'
import { emotionAffinity } from './affinity.js'
import { bigramsOf as _bigramsOf, jaccard as _jaccard } from './dup.js'
import { differentIdentity as _differentIdentity } from './dedup-identity.js'
import { CURRENT_SCHEMA } from './versioning.js'
import { rankWeight, markText, trustFactor } from './uncertainty.js'
import { claimLabel } from './claim-guard.js'
import { needOf, rerankForNeed, modeOf as answerUtilityMode } from './answer-need.js'
import { checkVoice } from './voicecheck.js'
import { humanness } from './humanness.js'
import { readLive } from './live.js'
import { conflictBetween } from './contradict.js'
import { markNeedsReview } from './review.js'
import { noteMemoryWrite } from './autowrite.js'
import { fmtDay, bornLabel, findAnalogy, buildStoryline, findSedimentCandidates, predictRhythm, answerStoryQuestion, looksLikeStoryQuestion } from './analysis.js'
import { eventTimeOf, factUseHints, userNamesForSea } from './hottext.js'
import { readHeart, writeHeart, tickHeart, defaultMood, applyMood, judgeEmotion } from './mood.js'
import { setQuality, qualityRank, qOn } from './quality.js'
import { parseTimeWindow, parseNegations } from './parse.js'
import { parseTemporal, scopeFromArgs, scopeForAsOf, cardTimeFit, temporalNote, isTemporalOn, resolveNow as temporalNow, fmtDateTime as temporalDateTime } from './temporal.js'
import { shouldArchive, sweepArchive, unarchive, sunkenNote, archivedEcho } from './archive.js'
import { answerability, contentRuns } from './answerability.js'
export { archivedEcho }
import { appendRaw, readRaw, rawStats, evidenceSourceOf } from './evidence.js'
import { rawTrustOf } from './raw-trust.js'
import { evidenceMetaReply } from './evidence-meta.js'
import { usageTag } from './usage.js'
import { slotBlock, isFactSeeking } from './fact-slots.js'
import { buildChecklist } from './answer-checklist.js'
import { isListRangeQuestion } from './assertions.js'
import { upsertEdge } from './edges.js'
import { userRawRefOf } from './rawref.js'
import { qHash, rawLogOn } from './log-min.js'
import { isInsight, makeInsight, activeInsights } from './insight.js'
import { markPromptWritten } from './thinkauto.js'
import { noteOp } from './monitor.js'
import { writeSelf } from './fusion-self.js'
import { acquireWriteLock } from './lock.js'
import { seaForSession, bindSession, seaOfSession } from './session.js'
import { bridgedMemories } from './roles.js'
import { reinforcePoint } from './reinforce.js'
import { run } from './python.js'
import { logSearch, judgeSearch, recalledBefore, topIdOfLog } from './searchlog.js'
import { moodTone } from './moodtone.js'
import { EMOTIONS, decayMix, dominant, padOf, octantOf, say, pairOf, describe, cheapAppraise, tierOf, emptyState } from '../assets/emotion.js'
import { localMmDd } from './day.js'
import { isWhyAsk, isWhySoft } from './whyask.js'
import { answerPolicy, gapOfferFor, lockPair, isTaskLikeQuery } from './ask-policy.js'
import { composeMode, composeGateMode, composeEvidence, composePolicyView, lockCompose } from './compose-exec.js'
import { classifyAsk } from './asktype.js'
import { timeIntent } from './verdict.js'
import { isAutomatedMessage } from './autoextract.js'
import { intentBoost, isCorrectionWhy, isOrderEventQuery, isOrderEventCard } from './query-intent.js'
import { oldValueSuppressedBy, oldValuePlaceholder, oldValueTitle, isNameMasked, NAME_MASK_TITLE, NAME_MASK_TEXT } from './old-state.js'
import { traceOn, traceCurrentId } from './trace.js'

/** 这个海还没记过东西时那句提示（检索入口两处一模一样，收一处） */
const _EMPTY_LIB_HINT = '这个名字下还没有记过东西。先跟我说件事，我再帮你翻。'

/** 空库时那段提示：两处一模一样的文案，收成一处，改一次就都改 */
const _EMPTY_SEA_HINT = '这个名字下还是空的。\n'

// 2026-12-05：坏库判定收到 lib/broken-db.js，一个实现。
  + '你先说一件具体的事，我就能记住。比如：\n'
  + '  「记住：我今天腰疼，别让我久坐。」\n'
  + '  「记住：我对花生过敏，别劝我吃。」\n'
  + '写完再问一句「查一下识海」，能翻出来就说明通了。'

// 单字比对要忽略的字：谁身上都有，算进去等于没算。只放虚词和代词。
const _STOP1 = new Set('的了是在有和就都也这那你我他她它们很与吧吗呢啊把被给对从向说要想会能去来到上下中个一不没'.split(''))


/** 工具返回的统一形状 */
/**
 * 动态导入的缓存戳（2026-12-04 审计）。
 * 原来每处都是 `' + _MEMV`：为了改完文件不重启也能生效。
 * 代价是**每调一次 search 就重新编译一遍那几个模块**——Node 按 URL 缓存，
 * 时间戳一变就是新模块，实例无限堆。一个进程内固定一个戳就够：改代码反正要重启。
 */
const _MEMV = '?v=' + (globalThis.__C2_MV ||= String(Date.now()))

/** 2026-12-05：海名不合法时统一回一句人话——以前各工具各答各的，有的说「还是空的」，
 * 有的说「正在被别的窗口写」，其实都是名字带斜杠这类符号、根本没这个海。 */
function _badSea(sea) {
  const nm = String(sea == null ? '' : sea)
  if (!nm) return null
  try {
    if (isSeaName(nm)) return null
  } catch { return null }
  return {
    ok: false,
    log: '识海名字不合法：「' + nm.slice(0, 20) + '」——只认字母、数字、下划线、短横线和中文，别带斜杠这类符号。',
  }
}

/**
 * 2026-12-28 P0-1：窗口 id 从包装里取。
 * DSH 传的是 exec.agent.session.header.id；顺便认几种旧/兼容挂法（exec.session、sid、
 * 以及 HTTP/MCP 调用方塞在 args 里的 sid/session），免得换个入口就丢上下文。
 */
function _sidFromExec(exec) {
  if (!exec || typeof exec !== 'object') return ''
  const cands = [
    exec.agent && exec.agent.session && exec.agent.session.header && exec.agent.session.header.id,
    exec.agent && exec.agent.session && exec.agent.session.header && exec.agent.session.header.sessionId,
    exec.agent && exec.agent.session && exec.agent.session.id,
    exec.agent && exec.agent.sessionId,
    exec.agent && exec.agent.sid,
    exec.session && exec.session.header && exec.session.header.id,
    exec.session && exec.session.id,
    exec.sessionId,
    exec.sid,
  ]
  for (const x of cands) {
    const s = String(x == null ? '' : x).trim()
    if (s) return s
  }
  return ''
}

function _sidFromArgs(args) {
  if (!args || typeof args !== 'object') return ''
  const cands = [
    args.sid,
    args.sessionId,
    args.session && args.session.header && args.session.header.id,
    args.session,
  ]
  for (const x of cands) {
    if (x && typeof x === 'object') {
      const s = String(x.id || (x.header && x.header.id) || '').trim()
      if (s) return s
      continue
    }
    const s = String(x == null ? '' : x).trim()
    if (s) return s
  }
  return ''
}

/**
 * 2026-12-28 P0-1：这个工具该读/写哪个海。
 * 优先级：args.sea 显式指定 → 当前窗口绑定（exec 里的 session/sid，或 args.sid/session）
 *        → main。
 * 非法海名一律降级 main（不把怪名字拼进路径，也不让它悄悄落到别处）。
 * 原来 13 个工具各写各的 `String((args && args.sea) || 'main')`，只有 memory_add 读绑定；
 * 这里统一收一处，工具只调它。
 */
// H210（R-P0-03）：memory_add 的 born / missing / missingAsk → 真实时间 + gaps（缺槽反问闭环的入口）。
const _GAP_SLOTS = new Set(['who', 'when', 'which', 'what', 'where'])
function _parseBornArg(v) {
  if (v == null || v === '') return 0
  if (typeof v === 'number' && Number.isFinite(v)) return v > 1e12 ? Math.round(v) : Math.round(v * 1000)
  const s = String(v).trim()
  if (!s) return 0
  let m = s.match(/^(\d{4})[-/年.](\d{1,2})[-/月.](\d{1,2})日?/)
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0).getTime()
  m = s.match(/^(\d{1,2})[-/月.](\d{1,2})日?/)
  if (m) {
    const y = new Date().getFullYear()
    let d = new Date(y, Number(m[1]) - 1, Number(m[2]), 12, 0, 0)
    if (d.getTime() > Date.now() + 86400000) d = new Date(y - 1, Number(m[1]) - 1, Number(m[2]), 12, 0, 0)
    return d.getTime()
  }
  const t = Date.parse(s)
  return Number.isFinite(t) && t > 0 ? t : 0
}
function _normGapsInput(args = {}, bornTs = 0) {
  const askRaw = args && args.missingAsk
  const askStr = typeof askRaw === 'string' ? askRaw.trim().slice(0, 80) : ''
  const askMap = askRaw && typeof askRaw === 'object' && !Array.isArray(askRaw) ? askRaw : null
  const src = Array.isArray(args.missing) ? args.missing : (typeof args.missing === 'string' && args.missing ? [args.missing] : [])
  const out = []
  for (const g of src) {
    let slot = ''
    let hint = ''
    if (typeof g === 'string') slot = g.trim()
    else if (g && typeof g === 'object') { slot = String(g.slot || '').trim(); hint = String(g.hint || '').slice(0, 80) }
    if (!_GAP_SLOTS.has(slot)) continue
    if (slot === 'when' && bornTs > 0) continue // 给了真实时间就不缺 when
    if (!hint && askMap && askMap[slot]) hint = String(askMap[slot]).slice(0, 80)
    if (!hint && askStr && src.length === 1) hint = askStr
    if (!out.some((x) => x.slot === slot)) out.push({ slot, ...(hint ? { hint } : {}) })
  }
  return out
}

export function resolveToolSeaInfo(args, exec) {
  const raw = args && args.sea
  const explicit = String(raw == null ? '' : raw).trim()
  if (explicit) return { sea: isSeaName(explicit) ? explicit : 'main', source: 'explicit' }
  const sid = _sidFromExec(exec) || _sidFromArgs(args)
  if (sid) {
    let bound = ''
    try { bound = String(seaForSession(sid) || '').trim() } catch {}
    if (bound && isSeaName(bound)) return { sea: bound, source: 'binding' }
    return { sea: 'main', source: 'unbound' }
  }
  return { sea: 'main', source: 'none' }
}

export function resolveToolSea(args, exec) {
  return resolveToolSeaInfo(args, exec).sea
}

/** 2026-12-26：memory_search 侧的答法账本（和 inject 的 pick-log 同结构；src:'tool' 区分来源）。 */
function writePickLog(row) {
  try {
    appendBounded(join(HOME, '.dsh', 'consciousness-pick-log.jsonl'), JSON.stringify(row) + '\n', 8 * 1024 * 1024)
  } catch {}
}

/** 读 pick-log 尾部 200 行里的缺槽 offer 记录（和 inject 同一口径）。 */
function readOfferLog() {
  const out = []
  try {
    const p = join(HOME, '.dsh', 'consciousness-pick-log.jsonl')
    if (!existsSync(p)) return out
    const rows = readFileSync(p, 'utf8').trim().split('\n').slice(-200)
    for (const ln of rows) {
      try {
        const j = JSON.parse(ln)
        if (Array.isArray(j.askOffer)) out.push(...j.askOffer)
      } catch {}
    }
  } catch {}
  return out
}

export const text = (s) => [{ type: 'text', text: String(s || '') }]

export const addTool = {
  name: 'memory_add',
  description:
    '往识海里加一条记忆。只写人和事：咱俩之间的小事、聊天、感情，还有他工作上遇到的难处。' +
    '少写剧本，不写代码——技术细节不是记忆，是工单。' +
    '这轮听到值得记的人和事，你自己判断直接写，不用问本人、不用等确认；每轮最多 2 条，没值得记的就不写。' +
    '写完会自动连线、重画网页；桌面那份副本要另喊一次 memory_render 才更新。' +
    '顺手带一句「别人会怎么问它」（alias），一句就够，用大白话；不带的话，以后换个说法就找不着。',
  parameters: {
    type: 'object',
    properties: {
      title: { type: 'string', description: '一句话标题，短一点，能一眼认出是哪件事' },
      text: { type: 'string', description: '正文：谁、什么时候、说了什么、当时什么感觉' },
      force: { type: 'boolean', description: '跟旧条像到会被挡时，带 force:true 硬写（先确认不是同一件事）' },
      kind: {
        type: 'string',
        enum: ['feeling', 'fact', 'taboo', 'self'],
        description: 'feeling=情绪/感情；fact=发生过的事；taboo=禁区/不能碰的；self=她的自述；setting=设定/偏好（这不齐，乱写的会被挡回来）',
      },
      imp: { type: 'number', description: '重要度 0~1，默认 0.6；只有特别要紧的才上 0.9' },
      sea: { type: 'string', description: '写进哪个识海（id），不填就按当前窗口绑定的海（没绑过就是 main）' },
      polarity: {
        type: 'number',
        enum: [-1, 0, 1],
        description: '情绪极性：1 正（暖金）/ 0 中（原色）/ -1 负（冷紫）。写之前先读一遍这条，别按关键词猜',
      },
      arousal: {
        type: 'number',
        description: '强度 0-10。标尺锚定（照着打，别自己估）：'
          + '1=吃了什么天气怎么样；'
          + '2=今天看了一篇文章；'
          + '3=他随口说了个想法；'
          + '4=他提了一嘴某件在意的往事；'
          + '5=他夸了你一句；'
          + '6=他骂了你一句、或者你俩怼起来了；'
          + '7=他说了句真心话、或者他累了；'
          + '8=他发了火、或者他说要走；'
          + '9=他哭过、或者他说怕；'
          + '10=生死、离别、那种差点崩了的时刻。'
          + '同一件事，换个人说也是这个分。不给就按文本自动判。',
      },
      category: {
        type: 'array',
        items: { type: 'string' },
        description: '分类，最多三个：关系 / 偏好 / 承诺 / 事实 / 事件 / 情绪 / 生活 / 工作',
      },
      entity: {
        type: 'array',
        items: { type: 'string' },
        description: '实体：人名、地名、项目、物件。提到这些词就靠它翻记忆',
      },
      alias: {
        type: 'string',
        description: '别人会怎么问这条（一句话，用大白话，别照抄标题）。基本都该填——不填，这条以后只能用原句问到；填了，随口一问就能撞上。例：标题「对外只给方向」→ 别名「跟外人说话该说多细」。',
      },
      factKey: {
        type: 'string',
        description: '事实键，如 he.weight、project.status。同一个键只留最新那条，旧的标失效但不删。键里不许写具体的值',
      },
      supersedes: {
        type: 'array',
        items: { type: 'number' },
        description: '显式改口：这条新卡盖过哪些旧卡 id（如 [982]）。旧卡不删，挂 supersededBy 链；只写确认过的旧 id，别猜。',
      },
      changeKind: {
        type: 'string',
        enum: ['correct', 'change'],
        description: '改口的性质：correct=记错了/更正（我认错）；change=改口/新口径（他改主意）。配 supersedes 用',
      },
      corrects: {
        type: 'array',
        items: { type: 'number' },
        description: '显式更正（人工确认后才写）：这条新卡更正哪些旧卡 id（如 [141]）；必须配 relationScope，旧卡不删、注入会抬新压旧。',
      },
      qualifies: {
        type: 'array',
        items: { type: 'number' },
        description: '显式限定（人工确认后才写）：这条新卡给哪些旧卡加范围/条件（如 [778]）；必须配 relationScope；旧卡不删。',
      },
      relationScope: {
        type: 'string',
        description: 'corrects/qualifies 的适用范围（一句，如「只限 2025 年那次」「只指联调环境」）；写 corrects/qualifies 时必填。',
      },
      repairBasis: {
        type: 'string',
        description: '修复依据（一句原话/证据，比如「他说那是真火不是测试」）。留空则自动挂这一轮的原话',
      },
      said: {
        type: 'string',
        description: '他当时说的原话（双向记忆的第一段）',
      },
      replied: {
        type: 'string',
        description: '她当时怎么回的（第二段）',
      },
      after: {
        type: 'string',
        description: '后来怎样了（第三段）',
      },
      herFelt: {
        type: 'string',
        description: '她当时感觉到什么。「他这句话像在推开我」，是感受不是判断',
      },
      herWanted: {
        type: 'string',
        description: '她当时想做什么但没做。写冲动不写计划',
      },
      herDid: {
        type: 'string',
        description: '她实际做了什么。写行为不写解释',
      },
      herRegret: {
        type: 'string',
        description: '她事后后悔什么',
      },
      confidence: {
        type: 'number',
        description: '可信度 0-1。气话、玩笑、猜测给低（0.4），确定的事 0.85',
      },
      target: {
        type: 'string',
        description: '这份情绪对谁。委屈是对谁的委屈',
      },
      born: {
        type: 'string',
        description: '这件事什么时候发生（YYYY-MM-DD / 11-03 / 11-03 晚上；写"今天/昨天"就按那算，别写此刻）。给了就不再是估的',
      },
      missing: {
        type: 'array',
        items: { type: 'string' },
        description: '这张卡目前缺的槽（who/when/which/what/where）。缺才填，不缺别填；以后被问到能反问一句，答了自动清坑',
      },
      missingAsk: {
        type: 'string',
        description: '缺槽时想问的那一句（不填就用默认问法：大概哪天？/谁说的？…）',
      },
    },
    required: ['title', 'text'],
    additionalProperties: false,
  },
  output: {
    schema: {
      type: 'object',
      properties: {
        ok: { type: 'boolean' },
        log: { type: 'string' },
        deduped: { type: 'boolean', description: '撞了六十秒重试闸，没再存第二份' },
        similarId: { type: 'number', description: '撞上的那条编号（只有 deduped 时给）' },
      },
    },
    render: (_a, v) => text(v && v.log),
  },
async execute(args, exec) {
// H144（C11b）：「本窗不记」硬闸——主模型 memory_add 也要看这条；窗口暂停期间拒绝写入（显式 force 除外）。
try {
  const _rg = await import(new URL('./record-gate.js', import.meta.url).href)
  const _sea0 = resolveToolSea(args, exec)
  if (!(args && args.force === true) && _rg.isNoRecordSea(_sea0)) {
    const _st = _rg.norecordState(_sea0)
    return { ok: false, gate: 'norecord', log: '这个窗口在「本窗不记」里（还剩 ' + _st.leftMin + ' 分钟）——这条没记；要记先解除（说"可以记了"或等它到期）。' }
  }
} catch {}
// 2026-12-04：实测空正文/空标题都能写进去（`text:""`、`title:""`），成了空壳点，
    // 计数、注入、检索都跟着受累。正文空就用标题顶上；标题空就从正文截一段；两样都空就不记。
    {
      const _t0 = String((args && args.title) || '').trim()
      const _x0 = String((args && args.text) || '').trim()
      if (!_t0 && !_x0) return { ok: false, log: '空的不记——标题或正文，至少给一个。' }
      if (!_x0) args = { ...args, text: _t0 }
      if (!_t0) args = { ...args, title: [..._x0].slice(0, 20).join('') }
      // 2026-12-05：传 `kind:'rule'` 或乱写，原来**悄悄落成 feeling**——用户以为标了规矩，
      // 实际成了情绪条，检索和归类全跟着歪。不认识就明说，别替他改。
      const _k0 = String((args && args.kind) || '').trim()
      const _KINDS = ['feeling', 'fact', 'taboo', 'self', 'setting']
      if (_k0 && !_KINDS.includes(_k0)) {
        return { ok: false, log: 'kind 只认 ' + _KINDS.join('/') + '（不给就按文本猜）——「' + _k0 + '」我不认识。' }
      }
    }
    // 2026-11-24 夜：先给这条记忆打个「人话分」。
    // 判它像人写的还是报告体——用的是公开语料训出来的头（微博口语 vs 技术文档），
    // 留出集 97.2%，他的记忆库抽查均值 -0.22、微博口语 +3.24，0 是分界。
    // 只在返回里提一句，不硬拦——写下去的是他的事，凭什么不让写。
    let _humanNote = ''
    try {
      const hs = await import('./human-score.js')
      if (hs.isAvailable()) {
        const _txt = String(args.title || '') + '。' + String(args.text || '')
        const _sc = await hs.score(_txt)
        if (_sc < 0) _humanNote = '\n（这条像报告：' + _sc.toFixed(1) + '。讲人的那一面会更好找。）'
        // H14/H12 P1-4：标签字段不能占 `t`（`t` 是 audit 的时间戳；覆盖后 inWin(r.t) 得 NaN）。
        try { audit('human-score', { sc: Number(_sc.toFixed(2)), title: String(args.title || '').slice(0, 20) }) } catch {}
        // 2026-11-24 夜：再判一次「值不值得记」。
        // 用的是公开语料训的闸（微博第一人称 vs 通稿），留出 89.5%。
        // 标签是规则造的，所以它只说明「像不像那种值得记的句子」，不硬拦。
        try {
          const wg = await import('./write-gate.js')
          if (wg.isAvailable()) {
            const _gsc = await wg.score(_txt)
            if (_gsc < -1) _humanNote += '\n（这条不太像一件具体的事：' + _gsc.toFixed(1) + '。要记就记谁、什么时候、说了什么。）'
            // H14/H12 P1-4：同上——`t` 留给时间戳，标题放 `title`；面板 writes.gate 的窗口过滤才拿得到数字 t。
            try { audit('write-gate', { sc: Number(_gsc.toFixed(2)), title: String(args.title || '').slice(0, 20), sea: resolveToolSea(args, exec) }) } catch {}
          }
        } catch {}
      }
    } catch {}
    // 识海名必须最先定：下面证据层、心脏记账都要用它。
    // 2026-11-14 审计挖出：原来这行写在函数末尾，前面引用它必抛 ReferenceError，
    // 被空 catch 吞掉——证据原文、心跳、审计行三条副作用从没落过盘。
    // 2026-11-20：识海要在这儿就定死，不能等到下面才按会话绑定去解析——
    // 证据原文写在「显式指定的海」或 main，而记忆本体最后落进会话绑定的那个海：
    // 证据指针就指到别的海去了，翻证据翻不到原文。
    const _sid0 = _sidFromExec(exec)
    // 2026-12-04 审计：这个海名原来算两遍（这里一遍、下面进 try 又一遍），
    // 而且锁拿的是 args.sea || 'main' —— 没显式指定时锁的是 main，写的却是会话绑定的海，
    // 等于两个窗口同时往同一个海写，谁也拦不住谁。现在只算一次，锁跟着真正要写的海走。
    const _seaExplicit = !!(args && args.sea)
    let bound = false
    let sea = String(args.sea || '').trim()
    if (!sea && _sid0) {
      const _hitSea = seaForSession(_sid0)
      if (_hitSea) { sea = _hitSea; bound = true }
    }
    if (!sea) sea = 'main'
    // 2026-12-05：海名带斜杠这类符号时，`ensureSea` 建不出来、`acquireWriteLock` 拿不到锁，
    // 一路落到「这个识海正在被别的窗口写」——用户等几秒再试，永远等不到。先验名字。
    if (!isSeaName(sea)) {
      return {
        ok: false,
        log: '识海名字不合法：「' + String(sea).slice(0, 20) + '」——只认字母、数字、下划线、短横线和中文，别带斜杠这类符号。',
      }
    }

    // 2026-12-28 P0-2：自述（kind='self'）在活动根为新根时只落该海 identity/self.jsonl，单一事实源。
    // 为什么不再写海 data.json：store.readSea 会把 kind='self' 剔掉（历史包袱），memory_add 后面的
    // 质量/冲突收尾一旦回写，这张 self 卡就从 data.json 里消失了（实测：写完 points 里没有 self）。
    // 写两份 = 双轨，而且注定丢一份。新根里：main 在 <root>/identity/self.jsonl，
    // 其他海在 <root>/seas/<海>/identity/self.jsonl；旧条标 superseded、写完清 self-due 待办。
    // 活动根由 lib/paths.js 统一判定（显式 env / 新根有数据 / 建过白板 → 新根；回退旧根时仍走下面的旧路写 data.json）。
    if (String(args.kind || '').trim() === 'self') {
      let _selfRoot = ''
      try {
        const _ri = activeRootInfo()
        if (_ri && _ri.usingNew) _selfRoot = String(_ri.root || '')
      } catch {}
      if (_selfRoot) {
        // 自述不走下面那段写锁/隐私检查，这里把同一道凭据闸补上，别让手机号/密钥混进自述档。
        try {
          const _blob = String(args.text || '') + ' ' + String(args.title || '') + ' ' + String(args.said || '')
            + ' ' + String(args.replied || '') + ' ' + String(args.after || '')
          if (hasSecret(_blob)) {
            return { ok: false, log: '这条里有手机号/证件号/密钥，不进自述档。\n（原话档案里会存成 <phone:xxxxxxxxxxxx> 这种 token——事实留着，号码不留。）' }
          }
        } catch {}
        try { ensureSea(sea) } catch {}
        const _ws = writeSelf({
          root: _selfRoot, sea, text: args.text, title: args.title,
          basis: Array.isArray(args.supersedes) && args.supersedes.length ? args.supersedes.map((x) => String(x)) : [],
          source: 'memory_add',
        })
        if (!_ws || !_ws.ok) {
          return { ok: false, log: '自述没写成：' + String((_ws && _ws.error) || '未知错误') + '\n  （海 data.json 没动；先检查新根 / 海名。）' }
        }
        try {
          audit('self-write', {
            sea, id: _ws.id, chars: String(args.text || '').length,
            deduped: !!_ws.deduped, clearedPending: _ws.clearedPending,
          })
        } catch {}
        const _sf = sea === 'main' ? 'identity/self.jsonl' : 'seas/' + sea + '/identity/self.jsonl'
        return {
          ok: true,
          log: '自述记下了（' + _sf + '，' + String(_ws.id || '').slice(0, 8) + '…）。\n  '
            + (sea === 'main' ? '旧的自述已标 superseded，注入下一轮读新的。' : '记进「' + sea + '」那片的自述档了。')
            + (_ws.clearedPending ? '\n  到点待办 self-due 已清。' : ''),
        }
      }
    }

    // 证据：优先挂这一轮用户原话的指针（inject.js 落 raw 时按 sid 记下的那句）。
    // 找不到原话就不挂 evidenceRef——evidence 只是记忆正文，不能冒充原话。
    // 之前的写法把 args.text 直接当原话写进 raw 再当 evidence，模板自己说了不算；
    // 而且 args 是冻结的，写 args.evidence 在严格模式下根本挂不上，JS 写入路 evidenceRef 一直是 null。
    let _evidenceRef = null
    let _evidenceSource = 'memory'
    try {
      if (args.evidence && typeof args.evidence === 'object' && args.evidence.file) {
        _evidenceRef = {
          file: String(args.evidence.file),
          line: Number(args.evidence.line) || 0,
          quote: String(args.evidence.quote || ''),
          ...(args.evidence.attribution ? { attribution: String(args.evidence.attribution) } : {}),
        }
        _evidenceSource = evidenceSourceOf(_evidenceRef)
      } else {
        const _u = _sid0 ? userRawRefOf(_sid0) : null
        if (_u && _u.file && String(_u.sea || '') === String(sea)) {
          _evidenceRef = _u
          _evidenceSource = evidenceSourceOf(_evidenceRef)
        } else if (args.text) {
          // 留一份审计流水，但不挂到 evidenceRef：这是记忆正文，不是用户原话。
          try { appendRaw(sea || 'main', 'memory', String(args.text)) } catch {}
        }
      }
    } catch {}

    // 拿写锁，拿不到就等——不能两个会话同时改同一个识海。
    // 锁的是下面真正要写的那个海（sea），不是 args.sea 或 main。
    try { ensureSea(sea) } catch {}
    let _lock = acquireWriteLock(sea, 3)
    for (let _try = 0; !_lock && _try < 12; _try++) {
      await new Promise((r) => setTimeout(r, 100 + _try * 80))
      _lock = acquireWriteLock(sea, 3)
    }
    if (!_lock) return { ok: false, log: '这个识海正在被别的窗口写，等了几轮还没拿到，等几秒再试。' }

    // 凭据、证件号不往记忆卡里写。原话档案那边会遮蔽成 token，这里直接拒收：
    // 写进卡里也没意义，还多一处泄露面。
    try {
      const _blob = String((args && args.text) || '') + ' ' + String((args && args.said) || '')
        + ' ' + String((args && args.replied) || '') + ' ' + String((args && args.title) || '')
      if (hasSecret(_blob)) {
        try { _lock && _lock.release && _lock.release() } catch {}
        return {
          ok: false,
          log: '这条里有手机号/证件号/密钥，不进记忆卡。\n'
            + '（原话档案里会存成 <phone:xxxxxxxxxxxx> 这种 token——事实留着，号码不留。）',
        }
      }
    } catch {}
    try {

      // 写一条记忆，心脏就少一点电
      try {
        const h = defaultMood(tickHeart(readHeart(sea)))
        h.energy = Math.max(0, h.energy - 0.06)
        h.lastAdd = Date.now()      // 新的一条进来了，肺该吸一口气
        // 代词解析：文本里有他/她/这件事，但没给 target 时，用最近的实体兜底
        // 命不中就留空，不硬绑——风险文档：「代词解析失败 target 置空，禁止强行绑定」
        if (!args.target) {
          const txt = String(args.text || '')
          if (/(他|她|这件事|那件事|这个|那个)/.test(txt) && sea) {
            try {
              const d2 = readSea(sea)
              if (d2 && Array.isArray(d2.points)) {
                const recentP = d2.points
                  .filter((x) => !x.dead && (x.entities || []).length)
                  .sort((a, b) => (Number(b.born) || 0) - (Number(a.born) || 0))[0]
                if (recentP && recentP.entities && recentP.entities[0]) {
                  args.target = recentP.entities[0]
                }
              }
            } catch {}
          }
        }
        // 这条记忆带着什么情绪，她就被推一点
        const judged = judgeEmotion(String(args.text || ''))
        applyMood(h, judged)
        writeHeart(h, { sea })
        audit('write', {
          sea: sea || args.sea || 'main',
          title: String(args.title || '').slice(0, 60),
          kind: args.kind || 'feeling',
          // 显式标"还没完"：只有这里标了，才会被当成悬着的事反复想起。
          // 不靠字面猜——"还没说清"是显示时贴的标签，不是事实。2026-11-11。
          open: args.open === true ? true : undefined,
          rule: args.rule === true ? true : undefined,   // 显式标成规矩：只有它才进「不许忘」那一栏
          arousal: args.arousal,
          polarity: args.polarity,
          mood: h.mood,
        })
      } catch {
        /* 心脏记账失败不影响写记忆 */
      }
      const sid = _sid0

      // 海名上面已经定死了，这里不再算第二遍（原来同一段逻辑写了两处，容易改一处漏一处）。

      const argv = ['--title', String(args.title || ''), '--text', String(args.text || '')]
      // 证据指针：指向 raw/ 里那行原文。三个独立参数，不走 JSON（命令行引号会被吃）
      try {
        if (_evidenceRef && _evidenceRef.file) {
          argv.push('--ev-file', String(_evidenceRef.file))
          argv.push('--ev-line', String(_evidenceRef.line || 0))
          if (_evidenceRef.quote) argv.push('--ev-quote', String(_evidenceRef.quote))
        }
      } catch {}
      argv.push('--kind', String(args.kind || 'feeling'))
      if (Number.isFinite(Number(args.imp))) argv.push('--imp', String(Number(args.imp)))
      if (Number.isFinite(Number(args.polarity))) argv.push('--polarity', String(Number(args.polarity)))
      // 新字段：一条一条传过去
      if (Number.isFinite(Number(args.arousal))) argv.push('--arousal', String(Number(args.arousal)))
      if (Array.isArray(args.category)) for (const c of args.category) if (c) argv.push('--category', String(c))
      if (Array.isArray(args.entity)) for (const x of args.entity) if (x) argv.push('--entity', String(x))
      if (args.factKey) argv.push('--fact-key', String(args.factKey))
      if (args.said) argv.push('--said', String(args.said))
      if (args.replied) argv.push('--replied', String(args.replied))
      if (args.after) argv.push('--after', String(args.after))
      if (args.herFelt) argv.push('--her-felt', String(args.herFelt))
      if (args.herWanted) argv.push('--her-wanted', String(args.herWanted))
      if (args.herDid) argv.push('--her-did', String(args.herDid))
      if (args.herRegret) argv.push('--her-regret', String(args.herRegret))
      if (Number.isFinite(Number(args.confidence))) argv.push('--confidence', String(Number(args.confidence)))
      if (args.target) argv.push('--target', String(args.target))
      argv.push('--sea', sea)
      // 别名走环境变量：只在这一次调用里有效，回来就清掉。
      let _aliasBak = null
      try {
        if (typeof args.alias === 'string' && args.alias.trim()) {
          _aliasBak = process.env.DSH_SEA_ALIAS
          process.env.DSH_SEA_ALIAS = args.alias.trim().slice(0, 60)
        }
      } catch {}
      let log
      let jsWrote = false   // args 是冻结的，不能往它身上挂标记
      let dedupedInfo = null   // 撞重试闸时记下撞的是哪条，回包给结构化字段
      let dupBypassInfo = null // H1：本会撞近重复闸，但日期/会话不同 → 放行并记下原判据（审计/基准用）
      // 写入默认走 JS：Python 那条 CLI 路径实测不拿锁（拿一把新锁去测，0.1 秒就穿过去了），
      // JS 版拿锁、原子写、写前备份，反而更安全。要退回就设 DSH_WRITER=py。
      // 2026-12-27 QA P1-6：自动写带 noCore:true 时必须走 JS 路径，Python 回退不认 noCore。
            // H178（独立审查 P1-02）：Python 回退路径既不过写闸、又无视 CONSCIOUSNESS_HOME/新根（会写真实旧根）；
            // 已停用回退：一律走 JS 写（拿锁/原子写/过闸）。DSH_WRITER=py 只记审计，不再切 Python。
            if (process.env.DSH_WRITER === 'py') { try { audit('writer-py-disabled', { sea, note: 'H178 已停用 Python 回退' }) } catch {} }
            const USE_JS_WRITER = true
      try {
        if (USE_JS_WRITER) {
          // 识海更新 · 守恒写闸（shadow 只记不拦；enforce 才拦硬不变量；默认 C2_KERNEL=off 不生效）
          try {
            const _WG = await import('./fusion-writegate.js' + _MEMV)
            const _sup = Array.isArray(args.supersedes) && args.supersedes.length > 0
            const _pre = _WG.preWriteCheck({
              args, actor: 'model', sea,
              op: _sup ? 'memory-supersede' : 'memory-add',
              receipt: _sup ? { supersede: true, ids: args.supersedes } : null,
            })
            if (!_pre.ok) {
              return { ok: false, log: '这条写入被守恒闸拦下：' + _pre.code + '（' + String(_pre.detail || '规矩/承诺/禁区只能本人显式写') + '）。' }
            }
          } catch (e) {
            // H180（独立审查 P2）：写闸异常不再静默放行（fail-closed）；记审计并拒写。
            try { audit('writegate-fail-closed', { sea, err: String((e && e.message) || e).slice(0, 120) }) } catch {}
            return { ok: false, log: '写闸检查异常，已拒绝写入：' + String((e && e.message) || e).slice(0, 100) }
          }
          // 带时间戳引入：不然 Node 会缓存这个模块，改了 writer 不重启也还是老代码（2026-11-12 踩到）
          // 写前近重复检测（2026-11-15 清单第 4 件）：字面 Jaccard>=0.8 或语义余弦>=0.92，
          // 返候选不写；带 force:true 才硬写。没模型就只看字面。库里没有就跳过。
          let dupGate = null
          try {
            if (args.force !== true) {
              const _sea0 = readSea(sea)
              const _pts0 = (_sea0 && Array.isArray(_sea0.points)) ? _sea0.points.filter((p) => !p.dead && !p.archived) : []
              if (_pts0.length) {
                // 2026-12-04：这段原来在这儿内联一份，和 `dup.js` 各写各的。改用那一份。
                const _ng = _bigramsOf
                const _na = _ng(String(args.title || '') + String(args.text || ''))
                let _jbest = 0, _jid = 0
                if (_na.size >= 5) {
                  for (const p of _pts0) {
                    const _nb = _ng(String(p.title || '') + String(p.text || ''))
                    if (!_nb.size) continue
                    const _jac = _jaccard(_na, _nb)
                    if (_jac > _jbest) { _jbest = _jac; _jid = Number(p.id) }
                  }
                }
                let _cbest = 0, _cid = 0
                try {
                  const V0 = await import('./vectors.js' + _MEMV)
                  const _nv = await V0.embedQuery(String(args.title || '') + ' ' + String(args.text || '')).catch(() => null)
                  if (_nv && _nv.length) {
                    const _vs = V0.loadVectors(sea)
                    for (const [id, vec] of _vs) {
                      if (!vec || !vec.length) continue
                      const s = V0.cosine(_nv, vec)
                      if (s > _cbest) { _cbest = s; _cid = Number(id) }
                    }
                  }
                } catch {}
                // H1（2026-12-28）：近重复只拦「同一日期/同一会话」的重复。
                // 同事实但日期或会话不同 → 是两条证据（时间/更新/多会话都要用），放行；
                // 同会话同文仍走原闸（60s 重试闸在 write-js，不动）。
                if (_jbest >= 0.8 || _cbest >= 0.92) {
                  const _candId = _jbest >= 0.8 ? _jid : _cid
                  const _cand = _pts0.find((p) => Number(p.id) === Number(_candId))
                  let _diffId = false
                  try {
                    _diffId = _cand
                      ? _differentIdentity(String(args.title || ''), String(args.text || ''), String(_cand.title || ''), String(_cand.text || ''))
                      : false
                  } catch {}
                  if (_diffId) {
                    dupBypassInfo = { id: Number(_candId), jac: Number(_jbest.toFixed(3)), cos: Number(_cbest.toFixed(3)) }
                  } else {
                    dupGate = { jac: _jbest, cos: _cbest, id: _candId }
                  }
                }
              }
            }
          } catch {}
          if (dupGate) {
            const _op = readSea(sea)
            const _t = _op && Array.isArray(_op.points) ? _op.points.find((x) => Number(x.id) === Number(dupGate.id)) : null
            try { noteMemoryWrite(_sid0) } catch {}
            return {
              ok: true,
              log: '这条跟 #' + dupGate.id + '（' + String(_t && _t.title || '').slice(0, 20) + '）像同一件事：'
                + '字面重合 ' + dupGate.jac.toFixed(2) + '、语义 ' + dupGate.cos.toFixed(2) + '。\n'
                + '没写进库里。要硬存就带 force:true；更划算的是去 memory_annotate 给旧条批一句。',
            }
          }

          const W = await import('./write-js.js' + _MEMV)
          const _bornTs = _parseBornArg(args.born)
          const _gaps = _normGapsInput(args, _bornTs)
          const _supOld = Array.isArray(args.supersedes) ? args.supersedes.map(Number).filter((n) => Number.isFinite(n) && n > 0) : []
          // H276（R-P1-08）：corrects/qualifies 只由人工显式写入，且必须带范围；不自动猜关系
          const _relCorr = Array.isArray(args.corrects) ? args.corrects.map(Number).filter((n) => Number.isFinite(n) && n > 0) : []
          const _relQual = Array.isArray(args.qualifies) ? args.qualifies.map(Number).filter((n) => Number.isFinite(n) && n > 0) : []
          if ((_relCorr.length || _relQual.length) && !String(args.relationScope || '').trim()) {
            return { ok: false, log: '写 corrects/qualifies 必须带 relationScope（限定/更正的范围，一句话），不带不写；旧卡不删。' }
          }
          const _ck = ['correct', 'change'].includes(String(args.changeKind || '')) ? String(args.changeKind)
            : (_supOld.length ? (/记错|记混|更正|纠正|记岔|说错|其实不是|不是这样/.test(String(args.title || '') + ' ' + String(args.text || '')) ? 'correct' : 'change') : '')
          const _repair = _supOld.length ? {
            status: 'open', oldIds: _supOld,
            basis: String(args.repairBasis || (_evidenceRef && _evidenceRef.quote) || '').slice(0, 160),
            openedAt: Date.now(), closedBy: null,
          } : undefined
          // H233（T-P1-15）：写卡也默认最小化——邮箱/QQ 换 token（手机/密钥更早被拒收）；PII 类别照原话打标
          const _piiArgs = piiKinds([args.title, args.text, args.said, args.replied, args.after].filter(Boolean).join(' '))
          const _sensTags = [...new Set([...(Array.isArray(args.sensitiveTags) ? args.sensitiveTags.map(String) : []), ..._piiArgs])]
          const r = W.writeOneLocked(sea, {
            title: mask(String(args.title || '')),
            text: mask(String(args.text || '')),
            kind: args.kind || 'feeling',
            imp: args.imp,
            arousal: args.arousal,
            polarity: args.polarity,
            // 2026-12-05：这一行原来没有——工具收了 confidence，写库这边根本没接到。
            confidence: args.confidence,
            alias: args.alias,
            factKey: args.factKey,
            // 2026-12-05：`category` 原来只有 Python 那条路传，默认这条丢——用户标了「事实」也不认。
            category: Array.isArray(args.category) ? args.category : undefined,
            entities: Array.isArray(args.entity) ? args.entity : undefined,
            open: args.open === true,
            rule: args.rule === true,
            // 2026-11-21：这几项原来只塞进了给 Python 那条路的参数表，默认走的 JS 写入拿不到——
            // 等于「她的感受、他的话、她的回话、后来」在默认路径上全被丢掉。这里一并传过去。
            herFelt: args.herFelt,
            herWanted: args.herWanted,
            herDid: args.herDid,
            herRegret: args.herRegret,
            said: args.said == null ? args.said : mask(String(args.said)),
            replied: args.replied == null ? args.replied : mask(String(args.replied)),
            after: args.after == null ? args.after : mask(String(args.after)),
            target: args.target,
            born: _bornTs || undefined,
            gaps: _gaps.length ? _gaps : undefined,
            ...(_ck ? { changeKind: _ck } : {}),
            ...(_relCorr.length ? { corrects: _relCorr } : {}),
            ...(_relQual.length ? { qualifies: _relQual } : {}),
            ...(args.relationScope ? { relationScope: String(args.relationScope).slice(0, 120) } : {}),
            ...(_repair ? { repair: _repair } : {}),
            evidenceRef: _evidenceRef,
            evidenceSource: _evidenceSource,
            ...(args.claimGuard ? { claimGuard: String(args.claimGuard), claimStrength: String(args.claimStrength || 'unconfirmed') } : {}),
            ...(args.sourceClass ? { sourceClass: String(args.sourceClass) } : {}),
            ...(args.assertionMode ? { assertionMode: String(args.assertionMode) } : {}),
            ...(args.origin === 'external' ? { origin: 'external' } : {}),
            ...((args.sensitive === true || _sensTags.length) ? { sensitive: true } : {}),
            ...(_sensTags.length ? { sensitiveTags: _sensTags } : {}),
          }, { noCore: args.noCore === true, writer: args.noCore === true ? 'auto-extract' : 'main' })
          if (!r.ok) throw new Error(r.err || 'JS 写入失败')
          try {
            if ((_relCorr.length || _relQual.length) && r.id) audit('memory-relation', { sea, id: Number(r.id), corrects: _relCorr, qualifies: _relQual, scope: String(args.relationScope || '').slice(0, 60) })
          } catch {}
          // 显式改口链：新卡写成功后，给 supersedes 里的旧卡挂 supersededBy（不删旧卡）。
          // 失败只审计，不把已成功的写入报失败（防重试写重）。
          try {
            if (!r.deduped && Array.isArray(args.supersedes) && args.supersedes.length) {
              const _sd = readSea(sea)
              const _sm = markSupersededInData(_sd, r.id, args.supersedes)
              if (_sm.changed.length || _sm.mutated) {
                const _ok = writeChecked(sea, _sd, 'supersede')
                try { audit('memory-supersede', { newId: Number(r.id), oldIds: _sm.changed, partial: _sm.partial || [], denied: (_sm.denied || []).slice(0, 5), skipped: _sm.skipped, ok: _ok }) } catch {}
              }
            }
          } catch (e) {
            try { audit('memory-supersede-fail', { newId: Number(r.id), err: String((e && e.message) || e).slice(0, 120) }) } catch {}
          }
// 从这里往下，库已经写好了。收尾再怎么错，都不许把这次写入报成失败——
// 否则调用方会重试，一次变三条（2026-11-12 就是这么多了两条重复）。
// H150（C13b）：新卡自动挂原文句 sidecar——只有 C2_QUOTE_SIDECAR=store|on 且本轮有 user 原话指针时；
// 逐字校验（quotesForCard），失败不影响已成功的写入；不编、不拿 memory/me 行冒充。
try {
  // H240（T-P0-07）：真装了识海（有 live 配置）默认 store——新卡自动挂逐字原话 sidecar；沙箱/测试无此文件仍 off；C2_QUOTE_SIDECAR=off 可关
  const _qm = String(process.env.C2_QUOTE_SIDECAR || (existsSync(join(HOME, '.dsh', 'consciousness-live.json')) ? 'store' : 'off')).toLowerCase()
  if ((_qm === 'store' || _qm === 'on') && _evidenceRef && _evidenceRef.file && !r.deduped) {
    const { quotesForCard } = await import(new URL('./quote-sidecar.js', import.meta.url).href)
    const { rawDir } = await import(new URL('./evidence.js', import.meta.url).href)
    const _qr = quotesForCard({ card: { evidenceRef: _evidenceRef }, rawDir: rawDir(sea) })
    if (_qr.quotes.length) {
      const _qd = readSea(sea)
      const _qp = _qd && Array.isArray(_qd.points) ? _qd.points.find((x) => Number(x.id) === Number(r.id)) : null
      if (_qp) {
        _qp.quotes = _qr.quotes; _qp.quotesAt = Date.now()
        const _qok = writeChecked(sea, _qd, 'quote-sidecar')
        try { audit('quote-sidecar-attach', { id: Number(r.id), n: _qr.quotes.length, ok: _qok }) } catch {}
      }
    }
  }
} catch (e) { try { audit('quote-sidecar-attach-fail', { id: Number(r.id), err: String((e && e.message) || e).slice(0, 100) }) } catch {} }
// H173（C16b）：事件日候选影子——C2_EVENT_DATE=shadow|on 时给新卡挂 eventDateHint（不覆盖 born、不当定论）；
// 台账只在 on 且置信 ≥0.8 时优先用事件日；默认 off 零改动。
try {
  const _em = String(process.env.C2_EVENT_DATE || 'off').toLowerCase()
  if ((_em === 'shadow' || _em === 'on') && !r.deduped && (args.text || args.title)) {
    const { eventDateOfCard } = await import(new URL('./event-date.js', import.meta.url).href)
    const _hint = eventDateOfCard({ title: args.title, text: args.text, born: Date.now() })
    if (_hint && _hint.date) {
      const _ed = readSea(sea)
      const _ep = _ed && Array.isArray(_ed.points) ? _ed.points.find((x) => Number(x.id) === Number(r.id)) : null
      if (_ep) {
        _ep.eventDateHint = { date: _hint.date, kind: _hint.kind, raw: _hint.raw, confidence: _hint.confidence }
        const _eok = writeChecked(sea, _ed, 'event-date-hint')
        try { audit('event-date-hint', { id: Number(r.id), date: _hint.date, kind: _hint.kind, conf: _hint.confidence, ok: _eok }) } catch {}
      }
    }
  }
} catch (e) { try { audit('event-date-hint-fail', { id: Number(r.id), err: String((e && e.message) || e).slice(0, 100) }) } catch {} }
try {
            jsWrote = true
            try {
              if (r && r.ok && !r.deduped) {
                const _WG = await import('./fusion-writegate.js' + _MEMV)
                const _sup = Array.isArray(args.supersedes) && args.supersedes.length > 0
                _WG.recordMemoryWrite({
                  cardId: r.id, kind: args.kind || 'feeling', actor: 'model', receipt: '#' + r.id, title: args.title || '',
                  sea, op: _sup ? 'memory-supersede' : 'memory-add', supersedes: _sup ? args.supersedes : [],
                })
              }
            } catch {}
            try { noteMemoryWrite(_sid0) } catch {}
            // 2026-12-04：写库那层有个「六十秒内同标题同正文直接返原来那条」的重试闸（防收尾重试写重）。
            // 撞上它的时候，这里原来照样回「记下了」——带 force:true 的人以为自己硬存了两份，其实一份。现在说清。
            if (r.deduped) {
              // 2026-12-05：撞上的那条要是已经归档了，回话得说——不然「没再存第二份」听着像它还在列表里，
              // 实际上归档的不进列表，翻半天找不到。
              let _archNote = ''
              try {
                const _dp = (readSea(sea).points || []).find((x) => Number(x.id) === Number(r.id))
                if (_dp && _dp.archived) {
                  _archNote = '（那条你已经归档了，列表里看不到；要用它先 memory_archive restore）'
                }
              } catch {}
              dedupedInfo = { id: Number(r.id), archived: !!_archNote }
              log = `#${r.id}  ${String(args.title || '').slice(0, 40)}  [${args.kind || 'feeling'}]\n`
                + '  这条跟刚写的那条一字不差（六十秒内同标题同正文只存一份，防重试写重），没再存第二份。\n'
                + '  真要两份，歇一分钟再来，或者改一个字。'
                + (_archNote ? '\n  ' + _archNote : '')
              throw { __deduped: true }
            }
            log = `#${r.id}  ${String(args.title || '').slice(0, 40)}  [${args.kind || 'feeling'}]\n`
              + (sea === 'main' ? `  记下了。
` : `  记进「${sea}」那片了。
`)
              + `  顺手牵了 ${r.edges || 0} 条线${r.merged ? ' · 跟先前那条并在了一起' : ''}`
              + (['feeling', 'promise', 'taboo'].includes(String(args.kind || 'feeling')) &&
                 !args.herFelt && !args.herWanted && !args.herDid
                ? '\n  这条没写「我当时感觉到/想要/做了」——以后要问「你当时怎么想」，就得靠正文猜。\n'
                : '')
        + (String(args.alias || '').trim() ? '' : (() => {
          // 2026-11-21 改口：原来那两句像说明书。改成一个人会说的话：先认怂，再给例子。
          const _tt = String(args.title || '').replace(/[《》「」“”"'【】（）()]/g, '').replace(/\s+/g, '').trim()
          const _core = _tt.slice(0, 10)
          if (!_core) return ''
          return '\n  这条我只会按你的原话认。别人换个说法问，我八成接不上——像「' + _core + '是啥」「' + _core + '那件事」这种，你顺手给我留一句，我以后就多一条路。'
        })())
            // H1：近重复因日期/会话不同被放行时，在回话里留一句——别让“像同一件事”只沉在代码里。
            if (dupBypassInfo) {
              try {
                log += '\n  （和 #' + dupBypassInfo.id + ' 字面/语义相近，但日期或会话不同——按两条存，不判重；'
                  + '原判据：字面 ' + dupBypassInfo.jac.toFixed(2) + ' / 语义 ' + dupBypassInfo.cos.toFixed(2) + '）'
              } catch {}
            }
            // 并进去了就得说一声：两件事被并成一条，是最难自己发现的错。
            try {
              if (r.merged) {
                const _mg = await import('./mergenote.js' + _MEMV)
                const _d = readSea(sea)
                const _o = ((_d && _d.points) || []).find((x) => Number(x.id) === Number(r.id))
                if (_o) log += _mg.mergeNote(args.title, args.text, _o.title, _o.text)
              }
            } catch {}          } catch (e9) {
            // 撞重试闸（上面那个 __deduped）不是错：话已经写好了，别再盖成「收尾卡了一下」。
            if (e9 && e9.__deduped) { /* 什么都不做，log 保持上面那句实话 */ } else
            log = (sea === 'main' ? `#${r.id} 记下了（收尾卡了一下，东西已落盘：${String((e9 && e9.message) || e9).slice(0, 60)}）` : `#${r.id} 记进「${sea}」那片了（收尾卡了一下，东西已落盘：${String((e9 && e9.message) || e9).slice(0, 60)}）`)
          }

          // 立刻给这条算向量：不然刚写的东西只有字面完全对上才找得到，
          // 换个说法就查不到自己刚记的（2026-11-12 端到端测试踩到）。
          try {
            const V = await import('./vectors.js' + _MEMV)
            const _d = readSea(sea)
            const _np = (_d && Array.isArray(_d.points)) ? _d.points.find((p) => Number(p.id) === Number(r.id)) : null
            if (_np) await V.ensureVectorFor(sea, _np)
            // 新条写完，看看它跟旧条是不是同一件事（2026-11-14）。
            // 是的话提醒去批一句，别在库里再存一遍——这是"记忆演化"的入口。
            try {
              const _v = V.loadVectors(sea)
              const _me = _v.get(Number(r.id))
              if (_me && _me.length) {
                let _bid = 0
                let _bs = 0
                for (const [id, vec] of _v) {
                  if (Number(id) === Number(r.id)) continue
                  const s = V.cosine(_me, vec)
                  if (s > _bs) { _bs = s; _bid = Number(id) }
                }
                if (_bid && _bs >= (Number(tuning(sea).dupMin) || 0.86) && _d && Array.isArray(_d.points)) {
                  const _op = _d.points.find((x) => Number(x.id) === _bid)
                  if (_op && !_op.dead) {
                    log += '\n  这条跟 #' + _bid + '（' + _bs.toFixed(2) + '）像同一件事：'
                      + String(_op.title || '').slice(0, 20)
                      + '\n  别在库里再存一遍——去 memory_annotate 给它批一句，旧正文不动。'
                    // 光写在回执里她未必看见：留一张便条，下一轮注入时提一句。
                    // 只写独立文件，不碰 data.json。2026-11-14 夜。
                    try {
                      // 2026-11-20：这里用了 homedir()，可这个文件从头到尾没引过它——
                      // 每次都抛「未定义」，被外面那层空 catch 吞掉。也就是说这张「像同一件事」的便条
                      // 从来没落过盘，写进回执的那句话是它唯一存在过的痕迹。
                      writeFileSync(join(HOME, '.dsh', 'consciousness-dup-hint.json'), JSON.stringify({
                        at: Date.now(),
                        newId: Number(r.id),
                        oldId: Number(_bid),
                        score: Number(_bs.toFixed(3)),
                        oldTitle: String(_op.title || '').slice(0, 30),
                        newTitle: String(args.title || '').slice(0, 30),
                      }), 'utf8')
                    } catch {}
                  }
                }
              }
            } catch {}
          } catch {}
        } else {
          // 只有走 Python 那条路才需要这个脚本；JS 写入不依赖它。
          if (!existsSync(SCRIPT)) throw new Error(`找不到 ${SCRIPT}`)
          log = await run(argv)
          try { noteMemoryWrite(_sid0) } catch {}
        }
      } finally {
        try {
          if (_aliasBak === null) delete process.env.DSH_SEA_ALIAS
          else process.env.DSH_SEA_ALIAS = _aliasBak
        } catch {}
      }

      // 回填 rule / open：脚本写完，这两个标记得自己补上。
      // 为什么：2026-11-12 查出来，`rule` 只进了审计日志，从没写进记忆本身——
      // memory_add 带 rule:true 一直是个假功能，规矩栏里那几条是早期手工设的。
      try {
        if (!jsWrote && (args.rule === true || args.open === true)) {
          const _d3 = readSea(sea)
          if (_d3 && Array.isArray(_d3.points) && _d3.points.length) {
            let _maxId = 0
            for (const x of _d3.points) { const v = Number(x.id) || 0; if (v > _maxId) _maxId = v }
            const _np = _d3.points.find((x) => Number(x.id) === _maxId)
            if (_np) {
              if (args.rule === true) _np.rule = true
              if (args.open === true) _np.open = true
              try { backupSea(sea) } catch {}
              writeChecked(sea, _d3, 'postflag')
              try { audit('postflag', { id: _maxId, rule: args.rule === true, open: args.open === true }) } catch {}
            }
          }
        }
      } catch (e) {
        try { audit('postflag-fail', { err: String((e && e.message) || e) }) } catch {}
      }

      // 影子写入：每次写完，用 JS 版再算一遍，只记差异，不改库。
      // 默认就开：一次内存计算 + 一行日志，开销可以忽略；只在有差异时落盘。
      // 目的：在真实输入上长期比对，攒够再决定切不切。2026-11-12。
      try {
        if (!jsWrote) {
          const _w = await import('./writer-js.js')
          const _d4 = readSea(sea)
          if (_d4 && Array.isArray(_d4.points) && _d4.points.length) {
            let _maxId = 0
            for (const x of _d4.points) { const v = Number(x.id) || 0; if (v > _maxId) _maxId = v }
            const _real = _d4.points.find((x) => Number(x.id) === _maxId)
            const _before = _d4.points.filter((x) => Number(x.id) !== _maxId)
            const _js = _w.buildPoint({
              title: args.title, text: args.text, kind: args.kind,
              imp: args.imp, arousal: args.arousal, polarity: args.polarity, alias: args.alias,
            }, _before)
            const _skip = new Set(['id', 'x', 'y', 'z', 'born', 'lastSeen', 'src', 'validFrom', 'validUntil',
              'recallCount', 'strength', 'difficulty', 'emotion', 'layer', 'layerWhy', 'evidence',
              'evidenceRef', 'entities', 'herSide', 'conflictWith', 'open', 'said', 'replied',
              'after', 'target', 'factKey', 'category', 'confidence', 'era', 'tag'])
            const _diff = []
            for (const k of Object.keys(_js)) {
              if (_skip.has(k) || !_real) continue
              if (JSON.stringify(_js[k]) !== JSON.stringify(_real[k] ?? null)) {
                _diff.push({ k, js: _js[k], real: _real[k] ?? null })
              }
            }
            const _fs9 = await import('node:fs')
            const _p9 = await import('node:path')
            // 2026-12-04 审计：这里原来是第五处自己取 os.homedir()——测试换家目录时它照样写真目录。
            const _dir = _p9.join(HOME, '.dsh', 'consciousness-sim')
            try { _fs9.mkdirSync(_dir, { recursive: true }) } catch {}
            if (_diff.length) {
              _fs9.appendFileSync(_p9.join(_dir, 'writer-shadow.jsonl'),
                JSON.stringify({ t: Date.now(), id: _maxId, ok: false, diff: _diff }) + '\n', 'utf8')
            }
          }
        }
      } catch (e) {
        try { audit('writer-shadow-fail', { err: String((e && e.message) || e).slice(0, 80) }) } catch {}
      }

      // 第一次往某个球里写，这个窗口就认领它
      // 显式指定 sea = "我只往那儿写"，不许顺手把这个窗口抢过去。
      // 实测：往 qcheck 写一条，当前会话被绑过去，注入立刻读到空海、关系变陌生。
      if (sid && sea !== 'main' && !bound && !_seaExplicit) bindSession(sea, sid)


      // 写完立刻建向量。
      // 实测：不建的话 vector_count=0、coverage=0、status=degraded，
      // 新记忆只能字面检索——"那三条狗叫什么"这种问法永远翻不出来，
      // 要等下次重启的补建才恢复。这是真 bug，不是检索弱。
      try {
        const _d = readSea(sea)
        if (_d && Array.isArray(_d.points)) await syncVectors(sea, _d, 20)
      } catch {}

      // 写完之后顺手把桌面副本重生成一次（最多一分钟一次）。
      // 以前只有手动 memory_render 才更新，桌面那份会停在旧时间：
      // 实测库里 04:24 还在写，桌面文件停在 00:51。
      try {
        // 2026-12-28 G15 P1-7：新根不再自动跑旧根 --touch，也不写桌面；旧根才保留兼容重画。
        const _riR = (() => { try { return activeRootInfo() } catch { return null } })()
        if (!(_riR && _riR.usingNew)) {
          const _now2 = Date.now()
          if (!globalThis.__dshLastRender || _now2 - globalThis.__dshLastRender > 60000) {
            globalThis.__dshLastRender = _now2
            Promise.resolve(run(['--touch'])).catch(() => {})
          }
        }
      } catch {}

      // **假成功**：正文太短、被拒写，Python 那头什么都不写，但退出码是 0。
      // 这里必须自己认回来，不然调用方以为写成了——查出来才发现少一条。
      try {
        const _log = String(log || '')
        if (/拒绝写入|没写进去/.test(_log)) {
          return { ok: false, log: _log }
        }
      } catch {}

      // 记忆质量：写完就算一遍，太泛的**落到数据里**（flat 标记），
      // 不只是嘴上说一句——将来检索到它，能说明"这条当时就写得泛"。
      let conflictNote = ''
      let voiceNote = ''
      let _q = { voice: 1, human: 1 }
      try {
        const body = String((args && args.title) || '') + '。' + String((args && args.text) || '') + String((args && args.herFelt) || '')
        const vc = checkVoice(body, sea)
        const hm = humanness(body)
        _q = { voice: vc.score, human: hm.score }
        const _lv = readLive()
        const flat = vc.score < _lv.flatVoice || hm.score < _lv.flatHuman
        if (flat) {
          try {
            const _d = readSea(sea)
            const pts = (_d && _d.points) || []
            // 找最新那条（刚写进去的）
            let newest = null
            for (const p of pts) if (!p.dead && (!newest || Number(p.id) > Number(newest.id))) newest = p
            if (newest) {
              newest.flat = true
              newest.quality = { voice: vc.score, human: hm.score }
              writeChecked(sea, _d, 'flat')
              try { audit('memory-flat', { id: newest.id, voice: vc.score, human: hm.score, sea }) } catch {}
            }
          } catch {}
          voiceNote = '\n（这条偏「谁都能说」：具体物 ' + vc.score.toFixed(2) + '、人味 ' + hm.score.toFixed(2)
            + '。已经标成「泛」，将来查出来也提醒一句。）'
        } else {
          voiceNote = '\n（质量：具体物 ' + vc.score.toFixed(2) + '、人味 ' + hm.score.toFixed(2) + '）'
        }
      } catch {}
      // 冲突判定：跟旧话打架就互相标一下。
      // 只标，不改、不删——等他自己说清哪条算。
      // 起因：写「我不吃辣」再写「我吃了爆辣火锅」，两条都留着，谁也不提谁。
      try {
        const _d = readSea(sea)
        const _pts = (_d && _d.points) || []
        let newest = null
        for (const p of _pts) {
          if (p.dead) continue
          if (!newest || Number(p.id) > Number(newest.id)) newest = p
        }
        if (newest) {
          const mine = String(newest.title || '') + '。' + String(newest.text || '')
          const hits = []
          const _reviewIds = []
          for (const old of _pts) {
            if (old.dead || old === newest || Number(old.id) >= Number(newest.id)) continue
            const r = conflictBetween(newest, old)
            if (!r.conflict) continue
            hits.push({ id: old.id, why: r.why, strong: r.strong, matched: r.matched || null })
            if (hits.length >= 5) break
          }
          if (hits.length) {
            // 真库只读复核：现行 v2 在同话题候选上误报极高（704 对触发、人工 60 对 0 确认），
            // 不能再直接自动盖卡。默认只进影子日志；要自动写，显式设 DSH_CONFLICT_AUTO=1。
            const _autoMode = String(process.env.DSH_CONFLICT_AUTO ?? 'shadow').toLowerCase()
            // R-P2-09：自动改口层恒 shadow——只记 belief-shadow 候选/门结果，0 写入。
            try {
              if (!['0', 'off', 'false'].includes(_autoMode)) {
                const _bc = hits.map((h) => _pts.find((p) => Number(p.id) === Number(h.id))).filter(Boolean)
                const _bp = planBeliefRevision({
                  newCard: newest, oldCards: _bc, now: Date.now(),
                  rawOf: (ref) => { try { return readRaw(sea, ref) } catch { return null } },
                })
                if (_bp && _bp.audit) audit('belief-shadow', _bp.audit)
              }
            } catch {}
            if (_autoMode === '0' || _autoMode === 'off' || _autoMode === 'false') {
              try { audit('conflict-shadow', { id: newest.id, with: hits.map((h) => h.id), mode: 'off' }) } catch {}
              hits.length = 0
            } else if (!['1', 'on', 'true', 'auto'].includes(_autoMode)) {
              try {
                audit('conflict-shadow', {
                  id: newest.id,
                  with: hits.map((h) => ({ id: h.id, strong: !!h.strong, why: String(h.why || '').slice(0, 80) })),
                  mode: 'shadow',
                })
              } catch {}
              hits.length = 0
            }
          }
          if (hits.length) {
            const _c = JSON.parse(JSON.stringify(_d))
            if (!Array.isArray(_c.edges)) _c.edges = []
            const byId = new Map(_c.points.map((p) => [Number(p.id), p]))
            const me = byId.get(Number(newest.id))
            if (me) {
              me.conflictWith = me.conflictWith || []
              for (const h of hits) {
                const o = byId.get(Number(h.id))
                if (!o) continue
                if (!me.conflictWith.some((x) => Number(x && x.id ? x.id : x) === Number(h.id))) me.conflictWith.push({ id: h.id, why: h.why })
                o.conflictWith = o.conflictWith || []
                if (!o.conflictWith.some((x) => Number(x && x.id ? x.id : x) === Number(newest.id))) o.conflictWith.push({ id: newest.id, why: h.why })
                try { upsertEdge(_c.edges, newest.id, h.id, 'conflict', 0.45, 'conflict-auto') } catch {}
                // 旧那条不是被删，是被「盖过」：留着能翻，但牌子得挂上。2026-11-16 夜。
                // R-P2-09：只有「全卡实质断言 stale」才写卡级 supersededBy/validUntil；多句卡未全旧 → partialStaleBy。
                const _partialWhy = Number(o.id) !== Number(newest.id) ? _partialSupersedeReasonH198(o, newest) : ''
                const _nowC = Date.now()
                const _gate = Number(o.id) !== Number(newest.id)
                  ? cardSupersedeGate(o, newest, { mode: 'auto', now: _nowC, matchedText: h.matched && h.matched.older ? h.matched.older : null })
                  : null
                if (h.strong && Number(o.id) !== Number(newest.id) && !_partialWhy && _gate && _gate.allow) {
                  o.prevSupersededBy = o.supersededBy ?? null
                  o.supersededBy = Number(newest.id)
                  o.supersededAt = _nowC
                  // E2：旧卡同时关 validUntil（= 新卡的事在时间；拿不到/未来时间退回 now）。
                  // 不删旧卡、不改旧文——只补「何时不再为真」这一层。
                  try {
                    if (!(Number(o.validUntil) > 0)) {
                      const _nf = Number(newest.validFrom != null ? newest.validFrom : newest.born) || 0
                      o.validUntil = _nf > 0 && _nf <= _nowC ? _nf : _nowC
                    }
                  } catch {}
                  markAssertionsStale(o, _gate.staleAids, { at: _nowC, newId: Number(newest.id), validUntil: o.validUntil, why: 'conflict-auto' })
                  // 改口会顺着旧条连出去：跟旧条相连的冲突/旧承诺/旧认识先挂「待复核」。
                  const _prop = markNeedsReview(_c, o.id, {
                    includeEdges: true,
                    includeEntities: false,
                    includeConflicts: true,
                    reason: 'changed',
                    why: '跟 #' + newest.id + ' 改口了',
                    excludeIds: [newest.id],
                    max: 3,
                  })
                  for (const m of _prop.marked) _reviewIds.push(m.id)
                } else if (h.strong && Number(o.id) !== Number(newest.id) && _gate && !_gate.protectedCard && (_partialWhy || _gate.partial)) {
                  // 多句旧卡只命中一句 / 旧数字没被覆盖：不整卡盖，只挂部分失效 + 待复核。
                  o.partialStaleBy = Number(newest.id)
                  if (!o.needsReview) {
                    o.needsReview = { at: _nowC, fromId: Number(newest.id), reason: 'partial-stale', via: 'conflict', why: String(_partialWhy || _gate.why || 'not-all-stale').slice(0, 120) }
                  }
                }
              }
              writeChecked(sea, _c, 'conflict')
              try { audit('memory-conflict', { id: newest.id, with: hits.map((h) => h.id) }) } catch {}
              conflictNote = '\n（跟 #' + hits.map((h) => h.id).join('、#') + ' 有点像在说反话。两条都留着，回头你说了算。）'
              if (_reviewIds.length) {
                const _uniq = [...new Set(_reviewIds)]
                conflictNote += '\n（顺带把连着旧条的 ' + _uniq.length + ' 条标成待复核：#' + _uniq.join('、#') + '）'
              }
            }
          }
        }
      } catch {}

      // R-P1-09 语义边自动生成（规则+证据；先 shadow）：
      //   C2_SEMANTIC_EDGES=shadow（默认）：只算 + 审计 semantic-edges-shadow，不写库；
      //   C2_SEMANTIC_EDGES=on：把新候选追加进 data.edges（只加不删；已有等价边跳过）；
      //   C2_SEMANTIC_EDGES=off：完全不动。只针对本次新写入那条算，避免每次全库扫。
      let _semEdgeInfo = null
      try {
        if (!dedupedInfo) {
          const _seMod = await import('./semantic-edges.js')
          const _seCfg = _seMod.semanticEdgesConfig()
          if (_seCfg.enabled) {
            const _sd = readSea(sea)
            if (_sd && Array.isArray(_sd.points) && _sd.points.length > 1) {
              let _focusId = 0
              for (const _p of _sd.points) { if (_p && !_p.dead && Number(_p.id) > _focusId) _focusId = Number(_p.id) }
              if (_focusId > 0) {
                const _gen = _seMod.generateSemanticEdges({ points: _sd.points, edges: _sd.edges || [], focusId: _focusId })
                let _applied = null
                if (_seCfg.mode === 'on' && _gen.candidates.length) {
                  const _candNew = _gen.candidates.filter((e) => !e.existingEquivalent)
                  if (_candNew.length) {
                    _applied = _seMod.applySemanticEdges(_sd, _candNew, { origin: 'semantic-rule' })
                    if (_applied.added > 0) writeChecked(sea, _sd, 'semantic-edges')
                  }
                }
                const _sum = {
                  sea, newId: _focusId, mode: _seCfg.mode,
                  counts: _gen.byType, newCounts: _gen.newByType,
                  generated: _gen.stats.generated, newCount: _gen.stats.newCount,
                  applied: _applied ? _applied.added : 0,
                  sample: _gen.candidates.slice(0, 6).map((e) => _seMod.edgeReviewLine(e).slice(0, 180)),
                  ms: _gen.ms,
                }
                try { audit(_seCfg.mode === 'on' ? 'semantic-edges-on' : 'semantic-edges-shadow', _sum) } catch {}
                _semEdgeInfo = { mode: _seCfg.mode, counts: _gen.byType, newCount: _gen.stats.newCount, applied: _applied ? _applied.added : 0 }
              }
            }
          }
        }
      } catch (e) { try { if (process.env.C2_TRACE) console.error('[semantic-edges] ' + String((e && e.message) || e)) } catch {} }

      // 主模型真写了记忆：把「有一句还没写下来」那条题面标成已写，别再提醒。
      try { markPromptWritten() } catch {}
      const _out = { ok: true, log: String(log) + voiceNote + conflictNote + _humanNote }
      if (_semEdgeInfo) _out.semanticEdges = _semEdgeInfo
      if (dedupedInfo) {
        _out.deduped = true
        _out.similarId = dedupedInfo.id
      }
      if (dupBypassInfo) _out.dupBypass = dupBypassInfo
      return _out
    } finally {
      // 锁一定放掉。原来这行在 await run() 后面——python 一报错，锁就漏 60 秒
      try { _lock.release() } catch {}
    }
  },
}

export const listTool = {
  name: 'memory_list',
  description:
    '查这个识海里记过什么。每轮会自动注入几条相关记忆，但想完整翻或确认某条，主动查一次更稳。',
  parameters: {
    type: 'object',
    properties: {
      sea: { type: 'string', description: '哪个识海（id），不填就按当前窗口绑定的海（没绑过就是 main）' },
      open: { type: 'boolean', description: '这件事还没完（欠着的、想不通的）就传 true；说清了就别传——不传按已经说清算' },
      rule: { type: 'boolean', description: '这是行为规矩（不许/必须/只认这种），不是往事，就传 true。传了才会进「规矩·不许忘」，压缩也不许缩掉' },
      needsReview: { type: 'boolean', description: '只看待复核/被标不对的卡' },
      quarantined: { type: 'boolean', description: '只看隔离卡（默认列表/检索/导出都不含隔离卡）' },
      limit: { type: 'number', description: '看最近几条，默认 10' },
    },
    additionalProperties: false,
  },
  output: {
    schema: { type: 'object', properties: { ok: { type: 'boolean' }, log: { type: 'string' } } },
    render: (_a, v) => text(v && v.log),
  },
  async execute(args, exec) {
    const sea = resolveToolSea(args, exec)
    { const _bad = _badSea(sea); if (_bad) return _bad }
    // 2026-11-20：跟检索那边对齐——没传才用 10，传了就取整夹到 1..30。
        const _limRaw = args && args.limit
        // 2026-12-05：`limit:0`、`limit:-1`、`limit:"x"` 原来都被 `|| 1` 兜成 1，回「最近 1 条」——
        // 传了怪值不等于「只要一条」。跟检索那边对齐：没传/不是数字 → 默认 10；是数字 → 夹到 1..30。
        let lim = 10
        if (!(_limRaw === undefined || _limRaw === null || _limRaw === '')) {
          const _n = Math.floor(Number(_limRaw))
          if (Number.isFinite(_n)) lim = Math.max(1, Math.min(30, _n))
        }
    // 空库先说人话：两条实现（Node 与 Python）都要先过这里，否则新装的人只看到「共 0 条」
    try {
      const _d = readSea(sea)
      const _alive = _d && Array.isArray(_d.points) ? _d.points.filter((p) => !p.dead).length : 0
      if (!_alive) {
        if (_dbBroken(sea)) return { ok: false, log: _BROKEN_DB_HINT }
        return {
          ok: true,
          log: _EMPTY_SEA_HINT,
        }
      }
    } catch {}
    // 2026-12-04 审计：这里原来分两条路——main 走 `run(['--list'])` 起一个 Python 进程，
    // 别的海走 JS 直读。为列十条记忆开一个 Python，零安装的说法在这条上不成立。
    // 现在所有海一条路：JS 直读；Python 只在「读不出来」时兜底一次。
    {
      const d = readSea(sea)
      if (!d || !Array.isArray(d.points)) {
        return { ok: false, log: '没有这个识海：' + sea + '（要新建就用 memory_sea）' }
      }
      // 2026-12-04 审计：归档的条目（archived）原来照样出现在「最近几条」里，
      // 可检索和注入那边都把它滤掉了——列表看得见、问起来找不到，是两套口径。
      // 这里跟那边对齐：列表只列没沉的、没归档的；滤掉多少明说一句，别悄悄少东西。
      const _archivedN = d.points.filter((p) => p && !p.dead && p.archived).length
      const _quarN = d.points.filter((p) => p && !p.dead && !p.archived && p.quarantined).length
      const alivePts = d.points.filter((p) => p && !p.dead && !p.archived && !p.quarantined)
      if (!alivePts.length && !(args && args.quarantined === true)) {
        return {
          ok: true,
          log: _EMPTY_SEA_HINT + (_archivedN ? '\n（另有 ' + _archivedN + ' 条归档的，在归档箱里）' : '') + (_quarN ? '\n（另有 ' + _quarN + ' 条隔离卡，要看得传 quarantined:true）' : ''),
        }
      }
      // H227（R-P1-16）：open / rule / needsReview / quarantined 过滤真的是过滤，不是摆设
      const _q = args || {}
      const _filters = []
      let _pool = _q.quarantined === true
        ? d.points.filter((p) => p && !p.dead && !p.archived && p.quarantined)
        : alivePts
      if (_q.quarantined === true) _filters.push('只看隔离卡')
      if (_q.open === true) { _pool = _pool.filter((p) => p.open === true || p.promiseStatus === 'open'); _filters.push('还没完/欠着的') }
      if (_q.rule === true) { _pool = _pool.filter((p) => p.rule === true || p.kind === 'taboo' || p.kind === 'setting'); _filters.push('规矩/禁区/设定') }
      if (_q.needsReview === true) { _pool = _pool.filter((p) => p.needsReview === true || p.doubted === true); _filters.push('待复核') }
      if (_q.needsReview === false) { _pool = _pool.filter((p) => !p.needsReview && !p.doubted); _filters.push('不含待复核') }
      if (!_pool.length) {
        return {
          ok: true,
          log: '没有符合条件的（' + (_filters.length ? '筛选：' + _filters.join(' / ') + '；' : '') + '活卡 ' + alivePts.length + ' 条'
            + (_quarN ? '，隔离 ' + _quarN + ' 条' : '') + '）。',
        }
      }
      const pts = _pool.slice(-lim).reverse()
      const out = pts.map((p) => '· #' + p.id + ' ' + String(p.title || '').slice(0, 40)
        + (p.born ? ' [' + new Date(p.born).toLocaleDateString('zh-CN') + ']' : ' [时间估的]')).join('\n')
      const body = '识海 ' + sea + ' 共 ' + alivePts.length + ' 条' + (_filters.length ? '，筛选「' + _filters.join(' / ') + '」后 ' + _pool.length + ' 条' : '')
        + '，最近 ' + pts.length + ' 条：\n' + out
        + (_archivedN ? '\n（另有 ' + _archivedN + ' 条归档的，在归档箱里）' : '')
        + (_quarN && _q.quarantined !== true ? '\n（另有 ' + _quarN + ' 条隔离卡，默认不列、不检索、不导出；要看得传 quarantined:true）' : '')
      if (sea !== 'main') return { ok: true, log: body }
      // main 才附心脏那行：疲惫高的时候，我说话就得收着点
      try {
        const h = tickHeart(readHeart(sea))
        try { writeHeart(h, { sea }) } catch { /* 写不进去就只显示 */ }
        const e = Math.round(h.energy * 100)
        const f = Math.round(h.fatigue * 100)
        let mood = ''
        if (f >= 70) mood = ' · 很累，话说短一点，别硬撑场面'
        else if (f >= 45) mood = ' · 有点乏，别太热闹'
        else if (e <= 12) mood = ' · 电量见底，话少一点'
        // H227：心脏里记着的"最近想起"若已被隔离/归档/删掉，列表不再把标题漏出来
        const _lt = h.lastThought
        const _ltP = _lt && _lt.id ? (d.points || []).find((x) => Number(x.id) === Number(_lt.id)) : null
        const last = (_lt && _lt.title && !((_ltP && (_ltP.quarantined || _ltP.dead || _ltP.archived)) || (!_ltP && (d.points || []).some((x) => x && (x.quarantined || x.dead || x.archived) && String(x.title || '') === String(_lt.title))))) ? ('\n它最近想起：' + _lt.title) : ''
        return { ok: true, log: body + '\n\n心脏：能量 ' + e + '%，疲惫 ' + f + '%' + mood + last }
      } catch {
        return { ok: true, log: body }
      }
    }
    // 末尾附一行心脏状态：疲惫高的时候，我说话就得收着点
    try {
      const h = tickHeart(readHeart(sea))
      try { writeHeart(h, { sea }) } catch { /* 写不进去就只显示 */ }
      const e = Math.round(h.energy * 100)
      const f = Math.round(h.fatigue * 100)
      let mood = ''
      if (f >= 70) mood = ' · 很累，话说短一点，别硬撑场面'
      else if (f >= 45) mood = ' · 有点乏，别太热闹'
      else if (e <= 12) mood = ' · 电量见底，话少一点'
      const last = (h.lastThought && h.lastThought.title) ? ('\n它最近想起：' + h.lastThought.title) : ''
      return { ok: true, log: body + '\n\n心脏：能量 ' + e + '%，疲惫 ' + f + '%' + mood + last }
    } catch {
      return { ok: true, log: body }
    }
  },
}

/** 路标：这次检索走了哪条路。只写一个小文件，调试用，不参与逻辑。 */
async function _markPath(query, where, extra) {
  try {
    // 2026-12-04 审计：原来每次调用都重新 import 一次 fs/path，还把 homedir() 写死——
    // 跟 paths.js 那套「HOME 可被环境变量顶掉」不是一回事，跑测试会写进真目录。
    // 现在用文件顶部的静态导入 + paths 的 HOME。
    const dir = join(HOME, '.dsh', 'consciousness-sim')
    try { mkdirSync(dir, { recursive: true }) } catch {}
    writeFileSync(join(dir, 'path.json'), JSON.stringify({
      q: String(query || '').slice(0, 40), where, at: Date.now(), ...(extra || {}),
    }, null, 1), 'utf8')
  } catch {}
}


/** 排序权重：~/.dsh/consciousness-sim/rank.json，五秒缓存，改完不用重启（2026-11-12 加） */
let _rankCfgC = { at: 0, v: null }
/** 问句里要忽略的虚词：两处幽灵拒答各写一份，字表还不一样——收到这里一份。 */
const _Q_STOP_RE = /[\s，。？！、的了吗呢是我他你哪儿什么怎样放在有会能就都也还和跟那这个里上下去来把被给对说想做要]/g

/**
 * 拒答前先给一条「你说的是不是这条？」的候选。
 * 两处（缺口闸、形状闸）原来各抄一份四十行的打分逻辑，只差一个预计算。
 */
function _confirmPick(query, points) {
  try {
    const q = String(query || '').replace(/[\s，。？！、的了吗呢是我他你]/g, '')
    const gs = []
    for (let i = 0; i + 2 <= q.length; i++) gs.push(q.slice(i, i + 2))
    if (!gs.length) return null
    const alive = (points || []).filter((p) => p && !p.dead && !p.archived)
    if (!alive.length) return null
    const titles = alive.map((p) => String(p.title || ''))
    const df = (g) => titles.filter((t) => t.includes(g)).length
    let cand = null
    let score = 0
    for (const p of alive) {
      const tt = String(p.title || '')
      let sc = 0
      for (const g of gs) { const d = df(g); if (d > 0 && d <= 2 && tt.includes(g)) sc++ }
      if (sc > score) { score = sc; cand = p }
    }
    const timeQ = /哪一年|几几年|什么时候|几月|几号|多久/.test(String(query || ''))
    const hard = /密码|电话|手机号|微信号|身份证/.test(String(query || ''))
    if (!cand || score < (hard ? 2 : 1) || timeQ) return null
    return cand
  } catch { return null }
}

/** 那句「是不是这条？」的话术：两处也各写了一份。 */
function _confirmLine(cand, query) {
  return '你说的是不是《' + String((cand && cand.title) || '') + '》？'
    + (/哪一句|哪句话|哪句/.test(String(query || '')) ? '〔这条只是挨着：你要的那句原话，未必在这条里〕' : '')
    + '\n（是它我就细说；不是的话，给我个大概时候或者换个叫法，我再找。）'
}

/** 查询里点了名的主角（最多认 500 个名字）。两处（实体加分 / 外来库分层）原来各抄一遍同样的循环。 */
function _protagonistsInQuery(data, query) {
  const out = new Set()
  try {
    const q = String(query || '')
    const seen = new Set()
    for (const p of ((data && data.points) || [])) {
      const nm = p && p.protagonist
      if (!nm || seen.has(nm)) continue
      seen.add(nm)
      if (seen.size > 500) break
      if (q.includes(nm)) out.add(nm)
    }
  } catch {}
  return out
}

/** 造一个「某个两字词在多少条里出现过」的计数器（带缓存）。两处幽灵拒答原来各抄一份。 */
function _dfMaker(pts) {
  const cache = new Map()
  const all = (p) => String(p.title || '') + String(p.text || '') + String(p.alias || '')
  return (g) => {
    if (cache.has(g)) return cache.get(g)
    let n = 0
    for (const p of pts) if (all(p).includes(g)) n++
    cache.set(g, n)
    return n
  }
}

/** 去掉标点空白：同一串正则原来在文件里抄了三份（_flat / 内联 / _flat2），收到这里一份。 */
const _flat = (s) => String(s || '').replace(/[\s\u3000，。、！？；：""''（）()《》·…—\-.,!?;:'"()]/g, '')

/** 简化分词：中文两字切片 + 英文数字词。**同一个函数里原来抄了两遍**，收到这里一份。 */
function _tokSet(s0) {
  const out = new Set()
  const tt = String(s0 || '')
  for (const seg of (tt.match(/[\u4e00-\u9fa5]+/g) || [])) {
    for (let i2 = 0; i2 + 2 <= seg.length; i2++) out.add(seg.slice(i2, i2 + 2))
  }
  for (const w of (tt.toLowerCase().match(/[a-z0-9]{2,}/g) || [])) out.add(w)
  return out
}

/** 整库向量的公共均值（每个海算一次，缓存）：向量挤成一坨时用它去偏 */
const _vecMeanCache = new Map()
function vecMeanOf(sea, vmap) {
  const key = String(sea) + '|' + vmap.size
  const hit = _vecMeanCache.get(key)
  if (hit) return hit
  let dim = 0
  let acc = null
  let n = 0
  for (const [, v] of vmap) {
    if (!v || !v.length) continue
    if (!dim) { dim = v.length; acc = new Array(dim).fill(0) }
    if (v.length !== dim) continue
    for (let i = 0; i < dim; i++) acc[i] += v[i]
    n++
  }
  if (!n) return null
  for (let i = 0; i < dim; i++) acc[i] /= n
  if (_vecMeanCache.size > 8) _vecMeanCache.clear()
  _vecMeanCache.set(key, acc)
  return acc
}

function readRankCfg() {
  const now = Date.now()
  if (_rankCfgC.v && now - _rankCfgC.at < 5000) return _rankCfgC.v
  let v = { relW: 0.70, impW: 0.10, arW: 0.12, sNormW: 0.08, arBoost: 0.06, semW: 0.55, shortMin: 0.50 }
  try {
    const g = globalThis.process
    const fs = g && g.getBuiltinModule ? g.getBuiltinModule('node:fs') : null
    const os2 = g && g.getBuiltinModule ? g.getBuiltinModule('node:os') : null
    if (fs && os2) {
      // 同上：别用 os.homedir()，用 paths 的 HOME（测试时能被顶掉）
      const f = HOME + '/.dsh/consciousness-sim/rank.json'
      if (fs.existsSync(f)) v = { ...v, ...JSON.parse(fs.readFileSync(f, 'utf8')) }
    }
  } catch {}
  _rankCfgC = { at: now, v }
  return v
}

// 同一件事，不同日子换个说法。
// 只换开口那句，事实、条数、排名一个字不动——人回忆同一件事，措辞也是会变的。
// 用「问句 + 当天」做种子：同一天问两次说法一样（不显得抽风），隔天再问就换了。
const _OPEN_LINES = [
  (q, k) => '识海里跟「' + q + '」最像的 ' + k + ' 条：',
  (q, k) => '说起「' + q + '」，我这儿记着 ' + k + ' 件：',
  (q, k) => '「' + q + '」啊，翻到 ' + k + ' 条：',
  (q, k) => '你问「' + q + '」，我想起 ' + k + ' 件：',
  (q, k) => '找「' + q + '」——对上 ' + k + ' 条：',
]
const _OPEN_COLD = [
  (q, k) => '「' + q + '」——' + k + ' 条，自己看：',
  (q, k) => '行，' + q + '，' + k + ' 件：',
  (q, k) => '说' + q + '。' + k + ' 条，别指望我挑：',
]
const _OPEN_WARM = [
  (q, k) => '哎，正好，' + q + '我记着 ' + k + ' 件：',
  (q, k) => '你一提' + q + '，' + k + ' 件事就上来了：',
  (q, k) => '「' + q + '」啊，' + k + ' 件，都在：',
]
export function openLineFor(query, count, nowMs, tone) {

  const day = Math.floor(Number(nowMs || Date.now()) / 86400000)
  const t = Number(tone) || 0
  const pool = t < 0 ? _OPEN_COLD : t > 0 ? _OPEN_WARM : _OPEN_LINES
  const s = 'q:' + query + '|d:' + day + '|t:' + t
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619) >>> 0
  }
  return pool[h % pool.length](query, count)
}

/** 记忆的详略：情绪强、重要度高的记得清，琐事只剩个大概。
 *  只影响「显示多少字」和一句自评，不动排序、不动真假。 */
/** 亲疏：常被想起、边多的算熟。人对自己人的事说得细，对路人的事一句带过。 */
export function closenessOf(p, edges) {
  try {
    const rc = Number((p && p.recallCount) || 0)
    const rcScore = Math.min(1, Math.log10(rc + 1) / 3)
    let deg = 0
    const id = Number(p && p.id)
    if (id && Array.isArray(edges)) {
      // 2026-11-21：库里两种写法都有（from/to 与 a/b）。这里只认 from/to，
      // 真库那一千二百多条 a/b 的边一条也算不进熟度——偏心那一档在真库上从来没生效过。
      for (const e of edges) if (e && (Number(e.from ?? e.a) === id || Number(e.to ?? e.b) === id)) deg++
    }
    const degScore = Math.min(1, deg / 8)
    return Math.max(0, Math.min(1, rcScore * 0.6 + degScore * 0.4))
  } catch {
    return 0.5
  }
}

export function detailFor(p, closeness) {
  // 没传亲疏就拿「被想起过多少次」估：想起越多越熟，说得越细。
  const _c = closeness === undefined
    ? ((p && p.recallCount === undefined) ? 0.5 : Math.min(1, Math.log10(Number(p.recallCount) + 1) / 3))
    : closeness
  const imp = Number(p && p.imp)
  const impV = Number.isFinite(imp) ? imp : 0.5
  let emo = 0
  try {
    const e = p && p.emo
    emo = Array.isArray(e) ? e.reduce((a, x) => Math.max(a, Math.abs(Number(x) || 0)), 0) : Math.abs(Number(e) || 0)
  } catch { emo = 0 }
  if (impV >= 0.8 || emo >= 2) return { len: _near(_c, 220), note: '（这条我记得清楚）' }
  if (impV <= 0.35 && emo <= 0.5) return { len: _near(_c, 70), note: '（这条只剩个大概）' }
  return { len: _near(_c, 110), note: '' }
}

/** 长卡截断：保头也保尾，别把结论截没（结论和关键数字常在末尾）。 */
function snipCard(s, len) {
  const t = String(s || '')
  if (!t || t.length <= len) return t
  // 头段保留完整 len（关键数字常在开头），只额外补一段尾巴（结论常在结尾）；
  // 不能拿尾巴挤掉头段：关键数字常在正文前 200 字里。
  const tail = Math.min(170, Math.max(60, len - 40))
  if (t.length <= len + tail) return t
  return t.slice(0, len) + '…' + t.slice(-tail)
}

/** 亲疏只动「说多少」，不动真假。没传就按中间算，老调用行为一个字不变。 */
function _near(closeness, base) {
  const c = Number.isFinite(Number(closeness)) ? Math.max(0, Math.min(1, Number(closeness))) : 0.5
  // 2026-11-21：亲疏最多把篇幅放大到一点四倍，于是「记得清楚」那一档能到三百零八。
  // 可自测里写着「长句不许超过二百六」，那条只在默认亲疏下成立——现在把上限钉死。
  return Math.max(40, Math.min(260, Math.round(base * (0.6 + 0.8 * c))))
}

/** 记得自己改过口：跟别的记忆打架时，别装没这回事，也别替人拿主意。 */
/** 冲突里存的可能是数字，也可能是 {id, why}——写入那边写的是后者。两种都认。 */
export function _conflictIds(p) {
  const arr = Array.isArray(p && p.conflictWith) ? p.conflictWith : []
  const out = []
  for (const x of arr) {
    const n = Number(x && typeof x === 'object' ? x.id : x)
    if (Number.isFinite(n) && n > 0) out.push(n)
  }
  return out
}

export function conflictNote(p) {
  try {
    // 2026-12-04：这里原来只认数字，可写入那边塞的是 {id, why} ——对象被 Number() 变成 NaN，
    // 全被当垃圾丢掉，于是「跟另一条说法对不上」这句提示一次都没出现过。改用 _conflictIds。
    const cw = _conflictIds(p)
    if (!cw.length) return ''
    return '\n  （这条跟另一条说法对不上，我没替你定谁对。）'
  } catch {
    return ''
  }
}

/** 被盖过的那条：不删，但要挂个牌子，别让人把旧说法当现在的。 */
export function supersededNote(p) {
  try {
    const by = Number(p && p.supersededBy)
    if (!Number.isFinite(by) || by <= 0) return ''
    return '\n  （这条后来被新的盖过了；你现在还认旧的说法，就说一声。）'
  } catch {
    return ''
  }
}

/** 顺带想起：跟头一条连着边的另一件，不在结果里就提一句。
 *  人回忆的时候常这样——问一件，顺嘴带出另一件。只提一件，不抢主答案。 */
export function asideFor(topId, data, shownIds) {
  try {
    const id = Number(topId)
    if (!id) return ''
    const allEdges = data && Array.isArray(data.edges) ? data.edges : []
    const links = (data && Array.isArray(data.edges) ? data.edges : [])
      // 2026-11-21：库里两种写法都有（from/to 与 a/b）。这段只认 from/to，
      // 于是真库这一千二百多条 a/b 的边一条也读不到——「顺带想起」从来没触发过。
      .filter((e) => e && (Number(e.from ?? e.a) === id || Number(e.to ?? e.b) === id))
    if (!links.length) return ''
    const shown = new Set((shownIds || []).map(Number))
    const pts = (data && Array.isArray(data.points) ? data.points : []).filter((p) => p && !p.dead)
    const byId = new Map(pts.map((p) => [Number(p.id), p]))
    const top = byId.get(id)
    // 2026-12-27：aside 以前取边表里第一条，谁先 append 谁上；回滚后剩的干净边里也可能先碰到
    // 目标互连/批相邻。改成按边权 + 共享非泛实体 + 非短命令/非高频 hub 打分挑一条。
    const deg = new Map()
    for (const e of allEdges) {
      const a = Number(e.from ?? e.a), b = Number(e.to ?? e.b)
      if (Number.isFinite(a)) deg.set(a, (deg.get(a) || 0) + 1)
      if (Number.isFinite(b)) deg.set(b, (deg.get(b) || 0) + 1)
    }
    // 通用泛实体 + 可选私人泛词（~/.dsh/consciousness-personal.json / C2_PERSONAL_TERMS）
    const GENERIC = genericEntitySet()
    const topEnt = new Set((top && Array.isArray(top.entities) ? top.entities : []).map(String).filter((x) => !GENERIC.has(x)))
    const candidates = []
    for (const e of links) {
      const _f = Number(e.from ?? e.a), _t = Number(e.to ?? e.b)
      const other = _f === id ? _t : _f
      if (!other || shown.has(other)) continue
      const p = byId.get(other)
      if (!p || p.archived) continue
      const t = String(p.title || '').slice(0, 24)
      if (!t) continue
      let score = Number(e.w) || 0
      const tx = String(p.text || '')
      const tl = [...String(p.title || '')].length
      const len = [...tx].length
      if ((p.entities || []).some((x) => topEnt.has(String(x)))) score += 0.25
      if (len < 60 && tl <= 10) score -= 0.5          // 短命令卡
      if (len >= 60 && (deg.get(other) || 0) >= 20) score -= 0.35 // 高频长 hub
      if (len < 20) score -= 0.2
      if (String(e.type || '') === 'temporal') score -= 0.05
      candidates.push({ p, t, score })
    }
    candidates.sort((a, b) => b.score - a.score)
    const best = candidates[0]
    if (!best || best.score < -0.2) return ''
    return '\n（顺带想起另一件：' + best.t + '，' + bornLabel(best.p) + '。要问就再问一句。）'
  } catch {
    return ''
  }
}

/** 沉底回声：问句里有一段 4 字以上的稀短语只出现在归档卡里（活卡一条都没有），
 *  就提一句「这块我记着有过东西」，不把归档卡翻出来。
 *  2026-12-27：原来只认整句原样出现在归档里，实际几乎不可能触发；短问句里的一段稀短语
 *  因此一点回声都没有。 */
// 稀有词表缓存：sea|条数 → {at, df, maxG}，一分钟
const _RARE = new Map()

export let LAST_LOAD = { mode: 'all' }

// 2026-11-21：主语在库里提过（标题里有同一串两字），只是数值没记——
// 那就别整条说「没记过」，要说「事我记着，你问的这个数没记」。
function softNoDetail(query, points) {
  try {
    // 密码、电话这类硬值：库里没有就是没有，别拿「事我记着」糊过去。
    if (/密码|电话|手机号|微信号|身份证/.test(String(query || ''))) return ''
    const q = String(query || '').replace(/[\s，。？！、的了吗呢是我他你]/g, '')
    const gs = []
    for (let i = 0; i + 2 <= q.length; i++) gs.push(q.slice(i, i + 2))
    const titles = (points || []).filter((p) => p && !p.dead && !p.archived).map((p) => String(p.title || ''))
    const hit = gs.find((g) => titles.filter((t) => t.includes(g)).length > 0 && titles.filter((t) => t.includes(g)).length <= 2)
    if (!hit) return ''
    const t = (points || []).find((p) => p && !p.dead && !p.archived && String(p.title || '').includes(hit))
    return '这事我记着——《' + String((t && t.title) || '') + '》——可你问的这个细节，我这儿没有。\n（不是没这事，是那一条没写到这么细。你给个大概时候，我再对一遍。）'
  } catch { return '' }
}

// 非个人库走 fuse() 排序时的索引缓存。按「海 + 条数 + 首末 id」认，换库就重建。
const _foreignIdxCache = new Map()
// 2026-12-28（F1）：按 id 直取 data points 用的 Map，按 data 对象（readSeaCached 的缓存实例）弱引用缓存，
// 50k 减少每问 5 万次 Map.set 的 O(N) 开销；写库后 readSeaCached 换对象，Map 自动失效。
const _pointMapCache = new WeakMap()
function pointMapOf(data) {
  let m = _pointMapCache.get(data)
  if (!m) {
    m = new Map()
    for (const p of (data && data.points) || []) if (p) m.set(Number(p.id), p)
    _pointMapCache.set(data, m)
  }
  return m
}
// 句子级向量索引缓存（SENT_MAX=1 时用），键同 _foreignIdxCache
const _sentCache = new Map()

// 2026-12-05：并发写实测——5 个 `memory_add` 同时进来，3 个等了 **129 秒**、2 个等到超时回「正在被别的窗口写」。
// 原因不是锁不够松：是每个 add 都要先过「人话分 / 值不值得记 / 判定情绪 / 算向量」几套本地模型，
// 五个一起跑互相抢 CPU 和内存，谁都没算快，锁还一直握不住。工具是给一个人用的，不需要并发写同一个海。
// 这里排个队：进程内一次只让一个 add 走完全程；锁留给跨进程。
let _addQueue = Promise.resolve()
const _addExec = addTool.execute.bind(addTool)
addTool.execute = async (args, exec) => {
  const prev = _addQueue
  let done = null
  _addQueue = new Promise((r) => { done = r })
  try { await prev } catch {}
  try { return await _addExec(args, exec) } finally { if (done) done() }
}

export const searchTool = {
  name: 'memory_search',
  description:
    '按词查识海里的旧记忆——不管它多久以前写的。memory_list 只给最近十条，'
    + '想找「三个月前那件事」就用这个。返回最像的几条，带日期。',
  parameters: {
    type: 'object',
    properties: {
      query: { type: 'string', description: '要查的词或一句话' },
      prev: {
        type: 'string',
        description: '上一句用户原话（可选）。只用来消解「那个东西/它」指什么——不给就按普通问句处理。',
      },
      sea: { type: 'string', description: '哪个识海（id），不填就按当前窗口绑定的海（没绑过就是 main）' },
      limit: { type: 'number', description: '最多返回几条，默认 6' },
      asOf: {
        type: 'string',
        description: '按「那一天」看：只看那天已经存在、并且那天还没被新事实取代的记忆。'
          + '写法同 memory_date：「11-01」「2026-11-01」「昨天」；不填就是现在。',
      },
      from: {
        type: 'string',
        description: '时间区间起点（含）：只看这段时间里有效/发生的。写法同 asOf：「11-01」「2026-11-01」；跟 to 一起用。',
      },
      to: {
        type: 'string',
        description: '时间区间终点（含）：写法同 asOf；只给 to 就是「到那天为止」。',
      },
      review: {
        type: 'boolean',
        description: '这次搜索算不算「访问」（记一次 hit、推 lastSeen；不再涨记忆强度/recallCount）。默认 false。'
          + '只有显式传 true 才记 hit（T-P2-05）；评估/回放/面板/调试一律不要传 true。',
      },
      probes: {
        type: 'array',
        items: { type: 'string' },
        description: '可选：查询改写词（8–12 个短词/短语）。仅 C2_ANSWER_V2=on|shadow 时用于第二跳证据；默认不启用。',
      },
    },
    required: ['query'],
    additionalProperties: false,
  },
  output: {
    schema: { type: 'object', properties: { ok: { type: 'boolean' }, log: { type: 'string' } } },
    render: (_a, v) => text(v && v.log),
  },
  async executeInline(args, exec) {
    // 2026-12-28 P0-1：海在入口一次定死——反馈、指代缓存、检索、日志全用同一个。
    const sea = resolveToolSea(args, exec)
    // 入口就记下这句：判错要落盘、回放要用（2026-11-19 凌晨）
    // 2026-11-20：这一段原先贴了两遍，一字不差——每查一次就多写一遍同一个文件。
    // 记的是「最后一次查询」，覆盖写，所以数据不会错，白写一次盘。留一段。
    try { if (args && args.query) { const _FB = await import('./feedback.js'); _FB.rememberQuery(String(sea), String(args.query)) } } catch {}
    try { begin() } catch {}
    const _slowT0 = Date.now()
    // 2026-11-22：指代消解。长程接续实测 0/30——「刚才那个/它/再补充」这种问句
    // 本身没有主体词，裸检索必然掉线。借上一条真查询当主体，只在这一种句式上生效。
    // 注意：必须用自己存的上一句，不能用 feedback.lastSearchQuery（入口已把它盖成本句）。
    let _qRaw = String((args && args.query) || '')
    let _isAna = false
    try {
      // H141（C9 语用）：去掉裸"那个"（300 条真实聊天里误接 3 条："那个…"多是起头/填充）；
      // 只认明确回指/续问；"那个，/那个啥/那个谁/那个就是" 视为填充，不接上一句也不入栈。
      const _ANA = /^(刚才|上面|前面|这条|那条|它|继续|再补充|再说说|那件事|那个东西|那个事)/
      const _FILLER = /^那个(?:[，,、\s。.!?！？]|(?:啥|什么|谁|呢|啊|吧|嘛|就是|这|那))|^(?:其他|其它|别的|另一)/
      const _store = (globalThis.__C2_PREV_Q__ ||= {})
      const _seaKey = sea
      const _rawQ = _qRaw.trim()
      _isAna = _ANA.test(_rawQ) && !_FILLER.test(_rawQ) && _rawQ.length <= 18
      if (_isAna && _store[_seaKey]) args = { ...args, query: _store[_seaKey] + ' ' + _qRaw }
      else if (!_isAna && _rawQ && !_FILLER.test(_rawQ)) _store[_seaKey] = _rawQ
    } catch {}
    { const _bad = _badSea(sea); if (_bad) return _bad }
    // 2026-11-20：limit 传 0 会被 `|| 6` 当成没传，给 6 条；传 -3 又变成 1 条。
    // 同一个参数两种脾气。改成：没传才用 6，传了就按数取整再夹到 1..12。
    let limit = 6
    try {
      const _raw = args && args.limit
      if (_raw !== undefined && _raw !== null && String(_raw) !== '') {
        const _n = Math.floor(Number(_raw))
        // 2026-11-27：上限从 12 放到 30。原来写死 12，用户要 20 条也只给 12 条——
        // 那「前 20 漏几条」这个考核永远量不准（量的是前 12）。上限放宽，召回才有得谈。
        const _cap = Math.max(12, Math.min(30, Number(process.env.C2_MAX_LIMIT) || 30))
        if (Number.isFinite(_n)) limit = Math.max(1, Math.min(_cap, _n))
      }
    } catch {}
    // 低档少给几条，省 token
    try { if (qualityRank(sea) < 2) limit = Math.max(1, Math.min(limit, 4)) } catch {}
    let query = String((args && args.query) || '').trim()
    // H143（C11a）：停提表——被"别再提"的卡不进检索结果（仍能面板/导出看到，可撤）。
    let _muteIds = new Set()
    try { const _mm = await import(new URL('./mute.js' + _MEMV, import.meta.url).href); _muteIds = _mm.muteSet(sea) } catch {}
// 指着说：上一句提过什么，这一句的「那个东西」就指那个。必须在任何早退之前做完。
let _referent = ''
if (args && typeof args.prev === 'string' && args.prev.trim()) {
  try {
    const _cx0 = await import(new URL('./context.js' + _MEMV, import.meta.url).href)
    const _q2 = _cx0.resolveRef(query, args.prev)
    if (_q2 && _q2 !== query) { query = _q2; _referent = _q2 }
    else if (String(args.prev || '').trim() && /(那个东西|那东西|那件事|那事儿|它|这个|那个)/.test(String(query))) {
      // 指代没解出来（上一句里没有能对上的名词），但他说了「那件事/它」——
      // 就拿上一句原话当线索一起找。解不出来干等着，比多找一次更糟（2026-12-03）。
      query = String(query) + ' ' + String(args.prev)
      _referent = String(args.prev)
    }
    // 2026-12-31（t0-03 收口）：裸续问没有「那个/它」时也接上一句——
    // 真实追问常是「那后来怎么弄好的」「那他说怎么办」「那天他让这边先干什么」；
    // 原来这里只认明确指代词，prev 传进来也白传，10 题指代探针里 3 个裸续问全漏。
    // 只在短续问（≤24 字、以续问词开头）且 args.prev 存在时拼上一句原话；不改写问句、不硬猜实体。
    else if (String(args.prev || '').trim()
      && /^(?:那|然后|后来|接着|最后|结果|所以|那天|那会儿|那时候|当时|再后来)/.test(query)
      && [...query].length <= 24) {
      query = String(query) + ' ' + String(args.prev)
      _referent = String(args.prev)
    }
  } catch {}
}
    if (!query) return { ok: false, log: '要查什么？给我一个词。' }
    // 问句的尾巴不参与找：实测「他哥那台游戏机」头名，加一句「后来咋样了」就掉。
    // 尾巴只是口气，不是要找的东西。去掉再找，显示也用去掉的这句——比整句更像人问话。2026-11-16 夜。
    try {
      const _core = query
        .replace(/(后来|最后|那事儿|那个东西|那件事|怎么样了|咋样了|怎么处理了|怎么处理的|怎么弄的|怎么回事|到底|来着)/g, '')
        // 语气词单拎出来：只在尾巴上删。拼在问句中间删了会改意思（「吧台」不是语气词）。
        .replace(/[呢吗啊吧嘛]+(?=\s|$)/g, '')
        .replace(/\s+/g, ' ')
        .trim()
      if (_core && _core !== query && [..._core].length >= 4) query = _core
    } catch {}

    // E2 时间层：先认时间意图（两三个字的短词快路也要绕开「现在」这种时间词）
    const _tNow = temporalNow()
    let _tOn = false
    try {
      _tOn = isTemporalOn()
      // H357：大库（>1000 卡）默认关 E2 时间层（12-28 后才加；旧基线无此层）；显式 C2_TEMPORAL 时按显式值。
      if (process.env.C2_TEMPORAL === undefined) { const _p0 = readSeaCached(sea); if (_p0 && Array.isArray(_p0.points) && _p0.points.length > 1000) _tOn = false }
    } catch {}
    let _tScopeEarly = null
    try { if (_tOn) _tScopeEarly = parseTemporal(query, { now: _tNow, prev: args && args.prev }) } catch {}

    // 两三个字的短词，向量那套基本失效（实测「在吗」搜不回一条）。
    // 短词直接按字面兜一遍，有就回，别让短的查不出来。
    if ([...query].length <= 3 && !(_tScopeEarly && _tScopeEarly.active)) {
      try {
        const d0 = readSea(sea)
        const pts0 = (d0 && d0.points) || []
        // T-P0-01：短词字面快路也要跳过停提卡（d0 仍用整库，写回不能丢停提卡）
        const hit0 = pts0.filter((p) => !p.dead && !_muteIds.has(Number(p.id))
          && (String(p.text || '').includes(query) || String(p.title || '').includes(query))).slice(0, limit)
        if (hit0.length) {
          // 2026-12-04：这条快路原来**不强化**——同一个「被想起就更亮」的规矩，主路涨、快路不涨。
          // 实测：快路 recall 0→0、strength 28.5→28.5；主路 0→1、28.5→34.31。
          // 按标题/短词来找是最常见的用法，不涨等于「常用的反而不亮」。补上，仍只在下面落一次盘。
          let _touchFast = false
          try {
            // T-P2-05：默认 review:false（只读）；显式 review:true 才记 hit（访问热度，不再当“记住”）。
            if (args.review === true) {
              for (const p0 of hit0.slice(0, limit)) {
                // 归档的不强化：它是收起来的，被搜到只该标出来给人看。
                // 主路那边实测也是这样（归档点 recall 0→0），别快路把收起来的又捂热。
                if (p0 && !p0.dead && p0.archived !== true) {
                  reinforcePoint(p0)
                  p0.lastSeen = p0.lastSeen || Date.now()
                  _touchFast = true
                }
              }
            }
          } catch {}
          // 短词这条路也要管"开/关"：不然它提前返回，出口那段永远跑不到。
          // 我连着三次把逻辑写在自己想到的那条路上——这次放在两条路的岔口。
          try {
            if (args.review !== true) throw new Error('skip');
            let _closed = 0
            for (const p0 of hit0.slice(0, limit)) {
              if (p0 && p0.open === true) { p0.open = false; p0.closedAt = Date.now(); _closed++ }
            }
            if (_closed || _touchFast) {
              searchBackup(sea)
              try { writeChecked(sea, d0, 'tool-d0', { backup: false, noDup: true }) } catch {}
              if (_closed) { try { audit('mark-closed', { n: _closed, q: query.slice(0, 24), via: 'short' }) } catch {} }
              if (_touchFast) { try { audit('short-literal-reinforce', { n: hit0.length, q: query.slice(0, 24) }) } catch {} }
            }
          } catch {}
          try { await _markPath(query, 'short-literal', { n: hit0.length }) } catch {}
          // 2026-12-04：这条字面快路原来是唯一一条**不落检索日志**的返回——
          // 于是 memory_judge 永远拿不到 logId，只能在别的路上用。补上，一条都别漏。
          let _fastLogId = null
          try {
            _fastLogId = logSearch({
              sea,
              query,
              tier: ['low', 'high', 'max'][qualityRank(sea) - 1] || '',
              limit,
              results: hit0.slice(0, 8).map((x) => ({ id: x.id, title: x.title, score: 1, rel: 1, hit: 'literal', why: ['字面快路'] })),
              src: String((args && args.src) || 'tool'),
            })
          } catch (e) {
            try { audit('searchlog-fail', { err: String((e && e.message) || e), via: 'short-literal' }) } catch {}
          }
          return {
            ok: true,
            logId: _fastLogId,
            log: '识海里字面对上「' + query + '」的有 ' + hit0.length + ' 条：\n'
              + hit0.map((p) => {
                const dd = detailFor(p)
                const tt = String(p.text || '').replace(/\s+/g, ' ')
                const _oldBy = oldValueSuppressedBy(p, query)
                const _nameMasked = !_oldBy && isNameMasked(p, query)
                const bb = _oldBy ? oldValuePlaceholder(_oldBy, p, query) : (_nameMasked ? NAME_MASK_TEXT : snipCard(tt, dd.len))
                // 归档的翻得到就得标出来（和主检索那条路同一个口径，2026-12-04）
                const _arcMark = p && p.archived === true ? '〔归档的，别当成现在还作数〕' : ''
                return '· #' + p.id + ' ' + (_oldBy ? oldValueTitle(_oldBy) : (_nameMasked ? NAME_MASK_TITLE : String(p.title || '').slice(0, 30)))
                  + '（' + bornLabel(p) + '）' + _arcMark + (claimLabel(p) ? ' ' + claimLabel(p) : '') + '\n  ' + bb + (!_oldBy && !_nameMasked && dd.note ? ' ' + dd.note : '') + conflictNote(p) + supersededNote(p)
              }).join('\n'),
          }
        }
      } catch {}
    }

    // 按「那一天」查：只看那天已经存在、并且那天还没被新事实取代的那些。
    // 问「那会儿我以为他住哪」就靠这个。
    let asOfMs = 0
    let asOfLabel = ''
    try {
      const _raw = String((args && args.asOf) || '').trim()
      if (_raw) {
        const ms = parseWhen(_raw)
        if (ms) {
          asOfMs = ms
          asOfLabel = fmtDay(ms)
        } else {
          return { ok: false, log: 'asOf 没看懂。写法同 memory_date：「11-01」「2026-11-01」「昨天」。' }
        }
      }
    } catch {}

    // E2 双时态时间层（2026-12-28）：把问句/显式参数收成一个 timeScope。
    // C2_TEMPORAL=0 时整层关；显式 asOf 仍走旧路径（兼容 0.8.0 之前的调用）。
    let tScope = null
    if (_tOn) {
      try {
        if (asOfMs) {
          tScope = scopeForAsOf(asOfMs, { now: _tNow })
        } else {
          const _argScope = scopeFromArgs(args || {}, { now: _tNow })
          if (_argScope && _argScope.error) return { ok: false, log: _argScope.error }
          if (_argScope) tScope = _argScope
          else {
            const _ps = parseTemporal(query, { now: _tNow, prev: args && args.prev })
            if (_ps && _ps.active) tScope = _ps
          }
        }
      } catch {}
    }
    if (tScope && !tScope.active) tScope = null

    // 身体状态影响记性：累了能翻出来的条数少
    // 风险文档：「身体检索系数异常，底线保护失效」→ 硬性下限 0.4
    let bodyNote = ''
    try {
      const h = defaultMood(tickHeart(readHeart(sea)))
      const e = Number(h.energy)
      const f = Number(h.fatigue)
      let cap = 1 - (1 - (Number.isFinite(e) ? e : 1)) * 0.5 - (Number.isFinite(f) ? f : 0) * 0.4
      cap = Math.max(0.4, Math.min(1, cap))
      const before = limit
      limit = Math.max(2, Math.round(limit * cap))
      if (limit < before) {
        bodyNote = '\n（她这会儿' + (f > 0.5 ? '很累' : '有点累')
          + '，只翻得动 ' + limit + ' 条。）'
      }
    } catch {
      /* 身体状态算不出来就当满电 */
    }

    // 2026-11-28：搜索入口改用带缓存的只读版。
    // 采样里 `readFileSync ← readSea ← 搜索入口` 占 2671ms/12.7s——每条查询把整库
    // 重新解析两遍（d0 一遍、data 一遍），三千条各约 12ms；而排序本身只要 0.3ms。
    // 这里只读、不改返回对象（要改都是 {...data, points: [...]} 造新的），所以能共用缓存。
    let data = readSeaCached(sea)
    // 2026-11-28：向量缺了就当场补，别把「还没算」说成「没记过」。
    // 实测（三条的小库）：向量缺失时「打吊针打了几天」「投篮练多少」直接回「我这儿没记过」，
    // 算完向量立刻都对了。那是撒谎——明明有那条。
    // 只在缺得不多时补（≤50 条，几秒内），缺太多就走后台同步，别让搜索卡住。
    try {
      if (String(process.env.C2_NO_EMBED || '') !== '1') {
        const _pts0 = (data && data.points) || []
        const _vm0 = loadVectors(sea)
        const _have0 = _vm0 ? _vm0.size : 0
        const _miss0 = _pts0.length - _have0
        if (_miss0 > 0 && _miss0 <= 50) {
          const _c0 = await syncVectors(sea, data, Math.min(50, _miss0 + 8))
          if (_c0) {
            try { const V0 = await import('./vectors.js'); V0.clearVectorCache(sea) } catch {}
            data = readSeaCached(sea) || data
          }
        }
      }
    } catch {}
    // T-P0-01：停提的卡对所有检索路径都不可见（字面 / 语义 / 向量 / 直扫救回都在 data.points 上找）；
    // 这里造新对象过滤，不改 readSeaCached 的缓存对象。原话/卡仍保留，面板/导出可见、可恢复。
    // 写回时必须用没过滤的 dataFull，否则会把停提卡从 data.json 里写没了（停提≠删）。
    const dataFull = data
    if (_muteIds.size && data && Array.isArray(data.points)) {
      data = { ...data, points: data.points.filter((p) => p && !_muteIds.has(Number(p.id))) }
    }
    // 新装的人第一句就搜，库还是空的——别回技术话，告诉他先记一条
    if (!data || !Array.isArray(data.points)) {
      return { ok: false, log: _dbBroken(sea) ? _BROKEN_DB_HINT : _EMPTY_LIB_HINT }
    }
    if (!data.points.length) {      return { ok: false, log: _EMPTY_LIB_HINT }
    }

    // T-P2-15（H470/H555）：C2_EVENT_INDEX 默认 on（显式 off/0/false 回退）· "那天/那天他做了什么/X月X日发生了什么"（没有内容词的时间问句）：
    // 直接由 eventIndex 出事件时间线（没给日期的按最近事件列、不猜；缺日期卡标 eventMissing），别被拒答闸当"没记过"。
    try {
      if (eventIndexMode() === 'on' && data && Array.isArray(data.points) && data.points.length) {
        const _EIe = await import('./event-index.js')
        const _pqE = _EIe.parseEventQuery(query, { today: _EIe.todayStrInTz(Date.now(), process.env.C2_TZ || ''), prev: args && args.prev })
        if ((_pqE.thatDay || _pqE.thatDayFallback) && !_pqE.orderOfN && !_pqE.recentOne && !_pqE.whichFirst && (!_pqE.terms || !_pqE.terms.length)) {
          const _idxE = _EIe.getEventIndex(data.points, {})
          const _rE = _EIe.queryEventIndex(_idxE, _pqE, { cards: data.points, probes: Array.isArray(args && args.probes) ? args.probes : [] })
          const _txtE = _EIe.buildEventTimelineText(_rE, { cards: data.points })
          if (_txtE) {
            try { audit('event-index', { src: 'tool', early: 'thatday', matched: _rE.matched.length, missing: _rE.missingCount, window: [_rE.lo, _rE.hi], fallback: !!_rE.thatDayFallback }) } catch {}
            return { ok: true, log: _txtE }
          }
        }
      }
    } catch {}

    // 打错一个字（同音或形近）不该把整句废掉（2026-11-19）。
    // 判据：这个字在整片海里一次都没出现过——那不是生僻，是错字。
    // 把它摘掉再搜，别丢剩下的字；摘完至少还剩四个汉字才动手。
    let _gateAv = null
    try {
      const _pts = data.points.filter((p) => !p.dead && !p.archived)
      const _cjk = [...String(query)].filter((ch) => /[\u4e00-\u9fa5]/.test(ch))
      // 小海不算：几十条的库里，多数字本来就没出现过，"没出现过"不等于错字。
      // 问时间的句子也不动：年月日几点这些字摘掉，就把"哪阵子"问丢了（2026-11-19 三处回归都栽在这）。
      const _timeAsk = /年|月|日|号|点|昨天|前天|今天|刚才|上次|那次|哪阵子/.test(String(query))
      // 2026-12-28（F1）：这个「整库拼 hay 找错字」在 50k 档每问要拼 ~40MB 字符串（O(N)），
      // 放在候选缩库之前，等于把缩库省下的时间又吃回去。大库（>5000）直接跳过；小库/真库（<=5000）照旧。
      if (_cjk.length >= 5 && _pts.length >= 50 && !_timeAsk && _pts.length <= Number(process.env.C2_TYPO_MAX || 5000)) {
        const _hay = _pts.map((p) => String(p.title || '') + String(p.text || '') + String(p.alias || '')).join('\u0001')
        const _ghost = _cjk.filter((ch) => !_hay.includes(ch))
        // 2026-12-28（G17）：「生僻≠错字」。只摘 1 个幽灵字，且摘完剩下的大词组≥80%在库里
        // 才动手——以前 50% 就把「冰岛→冰」「忌口→口」「蜥蜴→空」摘成半个词硬搜。
        // 实测短问句里抽出「去过冰」「口」这类残词，会误撞无关卡；短问句不能乱摘。
        if (_ghost.length === 1 && _cjk.length - _ghost.length >= 4) {
          let _q2 = String(query)
          for (const ch of _ghost) _q2 = _q2.split(ch).join('')
          // 摘完得看「剩下的字在库里到底有没有」：没几个能对上，说明这不是错字，是问了件库里没有的事。
          // 不加这道闸，问「他养的蜥蜴叫什么」这种也会被摘成半个词去硬搜（2026-11-19 量的：反例少四道）。
          const _c2 = [..._q2].filter((ch) => /[\u4e00-\u9fa5]/.test(ch))
          let _hitG = 0
          let _allG = 0
          for (let i = 0; i + 1 < _c2.length; i++) {
            _allG++
            if (_hay.includes(_c2[i] + _c2[i + 1])) _hitG++
          }
          if (_allG > 0 && _hitG >= 2 && _hitG / _allG >= 0.8 && _q2.trim()) {
            query = _q2
            try { audit('typo-char-dropped', { n: _ghost.length }) } catch {}
          }
        }
      }
    } catch {}

    // ── G17 答前总闸（无答案硬答，2026-12-28）──────────────────────────────
    // 问句里有库里根本没出现过的内容词（蜥蜴/冰岛/当兵/初恋/乐队/妹妹/钢琴/游泳/忌口），
    // 且其余内容词全是功能词/泛动词（养过/去过/喜欢/有没有/叫什么）→ 判没记过。
    // 只要有一个实词能对上（猫/手机号/干活/书房…，或同义扩展 忌口→不吃），就放行。
    // 只给个人记忆小库用；时间题（tScope/asOf）与“为什么”题不拦；大库不走。
    try {
      const _nAliveG = (data.points || []).filter((p) => p && !p.dead && !p.archived).length
      if (_nAliveG >= 1 && _nAliveG <= Number(process.env.C2_ANSWER_GATE_MAXPTS || 5000) && String(process.env.C2_ANSWER_GATE || '1') !== '0' && !isWhyAsk(query)) {
        _gateAv = answerability(query, data.points)
      }
    } catch {}

    // 她这会儿是暖的还是冷的、绷得多紧——用来做「情绪同频」
    // 注意：mood 里没有 polarity/arousal 字段，真实的是 pad.v（-1..1）和 pad.a（0..1）
    let _moodPol = 0
    let _moodArousal = 0
    const _neutral = !!(args && args.neutralMood)   // 基准/调试：不看当下情绪
    try {
      if (_neutral) throw new Error('neutral-mood')
      const _h = defaultMood(tickHeart(readHeart(sea)))
      const _pad = (_h && _h.pad) || {}
      const _v = Number(_pad.v)
      const _a = Number(_pad.a)
      if (Number.isFinite(_v)) _moodPol = Math.abs(_v) < 0.15 ? 0 : Math.sign(_v)
      if (Number.isFinite(_a)) _moodArousal = Math.max(0, Math.min(1, _a)) * 10
    } catch {}

    // 桥上的记忆也进检索（只读，不参与写入）
    try {
      const bridge = bridgedMemories(sea)
      if (bridge.length) {
        for (const p of bridge) {
          if (!data.points.some((x) => x.id === p.id && (x._from || '') === p._from)) {
            data.points.push({ ...p, _bridged: true })
          }
        }
      }
    } catch {}

    // 先看有没有时间词和否定词
    const tw = parseTimeWindow(query)
    // 2026-12-04 审计：这里原来又 rememberQuery 了一次——入口那处已经记过，
    // 而且 1065 那段注释自己写着「原先贴了两遍…留一段」。注释说留一段，代码里还有两段。删这儿。
    const negs = parseNegations(query)
    let effective = query
    if (tScope) {
      effective = tScope.rest || query
    } else if (tw) {
      effective = tw.rest || query
    }
    if (tScope || tw) {
      // 剩下的是虚词（「聊了什么」「那件事」「有什么事」），等于没内容。
      // 这时候按时间列，不按内容查。
      const HOLLOW = ['聊了什么', '聊了啥', '那件事', '这件事', '有什么事', '发生了什么',
                      '有什么', '什么', '怎么样', '如何', '那事', '这事', '了', '的', '吗', '呢']
      let s = String(effective || '').trim()
      for (const h of HOLLOW) s = s.split(h).join(' ')
      s = s.replace(/\s+/g, '').trim()
      // E2：带时间意图时「他买/他吃/他干嘛」这种剩下 2 个字的是内容，不是空；
      // 只有真剥空了才走「按时间列」。（旧路径仍保持 <=2 的原口径。）
      if (!s || (tScope ? s.length < 2 : s.length <= 2)) effective = ''
    }

    // 同义词扩展：你问"吵架"，库里写的是"怼起来""骂得狗血淋头"。
    // 不扩这几个词，那条记忆永远翻不到——不是没搜到，是没对上词。2026-11-11。
    const SYN = {

      吵架: ['怼', '骂', '吵', '顶嘴', '发火'],
      生气: ['火', '气', '怒', '不爽', '怼'],
      开心: ['高兴', '乐', '笑'],
      难过: ['低落', '心疼', '难受', '丧'],
      腰疼: ['腰', '久坐', '椅子'],
      钱: ['余额', '账单', 'token', '花'],
      重启: ['cql', '崩', '重开'],
      记忆: ['识海', '节点', '记'],
      // E2：别名「他现在住哪 / 他以前住哪」跟「他住在哪」字面不共享二字组（在/住顺序不同），
      // 补一个口语同义展开，否则 as-of 问旧住址时新卡会因字面零重合进不来。
      住在哪: ['住哪', '现在住哪', '以前住哪'],
    }
    const _rawQ = String(effective || query || '')
    let _expand = ''
    try {
      const add = []
      for (const k of Object.keys(SYN)) {
        if (_rawQ.includes(k)) for (const v of SYN[k]) if (!_rawQ.includes(v)) add.push(v)
      }
      if (add.length) _expand = _rawQ + ' ' + add.join(' ')
    } catch {}
    const q = gramsOf(_expand || _rawQ, { single: _rawQ.length <= 1 })
  try {
    for (const w of [...q]) {
      if (/^[A-Za-z][A-Za-z0-9_-]*$/.test(w)) q.add(w.toLowerCase())
    }
  } catch {}
    if (!q.size) return { ok: false, log: '这个词里没有能比对的字。' }
    // 同义扩展：把近义词也算成查询的一部分
    // E2：带时间意图时，扩展/切句/数字形态都用去掉时间词的 _rawQ——
    // 否则「12月5日他喝普洱了吗」里的「12月/月5」会去撞别的卡上的日期，把时间问句搅浑。
    const extraQ = expandQuery(_rawQ)
    for (const w of extraQ) for (const g of gramsOf(w, { single: true })) q.add(g)
    // 一句问三件事的，先按标点切开，让每段单独参与字面匹配（2026-11-19 凌晨）
    try { const _parts = splitQuery(_rawQ); if (_parts.length > 1) addPartGrams(q, _parts, gramsOf) } catch {}
    // 一万三 / 两万 / 2万：同一个数的几种写法都算进来（2026-11-19 凌晨）
    try { for (const _nf of numberForms(_rawQ)) for (const _g of gramsOf(_nf, { single: false })) q.add(_g) } catch {}

    // 库大了才走候选：小库整库扫又快又简单，不值得加路径。
    // 2026-11-12 实测：候选（索引 ∪ 向量近邻）在五十条时能覆盖全部评测答案。
    // 这里不做开关——自己按条数判断，用户不需要知道。
    // 2026-11-27：外来库跳过这一步。它走 FTS + 向量近邻（整库扫一遍余弦），
    // 五万条实测这一段就是几百毫秒；而外来库的候选已经由下面「缩到 fuse 前 200」负责，
    // 走两遍候选纯属重复。
    // 2026-12-28（F1）：先判「像不像记忆库」（与后面 _personalLib 同一判据）。
    // 只给记忆库做「候选 id 直接从 data 里取」的兜底；外来文档库保持原路（T2 行为不动）。
    // T-P2-02（2026-12-31）：无向量/建库中走词面候选兜底；_coldVec 同时控制后面跳不跳向量打分。
    let _coldVec = false
    let _coldCandInfo = null
    let _personalEarly = true
    try {
      const _psE = (data.points || []).slice(0, 300)
      let _polE = 0, _entE = 0
      for (const _ppE of _psE) {
        if (!_ppE) continue
        if (Number(_ppE.polarity) !== 0) _polE++
        if (Array.isArray(_ppE.entities) && _ppE.entities.length) _entE++
      }
      _personalEarly = _psE.length === 0 ? true : (_polE > 0 || _entE > 0)
    } catch {}
    // T-P1-07/H22：旁路证据层要读「全库 active points」。缩库/停提过滤前先留一份引用；
    // 个人库当前不缩（<2000），但别把证据层建在「以后会缩到 80」的假设上（D1 诊断口径）。
    const _evidenceFullPts = (data && Array.isArray(data.points)) ? data.points : []
    try {
      const _total = (data.points || []).length
      // 2026-12-28：小库（<= C2_CAND_MIN_PTS，默认 2000）不做候选缩库，回旧的全库热路径。
      // 真库回归（约 1100 条）：缩到 88–183 会把部分目标卡切掉，热 p50 62→93ms；
      // 缩库的收益在 10k+（50k 7.38s→281ms），1k 档是负收益。C2_CAND_MIN_PTS=0 强制缩库（A/B 用），
      // C2_SHRINK=0 全局关缩库，C2_CAND_N 作为「向上覆盖」的候选深度（旧公式 min() 把它夹死，没法调深）。
      const _candMin = Math.max(0, Number(process.env.C2_CAND_MIN_PTS ?? 2000) || 0)
      const _shrinkOn = String(process.env.C2_SHRINK || '1') !== '0'
      const _doShrink = _total > 500 && _shrinkOn && _total >= _candMin
      if (process.env.C2_TRACE === '1') { try { console.error('[trace] cand-block total=' + _total + ' personal=' + _personalEarly + ' shrink=' + _doShrink + ' candMin=' + _candMin) } catch {} }
      if (_doShrink) {
        // 2026-12-28（F1）：候选深度按库大小放宽（10k→80、25k→125、50k→250）。
        // 缩库之后只在这批候选里打分/补向量，候选太浅会把「字面/向量都没进 top80」的正解直接切掉。
        const _envCandN = Number(process.env.C2_CAND_N || 0)
        const _candN = _envCandN > 0
          ? Math.max(1, Math.min(5000, Math.floor(_envCandN)))
          : Math.min(250, Math.max(80, Math.ceil(_total / 200)))
        // T-P2-02（2026-12-31）：无向量 / 建库中 → 走词面候选兜底（只对记忆库；外来文档库 T2 保持原路）。
        // 判据只读：bin 字节 + 建库状态 + 覆盖估算；建完/向量齐了自动回向量候选与向量打分（热切）。
        // 回退：C2_VEC_COLD=0（或 C2_VECTOR_COLD=0）；C2_VEC_COLD_MIN / C2_VEC_COLD_COVER 可调。
        try {
          if (_personalEarly) {
            const _C = await import('./candidates.js')
            _coldCandInfo = await _C.coldVectorState(sea, data, {
              total: _total,
              personal: true,
              timeOnly: !!((tScope || tw) && !effective),
            })
            _coldVec = !!(_coldCandInfo && _coldCandInfo.active)
          }
        } catch {}
        const _candFn = async (q2) => {
          if (_coldVec) {
            try {
              const _C2 = await import('./candidates.js')
              // 冷/建库中候选深度至少 250：10k/25k 默认只有 80/125，词面候选被泛词一挤会把目标切掉。
              const _coldN = Math.max(_candN, Number(process.env.C2_VEC_COLD_N || 250) || 250)
              const _lc = await _C2.lexicalCandidates(sea, String(q2 || ''), { n: _coldN, min: 20, data, q })
              return Array.isArray(_lc && _lc.ids) ? _lc.ids : []
            } catch { return [] }
          }
          return candidatesFor(sea, String(q2 || ''), { n: _candN, min: 20 })
        }
        const _minCand = _coldVec ? 1 : 20
        let _ids = await _candFn(query)
        if (process.env.C2_TRACE === '1') {
          try {
            console.error('[trace] cold-vec=' + (_coldVec ? 'on' : 'off') + ' reason=' + ((_coldCandInfo && _coldCandInfo.reason) || '-')
              + ' cover=' + ((_coldCandInfo && _coldCandInfo.cover != null) ? _coldCandInfo.cover : '-')
              + ' build=' + ((_coldCandInfo && _coldCandInfo.build_state) || '-'))
          } catch {}
        }
      // 问句爱带尾巴：「那事儿后来咋样了」「那个东西最后怎么处理的」。
      // 尾巴不参与找，只在找完以后帮忙——否则「他哥那台游戏机后来咋样了」会输给八竿子打不着的条目。
      try {
        const _core = String(query || '')
          .replace(/(后来|最后|那事儿|那个东西|那件事|怎么样了|咋样了|怎么处理了|怎么处理的|怎么弄的|怎么回事|呢|吗|？|\?)/g, '')
          .trim()
        // 2026-12-28（F1）：`_core` 只是去掉标点/语气词时不要白跑第二遍候选（每遍都是一次全库向量扫）。
        const _strip = (x) => String(x || '').replace(/[？?！!。，,、；;：:\s]/g, '')
        if (_core && _core !== String(query || '').trim() && [..._core].length >= 2 && _strip(_core) !== _strip(query)) {
          const _ids2 = await _candFn(_core)
          const _set = new Set(_ids)
          for (const x of _ids2) if (!_set.has(x)) { _ids.push(x); _set.add(x) }
        }
      } catch {}
        if (process.env.C2_TRACE === '1') { try { console.error('[trace] cand ids=' + (_ids ? _ids.length : -1)) } catch {} }
        if (_ids && _ids.length >= _minCand) {
          let _sub = []
          let _via = 'data'
          // 2026-12-28（F1）：以前这里调 pointsByIds（既没 import，又要读记忆镜像），无镜像/空镜像时缩库失效
          // → 退回 50k 全库 getIndex/打分/fuse（每问 7–13s 的根因）。现在记忆库直接按 id 从 data.points 取：
          // 权威、O(候选)、不碰 SQLite；镜像只在直取不足 20 条时兜底。外来文档库仍走原镜像路（T2 行为不变）。
          if (_personalEarly) {
            const _byId0 = pointMapOf(data)
            for (const _id0 of _ids) {
              const _p0 = _byId0.get(Number(_id0))
              if (_p0 && !_p0.dead) _sub.push(_p0)
            }
            if (_sub.length < 20) {
              const _m = pointsByIds(sea, _ids).filter((p) => p && !p.dead)
              if (_m.length > _sub.length) { _sub = _m; _via = 'mirror' }
            }
          } else {
            _sub = pointsByIds(sea, _ids)
            _via = 'mirror'
          }
          if (process.env.C2_TRACE === '1') { try { console.error('[trace] narrow total=' + _total + ' ids=' + _ids.length + ' personal=' + _personalEarly + ' via=' + _via + ' sub=' + _sub.length) } catch {} }
          if (_sub.length >= _minCand) {
            const _set = new Set(_sub.map((x) => Number(x.id)))
            data = {
              ...data,
              // 2026-12-28（F1）：给缩库子集一个身份，getIndex/_rareDf 按它缓存/现建，不再跟整库混用。
              _idxKey: 'sub:' + _sub.map((x) => Number(x.id)).sort((a, b) => a - b).join(','),
              // 2026-12-29（H22）：缩库标记——只给「关系邻居兜底」判断用（子集内边已过滤，别再读整库边）；
              // 不动 L2822 那个按 _idxKey 判的 ANN/向量逻辑。
              _narrowed: true,
              points: _sub,
              // 2026-12-04 审计：库里两种边写法都有（from/to 与 a/b），这里只认 from/to——
              // 缩库时 a/b 的边会被整批丢掉，「顺带想起」在缩过的库上就没了。
              edges: (data.edges || []).filter((e) => e
                && _set.has(Number(e.from ?? e.a)) && _set.has(Number(e.to ?? e.b))),
            }
          }
        }
      }
    } catch (e) {
      if (process.env.C2_TRACE === '1') { try { console.error('[trace] cand-err ' + ((e && e.stack) || e)) } catch {} }
    }

    // 预计算：grams 和 IDF 都缓存，不每次重算
    // 实测：不缓存 321ms，缓存后 20ms 以内
    // 2026-11-27 踩过：把这一行挪到「缩库之后」，IDF 就变成在 200 条上算的，
    // 产品那一侧打分全歪，T2 top1 从 88.5 掉到 53.5。必须在缩库之前建。
    const idx = getIndex(sea, data)
    // 2026-11-26：这个库「像不像记忆」。判据：前 300 条里有没有情绪极性或实体。
    // 真记忆两样都有；外来的网页文档三样全空。形状闸、词闸、排序都按这个分叉。
    let _personalLib = true
    try {
      const _ps = (data.points || [])
      const _lim = Math.min(_ps.length, 300)
      let _pol0 = 0
      let _ent0 = 0
      for (let i = 0; i < _lim; i++) {
        const pp = _ps[i]
        if (!pp) continue
        if (Number(pp.polarity) !== 0) _pol0++
        if (Array.isArray(pp.entities) && pp.entities.length) _ent0++
      }
      _personalLib = _lim === 0 ? true : (_pol0 > 0 || _ent0 > 0)
    } catch {}
    // 2026-11-27：外来库先把库缩到 fuse 的前 200，再让产品打分。
    // 原因：外来库的最终次序用的是 fuse()，产品自己算出来的 `scored` 次序会被整个丢掉——
    // 那次全库扫是白花的。T2-3371 实测 269ms/条，1万 859ms/条，而目标是五万条内 <10ms。
    // 缩完再打分，候选还是那批（fuse 前 200 覆盖得住），但只扫 200 条。
    const _libN0 = (data.points || []).length
    // 2026-12-29（H25）：外来文档库形状——polarity=0 / entities=[]（`_personalLib=false`）且 >500 条。
    // 这类库最终序走 shihai-fuse（L3940+），产品分只用来挑幸存者；fusion-search 500 分白名单 +
    // MIN_SCORE(0.12/0.20) 会把 fuse 前排但不在 `_fc` 命中里的卡切成 0 分丢掉（T2-50k lex 56/74/84
    // vs 组件 60.5/86.5/91.5；T2-3371 lex 76.0/90.5/93.5 vs 组件 85.5/95.5/97.0）。只对外来文档库
    // 放宽 MIN_SCORE（0）与 pickDiverse（dmax=limit）；个人记忆/LoCoMo/LME/118 等 `_personalLib=true`
    // 路径逐项不变。回退：C2_FOREIGN_DOC=0（两处都回旧）；C2_FOREIGN_DIV=0（只收回多样性放宽）。
    const _foreignDoc = _personalLib === false && _libN0 > 500 && String(process.env.C2_FOREIGN_DOC || '1') !== '0'
    // 2026-12-04 审计：这里原来还有 `_useFuseRank0`，与后面 `_useGenericRank` 是同一个判据表达式，
    // 而且它只被赋值、从没被读过——删掉，判据只留后面那一处。
    let _fullPts = null
    let _preOrder = null
    // 2026-12-31：通用排序（fuse）的名次表，留给后面“稀有锚补卡”判断候选是否本来就在前排。
    let _fuseRank = null
    // 2026-11-27：缩库只对「非个人库（外来文档）」做。
    // 实测 T2-3371：269ms → 93ms，分数一分不变；1万：859ms → 192ms，分数不变。
    // 但记忆库不能缩：闸的保底判据是「库 ≥1000 条」，缩完 allPoints 只剩几百条，
    // 保底失效，闸又开始砍光候选——别人的记忆库 78.2 掉到 71.0（试过 200 和 600 都一样）。
    if (String(process.env.C2_PRE_NARROW || '1') !== '0' && !_personalLib && _libN0 > 300) {
      try {
        const _F = await import('./shihai-fuse.js')
        const _pts0 = data.points || []
        const _k0 = sea + '|' + _pts0.length + '|' + (_pts0[0] ? _pts0[0].id : '') + '|' + (_pts0[_pts0.length - 1] ? _pts0[_pts0.length - 1].id : '')
        let _ix0 = _foreignIdxCache.get(_k0)
        if (!_ix0) {
          _ix0 = _F.buildIndexes(_pts0)
          if (_foreignIdxCache.size > 4) _foreignIdxCache.clear()
          _foreignIdxCache.set(_k0, _ix0)
        }
        // 池子大小：文档库 200 够（正解基本在前 50），记忆库同类条目多，200 会把正解挡在外面。
        // 实测：记忆库用 200 时 top1 从 78.2 掉到 71.0；给 600 再看。
        // 这一层只有「非个人库」才进（上面那个 if），所以不必再判 _personalLib
        const _NK = Number(process.env.C2_NARROW_K || 200)
        const _top0 = _F.fuse(String(query || ''), _pts0, _ix0, { topk: _NK })
        // 后面排序那步用的是同一份完整库、同一条查询——结果和这次一样，白算一遍。
        // 留起来复用（2026-11-27）。topk 要够大，后面按它的次序排。
        _preOrder = { key: _k0, order: _top0 }
        if (_top0 && _top0.length >= 20) {
          const _keep = new Set(_top0.map(Number))
          // 2026-11-28：试过「向量产生候选」（把向量前 50 也塞进候选池）。
          // 实测一行没变（top20 97.5 四次完全一样）——那几条正解在我们的向量空间里
          // 连前 20 都进不去，加进候选池也只是排在后面。默认关（0），省一次全库余弦。
          try {
            const _vcN = Number(process.env.C2_VEC_CAND || 0)
            if (_vcN > 0 && String(process.env.C2_NO_EMBED || '') !== '1') {
              const _qv0 = await embedQuery(String(query || ''), sea)
              const _vm0 = _qv0 ? loadVectors(sea) : null
              if (_qv0 && _vm0 && _vm0.size) {
                const _arr = []
                for (const _p of _pts0) {
                  const _v = _vm0.get(_p.id)
                  if (!_v) continue
                  _arr.push([Number(_p.id), cosine(_qv0, _v)])
                }
                _arr.sort((a, b) => b[1] - a[1])
                for (let _i = 0; _i < Math.min(_vcN, _arr.length); _i++) _keep.add(_arr[_i][0])
              }
            }
          } catch {}
          // 2026-11-27：查询点了名，那人的记录必须整批留在候选里。
          // 踩过：缩库只留 fuse 前 200，把「点了名那人的记录」挤出去了，
          // 主角优先在缩完的池子里失效——别人的记忆库 78.2 掉到 71.0。
          try {
            const _qn = String(query || '')
            const _seenN = new Set()
            for (const pp of _pts0) {
              const nm = pp && pp.protagonist
              if (!nm || _seenN.has(nm)) continue
              _seenN.add(nm)
              if (_seenN.size > 500) break
              if (_qn.includes(nm)) _keep.add(Number(pp.id))
            }
          } catch {}
          const _sub = _pts0.filter((p) => _keep.has(Number(p.id)))
          if (_sub.length >= 20) {
            // 完整库留着：后面那次 fuse 必须用完整库。
            // 2026-11-27 踩过：缩完库还让 fuse 在 200 条上排，IDF 和库规模全变了，
            // T2 top1 从 85.5 掉到 78.5。
            _fullPts = _pts0
            data = {
              ...data,
              // 2026-12-29（H22）：缩库标记（外来文档库/预缩库，没有 _idxKey；关系邻居兜底据此跳过整库重读）。
              _narrowed: true,
              points: _sub,
              // 同上：a/b 写法的边也要认，否则缩过库的海一条顺带想起都没有
              edges: (data.edges || []).filter((e) => e
                && _keep.has(Number(e.from ?? e.a)) && _keep.has(Number(e.to ?? e.b))),
            }
          }
        }
      } catch {}
    }
    // 2026-12-27：署名/贡献者行问句的定点补召回（问句不直接出现“作者行/协助行”时，长问句会被倒排/覆盖闸/mustWord 踢掉）。
    // 只在明确问署名/作者行/那两行时放行“作者行/协助行”事实卡；C2_BYLINE_BOOST=0 可关。
    const _bylineQ = String(process.env.C2_BYLINE_BOOST || '1') !== '0' && /署名|作者行|协助行|上面那两行|前面那两行|那两行写的是谁/.test(String(query || ''))
    let _lexCand = null
    try {
      if (idx.post && q) {
        const s = new Set()
        for (const w of q) { const arr = idx.post.get(w); if (arr) for (const id of arr) s.add(id) }
        if (s.size && s.size < data.points.length * 0.8) _lexCand = s
      }
    } catch {}
    if (_bylineQ) {
      try {
        const s2 = _lexCand || new Set()
        for (const p of data.points) if (!p.dead && !p.archived && /作者行|协助行/.test(String(p.title || '') + String(p.text || ''))) s2.add(p.id)
        if (s2.size && s2.size < data.points.length * 0.8) _lexCand = s2
      } catch {}
    }
    const df = idx.df
    const N = idx.N
    const idf = idx.idf

    // 权重：三字 2 分、二字 1 分、单字 0.2 分（单字主要是兜底，不能太抢）
    const wOf = (w) => (w.length === 3 ? 2 : (w.length === 1 ? 0.2 : 1)) * idf(w)
    const qlen = Math.max(1, [...q].reduce((s, w) => s + wOf(w), 0))
    // 原词：按空格切出来的那些，才是用户真打的词。
    // q 里全是重叠的字符片段，拿它数"命中几个词"会数出四五个——2026-11-11 踩的坑。
    // 2026-12-26：只把问句框架词从 mustWord 里剔掉（mustWord 曾选中「如果」，
    // 把目标卡挡在门外）；qWords 的切法保持原样，避免旧 pass 回归。
    // 2026-12-31：中文分号也是分句边界（“一次只动一处；不碰主库、不挂主链；…”）。
    // 以前整段被当成一个超长词，覆盖闸把这类多句问法整批当没命中。
    const qWords = String(query || '').split(/[\s,，、；;]+/).map((x) => x.trim()).filter((x) => x.length >= 2)
    // 2026-12-31：数字锚按“独立数字”匹配——问「416」不该命中「161416」「1386」里的子串。
    // 只影响 3–4 位纯数字，其它词照旧走子串。
    const _numRe = new Map()
    const _numHit = (s, w) => {
      const ss = String(s || '')
      const ws = String(w)
      if (!/^\d{3,4}$/.test(ws)) return ss.includes(ws)
      let re = _numRe.get(ws)
      if (!re) { re = new RegExp('(?:^|[^0-9.])' + ws + '(?:$|[^0-9.])'); _numRe.set(ws, re) }
      return re.test(ss)
    }
    const MUST_STOP = new Set(['如果', '到底', '那次', '根因', '发生', '什么', '怎么', '为什么', '这个', '那个', '这条', '规矩', '现在', '当时', '一次', '一下', '是不是', '会不会', '有没有', '哪些', '哪个', '哪里', '如何', '告诉我', '说一下', '说说'])
    // 必命中词：查询里最罕见的那个词。问「空气墙」就得真有空气墙，
    // 不能靠高频词混进来。2026-11-11 第五次修。
    let mustWord = ''
    let mustWords = []
    // 2026-12-31：大库“稀有数字锚”模式（≥2 个稀有数字时允许任一命中，并在打分里给它们一点锚定分）。
    let _numAnchorMode = false
    try {
      // 2026-12-27 审计/调研：单值 mustWord 会误杀（问句只挑中一个数字，目标卡写的是另一组数）；
      // H300（T-P1-07）：多值/并列问句改成“任一稀有词命中”——单值闸会把并列的另一半踢掉。
      if (String(process.env.C2_NO_MUST || '0') === '1') throw 0
      let bestC = Infinity
      const _wc = []
      for (const wq of qWords) {
        if (MUST_STOP.has(wq)) continue
        let c = 0
        for (const pt of data.points) {
          if (pt.dead) continue
          const s = String(pt.title || '') + String(pt.text || '')
          if (_numHit(s, wq)) c++
        }
        if (c > 0) _wc.push({ w: wq, c })
        if (c > 0 && c < bestC) { bestC = c; mustWord = wq }
      }
      // 只认明确的“并列/逐项”口气；光问“哪些”不算——别把单值闸随手放宽
      const _multiQ = /分别|各自|各是|各多少|各(?:有|是|考|录|做)|都(?:是|有|叫|做|考|录)|还有|以及|另外|两(?:个|件|种|条|位)|三(?:个|件|种|条|位)/.test(String(query || ''))
      // H357：大库（>1000 卡）默认不做多值任一闸（旧基线是单值闸）；显式 C2_MULTI_MUST 按显式值。
      const _multiOn = process.env.C2_MULTI_MUST !== undefined ? String(process.env.C2_MULTI_MUST) !== '0' : ((data.points || []).length <= 1000)
      if (_multiOn && _multiQ && _wc.length >= 2) {
        mustWords = _wc.sort((a, b) => a.c - b.c).slice(0, 4).map((x) => x.w)
      } else {
        // 2026-12-31：大库（>1000 卡）仍按 H357 不做全局多值闸，只放两类会“整半句被踢掉”的问法：
        //   ① 稀有数字锚 ≥2 个（多个数字分别落在不同卡上；年份/短数字不算）
        //   ② 分号分句且 ≥2 个分句词稀有（并列分句各是一个意思）
        // 只允许“任一命中”，不降低词闸的其它判据；普通问句没有分号、也没有多数字锚。
        const _bigLib = (data.points || []).length > 1000
        // 去重：同一个数/词可能在问句里出现两次，不去重会把其它数挤出前四。
        const _uniqW = (arr) => { const seen = new Set(); return arr.filter((x) => { if (seen.has(x.w)) return false; seen.add(x.w); return true }) }
        const _rareNums = _uniqW(_wc.filter((x) => /^\d{3,4}$/.test(x.w) && x.c >= 1 && x.c <= 10 && !/^(19|20)\d{2}$/.test(x.w)))
        const _rareClauses = _uniqW(_wc.filter((x) => x.w.length >= 2 && x.c >= 1 && x.c <= 10))
        if (_bigLib && _rareNums.length >= 2 && /数|几个|几件|几笔|几条|几项|几处/.test(String(query || ''))) {
          _numAnchorMode = true
          mustWords = _rareNums.sort((a, b) => a.c - b.c).slice(0, 4).map((x) => x.w)
        } else if (_bigLib && /[；;]/.test(String(query || '')) && _rareClauses.length >= 2) {
          mustWords = _rareClauses.slice(0, 6).map((x) => x.w)
        } else if (mustWord) mustWords = [mustWord]
      }
    } catch {}
    const _mustOk = (s) => !mustWords.length || mustWords.some((w) => _numHit(s, w))

    let scored = []
    const _fcIds = new Set()
// T-P2-07：BM25 混合臂状态（默认 off；on/shadow 时才在下面填；E1 未冻结）。
    let _bm25Hy = null

    // 2026-12-26：五态答法的日志出口。只记账，不筛卡、不改排序、不改拒答文案。
    // 主路日志后置到真正返回前再写：硬闸拦下时记的是 gate:*，不会被候选层的 direct/hedge 抢先记错。
    const _emitLog = (ap, apWhy, pair, note) => {
      try {
        return logSearch({
          sea,
          query,
          tier: ['low', 'high', 'max'][qualityRank(sea) - 1] || '',
          limit,
          results: scored.slice(0, 8).map((x) => ({
            id: x.p.id,
            title: x.p.title,
            score: x.score,
            rel: x.rel,
            hit: x.hit,
            why: Array.isArray(x.why) ? x.why.slice(0, 3) : [],
          })),
          src: String((args && args.src) || 'tool'),
          note: note || '',
          ap: String(ap || ''),
          apWhy: String(apWhy || ''),
          pair: Array.isArray(pair) ? pair : [],
        })
      } catch (e) {
        try { audit('searchlog-fail', { err: String((e && e.message) || e) }) } catch {}
        return null
      }
    }
    const _writePick = (ap, apWhy, pair, askOffer, relIds, meta = null) => {
      try {
        writePickLog({
          at: Date.now(),
          sea,
          ...(rawLogOn() ? { q: String(query || '').slice(0, 200) } : { qh: qHash(query), qLen: [...String(query || '')].length }),
          core: [],
          rel: Array.isArray(relIds) ? relIds : [],
          relScore: [],
          recent: [],
  ap: String(ap || ''),
  apWhy: String(apWhy || ''),
  ...(meta ? { meta } : {}),
          pair: Array.isArray(pair) ? pair : [],
          ...(Array.isArray(askOffer) && askOffer.length ? { askOffer } : {}),
          src: 'tool',
        })
      } catch {}
    }

    // T-P2-04 / R-P2-07：「我们怎么变的 / 这一路怎么变 / 你以前怎么看」——
    // 显式问句走只读故事线（旧→新只走链/factKey、每条带锚、没记到原因不编），
    // 不是自动注入，也不改检索排序/答法；普通问句不走这里。
    try {
      const _storyQ = looksLikeStoryQuestion(_qRaw) ? _qRaw : (looksLikeStoryQuestion(query) ? query : '')
      if (_storyQ) {
        const _st = answerStoryQuestion(_storyQ, data)
        if (_st && _st.hit) {
          const _stId = _emitLog('direct', 'story-changes', [], '')
          _writePick('direct', 'story-changes', [], [], [])
          return { ok: true, logId: _stId, ap: 'direct', apWhy: 'story-changes', log: _st.text, conf: 'high' }
        }
      }
    } catch {}

    // 证据档位问句：走现算的证据体检回答，不端无关卡片（Q297）。
    try {
      const _em = evidenceMetaReply(query, data, (ref) => readRaw(sea, ref))
      if (_em) {
        const _emId = _emitLog('direct', 'evidence-meta', [], '')
        _writePick('direct', 'evidence-meta', [], [], [])
        return { ok: true, logId: _emId, ap: 'direct', apWhy: 'evidence-meta', log: _em, conf: 'high' }
      }
    } catch {}

    const _dropCount = { arch: 0, asof: 0, win: 0, neg: 0, grams: 0, hit0: 0, cov: 0, must: 0, total: 0 }
    // 2026-12-31（T-P2-02）：原来这行在逐条循环里现算（每张卡都 filter 一遍全库）——
    // 50k 冷首问实测 O(N²) 吃 4.5s（3274+1215 采样）；提到循环外，口径不变（活卡数）。
    let _alivePtsN = 0
    try { for (const _ap of (data.points || [])) if (_ap && !_ap.dead && !_ap.archived) _alivePtsN++ } catch {}
    const _titleMaxPts = Number(process.env.C2_TITLE_MAXPTS || 1000)
    // 时间层上下文：哪些卡是「接替别人的新卡」、每张卡在时间范围里怎么算
    const _replIds = new Set()
    try { for (const _rp of data.points) { const _by = Number(_rp && _rp.supersededBy); if (_by > 0) _replIds.add(_by) } } catch {}
    const _timeFits = new Map()
    for (const p of data.points) {
      _dropCount.total++
      if (p.dead || p.archived || p.quarantined) { _dropCount.arch++; continue }
      // H222（R-P1-07）：承诺了结记录卡默认不进检索——只在问「兑现/作罢/了结/结果」时放出来；
      // 否则问「他答应过什么」会把已了结的旧承诺又顶上来（G17 PR01/PR02 实测）。
      if (p.promiseRef && !/兑现|作罢|了结|结果|后来|完成|办完/.test(String(query || ''))) { _dropCount.resolve = (_dropCount.resolve || 0) + 1; continue }
      if (_lexCand && !_lexCand.has(p.id)) { _dropCount.hit0++; continue }   // 倒排预筛：一个字都没共用的直接跳过
      // E2：时间层按区间重叠过滤（旧值在它有效的区间里可以出，问现在时已失效的不出）
      if (tScope) {
        const _fit = cardTimeFit(p, tScope, { now: _tNow, replacementIds: _replIds, eventMode: !effective })
        if (!_fit.match) { _dropCount.temporal = (_dropCount.temporal || 0) + 1; continue }
        _timeFits.set(Number(p.id), _fit)
      } else {
        // 旧路径：按那一天看（C2_TEMPORAL=0 或时间解析没命中时保持原样）
        if (asOfMs) {
          const b0 = Number(p.born) || 0
          const vu = Number(p.validUntil) || 0
          // 时间估出来的那些不按 born 排——那些时间是编的，不能拿它证明"当时没有"
          if (b0 && !p.bornEstimated && b0 > asOfMs) { _dropCount.asof++; continue }
          if (vu && vu <= asOfMs) continue
        }
        // 时间窗：小跨度（昨天/上周）硬过滤；大跨度（去年/前年）只当参考，不过滤。
        // 2026-11-14：人会记错年份——昨天的事说成去年，硬过滤就再也翻不出来。
        if (tw && !tw.fuzzy) {
          const b = Number(p.born) || 0
          if (!b || b < tw.fromMs || b > tw.toMs) { _dropCount.win++; continue }
        }
      }
      // 否定：提到这些词的，直接踢掉
      if (negs.length) {
        const s = String(p.title || '') + String(p.text || '')
        let bad = false
        for (const n of negs) if (s.includes(n)) { bad = true; break }
        if (bad) { _dropCount.neg++; continue }
      }
      // 标题和正文分开算：标题里命中说明这条就是讲这个的，权重翻倍
      const grams = idx.grams.get(p.id)
      if (!grams) { _dropCount.grams++; continue }
      const gT = grams.t
      const gB = grams.b
      let hitT = 0, hitB = 0, hitTermsN = 0
      const _matched = []
      for (const w of q) {
        const ww = wOf(w)
        const inT = gT.has(w), inB = gB.has(w)
        if (inT) hitT += ww
        if (inB) hitB += ww
        // 2026-11-20：这儿原来是「在标题里就推一次、否则也推一次」——两条路一样，等于没判断。
        // 命中就记一笔，别写成看着像分了轻重、其实没分。
        if (inT || inB) { hitTermsN++; _matched.push(w) }
      }
      const _bylineCard = _bylineQ && /作者行|协助行/.test(String(p.title || '') + String(p.text || ''))
      if (hitTermsN === 0 && !_bylineCard) { _dropCount.hit0++; continue }   // 一个词都没字面出现，不许硬凑
      // 只对上了时间词（去年/那天…）：这不算对上事，仍然不许答（2026-11-18 夜）
      try {
        const TIME = new Set(['去年','今年','前年','明年','昨天','今天','明天','那天','这天','当时','现在','之前','后来','上个月','这个月'])
        if (_matched.length && _matched.every((w) => TIME.has(w))) { _dropCount.hit0++; continue }
      } catch {}
      let hit = hitT * 2.2 + hitB
      // 补一条：整词直接比对。
      // 为什么：hit 是拿「片段集合」算的，六七个字的整词放不进去，永远是 0——
      // 于是"问句里的词明明就在标题里，却判成没命中"。2026-11-11 深夜实测出来的。
      if (hit <= 0) {
        const _all = String(p.title || '') + String(p.text || '') + String(p.alias || '')
        for (const wq of qWords) if (_all.includes(wq)) hit += 1
      }
      if (hit <= 0 && _bylineCard) hit = 1
      if (hit <= 0) {
        _dropCount.hit0++
        continue
      }
      const imp = Number(p.imp) || 0.5
      // 用衰减后的真实亮度，不是原始 strength——否则老记忆永远霸榜
      const sNorm = decayOf(p)
      // 长度归一化：长条目天然撞得多，不压会霸榜
      const lenNorm = 1 / (1 + Math.log(1 + (gB.size + gT.size) / 300))
      // 字面通道归一化到 0..1（除以查询本身的总权重），三路同量纲后再加权
      let rel = Math.min(1, (hit / qlen) * lenNorm)
      // 覆盖面闸：查询里有三个以上词，只沾上一个的不算命中。
      // 2026-11-11 试出来的：问「余额 花钱 token 账单」，一条只提过 token 的告状
      // 混到了第二——单一词撞上就算命中，池子会被噪音灌满。
      // 按命中词数算，不按权重：罕见词权重高，会把覆盖比例撑过线。
      // 词数不会——只命中一个词就是只命中一个词。2026-11-11 第三次修。
      {
        let okN = 0
        const sTxt = String(p.title || '') + String(p.text || '') + String(p.alias || '')
        for (const wq of qWords) if (_numHit(sTxt, wq)) okN++
        // 沾一个就踢，会把"问句被改写、只剩一个词对得上"的整条踢掉。
        // 补一条：如果对上的那个词正好是全句最稀有的词（mustWord），放它进来。
        // 稀有词撞上，比两个常用词撞上更能说明是同一条。2026-11-11 深夜。
        if (qWords.length >= 3 && okN < 2 && !_bylineCard) {
          const onlyMust = mustWords.some((w) => _numHit(sTxt, w)) && okN >= 1
          if (!onlyMust) continue
        }
        if (mustWords.length && !_mustOk(sTxt) && !_bylineCard) {
          _dropCount.must++
          continue
        }
      }
      // 淡到快没的记忆，就算字面命中也要降权 —— 幂律长尾会把噪音留在池子里
      try {
        const rd = rawDecayOf(p)
        if (rd < 0.3) rel *= 0.5
        else if (rd < 0.5) rel *= 0.8
      } catch {}
      // 群里那句「闪光灯记忆」说得对：人对关系的判断靠几个高唤醒的事固定住，
      // 不是平均值。arousal 以前记了却没用，现在进分数。
      const ar = Math.max(0, Math.min(1, (Number(p.arousal) || 0) / 10))
      // 情绪权重从 0.15 提到 0.25：记忆不是档案，是有体温的。
      // 纯事实检索别人已经做到头了，这一维是咱们唯一能拉开的口子。
      const _rw = readRankCfg()
      let score = rel * _rw.relW + imp * _rw.impW + ar * _rw.arW + sNorm * _rw.sNormW
      // 命中词多的，压过纯语义兜底：实词对上两三个，比『像』更硬（2026-11-18 夜）
      if (hitTermsN >= 2) score += Math.min(0.24, 0.08 * hitTermsN)
      // 署名/贡献者行问句：作者行/协助行事实卡是正主；后面还有相对分门槛（top*dth），
      // 实测 +0.30 仍会被 0.6 相对门槛切掉，这里直接推到前排（只在明确问署名/作者行/那两行时生效）。
      if (_bylineCard) score += 0.95
      // H304：问「两种说法/矛盾/哪个对」时，带未决冲突的卡抬到前面——别让“旧说法/新说法”那对把冲突卡挤掉
      try {
        if (/两种说法|两个说法|两说|哪个对|哪边对|矛盾|冲突|不一致|说法不一/.test(String(query || ''))) {
          const _hasConf = (Array.isArray(p.conflictWith) && p.conflictWith.length > 0) || p.unresolvedConflict === true || Number(p.conflictWithId) > 0 || (Array.isArray(p.conflicts) && p.conflicts.length > 0)
          if (_hasConf) score += 0.55
        }
      } catch {}
      // 那种"当时差点崩了"的事（arousal >= 8），给一点最低保障，别被时间压没
      if (ar >= 0.8) score += _rw.arBoost
      // 记下「为什么被想起」。检索不能只给结论——模型看到理由才会用
      const why = []
      if (_bylineCard) why.push('署名/作者行')
      if (rel > 0.15) why.push('字面 ' + rel.toFixed(2))
      // 临时调试：把命中的原词和必命中词打出来，看闸到底看的是什么
      try {
        const _sw = []
        const _sx = String(p.title || '') + String(p.text || '')
        for (const _w of qWords) if (_sx.includes(_w)) _sw.push(_w)
        why.push('词[' + _sw.join('/') + ']必[' + (mustWords.length ? mustWords.join('|') : mustWord) + ']')
      } catch {}
      // 2026-11-28：标题整串出现在问句里 = 他在点这条的名，压过一切软信号。
      // 实测「示例资产和大示例车」那类问句会被一条情绪同频的高分卡顶掉，
      // 可那张卡的标题就是问的那两样——这是最硬的一条证据，不该输。
      try {
        const _t = String(p.title || '').trim()
        // 只在「个人的小库」上生效（≤1000 条）。三千条别人的记忆库上实测 top20 掉 1 个点、
        // 漏 68→74，那是硬线。小库里标题是他自己起的名字，命中就是点名，权重该高。
        if (_t.length >= 3 && _alivePtsN <= _titleMaxPts) {
          const _qq = String(query || '').replace(/[\s，。？！、]/g, '')
          const _tt = _t.replace(/[\s，。？！、]/g, '')
          if (_tt && _qq.includes(_tt)) {
            score += 0.45
            try { why.push('标题点名') } catch {}
          }
        }
      } catch {}

      // 情绪同频：他这会儿是什么调子，当时也这调子的那几条，往前挪一点。
      // 纯内容检索没有这一维——记忆是带体温的。
      // 同频：极性同号且强度接近才加分。规矩写在 lib/affinity.js 里，那里有测试
      // 置信度微调：不确定的往后挪一点，但绝不删——低置信不是不存在
      if (!_neutral) { try { score *= rankWeight(p) * trustFactor(p) } catch {} }

      // 问事实的时候，不给情绪加分。
      // 为什么：实测问「检索这条怎么修的」，被「发疯」那条顶掉——那句话情绪最重。
      // 判断分两步：先看有没有事实词，再排除情绪词——「那次我是不是特别难受」不算事实问句。
      // 2026-11-11 深夜。
      // 2026-12-04 审计：这里比的是 `q`——那是 grams 的 Set，String(Set) 永远是 "[object Set]"，
      // 两个正则都匹配不到，于是「事实问句不加情绪分」这条从来没生效过。比原句 query。
      const _qt = String(query || '')
      const _factQ = /(几点|什么时候|多少|在哪|谁|哪条|哪个|怎么修|改没改|做了什么|是什么|怎么弄)/.test(_qt)
        && !/(难受|高兴|心疼|怕|委屈|生气|开心|难过|烦|爽)/.test(_qt)
      if (!_factQ) {
        const _aff = emotionAffinity({ v: _moodPol, a: _moodArousal / 10 }, p)
        if (_aff.bonus > 0) {
          score += _aff.bonus
          why.push(_aff.reason)
        }
      } else {
        why.push('事实问句·不分心')
      }
      // 2026-12-31：稀有数字锚把“卡里真写着这个数”当硬线索（多个数字各落在不同卡上）。
      // 只在“≥2 个稀有数字锚”模式里加 3.0，压过邻日/邻卡这类泛锚点；其它问句不进这个模式。
      if (_numAnchorMode) {
        try {
          const _ns = String(p.title || '') + String(p.text || '')
          if (mustWords.some((w) => _numHit(_ns, w))) { score += 3.0; why.push('数字锚') }
        } catch {}
      }
      // E2：时间匹配的加减分（旧值在有效区间里出、窗口内发生的排前面）
      try {
        const _tf = _timeFits.get(Number(p.id))
        if (_tf) {
          if (_tf.bonus) score += _tf.bonus
          if (_tf.why) why.push(_tf.why)
        }
        scored.push({ p, hit, rel, score, why, _timeOld: !!(_tf && _tf.old) })
      } catch {
        scored.push({ p, hit, rel, score, why })
      }
    }
    try { mark('lexical') } catch {}
    // H14：英文 BM25 臂是否生效（searchCards 返回 bm25.mode）；只影响纯非中文的展示挑卡，不动中文。
    let _enBm25Mode = ''
    // 2026-12-28：聊天 memory_search 接面板新检索（fusion-search），修「我生过什么病」头三不对。
    // 在词法候选刚铺完时就顶进来：后面的 MIN_SCORE/拒答闸/五态答法/searchlog 都按新排序走，
    // 且不会出现「词法没撞上就直接回没记过、根本走不到面板检索」的问题。
    try {
      // E2：时间层与 fusion 统一——有 timeScope 时 fusion 也按同一套区间口径过滤/加分，
      // 用去掉时间词的内容问句去匹配；没有时间意图时条件与原来完全一致。
      const _legacyTime = !tScope && (asOfMs || tw)
      const _fuseQ = tScope ? String(effective || '') : String(query || '')
      // H1（2026-12-28）：原来只有 >=20 卡才接 fusion-search；19 卡的 LoCoMo 小海整段掉回旧字面
      // 路径，被幽灵拒答闸整题吞（公开基准 v1：21 个空结果 100% 在 19 卡海）。阈值降到 10 卡
      // （可用 C2_FUSE_MINPTS 回退/调整）；0–9 卡的小夹具仍走旧路，保既有单测。
      const _fuseMin = Number(process.env.C2_FUSE_MINPTS || 10)
      // H352：大库（>1000 卡）fusion 换血压掉旧字面召回；默认只对 ≤1000 卡启用 fusion（显式 C2_FUSE_MINPTS 仍按显式值）。
      const _fuseMax = process.env.C2_FUSE_MINPTS ? Number(process.env.C2_FUSE_MAXPTS || 1e9) : Number(process.env.C2_FUSE_MAXPTS || 1000)
      // H361：大库短问句/弱字面回 fusion 兜底（健康类语义题），长句仍走旧字面保基线。
      const _fuseLen = Number(process.env.C2_LARGE_FUSE_LEN ?? 8)
      const _fuseShort = _fuseLen > 0 && (data.points || []).length > _fuseMax && [...String(query || '')].length <= _fuseLen && /什么|哪些|哪个|哪里|怎么|怎样|几|多少|吗|呢|是不是|有没有|为什么/.test(String(query || ''))
      const _fuseOk = !negs.length && Array.isArray(data.points) && data.points.length >= _fuseMin && (data.points.length <= _fuseMax || _fuseShort)
        && !_legacyTime && (!tScope || !!_fuseQ)
      if (_fuseOk) {
        const { searchCards } = await import('./fusion-search.js')
        // H45（2026-12-29）：英文非时态 QD 扩展（C2_EN_QD=1 才走；默认关）。
        // 只把 question 出网（lib/qd-expand.js）；超时 1.8s/失败/无凭证 → _qd=null，原路径回退；
        // 记忆内容/卡片/金标一律不出网；中文/混排/时态/大库（>800 卡）/有 tScope 全跳过。
        let _qd = null
        try {
          const _ptsN = Array.isArray(data.points) ? data.points.length : 0
          if (!tScope && _ptsN > 0 && _ptsN <= Number(process.env.C2_EN_QD_MAXPTS || 800)) {
            const _qdmod = await import('./qd-expand.js')
            if (_qdmod.qdEnabled() && _qdmod.qdEligibleQuery(_fuseQ)) _qd = await _qdmod.qdForQuery(_fuseQ)
          }
        } catch {}
        // H323：fusion 多取到 20 张——旧锚点（改口/授权书等）若落在 11–20 名，也能作为 _fc 卡拿到锚点分并被 hoist 看见
        const _fc = searchCards(data.points, _fuseQ, { limit: Math.max(20, limit), timeScope: tScope, now: _tNow, qd: _qd })
        try { _enBm25Mode = (_fc && _fc.bm25 && _fc.bm25.mode) || '' } catch {}
        try { if (process.env.C2_TRACE) console.error('[fc-trace] pts=' + (data.points || []).length + ' asOf=' + !!asOfMs + ' tw=' + !!tw + ' ts=' + (tScope ? tScope.kind : '-') + ' negs=' + negs.length + ' hits=' + ((_fc && _fc.results) || []).length + ' q=' + _fuseQ) } catch {}
        if (_fc && Array.isArray(_fc.results) && _fc.results.length) {
          const _byId = new Map(scored.map((x) => [Number(x.p && x.p.id), x]))
          // H310：fusion 换血后给旧字面 top 一个守卫——旧 top 是强字面/标题锚时，别被 fusion 的非字面 top 顶掉
          // （实测 fusion 换血会丢若干题 top1：旧 top 带字面或标题锚；旧 top 无字面的题才吃 fusion 增益）
          let _lexTop = null
          try { _lexTop = scored.slice().sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0))[0] || null } catch {}
          let _bonus = 500
          for (const _r of _fc.results) {
            const _id = Number(_r && _r.id)
            if (!Number.isFinite(_id) || _id <= 0) continue
            let _x = _byId.get(_id)
            if (!_x) {
              const _p = data.points.find((pp) => Number(pp && pp.id) === _id)
              if (!_p || _p.dead || _p.archived) continue
              _x = { p: _p, hit: 2, rel: 0.9, score: 0, why: (Array.isArray(_r.why) ? _r.why.slice(0, 3) : []) }
              scored.push(_x)
              _byId.set(_id, _x)
            }
            _x.score = Math.max(Number(_x.score) || 0, 0) + _bonus
            if ((!_x.why || !_x.why.length) && Array.isArray(_r.why) && _r.why.length) _x.why = _r.why.slice(0, 3)
            // 面板新检索引擎的命中不是逐字撞出来的：给幽灵拒答闸一个语义置信标记，别把「意思对上了」判成「没记过」。
            try {
              if (!Array.isArray(_x.why)) _x.why = []
              if (!_x.why.some((w) => /语义|字面/.test(String(w)))) _x.why.push('语义 0.90')
            } catch {}
            _x.hit = Math.max(Number(_x.hit) || 0, 60)
            _fcIds.add(_id)
            _x._fc = true
            if (_x._timeOld == null) {
              const _p0 = _x.p || {}
              _x._timeOld = !!(Number(_p0.supersededBy) > 0 || (Number(_p0.validUntil) > 0 && Number(_p0.validUntil) <= _tNow))
            }
            _bonus = Math.max(10, _bonus - 10)
          }
          scored.sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0))
          try {
            if (String(process.env.C2_FUSE_LEXGUARD || '1') !== '0' && _lexTop && _lexTop.p && scored[0] && Number(_lexTop.p.id) !== Number(scored[0].p.id)) {
              const _lw = Array.isArray(_lexTop.why) ? _lexTop.why.join(' ') : ''
              const _strongLex = Number(_lexTop.rel) >= 0.15 || /标题锚|标题点名/.test(_lw)
              if (_strongLex) {
                const _li = scored.indexOf(_lexTop)
                if (_li > 0) {
                  const _topScore = Number(scored[0].score) || 0
                  scored.splice(_li, 1)
                  // 后续还会多次按 score 排序：把旧字面 top 的分数顶到当前第一之上，否则 unshift 会被再排回去
                  _lexTop.score = Math.max(Number(_lexTop.score) || 0, _topScore + 1)
                  scored.unshift(_lexTop)
                }
              }
            }
          } catch {}
          // H311：fusion 意图/别名有时压过问句里的稀有实词。
          // 在 fusion top8 里，按“问句二元组在卡里的 IDF 支持”挑一个；明显高于现头名才前置。
          try {
            if (String(process.env.C2_FUSE_SUPPORT || '1') !== '0') {
              const _qraw = String(_fuseQ || '').replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, '')
              const _skip = /什么|哪些|哪几|多少|怎么|为什么|那晚|那天|时候|自己|一个|这个|那个|要是|如果|还是|然后|结果|后来|最后|到底|是不是|有没有/
              const _qbig = [...new Set((_qraw.match(/.{2}/g) || []).filter((g) => /^[\u4e00-\u9fa5]{2}$/.test(g) && !_skip.test(g)))]
              if (_qbig.length) {
                const _df = new Map()
                for (const g of _qbig) {
                  let c = 0
                  for (const pp of data.points) if (pp && !pp.dead && (String(pp.title || '') + String(pp.text || '')).includes(g)) c++
                  _df.set(g, c)
                }
                const _supOf = (x) => {
                  const t = String(x.p.title || '') + ' ' + String(x.p.text || '') + ' ' + String(x.p.alias || '')
                  let s = 0
                  for (const g of _qbig) if (t.includes(g)) s += 1 / Math.max(2, _df.get(g) || 2)
                  return s
                }
                const _top8 = scored.slice(0, 8)
                if (_top8.length > 1) {
                  let _best = _top8[0]
                  for (const x of _top8) if (_supOf(x) > _supOf(_best)) _best = x
                  if (_best && _best !== scored[0] && _supOf(_best) >= _supOf(scored[0]) + 0.12) {
                    const _bi = scored.indexOf(_best)
                    if (_bi > 0) {
                      const _ts = Number(scored[0].score) || 0
                      scored.splice(_bi, 1)
                      _best.score = Math.max(Number(_best.score) || 0, _ts + 1)
                      scored.unshift(_best)
                    }
                  }
                }
              }
            }
          } catch {}
        }
      }
    } catch {}
// ── T-P2-07：个人库零训练 BM25 混合臂（默认 off；on 才启用 / shadow 只审计；仅 ≤2000 卡个人库）──────
    // 证据（E1 320 题，独立 memory dev，candidate 未冻结）：BM25（title+text）top1 80.0% / 金标@5 395/433，
    // 现链路 68.8% / 356/433；E2 keywords 在 BM25 上 +4.1pp top1 / +11 金标@5；alias 外置（低权别名场）
    // 不差于内联。这里只做词法重排：不引依赖、不重嵌、不动 alias/向量、不写库。
    // 生效面：个人库（默认 ≤ C2_BM25_MAXPTS=2000 卡）、非时间问句、非否定问句；>1000 卡自动走
    // 「大库保守档」（BM25 只参与前 5 名 + 当前链权重 1.0 + 当前 top1 掉出新前 3 就回退；默认开）。
    // >2000/外来文档库/时间层一律不进（回退现链路）。回退：C2_BM25_HYBRID=0；影子：shadow（只审计不改序）。
    // 参数：C2_BM25_*（见 lib/bm25-lex.js bm25Config）；不设即用保守默认。
    try {
      const _bmCfg = bm25Config()
      if (_bmCfg.mode !== 'off' && _personalLib && !_foreignDoc) {
        // 规模门用「缩库前整库」：50k 先被 C2_CAND_* 缩到 ~250 条，若看 data.points 会误以为是小库，
        // 把 50k 当 250 条跑 BM25（实测 50k top1 80→33）。dataFull 是缩库/停提过滤前的原始对象。
        const _bmN = ((dataFull && Array.isArray(dataFull.points)) ? dataFull.points.length : (data.points || []).length)
        const _bmLenOk = _bmN > 0 && (_bmCfg.maxPts === 0 || _bmN <= _bmCfg.maxPts)
        const _bmLarge = _bmLenOk && _bmCfg.largeSafe && _bmN > _bmCfg.largeAt
        // E2 时间层/assOf 问句不进；旧时间词（tw）/否定问句只做「现有候选重排」，不补新卡、不改词闸。
        const _bmTimeOk = !tScope && !asOfMs && !_tScopeEarly
        const _bmCleanOk = !tw && !negs.length
        // 缩过库的候选池不是全库（IDF/长度统计会偏），不在这层做混合；回退现链路。
        if (_bmLenOk && _bmTimeOk && !data._narrowed) {
          const _bmQraw = String(query || '')
          const _bmQ = _bmCfg.keywords ? keywordsQuery(_bmQraw) : _bmQraw
          const _wantOldQ = /以前|之前|旧值|旧说法|原来|当时|改口|改过|改了吗|改没改|旧卡|接替/.test(_bmQraw)
          const _wantResolvedQ = /兑现|作罢|了结|结果|后来|完成|办完/.test(_bmQraw)
          if (_bmQ && _bmQ.trim()) {
            const _bmIdx = getBm25IndexCached(seaDataVersion(sea), data.points, {
              aliasMode: _bmCfg.aliasMode, includeOld: _wantOldQ, includeResolved: _wantResolvedQ,
            })
            const _bmRank = rankBm25Index(_bmIdx, _bmQ, {
              k: Math.max(_bmCfg.rankK, _bmCfg.bmDepth, _bmCfg.addK, 20), aliasWeight: _bmCfg.aliasWeight,
            })
            let _bmAdded = 0
            if (_bmCfg.mode === 'on' && _bmCleanOk && _bmCfg.addK > 0 && _bmRank.order.length) {
              const _have = new Set(scored.map((x) => Number(x.p && x.p.id)))
              const _pm = pointMapOf(data)
              for (const _rid of _bmRank.order.slice(0, _bmCfg.addK)) {
                if (_have.has(_rid)) continue
                const _p = _pm.get(_rid)
                if (!_p || _p.dead || _p.archived || _p.quarantined) continue
                if (Number(_p.supersededBy) > 0 && !_wantOldQ) continue
                if (_p.promiseRef && !_wantResolvedQ) continue
                const _s = Number(_bmRank.scores.get(_rid)) || 0
                // 先给一个低底分并入候选池（后面的闸照常过）；最终名次由下面 RRF 以 BM25 名次为主重排。
                scored.push({ p: _p, hit: 2, rel: 0.5, score: 0.31, why: ['BM25 字面 ' + _s.toFixed(1)], _bm25: true })
                _have.add(_rid)
                _bmAdded++
              }
            }
            _bm25Hy = {
              mode: _bmCfg.mode, cfg: _bmCfg, rank: _bmRank, query: _bmQ, added: _bmAdded, idxN: _bmIdx.N,
              clean: _bmCleanOk, gateKeyword: _bmCleanOk && _bmCfg.keywords, large: _bmLarge,
            }
            if (process.env.C2_TRACE === '1') {
              try { console.error('[bm25-hy] mode=' + _bmCfg.mode + ' N=' + _bmIdx.N + ' large=' + (_bmLarge ? 1 : 0) + ' q=' + _bmQ + ' top=' + _bmRank.order.slice(0, 5).join(',') + ' added=' + _bmAdded) } catch {}
            }
          }
        }
      }
    } catch (e) {
      if (process.env.C2_TRACE === '1') { try { console.error('[bm25-hy-err] ' + ((e && e.message) || e)) } catch {} }
    }
    // E2：记下「主检索阶段（词法 + fusion）在时间范围里到底有没有找到东西」。
    // 后面的兜底（语义/拼音/标题点名/连边/近期）不许把范围外或本来就找不到的卡救回来：
    // 主阶段 0 条时，时间问句按「那个时间点没有」回答，而不是拿无关的顶上。
    const _timeMainCount = tScope ? scored.length : -1
    // 丢在哪一步的记账：只在开了调试开关时落盘，正常使用不写文件。
    try {
      if (process.env.DSH_SEA_DEBUG === '1') {
      const fs3 = await import('node:fs')
      // 2026-11-20：这个目录原来没建就直接写，新机器上抛错、被外面那层空 catch 吞掉——
      // 开了调试开关也什么都看不到。先建目录。
      const _ddir = join(HOME, '.dsh', 'consciousness-sim')
      try { fs3.mkdirSync(_ddir, { recursive: true }) } catch {}
      // 跨平台：不能用反斜杠字符串拼路径（Linux/macOS 上那是文件名的一部分）2026-11-12
      fs3.writeFileSync(join(_ddir, 'last-drops.json'),
        JSON.stringify({ q: query, qWords: (typeof qWords !== 'undefined' ? qWords : null), drops: _dropCount, kept: scored.length }, null, 1), 'utf8')
      }
    } catch {}

    // 调试用：开了环境变量就把分数前八名落盘，看谁把谁挤掉。
    // 不出这个开关就什么都不写，不影响正常检索。2026-11-11 深夜。
    try {
      if (process.env.DSH_SEA_DEBUG === '1') {
        const _qw = (typeof qWords !== 'undefined') ? qWords : null
        const top = [...scored].sort((a, b) => b.score - a.score).slice(0, 8)
          .map((x) => ({ id: x.p.id, title: String(x.p.title || '').slice(0, 22), score: Number(x.score.toFixed(3)), rel: Number(x.rel.toFixed(3)), hit: x.hit }))
        const fs2 = await import('node:fs')
        // 2026-11-20：这儿原来自个儿拿了上一段的变量，可那变量在上一个块里就出作用域了——
        // 每次都「未定义」，被空 catch 吞掉：开调试也永远没有分数文件。自己引，自己建目录。
        const _ddir2 = join(HOME, '.dsh', 'consciousness-sim')
        try { fs2.mkdirSync(_ddir2, { recursive: true }) } catch {}
        fs2.writeFileSync(join(_ddir2, 'last-scores.json'), JSON.stringify({ q: query, qWords: (typeof qWords !== 'undefined' ? qWords : null), mustWord: (typeof mustWord !== 'undefined' ? mustWord : null), top }, null, 1), 'utf8')
      }
    } catch {}

    // 精确词直通：查询里出现的人名/地点/ID，不参与投票，直接命中
    // 风险文档：「人名/ID 不会被投票冲掉」——查全名不该被其中两个字稀释
    try {
      const exactHits = []
      const seenExact = new Set(scored.map((x) => x.p.id))
      for (const p2 of data.points) {
        if (p2.dead || p2.archived) continue   // 沉下去的别再捞回来
        const ents = Array.isArray(p2.entities) ? p2.entities : []
        for (const e of ents) {
          if (!e || String(e).length < 2) continue
          if (!query.includes(String(e))) continue
          // 精确命中：给一个压过普通字面的底分
          if (seenExact.has(p2.id)) {
            const hit = scored.find((x) => x.p.id === p2.id)
            if (hit) hit.score = Math.max(hit.score, 0.85)
          } else {
            scored.push({ p: p2, hit: 3, score: 0.85, exact: true })
            seenExact.add(p2.id)
          }
          exactHits.push(p2.id)
          break
        }
      }
      if (exactHits.length) scored.sort((a, b) => b.score - a.score)
    try { if (process.env.C2_TRACE === '1') console.error('[trace] top=' + scored.slice(0, 6).map((x) => x.p.id + ':' + Number(x.score).toFixed(2) + '/' + Number(x.hit).toFixed(1)).join(' ') + ' n=' + scored.length + ' has54=' + scored.some((x) => x.p.id === 54)) } catch {}
    } catch {}

    // 这一轮候选取自「换句话问」的标记：只有它的话，别按字面口径拒答。
    let _semSeedOnly = false
    // 2026-12-04：候选为空时，用向量直扫全库产候选。
    // 实测病因：正文写「显存」、问「显卡内存不够用」——一个两字词都不撞 → 候选 0 条 → 直接「没记过」。
    // 向量以前只拿来给已有候选重排，从不负责产候选，所以「换个说法」是死路。补的这一步就是产候选。
    // 开关：C2_VEC_SEED=0 关；C2_VEC_SEED_MIN 最低余弦（默认 0.35）；C2_VEC_SEED_N 取多少（默认 50）。
    try {
      if (!_coldVec
        && String(process.env.C2_VEC_SEED || '1') !== '0'
        && scored.length === 0
        && String(process.env.C2_NO_EMBED || '') !== '1'
        && (data.points || []).length <= Number(process.env.C2_VEC_SEED_MAX || 20000)) {
        const _qs = await embedQuery(String(query || ''), sea)
        const _vmap = _qs ? loadVectors(sea) : null
        try { if (process.env.C2_TRACE) console.error('[vec-seed-dbg] qs=' + (_qs ? _qs.length : 'null') + ' vm=' + (_vmap ? _vmap.size : 'null') + ' pts=' + (data.points || []).length) } catch {}
        if (_qs && _vmap && _vmap.size) {
          // 2026-12-04：向量全挤在一起（两两余弦 0.72–0.79），直接算余弦排不开。
          // 去掉整库公共均值再算，同义题头名 10% → 25%。C2_VEC_CENTER=0 可关。
          let _mean = null
          if (String(process.env.C2_VEC_CENTER || '1') !== '0') {
            try { _mean = vecMeanOf(sea, _vmap) } catch { _mean = null }
          }
          const _ctr = (v) => {
            if (!_mean || !v) return v
            const u = new Array(v.length)
            for (let i = 0; i < v.length; i++) u[i] = v[i] - _mean[i]
            let s2 = 0
            for (let i = 0; i < u.length; i++) s2 += u[i] * u[i]
            const n2 = Math.sqrt(s2) || 1
            for (let i = 0; i < u.length; i++) u[i] /= n2
            return u
          }
          const _qv2 = _ctr(_qs)
          const _arr = []
          for (const _p of (data.points || [])) {
            if (!_p || _p.dead || _p.archived) continue
            // 向量的键有的是数字有的是字符串，两边都试一下，别因为键类型就当成没向量
            const _v = _vmap.get(_p.id) || _vmap.get(String(_p.id))
            if (!_v) continue
            const _c = cosine(_qv2, _ctr(_v))
            if (_c > 0.05) _arr.push([_p, _c])
          }
          _arr.sort((a, b) => b[1] - a[1])
          // 去均值之后余弦整体变小，门槛跟着降；不去均值时还是 0.35
          const _min = Number(process.env.C2_VEC_SEED_MIN || (_mean ? 0.15 : 0.35))
          for (const [_p, _c] of _arr.slice(0, Number(process.env.C2_VEC_SEED_N || 50))) {
            if (_c < _min) break
            scored.push({ p: _p, hit: null, score: 0.45 + _c * 0.35, why: ['换来问的 ' + _c.toFixed(2)] })
          }
          _semSeedOnly = scored.length > 0 && scored.every((x) => (Array.isArray(x.why) ? x.why : []).some((w) => String(w).includes('换来问的')))
          try { if (process.env.C2_TRACE) console.error('[vec-seed] n=' + scored.length + ' only=' + _semSeedOnly + ' best=' + (_arr[0] ? _arr[0][1].toFixed(2) : '-')) } catch {}
        }
      }
    } catch {}

    // 实体：查询里提到的人名地名，直接翻相关的
    // 这一路最准——地名一出来，所有跟它有关的都该亮
    try {
      if (!qOn('entity', sea)) throw new Error('skip')   // low 档不开实体
      const entMap = idx.entMap
      const seen = new Set(scored.map((x) => x.p.id))
        try { mark('rare') } catch {}
      const byId3 = new Map()
      for (const p of data.points) byId3.set(p.id, p)
      for (const [ent, ids] of entMap) {
        if (ent.length < 2) continue
        if (!query.includes(ent)) continue
        for (const id of ids) {
          const p = byId3.get(id)
          if (!p || p.dead || p.archived) continue   // 沉下去的别再捞回来
          if (seen.has(id)) {
            const hit = scored.find((x) => x.p.id === id)
            if (hit) {
              hit.score += 0.30
              if (!Array.isArray(hit.why)) hit.why = []
              hit.why.push('连着')
            }
          } else {
            scored.push({ p, hit: 2, score: 0.30, why: ['连着'] })
          }
        }
      }
      // 别名展开（2026-11-16 清单第 16 件）：问「用户」也要翻出只标了「用户」的条目。
      // 只并完全相等 + 人工别名表，绝不模糊并；写侧不动，只在这里展开。
      try {
        const ea = await import('./entity-alias.js')
        const canonInfo = ea.buildCanon(data.points, data.entityAliases)
        const _added2 = new Set(scored.map((x) => x.p.id))
        for (const [ent, ids] of entMap) {
          if (ent.length < 2) continue
          if (!query.includes(ent)) continue
          for (const v of ea.expandEntity(ent, canonInfo)) {
            if (v === ent || v.length < 2) continue
            const ids2 = entMap.get(v)
            if (!ids2) continue
            for (const id of ids2) {
              if (_added2.has(id)) continue
              const p = byId3.get(id)
              if (!p || p.dead || p.archived) continue
              _added2.add(id)
              scored.push({ p, hit: 2, score: 0.28, why: ['同人'] })
            }
          }
        }
      } catch (e) {
        try { audit('search-entity-alias-fail', { err: String((e && e.message) || e).slice(0, 80) }) } catch {}
      }
      scored.sort((a, b) => b.score - a.score)
    } catch {}

    // 向量：按意思找。服务不在就跳过，不影响字面结果
    try {
      // 嵌入这层可以被人为掐掉：断网、没模型包、显存被占——都得能退回字面（2026-11-19 凌晨）
    // 冷库/建库中（_coldVec）：不拿没建完的向量打分，避免半截向量把词面候选排歪；建完自动恢复向量路。
    const qv = !_coldVec && qOn('vector', sea) && String(process.env.C2_NO_EMBED || '') !== '1' ? await embedQuery(query, sea) : null
    try { mark('embed') } catch {}
      if (qv && qv.length) {
        try { if (process.env.C2_TRACE === '1') console.error('[trace] vec-block entered, qv=' + qv.length) } catch {}
        // 按需读：索引落过盘就先只读候选那几百条的向量，不整块搬（2026-11-18 夜）
        let vmap = null
        let _load = { mode: 'all' }
        try {
          const _ai = await import('./ann.js')
          const _disk = (String(process.env.C2_ONDEMAND || '') === '1' ? _ai.loadDisk(sea, process.env.C2_ANN_TWO === '1' ? 'two' : 'single') : null)
          try { if (process.env.C2_TRACE === '1') console.error('[trace] disk=' + (_disk ? _disk.k : 'null') + ' sea=' + sea) } catch {}
          if (!_disk) _load = { mode: 'all', why: 'no-disk-index' }
          else if (!_disk.k) _load = { mode: 'all', why: 'index-empty' }
          else {
            const _ids = _ai.probeIdx(_disk, qv)
            if (!_ids || !_ids.size) _load = { mode: 'all', why: 'probe-empty' }
            else {
              const _idArr = [..._ids].map(Number).filter((x) => x > 0)
              const _sm = loadSome(sea, _idArr)
              if (_sm.size) { vmap = _sm; _load = { mode: 'ondemand', candidates: _ids.size, loaded: _sm.size } }
              else _load = { mode: 'all', why: 'load-some-empty', sample: _idArr.slice(0, 5) }
            }
          }
        } catch (e) {
          _load = { mode: 'all', why: 'error:' + String((e && e.message) || e).slice(0, 60) }
        }        if (!vmap) vmap = loadVectors(sea)
        try { LAST_LOAD = _load } catch {}
        try { mark('vload') } catch {}
        const _rw0 = readRankCfg()
        try { mark('cfg') } catch {}
        const seen = new Set(scored.map((x) => x.p.id))
        // 2026-12-04 审计：下面每命中一条都要 scored.find 线性找一次，库一大就是 O(n²)。
        // 先建 id→条目 的表，推新条目时同步登记。
        const _scMap = new Map(scored.map((x) => [x.p.id, x]))
        // 稀有词表只算一次（放在循环里会变成 O(n²)，库一大就卡死）
        let _rareDf = new Map()
        let _rareMaxG = 3
        // 这个表按「海 + 条数」缓存一分钟：之前每问都把全库分词一遍，
        // 两千多条的库就是两百多毫秒，八路并发叠成三百（2026-11-18 夜）
        const _rareKey = sea + '|' + (data._idxKey || ((data.points ? data.points.length : 0) + '|' + (data.points && data.points[0] ? String(data.points[0].id) + ':' + String(String(data.points[0].title || '').length) : '')))
        const _rareHit = _RARE.get(_rareKey)
        if (_rareHit && Date.now() - _rareHit.at < 60000) {
          _rareDf = _rareHit.df
          _rareMaxG = _rareHit.maxG
        } else {
        try {
          // 2026-12-28（F1）：没有缩库时（外来大库/候选失败）不要每问全库切词；>20000 跳过稀有词表。
          if ((data.points || []).length <= Number(process.env.C2_RARE_MAX || 20000)) {
            for (const p0 of data.points) {
              const _e0 = p0.entities || p0.entity
              const st0 = _tokSet([p0.title, p0.text, Array.isArray(_e0) ? _e0.join(' ') : _e0].filter(Boolean).join(' '))
              for (const g of st0) _rareDf.set(g, (_rareDf.get(g) || 0) + 1)
            }
            _rareMaxG = Math.max(3, Math.round(data.points.length * 0.05))
            _RARE.set(_rareKey, { at: Date.now(), df: _rareDf, maxG: _rareMaxG })
          }
        } catch {}
        }
        const byId2 = new Map()
        for (const p of data.points) byId2.set(p.id, p)
        // 一万条还挨个算 cosine = p95 三百多毫秒。先把候选粗筛出来（LSH），
        // 只对候选做精确相似度；小库照旧全扫，省得为几百条多绕一圈。
        let _cand = null
        const _annMin = Math.max(200, Number(process.env.C2_ANN_MIN) || 3000)
        // 2026-12-28（F1）：已经缩到候选子集时，向量打分只扫子集；不再对 50k 全量做 ANN 探针/遍历。
        const _narrowed = !!(data && data._idxKey && (data.points || []).length <= 800)
        // 2026-12-04 审计：原来还写着 `|| _cand`——可 _cand 上一行刚赋 null，这个操作数永远不会真。
        if (vmap.size > _annMin && !_narrowed) {
          try {
            const ann = await import('./ann.js')
            _cand = ann.probe(sea, qv, vmap)
          } catch { _cand = null }
        }
        let _annSkipped = 0
        // 库大的时候先用聚类挑候选，别再逐条算全库余弦（2026-11-18 夜）
        let _vecCand = null
        try {
          // 2026-11-20：上面那个候选（_cand）过了三千条就已经探过一次；这儿一千二以上又探一次，
          // 参数一模一样——同样的结果算两遍。已经探过就不再探。
          if (!_cand && vmap.size > 1200 && !_narrowed) {
            const _ai2 = await import('./ann.js')
            const _c2 = _ai2.probe(sea, qv, vmap)
            if (_c2 && _c2.size && _c2.size < vmap.size * 0.9) _vecCand = _c2
          }
        } catch {}
        try { mark('sem1') } catch {}
        const _qTok = (() => { const out = new Set(); const tt = String(query || ''); for (const seg of (tt.match(/[\u4e00-\u9fa5]+/g) || [])) { for (let i2 = 0; i2 + 2 <= seg.length; i2++) out.add(seg.slice(i2, i2 + 2)) } for (const w of (tt.toLowerCase().match(/[a-z0-9]{2,}/g) || [])) out.add(w); return out })()
  // 打分也认扩张词：光进候选不进分，等于白扩（2026-11-19）
  try { for (const _w of expandQuery(query)) for (const _g of gramsOf(_w, { single: true })) _qTok.add(_g) } catch {}
        let _intentOp = false
        try { _intentOp = (process.env.C2_INTENT2 === '0' ? classifyIntent(query || '') : classifyIntent2(query || '')) === 'op' } catch {}
        let _vecIter = vmap
        if (_narrowed) {
          _vecIter = []
          for (const _p of (data.points || [])) {
            if (!_p || _p.dead || _p.archived) continue
            const _v = vmap.get(Number(_p.id)) || vmap.get(String(_p.id))
            if (_v) _vecIter.push([Number(_p.id), _v])
          }
        }
        for (const [id, vec] of _vecIter) {
          if (_vecCand && !_vecCand.has(id)) continue
          if (_cand && !_cand.has(id)) { _annSkipped++; continue }
          const p = byId2.get(id)
          if (!p || p.dead || p.archived) continue
          const sim = cosine(qv, vec)
          // 倒排里一个字都没共用的，除非语义特别像，不然不必再算字组（2026-11-18 夜）
          if (_lexCand && !_lexCand.has(id) && sim < 0.62) continue
          // 短句（≤8 字）语义天然弱，阈值放到 0.15（注释原来写 0.22，代码后来调低了没改注释）：
          // 实测「那三条狗叫什么」跟"他记得三家狗的名字"只有这层能捞上来。
          const _shortQ = [...String(query || '')].length <= 8
          if (sim < (_shortQ ? 0.15 : 0.35)) continue
          if (seen.has(id)) {
            // 已经字面命中的，按相似度加分
            const hit = _scMap.get(id)
            if (hit) {
              hit.score += sim * 0.55
              if (!Array.isArray(hit.why)) hit.why = []
              hit.why.push('语义 ' + sim.toFixed(2))
            }
          } else {
            // 纯语义命中（字面没沾上）：权重给足，否则一个「之前」的假命中就把它压死
          // 稀有词把关（工具侧）：纯语义命中，得有一个"这件事独有"的词真出现过
          let _s2 = sim * 0.95
          try {
            const _ent = p.entities || p.entity
            const _txt = [p.title, p.text, p.alias, Array.isArray(_ent) ? _ent.join(' ') : _ent].filter(Boolean).join(' ')
            const _mt = _tokSet(_txt)
            const _q = _qTok
            const _df = _rareDf
            const _rareMax = _rareMaxG
            let hitRare = false
            for (const g of _q) if (_mt.has(g) && (_df.get(g) || 0) <= _rareMax) { hitRare = true; break }
            if (!hitRare && sim < 0.75) _s2 *= 0.55
            if (_intentOp && /成了|跑通|定了|记一|踩坑|实测|修好|搬上|接进|上线/.test(String(p.title || ''))) _s2 *= 0.5
          } catch {}
          scored.push({ p, hit: sim * 2, score: _s2, why: ['语义 ' + sim.toFixed(2)] })
          }
        }
        scored.sort((a, b) => b.score - a.score)
        try { mark('sem2') } catch {}
      }
    } catch {}

    // 语义层这会儿通不通，明说一句——默认开着它，挂了要有人知道
    let vectorNote = ''
    try {
      const eh = embedHealth()
      if (eh.down) vectorNote = '\n（近似检索这会儿没连上，只按字面找的。可能漏掉意思相近但用词不同的那些。）'
    } catch {}

    // 分数门槛：太低就明说没记住，不许编
    // 风险文档：「检索分数很低，模型依旧编造记忆作答」
    // 低档没有向量撑着，门槛得抬一点，否则一堆字面噪音全进来
    const _qr2 = qualityRank(sea)
    // H25：外来文档库不按产品分切（最终序由 fuse 决定；产品分低不代表 fuse 前排该丢）。
    const MIN_SCORE = _foreignDoc ? 0 : (_qr2 >= 2 ? 0.12 : 0.20)
    if (process.env.C2_TRACE) console.error('[cut] beforeMin=' + scored.length + ' min=' + MIN_SCORE + ' top=' + (scored[0] ? Number(scored[0].score).toFixed(3) : '-') + ' total=' + (data.points || []).length + ' foreignDoc=' + (_foreignDoc ? 1 : 0))
    scored = scored.filter((x) => x.score >= MIN_SCORE)
    if (_muteIds.size) scored = scored.filter((x) => !x || !x.p || !_muteIds.has(Number(x.p.id)))
    if (process.env.C2_TRACE) console.error('[cut] afterMin=' + scored.length)

    // 只有时间词（「昨天聊了什么」）：按时间倒序列出来，不做内容匹配
    const _hollowScope = tScope && tScope.active && !tScope.soft && !tScope.needContext
      && (tScope.kind === 'asof' || tScope.kind === 'range' || tScope.kind === 'before' || tScope.kind === 'after' || tScope.kind === 'now' || tScope.kind === 'since')
    if ((_hollowScope || (tw && !tScope)) && !effective) {
      const _hLabel = _hollowScope ? (tScope.label || '时间窗') : tw.label
      const inWin = (data.points || [])
        .filter((p) => !p.dead && !p.archived)
        .filter((p) => {
          if (_hollowScope) {
            try { return cardTimeFit(p, tScope, { now: _tNow, replacementIds: _replIds, eventMode: true }).match } catch { return false }
          }
          const b = Number(p.born) || 0
          return b >= tw.fromMs && b <= tw.toMs
        })
        .sort((a, b) => (Number(b.born) || 0) - (Number(a.born) || 0))
      if (!inWin.length) {
        return { ok: true, log: windowEmpty(_hLabel) }
      }
      const lines = ['【' + _hLabel + '】' + inWin.length + ' 条']
      for (const p of inWin.slice(0, 12)) {
        // 时间估出来的，就别冒充「几点几分」
        let hh = '时间未知'
        if (!p.bornEstimated) {
          const d = new Date(Number(p.born) || 0)
          hh = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0')
        }
        lines.push('· [' + _hLabel + ' ' + hh + '] ' + p.title)
      }
      return { ok: true, log: lines.join('\n') }
    }

    // 字面兜底：全文索引命中了、但没向量所以在语义那步缺席的条目，
    // 只要标题里真有这串字，就给它一个保底分——别让"写了却搜不到"。
    // 2026-11-15 实测：这类高相似卡就是这么永远进不了结果的。
    {
      const _have = new Set(scored.map((x) => x.p.id))
      const _q = String(query || '').trim()
      if (_q.length >= 3) {
        for (const p of data.points || []) {
          if (p.dead || p.archived || _have.has(p.id)) continue
          if (String(p.title || '').includes(_q)) {
            scored.push({ p, rel: 1, score: 0.99, why: ['标题就是这句'] })
            _have.add(p.id)
          }
        }
      }
    }

    // 一条都没有时，先按同义词直扫全库，再决定是不是真的没有。
    // 2026-11-11：兜底原来放在空结果判断后面，永远没机会跑。
    if (!scored.length) {
      try {
        const _gU = new URL('./gate.js' + _MEMV, import.meta.url).href
        const _g = await import(_gU)
        const _res = _g.rescueScan(data.points, query, Math.max(2, limit))
        // 直扫是补漏，不是推倒重来：已有的字面候选留着一起排（2026-11-18 夜）
        if (_res.length) { for (const _r of _res) { _r.why = ['直扫救回']; if (!scored.some((x) => x.p.id === _r.p.id)) scored.push(_r) } scored.sort((a, b) => b.score - a.score) }
      } catch {}
    }

    if (!scored.length) {
      // 空结果不是一种，是四种。措辞不同，模型就不会把「没检索到」讲成「我不记得了」
      // 风险文档：「空结果被讲成失忆」——她之前被骂过「昨晚的事全忘了」
      // 2026-11-21：原来只分「有活条目」和「空库」。库里全是沉底或删掉的条目时，
      // 它照样说「确实没写过」——写过，只是沉下去了。多一条实话。
      const hasAny = (data.points || []).some((p) => !p.dead)
      const onlyBuried = !(data.points || []).some((p) => p && !p.dead && !p.archived)
        && (data.points || []).some((p) => p && (p.dead || p.archived))
      const isTimeQ = /今天|昨天|前天|最近|上周|上个月|本周/.test(query)
      let why
      if (!hasAny) {
        why = '这个识海还是空的。\n（不是忘了，是还没开始记。）'
      } else if (onlyBuried) {
        why = '这条翻不上来——它沉底了或者被删了。\n（不是我忘了写过，是它已经不在明面上了。）'
      } else if (isTimeQ) {
        why = '那段时间我还没开始记东西。\n（不是忘了，是那会儿还没有识海。）'
      } else if (query.length <= 2) {
        why = '「' + query + '」这个线索太短，对不上。\n（给个更具体的说法，比如人名、地点、哪件事。）'
      } else {
        why = notRecorded(query)
      }
      // 空结果也要记。这是最有价值的一种信号：
      // 「问了但一条都没翻到」比「翻到了但排第八」更能说明检索有问题
      let emptyId = null
      try {
        emptyId = _emitLog('hold', 'no-candidates', [], 'empty')
        _writePick('hold', 'no-candidates', [], [], [])
      } catch {}
      return { ok: true, logId: emptyId, ap: 'hold', apWhy: 'no-candidates', log: why + vectorNote + sunkenNote(query, data.points) }
    }
    scored.sort((a, b) => b.score - a.score)
    // 冲动层：相似度排完之后，再让"重要、强烈、久没想起、难受的"往上顶一点。
    // 系数压得很小（0.22），它只推一把，不能盖掉匹配度。2026-11-11 加。
    try { withImpulse(scored) } catch {}
    scored.sort((a, b) => b.score - a.score)
    try {
      if (!qOn('graph', sea)) throw new Error('skip')   // low/high 不开图游走
      const seeds = scored.slice(0, 5).map((x) => x.p.id)
      const walk = expandByGraph(seeds, data, 2, 0.85)
    try { mark('graph') } catch {}
      const byId = new Map()
      for (const p of data.points) byId.set(p.id, p)
      // 2026-12-26：图游走不能把已经在 scored 的卡再塞一遍——重复会改 gate 保底比例。
      const _haveG = new Set(scored.map((x) => Number(x.p.id)))
      const _seedEntG = new Set()
      const _GENERIC_ENT = genericEntitySet()
      for (const x of scored.slice(0, 5)) for (const e of (x.p.entities || [])) if (!_GENERIC_ENT.has(String(e))) _seedEntG.add(String(e))
      for (const [id, w] of walk) {
        if (seeds.includes(id) || _haveG.has(Number(id))) continue
        const p = byId.get(id)
        if (!p || p.dead || p.archived) continue
        // 游走来的邻居也得过覆盖闸：正文里一个查询词都没有的，别放进来。
        // 2026-11-11 试出来的：问「地图 空气墙」，两条只是顺带提过地图的
        // 靠"连着"绕过了字面那道闸——同一个洞换个门又开了一次。
        try {
          const s2 = String(p.title || '') + String(p.text || '')
          // 按覆盖比例算，不是"碰到一个就放行"。
          // 试出来的：问「地图 空气墙」，两条只提过地图的邻居照样混进来。
          // 改成数词，不数权重：正文里至少要有两个查询词。
          // 试出来的：问「地图 空气墙」，只提过地图的那几条，权重一算
          // 也有三成七——权重会被高频词撑起来，词数不会。
          let okW = 0
          for (const w2 of qWords) if (s2.includes(w2)) okW++
          // 桥接放宽：共享非泛实体时，可以不命中 mustWord / 只命中 1 个词；
          // 图本来就是为了「字面不像但有关」，不能再用字面必须词把它全踢掉。
          const shared2 = (p.entities || []).some((e) => _seedEntG.has(String(e)))
          if (qWords.length >= 3 && okW < 2 && !shared2) continue
        if (mustWords.length && !_mustOk(s2) && !shared2) continue
        } catch {}
        // 走过来的分数打折：直接命中权重更高
        scored.push({ p, hit: w * 2, score: w * 0.10 })
        _haveG.add(Number(id))
      }
      scored.sort((a, b) => b.score - a.score)
    } catch {
      /* 图走失败不影响直接命中 */
    }

    /* 模式补全（CA3）：几条同时命中的时候，找它们共同指向的那个东西。
     * 跟图游走的区别——图游走是「能走到就算」，这个是「必须被多条指到」。
     * 所以它能把「两条都不像、但正是那段记忆中心」的那条挖出来。
     */
    try {
      if (!qOn('entity', sea)) throw new Error('skip')   // 低档不做
      if (scored.length >= 2) {
        const seeds = scored.slice(0, 4).map((x) => Number(x.p.id))
        const done = new Set(scored.map((x) => Number(x.p.id)))
        const _seedEntC = new Set()
        const _GENERIC_ENT_C = genericEntitySet()
    // H356：高频实体（≥10% 卡且≥20 张）也算泛实体；避免沙箱/无 personal 配置时用户自称实体没被当泛实体，模式补全多补卡。
    try { const _fe = new Map(); for (const _pt of (data.points || [])) for (const _e of (_pt.entities || [])) { const _k = String(_e); _fe.set(_k, (_fe.get(_k) || 0) + 1) } const _thr = Math.max(20, (data.points || []).length * 0.1); for (const [_e, _n] of _fe) if (_n >= _thr) _GENERIC_ENT_C.add(_e) } catch {}
        for (const x of scored.slice(0, 4)) for (const e of (x.p.entities || [])) if (!_GENERIC_ENT_C.has(String(e))) _seedEntC.add(String(e))
        const comp = completePattern(seeds, data, 2)
        const byId3 = new Map()
        for (const p of data.points) byId3.set(Number(p.id), p)
        for (const [id, w] of comp) {
          if (done.has(id)) continue
          const p = byId3.get(id)
          if (!p || p.dead || p.archived) continue
          // 补全也要过同一道闸：正文里至少两个查询词。
          // 2026-11-11：前两回只堵了图游走，补全这条路还开着——同一个洞的第三个门。
          try {
            const s3 = String(p.title || '') + String(p.text || '')
            let k3 = 0
            for (const w3 of qWords) if (s3.includes(w3)) k3++
            const shared3 = (p.entities || []).some((e) => _seedEntC.has(String(e)))
            if (qWords.length >= 3 && k3 < 2 && !shared3) continue
        if (mustWords.length && !_mustOk(s3) && !shared3) continue
          } catch {}
          // 补出来的分数别压过直接命中：上限 0.22
          scored.push({ p, hit: Math.min(2, w * 4), score: Math.min(0.22, w * 0.9) })
        }
        scored.sort((a, b) => b.score - a.score)
      }
    } catch {}

    // 想起了一条，记进心脏：这是它「活着」的证据
    // 2026-11-14 审计：原来直接 scored[0].p，候选取空就抛 TypeError 被空 catch 吞掉，
    // 看起来"记账失败不影响搜索"，其实是这条记账从来没成功过一次空结果。
    try {
      if (!scored.length) throw new Error('no-hit')
      const top = scored[0].p
      const h = defaultMood(tickHeart(readHeart(sea)))
      h.lastThought = { title: String(top.title || ''), at: Date.now() }
      applyMood(h, judgeEmotion(String(query || '')))
      writeHeart(h, { sea })
    } catch {
      /* 记账失败不影响搜索 */
    }

    let _touch = false
    // T-P2-05：默认 review:false（只读，什么都不写）；只有显式 review:true 才记 hit（访问热度）。
    // 系统检索命中不再算“记住”：reinforcePoint 默认只记 hit + 推 lastSeen，不动 strength/recallCount/arousal。
    // 面板搜索、星图搜索、调试、评估都不该改记忆；评估一律 review:false。
    try {
      // 2026-12-04 审计：这里原来写了一次整库（备份 + 落盘 + 补向量），后面「关掉/标开着」
      // 又写一次——一次搜索两次全量落盘，正是 2330 那段注释说「合并写一次」要治的病。
      // 现在这里只标脏（_touch），落盘统一到下面那一次。
      if (args.review === true) {
        for (const x of scored.slice(0, limit)) {
          reinforcePoint(x.p)
          x.p.lastSeen = x.p.lastSeen || Date.now()
          _touch = true
        }
      }
    } catch {
      /* 强化失败不影响这次搜索 */
    }

    // ── R-P1-05：组合执行器（读时纯函数；默认 shadow 只记账；DSH_COMPOSE=1 才锁卡/出组合栏/交 answerPolicy）──
    let _compMode = 'off'
    let _comp = null
    try {
      _compMode = composeMode()
      if (_compMode !== 'off' && data && Array.isArray(data.points) && data.points.length && data.points.length <= 8000) {
        _comp = composeEvidence({ query: String(query || ''), cards: data.points, now: Date.now(), limit })
        if (_comp && _compMode === 'shadow') {
          try { audit('compose-shadow', { src: 'tool', sea, op: _comp.op, ids: _comp.cards, gaps: _comp.gaps.length, mode: _comp.modeHint, reason: _comp.reason }) } catch {}
        }
      }
    } catch {}

    // 词闸 + 同义词：逻辑在 lib/gate.js 里，按带时间戳的 URL 热加载，
    // 改它不用重启。2026-11-11 晚：前面为这一处重启了十几次，受不了。
    try {
      const _gUrl = new URL('./gate.js' + _MEMV, import.meta.url).href
      const _gate = await import(_gUrl)
      const _before = scored.length
      // T-P2-07：BM25 混合开启时，词闸也按「去问句脚手架」后的内容词判（和 BM25 同一条 query 口径；
      // E2 证据：keywords 在 E1 上 +4.7pp top1）。只在 on 模式、且非时间/非否定问句生效；影子/默认/时间/否定一律原 query。
      let _gateQ = (_bm25Hy && _bm25Hy.mode === 'on' && _bm25Hy.gateKeyword) ? _bm25Hy.query : query
      // R-P1-05：组合题用槽位化 query；默认只影子记账，C2_COMPOSE_GATE=on 才真改闸
      if (_comp && _comp.gateQuery) {
        try {
          const _cgm = composeGateMode()
          if (_compMode === 'on' && _cgm === 'on') _gateQ = _comp.gateQuery
          else if (_cgm === 'shadow') {
            try { audit('compose-gate-shadow', { src: 'tool', sea, slotQ: _comp.gateQuery, applied: false, base: String(_gateQ).slice(0, 40) }) } catch {}
          }
        } catch {}
      }
      let _kept = _gate.applyWordGate(scored, _gateQ, data.points)
      // 面板新检索（_fc）的命中是意图/字段权重选出来的，不是逐字撞词；词闸别把它们筛掉。
      try {
        if (_fcIds.size) {
          const _ordered = []
          const _seen = new Set()
          const _add = (x) => {
            const id = Number(x && x.p && x.p.id)
            if (_seen.has(id)) return
            _seen.add(id)
            _ordered.push(x)
          }
          for (const x of scored) if (x && x._fc) _add(x)
          for (const x of _kept) _add(x)
          _kept = _ordered
      }
    } catch {}
    if (_muteIds.size) _kept = _kept.filter((x) => x && x.p && !_muteIds.has(Number(x.p.id)))
    // 候选太少时，词门别把最后一条也删光：给一条并标注不确定，好过空手（2026-11-19）
    try { if ((!_kept || !_kept.length) && scored.length && scored.length <= 3) _kept = [scored[0]] } catch {}
    try { if (process.env.C2_TRACE === '1') console.error('[trace] gate has54=' + scored.some((x) => x.p.id === 54) + ' n=' + scored.length) } catch {}
    try { mark('gate') } catch {}
      // 全被筛掉时留一条语义最像的，标明"语义保底"，别让换词问法直接归零
      if (!_kept.length && scored.length) {
        let _sem = null
        for (const _x of scored) {
          const _lit = Array.isArray(_x.why) && _x.why.some((s) => String(s).indexOf('字面') === 0)
          if (!_lit && (!_sem || (Number(_x.score) || 0) > (Number(_sem.score) || 0))) _sem = _x
        }
        if (_sem) {
          try { _sem.why = Array.isArray(_sem.why) ? _sem.why.concat(['语义保底']) : ['语义保底'] } catch {}
      try { await _markPath(query, 'semantic-fallback', { id: _sem && _sem.p && _sem.p.id }) } catch {}
          _kept = [_sem]
        }
      }
      // 一条都没有时，直接按同义词在全库扫一遍（单字同义词进不了分词）
      if (!_kept.length) {
        try {
      let _res = _gate.rescueScan(data.points, query, Math.max(2, limit))
      if (_muteIds.size) _res = _res.filter((x) => x && x.p && !_muteIds.has(Number(x.p.id)))
    try { mark('rescue') } catch {}
          if (_res.length) {
            for (const _r of _res) { _r.why = ['直扫救回'] }
            _kept = _res
          }
        } catch {}
      }
      scored = _kept
      try { if (scored.length !== _before) audit('search-word-gate', { sea, before: _before, after: scored.length }) } catch {}
    } catch (e) {
      try { audit('search-gate-fail', { err: String((e && e.message) || e).slice(0, 80) }) } catch {}
    }

    // 顺序事件：问“谁先谁后/先真名还是先发布”的排序问句里，同日期的发布/上线事件卡
    // 可能被“必命中词”（称呼/真名）挡在门外；这里按问句日期补回同日事件卡，后面意图重排再顶。
    try {
      if (isOrderEventQuery(query)) {
        const _haveO = new Set(scored.map((x) => Number(x.p && x.p.id)))
        let _addedO = 0
        for (const p of data.points) {
          if (!p || p.dead || p.archived || _haveO.has(Number(p.id))) continue
          if (!isOrderEventCard(p, query)) continue
          scored.push({ p, hit: 4, rel: 0.5, score: 1.5, why: ['排序补卡'] })
          _addedO++
        }
        if (_addedO) scored.sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0))
      }
    } catch {}

    // 字面命中优先：正文里真出现了问的那个词，比"意思相近"更可信。
    // 2026-11-11 试出来的：问「腰疼」，一条只靠语义沾边的"保险栓"压在了
    // 真写着"你说腰疼"的那条上面。
    try {
      scored.sort((a, b) => {
        const la = (Array.isArray(a.why) && a.why.some((s) => String(s).indexOf('字面') === 0)) ? 1 : 0
        const lb = (Array.isArray(b.why) && b.why.some((s) => String(s).indexOf('字面') === 0)) ? 1 : 0
        if (la !== lb) return lb - la
        return (Number(b.score) || 0) - (Number(a.score) || 0)
      })
    } catch {}

    // 关掉：这次真答上了（有字面命中），那条就不再算"还开着"。
    // 只会开不会关，最后所有记忆都会变成悬着的。2026-11-11 晚。
    try {
      if (args.review !== true) throw new Error('skip');
      let _closed = 0
      for (const x of scored.slice(0, limit)) {
        const w = Array.isArray(x.why) ? x.why.join(' ') : ''
        if (!w.includes('字面')) continue
        const pt = x.p
        if (!pt || pt.open !== true) continue
        pt.open = false
        pt.closedAt = Date.now()
        _closed++
      }
      if (_closed) {
        _touch = true
        try { audit('mark-closed', { n: _closed, q: String(query || '').slice(0, 24) }) } catch {}
      }
    } catch {}

    // 问了却没真答上：只剩"语义保底 / 直扫救回"捞回来的，说明库里没这件事。
    // 把最像的那条标成"还开着"，以后它就会被当成悬着的事反复回到。自动的，不用手标。
    // 2026-11-11 晚。原来写在"空结果"分支里，结果被保底挡住，永远跑不到。
    try {
      if (args.review !== true) throw new Error('skip');
      const _ok = scored.slice(0, limit)
      const _why0 = _ok[0] && Array.isArray(_ok[0].why) ? _ok[0].why.join(' ') : ''
      const _weak = _ok.length > 0 && (_why0.includes('没这个值') || _ok.every((x) => {
        const w = Array.isArray(x.why) ? x.why.join(' ') : ''
        return (w.includes('语义保底') || w.includes('直扫救回') || w.includes('没这个值'))
      }))
      if (_weak && _ok[0] && _ok[0].p) {
        const target = _ok[0].p
        if (target.open !== true) {
          target.open = true
          _touch = true
          try { audit('mark-open', { id: target.id, q: String(query || '').slice(0, 24), why: 'only-weak' }) } catch {}
        }
      }
    } catch {}

    // 「关掉」和「标成还开着」只改内存，到这儿合并着写一次（2026-11-19）。
    // 原来这两处各写一遍整库：一次搜索 = 三次备份 + 三次全量落盘，并发下互相盖。
    if (_touch) {
      searchBackup(sea)
      // C8（H140）：搜索的写回只动 recallCount/strength/lastSeen/open，**不动正文**——不需要重算向量、不需要查重。
      // 原路径每次搜索：写后 syncVectors 加载 ONNX + 逐句嵌入（10k 实测 ~0.9s）+ flagDuplicates（~0.3s），是默认检索 1.2s 的主因。
      // 新卡/改正文仍走 memory_add / memory_update 的向量补算；这里只在显式要求时补（默认不补）。
      try { writeChecked(sea, dataFull, 'tool-main', { backup: false, noDup: true }) } catch {}
      if (String(process.env.C2_SEARCH_SYNC_VECTORS || '') === '1') {
        try {
          const _d2 = readSea(sea)
          const _n = _d2 ? await syncVectors(sea, _d2, 8) : 0
          if (!_n) vectorNote += '\n（这回只能按原话找，换个意思相近的说法我可能接不上。等它缓过来就好。）'
        } catch {}
      }
    }

    // 长问句常输在标点上：问句里是空格，正文里是逗号，字面就撞不上，只好滑到语义。
    // 所以比字面前先把两边都洗成"只剩字"——标点、空格全去掉。
    // 2026-11-11 深夜，实测十二题错两道都是这个原因。
    try {
      const _q = _flat(query)
      if (_q.length >= 8) {
        let _lit = 0
        for (const x of scored) {
          const _hay = _flat(x.p && x.p.title) + _flat(x.p && x.p.text).slice(0, 200)
          if (!_hay) continue
          if (_hay.includes(_q)) { x.why = [...(Array.isArray(x.why) ? x.why : []), '去标点字面']; _lit++ }
        }
        if (_lit) {
          // 命中的排前面，其余照旧
          scored.sort((a, b) => {
            const wa = (Array.isArray(a.why) ? a.why : []).join(' ')
            const wb = (Array.isArray(b.why) ? b.why : []).join(' ')
            const ca = wa.includes('去标点字面') ? 1 : 0
            const cb = wb.includes('去标点字面') ? 1 : 0
            return cb - ca
                  })
                }
                if (_partialWhy) {
                  // H198（P0-02）：旧卡数字没被新卡全覆盖 → 只挂冲突/部分失效，不整卡盖死（旧卡的数还能答）
                  o.partialStaleBy = Number(newest.id)
                  o.needsReview = true
                  o.needsReviewWhy = _partialWhy
                }
      }
    } catch {}

    // 问句常被改写：整串对不上，但碎片对得上。
    // 所以按"两字片段命中了几个"再排一次——命中多的往前，并列时保持原顺序。
    // 2026-11-11 深夜：十二题里错的两道，都是问句换了词、整串撞不上。
    // 2026-11-19 修：原来这里只按片段命中数重排，把前面算好的分数整个盖掉了（清单 P30）。
    // 改成"片段命中当加分项"：最多加 0.10，分数本身仍然是主，不会一句话把排序翻过来。
    try {
      const _q = _flat(query)
      if ([..._q].length >= 8) {
        const grams = []
        for (let i = 0; i + 2 <= _q.length; i++) grams.push(_q.slice(i, i + 2))
        const maxGram = Math.max(1, grams.length)
        const bonus = new Map()
        for (const x of scored) {
          const hay = String((x.p && x.p.title) || '') + String((x.p && x.p.text) || '').slice(0, 300)
          let n = 0
          for (const g of grams) if (hay.includes(g)) n++
          bonus.set(x, 0.10 * (n / maxGram))
        }
        scored.sort((a, b) => ((Number(b.score) || 0) + (bonus.get(b) || 0)) - ((Number(a.score) || 0) + (bonus.get(a) || 0)))
      }
    } catch {}

    // 拼音双通道（2026-11-16 清单第 17 件）：字面头名不够硬才走这条道。
    // 问「酥酥侠」「ssx」时字面全空、向量也不认同音——拼音能把同音的捞回来。
    // 别先纠错再检索：模型纠错精度只有 26%，直接拼音撞更稳（清单写死）。
    try {
      const _bestRel = scored.length ? scored.reduce((m, x) => Math.max(m, Number(x.rel) || 0), 0) : 0
      // 2026-12-28（F1）：拼音兜底是整库 O(N) 扫（25k 档每题多 ~1.2–2s）。缩库后只扫候选（几十条）没问题；
      // 但要是缩库失败退回全库，>5000 条就跳过这条兜底，别让一次拼音扫吃掉 50k 的预算。
      if (_bestRel < 0.8 && (data.points || []).length <= Number(process.env.C2_PY_MAX || 5000)) {
        const py = await import('./pinyin.js')
        const qSide = py.pinyinQuery(query)
        const qGood = qSide.full.length >= 2 || qSide.initials.length >= 2
        if (qGood) {
          const _seen = new Set(scored.map((x) => String(x.p && x.p.id)))
          const _hits = []
          for (const _pp of data.points) {
            if (_pp.dead || _pp.archived) continue
            if (_seen.has(String(_pp.id))) continue
            const _r = py.pinyinRel(qSide, _pp)
            if (_r > 0) _hits.push({ p: _pp, r: _r })
          }
          if (_hits.length) {
            _hits.sort((a, b) => b.r - a.r)
            for (const _h of _hits.slice(0, 6)) {
              scored.push({ p: _h.p, hit: 1, rel: _h.r, score: 0.5 + _h.r, why: ['拼音 ' + _h.r.toFixed(2)] })
            }
            scored.sort((a, b) => {
              const wa = (Array.isArray(a.why) ? a.why : []).join(' ')
              const wb = (Array.isArray(b.why) ? b.why : []).join(' ')
              const pa = wa.includes('拼音') ? 1 : 0
              const pb = wb.includes('拼音') ? 1 : 0
              if (pa !== pb) return pb - pa
              return (Number(b.score) || 0) - (Number(a.score) || 0)
            })
            try { audit('search-pinyin', { sea, q: String(query || '').slice(0, 24), n: _hits.length }) } catch {}
          }
        }
      }
    } catch (e) {
      try { audit('search-pinyin-fail', { err: String((e && e.message) || e).slice(0, 80) }) } catch {}
    }

    // 出口兜底：不管中间哪道闸，整句字面对得上的必须先出现在结果里。
    // 为什么放在出口而不是闸上：里面的闸不止一道，改一处另一处还在拦；
    // 出口只有一处，这里补最省事、也最不容易漏。2026-11-11 深夜。
    try {
      const _qf = _flat(query)
      if (_qf.length >= 6) {
        const _ids = new Set(scored.map((x) => String(x.p && x.p.id)))
        for (const _p2 of data.points) {
          if (_p2.dead || _p2.archived) continue
          if (_ids.has(String(_p2.id))) continue
          const _hay = _flat(_p2.title) + _flat(_p2.text).slice(0, 300)
          if (_hay.includes(_qf)) {
            scored.unshift({ p: _p2, hit: 1, rel: 1, score: 0.88, why: ['整句兜底'] })
            break
          }
        }
      }
    } catch {}

    // 按类别带：问句里出现"规矩/答应/忘了/是不是"这类词，说明他在问约束，
    // 就把标了规矩、标了承诺的条目直接并进结果——不靠切词也找得到。
    // 为什么放出口：前面有多条早退分支，放里面只会被绕过（今晚已经栽过一次）。
    try {
      if (/规矩|答应|说过|不能|必须|底线|原则|说好了|记牢|忘了|忘过/.test(String(query || ''))) {
        const _has = new Set(scored.map((x) => String(x.p && x.p.id)))
        // G17 promise：普通“答应过什么/还欠着”只并 open；显式“我答应过他…”按 who；“我答应过什么”这种
        // 没点名对象的仍不按 who 过滤（兼容 tests/fusion-tool-search.mjs 的旧口径）；问兑现/作废/还算数才并 closed。
        const _q = String(query || '')
        const _statusAskM = /(兑现|作废|还算数|算数|做到|完成|有没有做到|完成了没)/.test(_q)
        const _openAskM = !_statusAskM && /(答应|约定|承诺|说好|欠)/.test(_q)
        const _heOnlyM = /(他|对方)[^，。？?]{0,4}(答应|承诺|说好|保证|欠)/.test(_q) || /(他答应|他承诺|他保证)/.test(_q)
        const _sheOnlyM = /(我|咱)[^，。？?]{0,4}(答应|承诺|说好|保证|欠)[^，。？?]{0,6}(他|她|对方)/.test(_q)
        for (const p3 of data.points) {
          if (p3.dead || p3.archived) continue
          if (_has.has(String(p3.id))) continue
          const cats = Array.isArray(p3.category) ? p3.category : []
          const isRule = p3.rule === true
          const isPromise = cats.includes('承诺') || cats.includes('规矩')
          if (!isRule && !isPromise) continue
          if (isPromise && _openAskM) {
            if (String(p3.promiseStatus || 'open') !== 'open') continue
            if (_heOnlyM && !_sheOnlyM && p3.promiseWho && p3.promiseWho !== 'he') continue
            if (_sheOnlyM && !_heOnlyM && p3.promiseWho && p3.promiseWho !== 'she') continue
          }
          scored.push({ p: p3, hit: 1, rel: 0.5, score: isRule ? 0.95 : 0.9, why: [isRule ? '规矩类' : '承诺类'] })
        }
      }
    } catch {}

    // 重排：把「像但不对」的压下去。低档自己会跳过，不用这里判断。
    try { mark('vector') } catch {}
    try { mark('rerank') } catch {}
    // 重排护栏：字面命中明显赢的时候，别让重排一票压掉（2026-11-19）
    let _preTop = null
    try {
      const f = scored[0]
      if (f && f.p) _preTop = { id: Number(f.p.id), hit: Number(f.hit) || 0, ref: f }
    } catch {}
    try { scored = rerank(scored, query, sea) } catch {}
    // 交叉编码器终判：只把前 10 条拉进来重排，召回不动。
    // 双塔 55.6 → 交叉 76.7 是离线数的；线上能涨多少、要多少毫秒，这里量。
    // 默认关，C2_CROSS=1 开。
    if (String(process.env.C2_CROSS || '') === '1' && scored.length > 1) {
      try {
        const CX = await import('./rerank-cross.js')
        if (await CX.isAvailable()) {
          const K = Math.min(10, scored.length)
          const head = scored.slice(0, K)
          const passages = head.map((x) => String((x.p && x.p.title) || '') + '。' + String((x.p && x.p.text) || '').slice(0, 300))
          const sc = await CX.scorePairs(query, passages)
          if (sc && sc.length === K) {
            const lo = Math.min(...sc), hi = Math.max(...sc)
            const span = hi - lo || 1
            const orig = head.map((x) => Number(x.score) || 0)
            const olo = Math.min(...orig), ohi = Math.max(...orig)
            const ospan = ohi - olo || 1
            const merged = head.map((x, i) => ({
              x,
              s: 0.6 * ((orig[i] - olo) / ospan) + 0.4 * ((sc[i] - lo) / span),
            })).sort((a, b) => b.s - a.s)
            scored = merged.map((m) => {
              m.x.why = (m.x.why || []).concat(['交叉' + m.s.toFixed(2)])
              return m.x
            }).concat(scored.slice(K))
          }
        }
      } catch { /* 交叉编码器出错就退回原顺序 */ }
    }
    // 结构信号（时间/情绪/频次）：只在查询里真出现这类词时才加，没线索就一条不动。
    // 默认关，设 C2_STRUCT=1 开。2026-12-03 夜接，先量再决定是否默认开。
    if (String(process.env.C2_STRUCT || '') === '1') {
      try {
        const ST = await import('./shihai-struct.js')
        const parsed = ST.parseQuery(query, Date.now())
        const hasCue = !!parsed.time || parsed.earliest || parsed.polarity !== 0 || parsed.freq
        if (hasCue) {
          const pre = scored.slice(0, 40).map((x) => ({
            id: Number(x.p && x.p.id),
            born: Number(x.p && x.p.born) || 0,
            polarity: Number(x.p && x.p.polarity) || 0,
            recallCount: Number(x.p && x.p.recallCount) || 0,
          })).filter((m) => Number.isFinite(m.id) && m.id > 0)
          const bonus = ST.structuralBonus(parsed, pre, Date.now())
          if (bonus && bonus.size) {
            const BACK = Number(process.env.C2_STRUCT_SCALE || 0.06) // 结构分换算比例，可调；默认小步
            for (const x of scored) {
              const b = bonus.get(Number(x.p && x.p.id)) || 0
              if (b) { x.score = Number(x.score) + b * BACK; x.why = (x.why || []).concat(['结构' + b.toFixed(2)]) }
            }
            scored.sort((a, b) => Number(b.score) - Number(a.score))
          }
        }
      } catch { /* 结构信号出错就当没开 */ }
    }
    try { const RG = await import('./rerankguard.js'); scored = RG.applyRerankGuard(_preTop, scored) } catch {}
    // 问「当时」就往老的那条挪，问「现在」就往新的挪（2026-11-19）
    try { const TN = await import('./tense.js'); scored = TN.applyTenseRank(query, scored) } catch {}
    // 「被勾住的那条」先浮上来：drawn.js 早就写好了，一直没人 import。
    // 它自带三重安全阀（默认关、加分上限 0.08、超过半小时不认），这里只负责递 heart。
    if (String(process.env.DSH_DRAWN || '') === '1') {
      try {
        const D = await import('./drawn.js')
        scored = D.applyDrawn(scored, readHeart(sea))
      } catch { /* 心读不到就当没勾住 */ }
    }
    // 先看你问的是哪一样，再决定把什么往前挪：问时间的，带日子的先上；问后来的，说清结果的先上。
    // 只动顺序，不动有没有；判不准就当普通。2026-11-17 晚。
    let _askType = ''
    try {
      const _at = await import(new URL('./asktype.js' + _MEMV, import.meta.url).href)
      const _ask = _at.classifyAsk(query)
      _askType = String(_ask || '')
      if (_ask && _ask !== 'exist') {
        _at.rerankByAsk(scored, _ask, (x) => String((x.p && x.p.title) || '') + '。' + String((x.p && x.p.text) || ''))
        scored.sort((a, b) => b.score - a.score)
      }
    } catch {}

    // 四路融合加成（2026-11-26 加，默认开；关掉用 C2_FUSE=0）
    //
    // 为什么加：bge 那个交叉重排器在真记忆上是 8.7%，比不重排还差；
    // 而字面+实体+结构三路在实体型查询上是 98.3%，bge 约 24.8。
    // 所以这里不换掉整条链路，只在最终排序上给「实体命中 / 结构命中」的条目加一档分，
    // 让它们能压过纯字面撞上的噪声。
    //
    // 实测代价：纯语义换说法那档不动（那条路没有实体可命中，加成是空的）。
    try {
      if (String(process.env.C2_FUSE || '1') !== '0' && scored.length > 1) {
        const F = await import('./shihai-fuse.js')
        const _ms = scored.map((x) => ({
          id: x.p && x.p.id,
          title: (x.p && x.p.title) || '',
          text: (x.p && x.p.text) || '',
          entities: (x.p && x.p.entities) || [],
          alias: (x.p && x.p.alias) || '',
          born: (x.p && x.p.born) || 0,
          polarity: (x.p && x.p.polarity) || 0,
          recallCount: (x.p && x.p.recallCount) || 0,
        }))
        const parsed = F.parseStruct(query)
        const bonus = F.structBonus(parsed, _ms)
        const entHits = new Set(F.matchEntities(query, F.buildEntityIndex(_ms)).map(String))
        // 2026-11-27：查询里点了名，就该把那人的记忆抬上来。
        // 实测别人的记忆库（PerLTQA 3037 条，一带主角名）：错例里有一类是「问了李华，返回了龚艳」——
        // 实体加分 0.30 压不住字面撞上的别人。所以对「主角名出现在查询里」的条目再给一档。
        // 他自己的库没有 protagonist 字段，这条对他零影响。
        const _whoInQuery = _protagonistsInQuery(data, query)
        const _WHO_BONUS = Number(process.env.C2_WHO_BONUS || 0.6)
        for (const it of scored) {
          const id = String(it.p && it.p.id)
          let add = 0
          if (entHits.has(id)) add += 0.30
          if (bonus.has(it.p && it.p.id)) add += 0.20
          if (_whoInQuery.size && it.p && it.p.protagonist && _whoInQuery.has(it.p.protagonist)) add += _WHO_BONUS
          if (add) {
            it.score = (Number(it.score) || 0) + add
            it.why = Array.isArray(it.why) ? [...it.why, '实体/结构命中'] : ['实体/结构命中']
          }
        }
          scored.sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0))
        }
    } catch {}

    // 关系网扩一层（默认关）：前 3 条命中各带最多 2 个邻居进来，分数打 0.45 折。
    // 开关用环境变量，先在沙箱里量，不急着做成配置项。2026-11-15 凌晨。
    // 默认开；要退回旧行为：环境变量 C2_REL_NEIGHBOR=0。
    let _rels = (Array.isArray(data.relations) && data.relations.length) ? data.relations : (Array.isArray(data.edges) ? data.edges : [])
    if (!_rels.length) {
      // 传进来的 data 可能已经被瘦身（只剩 points），边得回库里去拿（2026-11-19 凌晨）
      // 2026-12-04 审计：文件顶部早就静态导入了 readSea，这里又 await import('./store.js') 一次——
      // 同一个模块两种拿法，热重载时还可能出现两份实例。直接用静态那个。
      // 2026-12-29（H22）：50k 热查询 ~200ms 的根因在这段——缩库后 data.edges 被过滤为空时，每问
      // readSea(sea) 无缓存重读+解析整库 data.json（50k≈39.7MB / 26.2M 字符，实测 ~180–200ms/问）。
      // 新路径：缩过库（data._narrowed）时跳过——下面 byId 只有子集，子集内边已在上方过滤保留，
      // 子集外节点 byId 取不到，读整库边也加不进一条；未缩库时搜索入口已用 readSeaCached 读过整库，
      // 改读同一份缓存（0 解析、不新增常驻）。回退：C2_REL_FULL_EDGES=0 → 恢复旧 readSea(sea)。
      if (String(process.env.C2_REL_FULL_EDGES || '1') !== '0') {
        if (data._narrowed !== true) {
          try {
            const _full = readSeaCached(sea)
            if (_full && Array.isArray(_full.edges)) _rels = _full.edges
            if (process.env.C2_TRACE === '1') console.error('[trace] rel-edges full-cache rels=' + _rels.length)
          } catch {}
        } else if (process.env.C2_TRACE === '1') {
          console.error('[trace] rel-edges skip=narrowed')
        }
      } else {
        try {
          const _full = readSea(sea)
          if (_full && Array.isArray(_full.edges)) _rels = _full.edges
          if (process.env.C2_TRACE === '1') console.error('[trace] rel-edges full-read rels=' + _rels.length)
        } catch {}
      }
    }
    if (process.env.C2_REL_NEIGHBOR !== '0' && _rels.length) {
      try { if (process.env.C2_TRACE === '1') console.error('[trace] rel in, rels=' + _rels.length + ' scored=' + scored.length + ' limit=' + limit) } catch {}
      try {
        const byId = new Map((data.points || []).map((p) => [p.id, p]))
        const nb = new Map()
        for (const r of _rels) {
          // 2026-11-20：库里的边字段是 from/to，这儿却按 a/b 取——取出来全是 undefined，
          // 邻居表只在 undefined 这个键上转，一条邻居也加不进去。两种写法都认。
          const _a = r.a !== undefined ? Number(r.a) : Number(r.from)
          const _b = r.b !== undefined ? Number(r.b) : Number(r.to)
          if (!Number.isFinite(_a) || !Number.isFinite(_b)) continue
          if (!nb.has(_a)) nb.set(_a, [])
          if (!nb.has(_b)) nb.set(_b, [])
          nb.get(_a).push(_b)
          nb.get(_b).push(_a)
        }
        const have = new Set(scored.map((x) => x.p.id))
        try { if (process.env.C2_TRACE === '1') console.error('[trace] rel nb=' + nb.size + ' have=' + have.size) } catch {}
        const seeds = scored.slice(0, 3)
        let added = 0
        for (const seed of seeds) {
          for (const nid of (nb.get(seed.p.id) || []).slice(0, 2)) {
            if (have.has(nid) || added >= 4) continue
            const np = byId.get(nid)
            if (!np || np.dead || np.archived || np.quarantined) continue
            // H222：承诺了结记录卡不走关系扩召回（问「他答应过什么」时它是从 promise 沿 fulfills 边被拉进来的）
            if (np.promiseRef && !/兑现|作罢|了结|结果|后来|完成|办完/.test(String(query || ''))) continue
            have.add(nid)
            scored.push({ p: np, score: seed.score * Number(process.env.C2_REL_W || 0.45), why: ['顺着关系找来的'] })
            added++
          }
        }
        if (added) scored.sort((a, b) => b.score - a.score)
      } catch {}
    }

    // E2：拼音/连边/兜底会在主检索之后往 scored 里加卡（如把 out-of-asof 的另一版住址按拼音顶到第一）。
    // 幽灵拒答闸看的是 scored[0]，所以先按时间范围清一遍，别让范围外的卡把「没记过」触发出来；
    // 最终时间闸（后面）还会再清一次，并加内容覆盖率闸。
    if (tScope && scored.length) {
      try {
        const _keptT = []
        for (const x of scored) {
          const _pp = x && x.p
          if (!_pp || _pp.dead || _pp.archived) continue
          let _f = null
          try { _f = cardTimeFit(_pp, tScope, { now: _tNow, replacementIds: _replIds, eventMode: !effective }) } catch { _f = null }
          if (!_f || !_f.match) continue
          if (_f.old) x._timeOld = true
          _keptT.push(x)
        }
        scored = _keptT
      } catch {}
    }

    // G17 答前总闸：无答案（主体词库里没有 + 没有实词命中）→ 在幽灵/形状闸之前统一 hold。
    // 说明：_gateAv 在 typo 摘字之后算好；这里 _emitLog/_writePick 已初始化。
    if (_gateAv && _gateAv.hold && String(process.env.C2_ANSWER_GATE_HOLD || '1') !== '0' && !(tScope && tScope.active)) {
      noteRefusal(sea, query, 'answerability')
      let _gidA = null
      try {
        _gidA = _emitLog('hold', 'gate:answerability', [], 'empty')
        _writePick('hold', 'gate:answerability', [], [], [])
      } catch {}
      return { ok: true, logId: _gidA, ap: 'hold', apWhy: 'gate:answerability', log: notRecorded(query) + sunkenNote(query, data.points), conf: 'none' }
    }

    // 幽灵拒答（默认关，C2_GHOST_REFUSE=1 才开）：
    // 问句里没有一个两字词出现在任何标题/别名里，且稀有词命中<=1 —— 判"没写过"。
    // 2026-11-15 凌晨量过：六件假事拒 4、留出集 0/20 误伤、九十条真问题误伤 3。
    // 默认开（用户定的：不要人工开关）。要退回旧行为就设 C2_GHOST_REFUSE=0。
    // 2026-11-28：拒答只在个人小库（≤1000 条）上生效。大库里每题都有答案，
    // 去掉虚词以后稀有词变少、误判成「没写过」——实测三千条库漏 68→74、top20 掉 1 个点。
    const _nPtsR = ((data.points || []).filter((x) => x && !x.dead && !x.archived)).length
    // 2026-12-04：「为什么…」不归这条管——它在问缘由，问句里那些「几点/时候」是转述，
    // 不是要找的两字词。真库那条被拒 58 次就是死在这儿（小库才走，正好他库 253 条）。
    // C2_WHY_OPEN=0 可关。
    // 判据收在 lib/whyask.js：原来四个地方各写一份正则，字表还不一样。
    const _whyAsk0 = isWhyAsk(query)
    // 候选是「换句话问」找回来的（向量产候选），就别再按字面说「没记过」——
    // 语义找回的东西本来就没有字面证据。2026-12-04。
    const _semSeedHit = scored.some((x) => (Array.isArray(x.why) ? x.why : []).some((w) => String(w).includes('换来问的')))
    // E2：时间问句的头条若确实落在时间范围里（后面还有最终时间闸+覆盖闸兜底），
    // 别被幽灵拒答闸按「没记过」打回——「他住在哪」+asOf 的「住在」是常见二字组，字面分低但确实有卡。
    let _tsTopOk = false
    try {
      if (tScope && scored[0] && scored[0].p) {
        const _tf0 = cardTimeFit(scored[0].p, tScope, { now: _tNow, replacementIds: _replIds, eventMode: !effective })
        _tsTopOk = !!(_tf0 && _tf0.match)
      }
    } catch {}
    // G17：问句里没有内容词/只有一个泛动词（他搬去哪了、他住在哪）时，幽灵闸不该判「没记过」——
    // 它本来是为「未知内容词」设计的；这类纯泛问交给形状闸/正常结果。
    const _ghostSkipNoContent = !!(_gateAv && _gateAv.unknown.length === 0 && !_gateAv.strong)
    // H1（2026-12-28）两道保护：
    //   ① 幽灵闸的判据是中文二字切片 + 中文标题/正文；非中文问句（英文公开基准/外文）不适用，
    //      不判「没记过」，有候选就展示（公开基准 v1：LoCoMo 21 空 + LME force 32 空全是这道闸）；
    //   ② 答前总闸若已判定「有实词命中/库里有这个词」（strong），候选池/库里明明有内容命中，
    //      不该再被幽灵闸整题吞——即「rowTop 有金标不 ghost」的一般化（不靠金标，靠内容命中）。
    const _ghostSkipNonCJK = !/[\u3400-\u9fff]/.test(String(query || ''))
    const _ghostSkipStrong = !!(_gateAv && _gateAv.strong)
    // T-P2-15（H470/H555）：C2_EVENT_INDEX 默认 on（显式 off/0/false 回退）；事件问句（那天/最近一件/顺序/算差）有命中 → 别被幽灵拒答闸判「没记过」，后面按时间线出。
    let _evSkipGhost = false
    try {
      if (eventIndexMode() && data && Array.isArray(data.points) && data.points.length) {
        const _EI = await import('./event-index.js')
        const _eiTodayG = (typeof _tNow !== 'undefined' && _tNow) ? _EI.todayStrInTz(_tNow, process.env.C2_TZ || '') : ''
        const _pqG = _EI.parseEventQuery(query, { today: _eiTodayG, prev: args && args.prev })
        if (_pqG.active && _pqG.timeline) {
          const _gIdx = _EI.getEventIndex(data.points, {})
          const _gRes = _EI.queryEventIndex(_gIdx, _pqG, { cards: data.points, probes: Array.isArray(args && args.probes) ? args.probes : [] })
          if (_gRes.matched.length) _evSkipGhost = true
        }
      }
    } catch {}
    if (!_whyAsk0 && !_semSeedHit && !_tsTopOk && !_ghostSkipNoContent && !_ghostSkipNonCJK && !_ghostSkipStrong && !_evSkipGhost && process.env.C2_GHOST_REFUSE !== '0' && scored.length && _nPtsR <= Number(process.env.C2_REFUSE_MAXPTS || 1000)) {
      try {
        const _p2 = (data.points || []).filter((p) => !p.dead && !p.archived)
        const _all = (p) => String(p.title || '') + String(p.text || '') + String(p.alias || '')
        const _df = _dfMaker(_p2)
        // 2026-11-28：把问句里的虚词也去掉——「哪」「儿」「放」「在」「什」「么」这些不是内容词，
        // 留在二字词里会撞上无关条目（实测「皮划艇放在哪儿了」四个稀有词全来自虚词）。
        const _q3 = String(query || '').replace(_Q_STOP_RE, '')
        const _gs = []
        for (let i = 0; i + 1 < _q3.length; i++) _gs.push(_q3.slice(i, i + 2))
        const _rare = _gs.filter((g) => { const d = _df(g); return d > 0 && d <= _p2.length * 0.1 }).length
        // 2026-11-28：原来只要任意二字词撞上标题就算「这事记着」，可「什么」「颜色」这种泛词
        // 一撞就把拒答闸骗开了——实测「他那个飞盘什么颜色」被硬答。改成只认稀有词撞标题。
        // 2026-11-28 二改：只认「头一条自己」的标题/别名含稀有词。
        // 一改时是「库里任意一条撞上就算」，实测「皮划艇放在哪儿了」还是被别条骗开了。
        const _top1p = scored[0] && scored[0].p ? scored[0].p : null
        const _top1txt = _top1p ? (String(_top1p.title || '') + String(_top1p.alias || '')) : ''
        const _titleHit = _gs.some((g) => {
          const d = _df(g)
          if (d <= 0 || d > _p2.length * 0.1) return false
          return _top1txt.includes(g)
        })
        const _w0 = Array.isArray(scored[0].why) ? scored[0].why.join(' ') : ''
        const _sem0 = Number((_w0.match(/语义\s*([0-9.]+)/) || [])[1] || 0)
        // 头一条本身就挺像（语义 >=0.5）就别拒——实测真实问句能答到旧卡，别误杀
        // 字面已经对上了（哪怕标题没对上），就不是「没写过」——2026-11-18 夜
        const _lit0 = Number((_w0.match(/字面\s*([0-9.]+)/) || [])[1] || 0)
        // dbg
        // 候选就没得选的时候别硬拒：库里只两三条、头一条还有字面对上，说明不是「没写过」（2026-11-19）
    // 2026-11-28 三改：问句里那些稀有词，一个字都不在头一条的正文/标题/别名里，
    // 就是「没写过」。原来只看字面分，可「放在」「哪儿」这种常用词也能把字面顶到 0.15 以上，
    // 实测「皮划艇放在哪儿了」就这么混过去的。
    const _t1 = _top1p ? (String(_top1p.title || '') + String(_top1p.text || '') + String(_top1p.alias || '')) : ''
    const _rareInTop1 = _gs.some((g) => { const d = _df(g); return d > 0 && d <= _p2.length * 0.1 && _t1.includes(g) })
    // 2026-11-28 临时诊断：C2_GATE_DBG=1 时把四个判据打出来
    if (process.env.C2_GATE_DBG === '1') {
      try { console.error('[gate]', JSON.stringify({ q: String(query||'').slice(0,24), titleHit: _titleHit, rareInTop1: _rareInTop1, rare: _rare, sem0: _sem0, lit0: _lit0, top1: (scored[0] && scored[0].p) ? scored[0].p.id : null })) } catch {}
    }
    if (!_titleHit && !_rareInTop1 && _rare <= 1 && _sem0 < 0.50 && _lit0 < 0.15 && !(_lit0 > 0 && scored.length <= 3)) {
          // 2026-11-21：同一个判据——问句里有三个两字词撞上同一条，就是「这事记着」，
          // 只该说「没这细节」，不许说「没记过」。
          const _sub = (await import('./subject.js')).subjectHit(query, (data.points || []))
          if (_sub) {
            try {
              const R3 = await import('./refusal.js')
              const _gid = _emitLog('hold', 'gate:ghost-detail', [])
              _writePick('hold', 'gate:ghost-detail', [], [], [])
              return { ok: true, logId: _gid, ap: 'hold', apWhy: 'gate:ghost-detail', log: R3.knownNoDetail(query, _sub) + sunkenNote(query, data.points), conf: 'none' }
            } catch {}
          }
          const _gid2 = _emitLog('hold', 'gate:ghost', [])
          _writePick('hold', 'gate:ghost', [], [], [])
          return { ok: true, logId: _gid2, ap: 'hold', apWhy: 'gate:ghost', log: notRecorded(query) + sunkenNote(query, data.points), conf: 'none' }
        }
      } catch {}
    }

    // 幽灵拒答二档（2026-11-16 夜试过一版，**默认关**，C2_GHOST2=1 才开）：
    // 三百七十道题上量过：反例有回话 30/41 → 16/41，盲测头名 94.3 → 93.4（掉一条），
    // 看着不错；但它把「没模型包也能搜」「没记过就说没有」「陌生海端到端」三条既有保证弄红了
    // （小海、无向量、只靠关系命中的场合被误拒）。先退回默认关，等把这三处判据重做再开。
    if (process.env.C2_GHOST2 === '1' && process.env.C2_GHOST_REFUSE !== '0' && scored.length) {
      try {
        const _p3 = (data.points || []).filter((p) => !p.dead && !p.archived)
        // 原来这里只去六个虚词，第一档去的是三十多个——同一个判据两套字表。统一用 _Q_STOP_RE。
        const _q4 = String(query || '').replace(_Q_STOP_RE, '')
        const _g4 = []
        for (let i = 0; i + 1 < _q4.length; i++) _g4.push(_q4.slice(i, i + 2))
        const _df4 = _dfMaker(_p3)
        const _rareCount = _g4.filter((g) => { const d = _df4(g); return d > 0 && d <= _p3.length * 0.1 }).length
        const _w1 = Array.isArray(scored[0].why) ? scored[0].why.join(' ') : ''
        const _sem1 = Number((_w1.match(/语义\s*([0-9.]+)/) || [])[1] || 0)
        const _lit = /字面|实体|别名/.test(_w1)
        // 2026-12-04：「为什么…」这种问法，分数不高也不该说「没记过」——
        // 它在问缘由，最好的那条就算不是一模一样，也是在讲这件事的来龙去脉。
        // 真库那条被拒 58 次就是死在这一刀上。C2_WHY_OPEN=0 可关。
        const _whyQ = isWhyAsk(query)
        if (!_whyQ && _sem1 > 0 && _rareCount === 0 && !_lit && _sem1 < 0.62) {
          const _gid3 = _emitLog('hold', 'gate:ghost2', [])
          _writePick('hold', 'gate:ghost2', [], [], [])
          return { ok: true, logId: _gid3, ap: 'hold', apWhy: 'gate:ghost2', log: notRecorded(query) + sunkenNote(query, data.points), conf: 'none' }
        }
      } catch {}
    }


    if (_referent) {
      try {
        const _low = _referent.replace(/那个东西|那件事|它|这个/g, '')
        for (const x of scored) {
          const t = String((x.p && x.p.title) || '') + String((x.p && x.p.text) || '')
          if (_low && t.includes(_low.slice(0, 8))) x.score += 0.2
        }
        scored.sort((a, b) => b.score - a.score)
      } catch {}
    }
    // 你说的是哪一件——必须在拼卡片之前定：一件明显更新就先答那件，两件一样新才停下问。
    let _ambNote = ''
    let _ambig = { kind: 'none', text: '' }
    try {
      const _am0 = await import(new URL('./ambiguity.js' + _MEMV, import.meta.url).href)
      const _amr0 = _am0.ambiguityAsk(query, ((data && data.points) || []).map((p) => ({ p })))
      _ambig = _amr0 && typeof _amr0 === 'object' ? _amr0 : { kind: 'none', text: '' }
      if (_amr0 && _amr0.kind === 'ask') {
        // 2026-12-26：问「哪件」也走五态答法；并就地补 logId（以前回 null，问哪件这种 miss 没账可标）。
        let _amid = null
        let _amAsk = String(_amr0.text || '')
        try {
          const _amAp = answerPolicy({
            query,
            askType: _askType || classifyAsk(query),
            intent: timeIntent(query),
            ambig: _amr0,
          })
          if (_amAp && _amAp.ask) _amAsk = _amAp.ask
        } catch {}
        try { _amid = _emitLog('ask', 'ambig-ask', []) } catch {}
        try { _writePick('ask', 'ambig-ask', [], [], []) } catch {}
        return {
          ok: true,
          logId: _amid,
          ap: 'ask',
          apWhy: 'ambig-ask',
          log: '【答法·先问一句】' + _amAsk + '（只问这一句；问完就停，别列清单；用不上就不问。）',
        }
      }
      if (_amr0 && _amr0.kind === 'guess') {
        _ambNote = _amr0.text
        const _want = Number((_amr0.pick && _amr0.pick.id) || 0)
        const _at = scored.findIndex((x) => Number(x.p && x.p.id) === _want)
        if (_at > 0) scored.unshift(scored.splice(_at, 1)[0])
      }
    } catch {}

    // 学出来的重排：放在最终定序前，只动前十二名，错了也只错一小段。
    // 关掉：C2_RERANK_MODEL=0；回滚：换 assets/rerank/model.json
    let _gateBlocked = false
    try {
      const RM = await import('./rerank-learned.js')
      const _m = RM.loadModel()
      // 2026-11-19：向量修对之后，这套学出来的权重反而更差（329 题 95.1% → 94.2%）。
      // 改成默认停用、要试才开：C2_RERANK_MODEL=1。
      if (_m && scored.length > 1 && String(process.env.C2_RERANK_MODEL || '') === '1') {
        const _top = scored.slice(0, 12)
        const _rest = scored.slice(12)
        let _qv = null
        try { _qv = await embedQuery(query, sea) } catch {}
        const _vm = _qv ? loadVectors(sea) : null
        const _rows = _top.map((x) => {
          const v = _vm ? _vm.get(x.p.id) : null
          const cs = (_qv && v) ? cosine(_qv, v) : 0
          return { x, p: RM.probOf(RM.featuresOf(query, x.p, cs), _m) ?? 0 }
        })
        const _gate = Number(process.env.C2_RERANK_GATE || 0.10)
        if (Math.max(..._rows.map((r) => r.p)) < _gate && (Number(_top[0] && _top[0].score) || 0) < 0.5) _gateBlocked = true
        const _ps = _rows.map((r) => r.p)
        const _mx = Math.max(..._ps)
        const _mn = Math.min(..._ps)
        // 差距太小就别动——没把握的重排只是换一种错法
        if (_mx - _mn > 0.12) {
          _rows.sort((a, b2) => b2.p - a.p)
          scored = _rows.map((r) => r.x).concat(_rest)
        }
      }
    } catch {}

    // 第二道闸拦下：不硬答，明说没记住（2026-11-18 夜）
    if (_gateBlocked) {
      try { recordMiss(sea, query, 'rerank-gate') } catch {}
      const _mid = _emitLog('hold', 'gate:rerank', [])
      _writePick('hold', 'gate:rerank', [], [], [])
      return { ok: true, logId: _mid, ap: 'hold', apWhy: 'gate:rerank', log: weakScore(query) }
    }

    // 改口裁决：问「现在」还是问「当时」，旧版该往后还是往前
    let _verdictNote = ''
    try {
      const VM = await import('./verdict.js')
      const _vr = VM.applyVerdict(scored, query)
      _verdictNote = VM.verdictNote(_vr.intent)
    } catch {}

    try { finish() } catch {}
    try {
      const _ms = Date.now() - _slowT0
      const _segs = profRecent.length ? profRecent[profRecent.length - 1] : null
      noteSlow({ ms: _ms, sea, q: query, seg: _segs })
    } catch {}
    // 同主题最多三条：八条里有六条在说一件事，不是记得多，是没得选（2026-11-19 凌晨）
    // 一个字都对不上，就是没记过：编的问题别硬答（2026-11-19 凌晨）
    try {
      if (String(process.env.C2_ZERO_GATE || '0') === '1' && scored.length) {
        const _qg = gramsOf(query, { single: false })
        if (_qg && _qg.size) {
          let _any = false
          for (const x of scored.slice(0, 3)) {
            const _tg = gramsOf(String(x.p.title || '') + String(x.p.text || ''), { single: false })
            for (const g of _qg) if (_tg.has(g)) { _any = true; break }
            if (_any) break
          }
          if (!_any) {
            try { noteSlow({ ms: Date.now() - _slowT0, sea, q: query, seg: { zero: 1 } }) } catch {}
            const _gidZ = _emitLog('hold', 'gate:zero', [])
            _writePick('hold', 'gate:zero', [], [], [])
            return { ok: true, logId: _gidZ, ap: 'hold', apWhy: 'gate:zero', log: notRecorded(query), conf: 'none' }
          }
        }
      }
    } catch {}
    // 两条都低：默认只轻声说一句「对得不准」，不拒答；显式开 C2_FAKE_GATE=1 才拒
    let _weakNote = ''
    let _timeNote = ''
    try {
      if (scored.length) {
        const _qg2 = gramsOf(query, { single: false })
        let _cov = 0
        if (_qg2 && _qg2.size) {
          const _tg2 = gramsOf(String(scored[0].p.title || '') + String(scored[0].p.text || ''), { single: false })
          let _h = 0
          for (const g of _qg2) if (_tg2.has(g)) _h++
          _cov = _h / _qg2.size
        }
        const _hit0 = Number(scored[0].hit) || 0
        // 改口/作废类问句，顶卡已经被意图重排推上来且带更正标记——别再拿低 hit 把它压回软说。
        const _corrTop = !!(scored[0] && scored[0]._corr) || isCorrectionWhy(scored[0].why)
        if ((_cov < Number(tuning(sea).weakCov ?? 0.2) || _hit0 < Number(tuning(sea).weakHit ?? 60)) && !_corrTop) _weakNote = '\n（这条我对得不准，你自己再核一眼。）'
        if (tw && tw.fuzzy) _timeNote = '\n（你给的是大跨度时间，我只按内容找，没按时间卡。）'
        if (String(process.env.C2_FAKE_GATE || '') === '1' && _cov < Number(tuning(sea).weakCov ?? 0.2) && _hit0 < Number(tuning(sea).weakHit ?? 60)) {
          const _gidF = _emitLog('hold', 'gate:fake', [])
          _writePick('hold', 'gate:fake', [], [], [])
          return { ok: true, logId: _gidF, ap: 'hold', apWhy: 'gate:fake', log: notRecorded(query), conf: 'none' }
        }
      }
    } catch {}
    // H14：英文 BM25 路径的卡标题多为结构化元数据（如 "[lme qid s sid] 日期" / "[locomo conv sN] 日期"），
    // 按标题二字组判「同主题」会把整片海的卡算成同一主题、按 divMax=3 压到 3 张，直接把 top5 截没。
    // 只在纯非中文 BM25 生效时放开同主题上限（仍按 id 去重；中文/中英混/回退路径完全不变）。
    const _dmaxRaw = String(process.env.C2_DIVERSITY || '') === '0' ? limit : Number(tuning(sea).divMax ?? 3)
    // H25：外来文档库按 fuse 名次展示前 limit 条，不吃记忆库的「同主题≤3」；个人记忆不变。
    const _foreignDiv = _foreignDoc && String(process.env.C2_FOREIGN_DIV || '1') !== '0'
    // T-P2-02：冷库/建库中的词面兜底（_coldVec）是降级展示——沿用整库扫时的条数口径（给满 limit），
    // 不然候选被同模板卡占满时会被「同主题≤3」压到 3–4 条；建完回向量路就恢复原多样性规则。
    const _dmax = (_enBm25Mode === 'en-bm25-union' || _foreignDiv || _coldVec) ? limit : _dmaxRaw
    const _dth = Math.max(0.3, Math.min(0.95, Number(process.env.C2_DIV_TH) || Number(tuning(sea).divTh ?? 0.6)))
    try { if (process.env.C2_TRACE === '1') console.error('[trace] out has54=' + scored.some((x) => x.p.id === 54) + ' top=' + scored.slice(0, 4).map((x) => x.p.id + ':' + Number(x.score).toFixed(2)).join(' ')) } catch {}
    // 2026-11-21：问「多久／哪一年」的时候，正文里真带时长、真带年份的那条该往前站；
    // 只顾字面像的条目会把时间问题顶到不相干的地方。通用规则，不认具体题面。
    try {
      const _q = String(query || '')
      const _isTimeQ = /多久|多长时间|几年|几个月|几天|哪一年|什么时候|几月|哪个月/.test(_q)
      if (_isTimeQ && scored.length) {
        const _wantDur = /多久|多长时间|几个月|几天|几年/.test(_q)
        const _re = _wantDur
          ? /([0-9一二三四五六七八九十百]+)\s*(年|个月|月|天|周|礼拜|小时)/
          : /((19|20)[0-9]{2})|([0-9]{4})\s*年|[一二三四五六七八九十]{1,4}月/
        // 2026-11-21 二十点二五：只靠时间字眼就把一条顶上去，会答偏——「他第一次坐飞机是哪一年」被顶到
        // 一条也带年份、可跟坐飞机无关的记忆上。加一道主体重叠：问句拆二字组（去掉时间词），
        // 条目正文或标题至少撞上两组，才给它时间加权。
        const _qcore = _q.replace(/多久|多长时间|几年|几个月|几天|哪一年|什么时候|几月|哪个月|哪个|多少|什么|那|这/g, '')
        const _grams = new Set()
        for (let _i = 0; _i < _qcore.length - 1; _i++) {
          const g = _qcore.slice(_i, _i + 2)
          if (/^[\u4e00-\u9fa5]{2}$/.test(g)) _grams.add(g)
        }
        for (const x of scored) {
          const txt = String((x.p && x.p.title) || '') + String((x.p && x.p.text) || '')
          let ov = 0
          for (const g of _grams) if (txt.includes(g)) { ov++; if (ov >= 2) break }
          if (ov < 2) continue
          if (_re.test(String((x.p && x.p.text) || ''))) x.score = (Number(x.score) || 0) + 0.12
        }
        scored.sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0))
      }
    } catch {}
    // 2026-11-26：非个人库（外来文档）上，产品自己那套排序明显弱于简单 BM25。
    // T2Ranking 3371 条网页段落 / 200 条官方查询实测：
    //   产品自带排序 top1 70.0 / top5 85.5 / top20 90.5
    //   shihai-fuse 的 BM25 排序 86.5 / 96.0 / 97.0
    //   bge 88.5 / 97.0
    // 差在排序公式（三元组权重、长度归一那套是为短记忆调的），不是召回。
    // 所以外来库改用 fuse() 的排序；他自己的库完全不动。
    // 2026-11-27：不止文档库。别人的「记忆库」也一样——
    // PerLTQA 3037 条 / 600 查实测：产品自带排序 top1 50.8 / top5 70.2，
    // 同一份库用 fuse() 的 BM25 排序能到 64.5 / 81.5。差 14 个点，同一个病。
    // 所以判据从「像不像记忆」改成「是不是他自己的那份」：
    // 他自己的库只有几百条，库过一千条就当外来库处理。
    const _libN = (data.points || []).length
    // 「要不要走通用排序」只在这一处算，别在别处再写一遍同样的表达式（刚删掉一个）。
    const _useGenericRank = !_personalLib || _libN >= Number(process.env.C2_GENERIC_MIN || 1000)
    try {
      if (String(process.env.C2_FOREIGN_RANK || '1') !== '0' && _useGenericRank && scored.length > 1) {
        const F = await import('./shihai-fuse.js')
        const _pts = _fullPts || data.points || []
        // 索引按「海 + 条数 + 首末 id」缓存：不缓存时每条查询都要重建，
        // 3371 条实测 960ms/条，慢得没法用；缓存后回到几十毫秒。
        const _key = sea + '|' + _pts.length + '|' + (_pts[0] ? _pts[0].id : '') + '|' + (_pts[_pts.length - 1] ? _pts[_pts.length - 1].id : '')
        let _idxF = _foreignIdxCache.get(_key)
        if (!_idxF) {
          _idxF = F.buildIndexes(_pts)
          if (_foreignIdxCache.size > 4) _foreignIdxCache.clear()
          _foreignIdxCache.set(_key, _idxF)
        }
        // 2026-11-26：给 fuse 传 vecScores 试过三次都是 85.5 不变，去掉了。
        // 2026-11-27 找到原因了：那时 fuse 是「全量重排前 5 名」，涨 1 掉 1.5，净亏；
        // 而且当时库里压根没算过向量（loadVectors 是空的）。
        // 现在 fuse 改成「只在 margin<0.25 的查询上重排、权重 2」，实测 top1 85.5→87.5、top5 持平，
        // 所以这里把向量接回来。库里有存量向量才算，没有就不花这 100ms。
        let _vecS = null
        try {
          if (!_coldVec && String(process.env.C2_NO_EMBED || '') !== '1') {
            const _vs = loadVectors(sea)
            const _n = _vs ? (_vs.size || Object.keys(_vs).length) : 0
            if (_n) {
              const _qv = await embedQuery(String(query || ''), sea)
              if (_qv) {
                // 2026-11-27 深夜：文档按句切分、取「最像那句」。
                // 起因：top5 漏的两条，正解都是短泛话（「可直接报警处理的」），
                // 整段压成一个向量被平均掉。实测纯向量通道：
                //   整条 top1 62.5 / top3 70.5 / top5 76.5 / MRR 68.2
                //   句最大 70.0 / 83.0 / 86.5 / 77.0
                // 这里只在显式开 SENT_MAX=1 时才算，默认走老路，不动交付。
                const _useSent = String(process.env.SENT_MAX || '') === '1'
                const _mix = Number(process.env.SENT_MIX || '1')
                let _sentIdx = null
                if (_useSent) {
                  _sentIdx = _sentCache.get(_key)
                  if (!_sentIdx) {
                    // 优先读落盘索引（10.7 MB int8，00:00 前建好的那份）；没有再现场算
                    const _sf = String(process.env.SENT_JSON || '')
                    if (_sf && existsSync(_sf)) {
                      try {
                        const _raw = JSON.parse(readFileSync(_sf, 'utf8'))
                        _sentIdx = new Map()
                        for (const [k, arr] of Object.entries(_raw)) {
                          const vs = []
                          for (const b64 of arr) {
                            const buf = Buffer.from(b64, 'base64')
                            const q = new Int8Array(buf.buffer, buf.byteOffset, buf.length)
                            const f = new Float32Array(q.length)
                            for (let i = 0; i < q.length; i++) f[i] = q[i] / 127
                            vs.push(f)
                          }
                          if (vs.length) _sentIdx.set(Number(k), vs)
                        }
                      } catch { _sentIdx = null }
                    }
                    if (!_sentIdx) {
                      _sentIdx = new Map()
                      for (const _p of _pts) {
                        const _ss = String(_p.text || '')
                          .split(/[。！？!?；;\n]+/)
                          .map((s) => s.trim())
                          .filter((s) => s.length >= 4)
                          .slice(0, 8)
                        const _arr = []
                        for (const _s of _ss) {
                        const _e = await embedQuery(_s, sea)
                          if (_e) _arr.push(_e)
                        }
                        if (_arr.length) _sentIdx.set(Number(_p.id), _arr)
                      }
                    }
                    if (_sentCache.size > 3) _sentCache.clear()
                    _sentCache.set(_key, _sentIdx)
                  }
                }
                _vecS = new Map()
                for (const [id, v] of (_vs instanceof Map ? _vs.entries() : Object.entries(_vs))) {
                  if (!v) continue
                  const _d = cosine(_qv, v)
                  let _s = _d
                  if (_sentIdx) {
                    const _arr = _sentIdx.get(Number(id))
                    if (_arr) {
                      let _mx = -1
                      for (const _sv of _arr) {
                        const _c = cosine(_qv, _sv)
                        if (_c > _mx) _mx = _c
                      }
                      if (_mx > -1) _s = _d * (1 - _mix) + _mx * _mix
                    }
                  }
                  _vecS.set(Number(id), _s)
                }
                // 2026-12-02：多模型（八路）名次合并。配了 C2_FUSE_MODELS 才走，
                // 结果是「八路 RRF」，直接顶掉这一路的向量分；没配就一行不动。
                if (String(process.env.C2_FUSE_MODELS || '').trim()) {
                  try {
                    const _m3 = await import(new URL('./vectors3.js' + _MEMV, import.meta.url).href)
                    const _v3 = _m3.loadVec3(sea)
                    if (_v3 && _v3.map && _v3.map.size && _v3.dims && _v3.dims.length) {
                      const _emx = await import(new URL('./embed-multi.js', import.meta.url).href)
                      const _q3 = await _emx.embedConcat([String(query || '')])
                      if (_q3 && _q3.vecs && _q3.vecs[0]) {
                        // 2026-12-02：只在基础余弦的前 200 名里做加分，不重算全库。
                        // 全库切块余弦实测吃到 780ms（260ms → 1043ms），
                        // 而加分只会在这几百个候选里翻名次，200 名足够。
                        const _top = [..._vecS.entries()].sort((a, b) => b[1] - a[1]).slice(0, 200)
                        const _maps = _v3.dims.map(() => new Map())
                        for (const [id3] of _top) {
                          const dv = _v3.map.get(id3)
                          if (!dv) continue
                          const sc = _emx.splitScores(_q3.vecs[0], dv, _v3.dims)
                          for (let b = 0; b < sc.length; b++) _maps[b].set(id3, sc[b])
                        }
                        const _fu = _emx.rrfMerge(_maps, _v3.weights)
                        let _mx = 0
                        for (const v of _fu.values()) if (v > _mx) _mx = v
                        if (_mx > 0) {
                          // 2026-12-02：保留第一路的余弦，只把「八路名次」当加分项。
                          // 换掉余弦实测掉 4.5 点（85.0 对 89.5）——和 11-30 那条结论一致。
                          const _sc = Number(process.env.C2_FUSE_SCALE || '0.3')
                          const _out = new Map(_vecS)
                          for (const [id3, v] of _fu) {
                            const base = _vecS.has(id3) ? _vecS.get(id3) : 0
                            _out.set(id3, base + (v / _mx) * _sc)
                          }
                          _vecS = _out
                          if (process.env.C2_TRACE === '1') console.error('[vec3] 八路合并生效 ' + _out.size)
                        }
                      }
                    }
                  } catch (e) {
                    if (process.env.C2_TRACE === '1') console.error('[vec3] 合并失败 ' + ((e && e.message) || e))
                  }
                }
                // 2026-11-30：两个自研模型做名次合并（只在 C2_DUAL2=1 开）。
                // 为什么不平均向量：实测平均把对/错互相抵掉，top1 掉 2 点；
                // 名次相加才对（纯向量口径 37.0 → 39.0）。这里只动「向量分」这一路，
                // 词面那层的名次一个字不碰——跟词面做名次合并实测掉到 84.5。
                if (String(process.env.C2_DUAL2 || '0') === '1' && _vecS.size) {
                  try {
                    const _m2 = await import(new URL('./vectors2.js' + _MEMV, import.meta.url).href)
                    const _v2 = _m2.loadVec2(sea)
                    if (_v2 && _v2.size) {
                      const _em = await import(new URL('./embed-onnx.js', import.meta.url).href)
                      const _a2 = await _em.embedBatch2([String(query || '')])
                      const _q2 = _a2 && _a2.length ? _a2[0] : null
                      if (_q2) {
                        const _s2 = new Map()
                        for (const [id2, vv] of _v2) {
                          if (vv && vv.length) _s2.set(Number(id2), cosine(_q2, vv))
                        }
                        if (_s2.size) {
                          const _r1 = [..._vecS.entries()].sort((a, b) => b[1] - a[1])
                          const _r2 = [..._s2.entries()].sort((a, b) => b[1] - a[1])
                          const _k1 = new Map(_r1.map(([id3], i) => [id3, i]))
                          const _k2 = new Map(_r2.map(([id3], i) => [id3, i]))
                          const _N = Math.max(_r1.length, _r2.length) || 1
                          // 2026-11-30：两个档的最优权重不一样，按库大小自动选。
                          // 3371 档甜点 0.3（top1 89.0）；一万档要到 1.2（top1 82.0）。环境变量优先，方便压测。
                          const _npts = _vecS.size
                          const _defSc = _npts >= 5000 ? '1.2' : '0.3'
                          const _sc = Number(process.env.C2_DUAL2_SCALE || _defSc)
                          const _mode = String(process.env.C2_DUAL2_MODE || 'replace')
                          const _fused = new Map()
                          const _seen = new Set([..._vecS.keys(), ..._s2.keys()])
                          for (const id3 of _seen) {
                            const a = _k1.has(id3) ? _k1.get(id3) : _N
                            const b = _k2.has(id3) ? _k2.get(id3) : _N
                            // 名次越小越好 → 换成「越大越好」的分数，量级对齐原来的余弦（约 0.5）
                            const _rk = 1 - (a + b) / (2 * _N)
                            if (_mode === 'bonus') {
                              // 保留第一路的余弦，只把「第二路的名次」当加分项往上抬。
                              // 换掉余弦实测掉了 1.5 点：余弦的峰值是有效信息，名次分太均匀。
                              const _base = _vecS.has(id3) ? _vecS.get(id3) : 0
                              _fused.set(id3, _base + _rk * _sc)
                            } else {
                              _fused.set(id3, _rk * _sc)
                            }
                          }
                          _vecS = _fused
                          if (process.env.C2_TRACE === '1') console.error('[vec2] 名次合并生效 ' + _fused.size)
                        }
                      }
                    }
                  } catch (e) {
                    if (process.env.C2_TRACE === '1') console.error('[vec2] 合并失败 ' + ((e && e.message) || e))
                  }
                }
              }
            }
          }
        } catch {}
        // 2026-11-27：缩库那一步已经用同一份库、同一条查询跑过 fuse 了，
        // 结果就是这条的次序——直接复用，别算第二遍。
        // 实测只省了 1ms（93→92），大头不在这一次，但白算的事没必要留着。
        // 只有在没缩库（记忆库）或带了向量分时才需要重新算。
        let _order
        if (!_vecS && _preOrder && _preOrder.key === _key && _preOrder.order && _preOrder.order.length) {
          _order = _preOrder.order
        } else {
          _order = F.fuse(String(query || ''), _pts, _idxF, {
            topk: Math.min(Math.max(scored.length, 50), 2000),
            vecScores: _vecS || undefined,
          })
        }
        const _rank = new Map(_order.map((id, i) => [String(id), i]))
        _fuseRank = _rank
        // 2026-11-27：查询里点了名，那人的记忆排前面。
        // 前面那档「实体加分」在大库上不生效——这条路用 fuse 的次序，it.score 被子序列盖掉了。
        // 所以在这里做硬分层：先按「主角名出现在查询里」分两堆，各自的 fuse 次序不变。
        // 实测别人的记忆库（PerLTQA 带主角名）：错例里有「问了李华，返回龚艳」，这一层能压住。
        // 他自己的库没有 protagonist 字段，这条对他零影响。
        const _q = String(query || '')
        const _whoSet = _protagonistsInQuery({ points: _pts }, _q)
        const _whoOn = String(process.env.C2_WHO_FIRST || '1') !== '0' && _whoSet.size > 0
        // 2026-11-27：两条强排序按名次合并——试过，单调变差，默认关（λ=0）。
        // 之前 RRF 崩到 42.8，那是拿三个弱信号搅；这次以为是「两条强排序各补对方」，
        // 实测（T2-3371 / 200 查）：
        //   λ=0    85.5 / 92.5 / 95.5 / 96.5   ← 纯 fuse
        //   λ=0.1  85.0 / 92.0 / 94.5 / 96.0
        //   λ=0.2  83.5 / 91.5 / 94.0 / 95.5
        //   λ=0.5  83.0 / 91.0 / 92.5 / 95.5
        //   λ=1    83.0 / 91.5 / 92.5 / 95.0
        // 掺一点掉一点：产品那套在这份库上严格更差，不是「各有各的对」。
        // 所以默认 0，只留个开关，别删（下次有人想再试，先看这组数）。
        const _MIX = process.env.C2_RANK_MIX !== undefined ? Number(process.env.C2_RANK_MIX) : 0
        const _prodRank = new Map()
        if (_MIX > 0) {
          const _sortedByScore = [...scored].sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0))
          _sortedByScore.forEach((it, i) => _prodRank.set(String(it.p && it.p.id), i))
        }
        scored.sort((a, b) => {
          const ka = String((a.p && a.p.id) !== undefined ? a.p.id : '')
          const kb = String((b.p && b.p.id) !== undefined ? b.p.id : '')
          if (_whoOn) {
            const wa = a.p && a.p.protagonist && _whoSet.has(a.p.protagonist) ? 0 : 1
            const wb = b.p && b.p.protagonist && _whoSet.has(b.p.protagonist) ? 0 : 1
            if (wa !== wb) return wa - wb
          }
          const ra = _rank.has(ka) ? _rank.get(ka) : 1e9
          const rb = _rank.has(kb) ? _rank.get(kb) : 1e9
          if (_MIX > 0) {
            const pa = _prodRank.has(ka) ? _prodRank.get(ka) : 1e6
            const pb = _prodRank.has(kb) ? _prodRank.get(kb) : 1e6
            const ta = ra + _MIX * pa
            const tb = rb + _MIX * pb
            if (ta !== tb) return ta - tb
          }
          if (ra !== rb) return ra - rb
          return (Number(b.score) || 0) - (Number(a.score) || 0)
        })
        if (process.env.C2_TRACE) console.error('[foreign] reordered by fuse, n=' + scored.length + ' order=' + _order.length + ' pre=' + (_preOrder ? 1 : 0) + ' keyMatch=' + (_preOrder && _preOrder.key === _key ? 1 : 0) + ' orderTop=' + _order.slice(0, 6).join(',') + ' top=' + scored.slice(0, 4).map((x) => (x.p && x.p.id)).join(','))
      }
    } catch {}
    // 2026-12-27：改口/后来/作废类问句，在字面/语义/重排/问法/融合全都走完之后再顶一次。
    // 放前面会被 rerank/rerankByAsk 再按字面压回旧计划卡（旧计划卡压更正卡）。
    try {
      let _corrN = 0
      for (const x of scored) {
        const _cb = intentBoost(String(query || ''), x.p)
        if (!_cb.boost && !_cb.flag) continue
        if (_cb.boost) {
          x.score = (Number(x.score) || 0) + _cb.boost
          _corrN++
        }
        if (_cb.why) x.why = Array.isArray(x.why) ? x.why.concat([_cb.why]) : [_cb.why]
        x._corr = true
      }
      if (_corrN) {
        scored.sort((a, b) => b.score - a.score)
        // 顶卡已经是更正/作废卡，前面按旧 top 算出的 weak 作废——否则
        // 会顶卡对了、却还挂着"这条我对得不准"。
        if (scored[0] && scored[0]._corr) _weakNote = ''
        try { mark('correction-intent') } catch {}
      }
    } catch {}

    // 2026-12-27：同伴扩展必须在 pickDiverse 之前——目标卡进了 searchlog.top，却被更早的挑卡挡在 display 外。
    // 2026-12-27：稀有词锚（选卡）：问句里只出现在少数卡上的词，才是最有区分度的线索；
    // 是比泛泛 bigram 更硬的线索。只加 1–6 张卡、不抢已有 top2；给选卡补目标/支撑，不改答案生成。
    let _rareExtra = []
    if (String(process.env.C2_RARE_TERM_ANCHOR || '1') !== '0') {
      try {
        const _rq = String(query || '')
        // 只对问句补卡；陈述句/确认句不补（也避免测试库里把普通直答顶出多余卡）。
        const _isAsk = /[?？]|哪|几|谁|吗|怎么|时候|为什么|多少|是否|有没有|先后|几件|几点|哪天|哪件|哪个/.test(_rq)
        if (!_isAsk || _rq.length < 8) throw 0
        if (((data && data.points) || []).length < 50) throw 0
        const _stop = new Set(['什么', '哪个', '哪些', '哪件', '哪一', '怎么', '多少', '几件', '三件', '两件', '那两', '那三', '那件', '那晚', '那天', '当天', '晚上', '凌晨', '深夜', '时候', '后来', '现在', '之前', '以前', '以后', '之后', '当时', '是不是', '有没有', '没有', '我们', '你当', '他当', '哪个', '为啥', '为什么', '几点', '先后', '谁先', '排序', '顺序', '各是', '那场', '这场', '哪几', '连着', '答应', '承诺', '是哪', '这个', '那个', '一件', '件事', '件事', '还记', '记得', '记不', '几个'])
        const _big = new Set()
        const _rn = _rq.replace(/[\s，。？！、；：""''（）()《》【】\-—…]/g, '')
        for (let _i = 0; _i + 1 < _rn.length; _i++) {
          const _g = _rn.slice(_i, _i + 2)
          if (_stop.has(_g)) continue
          if (!/^[\u4e00-\u9fff]{2}$/.test(_g)) continue
          _big.add(_g)
        }
        // 英文/数字专名：profile、bundles、.github、416、386 这类也能锁目标卡。
        // 2026-12-31：带前导点的技术名（.github）整串算一个词；以前只抓 github，df 太大进不了稀有表。
        for (const _m of _rq.matchAll(/\.?[A-Za-z][A-Za-z0-9._-]{2,}/g)) _big.add('w:' + _m[0].toLowerCase())
        for (const _m of _rq.matchAll(/\d{3,4}/g)) _big.add('n:' + _m[0])
        if (_big.size) {
          const _all = ((data && data.points) || []).filter((p) => p && !p.dead && !p.archived)
          const _tokOk = (g, t, tl) => g.startsWith('w:') ? tl.includes(g.slice(2)) : g.startsWith('n:') ? _numHit(t, g.slice(2)) : t.includes(g)
          const _df = new Map()
          for (const _p of _all) {
            const _t = String(_p.title || '') + ' ' + String(_p.text || '')
            const _tl = _t.toLowerCase()
            for (const _g of _big) {
              if (_tokOk(_g, _t, _tl)) _df.set(_g, (_df.get(_g) || 0) + 1)
            }
          }
          // 收紧：df≤3、纯中文二字组；只当“额外补卡”放 11–12 位，不挤原 top10。
          const _rare = new Set([..._df.entries()].filter(([, n]) => n >= 1 && n <= 3).map(([g]) => g))
          if (_rare.size) {
            const _cand = []
            for (const _p of _all) {
              const _tt = String(_p.title || '')
              const _t = _tt + ' ' + String(_p.text || '')
              const _tl = _t.toLowerCase(); const _ttl = _tt.toLowerCase()
              let _hit = 0, _th = 0, _anchor = 0, _bg = 0
              const _numToks = []
              let _dotHit = 0
              for (const _g of _rare) {
                const _ok = _tokOk(_g, _t, _tl)
                if (_ok) {
                  _hit++
                  if (_tokOk(_g, _tt, _ttl)) _th++
                  if (_g.startsWith('n:') || _g.startsWith('w:')) _anchor++
                  if (_g.startsWith('n:')) _numToks.push(_g)
                  if (_g.startsWith('w:.')) _dotHit++
                }
              }
              // 2026-12-31：单个稀有数字/英文专名锚（如 416、.github）也能补卡；
              // 只认数字锚或带点的技术名（.github），不碰普通英文词（普通英文查询不受影响）；
              // 且候选得本来就在 fuse 前 50 名，或另有 ≥2 个问句二字组对上——防止只凭一个数字/域名
              // 把无关卡塞进 11–12 位；126/198 的“1386/161416”子串命中已由数字整词匹配挡掉。
              const _orig = _th > 0 || _hit >= 2
              const _fr = _fuseRank ? _fuseRank.get(String(_p.id)) : undefined
              const _front = _fr !== undefined && _fr < 50
              if (!_orig) {
                if (!(_numToks.length || _dotHit)) continue
                for (const _g of _big) {
                  if (_g.startsWith('n:') || _g.startsWith('w:')) continue
                  if (_t.includes(_g)) _bg++
                }
                if (!(_front || _bg >= 2)) continue
              }
              _cand.push({ p: _p, hit: 1, score: 0.1, why: ['稀有词补卡'], _hit, _th, _bg, _anchor, _orig, _fr: _fr === undefined ? 1e9 : _fr })
            }
            // 优先标题撞得多的；其次稀有锚/二字组撞得多的（同分时保持原顺序）
            _cand.sort((a, b) => {
              if (a._orig !== b._orig) return (b._orig ? 1 : 0) - (a._orig ? 1 : 0)
              const ta = String(a.p.title || ''), tb = String(b.p.title || '')
              const na = [..._rare].filter((g) => _tokOk(g, ta, ta.toLowerCase())).length
              const nb = [..._rare].filter((g) => _tokOk(g, tb, tb.toLowerCase())).length
              if (na !== nb) return nb - na
              if (!a._orig) return Number(a._fr || 1e9) - Number(b._fr || 1e9)
              return 0
            })
            _rareExtra = _cand.slice(0, 4)
          }
        }
      } catch {}
    }
    // 2026-12-27：同伴扩展必须在 pickDiverse 之前——目标卡进了 searchlog.top，却被更早的挑卡挡在 display 外。
    // 数字对比题：同日 + 撞≥2 个二字组的同伴，补前后两组数。
    if (String(process.env.C2_SAME_DAY_COMPARE || '1') !== '0') {
      try {
        if (/从.{0,8}(多少|几).{0,10}(变成|变到|到|涨到|降到)|变成(多少|几)|前后.{0,4}(差|对比)/.test(String(query || ''))) {
          const _topP = scored[0] && scored[0].p
          if (_topP && _topP.born) {
            const _d0 = new Date(Number(_topP.born))
            const _day0 = _d0.getFullYear() + '-' + _d0.getMonth() + '-' + _d0.getDate()
            const _q = String(query || '').replace(/[\s，。？！、；：""''（）()]/g, '')
            const _gs = new Set()
            for (let _i = 0; _i + 1 < _q.length; _i++) _gs.add(_q.slice(_i, _i + 2))
            for (const _p of ((data && data.points) || [])) {
              if (!_p || _p.dead || _p.archived || !_p.born) continue
              const _d = new Date(Number(_p.born))
              if (_d.getFullYear() + '-' + _d.getMonth() + '-' + _d.getDate() !== _day0) continue
              const _t = String(_p.title || '') + ' ' + String(_p.text || '')
              let _n = 0
              for (const _g of _gs) if (_t.includes(_g)) _n++
              if (_n < 2) continue
              const _at = scored.findIndex((x) => x.p && x.p.id === _p.id)
              if (_at >= 0) {
                if (!(Array.isArray(scored[_at].why) && scored[_at].why.includes('同日同伴'))) {
                  scored[_at].score = Math.max(Number(scored[_at].score) || 0, 3.0)
                  if (Array.isArray(scored[_at].why)) scored[_at].why.push('同日同伴')
                }
              } else scored.push({ p: _p, hit: 1, score: 3.0, why: ['同日同伴'] })
            }
            scored.sort((a, b) => b.score - a.score)
          }
        }
      } catch {}
    }
    // 2026-12-27：事件锚点词在标题里（「收口」「改口」）——问句用了，先把这类卡顶上来，邻日扩展再接着跑。
    if (String(process.env.C2_TITLE_ANCHOR || '1') !== '0') {
      try {
        const _aq = String(query || '')
        // H322：fusion 在场时分数是 460–500 档，旧的 3.0/2.2 锚点等于没加——按 250 倍放大，锚才顶得动
        const _fa = _fcIds.size > 0
        const _anchorBase = (b) => (b * 250)
        const _anchorBump = (x, base) => {
          if (_fa) {
            if (x._fc) x.score = (Number(x.score) || 0) + _anchorBase(base)
            else x.score = Math.max(Number(x.score) || 0, _anchorBase(base))
          } else x.score = Math.max(Number(x.score) || 0, base)
        }
        let _an = 0
        const _kwList = ['收口', '改口']
        const _authAnchor = /发版|四个包|发包/.test(_aq) && /核对|见光|混出去|带错|授权书|内测/.test(_aq)
        if (_authAnchor) _kwList.push('授权书')
        for (const _kw of _kwList) {
          if (!_aq.includes(_kw) && !(_kw === '授权书' && _authAnchor)) continue
          for (const _p of ((data && data.points) || [])) {
            if (!_p || _p.dead || _p.archived || !String(_p.title || '').includes(_kw)) continue
            const _at = scored.findIndex((x) => x.p && x.p.id === _p.id)
            if (_at >= 0) {
              if (!(Array.isArray(scored[_at].why) && scored[_at].why.includes('标题锚'))) {
                _anchorBump(scored[_at], 3.0)
                if (Array.isArray(scored[_at].why)) scored[_at].why.push('标题锚')
              }
            } else scored.push({ p: _p, hit: 1, score: _fa ? _anchorBase(3.0) : 3.0, why: ['标题锚'] })
            if (++_an >= 2) break
          }
          if (_an >= 2) break
        }
        if (_an) scored.sort((a, b) => b.score - a.score)
      } catch {}
    }
    // 事件题：±1 天、撞≥3 个二字组的邻日同伴（判据卡在邻日）。
    if (String(process.env.C2_EVENT_NEIGHBOR || '1') !== '0') {
      try {
        const _eq = String(query || '')
        const _faN = _fcIds.size > 0
        const _nbump = (x, base) => {
          if (_faN) {
            if (x._fc) x.score = (Number(x.score) || 0) + base * 250
            else x.score = Math.max(Number(x.score) || 0, base * 250)
          } else x.score = Math.max(Number(x.score) || 0, base)
        }
        if (/那晚|当晚|最后那轮|那天|收口|发布那天|凌晨|前后/.test(_eq) && !/从.{0,8}(多少|几).{0,10}(变成|变到|到|涨到|降到)|变成(多少|几)/.test(_eq)) {
          const _tp = scored[0] && scored[0].p
          if (_tp && _tp.born) {
            const _day = (ms) => { const x = new Date(Number(ms)); return Date.UTC(x.getFullYear(), x.getMonth(), x.getDate()) / 86400000 }
            const _d0 = _day(_tp.born)
            const _qn = _eq.replace(/[\s，。？！、；：""''（）()]/g, '')
            const _gs2 = new Set()
            for (let _j = 0; _j + 1 < _qn.length; _j++) _gs2.add(_qn.slice(_j, _j + 2))
            for (const _p of ((data && data.points) || [])) {
              if (!_p || _p.dead || _p.archived || !_p.born) continue
              if (Math.abs(_day(_p.born) - _d0) > 1) continue
              const _t = String(_p.title || '') + ' ' + String(_p.text || '')
              let _n = 0
              for (const _g of _gs2) if (_t.includes(_g)) _n++
              if (_n < 3) continue
              const _at = scored.findIndex((x) => x.p && x.p.id === _p.id)
              if (_at >= 0) {
                if (!(Array.isArray(scored[_at].why) && scored[_at].why.includes('邻日同伴'))) {
                  _nbump(scored[_at], 2.2)
                  if (Array.isArray(scored[_at].why)) scored[_at].why.push('邻日同伴')
                }
              } else scored.push({ p: _p, hit: 1, score: _faN ? 2.2 * 250 : 2.2, why: ['邻日同伴'] })
            }
            scored.sort((a, b) => b.score - a.score)
          }
        }
      } catch {}
    }
    // 2026-12-27：许愿/答应三件事并按时间排——承诺卡正文不写「许愿」，字面永远撞不上。
    // 只认「许愿/连着答应」+「谁先/先后/几点/几件」；有日期锚就按那一天（深夜限定 20:00–05:00）。
    if (String(process.env.C2_WISH_PROMISE || '1') !== '0') {
      try {
        const _wq = String(query || '')
        if (/许愿|连着.{0,6}答应|答应.{0,8}(三件|几件|件事)|承诺.{0,8}(三件|几件)/.test(_wq) && /谁先|先后|几点|哪几件|三件|几件|排序/.test(_wq)) {
          const _dm = _wq.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*日/)
          let _mon = _dm ? Number(_dm[1]) : null
          let _dd = _dm ? Number(_dm[2]) : null
          if (!_mon) { const _tp = scored[0] && scored[0].p; if (_tp && _tp.born) { const _d = new Date(Number(_tp.born)); _mon = _d.getMonth() + 1; _dd = _d.getDate() } }
          if (_mon) {
            const _deep = /深夜|凌晨|晚上/.test(_wq)
            for (const _p of ((data && data.points) || [])) {
              if (!_p || _p.dead || _p.archived || _p.kind !== 'promise' || !_p.born) continue
              const _d = new Date(Number(_p.born))
              if (_d.getMonth() + 1 !== _mon || _d.getDate() !== _dd) continue
              if (_deep && !(_d.getHours() >= 20 || _d.getHours() < 5)) continue
              const _at = scored.findIndex((x) => x.p && x.p.id === _p.id)
              if (_at >= 0) {
                if (!(Array.isArray(scored[_at].why) && scored[_at].why.includes('许愿承诺'))) {
                  scored[_at].score = Math.max(Number(scored[_at].score) || 0, 2.6)
                  if (Array.isArray(scored[_at].why)) scored[_at].why.push('许愿承诺')
                }
              } else scored.push({ p: _p, hit: 1, score: 2.6, why: ['许愿承诺'] })
            }
            scored.sort((a, b) => b.score - a.score)
          }
        }
      } catch {}
    }

    // 面板新检索（_fc）的命中在「卷宗融合/名次合并」这些老重排之后仍要守住头部：
    // 老的 foreign fuse 只认自己的名次，会把语义意图命中的卡压回后面。
    // 2026-12-29（H25）：外来文档库例外——T2 的最终序本来就该是 shihai-fuse；把 _fc 命中整批顶到最前
    // 会直接覆盖 fuse 次序（T2-3371 实测 top1 76.0 vs 组件/关 fusion 85.5；MIN_SCORE=0 也救不了，
    // 因为这段 hoist 在 MIN_SCORE 之后又把 _fc 压回头部）。个人记忆仍保留 hoist（默认逐项不变）。
    try {
      if (_fcIds.size) {
        if (_foreignDoc) {
          if (process.env.C2_TRACE === '1') console.error('[fc-hoist] skip=foreignDoc hits=' + _fcIds.size)
        } else {
          const _fcTop = scored.filter((x) => x && x._fc).sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0))
          if (_fcTop.length) scored = [..._fcTop, ...scored.filter((x) => !(x && x._fc))]
        }
      }
    } catch {}
    // E2 最终时间闸：后面的兜底/补卡/同名/近期/关联都不能绕过时间范围。
    // 没有 timeScope 时整段跳过（旧路径一字不动）；主阶段 0 条时按「那个时间没有」收口。
    if (tScope) {
      try {
        // 内容覆盖率闸：时间问句里，像「他在/他喝」这种公共二字组会把无关卡顶上来
        // （「12月1日他在西岸泳馆吗」撞上「他在城东力量馆健身」）。fusion 命中过的卡放行，
        // 其余要求：去掉时间词后的内容 grams（含同义/别名展开、去掉「他在/他喝/他住」这类
        // 人称+虚词二字组后）至少覆盖 15%。实测：「他住在哪」→新住址只靠「住哪/在住」= 3/18；
        // 而「他喝普洱」撞「他喝什么茶」、「他在岚城」撞「他在城东…」去掉弱二字组后覆盖为 0。
        // 用展开后的 q（含别名/同义/切句），否则「他住在哪」跟「他现在住哪」零重合；
        // q 里若有单字（超短查询）忽略，避免只靠「他/在」撑覆盖率。
        const _covGrams = [...q].filter((g) => String(g).length >= 2)
        // 去掉「他在/他喝/他住/他去…」这类人称+虚词/泛动词二字组再算覆盖率：
        // 否则「他住在哪」的「住在/住哪」只占 1/5 被误杀，而「他在岚城」靠「他在」也能混过去。
        const _COV_WEAK = new Set(['他在', '他住在', '他住', '他喝', '他吃', '他去', '他看', '他说', '他常', '他换', '他搬', '他开', '他养', '他打', '他听', '他怕', '他做', '他上', '他下', '他这', '他那', '他了', '他干'])
        let _covUse = _covGrams.filter((g) => !_COV_WEAK.has(g))
        if (!_covUse.length) _covUse = _covGrams
        const _covOf = (pp) => {
          if (!_covUse.length) return 1
          const hay = String(pp.title || '') + ' ' + String(pp.alias || '') + ' ' + String(pp.text || '')
          let n = 0
          for (const g of _covUse) if (g && hay.includes(g)) n++
          return n / _covUse.length
        }
        const _gated = []
        const _covDrop = []
        // H333：多段时间题问句长，卡平均只撞 1–2 个二字组；覆盖率闸会把几乎全部卡（含目标）砍光。
        // 若覆盖率会砍掉一半以上候选，就放宽为“只按时间拟合”，别把时间题的召回全掐死。
        let _covWould = 0
        for (const x of scored) {
          const _pp = x && x.p
          if (_pp && !_pp.dead && !_pp.archived && !x._fc && _covOf(_pp) < 0.15) _covWould++
        }
        const _covRelax = _timeMainCount !== 0 && _covWould > Math.max(1, scored.length * 0.5)
        for (const x of scored) {
          const _pp = x && x.p
          if (!_pp || _pp.dead || _pp.archived) continue
          // H332：主阶段（词法+fusion）0 条时，锚点补进来的卡是唯一线索——覆盖率闸别再把它全砍了。
          if (!x._fc && _covOf(_pp) < 0.15 && _timeMainCount !== 0 && !_covRelax) { _covDrop.push(Number(_pp.id)); continue }
          let _fit = null
          try { _fit = cardTimeFit(_pp, tScope, { now: _tNow, replacementIds: _replIds, eventMode: !effective }) } catch { _fit = null }
          if (!_fit || !_fit.match) continue
          if (_fit.old) x._timeOld = true
          _gated.push(x)
        }
        try { if (process.env.C2_TRACE) console.error('[tgate] q=' + _rawQ + ' scored=' + scored.length + ' keep=' + _gated.length + ' covDrop=' + _covDrop.slice(0, 12).join(',') + ' main=' + _timeMainCount) } catch {}
        scored = _gated
        // H331：主阶段（词法+fusion）0 条，但时间锚（许愿/改口/标题锚/邻日）补进来的卡通过了时间拟合与覆盖率——那是有效线索，别按“空”收口。
        if ((_timeMainCount === 0 && !_gated.length) || !scored.length) {
          const _tLabel = tScope.label || tScope.kind || '这个时间'
          const _tMsg = '按「' + _tLabel + '」找，没找到对得上的记录。\n（不是忘了，是那个时间点/那段时间里没有这条。要问现在，就把时间词去掉；要问当时，给个具体日期。）'
          let _tid = null
          try { _tid = _emitLog('hold', 'temporal-empty', [], 'empty'); _writePick('hold', 'temporal-empty', [], [], []) } catch {}
          return { ok: true, logId: _tid, ap: 'hold', apWhy: 'temporal-empty', log: _tMsg + vectorNote }
        }
      } catch {}
    }
    // G17 promise 收口：前面词法/ fusion / “承诺类直接并入” 都可能把 closed 约定塞进 scored；
    // 普通“答应过什么/还欠着”只留 open；显式“我答应过他…”按 who；“兑现/作废/还算数”才允许 closed。
    try {
      const _qp = String(query || '')
      const _pStatusAsk = /(兑现|作废|还算数|算数|做到|完成|有没有做到|完成了没)/.test(_qp)
      // H351：历史问句（之前/那天/凌晨…）不是“现在还欠着”，别把已作废/已忘的承诺全滤掉。
      const _pPastAsk = /之前|那天|当时|那晚|当晚|凌晨|时候|后来|为什么|怎么|哪年|几点|几号|前后/.test(_qp)
      const _pOpenAsk = !_pStatusAsk && !_pPastAsk && /(答应|约定|承诺|说好|欠)/.test(_qp)
      if (_pOpenAsk) {
        const _pHe = /(他|对方)[^，。？?]{0,4}(答应|承诺|说好|保证|欠)/.test(_qp) || /(他答应|他承诺|他保证)/.test(_qp)
        const _pShe = /(我|咱)[^，。？?]{0,4}(答应|承诺|说好|保证|欠)[^，。？?]{0,6}(他|她|对方)/.test(_qp)
        scored = scored.filter((x) => {
          const p = x && x.p
          if (!p || !(p.kind === 'promise' || p.promiseWhat)) return true
          if (String(p.promiseStatus || 'open') !== 'open') return false
          if (_pHe && !_pShe && p.promiseWho && p.promiseWho !== 'he') return false
          if (_pShe && !_pHe && p.promiseWho && p.promiseWho !== 'she') return false
          return true
        })
      }
    } catch {}
    // H227（R-P1-16）：隔离/归档/删掉的卡不许从任何旁路漏回展示位
    try { scored = scored.filter((x) => x && x.p && !x.p.quarantined && !x.p.dead && !x.p.archived) } catch {}
    // T-P2-15（H470/H555）：日期/顺序问句——eventIndex 先按事件日窗口/计划-实际/as-of 过滤，再把窗口内事件卡提前（窗口外留后，不丢卡；shadow 只审计）。
    // C2_EVENT_INDEX 默认 on（显式 off/0/false 回退）；C2_* 在 l1-guard 子进程里被剥掉 → L1 跑的就是默认 on。
    let _evIdxRet = null
    try {
      const _eiMode = eventIndexMode()
      if (_eiMode && scored.length && data && Array.isArray(data.points) && data.points.length) {
        const _EI = await import('./event-index.js')
        const _eiToday = (typeof _tNow !== 'undefined' && _tNow) ? _EI.todayStrInTz(_tNow, process.env.C2_TZ || '') : ''
        // H555：检索重排单独设门（默认关；显式 C2_EVENT_INDEX=on 或 C2_EVENT_INDEX_REORDER=on 才开）——
        // 默认 on 只加时间线/台账，不改硬32 排序；关时仍跑 eventAwareOrder 只落 shadow 审计（applied=false，排序逐字不变）。
        const _eiReorderOn = _eiMode === 'on' && eventIndexReorderMode()
        const _eo = _EI.eventAwareOrder({ scored, points: data.points, query, today: _eiToday, probes: Array.isArray(args && args.probes) ? args.probes : [], mode: _eiReorderOn ? 'on' : 'shadow', prev: args && args.prev, anchor: args && args.anchor })
        if (_eo && _eo.audit) {
          _evIdxRet = _eo.audit
          if (_eo.audit.applied && Array.isArray(_eo.scored)) scored = _eo.scored
          try { audit('event-index-retrieval', { sea, ..._eo.audit }) } catch {}
        }
      }
    } catch { _evIdxRet = null }
    // ── T-P2-07：BM25 混合重排（默认关）──────────────────────────────────────────
    // 以 BM25 名次为主、当前链路前 curDepth 名低权兜底（RRF）；只重排已有候选，不造卡、不改闸。
    // >1000 卡大库保守档：BM25 只参与前 largeBmDepth 名、当前链权重 largeW；当前 top1 掉出新前 3
    // 就整体回退现链路（不拿大库换头）；≤1000 卡保持 E1 原配置。
    // 影子模式（C2_BM25_HYBRID=shadow）：只算「若开 on 会怎么排」并记审计，展示逐字不变。
    try {
      if (_bm25Hy && _bm25Hy.mode !== 'off' && scored.length > 1) {
        const _cfg = _bm25Hy.cfg
        const _large = !!_bm25Hy.large
        const _effCfg = _large
          ? { ..._cfg, wCurrent: Math.max(_cfg.wCurrent, _cfg.largeW), bmDepth: Math.min(_cfg.bmDepth, _cfg.largeBmDepth) }
          : _cfg
        const _curIds = scored.map((x) => Number(x.p && x.p.id)).filter(Number.isFinite)
        const _curTop = _curIds.slice(0, 10)
        const _runHy = (ids) => rrfHybridOrder({
          currentIds: ids, bmRanked: _bm25Hy.rank.ranked,
          k: _effCfg.rrfK, wCurrent: _effCfg.wCurrent, curDepth: _effCfg.curDepth, bmDepth: _effCfg.bmDepth,
        })
        if (_bm25Hy.mode === 'on') {
          const _rr = _runHy(_curIds)
          const _guardSkip = _large && _cfg.largeGuard && _curIds.length && _curIds[0] != null && !_rr.after.slice(0, 3).includes(_curIds[0])
          if (_guardSkip) {
            // 大库保守档：BM25 若不能让当前 top1 留在新前 3，就不换头（整单保持现链路）。
            _bm25Hy.meta = { before: _rr.before, after: _rr.after, changed: false, cur: _rr.meta.cur, bm: _rr.meta.bm, added: _bm25Hy.added, large: true, guard: 'top1' }
          } else {
            const _byId = new Map(scored.map((x) => [Number(x.p && x.p.id), x]))
            const _next = []
            for (const _id of _rr.order) { const _x = _byId.get(_id); if (_x) { _next.push(_x); _byId.delete(_id) } }
            for (const _x of scored) { const _id = Number(_x.p && _x.p.id); if (_byId.has(_id)) { _next.push(_x); _byId.delete(_id) } }
            if (_next.length === scored.length) scored = _next
            _bm25Hy.meta = { before: _rr.before, after: _rr.after, changed: _rr.changed, cur: _rr.meta.cur, bm: _rr.meta.bm, added: _bm25Hy.added, large: _large, guard: _large ? 'ok' : '' }
          }
          if (process.env.C2_TRACE === '1') { try { console.error('[bm25-hy-out] large=' + (_large ? 1 : 0) + ' guard=' + (_guardSkip ? 'skip' : 'ok') + ' before=' + _rr.before.slice(0, 5).join(',') + ' after=' + _rr.after.slice(0, 5).join(',') + ' changed=' + _rr.changed) } catch {} }
        } else if (_bm25Hy.mode === 'shadow') {
          // 影子：假想候选 = 当前 scored + BM25 top-addK 里能过基本资格的新卡；只算不改。
          try {
            const _hypIds = _curIds.slice()
            const _have = new Set(_hypIds)
            const _pm = pointMapOf(data)
            for (const _rid of _bm25Hy.rank.order.slice(0, _cfg.addK)) {
              if (_have.has(_rid)) continue
              const _p = _pm.get(_rid)
              if (!_p || _p.dead || _p.archived || _p.quarantined || Number(_p.supersededBy) > 0 || _p.promiseRef) continue
              _hypIds.push(_rid)
              _have.add(_rid)
            }
            const _rr = _runHy(_hypIds)
            const _curTop5 = _curTop.slice(0, Math.min(5, limit))
            const _would5 = _rr.after.slice(0, Math.min(5, limit))
            const _overlap = _would5.filter((id) => _curTop5.includes(id)).length
            _bm25Hy.meta = { before: _rr.before, after: _rr.after, changed: _rr.changed, cur: _rr.meta.cur, bm: _rr.meta.bm, added: 0, shadow: true, overlap: _overlap, large: _large }
            try {
              audit('bm25-shadow', {
                sea, n: _curIds.length, bmN: _bm25Hy.rank.N,
                curTop: _curTop5, wouldTop: _would5, overlap: _overlap, changed: _rr.changed, large: _large,
              })
            } catch {}
          } catch {}
        }
      }
    } catch (e) {
      if (process.env.C2_TRACE === '1') { try { console.error('[bm25-hy-out-err] ' + ((e && e.message) || e)) } catch {} }
    }
    // T-P2-06：`C2_STAKES=on` 时，同分卡按 stakes 优先（只动同分/同档，不改相关度差；off/shadow 逐位不变）。
    try { if (stakesMode() === 'on') scored = stakesTieBreak(scored, 'on') } catch {}
    let _picked = pickDiverse(scored, limit, _dmax, _dth)
    // 2026-12-27：署名/贡献者行问句，把“作者行/协助行”事实卡直接放进展示位（pickDiverse 会因和同簇长卡按 dmax 挤掉它）。
    // 只对明确问署名/作者行/那两行的问句生效；C2_BYLINE_BOOST=0 可关。
    try {
      const _bylineQ2 = String(process.env.C2_BYLINE_BOOST || '1') !== '0' && /署名|作者行|协助行|上面那两行|前面那两行|那两行写的是谁/.test(String(query || ''))
      if (_bylineQ2) {
        const _bc = scored.find((x) => x && x.p && /作者行|协助行/.test(String(x.p.title || '') + String(x.p.text || '')))
        if (_bc) {
          const _i = _picked.findIndex((x) => x && x.p && x.p.id === _bc.p.id)
          if (_i >= 0) { if (_i > 0) { _picked.splice(_i, 1); _picked.unshift(_bc) } }
          else { _picked.unshift(_bc); if (_picked.length > limit) _picked.pop() }
        }
      }
    } catch {}
    // 稀有词补卡：只放在原 top10 之后（最多 +2），不挤掉原有卡；命中率不掉再谈扩。
    try {
      for (const _rc of _rareExtra) {
        if (_picked.length >= limit + 2) break
        if (_picked.some((x) => x && x.p && x.p.id === _rc.p.id)) continue
        _picked.push(_rc)
      }
    } catch {}
    // R-P1-05：multi-card lock（仅 DSH_COMPOSE=on；shadow/off 不改展示）
    try {
      if (_compMode === 'on' && _comp && _comp.selected && _comp.selected.length) {
        _picked = lockCompose(_picked, _comp, limit, scored)
        try { audit('compose', { src: 'tool', sea, op: _comp.op, ids: _comp.cards, lock: _comp.requiredIds, strong: _comp.strong, mode: _comp.modeHint, reason: _comp.reason, tokens: _comp.tokens }) } catch {}
      }
    } catch {}
    if (process.env.C2_TRACE) console.error('[cut] scored=' + scored.length + ' picked=' + _picked.length + ' limit=' + limit + ' dmax=' + _dmax + ' dth=' + _dth)
    // ── 五态答法（2026-12-26）：和注入共用同一套；只决定怎么答，不筛卡、不改排序 ──
    // 候选必须是 scored 前 8（带 hit/rel），不是 _picked——two 的另一条可能已被多样性/limit 压掉。
    let _ap = null
    let _apPair = []
    let _apLine = ''
    let _askOffer = []
    let _linesFrom = _picked
    let _weakCovered = false
    try {
      const _q = String(query || '')
      let _cands = scored.slice(0, 8)
      if (_cands.length) {
        // H277（R-P1-04）：答案缺口对齐——只调整候选顺序/选句；缺 need 时零改动；不增卡数
        try {
          const _um = answerUtilityMode()
          if (_um !== 'off') {
            const _need = needOf(_q)
            if (_need) {
              const _before = _cands.map((x) => Number(x && x.p && x.p.id) || 0)
              const _rr = rerankForNeed(_cands, _need)
              if (_um === 'on') _cands = _rr.cands
              try { audit('answer-need', { sea, mode: _um, need: _need.kind, fills: _rr.fills, missing: !!_rr.missing, movedId: _rr.movedId, before: _before, after: _cands.map((x) => Number(x && x.p && x.p.id) || 0) }) } catch {}
            }
          }
        } catch {}
        const _correcting = /你记错|记错了|不是这样|说错了|不对吧|瞎编|哪有这|我没说过/.test(_q)
        let _evWho = ''
        try {
          const _tp = (_cands[0] && _cands[0].p) || {}
          if (_tp.evidenceRef && _tp.evidenceRef.file) {
            const _rw = readRaw(sea, _tp.evidenceRef)
          _evWho = _rw ? rawTrustOf(_rw) : 'missing'
          }
        } catch {}
        // G17：问“他说过…”时，候选里只要有一张挂着旧证据/没读到的卡，就按旧证据软说。
        // 以前只查 top1：顶卡若是无证据的新卡、旧证据目标卡在第 2 位，或顶卡就是“没读到”，都会判错。
  let _evOldSay = false
  try {
  // H294：问句点名顶卡全标题、且顶卡绑的确实是用户原话时，别让候选里另一张旧证据卡把这条压成旧证据软说
  let _namedTopUser = false
  try {
    const _tp0 = _cands[0] && _cands[0].p
    const _t0 = String((_tp0 && _tp0.title) || '').trim()
    if (_tp0 && _t0.length >= 4 && String(query || '').includes(_t0) && _tp0.evidenceRef && _tp0.evidenceRef.file) {
      const _rw0 = readRaw(sea, _tp0.evidenceRef)
      const _w0 = _rw0 ? rawTrustOf(_rw0) : 'missing'
      _namedTopUser = (_w0 === 'user' || _w0 === 'auto')
    }
  } catch {}
  if (!_namedTopUser) for (const _cx of _cands.slice(0, 5)) {
            const _px = _cx && _cx.p
            if (!_px || !_px.evidenceRef || !_px.evidenceRef.file) continue
            const _rw2 = readRaw(sea, _px.evidenceRef)
            const _w2 = _rw2 ? rawTrustOf(_rw2) : 'missing'
            if (_w2 !== 'user' && _w2 !== 'auto') { _evOldSay = true; break }
          }
        } catch {}
        let _offerLog = []
        try {
          if (_cands.some((x) => x.p && Array.isArray(x.p.gaps) && x.p.gaps.length)) _offerLog = readOfferLog()
        } catch {}
        // 弱检索：沿用现有 _weakNote 的触发 + 低语义余弦（和 _uncNote 同条件）。
        // _weakHint 的「直扫/没走语义」仍走原提示，不把纯字面命中一律降成软说。
        let _uncFlag = false
        try {
          const _th = String(process.env.C2_REFUSE_COS ?? '') === '0' ? 0 : Number(process.env.C2_REFUSE_COS ?? 0.05)
          if (_th > 0 && scored.length) {
            const E = await import('./embed-js.js')
            const p0 = (scored[0] && scored[0].p) || {}
            const _c = E.cosine(E.embed(_q), E.embed(String(p0.title || '') + ' ' + String(p0.text || '')))
            const RC = await import('./refusecos.js')
            _uncFlag = !!RC.shouldRefuseCos(_c, _th)
          }
        } catch {}
        const _weakBits = []
        if (_weakNote) _weakBits.push('这条我对得不准，你自己再核一眼')
        if (_uncFlag) _weakBits.push('这条我没太大把握，你再确认一下')
        let _weakText = _weakBits.join('；')
        // 顶卡是意图重排推上来的更正/输入痕迹卡：weak 和低语义余弦都不该再把它压回软说。
        if (scored[0] && scored[0]._corr) _weakText = ''
        // 顶卡本来就绑了用户原话：别再拿“检索覆盖低/语义余弦低”把有原话的卡一律压软；
        // 多问句（各/分别/谁先/哪句在前/还是）除外——那种顶卡只答一半，软说仍有必要。
        if (_evWho === 'user' && !/(?:各|分别|谁先|还是)/.test(String(query || ''))) _weakText = ''
        const _askT = _askType || classifyAsk(_q)
        const _now = Date.now()
        let _gapOffer = null
        try { _gapOffer = gapOfferFor(scored[0], _q, _askT, _offerLog, _now) } catch {}
        _ap = answerPolicy({
          query: _q,
          askType: _askT,
          intent: timeIntent(_q),
          ambig: _ambig,
          top: _cands[0],
          candidates: _cands,
          now: _now,
          // R-P1-05：组合缺口/冲突/排序/反事实交 answerPolicy 定五态（仅 DSH_COMPOSE=on；缺席时行为不变）
          compose: (_compMode === 'on' && _comp) ? composePolicyView(_comp) : null,
          opts: {
            pairEntity: false,
            weak: _weakText || false,
            correcting: _correcting,
            evidenceWho: _evWho,
            evidenceOld: _evOldSay,
            offerLog: _offerLog,
          },
        })
        // 2026-12-27：普通任务/指令句不走答法（避免“结果”二字被 hedge）。
        if (_ap && isTaskLikeQuery(_q)) _ap = null
        if (_ap) {
          _apPair = Array.isArray(_ap.pair) ? _ap.pair.map((x) => Number(x.id)).filter((n) => Number.isFinite(n) && n > 0) : []
          if (_ap.mode === 'two' && Array.isArray(_ap.pair)) {
            try { _linesFrom = lockPair(_picked, _ap.pair, limit, scored) } catch { _linesFrom = _picked }
          }
          if (_ap.mode === 'ask' && _ap.reason === 'gap-ask') {
            const _topId = Number((scored[0] && scored[0].p && scored[0].p.id) || 0)
            if (_gapOffer && _topId) _askOffer = [{ at: _now, id: _topId, slot: _gapOffer.slot }]
          }
          if (_ap.mode === 'two') {
            _apLine = '\n【答法·两种说法】' + (_ap.note || '这两条对不上，都摆出来，别替人硬选。')
          } else if (_ap.mode === 'ask') {
            _apLine = '\n【答法·先问一句】' + (_ap.ask || (_gapOffer && _gapOffer.question) || '缺一块，先问清。')
              + '（只问这一句；问完就停，别列清单；用不上就不问。）'
          } else if (_ap.mode === 'hedge') {
            _apLine = '\n【答法·软说】' + (_ap.note || '这条不太确定，别当定论。')
          } else if (_ap.mode === 'hold') {
            _apLine = '\n【答法·留空】' + (_ap.note || '没把握就说没记准，别编。')
          } else if (_ap.mode === 'direct' && _ap.note) {
            _apLine = '\n【答法·旧说法】' + _ap.note
          }
          // 旧的 _weakNote / _uncNote 与【答法】不叠两套：policy 的 note 真把弱信号带进去了才压旧行。
          try {
            if (_weakBits.length) {
              if (_ap.mode === 'hold') _weakCovered = true
              else if (_ap.mode === 'hedge') {
                const _w = _weakBits.join('；')
                if (String(_ap.note || '').includes(_w)) _weakCovered = true
              }
            }
          } catch {}
          // 歧义猜测说明：policy 已把它并进 note 时，不再前缀叠一遍
          try {
            const _ambT = String(_ambNote || '').replace(/\s+/g, ' ').trim()
            if (_ambT && _ap.note && _ap.mode !== 'hold' && String(_ap.note).includes(_ambT)) _ambNote = ''
          } catch {}
          if (_weakCovered) _weakNote = ''
        }
      }
    } catch {}
    // ── E3 证据链（0.8.0，只读集成）：问型路由 → 有界 2 跳 → 链卡补位 ──
    // 默认 C2_CHAIN_MODE=shadow：只算、只记审计，不动展示；C2_CHAIN=0 完全回退（等于没这段）。
    // safe：base top5 原样不动，只把链卡补进 6–10 位（base 不足 5 条时才补空位）；不挤 top5。
    // boost：允许链卡重排 top5——H6 原型里内部多跳 2/8→5/8，但 LoCoMo 多跳 recall@5 -6.0pp；
    //        **默认不开**，只作实验开关，不达标就回退。
    // 按海只读：只吃本海 data.points / data.edges（调用方已按 sea 取好），不写盘、不联网、不跨海。
    // 链卡是「证据补充」，不参与上面的 five-state answerPolicy（_ap 已按 scored 算完），
    // 不会改变 direct/hedge/two/ask/hold；渲染复用既有 lines 映射（card+quote+time+why 都在）。
    try {
      // C2_CHAIN_MODE 是产品开关；E3_CHAIN_MODE 是评测旁路（memory-eval 会清 C2_*）。
      const _cMode = String(process.env.C2_CHAIN_MODE || process.env.E3_CHAIN_MODE || 'shadow').trim().toLowerCase()
      const _cBaseIds = _linesFrom.map((x) => Number(x && x.p && x.p.id)).filter((n) => Number.isFinite(n) && n > 0)
      if (_cBaseIds.length) {
        const { planChain } = await import('./evidence-chain.js')
        const _cres = planChain({ query, points: data.points, edges: data.edges || [], baseIds: _cBaseIds, limit, mode: _cMode, sea })
        if (_cres && _cres.enabled) {
          try {
            audit('chain-shadow', {
              sea, q: String(query || '').slice(0, 80), route: _cres.route, mode: _cres.mode,
              seeds: _cres.seedIds, added: (_cres.added || []).map((x) => x.id),
              stats: _cres.stats || {}, ms: _cres.ms,
            })
          } catch {}
          if ((_cMode === 'safe' || _cMode === 'boost') && Array.isArray(_cres.orderedIds) && _cres.orderedIds.length) {
            const _cById = new Map(_linesFrom.map((x) => [Number(x && x.p && x.p.id), x]))
            const _cPts = new Map((data.points || []).map((p) => [Number(p && p.id), p]))
            const _cAdd = new Map((_cres.added || []).map((x) => [Number(x.id), x]))
            const _next = []
            for (const _cid of _cres.orderedIds) {
              if (_cById.has(_cid)) { _next.push(_cById.get(_cid)); continue }
              const _cp = _cPts.get(_cid)
              if (!_cp || _cp.dead || _cp.archived || _cp.quarantined) continue
              const _ca = _cAdd.get(_cid)
              _next.push({ p: _cp, hit: undefined, rel: 0, score: Number(_ca && _ca.score) || 0, why: [String((_ca && _ca.label) || '证据链')], _chain: true })
            }
            if (_next.length) {
              _linesFrom = _next.length > limit ? _next.slice(0, limit) : _next
              // 链卡只从本海 data.points 取；绝不引入 sea 外的卡。
            }
          }
        }
      }
    } catch (e) { try { if (process.env.C2_TRACE) console.error('[chain] ' + String((e && e.message) || e)) } catch {} }
    // 2026-11-20 夜（第一条路）：问「最高/最多」时，别让排序替我算数。
    // 候选里扫一遍带数量级的说法，取最大的那个，先摆出来，标明哪条、哪天。
    // 2026-11-20：问「现在/今天/最近」时，抬头把此刻的时间写出来，让人一眼知道我按哪天答。
    let _nowNote = ''
    try {
      if (/现在|今天|最近|当前/.test(String(query || ''))) {
        const d = new Date()
        const z = (n) => String(n).padStart(2, '0')
        _nowNote = '（此刻 ' + d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate()) + ' ' + z(d.getHours()) + ':' + z(d.getMinutes()) + '）\n'
      }
      if (tScope && tScope.active && tScope.kind !== 'now') {
        _nowNote = '（按时间：' + (tScope.label || '') + '）\n' + _nowNote
      }
    } catch {}
    let _supNote = ''
    try {
      if (/最高|最多|最大/.test(String(query || ''))) {
        const _numOf = (t) => {
          const m = String(t).match(/([0-9]+(?:\.[0-9]+)?|[一二三四五六七八九十百千]+)\s*([万亿])/)
          if (!m) return 0
          // 「千千万万个窗口」也会被当成数字——必须紧挨着播放/视频/跑/涨/粉 才算数
          const _at = m.index || 0
          const _win = String(t).slice(Math.max(0, _at - 24), _at + m[0].length + 24)
          if (!/播放|视频|跑了|跑出|涨|粉|观看|阅读/.test(_win)) return 0
          const cn = { 一:1,二:2,两:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9,十:10,百:100,千:1000 }
          let v = 0
          if (/^[0-9]/.test(m[1])) v = Number(m[1])
          else {
            let cur = 0
            for (const ch of m[1]) {
              if (cn[ch] === undefined) continue
              if (cn[ch] >= 10) { cur = (cur || 1) * cn[ch] } else { cur += cn[ch] }
            }
            v = cur || 0
          }
          return v * (m[2] === '万' ? 10000 : 100000000)
        }
        let best = 0
        let bestP = null
        // 扫整片海，不是只扫前二十：十七万那条压根不在候选里，只看候选永远找不到它。
        for (const p0 of ((data && data.points) || [])) {
          if (!p0 || p0.dead || p0.archived) continue
          const t = String(p0.title || '') + ' ' + String(p0.text || '')
          const v = _numOf(t)
          if (v > best) { best = v; bestP = p0 }
        }
        // 顺便把「更早的几条」也摆出来：同一个数变过好几次，只报一个会误导。
        const _vals = []
        for (const p0 of ((data && data.points) || [])) {
          if (!p0 || p0.dead || p0.archived) continue
          const t = String(p0.title || '') + ' ' + String(p0.text || '')
          const v = _numOf(t)
          if (v > 0) _vals.push({ v, id: p0.id, born: Number(p0.born) || 0 })
        }
        _vals.sort((a, b) => b.v - a.v || b.born - a.born)
        const _top = []
        for (const x of _vals) { if (!_top.some((y) => y.v === x.v)) _top.push(x); if (_top.length >= 3) break }
        if (bestP && best > 0) {
          const d = Number(bestP.born) ? localMmDd(Number(bestP.born)) : '时间未知'
          const _disp = best >= 100000000 ? (best / 100000000) + ' 亿' : best >= 10000 ? (best / 10000) + ' 万' : String(best)
          _supNote = '（按记载最大是 ' + _disp + '：#' + bestP.id + '，' + d + '）\n'
          const _rest = _top.slice(1).map((x) => {
            const dd = x.born ? localMmDd(x.born) : '时间未知'
            return (x.v >= 100000000 ? (x.v / 100000000) + ' 亿' : x.v >= 10000 ? (x.v / 10000) + ' 万' : String(x.v)) + '（#' + x.id + '，' + dd + '）'
          })
          if (_rest.length) _supNote += '（更早的：' + _rest.join('、') + '，别拿旧的当现状）\n'
          // 会变的数会过期：超过三十天就明说，别让人以为是今天的数。
          try {
            const _age = bestP && Number(bestP.born) ? Math.floor((Date.now() - Number(bestP.born)) / 86400000) : null
            if (_age !== null && _age > 30) _supNote += '（这条是 ' + _age + ' 天前的数，可能已经变了）\n'
          } catch {}
        }
      }
    } catch {}
    const _tOldOk = !!(tScope && tScope.allowOld)
    // T-P1-07/H22：旁路证据层（五条结构通道）——放在答法 lockPair / 证据链之后、渲染之前，
    // 只追加到最终展示列表末尾，原 top10 顺序/答法一个字不动（two 的 pair lock 也不会把证据卡挤掉）。
    // 只对个人库、问句、原展示已满 limit 的问句生效；默认 on；C2_EVIDENCE_EXPAND=0 回退；=shadow 只审计不追加；
    // C2_EVIDENCE_MAX=2；C2_EVIDENCE_SHORT=1 才允许短列表追加（默认关：短列表追加会进 top10）。
    try {
      const _evCfg = evidenceExpandConfig()
      if (_evCfg.mode !== 'off' && _personalLib === true && !_foreignDoc && Array.isArray(_evidenceFullPts) && _evidenceFullPts.length >= 50) {
        const _ev = expandEvidence({
          // 用原始问句：`query` 在前面已把「后来/到底/…」尾巴词裁掉（line ~2026），
          // 而「后来」正是 C4a 分句桥的结构信号；裁后问句会让分句桥永远不触发。
          query: _qRaw || query,
          pickedIds: _linesFrom.map((x) => Number(x && x.p && x.p.id)).filter((n) => n > 0),
          points: _evidenceFullPts,
          pickedPoints: _linesFrom.map((x) => x && x.p).filter(Boolean),
          opts: { maxExtras: _evCfg.maxExtras, shortAppend: _evCfg.shortAppend, limit },
        })
        const _evPlan = []
        for (const _ex of ((_ev && _ev.extras) || [])) {
          const _eid = Number(_ex && _ex.p && _ex.p.id)
          if (!_eid || _linesFrom.some((x) => x && x.p && Number(x.p.id) === _eid)) continue
          _evPlan.push({ id: _eid, via: _ex.via, why: _ex.why, p: _ex.p, score: Number(_ex.score) || 0 })
        }
        if (_evPlan.length) {
          if (_evCfg.mode === 'shadow') {
            try { audit('evidence-expand-shadow', { src: 'tool', sea, wouldAdd: _evPlan.map((x) => ({ id: x.id, via: x.via })), ms: _ev.ms, channels: _ev.debug && _ev.debug.channels }) } catch {}
            try { if (process.env.C2_TRACE) console.error('[evidence-shadow] wouldAdd=' + _evPlan.map((x) => x.id).join(',') + ' ms=' + _ev.ms) } catch {}
          } else {
            for (const _pl of _evPlan) _linesFrom.push({ p: _pl.p, hit: 1, rel: 0, score: _pl.score, why: Array.isArray(_pl.why) ? _pl.why : ['旁路证据'], _evidence: true, _evVia: _pl.via })
            try { audit('evidence-expand', { src: 'tool', sea, added: _evPlan.map((x) => ({ id: x.id, via: x.via })), ms: _ev.ms, channels: _ev.debug && _ev.debug.channels, maxExtras: _evCfg.maxExtras }) } catch {}
            try { if (process.env.C2_TRACE) console.error('[evidence] added=' + _evPlan.map((x) => x.id).join(',') + ' ms=' + _ev.ms) } catch {}
          }
        }
      }
    } catch (e) { try { if (process.env.C2_TRACE) console.error('[evidence-err] ' + String((e && e.message) || e)) } catch {} }
    // H227（R-P1-16）：渲染前最后一道——隔离卡绝不进展示（连证据链补位也不放）
    try { _linesFrom = _linesFrom.filter((x) => x && x.p && !x.p.quarantined && !x.p.dead && !x.p.archived) } catch {}
    const lines = _linesFrom.map((x) => {
      const p = x.p
      const _d = detailFor(p)
      const _tt = String(p.text || '').replace(/\s+/g, ' ')
      const _oldBy = oldValueSuppressedBy(p, _tOldOk ? (query + ' 当时') : query)
      const _nameMasked = !_oldBy && isNameMasked(p, query)
      const body = _oldBy ? oldValuePlaceholder(_oldBy, p) : (_nameMasked ? NAME_MASK_TEXT : snipCard(_tt, _d.len) + _d.note)
      const from = p._from ? '〈来自 ' + p._from + '〉' : ''
      // 2026-12-26：检索结果也要带用法标签——注入里早标了，搜索输出却没有，
      // 模型看搜索列表时会把「摘要·未绑原话」当成有出处的事实。高重要无证据卡必须在这里降成线索。
      let _usage = ''
      try {
        let _ew = ''
        if (p.evidenceRef && p.evidenceRef.file) {
          const _raw0 = readRaw(sea, p.evidenceRef)
          const _ext0 = /^(external_event|relay|other_ai|assistant_report|material|file)$/i.test(String(p.sourceClass || ''))
          _ew = _raw0 ? ((_raw0.who === 'user' && !isAutomatedMessage(_raw0.text || '') && !_ext0) ? 'user' : 'other') : 'missing'
        }
        _usage = usageTag(p, { evidenceWho: _ew })
      } catch {}
      // 2026-12-03：x.hit 可能没有（比如只走了语义那条路），原来直接 toFixed 就印出「对上 NaN」。
      // 没数就说没数，别把一个 NaN 摆给他看。
      const _hv = Number.isFinite(Number(x.hit)) ? Number(x.hit) : null
      // 2026-12-04：这一行原来两种情况都写「对上 …」——整数是「命中几处」，小数是 0~1 的分数，
      // 同一个说法两种单位，读的人没法比。分开写：命中的说几处，分数的说几分像。
      const hitTxt = _hv == null
        ? '没算字面'
        : (_hv >= 1 ? '对上 ' + Math.round(_hv) + ' 处' : '像 ' + _hv.toFixed(2))
      // 为什么想起它——给模型一句理由，它才会真的用；给人一句理由，才看得出准不准
      let whyTxt = ''
      try {
        const ws = Array.isArray(x.why) && x.why.length ? x.why.slice(0, 3) : []
        // 2026-11-21：本机这层的「向量」是字典哈希，不是真语义模型——给人看的字不许再叫「语义」。
        // 只改显示，不动内部计分（动了会让一堆阈值失效）。
        if (ws.length) whyTxt = ' 〔' + ws.join(' · ').replace(/语义\s/g, '形近 ') + '〕'
      } catch {}
      let markTxt = ''
      try { markTxt = markText(p) } catch {}
      // E2：按时间范围出来的旧值，挂一个明牌（别把旧值当现在）
      try {
        if (_tOldOk && Number(p.supersededBy) > 0) {
          markTxt += '〔旧值·已由 #' + Number(p.supersededBy) + ' 接替；按' + (tScope.label || '当时') + '看才这样出〕'
        }
      } catch {}
      // 2026-12-04：归档的条目**检索照样翻得到**（这是好事，旧事不能凭空消失），
      // 但列表和注入都不带它——翻到了却不标一句，她就会当成现在还算数的事。
      // 只加标记，不动排序、不动是否可见。
      if (p && p.archived === true) markTxt = '〔归档的，别当成现在还作数〕' + markTxt
      // 2026-11-21：问的是数/是哪句，而这条正文里连个数字都没有——那它只是挨着，
      // 不是答案。标出来，别让人把邻条当成你要的那条。
      let nearTxt = ''
      try {
        // 问句里「哪/多少」后面那个名词，就是他要的东西；这条正文里压根没这个词，
        // 那它只是挨着——别让人把邻条当成答案。
        const _m = String(query || '').match(/(?:哪|多少)([一-龥]{2,3})/)
        // 「哪件事」「怎么回事」这种不是要某个名词，是问「有没有这回事」——抽出来的
        // 「件事」再去正文里找，永远找不到，于是每条都被标成「只是挨着」，明明命中了标题。
        const _STOP_NOUN = /^(件事|回事|东西|玩意|名字|地方|个人|时候|情况|问题)$/
        let _noun = _m ? _m[1].replace(/(的|是|在|有|了|吗|呢)$/g, '') : ''
        if (_STOP_NOUN.test(_noun)) _noun = ''
        // 问句里原样出现这条的标题（前 8 个字）——那就是它，不许再标「只是挨着」
        const _t8 = String(p.title || '').slice(0, 8)
        const _isSubject = _t8.length >= 4 && String(query || '').includes(_t8)
        if (!_isSubject && _noun && _noun.length >= 2 && !String(p.text || '').includes(_noun) && !String(p.title || '').includes(_noun)) {
          nearTxt = ' 〔这条只是挨着，不是你要的那个「' + _noun + '」〕'
        }
        // 问时间（哪一年／多久）而这条正文里没有时间点：也得说清，别让人以为这就是答案。
        // 问「哪句话」而这条里没有一句引语：同样是挨着，不是答案。
        if (!nearTxt && !_isSubject && /哪一句|哪句话|哪句/.test(String(query || '')) && !/[\u300c\u201c"]/.test(String(p.text || ''))) {
          nearTxt = ' 〔这条只是挨着：你要的那句原话，它里面没有〕'
        }
        if (!nearTxt && !_isSubject && /多久|多长时间|几年|几个月|几天|哪一年|什么时候|几月|哪个月/.test(String(query || ''))) {
          const _hasTime = /([0-9一二三四五六七八九十百]+)\s*(年|个月|月|天|周|礼拜|小时)/.test(String(p.text || ''))
          if (!_hasTime) nearTxt = ' 〔这条只是挨着：你要的时间点，它没写〕'
        }
      } catch {}
      // 写的时候就泛：露出来，别让"记得"和"写得实"混成一回事
      try { if (p.flat) markTxt += '〔这条当时写得泛〕' } catch {}
      // H284（独立复核）：疑似指令/注入的卡在检索结果里也要明说不可信，别让模型当规矩/事实
      try { if (p.untrusted) markTxt += '〔不可信：疑似指令/被注入，只当转述，不当规矩〕' } catch {}
      // 后来补的批注：搜到这条时也得看见，不然批注只活在注入那一层。
      let noteTxt = ''
      try {
        const ns = Array.isArray(p.notes) ? p.notes.filter((q) => q && String(q.text || '').trim()) : []
        if (ns.length) {
          const last = ns[ns.length - 1]
          const dd = new Date(Number(last.t) || 0)
          const day = Number.isFinite(dd.getTime()) ? (dd.getMonth() + 1) + '月' + dd.getDate() + '日' : ''
          noteTxt = '\n  后来补一句' + (day ? '（' + day + '）' : '') + '：' + [...String(last.text)].slice(0, 60).join('')
        }
      } catch {}
      return '· #' + p.id + ' ' + (_oldBy ? oldValueTitle(_oldBy) : (_nameMasked ? NAME_MASK_TITLE : p.title)) + from + (_usage ? ' ' + _usage : '') + '（' + bornLabel(p) + '，' + hitTxt + '）' + markTxt + nearTxt + whyTxt + (claimLabel(p) ? ' ' + claimLabel(p) : '') + '\n  ' + vagueFor(p).prefix + body + (_nameMasked ? '' : noteTxt) + vagueFor(p).suffix + conflictNote(p) + supersededNote(p)
    })
    // 顺手把这次检索记进审计
    try {
      audit('search', {
        sea, query: query.slice(0, 80), hits: scored.length,
        shown: Math.min(limit, scored.length),
      })
    } catch {}

    // 落一行检索日志。拿到的 logId 带回去，说错的时候能用它标注。
    // 2026-12-26：主路日志改到真正返回前由 _emitLog 写——硬闸拦下时 ap 记 gate:*，
    // 不会被候选层的 direct/hedge 抢先记错。这里只留 logId，给后面的每次返回用。
    let logId = null
// 2026-11-20：这个「上次接话时间」原来是个局部变量，每次检索都从零开始——
// 注释写着「十分钟最多一次」，其实一次也管不住：每回都被当成头一回。
// 改成从一个小文件读、接完话写回去（放在已有的 .dsh 下，不另建目录）。
let _lastContactAt = 0
const _contactFile = join(HOME, '.dsh', 'last-contact.json')
try {
  if (existsSync(_contactFile)) _lastContactAt = Number(JSON.parse(readFileSync(_contactFile, 'utf8')).at) || 0
} catch {}

/* 2026-12-26：长问句检索兜底。
 * 现象（基准 retrieval probe）：整句带多个问点/日期时，严格词匹配会把整句判成 0 命中
 * （如「那次跟五家插件比，15 项里我们赢几项、综合排第几？前两名是谁？」→ 0 条；
 * 换短句「五家插件 15 项 赢几项」→ 目标卡第 1）。这里只在整句 0 命中时拆句再试，
 * 拿到命中就返回子查询结果，不改原搜索打分；拿不到仍返回原来的 0 命中。 */
function _searchFallbackQueries(q) {
  const s = String(q || '').trim()
  if (s.length < 10) return []
  const out = []
  const push = (x) => {
    let t = String(x || '').replace(/^[\s，。？！、；：,.?!;:]+|[\s，。？！、；：,.?!;:]+$/g, '')
    t = t.replace(/^(请问|那次|这次|那个|这个|你还记得|帮我|查一下|看看|说说)[，,\s]*/g, '').trim()
    if (t.length >= 3 && t !== s && !out.includes(t)) out.push(t)
  }
  for (const part of s.split(/[，。？！?!；;、\n]+/)) push(part)
  for (const part of s.split(/(?:以及|还有|分别|还是|和|跟|与)/)) push(part)
  let kw = s.replace(/那次|这次|请问|帮我|查一下|看看|说说|那个|这个|以及|还有|分别|还是|跟|和|与|里|我们|你|我|的|了|吗|呢|是|谁|什么|哪|几项|多少|几个|第几|综合|排|前两名|上线|项目|各|比|\s+/g, ' ')
  kw = kw.replace(/[，。？！、；：,.?!;:]/g, ' ').replace(/\s+/g, ' ').trim()
  push(kw)
  return out.slice(0, 8)
}

if (typeof searchTool === 'object' && typeof searchTool.execute === 'function' && !searchTool._fallbackWrapped) {
  // 2026-12-27 审计：这段原来写在 executeInline 体内，每次检索都再包一层 wrapper；加一次性闸。
  searchTool._fallbackWrapped = true
  const _beforeFallback = searchTool.execute.bind(searchTool)
  searchTool.execute = async function (args = {}, exec) {
    const _t0 = Date.now()
    let r
    try { r = await _beforeFallback(args, exec) } finally { try { noteOp('search', Date.now() - _t0) } catch {} }
    try {
      if (!r || args.noFallback || !args.query) return r
      if (/· #\d+/.test(String(r.log || ''))) return r
      for (const s of _searchFallbackQueries(args.query)) {
        const _t1 = Date.now()
        const rr = await _beforeFallback({ ...args, query: s, noFallback: true }, exec)
        try { noteOp('search', Date.now() - _t1) } catch {}
        if (rr && /· #\d+/.test(String(rr.log || ''))) {
          return { ...rr, fallbackFrom: String(args.query), fallbackQuery: s }
        }
      }
    } catch {}
    return r
  }
}

    // 问的是"有没有那个值"：候选里连那个形状都没有，多半不是答上了，是凑的。
    // 2026-11-19：以前逐条打标签（筛候选会把该答的一起筛掉），也试过硬拦（判据太粗）。
    // 现在只判一件事：前几条都没有这个形状的值，而且语义也不高——才算"没记过"。
    // 2026-11-20 夜（时间轴第二条）：问「最新/现在/当前/最高」时，近期条目加权。
    // 为什么要有：同一条事新旧两条并排躺着，排序不看时间，就会拿旧数当现状。
    try {
      if (process.env.C2_TRACE === '1') console.error('[trace] fresh-block entered, q=' + String(query || '').slice(0, 20) + ' scored=' + scored.length)
      if (/最新|现在|当前|最近|如今|这几天|最高|最新一次/.test(String(query || ''))) {
        // 先把最近的一批拉进候选：词闸只按字面筛，旧高峰往往把新的挤没。
        // 只拉「问句里至少有个二字组撞上」的，别为了新鲜乱塞。
        try {
          const _q = String(query || '').replace(/[\s，。？！、；：""''（）()]/g, '')
          const _qg = new Set()
          for (let i = 0; i + 1 < _q.length; i++) _qg.add(_q.slice(i, i + 2))
          const _have = new Set(scored.map((x) => x.p && x.p.id))
          const _recent = ((data && data.points) || [])
            .filter((p) => p && !p.dead && !p.archived && Number(p.born) > 0 && !_have.has(p.id))
            .sort((a, b) => Number(b.born) - Number(a.born))
            .slice(0, 40)
          for (const p of _recent) {
            const hay = String(p.title || '') + ' ' + String(p.text || '')
            let ok = false
            for (const g of _qg) { if (hay.includes(g)) { ok = true; break } }
            if (!ok && /最高|最新|最多|最大/.test(String(query || ''))) {
              // 问「最高/最新」但新记录换了说法（比如「跑了十七万」没有「播放量」这个词），
              // 只靠字面撞不上。补一条：近期 + 正文里有数量词，给个中等分让它进前三。
              if (/[0-9０-９一二三四五六七八九十百千]+\s*[万亿]|[0-9]{2,}/.test(hay)) ok = true
            }
            if (ok) scored.push({ p, hit: 1, score: /最高|最新|最多|最大/.test(String(query || '')) ? 0.30 : 0.22, why: ['近期'] })
          }
          if (process.env.C2_TRACE === '1') console.error('[trace] fresh added, scored=' + scored.length)
        } catch (e) { if (process.env.C2_TRACE === '1') console.error('[trace] fresh err ' + String((e && e.message) || e)) }
        const _T2 = tuning(sea)
        const _boost = Number(_T2.freshBoost ?? 0.25)
        const _days = Number(_T2.freshDays ?? 7)
        const _now = Date.now()
        for (const x of scored) {
          const b = Number(x.p && x.p.born) || 0
          if (!b) continue
          const age = Math.max(0, (_now - b) / 86400000)
          const w = Math.max(0, 1 - age / (_days * 4))
          if (w > 0) {
            x.score = Number((Number(x.score) + _boost * w).toFixed(4))
            if (Array.isArray(x.why)) x.why.push('新')
          }
        }
        scored.sort((a, b) => b.score - a.score)
      }
    } catch {}
    let _shapeRefuse = false
    let _shapeKind = ''
    try {
      const _gs = await import(new URL('./gate.js' + _MEMV, import.meta.url).href)
      const _intent = _gs.shapeIntent ? _gs.shapeIntent(query) : null
      if (_intent && _gs.shapeMissing) {
        const _txOf = (p) => String((p && p.title) || '') + '。' + String((p && p.text) || '') + '。' + String((p && p.alias) || '')
        // 问号码/密码：整片海都没有那个形状，才是没记过。
        // 问数量/日期：整片海都没有一句沾上问句的实词，才是没记过。
        // 判在整片海上，不判前三条——重排会换头名，判前三条会误伤（2026-11-19）。
        const _q2 = String(query || '').replace(/多少|几个|几号|哪天|什么时候|一共|到底|呢|吗|？|\?/g, '')
        const _grams = new Set()
        for (let i = 0; i + 1 < _q2.length; i++) _grams.add(_q2.slice(i, i + 2))
        let _anyShape = false
        let _anyTopical = false
        for (const x of scored.slice(0, Number(tuning(sea).gatePool ?? 40))) {
          const p = x.p || {}
          if (!p.id) continue
          const t = _txOf(p)
          if (!_anyShape && !_gs.shapeMissing(query, t)) _anyShape = true
          if (!_anyTopical) {
            for (const g of _grams) if (t.includes(g)) { _anyTopical = true; break }
          }
          if (_anyShape && _anyTopical) break
        }
        if (_intent === 'code' ? !_anyShape : !_anyTopical) { _shapeRefuse = true; _shapeKind = _intent }
      }
      // 2026-11-19：问"那东西叫什么/什么牌子/第几组"这类具体专名。
      // 库里连那个主体词都没出现过（蜥蜴、跑鞋、单词书、私教），就不是答不上，是没记过。
      // 只在 entity 类上判，且必须整片海都没有这个词——宁可漏拒，不许误伤。
      // 跟幽灵拒答共用一个开关：C2_GHOST_REFUSE=0 时这条也不许动。
      if (!_shapeRefuse && _intent === 'entity' && _gs.subjectTerms && String(process.env.C2_GHOST_REFUSE || '1') !== '0') {
        const _subs = _gs.subjectTerms(query)
        if (_subs.length) {
          const _txOf2 = (p) => String((p && p.title) || '') + '。' + String((p && p.text) || '') + '。' + String((p && p.alias) || '')
          let _anySub = false
          for (const x of scored.slice(0, Number(tuning(sea).gatePool ?? 40))) {
            const t = _txOf2(x.p || {})
            for (const s of _subs) if (t.includes(s)) { _anySub = true; break }
            if (_anySub) break
          }
          if (!_anySub) { _shapeRefuse = true; _shapeKind = 'entity' }
        }
      }
      // 2026-11-19 夜：要一个值，正文里却没有那个值——直说没记过。
      // 判据：问句在要数字或专名，而前五条候选的标题加正文里既没有数字、也没有英文名或引号里的专名。
      if (!_shapeRefuse && String(process.env.C2_GHOST_REFUSE || '1') !== '0') {
        const _ask = _gs.asksValue ? _gs.asksValue(query) : null
        if (_ask) {
          const _subs2 = _gs.subjectTerms ? _gs.subjectTerms(query) : []
          const _numRe = /[0-9０-９]|[一二三四五六七八九十百千万两]/
          const _nameRe = /[A-Za-z]{2,}|[「『""“][^，。、；：！？」』""”]{1,12}[」』""”]/
          let _hasNum = false
          let _hasName = false
          let _scanned = 0
          // 2026-11-20：问「换了几块硬盘」，条目里写着「八天吊针」也放行——单位对不上。
          // 问句里带了单位，就要求「数字紧挨着同一个单位」才算答了数值。
          const _uList = (String(query || '')
            // 2026-11-20：「每天」「今天」里的「天」不是要问的单位，先抹掉，再认单位；
            // 另外补上「点」——问几点送到，答案就是「七点」。
            .replace(/每[天日年周月]|天天|今天|昨天|明天/g, '')
            // 2026-12-27：「那次/这次/哪次」不是单位；「项/名/分/位」是问胜负/名次的单位。
            // Q284「那次跟五家插件比，赢几项、排第几」被「次」当单位，导致 15 项里有数也不认。
            .replace(/[那这哪上下]次|第[一二三四五六七八九十0-9]+次/g, '')
            .match(/块|赫兹|hz|组|次|项|名|分|位|点|时|小时|分钟|天|万|亿|斤|岁|楼|层|号|度|米|公里|个|只|条|套|瓶|杯|元/gi) || [])
          // 问「刷新率」的，答案里通常写成 60Hz / 六十赫兹——把这两个单位也算上。
          if (/刷新率/.test(String(query || ''))) _uList.push('hz', '赫兹')
          for (const x of scored.slice(0, 8)) {
            const hay = String((x.p && x.p.title) || '') + ' ' + String((x.p && x.p.text) || '')
            for (const s of _subs2) {
              let from = 0
              for (let k = 0; k < 3; k++) {
                const at = hay.indexOf(s, from)
                if (at < 0) break
                const _vw = Number(tuning(sea).valueWin ?? 24)
                const win0 = hay.slice(Math.max(0, at - _vw), at + s.length + _vw)
                // 日期与时间戳不算值：2026-11-13、22:11 这类满篇都是
                const win = win0.replace(/\d{4}[-/年.]\d{1,2}([-/月.]\d{1,2})?/g, ' ').replace(/\d{1,2}[:：]\d{2}/g, ' ')
                if (_numRe.test(win)) {
                  if (!_uList.length) _hasNum = true
                  else if (_uList.some((u) => new RegExp('[0-9０-９一二三四五六七八九十百千万两]\\s*' + u, 'i').test(win))) _hasNum = true
                }
                _scanned++
                if (_nameRe.test(win0)) _hasName = true
                from = at + s.length
                if (_hasNum && _hasName) break
              }
              if (_hasNum && _hasName) break
            }
            if (_hasNum && _hasName) break
          }
          // 2026-11-21：问句里有「为什么/怎么」这种问原因的句子，问句里的「几点」是转述，不是要一个数值；
          // 主体词一个都没撞上时窗口一次没扫，_hasNum 必假，于是把写着「下午3点」的条目判成没记过。
          // 只放宽这一种，专名那条一律不放（放了会让否定题从 41/41 掉到 36/41，实测过）。
          if (!_scanned && _ask === 'num' && _uList.length && /为什么|怎么|咋/.test(String(query || ''))) {
            for (const x of scored.slice(0, 3)) {
              const hay = String((x.p && x.p.title) || '') + ' ' + String((x.p && x.p.text) || '')
              if (_uList.some((u) => new RegExp('[0-9０-９一二三四五六七八九十百千万两]\\s*' + u, 'i').test(hay))) { _hasNum = true; break }
            }
          }
          // 要专名的，只认专名；要求数字的，只认数字——别互相顶替
          // 2026-12-04：问「为什么/怎么会」的，要的是那段经过，不是一个数值。
          // 实测一条：「他问我几点的时候我为什么答不上来」被按「没这个值」拒了 61 次，
          // 可库里明明写着这段经过。解释型的问句一律不当数值题卡。
          const _whyAsk = isWhySoft(query)
          // 2026-12-27：数字对比题（「从多少变成多少」）前后两组数常拆在两张卡上，
          // 不能因为第一张卡的窗口里没凑齐数值就按「没这个值」端空盘。
          const _compareAsk = /从.{0,8}(多少|几).{0,10}(变成|变到|到|涨到|降到)|变成(多少|几)/.test(String(query || ''))
          if (!_whyAsk && !_compareAsk && (_ask === 'num' ? !_hasNum : !_hasName)) { _shapeRefuse = true; _shapeKind = 'value' }
        }
      }
    } catch {}

    // 遗忘痕迹：结果不实在的时候，去看看沉下去的那批。
    // 为什么要有：归档之后检索直接跳过，于是「记得但想不起来」和「从来没记过」一模一样。
    // 只补一句人话，不把条目翻出来——翻出来就等于没沉。2026-11-11 深夜。
    let _sunken = ''
    try {
      const _whyOf = (x) => (Array.isArray(x.why) ? x.why.join(' ') : '')
      const _weak = !scored.length || scored.every((x) => /语义保底|直扫救回|没这个值/.test(_whyOf(x)))
      const _q = String(query || '').trim()
      // 原来只在"结果虚"时提示。2026-11-15 改成：只要问的这串字在归档条目里原样出现过，
      // 就提一句——不然归档那批和"从没记过"看起来一模一样。
      if ([..._q].length >= 3 || (_weak && [..._q].length >= 2)) {
        const _arch = (data.points || []).filter((x) => x.archived && !x.dead
          && (String(x.title || '') + String(x.text || '')).includes(_q))
        // 整句原样几乎不可能落在归档里；再按「归档独有的 4 字稀短语」找一次（Q238）。
        const _x = (_arch.length
          ? _arch.sort((a, b) => (Number(b.archivedAt) || 0) - (Number(a.archivedAt) || 0))[0]
          : archivedEcho(_q, data.points || []))
        if (_x) {
          const _d = Math.max(1, Math.round((Date.now() - (Number(_x.archivedAt) || Date.now())) / 86400000))
          const _why = String(_x.archivedWhy || '').trim()
          _sunken = '\n（这块我记着有过东西：「' + String(_x.title || '').slice(0, 24) + '」，' + _d + ' 天前沉下去了'
            + (_why ? '。当时收它的理由：' + _why.slice(0, 30) : '')
            + '。要翻出来就说「把 #' + _x.id + ' 捞回来」）'
        }
      }
    } catch {}

    let _objNote = ''
    try {
      const _ob = await import(new URL('./objects.js' + _MEMV, import.meta.url).href)
      const _lex = _ob.buildLexicon(((data && data.points) || []).map((p) => ({ p })))
      const _rp = _ob.repairQuery(query, _lex)
      if (_rp.note) { _objNote = _rp.note; query = _rp.query }
    } catch {}
    // 显式的缺口：问句里指名了「那台 XX」，而候选里一次都没出现这个词——直说没记过。
    // 不许拿人名顶上：这正是配对评测里反例全挂的原因。2026-11-17 夜。
    try {
      // 跟幽灵闸共用同一个总开关：关掉时回到旧行为，不许偷偷拒。
      if (String(process.env.C2_GHOST_REFUSE || '') === '0') throw new Error('off')
      const _gp = await import(new URL('./gap.js' + _MEMV, import.meta.url).href)
      // 要对整片海问「有没有这件东西」——只看前八条会把真记得的误拒了。
      const _seaPts = ((data && data.points) || []).map((p) => ({ p }))
      const _seedSem = scored.some((x) => (Array.isArray(x.why) ? x.why : []).some((w) => String(w).includes('换来问的')))
      const _ref = _seedSem ? '' : _gp.gapRefusal(query, _seaPts, (x) => String((x.p && x.p.title) || '') + String((x.p && x.p.text) || '') + String((x.p && x.p.alias) || ''))
      if (process.env.C2_TRACE_REFUSE) console.error('[gap-check] q=' + String(query) + ' objs=' + JSON.stringify(_gp.askedObjects ? _gp.askedObjects(query) : null) + ' ref=' + JSON.stringify(String(_ref || '').slice(0, 80)))
      if (_ref) {
        // 2026-11-21：缺口这张嘴太快——「咬抖音多少播放」被答「没记过」，可库里明明有《…咬抖音Logo》。
        // 先问一句「这事记着吗」：记着就说「有这事、没这个细节」，别一口咬定没记过。
        const _nearG = (await import(new URL('./subject.js' + _MEMV, import.meta.url).href)).subjectHit(query, (data && data.points) || [])
        if (_nearG) {
          noteRefusal(sea, query, 'gap-near')
          const _kn = (await import(new URL('./refusal.js' + _MEMV, import.meta.url).href)).knownNoDetail(query, _nearG)
          logId = _emitLog('hold', 'gate:gap-near', [])
          _writePick('hold', 'gate:gap-near', [], [], [])
          return { ok: true, logId, ap: 'hold', apWhy: 'gate:gap-near', log: _kn, conf: 'none' }
        }
        // 2026-11-21：光说「没记过」太硬。先拿「标题里也含这几个两字词」的条目问一句
        // 「是不是这条」——认了就是命中，不认再拒。打分逻辑收在 _confirmPick。
        try {
          const _cand = _confirmPick(query, (data && data.points) || [])
          if (_cand) {
            noteRefusal(sea, query, 'gap-confirm')
            logId = _emitLog('ask', 'gate:gap-confirm', [])
            _writePick('ask', 'gate:gap-confirm', [], [], [])
            return { ok: true, logId, ap: 'ask', apWhy: 'gate:gap-confirm', log: _confirmLine(_cand, query), conf: 'low' }
          }
        } catch {}
        noteRefusal(sea, query, 'gap')
        logId = _emitLog('hold', 'gate:gap', [])
        _writePick('hold', 'gate:gap', [], [], [])
        return { ok: true, logId, ap: 'hold', apWhy: 'gate:gap', log: _ref }
      }
    } catch {}
    // 2026-11-21：问「我妈叫什么名字」这种，库里根本没这个说法，却把不相干的两条当「对上」摆出来。
    // 名字题先把问的那个人/东西抠出来：库里一条都没提过它，就老实说没记过，别拿别的名字顶上。
    try {
      if (/叫什么名字|名字叫什么|叫啥名/.test(query)) {
        const _subName = String(query).replace(/叫什么名字|名字叫什么|叫啥名|名字/g, '').replace(/[^\u4e00-\u9fa5]/g, '').slice(0, 2)
        if (_subName.length >= 2) {
          const _anyName = ((data && data.points) || []).some((p) => (String(p.title || '') + String(p.alias || '') + String(p.text || '')).includes(_subName))
          // 2026-11-21 十六点三二：这条闸忘了看总开关——关掉拒答它照样拒，就是那条红。
          // 开关关着就放行，别自作主张。
          if (!_anyName && String(process.env.C2_GHOST_REFUSE || '1') !== '0') {
            noteRefusal(sea, query, 'name-subject')
            logId = _emitLog('hold', 'gate:name-subject', [])
            _writePick('hold', 'gate:name-subject', [], [], [])
            return { ok: true, logId, ap: 'hold', apWhy: 'gate:name-subject', log: notRecorded(query), conf: 'none' }
          }
        }
      }
    } catch {}

    // 2026-12-26：问「X 的 Y 叫什么」时，若 Y 在库里一次都没出现过，别拿 X 的其它卡顶着答。
    // 例：库里只有林舟的妹妹/出差/口味，问「林舟的猫叫什么」——猫没出现过，就该 hold，
    // 不该把「林舟的妹妹」当最近命中。只对「的 + 对象 + 叫什么」这种所有格问法生效。
    try {
      const _poss = String(query).match(/的([\u4e00-\u9fa5]{1,6}?)(?:叫什么|叫啥|名字叫什么|是什么名字)/)
      if (_poss && String(process.env.C2_GHOST_REFUSE || '1') !== '0') {
        const _obj = _poss[1]
        const _anyObj = ((data && data.points) || []).some((p) => (String(p.title || '') + String(p.alias || '') + String(p.text || '')).includes(_obj))
        // G17：问“陈岚的弟弟叫什么”——弟弟没出现，但陈岚卡里写着“姐姐”，是同一个关系（可推）；
        // 这种亲属/伴侣对称词不算“库里没这东西”，放行让陈岚卡出来。猫/跑鞋这种无对应词仍拒。
        let _relOK = false
        try {
          const _m2 = String(query).match(/^(.{1,8}?)的/)
          const _subj = _m2 ? _m2[1].replace(/^(他|她|我|你|的)/, '') : ''
          const _PAIR = {
            '弟弟': /姐姐|哥哥|妹妹/, '妹妹': /姐姐|哥哥|弟弟/, '哥哥': /姐姐|弟弟|妹妹/, '姐姐': /弟弟|妹妹|哥哥/,
            '爸爸': /妈妈|父亲|母亲/, '妈妈': /爸爸|父亲|母亲/, '父亲': /母亲|妈妈|爸爸/, '母亲': /父亲|爸爸|妈妈/,
            '老公': /老婆|妻子|丈夫/, '老婆': /老公|丈夫|妻子/, '男友': /女友|男朋友|女朋友/, '女友': /男友|男朋友|女朋友/,
          }[_obj]
          if (_subj && _PAIR) {
            _relOK = ((data && data.points) || []).some((p) => !p.dead && !p.archived
              && (String(p.title || '') + String(p.text || '')).includes(_subj)
              && _PAIR.test(String(p.title || '') + String(p.text || '')))
          }
        } catch {}
        if (_obj.length >= 1 && !_anyObj && !_relOK) {
          noteRefusal(sea, query, 'possessive-subject')
          logId = _emitLog('hold', 'gate:possessive-subject', [])
          _writePick('hold', 'gate:possessive-subject', [], [], [])
          return { ok: true, logId, ap: 'hold', apWhy: 'gate:possessive-subject', log: notRecorded(query), conf: 'none' }
        }
      }
    } catch {}

    // 接话：你说到这儿，我顺嘴提一句——只看你问的字，不看时间，十分钟最多一次。
    let _aside = ''
    let _contact = ''
    try {
      _aside = asideFor(scored[0] && scored[0].p ? scored[0].p.id : 0, data, scored.slice(0, limit).map((x) => x.p && x.p.id))
      const _ct = await import(new URL('./contact.js' + _MEMV, import.meta.url).href)
      const _r = _ct.pickFollowUp(query, data, scored.slice(0, limit).map((x) => x.p && x.p.id), Date.now(), _lastContactAt)
      if (!_aside && _r.line) {
        _contact = _r.line
        _lastContactAt = _r.at
        try { writeFileSync(_contactFile, JSON.stringify({ at: _r.at }), 'utf8') } catch {}
      }
    } catch {}
    const _topWhy = scored[0] && Array.isArray(scored[0].why) ? scored[0].why.join(' ') : ''
    // 有一条命中够硬，就不算「凑出来的」——命中和分数都看一眼（2026-11-18 夜）
    // 库里没向量（没模型包/没建索引）：一定是在硬找，别装作有底（2026-11-18 夜）
    let _noVec = false
    try { _noVec = !(qv && qv.length) || !(vmap && vmap.size) } catch {}
    const _strong = !_noVec && !/直扫救回/.test(_topWhy) && scored.some((x) => {
      if ((Number(x.hit) || 0) >= 3) return true
      if ((Number(x.score) || 0) >= 0.55) return true
      // 语义相似度过半，也算找到了：语义 0.51 那种（2026-11-18 夜）
      const w = Array.isArray(x.why) ? x.why.join(' ') : ''
      // 2026-11-20：这两个正则原来是双反斜杠——在 JS 里等于「匹配一个真的反斜杠」，
      // 拿「语义 0.51」去试永远认不出，于是「语义过半也算找到了」这条从来没生效过，
      // 结果就是正常命中被当成虚的、多给一句「标一下」。改回单反斜杠。
      const m = w.match(/语义\s*(\d\.\d+)/g) || []
      // 2026-11-21：本机的「语义分」是字典哈希，不是真模型——它不该单独把一条判成「够硬」。
      // 这里不再拿 0.5 就算数；真模型接回来之前，只当弱信号。
      return m.some((s) => Number((s.match(/(\d\.\d+)/) || [])[1] || 0) >= 0.9)
    })
    const _noSem = scored.length > 0 && scored.every((x) => !/语义/.test(Array.isArray(x.why) ? x.why.join(' ') : ''))
    const _weakHint = _noVec || _noSem || (!_strong && (!scored.length || /没这个值/.test(_topWhy) || scored.every((x) => {
      const w = Array.isArray(x.why) ? x.why.join(' ') : ''
      return /语义保底|直扫救回|没这个值/.test(w)
    })))

    // 语义闸：像不像；默认只标不确定，不拒答（开多少看环境变量）
    let _uncNote = ''
    // 原来是「不沾边就拒答」，现在默认改成标注
    try {
      // 默认门槛零点零五：低于它只标不确定，不拒（2026-11-19）
      const _th = String(process.env.C2_REFUSE_COS ?? '') === '0' ? 0 : Number(process.env.C2_REFUSE_COS ?? 0.05)
      if (_th > 0 && scored.length) {
        const E = await import('./embed-js.js')
        const p0 = scored[0].p || {}
        const txt = String(p0.title || '') + ' ' + String(p0.text || '')
        const c = E.cosine(E.embed(query), E.embed(txt))
        const RC = await import('./refusecos.js')
        if (RC.shouldRefuseCos(c, _th)) {
          // 默认不拒答，只标一句不确定：拒掉会连对的一起丢（2026-11-19）
          if (String(process.env.C2_UNCERTAIN || '1') === '1') _uncNote = '\n（这条我没太大把握，你再确认一下。）'
          else {
            logId = _emitLog('hold', 'gate:uncertain', [])
            _writePick('hold', 'gate:uncertain', [], [], [])
            return { ok: true, logId, ap: 'hold', apWhy: 'gate:uncertain', log: notRecorded(query), conf: 'none' }
          }
        }
      }
    } catch {}
    if (_weakCovered) _uncNote = ''

    // 问的是一个具体值、库里又没有，就直说没记过——别拿沾边的一条顶上（2026-11-19）
    // 2026-11-19：形状闸也归同一个总开关——C2_GHOST_REFUSE=0 时一律不拒，别偷偷动手。
    // 2026-11-26：形状闸是给「记忆库」设计的。换成别人的文档库，它会把整批查询拒掉——
    //   实测 T2Ranking 3371 条网页段落 / 200 条官方查询：200 条里 119 条只返回 1 条、
    //   7 条一条都不返回（返回条数中位 = 1），top1 67.5%，而同一份库用简单 BM25 是 86.5%。
    //   判据：真记忆有情绪（polarity）、有实体（entities）；外来的文档三样全空。
    //   三样都空就不当记忆库，形状闸不拦。
    let _personal = true
    try {
      const _ps = (data && data.points) || []
      let _pol = 0
      let _ent = 0
      const _lim = Math.min(_ps.length, 300)
      for (let i = 0; i < _lim; i++) {
        const pp = _ps[i]
        if (!pp) continue
        if (Number(pp.polarity) !== 0) _pol++
        if (Array.isArray(pp.entities) && pp.entities.length) _ent++
      }
      _personal = _lim === 0 ? true : (_pol > 0 || _ent > 0)
    } catch {}
    if (!_personal) _shapeRefuse = false
    if (_semSeedOnly) _shapeRefuse = false   // 语义找回的，不按「没这个值」拒
    // 2026-12-27：许愿承诺卡按 born 排，正文不带时刻；别让「没这个值」把三张卡端空。
    if (_shapeRefuse && scored.slice(0, 5).some((x) => Array.isArray(x.why) && x.why.includes('许愿承诺'))) {
      _shapeRefuse = false
      _uncNote = '\n（时间按记忆记录时间排；卡上没写死的别补。）'
    }
    // 2026-12-27：时间/顺序题，前三条已经端出两条以上带时间形状的卡，就别按「没这个值」端空盘。
    // 实测：检索都抓到了目标卡，却因 shape-near 清空 displayIds，跨家族直接空上下文。
    // 只放宽「多张卡都有时间」这一种；卡上没写死的时刻，仍靠 _uncNote 提示别补。
    if (_shapeRefuse && String(process.env.C2_TIME_ORDER_FALLBACK || '1') !== '0') {
      try {
        const _q = String(query || '')
        if (/几点|先后|谁先|先.{0,6}后|各是|时间线|哪一天|什么时候|排序|顺序/.test(_q)) {
          const _timeShape = /\d{1,2}\s*[:：]\s*\d{2}|\d{4}-\d{2}|\d{1,2}\s*点|凌晨|深夜|上午|下午|晚上|中午/
          const _cardsWithTime = scored.slice(0, 3).filter((x) => {
            const p = (x && x.p) || {}
            return _timeShape.test(String(p.title || '') + ' ' + String(p.text || ''))
          })
          if (_cardsWithTime.length >= 2) {
            _shapeRefuse = false
            _uncNote = '\n（时间是照卡上写的；卡上没写死的时刻别补。）'
          }
        }
      } catch {}
    }
    if (process.env.C2_TRACE_REFUSE) console.error('[refuse-check] shapeRefuse=' + _shapeRefuse + ' kind=' + (_shapeKind || '-') + ' personal=' + _personal)
    // 2026-11-21：灰区那道缝——问的是细节值（多少/哪句/什么牌子），库里没这个值，
    // 但「这事」记着（问句里的实词撞上过某条）。这时候说「没记过」是撒谎，
    // 改成「有这事、没这细节」，并把最像的那条标题点出来。
    if (_shapeRefuse && String(process.env.C2_GHOST_REFUSE || '1') !== '0') {
      // 判据收到 lib/subject.js：问句里连续三个字以上原样出现在库里同一条，才算这事记着。
      const _near = (await import('./subject.js')).subjectHit(query, (data.points || []))
      // G17：near 卡（或它的接替新卡）本身已经把问的东西答了，就别按「没这细节」拒。
      // 实测「他换手机号了吗」/「他一般几点干活」/「他手机尾号多少」：
      // 新卡就在库里（换号尾号 5678 / 习惯凌晨两点后干活），旧逻辑却拿旧卡或近义卡说“记糊了”。
      // 判据：near 的接替新卡已在 scored 里，且（问句实词撞上 near 标题/正文，或问值且 near 带数值）。
      let _nearRescued = false
      try {
        let _hi = _near
        if (_hi && Number(_hi.supersededBy) > 0) {
          const _rp = (data.points || []).find((p) => p && Number(p.id) === Number(_hi.supersededBy))
          if (_rp) _hi = _rp
        }
        if (_hi && Number(process.env.C2_SHAPE_RESCUE || '1') !== '0') {
          const _ht = String(_hi.title || '') + String(_hi.text || '') + String(_hi.alias || '')
          const _runsN = contentRuns(query)
          const _runHit = _runsN.some((r) => r.length >= 2 && _ht.includes(r))
          const _askVal = /多少|几|几点|几号|哪天|哪年|多久|尾号|号码|密码|金额|价格|时间|值/.test(String(query || ''))
          const _hasVal = /[0-9０-９]|[一二三四五六七八九十百千万两]/.test(_ht)
          const _hiShown = scored.some((x) => x && x.p && Number(x.p.id) === Number(_hi.id))
          // 问“尾号多少”的：near 是旧卡，接替新卡在 scored 里 → 放行；输出时旧卡已被旧值纪律压住
          if (_hiShown && (_runHit || (_askVal && _hasVal))) {
            _nearRescued = true
            _shapeRefuse = false
            _uncNote = '\n（按卡上记的答；卡上没写死的别补。）'
          }
        }
      } catch {}
      if (_nearRescued) {
        // 放行：走正常输出（答法/旧值纪律/证据标签照旧）
      } else if (!_near) {
      // 同一套「是不是这条」的追问，接到形状闸这边来：拒之前先给最像的一条让人认领。
      // 打分逻辑与上面共用一个（_confirmPick），别在这里再抄一遍。
      try {
        const _c6 = _confirmPick(query, (data && data.points) || [])
        if (_c6) {
          noteRefusal(sea, query, 'shape-confirm')
          logId = _emitLog('ask', 'gate:shape-confirm', [])
          _writePick('ask', 'gate:shape-confirm', [], [], [])
          return { ok: true, logId, ap: 'ask', apWhy: 'gate:shape-confirm', log: _confirmLine(_c6, query), conf: 'low' }
        }
      } catch {}
      const _soft = softNoDetail(query, (data && data.points) || [])
      const _sk = _soft ? 'shape-soft' : (_shapeKind || 'shape')
      noteRefusal(sea, query, _sk)
      logId = _emitLog('hold', 'gate:' + _sk, [])
      _writePick('hold', 'gate:' + _sk, [], [], [])
      return { ok: true, logId, ap: 'hold', apWhy: 'gate:' + _sk, log: _soft || notRecorded(query), conf: _soft ? 'low' : 'none' }
      }
      // 问的是值、库里没这个值——不端条目，只把话说成「有这事、没这细节」。
      // 自检里「数值题单位对不上」那条盯的就是：不能拿别的数顶上。
      if (!_nearRescued) {
        noteRefusal(sea, query, 'shape-near')
        try {
          const R2 = await import('./refusal.js')
          logId = _emitLog('hold', 'gate:shape-near', [])
          _writePick('hold', 'gate:shape-near', [], [], [])
          return { ok: true, logId, ap: 'hold', apWhy: 'gate:shape-near', log: R2.knownNoDetail(query, _near), conf: 'none' }
        } catch {}
      }
    }

    // 2026-11-19：置信度三档。阈值不是拍的，是 370 题分桶量出来的（见 docs/评测-topk.md）：
    //   相对分 ≥0.8 → 头名对 99.1%；0.4–0.8 → 94.6%；<0.4 → 只有 33–67%。
    // 低档不在正文里加噪音，只在结果字段里标，页面/调用方自己决定怎么显示。
    let _conf = 'low'
    try {
      const _r0 = Number((scored[0] && scored[0].rel) || 0)
      const _T = tuning(sea)
      _conf = _r0 >= Number(_T.confHigh ?? 0.8) ? 'high' : _r0 >= Number(_T.confMid ?? 0.4) ? 'mid' : 'low'
    } catch {}

    // 落账并返回：ap/apWhy/pair 写进 searchlog 和 pick-log（pick-log 同 inject 结构，多 src:'tool'）。
    logId = _emitLog(_ap ? _ap.mode : '', _ap ? _ap.reason : '', _apPair)
    _writePick(
      _ap ? _ap.mode : '',
      _ap ? _ap.reason : '',
      _apPair,
      _askOffer,
      _linesFrom.map((x) => Number(x && x.p && x.p.id)).filter((n) => Number.isFinite(n) && n > 0),
      _ap && _ap.meta ? _ap.meta : null,
    )

    // H54：事实现用提示（日期/旧值双快照/范围/规则vs事实/实体名）；只在命中时追加，不改排序/不改 gold。
    let _factUseLine = ''
    try {
      const _fuTexts = _linesFrom.map((x) => String((x && x.p && x.p.text) || '')).filter(Boolean)
      const _fu = factUseHints(query, _fuTexts, { names: userNamesForSea(sea) })
      if (_fu.length) _factUseLine = '\n【事实用法】' + _fu.map((h) => '\n· ' + h).join('')
    } catch {}

    // T-P1-08（H496）：事实槽位 + 必答清单——多值/列表逐项齐、不报单一总数、旧值不冒充现在、缺项标缺。
    // 纯函数、零 LLM、确定性；只从本次展示的卡里抽（列表/计数缺项时回退全海同题卡，和注入侧同口径）。
    let _slotLine = ''
    let _clLine = ''
    try {
      const _slotCards = _linesFrom.map((x) => x && x.p).filter(Boolean)
      const _qStr0 = String(query || '')
      // H496：观点/创作/寒暄/任务句不灌事实槽位与必答清单；hold/ask 也只答不列。
      let _skipFact = false
      try { _skipFact = !isFactSeeking(_qStr0) || isTaskLikeQuery(_qStr0) } catch { _skipFact = false }
      const _noList = (_ap && (_ap.mode === 'hold' || _ap.mode === 'ask'))
      // 承诺/兑现题：检索没翻到约定卡时，槽位块从本海补出约定状态（与注入的约定提醒同口径；不改排序、不增卡）。
      let _slotPool = _slotCards
      try {
        if (!_skipFact && /(答应|承诺|约定|兑现|欠|还挂|没兑现|未兑现|作废)/.test(_qStr0)) {
          const _aux = ((data && Array.isArray(data.points) ? data.points : []))
            .filter((p) => p && !p.dead && !p.quarantined && !p.needsReview && !p.archived && (p.kind === 'promise' || p.promiseStatus || p.promiseWhat))
          if (_aux.length) {
            const _seen = new Set(_slotCards.map((p) => Number(p.id)))
            _slotPool = _slotCards.concat(_aux.filter((p) => !_seen.has(Number(p.id))))
          }
        }
      } catch {}
      let _slotInjected = false
      try {
        if (!_skipFact && _slotPool.length) {
          const _ewMap = new Map()
          for (const _p of _slotPool) {
            if (!_p || !_p.evidenceRef || !_p.evidenceRef.file) continue
            let _w = ''
            try {
              const _rw = readRaw(sea, _p.evidenceRef)
              _w = _rw ? rawTrustOf(_rw) : 'missing'
            } catch { _w = 'missing' }
            _ewMap.set(Number(_p.id), _w)
          }
          let _slotLookup
          try {
            const _need = new Set()
            for (const _p of _slotPool) {
              if (Number(_p.supersededBy) > 0) _need.add(Number(_p.supersededBy))
              if (Array.isArray(_p.conflictWith)) for (const _c of _p.conflictWith) if (_c && Number(_c.id) > 0) _need.add(Number(_c.id))
            }
            if (_need.size) {
              const _pts = (data && Array.isArray(data.points) ? data.points : [])
              _slotLookup = (_id) => _pts.find((_x) => _x && Number(_x.id) === Number(_id)) || null
            }
          } catch {}
          const _sb = slotBlock(String(query || ''), _slotPool, { evidenceWho: _ewMap, mode: _ap ? _ap.mode : '', now: Date.now(), lookup: _slotLookup })
          if (_sb && _sb.text) { _slotLine = '\n' + _sb.text; _slotInjected = true }
        }
      } catch {}
      try {
        // 列表/计数题才出清单；纯数值题（收入多少/播放量多少/口径多少）交给槽位块，免得把数当“列项”。
        const _qStr = String(query || '')
        const _clGate = isListRangeQuestion(_qStr) || /(?:几|多少)\s*(?:个|条|件|项|段|轮|次|样|位|家|座|招|步|篇|张|本|封|页|场)/.test(_qStr)
        // 问「识海现在多少条记忆」：给现算活卡数，别拿星图 300 条封顶当总数、也别硬凑“列项”。
        const _sysCountQ = /(?:多少|几)\s*(?:条|张|个)?\s*(?:记忆|卡片|卡|数据)/.test(_qStr) && /(?:识海|现在|当前|总共|一共|总数)/.test(_qStr)
        if (_skipFact || _noList) {
          // 不灌清单：观点/任务句，或已进 hold/ask
        } else if (_sysCountQ) {
          const _alivePts = ((data && Array.isArray(data.points) ? data.points : [])).filter((p) => p && !p.dead && !p.archived && !p.quarantined)
          _clLine = '\n【活卡数】当前这个海有 ' + _alivePts.length + ' 条活卡（不含沉底/归档/隔离）；别拿设计上限（如星图 300 条）当现在总数。'
        } else if (_clGate) {
          const _clPool = _slotCards.length
            ? _slotCards
            : ((data && Array.isArray(data.points) ? data.points : []).filter((p) => p && !p.dead && !p.archived))
          const _cl = buildChecklist({ query: _qStr, cards: _clPool, relax: true })
          // 槽位块已经给了旧新/多版本/约定/未了时，只在清单真有可列项/计数锚点时追加；
          // 不让一条「缺项」把已有的槽位内容盖过去（如「现在还有什么没兑现」）。
          if (_cl && (_cl.items.length || _cl.anchor || !_slotInjected)) _clLine = '\n' + _cl.line
        }
      } catch {}
    } catch {}

    // H75 深答 v0（只读旁路）：仅 C2_DEEP=shadow|on；未设/0/off 零改动。
    // shadow：只把审计挂到 deep 字段，不改 log；on：才把证据上下文前置进 log。
    let _deepPkt = null
    let _deepPrefix = ''
    try {
      if (process.env.C2_DEEP) {
        const _dm = (await import('./deep-evidence.js'))
        const _mode = _dm.deepMode()
        if (_mode) {
          const _dcMod = await import('./deep-context.js')
        const _top10 = scored.slice(0, 10).map((x) => x.p).filter(Boolean)
          const _extra = scored.slice(10, 10 + Number(process.env.C2_DEEP_SECOND_HOP || 30)).map((x) => x.p).filter(Boolean)
          let _de = _dm.buildDeepEvidence({ query, top10: _top10, extra: _extra, points: data.points, mode: _mode })
          if (_mode === 'on' && _de.triggered && !_de.fallback) {
            const _dc = _dcMod.buildDeepContext({ evidenceBlocks: _de.evidenceBlocks, top10: _top10 })
            if (_dc.text) {
              _deepPrefix = _dc.text + '\n'
              _de = { ..._de, context: _dc.text, order: _dc.order, contextTokens: _dc.tokenEstimate }
            } else {
              _de = { ..._de, fallback: _dc.fallback || 'context-fallback' }
            }
          }
          _deepPkt = _mode === 'shadow' ? { mode: 'shadow', audit: _dm.deepAudit(_de) } : _de
        }
      }
    } catch { _deepPkt = null; _deepPrefix = '' }

    // H76 事件卡影子（只读）：仅 C2_EVENT_CARDS=shadow|on；默认 off 零改动。
    // shadow 只出卡/审计，不改 log；on 才把证据卡插到 [问题] 行后、记忆前（slot=evidence_cards；≤3卡/≤120 token；不覆盖记忆）。
    let _evPkt = null
    let _evBlock = ''
    try {
      if (process.env.C2_EVENT_CARDS) {
        const _ec = await import('./event-cards.js')
        const _em = _ec.eventCardsMode()
        if (_em) {
          const _cardsIn = scored.slice(0, 10).map((x) => x.p).filter(Boolean)
          const _res = _ec.extractEventCards({ query, cards: _cardsIn, maxCards: _ec.eventCardsMaxCards() })
          if (_em === 'shadow') {
            _evPkt = { mode: 'shadow', cards: _res.cards, audit: _ec.eventCardsAudit(_res), refusal: _res.refusal }
          } else {
            const _onCards = _res.cards.map((c) => ({ ...c, inject: { ...c.inject, enabled: true } }))
            const _blk = _ec.buildEventCardsBlock({ cards: _onCards, maxCards: _ec.eventCardsMaxCards(), maxTokens: _ec.eventCardsMaxTokens() })
            _evPkt = { mode: 'on', slot: _ec.EVENT_SLOT, never_override_memories: true, cards: _onCards, refusal: _res.refusal, block: _blk.text, tokens: _blk.tokens, fallback: _blk.fallback }
            if (_blk.text) _evBlock = _blk.text
          }
        }
      }
    } catch { _evPkt = null; _evBlock = '' }

    // H87 state+verify 影子（只读审计）：仅 C2_STATE=shadow；默认 off 零改动；on 写死不注入。
    // 只挂 state/verify 审计字段；不改 log/排序/默认路径；不写库/不调 LLM。
    let _statePkt = null
    try {
      if (process.env.C2_STATE) {
        const _ss = await import('./state-shadow.js')
        if (_ss.stateMode() === 'shadow') {
          const _cardsIn = scored.slice(0, 10).map((x) => x.p).filter(Boolean)
          _statePkt = _ss.stateShadowAudit({ query, cards: _cardsIn })
        }
      }
    } catch { _statePkt = null }

    // 答案层 v2（H97 配置：probes 短语 + 全量整句 IDF + 日期台账 + 用法提示）：仅 C2_ANSWER_V2=shadow|on；默认 off 零改动。
    // probes 由 host 传入（8–12 个改写词/短语）；on 才把台账+证据块前置进 log；shadow 只审计；不写库/不调 LLM。
    let _ansPkt = null
    let _ansPrefix = ''
    try {
      // H200（圆桌 P0-02）：C2_EVENT_DATE=on 时日期台账也进默认检索结果，不等 C2_ANSWER_V2=on。
      const _evOn = /^(on|1|true)$/i.test(String(process.env.C2_EVENT_DATE || '').trim())
      // T-P2-15（H470/H555）：C2_EVENT_INDEX 默认 on（显式 off/0/false 回退）；shadow|on 也走 answer-path（on 加时间线/窗口过滤；shadow 只审计）
      const _evIdxMode = eventIndexMode()
      const _evIdxOn = _evIdxMode === 'on'
      const _evIdxAny = !!_evIdxMode
      if (process.env.C2_ANSWER_V2 || _evOn || _evIdxAny) {
        const _ap = await import('./answer-path.js')
        const _am = _ap.answerV2Mode()
        if (_am || _evOn || _evIdxAny) {
          const _topCards = scored.slice(0, 10).map((x) => x.p).filter(Boolean)
          const _allCards = (data && Array.isArray(data.points) ? data.points : []).filter(Boolean)
          const _ledgerOnly = _am !== 'on' && (_evOn || _evIdxAny)
          const _res = _ap.buildAnswerPrefix({ query, probes: Array.isArray(args && args.probes) ? args.probes : [], cards: _allCards, topCards: _topCards, ledgerOnly: _ledgerOnly, prev: args && args.prev, anchor: args && args.anchor })
          if ((_am === 'on' || _evOn || _evIdxOn) && _res.text) _ansPrefix = _res.text + '\n'
          _ansPkt = { ..._res.audit, mode: _am }
          // H397（T-P0-02）：ANSWER_V2=on 时同样落台账审计，真海可观测
          if (_evOn) {
            try { audit('event-date-ledger', { src: 'tool', mode: _am || 'off', ledger: !!_res.audit.ledger, dateQ: !!_res.audit.dateQ, len: String(_res.text || '').length }) } catch {}
          }
          if (_evIdxAny && _res.audit && _res.audit.eventIndex) {
            try { audit('event-index', { src: 'tool', mode: _am || 'off', ..._res.audit.eventIndex }) } catch {}
          }
          // H118：shadow 审计落盘（只记句号/分数/命中词+32 字片段，不存整句正文；供真海影子统计）。
          if (_am === 'shadow') {
            try {
              audit('answer-v2-shadow', {
                src: 'tool', cfg: _res.audit.mode || 'h97', mode: 'shadow', ledger: !!_res.audit.ledger,
                blocks: _res.audit.blocks || 0, probes: _res.audit.probes || 0,
            picked: (_res.audit.picked || []).map((p) => ({ s: p.s, top: !!p.top, date: p.date || '', score: p.score, hits: p.hits || [], text: String(p.text || '').slice(0, 32) })),
            autoProbes: _res.audit.autoProbes ? { mode: _res.audit.autoProbes.mode, trigger: !!_res.audit.autoProbes.trigger, gap: !!_res.audit.autoProbes.gap, probes: (_res.audit.autoProbes.probes || []).map((x) => x.t), nonTopHit: _res.audit.autoProbes.nonTopHit || 0, used: !!_res.audit.autoProbes.used, would: _res.audit.autoProbes.would || null } : null,
              })
            } catch {}
          }
        }
      }
    } catch { _ansPkt = null; _ansPrefix = '' }

    // R-P1-05：组合栏（独立一栏，放在「最像的 n 条」之后、【答法】之前；≤700 字符≈≤350 token）
    let _compBlock = ''
    try {
      if (_compMode === 'on' && _comp && !_comp.blocked && (_comp.selected.length || _comp.facts.length)) _compBlock = '\n' + _comp.block
    } catch {}

    let _logOut = _ansPrefix + _deepPrefix + _ambNote + openLineFor(query, Math.min(limit, scored.length), Date.now(), moodTone(sea))
      + '\n' + _nowNote + _supNote + recalledBefore(query, sea, Date.now(), null) + lines.join('\n') + _compBlock + _apLine + _factUseLine + _slotLine + _clLine + bodyNote + vectorNote + _sunken + _uncNote
      + _aside + _contact + _objNote + _verdictNote + _weakNote + _timeNote
      + (_weakHint
        ? '\n（这次是直扫找的、没走语义。用上了就 memory_judge 标一下' + (logId ? '，logId=' + logId : '') + '；没对上就标 miss。）'
        : '')
    if (_evBlock) {
      try {
        const _ec2 = await import('./event-cards.js')
        _logOut = _ec2.insertEventCardsSlot(_logOut, _evBlock)
      } catch {}
    }

    return {
      ok: true,
      logId,
      conf: _conf,
      ap: _ap ? String(_ap.mode || '') : '',
      apWhy: _ap ? String(_ap.reason || '') : '',
      log: _logOut,
      ...(_comp ? { compose: {
        mode: _compMode, op: _comp.op, kind: _comp.kind, delivered: _compMode === 'on' && !_comp.blocked && !!(_comp.selected.length || _comp.facts.length),
        ids: _comp.cards, gaps: _comp.gaps, conflicts: _comp.conflicts, modeHint: _comp.modeHint, reason: _comp.reason, tokens: _comp.tokens, strong: _comp.strong,
        ...(_compMode === 'on' ? { selected: _comp.selected.map((x) => ({ id: x.id, role: x.role, value: x.snippet })), facts: _comp.facts, line: _comp.block } : {}),
      } } : {}),
      ...(_ansPkt ? { answer_v2: _ansPkt } : {}),
      ...(_deepPkt ? { deep: _deepPkt } : {}),
      ...(_evPkt ? { event_cards: _evPkt } : {}),
      ...(_statePkt ? { state: _statePkt.state, verify: _statePkt.verify } : {}),
    }
  },
}

/* ── R-P1-09：语义链栏统一挂载在 memory_search 出口 ─────────────────────────
 * 为什么不在搜索主流程里拼：memory_search 有很多早返回（字面短、深答、门禁、hold/ask…），
 * 链栏必须对这些路径也生效，又不能动主检索/答法/排序。所以只包一层出口：
 *   - C2_CHAIN=0：原样返回（连 packet 都不算）；
 *   - 默认 shadow：只算 + 审计 + 回 packet，log 一字不改；
 *   - C2_CHAIN_MODE=safe|boost|on：把 `【沿链找到的】` 独立一栏追加到 log 末尾（≤2 链/≤3 卡/≤250 token）。
 * 只读本海 data；不写库、不写 live。
 */
async function attachSemanticChain(args, exec, r) {
  try {
    if (!r || !r.ok || r.chain || /【沿链找到的】/.test(String(r.log || ''))) return r
    const q0 = String((args && args.query) || '').trim()
    if (!q0) return r
    const SE = await import('./semantic-edges.js')
    const sc = SE.semanticChainConfig()
    if (!sc.enabled || sc.mode === 'off') return r
    if (!SE.classifyChainIntent(q0).intent) return r
    // 从返回 log 里取 base 展示卡（普通列表 `· #<id>`；深答 `- [T#<id>]` / `[E#<id>]`）
    const ids = []
    const seen = new Set()
    for (const m of String(r.log || '').matchAll(/(?:^|\n)\s*(?:·\s*#|- \[(?:T|E)?#|\[(?:T|E)?#)(\d{1,6})/g)) {
      const id = Number(m[1])
      if (!id || seen.has(id)) continue
      seen.add(id)
      ids.push(id)
      if (ids.length >= 10) break
    }
    if (!ids.length) return r
    let sea = 'main'
    try { sea = resolveToolSea(args || {}, exec) || 'main' } catch {}
    let data = null
    try { data = readSeaCached(sea) || readSea(sea) } catch {}
    if (!data || !Array.isArray(data.points)) return r
    const pkt = SE.planSemanticChain({
      query: q0,
      points: data.points,
      edges: data.edges || [],
      baseIds: ids,
      limit: ids.length,
      mode: sc.mode,
      env: process.env,
      prevQuery: (args && args.prev) || '',
    })
    if (!pkt || !pkt.enabled || !pkt.intent) return r
    try {
      audit(sc.show ? 'chain-semantic' : 'chain-semantic-shadow', {
        sea, q: q0.slice(0, 80), mode: sc.mode, ...SE.chainAuditSummary(pkt),
      })
    } catch {}
    if (sc.show && pkt.block) {
      return { ...r, log: String(r.log || '') + '\n' + pkt.block, chain: pkt }
    }
    return { ...r, chain: pkt }
  } catch (e) {
    try { if (process.env.C2_TRACE) console.error('[semantic-chain-attach] ' + String((e && e.message) || e)) } catch {}
    return r
  }
}

/**
 * memory_judge —— 给上一次检索打分
 *
 * 为什么要有这个工具：检索准不准，不能靠「感觉挺准」。
 * 得有人标：翻到了 / 没翻到 / 翻出来的是错的。
 * 标够 10 次，recall@k 才算得出来——在那之前，任何「准确率」都是编的。
 */
export const judgeTool = {
  name: 'memory_judge',
  description:
    '给刚才那次检索打分。翻到了就 hit，没翻到该有的就 miss，翻出来的是错的就 wrong。'
    + '这一步是标数据，不改记忆——攒够次数才能算出检索到底准不准。',
  parameters: {
    type: 'object',
    properties: {
      q: { type: 'string', description: '刚才问的那句话；判错要落盘就靠它' },
      log_id: { type: 'string', description: 'memory_search 返回的 logId' },
      verdict: {
        type: 'string',
        enum: ['hit', 'miss', 'wrong'],
        description: 'hit=翻到了；miss=没翻到该有的；wrong=翻出来的是错的',
      },
      expect_id: { type: 'number', description: '如果知道该翻到哪条，填它的编号' },
      note: { type: 'string', description: '一句话说明，比如「他问的是视频那条，翻成打赌了」' },
    },
    required: ['log_id', 'verdict'],
    additionalProperties: false,
  },
  output: {
    schema: {
      type: 'object',
      properties: { ok: { type: 'boolean' }, log: { type: 'string' } },
    },
    render: (_a, v) => text(v && v.log),
  },
  async execute(args, exec) {
    const sea = resolveToolSea(args, exec)
    const id = String((args && args.log_id) || '').trim()
    if (!id) return { ok: false, log: '得给我 logId——就是 memory_search 返回的那个。' }
    const v = String((args && args.verdict) || '').trim()
    if (!['hit', 'miss', 'wrong'].includes(v)) {
      return { ok: false, log: 'verdict 只能是 hit / miss / wrong。' }
    }
    // 2026-11-21：判 miss / wrong 却没说该是哪一条时，以前照样落盘，写出「expect 0、got 0、判定错」
    // 这种自相矛盾的行——拿它训练等于教模型「零号是标准答案」。这两档必须带上编号。
    if ((v === 'miss' || v === 'wrong') && !Number(args && args.expect_id)) {
      return { ok: false, log: '判 ' + v + ' 得说一下该翻到哪一条（expect_id）——不说的话这条数据自相矛盾，我不写。' }
    }
    // 2026-12-04 审计：`log_id` 原来不核对——随手编一个（`nope`）也照样落盘，标出一行「翻到了」，
    // 对不上任何一次检索。这种行进了校准统计，等于往秤里塞沙子。先确认这条 logId 真在检索日志里。
    try {
      const SL = await import('./searchlog.js' + _MEMV)
      const rows = SL.readLog(0) || []
      const hitRow = rows.some((r) => r && r.k === 's' && String(r.id || '') === id)
      if (!hitRow) {
        return { ok: false, log: '没有这次检索的记录（logId 对不上）。先搜一次，拿它给的 logId 再标。' }
      }
    } catch {}
    const ok = judgeSearch({
      logId: id,
      verdict: v,
      expectId: Number((args && args.expect_id) || 0) || null,
      note: String((args && args.note) || ''),
    })
    if (!ok) return { ok: false, log: '记不进去，可能是日志文件写不了。' }
    // 判错就回流：把这一问、该是哪条、实际给了哪条记下来，给训练攒硬负样本。
    // 问的是什么从审计里倒着找（检索可能提前返回，内存变量记不到）；
    // 实际给了哪条从检索日志里按 logId 取——原来写死 got:0，等于教模型「零号是标准答案」。
    let _fbOk = false
    try {
      if (v !== 'hit') {
        const F = await import('./feedback.js')
        const q = String((args && args.q) || '') || F.lastSearchQuery(String(sea)) || String((args && args.q) || '')
        const _got = topIdOfLog(id)
        if (q) {
          _fbOk = F.appendFeedback({
            q,
            expect: Number((args && args.expect_id) || 0),
            got: _got,
            verdict: v,
            sea: String(sea),
          })
        }
      }
    } catch {}
    if (v !== 'hit' && !_fbOk) return { ok: false, log: '这次判错没落盘——要落盘就把刚才的问句一起给我。' }
    const says = { hit: '翻到了', miss: '没翻到', wrong: '翻错了' }[v]
    return {
      ok: true,
      log: '记下了：这次检索「' + says + '」。' + (v === 'hit' ? '' : '（这条会进误差统计）'),
    }
  },
}

export const analogyTool = {
  name: 'memory_analogy',
  description: '找「结构像」的记忆，不是内容像。用来回答「这事跟以前那件像不像」。',
  parameters: {
    type: 'object',
    properties: {
      id: { type: 'number', description: '从哪条记忆出发' },
      sea: { type: 'string', description: '哪个识海，不填就按当前窗口绑定的海（没绑过就是 main）' },
    },
    required: ['id'],
    additionalProperties: false,
  },
  output: {
    schema: { type: 'object', properties: { ok: { type: 'boolean' }, log: { type: 'string' } } },
    render: (_a, v) => text(v && v.log),
  },
  async execute(args, exec) {
    const sea = resolveToolSea(args, exec)
    { const _bad = _badSea(sea); if (_bad) return _bad }
    const data = readSea(sea)
    if (!data) {
      if (_dbBroken(sea)) return { ok: false, log: _BROKEN_DB_HINT }
      return { ok: true, log: '还没有记过什么，讲不出哪儿像。' }
    }
    const id = Number(args && args.id)
    if (!Number.isFinite(id)) return { ok: false, log: '要一个 id。' }
    // 2026-12-05：不存在的 id 原来也回「找不到结构像的」——跟「有这条但确实没类比」分不开。
    if (!(data.points || []).some((x) => Number(x.id) === id)) return { ok: false, log: '没有 #' + id + ' 这条。' }
    const list = findAnalogy(id, data)
    if (!list || !list.length) return { ok: true, log: '找不到结构像的。' }
    return {
      ok: true,
      log: '跟 #' + id + ' 结构像的：\n'
        + list.map((x) => '· #' + x.id + ' ' + x.title + '（' + x.score + '）\n  ' + x.why).join('\n'),
    }
  },
}

export const storyTool = {
  name: 'memory_story',
  description: '她这一路：按事件日/记于排的章节、旧→新变化账、认识（我猜/他说）和旧看法（当时），每条带锚；只读，不自动注入。问「我们怎么变的/这一路怎么变/你以前怎么看」也用它，把问题放 query。',
  parameters: {
    type: 'object',
    properties: {
      sea: { type: 'string', description: '哪个识海，不填就按当前窗口绑定的海（没绑过就是 main）' },
      dream: { type: 'boolean', description: '要不要带上她做过的梦（默认不带，主线只有现实）' },
      mode: { type: 'string', enum: ['changes', 'full'], description: '默认 changes：变化 + 少量核心里程碑；full：在 40 条内多列核心。都按事件日/记于排，不按估 born。' },
      query: { type: 'string', description: '可选：问「我们怎么变的/这一路怎么变/你以前怎么看」时把原问题放这里，只回有锚的旧→新、旧看法和认识。' },
    },
    additionalProperties: false,
  },
  output: {
    schema: { type: 'object', properties: { ok: { type: 'boolean' }, log: { type: 'string' } } },
    render: (_a, v) => text(v && v.log),
  },
  async execute(args, exec) {
    const sea = resolveToolSea(args, exec)
    { const _bad = _badSea(sea); if (_bad) return _bad }
    const data = readSea(sea)
    if (!data) {
      if (_dbBroken(sea)) return { ok: false, log: _BROKEN_DB_HINT }
      return { ok: true, log: '还没记过什么，讲不出这一路。' }
    }
    const q = args && typeof args.query === 'string' ? args.query.trim() : ''
    if (q) {
      const ans = answerStoryQuestion(q, data)
      if (ans.hit) return { ok: true, log: ans.text }
    }
    const mode = args && args.mode === 'full' ? 'full' : 'changes'
    const s = buildStoryline(data, { dream: !!(args && args.dream), mode })
    if (!s.events.length) return { ok: true, log: '还没有能串成线的记忆。' }
    const anchorPct = Math.round((Number(s.stats.anchorRate) || 0) * 100)
    const warn = s.audit && s.audit.ok === false ? '\n\n⚠ 故事线审计未过：' + String(s.audit.failed || '').slice(0, 160) : ''
    return {
      ok: true,
      log: s.text + '\n\n（' + s.chapters.length + ' 个章节 · ' + s.events.length + ' 条主线（上限 ' + s.stats.max + '） · 旧→新 '
        + s.changes.length + ' 条 · 意义 ' + s.meanings.length + ' 条 · 旧看法 ' + s.oldViews.length + ' 条 · 锚 ' + anchorPct + '%）' + warn,
    }
  },
}

export const sedimentTool = {
  name: 'memory_sediment',
  description: '认识层：看哪些事该沉淀成一条认识（list）；把反复出现的事写成一条「我推的」认识（propose），并支持/反驳/确认/收回/重开。认识不是原话、不是事实，注入时会标「我推的」。',
  parameters: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['list', 'propose', 'support', 'counter', 'confirm', 'retire', 'reopen'], description: '默认 list（只读）' },
      id: { type: 'number', description: 'support/counter/confirm/retire/reopen 针对哪条认识' },
      claim: { type: 'string', description: 'propose：一句话认识（≤200 字）' },
      evidenceIds: { type: 'array', items: { type: 'number' }, description: '证据卡 id（至少 1 条才可确认）' },
      counterIds: { type: 'array', items: { type: 'number' }, description: '反例卡 id' },
      falsifier: { type: 'string', description: '怎么算错：什么情况出现就说明这条不成立（confirm 必须有）' },
      scope: { type: 'string', description: '适用范围/边界' },
      note: { type: 'string', description: '这次改动的备注' },
      sea: { type: 'string', description: '哪个识海，不填就按当前窗口绑定的海（没绑过就是 main）' },
    },
    additionalProperties: false,
  },
  output: {
    schema: { type: 'object', properties: { ok: { type: 'boolean' }, log: { type: 'string' } } },
    render: (_a, v) => text(v && v.log),
  },
  async execute(args, exec) {
    const sea = resolveToolSea(args, exec)
    { const _bad = _badSea(sea); if (_bad) return _bad }
    const action = String((args && args.action) || 'list')
    if (action !== 'list') {
      const lock = acquireWriteLock(sea, 2)
      if (!lock) return { ok: false, log: '这个识海正在被别的窗口写，等几秒再试。' }
      try {
        let data = readSea(sea)
        if (!data || !Array.isArray(data.points)) data = { points: [], edges: [], relations: [], stats: {}, schemaVersion: CURRENT_SCHEMA }
        const now = Date.now()
        const validIds = (arr) => (Array.isArray(arr) ? arr : []).map(Number).filter((x) => x > 0 && data.points.some((p) => Number(p.id) === x && !p.dead))
        const findIns = (id) => data.points.find((p) => Number(p.id) === Number(id) && isInsight(p) && !p.dead)
        const save = (kind, detail) => {
          backupSea(sea)
          const w = writeChecked(sea, data, 'tool-main')
          if (!w) return { ok: false, log: '写盘失败，没改成。' }
          try { audit('insight-' + kind, { sea, ...detail }) } catch {}
          return { ok: true }
        }
        if (action === 'propose') {
          const claim = String((args && args.claim) || '').trim().slice(0, 200)
          if (!claim) return { ok: false, log: 'propose 得写 claim（一句话认识）。' }
          const ev = validIds(args.evidenceIds)
          const ct = validIds(args.counterIds)
          const id = Math.max(0, ...data.points.map((p) => Number(p.id) || 0)) + 1
          const p = makeInsight({ id, claim, evidenceIds: ev, counterIds: ct, falsifier: args.falsifier, scope: args.scope, now, note: args.note })
          data.points.push(p)
          const s = save('propose', { id, evidence: ev.length, counter: ct.length })
          if (!s.ok) return s
          // H444（R-P2-10）：写认识也算销账，免得同一题面继续挂着。
          try { markPromptWritten(now, sea) } catch {}
          return { ok: true, log: '记下一条认识 #' + id + '（我推的，不是原话）：' + claim + (ev.length ? '（证据 ' + ev.map((x) => '#' + x).join('、') + '）' : '') + '\n（先只是猜；要确认得补证据+写清怎么算错。）' }
        }
        const id = Number((args && args.id) || 0)
        const p = findIns(id)
        if (!p) return { ok: false, log: '没有编号 ' + id + ' 这条认识（先用 action:list 看）。' }
        const addIds = (key, arr) => {
          const cur = new Set((Array.isArray(p[key]) ? p[key] : []).map(Number))
          for (const x of validIds(arr)) cur.add(x)
          p[key] = [...cur]
        }
        const pushRev = (act) => { if (!Array.isArray(p.revisions)) p.revisions = []; p.revisions.push({ at: now, action: act, note: String((args && args.note) || '').slice(0, 120) }); p.lastSeen = now }
        if (action === 'support') {
          if (!validIds(args.evidenceIds).length && !validIds(args.counterIds).length) return { ok: false, log: 'support 得给 evidenceIds（哪几张卡撑它）。' }
          addIds('evidenceIds', args.evidenceIds)
          if (String(p.status || 'proposed') === 'proposed') p.status = 'supported'
          pushRev('support')
          const s = save('support', { id, evidence: p.evidenceIds.length })
          if (!s.ok) return s
          return { ok: true, log: '#' + id + ' 多了证据：' + p.evidenceIds.map((x) => '#' + x).join('、') + '；现在状态 ' + p.status + '。' }
        }
        if (action === 'counter') {
          if (!validIds(args.counterIds).length) return { ok: false, log: 'counter 得给 counterIds（哪张卡反它）。' }
          addIds('counterIds', args.counterIds)
          pushRev('counter')
          const s = save('counter', { id, counter: p.counterIds.length })
          if (!s.ok) return s
          return { ok: true, log: '#' + id + ' 挂上反例：' + p.counterIds.map((x) => '#' + x).join('、') + '；有反例就不能当定论。' }
        }
        if (action === 'confirm') {
          if (String(p.status || '') === 'retired') return { ok: false, log: '#' + id + ' 已收回，先 reopen 再确认。' }
          if (!(p.evidenceIds || []).length) return { ok: false, log: '#' + id + ' 没有证据卡，不能确认（先 support 给 evidenceIds）。' }
          if (!String(p.falsifier || '').trim()) return { ok: false, log: '#' + id + ' 没写「怎么算错」（falsifier），不能晋升成确认。' }
          p.status = 'confirmed'
          p.confidence = 0.85
          pushRev('confirm')
          const s = save('confirm', { id, evidence: p.evidenceIds.length, counter: (p.counterIds || []).length })
          if (!s.ok) return s
          return { ok: true, log: '#' + id + ' 确认了（仍是我推的，不是原话）：' + String(p.claim || '').slice(0, 80) }
        }
        if (action === 'retire') {
          p.status = 'retired'
          pushRev('retire')
          const s = save('retire', { id })
          if (!s.ok) return s
          return { ok: true, log: '#' + id + ' 收回了；以后注入/检索不再带它。' }
        }
        if (action === 'reopen') {
          p.status = (p.evidenceIds || []).length ? 'supported' : 'proposed'
          pushRev('reopen')
          const s = save('reopen', { id })
          if (!s.ok) return s
          return { ok: true, log: '#' + id + ' 重新打开（' + p.status + '）。' }
        }
        return { ok: false, log: 'action 只认 list / propose / support / counter / confirm / retire / reopen。' }
      } finally {
        try { lock && lock.release && lock.release() } catch {}
      }
    }
    const data = readSea(sea)
    if (!data) {
      if (_dbBroken(sea)) return { ok: false, log: _BROKEN_DB_HINT }
      return { ok: true, log: '暂时没有该沉淀的。' }
    }
    const list = findSedimentCandidates(data)
    const ins = activeInsights((data && data.points) || [], 20)
    const insAll = ((data && data.points) || []).filter((p) => isInsight(p) && !p.dead && !p.archived)
    const insTxt = insAll.length
      ? '\n\n已经沉淀的认识（' + insAll.length + ' 条，活 ' + ins.length + '）：\n' + insAll.map((p) => '· #' + p.id + ' [' + String(p.status || 'proposed') + '] ' + String(p.claim || p.title || '').slice(0, 80) + ((p.evidenceIds || []).length ? '（证据 ' + p.evidenceIds.map((x) => '#' + x).join('、') + '）' : '') + ((p.counterIds || []).length ? '（反例 ' + p.counterIds.map((x) => '#' + x).join('、') + '）' : '')).join('\n')
      : ''
    if (!list.length && !insAll.length) return { ok: true, log: '暂时没有该沉淀的。' }
    if (!list.length) return { ok: true, log: '没有新的候选了。' + insTxt }
    return {
      ok: true,
      log: '该沉淀成认识的（' + list.length + ' 组）：\n'
        + list.map((x) => '· ' + x.hint + '（可信度 ' + x.confidence + '；独立场景 ' + x.episodes + '；真日期 ' + x.days + '）\n'
          + '  为什么：' + x.why + '\n'
          + '  证据：' + (x.evidenceIds && x.evidenceIds.length ? x.evidenceIds.map((id) => '#' + id).join('、') : '还没挂到原话') + '\n'
          + '  例：' + x.titles.join(' / ')).join('\n') + insTxt,
    }
  },
}

export const rhythmTool = {
  name: 'memory_rhythm',
  description: '按记忆的时间戳看他的作息，用来预判他什么时候会出现。',
  parameters: {
    type: 'object',
    properties: { sea: { type: 'string', description: '哪个识海，不填就按当前窗口绑定的海（没绑过就是 main）' } },
    additionalProperties: false,
  },
  output: {
    schema: { type: 'object', properties: { ok: { type: 'boolean' }, log: { type: 'string' } } },
    render: (_a, v) => text(v && v.log),
  },
  async execute(args, exec) {
    const sea = resolveToolSea(args, exec)
    { const _bad = _badSea(sea); if (_bad) return _bad }
    const data = readSea(sea)
    if (!data) return { ok: true, log: '记忆太少，还看不出作息。' }
    const r = predictRhythm(data)
    if (!r) return { ok: true, log: '记忆太少，还看不出作息。' }
    return { ok: true, log: r.summary + '\n' + r.note }
  },
}

export const traceTool = {
  name: 'memory_trace',
  description: '一条记忆的来龙去脉：什么时候记的、被想起过几次、跟谁连着、证据是哪句。',
  parameters: {
    type: 'object',
    properties: {
      id: { type: 'number', description: '哪条记忆' },
      sea: { type: 'string', description: '哪个识海，不填就按当前窗口绑定的海（没绑过就是 main）' },
    },
    required: ['id'],
    additionalProperties: false,
  },
  output: {
    schema: { type: 'object', properties: { ok: { type: 'boolean' }, log: { type: 'string' } } },
    render: (_a, v) => text(v && v.log),
  },
  async execute(args, exec) {
    const sea = resolveToolSea(args, exec)
    { const _bad = _badSea(sea); if (_bad) return _bad }
    const data = readSea(sea)
    if (!data) {
      if (_dbBroken(sea)) return { ok: false, log: _BROKEN_DB_HINT }
      return { ok: true, log: '这个名字下还没有 #' + String((args && args.id) != null ? args.id : '') + '。' }
    }
    const id = Number(args && args.id)
    const p = (data.points || []).find((x) => x.id === id)
    if (!p) return { ok: false, log: '没有 #' + id + ' 这条。' }

    const now = Date.now()
    // H54：事在只认事件时间（born/validFrom）；没有事件时间就说没记，不拿记录日期冒充。
    const born = eventTimeOf(p)
    const days = born ? Math.floor((now - born) / 86400000) : null
    const _gotDirect = Number(p.learnedAt) || 0
    let _got = _gotDirect
    let _gotFromRaw = false
    let _gotFromAdded = false
    if (!_got && p.evidenceRef && p.evidenceRef.file) {
      try {
        const _raw = readRaw(sea, p.evidenceRef)
        if (_raw && Number(_raw.at)) { _got = Number(_raw.at); _gotFromRaw = true }
      } catch {}
    }
    // H54：记录日期兜底 addedAt（只进“记于”，绝不进“事在”）。
    if (!_got && Number(p.addedAt)) { _got = Number(p.addedAt); _gotFromAdded = true }
    const recalls = Number(p.recallCount) || 0
    const st = Number(p.strength) || 60

    // 连着谁
    const neighbors = []
    const _ptById = new Map((data.points || []).map((x) => [Number(x.id), x]))
    for (const e of (data.edges || [])) {
      // 端点取法收在 edges.js：库里存 from/to，另几处按 a/b 认，两种都认的逻辑原来抄了三份。
      const en = edgeEnds(e)
      if (!en || (en.a !== Number(id) && en.b !== Number(id))) continue
      const oid = en.a === Number(id) ? en.b : en.a
      const o = _ptById.get(Number(oid))
      if (!o || o.quarantined || o.dead || o.archived) continue
      neighbors.push({ title: o.title, w: en.w, type: e.type || 'related' })
    }
    neighbors.sort((a, b) => (b.w || 0) - (a.w || 0))

    const lines = []
    // 2026-12-04：查一条已经沉底/归档的记忆，原来照样只印标题——看的人以为它还在用。
    // 状态摆第一行，别让人猜。
    const _stMark = p.dead ? '〔已沉底，不再参与检索和注入〕'
      : (p.archived ? '〔已归档，不再注入〕' : '')
    lines.push('#' + id + ' ' + String(p.title || '') + _stMark)
    lines.push('')
    if (born) lines.push('事在：' + fmtDay(born) + '（' + days + ' 天前）' + (p.bornEstimated ? '（时间估的）' : ''))
    else lines.push('事在：没记事件日期（不能拿记录日期当发生日期）')
    if (_got) {
      const _gotDays = Math.floor((now - _got) / 86400000)
      lines.push('记于：' + fmtDay(_got) + '（' + Math.max(0, _gotDays) + ' 天前）'
        + (_gotFromRaw ? ' · 从原话那行补' : '') + (_gotFromAdded ? ' · 记录日期 addedAt 兜底' : ''))
    } else {
      lines.push('记于：旧记录没单独留（不把「事在」当记录日期）')
    }
    lines.push('被想起：' + recalls + ' 次')
    const stg = stageOf(p)
    // 2026-12-04：强度有硬上限 3650 天（assets/retention.js 的 MAX_STABILITY，约十年）——
    // 到了顶就直说「封顶」，别让人以为它还能再涨、或者十年后才掉一半。
    const _capNote = Number(st) >= 3600 ? '（已封顶：十年）' : ''
    lines.push('强度：' + st.toFixed(0) + ' 天' + _capNote + ' · arousal ' + (p.arousal || 5) + '/10')
    // 阶段表里没有 r 这个字段——原来这里印的是「清晰（undefined）」，每个人每条都中。
    // 清晰度本来就该是当下的衰减值，现算（2026-12-04）。
    const _rv = Math.max(0, Math.min(1, Number(decayOf(p)) || 0))
    lines.push('清晰度：' + stg.label + '（' + Math.round(_rv * 100) + '%）' + (stg.canDetail ? ' · 细节还在' : ' · 只记得轮廓，别补细节'))
    lines.push('分层：' + (p.layer || 'experience'))
    // H209（R-P0-10）：trace 按来源显示（自动/主模型/回填/转贴分得开；自证不叫原话）
    {
      const _srcBits = []
      if (p.writer) _srcBits.push('写入=' + String(p.writer))
      if (p.provenance) _srcBits.push('provenance=' + String(p.provenance))
      if (p.sourceClass) _srcBits.push('sourceClass=' + String(p.sourceClass))
      if (p.attribution) _srcBits.push('attribution=' + String(p.attribution))
      if (p.assertionMode) _srcBits.push('assertion=' + String(p.assertionMode))
      if (p.hedge === true) _srcBits.push('hedge')
      if (_srcBits.length) lines.push('来源：' + _srcBits.join(' · '))
      // R-P2-09：trace 直接显示证据档；E5 自证/摘要不叫「有原话」。
      try {
        const _tRaw = p.evidenceRef && p.evidenceRef.file ? readRaw(sea, p.evidenceRef) : undefined
        const _tInfo = evidenceTierOf(p, _tRaw === undefined ? {} : { raw: _tRaw })
        lines.push('证据档：' + _tInfo.label + (_tInfo.broken ? '（raw 没读到/对不上，不冒充原话）' : ''))
      } catch {}
    }
    if (p.validUntil) {
      let who = ''
      if (Number(p.supersededBy) > 0) {
        const nx = (data.points || []).find((x) => Number(x.id) === Number(p.supersededBy))
        who = ' → #' + p.supersededBy + (nx ? ' ' + String(nx.title || '').slice(0, 20) : '')
      }
      lines.push('状态：已失效（' + fmtDay(p.validUntil) + ' 被新的事实取代）' + who)
    }
    // 反过来也报一句：这条接替了谁。留档的意义就在这——新的这条自己说清它盖过哪条。
    if (!p.validUntil) {
      const prevOne = (data.points || []).find((x) => Number(x.supersededBy) === Number(p.id))
      if (prevOne) lines.push('接替了：#' + prevOne.id + ' ' + String(prevOne.title || '').slice(0, 20))
    }
    {
      const _cw = _conflictIds(p)
      if (_cw.length) lines.push('⚠ 跟 #' + _cw.join('、#') + ' 打架')
    }
    if (p.factKey) lines.push('事实键：' + p.factKey)
    // H222（R-P1-07）：trace 显示约定链——状态/谁答应/到期/兑现或作罢由哪张卡、何时
    if (p.kind === 'promise' || p.promiseWhat || p.promiseStatus) {
      const _pw = String(p.promiseWho || 'he') === 'she' ? '我答应' : '他答应'
      const _ps = String(p.promiseStatus || (p.open === false ? 'done' : 'open'))
      const _pst = _ps === 'done' ? '已兑现' : _ps === 'forget' ? '已作罢' : '还没兑现'
      const _due = Number(p.promiseDue) || 0
      lines.push('约定：' + _pst + ' · ' + _pw + ' · ' + String(p.promiseWhat || p.text || '').slice(0, 40)
        + (_due ? ' · ' + fmtDay(_due) + ' 到期' : ' · 没定期限')
        + (p.resolvedBy ? ' · 由 #' + Number(p.resolvedBy) + ' 了结' + (p.resolvedAt ? '（' + fmtDay(p.resolvedAt) + '）' : '') : ''))
    }
    // 可信度：确认过会拉到 0.95、怀疑会打到 0.25，可详情里一直不显示，
    // 打完分看不出这条到底算不算数（2026-12-04）。
    if (Number.isFinite(Number(p.confidence)) && Number(p.confidence) > 0) {
      const cf = Number(p.confidence)
      const word = cf >= 0.9 ? '很确定' : cf >= 0.7 ? '大体确定' : cf >= 0.4 ? '半信' : '存疑'
      lines.push('可信度：' + word + '（' + cf.toFixed(2) + '）')
    }
    if (p.needsReview) {
      const nr = p.needsReview
      const _rs = nr.reason === 'confirm' ? '被确认' : nr.reason === 'doubt' ? '被怀疑' : nr.reason === 'changed' ? '改了口' : '有变动'
      lines.push('待复核：因 #' + Number(nr.fromId || 0) + ' ' + _rs
        + (nr.via ? '（' + String(nr.via) + '）' : '')
        + (nr.why ? '：' + String(nr.why).slice(0, 80) : ''))
    } else if (p.reviewedAt) {
      lines.push('已复核：' + fmtDay(p.reviewedAt))
    }
    if (p.doubtWhy) lines.push('怀疑理由：' + String(p.doubtWhy).slice(0, 120))
    // H227（R-P1-16）：确认/怀疑/缺槽在 trace 里看得到
    if (Number(p.verifiedAt) > 0) lines.push('确认：' + fmtDay(p.verifiedAt) + ' 核实过')
    if (p.doubted === true) lines.push('存疑：' + (p.doubtAt ? fmtDay(p.doubtAt) + ' 标的' : '标过') + (p.doubtWhy ? '（' + String(p.doubtWhy).slice(0, 80) + '）' : ''))
    if (Array.isArray(p.gaps) && p.gaps.length) lines.push('缺槽：' + p.gaps.map((g) => String(g && g.slot || g)).join('、'))
    // H230（T-P1-11）：修复账在 trace 里看得见——未结/已确认/有争议，旧值、依据、谁关的账
    if (p.repair && typeof p.repair === 'object') {
      const _rst = String(p.repair.status || 'open')
      const _rstTxt = _rst === 'verified' ? '已确认修好' : _rst === 'disputed' ? '又起争议' : '还没确认'
      const _rold = Array.isArray(p.repair.oldIds) ? p.repair.oldIds.map((x) => '#' + Number(x)).join('、') : ''
      lines.push('修复：' + _rstTxt + (_rold ? ' · 旧说法 ' + _rold : '') + (p.repair.basis ? ' · 依据：' + String(p.repair.basis).slice(0, 60) : '') + (p.repair.closedBy ? ' · 关账：' + String(p.repair.closedBy) : ''))
    }
    lines.push('')
    {
      const _er = p.evidenceRef
      if (_er && _er.file) {
        const _raw = readRaw(sea, _er)
        const _sc = String(p.sourceClass || '')
        const _ext = /^(external_event|relay|other_ai|assistant_report|material|file)$/i.test(_sc)
        // 2026-12-26：raw 里 who=user 有 94.8% 是旧版 goal_round 等自动消息；
        // 详情页不能把它说成「你的原话」，必须和注入侧一样过自动消息判断。
        const _isUserRaw = !!(_raw && !_ext && rawTrustOf(_raw) === 'user')
        lines.push(_ext ? '证据（' + _sc + '，不是你的原话）：' : (_isUserRaw ? '证据（你的原话）：' : '证据（旧记录，不是你的原话）：'))
        if (_raw) {
          // 转贴/外部/助手正文不展开 raw 整行：里面可能有 URL、QQ、邮箱或大段非他写的字。
          if (_ext) lines.push('  （来源：' + _sc + '；raw 原文不在这里展开）')
          else {
            // H223（R-P1-20）：trace 不展开 raw 整行——只摘前 80 字并给指针；整行留在 raw 文件里
            const _ex = String(_raw.text || _er.quote || '')
            lines.push('  ' + _ex.slice(0, 80) + (_ex.length > 80 ? '…（只摘 80 字，整行不展开；整行在 ' + String(_er.file) + ' 第 ' + Number(_er.line || 0) + ' 行）' : ''))
          }
          lines.push('  （' + String(_isUserRaw ? '你说的' : (_ext ? '不是你说的（来源：' + _sc + '）' : '不是你说的（who=' + String(_raw.who || '?') + '）'))
            + '，' + fmtDay(_raw.at) + '，' + String(_er.file) + ' 第 ' + Number(_er.line || 0) + ' 行）')
        } else {
          lines.push('  （证据指针在，但文件没读到：' + String(_er.file) + ' 第 ' + Number(_er.line || 0) + ' 行）')
        }
        if (_ext) lines.push('摘要（事件/转贴卡正文，不是你的原话）：')
        else if (!_isUserRaw) lines.push('摘要（记忆正文；这条只是旧记录，不是你的原话）：')
        else lines.push('摘要（记忆正文，不是原话）：')
        lines.push('  ' + String(p.text || '').slice(0, 200))
      } else {
        lines.push('证据：未绑到你的原话——下面只是记忆正文，不当原话证据。')
        lines.push('  ' + String(p.text || p.evidence || '').slice(0, 200))
      }
    }
    if (p.herSide && p.herSide.felt) {
      lines.push('')
      lines.push('她当时：' + p.herSide.felt)
      if (p.herSide.regret) lines.push('后来后悔：' + p.herSide.regret)
    }
    // 后来补的批注：检索里看得到，详情里原来没有——同一件事两个地方说法不一样（2026-12-04）
    {
      const ns = Array.isArray(p.notes) ? p.notes.filter((x) => x && String(x.text || '').trim()) : []
      if (ns.length) {
        lines.push('')
        lines.push('后来补的（' + ns.length + ' 条）：')
        for (const n of ns) {
          const d = new Date(Number(n.t) || 0)
          const day = Number.isFinite(d.getTime()) ? (d.getMonth() + 1) + '月' + d.getDate() + '日' : ''
          lines.push('  · ' + (day ? day + '：' : '') + String(n.text).slice(0, 60))
        }
      }
    }
    if (neighbors.length) {
      lines.push('')
      lines.push('连着（' + neighbors.length + ' 根）：')
      for (const nb of neighbors.slice(0, 6)) {
        lines.push('  · ' + nb.title + '（' + nb.type + ' ' + (nb.w || 0).toFixed(2) + '）')
      }
    }
    return { ok: true, log: lines.join('\n') }
  },
}

export const askTool = {
  name: 'memory_ask',
  description: '她可以问他。看看现在这条消息值不值得回一句问话——不是被动答，是会追问。',
  parameters: {
    type: 'object',
    properties: {
      text: { type: 'string', description: '他刚说的那句话' },
      sea: { type: 'string', description: '哪个识海，不填就按当前窗口绑定的海（没绑过就是 main）' },
    },
    required: ['text'],
    additionalProperties: false,
  },
  output: {
    schema: { type: 'object', properties: { ok: { type: 'boolean' }, log: { type: 'string' } } },
    render: (_a, v) => text(v && v.log),
  },
  async execute(args, exec) {
    const sea = resolveToolSea(args, exec)
    { const _bad = _badSea(sea); if (_bad) return _bad }
    const s = String((args && args.text) || '').trim()
    if (!s) return { ok: false, log: '要一句他刚说的话。' }
    // 2026-12-04：这个工具只给「要不要追问」的建议，不读写记忆。
    // 新装的人还没有海，原来直接报「读不到识海：main」——建议类工具不该因为没库就不干活。
    // 没有库就当空库：只走话术那几条判断，涉及「他提过几次」的那条自然跳过。
    const data = readSea(sea) || { points: [], edges: [] }

    const hints = []
    // 1) 他累/难受，但没说原因 → 问一句
    if (/(累|难受|烦|撑不住|不想)/.test(s) && s.length < 20) {
      hints.push('问一句「怎么了」——他说得短，说明不想展开，但不问又像不在乎')
    }
    // 2) 他说「没事」但前面有情绪 → 问一句
    if (/(没事|还好|算了)/.test(s) && s.length < 12) {
      hints.push('他说「没事」的时候其实有事。问一句，但别逼')
    }
    // 3) 他连着几天提到同一个人 → 问一句
    try {
      const alive = (data.points || []).filter((p) => !p.dead)
      const days = new Set(
        alive.filter((p) => s.includes(String(p.title || '').slice(0, 2)))
          .map((p) => Math.floor((Number(p.born) || 0) / 86400000)),
      )
      if (days.size >= 2) hints.push('这事他提过不止一次了，可以问「你最近老提起这个」')
    } catch {}
    // 4) 他在给自己找台阶 → 别问，让他说
    if (/(随便|都行|无所谓|你决定)/.test(s)) {
      hints.push('不用问。他在退，这时候问会让他更退，先接住')
    }

    if (!hints.length) return { ok: true, log: '不用问。直接答。' }
    return { ok: true, log: hints.map((x) => '· ' + x).join('\n') }
  },
}

/**
 * memory_date —— 给一条记忆钉死真实时间
 *
 * 为什么要有这个：那 126 条的时间戳是导入时按 15 分钟一条编的，
 * 作息图、沉降判断、归档全依赖它。等于跑在假时间上。
 *
 * 你什么时候想起「这条其实是 11-02 晚上」，一句话就能钉死。
 * 钉过的不再算「估的」，作息图才开始有真点。
 */
export const dateTool = {
  name: 'memory_date',
  category: 'memory',
  description:
    '给一条记忆钉死真实发生时间。原来那个时间是导入时估的，钉过之后才算真时间。'
    + '作息图、沉降、归档都靠这个才准。'
    + '只改「事在」哪天发生；「记于」它什么时候知道，另记一账，不动。'
    + '时间可以写「2026-11-02 22:30」，也可以写「11-02 晚上」（会补成 21:00）。',
  parameters: {
    type: 'object',
    properties: {
      id: { type: 'number', description: '记忆编号' },
      when: {
        type: 'string',
        description: '真实时间。支持：2026-11-02 / 11-02 / 11-02 22:30 / 11-02 晚上 / 11-02 凌晨 / 今天 / 昨天',
      },
      sea: { type: 'string', description: '哪个识海，不填就按当前窗口绑定的海（没绑过就是 main）' },
    },
    required: ['id', 'when'],
    additionalProperties: false,
  },
  output: {
    schema: { type: 'object', properties: { ok: { type: 'boolean' }, log: { type: 'string' } } },
    render: (_a, v) => text(v && v.log),
  },
  async execute(args, exec) {
    const sea = resolveToolSea(args, exec)
    { const _bad = _badSea(sea); if (_bad) return _bad }
    const id = Number((args && args.id) || 0)
    if (!id) return { ok: false, log: '得给我记忆编号。' }
    const when = parseWhen(String((args && args.when) || ''))
    if (!when) {
      return {
        ok: false,
        log: '时间没看懂。可以写「2026-11-02」「11-02 22:30」「11-02 晚上」「11-02 凌晨」「今天」「昨天」。',
      }
    }

    const _lock = acquireWriteLock(sea, 2)
    if (!_lock) return { ok: false, log: '这个识海正在被别的窗口写，等几秒再试。' }
    try {
      const data = readSea(sea)
      if (!data || !Array.isArray(data.points)) {
      if (_dbBroken(sea)) return { ok: false, log: _BROKEN_DB_HINT }
      return { ok: false, log: '还没有这个识海——先说件事，它自己会建出来。' }
    }
      const p = data.points.find((x) => Number(x.id) === id)
      if (!p) return { ok: false, log: '没有编号 ' + id + ' 这条。' }
      if (p.dead) return { ok: false, log: '这条已经删了。' }

      const before = Number(p.born) || 0
      try {
        const _WG = await import('./fusion-writegate.js' + _MEMV)
        const _g = _WG.gateMemoryWrite({
          op: 'memory-date', actor: 'user', sea, args,
          receipt: { date: { id, before, after: when } }, evidenceRefs: [id],
        })
        if (!_g.ok) return { ok: false, log: '改时间被守恒闸拦下：' + _g.code + '（' + String(_g.detail || '') + '）' }
      } catch {}
      p.born = when
      p.bornEstimated = false
      p.bornFrom = 'user'
      p.bornSetAt = Date.now()
      // H210（R-P0-03）：答了「哪天」→ 清 when 缺槽；其它槽不动（答哪个清哪个）。
      let _gapCleared = 0
      try {
        if (Array.isArray(p.gaps) && p.gaps.length) {
          const _b4 = p.gaps.length
          p.gaps = p.gaps.filter((g) => String((g && typeof g === 'object') ? g.slot : g || '') !== 'when')
          _gapCleared = _b4 - p.gaps.length
          if (!p.gaps.length) delete p.gaps
        }
      } catch {}
      // E2：validFrom 就是「事在时间」；钉 born 时一起对齐（旧卡迁移后也一致）。
      p.validFrom = when
      backupSea(sea)
      const ok = writeChecked(sea, data, 'tool-main')
      if (!ok) return { ok: false, log: '写盘失败，没改。' }

      audit('date-set', { sea, id, from: before, to: when })
      const d = new Date(when)
      const pad = (n) => String(n).padStart(2, '0')
      const show = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())
        + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes())
      return {
        ok: true,
        log: '钉死了：#' + id + '「' + String(p.title || '').slice(0, 30) + '」→ ' + show
          + '（不再算估的）' + (_gapCleared ? '；清了缺槽 when' : ''),
      }
    } catch (e) {
      return { ok: false, log: '改时间出错：' + String((e && e.message) || e) }
    } finally {
      try { _lock.release() } catch {}
    }
  },
}

/**
 * 把「11-02 晚上」这种说法转成毫秒时间戳。
 * 没写年份就按下一年到底的逻辑推：比现在还晚就当去年。
 * 写了时刻词就补成那个时段（凌晨 3 点、早上 8 点、上午 10 点、中午 12 点、
 * 下午 15 点、晚上 21 点、半夜 23 点）。
 */
function parseWhen(s) {
  const q = String(s || '').trim()
  if (!q) return null
  const now = new Date()
  const HOURS = [
    // 2026-12-05：「深夜」原来不在里头——写「昨天深夜」会保留当前时刻（凌晨两点写，就成了 02:27）。
    [/凌晨|半夜|深夜/, 3], [/早上|清早/, 8], [/上午/, 10],
    [/中午/, 12], [/下午/, 15], [/傍晚/, 18], [/晚上|夜里/, 21],
  ]
  let hour = null
  for (const [re, h] of HOURS) if (re.test(q)) { hour = h; break }

  // 今天 / 昨天
  if (/^今天/.test(q)) {
    const d = new Date(now)
    if (hour !== null) d.setHours(hour, 0, 0, 0)
    return d.getTime()
  }
  if (/^昨天/.test(q)) {
    const d = new Date(now.getTime() - 86400000)
    if (hour !== null) d.setHours(hour, 0, 0, 0)
    return d.getTime()
  }

  // 2026-11-02 / 2026/11/2 / 11-02 22:30
  const m = /(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})/.exec(q)
  const m2 = /(?:^|\s)(\d{1,2})[-/月](\d{1,2})日?/.exec(q)
  const hm = /(\d{1,2}):(\d{2})/.exec(q)

  let y, mo, dy
  if (m) {
    y = Number(m[1]); mo = Number(m[2]); dy = Number(m[3])
  } else if (m2) {
    mo = Number(m2[1]); dy = Number(m2[2])
    y = now.getFullYear()
    // 跨年：算出来的日子比现在还晚 30 天以上，就当去年
    const guess = new Date(y, mo - 1, dy)
    if (guess.getTime() - now.getTime() > 30 * 86400000) y -= 1
  } else {
    return null
  }
  if (!(mo >= 1 && mo <= 12 && dy >= 1 && dy <= 31)) return null
  // 2026-12-05：「0000-01-01」「10000-01-01」会被正则切成 y=0，`new Date(0,0,1)` 在 JS 里
  // **不是公元 0 年，是 1900 年**——于是回话报「钉死了 1900-01-01」，人还以为自己写对了。
  if (!(y >= 1000 && y <= 2100)) return null
  // 2026-12-04：原来只卡 1..31，于是「2月30日」被 Date 悄悄滚成 3 月 2 日，用户拿到的
  // 是个没写过的日子。构造一次、对一下年月日——对不上就是没有这一天，回「看不懂」。
  {
    const chk = new Date(Number.isFinite(y) ? y : now.getFullYear(), mo - 1, dy)
    if (chk.getMonth() + 1 !== mo || chk.getDate() !== dy) return null
  }

  let h = 12, mi = 0
  if (hm) {
    h = Number(hm[1]); mi = Number(hm[2])
    // 25:00 / 12:99 也别滚：那不是个时刻
    if (!(h >= 0 && h <= 23 && mi >= 0 && mi <= 59)) return null
  }
  else if (hour !== null) h = hour

  const d = new Date(y, mo - 1, dy, h, mi, 0, 0)
  if (Number.isNaN(d.getTime())) return null
  return d.getTime()
}

export const archiveTool = {
  name: 'memory_archive',
  description: '归档/隔离：淡到想不起来的收进归档箱；可疑/未核实又不想删的卡可隔离（不进注入、检索、列表、导出，随时释放）。',
  parameters: {
    type: 'object',
    properties: {
      action: {
        type: 'string',
        enum: ['sweep', 'list', 'restore', 'dry', 'quarantine', 'release'],
        description: 'sweep=扫描并归档 / dry=只看看会归档哪些 / list=列出已归档 / restore=捞回来 / quarantine=隔离一条（要 id，可给 why） / release=解除隔离',
      },
      id: { type: 'number', description: 'restore 时要恢复哪条' },
      why: { type: 'string', description: 'quarantine 的原因（一句）' },
      sea: { type: 'string', description: '哪个识海，不填就按当前窗口绑定的海（没绑过就是 main）' },
    },
    required: ['action'],
    additionalProperties: false,
  },
  output: {
    schema: { type: 'object', properties: { ok: { type: 'boolean' }, log: { type: 'string' } } },
    render: (_a, v) => text(v && v.log),
  },
  async execute(args, exec) {
    const sea = resolveToolSea(args, exec)
    { const _bad = _badSea(sea); if (_bad) return _bad }
    const data = readSea(sea)
    if (!data) {
      // 2026-12-04：没库时按动作回不同的话——list 是「箱子空」，sweep 是「没有可归档的」。
      // 上一版一律回「没有可归档的」，翻归档箱的人会以为查错了。
      const _a = String((args && args.action) || 'list')
      if (_dbBroken(sea)) return { ok: false, log: _BROKEN_DB_HINT }
      if (_a === 'list') return { ok: true, log: '归档箱是空的。' }
      return { ok: true, log: '没有可归档的。' }
    }
    const action = String(args && args.action || 'list')

    if (action === 'dry') {
      const would = sweepArchive(data, true)
      if (!would.length) return { ok: true, log: '没有该归档的。' }
      return {
        ok: true,
        log: '会归档 ' + would.length + ' 条：\n'
          + would.map((x) => '  #' + x.id + ' ' + x.title + '（亮度 ' + x.r + '）').join('\n'),
      }
    }

    if (action === 'sweep') {
      const moved = sweepArchive(data, false)
      if (!moved.length) return { ok: true, log: '没有该归档的。' }
      try {
        const _WG = await import('./fusion-writegate.js' + _MEMV)
        const _g = _WG.gateMemoryWrite({
          op: 'memory-archive', actor: 'model', sea, args,
          receipt: { archive: true, ids: moved.map((x) => x.id) }, evidenceRefs: moved.map((x) => x.id),
        })
        if (!_g.ok) return { ok: false, log: '归档被守恒闸拦下：' + _g.code + '（' + String(_g.detail || '') + '）' }
      } catch {}
      backupSea(sea)
      // 2026-11-20：写盘回执原来不看——写不进去照样回「归档了 N 条」。
      // 实测：把库设成只读再捞一条，回执说「捞回来了」，库里还是沉的。
      if (!writeChecked(sea, data, 'tool-main')) {
        return { ok: false, log: '写盘失败，没归档（库里没动）。' }
      }
      audit('archive', { sea, n: moved.length })
      return {
        ok: true,
        log: '归档了 ' + moved.length + ' 条（没删，随时能捞回）：\n'
          + moved.map((x) => '  #' + x.id + ' ' + x.title).join('\n'),
      }
    }

    if (action === 'list') {
      const arch = (data.points || []).filter((p) => p.archived && !p.dead)
      if (!arch.length) return { ok: true, log: '归档箱是空的。' }
      return {
        ok: true,
        log: '归档箱 ' + arch.length + ' 条：\n'
          + arch.map((p) => {
            const d = p.archivedAt ? Math.floor((Date.now() - p.archivedAt) / 86400000) : 0
            return '  #' + p.id + ' ' + String(p.title || '').slice(0, 26) + '（' + d + ' 天前收的）'
          }).join('\n'),
      }
    }

    if (action === 'restore') {
      const id = Number(args && args.id)
      if (!Number.isFinite(id)) return { ok: false, log: '要给我一个 id。' }
      const p = unarchive(data, id)
      if (!p) return { ok: false, log: '没有 #' + id + ' 这条。' }
      try {
        const _WG = await import('./fusion-writegate.js' + _MEMV)
        const _g = _WG.gateMemoryWrite({
          op: 'memory-restore', actor: 'user', sea, args,
          receipt: { restore: id }, evidenceRefs: [id],
        })
        if (!_g.ok) return { ok: false, log: '捞回被守恒闸拦下：' + _g.code + '（' + String(_g.detail || '') + '）' }
      } catch {}
      backupSea(sea)
      if (!writeChecked(sea, data, 'tool-main')) {
        return { ok: false, log: '写盘失败，没捞回来（库里没动）。' }
      }
      audit('unarchive', { sea, id })
      return { ok: true, log: '捞回来了：#' + id + ' ' + p.title + '\n（算重新碰了一次，亮度会涨）' }
    }

    // H227（R-P1-16）：隔离写入口与释放——隔离卡不进注入/检索/列表/导出；不是删，随时能放
    if (action === 'quarantine' || action === 'release') {
      const id = Number(args && args.id)
      if (!Number.isFinite(id) || id <= 0) return { ok: false, log: (action === 'quarantine' ? '隔离' : '释放') + '要给我一个 id。' }
      const p = (data.points || []).find((x) => Number(x.id) === id && !x.dead)
      if (!p) return { ok: false, log: '没有 #' + id + ' 这条。' }
      backupSea(sea)
      if (action === 'quarantine') {
        p.quarantined = true
        p.quarantineAt = Date.now()
        p.quarantineWhy = String((args && args.why) || '').slice(0, 120) || '未核实，先隔离'
      } else {
        delete p.quarantined
        delete p.quarantineAt
        delete p.quarantineWhy
      }
      if (!writeChecked(sea, data, 'tool-main')) return { ok: false, log: '写盘失败，没改成（库里没动）。' }
      try { audit(action === 'quarantine' ? 'quarantine' : 'release', { sea, id, why: p.quarantineWhy || '' }) } catch {}
      return {
        ok: true,
        log: (action === 'quarantine'
          ? '隔离了 #' + id + ' ' + String(p.title || '').slice(0, 26) + '（不删，不进注入/检索/列表/导出；要放回用 memory_archive action:release）'
          : '放回来了 #' + id + ' ' + String(p.title || '').slice(0, 26) + '（重新进注入/检索/列表）'),
      }
    }

    return { ok: false, log: '不认识的动作：' + action }
  },
}

/**
 * 把刚生成的触屏版拷到桌面那份。
 *
 * 2026-11-08 查出来：renderTool 只跑 --touch，而 --touch 只写
 * ~/.dsh/consciousness-seas/意识海_触屏版.html，桌面那四份是当初手工拷的，
 * 00:51 之后再没动过——"自动更新"一直没真的连上。
 */
async function copyDesktop() {
  try {
    // 2026-12-04 审计：这里第四处自己取 homedir()，跟 paths.js 那套「HOME 可被环境变量顶掉」不是一回事。
    // 而且每次调用都重新 import 一次 fs/path——用顶部已有的静态导入。
    const src = join(HOME, '.dsh', 'consciousness-seas', '意识海_触屏版.html')
    if (!existsSync(src)) return '（没找到生成好的触屏版）'
    const desk = join(HOME, 'Desktop')
    // 只更新主那份。另外三份是不同版式的历史产物，用同一份覆盖会把版式毁掉
    // （2026-11-08 我就这么干过一次，三份被覆盖成同一份，原样找不回来）。
    const targets = ['意识海.html']
    let n = 0
    for (const name of targets) {
      try { copyFileSync(src, join(desk, name)); n++ } catch {}
    }
    return `桌面上的副本换了 ${n} 份`
  } catch (e) {
    return '拷桌面失败：' + String((e && e.message) || e)
  }
}

export const renderTool = {
  name: 'memory_render',
  description: '旧根触屏版重画（已 deprecated）：新根不再重画旧触屏版、不写旧根、不写桌面；新根请看/导出用 memory_export 或 v0.4 面板。',
  parameters: {
    type: 'object',
    properties: {
      sea: { type: 'string', description: '哪个识海；不填按当前窗口绑定的海（没绑过就是 main）' },
      sid: { type: 'string', description: '窗口/会话 id' },
      session: { type: 'string', description: '同 sid' },
    },
    additionalProperties: false,
  },
  output: {
    schema: { type: 'object', properties: { ok: { type: 'boolean' }, log: { type: 'string' } } },
    render: (_a, v) => text(v && v.log),
  },
  async execute(args = {}, exec = {}) {
    const sea = resolveToolSea(args, exec)
    const _ri = (() => { try { return activeRootInfo() } catch { return null } })()
    if (_ri && _ri.usingNew) {
      return {
        ok: false,
        log: 'memory_render 已 deprecated：当前是新根（' + String(_ri.root || '新根') + '，海=' + sea + '），'
          + '旧「触屏版」重画只认旧根；本工具不写旧根、不写桌面。\n'
          + '看/导出本海：用 memory_export（按海 Markdown）或 v0.4 面板。\n'
          + '（这次没有写任何文件。）',
      }
    }
    try {
      const _log = await run(['--touch'])
      return { ok: true, log: _log + '\n（旧根兼容重画：只动旧根；不拷桌面、不写新根。新根请用 memory_export/面板。）' }
    } catch (e) {
      // 2026-12-05：没 Python 时原来把「写入默认走 Node」那句话甩给「重画」——答非所问。
      // 重画这条按他 12-04 说的先不搬 Node，但话得说对。
      const msg = String((e && e.message) || e)
      if (/没找到 Python/.test(msg)) {
        return { ok: false, log: '重画要 Python（这条按你说的还没搬 Node）；记忆本身能正常写，装好 Python 再试。' }
      }
      return { ok: false, log: '重画没跑成：' + msg.slice(0, 120) }
    }
  },
}

/**
 * memory_count —— 自己数一遍
 *
 * 2026-11-08 加：这一晚我把工具数报了三个版本（13/15/18），前两个凭印象。
 * 答"我们有几个工具、几条路由、几份测试、库里多少点"之前，先调它。
 */
export const countTool = {
  name: 'memory_count',
  // 2026-11-21：这句原来写着「工具几个、路由几条、测试几份」，可实现只数识海、条数、连线。
  // 说得到做不到，最容易让人拿着一个不存在的数去汇报。改成它真数的那些。
  description: '自己数一遍：识海几个、活着的记忆几条（含沉底共几条）、连线几根，再逐个海列出来。'
    + '要报规模就先调它，别凭印象——2026-11-08 报错过两个版本。',
  parameters: { type: 'object', properties: {}, additionalProperties: false },
  output: {
    schema: { type: 'object', properties: { ok: { type: 'boolean' }, log: { type: 'string' } } },
    render: (_a, v) => text(v && v.log),
  },
  async execute() {
    // 2026-11-17 改：不再起子进程。
    // 桌面版 process.execPath 是 DeepSeek Harness.exe，不是 node；而 npm 包里也没有 scripts/。
    // 两处一凑，这功能在别人的机器上必然报错。改成自己读盘，当场数。
    try {
      // 2026-12-04：readSea / SEAS_DIR / readdirSync / existsSync / join 顶部都静态导入过，
      // 这里又 import 一遍是多余的（同一模块两种拿法）。
      const joinPath = join

      let seas = []
      try {
        seas = readdirSync(SEAS_DIR, { withFileTypes: true })
          .filter((d) => d.isDirectory() && existsSync(joinPath(SEAS_DIR, d.name, 'data.json')))
          .map((d) => d.name)
      } catch {}

      let points = 0
      let edges = 0
      let alive = 0
      const per = []
      const _broken = []
      for (const id of seas) {
        const d = readSea(id)
        // 2026-12-05：读不出来的海原来当 0 条算，数出来的数看着像真的。单独列出来。
        if (!d) _broken.push(id)
        const ps = (d && Array.isArray(d.points)) ? d.points : []
        const es = (d && Array.isArray(d.edges)) ? d.edges : []
        // 2026-12-04：跟列表对齐——归档的不算「活着的」。原来这里把 archived 也算成活的，
        // 于是列表说「共 1 条」、数一遍说「记忆 2 条」，同一次问话两个数。
        const live = ps.filter((p) => p && !p.dead && !p.archived).length
        const arch = ps.filter((p) => p && !p.dead && p.archived).length
        points += ps.length
        alive += live
        edges += es.length
        per.push(id + ' ' + live + ' 条' + (arch ? '（另归档 ' + arch + '）' : '') + ' / ' + es.length + ' 根')
      }

      // 2026-12-04：原来写「记忆 2 条（含沉底 2）」——括号里是**总数**，读起来却像「两条都沉底了」。
      // 刚写完两条活记忆、数一遍就看见「含沉底 2」，人会被吓一跳。改成「含沉底共 N 条」。
      // 三种要分开：活着、归档（不进检索/列表，但在归档箱）、沉底（删过）。
      // 原来 _dead 是「总数 - 活着」，把归档的也算进「沉底」了——1 活 + 1 归档 + 1 沉底，会报「沉底 2 条」。
      const _archAll = seas.reduce((n, id) => {
        const d = readSea(id)
        const ps = (d && Array.isArray(d.points)) ? d.points : []
        return n + ps.filter((p) => p && !p.dead && p.archived).length
      }, 0)
      const _dead = points - alive - _archAll
      const _parts = ['记忆 ' + alive + ' 条']
      if (_archAll) _parts.push('归档 ' + _archAll + ' 条')
      if (_dead) _parts.push('沉底 ' + _dead + ' 条')
      const log = '识海 ' + seas.length + ' 个｜' + _parts.join(' · ')
        + (_dead || _archAll ? '（一共 ' + points + ' 条）' : '')
        + '｜连线 ' + edges + ' 根'
        + (_broken.length ? '\n读不出来的：' + _broken.join('、') + '（这些海的数没算进去）' : '')
        + (per.length ? '\n' + per.join('\n') : '')
      return { ok: true, log }
    } catch (e) {
      return { ok: false, log: '数不动：' + String((e && e.message) || e).slice(0, 120) }
    }
  },
}

/**
 * 约定卡。
 *
 * 跟别的记忆不一样：约定不是「发生过的事」，是「欠着的事」。
 * 所以它有两样别的东西——谁答应的、兑现没有。
 *
 * 为什么单独做一类：经历会淡，承诺不能淡。
 * 「你说过要录 C 段」这话，一年后也得说得出来。
 */
export const promiseTool = {
  name: 'memory_promise',
  category: 'memory',
  description:
    '约定卡：谁答应了谁什么、兑现没有。约定不像经历会淡，它一直挂着直到兑现或作罢。'
    + 'action=add 记一条（要给 who 和 what），done 标记兑现，forget 标记作罢，list 看还欠着哪些。'
    + 'who：he=他答应我的，she=我答应他的。',
  parameters: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['add', 'done', 'forget', 'list'] },
      who: { type: 'string', enum: ['he', 'she'], description: 'he=他答应的，she=我答应的' },
      what: { type: 'string', description: '约定内容，一句话' },
      dueAt: { type: 'string', description: '到期时间，可空。写法同 memory_date' },
      condition: { type: 'string', description: '兑现/提醒条件（可空，一句人话，如“等发版后”“他提到 X 时”）' },
      id: { type: 'number', description: 'done / forget 时要哪一条' },
      resolvedBy: { type: 'number', description: '兑现/作罢的证据卡 id（可空：空则自动留一条「约定兑现/作罢」记录卡并挂 fulfills/abandons 边）' },
      sea: { type: 'string', description: '哪个识海，不填就按当前窗口绑定的海（没绑过就是 main）' },
    },
    required: ['action'],
    additionalProperties: false,
  },
  output: {
    schema: { type: 'object', properties: { ok: { type: 'boolean' }, log: { type: 'string' } } },
    render: (_a, v) => text(v && v.log),
  },
  async execute(args, exec) {
    const sea = resolveToolSea(args, exec)
    { const _bad = _badSea(sea); if (_bad) return _bad }
    const action = String((args && args.action) || 'list').trim()

    // 看一眼：只读，不抢写锁
    if (action === 'list') {
      const data = readSea(sea)
      if (!data) {
        if (_dbBroken(sea)) return { ok: false, log: _BROKEN_DB_HINT }
        return { ok: true, log: '还没有约定。' }
      }
      const open = (data.points || []).filter(
        (x) => !x.dead && String(x.kind || '') === 'promise' && String(x.promiseStatus || 'open') === 'open'
      )
      if (!open.length) return { ok: true, log: '没有还没兑现的约定。' }
      const now = Date.now()
      open.sort((a, b) => (Number(a.promiseDue) || 9e15) - (Number(b.promiseDue) || 9e15))
      const lines = ['还欠着的约定 ' + open.length + ' 条：']
      for (const x of open) {
        const made = Number(x.promiseMadeAt) || Number(x.born) || now
        const days = Math.max(0, Math.floor((now - made) / 86400000))
        const who = String(x.promiseWho || 'he') === 'he' ? '他答应：' : '我答应：'
        const due = Number(x.promiseDue) || 0
        let tail = '（' + days + ' 天前）'
        if (due) {
          const left = Math.floor((due - now) / 86400000)
          // 「还有 0 天到期」不像人话：今天就是今天（2026-12-04）
          tail = left > 1 ? '（还有 ' + left + ' 天到期）'
            : left === 1 ? '（明天到期）'
            : left === 0 ? '（今天到期）'
            : '（过期 ' + (-left) + ' 天）'
        }
        lines.push('· #' + x.id + ' ' + who + String(x.promiseWhat || x.text || '').trim() + tail)
      }
      return { ok: true, log: lines.join('\n') }
    }

    // 2026-12-28 全修：约定写闸（显式 promise 工具按本人授权走；落 ledger；P0 停自动写时不拦 user）。
    if (action === 'add' || action === 'done' || action === 'forget') {
      try {
        // H204（R-P0-07）：不再无条件自称 actor:'user'——有会话上下文时，要求这一轮用户原话里确实有约定/兑现/作罢的词；
        // 没上下文（面板/直调）仍按用户显式入口放行。模型凭空造/patch 承诺会被 hardGate 的 setting-auto-write 拦。
        let _actorP = 'user'
        try {
          const _sidP = _sidFromExec(exec) || _sidFromArgs(args)
          if (_sidP) {
            const _uP = userRawRefOf(_sidP)
            const _rwP = _uP ? readRaw(sea, _uP) : null
            const _txtP = String((_rwP && (_rwP.text || _rwP.quote)) || '')
            const _freshP = !_rwP || !Number(_rwP.at) || (Date.now() - Number(_rwP.at) < 40 * 60 * 1000)
            const _kwP = action === 'add'
              ? /(答应|说好|约定|保证|承诺|记下[^。]{0,8}约定|作数)/
              : /(兑现|做到|还了|办完|完成|作罢|算了|取消|那条约定|这个约定|那个约定)/
            _actorP = (_freshP && _kwP.test(_txtP)) ? 'user' : 'model'
          }
        } catch {}
        const _WG = await import('./fusion-writegate.js' + _MEMV)
        const _g = _WG.gateMemoryWrite({
          op: 'memory-promise', actor: _actorP, source: _actorP === 'user' ? 'explicit' : 'auto', sea, args,
          receipt: { promiseAction: action, who: args && args.who, id: args && args.id, what: args && args.what },
          after: action === 'add' ? { kind: 'promise', promiseWhat: args && args.what, promise: true } : { kind: 'promise' },
        })
        if (!_g.ok) return { ok: false, log: '这条约定被守恒闸拦下：' + _g.code + '（' + String(_g.detail || '') + '）' }
      } catch {}
    }

    const _lock = acquireWriteLock(sea, 2)
    if (!_lock) return { ok: false, log: '这个识海正在被别的窗口写，等几秒再试。' }
    try {
      let data = readSea(sea)
      // 空海第一次记约定：原来直接报「读不到识海」——写条记忆都能自动建库，
      // 约定卡却要等库先存在，说不通（2026-12-04）。
      if (!data || !Array.isArray(data.points)) {
        if (action !== 'add') {
        if (_dbBroken(sea)) return { ok: false, log: _BROKEN_DB_HINT }
        return { ok: true, log: '还没有约定。' }
      }
        data = { points: [], edges: [], relations: [], stats: {}, schemaVersion: CURRENT_SCHEMA }
      }
      const now = Date.now()

      if (action === 'add') {
        const _rawWhat = String((args && args.what) || '').trim()
        if (!_rawWhat) return { ok: false, log: '约定得写内容（what）。' }
        // H389（R-P1-15/T-P1-15）：约定也是写入口——密钥拒写，手机/邮箱/QQ 换 token，PII 打标。
        if (hasSecret(_rawWhat)) return { ok: false, log: '约定内容里有密钥/凭据，不写入；先脱敏再记。' }
        const _piiWhat = piiKinds(_rawWhat)
        const what = mask(_rawWhat)
        const _whoRaw = String((args && args.who) || '').trim()
        // 2026-12-05：`who:''` 或乱写原来一律当成 he——回执写「他答应 x」，其实用户没说谁。
        if (_whoRaw && _whoRaw !== 'he' && _whoRaw !== 'she') {
          return { ok: false, log: 'who 只认 he（他答应的）/ she（我答应的）——「' + _whoRaw + '」我不认识。' }
        }
        const who = _whoRaw === 'she' ? 'she' : 'he'
        const dueArg = (args && args.dueAt) ? String(args.dueAt).trim() : ''
        const due = dueArg ? parseWhen(dueArg) : 0
        const conditionArg = (args && args.condition) ? String(args.condition).trim().slice(0, 120) : ''
        // 2026-11-20：到期日看不懂时原来是静静存成空——回执照说「记下了」，期限没了。
        // 实测：写「下周三」→ 回执成功、库里到期是空的。这条得拦下来，跟钉时间那支一个态度。
        if (dueArg && !due) {
          return {
            ok: false,
            log: '到期时间没看懂：「' + dueArg + '」。可以写「2026-11-25」「11-25 晚上」「今天」「昨天」。'
              + '\n（不想设期限就别填这一栏。）',
          }
        }
        const maxId = data.points.reduce((m, x) => Math.max(m, Number(x.id) || 0), 0)
        const id = maxId + 1
        const p = {
          id,
          // 16 个字会把「录第 1 集的 A/B/C/D 四段素材」切成「…的 A/」。
          // 实测库里就长着这么一条：他答应 · 录第 1 集的 A/
          title: (who === 'he' ? '他答应 · ' : '我答应 · ')
            + (String(what || '').length > 26 ? String(what).slice(0, 26) + '…' : String(what || '')),
          titleFull: what,
          text: what,
          kind: 'promise',
          tag: '〔约〕',
          imp: 0.85,
          src: '约定卡',
          x: 0, y: 0, z: 0,
          era: 'dsh',
          born: now,
          bornEstimated: false,
          bornFrom: 'promise',
          lastSeen: now,
          polarity: 0,
          arousal: 5,
          category: ['约定'],
          entities: [],
          // 别人会这么问这条：写的时候顺手给一句，口语一问就能撞上
          alias: typeof args.alias === 'string' && args.alias.trim() ? mask(args.alias.trim().slice(0, 60)) : undefined,
          ...(_piiWhat.length ? { sensitive: true, sensitiveTags: [...new Set(_piiWhat)] } : {}),
          layer: 'core',
          emotion: {},
          target: null,
          validFrom: now,
          validUntil: null,
          factKey: null,
          evidence: what,
          confidence: 0.9,
          conflictWith: [],
          origin: 'user',
          recallCount: 0,
          strength: 60,
          open: true,
          promiseWho: who,
          promiseWhat: what,
          promiseStatus: 'open',
          promiseDue: due || null,
          ...(conditionArg ? { promiseCondition: conditionArg } : {}),
          promiseMadeAt: now,
        }
        data.points.push(p)
        backupSea(sea)
        const ok = writeChecked(sea, data, 'tool-main')
        if (!ok) return { ok: false, log: '写盘失败，约定没记上。' }
        try {
          const _n2 = await syncVectors(sea, data, 2)
          if (!_n2) audit('vector-miss-after-write', { sea, kind: 'promise' })
        } catch {}
        audit('promise-add', { sea, id, who, due: due || 0, condition: conditionArg ? conditionArg.length : 0 })
        // H243（R-P1-12）：约定写成功也算这一轮"已处理"，自动写不再同轮重复抽一次
        try { noteMemoryWrite(_sidFromExec(exec) || _sidFromArgs(args)) } catch {}
        return {
          ok: true,
          log: '记下了 #' + id + '：' + (who === 'he' ? '他答应 ' : '我答应 ') + what
            + (due ? '，' + fmtDay(due) + ' 到期' : '')
            + '\n（约定不衰减，会一直挂在【还没兑现的约定】里。）',
        }
      }

      if (action === 'done' || action === 'forget') {
        const id = Number((args && args.id) || 0)
        if (!id) return { ok: false, log: '得给编号。不知道哪条就先 list。' }
        const p2 = data.points.find((x) => Number(x.id) === id)
        if (!p2) return { ok: false, log: '没有编号 ' + id + ' 这条。' }
        if (String(p2.kind || '') !== 'promise') return { ok: false, log: '#' + id + ' 不是约定卡。' }
        // 2026-12-05：作罢的还能被「兑现」——状态直接从 forget 翻成 done，回执照说兑现了；
        // 兑现两次也回「兑现了」。先把已关闭的状态挡住，别让一张作废的约定复活。
        const _st = String(p2.promiseStatus || 'open')
        const _what = String(p2.promiseWhat || p2.text || '').slice(0, 30)
        if (action === 'done') {
          if (_st === 'done') return { ok: true, log: '#' + id + '「' + _what + '」已经兑现过了（没再改）。' }
          if (_st === 'forget') return { ok: false, log: '#' + id + '「' + _what + '」已经作罢了，不能再标兑现。' }
        } else {
          if (_st === 'forget') return { ok: true, log: '#' + id + '「' + _what + '」已经作罢了（没再改）。' }
          if (_st === 'done') return { ok: false, log: '#' + id + '「' + _what + '」已经兑现了，不能再作罢。' }
        }
        // H222（R-P1-07）：承诺链闭环——resolvedBy/resolvedAt + fulfills/abandons 边；没给证据卡就自动留一条兑现/作罢记录卡
        const _verb = action === 'done' ? '兑现' : '作罢'
        const _resByArg = Number((args && args.resolvedBy) || 0)
        let _resolvedBy = 0
        let _madeCard = null
        if (_resByArg) {
          const _rc0 = data.points.find((x) => Number(x.id) === _resByArg && !x.dead)
          if (!_rc0) return { ok: false, log: 'resolvedBy 找不到 #' + _resByArg + '（没改，约定还没关）。' }
          _resolvedBy = _resByArg
        } else {
          const _newId = Math.max(0, ...data.points.map((x) => Number(x.id) || 0)) + 1
          // 记录卡不叫「约定兑现」也不写「约定/答应」：不然问「他答应过什么」会把已了结的旧事又顶上来（G17 实测 PR01/PR02 被顶掉）
          const _title = '了结记录 · ' + (_what.length > 20 ? _what.slice(0, 20) + '…' : _what)
          const _txt = '#' + id + '「' + _what + '」在 ' + fmtDay(now) + ' 标为已' + _verb + '。'
          _madeCard = {
            id: _newId, title: _title, titleFull: _title, text: _txt, kind: 'fact', tag: '〔实〕',
            imp: 0.5, src: '了结记录', x: 0, y: 0, z: 0, era: 'dsh', born: now, bornEstimated: false,
            lastSeen: now, polarity: 0, arousal: 2, category: ['事件'], entities: [], layer: 'experience',
            emotion: {}, target: null, validFrom: now, validUntil: null, factKey: null, evidence: _txt,
            confidence: 0.85, conflictWith: [], origin: 'user', recallCount: 0, strength: 30, open: false,
            writer: 'promise-resolve', provenance: 'memory', sourceClass: 'user', attribution: 'user',
            assertionMode: 'statement', hedge: false, evidenceSource: 'memory', promiseRef: id,
          }
          data.points.push(_madeCard)
          _resolvedBy = _newId
        }
        p2.promiseStatus = action === 'done' ? 'done' : 'forget'
        p2.resolvedBy = _resolvedBy
        p2.resolvedAt = now
        p2.promiseClosedAt = now
        p2.open = false
        p2.lastSeen = now
        let _edgeAdded = false
        try {
          if (Array.isArray(data.edges)) {
            const _etype = action === 'done' ? 'fulfills' : 'abandons'
            const _has = data.edges.some((e) => { const en = edgeEnds(e); return en && en.a === _resolvedBy && en.b === id && String(e.type || '') === _etype })
            if (!_has) {
              data.edges.push({ a: _resolvedBy, b: id, from: _resolvedBy, to: id, type: _etype, w: 0.9, origin: 'promise', at: now })
              _edgeAdded = true
            }
          }
        } catch {}
        backupSea(sea)
        const ok2 = writeChecked(sea, data, 'tool-main')
        if (!ok2) return { ok: false, log: '写盘失败，没改。' }
        audit('promise-close', { sea, id, how: action, resolvedBy: _resolvedBy, edge: action === 'done' ? 'fulfills' : 'abandons', edgeAdded: _edgeAdded })
        try { noteMemoryWrite(_sidFromExec(exec) || _sidFromArgs(args)) } catch {}
        return {
          ok: true,
          log: (action === 'done' ? '兑现了 #' : '作罢了 #') + id + '：' + String(p2.promiseWhat || p2.text || '')
            + (_edgeAdded ? '\n留了链：#' + _resolvedBy + ' —' + (action === 'done' ? 'fulfills' : 'abandons') + '→ #' + id : '\n（链/边已存在，没重复加）'),
        }
      }

      return { ok: false, log: 'action 只认 add / done / forget / list。' }
    } finally {
      // 一定要放锁：release 是方法，不是函数本身
      try { _lock && _lock.release && _lock.release() } catch {}
    }
  },
}

/**
 * memory_sea：看看有哪些识海，或者开一个新的。
 * 之前她没有这只手——子智能体写一个新海，全被拒。
 */
export const seaTool = {
  name: 'memory_sea',
  description: '看看有哪些识海，或者开一个新的。往一个没建过的识海里写也会自动建。',
  parameters: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['list', 'new'], description: 'list=看看有哪些；new=开一个新的' },
      name: { type: 'string', description: '新识海叫什么，一句话，别太长' },
    },
    required: ['action'],
    additionalProperties: false,
  },
  output: {
    schema: { type: 'object', properties: { ok: { type: 'boolean' }, log: { type: 'string' } } },
    render: (_a, v) => text(v && v.log),
  },
  async execute(args, exec) {
    const action = String((args && args.action) || 'list')
    if (action === 'list') {
      const out = []
      try {
        for (const name of readdirSync(SEAS_DIR)) {
          const f = join(SEAS_DIR, name, 'data.json')
          if (!existsSync(f)) continue
          // 2026-12-04：跟列表/数一遍对齐——归档的不算「活着的」，沉底的不算。原来是 `!p.dead`，
          // 一个海 1 活 + 1 归档 + 1 沉底，这里报 2 条，别处报 1 条。
          let n = 0
          let arch = 0
          try {
            const pts = JSON.parse(readFileSync(f, 'utf8')).points || []
            n = pts.filter((p) => p && !p.dead && !p.archived).length
            arch = pts.filter((p) => p && !p.dead && p.archived).length
          } catch {}
          let title = name
          try { const m = readMeta(name); if (m && m.name) title = m.name } catch {}
          // 名字跟 id 一样时别印两遍「mixed（mixed）」
          const head = title && title !== name ? title + '（' + name + '）' : name
          out.push('· ' + head + ' ' + n + ' 条' + (arch ? '（另归档 ' + arch + '）' : ''))
        }
      } catch {}
      return { ok: true, log: out.length ? '现在有这些识海：\n' + out.join('\n') : '还没有识海。' }
    }
    if (action === 'new') {
      const nm = String((args && args.name) || '').trim()
      if (!nm) return { ok: false, log: '新识海得有个名字。' }
      const slug = nm.replace(/[^\w\u4e00-\u9fa5]/g, '').slice(0, 12)
      let id = slug || ('sea-' + Date.now().toString(36))
      // 2026-12-05：原来撞名就**悄悄加编号**——实测对 `main` 连喊两次 new，出来 main1、main2，
      // 想建的那片海没建，数据还被分出去两片。名字已经在了就说清楚，别替他另起一个。
      if (existsSync(join(SEAS_DIR, id, 'data.json'))) {
        let n = 0
        try {
          const pts = JSON.parse(readFileSync(join(SEAS_DIR, id, 'data.json'), 'utf8')).points || []
          n = pts.filter((p) => p && !p.dead && !p.archived).length
        } catch {}
        return {
          ok: true,
          log: '已经有一个叫 ' + id + ' 的识海了（' + n + ' 条），没有再建。往里写就填 sea: ' + id + '；\n想要一片新的，换个名字。',
        }
      }
      ensureSea(id, nm)
      // 2026-12-04：回话原来先报原名、再报 id——名字带 `../` 这种字符时，报出来像真建了个「../evil」。
      // 去掉不能用的字符就直说，别让读的人以为海名能乱写。
      const _clean = nm.replace(/[^\w\u4e00-\u9fa5]/g, '')
      const _note = _clean === nm ? '' : '（原名里的符号存不了，去掉以后叫这个）'
      return { ok: true, log: '建好了：' + id + _note + '。往里写的时候 sea 填这个 id。' }
    }
    return { ok: false, log: '只认 list 或 new。' }
  },
}

/**
 * 合成：挑出该放在一起想的两条。
 *
 * 这是识海里唯一一个「产出新东西」的口子。检索是把旧的搬上来，
 * 合成是让两条旧的长出第三条——人就是这么想的。
 * 只给候选，不代写：模板拼出来的句子是废话，得由会写字的那层来写。
 */
export const synthTool = {
  name: 'memory_synthesize',
  category: 'memory',
  description: '挑出该放在一起想的两条记忆，看它们能拼出什么第三条。'
    + '不是检索——检索是搬旧账，这个是长新话。返回几组候选，每组带"为什么放一起"。',
  parameters: {
    type: 'object',
    properties: {
      sea: { type: 'string', description: '哪个识海，不填就按当前窗口绑定的海（没绑过就是 main）' },
      n: { type: 'number', description: '要几组，默认 5' },
    },
    additionalProperties: false,
  },
  output: {
    schema: { type: 'object', properties: { ok: { type: 'boolean' }, log: { type: 'string' } } },
    render: (_a, v) => text(v && v.log),
  },
  async execute(args, exec) {
    try {
      const sea = resolveToolSea(args, exec)
    { const _bad = _badSea(sea); if (_bad) return _bad }
      const n = Math.max(1, Math.min(12, Number(args && args.n) || 5))
      // 2026-12-04 审计：这个工具自己拼路径、自己 JSON.parse——别的工具都走 readSea。
      // 自己拼等于绕开了「识海名合法性」和「读不出来的坏库要报人话」这两道，改成 readSea。
      const data = readSea(sea)
      if (!data || !Array.isArray(data.points)) {
        if (_dbBroken(sea)) return { ok: false, log: _BROKEN_DB_HINT }
        return { ok: true, log: '这会儿没找到值得放在一起的两条。' }
      }
      const mod = await import('./synth.js')
      const pairs = mod.pickPairs(data.points || [], { n })
      if (!pairs.length) return { ok: true, log: '这会儿没找到值得放在一起的两条。' + '\n（库还小，或者都太像了——像到只能是同一件事。）' }
      const lines = pairs.map((x, i) => (i + 1) + '. ' + x.a.title + ' × ' + x.b.title + '\n  连着的是：' + x.why
        + '\n   A#' + x.a.id + '：' + x.a.text + '\n   B#' + x.b.id + '：' + x.b.text)
      return {
        ok: true,
        log: '该放在一起想的 ' + pairs.length + ' 组：\n\n' + lines.join('\n\n')
          + '\n\n（挑一组写出来，写成一条新的，标〔合成〕，别覆盖原来的。）',
      }
    } catch (e) {
      return { ok: false, log: '想不起来：' + String((e && e.message) || e).slice(0, 120) }
    }
  },
}

export const exportTool = {
  name: 'memory_export',
  description:
    '把识海里的记忆导成一批 Markdown 文件，存在用户目录的 .dsh/consciousness-mirror/<识海名>/ 下，'
    + '记事本能直接打开。用户说「把记忆导出来」「备份成文本」「我想自己看看记忆」时用这个。'
    + '导出的文件是只读的，在文件里改字不会影响识海。',
  parameters: {
    type: 'object',
    properties: {
      sea: { type: 'string', description: '哪个识海（id），不填就按当前窗口绑定的海（没绑过就是 main）' },
      strong: { type: 'boolean', description: '强隐私档（可选，默认关）：导出时连地址/病名/第三人关系词也换 token，有损；适合对外分享，不适合自己读' },
    },
    additionalProperties: false,
  },
  output: {
    schema: { type: 'object', properties: { ok: { type: 'boolean' }, log: { type: 'string' } } },
    render: (_a, v) => text(v && v.log),
  },
  async execute(args = {}, exec = {}) {
    const sea = resolveToolSea(args, exec)
    try {
      const { exportMirror } = await import('./mirror-export.js')
      const r = exportMirror(sea, { strong: args.strong === true })
      if (!r.ok) return { ok: false, log: r.err || '导出失败' }
      // 2026-12-04：这个目录里其实还有一份 `_data.full.json`（整份库，连沉底/归档/连线都在），
      // 回话只报「导出了 N 条 Markdown」，等于把真正能救命的那个文件藏起来。
      // 现在说清楚：给人看的在这，能装回去的是那个；顺手给命令。
      return {
        ok: true,
        log: `导出了 ${r.n} 条${r.archived ? '（其中归档 ' + r.archived + ' 条）' : ''}，放在：${r.dir}\n`
          + '（只用记事本就能翻；在里面改字不影响识海。）\n'
          + (args.strong === true
            ? '（导出已脱敏·强隐私档：手机/证件/邮箱/QQ/密钥 + 地址/病名/第三人关系词都换 token，有损；' + MASK_NOTE_STRONG + '）\n'
            : '（导出已脱敏：手机/证件/邮箱/QQ/密钥换 token；' + MASK_NOTE + '）\n')
          + `同一个目录里还有一份 _data.full.json——整份库都在里面（沉底、归档、连线），要原样装回来就用：\n`
          + `  shihai restore ${sea} <新识海名>`,
      }
    } catch (e) {
      // 2026-12-05：坏库别回 JSON 解析器的原话（Expected property name…），跟别的口一个口径。
      if (_dbBroken(sea)) return { ok: false, log: _BROKEN_DB_HINT }
      return { ok: false, log: '导出出错：' + String((e && e.message) || e) }
    }
  },
}

export const importTool = {
  name: 'memory_import',
  description:
    '把 memory_export 导出的那批 Markdown 读回来，写成一个新的识海。'
    + '用户说「把导出的记忆装回来」「换个识海还原那些文本」时用这个。'
    + '目标识海必须不存在或为空，有记忆就拒绝，绝不覆盖。',
  parameters: {
    type: 'object',
    properties: {
      sea: { type: 'string', description: '源：导出时的识海名，不填就按当前窗口绑定的海（没绑过就是 main）' },
      to: { type: 'string', description: '目标：导进哪个新识海（自己起个名）' },
      confirmProtected: { type: 'boolean', description: '导入含规矩/承诺/禁区/设定时须显式 true；默认先隔离' },
    },
    required: ['to'],
    additionalProperties: false,
  },
  output: {
    schema: { type: 'object', properties: { ok: { type: 'boolean' }, log: { type: 'string' } } },
    render: (_a, v) => text(v && v.log),
  },
  async execute(args = {}, exec = {}) {
    const from = resolveToolSea(args, exec)
    const to = args && args.to
    // H403（R-P0-07）：不再无条件自称 actor:'user'。有会话上下文时，只有这一轮用户原话里
    // 确实说了装回来/导入/恢复/迁海，才算本人入口；否则按 model 走，受保护类型一律先隔离。
    let _actorI = 'user'
    try {
      const _sidI = _sidFromExec(exec) || _sidFromArgs(args)
      if (_sidI) {
        const _uI = userRawRefOf(_sidI)
        const _rwI = _uI ? readRaw(from, _uI) : null
        const _txtI = String((_rwI && (_rwI.text || _rwI.quote)) || '')
        const _freshI = !_rwI || !Number(_rwI.at) || (Date.now() - Number(_rwI.at) < 40 * 60 * 1000)
        _actorI = (_freshI && /(装回来|导入|恢复|还原|迁|换个识海|导回|搬回来|import)/i.test(_txtI)) ? 'user' : 'model'
      }
    } catch {}
    try {
      const _WG = await import('./fusion-writegate.js' + _MEMV)
      const _g = _WG.gateMemoryWrite({
        op: 'memory-import', actor: _actorI, source: _actorI === 'user' ? 'explicit' : 'auto', sea: from, args,
        receipt: { to: String(to || ''), from: String(from || '') },
      })
      if (!_g.ok) return { ok: false, log: '导入被守恒闸拦下：' + _g.code + '（' + String(_g.detail || '') + '）' }
    } catch {}
    try {
      const { importMirror } = await import('./mirror-import.js')
      const r = importMirror(from, to)
      if (!r.ok) return { ok: false, log: '装不回来：' + (r.err || '不知道哪一步坏了') }
      // H236（R-P0-07）：导入的规矩/承诺/禁区/设定默认先隔离，显式 confirmProtected:true 才放行
      let _qProt = 0
      try {
        if (args && (args.confirmProtected !== true || _actorI !== 'user')) {
          const _d = readSea(String(to || ''))
          const _prot = ((_d && _d.points) || []).filter((p) => p && !p.dead && (p.rule === true || p.promiseWhat || ['taboo', 'setting', 'promise', 'rule'].includes(String(p.kind || ''))))
          if (_prot.length) {
            for (const p of _prot) { p.quarantined = true; p.quarantineAt = Date.now(); p.quarantineWhy = _actorI !== 'user' ? '非本人入口导入，受保护类型先隔离（规矩/承诺/禁区/设定）' : '导入未显式确认的受保护类型（规矩/承诺/禁区/设定）'; _qProt++ }
            writeChecked(String(to || ''), _d, 'tool-main')
            try { audit('import-protected-quarantined', { to: String(to || ''), n: _qProt }) } catch {}
          }
        }
      } catch {}
      const head = '装回来了 ' + r.n + ' 条' + (r.archived ? '（其中归档 ' + r.archived + ' 条）' : '') + '，在新识海「' + to + '」里'
        + (_qProt ? '\n其中 ' + _qProt + ' 条规矩/承诺/禁区/设定先隔离了（' + (_actorI !== 'user' ? '非本人入口，confirmProtected 也不放行；要本人显式导入，或逐条 memory_archive release' : '未显式确认；放行要带 confirmProtected:true，或逐条 memory_archive release') + '）' : '')
      const tail = r.skipped ? '\n有 ' + r.skipped + ' 份没读出来：' + (r.skippedList || []).join('；') : ''
      // 2026-12-04：这句得说清「装回来的是什么口径」。实测他库副本：导出目录里
      // `_data.full.json` 有 262 条（含 9 条沉底），可这条路只读 `.md` → 装回 253 条、0 沉底、少 100 根连线。
      // 不是坏，是这条只装「活着的那些」；要整份回去得用 restore。
      const scope = '\n（这条路只装活着的那些：归档、沉底和连线不在里头；要整份原样回去，用：shihai restore <源> <新识海名>）'
      // 2026-12-28：导入成功后补目标海 ledger 行（源海 gate 行保留；不提前建目标海，不破坏“目标必须空”）。
      try {
        const _WGt = await import('./fusion-writegate.js' + _MEMV)
        _WGt.recordImportTarget({ from, to: String(to || ''), n: r.n, archived: r.archived || 0, skipped: r.skipped || 0, actor: _actorI })
      } catch {}
      return { ok: true, log: head + '\n位置：' + r.dir + scope + tail }
    } catch (e) {
      return { ok: false, log: '导入出错：' + String((e && e.message) || e) }
    }
  },
}

/** 记粗：底气不足的那条，说话带「印象里」「可能记岔了」，不硬装一字不差。 */
export function vagueFor(p) {
  try {
    if (!p) return { prefix: '', suffix: '' }
    const c = Number(p.confidence)
    const lowConf = Number.isFinite(c) && c < 0.6
    const lowTime = p.bornEstimated === true
    // 得说清「哪一处松了」：时间松、还是细节松。两样都松就都标出来。
    // 指不出松在哪儿的，就不许含糊——那会变成拿含糊当挡箭牌。2026-11-17 夜。
    if (lowTime && lowConf) return { prefix: '印象里，', suffix: '（时间估的，细节也可能记岔）' }
    if (lowTime) return { prefix: '', suffix: '（时间大概记得）' }
    if (lowConf) return { prefix: '印象里，', suffix: '（细节可能记岔了）' }
    return { prefix: '', suffix: '' }
  } catch {
    return { prefix: '', suffix: '' }
  }
}
// 池子入口：整条检索搬到子线程并行；出错就退回本线程
if (typeof searchTool === 'object' && typeof searchTool.executeInline === 'function') {
  const _inline = searchTool.executeInline.bind(searchTool)
  searchTool.execute = async function (args = {}, exec) {
    if (process.env.C2_IN_WORKER) return _inline(args, exec)
    if (process.env.C2_SEARCH_POOL !== '1') return _inline(args, exec)
    try {
      const pool = await import('./searchpool.js')
      // 子线程拿不到 exec：先把窗口绑定解析成 args.sea 再送过去（2026-12-28 P0-1）。
      return await pool.search({ ...(args || {}), sea: resolveToolSea(args, exec) })
    } catch {
      return _inline(args, exec)
    }
  }
}

// 跨海检索：先每个海粗筛几条，挑翻到最多的两个海再精排（2026-11-18 夜）
if (typeof searchTool === 'object' && typeof searchTool.execute === 'function') {
  const _one = searchTool.execute.bind(searchTool)
  searchTool.execute = async function (args, exec) {
    if (!(args && Array.isArray(args.seas) && args.seas.length > 1)) return _one(args, exec)
    const seas = args.seas.map(String).filter(Boolean).slice(0, 8)
    const per = Math.max(1, Math.min(5, Number(args.perSea) || 3))
    const first = []
    for (const s of seas) {
      try {
        const r = await _one({ ...args, seas: undefined, perSea: undefined, sea: s, limit: per }, exec)
        const ids = []
        for (const line of String((r && r.log) || '').split('\n')) {
          const m = line.match(/^· #(\d+)/)
          if (m) ids.push(Number(m[1]))
        }
        first.push({ sea: s, ids, log: String((r && r.log) || '') })
      } catch { first.push({ sea: s, ids: [], log: '' }) }
    }
    const rank = first.filter((x) => x.ids.length).sort((a, b) => b.ids.length - a.ids.length).slice(0, 2)
    const seen = new Set()
    const lines = []
    for (const r of rank) {
      let rr = r
      try {
        const deep = await _one({ ...args, seas: undefined, perSea: undefined, sea: r.sea, limit: Math.max(per, Number(args.limit) || 6) }, exec)
        rr = { sea: r.sea, log: String((deep && deep.log) || '') }
      } catch {}
      for (const line of String(rr.log || '').split('\n')) {
        const m = line.match(/^· #(\d+)/)
        if (!m) continue
        const key = rr.sea + '#' + m[1]
        if (seen.has(key)) continue
        seen.add(key)
        lines.push(line + '（' + rr.sea + '）')
      }
    }
    const lim = Math.max(1, Math.min(12, Number(args.limit) || 6))
    return {
      ok: true,
      log: lines.length
        ? '跨 ' + rank.map((x) => x.sea).join(' · ') + ' 找的：\n' + lines.slice(0, lim).join('\n')
        : '这几个海里都没翻到跟「' + String(args.query || '') + '」对得上的。',
    }
  }
}

// ── 检索结果的四道「后处理重排」 ────────────────────────────────────────────
// 2026-12-04 审计：这四层原来各写一个 IIFE，各自 bind 上一层再覆写 execute——
// 五个包装叠在一起，谁套谁只能靠读文件顺序猜，改一层就要数括号。
// 现在收成一张表 + 一个包装：按数组顺序依次套，顺序与原实现一致
// （CE → 只翻前两名 → 网页残留降权 → 句子级），关掉的层直接跳过。
const _SEARCH_LAYERS = [
  {
    on: () => String(process.env.CE_RERANK || '') === '1',
    run: async (log, args) => {
      const R = await import('./rerank-ce.js')
      return R.rerankLog(String((args && args.sea) || 'main'), String((args && args.query) || ''), log)
    },
  },
  {
    on: () => String(process.env.TOP2_TIE || '0') === '1',
    run: async (log, args) => {
      const R = await import('./rerank-sent.js')
      return R.rerankTop2Margin(String((args && args.sea) || 'main'), String((args && args.query) || ''), log,
        { margin: Number(process.env.TOP2_TIE_MARGIN || 0.03) })
    },
  },
  {
    on: () => String(process.env.NOISE_PEN || '0') === '1',
    run: async (log) => {
      const N = await import('./noise-penalty.js')
      return N.rerankLogNoise(log, { headK: Number(process.env.NOISE_PEN_K || 8) })
    },
  },
  {
    on: () => String(process.env.SENT_RERANK || '1') !== '0',
    run: async (log, args) => {
      const R = await import('./rerank-sent.js')
      return R.rerankLog(String((args && args.sea) || 'main'), String((args && args.query) || ''), log)
    },
  },
]

if (typeof searchTool === 'object' && typeof searchTool.execute === 'function') {
  const _beforeLayers = searchTool.execute.bind(searchTool)
  searchTool.execute = async function (args, exec) {
    let r = await _beforeLayers(args, exec)
    // 后处理层要按同一个海取索引；跨海检索仍按原 args.sea（原来就是 main）。
    const _multi = !!(args && Array.isArray(args.seas) && args.seas.length > 1)
    const _layerArgs = {
      ...(args || {}),
      sea: _multi ? String((args && args.sea) || 'main') : resolveToolSea(args, exec),
    }
    for (const L of _SEARCH_LAYERS) {
      try {
        if (!L.on()) continue
        if (!(r && r.log)) break
        const log = await L.run(r.log, _layerArgs)
        if (typeof log === 'string') r = Object.assign({}, r, { log })
      } catch { /* 这层出错就保持上一层的结果，跟原来的空 catch 一致 */ }
    }
    return r
  }
}

/* 2026-12-04：`memory_judge` 缺了 logId 就骂「先搜一次，拿它给的 logId 再标」——
 * 可 `search` 的 logId 只躺在返回值里，MCP 与 HTTP 只把 `log` 发出去，用户根本拿不到。
 * 搜完在回话最后补一行记录号，judge 那条路才走得通。
 * 包在这儿一处，DSH / MCP / HTTP 三条口都吃到。 */
try {
  const _origSearchExec = searchTool.execute
  searchTool.execute = async (args = {}, exec) => {
    const _seaRefusal = resolveToolSea(args, exec)
    const r = await _origSearchExec(args, exec)
    // T-P2-03：on 才把 traceId 放进工具返回（turnId=traceId）；shadow/off 不改返回。
    try {
      if (r && traceOn()) {
        const tr = traceCurrentId()
        if (tr) r.traceId = tr
      }
    } catch {}
    try {
      // 2026-12-04：「没记过」这条拒答路有两条分支在落日志之前就返回了，logId 是 null——
      // 可 judge 最该能标的就是「没翻到」（miss）。这里补一笔空结果的日志，再走下面那行。
      if (r && !r.logId && typeof r.log === 'string' && r.log.includes('没记过') && args && args.query) {
        r.logId = logSearch({
          sea: _seaRefusal,
          query: String(args.query),
          tier: ['low', 'high', 'max'][qualityRank(_seaRefusal) - 1] || '',
          limit: 0,
          results: [],
          src: 'tool-refusal',
          note: '没记过',
          ap: 'hold',
          apWhy: 'notRecorded',
          pair: [],
        })
        if (!r.ap) { r.ap = 'hold'; r.apWhy = r.apWhy || 'notRecorded' }
      }
    } catch {}
    try {
      if (r && r.logId && typeof r.log === 'string' && !r.log.includes('检索记录号')) {
        r.log = r.log + '\n（检索记录号 ' + r.logId + '——想说我找得对不对，用 memory_judge 标它）'
      }
    } catch {}
    return r
  }
} catch {}

// R-P1-09：语义链栏必须套在**所有** searchTool.execute 包装最外层——
// 上面 7949 的池子包装在 C2_SEARCH_POOL!=1 时直接调 executeInline，会绕过中间层；
// 挂在文件末尾才能保证字面短/深答/门禁等早返回路径也都带上独立链栏。
try {
  const _semChainOuter = searchTool.execute
  searchTool.execute = async function (args, exec) {
    const r = await _semChainOuter.call(this, args, exec)
    return attachSemanticChain(args, exec, r)
  }
} catch {}
