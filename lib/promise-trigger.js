/**
 * H163（C17a）· 承诺触发（shadow 优先）：到期±1 天 / 相关语境 / 过期 / 久未兑现 → 才提醒。
 * 读 data.points 里 kind='promise' 或 promiseWhat、promiseStatus='open' 的卡（forget/done 不算）。
 * 不写库、不调模型；只输出 id/kind/命中词/谁答应（不输出正文）；C2_PROMISE=shadow|on（默认 off）。
 */
const DAY = 24 * 3600 * 1000
const norm = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim()
const aliasList = (p) => Array.isArray(p && p.alias) ? p.alias : (p && p.alias ? [p.alias] : [])
const STOP = new Set(['什么', '怎么', '为什么', '我们', '咱们', '那个', '这个', '时候', '事情', '东西', '一下', '可以', '不是', '就是', '还是', '然后', '现在', '真的', '没有', '一个', '之后', '之前'])
// H179（独立复核 E9 边缘）：代词/泛词不作"承诺特有词"——否则「他什么时候给我算力」会把 C 盘承诺（D 盘给我用）拖进来。
const STOP2 = new Set(['给我', '给你', '给他', '以后', '之后', '之前', '现在', '今天', '明天', '什么', '时候', '怎么', '一下', '这个', '那个', '一个', '可以', '要不', '要是', '就是', '还是', '因为', '所以', '自己', '我们', '咱们', '他们', '你们', '已经', '有没有', '是不是'])
const grams = (s) => {
  const t = norm(s).toLowerCase(); const out = new Set()
  for (const m of t.matchAll(/[a-z][a-z0-9_.\-+]{1,15}|\d{2,4}/g)) out.add(m[0])
  for (const run of t.replace(/[^\u4e00-\u9fa5]/g, ' ').split(/\s+/)) for (let i = 0; i + 2 <= run.length; i++) { const g = run.slice(i, i + 2); if (!STOP.has(g)) out.add(g) }
  return out
}

export function isOpenPromise(p) {
  if (!p || p.dead || p.archived || p.supersededBy || p.mergedInto) return false
  if (!(p.kind === 'promise' || p.promiseWhat)) return false
  return String(p.promiseStatus || 'open') === 'open'
}
export function openPromises(points = []) { return (points || []).filter(isOpenPromise) }
export function dueOf(p) {
  const v = p && (p.promiseDue ?? p.dueAt ?? p.due ?? p.validUntil)
  if (v == null || v === '') return 0
  if (Number.isFinite(Number(v))) { const n = Number(v); return n > 1e12 ? n : n * 1000 }
  const d = Date.parse(String(v)); return Number.isFinite(d) ? d : 0
}

/** 触发判定：due（±1 天）/ overdue / context（问句与承诺内容有实质交集）/ stale（>14 天未兑现）。 */
export function promiseTriggers({ points = [], query = '', now = Date.now(), dueWindowMs = DAY, staleMs = 14 * DAY } = {}) {
  const qg = grams(query)
  // H164：泛词（大肥鱼/大魔王这类 df 高的）不算语境证据；只认稀有 2-gram/实体命中，否则「本地部署」会把
  // 所有提到"大肥鱼"的承诺都拖出来（E9 实测 precision 0.60 → 修后 1.00）。
  const allPts = Array.isArray(points) ? points : []
  const dfMax = Math.max(4, Math.ceil(allPts.length * 0.01))
  const df = new Map()
  // H456（R-P2-01/T-P0-05）：>20k 卡不再为一句问话扫全库算语境 df——50k 实测这是注入热态 1s 里最大头。
  // 承诺语境仍由 open 承诺自己的 pdf（下面）与实体命中把关；只有小库才做全库 df 稀有词。
  // H458（R-P2-01）：open 承诺只扫一遍——原先 openPromises(allPts) 在 df/pdf/out/return 里被调了 4-5 次，
  // 50k 库每轮白扫好几遍全库（~3ms）。结果与顺序不变。
  const openAll = openPromises(allPts)
  if (allPts.length <= 20000) {
    for (const p of allPts) {
      const bg = grams([p.title, p.promiseWhat, p.text, ...(Array.isArray(p.entities) ? p.entities : []), ...aliasList(p)].map(norm).join(' '))
      for (const g of qg) if (bg.has(g)) df.set(g, (df.get(g) || 0) + 1)
    }
  }
  // 承诺空间 df：在 open 承诺里只出现在 ≤2 张的片段才算"这条承诺特有的词"（算力/部署/30万/C盘/递归论）；
  // 大肥鱼/大魔王这种在多条承诺里都有的不算（否则「本地部署大肥鱼」会把 3 条全拖出来）。
  const pdf = new Map()
  for (const p of openAll) {
    const bg = grams([p.title, p.promiseWhat, p.text, ...(Array.isArray(p.entities) ? p.entities : []), ...aliasList(p)].map(norm).join(' '))
    for (const g of qg) if (bg.has(g)) pdf.set(g, (pdf.get(g) || 0) + 1)
  }
  const out = []
  for (const p of openAll) {
    const kinds = []
    const due = dueOf(p)
    if (due) {
      if (due < now - 60_000) kinds.push('overdue')
      else if (Math.abs(due - now) <= dueWindowMs) kinds.push('due')
    }
    const blob = [p.title, p.promiseWhat, p.text, ...(Array.isArray(p.entities) ? p.entities : []), ...aliasList(p)].map(norm).join(' ')
    const pg = grams(blob)
    const hit = []
    for (const g of qg) if (pg.has(g)) hit.push(g)
    const rareHit = hit.filter((g) => (df.get(g) || 0) <= dfMax)
    const distinctHit = hit.filter((g) => (pdf.get(g) || 0) <= 2 && !STOP2.has(g))
    const entHit = (Array.isArray(p.entities) ? p.entities : []).some((e) => { const t = norm(e); return t.length >= 2 && norm(query).includes(t) })
    if (rareHit.length >= 1 || distinctHit.length >= 1 || entHit) kinds.push('context')
    const born = Number(p.born || p.createdAt || 0)
    // H164（E9 教训）：「久未兑现」不单独每轮触发——否则 4 张老承诺会每句都冒出来（precision 8%）。
    // 只在语境命中时附带 stale 标记；要提醒老承诺，得先聊到它。
    if (kinds.includes('context') && born && now - born > staleMs) kinds.push('stale')
    if (kinds.length) out.push({ id: Number(p.id), kinds, due: due || null, who: String(p.promiseWho || ''), title: String(p.title || p.promiseWhat || '').slice(0, 40), matched: [...new Set([...rareHit, ...distinctHit])].slice(0, 6), entHit })
  }
  out.sort((a, b) => b.kinds.length - a.kinds.length || a.id - b.id)
  return { triggers: out, openN: openAll.length, dueN: openAll.filter((p) => dueOf(p)).length }
}

const KIND_LABEL = { due: '快到期', overdue: '过期了', context: '相关', stale: '挂了很久' }
/**
 * C17b：把触发的承诺变成注入行（只带标题/谁答应/命中词；不催不编）。
 * T-P2-05：用户侧每会话 ≤1 → 默认只出 1 条（`allowMulti:true` 才允许多条；旧测试/内部回放可显式开）。
 * 7 天卡冷却/跨轮会话上限在 lib/signals.js 四时钟闸里（clock=promiseDue）；due/overdue 不因卡冷却漏。
 */
export function promiseTriggerLines(result, { max = 1, allowMulti = false } = {}) {
  const cap = allowMulti ? Math.max(1, Math.floor(Number(max) || 1)) : 1
  const trig = (result && Array.isArray(result.triggers) ? result.triggers : []).slice(0, cap)
  if (!trig.length) return []
  const out = ['【承诺提醒】']
  for (const t of trig) {
    const ks = (t.kinds || []).map((k) => KIND_LABEL[k] || k).join('/')
    const who = t.who === 'he' ? '他答应' : t.who === 'she' ? '我答应' : '承诺'
    const rawTitle = String(t.title || '')
    const head = /^(他|我)(答应|承诺|说|讲)/.test(rawTitle) ? rawTitle : who + '：' + rawTitle
    out.push('· #' + t.id + '（' + ks + '）' + head.slice(0, 44) + (t.matched && t.matched.length ? '（语境：' + t.matched.slice(0, 4).join('、') + '）' : ''))
  }
  out.push('（只提醒，不催不逼；他做了就用 memory_promise done 关掉；没做也别翻旧账。）')
  return out
}
