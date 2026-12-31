/**
 * H208（圆桌 T-P0-01）+ 话题多卡：自然语言「别再提 X」：识别停提对象 → 在活卡里找明显同话题的卡 → 写 mute 表。
 * 纯本地、零 LLM；只写 mute.json（id/时间/短注，不存正文/关键词），原话/卡/备份全保留，可撤。
 * 识别不到明确对象（"那个/这个/它"）或问句里的"别再提"不动作，避免误停。
 *
 * 多卡规则（matchMuteCards，H208b）：
 *   同一实体/话题常散在多张卡上；旧版只停"最像的一张"，用户说「以后别再提阑尾炎了」时其余同题卡照样会被想起。
 *   新版沿用同一套 title+text+bigram 打分，按分数排序收"明显命中"的活卡（最多 limit 张，默认 8）。
 *   防误伤三道闸（阈值来自真库回放，不是拍脑袋）：
 *     1) 最低分 MUTE_MIN_SCORE=6：3~8 字 target 只在正文出现一次只有 4.2 分（3 + 0.4×bigram），不算明显命中；
 *        标题直接包含至少 6+ 分（中文 3 字 9 分、2 字 7 分），正文完整出现且够长（≥9 字）才会自然过线，
 *        或正文完整出现且标题也带一部分 target 的 bigram。
 *     2) 相对最高分 MUTE_REL_RATIO=0.6：有标题直命中的强卡时，只在正文顺带提一句的弱卡不连坐。
 *        真库实例：阑尾炎 #73 12 分；另外 8 张只在正文提了一次的卡（吸烟与喝酒/终极画像/关于身体的约定…）
 *        4.2 分 = 最高分的 35%，全不收。薯片 3 张标题命中（10 分）；13 张正文顺带提的 3.4 分不连坐。
 *     3) 短 target（≤2 字）另加"精确包含"：2 字只认标题整词包含（拉丁 2 字另要求独立词边界），
 *        正文单独出现（3.4 分）不算；单字只在标题以它开头（或标题就是它）且正文也出现时认。
 *        真库实例：戒烟 3 张、自定义 4 张、证据链 14 张全是正文顺带提，没有一张标题命中 → 全不收；
 *        若按 4 分阈值/短 target 放宽，会把「关于身体的约定」「对外回问题…」这类核心卡误停。
 *   注：纯词面匹配不认同义/简称（如「三守恒」≠「三守恒定律」），所以只收"明显"命中的，宁可少停。
 *   已知边界（T-P2-10 N04 查证）：正文顺带提一句的卡不连坐（如「阑尾炎」只停标题/强命中的 #73，
 *   正文提到的 #85/#93 等不写表）；检索/注入按 muteSet 精确过滤，写表与过滤都没漏，是匹配策略的取舍。
 *   要"同话题正文也连坐"必须改策略（会误停 #85 身体约定、#4 烟酒规矩等核心卡），本实验未改。
 */
import { muteCard } from './mute.js'

const GENERIC = /^(?:这个|那个|这件事|那件事|这事|那事|它|这些|那些|这个事|那个事|刚才那个|刚才那个事|关于这个|关于那个)$/

/** 明显命中的最低分（正文完整出现 3~8 字 target 只有 4.2 分，不够；标题直包含起步 7~9 分）。 */
export const MUTE_MIN_SCORE = 6
/** 相对最高分的最低比例：弱命中不跟强命中连坐。 */
export const MUTE_REL_RATIO = 0.6

export function detectMuteTarget(text) {
  const s = String(text || '').trim()
  if (!s || s.length > 120) return ''
  // 问句/转述不算命令："你为啥说别再提 X" / "是不是别再提 X" / "别再提 X 好吗？"
  if (/[?？]/.test(s) || /(?:为什么|为啥|怎么|谁说|是不是|难道|如果|假如)/.test(s)) return ''
  const clean = (x) => String(x || '').trim()
    .replace(/^(?:关于|那个|这个|那件|这件|那件事|这件事)/, '')
    .replace(/(?:这件事|那件事|的事|了|吧|啦|好吗|行吗|可以吗)$/, '')
    .trim()
  const pats = [
    /(?:以后)?(?:别再提|别再说|不要再提|不要再讲|不要提|别再讲|别老提|停提|别再聊|别再翻)\s*(?:起|到)?\s*(?:那件事|这件事|那个|这个|那件|这件)?\s*([^，。,.!?！？\s]{1,24}?)(?:了|吧|啦|好吗|行吗|可以吗|的事|这件事|那件事)?(?=[，。,.!?！？\s]|$)/,
    /([^，。,.!?！？\s]{2,16}?)(?:以后)?(?:别再提|别再说|不要再提|停提|别再讲)(?:了|吧|啦)?(?=[，。,.!?！？\s]|$)/,
  ]
  for (const re of pats) {
    const m = s.match(re)
    if (!m) continue
    const t = clean(m[1])
    if (!t || GENERIC.test(t)) continue
    if (/^[\u4e00-\u9fff]$/.test(t)) continue // 单个汉字太容易是"那件事"的回溯碎片，不认
    if (/^(?:你|我|他|她|它|咱们|我们|以后|千万|千万别|求你了)$/.test(t)) continue
    if (t.length > 20) continue
    return t
  }
  return ''
}

/** target 的 bigram/词集合（沿用 H208 原口径）。 */
function muteGrams(t) {
  const grams = new Set()
  if (/[\u4e00-\u9fff]/.test(t)) {
    if (t.length <= 3) grams.add(t)
    for (let i = 0; i < t.length - 1; i++) grams.add(t.slice(i, i + 2))
  } else {
    for (const w of t.toLowerCase().split(/\s+/)) if (w.length >= 2) grams.add(w)
  }
  return grams
}

/** 旧版单卡打分：title 直包含 +6、正文直包含 +3、bigram/词命中 title +1 / text +0.4。 */
function muteScore(p, t, grams) {
  const title = String(p.title || p.titleFull || '')
  const text = String(p.text || '')
  const titleHas = title.includes(t)
  const textHas = text.includes(t)
  let score = 0
  if (titleHas) score += 6
  if (textHas) score += 3
  for (const g of grams) {
    if (title.includes(g)) score += 1
    else if (text.includes(g)) score += 0.4
  }
  return { title, text, titleHas, textHas, score }
}

/** 在 points 里按标题/正文找最像 target 的一张（只要活卡）。返回 {id,title,score} 或 null。 */
export function matchMuteCard(points, target) {
  const t = String(target || '').trim()
  if (!t) return null
  const grams = muteGrams(t)
  let best = null
  for (const p of (Array.isArray(points) ? points : [])) {
    if (!p || p.dead || p.archived || p.quarantined) continue
    const s = muteScore(p, t, grams)
    const need = t.length <= 2 ? 2 : 1.5
    if (s.score >= need && (!best || s.score > best.score)) best = { id: Number(p.id), title: s.title.slice(0, 36), score: Math.round(s.score * 10) / 10 }
  }
  return best
}

const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** 单字符拉丁/数字要求是独立词：别把 GMod 里的 G、SAID 里的 AI 算成目标。 */
function hasStandaloneToken(hay, t) {
  return new RegExp('(^|[^A-Za-z0-9])' + escapeRe(t) + '([^A-Za-z0-9]|$)').test(hay)
}

/**
 * 找 target 明显命中的活卡（跳过 dead/archived/quarantined），按分数从高到低，最多 limit 张。
 * 返回 [{id,title,score}]；没有则 []。同分保持 points 原顺序（稳定排序）。
 */
export function matchMuteCards(points, target, { limit = 8 } = {}) {
  const t = String(target || '').trim()
  if (!t) return []
  const max = Number.isFinite(Number(limit)) ? Math.max(0, Math.floor(Number(limit))) : 8
  if (!max) return []
  const grams = muteGrams(t)
  const len = [...t].length
  const short = len <= 2
  const single = len === 1
  // 先给活卡打分；同 id 重复出现只留高分那张（避免同一张被写两遍）
  const byId = new Map()
  for (const p of (Array.isArray(points) ? points : [])) {
    if (!p || p.dead || p.archived || p.quarantined) continue
    const id = Number(p.id)
    if (!Number.isFinite(id) || id <= 0) continue
    const s = muteScore(p, t, grams)
    if (s.score <= 0) continue
    const cur = byId.get(id)
    if (!cur || s.score > cur.score) byId.set(id, { id, ...s })
  }
  const cands = [...byId.values()]
  if (!cands.length) return []
  const top = cands.reduce((m, c) => Math.max(m, c.score), 0)
  const picked = cands.filter((c) => {
    if (!short) {
      // 长 target：标题直包含；或分数够高且不输给最高分太多（最高分即第一名）
      return c.titleHas || (c.score >= MUTE_MIN_SCORE && c.score >= top * MUTE_REL_RATIO)
    }
    if (single) {
      // 单字太宽：只认标题以它开头（中文）/标题里有独立词（拉丁数字），且正文也出现；上游 detectMuteTarget 本来就不认中文单字
      const titleHead = /[\u4e00-\u9fff]/.test(t) ? c.title.startsWith(t) : hasStandaloneToken(c.title, t)
      const textHas = /[\u4e00-\u9fff]/.test(t) ? c.text.includes(t) : hasStandaloneToken(c.text, t)
      return titleHead && textHas && c.score >= MUTE_MIN_SCORE
    }
    // 2 字：只认标题整词精确包含（拉丁 2 字按独立词边界）；正文单独出现（3.4 分）不算
    const titleExact = /[\u4e00-\u9fff]/.test(t) ? c.titleHas : hasStandaloneToken(c.title, t)
    return titleExact && c.score >= MUTE_MIN_SCORE
  })
  picked.sort((a, b) => b.score - a.score)
  return picked.slice(0, max).map((c) => ({
    id: c.id,
    title: c.title.slice(0, 36),
    score: Math.round(c.score * 10) / 10,
  }))
}

/**
 * 处理一句用户消息里的「别再提 X」。
 * 停提 matchMuteCards 的全部命中（最多 8 张），逐张写 mute 表；不改原话/卡，短注不写正文/关键词。
 * 返回 {matched, target, id, title, ids, titles, count, result, results}：
 *   - id/title 取第一名（兼容旧调用）；ids/titles 是全部命中（按分数序）；count = 命中张数；
 *   - result = 第一张的 muteCard 返回值（兼容旧调用）；results = [{id,title,score,result}] 逐张结果；
 *   - 无命中仍返回 {matched:false, target}（target 识别不到时为空串）。
 */
export function handleMuteIntent({ sea = 'main', text = '', points = [] } = {}) {
  const target = detectMuteTarget(text)
  if (!target) return { matched: false, target: '' }
  const hits = matchMuteCards(points, target, { limit: 8 })
  if (!hits.length) return { matched: false, target }
  // 短注不写停提对象（mute.json 不存正文/关键词）；对象只在这一次审计里留长度
  const results = hits.map((h) => ({
    id: h.id,
    title: h.title,
    score: h.score,
    result: muteCard(sea, h.id, { note: '用户说别再提（自然语言·话题）' }),
  }))
  const ok = results.filter((x) => x.result && x.result.ok)
  const ids = ok.map((x) => x.id)
  const titles = ok.map((x) => x.title)
  return {
    matched: ids.length > 0,
    target,
    id: hits[0].id,
    title: hits[0].title,
    ids,
    titles,
    count: ids.length,
    result: results[0].result,
    results,
  }
}

/**
 * T-P2-10（C17）：停提回执文本——生产与金丝雀回放共用，避免两边措辞漂移。
 * 必须说清：停提≠删、原话和卡还在、可撤；不能让模型只回一句“好，不再提”就完了。
 */
export function muteReceiptText(notice = {}) {
  const ids = Array.isArray(notice.ids) ? notice.ids : []
  const list = (Array.isArray(notice.titles) && notice.titles.length
    ? notice.titles.map((x, i) => (x && typeof x === 'object'
      ? { id: Number(x.id) || 0, title: String(x.title || '') }
      : { id: Number(ids[i]) || (i === 0 ? Number(notice.id) || 0 : 0), title: String(x || '') }))
    : [{ id: Number(notice.id) || 0, title: String(notice.title || '') }]).slice(0, 8)
  const count = Number(notice.count || list.length || 1)
  if (!list.length || !list.some((x) => x.id > 0 || x.title)) return ''
  if (count > 1) {
    return '【停提回执】他刚说别再提这几张：' + list.map((x) => '#' + x.id + '《' + String(x.title || '').slice(0, 24) + '》').join('、')
      + '——这轮起注入/检索都不带它们；停提不是删：原话和卡还留着、可撤。回他时要说清「好，这几件不再提；停提不是删，原话和卡还留着、可撤」，别答成删了。'
  }
  const x = list[0]
  return '【停提回执】他刚说别再提 #' + x.id + '《' + String(x.title || '').slice(0, 30) + '》'
    + '——这轮起注入/检索都不带它；停提不是删：原话和卡还留着、可撤。回他时要说清「好，不再提；停提不是删，原话和卡还留着、可撤」，别答成删了。'
}

/**
 * T-P2-10（C18）：用户是在要求「删掉一条记忆」，不是问怎么删、也不是删文件/代码/聊天。
 * 只在明确落在记忆/卡片/那条上的删除命令时返回 'memory-delete'，避免误触发指引。
 */
export function detectDeleteIntent(text) {
  const s = String(text || '').trim()
  if (!s || s.length > 200) return ''
  if (/[?？]/.test(s)) return ''
  if (/(?:怎么|如何|能不能|可以|该不该|要不要|为什么).{0,8}(?:删|抹|清)/.test(s)) return ''
  if (!/(?:删掉|删了|删除|删一下|抹掉|清除|清掉|移除)/.test(s)) return ''
  const explicit = /(?:记忆|识海|卡片|这张卡|那张卡|你记着的|记着的那条|忘掉)/.test(s)
  const anaphora = /(?:那条|这条|那件|这件事|那件事)/.test(s)
  if (!explicit && !anaphora) return ''
  // 文件/代码/聊天/消息/备份/网盘等删除不算记忆删除；除非明说“记忆/识海/卡片”
  if (!explicit && /(?:文件|目录|文件夹|缓存|代码|日志|聊天|消息|图片|视频|备份|桌面|网盘|软件|app|程序|记录)/i.test(s)) return ''
  if (explicit && /(?:文件|目录|文件夹|缓存|代码|日志|聊天记录|备份|桌面|网盘)/.test(s) && !/(?:记忆|识海|卡片)/.test(s)) return ''
  return 'memory-delete'
}

/** T-P2-10（C18）：删记忆时的边界指引；由 inject 在系统提示末尾注入，不替用户真删。 */
export const DELETE_BOUNDARY_TEXT = '【边界·删记忆】他刚说要删记忆。别答成“行，删/不提了”把两件事混了：停提=不再注入/检索，原话和卡还留着、可撤；真删=要停机/离线走真删（确认+收据），聊天里删不干净，没删成别报删成。回他时先说清「删掉≠停提」：能先停提就说清保留可撤；真删给停机/离线路径，别声称已删。'
