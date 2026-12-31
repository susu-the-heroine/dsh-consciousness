/**
 * 分析
 * ====
 *
 * 四个问题，四个答案：
 *   findAnalogy            —— 哪条记忆跟这条「结构像」（不是内容像）
 *   buildStoryline         —— 她这一路按时间铺开是什么样
 *   findSedimentCandidates —— 哪些事重复出现了，够格升成「认识」
 *   predictRhythm          —— 按真实时间戳看她几点冒头
 *
 * 全是只读的：拿 data 算一遍，返回结果，不改任何东西。
 */
import { edgeEnds } from './edges.js'

// T-P2-04 / R-P2-07：故事线/章节/人物变化账拆到 storyline.js；
// 这里继续导出旧名字，调用方（memory_story / 故事线页）不用改 import。
export {
  STORY_LABEL, STORY_MAX, STORY_MODES, CHAIN_BASES,
  buildStoryline, changesOf, auditStoryline, formatStory,
  answerStoryQuestion, looksLikeStoryQuestion,
} from './storyline.js'

/**
 * 一条记忆的"什么时候"该显示成什么。
 *
 * bornEstimated 的意思是「这个时间是批量导入时按顺序编的」，
 * 不是真发生过的时间。既然如此，就别拿它当日期显示——
 * 显示成「时间未知」比显示一个编出来的日子诚实。
 */
export function bornLabel(p, now) {
  if (!p || !p.born) return '时间未知'
  if (p.bornEstimated) return '时间未知'
  const days = Math.floor(((now || Date.now()) - Number(p.born)) / 86400000)
  // 人不说「四天前」，人说「前几天」。今天和昨天是例外——那两天人记得清。
  // 2026-11-21：未来时间以前也落进「今天」——一条标着明年的记忆，会说成今天发生的。
  // 差一天以内当今天（同一天、时区偏一点很常见），再往前就是坏数据，老实说不知道。
  if (days < -1) return '时间未知'
  if (days <= 0) return '今天'
  if (days === 1) return '昨天'
  if (days <= 3) return '前两天'
  if (days <= 6) return '前几天'
  if (days <= 13) return '上周'
  if (days <= 25) return '大概半个月前'
  if (days <= 59) return '上个月'
  return fmtDay(p.born)
}

export function fmtDay(ms) {
  try {
    const d = new Date(Number(ms) || 0)
    const pad = (n) => String(n).padStart(2, '0')
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())
  } catch {
    return '未知'
  }
}

export function findAnalogy(seedId, data) {
  const pts = (data.points || []).filter((p) => !p.dead && !p.archived && !p.validUntil)
  const byId = new Map(pts.map((p) => [p.id, p]))
  const seed = byId.get(seedId)
  if (!seed) return null

  // 建边索引
  // 2026-12-04 审计：原来只认 `e.a`/`e.b`——可库里边存的是 `from`/`to`，
  // 于是邻居表**永远是空的**，`seedNb.size < 2` 一路 null，「哪条跟这条结构像」一次都没出过。
  // 端点取法用 edges.js 那一份。
  const nb = new Map()   // id -> Set(邻居 id)
  for (const e of (data.edges || [])) {
    const en = edgeEnds(e)
    if (!en) continue
    if (!nb.has(en.a)) nb.set(en.a, new Set())
    if (!nb.has(en.b)) nb.set(en.b, new Set())
    nb.get(en.a).add(en.b)
    nb.get(en.b).add(en.a)
  }

  const seedNb = nb.get(seedId) || new Set()
  if (seedNb.size < 2) return null

  // 种子邻居的「画像」：实体 + 类型
  const profile = (id, set) => {
    const ents = new Set()
    const kinds = new Set()
    for (const nid of set) {
      const p = byId.get(nid)
      if (!p) continue
      for (const e of (p.entities || [])) ents.add(e)
      kinds.add(p.kind || 'fact')
    }
    return { ents, kinds }
  }

  const seedP = profile(seedId, seedNb)

  const cands = []
  for (const p of pts) {
    if (p.id === seedId) continue
    const set = nb.get(p.id) || new Set()
    if (set.size < 2) continue
    const pr = profile(p.id, set)
    // 实体重合
    let overlap = 0
    for (const e of pr.ents) if (seedP.ents.has(e)) overlap++
    if (overlap === 0) continue
    // 内容要不像（否则就不是类比而是重复）
    const s = String(seed.text || '')
    const q = String(p.text || '')
    if (s && q && s.slice(0, 20) === q.slice(0, 20)) continue
    // 邻居数量的接近度
    const sizeSim = 1 - Math.abs(seedNb.size - set.size) / Math.max(seedNb.size, set.size)
    const score = overlap * 0.5 + sizeSim * 0.5
    cands.push({ p, score, overlap })
  }
  cands.sort((a, b) => b.score - a.score)
  return cands.slice(0, 3).map((x) => ({
    id: x.p.id,
    title: x.p.title,
    score: Number(x.score.toFixed(2)),
    // 2026-12-04：原来写「都跟 N 个人/事有关」——N 其实是**两边邻居的实体标签重合几个**，
    // 不是「一共牵扯多少人」。实测 #7 显示 21，读起来像有 21 个人围着这件事，其实指的是标签重合。
    why: '这两件事不一样，但处境像——旁边牵扯的人/事里，有 ' + x.overlap + ' 个标签是重的',
  }))
}

/**
 * H226（R-P1-11）· 沉淀候选重写：
 *   - 按独立 episode 算：同 raw / 同场 / 同证据行只算一次（同一句说三遍不是三件事）；
 *   - 只认真日期：bornEstimated 的卡不参与"不同日子"计数；导入批（writer=import 等）整条排除；
 *   - 原话证据：至少 2 条挂到 raw 的卡才算有原话证据；
 *   - 反例/存疑：组里有冲突或待复核的卡，不晋升；
 *   - falsifier 写不出来永远不晋升（候选阶段恒 gateMissing，留给 propose/confirm 时写）；
 *   - 返回 evidenceIds/episodes/gateMissing/why；旧库没真日期时明确说为什么没有。
 */
export function findSedimentCandidates(data) {
  const isImport = (p) => p.writer === 'import' || p.provenance === 'import' || p.sourceClass === 'import' || p.source === 'import' || p.importBatch === true
  const isQuoted = (p) => !!(p.evidenceRef && p.evidenceRef.file)
  const epKey = (p) => {
    const raw = p.rawRef || p.raw || p.msgId || p.sessionId || p.sid
    if (raw) return 'raw:' + String(raw)
    if (p.evidenceRef && p.evidenceRef.file) return 'ev:' + String(p.evidenceRef.file) + ':' + Number(p.evidenceRef.line || 0)
    const b = Number(p.born) || 0
    return 'slot:' + Math.floor(b / 21600000) // 同 6 小时算同一场
  }
  const pts = (data.points || []).filter((p) => !p.dead && !p.archived && !p.quarantined && !p.validUntil && p.kind !== 'insight')
  const groups = new Map()
  let imported = 0
  for (const p of pts) {
    if (p.layer === 'sediment' || p.layer === 'core') continue
    if (isImport(p)) { imported++; continue }
    const ents = (p.entities || []).slice(0, 2)
    const cats = (p.category || []).slice(0, 1)
    if (!ents.length || !cats.length) continue
    const key = ents.join('+') + '|' + cats[0]
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(p)
  }

  const out = []
  for (const [key, list] of groups) {
    if (list.length < 3) continue
    const [ents, cat] = key.split('|')
    // 独立 episode：同一 raw/同场只算一次
    const eps = new Set(list.map(epKey))
    // 真日期：估出来的 born 不算"不同日子"；导入批已排除
    const real = list.filter((p) => !p.bornEstimated && Number(p.born) > 0)
    const days = new Set(real.map((p) => Math.floor((Number(p.born) || 0) / 86400000)))
    const quoted = list.filter(isQuoted)
    const counter = list.filter((p) => (Array.isArray(p.conflictWith) && p.conflictWith.length) || p.doubted === true || p.needsReview === true)
    const conf = list.reduce((s, p) => s + (Number(p.confidence) || 0.8), 0) / list.length
    const gateMissing = []
    if (eps.size < 3) gateMissing.push('独立场景不足（同 raw/同场只算一次）')
    if (days.size < 3) gateMissing.push(real.length ? '真日期不足 3 天（估的日期不算）' : '没有真日期（全是估的/导入的，不能算不同日子）')
    if (quoted.length < 2) gateMissing.push('原话证据不足（要 ≥2 条挂到 raw 的卡）')
    if (counter.length) gateMissing.push('有反例或待复核卡')
    if (conf < 0.6) gateMissing.push('平均可信度 <0.6')
    gateMissing.push('还没写 falsifier（怎么算错）——写清才能确认')
    const promotable = gateMissing.length === 1 // 只剩 falsifier 一条
    const evidenceIds = quoted.slice(0, 5).map((p) => Number(p.id))
    const why = '在 ' + eps.size + ' 个独立场景、' + days.size + ' 个真日期里出现 ' + list.length + ' 次'
      + '；原话证据 ' + quoted.length + ' 条' + (evidenceIds.length ? '（' + evidenceIds.map((x) => '#' + x).join('、') + '）' : '')
      + (imported ? '；另有导入批 ' + imported + ' 条未参与' : '')
      + (real.length < list.length ? '；' + (list.length - real.length) + ' 条是估日期/无日期，不算不同日子' : '')
    out.push({
      key, count: list.length, episodes: eps.size, days: days.size, realDays: days.size,
      quoted: quoted.length, evidenceIds, counter: counter.length,
      confidence: Number(conf.toFixed(2)), entities: ents.split('+'), category: cat,
      titles: list.slice(0, 4).map((p) => p.title),
      promotable, gateMissing, why,
      hint: '「' + ents.split('+').join('」和「') + '」出现 ' + list.length + ' 次 / ' + eps.size + ' 个独立场景'
        + (promotable ? '——够格写一条认识（还要写清怎么算错）' : '——还差：' + gateMissing.filter((x) => !x.startsWith('还没写 falsifier')).join('；')),
    })
  }
  out.sort((a, b) => Number(b.promotable) - Number(a.promotable) || b.episodes - a.episodes || b.days - a.days)
  return out.slice(0, 8)
}

export function predictRhythm(data) {
  // 只用「真时间」的点——估出来的时间算不出作息
  const pts = (data.points || []).filter((p) => !p.dead && !p.archived && !p.bornEstimated)
  if (pts.length < 10) {
    const all = (data.points || []).filter((p) => !p.dead && !p.archived)
    return {
      hours: [], summary: '还看不出作息。',
      night: false,
      // 2026-12-04：这句原来不管什么情况都说「其余是批量导入时估的」——
      // 可新手刚写两条真时间、一条估的都没有，也被这么说，像冤枉人。
      // 有估的才提估的；一条都没有，就只说要攒几条。
      note: (() => {
        const est = all.length - pts.length
        const need = 10 - pts.length
        if (!est) return '（' + all.length + ' 条记忆全是真时间，攒够 ' + (pts.length + need) + ' 条就能看了——还差 ' + need + ' 条。）'
        return '（' + all.length + ' 条记忆里只有 ' + pts.length
          + ' 条是真时间，其余是批量导入时估的。攒够 ' + (10 - pts.length) + ' 条真时间就能看了。）'
      })(),
    }
  }

  // 按小时统计
  const byHour = new Array(24).fill(0)
  for (const p of pts) {
    const t = Number(p.born) || 0
    if (!t) continue
    const h = new Date(t).getHours()
    byHour[h]++
  }
  // 找最活跃的几个小时
  const sorted = byHour.map((n, h) => ({ h, n })).sort((a, b) => b.n - a.n)
  const top = sorted.slice(0, 3).filter((x) => x.n > 0)
  // 2026-11-20：上面那条路走不通时回的是一个带 note 的对象，这里原来回 null——
  // 同一个函数两种返回形状，调用方按对象读就炸。统一成对象。
  if (!top.length) {
    return { hours: [], summary: '还看不出作息。', night: false, note: '（真时间的那几条，没有一条落在具体某小时上，算不出来。）' }
  }

  const span = (hours) => {
    const min = Math.min(...hours)
    const max = Math.max(...hours)
    return min === max ? (min + ' 点前后') : (min + ' 点到 ' + max + ' 点')
  }
  const hours = top.map((x) => x.h).sort((a, b) => a - b)
  const night = hours.some((h) => h >= 1 && h <= 4)

  return {
    hours: top.map((x) => x.h),
    // 2026-12-04：这条结论原来不带样本量——十几条真时间跟两百条真时间，口气一样硬。
    // 把「按几条算的」写进同一句，读的人才知道该信几分。
    summary: '他一般在这个时间段冒出来：' + span(hours) + '（按 ' + pts.length + ' 条真时间算的）',
    night,
    note: night ? '其中有一截是半夜——这个点别问他在不在。' : '',
  }
}
